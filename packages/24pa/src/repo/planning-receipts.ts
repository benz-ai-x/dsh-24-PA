import type { PaDb, PaQueryer } from '../db.js';
import { hash } from '../util.js';
import { visibleSources } from '../ontology-sources.js';
import type { SourceRegistry } from '../source-registry.js';
import { canReadPlanningWork } from '../planning-work-access.js';
import { hasSubmissionBasis, type PlanningWorkReceipts } from '../work-planning-model.js';
import { MinutesRepo } from './digest.js';
import { readLedgerOwner } from './ledger.js';
import { MemoRepo } from './memo.js';
import type { OutboxRow } from './outbox.js';
import { SourceRepo } from './source.js';
import { WorkControlRepo } from './work-control.js';
import { WorkMandateRepo } from './work-mandate.js';
import { WorkItemRepo, type ActionOperationRow, type WorkItemRow } from './work.js';
import { WorkerRunRepo, type WorkerRunRow } from './worker-run.js';

export interface PlanningWork {
  id: string; revision?: number; status: string; completionCriteria?: string | null;
  acceptanceRequired: boolean; acceptanceStatus?: string;
}

const nonempty = (value: unknown): value is string => typeof value === 'string' && !!value.trim();

/** A memo belongs to the work. Only a successful call from this run can also
 * tie it to this submission. A continuation may still carry an old result_ref. */
async function documents(db: PaDb, work: WorkItemRow, run: WorkerRunRow): Promise<PlanningWorkReceipts> {
  const operations = (await db.query<ActionOperationRow>(`select * from pa24.action_operation
    where work_item_id = $1 and action in ('memo.save_doc','minutes.generate') order by created_at, id`, [work.id])).rows;
  const calls = (await db.query<{ action: string; status: string; memo: string; minutes: string }>(`select status, args->>'action' as action,
      result->'value'->>'operationId' as memo, result->'value'->>'minutesId' as minutes
    from pa24.worker_run_call where run_id = $1 and tool = 'pa24_work' and args->>'action' in ('memo_save','minutes_build')`, [run.id])).rows;
  if (!operations.length && !calls.length) return {};
  const returned = new Set<string>();
  for (const call of calls) {
    if (call.status !== 'succeeded') continue;
    if (call.action === 'memo_save' && nonempty(call.memo)) returned.add(call.memo);
    if (call.action !== 'minutes_build' || !nonempty(call.minutes)) continue;
    const minutes = await new MinutesRepo(db).get(call.minutes);
    if (minutes?.work_item_id !== work.id || !minutes.memo_id) continue;
    if (operations.some(op => op.action === 'minutes.generate' && op.status === 'succeeded'
      && op.params?.workItemId === work.id && op.params.memoId === minutes.memo_id && op.receipt?.minutesId === minutes.id))
      returned.add(minutes.memo_id);
  }
  const documents: PlanningWorkReceipts['documents'] = [];
  for (const op of operations) {
    if (op.action !== 'memo.save_doc' || op.status !== 'succeeded' || op.receipt?.demo !== false || !Number.isFinite(op.updated_at.getTime())
      || op.receipt.memoId !== op.id || !nonempty(op.receipt.docId) || !nonempty(op.receipt.revision)) continue;
    const memo = await new MemoRepo(db).get(op.id);
    if (memo?.work_item_id !== work.id || !memo.doc_revision || memo.doc_id !== op.receipt.docId || memo.doc_revision !== op.receipt.revision
      || op.params?.contentHash !== hash(memo.content)) continue;
    documents.push({ operationId: op.id, revision: memo.doc_revision, observedAt: op.updated_at.toISOString(),
      ...(returned.has(op.id) ? { runId: run.id } : {}) });
  }
  return { documents };
}

// This only ties the recorded reply to its original run and return target.
async function hasResultReply(tx: PaQueryer, work: WorkItemRow, run: WorkerRunRow) {
  if (work.status !== 'completed' || run.status !== 'completed' || !nonempty(run.result) || run.result !== work.result
    || !Number.isFinite(run.updated_at.getTime()) || !run.outbox_key?.startsWith(`workitem:${work.id}:result:`)) return false;
  const delivery = (await tx.query<OutboxRow>(`select channel, target, association from pa24.outbox where dedup_key = $1
    and not exists (select 1 from pa24.worker_run where outbox_key = $1 and id <> $2)`, [run.outbox_key, run.id])).rows[0];
  const target = work.origin === 'local' ? work.parent_session_id : work.origin === 'weixin' ? work.delivery_target?.ownerId : work.delivery.replace(/^feishu:/, '');
  return delivery?.channel === work.origin && delivery.target === target
    && (!delivery.association?.workItemId || delivery.association.workItemId === work.id)
    && (!delivery.association?.workerRunId || delivery.association.workerRunId === run.id);
}

async function acceptance(db: PaDb, work: WorkItemRow, run: WorkerRunRow): Promise<PlanningWorkReceipts['acceptance']> {
  if (!work.acceptance_required || work.acceptance_status !== 'accepted') return;
  for (const { request_id, record } of await new WorkControlRepo(db).history(work.id)) {
    const input = record.input, result = (record.result as { work?: WorkItemRow } | undefined)?.work;
    if (record.op !== 'accept' || record.phase !== 'completed' || input?.op !== 'accept' || input.confirm !== true
      || input.requestId !== request_id || input.workId !== work.id || !nonempty(input.instruction)
      || !Number.isSafeInteger(input.expectedRevision) || result?.id !== work.id || result.active_worker_run_id !== run.id
      || result.revision !== Number(input.expectedRevision) + 1 || result.revision !== work.revision
      || result.status !== 'completed' || result.acceptance_required !== true || result.acceptance_status !== 'accepted'
      || result.result !== run.result || result.completion_criteria !== work.completion_criteria) continue;
    const time = Date.parse(String(result.updated_at));
    if (Number.isFinite(time)) return { requestId: request_id, runId: run.id, revision: result.revision, observedAt: new Date(time).toISOString() };
  }
}

/** Read a consistent set of ledger receipts for the exact work revision seen
 * during planning. No document content, delivery text or owner input escapes. */
export async function readPlanningReceipts(db: PaDb, expected: PlanningWork, registry?: SourceRegistry): Promise<PlanningWorkReceipts> {
  if (db.kind !== 'sqlite') return {};
  return db.withTransaction(async tx => {
    const work = await new WorkItemRepo(db).get(expected.id, tx);
    if (!work || work.revision !== expected.revision || work.status !== expected.status
      || work.completion_criteria !== expected.completionCriteria || work.acceptance_required !== expected.acceptanceRequired
      || work.acceptance_status !== expected.acceptanceStatus) return {};
    const mandate = await new WorkMandateRepo(db).forWork(work.id, tx);
    // A registration alone does not prove the current connection can still
    // read the source. Never probe a platform or trust a missing registry.
    const current = mandate && registry ? await visibleSources(registry) : [];
    if (!canReadPlanningWork(work, mandate, mandate ? await new SourceRepo(db).list() : [], current)) return {};
    const owner = await readLedgerOwner(tx), run = await new WorkerRunRepo(db).current(work.id, tx);
    if (!owner || !run || run.id !== work.active_worker_run_id || run.work_item_id !== work.id
      || run.snapshot?.workspaceId !== owner.workspace_id || work.execution_scope?.workspaceId !== owner.workspace_id
      || run.snapshot.parentSessionId !== work.parent_session_id || run.snapshot.origin !== work.origin || run.snapshot.delivery !== work.delivery
      || run.session_id !== (work.child_session_id ?? work.id) || run.snapshot.completionCriteria !== work.completion_criteria) return {};
    const receipts = await documents(db, work, run);
    if (!hasSubmissionBasis(work.acceptance_required, receipts.documents, run.id) || !await hasResultReply(tx, work, run)) return receipts;
    receipts.submission = { runId: run.id, observedAt: run.updated_at.toISOString() };
    const accepted = await acceptance(db, work, run);
    if (accepted) receipts.acceptance = accepted;
    return receipts;
  });
}

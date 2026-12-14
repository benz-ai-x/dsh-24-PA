// Split from repo.ts (round-3 review): one aggregate per file; the
// Repos facade in index.ts is the unchanged seam every caller already uses.
import type { ResolvedTaskSkill } from '../skills.js';
import { unsettledOperationSql } from '../operation-state.js';
import type { PaDb, PaQueryer } from '../db.js';
import { enqueueOutbox, type NewOutbox } from './outbox.js';
import { planRead, type WorkMandateRow } from './work-mandate.js';
import { WorkerRunRepo } from './worker-run.js';
import { clearLaunchWaitSql, launchWaitingWords } from './work-item-state.js';
import { randomUUID } from 'node:crypto';
import { readLedgerOwner } from './ledger.js';
import { executionCapacity, hasExecutionCapacity } from './execution-capacity.js';
import type { WorkOwnerInput } from '../work-owner-input.js';
import type { WeixinIdentity } from '../weixin-protocol.js';

export interface WorkExecutionScope {
  workspaceId: string;
  workspacePath: string;
  parentSessionId: string;
  childSessionId: string;
  generation: number;
  input: 'start' | 'followup';
  ownerInput?: WorkOwnerInput | null;
}

export type WorkItemStatus =
  | 'accepted'
  | 'queued'
  | 'running'
  | 'waiting_input'
  | 'completed'
  | 'failed'
  | 'stopped'
  | 'needs_reconciliation';

export const UNSETTLED_WORK_STATUSES = ['accepted', 'queued', 'running', 'waiting_input', 'needs_reconciliation'] as const;

export interface WorkItemRow {
  execution_mode?: 'worker' | 'skill';
  active_skill_run_id?: string | null;
  active_worker_run_id?: string | null;
  /** The one first input whose missing receipt is blocking this item. SQLite v45+. */
  waiting_launch_id?: string | null;
  completion_criteria?: string | null;
  parent_work_item_id?: string | null;
  acceptance_required?: boolean;
  acceptance_status?: 'none' | 'pending' | 'accepted' | 'returned';
  revision?: number;
  id: string;
  title: string;
  role: string;
  instruction: string;
  owner_input?: WorkOwnerInput | null;
  skill?: string | null;
  skill_definition?: ResolvedTaskSkill | null;
  origin: 'feishu' | 'local' | 'weixin';
  delivery_target?: WeixinIdentity | null;
  parent_session_id: string;
  child_session_id: string | null;
  delivery: string;
  recovery_gen?: number;
  /** The acceptance decision that created this item and the mandate it granted; absent for work accepted
   * before dispatch decisions existed. */
  decision_id?: string | null;
  mandate_id?: string | null;
  /** Current state of the mandate (active, revoked) — a projection, never part of the immutable snapshot. */
  mandate_state?: string | null;
  execution_id?: string | null;
  execution_scope?: WorkExecutionScope | null;
  status: WorkItemStatus;
  progress: string | null;
  progress_detail?: { stage: string; completed: string; next: string } | null;
  result: string | null;
  result_ref: any;
  created_at: Date;
  updated_at: Date;
}

// A queued standalone Worker may start only while its entry still admits it: a WeChat item needs its live binding.
const STARTABLE_WORKER = `(origin <> 'weixin' or exists (select 1 from pa24.weixin_binding b
  where b.session_id = pa24.work_item.parent_session_id and b.state = 'active' and b.enabled = true))`;

export type PlanningWork = Pick<WorkItemRow, 'id' | 'decision_id' | 'mandate_id' | 'mandate_state'>;
export type PlanningMandate = Pick<WorkMandateRow, 'id' | 'decision_id' | 'work_item_id' | 'snapshot'>;

export class WorkItemRepo {
  constructor(private readonly db: PaDb) {}

  async claimNext(limit = 2): Promise<WorkItemRow | null> {
    return this.db.withTransaction(async tx => {
      const available = await executionCapacity(tx, limit);
      // Work accepted through a dispatch decision is started by RunAdmission from its own launch intent,
      // not from here; the targeted claim(id) below is how it is taken.
      const candidates = (await tx.query<WorkItemRow>(`select * from pa24.work_item where execution_mode = 'worker' and status in ('queued', 'accepted')
        and decision_id is null and ${STARTABLE_WORKER} order by created_at, id`)).rows;
      // A queued standalone worker must not hide a child that can use its
      // active parent's existing slot: that parent may be awaiting the child.
      for (const candidate of candidates) {
        const taken = await this.take(tx, candidate, available);
        if (taken) return taken;
      }
      return null;
    });
  }

  /** Work accepted through a dispatch decision that has not started. The run admission starts these, each by
   * its own capacity claim; claimNext leaves them alone. */
  async dispatchWaiting(): Promise<WorkItemRow[]> {
    return (await this.db.query<WorkItemRow>("select * from pa24.work_item where decision_id is not null and status = 'queued' order by created_at, id")).rows;
  }

  /** A direct start can fail after its run has already stopped or encountered a different block. */
  async directStartFailed(item: WorkItemRow, unknown: boolean, reason: string): Promise<WorkItemRow | null> {
    return this.db.withTransaction(async tx => {
      const current = await this.get(item.id, tx);
      if (!current || current.status !== 'running' || current.execution_id !== item.execution_id
        || current.active_worker_run_id !== item.active_worker_run_id) return null;
      return this.recordStartFailure(current, { unknown, reason, launchId: item.execution_id }, tx);
    });
  }

  /** The rejection and the run it rejects must be written under the same lock. */
  async recordStartFailure(item: WorkItemRow, failure: { unknown: boolean; reason: string; launchId?: string | null }, tx: PaQueryer) {
    const { unknown, reason, launchId } = failure;
    const kind = item.execution_mode ?? 'worker';
    const title = unknown ? launchWaitingWords[kind] : kind === 'skill' ? 'Skill 运行未启动' : 'Worker 未启动';
    const failed = await this.update(item.id, { status: unknown ? 'needs_reconciliation' : 'failed',
      waiting_launch_id: launchId, progress: `${title}：${reason}` }, undefined, tx);
    if (failed && !unknown && kind === 'worker') await new WorkerRunRepo(this.db).rejected(item.id, reason, tx);
    return failed;
  }

  /** Direct delegation has no submit claim. Only its original first input can prove an uncertain start. */
  async directLaunchWaits(tx: PaQueryer = this.db, id?: string): Promise<Array<WorkItemRow & { native_message_id: string | null }>> {
    if (this.db.kind !== 'sqlite') return [];
    return (await tx.query<WorkItemRow & { native_message_id: string | null }>(`select w.*, i.native_message_id from pa24.work_item w
      join pa24.worker_run r on r.id = w.active_worker_run_id and r.work_item_id = w.id and r.session_id = w.child_session_id
      join pa24.worker_run_input i on i.run_id = r.id and i.execution_id = w.execution_id and i.scope = w.execution_scope
      where w.decision_id is null and w.mandate_id is null and w.execution_mode = 'worker'
        and w.status = 'needs_reconciliation' and w.waiting_launch_id = w.execution_id and r.status = 'needs_reconciliation'
        and i.status <> 'rejected' and i.scope->>'input' = 'start'
        and i.scope->>'childSessionId' = w.child_session_id and i.scope->>'parentSessionId' = w.parent_session_id
        and i.scope->>'generation' = w.recovery_gen
        ${id ? 'and w.id = $1' : ''}`, id ? [id] : [])).rows;
  }

  /** Work accepted through a dispatch decision that is running and has no submit claim on record, neither for
   *  its execution nor for its run (#351). What that is — a start the lost process never asked the host for, or a
   *  later execution that claims nothing — is for the admission to tell. Oldest first. */
  async takenUnsubmitted(): Promise<WorkItemRow[]> {
    return (await this.db.query<WorkItemRow>(`select w.* from pa24.work_item w
      where w.decision_id is not null and w.status = 'running'
        and (w.execution_mode = 'worker' and w.execution_id is not null or w.execution_mode = 'skill' and w.active_skill_run_id is not null)
        and not exists (select 1 from pa24.run_launch l where l.id = w.execution_id or l.id = w.active_skill_run_id)
      order by w.created_at, w.id`)).rows;
  }

  /** Capacity for one known queued Worker, on the same terms as claimNext. Null when it cannot start now. */
  async claim(id: string, limit = 2): Promise<WorkItemRow | null> {
    return this.db.withTransaction(async tx => {
      const available = await executionCapacity(tx, limit);
      const candidate = (await tx.query<WorkItemRow>(`select * from pa24.work_item where id = $1 and execution_mode = 'worker'
        and status in ('queued', 'accepted') and ${STARTABLE_WORKER}`, [id])).rows[0];
      return candidate ? this.take(tx, candidate, available) : null;
    });
  }

  private async take(tx: PaQueryer, candidate: WorkItemRow, available: (candidate: { parentSessionId?: string }) => boolean): Promise<WorkItemRow | null> {
    if (!available({ parentSessionId: candidate.parent_session_id })) return null;
    if (candidate.origin === 'weixin') {
      const binding = (await tx.query<{ enabled: boolean; state: string }>('select enabled, state from pa24.weixin_binding where session_id = $1 for update', [candidate.parent_session_id])).rows[0];
      if (!binding?.enabled || binding.state !== 'active') return null;
    }
    return (await tx.query<WorkItemRow>(
      `update pa24.work_item set status = 'running', progress = 'Worker 正在处理', updated_at = now()
       where id = $1 and status in ('queued', 'accepted') returning *`, [candidate.id],
    )).rows[0] ?? null;
  }

  /** Commit the input identity before native admission, so a later DB outage
   * cannot erase the link to the independently persisted Session history. */
  async beginExecution(item: WorkItemRow, workspacePath: string, input: WorkExecutionScope['input'], instruction = item.instruction,
    ownerInput: WorkOwnerInput | null = input === 'start' ? item.owner_input ?? null : null, executionId: string = randomUUID()): Promise<WorkItemRow> {
    return this.db.withTransaction(async tx => {
      const owner = await readLedgerOwner(tx);
      if (!owner) throw new Error('账本尚未登记工作区，不能接纳 Worker 输入。');
      const scope: WorkExecutionScope = { workspaceId: owner.workspace_id, workspacePath,
        parentSessionId: item.parent_session_id, childSessionId: item.child_session_id ?? item.id,
        generation: item.recovery_gen ?? 0, input, ...(ownerInput ? { ownerInput } : {}) };
      const result = await tx.query<WorkItemRow>(
        `update pa24.work_item set execution_id = $2, execution_scope = $3, updated_at = now()
         where id = $1 and status = 'running' and recovery_gen = $4 returning *`,
        [item.id, executionId, JSON.stringify(scope), scope.generation],
      );
      if (!result.rows[0]) throw new Error('事项代次或状态已变更，未接纳新输入。');
      const runId = await new WorkerRunRepo(this.db).begin(tx, result.rows[0], instruction);
      return { ...result.rows[0], ...(runId ? { active_worker_run_id: runId } : {}) };
    });
  }

  async restoreExecution(id: string, expectedId: string, previous: WorkItemRow): Promise<void> {
    await this.db.withTransaction(async tx => {
      const rejected = (await tx.query<{ run_id: string }>('select run_id from pa24.worker_run_input where execution_id = $1', [expectedId])).rows[0];
      await new WorkerRunRepo(this.db).inputReceipt(expectedId, 'rejected', undefined, undefined, '宿主明确未接纳输入', tx);
      if (rejected && rejected.run_id !== previous.active_worker_run_id) await tx.query("update pa24.worker_run set status = 'rejected', progress = '宿主明确未接纳输入' where id = $1", [rejected.run_id]);
      await tx.query(`update pa24.work_item set execution_id = $3, execution_scope = $4, active_worker_run_id = $5
        where id = $1 and execution_id = $2`,
      [id, expectedId, previous.execution_id ?? null, previous.execution_scope ? JSON.stringify(previous.execution_scope) : null, previous.active_worker_run_id ?? null]);
    });
  }

  async assertResumable(id: string): Promise<void> {
    const run = await new WorkerRunRepo(this.db).current(id);
    if (run?.status === 'stopping') throw new Error('原运行尚未确认停止，请先核对停止结果。');
    await this.assertKnownEffects(id, !!run && ['completed','failed','stopped','timed_out','rejected'].includes(run.status));
  }
  async assertKnownEffects(id: string, includeRunning = false, activeCalls?: ReadonlySet<string>): Promise<void> {
    const runs = new WorkerRunRepo(this.db);
    await runs.continuation(id, includeRunning, activeCalls);
    if (await runs.hasUnsettledOperation(id)) throw new Error('原交办仍有未知外部操作，请先核对原平台回执；不以新运行重复写入。');
  }
  async pendingStops(): Promise<Array<WorkItemRow & { stop_reason: 'stopped' | 'timed_out' }>> {
    return (await this.db.query<WorkItemRow & { stop_reason: 'stopped' | 'timed_out' }>(`select w.*, r.stop_reason from pa24.work_item w
      join pa24.worker_run r on r.id = w.active_worker_run_id where r.status = 'stopping' order by r.created_at`)).rows;
  }
  async inputReceipt(executionId: string, status: 'received' | 'unknown', nativeId?: string): Promise<void> {
    await new WorkerRunRepo(this.db).inputReceipt(executionId, status, nativeId);
  }
  async stopReceipt(id: string, settled: boolean, status: 'stopped' | 'timed_out' = 'stopped', error?: string): Promise<void> {
    await new WorkerRunRepo(this.db).stop(id, settled, status, error);
  }
  /** The work stops, and its run is asked to stop for that same reason, in one write (#352's gap): written as two,
   *  a process lost between them left the work stopped and its run without a reason, and a restart took a run that
   *  had run out of time for one the owner stopped — so what it never read was not given back. Gives the item as it
   *  stands then; null where there is no such work. */
  async stopWithReceipt(id: string, status: 'stopped' | 'timed_out', progress: string): Promise<WorkItemRow | null> {
    return this.db.withTransaction(async tx => {
      const result = await tx.query<WorkItemRow>(`update pa24.work_item set status = 'stopped', ${clearLaunchWaitSql(this.db)} progress = $2, updated_at = now(), revision = revision + 1
        where id = $1 returning *`, [id, progress]);
      if (!result.rows[0]) return null;
      await new WorkerRunRepo(this.db).updateForWork(tx, result.rows[0]);
      await new WorkerRunRepo(this.db).stop(id, false, status, undefined, tx);
      return result.rows[0];
    });
  }
  async ownsExecution(item: WorkItemRow): Promise<boolean> {
    return !!item.execution_scope?.workspaceId && (await readLedgerOwner(this.db))?.workspace_id === item.execution_scope.workspaceId;
  }

  /** Freeze only the page or write result produced by this exact execution. On completion
   * the WorkerRun journal copies it together with the key of the message actually sent. */
  async stageTodoResult(item: WorkItemRow, value: unknown) {
    if (!item.active_worker_run_id || !item.mandate_id || item.execution_mode !== 'worker') return false;
    const result = await this.db.query(`update pa24.work_item set result_ref = $1::jsonb
      where id = $2 and active_worker_run_id = $3 and mandate_id = $4 and revision = $5
        and status = 'running' and mandate_state = 'active' returning id`,
    [JSON.stringify({ ...item.result_ref, todoResult: value }), item.id, item.active_worker_run_id, item.mandate_id, item.revision]);
    return result.rowCount === 1;
  }

  async finishWithDelivery(id: string, output: string, failed: boolean, delivery: NewOutbox | NewOutbox[], expected?: { executionId?: string; generation: number }): Promise<WorkItemRow | null> {
    return this.db.withTransaction(async tx => {
      const result = await tx.query<WorkItemRow>(
        `update pa24.work_item set status = $2, result = $3, progress = $4, revision = revision + 1,
           acceptance_status = case when acceptance_required and $2 = 'completed' then 'pending' else acceptance_status end, updated_at = now()
         where id = $1 and status = 'running'
         ${expected ? 'and recovery_gen = $5' : ''}
         ${expected?.executionId ? 'and execution_id = $6' : ''} returning *`,
        [id, failed ? 'failed' : 'completed', output, failed ? '执行未完成，结果已保存' : '执行已结束，结果已保存',
          ...(expected ? [expected.generation] : []), ...(expected?.executionId ? [expected.executionId] : [])],
      );
      if (!result.rows[0]) return null;
      const deliveries = Array.isArray(delivery) ? delivery : [delivery];
      if (!deliveries.length) throw new Error('工作结果缺少持久投递。');
      for (const entry of deliveries) await enqueueOutbox(tx, entry);
      await new WorkerRunRepo(this.db).finish(tx, result.rows[0], deliveries[0]!.dedupKey);
      return result.rows[0];
    });
  }

  async insert(row: Omit<WorkItemRow, 'created_at' | 'updated_at' | 'progress' | 'result' | 'result_ref' | 'child_session_id'> & { child_session_id?: string }, tx: PaQueryer = this.db): Promise<WorkItemRow> {
    const result = await tx.query<WorkItemRow>(
      `insert into pa24.work_item (id, title, role, instruction, origin, parent_session_id, child_session_id, delivery, status, skill, skill_definition, completion_criteria, acceptance_required, parent_work_item_id, owner_input, delivery_target)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) returning *`,
      [row.id, row.title, row.role, row.instruction, row.origin, row.parent_session_id, row.child_session_id ?? null, row.delivery, row.status, row.skill ?? null, row.skill_definition ? JSON.stringify(row.skill_definition) : null, row.completion_criteria ?? null, row.acceptance_required === true, row.parent_work_item_id ?? null, row.owner_input ? JSON.stringify(row.owner_input) : null, row.delivery_target ? JSON.stringify(row.delivery_target) : null],
    );
    return result.rows[0]!;
  }

  /** Inside the router's acceptance transaction: the work item, its dispatch links and the current state of
   * its mandate commit together with the decision that created them. */
  async dispatchOn(tx: PaQueryer, row: Parameters<WorkItemRepo['insert']>[0], links: { decisionId: string; mandateId: string; mode: 'worker' | 'skill' }): Promise<WorkItemRow> {
    const item = await this.insert(row, tx);
    return (await tx.query<WorkItemRow>(`update pa24.work_item set execution_mode = $2, decision_id = $3, mandate_id = $4, mandate_state = 'active'
      where id = $1 returning *`, [item.id, links.mode, links.decisionId, links.mandateId])).rows[0]!;
  }

  /** The mandate's current state is the work item's; the authorization snapshot itself is never touched. */
  async setMandateState(tx: PaQueryer, workItemId: string, state: 'active' | 'revoked'): Promise<WorkItemRow | null> {
    return (await tx.query<WorkItemRow>('update pa24.work_item set mandate_state = $2, updated_at = now() where id = $1 returning *', [workItemId, state])).rows[0] ?? null;
  }

  /** In the transaction it is given where it has one, as what is written with the work's acceptance is. */
  async update(id: string, patch: Partial<Pick<WorkItemRow, 'status' | 'progress' | 'progress_detail' | 'result' | 'result_ref' | 'child_session_id' | 'waiting_launch_id'>>, limit?: number, tx?: PaQueryer): Promise<WorkItemRow | null> {
    const sets: string[] = ['updated_at = now()', 'revision = revision + 1'];
    const values: unknown[] = [id];
    let n = 2;
    // A status decision replaces the previous cause. Editing progress alone does not.
    if (this.db.kind === 'sqlite' && patch.status) {
      sets.push(`waiting_launch_id = $${n++}`);
      values.push(patch.status === 'needs_reconciliation' ? patch.waiting_launch_id ?? null : null);
    }
    for (const [key, value] of Object.entries(patch)) {
      if (key === 'waiting_launch_id') continue;
      sets.push(`${key} = $${n}`);
      values.push(value === undefined ? null : ['result_ref','progress_detail'].includes(key) ? JSON.stringify(value) : value);
      n += 1;
    }
    const write = async (q: PaQueryer) => {
      if (limit !== undefined && patch.status === 'running') {
        const item = (await q.query<WorkItemRow>('select * from pa24.work_item where id = $1', [id])).rows[0];
        if (!await hasExecutionCapacity(q, limit, { workId: id, parentSessionId: item?.parent_session_id })) throw new Error('全局执行并发已满，请稍后继续。');
      }
      const result = await q.query<WorkItemRow>(`update pa24.work_item set ${sets.join(', ')} where id = $1 returning *`, values);
      if (result.rows[0]) await new WorkerRunRepo(this.db).updateForWork(q, result.rows[0]);
      return result.rows[0] ?? null;
    };
    return tx ? write(tx) : this.db.withTransaction(write);
  }

  async get(id: string, tx: PaQueryer = this.db): Promise<WorkItemRow | null> {
    const result = await tx.query<WorkItemRow>('select * from pa24.work_item where id = $1', [id]);
    return result.rows[0] ?? null;
  }

  /** Planning spans up to 1,000 work items. Read the grant links and their
   * snapshots in two batches, without loading work results or input text. */
  async planningGrants(ids: string[]) {
    return this.db.withTransaction(async tx => {
      const work = await tx.query<PlanningWork>('select id, decision_id, mandate_id, mandate_state from pa24.work_item where id = any($1)', [ids]);
      const grants = await tx.query<PlanningMandate>('select id, decision_id, work_item_id, snapshot from pa24.work_mandate where work_item_id = any($1)', [ids]);
      const byWork = new Map(grants.rows.map(row => [row.work_item_id, row]));
      return work.rows.map(row => ({ work: row, mandate: byWork.get(row.id) ?? null }));
    });
  }

  /** Do not include a plan check or its free-form progress in another Worker's planning inputs. */
  async forPlanning(limit: number): Promise<WorkItemRow[]> {
    if (this.db.kind !== 'sqlite') return this.list(undefined, limit);
    return (await this.db.query<WorkItemRow>(`select r.* from pa24.work_item r where not ${planRead('r.id')}
      order by r.created_at desc limit $1`, [limit])).rows;
  }

  async list(statuses?: readonly WorkItemStatus[], limit = 100, workersOnly = false): Promise<WorkItemRow[]> {
    if (statuses && statuses.length > 0) {
      const result = await this.db.query<WorkItemRow>(
        `select * from pa24.work_item where status = any($1) ${workersOnly ? "and execution_mode = 'worker'" : ''} order by created_at desc limit $2`,
        [statuses, limit],
      );
      return result.rows;
    }
    const result = await this.db.query<WorkItemRow>(`select * from pa24.work_item ${workersOnly ? "where execution_mode = 'worker'" : ''} order by created_at desc limit $1`, [limit]);
    return result.rows;
  }

  /** Bump the crash-recovery generation counter (F28): outside the generic
   *  update() patch whitelist because it is reconcile-internal state. */
  async setRecoveryGen(id: string, gen: number): Promise<void> {
    await this.db.query(`update pa24.work_item set recovery_gen = $2 where id = $1`, [id, gen]);
  }

  /** The work is started again, as another run on another session (#346): among the running again, the execution it
   *  takes after this begun by its caller — or, `queued`, back among the work taken and not yet started, with no
   *  execution left of the start that was given up, for the dispatcher to make one and start it as it does any.
   *  The run it gave up stays the work's on record until then, as the one the next comes after. Written only in the
   *  transaction `tx`, which the caller owns: the run's being given up and the work's being started again are one
   *  write. Gives the item as it stands then. */
  async startAgain(id: string, next: { session: string; generation: number; progress: string; queued?: boolean }, tx: PaQueryer): Promise<WorkItemRow> {
    const result = await tx.query<WorkItemRow>(`update pa24.work_item set child_session_id = $2, recovery_gen = $3, progress = $4,
      ${clearLaunchWaitSql(this.db)}
      status = case when $5 = 1 then 'queued' else 'running' end,
      execution_id = case when $5 = 1 then null else execution_id end, execution_scope = case when $5 = 1 then null else execution_scope end,
      revision = revision + 1, updated_at = now() where id = $1 and status in ('running', 'needs_reconciliation') returning *`,
    [id, next.session, next.generation, next.progress, next.queued === true ? 1 : 0]);
    if (!result.rows[0]) throw new Error('事项已不在等待启动的状态，未重新启动。');
    return result.rows[0];
  }

  /** The work item a Worker's session is the run of. The session the work was started on the first time has the
   *  item's own id; one it was started on again has another (#346) — as everywhere else, the session is the one
   *  the item names, and its own id where it names none. */
  async byWorkerSession(sessionId: string): Promise<WorkItemRow | null> {
    return (await this.db.query<WorkItemRow>('select * from pa24.work_item where id = $1 or child_session_id = $1 limit 1', [sessionId])).rows[0] ?? null;
  }

  async countByStatus(status: WorkItemStatus): Promise<number> {
    const result = await this.db.query<{ count: string }>('select count(*) as count from pa24.work_item where status = $1', [status]);
    return Number(result.rows[0]!.count);
  }

  async activeForParent(parentSessionId: string): Promise<WorkItemRow[]> {
    const result = await this.db.query<WorkItemRow>(
      `select * from pa24.work_item where parent_session_id = $1 and status = any($2)`,
      [parentSessionId, UNSETTLED_WORK_STATUSES],
    );
    return result.rows;
  }
}

export type OperationStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'unknown';

export interface ActionOperationRow {
  id: string;
  work_item_id: string;
  action: string;
  params: any;
  status: OperationStatus;
  attempt: number;
  receipt: any;
  error: string | null;
  created_at: Date;
  updated_at: Date;
}

export class ActionOperationRepo {
  constructor(private readonly db: PaDb) {}

  /** Claim only a never-executed or explicitly failed attempt. Running and
   * unknown writes are not eligible, including after a process restart. */
  async claim(id: string, expected?: { attempt: number; receipt?: Record<string, unknown> }): Promise<ActionOperationRow | null> {
    // A concurrent attempt may already have saved a response and failed
    // during local processing. Never overwrite that newer receipt.
    const result = await this.db.query<ActionOperationRow>(
      `update pa24.action_operation set status = 'running', receipt = coalesce($2::jsonb, receipt), updated_at = now()
       where id = $1 and status in ('pending', 'failed') and attempt = coalesce($3::integer, attempt) returning *`,
      [id, expected?.receipt ? JSON.stringify(expected.receipt) : null, expected?.attempt ?? null],
    );
    return result.rows[0] ?? null;
  }

  /**
   * Register an operation under its stable key. Execution eligibility and
   * durable remote receipts are enforced by ExternalOperations, not insertion.
   */
  async begin(row: { id: string; workItemId: string; action: string; params: unknown }): Promise<{ created: boolean; row: ActionOperationRow }> {
    const result = await this.db.query<ActionOperationRow>(
      `insert into pa24.action_operation (id, work_item_id, action, params, status)
       values ($1, $2, $3, $4, 'pending') on conflict (id) do nothing returning *`,
      [row.id, row.workItemId, row.action, JSON.stringify(row.params)],
    );
    if (result.rowCount === 0) {
      const existing = await this.db.query<ActionOperationRow>('select * from pa24.action_operation where id = $1', [row.id]);
      return { created: false, row: existing.rows[0]! };
    }
    return { created: true, row: result.rows[0]! };
  }

  /** Succeeded operations whose id starts with prefix (F28): revision-impact
   *  notices fan out to objects created from OLDER note versions. */
  async succeededWithIdPrefix(prefix: string): Promise<Array<Pick<ActionOperationRow, 'id' | 'params' | 'status'>>> {
    const result = await this.db.query<Pick<ActionOperationRow, 'id' | 'params' | 'status'>>(
      `select id, params, status from pa24.action_operation where id like $1 and status = 'succeeded'`,
      [prefix],
    );
    return result.rows;
  }

  async update(id: string, patch: { status: OperationStatus; receipt?: unknown; error?: string }): Promise<ActionOperationRow | null> {
    const result = await this.db.query<ActionOperationRow>(
      `update pa24.action_operation set status = $2,
         attempt = attempt + 1,
         receipt = coalesce($3::jsonb, receipt),
         error = $4, updated_at = now()
       where id = $1 returning *`,
      [id, patch.status, patch.receipt === undefined ? null : JSON.stringify(patch.receipt), patch.error ?? null],
    );
    return result.rows[0] ?? null;
  }

  /** Recording the original read-back is evidence, never a further attempt. */
  async recordObservation(id: string, receipt: Record<string, unknown>, observation: unknown,
    key: 'observation' | 'todoReadback' | 'cancellationReadback' = 'observation'): Promise<ActionOperationRow | null> {
    if (receipt[key]) return null;
    const result = await this.db.query<ActionOperationRow>(`update pa24.action_operation
      set receipt = $3::jsonb, updated_at = now()
      where id = $1 and status = 'succeeded' and receipt = $2::jsonb returning *`,
      [id, JSON.stringify(receipt), JSON.stringify({ ...receipt, [key]: observation })]);
    return result.rows[0] ?? null;
  }

  /** A check that proves nothing cannot overwrite a late reply, erase the original error or count as a write. */
  async noteCheck(row: ActionOperationRow, reason: string): Promise<void> {
    const receipt = { ...row.receipt, _check: { at: new Date().toISOString(), reason } };
    await this.db.query(`update pa24.action_operation set receipt = $4::jsonb, updated_at = now()
      where id = $1 and status = $2 and attempt = $3`, [row.id, row.status, row.attempt, JSON.stringify(receipt)]);
  }

  async calendarCreatesForWork(workItemId: string): Promise<ActionOperationRow[]> {
    return (await this.db.query<ActionOperationRow>("select * from pa24.action_operation where work_item_id = $1 and action in ('calendar.create', 'wecom_calendar.create')", [workItemId])).rows;
  }

  async calendarWritesForWork(workItemId: string): Promise<ActionOperationRow[]> {
    return (await this.db.query<ActionOperationRow>(`select * from pa24.action_operation where work_item_id = $1
      and action in ('calendar.create', 'calendar.update', 'calendar.cancel', 'calendar.reminders',
        'wecom_calendar.create', 'wecom_calendar.update', 'wecom_calendar.cancel', 'wecom_calendar.reminders')`, [workItemId])).rows;
  }

  async todoWritesForWork(workItemId: string): Promise<ActionOperationRow[]> {
    return (await this.db.query<ActionOperationRow>(`select * from pa24.action_operation where work_item_id = $1
      and action in ('task.create', 'task.update', 'task.complete', 'task.delete', 'task.assign', 'wecom_todo.create', 'wecom_todo.update', 'wecom_todo.finish', 'wecom_todo.delete', 'wecom_todo.assign')`, [workItemId])).rows;
  }

  async todoRelations(): Promise<ActionOperationRow[]> {
    return (await this.db.query<ActionOperationRow>(`select * from pa24.action_operation where status = 'succeeded'
      and action in ('task.create', 'task.update', 'task.complete', 'task.delete', 'task.assign', 'wecom_todo.create', 'wecom_todo.update', 'wecom_todo.finish', 'wecom_todo.delete', 'wecom_todo.assign')`)).rows;
  }

  async calendarRemindersForWork(workItemId: string): Promise<ActionOperationRow[]> {
    return (await this.db.query<ActionOperationRow>("select * from pa24.action_operation where work_item_id = $1 and action = 'reminder.calendar'", [workItemId])).rows;
  }

  async confirmedCalendarCreates(eventId: string): Promise<ActionOperationRow[]> {
    return (await this.db.query<ActionOperationRow>(`select * from pa24.action_operation where status = 'succeeded'
      and action in ('calendar.create', 'wecom_calendar.create') and receipt->>'eventId' = $1`, [eventId])).rows;
  }

  async unresolvedCalendarCreates(): Promise<ActionOperationRow[]> {
    return (await this.db.query<ActionOperationRow>(`select * from pa24.action_operation o
      where action in ('calendar.create', 'wecom_calendar.create') and ${unsettledOperationSql(this.db.kind)}`)).rows;
  }

  async get(id: string): Promise<ActionOperationRow | null> {
    const result = await this.db.query<ActionOperationRow>('select * from pa24.action_operation where id = $1', [id]);
    return result.rows[0] ?? null;
  }

  /** Every operation of one work item, oldest first. */
  async forWork(workItemId: string): Promise<ActionOperationRow[]> {
    return (await this.db.query<ActionOperationRow>('select * from pa24.action_operation where work_item_id = $1 order by created_at, id', [workItemId])).rows;
  }

  /** Candidate work only. OperationReceipts verifies the actual admission
   * and operation before attempting reconciliation. */
  async unsettledWork(): Promise<string[]> {
    const preconfirmed = this.db.kind === 'sqlite' ? `
      or exists (select 1 from pa24.project_meeting m where m.work_id = w.id and m.state = 'confirmed')
      or exists (select 1 from pa24.plan_trigger t where t.run_id = w.active_skill_run_id and t.status = 'started')` : '';
    return (await this.db.query<{ work_item_id: string }>(`select distinct o.work_item_id from pa24.action_operation o
      join pa24.work_item w on w.id = o.work_item_id and (w.decision_id is not null${preconfirmed})
      where ${unsettledOperationSql(this.db.kind)}`)).rows.map(row => row.work_item_id);
  }
}

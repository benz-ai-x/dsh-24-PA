import type { PlanFact, readAcceptedPlan } from './accepted-plan-read.js';
import type { DeliveryHold } from './outbox-delivery.js';
import type { Repos } from './repo/index.js';
import type { OutboxRow } from './repo/outbox.js';
import type { WorkItemRow } from './repo/work.js';
import { PLAN_ITEM_CRITERIA } from './prompts.js';

type Answer = Awaited<ReturnType<typeof readAcceptedPlan>>;
type Read = (item: WorkItemRow) => Promise<Answer>;
const unavailable = '本次核对的授权已撤回、来源已变化或证据不可读，请重新核对。';
const conclusions = { scheduled: '只排了时间', produced: '已形成成果', delivered: '已交付', unknown: '依据不足' };

function explain(row: PlanFact, detailed: boolean) {
  const reference = (name: string, id = row.id) => detailed ? `${name}（${id}）` : name;
  switch (row.fact) {
    case 'scheduled': return detailed ? reference(row.kind === 'operation' ? '排期回执' : '日程') : undefined;
    case 'todoStatus': return reference(row.status === 'completed' ? '待办已完成' : '待办尚未确认完成');
    case 'document': return reference('文档', `${row.id}，修订 ${row.revision}`);
    case 'submitted': return reference('提交记录');
    case 'acceptedResult': return reference('验收记录', row.requestId);
    case 'fulfilled': return reference(row.kind === 'review' ? '本人确认' : '成果交办');
  }
}

/** Never relay a model's paraphrase of an earlier turn. The reply uses only
 * the current authorized selection, even after an item has been revoked. */
function render(answer: Answer, item: WorkItemRow) {
  const detailed = !('items' in answer) || item.execution_scope?.input !== 'start';
  const rows = 'items' in answer ? answer.items : [answer];
  return rows.map((row, i) => {
    const prefix = rows.length > 1 ? `${i + 1}. ` : '';
    if ('unavailable' in row) return prefix + '该项已不可查，请核对来源与权限。';
    const facts = [...new Set(row.evidence.map(fact => explain(fact, detailed)).filter(Boolean))];
    return [`${prefix}${row.title}（采纳版 ${row.ref.version}）${conclusions[row.delivery]}。`,
      detailed ? `预期成果为${row.outcome}。` : '', facts.length ? facts.join('、') + '。' : '', ...row.gaps].join('').replace(/[\r\n]+/gu, ' ');
  }).join('\n');
}

export async function planReadCompletion(repos: Repos, item: WorkItemRow, turnFailed: boolean, read: Read) {
  if (item.role !== 'calendar' || item.origin !== 'feishu' || !item.decision_id) return;
  const mandate = (await repos.workMandates.forWork(item.id))?.snapshot;
  if (item.completion_criteria !== PLAN_ITEM_CRITERIA && !mandate?.capabilities.some(c => c.name === 'accepted_item_evidence')) return;
  const runId = item.active_worker_run_id;
  let output = unavailable;
  if (!turnFailed && runId) {
    const { calls } = await repos.workerRuns.evidence(runId);
    const call = calls.findLast(c => c.tool === 'pa24_work' && (c.args as { action?: string })?.action === 'accepted_item_evidence');
    if (call?.status === 'succeeded') {
      try { output = render(await read(item), item); }
      catch { /* A prior successful read does not survive revocation. */ }
    }
  }
  return { output, failed: output === unavailable, verifiedReply: { content: { text: output },
    association: { acceptedPlanCheck: true as const, workItemId: item.id, workerRunId: runId ?? undefined } } };
}

/** A saved answer may sit in the outbox until after a configuration change.
 * Never replace an existing message under the same idempotency key. */
export async function planReadHold(repos: Repos, row: OutboxRow, read: Read, identify: (item: WorkItemRow) => Promise<unknown>): Promise<DeliveryHold | null> {
  if (!row.association?.acceptedPlanCheck) return null;
  const { workItemId, workerRunId } = row.association;
  const hold = { status: 'failed' as const, error: '原计划核对的授权、来源或依据已变化。请重新询问。' };
  const item = workItemId && await repos.workItems.get(workItemId);
  const run = workerRunId && await repos.workerRuns.get(workerRunId);
  if (!item || !run || run.work_item_id !== item.id || run.outbox_key !== row.dedup_key || row.channel !== 'feishu'
    || row.kind !== 'text' || item.delivery !== 'feishu:' + row.target || run.result !== row.content?.text) return hold;
  try {
    if (run.status === 'failed' && run.result === unavailable) await identify(item);
    else if (run.status !== 'completed' || render(await read(item), item) !== run.result) return hold;
    return null;
  } catch { return hold; }
}

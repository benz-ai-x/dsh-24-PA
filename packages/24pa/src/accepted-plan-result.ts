import type { PlanFact, readAcceptedPlan } from './accepted-plan-read.js';
import type { DeliveryHold } from './outbox-delivery.js';
import type { Repos } from './repo/index.js';
import type { OutboxRow } from './repo/outbox.js';
import { PLAN_CHECK_PREFIX } from './repo/work-mandate.js';
import type { WorkItemRow } from './repo/work.js';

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
function render(answer: Answer, overview: boolean) {
  const detailed = !('items' in answer) || !overview;
  const rows = 'items' in answer ? answer.items : [answer];
  return rows.map((row, i) => {
    const prefix = rows.length > 1 ? `${i + 1}. ` : '';
    if ('unavailable' in row) return prefix + '该项已不可查，请核对来源与权限。';
    const facts = [...new Set(row.evidence.map(fact => explain(fact, detailed)).filter(Boolean))];
    return [`${prefix}${row.title}（采纳版 ${row.ref.version}）${conclusions[row.delivery]}。`,
      detailed ? `预期成果为${row.outcome}。` : '', facts.length ? facts.join('、') + '。' : '', ...row.gaps].join('').replace(/[\r\n]+/gu, ' ');
  }).join('\n');
}

/** Role-wide compatibility delegations also include this action. Only a dedicated
 * item grant is a plan check. A lost grant must not expose a historical reply. */
export async function isPlanReadWork(repos: Repos<'workMandates'>, item: WorkItemRow): Promise<boolean> {
  if (item.role !== 'calendar' || item.origin !== 'feishu') return false;
  if (item.completion_criteria?.startsWith(PLAN_CHECK_PREFIX)) return true;
  const mandate = (await repos.workMandates.forWork(item.id))?.snapshot;
  return mandate?.access === 'item' && Array.isArray(mandate.capabilities)
    && mandate.capabilities.some(c => c?.name === 'accepted_item_evidence');
}

export async function planReadCompletion(repos: Repos<'workMandates' | 'workerRuns'>, item: WorkItemRow, turnFailed: boolean, read: Read) {
  if (!await isPlanReadWork(repos, item)) return;
  const runId = item.active_worker_run_id;
  const overview = item.execution_scope?.input === 'start';
  let answer: Answer | undefined;
  if (!turnFailed && runId) {
    const { calls } = await repos.workerRuns.evidence(runId);
    const call = calls.findLast(c => c.tool === 'pa24_work' && (c.args as { action?: string })?.action === 'accepted_item_evidence');
    if (call?.status === 'succeeded') {
      try { answer = await read(item); }
      catch { /* A prior successful read does not survive revocation. */ }
    }
  }
  const output = answer ? render(answer, overview) : unavailable;
  return { output, failed: !answer, verifiedReply: { content: { text: output },
    association: { acceptedPlanCheck: true as const, planOverview: overview, workItemId: item.id, workerRunId: runId ?? undefined } } };
}

export function planDeliveryWorkId(row: OutboxRow) {
  return row.channel === 'feishu' ? /^workitem:([^:]+):result:t[0-9]+(?::g[0-9]+)?$/u.exec(row.dedup_key)?.[1] : undefined;
}

/** A saved answer may sit in the outbox until after a configuration change.
 * Never replace an existing message under the same idempotency key. */
export async function planReadHold(repos: Repos<'workItems' | 'workMandates' | 'workerRuns'>, row: OutboxRow, read: Read, identify: (item: WorkItemRow) => Promise<unknown>): Promise<DeliveryHold | null> {
  const hold = { status: 'failed' as const, error: '原计划核对的授权、来源或依据已变化。请重新询问。' };
  // Before scoped replies, result deliveries had only the original work key.
  // A free-form historical answer cannot be verified against today's authorization.
  const workId = planDeliveryWorkId(row);
  const association = row.association;
  const item = workId && await repos.workItems.get(workId);
  if (!item || !await isPlanReadWork(repos, item)) return association?.acceptedPlanCheck ? hold : null;
  if (!association?.acceptedPlanCheck || association.workItemId !== item.id) return hold;
  const { workerRunId, planOverview } = association;
  const run = workerRunId && await repos.workerRuns.get(workerRunId);
  if (!run || run.work_item_id !== item.id || run.outbox_key !== row.dedup_key || row.channel !== 'feishu'
    || row.kind !== 'text' || item.delivery !== 'feishu:' + row.target || run.result !== row.content?.text) return hold;
  try {
    if (run.status === 'failed' && run.result === unavailable) await identify(item);
    else if (run.status !== 'completed' || render(await read(item), planOverview === true) !== run.result) return hold;
    return null;
  } catch { return hold; }
}

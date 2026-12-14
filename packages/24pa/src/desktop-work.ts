import { isDeepStrictEqual } from 'node:util';
import { effectiveSources, type LegacySourceConfiguration } from './source-config.js';
import { localInstant } from './calendar-time.js';
import type { DesktopItem, DesktopScope } from './desktop-journal.js';
import { assertSourceRead } from './ontology-sources.js';
import type { Repos, WorkItemRow } from './repo.js';
import type { SourceRegistry, SourceTarget } from './source-registry.js';
import { taskPlanFingerprint } from './task-plan-access.js';
import type { WorkOwnerInput } from './work-owner-input.js';
import type { ActionVerdict } from './work-authorization.js';

// Stored by trusted panel admission. The worker only sees the confirmation
// summary. Its arguments cannot supply a grant, destination, or operation ID.
export interface DesktopApproval {
  sessionId: string; workspaceId: string; owner: string; requestId: string;
  itemId: string; draftHash: string; revision: number; target: SourceTarget; timeZone: string;
  summary: string; start?: string; durationMinutes?: number; reminderMinutes?: number; due?: string;
}

/** Localized only at the panel boundary, never as part of a work proof. */
export class DesktopActionError extends Error {
  constructor(zh: string, readonly en: string, options?: ErrorOptions) { super(zh, options); }
}

// The built-in plan uses all enabled calendars and lists. Reject an incompatible
// draft before even checking connector identities, including after a source edit.
export function checkMorningSources(item: DesktopItem | undefined, config: LegacySourceConfiguration) {
  const excluded = item?.excludedReads;
  if (excluded && effectiveSources(config).entries.some(source => source.enabled && source.resourceId &&
      excluded.includes(source.platform === 'wecom' ? source.domain : `feishu-${source.domain}`))) {
    throw new DesktopActionError('内置晨报会使用你已排除的来源。请先在来源设置中停用该来源，再预览晨报。',
      'The built-in brief would use a source you excluded. Disable it in source settings before previewing the brief.');
  }
}

export function checkDesktopDependencies(item: DesktopItem, items: DesktopItem[], platform: SourceTarget['platform'] | 'weixin') {
  if (items.some(row => row.paused && (row.kind === 'access' && row.target === platform ||
      row.kind === 'goal' && row.sourceId === item.sourceId && row.title === platform))) {
    const [zh, en] = { feishu:['飞书','Feishu'], wecom:['企业微信','WeCom'], weixin:['个人微信','WeChat'] }[platform];
    throw new DesktopActionError(zh + '已暂缓。请先恢复接入并重新确认，不会自动补发。',
      en + ' is paused. Resume the connection and confirm again. Nothing will be sent automatically.');
  }
  const note = items.find(row => row.kind === 'note' && row.id === item.sourceId);
  if (item.kind === 'todo' && (note || item.sourceId?.startsWith('d-'))) {
    if (!note?.body || note.body !== item.quote || item.id !== 'd-' + taskPlanFingerprint([note.id, note.title, note.body]).slice(0, 32)) {
      throw new DesktopActionError('原笔记已修改或不可用。请在当前版本重新提取待办，旧候选未提交。',
        'The original note changed or is unavailable. Extract the task again from the current version. The previous draft was not submitted.');
    }
  }
}

export function desktopTiming(item: DesktopItem, zone: string) {
  if (!item.title.trim() || item.title.length > 500) throw new DesktopActionError('请核对标题，最多 500 字。', 'Enter a title of up to 500 characters.');
  if (item.kind === 'event') {
    if (!item.date || !item.time || !item.end) throw new DesktopActionError('请先补充这场日程的日期、开始和结束时间。',
      'Enter the event date, start time, and end time.');
    const start = localInstant(item.date, item.time, zone), end = localInstant(item.date, item.end, zone);
    if (start.getTime() <= Date.now() || end <= start) throw new DesktopActionError('请核对开始和结束时间，不能新建已过期或时长无效的日程。',
      'Choose a future start time and an end time after it.');
    return { start: start.toISOString(), durationMinutes: (end.getTime() - start.getTime()) / 60000 };
  }
  if (item.kind !== 'todo' || item.done) throw new DesktopActionError('只能确认未完成的待办或日程。', 'Only open tasks and events can be confirmed.');
  if (!item.date && item.time) throw new DesktopActionError('请先补充待办截止日期。', 'Enter the task due date.');
  return item.date ? { due: item.time ? localInstant(item.date, item.time, zone).toISOString() : item.date } : {};
}

export const desktopRole = (approval: DesktopApproval) => approval.target.domain === 'calendar' ? 'calendar' : 'tasks';
export const desktopAction = (approval: DesktopApproval) => approval.target.domain === 'calendar' ? 'calendar_create' : 'task_create';
export const isDesktopWork = (id: string) => /^pa24-work-(?:calendar|tasks)-desktop-/.test(id);
export const desktopWorkId = (approval: DesktopApproval) => 'pa24-work-' + desktopRole(approval) + '-desktop-' + taskPlanFingerprint(approval);
export const desktopOperationId = (workId: string) => 'desktop:' + taskPlanFingerprint(workId);

export function desktopOwnerInput(approval: DesktopApproval, authority: string): WorkOwnerInput & { desktop: DesktopApproval } {
  const text = '本人已确认单独新建' + (approval.start ? '日程' : '待办') + '「' + approval.summary + '」，仅使用所选来源和时间。';
  return { kind: 'panel', sourceId: approval.requestId, authority, desktop: approval,
    messages: [{ id: approval.requestId, text }] };
}

export function desktopProof(item: WorkItemRow) {
  const input = item.owner_input as (WorkOwnerInput & { desktop?: DesktopApproval }) | null;
  const proof = input?.desktop;
  if (!proof?.target || !input?.authority || !proof.sessionId || !proof.owner || !proof.requestId
    || !isDeepStrictEqual(input, desktopOwnerInput(proof, input.authority))
    || item.id !== desktopWorkId(proof) || item.role !== desktopRole(proof) || item.origin !== 'local'
    || item.execution_mode !== 'worker' || item.mandate_id || item.decision_id || item.mandate_state || item.delivery_target
    || item.parent_session_id !== proof.sessionId || item.delivery !== 'local:' + proof.sessionId) return null;
  return proof;
}

export function desktopArgs(proof: DesktopApproval) {
  return { action: desktopAction(proof), sourceId: proof.target.sourceId, summary: proof.summary,
    ...(proof.target.domain === 'calendar' ? { timeZone: proof.timeZone, start: proof.start, durationMinutes: proof.durationMinutes, reminderMinutes: [proof.reminderMinutes ?? 5] }
      : proof.due ? { due: proof.due } : {}),
    _sourceTarget: proof.target,
    _authorization: { desktop: { itemId: proof.itemId, revision: proof.revision, requestId: proof.requestId } } };
}

export function desktopTodoAllowed(item: WorkItemRow, args: Record<string, unknown>, operationId?: string) {
  const proof = desktopProof(item);
  return proof?.target.domain === 'todo' && operationId === desktopOperationId(item.id) && isDeepStrictEqual(args, desktopArgs(proof));
}

export async function desktopGrant(ctx: Pick<DesktopScope, 'db' | 'workspaceId' | 'owner' | 'sessionId'> &
    { timeZone: string; registry: SourceRegistry; repos: Repos }, item: WorkItemRow, request: Record<string, unknown>):
    Promise<ActionVerdict & { meeting?: { operationId: string } }> {
  const denied: ActionVerdict = { allowed: false, code: 'not_granted', reason: '只能按电脑端本人确认的原事项和来源办理，请核对交办。',
    target: null, grant: null, allowedActions: [] };
  const proof = desktopProof(item);
  if (!proof || proof.sessionId !== ctx.sessionId || proof.owner !== ctx.owner || proof.workspaceId !== ctx.workspaceId
    || proof.timeZone !== ctx.timeZone || !ctx.registry.isOriginalConnection(proof.target)
    || !isDeepStrictEqual(request, { action: desktopAction(proof) })) return denied;
  const current = (await ctx.db.query(`select draft, revision from pa24.desktop_item
    where owner_open_id=$1 and session_id=$2 and item_id=$3 and work_id=$4`,
    [ctx.owner, ctx.sessionId, proof.itemId, item.id])).rows[0];
  if (!current || current.revision !== proof.revision + 1 || taskPlanFingerprint(current.draft) !== proof.draftHash) return denied;
  const dependencies = await ctx.db.query<{ draft: DesktopItem }>(`select draft from pa24.desktop_item
    where owner_open_id=$1 and session_id=$2 and (item_id=$3 or json_extract(draft,'$.kind')='access')`,
  [ctx.owner, ctx.sessionId, current.draft.sourceId]);
  try { checkDesktopDependencies(current.draft, dependencies.rows.map(row => row.draft), proof.target.platform); }
  catch { return denied; }
  const operationId = desktopOperationId(item.id);
  if (proof.start && Date.parse(proof.start) <= Date.now()) {
    const operation = await ctx.repos.operations.get(operationId);
    if (operation?.status !== 'succeeded' && !operation?.receipt?._externalResult) return denied;
  }
  try { await assertSourceRead(ctx.registry, proof.target); } catch { return denied; }
  return { allowed: true, args: desktopArgs(proof), meeting: { operationId } };
}

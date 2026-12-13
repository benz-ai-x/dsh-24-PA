import type { PaRuntime } from './runtime.js';
import { desktopBind, desktopRead, type DesktopItem, type DesktopScope, type DesktopState } from './desktop-journal.js';
import { assertSourceRead } from './ontology-sources.js';
import { localDay, localInstant } from './calendar-time.js';
import { serviceKind } from './plan-conversation.js';
import { preconfirmedScope } from './preconfirmed-receipts.js';
import type { TaskPlanRow } from './repo/task-plan.js';
import { effectiveSources, selectSource } from './source-config.js';
import { planAuthorizationFingerprint, taskPlanFingerprint } from './task-plan-access.js';
import { checkDesktopDependencies, desktopOperationId, desktopProof, desktopTiming, type DesktopApproval } from './desktop-work.js';

export interface DesktopHandoffInput {
  op: 'preview' | 'confirm' | 'inspect';
  id: string;
  workspaceBinding: string;
  expectedRevision: number;
  requestId: string;
  fingerprint?: string;
  confirm?: boolean;
}

export interface DesktopHandoffResult {
  state: DesktopState;
  preview?: { title: string; details: string[]; fingerprint: string; requestId: string; blocked?: boolean };
  receipt?: {
    status: string; message: string; workId?: string; planId?: string;
    operationId?: string; objectId?: string; url?: string; delivery?: string;
  };
}

type Receipt = NonNullable<DesktopHandoffResult['receipt']>;
const platform = (channel: string) => channel === 'feishu' ? '飞书' : '企业微信';
const changed = () => new Error('原事项、工作区或权限已变化，请重新预览并确认。');

async function receipt(runtime: PaRuntime, scope: DesktopScope, item: DesktopItem): Promise<Receipt> {
  const repos = runtime.repos!;
  if (item.planId) {
    const planId = item.planId, plan = await repos.taskPlans.get(planId);
    if (!plan || plan.session_id !== scope.planSessionId || plan.recycled_at || plan.delete_when_idle) {
      return { status: 'unavailable', planId, message: '原计划已不可用，请核对定时任务记录，未另建。' };
    }
    if (plan.owner_enabled && plan.status === 'active' && plan.schedule_id) return {
      status: 'enabled', planId, message: '晨报计划已启用。请在运行记录核对每次生成和实际送达情况。' };
    return { status: 'paused', planId, message: '晨报已保存，尚未确认生效。请在定时任务核对原计划的状态和授权，未重复创建。' };
  }
  const workId = item.workId;
  if (!workId) return { status: 'draft', message: '本地草稿，尚未提交。' };
  const work = await repos.workItems.get(workId), proof = work && desktopProof(work);
  const operationId = desktopOperationId(workId);
  if (!proof || proof.sessionId !== scope.sessionId || proof.owner !== scope.owner || proof.workspaceId !== scope.workspaceId
    || proof.itemId !== item.id || !runtime.sourceRegistry.isOriginalConnection(proof.target)) throw changed();
  await assertSourceRead(runtime.sourceRegistry, proof.target);
  const op = await repos.operations.get(operationId);
  if (!op) {
    // Only the host's structured pre-execution verdict can say the tool body
    // was blocked. An interrupted model turn alone is not that evidence.
    if (work.active_worker_run_id) {
      const run = await repos.workerRuns.get(work.active_worker_run_id);
      if (run?.work_item_id !== workId) throw changed();
      const call = (await repos.workerRuns.evidence(run.id)).calls.findLast(row => row.tool === 'pa24_work');
      const result = call?.result as { isError?: boolean; error?: { info?: { code?: string } } } | null;
      const code = result?.isError && result.error?.info?.code;
      if (code === 'AUTO_REVIEW_DENIED' || code === 'AUTO_REVIEW_FAILED') {
        const denied = code === 'AUTO_REVIEW_DENIED';
        return { status: denied ? 'denied' : 'review_failed', workId,
          message: (denied ? 'DSH 自动授权审查拒绝了这次请求。' : 'DSH 自动授权审查未能完成。')
            + '本次工具未执行，请在交办与运行记录核对原请求。' };
      }
    }
    if (['failed', 'stopped', 'rejected', 'timed_out'].includes(work.status)) return { status: 'failed', workId,
      message: '原交办已停止或失败，未查到平台操作。请打开原交办核对原因后继续。' };
    if (work.status === 'completed' || work.status === 'needs_reconciliation') return {
      status: 'unknown', workId, message: '原交办没有可核验的平台回执，请核对原记录，不会重复提交。' };
    return { status: 'processing', workId, message: '已交给助理办理，等待平台回执。' };
  }
  const delivery = await repos.outbox.localResult(workId, scope.sessionId);
  const ref = { workId, operationId, delivery };
  if (op.work_item_id !== workId) throw changed();
  if (op.status === 'failed') return { ...ref, status: 'failed', message: '这次提交失败。请先核对原回执，再从原交办继续。' };
  if (op.status !== 'succeeded' || !op.receipt?.platformAccepted || !(await preconfirmedScope(repos, work, runtime.sourceRegistry))?.(op)) {
    return { ...ref, status: 'unknown', message: '原操作结果尚待核对。请在交办记录核对原回执，暂不重复提交。' };
  }
  const calendar = proof.target.domain === 'calendar';
  const objectId = calendar ? op.receipt.eventId : op.receipt.guid;
  const readback = calendar ? op.receipt.observation : op.receipt.todoReadback;
  const verified = typeof objectId === 'string' && !!objectId && (calendar ? readback?.eventId : readback?.guid) === objectId
    && /^[0-9a-f]{64}$/.test(readback?.version);
  const url = typeof op.receipt.url === 'string' && /^https:\/\//i.test(op.receipt.url) ? op.receipt.url : undefined;
  const sent = delivery === 'delivered' ? '结果已送回本人会话。' : delivery === 'failed' ? '回传失败，请只重试投递。'
    : delivery === 'unknown' ? '回传结果待核对。' : '结果尚未送回本人会话。';
  return { ...ref, objectId, ...(url ? { url } : {}), status: verified ? 'verified' : 'accepted',
    message: (verified ? '平台已接收，已读回原对象并核验。' : '平台已接收，尚未核验原对象。请核对原回执，不会再次创建。') + sent };
}

async function ensureNoMorning(runtime: PaRuntime) {
  const rows = await runtime.repos!.digests.listPlans() as TaskPlanRow[];
  if (rows.some(row => !row.recycled_at && serviceKind(row) === 'morning')) {
    throw new Error('已有晨报，请在定时任务核对并调整原计划。未另建，也未更换旧模板。');
  }
}

// Local, deterministic preview. It never runs the plan, reads private platform
// content, or claims that a draft is already in the real morning report.
function morningOutline(runtime: PaRuntime, state: DesktopState, item: DesktopItem, firstAt?: string) {
  const { timeZone, budget } = runtime.config!;
  const days = item.repeat === 'weekdays' ? '周一至周五（不按法定调休）' : item.repeat === 'daily' ? '每天' : '待补充频率';
  const details = [days + ' ' + (item.time ?? '待补充时间') + ' · ' + timeZone,
    '收件人 · ' + (item.target ? platform(item.target) + '本人' : '待选择本人的接收渠道'),
    '先给安排建议，再列昨日进展、固定日程和到期事项。最多建议三项成果，等你采纳后才调整今日计划。'];
  let day = firstAt && localDay(firstAt, timeZone).date;
  if (!day && item.repeat && item.time) {
    const now = new Date();
    for (let offset = 0; offset <= 7; offset++) {
      const date = localDay(now, timeZone, offset).date;
      if (item.repeat === 'weekdays' && [0, 6].includes(new Date(date).getUTCDay())) continue;
      if (localInstant(date, item.time, timeZone) > now) { day = date; break; }
    }
  }
  if (day) {
    const entries = state.items.filter(i => (i.kind === 'event' || i.kind === 'todo') && i.date === day && !i.done && !i.workId)
      .sort((a, b) => (a.time ?? '24:00').localeCompare(b.time ?? '24:00'));
    details.push('下次预计 ' + day + ' · ' + (entries.length ? '当天本地草稿尚未同步，不计入平台来源。' : '暂无当天本地草稿。'));
    for (const row of entries.slice(0, 8)) details.push((row.time ?? '全天') + (row.end ? '–' + row.end : '')
      + (row.kind === 'todo' ? ' 截止 · ' : ' · ') + row.title);
    if (entries.length > 8) details.push('其余 ' + (entries.length - 8) + ' 项见我的安排。');
  }
  const period = budget.period === 'day' ? '每日' : '每月';
  const limits = [budget.maxEstimatedCost === null ? null : budget.maxEstimatedCost + ' ' + budget.currency,
    budget.maxRequests === null ? null : budget.maxRequests + ' 次请求',
    budget.maxTokens === null ? null : budget.maxTokens + ' tokens'].filter(Boolean);
  details.push('预览不调用模型。启用后每次生成可能产生费用，' + (limits.length ? '工作区' + period + '预算上限为 ' + limits.join('、') : '工作区未设置预算上限') + '。');
  return details;
}

async function morning(runtime: PaRuntime, scope: DesktopScope, state: DesktopState, item: DesktopItem, input: DesktopHandoffInput) {
  const config = runtime.config!, workspaceBinding = input.workspaceBinding;
  if (!item.time || !item.repeat || !item.target || item.paused) throw new Error('请先核对晨报的时间、重复方式和本人接收渠道。');
  checkDesktopDependencies(item, state.items, item.target);
  if (!scope.owner || config.mode !== 'feishu' || !scope.planSessionId) {
    throw new Error('下一步请在环境与接入核对工作区、本人账号、日程和待办的读取权限，以及' + platform(item.target) + '的本人投递权限。');
  }
  await ensureNoMorning(runtime);
  const channel = item.target;
  if (!config.enabledWorkers.includes('reminders') || !config.enabledWorkers.includes('skill')
    || !['calendar', 'digest'].some(role => config.enabledWorkers.includes(role))
    || !config.extraBusinessSkills.includes('daily-planning')) {
    throw new Error('晨报还需启用提醒、日程或简报及智能工作晨报 Skill。请先核对授权范围，尚未创建计划。');
  }
  const form = { preset: 'morning', workspaceBinding, timing: { type: item.repeat, time: item.time + ':00' },
    delivery: { channel, mode: 'always', voice: false, overrideQuiet: false }, timeZone: config.timeZone };
  const plans = runtime.taskPlans;
  const preview = await plans.creationPreview(form).catch(() => {
    throw new Error('尚未核验晨报权限。请到环境与接入检查日程、待办的读取权限和' + platform(channel) + '本人账号，再核对工作晨报 Skill。');
  });
  const { authorization, nextTimes } = preview, recipient = authorization.delivery;
  const sources = authorization.readTargets ?? [];
  if (!recipient || recipient.channel !== channel || !sources.length || authorization.targets.length || !nextTimes[0]) {
    throw new Error('请先核对晨报的本人收件账号、日程和待办的读取范围。不会借用写入授权。');
  }
  const fingerprint = taskPlanFingerprint([preview.fingerprint, nextTimes[0], config.budget]);
  return { fingerprint, title: '确认启用智能工作晨报',
    details: [...morningOutline(runtime, state, item, nextTimes[0]), '已核验本人收件账号 · ' + recipient.target,
      '只读取 · ' + sources.map(t => platform(t.platform) + ' ' + t.sourceId).join('、'), preview.message],
    accept: async () => {
      // Persist the paused plan and its link atomically. Enabling the host's
      // schedule is intentionally outside this transaction and has its own receipt.
      const token = taskPlanFingerprint([scope.sessionId, item.id, input.requestId, input.expectedRevision]);
      const saved = await scope.db.withTransaction(async () => {
        scope.active();
        await ensureNoMorning(runtime);
        const { plan } = await plans.change({ ...preview.form, workspaceBinding, op: 'save', requestId: token + '-save' });
        await desktopBind(scope, { expectedRevision: input.expectedRevision, id: item.id, planId: plan.id, requestId: input.requestId });
        return plan;
      });
      scope.active();
      const check = await plans.preview({ workspaceBinding, id: saved.id });
      if (check.revision !== saved.revision || !('authorization' in check) || !check.authorization || check.nextTimes[0] !== nextTimes[0]
        || planAuthorizationFingerprint(check.authorization) !== planAuthorizationFingerprint(authorization)) throw changed();
      scope.active();
      await plans.change({ workspaceBinding, op: 'enable', id: saved.id, expectedRevision: saved.revision,
        requestId: token + '-enable', fingerprint: check.fingerprint, confirm: true });
    } };
}

async function business(runtime: PaRuntime, scope: DesktopScope, state: DesktopState, item: DesktopItem, input: DesktopHandoffInput) {
  const config = runtime.config!, calendar = item.kind === 'event', domain = calendar ? 'calendar' : 'todo';
  const timing = desktopTiming(item, config.timeZone);
  if (!item.target && !item.destinationId) throw new Error('这项只保存在本地。请先明确要同步的事项和平台。');
  if (!config.enabledWorkers.includes(calendar ? 'calendar' : 'tasks')) throw new Error('请先启用对应的日程或待办能力，草稿仍保留。');
  const sources = effectiveSources(config);
  let sourceId = item.destinationId;
  if (item.target && !sourceId) {
    const matches = sources.entries.filter(s => s.enabled && s.access === 'readwrite' && s.domain === domain && s.platform === item.target);
    if (matches.length !== 1) throw new Error('请先选择一个可写的' + platform(item.target) + (calendar ? '日历。' : '待办清单。'));
    sourceId = matches[0]!.id;
  }
  const { source } = selectSource(sources, domain, sourceId ? { sourceId } : {});
  if (item.target && source.platform !== item.target) throw changed();
  checkDesktopDependencies(item, state.items, source.platform);
  const target = await runtime.sourceRegistry.bind(domain, sourceId ? { sourceId } : {}, 'create');
  if (target.sourceId !== source.id || target.platform !== source.platform || !runtime.sourceRegistry.isOriginalConnection(target)) throw changed();
  await assertSourceRead(runtime.sourceRegistry, target);
  const approval: DesktopApproval = { sessionId: scope.sessionId, workspaceId: scope.workspaceId, owner: scope.owner,
    requestId: input.requestId, itemId: item.id, draftHash: taskPlanFingerprint(item), revision: input.expectedRevision, target,
    summary: item.title, ...timing, timeZone: config.timeZone };
  const details = [item.title, (item.date ?? '无截止日期') + ' ' + (item.time ?? '') + (item.end ? '–' + item.end : '') + ' · ' + config.timeZone,
    platform(target.platform) + ' · ' + source.name + ' · ' + target.resource.id,
    calendar ? '仅创建这一场日程，提前 5 分钟提醒，不邀请其他人。' : '仅创建这一条待办，按原清单核验本人负责范围。不会创建日历提醒。',
    '提交后请核对平台回执和原件。本地撤销不能撤回已提交的操作。'];
  if (target.permission?.verdict === 'attemptable') details.push('平台允许尝试创建，实际写入权限和结果以平台回执为准。');
  return { title: calendar ? '确认同步日程' : '确认同步待办', details,
    fingerprint: taskPlanFingerprint({ ...approval, target: { ...target, checkedAt: undefined } }),
    accept: () => runtime.admitDesktopWork(scope, approval) };
}

/** Called only for the trusted local panel. No destination, worker arguments
 * or plan settings are taken from the confirmation payload. */
export async function desktopHandoff(runtime: PaRuntime, scope: DesktopScope, input: DesktopHandoffInput): Promise<DesktopHandoffResult> {
  if (!['preview', 'confirm', 'inspect'].includes(input.op) || !input.workspaceBinding || !input.id) throw changed();
  const state = await desktopRead(scope);
  const item = state.items.find(row => row.id === input.id);
  if (!item || !runtime.config || !runtime.repos) throw changed();
  if (input.op === 'inspect' || item.workId || item.planId) {
    const result = { state, receipt: await receipt(runtime, scope, item) };
    scope.active();
    return result;
  }
  if (item.kind !== 'brief' && (!scope.owner || runtime.config.mode !== 'feishu')) {
    throw new Error('仍是本地草稿。请先到环境与接入核对本人账号、来源和业务权限。');
  }
  if (!input.requestId?.trim() || input.requestId.length > 200 || input.expectedRevision !== state.revision) throw changed();
  let prepared;
  try {
    prepared = item.kind === 'brief' ? await morning(runtime, scope, state, item, input) : await business(runtime, scope, state, item, input);
  } catch (error) {
    scope.active();
    if (input.op !== 'preview' || item.kind !== 'brief') throw error;
    const details = [...morningOutline(runtime, state, item), '尚未创建或启用计划。' + (error as Error).message];
    return { state, preview: { title: '工作晨报预览', details, blocked: true, requestId: input.requestId, fingerprint: '' } };
  }
  scope.active();
  const fingerprint = taskPlanFingerprint([input.workspaceBinding, scope.workspaceId, scope.sessionId, scope.owner,
    input.requestId, state.revision, item, prepared.fingerprint]);
  if (input.op === 'preview') return { state, preview: { title: prepared.title, details: prepared.details, fingerprint, requestId: input.requestId } };
  if (input.confirm !== true || input.fingerprint !== fingerprint) throw changed();
  try { await prepared.accept(); }
  catch (error) {
    const after = (await desktopRead(scope)).items.find(row => row.id === item.id);
    if (!after?.workId && !after?.planId) throw error;
  }
  const current = await desktopRead(scope), bound = current.items.find(row => row.id === item.id);
  if (!bound || (!bound.workId && !bound.planId)) throw changed();
  const result = { state: current, receipt: await receipt(runtime, scope, bound) };
  scope.active();
  return result;
}

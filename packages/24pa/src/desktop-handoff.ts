import type { PaConfig } from './config.js';
import type { OwnerWorkAdmission } from './owner-workspace.js';
import type { Repos, WorkItemRow } from './repo.js';
import type { SourceRegistry } from './source-registry.js';
import type { TaskPlanService } from './task-plan-service.js';
import { desktopBind, desktopRead, type DesktopItem, type DesktopScope, type DesktopState } from './desktop-journal.js';
import { assertSourceRead } from './ontology-sources.js';
import { localDay, localInstant } from './calendar-time.js';
import { listMorningPlans } from './task-plan.js';
import { preconfirmedScope } from './preconfirmed-receipts.js';
import { effectiveSources, selectSource } from './source-config.js';
import { planAuthorizationFingerprint, taskPlanFingerprint } from './task-plan-access.js';
import { checkDesktopDependencies, checkMorningSources, desktopAction, DesktopActionError, desktopOperationId,
  desktopOwnerInput, desktopProof, desktopRole, desktopTiming, desktopWorkId, type DesktopApproval } from './desktop-work.js';

export interface DesktopHandoffServices {
  config: PaConfig;
  repos: Repos;
  sourceRegistry: SourceRegistry;
  taskPlans: Pick<TaskPlanService, 'preview' | 'creationPreview' | 'change'>;
  sanitizeDiagnostic(value: string): string;
  verify(): Promise<unknown>;
  admit(approval: DesktopApproval): Promise<WorkItemRow>;
}

/** The approval and the queued write are committed together by the original desk. */
export async function admitDesktopWork(scope: DesktopScope, services: {
  repos: Repos<'workItems'>;
  registry: Pick<SourceRegistry, 'isOriginalConnection'>;
  authority(): string;
  allowed(role: string): boolean;
  work: OwnerWorkAdmission;
}, approval: DesktopApproval) {
  const role = desktopRole(approval), id = desktopWorkId(approval), { repos } = services;
  const proof = desktopOwnerInput(approval, services.authority());
  const prepared = await services.work.prepare({
    id, worker: role, title: role === 'tasks' ? '同步待办' : '同步日程',
    instruction: '仅调用一次 pa24_work，参数为 ' + JSON.stringify({ action: desktopAction(approval) })
      + '。本人已确认唯一对象和来源，不得添加参数、另行委派或邀请他人。根据真实回执报告平台受理与回读结果。',
  }, proof);
  return services.work.admit(async () => {
    await desktopBind(scope, { expectedRevision: approval.revision, requestId: approval.requestId, id: approval.itemId, workId: id },
      async tx => {
        prepared.active();
        if (!services.registry.isOriginalConnection(approval.target) || proof.authority !== services.authority() ||
            !services.allowed(role)) throw new Error('来源或工作区授权已变化，请重新确认。');
        await repos.workItems.insert({ ...prepared.row, owner_input: proof }, tx);
      });
    return (await repos.workItems.get(id))!;
  });
}

export interface DesktopHandoffInput {
  op: 'preview' | 'confirm' | 'inspect';
  id: string;
  workspaceBinding: string;
  expectedRevision: number;
  requestId: string;
  fingerprint?: string;
  confirm?: boolean;
  locale?: 'zh' | 'en';
}

type PreviewCopy = { title: string; details: string[] };

export interface DesktopHandoffResult {
  state: DesktopState;
  preview?: PreviewCopy & { copy: { zh: PreviewCopy; en: PreviewCopy }; fingerprint: string; requestId: string; blocked?: boolean; diagnostic?: string };
  receipt?: {
    status: string; message: string; messages: { zh: string; en: string }; workId?: string; planId?: string;
    operationId?: string; objectId?: string; url?: string; delivery?: string;
  };
}

type Receipt = NonNullable<DesktopHandoffResult['receipt']>;
type Text = (zh: string, en: string) => string;
const chinese: Text = zh => zh;
const english: Text = (_, en) => en;
const platform = (channel: string, t: Text) => channel === 'feishu' ? t('飞书', 'Feishu') : t('企业微信', 'WeCom');
const changed = () => new DesktopActionError('原事项、工作区或权限已变化，请重新预览并确认。',
  'The item, workspace, or permissions changed. Open a new preview and confirm again.');
const dateLabel = (day: string, t: Text) => new Intl.DateTimeFormat(t('zh-CN', 'en-US'), {
  year: 'numeric', month: 'short', day: 'numeric', weekday: 'short', timeZone: 'UTC',
}).format(new Date(day + 'T00:00:00Z'));
function explanation(services: DesktopHandoffServices, error: unknown) {
  // Keep diagnostic text separate from the localized prompt. Never send
  // the cause object, which can include a request, arguments or a stack.
  const known = error instanceof DesktopActionError;
  const cause = known ? error.cause : error;
  const desktopDiagnostic = cause instanceof Error ? services.sanitizeDiagnostic(cause.message) : undefined;
  const desktopMessage = known ? { zh: error.message, en: error.en } : {
    zh: desktopDiagnostic || '无法核对原交办，请刷新工作区。',
    en: 'Check the original request and your account permissions in Connections. Refresh the workspace before continuing.',
  };
  return { desktopMessage, desktopDiagnostic };
}

// Both languages describe the same check. Rendering a second language must
// never call a connector, refresh a permission or run an approval again.
function previewCopy(input: DesktopHandoffInput, render: (t: Text) => PreviewCopy) {
  const copy = { zh: render(chinese), en: render(english) };
  return { ...copy[input.locale ?? 'zh'], copy };
}

async function receipt(services: DesktopHandoffServices, scope: DesktopScope, item: DesktopItem, t: Text): Promise<Receipt> {
  const message = (zh: string, en: string) => ({ message: t(zh, en), messages: { zh, en } });
  const repos = services.repos;
  if (item.planId) {
    const planId = item.planId, plan = await repos.taskPlans.get(planId);
    if (!plan || plan.session_id !== scope.planSessionId || plan.recycled_at || plan.delete_when_idle) {
      return { status: 'unavailable', planId, ...message('原计划已不可用，请核对定时任务记录，未另建。',
        'The original plan is unavailable. Check Scheduled tasks. No new plan was created.') };
    }
    if (plan.owner_enabled && plan.status === 'active' && plan.schedule_id) return {
      status: 'enabled', planId, ...message('晨报计划已启用。请在运行记录核对每次生成和实际送达情况。',
        'The morning brief is enabled. Check run history to see whether each brief was generated and delivered.') };
    return { status: 'paused', planId, ...message('晨报已保存，尚未确认生效。请在定时任务核对原计划的状态和授权，未重复创建。',
      'The brief is saved. Check the original plan and its permissions in Scheduled tasks to verify activation. No duplicate plan was created.') };
  }
  const workId = item.workId;
  if (!workId) return { status: 'draft', ...message('本地草稿，尚未提交。', 'Local draft. Nothing has been submitted.') };
  const work = await repos.workItems.get(workId), proof = work && desktopProof(work);
  const operationId = desktopOperationId(workId);
  if (!proof || proof.sessionId !== scope.sessionId || proof.owner !== scope.owner || proof.workspaceId !== scope.workspaceId
    || proof.itemId !== item.id || !services.sourceRegistry.isOriginalConnection(proof.target)) throw changed();
  await assertSourceRead(services.sourceRegistry, proof.target);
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
          ...message((denied ? 'DSH 自动授权审查拒绝了这次请求。' : 'DSH 自动授权审查未能完成。')
            + '本次工具未执行，请在交办与运行记录核对原请求。',
            (denied ? 'DSH Auto review denied this request. ' : 'DSH Auto review could not finish. ')
            + 'The tool did not run. Check the original request in run history.') };
      }
    }
    if (['failed', 'stopped', 'rejected', 'timed_out'].includes(work.status)) return { status: 'failed', workId,
      ...message('原交办已停止或失败，未查到平台操作。请打开原交办核对原因后继续。',
        'The request stopped or failed. No platform operation was found. Open the original request to check why.') };
    if (work.status === 'completed' || work.status === 'needs_reconciliation') return {
      status: 'unknown', workId, ...message('原交办没有可核验的平台回执，请核对原记录，不会重复提交。',
        'No platform receipt could be verified. Check the original request. It will not be submitted again.') };
    return { status: 'processing', workId, ...message('已交给助理办理，等待平台回执。', 'Your assistant is waiting for the platform receipt.') };
  }
  const delivery = await repos.outbox.localResult(workId, scope.sessionId);
  const ref = { workId, operationId, delivery };
  if (op.work_item_id !== workId) throw changed();
  if (op.status === 'failed') return { ...ref, status: 'failed', ...message('这次提交失败。请先核对原回执，再从原交办继续。',
    'Submission failed. Check the receipt before continuing from the original request.') };
  if (op.status !== 'succeeded' || !op.receipt?.platformAccepted || !(await preconfirmedScope(repos, work, services.sourceRegistry))?.(op)) {
    return { ...ref, status: 'unknown', ...message('原操作结果尚待核对。请在交办记录核对原回执，暂不重复提交。',
      'The outcome is still unknown. Check the original receipt in run history before trying again.') };
  }
  const calendar = proof.target.domain === 'calendar';
  const objectId = calendar ? op.receipt.eventId : op.receipt.guid;
  const readback = calendar ? op.receipt.observation : op.receipt.todoReadback;
  const verified = typeof objectId === 'string' && !!objectId && (calendar ? readback?.eventId : readback?.guid) === objectId
    && /^[0-9a-f]{64}$/.test(readback?.version);
  const url = typeof op.receipt.url === 'string' && /^https:\/\//i.test(op.receipt.url) ? op.receipt.url : undefined;
  const summary = (text: Text) => {
    const sent = delivery === 'delivered' ? text('结果已送回本人会话。', 'The result was delivered to your chat.')
      : delivery === 'failed' ? text('回传失败，请只重试投递。', 'Delivery failed. Retry delivery only.')
      : delivery === 'unknown' ? text('回传结果待核对。', 'Delivery still needs verification.')
      : text('结果尚未送回本人会话。', 'The result has not reached your chat yet.');
    return (verified ? text('平台已接收，已读回原对象并核验。', 'The platform accepted the request and the original item was verified. ')
      : text('平台已接收，尚未核验原对象。请核对原回执，不会再次创建。',
        'The platform accepted the request. Check the receipt to verify the original item. No duplicate will be created. ')) + sent;
  };
  return { ...ref, objectId, ...(url ? { url } : {}), status: verified ? 'verified' : 'accepted',
    ...message(summary(chinese), summary(english)) };
}

async function ensureNoMorning(services: DesktopHandoffServices) {
  if ((await listMorningPlans(services.repos.digests)).length) {
    throw new DesktopActionError('已有晨报，请在定时任务核对并调整原计划。未另建，也未更换旧模板。',
      'A morning brief already exists. Adjust it in Scheduled tasks. No new plan was created and its template is unchanged.');
  }
}

// Local, deterministic preview. It never runs the plan, reads private platform
// content, or claims that a draft is already in the real morning report.
function morningOutline(services: DesktopHandoffServices, state: DesktopState, item: DesktopItem, t: Text, firstAt: string | Date) {
  const { timeZone, budget } = services.config;
  const days = item.repeat === 'weekdays' ? t('周一至周五（不按法定调休）', 'Monday to Friday (no holiday adjustments)')
    : item.repeat === 'daily' ? t('每天', 'Every day') : t('待补充频率', 'Choose how often');
  const details = [days + ' ' + (item.time ?? t('待补充时间', 'Choose a time')) + ' · ' + timeZone,
    t('收件人 · ', 'Recipient · ') + (item.target ? t(platform(item.target, t) + '本人', 'Your ' + platform(item.target, t) + ' account')
      : t('待选择本人的接收渠道', 'Choose your delivery channel')),
    t('先给安排建议，再列昨日进展、固定日程和到期事项。最多建议三项成果，等你采纳后才调整今日计划。',
      'The brief suggests a schedule, then lists yesterday’s progress, fixed events, and deadlines. It suggests up to three outcomes. Your plan changes only when you accept them.')];
  let day = typeof firstAt === 'string' ? localDay(firstAt, timeZone).date : undefined;
  if (firstAt instanceof Date && item.repeat && item.time) {
    const now = firstAt;
    for (let offset = 0; offset <= 7; offset++) {
      const date = localDay(now, timeZone, offset).date;
      if (item.repeat === 'weekdays' && [0, 6].includes(new Date(date).getUTCDay())) continue;
      if (localInstant(date, item.time, timeZone) > now) { day = date; break; }
    }
  }
  if (day) {
    const entries = state.items.filter(i => (i.kind === 'event' || i.kind === 'todo') && i.date === day && !i.done && !i.workId)
      .sort((a, b) => (a.time ?? '24:00').localeCompare(b.time ?? '24:00'));
    details.push(t('下次预计 ', 'Next run ') + dateLabel(day, t) + ' · ' + (entries.length
      ? t('当天本地草稿尚未同步，不计入平台来源。', 'Local drafts for this day have not synced and will be excluded from platform data.')
      : t('暂无当天本地草稿。', 'No local drafts for this day.')));
    for (const row of entries.slice(0, 8)) details.push((row.time ?? t('全天', 'All day')) + (row.end ? '–' + row.end : '')
      + (row.kind === 'todo' ? t(' 截止 · ', ' due · ') : ' · ') + row.title);
    if (entries.length > 8) details.push(t('其余 ' + (entries.length - 8) + ' 项见我的安排。',
      'See ' + (entries.length - 8) + ' more in My schedule.'));
  }
  const period = budget.period === 'day' ? t('每日', 'daily') : t('每月', 'monthly');
  const limits = [budget.maxEstimatedCost === null ? null : budget.maxEstimatedCost + ' ' + budget.currency,
    budget.maxRequests === null ? null : budget.maxRequests + t(' 次请求', budget.maxRequests === 1 ? ' request' : ' requests'),
    budget.maxTokens === null ? null : budget.maxTokens + t(' tokens', budget.maxTokens === 1 ? ' token' : ' tokens')].filter(Boolean);
  details.push(t('预览不调用模型。启用后每次生成可能产生费用，', 'Previewing uses no model calls. Each brief may incur model charges. ')
    + (limits.length ? t('工作区' + period + '预算上限为 ' + limits.join('、') + '。', 'Workspace ' + period + ' limits · ' + limits.join(', ') + '.')
      : t('工作区未设置预算上限。', 'No workspace budget limits are set.')));
  return details;
}

async function morning(services: DesktopHandoffServices, scope: DesktopScope, state: DesktopState, item: DesktopItem, input: DesktopHandoffInput) {
  if (state.morningEditorIds.includes(item.id))
    throw new DesktopActionError('请回到首份晨报核对周期、语音和本人接收位置。', 'Review frequency, voice and destination in Morning briefing.');
  const config = services.config, workspaceBinding = input.workspaceBinding;
  if (!item.time || !item.repeat || !item.target || item.paused) throw new DesktopActionError('请先核对晨报的时间、重复方式和本人接收渠道。',
    'Check the brief schedule, frequency, and your delivery channel before enabling it.');
  checkDesktopDependencies(item, state.items, item.target);
  checkMorningSources(item, config);
  if (!scope.owner || config.mode !== 'feishu' || !scope.planSessionId) {
    throw new DesktopActionError('下一步请在环境与接入核对工作区、本人账号、日程和待办的读取权限，以及' + platform(item.target, chinese) + '的本人投递权限。',
      'In Connections, check your workspace and account, calendar and task read access, and delivery to your ' + platform(item.target, english) + ' account.');
  }
  await ensureNoMorning(services);
  const channel = item.target;
  if (!config.enabledWorkers.includes('reminders') || !config.enabledWorkers.includes('skill')
    || !['calendar', 'digest'].some(role => config.enabledWorkers.includes(role))
    || !config.extraBusinessSkills.includes('daily-planning')) {
    throw new DesktopActionError('晨报还需启用提醒、日程或简报及智能工作晨报 Skill。请先核对授权范围，尚未创建计划。',
      'Enable reminders, calendar or digest access, and the morning brief Skill. Check the permissions first. No plan was created.');
  }
  const form = { preset: 'morning', workspaceBinding, timing: { type: item.repeat, time: item.time + ':00' },
    delivery: { channel, mode: 'always', voice: false, overrideQuiet: false }, timeZone: config.timeZone };
  const plans = services.taskPlans;
  const preview = await plans.creationPreview(form).catch(cause => {
    throw new DesktopActionError('尚未核验晨报权限。请到环境与接入检查日程、待办的读取权限和' + platform(channel, chinese) + '本人账号，再核对工作晨报 Skill。',
      'Brief permissions could not be verified. In Connections, check calendar and task read access and your ' + platform(channel, english) + ' account. Then check the morning brief Skill.', { cause });
  });
  const { authorization, nextTimes } = preview, recipient = authorization.delivery;
  const sources = authorization.readTargets ?? [];
  if (!recipient || recipient.channel !== channel || !sources.length || authorization.targets.length || !nextTimes[0]) {
    throw new DesktopActionError('请先核对晨报的本人收件账号、日程和待办的读取范围。不会借用写入授权。',
      'Check your delivery account and read access to calendars and task lists. This brief cannot use write permissions.');
  }
  const fingerprint = taskPlanFingerprint([preview.fingerprint, nextTimes[0], config.budget]);
  const firstAt = nextTimes[0];
  const render = (t: Text) => ({ title: t('确认启用智能工作晨报', 'Enable the morning brief?'),
    details: [...morningOutline(services, state, item, t, firstAt), t('已核验本人收件账号 · ', 'Verified delivery account · ') + recipient.target,
      t('只读取 · ', 'Read only · ') + sources.map(source => platform(source.platform, t) + ' ' + source.sourceId).join(t('、', ', ')),
      t(preview.message, 'The morning brief uses a model to save suggestions. It leaves accepted plans intact. Confirm to save and enable the schedule. No brief has run or been sent yet.')] });
  return { fingerprint, render,
    accept: async () => {
      // Persist the paused plan and its link atomically. Enabling the host's
      // schedule is intentionally outside this transaction and has its own receipt.
      const token = taskPlanFingerprint([scope.sessionId, item.id, input.requestId, input.expectedRevision]);
      const saved = await scope.db.withTransaction(async () => {
        scope.active();
        await ensureNoMorning(services);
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

async function business(services: DesktopHandoffServices, scope: DesktopScope, state: DesktopState, item: DesktopItem, input: DesktopHandoffInput) {
  const config = services.config, calendar = item.kind === 'event', domain = calendar ? 'calendar' : 'todo';
  const timing = desktopTiming(item, config.timeZone);
  if (!item.target && !item.destinationId) throw new DesktopActionError('这项只保存在本地。请先明确要同步的事项和平台。',
    'This item is saved locally. Choose which item and platform to sync.');
  if (!config.enabledWorkers.includes(calendar ? 'calendar' : 'tasks')) {
    throw new DesktopActionError('请先启用对应的日程或待办能力，草稿仍保留。',
      'Enable ' + (calendar ? 'calendar' : 'task') + ' access first. Your draft is still saved.');
  }
  const sources = effectiveSources(config);
  let sourceId = item.destinationId;
  if (item.target && !sourceId) {
    const matches = sources.entries.filter(s => s.enabled && s.access === 'readwrite' && s.domain === domain && s.platform === item.target);
    if (matches.length !== 1) throw new DesktopActionError('请先选择一个可写的' + platform(item.target, chinese) + (calendar ? '日历。' : '待办清单。'),
      'Select one writable ' + platform(item.target, english) + (calendar ? ' calendar.' : ' task list.'));
    sourceId = matches[0]!.id;
  }
  const { source } = selectSource(sources, domain, sourceId ? { sourceId } : {});
  if (item.target && source.platform !== item.target) throw changed();
  checkDesktopDependencies(item, state.items, source.platform);
  const target = await services.sourceRegistry.bind(domain, sourceId ? { sourceId } : {}, 'create');
  if (target.sourceId !== source.id || target.platform !== source.platform || !services.sourceRegistry.isOriginalConnection(target)) throw changed();
  await assertSourceRead(services.sourceRegistry, target);
  const approval: DesktopApproval = { sessionId: scope.sessionId, workspaceId: scope.workspaceId, owner: scope.owner,
    requestId: input.requestId, itemId: item.id, draftHash: taskPlanFingerprint(item), revision: input.expectedRevision, target,
    summary: item.title, ...timing, timeZone: config.timeZone,
    ...(calendar && item.reminderMinutes !== undefined ? { reminderMinutes: item.reminderMinutes } : {}) };
  const render = (t: Text) => {
    const sourceName = config.sources == null ? t(source.name, calendar ? 'Original calendar' : 'Original task list') : source.name;
    const date = item.date ? dateLabel(item.date, t) : t('无截止日期', 'No due date');
    const time = (item.time ? ' ' + item.time : '') + (item.end ? '–' + item.end : '');
    const details = [item.title, date + time + ' · ' + config.timeZone];
    if (item.defaultMinutes !== undefined) details.push(t('已采用你设置的默认时长 ' + item.defaultMinutes + ' 分钟。',
      'Using your default duration of ' + item.defaultMinutes + (item.defaultMinutes === 1 ? ' minute.' : ' minutes.')));
    details.push(platform(target.platform, t) + ' · ' + sourceName + ' · ' + target.resource.id,
      calendar ? t('仅创建这一场日程，提前 ' + (approval.reminderMinutes ?? 5) + ' 分钟提醒，不邀请其他人。',
        'Create only this event with a reminder ' + (approval.reminderMinutes ?? 5) + ' minutes before it starts. No one will be invited.')
        : t('仅创建这一条待办，按原清单核验本人负责范围。不会创建日历提醒。',
          'Create only this task and verify your responsibility in the original list. No calendar reminder will be added.'),
      t('提交后请核对平台回执和原件。本地撤销不能撤回已提交的操作。',
        'After submission, check the receipt and the original item. Local undo cannot reverse a submitted action.'));
    if (target.permission?.verdict === 'attemptable') details.push(t('平台允许尝试创建，实际写入权限和结果以平台回执为准。',
      'The platform permits a creation attempt. Check its receipt for the actual permission and outcome.'));
    return { title: calendar ? t('确认同步日程', 'Sync this event?') : t('确认同步待办', 'Sync this task?'), details };
  };
  return { render,
    fingerprint: taskPlanFingerprint({ ...approval, target: { ...target, checkedAt: undefined } }),
    accept: () => services.admit(approval) };
}

/** Called only for the trusted local panel. No destination, worker arguments
 * or plan settings are taken from the confirmation payload. */
export async function desktopHandoff(services: DesktopHandoffServices, scope: DesktopScope, input: DesktopHandoffInput): Promise<DesktopHandoffResult> {
  const t = input.locale === 'en' ? english : chinese;
  try { return await handoff(services, scope, input, t); }
  catch (error) {
    const evidence = explanation(services, error);
    const { zh, en } = evidence.desktopMessage;
    throw Object.assign(new Error(t(zh, en), { cause: error }), { evidence });
  }
}

async function handoff(services: DesktopHandoffServices, scope: DesktopScope, input: DesktopHandoffInput, t: Text): Promise<DesktopHandoffResult> {
  if (!['preview', 'confirm', 'inspect'].includes(input.op) || !input.workspaceBinding || !input.id) throw changed();
  const state = await desktopRead(scope);
  const item = state.items.find(row => row.id === input.id);
  if (!item) throw changed();
  if (input.op === 'inspect' || item.workId || item.planId) {
    const result = { state, receipt: await receipt(services, scope, item, t) };
    scope.active();
    return result;
  }
  if (item.kind !== 'brief' && (!scope.owner || services.config.mode !== 'feishu')) {
    throw new DesktopActionError('仍是本地草稿。请先到环境与接入核对本人账号、来源和业务权限。',
      'This is still a local draft. Check your account, sources, and permissions in Connections.');
  }
  if (!input.requestId?.trim() || input.requestId.length > 200 || input.expectedRevision !== state.revision) throw changed();
  if (input.op === 'confirm') {
    if (input.confirm !== true) throw changed();
    await services.verify();
  }
  let prepared;
  try {
    prepared = item.kind === 'brief' ? await morning(services, scope, state, item, input) : await business(services, scope, state, item, input);
  } catch (error) {
    scope.active();
    if (input.op !== 'preview' || item.kind !== 'brief') throw error;
    const { desktopMessage: { zh, en }, desktopDiagnostic } = explanation(services, error);
    const now = new Date();
    const copy = previewCopy(input, text => ({
      title: text('工作晨报预览', 'Morning brief preview'),
      details: [...morningOutline(services, state, item, text, now), text('尚未创建或启用计划。', 'No plan was created or enabled. ') + text(zh, en)],
    }));
    return { state, preview: { ...copy, diagnostic: desktopDiagnostic,
      blocked: true, requestId: input.requestId, fingerprint: '' } };
  }
  scope.active();
  const fingerprint = taskPlanFingerprint([input.workspaceBinding, scope.workspaceId, scope.sessionId, scope.owner,
    input.requestId, state.revision, item, prepared.fingerprint]);
  if (input.op === 'preview') return { state, preview: { ...previewCopy(input, prepared.render), fingerprint, requestId: input.requestId } };
  if (input.confirm !== true || input.fingerprint !== fingerprint) throw changed();
  try { await prepared.accept(); }
  catch (error) {
    const after = (await desktopRead(scope)).items.find(row => row.id === item.id);
    if (!after?.workId && !after?.planId) throw error;
  }
  const current = await desktopRead(scope), bound = current.items.find(row => row.id === item.id);
  if (!bound || (!bound.workId && !bound.planId)) throw changed();
  const result = { state: current, receipt: await receipt(services, scope, bound, t) };
  scope.active();
  return result;
}

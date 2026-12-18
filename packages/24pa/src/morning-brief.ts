import type { PaConfig, TtsConfig } from './config.js';
import type { Repos } from './repo.js';
import type { SkillApplications } from './skill-applications.js';
import type { SourceCalendar } from './source-calendar.js';
import type { SourceTodo } from './source-todo.js';
import type { TaskPlanEngine } from './task-plan-engine.js';
import type { TtsSynth } from './tts.js';
import type { visibleMorningProgress } from './planning-projection.js';
import type { SourceTarget } from './source-registry.js';
import type { TaskPlanRow } from './repo/task-plan.js';
import type { OutboxRow } from './repo/outbox.js';
import { localDay } from './calendar-time.js';
import { acceptedMessageState } from './message-proof.js';
import { desktopBind, desktopCommit, desktopRead, type DesktopItem, type DesktopScope } from './desktop-journal.js';
import { goalStep, saveGoalProof } from './desktop-goal-proof.js';
import { checkDesktopDependencies, checkMorningSources } from './desktop-work.js';
import { trialReport } from './skill-app-trial.js';
import { MORNING_APPLICATION, applicationSchedule, firstSend, type AppSchedule } from './skill-app-draft.js';
import { jsonFingerprint } from './util.js';
import type { TaskPlanAccess } from './task-plan-access.js';
import { sameBusinessSource } from './business-read-scope.js';
import { manualPlanOccurrence, planEvidence } from './plan-occurrence-evidence.js';
import { previewPlanTimes } from './plan-time.js';
import { listMorningPlans } from './task-plan.js';
import { taskPlanForm } from './task-plan-service.js';

export interface MorningServices {
  config: PaConfig;
  repos: Repos;
  applications: Pick<SkillApplications, 'preview' | 'change'>;
  planEngine: Pick<TaskPlanEngine, 'previewRun' | 'runNow'>;
  sourceCalendar: Pick<SourceCalendar, 'query'>;
  sourceTodo: Pick<SourceTodo, 'query'>;
  voiceCredential(): boolean;
  previous(date: string, zone: string, targets: SourceTarget[]): Promise<Yesterday>;
  verifyDelivery: TaskPlanAccess['verifyDelivery'];
  synth(): TtsSynth | null;
}

export type MorningAction = 'read' | 'preview' | 'listen' | 'save' | 'enable' | 'send' | 'previewSend';

export interface MorningRequest {
  action: MorningAction;
  itemId?: unknown;
  planId?: unknown;
  goalId?: unknown;
  schedule?: unknown;
  draftVersion?: unknown;
  expectedRevision?: unknown;
  requestId?: unknown;
  fingerprint?: unknown;
  confirm?: unknown;
}
type Report = Awaited<ReturnType<typeof trialReport>>;
type Yesterday = Awaited<ReturnType<typeof visibleMorningProgress>>;
const changed = () => new Error('工作区、晨报或本人授权已变化，请重新核对原记录。');

export function morningCopy(report: Report, previous: Yesterday, english = false) {
  const time = new Intl.DateTimeFormat(english ? 'en-GB' : 'zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle:'h23', timeZone: report.timeZone });
  const events: string[] = [], tasks: string[] = [];
  const progress = previous.progress.map(row => row.title + ' · ' + row.detail);
  const reasons = english ? {
    review: 'No review was recorded yesterday. Current status cannot establish when work was completed.',
    plan: 'Some progress was omitted because the original accepted plan could not be verified.',
    access: 'Some progress was omitted because access to a source or assignment has changed.',
    evidence: 'Some progress was omitted because supporting evidence was missing.',
  } : {
    review: '昨日未记录复盘，当前完成状态不能说明进展发生于昨日。',
    plan: '昨日复盘对应的原采纳项无法核实，相关进展未列入。',
    access: '昨日部分进展涉及的来源或交办授权已变化，未列入。',
    evidence: '昨日有缺少依据的进展，未列入。',
  };
  const gaps = new Set(previous.missing.map(reason => reasons[reason]));
  for (const line of english ? report.coverageEn ?? [] : report.coverage) gaps.add(line);
  for (const source of report.facts) {
    const name = english ? report.sourceNamesEn?.get(source.sourceId) ?? source.name : source.name;
    for (const event of source.events ?? []) {
      if (event.stale || !Number.isFinite(Date.parse(event.start))) {
        gaps.add(english ? `Unverified events from ${name} were excluded.` : name + '有未核实的日程，未列入。');
        continue;
      }
      events.push(time.format(new Date(event.start)) + ' ' + event.summary + ' · ' + name);
    }
    for (const task of source.tasks ?? []) {
      if (task.stale) {
        gaps.add(english ? `Unverified tasks from ${name} were excluded.` : name + '有未核实的待办，未列入。');
        continue;
      }
      if (['completed','cancelled','canceled','done'].includes(task.status)) continue;
      const due = typeof task.dueAt === 'string' && Number.isFinite(Date.parse(task.dueAt)) ? new Date(task.dueAt) : null;
      const day = due ? localDay(due, report.timeZone).date : task.dueDate;
      if (day !== report.first) continue;
      tasks.push((due ? time.format(due) : english ? 'Today' : '当天') + ' ' + task.summary + ' · ' + name);
    }
  }
  function section(title: string, lines: string[]) {
    const more = lines.length - 10;
    return [title, ...(lines.length ? lines.slice(0, 10) : [english ? 'No verified entries.' : '当前可核实的资料中没有记录。']),
      ...(more > 0 ? [english ? `${more} more not shown.` : `另有 ${more} 项未展开。`] : [])].join('\n');
  }
  if (english) return ['Morning brief · ' + report.first, section("Yesterday’s progress", progress), section("Today’s schedule", events.sort()),
    section('Due today', tasks.sort()), section('Sources and limitations', [...gaps])].join('\n\n');
  return ['工作晨报 · ' + report.first, section('昨日进展', progress), section('今日日程', events.sort()),
    section('今日到期', tasks.sort()), section('资料范围', [...gaps])].join('\n\n');
}

export function morningVoice(tts: TtsConfig, credential: boolean) {
  const { engine, voice, speed = 1 } = tts, cloud = engine === 'volcengine';
  const available = cloud ? !!credential && !!voice : engine === 'melo';
  const sample = '早上好。这里是你的工作晨报，请先核对今天的安排。';
  return { engine, cloud, voice, speed, available, sample, fingerprint: jsonFingerprint([engine, voice, speed, available, sample]) };
}

export async function listenMorning(voice: ReturnType<typeof morningVoice>, input: Pick<MorningRequest, 'confirm' | 'fingerprint'>, synth: TtsSynth | null) {
  if (!voice.available || !synth || input.confirm !== true || input.fingerprint !== voice.fingerprint) throw changed();
  try {
    const content = await synth(voice.sample);
    if (!content.length || content.length > 2 * 1024 * 1024) throw new Error();
    return { audio: 'data:audio/ogg;base64,' + content.toString('base64') };
  } catch {
    throw new Error('试听失败。请检查语音配置，也可以选仅文字。已保留文稿，未发送晨报。');
  }
}

export function trialStatus(rows: OutboxRow[], reviewed?: ReadonlySet<OutboxRow['id']>) {
  if (!rows.length) return 'generated';
  if (rows.some(r => r.status === 'unknown' || r.status === 'sent' && !r.message_id && !r.acceptance)) return 'unknown';
  if (rows.some(r => ['pending','sending'].includes(r.status))) return 'pending';
  if (rows.some(r => r.status !== 'sent')) return rows.some(r => r.status === 'sent') ? 'partial' : 'failed';
  return acceptedMessageState(rows, reviewed);
}

async function receipt(services: MorningServices, plan: TaskPlanRow) {
  const repos = services.repos, key = firstSend(plan.id);
  const original = await manualPlanOccurrence(repos, plan.id, key);
  if (!original) return null;
  const proof = await planEvidence(repos, original);
  const notices = proof.runId ? await repos.planResults.inspect(proof.runId) : [];
  const result = notices.find(n => n.kind === 'result');
  const rows = result?.deliveries.map(row => row.outbox) ?? [];
  const active = rows.filter(row => row.status !== 'redirected');
  const reviewed = new Set(result?.deliveries.filter(row => row.changes.some(({record}) =>
    record.actor === 'owner' && record.op === 'review' && record.outcome === 'sent')).map(row => row.outbox.id));
  const destination = result?.destination ?? original.snapshot.authorization?.delivery;
  const state = proof.runStatus === 'completed' ? !proof.resultHash ? 'unknown' : trialStatus(active, reviewed)
    : proof.runStatus && ['running','pending','waiting'].includes(proof.runStatus) ? 'running'
    : proof.runStatus === 'needs_reconciliation' ? 'unknown' : 'failed';
  return { state, triggerId: original.id, runId: proof.runId, versionId: proof.versionId, planId: plan.id, channel: destination?.channel,
    target: destination?.target, at: original.created_at, fallback: !!result?.fallback,
    deliveries: rows.map(row => ({ id: row.id, channel: row.channel, target: row.target, kind: row.kind, state: row.status,
      at: row.sent_at, platformId: row.message_id, basis: row.acceptance?.basis })) };
}

function savedSchedule(row: TaskPlanRow): AppSchedule | undefined {
  if (!row.task_config) return;
  const timing = taskPlanForm(row).timing as { type:string; time?:string; weekdays?:number[] };
  if (!['daily','weekly','weekdays'].includes(timing.type)) return;
  return applicationSchedule({ repeat:timing.type, time:timing.time?.slice(0,5), weekdays:timing.weekdays,
    channel:row.task_config.delivery.channel, voice:row.task_config.delivery.voice }, row.task_config.timeZone);
}

async function planStatus(services: MorningServices, row: TaskPlanRow) {
  const active = row.status === 'active' && row.owner_enabled && !row.delete_when_idle && !row.recycled_at &&
    !(await services.repos.taskPlans.blocks(row.id)).length;
  const legacy = row.task_config?.skillId !== MORNING_APPLICATION;
  const schedule = savedSchedule(row);
  return { id:row.id, title:row.title, active, legacy, schedule, target:row.task_authorization?.delivery?.target,
    firstAt:active && schedule ? previewPlanTimes(row.schedule_spec).times[0] : undefined, versionId:row.task_authorization?.skill.versionId };
}

export async function runMorningBrief(services: MorningServices, scope: DesktopScope, workspaceBinding: string | null, input: MorningRequest) {
  const { config } = services;
  const voice = morningVoice(config.tts, services.voiceCredential());
  const state = await desktopRead(scope);
  const briefs = state.items.filter(i => i.kind === 'brief' && !i.done);
  const drafts = briefs.filter(i => !i.planId);
  const selected = input.itemId ? briefs.find(i => i.id === input.itemId)
    : !input.planId && drafts.length === 1 ? drafts[0] : undefined;
  if (input.itemId && !selected) throw changed();
  const plans = await listMorningPlans(services.repos.digests);
  const requestedId = input.planId ?? selected?.planId;
  const original = requestedId ? plans.find(p => p.id === requestedId) : selected ? undefined : plans[0];
  if (requestedId && (!original || selected && requestedId !== selected.planId)) throw changed();
  // A default plan and an explicitly selected plan share the same source
  // briefing, its exclusions and its version.
  const item = selected ?? (original && briefs.find(i => i.planId === original.id));
  const voiceStep = item?.sourceId ? state.items.find(i =>
    i.kind === 'goal' && i.sourceId === item.sourceId && i.title === 'voice') : undefined;
  const wantsVoice = item?.target === 'feishu' && !!voiceStep && !voiceStep.paused && !voiceStep.listenOnly;
  const preferredChannel = original || item?.excludedChannels?.length ? 'none' : config.preferences?.notify ?? 'none';
  const stored = applicationSchedule({ voice: wantsVoice, ...item?.briefSchedule, repeat:item?.repeat ?? item?.briefSchedule?.repeat ?? 'weekdays',
    time:item?.time ?? item?.briefSchedule?.time ?? '08:00', channel:item?.target ?? item?.briefSchedule?.channel ?? preferredChannel }, config.timeZone);
  // The journal revision covers every request. Bind the preview to the saved
  // briefing, independently of the proposed changes and of unrelated edits.
  const linkedVoice = voiceStep?.listenOnly ? undefined : voiceStep;
  const snapshot = (itemId = item?.id, schedule = stored, paused = !!linkedVoice?.paused) => ({
    itemId, schedule, draftVersion:jsonFingerprint([itemId, schedule, linkedVoice && [linkedVoice.id, paused]]),
  });
  const current = snapshot();
  const view = async (plan: TaskPlanRow | undefined = original, draft = current) => ({
    voice, revision:state.revision, timeZone:config.timeZone, ...draft,
    plan:plan ? await planStatus(services, plan) : null, receipt:plan ? await receipt(services,plan) : null,
  });
  scope.active();
  if (input.action === 'read') return view();
  if (input.action === 'preview' && (item || input.draftVersion !== undefined) &&
      input.draftVersion !== current.draftVersion) return view();
  if (input.action === 'listen') {
    // A sample from the editor of this specific brief also belongs to its
    // voice step. A standalone sample must never complete an unrelated goal.
    const goalId = input.goalId !== undefined ? goalStep(state.items, input.goalId, 'voice')
      : voiceStep && !voiceStep.paused && item?.id === input.itemId ? voiceStep.sourceId : undefined;
    if (goalId && (item?.sourceId !== goalId || item.id !== input.itemId)) throw changed();
    const audio = await listenMorning(voice, input, services.synth());
    scope.active();
    if (goalId) await saveGoalProof(services.repos.health, scope, goalId, 'voice', voice.fingerprint,
      { state: 'generated', checkedAt: new Date().toISOString() });
    return audio;
  }
  if (item?.paused) throw new Error('本项晨报已暂缓，请先回到原交办继续。');
  if (input.action !== 'save') checkMorningSources(item, config);
  if (input.action === 'send' || input.action === 'previewSend') {
    if (!original || requestedId !== original.id || original.task_config?.skillId !== MORNING_APPLICATION ||
        original.session_id !== scope.planSessionId || !original.task_authorization?.delivery) throw changed();
    const prior = await receipt(services,original);
    if (prior) return { receipt:prior, repeated:true };
    const plan = await planStatus(services, original);
    if (!plan.active || !plan.schedule || original.task_config.delivery.mode !== 'always') throw changed();
    const request = { workspaceBinding, id:original.id };
    const check = await services.planEngine.previewRun(request);
    // A scheduled WeChat run may continue while offline. A first test delivery
    // explicitly requests this recipient now, so recheck the chosen generation.
    if (check.authorization.delivery?.channel === 'weixin') await services.verifyDelivery(check.authorization.delivery);
    if (check.authorization.skill.versionId !== plan.versionId) throw new Error('原计划版本已变化，请先核对原计划。');
    const fingerprint = jsonFingerprint([check.fingerprint, config.budget, voice.fingerprint]);
    if (input.action === 'previewSend') return { plan, fingerprint, voice };
    if (input.confirm !== true || fingerprint !== input.fingerprint) throw changed();
    scope.active();
    await services.planEngine.runNow({ ...request, requestId:firstSend(original.id), confirm:true, fingerprint:check.fingerprint });
    return { receipt:await receipt(services,original) };
  }
  const schedule = applicationSchedule(input.schedule, config.timeZone);
  if (input.action === 'save') {
    if (input.confirm !== true || input.expectedRevision !== state.revision || item?.planId || typeof input.requestId !== 'string') throw changed();
    const draft: DesktopItem = { ...(item ?? { id:'brief-' + jsonFingerprint([scope.sessionId,input.requestId]).slice(0,32), kind:'brief', title:'工作晨报' }),
      time:schedule.time, repeat:schedule.repeat === 'weekly' ? undefined : schedule.repeat,
      target:schedule.channel === 'wecom' || schedule.channel === 'feishu' ? schedule.channel : undefined, briefSchedule:schedule };
    // Undo hashes use the canonical form of exactly what survives JSON storage.
    if (!draft.repeat) delete draft.repeat;
    if (!draft.target) delete draft.target;
    // Save the selected format and its pending step as one reversible edit.
    // A separate request to hear a sample is independent of delivery format.
    const pauseVoice = schedule.voice === stored.voice ? !!linkedVoice?.paused : !schedule.voice;
    const items = item ? state.items.map(row => {
      if (row === item) return draft;
      if (row === linkedVoice && !!row.paused !== pauseVoice)
        return { ...row, paused:pauseVoice };
      return row;
    }) : [...state.items, draft];
    const saved = await desktopCommit(scope,{ expectedRevision:state.revision, requestId:input.requestId, origin:'panel', label:'保存晨报草稿', items });
    return { ...await view(undefined,snapshot(draft.id,schedule,pauseVoice)), revision:saved.revision };
  }
  if (schedule.channel !== 'none')
    checkDesktopDependencies(item ?? { kind:'brief',title:'工作晨报',id:'preview' }, state.items,schedule.channel);
  const proposal = { id:MORNING_APPLICATION, workspaceBinding, purpose:'enable', schedule };
  if (input.action === 'enable') {
    if (input.confirm !== true || typeof input.requestId !== 'string' || !input.fingerprint || schedule.voice && !voice.available) throw changed();
    if (original) {
      if (original.task_config?.skillId !== MORNING_APPLICATION || jsonFingerprint(savedSchedule(original)) !== jsonFingerprint(schedule)) throw changed();
      return view();
    }
    if (input.expectedRevision !== state.revision || item && jsonFingerprint(stored) !== jsonFingerprint(schedule)) throw changed();
    const check = await services.applications.preview(proposal);
    if (check.purpose !== 'enable' || !check.authorization || !check.fingerprint ||
        input.fingerprint !== jsonFingerprint([check.fingerprint, voice.fingerprint, config.budget, state.revision, item?.id])) throw changed();
    scope.active();
    const result = await services.applications.change({ ...proposal, op:'enable', confirm:true, fingerprint:check.fingerprint,requestId:input.requestId });
    if (!('plan' in result) || !result.plan) throw changed();
    scope.active();
    if (item) await desktopBind(scope,{ id:item.id, planId:result.plan.id,expectedRevision:state.revision,requestId:input.requestId });
    return view(result.plan);
  }
  // Resolve the proposed read permissions first. The preview can then use
  // the verified targets, including sources verified for the first time here.
  const check = !original && await services.applications.preview(proposal);
  const trial = await services.applications.preview({ id:MORNING_APPLICATION, workspaceBinding, purpose:'trial' });
  if (trial.purpose !== 'trial') throw changed();
  // A later grant for another calendar or task list must not widen a preview
  // of an existing plan. Missing or changed sources remain explicit.
  const fixed = original?.task_authorization?.readTargets ?? [];
  const targets = original ? trial.targets.filter(t => fixed.some(row => sameBusinessSource(row,t))) : trial.targets;
  const missing = trial.missing.map(({text,textEn}) => ({text,textEn}));
  if (original && (!fixed.length || fixed.length !== targets.length || targets.length !== trial.targets.length)) {
    missing.push({ text:'仅列原计划已授权且当前可核验的来源。请在原计划核对未覆盖的日程或待办。',
      textEn:'Only verified sources authorized for the original schedule are included. Check that schedule for missing calendars or task lists.' });
  }
  const report = await trialReport('day', {timeZone:schedule.timeZone, targets, missing, permissions:trial.permissions},
    {calendar:services.sourceCalendar,todo:services.sourceTodo});
  const previous = await services.previous(report.first, schedule.timeZone, targets.filter(target => report.facts.some(row => row.sourceId === target.sourceId)));
  const text = morningCopy(report, previous), textEn = morningCopy(report, previous, true);
  scope.active();
  const enable = check && check.purpose === 'enable' ? { target:check.authorization?.delivery?.target, authorization:check.authorization,
    sourceLabels:check.sourceLabels,
    firstAt:check.firstAt, grant:check.grant, missing:check.missing, permissions:check.permissions, versionId:check.versionId, trialCount:check.trialCount,
    fingerprint:check.authorization && check.fingerprint ? jsonFingerprint([check.fingerprint,voice.fingerprint,config.budget,state.revision,item?.id]) : null,
    needsSave:!!item && jsonFingerprint(stored) !== jsonFingerprint(schedule) } : null;
  if (enable?.authorization?.readTargets?.some(source => !targets.some(target => sameBusinessSource(source,target)))) {
    enable.missing.push({code:'scope', text:'计划可用的来源与本次读取不一致，请重新核对资料并预览。'});
    enable.fingerprint = null;
  }
  return { ...await view(), schedule, text, textEn, enable };
}

import type { PaRuntime } from './runtime.js';
import type { TtsConfig } from './config.js';
import type { TtsSynth } from './tts.js';
import type { WorkPlanning } from './work-planning.js';
import type { TaskPlanRow } from './repo/task-plan.js';
import type { OutboxRow } from './repo/outbox.js';
import { localDay } from './calendar-time.js';
import { desktopBind, desktopCommit, desktopRead, type DesktopItem, type DesktopScope } from './desktop-journal.js';
import { checkDesktopDependencies } from './desktop-work.js';
import { trialReport } from './skill-app-trial.js';
import { MORNING_APPLICATION, applicationSchedule, type AppSchedule } from './skill-app-draft.js';
import { taskPlanFingerprint as hash } from './task-plan-access.js';
import type { TaskPlanAccess } from './task-plan-access.js';
import { sameBusinessSource } from './business-read-scope.js';
import { planTriggerId } from './repo/plan-trigger.js';
import { planEvidence } from './plan-occurrence-evidence.js';
import { previewPlanTimes } from './plan-time.js';
import { serviceKind } from './plan-conversation.js';
import { taskPlanForm } from './task-plan-service.js';

type Input = Record<string, unknown>;
type Report = Awaited<ReturnType<typeof trialReport>>;
type Yesterday = Awaited<ReturnType<WorkPlanning['previousDay']>>;
const changed = () => new Error('工作区、晨报或本人授权已变化，请重新核对原记录。');

export function morningCopy(report: Report, previous: Yesterday) {
  const time = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle:'h23', timeZone: report.timeZone });
  const events: string[] = [], tasks: string[] = [], progress: string[] = [];
  const gaps = new Set([...report.coverage, ...previous.missing]);
  for (const source of report.facts) {
    for (const event of source.events ?? []) {
      if (event.stale || !Number.isFinite(Date.parse(event.start))) { gaps.add(source.name + '有未核实的日程，未列入。'); continue; }
      events.push(time.format(new Date(event.start)) + ' ' + event.summary + ' · ' + source.name);
    }
    for (const task of source.tasks ?? []) {
      if (task.stale) { gaps.add(source.name + '有未核实的待办，未列入。'); continue; }
      if (['completed','cancelled','canceled','done'].includes(task.status)) continue;
      const due = typeof task.dueAt === 'string' && Number.isFinite(Date.parse(task.dueAt)) ? new Date(task.dueAt) : null;
      const day = due ? localDay(due, report.timeZone).date : task.dueDate;
      if (day !== report.first) continue;
      tasks.push((due ? time.format(due) : '当天') + ' ' + task.summary + ' · ' + source.name);
    }
  }
  const accepted = previous.reviewedPlan?.content.accepted?.items;
  for (const result of previous.review?.content.results ?? []) {
    const entry = accepted?.find(item => item.id === result.itemId);
    if (!entry || result.status === 'unknown' || result.evidence === 'unknown') { gaps.add('昨日有缺少依据的进展，未列入。'); continue; }
    progress.push(entry.title + ' · ' + result.detail);
  }
  function section(title: string, lines: string[]) {
    return [title, ...(lines.length ? lines.slice(0, 10) : ['当前可核实的资料中没有记录。']),
      ...(lines.length > 10 ? ['另有 ' + (lines.length - 10) + ' 项未展开。'] : [])].join('\n');
  }
  return ['工作晨报 · ' + report.first, section('昨日进展', progress), section('今日日程', events.sort()),
    section('今日到期', tasks.sort()), section('资料范围', [...gaps])].join('\n\n');
}

export function morningVoice(tts: TtsConfig, credential: boolean) {
  const { engine, voice, speed = 1 } = tts, cloud = engine === 'volcengine';
  const available = cloud ? !!credential && !!voice : engine === 'melo';
  const sample = '早上好。这里是你的工作晨报，请先核对今天的安排。';
  return { engine, cloud, voice, speed, available, sample, fingerprint: hash([engine, voice, speed, available, sample]) };
}

export async function listenMorning(voice: ReturnType<typeof morningVoice>, input: Input, synth: TtsSynth | null) {
  if (!voice.available || !synth || input.confirm !== true || input.fingerprint !== voice.fingerprint) throw changed();
  try {
    const content = await synth(voice.sample);
    if (!content.length || content.length > 2 * 1024 * 1024) throw new Error();
    return { audio: 'data:audio/ogg;base64,' + content.toString('base64') };
  } catch {
    throw new Error('试听失败。请检查语音配置，也可以选仅文字。已保留文稿，未发送晨报。');
  }
}

export function trialStatus(rows: OutboxRow[]) {
  if (!rows.length) return 'generated';
  if (rows.some(r => r.status === 'unknown' || r.status === 'sent' && !r.message_id && !r.acceptance)) return 'unknown';
  if (rows.some(r => ['pending','sending'].includes(r.status))) return 'pending';
  if (rows.some(r => r.status !== 'sent')) return rows.some(r => r.status === 'sent') ? 'partial' : 'failed';
  return rows.some(r => r.acceptance?.basis === 'owner_visible') ? 'owner' : 'accepted';
}

// A first sample is one manual occurrence per plan. The immutable ID and its
// receipt survive browser reloads, double clicks and host reactivation.
const firstSend = (id: string) => 'morning-' + hash(['first-send', id]);
async function receipt(runtime: PaRuntime, plan: TaskPlanRow) {
  const repos = runtime.repos!, key = firstSend(plan.id);
  const original = await repos.planTriggers.get(planTriggerId(plan.id, 'manual:' + key, key));
  if (!original) return null;
  const proof = await planEvidence(repos, original);
  const notices = proof.runId ? await repos.planResults.inspect(proof.runId) : [];
  const result = notices.find(n => n.kind === 'result');
  const rows = result?.deliveries.map(row => row.outbox) ?? [];
  const active = rows.filter(row => row.status !== 'redirected');
  const ownerConfirmed = result?.deliveries.some(row => row.changes.some(({record}) =>
    record.actor === 'owner' && record.op === 'review' && record.outcome === 'sent'));
  const destination = result?.destination ?? original.snapshot.authorization?.delivery;
  const status = trialStatus(active);
  const state = proof.runStatus === 'completed' ? !proof.resultHash ? 'unknown' : ownerConfirmed && status === 'accepted' ? 'owner' : status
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

async function planStatus(runtime: PaRuntime, row: TaskPlanRow) {
  const active = row.status === 'active' && row.owner_enabled && !row.delete_when_idle && !row.recycled_at &&
    !(await runtime.repos!.taskPlans.blocks(row.id)).length;
  const legacy = row.task_config?.skillId !== MORNING_APPLICATION;
  const schedule = savedSchedule(row);
  return { id:row.id, title:row.title, active, legacy, schedule, target:row.task_authorization?.delivery?.target,
    firstAt:active && schedule ? previewPlanTimes(row.schedule_spec).times[0] : undefined, versionId:row.task_authorization?.skill.versionId };
}

export async function morningPreview(runtime: PaRuntime, scope: DesktopScope, input: Input,
  services: { previous: WorkPlanning['previousDay']; verifyDelivery: TaskPlanAccess['verifyDelivery']; synth: () => TtsSynth | null }) {
  const config = runtime.config!, workspaceBinding = input.workspaceBinding;
  const voice = morningVoice(config.tts, !!runtime.secretValue('volcTtsKey'));
  const state = await desktopRead(scope);
  const briefs = state.items.filter(i => i.kind === 'brief' && !i.done);
  const item = input.itemId ? briefs.find(i => i.id === input.itemId) : briefs.find(i => !i.planId);
  if (input.itemId && !item) throw changed();
  const plans = (await runtime.repos!.digests.listPlans() as TaskPlanRow[]).filter(row => !row.recycled_at && serviceKind(row) === 'morning');
  const requestedId = input.planId ?? item?.planId;
  const original = requestedId ? plans.find(p => p.id === requestedId) : plans[0];
  if (requestedId && (!original || item?.planId && requestedId !== item.planId)) throw changed();
  const stored = applicationSchedule({ ...item?.briefSchedule, repeat:item?.repeat ?? item?.briefSchedule?.repeat ?? 'weekdays',
    time:item?.time ?? item?.briefSchedule?.time ?? '08:00', channel:item?.target ?? item?.briefSchedule?.channel ?? (original ? 'none' : config.preferences?.notify ?? 'none') }, config.timeZone);
  const view = async (plan: TaskPlanRow | undefined = original) => ({
    workspaceBinding, voice, revision:state.revision, itemId:item?.id, timeZone:config.timeZone,
    schedule:stored,
    plan:plan ? await planStatus(runtime, plan) : null, receipt:plan ? await receipt(runtime,plan) : null,
  });
  scope.active();
  if (input.op === 'morning_read') return view();
  if (input.op === 'morning_listen') return listenMorning(voice, input, services.synth());
  if (item?.paused) throw new Error('本项晨报已暂缓，请先回到原交办继续。');
  if (input.op === 'morning_send' || input.op === 'morning_send_preview') {
    if (!original || requestedId !== original.id || original.task_config?.skillId !== MORNING_APPLICATION ||
        original.session_id !== scope.planSessionId || !original.task_authorization?.delivery) throw changed();
    const prior = await receipt(runtime,original);
    if (prior) return { receipt:prior, repeated:true };
    const plan = await planStatus(runtime, original);
    if (!plan.active || !plan.schedule || original.task_config.delivery.mode !== 'always') throw changed();
    const request = { workspaceBinding, id:original.id };
    const check = await runtime.planEngine.previewRun(request);
    // A scheduled WeChat run may continue while offline. A first test delivery
    // explicitly requests this recipient now, so recheck the chosen generation.
    if (check.authorization.delivery?.channel === 'weixin') await services.verifyDelivery(check.authorization.delivery);
    if (check.authorization.skill.versionId !== plan.versionId) throw new Error('原计划版本已变化，请先核对原计划。');
    const fingerprint = hash([check.fingerprint, config.budget, voice.fingerprint]);
    if (input.op === 'morning_send_preview') return { plan, fingerprint, voice };
    if (input.confirm !== true || fingerprint !== input.fingerprint) throw changed();
    scope.active();
    await runtime.planEngine.runNow({ ...request, requestId:firstSend(original.id), confirm:true, fingerprint:check.fingerprint });
    return { receipt:await receipt(runtime,original) };
  }
  const schedule = applicationSchedule(input.schedule, config.timeZone);
  if (input.op === 'morning_save') {
    if (input.confirm !== true || input.expectedRevision !== state.revision || item?.planId || typeof input.requestId !== 'string') throw changed();
    const draft: DesktopItem = { ...(item ?? { id:'brief-' + hash([scope.sessionId,input.requestId]).slice(0,32), kind:'brief', title:'工作晨报' }),
      time:schedule.time, repeat:schedule.repeat === 'weekly' ? undefined : schedule.repeat,
      target:schedule.channel === 'wecom' || schedule.channel === 'feishu' ? schedule.channel : undefined, briefSchedule:schedule };
    // Undo hashes use the canonical form of exactly what survives JSON storage.
    if (!draft.repeat) delete draft.repeat;
    if (!draft.target) delete draft.target;
    const saved = await desktopCommit(scope,{ expectedRevision:state.revision, requestId:input.requestId, origin:'panel', label:'保存晨报草稿',
      items:item ? state.items.map(i => i.id === item.id ? draft : i) : [...state.items, draft] });
    return { ...await view(), itemId:draft.id, schedule, revision:saved.revision };
  }
  if (!['morning_preview','morning_enable'].includes(String(input.op))) throw changed();
  if (schedule.channel === 'wecom' || schedule.channel === 'feishu')
    checkDesktopDependencies(item ?? { kind:'brief',title:'工作晨报',id:'preview' }, state.items,schedule.channel);
  const proposal = { id:MORNING_APPLICATION, workspaceBinding, purpose:'enable', schedule };
  if (input.op === 'morning_enable') {
    if (input.confirm !== true || typeof input.requestId !== 'string' || !input.fingerprint || schedule.voice && !voice.available) throw changed();
    if (original) {
      if (original.task_config?.skillId !== MORNING_APPLICATION || hash(savedSchedule(original)) !== hash(schedule)) throw changed();
      return view();
    }
    if (input.expectedRevision !== state.revision || item && hash(stored) !== hash(schedule)) throw changed();
    const check = await runtime.applications.preview(proposal);
    if (check.purpose !== 'enable' || !check.authorization || !check.fingerprint ||
        input.fingerprint !== hash([check.fingerprint, voice.fingerprint, config.budget, state.revision, item?.id])) throw changed();
    scope.active();
    const result = await runtime.applications.change({ ...proposal, op:'enable', confirm:true, fingerprint:check.fingerprint,requestId:input.requestId });
    if (!('plan' in result) || !result.plan) throw changed();
    scope.active();
    if (item) await desktopBind(scope,{ id:item.id, planId:result.plan.id,expectedRevision:state.revision,requestId:input.requestId });
    return view(result.plan);
  }
  const trial = await runtime.applications.preview({ id:MORNING_APPLICATION, workspaceBinding, purpose:'trial' });
  if (trial.purpose !== 'trial') throw changed();
  // A later grant for another calendar or task list must not widen a preview
  // of an existing plan. Missing or changed sources remain explicit.
  const fixed = original?.task_authorization?.readTargets ?? [];
  const targets = original ? trial.targets.filter(t => fixed.some(row => sameBusinessSource(row,t))) : trial.targets;
  const missing = [...trial.missing];
  if (original && (!fixed.length || fixed.length !== targets.length || targets.length !== trial.targets.length))
    missing.push('仅列原计划已授权且当前可核验的来源。请在原计划核对未覆盖的日程或待办。');
  const report = await trialReport({title:'工作晨报',goal:'',steps:'',output:'',period:'day',sources:['calendar','todo']},
    schedule.timeZone, targets, missing, {calendar:runtime.sourceCalendar,todo:runtime.sourceTodo});
  const previous = await services.previous(report.first,schedule.timeZone);
  const text = morningCopy(report,previous);
  const check = !original && await runtime.applications.preview(proposal);
  scope.active();
  const enable = check && check.purpose === 'enable' ? { target:check.authorization?.delivery?.target,
    firstAt:check.firstAt, grant:check.grant, missing:check.missing, permissions:check.permissions, versionId:check.versionId,
    fingerprint:check.authorization && check.fingerprint ? hash([check.fingerprint,voice.fingerprint,config.budget,state.revision,item?.id]) : null,
    needsSave:!!item && hash(stored) !== hash(schedule) } : null;
  return { ...await view(), schedule, text, enable };
}

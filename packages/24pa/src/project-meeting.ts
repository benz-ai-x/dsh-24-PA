import { randomBytes, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { CalendarReference } from './calendar-reference.js';
import type { CalendarInstruction } from './calendar-instruction.js';
import { localDay, absoluteInstant } from './calendar-time.js';
import type { PaDb, PaQueryer } from './db.js';
import { assertSourceRead } from './ontology-sources.js';
import { matchesOperationSource } from './source-write-proof.js';
import { meetingWords, projectMeetingOperationId, projectMeetingWorkId } from './project-meeting-worker.js';
import type { OwnerWorkAdmission } from './owner-workspace.js';
import type { Repos, WorkItemRow } from './repo.js';
import type { MeetingRecord } from './repo/project-meeting.js';
import type { SourceEvidence, SourceRegistry, SourceTarget } from './source-registry.js';
import type { WorkOwnerInput } from './work-owner-input.js';

type Input = Record<string, unknown>;
type Context = {
  db: PaDb; repos: Repos<'operations' | 'outbox' | 'projectMeetings' | 'projects' | 'workItems'>; registry: SourceRegistry; sessionId: string; workspaceId: string;
  owner: string; timeZone: string; authority: string; enabled: boolean;
  review(projectId: string): Promise<{ name: string; goal: string | null; latest: unknown[]; tasks: unknown; discussionsIncomplete: boolean; nextStep: string }>;
  ownerInput?(): Promise<WorkOwnerInput | null>;
  active(): void;
  verify(): Promise<unknown>;
  admit(row: MeetingRecord, input: WorkOwnerInput, commit: (tx: PaQueryer) => Promise<void>): Promise<WorkItemRow>;
};
/** The verified meeting revision and the prepared local Worker are one SQLite write. */
export async function admitProjectMeeting(db: PaDb, works: Repos<'workItems'>['workItems'], admission: OwnerWorkAdmission,
  row: MeetingRecord, proof: WorkOwnerInput, commit: (tx: PaQueryer) => Promise<void>) {
  const prepared = await admission.prepare({
    id: projectMeetingWorkId(row.confirmationId), worker: 'calendar', title: '项目讨论日程',
    instruction: '本人已确认这次项目讨论。仅调用一次 pa24_work，参数为 ' + JSON.stringify({ action: row.instruction.action })
      + '。系统已固定日历和参数，不要另选来源、邀请他人或创建其他日程。按真实回执分别报告平台接收和回读结果。',
  }, proof);
  return admission.admit(() => db.withTransaction(async tx => {
    prepared.active();
    await commit(tx);
    return works.insert(prepared.row, tx);
  }));
}

const changed = () => new Error('这份安排或原日历已变化，请刷新查看最新记录，核对后再继续。');
const unavailable = () => new Error('原日程还没有可核验的结果，请查看原办理记录，不要重复新建。');
function checkScope(ctx: Context, row: MeetingRecord | null): asserts row is MeetingRecord {
  ctx.active();
  if (!row || row.sessionId !== ctx.sessionId || row.workspaceId !== ctx.workspaceId || row.owner !== ctx.owner) throw changed();
}

async function ownerMessage(ctx: Context) {
  const input = await ctx.ownerInput?.();
  if (!input || input.kind !== 'session' || input.authority !== ctx.authority || input.sourceId !== ctx.sessionId ||
    input.turn == null || input.messages.length !== 1 || !input.messages[0]?.id) throw changed();
  return { input, message: input.messages[0], turn: input.turn };
}

async function projectReview(ctx: Context, projectId: string) {
  const { name, goal, latest, discussionsIncomplete, tasks, nextStep } = await ctx.review(projectId);
  return { projectId, name, goal, review: { latest, discussionsIncomplete, tasks, nextStep } };
}

function capability(action: CalendarInstruction['action']) {
  switch (action) {
    case 'calendar_create': return 'create';
    case 'calendar_update': return 'update';
    case 'calendar_cancel': return 'cancel';
    default: throw changed();
  }
}

// WeCom probes can verify the authorized scope but not the organizer. For
// changes SourceCalendarWrites checks the original create and object version.
function mayAttempt(target: SourceTarget, action: CalendarInstruction['action'], proof?: SourceEvidence | null) {
  if (proof?.state !== 'verified' || proof.capabilities.read !== 'allowed') return false;
  const kind = capability(action), verdict = proof.capabilities[kind];
  return verdict === 'allowed' || (kind === 'create' ? verdict === 'attemptable'
    : target.platform === 'wecom' && verdict === 'unknown');
}

async function verifyWrite(ctx: Context, target: SourceTarget, action: CalendarInstruction['action']) {
  const kind = capability(action);
  const proof = await ctx.registry.verify(target, target.platform === 'wecom' && kind !== 'create' ? 'read' : kind, true);
  if (!mayAttempt(target, action, proof)) throw changed();
}

async function originalTarget(ctx: Context, target: SourceTarget) {
  if (!ctx.registry.isOriginalConnection(target)) throw changed();
  await assertSourceRead(ctx.registry, target);
}

// The original operation is the only proof of a calendar write. A completed
// model turn, a recently observed event or a notification cannot replace it.
async function evidence(ctx: Context, row: MeetingRecord) {
  const workId = row.workId!;
  const operationId = projectMeetingOperationId(workId);
  const op = await ctx.repos.operations.get(operationId);
  const empty = { accepted: false, verified: false, reference: null };
  if (!op || op.status !== 'succeeded' || op.work_item_id !== workId || !matchesOperationSource(op, row.target)
    || !isDeepStrictEqual(op.params.sourceTarget, row.target) || !op.receipt?.platformAccepted ||
    'calendar_' + op.params.kind !== row.instruction.action || op.receipt.kind !== op.params.kind ||
    (op.params.previousOperationId ?? null) !== (row.reference?.operationId ?? null)) return empty;
  const { eventId, observation, cancellationReadback } = op.receipt;
  if (!eventId || (row.reference && row.reference.eventId !== eventId)) return empty;
  const result = { operationId, eventId, accepted: true };
  if (op.params.kind === 'cancel') return { ...result, verified: cancellationReadback?.eventId === eventId &&
    cancellationReadback?.active === false, reference: null };
  const instruction = row.instruction;
  if (!observation || observation.eventId !== eventId || !/^[0-9a-f]{64}$/.test(observation.version)
    || Date.parse(observation.start) !== Date.parse(instruction.start!) ||
    Date.parse(observation.end) !== Date.parse(instruction.start!) + instruction.durationMinutes! * 60000 ||
    !Array.isArray(observation.reminderMinutes)) return { ...result, verified: false, reference: null };
  const reference: CalendarReference = { workId, operationId, eventId, sourceTarget: row.target, sourceId: row.target.sourceId,
    version: observation.version, start: observation.start, end: observation.end,
    timeZone: instruction.timeZone, reminderMinutes: observation.reminderMinutes };
  return { ...result, verified: true, reference };
}

async function cited(ctx: Context, prior: MeetingRecord): Promise<CalendarReference | null> {
  const workId = prior.workId ?? prior.reference?.workId;
  if (!workId) return null;
  const original = await ctx.repos.projectMeetings.byWork(workId);
  checkScope(ctx, original);
  if (original.meetingId !== prior.meetingId || original.projectId !== prior.projectId || original.state !== 'confirmed') throw changed();
  const { reference } = await evidence(ctx, original);
  if (!reference || (!prior.workId && !isDeepStrictEqual(reference, prior.reference))) throw unavailable();
  return reference;
}

async function outcome(ctx: Context, row: MeetingRecord) {
  const workId = row.workId!;
  const work = await ctx.repos.workItems.get(workId);
  if (!work || workId !== projectMeetingWorkId(row.confirmationId) || work.origin !== 'local'
    || work.parent_session_id !== ctx.sessionId || work.role !== 'calendar') throw changed();
  const { reference: _reference, ...receipt } = await evidence(ctx, row);
  const delivery = await ctx.repos.outbox.localResult(workId, ctx.sessionId);
  const state = receipt.verified ? 'completed' : receipt.accepted ? 'check'
    : ['failed', 'stopped', 'rejected', 'timed_out'].includes(work.status) ? 'failed'
    : ['queued', 'accepted', 'running', 'starting'].includes(work.status) ? 'working' : 'check';
  return { ...receipt, workId, state, delivery };
}

function times(row: MeetingRecord) {
  const start = row.instruction.start ?? row.reference!.start;
  const end = row.instruction.durationMinutes ? new Date(Date.parse(start) + row.instruction.durationMinutes * 60000).toISOString()
    : row.reference!.end;
  return { start, end };
}

async function card(ctx: Context, row: MeetingRecord) {
  checkScope(ctx, row);
  const { projectId, meetingId, revision, instruction, target, reference } = row;
  const project = await projectReview(ctx, projectId);
  const common = { ...project, meetingId, revision, action: instruction.action, platform: target.platform,
    state: row.state, accepted: false, verified: false, delivery: 'none' };
  const pending = row.state === 'pending';
  const allowed = pending ? { confirmationId: row.confirmationId } : {};
  const blocked = { ...common, ...allowed, state: 'blocked', reason: 'access', summary: '', start: '', end: '', timeZone: ctx.timeZone, calendarName: '',
    nextStep: '请在应用中核对原日历及权限，返回对话重新预览。不要重复新建。' };
  try { await originalTarget(ctx, target); } catch { return blocked; }
  const schedule = { ...times(row), summary: instruction.summary ?? project.name + '项目讨论', calendarName: instruction.source.name,
    timeZone: instruction.timeZone, ...(reference && { previous: { start: reference.start, end: reference.end,
      workId: reference.workId, operationId: reference.operationId } }) };
  if (row.state === 'confirmed') return { ...common, ...schedule, ...await outcome(ctx, row) };
  if (!pending) return { ...common, ...schedule };
  const source = (await ctx.registry.list()).entries.find(x => x.id === target.sourceId);
  if (source?.access !== 'readwrite' || !mayAttempt(target, instruction.action, source.evidence)) return blocked;
  if (!ctx.enabled || row.authority !== ctx.authority || instruction.timeZone !== ctx.timeZone
    || (instruction.start && Date.parse(instruction.start) <= Date.now())) return { ...blocked, ...schedule, reason: 'expired',
      nextStep: '会话、权限或可用时段发生变化。请核对后在原安排上重新预览。' };
  return { ...common, ...schedule, ...allowed, ...meetingWords(row.confirmationId), dismissText: meetingWords(row.confirmationId, true).confirmationText,
    nextStep: '请核对目标日历、时区、起止时间及操作，仅办理这一场日程，不邀请他人或修改待办。另发完整确认文字或在首页确认。' };
}

async function read(ctx: Context, input: Input) {
  if (typeof input.meetingId !== 'string' || !input.meetingId) throw changed();
  const row = await ctx.repos.projectMeetings.current(input.meetingId);
  checkScope(ctx, row);
  return row;
}

async function prepare(ctx: Context, input: Input) {
  const { message, turn } = await ownerMessage(ctx), repo = ctx.repos.projectMeetings;
  const saved = await repo.byMessage(ctx.sessionId, message.id);
  if (saved) return card(ctx, await read(ctx, { meetingId: saved.meetingId }));
  const prior = input.meetingId !== undefined ? await read(ctx, input) : null;
  if (prior && (input.expectedRevision !== prior.revision || (input.projectId && input.projectId !== prior.projectId))) throw changed();
  if (!prior && input.expectedRevision !== undefined && input.expectedRevision !== 0) throw changed();
  if (input.timeZone !== undefined && input.timeZone !== ctx.timeZone) throw changed();
  const projectId = prior?.projectId ?? input.projectId;
  if (typeof projectId !== 'string' || !projectId) return { needs: 'project', nextStep: '请先选定项目。同名时按目标区分。' };
  const partial = { ...await projectReview(ctx, projectId), timeZone: ctx.timeZone };
  const { name } = partial;
  const cancel = input.operation === 'cancel';
  if (!cancel && input.operation !== undefined) throw changed();
  if (cancel && (!prior || input.start != null || input.end != null)) throw changed();
  if (!cancel && (!input.start || !input.end)) return { ...partial, needs: 'time', tomorrow: localDay(new Date(), ctx.timeZone, 1).date,
    nextStep: '请查看最近可核实的讨论、本人确认时间及待办范围。还没有安排日程，请说明具体日期和起止时间。' };
  const start = cancel ? null : absoluteInstant(input.start);
  const durationMinutes = start ? (absoluteInstant(input.end).getTime() - start.getTime()) / 60000 : 0;
  if (start && (start.getTime() <= Date.now() || start.getTime() % 1000 || !Number.isInteger(durationMinutes) || durationMinutes < 1
    || durationMinutes > 1440)) throw new Error('请指定未来的开始时间及结束时间，会议时长为 1 至 1440 分钟。');
  const reference = prior ? await cited(ctx, prior) : null;
  if (cancel && !reference) throw new Error('尚未建立日程。如只需放弃预览，请明确撤回这份预览。');
  const action = cancel ? 'calendar_cancel' : reference ? 'calendar_update' : 'calendar_create';
  if (!ctx.enabled) return { ...partial, needs: 'calendar', nextStep: '已整理能核对的内容。日程办理尚未启用，请到「参数配置」的「启用的 Worker」勾选「日程编排」并保存，再回到对话。' };
  const sourceId = input.sourceId ?? (!reference && prior ? prior.target.sourceId : undefined);
  if (sourceId !== undefined && (typeof sourceId !== 'string' || !sourceId.trim() || (reference && reference.sourceId !== sourceId))) throw changed();
  let target: SourceTarget;
  const config = (await ctx.registry.list()).config;
  // A mapping is by project name, not by ID. It cannot distinguish two
  // projects with the same name, even after the owner has selected one.
  const mapping = !reference && !sourceId
    ? config.mappings.find(row => row.domain === 'calendar' && row.kind === 'project' && row.name === name) : undefined;
  if (mapping) {
    const matches = await ctx.repos.projects.findByName(name);
    if (matches.length !== 1 || matches[0]?.id !== projectId)
      return { ...partial, needs: 'calendar', nextStep: '有多个同名项目，请明确指定本次讨论使用哪个日历。' };
  }
  const selected = reference?.sourceId ?? sourceId ?? mapping?.sourceId ?? config.defaults.calendar;
  const source = config.entries.find(x => x.domain === 'calendar' && x.id === selected);
  try {
    if (reference) {
      target = reference.sourceTarget;
      await verifyWrite(ctx, target, action);
    } else {
      const selector = sourceId ? { sourceId } : mapping ? { project: name } : {};
      target = await ctx.registry.bind('calendar', selector, 'create');
    }
    await originalTarget(ctx, target);
  } catch {
    return { ...partial, needs: 'calendar', platform: source?.platform ?? null, calendarName: source?.name ?? '',
      nextStep: source ? '请在应用中核验该日历的读取与写入授权，再回原安排预览。' : '请在日程中选择可写日历，或在应用中连接飞书或企微。' };
  }
  const selectedCalendar = config.entries.find(x => x.domain === 'calendar' && x.id === target.sourceId);
  if (!selectedCalendar) throw changed();
  const instruction: CalendarInstruction = { source: { id: target.sourceId, name: selectedCalendar.name, mappings: [] },
    action, timeZone: ctx.timeZone,
    ...(start && { start: start.toISOString(), durationMinutes }), ...(!reference && { summary: name + '项目讨论' }) };
  if (!isDeepStrictEqual((await ownerMessage(ctx)).message, message)) throw changed();
  ctx.active();
  const draft = await repo.save({ meetingId: prior?.meetingId ?? randomUUID(), revision: (prior?.revision ?? 0) + 1,
    workspaceId: ctx.workspaceId, owner: ctx.owner, sessionId: ctx.sessionId, authority: ctx.authority, projectId,
    confirmationId: randomBytes(12).toString('hex'), messageId: message.id, turn, instruction, target, reference });
  return card(ctx, draft);
}

async function settle(ctx: Context, input: Input, dismiss: boolean) {
  const row = await read(ctx, input);
  if (input.expectedRevision !== row.revision || input.confirmationId !== row.confirmationId) return card(ctx, row);
  if (row.state !== 'pending') return card(ctx, row);
  const confirmation = meetingWords(row.confirmationId, dismiss);
  const current = ctx.ownerInput && await ownerMessage(ctx);
  if (current && (current.turn <= row.turn || current.message.id === row.messageId ||
    !Object.values(confirmation).includes(current.message.text))) throw new Error('请另发预览中的完整确认文字。');
  const proofId = current?.message.id ?? randomUUID();
  const proof = current?.input ?? { kind: 'panel' as const, sourceId: proofId, authority: ctx.authority,
    messages: [{ id: proofId, text: confirmation.confirmationText }] };
  const workId = dismiss ? null : projectMeetingWorkId(row.confirmationId);
  const commit = async (tx: PaQueryer) => {
    ctx.active();
    await ctx.repos.projectMeetings.settle({ meetingId: row.meetingId, revision: row.revision, confirmationId: row.confirmationId,
      confirmedBy: current ? 'chat' : 'panel', proofId, workId }, tx);
  };
  if (dismiss) {
    await ctx.verify();
    await ctx.db.withTransaction(commit);
  } else {
    if (ctx.authority !== row.authority || ctx.timeZone !== row.instruction.timeZone || !ctx.enabled) throw changed();
    await ctx.verify();
    if (row.reference) await cited(ctx, row);
    await verifyWrite(ctx, row.target, row.instruction.action);
    await originalTarget(ctx, row.target);
    if (current && !isDeepStrictEqual(current, await ownerMessage(ctx))) throw changed();
    if (row.instruction.start && Date.parse(row.instruction.start) <= Date.now()) throw changed();
    await ctx.admit(row, proof, commit);
  }
  return card(ctx, await read(ctx, input));
}

// Runtime serializes the two entry points by local session. SQLite also
// checks the revision and includes the work insert in the confirmation.
export async function projectMeeting(ctx: Context, input: Input) {
  if (ctx.ownerInput) await ownerMessage(ctx);
  switch (input.action) {
    case 'list': {
      const items = [];
      for (const row of await ctx.repos.projectMeetings.list(20)) {
        if (row.sessionId === ctx.sessionId) items.push(await card(ctx, row));
      }
      return { items };
    }
    case 'read': return card(ctx, await read(ctx, input));
    case 'prepare': if (ctx.ownerInput) return prepare(ctx, input); break;
    case 'confirm': return settle(ctx, input, false);
    case 'dismiss': return settle(ctx, input, true);
  }
  throw new Error('请在当前本人会话预览日程。');
}

import { isDeepStrictEqual } from 'node:util';
import { bindCalendarInstruction } from './calendar-instruction.js';
import { assertSourceRead } from './ontology-sources.js';
import type { ActionOperationRow, Repos, WorkItemRow } from './repo.js';
import type { MeetingRecord } from './repo/project-meeting.js';
import type { SourceRegistry } from './source-registry.js';
import { SourceCalendarWrites } from './source-calendar-writes.js';
import { frozenTarget, matchesOperationSource } from './source-write-proof.js';
import { hash, jsonFingerprint } from './util.js';
import type { ActionVerdict } from './work-authorization.js';

const prefix = 'pa24-work-calendar-project-';
export const isProjectMeetingWork = (id: string) => id.startsWith(prefix);
export const projectMeetingWorkId = (confirmationId: string) => prefix + hash(confirmationId);
export const projectMeetingOperationId = (workId: string) => 'project-meeting:' + hash(workId);

export function meetingWords(id: string, dismiss = false) {
  return { confirmationText: (dismiss ? '撤回预览 ' : '确认日程 ') + id,
    confirmationTextEn: (dismiss ? 'Dismiss preview ' : 'Confirm meeting ') + id };
}

export interface ProjectMeetingGrant {
  operationId: string;
  expectedVersion?: string;
  previousOperationId?: string;
}

interface Context {
  repos: Repos<'operations' | 'projectMeetings'>; workspaceId: string; owner: string; sessionId: string; timeZone: string; registry: SourceRegistry;
}

export function authorization({ meetingId, revision, confirmationId, confirmedBy, proofId }: MeetingRecord) {
  return { projectMeeting: { meetingId, revision, confirmationId, confirmedBy, proofId } };
}

export function confirmedMeeting(item: WorkItemRow, row: MeetingRecord) {
  const input = item.owner_input;
  if (row.state !== 'confirmed' || row.workId !== item.id || !row.confirmationId || projectMeetingWorkId(row.confirmationId) !== item.id
    || !row.authority || input?.authority !== row.authority || !row.proofId || input.messages.length !== 1
    || input.messages[0]?.id !== row.proofId || !Object.values(meetingWords(row.confirmationId)).includes(input.messages[0].text)) return false;
  if (row.confirmedBy === 'panel') return input.kind === 'panel' && input.sourceId === row.proofId;
  return row.confirmedBy === 'chat' && input.kind === 'session' && input.sourceId === row.sessionId
    && input.turn != null && input.turn > row.turn && row.proofId !== row.messageId;
}

// Only the first verified observation of the preceding write can anchor a change.
// SourceCalendarWrites compares that version with the live event under the calendar lock.
export async function originalEvent(repos: Context['repos'], row: MeetingRecord) {
  const ref = row.reference;
  if (row.instruction.action === 'calendar_create') return ref === null;
  if (!ref?.eventId || !/^[a-f0-9]{64}$/.test(ref.version) || ref.operationId !== projectMeetingOperationId(ref.workId)
    || ref.sourceId !== row.target.sourceId || !isDeepStrictEqual(ref.sourceTarget, row.target)) return false;
  const prior = await repos.projectMeetings.byWork(ref.workId);
  if (prior?.state !== 'confirmed' || prior.meetingId !== row.meetingId || prior.revision >= row.revision
    || prior.projectId !== row.projectId || prior.workspaceId !== row.workspaceId || prior.owner !== row.owner
    || prior.instruction.action === 'calendar_cancel' || !isDeepStrictEqual(prior.target, row.target)) return false;
  const op = await repos.operations.get(ref.operationId);
  if (op?.work_item_id !== ref.workId || op.status !== 'succeeded' || op.receipt?.platformAccepted !== true
    || op.receipt.eventId !== ref.eventId || !isDeepStrictEqual(frozenTarget(op), row.target)
    || !matchesOperationSource(op, row.target) || !isDeepStrictEqual(op.receipt.sourceTarget, row.target)
    || !isDeepStrictEqual(op.params.request._authorization, authorization(prior))) return false;
  const observed = op.receipt.observation;
  return observed?.version === ref.version && observed.eventId === ref.eventId
    && observed.start === ref.start && observed.end === ref.end && isDeepStrictEqual(observed.reminderMinutes, ref.reminderMinutes);
}

/** Validate the historical confirmation, including the original event for
 * changes. A later preview or elapsed time cannot grant a new write. */
export async function projectMeetingReceiptCheck(repos: Context['repos'], item: WorkItemRow): Promise<((row: ActionOperationRow) => boolean) | null> {
  const row = await repos.projectMeetings.byWork(item.id);
  if (!row || item.execution_mode !== 'worker' || item.role !== 'calendar' || row.sessionId !== item.parent_session_id
    || !confirmedMeeting(item, row) || !await originalEvent(repos, row)) return null;
  const { reference, instruction, target } = row;
  const { action, ...request } = bindCalendarInstruction(instruction, { action: instruction.action }, reference?.eventId);
  const expected = { ...request, _authorization: authorization(row) };
  return op => {
    const p = op.params;
    return op.id === projectMeetingOperationId(item.id) && op.work_item_id === item.id && 'calendar_' + p.kind === action
      && isDeepStrictEqual(frozenTarget(op), target) && isDeepStrictEqual(expected, p.request)
      && jsonFingerprint(expected) === p.requestHash && (p.eventId || null) === (reference?.eventId ?? null)
      && p.versionCheck?.expected === (reference?.version ?? null) && (p.previousOperationId ?? null) === (reference?.operationId ?? null)
      && SourceCalendarWrites.matchesFrozenRequest(p, expected);
  };
}

/** A local calendar Worker normally has several tools. A meeting confirmation
 * allows just one effect, over the same native target, even on continuation. */
export async function projectMeetingGrant(ctx: Context, item: WorkItemRow, request: Record<string, unknown>):
  Promise<ActionVerdict & { meeting?: ProjectMeetingGrant }> {
  const refused: ActionVerdict = { allowed: false, code: 'not_granted', reason: '只能按本人确认的项目日程和原日历办理，请回到项目安排核对。',
    target: null, grant: null, allowedActions: [] };
  if (item.role !== 'calendar' || item.origin !== 'local' || item.execution_mode !== 'worker' || item.mandate_id || item.decision_id
    || item.mandate_state || item.delivery_target || item.parent_session_id !== ctx.sessionId || item.delivery !== 'local:' + ctx.sessionId
    || !['calendar_create', 'calendar_update', 'calendar_cancel'].includes(String(request.action))
    || Object.keys(request).some(key => key.startsWith('_'))) return refused;
  const row = await ctx.repos.projectMeetings.byWork(item.id);
  if (!row || !confirmedMeeting(item, row) || row.workspaceId !== ctx.workspaceId || row.owner !== ctx.owner || row.sessionId !== ctx.sessionId
    || !isDeepStrictEqual(row, await ctx.repos.projectMeetings.current(row.meetingId))) return refused;
  const { instruction, reference, target } = row;
  if (instruction.action !== request.action || instruction.timeZone !== ctx.timeZone || target.domain !== 'calendar'
    || !ctx.registry.isOriginalConnection(target) || target.sourceId !== instruction.source.id || !await originalEvent(ctx.repos, row)) return refused;
  const operationId = projectMeetingOperationId(item.id);
  // Admission can predate a busy queue or a restart. Once the time has passed
  // only a previously accepted platform answer may be read or repaired.
  if (instruction.start && Date.parse(instruction.start) <= Date.now()) {
    const op = await ctx.repos.operations.get(operationId);
    if (op?.status !== 'succeeded' && !op?.receipt?._externalResult) return refused;
  }
  try {
    // Check revocation on replay too. The writer separately probes live capability
    // and the original account before it may submit a new operation.
    await assertSourceRead(ctx.registry, target);
    const args = bindCalendarInstruction(instruction, request, reference?.eventId);
    args.sourceId = target.sourceId;
    args._sourceTarget = target;
    args._authorization = authorization(row);
    return { allowed: true, args, meeting: { operationId,
      expectedVersion: reference?.version, previousOperationId: reference?.operationId } };
  } catch { return refused; }
}

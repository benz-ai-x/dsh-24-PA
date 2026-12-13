import { isDeepStrictEqual } from 'node:util';
import { sameBusinessSource } from './business-read-scope.js';
import { bindCalendarInstruction } from './calendar-instruction.js';
import { matchesOperationSource } from './ontology-sources.js';
import { planEvidence } from './plan-occurrence-evidence.js';
import { authorization, confirmedMeeting, isProjectMeetingWork, originalEvent, projectMeetingOperationId } from './project-meeting-worker.js';
import type { ActionOperationRow, Repos, WorkItemRow } from './repo.js';
import { sourceObjectId } from './repo/source-projection.js';
import { SourceCalendarWrites } from './source-calendar-writes.js';
import { SourceTodoWrites } from './source-todo-writes.js';
import { frozenTarget } from './source-write-proof.js';
import { taskPlanFingerprint, workActionTarget } from './task-plan-access.js';

type Check = (row: ActionOperationRow) => boolean;

/** Validate the historical confirmation, including the original event for
 * changes. A later preview or elapsed time cannot grant a new write. */
async function meetingScope(repos: Repos, item: WorkItemRow): Promise<Check | null> {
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
      && taskPlanFingerprint(expected) === p.requestHash && (p.eventId || null) === (reference?.eventId ?? null)
      && p.versionCheck?.expected === (reference?.version ?? null) && (p.previousOperationId ?? null) === (reference?.operationId ?? null)
      && SourceCalendarWrites.matchesFrozenRequest(p, expected);
  };
}

/** Reuse the occurrence proof rather than reconstructing authorization from
 * today's plan. Unsettled writes prevent another run taking over this work. */
async function planScope(repos: Repos, item: WorkItemRow): Promise<Check | null> {
  const run = await repos.skillRuns.latestForWork(item.id);
  const grant = run?.snapshot.plan?.authorization;
  if (!run || !grant || run.mode !== 'business' || run.work_item_id !== item.id || run.session_id !== item.child_session_id
    || item.skill !== grant.skill.name || !run.snapshot.tools.includes('pa24_work')) return null;
  const proof = await planEvidence(repos, run);
  if (proof.workItemId !== item.id || proof.decision !== 'accepted' || proof.status !== 'started' || !proof.authorizationHash) return null;
  const requests = (await repos.skillRuns.calls(run.id))
    .filter(call => call.session_id === run.session_id && call.tool === 'pa24_work').map(call => call.arguments);
  const aliases = await todoAliases(repos, requests);
  const allowed: Check = op => {
    const p = op.params, target = frozenTarget(op);
    if (!target || op.work_item_id !== item.id || !op.id.startsWith('source-') || !p.request
      || p.requestHash !== taskPlanFingerprint(p.request) || p.request.sourceId !== target.sourceId
      || p.request.channel !== target.platform || (p.request._sourceTarget && !sameBusinessSource(p.request._sourceTarget, target))) return false;
    const action = (target.domain === 'todo' ? 'task_' : 'calendar_') + p.kind;
    const effect = workActionTarget(action);
    if (effect?.effect !== 'write' || !grant.skill.contract?.actions?.includes(action)
      || !run.snapshot.contract?.actions?.includes(action)) return false;
    const binding = grant.targets.find(row => row.capability === effect.capability && row.target.domain === effect.domain);
    if (!binding || !sameBusinessSource(binding.target, target)) return false;
    return requests.some(request => {
      if (request.action !== action) return false;
      // TaskPlanAccess.action replaced the selector with this fixed target.
      const bound = { ...request, company: undefined, project: undefined, calendarId: undefined,
        sourceId: target.sourceId, channel: target.platform, _sourceTarget: binding.target };
      return target.domain === 'calendar' ? SourceCalendarWrites.matchesFrozenRequest(p, bound)
        : SourceTodoWrites.matchesFrozenRequest(p, bound, aliases);
    });
  };
  if (!requests.some(request => request.action === 'calendar_create' && Array.isArray(request.attendees))) return allowed;
  const creates = await repos.operations.calendarCreatesForWork(item.id);
  return op => {
    if (op.action !== 'calendar.invite') return allowed(op);
    const parent = creates.find(row => row.id + ':invite' === op.id);
    return !!parent && allowed(parent) && matchesInvitation(parent, op, requests);
  };
}

// A local task ID can point at a different native GUID. Preserve that alias
// only when the original operation itself proves the object's identity.
async function todoAliases(repos: Repos, requests: Record<string, unknown>[]) {
  const aliases = new Map<string, string>();
  for (const request of requests) {
    if (!['task_update', 'task_complete', 'task_cancel'].includes(String(request.action))) continue;
    const key = String(request.taskId ?? request.guid ?? '');
    if (!key || aliases.has(key)) continue;
    const op = await repos.operations.get(key), target = op && frozenTarget(op);
    if (op?.status === 'succeeded' && target?.domain === 'todo' && op.receipt?.guid
      && isDeepStrictEqual(op.receipt.sourceTarget, target) && op.receipt.objectId === sourceObjectId(target, op.receipt.guid))
      aliases.set(key, op.receipt.objectId);
  }
  return aliases;
}

// Invitations only have a separate platform reply. The confirmed create
// carries the original request and the event that the invitation must name.
function matchesInvitation(parent: ActionOperationRow, op: ActionOperationRow, requests: Record<string, unknown>[]) {
  const target = frozenTarget(op);
  if (!target || parent.action !== 'calendar.create' || op.work_item_id !== parent.work_item_id
    || parent.status !== 'succeeded' || parent.receipt?.platformAccepted !== true || parent.receipt.eventId !== op.params.eventId
    || !isDeepStrictEqual(target, frozenTarget(parent)) || !isDeepStrictEqual(target, parent.receipt.sourceTarget)
    || !matchesOperationSource(parent, target)) return false;
  const { attendees, instruction } = parent.params.request;
  return Array.isArray(attendees) && attendees.length > 0 && typeof instruction === 'string' && !!instruction.trim()
    && isDeepStrictEqual([...new Set(attendees)], parent.params.attendees)
    && isDeepStrictEqual(parent.params.attendees, op.params.attendees)
    && requests.some(request => request.action === 'calendar_create' && request.instruction === instruction
      && isDeepStrictEqual(request.attendees, attendees));
}

export async function preconfirmedScope(repos: Repos, item: WorkItemRow): Promise<Check | null> {
  if (item.decision_id || item.mandate_id || item.mandate_state || item.delivery_target || item.origin !== 'local'
    || item.delivery !== 'local:' + item.parent_session_id) return null;
  if (isProjectMeetingWork(item.id)) return meetingScope(repos, item);
  if (item.role === 'skill' && item.execution_mode === 'skill' && item.active_skill_run_id) return planScope(repos, item);
  return null;
}

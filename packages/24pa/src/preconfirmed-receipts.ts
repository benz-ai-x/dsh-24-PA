import { isDeepStrictEqual } from 'node:util';
import { sameBusinessSource } from './business-read-scope.js';
import { bindCalendarInstruction } from './calendar-instruction.js';
import { matchesOperationSource } from './ontology-sources.js';
import { planEvidence } from './plan-occurrence-evidence.js';
import { authorization, confirmedMeeting, isProjectMeetingWork, originalEvent, projectMeetingOperationId } from './project-meeting-worker.js';
import type { SourceRegistry, SourceTarget } from './source-registry.js';
import type { ActionOperationRow, Repos, SkillRunCall, SkillRunRow, WorkItemRow } from './repo.js';
import { sourceObjectId } from './repo/source-projection.js';
import { SourceCalendarWrites } from './source-calendar-writes.js';
import { SourceTodoWrites } from './source-todo-writes.js';
import { frozenTarget } from './source-write-proof.js';
import { fixedPlanRequest, taskPlanFingerprint } from './task-plan-access.js';
import { desktopArgs, desktopOperationId, desktopProof, isDesktopWork } from './desktop-work.js';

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

// An archived request must still match the original call in its own
// session. The continuation snapshot is covered by the rerun request hash.
async function planRequests(repos: Repos, run: SkillRunRow, archived?: SkillRunCall[]) {
  const grant = run.snapshot.plan?.authorization;
  if (!grant?.skill || !Array.isArray(grant.targets) || run.mode !== 'business' || !run.snapshot.tools?.includes('pa24_work')) return null;
  const proof = await planEvidence(repos, run);
  if (proof.workItemId !== run.work_item_id || proof.decision !== 'accepted' || proof.status !== 'started' || !proof.authorizationHash) return null;
  const requests = [];
  for (const call of await repos.skillRuns.calls(run.id)) {
    if (call.session_id !== run.session_id || call.tool !== 'pa24_work') continue;
    if (archived && !archived.some(previous => previous.run_id === run.id && previous.call_id === call.call_id
      && previous.session_id === call.session_id && previous.tool === call.tool && isDeepStrictEqual(previous.arguments, call.arguments))) continue;
    const action = String(call.arguments.action);
    if (!run.snapshot.contract?.actions?.includes(action)) continue;
    requests.push({ grant, args: call.arguments });
  }
  return requests;
}

async function previousRequests(repos: Repos, run: SkillRunRow) {
  const requests = [];
  for (const entry of run.snapshot.continuation?.runs ?? []) {
    const previous = await repos.skillRuns.get(entry.id);
    if (!previous || previous.id === run.id || previous.work_item_id !== run.work_item_id || previous.plan_id !== run.plan_id
      || previous.source_session_id !== run.source_session_id || previous.workspace_path !== run.workspace_path
      || previous.snapshot.plan?.triggeredAt !== run.snapshot.plan?.triggeredAt) continue;
    const verified = await planRequests(repos, previous, entry.calls);
    if (verified) requests.push(...verified);
  }
  return requests;
}

/** Unsettled writes prevent another run taking over this work. A previously
 * refused write may be reclaimed under the original operation ID. In that
 * case require both the exact original request and a matching current intent. */
async function planScope(repos: Repos, item: WorkItemRow, registry: SourceRegistry): Promise<Check | null> {
  const run = await repos.skillRuns.latestForWork(item.id);
  const skill = run?.snapshot.plan?.authorization?.skill;
  if (!run || !skill || run.work_item_id !== item.id || run.session_id !== item.child_session_id || item.skill !== skill.name) return null;
  const current = await planRequests(repos, run);
  if (!current) return null;
  const previous = await previousRequests(repos, run);
  const history = [...previous, ...current];
  const requests = history.map(call => call.args);
  const aliases = await todoAliases(repos, requests);
  const allowed = (op: ActionOperationRow, attempt: ActionOperationRow) => {
    const p = op.params, target = frozenTarget(op);
    if (!target || op.work_item_id !== item.id || !op.id.startsWith('source-') || !p.request
      || p.requestHash !== taskPlanFingerprint(p.request) || p.request.sourceId !== target.sourceId
      || p.request.channel !== target.platform || (p.request._sourceTarget && !sameBusinessSource(p.request._sourceTarget, target))) return false;
    const action = (target.domain === 'todo' ? 'task_' : 'calendar_') + p.kind;
    const exact = (bound: Record<string, unknown>) => bound.action === action && sameBusinessSource(bound._sourceTarget as SourceTarget, target)
      && (target.domain === 'calendar' ? SourceCalendarWrites.matchesFrozenRequest(p, bound)
        : SourceTodoWrites.matchesFrozenRequest(p, bound, aliases));
    // A separate invitation can be retried even when its parent already
    // succeeded. Only the current call can use the retry's verified name.
    const bind = (calls: typeof previous, name: unknown) => calls.map(({ grant, args }) =>
      fixedPlanRequest(grant, action, args, registry, name)).filter(request => request !== null);
    const active = bind(current, attempt.receipt?._externalSourceName ?? p.sourceName);
    if (active.some(exact)) return true;
    // An explicit refusal can be retried within one run. The exact
    // original may therefore be in this session or an archived one.
    return bind(history, p.sourceName).some(exact) && active.some(bound => bound.action === action
      && (target.domain === 'calendar' ? isDeepStrictEqual(bound._sourceTarget, target) && SourceCalendarWrites.sameValues(bound, p)
        : SourceTodoWrites.sameIntent(bound, p)));
  };
  if (!current.some(({ args }) => args.action === 'calendar_create' && Array.isArray(args.attendees))) return op => allowed(op, op);
  const creates = await repos.operations.calendarCreatesForWork(item.id);
  return op => {
    if (op.action !== 'calendar.invite') return allowed(op, op);
    const parent = creates.find(row => row.id + ':invite' === op.id);
    return !!parent && allowed(parent, op) && matchesInvitation(parent, op, requests);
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

export async function preconfirmedScope(repos: Repos, item: WorkItemRow, registry: SourceRegistry): Promise<Check | null> {
  if (item.decision_id || item.mandate_id || item.mandate_state || item.delivery_target || item.origin !== 'local'
    || item.delivery !== 'local:' + item.parent_session_id) return null;
  if (isProjectMeetingWork(item.id)) return meetingScope(repos, item);
  if (isDesktopWork(item.id)) {
    const proof = desktopProof(item);
    if (!proof) return null;
    const args = desktopArgs(proof);
    return op => op.id === desktopOperationId(item.id) && op.work_item_id === item.id && op.params.kind === 'create'
      && isDeepStrictEqual(frozenTarget(op), proof.target) && op.params.requestHash === taskPlanFingerprint(op.params.request)
      && (proof.target.domain === 'calendar' ? SourceCalendarWrites.matchesFrozenRequest(op.params, args)
        : SourceTodoWrites.matchesFrozenRequest(op.params, args, new Map()));
  }
  if (item.role === 'skill' && item.execution_mode === 'skill' && item.active_skill_run_id) return planScope(repos, item, registry);
  return null;
}

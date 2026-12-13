import { isDeepStrictEqual } from 'node:util';
import { sameBusinessSource } from './business-read-scope.js';
import { bindCalendarInstruction } from './calendar-instruction.js';
import { planEvidence } from './plan-occurrence-evidence.js';
import { authorization, confirmedMeeting, isProjectMeetingWork, originalEvent, projectMeetingOperationId } from './project-meeting-worker.js';
import type { ActionOperationRow, Repos, WorkItemRow } from './repo.js';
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
      && p.summary === instruction.summary && p.start === instruction.start
      && (!instruction.start || Date.parse(p.end) === Date.parse(instruction.start) + instruction.durationMinutes! * 60000);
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
  const calls = await repos.skillRuns.calls(run.id);
  return op => {
    const p = op.params, target = frozenTarget(op);
    if (!target || op.work_item_id !== item.id || !op.id.startsWith('source-') || !p.request
      || p.requestHash !== taskPlanFingerprint(p.request) || p.request.sourceId !== target.sourceId
      || p.request.channel !== target.platform || (p.request._sourceTarget && !sameBusinessSource(p.request._sourceTarget, target))) return false;
    const action = (target.domain === 'todo' ? 'task_' : 'calendar_') + p.kind;
    const effect = workActionTarget(action);
    return effect?.effect === 'write' && grant.skill.contract?.actions?.includes(action) === true
      && run.snapshot.contract?.actions?.includes(action) === true
      && calls.some(call => call.session_id === run.session_id && call.tool === 'pa24_work' && call.arguments.action === action)
      && grant.targets.some(row => row.capability === effect.capability && sameBusinessSource(row.target, target));
  };
}

export async function preconfirmedScope(repos: Repos, item: WorkItemRow): Promise<Check | null> {
  if (item.decision_id || item.mandate_id || item.mandate_state || item.delivery_target || item.origin !== 'local'
    || item.delivery !== 'local:' + item.parent_session_id) return null;
  if (isProjectMeetingWork(item.id)) return meetingScope(repos, item);
  if (item.role === 'skill' && item.execution_mode === 'skill' && item.active_skill_run_id) return planScope(repos, item);
  return null;
}

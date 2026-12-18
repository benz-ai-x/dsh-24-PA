import { isDeepStrictEqual } from 'node:util';
import { sameBusinessSource } from './business-read-scope.js';
import type { ActionOperationRow, Repos } from './repo.js';
import { SourceCalendarWrites } from './source-calendar-writes.js';
import { sourceObjectId } from './source-config.js';
import type { SourceTarget } from './source-registry.js';
import { SourceTodoWrites } from './source-todo-writes.js';
import { frozenTarget, verifiedReceiptTarget } from './source-write-proof.js';
import { jsonFingerprint } from './util.js';

type Operations = Repos<'operations'>['operations'];
interface AuthorizedCalls {
  current: readonly Record<string, unknown>[];
  history: readonly Record<string, unknown>[];
  bind(action: string, sourceName: unknown, currentOnly: boolean): Record<string, unknown>[];
}

/** Unsettled writes prevent another run taking over this work. Keep the first
 * request and permitted current retries tied to the same native object. */
export async function planReceiptCheck(operations: Operations, workId: string, calls: AuthorizedCalls): Promise<(op: ActionOperationRow) => boolean> {
  const aliases = await todoAliases(operations, calls.history);
  const allowed = (op: ActionOperationRow, attempt: ActionOperationRow) => {
    const p = op.params, target = frozenTarget(op);
    if (!target || op.work_item_id !== workId || !op.id.startsWith('source-') || !p.request
      || p.requestHash !== jsonFingerprint(p.request) || p.request.sourceId !== target.sourceId
      || p.request.channel !== target.platform || (p.request._sourceTarget && !sameBusinessSource(p.request._sourceTarget, target))) return false;
    const action = (target.domain === 'todo' ? 'task_' : 'calendar_') + p.kind;
    const exact = (bound: Record<string, unknown>) => bound.action === action && sameBusinessSource(bound._sourceTarget as SourceTarget, target)
      && (target.domain === 'calendar' ? SourceCalendarWrites.matchesFrozenRequest(p, bound)
        : SourceTodoWrites.matchesFrozenRequest(p, bound, aliases));
    // A separate invitation can be retried even when its parent already
    // succeeded. Only the current call can use the retry's verified name.
    const active = calls.bind(action, attempt.receipt?._externalSourceName ?? p.sourceName, true);
    if (active.some(exact)) return true;
    // An explicit refusal can be retried within one run. The exact
    // original may therefore be in this session or an archived one.
    return calls.bind(action, p.sourceName, false).some(exact) && active.some(bound => bound.action === action
      && (target.domain === 'calendar' ? isDeepStrictEqual(bound._sourceTarget, target) && SourceCalendarWrites.sameValues(bound, p)
        : SourceTodoWrites.sameIntent(bound, p)));
  };
  if (!calls.current.some(args => args.action === 'calendar_create' && Array.isArray(args.attendees))) return op => allowed(op, op);
  const creates = await operations.calendarCreatesForWork(workId);
  return op => {
    if (op.action !== 'calendar.invite') return allowed(op, op);
    const parent = creates.find(row => row.id + ':invite' === op.id);
    return !!parent && allowed(parent, op) && matchesInvitation(parent, op, calls.history);
  };
}

// A local task ID can point at a different native GUID. Preserve that alias
// only when the original operation itself proves the object's identity.
async function todoAliases(operations: Operations, requests: AuthorizedCalls['history']) {
  const aliases = new Map<string, string>();
  for (const request of requests) {
    if (!['task_update', 'task_complete', 'task_cancel'].includes(String(request.action))) continue;
    const key = String(request.taskId ?? request.guid ?? '');
    if (!key || aliases.has(key)) continue;
    const op = await operations.get(key), target = op && frozenTarget(op);
    if (op?.status === 'succeeded' && target?.domain === 'todo' && op.receipt?.guid
      && isDeepStrictEqual(op.receipt.sourceTarget, target) && op.receipt.objectId === sourceObjectId(target, op.receipt.guid))
      aliases.set(key, op.receipt.objectId);
  }
  return aliases;
}

// Invitations only have a separate platform reply. The confirmed create
// carries the original request and the event that the invitation must name.
function matchesInvitation(parent: ActionOperationRow, op: ActionOperationRow, requests: AuthorizedCalls['history']) {
  const target = frozenTarget(op);
  if (!target || parent.action !== 'calendar.create' || op.work_item_id !== parent.work_item_id
    || parent.status !== 'succeeded' || parent.receipt?.platformAccepted !== true || parent.receipt.eventId !== op.params.eventId
    || !isDeepStrictEqual(target, verifiedReceiptTarget(parent))) return false;
  const { attendees, instruction } = parent.params.request;
  return Array.isArray(attendees) && attendees.length > 0 && typeof instruction === 'string' && !!instruction.trim()
    && isDeepStrictEqual([...new Set(attendees)], parent.params.attendees)
    && isDeepStrictEqual(parent.params.attendees, op.params.attendees)
    && requests.some(request => request.action === 'calendar_create' && request.instruction === instruction
      && isDeepStrictEqual(request.attendees, attendees));
}

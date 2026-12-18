import { isDeepStrictEqual } from 'node:util';
import { quotedWork, singleWrite, verifiedRegistration, type ReferenceContext as Context } from './work-reference.js';
import { bindCalendarInstruction, calendarInstruction } from './calendar-instruction.js';
import type { TriggerEventRow } from './repo/trigger-event.js';
import type { ActionOperationRow, WorkItemRow } from './repo/work.js';
import type { WorkMandate } from './repo/work-mandate.js';
import { calendarObservation } from './source-calendar-version.js';
import { effectiveSources } from './source-config.js';
import type { SourceTarget } from './source-registry.js';
import { frozenTarget, verifiedReceiptTarget } from './source-write-proof.js';
import { jsonFingerprint } from './util.js';
import { authorizeWorkAction } from './work-authorization.js';

/** A new grant can refer to one previously verified calendar object. Its original operation,
 * platform identity and readback version remain fixed even if the default calendar changes. */
export interface CalendarReference {
  workId: string;
  operationId: string;
  sourceId: string;
  sourceTarget: SourceTarget;
  eventId: string;
  summary?: string;
  version: string;
  start: string;
  end: string;
  timeZone: string;
  reminderMinutes: number[];
}

const uncertain = () => new Error('无法核对原交办、日程或首次回读版本，请核对原回执和授权后再办理。');

// Both live dispatch and a later citation must reconstruct the same
// single effect from the immutable words and the original message clock.
export function calendarGrant(mandate: WorkMandate, action: string, trigger: TriggerEventRow) {
  const { grant, sourceId, operationId } = singleWrite(mandate, action, 'calendar');
  const { instruction, reference } = grant;
  if (instruction?.action !== action || instruction.source?.id !== sourceId
    || (action === 'calendar_create' ? !!reference : reference?.sourceId !== sourceId)) throw uncertain();
  const { quote } = mandate.ownerEvidence.ownerIntentRef;
  const duration = instruction.defaultDuration ? instruction.durationMinutes! : null;
  const evidence = instruction.evidence ? { write: instruction.evidence, originalTitle: reference?.summary } : instruction.creation;
  const verified = calendarInstruction(action, quote, trigger.occurred_at, instruction.timeZone, duration, instruction.source, evidence);
  if (!isDeepStrictEqual(instruction, verified)) throw uncertain();
  return { grant, instruction, reference, sourceId, operationId };
}

/** Bind the operation before execution and retain the same history check for readback. */
export function bindGrantedCalendarWrite(context: () => Context, trigger: TriggerEventRow, mandate: WorkMandate,
  action: string, params: Record<string, unknown>) {
  const { instruction, reference, operationId } = calendarGrant(mandate, action, trigger);
  const args = bindCalendarInstruction(instruction, params, reference?.eventId);
  if (reference) args._sourceTarget = reference.sourceTarget;
  return {
    args, operationId, timeZone: instruction.timeZone, defaultDuration: instruction.defaultDuration,
    expectedVersion: reference?.version, previousOperationId: reference?.operationId,
    verifyReference: async () => !reference ||
      matchesCalendarReference(reference, await calendarReference(context(), trigger), !!instruction.evidence),
  };
}

async function verifiedTarget(context: Context, item: WorkItemRow, mandate: WorkMandate,
  original: TriggerEventRow, op: ActionOperationRow) {
  const { repos, config } = context;
  const target = verifiedReceiptTarget(op);
  const { params, receipt } = op;
  // These grants all start with a create. WeCom can prove it only by its receipt
  // and readback. "attemptable" never substitutes for the current read permission.
  if (target?.domain !== 'calendar' || target.permission?.capability !== 'create'
    || (target.permission.verdict !== 'allowed' && !(target.platform === 'wecom' && target.permission.verdict === 'attemptable'))
    || receipt.sourceId !== target.sourceId || receipt.channel !== target.platform || receipt.calendarId !== target.resource.id)
    throw uncertain();
  const action = `calendar_${params.kind}`;
  const { grant, instruction, reference, sourceId, operationId } = calendarGrant(mandate, action, original);
  if (sourceId !== target.sourceId || operationId !== op.id || instruction.timeZone !== params.timeZone) throw uncertain();

  const registration = await verifiedRegistration(context, target);

  // Reconstruct the permitted request from the original grant. The action ledger kept both
  // the request (hashed before dispatch) and its authorization alongside the platform fields.
  const verdict = authorizeWorkAction({ action, args: { sourceId: target.sourceId }, mandate, owner: item.owner_input ?? null,
    decisionId: item.decision_id, mandateState: item.mandate_state, registrations: [registration], sources: effectiveSources(config) });
  if (!verdict.allowed || !params.request._authorization || !isDeepStrictEqual(verdict.args._authorization, params.request._authorization)
    || params.requestHash !== jsonFingerprint(params.request) || params.mandateId !== mandate.id || params.decisionId !== mandate.decisionId
    || !isDeepStrictEqual(params.ownerInput, item.owner_input) || !isDeepStrictEqual(params.basis, grant.basis)) throw uncertain();
  const request = { action, ...params.request };
  if (!isDeepStrictEqual(request, bindCalendarInstruction(instruction, request, reference?.eventId))
    || !isDeepStrictEqual(params.reminderMinutes, instruction.reminderMinutes ?? reference?.reminderMinutes)) throw uncertain();
  if (params.kind === 'create') {
    if (reference || params.previousOperationId || params.versionCheck?.expected !== null || params.eventId
      || params.summary !== instruction.summary) throw uncertain();
  } else {
    if (!reference || reference.operationId !== params.previousOperationId || reference.eventId !== params.eventId
      || !isDeepStrictEqual(reference.sourceTarget, target) || reference.sourceId !== target.sourceId
      || !params.before?.active || !params.before.body || params.versionCheck?.expected !== reference.version
      || calendarObservation(target, params.before).version !== reference.version) throw uncertain();
    const previous = await repos.operations.get(reference.operationId);
    if (previous?.work_item_id !== reference.workId || previous.status !== 'succeeded' || previous.receipt?.eventId !== reference.eventId
      || previous.receipt.observation?.version !== reference.version || !isDeepStrictEqual(frozenTarget(previous), target)) throw uncertain();
  }
  return target;
}

/** Historical grants pinned every object and version field before summaries,
 * which are also required when present on a structured grant. */
function matchesCalendarReference(saved: CalendarReference, current: CalendarReference, structured: boolean): boolean {
  if (structured || Object.hasOwn(saved, 'summary')) return isDeepStrictEqual(saved, current);
  const { summary: _display, ...historical } = current;
  return isDeepStrictEqual(saved, historical);
}

/** Replayed only from the immutable, successful write and its first verified observation.
 * The writer still has to compare this version to the native object under the calendar lock. */
export async function calendarReference(context: Context, trigger: TriggerEventRow): Promise<CalendarReference> {
  const { repos } = context;
  const { item, mandate, original } = await quotedWork(context, trigger, 'calendar');
  const operations = await repos.operations.calendarWritesForWork(item.id);
  const op = operations[0];
  if (operations.length !== 1 || !op || op.status !== 'succeeded' || op.receipt?.platformAccepted !== true
    || !['create', 'update', 'reminders'].includes(op.params?.kind)) throw uncertain();
  const sourceTarget = await verifiedTarget(context, item, mandate, original, op);
  const { params, receipt } = op;
  const observed = receipt.observation;
  const timing = params.kind === 'reminders' ? params.before.body : params;
  // Recovery after a lost answer has the timestamp of the unique match instead of platform acceptance.
  if (receipt.settledBy === 'found') {
    const found = receipt._reconciled;
    if (found?.by !== 'unique_object' || found.eventId !== receipt.eventId || !Number.isFinite(Date.parse(found.checkedAt))) throw uncertain();
  } else if (!Number.isFinite(Date.parse(receipt.acceptedAt))) throw uncertain();
  const second = (value: string) => Math.floor(Date.parse(value) / 1000);
  if (receipt.kind !== params.kind || typeof receipt.eventId !== 'string' || !receipt.eventId.trim()
    || !params.timeZone || receipt.timeZone !== params.timeZone || !/^[a-f0-9]{64}$/.test(observed?.version)
    || !/^[a-f0-9]{64}$/.test(observed.detailsHash) || observed.eventId !== receipt.eventId
    || !Number.isFinite(Date.parse(observed.observedAt)) || !(second(observed.start) < second(observed.end))
    || second(timing.start) !== second(observed.start) || second(timing.end) !== second(observed.end)
    || !Array.isArray(params.reminderMinutes) || !params.reminderMinutes.every(Number.isSafeInteger)
    || !isDeepStrictEqual([...params.reminderMinutes].sort((a, b) => a - b), observed.reminderMinutes)) throw uncertain();

  const summary = params.kind === 'create' ? params.summary : params.before?.body?.summary;
  return { workId: item.id, operationId: op.id, sourceId: sourceTarget.sourceId, sourceTarget, eventId: receipt.eventId,
    ...(typeof summary === 'string' && summary && { summary }),
    version: observed.version, start: observed.start, end: observed.end, timeZone: params.timeZone, reminderMinutes: observed.reminderMinutes };
}

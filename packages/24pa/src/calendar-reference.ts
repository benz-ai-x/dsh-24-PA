import { isDeepStrictEqual } from 'node:util';
import { bindCalendarInstruction, calendarInstruction } from './calendar-instruction.js';
import { matchesOperationSource } from './ontology-sources.js';
import { assertRoutedEntry, checkEntry } from './ontology-worker.js';
import type { TriggerEventRow } from './repo/trigger-event.js';
import type { ActionOperationRow, WorkItemRow } from './repo/work.js';
import type { WorkMandate } from './repo/work-mandate.js';
import type { RoutingEntry } from './routing-entry.js';
import { calendarObservation } from './source-calendar-version.js';
import { effectiveSources } from './source-config.js';
import type { SourceTarget } from './source-registry.js';
import { frozenTarget } from './source-write-proof.js';
import { taskPlanFingerprint } from './task-plan-access.js';
import { authorizeWorkAction } from './work-authorization.js';

type Context = Parameters<typeof assertRoutedEntry>[0] & { routing: Pick<RoutingEntry, 'attach' | 'handback'> };

/** A new grant can refer to one previously verified calendar object. Its original operation,
 * platform identity and readback version remain fixed even if the default calendar changes. */
export interface CalendarReference {
  workId: string;
  operationId: string;
  sourceId: string;
  sourceTarget: SourceTarget;
  eventId: string;
  version: string;
  start: string;
  end: string;
  timeZone: string;
  reminderMinutes: number[];
}

const uncertain = () => new Error('无法核对原交办、日程或首次回读版本，请核对原回执和授权后再办理。');

/** A running Worker or the end-of-run handler can return the supplement. Neither the
 * executor's explanation nor a suggested work ID identifies the object to change. */
async function returnedWork({ repos, routing }: Context, trigger: TriggerEventRow): Promise<WorkItemRow> {
  const parent = (await repos.inbox.get(trigger.origin_event_id))?.payload?.parentMessageId;
  if (typeof parent !== 'string' || !parent) throw uncertain();
  const quoted = await routing.attach.locate(parent);
  if (quoted.kind === 'work' && quoted.reason === 'quoted_receipt') {
    const receipt = await repos.routingReceipts.byMessage('feishu', parent);
    if (receipt?.delivery_identity !== trigger.source_identity || receipt.lead_session_id !== trigger.session_id
      || receipt.binding_generation != null || !receipt.text) throw uncertain();
  }
  const returned = await routing.handback.ofTrigger(trigger.id);
  const decision = returned[0];
  if (quoted.kind !== 'work' || returned.length !== 1 || !decision?.work_item_id) throw uncertain();

  const candidate = quoted.candidates.find(row => row.item.id === decision.work_item_id);
  if (!candidate || decision.decision_item_id !== candidate.decisionItemId || decision.mandate_id !== candidate.item.mandate_id)
    throw uncertain();
  const item = candidate.item;
  const attachments = (await repos.routingDecisions.forWork(trigger.id, item.id)).filter(row => row.kind === 'attach');
  const attach = attachments[0];
  if (attachments.length !== 1 || !attach || attach.decision_item_id !== candidate.decisionItemId || attach.mandate_id !== decision.mandate_id
    || attach.reason_code !== (quoted.candidates.length > 1 ? 'owner_answer' : quoted.reason)) throw uncertain();

  const history = (await repos.triggerDispositions.ofTrigger(trigger.id)).filter(row =>
    row.work_item_id === item.id && row.decision_item_id === candidate.decisionItemId);
  const has = (kind: string, id: string) => history.some(row => row.kind === kind && row.decision_id === id);
  if (!has('decision', attach.id) || !has('handback', decision.id) || !has('reevaluated', decision.id)
    || (attach.reason_code === 'owner_answer' && !history.some(row => row.kind === 'offered'))) throw uncertain();
  return item;
}

async function verifiedTarget({ repos, config, appId }: Context, item: WorkItemRow, mandate: WorkMandate,
  original: TriggerEventRow, op: ActionOperationRow) {
  const target = frozenTarget(op);
  const { params, receipt } = op;
  // These grants all start with a create. WeCom can prove it only by its receipt
  // and readback. "attemptable" never substitutes for the current read permission.
  if (target?.domain !== 'calendar' || target.permission?.capability !== 'create'
    || (target.permission.verdict !== 'allowed' && !(target.platform === 'wecom' && target.permission.verdict === 'attemptable'))
    || !matchesOperationSource(op, target) || !isDeepStrictEqual(receipt?.sourceTarget, target)
    || receipt.sourceId !== target.sourceId || receipt.channel !== target.platform || receipt.calendarId !== target.resource.id
    || (target.platform === 'feishu' && (target.identity.ownerId !== config.ownerOpenId || target.identity.authority !== `app:${appId}`)))
    throw uncertain();
  const writes = mandate.capabilities.filter(grant => grant.effect === 'write');
  const grant = writes[0], action = `calendar_${params.kind}`;
  if (writes.length !== 1 || grant?.kind !== 'pa24' || grant.exactAction !== true || grant.name !== action
    || !isDeepStrictEqual(grant.basis, mandate.ownerEvidence.ownerIntentRef)
    || grant.targets?.[0]?.sourceId !== target.sourceId || op.id !== `granted:${mandate.id}:${action}`) throw uncertain();

  const registration = await repos.sources.get(target.sourceId);
  const proof = await repos.sources.evidence(target.sourceId);
  if (!registration || registration.identity_key !== target.identityKey || registration.revision !== target.registrationRevision
    || registration.scope_hash !== target.scopeHash || proof?.connection_hash !== target.connectionHash
    || proof.registration_revision !== target.registrationRevision || proof.scope_hash !== target.scopeHash
    || proof.evidence.state !== 'verified' || proof.evidence.capabilities.read !== 'allowed'
    || !isDeepStrictEqual(proof.evidence.resource, target.resource) || !isDeepStrictEqual(proof.evidence.identity, target.identity))
    throw uncertain();

  // Reconstruct the permitted request from the original grant. The action ledger kept both
  // the request (hashed before dispatch) and its authorization alongside the platform fields.
  const verdict = authorizeWorkAction({ action, args: { sourceId: target.sourceId }, mandate, owner: item.owner_input ?? null,
    decisionId: item.decision_id, mandateState: item.mandate_state, registrations: [registration], sources: effectiveSources(config) });
  if (!verdict.allowed || !params.request._authorization || !isDeepStrictEqual(verdict.args._authorization, params.request._authorization)
    || params.requestHash !== taskPlanFingerprint(params.request) || params.mandateId !== mandate.id || params.decisionId !== mandate.decisionId
    || !isDeepStrictEqual(params.ownerInput, item.owner_input) || !isDeepStrictEqual(params.basis, grant.basis)) throw uncertain();
  const { instruction, reference } = grant;
  if (!instruction || instruction.action !== action || instruction.sourceNames?.[0] !== target.sourceId
    || instruction.timeZone !== params.timeZone || !isDeepStrictEqual(instruction, calendarInstruction(action,
      mandate.ownerEvidence.ownerIntentRef.quote, original.occurred_at, instruction.timeZone,
      instruction.defaultDuration ? instruction.durationMinutes! : null, instruction.sourceNames))) throw uncertain();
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

/** Replayed only from the immutable, successful write and its first verified observation.
 * The writer still has to compare this version to the native object under the calendar lock. */
export async function calendarReference(context: Context, trigger: TriggerEventRow): Promise<CalendarReference> {
  const { repos } = context;
  if (!isDeepStrictEqual(await repos.triggerEvents.get(trigger.id), trigger)) throw uncertain();
  await checkEntry(context, trigger);
  const item = await returnedWork(context, trigger);
  const { mandate, trigger: original } = await assertRoutedEntry(context, item);
  if (original.source_identity !== trigger.source_identity || item.role !== 'calendar' || item.status === 'stopped'
    || mandate.access !== 'item' || !mandate.policyVersion.startsWith('workspace-v1:')) throw uncertain();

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
    || observed.eventId !== receipt.eventId || !Number.isFinite(Date.parse(observed.observedAt)) || !(second(observed.start) < second(observed.end))
    || second(timing.start) !== second(observed.start) || second(timing.end) !== second(observed.end)
    || !Array.isArray(params.reminderMinutes) || !params.reminderMinutes.every(Number.isSafeInteger)
    || !isDeepStrictEqual([...params.reminderMinutes].sort((a, b) => a - b), observed.reminderMinutes)) throw uncertain();

  return { workId: item.id, operationId: op.id, sourceId: sourceTarget.sourceId, sourceTarget, eventId: receipt.eventId,
    version: observed.version, start: observed.start, end: observed.end, timeZone: params.timeZone, reminderMinutes: observed.reminderMinutes };
}

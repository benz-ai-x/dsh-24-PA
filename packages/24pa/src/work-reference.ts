import { isDeepStrictEqual } from 'node:util';
import { pickItem, pickWorkNumber, sameNames, type Located } from './work-attach.js';
import { assertRoutedEntry, checkEntry, isPilotPolicy } from './routed-authority.js';
import type { TriggerEventRow } from './repo/trigger-event.js';
import type { WorkItemRow } from './repo/work.js';
import type { WorkMandate } from './repo/work-mandate.js';
import type { SourceTarget } from './source-registry.js';
import type { RoutingEntry } from './routing-entry.js';

export type ReferenceContext = Parameters<typeof assertRoutedEntry>[0] & { routing: Pick<RoutingEntry, 'attach' | 'handback'> };
type Context = ReferenceContext;
const uncertain = () => new Error('无法核对原交办、实际引用的回执和本次授权，请核对后再办理。');

export function singleWrite(mandate: WorkMandate, action: string, domain: SourceTarget['domain']) {
  const writes = mandate.capabilities.filter(row => row.effect === 'write');
  const grant = writes[0], sourceId = grant?.targets?.[0]?.sourceId;
  if (mandate.access !== 'item' || writes.length !== 1 || grant?.kind !== 'pa24' || grant.exactAction !== true
    || grant.name !== action || !sourceId || grant.targets?.length !== 1 || grant.targets[0]?.domain !== domain
    || !isDeepStrictEqual(grant.basis, mandate.ownerEvidence.ownerIntentRef)) throw uncertain();
  return { grant, sourceId, operationId: `granted:${mandate.id}:${action}` };
}

export async function verifiedRegistration({ repos, config, appId }: ReferenceContext, target: SourceTarget) {
  const registration = await repos.sources.get(target.sourceId);
  const proof = await repos.sources.evidence(target.sourceId);
  if (!registration || registration.removed || registration.identity_key !== target.identityKey || registration.revision !== target.registrationRevision
    || registration.scope_hash !== target.scopeHash || proof?.connection_hash !== target.connectionHash
    || proof.registration_revision !== target.registrationRevision || proof.scope_hash !== target.scopeHash
    || proof.evidence.state !== 'verified' || proof.evidence.capabilities.read !== 'allowed'
    || !isDeepStrictEqual(proof.evidence.resource, target.resource) || !isDeepStrictEqual(proof.evidence.identity, target.identity)
    || (target.platform === 'feishu' && (target.identity.ownerId !== config.ownerOpenId || target.identity.authority !== `app:${appId}`)))
    throw uncertain();
  return registration;
}

/** Reconstruct the reference from the verified owner message, both for a
 * supplement and for any answer that selected one of its candidates. */
async function locateReference(context: Context, trigger: TriggerEventRow) {
  const { repos, routing } = context;
  const identity = await checkEntry(context, trigger);
  const payload = (await repos.inbox.get(trigger.origin_event_id))?.payload;
  if (identity) {
    if (!trigger.text) throw uncertain();
    return { identity, quoted: await routing.attach.locateWeixin(payload?.replyTo, trigger.text, identity) };
  }
  const parent = payload?.parentMessageId;
  if (typeof parent !== 'string' || !parent) throw uncertain();
  const quoted = await routing.attach.locate(parent);
  if (quoted.kind === 'work' && quoted.reason === 'quoted_receipt') {
    const receipt = await repos.routingReceipts.byMessage('feishu', parent);
    if (receipt?.delivery_identity !== trigger.source_identity || receipt.lead_session_id !== trigger.session_id
      || receipt.binding_generation != null || !receipt.text) throw uncertain();
  }
  return { identity, quoted };
}

// Re-open the precise question the owner answered, including the order shown
// to them before an upgrade. The attachment alone cannot authorize a write.
async function verifyChoice(context: Context, trigger: TriggerEventRow, decisionId: string, workId: string) {
  const { repos } = context;
  const inputs = await repos.triggerDispositions.decisionInputs(decisionId);
  const ids = inputs.map(row => row.trigger_id);
  if (ids.length < 2 || inputs.some(row => row.work_item_id !== workId)) throw uncertain();
  let confirmed = false;
  for (const id of ids) {
    if (id === trigger.id) continue;
    const answer = await repos.triggerEvents.get(id);
    if (!answer?.text || answer.source !== trigger.source || answer.source_identity !== trigger.source_identity
      || answer.binding_generation !== trigger.binding_generation || answer.session_id !== trigger.session_id) throw uncertain();
    const { quoted: shown } = await locateReference(context, answer);
    if (shown.kind !== 'answer' || shown.supplement.id !== trigger.id) throw uncertain();
    if (!sameNames(ids, [trigger.id, ...shown.earlier.map(row => row.id), id])) continue;
    const selected = (shown.explicit ? pickWorkNumber : pickItem)(shown.candidates, answer.text);
    if (confirmed || selected?.item.id !== workId) throw uncertain();
    confirmed = true;
  }
  if (!confirmed) throw uncertain();
}

/** A running Worker or the end-of-run handler can return the supplement. Neither the
 * executor's explanation nor a suggested work ID identifies the object to change. */
async function returnedWork(context: Context, trigger: TriggerEventRow, quoted: Located): Promise<WorkItemRow> {
  const { repos, routing } = context;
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
  if (attach.reason_code === 'owner_answer') await verifyChoice(context, trigger, attach.id, item.id);
  return item;
}

export async function quotedWork(context: ReferenceContext, trigger: TriggerEventRow, role: 'tasks' | 'calendar') {
  if (!isDeepStrictEqual(await context.repos.triggerEvents.get(trigger.id), trigger)) throw uncertain();
  const { identity, quoted } = await locateReference(context, trigger);
  const item = await returnedWork(context, trigger, quoted);
  const { mandate, trigger: original } = await assertRoutedEntry(context, item);
  if (original.source !== trigger.source || original.source_identity !== trigger.source_identity
    || original.binding_generation !== trigger.binding_generation || original.session_id !== trigger.session_id
    || item.role !== role || item.status === 'stopped'
    || mandate.access !== 'item' || !isPilotPolicy(mandate.policyVersion)) throw uncertain();
  return { item, mandate, original, identity };
}

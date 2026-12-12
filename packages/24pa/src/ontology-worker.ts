import { isDeepStrictEqual } from 'node:util';
import { localDay } from './calendar-time.js';
import type { PaConfig } from './config.js';
import { assertPlanningAccess, firstAccepted, readPlanningObject } from './ontology-planning.js';
import type { ObjectRef, ObjectView } from './ontology-types.js';
import type { Repos } from './repo/index.js';
import type { TriggerEventRow } from './repo/trigger-event.js';
import type { WorkItemRow } from './repo/work.js';
import type { CapabilityGrant, GrantTarget } from './repo/work-mandate.js';
import { skillHash } from './skill-package.js';

export const evidenceTools = ['pa24_work', 'pa24_run'];

const changed = () => new Error('该采纳项的来源、身份或权限已变化，无法核对原依据。');

/** Only target identities are stored in the mandate. Do not copy business facts into it. */
function targetsFor(view: ObjectView): GrantTarget[] {
  const targets = new Map<string, GrantTarget>();
  for (const { source, value } of view.evidence) {
    const domain = source.kind;
    if (domain !== 'calendar' && domain !== 'todo') continue;
    const { containerId: sourceId, identityKey } = source;
    const { scopeHash, registrationRevision } = value ?? {};
    if (!sourceId || !identityKey || typeof scopeHash !== 'string' || typeof registrationRevision !== 'number') throw changed();
    targets.set(sourceId, { domain, sourceId, scopeHash, registrationRevision, identityKey, capability: 'read' });
  }
  return [...targets.values()].sort((a, b) => a.sourceId.localeCompare(b.sourceId));
}

/** Run inside the acceptance transaction. The Lead selects a read, never an object ID, date, version or source. */
export async function pinAcceptedItem(repos: Repos, trigger: TriggerEventRow, config: PaConfig): Promise<CapabilityGrant> {
  const date = localDay(trigger.occurred_at, config.timeZone).date;
  const planItem = await firstAccepted(repos, trigger.workspace_id, date, config.timeZone);
  const view = await readPlanningObject(repos, planItem);
  await assertPlanningAccess(repos, view);
  const targets = targetsFor(view);
  return { kind: 'pa24', name: 'accepted_item_evidence', effect: 'read', planItem, targets };
}

/** The scoped Worker never receives raw observations, confirmation text, the whole revision or other items. */
export function evidenceSummary(view: ObjectView) {
  const { title, outcome, delivery } = view.facts;
  const evidence = view.evidence.flatMap(({ source, fact, observedAt }) => {
    if (source.workspaceId !== view.ref.workspaceId) throw changed();
    const scheduled = fact === 'scheduled' && ['operation', 'calendar'].includes(source.kind);
    const fulfilled = fact === 'fulfilled' && ['work', 'todo', 'review'].includes(source.kind);
    if (!scheduled && !fulfilled) return [];
    return [{ kind: source.kind, id: source.id, ...(source.version === undefined ? {} : { version: source.version }), fact, observedAt }];
  });
  const proved = delivery === 'delivered' && evidence.some(entry => entry.fact === 'fulfilled');
  const scheduled = evidence.some(entry => entry.fact === 'scheduled');
  return { ref: view.ref, title, outcome, delivery: proved ? 'delivered' : scheduled ? 'scheduled' : 'unknown', evidence };
}

export interface EvidenceContext {
  repos: Repos;
  config: PaConfig;
  workspaceId: string;
  appId: string;
  entryId: string;
  read(ref: ObjectRef): Promise<ObjectView>;
}

async function checkEntry({ config, repos, workspaceId, appId, entryId }: EvidenceContext, trigger: TriggerEventRow) {
  const origin = await repos.inbox.get(trigger.origin_event_id), owner = config.ownerOpenId;
  if (trigger.workspace_id !== workspaceId || trigger.source !== 'feishu' || config.mode !== 'feishu' || !appId || !owner
    || trigger.session_id !== entryId || origin?.source !== trigger.source || origin.payload.appId !== appId
    || origin.payload.senderOpenId !== owner || trigger.source_identity !== `${appId}/${origin.payload.tenantKey ?? ''}/${owner}`
    || trigger.reply_target !== `feishu:${owner}`) throw changed();
  const binding = await repos.bindings.get(appId, origin.payload.tenantKey || 'unknown', owner);
  if (binding?.status !== 'active' || binding.lark_profile !== config.larkProfile) throw changed();
}

/** Re-read the decision, authorization and source bindings on each call, including a continuation in a later turn. */
export async function acceptedEvidence(context: EvidenceContext, item: WorkItemRow) {
  const { repos, config, workspaceId, entryId } = context;
  const decision = item.decision_id && await repos.routingDecisions.get(item.decision_id);
  const trigger = decision && await repos.triggerEvents.get(decision.trigger_id);
  if (!decision || decision.kind !== 'accept' || decision.work_item_id !== item.id || !trigger) throw changed();
  await checkEntry(context, trigger);

  const mandate = (await repos.workMandates.forWork(item.id))?.snapshot;
  if (!mandate || item.mandate_state !== 'active' || mandate.id !== item.mandate_id || mandate.id !== decision.mandate_id
    || mandate.workItemId !== item.id || mandate.decisionId !== decision.id || mandate.access !== 'item'
    || mandate.execution.kind !== 'role' || mandate.execution.role !== 'calendar' || item.role !== 'calendar'
    || !config.enabledWorkers.includes(item.role) || item.execution_mode !== 'worker'
    || !mandate.ownerEvidence.triggerIds.includes(trigger.id) || mandate.ownerEvidence.instructionDigest !== skillHash(trigger.text ?? '')
    || mandate.source.identityKey !== trigger.source_identity || mandate.source.sessionId !== entryId
    || item.parent_session_id !== entryId || mandate.delivery.identityKey !== trigger.source_identity
    || item.delivery !== trigger.reply_target || mandate.delivery.target !== item.delivery) throw changed();

  const grant = mandate.capabilities[0], ref = grant?.planItem;
  if (mandate.capabilities.length !== 1 || grant?.kind !== 'pa24' || grant.name !== 'accepted_item_evidence'
    || grant.effect !== 'read' || !ref || !Number.isSafeInteger(ref.version)) throw changed();
  const date = localDay(trigger.occurred_at, config.timeZone).date;
  const expected = await firstAccepted(repos, workspaceId, date, config.timeZone, ref.version);
  if (!isDeepStrictEqual(expected, ref)) throw changed();
  // The shared read checks current source availability, identity, revision and permission, including work references.
  const view = await context.read(ref);
  if (!isDeepStrictEqual(view.ref, ref) || !isDeepStrictEqual(grant.targets, targetsFor(view))) throw changed();
  return evidenceSummary(view);
}

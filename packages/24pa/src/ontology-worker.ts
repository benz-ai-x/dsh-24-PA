import { isDeepStrictEqual } from 'node:util';
import { localDay } from './calendar-time.js';
import type { PaConfig } from './config.js';
import { feishuBindingConflict } from './feishu-setup.js';
import { ROLE_TOOLS } from './local-tool-access.js';
import { workActions } from './ontology-business.js';
import { assertPlanningAccess, firstAccepted, readPlanningObject } from './ontology-planning.js';
import type { ObjectRef, ObjectView } from './ontology-types.js';
import type { Repos } from './repo/index.js';
import { decisionItemId } from './repo/routing-eval.js';
import { triggerEventId, triggerIdentity, triggerRouteKey, type TriggerEventRow } from './repo/trigger-event.js';
import type { WorkItemRow } from './repo/work.js';
import { weixinEventId, weixinIdentity } from './repo/weixin.js';
import type { CapabilityGrant, GrantTarget, WorkMandate } from './repo/work-mandate.js';
import { skillHash } from './skill-package.js';
import { readOnlyWorkActions } from './task-plan-access.js';
import { sameWeixinIdentity, weixinNativeId, type WeixinIdentity } from './weixin-protocol.js';
import { writeBasisInItem } from './work-authorization.js';

const pilotPrefix = 'workspace-v1:';
export const pilotPolicy = (version: string) => pilotPrefix + version;
export const isPilotPolicy = (version?: string) => version?.startsWith(pilotPrefix) === true;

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
  weixinSessionId?: string;
  read(ref: ObjectRef): Promise<ObjectView>;
}

type EntryContext = Omit<EvidenceContext, 'read'> & { requireTenant?: boolean };

export function knownTenant(tenant: unknown): tenant is string {
  return typeof tenant === 'string' && !!tenant && tenant.trim() === tenant && tenant !== 'unknown';
}
const entryChanged = () => new Error('这项交办的原话、来源、身份或授权已变化，无法核对原入口。');

/** A WeChat role only gets the existing calendar/todo actions or memo lookup. In particular,
 * being registered on a role does not make minutes, record summaries or a Skill available. */
export function weixinCapability(role: string, grant: CapabilityGrant): boolean {
  if (grant.kind !== 'pa24') return false;
  if (role === 'memo') return grant.name === 'memo_find' && grant.effect === 'read';
  if (!Object.hasOwn(workActions, grant.name) || workActions[grant.name as keyof typeof workActions].role !== role) return false;
  return readOnlyWorkActions.has(grant.name) ? grant.effect === 'read' : grant.effect === 'write' && grant.exactAction === true;
}

/** Check the same upper bound both when the item is accepted and when its frozen grant is read. */
export function weixinGrantAllowed(role: string, access: WorkMandate['access'], execution: WorkMandate['execution'], capabilities: CapabilityGrant[]) {
  return access === 'item' && ['tasks', 'calendar', 'memo'].includes(role) && execution.kind === 'role' && execution.role === role
    && execution.skill === null && Array.isArray(execution.tools) && execution.tools.every(name => ROLE_TOOLS.worker!.includes(name))
    && capabilities.length > 0 && capabilities.every(grant => weixinCapability(role, grant))
    && capabilities.filter(grant => grant.effect === 'write').length <= 1;
}

/** The cleaned inbox record is the evidence of identity and owner text. The mutable inbox
 * target can also be a Worker holding this message as a supplement. */
export async function checkWeixinEntry(repos: Repos, workspaceId: string, sessionId: string, trigger: TriggerEventRow): Promise<WeixinIdentity> {
  const binding = await repos.weixin.active(workspaceId);
  if (!workspaceId || !sessionId || !binding?.enabled || !binding.session_ready || binding.session_id !== sessionId
    || trigger.workspace_id !== workspaceId || trigger.source !== 'weixin' || trigger.kind !== 'message.received'
    || trigger.session_id !== sessionId || trigger.binding_generation !== binding.generation) throw entryChanged();
  const identity = weixinIdentity(binding);
  const origin = await repos.inbox.get(trigger.origin_event_id), event = origin?.payload;
  const nativeId = weixinNativeId(event?.nativeId);
  if (!nativeId || !event || !sameWeixinIdentity(event, identity) || event.rejection !== null
    || (event.replyTo !== null && !weixinNativeId(event.replyTo)) || origin?.source !== 'weixin' || origin.kind !== 'message'
    || origin.binding_generation !== identity.generation || ['rejected', 'duplicate'].includes(origin.status)
    || weixinEventId(identity, nativeId) !== trigger.origin_event_id || nativeId !== trigger.origin_message_id
    || typeof event.text !== 'string' || !event.text.trim() || event.text.trim() !== trigger.text
    || !isDeepStrictEqual(trigger.reply_target, identity)) throw entryChanged();
  const source = { kind: 'weixin' as const, account: identity.accountId, owner: identity.ownerId,
    generation: identity.generation, originEventId: origin.event_id };
  if (trigger.source_identity !== triggerIdentity(source) || trigger.id !== triggerEventId(workspaceId, source)
    || trigger.route_key !== triggerRouteKey(workspaceId, source)) throw entryChanged();
  return identity;
}

/** The inbound adapter stores the event as received, but routes its trimmed text. Reconstruct the
 * identity from that record and today's binding, including the pre-tenant placeholder used by Feishu. */
export async function checkEntry({ config, repos, workspaceId, appId, entryId, weixinSessionId, requireTenant }: EntryContext, trigger: TriggerEventRow) {
  if (trigger.source === 'weixin') {
    if (!weixinSessionId || weixinSessionId === entryId || config.storage !== 'sqlite') throw entryChanged();
    return checkWeixinEntry(repos, workspaceId, weixinSessionId, trigger);
  }
  const origin = await repos.inbox.get(trigger.origin_event_id), owner = config.ownerOpenId;
  const event = origin?.payload;
  if (!workspaceId || trigger.workspace_id !== workspaceId || config.mode !== 'feishu' || !appId || !owner || !entryId
    || trigger.source !== 'feishu' || trigger.kind !== 'message.received' || trigger.binding_generation != null
    || trigger.session_id !== entryId || trigger.reply_target !== `feishu:${owner}`
    || origin?.source !== trigger.source || origin.kind !== 'message' || event?.kind !== 'message' || event.chatType !== 'p2p'
    || event.appId !== appId || event.senderOpenId !== owner || event.eventId !== trigger.origin_event_id
    || (event.messageId ?? null) !== trigger.origin_message_id || typeof event.text !== 'string'
    || !trigger.text || event.text.trim() !== trigger.text) throw entryChanged();

  const tenant = event.tenantKey ?? '';
  const source = { kind: 'feishu' as const, app: appId, tenant, owner, originEventId: trigger.origin_event_id };
  if (typeof tenant !== 'string' || (requireTenant && !knownTenant(tenant)) || trigger.source_identity !== triggerIdentity(source)
    || trigger.id !== triggerEventId(workspaceId, source) || trigger.route_key !== triggerRouteKey(workspaceId, source)
    || await feishuBindingConflict(repos, owner, appId, tenant)) throw entryChanged();
  const binding = await repos.bindings.get(appId, tenant || 'unknown', owner);
  if (binding?.status !== 'active' || binding.lark_profile !== config.larkProfile) throw entryChanged();
}

async function checkExecutor({ config, repos, entryId }: EntryContext, item: WorkItemRow, execution: WorkMandate['execution']) {
  if (!config.enabledWorkers.includes(item.role)) throw entryChanged();
  if (execution.kind === 'role') {
    if (item.execution_mode !== 'worker' || execution.role !== item.role || item.role === 'skill') throw entryChanged();
    return;
  }
  if (execution.kind !== 'skill' || item.execution_mode !== 'skill' || item.role !== 'skill'
    || !item.skill || !config.extraBusinessSkills.includes(item.skill) || !item.active_skill_run_id) throw entryChanged();
  const run = await repos.skillRuns.get(item.active_skill_run_id), pinned = execution.skill;
  if (!run || run.mode !== 'business' || run.work_item_id !== item.id || run.source_session_id !== entryId
    || run.session_id !== item.child_session_id || run.skill_id !== pinned.id || run.version_id !== pinned.versionId
    || run.snapshot.definition.name !== item.skill || run.snapshot.package.hash !== pinned.packageHash
    || !isDeepStrictEqual(run.snapshot.parameters, pinned.parameters)) throw entryChanged();
  const skill = await repos.skills.get(pinned.id);
  if (skill?.status !== 'enabled' || skill.name !== item.skill) throw entryChanged();
}

/** Validate origin and authority for either a live action or a quoted result. The caller checks
 * run liveness and the specific grant separately. Never treat a missing decision as legacy here. */
export async function assertRoutedEntry(context: EntryContext, item: WorkItemRow, scope: 'continue' | 'identify' = 'continue') {
  const { repos } = context;
  const decision = item.decision_id && await repos.routingDecisions.get(item.decision_id);
  if (!decision || decision.kind !== 'accept' || decision.work_item_id !== item.id || !decision.eval_id
    || !decision.decision_item_id || !decision.mandate_id || item.mandate_id !== decision.mandate_id) throw entryChanged();
  const trigger = await repos.triggerEvents.get(decision.trigger_id);
  if (!trigger?.text) throw entryChanged();
  const identity = await checkEntry({ ...context, requireTenant: context.requireTenant || isPilotPolicy(decision.policy_version) }, trigger);
  const entryId = trigger.session_id;

  const evaluation = await repos.routingEvals.get(decision.eval_id);
  if (evaluation?.trigger_id !== trigger.id || evaluation.lead_session_id !== entryId
    || evaluation.route_key !== trigger.route_key || evaluation.policy_version !== decision.policy_version) throw entryChanged();
  const selected = (await repos.routingItems.forTrigger(trigger.id)).find(row => row.decision_item_id === decision.decision_item_id);
  const words = selected?.owner_intent_ref;
  if (!words || selected?.role !== item.role || decisionItemId(trigger.id, words) !== decision.decision_item_id) throw entryChanged();

  const row = await repos.workMandates.forWork(item.id), mandate = row?.snapshot;
  if (!row || !mandate?.ownerEvidence || !mandate.source || !mandate.delivery || !mandate.execution || !Array.isArray(mandate.capabilities)
    || row.id !== decision.mandate_id || row.decision_id !== decision.id || row.policy_version !== decision.policy_version
    || mandate.id !== row.id || mandate.decisionId !== decision.id || mandate.workItemId !== item.id
    || mandate.policyVersion !== decision.policy_version || mandate.strength !== 'explicit'
    || !isDeepStrictEqual(mandate.ownerEvidence.triggerIds, [trigger.id])
    || !isDeepStrictEqual(mandate.ownerEvidence.ownerIntentRef, words) || !writeBasisInItem(trigger.text, words, mandate.ownerEvidence.ownerIntentRef)
    || mandate.ownerEvidence.instructionDigest !== skillHash(trigger.text)
    || mandate.source.kind !== trigger.source || mandate.source.identityKey !== trigger.source_identity || mandate.source.sessionId !== entryId
    || mandate.source.generation !== identity?.generation || mandate.delivery.generation !== identity?.generation
    || mandate.delivery.identityKey !== trigger.source_identity || !isDeepStrictEqual(mandate.delivery.target, trigger.reply_target)
    || item.origin !== trigger.source || item.parent_session_id !== entryId || item.delivery !== (identity ? 'weixin' : trigger.reply_target)
    || !isDeepStrictEqual(item.delivery_target ?? null, identity ?? null)
    || !isDeepStrictEqual(item.owner_input, { kind: trigger.source, sourceId: trigger.origin_event_id,
      ...(identity && { remoteIdentity: identity }),
      messages: [{ id: trigger.origin_event_id, text: trigger.text }] })) throw entryChanged();
  if (identity && (!isPilotPolicy(decision.policy_version)
    || !weixinGrantAllowed(item.role, mandate.access, mandate.execution, mandate.capabilities))) throw entryChanged();
  // Only a genuine compatibility delegation omitted the item scope. Its acceptance recorded
  // a member with no line. A damaged per-item snapshot must not default to the full role.
  if (mandate.access !== 'item') {
    const receipt = await repos.routingReceipts.forEvaluation(decision.eval_id);
    if (mandate.access !== undefined || !receipt || receipt.trigger_id !== trigger.id || receipt.lead_session_id !== entryId
      || receipt.delivery_identity !== trigger.source_identity || receipt.channel !== trigger.source
      || !(await repos.routingReceipts.members(receipt.id)).some(member => member.work_item_id === item.id
        && member.decision_item_id === decision.decision_item_id && member.line === null)) throw entryChanged();
  }
  // A combined receipt keeps its original numbers even after a sibling was
  // withdrawn. Only the selected item needs a live executor and permission.
  if (scope === 'continue') await checkExecutor(context, item, mandate.execution);

  // Callers can hold an older item while waiting for the source or platform. Re-read revocation
  // and binding to the executor without constraining work status (completed results can be quoted).
  const current = await repos.workItems.get(item.id);
  if (!current || (scope === 'continue' && (current.mandate_state !== 'active' || item.mandate_state !== 'active'))
    || current.mandate_id !== mandate.id
    || current.decision_id !== decision.id || current.role !== item.role || current.parent_session_id !== entryId
    || current.delivery !== item.delivery || !isDeepStrictEqual(current.delivery_target, item.delivery_target)
    || current.origin !== item.origin || current.execution_mode !== item.execution_mode
    || current.skill !== item.skill || current.active_skill_run_id !== item.active_skill_run_id || current.child_session_id !== item.child_session_id
    || !isDeepStrictEqual(current.owner_input, item.owner_input)) throw entryChanged();
  return { mandate, decision, trigger };
}

/** Re-read the decision, authorization and source bindings on each call, including a continuation in a later turn. */
export async function acceptedEvidence(context: EvidenceContext, item: WorkItemRow) {
  const { repos, config, workspaceId } = context;
  const { mandate, trigger } = await assertRoutedEntry(context, item);
  if (mandate.access !== 'item' || mandate.execution.kind !== 'role' || item.role !== 'calendar') throw changed();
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

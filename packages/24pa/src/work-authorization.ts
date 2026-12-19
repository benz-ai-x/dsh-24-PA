import { selectSource, sourceScopeFingerprint, type SourceConfiguration, type SourceDomain } from './source-config.js';
import type { CapabilityGrant, WorkMandate } from './repo/work-mandate.js';
import type { SourceRegistrationRow } from './repo/source.js';
import type { TriggerEventRow } from './repo/trigger-event.js';
import { roleGrant, type WorkerRoleDefinition } from './roles.js';
import type { SourceCapability } from './source-registry.js';
import type { WorkOwnerInput } from './work-owner-input.js';
import { sourceWorkAction, workActionTarget, type SourceWorkActionName } from './source-actions.js';
import { hash, jsonFingerprint } from './util.js';

// An item can read these activities. Summaries spanning several sources
// remain unavailable when the item is limited to a specific source.
const itemSourceReads: ReadonlySet<string> = new Set<SourceWorkActionName>([
  'calendar_sources', 'calendar_query', 'calendar_busy', 'task_get', 'task_list',
]);
const recordReads = new Set(['memo_find', 'waiting_list', 'reminder_status', 'notes_search']);
const summaryReads = new Set(['project_progress', 'task_repeat_list', 'reminder_list', 'digest_list',
  'planning_context', 'plan_today', 'plan_preview', 'overview_today']);
export function itemReadAllowed(action: string, limited: boolean): boolean {
  return (itemSourceReads.has(action) && sourceWorkAction(action)?.effect === 'read')
    || recordReads.has(action) || (!limited && summaryReads.has(action));
}

/** The owner's words one item rests on: an exact span of the trigger text. */
export interface OwnerIntentRef { quote: string; start: number; end: number }

/** Replay identifies the same item by its trigger and exact original words. */
export const decisionItemId = (triggerId: string, ref: OwnerIntentRef): string =>
  `item-${jsonFingerprint([triggerId, ref]).slice(0, 24)}`;

/** What one routed item may touch, as its decision says (#350): the platform writes the owner's words asked
 * for, each on the words themselves; the registered source per domain that the item concerns. */
export interface ItemAccess {
  readOnly?: SourceDomain;
  writes: Array<{ domain: SourceDomain; basis: OwnerIntentRef; action?: string } & Pick<CapabilityGrant, 'instruction' | 'reference' | 'todoInstruction' | 'todoReference'>>;
  targets: Partial<Record<SourceDomain, string>>;
}

/** What an executor declares, narrowed to one item routed by `pa24_route` (#350): a professional role's actions,
 * or a managed business Skill's. A platform write is granted only where the owner's own words asked for it, and
 * on one target fixed here — the source they named, else the workspace's default as it stands; a read of that
 * domain is narrowed to the source they named. Unclassified actions and writes without a fixed target stay out. */
export function itemCapabilities(declared: CapabilityGrant[], access: ItemAccess, sources: SourceConfiguration, registrations: SourceRegistrationRow[]): CapabilityGrant[] {
  const target = (domain: SourceDomain, capability: SourceCapability) => {
    const sourceId = access.targets[domain];
    const { source } = selectSource(sources, domain, sourceId ? { sourceId } : {}, capability !== 'read');
    const row = registrations.find(entry => entry.id === source.id);
    if (!row || row.removed || row.scope_hash !== sourceScopeFingerprint(source)) throw new Error('来源登记已变更，请重新核对本项的目标。');
    if (!source.ownerId.trim() && !row.identity_key) throw new Error(`来源「${source.name}」缺少登记身份，请先补齐并核验。`);
    return { domain, capability, sourceId: source.id, scopeHash: row.scope_hash, registrationRevision: row.revision,
      ...(row.identity_key ? { identityKey: row.identity_key } : {}) };
  };
  const limited = !!(access.targets.calendar || access.targets.todo);
  const capabilities = declared.flatMap((capability): CapabilityGrant[] => {
    if (capability.kind !== 'pa24') return [];
    const scope = workActionTarget(capability.name);
    if (access.readOnly && (scope?.domain !== access.readOnly || scope.effect !== 'read' || capability.effect !== 'read')) return [];
    if (!scope) return itemReadAllowed(capability.name, limited) ? [{ ...capability, effect: 'read' }] : [];
    if (scope.effect === 'read') return access.targets[scope.domain] ? [{ ...capability, targets: [target(scope.domain, 'read')] }] : [capability];
    const write = access.writes.find(entry => entry.domain === scope.domain && (entry.action === undefined || entry.action === capability.name));
    if (!write || capability.effect !== 'write') return [];
    return [{ ...capability, targets: [target(scope.domain, scope.capability)], basis: write.basis, ...(write.action ? { exactAction: true } : {}),
      ...(write.todoInstruction && { todoInstruction: write.todoInstruction }), ...(write.todoReference && { todoReference: write.todoReference }),
      ...(write.instruction && { instruction: write.instruction }), ...(write.reference && { reference: write.reference }) }];
  });
  if (access.readOnly === 'todo' && !capabilities.length) throw new Error('当前没有待办查询权限。');
  if (access.readOnly === 'calendar' && !capabilities.some(c => c.name === 'calendar_query')) throw new Error('当前没有日历查询权限。');
  return capabilities;
}

export function narrowItemGrant(role: WorkerRoleDefinition, access: ItemAccess, sources: SourceConfiguration, registrations: SourceRegistrationRow[]) {
  const grant = roleGrant(role);
  return { ...grant, capabilities: itemCapabilities(grant.capabilities, access, sources, registrations) };
}

/** Why the business action of a work item was refused. */
export type RefusalCode = 'not_granted' | 'target_outside' | 'target_unknown' | 'third_party' | 'revoked' | 'no_mandate';

/** A registered source a request named. */
export interface NamedSource { domain: SourceDomain; sourceId: string }

export type ActionVerdict =
  | { allowed: true; args: Record<string, unknown> }
  | {
      allowed: false;
      code: RefusalCode;
      reason: string;
      /** The registered source the request named, where it named one that is registered. */
      target: NamedSource | null;
      /** The grant the action rests on as the mandate fixed it; null where the item was not granted the action. */
      grant: CapabilityGrant | null;
      /** What the item was granted, for the executor to correct itself with — never everything its role has. */
      allowedActions: string[];
    };

/** What an item whose authorization the owner withdrew gets for every business action from then on (#352). Nothing
 *  is allowed: not a read, and not an action its contract or role declares. The refusal still says where the
 *  request was going — the source it named, else the one it was granted — and the grant it rested on: nothing
 *  ran, but what was asked stays on record. */
function revokedWork(input: { action: string; args: Record<string, unknown>; mandate: AuthorizeInput['mandate']; sources: SourceConfiguration }): Extract<ActionVerdict, { allowed: false }> {
  const scope = workActionTarget(input.action);
  const grant = input.mandate?.capabilities.find(capability => capability.kind === 'pa24' && capability.name === input.action) ?? null;
  const granted = grant?.targets?.length === 1 ? grant.targets[0]! : null;
  let target: NamedSource | null = null;
  if (scope && grant?.targets?.length) {
    const named = requestedTarget(input.args, scope.domain, input.sources);
    target = 'error' in named ? null : named.sourceId ? { domain: scope.domain, sourceId: named.sourceId } : granted;
  }
  return { allowed: false, code: 'revoked', reason: '这一项的授权已被主人撤回：不再执行新的业务动作，只核对已经发生的结果。请向主人说明。', target, grant, allowedActions: [] };
}

/** The source a request names, by the fields business actions take for it; none where the request names none. */
function requestedTarget(args: Record<string, unknown>, domain: SourceDomain, sources: SourceConfiguration): { sourceId: string | null } | { error: string } {
  try {
    if (args.sourceId !== undefined) return { sourceId: selectSource(sources, domain, { sourceId: String(args.sourceId) }, false).source.id };
    if (args.company !== undefined || args.project !== undefined) {
      return { sourceId: selectSource(sources, domain, {
        ...(args.company === undefined ? {} : { company: String(args.company) }), ...(args.project === undefined ? {} : { project: String(args.project) }),
      }, false).source.id };
    }
    if (domain === 'calendar' && args.calendarId !== undefined) {
      // The calendar's own id on the platform, as the calendar actions also accept it.
      const matches = sources.entries.filter(entry => entry.domain === 'calendar' && (entry.resourceId === args.calendarId
        || (args.calendarId === 'wecom' && entry.platform === 'wecom' && entry.resourceKind === 'authorized_scope')));
      if (matches.length !== 1) return { error: `原生日历标识「${String(args.calendarId)}」未对应唯一登记来源，不在这一项的授权之内；不会改用缺省来源。` };
      return { sourceId: matches[0]!.id };
    }
    return { sourceId: null };
  } catch (error) { return { error: (error as Error).message }; }
}

/** What the decision is made from. */
type AuthorizeInput = {
  action: string; args: Record<string, unknown>;
  /** The item's authorization; null where the item has none. */
  mandate: Pick<WorkMandate, 'id' | 'decisionId' | 'capabilities' | 'access' | 'ownerEvidence'> | null;
  /** The owner's words the item rests on. */
  owner: WorkOwnerInput | null;
  /** The owner as the platform knows them — the only one a to-do may be made the responsibility of. Null where
   *  that is not known: then no one may be named. */
  recipient?: string | null;
  /** The dispatch decision that accepted the item; null for work the entry did not accept. */
  decisionId?: string | null;
  /** What the item's authorization has come to: `revoked` once the owner withdrew it (#352). */
  mandateState?: string | null;
  sources: SourceConfiguration;
  registrations: SourceRegistrationRow[];
};

// Both spans refer to the same original message. Equal words at a different occurrence
// cannot authorize the item, even when they belong to the very same owner.
export function writeBasisInItem(text: string, item?: OwnerIntentRef, basis?: OwnerIntentRef): boolean {
  const exact = (ref?: OwnerIntentRef): ref is OwnerIntentRef => typeof ref?.quote === 'string' && !!ref.quote.trim()
    && Number.isInteger(ref.start) && ref.start >= 0 && ref.end === ref.start + ref.quote.length
    && text.slice(ref.start, ref.end) === ref.quote;
  return exact(item) && exact(basis) && basis.start >= item.start && basis.end <= item.end;
}

/** Reopen the owner's immutable words before using a routed item or its write grant. */
export function matchesOwnerEvidence(trigger: Pick<TriggerEventRow, 'id' | 'text'>,
  { triggerIds, ownerIntentRef, instructionDigest }: WorkMandate['ownerEvidence'], basis?: OwnerIntentRef) {
  return !!trigger.text && Array.isArray(triggerIds) && triggerIds.length === 1 && triggerIds[0] === trigger.id && instructionDigest === hash(trigger.text)
    && writeBasisInItem(trigger.text, ownerIntentRef, basis);
}

/** An older item could inherit an unclassified action from its executor. Recheck the immutable grant
 * against today's rules without rewriting it, including the evidence and fixed target of each write. */
function usableGrant(grant: CapabilityGrant, { owner, mandate, sources, registrations }: AuthorizeInput, limited: boolean): boolean {
  if (grant.kind !== 'pa24') return false;
  if (grant.name === 'accepted_item_evidence') {
    if (grant.effect !== 'read') return false;
    if (grant.planItems === undefined) return grant.planItem?.kind === 'planItem' && Array.isArray(grant.targets);
    return grant.planItem === undefined && grant.targets === undefined && Array.isArray(grant.planItems)
      && grant.planItems.length >= 1 && grant.planItems.length <= 3
      && grant.planItems.every(row => row?.ref?.kind === 'planItem' && (row.targets === null || Array.isArray(row.targets)));
  }
  const scope = workActionTarget(grant.name);
  if (!scope) return grant.effect === 'read' && !grant.targets?.length && itemReadAllowed(grant.name, limited);
  if (grant.effect !== scope.effect) return false;
  const target = grant.targets?.[0];
  if (grant.targets && (grant.targets.length !== 1 || typeof target?.sourceId !== 'string' || !target.sourceId.trim()
    || target.domain !== scope.domain || target.capability !== scope.capability)) return false;
  if (target) {
    // Look up the exact id. A different registration whose display name matches the old id is not the target.
    const source = sources.entries.find(entry => entry.id === target.sourceId && entry.domain === scope.domain);
    const row = registrations?.find(entry => entry.id === target.sourceId);
    if (!row || row.removed || row.revision !== target.registrationRevision || row.scope_hash !== target.scopeHash) return false;
    if (target.identityKey && row.identity_key !== target.identityKey) return false;
    if (!source?.enabled || (!source.ownerId.trim() && !target.identityKey) || !source.resourceId.trim() || sourceScopeFingerprint(source) !== target.scopeHash
      || (scope.effect === 'write' && source.access !== 'readwrite')) return false;
  }
  if (scope.effect === 'read') return true;
  return !!target && !!owner?.messages.some(message => message.id === owner.sourceId
    && writeBasisInItem(message.text, mandate?.ownerEvidence?.ownerIntentRef, grant.basis));
}

/** Whether a work item's business action may run, and on what (#350, spec 2.26: "当前角色 ∩ Skill 声明 ∩ Mandate
 * 授权 ∩ 宿主挂载 ∩ 运行状态" — this is the mandate's share). Decided before any handler runs, from the
 * authorization fixed when the item was accepted and from the request itself.
 *
 * Only an authorization fixed to the item is read here (`access: 'item'`, what `pa24_route` accepts). A grant
 * as the role or the Skill declares it, or an item without an authorization record, is left to the action's own
 * checks, as before. For an item:
 * - an action it was not granted is refused;
 * - a request naming a source outside the grant is refused, and one naming none takes the source the grant fixed;
 * - nothing is sent to anyone else, whatever the role may do: no invitations, no messages, no to-do made
 *   someone else's — results go to the owner, and nowhere else;
 * - a platform write that may run carries the owner's words it rests on, to be kept with the operation. */
export function authorizeWorkAction(input: AuthorizeInput): ActionVerdict {
  const { action, args, mandate } = input;
  // The authorization is read again at every action (#352). One the owner withdrew allows nothing from then on,
  // not a read either; what was already sent for is settled by its own receipt.
  if (input.mandateState === 'revoked') return revokedWork(input);
  // Work the entry accepted has its authorization fixed to the item. One without it is damaged data, not old work,
  // and runs nothing until it is understood.
  if (!mandate && input.decisionId) {
    // Where the request said it was going is still on record: the source it named, where that is one registered.
    // What it was granted cannot be read from a snapshot that is not there, so no grant is shown.
    const scope = workActionTarget(action);
    const named = scope ? requestedTarget(args, scope.domain, input.sources) : { sourceId: null };
    return { allowed: false, code: 'no_mandate', reason: '数据异常：这项交办经分派接纳，却找不到它的授权快照；查清之前不执行任何业务动作。请向主人说明。',
      target: 'error' in named ? null : named.sourceId && scope ? { domain: scope.domain, sourceId: named.sourceId } : null, grant: null, allowedActions: [] };
  }
  if (action === 'accepted_item_evidence' && (mandate?.access !== 'item' || input.mandateState !== 'active'
    || mandate.capabilities.length !== 1 || Object.keys(args).some(key => key !== 'action'))) {
    return { allowed: false, code: 'not_granted', reason: '仅能按本项授权读取固定采纳版本的选中项依据，不能另选目标。',
      target: null, grant: null, allowedActions: [] };
  }
  if (!mandate || mandate.access !== 'item') return { allowed: true, args };
  const limited = mandate.capabilities.some(capability => capability.kind === 'pa24' && capability.effect === 'read' && !!capability.targets?.length);
  const usable = mandate.capabilities.filter(capability => usableGrant(capability, input, limited));
  const granted = usable.map(capability => capability.name).sort();
  const refuse = (code: RefusalCode, reason: string, target: NamedSource | null = null, grant: CapabilityGrant | null = null): ActionVerdict =>
    ({ allowed: false, code, reason, target, grant, allowedActions: granted });
  const scope = workActionTarget(action);
  const grant = mandate.capabilities.find(capability => capability.kind === 'pa24' && capability.name === action) ?? null;
  // What would reach someone other than the owner, whatever else the item was granted.
  const others = action === 'meeting_schedule' ? '向参会人发出邀请'
    : action === 'outreach_send' ? '向他人发信'
    : action === 'task_assign' ? '把待办分派给他人，会通知被分派的人'
    : scope?.effect === 'write' && scope.domain === 'calendar' && Array.isArray(args.attendees) && args.attendees.length > 0 ? '带参会人，会向他们发出邀请'
    : action === 'task_create' && Array.isArray(args.assigneeIds) && args.assigneeIds.some(id => id !== (input.recipient ?? null)) ? '把待办的负责人设为他人，会通知他们'
    : null;
  if (others) return refuse('third_party', `「${action}」${others}：交办只把结果回给主人，不向他人发送；需要时请主人自己办理。`, null, grant);
  if (!grant || !usable.includes(grant)) {
    const options = granted.length ? `本项可用的动作有 ${granted.join('、')}。` : '本项没有可用的业务动作。';
    return refuse('not_granted', `「${action}」不在这一项的授权之内。${options}请向主人说明限制。`, null, grant);
  }
  let fixed = args;
  if (scope && grant.targets?.length) {
    const named = requestedTarget(args, scope.domain, input.sources);
    if ('error' in named) return refuse('target_unknown', named.error, null, grant);
    if (named.sourceId && !grant.targets.some(target => target.sourceId === named.sourceId)) {
      const asked = input.sources.entries.find(entry => entry.domain === scope.domain && entry.id === named.sourceId);
      const allowed = grant.targets.map(target => input.sources.entries.find(entry => entry.domain === scope.domain && entry.id === target.sourceId)?.name ?? target.sourceId);
      return refuse('target_outside', `这次${scope.effect === 'write' ? '写入' : '读取'}指向来源「${asked?.name ?? named.sourceId}」，不在这一项的授权之内（获准：${allowed.join('、')}）；不会改用其他来源。`,
        { domain: scope.domain, sourceId: named.sourceId }, grant);
    }
    if (!named.sourceId && grant.targets.length === 1) fixed = { ...args, sourceId: grant.targets[0]!.sourceId };
  }
  if (scope?.effect === 'write') {
    fixed = { ...fixed, _authorization: { mandateId: mandate.id, decisionId: mandate.decisionId, ownerInput: input.owner, basis: grant.basis ?? null } };
  }
  return { allowed: true, args: fixed };
}

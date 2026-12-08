import { selectSource, type SourceConfiguration, type SourceDomain } from './source-config.js';
import type { CapabilityGrant, WorkMandate } from './repo/work-mandate.js';
import type { WorkOwnerInput } from './work-owner-input.js';
import { workActionTarget } from './task-plan-access.js';

/** Why the business action of a work item was refused. */
export type RefusalCode = 'not_granted' | 'target_outside' | 'target_unknown' | 'third_party';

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
export function authorizeWorkAction(input: {
  action: string; args: Record<string, unknown>;
  /** The item's authorization; null where the item has none. */
  mandate: Pick<WorkMandate, 'id' | 'decisionId' | 'capabilities' | 'access'> | null;
  /** The owner's words the item rests on. */
  owner: WorkOwnerInput | null;
  /** The owner as the platform knows her — the only one a to-do may be made the responsibility of. Null where
   * that is not known: then no one may be named. */
  recipient?: string | null;
  sources: SourceConfiguration;
}): ActionVerdict {
  const { action, args, mandate } = input;
  if (!mandate || mandate.access !== 'item') return { allowed: true, args };
  const granted = mandate.capabilities.filter(capability => capability.kind === 'pa24').map(capability => capability.name).sort();
  const refuse = (code: RefusalCode, reason: string, target: NamedSource | null = null, grant: CapabilityGrant | null = null): ActionVerdict =>
    ({ allowed: false, code, reason, target, grant, allowedActions: granted });
  const scope = workActionTarget(action);
  const grant = mandate.capabilities.find(capability => capability.kind === 'pa24' && capability.name === action) ?? null;
  if (!grant) return refuse('not_granted', `「${action}」不在这一项的授权之内：接纳时按主人的原话只授予了 ${granted.join('、')}。授权之外的事请向主人说明，由她重新交办。`);
  // What would reach someone other than the owner, whatever else the item was granted.
  const others = action === 'meeting_schedule' ? '向参会人发出邀请'
    : action === 'outreach_send' ? '向他人发信'
    : action === 'task_assign' ? '把待办分派给他人，会通知被分派的人'
    : scope?.effect === 'write' && scope.domain === 'calendar' && Array.isArray(args.attendees) && args.attendees.length > 0 ? '带参会人，会向他们发出邀请'
    : action === 'task_create' && Array.isArray(args.assigneeIds) && args.assigneeIds.some(id => id !== (input.recipient ?? null)) ? '把待办的负责人设为他人，会通知他们'
    : null;
  if (others) return refuse('third_party', `「${action}」${others}：交办只把结果回给主人，不向他人发送；需要时请主人自己办理。`, null, grant);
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

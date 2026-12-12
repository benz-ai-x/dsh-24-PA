import type { SourceRegistry, SourceCapability } from './source-registry.js';
import type { SourceDomain } from './source-config.js';
import type { TaskPlanAuthorization, TaskPlanConfiguration } from './task-plan.js';
import { skillHash } from './skill-package.js';
import { IncompleteReadScope, type BusinessReadScope } from './business-read-scope.js';

const writes: Record<string, { domain: SourceDomain; capability: SourceCapability }> = {
  calendar_create: { domain: 'calendar', capability: 'create' }, calendar_update: { domain: 'calendar', capability: 'update' },
  calendar_cancel: { domain: 'calendar', capability: 'cancel' }, calendar_reminders: { domain: 'calendar', capability: 'reminders' },
  task_create: { domain: 'todo', capability: 'create' }, task_update: { domain: 'todo', capability: 'update' },
  task_complete: { domain: 'todo', capability: 'update' }, task_cancel: { domain: 'todo', capability: 'cancel' },
};
// Todo containers prove the readable identity/scope, not permission to mutate
// every contained object. The exact operation remains in the authorization;
// SourceTodoWrites checks each original object and its requested effect.
const scopeCapability = (domain: SourceDomain, capability: SourceCapability): SourceCapability =>
  domain === 'todo' && ['update', 'cancel'].includes(capability) ? 'read' : capability;
const reads = new Set(['calendar_sources', 'calendar_query', 'calendar_busy', 'task_get', 'task_list', 'memo_find']);
/** Role-wide declarations keep their original effects for pa24_delegate and existing snapshots. */
export const readOnlyWorkActions: ReadonlySet<string> = new Set([...reads, 'accepted_item_evidence']);

// A routed item can also read these records. A summary drawn from several sources cannot honour a
// selection of just one. Neither list extends the actions a scheduled plan may execute.
const recordReads = new Set(['waiting_list', 'reminder_status', 'notes_search']);
const summaryReads = new Set(['project_progress', 'task_repeat_list', 'reminder_list', 'digest_list',
  'planning_context', 'plan_today', 'plan_preview', 'overview_today']);
export function itemReadAllowed(action: string, limited: boolean): boolean {
  return reads.has(action) || recordReads.has(action) || (!limited && summaryReads.has(action));
}
/** The fixed business target a `pa24` action works on: a platform write by its domain and what it does there,
 * a read by its domain. A null target does not establish that an action is read-only. */
export function workActionTarget(action: string): { domain: SourceDomain; effect: 'read' | 'write'; capability: SourceCapability } | null {
  const write = Object.hasOwn(writes, action) ? writes[action] : undefined;
  if (write) return { ...write, effect: 'write' };
  // The registry's own listing reads no source.
  if (action === 'calendar_sources' || !reads.has(action)) return null;
  const domain: SourceDomain | null = action.startsWith('calendar_') ? 'calendar' : action.startsWith('task_') ? 'todo' : null;
  return domain ? { domain, effect: 'read', capability: 'read' } : null;
}
// Planning drafts are workspace-local business records. They cannot adopt a
// proposal, confirm goals, write memory, or modify an external object.
const planningDrafts = new Set(['planning_context', 'daily_plan_save', 'daily_review_save']);
const canonical = (value: any): any => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
export const taskPlanFingerprint = (value: unknown): string => skillHash(JSON.stringify(canonical(value)));
export function planAuthorizationScope(authorization: TaskPlanAuthorization) {
  return { ...authorization, checkedAt: undefined, targets: authorization.targets.map(row => ({ ...row, target: { ...row.target, checkedAt: undefined } })) };
}

/** A selected scope remains fixed when workspace defaults move. Every action
 * still checks current registration and the adapter's real identity/rights. */
export class TaskPlanAccess {
  constructor(private readonly deps: {
    sources: SourceRegistry;
    owner(channel: 'feishu' | 'wecom' | 'weixin'): Promise<NonNullable<TaskPlanAuthorization['delivery']>>;
    checkAction?(action: string): void;
  }) {}
  async authorize(config: TaskPlanConfiguration, skill: TaskPlanAuthorization['skill'], previous: TaskPlanAuthorization | null): Promise<TaskPlanAuthorization> {
    for (const action of skill.contract?.actions ?? []) this.checkAction(action);
    if (previous) {
      const old = previous.skill;
      if (old.id !== skill.id || skill.contract?.mode !== old.contract?.mode
        || skill.tools.some(tool => !old.tools.includes(tool))
        || (skill.contract?.actions ?? []).some(action => !old.contract?.actions?.includes(action))
        || skill.resources.some(resource => !old.resources.includes(resource))) throw new Error('Skill 新版本增加了工具、业务动作或资源范围，请显式重新配置并确认。');
      if (config.delivery.channel !== (previous.delivery?.channel ?? 'none')) throw new Error('投递方式已改变，请显式重新配置授权。');
      if (taskPlanFingerprint(config.selectors) !== taskPlanFingerprint(previous.selectors ?? {})) throw new Error('业务目标选择已改变，请显式重新配置授权。');
      await this.verifyForRun(previous);
      return { ...previous, skill, checkedAt: new Date().toISOString() };
    }
    const targets: TaskPlanAuthorization['targets'] = [];
    for (const action of skill.contract?.actions ?? []) {
      const write = writes[action]; if (!write || targets.some(row => row.target.domain === write.domain && row.capability === write.capability)) continue;
      const target = await this.deps.sources.bind(write.domain, config.selectors[write.domain], scopeCapability(write.domain, write.capability), true);
      const sameDomain = targets.find(row => row.target.domain === write.domain)?.target;
      if (sameDomain && (sameDomain.identityKey !== target.identityKey || sameDomain.resource.id !== target.resource.id || sameDomain.registrationRevision !== target.registrationRevision)) throw new Error('目标核验过程中身份或资源改变，请重新预览。');
      targets.push({ target, capability: write.capability });
    }
    return { checkedAt: new Date().toISOString(), selectors: structuredClone(config.selectors), skill, targets,
      delivery: config.delivery.channel === 'none' ? null : await this.deps.owner(config.delivery.channel) };
  }
  /** The Feishu owner a row standing in for an undelivered WeChat result may go to (#315); throws when this Host has none. */
  async fallbackTarget(): Promise<string> { return (await this.deps.owner('feishu')).target; }
  async verify(authorization: TaskPlanAuthorization): Promise<void> {
    await this.verifyBusiness(authorization);
    await this.verifyDelivery(authorization.delivery);
  }
  /** What a run asks before it starts: business authority always, and for every channel but WeChat the delivery
   * identity too, as before WeChat became a target. WeChat being offline keeps the authorized target and lets the
   * business run (WX-19). */
  async verifyForRun(authorization: TaskPlanAuthorization): Promise<void> {
    await this.verifyBusiness(authorization);
    if (authorization.delivery?.channel !== 'weixin') await this.verifyDelivery(authorization.delivery);
  }
  async verifyBusiness(authorization: TaskPlanAuthorization): Promise<void> {
    for (const action of authorization.skill.contract?.actions ?? []) this.checkAction(action);
    for (const row of authorization.targets) await this.deps.sources.verify(row.target, scopeCapability(row.target.domain, row.capability), true);
  }
  async verifyReadScope(scope: BusinessReadScope | null | undefined): Promise<void> {
    if (scope?.version !== 1 || scope.complete !== true || !Array.isArray(scope.targets)) throw new IncompleteReadScope();
    for (const target of scope.targets) await this.deps.sources.verify(target, 'read', false);
  }
  async verifyDelivery(delivery: TaskPlanAuthorization['delivery']): Promise<void> {
    if (delivery) {
      const current = await this.deps.owner(delivery.channel);
      if (taskPlanFingerprint(current) !== taskPlanFingerprint(delivery)) throw new Error('原投递身份、主人或接入已改变；请核对原目标，不能改投新默认。');
    }
  }
  async action(authorization: TaskPlanAuthorization, action: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.checkAction(action);
    if (!authorization.skill.contract?.actions?.includes(action)) throw new Error('此操作不在本计划授权范围内。');
    const write = writes[action];
    if (!write) {
      if (!reads.has(action) && !planningDrafts.has(action)) throw new Error('此后台动作尚未获准。');
      return args;
    }
    const binding = authorization.targets.find(row => row.target.domain === write.domain && row.capability === write.capability);
    if (!binding) throw new Error('本计划缺少已确认的业务目标。');
    await this.deps.sources.verify(binding.target, scopeCapability(binding.target.domain, binding.capability), true);
    const selected = authorization.selectors?.[write.domain] ?? {};
    const basis = binding.target.selectedBy === 'explicit' ? { sourceId: selected.sourceId }
      : binding.target.selectedBy === 'mapping' ? { company: selected.company, project: selected.project } : {};
    this.deps.sources.assertSelection(binding.target, args, basis);
    const { sourceId: _source, company: _company, project: _project, channel: _channel, calendarId: _calendar, _sourceTarget: _target, ...values } = args;
    if ((args.channel && args.channel !== binding.target.platform)
      || (args.calendarId && args.calendarId !== binding.target.resource.id)) throw new Error('本次动作要求的目标超出计划固定授权，请先明确重配计划。');
    return { ...values, sourceId: binding.target.sourceId, channel: binding.target.platform, _sourceTarget: binding.target };
  }
  private checkAction(action: string): void {
    if (!writes[action] && !reads.has(action) && !planningDrafts.has(action)) throw new Error(`后台动作 ${action} 尚无可核验的固定授权目标；请改为已支持的业务动作后启用。`);
    this.deps.checkAction?.(action);
  }
}

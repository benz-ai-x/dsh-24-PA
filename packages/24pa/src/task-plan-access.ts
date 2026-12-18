import type { SourceRegistry, SourceCapability, SourceTarget } from './source-registry.js';
import type { SourceDomain, SourceRegistration } from './source-config.js';
import type { PlanDecision, PlanOccurrenceSnapshot, TaskPlanAuthorization, TaskPlanConfiguration } from './task-plan.js';
import { jsonFingerprint } from './util.js';
import { IncompleteReadScope, sameBusinessSource, type BusinessReadScope } from './business-read-scope.js';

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
export { jsonFingerprint as taskPlanFingerprint };

export const planTriggerId = (planId: string, generation: string, occurrence: string) =>
  `trigger-${jsonFingerprint([planId, generation, occurrence])}`;

export const manualPlanTriggerId = (planId: string, requestId: string) =>
  planTriggerId(planId, `manual:${requestId}`, requestId);

// The mutable state (started, cancelled before launch, etc.) is deliberately
// outside this identity. The original input, choice and destination stay bound.
export const planDecisionId = (id: string, snapshot: PlanOccurrenceSnapshot, decision: Omit<PlanDecision, 'id'>) =>
  `plan-decision-${jsonFingerprint([id, { ...snapshot, decision: undefined }, { ...decision, id: undefined }])}`;
export function planAuthorizationScope(authorization: TaskPlanAuthorization) {
  return { ...authorization, checkedAt: undefined,
    readTargets: authorization.readTargets?.map(target => ({ ...target, checkedAt: undefined })),
    targets: authorization.targets.map(row => ({ ...row, target: { ...row.target, checkedAt: undefined } })) };
}
export const planAuthorizationFingerprint = (authorization: TaskPlanAuthorization): string =>
  jsonFingerprint(planAuthorizationScope(authorization));

function readDomains(skill: TaskPlanAuthorization['skill']): Set<SourceDomain> {
  const actions = skill.contract?.actions ?? [];
  // Digest templates and planning drafts both assemble calendar and task facts.
  if (!skill.contract || actions.some(action => planningDrafts.has(action))) return new Set(['calendar', 'todo']);
  const domains = new Set<SourceDomain>();
  for (const action of actions) {
    const target = workActionTarget(action);
    if (target?.effect === 'read') domains.add(target.domain);
  }
  return domains;
}

// The live dispatcher and the receipt checker must reject conflicting
// selectors before replacing them with the authorized source.
function bindPlanWrite(authorization: TaskPlanAuthorization, target: SourceTarget, args: Record<string, unknown>,
  registry: SourceRegistry, receipt?: { sourceName: unknown }) {
  const selected = authorization.selectors?.[target.domain] ?? {};
  const basis = target.selectedBy === 'explicit' ? { sourceId: selected.sourceId }
    : target.selectedBy === 'mapping' ? { company: selected.company, project: selected.project } : {};
  registry.assertSelection(target, args, basis, receipt);
  const { sourceId: _source, company: _company, project: _project, channel: _channel, calendarId: _calendar, _sourceTarget: _target, ...values } = args;
  if ((args.channel && args.channel !== target.platform)
    || (args.calendarId && args.calendarId !== target.resource.id)) throw new Error('本次动作要求的目标超出计划固定授权，请先明确重配计划。');
  return { ...values, sourceId: target.sourceId, channel: target.platform, _sourceTarget: target };
}

/** Reconstruct the original tool request locally. Do not probe a platform
 * or substitute the current default when the stored selectors disagree. */
export function fixedPlanRequest(authorization: TaskPlanAuthorization, action: string, args: Record<string, unknown>,
  registry: SourceRegistry, sourceName: unknown): Record<string, unknown> | null {
  const write = Object.hasOwn(writes, action) && writes[action];
  if (!write || args.action !== action || !authorization.skill.contract?.actions?.includes(action)) return null;
  const binding = authorization.targets.find(row => row.target.domain === write.domain && row.capability === write.capability);
  if (!binding) return null;
  try { return bindPlanWrite(authorization, binding.target, args, registry, { sourceName }); }
  catch { return null; }
}

/** A selected scope remains fixed when workspace defaults move. Every action
 * still checks current registration and the adapter's real identity/rights. */
export class TaskPlanAccess {
  constructor(private readonly deps: {
    sources: SourceRegistry;
    readSources?(): SourceRegistration[] | undefined;
    canReadDomain?(skillId: string, domain: SourceDomain): boolean;
    owner(channel: 'feishu' | 'wecom' | 'weixin'): Promise<NonNullable<TaskPlanAuthorization['delivery']>>;
    checkAction?(action: string): void;
  }) {}
  async authorize(config: TaskPlanConfiguration, skill: TaskPlanAuthorization['skill'], previous: TaskPlanAuthorization | null): Promise<TaskPlanAuthorization> {
    for (const action of skill.contract?.actions ?? []) this.checkAction(action);
    if (previous) {
      const old = previous.skill;
      if (old.id !== skill.id || old.name !== skill.name || skill.contract?.mode !== old.contract?.mode
        || skill.tools.some(tool => !old.tools.includes(tool))
        || (skill.contract?.actions ?? []).some(action => !old.contract?.actions?.includes(action))
        || skill.resources.some(resource => !old.resources.includes(resource))) throw new Error('Skill 新版本增加了工具、业务动作或资源范围，请显式重新配置并确认。');
      if (config.delivery.channel !== (previous.delivery?.channel ?? 'none')) throw new Error('投递方式已改变，请显式重新配置授权。');
      if (jsonFingerprint(config.selectors) !== jsonFingerprint(previous.selectors ?? {})) throw new Error('业务目标选择已改变，请显式重新配置授权。');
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
    const registrations = this.deps.readSources?.(), domains = readDomains(skill);
    const readTargets: SourceTarget[] = [];
    for (const source of registrations ?? []) {
      if (!source.enabled || !source.resourceId || !domains.has(source.domain)
        || this.deps.canReadDomain?.(skill.id, source.domain) === false) continue;
      const target = await this.deps.sources.bind(source.domain, { sourceId: source.id }, 'read');
      readTargets.push(target);
    }
    return { checkedAt: new Date().toISOString(), selectors: structuredClone(config.selectors), skill, targets,
      ...(registrations && domains.size ? { readTargets } : {}),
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
  async verifyForRun(authorization: TaskPlanAuthorization, prior?: BusinessReadScope | null): Promise<void> {
    if (prior) this.checkReadDomains(authorization, prior.targets);
    await this.verifyBusiness(authorization);
    // An explicit continuation can bring in evidence from a different
    // configuration. Those earlier reads must still be permitted today.
    for (const target of prior?.targets ?? []) {
      const alreadyChecked = authorization.readTargets?.some(row => sameBusinessSource(row, target));
      if (!alreadyChecked) {
        this.checkConnection(target);
        await this.deps.sources.verify(target, 'read');
      }
    }
    // Past observations prove what was read, not what may be read next.
    // Only a fresh confirmation can bind a legacy task to today's sources.
    if (this.deps.readSources?.() && !Array.isArray(authorization.readTargets) && readDomains(authorization.skill).size)
      throw new Error('原计划缺少已确认的读取范围，请核对来源并重新配置授权。');
    if (authorization.delivery?.channel !== 'weixin') await this.verifyDelivery(authorization.delivery);
  }
  readLimit(authorization: TaskPlanAuthorization): SourceTarget[] | undefined {
    if (!this.deps.readSources?.()) return undefined;
    this.checkReadDomains(authorization);
    // A mutation can read back its own fixed target. Missing read evidence
    // must never turn into an unrestricted scan, even after preflight.
    return [...(authorization.readTargets ?? []), ...authorization.targets.map(row => row.target)];
  }
  private checkConnection(target: SourceTarget) {
    if (this.deps.readSources?.() && !this.deps.sources.isOriginalConnection(target)) throw new Error('原来源的接入配置已改变，请核对原身份后重配计划。');
  }
  // The digest and calendar workers share the planning actions. Neither
  // can stand in for a revoked role on an already confirmed source.
  private checkReadDomains(authorization: TaskPlanAuthorization, targets = authorization.readTargets) {
    for (const domain of new Set(targets?.map(target => target.domain))) {
      if (this.deps.canReadDomain?.(authorization.skill.id, domain) === false) {
        const name = domain === 'calendar' ? '日程' : '待办';
        throw new Error(`工作晨报依赖的${name}能力已关闭，请在「参数设置」的「能力与维护」中恢复后核对原计划。`);
      }
    }
  }
  async verifyBusiness(authorization: TaskPlanAuthorization): Promise<void> {
    this.checkReadDomains(authorization);
    for (const action of authorization.skill.contract?.actions ?? []) this.checkAction(action);
    for (const row of authorization.targets) {
      this.checkConnection(row.target);
      await this.deps.sources.verify(row.target, scopeCapability(row.target.domain, row.capability), true);
    }
    for (const target of authorization.readTargets ?? []) {
      this.checkConnection(target);
      await this.deps.sources.verify(target, 'read');
    }
  }
  async verifyReadScope(scope: BusinessReadScope | null | undefined): Promise<void> {
    if (scope?.version !== 1 || scope.complete !== true || !Array.isArray(scope.targets)) throw new IncompleteReadScope();
    for (const target of scope.targets) {
      this.checkConnection(target);
      await this.deps.sources.verify(target, 'read', false);
    }
  }
  async verifyDelivery(delivery: TaskPlanAuthorization['delivery']): Promise<void> {
    if (delivery) {
      const current = await this.deps.owner(delivery.channel);
      if (jsonFingerprint(current) !== jsonFingerprint(delivery)) throw new Error('原投递身份、主人或接入已改变；请核对原目标，不能改投新默认。');
    }
  }
  async action(authorization: TaskPlanAuthorization, action: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.checkReadDomains(authorization);
    this.checkAction(action);
    if (!authorization.skill.contract?.actions?.includes(action)) throw new Error('此操作不在本计划授权范围内。');
    const write = writes[action];
    if (!write) {
      if (!reads.has(action) && !planningDrafts.has(action)) throw new Error('此后台动作尚未获准。');
      return args;
    }
    const binding = authorization.targets.find(row => row.target.domain === write.domain && row.capability === write.capability);
    if (!binding) throw new Error('本计划缺少已确认的业务目标。');
    this.checkConnection(binding.target);
    await this.deps.sources.verify(binding.target, scopeCapability(binding.target.domain, binding.capability), true);
    return bindPlanWrite(authorization, binding.target, args, this.deps.sources);
  }
  private checkAction(action: string): void {
    if (!Object.hasOwn(writes, action) && !reads.has(action) && !planningDrafts.has(action)) throw new Error(`后台动作 ${action} 尚无可核验的固定授权目标；请改为已支持的业务动作后启用。`);
    this.deps.checkAction?.(action);
  }
}

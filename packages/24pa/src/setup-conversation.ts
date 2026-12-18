import { randomUUID } from 'node:crypto';
import { wecomRenewalGuide } from './wecom.js';
import type { DshAgent } from './host.js';
import type { ApplicationAccess } from './application-access.js';
import type { PaConfig } from './config.js';
import type { KeyedQueue } from './keyed-queue.js';
import type { Repos } from './repo.js';
import type { TaskPlanService } from './task-plan-service.js';
import type { WorkspacePreferences } from './workspace-config.js';
import type { WorkspaceExecution } from './workspace-execution.js';
import type { WorkOwnerInput } from './work-owner-input.js';
import type { SourceIdentity, SourceRegistry } from './source-registry.js';
import { effectiveSources, sourceConfigurationFingerprint } from './source-config.js';
import { jsonFingerprint } from './util.js';
import { listMorningPlans } from './task-plan.js';

type Platform = 'feishu' | 'wecom';
type Request =
  | { goal: 'wecom'; service: 'identity' | 'calendar' | 'todo' | 'notify'; makeDefault: boolean; access: 'read' | 'readwrite' }
  | { goal: 'morning'; time: string; timeZone?: string; channel?: Platform };
interface Context {
  binding: string; sourceHash: string; configVersion: string; authority: string;
  config: PaConfig; repos: Repos<'health' | 'digests'>;
}
interface Intent {
  id: string; binding: string; sessionId: string; authority: string; expires: number; request: Request;
  turn: number; messages: string[]; ready?: string; submitted?: boolean; fromDemo?: boolean;
  confirmation?: { patch: Record<string, unknown>; version: string; sourceHash: string; sourcesHash: string; fingerprint: string };
}
export interface GuidedMorning {
  time: string; timeZone: string; channel: Platform; recipient: SourceIdentity; firstAt: string;
  sources: { id: string; name: string; platform: Platform; domain: string; identity: SourceIdentity; resource: { kind: string; id: string } }[];
}
interface Preparation {
  view: Record<string, unknown>; patch?: Record<string, unknown>; morning?: GuidedMorning;
}
interface Dependencies {
  context(): Context;
  owner(agent: DshAgent): Promise<WorkOwnerInput | null>;
  isLocalOwner(agent: DshAgent): boolean;
  identity(channel: Platform): Promise<SourceIdentity>;
  gate: KeyedQueue['run'];
  workspace: Pick<WorkspaceExecution, 'read'>;
  preferences: Pick<WorkspacePreferences, 'update' | 'impact' | 'legacyNotificationPlans'>;
  applications: Pick<ApplicationAccess, 'verify'>;
  sources: Pick<SourceRegistry, 'check'>;
  plans: Pick<TaskPlanService, 'draft'>;
}

function parseRequest(input: Record<string, unknown>): Request {
  if (input.goal === 'morning') {
    const time = String(input.time ?? '').replace(/^(\d{2}:\d{2})$/, '$1:00');
    if (!/^([01]\d|2[0-3]):[0-5]\d:00$/.test(time)) throw new Error('请先明确每日晨报时间（如 08:00）。');
    if (input.channel !== undefined && input.channel !== 'wecom' && input.channel !== 'feishu') throw new Error('请选择飞书或企业微信本人接收。');
    return { goal: 'morning', time, ...(input.channel ? { channel: input.channel } : {}),
      ...(input.timeZone ? { timeZone: String(input.timeZone) } : {}) };
  }
  if (input.goal !== 'wecom') throw new Error('请选择接入企业微信或设置晨报。');
  const service = input.service ?? 'identity';
  if (service !== 'identity' && service !== 'calendar' && service !== 'todo' && service !== 'notify') throw new Error('请选择一项企微服务。');
  return { goal: 'wecom', service, makeDefault: input.makeDefault === true, access: input.access === 'readwrite' ? 'readwrite' : 'read' };
}
const invalid = '设置预览已失效，或工作区、身份、来源、权限或首次时间已变化。请回本地会话重新预览。';
class SetupChanged extends Error { constructor() { super(invalid); } }
const demo = '当前是体验模式。请本人先在设置中完成正式接入，回到本会话继续原请求。';
const resume = '完成后回到本会话，用 setup_resume 和原 setupIntentId 复核。';
const confirmation = (id: string) => ({ confirmationText: `确认设置 ${id.slice(0, 8)}`, confirmationTextEn: `Confirm setup ${id.slice(0, 8)}` });
function blocked(nextStep: string, details: Record<string, unknown> = {}): Preparation {
  return { view: { state: 'blocked', ...details, nextStep: nextStep + resume } };
}

/** A short-lived local conversation cursor. Configuration, source evidence and
 * plan receipts stay with their existing owners, including after a restart. */
export class SetupConversation {
  private readonly pending = new Map<string, Intent>();
  constructor(private readonly deps: Dependencies) {}

  private find(id: unknown, sessionId: string, resume = false) {
    const intent = this.pending.get(String(id)), current = this.deps.context();
    if (!intent || intent.expires <= Date.now() || intent.sessionId !== sessionId || intent.binding !== current.binding
      || intent.authority !== current.authority && !(resume && intent.fromDemo)) throw new SetupChanged();
    return intent;
  }
  private async owner(agent: DshAgent) {
    if (!this.deps.isLocalOwner(agent)) throw new Error('设置仅向本地24私助会话开放。');
    const owner = await this.deps.owner(agent);
    if (owner?.kind !== 'session' || owner.sourceId !== agent.id || owner.turn === undefined || owner.authority !== this.deps.context().authority) {
      throw new Error('需要当前本地会话已采用的主人输入，后台不能设置。');
    }
    return owner;
  }
  run(input: Record<string, unknown>, agent: DshAgent) {
    return this.deps.gate('setup:' + agent.id, () => this.apply(input, agent));
  }

  private async apply(input: Record<string, unknown>, agent: DshAgent) {
    if (input.action === 'setup_confirm') return this.confirm(input.setupIntentId, agent);
    return this.deps.workspace.read(async () => {
      const owner = await this.owner(agent);
      if (input.action === 'setup_preview') return this.preview(parseRequest(input), owner);
      if (input.action !== 'setup_resume') throw new Error('请选择预览、继续或确认设置。');
      const previous = this.find(input.setupIntentId, agent.id, true);
      const next = await this.preview(previous.request, owner);
      this.pending.delete(previous.id);
      return next;
    });
  }
  private async preview(request: Request, owner: WorkOwnerInput) {
    const { binding, authority, configVersion, sourceHash } = this.deps.context();
    const prepared = await this.prepare(request);
    const id = randomUUID(), now = Date.now();
    for (const [key, intent] of this.pending) if (intent.expires <= now || intent.binding !== binding) this.pending.delete(key);
    if (this.pending.size >= 128) throw new Error('待处理的设置过多，请稍后重新预览。');
    const intent: Intent = { id, request, binding, authority, sessionId: owner.sourceId, expires: now + 15 * 60000,
      turn: owner.turn!, messages: owner.messages.map(message => message.id) };
    const details = { goal: request.goal, setupIntentId: id, expiresAt: new Date(intent.expires).toISOString(), ...prepared.view };
    if (prepared.patch) {
      const impact = await this.deps.preferences.impact(prepared.patch, [], binding);
      if (impact.pendingSavedChanges) throw new Error('工作区有尚未生效的配置，请先核对后再预览。');
      intent.confirmation = { patch: prepared.patch, version: impact.version, sourceHash,
        sourcesHash: sourceConfigurationFingerprint(effectiveSources(this.deps.context().config)),
        fingerprint: jsonFingerprint([configVersion, prepared.patch, prepared.view]) };
      this.pending.set(id, intent);
      return { ...details, state: 'confirmation', ...confirmation(id), changes: impact.kinds,
        nextStep: '先展示身份、具体改动和影响，等本人另发完整确认文字，再用 setup_confirm 和此 setupIntentId。设置确认不会创建计划或发送消息。' };
    }
    if (prepared.view.state === 'blocked' && this.deps.context().config.mode === 'demo') intent.fromDemo = true;
    if (prepared.morning) intent.ready = jsonFingerprint([configVersion, prepared.morning]);
    this.pending.set(id, intent);
    return details;
  }
  private async confirm(id: unknown, agent: DshAgent) {
    const check = await this.deps.workspace.read(async () => {
      const owner = await this.owner(agent), intent = this.find(id, agent.id);
      if (intent.submitted) return null;
      if (!intent.confirmation || owner.turn! <= intent.turn || !owner.messages.some(message => !intent.messages.includes(message.id)
        && Object.values(confirmation(intent.id)).includes(message.text))) throw new Error('需要本人在预览后另发完整设置确认文字。');
      intent.submitted = true;
      return { intent, submission: intent.confirmation, turn: owner.turn };
    });
    if (!check) return { state: 'submitted', nextStep: '该确认已提交，请先核对当前配置和定时任务，勿重复写入。' };
    const { intent, submission, turn } = check;
    // A transition cannot run inside a workspace execution. Verify the live
    // target and owner inside the same exclusive transition as the editor.
    try {
      await this.deps.preferences.update(submission.patch, { binding: intent.binding, sourcesHash: submission.sourcesHash,
        sourceHash: submission.sourceHash, impactVersion: submission.version, verifyTarget: async () => {
          const { patch, view } = await this.prepare(intent.request);
          const owner = await this.owner(agent);
          if (intent.expires <= Date.now() || owner.turn !== turn || intent.authority !== owner.authority ||
            !owner.messages.some(message => Object.values(confirmation(intent.id)).includes(message.text)) || !patch ||
            submission.fingerprint !== jsonFingerprint([this.deps.context().configVersion, patch, view])) throw new SetupChanged();
      } });
    } catch (error) {
      if (error instanceof SetupChanged) throw error;
      const saved = (error as { code?: string }).code === 'workspace_config_not_applied';
      return { state: saved ? 'saved_not_applied' : 'unconfirmed',
        nextStep: saved ? '文件已保存，生效情况请在设置中核对。未创建计划，不要重复提交。' : '设置提交未确认，请在设置中核对生效版本后重新预览，勿重复提交。' };
    }
    return this.deps.workspace.read(async () => {
      const owner = await this.owner(agent);
      if (intent.binding !== this.deps.context().binding) throw new SetupChanged();
      return { configurationSaved: true, ...await this.preview(intent.request, owner) };
    });
  }

  async guidedMorning(id: string, sessionId: string): Promise<GuidedMorning> {
    const intent = this.find(id, sessionId);
    if (!intent.ready || intent.request.goal !== 'morning') throw new SetupChanged();
    const { morning } = await this.morning(intent.request);
    if (!morning || jsonFingerprint([this.deps.context().configVersion, morning]) !== intent.ready) throw new SetupChanged();
    return morning;
  }
  private prepare(request: Request): Promise<Preparation> {
    return request.goal === 'wecom' ? this.wecom(request) : this.morning(request);
  }
  private async wecom(request: Extract<Request, { goal: 'wecom' }>): Promise<Preparation> {
    const { binding, configVersion } = this.deps.context(), { service } = request;
    const scope = service === 'notify' ? 'wecom.identity' : `wecom.${service}`;
    const result = await this.deps.applications.verify({ scope, workspaceBinding: binding, configVersion });
    const row = await this.deps.context().repos.health.identity('wecom');
    const domain = service === 'calendar' ? '日程' : '待办';
    if (result.state !== 'verified' || !row || row.changed) {
      const identityVerified = 'identityVerified' in result && result.identityVerified;
      const needsGrant = result.state === 'unauthorized' || result.state === 'expired';
      const next = row?.changed || result.state === 'changed' ? '企微真人或机器人已变更，请先在接入卡核对并确认身份。'
        : result.state === 'connectorUnavailable' ? '请先在宿主插件页安装或修复官方企业微信插件。'
        : result.state === 'unavailable' ? '当前企业未开放此能力，请联系企业管理员。'
        : result.state === 'timeout' ? '只读检查超时，结果未知，请检查网络后重试。'
        : needsGrant && identityVerified ? wecomRenewalGuide(domain)
        : needsGrant ? '请本人在宿主插件页打开官方企业微信插件，扫码连接并核对机器人和授权真人。'
        : identityVerified ? `企微${domain}检查未通过，请核对服务状态后重试。`
        : '企微身份检查未通过，请在宿主插件页核对企业微信连接和授权真人后重试。';
      return blocked(next, { service, reason: row?.changed ? 'changed' : result.state });
    }
    const identity = row.accepted, view = { service, identity };
    if (service === 'identity') return { view: { ...view, state: 'verified', message: '已核对企微真人和机器人，未改变来源和通知。日程、待办授权及推送送达需分别核验。' } };
    const config = this.deps.context().config;
    if (config.mode !== 'feishu') return blocked(demo, view);
    if (service === 'notify') {
      const changed = config.notifyChannel !== 'wecom';
      const legacy = await this.deps.preferences.legacyNotificationPlans();
      if (changed && legacy.length) return blocked('以下旧计划仍随默认渠道投递。切换后可能改发企微且不支持语音。请先逐项核对并固定投递位置，再继续。未改动默认通知。', { ...view, legacy });
      return { view: { ...view, state: changed ? 'confirmation' : 'configured', from: config.notifyChannel, to: 'wecom',
        message: '默认通知发给上述企微真人，已固定投递位置的计划不变。企微只发文字，实际送达待回执。' },
        ...(changed ? { patch: { notifyChannel: 'wecom' } } : {}) };
    }

    const sources = structuredClone(effectiveSources(config));
    const candidates = sources.entries.filter(source => source.platform === 'wecom' && source.domain === service);
    const old = candidates[0];
    if (candidates.length > 1 || old && (!old.enabled || old.resourceKind !== 'authorized_scope' || old.resourceId !== 'authorized'
      || old.ownerId && old.ownerId !== identity.ownerId || request.access === 'readwrite' && old.access !== 'readwrite')) {
      return blocked('已有企微来源，请本人先在来源设置中核对身份、启用状态、权限与默认目标，保留原记录。', view);
    }
    const source = old ?? { id: `wecom-${service}-${jsonFingerprint(identity).slice(0, 12)}`, domain: service, platform: 'wecom',
      name: `企微${domain}`, purpose: 'personal', ownerId: identity.ownerId, resourceKind: 'authorized_scope',
      resourceId: 'authorized', filter: 'all', access: request.access, enabled: true } as const;
    if (old) {
      const evidence = await this.deps.sources.check(old.id);
      if (evidence.state !== 'verified' || evidence.capabilities.read !== 'allowed' || evidence.identity?.ownerId !== identity.ownerId
        || evidence.identity.authority !== identity.authority) return blocked('原来源身份或读取权限未确认，请先在来源设置核对。', view);
    } else sources.entries.push(source);
    const previous = sources.defaults[service], changeDefault = request.makeDefault && previous !== source.id;
    if (changeDefault) sources.defaults[service] = source.id;
    const changed = !old || changeDefault;
    return { view: { ...view, source, state: changed ? 'confirmation' : 'configured', previousDefault: previous, selectedDefault: sources.defaults[service],
      message: `${changed ? '登记' : '已核对'}本人企微${domain}授权范围，${changeDefault ? '切换默认目标' : '保留默认目标'}。原来源、映射和历史保留。只读检查不证明写入权限或推送送达。` },
      ...(changed ? { patch: { sources, ...(changeDefault ? { [service + 'Channel']: 'wecom' } : {}) } } : {}) };
  }

  private async morning(request: Extract<Request, { goal: 'morning' }>): Promise<Preparation> {
    const existing = await listMorningPlans(this.deps.context().repos.digests);
    if (existing.length) return { view: { state: 'existing', plans: existing.map(row => ({ planId: row.id, title: row.title,
      status: row.status, skill: row.skill, timing: row.schedule_spec ?? null })), nextStep: '已有晨报，请到定时任务核对原计划，或请本人指定原编号调整或恢复，未新建。' } };
    const config = this.deps.context().config, time = request.time, channel = request.channel ?? config.preferences?.notify ?? config.notifyChannel;
    if (channel === 'weixin') return blocked('本次偏好是个人微信，请在电脑端晨报页核对微信绑定和接收位置。未创建计划。', { channel, time });
    const draft = await this.deps.plans.draft({ preset: 'morning', timing: { type: 'daily', time },
      timeZone: request.timeZone ?? config.timeZone, workspaceBinding: this.deps.context().binding });
    const firstAt = draft.nextTimes[0], timeZone = draft.configuration.timeZone;
    if (!firstAt) throw new Error('首次时间无法确认，请核对时区和每日时间。');
    const target = { time, timeZone, channel, firstAt };
    if (config.mode !== 'feishu') return blocked(demo, target);
    let recipient: SourceIdentity;
    try { recipient = await this.deps.identity(channel); }
    catch { return blocked(`请本人到宿主${channel === 'wecom' ? '企业微信' : '飞书'}插件页核对登录和接收身份，再到接入卡检查绑定。`, target); }
    const sources: GuidedMorning['sources'] = [];
    const missing = [];
    for (const source of effectiveSources(config).entries.filter(entry => entry.enabled)) {
      const { id, name, platform, domain } = source;
      const { state, capabilities, identity, resource } = await this.deps.sources.check(id);
      if (state !== 'verified' || capabilities.read !== 'allowed' || !identity || !resource) missing.push({ id, name, platform, domain });
      else sources.push({ id, name, platform, domain, identity, resource });
    }
    if (!sources.length || missing.length) return blocked('请本人在来源中核对所列日程和待办来源、开启读取权限。企微服务在工作台 → 智能机器人 → 授权管理中授权。', { ...target, recipient, missing });
    const morning = { ...target, recipient, sources };
    const required = ['reminders', 'skill', ...(config.enabledWorkers.includes('calendar') ? [] : ['digest'])];
    const workers = required.filter(role => !config.enabledWorkers.includes(role));
    const skills = config.extraBusinessSkills.includes('daily-planning') ? [] : ['daily-planning'];
    if (workers.includes('skill') && config.extraBusinessSkills.some(skill => skill !== 'daily-planning')) {
      return blocked('启用任务 Skill 会同时开放其他已登记的业务 Skill，请本人先到设置核对放行范围。', morning);
    }
    if (workers.length || skills.length) return {
      view: { ...morning, enableWorkers: workers, allowBusinessSkills: skills,
        message: '将在工作区启用所列角色和业务 Skill。提醒角色管理计划，任务 Skill 使用模型读取规划、保存工作建议，不自动采纳。计划另行确认。' },
      patch: { enabledWorkers: [...config.enabledWorkers, ...workers], extraBusinessSkills: [...config.extraBusinessSkills, ...skills] } };
    return { morning, view: { state: 'ready', ...morning, nextStep: '尚未创建。委派 reminders 以 digest_enable {kind:morning,setupIntentId} 原样引用本次编号，展示预览，等待本人确认计划。' } };
  }
}

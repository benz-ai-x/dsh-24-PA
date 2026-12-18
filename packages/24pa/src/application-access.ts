import { ApplicationSamples, sampleHistory } from './application-sample.js';
import { appEvidence, appTools, checkWecomService } from './application-links.js';
import { desktopRead } from './desktop-journal.js';
import { goalStep, saveGoalProof } from './desktop-goal-proof.js';
import { messageProof } from './message-proof.js';
import { knownTenant } from './ontology-worker.js';
import { feishuBindingConflict } from './feishu-setup.js';
import { weixinIdentity } from './repo/weixin.js';
import { effectiveSources } from './source-config.js';
import { serviceKind } from './task-plan.js';
import { hash } from './util.js';
import type { PaConfig } from './config.js';
import type { ConnectionHealth } from './connection-health.js';
import type { PaDb } from './db.js';
import type { DshAgent, DshContext } from './host.js';
import type { InstallationStatus } from './installation.js';
import type { KeyedQueue } from './keyed-queue.js';
import type { MaintenanceHealth } from './maintenance-health.js';
import type { QwenAccess } from './qwen-read-evidence.js';
import type { Repos } from './repo.js';
import type { TaskPlanRow } from './repo/task-plan.js';
import type { SecretKey } from './secrets.js';
import type { SourceRegistry } from './source-registry.js';
import type { VendorClis } from './cli-source.js';
import type { WecomChannels } from './wecom-channels.js';
import type { WorkspaceExecution } from './workspace-execution.js';

interface ApplicationContext {
  binding: string | null;
  workspaceId: string | null;
  sessionId: string | null;
  accessSessionId: string | null;
  workspace: { id: string; statePath: string } | null;
  repos: Repos<'notes' | 'digests' | 'inbox' | 'weixin' | 'outbox' | 'health' | 'workspaceState' | 'bindings'> | null;
  config: PaConfig | null;
  storage: PaDb['kind'] | undefined;
  activeTools?: string[];
  fakeTransport: boolean;
  closed: boolean;
}

interface ApplicationAccessDeps {
  host(): DshContext;
  executions: Pick<WorkspaceExecution, 'read' | 'run'>;
  shutdown(): AbortSignal;
  context(): ApplicationContext;
  gate: KeyedQueue['run'];
  ledger(): PaDb;
  assertBinding(binding: unknown): void;
  version(): string;
  secret(key: SecretKey): string;
  isLocalOwner(agent: DshAgent): boolean;
  isRemote(sessionId: string): boolean;
  isWorker(sessionId: string): boolean;
  sources: Pick<SourceRegistry, 'list' | 'check'>;
  wecom: Pick<WecomChannels, 'wecomOwnerUserid' | 'probeService'>;
  connection: Pick<ConnectionHealth, 'snapshot'>;
  health: Pick<MaintenanceHealth, 'access'>;
  installation: Pick<InstallationStatus, 'components'>;
  qwenAccess(): QwenAccess;
  connectors: VendorClis['connectors'];
  changed(): void;
}

export class ApplicationAccess {
  constructor(private readonly deps: ApplicationAccessDeps) {}

  private readonly samples = new ApplicationSamples();

  sample(input: Record<string, unknown>, signal: AbortSignal) {
    return this.deps.executions.read(async () => {
      const { binding, sessionId, workspaceId, repos, config, storage } = this.deps.context();
      if (!binding || input.workspaceBinding !== binding || !sessionId || !workspaceId || !repos || !config
        || storage !== 'sqlite' || input.configVersion !== this.deps.version()) return { state: 'stale' };
      const resolved = await this.deps.host().sessionController.resolveAgent(sessionId);
      if ('error' in resolved) return { state: 'unavailable' };
      const owner = config.ownerOpenId, { workspace } = this.deps.context();
      const sameSession = () => {
        const state = this.deps.context();
        return !state.closed && state.binding === binding && state.sessionId === sessionId && state.workspaceId === workspaceId
          && state.config?.ownerOpenId === owner && this.deps.version() === input.configVersion;
      };
      const current = (agent: DshAgent) => sameSession() && agent.id === sessionId && this.deps.isLocalOwner(agent);
      const control = AbortSignal.any([signal, this.deps.shutdown(), AbortSignal.timeout(45000)]);
      const check = () => this.samples.check(input, { binding, sessionId, current, ctx: this.deps.host(), version: this.deps.version(),
        allowed: this.deps.context().config!.extraLocalTools, active: this.deps.context().activeTools ?? [], health: this.deps.context().repos!.health,
        owner: this.deps.context().config!.ownerOpenId }, resolved.agent, control);
      if (input.cancel === true) return check();
      if (input.restore === true || !current(resolved.agent)) {
        // A draft can predate DSH reclaiming the blank session. Its owner,
        // directory, session and original step must still match before we
        // even offer to restore its preset. This path never reads a file.
        return this.deps.gate('local-session-open', () => this.deps.gate('desktop:' + sessionId, async () => {
          if (!workspace || !sameSession() || current(resolved.agent)) return { state: 'stale' };
          const active = () => sameSession() && resolved.agent.id === sessionId && sessionId !== this.deps.context().accessSessionId
            && !this.deps.isRemote(sessionId) && !this.deps.isWorker(sessionId);
          if (!active()) return { state: 'sessionBlocked' };
          const saved = await this.deps.context().repos!.workspaceState.get(workspace.statePath);
          if (saved?.local_session_id !== sessionId || saved.feishu_session_id === sessionId) return { state: 'sessionBlocked' };
          const state = await desktopRead({ workspaceId, sessionId, owner, db: this.deps.ledger(),
            active: () => { if (!active()) throw new Error('请回到原工作区重新核对。'); } });
          if (input.goalId !== undefined) goalStep(state.items, input.goalId, input.app === 'qwennote' ? 'minutes' : 'docs');
          return this.samples.recover(input, { ctx: this.deps.host(), sessionId, owner, active,
            directory: workspace.statePath, workspaceId: workspace.id, revision: state.revision,
            restored: () => current(resolved.agent) }, resolved.agent, control);
        }));
      }
      if (input.goalId === undefined) return check();
      // Serialize a linked sample with edits to this request (including defer
      // and undo). Unlinked sample checks retain their original behavior.
      return this.deps.gate('desktop:' + sessionId, async () => {
        const scope = { workspaceId, sessionId, db: this.deps.ledger(), owner: this.deps.context().config!.ownerOpenId,
          active: () => { if (!current(resolved.agent)) throw new Error('请回到原工作区重新核对。'); } };
        const kind = input.app === 'qwennote' ? 'minutes' : 'docs';
        const sourceId = goalStep((await desktopRead(scope)).items, input.goalId, kind);
        const receipt = await check();
        scope.active();
        if (input.confirm === true && receipt.checkedAt) {
          await saveGoalProof(this.deps.context().repos!.health, scope, sourceId, kind, this.deps.version(),
            { state: receipt.state, checkedAt: receipt.checkedAt });
        }
        return receipt;
      });
    });
  }

  list(binding: unknown) {
    return this.deps.executions.run(async () => {
      this.deps.assertBinding(binding);
      const { repos, config, binding: current, workspaceId, sessionId, storage, activeTools } = this.deps.context();
      if (!repos || !config) throw new Error('尚未绑定工作区。');
      const health = await this.deps.connection.snapshot();
      const catalog = await this.deps.sources.list();
      const lastRead = await repos.notes.latestReadEvidence(this.deps.qwenAccess());
      const schedules = (await repos.digests.listPlans() as TaskPlanRow[]).flatMap(row => {
        if (row.recycled_at || row.delete_when_idle) return [];
        const kind = serviceKind(row);
        return kind === 'morning' || kind === 'evening'
          ? [{ id: row.id, title: row.title, goal: kind === 'morning' ? 'brief' : 'review', active: row.status === 'active' }] : [];
      });
      const components = await this.deps.installation.components();
      const samples = storage === 'sqlite' && sessionId ? await sampleHistory(repos.health,
        { owner: config.ownerOpenId, sessionId, version: health.configVersion }) : null;
      const evidence = appEvidence(health, catalog);
      const messages = await this.messageReceipts(evidence.proofs['feishu.receive']?.state === 'verified'
        ? health.evidence.find(row => row.scope === 'feishu.receive')?.detail : undefined);
      const access = await this.deps.health.access(config, evidence, components);
      this.deps.assertBinding(binding);
      return { workspaceBinding: current, configVersion: health.configVersion, readAt: health.readAt, access,
        schedules, messages, preferenceKey: workspaceId ? hash(JSON.stringify([workspaceId, config.ownerOpenId])) : null,
        components, samples, connectorPackages: this.deps.connectors(), connectors: { feishu: components.feishu.cli, wecom: components.wecom.cli },
        ...evidence, ...appTools(this.deps.host(), config, activeTools, lastRead?.state === 'unverified' ? null : lastRead) };
    });
  }

  private async messageReceipts(received: unknown) {
    const { config, repos, workspaceId, fakeTransport } = this.deps.context();
    if (!repos || !config) throw new Error('尚未绑定工作区。');
    const app = this.deps.secret('feishuAppId');
    const credentials = !!app && !!this.deps.secret('feishuAppSecret');
    const eventId = (received as { eventId?: unknown })?.eventId;
    const sqlite = config.storage === 'sqlite';
    const row = sqlite && typeof eventId === 'string' && app && config.mode === 'feishu' ? await repos.inbox.get(eventId) : null;
    const original = row && row.payload?.appId === app && knownTenant(row.payload?.tenantKey)
      && !await feishuBindingConflict(repos, config.ownerOpenId, app, row.payload.tenantKey, { requireUniqueTenant: true }) ? row : null;
    const active = sqlite && workspaceId && await repos.weixin.active(workspaceId);
    const wx = active ? await repos.inbox.latestWeixinMessage(active.generation) : null;
    return {
      feishu: { credentials, simulated: fakeTransport,
        reply: messageProof(original, original ? await repos.outbox.messageReplies(original.event_id) : [], config.ownerOpenId) },
      weixin: { bindingGeneration: active ? active.generation : null,
        reply: active ? messageProof(wx, wx ? await repos.outbox.messageReplies(wx.event_id) : [], weixinIdentity(active)) : { state: 'no_activity' } },
    };
  }

  verify(input: Record<string, unknown>) {
    return this.deps.executions.run(() => this.deps.gate('health-check', async () => {
      this.deps.assertBinding(input.workspaceBinding);
      const version = this.deps.version();
      if (input.configVersion !== version) throw new Error('配置已变更，请刷新后重新检查。');
      const scope = String(input.scope ?? '');
      if (scope.startsWith('source:')) {
        const id = scope.slice(7);
        const { config } = this.deps.context();
        if (config?.mode !== 'feishu' || !effectiveSources(config).entries.some(row => row.enabled && row.id === id)) {
          throw new Error('来源未启用，请先检查配置。');
        }
        const evidence = await this.deps.sources.check(id);
        return { workspaceBinding: this.deps.context().binding, configVersion: version, scope, checkedAt: evidence.checkedAt,
          state: evidence.state === 'verified' && evidence.capabilities.read === 'allowed' ? 'verified' : 'fault' };
      }
      const result = await checkWecomService(scope, this.deps.wecom, this.deps.context().repos!.health, version);
      this.deps.changed();
      return { ...result, workspaceBinding: this.deps.context().binding };
    }));
  }
}

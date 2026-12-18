import type { BusinessToolPolicy } from './business-tool-scope.js';
import type { PaConfig } from './config.js';
import type { DshAgent, DshContext } from './host.js';
import { ROLE_TOOLS } from './local-tool-access.js';
import { evidenceTools } from './routed-authority.js';
import { dispatchableExecutors, PILOT_ROUTER_ENTRY_TEXT, ROUTER_ENTRY_SECTION, workspaceRulesSection } from './prompts.js';
import type { Repos, WorkItemRow } from './repo.js';
import { workerRoleTools, type RoleRegistry, type RuntimeRole } from './roles.js';
import type { WeixinAccess } from './weixin-access.js';

export interface ExtraTools {
  requested: string[];
  active: string[];
  filtered: string[];
}
interface PendingMount {
  routing: boolean;
  workspace: { statePath: string };
  config: PaConfig;
  accessSessionId: string;
  localSessionId: string;
  extraToolResolution?: ExtraTools;
}
interface Dependencies {
  host(): Pick<DshContext, 'agentPresets' | 'subagents'>;
  state(): {
    cwd?: string; workspaceId: string | null; accessSessionId: string | null; config: PaConfig | null; instructions: string;
    routing: boolean; pilot: boolean; pending: PendingMount | null;
  };
  remote(): Pick<WeixinAccess, 'remote' | 'assertActive'>;
  roles: RoleRegistry;
  item(sessionId: string): WorkItemRow | undefined;
  mandates(): Repos['workMandates'] | undefined;
  skills(): Parameters<typeof dispatchableExecutors>[0]['skills'];
}

export class ToolAuthority {
  extra: ExtraTools | null = null;

  constructor(private readonly deps: Dependencies) {}

  configFor(agent: DshAgent) {
    const { pending, config } = this.deps.state();
    return pending && agent.session.header.cwd === pending.workspace.statePath &&
      [pending.accessSessionId, pending.localSessionId].includes(agent.id) ? pending.config : config;
  }

  private preset(agent: DshAgent) {
    return this.deps.host().agentPresets?.composedPreset(agent.ctx as DshContext) ?? agent.session.header.agentPreset;
  }

  /** Actual calls use the active workspace. Mounting also sees a workspace while it is being prepared. */
  roleFor(agent: DshAgent | undefined): RuntimeRole {
    const { cwd, workspaceId, accessSessionId } = this.deps.state();
    if (!agent || !cwd || agent.session.header.cwd !== cwd) return null;
    const remote = this.deps.remote().remote(agent.id);
    if (remote) return remote.workspace_id === workspaceId && remote.state === 'active' && remote.enabled ? 'weixin-access' : null;
    if (agent.id === accessSessionId) return 'feishu-access';
    if (this.deps.item(agent.id)) return 'worker';
    const header = agent.session.header;
    return !header.parentSession && header.origin !== 'subagent' && this.preset(agent) === 'pa24' ? 'local-robot' : null;
  }

  roleForToolMount(agent: DshAgent | undefined): RuntimeRole {
    if (agent && this.deps.remote().remote(agent.id)) return 'weixin-access';
    const { pending } = this.deps.state();
    if (agent && pending && agent.session.header.cwd === pending.workspace.statePath) {
      if (agent.id === pending.accessSessionId) return 'feishu-access';
      if (agent.id === pending.localSessionId && !agent.session.header.parentSession && agent.session.header.origin !== 'subagent') return 'local-robot';
    }
    return this.roleFor(agent);
  }

  async assertCall(agent: DshAgent | undefined) {
    const remote = this.deps.remote();
    if (!agent || !remote.remote(agent.id)) return;
    await remote.assertActive(agent.id);
    if (agent.session.header.cwd !== this.deps.state().cwd || agent.session.header.parentSession || this.preset(agent) !== 'pa24')
      throw new Error('微信会话身份或预设已改变。');
  }

  async workerTools(item: WorkItemRow) {
    const current = workerRoleTools(this.deps.roles.get(item.role));
    if (!item.decision_id) return current;
    const execution = (await this.deps.mandates()?.forWork(item.id))?.snapshot.execution;
    const pinned = execution?.kind === 'role' ? execution.tools : evidenceTools;
    return current.filter(tool => pinned.includes(tool));
  }

  businessToolPolicy(agent: DshAgent | undefined): BusinessToolPolicy | null {
    if (!agent) return null;
    const remote = this.deps.remote();
    if (remote.remote(agent.id)) return { allow: [...ROLE_TOOLS['weixin-access']!, ...this.routerEntryTools('weixin-access', agent)],
      active: this.roleFor(agent) === 'weixin-access' };
    const item = this.deps.item(agent.id);
    if (item && item.execution_mode !== 'skill') {
      const role = this.deps.roles.get(item.role);
      return { allow: workerRoleTools(role),
        active: this.roleFor(agent) === 'worker' && role?.available === true && this.deps.state().config?.enabledWorkers.includes(role.id) === true,
        ...(item.decision_id ? { pinnedTools: () => this.workerTools(item) } : {}) };
    }
    const parent = agent.session.header.parentSession;
    const parentId = typeof parent === 'string' ? parent : parent?.id;
    return parentId && remote.remote(parentId) ? { allow: [], active: false } : null;
  }

  providerAvailable(name: string) {
    try { return this.deps.host().subagents?.getProvider?.(name) != null; }
    catch { return false; }
  }

  noteExtraToolResolution(resolution: ExtraTools) {
    const { pending } = this.deps.state();
    if (pending) pending.extraToolResolution = resolution;
    else this.extra = resolution;
  }

  routerEntryTools(role: string | null, agent?: DshAgent) {
    const { routing, pilot, pending } = this.deps.state();
    if (role === 'weixin-access') return pilot ? ['pa24_route'] : [];
    if (role !== 'feishu-access') return [];
    const enabled = pending && agent?.id === pending.accessSessionId && agent.session.header.cwd === pending.workspace.statePath
      ? pending.routing : routing;
    return enabled ? ['pa24_route'] : [];
  }

  routerEntrySection() {
    const { config, routing, pilot } = this.deps.state();
    if (!routing || !config) return '';
    const listed = dispatchableExecutors({ enabledWorkers: config.enabledWorkers, allowedSkills: config.extraBusinessSkills,
      roles: this.deps.roles.list(), skills: this.deps.skills() });
    return (pilot ? PILOT_ROUTER_ENTRY_TEXT : ROUTER_ENTRY_SECTION.text) + listed;
  }

  workspaceRulesSection() { return workspaceRulesSection(this.deps.state().instructions); }
}

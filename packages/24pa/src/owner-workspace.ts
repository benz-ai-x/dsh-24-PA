import type { PaConfig } from './config.js';
import type { PaDb } from './db.js';
import type { DesktopConversation } from './desktop-conversation.js';
import { goalProofs } from './desktop-goal-proof.js';
import { admitDesktopWork, desktopHandoff, type DesktopHandoffServices } from './desktop-handoff.js';
import type { DesktopState } from './desktop-journal.js';
import type { AgentResolution, DshAgent } from './host.js';
import type { KeyedQueue } from './keyed-queue.js';
import { morningVoice, type MorningServices } from './morning-brief.js';
import { morningPreview } from './morning-preview.js';
import { checkLedger } from './ontology-actions.js';
import { desktopDraftPreferences } from './preferences.js';
import { ProjectConversation, reviewProject } from './project-conversation.js';
import { admitProjectMeeting, projectMeeting } from './project-meeting.js';
import { readProjectTasks } from './project-tasks.js';
import type { Repos } from './repo.js';
import type { WorkItemRepo } from './repo/work.js';
import type { HealthIdentity } from './repo/health.js';
import type { RuntimeRole } from './roles.js';
import type { DelegationArgs } from './routing-tools.js';
import type { SourceRegistry } from './source-registry.js';
import { taskPlanFingerprint } from './task-plan-access.js';
import type { WecomChannels } from './wecom-channels.js';
import { WecomIndependentRead, wecomReadContext, wecomReadStatus } from './wecom-independent-read.js';
import type { WorkItemLifecycle } from './work-item-lifecycle.js';
import { captureDesktopMessage, type WorkOwnerInput } from './work-owner-input.js';
import type { WorkspaceExecution } from './workspace-execution.js';

interface OwnerState {
  binding: string | null;
  sessionId: string | null;
  accessSessionId: string | null;
  workspaceId: string | null;
  directory?: string;
  db: PaDb | null;
  repos: Repos | null;
  config: PaConfig | null;
}

type ConnectedOwner = OwnerState & {
  binding: string;
  sessionId: string;
  workspaceId: string;
  db: PaDb;
  repos: Repos;
  config: PaConfig;
};

type ApplicationEvidence = Record<'readAt' | 'proofs' | 'connectors' | 'connectorPackages' | 'components' | 'sources'
  | 'changed' | 'feishuChanged' | 'minutes' | 'docs' | 'samples' | 'messages' | 'schedules' | 'access', unknown>;

interface Dependencies {
  current(): OwnerState;
  assertBinding(value: string | null): void;
  authority(): string;
  sourceVersion(): string;
  connectionVersion(): string;
  executions: Pick<WorkspaceExecution, 'read' | 'run'>;
  gate: KeyedQueue['run'];
  role(agent: DshAgent): RuntimeRole;
  resolve(sessionId: string): Promise<AgentResolution>;
  ownerInput(agent: DshAgent): Promise<WorkOwnerInput | null>;
  prepare(args: DelegationArgs, agent: DshAgent, proof: WorkOwnerInput):
    Promise<{ title: string; instruction: string; ownerInput: WorkOwnerInput | null }>;
  admit: WorkItemLifecycle['admit'];
  registry: SourceRegistry;
  projectMaterial: Pick<Parameters<ProjectConversation['run']>[0], 'canRead' | 'withMaterial'>;
  projectTodos: Parameters<typeof readProjectTasks>[0]['todos'];
  applicationLinks(binding: string): Promise<ApplicationEvidence>;
  sanitize(value: string): string;
  plans: DesktopHandoffServices['taskPlans'];
  morning: Omit<MorningServices, 'config' | 'repos'>;
  wecomPath(): string;
  wecom: Pick<WecomChannels, 'wecomOwnerUserid' | 'wecomRun'>;
  observeWecomIdentity(identity: HealthIdentity): Promise<void>;
}

export interface OwnerWorkAdmission {
  prepare(request: { id: string; worker: string; title: string; instruction: string }, proof: WorkOwnerInput):
    Promise<{ row: Parameters<WorkItemRepo['insert']>[0]; active(): void }>;
  admit: WorkItemLifecycle['admit'];
}

type Input = Record<string, unknown>;

function connected(state: OwnerState): state is ConnectedOwner {
  return !!(state.binding && state.sessionId && state.workspaceId && state.db?.kind === 'sqlite' && state.repos && state.config);
}

const desktopChanged = () => new Error('原工作区、身份或授权已变化，请重新核对后再办理。');
const meetingChanged = () => new Error('请回到原工作区本人会话重新查看安排。');

export class OwnerWorkspace {
  private readonly independentRead = new WecomIndependentRead();
  private readonly projects = new ProjectConversation();

  constructor(private readonly deps: Dependencies, private readonly conversation: DesktopConversation) {}

  private ownerScope(state: ConnectedOwner, supplied: DshAgent | undefined, authority: () => string, changed: () => Error) {
    const { binding, workspaceId, sessionId, directory, db, repos, config } = state;
    const { ownerOpenId: owner, timeZone } = config;
    const captured = authority();
    const check = (actor?: DshAgent) => {
      this.deps.assertBinding(binding);
      const current = this.deps.current();
      if (current.sessionId !== sessionId || current.workspaceId !== workspaceId || current.directory !== directory ||
          current.db !== db || current.repos !== repos || current.config?.ownerOpenId !== owner ||
          current.config?.timeZone !== timeZone || captured !== authority()) throw changed();
      for (const agent of [supplied, actor]) {
        if (!agent) continue;
        const { header } = agent.session;
        if (agent.id !== sessionId || agent.session.id !== sessionId || header.parentSession || header.origin === 'subagent' ||
            header.cwd !== directory || this.deps.role(agent) !== 'local-robot') throw changed();
      }
    };
    check();
    return {
      owner, authority: captured, timeZone, active: () => check(),
      verify: async () => {
        check();
        const result = await this.deps.resolve(sessionId);
        if ('error' in result) throw changed();
        check(result.agent);
        return { agent: result.agent, active: () => check(result.agent) };
      },
    };
  }

  private withSession<T>(input: Input, agent: DshAgent | undefined, lane: 'desktop' | 'project',
    passive: boolean, handle: (state: OwnerState, binding: string | null) => Promise<T>) {
    const entry = this.deps.current();
    const binding = agent ? entry.binding : typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null;
    const lease = passive ? 'read' : 'run';
    return this.deps.executions[lease](() => this.deps.gate(lane + ':' + entry.sessionId, async () => {
      this.deps.assertBinding(binding);
      const state = this.deps.current();
      if (state.sessionId !== entry.sessionId) throw (lane === 'desktop' ? desktopChanged() : meetingChanged());
      return handle(state, binding);
    }));
  }

  private localWork(sessionId: string, verify: ReturnType<OwnerWorkspace['ownerScope']>['verify']): OwnerWorkAdmission {
    return {
      prepare: async ({ id, worker, ...request }, proof) => {
        const resolved = await verify();
        const { title, instruction, ownerInput } = await this.deps.prepare({ ...request, worker }, resolved.agent, proof);
        return { active: resolved.active, row: { id, title, instruction, role: worker, owner_input: ownerInput,
          origin: 'local', parent_session_id: sessionId, child_session_id: id, delivery: 'local:' + sessionId, status: 'queued' } };
      },
      admit: create => this.deps.admit(create),
    };
  }

  private wecomContext(state: ConnectedOwner) {
    return wecomReadContext(state.config, state.repos.health, state.workspaceId, state.sessionId, this.deps.wecomPath());
  }

  wecomStatus() {
    const state = this.deps.current();
    return wecomReadStatus(connected(state) ? this.wecomContext(state) : undefined);
  }

  desktop(input: Input, agent?: DshAgent) {
    const passive = agent ? input.action === 'desktop_list' || input.action === 'desktop_wecom_status'
      : ['read', 'inspect', 'morning_read', 'wecom_status'].includes(String(input.op ?? ''));
    return this.withSession(input, agent, 'desktop', passive, async state => {
      if (!connected(state)) throw new Error('请先在电脑端绑定本地工作区。');
      const { config, binding, sessionId, workspaceId, db, repos } = state;
      const authority = () => taskPlanFingerprint([this.deps.authority(), this.deps.sourceVersion(), this.deps.connectionVersion()]);
      const admission = this.ownerScope(state, agent, authority, desktopChanged);
      const scope = { workspaceId, sessionId, db, ...admission, ...desktopDraftPreferences(config),
        planSessionId: state.accessSessionId ?? undefined };
      const proofsFor = (draft: DesktopState) => goalProofs(repos.health, scope, draft.items, {
        sample: this.deps.connectionVersion(), voice: morningVoice(config.tts, this.deps.morning.voiceCredential()).fingerprint,
      });
      const readWecom = (message?: { id: string; text: string }) => this.independentRead.run({
        ...scope, ...this.wecomContext(state), requirement: input => this.conversation.readRequirement(scope, input),
        ownerIdentity: () => this.deps.wecom.wecomOwnerUserid(true),
        observe: identity => this.deps.observeWecomIdentity(identity),
        run: args => this.deps.wecom.wecomRun(args),
      }, input, message);
      if (agent) {
        const message = captureDesktopMessage(agent.session, await this.deps.ownerInput(agent), sessionId);
        if (String(input.action).startsWith('desktop_wecom_')) return readWecom(message);
        const result = await this.conversation.run(scope, input, message);
        if (input.action !== 'desktop_list' && input.action !== 'desktop_goal' && !('goalPreview' in result)) return result;
        const { readAt, proofs, connectors, connectorPackages, components, sources, changed, feishuChanged, minutes, docs, samples, messages, schedules, access } =
          await this.deps.applicationLinks(binding);
        const goalEvidence = 'state' in result && result.state ? await proofsFor(result.state) : {};
        admission.active();
        return { ...result, goalProofs: goalEvidence, environment: { workspace: 'ready', storage: db.kind, mode: config.mode },
          applications: { readAt, proofs, connectors, connectorPackages, components, sources, access,
            changed, feishuChanged, minutes, docs, samples, messages, schedules } };
      }
      if (String(input.op).startsWith('wecom_')) return readWecom();
      if (String(input.op).startsWith('morning_')) return morningPreview({ ...this.deps.morning, config, repos }, scope, input, binding);
      if (input.op === 'read') {
        const draft = await this.conversation.read(scope);
        const wecomRead = await wecomReadStatus(this.wecomContext(state), true);
        const goalEvidence = await proofsFor(draft);
        admission.active();
        return { ...draft, wecomRead, goalProofs: goalEvidence };
      }
      if (input.op === 'preview' || input.op === 'confirm' || input.op === 'inspect') {
        const { op, id, requestId, expectedRevision, fingerprint, confirm } = input;
        if (typeof id !== 'string' || typeof requestId !== 'string' || requestId.startsWith('chat-') ||
            typeof expectedRevision !== 'number') throw new Error('请刷新后核对要办理的事项。');
        return desktopHandoff({
          config, repos, sanitizeDiagnostic: this.deps.sanitize, sourceRegistry: this.deps.registry, taskPlans: this.deps.plans,
          verify: admission.verify, admit: approval => admitDesktopWork(scope, {
            repos, registry: this.deps.registry, authority: () => this.deps.authority(),
            allowed: role => this.deps.current().config?.enabledWorkers.includes(role) === true,
            work: this.localWork(sessionId, admission.verify),
          }, approval),
        }, scope, { op, id, workspaceBinding: binding, requestId, expectedRevision,
          locale: input.locale === 'en' ? 'en' : 'zh', fingerprint: typeof fingerprint === 'string' ? fingerprint : undefined, confirm: confirm === true });
      }
      return this.conversation.run(scope, input);
    });
  }

  private projectContext(state: ConnectedOwner) {
    const { repos, workspaceId, config } = state;
    const registry = this.deps.registry;
    return { repos, owner: config.ownerOpenId, workspaceId, registry, ...this.deps.projectMaterial,
      tasks: (id: string) => readProjectTasks({ repos, registry, todos: this.deps.projectTodos }, id) };
  }

  project(input: Input, agent: DshAgent) {
    const passive = ['project_find', 'project_read', 'project_material', 'project_history'].includes(String(input.action));
    return this.withSession(input, agent, 'project', passive, async state => {
      if (!connected(state)) throw new Error('请在当前工作区的电脑端24私助本人会话中核对项目。');
      const scope = this.ownerScope(state, agent, this.deps.authority, meetingChanged);
      await checkLedger(state.db, state.workspaceId, scope.owner);
      scope.active();
      return this.projects.run({ ...this.projectContext(state), binding: state.binding, sessionId: state.sessionId,
        authority: scope.authority, ownerInput: () => this.deps.ownerInput(agent),
      }, input);
    });
  }

  meeting(input: Input, agent?: DshAgent) {
    return this.withSession(input, agent, 'project', input.action === 'list' || input.action === 'read', async (state, binding) => {
      if (!connected(state) || !state.config.ownerOpenId) {
        if (!agent && input.action === 'list') return { workspaceBinding: binding, items: [] };
        throw new Error('请先在电脑端连接本人的工作区和日历。');
      }
      const { sessionId, workspaceId, config, db, repos } = state;
      const scope = this.ownerScope(state, agent, this.deps.authority, meetingChanged);
      await checkLedger(db, workspaceId, scope.owner);
      scope.active();
      const result = await projectMeeting({
        ...scope, workspaceId, repos, db, registry: this.deps.registry, sessionId,
        enabled: config.enabledWorkers.includes('calendar'),
        ownerInput: agent ? () => this.deps.ownerInput(agent) : undefined,
        review: id => reviewProject(this.projectContext(state), id),
        admit: (row, proof, commit) => admitProjectMeeting(db, repos.workItems, this.localWork(sessionId, scope.verify), row, proof, commit),
      }, input);
      scope.active();
      return agent ? result : { ...result, workspaceBinding: binding };
    });
  }
}

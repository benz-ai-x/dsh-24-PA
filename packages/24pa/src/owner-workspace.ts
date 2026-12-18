import type { PaConfig } from './config.js';
import type { PaDb } from './db.js';
import type { DesktopConversation } from './desktop-conversation.js';
import { goalProofs } from './desktop-goal-proof.js';
import { desktopHandoff, type DesktopHandoffServices } from './desktop-handoff.js';
import { desktopBind, type DesktopScope, type DesktopState } from './desktop-journal.js';
import { desktopAction, desktopOwnerInput, desktopRole, desktopWorkId, type DesktopApproval } from './desktop-work.js';
import type { AgentResolution, DshAgent } from './host.js';
import type { KeyedQueue } from './keyed-queue.js';
import { morningVoice, type MorningServices } from './morning-brief.js';
import { morningPreview } from './morning-preview.js';
import { checkLedger } from './ontology.js';
import { draftDefaults } from './preferences.js';
import { ProjectConversation, reviewProject } from './project-conversation.js';
import { projectMeeting } from './project-meeting.js';
import { readProjectTasks } from './project-tasks.js';
import { projectMeetingWorkId } from './project-meeting-worker.js';
import type { Repos } from './repo.js';
import type { HealthIdentity } from './repo/health.js';
import type { RuntimeRole } from './roles.js';
import type { DelegationArgs } from './routing-tools.js';
import { effectiveSources } from './source-config.js';
import type { SourceRegistry } from './source-registry.js';
import { taskPlanFingerprint } from './task-plan-access.js';
import { hash } from './util.js';
import type { WecomChannels } from './wecom-channels.js';
import { WecomIndependentRead, wecomReadStatus } from './wecom-independent-read.js';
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

  private wecomContext(state: ConnectedOwner) {
    const { config, sessionId, workspaceId, repos } = state;
    const { timeZone } = config;
    return { health: repos.health, sessionId, timeZone, sources: effectiveSources(config).entries,
      version: hash(JSON.stringify([workspaceId, sessionId, timeZone, this.deps.wecomPath()])) };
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
      const sources = effectiveSources(config);
      const destinations = config.mode === 'feishu' ? sources.entries
        .filter(row => row.enabled && row.access === 'readwrite')
        .map(({ id, name, domain, platform }) => ({ id, name, domain, platform })) : [];
      const scope = { workspaceId, sessionId, db, ...admission, destinations, meetingDurationMinutes: sources.meetingDurationMinutes,
        defaults: draftDefaults(config.preferences, sources), notify: config.preferences?.notify ?? 'none' as const,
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
          verify: admission.verify, admit: approval => this.admitDesktop(state, scope, admission.verify, approval),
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
        admit: async (row, proof, commit) => {
          const resolved = await scope.verify();
          const id = projectMeetingWorkId(row.confirmationId);
          const { title, instruction, ownerInput } = await this.deps.prepare({
            worker: 'calendar', title: '项目讨论日程',
            instruction: '本人已确认这次项目讨论。仅调用一次 pa24_work，参数为 ' + JSON.stringify({ action: row.instruction.action })
              + '。系统已固定日历和参数，不要另选来源、邀请他人或创建其他日程。按真实回执分别报告平台接收和回读结果。'
          }, resolved.agent, proof);
          return this.deps.admit(() => db.withTransaction(async tx => {
            resolved.active();
            await commit(tx);
            return repos.workItems.insert({ id, title, instruction, role: 'calendar', owner_input: ownerInput,
              origin: 'local', parent_session_id: sessionId, child_session_id: id, delivery: 'local:' + sessionId,
              status: 'queued' }, tx);
          }));
        },
      }, input);
      scope.active();
      return agent ? result : { ...result, workspaceBinding: binding };
    });
  }

  private async admitDesktop(state: ConnectedOwner, scope: DesktopScope,
    verify: ReturnType<OwnerWorkspace['ownerScope']>['verify'], approval: DesktopApproval) {
    const resolved = await verify();
    const role = desktopRole(approval), id = desktopWorkId(approval), { repos } = state;
    const proof = desktopOwnerInput(approval, this.deps.authority());
    const { title, instruction } = await this.deps.prepare({
      worker: role, title: role === 'tasks' ? '同步待办' : '同步日程',
      instruction: '仅调用一次 pa24_work，参数为 ' + JSON.stringify({ action: desktopAction(approval) })
        + '。本人已确认唯一对象和来源，不得添加参数、另行委派或邀请他人。根据真实回执报告平台受理与回读结果。',
    }, resolved.agent, proof);
    return this.deps.admit(async () => {
      await desktopBind(scope, { expectedRevision: approval.revision, requestId: approval.requestId, id: approval.itemId, workId: id },
        async tx => {
          resolved.active();
          if (!this.deps.registry.isOriginalConnection(approval.target) || proof.authority !== this.deps.authority()
              || !this.deps.current().config?.enabledWorkers.includes(role)) throw new Error('来源或工作区授权已变化，请重新确认。');
          await repos.workItems.insert({ id, title, instruction, role, owner_input: proof, origin: 'local',
            parent_session_id: scope.sessionId, child_session_id: id, delivery: 'local:' + scope.sessionId, status: 'queued' }, tx);
        });
      return (await repos.workItems.get(id))!;
    });
  }
}

import { randomUUID } from 'node:crypto';
import type { DshContext } from './host.js';
import type { PaRuntime } from './runtime.js';
import { TASK_ENDPOINTS, taskPreflightHandlers, taskReadHandlers, type TaskPreflights, type TaskReads } from './task-center.js';
import { ConfigError, CONFIG_FIELDS } from './config.js';
import { FakeFeishuTransport } from './feishu.js';
import type { InboundEvent } from './feishu.js';

// Read-mostly admin endpoint for the 24私助工作区 panel. It rides the dsh
// connection service, so loopback + cookie auth apply; secrets never enter
// responses. `test.inject` exists only when the transport was explicitly
// replaced (PA24_TRANSPORT=fake), never against the production SDK link.

const PATH = '/api/24pa';

// Backend half of the panel RPC surface's single source (F19 前置：RPC 常量化).
// Endpoints and action types live here once for the dispatcher; the browser
// half (client.js) still carries its own literals and follows up separately.
// Future actions (digest voice toggles, …) extend this table instead of
// adding another layer of scattered string literals in comparisons.
export const PANEL_RPC = {
  endpoints: {
    ...TASK_ENDPOINTS,
    snapshot: 'snapshot',
    home: 'home',
    applications: 'applications',
    installation: 'installation',
    applicationSample: 'application.sample',
    action: 'action',
    feishuSetup: 'feishu.setup',
    memory: 'memory',
    memoryHistory: 'memory.history',
    health: 'health',
    budget: 'budget',
    healthSnapshot: 'health.snapshot',
    healthTestPreview: 'health.test.preview',
    configEvidence: 'workspace.evidence',
    configImpact: 'workspace.config-impact',
    notesQueue: 'notes.queue',
    materials: 'materials',
    minutes: 'minutes',
    roles: 'roles',
    reminders: 'reminders',
    digests: 'digests',
    appCompose: 'apps.compose',
    appPreview: 'apps.preview',
    skillsInspect: 'skills.inspect',
    skillsExport: 'skills.export',
    skillsPackage: 'skills.package',
    skillsPackageContent: 'skills.package-content',
    skillsVersion: 'skills.version',
    skillsPreview: 'skills.preview',
    desktop: 'desktop', desktopChange: 'desktop.change',
    projectMeetings: 'project.meetings',
    sources: 'sources',
    calendar: 'calendar',
    backups: 'backups',
    backupDetail: 'backups.detail',
    todos: 'todos',
    weixin: 'weixin',
  },
  actions: {
    workspaceBind: 'workspace.bind',
    workspaceStart: 'workspace.start',
    workspaceReload: 'workspace.reload',
    workspaceConfigUpdate: 'workspace.config-update',
    workspaceSecretUpdate: 'workspace.secret-update',
    connectionCheck: 'connection.check',
    connectionWecomCheck: 'connection.wecom-check',
    applicationCheck: 'application.check',
    healthCheck: 'health.check',
    healthTest: 'health.test',
    healthTestCleanup: 'health.test.cleanup',
    healthIdentityAccept: 'health.identity-accept',
    notesPoll: 'notes.poll',
    ontologyAct: 'ontology.act',
    ontologyRead: 'ontology.read',
    ontologyCatalog: 'ontology.catalog',
    materialChange: 'material.change',
    notesRemindPoll: 'notes.remind-poll',
    digestSupervise: 'digest.supervise',
    digestReschedule: 'digest.reschedule',
    digestSetSkill: 'digest.set-skill',
    digestSetVoice: 'digest.set-voice',
    digestRunNow: 'digest.run-now',
    ttsProbe: 'tts.probe',
    ttsTest: 'tts.test',
    robotOpen: 'robot.open',
    roleRegister: 'role.register',
    workList: 'work.list',
    projectMeeting: 'project.meeting',
    workChange: 'work.change',
    workRecheck: 'work.recheck',
    skillChange: 'skill.change',
    appChange: 'app.change',
    skillRun: 'skill.run',
    budgetRelease: 'budget.release',
    planChange: 'plan.change',
    planDelivery: 'plan.delivery',
    sourceCheck: 'source.check',
    calendarVerify: 'calendar.verify',
    todosVerify: 'todos.verify',
    testInject: 'test.inject',
    weixinChange: 'weixin.change',
  },
} as const;

interface PanelAction {
  type?: string;
  [key: string]: unknown;
}

const E = PANEL_RPC.endpoints;
type EndpointName = typeof E[keyof typeof E];
type ActionName = typeof PANEL_RPC.actions[keyof typeof PANEL_RPC.actions];
type EndpointHandler = (payload: PanelAction, request: Request) => Promise<unknown>;
type EndpointKind = 'query' | 'preflight' | 'operation';
type Endpoint = { kind: EndpointKind; handle: EndpointHandler };

function endpoints<K extends string>(handlers: Record<K, EndpointHandler>, kind: EndpointKind): Record<K, Endpoint> {
  const result = {} as Record<K, Endpoint>;
  for (const key of Object.keys(handlers) as K[]) result[key] = { kind, handle: handlers[key] };
  return result;
}

/** Owned application services are supplied by the plugin's composition root. */
export type PanelServices = Pick<PaRuntime,
  | 'applicationAccess' | 'applications' | 'connectionDiagnostics' | 'connectionTests' | 'digestCatalog' | 'digestCommands'
  | 'feishuSetup' | 'installationStatus' | 'maintenance' | 'maintenanceHealth' | 'modelBudgets' | 'ownerWorkspace'
  | 'planEngine' | 'planResults' | 'reminders' | 'runHistory' | 'skillRuns' | 'sourcePanel' | 'sourceVerification'
  | 'taskPlans' | 'weixinEntry' | 'workControls' | 'workerRuns' | 'workspacePreferences' | 'workspaceSkills'>;

type PanelRuntime = Pick<PaRuntime,
  | 'bind' | 'closed' | 'config' | 'desktopSessionId' | 'getTransport' | 'inspectWorkspace' | 'openLocalSession'
  | 'repos' | 'snapshot' | 'startWorkspace' | 'weixin' | 'workspace'
  | 'changeMaterial' | 'dispatchReviewReminders' | 'listRoles' | 'materialSnapshot' | 'memorySnapshot'
  | 'minutesSnapshot' | 'ontologyDesktop' | 'pollPendingNotes' | 'registerRole' | 'reviewQueue'
  | 'ttsProbe' | 'ttsTestSend'>;

type LocalReads = Pick<PanelRuntime, 'memorySnapshot' | 'reviewQueue' | 'materialSnapshot' | 'minutesSnapshot' | 'listRoles'>;

type PanelReads = TaskReads & Pick<PanelServices, 'installationStatus' | 'sourcePanel'> & {
  applicationAccess: Pick<PaRuntime['applicationAccess'], 'list'>;
  workspacePreferences: Pick<PaRuntime['workspacePreferences'], 'evidence'>;
  maintenanceHealth: Pick<PaRuntime['maintenanceHealth'], 'snapshot' | 'report'>;
  maintenance: { backups: Pick<PaRuntime['maintenance']['backups'], 'list' | 'detail'> };
  workspaceSkills: TaskReads['workspaceSkills'] & {
    management: Pick<PaRuntime['workspaceSkills']['management'], 'list' | 'inspect' | 'exportMarkdown' | 'downloadPackage' | 'packageContent'>;
    packages: Pick<PaRuntime['workspaceSkills']['packages'], 'download' | 'inspect'>;
  };
  digestCatalog: Pick<PaRuntime['digestCatalog'], 'list'>;
  modelBudgets: Pick<PaRuntime['modelBudgets'], 'snapshot'>;
  reminders: Pick<NonNullable<PaRuntime['reminders']>, 'list'> | null;
};

function queries(read: PanelReads, runtime: LocalReads, readSnapshot: EndpointHandler, meetings: EndpointHandler, weixin: EndpointHandler) {
  return {
    ...taskReadHandlers({
      workspaceSkills: read.workspaceSkills, skillRuns: read.skillRuns, taskPlans: read.taskPlans,
      runHistory: read.runHistory, workerRuns: read.workerRuns,
    }),
    [E.snapshot]: readSnapshot,
    [E.weixin]: weixin,
    [E.projectMeetings]: meetings,
    [E.installation]: (payload: PanelAction) => read.installationStatus.read(payload.workspaceBinding),
    [E.applications]: (payload: PanelAction) => read.applicationAccess.list(payload.workspaceBinding),
    [E.healthSnapshot]: (payload: PanelAction) => read.maintenanceHealth.snapshot(payload.workspaceBinding),
    [E.configEvidence]: (payload: PanelAction) => read.workspacePreferences.evidence(payload.workspaceBinding),
    [E.skillsInspect]: (payload: PanelAction) => read.workspaceSkills.management.inspect(payload.id, payload.workspaceBinding),
    [E.skillsExport]: (payload: PanelAction) => read.workspaceSkills.management.exportMarkdown(payload.id, payload.fingerprint, payload.workspaceBinding,
      typeof payload.versionId === 'string' ? payload.versionId : undefined),
    [E.skillsPackage]: (payload: PanelAction) => typeof payload.id === 'string' && payload.id.startsWith('managed:')
      ? read.workspaceSkills.packages.download(payload.id, String(payload.versionId ?? ''), payload.workspaceBinding)
      : read.workspaceSkills.management.downloadPackage(payload.id, payload.fingerprint, payload.workspaceBinding),
    [E.skillsPackageContent]: (payload: PanelAction) => read.workspaceSkills.management.packageContent(payload),
    [E.skillsVersion]: (payload: PanelAction) => read.workspaceSkills.packages.inspect(payload.id, payload.workspaceBinding, String(payload.versionId ?? '')),
    [E.backups]: (payload: PanelAction) => read.maintenance.backups.list(payload),
    [E.backupDetail]: (payload: PanelAction) => read.maintenance.backups.detail(payload),
    [E.sources]: (payload: PanelAction) => read.sourcePanel.sources(payload),
    [E.home]: (payload: PanelAction) => read.sourcePanel.home(payload),
    [E.calendar]: (payload: PanelAction) => read.sourcePanel.calendar(payload),
    [E.todos]: (payload: PanelAction) => read.sourcePanel.todos(payload),
    [E.memoryHistory]: (payload: PanelAction) => runtime.memorySnapshot(payload, true),
    [E.memory]: (payload: PanelAction) => runtime.memorySnapshot(payload),
    [E.budget]: (payload: PanelAction) => read.modelBudgets.snapshot(payload),
    [E.health]: () => read.maintenanceHealth.report(),
    [E.notesQueue]: () => runtime.reviewQueue(),
    [E.materials]: (payload: PanelAction) => runtime.materialSnapshot(payload),
    [E.minutes]: () => runtime.minutesSnapshot(),
    [E.roles]: async () => ({ roles: runtime.listRoles() }),
    [E.reminders]: async () => read.reminders?.list() ?? { rules: [], occurrences: [] },
    [E.digests]: (payload: PanelAction) => read.digestCatalog.list(payload.workspaceBinding),
  };
}

type PanelPreflights = Omit<TaskPreflights, 'config'> & {
  connectionTests: Pick<PanelServices['connectionTests'], 'preview'>;
  workspacePreferences: Pick<PaRuntime['workspacePreferences'], 'impact'>;
  applicationAccess: Pick<PaRuntime['applicationAccess'], 'sample'>;
  applications: Pick<PaRuntime['applications'], 'compose' | 'preview'>;
  skillRuns: Pick<PaRuntime['skillRuns'], 'preview'>;
};

function preflights(check: PanelPreflights, runtime: Pick<PanelRuntime, 'config'>) {
  return {
    ...taskPreflightHandlers({ get config() { return runtime.config; }, taskPlans: check.taskPlans, planEngine: check.planEngine }),
    [E.applicationSample]: (payload: PanelAction, request: Request) => check.applicationAccess.sample(payload, request.signal),
    [E.healthTestPreview]: (payload: PanelAction) => check.connectionTests.preview(payload),
    [E.configImpact]: (payload: PanelAction) => check.workspacePreferences.impact((payload.config ?? {}) as Record<string, unknown>,
      (payload.secretKeys ?? []) as string[], requiredBinding(payload)),
    [E.appCompose]: (payload: PanelAction) => check.applications.compose(payload),
    [E.appPreview]: (payload: PanelAction) => check.applications.preview(payload),
    [E.skillsPreview]: (payload: PanelAction) => check.skillRuns.preview(payload),
  };
}

// Workflow endpoints have an explicit registration. The original standalone
// lease for desktop and setup is kept so the workspace can still transition.
function routeTable(runtime: PanelRuntime, services: PanelServices) {
  return {
    ...endpoints(queries(services, runtime, () => snapshot(runtime, services.runHistory),
      payload => services.ownerWorkspace.meeting({ action: 'list', workspaceBinding: payload.workspaceBinding }),
      payload => services.weixinEntry.panel(payload)), 'query'),
    ...endpoints(preflights(services, runtime), 'preflight'),
    ...endpoints({
      [E.desktop]: payload => services.ownerWorkspace.desktop({ op: 'read', workspaceBinding: payload.workspaceBinding }),
    }, 'query'),
    ...endpoints({
      [E.feishuSetup]: (payload, request) => services.feishuSetup.handle(payload, request.signal),
      [E.desktopChange]: payload => services.ownerWorkspace.desktop(payload),
      [E.action]: payload => action(runtime, payload, services),
    }, 'operation'),
  } satisfies Record<EndpointName, Endpoint>;
}

/** Read-mostly admin endpoint. DSH Connection owns loopback and cookie auth. */
export function registerPanel(ctx: DshContext, runtime: PanelRuntime, services: PanelServices): void {
  const routes = routeTable(runtime, services);
  ctx.effect(() => {
    const route = {
      path: PATH,
      methods: ['POST'] as const,
      requestBody: 'buffered' as const,
      async fetch(request: Request): Promise<Response> {
        const respond = (value: unknown) => Response.json(value, { headers: { 'cache-control': 'no-store' } });
        try {
          const body = (await request.json()) as { endpoint?: string; payload?: PanelAction };
          const endpoint = body.endpoint ?? '', payload = body.payload ?? {};
          if (endpoint === E.snapshot && runtime.closed) return respond({ ok: true, value: { ...runtime.snapshot(), work: [], outbox: [], configMeta: { fields: CONFIG_FIELDS } } });
          if (!Object.hasOwn(routes, endpoint)) throw new Error('未知管理接口。');
          const entry = routes[endpoint as EndpointName];
          const run = () => entry.handle(payload, request);
          const standalone = entry.kind === 'operation' || endpoint === E.desktop;
          return respond({ ok: true, value: await (standalone ? run() : runtime.inspectWorkspace(run)) });
        } catch (error) {
          const failure = error as Error & { code?: string; evidence?: unknown };
          return respond({ ok: false, error: { message: failure.message,
            ...(typeof failure.code === 'string' ? { code: failure.code } : {}),
            ...(failure.evidence !== undefined ? { evidence: failure.evidence } : {}) } });
        }
      },
    };
    void ctx.connection.fetch.register(route);
    return () => { };
  });
}

function str(value: unknown): string | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  return text || undefined;
}

// Keep presentation labels out of authorization snapshots and confirmation hashes.
async function snapshot(runtime: PanelRuntime, history: Pick<PanelServices['runHistory'], 'projectPanel'>): Promise<Record<string, unknown>> {
  return runtime.inspectWorkspace(async () => {
    const base = runtime.snapshot();
    const repos = runtime.repos;
    const work = repos ? await repos.workItems.list(undefined, 50) : [];
    const outbox = repos ? await repos.outbox.recent(20) : [];
    const projection = repos ? await history.projectPanel(repos, work, outbox) : null;
    return {
      ...base,
      workspace: base.workspace && typeof base.workspace === 'object'
        ? { ...base.workspace, localSessionId: await runtime.desktopSessionId() } : null,
      work: projection?.items ?? [],
      outbox: projection?.deliveries ?? [],
      weixin: repos && runtime.workspace ? await runtime.weixin.snapshot() : null,
      // arch-4: the config field descriptors ride the snapshot so the form and
      // the voice list have one source (config.ts) — client.js carries no copy.
      configMeta: { fields: CONFIG_FIELDS },
    };
  });
}


/**
 * Action registry (round-3 arch-2): one entry per panel action — validation
 * and dispatch live together here, and a new action is one table row instead
 * of a dispatcher branch plus a runtime forwarder plus client literals. The
 * PANEL_RPC vocabulary stays the single source for the string surface.
 */
type PanelActionHandler = (runtime: PanelRuntime, payload: PanelAction, services: PanelServices) => Promise<unknown>;

function requiredBinding(payload: PanelAction): string {
  const binding = str(payload.workspaceBinding);
  if (!binding) throw new ConfigError('缺少工作区绑定标识，请刷新后重新编辑。');
  return binding;
}

const ACTION_HANDLERS: Readonly<Record<ActionName, PanelActionHandler>> = {
  [PANEL_RPC.actions.weixinChange]: (_runtime, payload, services) => services.weixinEntry.panel(payload, String(payload.action ?? '')),
  [PANEL_RPC.actions.budgetRelease]: (_runtime, payload, services) => services.modelBudgets.grant(payload),
  [PANEL_RPC.actions.ontologyAct]: (runtime, payload) => runtime.ontologyDesktop(payload),
  [PANEL_RPC.actions.ontologyRead]: (runtime, payload) => runtime.ontologyDesktop(payload),
  [PANEL_RPC.actions.ontologyCatalog]: (runtime, payload) => runtime.ontologyDesktop(payload),
  [PANEL_RPC.actions.materialChange]: (runtime, payload) => runtime.changeMaterial(payload),
  [PANEL_RPC.actions.applicationCheck]: (_runtime, payload, services) => services.applicationAccess.verify(payload),
  [PANEL_RPC.actions.healthCheck]: (_runtime, payload, services) => services.maintenanceHealth.check(payload),
  [PANEL_RPC.actions.healthTest]: (_runtime, payload, services) => services.connectionTests.execute(payload),
  [PANEL_RPC.actions.healthTestCleanup]: (_runtime, payload, services) => services.connectionTests.cleanup(payload),
  [PANEL_RPC.actions.healthIdentityAccept]: (_runtime, payload, services) => services.connectionDiagnostics.acceptWecomIdentity(payload),
  [PANEL_RPC.actions.skillChange]: (_runtime, payload, services) => services.workspaceSkills.change(payload),
  [PANEL_RPC.actions.appChange]: (_runtime, payload, services) => services.applications.change(payload),
  [PANEL_RPC.actions.skillRun]: (_runtime, payload, services) => services.skillRuns.command(payload),
  [PANEL_RPC.actions.sourceCheck]: (_runtime, payload, services) => services.sourceVerification.source(payload),
  [PANEL_RPC.actions.calendarVerify]: (_runtime, payload, services) => services.sourceVerification.calendar(payload),
  [PANEL_RPC.actions.todosVerify]: (_runtime, payload, services) => services.sourceVerification.todos(payload),
  [PANEL_RPC.actions.workspaceBind]: async (runtime, payload, services) => {
    const path = String(payload.path ?? '');
    const expected = payload.workspaceBinding;
    if (expected !== null && typeof expected !== 'string') throw new Error('工作区绑定标识无效，请刷新页面后重新选择。');
    return runtime.bind(path, true, expected).then(() => snapshot(runtime, services.runHistory));
  },
  [PANEL_RPC.actions.workspaceStart]: async (runtime, payload, services) => {
    if (Object.hasOwn(payload, 'path')) throw new Error('快速开始的目录由宿主创建，请勿指定路径。');
    await runtime.startWorkspace(payload.setupToken);
    return snapshot(runtime, services.runHistory);
  },
  [PANEL_RPC.actions.workspaceReload]: (runtime, _payload, services) => services.workspacePreferences.reload().then(() => snapshot(runtime, services.runHistory)),
  [PANEL_RPC.actions.workspaceConfigUpdate]: (runtime, payload, services) => {
    const config = payload.config as Record<string, unknown> | undefined;
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new ConfigError('缺少配置补丁。');
    return services.workspacePreferences.update(config, requiredBinding(payload), str(payload.expectedSourcesHash), str(payload.expectedConfigHash), str(payload.expectedImpactVersion)).then(() => snapshot(runtime, services.runHistory));
  },
  // F36: 密钥值进工作区密钥库（.24pa/secrets.json，0600），与 AGENTS.md 解耦。
  [PANEL_RPC.actions.workspaceSecretUpdate]: (runtime, payload, services) => {
    const values = payload.values as Record<string, unknown> | undefined;
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new ConfigError('缺少密钥补丁。');
    return services.workspacePreferences.updateSecrets(values, requiredBinding(payload), str(payload.expectedImpactVersion)).then(() => snapshot(runtime, services.runHistory));
  },
  [PANEL_RPC.actions.connectionCheck]: (_runtime, _payload, services) => services.connectionDiagnostics.verifyFeishu(),
  [PANEL_RPC.actions.connectionWecomCheck]: (_runtime, _payload, services) => services.connectionDiagnostics.verifyWecom(),
  [PANEL_RPC.actions.notesPoll]: async runtime => ({ verified: await runtime.pollPendingNotes() }),
  [PANEL_RPC.actions.notesRemindPoll]: async runtime => ({ sent: await runtime.dispatchReviewReminders() }),
  [PANEL_RPC.actions.digestSupervise]: (_runtime, payload, services) => services.digestCommands.supervise(Number(payload.graceMs)),
  [PANEL_RPC.actions.planChange]: (_runtime, payload, services) => services.taskPlans.submit(payload),
  [PANEL_RPC.actions.planDelivery]: (_runtime, payload, services) => services.planResults.change(payload),
  [PANEL_RPC.actions.digestReschedule]: (_runtime, payload, services) => services.digestCommands.change('adjust', payload, requiredBinding(payload)),
  [PANEL_RPC.actions.digestSetSkill]: (_runtime, payload, services) => services.digestCommands.change('skill', payload, requiredBinding(payload)),
  [PANEL_RPC.actions.digestSetVoice]: (_runtime, payload, services) => services.digestCommands.change('voice', payload, requiredBinding(payload)),
  [PANEL_RPC.actions.digestRunNow]: (_runtime, payload, services) => services.digestCommands.change('run', payload, requiredBinding(payload)),
  [PANEL_RPC.actions.ttsProbe]: runtime => runtime.ttsProbe(),
  [PANEL_RPC.actions.ttsTest]: runtime => runtime.ttsTestSend(),
  [PANEL_RPC.actions.robotOpen]: async (runtime, payload) => ({ sessionId: await runtime.openLocalSession(typeof payload.workspaceBinding === 'string' ? payload.workspaceBinding : null) }),
  [PANEL_RPC.actions.roleRegister]: async (runtime, payload) => {
    const definition = payload.definition as Record<string, unknown> | undefined;
    if (!definition || typeof definition !== 'object') throw new Error('缺少角色定义。');
    await runtime.registerRole(
      {
        id: String(definition.id ?? ''),
        name: String(definition.name ?? ''),
        persona: String(definition.persona ?? ''),
        brief: String(definition.brief ?? ''),
        available: definition.available === true,
        actions: {},
      },
      Array.isArray(definition.actionNames) ? definition.actionNames.map(String) : [],
    );
    return { roles: runtime.listRoles() };
  },
  [PANEL_RPC.actions.workRecheck]: (_runtime, payload, services) => services.workControls.recheck(payload),
  [PANEL_RPC.actions.projectMeeting]: (_runtime, payload, services) => services.ownerWorkspace.meeting(payload),
  [PANEL_RPC.actions.workChange]: (_runtime, payload, services) => services.workControls.change(payload),
  [PANEL_RPC.actions.workList]: (runtime, _payload, services) => runtime.inspectWorkspace(async () => {
    const repos = runtime.repos;
    return { items: repos ? (await services.runHistory.projectPanel(repos, await repos.workItems.list(undefined, 100))).items : [] };
  }),
  [PANEL_RPC.actions.testInject]: async (runtime, payload) => {
    const transport = runtime.getTransport();
    if (!transport || typeof (transport as FakeFeishuTransport).inject !== 'function') {
      throw new Error('test.inject 仅在显式启用 fake 通道（PA24_TRANSPORT=fake）时可用。');
    }
    const event = payload.event as (Partial<InboundEvent> & { imageData?: string }) | undefined;
    if (!event || typeof event !== 'object') throw new Error('缺少事件内容。');
    const inbound: InboundEvent = {
      eventId: String(event.eventId ?? `test-${randomUUID()}`),
      appId: String(event.appId ?? ''),
      tenantKey: String(event.tenantKey ?? 'test-tenant'),
      kind: event.kind === 'card' ? 'card' : 'message',
      senderOpenId: String(event.senderOpenId ?? ''),
      chatType: event.chatType ?? 'p2p',
      chatId: event.chatId ? String(event.chatId) : undefined,
      messageId: event.messageId ? String(event.messageId) : `om-${randomUUID().slice(0, 12)}`,
      messageType: event.messageType ?? 'text',
      text: event.text !== undefined ? String(event.text) : undefined,
      imageKey: event.imageKey ? String(event.imageKey) : undefined,
      fileKey: event.fileKey ? String(event.fileKey) : undefined,
      fileName: event.fileName ? String(event.fileName) : undefined,
      parentMessageId: event.parentMessageId ? String(event.parentMessageId) : undefined,
      ...(event.cardAction ? { cardAction: event.cardAction as { value?: Record<string, unknown>; message?: string } } : {}),
    };
    await (transport as FakeFeishuTransport).inject(inbound, event.imageData ? String(event.imageData) : undefined);
    return { injected: true, eventId: inbound.eventId };
  },
};

/** Dispatch one panel action through the registry (exported for seam tests). */
export async function action(runtime: PanelRuntime, payload: PanelAction, services: PanelServices): Promise<unknown> {
  const type = String(payload.type ?? '');
  if (!Object.hasOwn(ACTION_HANDLERS, type)) {
    throw new Error('管理台只提供工作区绑定、配置重载、只读检查、事项查询与测试注入。');
  }
  return ACTION_HANDLERS[type as ActionName](runtime, payload, services);
}


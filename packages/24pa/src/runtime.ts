import { requirementModel } from './requirement-model.js';
import { understandWith } from './requirement.js';
import { DesktopConversation } from './desktop-conversation.js';
import { goalProofs, goalStep, saveGoalProof } from './desktop-goal-proof.js';
import { desktopHandoff } from './desktop-handoff.js';
import { meetingDetail, assertMeetingSource } from './meeting-material.js';
import { executeCandidate, materialCandidates, readNoteObject } from './ontology-notes.js';
import { noteOperationKey, noteRequest, registerNoteAction, candidateDestination, candidateFingerprint, type CandidateSources } from './candidate-target.js';
import { assertPlanningAccess, readPlanningObject } from './ontology-planning.js';
import { hiddenPlanningItems, visibleMorningProgress, visiblePlanning } from './planning-projection.js';
import { readLedgerObject } from './ontology-records.js';
import { readMemoryObject } from './ontology-memory.js';
import type { ObjectRef, ObjectView } from './ontology-types.js';
import { actOnObject, checkLedger, fields, ontologyCatalog, readObject } from './ontology.js';
import { canFinishDispatchedStep } from './run-control.js';
import { UNSETTLED_WORK_STATUSES } from './repo/work.js';
import { WorkspaceExecution } from './workspace-execution.js';
import { consumedTurn, leadRequests, readHostSession, turnAnswers } from './host-turn.js';
import { calendarProof, calendarReadCompletion, mayDeliverCalendar, reconcileCalendarReceipts } from './calendar-read-result.js';
import { sessionUntouched } from './launch-recovery.js';
import { ROLE_TOOLS, agentToolNames } from './local-tool-access.js';
import { directChild } from './subagent-access.js';
import type { BusinessToolPolicy } from './business-tool-scope.js';
import { TaskPlanAccess, taskPlanFingerprint, planAuthorizationScope, itemReadAllowed } from './task-plan-access.js';
import { MORNING_APPLICATION } from './skill-app-draft.js';
import { assertPlanRun } from './plan-run-access.js';
import { bridgeScheduleService } from './schedule-bridge.js';
import { TaskPlanService } from './task-plan-service.js';
import { SkillApplications } from './skill-applications.js';
import { projectMeeting } from './project-meeting.js';
import { ProjectConversation, reviewProject } from './project-conversation.js';
import { SetupConversation } from './setup-conversation.js';
import { PlanConversation, WeixinPlanRefusal, serviceKind, weixinPlanAllowed } from './plan-conversation.js';
import type { TaskPlanRow } from './repo/task-plan.js';
import { TaskPlanEngine } from './task-plan-engine.js';
import { PlanResults } from './plan-results.js';
import type { TaskPlanAuthorization } from './task-plan.js';
import type { RunInput } from './skill-run-host.js';
import { randomUUID, createHash } from 'node:crypto';
import { assertLiveWorkspace } from './backup.js';
import { BackupService } from './backup-service.js';
import { parseWorkspaceIdentity } from './ledger-identity.js';
import { ConnectionHealth, type HealthScope } from './connection-health.js';
import { ConnectionTests } from './connection-tests.js';
import { redactDiagnostic } from './diagnostic-redaction.js';
import type { HealthState, HealthIdentity, HealthIdentityRow } from './repo/health.js';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

/** Whether a configuration switches the Feishu channel on: sources are verified and used in Feishu mode only. */
const feishuSwitchedOn = (config: PaConfig | null | undefined): boolean => config?.mode === 'feishu';

/** F42：角色注册占位（≥10 字过校验）；真实 persona 在 Worker 启动时自 skill 目录装载。 */
const SKILL_SOURCED_PERSONA_PLACEHOLDER = '职责、完成标准与边界经任务 skill（worker-persona-*）在会话启动时装载；此处仅注册占位。';
import { createRequire } from 'node:module';
import { link, lstat, mkdir, mkdtemp, readdir, realpath, rmdir, stat, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import type { DshContext, DshAgent, DshSession, ContentBlock, WorkspaceInfo, ContinuableStartSpec, NativeScheduleService, SessionTitleService, AgentRegistry, ProfileContextService } from './host.js';
import { draftDefaults, quietUntil } from './preferences.js';
import { ApplicationSamples, sampleHistory } from './application-sample.js';
import { installationHost, inspectComponents } from './installation.js';
import { VendorClis, CliUnavailableError, CLI_SOURCE_LABELS, hasOfficialConnectors, unusableCli, type CliLocation, type PackageResolver, type VendorCli } from './cli-source.js';
import type { ChannelCli } from './channel-deps.js';
import { feishuAccessReport, wecomAccessReport, type AccessAccount } from './connector-account.js';
import { PaDatabase, resolveDsn } from './pg.js';
import { SqliteDb } from './sqlite.js';
import type { PaDb, PaQueryer } from './db.js';
import { workspaceLedgerIdentity } from './ledger-identity.js';
import { InboxLifecycle, INTERRUPTED } from './inbox-lifecycle.js';
import { WeixinAccess } from './weixin-access.js';
import { matchesWeixinInput, weixinIdentity } from './repo/weixin.js';
import { weixinWorkIds } from './weixin-reference.js';
import { sameWeixinIdentity, type WeixinEnvelope, type WeixinIdentity, type WeixinRequestFn } from './weixin-protocol.js';
import { inspectWeixinInput, readWeixinSession, weixinFinalAnswer } from './weixin-session.js';
import type { InboxRow } from './repo/inbox.js';
import { ModelBudgets } from './model-budgets.js';
import { WorkerRuns } from './worker-runs.js';
import { WorkItemLifecycle, type WorkEnd } from './work-item-lifecycle.js';
import { WorkCompletionHistory, workExecutionContent, dispatchedResult, isWorkExecutionInput, recoverInputMarker, neverRan, type WorkCompletion } from './work-completion.js';
import { enqueueOutbox } from './repo/outbox.js';
import { createRepos, type Repos, type WorkItemRow, type ActionOperationRow, type TaskRow, type CalendarEventRow, type NewOutbox, type SkillRunRow, type TriggerEventRow } from './repo.js';
import { recoverWeixinReply } from './weixin-recovery.js';
import { RoutingEntry, leadRequestId } from './routing-entry.js';
import { RoutingTools, roleGrant, type DelegationArgs, type RouteDecisionInput, type RouteItemInput, type RouteRevokeInput } from './routing-tools.js';
import { RunAdmission, type LaunchIntent, type LaunchOutcome, type LaunchRead, LAUNCH_GAPS, DEFAULT_START_AGAIN_DELAY_MS, isCurrentLaunch, isWaitingForLaunch } from './run-admission.js';
import { launchWaitingWords } from './repo/work-item-state.js';
import type { Pa24Events } from './host-events.js';
import { PILOT_ROUTER_ENTRY_TEXT, ROUTER_ENTRY_SECTION, dispatchableExecutors, type DispatchableSkill } from './prompts.js';
import { DEFAULT_EVALUATION_TIMEOUT_MS, WorkRouter, type AdmissionVerdict, type SkillDispatch } from './work-router.js';
import { dispatchBasis } from './dispatch-basis.js';
import { todoCompletion, todoGrant, todoPending, todoReference, todoResult, todoScopeQuestion } from './todo-reference.js';
import { bindTodoInstruction } from './todo-instruction.js';
import type { TodoPage } from './todo-page.js';
import { calendarGrant, calendarReference } from './calendar-reference.js';
import { bindCalendarInstruction } from './calendar-instruction.js';
import { projectMeetingWorkId, isProjectMeetingWork, projectMeetingGrant, type ProjectMeetingGrant } from './project-meeting-worker.js';
import { desktopBind, desktopRead, type DesktopScope } from './desktop-journal.js';
import { desktopAction, desktopGrant, desktopOwnerInput, desktopRole, desktopWorkId, isDesktopWork, type DesktopApproval } from './desktop-work.js';
import { ChangedWork, currentWork, panelSourceActions, workActions } from './ontology-business.js';
import { planQuestionScope } from './accepted-plan-read.js';
import { isPlanReadWork, planReadCompletion, planReadHold } from './accepted-plan-result.js';
import { acceptedEvidence, assertRoutedEntry, checkEntry, evidenceTools, isPilotPolicy, knownTenant, pilotPolicy } from './ontology-worker.js';
import { WorkAttach, pickItem, sameNames, type AttachCandidate, type AttachReason } from './work-attach.js';
import { WorkHandback } from './work-handback.js';
import { authorizeWorkAction, type ActionVerdict } from './work-authorization.js';
import { captureBusinessReads, IncompleteReadScope, unverifiedBusinessRead } from './business-read-scope.js';
import { acquireHostLock, type HostLock } from './lock.js';
import { template, ConfigError, validateConfig, QWENNOTE_TOOL_PREFIX, QWENNOTE_TOOL_WILDCARD, VOLC_TTS_VOICES, requiredNoteParent, type PaConfig } from './config.js';
import { appEvidence, appTools, checkWecomService } from './application-links.js';
import { readAccess } from './read-access.js';
import { qwennoteChannelState } from './local-tool-access.js';
import { FeishuSetup, feishuBindingConflict } from './feishu-setup.js';
import { isWeixinConnectionQuestion, messageProof, weixinConnectionAnswer } from './message-proof.js';
import { morningPreview, morningVoice } from './morning-preview.js';
import { DEFAULT_LARK_PROFILE, runLarkCli, sendLarkAudioMessage } from './lark.js';
import { resolveTtsEngine, probeTts, type TtsReadiness } from './tts.js';
import { writeSecretStore, secretStatus, resolveSecret, secretRefs, secretEnvironment, SECRET_KEYS, type SecretKey, type SecretStore, type SecretStatus } from './secrets.js';
import { readWorkspaceConfiguration, writeWorkspaceConfiguration, mergeWorkspaceConfiguration, type ReserveOwner, type WorkspaceConfiguration } from './workspace-config.js';
import { configurationImpactKinds } from './config-impact.js';
import { SdkFeishuTransport, FakeFeishuTransport, inspectAccess, cliOptions, type FeishuTransport, type InboundEvent, type AccessDiagnostics } from './feishu.js';
import { HandwritingPipeline } from './handwriting-pipeline.js';
import { matchesMaterialRevision } from './note-trust.js';
import { candidateParameters, materialFingerprint, qwenAccess, qwenReadObservation, type MaterialSource } from './material-draft.js';
import { WecomChannels, WECOM_CALENDAR_ID, wecomRepeatRule, type WecomDiagnostics } from './wecom-channels.js';
import { WecomIndependentRead, wecomReadStatus } from './wecom-independent-read.js';
import { DigestService } from './digest-service.js';
import { WorkPlanning } from './work-planning.js';
import { captureWorkOwnerInput, workOwnerInputPrompt, type WorkOwnerInput } from './work-owner-input.js';
import { fixedPlanningWindow } from './work-planning-validation.js';
import { ExternalOperations, isCandidateOperation } from './external-operations.js';
import { noteDerivedContent } from './note-derivation.js';
import { OutboxDelivery, DeliveryHeld, checkDeliveryHold } from './outbox-delivery.js';
import { calendarReadMetadata, hasCalendarReturn, planReadMetadata, RunHistory } from './run-history.js';
import { WaitingFollowups } from './waiting-followups.js';
import { TaskTemplates } from './task-templates.js';
import { TaskLifecycle } from './task-lifecycle.js';
import { assertToolDeclaration, type ResolvedTaskSkill, SkillCatalog, DEFAULT_PENDING_REMIND_TEMPLATE } from './skills.js';
import { SkillManagement } from './skill-management.js';
import { SkillPackages } from './skill-packages.js';
import { SkillRuns, businessSkillByName } from './skill-runs.js';
import { SourceRegistry, type SourceTarget } from './source-registry.js';
import type { ObservedSourceItem } from './repo/source-projection.js';
import { SourceAccess } from './source-access.js';
import { SourceCalendarReader } from './source-calendar-reader.js';
import { SourceTodoReader } from './source-todo-reader.js';
import { SourceTodo, TodoQueryValidationError } from './source-todo.js';
import { SourceTodoWrites } from './source-todo-writes.js';
import { readDigestTasks, readProjectTasks } from './project-tasks.js';
import { SourceCalendar } from './source-calendar.js';
import { SourceCalendarWrites } from './source-calendar-writes.js';
import { OperationReceipts } from './operation-receipts.js';
import { effectiveSources, sourceConfigurationFingerprint, sourceScopeFingerprint, SourceError, SourcePreparationError, type SourcePlatform } from './source-config.js';
import { legacyContinuationEvidence, type LegacyEvidence } from './legacy-work-evidence.js';
import { skillContract, skillHash, readSkillFile } from './skill-package.js';
import { skillRequirements } from './skill-requirements.js';
import { FeishuChannels, mapRemoteEvent, taskExternal, taskFingerprint } from './feishu-channels.js';
import { text, nowIso, isoDate, eventFingerprint, hash, platformMessageKey } from './util.js';
import { localDay, localInstant } from './calendar-time.js';

import { RoleRegistry, type WorkerRoleDefinition, type WorkerActionHandler } from './roles.js';
import {
  WORKER_PROMPTS,
  workerPersonaFor,
  workerStartPrompt,
  digestWakePrompt,
  workspaceRulesSection,
  dispatchedWorkerStartPrompt,
  WORKER_RUN_GUIDANCE,
} from './prompts.js';
import { MemoryStore, type MemoryChange } from './memory.js';
import { ReminderEngine, type SilencePolicy } from './reminders.js';
import { ReminderRouter } from './reminder-router.js';
import {
  candidateUnknowns, RECOGNITION_PAGE_LIMIT,
  advanceReminder,
  looksLikeVisionModel,
  sha256Hex,
  type NoteCandidate,
} from './handwriting.js';
import type { NoteRow, NotePageRow, ReviewReminderRow } from './repo.js';

/** dsh-skill 未挂载时 ctx.skills 是 cordis 惰性服务 getter（读即抛「without
 * inject」），防御性探测必须 try/catch 而非可选链。 */
function hostSkillRegistry(ctx: DshContext): ConstructorParameters<typeof SkillCatalog>[0] {
  try {
    return (ctx as unknown as { skills?: ConstructorParameters<typeof SkillCatalog>[0] }).skills ?? null;
  } catch {
    return null;
  }
}

const textOf = (content: readonly ContentBlock[] | undefined): string =>
  (content || []).filter(b => b.type === 'text').map(b => String(b.text ?? '')).join('\n').trim();



const SOURCE_LABELS: Record<'task' | 'calendar', string> = { task: '任务', calendar: '日程' };
/** The binding changes the desktop may preview and confirm (#314 added rebuild). */
const WEIXIN_BINDING_OPS = ['activate', 'enable', 'disable', 'retire', 'rebuild'] as const;

/** Bounded grace before an unattributable delivery pauses its digest plan (P24). */
export { DIGEST_UNCONFIRMED_GRACE_MS } from './digest-service.js';

export type RuntimeRole = 'feishu-access' | 'weixin-access' | 'local-robot' | 'worker' | null;
export type ReadinessItem = { id: string; state: 'ok' | 'warn' | 'error' | 'info'; message: string; detail?: unknown };

export class HostStartupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HostStartupError';
  }
}

interface SetupWriteGuard {
  binding: string;
  sourcesHash: string;
  sourceHash: string;
  impactVersion: string;
  verifyTarget(): Promise<void>;
  reserveOwner?: ReserveOwner;
}

export interface RuntimeOptions {
  stateDirectory: string;
  backupSessionsRoot?: string;
  backupStoragesRoot?: string;
  backupAttachmentsRoot?: string;
  workspacePath: string;
  /** `larkCliBin` / `wecomCliBin` of the plugin row; absent, the vendor CLI comes from the official connector or PATH (see cli-source.ts). */
  larkCliBin?: string;
  wecomCliBin?: string;
  /** Resolves installed packages for the vendor CLI lookup; tests substitute it. */
  cliResolver?: PackageResolver;
  cliTimeoutMs: number;
  dispatchTickMs: number;
  outboxTickMs: number;
  reminderTickMs: number;
  noteVerifyTickMs: number;
  reviewReminderTickMs: number;
  /** How long the Lead has, once its turn has taken an event, to decide what its items are (#349). */
  evaluationTimeoutMs?: number;
  /** How long a start that left no session must have been claimed before its work is started again (#346). */
  startAgainDelayMs?: number;
  env?: Record<string, string | undefined>;
  weixinRequest?: WeixinRequestFn;
}

/** F16: calendar projection namespace for the wecom channel. */

// F23: wecom service-auth monitor cadence. Slow on purpose — read-only
// probes against wecom-cli; the ALERT is suppressed to one window per day
// (latest condition wins), the probe itself always runs.
const WECOM_AUTH_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const WECOM_AUTH_FIRST_CHECK_DELAY_MS = 10 * 60 * 1000;

/** `reuse`: under the 24PA preset already. `claim`: absent, or blank under another preset — name it in
 * `session/create` once. `replace`: a conversation under another preset — leave it, open a new entry. */
type OwnerMessage = Parameters<RoutingEntry['registerMessage']>[0];
type OwnedSessionPlan = 'reuse' | 'claim' | 'replace';

// A quoted supplement is admitted to a Worker. A crash can leave it open after the
// adopted input and the run's delivery were committed. This only settles the inbox.
async function weixinSupplementFinished(repos: Repos, workspaceId: string | null, trigger: TriggerEventRow, row: InboxRow) {
  if (!workspaceId || !row.binding_generation || !row.target_session || !row.request_id) return false;
  const binding = await repos.weixin.get(row.binding_generation);
  const identity = weixinIdentity(binding);
  if (binding.workspace_id !== workspaceId || !matchesWeixinInput(workspaceId, identity, trigger, row)) return false;
  const receipt = await repos.workerRuns.supplementResult(trigger.id, row.target_session);
  if (!receipt || (row.request_id !== receipt.native_message_id && row.request_id !== `followup:${row.event_id}`)) return false;
  const { scope } = receipt;
  if (scope.workspaceId !== workspaceId || scope.parentSessionId !== identity.sessionId
    || scope.childSessionId !== row.target_session || scope.ownerInput?.kind !== 'weixin'
    || !isDeepStrictEqual(scope.ownerInput.remoteIdentity, identity)) return false;
  const delivery = await repos.outbox.get(receipt.outbox_id);
  return delivery?.channel === 'weixin' && delivery.binding_generation === identity.generation
    && delivery.target === identity.ownerId && isDeepStrictEqual(delivery.delivery_target, identity)
    && delivery.association?.workerRunId === receipt.run_id && delivery.association.workItemId === receipt.work_item_id;
}

// A Worker receives agent messages without a Lead rpcId. A cold host reports queue=null,
// so replay both inboxes before treating that session as idle.
function hasQueuedWorkerInput(history: DshSession): boolean {
  const queues = new Map<string, number>();
  for (const event of history.ownEvents()) {
    if (event.type !== 'agent/inbox/spliced') continue;
    const { target, start, removedCount = 0, inserted = [] } = event.data;
    const length = queues.get(target) ?? 0;
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(removedCount)
      || removedCount < 0 || start + removedCount > length || !Array.isArray(inserted)) throw new Error('原会话的持久队列无法核对。');
    queues.set(target, length - removedCount + inserted.length);
  }
  return [...queues.values()].some(length => length > 0);
}

// The plan-only compatibility path has one durable id per owner message.
// Ordinary delegations (including those predating the pilot) use random UUIDs.
const weixinPlanWorkId = (sessionId: string, eventId: string) =>
  `pa24-work-reminders-${taskPlanFingerprint([sessionId, eventId])}`;
const ordinaryWeixinReminder = /^pa24-work-reminders-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export class PaRuntime {
  private readonly ctx: DshContext;
  readonly options: RuntimeOptions;
  private readonly env: Record<string, string | undefined>;
  /** How each vendor CLI is supplied (#306, see cli-source.ts); what it says reaches callers through `located` and readiness. */
  private readonly vendorClis: VendorClis;
  /** Whether the host line ships the official connectors (#306); read once when the runtime is built. */
  private readonly officialConnectors: boolean;
  private serial: Promise<unknown> = Promise.resolve();
  private readonly executions = new WorkspaceExecution();
  private builtInRoles: WorkerRoleDefinition[] = [];
  private readonly workerParents = new Set<string>();
  /** The Worker runs this process already asked the host to go on with after a restart: asked once, whatever
   *  brings the lifecycle to look at the run again. */
  private readonly woken = new Set<string>();
  private readonly sessionGates = new Map<string, Promise<unknown>>();
  /** The isolated message entry (#349), built for the ledger in use; see routingFor(). */
  private routingInstance: { repos: Repos; entry: RoutingEntry } | null = null;
  /** The run admission for the ledger in use: how work the entry accepted is started (#350). */
  private admissionInstance: { repos: Repos; admission: RunAdmission } | null = null;
  /** Items found to have lost their authorization (#352): said in the log once for each. */
  private readonly mandateMissing = new Set<string>();
  private readonly interpretRequirement: (system: string, input: string) => Promise<string>;
  /** The two tools the Lead has for new work (#349), over the entry's acceptance interface. */
  private readonly routingTools = new RoutingTools({
    interpretRequirement: (system, input) => this.interpretRequirement(system, input),
    entry: () => this.routingFor(), pilot: () => this.routerPilot, config: () => this.config, roleDefinition: id => this.roles.get(id),
    verdict: trigger => this.routingVerdict(trigger),
    reference: trigger => this.quotedCalendar(trigger),
    todoReference: async (trigger, instruction) => {
      const ref = await todoReference(this.quotedContext(trigger), trigger, instruction.selector);
      const question = todoScopeQuestion(instruction, ref);
      if (question) {
        await this.notifyEntry(`todo-scope:${trigger.id}`, question, trigger);
        await this.kickOutbox();
        throw new Error(question);
      }
      return ref;
    },
    checkDelegation: (args, agent, role) => this.prepareDelegation(args, agent, role),
    delegationAdmitted: (item, worker, noteId, session, tx) => this.afterDelegation(item, worker, noteId, session, tx),
    now: () => new Date(),
    // An acceptance stands on its own; the start that follows it is the run admission's (#350).
    accepted: workItemId => this.acceptedWork(workItemId),
    skillDispatch: (name, parameters, sessionId) => this.prepareSkillDispatch(name, parameters, sessionId),
  });
  private readonly inboxLifecycle = new InboxLifecycle({
    repo: () => this.repos?.inbox ?? null,
    available: () => !this.closed && !this.workspaceChanging,
    process: row => this.processInbox(row),
    execute: work => this.executions.detached(() => this.executions.run(work)),
  });
  private workspaceBinding: string | null = null;
  private firstSetup: { directory: string; token: string } | null = null;
  private backupWorkspaceId: string | null = null;
  readonly backups = new BackupService(() => {
    if (!this.workspace || !this.repos || !this.config || !this.workspaceBinding || !this.backupWorkspaceId) throw new Error('尚未绑定工作区。');
    const sources = { workspace: this.workspace.statePath, stateDirectory: this.options.stateDirectory,
      sessions: this.options.backupSessionsRoot, storages: this.options.backupStoragesRoot, attachments: this.options.backupAttachmentsRoot };
    return { workspace: this.workspace.statePath, workspaceId: this.backupWorkspaceId, ownerOpenId: this.config.ownerOpenId,
      binding: this.workspaceBinding, host: this.ctx, sourceRoots: Object.values(sources).filter((path): path is string => !!path),
      db: this.dbRef, repo: this.repos.backups, sources,
      credentialReferences: [this.config.pgDsnEnv, this.config.appIdEnv, this.config.appSecretEnv, this.config.tts.volcKeyEnv],
      watermarks: () => this.repos!.maintenance.watermarks() };
  });

  private lock: HostLock | null = null;
  /** Best-effort usage counters since host start (P39 预算观测). */
  readonly usage = { modelRequests: 0, notePagesInput: 0, noteCrops: 0 };
  private db: PaDb | null = null;
  /** Resolved connection used by the active ledger, independent of later env/store edits. */
  private activePostgresDsn: string | null = null;
  private get dbRef(): PaDb {
    if (!this.db) throw new Error('业务账本未连接。');
    return this.db;
  }
  repos: Repos | null = null;
  config: PaConfig | null = null;
  private instructions = '';
  private sourceHash = '';
  private readonly configurationEditKey = randomUUID();
  private loadedAt: string | null = null;
  private configError: string | null = null;

  readonly roles = new RoleRegistry();
  memory: MemoryStore | null = null;
  reminders: ReminderEngine | null = null;
  workspace: (WorkspaceInfo & { statePath: string }) | null = null;
  /** F36: 工作区密钥库（.24pa/secrets.json，0600）；env 引用优先、库兜底。 */
  private secretStore: SecretStore = {};
  private accessSessionId: string | null = null;
  private localSessionId: string | null = null;
  readonly weixin: WeixinAccess;
  private preparingWorkspace: { routing: boolean; workspace: WorkspaceInfo & { statePath: string }; config: PaConfig; accessSessionId: string; localSessionId: string; sessionNotices: { dedupKey: string; text: string }[]; extraToolResolution?: { requested: string[]; active: string[]; filtered: string[] } } | null = null;
  workspaceChanging = false;

  private transport: FeishuTransport | null = null;
  private transportError: string | null = null;
  private lastReceivedAt: string | null = null;
  private lastSentAt: string | null = null;
  private diagnostics: AccessDiagnostics | null = null;
  private wecomIdentity: HealthIdentityRow | null = null;
  private checking: Promise<AccessDiagnostics> | null = null;

  private dispatchTimer: NodeJS.Timeout | null = null;
  private pollingRuns = false;
  private outboxTimer: NodeJS.Timeout | null = null;
  private wecomAuthTimer: NodeJS.Timeout | null = null;
  private noteVerifyTimer: NodeJS.Timeout | null = null;
  private reviewReminderTimer: NodeJS.Timeout | null = null;
  private reviewReminding = false;

  private readonly externalOperations = new ExternalOperations(() => this.repos!.operations,
    async input => {
      const repos = this.repos!;
      const request = noteRequest(input);
      await this.checkMaterialAccess(request._authorization.noteId, true);
      return this.dbRef.withTransaction(() => registerNoteAction(repos, input, request));
    });
  private readonly outboxDelivery = new OutboxDelivery({
    repo: () => this.repos!.outbox,
    routes: () => this.repos!.messageRoutes,
    receiptDelivered: async (key, messageId) => { await this.repos!.routingReceipts.deliver(key, messageId); },
    sanitizeError: error => this.sanitizeDiagnostic(String((error as Error)?.message ?? error)),
    asked: row => this.tell('pa24/delivery', { phase: 'asked', row }),
    sent: async (row, messageId) => {
      this.tell('pa24/delivery', { phase: 'accepted', row, messageId });
      if (row.channel === 'local') return;
      if (row.channel === 'weixin') { if (row.binding_generation) await this.repos!.weixin.sent(row.binding_generation); return; }
      this.lastSentAt = nowIso();
      await this.recordConnectionEvidence(`${row.channel}.${row.channel === 'wecom' ? 'push' : 'send'}`, '平台已接纳一条出站消息；不代表已读。',
        { target: row.target, outboxId: row.id, deliveryId: messageId, nativeMessageId: row.channel === 'feishu' ? messageId : null });
    },
    beforeSend: async row => await this.planResults.beforeSend(row) ?? await this.weixin.beforeSend(row)
      ?? await planReadHold(this.repos!, row, item => this.readAcceptedEvidence(item),
        async item => assertRoutedEntry(this.entryContext((await this.ontologyWorkspace()).workspaceId), item, 'identify')),
    updated: row => this.planResults.updated(row),
    adapters: {
      weixin: { available: () => !this.closed && !!this.workspace, supports: kind => kind === 'text', send: row => this.weixin.send(row, () => this.planResults.prepareSend(row)) },
      local: {
        available: () => !this.closed && !!this.config,
        supports: kind => kind === 'text',
        send: row => this.gate(row.target, async () => {
          const resolved = await this.ctx.sessionController.resolveAgent(row.target).catch(error => { throw Object.assign(new Error(`原发起会话暂不可用：${(error as Error).message}`), { outcome: 'failed' }); });
          if ('error' in resolved) throw Object.assign(new Error('原发起会话暂不可用，稍后补交事项结果。'), { outcome: 'failed' });
          if (row.association?.calendarCallId && (this.roleFor(resolved.agent) !== 'local-robot'
            || !this.config?.enabledWorkers.includes('calendar') || !await mayDeliverCalendar(this.repos!, row, {
              ...this.calendarReadScope(), identity: platform => this.sourceAccess.identity(platform),
            }).catch(() => false))) {
            throw new DeliveryHeld({ status: 'failed', error: '日程已读，原身份、会话或读取权限未通过复核，未回传。' });
          }
          let result;
          try {
            result = await this.executions.detached(() => this.ctx.sessionController.prompt({ requestId: row.dedup_key, sessionId: row.target, mode: 'queue', content: [{ type: 'text', text: String(row.content?.text ?? '') }], clientTimeZone: this.config!.timeZone }, this.lifetime.signal));
          } catch (error) {
            throw Object.assign(new Error(`会话接纳结果未知：${(error as Error).message}`), { outcome: 'unknown' });
          }
          if ('error' in result) throw Object.assign(new Error('原发起会话未接纳事项结果。'), { outcome: 'failed' });
          try { await this.ctx.sessions.flush(resolved.agent.session); }
          catch (error) { throw Object.assign(new Error(`会话已接纳但持久化未确认：${(error as Error).message}`), { outcome: 'unknown' }); }
          return { messageId: `local:${row.dedup_key}` };
        }),
      },
      wecom: {
        available: () => !!this.config,
        supports: kind => kind === 'text',
        send: async row => {
          const owner = await this.wecomChannels.wecomOwnerUserid(true);
          if (owner.userid !== row.target) throw Object.assign(new Error('原待发目标与当前企微真人不同；保留原归属，需人工核对。'), { outcome: 'failed' });
          return this.wecomChannels.wecomSendText(row.target, String(row.content?.text ?? ''), platformMessageKey(row.channel, row.kind, row.dedup_key, row.target));
        },
      },
      feishu: {
        available: () => !!this.transport,
        supports: () => true,
        send: async row => {
          if (row.kind === 'audio') {
            const synth = resolveTtsEngine(this.config!.tts, this.secretEnv());
            if (!synth) throw Object.assign(new Error('TTS 引擎未配置（tts.engine=none），语音行无法投递。'), { outcome: 'failed' });
            const ogg = await synth(String(row.content?.text ?? '')).catch(error => { throw Object.assign(new Error(`语音合成失败：${(error as Error).message}`), { outcome: 'failed' }); });
            return sendLarkAudioMessage(cliOptions(this.config!, this.located('lark').path, 120_000), row.target, ogg, row.dedup_key, async () => {
              const hold = await checkDeliveryHold(() => this.planResults.beforeSend(row));
              if (hold) throw new DeliveryHeld(hold);
            });
          }
          return row.kind === 'card'
            ? this.transport!.sendCard(row.target, row.content, platformMessageKey(row.channel, row.kind, row.dedup_key, row.target))
            : this.transport!.sendText(row.target, String(row.content?.text ?? ''), platformMessageKey(row.channel, row.kind, row.dedup_key, row.target));
        },
      },
    },
  });

  private readonly taskLifecycle = new TaskLifecycle({
    repo: () => this.repos!.tasks,
    createChannel: () => this.config!.todoChannel,
    adapters: {
      feishu: {
        create: (item, args) => this.feishu.taskCreate(item, args),
        update: (item, task, args) => this.feishu.taskUpdate(item, { ...args, taskId: task.id }),
        complete: (item, task) => this.feishu.taskComplete(item, task),
        refresh: task => this.feishu.refreshTask(task),
      },
      wecom: {
        create: (item, args) => this.wecomChannels.wecomTaskCreate(item, args),
        update: async () => { throw new Error('旧投影请先经登记来源核验，再修改原企微待办。'); },
        complete: (item, task) => this.wecomChannels.wecomTaskFinish(item, task),
        refresh: task => this.wecomChannels.refreshWecomTaskFromRemote(task),
        cancel: (item, task, reason) => this.wecomChannels.wecomTaskDelete(item, task, reason),
      },
    },
  });

  /** Common deep-module dependency subset (F31): wired once, spread into
   *  each channel module's initializer. */
  private baseChannelDeps() {
    return {
      repos: () => this.repos!,
      config: () => this.config!,
      notifyOwner: (dedupKey: string, body: string) => this.notifyOwner(dedupKey, body),
      stagedOperation: (item: WorkItemRow, kind: string, paramsKey: string, params: Record<string, unknown>, hint?: string) => this.stagedOperation(item, kind, paramsKey, params, hint),
      stagedOperationWithId: (id: string, item: WorkItemRow, action: string, params: Record<string, unknown>) => this.stagedOperationWithId(id, item, action, params),
      failStaged: (operationId: string, error: unknown) => this.failStaged(operationId, error),
      performExternal: <T>(operationId: string, invoke: () => Promise<T>) => this.externalOperations.perform(operationId, invoke),
    };
  }

  /** Handwriting note pipeline (F29): submit→publish→review→verify→republish
   *  behind a deep module; the runtime keeps role bindings and tick loops. */
  private readonly handwriting: HandwritingPipeline = new HandwritingPipeline({
    ownerNotification: (key, body) => this.ownerNotification(key, body),
    skillParams: name => this.skillCatalog.params(name),
    ...this.baseChannelDeps(),
    cli: this.channelCli('lark'),
    workspace: () => this.workspace,
    transport: () => this.transport,
    accessSessionId: () => this.accessSessionId,
    assertLive: context => this.assertFeishuLive(context),
    trackWorkItem: item => this.trackWorkItem(item),
    roleFor: agent => this.roleFor(agent),
    reviewQueue: () => this.reviewQueue(),
    assertMaterialAccess: async noteId => { await this.checkMaterialAccess(noteId, true); },
    usage: this.usage,
    dbRef: () => this.dbRef,
  });

  /** WeCom channel module (F30): calendar/todo/notify + auth monitoring. The
   *  runtime keeps channel selection (config semantics) and role bindings. */
  private readonly wecomChannels = new WecomChannels({
    ...this.baseChannelDeps(),
    cli: this.channelCli('wecom'),
    notifySourceChanged: (sourceType, sourceId, fp) => this.notifySourceChanged(sourceType, sourceId, fp),
    gate: (key, work) => this.gate(key, work),
    stagedOperationWithId: (operationId, item, action, params) => this.stagedOperationWithId(operationId, item, action, params),
    sanitize: value => this.sanitizeDiagnostic(value),
    checkIdentity: identity => this.observeWecomIdentity(identity),
  });

  /** Feishu channel module (round-3 arch-1): lark-cli writes, projection sync
   *  and receipts behind one deep module; channel selection stays here. */
  private readonly feishu = new FeishuChannels({
    ...this.baseChannelDeps(),
    cli: this.channelCli('lark'),
    gate: (key, work) => this.gate(key, work),
    stagedOperationWithId: (operationId, item, action, params) => this.stagedOperationWithId(operationId, item, action, params),
    notifySourceChanged: (sourceType, sourceId, fp) => this.notifySourceChanged(sourceType, sourceId, fp),
    memory: () => this.memory,
    createCalendar: (item, args) => this.calendarWrite(item, 'create', args),
  });

  readonly feishuSetup = new FeishuSetup({
    read: work => this.inspectWorkspace(work),
    context: binding => {
      this.assertWorkspaceBinding(binding);
      if (!this.config || !this.repos || this.closed) throw new Error('工作区不可用。');
      const appId = this.secretValue('feishuAppId');
      return { binding, appId, config: this.config, repos: this.repos, sources: this.sourceRegistry, version: this.connectionVersion(), sourceHash: this.sourceHash,
        credentials: !!appId && !!this.secretValue('feishuAppSecret'), connected: !!this.transport,
        run: async args => (await runLarkCli({ ...this.larkOptions, timeoutMs: Math.min(this.options.cliTimeoutMs, 10_000) }, args)).data };
    },
    impact: (...args) => this.configurationImpact(...args),
    save: (...args) => this.updateWorkspaceConfig(...args),
  });

  private async feishuBindingMatches(appId: string, tenantKey: string): Promise<boolean> {
    const configured = this.secretValue('feishuAppId');
    return !!this.config?.ownerOpenId && !!this.repos && (!configured || configured === appId)
      && !await feishuBindingConflict(this.repos, this.config.ownerOpenId, appId, tenantKey);
  }

  private readonly sourceAccess = new SourceAccess({
    feishuBindingMatches: (appId, tenantKey) => this.feishuBindingMatches(appId, tenantKey),
    config: () => this.config!,
    lark: args => runLarkCli(this.larkOptions, args),
    wecom: args => this.wecomChannels.wecomRun(args),
    observeWecomIdentity: identity => this.observeWecomIdentity(identity),
  });
  readonly sourceRegistry = new SourceRegistry({
    config: () => this.config!, repo: () => this.repos!.sources,
    connectionHash: platform => this.sourceConnectionHash(platform),
    evidenceCurrent: evidence => evidence.identity?.platform !== 'wecom' || !this.wecomIdentity ||
      !this.wecomIdentity.changed && evidence.identity.ownerId === this.wecomIdentity.observed.ownerId
      && evidence.identity.authority === this.wecomIdentity.observed.authority
      && Date.parse(evidence.checkedAt) >= Math.max(new Date(this.wecomIdentity.accepted_at).getTime(), new Date(this.wecomIdentity.observed_at).getTime()),
    probe: source => {
      if (this.config!.mode !== 'feishu') throw new Error('体验模式不核验真实平台来源；切换真实接入后由本人发起检查。');
      // A platform whose CLI cannot run as given is refused before any platform call; the evidence keeps the sentence.
      this.located(source.platform === 'feishu' ? 'lark' : 'wecom');
      return this.sourceAccess.check(source);
    }, gate: (key, work) => this.gate(key, work),
  });
  private async observeWecomIdentity(identity: HealthIdentity): Promise<void> {
    const row = await this.repos!.health.observeIdentity('wecom', { ownerId: identity.ownerId, authority: identity.authority });
    this.wecomIdentity = row;
    if (row.changed) {
      this.forgetWecomAccess();
      throw new SourceError('企微真人或机器人绑定已改变；旧身份成功证据失效。请在接入卡核对原交办、待发与新身份后确认，未自动接受新绑定。');
    }
  }
  private sourceConnectionHash(platform: 'feishu' | 'wecom'): string {
    return hash(JSON.stringify(platform === 'feishu'
      ? [this.config!.mode, this.config!.larkProfile, this.config!.ownerOpenId, this.cliPath('lark'), this.transportIdentity(this.config, this.secretStore)]
      : [this.config!.mode, this.cliPath('wecom')]));
  }
  private readonly taskPlanAccess = new TaskPlanAccess({ sources: this.sourceRegistry,
    readSources: () => this.dbRef.kind !== 'sqlite' ? undefined : this.config?.mode === 'feishu' ? effectiveSources(this.config).entries : [],
    canReadDomain: (skillId, domain) => this.dbRef.kind !== 'sqlite' || skillId !== MORNING_APPLICATION
      || !!this.config?.enabledWorkers.includes(domain === 'calendar' ? 'calendar' : 'tasks'),
    owner: async channel => {
      if (this.config?.mode !== 'feishu') throw new Error('体验模式不能把飞书、企微或微信的主人设为投递身份。');
      if (channel === 'weixin') return this.weixin.notificationTarget();
      const identity = await this.sourceAccess.identity(channel);
      return { channel, target: identity.ownerId, identityKey: hash(JSON.stringify(identity)), connectionHash: this.sourceConnectionHash(channel) };
    } });
  private readonly sourceCalendarReader = new SourceCalendarReader({
    timeZone: () => this.config!.timeZone,
    lark: args => runLarkCli(this.larkOptions, args),
    wecom: args => this.wecomChannels.wecomRun(args),
  });
  readonly sourceCalendar = new SourceCalendar({
    config: () => this.config!, registry: this.sourceRegistry, projection: () => this.repos!.sourceProjection,
    read: (target, query) => this.sourceCalendarReader.read(target, query), gate: (key, work) => this.gate(key, work),
    object: (target, eventId) => this.sourceCalendarReader.object(target, eventId),
  });

  readonly connectionHealth = new ConnectionHealth({
    repo: () => this.repos!.health, outbox: () => this.repos!.outbox, config: () => this.config!, version: () => this.connectionVersion(), registry: this.sourceRegistry,
    feishu: () => this.inspectFeishuAccess(), wecom: () => this.wecomChannels.wecomCheck(), local: scope => this.checkLocalHealth(scope),
    notify: (key, body) => this.ownerNotification(key, body), silentUntil: () => this.silencePolicy.silentUntil(), gate: (key, work) => this.gate(key, work),
    sanitize: value => this.sanitizeDiagnostic(value),
  });
  readonly connectionTests = new ConnectionTests({
    repo: () => this.repos!.health, config: () => this.config!, version: () => this.connectionVersion(), registry: this.sourceRegistry,
    assertBinding: value => this.assertWorkspaceBinding(typeof value === 'string' ? value : null), gate: (key, work) => this.gate(key, work),
    wecomIdentity: () => this.sourceAccess.identity('wecom'), feishuIdentity: async () => {
      const result = await this.checkAccess();
      if (result.auth.state !== 'ok' || result.auth.applicationMatched !== true) throw new Error('飞书主人与实际应用身份尚未核验一致。');
    },
    send: async (platform, target, body, key) => platform === 'wecom'
      ? this.wecomChannels.wecomSendText(target, body, platformMessageKey(platform, 'text', key, target))
      : this.transport ? this.transport.sendText(target, body, platformMessageKey(platform, 'text', key, target)) : Promise.reject(Object.assign(new Error('飞书传输未连接。'), { outcome: 'failed' })),
    lark: args => runLarkCli(this.larkOptions, args),
    wecom: args => this.wecomChannels.wecomRun(args),
    sanitize: value => this.sanitizeDiagnostic(value),
  });
  /** What came of platform writes the ledger has no answer for (#352). */
  readonly operationReceipts = new OperationReceipts({ repos: () => this.repos!,
    checkedWorkspace: async () => this.dbRef.kind === 'sqlite' ? (await this.ontologyWorkspace()).repos : null,
    calendar: () => this.sourceCalendarWrites, reader: () => this.sourceCalendarReader,
    todo: () => this.sourceTodoWrites, todoReader: () => this.sourceTodoReader, registry: this.sourceRegistry,
    sanitize: message => this.sanitizeDiagnostic(message), inFlight: id => this.externalOperations.inFlight(id) });
  readonly sourceCalendarWrites = new SourceCalendarWrites({
    config: () => this.config!, registry: this.sourceRegistry, reader: this.sourceCalendarReader, repos: () => this.repos!, external: this.externalOperations,
    lark: args => runLarkCli(this.larkOptions, args),
    wecom: args => this.wecomChannels.wecomRun(args), gate: (key, work) => this.gate(key, work),
    mirror: async (target, observed, mode) => {
      const eventId = String(observed.locator.eventId), old = await this.repos!.calendar.findEvent(eventId);
      const calendarId = target.platform === 'wecom' ? 'wecom' : target.resource.id;
      const fingerprint = observed.active ? eventFingerprint({ event_id: eventId, summary: String(observed.body.summary), start_time: observed.startTime! }) : null;
      if (mode === 'write') await this.stopChangedMeetingPreps(eventId, fingerprint, target);
      // Legacy links retain their original ownership. A colliding native ID
      // remains available through the new object/location projection instead.
      if (old && (old.channel !== target.platform || old.calendar_id !== calendarId)) return;
      await this.repos!.calendar.upsertEvent({ event_id: eventId, calendar_id: calendarId, channel: target.platform,
        summary: String(observed.body.summary ?? ''), start_time: observed.startTime!, end_time: observed.endTime!,
        is_all_day: observed.body.allDay === true, timezone: String(observed.body.timezone ?? this.config!.timeZone),
        status: observed.active ? 'active' : 'canceled', recurring: observed.body.recurring === true, attendees: null,
        url: typeof observed.locator.url === 'string' ? observed.locator.url : null, raw: { sourceTarget: target, ...observed.locator } });
      if (old && (mode === 'recheck' || !observed.active || old.summary !== observed.body.summary || old.start_time.getTime() !== observed.startTime!.getTime())) {
        await this.notifySourceChanged('calendar', eventId, fingerprint, mode);
      }
    },
  });

  private readonly sourceTodoReader = new SourceTodoReader({
    timeZone: () => this.config!.timeZone,
    lark: args => runLarkCli(this.larkOptions, args),
    wecom: args => this.wecomChannels.wecomRun(args),
  });
  readonly sourceTodo = new SourceTodo({
    config: () => this.config!, registry: this.sourceRegistry, projection: () => this.repos!.sourceProjection,
    read: target => this.sourceTodoReader.read(target), object: (target, guid) => this.sourceTodoReader.object(target, guid),
    localTasks: () => this.repos!.tasks.all(), operation: id => this.repos!.operations.get(id), relations: () => this.repos!.operations.todoRelations(),
    projectTasks: id => this.repos!.projects.tasksOf(id), gate: (key, work) => this.gate(key, work),
  });
  readonly sourceTodoWrites = new SourceTodoWrites({
    config: () => this.config!, registry: this.sourceRegistry, todos: this.sourceTodo, reader: this.sourceTodoReader,
    repos: () => this.repos!, external: this.externalOperations,
    lark: args => runLarkCli(this.larkOptions, args),
    wecom: args => this.wecomChannels.wecomRun(args), gate: (key, work) => this.gate(key, work),
    notify: (guid, fingerprint, mode) => this.notifySourceChanged('task', guid, fingerprint, mode),
  });

  async homeSnapshot(input: Record<string, unknown> = {}): Promise<unknown> {
    if (!this.config || !this.repos) throw new Error('尚未绑定工作区。');
    if (input.workspaceBinding !== undefined) this.assertWorkspaceBinding(String(input.workspaceBinding));
    const workspaceBinding = this.workspaceBinding;
    const [calendar, todos, review, plans, runs, workPlanning] = await Promise.all([
      this.calendarSnapshot({ workspaceBinding, period: 'day', offset: 0, limit: 50 }),
      this.todoSnapshot({ workspaceBinding, status: 'open', deadline: 'all', offset: 0, limit: 50 }),
      this.reviewQueue(),
      this.taskPlans.summary({ workspaceBinding }),
      this.runHistory.summary({ workspaceBinding }),
      this.planningResult(this.workPlanning.snapshot()),
    ]);
    return { calendar, todos, review, plans, runs, workPlanning, observedAt: new Date().toISOString(), workspaceBinding };
  }

  async todoSnapshot(input: Record<string, unknown> = {}): Promise<unknown> {
    if (!this.config || !this.repos) throw new Error('尚未绑定工作区。');
    if (input.workspaceBinding !== undefined) this.assertWorkspaceBinding(String(input.workspaceBinding));
    return this.panelSource(input, 'todo_history');
  }

  async verifyTodos(input: Record<string, unknown>): Promise<unknown> {
    return this.executions.run(async () => {
      this.assertWorkspaceBinding(typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null);
      if (!this.config || !this.repos) throw new Error('尚未绑定工作区。');
      return this.panelSource(input, 'todo_verify');
    });
  }

  async checkSource(input: Record<string, unknown>): Promise<unknown> {
    return this.executions.run(async () => {
      this.assertWorkspaceBinding(typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null);
      if (!this.config || !this.repos) throw new Error('尚未绑定工作区。');
      await this.sourceRegistry.check(String(input.sourceId ?? ''));
      return this.sourceRegistry.list();
    });
  }

  async sourcesSnapshot(input: Record<string, unknown> = {}): Promise<unknown> {
    if (!this.config || !this.repos) throw new Error('尚未绑定工作区。');
    if (input.workspaceBinding !== undefined) this.assertWorkspaceBinding(String(input.workspaceBinding));
    return { ...await this.sourceRegistry.list(), configHash: sourceConfigurationFingerprint(effectiveSources(this.config)), workspaceBinding: this.workspaceBinding };
  }

  private calendarPanelRange(input: Record<string, unknown>): Record<string, unknown> {
    if (input.from !== undefined || input.to !== undefined) return input;
    const zone = this.config!.timeZone, day = localDay(input.date ? String(input.date) : new Date(), zone);
    const period = String(input.period ?? 'day');
    if (!['day', 'morning', 'afternoon', 'evening'].includes(period)) throw new Error('日程时段筛选无效。');
    const noon = localInstant(day.date, '12:00:00', zone), evening = localInstant(day.date, '18:00:00', zone);
    return { ...input, from: (period === 'afternoon' ? noon : period === 'evening' ? evening : day.from).toISOString(),
      to: (period === 'morning' ? noon : period === 'afternoon' ? evening : day.to).toISOString() };
  }

  private async panelSource(input: Record<string, unknown>, action: keyof typeof panelSourceActions, request?: { ref: unknown }) {
    const query = async () => {
      const rows = action === 'todo_history' || action === 'todo_verify'
        ? await this.sourceTodo.query(input, action === 'todo_verify')
        : await this.sourceCalendar.query(this.calendarPanelRange(input), action === 'calendar_verify');
      return { ...rows, workspaceBinding: this.workspaceBinding };
    };
    if (this.dbRef.kind !== 'sqlite') return query();
    const binding = this.workspaceBinding, { workspaceId } = await this.ontologyWorkspace();
    return actOnObject({ workspaceId, role: 'local-panel', check: async () => this.assertWorkspaceBinding(binding), run: query },
      action, request ? request.ref : { workspaceId, kind: 'workspace', id: workspaceId }, input);
  }

  async calendarSnapshot(input: Record<string, unknown> = {}): Promise<unknown> {
    if (!this.config || !this.repos) throw new Error('尚未绑定工作区。');
    if (input.workspaceBinding !== undefined) this.assertWorkspaceBinding(String(input.workspaceBinding));
    return this.panelSource(input, 'calendar_history');
  }

  async verifyCalendar(input: Record<string, unknown>): Promise<unknown> {
    return this.executions.run(async () => {
      this.assertWorkspaceBinding(typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null);
      if (!this.config || !this.repos) throw new Error('尚未绑定工作区。');
      return this.panelSource(input, 'calendar_verify');
    });
  }

  /** Reminder routing (round-3 arch-8): the F45 delegated-vs-ledger decision
   *  lives beside the ledger engine; the role table stays declarative. The
   *  ledger reference resolves lazily because repos bind at workspace load. */
  private readonly reminderRouter = new ReminderRouter({
    config: () => this.config!,
    repos: () => this.repos!,
    calendarWrite: (item, kind, args, operationId) => this.calendarWrite(item, kind, args, operationId),
    bindCalendar: args => this.sourceCalendarWrites.target(args),
    gate: (key, work) => this.gate(key, work),
    ledger: () => this.reminders!,
  });

  /** F40（spec 2.11）：任务 skill 目录——构造器里接宿主 registry 并注册内置件。 */
  private readonly skillCatalog: SkillCatalog;
  readonly skillManagement: SkillManagement;
  readonly skillPackages: SkillPackages;
  readonly skillRuns: SkillRuns;
  readonly taskPlans: TaskPlanService;
  readonly applications: SkillApplications;
  private readonly planConversation: PlanConversation;
  private readonly projectConversation = new ProjectConversation();

  projectWorkspace(input: Record<string, unknown>, agent: DshAgent) {
    return this.executions.run(() => this.gate('project:' + agent.id, async () => {
      if (this.dbRef.kind !== 'sqlite' || !this.workspaceBinding || this.roleFor(agent) !== 'local-robot'
        || this.localSessionId !== agent.id) throw new Error('请在当前工作区的电脑端24私助本人会话中核对项目。');
      const context = await this.ontologyWorkspace();
      return this.projectConversation.run({
        ...context, registry: this.sourceRegistry, canRead: source => this.mayReadMaterial(source),
        binding: this.workspaceBinding, sessionId: agent.id, authority: this.planConversationAuthority(),
        ownerInput: () => this.captureOwnerInput(agent),
        withMaterial: (id, work) => this.handwriting.withCurrentMaterial(id, work),
        tasks: id => readProjectTasks({ repos: context.repos, registry: this.sourceRegistry, todos: this.sourceTodo }, id),
      }, input);
    }));
  }

  private readonly desktopConversation: DesktopConversation;
  private readonly independentRead = new WecomIndependentRead();

  // Only saved, read-only progress uses this narrower version. Every pending
  // confirmation still checks the full binding, config and live actor.
  private wecomReadContext() {
    const { timeZone } = this.config!;
    const version = hash(JSON.stringify([this.backupWorkspaceId, this.localSessionId, timeZone, this.cliPath('wecom')]));
    return { health:this.repos!.health, sessionId:this.localSessionId!, sources:effectiveSources(this.config!).entries, timeZone, version };
  }

  async wecomReadStatus() {
    if (!this.config || !this.localSessionId || !this.repos || this.dbRef.kind !== 'sqlite') return wecomReadStatus();
    return wecomReadStatus(this.wecomReadContext());
  }

  async desktopWorkspace(input: Record<string, unknown>, agent?: DshAgent) {
    const sessionId = this.localSessionId;
    const binding = agent ? this.workspaceBinding : typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null;
    return this.executions.run(() => this.gate('desktop:' + sessionId, async () => {
      this.assertWorkspaceBinding(binding);
      const workspaceId = this.backupWorkspaceId;
      if (!binding || !workspaceId || !sessionId || this.dbRef.kind !== 'sqlite' || !this.config)
        throw new Error('请先在电脑端绑定本地工作区。');
      const current = () => taskPlanFingerprint([this.planConversationAuthority(), this.sourceHash, this.connectionVersion()]);
      const authority = current(), { ownerOpenId: owner, timeZone } = this.config;
      const active = () => {
        this.assertWorkspaceBinding(binding);
        if (sessionId !== this.localSessionId || workspaceId !== this.backupWorkspaceId || authority !== current()
            || this.config?.timeZone !== timeZone || agent && (agent.id !== sessionId || this.roleFor(agent) !== 'local-robot'))
          throw new Error('原工作区、身份或授权已变化，请重新核对后再办理。');
      };
      active();
      const sources = effectiveSources(this.config);
      const destinations = this.config.mode === 'feishu' ? sources.entries
        .filter(row => row.enabled && row.access === 'readwrite')
        .map(({ id, name, domain, platform }) => ({ id, name, domain, platform })) : [];
      const scope = { workspaceId, sessionId, owner, db: this.dbRef, authority, timeZone, destinations, meetingDurationMinutes: sources.meetingDurationMinutes,
        defaults: draftDefaults(this.config.preferences, sources), notify:this.config.preferences?.notify ?? 'none' as const,
        planSessionId: this.accessSessionId ?? undefined, active };
      const proofsFor = (state: Awaited<ReturnType<typeof desktopRead>>) =>
        goalProofs(this.repos!.health, scope, state.items, { sample: this.connectionVersion(),
          voice: morningVoice(this.config!.tts, !!this.secretValue('volcTtsKey')).fingerprint });
      const readWecom = (message?: { id: string; text: string }) => this.independentRead.run({
        ...scope, ...this.wecomReadContext(), requirement:input => this.desktopConversation.readRequirement(scope, input),
        ownerIdentity: () => this.wecomChannels.wecomOwnerUserid(true),
        observe: identity => this.observeWecomIdentity(identity),
        run: args => this.wecomChannels.wecomRun(args),
      }, input, message);
      if (agent) {
        const proof = await this.captureOwnerInput(agent);
        if (proof?.kind !== 'session' || proof.messages.length !== 1 || proof.sourceId !== sessionId)
          throw new Error('请在当前电脑端会话单独说出要处理的事。');
        if (String(input.action).startsWith('desktop_wecom_')) return readWecom(proof.messages[0]!);
        const result = await this.desktopConversation.run(scope, input, proof.messages[0]!);
        if (input.action !== 'desktop_list' && input.action !== 'desktop_goal' && !('goalPreview' in result)) return result;
        // Match the panel's passive evidence. Never ask a connector to sign
        // in or run a probe just to answer a question about current status.
        const { readAt, proofs, connectors, connectorPackages, components, sources, changed, feishuChanged, minutes, docs, samples, messages, schedules, access } =
          await this.applicationLinks(binding);
        const goalEvidence = 'state' in result && result.state ? await proofsFor(result.state) : {};
        active();
        return { ...result, goalProofs: goalEvidence, environment: { workspace: 'ready', storage: scope.db.kind, mode: this.config.mode },
          applications: { readAt, proofs, connectors, connectorPackages, components, sources, access,
            changed, feishuChanged, minutes, docs, samples, messages, schedules } };
      }
      if (String(input.op).startsWith('wecom_')) return readWecom();
      if (String(input.op).startsWith('morning_')) return morningPreview(this, scope, input, {
        previous: async (day, zone, targets) => visibleMorningProgress(
          await this.workPlanning.previousDay(day, zone), this.repos!, this.sourceRegistry, targets),
        verifyDelivery: delivery => this.taskPlanAccess.verifyDelivery(delivery),
        synth: () => resolveTtsEngine(this.config!.tts, this.secretEnv()),
      });
      if (input.op === 'read') {
        const state = await this.desktopConversation.read(scope);
        const wecomRead = await wecomReadStatus(this.wecomReadContext(), true);
        const goalEvidence = await proofsFor(state);
        active();
        return { ...state, wecomRead, goalProofs: goalEvidence };
      }
      if (input.op === 'preview' || input.op === 'confirm' || input.op === 'inspect') {
        const { op, id, requestId, expectedRevision, fingerprint, confirm } = input;
        if (typeof id !== 'string' || typeof requestId !== 'string' || requestId.startsWith('chat-') ||
            typeof expectedRevision !== 'number') throw new Error('请刷新后核对要办理的事项。');
        return desktopHandoff(this, scope, { op, id, workspaceBinding: binding, requestId, expectedRevision,
          locale: input.locale === 'en' ? 'en' : 'zh', fingerprint: typeof fingerprint === 'string' ? fingerprint : undefined, confirm: confirm === true });
      }
      return this.desktopConversation.run(scope, input);
    }));
  }

  async meetingWorkspace(input: Record<string, unknown>, agent?: DshAgent) {
    const sessionId = this.localSessionId;
    const binding = agent ? this.workspaceBinding : typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null;
    return this.executions.run(() => this.gate('project:' + sessionId, async () => {
      this.assertWorkspaceBinding(binding);
      const chat = !!agent;
      if (!chat && input.action === 'list' && (!sessionId || this.dbRef.kind !== 'sqlite' || !this.config?.ownerOpenId))
        return { workspaceBinding: binding, items: [] };
      if (!sessionId || this.dbRef.kind !== 'sqlite' || !this.config?.ownerOpenId)
        throw new Error('请先在电脑端连接本人的工作区和日历。');
      const context = await this.ontologyWorkspace();
      const authority = this.planConversationAuthority(), timeZone = this.config.timeZone;
      const active = () => {
        this.assertWorkspaceBinding(binding);
        if (sessionId !== this.localSessionId || authority !== this.planConversationAuthority()
          || this.config?.timeZone !== timeZone || (agent && (agent.id !== sessionId || this.roleFor(agent) !== 'local-robot')))
          throw new Error('请回到原工作区本人会话重新查看安排。');
      };
      active();
      const result = await projectMeeting({
        ...context, authority, timeZone, db: this.dbRef, registry: this.sourceRegistry, sessionId, active,
        enabled: this.config.enabledWorkers.includes('calendar'),
        ownerInput: agent ? () => this.captureOwnerInput(agent) : undefined,
        review: projectId => reviewProject({
          ...context, registry: this.sourceRegistry, canRead: source => this.mayReadMaterial(source),
          withMaterial: (id, work) => this.handwriting.withCurrentMaterial(id, work),
          tasks: id => readProjectTasks({ repos: context.repos, registry: this.sourceRegistry, todos: this.sourceTodo }, id),
        }, projectId),
        admit: async (row, proof, commit) => {
          const resolved = await this.ctx.sessionController.resolveAgent(sessionId);
          if ('error' in resolved || this.roleFor(resolved.agent) !== 'local-robot' || resolved.agent.id !== sessionId
            || resolved.agent.session.header.parentSession || resolved.agent.session.header.cwd !== this.workspace?.statePath)
            throw new Error('请在原工作区的电脑端本人会话中重新核对。');
          const id = projectMeetingWorkId(row.confirmationId);
          const { title, instruction, ownerInput } = await this.prepareDelegation({
            worker: 'calendar', title: '项目讨论日程',
            instruction: '本人已确认这次项目讨论。仅调用一次 pa24_work，参数为 ' + JSON.stringify({ action: row.instruction.action })
              + '。系统已固定日历和参数，不要另选来源、邀请他人或创建其他日程。按真实回执分别报告平台接收和回读结果。'
          }, resolved.agent, 'local-robot', proof);
          return this.workLifecycle.admit(() => this.dbRef.withTransaction(async tx => {
            active();
            await commit(tx);
            return context.repos.workItems.insert({ id, title, role: 'calendar', instruction, owner_input: ownerInput,
              origin: 'local', parent_session_id: sessionId, child_session_id: id, delivery: 'local:' + sessionId,
              status: 'queued' }, tx);
          }));
        },
      }, input);
      active();
      return chat ? result : { ...result, workspaceBinding: binding };
    }));
  }

  /** The only writer of a desktop worker proof. Admission and locking the
   * corresponding draft share the same durable SQLite transaction. */
  async admitDesktopWork(scope: DesktopScope, approval: DesktopApproval) {
    scope.active();
    const resolved = await this.ctx.sessionController.resolveAgent(scope.sessionId);
    if ('error' in resolved || resolved.agent.id !== this.localSessionId || this.roleFor(resolved.agent) !== 'local-robot'
      || resolved.agent.session.header.parentSession || resolved.agent.session.header.cwd !== this.workspace?.statePath
      || this.dbRef !== scope.db || !this.repos) throw new Error('请回到当前工作区的电脑端本人会话确认。');
    const role = desktopRole(approval), id = desktopWorkId(approval), repos = this.repos;
    const proof = desktopOwnerInput(approval, this.planConversationAuthority());
    const { title, instruction } = await this.prepareDelegation({
      worker: role, title: role === 'tasks' ? '同步待办' : '同步日程',
      instruction: '仅调用一次 pa24_work，参数为 ' + JSON.stringify({ action: desktopAction(approval) })
        + '。本人已确认唯一对象和来源，不得添加参数、另行委派或邀请他人。根据真实回执报告平台受理与回读结果。',
    }, resolved.agent, 'local-robot', proof);
    return this.workLifecycle.admit(async () => {
      await desktopBind(scope, { expectedRevision: approval.revision, requestId: approval.requestId, id: approval.itemId, workId: id },
        async tx => {
          scope.active();
          if (!this.sourceRegistry.isOriginalConnection(approval.target) || proof.authority !== this.planConversationAuthority()
            || !this.config?.enabledWorkers.includes(role)) throw new Error('来源或工作区授权已变化，请重新确认。');
          await repos.workItems.insert({ id, title, instruction, role, owner_input: proof, origin: 'local',
            parent_session_id: scope.sessionId, child_session_id: id, delivery: 'local:' + scope.sessionId, status: 'queued' }, tx);
        });
      return (await repos.workItems.get(id))!;
    });
  }

  private readonly setupConversation = new SetupConversation(this, {
    context: () => {
      if (!this.workspaceBinding || !this.config || !this.repos) throw new Error('尚未绑定工作区。');
      return { binding: this.workspaceBinding, sourceHash: this.sourceHash, configVersion: this.connectionVersion(), authority: this.planConversationAuthority() };
    },
    owner: agent => this.captureOwnerInput(agent),
    identity: channel => this.sourceAccess.identity(channel),
  });

  setupWorkspace(input: Record<string, unknown>, agent: DshAgent) {
    return this.gate('setup:' + agent.id, () => this.setupConversation.run(input, agent));
  }
  readonly runHistory: RunHistory;
  readonly planEngine: TaskPlanEngine;
  private readonly planResults: PlanResults;

  /** Recurring-digest & daily-planning service (F32): plans/build/render/
   *  delivery; F19 voice + F40/F41 skill tracks extend here. The runtime
   *  keeps role bindings, the follow-up tick and channel selection. */
  private readonly workPlanning = new WorkPlanning({
    repo: () => this.repos!.workPlanning, timeZone: () => this.config!.timeZone,
    todos: () => this.sourceTodo.query({ status: 'all', deadline: 'all' }, true, false),
    calendar: args => this.sourceCalendar.all(args),
    work: () => this.repos!.workItems.forPlanning(1000),
    hiddenItems: items => hiddenPlanningItems(this.repos!, this.sourceRegistry, items),
    waiting: () => this.repos!.waiting.list('waiting'),
    bufferMinutes: () => this.digest.preferenceBufferMinutes(),
    isBackground: async id => (await this.repos!.digests.workSource(id))?.kind === 'schedule',
    ownerInput: item => this.adoptedOwnerInput(item),
  });
  private async adoptedOwnerInput(item: WorkItemRow): Promise<WorkOwnerInput | null> {
    if (!item.execution_id || !item.active_worker_run_id) return null;
    const input = (await this.repos!.workerRuns.inputs(item.active_worker_run_id)).find(row => row.execution_id === item.execution_id);
    return input?.status === 'adopted' ? input.scope.ownerInput ?? null : null;
  }
  private planConversationAuthority(sessionId?: string) {
    const remote = sessionId ? this.weixin.remote(sessionId) : null;
    return taskPlanFingerprint([this.workspaceBinding, this.config?.ownerOpenId, this.config?.mode, this.config?.larkProfile, this.config?.notifyChannel,
      ...(remote ? [remote.workspace_id, weixinIdentity(remote), remote.state, remote.enabled] : [])]);
  }
  // Native tools require lossless JSON; ledger rows and source facts contain Dates.
  private async planningResult(operation: Promise<unknown>): Promise<unknown> {
    try {
      // Evidence in a saved revision requires the caller and source checks of ontologyRead.
      // This also covers previous-day snapshots and receipts returned by an idempotent replay.
      const result = await visiblePlanning(await operation, this.repos!, this.sourceRegistry);
      return JSON.parse(JSON.stringify(result, function (key, value) {
        if (key === 'observation' || key === 'outcomeEvidence' || key === 'outcomeGaps') return undefined;
        if (key === 'operationId' && this.kind === 'calendar' && this.purpose === 'schedules') return undefined;
        return value;
      }));
    }
    catch (error) {
      if (error instanceof WeixinPlanRefusal) return { status: 'rejected', businessExecuted: false, message: error.message };
      throw error;
    }
  }
  private readonly planningActions = {
    planning_context: (args: Record<string, unknown>) => this.planningResult(this.workPlanning.context(args)),
    daily_plan_save: (args: Record<string, unknown>, item: WorkItemRow) => this.planningResult(this.workPlanning.savePlan(args, item)),
    daily_review_save: (args: Record<string, unknown>, item: WorkItemRow) => this.planningResult(this.workPlanning.saveReview(args, item)),
  };
  private readonly digest: DigestService = new DigestService({
    ...this.baseChannelDeps(),
    cli: this.channelCli('lark'),
    accessSessionId: () => this.accessSessionId,
    workspace: () => this.workspace,
    startedAt: () => this.startedAt,
    reviewQueueCount: async () => Number(((await this.reviewQueue()) as { count?: number }).count ?? 0),
    memory: () => this.memory,
    nativeSchedule: () => this.nativeSchedule(),
    planChangesAvailable: () => !this.closed && !this.workspaceChanging,
    syncCalendarWindow: (calendarId, from, to) => this.syncCalendarWindow(calendarId, from, to),
    queryCalendar: args => this.sourceCalendar.all(args),
    recordTaskReadScope: tasks => this.dbRef.kind === 'sqlite'
      ? readDigestTasks({ repos: this.repos!, registry: this.sourceRegistry, todos: this.sourceTodo }, tasks)
      : this.sourceTodo.recordLocalReadScope(tasks),
    bindCalendar: args => this.sourceCalendarWrites.target(args),
    calendarWrite: (item, kind, args, operationId) => this.calendarWrite(item, kind, args, operationId),
    inspectNoteTrust: (noteId, versionId) => this.handwriting.inspectTrust(noteId, versionId),
    ownerNotification: (key, report) => this.ownerNotification(key, report),
    waitingFollowups: () => this.waitingFollowups,
    skillCatalog: () => this.skillCatalog,
  });

  /** Panel surface (digest.supervise action): stable runtime face (F32). */
  async superviseDigests(graceMs?: number): Promise<unknown> {
    return this.executions.run(async () => {
      return this.digest.superviseDigests(graceMs);
    });
  }

  async digestPlans(): Promise<unknown> {
    return this.executions.run(async () => {
      if (!this.repos) return { plans: [], skills: await this.skillCatalog.list() };
      return { ...((await this.digest.digestList()) as Record<string, unknown>), skills: await this.skillCatalog.list() };
    });
  }

  /** F40（spec 2.11）：面板三动作——改时间/换 skill/立即运行一次。 */
  async digestReschedule(args: Record<string, unknown>): Promise<unknown> {
    return this.executions.run(async () => {
      return this.digest.digestControl({ ...args, op: 'adjust' });
    });
  }

  async digestSetSkill(args: Record<string, unknown>): Promise<unknown> {
    return this.executions.run(async () => {
      return this.digest.digestControl({ ...args, op: 'skill' });
    });
  }

  async digestSetVoice(args: Record<string, unknown>): Promise<unknown> {
    return this.executions.run(async () => {
      return this.digest.digestControl({ ...args, op: 'voice', voice: args.voice !== false });
    });
  }

  async digestRunNow(planId: string): Promise<unknown> {
    return this.executions.run(async () => {
      return this.digest.digestRunNow(planId);
    });
  }
  private outboxSending = false;
  /** 最近一次 tts.probe 结果（健康面只读缓存，不做子进程探测）。 */
  private ttsProbeCache: { at: string; result: TtsReadiness } | null = null;
  private noteVerifying = false;
  closed = false;
  startedAt: string | null = null;
  startupError: HostStartupError | null = null;
  private readonly lifetime = new AbortController();

  constructor(ctx: DshContext, options: RuntimeOptions) {
    this.ctx = ctx;
    this.options = options;
    // #306: on a host line that ships the official connectors the vendor CLIs
    // come from them; the row's explicit paths stay an override.
    // The row's values are read on each lookup: they may be edited after the runtime was built.
    const profile = ctx.get('profileContext') as ProfileContextService | null;
    // Read once, here: the CLI account service is a row of the host's base bundle, there before any plugin row applies.
    this.officialConnectors = hasOfficialConnectors(ctx);
    this.vendorClis = new VendorClis({
      get lark() { return options.larkCliBin; },
      get wecom() { return options.wecomCliBin; },
      get resolvePackage() { return options.cliResolver; },
      officialConnectors: this.officialConnectors,
      profile: profile?.name,
      // Packages installed into the profile resolve from the profile, wherever this plugin's own files live.
      anchor: profile?.dir ? join(profile.dir, 'package.json') : undefined,
    });
    this.weixin = new WeixinAccess({ host: ctx, request: options.weixinRequest,
      context: () => this.workspace && this.workspaceBinding && this.backupWorkspaceId && this.repos
        ? { workspaceId: this.backupWorkspaceId, hostWorkspaceId: this.workspace.id, workspacePath: this.workspace.statePath,
          binding: this.workspaceBinding, repo: this.repos.weixin, outbox: this.repos.outbox } : null,
      available: () => !this.closed && !this.workspaceChanging,
      execute: work => this.executions.detached(() => this.executions.run(work)), received: () => this.kickDispatcher() });
    this.skillPackages = new SkillPackages({
      context: () => this.workspace && this.workspaceBinding && this.repos?.skills
        ? { cwd: this.workspace.statePath, binding: this.workspaceBinding, repo: this.repos.skills } : null,
      registry: hostSkillRegistry(ctx),
      plans: () => this.repos ? this.repos.digests.listPlans() : Promise.resolve([]),
      pausePlan: async id => {
        const plan = await this.repos!.digests.getPlan(id);
        if (plan && (plan.status === 'active' || plan.lifecycle)) {
          const result = await this.digest.plans.stop(id, 'paused');
          if (result.warning) throw new Error(result.warning);
        }
      },
      check: async (def, pkg) => {
        const problems: string[] = [];
        try {
          const contract = skillContract(def);
          problems.push(...await skillRequirements(def, pkg));
          if (def.metadata?.track === 'template') this.digest.checkTemplate(def);
          if (def.metadata?.track !== undefined && !['agent', 'template'].includes(String(def.metadata.track))) problems.push('执行轨须为 agent 或 template。');
          if (def.metadata?.track !== 'template' && !['worker-persona', 'setup'].includes(String(def.metadata?.kind)) && !contract) problems.push('启用任务前请填写参数、预期结果和完成标准（metadata.pa24）。');
          if (contract?.mode === 'business') assertToolDeclaration(def.metadata, ['pa24_work', 'pa24_memory', 'pa24_run'], def.name);
          if (contract?.mode === 'local') {
            if (Array.isArray(def.metadata?.tools) && def.metadata.tools.includes('ask_user_question')) problems.push('受管 Skill 的等待请声明并使用 pa24_run，不使用临时的 ask_user_question；这样补充、重启和计时始终归原运行。');
            const sessionId = await this.openLocalSession();
            const resolved = await this.ctx.sessionController.resolveAgent(sessionId);
            if ('error' in resolved) throw resolved.error;
            const tools = agentToolNames(resolved.agent);
            assertToolDeclaration(def.metadata, tools, def.name);
          }
        } catch (error) { problems.push((error as Error).message); }
        return problems;
      },
    });
    this.skillCatalog = new SkillCatalog(hostSkillRegistry(ctx), () => this.workspace?.statePath ?? null, file => {
      try {
        // F43：随包指南单一来源；读失败＝不注册该向导 skill（安全降级）。
        return readFileSync(new URL(`../${file}`, import.meta.url), 'utf8') ?? null;
      } catch {
        return null;
      }
    }, name => this.skillPackages.resolveName(name));
    this.skillCatalog.registerBuiltins();
    this.skillManagement = new SkillManagement({
      registry: hostSkillRegistry(ctx),
      builtins: () => this.skillCatalog.builtinAll(),
      context: () => ({
        cwd: this.workspace?.statePath ?? null,
        binding: this.workspaceBinding,
        enabled: this.config?.enabledWorkers.includes('skill') ?? false,
        allowed: this.config?.extraBusinessSkills ?? [],
      }),
      plans: () => this.repos ? this.repos.digests.listPlans() : Promise.resolve([]),
      packages: this.skillPackages,
    });
    this.skillRuns = new SkillRuns({
      budget: this.modelBudgets, host: ctx, packages: this.skillPackages, management: this.skillManagement,
      maxWorkers: () => this.config?.maxWorkers ?? 2,
      context: () => this.workspace && this.workspaceBinding && this.repos
        ? { cwd: this.workspace.statePath, binding: this.workspaceBinding, repos: this.repos, registry: this.sourceRegistry } : null,
      closing: () => this.closed,
      sourceSession: () => this.openLocalSession(),
      tools: async mode => {
        if (mode === 'business') return ['pa24_work', 'pa24_memory', 'pa24_run'];
        const resolved = await ctx.sessionController.resolveAgent(await this.openLocalSession());
        if ('error' in resolved) throw resolved.error;
        return agentToolNames(resolved.agent);
      },
      permissionHash: authorization => this.skillPermissionHash(authorization),
      authorizePlan: (configuration, skill, previous) => this.taskPlanAccess.authorize(configuration, skill, previous),
      verifyPlan: async run => {
        const authorization = run.snapshot.plan!.authorization;
        if (this.dbRef.kind === 'sqlite') await assertPlanRun(this.repos!, run, this.workspace!.statePath, this.accessSessionId);
        try {
          const prior = this.dbRef.kind === 'sqlite' ? (await this.repos!.skillRuns.get(run.id))?.read_scope : undefined;
          await this.taskPlanAccess.verifyForRun(authorization, prior);
        } catch (error) {
          const plan = await this.repos!.taskPlans.get(run.snapshot.plan!.id);
          const old = planAuthorizationScope(run.snapshot.plan!.authorization), current = plan?.task_authorization && planAuthorizationScope(plan.task_authorization);
          if (plan && current && taskPlanFingerprint([current.targets, current.readTargets, current.delivery]) === taskPlanFingerprint([old.targets, old.readTargets, old.delivery])) {
            await this.repos!.taskPlans.block(plan.id, { key: 'preflight', kind: 'authorization', reason: (error as Error).message }, plan.revision);
          }
          throw error;
        }
      },
      checkBusiness: (name, actions) => {
        if (!this.config?.enabledWorkers.includes('skill') || !this.config.extraBusinessSkills.includes(name)) throw new Error('此 Skill 的业务 Worker 或工作区放行范围尚未启用。');
        for (const action of actions) this.skillBusinessAction(action);
      },
      startBusiness: async (run, content) => {
        const item = await this.repos!.workItems.get(run.work_item_id);
        if (!item || item.child_session_id !== run.session_id) throw new Error('运行与助理交办的真实子会话关联不符。');
        const executing = await this.repos!.workItems.beginExecution(item, run.workspace_path, 'start');
        this.trackWorkItem(executing);
        return this.startWorker(executing, content, run.snapshot.plan ? 'caller' : 'parent');
      },
      template: (def, parameters, run) => this.capturePlanReads(run, () => this.digest.manualTemplate(def, parameters, run?.snapshot.plan)),
      checkTemplate: def => this.digest.checkTemplate(def),
      lease: work => this.executions.run(work), control: work => this.executions.control(work), detached: work => this.executions.detached(work),
      diagnostic: (id, phase, error) => this.runHistory.capture(id, phase, error),
      // Only work the isolated entry accepted has an owner waiting for a Skill run's result (#350).
      resultDelivery: async (run, status, text, tx) => {
        const item = await this.repos!.workItems.get(run.work_item_id);
        const message = item && dispatchedResult(item, { failed: status !== 'completed', output: text, key: `workitem:${item.id}:result:run:${run.id}` });
        if (message) for (const row of Array.isArray(message) ? message : [message]) await enqueueOutbox(tx, row);
      },
    });
    const planContext = () => this.workspace && this.workspaceBinding && this.repos && this.config && this.accessSessionId
      ? { cwd: this.workspace.statePath, binding: this.workspaceBinding, sessionId: this.accessSessionId, timeZone: this.config.timeZone, repos: this.repos,
        diagnosticRetentionDays: this.config.diagnosticRetentionDays,
        legacyDelivery: { channel: this.config.mode === 'demo' ? 'local' : this.config.notifyChannel,
          target: this.config.mode === 'demo' ? this.accessSessionId : this.config.notifyChannel === 'feishu' ? this.config.ownerOpenId : null,
          configurationKey: taskPlanFingerprint([this.planConversationAuthority(), this.sourceConnectionHash(this.config.notifyChannel)]) },
        newPlanChannel: this.config.preferences?.notify,
        deliveryChannel: this.config.notifyChannel === 'wecom' ? 'wecom' as const : this.config.ownerOpenId ? 'feishu' as const : 'none' as const } : null;
    this.taskPlans = new TaskPlanService({ context: planContext, skills: this.skillRuns, management: this.skillManagement,
      lifecycle: this.digest.plans, access: this.taskPlanAccess, gate: (key, work) => this.gate(key, work) });
    const model = requirementModel(ctx, () => this.repos && this.workspaceBinding && this.config
      ? { repos:this.repos, binding:this.workspaceBinding, config:this.config } : null);
    this.interpretRequirement = (system, input) => model(system, input, this.lifetime.signal);
    const understand = understandWith(this.interpretRequirement);
    this.desktopConversation = new DesktopConversation(understand);
    this.applications = new SkillApplications({
      understand,
      context: () => this.repos && this.workspaceBinding && this.config
        ? { repos: this.repos, binding: this.workspaceBinding, config: this.config, permission: this.skillPermissionHash() } : null,
      lease: work => this.executions.run(work), gate: (key, work) => this.gate(key, work),
      packages: this.skillPackages, management: this.skillManagement, plans: this.taskPlans, runs: this.skillRuns,
      registry: this.sourceRegistry, calendar: this.sourceCalendar, todo: this.sourceTodo, refresh: () => this.readBusinessSkills(),
    });
    this.planConversation = new PlanConversation({ plans: this.taskPlans,
      guidedMorning: (id, sessionId) => this.setupConversation.guidedMorning(id, sessionId),
      context: () => { const context = planContext(); return context ? { ...context, authority: this.planConversationAuthority() } : null; },
      sourceAuthority: async source => {
        if (source.kind !== 'weixin') return this.planConversationAuthority();
        if (!source.remoteIdentity) throw new Error('微信计划操作缺少可信入口身份。');
        const binding = await this.weixin.assertActive(source.remoteIdentity.sessionId);
        if (!sameWeixinIdentity(weixinIdentity(binding), source.remoteIdentity)) throw new Error('微信计划操作的原身份已改变。');
        return this.planConversationAuthority(binding.session_id);
      },
      businessResult: row => this.remotePlanResult(row),
      legacyBuiltin: async name => {
        if (!['digest-morning', 'digest-evening', 'digest-weekly'].includes(name)) return false;
        try { return (await this.skillCatalog.resolve(name, ['pa24_work', 'pa24_memory'])).source === 'builtin'; }
        catch { return false; }
      },
      customPreview: input => this.digest.customPlanPreview(input, planContext()?.legacyDelivery),
      customCreate: (input, fingerprint) => this.digest.customPlanCreate(input, planContext()?.legacyDelivery, fingerprint),
      ownerInput: item => this.adoptedOwnerInput(item), legacyControl: input => this.digest.digestControl(input), gate: (key, work) => this.gate(key, work) });
    this.planEngine = new TaskPlanEngine({ context: planContext, skills: this.skillRuns, access: this.taskPlanAccess,
      permissionHash: authorization => this.skillPermissionHash(authorization) });
    this.planResults = new PlanResults({ repos: () => this.repos!, access: this.taskPlanAccess,
      silence: { prepare: () => this.prepareSilence(), silentUntil: () => this.silencePolicy.silentUntil() }, binding: () => this.workspaceBinding,
      // #315: a stand-in row goes to the configured Feishu owner, the recipient `ownerNotification` uses;
      // the row's own pre-send check resolves the live identity.
      fallbackTarget: async () => this.config?.ownerOpenId ?? null });
    this.runHistory = new RunHistory({ context: planContext, skills: this.skillRuns, receipts: this.operationReceipts,
      secretValues: () => [
        ...SECRET_KEYS.map(key => resolveSecret(secretRefs(this.config)[key], this.env, this.secretStore, key)),
        ...Object.entries(this.secretEnv()).filter(([key, value]) => /SECRET|TOKEN|PASSWORD|API_KEY|DSN/i.test(key) && typeof value === 'string').map(([, value]) => value!),
      ] });
    this.env = options.env ?? process.env;
    this.registerBuiltInRoles();
    this.builtInRoles = this.roles.list();
  }

  private skillPermissionHash(authorization?: TaskPlanAuthorization): string {
    return skillHash(JSON.stringify(this.config ? [this.config.ownerOpenId, this.config.mode, this.config.larkProfile,
      authorization ? [] : this.config.extraLocalTools, this.config.enabledWorkers, this.config.extraBusinessSkills,
      ...(authorization ? [] : [this.config.calendarChannel, this.config.todoChannel])] : null));
  }

  private capturePlanReads<T>(run: SkillRunRow | undefined, work: () => Promise<T>): Promise<T> {
    const repos = this.repos!;
    if (!run?.snapshot.plan) return work();
    const allowed = this.taskPlanAccess.readLimit(run.snapshot.plan.authorization);
    return captureBusinessReads(work, scope => repos.skillRuns.recordReadScope(run.id, scope), allowed);
  }

  async planStep(agent: DshAgent, messages: RunInput[], next: () => Promise<{ kind: 'reject' } | { kind: 'enter'; messages: RunInput[] }>) {
    if (this.weixin.remote(agent.id)) {
      try {
        await this.assertCall(agent);
        for (const message of messages) {
          if (message.source?.kind === 'agent-instructions') continue;
          if (message.source?.kind === 'user' && typeof message.source.rpcId === 'string') {
            const row = await this.repos!.inbox.forRequest(message.source.rpcId, agent.id);
            if (row?.source === 'weixin' && row.status === 'admitted' && row.binding_generation === this.weixin.remote(agent.id)?.generation) continue;
          }
          if (message.source?.kind === 'agent-message' && typeof message.source.senderSessionId === 'string') {
            const work = this.workItemByChild.get(message.source.senderSessionId);
            if (work?.parent_session_id === agent.id && work.origin === 'weixin') continue;
          }
          return { kind: 'reject' as const };
        }
        return next();
      } catch { return { kind: 'reject' as const }; }
    }
    if (agent.id !== this.accessSessionId) return next();
    try {
      return await this.executions.run(async () => {
        const replacements = await this.planEngine.consume(messages, agent.id);
        if (!replacements.size) return next();
        const filter = (values: RunInput[]) => values.flatMap(message => {
          const replacement = replacements.has(message.id) ? replacements.get(message.id) : message;
          return replacement ? [replacement] : [];
        });
        if (!filter(messages).some(message => message.source?.kind !== 'agent-instructions')) return { kind: 'reject' as const };
        const decision = await next();
        return decision.kind === 'enter' ? { ...decision, messages: filter(decision.messages) } : decision;
      });
    } catch (error) {
      console.warn(`[pa24] 定时输入尚未完成准入，将从原生记录核对：${(error as Error).message}`);
      return { kind: 'reject' as const };
    }
  }

  async changeSkill(input: Record<string, unknown>): Promise<unknown> {
    return this.executions.run(async () => {
      const copied = typeof input.copyFrom === 'string' && input.copyFrom.startsWith('managed:')
        ? () => this.skillPackages.capture(input.copyFrom, String(input.versionId ?? ''), input.workspaceBinding)
        : input.copyFrom ? () => this.skillManagement.capture(input.copyFrom, input.fingerprint, input.workspaceBinding) : undefined;
      const changed = await this.skillPackages.change(input, copied);
      await this.readBusinessSkills();
      return changed;
    });
  }

  async runSkill(input: Record<string, unknown>): Promise<unknown> {
    if (input.op === 'stop') return this.executions.control(() => this.skillRuns.stop(input));
    return this.executions.run<unknown>(() => ['resume', 'recheck'].includes(String(input.op)) ? this.skillRuns.resume(input) : input.op === 'review' ? this.skillRuns.review(input) : this.skillRuns.start(input));
  }
  async changeTaskPlan(input: Record<string, unknown>): Promise<unknown> {
    return this.executions.run<unknown>(async () => {
      const result = input.op === 'run' ? await this.planEngine.runNow(input) : await this.taskPlans.change(input);
      if (input.op === 'migrate') this.planEngine.invalidateRecovery();
      return result;
    });
  }
  async changePlanDelivery(input: Record<string, unknown>): Promise<unknown> {
    return this.executions.run(() => this.planResults.change(input));
  }

  private skillBusinessAction(action: string): WorkerActionHandler {
    if (action === 'accepted_item_evidence') throw new Error('核对采纳项只对获准的日程编排 Worker 开放。');
    if (['skill_run', 'skill_resource', 'skill_wait'].includes(action)) throw new Error('运行控制与资源读取不作为额外业务动作授权。');
    const matches = this.roles.list().filter(role => role.id !== 'skill' && role.available && this.config?.enabledWorkers.includes(role.id) && Object.hasOwn(role.actions, action));
    const handlers = [...new Set(matches.map(role => role.actions[action]!))];
    if (handlers.length !== 1) throw new Error(`业务动作未获准或执行职责不唯一：${action}`);
    return handlers[0]!;
  }

  /** Built-in, auditable action implementations a registered role may bind (P44). */
  private readonly builtInActions: Record<string, WorkerActionHandler> = {
    digest_summarize: async (args, item) => {
      const topic = text(args.topic, 200);
      const content = text(args.content, 60000);
      const source = text(args.source ?? `资料摘要事项 ${item.id}`, 500);
      const summary = content.length > 400 ? `${content.slice(0, 400)}…（共 ${content.length} 字，已入库）` : content;
      const memo = await this.repos!.memos.insert({
        id: `digest:${item.id}:${hash(summary).slice(0, 12)}`,
        work_item_id: item.id,
        topic,
        content: summary,
        doc_url: null,
        doc_id: null,
        doc_revision: null,
        source,
        occurred_on: new Date().toISOString().slice(0, 10),
      });
      await this.repos!.workItems.update(item.id, { result_ref: { memoId: memo.id, operationId: `digest:${item.id}` } });
      return { memoId: memo.id, topic, message: '资料摘要已保存入业务账本，可按主题检索。' };
    },
  };

  private registerBuiltInRoles(): void {
    this.roles.register({
      id: 'tasks',
      name: '待办管理',
      persona: SKILL_SOURCED_PERSONA_PLACEHOLDER,
      brief: WORKER_PROMPTS.tasks.brief,
      available: true,
      actions: {
        task_create: async (args, item, _runtime, guard) => this.taskCreate(item, args, guard),
        task_update: async (args, item, _runtime, guard) => this.taskUpdate(item, args, guard),
        task_complete: async (args, item, _runtime, guard) => this.taskComplete(item, args, guard),
        task_get: async args => this.taskGet(args),
        task_cancel: async (args, item) => this.sourceTodoWrites.write(item, 'cancel', args),
        task_list: async (args, _item, _runtime, guard) => this.taskList(args, guard),
        project_create: async (args, item) => this.projectCreate(item, args),
        project_adopt: async (args, item) => this.projectAdopt(item, args),
        project_progress: async args => this.projectProgress(args),
        outreach_send: async (args, item) => this.outreachSend(item, args),
        task_assign: async (args, item) => this.taskAssign(item, args),
        task_repeat_create: async args => this.taskRepeatCreate(args),
        task_repeat_list: async () => this.taskRepeatList(),
        task_repeat_skip: async args => this.taskRepeatSkip(args),
        task_repeat_stop: async args => this.taskRepeatStop(args),
        task_repeat_update: async args => this.taskRepeatUpdate(args),
        waiting_create: async args => this.waitingCreate(args),
        waiting_list: async args => this.waitingList(args),
        waiting_control: async args => this.waitingControl(args),
      },
    });
    this.roles.register({
      id: 'memo',
      name: '备忘整理',
      persona: SKILL_SOURCED_PERSONA_PLACEHOLDER,
      brief: WORKER_PROMPTS.memo.brief,
      available: true,
      actions: {
        memo_save: async (args, item) => this.saveMemo(item, args),
        minutes_build: async (args, item) => this.minutesBuild(item, args),
        minutes_adopt_actions: async (args, item) => this.minutesAdoptActions(item, args),
        memo_find: async args => {
          const memos = await this.repos!.memos.search({
            topic: args.topic ? text(args.topic, 200) : undefined,
            query: args.query ? text(args.query, 200) : undefined,
            from: args.from ? String(args.from) : undefined,
            to: args.to ? String(args.to) : undefined,
            limit: 20,
          });
          if (memos.length) unverifiedBusinessRead();
          return {
            count: memos.length,
            memos: memos.map(m => ({
              id: m.id,
              topic: m.topic,
              content: m.content,
              url: m.doc_url,
              source: m.source,
              // pg returns DATE columns as Date objects; tool output must stay
              // lossless JSON.
              date: m.occurred_on == null ? null : String(m.occurred_on).slice(0, 10),
            })),
          };
        },
      },
    });
    this.roles.register({
      id: 'skill',
      name: '任务 skill 执行',
      persona: SKILL_SOURCED_PERSONA_PLACEHOLDER,
      brief: WORKER_PROMPTS.skill.brief,
      available: true,
      actions: {
        // F44（spec 2.11）：载入放行面内的任务 skill 正文；越权名直接拒绝。
        // 轨判定收在 SkillCatalog.resolveForAgentRun（arch-6）：模板轨 skill
        // 在该 seam 被拒绝，调用方无法遗忘分支而烧掉模型回合。
        skill_run: async (args, item) => {
          const name = String(args.skill ?? item.skill ?? '');
          if (!item.skill || name !== item.skill) throw new Error('任务 skill 必须与该事项持久记录的委派选择一致；旧事项缺少选择时请重新委派。');
          if (!this.config?.extraBusinessSkills.includes(name)) {
            throw new Error(`任务 skill ${name || '（未指定）'} 未在 extraBusinessSkills 放行面内；请在 AGENTS.md 配置后重试。`);
          }
          const resolved = (await this.selectedWorkSkill(item))!;
          return { skill: resolved.name, track: 'agent' as const, content: resolved.content, message: '按上述任务指令执行，完成后汇报（含完成标准核对）；工具面以白名单为准，越权项如实报拒因。' };
        },
      },
    });
    this.roles.register({
      id: 'digest',
      name: '简报整理',
      persona: SKILL_SOURCED_PERSONA_PLACEHOLDER,
      brief: WORKER_PROMPTS.digest.brief,
      available: true,
      actions: {
        digest_build: async (args, item) => this.digest.digestBuild(item, args),
        digest_deliver: async (args, item) => this.digest.digestDeliver(item, args),
        ...this.planningActions,
      },
    });
    this.roles.register({
      id: 'calendar',
      name: '日程编排',
      persona: SKILL_SOURCED_PERSONA_PLACEHOLDER,
      brief: WORKER_PROMPTS.calendar.brief,
      available: true,
      actions: {
        calendar_sources: async () => this.sourceRegistry.list(),
        accepted_item_evidence: (_args, item) => this.workerPlanEvidence(item),
        ...this.planningActions,
        focus_update: (args, item) => this.planningResult(this.workPlanning.updateFocus(args, item)),
        daily_plan_confirm: (args, item) => this.planningResult(this.confirmPlanningObject(args, item)),
        calendar_query: async args => this.calendarQuery(args),
        calendar_busy: async args => this.calendarBusy(args),
        calendar_create: async (args, item, _, guard) => this.calendarWrite(item, 'create', args, guard?.operationId, guard),
        calendar_update: async (args, item, _, guard) => this.calendarWrite(item, 'update', args, guard?.operationId, guard),
        calendar_cancel: async (args, item, _, guard) => this.calendarWrite(item, 'cancel', args, guard?.operationId, guard),
        calendar_reminders: async (args, item, _, guard) => this.sourceCalendarWrites.write(item, 'reminders', args, guard?.operationId, guard),
        meeting_schedule: async (args, item) => this.meetingSchedule(item, args),
        plan_today: async args => this.digest.planToday(args),
        meeting_prep_enable: async args => this.meetingPrepEnable(args),
        meeting_prep_build: async (args, item) => this.meetingPrepBuild(item, args),
        plan_preview: async args => this.digest.planPreview(args),
        plan_adopt: async (args, item) => this.digest.planAdopt(item, args),
        overview_today: async () => this.digest.overviewToday(),
      },
    });
    this.roles.register({
      id: 'reminders',
      name: '事项提醒',
      persona: SKILL_SOURCED_PERSONA_PLACEHOLDER,
      brief: WORKER_PROMPTS.reminders.brief,
      available: true,
      actions: {
        // arch-8：F45 路由与 delegated 生命周期收进 ReminderRouter（提示语义不变）。
        reminder_create: (args, item) => this.reminderRouter.route(item, args),
        reminder_list: async () => this.reminders!.list(),
        reminder_cancel: async (args, item) => this.reminderRouter.cancel(item, String(args.ruleId ?? ''), String(args.reason ?? '')),
        // F45：delegated 行的账本侧生命周期操作如实拒绝（日历事件照常，
        // 暂停/改期在 App 内或经日历更新进行）。
        reminder_pause: async args => { await this.reminderRouter.rejectDelegated(String(args.ruleId ?? ''), '暂停'); return this.reminders!.setStatus(String(args.ruleId ?? ''), 'paused', String(args.reason ?? '')); },
        reminder_resume: async args => { await this.reminderRouter.rejectDelegated(String(args.ruleId ?? ''), '恢复'); return this.reminders!.setStatus(String(args.ruleId ?? ''), 'active', String(args.reason ?? '')); },
        reminder_skip: async args => { await this.reminderRouter.rejectDelegated(String(args.ruleId ?? ''), '跳过'); return this.reminders!.skipThis(String(args.ruleId ?? ''), String(args.reason ?? '')); },
        reminder_snooze: async args => { await this.reminderRouter.rejectDelegated(String(args.ruleId ?? ''), '稍后'); return this.reminders!.snooze(String(args.ruleId ?? ''), Number(args.seconds ?? 0), String(args.reason ?? '')); },
        reminder_status: async args => this.reminders!.occurrenceStatus(String(args.occurrenceId ?? '')),
        digest_enable: (args, item) => this.planningResult(this.planConversation.enable(args, item)),
        digest_control: (args, item) => this.planningResult(this.planConversation.control(args, item)),
        digest_list: (args, item) => this.planningResult(this.planConversation.list(args, item)),
      },
    });
    this.roles.register({
      id: 'handwriting',
      name: '手写笔记',
      persona: SKILL_SOURCED_PERSONA_PLACEHOLDER,
      brief: WORKER_PROMPTS.handwriting.brief,
      available: true,
      actions: {
        note_submit: async (args, item) => this.handwriting.noteSubmit(item, args),
        note_adopt_actions: async (args, item) => this.noteAdoptActions(item, args),
        notes_search: async args => this.notesSearch(args),
      },
    });
  }

  /** Validate and persist the complete catalogue before making it effective. */
  async registerRole(definition: WorkerRoleDefinition, actionNames: readonly string[] = []): Promise<void> {
    return this.executions.run(async () => {
      return this.gate('roles', async () => {
        if (!this.workspace) throw new Error('请先绑定工作区，再注册角色。');
        if (this.roles.hasRegistered(definition.id)) throw new Error(`角色已注册：${definition.id}。`);
        const candidate = new RoleRegistry();
        for (const role of this.roles.list()) candidate.register(role);
        candidate.register({ ...definition, actions: { ...definition.actions, ...this.roleActions(actionNames) } });
        const declared = candidate.list().filter(role => !this.builtInRoles.some(builtin => builtin.id === role.id));
        for (const role of declared) this.roleActions(Object.keys(role.actions));
        await this.writeRuntimeJson(join(this.workspace.statePath, '.24pa', 'roles.json'), declared.map(role => ({
          id: role.id, name: role.name, persona: role.persona, brief: role.brief, available: role.available, actionNames: Object.keys(role.actions),
        })));
        this.roles.replace(candidate.list());
      });
    });
  }

  private roleActions(names: readonly string[]): Record<string, WorkerActionHandler> {
    return Object.fromEntries(names.map(name => {
      const handler = this.builtInActions[name];
      if (!handler) throw new Error(`未提供该动作实现：${name}。`);
      return [name, handler];
    }));
  }

  private async prepareRoles(path: string): Promise<WorkerRoleDefinition[]> {
    const candidate = new RoleRegistry();
    for (const role of this.builtInRoles) candidate.register(role);
    let source: string;
    try { source = await readFile(join(path, '.24pa', 'roles.json'), 'utf8'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return candidate.list(); throw error; }
    const declared = JSON.parse(source);
    if (!Array.isArray(declared)) throw new Error('工作区角色目录必须为数组。');
    for (const role of declared) {
      if (candidate.hasRegistered(role.id)) throw new Error(`工作区角色重复或覆盖内置角色：${role.id}。`);
      candidate.register({ ...role, actions: this.roleActions(Array.isArray(role.actionNames) ? role.actionNames : []) });
    }
    return candidate.list();
  }

  private async writeRuntimeJson(path: string, value: unknown, options: { createOnly?: boolean } = {}): Promise<void> {
    const tmp = `${path}.${randomUUID()}.tmp`;
    await mkdir(join(path, '..'), { recursive: true });
    try {
      await writeFile(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      if (options.createOnly) await link(tmp, path);
      else await rename(tmp, path);
    }
    finally { await rm(tmp, { force: true }); }
  }

  registerRoleActions(roleId: string, actionNames: readonly string[]): void {
    const role = this.roles.get(roleId);
    if (!role) throw new Error(`角色未注册：${roleId}。`);
    this.roles.register({ ...role, actions: { ...role.actions, ...this.roleActions(actionNames) } });
  }

  /** Panel queries hold the same workspace as asynchronous business entries. */
  inspectWorkspace<T>(read: () => Promise<T>): Promise<T> { return this.executions.read(read); }

  listRoles(): { id: string; name: string; available: boolean }[] {
    return this.roles.list().map(r => ({ id: r.id, name: r.name, available: r.available }));
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.serial.then(() => {
      if (this.closed) throw new Error('24私助已停止。');
      return work();
    });
    this.serial = result.catch(() => { });
    return result;
  }

  private transition<T>(change: () => Promise<T>): Promise<T> {
    return this.enqueue(() => this.executions.transition(async () => {
      this.workspaceChanging = true;
      try { return await change(); }
      finally { this.workspaceChanging = false; }
    }));
  }

  private gate<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.sessionGates.get(key) ?? Promise.resolve();
    const result = previous.then(work, work);
    this.sessionGates.set(key, result.catch(() => { }));
    return result;
  }

  // ---- lifecycle -----------------------------------------------------------

  async start(): Promise<void> {
    await mkdir(this.options.stateDirectory, { recursive: true });
    this.lock = await acquireHostLock(this.options.stateDirectory);
    if (this.closed) {
      await this.cleanup();
      return;
    }
    const explicit = this.options.workspacePath;
    const saved = await this.readSavedWorkspace().catch(error => {
      this.configError = `读取工作区记录失败，请核对原目录：${(error as Error).message}`;
      return undefined;
    });
    // Discovery stores the canonical path. An alias, or a missing target
    // underneath one, is not evidence of a new workspace.
    const requested = explicit && saved ? await realpath(explicit).catch(() => null) : explicit;
    if (explicit && saved && !requested) {
      this.configError = '找不到指定的工作区，请先恢复原文件夹或选择正确的文件夹。';
    } else if (explicit && saved && saved.path !== requested) {
      // A moved startup path must not silently supersede a prior ledger.
      this.configError = '启动目录与原工作区不同，请先核对原目录，再选择要恢复的工作区。';
    } else if (explicit && saved === null) {
      await this.bind(explicit, true);
    } else if (saved !== undefined) {
      try {
        if (saved) await this.switchWorkspace(() => this.recoverWorkspace(saved.path, saved.preparing));
        else {
          this.firstSetup = { directory: dirname(resolve(this.options.stateDirectory)), token: randomUUID() };
          this.configError = '尚未选择24私助工作区目录；请在「24私助工作区」面板绑定。';
        }
      } catch (error) {
        // Recovery never creates a replacement for missing owner data. Keep the
        // panel available so the owner can locate/rebind the original directory.
        this.configError = `上次绑定的工作区无法恢复，请重新选择目录：${(error as Error).message}`;
      }
    }
    if (this.closed) {
      await this.cleanup();
      return;
    }
    this.dispatchTimer = setInterval(() => void this.kickDispatcher(), this.options.dispatchTickMs);
    this.outboxTimer = setInterval(() => void this.kickOutbox(), this.options.outboxTickMs);
    // Bounded polling for pending-review versions (P32): no Feishu file events
    // are subscribed, so pending candidates are re-verified at a capped cadence
    // and every check persists its result and time on the version row.
    this.noteVerifyTimer = setInterval(() => void this.noteVerifyTick(), this.options.noteVerifyTickMs);
    this.reviewReminderTimer = setInterval(() => {
      void this.reviewReminderTick();
      this.followupTick();
    }, this.options.reviewReminderTickMs);
    this.dispatchTimer.unref?.();
    this.outboxTimer.unref?.();
    this.noteVerifyTimer.unref?.();
    this.reviewReminderTimer.unref?.();
    // F23: proactive wecom service-auth monitoring — a silent expiry must not
    // wait for the owner to hit a business error. Read-only probes only; the
    // first check runs shortly after start, then at a slow cadence.
    this.wecomAuthTimer = setInterval(() => void this.authTick().catch(() => { }), WECOM_AUTH_CHECK_INTERVAL_MS);
    this.wecomAuthTimer.unref?.();
    const firstCheck = setTimeout(() => void this.authTick().catch(() => { }), WECOM_AUTH_FIRST_CHECK_DELAY_MS);
    firstCheck.unref?.();
    this.startedAt = nowIso();
  }

  private get setupState(): 'new' | 'ready' | 'recovery' | 'unavailable' {
    if (this.closed || this.startupError || !this.startedAt) return 'unavailable';
    if (this.workspace) return 'ready';
    return this.firstSetup ? 'new' : 'recovery';
  }

  private async readSavedWorkspace(): Promise<{ path: string; preparing?: string } | null> {
    const file = join(this.options.stateDirectory, 'workspace.json');
    // A dangling link or an unreadable record is a recovery case, never a fresh start.
    const entry = await lstat(file).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!entry) return null;
    const saved = JSON.parse(await readFile(file, 'utf8'));
    if (typeof saved?.path !== 'string' || !isAbsolute(saved.path)) throw new Error('工作区发现记录无效。');
    if (saved.preparing !== undefined && typeof saved.preparing !== 'string') throw new Error('工作区准备记录无效。');
    return saved;
  }

  private async setupDirectoryId(path: string): Promise<string> {
    const info = await lstat(path, { bigint: true });
    if (!info.isDirectory() || dirname(path) !== dirname(resolve(this.options.stateDirectory)) || !/^24pa-workspace-[a-zA-Z0-9]{6}$/.test(basename(path))) {
      throw new Error('无法确认首次创建的文件夹，请核对工作区。');
    }
    return `${info.dev}:${info.ino}:${info.birthtimeNs}`;
  }

  private async recoverWorkspace(path: string, preparing?: string): Promise<{ path: string; initialize: false }> {
    if (preparing !== undefined) {
      // Only the same, owner-confirmed directory can resume an interrupted setup.
      // Never recreate a missing directory or put a template over existing data.
      if (await this.setupDirectoryId(path) !== preparing) throw new Error('首次创建的文件夹已变更，请核对工作区。');
      if (!(await readdir(path)).length) await this.createWorkspaceTemplate(path);
    } else {
      if (!isAbsolute(path) || !(await stat(join(path, 'AGENTS.md')).catch(() => null))?.isFile()) {
        throw new Error('找不到原工作区的设置文件，请先恢复原文件夹或选择正确的文件夹。');
      }
      // Normal SQLite open and identity lookup may create missing files. Do not
      // invoke them during recovery unless both pieces of the old ledger exist.
      const { config } = await readWorkspaceConfiguration(path);
      if (config.storage === 'sqlite') {
        const db = await stat(join(path, 'data', 'pa24.db')).catch(() => null);
        const identity = await readFile(join(path, '.24pa', 'ledger-identity.json'), 'utf8').catch(() => '');
        if (!db?.isFile() || db.size === 0 || !identity) throw new Error('找不到原账本或身份记录，请从同一份备份恢复完整的工作区。');
        parseWorkspaceIdentity(identity);
      }
    }
    return { path, initialize: false };
  }

  async stop(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.weixin.pause();
    this.skillRuns.dispose(); this.workerRuns.dispose();
    this.executions.stopAccepting();
    this.lifetime.abort();
    if (this.dispatchTimer) clearInterval(this.dispatchTimer);
    if (this.outboxTimer) clearInterval(this.outboxTimer);
    if (this.wecomAuthTimer) clearInterval(this.wecomAuthTimer);
    try {
      await this.workLifecycle.idle();
      await this.retireWorkers();
    } finally {
      await this.cleanup();
    }
  }

  /** Native execution can outlive a stopped business row. Keep its parent
   * until the host confirms retirement, including uncertain start outcomes. */
  private async retireWorkers(): Promise<void> {
    const parents = new Set(this.workerParents);
    for (const item of this.workItemByChild.values()) parents.add(item.parent_session_id);
    const agents: DshAgent[] = [];
    for (const id of parents) {
      const resolved = await this.ctx.sessionController.resolveAgent(id).catch(() => null);
      if (resolved && !('error' in resolved)) agents.push(resolved.agent);
    }
    if (agents.length) await this.executions.detached(() => this.ctx.subagents.drainDescendants(agents));
    this.workerParents.clear();
  }

  /** Release every acquired resource; safe to call again after a late start(). */
  private async cleanup(): Promise<void> {
    await this.executions.close();
    this.skillRuns.dispose(); this.workerRuns.dispose(); this.woken.clear();
    await this.inboxLifecycle.stop();
    await this.workLifecycle.idle();
    await this.digest.pause();
    if (this.noteVerifyTimer) clearInterval(this.noteVerifyTimer);
    this.noteVerifyTimer = null;
    if (this.reviewReminderTimer) clearInterval(this.reviewReminderTimer);
    this.reviewReminderTimer = null;
    this.reminders?.stop();
    this.reminders = null;
    await this.outboxDelivery.pause();
    await this.weixin.close();
    await this.transport?.close().catch(() => { });
    this.transport = null;
    await this.db?.close().catch(() => { });
    this.db = null;
    this.repos = null;
    this.businessSkills = null;
    await this.lock?.release().catch(() => { });
    this.lock = null;
  }

  // ---- workspace binding & config -----------------------------------------

  /**
   * Post-restart reconciliation (P07): claims die with the process, unfinished
   * work resumes on the same native children with a new generation counter,
   * and user-stopped items stay stopped.
   */
  private async reconcileAfterRestart(): Promise<void> {
    if (!this.repos) return;
    await this.outboxDelivery.recover();
    if (this.dbRef.kind === 'sqlite') await reconcileCalendarReceipts(this.ctx, this.repos, this.workspace!.statePath);
    await this.repos!.workerRuns.recoverMaterials();
    // Before the work is recovered: a start whose answer is found again puts its item back among the running.
    const admission = this.admissionFor();
    await admission?.recover();
    // Before the work is recovered: a write the platform holds whose answer was lost is settled on its own record (#352).
    await this.operationReceipts.recover();
    // And a supplement that a run took but ended without reading is still the owner's to have evaluated again (#352).
    for (const workItemId of await this.repos!.workerRuns.unreadWork()) {
      const item = await this.repos!.workItems.get(workItemId);
      // How the work ended is on the record of its own active run: finished, or out of time where only the run says so.
      if (item) await this.releaseUnread(item, await this.repos!.workerRuns.stoppedByTime(workItemId) ? 'timed_out' : 'ended')
        .catch(error => console.warn(`[pa24] 未读补充退回重评未完成（${workItemId}）：${(error as Error).message}`));
    }
    // Work whose submit was never claimed (#351) was not asked of the host: the recoveries below have nothing
    // to look at for it. It is started last, once, on the run its acceptance had made.
    const unsubmitted = await admission?.pendingStarts() ?? [];
    await this.workLifecycle.recover(new Set(unsubmitted.map(item => item.id)));
    await this.modelBudgets.recover();
    await this.skillRuns.recover(new Set(unsubmitted.map(item => item.id)));
    await admission?.startClaimed(unsubmitted);
    await this.reconcileWeixinInputs();
  }

  /** After a restart, re-attach the in-memory role map from the durable ledger. */
  private async restoreActiveWork(): Promise<void> {
    if (!this.repos) return;
    const active = await this.repos.workItems.list(UNSETTLED_WORK_STATUSES, 100);
    for (const item of active) this.trackWorkItem(item);
  }

  bind(path: string, initialize = false, expectedBinding?: string | null): Promise<void> {
    return this.switchWorkspace(async () => {
      if (expectedBinding !== undefined) {
        if (this.setupState === 'unavailable') throw new Error('服务暂不可用，请稍后重试。');
        if (expectedBinding !== this.workspaceBinding) throw new Error('工作区已切换，请刷新后重新选择。');
      }
      // A stale registry entry must never manufacture a replacement for lost data.
      if (this.setupState === 'recovery') {
        const saved = await this.readSavedWorkspace().catch(() => null);
        return this.recoverWorkspace(path, saved?.path === path ? saved.preparing : undefined);
      }
      return { path, initialize };
    });
  }

  startWorkspace(token: unknown): Promise<void> {
    return this.switchWorkspace(async () => {
      const setup = this.firstSetup;
      if (this.setupState !== 'new' || !setup || setup.token !== token) throw new Error('新建工作区的确认已失效，请刷新后查看当前工作区。');
      this.firstSetup = null;
      this.configError = '工作区记录已变化，请核对原目录后重新绑定。';
      if (await this.readSavedWorkspace()) throw new Error(this.configError);

      const path = await this.prepareFirstWorkspace(setup);
      return { path, initialize: false };
    });
  }

  private async prepareFirstWorkspace(setup: NonNullable<PaRuntime['firstSetup']>): Promise<string> {
    const record = join(this.options.stateDirectory, 'workspace.json');
    let path: string | undefined;
    let reserved = false;
    try {
      // The state directory is backed up in full. Reserve its new sibling
      // before writing any data, so even an incomplete workspace is findable.
      path = await mkdtemp(join(setup.directory, '24pa-workspace-'));
      this.configError = `工作区初始化未完成，请核对已创建的目录：${path}`;
      await this.writeRuntimeJson(record, { path, preparing: await this.setupDirectoryId(path) }, { createOnly: true });
      reserved = true;
      await this.createWorkspaceTemplate(path);
      return path;
    } catch (error) {
      // rmdir can only remove our empty directory. Keep all partial data and
      // any other discovery record. Only offer retry after checking the disk.
      if (!path || await rmdir(path).then(() => true, () => false)) {
        if (reserved && (await this.readSavedWorkspace())?.path === path) await rm(record);
        if (!await this.readSavedWorkspace()) {
          this.firstSetup = { ...setup, token: randomUUID() };
          this.configError = '尚未创建工作区，请刷新后重试。';
        }
      }
      throw error;
    }
  }

  private async createWorkspaceTemplate(path: string): Promise<void> {
    const target = await this.ctx.fs.resolve(join(path, 'AGENTS.md'));
    await this.ctx.fs.writeText(target, template(), { kind: 'createIfAbsent' }, undefined, { mode: 'workspace-write', workspaceRoot: path });
  }

  private async switchWorkspace(select: () => Promise<{ path: string; initialize: boolean }>): Promise<void> {
    const resume: Array<() => Promise<void>> = [];
    await this.transition(async () => {
      const { path, initialize } = await select();
      this.workspaceChanging = true;
      try { await this.inboxLifecycle.pauseForSwitch(); await this.bindWorkspace(path, initialize, resume); }
      finally { this.workspaceChanging = false; this.outboxDelivery.resume(); this.executions.detached(() => this.inboxLifecycle.resume()); }
      if (!this.closed) {
        await this.restoreActiveWork();
        await this.reconcileAfterRestart();
        await this.digest.recoverPlans();
        await this.skillPackages.reconcilePlans();
        await this.executions.detached(() => this.weixin.start());
      }
    });
    // The host cannot start a new model turn under the exclusive workspace transition.
    for (const submit of resume) await this.executions.afterTransition(submit);
  }

  private async bindWorkspace(path: string, initialize: boolean, resume: Array<() => Promise<void>>): Promise<void> {
    await this.digest.pause();
    try { await this.activateWorkspace(path, initialize, resume); }
    finally { this.digest.resume(); }
  }

  private async activateWorkspace(path: string, initialize: boolean, resume: Array<() => Promise<void>>): Promise<void> {
    if (!isAbsolute(path)) throw new Error('工作区必须是服务器上的绝对目录。');
    const real = await realpath(await (initialize ? mkdir(path, { recursive: true }).then(() => path) : path));
    if (!(await stat(real)).isDirectory()) throw new Error('请选择目录。');
    // Switching the bound workspace while work is in flight would orphan the
    // running ledger; require the operator to finish or stop first.
    if (this.workspace && (await this.hasActiveWork())) {
      throw new Error('有进行中的事项；请先完成或停止，再切换工作区。');
    }

    await assertLiveWorkspace(real);
    const agentsMd = join(real, 'AGENTS.md');
    if (initialize && !(await stat(agentsMd).catch(() => null))) {
      await this.createWorkspaceTemplate(real);
    }
    // Prepare with target-owned configuration and credentials. Nothing active
    // is stopped or replaced until all fallible preparation has succeeded.
    const candidate = await readWorkspaceConfiguration(real);
    const candidateRoles = await this.prepareRoles(real);
    const { db, postgresDsn } = await this.openDatabaseFor(real, candidate);
    const repos = createRepos(db, this.sourceRegistry);
    // Keep notices and interrupted inputs on the target ledger, even before the target is active.
    const recoverInterrupted = (retained?: ReadonlySet<string>) => InboxLifecycle.recover(repos.inbox, row => this.turnTookWork(row, db, repos), async (row, taken) => {
      await repos.outbox.enqueue({
        dedupKey: `reconcile:${row.event_id}`, channel: 'feishu',
        target: row.payload?.senderOpenId || candidate.config.ownerOpenId, kind: 'text',
        content: { text: taken ? INTERRUPTED.taken : INTERRUPTED.unanswered }
      });
    }, retained);
    let next: NonNullable<PaRuntime['preparingWorkspace']>;
    let active: WorkItemRow[];
    let backupWorkspaceId: string;
    let connection: Awaited<ReturnType<PaRuntime['prepareTransport']>> | undefined;
    try {
      this.weixin.register(await repos.weixin.list());
      await repos.backups.interrupted();
      await repos.reminders.retireLegacy();
      await repos.waiting.retireLegacyNotifications();
      await repos.sources.synchronize(effectiveSources(candidate.config));
      const saved = await repos.workspaceState.get(real);
      backupWorkspaceId = parseWorkspaceIdentity(await readFile(join(real, '.24pa/ledger-identity.json'), 'utf8'));
      next = {
        routing: !!this.routingMode(backupWorkspaceId, db.kind),
        workspace: { ...await this.ctx.workspaceRegistry.create(real, '24私助'), statePath: real },
        config: candidate.config,
        accessSessionId: saved?.feishu_session_id ?? `pa24-${hash(real).slice(0, 12)}-feishu`,
        localSessionId: saved?.local_session_id ?? `pa24-${hash(real).slice(0, 12)}-local`,
        sessionNotices: [],
      };
      this.preparingWorkspace = next;
      next.accessSessionId = await this.prepareOwnedSession('feishu', next);
      next.localSessionId = await this.prepareOwnedSession('local', next);
      await repos.workspaceState.save(real, { feishuSessionId: next.accessSessionId, localSessionId: next.localSessionId });
      active = await repos.workItems.list(UNSETTLED_WORK_STATUSES, 100);
      if (!next.routing) {
        await RoutingEntry.recover(repos);
        await recoverInterrupted();
      }
      // With routing enabled, restart must first examine processing rows for stale identities
      // and reserve any admitted inputs that still belong to a live evaluation.
      connection = await this.prepareTransport(candidate.config, candidate.secrets);
      await this.outboxDelivery.pause();
      await this.workLifecycle.idle();
      if (this.workspace && (await this.hasActiveWork())) throw new Error('有进行中的事项；请先完成或停止，再切换工作区。');
      if (this.closed) throw new Error('24私助已停止。');
      await this.retireWorkers();
      await this.weixin.stop();
      await this.writeRuntimeJson(join(this.options.stateDirectory, 'workspace.json'), { path: real });
    } catch (error) {
      connection?.cancel();
      await connection?.transport?.close().catch(() => { });
      await db.close().catch(() => { });
      throw error;
    } finally {
      this.preparingWorkspace = null;
    }
    const previousDb = this.db;
    const previousReminders = this.reminders;
    const previousTransport = this.transport;
    // Activate synchronously, so callbacks cannot observe half a workspace.
    this.db = db;
    this.activePostgresDsn = postgresDsn;
    this.repos = repos;
    this.wecomIdentity = await repos.health.identity('wecom');
    this.workspace = next.workspace;
    this.firstSetup = null;
    this.backupWorkspaceId = backupWorkspaceId;
    this.workspaceBinding = randomUUID();
    this.skillPackages.refresh();
    this.accessSessionId = next.accessSessionId;
    this.localSessionId = next.localSessionId;
    this.applyWorkspaceConfiguration(candidate);
    this.transport = connection.transport;
    this.transportError = connection.error;
    connection.activate();
    this.memory = new MemoryStore(real, this.ctx);
    this.diagnostics = null;
    this.accessAccountChanged();
    this.extraToolResolution = next.extraToolResolution ?? null;
    this.roles.replace(candidateRoles);
    await this.readBusinessSkills();
    this.workLifecycle.reset();
    this.workItemByChild.clear();
    for (const item of active) this.trackWorkItem(item);
    this.reminders = new ReminderEngine(
      db,
      {
        execute: work => this.executions.detached(() => this.executions.run(work)),
        notify: async (dedupKey, text) => {
          await this.notifyOwner(dedupKey, text);
        },
        outboxState: async dedupKey => {
          if (!this.repos) return null;
          const rows = await this.repos.outbox.recent(200);
          const row = rows.find(r => r.dedup_key === dedupKey);
          return row ? { status: row.status, messageId: row.message_id } : null;
        },
        // P19 pre-send check: the followed task/meeting must still match the
        // fingerprint captured when the reminder was bound.
        sourceValid: async rule => this.sourceVerdict(rule.link_source_type!, rule.link_source_id!, rule.link_fingerprint),
      },
      this.silencePolicy,
    );
    previousReminders?.stop();
    await previousTransport?.close().catch(() => { });
    await previousDb?.close().catch(() => { });
    this.reminders.stop(); // F45: keep history/control only, never start the retired engine.
    // Restore evaluations before the ordinary interruption notices, while dispatch is still paused.
    const routing = this.routingFor();
    const histories = new Map<string, ReturnType<typeof leadRequests>>();
    const retained = await routing?.restart({
      allowed: async (trigger, row) => trigger.source === 'weixin'
        ? row.source === 'weixin' && (await this.routingVerdict(trigger)).admitted
        : row.source === 'feishu' && row.payload.senderOpenId === candidate.config.ownerOpenId
          && trigger.source_identity === `${this.secretEnv()[candidate.config.appIdEnv]}/${row.payload.tenantKey ?? ''}/${candidate.config.ownerOpenId}`
          && (!this.routerPilot || (await this.routingVerdict(trigger)).admitted),
      requestState: async (id, sessionId) => {
        const remote = sessionId !== next.accessSessionId;
        let requests = histories.get(sessionId);
        if (!requests) {
          const session = remote ? await readWeixinSession(this.ctx, sessionId).catch(() => null) : await readHostSession(this.ctx, sessionId);
          if (remote && (!session || session.id !== this.weixinEntryId || session.header.cwd !== next.workspace.statePath || session.header.parentSession)) return 'unknown';
          requests = session ? leadRequests(session) : new Map();
          histories.set(sessionId, requests);
        }
        return requests.get(id) ?? (remote ? 'unknown' : undefined);
      },
      restore: row => this.inboxLifecycle.restore(row),
      defer: (submit, sessionId) => resume.push(async () => {
        if (repos === this.repos) await this.gate(sessionId, submit);
      }),
    });
    if (this.routerEntry) await recoverInterrupted(retained);
    // Resolve owner/channel only after activation, so a rebound notice cannot
    // enter the previous workspace's ledger or use its notification identity.
    for (const notice of next.sessionNotices) {
      await this.notifyOwner(notice.dedupKey, notice.text).catch(error => console.warn(`[pa24] 会话重建通知写入失败：${(error as Error).message}`));
    }
  }

  private async openDatabaseFor(workspacePath: string, candidate: WorkspaceConfiguration): Promise<{ db: PaDb; postgresDsn: string | null }> {
    await assertLiveWorkspace(workspacePath);
    const probe = candidate.config;
    // F25: default ledger is a SQLite file in the workspace; PostgreSQL runs
    // only by explicit workspace choice. No silent fallback either way.
    let db: PaDb;
    let postgresDsn: string | null = null;
    if (probe.storage === 'postgres') {
      postgresDsn = resolveDsn(probe.pgDsnEnv, secretEnvironment(probe, this.env, candidate.secrets));
      db = new PaDatabase(postgresDsn);
    } else {
      const dataDir = join(workspacePath, 'data');
      await mkdir(dataDir, { recursive: true });
      db = new SqliteDb(join(dataDir, 'pa24.db'));
    }
    try {
      await db.check();
      await db.migrate(await workspaceLedgerIdentity(workspacePath, probe.ownerOpenId));
    } catch (error) {
      await db.close().catch(() => { });
      throw error;
    }
    return { db, postgresDsn };
  }

  async loadConfig(): Promise<PaConfig> {
    return this.transition(() => this.loadWorkspaceConfig());
  }

  private async loadWorkspaceConfig(): Promise<PaConfig> {
    const parsed = await readWorkspaceConfiguration(this.workspace!.statePath);
    await this.checkWorkspaceConfiguration(parsed.config, parsed.secrets);
    const reconnect = this.transportIdentity(this.config, this.secretStore) !== this.transportIdentity(parsed.config, parsed.secrets);
    const connection = reconnect ? await this.prepareTransport(parsed.config, parsed.secrets) : null;
    try {
      await this.dbRef.migrate(await workspaceLedgerIdentity(this.workspace!.statePath, parsed.config.ownerOpenId));
      await this.repos!.sources.synchronize(effectiveSources(parsed.config));
    } catch (error) {
      connection?.cancel();
      await connection?.transport?.close().catch(() => { });
      throw error;
    }
    this.applyWorkspaceConfiguration(parsed);
    if (connection) await this.activateTransport(connection);
    return parsed.config;
  }

  private async checkWorkspaceConfiguration(config: PaConfig, secrets = this.secretStore): Promise<void> {
    if (this.config?.ownerOpenId && this.config.ownerOpenId !== config.ownerOpenId) {
      throw new ConfigError('已登记的账本主人不能通过配置转让或清空；请使用独立工作区与空账本，历史数据按初始化指南核对和导出。');
    }
    if (this.config && this.config.storage !== config.storage) {
      throw new ConfigError('切换存储后端涉及数据迁移，请按初始化指南完成迁移后重新绑定工作区。');
    }
    if (this.config?.storage === 'postgres' && this.activePostgresDsn !== resolveSecret(secretRefs(config).pgDsn, this.env, secrets, 'pgDsn')) {
      throw new ConfigError('PostgreSQL 连接变化不能热重载；请按初始化指南更新连接配置后重新绑定工作区，当前账本连接保持不变。');
    }
    const identityChanged = this.config && (this.config.mode !== config.mode || this.config.ownerOpenId !== config.ownerOpenId || this.config.larkProfile !== config.larkProfile || this.transportIdentity(this.config, this.secretStore) !== this.transportIdentity(config, secrets));
    if (identityChanged) {
      await this.inboxLifecycle.assertIdle();
      if (await this.hasActiveWork()) throw new ConfigError('身份或接入模式变更前，请先完成或停止进行中的事项。');
      if (this.repos) {
        const impacts = await this.repos.health.impacts();
        if (impacts.outbox || impacts.reviews) throw new ConfigError(`身份或接入模式变更涉及原待发/未知 ${impacts.outbox} 条、待审 ${impacts.reviews} 份；请先完成或核对原归属，未切换身份。`);
      }
    }

  }

  private applyWorkspaceConfiguration(parsed: WorkspaceConfiguration): void {
    // The stored access results were read against the configuration going out, so they go with it. They are dropped once the new
    // configuration is in: telling the Plugins page makes it read which channels are switched on, and that must be the new answer.
    const resultsAreStale = this.sourceHash !== parsed.sourceHash;
    this.config = parsed.config;
    this.secretStore = parsed.secrets;
    this.instructions = parsed.instructions;
    this.sourceHash = parsed.sourceHash;
    this.loadedAt = nowIso();
    this.configError = null;
    if (resultsAreStale) { this.forgetAccessResults(); this.ttsProbeCache = null; }
  }

  private transportIdentity(config: PaConfig | null, store: SecretStore): string {
    const refs = secretRefs(config);
    return JSON.stringify([config?.mode, resolveSecret(refs.feishuAppId, this.env, store, 'feishuAppId'), resolveSecret(refs.feishuAppSecret, this.env, store, 'feishuAppSecret')]);
  }

  /**
   * Workspace prose rules from the bound AGENTS.md, injected as the
   * `24pa-workspace-rules` system section (order 910). Empty until a
   * workspace is bound and refreshed by every reload; user rules may only
   * tighten, never loosen, the built-in safety boundary (A3, ADR-0001).
   */
  workspaceRulesSection(): string {
    return workspaceRulesSection(this.instructions);
  }

  async reloadWorkspace(): Promise<void> {
    return this.transition(async () => {
      const previousHash = this.sourceHash;
      try {
        await this.loadWorkspaceConfig();
      } catch (error) {
        this.configError = `重载失败（保留当前生效配置）：${(error as Error).message}`;
        this.sourceHash = previousHash;
        throw error;
      }
    });
  }

  /**
   * F33/P60: 参数配置表单保存——以磁盘当前 raw 配置为底合并补丁（防快照过期
   * 覆盖），先跑完整校验器再原子写回唯一 ```json 块（工作规则区逐字节不变），
   * 随后走与 reload 相同的装载路径。storage/version 不在表单白名单。
   */
  async updateWorkspaceConfig(patch: Record<string, unknown>, expected: string | null | SetupWriteGuard = this.workspaceBinding,
    sourcesHash?: string, sourceHash?: string, impactVersion?: string): Promise<void> {
    if (!this.workspace) throw new Error('尚未绑定工作区。');
    // Existing parameter edits keep their public call signature. Both guided
    // paths require all three checks plus a fresh read under the transition.
    const guard = typeof expected === 'object' && expected ? expected : { binding: expected, sourcesHash, sourceHash, impactVersion, verifyTarget: undefined, reserveOwner: undefined };
    const { sourcesHash: expectedSourcesHash, sourceHash: expectedConfigHash } = guard;
    return this.transition(async () => {
      this.assertWorkspaceBinding(guard.binding);
      await guard.verifyTarget?.();
      if (!guard.verifyTarget && this.config?.storage === 'sqlite' && this.config.mode === 'demo' && patch.mode === 'feishu'
          && (!(patch.folderToken ?? this.config.folderToken) || !(patch.tasklistId ?? this.config.tasklistId))) {
        throw new ConfigError('只接入飞书消息时，请在飞书接入中核对本人账号并确认启用。');
      }
      await this.assertConfigurationImpact(patch, [], guard.impactVersion);
      await writeWorkspaceConfiguration(this.workspace!.statePath, patch, (config, secrets) => this.checkWorkspaceConfiguration(config, secrets), {
        fs: this.ctx.fs, expectedSourcesHash, expectedConfigHash, reserveOwner: guard.reserveOwner,
      });
      try {
        await this.loadWorkspaceConfig();
      } catch (error) {
        this.configError = `表单保存后重载失败（文件已写入，保留旧生效配置）：${(error as Error).message}`;
        let savedHash: string | null = null;
        try { savedHash = (await readWorkspaceConfiguration(this.workspace!.statePath)).sourceHash; } catch { }
        const evidence = { state: savedHash === this.sourceHash ? 'applied' : 'saved_not_applied', savedHash, activeHash: this.sourceHash };
        const failure = error instanceof Error ? error : new Error(String(error));
        Object.assign(failure, { code: 'workspace_config_not_applied', evidence });
        throw failure;
      }
    });
  }

  // ---- F36: 工作区密钥库 ----------------------------------------------------

  /** 每个能力位对应的配置引用名（env 优先时读哪个变量）；空配置落规范名。 */
  private assertWorkspaceBinding(expected: string | null): void {
    if (!expected || expected !== this.workspaceBinding) throw new Error('工作区已切换，请刷新后重新编辑。');
  }

  private secretRefs(): Record<SecretKey, string> {
    return secretRefs(this.config);
  }

  /** The lark-cli options every business call shares. */
  private get larkOptions() { return cliOptions(this.config!, this.located('lark').path, this.options.cliTimeoutMs); }
  /** What a channel module needs to run its platform's CLI; the lookup throws before anything starts when the CLI cannot run as given. */
  private channelCli(cli: VendorCli): () => ChannelCli {
    return () => { const located = this.located(cli); return { bin: located.path, timeoutMs: this.options.cliTimeoutMs, source: located.source }; };
  }
  /**
   * A CLI's path for identity comparisons; an unsupplied CLI reads as one fixed word instead of throwing. The path as supplied, whether or not
   * it can run: the identity is which executable, not whether it starts, so evidence kept for it stays its own.
   */
  private cliPath(cli: VendorCli): string {
    const supplied = this.vendorClis.describe(cli);
    return supplied instanceof CliUnavailableError ? 'unavailable' : supplied.path;
  }
  /**
   * Where a vendor CLI is, or — saying what to do — why it cannot run as given: missing, or not executable where it is said to be. Never
   * throws; every report of a vendor CLI shows this one answer.
   */
  private findCli(cli: VendorCli): CliLocation | CliUnavailableError {
    const supplied = this.vendorClis.describe(cli);
    if (supplied instanceof CliUnavailableError) return supplied;
    // Beside the official connectors the row's entry is an override: dropping it falls back to the connector's CLI.
    return unusableCli(supplied, this.officialConnectors ? '；要用官方插件托管的，请删除插件行的这一项' : '') ?? supplied;
  }
  /** Where a vendor CLI is. Throws {@link CliUnavailableError}, with the answer {@link findCli} gives, so a call that would run an unusable CLI is refused before a process starts. */
  private located(cli: VendorCli): CliLocation {
    const found = this.findCli(cli);
    if (found instanceof CliUnavailableError) throw found;
    return found;
  }
  /** Why no Feishu channel can run on the lark-cli, or null when one can. */
  private larkProblem(): string | null {
    const found = this.findCli('lark');
    return found instanceof CliUnavailableError ? found.message : null;
  }
  /** env 副本＋密钥库兜底值按引用名回填——消费点统一用它，解析顺序单点成立。 */
  private secretEnv(): Record<string, string | undefined> {
    return secretEnvironment(this.config, this.env, this.secretStore);
  }

  secretValue(key: SecretKey): string {
    const refs = this.secretRefs();
    return resolveSecret(refs[key], this.env, this.secretStore, key);
  }

  /** 面板/快照可见状态（不含值）。 */
  secretStatusSnapshot(): SecretStatus {
    return secretStatus(this.secretRefs(), this.env, this.secretStore);
  }

  /**
   * 表单密钥更新：非空字符串＝写入密钥库，空串＝清除该位，缺省＝不动。
   * 与 AGENTS.md 完全解耦（密钥值永不进配置块）；feishu 凭据变化时重连通道。
   */
  async updateWorkspaceSecrets(values: Record<string, unknown>, expectedBinding = this.workspaceBinding, expectedImpactVersion?: string): Promise<void> {
    if (!this.workspace) throw new Error('尚未绑定工作区。');
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new ConfigError('密钥补丁必须是对象。');
    const unknown = Object.keys(values).filter(k => !(SECRET_KEYS as readonly string[]).includes(k));
    if (unknown.length) throw new ConfigError(`未知密钥字段：${unknown.join('、')}。`);
    return this.transition(async () => {
      this.assertWorkspaceBinding(expectedBinding);
      await this.assertConfigurationImpact({}, Object.keys(values), expectedImpactVersion);
      const next: SecretStore = { ...(await readWorkspaceConfiguration(this.workspace!.statePath)).secrets };
      for (const key of SECRET_KEYS) {
        if (!(key in values)) continue;
        const value = values[key];
        if (typeof value !== 'string') throw new ConfigError(`密钥 ${key} 必须是字符串。`);
        const trimmed = value.trim();
        if (trimmed) next[key] = trimmed;
        else delete next[key];
      }
      await this.checkWorkspaceConfiguration(this.config!, next);
      await writeSecretStore(this.workspace!.statePath, next);
      try {
        const reconnect = this.transportIdentity(this.config, this.secretStore) !== this.transportIdentity(this.config, next);
        const connection = reconnect || (this.config?.mode === 'feishu' && !this.transport) ? await this.prepareTransport(this.config!, next) : null;
        this.secretStore = next;
        this.forgetAccessResults(); this.ttsProbeCache = null;
        if (connection) await this.activateTransport(connection);
      } catch (error) {
        throw Object.assign(new Error(`密钥已保存但尚未生效，当前连接保持原状：${this.sanitizeDiagnostic(redactDiagnostic((error as Error).message, Object.values(next)))}`), {
          code: 'workspace_config_not_applied', evidence: { state: 'saved_not_applied' },
        });
      }
    });
  }

  /** Read-only and local: no platform checks, model calls or secret values in the response. */
  async legacyNotificationPlans() {
    return (await this.repos!.digests.listPlans() as TaskPlanRow[])
      .filter(plan => !plan.task_config && !plan.recycled_at && !plan.delete_when_idle && plan.status !== 'stopped')
      .map(plan => ({ id: plan.id, title: plan.title, status: plan.status, voice: plan.voice }));
  }

  async configurationImpact(patch: Record<string, unknown>, secretKeys: string[], binding: string) {
    this.assertWorkspaceBinding(binding);
    if (!this.workspace || !this.config || !this.repos) throw new Error('尚未绑定工作区。');
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new ConfigError('配置补丁必须是对象。');
    if (!Array.isArray(secretKeys) || secretKeys.some(key => !(SECRET_KEYS as readonly string[]).includes(key))) throw new ConfigError('未知密钥字段。');
    const current = await readWorkspaceConfiguration(this.workspace.statePath);
    // Parameter/source saves reload the merged disk config; secret saves only apply
    // the secret store against the active config. Include previously saved differences.
    const next = secretKeys.length ? this.config : validateConfig(mergeWorkspaceConfiguration({ ...current.config }, patch));
    const pendingSecrets = SECRET_KEYS.filter(key => !isDeepStrictEqual(current.secrets[key], this.secretStore[key]));
    const pendingSavedChanges = pendingSecrets.length > 0 || !secretKeys.length && !isDeepStrictEqual(current.config, this.config);
    const kinds = configurationImpactKinds(this.config, { ...next, sources: effectiveSources(next) }, [...new Set([...secretKeys, ...pendingSecrets])]);
    const impacts = kinds.identity ? await this.repos.health.impacts() : null;
    const activeWork = kinds.identity ? await this.hasActiveWork() : null;
    const legacyDelivery = next.notifyChannel !== this.config.notifyChannel
      ? await this.legacyNotificationPlans() : [];
    // A per-runtime salt keeps the receipt opaque even when a credential has low entropy.
    // It covers the actual editing inputs and both disk and active versions.
    const version = hash(JSON.stringify([this.configurationEditKey, binding, current.sourceHash, this.sourceHash,
      current.secrets, this.secretStore, SECRET_KEYS.map(key => this.secretValue(key)), patch, [...secretKeys].sort(), kinds, impacts, activeWork, legacyDelivery]));
    return { workspaceBinding: binding, version, kinds, impacts, activeWork, legacyDelivery, pendingSavedChanges, storage: this.config.storage };
  }

  private async assertConfigurationImpact(patch: Record<string, unknown>, keys: string[], expected?: string): Promise<void> {
    if (!expected) return; // Existing non-panel callers retain their authorization and checks.
    const current = await this.configurationImpact(patch, keys, this.workspaceBinding!);
    if (current.version !== expected) throw new ConfigError('配置或变更影响已变化，请核对更新后的说明再保存；当前输入保留，尚未写入。');
  }

  private async hasActiveWork(): Promise<boolean> {
    if (!this.repos) return false;
    let count = 0;
    for (const status of UNSETTLED_WORK_STATUSES) {
      count += await this.repos.workItems.countByStatus(status);
    }
    return count > 0 || await this.repos.skillRuns.hasUnsettled();
  }

  private async activateTransport(connection: Awaited<ReturnType<PaRuntime['prepareTransport']>>): Promise<void> {
    const previous = this.transport;
    this.transport = connection.transport;
    this.transportError = connection.error;
    connection.activate();
    await previous?.close().catch(() => { });
  }

  private async prepareTransport(config: PaConfig, store: SecretStore): Promise<{ transport: FeishuTransport | null; error: string | null; activate(): void; cancel(): void }> {
    const inactive = (error: string) => ({ transport: null, error, activate() { }, cancel() { } });
    if (config.mode !== 'feishu') return inactive('demo：未连接飞书；业务账本按工作区配置运行。');
    // Every Feishu business action runs lark-cli, so a channel whose lark-cli is missing or cannot run is not switched on.
    const problem = this.larkProblem();
    if (problem) return inactive(`飞书接入未启动：${problem}`);
    const env = secretEnvironment(config, this.env, store);
    const appId = env[config.appIdEnv];
    const appSecret = env[config.appSecretEnv];
    if (!appId || !appSecret) {
      return inactive(`feishu 模式缺少凭据（${config.appIdEnv}/${config.appSecretEnv}）：在面板「接入与设置 → 参数配置 → 密钥」填写，或设置同名环境变量；机器人未启动。`);
    }
    const transport = this.fakeTransport ? new FakeFeishuTransport(appId) : new SdkFeishuTransport(appId, appSecret);
    let settle!: (active: boolean) => void;
    const activated = new Promise<boolean>(resolve => { settle = resolve; });
    try {
      await this.executions.detached(() => transport.start(async event => {
        if (!await activated) throw new Error('接入准备已取消，事件尚未持久接收，请重试。');
        // Keep the ownership check and durable receive in the workspace gate.
        // Cancellation/retirement must reject so the platform can redeliver.
        await this.enqueue(async () => {
          if (this.closed || this.transport !== transport) throw new Error('接入已停止或切换，事件尚未持久接收，请重试。');
          await this.handleInbound(event);
        });
      }));
      return { transport, error: null, activate: () => settle(true), cancel: () => settle(false) };
    } catch (error) {
      settle(false);
      await transport.close().catch(() => { });
      throw new Error(`飞书长连接未启动（保留当前生效工作区）：${(error as Error).message}`);
    }
  }

  // ---- sessions ------------------------------------------------------------

  private ownedSessionId(kind: 'feishu' | 'local', statePath: string): string {
    return `pa24-${hash(statePath).slice(0, 12)}-${kind}-${randomUUID().slice(0, 8)}`;
  }

  private ownedSessionPreset(agent: DshAgent): string | undefined {
    return this.ctx.agentPresets?.composedPreset(agent.ctx as DshContext) ?? agent.session.header.agentPreset;
  }

  /** What to do with one of 24PA's own top-level sessions before using it. `session/create` names a blank
   * session to re-organize it under the named preset; named for a session that has started a turn, it quietly
   * mints another session and leaves that one alone (#297). So the preset is read first and `create` is only
   * sent where the host reuses the named session. */
  private async ownedSessionPlan(id: string): Promise<OwnedSessionPlan> {
    const resolved = await this.ctx.sessionController.resolveAgent(id);
    // Only the host's own "not there" counts as absent; a read that fails is left to fail loudly.
    if ('error' in resolved) return 'claim';
    if (this.ownedSessionPreset(resolved.agent) === 'pa24') return 'reuse';
    // A blank session has nothing of the owner's in it, whoever switched its preset: name it once and it comes
    // back. A conversation the owner started under another preset stays as it is and a new entry is opened
    // instead (ADR-0001).
    return resolved.agent.session.ownEvents().some(event => event.type === 'turn/start') ? 'replace' : 'claim';
  }

  /** Carries one plan out for a session of `workspace`. `adopt` records a session that replaces `current`. A
   * session the host hands back under another identity is adopted rather than left behind as an empty one. */
  private async settleOwnedSession(kind: 'feishu' | 'local', current: string, plan: OwnedSessionPlan,
    workspace: { id: string; statePath: string }, adopt: (id: string) => Promise<void>): Promise<string> {
    if (plan === 'reuse') return current;
    const create = (sessionId: string) => this.ctx.sessionController.create({ sessionId, workspaceId: workspace.id, agentPreset: 'pa24' });
    const replace = async () => { const created = await create(this.ownedSessionId(kind, workspace.statePath)); await adopt(created.sessionId); return created.sessionId; };
    if (plan === 'replace') return replace();
    try {
      const created = await create(current);
      if (created.sessionId !== current) await adopt(created.sessionId);
      return created.sessionId;
    } catch (error) {
      // Only a host without a preset roster reports the conflict; it still needs a fresh session.
      if ((error as { code?: string }).code !== 'agent-preset/conflict') throw error;
      return replace();
    }
  }

  private sessionReboundNotice(kind: 'feishu' | 'local', previous: string): string {
    return `旧会话 ${previous} 已选择其他预设，历史保留；24私助已建立新的${kind === 'feishu' ? '飞书接入' : '本地助理'}会话。`;
  }

  /** Settles one own session before the workspace is active. Notices go out with the activation. */
  private async prepareOwnedSession(kind: 'feishu' | 'local', target: NonNullable<PaRuntime['preparingWorkspace']>): Promise<string> {
    const key = kind === 'feishu' ? 'accessSessionId' : 'localSessionId', previous = target[key];
    target[key] = await this.settleOwnedSession(kind, previous, await this.ownedSessionPlan(previous), target.workspace,
      async id => { target.sessionNotices.push({ dedupKey: `notice:session-rebound:${id}`, text: this.sessionReboundNotice(kind, previous) }); });
    await this.ctx.sessionController.rename({ sessionId: target[key], title: kind === 'feishu' ? '24私助 · 飞书接入会话' : '24私助' }).catch(() => { });
    return target[key];
  }

  /** Agent creation during preparation must use that agent's workspace config. */
  configFor(agent: DshAgent): PaConfig | null {
    const pending = this.preparingWorkspace;
    return pending && agent.session.header.cwd === pending.workspace.statePath && [pending.accessSessionId, pending.localSessionId].includes(agent.id) ? pending.config : this.config;
  }

  /** Re-settles one own session of the active workspace; a replaced session is recorded and the owner is told. */
  private async createOwnedSession(kind: 'feishu' | 'local'): Promise<string> {
    const key = kind === 'feishu' ? 'accessSessionId' : 'localSessionId', previous = this[key]!;
    const settled = await this.settleOwnedSession(kind, previous, await this.ownedSessionPlan(previous), this.workspace!,
      async id => {
        this[key] = id;
        await this.repos!.workspaceState.save(this.workspace!.statePath, kind === 'feishu' ? { feishuSessionId: id } : { localSessionId: id });
        await this.notifyOwner(`notice:session-rebound:${id}`, this.sessionReboundNotice(kind, previous));
      });
    this[key] = settled;
    return settled;
  }

  private async establishSessions(): Promise<void> {
    await this.createOwnedSession('feishu');
    await this.ctx.sessionController.rename({ sessionId: this.accessSessionId!, title: '24私助 · 飞书接入会话' }).catch(() => { });
    await this.createOwnedSession('local');
    await this.ctx.sessionController.rename({ sessionId: this.localSessionId!, title: '24私助' }).catch(() => { });
  }

  async openLocalSession(binding?: string | null): Promise<string> {
    return this.executions.run(() => this.gate('local-session-open', async () => {
      if (binding !== undefined) this.assertWorkspaceBinding(binding);
      if (!this.localSessionId) await this.establishSessions();
      // The host may reuse a blank workspace conversation under another
      // preset. Opening 24PA must recheck that live selection, preserve the
      // other conversation and create a correctly scoped entry when needed.
      const resolved = await this.ctx.sessionController.resolveAgent(this.localSessionId!);
      if ('error' in resolved) throw resolved.error;
      if (this.ownedSessionPreset(resolved.agent) !== 'pa24') {
        const created = await this.ctx.sessionController.create({ sessionId: this.ownedSessionId('local', this.workspace!.statePath),
          workspaceId: this.workspace!.id, agentPreset: 'pa24' });
        await this.repos!.workspaceState.save(this.workspace!.statePath, { localSessionId: created.sessionId });
        this.localSessionId = created.sessionId;
        await this.ctx.sessionController.rename({ sessionId: created.sessionId, title: '24私助' });
      }
      return this.localSessionId!;
    }));
  }

  /** Tool construction may precede activation; this never authorizes business calls. */
  roleForToolMount(agent: DshAgent | undefined): RuntimeRole {
    if (agent && this.weixin.remote(agent.id)) return 'weixin-access';
    const pending = this.preparingWorkspace;
    if (agent && pending && agent.session.header.cwd === pending.workspace.statePath) {
      if (agent.id === pending.accessSessionId) return 'feishu-access';
      if (agent.id === pending.localSessionId && !agent.session.header.parentSession && agent.session.header.origin !== 'subagent') return 'local-robot';
    }
    return this.roleFor(agent);
  }

  /** Freeze the same tool set that the host can show the Worker. A missing mandate must never expose memory. */
  private async workerTools(item: WorkItemRow) {
    const current = [...ROLE_TOOLS.worker!, ...(this.roles.get(item.role)?.tools ?? [])];
    if (!item.decision_id) return current;
    const execution = (await this.repos?.workMandates.forWork(item.id))?.snapshot.execution;
    const pinned = execution?.kind === 'role' ? execution.tools : evidenceTools;
    return current.filter(tool => pinned.includes(tool));
  }

  /** A business Worker may later be continued from WeChat without changing
   * its native Agent, parent or reply target. Enforce its role from creation. */
  businessToolPolicy(agent: DshAgent | undefined): BusinessToolPolicy | null {
    if (!agent) return null;
    if (this.weixin.remote(agent.id)) return { allow: [...ROLE_TOOLS['weixin-access']!, ...this.routerEntryTools('weixin-access', agent)], active: this.roleFor(agent) === 'weixin-access' };
    const item = this.workItemByChild.get(agent.id);
    if (item && item.execution_mode !== 'skill') return {
      allow: [...ROLE_TOOLS.worker!, ...(this.roles.get(item.role)?.tools ?? [])], active: this.roleFor(agent) === 'worker',
      ...(item.decision_id ? { pinnedTools: () => this.workerTools(item) } : {}),
    };
    const parent = agent.session.header.parentSession;
    const parentId = typeof parent === 'string' ? parent : parent?.id;
    // An unregistered child has no business authority, even if a Host plugin
    // tries to treat it as another Team Lead.
    return parentId && this.weixin.remote(parentId) ? { allow: [], active: false } : null;
  }

  /** Business access belongs exclusively to the currently activated workspace. */
  roleFor(agent: DshAgent | undefined): RuntimeRole {
    if (!agent || !this.workspace || agent.session.header.cwd !== this.workspace.statePath) return null;
    const remote = this.weixin.remote(agent.id);
    if (remote) return remote.workspace_id === this.backupWorkspaceId && remote.state === 'active' && remote.enabled ? 'weixin-access' : null;
    if (agent.id === this.accessSessionId) return 'feishu-access';
    if (this.workItemByChild.has(agent.id)) return 'worker';
    const header = agent.session.header;
    const isTopLevel = !header.parentSession && header.origin !== 'subagent';
    if (!isTopLevel) return null;
    const preset = this.ctx.agentPresets?.composedPreset(agent.ctx as DshContext) ?? header.agentPreset;
    if (preset === 'pa24') return 'local-robot';
    return null;
  }
  /** A mounted tool is not a lasting grant. Remote binding is checked on every call. */
  async assertCall(agent: DshAgent | undefined): Promise<void> {
    if (!agent || !this.weixin.remote(agent.id)) return;
    await this.weixin.assertActive(agent.id);
    if (agent.session.header.cwd !== this.workspace?.statePath || agent.session.header.parentSession ||
      (this.ctx.agentPresets?.composedPreset(agent.ctx as DshContext) ?? agent.session.header.agentPreset) !== 'pa24') throw new Error('微信会话身份或预设已改变。');
  }

  /** Whether a subagent provider currently resolves (F18): an absent provider bundle leaves its extras unmounted. */
  providerAvailable(name: string): boolean {
    try {
      return this.ctx.subagents?.getProvider?.(name) != null;
    } catch {
      return false;
    }
  }

  private extraToolResolution: { requested: string[]; active: string[]; filtered: string[] } | null = null;

  /** Latest extraLocalTools resolution for the local role; surfaced by the health report (F18). */
  noteExtraToolResolution(resolution: { requested: string[]; active: string[]; filtered: string[] }): void {
    if (this.preparingWorkspace) { this.preparingWorkspace.extraToolResolution = resolution; return; }
    this.extraToolResolution = resolution;
  }

  /** mcp-remote token cache presence for the qwennote channel (F18 WP3):
   *  existence + mtime only — token contents are never read. */
  private async qwennoteTokenCache(): Promise<{ exists: boolean; updatedAt: Date | null }> {
    try {
      const { stat, readdir } = await import('node:fs/promises');
      const { homedir } = await import('node:os');
      const { join } = await import('node:path');
      const dir = join(homedir(), '.mcp-auth', 'mcp-remote-v1');
      const info = await stat(dir).catch(() => null);
      if (!info?.isDirectory()) return { exists: false, updatedAt: null };
      // The newest file mtime approximates the last token refresh.
      let latest: Date | null = null;
      for (const name of await readdir(dir)) {
        const file = await stat(join(dir, name)).catch(() => null);
        if (file?.isFile() && (!latest || file.mtime > latest)) latest = file.mtime;
      }
      return { exists: true, updatedAt: latest };
    } catch {
      return { exists: false, updatedAt: null };
    }
  }

  readonly modelBudgets = new ModelBudgets({
    host: () => this.ctx,
    context: () => this.repos && this.workspace && this.workspaceBinding && this.config ? { repos: this.repos, path: this.workspace.statePath, binding: this.workspaceBinding,
      config: this.config.budget, timeZone: this.config.timeZone, maxWorkers: this.config.maxWorkers } : null,
    activate: id => this.skillRuns.activateBudget(id), resumeInput: (id, sessionId) => this.skillRuns.resumeBudgetInput(id, sessionId), detached: work => this.executions.detached(work),
  });
  async releaseBudget(input: Record<string, unknown>) { return this.executions.run(() => this.modelBudgets.grant(input)); }
  private calendarReadScope() {
    return { registry: this.sourceRegistry, owner: this.config!.ownerOpenId, workspace: this.workspace!.statePath, timeZone: this.config!.timeZone };
  }
  readonly workerRuns = new WorkerRuns({
    calendarRead: async value => this.dbRef.kind === 'sqlite' ? calendarProof(value, this.calendarReadScope()) : undefined,
    budget: this.modelBudgets,
    lease: work => this.executions.run(work),
    context: () => this.repos && this.workspace && this.workspaceBinding ? { repos: this.repos, path: this.workspace.statePath, binding: this.workspaceBinding } : null,
    allowed: role => this.config?.enabledWorkers.includes(role) === true && !this.closed && !this.workspaceChanging,
    expire: async id => { await this.workLifecycle.stop(id, 'timed_out'); },
    cancel: async id => { await this.workLifecycle.stop(id); },
  });
  private readonly workItemByChild = new Map<string, WorkItemRow>();
  private readonly workLifecycle = new WorkItemLifecycle({
    repo: () => this.repos!.workItems,
    maxWorkers: () => this.config!.maxWorkers,
    available: () => !!this.repos && !!this.config && !this.closed && !this.workspaceChanging,
    start: async item => { await this.startWorker(item); },
    release: (item, end) => this.releaseUnread(item, end),
    revive: (item, evidence) => this.reviveWorker(item, evidence),
    resume: async (item, input) => {
      if (!this.config?.enabledWorkers.includes(item.role)) throw new Error('原职责已撤销启用，不能继续执行。');
      const selected = await this.selectedWorkSkill(item);
      if (item.active_worker_run_id) {
        const run = await this.repos!.workerRuns.current(item.id);
        if (run && !run.snapshot.execution) {
          const previous = run.snapshot.fromRunId ? await this.repos!.workerRuns.get(run.snapshot.fromRunId) : null;
          await this.repos!.workerRuns.freeze(run.id, { resumedInSession: item.child_session_id, fromRunId: previous?.id ?? null,
            original: previous?.snapshot.execution ?? null, selectedSkill: selected, instruction: input });
          // A plan check must read the pinned selection again. A previous turn
          // may contain a now-restricted item, even when another is still visible.
          if (previous && !await isPlanReadWork(this.repos!, item) && !await hasCalendarReturn(this.repos!, item)) input += '\n\n原执行和核对依据（仅续办未完成项）：\n' + JSON.stringify(await this.repos!.workerRuns.continuation(item.id));
        }
      }
      input += '\n\n沿原交办完成剩余工作；核对原会话和已保存动作，已成功步骤不重做，未知结果先核对。使用 pa24_run progress 报告真实阶段、已完成内容和下一步；缺信息或外部结果时使用 wait。';
      if (selected) input += `\n\n任务 skill ${selected.name}：\n${selected.content}`;
      const parent = await this.ctx.sessionController.resolveAgent(item.parent_session_id);
      if ('error' in parent) throw parent.error;
      this.workerParents.add(item.parent_session_id);
      const messageId = await this.executions.detached(() => this.ctx.subagents.sendMessage(parent.agent, item.child_session_id!, [{ type: 'text', text: input },
        ...(['calendar', 'reminders'].includes(item.role) ? [{ type: 'text', text: workOwnerInputPrompt(item.execution_scope?.ownerInput) }] : []), workExecutionContent(item)], { signal: this.lifetime.signal })).catch(error => { throw Object.assign(error, { outcome: error.outcome ?? 'unknown' }); });
      return typeof messageId === 'string' ? messageId : undefined;
    },
    quiesce: async item => {
      const child = (this.ctx.get('agents') as AgentRegistry | null)?.get?.(item.child_session_id ?? item.id);
      if (child?.whenIdle) await child.whenIdle();
      else if (child) throw new Error('宿主无法确认旧 Worker 已停止，请等待其结束后继续。');
    },
    interrupt: async item => {
      const childId = item.child_session_id ?? item.id;
      if (await directChild(this.ctx, item.parent_session_id, childId)) {
        this.ctx.subagents.interrupt(childId, { kind: 'user' });
        return;
      }
      const live = (this.ctx.get('agents') as AgentRegistry | null)?.get?.(childId);
      if (live || item.active_worker_run_id) throw new Error('原生父子会话关系不符，未执行该子会话操作。');
    },
    track: item => this.trackWorkItem(item),
    completion: { workspacePath: () => this.workspace!.statePath,
      resolve: async (item, failed) => await calendarReadCompletion(this.repos!, item, failed)
        ?? await todoCompletion(this.repos!, item, failed)
        ?? await planReadCompletion(this.repos!, item, failed, current => this.readAcceptedEvidence(current)),
      read: item => new WorkCompletionHistory(this.ctx, async work => (await this.repos!.modelBudget.releases(work.active_worker_run_id ?? ''))
        .filter(row => row.run_id === work.active_worker_run_id && row.work_item_id === work.id && row.session_id === (work.child_session_id ?? work.id) && row.status === 'used' && row.record.consumedAt && row.record.executionId === work.execution_id)
        .map(row => ({ messageId: row.native_message_id, consumedAt: row.record.consumedAt! }))).read(item),
      delivered: () => { void this.kickOutbox(); }, warn: message => console.warn(`[pa24] ${message}`),
    },
  });
  private trackWorkItem(item: WorkItemRow): void {
    if (item.execution_mode === 'skill' && !item.child_session_id) return;
    if (this.workItemByChild.size > 500) {
      for (const [id, row] of this.workItemByChild) {
        if (['completed', 'failed', 'stopped'].includes(row.status)) this.workItemByChild.delete(id);
      }
    }
    this.workItemByChild.set(item.child_session_id ?? item.id, item);
  }

  getTransport(): FeishuTransport | null {
    return this.transport;
  }

  /** Quiet hours / vacation read from the memory authority at dispatch time. */
  private readonly silencePolicy: SilencePolicy = {
    silentUntil: async () => {
      try { return (await this.prepareSilence())(); } catch (error) {
        // Fail open, but visibly: a broken preference must not silently
        // garble reminders without a trace.
        const cause = (error as Error).cause;
        console.warn(`[pa24] 读取免打扰偏好失败（按不静默处理）：${cause instanceof Error ? cause.message : (error as Error).message}`);
        return null;
      }
    },
  };

  private async prepareSilence(): Promise<() => Date | null> {
    try {
      const search = await this.memory!.prepareSearch(), binding = this.workspaceBinding, tz = this.config?.timeZone ?? 'Asia/Shanghai';
      return () => {
        if (binding !== this.workspaceBinding || tz !== (this.config?.timeZone ?? 'Asia/Shanghai')) throw new Error('工作区或通知时区已变化，请重新核验。');
        const timestamp = Date.now();
        const until = quietUntil(this.config?.preferences, tz, timestamp);
        if (until) return until;
        const vacation = search({ topic: '休假', mode: 'facts', limit: 20 }, timestamp);
        for (const record of vacation.records) {
          if (record.status !== 'confirmed') continue;
          const end = record.validUntil ? new Date(record.validUntil) : null;
          if (end && end.getTime() > timestamp) return end;
        }
        const quiet = search({ topic: '通知偏好', mode: 'facts', limit: 20 }, timestamp);
        const now = new Date(timestamp);
        for (const record of quiet.records) {
          if (record.status !== 'confirmed') continue;
          const match = record.content.match(/安静时段\s*(\d{1,2}):(\d{2})\s*[-–~]\s*(\d{1,2}):(\d{2})/);
          if (!match) continue;
          const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false, hourCycle: 'h23' });
          const parts = Object.fromEntries(fmt.formatToParts(now).map(p => [p.type, p.value]));
          const minutesNow = Number(parts.hour) * 60 + Number(parts.minute);
          const start = Number(match[1]) * 60 + Number(match[2]);
          const endMin = Number(match[3]) * 60 + Number(match[4]);
          const inWindow = start <= endMin ? minutesNow >= start && minutesNow < endMin : minutesNow >= start || minutesNow < endMin;
          if (inWindow) return new Date(now.getTime() + ((endMin - minutesNow + 1440) % 1440 || 1440) * 60_000);
        }
        return null;
      };
    } catch (error) {
      // The caller decides between a warning and a hold; the reason stays on the error for the one that logs it.
      throw new Error('读取免打扰偏好失败。', { cause: error });
    }
  }

  /** One durable owner notification with a stable dedup key. */
  private async notifyOwner(dedupKey: string, text: string): Promise<void> {
    const notification = await this.ownerNotification(dedupKey, text);
    if (!notification) return;
    if (dedupKey.startsWith('reminder:') || dedupKey.startsWith('remindsrc:')) await this.repos!.reminders.enqueueLegacyNotification(notification);
    else await this.repos!.outbox.enqueue(notification);
  }

  /** Resolve the target before a caller commits its business change + outbox. */
  private async ownerNotification(dedupKey: string, text: string): Promise<NewOutbox | null> {
    if (!this.config) return null;
    if (this.config.notifyChannel === 'wecom') {
      // Single-direction owner push; clock timing remains in the calendar app.
      const owner = await this.wecomChannels.wecomOwnerUserid();
      return {
        dedupKey,
        channel: 'wecom',
        target: owner.userid,
        kind: 'text',
        content: { text },
      };
    }
    if (!this.config.ownerOpenId) return null;
    return {
      dedupKey,
      channel: 'feishu',
      target: this.config.ownerOpenId,
      kind: 'text',
      content: { text },
    };
  }

  /** Public channel surfaces (F30): panel RPC and the connection tool keep a
   *  stable runtime face; implementations live in WecomChannels. */
  private async authTick(): Promise<void> {
    return this.executions.run(async () => {
      if (!this.closed && this.config && this.repos) await this.connectionHealth.monitorWecom();
    });
  }

  wecomCheck(): Promise<WecomDiagnostics> {
    return this.executions.run(async () => {
      const result = await this.wecomChannels.wecomCheck();
      await this.connectionHealth.check(['wecom'], { wecom: result });
      this.accessAccountChanged();
      return result;
    });
  }

  wecomDiagnosticsSnapshot(): WecomDiagnostics | null {
    return this.wecomChannels.wecomDiagnosticsSnapshot();
  }

  // ---- access account on the host's Plugins page (#309) ---------------------

  /** Whether the configuration switches the WeCom channel on: a WeCom source, WeCom push, or a legacy selector set to WeCom. */
  private wecomSwitchedOn(): boolean {
    return !!this.config && this.vendorCliCalled(this.config).wecom;
  }

  /** The read-only check the Plugins page starts: each switched-on channel, one after the other, and nothing else. */
  async checkSwitchedOnAccess(): Promise<void> {
    if (feishuSwitchedOn(this.config)) await this.checkAccess();
    if (this.wecomSwitchedOn()) await this.wecomCheck();
  }

  private readonly accessAccountListeners = new Set<() => void>();

  /** Whether the Feishu channel is the fake one (`PA24_TRANSPORT=fake`): a test Host, never a working link. */
  private get fakeTransport(): boolean { return (this.env.PA24_TRANSPORT ?? '').trim() === 'fake'; }

  /** The WeCom access result is no longer current: drop it and tell the Plugins page, which shows the stored results. */
  private forgetWecomAccess(): void {
    this.wecomChannels.invalidate();
    this.accessAccountChanged();
  }

  /** Neither channel's access result is current any more, the configuration or its secrets having changed. */
  private forgetAccessResults(): void {
    this.diagnostics = null;
    this.forgetWecomAccess();
  }

  /** Call `listener` after each change the plugin makes to the stored access results; returns a disposer. */
  onAccessAccount(listener: () => void): () => void {
    this.accessAccountListeners.add(listener);
    return () => { this.accessAccountListeners.delete(listener); };
  }

  /** What the Plugins page shows of this workspace's access: the stored results of the switched-on channels, and no probe. */
  accessAccountState(): AccessAccount {
    const config = this.config;
    if (!this.workspace || !config) return { state: 'unbound' };
    return {
      state: 'reported', mode: config.mode, timeZone: config.timeZone,
      feishu: feishuSwitchedOn(config) ? feishuAccessReport(this.diagnostics) : null,
      wecom: this.wecomSwitchedOn() ? wecomAccessReport(this.wecomChannels.wecomDiagnosticsSnapshot()) : null,
    };
  }

  private accessAccountChanged(): void {
    for (const listener of this.accessAccountListeners) listener();
  }

  // ---- inbound: durable inbox before ACK -----------------------------------

  private async feishuRejection(event: InboundEvent, config: PaConfig, repos: Repos,
    { expectedApp, pilot, receipt }: { expectedApp: string; pilot: boolean; receipt?: InboxRow }) {
    const checkBinding = pilot || (this.db?.kind === 'sqlite' && event.appId && knownTenant(event.tenantKey));
    if (receipt) {
      const { pilotProfile, receivedProfile } = receipt.payload;
      const changed = [pilotProfile, receivedProfile].some(profile => profile !== undefined && profile !== config.larkProfile);
      if (changed || (pilot && (receipt.kind !== event.kind || receipt.event_id !== event.eventId))) return '飞书事件与入账记录不符。';
      if (!checkBinding) return null;
    }
    if (event.kind === 'message' && event.chatType !== 'p2p') return '仅处理主人私聊消息。';
    if (!config.ownerOpenId || event.senderOpenId !== config.ownerOpenId) return '发送者不是已绑定的主人。';
    if (expectedApp && event.appId && event.appId !== expectedApp) return '事件来自另一个应用，不属于本24私助。';
    if (pilot || config.storage === 'sqlite' && config.sources && config.mode === 'feishu' && (!config.folderToken || !config.tasklistId)) {
      if (config.mode !== 'feishu' || !expectedApp || !event.appId || !knownTenant(event.tenantKey)) return '飞书事件的应用或租户无法核对。';
      if (event.kind === 'card' && !event.eventId?.trim()) return '飞书审核卡缺少可核验的事件号。';
    }
    let refreshProfile = false;
    if (checkBinding) {
      const previous = await repos.bindings.get(event.appId, event.tenantKey, config.ownerOpenId);
      // A profile change takes effect on the first new owner message only.
      // The binding update below is conditional on successful inbox deduplication.
      refreshProfile = !!previous && previous.lark_profile !== config.larkProfile;
      const mayRefresh = !pilot && !receipt && event.kind === 'message' && config.mode === 'feishu' && !!expectedApp;
      if (previous && (previous.status !== 'active' || (refreshProfile && !mayRefresh))) return '飞书事件的绑定无法核对。';
    }
    const conflict = await feishuBindingConflict(repos, config.ownerOpenId, event.appId || expectedApp, event.tenantKey, {
      requireEstablishedTenant: pilot && event.kind === 'card', requireUniqueTenant: pilot || refreshProfile,
    });
    if (conflict === 'app') return '事件应用与已确认的主人归属不一致。';
    if (conflict === 'tenant') return '事件租户缺失或与已绑定的主人身份不一致。';
    return null;
  }

  async handleInbound(event: InboundEvent): Promise<void> {
    return this.executions.run(async () => {
      const { config, repos, db } = this;
      if (!config || !repos || !db) throw new Error('24私助尚未就绪。');
      const expectedApp = this.secretEnv()[config.appIdEnv] ?? '';
      const pilot = this.routerPilot;
      const accept = async () => {
        const reason = await this.feishuRejection(event, config, repos, { expectedApp, pilot });
        if (reason) {
          // The digest identifies only a refusal. It must never authorize a click.
          const eventId = event.eventId?.trim() ? event.eventId : 'unnumbered:' + hash(JSON.stringify({ ...event, eventId: '' }));
          await repos.inbox.insertRejected({ eventId, source: 'feishu', kind: event.kind, payload: event }, reason);
          return false;
        }
        // Never promote a local row key to a platform ID. Only this runtime can
        // declare which profile was in use at receipt, never the sender.
        const { inserted } = await repos.inbox.insert({
          eventId: event.kind === 'card' && !event.eventId ? randomUUID() : event.eventId,
          source: 'feishu',
          kind: event.kind,
          payload: { ...event, pilotProfile: pilot ? config.larkProfile : undefined,
            receivedProfile: !pilot && db.kind === 'sqlite' ? config.larkProfile : undefined,
            // Scope a replay to this receiver without treating its app as evidence from the event.
            dedupScope: db.kind === 'sqlite' && expectedApp && event.kind === 'message'
              ? { app: expectedApp, tenant: knownTenant(event.tenantKey) ? event.tenantKey : null } : undefined,
            identityRejected: undefined, rejected: undefined, reservedNoteId: undefined },
          planTimeZone: event.kind === 'message' && planQuestionScope(event.text) ? config.timeZone : undefined,
        });
        if (!inserted || config.mode !== 'feishu') return inserted;
        const tenantKey = event.tenantKey || 'unknown';
        if (db.kind === 'sqlite') {
          // A click or an incomplete application identity cannot establish a tenant.
          if (event.kind !== 'message' || !expectedApp || event.appId !== expectedApp) return true;
          if (!knownTenant(tenantKey)) {
            // Preserve the legacy placeholder once, never refresh it or store a malformed tenant.
            if (tenantKey !== 'unknown' || await repos.bindings.get(event.appId, tenantKey, config.ownerOpenId)) return true;
          }
        }
        await repos.bindings.upsert({
          appId: event.appId || expectedApp, tenantKey,
          ownerOpenId: config.ownerOpenId, larkProfile: config.larkProfile, chatId: event.chatId,
        });
        return true;
      };
      // Keep the first tenant claim and inbox receipt indivisible. SQLite
      // repository calls join this transaction, including nested inbox inserts.
      const inserted = db.kind === 'sqlite' ? await db.withTransaction(accept) : await accept();
      if (!inserted) return;
      this.lastReceivedAt = nowIso();
      if (config.ownerOpenId && event.senderOpenId === config.ownerOpenId && expectedApp && event.appId === expectedApp && knownTenant(event.tenantKey)) {
        await this.recordConnectionEvidence('feishu.inbound-enterprise', '真实入站携带企业标识，已通过当前主人与应用校验；授权企业另列。', { appId: event.appId, tenantKey: event.tenantKey, ownerOpenId: event.senderOpenId });
        await this.recordConnectionEvidence(event.kind === 'card' ? 'feishu.card-receive' : 'feishu.receive',
          '已接纳通过主人、应用与企业归属校验的入站；消息处理与审核裁决分别记录。', { eventId: event.eventId, kind: event.kind, tenantKey: event.tenantKey, profile: config.larkProfile });
      }
      void this.kickDispatcher();
    });
  }

  private kickDispatcher(): void {
    this.executions.detached(() => this.inboxLifecycle.dispatch());
    if (this.pollingRuns) return;
    this.pollingRuns = true;
    const binding = this.workspaceBinding;
    void this.executions.afterTransition(async () => {
      if (binding === this.workspaceBinding && !this.closed) {
        const admission = this.admissionFor();
        await admission?.recover();
        await admission?.startClaimed(await admission?.pendingStarts() ?? []);
        await this.workLifecycle.retryCompletions();
        await this.workLifecycle.retryStops();
        const session = this.accessSessionId ? this.ctx.sessions.get?.(this.accessSessionId) : undefined;
        if (session) await this.planEngine.recover(session).catch(error => console.warn(`[pa24] 定时触发恢复待核对：${(error as Error).message}`));
        await this.modelBudgets.poll();
        await this.skillRuns.poll();
        await this.planResults.reconcile();
        await this.taskPlans.reconcile();
        await this.runHistory.pruneDiagnostics();
        const routing = this.routingFor();
        if (routing) await routing.sweep();
        // Work the entry accepted starts when capacity frees, not only when it was accepted.
        await this.admissionFor()?.pump();
        await this.reconcileWeixinInputs();
      }
    }).catch(() => { /* Shutdown/transition refuses new leases; native evidence remains recoverable. */ }).finally(() => { this.pollingRuns = false; });
  }

  private async rejectWeixinReference(row: InboxRow, target: WeixinIdentity) {
    const error = '无法核对引用、原交办或当前权限。请引用同一微信已收到的结果，或单独写明一个交办编号。';
    await this.weixin.enqueue(`route-unknown:${row.event_id}`, target, { inboxEventId: row.event_id }, error);
    await this.repos!.inbox.mark(row.event_id, { status: 'rejected', error });
  }

  private async processWeixinInbox(row: InboxRow): Promise<void> {
    const payload = row.payload as WeixinEnvelope;
    let binding;
    try { binding = await this.weixin.assertActive(payload.sessionId); }
    catch {
      await this.repos!.inbox.mark(row.event_id, { status: 'received', error: '微信绑定已停止，保留消息待原身份恢复。' }); return;
    }
    if (!row.binding_generation || row.binding_generation !== binding.generation || !sameWeixinIdentity(payload, weixinIdentity(binding)) ||
        !payload.nativeId || payload.rejection || !payload.text.trim()) {
      await this.repos!.inbox.mark(row.event_id, { status: 'rejected', error: '微信清洁收件与当前绑定不符。' }); return;
    }
    if (this.db?.kind === 'sqlite' && isWeixinConnectionQuestion(payload)) {
      const target = weixinIdentity(binding);
      const prior = await this.repos!.inbox.latestWeixinMessage(binding.generation, row.event_id);
      const evidence = messageProof(prior, prior ? await this.repos!.outbox.messageReplies(prior.event_id) : [], target);
      await this.weixin.enqueue(`weixin-connection:${row.event_id}`, target, { inboxEventId: row.event_id }, weixinConnectionAnswer(evidence));
      await this.repos!.inbox.mark(row.event_id, { status: 'delivered' });
      return;
    }
    if (['/24pa', '/帮助'].includes(payload.text.trim())) {
      await this.weixin.enqueue(`weixin-help:${row.event_id}`, weixinIdentity(binding), { inboxEventId: row.event_id },
        '24私助已收到你的消息。你可以用文字交办日程、待办、备忘，查看进度，按事项编号补充、停止或继续，也可以管理晨报、复盘等常用计划。配置、资料审核和投递核对请到电脑端。计划结果可以发到微信：在电脑端为选定计划选择「微信本人（文本）」，只发文本。'
        + (this.routerPilot ? '你还可以引用原消息追问，或引用待办列表说“把第1条截止改到明天”。找不到原消息时，请写明交办编号。' : ''));
      await this.repos!.inbox.mark(row.event_id, { status: 'delivered' }); return;
    }
    await this.weixin.sessions.ensure(binding, { id: this.workspace!.id, path: this.workspace!.statePath }, false);
    await this.gate(binding.session_id, async () => {
      const identity = weixinIdentity(await this.weixin.assertActive(binding.session_id));
      const routing = this.routerPilot && this.routingFor();
      if (routing) {
        const message: OwnerMessage = {
          row, text: payload.text.trim(), originMessageId: payload.nativeId!,
          source: { kind: 'weixin', account: identity.accountId, owner: identity.ownerId, generation: identity.generation, originEventId: row.event_id },
          replyTarget: identity,
        };
        const ids = weixinWorkIds(payload.text);
        if (ids.length) {
          const item = ids.length === 1 && await this.repos!.workItems.get(ids[0]!);
          if (!item || !await this.remoteBusinessWork(item, identity.sessionId)) return this.rejectWeixinReference(row, identity);
        }
        // An unquoted control request is handled with pa24_jobs. It may
        // concern an earlier, non-routed work item. No implicit "latest".
        const control = /(?:查询|查看|进度|状态|停止|暂停|撤回|撤销授权|取消授权)/u.test(payload.text);
        if (payload.replyTo || (ids.length && !control)) {
          if (await this.attachReply(message, payload.replyTo, identity)) return;
        }
        await routing.receive(message);
        return;
      }
      await this.submitToSession(binding.session_id, `weixin:${row.event_id}`, [{ type: 'text', text: payload.text }], this.config!.timeZone, row.event_id);
    });
  }

  async weixinDesktop(input: Record<string, unknown>, action?: string): Promise<unknown> {
    return this.executions.run(async () => {
      this.assertWorkspaceBinding(typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null);
      if (!this.localSessionId || !this.repos) throw new Error('电脑端管理会话未就绪。');
      const read = async () => {
        const state = await this.weixin.loginState(), generation = typeof input.generation === 'string' ? input.generation : state.binding?.generation;
        const offset = Number(input.offset ?? 0);
        if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('页码无效。');
        const bindings = (await this.repos!.weixin.list()).filter(row => row.workspace_id === this.backupWorkspaceId)
          .map(({ cursor: _cursor, ...row }) => row);
        if (generation && !bindings.some(row => row.generation === generation)) throw new Error('微信历史不属于此工作区。');
        const original = state.binding && this.db?.kind === 'sqlite' ? await this.repos!.inbox.latestWeixinMessage(state.binding.generation) : null;
        const reply = original && state.binding ? messageProof(original, await this.repos!.outbox.messageReplies(original.event_id), weixinIdentity(state.binding)) : null;
        return { ...state, bindings, generation, offset, workspaceBinding: this.workspaceBinding, reply,
          inbox: generation ? await this.repos!.inbox.weixinRows(generation, offset) : [],
          deliveries: generation ? await this.repos!.outbox.weixinRows(generation, offset) : [] };
      };
      if (!action) return read();
      return this.gate('weixin-desktop', async () => {
        if (action === 'login') await this.weixin.startLogin();
        else if (action === 'cancel') this.weixin.cancelLogin();
        else if (action === 'code') this.weixin.submitCode(String(input.code ?? ''));
        else if (action === 'preview') {
          if (typeof input.op !== 'string' || !WEIXIN_BINDING_OPS.includes(input.op as typeof WEIXIN_BINDING_OPS[number])) throw new Error('微信绑定操作无效。');
          return { ...await this.weixin.preview(input.op as typeof WEIXIN_BINDING_OPS[number]), workspaceBinding: this.workspaceBinding };
        } else if (action === 'apply') {
          if (input.confirm !== true) throw new Error('请确认预览中的微信身份与影响。');
          await this.weixin.apply(String(input.previewId ?? ''));
          const sessionId = this.weixinEntryId;
          if (sessionId) await this.gate(sessionId, async () => {
            await this.routingFor()?.arrangeNext(await this.repos!.triggerEvents.routeKeys(sessionId));
          });
          this.inboxLifecycle.dispatch(); void this.kickDispatcher();
        } else if (action === 'delivery' || action === 'input-close') {
          const generation = String(input.generation ?? ''), binding = await this.repos!.weixin.get(generation);
          const evidence = String(input.evidence ?? '').trim(), requestId = String(input.requestId ?? '');
          if (binding.workspace_id !== this.backupWorkspaceId || input.confirm !== true || !evidence || evidence.length > 2000 || !/^[a-zA-Z0-9-]{16,100}$/.test(requestId)) throw new Error('请核对原微信身份，并填写本人核对依据。');
          if (action === 'delivery') {
            if (typeof input.op !== 'string' || !['received', 'retry', 'abandon'].includes(input.op) || !Number.isSafeInteger(input.id) || !Number.isSafeInteger(input.revision)) throw new Error('投递操作或版本无效。');
            await this.repos!.outbox.review({ id: Number(input.id), revision: Number(input.revision), requestId, actorSessionId: this.localSessionId!,
              generation, action: input.op as 'received' | 'retry' | 'abandon', evidence });
          } else {
            await this.gate(binding.session_id, async () => {
              if (binding.enabled) throw new Error('先停止微信入口，再核对未结输入。');
              const row = await this.repos!.inbox.get(String(input.eventId ?? ''));
              if (!row || row.source !== 'weixin' || row.binding_generation !== generation) throw new Error('原输入身份不符。');
              const review = () => this.repos!.weixin.reviewInput({ eventId: row.event_id, generation, requestId, actorSessionId: this.localSessionId!, evidence });
              if (row.status !== 'admitted') return review();
              const target = row.target_session, request = row.request_id;
              if (!target || !request) throw new Error('原输入缺少会话或请求编号。');
              const close = async () => {
                const current = await this.repos!.inbox.get(row.event_id);
                if (current?.status !== 'admitted' || current.target_session !== target || current.request_id !== request
                  || current.binding_generation !== generation) throw new Error('原输入状态或身份已改变。');
                await this.checkWeixinInputIdle(target, request, binding.session_id);
                // Commit the owner's decision even when the in-memory reply was lost on restart.
                await review();
                await this.inboxLifecycle.complete(target, new Set([request]), async () => {});
              };
              if (target === binding.session_id) return close();
              await this.verifyWeixinChild(row, target, weixinIdentity(binding));
              await this.gate(target, close);
            });
          }
        } else throw new Error('未知微信管理操作。');
        return read();
      });
    });
  }

  private async verifyWeixinChild(row: InboxRow, target: string, identity: WeixinIdentity): Promise<void> {
    const repos = this.repos!, trigger = await repos.triggerEvents.byOrigin('weixin', row.event_id);
    const work = await repos.workItems.byWorkerSession(target);
    if (trigger && matchesWeixinInput(this.backupWorkspaceId, identity, trigger, row)
      && work?.origin === 'weixin' && work.parent_session_id === identity.sessionId && work.child_session_id === target
      && work.delivery === 'weixin' && isDeepStrictEqual(work.delivery_target, identity)) {
      for (const link of await repos.triggerDispositions.ofTrigger(trigger.id)) {
        if (link.kind !== 'decision' || !link.decision_id || link.work_item_id !== work.id) continue;
        const decision = await repos.routingDecisions.get(link.decision_id);
        if (decision?.kind === 'attach' && decision.work_item_id === work.id && decision.decision_item_id === link.decision_item_id) return;
      }
    }
    throw new Error('无法核对微信补充与原交办会话的归属。');
  }

  private async checkWeixinInputIdle(target: string, request: string, entry: string): Promise<void> {
    let history: DshSession;
    try { history = await readWeixinSession(this.ctx, target); }
    catch (error) {
      // #338: a genuinely absent session cannot run or queue the input.
      if ((error as Error).name === 'SessionPersistenceNotFoundError' && !this.ctx.sessions.get?.(target)) return;
      throw error;
    }
    const parent = history.header.parentSession, child = target !== entry;
    if (history.id !== target || history.header.cwd !== this.workspace?.statePath
      || (typeof parent === 'string' ? parent : parent?.id) !== (child ? entry : undefined)) throw new Error('原会话工作区或父子归属不符。');
    const host = await this.ctx.sessionController.state?.({ sessionId: target }, this.lifetime.signal);
    if (!host || host.running || (child ? host.queue?.length || hasQueuedWorkerInput(history)
      : host.queue?.some(item => item.rpcId === request) || inspectWeixinInput(history, request).state === 'queued')) {
      throw new Error('原会话仍在运行或排队，请先在原会话取消或完成；不会重复提交。');
    }
  }

  /** Whether the turn that took `row` had taken work from it before the process was lost (#346). Through the
   *  entry the acceptance is on record against the message itself. The direct path keeps no such record: what the
   *  session went on to do is on record by time — work it made after the message was handed to it, in the turn
   *  that had it. Work that ended at its admission and never reached a Worker was not taken: nothing of it comes
   *  back to the owner. */
  private async turnTookWork(row: InboxRow, db: PaDb, repos: Repos): Promise<boolean> {
    const standing = `(w.status <> 'failed' or exists (select 1 from pa24.worker_run r where r.work_item_id = w.id))`;
    const trigger = await repos.triggerEvents.byOrigin('feishu', row.event_id);
    if (trigger) {
      const found = await db.query(`select 1 from pa24.routing_decision d join pa24.work_item w on w.id = d.work_item_id
        where d.trigger_id = $1 and d.kind = 'accept' and ${standing} limit 1`, [trigger.id]);
      return found.rowCount > 0;
    }
    if (!row.target_session || !row.processed_at) return false;
    const found = await db.query(`select 1 from pa24.work_item w where w.parent_session_id = $1 and w.decision_id is null and w.created_at >= $2
      and ${standing} limit 1`, [row.target_session, row.processed_at]);
    return found.rowCount > 0;
  }

  private async reconcileWeixinInputs(sessionId?: string): Promise<void> {
    const repos = this.repos, workspace = this.workspace;
    if (!repos || !workspace) return;
    for (const candidate of await repos.inbox.listAdmitted()) {
      if (candidate.source !== 'weixin' || !candidate.request_id || !candidate.target_session || sessionId && candidate.target_session !== sessionId) continue;
      // Share the admission/manual-close gate, then read the current row. A
      // snapshot taken before the owner closed an input must not revive it.
      await this.gate(candidate.target_session, async () => {
        const row = await repos.inbox.get(candidate.event_id);
        if (!row || row.status !== 'admitted' || !row.request_id || !row.target_session ||
            row.request_id !== candidate.request_id || row.target_session !== candidate.target_session) return;
        const trigger = await repos.triggerEvents.byOrigin('weixin', row.event_id);
        if (trigger && trigger.session_id !== row.target_session) {
          if (!await weixinSupplementFinished(repos, this.backupWorkspaceId, trigger, row).catch(() => false)) return;
          this.inboxLifecycle.restore(row);
          await this.inboxLifecycle.complete(row.target_session, new Set([row.request_id]), async () => {});
          return;
        }
        if (trigger) {
          try {
            await recoverWeixinReply({ repos, host: this.ctx, routing: this.routingFor(), workspaceId: this.backupWorkspaceId,
              cwd: workspace.statePath, inbox: this.inboxLifecycle, weixin: this.weixin }, row, trigger);
          } catch {
            await repos.inbox.mark(row.event_id, { status: 'admitted', error: '原微信输入或回执待核对；未重新提交。' },
              { sessionId: row.target_session, requestId: row.request_id }).catch(() => {});
          }
          return;
        }
        this.inboxLifecycle.restore(row);
        try {
          const envelope = row.payload as WeixinEnvelope, binding = await repos.weixin.get(row.binding_generation!);
          if (binding.workspace_id !== this.backupWorkspaceId || !sameWeixinIdentity(envelope, weixinIdentity(binding)) || row.target_session !== binding.session_id) throw new Error('原微信输入归属无法核对。');
          const history = await readWeixinSession(this.ctx, row.target_session);
          if (history.id !== binding.session_id || history.header.cwd !== workspace.statePath || history.header.parentSession) throw new Error('原微信会话历史归属不符。');
          const evidence = inspectWeixinInput(history, row.request_id);
          if (evidence.state === 'complete' || evidence.state === 'canceled') {
            await this.inboxLifecycle.complete(row.target_session, new Set([row.request_id]), async inboxId => {
              await this.weixin.enqueue(`weixin-reply:${inboxId}`, weixinIdentity(binding), { inboxEventId: inboxId }, evidence.text);
            }, evidence.state === 'canceled' ? '原输入已取消，不重复执行。' : undefined);
          } else {
            // Follow the adopted input through its durable WorkerRun even when a
            // continuation reports to the work's original (different) entrance.
            const results = await repos.workerRuns.ownerInputResults(row.event_id);
            const complete = results.length > 0 && results.every(result => {
              const source = result.scope.ownerInput;
              return result.scope.workspaceId === this.backupWorkspaceId && source?.kind === 'weixin' && source.remoteIdentity &&
                sameWeixinIdentity(source.remoteIdentity, weixinIdentity(binding)) && result.adopted === 'adopted' &&
                ['completed', 'failed'].includes(result.status) && !!result.outbox_key;
            });
            if (complete) await this.inboxLifecycle.complete(row.target_session, new Set([row.request_id]), async () => {});
            else if ('reason' in evidence && row.error !== evidence.reason) await repos.inbox.mark(row.event_id, { status: 'admitted', error: evidence.reason });
          }
        } catch {
          const reason = '原微信输入持久记录待核对；未自动重发，请在电脑端核对原交办。';
          if (row.error !== reason) await repos.inbox.mark(row.event_id, { status: 'admitted', error: reason }).catch(() => {});
        }
      });
    }
  }

  private async remoteBusinessWork(item: WorkItemRow, sessionId: string): Promise<boolean> {
    if (await isPlanReadWork(this.repos!, item) || await hasCalendarReturn(this.repos!, item)) return false;
    if (item.origin === 'weixin' || item.delivery === 'weixin') {
      const binding = this.weixin.remote(sessionId);
      if (!binding?.enabled || binding.state !== 'active' || binding.workspace_id !== this.backupWorkspaceId
        || item.parent_session_id !== sessionId || !item.delivery_target || !sameWeixinIdentity(item.delivery_target, weixinIdentity(binding))) return false;
    }
    return item.execution_mode !== 'skill' && !item.id.startsWith('pa24-material-') &&
      !!this.config?.enabledWorkers.includes(item.role) && !['handwriting', 'minutes', 'digest'].includes(item.role) &&
      (item.role !== 'skill' || !!item.skill && this.config.extraBusinessSkills.includes(item.skill));
  }
  private remoteWorkView(item: WorkItemRow) {
    return { id: item.id, title: item.title, role: item.role, status: item.status, progress: item.progress,
      result: item.result, revision: item.revision, createdAt: item.created_at, updatedAt: item.updated_at };
  }
  private async remotePlanResult(row: TaskPlanRow): Promise<unknown> {
    if (!weixinPlanAllowed(row)) throw new Error('此计划不在微信业务范围内。');
    const recent = await this.repos!.taskPlans.recentRun(row.id);
    if (!recent) return { result: null, message: '此计划还没有运行结果。' };
    const meta = { runId: recent.id, status: recent.status, ranAt: recent.created_at, deliveryStatus: recent.delivery_status };
    if (recent.kind !== 'runs') return { ...meta, result: null, message: '旧计划缺少可核验的历史来源授权范围；结果请在电脑端查看，计划仍可常用管理。' };
    const run = await this.repos!.skillRuns.get(recent.id);
    const plan = run?.snapshot.plan;
    if (!run || !plan || plan.id !== row.id || run.mode === 'local' || !plan.configuration.skillId.startsWith('builtin:') ||
        plan.configuration.skillId !== row.task_config?.skillId) return { ...meta, result: null, message: '原运行不属于当前可披露的业务计划。' };
    try {
      if (this.skillPermissionHash(plan.authorization) !== run.snapshot.permissionHash) throw new Error('原业务身份或权限已改变。');
      await this.taskPlanAccess.verifyBusiness(plan.authorization);
      await this.taskPlanAccess.verifyReadScope(run.read_scope);
    } catch (error) {
      // The two refusals lead to different next steps: an identity or authorization that changed is handled on the
      // desktop and then re-read; evidence that a result never had is not brought back by handling anything.
      return { ...meta, result: null, message: error instanceof IncompleteReadScope ? error.message
        : '原结果涉及的来源或身份当前无法核验，请在电脑端处理授权后查看。' };
    }
    return { ...meta, result: run.result, message: run.result ? '业务结果已保存；投递状态单独列出，不代表已读。' : '本次还没有可披露的结果正文。' };
  }

  /** When a workspace list is supplied, even an empty one, the process-wide test
   * switch cannot opt in another ledger. Resolve the target before restart recovery. */
  private routingMode(workspaceId: string | null, storage?: PaDb['kind']) {
    const selected = this.env.PA24_ROUTER_WORKSPACES;
    if (selected === undefined) return this.env.PA24_ROUTER_ENTRY?.trim() === '1' ? 'isolated' : null;
    return storage === 'sqlite' && workspaceId && selected.split(',').some(id => id.trim() === workspaceId) ? 'pilot' : null;
  }

  private get routerEntry(): boolean { return !!this.routingMode(this.backupWorkspaceId, this.db?.kind); }
  private get routerPilot(): boolean { return this.routingMode(this.backupWorkspaceId, this.db?.kind) === 'pilot'; }
  private get weixinEntryId() { return this.routerPilot ? this.weixin.activeSession(this.backupWorkspaceId) : undefined; }
  private routingPolicy() {
    const version = this.skillPermissionHash();
    return this.routerPilot ? pilotPolicy(version) : version;
  }

  /** The isolated message entry for the ledger in use, or null where it is off. It follows the ledger: a
   * workspace switch brings another one. */
  private routingFor(): RoutingEntry | null {
    if (!this.routerEntry || !this.repos || !this.db) return null;
    if (this.routingInstance?.repos !== this.repos) {
      const db = this.db, repos = this.repos;
      this.routingInstance = { repos, entry: new RoutingEntry({
        db, repos, router: new WorkRouter({ db, repos, verify: trigger => this.routingVerdict(trigger), policyVersion: () => this.routingPolicy(),
          evaluationTimeoutMs: this.options.evaluationTimeoutMs ?? DEFAULT_EVALUATION_TIMEOUT_MS }),
        leadSessionId: () => this.accessSessionId!, weixinSessionId: () => this.weixinEntryId, policyVersion: () => this.routingPolicy(),
        submit: (row, requestId, note) => this.submitOwnerMessage(row, requestId, note), notify: (key, text, trigger) => this.notifyEntry(key, text, trigger),
      }) };
    }
    return this.routingInstance.entry;
  }

  /** Whether the entry still admits work from one event: the owner it came from is still the bound owner, it
   * arrived at the entry in use, and the policy it is judged under is the one now in force. */
  private async routingVerdict(trigger: TriggerEventRow): Promise<AdmissionVerdict> {
    const config = this.config, policyVersion = this.routingPolicy();
    const refused = (reason: string): AdmissionVerdict => ({ admitted: false, reason, policyVersion });
    if (!config || !this.repos) return refused('工作区尚未就绪');
    const sessionId = trigger.source === 'weixin' ? this.weixinEntryId : this.accessSessionId;
    if (!sessionId || trigger.session_id !== sessionId) return refused('发起入口已更换');
    if (this.routerPilot) {
      try {
        const { workspaceId } = await this.ontologyWorkspace();
        await checkEntry(this.entryContext(workspaceId), trigger);
        return { admitted: true, policyVersion };
      } catch { return refused('原入口、工作区或主人身份已变化'); }
    }
    const owner = trigger.source_identity.slice(trigger.source_identity.lastIndexOf('/') + 1);
    if (trigger.source === 'feishu') return owner === config.ownerOpenId ? { admitted: true, policyVersion } : refused('来源身份已不是当前绑定的主人');
    return refused('微信入口未启用逐项分派');
  }

  /** Hands an owner message to the Lead: the durable admission every inbound owner message gets. */
  private async submitOwnerMessage(row: InboxRow, requestId: string, note?: string): Promise<void> {
    const remote = row.source === 'weixin';
    if (this.routerPilot) {
      const trigger = await this.repos!.triggerEvents.byOrigin(remote ? 'weixin' : 'feishu', row.event_id);
      if (!trigger || !(await this.routingVerdict(trigger)).admitted) throw new Error('原入口或来源身份已变化，不再投递。');
    }
    let sessionId = this.accessSessionId!;
    if (remote) {
      const binding = await this.weixin.assertActive(row.payload.sessionId);
      if (!this.routerPilot || !sameWeixinIdentity(row.payload, weixinIdentity(binding))) throw new Error('原微信主人或绑定已变化。');
      await this.weixin.sessions.ensure(binding, { id: this.workspace!.id, path: this.workspace!.statePath }, false);
      sessionId = binding.session_id;
    }
    const content: ContentBlock[] = [{ type: 'text', text: remote ? row.payload.text
      : `${String(row.payload.text ?? '').trim()}\n\n[接入信息：当前时间 ${nowIso()}，用户时区 ${this.config!.timeZone}。]` }];
    // What a run said in handing the message back (#350): after the owner's words, as a block of its own.
    if (note) content.push({ type: 'text', text: note });
    await this.submitToSession(sessionId, requestId, content, this.config!.timeZone, row.event_id);
  }

  /** Tells the owner, where they sent the event from, something the event left for them. */
  private async notifyEntry(dedupKey: string, text: string, trigger: TriggerEventRow): Promise<void> {
    if (trigger.source === 'weixin') {
      const target = trigger.reply_target as WeixinIdentity | null;
      const row = await this.repos!.inbox.get(trigger.origin_event_id);
      if (!target || !row || !matchesWeixinInput(this.backupWorkspaceId, target, trigger, row))
        throw new Error('无法核验原微信消息与投递身份。');
      return this.weixin.enqueue(dedupKey, target, { inboxEventId: row.event_id }, text);
    }
    const target = String(trigger.reply_target ?? '');
    if (trigger.source === 'feishu' && target.startsWith('feishu:')) {
      await this.repos!.outbox.enqueue({ dedupKey, channel: 'feishu', target: target.slice('feishu:'.length), kind: 'text',
        content: { text }, association: { inboxEventId: trigger.origin_event_id } });
      return;
    }
    await this.notifyOwner(dedupKey, text);
  }

  /** Tells the rest of the host something as the plugin goes (`Pa24Events`), only while the isolated entry is on:
   * with it off nothing of this branch is in the path. The listeners are called one
   * by one, as the host tells its own: what a listener returns is not waited for, and one that fails — at once, or
   * in what it returned — is said in the log, and keeps neither the other listeners from hearing nor the owner's
   * work from going on. */
  private tell<K extends keyof Pa24Events>(event: K, ...args: Parameters<Pa24Events[K]>): void {
    if (!this.routerEntry) return;
    const said = (error: unknown): void => console.warn(`[pa24] 宿主总线的监听方出错（${event}）：${this.sanitizeDiagnostic(String((error as Error)?.message ?? error))}`);
    // The listeners are handed over with the arguments; what each is called with is kept apart from that list.
    let listeners: ((...args: unknown[]) => unknown)[];
    try { listeners = this.ctx.events.dispatch('emit', [event, ...args]); }
    catch (error) { said(error); return; }
    for (const listen of listeners) {
      try {
        // Whatever a listener hands back is taken as the host takes its own: maybe a promise, and when that fails
        // it is said here, not left with no one to catch it.
        void Promise.resolve(listen(...args)).catch(said);
      } catch (error) { said(error); }
    }
  }

  /** The run admission for the ledger in use, or null before one is bound. It follows the ledger, as the entry does. */
  private admissionFor(): RunAdmission | null {
    if (!this.repos || !this.db) return null;
    if (this.admissionInstance?.repos !== this.repos) {
      const db = this.db, repos = this.repos;
      this.admissionInstance = { repos, admission: new RunAdmission({
        db, repos, maxWorkers: () => this.config?.maxWorkers ?? 2, workspacePath: () => this.workspace!.statePath,
        launch: intent => this.launchAccepted(intent),
        read: intent => this.readLaunch(intent),
        canResumeDirect: async item => {
          if (!this.config?.enabledWorkers.includes(item.role) || !this.roles.get(item.role)?.available
            || item.execution_scope?.workspacePath !== this.workspace?.statePath || !await repos.workItems.ownsExecution(item)) return false;
          await this.checkWorkOrigin(item, item.execution_scope!.workspaceId);
          await this.selectedWorkSkill(item);
          return directChild(this.ctx, item.parent_session_id, item.child_session_id!);
        },
        backfilled: (intent, _nativeMessageId, message) => this.launchBackfilled(intent, message),
        checked: intent => this.launchChecked(intent),
        unverified: (intent, gaps, reason) => this.launchUnverified(intent, gaps, reason),
        startAgainDelayMs: () => this.options.startAgainDelayMs ?? DEFAULT_START_AGAIN_DELAY_MS,
        step: event => this.tell('pa24/start', event),
      }) };
    }
    return this.admissionInstance.admission;
  }

  /** The host start of a run the entry accepted, called once its submit is claimed on record. What fails
   * before the host is asked did not start; what the host was asked and did not confirm is not known. */
  private async launchAccepted(intent: LaunchIntent): Promise<LaunchOutcome> {
    try {
      const item = await this.repos!.workItems.get(intent.workItemId);
      if (!item) return { outcome: 'rejected', reason: '交办不存在，不能启动。' };
      this.trackWorkItem(item);
      // A Skill run is started by the Skill run module, which settles the run and the item itself.
      if (intent.executor === 'skill') {
        const run = await this.repos!.skillRuns.get(intent.runId);
        if (!run || run.work_item_id !== item.id) return { outcome: 'rejected', reason: '交办没有待启动的 Skill 运行。' };
        return this.skillRuns.startAdmitted(run);
      }
      const nativeMessageId = await this.startWorker(item);
      if (typeof nativeMessageId !== 'string') return { outcome: 'unknown', reason: '宿主没有返回首条输入的消息标识。' };
      return { outcome: 'accepted', nativeMessageId };
    } catch (error) {
      return { outcome: (error as { outcome?: string }).outcome === 'unknown' ? 'unknown' : 'rejected', reason: (error as Error).message };
    }
  }

  /** What the host's own store kept of the session a start was to make (#351): the session by its id, with the
   * parent and workspace the run was created for, and the inputs in it that carry the run's own marker. */
  private async readLaunch(intent: LaunchIntent): Promise<LaunchRead> {
    const session = await readHostSession(this.ctx, intent.childSessionId);
    if (!session) return { session: { found: false, matchesRun: false, executionInputs: [] }, messages: {} };
    const run = intent.executor === 'skill' ? await this.repos!.skillRuns.get(intent.runId) : null;
    const workerScope = { input: 'start' as const, parentSessionId: intent.parentSessionId };
    const owns = (message: RunInput): boolean => intent.executor === 'worker'
      ? isWorkExecutionInput(message, intent.id, workerScope)
      : !!run && this.skillRuns.ownsRunInput(run, message);
    const messages: Record<string, unknown> = {};
    for (const event of session.ownEvents()) {
      const inputs: RunInput[] = event.type === 'user/message' ? [event.data] : event.type === 'agent/inbox/spliced' ? event.data.inserted ?? [] : [];
      for (const message of inputs) if (typeof message?.id === 'string' && owns(message)) messages[message.id] = message;
    }
    const parent = session.header.parentSession, parentId = typeof parent === 'string' ? parent : parent?.id;
    return { session: { found: true, executionInputs: Object.keys(messages),
      matchesRun: session.id === intent.childSessionId && parentId === intent.parentSessionId && session.header.cwd === intent.workspacePath }, messages };
  }

  /** Starts the work of a Worker's run again because the host will not carry a message to the session of its first
   *  start (#346; the owner's ruling of 2026-12-10): the record its creator kept of that session is gone. Only
   *  where that session shows nothing of the run begun in it, and only what the admission says may be repeated. A
   *  session that began something may have done it, and is left to be checked. */
  private async startAgainUntouched(item: WorkItemRow): Promise<'again' | 'later' | false> {
    if (!item.execution_id || !item.parent_session_id) return false;
    const kept = await readHostSession(this.ctx, item.child_session_id!);
    const executionId = item.execution_id, parentId = item.parent_session_id;
    const own = (message: { source?: { kind?: string; senderSessionId?: string }; content?: ContentBlock[] }) =>
      isWorkExecutionInput(message, executionId, { input: 'start', parentSessionId: parentId });
    if (!kept || !sessionUntouched(kept.ownEvents(), own)) return false;
    const again = await this.startAgain(item, executionId, '宿主没有留下发起会话对运行会话的记录，原会话无法接续。');
    return again === 'waiting' ? 'later' : again;
  }

  /** Asks the host to go on with a Worker's run a restart found cut short (#346): the session that asked for the
   * run sends its child one control message, naming the input of the item's execution — which the host already
   * holds — and carrying no instruction, the way a run waiting for budget is woken. That input is not sent again,
   * and the wake itself starts no run. Only a run nothing is unknown about and nothing holds back is asked: any
   * other is left as the lifecycle finds it — save where the host will not carry the wake, and the session of the
   * first start shows nothing of the run begun in it: that work is started again. True when the run was gone on
   * with; 'again' when the work was started again as another run; 'later' when that is not decided yet. */
  private async reviveWorker(item: WorkItemRow, evidence: WorkCompletion): Promise<boolean | 'again' | 'later'> {
    const repos = this.repos, config = this.config;
    if (!repos || !config || item.execution_mode !== 'worker' || !item.child_session_id || !item.parent_session_id || !item.execution_id) return false;
    const childId = item.child_session_id, parentId = item.parent_session_id, executionId = item.execution_id;
    try {
      const run = await repos.workerRuns.current(item.id);
      if (!run || run.status !== 'running' || !config.enabledWorkers.includes(item.role)) return false;
      // The budget dispatcher owns an outstanding permit, including the lost-receipt window.
      if (this.dbRef.kind === 'sqlite' && (await repos.modelBudget.releases(run.id)).some(row => row.status === 'ready')) return 'later';
      const control = await repos.runControls.get(run.id);
      // A run held back — stopped, out of time, or waiting for budget — goes on by its own way, not this one.
      if (control && (!canFinishDispatchedStep(control.state) || control.state.blocks.some(block => block.kind === 'budget'))) return false;
      // A call or a write whose result is not on record is checked first: going on could repeat it.
      await repos.workItems.assertKnownEffects(item.id, true);
      // The host kept no session of the run: nothing of it can have run, and there is nothing to go on with. The
      // work is started again, where nothing else of it is on record.
      if (neverRan(evidence)) {
        const again = await this.startAgain(item, executionId, '宿主里没有留下这次运行的原会话。');
        return again === 'waiting' ? 'later' : again;
      }
      // The input the run's completion is verified by: the one of the item's execution, on record as taken. Where
      // the ledger has no receipt of it and the host's session holds exactly the one, that is the receipt, put on
      // record on the original run as a claim's own check puts it (#351): the direct path keeps none of a start
      // it made, and nothing is read from two inputs or from none.
      const takenInput = async () => (await repos.workerRuns.inputs(run.id)).find(input => input.execution_id === executionId && input.native_message_id);
      let taken = await takenInput();
      if (!taken && evidence.kind === 'pending' && evidence.input) {
        await repos.workerRuns.inputReceipt(executionId, 'received', evidence.input);
        taken = await takenInput();
      }
      if (!taken?.native_message_id) return false;
      const nativeId = taken.native_message_id;
      if (!this.woken.has(run.id)) {
        const parent = await this.ctx.sessionController.resolveAgent(parentId);
        if ('error' in parent) return false;
        // The host carries a message to a child only along the record its creator kept of it. Without that record —
        // lost with the process before it was written — the original session cannot be gone on with: the work is
        // started again, where nothing of the run began in it.
        if (!await directChild(this.ctx, parentId, childId)) return this.startAgainUntouched(item);
        this.woken.add(run.id); this.workerRuns.goneOnWith(run.id);
        try {
          await this.executions.detached(() => this.ctx.subagents.sendMessage(parent.agent, childId,
            [{ type: 'text', text: recoverInputMarker(nativeId) }], { signal: this.lifetime.signal }));
        } catch (error) { this.woken.delete(run.id); throw error; }
      }
      return true;
    } catch (error) {
      console.warn(`[pa24] 原运行未能接续，按未接续处理（${item.id}）：${(error as Error).message}`);
      return false;
    }
  }

  /** The ledger now holds the host's acceptance of a first input it had not recorded (#351). What follows the
   * receipt in the ledger is written with it: the Skill run's own input journal, and the item that waited for
   * this answer, which goes back to the run it still belongs to. */
  private async launchBackfilled(intent: LaunchIntent, message: unknown): Promise<void> {
    const repos = this.repos!;
    if (intent.executor === 'skill') await this.skillRuns.launchProven(intent.runId, message as RunInput);
    const item = await repos.workItems.get(intent.workItemId);
    if (!item || !isCurrentLaunch(item, intent) || !isWaitingForLaunch(item)) return;
    if (intent.executor === 'skill' && (await repos.skillRuns.get(intent.runId))?.status !== 'running') return;
    const updated = await repos.workItems.update(item.id, { status: 'running', progress: '启动回执已补记；沿原运行核对采用与结果。' });
    if (updated) this.trackWorkItem(updated);
  }

  /** A Worker's first input is on record as taken (#351): its completion is looked at again — as a restart
   * looks at a run whose session is gone, or as a turn's end does at one still live. */
  private async launchChecked(intent: LaunchIntent): Promise<void> {
    const item = await this.repos!.workItems.get(intent.workItemId);
    if (!item || item.status !== 'running' || intent.executor !== 'worker' || !isCurrentLaunch(item, intent)) return;
    await this.workLifecycle.reverify(item.id, !!this.ctx.sessions.get?.(intent.childSessionId));
  }

  /** Starts a Worker's work again where the session of its first start can never go on with (#346; the owner's
   *  ruling of 2026-12-10): the host kept none, or none it will carry a message to. Only what nothing of can be
   *  repeated is started again — the admission says which; what is not is decided as it was. 'again' when it
   *  was: the work then waits for its start as work accepted and not yet started does. 'waiting' when the start
   *  was claimed too recently to be one the host is not still making: it is looked at again later. */
  private async startAgain(item: WorkItemRow, launchId: string, reason: string): Promise<'again' | 'waiting' | false> {
    const again = await this.admissionFor()?.startAgain(item.id, launchId, reason);
    if (again !== 'waiting' && again) {
      this.workItemByChild.delete(item.child_session_id ?? item.id);
      this.trackWorkItem(again);
      // Where the dispatcher starts work itself, the work is back among the queued: it is started as any queued
      // work is, now.
      if (again.status === 'queued') await this.workLifecycle.pump();
      return 'again';
    }
    return again === 'waiting' ? 'waiting' : false;
  }

  /** Whether the host took a first input cannot be told from what is on record (#351). The item says what is
   * missing; it is not resent, and nothing is sent on its behalf. It is started again in one case: the host kept
   * no session for the start, so nothing of it can have run (#346). An item that waits for some other reason
   * keeps what it says, and has what is missing said after it. */
  private async launchUnverified(intent: LaunchIntent, gaps: string[], reason: string | null): Promise<void> {
    const item = await this.repos!.workItems.get(intent.workItemId);
    if (!item || !['running', 'needs_reconciliation'].includes(item.status) || !isCurrentLaunch(item, intent)) return;
    const waiting = launchWaitingWords[item.execution_mode === 'skill' ? 'skill' : 'worker'];
    const missing = gaps.map(gap => LAUNCH_GAPS[gap] ?? gap).join('；'), lack = reason ? `${reason}（${missing}）` : missing;
    if (item.status === 'needs_reconciliation' && !isWaitingForLaunch(item)) {
      // Told once, whatever had the item wait first, or though it has said nothing yet: the evidence is shown for
      // this reason too.
      const note = `启动核对所缺：${lack}。`;
      if (item.progress?.includes(note)) return;
      const noted = await this.repos!.workItems.update(item.id, { progress: `${item.progress ?? ''}${note}` });
      if (noted) this.trackWorkItem(noted);
      return;
    }
    // The host kept no session for this start: nothing of it can have run. The work is started again, as another
    // run in another session — unless the start was claimed a moment ago, when the host may still be making it
    // and the item only says so until the next look.
    if (intent.executor === 'worker' && gaps.length === 1 && gaps[0] === 'host.session') {
      const again = await this.startAgain(item, intent.id, '宿主里没有留下这次运行的原会话。');
      if (again === 'again') return;
      if (again === 'waiting') {
        const confirming = `${waiting}：${lack}。正在确认原会话确已不在；稍后仍找不到，就重新启动一次，不重发。`;
        if (item.status === 'needs_reconciliation' && item.progress === confirming) return;
        const updated = await this.repos!.workItems.update(item.id, { status: 'needs_reconciliation', waiting_launch_id: intent.id, progress: confirming });
        if (updated) this.trackWorkItem(updated);
        return;
      }
    }
    const progress = `${waiting}：${lack}。没有重新启动，也没有重发；请核对原会话后决定。`;
    if (item.status === 'needs_reconciliation' && item.progress === progress) return;
    const updated = await this.repos!.workItems.update(item.id, { status: 'needs_reconciliation', waiting_launch_id: intent.id, progress });
    if (updated) this.trackWorkItem(updated);
  }

  /** What follows an acceptance through the entry's tools: the work starts now if capacity allows. A start
   * that could not be attempted here is left to the dispatcher's poll; what the host answered is on record. */
  private async acceptedWork(workItemId: string): Promise<void> {
    try { await this.admissionFor()?.start(workItemId); }
    catch (error) { console.warn(`[pa24] 交办启动待核对：${(error as Error).message}`); }
  }

  /** The managed business Skill a routing decision names (#350): only what the workspace's policy allows the
   * Lead to hand work to, then checked and pinned as the Skill run module does for any run. */
  private async prepareSkillDispatch(name: string, parameters: unknown, sessionId: string): Promise<SkillDispatch> {
    // Said in the order the Lead can act on: whether there is such a Skill, then whether the owner allows it.
    await businessSkillByName(this.repos!, name);
    if (!this.config?.enabledWorkers.includes('skill')) throw new Error('业务 Skill（skill）未在配置中启用（enabledWorkers）。');
    if (!this.config.extraBusinessSkills.includes(name)) throw new Error(`业务 Skill「${name}」未在 extraBusinessSkills 放行：请主人在工作区配置放行后再分派。`);
    return this.skillRuns.prepareDispatch({ name, parameters }, sessionId);
  }

  /** The tools the isolated message entry adds to a role's list: none while the entry is off. */
  routerEntryTools(role: string | null, agent?: DshAgent): string[] {
    if (role === 'weixin-access') return this.routerPilot ? ['pa24_route'] : [];
    if (role !== 'feishu-access') return [];
    const pending = this.preparingWorkspace;
    const enabled = pending && agent?.id === pending.accessSessionId && agent.session.header.cwd === pending.workspace.statePath
      ? pending.routing : this.routerEntry;
    return enabled ? ['pa24_route'] : [];
  }

  /** The Lead's instructions for the isolated entry, closed by what may be dispatched to as the configuration
   * stands at this request; empty where the entry is off, and an empty section is dropped at render. */
  routerEntrySection(): string {
    if (!this.routerEntry || !this.config) return '';
    const listed = dispatchableExecutors({ enabledWorkers: this.config.enabledWorkers, allowedSkills: this.config.extraBusinessSkills,
      roles: this.roles.list(), skills: this.businessSkills ?? [] });
    return (this.routerPilot ? PILOT_ROUTER_ENTRY_TEXT : ROUTER_ENTRY_SECTION.text) + listed;
  }

  /** The managed business Skills the catalog holds, as the last read saw them: read when the workspace is bound
   * and after every Skill change. Which of them the Lead may dispatch to is read from the configuration at
   * each request, so a change of configuration needs no read. */
  private businessSkills: DispatchableSkill[] | null = null;

  private async readBusinessSkills(): Promise<void> {
    const repos = this.repos;
    if (!repos) { this.businessSkills = null; return; }
    const skills: DispatchableSkill[] = [];
    for (const entry of await repos.skills.list()) {
      const active = entry.status === 'enabled' ? entry.active_version : null;
      if (!active) continue;
      // A version that does not read, or whose contract is not one, is no Skill to dispatch to; the run module
      // says why when such a Skill is named.
      const definition = (await repos.skills.version(active).catch(() => null))?.definition;
      let contract: ReturnType<typeof skillContract> = null;
      try { contract = definition ? skillContract(definition) : null; } catch { /* unreadable: not offered */ }
      if (!definition || !contract || contract.mode !== 'business' || definition.metadata?.track === 'template') continue;
      skills.push({ name: entry.name, displayName: entry.display_name, description: definition.description ?? '',
        parameters: Object.entries(contract.parameters).map(([field, declared]) => `${field}（${declared.type}${declared.required ? '，必填' : ''}）`) });
    }
    if (this.repos === repos) this.businessSkills = skills;
  }

  private async processInbox(row: InboxRow): Promise<void> {
    return this.executions.run(async () => {
      if (!this.config || !this.repos) return;
      if (row.source === 'weixin') { await this.processWeixinInbox(row); return; }
      const event = row.payload as InboundEvent;
      // A crash may leave an older receipt queued across an identity or pilot
      // change. Recheck it before processing, including non-routed cards and photos.
      if (row.source === 'feishu' && this.db?.kind === 'sqlite') {
        const pilot = this.routerPilot || row.payload.pilotProfile !== undefined;
        const expectedApp = this.secretEnv()[this.config.appIdEnv] ?? '';
        const error = await this.feishuRejection(event, this.config, this.repos, { expectedApp, pilot, receipt: row });
        if (error) {
          await this.repos.inbox.rejectIdentityRecheck(row.event_id, error);
          return;
        }
      }
      if (row.kind === 'card') {
        await this.handwriting.processReviewCard(row.event_id, event);
        const receipt = await this.repos.inbox.get(row.event_id);
        if (receipt?.status === 'delivered' && knownTenant(event.tenantKey) && event.appId && event.appId === this.secretValue('feishuAppId') && event.senderOpenId === this.config!.ownerOpenId) {
          await this.recordConnectionEvidence('feishu.review-callback', '真实版本审核回调已通过主人、应用、企业与版本校验并保存裁决。', { eventId: row.event_id, requestId: receipt.request_id });
        }
        return;
      }
      const isInboundImage = this.handwriting.isNoteImage(event);
      // Replies pin to their original target before any fresh handling: a photo
      // answering a note ack appends a page to that note instead of opening a
      // new one (P28: never auto-merge different discussions).
      if (event.parentMessageId && isInboundImage) {
        const route = await this.repos.messageRoutes.lookup(event.parentMessageId);
        if (route?.note_id) {
          await this.handwriting.collectNotePage(row.event_id, event, route.note_id);
          return;
        }
      }
      if (isInboundImage) {
        await this.handwriting.collectNotePage(row.event_id, event, null);
        return;
      }
      const input = String(event.text ?? '').trim();
      if (!input) {
        await this.repos.inbox.mark(row.event_id, { status: 'rejected', error: '空消息' });
        return;
      }
      if (input === '/24pa' || input === '/帮助') {
        const ready = this.readiness();
        const pg = ready.items.find(i => i.id === 'postgres');
        const reply = await this.ownerNotification(
          `status:${event.eventId}`,
          [
            '24私助已收到你的消息。',
            `绑定：${this.config.ownerOpenId ? '已按配置绑定主人' : '尚未在配置中绑定主人'}`,
            `业务账本（${this.db?.kind === 'sqlite' ? 'SQLite' : 'PostgreSQL'}）：${pg?.state === 'ok' ? '正常' : pg?.message ?? '未知'}`,
            '直接告诉我需要办理什么；也可以说“查看正在处理的事”。配置与记忆维护请到 dsh 的24私助会话。',
          ].join('\n'),
        );
        if (reply) await this.repos.outbox.enqueue({ ...reply, association: { inboxEventId: row.event_id } });
        await this.repos.inbox.mark(row.event_id, { status: 'delivered', requestId: `status:${event.eventId}` });
        return;
      }
      // A reply to one of our messages is pinned to its original target
      // (work item / note / object); it never falls back to a fresh delegation.
      if (event.parentMessageId) {
        const route = await this.repos.messageRoutes.lookup(event.parentMessageId);
        // With the isolated entry on, a reply that names work the entry routed goes to that work as a
        // supplement (#350): no new evaluation, and the Lead is not asked. What names nothing routed goes on as before.
        if (this.routingFor() && await this.gate(this.accessSessionId!, () => this.attachReply(this.feishuOwnerMessage(row, event, input), event.parentMessageId!))) return;
        if (!route) {
          await this.notifyOwner(
            `route-unknown:${event.eventId}`,
            '这条引用没有可恢复的事项记录；请直接说明需要办理什么，或告诉我事项名称。',
          );
          await this.repos.inbox.mark(row.event_id, { status: 'rejected', error: '引用目标未知' });
          return;
        }
        if (route.work_item_id) {
          await this.followUpWorkItem(route.work_item_id, input, row.event_id);
          return;
        }
        if (route.note_id) {
          const note = await this.repos.notes.getNote(route.note_id);
          const pages = note ? await this.repos.notes.pagesOf(note.id) : [];
          const saved = pages.filter(p => p.status === 'saved').length;
          await this.establishSessions();
          const requestId = `feishu:${event.eventId}`;
          const content: ContentBlock[] = [
            {
              type: 'text',
              text: `${input}\n\n[关联手写笔记：${note?.id ?? route.note_id}（已收 ${saved} 页原稿）。需要识别整理时用 pa24_delegate 委派 handwriting 并传 noteId=${note?.id ?? route.note_id}；当前时间 ${nowIso()}，用户时区 ${this.config.timeZone}。]`,
            },
          ];
          await this.gate(this.accessSessionId!, () =>
            this.submitToSession(this.accessSessionId!, requestId, content, this.config!.timeZone, row.event_id),
          );
          return;
        }
        // reply/status routes point at the access session conversation itself
      }
      // Regular delegation: durable admission into the fixed access session.
      await this.establishSessions();
      const routing = this.routingFor();
      if (routing) {
        // The isolated entry: one event, evaluated in its turn; the message waits here while another
        // evaluation of the conversation is in progress.
        await this.gate(this.accessSessionId!, () => routing.receive(this.feishuOwnerMessage(row, event, input)));
        return;
      }
      const requestId = `feishu:${event.eventId}`;
      const content: ContentBlock[] = [
        {
          type: 'text',
          text: `${input}\n\n[接入信息：当前时间 ${nowIso()}，用户时区 ${this.config.timeZone}。]`,
        },
      ];
      await this.gate(this.accessSessionId!, () =>
        this.submitToSession(this.accessSessionId!, requestId, content, this.config!.timeZone, row.event_id),
      );
    });
  }

  private feishuOwnerMessage(row: InboxRow, event: InboundEvent, text: string): OwnerMessage {
    const config = this.config!, owner = config.ownerOpenId || event.senderOpenId;
    const app = event.appId || this.secretEnv()[config.appIdEnv] || '';
    return { row, text, source: { kind: 'feishu', app, tenant: event.tenantKey ?? '', owner, originEventId: event.eventId },
      replyTarget: `feishu:${owner}`, originMessageId: event.messageId };
  }

  /** A native quote with insufficient evidence can never become a fresh delegation. */
  private async attachReply(message: OwnerMessage, parent: string | null, remote?: WeixinIdentity): Promise<boolean> {
    const routing = this.routingFor();
    if (!routing) return false;
    const { row, text: input } = message;
    const located = remote ? await routing.attach.locateWeixin(parent, input, remote) : await routing.attach.locate(parent!);
    const reject = async () => {
      if (remote) await this.rejectWeixinReference(row, remote);
      else await this.repos!.inbox.mark(row.event_id, { status: 'rejected', error: '原引用、身份或授权无法核验，没有接续。' });
      return true;
    };
    if (located.kind === 'invalid') return reject();
    if (located.kind === 'none' || !located.candidates.length) return remote && parent ? reject() : false;
    const candidates = located.candidates;
    const chosen = located.kind === 'answer' ? pickItem(candidates, input) : candidates.length === 1 ? candidates[0] : null;
    const { trigger, duplicate } = await routing.registerMessage(message);
    if (duplicate) return true;
    if (this.routerPilot) {
      const context = this.entryContext(trigger.workspace_id);
      if (!(await this.routingVerdict(trigger)).admitted) return reject();
      const sameEntry = (other: TriggerEventRow) => other.source === trigger.source && other.session_id === trigger.session_id
        && other.binding_generation === trigger.binding_generation && other.source_identity === trigger.source_identity;
      try {
        if (located.kind === 'answer') for (const prior of [located.supplement, ...located.earlier]) {
          if (!sameEntry(prior)) return reject();
          await checkEntry(context, prior);
        }
        // Dropping a missing or revoked member would renumber later choices.
        for (const candidate of candidates) {
          const prior = await assertRoutedEntry(context, candidate.item, candidate === chosen ? 'continue' : 'identify');
          if (!sameEntry(prior.trigger)) return reject();
        }
      } catch { return reject(); }
    }
    // A message the work it was given to handed back is the entry's to evaluate again: never that work's again,
    // and not a question to the owner either — which piece of work it belongs to has been settled.
    if ((await routing.handback.ofTrigger(trigger.id)).length) {
      // Where the message stands is settled: with the Lead, waiting for its turn, or waiting for the entry to
      // take it up again.
      const withLead = await this.repos!.routingEvals.activeForTrigger(trigger.id);
      await this.repos!.inbox.mark(row.event_id, withLead
        ? { status: 'admitted', requestId: leadRequestId(row.event_id, withLead, trigger.source), targetSession: trigger.session_id }
        : { status: 'delivered', requestId: `handback:${row.event_id}`, error: '已由承办的交办交回，不再并回原交办。' });
      return true;
    }
    // Handed to some piece of work already: the same message processed again has nothing more to hand over,
    // and is not a question to the owner again.
    if (await routing.attach.settled(trigger)) {
      await this.repos!.inbox.mark(row.event_id, { status: 'delivered', requestId: `attach:${row.event_id}` });
      return true;
    }
    if (located.kind === 'answer') {
      if (chosen) {
        await this.supplement(chosen, { supplement: located.supplement, answers: [...located.earlier, trigger], reason: 'owner_answer', inboxEventId: row.event_id });
        return true;
      }
    } else if (candidates.length === 1) {
      await this.supplement(candidates[0]!, { supplement: trigger, answers: [], reason: located.reason, inboxEventId: row.event_id });
      return true;
    }
    // Not settled: the owner is asked. The same message again is the same question.
    const question = await routing.attach.offer(trigger, candidates, { again: located.kind === 'answer' });
    await this.notifyEntry(question.key, question.text, trigger);
    await this.repos!.inbox.mark(row.event_id, { status: 'delivered', requestId: question.key });
    return true;
  }

  /** The reply goes to one piece of work as its executor's input (#350). What cannot take it is refused
   * before anything is decided; what can takes it through the admission every input to a Worker session gets.
   * The owner's words are handed over as they wrote them, with how the reply came to name this item. */
  private async supplement(candidate: AttachCandidate, input: { supplement: TriggerEventRow; answers: TriggerEventRow[]; reason: AttachReason; inboxEventId: string }): Promise<void> {
    const repos = this.repos!, attach = this.routingFor()!.attach, item = candidate.item, messages = [input.supplement, ...input.answers];
    const refuse = async (key: string, text: string, reason: string): Promise<void> => {
      await this.notifyEntry(key, text, input.supplement);
      await repos.inbox.mark(input.inboxEventId, { status: 'rejected', error: reason });
    };
    // Handed over before — the same message processed again, or another answer to the same question.
    if (await attach.settled(input.supplement)) {
      await repos.inbox.mark(input.inboxEventId, { status: 'delivered', requestId: `attach:${input.supplement.origin_event_id}` });
      return;
    }
    if (item.status === 'stopped') {
      return refuse(`route-stopped:${input.inboxEventId}`, `「${item.title}」已按你的要求停止，不再接收补充；如仍需要，请重新交办。`, '事项已停止，不因引用复活');
    }
    if (item.mandate_state !== 'active') {
      return refuse(`route-revoked:${input.inboxEventId}`, `「${item.title}」的授权已失效，没有接续：请重新交办。`, '授权已失效，不接续');
    }
    // Skill work is continued from its run's own page (see changeWork): never as a Worker.
    if (item.execution_mode === 'skill') {
      return refuse(`route-skill:${input.inboxEventId}`, `「${item.title}」由业务 Skill 执行：补充或接续请在电脑端的运行详情里办理。`, 'Skill 交办的补充与接续在运行详情办理');
    }
    if (item.status === 'accepted' || item.status === 'queued') {
      return refuse(`route-queued:${input.inboxEventId}`, `「${item.title}」还在排队、尚未开始，这次补充没有交给它；它开始后请再发一次。`, '事项尚在排队，未接收补充');
    }
    // Finished work is continued on its mandate: the mandate is re-verified first, and work whose mandate no
    // longer holds is not revived.
    const finished = !UNSETTLED_WORK_STATUSES.some(status => status === item.status);
    const refused = finished ? await this.continuationRefused(item) : null;
    if (refused) return refuse(`route-rejected:${input.inboxEventId}`, `「${item.title}」没有接续：${refused}；请重新交办。`, refused);

    const choosing = input.answers.map(message => message.text ?? '').join('\n');
    const named = input.answers.length ? `主人回复澄清消息，选定事项「${item.title}」` : `引用原事项「${item.title}」`;
    const text = `[本人补充] ${input.supplement.text ?? ''}${input.answers.length ? `\n[主人在选择时写道] ${choosing}` : ''}\n\n[路由依据：${named}]`;
    const decision = await attach.attach({ trigger: input.supplement, candidate, reason: input.reason, policyVersion: this.routingPolicy(),
      note: input.reason === 'owner_answer' ? named : { owner_number: '本人原话指定唯一交办编号', quoted_result: '引用原事项的结果', quoted_receipt: '引用接纳回执，回执只列了这一项', quoted_message: '引用原消息，原消息只建了这一项' }[input.reason],
      answeredBy: input.answers });
    let outcome = 'accepted';
    try {
      await this.inboxLifecycle.admit(item.child_session_id ?? item.id, input.inboxEventId, `followup:${input.inboxEventId}`, async () => {
        const { source, session_id, reply_target } = input.supplement;
        const ownerInput: WorkOwnerInput = { kind: source, sourceId: input.supplement.origin_event_id,
          ...(source === 'weixin' ? { remoteIdentity: reply_target as WeixinIdentity } : {}),
          authority: this.planConversationAuthority(source === 'weixin' ? session_id : undefined),
          messages: [{ id: input.supplement.origin_event_id, text: input.supplement.text ?? '' }] };
        try { return (await this.workLifecycle.resume(item.id, text, !finished, ownerInput)).acceptedMessageId; }
        catch (error) { outcome = (error as { outcome?: string }).outcome ?? 'rejected'; throw error; }
      });
    } catch (error) {
      if ((error as { outcome?: string }).outcome !== 'rejected') throw error;
      let message = (error as Error).message;
      try { await this.notifyEntry(`route-rejected:${input.inboxEventId}`, `${finished ? `「${item.title}」没有接续` : `「${item.title}」未接纳这次补充`}：${message}`, input.supplement); }
      catch (notificationError) { message += `；拒绝提示未能入队：${(notificationError as Error).message}`; }
      try { await repos.inbox.mark(input.inboxEventId, { status: 'rejected', error: message }); }
      catch (recordError) {
        throw Object.assign(new Error(`${message}；拒绝状态写入失败：${(recordError as Error).message}`), { outcome: 'rejected' });
      }
      return;
    }
    // Not known to have been taken: the admission says so on the inbox row; whether it reached the work is not claimed.
    if (outcome === 'accepted') await attach.reached({ decisionId: decision.id, candidate, messages });
  }

  /** Why finished work may not be continued on its mandate (spec 2.26: re-verify before work is revived). The
   * mandate itself never changes; what can have changed since is whether the owner still lets this role work,
   * and what a session of the role now carries. Null when it may be continued. */
  private async continuationRefused(item: WorkItemRow): Promise<string | null> {
    const mandate = (await this.repos!.workMandates.forWork(item.id))?.snapshot;
    if (!mandate) return '这项交办没有授权记录';
    const execution = mandate.execution;
    if (execution.kind !== 'role' || execution.role !== item.role) return '原授权记录与这项交办的执行方不符';
    if (!this.config?.enabledWorkers.includes(item.role)) return `执行角色 ${item.role} 已停用（enabledWorkers）`;
    const roleDef = this.roles.get(item.role);
    if (!roleDef) return `执行角色 ${item.role} 已注销`;
    if (!roleDef.available) return `执行角色「${roleDef.name}」的业务能力尚未交付`;
    const grant = roleGrant(roleDef), name = (capability: typeof grant.capabilities[number]) => `${capability.kind}:${capability.name}:${capability.effect}`;
    const planRead = mandate.access === 'item' && mandate.capabilities.some(row => row.name === 'accepted_item_evidence');
    if (!sameNames(execution.tools, planRead ? evidenceTools : grant.tools) || execution.tools.some(tool => !grant.tools.includes(tool))) return '这个职责可用的工具已变化';
    // What the item was granted is the role's actions as they stood, narrowed to the item (#350). It must still be
    // the role's to grant: an action of the role that is gone takes the item's with it. An action the role gained
    // since is not the item's, and changes nothing the item has.
    const current = new Set(grant.capabilities.map(name));
    // An item may hold a verified read where the old role-wide declaration conservatively said write.
    // Keep both spellings for the membership check. Execution still checks the item's actual grant.
    if (mandate.access === 'item') for (const capability of grant.capabilities) {
      if (itemReadAllowed(capability.name, false)) current.add(name({ ...capability, effect: 'read' }));
    }
    if (mandate.capabilities.some(capability => !current.has(name(capability)))) return '这个职责获准的业务动作已变化';
    if (planRead) {
      try { await this.readAcceptedEvidence(item); }
      catch { return '原授权、入口、来源或采纳项依据已变化，不能读取'; }
    }
    return null;
  }

  /** What still holds for work the entry did not accept (#352), read from the ledger: the sources its old writes
   * went to are as they were registered, results still go to the identity they went to, and a Skill it runs
   * under is still allowed. */
  private async legacyEvidence(item: WorkItemRow): Promise<LegacyEvidence> {
    return legacyContinuationEvidence(item, {
      writes: await this.repos!.operations.forWork(item.id),
      sourceBound: async target => {
        const source = effectiveSources(this.config!).entries.find(row => row.id === target.sourceId);
        const registration = source ? await this.repos!.sources.get(source.id) : null;
        return !!source && source.enabled && sourceScopeFingerprint(source) === target.scopeHash && !!registration && !registration.removed
          && registration.revision === target.registrationRevision && registration.identity_key === target.identityKey && source.resourceId === target.resource.id;
      },
      deliveryBound: async work => {
        if (work.delivery === 'weixin') {
          const binding = this.weixin.remote(work.parent_session_id), target = work.delivery_target as WeixinIdentity | null;
          const active = this.backupWorkspaceId && await this.repos!.weixin.active(this.backupWorkspaceId);
          return !!binding && !!active && !!active.enabled && !!target && sameWeixinIdentity(target, weixinIdentity(active))
            && sameWeixinIdentity(target, weixinIdentity(binding));
        }
        return !!this.config?.ownerOpenId && /^(feishu|owner)/.test(work.delivery);
      },
      skillUsable: async work => (this.config?.extraBusinessSkills ?? []).includes(String(work.skill)),
    });
  }

  /** A run of work the entry accepted ended on its own with supplements it never read (#352). The owner's words
   * reached nobody and were answered by nobody, and nothing handed them back: they go back to the entry, as a
   * handback the run itself did not make, saying so — and saying whether the work finished or ran out of time.
   * What the owner stopped stays where it is: stopped work is released only when it was stopped by time, and
   * `timed_out` is taken as such only for work that is stopped. */
  private async releaseUnread(item: WorkItemRow, end: WorkEnd): Promise<void> {
    const routing = this.routingFor();
    if (!routing || !item.decision_id || !((end === 'timed_out' && item.status === 'stopped') || ['completed', 'failed'].includes(item.status))) return;
    for (const input of await this.repos!.workerRuns.unreadSupplements(item.id)) {
      const eventId = input.scope.ownerInput?.messages[0]?.id ?? '';
      const trigger = eventId ? await this.repos!.triggerEvents.byOrigin(item.origin === 'weixin' ? 'weixin' : 'feishu', eventId) : null;
      if (!trigger) continue;
      const { repeated } = await routing.handback.record({ trigger, workItem: item, code: 'ended_unread', policyVersion: this.routingPolicy(),
        reason: `「${item.title}」已${end === 'timed_out' ? '超时结束' : item.status === 'completed' ? '办完' : '结束（未完成）'}，这条补充没有被读到，也没有答复过。` });
      if (repeated) continue;
      // The run is over: the message is not its session's to consume any more. The entry takes it up now, or from the waiting list when it can.
      await this.repos!.inbox.mark(trigger.origin_event_id, { status: 'delivered', requestId: `handback:${trigger.origin_event_id}` });
      await routing.returned(trigger);
    }
  }

  /** Pin a follow-up to its original work item: resume the same native child. */
  private async followUpWorkItem(workItemId: string, input: string, inboxEventId: string): Promise<void> {
    const item = await this.repos!.workItems.get(workItemId);
    if (!item) {
      await this.notifyOwner(`route-missing:${inboxEventId}`, '引用的事项已不存在；请直接说明需要办理什么。');
      await this.repos!.inbox.mark(inboxEventId, { status: 'rejected', error: '引用事项不存在' });
      return;
    }
    if (!item.child_session_id) {
      await this.notifyOwner(`route-notstarted:${inboxEventId}`, `「${item.title}」尚无原生 Worker 会话，无法续办；请重新委派。`);
      await this.repos!.inbox.mark(inboxEventId, { status: 'rejected', error: '事项未启动' });
      return;
    }
    if (item.status === 'stopped') {
      // User-stopped items stay stopped (P07); a reply must not resurrect them.
      await this.notifyOwner(`route-stopped:${inboxEventId}`, `「${item.title}」已按你的要求停止；如需继续请明确说明“继续 ${item.title}”。`);
      await this.repos!.inbox.mark(inboxEventId, { status: 'rejected', error: '事项已停止，不因引用复活' });
      return;
    }
    // Work the entry did not accept keeps the rule it always had. With the entry on it goes on only on evidence
    // that still holds (#352): what is missing is said to the owner, nothing is made up for it, and no run starts.
    if (!item.decision_id && (UNSETTLED_WORK_STATUSES as readonly string[]).includes(item.status) && this.routingFor()) {
      const evidence = await this.legacyEvidence(item);
      if (!evidence.complete) {
        const gaps = evidence.gaps.map(gap => gap.detail).join('；');
        await this.notifyOwner(`route-legacy:${inboxEventId}`,
          `「${item.title}」是不经分派接纳的旧交办。续办前核对的证据不全，没有接续；它的历史仍可查。缺口：${gaps}。如仍需要，请直接说明要办的事，由入口重新分派。`);
        await this.repos!.inbox.mark(inboxEventId, { status: 'rejected', error: `旧交办证据不全，未接续：${gaps}` });
        return;
      }
    }
    try {
      await this.inboxLifecycle.admit(item.child_session_id, inboxEventId, `followup:${inboxEventId}`, async () => {
        const resumed = await this.workLifecycle.resume(item.id, `[本人补充] ${input}\n\n[路由依据：引用原事项「${item.title}」]`, true,
          { kind: 'feishu', sourceId: inboxEventId, authority: this.planConversationAuthority(), messages: [{ id: inboxEventId, text: input }] });
        return resumed.acceptedMessageId;
      });
    } catch (error) {
      if ((error as { outcome?: string }).outcome !== 'rejected') throw error;
      let message = (error as Error).message;
      try { await this.notifyOwner(`route-rejected:${inboxEventId}`, `「${item.title}」未接纳这次补充：${message}`); }
      catch (notificationError) { message += `；拒绝提示未能入队：${(notificationError as Error).message}`; }
      try { await this.repos!.inbox.mark(inboxEventId, { status: 'rejected', error: message }); }
      catch (recordError) {
        throw Object.assign(new Error(`${message}；拒绝状态写入失败：${(recordError as Error).message}`), { outcome: 'rejected' });
      }
    }
  }

  private async submitToSession(sessionId: string, requestId: string, content: ContentBlock[], timeZone: string, inboxId: string): Promise<void> {
    const resolved = await this.ctx.sessionController.resolveAgent(sessionId);
    if ('error' in resolved) throw resolved.error;
    this.lifetime.signal.throwIfAborted();
    await this.inboxLifecycle.admit(sessionId, inboxId, requestId, async () => {
      const result = await this.executions.detached(() => this.ctx.sessionController.prompt(
        { requestId, sessionId, mode: 'queue', content, clientTimeZone: timeZone }, this.lifetime.signal,
      ));
      if ('error' in result || !result.accepted) throw Object.assign('error' in result ? result.error : new Error('宿主未接纳输入。'), { outcome: 'rejected' });
    });
    try { if (!await this.ctx.sessions.flush(resolved.agent.session)) throw new Error('宿主未确认持久化。'); }
    catch (error) {
      if ((await this.repos!.inbox.get(inboxId))?.status === 'admitted') {
        await this.repos!.inbox.mark(inboxId, { status: 'admitted', error: `宿主已接纳，持久化待核对：${(error as Error).message}` });
      }
    }
  }

  // ---- session events: committed results become deliveries -----------------

  onSessionEvent(session: DshSession, event: { type: string; data: Record<string, any> }): void {
    if (!this.closed && (event.type === 'tool/result'
      || (event.type === 'tool/call' && String(event.data.name).startsWith('mcp__qwennote__')))) {
      const binding = this.workspaceBinding;
      void this.executions.afterTransition(async () => {
        if (binding !== this.workspaceBinding || !this.repos || !this.config || session.header.cwd !== this.workspace?.statePath || session.header.parentSession || session.header.origin === 'subagent' || session.header.agentPreset !== 'pa24' || session.id === this.accessSessionId || this.weixin.remote(session.id)) return;
        if (this.dbRef.kind === 'postgres') {
          if (event.type !== 'tool/result') return;
          const callId = event.data.message?.toolCallId;
          const call = session.ownEvents().find(e => e.type === 'tool/call' && e.data.callId === callId && String(e.data.name).startsWith('mcp__qwennote__'));
          if (!call || !this.config.extraLocalTools.some(name => name === call.data.name || name === 'mcp__qwennote__*')) return;
          const readable = !event.data.message?.isError && !event.data.error && event.data.message?.content?.some((b: any) => b.type === 'text' && b.text?.trim());
          await this.repos.notes.recordReadEvidence({ sessionId: session.id, callId: String(callId), toolName: String(call.data.name), configuration: this.qwenAccess().configuration, readAt: new Date().toISOString(), state: readable ? 'succeeded' : 'failed' });
          return;
        }
        if (!this.extraToolResolution?.active.some(name => name.startsWith('mcp__qwennote__'))) return;
        const receipt = qwenReadObservation(session, event.data.callId ?? event.data.message?.toolCallId, this.qwenAccess());
        if (receipt) await this.repos.notes.recordReadEvidence(receipt);
      }).catch(error => { if (!this.closed) console.warn(`[pa24] 听记读取证据保存失败：${(error as Error).message}`); });
    }
    if (!this.closed && event.type === 'user/message' && (session.id === this.accessSessionId || session.id === this.weixinEntryId) && this.routingFor()) {
      const rpcId = event.data.source?.rpcId, binding = this.workspaceBinding;
      if (typeof rpcId === 'string') {
        void this.executions.afterTransition(async () => {
          if (binding !== this.workspaceBinding) return;
          const row = await this.repos?.inbox.leadInput(rpcId, session.id);
          if (row) await this.routingFor()?.delivered(row.event_id);
        }).catch(error => { if (!this.closed) console.warn(`[pa24] 评估送达时间待核对：${(error as Error).message}`); });
      }
    }
    if (this.closed || event.type !== 'turn/end') return;
    const binding = this.workspaceBinding;
    void this.executions.afterTransition(async () => {
      if (binding !== this.workspaceBinding) return;
      await this.gate(`turn:${session.id}`, () => this.onTurnEnd(session, event));
    }).catch(error => { if (!this.closed) console.warn(`[pa24] 回合结算待核对：${(error as Error).message}`); });
  }

  private async onTurnEnd(session: DshSession, event: { data: Record<string, any> }): Promise<void> {
    if (!this.repos || !this.config) return;
    this.usage.modelRequests += 1;
    await this.modelBudgets.observe(session).catch(error => console.warn(`[pa24] 模型用量等待持久事件补录：${(error as Error).message}`));
    if (await this.skillRuns.onSession(session)) return;
    const remote = this.weixin.remote(session.id);
    if (remote && !this.routerPilot) { await this.reconcileWeixinInputs(session.id); return; }
    if (session.id === this.accessSessionId || remote) {
      const durable = await this.ctx.sessions.flush(session).catch(() => false);
      if (remote && !durable) return;
    }
    const turn = event.data.turn;
    const consumed = consumedTurn(session, turn);
    const failure = event.data.reason?.error;
    const messages = session
      .ownEvents()
      .filter(e => e.type === 'assistant/message' && e.data.turn === turn && !e.data.interrupted);
    const content = messages.at(-1)?.data?.message?.content;
    const output = remote ? weixinFinalAnswer(event.data.reason, content) : textOf(content);

    if (session.id === this.accessSessionId || remote) {
      const reply = failure
        ? remote ? '本轮未完成，请在电脑端核对原交办。' : `本轮未完成：${failure.code === 'MISSING_CREDENTIAL' ? 'dsh 尚未配置模型，请先在模型设置中配置。' : failure.message ?? '模型执行失败'}`
        : output || '（本轮没有产生回复）';
      // The isolated entry ends the evaluations this turn consumed and hands the next waiting event to the
      // Lead. Where the turn accepted work, the owner gets its acceptance receipt instead of its output.
      const routing = this.routingFor();
      const requests = new Map<string, string>();
      if (routing) for (const id of consumed.requestIds) {
        const row = await this.repos.inbox.leadInput(id, session.id);
        if (row && (!remote || await this.repos.triggerEvents.byOrigin('weixin', row.event_id))) requests.set(row.event_id, id);
      }
      if (remote && !requests.size) { await this.reconcileWeixinInputs(session.id); return; }
      const failed = remote ? !output : !!failure || ['error', 'blocked', 'interrupted'].includes(event.data.reason?.kind);
      const answers = turnAnswers(session, turn, failed ? undefined : reply);
      const request = (id: string) => requests.get(id) ?? `feishu:${id}`;
      const answer = (id: string) => answers.get(request(id)) ?? reply;
      const unanswered = (id: string) => failed && !answers.has(request(id));
      const settle = async (replies: Record<string, string | null>) => {
        // An interrupted WeChat turn without a receipt remains available
        // for local review. Its partial output is never a completed answer.
        const settled = remote ? new Set([...requests].filter(([id]) => replies[id] !== null).map(([, id]) => id)) : consumed.requestIds;
        await this.inboxLifecycle.complete(session.id, settled, async inboxId => {
          // No entry, or nothing said to this message: the turn's own reply. Null: a late turn's output, which is not sent.
          const text = replies[inboxId] === undefined ? answer(inboxId) : replies[inboxId];
          if (text == null) return;
          if (remote) {
            const trigger = await this.repos!.triggerEvents.byOrigin('weixin', inboxId);
            if (!trigger || trigger.session_id !== session.id) throw new Error('原微信交办入口无法核验。');
            return this.notifyEntry(`reply:${inboxId}:${turn}`, text, trigger);
          }
          const row = await this.repos!.inbox.get(inboxId);
          await this.repos!.outbox.enqueue({
            dedupKey: `reply:${inboxId}:${turn}`, channel: 'feishu',
            target: row!.payload.senderOpenId, kind: 'text', content: { text }, association: { inboxEventId: inboxId }
          });
        }, id => !routing && unanswered(id) ? String(failure?.message ?? '模型执行失败') : undefined);
      };
      if (!routing) { await settle({}); return; }
      await this.gate(session.id, () => routing.turnEnd(turn, [...requests.keys()], reply, { session, failed: unanswered, settle, answer }));
      return;
    }

    const item = this.workItemByChild.get(session.id);
    if (!item) return;
    await this.workLifecycle.complete(item.id, async () => { await new WorkCompletionHistory(this.ctx).checkpoint(session); await this.workerRuns.observe(session); });
    // Each consumed follow-up retains its own receipt even when a newer input
    // has replaced this work item's current execution identity.
    await this.inboxLifecycle.complete(session.id, consumed.messageIds, async () => {});
  }

  // ---- delegation & worker control -----------------------------------------

  private async captureOwnerInput(agent: DshAgent): Promise<WorkOwnerInput | null> {
    const input = captureWorkOwnerInput(agent.session);
    if (!input) return null;
    if (this.weixin.remote(agent.id)) {
      const binding = await this.weixin.assertActive(agent.id), inboxInputs: Record<string, string> = {}; let sourceId = '';
      for (const message of input.messages) {
        const event = agent.session.ownEvents().find(row => row.type === 'user/message' && row.data.id === message.id);
        const row = typeof event?.data.source?.rpcId === 'string' ? await this.repos!.inbox.forRequest(event.data.source.rpcId, agent.id) : null;
        if (!row || row.source !== 'weixin' || row.status !== 'admitted' || row.binding_generation !== binding.generation ||
            !sameWeixinIdentity(row.payload, weixinIdentity(binding)) || !row.payload.nativeId || !row.payload.text) return null;
        message.text = row.payload.text; sourceId = row.event_id; inboxInputs[row.event_id] = message.id;
      }
      if (!await this.ctx.sessions.flush(agent.session)) throw new Error('微信主人输入尚未确认持久化。');
      return { ...input, kind: 'weixin', sourceId, inboxInputs, remoteIdentity: weixinIdentity(binding), authority: this.planConversationAuthority(agent.id) };
    }
    if (agent.id === this.accessSessionId) {
      for (const message of input.messages) {
        const event = agent.session.ownEvents().find(row => row.type === 'user/message' && row.data.id === message.id);
        const requestId = event?.data.source?.rpcId;
        const row = typeof requestId === 'string' ? await this.repos!.inbox.leadInput(requestId, agent.id) : null;
        if (!row || row.status === 'rejected' || row.payload.senderOpenId !== this.config!.ownerOpenId || !row.payload.text?.trim()) return null;
        message.text = row.payload.text.trim();
      }
    }
    if (!await this.ctx.sessions.flush(agent.session)) throw new Error('主人输入尚未持久化，请稍后重试。');
    return { ...input, authority: this.planConversationAuthority() };
  }

  /** What a delegation checks before any work item exists, in the order the compatibility tool always ran
   * these checks. The direct path and the isolated entry's routed path (#349) both start here. */
  private async prepareDelegation(args: DelegationArgs, agent: DshAgent, role: RuntimeRole, panelInput?: WorkOwnerInput): Promise<{
    config: PaConfig; workspace: PaRuntime['workspace']; roleDef: WorkerRoleDefinition; skillDefinition: ResolvedTaskSkill | null;
    title: string; instruction: string; ownerInput: WorkOwnerInput | null; note: NoteRow | null;
  }> {
    const config = this.config!;
    const workspace = this.workspace;
    const roleDef = this.roles.get(String(args.worker));
    if (!roleDef) {
      throw new Error(`未注册的 Worker 类型：${args.worker}。已注册：${this.roles.list().map(r => r.id).join(', ')}。`);
    }
    if (!roleDef.available) throw new Error(`「${roleDef.name}」已注册但业务能力尚未交付（${roleDef.brief}）`);
    if (!config.enabledWorkers.includes(String(args.worker))) throw new Error('此 Worker 未在配置中启用（enabledWorkers）。');
    let skillDefinition: ResolvedTaskSkill | null = null;
    if (String(args.worker) === 'skill') {
      // F44：通用 skill 执行 Worker 的双门——enabledWorkers 启用角色（上方既有
      // 校验）＋ per-skill 放行面；未放行在建事项前拒绝，不留半途事项。
      const skillName = String((args as { skill?: unknown }).skill ?? '');
      if (!skillName) throw new Error('委派任务 skill 需要携带 skill 名（worker=skill, skill=<name>）。');
      if (!config.extraBusinessSkills.includes(skillName)) throw new Error(`任务 skill ${skillName} 未在 extraBusinessSkills 放行面内；请先在工作区配置放行。`);
      skillDefinition = await this.skillCatalog.resolveForAgentRun(skillName, ['pa24_work', 'pa24_memory']);
    }
    if (args.parentWorkId) {
      const parent = await this.repos!.workItems.get(args.parentWorkId);
      if (!parent || (role === 'weixin-access' && !await this.remoteBusinessWork(parent, agent.id))) throw new Error('关联的原交办不存在。');
    }
    const title = text(args.title, 200);
    const instruction = text(args.instruction);
    const ownerInput = role === 'weixin-access' || ['calendar', 'reminders'].includes(args.worker)
      ? panelInput ? { ...panelInput, authority: this.planConversationAuthority() } : await this.captureOwnerInput(agent) : null;
    let note: NoteRow | null = null;
    if (String(args.worker) === 'handwriting') {
      if (await this.repos!.notes.isLocalMaterial(String(args.noteId ?? ''))) throw new Error('手写整理仅可读取已收集的图片原稿。');
      if (!args.noteId || !String(args.noteId).trim()) throw new Error('手写整理需要携带 noteId（先由飞书拍照收集原稿，编号形如 N-1）。');
      note = await this.repos!.notes.getNote(String(args.noteId).trim());
      if (!note) throw new Error(`笔记 ${args.noteId} 不存在；请先用飞书拍照发送手写页。`);
      if (note.work_item_id) {
        const existing = await this.repos!.workItems.get(note.work_item_id);
        if (existing && UNSETTLED_WORK_STATUSES.some(status => status === existing.status)) {
          throw new Error(`这页笔记已有进行中的事项（${note.work_item_id}）；请查看或继续原事项，不要重复委派。`);
        }
      }
      const saved = (await this.repos!.notes.pagesOf(note.id)).filter(p => p.status === 'saved');
      if (saved.length === 0) throw new Error(`笔记 ${note.id} 没有已保存的原稿页；请重新拍照收集。`);
      if (saved.length > RECOGNITION_PAGE_LIMIT) {
        throw new Error(`笔记 ${note.id} 有 ${saved.length} 页，超过单次识别预算（${RECOGNITION_PAGE_LIMIT} 页）；请把批次拆成多份笔记分别整理（已完成页与原稿都会保留）。`);
      }
      // Recognition needs a real vision route; the host default model cannot be
      // assumed to accept images (capability gap must fail loudly, P29).
      if (!config.workerModels.handwriting) throw new Error('手写识别需要单独配置视觉模型路由（AGENTS.md workerModels.handwriting：provider/model）；主助理模型与识别模型分开配置。');
      this.assertFeishuLive('手写整理');
    }
    if (role === 'weixin-access' && !ownerInput) throw new Error('缺少当前微信主人实际消费的原文，不能委派。');
    return { config, workspace, roleDef, skillDefinition, title, instruction, ownerInput, note };
  }

  /** What follows a work item's creation for a delegation: the two roles that keep a plan source, and the
   * note a handwriting item was asked about. */
  private async afterDelegation(item: WorkItemRow, worker: string, noteId: string | null, session: DshSession, tx?: PaQueryer): Promise<void> {
    if (worker === 'digest') await this.digest.admit(item, session, false, tx);
    if (worker === 'calendar') await this.digest.admit(item, session, true, tx);
    if (noteId) await this.repos!.notes.updateNote(noteId, { work_item_id: item.id }, tx);
  }

  async delegate(args: DelegationArgs, agent: DshAgent, panelInput?: WorkOwnerInput): Promise<unknown> {
    return this.executions.run(async () => {
      await this.assertCall(agent);
      const role = this.roleFor(agent);
      if (!['feishu-access', 'weixin-access', 'local-robot'].includes(role ?? '')) throw new Error('只有24私助会话可以委派 Worker。');
      if (role === 'weixin-access' && ['handwriting', 'digest', 'minutes'].includes(args.worker)) throw new Error('微信首版仅支持文字业务交办，媒体和资料审核请到原入口办理。');
      // The isolated message entry (#349): in a turn that consumed a routed owner message the delegation is
      // the acceptance of one of that message's items, through the same interface pa24_route uses.
      const routed = !panelInput && role === 'feishu-access' && this.routingFor() ? await this.routingTools.routedTurn(agent) : null;
      if (this.routerPilot && ((role === 'feishu-access' && (routed || args.worker !== 'handwriting' || !args.noteId))
        || (role === 'weixin-access' && args.worker !== 'reminders'))) {
        return { status: 'needs-routing', businessExecuted: false, reason: '本工作区的本人私聊只通过 pa24_route 按项交办，不能以整项角色权限代办。' };
      }
      if (routed) return this.routingTools.delegateCompat(args, agent, role, routed);
      const prepared = await this.prepareDelegation(args, agent, role, panelInput);
      const { config, workspace, roleDef, skillDefinition, title, instruction, ownerInput, note } = prepared;
      const origin = role === 'weixin-access' ? 'weixin' as const : agent.id === this.accessSessionId ? 'feishu' as const : 'local' as const;
      // Only the dedicated F54 plan conversation uses the compatibility
      // tool in a WeChat pilot. One owner input can open at most one.
      const planInput = origin === 'weixin' && this.routerPilot && args.worker === 'reminders';
      if (planInput && !ownerInput?.sourceId) throw new Error('缺少微信计划交办的原消息编号。');
      const id = planInput ? weixinPlanWorkId(agent.id, ownerInput!.sourceId) : `pa24-work-${args.worker}-${randomUUID()}`;
      const fresh = await this.workLifecycle.admit(async () => {
        if (planInput) {
          const turn = await this.routingTools.routedTurn(agent);
          const event = turn?.events.length === 1 && turn.events[0];
          const active = event && await this.repos!.routingEvals.activeForTrigger(event.trigger.id);
          if (!event || !event.live || !active || active.lead_session_id !== agent.id
            || event.trigger.origin_event_id !== ownerInput?.sourceId || event.inbox.payload.replyTo
            || await this.repos!.workItems.get(id)) throw new Error('这条微信消息未能核对或已有交办。请先查看原计划或交办进度。');
        }
        if (this.workspace !== workspace) throw new Error('工作区已切换，请在当前工作区重新交办。');
        if (note) {
          const current = await this.repos!.notes.getNote(note.id);
          if (!current) throw new Error('笔记已不存在。');
          const existing = current.work_item_id ? await this.repos!.workItems.get(current.work_item_id) : null;
          if (existing && UNSETTLED_WORK_STATUSES.some(status => status === existing.status)) throw new Error(`这页笔记已有进行中的事项（${existing.id}）；请继续原事项。`);
        }
        const item = await this.repos!.workItems.insert({
          id,
          title,
          role: args.worker,
          // Raw delegation text only; context is composed when the child starts.
          instruction,
          owner_input: ownerInput,
          completion_criteria: args.completionCriteria ? text(args.completionCriteria, 4000) : WORKER_PROMPTS[args.worker as keyof typeof WORKER_PROMPTS]?.doneCriteria ?? roleDef.brief,
          acceptance_required: args.acceptanceRequired === true, parent_work_item_id: args.parentWorkId ?? null,
          skill: args.worker === 'skill' ? args.skill! : null,
          skill_definition: skillDefinition,
          origin,
          parent_session_id: agent.id,
          child_session_id: id,
          delivery: origin === 'weixin' ? 'weixin' : origin === 'feishu' ? `feishu:${config.ownerOpenId}` : `local:${agent.id}`,
          delivery_target: origin === 'weixin' ? weixinIdentity(await this.weixin.assertActive(agent.id)) : null,
          status: 'accepted',
        });
        try {
          await this.afterDelegation(item, String(args.worker), note?.id ?? null, agent.session);
          return (await this.repos!.workItems.update(id, { status: 'queued', progress: '排队等待 Worker' }))!;
        } catch (error) {
          await this.repos!.workItems.update(item.id, { status: 'failed', progress: `事项准入未完成：${(error as Error).message}` });
          throw error;
        }
      });
      return { workId: id, worker: args.worker, status: fresh?.status, message: '事项已接纳；接纳不代表完成。' };
    });
  }

  /** `pa24_route` (#349): decides the items of the owner message the calling turn consumed, one by one, and
   * puts the owner's withdrawal of an authorization on record (#352). */
  async route(args: { items?: RouteItemInput[]; decisions?: RouteDecisionInput[]; revokes?: RouteRevokeInput[] }, agent: DshAgent): Promise<unknown> {
    return this.executions.run(async () => {
      await this.assertCall(agent);
      if (!this.routingFor()) throw new Error('本宿主未启用隔离消息入口，pa24_route 不可用；交办请用 pa24_delegate。');
      const role = this.roleFor(agent);
      if (role !== 'feishu-access' && !(role === 'weixin-access' && this.routerPilot)) throw new Error('pa24_route 只在隔离消息入口的会话里可用。');
      if (role === 'weixin-access' && !await this.ctx.sessions.flush(agent.session)) throw new Error('微信主人输入尚未确认持久化。');
      const turn = await this.routingTools.routedTurn(agent);
      if (!turn) throw new Error('这一回合没有取用经隔离入口送来的主人消息，pa24_route 无从分派。');
      if (this.routerPilot) for (const { trigger } of turn.events) {
        if (!(await this.routingVerdict(trigger)).admitted) throw new Error('当前入口或本人身份无法核验，已拒绝分派。');
      }
      return this.routingTools.route(args, turn);
    });
  }

  async pump(): Promise<void> {
    return this.executions.run(async () => {
      return this.workLifecycle.pump();
    });
  }

  private async selectedWorkSkill(item: WorkItemRow): Promise<{ name: string; content: string } | null> {
    if (item.role !== 'skill') return null;
    if (!item.skill || !this.config?.extraBusinessSkills.includes(item.skill)) throw new Error('事项选定的任务 skill 缺失或已撤销放行；请核对后重新委派。');
    if (!this.config.enabledWorkers.includes('skill')) throw new Error('任务 skill Worker 已撤销启用。');
    const definition = item.skill_definition;
    if (!definition || definition.name !== item.skill || definition.track !== 'agent' || !definition.content?.trim()) throw new Error('事项缺少已校验的任务 skill 定义，请重新委派。');
    assertToolDeclaration(definition.metadata, ['pa24_work', 'pa24_memory', ...(item.execution_mode === 'skill' ? ['pa24_run'] : [])], item.skill);
    return definition;
  }

  /** Starts a Worker's native child session and answers with the message id of its first input, when the host gave one. */
  private async startWorker(item: WorkItemRow, runPrompt?: ContentBlock[], delivery: 'parent' | 'caller' = 'parent'): Promise<string | void> {
    if (!this.repos || !this.config) throw new Error('工作区尚未就绪。');
    const selected = await this.selectedWorkSkill(item);
    const parent = await this.ctx.sessionController.resolveAgent(item.parent_session_id);
    if ('error' in parent) throw parent.error;
    const roleDef = this.roles.get(item.role);
    if (!roleDef) throw new Error(`Worker 类型未注册：${item.role}`);
    const modelRoute = this.config.workerModels[item.role];
    // B7: a route flagged simplePersona swaps in the reviewed simplified
    // copy when one exists; registered (dynamic) roles always use their
    // own persona as the fallback.
    // F42：persona 单一来源迁任务 skill 目录（worker-persona-<role>，simple
    // 变体随 simplePersona 路由）；registry 缺席时目录自带内置回落，
    // 动态注册角色仍用自己的 persona 兜底。
    const persona = (await this.skillCatalog.workerPersona(item.role, modelRoute?.simplePersona === true))
      ?? workerPersonaFor(item.role, modelRoute, roleDef.persona);
    // Handwriting children receive the saved originals inline; the dsh
    // attachment service persists them and the vision route carries them
    // to the model (P29: the request really contains the image).
    // startActivation itself does NOT admit image parts (only the
    // subagent prompt remote does), so admission happens here: inline
    // base64 blocks would otherwise persist unadmitted and break the
    // model request.
    // Legacy in-flight items (delegated before the structured template)
    // carry the old composite instruction with its own time/brief lines;
    // they render one redundant pair of those lines until drained.
    const instruction = selected ? `${item.instruction}\n\n任务 skill ${selected.name}：\n${selected.content}` : item.instruction;
    const doneCriteria = item.completion_criteria ?? WORKER_PROMPTS[item.role]?.doneCriteria;
    // Work the isolated entry accepted starts from the owner's own words (#350); the direct path starts from
    // the delegation text.
    const basis = item.decision_id && !runPrompt ? await dispatchBasis(this.repos!, item) : null;
    let prompt: ContentBlock[] = [{
      type: 'text',
      text: basis
        ? dispatchedWorkerStartPrompt({ title: item.title, ownerMessages: basis.ownerMessages, quote: basis.quote, instruction, nowIso: nowIso(),
          timeZone: this.config.timeZone, brief: roleDef.brief, doneCriteria, routeNote: basis.routeNote })
        : workerStartPrompt({ title: item.title, instruction, nowIso: nowIso(), timeZone: this.config.timeZone, brief: roleDef.brief, doneCriteria }),
    }];
    const note = await this.repos.notes.noteByWorkItem(item.id);
    if (item.role === 'handwriting' && note) {
      const savedPages = (await this.repos.notes.pagesOf(note.id)).filter(p => p.status === 'saved');
      const { readFile } = await import('node:fs/promises');
      const imageBlocks: ContentBlock[] = [];
      for (const page of savedPages) {
        const bytes = await readFile(page.storage_path);
        imageBlocks.push({ type: 'image', mediaType: page.media_type, data: bytes.toString('base64') });
      }
      if (imageBlocks.length > 0) {
        const attachments = this.ctx.get('attachments');
        if (!attachments || typeof attachments.admitPromptContent !== 'function') {
          throw new Error('手写识别需要宿主附件服务（attachments）；当前 Host 未提供。');
        }
        const head = prompt[0] as { text: string };
        prompt = [
          ...imageBlocks,
          { type: 'text', text: `${head.text}\n以上是笔记 ${note.id} 的原稿图片（按页序）。完成后调用 pa24_work action=note_submit 提交结构化结果。` },
        ];
        prompt = (await attachments.admitPromptContent(prompt)) as ContentBlock[];
      }
    }
    if (runPrompt) prompt = runPrompt;
    if (!runPrompt) prompt.push({ type: 'text', text: WORKER_RUN_GUIDANCE });
    // A dispatched item's words are already at the head of its prompt.
    if (!basis && ['calendar', 'reminders'].includes(item.role)) prompt.push({ type: 'text', text: workOwnerInputPrompt(item.execution_scope?.ownerInput) });
    prompt.push(workExecutionContent(item));
    if (item.active_worker_run_id) await this.repos.workerRuns.freeze(item.active_worker_run_id, { persona, prompt, modelRoute: modelRoute ?? null,
      tools: await this.workerTools(item), completionCriteria: item.completion_criteria ?? null });
    const startSpec: ContinuableStartSpec = {
      provider: 'spawn',
      label: `${roleDef.name} · ${item.title}`,
      childId: item.child_session_id ?? item.id,
      signal: this.lifetime.signal,
      delivery,
      parent: parent.agent,
      prompt,
      maxDepth: 1,
      ...(modelRoute ? { agentOptions: { provider: modelRoute.provider, model: modelRoute.model } } : {}),
    };
    this.workerParents.add(item.parent_session_id);
    const activation: any = await this.executions.detached(() => this.ctx.subagents.startActivation(startSpec))
      .catch(error => { throw Object.assign(error, { outcome: error.outcome ?? 'unknown' }); });
    void activation?.result?.catch(() => { });
    // dsh 0.2.3 derives no fallback title for a child whose first task is an
    // agent message, so the worker session is named as its catalog label. The
    // session controller refuses subagent-owned sessions; the title service
    // takes the live session itself.
    const child = (this.ctx.get('agents') as AgentRegistry | null)?.get?.(startSpec.childId);
    const titles = this.ctx.get('sessionTitle') as SessionTitleService | undefined;
    if (child && titles) { try { titles.rename(child.session, startSpec.label); } catch { } }
    return activation?.messageId;
  }

  /** Explicit desktop action. The browser selects a work item, never a platform target or a receipt.
   * Use the original acceptance even after a stop or withdrawal. No business action is authorized here. */
  async recheckWork(input: Record<string, unknown>) {
    return this.executions.run(async () => {
      this.assertWorkspaceBinding(typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null);
      if (typeof input.workId !== 'string' || !input.workId || !Number.isSafeInteger(input.expectedRevision)) throw new Error('缺少交办编号或修订。');
      const id = input.workId;
      return this.gate(`work-control:${id}`, async () => {
        const repos = this.repos!, item = await repos.workItems.get(id);
        if (!item || item.revision !== input.expectedRevision) throw new Error('原交办已变化或不存在，请刷新后核对。');
        const decision = item.decision_id && await repos.routingDecisions.get(item.decision_id);
        const mandate = item.mandate_id && await repos.workMandates.get(item.mandate_id);
        if (item.decision_id && (!decision || decision.kind !== 'accept' || decision.work_item_id !== id || !mandate || decision.mandate_id !== mandate.id
          || mandate.work_item_id !== id || mandate.decision_id !== decision.id || mandate.snapshot?.workItemId !== id
          || mandate.snapshot.decisionId !== decision.id)) throw new Error('原交办缺少可信的接纳决定或授权记录，请核对账本。');
        return { checks: await this.operationReceipts.recheck(id, true), workspaceBinding: this.workspaceBinding };
      });
    });
  }

  /** A job number is not an entry credential. A desktop history view can
   * show status, but only the verified original conversation can act by chat. */
  private async originalPlanEntry(item: WorkItemRow, agent: DshAgent) {
    if (agent.id !== this.accessSessionId || agent.id !== item.parent_session_id) return false;
    try {
      await assertRoutedEntry(this.entryContext((await this.ontologyWorkspace()).workspaceId), item, 'identify');
      return true;
    } catch { return false; }
  }

  async changeWork(input: Record<string, unknown>, requester?: DshAgent): Promise<unknown> {
    return this.executions.run(async () => {
      if (requester) await this.assertCall(requester);
      this.assertWorkspaceBinding(typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null);
      const requestId = String(input.requestId ?? ''), id = String(input.workId ?? '');
      if (!/^[a-zA-Z0-9-]{16,100}$/.test(requestId) || !Number.isSafeInteger(input.expectedRevision)) throw new Error('缺少有效操作标识或交办修订。');
      if (!['supplement','continue','stop','accept','return','new-goal','review'].includes(String(input.op))) throw new Error('未知交办操作。');
      if (input.confirm !== true) throw new Error('请确认针对原交办执行此项操作。');
      return this.gate(`work-control:${id}`, async () => {
        const controls = this.repos!.workControls, item = await this.repos!.workItems.get(id);
        if (!item) throw new Error('原交办不存在。');
        if (requester && this.weixin.remote(requester.id) && (!await this.remoteBusinessWork(item, requester.id) || input.op === 'review')) throw new Error('此交办或核对操作仅可在电脑端办理。');
        if (item.id.startsWith('pa24-material-') && !['review', 'new-goal'].includes(String(input.op))) throw new Error('资料直接操作请在原资料详情核对回执并明确重试；不能启动或接续模型 Worker。');
        const planRead = await isPlanReadWork(this.repos!, item), calendarRead = await hasCalendarReturn(this.repos!, item);
        if (planRead && requester && !await this.originalPlanEntry(item, requester)) throw new Error('原交办不存在。');
        // Replayed controls also contain the entire pre-revocation work/run.
        const response = (result: unknown, repeated = false) => {
          const saved = result as { work?: WorkItemRow; workId?: string };
          const value = !planRead && !calendarRead ? result as object : input.op === 'new-goal'
            ? { workId: saved.workId } : { work: calendarRead ? calendarReadMetadata(saved.work ?? item) : planReadMetadata(saved.work ?? item) };
          return { ...value, ...(repeated ? { repeated: true } : {}), workspaceBinding: this.workspaceBinding };
        };
        const { workspaceBinding: _binding, ...stable } = input;
        const hash = createHash('sha256').update(JSON.stringify(stable)).digest('hex');
        const claimed = await controls.prepare(requestId, hash, id, Number(input.expectedRevision), stable);
        if (!claimed.fresh) {
          if (claimed.row.record.phase === 'completed') return response(claimed.row.record.result, true);
          throw new Error(claimed.row.record.error ?? '原操作已经接纳或结果待核对，请查看原交办，不重复发送。');
        }
        try {
          let result: unknown;
          if (input.op === 'review') {
            result = await this.repos!.workerRuns.review(claimed.row, input);
            return response(result);
          }
          if (input.op === 'accept' || input.op === 'return') {
            result = await controls.acceptance(claimed.row, Number(input.expectedRevision), input.op, text(input.instruction, 4000));
            return response(result);
          } else if (input.op === 'new-goal') {
            const parent = requester ? { agent: requester } : await this.ctx.sessionController.resolveAgent(await this.openLocalSession());
            if ('error' in parent) throw parent.error;
            result = await this.delegate({ worker: String(input.worker ?? item.role), title: text(input.title, 200), instruction: text(input.instruction, 20000),
              parentWorkId: item.id, completionCriteria: input.completionCriteria ? String(input.completionCriteria) : undefined, acceptanceRequired: input.acceptanceRequired === true }, parent.agent,
              requester ? undefined : { kind: 'panel', sourceId: requestId, messages: [{ id: requestId, text: text(input.instruction, 20000) }] });
          } else {
            if (item.execution_mode === 'skill') throw new Error('Skill 交办请通过原运行详情核对后接续或停止。');
            if (input.op === 'stop') {
              if (item.status !== 'stopped') await this.workLifecycle.stop(id);
              await this.inboxLifecycle.cancelTarget(item.child_session_id ?? item.id, '本人要求停止交办。');
            } else {
              if (planRead) await this.readAcceptedEvidence(item);
              const instruction = text(input.instruction, 20000);
              const ownerInput = requester ? await this.captureOwnerInput(requester)
                : { kind: 'panel' as const, sourceId: requestId, authority: this.planConversationAuthority(), messages: [{ id: requestId, text: instruction }] };
              await this.workLifecycle.resume(id, instruction, input.op === 'supplement', ownerInput);
            }
            result = { work: await this.repos!.workItems.get(id), run: await this.repos!.workerRuns.current(id) };
          }
          await controls.settle(claimed.row, 'completed', result);
          return response(result);
        } catch (error) {
          await controls.settle(claimed.row, (error as { outcome?: string }).outcome === 'rejected' ? 'failed' : 'unknown', undefined, (error as Error).message).catch(() => {});
          throw error;
        }
      });
    });
  }

  private async visibleMaterialWork(item: WorkItemRow, local: boolean) {
    if (this.dbRef.kind !== 'sqlite' || !item.id.startsWith('pa24-material-')) return true;
    try {
      const { noteId } = JSON.parse(item.instruction);
      if (typeof noteId !== 'string' || !noteId || !await this.repos!.notes.getNote(noteId)) return false;
      if (!local && await this.repos!.notes.isLocalMaterial(noteId)) return false;
      await this.checkMaterialAccess(noteId);
      return true;
    } catch { return false; }
  }

  async control(args: { action: string; workId?: string; instruction?: string; requestId?: string; expectedRevision?: number; [key: string]: unknown }, agent: DshAgent): Promise<unknown> {
    return this.executions.run(async () => {
      await this.assertCall(agent);
      const role = this.roleFor(agent);
      if (!['feishu-access', 'weixin-access', 'local-robot'].includes(role ?? '')) throw new Error('事项调度由24私助会话负责。');
      const remote = role === 'weixin-access';
      const repos = this.repos!;
      if (args.action === 'list') {
        const items = await repos.workItems.list(undefined, 50);
        const visible = [];
        for (const item of items) {
          if (remote) {
            if (await this.remoteBusinessWork(item, agent.id)) visible.push(this.remoteWorkView(item));
          } else if (await hasCalendarReturn(repos, item)) {
            if (role === 'local-robot') visible.push(calendarReadMetadata(item));
          } else if (await isPlanReadWork(repos, item)) {
            if (role === 'local-robot' || await this.originalPlanEntry(item, agent)) visible.push(planReadMetadata(item));
          } else if (await this.visibleMaterialWork(item, role === 'local-robot')) {
            const { instruction, result_ref, ...view } = item;
            visible.push(view);
          }
        }
        return { items: visible };
      }
      const id = String(args.workId ?? '');
      const item = await repos.workItems.get(id);
      if (!item) throw new Error('事项不存在。');
      if (remote && !await this.remoteBusinessWork(item, agent.id)) throw new Error('事项不存在。');
      if (!await this.visibleMaterialWork(item, role === 'local-robot')) throw new Error('事项不存在。');
      const planRead = await isPlanReadWork(repos, item);
      if (planRead && !(role === 'local-robot' && args.action === 'inspect') && !await this.originalPlanEntry(item, agent))
        throw new Error('事项不存在。');
      if (remote) {
        const owner = await this.captureOwnerInput(agent);
        const ids = owner?.messages.length === 1 ? weixinWorkIds(owner.messages[0]!.text) : [];
        if (ids.length !== 1 || ids[0] !== id) throw new Error('请在本次微信消息里明确写出一个交办编号。');
        if (args.action === 'stop' && !/^(?:请)?(?:停止|停下|终止)(?:交办|事项)?\s*[:：]?\s*pa24-work-[a-zA-Z0-9_-]+[。!！]?$/u.test(owner!.messages[0]!.text.trim()))
          throw new Error('如需停止，请明确说“停止 交办编号”。');
        if (this.routerPilot && item.decision_id && !['inspect', 'stop'].includes(args.action))
          throw new Error('请引用原交办的微信结果，按本次原话继续办理。');
      }
      if (args.action === 'inspect') {
        if (remote) return this.remoteWorkView(item);
        return this.runHistory.work({ workId: id, workspaceBinding: this.workspaceBinding });
      }
      if (['supplement', 'accept', 'return', 'new-goal'].includes(args.action)) {
        const result = await this.changeWork({ ...args, op: args.action, confirm: true, requestId: args.requestId ?? randomUUID(), expectedRevision: args.expectedRevision ?? item.revision, workspaceBinding: this.workspaceBinding }, agent);
        if (!remote) return result;
        const workId = args.action === 'new-goal' ? (result as { workId: string }).workId : id;
        return { work: this.remoteWorkView((await repos.workItems.get(workId))!) };
      }
      if (item.id.startsWith('pa24-material-')) throw new Error('资料直接操作请回原资料核对回执后明确重试，不能作为模型 Worker 接续或停止。');
      if (item.execution_mode === 'skill') {
        const run = await repos.skillRuns.latestForWork(id);
        if (!run) throw new Error('此 Skill 交办缺少运行记录，请先核对。');
        if (args.action === 'stop') return this.skillRuns.stop({ runId: run.id, workspaceBinding: this.workspaceBinding });
        if (args.action === 'continue') throw new Error('请在 Skill 运行详情核对原结果，再选择原快照或当前配置预览接续；不能以普通 Worker 重开此交办。');
      }
      if (args.action === 'stop') {
        if (item.status !== 'stopped') await this.workLifecycle.stop(id);
        await this.inboxLifecycle.cancelTarget(item.child_session_id ?? item.id, '本人要求停止事项，补充输入不再续办。');
        return { workId: id, status: 'stopped' };
      }
      if (args.action === 'continue') {
        if (planRead) await this.readAcceptedEvidence(item);
        await this.workLifecycle.resume(id, text(args.instruction ?? '请继续处理本事项。', 2000), false, await this.captureOwnerInput(agent));
        return { workId: id, status: 'running' };
      }
      throw new Error('未知事项操作。');
    });
  }

  private async finishingBudgetStep(runId?: string | null): Promise<boolean> {
    const control = runId ? await this.repos?.runControls.get(runId) : null;
    return !!control && control.state.blocks.some(block => block.kind === 'budget') && canFinishDispatchedStep(control.state);
  }

  async runControl(args: Record<string, unknown>, agent: DshAgent): Promise<unknown> {
    return this.executions.run(async () => {
      const run = await this.repos?.skillRuns.bySession(agent.id);
      if (!run && args.action === 'progress') return this.workerRuns.progress(agent, args);
      if (!run && args.action === 'wait') return this.workerRuns.wait(agent, args.reason, args.kind);
      // A run handing a message back is not a business action of the item: it is the run's own, whoever may do what.
      if (!run && args.action === 'handback') return this.handbackInput(agent, args);
      if (!run || run.session_id !== agent.id || (run.status !== 'running' && !(run.status === 'waiting' && await this.finishingBudgetStep(run.id))) || args.action !== 'wait') throw new Error('此操作只用于当前受管 Skill 运行等待主人补充。');
      return this.skillRuns.waitForInput(run, args.reason);
    });
  }

  /** A Worker run hands a supplement it holds back to the entry (#350). The run says why and names no other
   * piece of work; the entry evaluates the message again where it arrived. Nothing here is a business action, so
   * nothing here turns on what the item's authorization allows: a run whose every business action is refused can
   * still hand back what it cannot do. What is refused is answered, never thrown: a run tool that fails leaves the
   * run to be reconciled, and a run that holds nothing to hand back has done nothing wrong. */
  private async handbackInput(agent: DshAgent, args: Record<string, unknown>): Promise<unknown> {
    const refused = (reason: string): Record<string, unknown> => ({ status: 'refused', action: 'handback', reason });
    const held = await this.workerRuns.holding(agent);
    if (!held) return refused('此会话不是运行中的 Worker，没有可交回的补充。');
    const reason = String(args.reason ?? '').trim();
    if (!reason || reason.length > 2000) return refused('交回须写明理由（reason，1–2000 字）：这条补充为什么不在本项授权之内、办不了。');
    const routing = this.routingFor();
    if (!routing) return refused('本宿主未启用隔离消息入口，交回的补充没有重新评估的入口。');
    // Only what the entry handed this work, at the entry in use, can go back to it.
    const heldMessages = (await routing.handback.held(held.run.id)).filter(({ trigger }) =>
      trigger.session_id === held.item.parent_session_id && trigger.session_id === (trigger.source === 'weixin' ? this.weixinEntryId : this.accessSessionId));
    if (!heldMessages.length) return refused('这个运行没有持有可交回的补充。');
    const named = args.text === undefined ? heldMessages : heldMessages.filter(entry => (entry.trigger.text ?? '').includes(String(args.text)));
    if (!named.length) return refused('交回的 text 须是所持补充原话里的一段。');
    if (named.length > 1) return refused(`这个运行持有 ${named.length} 条补充，请用 text 写明交回的是哪一条（原话里的一段）。`);
    const handedBack = [];
    for (const { trigger } of named) {
      const { decision, repeated } = await routing.handback.record({ trigger, workItem: held.item, reason, policyVersion: this.routingPolicy() });
      if (!repeated) {
        // The work is done with the message: it is not its session's to consume any more. The entry takes it up
        // now, where nothing else is being evaluated, or from the waiting list when it can.
        await this.repos!.inbox.mark(trigger.origin_event_id, { status: 'delivered', requestId: `handback:${trigger.origin_event_id}` });
        await routing.returned(trigger);
      }
      handedBack.push({ eventId: trigger.origin_event_id, text: trigger.text ?? '', decisionId: decision.id, repeated });
    }
    return { runId: held.run.id, status: 'handed_back', handedBack,
      message: '已交回入口重新评估。不要再为这条补充执行动作；照常结束本次运行并答复主人。' };
  }

  private quotedContext(trigger: TriggerEventRow) {
    if (!this.repos || !this.db || trigger.workspace_id !== this.backupWorkspaceId) throw new ChangedWork();
    // A previously accepted change still has to prove the original quote after opt-out.
    // Read its evidence directly without reopening the path that admits new requests.
    const deps = { db: this.db, repos: this.repos };
    return { ...this.entryContext(trigger.workspace_id),
      routing: { attach: new WorkAttach(deps), handback: new WorkHandback(deps) } };
  }

  private async quotedCalendar(trigger: TriggerEventRow) {
    return calendarReference(this.quotedContext(trigger), trigger);
  }

  /** Roles and Skill contracts select an existing handler. Neither a panel argument nor
   * a business object can choose the execution identity or its authorization. */
  private async invokeWork(handler: WorkerActionHandler, item: WorkItemRow, sessionId: string,
    request: Record<string, unknown>, params: Record<string, unknown>, finishing: boolean, meeting?: ProjectMeetingGrant) {
    const action = String(request.action);
    if ((isProjectMeetingWork(item.id) || isDesktopWork(item.id)) && !meeting) throw new ChangedWork();
    if (this.dbRef.kind !== 'sqlite' || !Object.hasOwn(workActions, action)) return handler(params, item, this);
    if (Object.keys(request).some(key => key.startsWith('_'))) throw new ChangedWork();
    const { workspaceId, repos } = await this.ontologyWorkspace();
    const role = workActions[action as keyof typeof workActions].role;
    const mandate = item.mandate_id ? (await repos.workMandates.forWork(item.id))?.snapshot : null;
    const grant = mandate?.capabilities.find(row => row.kind === 'pa24' && row.name === action);
    // A pilot grant authorizes one effect. A retry with different parameters
    // must meet the existing operation, including after a missing reply.
    const exact = mandate && isPilotPolicy(mandate.policyVersion) && grant?.effect === 'write';
    const trigger = exact ? await repos.triggerEvents.get(mandate.ownerEvidence.triggerIds[0]!) : null;
    if (exact && !trigger) throw new ChangedWork();
    const calendar = exact && trigger && role === 'calendar' ? calendarGrant(mandate, action, trigger) : undefined;
    const todo = exact && trigger && role === 'tasks' ? todoGrant(mandate, action, trigger) : undefined;
    const fixed = calendar ?? todo;
    const reference = fixed?.reference;
    const bound = calendar ? bindCalendarInstruction(calendar.instruction, params, calendar.reference?.eventId)
      : todo ? bindTodoInstruction(todo.instruction, todo.sourceId, params, todo.reference) : params;
    if (reference) bound._sourceTarget = reference.sourceTarget;
    const check = async () => {
      const live = await this.ontologyWorkspace(), config = this.config!;
      if (live.workspaceId !== workspaceId || live.repos !== repos || !config.enabledWorkers.includes(role)
        || this.roles.get(role)?.actions[action] !== handler) throw new ChangedWork();
      const current = await currentWork(repos, workspaceId, item, sessionId, action, finishing);
      if (current.execution_mode === 'skill') {
        if (!config.enabledWorkers.includes('skill') || this.skillBusinessAction(action) !== handler) throw new ChangedWork();
      } else if (current.role !== role) throw new ChangedWork();
      const now = await this.checkWorkOrigin(current, workspaceId);
      if (mandate && !isDeepStrictEqual(now, mandate)) throw new ChangedWork();
      if (fixed && trigger) {
        if (fixed.instruction.timeZone !== config.timeZone || !isDeepStrictEqual(trigger, await repos.triggerEvents.get(trigger.id))
          || (calendar?.reference && !isDeepStrictEqual(calendar.reference, await this.quotedCalendar(trigger)))
          || (todo?.reference && !isDeepStrictEqual(todo.reference,
            await todoReference(this.quotedContext(trigger), trigger, todo.instruction.selector)))) throw new ChangedWork();
      }
      const verdict = await this.authorizedWorkAction(current, action, request);
      if (!verdict.allowed || !isDeepStrictEqual(verdict.meeting, meeting)
        || (meeting && !isDeepStrictEqual(verdict.args, params))
        || !isDeepStrictEqual(verdict.args._authorization, params._authorization)
        || (current.mandate_id && verdict.args.sourceId !== params.sourceId)) throw new ChangedWork();
    };
    const report = item.role === 'tasks' && isPilotPolicy(mandate?.policyVersion);
    return actOnObject({ workspaceId, role, check, run: async (_, args) => {
      if (todo && !todo.reference) {
        args._sourceTarget = await this.sourceRegistry.bind('todo', { sourceId: todo.sourceId }, 'create');
      }
      const captureTodos = report && action === 'task_list'
        ? async (page: TodoPage) => {
          await check();
          if (mandate?.capabilities.some(g => g.effect === 'write')) return;
          if (!await repos.workItems.stageTodoResult(item, todoResult(item, { page }))) throw new ChangedWork();
        } : undefined;
      const result = await handler(args, item, this, {
        check, operationId: meeting?.operationId ?? fixed?.operationId,
        expectedVersion: meeting?.expectedVersion ?? reference?.version, previousOperationId: meeting?.previousOperationId ?? reference?.operationId,
        defaultDuration: calendar?.instruction.defaultDuration, captureTodos,
      }).catch(async error => {
        // An unknown tool outcome blocks the run before there is a final turn to deliver.
        // Give the original sender a durable notice without marking the work complete.
        if (todo && trigger) {
          const op = await repos.operations.get(todo.operationId);
          const pending = op?.work_item_id === item.id && op.status === 'unknown';
          if (pending || error instanceof SourcePreparationError) {
            const message = pending ? todoPending(op) : '未提交待办变更。原件、权限或变更条件无法核实，请重新查询后引用最新结果。';
            await this.notifyEntry(`todo-check:${todo.operationId}`, message, trigger);
            void this.kickOutbox();
          }
        }
        throw error;
      });
      if (report && todo) {
        const operation = await repos.operations.get(todo.operationId);
        const verification = result && typeof result === 'object' && 'verification' in result ? result.verification : null;
        if (!operation || operation.work_item_id !== item.id
          || !await repos.workItems.stageTodoResult(item, todoResult(item, { operation, verification }))) throw new ChangedWork();
      }
      return result;
    } }, action, { kind: 'work', id: item.id, version: item.revision, workspaceId }, bound);
  }

  private entryContext(workspaceId: string) {
    const config = this.config!;
    // The pilot switch controls admission. Existing grants still require the live binding of this ledger.
    return { repos: this.repos!, config, workspaceId, weixinSessionId: this.weixin.activeSession(workspaceId),
      requireTenant: this.routerPilot, entryId: this.accessSessionId ?? '', appId: this.secretEnv()[config.appIdEnv] ?? '' };
  }

  private async checkWorkOrigin(item: WorkItemRow, workspaceId: string) {
    if (item.decision_id || item.mandate_id) {
      try { return (await assertRoutedEntry(this.entryContext(workspaceId), item)).mandate; }
      catch { throw new ChangedWork(); }
    } else if (item.origin === 'weixin') {
      const binding = await this.weixin.assertActive(item.parent_session_id);
      if (!item.delivery_target || binding.workspace_id !== workspaceId || !sameWeixinIdentity(weixinIdentity(binding), item.delivery_target)) throw new ChangedWork();
    } else if (item.origin === 'feishu') {
      if (item.parent_session_id !== this.accessSessionId || item.delivery !== `feishu:${this.config?.ownerOpenId}`) throw new ChangedWork();
    } else if (item.delivery !== `local:${item.parent_session_id}`) throw new ChangedWork();
  }

  async work(args: Record<string, unknown>, agent: DshAgent): Promise<unknown> {
    return this.executions.run(async () => {
      // A Worker's session is looked up in the durable ledger, for the live
      // status instead of a cached snapshot: it is the work item's own id, or
      // — for work started again on another session (#346) — the session the
      // item names.
      if (!this.repos) throw new Error('业务账本未就绪。');
      const ownedRun = await this.repos.skillRuns.bySession(agent.id);
      const run = ownedRun?.session_id === agent.id ? ownedRun : null;
      if (run && args.action === 'skill_wait' && (run.status === 'running' || (run.status === 'waiting' && await this.finishingBudgetStep(run.id)))) return this.skillRuns.waitForInput(run, args.reason);
      const item = run ? await this.repos.workItems.get(run.work_item_id) : await this.repos.workItems.byWorkerSession(agent.id);
      const budgetWaiting = item?.status === 'waiting_input' && await this.finishingBudgetStep(run?.id ?? item.active_worker_run_id);
      if (!item || (item.status !== 'running' && !budgetWaiting) || (run && (run.mode !== 'business' || (run.status !== 'running' && !(run.status === 'waiting' && budgetWaiting)) || item.child_session_id !== agent.id))) {
        throw new Error('此会话不是运行中的 Worker，或事项已停止。');
      }
      try {
        if (this.dbRef.kind === 'sqlite' && ['minutes_adopt_actions', 'note_adopt_actions'].includes(String(args.action))) {
          return { status: 'rejected', businessExecuted: false, reason: '请在电脑端资料中单独确认当前版本的一项行动和办理位置。' };
        }
        if (run) {
          const action = String(args.action ?? '');
          if (action === 'skill_resource') {
            const path = String(args.resourcePath ?? '');
            const bytes = readSkillFile(run.snapshot.package, path);
            if (bytes.length > 65536 || bytes.includes(0)) throw new Error('后台静态资源读取只支持不超过 64 KiB 的文本文件。');
            return { path, versionId: run.version_id, content: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
          }
          if (action === 'skill_run') return { skill: run.snapshot.definition.name, content: run.snapshot.definition.content, parameters: run.snapshot.parameters };
          if (!run.snapshot.contract?.actions?.includes(action)) throw new Error('此业务动作不在本次 Skill 的明确操作范围内。');
          // The contract is the run's; the authorization underneath it is the owner's, read again as it stands now
          // (#352), and fixed to the item (#350): withdrawn allows nothing, one gone missing is damaged data, and
          // what may run goes on as the item is allowed to ask for it. The run's own plan authorization follows.
          const standing = await this.authorizedWorkAction(item, action, args);
          if (!standing.allowed) return await this.refusedWorkAction(item, action, standing);
          return await this.capturePlanReads(run, async () => {
            let authorized = run.snapshot.plan ? await this.taskPlanAccess.action(run.snapshot.plan.authorization, action, standing.args) : standing.args;
            if (run.snapshot.plan && Object.hasOwn(this.planningActions, action)) {
              const timeZone = run.snapshot.plan.configuration.timeZone;
              const date = localDay(run.snapshot.plan.triggeredAt, timeZone).date;
              authorized = fixedPlanningWindow(authorized, date, timeZone);
            }
            return this.invokeWork(this.skillBusinessAction(action), item, agent.id, args, authorized, !!budgetWaiting);
          });
        }
        const role = this.roles.get(item.role);
        const action = String(args.action ?? '');
        const handler = role && Object.hasOwn(role.actions, action) ? role.actions[action] : undefined;
        // No handler has run: report a correctable business rejection without
        // turning it into an ambiguous host/tool failure after dispatch.
        if (!handler) return { status: 'rejected', businessExecuted: false, action,
          reason: `此 Worker 不支持这项操作（${item.role}/${action}），未执行业务动作；请使用当前职责允许的动作。`,
          allowedActions: Object.keys(role?.actions ?? {}) };
        // #350: an item the entry accepted may run a business action only as its own authorization allows, and only
        // on the source it fixed. Decided here, before any handler: what is refused reaches no platform, and is on
        // record. What may run goes to the handler as the item is allowed to ask for it.
        const verdict = await this.authorizedWorkAction(item, action, args);
        if (!verdict.allowed) return await this.refusedWorkAction(item, action, verdict);
        const allowed = verdict.args;
        if (['focus_update', 'daily_plan_confirm', 'daily_plan_save', 'daily_review_save', 'digest_enable', 'digest_control'].includes(action)) await this.workerRuns.observe(agent.session, true);
        const bounded = Object.hasOwn(this.planningActions, action) ? await this.digest.planningArgs(item, allowed) : allowed;
        return await this.invokeWork(handler, item, agent.id, args, bounded, !!budgetWaiting, verdict.meeting);
      } catch (error) {
        const refusal = error instanceof SourcePreparationError ? error.cause : error;
        if (refusal instanceof ChangedWork) return this.refusedWorkAction(item, String(args.action), {
          allowed: false, code: 'not_granted', reason: refusal.message, target: null, grant: null, allowedActions: [],
        });
        if (!(error instanceof SourcePreparationError)) throw error;
        const reason = `本次尚未提交平台写入，需补充或修复后继续：${error.message}`.slice(0, 2000);
        const waiting = run ? await this.skillRuns.waitForInput(run, reason) : await this.workerRuns.wait(agent, reason);
        return { ...(waiting as Record<string, unknown>), businessExecuted: false, reason, requested: args };
      }
    });
  }

  private async readAcceptedEvidence(item: WorkItemRow) {
    const { workspaceId } = await this.ontologyWorkspace();
    if (!this.routerEntry || !this.accessSessionId) throw new Error('工作区尚未就绪。');
    return acceptedEvidence({ ...this.entryContext(workspaceId), read: ref => this.ontologyRead(ref) }, item);
  }

  /** No platform calls. Keep revalidation and the historical read on a single SQLite snapshot. */
  private async workerPlanEvidence(item: WorkItemRow) {
    return this.dbRef.withTransaction(async () => {
      const current = await this.repos!.workItems.get(item.id);
      if (current?.status === 'running' && current.active_worker_run_id === item.active_worker_run_id) {
        try { return await this.readAcceptedEvidence(current); }
        catch { /* Missing or stale evidence cannot grant access to a different revision. */ }
      }
      return this.refusedWorkAction(item, 'accepted_item_evidence', { allowed: false, code: 'not_granted',
        reason: '原授权、入口、来源或采纳项依据已变化，不能读取，请重新核对。', target: null, grant: null, allowedActions: [] });
    });
  }

  /** A business action the item's authorization did not allow (#350, #352): put on record and answered as
   * something the run can act on. No handler ran and nothing reached a platform. Authorization gone missing is
   * also said in the log, once for an item: that is damaged data, not a decision anyone made. */
  private async refusedWorkAction(item: WorkItemRow, action: string, verdict: Extract<ActionVerdict, { allowed: false }>): Promise<Record<string, unknown>> {
    await this.repos!.actionRefusals.record({ work_item_id: item.id, mandate_id: item.mandate_id ?? null, action,
      requested_domain: verdict.target?.domain ?? null, requested_source_id: verdict.target?.sourceId ?? null,
      granted: verdict.grant, code: verdict.code, reason: verdict.reason });
    if (verdict.code === 'no_mandate' && !this.mandateMissing.has(item.id)) {
      this.mandateMissing.add(item.id);
      console.warn(`[pa24] 数据异常：交办「${item.title}」（${item.id}）经分派接纳，却找不到授权快照；它的业务动作一律拒绝。`);
    }
    return { status: 'rejected', businessExecuted: false, action, reason: verdict.reason, allowedActions: verdict.allowedActions };
  }

  /** Whether a work item's business action may run, as the item's own authorization allows (#350), as that
   * authorization stands now (#350 fixed it, #352 reads its state): withdrawn allows nothing, and missing is
   * damaged data. Only an authorization fixed to the item is read otherwise; an item without one — delegated
   * directly, or by the compatible tool — is left to the action's own checks, as before. */
  private async authorizedWorkAction(item: WorkItemRow, action: string, args: Record<string, unknown>):
    Promise<ActionVerdict & { meeting?: ProjectMeetingGrant }> {
    if (isProjectMeetingWork(item.id) || isDesktopWork(item.id)) {
      if (this.dbRef.kind !== 'sqlite' || !this.localSessionId || item.parent_session_id !== this.localSessionId) throw new ChangedWork();
      const parent = await this.ctx.sessionController.resolveAgent(this.localSessionId);
      if ('error' in parent || parent.agent.id !== this.localSessionId || this.roleFor(parent.agent) !== 'local-robot') throw new ChangedWork();
      const context = { ...await this.ontologyWorkspace(), sessionId: parent.agent.id,
        timeZone: this.config!.timeZone, registry: this.sourceRegistry };
      if (isDesktopWork(item.id)) {
        if (parent.agent.session.header.parentSession || parent.agent.session.header.cwd !== this.workspace?.statePath
          || !this.config?.enabledWorkers.includes(item.role)) throw new ChangedWork();
        return desktopGrant({ ...context, db: this.dbRef }, item, args);
      }
      return projectMeetingGrant(context, item, args);
    }
    if (item.origin === 'weixin' && item.role === 'reminders' && !ordinaryWeixinReminder.test(item.id)) {
      const source = item.owner_input;
      if (source?.kind !== 'weixin' || !source.sourceId || item.id !== weixinPlanWorkId(item.parent_session_id, source.sourceId))
        return { allowed: false, code: 'not_granted', reason: '微信计划交办的原消息与编号不符，请核对原交办。', target: null, grant: null, allowedActions: [] };
      const allowedActions = ['digest_list', 'digest_control', 'digest_enable'];
      if (!allowedActions.includes(action)) return { allowed: false, code: 'not_granted',
        reason: '微信常用计划只开放查询、预览和本人确认。', target: null, grant: null, allowedActions };
    }
    const mandate = item.mandate_id ? await this.repos!.workMandates.forWork(item.id) : null;
    if (mandate && isPilotPolicy(mandate.policy_version) && !Object.hasOwn(workActions, action) && item.mandate_state !== 'revoked') {
      const { workspaceId } = await this.ontologyWorkspace();
      await this.checkWorkOrigin(item, workspaceId);
    }
    const registrations = mandate?.snapshot.access === 'item' && mandate.snapshot.capabilities.some(grant => grant.targets?.length)
      ? await this.repos!.sources.list() : [];
    return authorizeWorkAction({ action, args, registrations, owner: item.owner_input ?? null, sources: effectiveSources(this.config!), recipient: this.config?.ownerOpenId ?? null,
      decisionId: item.decision_id, mandateState: item.mandate_state,
      mandate: mandate ? { id: mandate.id, decisionId: mandate.decision_id, capabilities: mandate.snapshot.capabilities, ownerEvidence: mandate.snapshot.ownerEvidence,
        ...(mandate.snapshot.access ? { access: mandate.snapshot.access } : {}) } : null });
  }

  async memorySnapshot(input: Record<string, unknown> = {}, history = false) {
    return this.executions.run(async () => {
      if (!this.memory || !this.workspace) throw new Error('尚未绑定工作区。');
      if (input.workspaceBinding !== undefined) this.assertWorkspaceBinding(String(input.workspaceBinding));
      const str = (value: unknown) => typeof value === 'string' ? value : undefined;
      const result = history ? await this.memory.history(String(input.id ?? '')) : await this.memory.search({
        mode: 'manage', query: str(input.query), category: str(input.category), topic: str(input.topic), status: str(input.status),
        lifecycle: str(input.lifecycle), freshness: str(input.freshness), project: str(input.project), sourceState: str(input.sourceState),
        conflict: str(input.conflict), confirmation: str(input.confirmation), limit: Number(input.limit ?? 20), offset: Number(input.offset ?? 0),
      });
      return { ...result, workspaceBinding: this.workspaceBinding };
    });
  }

  /**
   * pa24_memory: search is open to every workspace role; writes, maintenance
   * and undo require the local top-level 24私助 session (P42/P43).
   */
  async memoryTool(args: Record<string, unknown>, agent: DshAgent): Promise<unknown> {
    return this.executions.run(async () => {
      await this.assertCall(agent);
      const role = this.roleFor(agent);
      if (!role || !this.memory || !this.workspace) throw new Error('记忆仅对绑定的 24私助 工作区会话开放。');
      const action = String(args.action ?? 'search');
      const actions = ['search', 'put', 'delete', 'activate', 'deactivate', 'restore', 'purge', 'inspect', 'preview', 'apply', 'undo', 'changesets', 'history'];
      if (!actions.includes(action)) throw new Error('未知记忆操作。');
      if ((action !== 'search' || args.mode === 'manage') && role !== 'local-robot') {
        throw new Error('记忆维护、历史与回收内容仅限 dsh 的24私助本地会话；飞书接入与 Worker 只能检索有效业务记忆。');
      }
      const actor = agent.id;
      if (action === 'search') {
        return this.memory.search({
          mode: args.mode === 'manage' ? 'manage' : args.mode === 'facts' ? 'facts' : 'business',
          lifecycle: args.lifecycle ? String(args.lifecycle) : undefined,
          freshness: args.freshness ? String(args.freshness) : undefined,
          project: args.project ? String(args.project) : undefined,
          sourceState: args.sourceState ? String(args.sourceState) : undefined,
          conflict: args.conflictState ? String(args.conflictState) : undefined,
          confirmation: args.confirmationState ? String(args.confirmationState) : undefined,
          query: args.query ? String(args.query) : undefined,
          category: args.category ? String(args.category) : undefined,
          topic: args.topic ? String(args.topic) : undefined,
          status: args.status ? String(args.status) : undefined,
          limit: Number(args.limit ?? 20),
          offset: Number(args.offset ?? 0),
        });
      }
      if (action === 'inspect') {
        return this.memory.inspect(args.topic ? { topic: String(args.topic) } : undefined);
      }
      if (action === 'changesets') {
        return { changesets: await this.memory.listChangesets() };
      }
      if (action === 'history') return this.memory.history(String(args.id ?? ''));
      if (action === 'preview') {
        const changes = Array.isArray(args.changes) ? args.changes as MemoryChange[] : [];
        return this.memory.previewChangeset(changes, { expectedRevision: requireRevision(args.expectedRevision), actor });
      }
      if (action === 'put') {
        const expectedRevision = requireRevision(args.expectedRevision);
        if (!String(args.reason ?? '').trim()) throw new Error('记忆修订需说明本人的指令依据。');
        return this.memory.put(
          {
            id: args.id ? String(args.id) : undefined,
            category: requireCategory(args.category),
            topic: String(args.topic ?? ''),
            content: text(args.content),
            source: text(args.source, 500),
            sourceVersion: args.sourceVersion ? String(args.sourceVersion) : undefined,
            ...(args.lifecycle ? { lifecycle: args.lifecycle as 'active' | 'inactive' | 'recycled' } : {}),
            ...(args.scope ? { scope: args.scope as import('./memory.js').MemoryRecord['scope'] } : {}),
            ...(args.sourceCheck ? { sourceCheck: args.sourceCheck as import('./memory.js').MemoryRecord['sourceCheck'] } : {}),
            ...(args.conflict ? { conflict: args.conflict as import('./memory.js').MemoryRecord['conflict'] } : {}),
            ...(args.confirmation ? { confirmation: { kind: 'owner_instruction', text: text(args.confirmation), at: new Date().toISOString(), by: actor, ...(args.confirmationReference ? { reference: String(args.confirmationReference) } : {}) } } : {}),
            validFrom: args.validFrom ? String(args.validFrom) : null,
            status: requireStatus(args.status),
            validUntil: args.validUntil ? String(args.validUntil) : null,
            reason: String(args.reason),
          },
          { expectedRevision, actor, reason: String(args.reason) },
        );
      }
      if (action === 'delete') {
        const expectedRevision = requireRevision(args.expectedRevision);
        if (!String(args.reason ?? '').trim()) throw new Error('记忆修订需说明本人的指令依据。');
        return this.memory.remove(String(args.id ?? ''), { expectedRevision, actor, reason: String(args.reason) });
      }
      if (['activate', 'deactivate', 'restore', 'purge'].includes(action)) {
        return this.memory.transition(String(args.id ?? ''), action as 'activate' | 'deactivate' | 'restore' | 'purge', { expectedRevision: requireRevision(args.expectedRevision), actor, reason: String(args.reason ?? '') });
      }
      if (action === 'apply') {
        const expectedRevision = requireRevision(args.expectedRevision);
        if (!String(args.reason ?? '').trim()) throw new Error('记忆整理需说明本人的指令依据。');
        const changes = Array.isArray(args.changes) ? (args.changes as MemoryChange[]) : [];
        if (changes.length === 0) throw new Error('变更集为空；请先通过 inspect 查看候选并让本人确认。');
        if (changes.length > 1 && !String(args.previewToken ?? '').trim()) throw new Error('批量维护必须先通过 preview 展示变更集，并携带同一内容的 previewToken。');
        return this.memory.applyChangeset(changes, { expectedRevision, actor, reason: String(args.reason), previewToken: args.previewToken ? String(args.previewToken) : undefined });
      }
      if (action === 'undo') {
        const expectedRevision = requireRevision(args.expectedRevision);
        if (!String(args.reason ?? '').trim()) throw new Error('撤销需说明本人的指令依据。');
        return this.memory.undo(String(args.changesetId ?? ''), { expectedRevision, actor, reason: String(args.reason) });
      }
      throw new Error('未知记忆操作。');
    });
  }

  // ---- calendar (F04) -------------------------------------------------------

  private async calendarQuery(args: Record<string, unknown>): Promise<unknown> {
    return this.sourceCalendar.query(args);
  }

  private async calendarBusy(args: Record<string, unknown>): Promise<unknown> {
    const result = await this.sourceCalendar.all(args);
    return { ...result, busy: result.events.filter(row => row.freeBusy !== 'free') };
  }

  private async calendarWrite(item: WorkItemRow, kind: 'create' | 'update' | 'cancel', args: Record<string, unknown>, operationIdOverride?: string, guard?: Parameters<WorkerActionHandler>[3]): Promise<unknown> {
    let existing = operationIdOverride ? await this.repos!.operations.get(operationIdOverride) : null;
    if (!operationIdOverride && kind === 'create' && args.summary && args.start && args.end) {
      const prior = (await this.repos!.operations.calendarCreatesForWork(item.id)).filter(row => !row.params.sourceContract
        && row.id.startsWith(`${row.action}:${item.id}:`) && row.params.summary === args.summary
        && Date.parse(row.params.start) === Date.parse(String(args.start)) && Date.parse(row.params.end) === Date.parse(String(args.end)));
      if (prior.length > 1) throw new Error('存在多个旧日程操作，请核对原回执，不能新建或猜测重试。');
      if (prior[0]) {
        const row = prior[0], channel = row.action === 'wecom_calendar.create' ? 'wecom' : 'feishu';
        const calendarId = String(row.params.calendarId ?? 'wecom');
        const start = new Date(String(args.start)).toISOString(), end = new Date(String(args.end)).toISOString();
        const key = channel === 'wecom' ? `wecom\ncreate\n\n${args.summary}\n${start}\n${end}\n${args.timeZone ?? this.config!.timeZone}\n${JSON.stringify(wecomRepeatRule(args.rrule))}`
          : `${calendarId}\ncreate\n\n${args.summary}\n${start}\n${end}\n${(Array.isArray(args.attendees) ? args.attendees : []).join(',')}\n${args.rrule ?? ''}\n${args.timeZone ?? ''}`;
        if (row.id !== `${row.action}:${item.id}:${hash(key)}` || args.sourceId !== undefined || args.company !== undefined || args.project !== undefined
          || (args.channel && args.channel !== channel) || (args.calendarId && args.calendarId !== calendarId)) throw new Error('原日程操作已存在，但请求与旧授权目标不一致，请先核对；不能改投。');
        existing = row; operationIdOverride = row.id; args = { ...args, channel, calendarId };
      }
    }
    if (!existing || existing.params.sourceContract === 1) return this.sourceCalendarWrites.write(item, kind, args, operationIdOverride, guard);
    // Pre-Manticore acknowledged operations retain their stored receipt
    // format. They are never reconstructed from the new global defaults.
    if (kind === 'create' && operationIdOverride && isCandidateOperation(operationIdOverride)) {
      return this.gate(`candidate:${operationIdOverride}`, async () => {
        const original = await this.externalOperations.candidateCreation(operationIdOverride, 'calendar', args);
        const channel = original?.channel ?? this.config!.calendarChannel;
        return channel === 'wecom'
          ? this.wecomChannels.wecomCalendarWrite(item, kind, original?.args ?? args, operationIdOverride)
          : this.feishu.calendarWrite(item, kind, original?.args ?? args, operationIdOverride);
      });
    }
    const prior = kind === 'create' ? null : await this.repos!.calendar.findEvent(String(args.eventId ?? ''));
    const channel = existing.action.startsWith('wecom_calendar.') ? 'wecom' : existing.action.startsWith('calendar.') ? 'feishu' : prior?.channel ?? args.channel ?? this.config!.calendarChannel;
    const scoped = { ...args, calendarId: existing.params.calendarId ?? prior?.calendar_id ?? args.calendarId };
    if (channel === 'wecom') return this.wecomChannels.wecomCalendarWrite(item, kind, scoped, operationIdOverride);
    return this.feishu.calendarWrite(item, kind, scoped, operationIdOverride);
  }

  /**
   * Meeting scheduling with explicit-invitation semantics (P12): attendees
   * come from explicit open ids or memory contact records; ambiguity must be
   * clarified before anything is sent.
   */
  private async meetingSchedule(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown> {
    const target = await this.sourceCalendarWrites.target(args);
    if (target.platform === 'wecom') {
      throw new Error('会议邀请（meeting_schedule）依赖飞书联系人解析，企微日程渠道不可用；可先用 calendar_create 建企微日程（不含邀请），邀请由本人在企微发起。');
    }
    return this.feishu.meetingSchedule(item, { ...args, _sourceTarget: target });
  }

  private async syncCalendarWindow(calendarId: string, from: Date, to: Date, channel?: 'feishu' | 'wecom'): Promise<{ ok: boolean; error?: string }> {
    try { await this.sourceCalendarWrites.target({ calendarId, ...(channel ? { channel } : {}) }, 'read'); }
    catch (error) { return { ok: false, error: (error as Error).message }; }
    if ((channel ?? (calendarId === 'wecom' ? this.config!.calendarChannel : 'feishu')) === 'wecom') return this.wecomChannels.syncWecomCalendarWindow(from, to);
    return this.feishu.syncCalendarWindow(calendarId, from, to);
  }

  // ---- tasks & projects (F03) ----------------------------------------------

  /** Best-effort remote refresh folded into the projection; returns the fresh row or null. */
  private async refreshTaskFromRemote(task: TaskRow): Promise<TaskRow | null> { return this.taskLifecycle.refresh(task); }

  /** Record a staged operation's failure with the unknown/failed distinction. */
  private async failStaged(operationId: string, error: unknown): Promise<void> { return this.externalOperations.fail(operationId, error); }

  private async stagedOperation(item: WorkItemRow, kind: string, paramsKey: string, params: Record<string, unknown>, reconcileHint?: string): Promise<{ created: boolean; row: ActionOperationRow }> { return this.externalOperations.stage(item, kind, paramsKey, params, reconcileHint); }

  /** Staged operation under a caller-chosen stable id (minutes candidates). */
  private async stagedOperationWithId(operationId: string, item: WorkItemRow, action: string, params: Record<string, unknown>): Promise<{ created: boolean; row: ActionOperationRow }> { return this.externalOperations.stageWithId(operationId, item, action, params); }

  private async taskCreate(item: WorkItemRow, args: Record<string, unknown>, guard?: Parameters<WorkerActionHandler>[3]): Promise<unknown> {
    const id = String(args._operationId ?? '');
    const previous = id ? await this.repos!.operations.get(id) : null;
    if (previous && previous.params.sourceContract !== 1 && isCandidateOperation(id)) {
      return this.gate(`candidate:${id}`, async () => {
        const original = await this.externalOperations.candidateCreation(id, 'task', args);
        return this.taskLifecycle.create(item, original!.args, original!.channel);
      });
    }
    // Pre-Manticore writes lack a verified source contract. Find them before
    // considering the current default, so an upgrade cannot recreate a task.
    if (!id) {
      const old = (await this.repos!.operations.todoWritesForWork(item.id)).filter(row => row.params.sourceContract !== 1
        && ['task.create', 'wecom_todo.create'].includes(row.action) && row.params.summary === text(args.summary, 500));
      if (old.length) {
        const row = old[0]!, error = () => Object.assign(new Error('已有旧待办操作，请先核对原回执和来源；不能按当前默认重建。'), { outcome: 'unknown' });
        if (old.length !== 1 || String(row.params.due ?? '') !== String(args.due ?? '')) throw error();
        if (row.status === 'succeeded' && typeof row.receipt?.guid === 'string') return { operationId: row.id, reused: true, ...row.receipt,
          channel: row.action === 'task.create' ? 'feishu' : 'wecom', verification: { state: 'pending', message: '旧回执缺少来源与负责人核验，请在登记来源中核对原对象。' } };
        if (row.receipt && Object.hasOwn(row.receipt, '_externalResult') && (row.action === 'wecom_todo.create' || typeof row.params.tasklistId === 'string')) {
          return this.taskLifecycle.create(item, { ...args, _operationId: row.id, summary: row.params.summary, due: row.params.due,
            _tasklistId: row.params.tasklistId, timeZone: row.params.timeZone, _instruction: row.params.instruction }, row.action === 'task.create' ? 'feishu' : 'wecom');
        }
        throw error();
      }
    }
    return this.sourceTodoWrites.write(item, 'create', args, guard);
  }

  private async resolveTask(args: Record<string, unknown>) { return this.taskLifecycle.resolve(args); }

  private async taskUpdate(item: WorkItemRow, args: Record<string, unknown>, guard?: Parameters<WorkerActionHandler>[3]): Promise<unknown> { return this.sourceTodoWrites.write(item, 'update', args, guard); }

  private async taskComplete(item: WorkItemRow, args: Record<string, unknown>, guard?: Parameters<WorkerActionHandler>[3]): Promise<unknown> { return this.sourceTodoWrites.write(item, 'complete', args, guard); }

  private async taskGet(args: Record<string, unknown>): Promise<unknown> { return this.sourceTodo.get(args); }

  private async taskList(args: Record<string, unknown>, guard?: Parameters<WorkerActionHandler>[3]): Promise<unknown> {
    try { return await this.sourceTodo.query(args, true, true, guard?.captureTodos); }
    catch (error) {
      if (!(error instanceof TodoQueryValidationError)) throw error;
      return { status: 'rejected', businessExecuted: false, action: 'task_list', reason: error.message };
    }
  }

  private async projectCreate(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown> {
    const name = text(args.name, 200);
    const goal = args.goal == null ? '' : text(args.goal, 2000);
    // The durable work item survives retries, worker restarts and continuations.
    // A model-supplied requestId must never choose another project's identity.
    const scope = this.dbRef.kind === 'sqlite' ? await this.ontologyWorkspace() : null;
    const id = scope ? `prj-${hash(JSON.stringify([scope.workspaceId, item.id, name])).slice(0, 32)}`
      : `prj-${hash(`${this.workspace!.statePath}\n${name}`).slice(0, 16)}`;
    const project = await (scope?.repos ?? this.repos!).projects.create({ id, name, goal });
    return { projectId: project.id, name: project.name, goal: project.goal, message: '项目（或个人清单）已建立；子任务经本人采纳后用 project_adopt 入账。' };
  }

  private async projectAdopt(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown> {
    const projectId = String(args.projectId ?? '');
    const project = await this.repos!.projects.get(projectId);
    if (!project) throw new Error('项目不存在；请先用 project_create 建立。');
    const tasks = Array.isArray(args.tasks) ? (args.tasks as Record<string, unknown>[]) : [];
    if (tasks.length === 0) throw new Error('需要提供要采纳的子任务列表。');
    const results = [];
    for (const [index, task] of tasks.entries()) {
      try {
        const created = await this.taskCreate(item, {
          summary: task.summary,
          due: task.due,
          plannedAt: task.plannedAt,
          estimateMinutes: task.estimateMinutes,
          projectId,
          opSuffix: `adopt-${projectId}-${index}`,
        });
        results.push({ index, ok: true, ...(created as object) });
      } catch (error) {
        results.push({ index, ok: false, error: (error as Error).message });
      }
    }
    const failed = results.filter(r => !r.ok).length;
    return {
      projectId,
      adopted: results.length - failed,
      failed,
      results,
      message: failed === 0 ? '全部子任务已按本人采纳创建为真实飞书任务并关联项目。' : `已采纳 ${results.length - failed} 项，${failed} 项失败（见明细）；失败项可核对后重试。`,
    };
  }

  private async projectProgress(args: Record<string, unknown>): Promise<unknown> {
    const projectId = String(args.projectId ?? '');
    const binding = this.workspaceBinding;
    const scope = this.dbRef.kind === 'sqlite' ? await this.ontologyWorkspace() : null;
    const project = await (scope?.repos ?? this.repos!).projects.get(projectId);
    if (!project) throw new Error('项目不存在。');
    if (scope) {
      const { tasks, missing } = await readProjectTasks({ repos: scope.repos, registry: this.sourceRegistry, todos: this.sourceTodo }, projectId);
      this.assertWorkspaceBinding(binding);
      const remaining = tasks.filter(task => task.status === 'open');
      const summary = remaining.length ? `剩余 ${remaining.length} 项，下一步可核对「${remaining[0]!.summary}」。` : '暂未查到可核实的未完成待办。';
      return { projectId, name: project.name, goal: project.goal, missing, cached: true,
        total: tasks.length, completed: tasks.filter(task => task.status === 'completed').length,
        canceled: tasks.filter(task => task.status === 'canceled').length,
        remaining, next: remaining[0] ?? null,
        message: `仅统计原来源可核验的待办记录，未实时刷新。${summary}${missing.join('')}` };
    }
    const tasks = await this.repos!.projects.tasksOf(projectId);
    const open = tasks.filter(t => t.status === 'open');
    const completed = tasks.filter(t => t.status === 'completed');
    return {
      projectId,
      name: project.name,
      goal: project.goal,
      total: tasks.length,
      completed: completed.length,
      canceled: tasks.filter(t => t.status === 'canceled').length,
      remaining: open.map(t => ({ guid: t.task_guid, summary: t.summary, dueAt: isoDate(t.due_at), plannedAt: isoDate(t.planned_at), estimateMinutes: t.estimate_minutes })),
      next: open[0] ? { guid: open[0]!.task_guid, summary: open[0]!.summary, dueAt: isoDate(open[0]!.due_at) } : null,
      message: open.length === 0 ? `项目暂无待办：已完成 ${completed.length} 项，已取消 ${tasks.filter(t => t.status === 'canceled').length} 项。` : `剩余 ${open.length} 项；下一步：${open[0]!.summary}`,
    };
  }

  /**
   * memo_save as a staged operation: create (CLI) is recorded the moment the
   * platform returns a document id, so a retry resumes from the read-back
   * instead of creating a second document. Outcome-unknown attempts are never
   * auto-retried; they require reconciliation first.
   */
  private async saveMemo(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown> {
    const topic = text(args.topic, 200);
    const content = text(args.content);
    const source = text(args.source ?? `事项 ${item.id}`, 500);
    const operationId = `memo:${item.id}:${hash(`${topic}\n${content}`)}`;
    return this.gate(operationId, async () => {
      let { created, row: operation } = await this.stagedOperationWithId(operationId, item, 'memo.save_doc', { topic, contentHash: hash(content) });
      if (!created && this.config!.mode === 'feishu' && operation.receipt?.demo === true && !operation.receipt.docId) {
        await this.repos!.operations.update(operationId, { status: 'failed', receipt: null });
        ({ created, row: operation } = await this.stagedOperationWithId(operationId, item, 'memo.save_doc', { topic, contentHash: hash(content) }));
      }
      if (!created) {
        if (operation.status === 'succeeded') {
          const memo = await this.repos!.memos.get(operationId);
          return {
            operationId,
            reused: true,
            message: '此备忘此前已保存，未重复创建文档。',
            docUrl: memo?.doc_url ?? operation.receipt?.docUrl ?? null,
          };
        }
        if (operation.status === 'unknown') {
          throw new Error('上次保存的结果未知（超时或响应丢失）；请先核对配置的目录或知识库是否已生成文档，确认后再继续，不会自动重试。');
        }
      }
      const live = this.config!.mode === 'feishu';
      try {
        let external: { docId: string | null; url: string | null; revision: string | null; warnings: string[] } = {
          docId: (operation.receipt?.docId as string | undefined) ?? null,
          url: (operation.receipt?.docUrl as string | undefined) ?? null,
          revision: null,
          warnings: [],
        };
        if (live && !external.docId) {
          requiredNoteParent(this.config!);
          external = await this.externalOperations.perform(operationId, () => this.feishu.createMemoDocument(item, topic, content));
        }
        if (external.docId && live) {
          const readback = await this.feishu.readMemoDocument(external.docId);
          external = { ...external, revision: readback.revision };
        }
        const memo = await this.repos!.memos.insert({
          id: operationId,
          work_item_id: item.id,
          topic,
          content,
          doc_url: external.url,
          doc_id: external.docId,
          doc_revision: external.revision,
          source,
          occurred_on: new Date().toISOString().slice(0, 10),
        });
        await this.repos!.operations.update(operationId, {
          status: 'succeeded',
          receipt: { docId: external.docId, url: external.url, revision: external.revision, warnings: external.warnings, memoId: memo.id, demo: !live },
        });
        await this.repos!.workItems.update(item.id, {
          result_ref: { operationId, docUrl: external.url, demo: !live },
        });
        return {
          operationId,
          docUrl: external.url,
          demo: !live,
          message: live && external.docId ? '备忘已保存为飞书文档并回读确认。' : '演示模式：备忘已入业务账本，未创建飞书文档。',
        };
      } catch (error) {
        await this.failStaged(operationId, error);
        throw error;
      }
    });
  }

  // ---- outreach, recurring tasks, waiting items (F08) ------------------------

  /** Resolve a collaborator: explicit open_id or a unique confirmed memory contact. */
  private async resolveCollaborator(input: Record<string, unknown>): Promise<{ name: string; openId: string } | { clarify: string }> {
    const name = String(input.name ?? '').trim();
    const openId = String(input.openId ?? '').trim();
    if (openId) return { name: name || openId, openId };
    if (!name) return { clarify: '未提供姓名或 open_id' };
    const memory = await this.memory!.search({ query: name, mode: 'facts', limit: 50 });
    const contactRecords = memory.records.filter(r => (r.topic === `联系人：${name}` || r.content.includes(`联系人 ${name}：`)) && r.status === 'confirmed');
    const ids = [...new Set(contactRecords.flatMap(r => r.content.match(/ou_[A-Za-z0-9_]+/g) ?? []))];
    if (ids.length === 1) return { name, openId: ids[0]! };
    return { clarify: `${name}（${ids.length === 0 ? '记忆中没有对应 open_id' : `记忆中有 ${ids.length} 位候选`}）` };
  }

  /**
   * Send one outbound message under an explicit owner instruction (P13).
   * Draft-only requests never reach the platform; retries are idempotent.
   */
  private async outreachSend(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown> {
    const content = text(args.content, 4000);
    const instruction = String(args.instruction ?? '').trim();
    if (!instruction) {
      throw new SourcePreparationError('对外发信必须携带本人明确的指令依据（instruction）；当前请求看起来是草稿——草稿不发送，请向本人确认后再执行。');
    }
    const resolved = await this.resolveCollaborator(args);
    if ('clarify' in resolved) {
      throw new SourcePreparationError(`收件人无法唯一确定（${resolved.clarify}）；请先与本人澄清，未发送任何消息。`);
    }
    this.assertFeishuLive('对外发信');
    const id = `out:${item.id}:${hash(`${resolved.openId}\n${content}`)}`;
    const { inserted, row } = await this.repos!.outreach.insert({
      id,
      work_item_id: item.id,
      kind: 'message',
      target_open_id: resolved.openId,
      target_name: resolved.name,
      content,
      instruction,
      status: 'pending',
    });
    if (!inserted && row.status === 'succeeded') {
      return { operationId: id, reused: true, messageId: row.message_id, message: '这条消息此前已发送，未重复发送。' };
    }
    if (!inserted && row.status === 'unknown') {
      throw new Error('上次发送结果未知（超时或响应丢失）；请先核对飞书是否已送达（操作号见回执），确认后让本人明确要求重发。');
    }
    if (!inserted && row.status === 'pending' && !(await this.repos!.operations.get(id))) {
      await this.repos!.outreach.mark(id, { status: 'unknown', error: '旧发送记录没有阶段回执；请先核对远端。' });
      throw new Error('旧发送记录没有阶段回执；请先核对远端，不自动重发。');
    }
    try {
      await this.stagedOperationWithId(id, item, 'outreach.send', { target: resolved.openId, content, instruction });
      const { data } = await this.externalOperations.perform(id, () => runLarkCli(this.larkOptions, [
        'im', '+messages-send', '--as', 'user', '--user-id', resolved.openId, '--text', content, '--idempotency-key', id,
      ]));
      const messageId = String(data?.message?.message_id ?? data?.message_id ?? '');
      if (!messageId) throw Object.assign(new Error('平台未返回消息标识；请先核对飞书是否已送达，不要盲目重试。'), { outcome: 'unknown' });
      await this.repos!.outreach.mark(id, { status: 'succeeded', messageId });
      await this.repos!.operations.update(id, { status: 'succeeded', receipt: { messageId } });
      return { operationId: id, messageId, target: resolved, message: `已按本人明确指令发送给 ${resolved.name}（以平台回执为准）。` };
    } catch (error) {
      await this.failStaged(id, error);
      const unknown = (error as any)?.outcome === 'unknown';
      await this.repos!.outreach.mark(id, { status: unknown ? 'unknown' : 'failed', error: (error as Error).message });
      throw error;
    }
  }

  /** Assign an existing task to a collaborator under an explicit instruction (P13). */
  private async taskAssign(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown> {
    if (Array.isArray(args.assigneeIds)) return this.sourceTodoWrites.write(item, 'assign', args);
    const original = await this.sourceTodo.resolve(args);
    if (original.target.platform !== 'feishu') throw new SourcePreparationError('企微分派请提供已确认的 userid（assigneeIds），不会把飞书 open_id 当作企微身份。');
    const resolved = await this.resolveCollaborator(args);
    if ('clarify' in resolved) throw new SourcePreparationError(`被分派人无法唯一确定（${resolved.clarify}）；请先澄清。`);
    return this.sourceTodoWrites.write(item, 'assign', { ...args, sourceId: original.target.sourceId, assigneeIds: [resolved.openId] });
  }

  /** Current fingerprint of a followed source, or null when it cannot be read. */
  private async sourceVerdict(sourceType: 'task' | 'calendar', sourceId: string, expected: string | null): Promise<{ valid: boolean; unknown?: boolean; reason?: string }> {
    try {
      if (sourceType === 'task') {
        const task = (await this.repos!.tasks.byGuid(sourceId)) ?? (await this.repos!.tasks.get(sourceId));
        if (!task) return { valid: false, reason: '任务已不存在' };
        const refreshed = await this.refreshTaskFromRemote(task);
        if (!refreshed) return { valid: false, unknown: true, reason: '任务权威来源读取失败，请重新核对' };
        if (refreshed.status !== 'open') return { valid: false, reason: '任务已完成或取消' };
        const fingerprint = taskFingerprint(refreshed);
        return fingerprint === expected ? { valid: true } : { valid: false, reason: '任务内容或截止已变化' };
      }
      const event = await this.repos!.calendar.findEvent(sourceId);
      if (!event || event.status === 'canceled') return { valid: false, reason: event ? '日程已取消' : '日程已不存在' };
      const state = await this.repos!.calendar.getSync(event.calendar_id);
      if (!state || state.channel !== event.channel || !state.complete || state.last_error || state.window_start >= event.end_time || state.window_end <= event.start_time) {
        return { valid: false, unknown: true, reason: `日历同步异常（${state?.last_error ?? '窗口未覆盖该日程'}），投影可能过期；请先重新查询日历` };
      }
      const fingerprint = eventFingerprint(event);
      return fingerprint === expected ? { valid: true } : { valid: false, reason: '日程内容或时间已变化' };
    } catch (error) {
      return { valid: false, unknown: true, reason: `来源核对失败：${(error as Error).message}` };
    }
  }

  /**
   * A followed source changed (detected on task edit or calendar sync): stop
   * its linked rules and send one correction for reminders already delivered
   * under the old fingerprint (P19 竞态更正).
   */
  private async notifySourceChanged(sourceType: 'task' | 'calendar', sourceId: string, currentFingerprint: string | null, mode: 'write' | 'recheck' = 'write'): Promise<void> {
    if (!this.repos) return;
    const rules = await this.repos.reminders.rulesLinkedTo(sourceType, sourceId);
    for (const rule of rules) {
      if (rule.status === 'stopped' || rule.link_fingerprint === currentFingerprint) continue;
      // A receipt repair may retire obsolete local reminders and their queued
      // sends. It must never enqueue new notices or change a meeting schedule.
      if (mode === 'recheck') {
        await this.repos.reminders.stopForSourceChange(rule.id, []);
        continue;
      }
      const counts = await this.repos.reminders.occurrenceCounts(rule.id);
      // A rule with anything still ahead (materialized occurrence or an
      // upcoming next_due_at) owes the owner a drop notice; timing between
      // materialization and this check must not decide visibility.
      const upcoming = rule.next_due_at != null;
      const notifications: Array<NewOutbox | null> = [];
      if ((counts && (counts.pending > 0 || counts.canceled > 0)) || upcoming) {
        // Unsent occurrences die with their source; the owner is told the
        // reminder was dropped, not left wondering (P19).
        notifications.push(await this.ownerNotification(
          `remindsrc:${rule.id}:${hash(currentFingerprint ?? 'gone')}`,
          `提醒「${rule.text}」已取消：关联的${SOURCE_LABELS[sourceType]}已变更。如仍需要，请按最新安排重新设置。`,
        ));
      }
      if (counts && counts.sent > 0) {
        notifications.push(await this.ownerNotification(
          `srccorr:${rule.id}:${hash(currentFingerprint ?? 'gone')}`,
          `更正：此前按旧安排发给你的提醒「${rule.text}」对应的${SOURCE_LABELS[sourceType]}已经变化；请以最新安排为准，旧提醒不再有效。`,
        ));
      }
      await this.repos.reminders.stopForSourceChange(rule.id, notifications.filter((row): row is NewOutbox => row !== null));
    }
    if (sourceType === 'calendar' && mode === 'write') {
      await this.stopChangedMeetingPreps(sourceId, currentFingerprint);
    }
  }

  /** A bare native ID is sufficient only for legacy plans. New plans retain
   * their actual identity and calendar so an unrelated copy cannot stop them. */
  private async stopChangedMeetingPreps(eventId: string, fingerprint: string | null, target?: SourceTarget): Promise<void> {
    const preps = await this.repos!.digests.activeMeetingPreps(eventId);
    for (const prep of preps) {
      const original = prep.schedule_spec?.sourceTarget as SourceTarget | undefined;
      if (original ? !target || original.identityKey !== target.identityKey || original.platform !== target.platform
        || original.resource.kind !== target.resource.kind || original.resource.id !== target.resource.id : !!target) continue;
      if (prep.schedule_spec?.eventFingerprint === fingerprint) continue;
      const stopped = await this.digest.plans.stop(prep.id, 'stopped');
      if (stopped.warning) throw new Error(stopped.warning);
    }
  }

  private readonly taskTemplates = new TaskTemplates({
    repos: () => this.repos!, zone: () => this.config!.timeZone, tasklist: () => this.config!.tasklistId,
    available: () => !!this.repos && this.config?.mode === 'feishu',
    gate: work => this.gate('task-templates', work), operations: this.externalOperations,
    createRemote: (title, tasklist, id) => runLarkCli(this.larkOptions, ['task', '+create', '--as', 'user', '--summary', `[24PA] ${title}`, '--tasklist-id', tasklist, '--idempotency-key', id]),
  });
  private taskRepeatCreate(args: Record<string, unknown>) { return this.taskTemplates.create(args); }
  private taskRepeatList() { return this.taskTemplates.list(); }
  private taskRepeatSkip(args: Record<string, unknown>) { return this.taskTemplates.skip(args); }
  private taskRepeatStop(args: Record<string, unknown>) { return this.taskTemplates.stop(args); }
  private taskRepeatUpdate(args: Record<string, unknown>) { return this.taskTemplates.update(args); }
  private materializeTemplateInstances() { return this.executions.run(() => this.taskTemplates.tick()); }

  private readonly waitingFollowups: WaitingFollowups = new WaitingFollowups({
    repos: () => this.repos!, plans: () => this.digest.plans, sessionId: () => this.accessSessionId,
    gate: work => this.gate('waiting-items', work), silentUntil: () => this.silencePolicy.silentUntil(),
  });
  private waitingCreate(args: Record<string, unknown>) { return this.waitingFollowups.create(args); }
  private waitingList(args: Record<string, unknown>) { return this.waitingFollowups.list(args.status ? String(args.status) : undefined); }
  private waitingControl(args: Record<string, unknown>) { return this.waitingFollowups.control(args); }
  /** Timers only repair durable plans; the native wake runs the agent skill. */
  private followupTick(): void {
    if (this.closed || !this.repos || !this.config) return;
    void this.materializeTemplateInstances().catch(error => console.warn(`[pa24] 周期任务恢复失败：${error.message}`));
    void this.dispatchWaitingCheckpoints().catch(error => console.warn(`[pa24] 等待计划恢复失败：${error.message}`));
    void this.superviseDigests().catch(() => { });
  }
  private dispatchWaitingCheckpoints(): Promise<number> {
    return this.executions.run(() => this.waitingFollowups.repair());
  }

  // ---- daily planning & recurring digests (F09) -------------------------------

  private nativeSchedule(): NativeScheduleService | null {
    const service = this.ctx.get('schedule') as NativeScheduleService | null;
    if (!service || typeof service.create !== 'function') return null;
    // 方言差异（0.2.1 键控 vs 0.2.2 timing/edit）统一在桥里转换；这里只负责
    // 让原生定时变更脱离发起回合的租约（定时器晚于回合存活）。
    const bridged = bridgeScheduleService(service as unknown as Record<string, unknown>);
    return {
      create: (...args) => this.executions.detached(() => bridged.create(...args)),
      delete: request => this.executions.detached(() => bridged.delete(request)),
      history: request => this.executions.detached(() => bridged.history(request)),
      ...(bridged.update ? { update: (request: Parameters<NonNullable<NativeScheduleService['update']>>[0]) => this.executions.detached(() => bridged.update!(request)) } : {}),
      ...(bridged.catalog ? { catalog: () => this.executions.detached(() => bridged.catalog!()) } : {}),
    };
  }

  // ---- meeting prep & minutes (F10) -------------------------------------------

  private sourceEvent(target: SourceTarget, item: ObservedSourceItem): CalendarEventRow {
    return { event_id: String(item.locator.eventId), calendar_id: target.platform === 'wecom' ? 'wecom' : target.resource.id, channel: target.platform,
      summary: String(item.body.summary ?? ''), start_time: item.startTime!, end_time: item.endTime!, is_all_day: item.body.allDay === true,
      timezone: String(item.body.timezone ?? this.config!.timeZone), status: item.active ? 'active' : 'canceled', recurring: item.body.recurring === true,
      attendees: null, url: typeof item.locator.url === 'string' ? item.locator.url : null, raw: { sourceTarget: target, ...item.locator }, synced_at: new Date() };
  }

  /** Bind a prep package to a meeting: a once digest firing at start-lead (P26). */
  private meetingPrepEnable(args: Record<string, unknown>): Promise<unknown> {
    return this.gate(`meeting-prep:${String(args.eventId ?? '')}`, () => this.enableMeetingPrep(args));
  }

  private async enableMeetingPrep(args: Record<string, unknown>): Promise<unknown> {
    const schedule = this.nativeSchedule();
    if (!schedule) throw new Error('当前 Host 未提供原生 Schedule 服务，无法安排会前准备。');
    if (args.eventId && !args.sourceId && !args.objectId && !(await this.repos!.sourceProjection.calendarLocations(String(args.eventId))).length) {
      const legacy = await this.repos!.calendar.findEvent(String(args.eventId));
      if (legacy) {
        const original = await this.sourceCalendarWrites.target({ calendarId: legacy.calendar_id, channel: legacy.channel }, 'read');
        args = { ...args, sourceId: original.sourceId };
      }
    }
    const resolved = await this.sourceCalendar.resolve(args);
    const eventId = resolved.eventId;
    const event = this.sourceEvent(resolved.target, resolved.item);
    if (!event || event.status === 'canceled') throw new Error('日程不存在或已取消；请先 calendar_query 同步并确认 event_id。');
    const leadMinutes = Number(args.leadMinutes ?? 15);
    if (!Number.isInteger(leadMinutes) || leadMinutes < 1 || leadMinutes > 24 * 60) throw new Error('提前量需为 1–1440 分钟。');
    const fireAt = new Date(new Date(event.start_time).getTime() - leadMinutes * 60_000);
    if (fireAt.getTime() <= Date.now()) throw new Error(`提前 ${leadMinutes} 分钟已错过（该时间在过去）；如需立即准备请直接让我现在生成。`);
    const scope = {
      memo: args.scopeMemo === false ? false : true,
      memory: args.scopeMemory === false ? false : true,
      tasks: args.scopeTasks === false ? false : true,
      minutes: args.scopeMinutes === false ? false : true,
    };
    const id = `prep-${hash(JSON.stringify({ eventId, identity: resolved.target.identityKey, source: resolved.target.sourceId, start: event.start_time.toISOString(), leadMinutes, scope })).slice(0, 24)}`;
    const active = (await this.repos!.digests.activeMeetingPreps(eventId)).filter(plan => !plan.schedule_spec?.sourceTarget
      || ((plan.schedule_spec.sourceTarget as SourceTarget).identityKey === resolved.target.identityKey && (plan.schedule_spec.sourceTarget as SourceTarget).sourceId === resolved.target.sourceId));
    if (active.some(plan => plan.id !== id)) throw new Error(`该会议已有进行中的会前准备（${active[0]!.id}）；如需调整请先停止原计划。`);
    const spec = { at: fireAt.toISOString(), eventId: resolved.eventId, sourceTarget: resolved.target, leadMinutes, eventStart: event.start_time.toISOString(), eventFingerprint: eventFingerprint(event), scope };
    const existing = await this.repos!.digests.getPlan(id);
    if (!(existing?.status === 'active' && !existing.lifecycle)) await this.digest.plans.enable({
      id, kind: 'meeting_prep', title: `会前准备：${event.summary}`, session_id: this.accessSessionId!,
      schedule_spec: spec, last_window: null, voice: false, skill: 'meeting-prep',
    });
    return {
      planId: id,
      eventId,
      fireAt: fireAt.toISOString(),
      message: `会前准备已安排：开始前 ${leadMinutes} 分钟生成资料包（绑定该日程；日程取消/改期会自动停止，不会发送过时准备包）。`,
    };
  }

  /**
   * Assemble the prep package (P26): re-check the meeting first, then gather
   * authorized materials with sources; missing material is stated, not invented.
   */
  private async meetingPrepBuild(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown> {
    const plan = await this.repos!.digests.getPlan(String(args.planId ?? ''));
    if (!plan || plan.kind !== 'meeting_prep') throw new Error('会前准备计划不存在。');
    if (plan.status !== 'active') return { planId: plan.id, skipped: 'plan_stopped', message: `该准备计划已${plan.status === 'stopped' ? '停止' : '暂停'}（会议可能已变化）；如需准备请按最新安排重设。` };
    const eventId = String(plan.schedule_spec?.eventId ?? '');
    const target = plan.schedule_spec?.sourceTarget as SourceTarget | undefined;
    let event = target ? null : await this.repos!.calendar.findEvent(eventId);
    if (target) {
      try { event = this.sourceEvent(target, await this.sourceCalendar.inspect(target, eventId)); }
      catch (error) { return { planId: plan.id, skipped: 'source_unknown', message: `暂不发送准备包：原日程核验失败（${(error as Error).message}）；请核对原来源。` }; }
    }
    // A just-created meeting may have no prior list observation. Re-read the
    // owning calendar before building, without depending on today's preference.
    if (!target && event && event.status !== 'canceled') {
      const observed = await this.syncCalendarWindow(event.calendar_id, event.start_time, event.end_time, event.channel);
      if (!observed.ok) return { planId: plan.id, skipped: 'source_unknown', message: `暂不发送准备包：日历复查失败（${observed.error ?? '未知原因'}）；请稍后重试。` };
      event = await this.repos!.calendar.findEvent(eventId);
    }
    const expected = plan.schedule_spec?.eventFingerprint ?? (event ? eventFingerprint(event) : null);
    const checkSource = async () => {
      if (target) {
        try { event = this.sourceEvent(target, await this.sourceCalendar.inspect(target, eventId)); }
        catch (error) { return { planId: plan.id, skipped: 'source_unknown', message: `暂不发送准备包：${(error as Error).message}。` }; }
      }
      const verdict = target ? { valid: !!event && event.status !== 'canceled' && eventFingerprint(event) === expected, unknown: false, reason: undefined }
        : await this.sourceVerdict('calendar', eventId, expected);
      if (verdict.unknown) return { planId: plan.id, skipped: 'source_unknown', message: `暂不发送准备包：${verdict.reason}。` };
      // Legacy plans stored only the original start. Keep that condition in
      // addition to the shared freshness/fingerprint check.
      const current = target ? event : await this.repos!.calendar.findEvent(eventId);
      const gone = !current || current.status === 'canceled';
      const moved = current && plan.schedule_spec?.eventStart && current.start_time.toISOString() !== plan.schedule_spec.eventStart;
      if (!verdict.valid || gone || moved) {
        const { warning: nativeWarning } = await this.digest.plans.stop(plan.id, 'stopped');
        return {
          planId: plan.id, skipped: gone ? 'meeting_gone' : 'meeting_moved', nativeWarning,
          message: `会议已取消或内容/时间已变化，旧准备包不发送；请按最新安排重设。${nativeWarning ? `原生任务待清理：${nativeWarning}` : ''}`
        };
      }
      return null;
    };
    const sourceProblem = await checkSource();
    if (sourceProblem) return sourceProblem;
    if (!event) throw new Error('会议来源无法读取。');
    const { created, row } = await this.repos!.digests.claimRun({ planId: plan.id, windowKey: eventId, workItemId: item.id });
    if (!created && (row.status === 'model_done' || row.status === 'sent') && row.outbox_key) {
      return { planId: plan.id, reused: true, message: '本会议的准备包已生成，不重复发送。' };
    }
    // Authorized materials only, each scoped by the plan's allowed sources.
    const scope = (plan.schedule_spec?.scope ?? {}) as { memo?: boolean; memory?: boolean; tasks?: boolean; minutes?: boolean };
    const keyword = event.summary.replace(/^\[24PA\]\s*/, '').slice(0, 12);
    const sources: Record<string, { status: 'ok' | 'failed' | 'disabled'; error?: string }> = {};
    const readSource = async <T>(name: string, enabled: boolean, read: () => Promise<T>): Promise<T | null> => {
      if (!enabled) { sources[name] = { status: 'disabled' }; return null; }
      try { const result = await read(); sources[name] = { status: 'ok' }; return result; }
      catch (error) { sources[name] = { status: 'failed', error: (error as Error).message }; return null; }
    };
    const memos = await readSource('备忘', scope.memo !== false, () => this.repos!.memos.search({ query: keyword, limit: 6 }));
    const materials = (memos ?? []).map(memo => ({ topic: memo.topic, url: memo.doc_url, date: String(memo.occurred_on ?? '').slice(0, 10) }));
    let lastMinutes: { topic: string; url: string | null; actions: string[] } | null = null;
    const minutes = await readSource('纪要', scope.minutes !== false, () => this.repos!.minutes.recent(30));
    // Old minutes have no verified calendar identity. Even an equal native
    // number or title is only a search hit, not the preceding meeting.
    const match = minutes?.find(m => !!eventId && m.event_id === eventId) ?? minutes?.find(m => {
      const topic = m.topic.trim();
      return topic === keyword || (Math.min(topic.length, keyword.length) >= 4 && (topic.includes(keyword) || keyword.includes(topic)));
    });
    if (match) lastMinutes = { topic: match.topic, url: match.doc_url, actions: (Array.isArray(match.candidates) ? match.candidates : []).map((candidate: { summary: string }) => candidate.summary).slice(0, 5) };
    const memory = await readSource('记忆', scope.memory !== false, () => this.memory!.search({ query: keyword, limit: 5 }));
    const memoryFacts = (memory?.records ?? []).filter(record => record.effective.useAs === 'fact').map(record => `${record.topic}：${record.content.slice(0, 60)}（来源：${record.source}）`);
    // Only tasks sharing a token with the meeting count as related; otherwise
    // the section stays absent rather than pretending relevance.
    // CJK summaries rarely use separators: match on 2-character sliding
    // windows so 季度评审会第二轮 still relates to 季度评审材料打包.
    const rawTokens = event.summary.split(/[\s:：,，、/]+/).filter(t => t.length >= 2);
    const tokens = new Set<string>();
    for (const token of rawTokens) {
      if (token.length <= 3) tokens.add(token);
      for (let i = 0; i + 2 <= token.length; i++) tokens.add(token.slice(i, i + 2));
    }
    const tasks = await readSource('任务', scope.tasks !== false, () => this.repos!.tasks.list('open'));
    const openTasks = (tasks ?? [])
      .filter(t => [...tokens].some(token => t.summary.includes(token)))
      .slice(0, 5)
      .map(t => t.summary);
    const lines: string[] = [];
    lines.push(`【会前准备】${event.summary}`);
    lines.push(`时间：${isoDate(event.start_time)} → ${isoDate(event.end_time)}（发送前已复查会议状态）`);
    lines.push('');
    if (materials.length || memoryFacts.length || openTasks.length || lastMinutes) {
      lines.push('一、资料（授权范围内，带出处）');
      for (const m of materials) lines.push(`· 备忘「${m.topic}」${m.date ? `（${m.date}）` : ''}${m.url ? ` ${m.url}` : ''}`);
      for (const fact of memoryFacts) lines.push(`· 记忆：${fact}`);
      if (lastMinutes) {
        lines.push(`· 纪要线索（尚未确认关联）「${lastMinutes.topic}」${lastMinutes.url ? ` ${lastMinutes.url}` : ''}${lastMinutes.actions.length ? `；候选行动：${lastMinutes.actions.join('、')}` : ''}`);
      }
      if (openTasks.length) lines.push(`· 相关未完成任务：${openTasks.join('、')}`);
    } else {
      lines.push(Object.values(sources).some(source => source.status === 'failed')
        ? '一、资料：查询不完整，目前没有可引用材料；不能据此认定没有相关资料。'
        : Object.values(sources).some(source => source.status === 'ok') ? '一、资料：已查询授权来源，未找到相关材料；请补充材料，本包不编造议程。' : '一、资料：本计划未授权查询资料来源。');
    }
    lines.push('');
    for (const [name, source] of Object.entries(sources)) lines.push(`资料来源 ${name}：${source.status === 'failed' ? `读取失败（${source.error}）` : source.status === 'disabled' ? '未授权查询' : '查询成功'}${name === '纪要' && source.status === 'ok' ? '（最近 30 条内按会议 ID/主题匹配）' : ''}`);
    lines.push('二、建议议程与问题清单（建议，供你确认）');
    lines.push('· 建议先确认上次行动项进展（如有）');
    lines.push(materials.length || memoryFacts.length || openTasks.length || lastMinutes ? '· 针对上述资料列出待确认问题后带出处提问' : '· 没有材料，建议先明确本次会议要决定的 1–3 件事');
    lines.push('');
    lines.push(`来源：会议投影（${event.event_id}）、24私助备忘/记忆/任务；本包生成不代表任何行动已执行。WorkItem：${item.id}`);
    const report = lines.join('\n');
    const changedDuringBuild = await checkSource();
    if (changedDuringBuild) return changedDuringBuild;
    const outboxKey = await this.digest.deliverPrepared(plan, row, report);
    await this.repos!.workItems.update(item.id, { result_ref: { planId: plan.id, eventId, outboxKey } });
    return { planId: plan.id, eventId, sources, message: '会前准备包已生成并入发送队列（发送前复查过会议状态）；资料缺口见 sources 与正文。' };
  }

  /**
   * Post-meeting minutes (P27): the owner's material becomes a Feishu document
   * plus separately stored candidate actions; generating minutes never
   * executes anything.
   */
  private async minutesBuild(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown> {
    const topic = text(args.topic, 200);
    const content = text(args.content, 60000);
    const eventId = args.eventId ? String(args.eventId) : null;
    const candidates = (Array.isArray(args.candidates) ? args.candidates : []).slice(0, 30).map((entry: Record<string, unknown>, index: number) => ({
      index,
      summary: text(entry.summary, 300),
      sourceQuote: entry.sourceQuote ? text(entry.sourceQuote, 300) : '（出处未标注）',
      owner: entry.owner ? text(entry.owner, 100) : null,
      due: entry.due ? String(entry.due) : null,
      start: entry.start ? String(entry.start) : null,
      end: entry.end ? String(entry.end) : null,
      unknown: entry.unknown ? text(entry.unknown, 200) : null,
    }));
    const revisionKey = args.revisionKey ? text(args.revisionKey, 200) : '';
    // Save the minutes document through the memo pipeline (create + readback).
    const saved = (await this.saveMemo(item, { topic: `会议纪要：${topic}`, content, source: `会后纪要（事项 ${item.id}${eventId ? `，会议 ${eventId}` : ''}）` })) as { operationId: string; docUrl?: string | null };
    const memoRow = (await this.repos!.memos.get(saved.operationId)) ?? null;
    const generation = { workItemId: item.id, memoId: memoRow?.id ?? saved.operationId, eventId, topic, candidates, revisionKey };
    const id = `min-${hash(JSON.stringify(generation))}`;
    const minutes = await this.gate(`minutes:${id}`, async () => {
      // Legacy versions used random IDs. Preserve their action identities.
      const prior = await this.repos!.minutes.get(id) ?? (!revisionKey ? await this.repos!.minutes.findGeneration(generation) : null);
      const operationId = `minutes.generate:${id}`;
      await this.repos!.operations.begin({ id: operationId, workItemId: item.id, action: 'minutes.generate', params: generation });
      const row = prior ?? await this.repos!.minutes.insert({ id, work_item_id: item.id, event_id: eventId, topic,
        memo_id: memoRow?.id ?? null, doc_url: memoRow?.doc_url ?? saved.docUrl ?? null, candidates, status: 'draft' });
      await this.repos!.operations.update(operationId, { status: 'succeeded', receipt: { minutesId: row.id } });
      return row;
    });
    // The existing memo instruction already covered storing these minutes.
    // Collect only that document as an unpublished local draft. This does
    // not grant the originating Worker access to any local material.
    const draft = this.dbRef.kind === 'sqlite' && memoRow?.doc_id && item.role === 'memo' && !item.skill
      && item.execution_mode !== 'skill' && (item.origin === 'local' || item.origin === 'feishu')
      ? await this.handwriting.collectMeetingMinutes(minutes.id) : null;
    return {
      minutesId: minutes.id,
      ...(draft && { draft }),
      docUrl: minutes.doc_url,
      candidates: minutes.candidates,
      message: `纪要已保存为飞书文档并回读确认；候选行动 ${candidates.length} 项仅列出（带出处），未执行任何行动。需要办理时请在电脑端资料中核对版本并单独确认一项。`,
    };
  }

  /**
   * Execute only the selected, sufficiently-specified candidates (P27; the
   * selection/execution contract the handwriting chain reuses). Idempotent per
   * candidate: repeats return the existing object, unknown outcomes refuse a
   * blind retry.
   */
  private async minutesAdoptActions(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown> {
    const minutes = await this.repos!.minutes.get(String(args.minutesId ?? ''));
    if (!minutes) throw new Error('纪要不存在；请先用 minutes_build 生成。');
    const instruction = text(args.instruction ?? '', 500);
    if (!instruction) throw new Error('执行候选行动需要本人明确的指令依据（instruction）。');
    const wanted = Array.isArray(args.indexes) ? (args.indexes as number[]).map(Number) : [];
    if (wanted.length === 0) throw new Error('需要提供选择的候选编号（indexes[]）。');
    const results = [];
    for (const index of wanted) {
      const candidate = (minutes.candidates ?? []).find((c: { index: number }) => c.index === index);
      if (!candidate) {
        results.push({ index, ok: false, error: `候选 ${index} 不存在。` });
        continue;
      }
      if (candidate.unknown) {
        results.push({ index, ok: false, error: `候选 ${index} 含未知项（${candidate.unknown}），信息不足不执行；请先补齐。` });
        continue;
      }
      try {
        if (candidate.start && candidate.end) {
          // Minutes-scoped idempotency for calendar candidates too: repeated
          // selections from any session return the existing event (P27).
          const operationId = `minutes.action:${minutes.id}:${index}`;
          const created = (await this.calendarWrite(item, 'create', { summary: candidate.summary, start: candidate.start, end: candidate.end, _authorization: { minutesId: minutes.id, index, instruction, sourceQuote: candidate.sourceQuote } }, operationId)) as { eventId?: string; url?: string | null; operationId?: string };
          results.push({ index, ok: true, kind: 'calendar', ...(created as object), minutesId: minutes.id });
        } else {
          // Minutes-scoped idempotency: the stable key is (minutes, index), not
          // the delegating work item, so a repeated selection from any session
          // returns the same task instead of creating a second one (P27).
          const created = await this.taskCreate(item, {
            summary: candidate.summary,
            due: candidate.due ?? undefined,
            _operationId: `minutes.action:${minutes.id}:${index}`,
            _instruction: instruction,
            _authorization: { minutesId: minutes.id, index, sourceQuote: candidate.sourceQuote },
          });
          results.push({ index, ok: true, kind: 'task', ...(created as object) });
        }
      } catch (error) {
        results.push({ index, ok: false, error: (error as Error).message });
      }
    }
    const failed = results.filter(r => !r.ok).length;
    if (failed === 0) await this.repos!.minutes.update(minutes.id, { status: 'actions_taken' });
    return {
      minutesId: minutes.id,
      executed: results.length - failed,
      failed,
      results,
      message: failed === 0
        ? `已按你的选择执行 ${results.length} 项（幂等：重复选择同一编号返回已有对象）。`
        : `执行 ${results.length - failed} 项，${failed} 项未执行（见明细：信息不足/失败逐项列出）；纪要生成不等于行动已执行。`,
    };
  }

  // ---- reviewed-note actions & trusted retrieval (F11) ------------------------

  /**
   * Execute selected candidate actions from an approved note version (P34).
   * Content approval and action authorization stay separate records; the
   * version must be approved AND still match the live document.
   */
  private noteAdoptActions(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown> {
    return this.handwriting.withCurrentMaterial(String(args.noteId ?? ''), () => this.gate(`note-actions:${String(args.noteId ?? '')}`, () => this.adoptNoteActions(item, args)));
  }

  private async adoptNoteActions(item: WorkItemRow, args: Record<string, unknown>, target?: SourceTarget): Promise<unknown> {
    const noteId = String(args.noteId ?? '');
    const note = await this.repos!.notes.getNote(noteId);
    if (!note) throw new Error('笔记不存在。');
    const trust = await this.handwriting.inspectTrust(noteId, String(args.versionId ?? ''));
    const version = trust.version;
    const versionId = version.id;
    const instruction = String(args.instruction ?? '').trim();
    if (!instruction) throw new SourcePreparationError('执行笔记行动需要本人明确的指令依据（instruction）；审核通过不等于行动授权。');
    if (version.status !== 'approved') {
      throw new SourcePreparationError(`只有本人已审核通过的版本才能执行行动（当前 ${version.status}）；请先在飞书审核卡批准具体版本。`);
    }
    const approval = (await this.repos!.notes.decisionsOf(noteId)).find(decision => decision.version_id === versionId && decision.decision === 'approve' && decision.fingerprint === version.fingerprint);
    if (!approval || approval.reviewer_open_id !== this.config!.ownerOpenId) throw new SourcePreparationError('此版本没有当前主人对确切内容的审核凭证；请重新发布并由当前主人审核。');
    // Re-verify the live document still matches the approved fingerprint:
    // edited or unverifiable content never silently becomes execution params.
    if (trust.currentValidity === 'unknown') throw new SourcePreparationError(`无法核验文档当前内容（${trust.reason}）；暂不执行，请稍后再试。`);
    if (trust.currentValidity !== 'matches') {
      throw new SourcePreparationError('文档内容与已审核版本不一致（已修改）；旧批准不覆盖新内容，请先重新发布候选并审核。');
    }
    const derived = noteDerivedContent(version);
    if (derived.derivedStatus === 'needs_rebuild') throw new SourcePreparationError('当前版本的结构化候选尚未重建或缺少同源证明；请重新整理当前文档并审核新候选，不能执行旧版本行动。');
    const candidates = (Array.isArray(derived.candidates) ? derived.candidates : []) as NoteCandidate[];
    const requestedIds = Array.isArray(args.candidateIds) ? args.candidateIds.map(String) : [];
    const wanted = [...new Set(requestedIds.length ? requestedIds.map(id => candidates.findIndex((candidate, index) => (candidate.id ?? `legacy-${version.version}-${index}`) === id)) : Array.isArray(args.indexes) ? (args.indexes as number[]).map(Number) : [])];
    if (wanted.length === 0) throw new SourcePreparationError('需要提供所选 candidateIds 或 indexes。');
    const links = await this.repos!.notes.actionLinks(noteId);
    const results = [];
    for (const index of wanted) {
      let candidate = candidates[index];
      if (!candidate?.summary) {
        results.push({ index, ok: false, error: `候选 ${index} 不存在或无摘要。` });
        continue;
      }
      const candidateId = candidate.id ?? `legacy-${version.version}-${index}`;
      let linked = links.find(link => link.candidate_id === candidateId);
      const operationId = linked?.operation_id ?? noteOperationKey(noteId, version.version, candidateId, index);
      const previous = await this.repos!.operations.get(operationId);
      const unknowns = candidateUnknowns(candidate, index, Array.isArray(derived.unknowns) ? derived.unknowns : []);
      const requestedClarification = Array.isArray(args.clarifications) ? args.clarifications.find((entry: any) => entry?.index === index) as Record<string, any> | undefined : undefined;
      // Once an operation is recorded, its intent is immutable even when the
      // remote acknowledgement arrived before a local projection failed. The
      // action gate also prevents two concurrent clarifications from racing.
      if (previous && requestedClarification && !isDeepStrictEqual(requestedClarification, previous.params.clarification)) {
        results.push({ index, ok: false, error: '该候选已按原澄清记录执行意图，不能在重试中改写；请先按原参数恢复并核对已有对象，再明确修改对象或整理新版本。' });
        continue;
      }
      const clarification = previous ? previous.params.clarification as Record<string, any> | undefined : requestedClarification;
      if (unknowns.length) {
        const resolutions = Array.isArray(clarification?.resolutions) ? clarification.resolutions : [];
        if (!clarification?.resolved?.summary || unknowns.some(unknown => !resolutions.some((r: any) => r?.unknown === unknown && typeof r.answer === 'string' && r.answer.trim()))) {
          results.push({ index, ok: false, error: `候选 ${index} 含未澄清疑点：${unknowns.join('、')}；请提供逐项答案及 resolved 行动字段。` });
          continue;
        }
        const resolved = clarification.resolved;
        candidate = { ...candidate, summary: text(resolved.summary, 500),
          due: resolved.due == null ? undefined : text(resolved.due, 100),
          start: resolved.start == null ? undefined : text(resolved.start, 100),
          end: resolved.end == null ? undefined : text(resolved.end, 100) };
        if (!!candidate.start !== !!candidate.end) { results.push({ index, ok: false, error: '澄清后的时间块需要完整开始和结束时间。' }); continue; }
      }
      const parameters = candidateParameters(candidate);
      const destination = target && candidateDestination(target, this.config!.timeZone);
      const parametersFingerprint = candidateFingerprint(parameters, destination);
      if (target && previous && (previous.params.parametersFingerprint !== parametersFingerprint
          || !previous.params.sourceTarget || !isDeepStrictEqual(previous.params.destination, destination))) {
        throw new Error('已有操作缺少与该授权一致的原目标，请核对原回执。');
      }
      const fixed = target ? { _sourceTarget: previous?.params.sourceTarget ?? target } : {};
      // Upgraded notes may have an operation but no material relationship yet.
      // Recover the link from its original version and grant, never this version.
      if (!linked && previous) {
        try {
          const original = await this.repos!.notes.getVersion(String(previous.params.versionId ?? ''));
          const originalIndex = previous.params.index;
          const originalCandidate = original && noteDerivedContent(original).candidates?.[originalIndex];
          if (!original || original.note_id !== noteId || previous.params.noteId !== noteId || !Number.isInteger(originalIndex)
            || !originalCandidate || (originalCandidate.id ?? `legacy-${original.version}-${originalIndex}`) !== candidateId) {
            throw new Error('原行动缺少一致的资料版本及候选依据；请先核对原回执，不建立新授权。');
          }
          const family = ['calendar.create', 'wecom_calendar.create'].includes(previous.action) ? 'calendar' : 'task';
          const recovered = await this.externalOperations.candidateCreation(operationId, family, { _authorization: { noteId, versionId: original.id, index: originalIndex } });
          if (!recovered) throw new Error('原行动记录已变化，请重新核对。');
          linked = await this.repos!.notes.linkAction({ note_id: noteId, candidate_id: candidateId, operation_id: operationId, version_id: original.id,
            parameters: candidateParameters(previous.params.request ?? { ...originalCandidate, ...previous.params.clarification?.resolved }),
            authorization_record: (previous.params.request?._authorization ?? recovered.args._authorization) as Record<string, unknown> });
        } catch (error) { results.push({ index, candidateId, ok: false, operationId, error: (error as Error).message }); continue; }
      }
      // Cross-version identity only links the object. It does not carry an
      // old grant onto new text, a new sort order, or different parameters.
      if (linked && linked.version_id !== versionId && previous) {
        if (previous.status === 'succeeded') {
          results.push({ index, candidateId, ok: true, reused: true, operationId, receipt: previous.receipt,
            changeProposal: materialFingerprint(linked.parameters) === materialFingerprint(parameters) ? null : { previous: linked.parameters, proposed: parameters },
            message: '此候选已有成功对象；已保留关联。参数变化仅作为建议，需要另行明确授权修改原对象。' });
        } else results.push({ index, candidateId, ok: false, operationId, error: '旧版本行动尚未明确完成；请先按原授权核对或恢复，不以新版本重建对象。' });
        continue;
      }
      // Recovering the same candidate keeps the original grant and entry.
      // Current content, version and owner are still verified above; new wording
      // is a request to recover its receipt, not a replacement authorization.
      const authorization = previous?.params.request?._authorization ?? { noteId, versionId, candidateId, index, instruction: previous?.params.instruction ?? instruction, owner: this.config!.ownerOpenId,
        sourceSessionId: previous?.params.sourceSessionId ?? item.parent_session_id, sourceQuote: candidate.sourceQuote, parametersFingerprint, ...(destination && { destination }), ...(clarification ? { clarification } : {}) };
      try {
        if (!target && !linked) await this.repos!.notes.linkAction({ note_id: noteId, candidate_id: candidateId, operation_id: operationId, version_id: versionId, parameters, authorization_record: authorization });
        if (candidate.start && candidate.end) {
          const created = (await this.calendarWrite(item, 'create', { ...parameters, ...fixed, timeZone: previous?.params.timeZone, _authorization: authorization }, operationId)) as { eventId?: string; url?: string | null };
          results.push({ index, candidateId, ok: true, kind: 'calendar', sourceQuote: candidate.sourceQuote ?? null, ...(created as object) });
        } else {
          const created = await this.taskCreate(item, {
            ...parameters, ...fixed,
            _operationId: operationId,
            _instruction: previous?.params.instruction ?? instruction,
            _authorization: authorization,
          });
          results.push({ index, candidateId, ok: true, kind: 'task', sourceQuote: candidate.sourceQuote ?? null, dueRaw: candidate.due ?? null, ...(created as object) });
        }
      } catch (error) {
        results.push({ index, ok: false, error: (error as Error).message });
      }
    }
    const failed = results.filter(r => !r.ok).length;
    const reused = results.filter(r => r.ok && 'reused' in r && r.reused).length;
    const proposals = results.filter(r => 'changeProposal' in r && r.changeProposal).length;
    return {
      noteId,
      versionId,
      executed: results.length - failed,
      failed, reused, proposals,
      results,
      message: `已处理 ${results.length - failed} 项：${reused} 项返回已有对象，${proposals} 项仅提出参数变更建议；${failed} 项未执行。变更建议需要另行明确授权修改原对象，详见逐项回执。`,
    };
  }

  /**
   * Trusted note retrieval (P35): every reference is re-verified against the
   * live document before it may count as a confirmed fact; changed/unknown/
   * unreviewed states are labeled, never inherited by repetition.
   */
  private async notesSearch(args: Record<string, unknown>): Promise<unknown> {
    const query = args.query ? text(args.query, 200) : '';
    const versions = await this.repos!.notes.versionsWithDecisions(30);
    const items = [];
    for (const row of versions) {
      if (await this.repos!.notes.isLocalMaterial(row.note_id)) continue;
      const content = noteDerivedContent(row);
      const transcript = String(content.transcript ?? '');
      const summary = String(content.summary ?? '');
      if (query && !(`${transcript}${summary}${row.note_id}`.includes(query))) continue;
      let validity: 'matches' | 'changed' | 'unknown' | 'unreviewed' = 'unreviewed';
      let unknownReason: string | null = null;
      try {
        const trust = await this.handwriting.inspectTrust(row.note_id, row.id);
        validity = trust.currentValidity;
        if (validity === 'unknown') unknownReason = trust.reason;
      } catch (error) {
        validity = 'unknown';
        unknownReason = (error as Error).message;
      }
      items.push({
        noteId: row.note_id,
        version: row.version,
        versionId: row.id,
        reviewStatus: row.status,
        reviewedBy: row.reviewer_open_id ?? null,
        reviewedAt: row.decision_at ?? null,
        // matches = 可作为已确认事实引用；其他状态明确不得当作最新事实
        currentValidity: validity,
        ...(unknownReason ? { unknownReason } : {}),
        summary,
        derivedStatus: content.derivedStatus ?? 'ready',
        ...(content.derivedStatus === 'needs_rebuild' ? { missing: '当前版本的摘要/转写/候选尚未重建或缺少同源证明；请查看当前版本文档并重新整理。' } : {}),
        docUrl: row.doc_url,
        candidates: Array.isArray(content.candidates) ? content.candidates : [],
      });
      if (items.length >= 10) break;
    }
    // Tool outputs must be lossless JSON: strip any Date/undefined leakage
    // from raw SQL rows before handing the result to the model.
    const clean = JSON.parse(JSON.stringify({ count: items.length, items }));
    return {
      ...clean,
      message: '引用已按当前文档核验：仅 currentValidity=matches 的已审版本可作为已确认事实；已变更/无法核验/未审核一律明示，不因曾通过而继承。',
    };
  }

  // ---- maintenance: archive, backup, health (F12) -----------------------------

  /**
   * Pre-archive inventory (P37): running work, native schedules on the access
   * session, and PG reminder rules (external Feishu-side reminders) are listed
   * separately — native plans and external reminders never mix.
   */
  async maintenanceArchiveCheck(): Promise<unknown> {
    return this.executions.run(async () => {
      if (!this.repos) throw new Error('业务账本未就绪。');
      const running = await this.repos.workItems.list(UNSETTLED_WORK_STATUSES, 10000);
      // Native schedules are inventoried from our durable plan rows (every
      // schedule the plugin creates is mirrored there with its schedule_id);
      // dsh's own archive gate remains the authoritative blocker.
      const digestPlans = (await this.repos.digests.listPlans()).filter(plan => plan.status === 'active' || plan.schedule_id || plan.lifecycle).map(plan => ({ id: plan.id, kind: plan.kind, status: plan.status, native: plan.schedule_id != null || plan.lifecycle != null }));
      // F45：delegated 行（日程化备份）也列出——归档处置需要看到它们，带渠道标记。
      const reminderRules = (await this.repos.reminders.rulesForArchive())
        .map(rule => ({ id: rule.id, kind: rule.kind, text: rule.text, status: rule.status, calendarChannel: rule.record?.channel ?? null, eventId: rule.record?.event_id ?? null, nextDueAt: rule.record?.type === 'calendar' ? null : isoDate(rule.next_due_at) }));
      const reviewReminders = (await this.repos.reviewReminders.activeAll(50)).map(r => ({ id: r.id, noteId: r.note_id, kind: r.kind, remindAt: new Date(r.remind_at).toISOString() }));
      const outboxPending = (await this.repos.outbox.recent(200)).filter(o => ['pending', 'sending', 'unknown'].includes(o.status)).length;
      const blocking = running.length > 0 || digestPlans.some(p => p.native) || outboxPending > 0;
      return {
        runningWork: running.map(w => ({ id: w.id, title: w.title, role: w.role, status: w.status })),
        nativeSchedules: digestPlans.filter(p => p.native),
        externalPgReminders: { reminderRules, reviewReminders },
        outboxPending,
        blocking,
        message: blocking
          ? '存在运行中事项/原生计划/未确认发送：归档会被原生闸阻止。明确停止请用 archive_execute {confirmStop:true, stopRules:...}；PG 提醒规则默认保留，需明确选择才停止。'
          : '没有运行中事项或未确认发送；原生计划与外部提醒清单如下（空闲但有计划也需明确处置后再归档）。',
      };
    });
  }

  /**
   * Explicit stop-and-prepare for archive (P37): stops workers, disposes native
   * schedules with per-item readback, optionally stops PG reminder rules, and
   * reports partial failures honestly. Without confirmStop nothing happens.
   */
  async maintenanceArchiveExecute(args: Record<string, unknown>): Promise<unknown> {
    return this.executions.run(async () => {
      if (!this.repos) throw new Error('业务账本未就绪。');
      if (args.confirmStop !== true) {
        return { changed: false, message: '未执行任何变更：归档前的停止需要明确确认（confirmStop:true）。用户取消不产生副作用。' };
      }
      const stopRules = args.stopRules === true;
      const failures: string[] = [];
      // 1. Stop running work (user-stopped items never resurrect).
      const running = await this.repos.workItems.list(UNSETTLED_WORK_STATUSES, 10000);
      await this.workLifecycle.stopMany(running.map(item => item.id));
      for (const item of running) {
        await this.inboxLifecycle.cancelTarget(item.child_session_id ?? item.id, '归档前按本人指令停止，补充输入不再续办。');
      }
      // 2. Dispose native schedules with readback. Without the schedule service
      // the mirror must NOT claim disposal — that would be a silent divergence.
      const plans = await this.repos.digests.listPlans();
      let nativeDisposed = 0;
      for (const plan of plans) {
        if (!plan.schedule_id && !plan.lifecycle && plan.status !== 'active') continue;
        const result = await this.digest.plans.stop(plan.id, 'paused');
        if (result.warning) failures.push(`原生计划 ${plan.id} 清理未完成：${result.warning}`);
        else if (plan.schedule_id) nativeDisposed += 1;
      }
      // 3. External PG reminders (both kinds) only when explicitly chosen;
      // only successful stops are counted.
      let rulesStopped = 0;
      if (stopRules) {
        for (const rule of await this.repos.reminders.rulesForArchive()) {
          try {
            const canceled = await this.reminderRouter.cancel({ id: rule.work_item_id ?? 'pa24-system-archive' } as WorkItemRow, rule.id, '本人选择归档时停止整条提醒规则') as { status?: string; message?: string };
            if (canceled.status !== 'stopped') throw new Error(canceled.message ?? '原日历提醒停止状态尚待核验。');
            rulesStopped += 1;
          } catch (error) {
            failures.push(`提醒 ${rule.id} 停止失败：${(error as Error).message}`);
          }
        }
        for (const reminder of await this.repos.reviewReminders.activeAll(50)) {
          try {
            await this.repos.reviewReminders.update(reminder.id, { status: 'canceled' });
            rulesStopped += 1;
          } catch (error) {
            failures.push(`审核催办 ${reminder.id} 停止失败：${(error as Error).message}`);
          }
        }
      }
      // Readback.
      const after = await this.maintenanceArchiveCheck() as { runningWork: unknown[]; nativeSchedules: unknown[]; outboxPending: number; externalPgReminders: { reminderRules: unknown[]; reviewReminders: unknown[] } };
      return {
        stoppedWork: running.length,
        nativeDisposed,
        rulesStopped,
        failures,
        remaining: { running: after.runningWork.length, native: after.nativeSchedules.length, outboxPending: after.outboxPending, reminderRules: after.externalPgReminders.reminderRules, reviewReminders: after.externalPgReminders.reviewReminders },
        message: failures.length
          ? `已执行停止，但 ${failures.length} 项失败（见明细）；未完全清理前不建议归档。`
          : `已停止 ${running.length} 个运行中事项、处置 ${nativeDisposed} 个原生计划${stopRules ? `、停止 ${rulesStopped} 条外部提醒` : '（外部提醒按你的选择保留）'}；恢复后不会自动重建已删计划。`,
      };
    });
  }

  async maintenanceBackupCreate(args: Record<string, unknown>): Promise<unknown> {
    return this.executions.run(() => this.backups.run('create', { ...args, workspaceBinding: args.workspaceBinding ?? this.workspaceBinding, requestId: args.requestId ?? randomUUID() }, String(args.actorSessionId ?? this.localSessionId)));
  }

  async maintenanceBackupVerify(args: Record<string, unknown>): Promise<unknown> {
    return this.executions.run(() => this.backups.run('verify', { ...args, workspaceBinding: args.workspaceBinding ?? this.workspaceBinding, requestId: args.requestId ?? randomUUID() }, String(args.actorSessionId ?? this.localSessionId)));
  }

  /**
   * F24: the handwriting vision route is a config the "route exists" check
   * alone used to bless — a text-only model id must warn loudly instead.
   * Shared by the health report and pa24_connection read so every surface
   * carries the same verdict.
   */
  visionRouteStatus(): { id: string; state: 'ok' | 'warn'; message: string } {
    const route = this.config?.workerModels.handwriting;
    if (!route) {
      return { id: 'vision-route', state: 'warn', message: '未配置 workerModels.handwriting：手写识别不可用（其余能力不受影响，固定提醒继续）' };
    }
    if (!looksLikeVisionModel(route.model)) {
      return { id: 'vision-route', state: 'warn', message: `手写视觉路由 ${route.provider}/${route.model} 疑似非视觉（纯文本）模型——手写识别质量将不可用；请在 AGENTS.md workerModels.handwriting 配置视觉模型（如 GLM-4.5V、Qwen-VL 系列）` };
    }
    return { id: 'vision-route', state: 'ok', message: `手写视觉路由 ${route.provider}/${route.model}` };
  }

  /**
   * Capability health and budget report (P39): readiness plus per-capability
   * state, sync freshness, usage counters, and data-flow disclosure. Secrets
   * never appear; a down dependency is an error, never a silent zero.
   */
  async maintenanceHealth(): Promise<unknown> {
    return this.executions.run(async () => {
      const ready = this.readiness();
      const capabilities: { id: string; state: 'ok' | 'warn' | 'error' | 'info'; message: string; detail?: unknown }[] = [];
      const config = this.config;
      capabilities.push(this.visionRouteStatus());
      // CLI presence + authorization verdict from the last access inspection
      // (on-demand only; no platform calls happen for this report).
      capabilities.push({ id: 'lark-cli', state: this.diagnostics ? (this.diagnostics.auth?.state === 'ok' ? 'ok' : this.diagnostics.auth?.state === 'error' ? 'error' : 'warn') : 'info', message: this.diagnostics ? `最近检查：${this.diagnostics.auth?.message ?? '未见授权结论'}${this.diagnostics.auth?.state === 'unverified' || this.diagnostics.auth?.state === 'error' ? '；请本人在宿主「插件」页的「飞书插件」里重新登录后再检查' : ''}` : '尚未执行接入检查（用 pa24_connection check 发起只读检查）' });
      // Inspect the same per-source observations as the calendar card. This
      // report never probes platforms and cannot certify a live query.
      let calendarState: Awaited<ReturnType<SourceCalendar['all']>> | null = null;
      let calendarError = '';
      if (this.repos && config) {
        try {
          const day = localDay(new Date(), config.timeZone);
          calendarState = await this.sourceCalendar.all({ from: day.from.toISOString(), to: day.to.toISOString() }, false);
        } catch (error) {
          calendarError = (error as Error).message;
        }
      }
      capabilities.push({
        id: 'calendar-sync',
        state: calendarError ? 'error' : calendarState?.complete ? 'ok'
          : calendarState?.sources.some(source => ['failed', 'partial'].includes(source.state)) ? 'warn' : 'info',
        message: calendarError
          ? `日历同步状态读取失败：${calendarError}`
          : calendarState?.complete ? '已保存今日各启用日历的完整范围观察；时间见逐来源证据，需要当前状态时请核验日历'
            : calendarState?.message ?? '尚未执行日历投影同步；请在日程卡核验已登记来源',
        detail: calendarState ? { from: calendarState.from, to: calendarState.to, sources: calendarState.sources } : undefined,
      });
      // F16: wecom channel health mirrors the lark-cli pattern — verdict comes
      // from the last on-demand wecom_check; no platform calls happen here.
      if (config && (config.calendarChannel === 'wecom' || config.todoChannel === 'wecom' || config.notifyChannel === 'wecom')) {
        capabilities.push({
          id: 'wecom-cli',
          state: this.wecomChannels.diagnostics ? (this.wecomChannels.diagnostics.cli.state === 'ok' && this.wecomChannels.diagnostics.identity.state === 'ok' ? 'ok' : 'warn') : 'info',
          message: this.wecomChannels.diagnostics
            ? `最近检查：${this.wecomChannels.diagnostics.cli.state === 'ok' ? 'CLI 可用' : this.wecomChannels.diagnostics.cli.message}；${this.wecomChannels.diagnostics.identity.message}`
            : '企微渠道已启用但尚未执行接入检查（用 pa24_connection action=wecom_check 发起只读检查）',
        });
      }
      // F19: voice engine readiness mirrors the lark-cli pattern — verdict from
      // the last on-demand tts.probe; no subprocess spawns during health.
      if (config && config.tts.engine !== 'none') {
        capabilities.push({
          id: 'tts',
          state: this.ttsProbeCache ? (this.ttsProbeCache.result.ready ? 'ok' : 'warn') : 'info',
          message: this.ttsProbeCache
            ? `语音引擎 ${config.tts.engine}${this.ttsProbeCache.result.ready ? ' 就绪' : `：${this.ttsProbeCache.result.problems.join('；')}`}`
            : `语音引擎 ${config.tts.engine} 已配置（面板「晨报与复盘」里发起只读预检）`,
        });
      }
      // F18: extraLocalTools resolution — configured names that never mounted
      // (missing provider bundle or profile mcp-client entry) surface here
      // instead of failing agent creation.
      if (config && config.extraLocalTools.length > 0) {
        capabilities.push({
          id: 'extra-local-tools',
          state: this.extraToolResolution ? (this.extraToolResolution.filtered.length ? 'warn' : 'ok') : 'info',
          message: this.extraToolResolution
            ? `最近本地会话解析：放行 ${this.extraToolResolution.active.length} 项${this.extraToolResolution.filtered.length ? `；未挂载被过滤：${this.extraToolResolution.filtered.join('、')}` : ''}`
            : '已配置 extraLocalTools 但本地24私助会话尚未创建',
        });
      }
      // F18 WP3: qwennote channel three-state diagnosis (presence inference —
      // mcp-client exposes no status service; no tool is called to diagnose).
      if (config && config.extraLocalTools.some(e => e === QWENNOTE_TOOL_WILDCARD || e.startsWith(QWENNOTE_TOOL_PREFIX))) {
        // F18 fix: the mount signal must come from the agent-resolution snapshot
        // (this.ctx's tool view cannot see the mcp-client layer — different
        // scope; verified on a live reproduction). No snapshot yet = unverified.
        const snapshot = this.extraToolResolution;
        const mounted = (snapshot?.active ?? []).some(n => n.startsWith(QWENNOTE_TOOL_PREFIX));
        if (!snapshot) {
          capabilities.push({ id: 'qwennote-channel', state: 'info', message: '听记通道未验证：本地24私助会话尚未创建（工具挂载以会话解析为准）。' });
        } else {
          const channel = qwennoteChannelState({
            configured: true,
            mounted,
            tokenCache: await this.qwennoteTokenCache(),
          });
          const nextSteps = mounted ? channel.nextSteps : [...channel.nextSteps, '宿主重启后工具注册可能尚未完成；确认工具已挂载后重新打开本地会话，再验证实际读取。'];
          capabilities.push({ id: 'qwennote-channel', state: channel.state, message: channel.message, detail: { nextSteps } });
        }
      }
      const outboxRows = this.repos ? await this.repos.outbox.recent(200) : [];
      const traffic = this.repos ? await this.repos.health.traffic() : { channels: [] };
      const outboxCount = (states: string[]) => traffic.channels.reduce((sum: number, row: any) => sum + (states.includes(row.status) ? Number(row.count) : 0), 0);
      const unknownOps = await this.repos!.maintenance.unknownOperationCount().catch(() => null);
      const latencies = outboxRows.filter(o => o.status === 'sent' && o.sent_at).map(o => new Date(o.sent_at!).getTime() - new Date(o.created_at).getTime()).sort((a, b) => a - b);
      const retryTotals = await this.repos!.maintenance.attemptTotals().catch(() => null);
      const retries = retryTotals ? retryTotals.operations + retryTotals.outbox : null;
      const pct = (p: number) => (latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))] : null);
      // Match the public JSON report: database timestamps must be ISO strings
      // before the host validates and persists the tool result.
      return JSON.parse(JSON.stringify({
        connectionEvidence: this.repos ? await this.connectionHealth.snapshot() : null,
        readiness: ready,
        capabilities,
        usage: {
          since: this.startedAt,
          modelTurns: this.usage.modelRequests,
          notePagesInput: this.usage.notePagesInput,
          noteCrops: this.usage.noteCrops,
          outboxQueued: outboxCount(['pending', 'sending']),
          outboxUnknown: outboxCount(['unknown']),
          operationsUnknown: unknownOps,
          outboxLatencyMs: { p50: pct(0.5), p95: pct(0.95) },
          ledgerRetries: retries,
          quota: '受管模型的持久用量、限额及一次放行见「模型与预算」；此处仅为本 Host 观测。',
          note: '模型/笔记投入自本 Host 启动累计（重启清零）；发送队列与未知计数覆盖完整账本，各渠道明细另列；延迟仅抽样最近 200 条。ledgerRetries 来自账本，费用口径取决于模型计费。',
        },
        dataFlow: {
          modelInput: '笔记原稿图片与转写文本会作为模型输入发送到所配置的 dsh 模型路由；账本与面板不外发。',
          extraLogs: 'dsh 原生会话日志保存于 $DSH_HOME/sessions；24PA 不额外上传。Host 级日志开关影响同 Host 全部会话。',
          retention: 'PG 账本与工作区文件长期保留；备份按部署者执行的维护动作清理。',
          secrets: '诊断与备份仅含凭据引用名（环境变量名），凭据值不进入任何输出。',
        },
        degraded: {
          modelDown: '模型不可用影响需要模型的步骤；已有结果保存与原生日历提醒按各自机制继续。',
          pgDown: '业务账本不可用时停止接纳/写入相关业务并保留可恢复状态。',
          offlineAlert: '完全离线告警依赖独立服务器监控（声明边界）。',
        },
      }));
    });
  }

  /** F19（spec 2.3）：语音引擎只读预检（面板按需触发；结果缓存供健康面与快照展示）。 */
  async ttsProbe(): Promise<unknown> {
    return this.executions.run(async () => {
      if (!this.config) throw new Error('尚未绑定工作区。');
      const result = await probeTts(this.config.tts, this.secretEnv());
      this.ttsProbeCache = { at: nowIso(), result };
      return { ...result, voice: this.config.tts.voice, voices: VOLC_TTS_VOICES };
    });
  }

  /** F19（spec 2.3）：入队一条测试语音，经真实引擎合成后送达主人飞书。 */
  async ttsTestSend(): Promise<unknown> {
    return this.executions.run(async () => {
      if (!this.config || !this.repos) throw new Error('尚未绑定工作区。');
      if (this.config.tts.engine === 'none') throw new Error('未配置 TTS 引擎：请先在「接入与设置 → 参数配置 → 语音 TTS」选择引擎。');
      if (this.config.notifyChannel === 'wecom') throw new Error('通知通道为企微，暂不支持语音（wecom 语音 parity 后置）。');
      if (!this.config.ownerOpenId) throw new Error('尚未绑定主人飞书身份（ownerOpenId）。');
      // 「二十四私助」为口播形态：TTS 朗读数字串不如汉字自然（研究第六节实测口径）。
      const text = '主人你好，这是二十四私助的语音测试。听到这条消息，说明语音投递链路已经打通。';
      const dedupKey = `tts-test:${randomUUID().slice(0, 8)}`;
      await this.repos.outbox.enqueue({
        dedupKey,
        channel: 'feishu',
        target: this.config.ownerOpenId,
        kind: 'audio',
        content: { text },
      });
      return { queued: true, dedupKey, message: '测试语音已入发送队列，稍后送达主人飞书。' };
    });
  }

  async notesTool(args: Record<string, unknown>, agent: DshAgent): Promise<unknown> {
    return this.executions.run(async () => {
      const action = String(args.action ?? '');
      const role = this.roleFor(agent);
      if (role !== 'local-robot' && role !== 'feishu-access') throw new Error('资料操作只向绑定工作区的24私助会话开放。');
      let noteId = String(args.noteId ?? '');
      if (action === 'remind_control' && args.reminderId && this.dbRef.kind === 'sqlite') {
        const reminder = await this.repos!.reviewReminders.get(String(args.reminderId));
        if (!reminder || (noteId && noteId !== reminder.note_id)) throw new Error('提醒不存在。');
        noteId = reminder.note_id;
      }
      if (this.dbRef.kind === 'sqlite' && role !== 'local-robot') {
        if (action === 'queue') {
          const queue = await this.reviewQueue() as { items: { noteId: string }[] };
          const items = [];
          for (const item of queue.items) if (!await this.repos!.notes.isLocalMaterial(item.noteId)) items.push(item);
          return { items, count: items.length };
        }
        if (action === 'import_minutes' || await this.repos!.notes.isLocalMaterial(noteId))
          throw new Error('听记资料只能由本地工作区本人会话核对。');
      }
      if (noteId && action !== 'import_minutes') await this.checkMaterialAccess(noteId, ['publish_draft', 'republish', 'remind'].includes(action));
      if (['detail', 'save_draft', 'publish_draft', 'resend', 'import_minutes', 'adopt_actions'].includes(action)) {
        if (action === 'detail') return this.handwriting.materialDetail(String(args.noteId ?? ''), args.versionId ? String(args.versionId) : undefined);
        if (action === 'import_minutes') {
          if (!this.config?.extraLocalTools.some(name => name.startsWith('mcp__qwennote__'))) throw new Error('当前工作区没有放行听记工具，请先在本地配置并实际读取资料。');
          return this.handwriting.importMinutes(args, agent, this.qwenAccess());
        }
        return this.materialMutation({ ...args, action }, agent);
      }
      const result = await this.handwriting.notesTool(args, agent);
      if (this.dbRef.kind === 'sqlite' && (!action || action === 'list')) {
        const local = role === 'local-robot';
        const hidden = await this.repos!.notes.hiddenMaterials(async source => local && await this.mayReadMaterial(source));
        return { notes: (result as { notes: { noteId: string }[] }).notes.filter(note => !hidden.includes(note.noteId)) };
      }
      return result;
    });
  }

  private qwenAccess() {
    const profile = this.ctx.get('profileContext') as ProfileContextService | null;
    const allowed = this.config?.extraLocalTools ?? [], active = this.extraToolResolution?.active;
    if (this.config?.storage === 'postgres') {
      const tools = (active ?? []).filter(name => name.startsWith('mcp__qwennote__') && (allowed.includes('mcp__qwennote__*') || allowed.includes(name)));
      return { tools: tools.map(name => ({ name, parameters: {} })),
        configuration: hash(JSON.stringify([this.workspace?.id, this.config?.ownerOpenId, allowed, active])) };
    }
    const configuration = materialFingerprint([this.workspace?.id, this.backupWorkspaceId,
      this.config?.ownerOpenId, profile?.name, profile?.dir, allowed, active]);
    let tools: import('./host.js').ToolDefinition[];
    try { tools = ((this.ctx.get('tools') as DshContext['tools'] | null) ?? this.ctx.tools).getAll?.() ?? []; } catch { tools = []; }
    return qwenAccess(tools, active, allowed, configuration);
  }

  async minutesSnapshot(): Promise<unknown> {
    if (!this.repos || !this.config) throw new Error('尚未绑定工作区。');
    const requested = this.config.extraLocalTools.filter(name => name.startsWith('mcp__qwennote__'));
    const access = this.qwenAccess(), tools = access.tools.map(({ name }) => ({ name }));
    const lastRead = await this.repos.notes.latestReadEvidence(access);
    return { workspaceBinding: this.workspaceBinding, configured: requested.length > 0, mounted: requested.length && !this.extraToolResolution ? null : tools.length > 0,
      tools, authorization: tools.length ? 'mounted' : 'unknown', lastRead,
      message: '挂载和指定资料的实际读取分别记录。普通刷新不访问听记，读取结果仅代表当次请求。' };
  }

  private async mayReadMaterial(source: MaterialSource) {
    if (source.kind === 'qwennote') return this.repos!.notes.qwenSourceAllowed(source, this.qwenAccess());
    return source.kind === 'handwriting' || (source.kind === 'meeting-minutes' && !!source.ownerOpenId && source.ownerOpenId === this.config!.ownerOpenId);
  }

  private async checkMaterialAccess(noteId: string, writing = false) {
    const material = await this.repos!.notes.material(noteId);
    if (this.dbRef.kind === 'sqlite' && noteId) {
      const origin = (await this.repos!.notes.getNote(noteId))?.origin;
      if ((origin === 'qwennote' || origin === 'meeting-minutes') && origin !== material?.source?.kind)
        throw new Error('本地原资料缺少来源证明，请先核对。');
    }
    if (material && this.dbRef.kind === 'sqlite') {
      if (!await this.mayReadMaterial(material.source)) throw new Error('原资料的来源、账号或读取凭证已失效，请在本地重新核对。');
      if (writing) await assertMeetingSource({ ...await this.ontologyWorkspace(), registry: this.sourceRegistry }, material.source);
    }
    return material;
  }

  async materialSnapshot(input: Record<string, unknown>): Promise<unknown> {
    return this.executions.run(() => this.materialView(input));
  }

  private async materialView(input: Record<string, unknown>): Promise<unknown> {
    this.assertWorkspaceBinding(typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null);
    if (!this.repos) throw new Error('业务账本未就绪。');
    const kind = String(input.kind ?? 'list');
    if (kind === 'detail') {
      const noteId = String(input.noteId ?? ''), versionId = input.versionId ? String(input.versionId) : undefined;
      return this.handwriting.withCurrentMaterial(noteId, async () => {
        const material = await this.checkMaterialAccess(noteId);
        const detail = await this.handwriting.materialDetail(noteId, versionId);
        if (this.dbRef.kind !== 'sqlite') return { workspaceBinding: this.workspaceBinding, ...detail, legacyActions: true };
        const context = await this.ontologyWorkspace();
        const version = detail.selected && await context.repos.notes.getVersion(detail.selected.id);
        const meetingContext = { ...context, registry: this.sourceRegistry, canRead: (source: MaterialSource) => this.mayReadMaterial(source) };
        const pages = detail.pages.some(page => page.status === 'saved');
        const frozenMeeting = version ? await meetingDetail(meetingContext, material, version.content.materialSource ?? null, pages) : null;
        const meeting = await meetingDetail(meetingContext, material, undefined, pages);
        const candidates = version ? await materialCandidates(context.repos, context.owner,
          { workspaceId: context.workspaceId, kind: 'noteVersion', id: version.id, noteId }, this.candidateSources()) : [];
        return { workspaceBinding: this.workspaceBinding, ...detail, meeting, frozenMeeting, candidates };
      });
    }
    if (kind === 'original') {
      const noteId = String(input.noteId ?? '');
      await this.checkMaterialAccess(noteId);
      return { workspaceBinding: this.workspaceBinding, ...await this.handwriting.original(noteId, Number(input.pageNo)) as object };
    }
    const limit = Number(input.limit ?? 20), offset = Number(input.offset ?? 0);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) throw new Error('资料分页参数无效。');
    const result = await this.repos.notes.materialList({ query: input.query ? text(input.query, 300) : undefined,
      status: input.status ? String(input.status) : undefined, limit, offset },
      this.dbRef.kind === 'sqlite' ? source => this.mayReadMaterial(source) : undefined);
    return { workspaceBinding: this.workspaceBinding, ...result, items: result.items.map(row => ({ id: row.id, title: row.title, status: row.status, origin: row.origin, pages: row.pages,
      updatedAt: row.updated_at, draftRevision: row.material?.revision ?? 0, sourceKind: row.material?.source.kind ?? 'handwriting', materialType: row.material?.source.type ?? 'images',
      latest: row.latest ? { id: row.latest.id, version: row.latest.version, status: row.latest.status, docUrl: row.latest.doc_url, verifiedAt: row.latest.verified_at, verifyResult: row.latest.verify_result } : null })) };
  }

  private async ontologyWorkspace() {
    const workspaceId = this.backupWorkspaceId, owner = this.config?.ownerOpenId;
    // Local demo workspaces can have an empty platform owner. Still require an exact match
    // with their own ledger and let only the authenticated local work handler confirm a plan.
    if (!workspaceId || owner === undefined || (!owner && this.config?.mode !== 'demo') || !this.repos)
      throw new Error('请先绑定工作区和主人。');
    await checkLedger(this.dbRef, workspaceId, owner);
    return { workspaceId, owner, repos: this.repos };
  }

  private async confirmPlanningObject(args: Record<string, unknown>, item: WorkItemRow) {
    if (this.dbRef.kind !== 'sqlite') return this.workPlanning.confirmPlan(args, item);
    const { workspaceId } = await this.ontologyWorkspace();
    const { planId } = this.workPlanning.identity(args.date, args.timeZone);
    if (item.role !== 'calendar' || item.execution_mode === 'skill') throw new Error('只有交互式日程 Worker 可以采纳安排。');
    return actOnObject({ workspaceId, role: item.role, run: (ref, params) => this.workPlanning.confirmPlan(params, item, ref.id) },
      'confirmPlan', { workspaceId, kind: 'plan', id: planId, version: args.expectedRevision }, args);
  }

  private candidateSources(): CandidateSources {
    return { registry: this.sourceRegistry, timeZone: this.config!.timeZone,
      bind: parameters => parameters.start ? this.sourceCalendarWrites.target(parameters) : this.sourceTodoWrites.target(parameters) };
  }

  private async ontologyRead(input: unknown): Promise<ObjectView> {
    const { workspaceId, owner, repos } = await this.ontologyWorkspace();
    return readObject(workspaceId, input, async (ref: ObjectRef) => {
      if (['focus', 'plan', 'acceptedPlan', 'planItem', 'review'].includes(ref.kind)) {
        const view = await readPlanningObject(repos, ref);
        await assertPlanningAccess(repos, view, this.sourceRegistry);
        return view;
      }
      if (['noteVersion', 'reviewDecision', 'candidateAction', 'actionAuthorization'].includes(ref.kind)) {
        const version = await repos.notes.getVersion(ref.kind === 'noteVersion' ? ref.id : String(ref.versionId ?? ''));
        if (version) await this.checkMaterialAccess(version.note_id);
        return readNoteObject(repos, owner, ref, this.candidateSources());
      }
      if (ref.kind === 'memory') return readMemoryObject(this.memory!, ref);
      return readLedgerObject({ repos, db: this.dbRef, owner, registry: this.sourceRegistry, legacy: item => this.legacyEvidence(item) }, ref);
    });
  }

  async ontologyDesktop(input: Record<string, unknown>) {
    return this.executions.run(async () => {
      const binding = typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null;
      this.assertWorkspaceBinding(binding);
      if (input.type === 'ontology.read') return this.ontologyRead(input.ref);
      const { workspaceId, owner, repos } = await this.ontologyWorkspace();
      if (input.type === 'ontology.catalog') return ontologyCatalog(workspaceId);
      if (input.type === 'ontology.act' && typeof input.action === 'string' && Object.hasOwn(panelSourceActions, input.action)) {
        if (!fields(input.params)) throw new Error('请指定核对范围。');
        return this.panelSource(input.params, input.action as keyof typeof panelSourceActions, { ref: input.ref });
      }
      if (input.type === 'ontology.act' && owner) {
        return actOnObject({ workspaceId, role: 'local-panel',
          run: (ref, params) => this.handwriting.withCurrentMaterial(ref.noteId!, async () => {
            await this.checkMaterialAccess(ref.noteId!, true);
            return executeCandidate(repos, owner, ref, params,
              (change, target) => this.panelMaterial(change, target),
              async (noteId, versionId) => {
                if ((await this.handwriting.inspectTrust(noteId, versionId)).currentValidity !== 'matches')
                  throw new Error('原文版本已变更或无法核验。');
              }, this.candidateSources());
          }),
        }, input.action, input.ref, input.params);
      }
      throw new Error('未知对象操作。');
    });
  }

  async changeMaterial(input: Record<string, unknown>): Promise<unknown> {
    return this.executions.run(async () => {
      this.assertWorkspaceBinding(typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null);
      const action = String(input.action ?? ''), noteId = String(input.noteId ?? '');
      await this.checkMaterialAccess(noteId, ['publish_draft', 'check_target'].includes(action));
      if (action === 'link_meeting') {
        return this.handwriting.linkMeeting(noteId, Number(input.expectedRevision),
          { ...await this.ontologyWorkspace(), registry: this.sourceRegistry }, input);
      }
      if (action === 'save_draft') return this.handwriting.saveDraft(noteId, Number(input.expectedRevision), input.draft, 'local-panel');
      if (action === 'verify') return this.handwriting.verifyNote(noteId);
      if (action === 'resend') return this.handwriting.resendReview(noteId, String(input.versionId ?? ''), text(input.requestId, 200));
      if (action === 'check_target') {
        const { workspaceId, owner, repos } = await this.ontologyWorkspace();
        const candidate = await readNoteObject(repos, owner, { workspaceId, kind: 'candidateAction',
          id: String(input.candidateId ?? ''), noteId, versionId: String(input.versionId ?? '') }, this.candidateSources());
        if (!candidate.facts.needsTargetCheck && !candidate.facts.executable) throw new Error('请先审核当前版本并补齐候选资料。');
        await this.candidateSources().bind(candidate.facts.parameters as Record<string, unknown>);
        return { checked: true };
      }
      if (action === 'adopt_actions' && this.dbRef.kind === 'sqlite') throw new Error('请在电脑端资料中单独确认当前版本的一项行动和办理位置。');
      return this.panelMaterial(input);
    });
  }

  private async panelMaterial(input: Record<string, unknown>, target?: SourceTarget) {
    const id = await this.openLocalSession();
    const resolved = await this.ctx.sessionController.resolveAgent(id);
    if ('error' in resolved) throw resolved.error;
    if (this.roleFor(resolved.agent) !== 'local-robot') throw new Error('请在绑定工作区的本地管理入口办理。');
    return this.materialMutation(input, resolved.agent, target);
  }

  private async materialMutation(input: Record<string, unknown>, agent: DshAgent, target?: SourceTarget): Promise<unknown> {
    if (String(input.action) === 'adopt_actions' && !target && this.dbRef.kind === 'sqlite') throw new Error('请在电脑端资料中单独确认当前版本的一项行动和办理位置。');
    if (!['local-robot', 'feishu-access'].includes(this.roleFor(agent) ?? '')) throw new Error('资料操作需要当前工作区的24私助会话。');
    const action = String(input.action ?? ''), noteId = String(input.noteId ?? '');
    if (action === 'save_draft') return this.handwriting.saveDraft(noteId, Number(input.expectedRevision), input.draft, agent.id);
    if (action === 'resend') return this.handwriting.resendReview(noteId, String(input.versionId ?? ''), text(input.requestId, 200));
    if (!['publish_draft', 'adopt_actions'].includes(action)) throw new Error('未知资料操作。');
    const instruction = text(input.instruction, 2000).trim(), requestId = text(input.requestId, 200).trim();
    if (!instruction || !requestId) throw new Error('发布或执行行动需要明确指令和唯一请求标识。');
    const destination = target && candidateDestination(target, this.config!.timeZone);
    const intent = JSON.stringify({ action, noteId, destination, expectedRevision: input.expectedRevision, versionId: input.versionId, candidateIds: input.candidateIds, indexes: input.indexes, clarifications: input.clarifications, instruction });
    const id = `pa24-material-${hash(`${agent.id}:${requestId}`)}`;
    return this.gate(`material-action:${id}`, async () => {
      let item = await this.repos!.workItems.get(id);
      if (item && item.instruction !== intent) throw new Error('请求标识已绑定其他资料操作，请重新核对后提交。');
      if (!item) item = await this.repos!.workItems.insert({ id, title: `${action === 'publish_draft' ? '发布资料' : '执行资料候选'} ${noteId}`, role: 'handwriting', instruction: intent,
        origin: agent.id === this.accessSessionId ? 'feishu' : 'local', parent_session_id: agent.id, delivery: agent.id === this.accessSessionId ? `feishu:${this.config!.ownerOpenId}` : `local:${agent.id}`, status: 'running' });
      if (['completed', 'failed'].includes(item.status) && item.result_ref?.materialResult) return item.result_ref.materialResult;
      if (['failed', 'needs_reconciliation'].includes(item.status)) throw new Error(item.progress || '原资料操作已经失败或中断，请核对后以新请求明确重试。');
      const run = await this.repos!.workerRuns.beginMaterial(item, { path: this.workspace!.path, id: this.workspace!.id }, action);
      let outcome: unknown;
      try {
        outcome = action === 'publish_draft' ? await this.handwriting.publishDraft(item, noteId, Number(input.expectedRevision))
          : target ? await this.adoptNoteActions(item, input, target) : await this.noteAdoptActions(item, input);
      } catch (error) {
        await this.repos!.workerRuns.finishMaterial(id, (error as Error).message, { message: (error as Error).message }, true);
        throw error;
      }
      const result = { ...outcome as object, workId: id, runId: run.id };
      const failed = Number((result as { failed?: number }).failed ?? 0);
      await this.repos!.workerRuns.finishMaterial(id, failed ? `${failed} 项候选未执行，详见逐项结果` : '资料操作已完成，详见逐项结果', result);
      return result;
    });
  }

  /** Assert the Feishu transport is live; every note write path needs it. */
  private assertFeishuLive(context: string): void {
    if (this.config?.mode !== 'feishu' || !this.transport) throw new Error(`${context}：需要 feishu 模式与已启动的飞书连接。`);
  }

  private noteVerifyTick(): void {
    if (this.noteVerifying || this.closed) return;
    this.noteVerifying = true;
    void this.pollPendingNotes()
      .catch(() => { })
      .finally(() => {
        this.noteVerifying = false;
      });
  }

  /** Verify up to 5 pending-review versions now; returns how many were checked. */
  async pollPendingNotes(): Promise<number> {
    return this.executions.run(async () => {
      if (!this.repos || !this.config || this.config.mode !== 'feishu' || !this.transport) return 0;
      const versions = await this.repos.notes.pendingReviewVersions(5);
      await Promise.all(versions.map(version => this.handwriting.verifyNote(version.note_id).catch(() => { })));
      return versions.length;
    });
  }

  private reviewReminderTick(): void {
    if (this.reviewReminding || this.closed) return;
    this.reviewReminding = true;
    void this.dispatchReviewReminders()
      .catch(() => { })
      .finally(() => {
        this.reviewReminding = false;
      });
  }

  /**
   * Send due review nagging (P33): every reminder re-checks its version is
   * still pending review (old versions never nag), reuses the quiet-hours
   * hold, and sends through the durable outbox. once → done; daily advances
   * with a 6h floor and a 3/day cap.
   */
  async dispatchReviewReminders(): Promise<number> {
    return this.executions.run(async () => {
      if (!this.repos || !this.config || this.config.mode !== 'feishu' || !this.config.ownerOpenId) return 0;
      const repos = this.repos;
      const due = await repos.reviewReminders.claimDue(new Date(), 10);
      let sent = 0;
      for (const row of due) {
        const version = await repos.notes.getVersion(row.version_id);
        if (!version || version.note_id !== row.note_id || version.status !== 'pending_review') {
          await repos.reviewReminders.update(row.id, { status: 'canceled' });
          continue;
        }
        const silentUntil = await this.silencePolicy.silentUntil();
        const silent = silentUntil && silentUntil.getTime() > Date.now();
        const flowParams = silent ? {} : await this.skillCatalog.params('handwriting-review-flow');
        const template = typeof flowParams.pendingRemindTemplate === 'string' && flowParams.pendingRemindTemplate.includes('{noteId}')
          ? flowParams.pendingRemindTemplate
          : DEFAULT_PENDING_REMIND_TEMPLATE.pendingRemindTemplate;
        // Resolve any external delivery target before opening the ledger transaction.
        const notification = silent ? null : await this.ownerNotification(
          `noteremind:${row.id}:${row.sent_count + 1}`,
          template.replaceAll('{noteId}', row.note_id)
            .replaceAll('{version}', String(version.version))
            .replaceAll('{docPart}', version.doc_url ? `（${version.doc_url}）` : ''));
        const enqueue = async () => {
          const reminder = await repos.reviewReminders.get(row.id);
          if (!reminder || reminder.status !== 'pending' || reminder.sent_count !== row.sent_count
            || reminder.note_id !== row.note_id || reminder.version_id !== row.version_id
            || reminder.remind_at.getTime() > Date.now()) return false;
          if (this.dbRef.kind === 'sqlite') {
            const latest = await repos.notes.latestVersion(row.note_id);
            const material = await repos.notes.material(row.note_id);
            if (!latest || latest.id !== version.id || latest.status !== 'pending_review'
              || latest.doc_url !== version.doc_url || !matchesMaterialRevision(latest, material)) {
              await repos.reviewReminders.update(row.id, { status: 'canceled' });
              return false;
            }
            try { await this.checkMaterialAccess(row.note_id, true); }
            catch {
              await repos.reviewReminders.update(row.id, { status: 'paused' });
              return false;
            }
          }
          if (silent && silentUntil) {
            await repos.reviewReminders.update(row.id, { remind_at: silentUntil });
            return false;
          }
          if (!notification) return false;
          await repos.outbox.enqueue(notification);
          const sentCount = row.sent_count + 1;
          const next = advanceReminder(row.kind === 'daily' ? 'daily' : 'once', sentCount, Date.now());
          await repos.reviewReminders.update(row.id, {
            status: next.status,
            ...(next.remindAt ? { remind_at: next.remindAt } : {}),
            sent_count: sentCount,
            last_sent_at: new Date(),
          });
          return true;
        };
        const queued = this.dbRef.kind === 'sqlite'
          ? await this.handwriting.withCurrentMaterial(row.note_id, () => this.dbRef.withTransaction(enqueue))
          : await enqueue();
        if (queued) sent += 1;
      }
      return sent;
    });
  }

  /** Maintenance surface (P37/P38/P39) — local 24私助 session only for mutations. */
  async maintenanceTool(args: Record<string, unknown>, agent: DshAgent): Promise<unknown> {
    return this.executions.run(async () => {
      const role = this.roleFor(agent);
      const action = String(args.action ?? '');
      if (['archive_check', 'health'].includes(action)) {
        if (action === 'archive_check') return this.maintenanceArchiveCheck();
        return this.maintenanceHealth();
      }
      if (role !== 'local-robot') throw new Error('归档执行、备份与恢复操作只在 dsh 的24私助本地会话进行。');
      if (action === 'archive_execute') return this.maintenanceArchiveExecute(args);
      if (action === 'backup_create') return this.maintenanceBackupCreate({ ...args, actorSessionId: agent.id });
      if (action === 'backup_verify') return this.maintenanceBackupVerify({ ...args, actorSessionId: agent.id });
      if (action === 'backup_list') return this.backups.list({ ...args, workspaceBinding: this.workspaceBinding });
      if (action === 'backup_detail') return this.backups.detail({ ...args, workspaceBinding: this.workspaceBinding });
      if (action === 'backup_preview') return this.backups.preview({ ...args, workspaceBinding: this.workspaceBinding });
      if (action === 'backup_restore_check') return this.backups.run('restore_check', { ...args, workspaceBinding: this.workspaceBinding }, agent.id);
      throw new Error('未知维护操作。');
    });
  }

  /** Review queue and read-only decision history for the Lead tool and the panel (P33). */
  async reviewQueue(): Promise<unknown> {
    return this.executions.run(async () => {
      if (!this.repos) throw new Error('业务账本未就绪。');
      const hidden = await this.repos.notes.hiddenMaterials(this.dbRef.kind === 'sqlite' ? source => this.mayReadMaterial(source) : undefined);
      const queue = (await this.repos.notes.reviewQueue()).filter(row => !hidden.includes(row.id));
      const counts = await this.repos.notes.materialCounts(hidden);
      const reminders = await this.repos.reviewReminders.activeAll();
      const history = (await this.repos.notes.versionsWithDecisions(30)).filter(row => !hidden.includes(row.note_id));
      return {
        count: (counts.awaiting_review ?? 0) + (counts.needs_rereview ?? 0) + (counts.returned ?? 0),
        counts,
        items: queue.map(note => ({
          noteId: note.id,
          noteStatus: note.status,
          title: note.title,
          pages: note.pages,
          latestVersion: note.latest
            ? {
              version: note.latest.version,
              status: note.latest.status,
              docUrl: note.latest.doc_url,
              fingerprint: note.latest.fingerprint.slice(0, 12) + '…',
              verifiedAt: isoDate(note.latest.verified_at),
              verifyResult: note.latest.verify_result,
            }
            : null,
          reminders: reminders
            .filter(r => r.note_id === note.id)
            .map(r => ({ id: r.id, kind: r.kind, status: r.status, remindAt: new Date(r.remind_at).toISOString(), sent: r.sent_count })),
        })),
        history: history.map(row => {
          const derived = noteDerivedContent(row);
          return {
            noteId: row.note_id,
            title: row.title ?? row.note_id,
            version: row.version,
            status: row.status,
            decision: row.decision ?? null,
            summary: String(derived.summary ?? ''),
            derivedStatus: derived.derivedStatus,
            docUrl: row.doc_url ?? null,
            fingerprint: String(row.fingerprint ?? '').slice(0, 12) + '…',
            decidedAt: isoDate(row.decision_at ?? row.decided_at),
            verifiedAt: isoDate(row.verified_at),
            verifyResult: row.verify_result ?? null,
            createdAt: isoDate(row.created_at),
          };
        }),
      };
    });
  }

  // ---- outbox worker --------------------------------------------------------

  private kickOutbox(): void {
    if (this.outboxSending || this.closed) return;
    this.outboxSending = true;
    void this.executions.detached(() => this.sendOutbox()).catch(() => { }).finally(() => {
      this.outboxSending = false;
    });
  }

  /** The delivery module owns durable receipts, retries and reply routing. */
  async sendOutbox(): Promise<void> {
    return this.executions.run(async () => {
      if (this.repos) await this.outboxDelivery.drain();
    });
  }

  // ---- diagnostics & readiness ---------------------------------------------

  private connectionVersion(): string {
    return hash(JSON.stringify([this.sourceHash, this.config?.larkProfile, this.config?.ownerOpenId,
      this.transportIdentity(this.config, this.secretStore), this.cliPath('lark'), this.cliPath('wecom'), resolveVersions()]));
  }

  sanitizeDiagnostic<T>(value: T): T {
    return redactDiagnostic(value, ['feishuAppSecret', 'pgDsn', 'volcTtsKey'].map(key => this.secretValue(key as SecretKey)));
  }

  private async recordConnectionEvidence(scope: string, message: string, detail: unknown): Promise<void> {
    if (!this.repos) return;
    // Observation failure must not erase a previously saved platform receipt.
    await this.repos.health.save({ scope, state: 'verified', configVersion: this.connectionVersion(), checkedAt: nowIso(),
      coverage: '当前生效配置的一次实际平台事件；完整历史计数另列', message, impact: '只证明这次事件覆盖的链路，不证明所有能力。',
      nextSteps: [], detail }).catch(error => console.warn(`[pa24] 接入证据未保存：${(error as Error).message}`));
  }

  private installationComponents() {
    const supply = (id: VendorCli) => {
      const item = this.findCli(id);
      return item instanceof CliUnavailableError ? 'missing' : item.source;
    };
    return inspectComponents(this.ctx, { feishu: supply('lark'), wecom: supply('wecom') });
  }

  /** The installation panel also runs before a workspace is bound. It may only inspect the current instance. */
  installation(binding: unknown) {
    return this.executions.read(async () => {
      if (binding !== this.workspaceBinding) throw new Error('工作区已切换，请刷新后重新选择。');
      const setupState = this.setupState;
      const originalPath = setupState === 'recovery' ? (await this.readSavedWorkspace().catch(() => null))?.path ?? null : null;
      const active = this.db?.kind === 'sqlite' && this.repos ? await Promise.all([
        this.repos.health.impacts(), this.repos.health.unsettledWrites(), this.repos.skillRuns.hasUnsettled(),
      ]).then(([impact, writes, skills]) => ({ work: impact.work, outbox: impact.outbox, writes, skills })) : null;
      const components = await this.installationComponents();
      return { workspaceBinding: this.workspaceBinding, setupState, originalPath, active, components,
        ...installationHost(this.ctx), checkedAt: nowIso() };
    });
  }

  private readonly applicationSamples = new ApplicationSamples();

  applicationSample(input: Record<string, unknown>, signal: AbortSignal) {
    return this.executions.read(async () => {
      const binding = this.workspaceBinding, sessionId = this.localSessionId, workspaceId = this.backupWorkspaceId;
      if (!binding || input.workspaceBinding !== binding || !sessionId || !workspaceId || !this.repos || !this.config
        || this.db?.kind !== 'sqlite' || input.configVersion !== this.connectionVersion()) return { state: 'stale' };
      const resolved = await this.ctx.sessionController.resolveAgent(sessionId);
      if ('error' in resolved) return { state: 'unavailable' };
      const owner = this.config.ownerOpenId, workspace = this.workspace;
      const sameSession = () => !this.closed && this.workspaceBinding === binding && this.localSessionId === sessionId
        && this.backupWorkspaceId === workspaceId && this.config?.ownerOpenId === owner && this.connectionVersion() === input.configVersion;
      const current = (agent: DshAgent) => sameSession() && agent.id === sessionId && this.roleFor(agent) === 'local-robot';
      const control = AbortSignal.any([signal, this.lifetime.signal, AbortSignal.timeout(45000)]);
      const check = () => this.applicationSamples.check(input, { binding, sessionId, current, ctx: this.ctx, version: this.connectionVersion(),
        allowed: this.config!.extraLocalTools, active: this.extraToolResolution?.active ?? [], health: this.repos!.health,
        owner: this.config!.ownerOpenId }, resolved.agent, control);
      if (input.cancel === true) return check();
      if (input.restore === true || !current(resolved.agent)) {
        // A draft can predate DSH reclaiming the blank session. Its owner,
        // directory, session and original step must still match before we
        // even offer to restore its preset. This path never reads a file.
        return this.gate('local-session-open', () => this.gate('desktop:' + sessionId, async () => {
          if (!workspace || !sameSession() || current(resolved.agent)) return { state: 'stale' };
          const active = () => sameSession() && resolved.agent.id === sessionId && sessionId !== this.accessSessionId
            && !this.weixin.remote(sessionId) && !this.workItemByChild.has(sessionId);
          if (!active()) return { state: 'sessionBlocked' };
          const saved = await this.repos!.workspaceState.get(workspace.statePath);
          if (saved?.local_session_id !== sessionId || saved.feishu_session_id === sessionId) return { state: 'sessionBlocked' };
          const state = await desktopRead({ workspaceId, sessionId, owner, db: this.dbRef,
            active: () => { if (!active()) throw new Error('请回到原工作区重新核对。'); } });
          if (input.goalId !== undefined) goalStep(state.items, input.goalId, input.app === 'qwennote' ? 'minutes' : 'docs');
          return this.applicationSamples.recover(input, { ctx: this.ctx, sessionId, owner, active,
            directory: workspace.statePath, workspaceId: workspace.id, revision: state.revision,
            restored: () => current(resolved.agent) }, resolved.agent, control);
        }));
      }
      if (input.goalId === undefined) return check();
      // Serialize a linked sample with edits to this request (including defer
      // and undo). Unlinked sample checks retain their original behavior.
      return this.gate('desktop:' + sessionId, async () => {
        const scope = { workspaceId, sessionId, db: this.dbRef, owner: this.config!.ownerOpenId,
          active: () => { if (!current(resolved.agent)) throw new Error('请回到原工作区重新核对。'); } };
        const kind = input.app === 'qwennote' ? 'minutes' : 'docs';
        const sourceId = goalStep((await desktopRead(scope)).items, input.goalId, kind);
        const receipt = await check();
        scope.active();
        if (input.confirm === true && receipt.checkedAt) {
          await saveGoalProof(this.repos!.health, scope, sourceId, kind, this.connectionVersion(),
            { state: receipt.state, checkedAt: receipt.checkedAt });
        }
        return receipt;
      });
    });
  }

  applicationLinks(binding: unknown) {
    return this.executions.run(async () => {
      this.assertWorkspaceBinding(typeof binding === 'string' ? binding : null);
      const config = this.config!;
      const health = await this.connectionHealth.snapshot();
      const catalog = await this.sourceRegistry.list();
      const lastRead = await this.repos!.notes.latestReadEvidence(this.qwenAccess());
      const schedules = (await this.repos!.digests.listPlans() as TaskPlanRow[]).flatMap(row => {
        if (row.recycled_at || row.delete_when_idle) return [];
        const kind = serviceKind(row);
        return kind === 'morning' || kind === 'evening'
          ? [{ id: row.id, title: row.title, goal: kind === 'morning' ? 'brief' : 'review', active: row.status === 'active' }] : [];
      });
      const components = await this.installationComponents();
      const samples = this.db?.kind === 'sqlite' && this.localSessionId ? await sampleHistory(this.repos!.health,
        { owner: config.ownerOpenId, sessionId: this.localSessionId, version: health.configVersion }) : null;
      const evidence = appEvidence(health, catalog);
      const messages = await this.messageReceipts(evidence.proofs['feishu.receive']?.state === 'verified'
        ? health.evidence.find(row => row.scope === 'feishu.receive')?.detail : undefined);
      const access = readAccess({ config, evidence, components, independent: await this.wecomReadStatus() });
      this.assertWorkspaceBinding(typeof binding === 'string' ? binding : null);
      return { workspaceBinding: this.workspaceBinding, configVersion: health.configVersion, readAt: health.readAt, access,
        schedules, messages, preferenceKey: this.backupWorkspaceId ? hash(JSON.stringify([this.backupWorkspaceId, config.ownerOpenId])) : null,
        components, samples, connectorPackages: this.vendorClis.connectors(), connectors: { feishu: components.feishu.cli, wecom: components.wecom.cli },
        ...evidence, ...appTools(this.ctx, config, this.extraToolResolution?.active, lastRead?.state === 'unverified' ? null : lastRead) };
    });
  }

  private async messageReceipts(received: unknown) {
    const config = this.config!, repos = this.repos!;
    const app = this.secretValue('feishuAppId');
    const credentials = !!app && !!this.secretValue('feishuAppSecret');
    const eventId = (received as { eventId?: unknown })?.eventId;
    const sqlite = config.storage === 'sqlite';
    const row = sqlite && typeof eventId === 'string' && app && config.mode === 'feishu' ? await repos.inbox.get(eventId) : null;
    const original = row && row.payload?.appId === app && knownTenant(row.payload?.tenantKey)
      && !await feishuBindingConflict(repos, config.ownerOpenId, app, row.payload.tenantKey, { requireUniqueTenant: true }) ? row : null;
    const active = sqlite && this.backupWorkspaceId && await repos.weixin.active(this.backupWorkspaceId);
    const wx = active ? await repos.inbox.latestWeixinMessage(active.generation) : null;
    return {
      feishu: { credentials, simulated: this.fakeTransport,
        reply: messageProof(original, original ? await repos.outbox.messageReplies(original.event_id) : [], config.ownerOpenId) },
      weixin: { reply: active ? messageProof(wx, wx ? await repos.outbox.messageReplies(wx.event_id) : [], weixinIdentity(active)) : { state: 'no_activity' } },
    };
  }

  checkAppAccess(input: Record<string, unknown>) {
    return this.executions.run(() => this.gate('health-check', async () => {
      this.assertWorkspaceBinding(typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null);
      const version = this.connectionVersion();
      if (input.configVersion !== version) throw new Error('配置已变更，请刷新后重新检查。');
      const scope = String(input.scope ?? '');
      if (scope.startsWith('source:')) {
        const id = scope.slice(7);
        if (this.config?.mode !== 'feishu' || !effectiveSources(this.config).entries.some(row => row.enabled && row.id === id)) {
          throw new Error('来源未启用，请先检查配置。');
        }
        const evidence = await this.sourceRegistry.check(id);
        return { workspaceBinding: this.workspaceBinding, configVersion: version, scope, checkedAt: evidence.checkedAt,
          state: evidence.state === 'verified' && evidence.capabilities.read === 'allowed' ? 'verified' : 'fault' };
      }
      const result = await checkWecomService(scope, this.wecomChannels, this.repos!.health, version);
      this.accessAccountChanged();
      return { ...result, workspaceBinding: this.workspaceBinding };
    }));
  }

  async healthSnapshot(binding?: unknown): Promise<unknown> {
    if (binding !== undefined) this.assertWorkspaceBinding(typeof binding === 'string' ? binding : null);
    if (!this.repos || !this.config) throw new Error('尚未绑定工作区。');
    const current = this.workspaceBinding;
    const snapshot = await this.connectionHealth.snapshot();
    if (this.dbRef.kind !== 'sqlite') return snapshot;
    const { access } = await this.applicationLinks(current);
    this.assertWorkspaceBinding(current);
    if (snapshot.configVersion !== this.connectionVersion()) throw new Error('配置已变化，请重新读取接入判断。');
    return { ...snapshot, access };
  }

  async checkHealth(input: Record<string, unknown>): Promise<unknown> {
    return this.executions.run(async () => {
      this.assertWorkspaceBinding(typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null);
      if (input.scopes !== undefined && (!Array.isArray(input.scopes) || !input.scopes.every(scope => typeof scope === 'string'))) throw new Error('健康检查范围必须为列表。');
      return this.connectionHealth.check(input.scopes as string[] | undefined);
    });
  }

  async connectionTest(input: Record<string, unknown>, operation: 'preview' | 'execute' | 'cleanup'): Promise<unknown> {
    return this.executions.run<unknown>(async () => this.connectionTests[operation](input));
  }

  async acceptWecomIdentity(input: Record<string, unknown>): Promise<unknown> {
    return this.transition(async () => {
      this.assertWorkspaceBinding(typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null);
      if (input.confirm !== true || input.configVersion !== this.connectionVersion()) throw new Error('需核对当前配置与身份后明确确认。');
      const impacts = await this.repos!.health.impacts();
      if (impacts.work || impacts.outbox || impacts.reviews) throw new Error(`仍有交办 ${impacts.work} 项、待发/未知 ${impacts.outbox} 条、待审 ${impacts.reviews} 份，请先核对原归属；未切换机器人绑定。`);
      const identity = input.identity as { ownerId?: unknown; authority?: unknown };
      if (!identity || typeof identity.ownerId !== 'string' || typeof identity.authority !== 'string') throw new Error('缺少核验得到的真人与机器人标识。');
      const row = await this.repos!.health.acceptIdentity('wecom', { ownerId: identity.ownerId, authority: identity.authority });
      this.wecomIdentity = row;
      this.forgetWecomAccess();
      return { identity: row, message: '已确认新的企微绑定；旧来源和计划未迁移，请按原归属逐项重新登记与核验。' };
    });
  }

  async configurationEvidence(binding?: unknown): Promise<unknown> {
    if (binding !== undefined) this.assertWorkspaceBinding(typeof binding === 'string' ? binding : null);
    if (!this.workspace || !this.config || !this.repos) throw new Error('尚未绑定工作区。');
    let savedHash: string | null = null, error: string | null = null, secretsApplied = false;
    try {
      const saved = await readWorkspaceConfiguration(this.workspace.statePath);
      savedHash = saved.sourceHash; secretsApplied = isDeepStrictEqual(saved.secrets, this.secretStore);
    }
    catch (failure) { error = this.sanitizeDiagnostic((failure as Error).message); }
    return { path: this.workspace.statePath, activeHash: this.sourceHash, savedHash, loadedAt: this.loadedAt,
      state: error ? 'source_error' : savedHash === this.sourceHash && secretsApplied ? 'applied' : 'saved_not_applied', error,
      impacts: await this.repos.health.impacts(), configVersion: this.connectionVersion(),
      message: '源文件和生效配置分别标识；更换默认来源不迁移旧对象、计划或待发。身份变更前先核对进行中交办、待审版本与原渠道回执。' };
  }

  private async checkLocalHealth(scope: HealthScope): Promise<{ state: HealthState; coverage: string; message: string; impact: string; nextSteps: string[]; detail?: unknown }> {
    const result = (state: HealthState, coverage: string, message: string, detail?: unknown) => ({ state, coverage, message,
      impact: '本项只覆盖列明的本地证据；不代表真实账号、模型或设备已验收。', nextSteps: state === 'fault' ? ['在对应卡片修复后重新检查。'] : [], detail });
    if (scope === 'workspace') {
      const evidence = await this.configurationEvidence() as { state: string };
      await this.dbRef.check();
      return result(evidence.state === 'applied' ? 'verified' : 'partial', '实际工作区配置源与生效版本、账本连通性、在途影响', evidence.state === 'applied' ? '源文件与生效配置一致，实际账本可读取。' : '源文件尚未生效或不可读取，当前旧配置仍在使用。', evidence);
    }
    if (scope === 'memory') {
      const memory = await this.memory!.search({ limit: 1 });
      return result('verified', '当前 JSON 权威文件可解析；不确认记忆内容真实性', '记忆权威文件可读取。', { total: memory.total });
    }
    if (scope === 'materials') return result('unverified', '本地笔记账本和听记工具配置；不读取外部资料或核验手写质量', '材料来源、识别质量及当前听记资料可读性需在资料卡逐项核验。', { qwennoteConfigured: this.config!.extraLocalTools.some(name => name.startsWith(QWENNOTE_TOOL_PREFIX)) });
    if (scope === 'skills') {
      await this.skillManagement.list(this.workspaceBinding);
      return result('verified', '本地 Skill 管理目录及版本登记可读取；不运行 Skill', 'Skill 管理目录可读取，具体依赖与运行结果以单项记录为准。');
    }
    if (scope === 'plans') {
      const taskPlans = await this.repos!.taskPlans.summary();
      return result('verified', '旧计划与通用定时任务的配置、启停和阻断账本可读取；不补触发、不执行 Skill',
        '计划账本可读取；每条计划的独立阻断与运行证据请在定时任务卡查看。', { taskPlans });
    }
    if (scope === 'models') return result('unverified', '已生效的模型路由声明，不请求模型', '路由存在不代表模型可用或账单预算已核验。', { workerModels: this.config!.workerModels });
    if (scope === 'voice') return result(this.config!.tts.engine === 'none' ? 'disabled' : this.ttsProbeCache?.result.ready ? 'verified' : 'unverified', '语音配置与最近显式预检；不合成、不发送', this.config!.tts.engine === 'none' ? '语音未启用。' : '语音状态以当前配置的显式预检和试听回执为准。', this.ttsProbeCache);
    return result('unverified', '账本存储类型与备份能力说明；不执行备份或恢复演练', '本次只读检查不证明备份完整或恢复成功，请查看备份、校验和演练各自记录。', { storage: this.config!.storage });
  }

  async checkAccess(): Promise<AccessDiagnostics> {
    return this.executions.run(async () => {
      const result = await this.inspectFeishuAccess();
      await this.connectionHealth.check(['feishu'], { feishu: result });
      return result;
    });
  }

  private async inspectFeishuAccess(): Promise<AccessDiagnostics> {
    return this.executions.run(async () => {
      if (this.checking) return this.checking;
      if (!this.workspace || !this.config) throw new Error('尚未绑定工作区。');
      const workspace = this.workspace;
      const config = this.config;
      // The check starts from the lookup's own answer: the same sentence as readiness when the lark-cli cannot run.
      const cli: CliLocation | CliUnavailableError = this.findCli('lark');
      // F36: 报错脱敏覆盖密钥库来源的真实值（env 值 safeError 自行读）。
      const extraSecrets = [this.secretValue('feishuAppId'), this.secretValue('feishuAppSecret')].filter(Boolean);
      const run = (this.checking = inspectAccess(config, cli, { path: workspace.statePath, sourceHash: this.sourceHash }, extraSecrets, this.secretValue('feishuAppId'),
        (appId, tenantKey) => this.feishuBindingMatches(appId, tenantKey))
        .then(async result => {
          if (this.workspace === workspace) {
            this.diagnostics = result;
            this.accessAccountChanged();
            if (typeof result.auth.openId === 'string' && typeof result.auth.appId === 'string') {
              const identity = { ownerId: result.auth.openId, authority: `app:${result.auth.appId}:tenant:${result.auth.tenantKey ?? 'unverified'}` };
              const observed = await this.repos!.health.observeIdentity('feishu', identity);
              // Feishu's expected binding is explicitly held in configuration.
              // A matching configured identity may be accepted; a foreign
              // profile never silently rewrites the configured owner or app.
              if (observed.changed && result.auth.state === 'ok') await this.repos!.health.acceptIdentity('feishu', identity);
            }
          }
          return result;
        })
        .finally(() => {
          this.checking = null;
        }));
      return run;
    });
  }

  readiness(): { startedAt: string | null; items: ReadinessItem[] } {
    const items: ReadinessItem[] = [];
    const config = this.config;
    const versions = resolveVersions();
    // On the official-connector line the readiness says which connector versions are installed (#306).
    const connectors = this.officialConnectors ? this.vendorClis.connectors() : null;
    items.push({
      id: 'host',
      state: this.startupError ? 'error' : this.closed ? 'error' : 'ok',
      message: this.startupError
        ? `启动未完成：${this.startupError.message}`
        : this.closed
          ? '插件已停止'
          : `24私助 Host 运行中（Node ${process.version}，dsh ${versions.dsh}，24私助插件 ${versions.plugin}，飞书 SDK ${versions.sdk}${connectors ? `，官方连接器 ${connectors.join('、') || '未安装'}` : ''}）`,
    });
    items.push({
      id: 'config',
      state: config ? 'ok' : 'error',
      message: config
        ? `配置有效：模式=${config.mode === 'feishu' ? '飞书' : '体验'}，profile=${config.larkProfile}${config.larkProfile === DEFAULT_LARK_PROFILE ? '' : '（具名 profile：官方飞书插件页只管理 lark-cli 当前生效的配置，是否同一份需本人核对）'}，加载于 ${this.loadedAt ? new Date(this.loadedAt).toLocaleString('zh-CN', { timeZone: config.timeZone, hour12: false }) : '未知'}`
        : (this.configError ?? '尚未加载配置'),
      detail: config ? { source: join(this.workspace?.statePath ?? '', 'AGENTS.md'), hash: this.sourceHash.slice(0, 16) } : undefined,
    });
    items.push({
      id: 'postgres',
      state: this.db ? 'ok' : 'error',
      message: this.db
        ? this.db.kind === 'sqlite'
          ? `SQLite 业务账本已连接（${basename(this.db.filePath ?? '')}）`
          : 'PostgreSQL 业务账本已连接'
        : (this.configError && this.configError.includes('数据库') ? this.configError : 'PostgreSQL 未连接'),
    });
    items.push({
      id: 'workspace',
      state: this.workspace ? 'ok' : 'error',
      message: this.workspace ? `工作区：${this.workspace.statePath}` : '尚未绑定工作区目录',
    });
    items.push({
      id: 'feishu',
      // Feishu mode without a lark-cli that can run is a channel that was refused, not a soft state.
      state: this.transport ? 'ok' : this.configError && this.config?.mode === 'demo' ? 'info'
        : config?.mode === 'feishu' && this.larkProblem() !== null ? 'error' : 'warn',
      message: this.transport
        ? `飞书长连接已启动（${this.transport.name}）；收 ${this.lastReceivedAt ?? '无'} / 发 ${this.lastSentAt ?? '无'}`
        : (this.transportError ?? '未启动'),
    });
    const cli = this.cliReadiness(config);
    if (cli) items.push(cli);
    items.push({
      id: 'sessions',
      state: this.accessSessionId && this.localSessionId ? 'ok' : 'warn',
      message: this.accessSessionId
        ? `飞书接入会话 ${this.accessSessionId}；本地助理会话 ${this.localSessionId ?? '未建立'}`
        : '固定会话尚未建立',
    });
    return { startedAt: this.startedAt, items };
  }

  /** Which vendor CLIs the configuration can call: lark-cli in Feishu mode; wecom-cli for a WeCom source, WeCom push, or a legacy selector set to WeCom. */
  private vendorCliCalled(config: PaConfig): Record<VendorCli, boolean> {
    const sources = effectiveSources(config).entries.filter(row => row.enabled);
    return {
      // Demo mode reaches no platform through lark-cli; sources are verified and used in Feishu mode only.
      lark: feishuSwitchedOn(config),
      // Beside registered sources, the legacy channel selectors still route reminders without a bound target and projections.
      wecom: sources.some(row => row.platform === 'wecom') || [config.calendarChannel, config.todoChannel, config.notifyChannel].includes('wecom'),
    };
  }

  /**
   * How each CLI is supplied (#306). A CLI the configuration calls for is an error when nothing supplies it or it
   * cannot run as given. Demo mode calls for no lark-cli: a missing one is then information, not a fault.
   */
  private cliReadiness(config: PaConfig | null): ReadinessItem | null {
    if (!config) return null;
    const called = this.vendorCliCalled(config);
    const lines: string[] = [];
    let state: ReadinessItem['state'] = 'ok';
    for (const cli of ['lark', 'wecom'] as const) {
      const name = `${cli}-cli`, found = this.findCli(cli);
      // A CLI the configuration calls for, but that cannot run, is an error that says what to do: install, set the row, or drop a refused entry.
      const report = (refused: CliUnavailableError) => {
        if (called[cli]) { state = 'error'; lines.push(refused.message); return; }
        // A wecom-cli the configuration does not call for is no fault: said is what is wrong — and what to do with the row's own entry,
        // where that is what cannot run — not the whole way to supply it.
        if (cli !== 'lark') { lines.push(`${name}：当前配置不会调用它；${refused.headline}`); return; }
        // Demo mode reaches no platform through lark-cli either, but it is the CLI switching to Feishu would need first, so the whole
        // way is said, without a lead-in; as information, not a fault.
        if (state === 'ok') state = 'info';
        lines.push(`${name}：体验模式未启用飞书接入；登记飞书来源或切换到飞书模式前，需处理：${refused.whole}`);
      };
      if (found instanceof CliUnavailableError) { report(found); continue; }
      lines.push(`${name}：${CLI_SOURCE_LABELS[found.source]}（${found.connector ? `${found.connector}，` : ''}${found.path}）`);
    }
    return { id: 'vendor-cli', state, message: lines.join('；') };
  }

  /** A blank local session can be claimed by the host under a different preset
   * (#297). Browsing never reclaims it or materializes a cold conversation. */
  async desktopSessionId(): Promise<string | null> {
    const id = this.localSessionId;
    if (!id || this.closed || this.setupState !== 'ready' || !this.workspace) return null;
    try {
      if (this.ctx.sessions.get && !this.ctx.sessions.get(id)) return null;
      const result = await this.ctx.sessionController.resolveAgent(id);
      if ('error' in result || result.agent.id !== id || this.localSessionId !== id) return null;
      return this.roleFor(result.agent) === 'local-robot' ? id : null;
    } catch {
      // Unavailable host metadata must not expose history or break the rest of the panel.
      return null;
    }
  }

  snapshot(): Record<string, unknown> {
    const setupState = this.setupState;
    return {
      setupState,
      ...(setupState === 'new' && this.firstSetup ? { setupDirectory: this.firstSetup.directory, setupToken: this.firstSetup.token } : {}),
      workspaceBinding: this.workspaceBinding,
      readiness: this.readiness(),
      workspace: this.workspace
        ? {
          path: this.workspace.statePath,
          config: this.config,
          ...(this.config?.storage === 'sqlite' ? { preferenceSources: effectiveSources(this.config),
            preferenceSourcesHash: sourceConfigurationFingerprint(effectiveSources(this.config)) } : {}),
          loadedAt: this.loadedAt,
          configError: this.configError,
          sourceHash: this.sourceHash,
          configVersion: this.connectionVersion(),
          accessSessionId: this.accessSessionId,
          localSessionId: this.localSessionId,
        }
        : null,
      availableWorkspaces: this.ctx.workspaceRegistry.list().map(w => ({ id: w.id, title: w.title, path: w.path })),
      transport: {
        connected: !!this.transport,
        name: this.transport?.name ?? null,
        message: this.transportError,
        lastReceivedAt: this.lastReceivedAt,
        lastSentAt: this.lastSentAt,
      },
      diagnostics: this.diagnostics,
      wecom: this.wecomChannels.wecomDiagnosticsSnapshot(),
      // F36: 密钥状态只含 {set, source}，永不回显值。
      secrets: this.workspace ? this.secretStatusSnapshot() : null,
      tts: {
        engine: this.config?.tts.engine ?? 'none',
        voice: this.config?.tts.voice ?? '',
        probe: this.ttsProbeCache,
      },
    };
  }
}

function requireRevision(value: unknown): number {
  const revision = Number(value);
  if (!Number.isInteger(revision) || revision < 0) throw new Error('需携带查询得到的 revision（expectedRevision）。');
  return revision;
}

function requireCategory(value: unknown): 'preference' | 'fact' | 'project' | 'decision' {
  const category = String(value ?? '');
  if (!['preference', 'fact', 'project', 'decision'].includes(category)) throw new Error('记忆类别无效。');
  return category as any;
}

function requireStatus(value: unknown): 'confirmed' | 'unverified' {
  const status = String(value ?? '');
  if (!['confirmed', 'unverified'].includes(status)) throw new Error('记忆状态无效。');
  return status as any;
}

/** Cached dependency versions surfaced by readiness (P01). */
let cachedVersions: { dsh: string; sdk: string; plugin: string } | null = null;
function resolveVersions(): { dsh: string; sdk: string; plugin: string } {
  if (cachedVersions) return cachedVersions;
  const require = createRequire(import.meta.url);
  const read = (name: string): string => {
    try {
      return String(require(`${name}/package.json`).version ?? '未知');
    } catch {
      return '未解析';
    }
  };
  cachedVersions = { dsh: read('@deepseek-ai/dsh'), sdk: read('@larksuiteoapi/node-sdk'), plugin: read('..') };
  return cachedVersions;
}


import z from '@deepseek-ai/schemastery';
import type { DshContext } from './host.js';
import { PaRuntime, HostStartupError } from './runtime.js';
import { registerAccessAccount } from './connector-account.js';
import { registerPanel } from './panel.js';
import { hasOfficialConnectors } from './cli-source.js';
import { startChildrenThrough } from './cli-gateway.js';

export const name = 'pa24';
// `subprocess` is required (#310): every CLI the plugin runs starts through the host's service, which must be there when the plugin loads.
export const inject = ['sessionController', 'sessions', 'connection', 'agentPresets', 'workspaceRegistry', 'subagents', 'fs', 'skills', 'subprocess'];

export const Config = z.object({
  stateDirectory: z.string().required(),
  backupSessionsRoot: z.string(),
  backupStoragesRoot: z.string(),
  backupAttachmentsRoot: z.string(),
  workspacePath: z.string().default(''),
  // Absent by default: the vendor CLIs come from the official connectors, or from PATH on a host line without them (src/cli-source.ts).
  larkCliBin: z.string(),
  wecomCliBin: z.string(),
  cliTimeoutMs: z.natural().min(1000).default(90000),
  dispatchTickMs: z.natural().min(50).default(400),
  outboxTickMs: z.natural().min(250).default(1000),
  // F45: accept legacy plugin rows without scheduling a local reminder timer.
  reminderTickMs: z.natural().min(250).default(1000),
  noteVerifyTickMs: z.natural().min(1000).default(60_000),
  reviewReminderTickMs: z.natural().min(250).default(5000),
});

export function apply(ctx: DshContext, config: any) {
  // A host line without the official connectors (the rc line) has none to
  // supply the CLIs: there the entry names the bare executables in the
  // settings, and PATH resolves them when a process starts.
  // Read once, here: the CLI account service is a row of the host's base
  // bundle, there before any plugin row applies. The official-connector e2e
  // boots that host with no CLI in the plugin row and sees the connectors'
  // CLI; were the service late, the entry would name bare executables, which
  // the connector line refuses.
  const noConnectors = !hasOfficialConnectors(ctx);
  const runtime = new PaRuntime(ctx, {
    stateDirectory: config.stateDirectory,
    backupSessionsRoot: config.backupSessionsRoot,
    backupStoragesRoot: config.backupStoragesRoot,
    backupAttachmentsRoot: config.backupAttachmentsRoot,
    workspacePath: config.workspacePath,
    larkCliBin: config.larkCliBin || (noConnectors ? 'lark-cli' : undefined),
    wecomCliBin: config.wecomCliBin || (noConnectors ? 'wecom-cli' : undefined),
    cliTimeoutMs: config.cliTimeoutMs,
    dispatchTickMs: config.dispatchTickMs,
    outboxTickMs: config.outboxTickMs,
    noteVerifyTickMs: config.noteVerifyTickMs,
    reviewReminderTickMs: config.reviewReminderTickMs,
  });
  // #310: every CLI the plugin runs starts through the host's subprocess service, which the entry lists as required.
  startChildrenThrough(ctx.subprocess);
  ctx.reflect.provide('pa24', runtime);
  // #309: where the host loads the Plugins page's account registry (the web application does), 24PA's own access
  // state gets a block there. The block shows stored results; only the owner's check reads the platforms.
  ctx.inject(['connectorAccounts'], scope => {
    scope.effect(() => registerAccessAccount(scope.connectorAccounts!, runtime));
  });
  ctx.effect(() => runtime.workspaceSkills.packages.register());
  ctx.on('agent/created', async ({ agent }) => { await runtime.skillRuns.attach(agent); await runtime.workerRuns.attach(agent); });
  ctx.on('agent/pre-step', ({ agent, messages }, next) => runtime.planStep(agent, messages, next));
  ctx.on('session/event', (session, event) => runtime.onSessionEvent(session, event));
  registerPanel(ctx, runtime, {
    applicationAccess: runtime.applicationAccess,
    applications: runtime.applications,
    connectionDiagnostics: runtime.connectionDiagnostics,
    connectionTests: runtime.connectionTests,
    digestCatalog: runtime.digestCatalog,
    digestCommands: runtime.digestCommands,
    feishuSetup: runtime.feishuSetup,
    installationStatus: runtime.installationStatus,
    maintenance: runtime.maintenance,
    maintenanceHealth: runtime.maintenanceHealth,
    modelBudgets: runtime.modelBudgets,
    ownerWorkspace: runtime.ownerWorkspace,
    planEngine: runtime.planEngine,
    planResults: runtime.planResults,
    get reminders() { return runtime.reminders; },
    runHistory: runtime.runHistory,
    skillRuns: runtime.skillRuns,
    sourcePanel: runtime.sourcePanel,
    sourceVerification: runtime.sourceVerification,
    taskPlans: runtime.taskPlans,
    workControls: runtime.workControls,
    weixinEntry: runtime.weixinEntry,
    workerRuns: runtime.workerRuns,
    workspacePreferences: runtime.workspacePreferences,
    workspaceSkills: runtime.workspaceSkills,
  });
  ctx.effect(() => {
    void runtime
      .start()
      .catch(error => {
        runtime.startupError = new HostStartupError(error instanceof Error ? error.message : String(error));
        // Startup failures must release everything they acquired so a fixed
        // environment can simply restart the Host.
        runtime.stop().catch(() => {});
      })
      .then(() => {
        if (runtime.startupError) console.warn(`[pa24] 启动未完成：${runtime.startupError.message}`);
      });
    return () => runtime.stop();
  });
}

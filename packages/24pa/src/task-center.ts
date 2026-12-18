import type { PaConfig } from './config.js';
import type { RunHistory } from './run-history.js';
import type { SkillManagement } from './skill-management.js';
import type { SkillRuns } from './skill-runs.js';
import { effectiveSources, targetDisplayLabel } from './source-config.js';
import type { TaskPlanAuthorization } from './task-plan.js';
import type { TaskPlanEngine } from './task-plan-engine.js';
import type { TaskPlanService } from './task-plan-service.js';
import type { WorkerRuns } from './worker-runs.js';

// Read operations run inside the caller's workspace inspection. No mutation or recovery API here.
interface TaskReads {
  config: PaConfig | null;
  workspaceSkills: { management: Pick<SkillManagement, 'list'> };
  skillRuns: Pick<SkillRuns, 'list' | 'inspect'>;
  taskPlans: Pick<TaskPlanService, 'list' | 'summary' | 'inspect' | 'draft' | 'preview' | 'settingsPreview' | 'migrationPreview'>;
  planEngine: Pick<TaskPlanEngine, 'previewRun'>;
  runHistory: Pick<RunHistory, 'list' | 'summary' | 'export' | 'diagnostics' | 'work'>;
  workerRuns: Pick<WorkerRuns, 'inspect'>;
}

export const TASK_ENDPOINTS = {
  skillsCatalog: 'skills.catalog',
  skillsRuns: 'skills.runs',
  skillsRun: 'skills.run',
  plans: 'plans',
  planSummary: 'plans.summary',
  plan: 'plans.inspect',
  planDraft: 'plans.draft',
  planPreview: 'plans.preview',
  planSettingsPreview: 'plans.settings-preview',
  planRunPreview: 'plans.run-preview',
  planMigrationPreview: 'plans.migration-preview',
  runHistory: 'runs',
  runSummary: 'runs.summary',
  runExport: 'runs.export',
  runDiagnostics: 'runs.diagnostics',
  workInspect: 'work.inspect',
  workerRun: 'worker.run',
} as const;

function planLabels(config: PaConfig | null, value: { authorization?: TaskPlanAuthorization | null; workspaceBinding: string }) {
  if (!value.authorization || config?.storage !== 'sqlite') return value;
  const { entries } = effectiveSources(config);
  const targets = [...(value.authorization.readTargets ?? []), ...value.authorization.targets.map(row => row.target)];
  return { ...value, sourceLabels: targets.map(target => targetDisplayLabel(entries, target)) };
}

const E = TASK_ENDPOINTS;
type Endpoint = typeof E[keyof typeof E];
type Query = (services: TaskReads, payload: Record<string, unknown>) => Promise<unknown>;
const queries: Record<Endpoint, Query> = {
  [E.skillsCatalog]: (services, payload) => services.workspaceSkills.management.list(payload.workspaceBinding),
  [E.skillsRuns]: (services, payload) => services.skillRuns.list(payload),
  [E.skillsRun]: (services, payload) => services.skillRuns.inspect(payload),
  [E.plans]: (services, payload) => services.taskPlans.list(payload),
  [E.planSummary]: (services, payload) => services.taskPlans.summary(payload),
  [E.plan]: (services, payload) => services.taskPlans.inspect(payload),
  [E.planDraft]: (services, payload) => services.taskPlans.draft(payload),
  [E.planPreview]: async (services, payload) => planLabels(services.config, await services.taskPlans.preview(payload)),
  [E.planSettingsPreview]: async (services, payload) => planLabels(services.config, await services.taskPlans.settingsPreview(payload)),
  [E.planRunPreview]: async (services, payload) => planLabels(services.config, await services.planEngine.previewRun(payload)),
  [E.planMigrationPreview]: async (services, payload) => planLabels(services.config, await services.taskPlans.migrationPreview(payload)),
  [E.runHistory]: (services, payload) => services.runHistory.list(payload),
  [E.runSummary]: (services, payload) => services.runHistory.summary(payload),
  [E.runExport]: (services, payload) => services.runHistory.export(payload),
  [E.runDiagnostics]: (services, payload) => services.runHistory.diagnostics(payload),
  [E.workInspect]: (services, payload) => services.runHistory.work(payload),
  [E.workerRun]: (services, payload) => services.workerRuns.inspect(payload),
};

export function taskQuery(endpoint: string): Query | undefined {
  return typeof endpoint === 'string' && Object.hasOwn(queries, endpoint) ? queries[endpoint as Endpoint] : undefined;
}

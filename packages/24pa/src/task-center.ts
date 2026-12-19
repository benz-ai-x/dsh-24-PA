import type { PaConfig } from './config.js';
import type { RunHistory } from './run-history.js';
import type { SkillManagement } from './skill-management.js';
import type { SkillRuns } from './skill-runs.js';
import { effectiveSources, targetDisplayLabel } from './source-config.js';
import type { TaskPlanAuthorization } from './task-plan.js';
import type { TaskPlanEngine } from './task-plan-engine.js';
import type { TaskPlanService } from './task-plan-service.js';
import type { WorkerRuns } from './worker-runs.js';

// Read operations run inside the caller's workspace inspection. They receive only the owning query methods.
export interface TaskReads {
  workspaceSkills: { management: Pick<SkillManagement, 'list'> };
  skillRuns: Pick<SkillRuns, 'list' | 'inspect'>;
  taskPlans: Pick<TaskPlanService, 'list' | 'summary' | 'inspect' | 'draft'>;
  runHistory: Pick<RunHistory, 'list' | 'summary' | 'export' | 'diagnostics' | 'work' | 'overview' | 'workList'>;
  workerRuns: Pick<WorkerRuns, 'inspect'>;
}

export interface TaskPreflights {
  config: PaConfig | null;
  taskPlans: Pick<TaskPlanService, 'preview' | 'settingsPreview' | 'migrationPreview'>;
  planEngine: Pick<TaskPlanEngine, 'previewRun'>;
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
type Input = Record<string, unknown>;

export function taskReadHandlers(services: TaskReads) {
  return {
    [E.skillsCatalog]: (payload: Input) => services.workspaceSkills.management.list(payload.workspaceBinding),
    [E.skillsRuns]: (payload: Input) => services.skillRuns.list(payload),
    [E.skillsRun]: (payload: Input) => services.skillRuns.inspect(payload),
    [E.plans]: (payload: Input) => services.taskPlans.list(payload),
    [E.planSummary]: (payload: Input) => services.taskPlans.summary(payload),
    [E.plan]: (payload: Input) => services.taskPlans.inspect(payload),
    [E.planDraft]: (payload: Input) => services.taskPlans.draft(payload),
    [E.runHistory]: (payload: Input) => services.runHistory.list(payload),
    [E.runSummary]: (payload: Input) => services.runHistory.summary(payload),
    [E.runExport]: (payload: Input) => services.runHistory.export(payload),
    [E.runDiagnostics]: (payload: Input) => services.runHistory.diagnostics(payload),
    [E.workInspect]: (payload: Input) => services.runHistory.work(payload),
    [E.workerRun]: (payload: Input) => services.workerRuns.inspect(payload),
  };
}

/** Each explicit preview can check current grants. Plain list reads cannot call these methods. */
export function taskPreflightHandlers(services: TaskPreflights) {
  return {
    [E.planPreview]: async (payload: Input) => planLabels(services.config, await services.taskPlans.preview(payload)),
    [E.planSettingsPreview]: async (payload: Input) => planLabels(services.config, await services.taskPlans.settingsPreview(payload)),
    [E.planRunPreview]: async (payload: Input) => planLabels(services.config, await services.planEngine.previewRun(payload)),
    [E.planMigrationPreview]: async (payload: Input) => planLabels(services.config, await services.taskPlans.migrationPreview(payload)),
  };
}

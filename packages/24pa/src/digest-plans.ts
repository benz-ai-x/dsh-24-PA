import type { DigestService } from './digest-service.js';
import type { Repos } from './repo.js';
import type { TaskSkill } from './skills.js';
import { isoDate } from './util.js';

/** History and catalog can be read even when no schedule service is mounted. */
export class DigestPlanCatalog {
  constructor(private readonly deps: {
    repos(): Repos<'digests' | 'taskPlans'> | null;
    skills(): Promise<TaskSkill[]>;
    binding(): string | null;
    assertBinding(expected: string | null): void;
  }) {}

  async list(expected?: unknown) {
    if (expected !== undefined) this.deps.assertBinding(typeof expected === 'string' ? expected : null);
    const repos = this.deps.repos(), plans = repos ? await this.rows(repos) : [];
    return { plans, skills: await this.deps.skills(), workspaceBinding: this.deps.binding() };
  }

  private async rows(repos: Repos<'digests' | 'taskPlans'>) {
    const plans = await repos.digests.listPlans();
    const view = [];
    for (const plan of plans) {
      const managed = 'task_config' in plan && !!plan.task_config;
      const occurrences = managed ? [] : await repos.digests.occurrencesOf(plan.id, 3);
      const recentRun = await repos.taskPlans.recentRun(plan.id);
      view.push({
        planId: plan.id,
        managed,
        kind: plan.kind,
        title: plan.title,
        status: plan.status,
        scheduleId: plan.schedule_id,
        schedule: plan.schedule_spec,
        pendingChange: plan.lifecycle ? { operation: plan.lifecycle.operation, phase: plan.lifecycle.phase, error: plan.lifecycle.error ?? null } : null,
        lastWindow: plan.last_window,
        voice: plan.voice,
        recentRun,
        skill: plan.skill,
        recent: managed ? (recentRun ? [recentRun] : []) : occurrences.map(o => ({ window: o.window_key, status: o.status, completedAt: isoDate(o.completed_at) })),
      });
    }
    return view;
  }

}

export class DigestPlanCommands {
  constructor(private readonly digest: Pick<DigestService, 'digestControl' | 'digestRunNow' | 'superviseDigests'>, private readonly deps: {
    lease<T>(work: () => Promise<T>): Promise<T>;
    assertBinding(expected: string): void;
  }) {}

  change(op: 'adjust' | 'skill' | 'voice' | 'run', input: Record<string, unknown>, binding: string) {
    return this.deps.lease(() => {
      this.deps.assertBinding(binding);
      if (op === 'run') return this.digest.digestRunNow(String(input.planId ?? ''));
      return this.digest.digestControl({ ...input, op, ...(op === 'voice' ? { voice: input.voice !== false } : {}) });
    });
  }

  supervise(grace?: number) {
    return this.deps.lease(() => this.digest.superviseDigests(grace !== undefined && Number.isFinite(grace) && grace >= 0 ? grace : undefined));
  }
}

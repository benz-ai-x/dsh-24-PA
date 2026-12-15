import type { Repos } from './repo.js';
import type { TaskPlanRow } from './repo/task-plan.js';
import type { TaskPlanService } from './task-plan-service.js';
import { taskPlanFingerprint as hash, planAuthorizationScope } from './task-plan-access.js';
import type { AppSchedule } from './skill-app-draft.js';
import type { TaskPlanConfiguration as Configuration } from './task-plan.js';

type Proposal = Awaited<ReturnType<TaskPlanService['creationPreview']>>;

export function applicationPlanForm(id: string, title: string, schedule: AppSchedule, workspaceBinding: string) {
  return { title, skillId: id, timeZone: schedule.timeZone, workspaceBinding, parameters: {}, selectors: {},
    timing: { type: schedule.repeat, time: schedule.time + ':00', weekdays: schedule.weekdays },
    delivery: { channel: schedule.channel, mode: 'always', voice: schedule.voice, overrideQuiet: false } };
}

// One arrangement has one spelling across first use, a personal application,
// and an existing plan. Titles and client request IDs do not change it.
function arrangement(config: Configuration, spec: unknown) {
  return hash([config.skillId, config.parameters, config.timeZone, config.selectors, config.delivery, spec]);
}

export async function applicationPlanMatch(repos: Repos<'taskPlans'>, preview: Proposal, input: Record<string, unknown>) {
  const repo = repos.taskPlans, key = arrangement(preview.configuration, preview.scheduleSpec);
  let existing: TaskPlanRow | undefined;
  for (let offset = 0;; offset += 100) {
    const { rows, total } = await repo.list({ skillId: preview.configuration.skillId, limit: 100, offset });
    existing = rows.find(row => row.task_config && arrangement(row.task_config, row.schedule_spec) === key);
    if (existing || offset + rows.length >= total) break;
  }
  if (input.planId) {
    const selected = await repo.get(String(input.planId));
    if (!selected?.task_config || selected.task_config.skillId !== preview.configuration.skillId || selected.recycled_at || selected.delete_when_idle)
      throw new Error('原应用和计划不匹配，未修改计划。');
    if (existing && existing.id !== selected.id) throw new Error('已有相同安排，请回到原任务查看。');
    if (selected.revision !== input.expectedRevision) throw new Error('原任务已变化，请刷新后再确认。');
    if (!existing && (selected.status === 'active' || selected.owner_enabled || selected.lifecycle || selected.schedule_id))
      throw new Error('请先回到原任务暂停，再确认调整，不影响本次运行。');
    return { plan: selected, edit: !existing, reuse: false };
  }
  if (existing?.delete_when_idle || existing?.recycled_at) throw new Error('相同安排正在移除，请先核对原任务。');
  // A stale submission from a second entry cannot undo a subsequent pause.
  // Only the creator's own interrupted save may finish activating that draft.
  const saved = existing && input.requestId ? await repo.ownerChoiceReceipt(hash(['application', input.requestId, 'save']) + ':done') : null;
  const interrupted = saved && saved.id === existing?.id && saved.revision === existing.revision && !existing.task_authorization;
  return { plan: existing, edit: false, reuse: !!existing && !interrupted };
}

export async function enableApplicationPlan(plans: TaskPlanService, proposal: Proposal,
  match: Awaited<ReturnType<typeof applicationPlanMatch>>, requestId: string, workspaceBinding: string) {
  let plan = match.plan;
  const step = (action: string) => hash(['application', requestId, action]);
  if (plan && !match.edit && plan.status === 'active' && plan.owner_enabled) {
    if (!plan.task_authorization || hash(planAuthorizationScope(plan.task_authorization)) !== hash(planAuthorizationScope(proposal.authorization)))
      throw new Error('同一安排已有启用的任务，授权或版本不同，请在原任务中核对。');
    return { plan, repeated: true };
  }
  if (plan && match.reuse) return { plan, repeated: true };
  if (!plan || match.edit) {
    plan = (await plans.change({ ...proposal.form, op: 'save', requestId: step('save'), workspaceBinding,
      ...(plan ? { id: plan.id, expectedRevision: plan.revision } : {}) })).plan;
  }
  const check = await plans.preview({ workspaceBinding, id: plan.id, rebind: true });
  if (!check.authorization || plan.revision !== check.revision || check.nextTimes[0] !== proposal.nextTimes[0]
    || hash(planAuthorizationScope(proposal.authorization)) !== hash(planAuthorizationScope(check.authorization))) {
    throw new Error('原任务已保留为暂停，版本、接收人、时间或权限已变化，请重新核对。');
  }
  return plans.change({ id: plan.id, expectedRevision: check.revision, op: 'enable', confirm: true,
    requestId: step('enable'), rebind: true, fingerprint: check.fingerprint, workspaceBinding });
}

import { validateSkillPackage, parseSkillMarkdown, readSkillFile, skillContract } from './skill-package.js';
import type { Repos, SkillRunRow } from './repo.js';
import { matchesPlanDecision, matchesRun } from './plan-occurrence-evidence.js';
import { jsonFingerprint } from './util.js';
import { planAuthorizationScope, taskPlanFingerprint, type TaskPlanAccess } from './task-plan-access.js';
import type { TaskPlanAuthorization } from './task-plan.js';
import { captureBusinessReads } from './business-read-scope.js';

/** Recheck the admitted version, even when a new version or plan has since
 * been published. The current on/off choice does not revoke an in-flight run. */
export async function assertPlanRun(repos: Repos<'planTriggers' | 'skills' | 'taskPlans' | 'workItems'>, run: SkillRunRow, cwd: string, session: string | null) {
  const { snapshot } = run, plan = snapshot.plan!, skill = plan.authorization.skill;
  const [event, item, current] = await Promise.all([repos.planTriggers.get(run.request_id),
    repos.workItems.get(run.work_item_id), repos.taskPlans.get(plan.id)]);
  if (run.workspace_path !== cwd || !session || run.source_session_id !== session || current?.session_id !== session
    || !current.task_authorization || current.recycled_at || !item || item.decision_id || item.mandate_id || item.role !== 'skill' || item.execution_mode !== 'skill'
    || item.skill !== skill.name || item.parent_session_id !== session || item.active_skill_run_id !== run.id
    || item.child_session_id !== (run.mode === 'business' ? run.session_id : null))
    throw new Error('原计划授权、工作区、交办职责或父子会话已改变，不能继续。');
  if (!event || !['queued', 'started'].includes(event.status) || !matchesRun(event, run))
    throw new Error('原到点决定与本次运行的配置或授权不一致，请核对运行记录。');
  const decision = event.snapshot.decision;
  if (decision && (!matchesPlanDecision(event, await repos.planTriggers.workspaceId())
    || (decision.authorization && !await repos.planTriggers.authorized(plan.id, decision.planRevision, decision.authorization))))
    throw new Error('原计划接纳决定或确认授权无法核实，不能继续。');
  const pkg = validateSkillPackage(snapshot.package), def = parseSkillMarkdown(readSkillFile(pkg, 'SKILL.md').toString('utf8'));
  const mode = def.metadata?.track === 'template' ? 'template' : skillContract(def)?.mode;
  const tools = mode === 'template' ? [] : def.metadata?.tools;
  if (mode === 'local' || mode !== run.mode || !Array.isArray(tools)
    || skill.name !== snapshot.definition.name
    || jsonFingerprint({ ...def, name: skill.name }) !== jsonFingerprint(snapshot.definition)
    || jsonFingerprint([skillContract(def), [...new Set(tools)], pkg.files.map(file => file.path)])
      !== jsonFingerprint([skill.contract, skill.tools, skill.resources])
    || jsonFingerprint([snapshot.tools, snapshot.contract]) !== jsonFingerprint([skill.tools, skill.contract]))
    throw new Error('执行版本、工具或静态资源与本次计划授权不一致。');
  if (snapshot.provider) {
    if (skill.id !== snapshot.provider.id || skill.name !== def.name || run.version_id !== pkg.hash)
      throw new Error('计划的文件 Skill 身份或版本不符。');
  } else {
    const version = await repos.skills.version(run.version_id);
    if (!version || version.skill_id !== run.skill_id || version.package_data.hash !== pkg.hash)
      throw new Error('计划的受管 Skill 版本无法核实。');
  }
}

/** Keep a failed authorization block tied to the original approved scope. */
export async function verifyPlanExecution(repos: Repos<'planTriggers' | 'skills' | 'taskPlans' | 'workItems' | 'skillRuns'>,
  access: TaskPlanAccess, run: SkillRunRow, sqlite: { cwd: string; session: string | null } | null): Promise<void> {
  const { id, authorization } = run.snapshot.plan!;
  if (sqlite) await assertPlanRun(repos, run, sqlite.cwd, sqlite.session);
  try {
    const prior = sqlite ? (await repos.skillRuns.get(run.id))?.read_scope : undefined;
    await access.verifyForRun(authorization, prior);
  } catch (error) {
    const plan = await repos.taskPlans.get(id);
    if (plan?.task_authorization && readWriteScope(plan.task_authorization) === readWriteScope(authorization)) {
      await repos.taskPlans.block(id, { key: 'preflight', kind: 'authorization', reason: (error as Error).message }, plan.revision);
    }
    throw error;
  }
}
function readWriteScope(authorization: TaskPlanAuthorization): string {
  const { targets, readTargets, delivery } = planAuthorizationScope(authorization);
  return taskPlanFingerprint([targets, readTargets, delivery]);
}

export function capturePlanReads<T>(repos: Repos<'skillRuns'>, access: TaskPlanAccess, run: SkillRunRow | undefined,
  work: () => Promise<T>): Promise<T> {
  if (!run?.snapshot.plan) return work();
  return captureBusinessReads(work, scope => repos.skillRuns.recordReadScope(run.id, scope), access.readLimit(run.snapshot.plan.authorization));
}

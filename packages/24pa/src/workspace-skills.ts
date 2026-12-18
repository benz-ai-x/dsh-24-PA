import { readFileSync } from 'node:fs';
import type { PaConfig } from './config.js';
import type { DigestService } from './digest-service.js';
import type { DshContext, WorkspaceInfo } from './host.js';
import { agentToolNames } from './local-tool-access.js';
import type { DispatchableSkill } from './prompts.js';
import type { Repos } from './repo.js';
import { SkillManagement } from './skill-management.js';
import { skillContract, type SkillPackage } from './skill-package.js';
import { SkillPackages } from './skill-packages.js';
import { skillRequirements } from './skill-requirements.js';
import { SkillCatalog, assertToolDeclaration, type SkillDefinitionLike } from './skills.js';

interface WorkspaceSkillsDeps {
  host: DshContext;
  repos(): Repos<'skills' | 'digests'> | null;
  workspace(): (WorkspaceInfo & { statePath: string }) | null;
  binding(): string | null;
  config(): Pick<PaConfig, 'enabledWorkers' | 'extraBusinessSkills'> | null;
  digest: Pick<DigestService, 'plans' | 'checkTemplate'>;
  localSession(): Promise<string>;
  lease<T>(work: () => Promise<T>): Promise<T>;
}

/** dsh-skill 未挂载时 ctx.skills 是 cordis 惰性服务 getter（读即抛「without
 * inject」），防御性探测必须 try/catch 而非可选链。 */
function hostSkillRegistry(ctx: DshContext): ConstructorParameters<typeof SkillCatalog>[0] {
  try {
    return (ctx as unknown as { skills?: ConstructorParameters<typeof SkillCatalog>[0] }).skills ?? null;
  } catch {
    return null;
  }
}

export class WorkspaceSkills {
  readonly catalog: SkillCatalog;
  readonly management: SkillManagement;
  readonly packages: SkillPackages;

  constructor(private readonly deps: WorkspaceSkillsDeps) {
    const registry = hostSkillRegistry(deps.host);
    const plans = () => deps.repos()?.digests.listPlans() ?? Promise.resolve([]);
    this.packages = new SkillPackages({
      context: () => {
        const cwd = deps.workspace()?.statePath, binding = deps.binding(), repo = deps.repos()?.skills;
        return cwd && binding && repo ? { cwd, binding, repo } : null;
      },
      registry, plans,
      pausePlan: async id => {
        const plan = await deps.repos()!.digests.getPlan(id);
        if (plan && (plan.status === 'active' || plan.lifecycle)) {
          const result = await deps.digest.plans.stop(id, 'paused');
          if (result.warning) throw new Error(result.warning);
        }
      },
      check: (definition, pkg) => this.check(definition, pkg),
    });
    this.catalog = new SkillCatalog(registry, () => deps.workspace()?.statePath ?? null, file => {
      try { return readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'); }
      catch { return null; }
    }, name => this.packages.resolveName(name));
    this.catalog.registerBuiltins();
    this.management = new SkillManagement({
      registry, plans, builtins: () => this.catalog.builtinAll(), packages: this.packages,
      context: () => ({
        cwd: deps.workspace()?.statePath ?? null, binding: deps.binding(),
        enabled: deps.config()?.enabledWorkers.includes('skill') ?? false,
        allowed: deps.config()?.extraBusinessSkills ?? [],
      }),
    });
  }

  private async check(definition: SkillDefinitionLike, pkg?: SkillPackage): Promise<string[]> {
    const problems: string[] = [], { metadata, name } = definition, track = metadata?.track;
    try {
      const contract = skillContract(definition);
      problems.push(...await skillRequirements(definition, pkg));
      if (track === 'template') this.deps.digest.checkTemplate(definition);
      if (track !== undefined && !['agent', 'template'].includes(String(track))) problems.push('执行轨须为 agent 或 template。');
      if (track !== 'template' && !['worker-persona', 'setup'].includes(String(metadata?.kind)) && !contract) problems.push('启用任务前请填写参数、预期结果和完成标准（metadata.pa24）。');
      if (contract?.mode === 'business') assertToolDeclaration(metadata, ['pa24_work', 'pa24_memory', 'pa24_run'], name);
      if (contract?.mode === 'local') {
        if (Array.isArray(metadata?.tools) && metadata.tools.includes('ask_user_question')) problems.push('受管 Skill 的等待请声明并使用 pa24_run，不使用临时的 ask_user_question；这样补充、重启和计时始终归原运行。');
        const resolved = await this.deps.host.sessionController.resolveAgent(await this.deps.localSession());
        if ('error' in resolved) throw resolved.error;
        assertToolDeclaration(metadata, agentToolNames(resolved.agent), name);
      }
    } catch (error) { problems.push((error as Error).message); }
    return problems;
  }

  async change(input: Record<string, unknown>): Promise<unknown> {
    return this.deps.lease(async () => {
      const copied = typeof input.copyFrom === 'string' && input.copyFrom.startsWith('managed:')
        ? () => this.packages.capture(input.copyFrom, String(input.versionId ?? ''), input.workspaceBinding)
        : input.copyFrom ? () => this.management.capture(input.copyFrom, input.fingerprint, input.workspaceBinding) : undefined;
      const changed = await this.packages.change(input, copied);
      await this.refreshDispatchable();
      return changed;
    });
  }

  /** The managed business Skills the catalog holds, as the last read saw them: read when the workspace is bound
   * and after every Skill change. Which of them the Lead may dispatch to is read from the configuration at
   * each request, so a change of configuration needs no read. */
  dispatchable: DispatchableSkill[] = [];

  async refreshDispatchable(): Promise<void> {
    const repos = this.deps.repos();
    if (!repos) { this.dispatchable = []; return; }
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
    if (this.deps.repos() === repos) this.dispatchable = skills;
  }

  clearDispatchable(): void { this.dispatchable = []; }
}

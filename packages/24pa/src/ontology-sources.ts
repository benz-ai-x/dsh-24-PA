import type { SkillRunRow } from './repo/skill-run.js';
import type { SourceRegistry, SourceTarget } from './source-registry.js';

export function visibleTarget(sources: Awaited<ReturnType<SourceRegistry['visible']>>, target: SourceTarget) {
  return sources.find(row => row.id === target.sourceId && row.domain === target.domain && row.platform === target.platform
    && row.identityKey === target.identityKey && row.revision === target.registrationRevision && row.scopeHash === target.scopeHash
    && row.resource.kind === target.resource?.kind && row.resource.id === target.resource.id);
}

export async function assertSourceRead(registry: SourceRegistry, target: SourceTarget) {
  if (!visibleTarget(await registry.visible(), target)) throw new Error('原来源的连接或读取权限已改变，请核验后再查。');
}

/** Only the recorded business reads, not the plan's allowed write destinations.
 * Continuations also cover any context inherited from earlier runs. */
export async function planReadSummary(registry: SourceRegistry | undefined, run: SkillRunRow) {
  const scope = run.read_scope, inherited = !!run.snapshot.continuation;
  if (!registry || scope?.version !== 1 || !Array.isArray(scope.targets)) return { sources: [], complete: false, inherited };
  const visible = scope.targets.length ? await registry.visible() : [];
  const sources = scope.targets.flatMap(target => {
    const row = target && visibleTarget(visible, target);
    return row && registry.isOriginalConnection(target) ? [{ domain: row.domain, platform: row.platform, name: row.name }] : [];
  });
  return { sources, complete: scope.complete === true && sources.length === scope.targets.length, inherited };
}

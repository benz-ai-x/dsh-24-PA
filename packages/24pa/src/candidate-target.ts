import { materialFingerprint } from './material-draft.js';
import { selectSource, sourceScopeFingerprint } from './source-config.js';
import { sourceIdentityKey, type SourceRegistry, type SourceTarget } from './source-registry.js';
import type { Repos } from './repo.js';

export interface CandidateSources {
  registry: SourceRegistry;
  timeZone: string;
  bind(parameters: Record<string, unknown>): Promise<SourceTarget>;
}

export function candidateDestination(target: Pick<SourceTarget, 'sourceId' | 'platform' | 'domain' | 'identityKey' | 'resource' | 'registrationRevision' | 'scopeHash' | 'connectionHash'>, timeZone: string) {
  const { sourceId, platform, domain, identityKey, resource, registrationRevision, scopeHash, connectionHash } = target;
  return { sourceId, platform, domain, identityKey, resource, registrationRevision, scopeHash, connectionHash, timeZone };
}

export function candidateFingerprint(parameters: Record<string, unknown>, destination: unknown) {
  return materialFingerprint(destination ? { parameters, destination } : parameters);
}

/** A read of the candidate never initiates a platform probe. The cached
 * evidence is only a preview. The bound handler rechecks before execution. */
export async function candidatePreview(repos: Repos, sources: CandidateSources, parameters: Record<string, unknown>) {
  const { config, entries } = await sources.registry.list();
  let source;
  try {
    source = selectSource(config, parameters.start ? 'calendar' : 'todo', parameters).source;
  } catch {
    return null;
  }
  const row = entries.find(entry => entry.id === source.id);
  const proof = row?.evidence;
  if (!row?.revision || proof?.state !== 'verified' || !proof.identity || !proof.resource ||
      proof.capabilities.read !== 'allowed' || !['allowed', 'attemptable'].includes(proof.capabilities.create)) return null;
  const stored = await repos.sources.evidence(source.id);
  if (!stored || stored.registration_revision !== row.revision || stored.scope_hash !== sourceScopeFingerprint(source)
    || materialFingerprint(stored.evidence) !== materialFingerprint(proof)) return null;
  const destination = candidateDestination({ sourceId: source.id, platform: source.platform, domain: source.domain,
    identityKey: sourceIdentityKey(proof.identity), resource: proof.resource,
    registrationRevision: row.revision, scopeHash: stored.scope_hash, connectionHash: stored.connection_hash }, sources.timeZone);
  return { target: { source: source.name, platform: source.platform, resource: proof.resource.id },
    parametersFingerprint: candidateFingerprint(parameters, destination) };
}

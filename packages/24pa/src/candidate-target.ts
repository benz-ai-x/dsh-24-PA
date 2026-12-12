import { materialFingerprint, candidateParameters } from './material-draft.js';
import { selectSource, sourceScopeFingerprint } from './source-config.js';
import { sourceIdentityKey, type SourceRegistry, type SourceTarget } from './source-registry.js';
import type { Repos, ActionOperationRepo } from './repo.js';

export function noteOperationKey(noteId: string, version: number, candidateId: string, index: number) {
  const legacy = /^legacy-(\d+)-(\d+)$/.exec(candidateId);
  return `note.action:${noteId}:v${legacy?.[1] ?? version}:${legacy?.[2] ?? index}`;
}

/** Called inside a single SQLite transaction after preparation, before the
 * external handler can claim or dispatch the write. Conflicts roll back both
 * records. Never let a rejected parameter reserve the candidate. */
export async function registerNoteAction(repos: Repos, input: Parameters<ActionOperationRepo['begin']>[0]) {
  const { request } = input.params as Record<string, any>;
  const authorization = request._authorization;
  const { noteId, candidateId, versionId, parametersFingerprint, destination } = authorization;
  const parameters = candidateParameters(request);
  if (!destination || parametersFingerprint !== candidateFingerprint(parameters, destination))
    throw new Error('最终操作与所选候选不符。');
  const operation = await repos.operations.begin(input);
  const link = await repos.notes.linkAction({ note_id: noteId, candidate_id: candidateId, operation_id: input.id,
    version_id: versionId, parameters, authorization_record: authorization });
  if (link.operation_id !== input.id || link.version_id !== versionId
    || materialFingerprint(link.parameters) !== materialFingerprint(parameters)
    || materialFingerprint(link.authorization_record) !== materialFingerprint(authorization)
    || materialFingerprint(operation.row.params.request) !== materialFingerprint(request))
    throw new Error('该候选已有另一份授权或操作，请先核对。');
  return operation;
}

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

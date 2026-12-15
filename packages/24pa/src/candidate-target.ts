import type { NoteCandidate } from './handwriting.js';
import { materialFingerprint, candidateParameters } from './material-draft.js';
import { selectSource, sourceScopeFingerprint } from './source-config.js';
import { sourceIdentityKey, type SourceRegistry, type SourceTarget } from './source-registry.js';
import type { Repos, ActionOperationRepo } from './repo.js';

export function noteOperationKey(noteId: string, version: number, candidateId: string, index: number) {
  const legacy = /^legacy-(\d+)-(\d+)$/.exec(candidateId);
  return `note.action:${noteId}:v${legacy?.[1] ?? version}:${legacy?.[2] ?? index}`;
}

type NoteOperation = Parameters<ActionOperationRepo['begin']>[0];
interface NoteGrant extends Record<string, unknown> {
  noteId: string;
  versionId: string;
  candidateId: string;
  parametersFingerprint: string;
  destination: ReturnType<typeof candidateDestination>;
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validGrant(value: unknown): value is NoteGrant {
  return record(value) && record(value.destination)
    && ['noteId', 'versionId', 'candidateId', 'parametersFingerprint', 'owner', 'instruction'].every(key =>
      typeof value[key] === 'string' && value[key].trim().length > 0);
}

function isCandidateRequest(value: unknown): value is NoteCandidate & { _authorization: NoteGrant } {
  return record(value) && typeof value.summary === 'string' && !!value.summary.trim() && validGrant(value._authorization);
}

export function noteRequest(input: NoteOperation) {
  const params = input.params;
  if (!record(params) || !isCandidateRequest(params.request) || params.noteId !== params.request._authorization.noteId
    || params.versionId !== params.request._authorization.versionId || params.candidateId !== params.request._authorization.candidateId
    || params.parametersFingerprint !== params.request._authorization.parametersFingerprint) throw new Error('缺少匹配的候选授权。');
  return params.request;
}

/** Called inside a single SQLite transaction after preparation, before the
 * external handler can claim or dispatch the write. Conflicts roll back both
 * records. Never let a rejected parameter reserve the candidate. */
export async function registerNoteAction(repos: Repos<'notes' | 'operations'>, input: NoteOperation, request: ReturnType<typeof noteRequest>) {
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
export async function candidatePreview(repos: Repos<'sources'>, sources: CandidateSources, parameters: Record<string, unknown>) {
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

import { isDeepStrictEqual } from 'node:util';
import type { NoteCandidate } from './handwriting.js';
import { materialFingerprint, candidateParameters } from './material-draft.js';
import { selectSource, sourceScopeFingerprint } from './source-config.js';
import { sourceIdentityKey, type SourceRegistry, type SourceTarget } from './source-registry.js';
import type { Repos, ActionOperationRepo, ActionOperationRow, DataChannel } from './repo.js';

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

const unknownCandidate = (message: string) => Object.assign(new Error(message), { outcome: 'unknown' });
export const isCandidateOperation = (id: string) => id.startsWith('note.action:') || id.startsWith('minutes.action:');

/** A candidate owns its original platform intent across new work sessions
 * and preferences. Only these known creation contracts can be recovered. */
export function candidateCreation(row: ActionOperationRow | null, family: 'task' | 'calendar', args: Record<string, unknown>): { channel: DataChannel; args: Record<string, unknown> } | null {
  if (!row) return null;
  const { id } = row;
  const channel = row.action === `${family}.create` ? 'feishu'
    : row.action === (family === 'task' ? 'wecom_todo.create' : 'wecom_calendar.create') ? 'wecom' : null;
  const p = row.params, authorization = args._authorization as Record<string, unknown> ?? {};
  const scope = id.startsWith('note.action:') ? ['noteId', 'versionId', 'index'] : ['minutesId', 'index'];
  if (!channel || typeof p.summary !== 'string' || !p.summary.trim() || !row.work_item_id
    || typeof p.instruction !== 'string' || !p.instruction.trim()
    || scope.some(key => p[key] === undefined || !isDeepStrictEqual(p[key], authorization[key]))
    || (p.channel !== undefined && p.channel !== channel)
    || (channel === 'feishu' && (typeof p[family === 'task' ? 'tasklistId' : 'calendarId'] !== 'string' || !p[family === 'task' ? 'tasklistId' : 'calendarId']))
    || (family === 'calendar' && (p.kind !== 'create' || !p.start || !p.end || !(new Date(p.start) < new Date(p.end))))
    || (p.receiptFormat !== undefined && (p.receiptFormat !== `${channel}-${family}-v1`
      || ((channel === 'wecom' || family === 'calendar') && typeof p.timeZone !== 'string')))) {
    throw unknownCandidate('候选原操作的渠道、目标或授权身份不足，需先核对，不能按当前配置重建。');
  }
  const objectId = row.receipt?.[family === 'task' ? 'guid' : 'eventId'];
  if (row.status === 'succeeded' && (typeof objectId !== 'string' || !objectId.trim())) {
    throw unknownCandidate('候选原操作缺少可信对象回执，请先核对。');
  }
  return { channel, args: { summary: p.summary, due: p.due, timeZone: p.timeZone ?? null,
    start: p.start, end: p.end, calendarId: p.calendarId, channel,
    _tasklistId: p.tasklistId, _operationId: id, _instruction: p.instruction,
    _authorization: Object.fromEntries(['minutesId', 'noteId', 'versionId', 'index', 'sourceQuote', 'clarification', 'candidateId', 'owner', 'sourceSessionId', 'parametersFingerprint', 'instruction'].filter(key => p[key] !== undefined).map(key => [key, p[key]])) } };
}

/** Notes own the link/operation transaction. Candidate requests own the
 * frozen parameter comparison even when an adapter performs the write. */
export function candidateRegistration(
  repo: () => Pick<ActionOperationRepo, 'begin'>, registerNote: ActionOperationRepo['begin'],
): ActionOperationRepo['begin'] {
  return async input => {
    const { id, action, params } = input;
    const operation = id.startsWith('note.action:') && record(params) && params.destination
      ? await registerNote(input) : await repo().begin(input);
    const { row } = operation;
    if (row.action === action && isCandidateOperation(id)) {
      const normalized = JSON.parse(JSON.stringify(params));
      if (Object.keys(row.params).some(key => !isDeepStrictEqual(row.params[key], normalized[key]))) {
        throw unknownCandidate('候选已有不同的原操作参数，不能改写原渠道或授权后重试。');
      }
    }
    return operation;
  };
}

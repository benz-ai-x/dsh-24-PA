import type { EvidenceRef, ObjectRef, ObjectView } from './ontology-types.js';
import type { ActionOperationRow, Repos, NoteVersionRow, ReviewDecisionRow } from './repo.js';
import type { NoteActionLink } from './repo/notes.js';
import { candidateUnknowns, type NoteCandidate } from './handwriting.js';
import { candidateParameters, materialFingerprint } from './material-draft.js';
import { noteDerivedContent } from './note-derivation.js';
import { documentText, parseNoteDocument, registeredStatus } from './note-document.js';

type NoteKind = 'noteVersion' | 'reviewDecision' | 'candidateAction' | 'actionAuthorization';

const present = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const candidateId = (version: NoteVersionRow, candidate: NoteCandidate, index: number) =>
  candidate.id ?? `legacy-${version.version}-${index}`;

// The opaque card carries the scope actually presented at review. Do not infer
// a broader scope from today's ability to reconstruct derived content.
function reviewScope(decision: ReviewDecisionRow) {
  if (decision.token?.endsWith(':body')) return 'body';
  if (decision.token?.endsWith(':derived')) return 'bodyAndCandidates';
  return 'unknown';
}

function snapshotText(version: NoteVersionRow): string | null {
  try {
    const doc = parseNoteDocument(version.doc_snapshot);
    const status = registeredStatus(doc);
    return doc.children.filter(node => node !== status)
      .map(node => typeof node === 'string' ? node : documentText(node)).join('\n').trim() || null;
  } catch { return null; }
}

async function readSnapshot(repos: Repos, owner: string, ref: ObjectRef) {
  const versionId = ref.kind === 'noteVersion' ? ref.id : ref.versionId;
  if (!present(versionId) || (ref.kind !== 'noteVersion' && !present(ref.noteId))) throw new Error('请指定笔记和精确版本。');
  const version = await repos.notes.getVersion(versionId);
  if (!version || (ref.versionId !== undefined && ref.versionId !== version.id)
    || (ref.noteId !== undefined && ref.noteId !== version.note_id)
    || (ref.version !== undefined && ref.version !== version.version)) throw new Error('笔记与所选版本不匹配。');

  const noteId = version.note_id;
  const [latest, decisions, links] = await Promise.all([
    repos.notes.latestVersion(noteId), repos.notes.decisionsOf(noteId), repos.notes.actionLinks(noteId),
  ]);
  const reference = (kind: NoteKind, id: string): ObjectRef => ({ workspaceId: ref.workspaceId, kind, id, noteId, versionId, version: version.version });
  const noteRef = reference('noteVersion', version.id);
  const recorded = decisions.filter(row => row.version_id === version.id);
  if (recorded.length > 1) throw new Error('该版本有多条审核凭证，请先核对决定。');
  const decision = recorded[0];
  const ownerReviewed = !!decision && present(owner) && decision.reviewer_open_id === owner && decision.fingerprint === version.fingerprint;
  const approved = ownerReviewed && decision?.decision === 'approve';
  const scope = decision ? reviewScope(decision) : null;
  const content = noteDerivedContent(version);
  const derived = content.derivedStatus === 'ready' && scope !== 'body';
  const candidates: NoteCandidate[] = derived && Array.isArray(content.candidates) ? content.candidates : [];
  const items = candidates.map((candidate, index) => ({
    id: candidateId(version, candidate, index), index, candidate, parameters: candidateParameters(candidate),
  }));
  const current = latest?.id === version.id;
  const frozen: EvidenceRef = { source: noteRef, fact: 'frozenContent', observedAt: version.created_at.toISOString(), value: { fingerprint: version.fingerprint } };
  const review: EvidenceRef | null = decision ? {
    source: reference('reviewDecision', decision.id), fact: 'contentReview', observedAt: decision.decided_at.toISOString(),
    value: { decision: decision.decision, scope, ownerReviewed, fingerprint: decision.fingerprint },
  } : null;
  return { version, noteRef, reference, current, decision, ownerReviewed, approved, scope, derived, content, items, links, frozen, review };
}

type Snapshot = Awaited<ReturnType<typeof readSnapshot>>;
type Item = Snapshot['items'][number];

function matchesCandidate(operation: ActionOperationRow | null, version: NoteVersionRow, item: Item): operation is ActionOperationRow {
  const params = operation?.params;
  return !!operation && params?.noteId === version.note_id && params.versionId === version.id && params.index === item.index;
}

function grantMatches(link: NoteActionLink, item: Item, owner: string): boolean {
  const grant = link.authorization_record;
  return !!grant && present(owner) && grant.owner === owner && present(grant.instruction)
    && grant.versionId === link.version_id && grant.noteId === link.note_id && grant.candidateId === item.id
    && grant.index === item.index && grant.parametersFingerprint === materialFingerprint(link.parameters);
}

function grantEvidence(snapshot: Snapshot, link: NoteActionLink, complete: boolean): EvidenceRef {
  return { source: snapshot.reference('actionAuthorization', link.operation_id), fact: 'actionAuthorization',
    observedAt: link.created_at.toISOString(), value: { complete, parametersFingerprint: materialFingerprint(link.parameters) } };
}

/** Local, version-specific history. Never hand the caller a raw review card,
 * document XML, operation response, or authorization/session record. */
export async function readNoteObject(repos: Repos, ownerOpenId: string, ref: ObjectRef): Promise<ObjectView> {
  if (ref.kind !== 'noteVersion' && ref.kind !== 'reviewDecision' && ref.kind !== 'candidateAction' && ref.kind !== 'actionAuthorization')
    throw new Error('不支持的资料对象。');
  const snapshot = await readSnapshot(repos, ownerOpenId, ref);
  const { version, noteRef, reference, current, review, decision, approved, scope, content, items, frozen } = snapshot;
  const view: ObjectView = {
    ref: reference(ref.kind, ref.id), facts: { current, approved, scope },
    relations: [], evidence: [frozen], missing: [],
  };
  if (review) {
    view.evidence.push(review);
    if (!snapshot.ownerReviewed) view.missing.push('缺少当前主人对该内容指纹的审核凭证。');
    if (scope === 'unknown') view.missing.push('旧凭证未记录审核范围。');
  } else view.missing.push('该版本没有人工审核凭证。');
  if (content.derivedStatus !== 'ready') view.missing.push('缺少正文与候选同源的证明，不能沿用派生内容。');

  if (ref.kind === 'noteVersion') {
    const transcript = snapshot.derived ? content.transcript : snapshotText(version);
    if (!present(transcript)) view.missing.push('冻结正文无法读取。');
    Object.assign(view.facts, { status: version.status, transcript, summary: snapshot.derived ? content.summary || null : null, fingerprint: version.fingerprint,
      lastVerification: version.verified_at ? { result: version.verify_result, at: version.verified_at.toISOString() } : null });
    if (review) view.relations.push({ purpose: 'reviewedBy', target: review.source, evidence: [review] });
    for (const item of items) view.relations.push({ purpose: 'hasCandidate', target: reference('candidateAction', item.id), evidence: [frozen] });
    return view;
  }
  if (ref.kind === 'reviewDecision') {
    if (!review || decision?.id !== ref.id) throw new Error('人工审核凭证不属于所选版本。');
    Object.assign(view.facts, review.value, { decidedAt: review.observedAt, documentSync: decision.doc_sync_status });
    view.relations.push({ purpose: 'reviews', target: noteRef, evidence: [review] });
    return view;
  }

  const links = snapshot.links.filter(link => link.version_id === version.id);
  if (ref.kind === 'candidateAction') {
    const item = items.find(entry => entry.id === ref.id);
    if (!item) throw new Error('所选版本中没有可核验的这条候选行动。');
    const link = links.find(row => row.candidate_id === item.id);
    const authorized = !!link && grantMatches(link, item, ownerOpenId);
    Object.assign(view.facts, { parameters: item.parameters, parametersFingerprint: materialFingerprint(item.parameters), authorized,
      sourceQuote: item.candidate.sourceQuote ?? null, unknowns: candidateUnknowns(item.candidate, item.index, content.unknowns ?? []) });
    view.relations.push({ purpose: 'derivedFrom', target: noteRef, evidence: [frozen] });
    if (!present(item.candidate.sourceQuote)) view.missing.push('候选行动缺少原文引文。');
    if (!authorized) view.missing.push('缺少当前主人对该版本、该候选及最终参数的完整行动授权。');
    if (link) {
      const grant = grantEvidence(snapshot, link, authorized);
      view.evidence.push(grant);
      view.relations.push({ purpose: 'authorizationRecord', target: grant.source, evidence: [grant] });
    }
    return view;
  }
  const link = links.find(row => row.operation_id === ref.id);
  if (!link) throw new Error('行动授权不属于所选版本。');
  const item = items.find(entry => entry.id === link.candidate_id);
  const complete = !!item && grantMatches(link, item, ownerOpenId);
  const grant = grantEvidence(snapshot, link, complete);
  view.evidence.push(grant);
  Object.assign(view.facts, grant.value, { recordedAt: grant.observedAt });
  if (!complete) view.missing.push('原行动授权的主人、版本、候选或最终参数依据不完整。');
  if (item) view.relations.push({ purpose: 'selectedCandidate', target: reference('candidateAction', item.id), evidence: [grant] });
  const operation = await repos.operations.get(link.operation_id);
  if (!item || !matchesCandidate(operation, version, item)) {
    view.missing.push('缺少与该候选一致的外部操作记录。');
  } else {
    const target: ObjectRef = { workspaceId: ref.workspaceId, kind: 'operation', id: operation.id };
    const proof = { source: target, fact: 'execution', observedAt: operation.updated_at.toISOString(), value: { status: operation.status } };
    view.evidence.push(proof);
    view.relations.push({ purpose: 'operation', target, evidence: [proof] });
  }
  return view;
}

interface MaterialOutcome {
  workId: string;
  runId: string;
  results: { ok: boolean; operationId?: string; reused?: boolean }[];
}

/** Only the bound local owner panel supplies this separate, single-item
 * confirmation. Never spread caller fields into the material write handler. */
export async function executeCandidate(repos: Repos, ownerOpenId: string, ref: ObjectRef, params: Record<string, unknown>,
  change: (input: Record<string, unknown>) => Promise<unknown>, verify: (noteId: string, versionId: string) => Promise<void>): Promise<unknown> {
  if (ref.kind !== 'candidateAction') throw new Error('只能执行候选行动。');
  const auth = params.authorization as Record<string, unknown> | undefined;
  if (auth?.confirmed !== true || Object.keys(auth).some(key =>
    !['confirmed', 'noteId', 'versionId', 'candidateId', 'parametersFingerprint', 'instruction'].includes(key))
    || !present(auth.instruction) || auth.instruction.length > 2000
    || auth.noteId !== ref.noteId || auth.versionId !== ref.versionId || auth.candidateId !== ref.id || !present(auth.parametersFingerprint)) {
    throw new Error('缺少行动授权。请主人单独确认该笔记版本、所选候选行动和最终参数。');
  }
  if (!present(params.requestId) || params.requestId.length > 200) throw new Error('行动授权需要唯一请求编号。');
  const { version, current, approved, scope, items, links, content } = await readSnapshot(repos, ownerOpenId, ref);
  if (!approved || !current || version.status !== 'approved' || scope !== 'bodyAndCandidates') {
    throw new Error('缺少当前主人对本版正文和候选的有效审核凭证。');
  }
  const item = items.find(entry => entry.id === ref.id);
  if (!item || materialFingerprint(item.parameters) !== auth.parametersFingerprint) throw new Error('行动授权与所选候选的最终参数不符。');
  if (candidateUnknowns(item.candidate, item.index, content.unknowns ?? []).length || !!item.candidate.start !== !!item.candidate.end) {
    throw new Error('候选行动仍有疑点或缺少完整时间，请先补齐并确认最终参数。');
  }
  const previous = links.find(row => row.candidate_id === item.id);
  if (previous && (previous.version_id !== version.id || !grantMatches(previous, item, ownerOpenId)
    || materialFingerprint(previous.parameters) !== auth.parametersFingerprint)) {
    throw new Error('已有行动授权属于其他版本、主体或参数，请先核对原操作。');
  }

  let outcome: MaterialOutcome;
  try {
    // A repeated request can return a cached material result before the usual
    // write-time document check. Revalidate that case independently.
    if (previous) await verify(version.note_id, version.id);
    outcome = await change({ action: 'adopt_actions', noteId: version.note_id, versionId: version.id,
      candidateIds: [item.id], requestId: params.requestId, instruction: auth.instruction }) as MaterialOutcome;
  } catch {
    throw new Error('未取得执行回执。请核对主人身份、原稿、远端内容版本或原请求状态。');
  }
  const result = outcome.results[0];
  if (!result?.ok || !result.operationId) throw new Error('候选行动没有成功回执。请核对目标权限和原操作，结果未知时不要重试。');
  const operation = await repos.operations.get(result.operationId);
  const nativeId = item.candidate.start ? operation?.receipt?.eventId : operation?.receipt?.guid;
  if (!matchesCandidate(operation, version, item) || operation.status !== 'succeeded' || !present(nativeId)) {
    throw new Error('缺少与本次行动一致的成功回执，请先核对原操作。');
  }
  return { operationId: operation.id, status: operation.status, workId: outcome.workId, runId: outcome.runId, reused: !!result.reused };
}

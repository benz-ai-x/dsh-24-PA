import type { EvidenceRef, ObjectRef, ObjectView } from './ontology-types.js';
import type { ActionOperationRow, Repos, NoteVersionRow } from './repo.js';
import { absoluteInstant } from './calendar-time.js';
import { todoDue } from './source-todo-writes.js';
import { noteOperationKey, candidateDestination, candidateFingerprint, candidatePreview, type CandidateSources } from './candidate-target.js';
import { assertSourceRead, matchesOperationSource } from './ontology-sources.js';
import type { SourceTarget } from './source-registry.js';
import { frozenTarget } from './source-write-proof.js';
import { sourceObjectId } from './repo/source-projection.js';
import type { NoteActionLink } from './repo/notes.js';
import { candidateUnknowns, type NoteCandidate } from './handwriting.js';
import { candidateParameters, materialFingerprint } from './material-draft.js';
import { noteDerivedContent, reviewScope } from './note-derivation.js';
import { snapshotText } from './note-document.js';

type NoteKind = 'noteVersion' | 'reviewDecision' | 'candidateAction' | 'actionAuthorization';

const present = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const candidateId = (version: NoteVersionRow, candidate: NoteCandidate, index: number) =>
  candidate.id ?? `legacy-${version.version}-${index}`;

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
  const material = await repos.notes.material(noteId);
  const current = latest?.id === version.id && (!material || (version.content?.materialRevision
    ? material.revision === version.content.materialRevision : material.edited_by === 'recognition'));
  const frozen: EvidenceRef = { source: noteRef, fact: 'frozenContent', observedAt: version.created_at.toISOString(), value: { fingerprint: version.fingerprint } };
  const review: EvidenceRef | null = decision ? {
    source: reference('reviewDecision', decision.id), fact: 'contentReview', observedAt: decision.decided_at.toISOString(),
    value: { decision: decision.decision, scope, ownerReviewed, fingerprint: decision.fingerprint },
  } : null;
  return { version, material, noteRef, reference, current, decision, ownerReviewed, approved, scope, derived, content, items, links, frozen, review };
}

type Snapshot = Awaited<ReturnType<typeof readSnapshot>>;
type Item = Snapshot['items'][number];

function matchesCandidate(operation: ActionOperationRow | null, version: NoteVersionRow, item: Item): operation is ActionOperationRow {
  const params = operation?.params;
  return !!operation && params?.noteId === version.note_id && params.versionId === version.id && params.index === item.index;
}

// Historical operations can predate the material link. They still reserve
// their original action. A read must never backfill a grant on their behalf.
async function historicalAction(repos: Repos, snapshot: Snapshot, item: Item) {
  const { version, material } = snapshot;
  const noteKey = noteOperationKey(version.note_id, version.version, item.id, item.index);
  const source = material?.source;
  const index = source?.kind === 'meeting-minutes' ? source.candidateIds?.indexOf(item.id) ?? -1 : -1;
  const minutesId = source?.kind === 'meeting-minutes' && index >= 0 ? source.minutesId : null;
  const prior = minutesId && await repos.operations.get(`minutes.action:${minutesId}:${index}`);
  const operation = prior || await repos.operations.get(noteKey);
  if (!operation) {
    // Old minutes marked as executed without an identifiable per-item
    // record cannot be safely replayed from a fresh note.
    if (minutesId && (await repos.minutes.get(minutesId))?.status === 'actions_taken')
      return { operation: null, parameters: undefined };
    return null;
  }
  let parameters: Record<string, unknown> | undefined;
  if (prior) {
    if (prior.params?.minutesId === minutesId && prior.params.index === index)
      parameters = candidateParameters(prior.params.request ?? prior.params);
  } else if (operation.params?.noteId === version.note_id && present(operation.params.versionId)) {
    const original = await repos.notes.getVersion(operation.params.versionId);
    const position = operation.params.index;
    const candidate = original && noteDerivedContent(original).candidates?.[position];
    if (original?.note_id === version.note_id && Number.isInteger(position) && candidate
      && candidateId(original, candidate, position) === item.id
      && noteKey === `note.action:${version.note_id}:v${original.version}:${position}`)
      parameters = candidateParameters(operation.params.request ?? candidate);
  }
  return { operation, parameters };
}

function grantMatches(link: NoteActionLink, item: Item, owner: string): boolean {
  const grant = link.authorization_record;
  return !!grant && present(owner) && grant.owner === owner && present(grant.instruction)
    && grant.versionId === link.version_id && grant.noteId === link.note_id && grant.candidateId === item.id
    && grant.index === item.index && grant.parametersFingerprint === candidateFingerprint(link.parameters, grant.destination)
    && materialFingerprint(link.parameters) === materialFingerprint(item.parameters);
}

function grantEvidence(snapshot: Snapshot, link: NoteActionLink, complete: boolean): EvidenceRef {
  return { source: snapshot.reference('actionAuthorization', link.operation_id), fact: 'actionAuthorization',
    observedAt: link.created_at.toISOString(), value: { complete, parametersFingerprint: candidateFingerprint(link.parameters, link.authorization_record?.destination) } };
}

/** Local, version-specific history. Never hand the caller a raw review card,
 * document XML, operation response, or authorization/session record. */
export async function readNoteObject(repos: Repos, ownerOpenId: string, ref: ObjectRef, sources?: CandidateSources): Promise<ObjectView> {
  if (ref.kind !== 'noteVersion' && ref.kind !== 'reviewDecision' && ref.kind !== 'candidateAction' && ref.kind !== 'actionAuthorization')
    throw new Error('不支持的资料对象。');
  const snapshot = await readSnapshot(repos, ownerOpenId, ref);
  return describeNote(repos, ownerOpenId, ref, snapshot, sources);
}

async function describeNote(repos: Repos, ownerOpenId: string, ref: ObjectRef, snapshot: Snapshot, sources?: CandidateSources): Promise<ObjectView> {
  const { version, noteRef, reference, current, review, decision, approved, scope, content, items, frozen } = snapshot;
  const view: ObjectView = {
    ref: reference(ref.kind as NoteKind, ref.id), facts: { current, approved, scope },
    relations: [], evidence: [frozen], missing: [],
  };
  if (review) {
    view.evidence.push(review);
    if (!snapshot.ownerReviewed) view.missing.push('缺少当前主人对该内容指纹的审核凭证。');
    if (scope === 'unknown') view.missing.push('旧凭证未记录审核范围。');
  } else view.missing.push('该版本没有人工审核凭证。');
  if (content.derivedStatus !== 'ready') view.missing.push('缺少正文与候选同源的证明，不能沿用派生内容。');

  if (ref.kind === 'noteVersion') {
    const transcript = snapshot.derived ? content.transcript : snapshotText(version.doc_snapshot);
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
    const issue = actionIssue(item, snapshot, sources?.timeZone);
    if (!present(item.candidate.sourceQuote)) view.missing.push('候选行动缺少原文引文。');
    else if (!snapshot.content.transcript?.includes(item.candidate.sourceQuote)) view.missing.push('引文未在本版转写中找到，请对照原稿核对。');
    if (issue) view.missing.push(issue);
    const prior = snapshot.links.find(row => row.candidate_id === item.id);
    const historical = prior ? null : await historicalAction(repos, snapshot, item);
    if (historical) {
      view.missing.push('旧操作没有完整单项授权，请先核对原对象，不能重新创建。');
      const { operation, parameters } = historical;
      if (operation && parameters) {
        view.facts.receipt = { operationId: operation.id, status: operation.status };
        if (materialFingerprint(parameters) !== materialFingerprint(item.parameters))
          view.facts.changeProposal = { previous: parameters, proposed: item.parameters };
      }
    }
    const eligible = !historical && !issue && current && approved && scope === 'bodyAndCandidates' && version.status === 'approved' && !prior;
    if (!current) view.missing.push('仅当前稿件的最新审核版本可办理。');
    if (prior && !link) view.missing.push('其他版本已有关联行动，请核对原对象。参数变化仅作为修改建议。');
    if (prior && !link && materialFingerprint(prior.parameters) !== materialFingerprint(item.parameters))
      view.facts.changeProposal = { previous: prior.parameters, proposed: item.parameters };
    const preview = sources && eligible ? await candidatePreview(repos, sources, item.parameters) : null;
    if (eligible && !preview) view.missing.push('请先核对办理位置和当前权限。');
    Object.assign(view.facts, { timeZone: sources?.timeZone, executable: !!preview, needsTargetCheck: eligible && !preview, ...preview });
    if (authorized) view.facts.parametersFingerprint = link.authorization_record.parametersFingerprint;
    if (link && sources) {
      const operation = await repos.operations.get(link.operation_id);
      if (matchesCandidate(operation, version, item)) {
        const nativeId = authorized && operation.status === 'succeeded'
          ? await confirmedObject(operation, item, sources, String(view.facts.parametersFingerprint)).catch(() => null) : null;
        view.facts.receipt = { operationId: operation.id, status: operation.status, ...(nativeId && { nativeId }) };
        if (nativeId) {
          const target = operation.params.sourceTarget as SourceTarget;
          view.facts.target = { source: operation.params.sourceName ?? target.sourceId, platform: target.platform, resource: target.resource.id };
          view.facts.timeZone = operation.params.destination?.timeZone;
        } else view.missing.push('请核对原操作回执和当前来源权限，勿重复创建。');
      } else view.missing.push('缺少与行动一致的操作记录，请核对原授权。');
    }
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

export async function materialCandidates(repos: Repos, owner: string, version: ObjectRef, sources: CandidateSources) {
  const snapshot = await readSnapshot(repos, owner, version);
  return Promise.all(snapshot.items.map(item => describeNote(repos, owner, snapshot.reference('candidateAction', item.id), snapshot, sources)));
}

function actionIssue(item: Item, snapshot: Snapshot, zone?: string) {
  if (snapshot.items.filter(entry => entry.id === item.id).length !== 1) return '候选行动编号不唯一。';
  if (candidateUnknowns(item.candidate, item.index, snapshot.content.unknowns ?? []).length
    || !!item.candidate.start !== !!item.candidate.end) return '候选行动仍有疑点或缺少完整时间，请先补齐并确认最终参数。';
  const { start, end, due, assigneeIds } = item.candidate;
  if (start && (due !== undefined || assigneeIds !== undefined)) return '日程不能带待办截止日期或负责人，请先修改。';
  try {
    if (start && end && absoluteInstant(start) >= absoluteInstant(end)) throw new Error();
    if (due && zone) todoDue(due, zone);
  } catch { return '候选日期或起止时间无效，请先修改。'; }
  return null;
}

async function confirmedObject(operation: ActionOperationRow, item: Item, sources: CandidateSources, fingerprint: string) {
  const target = frozenTarget(operation);
  const nativeId = item.candidate.start ? operation.receipt?.eventId : operation.receipt?.guid;
  if (!target || !present(nativeId) || !operation.receipt?.sourceTarget || !matchesOperationSource(operation, target)
    || operation.params.kind !== 'create' || target.domain !== (item.candidate.start ? 'calendar' : 'todo')
    || operation.receipt.platformAccepted !== true || operation.receipt.kind !== 'create'
    || (target.domain === 'todo' && operation.receipt.objectId !== sourceObjectId(target, nativeId))
    || operation.params.requestHash !== materialFingerprint(operation.params.request)
    || operation.params.request._authorization?.parametersFingerprint !== fingerprint
    || materialFingerprint(candidateParameters(operation.params.request)) !== materialFingerprint(item.parameters)
    || operation.params.candidateId !== item.id
    || operation.params.parametersFingerprint !== fingerprint
    || candidateFingerprint(item.parameters, candidateDestination(target, operation.params.destination?.timeZone)) !== fingerprint) return null;
  await assertSourceRead(sources.registry, target);
  return nativeId;
}

interface MaterialOutcome {
  workId: string;
  runId: string;
  results: { ok: boolean; operationId?: string; reused?: boolean }[];
}

/** Only the bound local owner panel supplies this separate, single-item
 * confirmation. Never spread caller fields into the material write handler. */
export async function executeCandidate(repos: Repos, ownerOpenId: string, ref: ObjectRef, params: Record<string, unknown>,
  change: (input: Record<string, unknown>, target: SourceTarget) => Promise<unknown>, verify: (noteId: string, versionId: string) => Promise<void>, sources: CandidateSources): Promise<unknown> {
  if (ref.kind !== 'candidateAction') throw new Error('只能执行候选行动。');
  const auth = params.authorization as Record<string, unknown> | undefined;
  if (auth?.confirmed !== true || Object.keys(auth).some(key =>
    !['confirmed', 'noteId', 'versionId', 'candidateId', 'parametersFingerprint', 'instruction'].includes(key))
    || !present(auth.instruction) || auth.instruction.length > 2000
    || auth.noteId !== ref.noteId || auth.versionId !== ref.versionId || auth.candidateId !== ref.id || !present(auth.parametersFingerprint)) {
    throw new Error('缺少行动授权。请主人单独确认该笔记版本、所选候选行动和最终参数。');
  }
  if (!present(params.requestId) || params.requestId.length > 200) throw new Error('行动授权需要唯一请求编号。');
  const snapshot = await readSnapshot(repos, ownerOpenId, ref);
  const { version, current, approved, scope, items, links } = snapshot;
  if (!approved || !current || version.status !== 'approved' || scope !== 'bodyAndCandidates') {
    throw new Error('缺少当前主人对本版正文和候选的有效审核凭证。');
  }
  const item = items.find(entry => entry.id === ref.id);
  if (!item) throw new Error('行动授权与所选候选的最终参数不符。');
  const previous = links.find(row => row.candidate_id === item.id);
  if (!previous && await historicalAction(repos, snapshot, item)) throw new Error('已有旧操作，请核对原授权和回执，不重新创建。');
  if (previous && !await repos.operations.get(previous.operation_id)) throw new Error('已有行动授权缺少操作，请核对原记录。');
  if (previous && (previous.version_id !== version.id || !grantMatches(previous, item, ownerOpenId)
    || previous.authorization_record.parametersFingerprint !== auth.parametersFingerprint)) {
    throw new Error('已有行动授权属于其他版本、主体或参数，请先核对原操作。');
  }
  const issue = actionIssue(item, snapshot, sources.timeZone);
  if (issue) throw new Error('行动授权未通过。' + issue);
  const preview = await candidatePreview(repos, sources, item.parameters);
  if (!preview || preview.parametersFingerprint !== auth.parametersFingerprint)
    throw new Error('行动授权与本次参数或办理位置不符，请重新核对来源和权限。');
  const target = await sources.bind(item.parameters);
  if (candidateFingerprint(item.parameters, candidateDestination(target, sources.timeZone)) !== auth.parametersFingerprint)
    throw new Error('办理位置或账号已变化，请重新核对行动授权。');
  await assertSourceRead(sources.registry, target);

  let outcome: MaterialOutcome;
  try {
    // A repeated request can return a cached material result before the usual
    // write-time document check. Revalidate that case independently.
    if (previous) await verify(version.note_id, version.id);
    outcome = await change({ action: 'adopt_actions', noteId: version.note_id, versionId: version.id,
      candidateIds: [item.id], requestId: params.requestId, instruction: auth.instruction }, target) as MaterialOutcome;
  } catch {
    throw new Error('未取得执行回执。请核对主人身份、原稿、远端内容版本或原请求状态。');
  }
  const result = outcome.results[0];
  if (!result?.ok || !result.operationId) throw new Error('候选行动没有成功回执。请核对目标权限和原操作，结果未知时不要重试。');
  const operation = await repos.operations.get(result.operationId);
  const grant = (await repos.notes.actionLinks(version.note_id)).find(link => link.candidate_id === item.id);
  const nativeId = matchesCandidate(operation, version, item) && operation.status === 'succeeded'
    && grant && grant.operation_id === operation.id && grant.version_id === version.id && grantMatches(grant, item, ownerOpenId)
    && await confirmedObject(operation, item, sources, auth.parametersFingerprint);
  if (!operation || !nativeId || grant?.authorization_record.parametersFingerprint !== auth.parametersFingerprint) {
    throw new Error('缺少与本次行动一致的成功回执，请先核对原操作。');
  }
  return { operationId: operation.id, status: operation.status, workId: outcome.workId, runId: outcome.runId, reused: !!result.reused || !!previous, nativeId };
}

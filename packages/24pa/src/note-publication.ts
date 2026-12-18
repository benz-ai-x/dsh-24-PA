import type { ActionOperationRow, NoteVersionRow, Repos } from './repo.js';
import { newReviewToken, reviewCard, REVIEW_TOKEN_TTL_MS } from './handwriting.js';
import { noteDerivedContent } from './note-derivation.js';
import { hash } from './util.js';

export interface PublicationRequest {
  noteId: string;
  workItemId: string;
  contentKey: string;
  legacyParamsKey: string;
  republish: boolean;
  materialRevision?: number;
  recognitionDigest?: string;
}

// Old records may lack a link. Every link that is present has to agree
// before we use it in a card, a recovery result or another receipt.
function documentLink(...values: unknown[]): string | null {
  let link: string | null = null;
  for (const value of values) {
    if (value == null || value === '') continue;
    if (typeof value !== 'string' || (link && link !== value))
      throw new Error('文档回执中的链接与发布记录不符，请先核对。');
    link = value;
  }
  return link;
}

/** A refresh reads an existing document, so until its final receipt is
 * committed only the verified read can stand in for a creation receipt. */
function checkFrozenReceipt(operation: ActionOperationRow, frozen: NoteVersionRow | null, readDocumentId?: string) {
  const { params, receipt, status } = operation;
  const fromRead = params.republish === true && status !== 'succeeded' ? readDocumentId : undefined;
  if (!frozen?.doc_id || (receipt?.docId ?? fromRead) !== frozen.doc_id
    || (readDocumentId && readDocumentId !== frozen.doc_id)
    || (receipt?.versionId != null && receipt.versionId !== frozen.id)
    || (receipt?.fingerprint != null && receipt.fingerprint !== frozen.fingerprint)
    || (receipt?.revision != null && frozen.doc_revision != null && receipt.revision !== frozen.doc_revision)
    || (params.materialRevision != null && frozen.content?.materialRevision != null
      && params.materialRevision !== frozen.content.materialRevision)
    || params.noteId !== frozen.note_id || params.version !== frozen.version)
    throw new Error('发布版本与文档回执不符，请先核对。');
  return { ...frozen, doc_url: documentLink(frozen.doc_url, receipt?.docUrl) };
}

// Refreshes share a document, but each frozen version has its own revision
// and fingerprint. Check each against its own receipts, back to creation.
export async function verifiedPublication(repos: Repos, operation: ActionOperationRow | null,
  frozen: NoteVersionRow | null, readDocumentId?: string) {
  if (!frozen?.doc_id) throw new Error('缺少冻结版本或文档标识，请核对文档回执。');
  let version = frozen;
  let publication = operation;
  let url: string | null = null;
  while (true) {
    // Legacy versions may lack a publication. Their frozen data still
    // participates in the check and does not cut off earlier receipts.
    const checked = publication ? checkFrozenReceipt(publication, version, readDocumentId) : version;
    const createdUrl = await creationLink(repos, version.note_id, version.version, frozen.doc_id, publication?.id);
    url = documentLink(url, checked.doc_url, createdUrl);
    const prior = version.content?.previousVersion;
    if (prior == null) break;
    if (!Number.isSafeInteger(prior) || prior < 1 || prior >= version.version)
      throw new Error('刷新版本顺序异常，请先核对文档回执。');
    const previous = await repos.notes.getVersion(`${frozen.note_id}:v${prior}`);
    if (!previous || previous.version !== prior || previous.note_id !== frozen.note_id || previous.doc_id !== frozen.doc_id)
      throw new Error('原版本与刷新后的文档回执不符，请先核对。');
    version = previous;
    publication = await repos.notes.publicationForVersion(version.note_id, version.version);
  }
  return { ...frozen, doc_url: url };
}

async function creationLink(repos: Repos, noteId: string, version: number, docId: string | undefined, publicationId?: string) {
  const creations = await repos.notes.documentCreationsForVersion(noteId, version, publicationId);
  let url: string | null = null;
  for (const created of creations) {
    const document = created.receipt?.result?.data?.document;
    if (created.action !== 'note.document.create' || created.params?.noteId !== noteId || created.params?.version !== version)
      throw new Error('文档回执与原建文结果不符，请先核对。');
    // Before the parent records a document ID, ExternalOperations can
    // resume only the exact child key that the next write would use.
    if (!docId) {
      if (created.id !== publicationId + ':create') throw new Error('原建文操作无法安全续办，请先核对文档回执。');
      if (created.status !== 'succeeded') continue;
    }
    if (created.status !== 'succeeded' || !document?.document_id || (docId && document.document_id !== docId))
      throw new Error('文档回执与原建文结果不符，请先核对。');
    url = documentLink(url, document.url);
  }
  return url;
}

// A staged document can predate its frozen version.
export async function verifyCreatedDocument(repos: Repos, operation: ActionOperationRow) {
  const { receipt, params, id } = operation;
  if (params.republish) return documentLink(receipt?.docUrl);
  return documentLink(receipt?.docUrl, await creationLink(repos, params.noteId, params.version, receipt?.docId, id));
}

function publicationKeys(input: PublicationRequest) {
  const base = `note.publish:${input.workItemId}:content:${input.contentKey}`;
  const legacyKey = (row: ActionOperationRow) => row.work_item_id === input.workItemId && Number.isSafeInteger(row.params?.version)
    && row.id === `note.publish:${input.workItemId}:${hash(`${input.noteId}:v${row.params.version}\n${input.legacyParamsKey}`)}`;
  return { base, legacyKey };
}

/** Preserve the PostgreSQL lookup order and operation identities. */
function matchPostgresPublication(input: PublicationRequest, attempts: ActionOperationRow[]) {
  const { base, legacyKey } = publicationKeys(input);
  const revision = input.materialRevision;
  const matched = attempts.find(row => row.id === base) ?? (revision ? attempts.find(row =>
    row.params.materialRevision === revision && row.params.contentKey === input.contentKey) : undefined) ?? attempts.find(legacyKey);
  return { id: base, matched };
}

/** Older operations encoded the raw recognition and candidate number in the
 * key. The intermediate format knew the content but had no draft revision.
 * Resolve both under the same lock as reservation of a new candidate. */
async function matchSqlitePublication(input: PublicationRequest, attempts: ActionOperationRow[], ledger: {
  versions: { version: number; revision?: number }[];
  creations: { version: number }[];
  readVersion: (version: number) => Promise<NoteVersionRow | null>;
}) {
  const { base, legacyKey } = publicationKeys(input);
  const revision = input.materialRevision;
  const { versions, creations, readVersion } = ledger;
  const latest = versions[0]?.version ?? 0;
  // The same Worker can submit a new revision with identical content.
  const id = revision == null ? base : `${base}:revision:${revision}`;
  let matched: ActionOperationRow | undefined;
  for (const operation of attempts) {
    const { params, status } = operation;
    const version = params.version;
    const direct = operation.id === id || operation.id === base || legacyKey(operation);
    if (!direct && (revision == null || params.republish === true)) continue;
    // The oldest format has no content key. A retry from a different work
    // item needs proof of the exact draft revision in the frozen version.
    const historical = !direct && params.contentKey == null;
    if (!historical && !direct && params.contentKey !== input.contentKey && params.materialRevision !== revision) continue;
    const frozen = version <= latest || status === 'succeeded' ? await readVersion(version) : null;
    // An unfinished legacy write may already have created a document.
    // A different work item cannot adopt it or safely start another write.
    if (historical && !frozen) throw new Error('旧发布尚无冻结版本，请先核对原交办及文档回执。');
    if (!Number.isSafeInteger(version) || version < 1 || params.republish !== input.republish
      || (params.contentKey != null && params.contentKey !== input.contentKey)
      || (version < latest && status !== 'succeeded'))
      throw new Error('发布记录与本次稿件不符，请先核对。');
    if (revision != null) {
      if (version <= latest || status === 'succeeded') checkFrozenReceipt(operation, frozen);
      const prior = params.materialRevision ?? frozen?.content?.materialRevision;
      if (prior == null && frozen) {
        // Pre-draft publications precede the first explicit edit.
        if (status === 'succeeded' && revision > 1) continue;
        if (!direct) throw new Error('旧稿件的发布修订无法核对。');
      }
      if (prior != null && prior !== revision) {
        if (status === 'succeeded' && Number.isSafeInteger(prior) && prior > 0 && prior < revision) continue;
        throw new Error('发布版本与当前修订不符，请先核对。');
      }
    }
    if (matched || attempts.some(row => row.id !== operation.id && row.params.version === version))
      throw new Error('发布记录无法唯一核对，请先核对已有的待审文档。');
    matched = operation;
  }
  // An unnumbered legacy draft cannot rule out a duplicate creation.
  // It does not prevent resuming a later, already verified frozen version.
  const resumingLatest = matched?.params.version === latest;
  const reserved = new Set(attempts.map(row => row.params.version));
  for (const frozen of versions) {
    const prior = frozen.revision;
    if (!reserved.has(frozen.version) && revision != null) {
      const independent = prior == null ? resumingLatest && frozen.version < latest
        : Number.isSafeInteger(prior) && prior > 0 && prior < revision;
      if (!independent) throw new Error('已有冻结版本缺少原发布记录，请先核对稿件修订及文档回执。');
    }
    reserved.add(frozen.version);
  }
  if (creations.some(row => !Number.isSafeInteger(row.version) || row.version < 1 || !reserved.has(row.version)))
    throw new Error('已有建文操作缺少可核对的发布记录和版本，不能再次建文。');
  if (!matched && revision != null && versions.some(frozen => frozen.revision === revision))
    throw new Error('该修订已有冻结版本，请先核对原发布及文档回执。');
  return { id, matched };
}

/** Decide the existing receipt and identity under the repository's lock.
 * This policy reads only from the publication ledger supplied by the transaction. */
export const publicationMatcher = { postgres: matchPostgresPublication, sqlite: matchSqlitePublication };
export type PublicationMatcher = typeof publicationMatcher;

/** Called after current-version and remote checks. On SQLite token issuance
 * and the outbox row share a short transaction, with no network I/O. */
export async function queueReviewCard(repos: Repos, version: NoteVersionRow, owner: string, header: string | undefined,
  resendId: string | undefined, sqlite: boolean) {
  const { notes, outbox } = repos;
  const { note_id: noteId, id: versionId, fingerprint } = version;
  const prefix = `notereview:${noteId}:v${version.version}:`;
  const suffix = resendId ? `:resend:${hash(resendId)}` : '';
  const history = sqlite ? await outbox.reviewCardKeys(prefix, owner) : [];
  // A replay of a specific request stays a replay even after token renewal.
  if (suffix && history.some(key => key.endsWith(suffix))) return;
  const derived = noteDerivedContent(version), bodyOnly = derived.derivedStatus === 'needs_rebuild';
  const tokenScope = bodyOnly ? ':body' : ':derived';
  const existing = await notes.tokensOf(versionId);
  const usable = existing.filter(row => row.token.endsWith(tokenScope) && row.owner_open_id === owner
    && row.fingerprint === fingerprint && !row.used_at && !row.result && row.expires_at.getTime() > Date.now());
  let approveToken = usable.find(row => row.action === 'approve')?.token;
  let returnToken = usable.find(row => row.action === 'return')?.token;
  if (!approveToken || !returnToken) {
    approveToken = newReviewToken() + tokenScope;
    returnToken = newReviewToken() + tokenScope;
    const token = { note_id: noteId, version_id: versionId, owner_open_id: owner, fingerprint,
      expires_at: new Date(Date.now() + REVIEW_TOKEN_TTL_MS) };
    await notes.insertToken({ ...token, token: approveToken, action: 'approve' });
    await notes.insertToken({ ...token, token: returnToken, action: 'return' });
  }
  const key = prefix + hash(approveToken);
  // A manual resend may already have supplied the first usable card.
  if (!suffix && history.some(entry => entry === key || entry.startsWith(key + ':resend:'))) return;
  const card = reviewCard(noteId, version.version, version.doc_url, String(derived.summary ?? '（见文档）'),
    fingerprint.slice(0, 12), approveToken, returnToken, header, bodyOnly, version.content?.materialSource?.kind);
  await outbox.enqueue({ dedupKey: key + suffix, channel: 'feishu', target: owner, kind: 'card', content: card });
}

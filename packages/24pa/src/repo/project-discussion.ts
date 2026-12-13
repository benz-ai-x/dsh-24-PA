import { isDeepStrictEqual } from 'node:util';
import type { PaDb, PaQueryer } from '../db.js';
import { versionReview } from '../note-derivation.js';
import { matchesMaterialRevision } from '../note-trust.js';
import { readQuote } from '../project-material.js';
import { readLedgerOwner } from './ledger.js';
import { NoteRepo } from './notes.js';

/** A half-open UTF-16 range in one frozen source. No copied names or quotations. */
export interface DiscussionQuote { start: number; end: number; hash: string }
export interface DiscussionSelection {
  projectId: string; noteId: string; versionId: string; fingerprint: string; discussedAt: string;
  participants: DiscussionQuote[]; commitments: DiscussionQuote[];
}
export interface DiscussionDecision {
  selection: DiscussionSelection; revision: number; revoked: boolean; confirmedAt: string;
  requestId: string; requestHash: string; sessionId: string; messageId: string; workspaceId: string; owner: string;
}

type DecisionInput = Omit<DiscussionDecision, 'confirmedAt'>;
interface DiscussionRow {
  project_id: string; note_id: string; version_id: string; fingerprint: string; discussed_at: Date;
  participants: DiscussionQuote[]; commitments: DiscussionQuote[]; revision: number; revoked: boolean;
  workspace_id: string; owner_open_id: string; session_id: string; message_id: string;
  request_id: string; request_hash: string; confirmed_at: Date;
}

const wrongOwner = '无法核对项目讨论的工作区与主人。';
const present = (value: string) => typeof value === 'string' && !!value.trim() && !value.includes('\0');
const digest = (value: string) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

function quotes(items: DiscussionQuote[]): DiscussionQuote[] {
  if (!Array.isArray(items)) throw new Error('请核对原文位置。');
  return items.map(({ start, end, hash }) => {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || !digest(hash))
      throw new Error('请核对原文位置及摘要。');
    // Never persist caller-supplied display fields, even inside the JSON arrays.
    return { start, end, hash };
  });
}

function decision(input: DecisionInput): DecisionInput {
  const { requestId, requestHash, sessionId, messageId, workspaceId, owner, revision, revoked } = input;
  const { projectId, noteId, versionId, fingerprint, discussedAt, participants, commitments } = input.selection;
  if (![requestId, sessionId, messageId, workspaceId, owner, projectId, noteId, versionId, fingerprint].every(present)
    || !digest(requestHash) || !Number.isSafeInteger(revision) || revision < 1 || typeof revoked !== 'boolean')
    throw new Error('项目讨论的确认依据不完整。');
  if (!present(discussedAt) || !Number.isFinite(Date.parse(discussedAt)) || new Date(discussedAt).toISOString() !== discussedAt)
    throw new Error('请核对实际讨论时间。');
  return { requestId, requestHash, sessionId, messageId, workspaceId, owner, revision, revoked,
    selection: { projectId, noteId, versionId, fingerprint, discussedAt,
      participants: quotes(participants), commitments: quotes(commitments) } };
}

function fromRow(row: DiscussionRow): DiscussionDecision {
  return { ...decision({
    requestId: row.request_id, requestHash: row.request_hash, sessionId: row.session_id, messageId: row.message_id,
    workspaceId: row.workspace_id, owner: row.owner_open_id, revision: row.revision, revoked: row.revoked,
    selection: { projectId: row.project_id, noteId: row.note_id, versionId: row.version_id, fingerprint: row.fingerprint,
      discussedAt: row.discussed_at.toISOString(), participants: row.participants, commitments: row.commitments },
  }), confirmedAt: row.confirmed_at.toISOString() };
}

// The SQLite transaction also covers these native repo reads. Reject a new
// publication, edit or changed approval between the preview and the append.
async function checkEvidence(notes: NoteRepo, value: DecisionInput) {
  const { noteId, versionId, fingerprint, participants, commitments } = value.selection;
  const latest = await notes.latestVersion(noteId);
  const material = await notes.material(noteId);
  const changed = '资料版本或本人审核依据已变化，请重新核对。';
  if (latest?.id !== versionId || latest.fingerprint !== fingerprint || latest.status !== 'approved'
    || (latest.verify_result != null && (latest.verify_result !== 'matches' || latest.verify_fingerprint !== fingerprint))
    || (await notes.getNote(noteId))?.status !== 'approved'
    || material?.source.meeting?.workspaceId !== value.workspaceId || material.published_revision !== material.revision
    || !matchesMaterialRevision(latest, material)) throw new Error(changed);
  const review = versionReview(latest, value.owner, await notes.decisionsOf(noteId));
  if (!review.approved || review.scope === 'unknown' || !participants.length) throw new Error(changed);
  for (const quote of [...participants, ...commitments]) readQuote(material.draft.transcript, quote);
}

const current = 'project_id = $1 and note_id = $2 order by revision desc limit 1';

/** Internal evidence pointers only. The caller checks source visibility and
 * the selected original before displaying any decision, including a replay. */
export class ProjectDiscussionRepo {
  constructor(private readonly db: PaDb) {}

  private async scoped<T>(work: (tx: PaQueryer, check: (value: DecisionInput) => void) => Promise<T>) {
    if (this.db.kind !== 'sqlite') throw new Error('项目讨论需要 SQLite 工作区。');
    return this.db.withTransaction(async tx => {
      const ledger = await readLedgerOwner(tx);
      if (!ledger || !present(ledger.workspace_id) || !present(ledger.owner_open_id)) throw new Error(wrongOwner);
      return work(tx, value => {
        if (value.workspaceId !== ledger.workspace_id || value.owner !== ledger.owner_open_id) throw new Error(wrongOwner);
      });
    });
  }

  private read(where: string, args: string[]) {
    return this.scoped(async (tx, check) => {
      const result = await tx.query<DiscussionRow>(`select * from pa24.project_discussion where ${where}`, args);
      return result.rows.map(row => {
        const value = fromRow(row);
        check(value);
        return value;
      });
    });
  }

  async current(projectId: string, noteId: string) {
    return (await this.read(current, [projectId, noteId]))[0] ?? null;
  }

  list(projectId: string) {
    // Choose the last revision before considering revocation or ordering.
    return this.read(`project_id = $1 and (note_id, revision) in (
      select note_id, max(revision) from pa24.project_discussion where project_id = $1 group by note_id
    ) order by discussed_at desc, note_id`, [projectId]);
  }

  history(projectId: string, noteId: string) {
    return this.read('project_id = $1 and note_id = $2 order by revision', [projectId, noteId]);
  }

  async byRequest(requestId: string) {
    return (await this.read('request_id = $1', [requestId]))[0] ?? null;
  }

  async save(input: DecisionInput): Promise<DiscussionDecision> {
    const value = decision(input);
    const { projectId, noteId, versionId, fingerprint, discussedAt, participants, commitments } = value.selection;
    return this.scoped(async (tx, check) => {
      check(value);
      const replay = (await tx.query<DiscussionRow>('select * from pa24.project_discussion where request_id = $1', [value.requestId])).rows[0];
      if (replay) {
        const prior = fromRow(replay);
        check(prior);
        if (!isDeepStrictEqual(prior, { ...value, confirmedAt: prior.confirmedAt })) throw new Error('该确认请求已用于其他内容。');
        return prior;
      }

      const row = (await tx.query<DiscussionRow>(`select * from pa24.project_discussion where ${current}`, [projectId, noteId])).rows[0];
      const prior = row && fromRow(row);
      if (prior) check(prior);
      if (value.revision !== (prior?.revision ?? 0) + 1) throw new Error('项目讨论已变化，请重新核对。');
      if (!(await tx.query('select id from pa24.project where id = $1', [projectId])).rowCount) throw new Error('项目不存在。');
      if (value.revoked) {
        if (!prior || prior.revoked || !isDeepStrictEqual(value.selection, prior.selection)) throw new Error('只能撤销当前确认的项目讨论。');
      } else await checkEvidence(new NoteRepo(this.db), value);

      const saved = (await tx.query<DiscussionRow>(`insert into pa24.project_discussion
        (project_id, note_id, revision, version_id, fingerprint, discussed_at, participants, commitments, revoked,
         workspace_id, owner_open_id, session_id, message_id, request_id, request_hash)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
        on conflict do nothing returning *`,
      [projectId, noteId, value.revision, versionId, fingerprint, discussedAt, participants, commitments, value.revoked,
        value.workspaceId, value.owner, value.sessionId, value.messageId, value.requestId, value.requestHash])).rows[0];
      if (!saved) throw new Error('这条消息已确认过项目讨论，请重新核对。');
      return fromRow(saved);
    });
  }
}

// Split from repo.ts (round-3 review): one aggregate per file; the
// Repos facade in index.ts is the unchanged seam every caller already uses.
import { updateAssignments } from './update-assignments.js';
import type { PaDb, PaQueryer } from '../db.js';
import type { ActionOperationRow } from './work.js';
import { hash } from '../util.js';
import type { MaterialDraft, MaterialSource } from '../material-draft.js';
import { qwenEditsFor, qwenMaterialType, type QwenAccess, type QwenReadObservation } from '../qwen-read-evidence.js';

export interface NoteMaterialRow {
  note_id: string; revision: number; draft: MaterialDraft; recognition: MaterialDraft | null;
  source: MaterialSource; edited_by: string; published_revision: number | null; updated_at: Date;
}
interface QwenImportClaim { id: string; previewHash: string }
interface QwenImportRow { preview_hash: string; state: 'claimed' | 'closed' | 'saved'; note_id: string | null }
export interface PublicationRequest {
  noteId: string;
  workItemId: string;
  contentKey: string;
  legacyParamsKey: string;
  republish: boolean;
  materialRevision?: number;
  recognitionDigest?: string;
}
export interface NoteActionLink {
  note_id: string; candidate_id: string; operation_id: string; version_id: string;
  parameters: Record<string, unknown>; authorization_record: Record<string, unknown>; created_at: Date;
}

export type NoteStatus = 'collecting' | 'awaiting_review' | 'approved' | 'returned' | 'needs_rereview';
export type NoteVersionStatus = 'pending_review' | 'approved' | 'returned' | 'stale' | 'superseded';

export interface NoteRow {
  id: string;
  title: string;
  status: NoteStatus | string;
  origin: string;
  work_item_id: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface NotePageRow {
  id: string;
  note_id: string;
  page_no: number;
  message_id: string;
  image_key: string | null;
  media_type: string;
  byte_size: number;
  sha256: string;
  storage_path: string;
  /** 'image' = platform-compressed photo, 'file' = uploaded file original (P28). */
  source_type: 'image' | 'file' | string;
  quality: string | null;
  status: 'saved' | 'rejected' | string;
  created_at: Date;
}

export interface NoteVersionRow {
  id: string;
  note_id: string;
  version: number;
  doc_id: string | null;
  doc_url: string | null;
  doc_revision: string | null;
  fingerprint: string;
  normalized_text: string;
  content: any;
  doc_snapshot: string;
  status: NoteVersionStatus | string;
  /** Last bounded verification of the live document (P32: matches/changed/unknown + when). */
  verified_at: Date | null;
  verify_result: 'matches' | 'changed' | 'unknown' | null;
  verify_fingerprint: string | null;
  created_at: Date;
  decided_at: Date | null;
}

export interface ReviewTokenRow {
  token: string;
  note_id: string;
  version_id: string;
  action: 'approve' | 'return' | string;
  owner_open_id: string;
  fingerprint: string;
  expires_at: Date;
  used_at: Date | null;
  result: any;
}

type NoteVersionDecision = NoteVersionRow & {
  title: string | null;
  decision: string | null;
  reviewer_open_id: string | null;
  decision_at: Date | null;
};

export interface ReviewDecisionRow {
  id: string;
  note_id: string;
  version_id: string;
  decision: 'approve' | 'return' | string;
  reviewer_open_id: string;
  token: string;
  fingerprint: string;
  decided_at: Date;
  doc_sync_status: 'pending' | 'synced' | 'failed' | string;
  doc_sync_error: string | null;
}

export interface PublicationLedger {
  versions: { version: number; revision?: number }[];
  creations: { version: number }[];
  readVersion(version: number): Promise<NoteVersionRow | null>;
}
interface PublicationMatch { id: string; matched?: ActionOperationRow }
export interface PublicationMatcher {
  postgres(input: PublicationRequest, attempts: ActionOperationRow[]): PublicationMatch;
  sqlite(input: PublicationRequest, attempts: ActionOperationRow[], ledger: PublicationLedger): Promise<PublicationMatch>;
}

export class NoteRepo {
  constructor(private readonly db: PaDb) {}

  /** Check both ends of an import. A missing material row cannot turn a
   * local recording into a note that background sessions may quote. */
  async isLocalMaterial(noteId: string) {
    if (!noteId || this.db.kind !== 'sqlite') return false;
    const [note, material] = await Promise.all([this.getNote(noteId), this.material(noteId)]);
    return [note?.origin, material?.source?.kind].some(kind => kind === 'qwennote' || kind === 'meeting-minutes');
  }

  async material(noteId: string, tx: PaQueryer = this.db): Promise<NoteMaterialRow | null> {
    return (await tx.query<NoteMaterialRow>('select * from pa24.note_material where note_id = $1', [noteId])).rows[0] ?? null;
  }

  async meetingMaterials(objectId: string): Promise<NoteMaterialRow[]> {
    return (await this.db.query<NoteMaterialRow>(`select * from pa24.note_material
      where source->'meeting'->>'objectId' = $1 order by note_id`, [objectId])).rows;
  }

  async initializeMaterial(noteId: string, draft: MaterialDraft, source: MaterialSource, recognition: MaterialDraft | null = null, tx: PaQueryer = this.db): Promise<NoteMaterialRow> {
    await tx.query(`insert into pa24.note_material (note_id, revision, draft, recognition, source, edited_by)
      values ($1, 1, $2, $3, $4, 'recognition') on conflict (note_id) do nothing`, [noteId, JSON.stringify(draft), recognition ? JSON.stringify(recognition) : null, JSON.stringify(source)]);
    return (await this.material(noteId, tx))!;
  }

  async claimQwenImport({ id, previewHash }: QwenImportClaim): Promise<QwenImportRow | null> {
    const inserted = await this.db.query(`insert into pa24.qwen_import_request (id, preview_hash, state)
      values ($1, $2, 'claimed') on conflict (id) do nothing returning id`, [id, previewHash]);
    if (inserted.rowCount) return null;
    return (await this.db.query<QwenImportRow>('select preview_hash, state, note_id from pa24.qwen_import_request where id = $1', [id])).rows[0]!;
  }

  async closeQwenImport({ id, previewHash }: QwenImportClaim): Promise<void> {
    await this.db.query(`update pa24.qwen_import_request set state = 'closed' where id = $1 and preview_hash = $2 and state = 'claimed'`, [id, previewHash]);
  }

  async saveQwenImport({ id, previewHash }: QwenImportClaim, noteId: string, draft: MaterialDraft,
    source: MaterialSource, access: QwenAccess): Promise<{ material: NoteMaterialRow; reused: boolean }> {
    return this.db.withTransaction(async tx => {
      if (!await this.qwenSourceAllowed(source, access, tx)) throw new Error('听记来源或正文读取证据已变化，请重新核对。');
      const claim = await tx.query(`update pa24.qwen_import_request set state = 'saved', note_id = $3
        where id = $1 and preview_hash = $2 and state = 'claimed' returning id`, [id, previewHash, noteId]);
      if (claim.rowCount !== 1) throw new Error('原听记确认已结束，请重新核对。');
      const material = await this.material(noteId, tx);
      if (material) {
        if (!await this.qwenSourceAllowed(material.source, access, tx)) throw new Error('旧草稿的听记凭证已失效，请先核对原资料。');
        return { material, reused: true };
      }
      if (!await this.getNote(noteId, tx)) await this.insertNote({ id: noteId, title: draft.title, origin: 'qwennote' }, tx);
      const saved = await this.initializeMaterial(noteId, draft, source, null, tx);
      await this.updateNote(noteId, { status: 'collected' }, tx);
      return { material: saved, reused: false };
    });
  }

  async saveMaterial(noteId: string, expectedRevision: number, draft: MaterialDraft, editor: string, source?: MaterialSource): Promise<NoteMaterialRow> {
    return this.db.withTransaction(async client => {
      await client.query('select id from pa24.note where id = $1 for update', [noteId]);
      const row = (await client.query<NoteMaterialRow>(`update pa24.note_material set draft = $3, revision = revision + 1, edited_by = $4,
        source = coalesce($5, source), updated_at = now()
        where note_id = $1 and revision = $2 returning *`, [noteId, expectedRevision, JSON.stringify(draft), editor, source ? JSON.stringify(source) : null])).rows[0];
      if (!row) throw new Error('草稿已由其他操作更新；请重新读取并保留你的修改后再保存。');
      await client.query("update pa24.note set title = $2, status = case when status = 'collecting' or status = 'collected' then status else 'needs_rereview' end, updated_at = now() where id = $1", [noteId, draft.title]);
      return row;
    });
  }

  async saveRecognition(noteId: string, recognition: MaterialDraft): Promise<void> {
    await this.db.query('update pa24.note_material set recognition = $2, updated_at = now() where note_id = $1', [noteId, JSON.stringify(recognition)]);
  }
  async markMaterialPublished(noteId: string, revision: number): Promise<void> {
    await this.db.query('update pa24.note_material set published_revision = $2 where note_id = $1 and revision = $2', [noteId, revision]);
  }
  async actionLinks(noteId: string): Promise<NoteActionLink[]> {
    return (await this.db.query<NoteActionLink>('select * from pa24.note_action_link where note_id = $1 order by created_at', [noteId])).rows;
  }
  async linkAction(row: Omit<NoteActionLink, 'created_at'>): Promise<NoteActionLink> {
    await this.db.query(`insert into pa24.note_action_link (note_id, candidate_id, operation_id, version_id, parameters, authorization_record)
      values ($1,$2,$3,$4,$5,$6) on conflict (note_id, candidate_id) do nothing`, [row.note_id, row.candidate_id, row.operation_id, row.version_id, JSON.stringify(row.parameters), JSON.stringify(row.authorization_record)]);
    return (await this.actionLinks(row.note_id)).find(link => link.candidate_id === row.candidate_id)!;
  }
  // The call itself invalidates older receipts durably. While the host is
  // still executing it, an overlapping read cannot vouch for the final body.
  private readonly pendingEdits = new Map<string, QwenReadObservation>();
  private async qwenChangedSince(tool: string, recordingId: string, since: string | Date, tx: PaQueryer = this.db) {
    const type = qwenMaterialType(tool);
    if (!type) return true;
    const edits = qwenEditsFor(type);
    for (const edit of this.pendingEdits.values()) {
      if (edits.includes(edit.toolName) && (!edit.recordingId || edit.recordingId === recordingId)) return true;
    }
    // Changing local tool configuration cannot undo a remote edit. Unknown
    // targets conservatively invalidate the affected body types until reread.
    return (await tx.query(`select 1 from pa24.material_read_evidence where tool_name = any($1)
      and (recording_id is null or recording_id = $2) and state <> 'failed' and read_at >= $3 limit 1`,
      [edits, recordingId, since])).rowCount > 0;
  }

  async recordReadEvidence(input: QwenReadObservation): Promise<void> {
    const values = [input.sessionId, input.callId, input.toolName, input.configuration, input.state, input.readAt];
    if (this.db.kind !== 'sqlite') {
      await this.db.query(`insert into pa24.material_read_evidence (session_id, call_id, tool_name, configuration, state, read_at)
        values ($1,$2,$3,$4,$5,$6) on conflict (session_id, call_id) do nothing`, values);
      return;
    }
    if (qwenEditsFor('minutes').includes(input.toolName)) {
      const key = JSON.stringify([input.sessionId, input.callId]);
      if (input.pendingEdit) this.pendingEdits.set(key, input);
      await this.db.query(`insert into pa24.material_read_evidence (session_id, call_id, tool_name, configuration, state, read_at, recording_id)
        values ($1,$2,$3,$4,$5,$6,$7)
        on conflict (session_id, call_id) do update set state = excluded.state, read_at = excluded.read_at
          where excluded.tool_name = tool_name and excluded.recording_id is recording_id and excluded.read_at >= read_at`,
        [...values, input.recordingId ?? null]);
      if (!input.pendingEdit) this.pendingEdits.delete(key);
      return;
    }
    if (input.state === 'succeeded' && input.recordingId
      && await this.qwenChangedSince(input.toolName, input.recordingId, input.startedAt ?? input.readAt)) values[4] = 'unverified';
    // A duplicate callId with contradictory evidence must not leave a positive receipt.
    await this.db.query(`insert into pa24.material_read_evidence (session_id, call_id, tool_name, configuration, state, read_at,
        recording_id, account_fingerprint, body_digest)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      on conflict (session_id, call_id) do update set state = 'unverified'
        where excluded.state <> state or excluded.read_at <> read_at or excluded.configuration <> configuration
          or excluded.tool_name <> tool_name or excluded.recording_id is not recording_id
          or excluded.account_fingerprint is not account_fingerprint or excluded.body_digest is not body_digest`,
      [...values, input.recordingId ?? null, input.accountFingerprint ?? null, input.bodyDigest ?? null]);
  }

  async latestReadEvidence(access: QwenAccess) {
    if (this.db.kind === 'postgres')
      return (await this.db.query('select tool_name, read_at, state from pa24.material_read_evidence where configuration = $1 order by read_at desc limit 1', [access.configuration])).rows[0] ?? null;
    const readers = access.tools.map(tool => tool.name).filter(name => qwenMaterialType(name));
    if (!readers.length) return null;
    const row = (await this.db.query<{ tool_name: string; read_at: Date; state: string; recording_id: string | null }>(
      `select tool_name, read_at, state, recording_id from pa24.material_read_evidence
       where configuration = $1 and tool_name = any($2) order by read_at desc, rowid desc limit 1`,
      [access.configuration, readers])).rows[0];
    if (!row) return null;
    if (row.state === 'succeeded' && row.recording_id
      && await this.qwenChangedSince(row.tool_name, row.recording_id, row.read_at)) row.state = 'unverified';
    return row;
  }

  /** The source must have its own observed receipt. Newer observations may
   * invalidate its account or its specific content, never fill missing proof. */
  async qwenSourceAllowed(source: MaterialSource, access: QwenAccess, tx: PaQueryer = this.db): Promise<boolean> {
    if (source.kind !== 'qwennote' || source.sourceFingerprint !== access.configuration
      || !source.toolName || source.type !== qwenMaterialType(source.toolName) || !access.tools.some(tool => tool.name === source.toolName)
      || !source.recordingId || source.reference !== source.recordingId || !source.accountFingerprint
      || !source.bodyDigest || !source.sessionId || !source.callId || !source.readAt
      || !source.originalText || hash(source.originalText) !== source.digest) return false;
    const values = [source.sourceFingerprint, source.toolName, source.sessionId, source.callId, source.readAt];
    if (this.db.kind !== 'sqlite') {
      return (await tx.query(`select 1 from pa24.material_read_evidence where configuration = $1 and tool_name = $2
        and session_id = $3 and call_id = $4 and read_at = $5 and state = 'succeeded'`, values)).rowCount === 1;
    }
    const latest = (await tx.query<{ read_at: Date; state: string; account_fingerprint: string; body_digest: string }>(
      `select read_at, state, account_fingerprint, body_digest from pa24.material_read_evidence
        where configuration = $1 and tool_name = $2 and recording_id = $6
        and exists (select 1 from pa24.material_read_evidence
          where configuration = $1 and tool_name = $2 and session_id = $3 and call_id = $4 and read_at = $5
          and state = 'succeeded' and recording_id = $6 and account_fingerprint = $7 and body_digest = $8)
        and $7 = (select account_fingerprint from pa24.material_read_evidence
          where configuration = $1 and account_fingerprint is not null order by read_at desc, rowid desc limit 1)
        order by read_at desc, rowid desc limit 1`, [...values, source.recordingId, source.accountFingerprint, source.bodyDigest])).rows[0];
    return latest?.state === 'succeeded' && latest.account_fingerprint === source.accountFingerprint
      && latest.body_digest === source.bodyDigest && !await this.qwenChangedSince(source.toolName, source.recordingId, latest.read_at, tx);
  }

  async materialCounts(hidden: string[] = []): Promise<Record<string, number>> {
    const filter = hidden.length ? 'n.id <> all($1)' : '1=1';
    const values = hidden.length ? [hidden] : [];
    const all = (await this.db.query<{ status: string; count: number }>(`select status, count(*) as count from pa24.note n where ${filter} group by status`, values)).rows;
    const verification = Number((await this.db.query<{ count: number }>(`select count(*) as count from pa24.note n join pa24.note_version v on v.note_id = n.id
      where ${filter} and v.version = (select max(v2.version) from pa24.note_version v2 where v2.note_id = n.id) and v.verify_result = 'unknown'`, values)).rows[0]!.count);
    return { ...Object.fromEntries(all.map(row => [row.status, Number(row.count)])), verificationUnknown: verification };
  }

  async hiddenMaterials(canRead?: (source: MaterialSource) => Promise<boolean>) {
    // Authorize before counting, searching or paging so a title search cannot
    // disclose a revoked source, even indirectly via matched or total.
    const hidden: string[] = [];
    if (canRead) {
      const external = await this.db.query<Pick<NoteMaterialRow, 'note_id' | 'source'>>(
        "select note_id, source from pa24.note_material where source->>'kind' <> 'handwriting'");
      for (const row of external.rows) if (!await canRead(row.source)) hidden.push(row.note_id);
      // An interrupted import can leave a title without a source. Absence of
      // metadata cannot downgrade a local recording into an ordinary note.
      const missing = await this.db.query<{ id: string }>(`select n.id from pa24.note n
        left join pa24.note_material m on m.note_id = n.id where n.origin in ('qwennote', 'meeting-minutes')
          and coalesce(m.source->>'kind', '') <> n.origin`);
      for (const row of missing.rows) hidden.push(row.id);
    }
    return hidden;
  }

  async materialList(input: { query?: string; status?: string; offset: number; limit: number },
    canRead?: (source: MaterialSource) => Promise<boolean>) {
    const values: unknown[] = [], clauses: string[] = [];
    const hidden = await this.hiddenMaterials(canRead);
    if (hidden.length) { values.push(hidden); clauses.push('n.id <> all($1)'); }
    if (input.query) { values.push(`%${input.query.replace(/[\\%_]/g, '\\$&')}%`); clauses.push(`(n.title like $${values.length} escape '\\' or n.id like $${values.length} escape '\\')`); }
    if (input.status) {
      if (input.status === 'pending') clauses.push("n.status in ('awaiting_review', 'needs_rereview', 'returned')");
      else { values.push(input.status); clauses.push(`n.status = $${values.length}`); }
    }
    const where = clauses.length ? ` where ${clauses.join(' and ')}` : '';
    const count = Number((await this.db.query<{ count: number }>(`select count(*) as count from pa24.note n${where}`, values)).rows[0]!.count);
    const counts = await this.materialCounts(hidden);
    const rows = (await this.db.query<NoteRow>(`select n.* from pa24.note n${where} order by n.updated_at desc, n.id limit $${values.length + 1} offset $${values.length + 2}`, [...values, input.limit, input.offset])).rows;
    const items = await Promise.all(rows.map(async note => ({ ...note, latest: await this.latestVersion(note.id), material: await this.material(note.id), pages: (await this.pagesOf(note.id)).filter(p => p.status === 'saved').length })));
    return { items, matched: count, total: Object.entries(counts).reduce((sum, [key, value]) => sum + (key === 'verificationUnknown' ? 0 : value), 0), offset: input.offset, limit: input.limit,
      counts };
  }

  async nextNoteId(inboxEventId?: string): Promise<string> {
    const allocate = async () => `N-${await this.db.nextNoteSeq()}`;
    if (this.db.kind !== 'sqlite' || !inboxEventId) return allocate();
    // Reserve the first page's directory before touching disk. A crash after
    // writeFile must not allocate a second directory on the next dispatch.
    return this.db.withTransaction(async tx => {
      const receipt = (await tx.query<{ reserved: string | null }>(
        `select payload ->> 'reservedNoteId' as reserved from pa24.inbox
         where event_id = $1 and source = 'feishu' and kind = 'message' and status in ('received','processing')`,
        [inboxEventId])).rows[0];
      if (receipt?.reserved && /^N-[1-9]\d*$/.test(receipt.reserved)) return receipt.reserved;
      const id = await allocate();
      if (receipt) await tx.query(`update pa24.inbox set payload = json_set(payload, '$.reservedNoteId', $2)
        where event_id = $1`, [inboxEventId, id]);
      return id;
    });
  }

  async insertNote(row: { id: string; title: string; origin: string; workItemId?: string | null }, tx: PaQueryer = this.db): Promise<NoteRow> {
    const result = await tx.query<NoteRow>(
      `insert into pa24.note (id, title, status, origin, work_item_id) values ($1, $2, 'collecting', $3, $4) returning *`,
      [row.id, row.title, row.origin, row.workItemId ?? null],
    );
    return result.rows[0]!;
  }

  async getNote(id: string, tx: PaQueryer = this.db): Promise<NoteRow | null> {
    const result = await tx.query<NoteRow>('select * from pa24.note where id = $1', [id]);
    return result.rows[0] ?? null;
  }

  async noteByWorkItem(workItemId: string): Promise<NoteRow | null> {
    const result = await this.db.query<NoteRow>(
      'select * from pa24.note where work_item_id = $1 order by created_at desc limit 1',
      [workItemId],
    );
    return result.rows[0] ?? null;
  }

  /** In the transaction it is given where it has one — the acceptance of the work the note is linked to is written
   *  with it there. Otherwise execute the update directly on the database. */
  async updateNote(id: string, patch: Partial<Pick<NoteRow, 'status' | 'title' | 'work_item_id'>>, tx?: PaQueryer): Promise<NoteRow | null> {
    const { sets, values } = updateAssignments(id, patch);
    const result = await (tx ?? this.db).query<NoteRow>(`update pa24.note set ${sets.join(', ')} where id = $1 returning *`, values);
    return result.rows[0] ?? null;
  }

  async listNotes(status?: string, limit = 50): Promise<NoteRow[]> {
    const result = status
      ? await this.db.query<NoteRow>('select * from pa24.note where status = $1 order by created_at desc limit $2', [status, limit])
      : await this.db.query<NoteRow>('select * from pa24.note order by created_at desc limit $1', [limit]);
    return result.rows;
  }

  async insertPage(row: Omit<NotePageRow, 'id' | 'created_at'>): Promise<{ inserted: boolean; row: NotePageRow }> {
    const id = `${row.note_id}:p${row.page_no}`;
    const result = await this.db.query<NotePageRow>(
      `insert into pa24.note_page (id, note_id, page_no, message_id, image_key, media_type, byte_size, sha256, storage_path, source_type, quality, status)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       on conflict (note_id, page_no) do update set
         message_id = excluded.message_id,
         image_key = excluded.image_key,
         media_type = excluded.media_type,
         byte_size = excluded.byte_size,
         sha256 = excluded.sha256,
         storage_path = excluded.storage_path,
         source_type = excluded.source_type,
         quality = excluded.quality,
         status = excluded.status
       returning *`,
      [id, row.note_id, row.page_no, row.message_id, row.image_key, row.media_type, row.byte_size, row.sha256, row.storage_path, row.source_type ?? 'image', row.quality, row.status],
    );
    return { inserted: true, row: result.rows[0]! };
  }

  async savedPageForMessage(messageId: string): Promise<NotePageRow | null> {
    return (await this.db.query<NotePageRow>("select * from pa24.note_page where message_id = $1 and status = 'saved' order by created_at limit 1", [messageId])).rows[0] ?? null;
  }

  async rejectedPageForMessage(messageId: string, resourceKey: string): Promise<NotePageRow | null> {
    if (this.db.kind !== 'sqlite') return null;
    return (await this.db.query<NotePageRow>(`select * from pa24.note_page
      where message_id = $1 and image_key = $2 and status = 'rejected' order by created_at, id limit 1`, [messageId, resourceKey])).rows[0] ?? null;
  }

  async getPage(noteId: string, pageNo: number): Promise<NotePageRow | null> {
    const result = await this.db.query<NotePageRow>('select * from pa24.note_page where note_id = $1 and page_no = $2', [noteId, pageNo]);
    return result.rows[0] ?? null;
  }

  async pagesOf(noteId: string): Promise<NotePageRow[]> {
    const result = await this.db.query<NotePageRow>('select * from pa24.note_page where note_id = $1 order by page_no', [noteId]);
    return result.rows;
  }

  async latestVersion(noteId: string): Promise<NoteVersionRow | null> {
    const result = await this.db.query<NoteVersionRow>('select * from pa24.note_version where note_id = $1 order by version desc limit 1', [noteId]);
    return result.rows[0] ?? null;
  }

  async getVersion(id: string): Promise<NoteVersionRow | null> {
    const result = await this.db.query<NoteVersionRow>('select * from pa24.note_version where id = $1', [id]);
    return result.rows[0] ?? null;
  }

  async versionsOf(noteId: string): Promise<NoteVersionRow[]> {
    const result = await this.db.query<NoteVersionRow>('select * from pa24.note_version where note_id = $1 order by version', [noteId]);
    return result.rows;
  }

  /** Reserve the candidate number once, before any document write. The input
   * identity survives version insertion and a restarted publication attempt. */
  async beginPublication(input: PublicationRequest, matcher: PublicationMatcher): Promise<ActionOperationRow> {
    return this.db.withTransaction(async client => {
      await client.query('select id from pa24.note where id = $1 for update', [input.noteId]);
      const attempts = (await client.query<ActionOperationRow>(
        "select * from pa24.action_operation where action = 'note.publish' and params->>'noteId' = $1", [input.noteId],
      )).rows.sort((a, b) => Number(a.params?.version) - Number(b.params?.version));
      const versions = (await client.query<{ version: number; revision?: number }>(this.db.kind === 'postgres'
        ? 'select version from pa24.note_version where note_id = $1 order by version desc limit 1'
        : "select version, content->>'materialRevision' as revision from pa24.note_version where note_id = $1 order by version desc",
      [input.noteId])).rows;
      const { id, matched } = this.db.kind === 'postgres'
        ? matcher.postgres(input, attempts)
        : await matcher.sqlite(input, attempts, {
          versions,
          creations: (await client.query<{ version: number }>(
            "select params->>'version' as version from pa24.action_operation where action = 'note.document.create' and params->>'noteId' = $1",
            [input.noteId])).rows,
          readVersion: async version => (await client.query<NoteVersionRow>(
            'select * from pa24.note_version where note_id = $1 and version = $2', [input.noteId, version])).rows[0] ?? null,
        });
      if (matched) return matched;
      const version = Math.max(versions[0]?.version ?? 0, ...attempts.map(row => Number(row.params?.version) || 0)) + 1;
      const params = { noteId: input.noteId, version, republish: input.republish, contentKey: input.contentKey,
        ...(input.recognitionDigest ? { recognitionDigest: input.recognitionDigest } : {}), ...(input.materialRevision ? { materialRevision: input.materialRevision } : {}) };
      return (await client.query<ActionOperationRow>(
        `insert into pa24.action_operation (id, work_item_id, action, params, status)
         values ($1, $2, 'note.publish', $3, 'pending') returning *`,
        [id, input.workItemId, JSON.stringify(params)],
      )).rows[0]!;
    });
  }

  /** A frozen version keeps the same publication across recognition,
   * manual refresh and a new desktop request. */
  async publicationForVersion(noteId: string, version: number): Promise<ActionOperationRow | null> {
    const result = await this.db.query<ActionOperationRow>(
      "select * from pa24.action_operation where action = 'note.publish' and params->>'noteId' = $1", [noteId],
    );
    if (this.db.kind === 'postgres') return result.rows.find(row => row.status !== 'succeeded'
      && row.params?.republish === true && row.params?.version === version) ?? null;
    const matches = result.rows.filter(row => row.params?.version === version);
    if (matches.length > 1) throw new Error('该版本有多条发布记录，请先核对文档回执。');
    return matches[0] ?? null;
  }

  // Legacy creation receipts can outlive their parent or use another ID.
  // Include the usual ID even if its action or parameters are inconsistent.
  async documentCreationsForVersion(noteId: string, version: number, publicationId?: string): Promise<ActionOperationRow[]> {
    const result = await this.db.query<ActionOperationRow>(
      `select * from pa24.action_operation
       where (action = 'note.document.create' and params->>'noteId' = $1 and params->>'version' = $2)
          or id = $3`,
      [noteId, version, publicationId ? publicationId + ':create' : null],
    );
    return result.rows;
  }

  async insertVersion(row: Omit<NoteVersionRow, 'created_at' | 'decided_at' | 'verified_at' | 'verify_result' | 'verify_fingerprint'>): Promise<NoteVersionRow> {
    return this.db.withTransaction(async client => {
      await client.query('select id from pa24.note where id = $1 for update', [row.note_id]);
      const result = await client.query<NoteVersionRow>(
        `insert into pa24.note_version (id, note_id, version, doc_id, doc_url, doc_revision, fingerprint, normalized_text, content, doc_snapshot, status)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,
        [row.id, row.note_id, row.version, row.doc_id, row.doc_url, row.doc_revision, row.fingerprint, row.normalized_text,
         JSON.stringify(row.content), row.doc_snapshot, row.status],
      );
      return result.rows[0]!;
    });
  }

  async updateVersion(id: string, patch: Partial<Pick<NoteVersionRow, 'status' | 'decided_at' | 'doc_revision' | 'verified_at' | 'verify_result' | 'verify_fingerprint'>>): Promise<NoteVersionRow | null> {
    const { sets, values } = updateAssignments(id, patch, { touch: false });
    if (sets.length === 0) return this.getVersion(id);
    const result = await this.db.query<NoteVersionRow>(`update pa24.note_version set ${sets.join(', ')} where id = $1 returning *`, values);
    return result.rows[0] ?? null;
  }

  /** Mark older versions superseded when a newer one is published; approvals keep their own historical status. */
  async supersedeOlder(noteId: string, beforeVersion: number): Promise<void> {
    await this.db.query(
      `update pa24.note_version set status = 'superseded' where note_id = $1 and version < $2 and status in ('pending_review', 'stale')`,
      [noteId, beforeVersion],
    );
  }

  async insertToken(row: Omit<ReviewTokenRow, 'used_at' | 'result'>): Promise<ReviewTokenRow> {
    const result = await this.db.query<ReviewTokenRow>(
      `insert into pa24.review_token (token, note_id, version_id, action, owner_open_id, fingerprint, expires_at)
       values ($1,$2,$3,$4,$5,$6,$7) returning *`,
      [row.token, row.note_id, row.version_id, row.action, row.owner_open_id, row.fingerprint, row.expires_at],
    );
    return result.rows[0]!;
  }

  async tokensOf(versionId: string): Promise<ReviewTokenRow[]> {
    return (await this.db.query<ReviewTokenRow>('select * from pa24.review_token where version_id = $1 order by expires_at desc', [versionId])).rows;
  }

  async getToken(token: string): Promise<ReviewTokenRow | null> {
    const result = await this.db.query<ReviewTokenRow>('select * from pa24.review_token where token = $1', [token]);
    return result.rows[0] ?? null;
  }

  async markTokenResult(token: string, result: unknown): Promise<void> {
    await this.db.query(`update pa24.review_token set result = $2 where token = $1`, [token, JSON.stringify(result)]);
  }

  async decisionsOf(noteId: string): Promise<ReviewDecisionRow[]> {
    const result = await this.db.query<ReviewDecisionRow>('select * from pa24.review_decision where note_id = $1 order by decided_at', [noteId]);
    return result.rows;
  }

  async updateDecisionSync(id: string, patch: { docSyncStatus: 'synced' | 'failed' | 'superseded'; error?: string }): Promise<void> {
    await this.db.query(
      `update pa24.review_decision set doc_sync_status = $2, doc_sync_error = $3 where id = $1`,
      [id, patch.docSyncStatus, patch.error ?? null],
    );
  }

  async failedSyncDecisions(noteId: string): Promise<ReviewDecisionRow[]> {
    const result = await this.db.query<ReviewDecisionRow>(
      `select * from pa24.review_decision where note_id = $1 and doc_sync_status in ('pending', 'failed') order by decided_at`,
      [noteId],
    );
    return result.rows;
  }

  /**
   * Transactional review decision (P31): credential, version state, note state
   * and the owner-notification intent commit together on one client.
   */
  async decideVersion(client: PaQueryer, row: {
    decisionId: string;
    noteId: string;
    versionId: string;
    versionStatus: 'approved' | 'returned';
    noteStatus: 'approved' | 'returned';
    decision: 'approve' | 'return';
    reviewerOpenId: string;
    token: string;
    fingerprint: string;
    notifyDedupKey: string;
    notifyTarget: string;
    notifyText: string;
  }): Promise<boolean> {
    // Serialize publication and decisions for this note. The document was
    // checked outside the transaction; local identity must still be current.
    await client.query('select id from pa24.note where id = $1 for update', [row.noteId]);
    const latest = (await client.query<NoteVersionRow>('select * from pa24.note_version where note_id = $1 order by version desc limit 1', [row.noteId])).rows[0];
    if (!latest || latest.id !== row.versionId || latest.status !== 'pending_review' || latest.fingerprint !== row.fingerprint) {
      throw new Error('待审版本已变化，本次点击未产生裁决；请核对最新审核卡。');
    }
    const token = await client.query(
      `update pa24.review_token set used_at = now() where token = $1 and used_at is null and version_id = $2 and owner_open_id = $3 and fingerprint = $4 and expires_at > now() returning token`,
      [row.token, row.versionId, row.reviewerOpenId, row.fingerprint],
    );
    if (!token.rowCount) return false;
    await client.query(
      `insert into pa24.review_decision (id, note_id, version_id, decision, reviewer_open_id, token, fingerprint)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [row.decisionId, row.noteId, row.versionId, row.decision, row.reviewerOpenId, row.token, row.fingerprint],
    );
    await client.query(`update pa24.note_version set status = $2, decided_at = now() where id = $1`, [row.versionId, row.versionStatus]);
    await client.query(`update pa24.note set status = $2, updated_at = now() where id = $1`, [row.noteId, row.noteStatus]);
    await client.query(
      `insert into pa24.outbox (dedup_key, channel, target, kind, content, status)
       values ($1, 'feishu', $2, 'text', $3::jsonb, 'pending') on conflict (dedup_key) do nothing`,
      [row.notifyDedupKey, row.notifyTarget, JSON.stringify({ text: row.notifyText })],
    );
    // Decided versions stop nagging immediately, in the same transaction (P33).
    await client.query(new ReviewReminderRepo(this.db).cancelForVersionSql, [row.versionId]);
    return true;
  }

  /** Review queue: notes awaiting action with their latest version state (P33). */
  async reviewQueue(limit = 50): Promise<(NoteRow & { latest: NoteVersionRow | null; pages: number })[]> {
    const result = await this.db.query<NoteRow>(
      `select * from pa24.note where status in ('awaiting_review', 'needs_rereview', 'returned') order by updated_at desc limit $1`,
      [limit],
    );
    const rows = [] as (NoteRow & { latest: NoteVersionRow | null; pages: number })[];
    for (const note of result.rows) {
      const latest = await this.latestVersion(note.id);
      const pages = await this.db.query<{ count: string }>(
        `select count(*) as count from pa24.note_page where note_id = $1 and status = 'saved'`,
        [note.id],
      );
      rows.push({ ...note, latest, pages: Number(pages.rows[0]!.count) });
    }
    return rows;
  }

  /** Pending-review versions for the bounded polling loop (P32). */
  async pendingReviewVersions(limit: number): Promise<NoteVersionRow[]> {
    const result = await this.db.query<NoteVersionRow>(
      `select * from pa24.note_version where status = 'pending_review' order by created_at limit $1`,
      [limit],
    );
    return result.rows;
  }

  /** Recently approved versions for today's overview (F28); live documents
   *  are re-verified by the caller so stale approvals drop out (P35). */
  async recentApproved(limit: number): Promise<NoteVersionRow[]> {
    const result = await this.db.query<NoteVersionRow>(
      `select * from pa24.note_version where status = 'approved' order by decided_at desc nulls last limit $1`,
      [limit],
    );
    return result.rows;
  }

  /** Versions with their review decisions for notes search (F28): unreviewed
   *  states are labeled from the decision join, never inherited. */
  async versionsWithDecisions(limit: number): Promise<NoteVersionDecision[]> {
    const result = await this.db.query<NoteVersionDecision>(
      `select v.*, n.title,
              d.decision, d.reviewer_open_id, d.decided_at as decision_at
       from pa24.note_version v
       left join pa24.note n on n.id = v.note_id
       left join pa24.review_decision d on d.version_id = v.id
       order by v.created_at desc limit $1`,
      [limit],
    );
    return result.rows;
  }
}

export interface ReviewReminderRow {
  id: string;
  note_id: string;
  version_id: string;
  kind: 'once' | 'daily' | string;
  remind_at: Date;
  status: 'pending' | 'paused' | 'sent' | 'done' | 'canceled' | string;
  sent_count: number;
  last_sent_at: Date | null;
  reason: string | null;
  created_at: Date;
  updated_at: Date;
}

export class ReviewReminderRepo {
  constructor(private readonly db: PaDb) {}

  async insert(row: { id: string; noteId: string; versionId: string; kind: 'once' | 'daily'; remindAt: Date; reason?: string }): Promise<ReviewReminderRow> {
    const result = await this.db.query<ReviewReminderRow>(
      `insert into pa24.review_reminder (id, note_id, version_id, kind, remind_at, reason)
       values ($1,$2,$3,$4,$5,$6) returning *`,
      [row.id, row.noteId, row.versionId, row.kind, row.remindAt, row.reason ?? null],
    );
    return result.rows[0]!;
  }

  async get(id: string): Promise<ReviewReminderRow | null> {
    const result = await this.db.query<ReviewReminderRow>('select * from pa24.review_reminder where id = $1', [id]);
    return result.rows[0] ?? null;
  }

  /** Due, unpaused reminders; claimed with SKIP LOCKED so one Host sends once. */
  async claimDue(now: Date, limit: number): Promise<ReviewReminderRow[]> {
    const result = await this.db.query<ReviewReminderRow>(
      `update pa24.review_reminder set updated_at = now()
       where id in (
         select id from pa24.review_reminder
         where status = 'pending' and remind_at <= $1
         order by remind_at limit $2 for update skip locked
       ) returning *`,
      [now, limit],
    );
    return result.rows;
  }

  async update(id: string, patch: Partial<Pick<ReviewReminderRow, 'status' | 'remind_at' | 'sent_count' | 'last_sent_at'>>): Promise<ReviewReminderRow | null> {
    const { sets, values } = updateAssignments(id, patch);
    const result = await this.db.query<ReviewReminderRow>(`update pa24.review_reminder set ${sets.join(', ')} where id = $1 returning *`, values);
    return result.rows[0] ?? null;
  }

  /** A send may commit after the archive list was read. Preserve its receipt. */
  async cancelActive(id: string): Promise<boolean> {
    const result = await this.db.query(`update pa24.review_reminder set status = 'canceled', updated_at = now()
      where id = $1 and status in ('pending', 'paused') returning id`, [id]);
    return result.rows.length === 1;
  }

  /** Cancel every in-flight nag for a version (decision/supersede path). */
  cancelForVersionSql = `update pa24.review_reminder set status = 'canceled', updated_at = now() where version_id = $1 and status in ('pending', 'paused')`;

  async cancelForVersion(versionId: string): Promise<number> {
    const result = await this.db.query(this.cancelForVersionSql, [versionId]);
    return result.rowCount ?? 0;
  }


  async activeForNote(noteId: string): Promise<ReviewReminderRow[]> {
    const result = await this.db.query<ReviewReminderRow>(
      `select * from pa24.review_reminder where note_id = $1 and status in ('pending', 'paused') order by remind_at`,
      [noteId],
    );
    return result.rows;
  }

  async activeAll(limit = 50): Promise<ReviewReminderRow[]> {
    const result = await this.db.query<ReviewReminderRow>(
      `select * from pa24.review_reminder where status in ('pending', 'paused') order by remind_at limit $1`,
      [limit],
    );
    return result.rows;
  }
}

// ---- outreach, recurring tasks, waiting items (F08) ------------------------

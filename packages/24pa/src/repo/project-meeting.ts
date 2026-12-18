import { sourceIdentityKey } from '../source-config.js';
import { isDeepStrictEqual } from 'node:util';
import type { PaDb, PaQueryer } from '../db.js';
import type { CalendarInstruction } from '../calendar-instruction.js';
import type { CalendarReference } from '../calendar-reference.js';
import type { SourceTarget } from '../source-registry.js';
import { absoluteInstant } from '../calendar-time.js';
import { projectMeetingOperationId, projectMeetingWorkId } from '../project-meeting-worker.js';
import { readLedgerOwner } from './ledger.js';

export interface MeetingDraft {
  meetingId: string; revision: number; workspaceId: string; owner: string;
  sessionId: string; authority: string; projectId: string; confirmationId: string;
  messageId: string; turn: number; instruction: CalendarInstruction;
  target: SourceTarget; reference: CalendarReference | null;
}

export interface MeetingRecord extends MeetingDraft {
  state: 'pending' | 'confirmed' | 'dismissed';
  workId: string | null; confirmedBy: 'chat' | 'panel' | null; proofId: string | null;
}

interface Settlement {
  meetingId: string; revision: number; confirmationId: string;
  workId: string | null; confirmedBy: 'chat' | 'panel'; proofId: string;
}

export interface MeetingRow {
  meeting_id: string; revision: number; workspace_id: string; owner_open_id: string;
  session_id: string; authority: string; project_id: string; confirmation_id: string;
  message_id: string; turn: number; instruction: CalendarInstruction;
  target: SourceTarget; reference: CalendarReference | null; state: MeetingRecord['state'];
  work_id: string | null; confirmed_by: MeetingRecord['confirmedBy']; proof_id: string | null;
}

const changed = () => new Error('项目安排已变化，请刷新后核对最新预览。');
const wrongOwner = () => new Error('无法核对项目安排的工作区与主人。');
const present = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && !value.includes('\0');

function record(row: MeetingRow): MeetingRecord {
  return {
    meetingId: row.meeting_id, revision: row.revision, workspaceId: row.workspace_id, owner: row.owner_open_id,
    sessionId: row.session_id, authority: row.authority, projectId: row.project_id, confirmationId: row.confirmation_id,
    messageId: row.message_id, turn: row.turn, instruction: row.instruction, target: row.target, reference: row.reference,
    state: row.state, workId: row.work_id, confirmedBy: row.confirmed_by, proofId: row.proof_id,
  };
}

function validateDraft(draft: MeetingDraft) {
  const { instruction, target, reference } = draft;
  if (![draft.meetingId, draft.sessionId, draft.authority, draft.projectId, draft.confirmationId, draft.messageId,
    instruction?.timeZone, target?.sourceId, target?.identity?.ownerId, target?.identity?.authority,
    target?.resource?.id, target?.scopeHash, target?.connectionHash].every(present)
    || !Number.isSafeInteger(draft.revision) || draft.revision < 1 || !Number.isSafeInteger(draft.turn) || draft.turn < 0
    || target.domain !== 'calendar' || instruction.source?.id !== target.sourceId || target.identity.platform !== target.platform
    || target.identityKey !== sourceIdentityKey(target.identity) || !Number.isSafeInteger(target.registrationRevision)
    || !['calendar_create', 'calendar_update', 'calendar_cancel'].includes(instruction.action))
    throw new Error('请核对项目、日历与预览依据。');
  if (instruction.action === 'calendar_create') {
    if (reference !== null || !present(instruction.summary)) throw changed();
  } else if (!reference || ![reference.eventId, reference.workId].every(present)
    || !/^[0-9a-f]{64}$/.test(reference.version) || reference.operationId !== projectMeetingOperationId(reference.workId)
    || reference.sourceId !== target.sourceId || !isDeepStrictEqual(reference.sourceTarget, target)) throw changed();
  if (instruction.action === 'calendar_cancel') {
    if (instruction.start != null || instruction.durationMinutes != null) throw changed();
  } else {
    if (!present(instruction.start) || !Number.isSafeInteger(instruction.durationMinutes) || instruction.durationMinutes! <= 0)
      throw new Error('请核对会议时段。');
    absoluteInstant(instruction.start);
  }
}

// A pending edit or its dismissal preserves the original calendar receipt.
// A settled change can only lead to another change of that same meeting.
function checkPrevious(draft: MeetingDraft, prior: MeetingRecord | null) {
  if (draft.revision !== (prior?.revision ?? 0) + 1) throw changed();
  if (!prior) {
    if (draft.reference) throw changed();
    return;
  }
  if (draft.projectId !== prior.projectId || draft.sessionId !== prior.sessionId) throw changed();
  if (prior.state === 'confirmed') {
    if (prior.instruction.action === 'calendar_cancel' || !draft.reference || draft.reference.workId !== prior.workId
      || !isDeepStrictEqual(prior.target, draft.target)
      || (prior.reference && prior.reference.eventId !== draft.reference.eventId)) throw changed();
  } else if (!isDeepStrictEqual(prior.reference, draft.reference)) throw changed();
}

/** The isolated backup reader applies the same revision and target checks as
 * admission. A restored proposal has no permission to rebind to a new source. */
export function checkMeetingHistory(rows: MeetingRow[]) {
  const latest = new Map<string, MeetingRecord>();
  const history = rows.map(record).sort((a, b) => a.revision - b.revision);
  for (const entry of history) {
    validateDraft(entry);
    checkPrevious(entry, latest.get(entry.meetingId) ?? null);
    if (entry.state !== 'pending' && !present(entry.proofId)) throw changed();
    latest.set(entry.meetingId, entry);
  }
  return history;
}

export class ProjectMeetingRepo {
  constructor(private readonly db: PaDb) {}

  private async owner(tx: PaQueryer) {
    if (this.db.kind !== 'sqlite') throw new Error('项目安排需要 SQLite 工作区。');
    const ledger = await readLedgerOwner(tx);
    if (!ledger || !present(ledger.workspace_id) || !present(ledger.owner_open_id)) throw wrongOwner();
    return ledger;
  }

  private async one(tx: PaQueryer, where: string, args: string[]): Promise<MeetingRecord | null> {
    const ledger = await this.owner(tx);
    const row = (await tx.query<MeetingRow>(`select * from pa24.project_meeting where ${where}`, args)).rows[0];
    if (!row) return null;
    if (row.workspace_id !== ledger.workspace_id || row.owner_open_id !== ledger.owner_open_id) throw wrongOwner();
    return record(row);
  }

  current(meetingId: string, tx: PaQueryer = this.db) {
    return this.one(tx, 'meeting_id = $1 order by revision desc limit 1', [meetingId]);
  }

  byWork(workId: string, tx: PaQueryer = this.db) {
    return this.one(tx, 'work_id = $1', [workId]);
  }

  byMessage(sessionId: string, messageId: string, tx: PaQueryer = this.db) {
    return this.one(tx, 'session_id = $1 and message_id = $2', [sessionId, messageId]);
  }

  async list(limit: number): Promise<MeetingRecord[]> {
    const ledger = await this.owner(this.db);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('请指定要查阅的项目安排条数。');
    const result = await this.db.query<MeetingRow>(`select * from pa24.project_meeting
      where workspace_id = $1 and owner_open_id = $2 and (meeting_id, revision) in (
        select meeting_id, max(revision) from pa24.project_meeting group by meeting_id
      ) order by updated_at desc, rowid desc limit $3`, [ledger.workspace_id, ledger.owner_open_id, Math.min(limit, 20)]);
    return result.rows.map(record);
  }

  async save(draft: MeetingDraft, tx?: PaQueryer): Promise<MeetingRecord> {
    if (!tx) return this.db.withTransaction(client => this.save(draft, client));
    const ledger = await this.owner(tx);
    if (draft.workspaceId !== ledger.workspace_id || draft.owner !== ledger.owner_open_id) throw wrongOwner();
    validateDraft(draft);
    const previous = await this.current(draft.meetingId, tx);
    checkPrevious(draft, previous);
    const row = (await tx.query<MeetingRow>(`insert into pa24.project_meeting
      (meeting_id, revision, workspace_id, owner_open_id, session_id, authority, project_id, confirmation_id,
       message_id, turn, instruction, target, reference)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) on conflict do nothing returning *`,
    [draft.meetingId, draft.revision, draft.workspaceId, draft.owner, draft.sessionId, draft.authority,
      draft.projectId, draft.confirmationId, draft.messageId, draft.turn, draft.instruction, draft.target, draft.reference])).rows[0];
    if (!row) throw changed();
    return record(row);
  }

  /** The caller checks replay first and admits the work in the same transaction.
   * A stale card, including a replaced pending revision, never wins this update. */
  async settle(input: Settlement, tx: PaQueryer): Promise<MeetingRecord> {
    const ledger = await this.owner(tx);
    const { meetingId, revision, confirmationId, workId, confirmedBy, proofId } = input;
    if (!present(proofId) || !['chat', 'panel'].includes(confirmedBy)
      || (workId !== null && workId !== projectMeetingWorkId(confirmationId))) throw changed();
    const row = (await tx.query<MeetingRow>(`update pa24.project_meeting
      set state = $1, work_id = $2, confirmed_by = $3, proof_id = $4, updated_at = now()
      where workspace_id = $5 and owner_open_id = $6 and meeting_id = $7 and revision = $8
        and confirmation_id = $9 and state = 'pending'
        and ($3 <> 'chat' or (message_id <> $4 and not exists (
          select 1 from pa24.project_meeting used where used.session_id = pa24.project_meeting.session_id
            and used.confirmed_by = 'chat' and used.proof_id = $4
        )))
        and revision = (select max(revision) from pa24.project_meeting where meeting_id = $7)
      returning *`, [workId === null ? 'dismissed' : 'confirmed', workId, confirmedBy, proofId,
      ledger.workspace_id, ledger.owner_open_id, meetingId, revision, confirmationId])).rows[0];
    if (!row) throw changed();
    return record(row);
  }
}

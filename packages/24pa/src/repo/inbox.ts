// Split from repo.ts (round-3 review): one aggregate per file; the
// Repos facade in index.ts is the unchanged seam every caller already uses.
import type { PaDb, PaQueryer } from '../db.js';
import { localDay } from '../calendar-time.js';
import type { DailyWorkPlan } from '../work-planning-model.js';
import type { InboundEvent } from '../feishu.js';

export type InboxStatus = 'received' | 'processing' | 'admitted' | 'delivered' | 'rejected' | 'duplicate';

export interface InboxRow {
  event_id: string;
  source: string;
  kind: string;
  payload: any;
  status: InboxStatus;
  request_id: string | null;
  target_session: string | null;
  error: string | null;
  created_at: Date;
  processed_at: Date | null;
  binding_generation?: string | null;
}

export interface NewInbox {
  eventId: string;
  source: 'feishu' | 'local' | 'panel' | 'weixin';
  kind: 'message' | 'card' | 'command';
  payload: unknown;
  /** Only the receiving runtime supplies this; never read it from the message. */
  planTimeZone?: string;
}

export type WeixinNumberedIntent = { workId: string; revision: number; state: 'checking' | 'supplement' | 'ordinary' | 'unconfirmed' };
export type ChoiceIntent = { stamp: string; state: 'checking' | 'resolved'; suggestion?: number };

export class InboxRepo {
  constructor(private readonly db: PaDb) {}

  async latestWeixinMessage(generation: string, exclude = ''): Promise<InboxRow | null> {
    if (this.db.kind !== 'sqlite') return null;
    return (await this.db.query<InboxRow>(`select * from pa24.inbox where source='weixin' and kind='message'
      and binding_generation=$1 and status <> 'rejected' and event_id <> $2
      order by created_at desc, rowid desc limit 1`, [generation, exclude])).rows[0] ?? null;
  }

  async hasUnsettled(): Promise<boolean> {
    const result = await this.db.query(`select event_id from pa24.inbox where status in ('received', 'processing', 'admitted') limit 1`);
    return result.rows.length > 0;
  }

  /** Insert once; platform redelivery returns the original row untouched. */
  async insert(row: NewInbox): Promise<{ inserted: boolean; row: InboxRow }> {
    const event = row.payload as (InboundEvent & { dedupScope?: { app: string; tenant: string | null } }) | null;
    if (this.db.kind !== 'sqlite' || row.source !== 'feishu' || row.kind !== 'message') {
      return this.insertEvent(row, this.db);
    }
    // One ledger per workspace. Check the verified sender before either entry can claim this
    // message, even across changes of routing mode. A rejected reply after admission
    // retains its original request and session. A rejected photo can already have
    // a note page instead. An identity recheck can fail before either exists.
    // Refusals at ingress never acquire any of these markers.
    // Before #403 the flattened SDK callback was stored under the message ID with
    // both identity fields empty. Suppress its replay without upgrading its authority.
    return this.db.withTransaction(async tx => {
      if (!event?.messageId) return this.insertEvent(row, tx);
      // Within a known receiver and sender, a missing tenant on either delivery
      // cannot turn the same native message into a new request. Older receipts
      // without a receiver keep the exact identity and legacy SDK rules.
      const first = (await tx.query<InboxRow>(`select * from pa24.inbox
        where source = 'feishu' and kind = 'message'
          and (status in ('received', 'processing', 'admitted', 'delivered', 'duplicate')
            or (status = 'rejected' and (
              (request_id is not null and target_session is not null)
              or (payload ->> 'rejected' is null and payload ->> 'identityRejected' = 1)
              or (payload ->> 'rejected' is null and payload ->> 'messageType' in ('image', 'file')
                and exists (select 1 from pa24.note_page where message_id = $1
                  and image_key = coalesce(payload ->> 'imageKey', payload ->> 'fileKey'))))))
          and payload ->> 'messageId' = $1 and payload ->> 'senderOpenId' = $4
          and ((payload ->> 'dedupScope' is null and (
                (payload ->> 'appId' = $2 and payload ->> 'tenantKey' = $3)
                or (event_id = $1 and payload ->> 'appId' = '' and payload ->> 'tenantKey' = '')))
            or (json_extract(payload, '$.dedupScope.app') = $5
              and ($6 is null or json_extract(payload, '$.dedupScope.tenant') is null
                or json_extract(payload, '$.dedupScope.tenant') = $6)))
        limit 1`,
      [event.messageId, event.appId, event.tenantKey, event.senderOpenId,
        event.dedupScope?.app ?? event.appId, event.dedupScope ? event.dedupScope.tenant : event.tenantKey])).rows[0];
      if (first) return { inserted: false, row: first };
      return this.insertEvent(row, tx);
    });
  }

  private async insertEvent(row: NewInbox, tx: PaQueryer): Promise<{ inserted: boolean; row: InboxRow }> {
    const result = await tx.query<InboxRow>(
      `insert into pa24.inbox (event_id, source, kind, payload, status) values ($1, $2, $3, $4, 'received')
       on conflict (event_id) do nothing returning *`,
      [row.eventId, row.source, row.kind, JSON.stringify(row.payload)],
    );
    if (result.rowCount === 0) {
      const existing = await tx.query<InboxRow>('select * from pa24.inbox where event_id = $1', [row.eventId]);
      return { inserted: false, row: existing.rows[0]! };
    }
    const saved = result.rows[0]!;
    // The inbox and plan use separate tables. Their clocks can tie, so take
    // the selection in the same SQLite transaction as the first receipt.
    if (this.db.kind === 'sqlite' && row.source === 'feishu' && row.kind === 'message' && row.planTimeZone) {
      const timeZone = row.planTimeZone, date = localDay(saved.created_at, timeZone).date;
      const plan = (await tx.query<{ content: DailyWorkPlan }>('select content from pa24.work_planning where id=$1',
        [`day:${timeZone}:${date}`])).rows[0];
      saved.payload = { ...saved.payload, receivedPlan: { date, timeZone, revision: plan?.content.accepted?.revision ?? null } };
      await tx.query('update pa24.inbox set payload=$2 where event_id=$1', [row.eventId, JSON.stringify(saved.payload)]);
    }
    return { inserted: true, row: saved };
  }

  /** Atomically record an event that will never be processed (wrong sender, app, or tenant). */
  async insertRejected(row: NewInbox, reason: string): Promise<void> {
    await this.db.query(
      `insert into pa24.inbox (event_id, source, kind, payload, status, error, processed_at)
       values ($1, $2, $3, $4, 'rejected', $5, now()) on conflict (event_id) do nothing`,
      [row.eventId, row.source, row.kind, JSON.stringify({ ...(row.payload as object), rejected: reason }), reason],
    );
  }

  /** SQLite keeps the original message claimed if its identity changed while queued. */
  async rejectIdentityRecheck(eventId: string, reason: string): Promise<void> {
    await this.db.query(
      `update pa24.inbox set status = 'rejected', error = $2, processed_at = now(),
         payload = json_set(payload, '$.identityRejected', 1)
       where event_id = $1 and source = 'feishu' and status in ('received', 'processing')`,
      [eventId, reason],
    );
  }

  /** Replies to different receipts can still append to the same note. Use the
   * SQLite insertion order even when two messages share a timestamp. */
  async pendingNoteAttachments(noteId: string, beforeEventId?: string): Promise<InboundEvent[]> {
    if (this.db.kind !== 'sqlite') return [];
    const pending = await this.db.query<{ payload: InboundEvent }>(
      `select i.payload from pa24.inbox i join pa24.message_route r on r.message_id = (i.payload ->> 'parentMessageId')
       where r.note_id = $1 and i.source = 'feishu' and i.kind = 'message'
         and i.status in ('received', 'processing') and i.payload ->> 'messageType' in ('image', 'file')
         and ($2 is null or i.rowid < (select rowid from pa24.inbox where event_id = $2))`, [noteId, beforeEventId ?? null]);
    return pending.rows.map(row => row.payload);
  }

  /** Claim queued rows for the single dispatcher; SKIP LOCKED keeps future workers safe. */
  async claim(limit: number): Promise<InboxRow[]> {
    const sqlite = this.db.kind === 'sqlite';
    const result = await this.db.query<InboxRow & { receipt_order: number }>(
      `update pa24.inbox set status = 'processing'
       where event_id in (
         select event_id from pa24.inbox where status = 'received'
         and (source <> 'weixin' or exists (select 1 from pa24.weixin_binding b
           where b.generation = pa24.inbox.binding_generation and b.state = 'active' and b.enabled = true))
         order by ${sqlite ? 'rowid' : 'created_at'} limit $1 for update skip locked
       ) returning *${sqlite ? ', rowid as receipt_order' : ''}`,
      [limit],
    );
    // UPDATE RETURNING does not itself guarantee dispatch order.
    return sqlite ? result.rows.sort((a, b) => a.receipt_order - b.receipt_order) : result.rows;
  }

  async startNumberedIntent(eventId: string, generation: string, workId: string, revision: number): Promise<boolean> {
    if (this.db.kind !== 'sqlite') return false;
    const intent: WeixinNumberedIntent = { workId, revision, state: 'checking' };
    const result = await this.db.query(`update pa24.inbox set payload = json_set(payload, '$.numberedIntent', json($3))
      where event_id = $1 and source = 'weixin' and binding_generation = $2 and status = 'processing'
        and json_type(payload, '$.replyTo') = 'null' and json_type(payload, '$.numberedIntent') is null`,
    [eventId, generation, JSON.stringify(intent)]);
    return result.rowCount === 1;
  }

  async finishNumberedIntent(eventId: string, generation: string, intent: Omit<WeixinNumberedIntent, 'state'> &
    { state: Exclude<WeixinNumberedIntent['state'], 'checking'> }): Promise<boolean> {
    if (this.db.kind !== 'sqlite') return false;
    const result = await this.db.query(`update pa24.inbox set payload = json_set(payload, '$.numberedIntent', json($4))
      where event_id = $1 and source = 'weixin' and binding_generation = $2 and status = 'processing'
        and json_extract(payload, '$.numberedIntent.workId') = $3 and json_extract(payload, '$.numberedIntent.state') = 'checking'`,
    [eventId, generation, intent.workId, JSON.stringify(intent)]);
    return result.rowCount === 1;
  }

  async startChoiceIntent(eventId: string, stamp: string): Promise<boolean> {
    if (this.db.kind !== 'sqlite') return false;
    const intent: ChoiceIntent = { stamp, state: 'checking' };
    const result = await this.db.query(`update pa24.inbox set payload = json_set(payload, '$.choiceIntent', json($2))
      where event_id = $1 and source in ('feishu', 'weixin') and status = 'processing'
        and json_type(payload, '$.choiceIntent') is null`, [eventId, JSON.stringify(intent)]);
    return result.rowCount === 1;
  }

  async finishChoiceIntent(eventId: string, stamp: string, suggestion?: number): Promise<boolean> {
    if (this.db.kind !== 'sqlite') return false;
    const intent: ChoiceIntent = { stamp, state: 'resolved', suggestion };
    const result = await this.db.query(`update pa24.inbox set payload = json_set(payload, '$.choiceIntent', json($3))
      where event_id = $1 and source in ('feishu', 'weixin') and status = 'processing'
        and json_extract(payload, '$.choiceIntent.stamp') = $2 and json_extract(payload, '$.choiceIntent.state') = 'checking'`,
    [eventId, stamp, JSON.stringify(intent)]);
    return result.rowCount === 1;
  }

  /** Never regress a settled receipt if COMMIT succeeded but its reply was lost. */
  async recordProcessingError(eventId: string, message: string): Promise<void> {
    await this.db.query("update pa24.inbox set error = $2 where event_id = $1 and status = 'processing'", [eventId, message]);
  }

  /** Restart reconcile (F28): rows stuck mid-dispatch requeue for retry. */
  async resetProcessing(): Promise<void> {
    await this.db.query(`update pa24.inbox set status = 'received' where status = 'processing'`);
  }

  /** Restart reconcile (F28): admitted-but-undelivered events, surfaced to
   *  the owner instead of guessing an outcome across the crash. */
  async listAdmitted(): Promise<InboxRow[]> {
    const result = await this.db.query<InboxRow>(`select * from pa24.inbox where status = 'admitted'`);
    return result.rows;
  }

  /** Close out admitted events a finished work-item turn consumed (F28). */
  async settleDelivered(targetSession: string): Promise<void> {
    await this.db.query(
      `update pa24.inbox set status = 'delivered', processed_at = now() where target_session = $1 and status = 'admitted'`,
      [targetSession],
    );
  }

  async rejectForTarget(targetSession: string, error: string): Promise<void> {
    await this.db.query(`update pa24.inbox set status = 'rejected', error = $2, processed_at = now()
      where target_session = $1 and status = 'admitted'`, [targetSession, error]);
  }

  async mark(eventId: string, patch: { status: InboxStatus; requestId?: string; targetSession?: string; error?: string },
    admission?: { sessionId: string; requestId: string; provisional?: string }): Promise<void> {
    // The execution can hand a supplement back before its own native receipt
    // arrives. Only the still-current admission may update or settle this row.
    const condition = admission ? " and status = 'admitted' and target_session = $7 and request_id in ($8, $9)" : '';
    await this.db.query(
      `update pa24.inbox set status = $2,
         request_id = coalesce($3, request_id),
         target_session = coalesce($4, target_session),
         error = $5,
         processed_at = case when $6 then now() else processed_at end
       where event_id = $1${condition}`,
      [eventId, patch.status, patch.requestId ?? null, patch.targetSession ?? null, patch.error ?? null, ['admitted', 'delivered', 'rejected', 'duplicate'].includes(patch.status),
        ...(admission ? [admission.sessionId, admission.requestId, admission.provisional ?? admission.requestId] : [])],
    );
  }

  async get(eventId: string): Promise<InboxRow | null> {
    const result = await this.db.query<InboxRow>('select * from pa24.inbox where event_id = $1', [eventId]);
    return result.rows[0] ?? null;
  }
  async weixinRows(generation: string, offset = 0): Promise<InboxRow[]> {
    return (await this.db.query<InboxRow>('select * from pa24.inbox where binding_generation = $1 order by created_at desc, event_id limit 50 offset $2', [generation, offset])).rows;
  }
  /** A retry is a new host request for the same owner message. Only the current request may settle it. */
  async leadInput(requestId: string, sessionId: string): Promise<InboxRow | null> {
    const prefix = /^(feishu|weixin)(-eval)?:/.exec(requestId);
    if (!prefix) return null;
    const row = prefix[2] ? await this.forRequest(requestId, sessionId) : await this.get(requestId.slice(prefix[0].length));
    return row && row.source === prefix[1] && row.request_id === requestId && row.target_session === sessionId ? row : null;
  }
  async forRequest(requestId: string, sessionId: string): Promise<InboxRow | null> {
    const rows = (await this.db.query<InboxRow>('select * from pa24.inbox where request_id = $1 and target_session = $2', [requestId, sessionId])).rows;
    return rows.length === 1 ? rows[0]! : null;
  }
}

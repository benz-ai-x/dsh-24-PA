import type { PaDb, PaQueryer } from '../db.js';

/** What one Lead turn had accepted when it ended: the owner's acceptance receipt. It is sent once, to the
 * identity fixed when the event arrived, and keeps the channel's id of the message that carried it. */
export interface AcceptanceReceiptRow {
  id: string;
  inbox_event_id: string;
  trigger_id: string;
  eval_id: string;
  /** The Lead's turn that accepted the members. */
  turn: number;
  lead_session_id: string;
  channel: 'feishu' | 'weixin';
  /** Who it goes to: the source identity the event arrived under. */
  delivery_identity: string;
  /** WeChat only: the binding generation the identity was valid under. */
  binding_generation: string | null;
  /** The merged receipt. Null when the Lead's own turn output is the reply (the compatibility tool). */
  text: string | null;
  /** The outbox message that carries it. */
  outbox_key: string;
  /** The channel's message id, once sent. */
  message_id: string | null;
  created_at: Date;
}

export interface ReceiptMemberRow {
  receipt_id: string;
  work_item_id: string;
  decision_item_id: string;
  /** This item's line of the merged receipt; null when the receipt has no text of its own. */
  line: string | null;
  seq: number;
}

export class RoutingReceiptRepo {
  constructor(private readonly db: PaDb) {}
  async forEvaluation(evalId: string): Promise<AcceptanceReceiptRow | null> {
    return (await this.db.query<AcceptanceReceiptRow>('select * from pa24.routing_receipt where eval_id = $1', [evalId])).rows[0] ?? null;
  }
  async byOutboxKey(outboxKey: string, tx: PaQueryer = this.db): Promise<AcceptanceReceiptRow | null> {
    return (await tx.query<AcceptanceReceiptRow>('select * from pa24.routing_receipt where outbox_key = $1', [outboxKey])).rows[0] ?? null;
  }
  async get(id: string, tx: PaQueryer = this.db): Promise<AcceptanceReceiptRow | null> {
    return (await tx.query<AcceptanceReceiptRow>('select * from pa24.routing_receipt where id = $1', [id])).rows[0] ?? null;
  }
  async open(row: Pick<AcceptanceReceiptRow, 'id' | 'inbox_event_id' | 'trigger_id' | 'eval_id' | 'turn' | 'lead_session_id' | 'channel' | 'delivery_identity' | 'binding_generation' | 'outbox_key'>, tx: PaQueryer): Promise<AcceptanceReceiptRow> {
    return (await tx.query<AcceptanceReceiptRow>(`insert into pa24.routing_receipt
      (id, inbox_event_id, trigger_id, eval_id, turn, lead_session_id, channel, delivery_identity, binding_generation, outbox_key)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
    [row.id, row.inbox_event_id, row.trigger_id, row.eval_id, row.turn, row.lead_session_id, row.channel, row.delivery_identity, row.binding_generation, row.outbox_key])).rows[0]!;
  }
  async members(receiptId: string, tx: PaQueryer = this.db): Promise<ReceiptMemberRow[]> {
    return (await tx.query<ReceiptMemberRow>('select * from pa24.routing_receipt_member where receipt_id = $1 order by seq', [receiptId])).rows;
  }
  /** Adds one work item the turn accepted. A work item is in one receipt: it is accepted once. */
  async join(receiptId: string, member: Omit<ReceiptMemberRow, 'receipt_id' | 'seq'>, tx: PaQueryer): Promise<ReceiptMemberRow> {
    return (await tx.query<ReceiptMemberRow>(`insert into pa24.routing_receipt_member (receipt_id, work_item_id, decision_item_id, line, seq)
      values ($1,$2,$3,$4,(select coalesce(max(seq), -1) + 1 from pa24.routing_receipt_member where receipt_id = $1)) returning *`,
    [receiptId, member.work_item_id, member.decision_item_id, member.line ?? null])).rows[0]!;
  }
  async setText(receiptId: string, text: string | null, tx: PaQueryer): Promise<void> {
    await tx.query('update pa24.routing_receipt set text = $2 where id = $1', [receiptId, text]);
  }
  /** The receipt reached the owner: keep the channel's message id with it. */
  async deliver(outboxKey: string, messageId: string, tx: PaQueryer = this.db): Promise<AcceptanceReceiptRow | null> {
    return (await tx.query<AcceptanceReceiptRow>('update pa24.routing_receipt set message_id = $2 where outbox_key = $1 and message_id is null returning *', [outboxKey, messageId])).rows[0] ?? null;
  }
  /** The receipt a channel message carried, whoever asks: what names its members, before the asker is checked. */
  async byMessage(channel: AcceptanceReceiptRow['channel'], messageId: string, tx: PaQueryer = this.db): Promise<AcceptanceReceiptRow | null> {
    return (await tx.query<AcceptanceReceiptRow>('select * from pa24.routing_receipt where channel = $1 and message_id = $2', [channel, messageId])).rows[0] ?? null;
  }
  /** The members a reply to that channel message names, when it is read back under the identity the receipt
   * went to (and, for WeChat, under the binding generation it was valid under). */
  async membersOf(channel: AcceptanceReceiptRow['channel'], messageId: string, deliveryIdentity: string, generation?: string | null, tx: PaQueryer = this.db): Promise<ReceiptMemberRow[]> {
    const receipt = (await tx.query<AcceptanceReceiptRow>(`select * from pa24.routing_receipt where channel = $1 and message_id = $2
      and delivery_identity = $3 and coalesce(binding_generation, '') = coalesce($4, '')`, [channel, messageId, deliveryIdentity, generation ?? null])).rows[0];
    return receipt ? this.members(receipt.id, tx) : [];
  }
}

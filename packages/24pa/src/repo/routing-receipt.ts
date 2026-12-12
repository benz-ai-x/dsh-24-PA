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

/** One owner-facing list of the work a turn accepted: a line per item, each with the id to refer to it by. */
export function composeReceipt(lines: string[], workItemIds: string[]): string {
  const items = lines.map((line, index) => `${lines.length > 1 ? `${index + 1}. ` : ''}${line}（编号 ${workItemIds[index]}）`);
  return lines.length > 1 ? `已安排 ${lines.length} 项交办：\n${items.join('\n')}` : `已安排交办：${items[0]}`;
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
  /** The original item list and the receipt of each acceptance can differ in order.
   * Keep incomplete decisions visible so a missing member cannot shrink the choice. */
  async acceptedWork(triggerId: string) {
    const accepted = (await this.db.query<{ id: string; work_item_id: string; decision_item_id: string; receipt_id: string | null }>(
      `select d.id, d.work_item_id, d.decision_item_id, r.id as receipt_id from pa24.routing_decision d
       left join pa24.routing_item i on i.trigger_id = d.trigger_id and i.decision_item_id = d.decision_item_id
       left join pa24.routing_receipt_member m on m.work_item_id = d.work_item_id and m.decision_item_id = i.decision_item_id
       left join pa24.routing_receipt r on r.id = m.receipt_id and r.trigger_id = d.trigger_id and r.eval_id = d.eval_id
       where d.kind = 'accept' and d.trigger_id = $1 order by i.seq`, [triggerId])).rows;
    // Check in both directions. If the decision itself is missing the join above
    // cannot see it, but the receipt the owner saw still names the work.
    const members = await this.db.query<{ n: number }>(
      `select count(*) as n from pa24.routing_receipt_member m join pa24.routing_receipt r
       on r.id = m.receipt_id where r.trigger_id = $1`, [triggerId]);
    return accepted.some(row => !row.receipt_id) || accepted.length !== Number(members.rows[0]?.n) ? null : accepted;
  }

  /** Use the actual channel reply for a numbered choice, including a question sent before an upgrade. */
  async delivery(messageId: string) {
    const result = await this.db.query<{ dedup_key: string; target: string; content: { text?: string } }>(
      "select dedup_key, target, content from pa24.outbox where channel = 'feishu' and message_id = $1 limit 2", [messageId]);
    return result.rows.length === 1 ? result.rows[0]! : null;
  }

  async members(receiptId: string, tx: PaQueryer = this.db): Promise<ReceiptMemberRow[]> {
    return (await tx.query<ReceiptMemberRow>('select * from pa24.routing_receipt_member where receipt_id = $1 order by seq', [receiptId])).rows;
  }
  /** A quoted receipt must still name exactly the accepted items it carried. */
  async verifiedMembers(receipt: AcceptanceReceiptRow, text: string | undefined) {
    const members = await this.members(receipt.id);
    const accepted = await this.acceptedWork(receipt.trigger_id);
    if (!accepted || !members.length) return null;
    const expected = accepted.filter(row => row.receipt_id === receipt.id);
    if (expected.length !== members.length || members.some((member, index) => member.seq !== index ||
      !expected.some(row => row.work_item_id === member.work_item_id && row.decision_item_id === member.decision_item_id))) return null;
    if (receipt.text !== null && (receipt.text !== text ||
      receipt.text !== composeReceipt(members.map(row => row.line ?? ''), members.map(row => row.work_item_id)))) return null;
    return members;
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
  /** The unique receipt sent under this identity and, for WeChat, binding generation. */
  async deliveredTo(channel: AcceptanceReceiptRow['channel'], messageId: string, deliveryIdentity: string, generation?: string | null, tx: PaQueryer = this.db) {
    const rows = (await tx.query<AcceptanceReceiptRow>(`select * from pa24.routing_receipt where channel = $1 and message_id = $2
      and delivery_identity = $3 and coalesce(binding_generation, '') = coalesce($4, '') limit 2`, [channel, messageId, deliveryIdentity, generation ?? null])).rows;
    return rows.length === 1 ? rows[0]! : null;
  }
  async membersOf(channel: AcceptanceReceiptRow['channel'], messageId: string, deliveryIdentity: string, generation?: string | null, tx: PaQueryer = this.db): Promise<ReceiptMemberRow[]> {
    const receipt = await this.deliveredTo(channel, messageId, deliveryIdentity, generation, tx);
    return receipt ? this.members(receipt.id, tx) : [];
  }
}

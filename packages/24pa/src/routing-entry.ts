import type { PaDb, PaQueryer } from './db.js';
import type { Repos } from './repo/index.js';
import type { InboxRow } from './repo/inbox.js';
import type { AcceptanceReceiptRow, ReceiptMemberRow } from './repo/routing-receipt.js';
import type { TriggerEventRow, TriggerSource } from './repo/trigger-event.js';
import type { WorkRouter } from './work-router.js';
import { WorkAttach } from './work-attach.js';
import { WorkHandback } from './work-handback.js';
import { handbackNote } from './prompts.js';
import { taskPlanFingerprint } from './task-plan-access.js';
import { wordCount } from './word-count.js';

/** The most a merged acceptance receipt may run to. */
export const RECEIPT_WORDS = 100;
/** How many waiting events one pass hands to the Lead; a conversation takes them one at a time anyway. */
const HANDOVER_BATCH = 5;
const short = (value: string) => value.slice(0, 24);

/** The Lead's turn that accepts work for one owner message. */
export interface ReceiptTurn { inboxEventId: string; triggerId: string; evalId: string; turn: number }

/** One owner-facing list of the work a turn accepted: a line per item, each with the id to refer to it by. */
function compose(lines: string[], workItemIds: string[]): string {
  const items = lines.map((line, index) => `${lines.length > 1 ? `${index + 1}. ` : ''}${line}（编号 ${workItemIds[index]}）`);
  return lines.length > 1 ? `已安排 ${lines.length} 项交办：\n${items.join('\n')}` : `已安排交办：${items[0]}`;
}

/** The acceptance receipts of the Lead's turns. A turn's receipt lists the work items it accepted, and only
 * those: an item accepted before is not listed again. */
export class ReceiptBook {
  constructor(private readonly deps: { db: PaDb; repos: Repos; limitWords?: number }) {}

  private key(turn: number, inboxEventId: string): string { return `reply:${inboxEventId}:${turn}`; }

  /** The receipt of one turn, if that turn accepted anything. */
  ofTurn(inboxEventId: string, turn: number): Promise<AcceptanceReceiptRow | null> {
    return this.deps.repos.routingReceipts.byOutboxKey(this.key(turn, inboxEventId));
  }

  /** What the turn's receipt becomes when this work item joins it with this line. */
  async preview(turn: ReceiptTurn, workItemId: string, line: string): Promise<{ text: string; words: number; limit: number; withinLimit: boolean }> {
    const lines: string[] = [], workItemIds: string[] = [];
    const receipt = await this.ofTurn(turn.inboxEventId, turn.turn);
    for (const member of receipt ? await this.deps.repos.routingReceipts.members(receipt.id) : []) {
      lines.push(member.line ?? ''); workItemIds.push(member.work_item_id);
    }
    lines.push(line); workItemIds.push(workItemId);
    const text = compose(lines, workItemIds), words = wordCount(text), limit = this.deps.limitWords ?? RECEIPT_WORDS;
    return { text, words, limit, withinLimit: words <= limit };
  }

  /** Adds a work item the turn just accepted. With a line it is one item of the merged receipt; a turn that
   * accepted anything without a line has no receipt text, and the Lead's own output is the reply. */
  record(turn: ReceiptTurn, member: { workItemId: string; decisionItemId: string; line?: string | null }): Promise<AcceptanceReceiptRow> {
    return this.deps.db.withTransaction(tx => this.recordOn(turn, member, tx));
  }

  /** `record` in a transaction the caller owns: the acceptance and its line of the receipt are one write there,
   *  on a ledger whose transactions do not nest into one. */
  async recordOn(turn: ReceiptTurn, member: { workItemId: string; decisionItemId: string; line?: string | null }, tx: PaQueryer): Promise<AcceptanceReceiptRow> {
    const { routingReceipts, triggerEvents } = this.deps.repos;
    const outboxKey = this.key(turn.turn, turn.inboxEventId);
    let receipt = await routingReceipts.byOutboxKey(outboxKey, tx);
    if (!receipt) {
      const trigger = (await triggerEvents.get(turn.triggerId, tx))!;
      receipt = await routingReceipts.open({
        id: `receipt-${short(taskPlanFingerprint([turn.inboxEventId, turn.turn]))}`, inbox_event_id: turn.inboxEventId, trigger_id: trigger.id, eval_id: turn.evalId,
        turn: turn.turn, lead_session_id: trigger.session_id, channel: trigger.source, delivery_identity: trigger.source_identity,
        binding_generation: trigger.binding_generation, outbox_key: outboxKey,
      }, tx);
    }
    await routingReceipts.join(receipt.id, { work_item_id: member.workItemId, decision_item_id: member.decisionItemId, line: member.line ?? null }, tx);
    const members = await routingReceipts.members(receipt.id, tx);
    const text = members.every(item => item.line != null) ? compose(members.map(item => item.line!), members.map(item => item.work_item_id)) : null;
    if (text !== receipt.text) await routingReceipts.setText(receipt.id, text, tx);
    return { ...receipt, text };
  }
}

/** Why an event the Lead could not decide in time is waiting for the owner. */
function unavailableText(trigger: TriggerEventRow, accepted: number): string {
  const rest = accepted ? `已接纳的 ${accepted} 项交办照常进行，其余事项` : '没有建立任何交办，余下事项';
  return `有一条消息连续三次评估到期，仍没有形成决定；${rest}待你处理：「${trigger.text ?? ''}」\n仍需要办理请重新发送，并说明要办哪几件事。`;
}

/** The isolated message entry: where verified owner messages are handed to the Lead one evaluation at a
 * time, and what the Lead's turn decided goes back to the owner as one reply.
 * What may be accepted is WorkRouter's; this only moves events between the inbox, the Lead and the owner. */
export class RoutingEntry {
  readonly receipts: ReceiptBook;
  /** Where a reply to one of our messages belongs (#350): read from the records, and decided on them. */
  readonly attach: WorkAttach;
  /** A run hands a message it holds back to the entry (#350): on record here, and the entry's again. */
  readonly handback: WorkHandback;

  constructor(private readonly deps: {
    db: PaDb;
    repos: Repos;
    router: WorkRouter;
    leadSessionId: () => string;
    policyVersion: () => string;
    /** Hands an inbox row to the Lead session. The only host boundary. `note` is said after the owner's words:
     * what a run said in handing the message back (#350). */
    submit(row: InboxRow, note?: string): Promise<void>;
    /** Tells the owner, where the event came from, something the event left for them. */
    notify(key: string, text: string, trigger: TriggerEventRow): Promise<void>;
    now?: () => Date;
  }) {
    this.receipts = new ReceiptBook({ db: deps.db, repos: deps.repos });
    this.attach = new WorkAttach({ db: deps.db, repos: deps.repos });
    this.handback = new WorkHandback({ db: deps.db, repos: deps.repos });
  }

  private now(): Date { return this.deps.now?.() ?? new Date(); }

  /** The ledger, its repositories and the router the entry works through: what the tools that accept on
   * the Lead's behalf read and call. */
  get db(): PaDb { return this.deps.db; }
  get repos(): Repos { return this.deps.repos; }
  get router(): WorkRouter { return this.deps.router; }

  /** No Lead turn survives a start: an evaluation still in progress is over, and holds nothing up. */
  static async recover(repos: Repos): Promise<void> {
    await repos.routingEvals.closeActive('interrupted');
  }

  /** A verified owner message reached the entry. It is registered once and handed to the Lead now, unless an
   * evaluation of the same conversation is in progress: then it waits, and the row stays with the entry. */
  async receive(input: { row: InboxRow; source: TriggerSource; text: string; replyTarget: unknown; originMessageId?: string }): Promise<{ waiting: boolean; trigger: TriggerEventRow }> {
    const { trigger } = await this.deps.router.receive({
      source: input.source, sessionId: this.deps.leadSessionId(), text: input.text, replyTarget: input.replyTarget, originMessageId: input.originMessageId,
    });
    const opening = await this.deps.router.openEvaluation({ triggerId: trigger.id, leadSessionId: trigger.session_id, policyVersion: this.deps.policyVersion() });
    if (!opening.opened) return { waiting: true, trigger };
    await this.handOver(input.row, trigger);
    return { waiting: false, trigger };
  }

  /** The Lead's turn took this message: the evaluation's time starts. */
  async delivered(inboxEventId: string): Promise<void> {
    const trigger = await this.deps.repos.triggerEvents.byOrigin('feishu', inboxEventId);
    const evaluation = trigger && await this.deps.repos.routingEvals.activeForTrigger(trigger.id);
    if (evaluation) await this.deps.router.markDelivered(evaluation.id, this.now());
  }

  /** The Lead's turn that consumed these inbox rows ended. Their evaluations end with it. The owner's reply
   * is settled per row — `settle` does that, once the reply texts are known — and only then do the next
   * waiting events of the conversation go to the Lead: a row is free to be handed over again once the turn
   * that had it has settled. A reply is the turn's acceptance receipt where it accepted work, the turn's own
   * reply otherwise.
   *
   * A turn that outlasted its evaluation is late: the evaluation's time ran out while the turn ran on. What it
   * accepted in time stands and is the owner's reply for that turn — its receipt, or the turn's own output
   * where the compatibility tool left the receipt to the Lead. A late turn that accepted nothing has nothing
   * to send: its other output is not the owner's answer, and the event is about to be read again; its reply is
   * null. A turn that failed is still reported, late or not.
   *
   * `answer` is what the turn said to one message, where the turn said different things to different ones;
   * `reply` stands where it says nothing. */
  async turnEnd(turn: number, inboxEventIds: readonly string[], reply: string, options: { failed?: boolean; settle?: (replies: Record<string, string | null>) => Promise<void>; answer?: (inboxEventId: string) => string } = {}): Promise<Record<string, string | null>> {
    const replies: Record<string, string | null> = {};
    const routeKeys = new Set(await this.deps.repos.triggerEvents.routeKeys(this.deps.leadSessionId()));
    for (const inboxEventId of inboxEventIds) {
      const trigger = await this.deps.repos.triggerEvents.byOrigin('feishu', inboxEventId);
      if (!trigger) continue;
      routeKeys.add(trigger.route_key);
      const evaluation = await this.deps.repos.routingEvals.activeForTrigger(trigger.id);
      if (evaluation) await this.deps.router.closeEvaluation(evaluation.id, options.failed ? 'failed' : 'answered');
      const receipt = await this.receipts.ofTurn(inboxEventId, turn);
      replies[inboxEventId] = !evaluation && !receipt && !options.failed ? null : receipt?.text ?? options.answer?.(inboxEventId) ?? reply;
    }
    await options.settle?.(replies);
    await this.arrangeNext(routeKeys);
    return replies;
  }

  /** A run handed a message back (#350). The message is the Lead's again, as it was on arrival: evaluated once
   * more where it arrived, and handed over with what the executor said. Where another evaluation of that
   * conversation is in progress it waits for that turn's end, as a message held back on arrival does. */
  async returned(trigger: TriggerEventRow): Promise<void> {
    const row = await this.deps.repos.inbox.get(trigger.origin_event_id);
    if (!row) return;
    const opening = await this.deps.router.openEvaluation({ triggerId: trigger.id, leadSessionId: trigger.session_id, policyVersion: this.deps.policyVersion() });
    if (opening.opened) await this.takeUpAgain(trigger, row);
  }

  /** The message a run handed back goes back to the Lead: on record that the entry took it up again, and handed
   * over with what the run said. Called once the evaluation of it is open. */
  private async takeUpAgain(trigger: TriggerEventRow, row: InboxRow): Promise<void> {
    const { triggerDispositions, workItems } = this.deps.repos;
    const latest = (await this.handback.ofTrigger(trigger.id)).at(-1);
    if (!latest?.decision_item_id || !latest.work_item_id) return;
    // On record once per handback it follows.
    const id = `disposition-${short(taskPlanFingerprint([latest.id, 'reevaluated']))}`;
    if (!(await triggerDispositions.ofTrigger(trigger.id)).some(disposition => disposition.id === id)) {
      await triggerDispositions.record({ id, trigger_id: trigger.id, decision_item_id: latest.decision_item_id, kind: 'reevaluated',
        decision_id: latest.id, work_item_id: latest.work_item_id }, this.deps.db);
    }
    const work = await workItems.get(latest.work_item_id);
    await this.handOver(row, trigger, work ? handbackNote({ title: work.title, workItemId: work.id, reason: latest.route_note ?? '' }) : undefined);
  }

  /** Ends the evaluations whose time ran out, and tells the owner when one is left waiting for them. An
   * event put back by an expiry is not handed to the Lead again until the turn that has it has ended. */
  async sweep(): Promise<void> {
    for (const evaluation of await this.deps.router.overdue(this.now())) {
      const outcome = await this.deps.router.expireEvaluation(evaluation.id);
      if (outcome?.outcome !== 'unavailable') continue;
      const trigger = (await this.deps.repos.triggerEvents.get(evaluation.trigger_id))!;
      const accepted = await this.deps.repos.routingDecisions.acceptedCount(evaluation.trigger_id);
      await this.deps.notify(`routing-unavailable:${trigger.id}`, unavailableText(trigger, accepted), trigger);
    }
  }

  /** Hands waiting events to the Lead, oldest first, while no evaluation of their conversation is in
   * progress. A row still queued for the dispatcher is the dispatcher's; one the host did not take is over. */
  private async arrangeNext(routeKeys: Iterable<string>): Promise<void> {
    for (const routeKey of routeKeys) {
      for (const triggerId of (await this.deps.router.due(routeKey)).slice(0, HANDOVER_BATCH)) {
        const trigger = await this.deps.repos.triggerEvents.get(triggerId);
        const row = trigger && await this.deps.repos.inbox.get(trigger.origin_event_id);
        // Held back on arrival, or settled after the turn that had it. A row still queued, in flight, or
        // refused is not this pass's.
        if (!trigger || !row || !['processing', 'delivered'].includes(row.status)) continue;
        const opening = await this.deps.router.openEvaluation({ triggerId, leadSessionId: trigger.session_id, policyVersion: this.deps.policyVersion() });
        if (!opening.opened) return;
        // One a run handed back is not handed over as if new: the entry says what it knows about it.
        if ((await this.handback.ofTrigger(trigger.id)).length) await this.takeUpAgain(trigger, row);
        else await this.handOver(row, trigger);
      }
    }
  }

  /** Hands one row to the Lead. An evaluation whose event the host did not take is over: it holds nothing
   * up, and the event is not handed over again by itself. The row ends as the dispatcher would end it. */
  private async handOver(row: InboxRow, trigger: TriggerEventRow, note?: string): Promise<void> {
    try { await this.deps.submit(row, note); }
    catch (error) {
      const evaluation = await this.deps.repos.routingEvals.activeForTrigger(trigger.id);
      if (evaluation) await this.deps.router.closeEvaluation(evaluation.id, 'failed');
      const current = await this.deps.repos.inbox.get(row.event_id);
      if (current && current.status !== 'admitted') await this.deps.repos.inbox.mark(row.event_id, { status: 'rejected', error: (error as Error).message });
      throw error;
    }
  }
}

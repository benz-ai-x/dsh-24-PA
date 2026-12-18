import type { WorkItemRow } from './repo/work.js';
import type { WorkEnd } from './work-item-lifecycle.js';
import type { DshSession } from './host.js';
import { requestHistory } from './host-turn.js';
import type { PaDb, PaQueryer } from './db.js';
import type { Repos } from './repo/index.js';
import type { InboxRow } from './repo/inbox.js';
import { composeReceipt, type AcceptanceReceiptRow } from './repo/routing-receipt.js';
import type { TriggerEventRow, TriggerSource } from './repo/trigger-event.js';
import { WEIXIN_INCOMPLETE_TURN } from './weixin-session.js';
import type { WorkRouter } from './work-router.js';
import { WorkAttach } from './work-attach.js';
import { WorkHandback } from './work-handback.js';
import { handbackNote, unavailableText } from './prompts.js';
import { jsonFingerprint } from './util.js';
import { wordCount } from './word-count.js';

/** The most a merged acceptance receipt may run to. */
export const RECEIPT_WORDS = 100;
const short = (value: string) => value.slice(0, 24);

/** The Lead's turn that accepts work for one owner message. */
export interface ReceiptTurn { inboxEventId: string; triggerId: string; evalId: string; turn: number }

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
    const text = composeReceipt(lines, workItemIds), words = wordCount(text), limit = this.deps.limitWords ?? RECEIPT_WORDS;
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
        id: `receipt-${short(jsonFingerprint([turn.inboxEventId, turn.turn]))}`, inbox_event_id: turn.inboxEventId, trigger_id: trigger.id, eval_id: turn.evalId,
        turn: turn.turn, lead_session_id: trigger.session_id, channel: trigger.source, delivery_identity: trigger.source_identity,
        binding_generation: trigger.binding_generation, outbox_key: outboxKey,
      }, tx);
    }
    await routingReceipts.join(receipt.id, { work_item_id: member.workItemId, decision_item_id: member.decisionItemId, line: member.line ?? null }, tx);
    const members = await routingReceipts.members(receipt.id, tx);
    const text = members.every(item => item.line != null) ? composeReceipt(members.map(item => item.line!), members.map(item => item.work_item_id)) : null;
    if (text !== receipt.text) await routingReceipts.setText(receipt.id, text, tx);
    return { ...receipt, text };
  }
}

export function receiptMatches(receipt: AcceptanceReceiptRow, trigger: TriggerEventRow) {
  return receipt.channel === trigger.source && receipt.trigger_id === trigger.id
    && receipt.inbox_event_id === trigger.origin_event_id && receipt.lead_session_id === trigger.session_id
    && receipt.binding_generation === trigger.binding_generation && receipt.delivery_identity === trigger.source_identity
    && receipt.outbox_key === `reply:${trigger.origin_event_id}:${receipt.turn}`;
}

export function leadRequestId(eventId: string, evaluation: { seq: number; id: string }, source: TriggerSource['kind'] = 'feishu'): string {
  return evaluation.seq === 1 ? `${source}:${eventId}` : `${source}-eval:${evaluation.id}`;
}

/** Both live and recovered turns must settle the same original request.
 * A policy change may have replaced its active evaluation in the meantime. */
export async function weixinRequest(repos: Repos, row: InboxRow, trigger: TriggerEventRow) {
  const requestId = row.request_id, sessionId = row.target_session;
  if (!requestId || sessionId !== trigger.session_id || row.status !== 'admitted') return null;
  const evaluations = await repos.routingEvals.forTrigger(trigger.id);
  const start = evaluations.findIndex(e => leadRequestId(row.event_id, e, 'weixin') === requestId);
  const last = evaluations.at(-1);
  if (start < 0 || !last || last.reason === 'receipt_conflict') return null;
  // A policy change replaces the evaluation inside the same Lead request. Its
  // receipt stays on the evaluation that accepted the first member of the turn.
  let receipt = null;
  for (let i = start; i < evaluations.length; i++) {
    const evaluation = evaluations[i]!;
    if (evaluation.seq !== i + 1 || evaluation.lead_session_id !== sessionId || evaluation.route_key !== trigger.route_key ||
        (evaluation !== last && (evaluation.status !== 'closed' || evaluation.reason !== 'policy_changed'))) return null;
    const found = await repos.routingReceipts.forEvaluation(evaluation.id);
    if (found) {
      if (receipt || !receiptMatches(found, trigger)) return null;
      receipt = found;
    }
  }
  return {
    last, receipt,
    async holdIfTurnConflicts(session?: DshSession, liveTurn?: number) {
      if (!receipt) return false;
      const evidence = session && requestHistory(session, requestId);
      const ambiguous = evidence && (evidence.turns.size > 1 || evidence.ids.size > 1 || evidence.missingId);
      const mismatched = (liveTurn !== undefined && liveTurn !== receipt.turn)
        || (evidence?.turns.size && !evidence.turns.has(receipt.turn));
      if (!ambiguous && !mismatched) {
        // Without a matching consumption record the owner can still inspect
        // this input. A later flush may supply the missing evidence.
        if (evidence && (!evidence.ids.size || !evidence.turns.size)) throw new Error('微信回执缺少原输入的消费记录。');
        return false;
      }
      await repos.routingEvals.holdConflictingReceipt(last.id);
      await repos.inbox.mark(row.event_id, { status: 'admitted', error: evidence && (evidence.missingId || evidence.ids.size > 1)
        ? '同一微信请求的接纳身份缺失或不唯一，请在电脑端核对。' : '原微信输入和回执的回合不符，请在电脑端核对。' },
        { sessionId, requestId });
      return true;
    },
  };
}

interface IncomingMessage {
  row: InboxRow;
  source: TriggerSource;
  text: string;
  replyTarget: unknown;
  originMessageId?: string;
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
    weixinSessionId?: () => string | undefined;
    policyVersion: () => string;
    /** Hands an inbox row to the Lead session. The only host boundary. `note` is said after the owner's words:
     * what a run said in handing the message back (#350). */
    submit(row: InboxRow, requestId: string, note?: string): Promise<void>;
    /** Tells the owner, where the event came from, something the event left for them. */
    notify(key: string, text: string, trigger: TriggerEventRow): Promise<void>;
    now?: () => Date;
  }) {
    this.receipts = new ReceiptBook({ db: deps.db, repos: deps.repos });
    this.attach = new WorkAttach({ db: deps.db, repos: deps.repos });
    this.handback = new WorkHandback({ db: deps.db, repos: deps.repos });
  }

  private now(): Date { return this.deps.now?.() ?? new Date(); }

  private session(source: TriggerSource['kind']): string | undefined {
    return source === 'weixin' ? this.deps.weixinSessionId?.() : this.deps.leadSessionId();
  }

  /** The ledger, its repositories and the router the entry works through: what the tools that accept on
   * the Lead's behalf read and call. */
  get db(): PaDb { return this.deps.db; }
  get repos(): Repos { return this.deps.repos; }
  get router(): WorkRouter { return this.deps.router; }

  /** The isolated entry was disabled. No further evaluation can take place here. */
  static async recover(repos: Repos): Promise<void> {
    await repos.routingEvals.closeActive('interrupted');
  }

  /** Restore only the same owner's pending Lead evaluations. The ordinary inbox recovery handles
   * direct messages and compatible delegations without a saved receipt text. */
  async restart(input: {
    allowed(trigger: TriggerEventRow, row: InboxRow): boolean | Promise<boolean>;
    requestState(id: string, sessionId: string): Promise<'queued' | 'taken' | 'canceled' | 'unknown' | undefined>;
    restore(row: InboxRow): void;
    defer(submit: () => Promise<void>, sessionId: string): void;
  }): Promise<Set<string>> {
    const { repos, router } = this.deps;
    const handled = new Set<string>();
    for (const last of await repos.routingEvals.interrupted()) {
      const trigger = (await repos.triggerEvents.get(last.trigger_id))!;
      const row = await repos.inbox.get(trigger.origin_event_id);
      const receipt = await repos.routingReceipts.forEvaluation(last.id);
      if (receipt && !receiptMatches(receipt, trigger)) {
        if (last.status === 'active') await router.closeEvaluation(last.id, 'interrupted');
        continue;
      }
      // Never settle a WeChat receipt directly on restart. The original
      // request, including its persisted turn, is reconciled under its gate.
      if (trigger.source === 'weixin' && row?.status === 'admitted' && receipt) {
        if (last.status === 'active') await router.closeEvaluation(last.id, 'interrupted');
        handled.add(row.event_id);
        continue;
      }
      if (!row || row.source !== trigger.source || trigger.session_id !== this.session(trigger.source)
        || last.lead_session_id !== trigger.session_id || !await input.allowed(trigger, row)) {
        if (last.status === 'active') await router.closeEvaluation(last.id, 'interrupted');
        // A disabled WeChat account must keep its unresolved inputs for the owner's review.
        if (row?.source === 'feishu' && trigger.source === 'feishu' && ['processing', 'admitted', 'delivered'].includes(row.status) && last.reason !== 'evaluations_expired') await repos.inbox.mark(row.event_id, { status: 'rejected', error: '原入口或来源身份已变更，不重排。' });
        continue;
      }
      // The receipt survived even if the process stopped between closing the evaluation and enqueueing it.
      // Use the same key as normal settlement, including on the third expiry or after full acceptance.
      if (row.status === 'admitted' && receipt?.text) await this.deps.notify(receipt.outbox_key, receipt.text, trigger);
      if (last.reason === 'evaluations_expired' && row.status === 'admitted') await this.waitForOwner(trigger);
      if (last.status === 'active') {
        if (!last.delivered_at && !receipt && !(await repos.routingItems.forTrigger(trigger.id)).some(item => item.eval_id === last.id)) {
          const requestId = leadRequestId(row.event_id, last, trigger.source);
          const state = await input.requestState(requestId, trigger.session_id);
          // InboxLifecycle saves admission before invoking the host. Only an evaluation
          // interrupted before that boundary can be submitted without a host record.
          if (state === 'unknown' && row.status === 'admitted') {
            await router.closeEvaluation(last.id, 'interrupted');
            await repos.inbox.mark(row.event_id, { status: 'admitted', error: row.error || '宿主接纳待核对，请在电脑端核对原输入。' });
            handled.add(row.event_id);
            continue;
          }
          if (state === 'canceled') {
            await router.closeEvaluation(last.id, 'interrupted');
            await repos.inbox.mark(row.event_id, { status: 'rejected', error: '原输入已取消。' });
            continue;
          }
          if (state !== 'taken') {
            // A crash before admission must not also give this row back to the ordinary dispatcher.
            const targetSession = trigger.session_id;
            await repos.inbox.mark(row.event_id, { status: 'admitted', requestId, targetSession });
            if (state === 'queued') input.restore({ ...row, status: 'admitted', request_id: requestId, target_session: targetSession });
            else input.defer(() => this.submitAgain(trigger, row), targetSession);
            handled.add(row.event_id);
            continue;
          }
        }
        // A consumed WeChat input without a receipt may have produced a normal answer
        // or a direct plan delegation. Reconcile the original turn instead of prompting again.
        if (trigger.source === 'weixin' && !receipt) {
          await router.closeEvaluation(last.id, 'interrupted');
          handled.add(row.event_id);
          continue;
        }
        const outcome = await router.expireEvaluation(last.id);
        if (outcome?.outcome === 'decided' && !receipt?.text) continue;
        if (outcome?.outcome === 'unavailable') await this.waitForOwner(trigger);
      }
      // A historical expiry is still the original WeChat input, even across an upgrade.
      if (trigger.source === 'weixin' && !receipt?.text) continue;
      if (['decided', 'answered'].includes(last.reason ?? '') && !receipt?.text) continue;
      if (row.status === 'admitted') await repos.inbox.mark(row.event_id, { status: 'delivered' });
    }
    const keys = await repos.triggerEvents.routeKeys(this.deps.leadSessionId());
    const weixin = this.session('weixin');
    if (weixin) keys.push(...await repos.triggerEvents.routeKeys(weixin));
    await this.arrangeNext(keys, input);
    return handled;
  }

  /** Settle a second envelope without evaluating or attaching it. Restart may still need to
   * process the original inbox row after registration, so a repeated trigger alone is insufficient. */
  async registerMessage({ row, ...message }: IncomingMessage) {
    const sessionId = this.session(message.source.kind);
    if (!sessionId || row.source !== message.source.kind || row.event_id !== message.source.originEventId)
      throw new Error('原入口或消息身份已变化，不能登记交办。');
    const { trigger } = await this.deps.router.receive({ ...message, sessionId, occurredAt: row.created_at });
    const duplicate = trigger.origin_event_id !== row.event_id;
    if (duplicate) await this.repos.inbox.mark(row.event_id, { status: 'duplicate' });
    return { trigger, duplicate };
  }

  /** A verified owner message reached the entry. It is registered once and handed to the Lead now, unless an
   * evaluation of the same conversation is in progress: then it waits, and the row stays with the entry. */
  async receive(input: IncomingMessage): Promise<{ waiting: boolean; trigger: TriggerEventRow }> {
    const { trigger, duplicate } = await this.registerMessage(input);
    if (duplicate) return { waiting: false, trigger };
    const opening = await this.deps.router.openEvaluation({ triggerId: trigger.id, leadSessionId: trigger.session_id, policyVersion: this.deps.policyVersion() });
    if (!opening.opened) return { waiting: true, trigger };
    await this.handOver(input.row, trigger);
    return { waiting: false, trigger };
  }

  /** The Lead's turn took this message: the evaluation's time starts. */
  async delivered(inboxEventId: string): Promise<void> {
    const trigger = await this.deps.repos.triggerEvents.forInbox(inboxEventId);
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
   * null. An interrupted turn spends one attempt unless expiry already counted it.
   *
   * `answer` is what the turn said to one message, where the turn said different things to different ones;
   * `reply` stands where it says nothing. */
  async turnEnd(turn: number, inboxEventIds: readonly string[], reply: string, options: { session?: DshSession; failed?: boolean | ((id: string) => boolean); settle?: (replies: Record<string, string | null>) => Promise<void>; answer?: (inboxEventId: string) => string } = {}): Promise<Record<string, string | null>> {
    const replies: Record<string, string | null> = {};
    const routeKeys = new Set<string>();
    for (const inboxEventId of inboxEventIds) {
      const trigger = await this.deps.repos.triggerEvents.forInbox(inboxEventId);
      if (!trigger) continue;
      routeKeys.add(trigger.route_key);
      const evaluation = await this.deps.repos.routingEvals.activeForTrigger(trigger.id);
      const failed = typeof options.failed === 'function' ? options.failed(inboxEventId) : options.failed;
      if (trigger.source === 'weixin') {
        // An input consumed by the host stays consumed on timeout or failure.
        if (evaluation) await this.deps.router.closeEvaluation(evaluation.id, failed ? 'interrupted' : 'answered');
        const row = await this.repos.inbox.get(inboxEventId);
        const request = row && await weixinRequest(this.repos, row, trigger);
        if (!request || await request.holdIfTurnConflicts(options.session, turn)) {
          replies[inboxEventId] = null;
          continue;
        }
        const { receipt } = request;
        if (failed && !receipt?.text) {
          if (row?.status === 'admitted' && row.request_id && row.target_session === trigger.session_id) {
            await this.repos.inbox.mark(inboxEventId, { status: 'admitted', error: WEIXIN_INCOMPLETE_TURN },
              { sessionId: trigger.session_id, requestId: row.request_id });
          }
          replies[inboxEventId] = null;
        } else replies[inboxEventId] = receipt?.text ?? options.answer?.(inboxEventId) ?? reply;
        continue;
      }
      if (evaluation && failed) {
        const outcome = await this.deps.router.expireEvaluation(evaluation.id);
        if (outcome?.outcome === 'unavailable') await this.waitForOwner(trigger);
      } else if (evaluation) await this.deps.router.closeEvaluation(evaluation.id, 'answered');
      const receipt = await this.receipts.ofTurn(inboxEventId, turn);
      replies[inboxEventId] = !receipt && (!evaluation || failed) ? null : receipt?.text ?? options.answer?.(inboxEventId) ?? reply;
    }
    await options.settle?.(replies);
    await this.arrangeNext(routeKeys);
    return replies;
  }

  private async returnInput(trigger: TriggerEventRow, workItem: WorkItemRow, reason: string, code?: 'ended_unread') {
    const result = await this.deps.db.withTransaction(async () => {
      const decision = await this.handback.record({ trigger, workItem, reason, code, policyVersion: this.deps.policyVersion() });
      if (!decision.repeated) await this.repos.inbox.mark(trigger.origin_event_id, { status: 'delivered', requestId: `handback:${trigger.origin_event_id}` });
      return decision;
    });
    if (!result.repeated) await this.returned(trigger);
    return result;
  }

  /** A finished run returns supplements it never read. A deliberate owner stop keeps them stopped. */
  async releaseUnread(item: WorkItemRow, end: WorkEnd): Promise<void> {
    if (!item.decision_id || !((end === 'timed_out' && item.status === 'stopped') || ['completed', 'failed'].includes(item.status))) return;
    for (const input of await this.repos.workerRuns.unreadSupplements(item.id)) {
      const eventId = input.scope.ownerInput?.messages[0]?.id ?? '';
      const trigger = eventId ? await this.repos.triggerEvents.byOrigin(item.origin === 'weixin' ? 'weixin' : 'feishu', eventId) : null;
      if (trigger) await this.returnInput(trigger, item,
        `「${item.title}」已${end === 'timed_out' ? '超时结束' : item.status === 'completed' ? '办完' : '结束（未完成）'}，这条补充没有被读到，也没有答复过。`, 'ended_unread');
    }
  }

  /** The run may return its own supplement even after business authority is withdrawn. */
  static async handbackHeld(routing: RoutingEntry | null, held: { item: WorkItemRow; run: { id: string } } | null, args: Record<string, unknown>) {
    const refused = (reason: string) => ({ status: 'refused', action: 'handback', reason });
    if (!held) return refused('此会话不是运行中的 Worker，没有可交回的补充。');
    const reason = String(args.reason ?? '').trim();
    if (!reason || reason.length > 2000) return refused('交回须写明理由（reason，1–2000 字）：这条补充为什么不在本项授权之内、办不了。');
    if (!routing) return refused('本宿主未启用隔离消息入口，交回的补充没有重新评估的入口。');
    const heldMessages = (await routing.handback.held(held.run.id)).filter(({ trigger }) =>
      trigger.session_id === held.item.parent_session_id && trigger.session_id === routing.session(trigger.source));
    if (!heldMessages.length) return refused('这个运行没有持有可交回的补充。');
    const named = args.text === undefined ? heldMessages : heldMessages.filter(entry => (entry.trigger.text ?? '').includes(String(args.text)));
    if (!named.length) return refused('交回的 text 须是所持补充原话里的一段。');
    if (named.length > 1) return refused(`这个运行持有 ${named.length} 条补充，请用 text 写明交回的是哪一条（原话里的一段）。`);
    const trigger = named[0]!.trigger;
    const { decision, repeated } = await routing.returnInput(trigger, held.item, reason);
    return { runId: held.run.id, status: 'handed_back',
      handedBack: [{ eventId: trigger.origin_event_id, text: trigger.text ?? '', decisionId: decision.id, repeated }],
      message: '已交回入口重新评估。不要再为这条补充执行动作；照常结束本次运行并答复主人。' };
  }

  /** A run handed a message back (#350). The message is the Lead's again, as it was on arrival: evaluated once
   * more where it arrived, and handed over with what the executor said. Where another evaluation of that
   * conversation is in progress it waits for that turn's end, as a message held back on arrival does. */
  async returned(trigger: TriggerEventRow): Promise<void> {
    const row = await this.deps.repos.inbox.get(trigger.origin_event_id);
    if (!row || row.source !== trigger.source || trigger.session_id !== this.session(trigger.source)) return;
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
    const id = `disposition-${short(jsonFingerprint([latest.id, 'reevaluated']))}`;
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
      await this.waitForOwner(trigger);
    }
  }

  private async waitForOwner(trigger: TriggerEventRow): Promise<void> {
    const accepted = await this.repos.routingDecisions.acceptedCount(trigger.id);
    await this.deps.notify(`routing-unavailable:${trigger.id}`, unavailableText(trigger.text ?? '', accepted), trigger);
  }

  private async submitAgain(trigger: TriggerEventRow, row: InboxRow): Promise<void> {
    if ((await this.handback.ofTrigger(trigger.id)).length) await this.takeUpAgain(trigger, row);
    else await this.handOver(row, trigger);
  }

  /** Hands waiting events to the Lead, oldest first, while no evaluation of their conversation is in
   * progress. A row still queued for the dispatcher is the dispatcher's; one the host did not take is over. */
  async arrangeNext(routeKeys: Iterable<string>, restart?: {
    allowed(trigger: TriggerEventRow, row: InboxRow): boolean | Promise<boolean>;
    defer(submit: () => Promise<void>, sessionId: string): void;
  }): Promise<void> {
    for (const routeKey of routeKeys) {
      for (const triggerId of await this.deps.router.due(routeKey)) {
        const trigger = await this.deps.repos.triggerEvents.get(triggerId);
        const row = trigger && await this.deps.repos.inbox.get(trigger.origin_event_id);
        // Held back on arrival, or settled after the turn that had it. A row still queued, in flight, or
        // refused is not this pass's.
        if (!trigger || !row || row.source !== trigger.source || trigger.session_id !== this.session(trigger.source)
          || !['processing', 'delivered'].includes(row.status)) continue;
        if (restart && (row.status === 'processing' || !await restart.allowed(trigger, row))) continue;
        if (await this.deps.repos.triggerEvents.hasDirectWeixinWork(trigger)) continue;
        const opening = await this.deps.router.openEvaluation({ triggerId, leadSessionId: trigger.session_id, policyVersion: this.deps.policyVersion() });
        if (!opening.opened) break;
        // One a run handed back is not handed over as if new: the entry says what it knows about it.
        if (restart) restart.defer(() => this.submitAgain(trigger, row), trigger.session_id);
        else await this.submitAgain(trigger, row);
        break; // One active evaluation per conversation. Refused rows never consume that place.
      }
    }
  }

  /** Hands one row to the Lead. An evaluation whose event the host did not take is over: it holds nothing
   * up, and the event is not handed over again by itself. The row ends as the dispatcher would end it. */
  private async handOver(row: InboxRow, trigger: TriggerEventRow, note?: string): Promise<void> {
    const active = await this.repos.routingEvals.activeForTrigger(trigger.id);
    if (!active) throw new Error('没有可投递的活动评估。');
    // DSH deduplicates prompts even across restarts. A new evaluation needs its own request id.
    try { await this.deps.submit(row, leadRequestId(row.event_id, active, trigger.source), note); }
    catch (error) {
      const evaluation = await this.deps.repos.routingEvals.activeForTrigger(trigger.id);
      if (evaluation) await this.deps.router.closeEvaluation(evaluation.id, 'failed');
      const current = await this.deps.repos.inbox.get(row.event_id);
      if (current && current.status !== 'admitted') await this.deps.repos.inbox.mark(row.event_id, { status: 'rejected', error: (error as Error).message });
      throw error;
    }
  }
}

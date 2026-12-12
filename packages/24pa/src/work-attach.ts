import type { PaDb, PaQueryer } from './db.js';
import type { Repos } from './repo/index.js';
import { composeReceipt } from './repo/routing-receipt.js';
import type { MessageRouteRow } from './repo/route.js';
import type { RoutingDecisionRow } from './repo/routing-decision.js';
import type { TriggerEventRow } from './repo/trigger-event.js';
import type { WorkItemRow } from './repo/work.js';
import { taskPlanFingerprint } from './task-plan-access.js';
import { whichItemQuestion } from './prompts.js';

const short = (value: string) => value.slice(0, 24);
/** How many questions deep an answer may be read back before the owner's original words are given up on. */
const ANSWER_LINKS = 20;

/** One piece of work a reply may belong to: the item, the item of the original message it rests on, and the
 * owner's words there that it is. */
export interface AttachCandidate { item: WorkItemRow; decisionItemId: string; quote: string }

/** How a reply named the work it belongs to. */
export type AttachReason = 'quoted_result' | 'quoted_receipt' | 'quoted_message' | 'owner_answer';

/** What a reply names, by the message it quotes. */
export type Located =
  /** Nothing the entry routed: the reply is read as a new message. */
  | { kind: 'none' }
  /** A known routed reply whose evidence is incomplete. Never delegate or resume it. */
  | { kind: 'invalid' }
  /** The work the quoted message names: one item, or several the owner has to choose from. */
  | { kind: 'work'; candidates: AttachCandidate[]; reason: AttachReason }
  /** An answer to the entry's question: the supplement it answers, what the owner wrote before while choosing,
   * and what was offered to them. */
  | { kind: 'answer'; supplement: TriggerEventRow; earlier: TriggerEventRow[]; candidates: AttachCandidate[] };

const invalid = { kind: 'invalid' } as const;
const questionText = (candidates: readonly AttachCandidate[], again: boolean) => whichItemQuestion({
  candidates: candidates.map(candidate => ({ title: candidate.item.title, quote: candidate.quote, workItemId: candidate.item.id })), again,
});

/** Which candidate the owner named. Only what leaves no doubt: the item's number on the list, its own words in
 * the original message, its title or its number as a work item — written exactly, or the only one of them the
 * answer contains. An answer that fits more than one names none. */
export function pickItem(candidates: readonly AttachCandidate[], answer: string): AttachCandidate | null {
  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0]!;
  const said = answer.trim();
  const names: Array<(candidate: AttachCandidate) => string> = [candidate => candidate.item.id, candidate => candidate.quote, candidate => candidate.item.title];
  for (const name of names) {
    const hits = candidates.filter(candidate => name(candidate) === said);
    if (hits.length > 1) return null;
    if (hits.length === 1) return hits[0]!;
  }
  const ordinal = /^[1-9]\d*$/.test(said) ? Number(said) : Number(/^第\s*([1-9]\d*)\s*[项个条]$/.exec(said)?.[1] ?? NaN);
  if (!Number.isNaN(ordinal)) return candidates[ordinal - 1] ?? null;
  const mentioned = candidates.filter(candidate => names.some(name => name(candidate).length >= 2 && said.includes(name(candidate))));
  return mentioned.length === 1 ? mentioned[0]! : null;
}

/** Whether two lists name the same things, whatever their order. */
export const sameNames = (left: readonly string[], right: readonly string[]): boolean =>
  JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());

/** A reply that names work already under way or done (#350, spec 2.26 "attach"). What the reply belongs to is
 * read from the records the entry wrote; that it belongs to one item is a decision of its own, made without an
 * evaluation and on that item's own mandate. It creates no work item and no mandate, and never hands anything
 * to an executor: that is the entry's. */
export class WorkAttach {
  constructor(private readonly deps: { db: PaDb; repos: Repos }) {}

  /** The work a reply names, by the id of the message it quotes: one item's result, the acceptance receipt of
   * a turn, the owner's own message, or a question of the entry's that the reply answers. */
  async locate(parentMessageId: string): Promise<Located> {
    const route = await this.deps.repos.messageRoutes.lookup(parentMessageId);
    if (route?.kind === 'clarify') return this.answered(route);
    return this.original(parentMessageId, route);
  }

  private async original(messageId: string, route: MessageRouteRow | null): Promise<Located> {
    const { routingReceipts, triggerEvents, workItems, routingDecisions, workMandates } = this.deps.repos;
    if (route?.kind === 'workitem') {
      const item = route.work_item_id && await workItems.get(route.work_item_id);
      if (!item) return invalid;
      // Preserve the old continuation only when no evidence says this was routed.
      if (!item.decision_id && !item.mandate_id && !item.mandate_state && !await workMandates.forWork(item.id)
        && !(await routingDecisions.aboutWork(item.id)).length) return { kind: 'none' };
      const delivery = await routingReceipts.delivery(messageId);
      const candidate = await this.candidateOf(item.id);
      return candidate && delivery?.dedup_key.startsWith(`workitem:${item.id}:`) && item.delivery === `feishu:${delivery.target}`
        ? { kind: 'work', candidates: [candidate], reason: 'quoted_result' } : invalid;
    }
    if (route?.kind === 'reply') {
      const receipt = await routingReceipts.byMessage('feishu', messageId);
      const delivery = await routingReceipts.delivery(messageId);
      if (!receipt) {
        // A plain Lead answer with no receipt of its own is still a normal conversation.
        if (delivery && await routingReceipts.byOutboxKey(delivery.dedup_key)) return invalid;
        const trigger = route.inbox_event_id && await triggerEvents.byOrigin('feishu', route.inbox_event_id);
        if (trigger) {
          const accepted = await routingReceipts.acceptedWork(trigger.id);
          if (!accepted || (!delivery && accepted.length)) return invalid;
        }
        return { kind: 'none' };
      }
      const members = await routingReceipts.members(receipt.id);
      const accepted = await routingReceipts.acceptedWork(receipt.trigger_id);
      if (!accepted || !members.length) return invalid;
      const expected = accepted.filter(row => row.receipt_id === receipt.id).map(row => row.work_item_id);
      if (!sameNames(expected, members.map(member => member.work_item_id))
        || receipt.inbox_event_id !== route.inbox_event_id || delivery?.dedup_key !== receipt.outbox_key
        || (receipt.text !== null && (receipt.text !== delivery.content.text ||
          receipt.text !== composeReceipt(members.map(row => row.line ?? ''), members.map(row => row.work_item_id))))) return invalid;
      const candidates: AttachCandidate[] = [];
      for (const member of members) {
        const candidate = await this.candidateOf(member.work_item_id);
        if (member.seq !== candidates.length || candidate?.decisionItemId !== member.decision_item_id
          || candidate.item.delivery !== `feishu:${delivery.target}`) return invalid;
        candidates.push(candidate);
      }
      return { kind: 'work', candidates, reason: 'quoted_receipt' };
    }
    if (route) return { kind: 'none' };
    const own = await triggerEvents.byOriginMessage('feishu', messageId);
    if (own) return this.acceptedOf(own.id);
    return await routingReceipts.byMessage('feishu', messageId) ? invalid : { kind: 'none' };
  }

  /** The owner is asked which of several pieces of work the reply belongs to. On record: the reply was offered
   * to each of them. Asking again about the same reply writes nothing new, and is the same question. */
  async offer(trigger: TriggerEventRow, candidates: readonly AttachCandidate[], options: { again?: boolean } = {}): Promise<{ key: string; text: string }> {
    const { triggerDispositions } = this.deps.repos;
    await this.deps.db.withTransaction(async tx => {
      for (const candidate of candidates) {
        if ((await triggerDispositions.kindsFor(trigger.id, candidate.item.id, tx)).includes('offered')) continue;
        await triggerDispositions.record({
          id: `disposition-${short(taskPlanFingerprint([trigger.id, 'offered', candidate.item.id]))}`, trigger_id: trigger.id,
          decision_item_id: candidate.decisionItemId, kind: 'offered', decision_id: null, work_item_id: candidate.item.id,
        }, tx);
      }
    });
    return { key: `clarify:${trigger.origin_event_id}`, text: questionText(candidates, !!options.again) };
  }

  /** Whether a message was handed to some piece of work already: the same message again, or another answer
   * to the same question, has nothing more to hand over. */
  async settled(trigger: TriggerEventRow): Promise<boolean> {
    return (await this.deps.repos.triggerDispositions.ofTrigger(trigger.id)).some(row => row.kind === 'reached');
  }

  /** That a message belongs to one piece of work: an `attach` decision, made without an evaluation and on the
   * item's own mandate. Nothing is created for the work: the same message about the same item is decided once.
   * `answeredBy` are the owner's later messages the decision rests on — their answers to the entry's question;
   * each of them, and the message itself, leads to the decision. */
  async attach(input: { trigger: TriggerEventRow; candidate: AttachCandidate; reason: AttachReason; note: string; policyVersion: string;
    answeredBy?: readonly TriggerEventRow[] }): Promise<RoutingDecisionRow> {
    const { trigger, candidate } = input;
    const decisionId = `decision-${short(taskPlanFingerprint([trigger.id, candidate.decisionItemId, 'attach']))}`;
    return this.deps.db.withTransaction(async tx => {
      const { routingDecisions, triggerDispositions } = this.deps.repos;
      const prior = await routingDecisions.get(decisionId, tx);
      if (prior) return prior;
      const decision = await routingDecisions.record({
        id: decisionId, trigger_id: trigger.id, decision_item_id: candidate.decisionItemId, eval_id: null, policy_version: input.policyVersion,
        kind: 'attach', reason_code: input.reason, work_item_id: candidate.item.id, mandate_id: candidate.item.mandate_id ?? null, route_note: input.note,
      }, tx);
      for (const message of [trigger, ...(input.answeredBy ?? [])]) {
        await triggerDispositions.record({
          id: `disposition-${short(taskPlanFingerprint([decisionId, 'decision', message.id]))}`, trigger_id: message.id,
          decision_item_id: candidate.decisionItemId, kind: 'decision', decision_id: decisionId, work_item_id: candidate.item.id,
        }, tx);
      }
      return decision;
    });
  }

  /** The messages reached the work's executor: on record once per message that was handed over. */
  async reached(input: { decisionId: string; candidate: AttachCandidate; messages: readonly TriggerEventRow[] }): Promise<void> {
    const { triggerDispositions } = this.deps.repos, workItemId = input.candidate.item.id;
    await this.deps.db.withTransaction(async tx => {
      for (const message of input.messages) {
        if ((await triggerDispositions.kindsFor(message.id, workItemId, tx)).includes('reached')) continue;
        await triggerDispositions.record({
          id: `disposition-${short(taskPlanFingerprint([input.decisionId, 'reached', message.id]))}`, trigger_id: message.id,
          decision_item_id: input.candidate.decisionItemId, kind: 'reached', decision_id: input.decisionId, work_item_id: workItemId,
        }, tx);
      }
    });
  }

  /** Every member must be backed by the original acceptance and its own mandate. Never
   * drop a missing member and turn an ambiguous reply into a single-item continuation. */
  private async candidateOf(workItemId: string): Promise<AttachCandidate | null> {
    const { workItems, routingDecisions, workMandates } = this.deps.repos;
    const item = await workItems.get(workItemId);
    if (!item?.decision_id || !item.mandate_id) return null;
    const decision = await routingDecisions.get(item.decision_id);
    const mandate = await workMandates.forWork(item.id);
    const quote = mandate?.snapshot?.ownerEvidence?.ownerIntentRef?.quote;
    if (decision?.kind !== 'accept' || !decision.decision_item_id || decision.work_item_id !== item.id
      || decision.mandate_id !== item.mandate_id || mandate?.id !== item.mandate_id || mandate.decision_id !== decision.id
      || typeof quote !== 'string' || !quote.trim()) return null;
    return { item, decisionItemId: decision.decision_item_id, quote };
  }

  /** The owner's original message has a pinned item order of its own. It can have multiple
   * receipts. A quoted follow-up with no new acceptances retains its earlier attachment. */
  private async acceptedOf(triggerId: string): Promise<Located> {
    const { routingReceipts, triggerDispositions, routingDecisions } = this.deps.repos;
    const accepted = await routingReceipts.acceptedWork(triggerId);
    if (!accepted) return invalid;
    const rows = (await triggerDispositions.ofTrigger(triggerId)).filter(row => row.kind === 'decision');
    const candidates: AttachCandidate[] = [];
    if (accepted.length) {
      for (const decision of accepted) {
        const candidate = decision.work_item_id && await this.candidateOf(decision.work_item_id);
        if (!candidate || candidate.decisionItemId !== decision.decision_item_id || candidate.item.decision_id !== decision.id
          || !rows.some(row => row.decision_id === decision.id && row.work_item_id === candidate.item.id)) return invalid;
        candidates.push(candidate);
      }
    } else {
      for (const row of rows) {
        const decision = row.decision_id && await routingDecisions.get(row.decision_id);
        const candidate = row.work_item_id && await this.candidateOf(row.work_item_id);
        if (!decision || decision.kind !== 'attach' || !candidate || decision.work_item_id !== candidate.item.id
          || decision.decision_item_id !== candidate.decisionItemId || candidates.length) return invalid;
        candidates.push(candidate);
      }
    }
    return candidates.length ? { kind: 'work', candidates, reason: 'quoted_message' } : { kind: 'none' };
  }

  /** Trace the quoted questions to the supplement. Re-open its actual parent, then compare
   * each offered set and the numbered question the owner saw. This also handles a pending
   * question sent before the upgrade, when its order could differ from the receipt. */
  private async answered(question: MessageRouteRow): Promise<Located> {
    const { inbox, messageRoutes, routingReceipts, triggerEvents, triggerDispositions } = this.deps.repos;
    const chain: TriggerEventRow[] = [];
    let route = question;
    for (let links = 0; links < ANSWER_LINKS; links++) {
      const eventId = route.inbox_event_id;
      if (!eventId || chain.some(row => row.origin_event_id === eventId)) return invalid;
      const parent = (await inbox.get(eventId))?.payload?.parentMessageId;
      const trigger = await triggerEvents.byOrigin('feishu', eventId);
      if (typeof parent !== 'string' || !parent || !trigger) return invalid;
      chain.unshift(trigger);
      const previous = await messageRoutes.lookup(parent);
      if (previous?.kind === 'clarify') { route = previous; continue; }

      const original = await this.original(parent, previous);
      if (original.kind !== 'work' || original.candidates.length < 2) return invalid;
      const expected = original.candidates.map(candidate => candidate.item.id);
      for (const message of chain) {
        const offered = (await triggerDispositions.ofTrigger(message.id)).filter(row => row.kind === 'offered');
        if (!sameNames(expected, offered.map(row => row.work_item_id ?? ''))) return invalid;
      }
      const delivery = await routingReceipts.delivery(question.message_id);
      const text = delivery?.content?.text;
      if (delivery?.dedup_key !== `clarify:${question.inbox_event_id}` || typeof text !== 'string'
        || trigger.reply_target !== `feishu:${delivery.target}`) return invalid;
      const position = (candidate: AttachCandidate) => text.indexOf(`（编号 ${candidate.item.id}）`);
      const candidates = original.candidates.sort((a, b) => position(a) - position(b));
      if (text !== questionText(candidates, chain.length > 1)) return invalid;
      return { kind: 'answer', supplement: trigger, earlier: chain.slice(1), candidates };
    }
    return invalid;
  }
}

import type { PaDb, PaQueryer } from './db.js';
import type { Repos } from './repo/index.js';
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
  /** The work the quoted message names: one item, or several the owner has to choose from. */
  | { kind: 'work'; candidates: AttachCandidate[]; reason: AttachReason }
  /** An answer to the entry's question: the supplement it answers, what the owner wrote before while choosing,
   * and what was offered to them. */
  | { kind: 'answer'; supplement: TriggerEventRow; earlier: TriggerEventRow[]; candidates: AttachCandidate[] };

/** The candidates oldest first: the order the acceptance receipt listed them in, so the question's numbers are
 * the receipt's. */
const byAcceptance = (candidates: AttachCandidate[]): AttachCandidate[] =>
  [...candidates].sort((left, right) => left.item.created_at.getTime() - right.item.created_at.getTime() || left.item.id.localeCompare(right.item.id));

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
    const { messageRoutes, routingReceipts, triggerEvents } = this.deps.repos;
    const route = await messageRoutes.lookup(parentMessageId);
    if (route?.work_item_id) {
      const candidate = await this.candidateOf(route.work_item_id);
      // Work another path admitted was never routed: a reply about it keeps that path's rule.
      return candidate ? { kind: 'work', candidates: [candidate], reason: 'quoted_result' } : { kind: 'none' };
    }
    if (route?.kind === 'reply') {
      // The receipt lists the items the turn accepted, in the order it told the owner about them.
      const receipt = await routingReceipts.byMessage('feishu', parentMessageId);
      const members = receipt ? await routingReceipts.members(receipt.id) : [];
      const candidates = byAcceptance((await Promise.all(members.map(member => this.candidateOf(member.work_item_id)))).filter(candidate => candidate !== null));
      if (candidates.length) return { kind: 'work', candidates, reason: 'quoted_receipt' };
    }
    if (route?.kind === 'clarify' && route.inbox_event_id) return this.answered(route.inbox_event_id);
    const own = await triggerEvents.byOriginMessage('feishu', parentMessageId);
    if (own) {
      const candidates = byAcceptance(await this.acceptedOf(own.id));
      if (candidates.length) return { kind: 'work', candidates, reason: 'quoted_message' };
    }
    return { kind: 'none' };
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
    return { key: `clarify:${trigger.origin_event_id}`, text: whichItemQuestion({
      candidates: byAcceptance([...candidates]).map(candidate => ({ title: candidate.item.title, quote: candidate.quote, workItemId: candidate.item.id })),
      again: options.again === true,
    }) };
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

  /** The candidate an item is: what the entry routed, with the owner's words it rests on. Null for work the
   * entry did not route, or whose records are gone. */
  private async candidateOf(workItemId: string): Promise<AttachCandidate | null> {
    const { workItems, routingDecisions, workMandates } = this.deps.repos;
    const item = await workItems.get(workItemId);
    if (!item?.decision_id) return null;
    const decision = await routingDecisions.get(item.decision_id);
    const mandate = await workMandates.forWork(item.id);
    if (!decision?.decision_item_id || !mandate) return null;
    return { item, decisionItemId: decision.decision_item_id, quote: mandate.snapshot.ownerEvidence.ownerIntentRef.quote };
  }

  /** What one message of the owner's was accepted as, oldest first. */
  private async acceptedOf(triggerId: string): Promise<AttachCandidate[]> {
    const { triggerDispositions } = this.deps.repos;
    const candidates: AttachCandidate[] = [];
    for (const row of await triggerDispositions.ofTrigger(triggerId)) {
      if (row.kind !== 'decision' || !row.decision_id || !row.work_item_id) continue;
      const candidate = await this.candidateOf(row.work_item_id);
      if (candidate && !candidates.some(seen => seen.item.id === candidate.item.id)) candidates.push(candidate);
    }
    return candidates;
  }

  /** The reply answers one of the entry's questions. A question is about a message, which may itself have been
   * an answer to an earlier question: read back through them to the first message of the chain, the owner's
   * supplement, and keep what they wrote on the way as what they wrote while choosing. */
  private async answered(eventId: string): Promise<Located> {
    const { inbox, messageRoutes, triggerEvents } = this.deps.repos;
    const earlier: TriggerEventRow[] = [];
    let current = eventId;
    for (let links = 0; links < ANSWER_LINKS; links++) {
      const parent = (await inbox.get(current))?.payload.parentMessageId;
      const route = typeof parent === 'string' ? await messageRoutes.lookup(parent) : null;
      if (route?.kind !== 'clarify' || !route.inbox_event_id) break;
      const answer = await triggerEvents.byOrigin('feishu', current);
      if (answer) earlier.unshift(answer);
      current = route.inbox_event_id;
    }
    const supplement = await triggerEvents.byOrigin('feishu', current);
    if (!supplement) return { kind: 'none' };
    const candidates = byAcceptance((await this.offeredOf(supplement.id)));
    return candidates.length ? { kind: 'answer', supplement, earlier, candidates } : { kind: 'none' };
  }

  /** What a reply was offered to while the owner was asked which piece of work it belongs to. */
  private async offeredOf(triggerId: string): Promise<AttachCandidate[]> {
    const candidates: AttachCandidate[] = [];
    for (const row of await this.deps.repos.triggerDispositions.ofTrigger(triggerId)) {
      if (row.kind !== 'offered' || !row.work_item_id) continue;
      const candidate = await this.candidateOf(row.work_item_id);
      if (candidate && !candidates.some(seen => seen.item.id === candidate.item.id)) candidates.push(candidate);
    }
    return candidates;
  }
}

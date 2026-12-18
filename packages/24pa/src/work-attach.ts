import type { PaDb } from './db.js';
import type { Repos } from './repo/index.js';
import type { ChoiceIntent } from './repo/inbox.js';
import { readLedgerOwner } from './repo/ledger.js';
import type { AcceptanceReceiptRow } from './repo/routing-receipt.js';
import type { WeixinIdentity } from './weixin-protocol.js';
import { WeixinReference, weixinWorkIds } from './weixin-reference.js';
import type { RoutingDecisionRow } from './repo/routing-decision.js';
import type { TriggerEventRow } from './repo/trigger-event.js';
import type { WorkItemRow } from './repo/work.js';
import { jsonFingerprint } from './util.js';
import { whichItemQuestion } from './prompts.js';

const short = (value: string) => value.slice(0, 24);
/** How many questions deep an answer may be read back before the owner's original words are given up on. */
const ANSWER_LINKS = 20;

/** One piece of work a reply may belong to: the item, the item of the original message it rests on, and the
 * owner's words there that it is. */
export interface AttachCandidate { item: WorkItemRow; decisionItemId: string; quote: string }

/** How a reply named the work it belongs to. */
export type AttachReason = 'quoted_result' | 'quoted_receipt' | 'quoted_message' | 'owner_answer' | 'owner_number';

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
  | { kind: 'answer'; supplement: TriggerEventRow; earlier: TriggerEventRow[]; candidates: AttachCandidate[]; snapshotCurrent: boolean; explicit: boolean };

type Question = { kind: 'question'; trigger: TriggerEventRow; parent: string; text: string };

const invalid = { kind: 'invalid' } as const;
const questionText = (candidates: readonly AttachCandidate[], again: boolean, suggestion?: number, requireNumber = false) => whichItemQuestion({
  candidates: candidates.map(candidate => ({ title: candidate.item.title, quote: candidate.quote, workItemId: candidate.item.id })), again,
}) + (suggestion === undefined ? '' : `
可先核对第 ${suggestion} 项。请回复本消息并写出完整交办编号确认。`) + (requireNumber && suggestion === undefined ? `
请回复本消息并写出完整交办编号确认。` : '');

const normalizeAnswer = (answer: string) => answer.trim().replace(/[。.!！]$/u, '').trim();
const selection = (answer: string) => answer.replace(/^(?:我选|选择|选|是)\s*/u, '').replace(/\s*(?:那件|那项|这一项)$/u, '');
const exactNumber = (answer: string) =>
  /^(?:交办|事项)?编号\s*[:：]?\s*(pa24-work-[a-zA-Z0-9_-]+)$/u.exec(answer)?.[1] ?? answer;

export function pickWorkNumber(candidates: readonly AttachCandidate[], answer: string) {
  const target = exactNumber(selection(normalizeAnswer(answer)));
  return candidates.find(({ item }) => item.id === target) ?? null;
}

/** Keep the original spelling of historical answers for receipt verification. */
export function pickItem(candidates: readonly AttachCandidate[], answer: string): AttachCandidate | null {
  const said = normalizeAnswer(answer);
  if (!said || /[?？不别勿或否]/u.test(said)) return null;
  const choice = selection(said), namedId = exactNumber(choice);
  const number = /^([1-9]\d*)$/.exec(choice)?.[1] ?? /^第\s*([1-9]\d*|[一二三四五六七八九十])\s*[项个条]$/u.exec(choice)?.[1];
  const index = number && /^\d+$/.test(number) ? Number(number) - 1 : '一二三四五六七八九十'.indexOf(number ?? '-');
  const matches = candidates.filter(({ item, quote }, position) =>
    position === index || item.id === namedId || [item.id, quote, item.title].some(label => label && (label === said || label === choice)));
  return matches.length === 1 ? matches[0]! : null;
}

/** A Worker may report progress while the chooser is open. Its displayed
 * identity, authorization and execution destination must stay the same. */
export function choiceSnapshot(candidates: readonly AttachCandidate[]) {
  return candidates.map(({ item, decisionItemId, quote }) =>
    [item.id, decisionItemId, quote, item.title, item.mandate_id, item.mandate_state, item.execution_mode, item.child_session_id]);
}

const choiceLifetime = 15 * 60_000;
const offerPrefix = 'offer-v2-';
const offerId = (stamp: string, workId: string) => offerPrefix + short(jsonFingerprint([stamp, workId]));
const offerStamp = (trigger: TriggerEventRow, candidates: readonly AttachCandidate[]) => jsonFingerprint(
  [trigger.id, trigger.source_identity, trigger.session_id, trigger.binding_generation, choiceSnapshot(candidates)]);

/** Whether two lists name the same things, whatever their order. */
export const sameNames = (left: readonly string[], right: readonly string[]): boolean =>
  JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());

/** A reply that names work already under way or done (#350, spec 2.26 "attach"). What the reply belongs to is
 * read from the records the entry wrote; that it belongs to one item is a decision of its own, made without an
 * evaluation and on that item's own mandate. It creates no work item and no mandate, and never hands anything
 * to an executor: that is the entry's. */
export class WorkAttach {
  constructor(private readonly deps: { db: PaDb; repos: Repos }) {}

  /** The work or question a Feishu reply quotes. */
  locate(parentMessageId: string): Promise<Located> {
    return this.resolve(parentMessageId);
  }

  /** A number and a quote must agree. A missing quote does not authorize
   * choosing a recent message. Unrouted legacy work stays on its own path. */
  async locateWeixin(replyTo: string | null, text: string, identity: WeixinIdentity): Promise<Located> {
    const { db, repos } = this.deps;
    const ids = weixinWorkIds(text), id = ids[0];
    if (ids.length > 1 || db.kind !== 'sqlite') return invalid;
    const owner = await readLedgerOwner(db);
    if (!owner) return invalid;
    const wx = new WeixinReference(repos, owner.workspace_id, identity);
    if (replyTo === null) {
      if (!id) return { kind: 'none' };
      const item = await repos.workItems.get(id);
      if (!item) return invalid;
      if (await this.legacy(item)) return { kind: 'none' };
      const candidate = await this.candidateOf(id, wx);
      return candidate ? { kind: 'work', candidates: [candidate], reason: 'owner_number' } : invalid;
    }
    const located = await this.resolve(replyTo, wx);
    if (located.kind === 'none' || located.kind === 'invalid') return invalid;
    if (!id) return located;
    const matches = located.candidates.filter(candidate => candidate.item.id === id);
    if (matches.length !== 1) return invalid;
    if (located.kind === 'answer' || located.candidates.length === 1) return located;
    // Require the whole message to select the number. Extra clauses can
    // reverse an apparent choice, e.g. “交办 [编号] 不选，选第二项”.
    const choice = text.trim().replace(/^(?:我选|选择|选|是)\s*/u, '')
      .replace(/^(?:交办(?:编号)?|事项编号|编号)\s*(?:[:：]\s*)?/u, '');
    const number = /^(pa24-work-[a-zA-Z0-9_-]+)(?:\s*(?:[,，:：]\s*)?(?:请)?(?:继续(?:办理)?|接着办|查[看询]?(?:进度|状态)))?[。.!！]?$/u.exec(choice)?.[1];
    if (number !== id) return located;
    return { kind: 'work', candidates: matches, reason: 'owner_number' };
  }

  private async legacy(item: WorkItemRow) {
    const { workMandates, routingDecisions } = this.deps.repos;
    return !item.decision_id && !item.mandate_id && !item.mandate_state && !await workMandates.forWork(item.id)
      && !(await routingDecisions.aboutWork(item.id)).length;
  }

  private async original(messageId: string, wx?: WeixinReference): Promise<Located | Question> {
    if (wx) {
      const message = await wx.message(messageId);
      if (!message) return invalid;
      if (message.kind === 'question') return message;
      if (message.kind === 'own') return this.acceptedOf(message.trigger.id, wx);
      if (message.kind === 'receipt') return this.receipt(message.receipt, message.text, 'weixin', wx);
      const candidate = await this.candidateOf(message.workItemId, wx);
      return candidate ? { kind: 'work', candidates: [candidate], reason: 'quoted_result' } : invalid;
    }

    const { routingReceipts, triggerEvents, workItems, inbox, messageRoutes } = this.deps.repos;
    const route = await messageRoutes.lookup(messageId);
    if (route?.kind === 'clarify') {
      const eventId = route.inbox_event_id;
      if (!eventId) return invalid;
      const parent = (await inbox.get(eventId))?.payload?.parentMessageId;
      const trigger = await triggerEvents.byOrigin('feishu', eventId);
      const delivery = await routingReceipts.delivery(messageId);
      const text = delivery?.content?.text;
      if (typeof parent !== 'string' || !parent || !trigger || typeof text !== 'string'
        || delivery?.dedup_key !== `clarify:${eventId}` || trigger.reply_target !== `feishu:${delivery.target}`) return invalid;
      return { kind: 'question', trigger, parent, text };
    }
    if (route?.kind === 'workitem') {
      const item = route.work_item_id && await workItems.get(route.work_item_id);
      if (!item) return invalid;
      // Preserve the old continuation only when no evidence says this was routed.
      if (await this.legacy(item)) return { kind: 'none' };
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
      if (receipt.inbox_event_id !== route.inbox_event_id || delivery?.dedup_key !== receipt.outbox_key) return invalid;
      return this.receipt(receipt, delivery.content.text, `feishu:${delivery.target}`);
    }
    if (route) return { kind: 'none' };
    const own = await triggerEvents.byOriginMessage('feishu', messageId);
    if (own) return this.acceptedOf(own.id);
    return await routingReceipts.byMessage('feishu', messageId) ? invalid : { kind: 'none' };
  }

  private async receipt(receipt: AcceptanceReceiptRow, text: string | undefined, target: string, wx?: WeixinReference): Promise<Located> {
    const members = await this.deps.repos.routingReceipts.verifiedMembers(receipt, text);
    if (!members) return invalid;
    const candidates: AttachCandidate[] = [];
    for (const member of members) {
      const candidate = await this.candidateOf(member.work_item_id, wx);
      if (candidate?.decisionItemId !== member.decision_item_id || candidate.item.delivery !== target) return invalid;
      candidates.push(candidate);
    }
    return { kind: 'work', candidates, reason: 'quoted_receipt' };
  }

  /** Reuse the original answer's suggestion. A crash after claiming the
   * model leaves only the verified list for the owner to choose from. */
  async suggest(trigger: TriggerEventRow, candidates: readonly AttachCandidate[], interpret: () => Promise<number | undefined>) {
    const { inbox, triggerDispositions } = this.deps.repos, eventId = trigger.origin_event_id;
    const stamp = offerStamp(trigger, candidates);
    const prior = (await inbox.get(eventId))?.payload?.choiceIntent as ChoiceIntent | undefined;
    if (prior) {
      const { suggestion } = prior;
      return prior.stamp === stamp && prior.state === 'resolved' && typeof suggestion === 'number'
        && Number.isSafeInteger(suggestion) && suggestion > 0 && suggestion <= candidates.length ? suggestion : undefined;
    }
    if ((await triggerDispositions.ofTrigger(trigger.id)).some(row => row.kind === 'offered')) return;
    if (!await inbox.startChoiceIntent(eventId, stamp)) return;
    const suggestion = await interpret().catch(() => undefined);
    return await inbox.finishChoiceIntent(eventId, stamp, suggestion) ? suggestion : undefined;
  }

  /** The owner is asked which of several pieces of work the reply belongs to. On record: the reply was offered
   * to each of them. Asking again about the same reply writes nothing new, and is the same question. */
  async offer(trigger: TriggerEventRow, candidates: readonly AttachCandidate[], options: { again?: boolean; suggestion?: number } = {}): Promise<{ key: string; text: string }> {
    const { triggerDispositions } = this.deps.repos;
    const stamp = this.deps.db.kind === 'sqlite' ? offerStamp(trigger, candidates) : null;
    await this.deps.db.withTransaction(async tx => {
      for (const candidate of candidates) {
        if ((await triggerDispositions.kindsFor(trigger.id, candidate.item.id, tx)).includes('offered')) continue;
        await triggerDispositions.record({
          id: stamp ? offerId(stamp, candidate.item.id) : `disposition-${short(jsonFingerprint([trigger.id, 'offered', candidate.item.id]))}`, trigger_id: trigger.id,
          decision_item_id: candidate.decisionItemId, kind: 'offered', decision_id: null, work_item_id: candidate.item.id,
        }, tx);
      }
    });
    return { key: `clarify:${trigger.origin_event_id}`, text: questionText(candidates, !!options.again, options.suggestion, !!stamp && !!options.again) };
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
    const decisionId = `decision-${short(jsonFingerprint([trigger.id, candidate.decisionItemId, 'attach']))}`;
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
          id: `disposition-${short(jsonFingerprint([decisionId, 'decision', message.id]))}`, trigger_id: message.id,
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
          id: `disposition-${short(jsonFingerprint([input.decisionId, 'reached', message.id]))}`, trigger_id: message.id,
          decision_item_id: input.candidate.decisionItemId, kind: 'reached', decision_id: input.decisionId, work_item_id: workItemId,
        }, tx);
      }
    });
  }

  /** Every member must be backed by the original acceptance and its own mandate. Never
   * drop a missing member and turn an ambiguous reply into a single-item continuation. */
  private async candidateOf(workItemId: string, wx?: WeixinReference): Promise<AttachCandidate | null> {
    const { workItems, routingDecisions, workMandates } = this.deps.repos;
    const item = await workItems.get(workItemId);
    if (!item?.decision_id || !item.mandate_id) return null;
    const decision = await routingDecisions.get(item.decision_id);
    const mandate = await workMandates.forWork(item.id);
    const quote = mandate?.snapshot?.ownerEvidence?.ownerIntentRef?.quote;
    if (decision?.kind !== 'accept' || !decision.decision_item_id || decision.work_item_id !== item.id
      || decision.mandate_id !== item.mandate_id || mandate?.id !== item.mandate_id || mandate.decision_id !== decision.id
      || typeof quote !== 'string' || !quote.trim()) return null;
    if (wx && !await wx.owns(item, decision.trigger_id, mandate.snapshot)) return null;
    return { item, decisionItemId: decision.decision_item_id, quote };
  }

  /** The owner's original message has a pinned item order of its own. It can have multiple
   * receipts. A quoted follow-up with no new acceptances retains its earlier attachment. */
  private async acceptedOf(triggerId: string, wx?: WeixinReference): Promise<Located> {
    const { routingReceipts, triggerDispositions, routingDecisions } = this.deps.repos;
    const accepted = await routingReceipts.acceptedWork(triggerId);
    if (!accepted) return invalid;
    const rows = (await triggerDispositions.ofTrigger(triggerId)).filter(row => row.kind === 'decision');
    const candidates: AttachCandidate[] = [];
    if (accepted.length) {
      for (const decision of accepted) {
        const candidate = decision.work_item_id && await this.candidateOf(decision.work_item_id, wx);
        if (!candidate || candidate.decisionItemId !== decision.decision_item_id || candidate.item.decision_id !== decision.id
          || !rows.some(row => row.decision_id === decision.id && row.work_item_id === candidate.item.id)) return invalid;
        candidates.push(candidate);
      }
    } else {
      for (const row of rows) {
        const decision = row.decision_id && await routingDecisions.get(row.decision_id);
        const candidate = row.work_item_id && await this.candidateOf(row.work_item_id, wx);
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
  private async resolve(messageId: string, wx?: WeixinReference): Promise<Located> {
    const chain: Question[] = [];
    let original = await this.original(messageId, wx);
    while (original.kind === 'question') {
      const question = original;
      if (chain.length >= ANSWER_LINKS || chain.some(row => row.trigger.id === question.trigger.id)) return invalid;
      chain.unshift(question);
      original = await this.original(question.parent, wx);
    }
    if (!chain.length) return original;
    if (original.kind !== 'work' || original.candidates.length < 2) return invalid;
    const candidates = original.candidates;
    const expected = candidates.map(candidate => candidate.item.id);
    let snapshotCurrent = true, explicit = false;
    for (const [index, { trigger, text }] of chain.entries()) {
      const offered = (await this.deps.repos.triggerDispositions.ofTrigger(trigger.id)).filter(row => row.kind === 'offered');
      if (!sameNames(expected, offered.map(row => row.work_item_id ?? ''))) return invalid;
      const position = (candidate: AttachCandidate) => text.indexOf(`（编号 ${candidate.item.id}）`);
      candidates.sort((a, b) => position(a) - position(b));
      const versioned = offered.every(row => row.id.startsWith(offerPrefix));
      if (text !== questionText(candidates, index > 0, undefined, versioned && index > 0)
        && !(versioned && candidates.some((_, position) => text === questionText(candidates, index > 0, position + 1)))) return invalid;
      if (versioned && index === chain.length - 1) {
        explicit = true;
        const stamp = offerStamp(trigger, candidates);
        snapshotCurrent = offered.every(row => row.id === offerId(stamp, row.work_item_id!)
          && Date.now() - row.created_at.getTime() < choiceLifetime);
      }
    }
    return { kind: 'answer', supplement: chain[0]!.trigger, earlier: chain.slice(1).map(row => row.trigger), candidates, snapshotCurrent, explicit };
  }
}

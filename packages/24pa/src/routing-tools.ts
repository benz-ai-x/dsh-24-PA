import { randomUUID } from 'node:crypto';
import type { DshAgent, DshSession } from './host.js';
import type { PaRuntime } from './runtime.js';
import type { PaConfig } from './config.js';
import type { WorkerRoleDefinition } from './roles.js';
import type { InboxRow } from './repo/inbox.js';
import type { TriggerEventRow } from './repo/trigger-event.js';
import type { WorkItemRow } from './repo/work.js';
import type { CapabilityGrant } from './repo/work-mandate.js';
import type { NoteRow } from './repo/notes.js';
import { decisionItemId, type OwnerIntentRef, type RoutingItem } from './repo/routing-eval.js';
import type { AdmissionVerdict } from './work-router.js';
import type { ReceiptTurn, RoutingEntry } from './routing-entry.js';
import { captureWorkOwnerInput } from './work-owner-input.js';
import { readOnlyWorkActions } from './task-plan-access.js';
import { skillHash } from './skill-package.js';
import { wordCount } from './word-count.js';
import { WORKER_PROMPTS } from './prompts.js';
import { ROLE_TOOLS } from './local-tool-access.js';
import { text } from './util.js';

/** The most a routing note may run to. It states a routing fact or a constraint the owner named; it never
 * adds requirements or an implementation plan. */
export const ROUTE_NOTE_WORDS = 30;
/** A title names the request; it carries nothing the owner did not ask for. */
const TITLE_CHARS = 200;

/** The compatibility tool's arguments, as they have always been. */
export interface DelegationArgs { worker: string; title: string; instruction: string; noteId?: string; skill?: string; completionCriteria?: string; acceptanceRequired?: boolean; parentWorkId?: string }

/** One owner message the calling turn consumed, read back from the row it was submitted from. */
export interface RoutedEvent {
  inbox: InboxRow;
  trigger: TriggerEventRow;
  /** The row is still with the Lead's turn. Once it was refused nothing new is accepted from it; what was accepted is still returned. */
  live: boolean;
}
/** What the calling turn actually consumed that came through the isolated entry. Nothing the model passes in can add to it. */
export interface RoutedTurn { turn: number; events: RoutedEvent[] }

export interface RouteItemInput { quote: unknown; occurrence?: unknown; role: unknown; title: unknown }
export interface RouteDecisionInput { quote: unknown; occurrence?: unknown; note?: unknown; line: unknown }

/** What a decision came to. Each is decided on its own: one refused leaves the others. */
export type RouteResult =
  | { quote: string; outcome: 'accepted' | 'repeated'; workId: string; decisionId: string; decisionItemId: string; mandateId: string }
  | { quote: string; outcome: 'refused'; reason: string };

export interface RoutingToolHost {
  entry(): RoutingEntry | null;
  config(): PaConfig | null;
  roleDefinition(id: string): WorkerRoleDefinition | undefined;
  /** Whether the entry still admits work from one event, and the policy now in force. */
  verdict(trigger: TriggerEventRow): Promise<AdmissionVerdict>;
  /** The compatibility tool's own checks before any work item exists, in the order it always ran them. */
  checkDelegation(args: DelegationArgs, agent: DshAgent, role: ReturnType<PaRuntime['roleFor']>): Promise<{ roleDef: WorkerRoleDefinition; title: string; instruction: string; note: NoteRow | null }>;
  /** What follows a work item's creation for a delegation of the compatibility tool. */
  delegationAdmitted(item: WorkItemRow, worker: string, noteId: string | null, session: DshSession): Promise<void>;
  now(): Date;
}

/** Where the owner's words are in her message. A quote that is not there is not hers; one that is there
 * more than once has to be said which. */
export function locateOwnerWords(text: string, quote: unknown, occurrence?: unknown): OwnerIntentRef {
  if (typeof quote !== 'string' || !quote.trim()) throw new Error('分派项的 quote 不能为空：逐字写出主人这条消息里的一句话。');
  const spans: OwnerIntentRef[] = [];
  for (let at = text.indexOf(quote); at !== -1 && spans.length < 1000; at = text.indexOf(quote, at + 1)) spans.push({ quote, start: at, end: at + quote.length });
  if (!spans.length) throw new Error(`原话里找不到「${quote}」：分派项须逐字引用主人这条消息里的文字，不能改写。`);
  const wanted = occurrence ?? (spans.length > 1 ? undefined : 1);
  if (typeof wanted !== 'number' || !Number.isInteger(wanted) || wanted < 1 || wanted > spans.length) {
    throw new Error(spans.length > 1 ? `「${quote}」在原话里出现 ${spans.length} 次，请用 occurrence 指明是第几处。` : `「${quote}」在原话里只出现 1 次，occurrence 须为 1。`);
  }
  return spans[wanted - 1]!;
}

/** What a professional role is granted, all of it from the role definition: the version of its
 * responsibilities, the tools its sessions carry, and the business actions it declares. */
export function roleGrant(roleDef: WorkerRoleDefinition): { personaHash: string; tools: string[]; capabilities: CapabilityGrant[] } {
  const actions = Object.keys(roleDef.actions).sort();
  return {
    personaHash: skillHash(JSON.stringify([roleDef.id, roleDef.persona, roleDef.brief, actions])),
    tools: [...ROLE_TOOLS.worker!, ...(roleDef.tools ?? [])],
    capabilities: actions.map(name => ({ kind: 'pa24', name, effect: readOnlyWorkActions.has(name) ? 'read' : 'write', recovery: 'ledger' })),
  };
}

/** The owner's words an item rests on, whichever row shape it is read from. */
const quoteOf = (item: { ownerIntentRef?: OwnerIntentRef; owner_intent_ref?: OwnerIntentRef }) => (item.ownerIntentRef ?? item.owner_intent_ref)!.quote;

/** The two tools the Lead has for new work (#349), over one acceptance interface. `pa24_route` names the items
 * of an owner message by her own words and decides them one by one; `pa24_delegate` keeps its arguments and
 * accepts the one item left when the turn leaves no doubt which one is meant. A tool call id, a title, the
 * order of a list or a note never identifies an item: only the owner's words do. */
export class RoutingTools {
  constructor(private readonly deps: RoutingToolHost) {}

  /** The isolated entry is off: neither tool routes. */
  private entry(): RoutingEntry | null { return this.deps.entry(); }

  /** What the calling turn consumed through the isolated entry, or null where it consumed nothing of the kind. */
  async routedTurn(agent: DshAgent): Promise<RoutedTurn | null> {
    const entry = this.entry();
    if (!entry) return null;
    const input = captureWorkOwnerInput(agent.session);
    if (!input || input.turn === undefined) return null;
    const events: RoutedEvent[] = [];
    for (const message of input.messages) {
      const rpcId = agent.session.ownEvents().find(row => row.type === 'user/message' && row.data.id === message.id)?.data.source?.rpcId;
      if (typeof rpcId !== 'string' || !rpcId.startsWith('feishu:')) continue;
      const inbox = await entry.repos.inbox.get(rpcId.slice('feishu:'.length));
      const trigger = inbox ? await entry.repos.triggerEvents.byOrigin('feishu', inbox.event_id) : null;
      if (inbox && trigger) events.push({ inbox, trigger, live: inbox.status === 'admitted' });
    }
    return events.length ? { turn: input.turn, events } : null;
  }

  /** `pa24_route`: the message's items as first read (once), then decisions on them, each on its own. */
  async route(args: { items?: RouteItemInput[]; decisions?: RouteDecisionInput[] }, turn: RoutedTurn): Promise<{ items?: unknown[]; results?: RouteResult[]; receipt?: string | null; error?: string }> {
    const event = this.oneEvent(turn), entry = this.entry()!;
    const answer: { items?: unknown[]; results?: RouteResult[]; receipt?: string | null; error?: string } = {};
    if (args.items?.length) {
      try {
        // Refused as a whole when there is no evaluation to pin a list for: the decisions below still answer for themselves.
        const evaluation = await this.currentEvaluation(event);
        const pinned = await entry.router.pinItems({ evalId: evaluation.id, items: args.items.map(item => ({
          triggerId: event.trigger.id, ownerIntentRef: locateOwnerWords(event.trigger.text ?? '', item.quote, item.occurrence),
          role: this.required(item.role, 'role'), title: this.required(item.title, 'title', TITLE_CHARS),
        })) });
        answer.items = await this.states(event, pinned);
      } catch (error) { answer.error = (error as Error).message; }
    }
    if (args.decisions?.length) {
      answer.results = [];
      for (const decision of args.decisions) answer.results.push(await this.decide(event, turn, decision));
      answer.receipt = (await entry.receipts.ofTurn(event.inbox.event_id, turn.turn))?.text ?? null;
    }
    return answer;
  }

  /** `pa24_delegate` inside a turn that consumed a routed owner message. It names no item itself: it accepts
   * the one item still undecided when there is exactly one, returns the originals when all are decided, and
   * otherwise hands back what has to be chosen. */
  async delegateCompat(args: DelegationArgs, agent: DshAgent, role: ReturnType<PaRuntime['roleFor']>, turn: RoutedTurn): Promise<unknown> {
    const event = this.oneEvent(turn), entry = this.entry()!, { router, repos } = entry;
    const items = await repos.routingItems.forTrigger(event.trigger.id);
    const decided: Array<{ item: (typeof items)[number]; workId: string; decisionId: string }> = [];
    for (const item of items) {
      const prior = await repos.routingDecisions.acceptedFor(event.trigger.id, item.decision_item_id);
      if (prior) decided.push({ item, workId: prior.work_item_id!, decisionId: prior.id });
    }
    const undecided = items.filter(item => !decided.some(entry => entry.item.decision_item_id === item.decision_item_id));
    if (!undecided.length) {
      if (!decided.length) return { status: 'needs-routing', worker: args.worker, message: '这条消息还没有分派项清单：请先调用 pa24_route，按主人原话提交分派项（items），再委派。' };
      return { status: 'already-accepted', worker: args.worker, accepted: decided.map(({ item, workId, decisionId }) => ({ quote: quoteOf(item), role: item.role, title: item.title, workId, decisionId })),
        message: '这条消息里的分派项都已接纳；下面是原有的交办，不会重复建单。' };
    }
    if (undecided.length > 1) {
      return { status: 'needs-selection', worker: args.worker, options: undecided.map(item => ({ quote: quoteOf(item), role: item.role, title: item.title })),
        message: `这条消息里有 ${undecided.length} 项还没决定，委派无法确定指哪一项：请用 pa24_route 按主人原话明确选择；分不清主人要办哪项时先问主人。` };
    }
    const item = undecided[0]!;
    if (item.role !== String(args.worker)) throw new Error(`这一项分派给「${item.role}」，与委派的 Worker「${args.worker}」不一致；请用 pa24_route 改选，或委派对应的 Worker。`);
    if (item.role === 'skill') throw new Error('内联任务 skill 暂不经隔离消息入口委派：请在本地24私助会话办理。');
    const checked = await this.deps.checkDelegation(args, agent, role);
    const evaluation = await this.currentEvaluation(event);
    const workId = `pa24-work-${item.role}-${randomUUID()}`;
    const grant = roleGrant(checked.roleDef);
    const accepted = await router.accept({
      triggerId: event.trigger.id, decisionItemId: item.decision_item_id, caller: { sessionId: event.trigger.session_id }, workItemId: workId,
      execution: { kind: 'role', ...grant, skill: null }, capabilities: grant.capabilities,
      completionCriteria: args.completionCriteria ? text(args.completionCriteria, 4000) : WORKER_PROMPTS[item.role]?.doneCriteria ?? checked.roleDef.brief,
      instruction: checked.instruction,
      item: { acceptanceRequired: args.acceptanceRequired === true, parentWorkItemId: args.parentWorkId ?? null },
    });
    const row = (await repos.workItems.get(accepted.workItemId))!;
    try {
      await this.deps.delegationAdmitted(row, String(args.worker), checked.note?.id ?? null, agent.session);
      await repos.workItems.update(row.id, { progress: '排队等待 Worker' });
    } catch (error) {
      // The decision and the mandate are records and stay; the work item ends as the direct path would end it.
      await entry.db.withTransaction(tx => repos.workItems.setMandateState(tx, row.id, 'revoked'));
      await repos.workItems.update(row.id, { status: 'failed', progress: `事项准入未完成：${(error as Error).message}` });
      throw error;
    }
    await entry.receipts.record(this.receiptTurn(event, evaluation, turn), { workItemId: row.id, decisionItemId: item.decision_item_id });
    return { workId: row.id, worker: args.worker, status: 'queued', message: '事项已接纳；接纳不代表完成。' };
  }

  private oneEvent(turn: RoutedTurn): RoutedEvent {
    const [event, ...others] = turn.events;
    if (!event) throw new Error('这一回合没有取用经隔离入口送来的主人消息，无从分派。');
    if (others.length) throw new Error('这一回合取用了多条主人消息，请逐条评估后再分派。');
    return event;
  }

  private required(value: unknown, field: string, max = 12000): string {
    try { return text(value, max); }
    catch { throw new Error(`分派项的 ${field} 无效：请输入 1–${max} 字的内容。`); }
  }

  /** The event's evaluation in force: the one in progress, unless the policy changed under it — then that
   * one is recorded as unavailable and the event is evaluated under the policy now in force. A turn that
   * outlasted its evaluation gets none: what it decides after its time ran out counts for nothing. */
  private async currentEvaluation(event: RoutedEvent): Promise<{ id: string }> {
    const entry = this.entry()!, router = entry.router;
    if (!event.live) throw new Error('这条消息的评估已经结束：不能再提交分派项或接纳新项，已接纳的交办照常进行。');
    const active = await entry.repos.routingEvals.activeForTrigger(event.trigger.id);
    if (!active) {
      // The row is still this turn's, so the evaluation ended while the turn ran on: its time ran out and the
      // event is arranged again, or it was closed for good. Either way this turn decides nothing more.
      const latest = (await entry.repos.routingEvals.forTrigger(event.trigger.id)).at(-1);
      throw new Error(latest?.reason === 'expired'
        ? '这次评估已到期：本轮不能再提交分派项或接纳新项，这条消息会重新交给你评估；到期前接纳的交办照常进行。'
        : '这条消息的评估已经结束：不能再提交分派项或接纳新项，已接纳的交办照常进行。');
    }
    const verdict = await this.deps.verdict(event.trigger);
    if (!verdict.admitted) throw new Error(`发起入口当前不接纳这项工作：${verdict.reason ?? '未说明原因'}`);
    if (active.policy_version === verdict.policyVersion) return active;
    await router.supersedeEvaluation(active.id, 'policy_changed');
    const opened = await router.openEvaluation({ triggerId: event.trigger.id, leadSessionId: event.trigger.session_id, policyVersion: verdict.policyVersion });
    if (!opened.opened) throw new Error('这条消息的评估正等同一入口的另一项评估结束，请稍后再试。');
    // Opened inside the Lead's running turn, it is with the Lead from now: its time starts here.
    await router.markDelivered(opened.eval.id, this.deps.now());
    return opened.eval;
  }

  private receiptTurn(event: RoutedEvent, evaluation: { id: string }, turn: RoutedTurn): ReceiptTurn {
    return { inboxEventId: event.inbox.event_id, triggerId: event.trigger.id, evalId: evaluation.id, turn: turn.turn };
  }

  /** How the items of the message stand: what is decided and what is still open. */
  private async states(event: RoutedEvent, items: RoutingItem[]): Promise<Array<{ quote: string; role: string; title: string; state: 'undecided' | 'accepted' }>> {
    const { repos } = this.entry()!;
    const states = [];
    for (const item of items) {
      states.push({ quote: quoteOf(item), role: item.role, title: item.title, state: await repos.routingDecisions.acceptedFor(event.trigger.id, item.id) ? 'accepted' as const : 'undecided' as const });
    }
    return states;
  }

  private async decide(event: RoutedEvent, turn: RoutedTurn, decision: RouteDecisionInput): Promise<RouteResult> {
    const quote = typeof decision.quote === 'string' ? decision.quote : '';
    try {
      const entry = this.entry()!, { router, repos } = entry;
      const id = decisionItemId(event.trigger.id, locateOwnerWords(event.trigger.text ?? '', decision.quote, decision.occurrence));
      const item = (await repos.routingItems.forTrigger(event.trigger.id)).find(row => row.decision_item_id === id);
      if (!item) throw new Error(`「${quote}」不在这次消息的分派项清单里：先在 items 里提交，再决定。`);
      const prior = await repos.routingDecisions.acceptedFor(event.trigger.id, id);
      if (prior) return { quote, outcome: 'repeated', workId: prior.work_item_id!, decisionId: prior.id, decisionItemId: id, mandateId: prior.mandate_id! };
      if (decision.note != null && wordCount(String(decision.note)) > ROUTE_NOTE_WORDS) {
        throw new Error(`路由注记最多 ${ROUTE_NOTE_WORDS} 词（现为 ${wordCount(String(decision.note))} 词），请删短；只写路由事实或主人点名的约束。`);
      }
      const roleDef = this.deps.roleDefinition(item.role);
      if (!roleDef) throw new Error(`未注册的 Worker 类型：${item.role}。`);
      if (!roleDef.available) throw new Error(`「${roleDef.name}」已注册但业务能力尚未交付（${roleDef.brief}）`);
      if (!this.deps.config()?.enabledWorkers.includes(item.role)) throw new Error('此 Worker 未在配置中启用（enabledWorkers）。');
      if (item.role === 'handwriting') throw new Error('手写整理需要携带 noteId：请用 pa24_delegate 委派 handwriting。');
      if (item.role === 'skill') throw new Error('受管业务 Skill 暂不经 pa24_route 分派：内联任务 skill 请用 pa24_delegate(worker=skill)。');
      if (typeof decision.line !== 'string' || !decision.line.trim()) throw new Error('接纳需要一行回执（line）：用一句话说明将为这件事做什么。');
      const evaluation = await this.currentEvaluation(event);
      const workId = `pa24-work-${item.role}-${randomUUID()}`;
      const preview = await entry.receipts.preview(this.receiptTurn(event, evaluation, turn), workId, decision.line.trim());
      if (!preview.withinLimit) throw new Error(`合并接纳回执最多 ${preview.limit} 词（加上这一行是 ${preview.words} 词），请把各行删短。`);
      const grant = roleGrant(roleDef);
      const accepted = await router.accept({
        triggerId: event.trigger.id, decisionItemId: id, caller: { sessionId: event.trigger.session_id }, workItemId: workId,
        execution: { kind: 'role', ...grant, skill: null }, capabilities: grant.capabilities,
        completionCriteria: WORKER_PROMPTS[item.role]?.doneCriteria ?? roleDef.brief, routeNote: decision.note == null ? undefined : String(decision.note).trim() || undefined,
      });
      await entry.receipts.record(this.receiptTurn(event, evaluation, turn), { workItemId: accepted.workItemId, decisionItemId: id, line: decision.line.trim() });
      return { quote, outcome: 'accepted', workId: accepted.workItemId, decisionId: accepted.decision.id, decisionItemId: id, mandateId: accepted.mandateId };
    } catch (error) {
      return { quote, outcome: 'refused', reason: (error as Error).message };
    }
  }
}

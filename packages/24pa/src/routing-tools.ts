import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import type { DshAgent, DshSession } from './host.js';
import type { PaRuntime } from './runtime.js';
import type { PaConfig } from './config.js';
import type { WorkerRoleDefinition } from './roles.js';
import type { PaQueryer } from './db.js';
import type { InboxRow } from './repo/inbox.js';
import type { SourceRegistrationRow } from './repo/source.js';
import type { CapabilityGrant } from './repo/work-mandate.js';
import type { TriggerEventRow } from './repo/trigger-event.js';
import type { WorkItemRow } from './repo/work.js';
import type { NoteRow } from './repo/notes.js';
import { decisionItemId, type OwnerIntentRef, type RoutingItem, type RoutingItemRow } from './repo/routing-eval.js';
import { actionGrants, type AdmissionVerdict, type SkillDispatch } from './work-router.js';
import { writeBasisInItem } from './work-authorization.js';
import { effectiveSources, selectSource, sourceScopeFingerprint, type SourceConfiguration, type SourceDomain } from './source-config.js';
import type { SourceCapability } from './source-registry.js';
import { itemReadAllowed, workActionTarget } from './task-plan-access.js';
import type { ReceiptTurn, RoutingEntry } from './routing-entry.js';
import { captureWorkOwnerInput } from './work-owner-input.js';
import { skillHash } from './skill-package.js';
import { wordCount } from './word-count.js';
import { PLAN_ITEM_CRITERIA, WORKER_PROMPTS } from './prompts.js';
import { calendarReadTarget, checkWritePartition, readForItem, readIntents, type CalendarRead } from './plan-calendar-read.js';
import { pinAcceptedItems } from './accepted-plan-read.js';
import { evidenceTools, weixinCapability } from './ontology-worker.js';
import { ROLE_TOOLS } from './local-tool-access.js';
import { assertDirectCalendarWords, calendarInstruction } from './calendar-instruction.js';
import { extractCalendarCreation, namedCalendarSource, type CalendarCreation } from './calendar-intent.js';
import { resolvePersonalTodo, TodoConfirmation } from './todo-intent.js';
import { todoInstruction, todoSource, type TodoInstruction } from './todo-instruction.js';
import type { TodoReference } from './todo-reference.js';
import type { CalendarReference } from './calendar-reference.js';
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
/** A decision on one item. For an item read as a managed business Skill it also names the Skill and gives its
 * parameters; for a professional role neither field has a meaning. */
export interface RouteDecisionInput {
  quote: unknown; occurrence?: unknown; note?: unknown; line: unknown; skill?: unknown; parameters?: unknown;
  /** The domains the owner's words ask to change, each on their own words (#350), for an item of either executor. */
  writes?: unknown;
  /** Select a narrowly scoped read instead of the role's usual business actions. */
  read?: unknown;
  /** The registered source the item concerns, per domain, by id or name (#350), for an item of either executor. */
  targets?: unknown;
}

/** What a decision came to. Each is decided on its own: one refused leaves the others. */
export type RouteResult =
  | { quote: string; outcome: 'accepted' | 'repeated'; workId: string; decisionId: string; decisionItemId: string; mandateId: string }
  | { quote: string; outcome: 'refused'; reason: string };

/** The owner's withdrawal of one authorization they granted before (#352). `quote` is their own words withdrawing
 * it, in the message the calling turn consumed; `workId` is the item accepted before whose authorization is
 * withdrawn. */
export interface RouteRevokeInput { quote: unknown; occurrence?: unknown; workId: unknown }

/** What a withdrawal came to. */
export type RevokeResult =
  | { quote: string; outcome: 'revoked' | 'repeated'; workId: string; decisionId: string; decisionItemId: string }
  | { quote: string; outcome: 'refused'; workId: string; reason: string };

export interface RoutingToolHost {
  pilot?(): boolean;
  interpretRequirement(system: string, input: string): Promise<string>;
  todoReference?(trigger: TriggerEventRow, instruction: TodoInstruction): Promise<TodoReference>;
  reference?(trigger: TriggerEventRow): Promise<CalendarReference>;
  entry(): RoutingEntry | null;
  config(): PaConfig | null;
  roleDefinition(id: string): WorkerRoleDefinition | undefined;
  /** Whether the entry still admits work from one event, and the policy now in force. */
  verdict(trigger: TriggerEventRow): Promise<AdmissionVerdict>;
  /** The compatibility tool's own checks before any work item exists, in the order it always ran them. */
  checkDelegation(args: DelegationArgs, agent: DshAgent, role: ReturnType<PaRuntime['roleFor']>): Promise<{ roleDef: WorkerRoleDefinition; title: string; instruction: string; note: NoteRow | null }>;
  /** What follows a work item's creation for a delegation of the compatibility tool — written, where a
   *  transaction is given, in the one the acceptance is. */
  delegationAdmitted(item: WorkItemRow, worker: string, noteId: string | null, session: DshSession, tx?: PaQueryer): Promise<void>;
  /** Tells the run admission that an item was accepted: it starts the work when capacity allows (#350). */
  accepted(workItemId: string): Promise<void>;
  /** The managed business Skill a decision names, checked and pinned as the Skill run module does for any run. */
  skillDispatch(name: string, parameters: unknown, sessionId: string): Promise<SkillDispatch>;
  now(): Date;
}

/** Where the owner's words are in their message. A quote that is not there is not theirs; one that is there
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
  const actions = Object.keys(roleDef.actions);
  return {
    personaHash: skillHash(JSON.stringify([roleDef.id, roleDef.persona, roleDef.brief, [...actions].sort()])),
    tools: [...ROLE_TOOLS.worker!, ...(roleDef.tools ?? [])],
    capabilities: actionGrants(actions),
  };
}

/** Whether a value is a field mapping, as parameters have to be. */
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** What one routed item may touch, as its decision says (#350): the platform writes the owner's words asked
 * for, each on the words themselves; the registered source per domain that the item concerns. */
export interface ItemAccess {
  readOnly?: SourceDomain;
  writes: Array<{ domain: SourceDomain; basis: OwnerIntentRef; action?: string } & Pick<CapabilityGrant, 'instruction' | 'reference' | 'todoInstruction' | 'todoReference'>>;
  targets: Partial<Record<SourceDomain, string>>;
}

/** What an executor declares, narrowed to one item routed by `pa24_route` (#350): a professional role's actions,
 * or a managed business Skill's. A platform write is granted only where the owner's own words asked for it, and
 * on one target fixed here — the source they named, else the workspace's default as it stands; a read of that
 * domain is narrowed to the source they named. Unclassified actions and writes without a fixed target stay out. */
export function itemCapabilities(declared: CapabilityGrant[], access: ItemAccess, sources: SourceConfiguration, registrations: SourceRegistrationRow[]): CapabilityGrant[] {
  const target = (domain: SourceDomain, capability: SourceCapability) => {
    const sourceId = access.targets[domain];
    const { source } = selectSource(sources, domain, sourceId ? { sourceId } : {}, capability !== 'read');
    const row = registrations.find(entry => entry.id === source.id);
    if (!row || row.removed || row.scope_hash !== sourceScopeFingerprint(source)) throw new Error('来源登记已变更，请重新核对本项的目标。');
    if (!source.ownerId.trim() && !row.identity_key) throw new Error(`来源「${source.name}」缺少登记身份，请先补齐并核验。`);
    return { domain, capability, sourceId: source.id, scopeHash: row.scope_hash, registrationRevision: row.revision,
      ...(row.identity_key ? { identityKey: row.identity_key } : {}) };
  };
  const limited = !!(access.targets.calendar || access.targets.todo);
  const capabilities = declared.flatMap((capability): CapabilityGrant[] => {
    if (capability.kind !== 'pa24') return [];
    const scope = workActionTarget(capability.name);
    if (access.readOnly && (scope?.domain !== access.readOnly || scope.effect !== 'read' || capability.effect !== 'read')) return [];
    if (!scope) return itemReadAllowed(capability.name, limited) ? [{ ...capability, effect: 'read' }] : [];
    if (scope.effect === 'read') return access.targets[scope.domain] ? [{ ...capability, targets: [target(scope.domain, 'read')] }] : [capability];
    const write = access.writes.find(entry => entry.domain === scope.domain && (entry.action === undefined || entry.action === capability.name));
    if (!write || capability.effect !== 'write') return [];
    return [{ ...capability, targets: [target(scope.domain, scope.capability)], basis: write.basis, ...(write.action ? { exactAction: true } : {}),
      ...(write.todoInstruction && { todoInstruction: write.todoInstruction }), ...(write.todoReference && { todoReference: write.todoReference }),
      ...(write.instruction && { instruction: write.instruction }), ...(write.reference && { reference: write.reference }) }];
  });
  if (access.readOnly === 'todo' && !capabilities.length) throw new Error('当前没有待办查询权限。');
  if (access.readOnly === 'calendar' && !capabilities.some(c => c.name === 'calendar_query')) throw new Error('当前没有日历查询权限。');
  return capabilities;
}

/** What a professional role is granted to one item routed by `pa24_route` (#350): what the role definition
 * declares, narrowed to the item as `itemCapabilities` narrows it. */
export function itemGrant(roleDef: WorkerRoleDefinition, access: ItemAccess, sources: SourceConfiguration, registrations: SourceRegistrationRow[]):
  { personaHash: string; tools: string[]; capabilities: CapabilityGrant[] } {
  const grant = roleGrant(roleDef);
  return { ...grant, capabilities: itemCapabilities(grant.capabilities, access, sources, registrations) };
}

/** The owner's words an item rests on, whichever row shape it is read from. */
const quoteOf = (item: { ownerIntentRef?: OwnerIntentRef; owner_intent_ref?: OwnerIntentRef }) => (item.ownerIntentRef ?? item.owner_intent_ref)!.quote;

/** Validate the pinned spans before reading any one request. Each creation
 * is reviewed in its own domain with the complete message as context. */
function checkWriteWords(message: string, intent: OwnerIntentRef, basis: OwnerIntentRef, items: RoutingItemRow[]) {
  if (basis.start !== intent.start || basis.end !== intent.end) throw new Error('请逐字引用本项完整原话。');
  let end = 0;
  for (const span of items.map(row => row.owner_intent_ref).sort((a, b) => a.start - b.start)) {
    const gap = message.slice(end, span.start);
    if (span.start < end || !writeBasisInItem(message, span, span)
      || (end > 0 && !gap) || !/^[\s，,。；;]*(?:再|然后|和|并且?|另外|同时)?\s*$/u.test(gap))
      throw new Error('请分清各项原话，不能重叠或截去上下文。');
    end = span.end;
  }
  if (!/^[\s。.!！]*$/u.test(message.slice(end))) throw new Error('请逐字引用完整的主人要求。');
}

/** Explicit calendar first, then a unique project/company mapping, then the configured default. */
function calendarSource(sources: SourceConfiguration, target: CalendarCreation | string, requested?: string) {
  const calendars = sources.entries.filter(row => row.domain === 'calendar').map(({ id, name }) => ({
    id, name, mappings: sources.mappings.filter(m => m.domain === 'calendar' && m.sourceId === id).map(({ kind, name }) => ({ kind, name })),
  }));
  const sourceId = typeof target === 'string' ? target : namedCalendarSource(target, calendars);
  const { source } = selectSource(sources, 'calendar', { sourceId });
  if (requested && requested !== source.id) throw new Error('所选日历与主人指定的来源、映射或默认日历不符。');
  return calendars.find(row => row.id === source.id)!;
}

/** The two tools the Lead has for new work (#349), over one acceptance interface. `pa24_route` names the items
 * of an owner message by their own words and decides them one by one; `pa24_delegate` keeps its arguments and
 * accepts the one item left when the turn leaves no doubt which one is meant. A tool call id, a title, the
 * order of a list or a note never identifies an item: only the owner's words do. */
export class RoutingTools {
  constructor(private readonly deps: RoutingToolHost) {}

  /** The isolated entry is off: neither tool routes. */
  private entry(): RoutingEntry | null { return this.deps.entry(); }

  /** One independent interpretation for this batch. Do not call the model
   * on replay, at receipt, or for a single separately checked pilot write. */
  private readRequest(event: RoutedEvent) {
    const message = event.trigger.text ?? '';
    const interpret = async () => {
      const config = this.deps.config()!;
      const assertCurrent = await this.guardInterpretation(event, config.timeZone, effectiveSources(config), '查询');
      const parts = await readIntents(this.deps.interpretRequirement, message);
      return { parts, assertCurrent };
    };
    let pending: ReturnType<typeof interpret> | undefined;
    return async (partition = false) => {
      if (this.entry()!.db.kind !== 'sqlite') return;
      if (event.trigger.source !== 'feishu' && !(partition && event.trigger.source === 'weixin')) return;
      const { parts, assertCurrent } = await (pending ??= interpret());
      await assertCurrent();
      return parts;
    };
  }

  /** Mixed plan questions stay with the calendar role. A standalone lookup
   * can also use a business Skill under the very same action and source limits. */
  private calendarReadAccess(request: CalendarRead, role: string, sources: SourceConfiguration, decision?: RouteDecisionInput): ItemAccess {
    if ((role !== 'calendar' && !(role === 'skill' && request.standalone)) || decision?.writes !== undefined)
      throw new Error('本项仅限日程查询，请用 pa24_route 分派给 calendar，不得附带写操作。');
    const requested = decision?.targets;
    if (requested !== undefined && (!isRecord(requested) || Object.keys(requested).some(key => key !== 'calendar')))
      throw new Error('本项只可用 pa24_route 指定日历来源。');
    const calendar = calendarReadTarget(request, sources, requested?.calendar);
    return { readOnly: 'calendar', writes: [], targets: calendar ? { calendar } : {} };
  }

  /** What the calling turn consumed through the isolated entry, or null where it consumed nothing of the kind. */
  async routedTurn(agent: DshAgent): Promise<RoutedTurn | null> {
    const entry = this.entry();
    if (!entry) return null;
    const input = captureWorkOwnerInput(agent.session);
    if (!input || input.turn === undefined) return null;
    const events: RoutedEvent[] = [];
    for (const message of input.messages) {
      const consumed = agent.session.ownEvents().find(row => row.type === 'user/message' && row.data.id === message.id)?.data;
      const rpcId = consumed?.source?.rpcId;
      if (typeof rpcId !== 'string') continue;
      const inbox = await entry.repos.inbox.leadInput(rpcId, agent.id);
      if (!inbox) continue;
      const trigger = await entry.repos.triggerEvents.forInbox(inbox.event_id);
      if (!trigger || trigger.session_id !== agent.id) continue;
      // The first block is the exact owner text. A handback note in a later block cannot authorize anything.
      if (trigger.source === 'weixin' && (!this.deps.pilot?.() || entry.db.kind !== 'sqlite' || input.messages.length !== 1
        || consumed?.content?.[0]?.type !== 'text' || consumed.content[0].text !== inbox.payload.text
        || !(await this.deps.verdict(trigger)).admitted)) throw new Error('微信原输入或绑定未核实，不能分派。');
      events.push({ inbox, trigger, live: inbox.status === 'admitted' });
    }
    return events.length ? { turn: input.turn, events } : null;
  }

  /** `pa24_route`: the message's items as first read (once), then decisions on them, each on its own; and what
   * came of the authorizations the owner withdraws in it, each on its own too. */
  async route(args: { items?: RouteItemInput[]; decisions?: RouteDecisionInput[]; revokes?: RouteRevokeInput[] }, turn: RoutedTurn): Promise<{ items?: unknown[]; results?: RouteResult[]; revokes?: RevokeResult[]; receipt?: string | null; error?: string }> {
    const event = this.oneEvent(turn), entry = this.entry()!;
    const answer: { items?: unknown[]; results?: RouteResult[]; revokes?: RevokeResult[]; receipt?: string | null; error?: string } = {};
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
      const read = this.readRequest(event);
      for (const decision of args.decisions) answer.results.push(await this.decide(event, turn, decision, read));
      answer.receipt = (await entry.receipts.ofTurn(event.inbox.event_id, turn.turn))?.text ?? null;
    }
    if (args.revokes?.length) {
      answer.revokes = [];
      for (const revoke of args.revokes) answer.revokes.push(await this.revoke(event, revoke));
    }
    return answer;
  }

  /** `pa24_delegate` inside a turn that consumed a routed owner message. It names no item itself: it accepts
   * the one item still undecided when there is exactly one, returns the originals when all are decided, and
   * otherwise hands back what has to be chosen. */
  async delegateCompat(args: DelegationArgs, agent: DshAgent, role: ReturnType<PaRuntime['roleFor']>, turn: RoutedTurn): Promise<unknown> {
    const event = this.oneEvent(turn), entry = this.entry()!, { router, repos } = entry;
    if (event.trigger.source === 'weixin') throw new Error('微信交办请用 pa24_route 按本次原话逐项分派。');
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
    const parts = await this.readRequest(event)();
    const { calendar, todoRead, writeDomain } = parts ? readForItem(parts, item.owner_intent_ref, Object.keys(checked.roleDef.actions)) : {};
    const sources = effectiveSources(this.deps.config()!);
    const domain = todoRead ? 'todo' : writeDomain;
    const restricted: ItemAccess | null = calendar ? this.calendarReadAccess(calendar, item.role, sources)
      : domain ? { readOnly: domain, writes: [], targets: {} } : null;
    const evaluation = await this.currentEvaluation(event);
    const workId = `pa24-work-${item.role}-${randomUUID()}`;
    const grant = restricted ? itemGrant(checked.roleDef, restricted, sources, restricted.targets.calendar ? await repos.sources.list() : [])
      : roleGrant(checked.roleDef);
    // The acceptance, what follows it and its line of the merged receipt are one write, as decide's are: an item
    // is never on record as accepted without them, nor left queued with its line missing and its follow-up steps
    // not made — a step that fails, or a process lost in between, leaves nothing for a later start to start or a
    // later poll to answer for. The decision is the model's to make again.
    const accepted = await entry.db.withTransaction(async tx => {
      const accepted = await router.acceptOn({
        triggerId: event.trigger.id, decisionItemId: item.decision_item_id, caller: { sessionId: event.trigger.session_id }, workItemId: workId,
        execution: { kind: 'role', ...grant, skill: null }, capabilities: grant.capabilities,
        ...(restricted && { access: 'item' as const }),
        completionCriteria: args.completionCriteria ? text(args.completionCriteria, 4000) : WORKER_PROMPTS[item.role]?.doneCriteria ?? checked.roleDef.brief,
        instruction: checked.instruction,
        item: { acceptanceRequired: args.acceptanceRequired === true, parentWorkItemId: args.parentWorkId ?? null },
      }, tx);
      const row = (await repos.workItems.get(accepted.workItemId, tx))!;
      await this.deps.delegationAdmitted(row, String(args.worker), checked.note?.id ?? null, agent.session, tx);
      await entry.receipts.recordOn(this.receiptTurn(event, evaluation, turn), { workItemId: row.id, decisionItemId: item.decision_item_id }, tx);
      // Said on the item as it waits for a start, as the direct path says of the work it queues.
      await repos.workItems.update(row.id, { progress: '排队等待 Worker' }, undefined, tx);
      return accepted;
    });
    await this.deps.accepted(accepted.workItemId);
    return { workId: accepted.workItemId, worker: args.worker, status: 'queued', message: '事项已接纳；接纳不代表完成。' };
  }

  /** The owner withdraws the authorization of one item, on their words in this message. It is no work to route:
   * nothing is pinned for it and the evaluation's time does not matter — what they withdrew stands whether or not
   * this message also asks for something. */
  private async revoke(event: RoutedEvent, raw: RouteRevokeInput): Promise<RevokeResult> {
    const quote = typeof raw.quote === 'string' ? raw.quote : '', workId = typeof raw.workId === 'string' ? raw.workId : '';
    try {
      if (!workId.trim()) throw new Error('revokes 每项要写 workId：被撤回授权的那项交办的编号，接纳时 pa24_route 返回的 workId。');
      const { router } = this.entry()!;
      const words = locateOwnerWords(event.trigger.text ?? '', raw.quote, raw.occurrence);
      const done = await router.revoke({ triggerId: event.trigger.id, caller: { sessionId: event.trigger.session_id }, workItemId: workId.trim(), words });
      return done.outcome === 'refused' ? { quote, outcome: 'refused', workId, reason: done.reason }
        : { quote, outcome: done.outcome, workId: done.workItemId, decisionId: done.decision.id, decisionItemId: done.decision.decision_item_id! };
    } catch (error) { return { quote, outcome: 'refused', workId, reason: (error as Error).message }; }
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

  /** A tool-free model read may outlive the original evaluation or its configuration. */
  private async guardInterpretation(event: RoutedEvent, timeZone: string, sources: SourceConfiguration, kind: '日程' | '待办' | '查询') {
    const evaluation = await this.currentEvaluation(event);
    const before = structuredClone(sources);
    return async () => {
      const active = await this.currentEvaluation(event);
      const config = this.deps.config();
      if (!config || (kind !== '查询' && !this.deps.pilot?.()) || active.id !== evaluation.id || config.timeZone !== timeZone
        || !isDeepStrictEqual(before, effectiveSources(config)))
        throw new Error(`分派或${kind === '日程' ? '日历' : kind === '待办' ? '清单' : '来源'}配置已变化，请重新确认本次${kind}。`);
    };
  }

  private async personalTodo(event: RoutedEvent, basis: OwnerIntentRef, timeZone: string, sources: SourceConfiguration) {
    const assertCurrent = await this.guardInterpretation(event, timeZone, sources, '待办');
    return resolvePersonalTodo(this.deps.interpretRequirement, { message: event.trigger.text ?? '', item: basis.quote,
      at: event.trigger.occurred_at, timeZone, sources }, assertCurrent);
  }

  /** What the decision says the item may touch (#350), checked before anything is accepted, for an item of
   * either executor. A write rests on the owner's own words in this message, located as an item's own words
   * are; a target is a registered source of its domain, by id or name. An executor with no platform write in a
   * domain is not granted one. */
  private async itemAccess(event: RoutedEvent, intent: OwnerIntentRef, sources: SourceConfiguration, executor: { name: string; actions: readonly string[] }, decision: RouteDecisionInput,
    items: RoutingItemRow[], read: ReturnType<RoutingTools['readRequest']>): Promise<ItemAccess> {
    if (decision.writes === undefined && decision.targets === undefined) return { writes: [], targets: {} };
    if (decision.targets !== undefined && !isRecord(decision.targets)) throw new Error('targets 须为字段映射：按业务域写来源 ID 或名称，如 {"calendar":"team-calendar"}。');
    if (decision.writes !== undefined && !Array.isArray(decision.writes)) throw new Error('writes 须为数组：每项写 domain（calendar 或 todo）和主人要求改动的那句原话 quote。');
    const targets: ItemAccess['targets'] = {};
    for (const [domain, value] of Object.entries(decision.targets ?? {})) {
      if (domain !== 'calendar' && domain !== 'todo') throw new Error(`targets 不认识业务域「${domain}」：只有 calendar 与 todo。`);
      if (typeof value !== 'string' || !value.trim()) throw new Error(`targets.${domain} 须为来源 ID 或名称。`);
      targets[domain] = selectSource(sources, domain, { sourceId: value.trim() }, false).source.id;
    }
    const writes: ItemAccess['writes'] = [];
    const pilot = this.deps.pilot?.();
    if (pilot && (decision.writes?.length ?? 0) > 1) throw new Error('每项交办只能授权一个明确动作，请分项提交。');
    for (const raw of decision.writes ?? []) {
      if (!isRecord(raw) || (raw.domain !== 'calendar' && raw.domain !== 'todo')) throw new Error('writes 每项的 domain 须为 calendar 或 todo。');
      if (!executor.actions.some(action => { const scope = workActionTarget(action); return scope?.effect === 'write' && scope.domain === raw.domain; })) {
        throw new Error(`「${executor.name}」没有 ${raw.domain} 的平台写动作，这一项无从写起。`);
      }
      try {
        const message = event.trigger.text ?? '';
        const basis = locateOwnerWords(message, raw.quote, raw.occurrence);
        if (!writeBasisInItem(message, intent, basis)) throw new Error('引用须完整落在本项原话内，不能借用另一项的文字。');
        if (pilot) {
          checkWriteWords(message, intent, basis, items);
          if (items.length > 1) {
            const parts = await read(true);
            if (!parts) throw new Error('请逐项确认每个写动作。');
            checkWritePartition(parts, items, intent, raw.domain);
          }
          const timeZone = this.deps.config()!.timeZone;
          const createTodo = raw.domain === 'todo' && raw.action === 'task_create';
          if (!createTodo && raw.action !== 'calendar_create') assertDirectCalendarWords(message.replace(/待办(事项)?[：:]/gu, '待办 '));
          if (typeof raw.action !== 'string' || !executor.actions.includes(raw.action)) throw new Error('本项须明确指定可执行的写动作 action。');
          if (raw.domain === 'todo') {
            const instruction = createTodo
              ? await this.personalTodo(event, basis, timeZone, sources)
              : todoInstruction(raw.action, basis.quote, event.trigger.occurred_at, timeZone, event.trigger.source);
            const reference = instruction.action === 'task_create' ? undefined : await this.deps.todoReference?.(event.trigger, instruction);
            const sourceId = todoSource(sources, instruction, reference);
            if (targets.todo && targets.todo !== sourceId) throw new Error('所选清单与本人指定的原待办或创建目标不符。');
            targets.todo = sourceId;
            writes.push({ domain: 'todo', basis, action: raw.action, todoInstruction: instruction, todoReference: reference });
            continue;
          }
          if (raw.domain !== 'calendar'
            || !['calendar_create', 'calendar_update', 'calendar_cancel', 'calendar_reminders'].includes(raw.action))
            throw new Error('本项须明确指定可执行的写动作 action。');
          let evidence: CalendarCreation | undefined, reference: CalendarReference | undefined;
          if (raw.action === 'calendar_create') {
            const assertCurrent = await this.guardInterpretation(event, timeZone, sources, '日程');
            evidence = await extractCalendarCreation(this.deps.interpretRequirement, message, basis.quote);
            await assertCurrent();
          } else {
            reference = await this.deps.reference?.(event.trigger);
            if (!reference) throw new Error('请引用要变更的那一场日程的回执。');
            if (targets.calendar && targets.calendar !== reference.sourceId) throw new Error('目标日历与原日程不符。');
          }
          const source = calendarSource(sources, evidence ?? reference!.sourceId, targets.calendar);
          const instruction = calendarInstruction(raw.action, basis.quote, event.trigger.occurred_at, timeZone, sources.meetingDurationMinutes, source, evidence);
          targets.calendar = source.id;
          writes.push({ domain: raw.domain, basis, action: raw.action, instruction, reference });
        } else {
          if (raw.action !== undefined) throw new Error('按动作授权仅适用于已启用的工作区。');
          writes.push({ domain: raw.domain, basis });
        }
      } catch (error) {
        if (error instanceof TodoConfirmation) throw error;
        throw new Error(`writes 的 quote 须逐字引用主人这条消息里要求改动的原话——${(error as Error).message}`);
      }
    }
    return { writes, targets };
  }

  /** The professional role an item goes to, once it is one the entry dispatches to. */
  private role(item: RoutingItemRow): WorkerRoleDefinition {
    const roleDef = this.deps.roleDefinition(item.role);
    if (!roleDef) throw new Error(`未注册的 Worker 类型：${item.role}。`);
    if (!roleDef.available) throw new Error(`「${roleDef.name}」已注册但业务能力尚未交付（${roleDef.brief}）`);
    if (!this.deps.config()?.enabledWorkers.includes(item.role)) throw new Error('此 Worker 未在配置中启用（enabledWorkers）。');
    if (item.role === 'handwriting') throw new Error('手写整理需要携带 noteId：请用 pa24_delegate 委派 handwriting。');
    return roleDef;
  }

  private async decide(event: RoutedEvent, turn: RoutedTurn, decision: RouteDecisionInput,
    read: ReturnType<RoutingTools['readRequest']>): Promise<RouteResult> {
    const quote = typeof decision.quote === 'string' ? decision.quote : '';
    try {
      const entry = this.entry()!, { router, repos } = entry;
      const id = decisionItemId(event.trigger.id, locateOwnerWords(event.trigger.text ?? '', decision.quote, decision.occurrence));
      const items = await repos.routingItems.forTrigger(event.trigger.id);
      const item = items.find(row => row.decision_item_id === id);
      if (!item) throw new Error(`「${quote}」不在这次消息的分派项清单里：先在 items 里提交，再决定。`);
      const weixin = event.trigger.source === 'weixin';
      if (weixin && (!this.deps.pilot?.() || entry.db.kind !== 'sqlite' || !['calendar', 'tasks', 'memo'].includes(item.role) || decision.read !== undefined))
        throw new Error('微信逐项分派仅支持日程、待办和备忘检索，其他操作请到电脑端办理。');
      const prior = await repos.routingDecisions.acceptedFor(event.trigger.id, id);
      if (prior) return { quote, outcome: 'repeated', workId: prior.work_item_id!, decisionId: prior.id, decisionItemId: id, mandateId: prior.mandate_id! };
      if (decision.note != null && wordCount(String(decision.note)) > ROUTE_NOTE_WORDS) {
        throw new Error(`路由注记最多 ${ROUTE_NOTE_WORDS} 词（现为 ${wordCount(String(decision.note))} 词），请删短；只写路由事实或主人点名的约束。`);
      }
      // An item read as a managed business Skill is decided with the Skill's name and its parameters; for a
      // professional role those two fields have no meaning and are not quietly ignored.
      const skill = item.role === 'skill';
      if (skill && (typeof decision.skill !== 'string' || !decision.skill.trim())) throw new Error('这一项交给受管业务 Skill：请在决定里用 skill 写明业务 Skill 的名字。');
      if (!skill && (decision.skill !== undefined || decision.parameters !== undefined)) throw new Error(`这一项分派给专业 Worker「${item.role}」：skill 和 parameters 只用于 role 为 skill 的分派项。`);
      if (skill && decision.parameters !== undefined && !isRecord(decision.parameters)) throw new Error('parameters 须为字段映射。');
      const roleDef = skill ? null : this.role(item);
      if (decision.read !== undefined && (entry.db.kind !== 'sqlite' || item.role !== 'calendar'
        || !Object.hasOwn(roleDef!.actions, 'accepted_item_evidence') || decision.writes !== undefined || decision.targets !== undefined)) {
        throw new Error('核对采纳项仅限 SQLite 逐项分派入口的 calendar，不能同时指定写入或其他来源。');
      }
      // The managed business Skill as the run module checked it. What it declares stands to its item as a
      // professional role's actions do: narrowed to the item, for either executor (#350).
      const dispatch = skill ? await this.deps.skillDispatch(String(decision.skill).trim(), decision.parameters, event.trigger.session_id) : null;
      const executor = roleDef ? { name: roleDef.name, actions: Object.keys(roleDef.actions) }
        : { name: String(decision.skill).trim(), actions: dispatch!.capabilities.map(capability => capability.name) };
      const pilotWrite = this.deps.pilot?.() && Array.isArray(decision.writes) && decision.writes.length;
      const parts = pilotWrite ? undefined : await read();
      const { calendar, planRead, todoRead, writeDomain } = parts ? readForItem(parts, item.owner_intent_ref, executor.actions, decision.read) : {};
      const sources = effectiveSources(this.deps.config()!);
      const access: ItemAccess = calendar ? this.calendarReadAccess(calendar, item.role, sources, decision)
        : await this.itemAccess(event, item.owner_intent_ref, sources, executor, decision, items, read);
      if (todoRead) {
        if (access.writes.length || access.targets.calendar || !['tasks', 'skill'].includes(item.role))
          throw new Error('待办查询只可读取指定清单，不能申请其他操作。');
        access.readOnly = 'todo';
      }
      if (writeDomain && access.writes.some(write => write.domain !== writeDomain))
        throw new Error('写入的业务类型与本人原话不一致。');
      if (typeof decision.line !== 'string' || !decision.line.trim()) throw new Error('接纳需要一行回执（line）：用一句话说明将为这件事做什么。');
      const line = decision.line.trim();
      const evaluation = await this.currentEvaluation(event);
      const workId = `pa24-work-${item.role}-${randomUUID()}`;
      const preview = await entry.receipts.preview(this.receiptTurn(event, evaluation, turn), workId, line);
      if (!preview.withinLimit) throw new Error(`合并接纳回执最多 ${preview.limit} 词（加上这一行是 ${preview.words} 词），请把各行删短。`);
      // What the acceptance fixes: the role's grant narrowed to this item, or the Skill's declared actions narrowed to it.
      const registrations = access.writes.length || Object.keys(access.targets).length ? await repos.sources.list() : [];
      const grant = roleDef ? itemGrant(roleDef, access, sources, registrations) : null;
      if (weixin && grant) {
        grant.tools = grant.tools.filter(tool => ROLE_TOOLS.worker!.includes(tool));
        grant.capabilities = grant.capabilities.filter(capability => weixinCapability(item.role, capability));
        if (!grant.capabilities.length || access.writes.some(write => !grant.capabilities.some(row => row.name === write.action)))
          throw new Error('微信交办不支持这项操作，请在电脑端核对。');
      }
      // The acceptance and its line of the merged receipt are one write: an item is never on record as accepted
      // without its line, nor answered as refused with the work already made.
      const accepted = await entry.db.withTransaction(async tx => {
        if (planRead) {
          grant!.tools = [...evidenceTools];
          grant!.capabilities = [await pinAcceptedItems(repos, event.trigger, this.deps.config()!, planRead)];
        }
        const accepted = await router.acceptOn({
          triggerId: event.trigger.id, decisionItemId: id, caller: { sessionId: event.trigger.session_id }, workItemId: workId,
          execution: dispatch?.execution ?? { kind: 'role', ...grant!, skill: null }, capabilities: grant?.capabilities ?? itemCapabilities(dispatch!.capabilities, access, sources, registrations),
          completionCriteria: planRead ? PLAN_ITEM_CRITERIA : dispatch?.completionCriteria ?? WORKER_PROMPTS[item.role]?.doneCriteria ?? roleDef!.brief,
          routeNote: decision.note == null ? undefined : String(decision.note).trim() || undefined,
          access: 'item' as const,
        }, tx);
        await entry.receipts.recordOn(this.receiptTurn(event, evaluation, turn), { workItemId: accepted.workItemId, decisionItemId: id, line }, tx);
        return accepted;
      });
      await this.deps.accepted(accepted.workItemId);
      return { quote, outcome: 'accepted', workId: accepted.workItemId, decisionId: accepted.decision.id, decisionItemId: id, mandateId: accepted.mandateId };
    } catch (error) {
      return { quote, outcome: 'refused', reason: (error as Error).message };
    }
  }
}

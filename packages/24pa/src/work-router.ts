import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { PaDb, PaQueryer } from './db.js';
import { isPilotPolicy, weixinGrantAllowed } from './routed-authority.js';
import type { Repos } from './repo/index.js';
import type { RoutingEvalRow, RoutingEvaluation, RoutingItem, RoutingItemRow } from './repo/routing-eval.js';
import { decisionItemId, type OwnerIntentRef } from './work-authorization.js';
import type { RoutingDecisionRow } from './repo/routing-decision.js';
import type { CapabilityGrant, SkillRef, WorkMandate } from './repo/work-mandate.js';
import type { SkillRunAdmission } from './repo/skill-run.js';
import type { TriggerEventRow, TriggerRegistration } from './repo/trigger-event.js';
import type { WorkItemRow } from './repo/work.js';
import type { ResolvedTaskSkill } from './skills.js';
import type { WeixinIdentity } from './weixin-protocol.js';
import { weixinRevocationTarget } from './weixin-reference.js';
import { taskPlanFingerprint } from './task-plan-access.js';
import { skillHash } from './skill-package.js';
import { actionGrants } from './roles.js';

/** The entry's answer when an acceptance re-checks admission: whether it still admits, and the policy it runs under. */
export interface AdmissionVerdict { admitted: boolean; reason?: string; policyVersion: string }

/** Who executes an accepted item. A professional role runs as a Worker; a managed business Skill runs on the
 * work item as a Skill run, pinned to one version with its parameters. */
export type AcceptedExecution =
  | { kind: 'role'; personaHash: string; tools: string[]; skill: SkillRef | null }
  | { kind: 'skill'; skill: SkillRef & { parameters: Record<string, unknown> }; admission: Omit<SkillRunAdmission, 'request_id' | 'request_hash' | 'workItemId'> };

/** A managed business Skill a routing decision sends an item to, as the Skill run module prepared it: the
 * execution the acceptance fixes, and what the Skill's declaration grants. */
export interface SkillDispatch {
  execution: Extract<AcceptedExecution, { kind: 'skill' }>;
  capabilities: CapabilityGrant[];
  completionCriteria: string;
}

/** Only the message entry can select a named business Skill and grant the declared capabilities. */
export async function prepareSkillDispatch(repos: Repos<'skills'>, name: string, parameters: unknown, sessionId: string,
  checkAllowed: () => void, prepare: (entryId: string, parameters: unknown, sourceSessionId: string) => Promise<SkillDispatch['execution']['admission']>,
): Promise<SkillDispatch> {
  const entry = await repos.skills.byName(name);
  if (!entry) throw new Error(`业务 Skill「${name}」不在24私助的 Skill 目录里：消息入口只分派已登记的业务 Skill。`);
  checkAllowed();
  const active = entry.active_version ? await repos.skills.version(entry.active_version) : null;
  const declared = active?.definition?.metadata as { track?: unknown; pa24?: { mode?: unknown } } | undefined;
  if (declared?.track === 'template') throw new Error(`「${entry.display_name}」是确定性模板，不经消息入口分派。`);
  if (declared?.pa24?.mode === 'local') throw new Error(`「${entry.display_name}」是本地编程 Skill，不经消息入口分派。`);
  const admission = await prepare(entry.id, parameters, sessionId), { snapshot } = admission, contract = snapshot.contract;
  if (admission.mode !== 'business' || contract?.mode !== 'business') throw new Error('业务 Skill 的执行范围已变化，请重新检查。');
  return {
    execution: { kind: 'skill', skill: { id: admission.skill_id, versionId: admission.version_id,
      packageHash: snapshot.package.hash, parameters: snapshot.parameters }, admission },
    capabilities: actionGrants(contract.actions ?? []), completionCriteria: contract.completionCriteria,
  };
}

/** What the routing code has fixed for one item when it accepts it as new work. */
export interface Acceptance {
  triggerId: string;
  decisionItemId: string;
  /** The entry session asking. It must be the session that received the event and evaluated it. */
  caller: { sessionId: string };
  execution: AcceptedExecution;
  capabilities: CapabilityGrant[];
  completionCriteria: string;
  /** A bounded routing fact for the executor, never a restatement of the owner's words. */
  routeNote?: string;
  /** That `capabilities` were fixed to this item by what the owner's words asked (#350), not taken from the
   * role or Skill definition whole. Recorded on the mandate; the check before each business action reads it. */
  access?: 'item';
  /** The work item's id, where the caller fixed one before accepting (the receipt names it). */
  workItemId?: string;
  /** The work item's own instruction, kept whole beside the owner's words. The compatibility tool passes
   * its full text; by default the item's words are its instruction. */
  instruction?: string;
  /** What else the work item carries: the compatibility tool's own fields. */
  item?: { skill?: string | null; skill_definition?: ResolvedTaskSkill | null; acceptanceRequired?: boolean; parentWorkItemId?: string | null };
}

export interface AcceptedWork {
  repeated: boolean;
  decision: RoutingDecisionRow;
  workItemId: string;
  mandateId: string;
  /** The run intent saved with the acceptance: a Worker's first input waiting at the work item, or the Skill run waiting to start. */
  run: { kind: 'worker'; inputId: string } | { kind: 'skill'; runId: string };
}

export type EvaluationOpening = { opened: true; eval: RoutingEvalRow } | { opened: false; waiting: true; active: string };

/** What the owner's withdrawal of one item's authorization came to. */
export type Revocation =
  | { outcome: 'revoked' | 'repeated'; decision: RoutingDecisionRow; workItemId: string; mandateId: string }
  | { outcome: 'refused'; reason: string };

/** How an evaluation that ran out of time ended. */
export type EvaluationExpiry =
  | { outcome: 'requeued'; eval: RoutingEvalRow; /** Where in the row of consecutive expiries this one is. */ expiries: number }
  | { outcome: 'decided'; eval: RoutingEvalRow }
  | { outcome: 'unavailable'; eval: RoutingEvalRow; decision: RoutingDecisionRow };

/** How many times in a row an event is handed back to the Lead after its evaluation ran out of time. */
const MAX_REARRANGEMENTS = 2;
/** How long the Lead has, once its turn has taken an event, to decide what the event's items are. An
 * execution parameter, so it is not part of the policy version. */
export const DEFAULT_EVALUATION_TIMEOUT_MS = 120_000;

const short = (value: string) => value.slice(0, 24);
const toItem = (row: RoutingItemRow): RoutingItem => ({ id: row.decision_item_id, role: row.role, title: row.title, ownerIntentRef: row.owner_intent_ref });
const sameList = (left: string[], right: string[]) => JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());

/** Why one piece of work is allowed: Trigger dedup, the pinned item list, Decisions and Mandates.
 * How a Run is safely formed and started is RunAdmission's. */
export class WorkRouter {
  constructor(private readonly deps: {
    db: PaDb; repos: Repos; verify: (trigger: TriggerEventRow) => Promise<AdmissionVerdict>; evaluationTimeoutMs?: number;
    /** The policy now in force, for a decision that is not made under an evaluation. */
    policyVersion: () => string;
  }) {}

  /** Registers one source event once, before anything is decided about it. */
  receive(input: TriggerRegistration): Promise<{ trigger: TriggerEventRow; repeated: boolean }> {
    return this.deps.db.withTransaction(tx => this.deps.repos.triggerEvents.register(input, tx));
  }

  /** Hands one registered event to the Lead for evaluation. The entry conversation evaluates one batch
   * at a time: while another evaluation of the same route is active, the event waits. */
  openEvaluation(input: { triggerId: string; leadSessionId: string; policyVersion: string }): Promise<EvaluationOpening> {
    return this.deps.db.withTransaction(async tx => {
      const { triggerEvents, routingEvals } = this.deps.repos;
      const trigger = await triggerEvents.get(input.triggerId, tx);
      if (!trigger) throw new Error('事件尚未登记，不能评估。');
      if (trigger.session_id !== input.leadSessionId) throw new Error('本次评估不属于该事件的发起入口。');
      const active = await routingEvals.activeForKey(trigger.route_key, tx);
      if (active) return { opened: false, waiting: true, active: active.id };
      const seq = (await routingEvals.forTrigger(trigger.id, tx)).length + 1;
      const evaluation = await routingEvals.open({
        id: `eval-${short(taskPlanFingerprint([trigger.id, seq]))}`, trigger_id: trigger.id, seq, route_key: trigger.route_key,
        lead_session_id: input.leadSessionId, policy_version: input.policyVersion,
      }, tx);
      return { opened: true, eval: evaluation };
    });
  }

  /** Fixes what an event was read as. Every item must point at the owner's exact words in that event. The
   * first list is pinned in the order given; a later evaluation proposing the same items gets it back as pinned. */
  pinItems(input: { evalId: string; items: RoutingEvaluation['items'] }): Promise<RoutingItem[]> {
    return this.deps.db.withTransaction(async tx => {
      const { routingEvals, routingItems, triggerEvents } = this.deps.repos;
      const evaluation = await routingEvals.get(input.evalId, tx);
      if (!evaluation || evaluation.status !== 'active') throw new Error('这次评估已经结束，不能再提交分派项。');
      const trigger = (await triggerEvents.get(evaluation.trigger_id, tx))!;
      const pinned = (await routingItems.forTrigger(trigger.id, tx)).map(toItem);
      if (pinned.length) {
        if (!sameList(pinned.map(item => item.id), input.items.map(item => decisionItemId(trigger.id, item.ownerIntentRef)))) {
          throw new Error('重评与首次评估的分派项清单不一致；请沿用原清单。');
        }
        return pinned;
      }
      const text = trigger.text ?? '';
      const items: RoutingItem[] = input.items.map(item => {
        const { quote, start, end } = item.ownerIntentRef;
        if (item.triggerId !== trigger.id || !Number.isInteger(start) || !Number.isInteger(end) || text.slice(start, end) !== quote) {
          throw new Error(`分派项「${item.title}」没有准确指向主人原话。`);
        }
        return { id: decisionItemId(trigger.id, item.ownerIntentRef), role: item.role, title: item.title, ownerIntentRef: item.ownerIntentRef };
      });
      if (new Set(items.map(item => item.id)).size !== items.length) throw new Error('同一事件里有两个分派项指向同一段原话；每项至多一份稳定身份。');
      return (await routingItems.pin(trigger.id, evaluation.id, items, tx)).map(toItem);
    });
  }

  /** The Lead's turn has taken the event: the evaluation's time starts here. An evaluation still queued
   * has no deadline. Null when the evaluation is closed or its time had already started. */
  markDelivered(evalId: string, at: Date): Promise<RoutingEvalRow | null> {
    return this.deps.db.withTransaction(tx => this.deps.repos.routingEvals.deliver(evalId, at,
      new Date(at.getTime() + (this.deps.evaluationTimeoutMs ?? DEFAULT_EVALUATION_TIMEOUT_MS)), tx));
  }

  /** Evaluations in progress whose time has run out. */
  overdue(now: Date): Promise<RoutingEvalRow[]> {
    return this.deps.db.withTransaction(tx => this.deps.repos.routingEvals.overdue(now, tx));
  }

  /** Ends an evaluation. Its decisions stand; an item left undecided can be decided by a later evaluation. */
  closeEvaluation(evalId: string, reason: string): Promise<RoutingEvalRow | null> {
    return this.deps.db.withTransaction(tx => this.deps.repos.routingEvals.close(evalId, reason, tx));
  }

  /** Ends an evaluation that ran out of time. An item still without a decision is what keeps the event
   * alive: the event goes back to the waiting list, at most twice in a row. A third expiry in a row leaves
   * it waiting for the owner instead, and it is not handed to the Lead again by itself. */
  expireEvaluation(evalId: string): Promise<EvaluationExpiry | null> {
    return this.deps.db.withTransaction(async tx => {
      const { routingEvals, routingDecisions, routingItems } = this.deps.repos;
      const evaluation = await routingEvals.get(evalId, tx);
      if (!evaluation || evaluation.status !== 'active') return null;
      const trigger = await this.deps.repos.triggerEvents.get(evaluation.trigger_id, tx);
      if (trigger && await this.deps.repos.triggerEvents.hasDirectWeixinWork(trigger, tx))
        return { outcome: 'decided', eval: (await routingEvals.close(evalId, 'answered', tx))! };
      const items = await routingItems.forTrigger(evaluation.trigger_id, tx);
      let undecided = 0;
      for (const item of items) if (!(await routingDecisions.acceptedFor(evaluation.trigger_id, item.decision_item_id, tx))) undecided += 1;
      if (items.length && !undecided) return { outcome: 'decided', eval: (await routingEvals.close(evalId, 'decided', tx))! };

      // The WeChat host already took this input. Recover its own durable
      // turn or receipt, even if no item had been accepted before expiry.
      if (trigger?.source === 'weixin') return { outcome: 'decided', eval: (await routingEvals.close(evalId, 'interrupted', tx))! };

      // Expired evaluations directly before this one, counted back to the nearest one that ended otherwise.
      const earlier = (await routingEvals.forTrigger(evaluation.trigger_id, tx)).filter(row => row.seq < evaluation.seq);
      let expiries = 0;
      for (let index = earlier.length - 1; index >= 0 && earlier[index]!.reason === 'expired'; index -= 1) expiries += 1;
      expiries += 1;
      if (expiries <= MAX_REARRANGEMENTS) return { outcome: 'requeued', expiries, eval: (await routingEvals.close(evalId, 'expired', tx))! };
      const closed = (await routingEvals.close(evalId, 'evaluations_expired', tx))!;
      return { outcome: 'unavailable', eval: closed, decision: await this.unavailable(closed, 'evaluations_expired', tx) };
    });
  }

  /** Ends an evaluation because the policy it runs under is no longer the one in force. The event goes back
   * to the waiting list and is evaluated again under the current policy; what was decided stands. */
  supersedeEvaluation(evalId: string, reason: 'policy_changed'): Promise<{ eval: RoutingEvalRow; decision: RoutingDecisionRow } | null> {
    return this.deps.db.withTransaction(async tx => {
      const closed = await this.deps.repos.routingEvals.close(evalId, reason, tx);
      return closed ? { eval: closed, decision: await this.unavailable(closed, reason, tx) } : null;
    });
  }

  /** Events of one entry conversation waiting to be handed to the Lead, oldest first. */
  due(routeKey: string): Promise<string[]> {
    return this.deps.db.withTransaction(tx => this.deps.repos.triggerEvents.waiting(routeKey, tx));
  }

  /** Accepts one item of one trigger as new work, in a transaction of its own. An item already accepted
   * returns its original decision and work item; the other items of the trigger are not touched either way. */
  accept(input: Acceptance): Promise<AcceptedWork> {
    return this.deps.db.withTransaction(tx => this.acceptOn(input, tx));
  }

  /** `accept` in a transaction the caller owns: whatever else is to stand or fall with the acceptance is
   *  written with it, in that transaction. */
  async acceptOn(input: Acceptance, tx: PaQueryer): Promise<AcceptedWork> {
    const { triggerEvents, routingEvals, routingDecisions, routingItems } = this.deps.repos;
    const trigger = await triggerEvents.get(input.triggerId, tx);
    if (!trigger) throw new Error('事件尚未登记，不能接纳。');
    if (trigger.session_id !== input.caller.sessionId) throw new Error('本次调用不属于该事件的发起入口，不能取得它的决定和交办。');
    const prior = await routingDecisions.acceptedFor(input.triggerId, input.decisionItemId, tx);
    if (prior) return this.accepted(prior, tx);

    const evaluation = await routingEvals.activeForTrigger(input.triggerId, tx);
    if (!evaluation) throw new Error('该事件当前没有进行中的评估，不能接纳。');
    const item = (await routingItems.forTrigger(input.triggerId, tx)).find(candidate => candidate.decision_item_id === input.decisionItemId);
    if (!item) throw new Error('分派项不在该事件的首次评估清单里。');
    const verdict = await this.deps.verify(trigger);
    if (!verdict.admitted) throw new Error(`发起入口当前不接纳这项工作：${verdict.reason ?? '未说明原因'}`);
    const execution = this.executionOf(input, item.role);
    if (trigger.source === 'weixin' && (this.deps.db.kind !== 'sqlite' || !isPilotPolicy(verdict.policyVersion)
      || !weixinGrantAllowed(item.role, input.access, execution, input.capabilities))) throw new Error('微信入口只接受已核验的逐项业务授权。');
    if (verdict.policyVersion !== evaluation.policy_version) throw new Error('分派策略已变化，请重新评估后再接纳。');

    const { workItems, workMandates, triggerDispositions, workInputs, skillRuns } = this.deps.repos;
    const decisionId = `decision-${short(taskPlanFingerprint([input.triggerId, input.decisionItemId, 'accept']))}`;
    const mandateId = `mandate-${short(taskPlanFingerprint([decisionId]))}`;
    const skill = input.execution.kind === 'skill';
    const workItemId = input.workItemId ?? (skill ? `pa24-work-skill-${randomUUID()}` : `pa24-work-${item.role}-${randomUUID()}`);
    const now = new Date().toISOString(), delivery = this.deliveryOf(trigger);
    const generation = trigger.binding_generation ? { generation: trigger.binding_generation } : {};
    const decision = await routingDecisions.record({
      id: decisionId, trigger_id: input.triggerId, decision_item_id: input.decisionItemId, eval_id: evaluation.id,
      policy_version: evaluation.policy_version, kind: 'accept', reason_code: 'accepted', work_item_id: workItemId, mandate_id: mandateId, route_note: input.routeNote ?? null,
    }, tx);
    await workItems.dispatchOn(tx, {
      id: workItemId, title: item.title, role: skill ? 'skill' : item.role, instruction: input.instruction ?? item.owner_intent_ref.quote, owner_input: this.ownerInputOf(trigger),
      completion_criteria: input.completionCriteria, origin: trigger.source, parent_session_id: trigger.session_id, child_session_id: workItemId,
      delivery: delivery.delivery, delivery_target: delivery.delivery_target, status: 'queued',
      skill: input.item?.skill ?? null, skill_definition: input.item?.skill_definition ?? null,
      acceptance_required: input.item?.acceptanceRequired === true, parent_work_item_id: input.item?.parentWorkItemId ?? null,
    }, { decisionId, mandateId, mode: skill ? 'skill' : 'worker' });
    await workMandates.record({
      id: mandateId, workItemId, decisionId, policyVersion: evaluation.policy_version, strength: 'explicit',
      source: { kind: trigger.source, identityKey: trigger.source_identity, ...generation, sessionId: trigger.session_id },
      ownerEvidence: { triggerIds: [trigger.id], ownerIntentRef: item.owner_intent_ref, instructionDigest: skillHash(trigger.text ?? ''), confirmedAt: now },
      execution,
      capabilities: input.capabilities, ...(input.access ? { access: input.access } : {}),
      delivery: { target: trigger.reply_target, identityKey: trigger.source_identity, ...generation },
      createdAt: now,
    }, tx);
    await triggerDispositions.record({
      id: `disposition-${short(taskPlanFingerprint([decisionId, 'decision']))}`, trigger_id: input.triggerId, decision_item_id: input.decisionItemId,
      kind: 'decision', decision_id: decisionId, work_item_id: workItemId,
    }, tx);

    // The run intent joins the same transaction: a failure here leaves none of the above behind.
    if (input.execution.kind !== 'skill') {
      const first = await workInputs.prepare({ id: randomUUID(), workItemId, decisionId, mandateId }, tx);
      return { repeated: false, decision, workItemId, mandateId, run: { kind: 'worker', inputId: first.id } };
    }
    const run = await skillRuns.admitOn({
      ...input.execution.admission, request_id: `dispatch:${decisionId}`, workItemId, trial: false,
      request_hash: taskPlanFingerprint([input.execution.skill, input.execution.admission]),
    }, tx);
    return { repeated: false, decision, workItemId, mandateId, run: { kind: 'skill', runId: run.id } };
  }

  /** Withdraws the authorization of one accepted item on the owner's words, in a transaction of its own. The
   * decision and the item's state commit together; the authorization snapshot itself is never touched. The run
   * is not stopped: from now on the item's business actions are refused, and what it already sent for is settled
   * by its own receipt. Refused, and nothing written, for work the entry did not accept — it has no authorization
   * to withdraw — and when the one withdrawing is not the one who granted. */
  revoke(input: { triggerId: string; caller: { sessionId: string }; workItemId: string; words: OwnerIntentRef }): Promise<Revocation> {
    return this.deps.db.withTransaction(async tx => {
      const { triggerEvents, routingEvals, routingDecisions, workItems, workMandates } = this.deps.repos;
      const trigger = await triggerEvents.get(input.triggerId, tx);
      if (!trigger) throw new Error('事件尚未登记，不能撤回授权。');
      if (trigger.session_id !== input.caller.sessionId) throw new Error('本次调用不属于该事件的发起入口，不能撤回授权。');
      const { quote, start, end } = input.words;
      if (!Number.isInteger(start) || !Number.isInteger(end) || (trigger.text ?? '').slice(start, end) !== quote) {
        throw new Error(`撤回授权须逐字引用主人这条消息里的原话：「${quote}」不在其中。`);
      }
      if (trigger.source === 'weixin') {
        if (quote !== trigger.text || weixinRevocationTarget(quote) !== input.workItemId
          || !(await this.deps.verify(trigger)).admitted || (await this.deps.repos.inbox.get(trigger.origin_event_id))?.payload?.replyTo !== null)
          return { outcome: 'refused', reason: '请单独发送“撤回 交办编号 的授权”，写明本次绑定下的一个完整编号。' };
      }
      const work = await workItems.get(input.workItemId, tx);
      // Never disclose another channel's or generation's title in a refusal.
      if ((work?.origin === 'weixin' || trigger.source === 'weixin') && (!work || work.origin !== trigger.source
        || work.parent_session_id !== trigger.session_id || work.delivery !== 'weixin' || !isDeepStrictEqual(work.delivery_target, trigger.reply_target)))
        return { outcome: 'refused', reason: '当前入口无法核对该交办的授权，请检查原入口及编号。' };
      if (!work) return { outcome: 'refused', reason: `没有这项交办：${input.workItemId}。` };
      if (!work.decision_id || !work.mandate_id) {
        return { outcome: 'refused', reason: `「${work.title}」不是经分派接纳的交办，没有可撤回的授权快照；要停下它请用 pa24_jobs 停止。` };
      }
      const mandate = await workMandates.forWork(work.id, tx);
      if (!mandate) {
        return { outcome: 'refused', reason: `数据异常：「${work.title}」经分派接纳，却找不到授权快照；它的业务动作本就一律拒绝，没有可撤回的授权。请向主人说明。` };
      }
      const source = mandate.snapshot.source;
      if (source.kind !== trigger.source || source.identityKey !== trigger.source_identity || source.generation !== (trigger.binding_generation ?? undefined)
        || (trigger.source === 'weixin' && (source.sessionId !== trigger.session_id || mandate.snapshot.delivery.generation !== trigger.binding_generation
          || !isDeepStrictEqual(mandate.snapshot.delivery.target, trigger.reply_target)))) {
        return { outcome: 'refused', reason: '该交办的授权来自另一个身份或绑定，这条消息不能撤回它。' };
      }
      const repeated = (decision: RoutingDecisionRow): Revocation => ({ outcome: 'repeated', decision, workItemId: work.id, mandateId: work.mandate_id! });
      const decisionItemIdOf = decisionItemId(trigger.id, input.words);
      const decisionId = `decision-${short(taskPlanFingerprint([trigger.id, decisionItemIdOf, 'revoke']))}`;
      const prior = await routingDecisions.get(decisionId, tx);
      if (prior) return repeated(prior);
      // Withdrawn on another of the owner's messages: that first decision is the one to return.
      const first = work.mandate_state === 'revoked' ? (await routingDecisions.aboutWork(work.id, tx)).find(row => row.kind === 'revoke') : null;
      if (first) return repeated(first);
      const evaluation = await routingEvals.activeForTrigger(trigger.id, tx);
      const decision = await routingDecisions.record({
        id: decisionId, trigger_id: trigger.id, decision_item_id: decisionItemIdOf, eval_id: evaluation?.id ?? null,
        policy_version: this.deps.policyVersion(), kind: 'revoke', reason_code: 'owner_revoked', work_item_id: work.id, mandate_id: work.mandate_id, route_note: quote,
      }, tx);
      await workItems.setMandateState(tx, work.id, 'revoked');
      return { outcome: 'revoked', decision, workItemId: work.id, mandateId: work.mandate_id };
    });
  }

  /** The original records of an item that was accepted before. */
  private async accepted(decision: RoutingDecisionRow, tx: PaQueryer): Promise<AcceptedWork> {
    const work = (await this.deps.repos.workItems.get(decision.work_item_id!))!;
    const run = work.execution_mode === 'skill'
      ? { kind: 'skill' as const, runId: work.active_skill_run_id! }
      : { kind: 'worker' as const, inputId: (await this.deps.repos.workInputs.forWork(work.id, tx))[0]!.id };
    return { repeated: true, decision, workItemId: work.id, mandateId: decision.mandate_id!, run };
  }

  /** The record that an evaluation ended without a valid decision, for the evaluation as a whole. */
  private unavailable(evaluation: RoutingEvalRow, reason: string, tx: PaQueryer): Promise<RoutingDecisionRow> {
    return this.deps.repos.routingDecisions.record({
      id: `decision-${short(taskPlanFingerprint([evaluation.id, 'unavailable']))}`, trigger_id: evaluation.trigger_id, decision_item_id: null,
      eval_id: evaluation.id, policy_version: evaluation.policy_version, kind: 'unavailable', reason_code: reason, work_item_id: null, mandate_id: null, route_note: null,
    }, tx);
  }

  /** What the mandate pins: the role's responsibilities and tools, or the Skill's version and parameters. */
  private executionOf(input: Acceptance, role: string): WorkMandate['execution'] {
    const execution = input.execution;
    return execution.kind === 'role'
      ? { kind: 'role', role, personaHash: execution.personaHash, tools: execution.tools, skill: execution.skill ?? null, completionCriteria: input.completionCriteria }
      : { kind: 'skill', skill: execution.skill, completionCriteria: input.completionCriteria };
  }

  /** Results go back to the entry and receiving identity fixed when the event arrived, nowhere else. */
  private deliveryOf(trigger: TriggerEventRow): Pick<WorkItemRow, 'delivery' | 'delivery_target'> {
    if (trigger.reply_target == null) throw new Error('事件没有固定的结果投递目标，不能接纳。');
    return trigger.source === 'weixin'
      ? { delivery: 'weixin', delivery_target: trigger.reply_target as WeixinIdentity }
      : { delivery: String(trigger.reply_target), delivery_target: null };
  }

  /** The owner's words this work rests on, readable from the work item itself. */
  private ownerInputOf(trigger: TriggerEventRow): NonNullable<WorkItemRow['owner_input']> {
    return { kind: trigger.source, sourceId: trigger.origin_event_id,
      ...(trigger.source === 'weixin' && { remoteIdentity: trigger.reply_target as WeixinIdentity }),
      messages: trigger.text ? [{ id: trigger.origin_event_id, text: trigger.text }] : [] };
  }
}

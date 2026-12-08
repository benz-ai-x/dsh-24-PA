import { randomUUID } from 'node:crypto';
import type { PaDb, PaQueryer } from './db.js';
import type { Repos } from './repo/index.js';
import { decisionItemId, type RoutingEvalRow, type RoutingEvaluation, type RoutingItem } from './repo/routing-eval.js';
import type { RoutingDecisionRow } from './repo/routing-decision.js';
import type { CapabilityGrant, SkillRef, WorkMandate } from './repo/work-mandate.js';
import type { SkillRunAdmission } from './repo/skill-run.js';
import type { TriggerEventRow, TriggerRegistration } from './repo/trigger-event.js';
import type { WorkItemRow } from './repo/work.js';
import type { WeixinIdentity } from './weixin-protocol.js';
import { taskPlanFingerprint } from './task-plan-access.js';
import { skillHash } from './skill-package.js';

/** The entry's answer when an acceptance re-checks admission: whether it still admits, and the policy it runs under. */
export interface AdmissionVerdict { admitted: boolean; reason?: string; policyVersion: string }

/** Who executes an accepted item. A professional role runs as a Worker; a managed business Skill runs on the
 * work item as a Skill run, pinned to one version with its parameters. */
export type AcceptedExecution =
  | { kind: 'role'; personaHash: string; tools: string[]; skill: SkillRef | null }
  | { kind: 'skill'; skill: SkillRef & { parameters: Record<string, unknown> }; admission: Omit<SkillRunAdmission, 'request_id' | 'request_hash' | 'workItemId'> };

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
}

export interface AcceptedWork {
  repeated: boolean;
  decision: RoutingDecisionRow;
  workItemId: string;
  mandateId: string;
  /** The run intent saved with the acceptance: a Worker's first input waiting at the work item, or the Skill run waiting to start. */
  run: { kind: 'worker'; inputId: string } | { kind: 'skill'; runId: string };
}

const short = (value: string) => value.slice(0, 24);

/** Why one piece of work is allowed: Trigger dedup, the pinned item list, Decisions and Mandates.
 * How a Run is safely formed and started is RunAdmission's. */
export class WorkRouter {
  constructor(private readonly deps: { db: PaDb; repos: Repos; verify: (trigger: TriggerEventRow) => Promise<AdmissionVerdict> }) {}

  /** Registers one source event once, before anything is decided about it. */
  receive(input: TriggerRegistration): Promise<{ trigger: TriggerEventRow; repeated: boolean }> {
    return this.deps.db.withTransaction(tx => this.deps.repos.triggerEvents.register(input, tx));
  }

  /** Saves the first evaluation of an event. Every item must point at the owner's exact words in that event. */
  evaluate(input: RoutingEvaluation): Promise<{ eval: RoutingEvalRow; repeated: boolean }> {
    return this.deps.db.withTransaction(async tx => {
      const trigger = await this.deps.repos.triggerEvents.get(input.triggerId, tx);
      if (!trigger) throw new Error('事件尚未登记，不能评估。');
      const text = trigger.text ?? '';
      const items: RoutingItem[] = input.items.map(item => {
        const { quote, start, end } = item.ownerIntentRef;
        if (item.triggerId !== input.triggerId || !Number.isInteger(start) || !Number.isInteger(end) || text.slice(start, end) !== quote) {
          throw new Error(`分派项「${item.title}」没有准确指向主人原话。`);
        }
        return { id: decisionItemId(input.triggerId, item.ownerIntentRef), role: item.role, title: item.title, ownerIntentRef: item.ownerIntentRef };
      });
      if (new Set(items.map(item => item.id)).size !== items.length) throw new Error('同一事件里有两个分派项指向同一段原话；每项至多一份稳定身份。');
      return this.deps.repos.routingEvals.save({ ...input, items }, tx);
    });
  }

  /** Accepts one item of one trigger as new work, in a transaction of its own. An item already accepted
   * returns its original decision and work item; the other items of the trigger are not touched either way. */
  accept(input: Acceptance): Promise<AcceptedWork> {
    return this.deps.db.withTransaction(async tx => {
      const { triggerEvents, routingEvals, routingDecisions } = this.deps.repos;
      const trigger = await triggerEvents.get(input.triggerId, tx);
      const evaluation = await routingEvals.forTrigger(input.triggerId, tx);
      if (!trigger || !evaluation) throw new Error('事件尚未登记或尚未评估，不能接纳。');
      if (trigger.session_id !== input.caller.sessionId || evaluation.lead_session_id !== input.caller.sessionId) {
        throw new Error('本次调用不属于该事件的发起入口，不能取得它的决定和交办。');
      }
      const item = evaluation.items.find(candidate => candidate.id === input.decisionItemId);
      if (!item) throw new Error('分派项不在该事件的首次评估清单里。');
      const prior = await routingDecisions.acceptedFor(input.triggerId, input.decisionItemId, tx);
      if (prior) return this.accepted(prior, tx);

      const verdict = await this.deps.verify(trigger);
      if (!verdict.admitted) throw new Error(`发起入口当前不接纳这项工作：${verdict.reason ?? '未说明原因'}`);
      if (verdict.policyVersion !== evaluation.policy_version) throw new Error('分派策略已变化，请重新评估后再接纳。');

      const { workItems, workMandates, triggerDispositions, workInputs, skillRuns } = this.deps.repos;
      const decisionId = `decision-${short(taskPlanFingerprint([input.triggerId, input.decisionItemId, 'accept']))}`;
      const mandateId = `mandate-${short(taskPlanFingerprint([decisionId]))}`;
      const skill = input.execution.kind === 'skill';
      const workItemId = skill ? `pa24-work-skill-${randomUUID()}` : `pa24-work-${item.role}-${randomUUID()}`;
      const now = new Date().toISOString(), delivery = this.deliveryOf(trigger);
      const generation = trigger.binding_generation ? { generation: trigger.binding_generation } : {};
      const decision = await routingDecisions.record({
        id: decisionId, trigger_id: input.triggerId, decision_item_id: input.decisionItemId, eval_id: evaluation.id,
        policy_version: evaluation.policy_version, kind: 'accept', reason_code: 'accepted', work_item_id: workItemId, mandate_id: mandateId, route_note: input.routeNote ?? null,
      }, tx);
      await workItems.dispatchOn(tx, {
        id: workItemId, title: item.title, role: skill ? 'skill' : item.role, instruction: item.ownerIntentRef.quote, owner_input: this.ownerInputOf(trigger),
        completion_criteria: input.completionCriteria, origin: trigger.source, parent_session_id: trigger.session_id, child_session_id: workItemId,
        delivery: delivery.delivery, delivery_target: delivery.delivery_target, status: 'queued',
      }, { decisionId, mandateId, mode: skill ? 'skill' : 'worker' });
      await workMandates.record({
        id: mandateId, workItemId, decisionId, policyVersion: evaluation.policy_version, strength: 'explicit',
        source: { kind: trigger.source, identityKey: trigger.source_identity, ...generation, sessionId: trigger.session_id },
        ownerEvidence: { triggerIds: [trigger.id], ownerIntentRef: item.ownerIntentRef, instructionDigest: skillHash(trigger.text ?? ''), confirmedAt: now },
        execution: this.executionOf(input, item.role),
        capabilities: input.capabilities, delivery: { target: trigger.reply_target, identityKey: trigger.source_identity, ...generation },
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
    return { kind: trigger.source, sourceId: trigger.origin_event_id, messages: trigger.text ? [{ id: trigger.origin_event_id, text: trigger.text }] : [] };
  }
}

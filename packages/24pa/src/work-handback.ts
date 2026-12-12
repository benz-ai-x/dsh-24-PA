import { isDeepStrictEqual } from 'node:util';
import type { PaDb } from './db.js';
import type { Repos } from './repo/index.js';
import type { RoutingDecisionRow } from './repo/routing-decision.js';
import type { TriggerEventRow } from './repo/trigger-event.js';
import type { WorkerInputRow } from './repo/worker-run.js';
import type { WorkItemRow } from './repo/work.js';
import { taskPlanFingerprint } from './task-plan-access.js';

const short = (value: string) => value.slice(0, 24);

/** A supplement a run holds: the entry handed it to the run's work, and the run's session took it. */
export interface HeldSupplement { input: WorkerInputRow; trigger: TriggerEventRow }

/** An executor hands a message it holds back to the entry (#350, spec 2.26 "handback"): it cannot do what the
 * message asks within the item's own authorization. It says why and names no other piece of work — the entry
 * evaluates the message again, where it arrived. The handback is a decision about that message and that item, on
 * the item's own authorization and without an evaluation of its own; the same message is handed back by the same
 * piece of work once. This writes the decision and where the message went; moving it back to the Lead is the
 * entry's. */
export class WorkHandback {
  constructor(private readonly deps: { db: PaDb; repos: Repos }) {}

  /** The supplements a run's session took, that the entry handed to its work. One the work handed back already
   * is still among them: saying so again is that same handback, not a new one. */
  async held(runId: string): Promise<HeldSupplement[]> {
    const { triggerEvents, workerRuns } = this.deps.repos, held: HeldSupplement[] = [];
    for (const input of await workerRuns.inputs(runId)) {
      if (input.scope.input !== 'followup' || !['received', 'adopted'].includes(input.status)) continue;
      const owner = input.scope.ownerInput;
      if (!owner || (owner.kind !== 'feishu' && owner.kind !== 'weixin')) continue;
      const trigger = await triggerEvents.byOrigin(owner.kind, owner.messages[0]?.id ?? '');
      if (!trigger || (owner.kind === 'weixin' && (!owner.remoteIdentity || !isDeepStrictEqual(owner.remoteIdentity, trigger.reply_target)))) continue;
      held.push({ input, trigger });
    }
    return held;
  }

  /** The handbacks of one message, oldest first: by which pieces of work, and what each said. */
  async ofTrigger(triggerId: string): Promise<RoutingDecisionRow[]> {
    return (await this.deps.db.query<RoutingDecisionRow>("select * from pa24.routing_decision where trigger_id = $1 and kind = 'handback' order by created_at, id", [triggerId])).rows;
  }

  /** The run that holds a message hands it back from one piece of work. On record once per message and work
   * item; asking again is the first handback, repeated. */
  async record(input: { trigger: TriggerEventRow; workItem: Pick<WorkItemRow, 'id' | 'mandate_id'>; reason: string; policyVersion: string;
    /** Who hands it back: the run that holds it, or the fact that the run ended without ever reading it (#352). */
    code?: 'executor' | 'ended_unread' }):
    Promise<{ decision: RoutingDecisionRow; repeated: boolean }> {
    const { trigger, workItem } = input, decisionId = `decision-${short(taskPlanFingerprint([trigger.id, workItem.id, 'handback']))}`;
    return this.deps.db.withTransaction(async tx => {
      const { routingDecisions, triggerDispositions } = this.deps.repos;
      const prior = await routingDecisions.get(decisionId, tx);
      if (prior) return { decision: prior, repeated: true };
      // The message came to this work by an attach decision: the handback is about that item of the message it
      // rests on, on the authorization that attach was made under.
      const attach = (await routingDecisions.forWork(trigger.id, workItem.id, tx)).find(row => row.kind === 'attach');
      if (!attach?.decision_item_id) throw new Error('这条消息不是作为补充交给这项交办的，无从交回。');
      const decision = await routingDecisions.record({
        id: decisionId, trigger_id: trigger.id, decision_item_id: attach.decision_item_id, eval_id: null, policy_version: input.policyVersion,
        kind: 'handback', reason_code: input.code ?? 'executor', work_item_id: workItem.id, mandate_id: workItem.mandate_id ?? null, route_note: input.reason,
      }, tx);
      await triggerDispositions.record({
        id: `disposition-${short(taskPlanFingerprint([decisionId, 'handback', trigger.id]))}`, trigger_id: trigger.id,
        decision_item_id: attach.decision_item_id, kind: 'handback', decision_id: decisionId, work_item_id: workItem.id,
      }, tx);
      return { decision, repeated: false };
    });
  }
}

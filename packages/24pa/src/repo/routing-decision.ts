import type { PaDb, PaQueryer } from '../db.js';

/** What was decided about one item: accepted as new work, attached to existing work, handed back by the work
 * that held it, stopped, its authorization withdrawn by the owner, left alone, or left without a decision this
 * time. `unavailable` is about the whole evaluation: it formed no valid decision, and names no item. */
export type DecisionKind = 'accept' | 'attach' | 'handback' | 'stop' | 'revoke' | 'ignore' | 'unavailable';

export interface RoutingDecisionRow {
  id: string;
  trigger_id: string;
  /** Null only for a decision about the whole evaluation. */
  decision_item_id: string | null;
  eval_id: string | null;
  policy_version: string;
  kind: DecisionKind;
  /** A fixed code, not prose: the reason can be counted and compared. */
  reason_code: string;
  work_item_id: string | null;
  mandate_id: string | null;
  route_note: string | null;
  created_at: Date;
}

export type NewRoutingDecision = Omit<RoutingDecisionRow, 'created_at'>;

export class RoutingDecisionRepo {
  constructor(private readonly db: PaDb) {}
  /** The one acceptance of one item of one trigger, if it has happened. */
  async acceptedFor(triggerId: string, decisionItemId: string, tx: PaQueryer = this.db): Promise<RoutingDecisionRow | null> {
    return (await tx.query<RoutingDecisionRow>(`select * from pa24.routing_decision
      where trigger_id = $1 and decision_item_id = $2 and kind = 'accept'`, [triggerId, decisionItemId])).rows[0] ?? null;
  }
  /** The decisions made about one message as to one piece of work — accepted, attached, handed back — oldest first. */
  async forWork(triggerId: string, workItemId: string, tx: PaQueryer = this.db): Promise<RoutingDecisionRow[]> {
    return (await tx.query<RoutingDecisionRow>('select * from pa24.routing_decision where trigger_id = $1 and work_item_id = $2 order by created_at, id', [triggerId, workItemId])).rows;
  }
  async get(id: string, tx: PaQueryer = this.db): Promise<RoutingDecisionRow | null> {
    return (await tx.query<RoutingDecisionRow>('select * from pa24.routing_decision where id = $1', [id])).rows[0] ?? null;
  }
  /** Every decision made about one piece of work, on whichever of the owner's messages — its acceptance, what
 * was attached to it, what it handed back, whether its authorization was withdrawn — oldest first. */
  async aboutWork(workItemId: string, tx: PaQueryer = this.db): Promise<RoutingDecisionRow[]> {
    return (await tx.query<RoutingDecisionRow>('select * from pa24.routing_decision where work_item_id = $1 order by created_at, id', [workItemId])).rows;
  }
  /** How many of one trigger's items were accepted. */
  async acceptedCount(triggerId: string, tx: PaQueryer = this.db): Promise<number> {
    return (await tx.query<{ n: number }>("select count(*) as n from pa24.routing_decision where trigger_id = $1 and kind = 'accept'", [triggerId])).rows[0]!.n;
  }
  async record(row: NewRoutingDecision, tx: PaQueryer): Promise<RoutingDecisionRow> {
    return (await tx.query<RoutingDecisionRow>(`insert into pa24.routing_decision
      (id, trigger_id, decision_item_id, eval_id, policy_version, kind, reason_code, work_item_id, mandate_id, route_note)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
    [row.id, row.trigger_id, row.decision_item_id, row.eval_id, row.policy_version, row.kind, row.reason_code, row.work_item_id, row.mandate_id, row.route_note])).rows[0]!;
  }
}

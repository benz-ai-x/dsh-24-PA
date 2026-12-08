import type { PaDb, PaQueryer } from '../db.js';

/** What was decided about one item: accepted as new work, attached to existing work, stopped, left alone,
 * or left without a decision this time. */
export type DecisionKind = 'accept' | 'attach' | 'stop' | 'ignore' | 'unavailable';

export interface RoutingDecisionRow {
  id: string;
  trigger_id: string;
  decision_item_id: string;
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
  async record(row: NewRoutingDecision, tx: PaQueryer): Promise<RoutingDecisionRow> {
    return (await tx.query<RoutingDecisionRow>(`insert into pa24.routing_decision
      (id, trigger_id, decision_item_id, eval_id, policy_version, kind, reason_code, work_item_id, mandate_id, route_note)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
    [row.id, row.trigger_id, row.decision_item_id, row.eval_id, row.policy_version, row.kind, row.reason_code, row.work_item_id, row.mandate_id, row.route_note])).rows[0]!;
  }
}

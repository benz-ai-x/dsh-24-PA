import type { PaDb, PaQueryer } from '../db.js';
import { taskPlanFingerprint } from '../task-plan-access.js';

/** The owner's words one item rests on: an exact span of the trigger text. */
export interface OwnerIntentRef { quote: string; start: number; end: number }

/** One item of the first evaluation of a trigger. Its identity is fixed by the trigger and the owner's words,
 * so a redelivery, a reorder or a new tool call ID never makes it a different item. */
export interface RoutingItem { id: string; role: string; title: string; ownerIntentRef: OwnerIntentRef }

export interface RoutingEvalRow {
  id: string;
  trigger_id: string;
  lead_session_id: string;
  policy_version: string;
  items: RoutingItem[];
  created_at: Date;
  updated_at: Date;
}

/** What the Lead's evaluation says about one trigger; each item names the trigger it rests on. */
export interface RoutingEvaluation {
  triggerId: string;
  leadSessionId: string;
  policyVersion: string;
  items: Array<Omit<RoutingItem, 'id'> & { triggerId: string }>;
}
/** The same evaluation once every item has its stable identity. */
export type PinnedEvaluation = Omit<RoutingEvaluation, 'items'> & { items: RoutingItem[] };

export const decisionItemId = (triggerId: string, ref: OwnerIntentRef): string =>
  `item-${taskPlanFingerprint([triggerId, ref]).slice(0, 24)}`;

export class RoutingEvalRepo {
  constructor(private readonly db: PaDb) {}
  async forTrigger(triggerId: string, tx: PaQueryer = this.db): Promise<RoutingEvalRow | null> {
    return (await tx.query<RoutingEvalRow>('select * from pa24.routing_eval where trigger_id = $1', [triggerId])).rows[0] ?? null;
  }
  /** The first evaluation of a trigger fixes its item list. A later evaluation works from that same list. */
  async save(input: PinnedEvaluation, tx: PaQueryer): Promise<{ eval: RoutingEvalRow; repeated: boolean }> {
    const prior = await this.forTrigger(input.triggerId, tx);
    if (prior) {
      const same = (ids: string[]) => JSON.stringify([...ids].sort());
      if (same(prior.items.map(item => item.id)) !== same(input.items.map(item => item.id))) {
        throw new Error('重评与首次评估的分派项清单不一致；请沿用原清单。');
      }
      return { eval: prior, repeated: true };
    }
    const id = `eval-${taskPlanFingerprint([input.triggerId]).slice(0, 24)}`;
    const row = (await tx.query<RoutingEvalRow>(`insert into pa24.routing_eval (id, trigger_id, lead_session_id, policy_version, items)
      values ($1,$2,$3,$4,$5) returning *`,
    [id, input.triggerId, input.leadSessionId, input.policyVersion, JSON.stringify(input.items)])).rows[0]!;
    return { eval: row, repeated: false };
  }
}

import type { PaDb, PaQueryer } from '../db.js';
import { taskPlanFingerprint } from '../task-plan-access.js';

/** The owner's words one item rests on: an exact span of the trigger text. */
export interface OwnerIntentRef { quote: string; start: number; end: number }

/** One item of the list an event was first read as. Its identity is fixed by the trigger and the owner's
 * words, so a redelivery, a reorder or a new tool call ID never makes it a different item. */
export interface RoutingItem { id: string; role: string; title: string; ownerIntentRef: OwnerIntentRef }

/** What an evaluation says about one trigger before its items have an identity; each names its trigger. */
export interface RoutingEvaluation {
  triggerId: string;
  items: Array<Omit<RoutingItem, 'id'> & { triggerId: string }>;
}

export const decisionItemId = (triggerId: string, ref: OwnerIntentRef): string =>
  `item-${taskPlanFingerprint([triggerId, ref]).slice(0, 24)}`;

/** One evaluation of one trigger, from the moment it is handed to the Lead until it is closed. */
export interface RoutingEvalRow {
  id: string;
  trigger_id: string;
  seq: number;
  route_key: string;
  lead_session_id: string;
  policy_version: string;
  status: 'active' | 'closed';
  /** Why it closed: answered, expired, superseded… */
  reason: string | null;
  /** When the Lead's turn took the event, and when its time runs out. Null while it waits in the queue. */
  delivered_at: Date | null;
  due_at: Date | null;
  created_at: Date;
  updated_at: Date;
  closed_at: Date | null;
}

export class RoutingEvalRepo {
  constructor(private readonly db: PaDb) {}
  async get(id: string, tx: PaQueryer = this.db): Promise<RoutingEvalRow | null> {
    return (await tx.query<RoutingEvalRow>('select * from pa24.routing_eval where id = $1', [id])).rows[0] ?? null;
  }
  async forTrigger(triggerId: string, tx: PaQueryer = this.db): Promise<RoutingEvalRow[]> {
    return (await tx.query<RoutingEvalRow>('select * from pa24.routing_eval where trigger_id = $1 order by seq', [triggerId])).rows;
  }
  async activeForTrigger(triggerId: string, tx: PaQueryer = this.db): Promise<RoutingEvalRow | null> {
    return (await tx.query<RoutingEvalRow>("select * from pa24.routing_eval where trigger_id = $1 and status = 'active'", [triggerId])).rows[0] ?? null;
  }
  async activeForKey(routeKey: string, tx: PaQueryer = this.db): Promise<RoutingEvalRow | null> {
    return (await tx.query<RoutingEvalRow>("select * from pa24.routing_eval where route_key = $1 and status = 'active'", [routeKey])).rows[0] ?? null;
  }
  async open(row: Pick<RoutingEvalRow, 'id' | 'trigger_id' | 'seq' | 'route_key' | 'lead_session_id' | 'policy_version'>, tx: PaQueryer): Promise<RoutingEvalRow> {
    return (await tx.query<RoutingEvalRow>(`insert into pa24.routing_eval (id, trigger_id, seq, route_key, lead_session_id, policy_version)
      values ($1,$2,$3,$4,$5,$6) returning *`,
    [row.id, row.trigger_id, row.seq, row.route_key, row.lead_session_id, row.policy_version])).rows[0]!;
  }
  /** Starts the evaluation's time, once: a later delivery of the same evaluation does not extend it. */
  async deliver(id: string, deliveredAt: Date, dueAt: Date, tx: PaQueryer = this.db): Promise<RoutingEvalRow | null> {
    return (await tx.query<RoutingEvalRow>(`update pa24.routing_eval set delivered_at = $2, due_at = $3, updated_at = now()
      where id = $1 and status = 'active' and delivered_at is null returning *`, [id, deliveredAt, dueAt])).rows[0] ?? null;
  }
  /** The last evaluation before a restart, including the gap between expiry and the next handover. */
  async interrupted(): Promise<RoutingEvalRow[]> {
    return (await this.db.query<RoutingEvalRow>(`select e.* from pa24.routing_eval e
      where e.status = 'active' or (e.reason in ('decided', 'answered') and exists (
        select 1 from pa24.routing_receipt r join pa24.inbox i on i.event_id = r.inbox_event_id
        where r.eval_id = e.id and r.text is not null and i.status = 'admitted'
          and not exists (select 1 from pa24.routing_eval newer where newer.trigger_id = e.trigger_id and newer.seq > e.seq)))
        or (e.reason in ('expired','policy_changed','evaluations_expired')
        and not exists (select 1 from pa24.routing_eval later where later.trigger_id = e.trigger_id and later.seq > e.seq))
      order by e.created_at, e.id`)).rows;
  }
  /** Ends every evaluation in progress. A start finds no Lead turn alive, so nothing is evaluating them. */
  async closeActive(reason: string, tx: PaQueryer = this.db): Promise<number> {
    return (await tx.query(`update pa24.routing_eval set status = 'closed', reason = $1, closed_at = now(), updated_at = now() where status = 'active'`, [reason])).rowCount;
  }
  /** Evaluations in progress whose time has run out, the one that ran out first coming first. */
  async overdue(now: Date, tx: PaQueryer = this.db): Promise<RoutingEvalRow[]> {
    return (await tx.query<RoutingEvalRow>(`select * from pa24.routing_eval where status = 'active' and due_at is not null and due_at <= $1 order by due_at`, [now])).rows;
  }
  /** Also cover an expiry that won the race with reading the durable turn. */
  async holdConflictingReceipt(id: string): Promise<void> {
    await this.db.query(`update pa24.routing_eval set status = 'closed', reason = 'receipt_conflict',
      closed_at = coalesce(closed_at, now()), updated_at = now() where id = $1`, [id]);
  }
  async close(id: string, reason: string, tx: PaQueryer = this.db): Promise<RoutingEvalRow | null> {
    return (await tx.query<RoutingEvalRow>(`update pa24.routing_eval set status = 'closed', reason = $2, closed_at = now(), updated_at = now()
      where id = $1 and status = 'active' returning *`, [id, reason])).rows[0] ?? null;
  }
}

export interface RoutingItemRow {
  trigger_id: string;
  decision_item_id: string;
  seq: number;
  role: string;
  title: string;
  owner_intent_ref: OwnerIntentRef;
  eval_id: string;
  created_at: Date;
}

export class RoutingItemRepo {
  constructor(private readonly db: PaDb) {}
  async forTrigger(triggerId: string, tx: PaQueryer = this.db): Promise<RoutingItemRow[]> {
    return (await tx.query<RoutingItemRow>('select * from pa24.routing_item where trigger_id = $1 order by seq', [triggerId])).rows;
  }
  /** Pins the list once, in the order the Lead first read it. Nothing updates it afterwards. */
  async pin(triggerId: string, evalId: string, items: RoutingItem[], tx: PaQueryer): Promise<RoutingItemRow[]> {
    const rows: RoutingItemRow[] = [];
    for (const [seq, item] of items.entries()) {
      rows.push((await tx.query<RoutingItemRow>(`insert into pa24.routing_item (trigger_id, decision_item_id, seq, role, title, owner_intent_ref, eval_id)
        values ($1,$2,$3,$4,$5,$6,$7) returning *`,
      [triggerId, item.id, seq, item.role, item.title, JSON.stringify(item.ownerIntentRef), evalId])).rows[0]!);
    }
    return rows;
  }
}

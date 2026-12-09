import type { PaDb } from '../db.js';

/** Refusal ids sort in the order the refusals were made — the millisecond, then a counter for those made in
 * one — so a work item's refusals read in order without a second column. */
let sequence = 0;
const refusalId = () => `refusal-${String(Date.now()).padStart(16, '0')}-${String(sequence++).padStart(6, '0')}`;

/** A business action of a work item that the item's own authorization did not allow (#350). Nothing ran: the row
 * is what was asked — of which item, under which authorization, on which source — and why it was refused. */
export interface ActionRefusalRow {
  id: string;
  work_item_id: string;
  mandate_id: string | null;
  action: string;
  /** The registered source the request named, where it named one that is registered. */
  requested_domain: string | null;
  requested_source_id: string | null;
  /** The grant the action rests on, as the authorization fixed it; null where the item was not granted the action. */
  granted: unknown;
  code: string;
  reason: string;
  created_at: Date;
}

export class ActionRefusalRepo {
  constructor(private readonly db: PaDb) {}
  /** One refused request. Asking again is another row. */
  async record(row: Omit<ActionRefusalRow, 'id' | 'created_at'>): Promise<ActionRefusalRow> {
    return (await this.db.query<ActionRefusalRow>(`insert into pa24.action_refusal (id, work_item_id, mandate_id, action, requested_domain, requested_source_id, granted, code, reason)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
    [refusalId(), row.work_item_id, row.mandate_id, row.action, row.requested_domain, row.requested_source_id,
      row.granted === null ? null : JSON.stringify(row.granted), row.code, row.reason])).rows[0]!;
  }
  /** What a work item asked for and was refused, oldest first. */
  async forWork(workItemId: string): Promise<ActionRefusalRow[]> {
    return (await this.db.query<ActionRefusalRow>('select * from pa24.action_refusal where work_item_id = $1 order by created_at, id', [workItemId])).rows;
  }
}

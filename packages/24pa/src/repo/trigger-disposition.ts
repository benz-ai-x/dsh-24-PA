import type { PaDb, PaQueryer } from '../db.js';

/** Where one trigger actually went. A decision says what was decided; a disposition says what happened. */
export interface TriggerDispositionRow {
  id: string;
  trigger_id: string;
  /** The item of the original message the work rests on: a disposition is about that work, read through its item. */
  decision_item_id: string;
  kind: string;
  decision_id: string | null;
  work_item_id: string | null;
  created_at: Date;
}

export class TriggerDispositionRepo {
  constructor(private readonly db: PaDb) {}
  async record(row: Omit<TriggerDispositionRow, 'created_at'>, tx: PaQueryer): Promise<TriggerDispositionRow> {
    return (await tx.query<TriggerDispositionRow>(`insert into pa24.trigger_disposition (id, trigger_id, decision_item_id, kind, decision_id, work_item_id)
      values ($1,$2,$3,$4,$5,$6) returning *`,
    [row.id, row.trigger_id, row.decision_item_id, row.kind, row.decision_id, row.work_item_id])).rows[0]!;
  }
  /** Where a message's event actually went, oldest first. */
  async ofTrigger(triggerId: string, tx: PaQueryer = this.db): Promise<TriggerDispositionRow[]> {
    return (await tx.query<TriggerDispositionRow>('select * from pa24.trigger_disposition where trigger_id = $1 order by created_at, id', [triggerId])).rows;
  }
  /** Original input and every answer that led to this particular attachment. */
  async decisionInputs(decisionId: string): Promise<TriggerDispositionRow[]> {
    return (await this.db.query<TriggerDispositionRow>(`select * from pa24.trigger_disposition
      where decision_id = $1 and kind = 'decision'`, [decisionId])).rows;
  }

  /** How one message's event went to one work item so far. */
  async kindsFor(triggerId: string, workItemId: string, tx: PaQueryer = this.db): Promise<string[]> {
    return (await tx.query<{ kind: string }>('select kind from pa24.trigger_disposition where trigger_id = $1 and work_item_id = $2', [triggerId, workItemId])).rows.map(row => row.kind);
  }
}

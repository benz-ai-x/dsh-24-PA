import type { PaDb, PaQueryer } from '../db.js';

/** One input of a work item. A professional Worker's first input is kept here, at the work item, from the
 * acceptance until a run is claimed for it; only then is it bound to that run. */
export interface WorkInputRow {
  id: string;
  work_item_id: string;
  kind: 'start' | 'supplement';
  decision_id: string;
  mandate_id: string | null;
  /** The run this input was bound to when it claimed execution capacity; null until then. */
  run_id: string | null;
  created_at: Date;
  updated_at: Date;
}

export class WorkInputRepo {
  constructor(private readonly db: PaDb) {}
  async get(id: string, tx: PaQueryer = this.db): Promise<WorkInputRow | null> {
    return (await tx.query<WorkInputRow>('select * from pa24.work_input where id = $1', [id])).rows[0] ?? null;
  }
  async forWork(workItemId: string, tx: PaQueryer = this.db): Promise<WorkInputRow[]> {
    return (await tx.query<WorkInputRow>('select * from pa24.work_input where work_item_id = $1 order by created_at, id', [workItemId])).rows;
  }
  /** Inside the acceptance transaction: the first input waits at the work item, not yet at any run. */
  async prepare(row: { id: string; workItemId: string; decisionId: string; mandateId: string }, tx: PaQueryer): Promise<WorkInputRow> {
    return (await tx.query<WorkInputRow>(`insert into pa24.work_input (id, work_item_id, kind, decision_id, mandate_id)
      values ($1,$2,'start',$3,$4) returning *`, [row.id, row.workItemId, row.decisionId, row.mandateId])).rows[0]!;
  }
  /** From here on the run's own input journal, under the same identifier, holds this input's receipts. */
  async bind(tx: PaQueryer, id: string, runId: string): Promise<void> {
    await tx.query("update pa24.work_input set run_id = $2, updated_at = now() where id = $1 and run_id is null", [id, runId]);
  }
}

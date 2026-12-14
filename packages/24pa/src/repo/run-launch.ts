import type { PaDb, PaQueryer } from '../db.js';

/** A different run decision supersedes a launch hold even when it keeps the same status and text. */
export const clearLaunchWaitSql = (db: PaDb) => db.kind === 'sqlite' ? 'waiting_launch_id = null,' : '';

/** How the one submit of a run's first input stands: claimed and waiting on the host, accepted by it,
 declined by it, or not known — or given up: the session it made could not be gone on with, and the work
 was started again as another run (#346). */
export type LaunchStatus = 'claimed' | 'accepted' | 'rejected' | 'unknown' | 'abandoned';

export interface RunLaunchRow {
  /** The first input's identifier: a Worker's execution id, or the Skill run's id. */
  id: string;
  executor: 'worker' | 'skill';
  run_id: string;
  work_item_id: string;
  status: LaunchStatus;
  native_message_id: string | null;
  reason: string | null;
  created_at: Date;
  updated_at: Date;
}

export class RunLaunchRepo {
  constructor(private readonly db: PaDb) {}
  async get(id: string, tx: PaQueryer = this.db): Promise<RunLaunchRow | null> {
    return (await tx.query<RunLaunchRow>('select * from pa24.run_launch where id = $1', [id])).rows[0] ?? null;
  }
  /** The durable claim to call the host for one run's first input. Only the caller that gets a row may call. */
  async claim(row: Pick<RunLaunchRow, 'id' | 'executor' | 'run_id' | 'work_item_id'>, tx: PaQueryer): Promise<RunLaunchRow | null> {
    return (await tx.query<RunLaunchRow>(`insert into pa24.run_launch (id, executor, run_id, work_item_id, status) values ($1,$2,$3,$4,'claimed')
      on conflict (id) do nothing returning *`, [row.id, row.executor, row.run_id, row.work_item_id])).rows[0] ?? null;
  }
  /** The starts whose answer is still owed (#351): the submit was claimed and the host's answer is not on
   *  record — the process was lost around the call, or could not write the answer. Oldest first. */
  async unanswered(): Promise<RunLaunchRow[]> {
    return (await this.db.query<RunLaunchRow>("select * from pa24.run_launch where native_message_id is null and status in ('claimed', 'unknown') order by created_at, id")).rows;
  }
  /** The host's answer, recorded once it is known. A claim whose answer is not known keeps saying so. */
  async settle(id: string, status: LaunchStatus, patch: { nativeMessageId?: string | null; reason?: string | null }, tx: PaQueryer = this.db): Promise<void> {
    await tx.query('update pa24.run_launch set status = $2, native_message_id = coalesce($3, native_message_id), reason = $4, updated_at = now() where id = $1',
      [id, status, patch.nativeMessageId ?? null, patch.reason ?? null]);
  }
}

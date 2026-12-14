import type { PaDb, PaQueryer } from '../db.js';
import type { WorkItemStatus } from './work.js';

export const launchWaitingWords = { worker: 'Worker 接纳待核对', skill: 'Skill 运行接纳待核对' } as const;

/** A different run decision supersedes a launch hold even when it keeps the same status and text. */
export const clearLaunchWaitSql = (db: PaDb) => db.kind === 'sqlite' ? 'waiting_launch_id = null,' : '';

type RunChange = { workId: string; runId: string; progress: string } & (
  | { source: 'budget'; kind: 'worker' | 'skill'; status: 'running' | 'waiting_input' | 'needs_reconciliation' }
  | { source: 'worker'; status: 'needs_reconciliation' }
  | { source: 'skill'; status: WorkItemStatus; result: string | null }
);

/** WorkItems' side of a run transition. Use the caller's transaction without writing back to the run. */
export async function applyRunState(db: PaDb, tx: PaQueryer, change: RunChange): Promise<void> {
  const kind = change.source === 'budget' ? change.kind : change.source;
  const active = kind === 'worker' ? 'active_worker_run_id' : 'active_skill_run_id';
  const values = [change.workId, change.runId, change.status, change.progress];
  // A Skill that later needs review keeps the existing explanation on the item and its own reason on the run.
  const progress = change.source === 'skill' && change.status === 'needs_reconciliation'
    ? "case when status = 'needs_reconciliation' then progress else $4 end" : '$4';
  await tx.query(`update pa24.work_item set status = $3, progress = ${progress}, ${clearLaunchWaitSql(db)}
    ${change.source === 'skill' ? 'result = $5' : 'revision = revision + 1'}, updated_at = now()
    where id = $1 and ${active} = $2 ${change.source === 'budget' ? "and status in ('running','waiting_input')" : ''}`,
  change.source === 'skill' ? [...values, change.result] : values);
}

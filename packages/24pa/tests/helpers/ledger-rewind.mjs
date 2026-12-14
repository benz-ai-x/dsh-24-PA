import { MIGRATIONS } from '../../lib/db.js';

/** Rebuilds, on SQLite, what a ledger written at `version` looks like: start from the newest migration and
 * undo the newer ones. Only additive forms are undone — a newer migration with any other statement fails
 * here, so a data backfill or a rewritten table gets a deliberate fixture instead of a silent gap. */
export async function rewindLedger(db, version) {
  if (db.kind !== 'sqlite') throw new Error('回退旧库副本只在 SQLite 上构造。');
  for (const migration of [...MIGRATIONS].reverse()) {
    if (migration.version <= version) continue;
    for (const sql of [...migration.statements].reverse()) {
      // This backfill only populated the new column dropped in the next step.
      if (migration.version === 45 && sql.startsWith('update pa24.work_item as w set waiting_launch_id =')) continue;
      let match = /^create (?:unique )?index if not exists (\w+) on pa24\.\w+/.exec(sql);
      if (match) { await db.query(`drop index if exists ${match[1]}`); continue; }
      match = /^create table if not exists pa24\.(\w+)/.exec(sql);
      if (match) { await db.query(`drop table if exists pa24.${match[1]}`); continue; }
      match = /^alter table (pa24\.\w+) add column (?:if not exists )?(\w+)/.exec(sql);
      if (match) { await db.query(`alter table ${match[1]} drop column ${match[2]}`); continue; }
      throw new Error(`回退到第 ${version} 版：迁移 ${migration.version} 有无法撤销的语句：${sql}`);
    }
    await db.query('delete from pa24.schema_migrations where version = $1', [migration.version]);
  }
}

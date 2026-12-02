// Read-only look at the production ledger: integrity, schema version, and counts that matter for an upgrade.
// Nothing is written. usage: node ledger-precheck.mjs [<db-path>]
import { DatabaseSync } from 'node:sqlite';

const path = process.argv[2] ?? '/DSH/24-PA/workspace/data/pa24.db';
const db = new DatabaseSync(path, { readOnly: true });
const tables = db.prepare("select name from sqlite_master where type='table' order by name").all().map(row => row.name);
const has = name => tables.includes(name);
const all = sql => db.prepare(sql).all();
const out = { db: path.replace(/^.*\//, ''), integrity: all('pragma integrity_check')[0].integrity_check, tableCount: tables.length };
if (has('pa24_schema_migrations')) out.schema = all('select max(version) as version, count(*) as applied from pa24_schema_migrations')[0];
const stateColumn = table => (all(`pragma table_info(${table})`).map(row => row.name).find(name => ['status', 'state'].includes(name)) ?? null);
const byState = table => { const column = stateColumn(table); return column ? all(`select ${column} as state, count(*) as n from ${table} group by ${column} order by n desc`) : null; };
for (const table of ['pa24_outbox', 'pa24_inbox', 'pa24_task_plan', 'pa24_digest_plan', 'pa24_task_plan_delivery', 'pa24_skill_run', 'pa24_worker_run']) if (has(table)) out[table] = byState(table);
if (has('pa24_outbox')) {
  out.outboxUnsent = all("select status, count(*) as n, min(created_at) as oldest, max(created_at) as newest from pa24_outbox where status not in ('sent','delivered','expired','redirected','superseded','cancelled','dead') group by status order by n desc");
  out.outboxFailed = all("select status, count(*) as n, min(created_at) as oldest, max(created_at) as newest from pa24_outbox where status in ('failed','limited','unknown','pending','queued','retrying','waiting') group by status order by n desc");
}
out.rowCounts = Object.fromEntries(tables.filter(name => name.startsWith('pa24_')).map(name => [name, all(`select count(*) as n from "${name}"`)[0].n]));
console.log(JSON.stringify(out, null, 1));
db.close();

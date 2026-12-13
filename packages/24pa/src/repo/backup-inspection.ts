import type { PaQueryer } from '../db.js';
import { migrationColumns } from '../db-schema.js';

const CONTENT_TABLES = [
  'ledger_owner', 'schema_migrations', 'workspace_state', 'work_item', 'task', 'calendar_event', 'inbox',
  'weixin_binding', 'weixin_batch', 'remote_message_route', 'delivery_review', 'weixin_input_review',
  'note', 'note_page', 'note_version', 'review_decision', 'note_material', 'note_action_link', 'material_read_evidence',
  'skill_entry', 'skill_version', 'skill_run', 'skill_run_session', 'skill_run_input', 'skill_run_call', 'skill_run_control', 'skill_run_resume', 'skill_run_native', 'skill_run_review', 'skill_plan_block',
  'worker_run', 'worker_run_input', 'worker_run_call', 'work_change', 'run_diagnostic',
  'work_planning', 'work_planning_revision',
  'digest_plan', 'plan_trigger', 'task_plan_block', 'task_plan_run_outcome', 'task_plan_notice', 'task_plan_delivery', 'task_plan_delivery_change', 'task_plan_migration',
  'action_operation', 'outbox', 'budget_request', 'budget_wait', 'budget_release',
  'health_evidence', 'health_test', 'health_identity', 'source_registration', 'source_object', 'source_membership',
] as const;

/** Queries only a restored isolated ledger; does not run migrations or claim it. */
export class BackupInspectionRepo {
  constructor(private readonly db: PaQueryer, private readonly kind: 'sqlite' | 'postgres') {}
  async schemaErrors(version: number): Promise<string[]> {
    const errors: string[] = [];
    const tables = { schema_migrations: { version: 'integer', applied_at: 'timestamptz' }, ...migrationColumns(version) };
    // Resolve every required column without reading or repairing its data.
    // Migration stamps alone cannot prove that a damaged schema still exists.
    for (const [table, columns] of Object.entries(tables)) try {
      await this.db.query(`select ${Object.keys(columns).join(',')} from pa24.${table} limit 0`);
    } catch { errors.push(`账本 schema 缺失或不兼容：${table} 必需表/列不可读取`); }
    if (version >= 6) try {
      if (this.kind === 'sqlite') {
        const row = (await this.db.query<{ next: number }>('select next from pa24.note_seq where id=1')).rows[0];
        if (!row || !Number.isSafeInteger(Number(row.next)) || Number(row.next) < 1) throw new Error('invalid counter');
      } else {
        const object = (await this.db.query<{ relkind: string }>("select relkind from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='pa24' and c.relname='note_seq'")).rows[0];
        if (object?.relkind !== 'S') throw new Error('missing sequence');
        await this.db.query('select last_value, is_called from pa24.note_seq');
      }
    } catch { errors.push('账本 schema 缺失或不兼容：note_seq 必需序号对象或计数行不可读取'); }
    return errors;
  }
  async read() {
    const tables = this.kind === 'sqlite'
      ? (await this.db.query<{ name: string }>("select name from sqlite_master where type='table' and name like 'pa24_%'")).rows.map(row => row.name.replace(/^pa24_/, ''))
      : (await this.db.query<{ name: string }>("select tablename as name from pg_tables where schemaname='pa24'")).rows.map(row => row.name);
    const records: Record<string, Record<string, any>[]> = {};
    const counts: Record<string, number> = {};
    for (const name of tables) {
      if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error('账本含不支持的表名。');
      counts[name] = Number((await this.db.query<{ n: string }>(`select count(*) as n from pa24.${name}`)).rows[0]!.n);
      const sqliteOnly = this.kind === 'sqlite' && ['project', 'project_discussion', 'project_meeting', 'desktop_journal', 'desktop_item'].includes(name);
      if (!sqliteOnly && !CONTENT_TABLES.includes(name as typeof CONTENT_TABLES[number])) continue;
      records[name] = (await this.db.query(`select * from pa24.${name}`)).rows;
    }
    // node:sqlite only infers types declared in this build's migrations. Older
    // backups and independently integrated tables still retain JSON evidence.
    for (const rows of Object.values(records)) for (const row of rows) for (const [key, value] of Object.entries(row)) {
      if (typeof value === 'string' && ['payload', 'receipts', 'association', 'delivery_target', 'acceptance', 'evidence', 'snapshot', 'package_data', 'definition', 'content', 'params', 'receipt', 'result_ref', 'record', 'draft', 'recognition', 'source', 'parameters', 'authorization_record', 'task_config', 'task_authorization', 'destination', 'state', 'message', 'recovery', 'start_data', 'end_data', 'recovery_data', 'accepted', 'observed', 'plan', 'cleanup'].includes(key)) {
        try { row[key] = JSON.parse(value); } catch { /* Domain validation reports malformed JSON below. */ }
      }
    }
    return { tables, counts, records };
  }
}

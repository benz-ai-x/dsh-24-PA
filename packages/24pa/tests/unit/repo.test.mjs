import { seedReminderOccurrence } from '../helpers/historical-ledger.mjs';
import { sqliteOnly } from '../helpers/storage-suites.mjs';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { startPgCluster } from '../helpers/pg.mjs';
import { PaDatabase } from '../../lib/pg.js';
import { createRepos } from '../../lib/repo.js';
import { defineRepoEquivalenceSuite } from '../helpers/repo-scenarios.mjs';

// These tests run against a real, isolated PostgreSQL cluster (initdb in a
// temp dir) — the same boundary production uses, just locally provisioned.
// The business-behavior scenarios live in the shared equivalence table
// (repo-scenarios.mjs); what stays here is PostgreSQL-only: raw-SQL time
// fixtures and migration-shape assertions written in PG dialect.
defineRepoEquivalenceSuite(
  { describe: describe.skipIf(sqliteOnly), it, expect, beforeAll, afterAll },
  async () => {
    const cluster = await startPgCluster();
    const db = new PaDatabase(cluster.dsn);
    return { db, cleanup: () => cluster.stop() };
  },
);

describe.skipIf(sqliteOnly)('PostgreSQL 专属（裸 SQL 时间夹具与迁移形态）', () => {
  let cluster, db, repos;

  beforeAll(async () => {
    cluster = await startPgCluster();
    db = new PaDatabase(cluster.dsn);
    await db.migrate();
    repos = createRepos(db);
  });

  afterAll(async () => {
    await db.close();
    await cluster.stop();
  });

  it('旧工作区按原路径读取，另一个工作区更新不替换原会话', async () => {
    await repos.workspaceState.save('/tmp/ws-f28-a', { localSessionId: 'a' });
    await repos.workspaceState.save('/tmp/ws-f28-b', { localSessionId: 'b' });
    await db.query(`update pa24.workspace_state set updated_at = now() - interval '1 hour' where path = '/tmp/ws-f28-a'`);
    expect(await repos.workspaceState.get('/tmp/ws-f28-a')).toMatchObject({ local_session_id: 'a' });
    expect(await repos.workspaceState.get('/tmp/ws-f28-b')).toMatchObject({ local_session_id: 'b' });
  });

  it('停止旧提醒时过期未发送的投递，保留结果未知的投递', async () => {
    const due = new Date(Date.now() - 60_000);
    await repos.reminders.insertRule({ id: 'rr-f28', kind: 'daily', text: '试验提醒', record: {}, status: 'active', next_due_at: due,
      time_zone: 'Asia/Shanghai', origin_expression: 'daily 9:00', source: 'test' });
    await seedReminderOccurrence(db, { id: 'occ-elapsed', ruleId: 'rr-f28', dueAt: due });
    await seedReminderOccurrence(db, { id: 'occ-later', ruleId: 'rr-f28', dueAt: new Date(Date.now() + 7200_000) });
    const notification = id => ({ dedupKey: 'reminder:' + id, channel: 'feishu', target: 'owner', kind: 'text', content: { text: '试验提醒' } });
    const uncertain = (await repos.outbox.enqueue(notification('occ-elapsed'))).row;
    await repos.outbox.mark(uncertain.id, { status: 'unknown' });
    const queued = (await repos.outbox.enqueue(notification('occ-later'))).row;
    expect(await repos.reminders.stopRule('rr-f28', '旧引擎退役')).toEqual({ pendingCanceled: 1, unresolvedSends: 1 });
    expect(await repos.reminders.occurrence('occ-elapsed')).toMatchObject({ status: 'canceled', delivery_status: 'unknown' });
    expect(await repos.reminders.occurrence('occ-later')).toMatchObject({ status: 'canceled', delivery_status: 'expired' });
    expect((await repos.outbox.get(queued.id)).status).toBe('expired');
  });

  it('v12 形态行（skill 空串）按 kind 映射内置名，其余字段不动', async () => {
    // 直接以 v12 形态裸插三行，再执行 v13 的映射语句——验证回填 SQL 语义
    await db.query(`insert into pa24.digest_plan (id, kind, title, session_id, schedule_spec, status, last_window, voice, skill)
      values ('mig-a', 'morning', '旧晨报', 's', '{}', 'active', '2026-10-01', true, ''),
             ('mig-b', 'meeting_prep', '旧会前', 's', '{}', 'active', null, false, ''),
             ('mig-c', 'once', '一次性', 's', '{}', 'stopped', null, false, 'custom-x')`, []);
    await db.query(`update pa24.digest_plan set skill = case when kind = 'meeting_prep' then 'meeting-prep' else 'digest-' || kind end where skill = '' and kind in ('morning', 'evening', 'weekly', 'meeting_prep')`, []);
    const rows = await db.query('select id, skill, voice, status, last_window from pa24.digest_plan where id like \'mig-%\'');
    const byId = Object.fromEntries(rows.rows.map(r => [r.id, r]));
    expect(byId['mig-a']).toMatchObject({ skill: 'digest-morning', voice: true, status: 'active', last_window: '2026-10-01' });
    expect(byId['mig-b'].skill).toBe('meeting-prep');
    expect(byId['mig-c'].skill).toBe('custom-x'); // 已有绑定不动
  });
});

import { scriptedCalendarModel } from '../helpers/calendar-intent.mjs';
import { expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { WorkspaceBackup, assertLiveWorkspace } from '../../lib/backup.js';
import { inspectRecovery, previewRestore } from '../helpers/backup-recovery.mjs';
import { workspaceLedgerIdentity } from '../../lib/ledger-identity.js';
import { createRepos } from '../../lib/repo.js';
import { SqliteDb } from '../../lib/sqlite.js';
import { rewindLedger } from '../helpers/ledger-rewind.mjs';
import { EVENT_E, leadTurn, ownerMessage, routingFixture } from '../helpers/routing-runtime.mjs';

const sources = { version: 1, entries: [
  { id: 'personal', name: '个人日历', domain: 'calendar', platform: 'feishu', purpose: 'personal', ownerId: 'owner',
    resourceKind: 'calendar', resourceId: 'cal_private', filter: 'all', access: 'readwrite', enabled: true },
], defaults: { calendar: 'personal', todo: null }, mappings: [], meetingDurationMinutes: 45 };

async function backup39(root, workspace, workspaceId, db, host) {
  await rewindLedger(db, 39);
  const roots = { workspace };
  for (const name of ['stateDirectory', 'sessions', 'storages', 'attachments']) {
    roots[name] = join(root, name);
    await mkdir(roots[name]);
  }
  const context = { workspace, workspaceId, ownerOpenId: 'owner', binding: 'pilot', host, sourceRoots: Object.values(roots) };
  const backup = await new WorkspaceBackup(roots, db).create(join(root, 'backup'), { credentialReferences: [], watermarks: [] });
  expect(backup.complete, backup.message).toBe(true);
  return { context, backupDir: backup.backupDir };
}

// Compare whole records, including the original mandate, delivery identity and native message.
async function records(db) {
  const rows = {};
  for (const table of ['ledger_owner', 'workspace_state', 'binding', 'inbox', 'trigger_event', 'trigger_disposition', 'routing_eval',
    'routing_item', 'routing_decision', 'routing_receipt', 'routing_receipt_member', 'work_mandate', 'work_item',
    'work_input', 'worker_run', 'worker_run_input', 'worker_run_call', 'run_launch', 'action_operation', 'outbox']) {
    rows[table] = (await db.query('select * from pa24.' + table + ' order by rowid')).rows;
  }
  return rows;
}

it('试点停机后从 SQLite 39 备份隔离恢复并升级，原交办、未知日程写入与待发回执不重办、不接管', async () => {
  const f = await routingFixture({ tenantKey: 'tenant', stubLark: true, cliTimeoutMs: 20000, config: { sources } });
  try {
    const { workspaceId } = await f.catalog();
    f.options.env.PA24_ROUTER_WORKSPACES = workspaceId;
    await f.restart();
    const transport = f.rt.getTransport(), sessionId = f.access();
    const quote = '明天下午三点安排项目讨论';
    scriptedCalendarModel(f);
    await ownerMessage(f, EVENT_E, quote);
    const { call } = await leadTurn(f);
    const route = await call('pa24_route', { items: [{ role: 'calendar', title: '项目讨论', quote }],
      decisions: [{ quote, line: '安排项目讨论', writes: [{ domain: 'calendar', action: 'calendar_create', quote }] }] });
    expect(route.value?.results, JSON.stringify(route)).toMatchObject([{ outcome: 'accepted' }]);
    const [{ workId, mandateId }] = route.value.results;
    const { snapshot } = await f.repos.workMandates.forWork(workId);
    const grant = snapshot.capabilities.find(item => item.name === 'calendar_create');
    await f.larkNext({ loseNext: { command: 'calendar.events.create' } });
    await expect(f.rt.workerActions.run({ action: grant.name, summary: '项目讨论', start: grant.instruction.start }, f.agents.get(workId))).rejects.toThrow();
    const events = await f.platformEvents(), calls = await f.larkCalls();
    expect(events).toHaveLength(1);
    await f.rt.stop();

    // Synthetic legacy ledger only. The acceptance is durably queued but has not gone to the channel.
    const receipt = await f.repos.routingReceipts.byOutboxKey('reply:' + EVENT_E + ':1');
    expect(receipt).toMatchObject({ channel: 'feishu', delivery_identity: 'app/tenant/owner', message_id: null });
    const notice = { dedupKey: receipt.outbox_key, channel: receipt.channel, target: 'owner', kind: 'text', content: { text: receipt.text } };
    const { row } = await f.repos.outbox.enqueue(notice);
    const before = await records(f.db);
    expect(before.ledger_owner).toMatchObject([{ workspace_id: workspaceId, owner_open_id: 'owner' }]);
    expect(before.workspace_state).toMatchObject([{ feishu_session_id: sessionId }]);
    expect(before.trigger_event).toMatchObject([{ workspace_id: workspaceId, session_id: sessionId, origin_message_id: 'msg_' + EVENT_E }]);
    expect(before.work_item).toMatchObject([{ id: workId, status: 'running', mandate_id: mandateId, mandate_state: 'active' }]);
    expect(before.action_operation).toMatchObject([{ work_item_id: workId, status: 'unknown', receipt: null }]);
    expect(before.outbox).toMatchObject([{ id: row.id, status: 'pending', attempts: 0, message_id: null }]);
    const [operation] = before.action_operation;
    expect(operation.params.sourceTarget).toMatchObject({ sourceId: 'personal' });

    const { context, backupDir } = await backup39(f.root, f.path, workspaceId, f.db, f.ctx);
    const legacy = { ...before, work_item: before.work_item.map(({ waiting_launch_id, ...item }) => item) };
    const original = await readFile(join(backupDir, 'pa24.db'));
    const { previewToken } = await previewRestore(context, backupDir);
    const check = await inspectRecovery(context, backupDir, join(f.root, 'isolated'), true, previewToken);
    const step = id => check.steps.find(item => item.id === id);
    // This fixture has no Loader. The native Session and attachment check runs in manticore-backup.e2e.mjs.
    expect(check).toMatchObject({ complete: false, productionReady: false });
    expect(check.steps.filter(item => ['failed', 'not_checked'].includes(item.status))).toMatchObject([{ id: 'sessions', status: 'not_checked' }]);
    expect(step('isolation')).toMatchObject({ status: 'passed', evidence: { consumersStarted: 0 } });
    for (const id of ['credentials', 'cutover']) expect(step(id).status).toBe('required');
    expect(step('ledger')).toMatchObject({ status: 'passed', evidence: { schema: 39, counts: { work_item: 1, action_operation: 1, outbox: 1 } } });
    expect(step('remote-reconciliation')).toMatchObject({ status: 'required', evidence: {
      operations: [{ id: operation.id, work_item_id: workId, status: 'unknown', receiptRecorded: false }],
      runs: [{ id: before.worker_run[0].id, work_item_id: workId }],
      outbox: [{ id: row.id, dedup_key: receipt.outbox_key, channel: 'feishu', target: 'owner', status: 'pending' }],
    } });

    // The full owner and platform evidence stays in the ledger, outside the operation summary.
    expect(step('remote-reconciliation').evidence.operations[0].target).toEqual({
      sourceId: 'personal', platform: 'feishu', registrationRevision: operation.params.sourceTarget.registrationRevision,
    });
    const workspace = join(check.targetDir, 'workspace');
    const identity = await workspaceLedgerIdentity(workspace, 'owner');
    expect(identity.workspaceId).toBe(workspaceId);
    const copy = new SqliteDb(join(check.targetDir, 'pa24.db'));
    try {
      await expect(copy.migrate({ ...identity, workspaceId: randomUUID() })).rejects.toThrow('归属');
      await expect(copy.migrate({ ...identity, ownerOpenId: 'another' })).rejects.toThrow('归属');
      expect(await copy.schemaVersion()).toBe(39);
      expect(await records(copy)).toEqual(legacy);
      await copy.migrate(identity);
      expect((await copy.query('select version from pa24.schema_migrations where version between 40 and 42 order by version')).rows)
        .toEqual([{ version: 40 }, { version: 41 }, { version: 42 }]);
      const repos = createRepos(copy);
      expect(await repos.routingReceipts.acceptedWork(receipt.trigger_id)).toMatchObject([
        { work_item_id: workId, receipt_id: receipt.id, id: snapshot.decisionId },
      ]);
      expect(await repos.operations.claim(operation.id)).toBeNull();
      expect(await repos.outbox.enqueue(notice)).toEqual({ created: false, row });
      expect(await records(copy)).toEqual(before);
      expect((await copy.query('select * from pragma_integrity_check')).rows).toEqual([{ integrity_check: 'ok' }]);
      expect((await copy.query('select * from pragma_foreign_key_check')).rows).toEqual([]);
    } finally { await copy.close(); }
    await expect(assertLiveWorkspace(workspace)).rejects.toThrow('恢复隔离');
    expect(await f.db.schemaVersion()).toBe(39);
    expect(await records(f.db)).toEqual(legacy);
    expect((await readFile(join(backupDir, 'pa24.db'))).equals(original)).toBe(true);
    expect(await f.larkCalls()).toEqual(calls);
    expect(await f.platformEvents()).toEqual(events);
    expect(transport.sent).toHaveLength(0);
  } finally { await f.cleanup(); }
}, 60_000);

it.each([
  ['外键', 'foreign_keys = off', "insert into pa24.project_task (project_id, task_id) values ('absent', 'missing')", '外键完整性失败'],
  ['约束', 'ignore_check_constraints = on', `insert into pa24.routing_decision (id, trigger_id, policy_version, kind, reason_code)
    values ('bad', 'trigger', 'policy', 'accept', 'missing-item')`, 'CHECK constraint failed'],
])('SQLite 39 备份字节一致但账本%s损坏时，拒绝恢复且不列出待办数据', async (_, setting, damage, error) => {
  const root = await mkdtemp(join(tmpdir(), 'pa24-recovery-'));
  const db = new SqliteDb(join(root, 'pa24.db'));
  try {
    const identity = await workspaceLedgerIdentity(join(root, 'workspace'), 'owner');
    await writeFile(join(identity.workspacePath, 'AGENTS.md'), '# 24私助');
    await db.migrate(identity);
    await db.query('pragma ' + setting);
    await db.query(damage);
    const { context, backupDir } = await backup39(root, identity.workspacePath, identity.workspaceId, db, { get: () => null });
    const check = await inspectRecovery(context, backupDir, join(root, 'isolated'), false);
    expect(check.steps.find(step => step.id === 'files').status).toBe('passed');
    expect(check.steps.find(step => step.id === 'ledger')).toMatchObject({ status: 'failed', message: expect.stringContaining(error) });
    expect(check.steps.find(step => step.id === 'remote-reconciliation').evidence).toBeUndefined();
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});

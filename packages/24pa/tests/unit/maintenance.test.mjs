import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { deferred, fixture, join, mkdir, readFile } from '../helpers/runtime.mjs';

let f, local;
beforeEach(async () => {
  f = await fixture();
  for (const root of ['backupSessionsRoot', 'backupAttachmentsRoot', 'backupStoragesRoot']) {
    f.options[root] = join(f.root, root);
    await mkdir(f.options[root]);
  }
  await f.rt.bind(await f.workspace('current'));
  local = f.agents.get(await f.rt.openLocalSession());
});
afterEach(async () => { vi.restoreAllMocks(); await f.cleanup(); });

it('归档查完整账本，超出最近 200 条的未结发送照常阻止归档，审核催办按本人选择全部处置', async () => {
  const { outbox, reviewReminders } = f.rt.repos;
  const states = ['pending', 'sending', 'unknown', 'failed', 'limited', 'expired', 'redirected', ...Array(200).fill('sent')];
  const rows = await outbox.enqueueGroup(states.map((_, i) => ({
    dedupKey: 'archive-' + i, channel: 'local', target: local.id, kind: 'text', content: { text: '通知' },
  })));
  for (const [i, row] of rows.entries()) await outbox.mark(row.id, { status: states[i] });
  for (let i = 0; i < 52; i++) {
    await reviewReminders.insert({ id: 'r-' + i, noteId: 'n-' + i, versionId: 'v-' + i, kind: 'once', remindAt: new Date(Date.now() + 60_000) });
  }
  await reviewReminders.update('r-50', { status: 'paused' });
  await reviewReminders.update('r-51', { status: 'sent' });
  const run = args => f.rt.maintenance.tool(args, local);
  const status = await run({ action: 'archive_check' });
  expect(status).toMatchObject({ outboxPending: 3, blocking: true, runningWork: [], nativeSchedules: [] });
  expect(status.externalPgReminders.reviewReminders).toHaveLength(51);
  expect(await run({ action: 'archive_execute', stopRules: true })).toMatchObject({ changed: false });
  expect((await run({ action: 'archive_execute', confirmStop: true })).remaining.reviewReminders).toHaveLength(51);
  expect(await run({ action: 'archive_execute', confirmStop: true, stopRules: true })).toMatchObject({
    failures: [], rulesStopped: 51, remaining: { outboxPending: 3, reviewReminders: [] },
  });
  expect((await reviewReminders.get('r-50')).status).toBe('canceled');
  expect((await reviewReminders.get('r-51')).status).toBe('sent');
  expect((await outbox.recent(rows.length)).map(row => row.status).reverse()).toEqual(states);
});

it('归档等待计划暂停或取消审核催办期间，已发送的回执不被覆盖，也不计入停止数', async () => {
  const { digests, reviewReminders } = f.rt.repos;
  await digests.insertPlan({ id: 'brief', kind: 'morning', title: '晨报', status: 'active', schedule_id: null,
    session_id: local.id, schedule_spec: {}, last_window: null, voice: false, skill: 'digest-morning' });
  for (const id of ['during-stop', 'after-list', 'pending']) {
    await reviewReminders.insert({ id, noteId: id, versionId: id, kind: 'once', remindAt: new Date(Date.now() + 60_000) });
  }
  const receipt = { status: 'sent', sent_count: 1, last_sent_at: new Date() };
  const stop = f.rt.digest.plans.stop.bind(f.rt.digest.plans), entered = deferred(), resume = deferred();
  vi.spyOn(f.rt.digest.plans, 'stop').mockImplementationOnce(async (...args) => {
    entered.resolve(); await resume.promise; return stop(...args);
  });
  const list = reviewReminders.activeAll.bind(reviewReminders);
  vi.spyOn(reviewReminders, 'activeAll').mockImplementationOnce(async (...args) => {
    const rows = await list(...args);
    await reviewReminders.update('after-list', receipt);
    return rows;
  });
  const preparing = f.rt.maintenance.tool({ action: 'archive_execute', confirmStop: true, stopRules: true }, local);
  await entered.promise;
  const listedBeforeStop = reviewReminders.activeAll.mock.calls.length;
  try { await reviewReminders.update('during-stop', receipt); } finally { resume.resolve(); }
  const result = await preparing;
  expect(listedBeforeStop).toBe(0);
  for (const id of ['during-stop', 'after-list']) expect(await reviewReminders.get(id)).toMatchObject(receipt);
  expect(await reviewReminders.get('pending')).toMatchObject({ status: 'canceled' });
  expect(result).toMatchObject({ failures: [], rulesStopped: 1, remaining: { reviewReminders: [] } });
});

it('维护写入核对当前本地身份，预览和缺少本人确认的恢复都不生成演练记录', async () => {
  const command = { action: 'backup_create', requestId: 'backup-current', targetDir: join(f.root, 'backups') };
  const worker = await f.rt.delegate({ worker: 'memo', title: '保存', instruction: '记下材料' }, local);
  const child = f.agents.get(worker.workId);
  for (const action of ['archive_execute', 'backup_create', 'backup_verify', 'backup_preview', 'backup_restore_check', 'backup_list', 'backup_detail']) {
    await expect(f.rt.maintenance.tool({ ...command, action, confirmStop: true, actorSessionId: local.id }, child)).rejects.toThrow(/本地会话/);
  }
  const run = args => f.rt.maintenance.tool(args, local);
  expect((await run({ action: 'backup_list' })).total).toBe(0);
  const created = await run({ ...command, actorSessionId: child.id });
  expect(created.record).toMatchObject({ status: 'succeeded', actor_session_id: local.id });
  expect(await run(command)).toMatchObject({ repeated: true, record: { id: created.record.id } });
  const { backupDir } = created;
  const { previewToken } = await run({ action: 'backup_preview', backupDir });
  const drill = { action: 'backup_restore_check', backupDir, previewToken, targetDir: join(f.root, 'isolated'), requestId: 'drill-check' };
  await expect(run(drill)).rejects.toThrow(/confirm=true/);
  expect((await run({ action: 'backup_list', operation: 'restore_check' })).total).toBe(0);
  await expect(readFile(join(drill.targetDir, 'workspace', 'AGENTS.md'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('备份保存回执前不能切换工作区，切换后旧会话与旧面板令牌失效', async () => {
  const { workspaceBinding } = f.rt.snapshot();
  const next = await f.workspace('other');
  const { maintenance } = f.rt.repos;
  const read = maintenance.watermarks.bind(maintenance);
  const pending = deferred(), resume = deferred();
  vi.spyOn(maintenance, 'watermarks').mockImplementation(async () => { pending.resolve(); await resume.promise; return read(); });
  const saving = f.rt.maintenance.tool({ action: 'backup_create', requestId: 'in-flight', targetDir: join(f.root, 'backups') }, local);
  await pending.promise;
  let switched = false;
  const switching = f.rt.bind(next).then(() => { switched = true; });
  await new Promise(resolve => setImmediate(resolve));
  try { expect(switched).toBe(false); } finally { resume.resolve(); }
  const result = await saving;
  expect(result.record.status).toBe('succeeded');
  await switching;
  await expect(f.rt.maintenance.tool({ action: 'backup_detail', id: result.record.id }, local)).rejects.toThrow(/本地会话/);
  await expect(f.rt.maintenance.backups.list({ workspaceBinding })).rejects.toThrow(/切换/);
  const current = f.agents.get(await f.rt.openLocalSession());
  expect((await f.rt.maintenance.tool({ action: 'backup_list' }, current)).total).toBe(0);
});

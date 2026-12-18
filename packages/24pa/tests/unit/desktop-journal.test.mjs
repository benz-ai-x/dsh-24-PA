import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkspaceBackup } from '../../lib/backup.js';
import { inspectRecovery, sessionReferences } from '../helpers/backup-recovery.mjs';
import { workspaceLedgerIdentity } from '../../lib/ledger-identity.js';
import { desktopRead, desktopBind, desktopCommit, desktopReverse, needsConfirmation } from '../../lib/desktop-journal.js';
import { createRepos } from '../../lib/repo.js';
import { SqliteDb } from '../../lib/sqlite.js';
import { rewindLedger } from '../helpers/ledger-rewind.mjs';

let root, ledger, db, scope;
const event = { id: 'e', kind: 'event', title: '选题会', time: '16:00', end: '16:30', date: '2027-01-15' };
const todo = { id: 't', kind: 'todo', title: '整理反馈', done: false };
const brief = { id: 'b', kind: 'brief', title: '我的晨报', time: '08:00', repeat: 'weekdays', target: 'feishu' };
const chat = (expectedRevision, ...items) => ({ expectedRevision, items, requestId: randomUUID(), origin: 'chat', label: '修改安排' });
const reverse = (state, direction, confirm = false) => desktopReverse(scope, { requestId: randomUUID(), expectedRevision: state.revision,
  direction, stepId: state[direction]?.id, origin: direction === 'undo' ? 'chat' : 'panel', confirm });
const insert = (id, session = 'local') => tx => createRepos(db).workItems.insert({ id, origin: 'local', role: 'calendar',
  parent_session_id: session, delivery: 'local:' + session, title: '日程', instruction: '已确认', status: 'queued' }, tx);

async function open(owner = 'owner') {
  ledger = await workspaceLedgerIdentity(join(root, 'workspace'), owner);
  db = new SqliteDb(join(root, 'test.db'));
  await db.migrate(ledger);
  scope = { db, owner, workspaceId: ledger.workspaceId, sessionId: 'local', planSessionId: 'access', active: () => {} };
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-desktop-'));
  await open();
});
afterEach(async () => {
  await db.close();
  await rm(root, { recursive: true, force: true });
});

it('手动改期后口头撤销、重启后面板重做。查询、无变化和失败不进历史，新修改清空重做', async () => {
  const first = await desktopCommit(scope, chat(0, event, todo));
  const changed = { ...event, time: '16:30', end: '17:00' };
  const manual = await desktopCommit(scope, { ...chat(1, changed, todo), origin: 'panel' });
  expect(manual.undo).toMatchObject({ before: [event], after: [changed] });
  expect((await db.query('select revision from pa24.desktop_item where item_id=$1', ['t'])).rows[0].revision).toBe(1);
  const restored = await reverse(manual, 'undo');
  expect(restored.items).toEqual(first.items);
  expect(await desktopCommit(scope, chat(3, event, todo))).toEqual(restored);
  await expect(desktopCommit(scope, chat(3, { ...event, date: '2027-02-29' }, todo))).rejects.toThrow();
  await db.close();
  await open();
  expect(await desktopRead(scope)).toEqual(restored);
  const redone = await reverse(restored, 'redo');
  expect(redone.items).toEqual(manual.items);
  const done = await desktopCommit(scope, chat(4, changed, { ...todo, done: true }));
  const reopened = await reverse(done, 'undo');
  expect(reopened.items).toEqual([changed, todo]);
  expect((await desktopCommit(scope, chat(6, changed, { ...todo, title: '修订反馈' }))).redo).toBeNull();
});

it('同一请求去重。双端并发只成功一次，旧界面、不同内容、撤权和错会话均不覆盖', async () => {
  const original = chat(0, event);
  const first = await desktopCommit(scope, original);
  await expect(desktopCommit(scope, { ...original, items: [todo] })).rejects.toThrow(/同一交办/);
  const result = await Promise.allSettled([desktopCommit(scope, chat(1, event, todo)), reverse(first, 'undo')]);
  expect(result.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  const latest = await desktopRead(scope);
  expect(latest.revision).toBe(2);
  expect(await desktopCommit(scope, original)).toEqual(latest);
  for (const patch of [{ workspaceId: 'elsewhere' }, { owner: 'elsewhere' }, { active() { throw new Error('已撤权'); } }]) {
    await expect(desktopRead({ ...scope, ...patch })).rejects.toThrow();
    await expect(desktopCommit({ ...scope, ...patch }, chat(2, brief))).rejects.toThrow();
  }
  expect(await desktopRead({ ...scope, sessionId: 'elsewhere' })).toMatchObject({ items: [], history: [], revision: 0 });
  expect(await desktopRead(scope)).toEqual(latest);
});

it('两次重复操作仍只保存 25 步。超限释放差异正文，保留原始回执，重做顺序正确', async () => {
  let state = await desktopRead(scope);
  for (let i = 0; i < 27; i++) state = await desktopCommit(scope, chat(i, { ...todo, title: '事项' + i }));
  const count = async predicate => (await db.query('select count(*) as n from pa24.desktop_journal ' + predicate)).rows[0].n;
  expect(await count('where delta is not null')).toBe(25);
  for (let i = 0; i < 25; i++) state = await reverse(state, 'undo');
  expect(state).toMatchObject({ items: [{ title: '事项1' }], undo: null });
  await expect(reverse(state, 'undo')).rejects.toThrow(/25/);
  for (let i = 0; i < 25; i++) state = await reverse(state, 'redo');
  expect(state.items[0].title).toBe('事项26');
  expect(await count('')).toBe(77);
});

it('接入及批量要单独确认，锁定的原交办从所有撤销差异剔除，不影响其他草稿', async () => {
  const access = { id: 'a', title: '接入飞书', target: 'feishu', kind: 'access' };
  const one = await desktopCommit(scope, chat(0, access));
  await expect(reverse(one, 'undo')).rejects.toThrow(/确认/);
  const batch = await desktopCommit(scope, chat(1, access, event, todo));
  await expect(reverse(batch, 'undo')).rejects.toThrow(/确认/);
  expect(await desktopRead(scope)).toEqual(batch);
  const bind = { id: event.id, requestId: 'accepted', expectedRevision: 2, workId: 'work' };
  await expect(desktopBind(scope, bind, insert('work', 'other'))).rejects.toThrow(/会话/);
  expect(await createRepos(db).workItems.get('work')).toBeNull();
  let valid = true;
  await expect(desktopBind({ ...scope, active() { if (!valid) throw new Error('撤权'); } }, bind, async tx => {
    await insert('work')(tx);
    valid = false;
  })).rejects.toThrow(/撤权/);
  const accepted = await desktopBind(scope, bind, insert('work'));
  expect(await desktopBind(scope, bind, insert('work'))).toEqual(accepted);
  expect(accepted.undo).toMatchObject({ before: [], after: [todo], locked: ['e'] });
  await expect(reverse(accepted, 'undo')).rejects.toThrow(/确认/);
  const partial = await reverse(accepted, 'undo', true);
  expect(partial.items).toEqual([access, { ...event, workId: 'work' }]);
  await expect(desktopCommit(scope, chat(4, access, event))).rejects.toThrow(/受理/);
  const final = await reverse(partial, 'undo', true);
  expect(final.undo).toBeNull();
  expect(final.undoUnavailable).toMatch(/受理/);
  expect(final.items).toEqual([{ ...event, workId: 'work' }]);
});

it('不能伪造关联、串计划或撤销已接受的晨报', async () => {
  await expect(desktopCommit(scope, chat(0, { ...brief, planId: 'fake' }))).rejects.toThrow();
  await desktopCommit(scope, chat(0, brief));
  const bind = { id: brief.id, requestId: 'plan', expectedRevision: 1, planId: 'plan' };
  const plan = session => tx => tx.query("insert into pa24.digest_plan(id,kind,title,session_id,schedule_spec) values('plan','weekdays','晨报',$1,$2)", [session, {}]);
  await expect(desktopBind(scope, bind, plan('wrong'))).rejects.toThrow();
  const accepted = await desktopBind(scope, bind, plan('access'));
  expect(accepted.undo).toBeNull();
  await expect(reverse(accepted, 'undo')).rejects.toThrow(/受理/);
});

it('v42 升级与真实备份还原校验。会话缺失风险可见，篡改撤销或原件时不能通过', async () => {
  const sources = { workspace: ledger.workspacePath };
  for (const name of ['stateDirectory', 'sessions', 'storages', 'attachments']) {
    sources[name] = join(root, name);
    await mkdir(sources[name]);
  }
  await writeFile(join(sources.workspace, 'AGENTS.md'), '# 24私助');
  const context = { ...ledger, workspace: sources.workspace, host: { get: () => null }, sourceRoots: Object.values(sources) };
  async function check(name) {
    const backup = await new WorkspaceBackup(sources, db).create(join(root, 'backups'), { credentialReferences: [], watermarks: [] });
    const restored = await inspectRecovery(context, backup.backupDir, join(root, name), false);
    return restored.steps.find(step => step.id === 'ledger');
  }
  await rewindLedger(db, 42);
  expect(await check('old')).toMatchObject({ status: 'passed', evidence: { schema: 42 } });
  await db.migrate(ledger);
  const first = await desktopCommit(scope, chat(0, todo, event));
  const current = await reverse(await reverse(first, 'undo', true), 'redo', true);
  const accepted = await desktopBind(scope, { id: 'e', expectedRevision: current.revision, requestId: 'accepted', workId: 'work' }, insert('work'));
  const journal = (await db.query('select * from pa24.desktop_journal')).rows;
  expect(sessionReferences({ desktop_journal: journal }, sources.workspace)).toMatchObject([{ id: 'local', parent: null, history: false }]);
  expect(await check('valid')).toMatchObject({ status: 'passed', evidence: { counts: { desktop_item: 2, desktop_journal: 4 } } });
  const restored = new SqliteDb(join(root, 'valid', 'pa24.db'));
  try {
    expect(await desktopRead({ ...scope, db: restored })).toEqual(accepted);
  } finally { await restored.close(); }
  const failure = { status: 'failed', message: expect.stringContaining('桌面交办') };
  const delta = journal.find(row => row.delta).delta;
  await db.query('update pa24.desktop_journal set delta=$1 where revision=1', [{ ...delta, after: [] }]);
  expect(await check('undo')).toMatchObject(failure);
  await db.query('update pa24.desktop_journal set delta=$1 where revision=1', [delta]);
  await db.query("update pa24.work_item set parent_session_id='other'");
  expect(await check('wrong-session')).toMatchObject(failure);
  await db.query("update pa24.work_item set parent_session_id='local'");
  await db.query('delete from pa24.desktop_item where item_id=$1', ['t']);
  expect(await check('missing')).toMatchObject(failure);
});

it('体验模式的同一会话在首次绑定后继续，不继承其他会话也不能再换主人', async () => {
  await db.close();
  const file = join(root, 'demo.db');
  db = new SqliteDb(file);
  await db.migrate({ ...ledger, ownerOpenId: '' });
  await createRepos(db).workspaceState.save(ledger.workspacePath, { localSessionId: 'local' });
  const anon = { ...scope, db, owner: '' };
  const original = await desktopCommit(anon, chat(0, event));
  await desktopCommit({ ...anon, sessionId: 'other' }, chat(0, todo));
  await db.migrate(ledger);
  scope.db = db;
  const owners = async () => (await db.query('select session_id, owner_open_id from pa24.desktop_item order by session_id')).rows;
  expect(await owners()).toEqual([{ session_id: 'local', owner_open_id: 'owner' }, { session_id: 'other', owner_open_id: '' }]);
  const writes = async () => (await db.query('select total_changes() as n')).rows[0].n;
  const beforePolling = await writes();
  expect(await desktopRead(scope)).toEqual(original);
  expect(await desktopRead(scope)).toEqual(original);
  expect((await desktopRead({ ...scope, sessionId: 'other' })).items).toEqual([]);
  expect(await writes()).toBe(beforePolling);
  await expect(desktopRead(anon)).rejects.toThrow();
  expect((await reverse(original, 'undo')).items).toEqual([]);
  await expect(db.migrate({ ...ledger, ownerOpenId: 'other' })).rejects.toThrow();
  await expect(desktopRead({ ...scope, owner: 'other' })).rejects.toThrow();
});

it('默认时长只在日程上且须匹配起止时间。撤销和重做共用服务端确认范围', async () => {
  const withDefault = { ...event, defaultMinutes: 30 };
  for (const item of [{ ...todo, defaultMinutes: 30 }, { ...event, defaultMinutes: 15 },
    { ...event, defaultMinutes: 30.5 }, { ...event, defaultMinutes: 0 }]) {
    await expect(desktopCommit(scope, chat(0, item))).rejects.toThrow();
  }
  const first = await desktopCommit(scope, chat(0, withDefault));
  expect(first.undo.needConfirm).toBe(false);
  const replacement = await desktopCommit(scope, chat(1, todo));
  expect(replacement.undo.needConfirm).toBe(true);
  expect(needsConfirmation(replacement.undo)).toBe(true);
  await expect(reverse(replacement, 'undo')).rejects.toThrow(/确认/);
  const restored = await reverse(replacement, 'undo', true);
  expect(restored.redo.needConfirm).toBe(true);
  expect(restored.items).toEqual([withDefault]);
});

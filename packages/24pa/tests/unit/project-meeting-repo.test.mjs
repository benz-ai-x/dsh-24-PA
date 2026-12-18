import { sourceIdentityKey } from '../../lib/source-config.js';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkspaceBackup } from '../../lib/backup.js';
import { inspectRecovery, sessionReferences } from '../helpers/backup-recovery.mjs';
import { workspaceLedgerIdentity } from '../../lib/ledger-identity.js';
import { projectMeetingWorkId, projectMeetingOperationId } from '../../lib/project-meeting-worker.js';
import { createRepos } from '../../lib/repo.js';
import { SqliteDb } from '../../lib/sqlite.js';
import { rewindLedger } from '../helpers/ledger-rewind.mjs';

const identity = { platform: 'feishu', ownerId: 'owner', authority: 'app' };
const target = { sourceId: 'a', domain: 'calendar', platform: 'feishu', identity, identityKey: sourceIdentityKey(identity),
  resource: { kind: 'calendar', id: 'original' }, registrationRevision: 3, scopeHash: 'scope', connectionHash: 'connection',
  selectedBy: 'explicit', permission: { capability: 'create', verdict: 'allowed' }, checkedAt: '2026-12-13T12:00:00.000Z' };
const source = { id: target.sourceId, name: '展陈', mappings: [] };
const timeZone = 'Asia/Shanghai', start = '2026-12-14T07:00:00.000Z', end = '2026-12-14T08:00:00.000Z';
const instruction = { action: 'calendar_create', summary: '星桥讨论', start, durationMinutes: 60, source, timeZone };
const project = { id: 'project', name: '星桥', goal: '展陈' };
let root, ledger, db, repos, meetings;
async function open() {
  db = new SqliteDb(join(root, 'test.db'));
  await db.migrate(ledger);
  repos = createRepos(db);
  meetings = repos.projectMeetings;
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-meeting-'));
  ledger = await workspaceLedgerIdentity(join(root, 'workspace'), 'owner');
  await open();
  await repos.projects.create(project);
});
afterEach(async () => {
  await db.close();
  await rm(root, { recursive: true, force: true });
});

function draft(revision = 1, meetingId = 'meeting') {
  const id = meetingId + '-' + revision;
  return { meetingId, revision, workspaceId: ledger.workspaceId, owner: 'owner', authority: 'bound-session',
    sessionId: 'local', projectId: project.id, messageId: 'message-' + id, confirmationId: 'preview-' + id,
    turn: revision, target, instruction, reference: null };
}
function accept({ meetingId, revision, confirmationId }, confirmedBy = 'chat') {
  return { meetingId, revision, confirmationId, confirmedBy, proofId: 'proof-' + confirmationId,
    workId: projectMeetingWorkId(confirmationId) };
}
function settle(input) {
  return db.withTransaction(async tx => {
    const record = await meetings.settle(input, tx);
    if (record.workId) {
      const panel = record.confirmedBy === 'panel';
      const owner_input = { kind: panel ? 'panel' : 'session', sourceId: panel ? record.proofId : record.sessionId,
        authority: record.authority, turn: record.turn + 1, messages: [{ id: record.proofId, text: '确认日程 ' + record.confirmationId }] };
      await repos.workItems.insert({ id: record.workId, title: '项目讨论', role: 'calendar', owner_input,
        instruction: '安排讨论', origin: 'local', parent_session_id: 'local', delivery: 'local:local', status: 'queued' }, tx);
    }
    return record;
  });
}

it('同一预览跨端并发只接受一次，同事务插入交办，重启仍可核对原消息和受理记录', async () => {
  const original = draft();
  const saved = await meetings.save(original);
  expect(saved).toEqual({ ...original, state: 'pending', workId: null, confirmedBy: null, proofId: null });
  const results = await Promise.allSettled([settle(accept(saved, 'panel')), settle(accept(saved))]);
  expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  const winner = results.find(r => r.status === 'fulfilled').value;
  expect(winner.state).toBe('confirmed');
  await db.close();
  await open();
  expect(await meetings.byWork(winner.workId)).toEqual(winner);
  expect(await meetings.byMessage('local', original.messageId)).toEqual(winner);
  expect(await meetings.byMessage('other', original.messageId)).toBeNull();
  expect(await meetings.current(original.meetingId)).toEqual(winner);
  await expect(settle({ ...accept(original), workId: null })).rejects.toThrow(/刷新/);
  expect((await db.query('select id from pa24.work_item')).rows).toEqual([{ id: winner.workId }]);
});

it('交办缺失或入账中断，确认和交办全部回滚，之后仍可明确撤回', async () => {
  const original = await meetings.save(draft());
  await expect(db.withTransaction(tx => meetings.settle(accept(original), tx))).rejects.toThrow(/FOREIGN KEY/);
  await expect(db.withTransaction(async tx => {
    await meetings.settle(accept(original), tx);
    throw new Error('模拟受理失败');
  })).rejects.toThrow('模拟受理失败');
  expect(await meetings.current(original.meetingId)).toEqual(original);
  expect(await meetings.byWork(accept(original).workId)).toBeNull();
  const dismissed = await settle({ ...accept(original, 'panel'), workId: null });
  expect(dismissed).toMatchObject({ state: 'dismissed', workId: null, confirmedBy: 'panel' });
  await expect(settle(accept(original))).rejects.toThrow(/刷新/);
  expect((await db.query('select id from pa24.work_item')).rows).toHaveLength(0);
});

it('更改预览须基于最新版本和同一项目会话，旧卡、重复消息或错误确认编号均无效', async () => {
  const first = await meetings.save(draft());
  await repos.projects.create({ ...project, id: 'other' });
  for (const patch of [{ revision: 1 }, { revision: 3 }, { sessionId: 'elsewhere' }, { messageId: first.messageId },
    { authority: '' }, { projectId: 'other' }, { confirmationId: first.confirmationId }])
    await expect(meetings.save({ ...draft(2), ...patch })).rejects.toThrow();
  const changed = { ...draft(2), instruction: { ...instruction, durationMinutes: 45 } };
  const attempts = await Promise.allSettled([meetings.save(changed), meetings.save(changed)]);
  expect(attempts.map(row => row.status).sort()).toEqual(['fulfilled', 'rejected']);
  await expect(settle(accept(first))).rejects.toThrow(/刷新/);
  await expect(settle({ ...accept(changed), confirmationId: first.confirmationId })).rejects.toThrow(/刷新/);
  await expect(settle({ ...accept(changed), proofId: changed.messageId })).rejects.toThrow(/刷新/);
  expect(await meetings.byMessage('local', first.messageId)).toEqual(first);
  expect(await meetings.list(20)).toMatchObject([{ ...changed, state: 'pending' }]);
});

it('已受理后禁止自动重建或换源，撤回改期草稿保留原件，重新预览才能取消', async () => {
  const built = await settle(accept(await meetings.save(draft())));
  const reference = { workId: built.workId, operationId: projectMeetingOperationId(built.workId), sourceId: 'a',
    sourceTarget: target, eventId: 'event', version: 'b'.repeat(64), start, end, timeZone, reminderMinutes: [] };
  const shift = { ...draft(2), instruction: { action: 'calendar_update', source, timeZone, start: end, durationMinutes: 45 }, reference };
  await expect(meetings.save(draft(2))).rejects.toThrow();
  await expect(meetings.save({ ...shift, reference: { ...reference, workId: 'wrong' } })).rejects.toThrow();
  await expect(meetings.save({ ...shift, target: { ...target, registrationRevision: 4 } })).rejects.toThrow();
  const replacement = { ...target, checkedAt: '2026-12-14T00:00:00.000Z' };
  await expect(meetings.save({ ...shift, target: replacement, reference: { ...reference, sourceTarget: replacement } })).rejects.toThrow();
  const dismissed = await settle({ ...accept(await meetings.save(shift)), workId: null });
  expect(dismissed.reference).toEqual(reference);
  const cancel = { ...draft(3), instruction: { action: 'calendar_cancel', source, timeZone }, reference };
  await expect(meetings.save({ ...cancel, reference: { ...reference, eventId: 'other' } })).rejects.toThrow();
  const cancelled = await settle(accept(await meetings.save(cancel)));
  expect(cancelled.reference).toEqual(reference);
  expect(await meetings.byWork(built.workId)).toEqual(built);
  expect(await meetings.list(20)).toEqual([cancelled]);
  await expect(meetings.save({ ...draft(4), instruction: cancel.instruction,
    reference: { ...reference, workId: cancelled.workId, operationId: projectMeetingOperationId(cancelled.workId) } })).rejects.toThrow();
});

it('拒绝跨主人或工作区，不允许重复使用一条本人确认消息', async () => {
  const one = await meetings.save(draft());
  const two = await meetings.save(draft(1, 'other'));
  const accepted = await settle(accept(one));
  await expect(settle({ ...accept(two), proofId: accepted.proofId })).rejects.toThrow(/刷新/);
  for (const patch of [{ owner: 'foreign' }, { workspaceId: 'foreign' }])
    await expect(meetings.save({ ...draft(2, 'other'), ...patch })).rejects.toThrow(/工作区/);
  await db.query("update pa24.ledger_owner set owner_open_id = 'foreign'");
  await expect(meetings.current(one.meetingId)).rejects.toThrow(/工作区/);
  await expect(meetings.byWork(accepted.workId)).rejects.toThrow(/工作区/);
  await expect(meetings.byMessage(one.sessionId, one.messageId)).rejects.toThrow(/工作区/);
  await expect(settle(accept(two))).rejects.toThrow();
  expect(await meetings.list(20)).toEqual([]);
});

it('只列最近 20 条，每项取最新修订，确认和撤回也刷新排序', async () => {
  for (let i = 1; i <= 23; i++) await meetings.save(draft(1, 'm' + i));
  await db.query("update pa24.project_meeting set updated_at='2000-01-01T00:00:00.000Z'");
  const last = await settle({ ...accept(draft(1, 'm1')), workId: null });
  expect(await meetings.list(1)).toEqual([last]);
  expect(await meetings.list(21)).toHaveLength(20);
});

it('旧版与已确认预览备份可恢复，恢复演练拒绝串项目、错会话、凭证变化和修订缺口', async () => {
  const sources = { workspace: ledger.workspacePath };
  for (const name of ['stateDirectory', 'sessions', 'storages', 'attachments']) {
    sources[name] = join(root, name);
    await mkdir(sources[name]);
  }
  await writeFile(join(sources.workspace, 'AGENTS.md'), '# 24私助');
  const context = { ...ledger, workspace: sources.workspace, host: { get: () => null }, sourceRoots: Object.values(sources) };
  async function check(name) {
    const backup = await new WorkspaceBackup(sources, db).create(join(root, 'backups'), { credentialReferences: [], watermarks: [] });
    const restore = await inspectRecovery(context, backup.backupDir, join(root, name), false);
    return restore.steps.find(step => step.id === 'ledger');
  }
  await rewindLedger(db, 41);
  expect(await check('legacy')).toMatchObject({ status: 'passed', evidence: { schema: 41 } });
  await db.migrate(ledger);
  await meetings.save(draft());
  const current = await meetings.save(draft(2));
  const refs = async () => sessionReferences({ project_meeting: (await db.query('select * from pa24.project_meeting')).rows }, sources.workspace);
  expect(await refs()).toMatchObject([{ id: 'local', history: false, parent: null }]);
  const confirmed = await settle(accept(current, 'panel'));
  expect(await refs()).toMatchObject([{ id: 'local', history: true }]);
  expect(await check('good')).toMatchObject({ status: 'passed', evidence: { counts: { project_meeting: 2 } } });
  const restored = new SqliteDb(join(root, 'good', 'pa24.db'));
  try {
    expect(await createRepos(restored).projectMeetings.byWork(confirmed.workId)).toEqual(confirmed);
  } finally { await restored.close(); }
  await repos.projects.create({ ...project, id: 'other' });
  const rejected = { status: 'failed', message: expect.stringContaining('项目安排') };
  await db.query("update pa24.project_meeting set project_id = 'other' where revision = 1");
  expect(await check('wrong-project')).toMatchObject(rejected);
  await db.query("update pa24.project_meeting set project_id = 'project' where revision = 1");
  await db.query("update pa24.work_item set parent_session_id = 'remote'");
  expect(await check('wrong-session')).toMatchObject(rejected);
  await db.query("update pa24.work_item set parent_session_id = 'local'");
  await db.query("update pa24.project_meeting set proof_id = 'fake' where revision = 2");
  expect(await check('wrong-proof')).toMatchObject(rejected);
  await db.query('update pa24.project_meeting set proof_id = $1 where revision = 2', [confirmed.proofId]);
  await db.query('delete from pa24.project_meeting where revision = 1');
  expect(await check('gap')).toMatchObject(rejected);
});

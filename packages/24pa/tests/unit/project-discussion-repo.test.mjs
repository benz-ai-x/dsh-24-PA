import { checkDiscussionEvidence } from '../../lib/project-material.js';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkspaceBackup } from '../../lib/backup.js';
import { inspectRecovery, sessionReferences } from '../helpers/backup-recovery.mjs';
import { workspaceLedgerIdentity } from '../../lib/ledger-identity.js';
import { createRepos } from '../../lib/repo.js';
import { SqliteDb } from '../../lib/sqlite.js';
import { hash } from '../../lib/util.js';
import { rewindLedger } from '../helpers/ledger-rewind.mjs';

const text = '🌿阿禾与阿禾约定交样稿。';
const project = { id: 'p1', name: '星桥', goal: '展陈' };
const quote = (start, end) => ({ start, end, hash: hash(text.slice(start, end)) });
const selection = { projectId: project.id, noteId: 'n1', versionId: 'n1-1', fingerprint: hash(text),
  discussedAt: '2026-12-01T10:00:00.000Z', participants: [quote(2, 4)], commitments: [quote(9, 12)] };
let root, identity, db, repos, discussions;

async function open() {
  db = new SqliteDb(join(root, 'ledger.db'));
  await db.migrate(identity);
  repos = createRepos(db);
  discussions = repos.projectDiscussions;
}

async function approve(noteId, version = 1) {
  const id = noteId + '-' + version, token = 'token-' + id + ':derived', fingerprint = hash(text);
  if (version === 1) await repos.notes.insertNote({ id: noteId, title: '联席会', origin: 'meeting-minutes' });
  const materialSource = { kind: 'meeting-minutes', ownerOpenId: 'owner', meeting: { workspaceId: identity.workspaceId } };
  await repos.notes.initializeMaterial(noteId, { transcript: text }, { ...materialSource, originalText: text });
  await repos.notes.insertVersion({ note_id: noteId, id, version, doc_id: null, doc_url: null, doc_revision: null,
    content: { transcript: text, materialSource, materialRevision: 1 },
    doc_snapshot: text, normalized_text: text, fingerprint, status: 'pending_review' });
  await repos.notes.markMaterialPublished(noteId, 1);
  await repos.notes.insertToken({ token, note_id: noteId, version_id: id, action: 'approve',
    fingerprint, owner_open_id: 'owner', expires_at: new Date(Date.now() + 60_000) });
  await db.withTransaction(tx => repos.notes.decideVersion(tx, { decisionId: 'review-' + id, noteId, versionId: id,
    versionStatus: 'approved', noteStatus: 'approved', decision: 'approve', reviewerOpenId: 'owner', fingerprint,
    token, notifyDedupKey: id, notifyTarget: 'owner', notifyText: '已审核正文' }));
}

function decision(revision = 1, changes = {}, requestId = 'req-' + revision) {
  return { revision, selection: { ...selection, ...changes }, requestId, requestHash: hash(requestId),
    sessionId: 'original-session', messageId: 'msg-' + requestId, owner: 'owner', workspaceId: identity.workspaceId, revoked: false };
}

const saveDiscussion = input => discussions.save(input, checkDiscussionEvidence);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-discussion-'));
  identity = await workspaceLedgerIdentity(join(root, 'workspace'), 'owner');
  await open();
  await repos.projects.create(project);
  await approve('n1');
});
afterEach(async () => {
  await db.close();
  await rm(root, { recursive: true, force: true });
});

it('旧库保留原项目和待办，原请求重放不覆盖目标，另建同名项目可精确消歧', async () => {
  await rewindLedger(db, 40);
  await db.query("insert into pa24.task (id,task_guid,summary) values ('todo','guid','样稿')");
  await repos.projects.link(project.id, 'todo');
  await db.migrate(identity);
  const initial = await repos.projects.get(project.id);
  const repeated = await Promise.all([repos.projects.create(project), repos.projects.create(project)]);
  expect(repeated).toEqual([initial, initial]);
  await expect(repos.projects.create({ ...project, goal: '培训' })).rejects.toThrow(/覆盖/);
  await expect(repos.projects.create({ ...project, name: '星桥二期' })).rejects.toThrow(/覆盖/);
  await repos.projects.create({ ...project, id: 'p2', goal: '培训' });
  await repos.projects.create({ id: 'p3', name: '星桥二期' });
  expect((await repos.projects.findByName('星桥')).map(p => [p.id, p.goal])).toEqual([['p1', '展陈'], ['p2', '培训']]);
  expect(await repos.projects.findByName('%')).toEqual([]);
  expect(await repos.projects.linkedTaskIds()).toEqual(new Set(['todo']));
  expect(await repos.projects.tasksOf('p1')).toMatchObject([{ id: 'todo' }]);
  expect(await repos.projects.tasksOf('p2')).toEqual([]);
  expect(await discussions.list('p1')).toEqual([]);
});

it('只保存指针和原文位置，区分同名人、更正、撤销与重新确认，重启后重放不复活旧修订', async () => {
  const input = decision();
  const saved = await saveDiscussion({ ...input, raw: text, selection: { ...selection, transcript: text,
    participants: [{ ...quote(2, 4), name: '阿禾' }], commitments: [{ ...quote(9, 12), text: '交样稿' }] } });
  expect(saved).toEqual({ ...input, confirmedAt: expect.any(String) });
  const stored = (await db.query('select * from pa24.project_discussion')).rows;
  expect(JSON.stringify(stored)).not.toMatch(/阿禾|交样稿/);
  const correction = decision(2, { participants: [quote(5, 7)] });
  const second = await saveDiscussion(correction);
  await expect(saveDiscussion({ ...decision(3), revoked: true })).rejects.toThrow(/撤销/);
  const revoked = await saveDiscussion({ ...decision(3, correction.selection), revoked: true });
  await db.close();
  await open();
  expect(await saveDiscussion(input)).toEqual(saved);
  expect(await discussions.byRequest(correction.requestId)).toEqual(second);
  expect(await discussions.current('p1', 'n1')).toEqual(revoked);
  expect(await discussions.list('p1')).toEqual([revoked]);
  expect(await discussions.history('p1', 'n1')).toEqual([saved, second, revoked]);
  await expect(saveDiscussion({ ...decision(4, correction.selection), revoked: true })).rejects.toThrow(/撤销/);
  const renewed = await saveDiscussion(decision(4));
  expect(await discussions.list('p1')).toEqual([renewed]);
  expect(await repos.projects.tasksOf('p1')).toEqual([]);
});

it('并发同请求只写一次，冲突内容、重复消息、跳版、过期并发更正均被拒绝', async () => {
  const input = decision();
  const duplicates = await Promise.all(Array.from({ length: 6 }, () => saveDiscussion(input)));
  expect(duplicates.every(item => item.confirmedAt === duplicates[0].confirmedAt)).toBe(true);
  for (const change of [{ requestHash: hash('other') }, { sessionId: 'other' }, { messageId: 'other' },
    { selection: { ...selection, participants: [quote(5, 7)] } }, { revoked: true }, { revision: 2 }])
    await expect(saveDiscussion({ ...input, ...change })).rejects.toThrow(/其他内容/);
  await expect(saveDiscussion({ ...decision(2), messageId: input.messageId })).rejects.toThrow(/消息/);
  await expect(saveDiscussion(decision(3))).rejects.toThrow(/变化/);
  const results = await Promise.allSettled([saveDiscussion(decision(2)), saveDiscussion(decision(2, {}, 'rival'))]);
  expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(await discussions.history('p1', 'n1')).toHaveLength(2);
});

it('按项目和原稿独立修订，按实际讨论时间排序，不按确认或原稿建立时间排序', async () => {
  await repos.projects.create({ ...project, id: 'p2' });
  await approve('n2');
  const later = await saveDiscussion(decision(1, { noteId: 'n2', versionId: 'n2-1', discussedAt: '2026-12-10T00:00:00.000Z' }, 'later'));
  const earlier = await saveDiscussion(decision());
  const other = await saveDiscussion(decision(1, { projectId: 'p2' }, 'other'));
  expect(await discussions.list('p1')).toEqual([later, earlier]);
  expect(await discussions.list('p2')).toEqual([other]);
  expect(await discussions.current('p2', 'n2')).toBeNull();
  expect(await discussions.byRequest('missing')).toBeNull();
});

it('确认时重新核对本人的审核凭证、版本、核验状态和指纹，过期版本可撤销但不能继续确认', async () => {
  await expect(saveDiscussion(decision(1, { fingerprint: hash('forged') }))).rejects.toThrow(/资料/);
  await db.query("update pa24.review_decision set reviewer_open_id = 'another'");
  await expect(saveDiscussion(decision())).rejects.toThrow(/审核/);
  await db.query("update pa24.review_decision set reviewer_open_id = 'owner'");
  await repos.notes.updateVersion('n1-1', { verify_result: 'changed' });
  await expect(saveDiscussion(decision())).rejects.toThrow(/资料/);
  await repos.notes.updateVersion('n1-1', { verify_result: 'matches', verify_fingerprint: hash(text) });
  await saveDiscussion(decision());
  await approve('n1', 2);
  await expect(saveDiscussion(decision(2))).rejects.toThrow(/资料/);
  await saveDiscussion({ ...decision(2), revoked: true });
  expect(await saveDiscussion(decision(3, { versionId: 'n1-2' }))).toMatchObject({ selection: { versionId: 'n1-2' } });
});

it('资料复核和讨论追加期间，另一次资料修改仍等到原事务完成', async () => {
  const checked = Promise.withResolvers(), append = Promise.withResolvers();
  const saving = discussions.save(decision(), async (value, notes) => {
    await checkDiscussionEvidence(value, notes);
    checked.resolve();
    await append.promise;
  });
  await Promise.race([checked.promise, saving]);
  let changed = false;
  const edit = db.query("update pa24.note set status = 'collecting' where id = 'n1'").then(() => { changed = true; });
  try {
    await new Promise(resolve => setImmediate(resolve));
    expect(changed).toBe(false);
  } finally {
    append.resolve();
    await Promise.all([saving, edit]);
  }
  expect((await discussions.current('p1', 'n1'))?.revision).toBe(1);
  await expect(saveDiscussion(decision(2))).rejects.toThrow(/资料/);
});

it('拒绝不完整的本人消息或证据位置，账本主人或工作区变化时所有入口均不返回旧决定', async () => {
  for (const change of [{ sessionId: '' }, { messageId: ' ' }, { requestHash: text }, { owner: 'other' }, { workspaceId: 'other' }])
    await expect(saveDiscussion({ ...decision(), ...change })).rejects.toThrow();
  for (const change of [{ participants: [] }, { participants: [quote(-1, 2)] }, { participants: [quote(0, 1)] },
    { commitments: [{ start: 1, end: 2, hash: text }] }, { commitments: [{ start: 9, end: 12, hash: hash('伪造') }] },
    { projectId: 'missing' }, { discussedAt: 'unknown' }])
    await expect(saveDiscussion(decision(1, change))).rejects.toThrow();
  await saveDiscussion(decision());
  for (const [workspace, owner] of [['other', 'owner'], [identity.workspaceId, 'other'], [identity.workspaceId, '']]) {
    await db.query('update pa24.ledger_owner set workspace_id = $1, owner_open_id = $2', [workspace, owner]);
    for (const query of [discussions.list('p1'), discussions.history('p1', 'n1'), discussions.current('p1', 'n1'),
      discussions.byRequest('req-1'), saveDiscussion(decision()), saveDiscussion(decision(2))])
      await expect(query).rejects.toThrow(/工作区与主人/);
  }
});

it('旧备份与缺少原件的历史决定均可恢复，修订断档或跨主人决定不能通过账本核验', async () => {
  const sources = { workspace: identity.workspacePath };
  for (const name of ['stateDirectory', 'sessions', 'storages', 'attachments']) {
    sources[name] = join(root, name);
    await mkdir(sources[name]);
  }
  await writeFile(join(sources.workspace, 'AGENTS.md'), '# 24私助');
  const context = { workspace: sources.workspace, workspaceId: identity.workspaceId,
    ownerOpenId: 'owner', host: { get: () => null }, sourceRoots: Object.values(sources) };
  async function check(name) {
    const backup = await new WorkspaceBackup(sources, db).create(join(root, 'backups'), { credentialReferences: [], watermarks: [] });
    const restore = await inspectRecovery(context, backup.backupDir, join(root, name), false);
    return restore.steps.find(step => step.id === 'ledger');
  }
  await rewindLedger(db, 40);
  expect(await check('legacy')).toMatchObject({ status: 'passed', evidence: { schema: 40 } });
  await db.migrate(identity);
  const first = await saveDiscussion(decision());
  expect(await check('current')).toMatchObject({ status: 'passed', evidence: { counts: { project_discussion: 1 } } });
  await db.query('delete from pa24.review_decision');
  await db.query('delete from pa24.note_material');
  await db.query('delete from pa24.note_version');
  await db.query('delete from pa24.note');
  const revoked = await saveDiscussion({ ...decision(2), revoked: true });
  expect(await check('history')).toMatchObject({ status: 'passed' });
  const restored = new SqliteDb(join(root, 'history', 'pa24.db'));
  try {
    expect(await createRepos(restored).projectDiscussions.history('p1', 'n1')).toEqual([first, revoked]);
    const records = (await restored.query('select * from pa24.project_discussion')).rows;
    expect(sessionReferences({ project_discussion: records }, sources.workspace))
      .toMatchObject([{ id: first.sessionId, history: true, parent: null }]);
  } finally { await restored.close(); }
  await db.query("update pa24.project_discussion set owner_open_id = 'other' where revision = 1");
  expect(await check('wrong-owner')).toMatchObject({ status: 'failed', message: expect.stringContaining('项目讨论') });
  await db.query('delete from pa24.project_discussion where revision = 1');
  expect(await check('gap')).toMatchObject({ status: 'failed', message: expect.stringContaining('项目讨论') });
});

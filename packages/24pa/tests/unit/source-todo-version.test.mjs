import { afterEach, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { SourceRegistry, unknownCapabilities } from '../../lib/source-registry.js';
import { SourceTodoReader } from '../../lib/source-todo-reader.js';
import { SourceTodo } from '../../lib/source-todo.js';
import { SourceTodoWrites } from '../../lib/source-todo-writes.js';
import { todoPending, todoResult } from '../../lib/todo-reference.js';
import { todoObservation } from '../../lib/source-todo-version.js';
import { ExternalOperations } from '../../lib/external-operations.js';
import { todoProof } from '../../lib/source-write-proof.js';
import { ChangedWork } from '../../lib/ontology-business.js';

const cleanup = [];
afterEach(async () => { for (const stop of cleanup.splice(0)) await stop(); });

async function setup(platform = 'feishu') {
  const root = await mkdtemp(join(tmpdir(), 'pa24-todo-version-'));
  const file = join(root, 'ledger.db');
  let db, repos, writes;
  cleanup.push(async () => { await db?.close(); await rm(root, { recursive: true, force: true }); });
  const source = { id: 'a', domain: 'todo', platform, name: '本人', purpose: 'personal', ownerId: 'owner',
    resourceKind: platform === 'feishu' ? 'tasklist' : 'authorized_scope', resourceId: platform === 'feishu' ? 'a' : 'authorized',
    filter: 'all', access: 'readwrite', enabled: true };
  const config = { ...DEFAULT_CONFIG, sources: { version: 1, entries: [source], defaults: { todo: 'a', calendar: null },
    mappings: [], meetingDurationMinutes: null } };
  const locks = new Map();
  const gate = async (key, f) => {
    const current = (locks.get(key) ?? Promise.resolve()).then(f);
    locks.set(key, current.catch(() => {}));
    return current;
  };
  const state = { connection: 'original', owner: 'owner', permission: 'allowed', calls: [],
    task: { guid: 'same', summary: '同名', completed_at: '0', mode: 2, tasklists: [{ tasklist_guid: 'a' }],
      creator: { id: 'owner', type: 'user' }, members: [{ id: 'owner', type: 'user', role: 'assignee' }] },
    todo: { todo_id: 'same', title: '同名', status: 'proceed', user_status: 'accept', creator: { userid: 'other' },
      followers: ['owner', 'other'].map(userid => ({ userid, user_status: 'accept' })) } };
  const registry = new SourceRegistry({ gate, config: () => config, repo: () => repos.sources,
    connectionHash: () => state.connection, probe: async () => ({ state: 'verified', checkedAt: new Date().toISOString(),
      identity: { platform, ownerId: state.owner, authority: 'isolated' }, resource: { kind: source.resourceKind, id: source.resourceId },
      capabilities: { ...unknownCapabilities(), read: 'allowed', create: state.permission }, message: '' }) });
  const lark = async args => {
    if (args[2] === 'get') return { data: { task: structuredClone(state.task) } };
    const data = JSON.parse(args[args.indexOf('--data') + 1]);
    state.calls.push(data);
    Object.assign(state.task, args[2] === 'create' ? data : data.task);
    state.afterWrite?.();
    return { data: { task: structuredClone(state.task) } };
  };
  const wecom = async args => {
    if (args[1] === 'get') return { data: { items: [{ ...structuredClone(state.todo), success: true }] } };
    const [body] = JSON.parse(args[args.indexOf('--items') + 1]);
    state.calls.push(body);
    state.todo.user_status = 'finished';
    state.todo.followers[0].user_status = 'finished';
    return { data: { items: [{ todo_id: body.todo_id, success: true }] } };
  };
  const reader = new SourceTodoReader({ timeZone: () => config.timeZone, lark, wecom });
  const restart = async () => {
    await db?.close();
    db = new SqliteDb(file);
    await db.migrate();
    repos = createRepos(db);
    const todos = new SourceTodo({ operation: id => repos.operations.get(id) });
    writes = new SourceTodoWrites({ config: () => config, registry, todos, reader, gate, repos: () => repos,
      external: new ExternalOperations(() => repos.operations), lark, wecom, notify: async () => {} });
  };
  await restart();
  const createTarget = await registry.bind('todo', { sourceId: source.id }, 'create');
  const target = await registry.bind('todo', { sourceId: source.id }, 'read');
  const work = await repos.workItems.insert({ id: 'work', title: '待办', role: 'tasks', instruction: '本次操作',
    origin: 'local', parent_session_id: 'parent', child_session_id: 'child', delivery: 'parent', status: 'running' });
  const observe = async () => todoObservation(target, await reader.object(target, 'same'));
  function grant(kind, previous, fields = {}) {
    const item = { ...work, mandate_id: kind };
    const guard = { operationId: `granted:${kind}:task_${kind}`, expectedVersion: previous?.version, check: async () => {} };
    const args = { sourceId: source.id, _sourceTarget: kind === 'create' ? createTarget : target, _authorization: { mandateId: kind },
      ...(previous ? { guid: previous.guid, objectId: previous.objectId } : {}), ...fields };
    return { guard, args, run: () => writes.write(item, kind, args, guard), operation: () => repos.operations.get(guard.operationId) };
  }
  const recover = async change => {
    const row = await change.operation();
    const proof = await todoProof(row, target, reader);
    if (proof.reason) throw new Error(proof.reason);
    return writes.completeWrite(row, proof);
  };
  return { state, source, grant, observe, restart, recover };
}

it('同一授权并发仅创建一次，改期只动截止，完成保留原截止，重启不覆盖首次核验', async () => {
  const { state, grant, restart } = await setup();
  const create = grant('create', null, { summary: '同名' });
  const [first, again] = await Promise.all([create.run(), create.run()]);
  expect(first.todoReadback).toMatchObject({ guid: 'same', dueDate: null, status: 'open' });
  expect(again.todoReadback).toEqual(first.todoReadback);
  const change = grant('update', first.todoReadback, { due: '2027-01-01' });
  const moved = await change.run();
  expect(moved.todoReadback).toMatchObject({ dueDate: '2027-01-01', dueAt: null, dueHasTime: false });
  expect(moved.todoReadback.version).not.toBe(first.todoReadback.version);
  await expect(grant('complete', first.todoReadback).run()).rejects.toThrow(/版本已变化/);
  const complete = grant('complete', moved.todoReadback);
  complete.guard.previousOperationId = moved.operationId;
  expect((await complete.run()).todoReadback).toMatchObject({ status: 'completed', dueDate: '2027-01-01' });
  await restart();
  const replay = await change.run();
  expect(replay).toMatchObject({ reused: true, todoReadback: moved.todoReadback, verification: { state: 'mismatch' } });
  const operation = await change.operation();
  const delivered = verification => todoResult({ id: 'work', mandate_id: 'update', active_worker_run_id: 'run' }, { operation, verification });
  const original = delivered(moved.verification);
  for (const text of ['改期', '原件 same', '负责人 我', '2027-01-01', '平台状态 未完成']) expect(original.text).toContain(text);
  for (const check of [replay.verification, { state: 'pending' }]) {
    expect(delivered(check)).toMatchObject({ version: null });
    expect(delivered(check).text).not.toContain('平台状态');
    expect(delivered(check).text).toContain('平台已接收');
  }
  expect(delivered(replay.verification).text).toContain('差异');
  expect(operation).toMatchObject({ attempt: 2, receipt: { todoReadback: moved.todoReadback } });
  expect(state.calls.map(call => call.update_fields)).toEqual([undefined, ['due'], ['completed_at']]);
});

it('名称、临时链接及顺序不决定版本，清单、提醒、成员与描述变更使旧引用失效', async () => {
  const { state, observe, grant } = await setup();
  const t = state.task;
  t.members.push({ id: 'second', role: 'follower', type: 'user' });
  const before = await observe();
  t.members.reverse(); t.members[0].name = '新名称'; t.url = 'temporary';
  expect((await observe()).version).toBe(before.version);
  for (const field of [{ description: '变更' }, { reminders: [{ minutes: 30 }] }, { members: t.members.slice(1) },
    { tasklists: [...t.tasklists, { tasklist_guid: 'b' }] }, { mode: 1 }]) {
    state.task = { ...t, ...field };
    await expect(grant('update', before, { due: '2027-01-02' }).run()).rejects.toThrow(/版本已变化/);
  }
  state.task.tasklists = [];
  await expect(grant('complete', before).run()).rejects.toThrow(/清单/);
  expect(state.calls).toEqual([]);
});

it('阻断额外字段、对象替换、权限收紧、改绑与在最后一次检查时撤权', async () => {
  const { state, observe, grant, source } = await setup();
  const before = await observe();
  for (const fields of [{ plannedAt: null }, { summary: '篡改' }, { _operationId: '替换' }, { objectId: '串单' }]) {
    await expect(grant('update', before, { due: '2027-01-02', ...fields }).run()).rejects.toThrow();
  }
  const complete = grant('complete', before);
  await expect(grant('complete', before, { due: '2027-01-01' }).run()).rejects.toThrow(/参数/);
  await expect(grant('complete', before, { effect: ['whole'] }).run()).rejects.toThrow(/参数/);
  state.connection = 'changed'; await expect(complete.run()).rejects.toThrow(/连接/);
  state.connection = 'original'; state.permission = 'unknown'; await expect(complete.run()).rejects.toThrow(/权限/);
  state.permission = 'allowed'; source.access = 'read'; await expect(complete.run()).rejects.toThrow(/读取/);
  source.access = 'readwrite'; state.owner = 'other'; await expect(complete.run()).rejects.toThrow();
  state.owner = 'owner';
  const revoked = new ChangedWork();
  complete.guard.check = async () => { if (await complete.operation()) throw revoked; };
  await expect(complete.run()).rejects.toBe(revoked);
  expect((await complete.operation()).status).toBe('failed');
  expect(state.calls).toEqual([]);
});

it('企微多人完成不能擅自扩大为整项，本人完成保留整体未完成状态', async () => {
  const { state, observe, grant } = await setup('wecom');
  const before = await observe();
  await expect(grant('complete', before).run()).rejects.toThrow(/多个负责人/);
  await expect(grant('complete', before, { effect: 'whole' }).run()).rejects.toThrow(/创建者/);
  const result = await grant('complete', before, { effect: 'self' }).run();
  expect(result.todoReadback).toMatchObject({ status: 'open', ownerStatus: 'finished' });
  expect(state.calls).toEqual([{ todo_id: 'same', finished_all: false }]);
});

it('改期后未授权字段也变动不生成回读依据，重放不以现在的原件补造历史', async () => {
  const { state, observe, grant } = await setup();
  const change = grant('update', await observe(), { due: '2027-01-02' });
  state.afterWrite = () => { state.task.summary = '外部修改'; };
  expect((await change.run()).verification.state).toBe('mismatch');
  state.task.summary = '同名';
  expect((await change.run()).verification.state).toBe('mismatch');
  expect((await change.operation()).receipt.todoReadback).toBeUndefined();
  expect(state.calls).toHaveLength(1);
});

it('已发送后断线重启只能核对原操作，不能换参数或重写', async () => {
  const { state, observe, grant, restart, recover } = await setup();
  const change = grant('update', await observe(), { due: '2027-01-01' });
  state.afterWrite = () => { throw Error('断线'); };
  await expect(change.run()).rejects.toThrow(/断线/);
  await restart();
  expect((await change.operation()).status).toBe('unknown');
  const pending = todoPending(await change.operation());
  for (const value of ['原件 same', '改期', '飞书', '同名', change.guard.operationId]) expect(pending).toContain(value);
  await expect(change.run()).rejects.toThrow(/未知/);
  change.args.due = '2027-01-02';
  await expect(change.run()).rejects.toThrow(/请求不符/);
  state.task.description = '无关变更';
  await expect(recover(change)).rejects.toThrow(/范围之外/);
  expect((await change.operation()).status).toBe('unknown');
  delete state.task.description;
  await recover(change);
  expect(await change.operation()).toMatchObject({ status: 'succeeded', receipt: { settledBy: 'found',
    todoReadback: { guid: 'same', dueDate: '2027-01-01' } } });
  expect(state.calls).toHaveLength(1);
});

it('不能把飞书会签的个人完成请求扩大成整项', async () => {
  const { state, observe, grant } = await setup();
  state.task.members.push({ id: 'other', type: 'user', role: 'assignee' });
  state.task.mode = 1;
  const before = await observe();
  await expect(grant('complete', before).run()).rejects.toThrow(/多个负责人/);
  await expect(grant('complete', before, { effect: 'self' }).run()).rejects.toThrow(/会签/);
  expect(state.calls).toEqual([]);
});

it('查成功回执也要核验当前授权，缺少首次读回不能继续引用', async () => {
  const { state, grant } = await setup();
  const create = grant('create', null, { summary: '同名' });
  state.afterWrite = () => { state.task.members = []; };
  const first = await create.run();
  expect(first.todoReadback).toBeUndefined();
  state.task.members = [{ id: 'owner', type: 'user', role: 'assignee' }];
  expect((await create.run()).todoReadback).toBeUndefined();
  create.guard.check = async () => { throw new ChangedWork(); };
  await expect(create.run()).rejects.toBeInstanceOf(ChangedWork);
  expect(state.calls).toHaveLength(1);
});

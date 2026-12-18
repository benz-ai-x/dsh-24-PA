import { afterEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { routingFixture } from '../helpers/routing-runtime.mjs';
import { installBusinessSkill } from '../helpers/superagent-dispatch.mjs';

const todo = (id, name = '同名') => ({ id, domain: 'todo', platform: 'feishu', name, purpose: 'personal', ownerId: 'owner',
  resourceKind: 'tasklist', resourceId: 'list-' + id, filter: 'all', access: 'readwrite', enabled: true });
let f;
afterEach(async () => { await f?.cleanup(); f = null; });

async function start(actions = ['task_create'], selectors = {}) {
  const sources = { version: 1, entries: [todo('a'), todo('b')], defaults: { todo: 'a', calendar: null },
    mappings: [{ domain: 'todo', kind: 'project', name: '项目', sourceId: 'b' }], meetingDurationMinutes: null };
  f = await routingFixture({ stubLark: true, config: { sources, enabledWorkers: ['tasks', 'skill'], extraBusinessSkills: ['todo-digest'] } });
  const { rt } = f, { workspaceBinding } = rt;
  const { entry } = await installBusinessSkill(rt, { tools: ['pa24_work'], actions });
  rt.config.extraBusinessSkills = [entry.name];
  const command = (op, args) => rt.taskPlans.submit({ op, requestId: randomUUID(), workspaceBinding, ...args });
  const { plan: draft } = await command('save', { title: '固定待办目标', skillId: 'managed:' + entry.id, selectors,
    timing: { type: 'daily', time: '09:00:00' }, delivery: { channel: 'none' } });
  const base = { id: draft.id, workspaceBinding };
  const rebind = async original => {
    const { fingerprint } = await rt.taskPlans.preview({ ...base, rebind: true });
    return (await command('rebind', { ...base, expectedRevision: original.revision, confirm: true, fingerprint })).plan;
  };
  const plan = await rebind(draft);
  const { fingerprint } = await rt.planEngine.previewRun(base);
  const { run } = await command('run', { ...base, fingerprint, confirm: true });
  await rt.skillRuns.recover();
  await vi.waitFor(() => expect(f.agents.has(run.session_id)).toBe(true), { timeout: 5000 });
  const work = async args => {
    const before = (await f.larkCalls()).length;
    const result = await rt.workerActions.run({ action: 'task_create', summary: '校验写入目标', ...args }, f.agents.get(run.session_id))
      .catch(error => ({ denied: error.message }));
    return { result, ...await platformCalls(before) };
  };
  return { work, sources: rt.config.sources, plan, base, rebind };
}

async function platformCalls(before = 0) {
  const calls = (await f.larkCalls()).slice(before).map(row => row.args);
  return {
    writes: calls.filter(([group, , verb]) => group === 'task' && ['create', 'delete', 'patch', 'add'].includes(verb)),
    reads: calls.filter(([, resource, verb]) => (resource === 'tasks' && verb === 'get') || (resource === 'tasklists' && verb === 'tasks')),
  };
}

it('修改默认清单后仅明确重配才能换目标，原运行仍只写入原清单', async () => {
  const { work, sources, rebind, plan, base } = await start();
  sources.defaults.todo = 'b';
  sources.entries[0].filter = 'following';
  await f.rt.workspaceSources.registry.synchronize();
  expect((await f.rt.planEngine.previewRun(base)).authorization.targets[0].target.sourceId).toBe('a');
  expect((await rebind(plan)).task_authorization.targets[0].target.sourceId).toBe('b');
  const { result, writes } = await work({ sourceId: 'a' });
  expect(result.sourceId).toBe('a');
  expect(writes).toHaveLength(1);
  expect(JSON.parse(writes[0][writes[0].indexOf('--data') + 1]).tasklists[0].tasklist_guid).toBe('list-a');
});

it.each([
  ['换渠道', { channel: 'wecom' }, /固定授权/],
  ['换清单', { tasklistId: 'list-b' }, /固定来源不符/],
  ['换项目', { project: '项目' }, /固定授权/],
  ['换来源', { sourceId: 'b' }, /固定授权/],
  ['同名来源', { sourceId: '同名' }, /唯一来源/],
  ['未授权动作', { action: 'task_assign' }, /操作范围/],
  ['只读', {}, /授权范围已变更/, c => { c.entries[0].access = 'read'; }],
  ['停用', {}, /授权范围已变更/, c => { c.entries[0].enabled = false; }],
  ['移除', {}, /授权范围已变更/, c => { c.entries.shift(); c.defaults.todo = 'b'; }],
  ['换资源', {}, /授权范围已变更/, c => { c.entries[0].resourceId = 'list-new'; }],
  ['换账户', {}, /主人身份/, () => f.larkNext({ ownerOpenId: 'other' })],
  ['重新登记', {}, /重新登记/, async c => {
    const removed = c.entries.shift();
    c.defaults.todo = 'b';
    await f.rt.workspaceSources.registry.synchronize();
    c.entries.unshift(removed);
  }],
])('已确认计划遇到%s时拒绝越界读写', async (_, args, reason, change) => {
  const { work, sources, base } = await start();
  if (change) { await change(sources); await f.rt.workspaceSources.registry.synchronize(); }
  const { result, writes, reads } = await work(args);
  expect({ writes, reads }).toEqual({ writes: [], reads: [] });
  expect(result.denied ?? result.reason).toMatch(reason);
  if (!result.denied) expect(result.businessExecuted).toBe(false);
  if (change) await expect(f.rt.planEngine.previewRun(base)).rejects.toThrow();
});

it('计划预览不能以同名来源代替唯一编号', async () => {
  await expect(start(['task_create'], { todo: { sourceId: '同名' } })).rejects.toThrow(/多项|唯一/);
  expect((await platformCalls()).writes).toEqual([]);
});

it('计划可读已授权的第二个来源，后来新增的来源不自动获得读取授权', async () => {
  const { work, sources } = await start(['task_list', 'task_get', 'task_create']);
  sources.entries.push(todo('c', '新增'));
  await f.rt.workspaceSources.registry.synchronize();
  const refused = await work({ action: 'task_list', sourceId: 'c' });
  expect(refused).toMatchObject({ writes: [], reads: [], result: { total: null } });
  const allowed = await work({ action: 'task_list', sourceId: 'b' });
  expect(allowed.writes).toEqual([]);
  expect(allowed.reads.length).toBeGreaterThan(0);
});

it('待办不在获准清单中时拒绝修改', async () => {
  const { work } = await start(['task_update']);
  const other = { guid: 'task-b', summary: '清单 B 的待办', tasklistId: 'list-b', status: 'open', members: [{ id: 'owner', type: 'user', role: 'assignee' }] };
  await appendFile(join(f.root, 'lark-stub.json.tasks.jsonl'), JSON.stringify(other) + '\n');
  const { result, writes } = await work({ action: 'task_update', guid: other.guid, due: '2027-02-03' });
  expect(writes).toEqual([]);
  expect(result).toMatchObject({ businessExecuted: false, reason: expect.stringContaining('不在已登记清单中') });
});

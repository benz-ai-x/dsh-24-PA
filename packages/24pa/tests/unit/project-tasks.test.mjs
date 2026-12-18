import { afterEach, describe, expect, it } from 'vitest';
import { appendFile, chmod } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fixture, join, readFile, writeFile } from '../helpers/runtime.mjs';
import { captureBusinessReads } from '../../lib/business-read-scope.js';
import { readProjectTasks } from '../../lib/project-tasks.js';

const cleanups = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });
const list = id => ({ id, name: id, domain: 'todo', platform: 'feishu', purpose: 'project', ownerId: 'owner',
  resourceKind: 'tasklist', resourceId: id, filter: 'responsible', access: 'readwrite', enabled: true });

async function setup() {
  const f = await fixture();
  cleanups.push(f.cleanup);
  const rt = f.rt, state = join(f.root, 'lark.json'), bin = join(f.root, 'lark-cli');
  await writeFile(state, JSON.stringify({ ownerOpenId: 'owner', appId: 'cli_test_app' }));
  await writeFile(bin, '#!/usr/bin/env node\nprocess.env.PA24_LARK_STUB_STATE=' + JSON.stringify(state)
    + ';\nawait import(' + JSON.stringify(resolve('tests/helpers/stub-lark-cli.mjs')) + ');\n');
  await chmod(bin, 0o755);
  f.options.larkCliBin = bin;
  const sources = { version: 1, entries: [list('a'), list('b')], defaults: { todo: 'a', calendar: null },
    mappings: [], meetingDurationMinutes: null };
  const path = await f.workspace('projects', { mode: 'feishu', storage: 'sqlite', ownerOpenId: 'owner',
    tasklistId: 'a', folderToken: 'folder', enabledWorkers: ['tasks'], sources });
  await rt.bind(path);
  const local = f.agents.get(await rt.openLocalSession());
  const delegate = async title => {
    const { workId } = await rt.delegate({ worker: 'tasks', title, instruction: title }, local);
    return args => rt.workerActions.run(args, { id: workId });
  };
  const work = await delegate('建立展陈项目');
  const context = { repos: rt.repos, todos: rt.workspaceSources.todos, registry: rt.workspaceSources.registry };
  const project = await work({ action: 'project_create', name: '星桥', goal: '展陈' });
  const { projectId } = project;
  const create = (sourceId, summary) => work({ action: 'task_create', projectId, sourceId, summary, due: '2020-05-01' });
  const calls = () => readFile(state + '.calls.jsonl', 'utf8');
  const change = async (guid, patch) => {
    const file = state + '.tasks.jsonl';
    const original = (await readFile(file, 'utf8')).trim().split('\n').map(JSON.parse).findLast(row => row.guid === guid);
    await appendFile(file, JSON.stringify({ ...original, ...patch }) + '\n');
  };
  return { ...f, ...context, path, projectId, work, create, change, delegate, calls, entries: rt.config.sources.entries,
    read: () => readProjectTasks(context, projectId), progress: () => work({ action: 'project_progress', projectId }),
    page: (refresh = false, args = {}) => rt.workspaceSources.todos.query({ projectId, ...args }, refresh),
    report: () => rt.digest.manualTemplate(rt.workspaceSkills.catalog.builtinAll().find(s => s.metadata?.kind === 'morning' && s.metadata.track === 'template'), {}),
  };
}

describe('S49 项目身份、项目待办和今日汇总（SQLite）', () => {
  it('同一交办重放复用项目，异参不改目标，另一次交办允许同名，旧项目仍能查询', async () => {
    const f = await setup();
    const args = { action: 'project_create', name: '星桥', goal: '展陈', requestId: '模型自填' };
    const repeated = await Promise.all([f.work(args), f.work(args)]);
    expect(repeated.map(p => p.projectId)).toEqual([f.projectId, f.projectId]);
    await expect(f.work({ ...args, goal: '培训' })).rejects.toThrow(/不能覆盖/);
    const other = await (await f.delegate('另建培训项目'))({ ...args, goal: '培训' });
    expect(other.projectId).not.toBe(f.projectId);
    const digest = await f.report();
    expect(digest).toContain(f.projectId);
    expect(digest).toContain(other.projectId);
    expect((await f.repos.projects.findByName('星桥')).map(row => row.goal).sort()).toEqual(['展陈', '培训'].sort());
    await f.repos.projects.create({ id: 'prj-1122334455667788', name: '星桥', goal: '旧项目' });
    expect(await f.work({ action: 'project_progress', projectId: 'prj-1122334455667788' }))
      .toMatchObject({ goal: '旧项目', next: null, missing: [expect.stringContaining('不能据此判断')] });
  });

  it('读原位置的最新观测，项目进展和今日汇总不拿旧任务副本冒充现况', async () => {
    const f = await setup();
    const task = await f.create('a', '旧标题');
    await f.change(task.guid, { summary: '交付说明', status: 'completed' });
    await f.page(true);
    const before = await f.calls();
    const read = await f.read();
    expect(read).toMatchObject({ tasks: [{ objectId: task.objectId, sourceId: 'a', guid: task.guid,
      status: 'completed', checkedAt: expect.any(String), summary: '交付说明' }], missing: [] });
    expect(await f.progress()).toMatchObject({ total: 1, completed: 1, next: null, remaining: [], cached: true });
    expect(await f.calls()).toBe(before);
    expect(await f.report()).toContain('项目「星桥」：1/1 完成');
    await f.change(task.guid, { deleted: true });
    expect((await f.page(true)).tasks).toEqual([]);
    expect(await f.read()).toMatchObject({ tasks: [], missing: [expect.any(String)] });
    expect(await f.progress()).toMatchObject({ total: 0, completed: 0, next: null });
    expect(await f.report()).not.toMatch(/旧标题|交付说明|1\/1 完成/);
  });

  it('删除原清单、同名重建或换绑后不借另一清单的同一对象复原关联，独立项目待办保留', async () => {
    const f = await setup();
    const secret = await f.create('a', '受限标题');
    const independent = await f.create('b', '独立待办');
    await f.change(secret.guid, { tasklists: [{ tasklist_guid: 'a' }, { tasklist_guid: 'b' }] });
    const all = await f.page(true);
    expect(all.tasks.find(row => row.guid === secret.guid).locations.map(row => row.sourceId)).toEqual(['a']);
    const [original] = f.entries.splice(0, 1);
    f.rt.config.sources.defaults.todo = 'b';
    await f.registry.synchronize();
    const check = async () => {
      const progress = await f.progress();
      expect(progress).toMatchObject({ total: 1, next: { guid: independent.guid }, missing: [expect.any(String)] });
      const page = await f.page();
      expect(page.tasks.map(row => row.guid)).toEqual([independent.guid]);
      expect(page.complete).toBe(false);
      expect(JSON.stringify([progress, page, await f.read()])).not.toContain('受限标题');
      expect(JSON.stringify(progress)).not.toContain(secret.guid);
      const digest = await f.report();
      expect(digest).toContain('独立待办');
      expect(digest).not.toMatch(/受限标题|0\/2 完成|0\/1 完成/);
    };
    expect((await f.todos.query({ sourceId: 'b' }, false)).tasks.some(task => task.guid === secret.guid)).toBe(true);
    await check();
    f.entries.push(original);
    await f.registry.synchronize();
    expect((await f.page(true)).tasks.map(row => row.guid)).toEqual([independent.guid]);
    await check();
    original.ownerId = 'other';
    await f.registry.synchronize();
    await check();
  });

  it('核对第二份清单时撤掉第一份清单，不返回已读到的受限内容', async () => {
    const f = await setup();
    await f.create('a', '旧清单上的待办');
    const bin = f.options.larkCliBin;
    const pause = `
      if (process.argv.includes('b') && process.argv.includes('tasks')) {
        const fs = await import('node:fs');
        fs.writeFileSync(${JSON.stringify(bin + '.ready')}, 'ready');
        for (let i = 0; i < 200 && !fs.existsSync(${JSON.stringify(bin + '.resume')}); i++)
          await new Promise(resolve => setTimeout(resolve, 25));
      }
    `;
    await writeFile(bin, (await readFile(bin, 'utf8')).replace('await import(', pause + 'await import('));
    const page = f.page(true);
    await expect.poll(() => readFile(bin + '.ready', 'utf8').catch(() => ''), { timeout: 5000 }).toBe('ready');
    f.entries[0].enabled = false;
    await f.registry.synchronize();
    await writeFile(bin + '.resume', 'resume');
    await expect(page).rejects.toThrow(/来源或角色已改变/);
  });

  it('负责人、平台核验、原回执和后台读取范围缺一时不返回受限内容', async () => {
    const f = await setup();
    const task = await f.create('a', '受限待办');
    let scope;
    expect((await captureBusinessReads(f.read, async value => { scope = value; }, [])).tasks).toEqual([]);
    expect(scope).toEqual({ version: 1, complete: false, targets: [] });
    expect((await captureBusinessReads(f.read, async value => { scope = value; }, [task.sourceTarget])).tasks).toHaveLength(1);
    expect(scope).toMatchObject({ complete: true, targets: [task.sourceTarget] });
    f.entries[0].filter = 'following';
    expect((await f.read()).tasks).toEqual([]);
    expect((await f.page()).tasks).toEqual([]);
    expect((await f.page(false, { role: 'responsible' })).tasks.map(row => row.guid)).toEqual([task.guid]);
    f.entries[0].filter = 'responsible';
    const registration = await f.repos.sources.get('a');
    const proof = await f.repos.sources.evidence('a');
    await f.repos.sources.saveEvidence(registration, proof.connection_hash, { ...proof.evidence,
      capabilities: { ...proof.evidence.capabilities, read: 'denied' } });
    expect((await f.read()).tasks).toEqual([]);
    expect((await f.page()).tasks).toEqual([]);
    expect(await f.report()).not.toContain('受限待办');
    await f.registry.check('a');
    expect((await f.read()).tasks).toHaveLength(1);
    const operation = await f.repos.operations.get(task.operationId);
    await f.repos.operations.update(task.operationId, { status: 'succeeded', receipt: { ...operation.receipt, guid: 'wrong' } });
    expect((await f.read()).tasks).toEqual([]);
    expect((await f.page(true)).tasks).toEqual([]);
    expect(JSON.stringify(await f.progress())).not.toContain('受限待办');
  });
});

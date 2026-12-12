import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { SourceRegistry, unknownCapabilities } from '../../lib/source-registry.js';
import { SourceTodoReader } from '../../lib/source-todo-reader.js';
import { SourceTodo } from '../../lib/source-todo.js';
import { selectTodo } from '../../lib/todo-page.js';

const source = (id, name, platform = 'feishu') => ({ id, name, domain: 'todo', platform, purpose: 'personal',
  ownerId: 'owner', resourceKind: platform === 'feishu' ? 'tasklist' : 'authorized_scope',
  resourceId: platform === 'feishu' ? id : 'authorized', filter: 'all', access: 'readwrite', enabled: true });
const task = (guid, lists = ['a']) => ({ guid, summary: '交付报告', completed_at: '0', mode: 2,
  creator: { id: 'colleague', name: '同事', type: 'user' }, members: [{ id: 'owner', name: '本人', role: 'assignee', type: 'user' }],
  tasklists: lists.map(tasklist_guid => ({ tasklist_guid })), due: { timestamp: String(Date.parse('2030-01-01T00:00:00Z')), is_all_day: false } });
const wecomTask = todo_id => ({ todo_id, title: '交付报告', status: 'proceed', user_status: 'finished', creator: { userid: 'owner' },
  followers: [{ userid: 'owner', user_status: 'finished' }, { userid: 'other', user_status: 'accept' }],
  deadline: { type: 'date', value: '2030-01-02' } });

describe('跨来源待办的当页引用（SQLite）', () => {
  let access, root, db, service, registry, config, feishu, wecom, calls, offline, failedDetail;
  const show = async (args = {}, refresh = true) => {
    let page;
    const result = await service.query(args, refresh, true, async value => { page = JSON.parse(JSON.stringify(value)); });
    expect(page.tasks.map(row => row.objectId)).toEqual(result.tasks.map(row => row.objectId));
    expect(result).not.toHaveProperty('text');
    return page;
  };
  beforeEach(async () => {
    access = {};
    root = await mkdtemp(join(tmpdir(), 'pa24-page-'));
    db = new SqliteDb(join(root, 'ledger.db'));
    await db.migrate();
    const repos = createRepos(db);
    config = { ...DEFAULT_CONFIG, ownerOpenId: 'owner', timeZone: 'Asia/Shanghai', sources: { version: 1,
      entries: [source('a', '个人清单'), source('w', '企业范围', 'wecom')], mappings: [],
      defaults: { todo: 'a', calendar: null }, meetingDurationMinutes: null } };
    const gate = (_key, action) => action();
    registry = new SourceRegistry({ repo: () => repos.sources, config: () => config, connectionHash: () => 'connection', gate,
      probe: async row => ({ state: 'verified', checkedAt: new Date().toISOString(), message: 'verified',
        identity: { platform: row.platform, ownerId: row.id === 'a' ? access.owner ?? 'owner' : 'owner', authority: 'test' },
        resource: { kind: row.resourceKind, id: row.resourceId }, capabilities: { ...unknownCapabilities(), read: row.id === 'a' ? access.read ?? 'allowed' : 'allowed' } }) });
    await registry.synchronize();
    feishu = [task('same')]; wecom = [wecomTask('same')]; calls = []; offline = false; failedDetail = null;
    const reader = new SourceTodoReader({ timeZone: () => config.timeZone,
      lark: async args => {
        calls.push(args[2]);
        if (offline) throw Error('platform offline');
        if (args[2] === 'tasks') return { data: { items: feishu, has_more: false } };
        const id = args[args.indexOf('--task-guid') + 1];
        if (id === failedDetail) throw Error('detail unavailable');
        return { data: { task: feishu.find(row => row.guid === id) } };
      },
      wecom: async args => { calls.push(args[1]); return { data: { items: wecom, has_more: false } }; },
    });
    service = new SourceTodo({ config: () => config, registry, projection: () => repos.sourceProjection,
      read: async target => ({ ...await reader.read(target), observedAt: new Date('2026-12-12T00:00:00Z') }),
      localTasks: async () => [], relations: async () => [], gate });
  });
  afterEach(async () => { await db.close(); await rm(root, { recursive: true, force: true }); });

  it('同标题同 GUID 的两平台对象只按原页唯一位置选择，不额外读取详情', async () => {
    const page = await show();
    expect(calls).toEqual(['tasks', 'get', 'list']);
    expect(page).toMatchObject({ fresh: false, complete: false, total: null, hasMore: false });
    for (const text of ['飞书「个人清单」', '企微「企业范围」', '负责人 本人', '创建人 同事', '创建人 我', '交办关系未核实',
      '2030-01-01 08:00:00', '2030-01-02', '平台未完成，本人份额已完成', '总数未知', '无独立关注角色', '工作成果']) {
      expect(page.text).toContain(text);
    }
    expect(page.text).not.toContain('2030-01-02 00');
    expect(page.text).not.toContain('我关注');
    const first = selectTodo(page, '飞书'), second = selectTodo(page, '企微');
    expect(first.objectId).not.toEqual(second.objectId);
    expect(first.guid).toBe(second.guid);
    expect(first.version).not.toBe(second.version);
    for (const key of ['1', '个人清单']) expect(selectTodo(page, key)).toEqual(first);
    for (const key of ['2', '企业微信', '企业范围']) expect(selectTodo(page, key)).toEqual(second);
    for (const key of ['', ' ', '01', '1 ', '第1条', '3', '交付报告', '个人', 'same', first.objectId]) expect(() => selectTodo(page, key)).toThrow();
    page.tasks[0].locations[0].version = null;
    expect(() => selectTodo(page, '1')).toThrow(/版本/);
  });

  it('失败和命中旧缓存均不可引用，企微覆盖不全时只允许确实读到的项，即使观察时间相同', async () => {
    await show();
    const cached = await show({}, false);
    expect(cached.text).toContain('缓存');
    expect(calls).toHaveLength(3);
    expect(() => selectTodo(cached, '飞书')).toThrow();
    offline = true; wecom = [wecomTask('new')];
    const page = await show();
    expect(page.text).toContain('读取失败');
    expect(() => selectTodo(page, '飞书')).toThrow();
    expect(selectTodo(page, '企微').guid).toBe('new');
    expect(page.tasks.map(row => row.guid)).toEqual(['new']);
    expect(selectTodo(page, '1').guid).toBe('new');
  });

  it('授权收紧或登录身份改变后，已缓存的标题和人员不得发给执行者或主人', async () => {
    feishu[0].summary = '旧标题';
    expect((await show()).text).toContain('旧标题');
    for (const change of [{ read: 'denied' }, { owner: 'someone_else' }]) {
      access = change;
      const page = await show();
      expect(page.text).toContain('读取失败');
      expect(page.text).not.toMatch(/旧标题|创建人 同事/);
      expect(page.tasks.map(t => t.locations[0].sourceId)).toEqual(['w']);
    }
  });

  it('飞书失败详情不能用列表摘要补证，成功项可继续引用，旧页编号不随重排变化', async () => {
    feishu.push({ ...task('later'), due: null });
    failedDetail = 'same';
    const original = await show({ channel: 'feishu' });
    expect(original.text).toContain('详情未核验');
    expect(() => selectTodo(original, '1')).toThrow();
    expect(() => selectTodo(original, '飞书')).toThrow();
    failedDetail = null;
    feishu[1].due = { timestamp: '0', is_all_day: false };
    const next = await show({ channel: 'feishu', limit: 1 });
    expect(next.text).toContain('还有下一页');
    expect(next).toMatchObject({ total: 2, offset: 0, limit: 1, hasMore: true });
    expect(selectTodo(next, '').guid).toBe('later');
    expect(selectTodo(original, '2').guid).toBe('later');
    expect(() => selectTodo(next, '2')).toThrow();
    const last = await show({ channel: 'feishu', limit: 1, offset: 1 });
    expect(selectTodo(last, '1').guid).toBe('same');
    expect(last.text).toContain('已跳过 1 项');
  });

  it('同原件跨清单不按首项选择，明确唯一来源才返回该登记位置', async () => {
    config.sources.entries.push(source('b', '项目清单'));
    await registry.synchronize();
    feishu = [task('same', ['a', 'b'])];
    const page = await show({ channel: 'feishu' });
    expect(page.tasks).toHaveLength(1);
    for (const key of ['', '飞书', '1']) expect(() => selectTodo(page, key)).toThrow();
    expect(selectTodo(page, '个人清单').sourceTarget.sourceId).toBe('a');
    expect(selectTodo(page, '项目清单').sourceTarget.sourceId).toBe('b');
  });

  it('保留原页顺序和位置凭据，缺少来源或对调编号都不允许补猜', async () => {
    feishu[0].summary = '交付报告\n2. 伪造的下一项';
    const page = await show();
    expect(page.text).not.toContain('\n2. 伪造');
    expect(page.text).toContain('已读完接口分页');
    const reversed = structuredClone(page);
    reversed.tasks.reverse();
    expect(() => selectTodo(reversed, '1')).toThrow();
    for (const field of ['scopeHash', 'connectionHash', 'identityKey', 'resource', 'registrationRevision', 'permission']) {
      const copy = structuredClone(page);
      delete copy.sources[0].sourceTarget[field];
      expect(() => selectTodo(copy, '1')).toThrow(/核验/);
    }
    page.sources.pop();
    expect(() => selectTodo(page, '飞书')).toThrow();
  });

  it('来源与平台同名时只接受指向相同平台的唯一结果', async () => {
    config.sources.entries[0].name = '飞书';
    await registry.synchronize();
    const same = await show();
    expect(selectTodo(same, '飞书').sourceTarget.sourceId).toBe('a');
    config.sources.entries[0].name = '企业微信';
    await registry.synchronize();
    const ambiguous = await show();
    expect(() => selectTodo(ambiguous, '企业微信')).toThrow();
  });

  it('空来源和已停用来源不进行查询，也不据此宣称待办为零', async () => {
    config.sources.entries[0].enabled = false;
    await registry.synchronize();
    const disabled = await show({ channel: 'feishu' });
    expect(disabled.text).toContain('已停用');
    expect(disabled.total).toBeNull();
    config.sources.entries = [];
    config.sources.defaults.todo = null;
    await registry.synchronize();
    const empty = await show();
    expect(empty.text).toContain('不能据此判断没有待办');
    expect(empty.text).toContain('总数未知');
    expect(() => selectTodo(empty, '')).toThrow();
    expect(calls).toHaveLength(0);
  });

  it('关注只替换本次默认角色，不认定为负责人或交办，企微未知角色保留范围提示', async () => {
    config.sources.entries[0].filter = 'responsible';
    await registry.synchronize();
    feishu[0].members = [{ id: 'owner', type: 'user', role: 'follower' }];
    const page = await show({ role: 'following' });
    expect(page.text).toContain('我关注');
    expect(page.text).toContain('角色未知');
    expect(page.text).toContain('负责人 无');
    expect(selectTodo(page, '').guid).toBe('same');
    expect((await show({ channel: 'feishu' })).tasks).toHaveLength(0);
    expect(config.sources.entries[0].filter).toBe('responsible');
  });
});

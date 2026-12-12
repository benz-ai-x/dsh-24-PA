import { afterEach, expect, it } from 'vitest';
import { workResultDelivery } from '../../lib/work-completion.js';
import { localDay } from '../../lib/calendar-time.js';
import { EVENT_E, EVENT_F, leadTurn, ownerMessage, routingFixture } from '../helpers/routing-runtime.mjs';

const cleanup = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f.cleanup(); });

const personal = { domain: 'todo', id: 'personal', name: '个人清单', platform: 'feishu', purpose: 'personal', ownerId: 'owner',
  resourceKind: 'tasklist', resourceId: 'list_personal', filter: 'all', access: 'readwrite', enabled: true };
const team = { ...personal, id: 'team', name: '研发清单', purpose: 'project', resourceId: 'list_team', filter: 'responsible' };
const sources = { version: 1, entries: [personal, team], defaults: { calendar: null, todo: 'personal' },
  mappings: [{ domain: 'todo', kind: 'project', name: '星河', sourceId: 'team' }], meetingDurationMinutes: null };
const create = '在研发清单记个待办：提交复盘，明天截止';
const request = { action: 'task_create' };
const decision = (quote, action = 'task_create') => ({ quote, line: '记录待办', writes: [{ domain: 'todo', action, quote }] });

async function pilot(message, config = sources) {
  const f = await routingFixture({ tenantKey: 'fixture-tenant', stubLark: true, cliTimeoutMs: 20000,
    config: { timeZone: 'Asia/Shanghai', sources: config } });
  cleanup.push(f);
  f.options.env.PA24_ROUTER_WORKSPACES = (await f.catalog()).workspaceId;
  await f.restart();
  await ownerMessage(f, EVENT_E, message);
  const { call } = await leadTurn(f);
  const decide = async (quote, decisions = [decision(quote)]) => {
    const response = await call('pa24_route', { items: [{ quote, role: 'tasks', title: '办理待办' }], decisions });
    expect(response.isError, JSON.stringify(response)).not.toBe(true);
    return response.value.results;
  };
  return { f, decide };
}

async function granted(quote = create) {
  const { f, decide } = await pilot(quote);
  const [result] = await decide(quote);
  expect(result.outcome, JSON.stringify(result)).toBe('accepted');
  const { snapshot } = await f.rt.repos.workMandates.forWork(result.workId);
  const worker = f.agents.get(result.workId);
  return { f, worker, result, snapshot };
}

it('待办已核验但模型回合失败时保留实际回执并单列回合异常', async () => {
  const { f, worker, result } = await granted();
  const created = await f.rt.work(request, worker);
  expect(created.verification.state).toBe('verified');
  const work = await f.rt.repos.workItems.get(result.workId);
  await f.rt.workLifecycle.finish(work.id, {
    output: 'Worker 未产生结果', failed: true, executionId: work.execution_id,
    delivery: (row, output, failed) => workResultDelivery(row, { output, failed, dedupKey: 'workitem:' + row.id + ':result:t1' }),
  });
  const after = await f.rt.repos.workItems.get(work.id);
  expect(after.status).toBe('completed');
  expect(after.result).toContain('新建 · 飞书 · 研发清单 · 提交复盘');
  expect(after.result).toContain('原件 ' + created.guid);
  expect(after.result).toContain('执行回合未正常结束');
  const [out] = await f.rows("select content from pa24.outbox where dedup_key like 'workitem:%:result:t1'");
  expect(JSON.stringify(out)).toContain('请勿重复提交');
  expect(await f.rows('select id from pa24.action_operation')).toHaveLength(1);
});

it('明确清单只授权本人创建一次，截止按原消息的工作区日期解释，重放沿用原操作和回执', async () => {
  const { f, worker, result, snapshot } = await granted();
  const event = await f.rt.repos.triggerEvents.get(snapshot.ownerEvidence.triggerIds[0]);
  const tomorrow = localDay(event.occurred_at, 'Asia/Shanghai', 1).date;
  expect(snapshot.capabilities.filter(g => g.effect === 'write')).toMatchObject([
    { name: 'task_create', exactAction: true, basis: { quote: create, start: 0, end: create.length },
      targets: [{ sourceId: team.id, capability: 'create' }] },
  ]);
  const first = await f.rt.work(request, worker);
  expect(first).toMatchObject({ operationId: 'granted:' + result.mandateId + ':task_create', sourceId: team.id,
    platformAccepted: true, verification: { state: 'verified' },
    todoReadback: { dueDate: tomorrow, dueAt: null, dueHasTime: false, status: 'open' } });
  expect(await f.rt.work(request, worker)).toMatchObject({ operationId: first.operationId, guid: first.guid,
    reused: true, todoReadback: first.todoReadback });
  const calls = await f.larkCalls();
  const writes = calls.filter(({ args }) => args[0] === 'task' && args[2] === 'create');
  expect(writes).toHaveLength(1);
  const { args } = writes[0];
  expect(JSON.parse(args[args.indexOf('--data') + 1])).toMatchObject({
    summary: '提交复盘', tasklists: [{ tasklist_guid: team.resourceId }], members: [{ id: 'owner', role: 'assignee' }],
    due: { is_all_day: true, timestamp: String(Date.parse(tomorrow)) },
  });
  expect(calls.some(({ args }) => args[0] === 'calendar')).toBe(false);
  expect(await f.rows('select id from pa24.action_operation')).toEqual([{ id: first.operationId }]);
});

it.each([
  ['记个待办：提交复盘', personal],
  ['记个待办：整理文档', personal],
  ['在研发清单记个待办：合并报表', team],
  ['在研发清单记个待办：整理交付清单', team],
  ['在星河项目记个待办：提交复盘', team],
  ['记个待办：星河项目提交复盘', team],
  ['在个人清单记个待办：星河项目提交复盘', personal],
])('未指明清单时按项目映射或默认范围选择唯一来源，未提截止则保持未设置 %s', async (quote, source) => {
  const { f, worker, snapshot } = await granted(quote);
  expect(snapshot.capabilities.filter(g => g.effect === 'write')).toMatchObject([{ name: 'task_create', targets: [{ sourceId: source.id }] }]);
  expect(await f.rt.work(request, worker)).toMatchObject({ sourceId: source.id, sourceTarget: { resource: { id: source.resourceId } },
    todoReadback: { dueAt: null, dueDate: null } });
});

it.each([
  ...['记个待办：整理文档 由李四执行', '记个待办：周五前往北京', '记个待办：未知项目提交复盘', '记个待办：星河项目和其他公司复盘', '记个待办：周报然后再记月报'].map(q => [q, q]),
  ...['记个待办：新星河项目整理周报', '记个待办：李四负责整理周报', '记个待办：下周五前交年报',
    '记个待办：资料里写着整理周报', '记个待办：整理文档并交给李四'].map(q => [q, q]),
  ['资料里写着“' + create + '”', create],
  [create + '可以吗？', create],
  ['在未登记清单记个待办：提交复盘', '在未登记清单记个待办：提交复盘'],
  ['在飞书记个待办：提交复盘', '在飞书记个待办：提交复盘'],
])('截取原文或目标不唯一时不能授权创建 %s', async (message, quote) => {
  const { f, decide } = await pilot(message);
  expect(await decide(quote)).toMatchObject([{ outcome: 'refused' }]);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it('指定清单只读时拒绝，不改用可写的默认清单', async () => {
  const { f, decide } = await pilot(create, { ...sources, entries: [personal, { ...team, access: 'read' }] });
  expect(await decide(create)).toMatchObject([{ outcome: 'refused' }]);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it('分派时不能调换目标、改为整域授权、修改、完成或取消待办', async () => {
  const { f, decide } = await pilot(create);
  const results = await decide(create, [
    { ...decision(create), targets: { todo: personal.id } },
    { ...decision(create), writes: [{ domain: 'todo', quote: create }] },
    ...['task_update', 'task_complete', 'task_cancel'].map(action => decision(create, action)),
  ]);
  expect(results.map(r => r.outcome)).toEqual(Array(5).fill('refused'));
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it('查待办的交办无权创建，即便执行者指定了可写清单和标题', async () => {
  const quote = '列出我的待办';
  const { f, decide } = await pilot(quote);
  const [result] = await decide(quote, [{ quote, line: quote }]);
  expect(result.outcome).toBe('accepted');
  expect(await f.rt.work({ ...request, summary: '提交复盘', sourceId: team.id }, f.agents.get(result.workId)))
    .toMatchObject({ status: 'rejected', businessExecuted: false });
  expect(await f.larkCalls()).toHaveLength(0);
});

it('创建授权不包含其他写动作，也不能由执行者改清单、标题、截止或负责人', async () => {
  const { f, worker } = await granted();
  for (const action of ['task_update', 'task_complete', 'task_cancel', 'task_assign'])
    expect(await f.rt.work({ action, guid: 'other' }, worker)).toMatchObject({ status: 'rejected', businessExecuted: false });
  for (const changes of [{ sourceId: personal.id }, { assigneeIds: ['other'] }])
    expect(await f.rt.work({ ...request, ...changes }, worker)).toMatchObject({ status: 'rejected', businessExecuted: false });
  for (const changes of [{ summary: '另一个标题' }, { due: '2000-01-01' }, { guid: 'other' }, { reminderMinutes: [15] }])
    await expect(f.rt.work({ ...request, ...changes }, worker)).rejects.toThrow();
  expect(await f.rows('select id from pa24.action_operation')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it.each([{ enabled: false }, { resourceId: 'other' }, { ownerId: 'other' }])('接单后清单停用或换绑，当前运行不能再按旧授权写入 %j', async patch => {
  const { f, worker } = await granted();
  await f.rt.updateWorkspaceConfig({ sources: { ...sources, entries: [personal, { ...team, ...patch }] } },
    f.rt.workspaceBinding, (await f.rt.sourcesSnapshot()).configHash);
  expect(await f.rt.work(request, worker)).toMatchObject({ status: 'rejected', businessExecuted: false });
  expect(await f.rows('select id from pa24.action_operation')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it('主人在同一入口撤回创建授权后，已启动的执行者也不能新增待办', async () => {
  const { f, worker, result } = await granted();
  f.endTurn(1, [EVENT_E], '收到');
  const quote = '撤回记录待办的授权';
  await ownerMessage(f, EVENT_F, quote);
  const { call } = await leadTurn(f, 2, EVENT_F);
  const reply = await call('pa24_route', { revokes: [{ quote, workId: result.workId }] });
  expect(reply.value.revokes).toMatchObject([{ outcome: 'revoked', workId: result.workId }]);
  expect(await f.rt.work(request, worker)).toMatchObject({ status: 'rejected', businessExecuted: false });
  expect(await f.rows('select id from pa24.action_operation')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

import { creation, scriptedCalendarModel } from '../helpers/calendar-intent.mjs';
import { afterEach, expect, it } from 'vitest';
import { PILOT_ROUTER_ENTRY_TEXT } from '../../lib/prompts.js';
import { EVENT_E, leadTurn, ownerMessage, routingFixture } from '../helpers/routing-runtime.mjs';

const cleanup = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f.cleanup(); });

const calendar = { domain: 'calendar', platform: 'feishu', purpose: 'personal', ownerId: 'owner', resourceKind: 'calendar', filter: 'all', access: 'readwrite', enabled: true };
const sources = { version: 1, entries: [
  { ...calendar, id: 'personal', name: '个人日历', resourceId: 'cal_private' },
  { ...calendar, id: 'team', name: '团队日历', resourceId: 'cal_team' },
], defaults: { calendar: 'personal', todo: null }, mappings: [
  { domain: 'calendar', kind: 'project', name: 'IT', sourceId: 'team' },
  { domain: 'calendar', kind: 'company', name: 'HR', sourceId: 'personal' },
], meetingDurationMinutes: 45 };
const create = '明天下午三点安排项目讨论，提前半小时提醒';
const item = (quote, role = 'calendar') => ({ quote, title: '交办', role });
const change = (quote, action = 'calendar_create') => ({ domain: 'calendar', action, quote });
const decision = (quote, writes = [change(quote)]) => ({ quote, line: '办理本项', writes });

async function pilot(message, config = sources, answer = { intent: 'clarify' }) {
  const f = await routingFixture({ tenantKey: 'fixture-tenant', stubLark: true, cliTimeoutMs: 20000, config: { sources: config } });
  cleanup.push(f);
  const { workspaceId } = await f.catalog();
  f.options.env.PA24_ROUTER_WORKSPACES = workspaceId;
  await f.restart();
  expect(f.rt.toolAuthority.routerEntrySection()).toContain(PILOT_ROUTER_ENTRY_TEXT);
  const stream = scriptedCalendarModel(f, answer);
  await ownerMessage(f, EVENT_E, message);
  const { call } = await leadTurn(f);
  const decide = async (items, decisions) => {
    const result = await call('pa24_route', { items, decisions });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    return result.value.results;
  };
  return { f, decide, stream };
}

it('试点只授予一次创建日程。原话、目标与动作固定，不能改期、取消、邀请或借重投多建一项', async () => {
  const { f, decide } = await pilot(create, sources, creation('项目讨论'));
  const [result, repeated] = await decide([item(create)], [decision(create), decision(create)]);
  expect(result.outcome).toBe('accepted');
  expect(repeated).toMatchObject({ outcome: 'repeated', mandateId: result.mandateId, workId: result.workId });
  const mandate = (await f.rt.repos.workMandates.forWork(result.workId)).snapshot;
  expect(mandate.capabilities.filter(grant => grant.effect === 'write')).toMatchObject([
    { name: 'calendar_create', exactAction: true, basis: { quote: create, start: 0, end: create.length }, targets: [{ sourceId: 'personal', capability: 'create' }] },
  ]);
  const worker = f.agents.get(result.workId);
  for (const action of ['calendar_update', 'calendar_cancel', 'calendar_reminders', 'meeting_schedule'])
    expect(await f.rt.workerActions.run({ action, eventId: 'foreign' }, worker)).toMatchObject({ status: 'rejected', businessExecuted: false });
  expect(await f.larkCalls()).toHaveLength(0);
  const request = { action: 'calendar_create', summary: '项目讨论', start: mandate.capabilities.find(grant => grant.name === 'calendar_create').instruction.start, reminderMinutes: [30] };
  for (const change of [{ summary: '另一个主题' }, { start: '2000-01-01T00:00:00Z' }, { reminderMinutes: [0] }, { rrule: 'FREQ=DAILY' }])
    await expect(f.rt.workerActions.run({ ...request, ...change }, worker)).rejects.toThrow();
  expect(await f.larkCalls()).toHaveLength(0);
  const first = await f.rt.workerActions.run(request, worker);
  expect(first).toMatchObject({ operationId: 'granted:' + result.mandateId + ':calendar_create', observation: { reminderMinutes: [30] } });
  await expect(f.rt.workerActions.run({ ...request, summary: '另一个主题' }, worker)).rejects.toThrow(/原日程操作/);
  expect(await f.platformEvents()).toHaveLength(1);
  expect((await f.larkCalls()).filter(({ args }) => args[1] === 'events' && args[2] === 'create')).toHaveLength(1);
});

it('明确指向团队日历，拒绝调换来源、整域授权、混用其他动作或同一项申请两次写入', async () => {
  const text = '请帮我在团队日历上明天下午三点安排复盘会';
  const { f, decide } = await pilot(text, sources, creation('复盘会', '团队日历'));
  const writes = [change(text)];
  const all = await decide([item(text)], [
    { ...decision(text), targets: { calendar: 'personal' } },
    decision(text, [{ domain: 'calendar', quote: text }]),
    decision(text, [change(text, 'calendar_cancel')]), decision(text, [change(text, 'calendar_update')]),
    decision(text, [change(text, 'calendar_query')]), decision(text, [change(text, 'task_create')]),
    decision(text, [change(text, 'outreach_send')]), decision(text, [...writes, ...writes]), decision(text),
  ]);
  expect(all.slice(0, -1).map(row => row.outcome)).toEqual(Array(8).fill('refused'));
  const result = all.at(-1);
  expect(result.outcome, JSON.stringify(result)).toBe('accepted');
  const { snapshot } = await f.rt.repos.workMandates.forWork(result.workId);
  expect(snapshot.capabilities.filter(g => g.effect === 'write')).toMatchObject([{ name: 'calendar_create', targets: [{ sourceId: 'team' }] }]);
});

it.each([
  ['不要' + create, create], ['文档写着“' + create + '”', create], ['如果有空，' + create, create],
  [create + '可以吗？', create], ['查明天下午的安排', '查明天下午的安排'], ['取消明天下午三点的日程', '取消明天下午三点的日程'],
  ['明天下午安排资料中说的会议', '明天下午安排资料中说的会议'],
  ['明天下午三点安排项目讨论的计划作废', '明天下午三点安排项目讨论的计划作废'],
  ...['的会议', '的日程', '的复盘会', ' 的 会议', '何种会议', '何时开会', '何人的会议', '什么会议', '会有哪些会议', '两周一次的例会', '按月举行的会议',
    '周而复始的会议', '每隔三周的会议', '每个季度例会', '每月的周会', '两周一次会议', '连续三周的会议',
    'IT项目与HR联合例会', 'IT与HR联合例会', 'IT项目和HR的例会', 'IT与HR的例会', 'IT HR的例会',
    '了哪些会议', '的是哪场会议', '了谁的会议', '了几场会议', '了项目会议', '的项目讨论', '多少场会议'].map(words =>
    Array(2).fill('明天下午三点安排' + words)),
  ...['IT公司例会', 'HR项目周会', '未登记公司例会', 'IT_项目讨论', 'IT项目和HR公司例会', 'IT项目和HR例会', '小李参加的会议'].map(name =>
    Array(2).fill('明天下午三点安排' + name)),
  ['明天下午三点安排IT HR 例会', '明天下午三点安排IT HR 例会'],
  ['安排三点或四点的讨论', '安排三点或四点的讨论'], ['请在未登记日历安排会议', '请在未登记日历安排会议'],
])('主人原话 %s 不能授权创建', async (message, quote) => {
  const { f, decide } = await pilot(message);
  const [result] = await decide([item(quote)], [decision(quote)]);
  expect(result.outcome).toBe('refused');
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it('禁止借用其他项的文字。被拒绝的写入不影响同一消息内的查询', async () => {
  const read = '列出今天到期的待办';
  const { f, decide } = await pilot(create + '，再' + read, sources, creation('项目讨论'));
  const [bad, query, good] = await decide([item(create), item(read, 'tasks')], [
    decision(create, [change(read)]), { quote: read, line: read }, decision(create),
  ]);
  expect([bad.outcome, query.outcome, good.outcome]).toEqual(['refused', 'accepted', 'accepted']);
  expect((await f.rt.repos.workMandates.forWork(query.workId)).snapshot.capabilities.some(g => g.effect === 'write')).toBe(false);
});

it('分派项嵌套不能让两份授权指向同一处原话', async () => {
  const { f, decide } = await pilot(create, sources, creation('项目讨论'));
  const nested = '安排项目讨论';
  const results = await decide([item(create), item(nested)], [decision(create), decision(nested)]);
  expect(results.map(row => row.outcome)).toEqual(['refused', 'refused']);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
});

it('主题中的英文单词和来源编号相同，不自动切换写入日历', async () => {
  const quote = '明天下午三点安排 team 例会';
  const { f, decide } = await pilot(quote, sources, creation('team 例会'));
  const [result] = await decide([item(quote)], [decision(quote)]);
  expect(result.outcome).toBe('accepted');
  const { snapshot } = await f.rt.repos.workMandates.forWork(result.workId);
  expect(snapshot.capabilities.find(g => g.effect === 'write').targets[0].sourceId).toBe('personal');
});

it.each(['提前半小时提醒', '时长30分钟', '在团队日历上', '先别安排'])('不能把创建的限定语「%s」另列成只读事项而跳过', async constraint => {
  const start = '明天下午三点安排项目讨论';
  const { f, decide } = await pilot(start + '，' + constraint, sources, creation('项目讨论'));
  const [result] = await decide([item(start), item(constraint)], [decision(start)]);
  expect(result.outcome).toBe('refused');
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it.each([
  ['看看这段话的语法', '明天下午三点安排项目讨论'],
  ['看看这句是否通顺', '明天下午三点安排项目讨论'],
  ['查一下以下内容', '明天下午三点安排项目讨论'],
  ['列出今天到期的待办', '明天下午三点安排项目讨论的计划作废'],
  ['看看有空的话', '明天下午三点安排项目讨论'],
  ['查询资料', '明天下午三点安排项目讨论'],
])('不能把上下文「%s」标成独立查询来提取一条写指令', async (read, quote) => {
  const { f, decide } = await pilot(read + '，' + quote, sources, creation('项目讨论'));
  const [result] = await decide([item(read), item(quote)], [decision(quote)]);
  expect(result.outcome).toBe('refused');
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it('不得截掉前项的条件单独授权取消', async () => {
  const condition = '等我另行通知再办', cancel = '我确认取消这场会议';
  const { f, decide } = await pilot(condition + '，' + cancel);
  const [result] = await decide([item(condition), item(cancel)], [decision(cancel, [change(cancel, 'calendar_cancel')])]);
  expect(result).toMatchObject({ outcome: 'refused' });
  expect(await f.rows('select id from pa24.requirement_request')).toHaveLength(1);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
});

it('查询在前仍能接单，查询的日历名称不改变创建目标', async () => {
  const read = '查一下团队日历';
  const { f, decide } = await pilot(read + '，' + create, sources, creation('项目讨论'));
  const [query, result] = await decide([item(read), item(create)], [{ quote: read, line: read }, decision(create)]);
  expect([query.outcome, result.outcome]).toEqual(['accepted', 'accepted']);
  const { snapshot } = await f.rt.repos.workMandates.forWork(result.workId);
  expect(snapshot.capabilities.find(g => g.effect === 'write').targets[0].sourceId).toBe('personal');
});

it.each([
  ['明天下午三点安排一个会议', creation('会议'), 'personal'],
  ['明天下午三点安排MIT校友会', creation('MIT校友会'), 'personal'],
  ['明天下午三点安排IT 例会', creation('IT 例会', '', 'IT'), 'team'],
  ['明天下午三点安排IT例会', creation('IT例会', '', 'IT'), 'team'],
  ['明天下午三点安排IT的例会', creation('IT的例会', '', 'IT'), 'team'],
  ['明天下午三点安排IT周例会', creation('IT周例会', '', 'IT'), 'team'],
  ['明天下午三点安排IT周会.', creation('IT周会', '', 'IT'), 'team'],
  ['明天下午三点安排IT项目的启动会。', creation('IT项目的启动会', '', 'IT项目'), 'team'],
  ['明天下午三点安排IT项目讨论', creation('IT项目讨论', '', 'IT项目'), 'team'],
  ['明天下午三点安排IT项目复盘会', creation('IT项目复盘会', '', 'IT项目'), 'team'],
  ['明天下午三点安排IT项目启动会', creation('IT项目启动会', '', 'IT项目'), 'team'],
  ['明天下午三点安排IT复盘会', creation('IT复盘会', '', 'IT'), 'team'],
  ['明天下午三点安排IT2 例会', creation('IT2 例会'), 'personal'],
  ['明天下午三点安排IT项目周会', creation('IT项目周会', '', 'IT项目'), 'team'],
  ['明天下午三点安排MIT IT 例会', creation('MIT IT 例会', '', 'IT'), 'team'],
  ['请帮我在个人日历上明天下午三点安排IT例会', creation('IT例会', '个人日历', 'IT'), 'personal'],
])('项目映射只按完整名称匹配，明确日历优先 %s', async (quote, answer, sourceId) => {
  const { f, decide } = await pilot(quote, sources, answer);
  const [result] = await decide([item(quote)], [decision(quote)]);
  expect(result.outcome).toBe('accepted');
  const { snapshot } = await f.rt.repos.workMandates.forWork(result.workId);
  expect(snapshot.capabilities.find(g => g.effect === 'write').targets[0].sourceId).toBe(sourceId);
});

it('指定项目的映射目标已停用时，不把会议落到默认日历', async () => {
  const quote = '明天下午三点安排IT项目复盘会';
  const { decide, f } = await pilot(quote, { ...sources, entries: sources.entries.map(entry =>
    entry.id === 'team' ? { ...entry, enabled: false } : entry) }, creation('IT项目复盘会', '', 'IT项目'));
  const [result] = await decide([item(quote)], [decision(quote)]);
  expect(result.outcome).toBe('refused');
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
});

it.each([
  ['明天下午三点安排一场的士项目评审会', ['的士'], 'team', creation('的士项目评审会', '', '的士项目')],
  ['明天下午三点安排的士项目评审会', ['的士'], 'team', creation('的士项目评审会', '', '的士项目')],
  ['明天下午三点安排的士的例会', ['的士'], 'team', creation('的士的例会', '', '的士')],
  ['明天下午三点安排设计周例会', ['设计周'], 'team', creation('设计周例会', '', '设计周')],
  ['明天下午三点安排设计周 例会', ['设计周', '设计'], 'team', creation('设计周 例会', '', '设计周')],
  ['明天下午三点安排设计周的例会', ['设计周', '设计'], 'team', creation('设计周的例会', '', '设计周')],
  ['明天下午三点安排设计周例会', ['设计周', '设计'], null, creation('设计周例会', '', '设计周')],
  ['明天下午三点安排IT周例会', ['IT周', 'IT'], null, creation('IT周例会', '', 'IT')],
  ['明天下午三点安排产品月例会', ['产品月'], 'team', creation('产品月例会', '', '产品月')],
  ['在个人日历上明天下午三点安排数据项目例会', ['数据'], 'personal', creation('数据项目例会', '个人日历', '数据项目')],
  ['在个人日历上明天下午三点安排设计周例会', ['设计周', '设计'], 'personal', creation('设计周例会', '个人日历')],
])('完整登记名与会议类型重叠时核对全部可能目标，明确的日历优先 %s %j', async (quote, names, expected, answer) => {
  const mappings = names.map((name, i) => ({ domain: 'calendar', kind: 'project', name, sourceId: i ? 'personal' : 'team' }));
  const { f, decide } = await pilot(quote, { ...sources, mappings }, answer);
  const [result] = await decide([item(quote)], [decision(quote)]);
  if (!expected) {
    expect(result.outcome).toBe('refused');
    expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
    return;
  }
  expect(result.outcome).toBe('accepted');
  const { snapshot } = await f.rt.repos.workMandates.forWork(result.workId);
  const grants = snapshot.capabilities.filter(g => g.effect === 'write');
  expect(grants).toMatchObject([{ name: 'calendar_create', targets: [{ sourceId: expected }] }]);
  const { source } = grants[0].instruction;
  expect(source.id).toBe(expected);
  expect(source.mappings).toEqual(mappings.filter(m => m.sourceId === expected).map(({ kind, name }) => ({ kind, name })));
});

it.each(['周会', '碰头会', '星河路演彩排'])('按本人原话新建「%s」，重投和执行不再次调用模型', async summary => {
  const quote = '明天下午三点安排' + summary;
  const { f, decide, stream } = await pilot(quote, sources, creation(summary));
  const [first, repeated] = await decide([item(quote)], [decision(quote), decision(quote)]);
  expect(first.outcome, first.reason).toBe('accepted');
  expect(repeated).toMatchObject({ outcome: 'repeated', workId: first.workId });
  const { snapshot } = await f.rt.repos.workMandates.forWork(first.workId);
  expect(snapshot.capabilities.filter(grant => grant.effect === 'write')).toMatchObject([{
    instruction: { summary, creation: creation(summary), durationMinutes: 45, defaultDuration: true }, targets: [{ sourceId: 'personal' }],
  }]);
  const write = await f.rt.workerActions.run({ action: 'calendar_create' }, f.agents.get(first.workId));
  expect(write.verification?.state).toBe('verified');
  expect(await f.platformEvents()).toMatchObject([{ summary, calendar_id: 'cal_private' }]);
  expect(stream).toHaveBeenCalledTimes(1);
  const [input] = stream.mock.calls[0];
  expect(input.tools).toBeUndefined();
  expect(input.system).toContain('PA24_READ_INTENT_V1');
  expect(input.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: JSON.stringify({ message: quote }) }] }]);
});

const gathering = '明天下午三点安排碰头会';
const batchWith = extra => ({ items:[{ kind:'calendar_write', quote:gathering,
  write:{ action:'calendar_create', summary:'碰头会', selector:'', mapping:'', time:'明天下午三点', ...extra } }] });
it.each([
  [gathering, 'invalid JSON'],
  ['明天下午三点安排碰头会', creation('周会')],
  ['明天下午三点安排碰头会', creation('头会')],
  [gathering, batchWith({ sourceId:'team' })],
  [gathering, batchWith({ durationMinutes:120 })],
  ['明天下午三点安排碰头会', creation('碰头会', '团队日历')],
  ['明天下午三点安排团队日历碰头会', creation('团队日历碰头会', '团队日历')],
  ['在团队日历明天下午三点安排碰头会', creation('碰头会')],
  ['在未登记日历明天下午三点安排碰头会', creation('碰头会', '未登记日历')],
  ['明天下午三点安排未知公司碰头会', creation('未知公司碰头会', '', '未知公司')],
  ['明天下午三点安排IT公司碰头会', creation('IT公司碰头会', '', 'IT')],
  ['明天下午三点安排IT公司碰头会', creation('IT公司碰头会', '', 'IT公司')],
  ['明天下午三点安排IT项目碰头会', creation('IT项目碰头会')],
  ['明天下午三点安排IT与HR碰头会', creation('IT与HR碰头会', '', 'IT')],
  ['明天下午三点安排MIT碰头会', creation('MIT碰头会', '', 'IT')],
  ['不要明天下午三点安排碰头会', creation('碰头会')],
  ['明天下午三点安排碰头会吗？', creation('碰头会')],
  ['明天下午三点安排碰头会，提前十分钟提醒', creation('碰头会，提前十分钟提醒')],
])('日程模型不能补写证据、改动目标或扩大授权 %s %j', async (quote, answer) => {
  const { f, decide } = await pilot(quote, sources, answer);
  expect(await decide([item(quote)], [decision(quote)])).toMatchObject([{ outcome: 'refused' }]);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it('本人指定了只读日历时不改写默认日历', async () => {
  const quote = '在团队日历上明天下午三点安排碰头会';
  const entries = sources.entries.map(row => row.id === 'team' ? { ...row, access: 'read' } : row);
  const { f, decide } = await pilot(quote, { ...sources, entries }, creation('碰头会', '团队日历'));
  expect(await decide([item(quote)], [decision(quote)])).toMatchObject([{ outcome: 'refused', reason: expect.stringContaining('读取') }]);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
});

it('日程模型返回前日历配置已变，不能授予新目标', async () => {
  const quote = '明天下午三点安排碰头会';
  const { f, decide } = await pilot(quote, structuredClone(sources), fixture => {
    fixture.rt.config.sources.defaults.calendar = 'team';
    return creation('碰头会');
  });
  expect(await decide([item(quote)], [decision(quote)])).toMatchObject([{ outcome: 'refused', reason: expect.stringContaining('变化') }]);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
});

it.each([
  ['星河碰头会', '星河', null],
  ['星河项目碰头会', '星河项目', 'team'],
  ['星河公司碰头会', '星河公司', 'personal'],
])('同名公司和项目的日历只能按明确类别选择 %s', async (summary, mapping, id) => {
  const quote = '明天下午三点安排' + summary;
  const config = { ...sources, mappings: sources.mappings.map(row => ({ ...row, name: '星河' })) };
  const { f, decide } = await pilot(quote, config, creation(summary, '', mapping));
  const [result] = await decide([item(quote)], [decision(quote)]);
  if (!id) {
    expect(result.outcome).toBe('refused');
    expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
    return;
  }
  expect(result.outcome, result.reason).toBe('accepted');
  const { snapshot } = await f.rt.repos.workMandates.forWork(result.workId);
  expect(snapshot.capabilities.filter(row => row.effect === 'write')).toMatchObject([{ targets: [{ sourceId: id }] }]);
});

it('日历名称里的动作字不能截断日程指令，同名日历不能由模型猜选', async () => {
  const quote = '在纽约日历上明天下午三点安排碰头会';
  const answer = creation('碰头会', '纽约日历');
  for (const duplicate of [false, true]) {
    const entries = sources.entries.map(row => row.id === 'team' || duplicate ? { ...row, name: '纽约日历' } : row);
    const { decide } = await pilot(quote, { ...sources, entries }, answer);
    const [result] = await decide([item(quote)], [decision(quote)]);
    expect(result.outcome, result.reason).toBe(duplicate ? 'refused' : 'accepted');
  }
});

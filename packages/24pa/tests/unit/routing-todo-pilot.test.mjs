import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { reply, handled } from '../helpers/routing-followup.mjs';
import { calendarWriteFixture, readFixture } from '../helpers/read-intent.mjs';
import { personalTodoTitles } from '../helpers/personal-todo-titles.mjs';
import { afterEach, expect, it, vi } from 'vitest';
import { workResultDelivery } from '../../lib/work-completion.js';
import { todoGrant } from '../../lib/todo-reference.js';
import { localDay } from '../../lib/calendar-time.js';
import { EVENT_E, EVENT_F, leadTurn, modelResponse, ownerMessage, routingFixture, until } from '../helpers/routing-runtime.mjs';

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

const self = (summary, selector = '', deadline = '', actor = summary.includes('我') ? { subject: '我' }
  : summary.includes('本人') ? { subject: '本人' } : { verb: summary.replace(/^星河项目/u, '').slice(0, 2) }) =>
  ({ intent: 'create_self', summary, selector, deadline, actor });
const samples = new Map([
  [create, self('提交复盘', '研发清单', '明天')],
  ['记个待办：提交复盘', self('提交复盘')],
  ['记个待办：整理文档', self('整理文档')],
  ['在研发清单记个待办：合并报表', self('合并报表', '研发清单')],
  ['在研发清单记个待办：整理交付清单', self('整理交付清单', '研发清单')],
  ['在星河项目记个待办：提交复盘', self('提交复盘', '星河项目')],
  ['记个待办：星河项目提交复盘', self('星河项目提交复盘')],
  ['在个人清单记个待办：星河项目提交复盘', self('星河项目提交复盘', '个人清单')],
  ['在未登记清单记个待办：提交复盘', self('提交复盘', '未登记清单')],
  ['在飞书记个待办：提交复盘', self('提交复盘', '飞书')],
  ['记个待办：未知项目提交复盘', self('未知项目提交复盘')],
  ['记个待办：新星河项目整理周报', self('新星河项目整理周报')],
]);

function scriptedModel(f, answer, assessment) {
  const get = f.ctx.get;
  const stream = vi.fn(async function* (input) {
    if (input.system.includes('PA24_READ_INTENT_V1')) {
      const { message } = sent(input);
      const fixture = readFixture(message);
      const requested = fixture.items.some(row => row.kind !== 'other') ? fixture : { items:[{ kind:'todo_write', quote:message }] };
      const items = [];
      for (const item of requested.items) {
        if (!item.kind.endsWith('_write') || item.write?.action && !['task_create','calendar_create'].includes(item.write.action)) {
          items.push(item); continue;
        }
        const legacy = { ...input, system:item.kind === 'calendar_write' ? 'PA24_CALENDAR_INTENT_V1' : 'PA24_TODO_INTENT_V1',
          messages:[{ role:'user', content:[{ type:'text', text:JSON.stringify({ message, item:item.quote }) }] }] };
        const proposal = typeof answer === 'function' ? await answer(f, legacy) : answer;
        const write = item.kind === 'calendar_write' ? calendarWriteFixture(item.quote, proposal)
          : proposal?.intent === 'create_self' ? { action:'task_create', task:proposal } : undefined;
        const { write: _prior, ...rest } = item;
        items.push(write ? { ...rest, write } : rest);
      }
      return yield* modelResponse({ items });
    }
    const response = typeof assessment === 'function' ? await assessment(f, input) : assessment;
    yield* modelResponse(response);
  });
  f.ctx.get = name => name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'fixture', model: 'one-shot' }) }
    : name === 'llm' ? { stream } : get(name);
  return stream;
}

const duties = (task, performer) => ({ assignments: [{ task, performer }] });
async function pilot(message, config = sources, answer = samples.get(message) ?? { intent: 'clarify' },
  assessment = duties(answer?.summary, answer?.actor?.subject ? 'owner' : 'implicit')) {
  const f = await routingFixture({ tenantKey: 'fixture-tenant', stubLark: true, cliTimeoutMs: 20000,
    config: { timeZone: 'Asia/Shanghai', sources: config } });
  cleanup.push(f);
  f.options.env.PA24_ROUTER_WORKSPACES = (await f.catalog()).workspaceId;
  await f.restart();
  const stream = scriptedModel(f, answer, assessment);
  await ownerMessage(f, EVENT_E, message);
  const { call } = await leadTurn(f);
  const route = async (items, decisions) => {
    const response = await call('pa24_route', { items, decisions });
    expect(response.isError, JSON.stringify(response)).not.toBe(true);
    return response.value.results;
  };
  const decide = (quote, decisions = [decision(quote)]) => route([{ quote, role: 'tasks', title: '办理待办' }], decisions);
  return { f, decide, route, stream };
}

async function granted(quote = create) {
  const { f, decide } = await pilot(quote);
  const [result] = await decide(quote);
  expect(result.outcome, JSON.stringify(result)).toBe('accepted');
  const { snapshot } = await f.rt.repos.workMandates.forWork(result.workId);
  const worker = f.agents.get(result.workId);
  return { f, worker, result, snapshot };
}

const todoItem = quote => ({ quote, role: 'tasks', title: '办理待办' });
const sent = input => JSON.parse(input.messages[0].content[0].text);

it('两项待办各自复核和冻结原话，交换顺序重放不再读模型或接单', async () => {
  const quotes = ['记个待办：提交复盘', '记个待办：核对合同'];
  const message = quotes.join('，');
  const { f, route, stream } = await pilot(message, sources,
    (_, input) => self(sent(input).item === quotes[0] ? '提交复盘' : '核对合同'),
    (_, input) => duties(sent(input).item === quotes[1] ? '核对合同' : '提交复盘', 'implicit'));
  const results = await route(quotes.map(todoItem), quotes.map(quote => decision(quote)));
  expect(results.map(r => r.outcome)).toEqual(['accepted', 'accepted']);
  expect(new Set(results.map(r => r.mandateId)).size).toBe(2);
  for (const [index, result] of results.entries()) {
    const { snapshot } = await f.rt.repos.workMandates.forWork(result.workId);
    const quote = quotes[index], start = message.indexOf(quote);
    expect(snapshot.capabilities.filter(g => g.effect === 'write')).toMatchObject([{
      name: 'task_create', basis: { quote, start, end: start + quote.length },
      todoInstruction: { summary: ['提交复盘', '核对合同'][index], reviewedPerformer: 'implicit' },
    }]);
  }
  const replay = await route(undefined, [...quotes].reverse().map(quote => decision(quote)));
  expect(replay).toMatchObject([...results].reverse().map(({ mandateId }) => ({ mandateId, outcome: 'repeated' })));
  expect(stream.mock.calls.map(([input]) => sent(input))).toEqual([{ message }, ...quotes.map(item => ({ message, item }))]);
  expect(await f.rows('select id from pa24.requirement_request')).toHaveLength(3);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(2);
  expect(await f.larkCalls()).toHaveLength(0);
});

it.each([
  ['同一编号', '把第1条截止改为后天', '1', false],
  ['同对象的清单称呼', '把其中个人清单那条截止改为后天', '个人清单', false],
  ['不同编号', '把第2条截止改为后天', '2', true],
])('在接纳前核对同一送达原列表里的两笔改期 %s', async (_, second, selector, distinct) => {
  const list = '列出我的待办', first = '把第1条截止改到明天', message = first + '，再' + second;
  const { f, route } = await pilot(list);
  const native = ['todo-first', ...(distinct ? ['todo-second'] : [])];
  const original = native.map((guid, index) => ({ guid, summary:`原待办${index + 1}`, tasklistId:'list_personal', status:'open',
    members:[{ id:'owner', type:'user', role:'assignee' }], creator:{ id:'owner', type:'user' } }));
  await writeFile(join(f.root, 'lark-stub.json.tasks.jsonl'), original.map(row => JSON.stringify(row)).join('\n') + '\n');
  const [listed] = await route([todoItem(list)], [{ quote:list, line:'原待办列表' }]);
  expect(listed.outcome).toBe('accepted');
  f.endTurn(1, [EVENT_E], '已接单。');
  await until(async () => (await f.outbox()).some(row => row.key === `reply:${EVENT_E}:1`), '原查询接纳回执');
  await until(() => f.agents.has(listed.workId), '原查询 Worker 启动');
  const worker = f.agents.get(listed.workId);
  await f.rt.workerActions.run({ action:'task_list' }, worker);
  const delivered = await f.finishWork(listed.workId);
  expect(delivered).toBeTruthy();

  const quotes = [first, second];
  await reply(f, EVENT_F, message, delivered);
  await handled(f, EVENT_F);
  const returned = await f.rt.runControl({ action:'handback', text:message, reason:'每项改期需要单独授权。' }, worker);
  expect(returned.status).toBe('handed_back');
  await f.finishWork(listed.workId);
  await until(async () => {
    const row = await f.rt.repos.inbox.get(EVENT_F);
    return row?.status === 'admitted' && f.prompts.some(prompt => prompt.requestId === row.request_id);
  }, '原待办补充回到本人入口');
  f.rt.interpretRequirement = async () => JSON.stringify({ items:quotes.map((quote, index) => ({
    quote, kind:'todo_write', write:{ action:'task_update', selector:index ? selector : '1', deadline:index ? '后天' : '明天' },
  })) });
  const { call } = await leadTurn(f, 2, EVENT_F);
  const result = await call('pa24_route', { items:quotes.map(todoItem), decisions:quotes.map(quote => decision(quote, 'task_update')) });
  expect(result.isError, JSON.stringify(result)).not.toBe(true);
  const operations = () => f.rows("select id from pa24.action_operation where action='task.update'");
  const writes = async () => (await f.larkCalls()).filter(({ args }) => args[0] === 'task' && args[2] === 'patch');
  if (!distinct) {
    expect(result.value.results).toMatchObject(quotes.map(quote => ({ quote, outcome:'refused', reason:expect.stringContaining('同一条原待办') })));
    expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(1);
    expect(await operations()).toEqual([]);
    expect(await writes()).toEqual([]);
    return;
  }
  expect(result.value.results.map(row => row.outcome)).toEqual(['accepted', 'accepted']);
  const updated = [];
  for (const { workId } of result.value.results) {
    await until(() => f.agents.has(workId), '分别启动原待办的改期 Worker');
    updated.push(await f.rt.workerActions.run({ action:'task_update' }, f.agents.get(workId)));
  }
  expect(updated.map(row => row.guid).sort()).toEqual(native);
  expect(updated.map(row => row.verification.state)).toEqual(['verified', 'verified']);
  expect(await operations()).toHaveLength(2);
  expect(await writes()).toHaveLength(2);
});

it('日程和待办按各自的原话选择目标，待办正文不改变日程', async () => {
  const calendar = { ...personal, domain: 'calendar', id: 'calendar', name: '个人日历', resourceId: 'cal_private', resourceKind: 'calendar' };
  const config = { ...sources, entries: [...sources.entries, calendar], defaults: { ...sources.defaults, calendar: calendar.id }, meetingDurationMinutes: 45 };
  const meeting = '明天下午三点安排项目讨论', todo = '记个待办：整理安排表';
  const { f, route, stream } = await pilot(meeting + '，' + todo, config,
    (_, input) => input.system.includes('PA24_CALENDAR_INTENT_V1')
      ? { intent: 'create_event', summary: '项目讨论', selector: '', mapping: '' }
      : { ...self('整理安排表'), object: { text: '安排表', head: '表' } },
    { assignments: [{ task: '整理安排表', performer: 'implicit', object: { text: '安排表', head: '表' } }] });
  const results = await route([{ quote: meeting, role: 'calendar', title: '安排会议' }, todoItem(todo)], [
    { quote: meeting, line: '安排会议', writes: [{ domain: 'calendar', quote: meeting, action: 'calendar_create' }] },
    decision(todo),
  ]);
  expect(results.map(r => r.outcome), JSON.stringify(results)).toEqual(['accepted', 'accepted']);
  const grants = await Promise.all(results.map(async ({ workId }) =>
    (await f.rt.repos.workMandates.forWork(workId)).snapshot.capabilities.filter(g => g.effect === 'write')));
  expect(grants).toMatchObject([
    [{ name: 'calendar_create', basis: { quote: meeting }, targets: [{ sourceId: calendar.id }] }],
    [{ name: 'task_create', basis: { quote: todo }, targets: [{ sourceId: personal.id }] }],
  ]);
  expect(stream).toHaveBeenCalledTimes(2);
});

it('会议只写周五上午、待办没有明确提醒安排时，分别保留歧义，不给两个对象写入', async () => {
  const calendar = { ...personal, domain:'calendar', id:'calendar', name:'个人日历', resourceId:'cal_private', resourceKind:'calendar' };
  const config = { ...sources, entries:[...sources.entries, calendar], defaults:{ ...sources.defaults, calendar:calendar.id } };
  const meeting = '把明天下午的产品会议改到周五上午', todo = '提醒我提前准备材料', input = meeting + '，另外' + todo;
  const { f, route, stream } = await pilot(input, config, { intent:'clarify' });
  const results = await route([{ quote:meeting, role:'calendar', title:'产品会议改期' }, todoItem(todo)], [
    { quote:meeting, line:'改产品会议时间', writes:[{ domain:'calendar', quote:meeting, action:'calendar_update' }] },
    decision(todo),
  ]);
  expect(results.map(row => row.outcome)).toEqual(['refused','refused']);
  expect(stream.mock.calls.map(([request]) => sent(request))).toEqual([{ message:input }]);
  expect(await f.rows('select id from pa24.work_mandate')).toEqual([]);
  expect(await f.larkCalls()).toEqual([]);
});

it('同条消息的查询不取得写权限，也不能借用查询原话授权待办', async () => {
  const read = '列出我负责的待办';
  const { f, route, stream } = await pilot(read + '，再' + create, sources, samples.get(create));
  const results = await route([read, create].map(todoItem), [
    { quote: read, line: read }, { ...decision(read), quote: create }, decision(create),
  ]);
  expect(results.map(row => row.outcome)).toEqual(['accepted', 'refused', 'accepted']);
  const { snapshot } = await f.rt.repos.workMandates.forWork(results[0].workId);
  expect(snapshot.capabilities.some(g => g.effect === 'write')).toBe(false);
  expect(stream).toHaveBeenCalledTimes(2);
});

it.each(['不要，', '如果经理确认，'])('分项清单漏掉「%s」时不向模型提交截短的待办', async gap => {
  const first = '记个待办：提交复盘';
  const { route, stream } = await pilot(first + '，' + gap + create, sources, samples.get(create));
  const results = await route([first, create].map(todoItem), [decision(create)]);
  expect(results).toMatchObject([{ outcome: 'refused' }]);
  expect(stream).not.toHaveBeenCalled();
});

it('相邻项撤回本项，分项不成立时不能只凭截出的正向原话授权', async () => {
  const withdrawal = '前面这条先别记';
  const message = create + '，' + withdrawal;
  const { f, route, stream } = await pilot(message, sources, samples.get(create), { assignments: [] });
  const results = await route([create, withdrawal].map(todoItem), [decision(create)]);
  expect(results).toMatchObject([{ outcome: 'refused' }]);
  expect(stream.mock.calls.map(([input]) => sent(input))).toEqual([{ message }]);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it.each([
  ['整理安排表', '安排表', '表'], ['整理和解协议', '和解协议', '协议'],
  ['整理自由贸易协议', '自由贸易协议', '协议'],
  ['核对负责人名单', '负责人名单', '名单', '负责人'],
])('标题原话「%s」两次独立读取一致可授权，执行按原文重验', async (summary, text, head, attribute) => {
  const quote = '记个待办：' + summary;
  const object = { text, head, ...(attribute && { attribute }) };
  const { f, decide, stream } = await pilot(quote, sources, { ...self(summary), object },
    { assignments: [{ task: summary, performer: 'implicit', object }] });
  const [result] = await decide(quote);
  expect(result.outcome, result.reason).toBe('accepted');
  const { snapshot } = await f.rt.repos.workMandates.forWork(result.workId);
  const trigger = await f.rt.repos.triggerEvents.get(snapshot.ownerEvidence.triggerIds[0]);
  const grant = todoGrant(snapshot, 'task_create', trigger, sources);
  expect(grant.instruction).toMatchObject({ summary, reviewedPerformer: 'implicit', reviewedObject: { text, head } });
  expect(() => todoGrant(snapshot, 'task_create', { ...trigger, text: '不要' + quote }, sources)).toThrow();
  grant.instruction.reviewedPerformer = 'owner';
  expect(() => todoGrant(snapshot, 'task_create', trigger, sources)).toThrow();
  delete grant.instruction.reviewedPerformer;
  expect(() => todoGrant(snapshot, 'task_create', trigger, sources)).toThrow();
  expect(stream).toHaveBeenCalledTimes(2);
  expect(await f.rows('select id from pa24.requirement_request')).toHaveLength(2);
});

it.each(['不同版本', '两个不同版本', '甲'.repeat(494) + '不同版本'])('同意检查有冲突时保留标题，等本人确认后只创建一次 %s', async text => {
  const summary = '核对' + text, quote = '记个待办：' + summary;
  const object = { text, head: '版本', attribute: '不同' };
  const audit = { assignments: [{ task: summary, performer: 'implicit', object }] };
  const first = await pilot(quote, sources, { ...self(summary), object }, audit);
  const [preview] = await first.decide(quote);
  const explicit = '本人确认：在个人清单记个待办：「' + summary + '」';
  expect(preview).toMatchObject({ outcome: 'refused', reason: expect.stringContaining(explicit) });
  expect(first.stream).toHaveBeenCalledTimes(2);
  expect(await first.f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  const answer = { ...self(summary, personal.name), object };
  const second = await pilot(explicit, sources, answer, audit);
  const [accepted, replay] = await second.decide(explicit, [decision(explicit), decision(explicit)]);
  expect(accepted.outcome, accepted.reason).toBe('accepted');
  expect(replay).toMatchObject({ outcome: 'repeated', workId: accepted.workId });
  const worker = second.f.agents.get(accepted.workId);
  await second.f.rt.workerActions.run({ action: 'task_create' }, worker);
  expect((await second.f.larkCalls()).filter(row => row.args[2] === 'create')).toHaveLength(1);
  const { snapshot } = await second.f.rt.repos.workMandates.forWork(accepted.workId);
  expect(snapshot.capabilities.find(g => g.name === 'task_create').todoInstruction.summary).toBe(summary);
  const cancelled = await pilot(explicit + '，先别记', sources, answer, audit);
  expect(await cancelled.decide(explicit)).toMatchObject([{ outcome: 'refused' }]);
});

it.each([
  [undefined, undefined],
  [{ text: '不同版本', head: '版本' }, undefined],
  [{ text: '不同版本', head: '版本' }, { text: '不同版本', head: '本' }],
  [{ text: '不同版本', head: '文稿' }, { text: '不同版本', head: '文稿' }],
])('宾语证据缺失、错配或不在原话时需确认 %j / %j', async (first, second) => {
  const summary = '核对不同版本', quote = '记个待办：' + summary;
  const { f, decide } = await pilot(quote, sources, { ...self(summary), object: first },
    { assignments: [{ task: summary, performer: 'implicit', object: second }] });
  expect(await decide(quote)).toMatchObject([{ outcome: 'refused' }]);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
});

it.each([
  ['整理安排表不要记录', '安排表不要记录', '记录'],
  ['核对不同版本先别记', '不同版本先别记', '记'],
  ['整理暂缓记录', '暂缓记录', '记录'],
  ['核对不要记', '不要记', '记', '核对', '不要'],
  ['整理别再记录', '别再记录', '记录', '整理', '别再'],
  ['核对不用记录', '不用记录', '记录', '核对', '不用'],
  ['李四负责整理合同', '负责整理合同', '合同', '李四', '负责整理'],
  ['李四代我核对合同', '代我核对合同', '合同', '李四', '代我核对'],
  ['李四负责整理合同', '负责整理合同', '合同', '李四', '整理'],
  ['李四代我核对合同', '代我核对合同', '合同', '李四', '核对'],
])('两次都误读否定或办理人时不能授权「%s」', async (summary, text, head, verb, attribute) => {
  const quote = '记个待办：' + summary;
  const object = { text, head, ...(attribute && { attribute }) };
  const { f, decide } = await pilot(quote, sources, { ...self(summary), ...(verb && { actor: { verb } }), object },
    { assignments: [{ task: summary, performer: 'implicit', object }] });
  expect(await decide(quote)).toMatchObject([{ outcome: 'refused' }]);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it('预算只允许提取时不能省略独立复核，也不登记写入', async () => {
  const { f, decide, stream } = await pilot(create);
  f.rt.config.budget.maxRequests = 1;
  expect(await decide(create)).toMatchObject([{ outcome: 'refused', reason: expect.stringContaining('预算') }]);
  expect(stream).toHaveBeenCalledTimes(1);
  expect(await f.rows('select id from pa24.requirement_request')).toHaveLength(1);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it.each([
  ['李四负责核对不同版本', { verb: '李四' }],
  ['我让李四核对合同', { subject: '我' }],
  ['不要整理安排表', { verb: '不要' }],
  ['我不想整理和解协议', { subject: '我' }],
  ['提交复盘这件事先别记', { verb: '提交' }],
  ['核对不同版本先别记', { verb: '核对' }],
  ['我来核对不同版本这条暂缓', { subject: '我' }],
  ['整理自由贸易协议撤回', { verb: '整理' }],
  ['整理安排表不要记录', { verb: '整理' }],
  ['核对不要记', { verb: '核对' }],
  ['整理别记了', { verb: '整理' }],
])('模型把责任人或否定当作动作证据时拒绝创建「%s」', async (summary, actor) => {
  const quote = '记个待办：' + summary;
  const { f, decide } = await pilot(quote, sources, self(summary, '', '', actor), duties(summary, actor.subject ? 'owner' : 'implicit'));
  expect(await decide(quote)).toMatchObject([{ outcome: 'refused' }]);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it.each(personalTodoTitles)('本人标题经模型理解与分派，重放只用原授权 %s', async summary => {
  const quote = '在个人清单记个待办：' + summary + '，明天截止';
  const { f, decide, stream } = await pilot(quote, sources, self(summary, personal.name, '明天'));
  const [first] = await decide(quote);
  expect(first.outcome, first.reason).toBe('accepted');
  expect(await decide(quote)).toMatchObject([{ outcome: 'repeated', workId: first.workId, mandateId: first.mandateId }]);
  expect(stream).toHaveBeenCalledTimes(2);
  const [input] = stream.mock.calls[0];
  const [audit] = stream.mock.calls[1];
  expect(audit.tools).toBeUndefined();
  expect(audit.system).not.toEqual(input.system);
  expect(audit.messages).toEqual([{ role:'user', content:[{ type:'text', text:JSON.stringify({ message:quote, item:quote }) }] }]);
  expect(input.tools).toBeUndefined();
  expect(input.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: JSON.stringify({ message: quote }) }] }]);
  const { snapshot } = await f.rt.repos.workMandates.forWork(first.workId);
  const trigger = await f.rt.repos.triggerEvents.get(snapshot.ownerEvidence.triggerIds[0]);
  expect(snapshot.capabilities.filter(g => g.effect === 'write')).toMatchObject([{
    basis: { quote, start: 0, end: quote.length }, targets: [{ sourceId: personal.id, capability: 'create' }],
    todoInstruction: { action: 'task_create', summary, actor: self(summary).actor, selector: personal.name, due: localDay(trigger.occurred_at, 'Asia/Shanghai', 1).date },
  }]);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(1);
  expect(await f.larkCalls()).toHaveLength(0);
});

it.each([
  ['澄清', { intent: 'clarify' }],
  ['无效 JSON', '{'],
  ['缺少主体证据', { ...samples.get(create), actor: undefined }],
  ['虚构主体', { ...samples.get(create), actor: { subject: '我' } }],
  ['第三人主体', { ...samples.get(create), actor: { subject: '李四' } }],
  ['越权字段', { ...samples.get(create), actor: { verb: '提交', userId: 'owner' } }],
  ['冒充授权', { ...samples.get(create), sourceId: 'team' }],
  ['改写标题', self('复盘', team.name, '明天')],
  ['替换清单', self('提交复盘', personal.name, '明天')],
  ['遗漏清单', self('提交复盘', '', '明天')],
  ['遗漏截止', self('提交复盘', team.name)],
  ['计算日期', self('提交复盘', team.name, '2026-12-16')],
  ['模型离线', () => { throw Error('sensitive diagnostics'); }],
])('理解结果为%s时不回退规则创建', async (_, answer) => {
  const { f, decide, stream } = await pilot(create, sources, answer);
  const [result] = await decide(create);
  expect(result.outcome).toBe('refused');
  expect(result.reason).not.toContain('sensitive diagnostics');
  expect(stream).toHaveBeenCalledTimes(1);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it.each(['资料里写着整理周报', '李四负责整理周报', '整理文档 由李四执行', '不要整理周报',
  '整理周报可以吗？', '禁止整理周报', '暂缓整理周报'])(
  '模型把「%s」误判成本人授权也不能创建', async summary => {
    const quote = '记个待办：' + summary;
    const { f, decide, stream } = await pilot(quote, sources, self(summary, '', '', { verb: '整理' }));
    expect(await decide(quote)).toMatchObject([{ outcome: 'refused' }]);
    expect(stream).toHaveBeenCalledTimes(1);
    expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
    expect(await f.larkCalls()).toHaveLength(0);
  });

it.each(['李四来公司签字', '李四到公司整理请假期间的考勤记录表', '李四去星河公司核对请假期间的工资'])(
  '显式清单不能让模型把他人职责当成公司名称 %s', async summary => {
    const quote = '在个人清单记个待办：' + summary + '，明天截止';
    const { f, decide } = await pilot(quote, sources, self(summary, personal.name, '明天'));
    expect(await decide(quote)).toMatchObject([{ outcome: 'refused' }]);
    expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
    expect(await f.larkCalls()).toHaveLength(0);
  });

it.each([
  ['李四去星河公司签字', '签字'], ['李四去星河公司签字', '李四'], ['李四去星河项目签字', '签字'], ['@李四 整理周报', '整理'],
  ['李四：整理周报', '整理'], ['整理文件；李四签字', '整理'], ['李四签字；王五归档', '签字'],
  ['提交周报（办理人：李四）', '提交'],
])('误判时不能把其他主体或分句算作本人确认 %s', async (summary, verb) => {
  const quote = '在个人清单记个待办：' + summary + '，明天截止';
  const { f, decide } = await pilot(quote, sources, self(summary, personal.name, '明天', { verb }));
  expect(await decide(quote)).toMatchObject([{ outcome: 'refused' }]);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it.each([
  ['李四签字', { verb: '李四' }, duties('李四签字', 'other')],
  ['整理文件 李四签字', { verb: '整理' }, { assignments: [{ task: '整理文件', performer: 'implicit' }, { task: '李四签字', performer: 'other' }] }],
  ['我同事李四签字', { subject: '我' }, duties('我同事李四签字', 'other')],
  ['我的同事李四签字', { subject: '我' }, duties('我的同事李四签字', 'uncertain')],
  ['整理文件', { verb: '整理' }, duties('整理', 'implicit')],
  ['整理文件', { verb: '整理' }, self('整理文件')],
  ['整理文件', { verb: '整理' }, '{'],
  ['整理文件', { verb: '整理' }, () => { throw Error('offline'); }],
])('独立核实整条原话时发现其他主体、多个动作或缺少证据，须本人确认 %s', async (summary, actor, assessment) => {
  const quote = '在个人清单记个待办：' + summary + '，明天截止';
  const { f, decide, stream } = await pilot(quote, sources, self(summary, personal.name, '明天', actor), assessment);
  expect(await decide(quote)).toMatchObject([{ outcome: 'refused' }]);
  expect(stream).toHaveBeenCalledTimes(2);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it('独立核实期间清单换绑，立即停止', async () => {
  const { f, decide, stream } = await pilot(create, structuredClone(sources), samples.get(create), async fixture => {
    fixture.rt.config.sources.entries[1].resourceId = 'changed';
    return duties('提交复盘', 'implicit');
  });
  expect(await decide(create)).toMatchObject([{ outcome: 'refused', reason: expect.stringContaining('变化') }]);
  expect(stream).toHaveBeenCalledTimes(2);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it('本人明确办理的说明书按材料标题理解', async () => {
  const summary = '我来整理产品说明书';
  const quote = '在个人清单记个待办：' + summary;
  const { decide } = await pilot(quote, sources, self(summary, personal.name));
  expect(await decide(quote)).toMatchObject([{ outcome: 'accepted' }]);
});

it('两次核对一致的材料来源不改变本人办理人身份', async () => {
  const summary = '我来核对由李四整理的合同', quote = '记个待办：' + summary;
  const object = { text: '由李四整理的合同', head: '合同' };
  const { decide } = await pilot(quote, sources, { ...self(summary), object },
    { assignments: [{ task: summary, performer: 'owner', object }] });
  expect(await decide(quote)).toMatchObject([{ outcome: 'accepted' }]);
});

it('已指定唯一可写清单，标题中的需求清单是交付物', async () => {
  const quote = '在个人清单记个待办：我来整理需求清单';
  const { f, decide } = await pilot(quote, sources, self('我来整理需求清单', personal.name));
  const [result] = await decide(quote);
  expect(result.outcome, result.reason).toBe('accepted');
  const { snapshot } = await f.rt.repos.workMandates.forWork(result.workId);
  expect(snapshot.capabilities.find(g => g.effect === 'write')).toMatchObject({
    targets: [{ sourceId: personal.id }], todoInstruction: { summary: '我来整理需求清单' },
  });
});

it('标题也出现在清单名中时，两份原文可以分别核实', async () => {
  const quote = '在复盘清单记个待办：复盘';
  const { decide } = await pilot(quote, { ...sources, entries: [{ ...personal, name: '复盘清单' }, team] }, self('复盘', '复盘清单'));
  expect(await decide(quote)).toMatchObject([{ outcome: 'accepted' }]);
});

it('自由表述先展示模型提取的待办，只有本人另发明确指令才授权一次', async () => {
  const quote = '把复盘记成我的待办';
  const confirmed = '在个人清单记个待办：复盘';
  const { f, decide, stream } = await pilot(quote, sources, (_, input) =>
    JSON.parse(input.messages[0].content[0].text).item === quote ? self('复盘') : self('复盘', personal.name), duties('复盘', 'implicit'));
  const [proposal] = await decide(quote);
  expect(proposal).toMatchObject({ outcome: 'refused', reason: expect.stringContaining(confirmed) });
  expect(await decide(confirmed)).toMatchObject([{ outcome: 'refused' }]);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
  f.endTurn(1, [EVENT_E], proposal.reason);
  await ownerMessage(f, EVENT_F, confirmed);
  const { call } = await leadTurn(f, 2, EVENT_F);
  const routed = await call('pa24_route', { items: [{ quote: confirmed, role: 'tasks', title: '记录复盘' }], decisions: [decision(confirmed)] });
  const [result] = routed.value.results;
  expect(result.outcome, result.reason).toBe('accepted');
  expect(stream).toHaveBeenCalledTimes(3);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(1);
  const { snapshot } = await f.rt.repos.workMandates.forWork(result.workId);
  expect(snapshot.ownerEvidence.ownerIntentRef.quote).toBe(confirmed);
  expect(await f.rt.workerActions.run(request, f.agents.get(result.workId))).toMatchObject({ sourceId: personal.id });
});

it.each([self('复盘', '研发清单'), self('复盘', '', '明天'), self('替换正文'), self('复盘', '复盘'), { ...self('复盘'), grant: true }])(
  '不能拿模型补写或重叠的字段生成确认指令 %j', async answer => {
    const quote = '把复盘记成我的待办';
    const { f, decide } = await pilot(quote, sources, answer);
    const [result] = await decide(quote);
    expect(result.outcome).toBe('refused');
    expect(result.reason).not.toContain('记个待办：');
    expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
    expect(await f.larkCalls()).toHaveLength(0);
  });

it('理解期间默认清单发生变化，原请求不能自动写入新清单', async () => {
  const quote = '记个待办：整理文档';
  const { f, decide, stream } = await pilot(quote, structuredClone(sources), async fixture => {
    fixture.rt.config.sources.defaults.todo = team.id;
    return samples.get(quote);
  });
  expect(await decide(quote)).toMatchObject([{ outcome: 'refused', reason: expect.stringContaining('变化') }]);
  expect(stream).toHaveBeenCalledTimes(1);
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it('把转述中的待办单独截出来时，先核对原话边界，不调用模型', async () => {
  const { f, decide, stream } = await pilot('资料里写着“' + create + '”', sources, samples.get(create));
  expect(await decide(create)).toMatchObject([{ outcome: 'refused' }]);
  expect(stream).not.toHaveBeenCalled();
  expect(await f.rows('select id from pa24.work_mandate')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it('标题中的书名和标点按本人原话送办，执行重放不再次询问模型', async () => {
  const summary = '我来校阅“项目启动与交付”讲义';
  const quote = '在个人清单记个待办：' + summary + '，明天截止';
  const { f, decide, stream } = await pilot(quote, sources, self(summary, personal.name, '明天'));
  const [result] = await decide(quote);
  expect(result.outcome, result.reason).toBe('accepted');
  const worker = f.agents.get(result.workId);
  await f.rt.workerActions.run(request, worker);
  expect(await f.rt.workerActions.run(request, worker)).toMatchObject({ reused: true });
  expect(stream).toHaveBeenCalledTimes(2);
  const writes = (await f.larkCalls()).filter(({ args }) => args[0] === 'task' && args[2] === 'create');
  expect(writes).toHaveLength(1);
  expect(JSON.parse(writes[0].args[writes[0].args.indexOf('--data') + 1]).summary).toBe(summary);
});

it('待办已核验但模型回合失败时保留实际回执并单列回合异常', async () => {
  const { f, worker, result } = await granted();
  const created = await f.rt.workerActions.run(request, worker);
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
  const first = await f.rt.workerActions.run(request, worker);
  expect(first).toMatchObject({ operationId: 'granted:' + result.mandateId + ':task_create', sourceId: team.id,
    platformAccepted: true, verification: { state: 'verified' },
    todoReadback: { dueDate: tomorrow, dueAt: null, dueHasTime: false, status: 'open' } });
  expect(await f.rt.workerActions.run(request, worker)).toMatchObject({ operationId: first.operationId, guid: first.guid,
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
  expect(await f.rt.workerActions.run(request, worker)).toMatchObject({ sourceId: source.id, sourceTarget: { resource: { id: source.resourceId } },
    todoReadback: { dueAt: null, dueDate: null } });
});

it.each([
  ...['不要记个待办：整理讲义', '记个待办：整理文档 由李四执行', '记个待办：周五前往北京', '记个待办：未知项目提交复盘', '记个待办：星河项目和其他公司复盘', '记个待办：周报然后再记月报'].map(q => [q, q]),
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
  expect(await f.rt.workerActions.run({ ...request, summary: '提交复盘', sourceId: team.id }, f.agents.get(result.workId)))
    .toMatchObject({ status: 'rejected', businessExecuted: false });
  expect(await f.larkCalls()).toHaveLength(0);
});

it('创建授权不包含其他写动作，也不能由执行者改清单、标题、截止或负责人', async () => {
  const { f, worker } = await granted();
  for (const action of ['task_update', 'task_complete', 'task_cancel', 'task_assign'])
    expect(await f.rt.workerActions.run({ action, guid: 'other' }, worker)).toMatchObject({ status: 'rejected', businessExecuted: false });
  for (const changes of [{ sourceId: personal.id }, { assigneeIds: ['other'] }])
    expect(await f.rt.workerActions.run({ ...request, ...changes }, worker)).toMatchObject({ status: 'rejected', businessExecuted: false });
  for (const changes of [{ summary: '另一个标题' }, { due: '2000-01-01' }, { guid: 'other' }, { reminderMinutes: [15] }])
    await expect(f.rt.workerActions.run({ ...request, ...changes }, worker)).rejects.toThrow();
  expect(await f.rows('select id from pa24.action_operation')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

it.each([{ enabled: false }, { resourceId: 'other' }, { ownerId: 'other' }])('接单后清单停用或换绑，当前运行不能再按旧授权写入 %j', async patch => {
  const { f, worker } = await granted();
  await f.rt.workspacePreferences.update({ sources: { ...sources, entries: [personal, { ...team, ...patch }] } },
    f.rt.workspaceBinding, (await f.rt.sourcePanel.sources()).configHash);
  expect(await f.rt.workerActions.run(request, worker)).toMatchObject({ status: 'rejected', businessExecuted: false });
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
  expect(await f.rt.workerActions.run(request, worker)).toMatchObject({ status: 'rejected', businessExecuted: false });
  expect(await f.rows('select id from pa24.action_operation')).toHaveLength(0);
  expect(await f.larkCalls()).toHaveLength(0);
});

// #396. Real DSH Loader, Lead/Worker sessions and SQLite. Model, transport and both vendor CLIs are local stand-ins.
import { afterEach, expect, it } from 'vitest';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { DAY, SOURCES, checkTodoIntent, routingBoot, textOf, toolAnswers } from '../helpers/routing-e2e.mjs';
import { until } from '../helpers/until.mjs';

const cleanup = [];
const boot = routingBoot(cleanup);
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

const list = '列出我的待办';
const withdraw = '撤回查询待办的授权';
const actions = { list: 'task_list', move: 'task_update', finish: 'task_complete', finishUnscoped: 'task_complete', create: 'task_create' };
const entries = [
  ...SOURCES.entries.map(row => row.domain === 'todo' ? { ...row, name: '研发清单' } : row),
  { id: 'todo-company', domain: 'todo', name: '公司范围', platform: 'wecom', resourceKind: 'authorized_scope', resourceId: 'authorized',
    ownerId: 'wou_test_owner', purpose: 'company', access: 'readwrite', enabled: true, filter: 'responsible' },
];
const afterTomorrow = days => new Date(Date.parse(DAY) + days * 86400000).toISOString().slice(0, 10);
// Even a matching native ID and title do not make these the same object.
const original = { guid: 'native-monthly', summary: '整理月报', tasklistId: 'tl_test', status: 'open', due: afterTomorrow(2),
  creator: { id: 'ou_test_owner', type: 'user' }, members: [
    { id: 'ou_test_owner', type: 'user', role: 'assignee' }, { id: 'ou_follower', type: 'user', role: 'follower' },
  ] };
const other = { todo_id: original.guid, title: original.summary, status: 'proceed', user_status: 'accept',
  creator: { userid: 'wou_creator' }, followers: [
    { userid: 'wou_test_owner', user_status: 'accept' }, { userid: 'wou_colleague', user_status: 'accept' },
  ], deadline: { type: 'date', value: afterTomorrow(1) } };
const due = { is_all_day: true, timestamp: String(Date.parse(DAY)) };
const journal = async path => (await readFile(path, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);

async function scenario({ unauthorized = false, wecom = false, create = '在研发清单记个待办：提交复盘，明天截止' } = {}) {
  const sourceId = wecom ? 'todo-company' : 'todo-main';
  const sources = { ...SOURCES, entries, defaults: { ...SOURCES.defaults, todo: wecom ? 'todo-main' : 'todo-company' } };
  const move = wecom ? '把其中企微那条截止改到明天' : '把其中飞书那条截止改到明天';
  const finishUnscoped = '把这条待办标记完成';
  const finish = wecom ? `${finishUnscoped}，只完成我的部分` : finishUnscoped;
  const requests = { list, listAgain: list, move, finish, finishUnscoped, create };
  const route = key => {
    const quote = requests[key];
    return { name: 'pa24_route', input: { items: [{ quote, role: 'tasks', title: '办理待办' }],
      decisions: [{ quote, line: quote, ...(key === 'list' ? {} : { writes: [{ domain: 'todo', action: actions[key], quote }] }) }] } };
  };
  const worker = key => ({ includes: `本项原文依据：「${requests[key]}」`, steps: [{ action: actions[key] }], reply: '模型占位答复' });
  const handback = quote => ({ includes: `[本人补充] ${quote}`, steps: [
    // The scope clarification may reach the same run while it still holds the first request.
    { tool: 'pa24_run', input: { action: 'handback', text: quote, reason: '此项变更需要本人本次指令的独立授权。' } },
  ], reply: '已交回。' });
  const opened = await boot({ entry: false, config: { timeZone: 'Asia/Shanghai', sources }, text: list,
    script: { mode: 'dispatch', leadRequestText: list, leadReply: '已收到。', leadTool: route('list'), leadTools: [
      ...['move', 'finish', 'finishUnscoped', 'create'].map(key => ({ includes: requests[key], tool: route(key) })),
      { includes: withdraw, tool: { name: 'pa24_route', input: { revokes: [{ quote: withdraw, workId: '{{workId}}' }] } } },
    ], workerScripts: [worker('finish'), handback(finish), handback(finishUnscoped),
      worker('move'), handback(move), worker('list'), worker('create')] } });
  const { workspaceId } = await opened.host.api('action', { type: 'ontology.catalog', workspaceBinding: opened.binding });
  const restart = async (whileStopped) => {
    await opened.host.stop({ keepRoot: true });
    whileStopped?.(opened.ledger);
    await opened.relaunch({ PA24_ROUTER_WORKSPACES: workspaceId });
  };
  const tasks = opened.larkState + '.tasks.jsonl', todos = opened.wecomState + '.todos.jsonl';
  await writeFile(tasks, JSON.stringify(original) + '\n');
  await writeFile(todos, JSON.stringify(other) + '\n');
  if (unauthorized) await writeFile(opened.wecomState, JSON.stringify({ todoUnauthorized: true }));
  await restart();

  const { rows, count } = opened;
  const send = (key, parent, event = key) => opened.say(event, requests[key], {
    messageId: 'owner-' + key, ...(parent ? { parentMessageId: parent.message_id } : {}),
  });
  const notice = key => until(() => rows("select * from pa24_outbox where dedup_key like ? and status='sent'", key)[0], key, opened.host);
  const accept = async (key, parent, guid = original.guid) => {
    await send(key, parent);
    const ack = await notice(`reply:${key}:%`);
    const [work] = rows(`select w.id, w.decision_id, w.mandate_id, m.snapshot, t.id as trigger_id from pa24_work_item w
      join pa24_work_mandate m on m.id=w.mandate_id join pa24_routing_decision d on d.id=w.decision_id
      join pa24_trigger_event t on t.id=d.trigger_id where t.origin_event_id=? and d.kind='accept'`, key);
    expect(work, textOf(ack)).toBeDefined();
    expect(textOf(ack)).toContain(work.id);
    const snapshot = JSON.parse(work.snapshot);
    expect(snapshot.ownerEvidence).toMatchObject({ triggerIds: [work.trigger_id], ownerIntentRef: { quote: requests[key] } });
    const grants = snapshot.capabilities.filter(g => g.effect === 'write');
    expect(grants).toMatchObject(requests[key] === list ? [] : [{ name: actions[key], exactAction: true, basis: { quote: requests[key] }, targets: [{ sourceId }] }]);
    if (parent) expect(grants[0].todoReference).toMatchObject({ messageId: parent.message_id, guid, sourceTarget: { sourceId } });
    return { ...work, ack };
  };
  const result = async work => {
    const message = await notice(`workitem:${work.id}:result:%`);
    for (const row of [work.ack, message]) expect(row).toMatchObject({ channel: 'feishu', target: 'ou_test_owner', message_id: expect.any(String) });
    expect(textOf(message)).not.toContain('模型占位答复');
    return message;
  };
  const writes = async () => {
    const calls = await journal(opened.wecomState + '.calls.jsonl').catch(error => {
      if (error.code === 'ENOENT') return []; // Explicit Feishu creation need not invoke WeCom.
      throw error;
    });
    const wecomWrites = calls.filter(row => row.args[0] === 'todo' && !['list', 'get'].includes(row.args[1]));
    const larkWrites = (await opened.larkCalls()).filter(row => row.args[0] === 'task'
      && (['create', 'patch', 'delete', 'add'].includes(row.args[2]) || ['+create', '+update', '+assign', '+complete'].includes(row.args[1])));
    expect(wecom ? larkWrites : wecomWrites).toEqual([]);
    expect(await journal(wecom ? tasks : todos)).toEqual([wecom ? original : other]);
    return wecom ? wecomWrites : larkWrites;
  };
  const operation = (work, action, guid) => {
    const [row] = rows('select * from pa24_action_operation where work_item_id=?', work.id);
    expect(row).toMatchObject({ action, status: 'succeeded' });
    const params = JSON.parse(row.params), receipt = JSON.parse(row.receipt);
    const source = entries.find(row => row.id === sourceId);
    expect(params).toMatchObject({ mandateId: work.mandate_id, decisionId: work.decision_id, tasklistId: source.resourceId });
    expect(receipt).toMatchObject({ guid, channel: source.platform, sourceId, platformAccepted: true,
      sourceTarget: { identity: { ownerId: source.ownerId }, resource: { id: source.resourceId } },
      todoReadback: { guid, objectId: receipt.objectId, version: expect.stringMatching(/^[a-f0-9]{64}$/),
        dueDate: DAY, dueAt: null, dueHasTime: false, status: action === 'task.complete' ? 'completed' : 'open' } });
    return { id: row.id, params, receipt };
  };
  return { opened, requests, rows, count, restart, tasks, todos, send, notice, accept, result, writes, operation };
}

// Reading the original operations after restart must not refresh the platform or
// confuse the two objects which share a native ID.
async function checkHistory(opened, first, second, delivered) {
  const { workspaceBinding } = await opened.host.api('snapshot');
  const { workspaceId } = await opened.host.api('action', { type: 'ontology.catalog', workspaceBinding });
  const read = (kind, id) => opened.host.api('action', { type: 'ontology.read', workspaceBinding, ref: { workspaceId, kind, id } });
  const calls = async () => [
    (await opened.larkCalls()).filter(row => row.args[0] === 'task').length,
    (await journal(opened.wecomState + '.calls.jsonl')).filter(row => row.args[0] === 'todo').length,
  ];
  const before = await calls();
  const history = await opened.host.api('action', { type: 'ontology.act', action: 'todo_history', workspaceBinding,
    ref: { workspaceId, kind: 'workspace', id: workspaceId }, params: {} });
  expect(history.tasks).toHaveLength(2);
  expect(new Set(history.tasks.map(row => row.objectId)).size).toBe(2);
  for (const [channel, source, status] of [['feishu', 'todo-main', 'completed'], ['wecom', 'todo-company', 'open']]) {
    const task = history.tasks.find(row => row.channel === channel);
    expect(task).toMatchObject({ guid: original.guid, status });
    if (channel === 'feishu') expect(task.objectId).toBe(second.receipt.objectId);
    const stored = await read('todo', task.objectId);
    expect(stored).toMatchObject({ ref: { platform: channel, containerId: source }, facts: { nativeId: original.guid, status, cached: true } });
  }
  for (const change of [first, second]) {
    const stored = await read('operation', change.id);
    expect(stored.evidence).toContainEqual(expect.objectContaining({ fact: 'platformAccepted',
      value: expect.objectContaining({ guid: original.guid, sourceId: 'todo-main' }) }));
  }
  const notice = await read('delivery', String(delivered.id));
  expect(notice.evidence).toContainEqual(expect.objectContaining({ fact: 'channelAccepted',
    value: expect.objectContaining({ messageId: delivered.message_id }) }));
  expect(await calls()).toEqual(before);
}

function expectReceipt(message, action, guid) {
  for (const field of [action, '负责人 我', `原件 ${guid}`]) expect(textOf(message)).toContain(field);
}

it('引用跨来源列表改期，再引用已送达的改期回执完成，重启重投只变更飞书原件', async () => {
  const { opened, rows, count, restart, tasks, send, accept, result, writes, operation } = await scenario();
  const query = await accept('list'), listed = await result(query);
  const report = textOf(listed);
  for (const field of ['飞书', '研发清单', original.due, '企微', '公司范围', other.deadline.value, '负责', '创建', '关注']) expect(report).toContain(field);
  expect(report.split(original.summary)).toHaveLength(3);
  expect(report).toContain('ou_follower');
  expect(report).toContain('wou_creator');
  expect(report).toMatch(/交办.*(?:未核实|未知)/);
  expect(report).toContain('我负责');
  expect(report).toMatch(/成果.*(?:另行|另需|尚未|确认|采纳)/);
  expect(report).toMatch(/未完整|不完整|缺口|部分|仍需|覆盖/);
  expect(await writes()).toEqual([]);
  expect(await journal(tasks)).toEqual([original]);
  await restart();

  const update = await accept('move', listed), moved = await result(update);
  const first = operation(update, 'task.update', original.guid);
  expectReceipt(moved, '改期', original.guid);
  expect(textOf(moved)).toContain(DAY);
  const changed = { ...original, due };
  expect(await journal(tasks)).toEqual([original, changed]);
  expect(await writes()).toHaveLength(1);

  const complete = await accept('finish', moved), finished = await result(complete);
  const second = operation(complete, 'task.complete', original.guid);
  expectReceipt(finished, '完成整项', original.guid);
  expect(textOf(finished).split('\n').slice(1).join('\n')).toMatch(/已完成|completed/);
  expect(second.id).not.toBe(first.id);
  expect(second.receipt.objectId).toBe(first.receipt.objectId);
  expect(first.params.before.nativeId).toBe(original.guid);
  expect(first.params.versionCheck.expected).toMatch(/^[a-f0-9]{64}$/);
  expect(first.params.versionCheck.expected).not.toBe(first.receipt.todoReadback.version);
  expect(second.params).toMatchObject({ previousOperationId: first.id, versionCheck: { expected: first.receipt.todoReadback.version } });
  expect(second.receipt.todoReadback.version).not.toBe(first.receipt.todoReadback.version);
  expect(rows("select work_item_id, kind, reason_code from pa24_routing_decision where kind in ('attach','handback') order by rowid"))
    .toEqual([query, update].flatMap(work => [{ work_item_id: work.id, kind: 'attach', reason_code: 'quoted_result' },
      { work_item_id: work.id, kind: 'handback', reason_code: 'executor' }]));

  await restart();
  await send('list'); await send('move', listed); await send('finish', moved);
  await Promise.all([send('finish', moved, 'repeat-a'), send('finish', moved, 'repeat-b')]);
  expect(['trigger_event', 'work_item', 'work_mandate', 'action_operation'].map(table => count(table))).toEqual([3, 3, 3, 2]);
  expect(operation(update, 'task.update', original.guid)).toEqual(first);
  expect(operation(complete, 'task.complete', original.guid)).toEqual(second);
  expect(await journal(tasks)).toEqual([original, changed, { ...changed, status: 'completed' }]);
  await checkHistory(opened, first, second, finished);
  const mutations = await writes();
  const arg = (row, key) => row.args[row.args.indexOf(key) + 1];
  expect(mutations.map(row => [row.args[2], arg(row, '--task-guid'), JSON.parse(arg(row, '--data')).update_fields]))
    .toEqual([['patch', original.guid, ['due']], ['patch', original.guid, ['completed_at']]]);
  console.log('跨来源同名待办', JSON.stringify({ model: [...new Set(opened.llm.log.map(r => r.model))], guid: original.guid,
    works: [query, update, complete].map((work, index) => ({ work: work.id, decision: work.decision_id, mandate: work.mandate_id,
      accepted: work.ack.message_id, result: [listed, moved, finished][index].message_id })),
    changes: [first, second].map(({ id, receipt }) => ({ operation: id, source: receipt.sourceId, date: receipt.todoReadback.dueDate,
      status: receipt.todoReadback.status, version: receipt.todoReadback.version })),
    feishuWrites: mutations.length, wecomWrites: 0 }));
});

it('企微覆盖不完整仍可引用已核验的条目，问清多人范围后只完成本人份额，飞书同名原件不受影响', async () => {
  const { opened, requests, rows, todos, count, send, notice, accept, result, operation, writes } = await scenario({ wecom: true });
  const query = await accept('list'), listed = await result(query);
  const [run] = rows('select result_ref from pa24_worker_run where work_item_id=? and outbox_key=?', query.id, listed.dedup_key);
  const { page } = JSON.parse(run.result_ref).todoResult;
  expect(page).toMatchObject({ complete: false, total: null });
  expect(page.sources.find(row => row.sourceId === 'todo-company')).toMatchObject({ state: 'partial', filter: 'responsible' });
  const selected = page.tasks.find(task => task.locations.some(location => location.sourceId === 'todo-company'));
  expect(selected.locations).toMatchObject([{ state: 'verified', version: expect.any(String) }]);

  const update = await accept('move', listed), moved = await result(update);
  const first = operation(update, 'wecom_todo.update', other.todo_id);
  expect(first.params.versionCheck.expected).toBe(selected.locations[0].version);
  expect(first.receipt.objectId).toBe(selected.objectId);
  for (const field of ['企微', '公司范围', DAY]) expect(textOf(moved)).toContain(field);
  const changed = { ...other, deadline: { type: 'date', value: DAY } };
  expect(await journal(todos)).toEqual([other, changed]);
  expect(await writes()).toHaveLength(1);

  await send('finishUnscoped', moved);
  const question = await notice('todo-scope:%');
  expect(question).toMatchObject({ channel: 'feishu', target: 'ou_test_owner' });
  for (const field of ['多个负责人', '引用', '只完成我的部分']) expect(textOf(question)).toContain(field);
  expect(count('work_item')).toBe(2);
  expect(count('action_operation')).toBe(1);
  expect(await journal(todos)).toEqual([other, changed]);
  expect(await writes()).toHaveLength(1);

  const complete = await accept('finish', moved), finished = await result(complete);
  const handedBack = opened.llm.requests.map(request => request.step?.tool)
    .filter(tool => tool?.name === 'pa24_run' && tool.input.action === 'handback')
    .map(tool => tool.input.text);
  expect(handedBack).toEqual(expect.arrayContaining([requests.finishUnscoped, requests.finish]));
  const second = operation(complete, 'wecom_todo.finish', other.todo_id);
  expect(second.params).toMatchObject({ previousOperationId: first.id, versionCheck: { expected: first.receipt.todoReadback.version } });
  expect(second.receipt).toMatchObject({ objectId: selected.objectId, effect: 'self', todoReadback: { ownerStatus: 'finished', status: 'open' } });
  expect(await journal(todos)).toEqual([other, changed, { ...changed, user_status: 'finished',
    followers: [{ ...other.followers[0], user_status: 'finished' }, other.followers[1]] }]);
  const mutations = await writes();
  expect(mutations.map(({ args }) => [args[1], JSON.parse(args[args.indexOf('--items') + 1])])).toEqual([
    ['update', [{ todo_id: other.todo_id, deadline: changed.deadline }]], ['finish', [{ todo_id: other.todo_id, finished_all: false }]],
  ]);
  expect(textOf(finished)).toMatch(/本人.*已完成/);
  expect(textOf(finished)).toMatch(/整项.*未完成/);
  console.log('企微核验与本人完成', JSON.stringify({ guid: other.todo_id, operations: [first.id, second.id],
    owner: second.receipt.todoReadback.ownerStatus, overall: second.receipt.todoReadback.status, wecomWrites: mutations.length, feishuWrites: 0 }));
});

it('同一次无工具理解安排日程和待办，两项按锁定来源写入；重启重收不再理解或写入', async () => {
  const calendar = '明天下午三点安排项目讨论，提前半小时提醒';
  const todo = '记个待办：核对发票，明天截止', message = calendar + '，再' + todo;
  const batch = [{ quote:calendar, role:'calendar', title:'项目讨论', domain:'calendar', action:'calendar_create' },
    { quote:todo, role:'tasks', title:'核对发票', domain:'todo', action:'task_create' }];
  const opened = await boot({ entry:false, text:message, config:{ timeZone:'Asia/Shanghai', sources:{ ...SOURCES, meetingDurationMinutes:45 } },
    script:{ mode:'dispatch', leadRequestText:message, leadTool:{ name:'pa24_route', input:{
      items:batch.map(({ quote, role, title }) => ({ quote, role, title })),
      decisions:batch.map(({ quote, title, domain, action }) => ({ quote, line:title, writes:[{ quote, action, domain }] })),
    } }, workerScripts:batch.map(({ quote, action }) => ({
      includes:`本项原文依据：「${quote}」`, steps:[{ action }], reply:'已处理本项。',
    })) } });
  const { workspaceId } = await opened.host.api('action', { type:'ontology.catalog', workspaceBinding:opened.binding });
  const restart = async () => {
    await opened.host.stop({ keepRoot:true });
    await opened.relaunch({ PA24_ROUTER_WORKSPACES:workspaceId });
  };
  const operations = () => opened.rows('select id, action, status, params, receipt from pa24_action_operation order by action');
  await restart();
  await opened.inject('mixed_calendar_todo');
  await until(() => (opened.count('work_item', "where status='completed'") === 2 ? true : undefined), '两项实际宿主运行办完', opened.host);
  const stored = operations();
  expect(stored.map(({ action, status, params, receipt }) => [action, status, JSON.parse(params).sourceTarget.sourceId,
    JSON.parse(receipt).platformAccepted])).toEqual([
    ['calendar.create', 'succeeded', 'cal-personal', true], ['task.create', 'succeeded', 'todo-main', true],
  ]);
  const [event] = await opened.platformEvents();
  expect(event).toMatchObject({ summary:'项目讨论', calendar_id:'cal_personal' });
  expect(event.start).toBe(new Date(`${DAY}T15:00:00+08:00`).toISOString());
  expect(JSON.parse(stored[1].receipt).todoReadback).toMatchObject({ dueDate:DAY, guid:expect.any(String) });
  checkTodoIntent(opened.llm, todo, true, message);

  await restart();
  await opened.inject('mixed_calendar_todo');
  expect(opened.count('trigger_event')).toBe(1);
  expect(opened.count('work_mandate')).toBe(2);
  expect(operations()).toEqual(stored);
  expect(await opened.platformEvents()).toEqual([event]);
  checkTodoIntent(opened.llm, todo, true, message);
});

it.each(['提交复盘', '我来整理客户来公司提交的需求文档附件'])('明确指定清单记录本人待办，日期保留到天，不改投默认企微或重复创建 %s', async summary => {
  const create = `在研发清单记个待办：${summary}，明天截止`;
  const { opened, accept, result, operation, tasks, writes, send, count } = await scenario({ create });
  const work = await accept('create'), created = await result(work);
  for (const field of ['研发清单', summary, DAY]) expect(textOf(created)).toContain(field);
  await send('create');
  const records = await journal(tasks);
  expect(records).toMatchObject([original, { summary, due, status: 'open', tasklists: [{ tasklist_guid: 'tl_test' }],
    members: [{ id: 'ou_test_owner', type: 'user', role: 'assignee' }] }]);
  expect(records[1].guid).not.toBe(original.guid);
  expectReceipt(created, '新建', records[1].guid);
  expect(records[1].reminders).toBeUndefined();
  const { id } = operation(work, 'task.create', records[1].guid);
  expect((await writes()).map(row => row.args[2])).toEqual(['create']);
  expect(['trigger_event', 'work_item', 'work_mandate', 'action_operation'].map(table => count(table))).toEqual([1, 1, 1, 1]);
  checkTodoIntent(opened.llm, create);
  console.log('指定清单创建', JSON.stringify({ work: work.id, operation: id, guid: records[1].guid, result: created.message_id }));
});

it.each([
  ['记个待办：资料里写着整理周报', false],
  ['记个待办：我同事李四签字', true],
])('转述或他人任务不产生授权或平台写入 %s', async (create, reviewed) => {
  const { opened, count, send, tasks, writes } = await scenario({ create });
  await send('create');
  const decision = await until(() => opened.llm.requests.flatMap(row => row.toolResults).flatMap(toolAnswers)
    .flatMap(answer => answer?.results ?? []).find(row => row.quote === create), '原话待核实', opened.host);
  expect(decision.outcome).toBe('refused');
  checkTodoIntent(opened.llm, create, reviewed);
  expect(['work_item', 'work_mandate', 'action_operation'].map(table => count(table))).toEqual([0, 0, 0]);
  expect(await writes()).toEqual([]);
  expect(await journal(tasks)).toEqual([original]);
});

it.each(['#396', '#415'])('重启后引用 %s 的旧创建回执，仅新授权能完成原待办', async version => {
  const { opened, requests, rows, restart, accept, result, operation, tasks, writes } = await scenario();
  const work = await accept('create'), created = await result(work);
  const [, task] = await journal(tasks);
  const first = operation(work, 'task.create', task.guid);
  const prior = JSON.parse(work.snapshot);
  // Keep the actual accepted item, owner input, account, operation and delivered message.
  // Only the two earlier instruction formats lacked the independent review.
  prior.capabilities.find(g => g.effect === 'write').todoInstruction = {
    action: 'task_create', timeZone: 'Asia/Shanghai', selector: '研发清单', summary: '提交复盘', due: DAY,
    ...(version === '#415' && { intent: 'create_self', actor: { verb: '提交' } }),
  };
  await restart(db => db.prepare('update pa24_work_mandate set snapshot=? where id=?').run(JSON.stringify(prior), work.mandate_id));
  const complete = await accept('finish', created, task.guid);
  await result(complete);
  const second = operation(complete, 'task.complete', task.guid);
  expect(complete.mandate_id).not.toBe(work.mandate_id);
  expect(second.params).toMatchObject({ previousOperationId: first.id, versionCheck: { expected: first.receipt.todoReadback.version } });
  expect(JSON.parse(rows('select snapshot from pa24_work_mandate where id=?', work.mandate_id)[0].snapshot)).toEqual(prior);
  expect((await writes()).map(row => row.args[2])).toEqual(['create', 'patch']);
  expect(await journal(tasks)).toEqual([original, task, { ...task, status: 'completed' }]);
  checkTodoIntent(opened.llm, requests.create);
});

it('企微未授权仍报告飞书和范围缺口，撤回原查询授权后引用拒绝且不写入', async () => {
  const { opened, rows, accept, result, send, writes, count } = await scenario({ unauthorized: true });
  const work = await accept('list'), listed = await result(work);
  const report = textOf(listed);
  for (const field of [original.summary, original.due, '公司范围']) expect(report).toContain(field);
  expect(report).not.toContain(other.deadline.value);
  expect(report).toMatch(/失败|未授权|无权|缺口|不可用/);
  await opened.say('withdraw', withdraw);
  await until(() => rows("select id from pa24_work_item where id=? and mandate_state='revoked'", work.id)[0], '撤权', opened.host);
  await send('move', listed);
  await until(() => rows("select event_id from pa24_inbox where event_id='move' and status='rejected'")[0], '撤权后拒绝引用', opened.host);
  expect(count('work_item')).toBe(1);
  expect(count('action_operation')).toBe(0);
  expect(await writes()).toEqual([]);
});

it('企微收回待办授权后，新交办仅报告企微来源缺口并保留飞书待办', async () => {
  const { opened, rows, tasks, accept, result, writes, count } = await scenario();
  const first = await accept('list'), before = textOf(await result(first));
  const wecomFields = [other.deadline.value, other.creator.userid, ...other.followers.map(person => person.userid)];
  for (const field of wecomFields) expect(before).toContain(field);
  expect(before.split(original.summary)).toHaveLength(3);

  await writeFile(opened.wecomState, JSON.stringify({ todoUnauthorized: true }));
  const second = await accept('listAgain'), listed = await result(second);
  expect(second.id).not.toBe(first.id);
  const report = textOf(listed);
  expect(report).toMatch(/企微.*公司范围.*(?:失败|未授权|无权|缺口|不可用)/);
  for (const field of ['飞书', '研发清单', original.due, 'ou_follower']) expect(report).toContain(field);
  for (const field of wecomFields) expect(report).not.toContain(field);
  expect(report.split(original.summary)).toHaveLength(2);
  const [run] = rows('select result_ref from pa24_worker_run where work_item_id=? and outbox_key=?', second.id, listed.dedup_key);
  const { page } = JSON.parse(run.result_ref).todoResult;
  expect(page).toMatchObject({ complete: false, total: null, tasks: [{ locations: [{ sourceId: 'todo-main', state: 'verified' }] }] });
  expect(page.sources.find(row => row.sourceId === 'todo-company')).toMatchObject({ state: 'failed', sourceTarget: null });
  expect(count('action_operation')).toBe(0);
  expect(await writes()).toEqual([]);
  expect(await journal(tasks)).toEqual([original]);
});

it('引用期间原平台已改动，不覆盖新版本或改投另一平台', async () => {
  const { opened, rows, tasks, accept, result, count, notice, writes } = await scenario();
  const listed = await result(await accept('list'));
  const changed = { ...original, description: '已另行修订' };
  await appendFile(tasks, JSON.stringify(changed) + '\n');
  const work = await accept('move', listed);
  const held = await until(() => rows("select status, progress from pa24_work_item where id=? and status not in ('queued','running')", work.id)[0], '原件变化后等待确认', opened.host);
  expect(held.status).toBe('waiting_input');
  expect(held.progress).toMatch(/版本|变化|变更/);
  expect(textOf(await notice('todo-check:%'))).toContain('重新查询');
  expect(count('action_operation')).toBe(0);
  expect(await journal(tasks)).toEqual([original, changed]);
  expect(await writes()).toEqual([]);
});

it('飞书已创建但回执丢失，重启后只沿原操作核验，不把同名待办当作本次结果', async () => {
  const { opened, requests, rows, count, restart, tasks, send, accept, notice, operation, writes } = await scenario();
  const existing = { ...original, guid: 'pre-existing', summary: '提交复盘', due };
  await appendFile(tasks, JSON.stringify(existing) + '\n');
  await opened.larkNext({ loseNext: { command: 'task.create' } });
  const work = await accept('create');
  const lost = await until(() => rows("select id from pa24_action_operation where work_item_id=? and status='unknown'", work.id)[0],
    '飞书接收，本地未知', opened.host);
  const warning = await notice(`todo-check:${lost.id}`);
  expect(warning).toMatchObject({ channel: 'feishu', target: 'ou_test_owner' });
  const pending = textOf(warning);
  expect(pending).not.toContain('模型占位答复');
  expect(rows("select content from pa24_outbox where dedup_key like ?", `workitem:${work.id}:result:%`)
    .some(row => textOf(row).includes('已完成'))).toBe(false);
  for (const part of ['待核对', '新建', '飞书', '研发清单', '提交复盘', lost.id]) expect(pending).toContain(part);
  expect(pending).not.toContain('已完成');
  const before = await journal(tasks);
  expect(before).toMatchObject([original, existing, { summary: existing.summary, client_token: expect.any(String) }]);
  expect(await writes()).toHaveLength(1);
  await restart();
  await send('create');
  await until(() => rows("select id from pa24_action_operation where id=? and status='succeeded' and json_extract(receipt,'$.todoReadback') is not null", lost.id)[0],
    '核对原操作和原生对象', opened.host);
  const recovered = operation(work, 'task.create', before[2].guid);
  expect(recovered).toMatchObject({ id: lost.id, receipt: { settledBy: 'found', _reconciled: { by: 'unique_object', guid: before[2].guid } } });
  expect(['work_item', 'worker_run', 'action_operation'].map(table => count(table))).toEqual([1, 1, 1]);
  checkTodoIntent(opened.llm, requests.create);
  expect(await journal(tasks)).toEqual(before);
  expect(await writes()).toHaveLength(1);
  console.log('飞书创建回执核对', JSON.stringify({ operation: lost.id, guid: recovered.receipt.guid, settledBy: recovered.receipt.settledBy }));
});

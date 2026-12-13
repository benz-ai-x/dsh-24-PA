// #394. Real DSH sessions, SQLite and admission, with the model and Feishu under test control.
import { afterEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { DAY, SOURCES, event, launchObserver, routingBoot, textBlocks, textOf, toolAnswers } from '../helpers/routing-e2e.mjs';
import { until } from '../helpers/until.mjs';

const cleanup = [];
const boot = routingBoot(cleanup);
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

const schedule = '查明天下午的日程', tasks = '列出今天到期的待办', message = `${schedule}，再${tasks}`;
const title = '查询安排', supplement = '只看三点以后';
const calendar = { quote: schedule, role: 'calendar', title };
const decision = { quote: schedule, line: schedule };
const query = from => ({ action: 'calendar_query', from: `${DAY}T${from}:00:00+08:00`, to: `${DAY}T18:00:00+08:00` });
const catalog = opened => opened.host.api('action', { type: 'ontology.catalog', workspaceBinding: opened.binding });
const sent = (opened, key) => until(() => opened.rows("select * from pa24_outbox where dedup_key like ? and status='sent' order by id desc", key)[0], key, opened.host);
const countRuns = opened => ['work_item', 'work_mandate', 'worker_run', 'action_operation'].map(table => opened.count(table));

async function selected(options, breakpoint = '') {
  const opened = await boot({ entry: false, config: { sources: SOURCES }, ...options });
  const { workspaceId } = await catalog(opened);
  await opened.host.stop({ keepRoot: true });
  await opened.relaunch({ PA24_ROUTER_WORKSPACES: workspaceId, PA24_TEST_BREAKPOINT: breakpoint });
  return { opened, workspaceId };
}

it('工作区不在名单内，即便原隔离开关打开仍走原入口', async () => {
  const opened = await boot({ entry: false, text: message, script: { steps: [{ text: '原入口答复' }] } });
  const { workspaceId } = await catalog(opened);
  await opened.host.stop({ keepRoot: true });
  await opened.relaunch({ PA24_ROUTER_ENTRY: '1', PA24_ROUTER_WORKSPACES: randomUUID() });
  await opened.inject('outside');
  expect(textOf(await sent(opened, 'reply:outside:1'))).toBe('原入口答复');
  expect(opened.rows('select workspace_id from pa24_ledger_owner')).toEqual([{ workspace_id: workspaceId }]);
  expect(opened.llm.log.some(request => request.tools.includes('pa24_route'))).toBe(false);
  expect(opened.count('trigger_event')).toBe(0);
  expect(opened.count('routing_eval')).toBe(0);
});

it('同一试点名单下两份工作区只经过各自入口，跨工作区面板请求被拒绝', async () => {
  const { opened: pilot, workspaceId } = await selected({ text: schedule, script: { mode: 'dispatch',
    leadTool: { name: 'pa24_route', input: { items: [calendar], decisions: [decision] } },
    leadReply: '收到日程查询', workerAction: query(13), workerReply: '完成日程查询' } });
  const control = await boot({ entry: false, text: schedule, script: { steps: [{ text: '普通入口收到查询' }] } });
  expect((await catalog(control)).workspaceId).not.toBe(workspaceId);
  await control.host.stop({ keepRoot: true });
  await control.relaunch({ PA24_ROUTER_WORKSPACES: workspaceId, PA24_ROUTER_ENTRY: '1' });
  const active = (await pilot.host.api('snapshot')).workspaceBinding;
  await expect(control.host.api('project.meetings', { workspaceBinding: active })).rejects.toThrow();
  await expect(control.host.api('action', { type: 'ontology.catalog', workspaceBinding: active })).rejects.toThrow();
  const send = opened => opened.inject('same-input', { messageId: 'same-native-id' });
  await Promise.all([send(pilot), send(control)]);
  const original = await sent(control, 'reply:same-input:1');
  expect(textOf(original)).toBe('普通入口收到查询');
  const result = await sent(pilot, 'workitem:%:result:%');
  expect(result.target).toBe('ou_test_owner');
  await Promise.all([send(pilot), send(control)]);
  expect(pilot.count('trigger_event')).toBe(1);
  expect(control.count('trigger_event')).toBe(0);
  expect(countRuns(pilot)).toEqual([1, 1, 1, 0]);
  expect(countRuns(control)).toEqual([0, 0, 0, 0]);
  expect(control.llm.log.some(r => r.tools.includes('pa24_route'))).toBe(false);
  expect(pilot.llm.log.some(r => r.tools.includes('pa24_route'))).toBe(true);
  expect(control.count('outbox', "where dedup_key like 'reply:same-input:%'")).toBe(1);
  expect(pilot.count('outbox', "where dedup_key like 'workitem:%:result:%'")).toBe(1);
});

it('选中工作区的评估只有一项未决时，不能用兼容委派绕过逐项授权', async () => {
  const { opened } = await selected({ text: schedule, script: { steps: [
    { tool: { name: 'pa24_route', input: { items: [calendar] } } },
    { tool: { name: 'pa24_delegate', input: { worker: 'calendar', title, instruction: schedule } } },
    { text: '请核对授权' },
  ] } });
  for (const tenantKey of ['', ' ', 'unknown']) {
    const key = randomUUID();
    await opened.inject(key, { tenantKey });
    await until(() => opened.rows("select event_id from pa24_inbox where event_id=? and status='rejected'", key)[0], key, opened.host);
  }
  expect(opened.count('trigger_event')).toBe(0);
  await opened.inject('compat');
  await sent(opened, 'reply:compat:1');
  expect(opened.llm.log[0].tools).toContain('pa24_route');
  expect(opened.count('routing_item')).toBe(1);
  expect(opened.llm.log.flatMap(r => r.toolResults).flatMap(toolAnswers)).toContainEqual(expect.objectContaining({ status: 'needs-routing', businessExecuted: false }));
  expect(countRuns(opened)).toEqual([0, 0, 0, 0]);
});

// Answer only with the summaries that reached the Worker, including the new time window on follow-up.
function summarize(body, step) {
  const result = body.messages.findLast(m => m.role === 'user')?.content.findLast(b => b.type === 'tool_result');
  const [data] = toolAnswers(typeof result?.content === 'string' ? result.content : JSON.stringify(result?.content));
  step.text = data?.complete && data.fresh ? (data.events ?? data.tasks).map(row => row.summary).join('、') : '读取不完整';
}

it('同名两项按接纳回执顺序澄清，待办先返回，日程按补充重新查询，重启重投不串单', async () => {
  const gate = Promise.withResolvers();
  const withdraw = '撤回查询待办的授权';
  let waiting = false, todoWorkId;
  const { opened, workspaceId } = await selected({ text: message, events: [
    event('early', 'cal_team', '午后例会', '13:00', '14:00'), event('late', 'cal_team', '产品评审', '16:00', '17:00'),
    event('private', 'cal_personal', '个人复诊', '17:00', '17:30'),
  ], script: { mode: 'dispatch', leadRequestText: message, leadReply: '已收到。',
    leadTools: [{ includes: withdraw, tool: { name: 'pa24_route', input: { revokes: [{ quote: withdraw, workId: 'from-receipt' }] } } }],
    leadTool: { name: 'pa24_route', input: {
      items: [calendar, { quote: tasks, role: 'tasks', title }],
      decisions: [{ quote: tasks, line: tasks, targets: { todo: 'todo-main' } }, decision],
    } },
    workerScripts: [
      { includes: `[本人补充] ${supplement}`, steps: [query(15)], reply: '补充结果' },
      { includes: `本项原文依据：「${tasks}」`, steps: [{ action: 'task_list', status: 'open', deadline: 'today' }], reply: '到期待办' },
      { includes: `本项原文依据：「${schedule}」`, steps: [query(13)], reply: '初次查询' },
    ] },
    beforeReply: async (body, step) => {
      if (step.tool?.input?.revokes) step.tool.input.revokes[0].workId = todoWorkId;
      if (step.text === '初次查询') { waiting = true; await gate.promise; }
      if (['初次查询', '补充结果', '到期待办'].includes(step.text)) summarize(body, step);
    } });
  cleanup.push(gate.resolve);
  const { rows, count, ledger } = opened;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
  const items = [{ guid: 'today', summary: '提交评估', due: today }, { guid: 'tomorrow', summary: '明日待办', due: DAY }];
  await appendFile(opened.larkState + '.tasks.jsonl', items.map(row => JSON.stringify(row) + '\n').join(''));

  const send = (eventId = 'two') => opened.inject(eventId, { messageId: 'msg-two' });
  // A refused group delivery must not reserve the owner's private message.
  await opened.inject('group', { messageId: 'msg-two', chatType: 'group' });
  expect(count('inbox', "where event_id='group' and status='rejected'")).toBe(1);
  await send();
  const receipt = await sent(opened, 'reply:two:1');
  expect(opened.llm.log[0].tools).toContain('pa24_route');
  const members = rows(`select w.id, w.role, w.title, w.parent_session_id, d.id as decision, m.snapshot from pa24_routing_receipt_member r
    join pa24_work_item w on w.id=r.work_item_id join pa24_work_mandate m on m.id=w.mandate_id
    join pa24_routing_decision d on d.id=w.decision_id and d.mandate_id=m.id and d.kind='accept' order by r.seq`);
  const [b, a] = members;
  todoWorkId = b.id;
  expect(members.map(w => [w.role, w.title])).toEqual([['tasks', title], ['calendar', title]]);
  expect(textOf(receipt)).toContain(`1. ${tasks}（编号 ${b.id}）\n2. ${schedule}（编号 ${a.id}）`);
  const [trigger] = rows("select * from pa24_trigger_event where origin_event_id='two'");
  expect(trigger).toMatchObject({ workspace_id: workspaceId, text: message, source_identity: 'cli_test_app/test-tenant/ou_test_owner' });
  for (const [w, quote, name, sourceId] of [[a, schedule, 'calendar_query', null], [b, tasks, 'task_list', 'todo-main']]) {
    const mandate = JSON.parse(w.snapshot);
    expect(w.parent_session_id).toBe(trigger.session_id);
    expect(mandate).toMatchObject({ workItemId: w.id, decisionId: w.decision, access: 'item', ownerEvidence: { triggerIds: [trigger.id], ownerIntentRef: { quote } },
      delivery: { identityKey: trigger.source_identity, target: 'feishu:ou_test_owner' } });
    const grant = mandate.capabilities.find(g => g.name === name);
    expect(grant.effect).toBe('read');
    if (sourceId) expect(grant.targets).toMatchObject([{ sourceId }]);
    else expect(grant.targets).toBeUndefined();
    expect(mandate.capabilities.some(g => g.effect === 'write')).toBe(false);
  }
  await until(() => waiting || undefined, '日程 Worker 读取后等待', opened.host);
  const taskResult = await sent(opened, `workitem:${b.id}:result:%`);
  expect(textOf(taskResult)).toContain(`「${title}」已完成：\n`);
  expect(textOf(taskResult)).toContain('提交评估');
  expect(textOf(taskResult)).toContain('飞书');
  // Simulate two accepts within the same millisecond. Sorting by work id puts calendar first, unlike the receipt.
  expect(ledger.prepare('update pa24_work_item set created_at=(select min(created_at) from pa24_work_item)').run().changes).toBe(2);
  const ask = () => opened.say('follow', supplement, { messageId: 'msg-follow', parentMessageId: receipt.message_id });
  await ask(); await ask();
  const question = await sent(opened, 'clarify:follow');
  expect(textOf(question).split('\n').slice(1)).toEqual([`1. ${title}——「${tasks}」（编号 ${b.id}）`, `2. ${title}——「${schedule}」（编号 ${a.id}）`]);
  await opened.say('same', title, { parentMessageId: question.message_id });
  const again = await sent(opened, 'clarify:same');
  expect(textOf(again).split('\n').slice(1)).toEqual(textOf(question).split('\n').slice(1));
  expect(count('worker_run_input')).toBe(2);
  // Withdraw only the sibling after the question. The original calendar
  // number must still work, without disclosing or reviving the withdrawn item.
  await opened.say('withdraw-one', withdraw);
  await until(() => rows("select id from pa24_work_item where id=? and mandate_state='revoked'", b.id)[0], '仅撤回待办', opened.host);
  await sent(opened, 'reply:withdraw-one:%');
  const choose = () => opened.say('choose', '第2项', { messageId: 'msg-choose', parentMessageId: again.message_id });
  await choose();
  await until(() => rows("select id from pa24_trigger_disposition where kind='reached' and work_item_id=?", a.id)[0], '日程收到补充', opened.host);
  gate.resolve();
  const result = await sent(opened, `workitem:${a.id}:result:%`);
  expect(textOf(result)).toBe(`「${title}」已完成：\n产品评审、个人复诊`);
  expect([receipt, result, taskResult].every(r => r.channel === 'feishu' && r.target === 'ou_test_owner' && !!r.message_id)).toBe(true);
  const handed = opened.llm.log.filter(r => r.tools.includes('pa24_work') && r.inputs.flatMap(textBlocks).some(t => t.includes(`[本人补充] ${supplement}`)));
  expect(handed.length).toBeGreaterThan(0);
  expect(handed.every(r => textBlocks(r.inputs[0]).join('').includes(`本项原文依据：「${schedule}」`))).toBe(true);
  const calls = await opened.larkCalls();
  const calendars = calls.filter(c => c.args.includes('instance_view'));
  const calendarIds = calendars.map(opened.calendarOf);
  expect(calendarIds.slice(0, 2).sort()).toEqual(['cal_personal', 'cal_team']);
  expect(calendarIds.slice(2).sort()).toEqual(['cal_personal', 'cal_team']);
  expect(calls.filter(c => c.args.includes('--tasklist-guid') && c.args[2] === 'tasks').map(c => c.args[c.args.indexOf('--tasklist-guid') + 1])).toEqual(['tl_test']);

  await opened.host.stop({ keepRoot: true });
  await opened.relaunch({ PA24_ROUTER_WORKSPACES: workspaceId });
  await choose(); await ask(); await send();
  await Promise.all([send('two-again'), send('two-retry')]);
  await opened.say('follow-again', supplement, { messageId: 'msg-follow', parentMessageId: receipt.message_id });
  expect(count('inbox', "where event_id in ('two-again','two-retry','follow-again')")).toBe(0);
  expect(rows("select origin_event_id from pa24_trigger_event where origin_message_id in ('msg-two','msg-follow') order by origin_event_id"))
    .toEqual([{ origin_event_id: 'follow' }, { origin_event_id: 'two' }]);
  expect(countRuns(opened)).toEqual([2, 2, 2, 0]);
  expect(count('worker_run_input', "where status='adopted'")).toBe(3);
  expect(count('routing_eval')).toBe(2);
  expect(rows("select work_item_id from pa24_routing_decision where kind='revoke'")).toEqual([{ work_item_id: b.id }]);
  expect(count('routing_receipt')).toBe(1);
  expect(count('outbox', "where dedup_key like 'reply:two:%'")).toBe(1);
  expect(count('outbox', "where dedup_key like 'clarify:%'")).toBe(2);
  expect(rows("select work_item_id from pa24_routing_decision where kind='attach'")).toEqual([{ work_item_id: a.id }]);
  console.log('双项交办与回执', JSON.stringify({ model: [...new Set(opened.llm.log.map(record => record.model))], trigger: trigger.id, receipt: receipt.message_id,
    calendarIds, items: members.map(w => ({ role: w.role, personaHash: JSON.parse(w.snapshot).execution.personaHash, work: w.id, decision: w.decision, mandate: JSON.parse(w.snapshot).id })),
    runs: rows('select id, work_item_id from pa24_worker_run'), results: [taskResult.message_id, result.message_id] }));
});

it('接单后中断，重启仍按原编号接续，伪造来源、换绑和撤权均不能再引用', async () => {
  const { fixture, record } = await launchObserver(cleanup);
  const withdraw = '撤回查询日程的授权';
  let workId;
  const { opened, workspaceId } = await selected({ text: schedule, env: { PA24_TEST_LAUNCH_LOG: record }, extraPlugins: [fixture],
    events: [event('late', 'cal_team', '项目讨论', '16:00', '17:00')],
    script: { mode: 'dispatch', leadRequestText: schedule, leadReply: '已收到。',
      leadTool: { name: 'pa24_route', input: { items: [calendar], decisions: [decision] } },
      leadTools: [{ includes: withdraw, tool: { name: 'pa24_route', input: { revokes: [{ quote: withdraw, workId: 'from-receipt' }] } } }],
      workerScripts: [
        { includes: `[本人补充] ${supplement}`, steps: [query(15)], reply: '查询结果' },
        { includes: schedule, steps: [query(13)], reply: '查询结果' },
      ] },
    beforeReply: (body, step) => {
      if (step.text === '查询结果') summarize(body, step);
      // At A1 the Lead may not have received its original routing result before the crash.
      if (step.tool?.input?.revokes) step.tool.input.revokes[0].workId = workId;
    },
  }, 'A1');
  const { rows, count, ledger } = opened;
  void opened.inject('start', { messageId: 'original' }).catch(() => {});
  const request = await until(() => opened.llm.log[0], '收到主人消息', opened.host);
  expect(request.tools).toContain('pa24_route');
  await until(() => opened.host.child.signalCode || undefined, '接单后启动前断点', opened.host);
  const [work] = rows('select id, mandate_id, decision_id from pa24_work_item');
  workId = work.id;
  expect(countRuns(opened)).toEqual([1, 1, 0, 0]);
  await opened.relaunch({ PA24_ROUTER_WORKSPACES: workspaceId, PA24_TEST_BREAKPOINT: '' });
  await opened.inject('start', { messageId: 'original' });
  const first = await sent(opened, `workitem:${work.id}:result:%`);
  expect(textOf(first)).toContain('项目讨论');
  expect(rows('select id, mandate_id, decision_id from pa24_work_item')).toEqual([work]);
  const quote = (key, input = {}) => opened.say(key, supplement, { messageId: `msg-${key}`, parentMessageId: first.message_id, ...input });
  const refused = key => until(() => rows("select event_id from pa24_inbox where event_id=? and status='rejected'", key)[0], key, opened.host);
  for (const [key, identity] of [['wrong-app', { appId: 'foreign' }], ['wrong-person', { senderOpenId: 'other' }],
    ['wrong-tenant', { tenantKey: 'foreign' }], ['no-app', { appId: '' }], ['no-tenant', { tenantKey: '' }]]) {
    await quote(key, identity);
    await refused(key);
  }
  expect(count('trigger_event')).toBe(1);
  // The replacement binding itself is valid. The older assignment belongs to a different tenant.
  const rebind = tenant => expect(ledger.prepare("update pa24_binding set tenant_key=? where app_id='cli_test_app' and owner_open_id='ou_test_owner'").run(tenant).changes).toBe(1);
  rebind('replacement');
  await quote('rebound', { tenantKey: 'replacement' });
  await refused('rebound');
  expect(countRuns(opened)).toEqual([1, 1, 1, 0]);
  expect(count('routing_decision', "where kind='attach'")).toBe(0);
  rebind('test-tenant');
  await quote('valid'); await quote('valid');
  await until(() => rows("select message_id from pa24_outbox where dedup_key like ? and status='sent' and message_id<>?", `workitem:${work.id}:result:%`, first.message_id)[0], '原交办接续', opened.host);
  expect(rows("select reason_code, work_item_id, mandate_id from pa24_routing_decision where kind='attach'"))
    .toEqual([{ reason_code: 'quoted_result', work_item_id: work.id, mandate_id: work.mandate_id }]);

  await opened.say('withdraw', withdraw);
  await until(() => rows("select id from pa24_work_item where id=? and mandate_state='revoked'", work.id)[0], '已撤回', opened.host);
  await quote('after-revoke');
  await refused('after-revoke');
  expect(countRuns(opened)).toEqual([1, 1, 2, 0]);
  expect(count('routing_decision', "where kind='attach'")).toBe(1);
});

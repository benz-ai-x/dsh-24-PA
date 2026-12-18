// #395. Real Loader, Worker sessions and SQLite. Only Feishu and the model are scripted.
import { afterEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { deliveryFingerprint } from '../../lib/repo/plan-result.js';
import { DAY, SOURCES, launchObserver, routingBoot, textOf, toolAnswers } from '../helpers/routing-e2e.mjs';
import { invalidFeishuIdentities, sdkReceiver } from '../helpers/feishu-sdk.mjs';
import { meetingPreparation } from '../helpers/read-intent.mjs';
import { until } from '../helpers/until.mjs';

const cleanup = [];
const boot = routingBoot(cleanup);
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

const initial = '明天下午三点安排项目讨论，提前半小时提醒';
const later = '改到后天下午四点';
const question = '上次改期的依据和核对结果是什么？';
const nextDay = new Date(Date.parse(DAY) + 86400000).toISOString().slice(0, 10);
const create = { action: 'calendar_create', summary: '项目讨论', start: `${DAY}T15:00:00+08:00`, reminderMinutes: [30] };
const move = { action: 'calendar_update', start: `${nextDay}T16:00:00+08:00` };
const times = input => ({ start: new Date(input.start).toISOString(), end: new Date(Date.parse(input.start) + 45 * 60000).toISOString() });
const route = (quote, action) => ({ name: 'pa24_route', input: {
  items: [{ quote, role: 'calendar', title: '项目讨论' }],
  decisions: [{ quote, line: quote, writes: [{ domain: 'calendar', action, quote }] }],
} });

function fromReceipt(body, step) {
  if (step.text === '核对改期依据') {
    // The continued Worker sees its own earlier tool output. No fixture access to SQLite or Feishu here.
    const outputs = body.messages.filter(m => m.role === 'user').flatMap(m => m.content).filter(b => b.type === 'tool_result');
    const [proof] = outputs.flatMap(b => toolAnswers(typeof b.content === 'string' ? b.content : JSON.stringify(b.content)))
      .filter(value => value?.kind === 'update' && value.platformAccepted && value.verification?.state === 'verified');
    step.text = proof?.observation?.version ? `改期回执 ${proof.operationId}，日程 ${proof.eventId}，原件回读 ${proof.observation.start}。设备触达未测。`
      : '没有找到改期的回读。';
    return;
  }
  if (step.text !== '按平台回读回答') return;
  const result = body.messages.findLast(m => m.role === 'user')?.content.findLast(b => b.type === 'tool_result');
  const [value] = toolAnswers(typeof result?.content === 'string' ? result.content : JSON.stringify(result?.content));
  step.text = value?.platformAccepted && value.verification?.state === 'verified' && value.observation?.reminderMinutes
    ? `${value.verification.summary}（${value.eventId}）已核对，开始于 ${value.observation.start}，提前 ${value.observation.reminderMinutes.join('、')} 分钟提醒。设备触达未测。`
    : '未能核对原日程。';
}

async function scenario({ crash = false, retire = false } = {}) {
  const { fixture, record } = await launchObserver(cleanup);
  const opened = await boot({ entry: false, text: initial, config: { timeZone: 'Asia/Shanghai', sources: { ...SOURCES, meetingDurationMinutes: 45 } },
    env: { PA24_TEST_LAUNCH_LOG: record }, extraPlugins: [fixture], beforeReply: fromReceipt,
    script: { mode: 'dispatch', leadRequestText: initial, leadReply: '已收到。',
      leadTool: route(initial, create.action), leadTools: [{ includes: '[交回重评', tool: route(later, move.action) }],
      workerScripts: [
        { includes: `[本人补充] ${question}`, steps: [], reply: '核对改期依据' },
        { includes: `本项原文依据：「${later}」`, steps: [move], reply: '按平台回读回答' },
        { includes: `[本人补充] ${later}`, steps: [{ tool: 'pa24_run', input: { action: 'handback', reason: '原授权仅允许创建，请核对原日程和改期授权。' } }], reply: '改期已交回。' },
        { includes: `本项原文依据：「${initial}」`, steps: [create], reply: '按平台回读回答' },
      ] } });
  const { workspaceId } = await opened.host.api('action', { type: 'ontology.catalog', workspaceBinding: opened.binding });
  const restart = async ({ point = '', refuseText = '', disable = false } = {}) => {
    await opened.host.stop({ keepRoot: true });
    await opened.relaunch({ PA24_ROUTER_WORKSPACES: disable ? '' : workspaceId, PA24_ROUTER_ENTRY: '1',
      PA24_TEST_BREAKPOINT: point, PA24_TEST_FEISHU_REFUSE_TEXT: refuseText });
  };
  await restart({ point: crash ? 'A1' : '' });
  const { rows } = opened;
  const notice = (pattern, status = 'sent') => until(() => rows(
    'select * from pa24_outbox where dedup_key like ? and status=?', pattern, status)[0], pattern, opened.host);
  const observed = async () => (await readFile(record, 'utf8')).trim().split('\n').map(JSON.parse);
  const channel = async key => (await observed()).filter(r => r.key === key);
  // Feed the SDK callback into the installed plugin without opening a live WebSocket.
  const receive = await sdkReceiver(event => opened.host.api('action', { type: 'test.inject', event }));
  const say = (eventId, messageId, text, parentId, identity = {}) => receive({
    event_type: 'im.message.receive_v1', event_id: eventId, app_id: 'cli_test_app', tenant_key: 'test-tenant', ...identity,
  }, {
    sender: { sender_id: { open_id: 'ou_test_owner' } },
    message: { message_id: messageId, parent_id: parentId, chat_type: 'p2p', message_type: 'text', content: JSON.stringify({ text }) },
  });
  const submit = () => say('create', 'owner-create', initial);
  let receipt, queued;
  if (crash) {
    void submit().catch(() => {});
    await until(() => opened.host.child.signalCode || undefined, '接单后、创建前断点', opened.host);
    [queued] = rows('select id, status, mandate_id from pa24_work_item');
    expect((await observed()).filter(r => r.type === 'lost')).toMatchObject([{ point: 'A1', work: queued.id }]);
    expect(queued).toMatchObject({ status: 'queued', mandate_id: expect.any(String) });
    expect(opened.count('worker_run')).toBe(0);
    expect(await calendarCalls(opened)).toEqual([]);
    await restart({ disable: retire });
    await submit();
  } else {
    await submit();
    receipt = await notice('reply:create:%');
  }
  const [first] = rows('select * from pa24_work_item');
  if (queued) expect(first).toMatchObject({ id: queued.id, mandate_id: queued.mandate_id });
  if (receipt) expect(textOf(receipt)).toContain(first.id);
  const original = await notice(`workitem:${first.id}:result:%`);
  const [event] = await opened.platformEvents();
  expect(event).toMatchObject({ ...times(create), calendar_id: 'cal_personal', summary: create.summary, timezone: 'Asia/Shanghai', reminders: [{ minutes: 30 }] });
  expect(textOf(original)).toContain(`项目讨论（${event.event_id}）已核对，开始于 ${times(create).start}，提前 30 分钟提醒。设备触达未测。`);
  const quote = () => say('move', 'owner-move', later, (receipt ?? original).message_id);
  return { opened, restart, notice, channel, submit, quote, event, first, receipt, original, say };
}

it('创建后重启，引用原接单回执改期，只改同一个日程并保留时长和提醒，补投和重投均不重复写', async () => {
  const { opened, restart, notice, channel, submit, quote, event, first, receipt, original } = await scenario();
  const movedText = `项目讨论（${event.event_id}）已核对，开始于 ${times(move).start}`;
  await restart({ refuseText: movedText });
  const { rows, count } = opened;
  await quote();
  const accepted = await notice('reply:move:%');
  const [second] = rows('select * from pa24_work_item where id<>?', first.id);
  expect(second, textOf(accepted)).toBeDefined();
  expect(textOf(accepted)).toContain(second.id);
  expect(rows("select status, reason from pa24_routing_eval")).toEqual(Array(2).fill({ status: 'closed', reason: 'answered' }));
  const failed = await notice(`workitem:${second.id}:result:%`, 'failed');
  expect(failed).toMatchObject({ attempts: 3, message_id: null, acceptance: null, last_error: expect.stringContaining('飞书替身明确拒绝发送此通知') });
  const refused = await channel(failed.dedup_key);
  expect(refused.map(row => row.type)).toEqual(Array(3).fill(['channel-call', 'channel-rejected']).flat());
  const rejections = refused.filter(row => row.type === 'channel-rejected');
  const uuid = rejections[0].uuid;
  expect(uuid).toEqual(expect.any(String));
  expect(rejections).toMatchObject(Array(3).fill({ target: 'ou_test_owner', uuid }));
  const operations = () => rows('select id, action, status, attempt, receipt from pa24_action_operation order by action');
  const completed = operations(), callsBeforeRetry = await calendarCalls(opened);
  expect(completed).toMatchObject([{ action: 'calendar.create', status: 'succeeded' }, { action: 'calendar.update', status: 'succeeded' }]);
  const interpret = () => opened.llm.requests.filter(row => row.readIntent);
  const understood = interpret();
  expect(understood).toMatchObject([initial, later].map(message => ({ tools: [], lastUserText: JSON.stringify({ message }) })));
  // The channel recovers. Restart alone cannot resubmit a failed notification.
  await restart();
  expect(rows('select * from pa24_outbox where id=?', failed.id)).toEqual([failed]);
  const { workspaceBinding } = await opened.host.api('snapshot');
  const [worker] = rows('select id from pa24_worker_run where work_item_id=?', second.id);
  const retry = { type: 'plan.delivery', workspaceBinding, requestId: randomUUID(), confirm: true, op: 'retry',
    runId: worker.id, outboxId: failed.id, fingerprint: deliveryFingerprint(failed) };
  await opened.host.api('action', retry);
  const updated = await notice(failed.dedup_key);
  expect(updated).toMatchObject({ id: failed.id, attempts: 1, content: failed.content, message_id: `fake-${uuid}` });
  expect(textOf(updated)).toContain(`项目讨论（${event.event_id}）已核对，开始于 ${times(move).start}，提前 30 分钟提醒。设备触达未测。`);
  await opened.host.api('action', retry);
  await restart();
  await quote(); await submit();
  expect((await channel(updated.dedup_key)).map(row => row.type)).toEqual([...refused.map(row => row.type), 'channel-call', 'channel-accepted']);
  expect(operations()).toEqual(completed);
  expect(interpret()).toEqual(understood);
  expect(opened.llm.requests.filter(row => row.calendarIntent)).toHaveLength(0);
  expect(await calendarCalls(opened)).toEqual(callsBeforeRetry);
  expect(count('work_item')).toBe(2);
  expect(count('work_mandate')).toBe(2);
  expect(count('trigger_event')).toBe(2);
  expect(count('routing_receipt')).toBe(2);
  expect(count('action_operation')).toBe(2);
  expect(rows('select id from pa24_outbox where dedup_key like ?', `workitem:${second.id}:result:%`)).toEqual([{ id: updated.id }]);
  expect([receipt, original, accepted, updated].every(row => row.channel === 'feishu' && row.target === 'ou_test_owner' && !!row.message_id)).toBe(true);
  expect(rows(`select d.kind, d.reason_code from pa24_routing_decision d join pa24_trigger_event t on t.id=d.trigger_id
    where t.origin_event_id='move' and d.work_item_id=? order by d.rowid`, first.id))
    .toEqual([{ kind: 'attach', reason_code: 'quoted_receipt' }, { kind: 'handback', reason_code: 'executor' }]);

  const actions = rows(`select w.id as work, w.parent_session_id, w.decision_id, w.mandate_id, m.snapshot,
    r.message_id, r.lead_session_id, t.id as trigger_id, t.session_id, o.id, o.action, o.status, o.params, o.receipt
    from pa24_work_item w join pa24_work_mandate m on m.id=w.mandate_id
    join pa24_routing_receipt_member member on member.work_item_id=w.id
    join pa24_routing_receipt r on r.id=member.receipt_id join pa24_trigger_event t on t.id=r.trigger_id
    join pa24_action_operation o on o.work_item_id=w.id order by o.action`)
    .map(row => ({ ...row, snapshot: JSON.parse(row.snapshot), params: JSON.parse(row.params), receipt: JSON.parse(row.receipt) }));
  expect(actions.map(row => [row.work, row.action, row.message_id])).toEqual([
    [first.id, 'calendar.create', receipt.message_id], [second.id, 'calendar.update', accepted.message_id],
  ]);
  const [created, moved] = actions;
  expect(created.id).not.toBe(moved.id);
  expect(created.mandate_id).not.toBe(moved.mandate_id);
  expect(moved.params.previousOperationId).toBe(created.id);
  expect(moved.params.versionCheck.expected).toBe(created.receipt.observation.version);
  expect(moved.snapshot.capabilities.find(g => g.name === move.action).reference).toMatchObject({
    workId: first.id, operationId: created.id, eventId: event.event_id, version: created.receipt.observation.version,
  });
  expect(moved.receipt.observation.version).not.toBe(created.receipt.observation.version);
  for (const [row, command, quote] of [[created, create, initial], [moved, move, later]]) {
    expect([row.session_id, row.parent_session_id, row.lead_session_id]).toEqual(Array(3).fill(first.parent_session_id));
    expect(row.snapshot.ownerEvidence).toMatchObject({ triggerIds: [row.trigger_id], ownerIntentRef: { quote } });
    expect(row.snapshot.capabilities.filter(g => g.effect === 'write'))
      .toMatchObject([{ name: command.action, exactAction: true, basis: { quote }, targets: [{ sourceId: 'cal-personal' }] }]);
    expect(row.params).toMatchObject({ mandateId: row.mandate_id, decisionId: row.decision_id, basis: { quote } });
    expect(row.status).toBe('succeeded');
    expect(row.receipt).toMatchObject({ eventId: event.event_id, platformAccepted: true, timeZone: 'Asia/Shanghai', calendarId: 'cal_personal',
      observation: { ...times(command), reminderMinutes: [30], version: expect.stringMatching(/^[a-f0-9]{64}$/) } });
  }

  // Read the original operation through the relationship after restart. History cannot claim device delivery.
  const current = (await opened.host.api('snapshot')).workspaceBinding;
  const { workspaceId } = await opened.host.api('action', { type: 'ontology.catalog', workspaceBinding: current });
  const read = ref => opened.host.api('action', { type: 'ontology.read', workspaceBinding: current, ref });
  const before = await calendarCalls(opened);
  const change = await read({ workspaceId, kind: 'operation', id: moved.id });
  const links = change.relations.filter(row => row.purpose === 'changes');
  expect(links.map(row => row.target)).toEqual([{ workspaceId, kind: 'operation', id: created.id }]);
  const source = await read(links[0].target);
  expect(source.relations.some(row => row.purpose === 'changes')).toBe(false);
  for (const [view, row, result] of [[source, created, original], [change, moved, updated]]) {
    const { observedAt, eventId, version, start, end, reminderMinutes } = row.receipt.observation;
    expect(eventId).toBe(event.event_id);
    expect(view.evidence).toContainEqual(expect.objectContaining({ fact: 'platformAccepted', value: expect.objectContaining({ eventId: event.event_id }) }));
    expect(view.evidence).toContainEqual(expect.objectContaining({ fact: 'calendarReadback', observedAt, value: expect.objectContaining({ eventId, version, start, end, reminderMinutes, deviceDelivery: 'unknown' }) }));
    const delivery = await read({ workspaceId, kind: 'delivery', id: String(result.id) });
    expect(delivery.evidence).toContainEqual(expect.objectContaining({ fact: 'channelAccepted', value: expect.objectContaining({ messageId: result.message_id }) }));
  }
  const calls = await calendarCalls(opened);
  expect(calls).toEqual(before);
  const writes = calls.filter(row => ['create', 'patch', 'delete'].includes(row.args[2]));
  expect(writes.map(row => row.args[2])).toEqual(['create', 'patch']);
  expect(calls.every(row => opened.calendarOf(row) === 'cal_personal')).toBe(true);
  const arg = (row, key) => row.args[row.args.indexOf(key) + 1];
  const patch = writes[1];
  expect(arg(patch, '--event-id')).toBe(event.event_id);
  expect(Object.keys(JSON.parse(arg(patch, '--data'))).sort()).toEqual(['end_time', 'start_time']);
  const reads = calls.filter(row => row.args[2] === 'get' && arg(row, '--event-id') === event.event_id);
  expect(reads.filter(row => calls.indexOf(row) < calls.indexOf(patch)).length).toBeGreaterThanOrEqual(2);
  expect(reads.some(row => calls.indexOf(row) > calls.indexOf(patch))).toBe(true);
  expect(await opened.platformEvents()).toEqual([{ ...event, ...times(move) }]);
  console.log('飞书替身创建与改期', JSON.stringify({ event: event.event_id, model: [...new Set(opened.llm.log.map(record => record.model))], actions: actions.map(row => ({
    work: row.work, decision: row.decision_id, mandate: row.mandate_id, role: row.snapshot.execution.role, personaHash: row.snapshot.execution.personaHash,
    action: row.action, operation: row.id, accepted: row.receipt.platformAccepted, readback: row.receipt.observation, receipt: row.message_id,
  })), results: [original.message_id, updated.message_id], writes: writes.length, failedAttempts: failed.attempts, retryAttempts: updated.attempts, device: '未测' }));
});

it('引用改期结果追问原回执和回读，重投不新增交办、平台动作或回复', async () => {
  const { opened, quote, notice, first, event, restart, say, receipt } = await scenario();
  const { rows, count } = opened;
  for (const identity of invalidFeishuIdentities) {
    const id = randomUUID();
    await say(id, 'owner-move', later, receipt.message_id, identity);
    expect(rows('select status from pa24_inbox where event_id=?', id)).toEqual([{ status: 'rejected' }]);
  }
  expect(count('trigger_event')).toBe(1);
  await quote();
  await notice('reply:move:%');
  const [second] = rows('select id, mandate_id from pa24_work_item where id<>?', first.id);
  const updated = await notice(`workitem:${second.id}:result:%`);
  const [operation] = rows("select id, receipt from pa24_action_operation where action='calendar.update' and status='succeeded'");
  await restart();
  const before = await calendarCalls(opened);
  const ask = id => say(id, 'owner-evidence', question, updated.message_id);
  await ask('evidence');
  const answer = await until(() => rows(`select * from pa24_outbox where dedup_key like ?
    and status='sent' and message_id<>?`, `workitem:${second.id}:result:%`, updated.message_id)[0], '改期后追问', opened.host);
  expect(answer).toMatchObject({ channel: 'feishu', target: 'ou_test_owner' });
  expect(textOf(answer)).toContain(`改期回执 ${operation.id}，日程 ${event.event_id}，原件回读 ${JSON.parse(operation.receipt).observation.start}`);
  await ask('redelivery');
  expect(rows(`select d.work_item_id, d.mandate_id from pa24_routing_decision d join pa24_trigger_event t on t.id=d.trigger_id
    where t.origin_event_id='evidence' and d.reason_code='quoted_result'`)).toEqual([{ work_item_id: second.id, mandate_id: second.mandate_id }]);
  expect(count('inbox', "where event_id='redelivery'")).toBe(0);
  expect(count('work_item')).toBe(2);
  expect(count('action_operation')).toBe(2);
  expect(await calendarCalls(opened)).toEqual(before);
  expect(await opened.platformEvents()).toEqual([{ ...event, ...times(move) }]);
});

it('创建接单后中断，退出试点仍沿原授权写一次，原消息换号重投不走旧入口，只有新消息走旧入口', async () => {
  const { opened, first, original, notice, restart } = await scenario({ crash: true, retire: true });
  const { rows, count } = opened;
  expect(original).toMatchObject({ channel: 'feishu', target: 'ou_test_owner' });
  expect(rows("select status from pa24_inbox where event_id='create'")).toEqual([{ status: 'rejected' }]);
  await opened.inject('create-retry', { messageId: 'owner-create' });
  expect(count('inbox', "where event_id='create-retry'")).toBe(0);
  await opened.say('new', '今天是星期几？', { messageId: 'owner-new' });
  expect(textOf(await notice('reply:new:%'))).toBe('已收到。');
  expect(count('trigger_event')).toBe(1);
  expect(count('routing_eval', "where status='active'")).toBe(0);
  await restart({ disable: true });
  await opened.inject('create-again', { messageId: 'owner-create' });
  expect(count('inbox', "where event_id='create-again'")).toBe(0);
  expect(rows('select id, mandate_id, status from pa24_work_item')).toEqual([{ id: first.id, mandate_id: first.mandate_id, status: 'completed' }]);
  expect(count('worker_run')).toBe(1);
  expect(count('action_operation')).toBe(1);
  expect(count('outbox', "where dedup_key like 'workitem:%:result:%'")).toBe(1);
  expect((await calendarCalls(opened)).map(row => row.args[2]).filter(method => method !== 'get')).toEqual(['create']);
});

it('引用改期已接单后中断，退出试点仍沿原引用和授权修改同一日程', async () => {
  const { opened, quote, first, event, restart, notice } = await scenario();
  const { rows } = opened;
  await restart({ point: 'A1' });
  void quote().catch(() => {});
  await until(() => opened.host.child.signalCode || undefined, '引用改期已受理，尚未启动', opened.host);
  const [queued] = rows('select id, status, mandate_id from pa24_work_item where id<>?', first.id);
  expect(queued).toMatchObject({ status: 'queued', mandate_id: expect.any(String) });
  expect(await opened.platformEvents()).toEqual([event]);
  await restart({ disable: true });
  const result = await notice(`workitem:${queued.id}:result:%`);
  expect(result).toMatchObject({ channel: 'feishu', target: 'ou_test_owner' });
  expect(textOf(result)).toContain(`项目讨论（${event.event_id}）已核对，开始于 ${times(move).start}`);
  expect(rows('select id, status, mandate_id from pa24_work_item where id<>?', first.id)).toEqual([{ ...queued, status: 'completed' }]);
  expect(await opened.platformEvents()).toEqual([{ ...event, ...times(move) }]);
  expect((await calendarCalls(opened)).map(row => row.args[2]).filter(method => method !== 'get')).toEqual(['create', 'patch']);
});

async function calendarCalls(opened) {
  return (await opened.larkCalls()).filter(row => row.args[0] === 'calendar' && row.args[1] === 'events');
}

it('引用原会议并给出两个明确时刻，改期和准备材料的原生提醒分别写入并读回', async () => {
  const { initial, move, prep } = meetingPreparation;
  const text = `${move}，另外${prep}`;
  const titles = ['产品会议', '准备材料'];
  const batch = [[move, 'calendar_update'], [prep, 'calendar_create']];
  const initialRoute = route(initial, 'calendar_create');
  initialRoute.input.items[0].title = titles[0];
  const followup = { name:'pa24_route', input:{
    items:batch.map(([quote], index) => ({ quote, role:'calendar', title:titles[index] })),
    decisions:batch.map(([quote, action]) => ({ quote, line:quote, writes:[{ domain:'calendar', quote, action }] })),
  } };
  const opened = await boot({ entry:false, text:initial, config:{ timeZone:'Asia/Shanghai', sources:{ ...SOURCES, meetingDurationMinutes:45 } },
    beforeReply:fromReceipt, script:{ mode:'dispatch', leadRequestText:initial, leadReply:'已收到。', leadTool:initialRoute,
      leadTools:[{ includes:'[交回重评', tool:followup }],
      workerScripts:[
        { includes:`[本人补充] ${text}`, steps:[{ tool:'pa24_run', input:{ action:'handback', reason:'按原回执核对改期，另核对材料准备的新授权。' } }], reply:'已交回。' },
        ...[[initial, 'calendar_create'], ...batch].map(([quote, action]) =>
          ({ includes:`本项原文依据：「${quote}」`, steps:[{ action }], reply:'按平台回读回答' })),
      ],
    } });
  const { workspaceId } = await opened.host.api('action', { type:'ontology.catalog', workspaceBinding:opened.binding });
  const restart = async () => {
    await opened.host.stop({ keepRoot:true });
    await opened.relaunch({ PA24_ROUTER_WORKSPACES:workspaceId });
  };
  const { rows, count } = opened;
  const notice = key => until(() => rows("select * from pa24_outbox where dedup_key like ? and status='sent'", key)[0], key, opened.host);
  await restart();
  await opened.inject('prep-original', { messageId:'owner-prep-original' });
  const originalReceipt = await notice('reply:prep-original:%');
  const [original] = rows('select id from pa24_work_item');
  await notice(`workitem:${original.id}:result:%`);
  const [originalEvent] = await opened.platformEvents();
  expect(originalEvent).toMatchObject({ summary:titles[0], reminders:[{ minutes:30 }] });
  const submit = eventId => opened.say(eventId, text, { messageId:'owner-prep-confirmed', parentMessageId:originalReceipt.message_id });
  await submit('prep-confirmed');
  const accepted = await notice('reply:prep-confirmed:%');
  const work = rows('select id, title from pa24_work_item where id<>? order by title', original.id);
  expect(work.map(row => row.title)).toEqual(titles);
  for (const row of work) expect(textOf(accepted)).toContain(row.id);
  const [meetingResult, prepResult] = await Promise.all(work.map(row => notice(`workitem:${row.id}:result:%`)));
  const events = (await opened.platformEvents()).sort((a, b) => a.summary < b.summary ? -1 : 1);
  expect(events).toMatchObject([
    { event_id:originalEvent.event_id, calendar_id:'cal_personal', summary:titles[0], start:'2099-07-03T02:00:00.000Z', reminders:[{ minutes:30 }] },
    { calendar_id:'cal_personal', summary:titles[1], start:'2099-07-02T07:00:00.000Z', reminders:[{ minutes:10 }] },
  ]);
  expect(events[1].event_id).not.toBe(originalEvent.event_id);
  expect(textOf(meetingResult)).toContain(`${titles[0]}（${events[0].event_id}）已核对，开始于 ${events[0].start}`);
  expect(textOf(prepResult)).toContain(`${titles[1]}（${events[1].event_id}）已核对，开始于 ${events[1].start}，提前 10 分钟提醒。设备触达未测。`);
  const modelCalls = () => opened.llm.requests.filter(row => row.readIntent && JSON.parse(row.lastUserText).message === text);
  expect(modelCalls()).toMatchObject([{ tools:[], lastUserText:JSON.stringify({ message:text }) }]);
  expect(opened.llm.requests.filter(row => row.todoAssignments)).toHaveLength(0);
  const calls = await calendarCalls(opened);
  const [originalCreate, ...followupWrites] = calls.filter(row => ['create', 'patch'].includes(row.args[2]));
  expect(originalCreate.args[2]).toBe('create');
  expect(followupWrites.map(row => row.args[2]).sort()).toEqual(['create', 'patch']);
  const operations = rows("select id, action, work_item_id, params, receipt from pa24_action_operation where status='succeeded'");
  expect(operations).toHaveLength(3);
  const [originalOperation, moved, prepared] = [original, ...work].map(row => operations.find(op => op.work_item_id === row.id));
  expect(JSON.parse(moved.params).previousOperationId).toBe(originalOperation.id);
  for (const [operation, event] of [[moved, events[0]], [prepared, events[1]]]) {
    expect(JSON.parse(operation.receipt)).toMatchObject({ platformAccepted:true,
      observation:{ eventId:event.event_id, start:event.start, version:expect.stringMatching(/^[a-f0-9]{64}$/),
        reminderMinutes:event.reminders.map(row => row.minutes) } });
  }
  const triggers = count('trigger_event');
  await restart();
  await submit('prep-redelivered');
  expect(count('inbox', "where event_id='prep-redelivered'")).toBe(0);
  expect(count('trigger_event')).toBe(triggers);
  expect(modelCalls()).toHaveLength(1);
  expect(opened.llm.requests.filter(row => row.todoAssignments)).toHaveLength(0);
  expect(await calendarCalls(opened)).toEqual(calls);
  expect(count('work_item')).toBe(3);
  expect(count('action_operation')).toBe(3);
  console.log('飞书原会议改期和材料准备提醒', JSON.stringify({
    originalReceipt:originalReceipt.message_id, accepted:accepted.message_id,
    operations:[originalOperation.id, moved.id, prepared.id], nativeEvents:events.map(({ event_id, start, reminders }) => ({ event_id, start, reminders })),
    interpretationCalls:modelCalls().length, followupWrites:followupWrites.length, deviceDelivery:'未测',
  }));
});

it('创建接单后、占用名额前进程退出，重启后引用创建结果改期，不重复执行', async () => {
  const { opened, first, quote, notice, event } = await scenario({ crash: true });
  await quote();
  const receipt = await notice('reply:move:%');
  const [second] = opened.rows('select id from pa24_work_item where id<>?', first.id);
  expect(second, textOf(receipt)).toBeDefined();
  expect(textOf(receipt)).toContain(second.id);
  const result = await notice(`workitem:${second.id}:result:%`);
  expect(textOf(result)).toContain(`项目讨论（${event.event_id}）已核对，开始于 ${times(move).start}`);
  expect(opened.rows("select reason_code, work_item_id from pa24_routing_decision where kind='attach'")).toEqual([
    { reason_code: 'quoted_result', work_item_id: first.id },
  ]);
  expect(opened.count('work_item')).toBe(2);
  expect(opened.count('work_mandate')).toBe(2);
  expect(opened.count('action_operation')).toBe(2);
  expect((await calendarCalls(opened)).map(r => r.args[2]).filter(method => method !== 'get')).toEqual(['create', 'patch']);
  expect(await opened.platformEvents()).toEqual([{ ...event, ...times(move) }]);
});

it.each(['他人已调整提醒', '原事件丢失'])('%s时，旧回执不能覆盖或另建日程', async fault => {
  const { opened, quote, event, first, notice } = await scenario();
  const missing = fault === '原事件丢失';
  const changed = { ...event, reminders: [{ minutes: 5 }] };
  await writeFile(opened.larkState + '.events.jsonl', missing ? '' : JSON.stringify(changed) + '\n');
  const { rows } = opened;
  const previous = (await calendarCalls(opened)).length;
  await quote();
  const accepted = await notice('reply:move:%');
  const [second] = rows('select id from pa24_work_item where id<>?', first.id);
  expect(second, textOf(accepted)).toBeDefined();
  expect(textOf(accepted)).toContain(second.id);
  const held = await until(() => rows("select status, progress from pa24_work_item where id=? and status<>'queued' and status<>'running'", second.id)[0], '原对象不可用时停止写入', opened.host);
  expect(held.status).toBe('waiting_input');
  expect(held.progress).toContain(missing ? '日程不存在' : '原日程版本已变化');
  const checks = (await calendarCalls(opened)).slice(previous);
  expect(checks.some(row => row.args[2] === 'get' && row.args.includes(event.event_id))).toBe(true);
  expect(checks.every(row => opened.calendarOf(row) === event.calendar_id && row.args[2] === 'get')).toBe(true);
  expect(rows('select action, status from pa24_action_operation')).toEqual([{ action: 'calendar.create', status: 'succeeded' }]);
  expect(await opened.platformEvents()).toEqual(missing ? [] : [changed]);
});

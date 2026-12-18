import { creation, scriptedCalendarModel } from '../helpers/calendar-intent.mjs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { calendarReference } from '../../lib/calendar-reference.js';
import { EVENT_E, leadTurn, ownerMessage, routingFixture, until } from '../helpers/routing-runtime.mjs';
import { reply, handled } from '../helpers/routing-followup.mjs';

const cleanup = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f.cleanup(); });

const create = '明天下午三点安排项目讨论，提前半小时提醒';
const move = '改到后天下午四点';
const calendar = { domain: 'calendar', platform: 'feishu', purpose: 'personal', ownerId: 'owner', resourceKind: 'calendar', filter: 'all', access: 'readwrite', enabled: true };
const sources = { version: 1, entries: [
  { ...calendar, id: 'personal', name: '个人日历', resourceId: 'cal_private' },
  { ...calendar, id: 'team', name: '团队日历', resourceId: 'cal_team' },
], defaults: { calendar: 'personal', todo: null }, mappings: [], meetingDurationMinutes: 45 };

async function route(f, turn, eventId, quote, action) {
  const { call } = await leadTurn(f, turn, eventId);
  return call('pa24_route', { items: [{ quote, title: '项目讨论', role: 'calendar' }],
    decisions: [{ quote, line: '办理项目讨论', writes: [{ domain: 'calendar', action, quote }] }] });
}

async function accept(f, turn, eventId, quote, action) {
  const result = await route(f, turn, eventId, quote, action);
  expect(result.isError, JSON.stringify(result)).not.toBe(true);
  const item = result.value.results[0];
  expect(item.outcome).toBe('accepted');
  f.endTurn(turn, [eventId], '已接单。');
  await until(async () => (await f.outbox()).some(row => row.key === `reply:${eventId}:${turn}`), '等待原回执');
  await f.rt.sendOutbox();
  const receipt = await f.platformMessage(`reply:${eventId}:${turn}`);
  const worker = f.agents.get(item.workId);
  const write = await f.rt.workerActions.run({ action }, worker);
  expect(write.verification?.state, JSON.stringify(write)).toBe('verified');
  return { workId: item.workId, receipt, worker, write };
}

async function handback(f, worker, text) {
  const result = await f.rt.runControl({ action: 'handback', text, reason: '原交办没有这项授权。' }, worker);
  expect(result.status, JSON.stringify(result)).toBe('handed_back');
}

async function received({ finished = false, wecom = false, followup = move, extraSources = sources,
  originalRequest = create, originalTitle = '项目讨论' } = {}) {
  const config = wecom ? { sources: { ...sources, entries: [{ ...sources.entries[0], platform: 'wecom', ownerId: 'wou_test_owner',
    resourceKind: 'authorized_scope', resourceId: 'authorized' }] } } : { sources: extraSources };
  const f = await routingFixture({ tenantKey: 'fixture-tenant', stubLark: true, cliTimeoutMs: 20000, config });
  cleanup.push(f);
  if (wecom) {
    const cli = new URL('../helpers/stub-wecom-cli.mjs', import.meta.url).href;
    f.options.wecomCliBin = join(f.root, 'wecom-cli');
    await writeFile(f.options.wecomCliBin, '#!/usr/bin/env node\nprocess.env.PA24_WECOM_STUB_STATE='
      + JSON.stringify(join(f.root, 'wecom-stub.json')) + ';\nawait import(' + JSON.stringify(cli) + ');\n', { mode: 0o755 });
  }
  const { workspaceId } = await f.catalog();
  f.options.env.PA24_ROUTER_WORKSPACES = workspaceId;
  await f.restart();
  scriptedCalendarModel(f, creation(originalTitle));
  await ownerMessage(f, EVENT_E, originalRequest);
  const original = await accept(f, 1, EVENT_E, originalRequest, 'calendar_create');
  const parent = finished ? await f.finishWork(original.workId) : original.receipt;
  await reply(f, 'om_move', followup, parent);
  await handled(f, 'om_move');
  const repos = f.rt.repos;
  const trigger = await repos.triggerEvents.byOrigin('feishu', 'om_move');
  const context = { repos: f.repos, config: f.rt.config, workspaceId, appId: f.appId, entryId: f.access(), routing: f.routing };
  return { f, context, repos, original, trigger };
}

it('接单回执或结果经交回后，始终从原授权、操作和首次回读核对，改默认日历不会重选', async () => {
  const { f, context, original, trigger } = await received();
  await expect(calendarReference(context, trigger)).rejects.toThrow();
  await handback(f, original.worker);
  const calls = await f.larkCalls();
  const { write } = original;
  const ref = await calendarReference(context, trigger);
  expect(ref).toEqual({ workId: original.workId, operationId: write.operationId, eventId: write.eventId,
    sourceId: 'personal', sourceTarget: write.sourceTarget, summary: '项目讨论', timeZone: 'Asia/Shanghai', reminderMinutes: [30],
    version: write.observation.version, start: write.start, end: write.end });
  const changed = { ...context.config, sources: { ...sources, defaults: { calendar: 'team', todo: null } } };
  await expect(calendarReference({ ...context, config: changed }, trigger)).resolves.toEqual(ref);
  expect(await f.larkCalls()).toEqual(calls);
});

it('运行结束时未读的补充由系统自动交回，原交办已完成仍能引用', async () => {
  const { f, context, original, trigger } = await received();
  await f.finishWork(original.workId);
  await until(() => f.prompts.some(row => row.requestId === 'feishu:om_move'), '等待自动退回');
  expect(await context.routing.handback.ofTrigger(trigger.id)).toMatchObject([{ reason_code: 'ended_unread' }]);
  await expect(calendarReference(context, trigger)).resolves.toMatchObject({ workId: original.workId, eventId: original.write.eventId });
});

it.each([
  [move, 'calendar_update', 'patch'],
  ['提醒改为提前十分钟', 'calendar_reminders', 'patch'],
  ['确认取消这场会议', 'calendar_cancel', 'delete'],
])('升级前已接纳的原日程 %s 没有标题字段，仍通过重验办理一次', async (followup, action, verb) => {
  const { f, original, repos } = await received({ followup });
  await handback(f, original.worker, followup);
  await f.finishWork(original.workId);
  const routed = await route(f, 2, 'om_move', followup, action);
  const [{ workId, outcome }] = routed.value.results;
  expect(outcome).toBe('accepted');
  await until(() => f.agents.has(workId), '原授权 Worker 已启动');
  const { snapshot } = await repos.workMandates.forWork(workId);
  const current = snapshot.capabilities.find(grant => grant.name === action);
  expect(current.reference.summary).toBe('项目讨论');
  const replace = () => f.rows('update pa24.work_mandate set snapshot=$2 where id=$1', [snapshot.id, JSON.stringify(snapshot)]);
  const write = () => f.rt.workerActions.run({ action }, f.agents.get(workId));
  const changes = async () => (await f.larkCalls()).filter(({ args }) => args[1] === 'events' && args[2] === verb);

  delete current.reference.summary;
  await replace();
  await expect(write()).resolves.toMatchObject({ status:'rejected' });
  expect(await changes()).toHaveLength(0);
  delete current.instruction.evidence;
  const version = current.reference.version;
  current.reference.version = 'bad-version';
  await replace();
  await expect(write()).resolves.toMatchObject({ status:'rejected' });
  expect(await changes()).toHaveLength(0);
  current.reference.version = version;
  await replace();

  const applied = await write();
  expect(applied).toMatchObject({ eventId:original.write.eventId, verification:{ state:'verified' } });
  expect((await write()).operationId).toBe(applied.operationId);
  expect(await changes()).toHaveLength(1);
});

it('逐次引用改期、改提醒、请求取消，确认后仅删除原对象一次', async () => {
  const { f, context, repos, original } = await received({ finished: true });
  await handback(f, original.worker);
  const moved = await accept(f, 2, 'om_move', move, 'calendar_update');
  const adjust = '提醒改为提前十分钟';
  await reply(f, 'om_adjust', adjust, moved.receipt);
  await handled(f, 'om_adjust');
  await handback(f, moved.worker);
  await f.finishWork(moved.workId);
  const reminder = await accept(f, 3, 'om_adjust', adjust, 'calendar_reminders');
  const unconfirmed = '取消这场会议';
  await reply(f, 'om_again', unconfirmed, reminder.receipt);
  await handled(f, 'om_again');
  await handback(f, reminder.worker);
  const trigger = await repos.triggerEvents.byOrigin('feishu', 'om_again');
  await expect(calendarReference(context, trigger)).resolves.toMatchObject({ workId: reminder.workId,
    eventId: original.write.eventId, start: moved.write.start, end: moved.write.end, reminderMinutes: [10] });
  expect(await f.platformEvents()).toMatchObject([{ event_id: original.write.eventId, calendar_id: 'cal_private',
    start: moved.write.start, end: moved.write.end, reminders: [{ minutes: 10 }] }]);
  const operation = await repos.operations.get(reminder.write.operationId);
  expect(operation.params.previousOperationId).toBe(moved.write.operationId);
  const writeParams = params => f.rows('update pa24.action_operation set params = $2 where id = $1', [operation.id, JSON.stringify(params)]);
  await writeParams({ ...operation.params, previousOperationId: original.write.operationId });
  await expect(calendarReference(context, trigger)).rejects.toThrow();
  await writeParams(operation.params);

  const refused = await route(f, 4, 'om_again', unconfirmed, 'calendar_cancel');
  expect(refused.value.results).toMatchObject([{ outcome: 'refused', reason: expect.stringContaining('确认取消') }]);
  expect(await repos.routingReceipts.acceptedWork(trigger.id)).toEqual([]);
  const deletes = async () => (await f.larkCalls()).filter(({ args }) => args[1] === 'events' && args[2] === 'delete');
  expect(await deletes()).toHaveLength(0);
  f.endTurn(4, ['om_again'], '请明确确认。');
  await until(async () => (await f.outbox()).some(row => row.key === 'reply:om_again:4'), '等待确认问题');
  const confirmed = '确认取消这场会议';
  await reply(f, 'om_confirm', confirmed, reminder.receipt);
  await handled(f, 'om_confirm');
  await handback(f, reminder.worker, confirmed);
  await f.finishWork(reminder.workId);
  const cancellation = await accept(f, 5, 'om_confirm', confirmed, 'calendar_cancel');
  expect(cancellation.write).toMatchObject({ kind: 'cancel', eventId: original.write.eventId, platformAccepted: true, verification: { active: false } });
  const again = await f.rt.workerActions.run({ action: 'calendar_cancel' }, cancellation.worker);
  expect(again).toMatchObject({ reused: true, operationId: cancellation.write.operationId, eventId: original.write.eventId });
  expect(await deletes()).toHaveLength(1);
  expect(await f.platformEvents()).toMatchObject([{ event_id: original.write.eventId, status: 'canceled' }]);
});

it('一次理解混合改期和待办，沿原日历事件与明确待办清单分别写入、读回和重放', async () => {
  const todo = '记个待办：核对发票，明天截止', text = move + '，再' + todo;
  const originalSources = { ...sources, entries:[...sources.entries,
    { ...calendar, domain:'todo', id:'inbox', name:'个人清单', resourceKind:'tasklist', resourceId:'list_personal' }],
    defaults:{ ...sources.defaults, todo:'inbox' } };
  const { f, original, repos } = await received({ followup:text, extraSources:originalSources });
  await handback(f, original.worker, text);
  await f.finishWork(original.workId);
  const requests = [];
  const reads = purpose => requests.filter(row => row.system.includes(purpose)).map(row => row.input);
  const interpret = f.rt.interpretRequirement;
  f.rt.interpretRequirement = async (system, input) => {
    requests.push({ system, input:JSON.parse(input) });
    if (system.includes('PA24_TODO_ASSIGNMENTS_V1')) return JSON.stringify({ assignments:[{ task:'核对发票', performer:'implicit' }] });
    return interpret(system, input);
  };
  const { call } = await leadTurn(f, 2, 'om_move');
  const batch = { items:[{ quote:move, title:'原日程改期', role:'calendar' }, { quote:todo, title:'核对发票', role:'tasks' }],
    decisions:[{ quote:move, line:'改期', writes:[{ domain:'calendar', quote:move, action:'calendar_update' }] },
      { quote:todo, line:'记下原待办', writes:[{ domain:'todo', quote:todo, action:'task_create' }] }] };
  const result = await call('pa24_route', batch);
  expect(result.value.results.map(row => row.outcome)).toEqual(['accepted', 'accepted']);
  expect(reads('PA24_READ_INTENT_V1')).toEqual([{ message:text }]);
  expect(reads('PA24_TODO_ASSIGNMENTS_V1')).toEqual([{ message:text, item:todo }]);
  expect(requests).toHaveLength(2);
  requests.length = 0;
  const [calendarJob, todoJob] = result.value.results;
  await until(() => f.agents.has(calendarJob.workId) && f.agents.has(todoJob.workId), '两项原生运行都已启动');
  const changed = await f.rt.workerActions.run({ action:'calendar_update' }, f.agents.get(calendarJob.workId));
  expect(changed).toMatchObject({ eventId:original.write.eventId, verification:{ state:'verified' } });
  expect(changed.start).not.toBe(original.write.start);
  const saved = await f.rt.workerActions.run({ action:'task_create' }, f.agents.get(todoJob.workId));
  expect(saved).toMatchObject({ verification:{ state:'verified' } });
  const written = await repos.operations.todoWritesForWork(todoJob.workId);
  expect(written).toHaveLength(1);
  expect(written[0].params).toMatchObject({ sourceTarget:{ sourceId:'inbox' }, summary:'核对发票' });
  const replay = await call('pa24_route', { decisions:[...batch.decisions].reverse() });
  expect(replay.value.results.map(row => row.outcome)).toEqual(['repeated', 'repeated']);
  expect((await f.rt.workerActions.run({ action:'calendar_update' }, f.agents.get(calendarJob.workId))).operationId).toBe(changed.operationId);
  expect((await f.rt.workerActions.run({ action:'task_create' }, f.agents.get(todoJob.workId))).operationId).toBe(saved.operationId);
  expect(await repos.operations.todoWritesForWork(todoJob.workId)).toHaveLength(1);
  expect(requests).toEqual([]);

  await f.finishWork(calendarJob.workId);
  await f.finishWork(todoJob.workId);
  await f.restart();
  f.rt.interpretRequirement = async (system, input) => {
    requests.push({ system, input:JSON.parse(input) });
    throw new Error('已受理交办的回放不得调用模型');
  };
  const restarted = await leadTurn(f, 2, 'om_move');
  const historical = await restarted.call('pa24_route', { decisions:batch.decisions });
  expect(historical.value.results.map(row => [row.outcome, row.workId])).toEqual([
    ['repeated', calendarJob.workId], ['repeated', todoJob.workId],
  ]);
  expect(reads('PA24_READ_INTENT_V1')).toEqual([]);
  expect(reads('PA24_TODO_ASSIGNMENTS_V1')).toEqual([]);
  expect(requests).toEqual([]);
});

it('明确原产品会议和材料准备时点后，改期并为准备材料建立单独的日历提醒', async () => {
  const originalTitle = '产品会议', prepTitle = '准备材料';
  const moveTime = '2099-07-03上午十点', prepTime = '2099-07-02下午三点';
  const move = `把${originalTitle}改到${moveTime}`, prep = `${prepTime}安排${prepTitle}，提前十分钟提醒`;
  const followup = `${move}，另外${prep}`;
  const { f, original, repos } = await received({ followup, originalTitle,
    originalRequest:`明天下午三点安排${originalTitle}，提前半小时提醒` });
  await handback(f, original.worker, followup);
  await f.finishWork(original.workId);
  const request = scriptedCalendarModel(f, { items:[
    { quote:move, kind:'calendar_write', write:{ action:'calendar_update', target:originalTitle, time:moveTime } },
    { quote:prep, kind:'calendar_write', write:{ action:'calendar_create', summary:prepTitle, time:prepTime,
      selector:'', mapping:'', reminder:'十分钟' } },
  ] });
  const { call } = await leadTurn(f, 2, 'om_move');
  const decisions = [[move, 'calendar_update'], [prep, 'calendar_create']].map(([quote, action]) =>
    ({ quote, line:quote, writes:[{ domain:'calendar', quote, action }] }));
  const result = await call('pa24_route', { items:decisions.map(({ quote }) => ({ quote, title:quote, role:'calendar' })), decisions });
  expect(result.value.results.map(row => [row.outcome, row.reason])).toEqual([['accepted', undefined], ['accepted', undefined]]);
  expect(request).toHaveBeenCalledTimes(1);
  const [meeting, materials] = result.value.results;
  await until(() => f.agents.has(meeting.workId) && f.agents.has(materials.workId), '两项日历原生运行已启动');
  const moved = await f.rt.workerActions.run({ action:'calendar_update' }, f.agents.get(meeting.workId));
  const prepared = await f.rt.workerActions.run({ action:'calendar_create' }, f.agents.get(materials.workId));
  expect(moved).toMatchObject({ eventId:original.write.eventId, start:'2099-07-03T02:00:00.000Z', verification:{ state:'verified' } });
  expect(prepared).toMatchObject({ start:'2099-07-02T07:00:00.000Z', verification:{ state:'verified' }, observation:{ reminderMinutes:[10] } });
  expect(prepared.eventId).not.toBe(moved.eventId);
  expect((await repos.operations.get(prepared.operationId)).params).toMatchObject({ summary:prepTitle, reminderMinutes:[10] });
  const replay = await call('pa24_route', { decisions:[...decisions].reverse() });
  expect(replay.value.results.map(row => row.outcome)).toEqual(['repeated', 'repeated']);
  expect(request).toHaveBeenCalledTimes(1);
});

it.each([
  ['把这场会议改到明天下午三点，改到后天上午十点', [
    ['把这场会议改到明天下午三点，改到后天上午十点', { action:'calendar_update', target:'这场会议', time:'明天下午三点' }],
  ]],
  ['把这场会议改到明天下午三点，改到后天上午十点', [
    ['把这场会议改到明天下午三点', { action:'calendar_update', target:'这场会议', time:'明天下午三点' }],
    ['改到后天上午十点', { action:'calendar_update', time:'后天上午十点' }],
  ]],
  ['把提醒改为提前十分钟，再改为提前一小时', [
    ['把提醒改为提前十分钟，再改为提前一小时', { action:'calendar_reminders', reminder:'十分钟' }],
  ]],
  ['这场会议的议程需要十分钟', [
    ['这场会议的议程需要十分钟', { action:'calendar_reminders', target:'这场会议', reminder:'十分钟' }],
  ]],
])('原回执上的改期或提醒歧义不能把模型摘取的子串授权为动作 %s', async (text, proposal) => {
  const { f, original, repos } = await received({ followup:text });
  await handback(f, original.worker, text);
  await f.finishWork(original.workId);
  f.rt.interpretRequirement = async () => JSON.stringify({
    items:proposal.map(([quote, write]) => ({ kind:'calendar_write', quote, write })),
  });
  const { call } = await leadTurn(f, 2, 'om_move');
  const result = await call('pa24_route', {
    items:proposal.map(([quote]) => ({ quote, role:'calendar', title:'项目讨论' })),
    decisions:proposal.map(([quote, { action }]) => ({ quote, line:'修改原事件', writes:[{ domain:'calendar', action, quote }] })),
  });
  expect(result.value.results.map(row => row.outcome)).toEqual(proposal.map(() => 'refused'));
  expect(await repos.operations.calendarWritesForWork(original.workId)).toHaveLength(1);
  expect((await f.rows("select id from pa24.work_item where role = 'calendar'")).map(row => row.id)).toEqual([original.workId]);
  expect(await f.platformEvents()).toMatchObject([{ event_id:original.write.eventId, start:original.write.start }]);
});

it('入口、引用、身份、来源或原授权变化后不能返回原生日程', async () => {
  const { f, context, original, trigger, repos } = await received();
  await handback(f, original.worker);
  await expect(calendarReference(context, { ...trigger, text: '确认取消这场会议' })).rejects.toThrow();
  const disabled = { ...sources, entries: sources.entries.map(entry => ({ ...entry, enabled: false })) };
  for (const change of [{ workspaceId: 'other' }, { appId: 'other' }, { entryId: 'other' },
    { config: { ...context.config, ownerOpenId: 'other' } }, { config: { ...context.config, sources: disabled } }]) {
    await expect(calendarReference({ ...context, ...change }, trigger)).rejects.toThrow();
  }
  const owner = await repos.inbox.get(trigger.origin_event_id);
  const quote = parentMessageId => f.rows('update pa24.inbox set payload = $2 where event_id = $1',
    [owner.event_id, JSON.stringify({ ...owner.payload, parentMessageId })]);
  await quote('om_unknown');
  await expect(calendarReference(context, trigger)).rejects.toThrow();
  await quote(owner.payload.parentMessageId);
  const identity = value => f.rows('update pa24.source_registration set identity_key = $2 where id = $1', ['personal', value]);
  await identity('other');
  await expect(calendarReference(context, trigger)).rejects.toThrow();
  await identity(original.write.sourceTarget.identityKey);
  await expect(calendarReference(context, trigger)).resolves.toMatchObject({ workId: original.workId });
  await f.rows("update pa24.work_item set mandate_state = 'revoked' where id = $1", [original.workId]);
  await expect(calendarReference(context, trigger)).rejects.toThrow();
});

it('缺少完整交回、唯一成功操作或首版回读时拒绝引用，不用后来查询重建', async () => {
  const { f, context, original, trigger, repos } = await received();
  await handback(f, original.worker);
  const id = original.write.operationId;
  const { params, receipt } = await repos.operations.get(id);
  const replace = (p, r, status = 'succeeded') => f.rows('update pa24.action_operation set params = $2, receipt = $3, status = $4 where id = $1',
    [id, JSON.stringify(p), JSON.stringify(r), status]);
  const attempt = { ...params.sourceTarget, permission: { capability: 'create', verdict: 'attemptable' } };
  for (const [p, r, s] of [
    [{ ...params, sourceTarget: attempt }, { ...receipt, sourceTarget: attempt }],
    [params, receipt, 'unknown'],
    [{ ...params, requestHash: 'broken' }, receipt],
    [{ ...params, mandateId: 'other' }, receipt],
    [{ ...params, versionCheck: undefined }, receipt],
    [params, { ...receipt, eventId: '' }],
    [params, { ...receipt, platformAccepted: false }],
    [params, { ...receipt, acceptedAt: null }],
    [params, { ...receipt, sourceId: 'team' }],
    [params, { ...receipt, sourceTarget: undefined }],
    [params, { ...receipt, observation: undefined }],
    [params, { ...receipt, observation: { ...receipt.observation, reminderMinutes: [] } }],
    [params, { ...receipt, observation: { ...receipt.observation, version: 'broken' } }],
    [params, { ...receipt, eventId: 'unrelated' }],
    [params, { ...receipt, observation: { ...receipt.observation, detailsHash: undefined } }],
  ]) {
    await replace(p, r, s);
    await expect(calendarReference(context, trigger)).rejects.toThrow();
  }
  await replace(params, { ...receipt, acceptedAt: null, settledBy: 'found',
    _reconciled: { by: 'unique_object', eventId: receipt.eventId, checkedAt: receipt.observation.observedAt } });
  await expect(calendarReference(context, trigger)).resolves.toMatchObject({ operationId: id });
  await f.rows(`insert into pa24.action_operation (id, work_item_id, action, params, status, receipt)
    select 'another', work_item_id, action, params, status, receipt from pa24.action_operation where id = $1`, [id]);
  await expect(calendarReference(context, trigger)).rejects.toThrow();
  await f.rows("delete from pa24.action_operation where id = 'another'");
  await f.rows("delete from pa24.trigger_disposition where trigger_id = $1 and kind = 'reevaluated'", [trigger.id]);
  await expect(calendarReference(context, trigger)).rejects.toThrow();
});

it('企微明确可尝试的创建须有成功回执和首次回读，且当前读权限仍有效', async () => {
  const { f, context, repos, original, trigger } = await received({ wecom: true });
  await handback(f, original.worker);
  const { write } = original;
  expect(write.sourceTarget).toMatchObject({ platform: 'wecom', permission: { capability: 'create', verdict: 'attemptable' } });
  expect(write.platformAccepted).toBe(true);
  await expect(calendarReference(context, trigger)).resolves.toMatchObject({
    sourceTarget: write.sourceTarget, eventId: write.eventId, version: write.observation.version, reminderMinutes: [30],
  });
  const moved = await accept(f, 2, 'om_move', move, 'calendar_update');
  expect(moved.write).toMatchObject({ channel: 'wecom', eventId: write.eventId, observation: { reminderMinutes: [30] } });
  expect(moved.write.start).not.toBe(write.start);
  expect(await f.larkCalls()).toEqual([]);
  const { params, receipt } = await repos.operations.get(write.operationId);
  const save = (target, observation = write.observation) => f.rows('update pa24.action_operation set params = $2, receipt = $3 where id = $1',
    [write.operationId, JSON.stringify({ ...params, sourceTarget: target }), JSON.stringify({ ...receipt, sourceTarget: target, observation })]);
  await save(write.sourceTarget, null);
  await expect(calendarReference(context, trigger)).rejects.toThrow();
  await save({ ...write.sourceTarget, permission: { capability: 'create', verdict: 'denied' } });
  await expect(calendarReference(context, trigger)).rejects.toThrow();
  await save({ ...write.sourceTarget, permission: { capability: 'update', verdict: 'attemptable' } });
  await expect(calendarReference(context, trigger)).rejects.toThrow();
  await save(write.sourceTarget);
  await expect(calendarReference(context, trigger)).resolves.toMatchObject({ version: write.observation.version });
  const proof = await repos.sources.evidence('personal');
  proof.evidence.capabilities.read = 'denied';
  await repos.sources.saveEvidence(await repos.sources.get('personal'), proof.connection_hash, proof.evidence);
  await expect(calendarReference(context, trigger)).rejects.toThrow();
});

it('合并回执的取消请求必须重读最后一次澄清的原文，不能只信已记录的选项', async () => {
  const f = await routingFixture({ tenantKey: 'fixture-tenant', stubLark: true, cliTimeoutMs: 20000, config: { sources } });
  cleanup.push(f);
  const { workspaceId } = await f.catalog();
  f.options.env.PA24_ROUTER_WORKSPACES = workspaceId;
  await f.restart();
  const other = '列出今天到期的待办';
  scriptedCalendarModel(f);
  await ownerMessage(f, EVENT_E, create + '，再' + other);
  const { call } = await leadTurn(f);
  const result = await call('pa24_route', { items: [
    { quote: other, role: 'tasks', title: '待办' }, { quote: create, role: 'calendar', title: '项目讨论' },
  ], decisions: [
    { quote: other, line: other },
    { quote: create, line: create, writes: [{ domain: 'calendar', quote: create, action: 'calendar_create' }] },
  ] });
  expect(result.value.results).toMatchObject([{ outcome: 'accepted' }, { outcome: 'accepted' }]);
  const workId = result.value.results[1].workId;
  const worker = f.agents.get(workId);
  f.endTurn(1, [EVENT_E], '已安排');
  const sent = async key => {
    await until(async () => (await f.outbox()).some(row => row.key === key), key);
    await f.rt.sendOutbox();
    return f.platformMessage(key);
  };
  const receipt = await sent('reply:' + EVENT_E + ':1');
  const created = await f.rt.workerActions.run({ action: 'calendar_create' }, worker);
  expect(created.verification?.state).toBe('verified');
  await reply(f, 'cancel', '确认取消这场会议', receipt);
  await handled(f, 'cancel');
  await reply(f, 'unsure', '不是项目讨论，是第二项', await sent('clarify:cancel'));
  await handled(f, 'unsure');
  await reply(f, 'selected', workId, await sent('clarify:unsure'));
  await handled(f, 'selected');
  await handback(f, worker);
  const context = { repos: f.repos, config: f.rt.config, workspaceId, appId: f.appId, entryId: f.access(), routing: f.routing };
  const trigger = await f.repos.triggerEvents.byOrigin('feishu', 'cancel');
  await expect(calendarReference(context, trigger)).resolves.toMatchObject({ workId, eventId: created.eventId });
  const row = await f.repos.inbox.get('selected');
  await f.rows('update pa24.inbox set payload=$1 where event_id=$2', [JSON.stringify({ ...row.payload, text: '第二项' }), 'selected']);
  await f.rows('update pa24.trigger_event set text=$1 where origin_event_id=$2', ['第二项', 'selected']);
  await expect(calendarReference(context, trigger)).rejects.toThrow();
  expect((await f.larkCalls()).some(({ args }) => args[2] === 'delete')).toBe(false);
});

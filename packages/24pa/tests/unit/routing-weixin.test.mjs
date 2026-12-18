import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { weixinIdentity } from '../../lib/repo/weixin.js';
import { WorkRouter } from '../../lib/work-router.js';
import { RoutingEntry } from '../../lib/routing-entry.js';
import { WeixinAccess } from '../../lib/weixin-access.js';
import { WeixinEntry } from '../../lib/weixin-entry.js';
import { InboxLifecycle } from '../../lib/inbox-lifecycle.js';
import { RoutingTools } from '../../lib/routing-tools.js';
import { assertRoutedEntry, checkEntry, pilotPolicy } from '../../lib/routed-authority.js';
import { workResultDelivery } from '../../lib/work-completion.js';
import { LEDGER } from '../helpers/superagent-dispatch.mjs';

const { workspaceId } = LEDGER;
const feishu = 'feishu-entry';
const policyVersion = () => pilotPolicy('test');
const config = { storage: 'sqlite', enabledWorkers: ['calendar', 'tasks', 'memo'], sources: { entries: [], mappings: [] } };
const roles = {
  calendar: ['calendar_sources', 'calendar_query', 'calendar_create', 'plan_today', 'accepted_item_evidence'],
  tasks: ['task_get', 'task_list', 'task_update', 'project_progress', 'waiting_list'],
  memo: ['memo_find', 'memo_save', 'minutes_build', 'minutes_adopt_actions', 'notes_search'],
};
let root, db, repos, identity, context, entry, tools, submissions, notices;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-routing-weixin-'));
  db = new SqliteDb(join(root, 'ledger.db'));
  await db.migrate(LEDGER);
  repos = createRepos(db);
  const binding = await repos.weixin.register(workspaceId, 'bot', 'owner');
  await repos.weixin.sessionReady(binding.generation);
  identity = weixinIdentity(await repos.weixin.activate(binding.generation, null));
  context = { repos, config, workspaceId, entryId: feishu, weixinSessionId: identity.sessionId };
  const verify = async trigger => {
    if (trigger.source === 'weixin') await checkEntry(context, trigger);
    return { admitted: true, policyVersion: policyVersion() };
  };
  submissions = [];
  notices = [];
  entry = new RoutingEntry({
    db, repos, router: new WorkRouter({ db, repos, verify, policyVersion }), policyVersion,
    leadSessionId: () => feishu, weixinSessionId: () => identity.sessionId,
    submit: async (row, requestId) => {
      const targetSession = row.source === 'weixin' ? row.payload.sessionId : feishu;
      submissions.push([requestId, targetSession]);
      await repos.inbox.mark(row.event_id, { status: 'admitted', requestId, targetSession });
    },
    notify: async (key, text, trigger) => { notices.push({ key, text, target: trigger.reply_target }); },
  });
  tools = new RoutingTools({ pilot: () => true, entry: () => entry, config: () => config, verdict: verify,
    roleDefinition: id => ({ id, name: id, available: true, actions: Object.fromEntries(roles[id].map(name => [name, true])) }),
    accepted: async () => {} });
});
afterEach(async () => { await db?.close(); await rm(root, { recursive: true, force: true }); });

async function arrive(nativeId = '18446744073709551615', text = '  查待办  ') {
  const envelope = { ...identity, nativeId, text, replyTo: null, rejection: null };
  const batch = await repos.weixin.receive(await repos.weixin.active(workspaceId), nativeId, [envelope, envelope]);
  expect(batch.inserted).toHaveLength(1);
  const [row] = await repos.inbox.claim(1);
  return { row, source: { kind: 'weixin', generation: identity.generation, account: 'bot', owner: 'owner', originEventId: row.event_id },
    text: text.trim(), originMessageId: nativeId, replyTarget: identity };
}

async function open(text, nativeId = '1', turn = 1) {
  const message = await arrive(nativeId, text);
  const { trigger } = await entry.receive(message);
  const eventId = trigger.origin_event_id;
  const input = { id: 'host-' + nativeId, source: { kind: 'user', rpcId: 'weixin:' + eventId }, content: [{ type: 'text', text }] };
  const agent = { id: identity.sessionId, session: { id: identity.sessionId, ownEvents: () => [
    { type: 'turn/start', data: { turn } }, { type: 'user/message', data: input },
  ] } };
  await entry.delivered(eventId);
  const current = await tools.routedTurn(agent);
  expect(current).toMatchObject({ turn, events: [{ live: true, trigger }] });
  return { trigger, eventId, input, agent, current };
}

async function accept() {
  const quote = '查询待办', state = await open('  ' + quote + '  ');
  const answer = await tools.route({ items: [{ quote, title: quote, role: 'tasks' }], decisions: [{ quote, line: quote }] }, state.current);
  expect(answer.results[0]).toMatchObject({ outcome: 'accepted' });
  const item = await repos.workItems.get(answer.results[0].workId);
  return { ...state, item, ...await assertRoutedEntry(context, item) };
}

it('同一分派入口按渠道独立排行，微信已消费后失败只结算原输入并继续下一条', async () => {
  const first = await arrive(), id = first.row.event_id;
  const { trigger } = await entry.receive(first);
  const next = await arrive('2');
  expect((await entry.receive(next)).waiting).toBe(true);
  await repos.inbox.insert({ eventId: 'F', source: 'feishu', kind: 'message', payload: {} });
  const [row] = await repos.inbox.claim(1);
  const { trigger: other, waiting } = await entry.receive({ row, text: '查待办', originMessageId: first.originMessageId,
    source: { kind: 'feishu', app: 'app', tenant: 'tenant', owner: 'owner', originEventId: 'F' }, replyTarget: 'feishu:owner' });
  expect(waiting).toBe(false);
  expect(submissions).toEqual([['weixin:' + id, identity.sessionId], ['feishu:F', feishu]]);
  await entry.delivered(id);
  expect((await repos.routingEvals.activeForTrigger(other.id)).delivered_at).toBeNull();
  const replies = await entry.turnEnd(1, [id], '正在查询…', { failed: true });
  expect(replies[id]).toBeNull();
  expect(await repos.inbox.get(id)).toMatchObject({ status: 'admitted', error: expect.stringContaining('核对') });
  expect(await repos.routingEvals.activeForTrigger(trigger.id)).toBeNull();
  const request = 'weixin:' + next.row.event_id;
  expect(submissions.slice(2)).toEqual([[request, identity.sessionId]]);
  expect(await repos.inbox.leadInput(request, feishu)).toBeNull();
  expect(await repos.inbox.leadInput(request, identity.sessionId)).toMatchObject({ event_id: next.row.event_id });
  expect((await repos.routingEvals.activeForTrigger(other.id)).seq).toBe(1);
});

it('微信原文、收件、当前绑定、授权与实际投递目标分别核对，停用阻止新动作', async () => {
  const { item, trigger, eventId, mandate, agent, input } = await accept();
  expect(item).toMatchObject({ origin: 'weixin', delivery: 'weixin', delivery_target: identity, parent_session_id: identity.sessionId,
    owner_input: { kind: 'weixin', sourceId: eventId, remoteIdentity: identity, messages: [{ id: eventId, text: '查询待办' }] } });
  expect(mandate.capabilities.map(row => row.name)).toEqual(['task_get', 'task_list']);
  expect(workResultDelivery(item, { failed: false, dedupKey: 'result', output: '结果' })).toMatchObject([
    { channel: 'weixin', target: 'owner', deliveryTarget: identity, association: { inboxEventId: eventId, workItemId: item.id } },
  ]);
  input.content[0].text = '改待办';
  await expect(tools.routedTurn(agent)).rejects.toThrow('原输入');
  for (const patch of [{ origin_message_id: '2' }, { session_id: feishu }, { workspace_id: 'foreign' }, { source_identity: 'other' },
    { binding_generation: 'other' }, { text: '改待办' }, { reply_target: { ...identity, accountId: 'other' } }])
    await expect(checkEntry(context, { ...trigger, ...patch })).rejects.toThrow('原入口');
  const other = { ...identity, generation: 'other' };
  for (const patch of [{ parent_session_id: feishu }, { delivery_target: other }, { owner_input: { ...item.owner_input, remoteIdentity: other } }])
    await expect(assertRoutedEntry(context, { ...item, ...patch })).rejects.toThrow('原入口');
  const save = snapshot => db.query('update pa24.work_mandate set snapshot = $2 where id = $1', [mandate.id, JSON.stringify(snapshot)]);
  for (const patch of [{ source: { ...mandate.source, generation: 'other' } }, { delivery: { ...mandate.delivery, generation: 'other' } },
    { delivery: { ...mandate.delivery, target: other } }, { capabilities: [{ kind: 'pa24', name: 'minutes_build', effect: 'read' }] }]) {
    await save({ ...mandate, ...patch });
    await expect(assertRoutedEntry(context, item)).rejects.toThrow('原入口');
  }
  await save(mandate);
  await assertRoutedEntry(context, item);
  const binding = await repos.weixin.active(workspaceId);
  await repos.weixin.change(binding.generation, binding.version, 'disable', (await repos.weixin.impact(binding.generation)).fingerprint);
  await expect(assertRoutedEntry(context, item)).rejects.toThrow('原入口');
});

it('微信每项仅授予已开放的业务动作，拒绝角色委派、资料或计划证据', async () => {
  const items = [['查备忘', 'memo'], ['查日程', 'calendar'], ['执行脚本', 'skill'], ['查资料', 'digest']]
    .map(([quote, role]) => ({ quote, role, title: quote }));
  const { current, agent } = await open(items.map(item => item.quote).join('，'));
  const decisions = items.map(({ quote }) => ({ quote, line: quote }));
  decisions.unshift({ ...decisions[1], read: 'today_first_accepted' });
  const { results } = await tools.route({ items, decisions }, current);
  expect(results.map(row => row.outcome)).toEqual(['refused', 'accepted', 'accepted', 'refused', 'refused']);
  const names = async row => (await repos.workMandates.forWork(row.workId)).snapshot.capabilities.map(capability => capability.name);
  expect(await names(results[1])).toEqual(['memo_find']);
  expect(await names(results[2])).toEqual(['calendar_query', 'calendar_sources']);
  await expect(tools.delegateCompat({ worker: 'tasks' }, agent, 'weixin-access', current)).rejects.toThrow('逐项');
});

it('同一绑定只按本次明确编号撤权，截取原话、伪造编号或跨渠道都不能撤权', async () => {
  const { eventId, item } = await accept();
  await entry.turnEnd(1, [eventId], '', { settle: () => repos.inbox.mark(eventId, { status: 'delivered' }) });
  const quote = '撤回 ' + item.id + ' 的授权';
  const { current, trigger } = await open(quote, '2', 2);
  const foreign = await entry.router.receive({ source: { kind: 'feishu', app: 'app', tenant: 'tenant', owner: 'owner', originEventId: 'foreign' },
    sessionId: feishu, text: quote, replyTarget: 'feishu:owner' });
  const result = await entry.router.revoke({ triggerId: foreign.trigger.id, caller: { sessionId: feishu }, workItemId: item.id,
    words: { quote, start: 0, end: quote.length } });
  expect(result.outcome).toBe('refused');
  expect(result.reason).not.toContain(item.title);
  const revoke = (quote, workId) => tools.route({ revokes: [{ quote, workId }] }, current).then(answer => answer.revokes[0]);
  expect((await revoke(quote, 'another')).outcome).toBe('refused');
  expect((await revoke('撤回', item.id)).outcome).toBe('refused');
  expect((await repos.workItems.get(item.id)).mandate_state).toBe('active');
  expect((await revoke(trigger.text, item.id)).outcome).toBe('revoked');
  await expect(assertRoutedEntry(context, item)).rejects.toThrow('原入口');
});

it('重启后接纳不明保留微信原输入供核对，不会发到任何会话', async () => {
  const { trigger } = await entry.receive(await arrive());
  const eventId = trigger.origin_event_id;
  const retained = await entry.restart({ allowed: () => true, requestState: async (id, sessionId) => {
    expect([id, sessionId]).toEqual(['weixin:' + eventId, identity.sessionId]);
    return 'unknown';
  } });
  expect(retained.has(eventId)).toBe(true);
  expect(await repos.inbox.get(eventId)).toMatchObject({ status: 'admitted', target_session: identity.sessionId, error: expect.stringMatching(/核对/) });
  expect(await repos.routingEvals.activeForTrigger(trigger.id)).toBeNull();
  expect(submissions).toHaveLength(1);
  expect(notices).toHaveLength(0);
});

it.each([true, false])('接单后重启只恢复原微信回执，不再接单或改投，启用状态 %s', async enabled => {
  const { item, eventId, trigger, input } = await accept();
  const { recover } = replyFixture(trigger, input, '缺少原会话');
  if (!enabled) {
    const binding = await repos.weixin.active(workspaceId);
    await repos.weixin.change(binding.generation, binding.version, 'disable', (await repos.weixin.impact(binding.generation)).fingerprint);
  }
  await entry.restart({ allowed: () => enabled });
  await entry.restart({ allowed: () => enabled });
  await recover(); await recover();
  expect(notices).toEqual([]);
  const rows = await repos.outbox.weixinRows(identity.generation);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ segment_group: 'reply:' + eventId + ':1', delivery_target: identity, content: { text: expect.stringContaining(item.id) } });
  expect((await repos.inbox.get(eventId)).status).toBe('delivered');
  expect(submissions).toHaveLength(1);
});

it('回执记录指定了不同微信代次，停用重启也不会投递或派新单', async () => {
  const { eventId } = await accept();
  const binding = await repos.weixin.active(workspaceId);
  await repos.weixin.change(binding.generation, binding.version, 'disable', (await repos.weixin.impact(binding.generation)).fingerprint);
  await db.query("update pa24.routing_receipt set binding_generation = 'other'");
  await entry.restart({ allowed: () => false });
  expect(notices).toHaveLength(0);
  expect((await repos.inbox.get(eventId)).status).toBe('admitted');
  expect(submissions).toHaveLength(1);
});

it('微信已消费的普通输入交给原回合核对，重启不再评估或重发输入', async () => {
  const { eventId, trigger } = await open('进度如何？');
  await entry.restart({ allowed: () => true });
  await entry.restart({ allowed: () => true });
  expect(await repos.routingEvals.forTrigger(trigger.id)).toMatchObject([{ status: 'closed', reason: 'interrupted' }]);
  expect(await repos.inbox.get(eventId)).toMatchObject({ status: 'admitted', target_session: identity.sessionId });
  expect(submissions).toHaveLength(1);
  expect(notices).toHaveLength(0);
});

it('微信周期计划直接交办后，评估到期不再次委派，原回合仍可答复', async () => {
  const { trigger, eventId } = await open('把晨报改到早上八点');
  await repos.workItems.insert({
    id: 'plan', title: '调整晨报', role: 'reminders', instruction: trigger.text, status: 'queued',
    origin: 'weixin', parent_session_id: identity.sessionId, delivery: 'weixin', delivery_target: identity,
    owner_input: { kind: 'weixin', sourceId: eventId, remoteIdentity: identity, messages: [{ id: eventId, text: trigger.text }] },
  });
  await db.query('update pa24.routing_eval set due_at = $1 where trigger_id = $2', [new Date(0), trigger.id]);
  await entry.sweep();
  expect(await repos.routingEvals.forTrigger(trigger.id)).toMatchObject([{ status: 'closed', reason: 'answered' }]);
  const reply = await entry.turnEnd(1, [eventId], '请核对预览', { settle: () => repos.inbox.mark(eventId, { status: 'delivered' }) });
  expect(reply[eventId]).toBe('请核对预览');
  await entry.restart({ allowed: () => true });
  expect(submissions).toHaveLength(1);
});

it('原会话已有排队输入只恢复答复跟踪，崩溃在接纳之前才沿原请求号投递', async () => {
  const { trigger } = await entry.receive(await arrive());
  const eventId = trigger.origin_event_id, restored = [];
  await entry.restart({ allowed: () => true, requestState: async () => 'queued', restore: row => restored.push(row) });
  expect(restored).toMatchObject([{ target_session: identity.sessionId, request_id: 'weixin:' + eventId }]);
  expect(submissions).toHaveLength(1);
  await entry.turnEnd(1, [eventId], '收到', { settle: () => repos.inbox.mark(eventId, { status: 'delivered' }) });
  const before = await arrive('2');
  const { trigger: second } = await entry.registerMessage(before);
  await entry.router.openEvaluation({ triggerId: second.id, leadSessionId: identity.sessionId, policyVersion: policyVersion() });
  const deferred = [];
  await entry.restart({ allowed: () => true, requestState: async () => 'unknown', defer: (submit, target) => deferred.push({ submit, target }) });
  expect(deferred).toMatchObject([{ target: identity.sessionId }]);
  await deferred[0].submit();
  expect(submissions.at(-1)).toEqual(['weixin:' + second.origin_event_id, identity.sessionId]);
});

it('同账号同主人重新绑定，同号只认当前代次，不能读取或撤回旧交办', async () => {
  const { item, trigger, eventId } = await accept();
  await entry.turnEnd(1, [eventId], '', { settle: () => repos.inbox.mark(eventId, { status: 'delivered' }) });
  await repos.workItems.update(item.id, { status: 'completed' });
  const binding = await repos.weixin.active(workspaceId);
  await repos.weixin.change(binding.generation, binding.version, 'retire', (await repos.weixin.impact(binding.generation)).fingerprint);
  const next = await repos.weixin.register(workspaceId, 'bot', 'owner');
  await repos.weixin.sessionReady(next.generation);
  identity = weixinIdentity(await repos.weixin.activate(next.generation, null));
  context.weixinSessionId = identity.sessionId;
  const quote = '撤回 ' + item.id + ' 的授权';
  const fresh = await open(quote, trigger.origin_message_id);
  expect(fresh.trigger.binding_generation).not.toBe(trigger.binding_generation);
  expect(fresh.trigger.id).not.toBe(trigger.id);
  await expect(assertRoutedEntry(context, item)).rejects.toThrow('原入口');
  const { revokes } = await tools.route({ revokes: [{ workId: item.id, quote }] }, fresh.current);
  expect(revokes[0].outcome).toBe('refused');
  expect(revokes[0].reason).not.toContain(item.title);
  expect((await repos.workItems.get(item.id)).mandate_state).toBe('active');
});

async function changeBinding(action) {
  const b = await repos.weixin.active(workspaceId);
  await repos.weixin.change(b.generation, b.version, action, (await repos.weixin.impact(b.generation)).fingerprint);
}

function replyFixture(trigger, input, scenario) {
  const eventId = trigger.origin_event_id, ended = scenario !== '缺少原回合';
  const history = [{ type: 'turn/start', data: { turn: 1 } }, { type: 'user/message', data: input },
    { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '原答复' }] } } }];
  if (scenario === '先答复后中断') history.push(
    { type: 'user/message', data: { id: 'notice', source: { kind: 'subagent-settled', form: 'notice' } } },
    { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '正在查询…' }, { type: 'tool-call' }] } } });
  if (scenario.includes('工具')) history[2].data.message.content.push({ type: 'tool-call' });
  if (ended) history.push({ type: 'turn/end', data: { turn: 1, reason: { kind: ['中断含工具调用', '先答复后中断'].includes(scenario) ? 'interrupted' : 'completed' } } });
  if (scenario === '已取消') history.at(-1).data.reason = { kind: 'aborted', reason: { kind: 'user' } };
  if (scenario === '未结束') history.pop();
  if (scenario === '多回合') history.push({ type: 'turn/start', data: { turn: 2 } }, { type: 'user/message', data: input });
  const queued = message => ({ type: 'agent/inbox/spliced', data: {
    target: 'next-turn', start: 0, removedCount: 0, inserted: [message],
  } });
  if (scenario === '另一个接纳编号') history.push(queued({ ...input, id: 'another-id' }));
  if (scenario === '仅队列') history.splice(0, history.length, queued(input));
  const session = { id: identity.sessionId, header: { cwd: root }, ownEvents: () => history };
  let flushed = false;
  const host = scenario === '缺少原会话'
    ? { sessions: {}, get: () => ({ open: async () => { throw Object.assign(new Error('会话不存在'), { name: 'SessionPersistenceNotFoundError' }); } }) }
    : { sessions: { get: () => session, flush: async () => flushed } };
  const weixin = new WeixinAccess({ host, context: () => ({ repo: repos.weixin, outbox: repos.outbox, workspaceId }) });
  const inbox = new InboxLifecycle({ repo: () => repos.inbox });
  const remote = new WeixinEntry({ context: () => ({ repos, workspaceId, workspace: { statePath: root } }),
    host: () => host, access: () => weixin, inbox, routing: () => scenario.includes('停用试点') ? null : entry });
  const recover = async () => remote.recoverRoutedReply(await repos.inbox.get(eventId), trigger);
  return { recover, confirmFlush: () => { flushed = true; }, ended: history.some(event => event.type === 'turn/end'), session };
}

it('停用后核对关闭的等候消息不可在启用或重启时重新办理', async () => {
  const first = await open('查日程');
  const next = await arrive('2', '创建待办缴费');
  const { trigger, waiting } = await entry.receive(next);
  expect(waiting).toBe(true);
  await changeBinding('disable');
  await entry.restart({ allowed: () => false });
  await repos.inbox.resetProcessing();
  await repos.weixin.reviewInput({ eventId: next.row.event_id, generation: identity.generation,
    requestId: 'input-review-1234567', actorSessionId: 'local', evidence: '已确认停止该请求' });
  await changeBinding('enable');
  await expect(checkEntry(context, trigger)).rejects.toThrow('原话');
  await entry.restart({ allowed: () => true });
  expect(await repos.routingEvals.forTrigger(trigger.id)).toEqual([]);
  expect(submissions).toEqual([['weixin:' + first.eventId, identity.sessionId]]);
  expect((await repos.inbox.get(next.row.event_id)).status).toBe('delivered');
});

it.each(['正常答复', '超时后重启', '中断后重启', '已接单停用试点', '已接单在线恢复', '已接单超时', '错代次回执', '缺少原回合', '中断含工具调用', '仅工具中间文字', '先答复后中断'])(
  '微信沿原回合恢复，不重复接单或补投：%s', async scenario => {
    const accepted = scenario.includes('接单') || scenario.includes('回执');
    const { eventId, trigger, input } = accepted ? await accept() : await open('原交办进度');
    const { recover, confirmFlush, ended } = replyFixture(trigger, input, scenario);
    const outbox = () => repos.outbox.weixinRows(identity.generation);
    await expect(recover()).rejects.toThrow('持久化');
    expect(await outbox()).toHaveLength(0);
    if (scenario === '错代次回执') await db.query("update pa24.routing_receipt set binding_generation = 'other'");
    if (scenario.includes('超时')) {
      await db.query('update pa24.routing_eval set due_at = $1 where trigger_id = $2', [new Date(0), trigger.id]);
      await entry.sweep();
    } else if (scenario === '已接单停用试点') await RoutingEntry.recover(repos);
    else if (scenario === '中断后重启') await entry.restart({ allowed: () => true });
    confirmFlush();
    await recover(); await recover();
    if (scenario === '超时后重启') await entry.restart({ allowed: () => true });
    const held = !ended || scenario === '错代次回执' || scenario.includes('工具');
    if (scenario.includes('工具')) expect((await repos.inbox.get(eventId)).error).toContain('核对');
    expect((await repos.inbox.get(eventId)).status).toBe(held ? 'admitted' : 'delivered');
    const sent = await outbox();
    expect(sent).toHaveLength(held ? 0 : 1);
    if (!held) expect(sent[0]).toMatchObject({ segment_group: 'reply:' + eventId + ':1', delivery_target: identity,
      content: { text: accepted ? expect.stringContaining('pa24-work-tasks-') : '原答复' } });
    expect(submissions).toHaveLength(1);
    expect(await repos.routingEvals.forTrigger(trigger.id)).toHaveLength(1);
  });

it.each([true, false])('关闭没有宿主接纳凭证的消息，重新启用不堵塞下一条，已在等待 %s', async waiting => {
  const { trigger } = await entry.receive(await arrive('100'));
  const first = trigger.origin_event_id;
  expect(await repos.routingEvals.activeForTrigger(trigger.id)).toMatchObject({ due_at: null });
  const second = await arrive('101', '读下一条');
  if (waiting) expect((await entry.receive(second)).waiting).toBe(true);
  await changeBinding('disable');
  await repos.weixin.reviewInput({ eventId: first, generation: identity.generation, requestId: 'closed-before-host',
    actorSessionId: 'local', evidence: '人工核对关闭未接纳请求' });
  expect(await repos.routingEvals.activeForTrigger(trigger.id)).toBeNull();
  expect((await repos.inbox.get(first)).status).toBe('rejected');
  await changeBinding('enable');
  await entry.arrangeNext(await repos.triggerEvents.routeKeys(identity.sessionId));
  if (!waiting) expect((await entry.receive(second)).waiting).toBe(false);
  expect(submissions).toEqual([['weixin:' + first, identity.sessionId], ['weixin:' + second.row.event_id, identity.sessionId]]);
});

it.each(['在线', '停用试点', '接单后再次变更', '另一次请求', '序号断开'])('微信按原请求恢复策略重评的接单回执：%s', async scenario => {
  const quote = '查询待办', { trigger, eventId, input, current } = await open(quote);
  const reevaluate = async reason => {
    const active = await repos.routingEvals.activeForTrigger(trigger.id);
    if (reason === 'policy_changed') await entry.router.supersedeEvaluation(active.id, reason);
    else await repos.routingEvals.close(active.id, reason);
    const { eval: next } = await entry.router.openEvaluation({
      triggerId: trigger.id, leadSessionId: identity.sessionId, policyVersion: policyVersion(),
    });
    await entry.router.markDelivered(next.id, new Date());
    return next;
  };
  const evaluation = await reevaluate(scenario === '另一次请求' ? 'expired' : 'policy_changed');
  const answer = await tools.route({ items: [{ quote, title: quote, role: 'tasks' }], decisions: [{ quote, line: quote }] }, current);
  expect(answer.results[0].outcome).toBe('accepted');
  const receipt = await repos.routingReceipts.forEvaluation(evaluation.id);
  expect(receipt.text).toContain(answer.results[0].workId);
  if (scenario === '接单后再次变更') await reevaluate('policy_changed');
  const { recover, confirmFlush } = replyFixture(trigger, input, scenario);
  if (scenario === '序号断开') await db.query('update pa24.routing_eval set seq = 3 where id = $1', [evaluation.id]);
  const sameRequest = scenario !== '另一次请求' && scenario !== '序号断开';
  if (sameRequest) await expect(recover()).rejects.toThrow('持久化');
  if (scenario === '停用试点') await RoutingEntry.recover(repos);
  confirmFlush();
  expect(await recover()).toBe(sameRequest);
  expect(await recover()).toBe(false);
  expect((await repos.inbox.get(eventId)).status).toBe(sameRequest ? 'delivered' : 'admitted');
  const sent = await repos.outbox.weixinRows(identity.generation);
  expect(sent).toHaveLength(sameRequest ? 1 : 0);
  if (sameRequest) expect(sent[0]).toMatchObject({ segment_group: receipt.outbox_key, delivery_target: identity,
    content: { text: receipt.text } });
  expect(submissions).toEqual([['weixin:' + eventId, identity.sessionId]]);
});


it.each(['中断含工具调用', '正常答复', '已取消', '未结束', '多回合'].flatMap(state =>
  ['轮询', '先超时', '先重启', '先回调', '停用后重启'].map(order => [state, order])))(
  '已知回合冲突的接单回执，连续轮询和重启都不误投：%s、%s', async (scenario, order) => {
  const { trigger, input, eventId } = await accept();
  const { recover, confirmFlush } = replyFixture(trigger, input, scenario);
  await db.query('update pa24.routing_receipt set turn = 2, outbox_key = $1 where trigger_id = $2', ['reply:' + eventId + ':2', trigger.id]);
  confirmFlush();
  if (order === '先超时') {
    await db.query('update pa24.routing_eval set due_at = $1 where trigger_id = $2', [new Date(0), trigger.id]);
    await entry.sweep();
  }
  if (order === '停用后重启') await changeBinding('disable');
  if (order === '先重启' || order === '停用后重启') await entry.restart({ allowed: () => order === '先重启' });
  if (order !== '先回调') {
    await recover();
    expect(await repos.inbox.get(eventId)).toMatchObject({ status: 'admitted', error: expect.stringContaining('回合不符') });
    expect(await repos.outbox.weixinRows(identity.generation)).toHaveLength(0);
  }
  expect((await entry.turnEnd(1, [eventId], '原答复'))[eventId]).toBeNull();
  await recover(); await recover();
  await entry.restart({ allowed: () => true });
  await recover();
  expect(await repos.inbox.get(eventId)).toMatchObject({ status: 'admitted', error: expect.stringContaining('回合不符') });
  expect(await repos.outbox.weixinRows(identity.generation)).toHaveLength(0);
  expect(notices).toEqual([]); expect(submissions).toHaveLength(1);
});

it('评估已超时，工具回合中断后保存恢复仍可安排等候消息，原输入保留核对', async () => {
  const { trigger, eventId, input } = await open('查询进度');
  const next = await arrive('2', '查待办');
  expect((await entry.receive(next)).waiting).toBe(true);
  await db.query('update pa24.routing_eval set due_at = $1 where trigger_id = $2', [new Date(0), trigger.id]);
  await entry.sweep();
  const { recover, confirmFlush } = replyFixture(trigger, input, '中断含工具调用');
  await expect(recover()).rejects.toThrow('持久化');
  confirmFlush();
  await recover(); await recover();
  expect(await repos.inbox.get(eventId)).toMatchObject({ status: 'admitted', error: expect.stringContaining('核对') });
  expect(await repos.outbox.weixinRows(identity.generation)).toHaveLength(0);
  expect(submissions).toEqual([['weixin:' + eventId, identity.sessionId], ['weixin:' + next.row.event_id, identity.sessionId]]);
});

it('仅有排队证据且原会话仍在，重启也不按已关闭的接单回执结算', async () => {
  const { trigger, input, eventId } = await accept();
  const { recover, confirmFlush } = replyFixture(trigger, input, '仅队列');
  confirmFlush();
  await entry.restart({ allowed: () => true });
  await expect(recover()).rejects.toThrow('消费记录');
  expect((await repos.inbox.get(eventId)).status).toBe('admitted');
  expect(await repos.outbox.weixinRows(identity.generation)).toHaveLength(0);
});

it('在线结算也核对完整消费记录，不以最后一个回合覆盖先前的冲突', async () => {
  const { trigger, input, eventId } = await accept();
  const { session } = replyFixture(trigger, input, '多回合');
  expect((await entry.turnEnd(1, [eventId], '原答复', { session }))[eventId]).toBeNull();
  expect(await repos.inbox.get(eventId)).toMatchObject({ status: 'admitted', error: expect.stringContaining('回合不符') });
});

it.each(['重启', '在线'])('同一微信请求已消费又有不同接纳编号排队，保持核对：%s', async scenario => {
  const { trigger, input, eventId } = await accept();
  const { session, recover, confirmFlush } = replyFixture(trigger, input, '另一个接纳编号');
  confirmFlush();
  if (scenario === '在线') expect((await entry.turnEnd(1, [eventId], '原答复', { session }))[eventId]).toBeNull();
  else await entry.restart({ allowed: () => true });
  await recover(); await recover();
  expect(await repos.inbox.get(eventId)).toMatchObject({ status: 'admitted', error: expect.stringContaining('接纳身份') });
  expect(await repos.outbox.weixinRows(identity.generation)).toHaveLength(0);
  expect(notices).toEqual([]); expect(submissions).toHaveLength(1);
});

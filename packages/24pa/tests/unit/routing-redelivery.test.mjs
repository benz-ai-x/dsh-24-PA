import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { routingFixture, ownerMessage, leadTurn, EVENT_E, until } from '../helpers/routing-runtime.mjs';
import { managedSkill } from '../helpers/superagent-dispatch.mjs';
import { deliveryFingerprint } from '../../lib/repo/plan-result.js';

// #352: a result the owner should have got and did not. Three cases, one rule each. Confirmed not sent and
// retryable: the owner has exactly that notice sent again, and the channel takes it once. Already taken by the
// channel — a message id or an acceptance is on record: only the local record is completed; nothing is sent.
// Unknown, with nothing to go on: nothing is sent again by itself. In all three no business write happens.
//
// Each case starts from a result the work really produced; only the delivery's own outcome is changed.

const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

const CALENDAR = { domain: 'calendar', platform: 'feishu', purpose: 'personal', ownerId: 'owner', resourceKind: 'calendar', filter: 'all', access: 'readwrite', enabled: true };
const SOURCES = { version: 1, entries: [
  { ...CALENDAR, id: 'cal-personal', name: '个人日历', resourceId: 'cal_personal' },
  { ...CALENDAR, id: 'cal-team', name: '团队日历', purpose: 'company', resourceId: 'cal_team' },
], defaults: { calendar: 'cal-personal', todo: null }, mappings: [], meetingDurationMinutes: null };
const ok = result => {
  expect(result.isError, JSON.stringify(result)).not.toBe(true);
  expect(result.value?.error, JSON.stringify(result)).toBeUndefined();
  return result.value;
};
/** What the fake channel was asked to carry, and took. */
const carried = f => f.rt.getTransport().sent.length;
const rowOf = (f, id) => f.rows('select * from pa24.outbox where id = $1', [id]).then(rows => rows[0]);
const fingerprintOf = async (f, id) => deliveryFingerprint(await rowOf(f, id));
/** Puts a result row in the state a case starts from: the business result stands, only its delivery's outcome changes. */
const deliveredAs = (f, id, outcome) => f.rows('update pa24.outbox set status = $2, message_id = $3, acceptance = $4, attempts = $5, revision = revision + 1 where id = $1',
  [id, outcome.status, outcome.messageId ?? null, outcome.acceptance ? JSON.stringify(outcome.acceptance) : null, outcome.attempts ?? 0]);
const change = (f, input) => f.rt.planResults.change({ requestId: randomUUID(), confirm: true, workspaceBinding: f.rt.workspaceBinding, ...input });
const retry = async (f, runId, id) => change(f, { op: 'retry', runId, outboxId: id, fingerprint: await fingerprintOf(f, id) });
/** A review carries the row as it stands when it is asked for. */
const reviewOf = async (f, runId, id, outcome, evidence, messageId) =>
  change(f, { op: 'review', runId, outboxId: id, fingerprint: await fingerprintOf(f, id), outcome, evidence, messageId });

async function opened() {
  const f = await routingFixture({ router: true, stubLark: true, config: { sources: SOURCES } }); cleanup.push(() => f.cleanup());
  await ownerMessage(f, EVENT_E);
  return { f, ...(await leadTurn(f, 1, EVENT_E)) };
}

describe('专业 Worker 的结果通知', () => {
  /** One read-only calendar item, done: its result row is the one under test. */
  async function finished() {
    const { f, call } = await opened();
    const decided = ok(await call('pa24_route', { items: [{ quote: '查一下明天下午的日程', role: 'calendar', title: '日程查询' }], decisions: [{ quote: '查一下明天下午的日程', line: '日程查询' }] })).results[0];
    expect(decided.outcome, JSON.stringify(decided)).toBe('accepted');
    f.endTurn(1, [EVENT_E], '已经安排好了。');
    await f.finishWork(decided.workId);
    const [row] = await f.rows('select id from pa24.outbox where dedup_key = $1', [`workitem:${decided.workId}:result:t1`]);
    const [{ id: runId }] = await f.rows('select id from pa24.worker_run where work_item_id = $1', [decided.workId]);
    return { f, row, runId };
  }

  it('确认未送达且可重试：只补这一条，渠道接纳 1 次；再跑一遍不重发', async () => {
    const { f, row, runId } = await finished();
    await deliveredAs(f, row.id, { status: 'failed', attempts: 3 });
    const before = carried(f);

    await retry(f, runId, row.id);
    await f.rt.sendOutbox();
    await f.rt.sendOutbox();

    expect(carried(f) - before).toBe(1);
    expect(await rowOf(f, row.id)).toMatchObject({ status: 'sent', message_id: expect.any(String) });
    expect(await f.larkCalls()).toEqual([]);
  });

  it('渠道已给出消息 ID：拒绝补投，新增发送 0', async () => {
    const { f, row, runId } = await finished();
    await deliveredAs(f, row.id, { status: 'failed', messageId: 'om_already' });
    const before = carried(f);

    await expect(retry(f, runId, row.id)).rejects.toThrow('只有明确未发送');
    await f.rt.sendOutbox();

    expect(carried(f) - before).toBe(0);
    expect((await rowOf(f, row.id)).message_id).toBe('om_already');
  });

  it('渠道已接纳（acceptance 在账）：同样拒绝补投，新增发送 0', async () => {
    const { f, row, runId } = await finished();
    await deliveredAs(f, row.id, { status: 'failed', acceptance: { basis: 'owner_visible' } });
    const before = carried(f);

    await expect(retry(f, runId, row.id)).rejects.toThrow('只有明确未发送');
    await f.rt.sendOutbox();

    expect(carried(f) - before).toBe(0);
  });

  it('结果未知、没有接纳依据：不自动重发，补投被拒；主人核对「已收到」并给出消息 ID 后只补本地记录', async () => {
    const { f, row, runId } = await finished();
    await deliveredAs(f, row.id, { status: 'unknown', attempts: 3 });
    const before = carried(f);

    await f.rt.sendOutbox();
    await f.rt.sendOutbox();
    expect(carried(f) - before).toBe(0);
    await expect(retry(f, runId, row.id)).rejects.toThrow('须先核对');

    await reviewOf(f, runId, row.id, 'sent', '主人在飞书里看到了这条结果', 'om_seen');
    await f.rt.sendOutbox();

    expect(await rowOf(f, row.id)).toMatchObject({ status: 'sent', message_id: 'om_seen' });
    expect(carried(f) - before).toBe(0);
    expect(await f.larkCalls()).toEqual([]);
  });

  it('主人核对「没收到」：只把未知改成明确未送达；补投仍要另外明确发起，发起后接纳 1 次', async () => {
    const { f, row, runId } = await finished();
    await deliveredAs(f, row.id, { status: 'unknown', attempts: 3 });
    const before = carried(f);

    await reviewOf(f, runId, row.id, 'not_sent', '主人在飞书里没有看到这条结果');
    await f.rt.sendOutbox();
    expect((await rowOf(f, row.id)).status).toBe('failed');
    expect(carried(f) - before).toBe(0);

    await retry(f, runId, row.id);
    await f.rt.sendOutbox();

    expect(carried(f) - before).toBe(1);
    expect(await f.larkCalls()).toEqual([]);
  });
});

describe('受管业务 Skill 的结果通知', () => {
  const failedQuery = { action: 'task_list', result: { isError: true, error: { message: '查询失败' } } };
  async function resultOf(status, calls = [], text = '到期待办：没有。') {
    const f = await routingFixture({ router: true, stubLark: true, config: { sources: SOURCES } }); cleanup.push(() => f.cleanup());
    const skill = await managedSkill(f.rt.db, { tools: ['pa24_work', 'pa24_run', 'pa24_memory'] });
    await ownerMessage(f, EVENT_E, '下班前把到期待办列出来，标上来源');
    const { call } = await leadTurn(f, 1, EVENT_E);
    await f.rt.workspacePreferences.update({ enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'], extraBusinessSkills: [skill.entry.name] });
    const decided = ok(await call('pa24_route', { items: [{ quote: '把到期待办列出来', role: 'skill', title: '到期待办' }],
      decisions: [{ quote: '把到期待办列出来', line: '到期待办：列出今天到期的待办', skill: skill.entry.name }] })).results[0];
    expect(decided.outcome, JSON.stringify(decided)).toBe('accepted');
    await until(() => f.launches() === 1, 'the Skill run to be started');
    const [{ id: runId }] = await f.rows('select id from pa24.skill_run');
    for (const { tool = 'pa24_work', action, result, stage, args, input } of calls) {
      const id = randomUUID();
      await f.rt.repos.skillRuns.beginCall(runId, id, tool, input ?? { action, ...args });
      await stage?.(f, decided.workId, runId);
      await f.rt.repos.skillRuns.finishCall(runId, id, result, result.isError ? 'failed' : 'returned');
    }
    await f.rt.repos.skillRuns.transition(runId, status, '本次执行结束', text);
    // The run's result, queued as the run module queues it, and left undelivered.
    await f.rt.repos.outbox.enqueue({ dedupKey: `workitem:${decided.workId}:result:run:${runId}`, channel: 'feishu', target: 'owner', kind: 'text', content: { text } });
    const [row] = await f.rows('select id from pa24.outbox where dedup_key = $1', [`workitem:${decided.workId}:result:run:${runId}`]);
    const workspaceBinding = f.rt.workspaceBinding;
    const inspect = () => f.rt.skillRuns.inspect({ runId, workspaceBinding });
    const listed = async status => (await f.rt.runHistory.list({ kind: 'runs', workId: decided.workId, deliveryStatus: status, workspaceBinding })).rows;
    await deliveredAs(f, row.id, { status: 'failed', attempts: 3 });
    return { f, row, runId, inspect, listed, workId: decided.workId };
  }

  it.each(['failed', 'stopped'])('业务运行 %s 保留失败投递历史，禁止补投', async status => {
    const { f, row, runId, inspect, listed } = await resultOf(status);
    const before = carried(f);
    await expect(retry(f, runId, row.id)).rejects.toThrow('业务成功');
    expect((await inspect()).deliveries).toMatchObject([{ businessConfirmed: false, deliveryStatus: 'failed' }]);
    expect(await listed('failed')).toMatchObject([{ id: runId, status }]);
    expect(await rowOf(f, row.id)).toMatchObject({ status: 'failed', attempts: 3 });
    expect(carried(f)).toBe(before);
  });

  it.each([
    ['仅有的查询失败', [failedQuery]],
    ...['calendar_query', 'calendar_busy'].map(action => ['登记来源成功但 ' + action + ' 失败', [
      { action: 'calendar_sources', result: { value: { entries: [{ id: 'cal-team' }] } } },
      { action, result: { value: { sources: [{ state: 'failed', fresh: false }], complete: false, fresh: false, total: null, events: [] } } },
    ]]),
    ['另一来源的成功查询不能替代失败来源', [
      { ...failedQuery, args: { sourceId: 'other' } },
      { action: 'task_list', args: { sourceId: 'team' }, result: { value: { tasks: [], complete: true, fresh: true, total: 0 } } },
    ]],
    ...['task_list', 'calendar_query', 'calendar_busy'].map(action => [action + ' 所有来源失败，工具正常返回', [
      { action, result: { value: { sources: [{ state: 'failed', fresh: false }], complete: false, fresh: false, total: null,
        ...(action === 'task_list' ? { tasks: [] } : { events: [], ...(action === 'calendar_busy' ? { busy: [] } : {}) }) } } },
    ]]),
    ['查询失败后只有进度、记忆和静态资源读取成功', [failedQuery,
      { tool: 'pa24_run', action: 'progress', result: { value: { stage: '查询' } } },
      { tool: 'pa24_memory', action: 'search', result: { value: { facts: [] } } },
      { action: 'skill_resource', result: { value: { content: '格式' } } }]],
    ['查询返回拒绝，未执行业务', [{ action: 'task_list', result: { value: { status: 'rejected', businessExecuted: false } } }]],
  ])('%s：模型正常结束并保存失败说明，详情和补投都不认定业务成功', async (_, calls) => {
    const { f, row, runId, inspect } = await resultOf('completed', calls, '未能查到到期待办，请稍后再试。');
    const before = carried(f);
    expect.soft((await inspect()).deliveries[0].businessConfirmed).toBe(false);
    await expect(retry(f, runId, row.id)).rejects.toThrow('业务成功');
    await f.rt.sendOutbox();
    expect(await rowOf(f, row.id)).toMatchObject({ status: 'failed', attempts: 3 });
    expect(carried(f)).toBe(before);
  });

  it.each(['task_list', 'calendar_create'])('同一交办旧的成功写入不能替本轮失败的 %s 作证', async action => {
    const { f, row, runId, workId, inspect } = await resultOf('completed', [{ ...failedQuery, action }], '本次执行失败。');
    const id = 'prior:' + workId;
    await f.rt.repos.operations.begin({ id, workItemId: workId, action: 'calendar.create', params: {} });
    await f.rt.repos.operations.update(id, { status: 'succeeded', receipt: { eventId: 'prior' } });
    await f.rows('update pa24.action_operation set created_at = $1 where id = $2', [new Date(0), id]);
    expect.soft((await inspect()).deliveries[0].businessConfirmed).toBe(false);
    await expect(retry(f, runId, row.id)).rejects.toThrow('业务成功');
    expect(await rowOf(f, row.id)).toMatchObject({ status: 'failed', attempts: 3 });
  });

  const emptyList = { value: { tasks: [], sources: [{ state: 'complete', fresh: true }], complete: true, fresh: true, total: 0 } };
  const rejectedList = { value: { action: 'task_list', status: 'rejected', businessExecuted: false, reason: '待办状态筛选无效' } };
  const query = { action: 'task_list', sourceId: 'team', status: 'open' };
  it.each([
    ['重试的参数键序改变', { input: { status: 'open', sourceId: 'team', action: 'task_list' }, result: failedQuery.result }],
    ['纠正未执行业务的参数拒绝', { input: { ...query, status: 'incomplete' }, result: rejectedList }],
  ])('%s，同一毫秒内成功的原查询可补投', async (_, first) => {
    const { f, row, runId, inspect } = await resultOf('completed', [first, { input: query, result: emptyList }]);
    await f.rows('update pa24.skill_run_call set created_at = $1 where run_id = $2', [new Date(0), runId]);
    expect.soft((await inspect()).deliveries[0].businessConfirmed).toBe(true);
    await retry(f, runId, row.id);
    expect(await rowOf(f, row.id)).toMatchObject({ status: 'pending' });
  });

  const filtered = { ...query, channel: 'feishu', role: 'responsible', deadline: 'today', offset: 0, limit: 50 };
  it.each([
    { role: 'following' }, { deadline: 'overdue' }, { offset: 50 }, { limit: 20 }, { channel: 'wecom' },
  ])('纠正无效状态时更换其他有效筛选或分页 %j，不能补投', async changes => {
    const { f, row, runId, inspect } = await resultOf('completed', [
      { input: { ...filtered, status: 'incomplete' }, result: rejectedList },
      { input: { ...filtered, ...changes }, result: emptyList },
    ]);
    expect.soft((await inspect()).deliveries[0].businessConfirmed).toBe(false);
    await expect(retry(f, runId, row.id)).rejects.toThrow('业务成功');
  });

  it.each([{ role: 'invalid' }, { deadline: 'invalid' }, { offset: -1 }, { limit: 201 }, { channel: 'invalid' }])('只纠正无效筛选或分页 %j，可补投', async changes => {
    const { f, row, runId, inspect } = await resultOf('completed', [
      { input: { ...filtered, ...changes }, result: rejectedList }, { input: filtered, result: emptyList },
    ]);
    expect((await inspect()).deliveries[0].businessConfirmed).toBe(true);
    await retry(f, runId, row.id);
    expect(await rowOf(f, row.id)).toMatchObject({ status: 'pending' });
  });

  it.each([
    ['同毫秒内最后一次查询失败', { input: query, result: emptyList }, { input: query, result: failedQuery.result }],
    ['参数纠正后换了来源', { input: { ...query, status: 'incomplete' }, result: rejectedList }, { input: { ...query, sourceId: 'other' }, result: emptyList }],
  ])('%s，不能补投', async (_, first, last) => {
    const { f, row, runId, inspect } = await resultOf('completed', [first, last]);
    await f.rows('update pa24.skill_run_call set created_at = $1 where run_id = $2', [new Date(0), runId]);
    expect.soft((await inspect()).deliveries[0].businessConfirmed).toBe(false);
    await expect(retry(f, runId, row.id)).rejects.toThrow('业务成功');
  });

  it('业务查询失败后重试成功，原结果可补投一次', async () => {
    const { f, row, runId, inspect } = await resultOf('completed', [failedQuery, {
      action: 'task_list', result: { value: { tasks: [], sources: [{ state: 'complete', fresh: true }], complete: true, fresh: true, total: 0 } },
    }]);
    const before = carried(f);
    expect((await inspect()).deliveries[0].businessConfirmed).toBe(true);
    await retry(f, runId, row.id);
    await f.rt.sendOutbox();
    expect(carried(f) - before).toBe(1);
  });

  it('工具报错后核实原写入成功才可补投，未结写入仍不补投', async () => {
    const { f, row, runId, workId, inspect } = await resultOf('completed', [
      { action: 'calendar_create', result: { isError: true, error: { message: '写入回执未能保存' } },
        stage: async (f, workId, runId) => {
          const run = await f.rt.repos.skillRuns.get(runId);
          for (const owner of [workId, run.session_id]) {
            await f.rt.repos.operations.begin({ id: 'create:' + owner, workItemId: owner, action: 'calendar.create', params: {} });
          }
        } },
    ]);
    const before = carried(f), fingerprint = await fingerprintOf(f, row.id);
    expect((await inspect()).deliveries[0].businessConfirmed).toBe(false);
    const run = await f.rt.repos.skillRuns.get(runId);
    for (const owner of [workId, run.session_id]) {
      const id = 'create:' + owner;
      for (const patch of [{ status: 'unknown' }, { status: 'running' }, { status: 'failed', receipt: { _externalResult: {} } }]) {
        await f.rt.repos.operations.update(id, patch);
        expect((await inspect()).deliveries[0].businessConfirmed).toBe(false);
        await expect(change(f, { op: 'retry', runId, outboxId: row.id, fingerprint, businessConfirmed: true })).rejects.toThrow('业务成功');
        expect(await rowOf(f, row.id)).toMatchObject({ status: 'failed', attempts: 3 });
      }
      await f.rt.repos.operations.update(id, { status: 'succeeded', receipt: { eventId: 'event' } });
    }
    expect((await inspect()).deliveries[0].businessConfirmed).toBe(true);
    expect(carried(f)).toBe(before);
    await retry(f, runId, row.id);
    await f.rt.sendOutbox();
    expect(carried(f) - before).toBe(1);
    expect(await f.larkCalls()).toEqual([]);
  });

  it('结果行归属该次运行：同样可以补投，渠道接纳 1 次', async () => {
    const { f, row, runId, inspect, listed } = await resultOf('completed');
    const before = carried(f);
    for (const outcome of [{ status: 'unknown' }, { status: 'failed', messageId: 'accepted' }, { status: 'limited', acceptance: { basis: 'owner_visible' } }]) {
      await deliveredAs(f, row.id, outcome);
      const detail = await inspect();
      expect(detail.run.delivery_status).toBe(outcome.status);
      expect(detail.deliveries[0].deliveries[0]).toMatchObject({ outbox_id: row.id, fingerprint: await fingerprintOf(f, row.id) });
      await expect(retry(f, runId, row.id)).rejects.toThrow('只有明确未发送');
    }
    await deliveredAs(f, row.id, { status: 'failed', attempts: 3 });
    expect(await listed('failed')).toMatchObject([{ id: runId }]);
    const [target] = (await inspect()).deliveries[0].deliveries;
    expect(target.outbox).toMatchObject({ target: 'owner', channel: 'feishu', status: 'failed' });
    await f.rows("update pa24.outbox set target = 'other' where id = $1", [row.id]);
    expect((await inspect()).deliveries).toEqual([]);
    await expect(retry(f, runId, row.id)).rejects.toThrow('不属于');
    await f.rows("update pa24.outbox set target = 'owner' where id = $1", [row.id]);
    expect(carried(f)).toBe(before);
    await change(f, { op: 'retry', runId, outboxId: target.outbox_id, fingerprint: target.fingerprint });
    await f.rt.sendOutbox();

    expect(carried(f) - before).toBe(1);
    expect((await inspect()).run.delivery_status).toBe('sent');
    expect(await listed('sent')).toMatchObject([{ id: runId }]);
    expect(await f.larkCalls()).toEqual([]);
  });
});

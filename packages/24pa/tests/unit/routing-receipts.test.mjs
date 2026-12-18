import { seedReminderOccurrence } from '../helpers/historical-ledger.mjs';
import { afterEach, describe, expect, it } from 'vitest';
import { action } from '../../lib/panel.js';
import { eventFingerprint } from '../../lib/util.js';
import { QUOTE_A as A, routingFixture, ownerMessage, until, leadTurn, EVENT_E } from '../helpers/routing-runtime.mjs';

// #352: what comes of a platform write the ledger has no answer for. The platform may hold the object while the
// answer is still on its way, or lost with the process that asked. Nothing is ever asked for twice: the original
// operation is read back by its own record — what it asked, whose it was, where it was going — and only what that
// proves is repaired, on the original operation. What it does not prove stays unknown and is said.

const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

const CALENDAR = { domain: 'calendar', platform: 'feishu', purpose: 'personal', ownerId: 'owner', resourceKind: 'calendar', filter: 'all', access: 'readwrite', enabled: true };
const TODO = { id: 'todo-main', domain: 'todo', platform: 'feishu', name: '我的待办', purpose: 'personal', ownerId: 'owner', resourceKind: 'tasklist', resourceId: 'list',
  filter: 'all', access: 'readwrite', enabled: true };
const SOURCES = { version: 1, entries: [
  { ...CALENDAR, id: 'cal-personal', name: '个人日历', resourceId: 'cal_personal' },
  { ...CALENDAR, id: 'cal-team', name: '团队日历', purpose: 'company', resourceId: 'cal_team' },
  TODO,
], defaults: { calendar: 'cal-personal', todo: 'todo-main' }, mappings: [], meetingDurationMinutes: null };
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + 86400000));
const at = time => new Date(`${DAY}T${time}+08:00`).toISOString();
const CREATE = { summary: '复盘会', start: `${DAY}T15:00:00+08:00`, end: `${DAY}T16:00:00+08:00` };
const ok = result => {
  expect(result.isError, JSON.stringify(result)).not.toBe(true);
  expect(result.value?.error, JSON.stringify(result)).toBeUndefined();
  return result.value;
};
const WRITE = '在团队日历上建一个复盘会', WITHDRAW = '撤回「建复盘会」的授权';
/** One calendar item of the owner's message, accepted with the calendar write on the team calendar, its Worker running. */
async function granted(options = {}) {
  const f = await routingFixture({ router: true, stubLark: true, cliTimeoutMs: 20000, config: { sources: SOURCES }, ...options }); cleanup.push(() => f.cleanup());
  await ownerMessage(f, EVENT_E, `查一下明天下午的日程，${WRITE}，再列出今天到期的待办`);
  const { call } = await leadTurn(f, 1, EVENT_E);
  ok(await call('pa24_route', { items: [{ quote: A, role: 'calendar', title: '日程查询' }, { quote: WRITE, role: 'calendar', title: '建复盘会' }, { quote: '列出今天到期的待办', role: 'tasks', title: '待办清单' }] }));
  const decided = ok(await call('pa24_route', { decisions: [{ quote: WRITE, line: '建复盘会', writes: [{ domain: 'calendar', quote: WRITE }], targets: { calendar: 'cal-team' } }] })).results[0];
  expect(decided.outcome, JSON.stringify(decided)).toBe('accepted');
  await until(() => f.launches() === 1, 'the Worker to be started');
  f.endTurn(1, [EVENT_E], '已经安排好了。');
  return { f, workId: decided.workId, worker: f.agents.get(decided.workId) };
}
const operations = (f, workId) => f.rows('select id, action, status, error, receipt from pa24.action_operation where work_item_id = $1 order by created_at, id', [workId]);
/** The creates the platform was asked for, whoever asked. */
const createCalls = async f => (await f.larkCalls()).filter(call => call.args[0] === 'calendar' && call.args[1] === 'events' && call.args[2] === 'create');
const listCalls = async f => (await f.larkCalls()).filter(call => call.args[1] === 'instance_view');
const runs = async (f, workId) => (await f.rows('select count(*) as n from pa24.worker_run where work_item_id = $1', [workId]))[0].n;
/** Result notifications queued for the item's owner: a repair is not a completion and sends none. */
const resultMessages = async (f, workId) => (await f.rows('select count(*) as n from pa24.outbox where dedup_key like $1', [`workitem:${workId}:%`]))[0].n;
/** The business record that goes with a calendar write: where the team calendar's one event is. */
const businessRecord = async f => (await f.rows('select locator from pa24.source_membership where source_id = $1', ['cal-team'])).map(row => typeof row.locator === 'string' ? JSON.parse(row.locator) : row.locator);
const lead = f => f.agents.get(f.access());
/** Waits in real time: the stub platform is a process of its own. */
async function soon(check, what) {
  for (let waited = 0; waited < 10000; waited += 40) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw new Error(`timed out waiting for ${what}`);
}
const workerOf = (f, workId) => f.agents.get(workId);
const stop = async (f, workId) => f.rt.workControls.tool({ action: 'stop', workId }, lead(f));

describe('同一运行内：首笔写入平台已收下，回执迟到', () => {
  it('撤权前写入 1 次、回执未到；主人撤权；同一运行再向原获准目标写——拒绝。回执到了：只补记原操作，平台累计仍是 1 次', async () => {
    const { f, workId, worker } = await granted();
    await f.larkNext({ holdNext: { command: 'calendar.events.create' } });
    const first = f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, worker);
    await soon(async () => { try { return (await createCalls(f)).length === 1 && (await f.platformEvents()).length === 1; } catch { return false; } }, 'the platform to hold the event and the answer');
    const { call } = await ownerSays(f, `${WITHDRAW}，先别动我的日历`);
    ok(await call('pa24_route', { revokes: [{ quote: WITHDRAW, workId }] }));

    const second = await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE, summary: '第二次复盘会', sourceId: 'cal-team' }, worker);

    expect(second).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'calendar_create' });
    expect(await createCalls(f)).toHaveLength(1);
    f.releaseLark();
    const done = await first;
    expect(done.status).not.toBe('rejected');
    expect((await operations(f, workId)).map(row => [row.id, row.action, row.status])).toEqual([[expect.stringMatching(/^source-calendar:create:/), 'calendar.create', 'succeeded']]);
    expect(await createCalls(f)).toHaveLength(1);
    expect(await f.platformEvents()).toHaveLength(1);
    // The run and the item are where they were: the answer changed neither.
    expect(await f.rows('select status, mandate_state from pa24.work_item where id = $1', [workId])).toEqual([{ status: 'running', mandate_state: 'revoked' }]);
    expect(await runs(f, workId)).toBe(1);
    expect(await resultMessages(f, workId)).toBe(0);
  });

  it('主人主动停止之后回执才到：只补记原操作和原运行；交办保持停止，不新开运行、不发通知', async () => {
    const { f, workId, worker } = await granted();
    await f.larkNext({ holdNext: { command: 'calendar.events.create' } });
    const first = f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, worker);
    await soon(async () => { try { return (await createCalls(f)).length === 1 && (await f.platformEvents()).length === 1; } catch { return false; } }, 'the platform to hold the event and the answer');

    await stop(f, workId);
    expect(await f.rows('select status from pa24.work_item where id = $1', [workId])).toEqual([{ status: 'stopped' }]);
    f.releaseLark();
    await first.catch(() => {});

    expect((await operations(f, workId)).map(row => [row.action, row.status])).toEqual([['calendar.create', 'succeeded']]);
    expect(await createCalls(f)).toHaveLength(1);
    expect(await f.rows('select status from pa24.work_item where id = $1', [workId])).toEqual([{ status: 'stopped' }]);
    expect(await runs(f, workId)).toBe(1);
    expect(await resultMessages(f, workId)).toBe(0);
  });

  it('平台的答复还在路上：这一轮不核对、不下结论，也不在原操作上留痕；等它自己的答复', async () => {
    const { f, workId, worker } = await granted();
    await f.larkNext({ holdNext: { command: 'calendar.events.create' } });
    const first = f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, worker);
    await soon(async () => { try { return (await createCalls(f)).length === 1; } catch { return false; } }, 'the platform to be asked');
    await until(async () => (await operations(f, workId))[0]?.status === 'running', 'the operation to be claimed');
    const reads = (await listCalls(f)).length;

    // A look now would find the question on the platform, not the answer to it.
    const checks = await f.rt.operationReceipts.recheck(workId);

    expect(checks).toEqual([{ operationId: expect.any(String), action: 'calendar.create', outcome: 'unresolved', status: 'running', target: '团队日历（cal-team）',
      reason: expect.stringContaining('还在路上') }]);
    expect((await listCalls(f)).length).toBe(reads);
    expect((await operations(f, workId))[0].receipt?._check).toBeUndefined();

    f.releaseLark();
    await first;
    expect((await operations(f, workId)).map(row => row.status)).toEqual(['succeeded']);
    expect(await createCalls(f)).toHaveLength(1);
  });
});

async function ownerSays(f, text) {
  await ownerMessage(f, 'om_withdraw', text);
  return leadTurn(f, 2, 'om_withdraw');
}

describe('平台写了 1 次，本地回执丢了', () => {
  /** The owner's write reaches the platform; the answer is lost with the CLI that asked. */
  async function lost() {
    const context = await granted();
    await context.f.larkNext({ loseNext: { command: 'calendar.events.create' } });
    await expect(context.f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, context.worker)).rejects.toThrow();
    const [row] = await operations(context.f, context.workId);
    expect(row.status).toBe('unknown');
    return { ...context, operationId: row.id };
  }

  it('面板「现在核对」只读回当前交办的未结操作，拒绝旧工作区、旧修订与缺失接纳凭据', async () => {
    const { f, workId, operationId } = await lost();
    const workspaceBinding = f.rt.workspaceBinding, reads = (await listCalls(f)).length;
    const inspected = await f.rt.runHistory.work({ workId, workspaceBinding });
    const payload = { type: 'work.recheck', workId, workspaceBinding, expectedRevision: inspected.work.revision };
    expect(inspected.unsettled).toMatchObject([{ operationId, target: '团队日历（cal-team）' }]);
    await expect(action(f.rt, { ...payload, workspaceBinding: 'previous' }, f.rt)).rejects.toThrow('工作区');
    await expect(action(f.rt, { ...payload, expectedRevision: inspected.work.revision + 1 }, f.rt)).rejects.toThrow('交办');
    await expect(action(f.rt, { ...payload, workId: 'missing' }, f.rt)).rejects.toThrow('交办');
    await f.rows("update pa24.work_item set decision_id = 'wrong' where id = $1", [workId]);
    await expect(action(f.rt, payload, f.rt)).rejects.toThrow('接纳');
    await f.rows('update pa24.work_item set decision_id = $2 where id = $1', [workId, inspected.work.decision_id]);
    expect(await listCalls(f)).toHaveLength(reads);

    expect(await action(f.rt, payload, f.rt)).toMatchObject({ workspaceBinding, checks: [{ operationId, outcome: 'settled' }] });
    expect((await f.rt.runHistory.work({ workId, workspaceBinding })).unsettled).toEqual([]);
    expect((await action(f.rt, payload, f.rt)).checks).toEqual([]);
    expect(await operations(f, workId)).toMatchObject([{ id: operationId, status: 'succeeded' }]);
    expect(await businessRecord(f)).toHaveLength(1);
    expect(await createCalls(f)).toHaveLength(1);
    expect(await runs(f, workId)).toBe(1);
    expect(await resultMessages(f, workId)).toBe(0);
  });

  it('重启后沿原操作读回平台上唯一对应的日程：只补记原操作与对应业务记录；不换操作号、不新开运行、新增写入 0、成功通知 0', async () => {
    const { f, workId, operationId } = await lost();

    await f.restart();

    const [row] = await operations(f, workId);
    expect(row).toMatchObject({ id: operationId, action: 'calendar.create', status: 'succeeded', error: null,
      receipt: expect.objectContaining({ eventId: expect.stringMatching(/^evtstub-/), settledBy: 'found', sourceId: 'cal-team' }) });
    // How it was proven stays with the operation once it is repaired: the object found to be its own, and when.
    expect(row.receipt._reconciled).toMatchObject({ by: 'unique_object', eventId: row.receipt.eventId });
    expect(await businessRecord(f)).toEqual([expect.objectContaining({ eventId: row.receipt.eventId, calendarId: 'cal_team' })]);
    expect(await operations(f, workId)).toHaveLength(1);
    expect(await createCalls(f)).toHaveLength(1);
    expect(await f.platformEvents()).toHaveLength(1);
    expect(await runs(f, workId)).toBe(1);
    expect(await resultMessages(f, workId)).toBe(0);
  });

  it('主人已停止的交办：重启后同样补记原操作，交办不复活、不新开运行、不发通知', async () => {
    const { f, workId, operationId } = await lost();
    await stop(f, workId);

    await f.restart();

    expect((await operations(f, workId)).map(row => [row.id, row.status])).toEqual([[operationId, 'succeeded']]);
    expect(await f.rows('select status from pa24.work_item where id = $1', [workId])).toEqual([{ status: 'stopped' }]);
    expect(await createCalls(f)).toHaveLength(1);
    expect(await runs(f, workId)).toBe(1);
    expect(await resultMessages(f, workId)).toBe(0);
  });

  it.each(['neither', 'first', 'second'])('两笔未决创建只有一个平台日程，只有留存原答复的操作可以查实（%s）', async evidence => {
    const { f, workId, operationId } = await lost();
    const operations = f.rt.repos.operations;
    const first = await operations.get(operationId);
    const otherId = 'other-calendar-creation';
    const [event] = await f.platformEvents();
    expect(event.event_id).toBeTruthy();
    await operations.begin({ id: otherId, workItemId: workId, action: first.action, params: first.params });
    await operations.update(otherId, { status: 'unknown' });
    if (evidence !== 'neither') await operations.update(evidence === 'first' ? operationId : otherId,
      { status: 'unknown', receipt: { _externalResult: { data: { event } } } });

    await f.rt.operationReceipts.recheck(workId);
    await f.rt.operationReceipts.recheck(workId);
    expect((await operations.get(operationId)).status).toBe(evidence === 'first' ? 'succeeded' : 'unknown');
    expect((await operations.get(otherId)).status).toBe(evidence === 'second' ? 'succeeded' : 'unknown');
    expect(await createCalls(f)).toHaveLength(1);
    expect(await resultMessages(f, workId)).toBe(0);
  });

  it('平台上没有对应的日程：保留未知，列出原操作及目标；新增写入 0，成功通知 0', async () => {
    const { f, workId } = await granted();
    // The platform did not write: it answered with nothing usable.
    await f.larkNext({ failNext: { command: 'calendar.create_unknown' } });
    await expect(f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, workerOf(f, workId))).rejects.toThrow();
    const [asked] = await operations(f, workId);
    expect(asked.status).toBe('unknown');

    await f.restart();
    const checks = await f.rt.operationReceipts.recheck(workId);

    expect(checks).toEqual([{ operationId: asked.id, action: 'calendar.create', outcome: 'unresolved', status: 'unknown', target: '团队日历（cal-team）', reason: expect.stringContaining('没有找到') }]);
    expect((await operations(f, workId)).map(row => row.status)).toEqual(['unknown']);
    expect(await createCalls(f)).toHaveLength(1);
    expect(await resultMessages(f, workId)).toBe(0);
  });

  it('平台上有两个一样的日程，无法唯一对应：保留未知并说明', async () => {
    const { f, workId } = await granted();
    await f.larkNext({ failNext: { command: 'calendar.create_unknown' } });
    await expect(f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, workerOf(f, workId))).rejects.toThrow();
    await f.seedEvents([{ event_id: 'same-1', calendar_id: 'cal_team', summary: '复盘会', start: at('15:00'), end: at('16:00'), timezone: 'Asia/Shanghai', status: 'active' },
      { event_id: 'same-2', calendar_id: 'cal_team', summary: '复盘会', start: at('15:00'), end: at('16:00'), timezone: 'Asia/Shanghai', status: 'active' }]);

    const checks = await f.rt.operationReceipts.recheck(workId);

    expect(checks[0]).toMatchObject({ outcome: 'unresolved', reason: expect.stringContaining('2 个') });
    expect((await operations(f, workId)).map(row => row.status)).toEqual(['unknown']);
    expect(await createCalls(f)).toHaveLength(1);
  });

  it('平台上的日程不是主人组织的：不算主人的原操作，保留未知', async () => {
    const { f, workId } = await granted();
    await f.larkNext({ failNext: { command: 'calendar.create_unknown' } });
    await expect(f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, workerOf(f, workId))).rejects.toThrow();
    await f.seedEvents([{ event_id: 'theirs', calendar_id: 'cal_team', summary: '复盘会', start: at('15:00'), end: at('16:00'), timezone: 'Asia/Shanghai', status: 'active', organizer: 'ou_someone_else' }]);

    const checks = await f.rt.operationReceipts.recheck(workId);

    expect(checks[0]).toMatchObject({ outcome: 'unresolved', reason: expect.stringContaining('没有找到') });
    expect((await operations(f, workId)).map(row => row.status)).toEqual(['unknown']);
  });

  // A lost write is proven by one event that is exactly what it asked for. Each of these looks like it and is not it.
  it.each([
    ['开始时间不同', { start: at('15:30') }],
    ['结束时间不同', { end: at('17:00') }],
    ['主题不同', { summary: '周会' }],
    ['已经取消', { status: 'canceled' }],
  ])('平台上有相像的日程，但%s：不是这次创建的证据，保留未知', async (difference, change) => {
    const { f, workId } = await granted();
    await f.larkNext({ failNext: { command: 'calendar.create_unknown' } });
    await expect(f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, workerOf(f, workId))).rejects.toThrow();
    await f.seedEvents([{ event_id: 'alike', calendar_id: 'cal_team', summary: '复盘会', start: at('15:00'), end: at('16:00'), timezone: 'Asia/Shanghai', status: 'active', ...change }]);

    const checks = await f.rt.operationReceipts.recheck(workId);

    expect(checks[0]).toMatchObject({ outcome: 'unresolved', reason: expect.stringContaining('没有找到') });
    expect((await operations(f, workId)).map(row => row.status)).toEqual(['unknown']);
    expect(await createCalls(f)).toHaveLength(1);
  });

  it('平台上的日程没有读全：无法证实，保留未知并说明——哪怕那里正有它要找的那一个', async () => {
    const { f, workId } = await granted();
    await f.larkNext({ failNext: { command: 'calendar.create_unknown' } });
    await expect(f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, workerOf(f, workId))).rejects.toThrow();
    await f.seedEvents([{ event_id: 'exactly-it', calendar_id: 'cal_team', summary: '复盘会', start: at('15:00'), end: at('16:00'), timezone: 'Asia/Shanghai', status: 'active' }]);
    // The calendar's read fails this once, as a platform that answers only part of a request does.
    await f.larkNext({ failNext: { command: 'calendar.agenda' } });

    const checks = await f.rt.operationReceipts.recheck(workId);

    expect(checks[0]).toMatchObject({ outcome: 'unresolved', reason: expect.stringContaining('没有读全') });
    expect((await operations(f, workId)).map(row => row.status)).toEqual(['unknown']);
    expect(await createCalls(f)).toHaveLength(1);
  });

  it('不经入口接纳的旧交办：它的原操作不在这里核对，保留它一直有的规则', async () => {
    const { f } = await granted();
    // A direct item, as the compatibility tool makes one: no decision, no authorization.
    const id = 'pa24-work-calendar-legacy-0001';
    await f.rt.repos.workItems.insert({ id, title: '旧交办', role: 'calendar', instruction: '建一个复盘会', origin: 'feishu', parent_session_id: f.access(), child_session_id: id,
      delivery: 'feishu:owner', status: 'running', completion_criteria: '', acceptance_required: false,
      owner_input: { kind: 'feishu', sourceId: 'om_old', messages: [{ id: 'om_old', text: '建一个复盘会' }] } });
    const target = { sourceId: 'cal-team', domain: 'calendar', platform: 'feishu', identityKey: 'as-it-was', resource: { id: 'cal_team', kind: 'calendar' }, registrationRevision: 1, scopeHash: 'as-it-was' };
    await f.rt.repos.operations.begin({ id: 'source-calendar:create:legacy:1', workItemId: id, action: 'calendar.create', params: { sourceContract: 1, kind: 'create', sourceName: '团队日历', sourceTarget: target, ...CREATE } });
    await f.rt.repos.operations.update('source-calendar:create:legacy:1', { status: 'unknown', receipt: {} });
    await f.seedEvents([{ event_id: 'exactly-it', calendar_id: 'cal_team', summary: '复盘会', start: at('15:00'), end: at('16:00'), timezone: 'Asia/Shanghai', status: 'active' }]);
    const lists = (await listCalls(f)).length;

    expect(await f.rt.operationReceipts.recheck(id)).toEqual([]);

    expect((await operations(f, id)).map(row => row.status)).toEqual(['unknown']);
    expect(await listCalls(f)).toHaveLength(lists);
  });

  it('原操作已经办结：补记什么都不做，回执原样', async () => {
    const { f, workId } = await granted();
    expect((await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, workerOf(f, workId))).status).not.toBe('rejected');
    const [done] = await operations(f, workId);

    // Its own answer got there first; the look that was going to repair it finds it done.
    const outcome = await f.rt.workspaceSources.calendarWrites.completeWrite(await f.rt.repos.operations.get(done.id), { eventId: done.receipt.eventId, by: 'found' });

    expect(outcome).toMatchObject({ operationId: done.id, reused: true });
    expect(JSON.stringify((await operations(f, workId))[0].receipt)).toBe(JSON.stringify(done.receipt));
    expect(await createCalls(f)).toHaveLength(1);
  });

  it('平台已答复、账本没存下最终回执：按存下的答复补记，不再写、也不靠列表去找', async () => {
    const { f, workId } = await granted();
    expect((await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, workerOf(f, workId))).status).not.toBe('rejected');
    const [done] = await operations(f, workId);
    // What the ledger keeps when the answer arrives but the repair after it does not: the platform's answer
    // alone, exactly as it was heard (a completed operation's receipt does not carry it any more).
    await f.rt.repos.operations.update(done.id, { status: 'unknown', receipt: { _externalResult: { data: { event: { event_id: done.receipt.eventId, url: done.receipt.url, summary: done.receipt.summary } } },
      _externalAcceptedAt: done.receipt.acceptedAt ?? new Date().toISOString() } });
    const lists = (await listCalls(f)).length;

    const checks = await f.rt.operationReceipts.recheck(workId);

    expect(checks).toEqual([{ operationId: done.id, action: 'calendar.create', target: '团队日历（cal-team）', outcome: 'settled', by: 'returned', eventId: done.receipt.eventId }]);
    expect((await operations(f, workId))[0]).toMatchObject({ id: done.id, status: 'succeeded', receipt: expect.objectContaining({ eventId: done.receipt.eventId, settledBy: 'returned' }) });
    expect(await createCalls(f)).toHaveLength(1);
    expect(await listCalls(f)).toHaveLength(lists);
  });

  it('取消日程的原操作缺少冻结身份：保留原状并说明，由主人人工核对', async () => {
    const { f, workId } = await granted();
    await f.rt.repos.operations.begin({ id: 'source-calendar:cancel:fixture:1', workItemId: workId, action: 'calendar.cancel',
      params: { sourceContract: 1, kind: 'cancel', eventId: 'evtstub-9_0', sourceName: '团队日历', sourceId: 'cal-team', sourceTarget: { platform: 'feishu', sourceId: 'cal-team', resource: { id: 'cal_team' } } } });
    await f.rt.repos.operations.claim('source-calendar:cancel:fixture:1');

    const checks = await f.rt.operationReceipts.recheck(workId);

    expect(checks[0]).toMatchObject({ operationId: 'source-calendar:cancel:fixture:1', action: 'calendar.cancel', outcome: 'unresolved', status: 'running', target: '团队日历（cal-team）', reason: expect.stringContaining('不自动核对') });
    expect((await operations(f, workId)).map(row => [row.action, row.status])).toEqual([['calendar.cancel', 'running']]);
    expect(await createCalls(f)).toHaveLength(0);
  });

  it('运行详情里列出未结的原操作、它的目标和上一次核对的结论；证实了的不再列', async () => {
    const { f, workId, operationId } = await lost();
    await f.restart();
    const detailOf = () => f.rt.runHistory.work({ workId, workspaceBinding: f.rt.workspaceBinding });
    expect((await detailOf()).unsettled).toEqual([]);

    const open = await granted();
    await open.f.larkNext({ failNext: { command: 'calendar.create_unknown' } });
    await expect(open.f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, workerOf(open.f, open.workId))).rejects.toThrow();
    await open.f.restart();
    expect((await open.f.rt.runHistory.work({ workId: open.workId, workspaceBinding: open.f.rt.workspaceBinding })).unsettled)
      .toEqual([{ operationId: expect.any(String), action: 'calendar.create', status: 'unknown', target: '团队日历（cal-team）', checked: expect.objectContaining({ reason: expect.stringContaining('没有找到') }) }]);
    expect(operationId).toEqual(expect.any(String));
  });
});

describe('沿用原操作读回其他写入（#352）', () => {
  const todo = { sourceId: 'todo-main', summary: '交周报', due: DAY };
  const patch = { sourceId: 'cal-team', summary: '改期复盘', start: at('17:00'), end: at('18:00') };
  async function lose(f, workId, id, receipt = {}) {
    const op = await f.rt.repos.operations.get(id);
    expect(op).toMatchObject({ work_item_id: workId, status: 'succeeded' });
    await f.rt.repos.operations.update(id, { status: 'unknown', receipt, error: '丢失本地回执' });
    return op;
  }
  const writes = async f => (await f.larkCalls()).filter(c => ['create', 'patch', 'delete', 'add'].includes(c.args[2]));

  it.each([
    ['update', patch],
    ['reminders', { reminderMinutes: [20] }],
    ['cancel', {}],
  ])('日程 %s 的返回丢失，只凭原对象的实际变化补记', async (kind, args) => {
    const { f, workId } = await granted();
    const item = await f.rt.repos.workItems.get(workId);
    const { eventId } = await f.rt.workspaceSources.calendarWrites.write(item, 'create', { ...CREATE, sourceId: 'cal-team' });
    const { operationId } = await f.rt.workspaceSources.calendarWrites.write(item, kind, { ...args, sourceId: 'cal-team', eventId });
    await lose(f, workId, operationId);
    const before = await writes(f);
    expect(await f.rt.operationReceipts.recheck(workId)).toMatchObject([{ operationId, eventId, outcome: 'settled', by: 'found' }]);
    expect(await f.rt.repos.operations.get(operationId)).toMatchObject({ status: 'succeeded', receipt: { eventId, kind, settledBy: 'found' } });
    expect(await f.rt.operationReceipts.recheck(workId)).toEqual([]);
    expect(await writes(f)).toEqual(before);
    expect(await resultMessages(f, workId)).toBe(0);
  });

  it('日程改期只有标题相同，起止不匹配，保留未知。原平台回执指向其他日程也不能补记', async () => {
    const { f, workId } = await granted();
    const item = await f.rt.repos.workItems.get(workId);
    const { eventId } = await f.rt.workspaceSources.calendarWrites.write(item, 'create', { ...CREATE, sourceId: 'cal-team' });
    const { operationId } = await f.rt.workspaceSources.calendarWrites.write(item, 'update', { ...patch, eventId });
    await lose(f, workId, operationId, { _externalResult: { data: { event: { event_id: 'other' } } } });
    expect(await f.rt.operationReceipts.recheck(workId)).toMatchObject([{ outcome: 'unresolved' }]);
    await f.rt.repos.operations.update(operationId, { status: 'unknown', receipt: {} });
    await f.seedEvents([{ event_id: eventId, calendar_id: 'cal_team', summary: patch.summary, start: at('16:30'), end: at('18:00'), status: 'active' }]);
    expect(await f.rt.operationReceipts.recheck(workId)).toMatchObject([{ outcome: 'unresolved' }]);
    expect((await f.rt.repos.operations.get(operationId)).status).toBe('unknown');
  });

  it('无回执且接入身份已变，同一日历中的同名同时间对象不能补记', async () => {
    const { f, workId } = await granted();
    const item = await f.rt.repos.workItems.get(workId);
    const { operationId } = await f.rt.workspaceSources.calendarWrites.write(item, 'create', { ...CREATE, sourceId: 'cal-team' });
    await lose(f, workId, operationId);
    await f.larkNext({ appId: 'other-app' });
    const before = await listCalls(f);
    expect(await f.rt.operationReceipts.recheck(workId)).toMatchObject([{ outcome: 'unresolved' }]);
    expect(await listCalls(f)).toEqual(before);
  });

  it.each(['create', 'update', 'complete', 'assign'])('待办 %s 按原清单、负责人和操作证据读回，重启后不重写', async kind => {
    const { f, workId } = await granted();
    const item = await f.rt.repos.workItems.get(workId);
    const created = await f.rt.workspaceSources.todoWrites.write(item, 'create', todo);
    const { operationId, guid } = kind === 'create' ? created : await f.rt.workspaceSources.todoWrites.write(item, kind, {
      sourceId: todo.sourceId, guid: created.guid, ...(kind === 'assign' ? { assigneeIds: ['ou_a'], instruction: '测试指令' } : kind === 'update' ? { summary: '补交周报', due: at('18:00') } : {}),
    });
    await lose(f, workId, operationId);
    const before = await writes(f);
    await f.restart();
    expect(await f.rt.repos.operations.get(operationId)).toMatchObject({ status: 'succeeded', receipt: { guid, kind, sourceId: todo.sourceId, settledBy: 'found', _reconciled: { guid } } });
    expect(await f.rt.operationReceipts.recheck(workId)).toEqual([]);
    expect(await writes(f)).toEqual(before);
    expect(await resultMessages(f, workId)).toBe(0);
  });

  it('查不到已删待办不是删除凭证，原答复的 GUID 不符也不补记；找到真实回执才补记', async () => {
    const { f, workId } = await granted();
    const item = await f.rt.repos.workItems.get(workId);
    const { guid } = await f.rt.workspaceSources.todoWrites.write(item, 'create', todo);
    const { operationId } = await f.rt.workspaceSources.todoWrites.write(item, 'cancel', { sourceId: todo.sourceId, guid, reason: '主人取消' });
    await lose(f, workId, operationId);
    const before = await writes(f);
    expect(await f.rt.operationReceipts.recheck(workId)).toMatchObject([{ outcome: 'unresolved' }]);
    const answer = id => f.rt.repos.operations.update(operationId, { status: 'failed', receipt: { _externalResult: { guid: id, raw: {} } } });
    await answer('wrong');
    expect(await f.rt.operationReceipts.recheck(workId)).toMatchObject([{ outcome: 'unresolved' }]);
    await answer(guid);
    expect(await f.rt.operationReceipts.recheck(workId)).toMatchObject([{ outcome: 'settled', by: 'returned', guid }]);
    expect(await writes(f)).toEqual(before);
  });

  it('邀请沿原发送回执核对全部指定参会人，不补发；落后一步的未决记录不能覆盖已补的回执', async () => {
    const { f, workId } = await granted();
    const item = await f.rt.repos.workItems.get(workId);
    const { eventId, invitation } = await f.rt.workspaceSources.calendarWrites.write(item, 'create', {
      ...CREATE, sourceId: 'cal-team', attendees: ['ou_a', 'ou_b'], instruction: '邀请两位参会人',
    });
    const answer = users => ({ _externalResult: { data: { attendees: users.map(user_id => ({ user_id, type: 'user', attendee_id: user_id })) } } });
    const id = invitation.operationId;
    await lose(f, workId, id, answer(['ou_a']));
    const before = await writes(f);
    expect(await f.rt.operationReceipts.recheck(workId)).toMatchObject([{ outcome: 'unresolved' }]);
    const row = await f.rt.repos.operations.get(id);
    await f.rt.repos.operations.update(id, { status: 'unknown', receipt: answer(['ou_a', 'ou_b']) });
    expect(await f.rt.operationReceipts.recheck(workId)).toMatchObject([{ outcome: 'settled', eventId, by: 'returned' }]);
    await f.rt.repos.operations.noteCheck(row, '过期核对');
    expect(await f.rt.repos.operations.get(id)).toMatchObject({ status: 'succeeded', receipt: { eventId, attendees: ['ou_a', 'ou_b'] } });
    expect(await writes(f)).toEqual(before);
  });

  async function oldReminder(f, type, sourceId, fingerprint = 'old') {
    const reminders = f.rt.repos.reminders;
    const dueAt = new Date(Date.now() + 3600000);
    await reminders.insertRule({ id: 'old', kind: 'once', text: '旧提醒', record: {}, status: 'active', next_due_at: dueAt, time_zone: 'Asia/Shanghai',
      origin_expression: '明天', source: 'test', link_source_type: type, link_source_id: sourceId, link_fingerprint: fingerprint });
    await seedReminderOccurrence(f.rt.db, { id: 'sent', ruleId: 'old', dueAt: new Date(), status: 'sent' });
    await seedReminderOccurrence(f.rt.db, { id: 'pending', ruleId: 'old', dueAt });
  }

  const notices = f => f.rows("select dedup_key from pa24.outbox where dedup_key like 'remindsrc:%' or dedup_key like 'srccorr:%'");
  async function expectRetired(f) {
    expect(await notices(f)).toEqual([]);
    expect(await f.rt.repos.reminders.getRule('old')).toMatchObject({ status: 'stopped', next_due_at: null });
    expect(await f.rt.repos.reminders.occurrenceCounts('old')).toEqual({ sent: 1, pending: 0, canceled: 1 });
  }

  it.each(['update', 'cancel'])('核对写入时只修复日程 %s 和失效提醒，不发通知或停止会前准备', async kind => {
    const { f, workId } = await granted();
    const item = await f.rt.repos.workItems.get(workId);
    const { eventId, sourceTarget } = await f.rt.workspaceSources.calendarWrites.write(item, 'create', { ...CREATE, sourceId: 'cal-team' });
    const old = await f.rt.repos.calendar.findEvent(eventId);
    const { operationId } = await f.rt.workspaceSources.calendarWrites.write(item, kind, { ...(kind === 'update' ? patch : {}), sourceId: 'cal-team', eventId });
    await lose(f, workId, operationId);
    await f.rt.repos.calendar.upsertEvent(old);
    await oldReminder(f, 'calendar', eventId);
    for (const id of ['bound', 'legacy']) {
      await f.rt.repos.digests.insertPlan({ id, kind: 'meeting_prep', title: id, schedule_id: null, session_id: f.access(),
        schedule_spec: { eventId, eventFingerprint: 'old', ...(id === 'bound' ? { sourceTarget } : {}) },
        status: 'active', last_window: null, voice: false, skill: 'meeting-prep' });
    }
    const before = await writes(f);
    expect(await f.rt.operationReceipts.recheck(workId)).toMatchObject([{ operationId, outcome: 'settled' }]);
    expect(await f.rt.repos.calendar.findEvent(eventId)).toMatchObject(kind === 'update' ? { summary: patch.summary } : { status: 'canceled' });
    expect(await f.rt.repos.digests.activeMeetingPreps(eventId)).toHaveLength(2);
    await expectRetired(f);
    expect(await writes(f)).toEqual(before);
  });

  it.each(['complete', 'cancel'])('核对写入时只修复待办 %s 和失效提醒，不发通知', async kind => {
    const { f, workId } = await granted();
    const item = await f.rt.repos.workItems.get(workId);
    const { guid } = await f.rt.workspaceSources.todoWrites.write(item, 'create', todo);
    const old = await f.rt.repos.tasks.byGuid(guid);
    const { operationId } = await f.rt.workspaceSources.todoWrites.write(item, kind, { sourceId: todo.sourceId, guid, reason: '主人取消' });
    await lose(f, workId, operationId, kind === 'cancel' ? { _externalResult: { guid, raw: {} } } : {});
    await f.rt.repos.tasks.save(old);
    await oldReminder(f, 'task', guid);
    const before = await writes(f);
    expect(await f.rt.operationReceipts.recheck(workId)).toMatchObject([{ operationId, outcome: 'settled' }]);
    expect(await f.rt.repos.tasks.byGuid(guid)).toMatchObject({ status: kind === 'complete' ? 'completed' : 'canceled' });
    await expectRetired(f);
    expect(await writes(f)).toEqual(before);
  });

  it('普通写入仍对失效的已发和待发提醒发出更正和取消通知', async () => {
    const { f, workId } = await granted();
    const item = await f.rt.repos.workItems.get(workId);
    const { guid } = await f.rt.workspaceSources.todoWrites.write(item, 'create', todo);
    await oldReminder(f, 'task', guid);
    await f.rt.workspaceSources.todoWrites.write(item, 'complete', { sourceId: todo.sourceId, guid });
    expect(await notices(f)).toHaveLength(2);
  });

  it('核对写入时用锁内快照，排队期间已达成的待办目标不能证实本次写入', async () => {
    const { f, workId } = await granted();
    const item = await f.rt.repos.workItems.get(workId);
    const { guid } = await f.rt.workspaceSources.todoWrites.write(item, 'create', todo);
    const args = { sourceId: todo.sourceId, guid, summary: '已改标题' };
    const stale = await f.rt.workspaceSources.todos.resolve(args);
    await f.rt.workspaceSources.todoWrites.write(item, 'update', { ...args, opSuffix: 'other' });
    f.rt.workspaceSources.todos.resolve = async () => stale;
    const { operationId } = await f.rt.workspaceSources.todoWrites.write(item, 'update', args);
    const op = await lose(f, workId, operationId);
    expect(op.params.before.body.summary).toBe(args.summary);
    expect(await f.rt.operationReceipts.recheck(workId)).toMatchObject([{ operationId, outcome: 'unresolved' }]);
  });

  it('重试已失败的待办操作时不复用变化前的证据，也不再次写入已达成的目标', async () => {
    const { f, workId } = await granted();
    const item = await f.rt.repos.workItems.get(workId);
    const { guid } = await f.rt.workspaceSources.todoWrites.write(item, 'create', todo);
    const args = { sourceId: todo.sourceId, guid, summary: '已改标题' };
    const { operationId } = await f.rt.workspaceSources.todoWrites.write(item, 'update', args);
    await f.rt.repos.operations.update(operationId, { status: 'failed', receipt: {}, error: '明确失败' });
    const before = await writes(f);
    await expect(f.rt.workspaceSources.todoWrites.write(item, 'update', args)).rejects.toThrow(/待办状态已变化/);
    expect(await writes(f)).toEqual(before);
    expect(await f.rt.repos.operations.get(operationId)).toMatchObject({ status: 'failed', params: { before: { body: { summary: todo.summary } } } });
  });

  it.each([{ ...patch, summary: '最新安排' }, CREATE])('核对写入时收到较早的改期回执，不能停掉跟随后续安排「$summary」的有效提醒', async latestArgs => {
    const { f, workId } = await granted();
    const item = await f.rt.repos.workItems.get(workId);
    const { eventId } = await f.rt.workspaceSources.calendarWrites.write(item, 'create', { ...CREATE, sourceId: 'cal-team' });
    const { operationId } = await f.rt.workspaceSources.calendarWrites.write(item, 'update', { ...patch, eventId });
    await f.rt.workspaceSources.calendarWrites.write(item, 'update', { ...latestArgs, eventId, sourceId: 'cal-team' });
    const latest = await f.rt.repos.calendar.findEvent(eventId);
    await oldReminder(f, 'calendar', eventId, eventFingerprint(latest));
    await lose(f, workId, operationId, { _externalResult: { data: { event: { event_id: eventId } } } });
    expect(await f.rt.operationReceipts.recheck(workId)).toMatchObject([{ operationId, outcome: 'settled', by: 'returned' }]);
    expect(await f.rt.repos.calendar.findEvent(eventId)).toMatchObject({ summary: latestArgs.summary, start_time: latest.start_time });
    expect(await f.rt.repos.reminders.getRule('old')).toMatchObject({ status: 'active' });
    expect(await f.rt.repos.reminders.occurrenceCounts('old')).toEqual({ sent: 1, pending: 1, canceled: 0 });
    expect(await notices(f)).toEqual([]);
  });
});

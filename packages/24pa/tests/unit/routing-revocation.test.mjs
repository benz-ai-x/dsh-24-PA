import { afterEach, describe, expect, it } from 'vitest';
import { validateJsonSchemaValue, assertSupportedJsonSchema } from '@deepseek-ai/dsh-tools';
import { QUOTE_A as A, routingFixture, ownerMessage, until, leadTurn, EVENT_E } from '../helpers/routing-runtime.mjs';
import { apply } from '../../lib/tools.js';

// #352: the owner withdraws the authorization of an item the entry accepted, while its run goes on. It is a
// decision of its own on the owner's words: the item is marked withdrawn, its authorization snapshot is not
// touched, and from then on the item's business actions are refused. Nothing else about the item changes —
// what was already sent for is settled by its own receipt, and the run is not stopped.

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
const CREATE = { summary: '复盘会', start: `${DAY}T15:00:00+08:00`, end: `${DAY}T16:00:00+08:00` };
const ok = result => {
  expect(result.isError, JSON.stringify(result)).not.toBe(true);
  expect(result.value?.error, JSON.stringify(result)).toBeUndefined();
  return result.value;
};
const WRITE = '在团队日历上建一个复盘会', WITHDRAW = '撤回「建复盘会」的授权';
/** The calendar item of the owner's message, accepted with the calendar write on the team calendar, its Worker running. */
async function granted() {
  const f = await routingFixture({ router: true, stubLark: true, cliTimeoutMs: 20_000, config: { sources: SOURCES } }); cleanup.push(() => f.cleanup());
  await ownerMessage(f, EVENT_E, `查一下明天下午的日程，${WRITE}，再列出今天到期的待办`);
  const { call } = await leadTurn(f, 1, EVENT_E);
  ok(await call('pa24_route', { items: [{ quote: A, role: 'calendar', title: '日程查询' }, { quote: WRITE, role: 'calendar', title: '建复盘会' }, { quote: '列出今天到期的待办', role: 'tasks', title: '待办清单' }] }));
  const decided = ok(await call('pa24_route', { decisions: [{ quote: WRITE, line: '建复盘会', writes: [{ domain: 'calendar', quote: WRITE }], targets: { calendar: 'cal-team' } }] })).results[0];
  expect(decided.outcome, JSON.stringify(decided)).toBe('accepted');
  await until(async () => f.launches() === 1 && f.agents.has(decided.workId)
    && (await f.repos.workItems.get(decided.workId))?.status === 'running', 'the original Worker to be running');
  f.endTurn(1, [EVENT_E], '已经安排好了。');
  return { f, workId: decided.workId, worker: f.agents.get(decided.workId) };
}
/** The owner's next message, with the Lead's turn open on it. */
async function ownerSays(f, eventId, text) {
  await ownerMessage(f, eventId, text);
  return leadTurn(f, 2, eventId);
}
const decisions = (f, workId) => f.rows('select kind, reason_code, work_item_id, mandate_id, route_note from pa24.routing_decision where work_item_id = $1 order by created_at, id', [workId]);
const mandate = (f, workId) => f.rows('select snapshot from pa24.work_mandate where work_item_id = $1', [workId]);
const createdOn = async f => (await f.larkCalls()).filter(call => call.args[0] === 'calendar' && call.args[1] === 'events' && call.args[2] === 'create')
  .map(call => call.args[call.args.indexOf('--calendar-id') + 1]);

describe('主人撤回一项交办的授权，运行还在', () => {
  it('记一条撤回决定、交办标为已撤回；授权快照逐字不变，运行与交办状态不动，宿主没有被再叫', async () => {
    const { f, workId } = await granted();
    const before = await mandate(f, workId), mandateId = (await decisions(f, workId))[0].mandate_id;
    const { call } = await ownerSays(f, 'om_withdraw', `${WITHDRAW}，先别动我的日历`);

    const revoked = ok(await call('pa24_route', { revokes: [{ quote: WITHDRAW, workId }] })).revokes;

    expect(revoked).toEqual([{ quote: WITHDRAW, outcome: 'revoked', workId, decisionId: expect.any(String), decisionItemId: expect.any(String) }]);
    expect(await decisions(f, workId)).toEqual([
      { kind: 'accept', reason_code: 'accepted', work_item_id: workId, mandate_id: mandateId, route_note: null },
      { kind: 'revoke', reason_code: 'owner_revoked', work_item_id: workId, mandate_id: mandateId, route_note: WITHDRAW }]);
    expect(await f.rows('select status, mandate_state, mandate_id from pa24.work_item where id = $1', [workId])).toEqual([{ status: 'running', mandate_state: 'revoked', mandate_id: mandateId }]);
    expect(await mandate(f, workId)).toEqual(before);
    expect(f.launches()).toBe(1);
  });

  it('撤回之后：同一运行向原获准目标再发起原本允许的写入——拒绝并记录，平台新增写入 0', async () => {
    const { f, workId, worker } = await granted();
    expect(await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, worker))
      .toMatchObject({ verification: { state: 'verified' } });
    const { call } = await ownerSays(f, 'om_withdraw', `${WITHDRAW}，先别动我的日历`);
    ok(await call('pa24_route', { revokes: [{ quote: WITHDRAW, workId }] }));

    const again = await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE, summary: '第二次复盘会', sourceId: 'cal-team' }, worker);

    expect(again).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'calendar_create', allowedActions: [] });
    expect(again.reason).toContain('撤回');
    // What was asked stays on record — the action, where it was going, the grant it rested on and why not — though nothing ran.
    expect((await f.rows('select work_item_id, action, requested_domain, requested_source_id, granted, code, reason from pa24.action_refusal where work_item_id = $1', [workId])).at(-1))
      .toEqual({ work_item_id: workId, action: 'calendar_create', requested_domain: 'calendar', requested_source_id: 'cal-team',
        granted: expect.objectContaining({ name: 'calendar_create' }), code: 'revoked', reason: again.reason });
    expect(await createdOn(f)).toEqual(['cal_team']);
  });

  it('同一回合里再撤一次：返回同一条决定，不另记', async () => {
    const { f, workId } = await granted();
    const { call } = await ownerSays(f, 'om_withdraw', `${WITHDRAW}，先别动我的日历`);
    const first = ok(await call('pa24_route', { revokes: [{ quote: WITHDRAW, workId }] })).revokes[0];

    const again = ok(await call('pa24_route', { revokes: [{ quote: WITHDRAW, workId }] })).revokes[0];

    expect(again).toEqual({ quote: WITHDRAW, outcome: 'repeated', workId, decisionId: first.decisionId, decisionItemId: first.decisionItemId });
    expect((await decisions(f, workId)).map(row => row.kind)).toEqual(['accept', 'revoke']);
  });

  it('之后另一条消息再撤：已是撤回状态，返回最初那条决定，不另记', async () => {
    const { f, workId } = await granted();
    const { call } = await ownerSays(f, 'om_withdraw', `${WITHDRAW}，先别动我的日历`);
    const first = ok(await call('pa24_route', { revokes: [{ quote: WITHDRAW, workId }] })).revokes[0];
    f.endTurn(2, ['om_withdraw'], '好的，已撤回。');
    const later = await ownerSays(f, 'om_again', `再说一次，${WITHDRAW}`);

    const again = ok(await later.call('pa24_route', { revokes: [{ quote: WITHDRAW, workId }] })).revokes[0];

    expect(again).toEqual({ quote: WITHDRAW, outcome: 'repeated', workId, decisionId: first.decisionId, decisionItemId: first.decisionItemId });
    expect((await decisions(f, workId)).map(row => row.kind)).toEqual(['accept', 'revoke']);
  });

  it('运行详情里可查：授权状态、撤回决定、之后的拒绝', async () => {
    const { f, workId, worker } = await granted();
    const { call } = await ownerSays(f, 'om_withdraw', `${WITHDRAW}，先别动我的日历`);
    const revoked = ok(await call('pa24_route', { revokes: [{ quote: WITHDRAW, workId }] })).revokes[0];
    await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, worker);

    const detail = await f.rt.runHistory.work({ workId, workspaceBinding: f.rt.workspaceBinding });

    expect(detail.work).toMatchObject({ id: workId, status: 'running', mandate_id: expect.any(String), mandate_state: 'revoked' });
    // The authorization itself, as it was fixed at acceptance: untouched by the withdrawal, which only changed its state.
    expect(detail.mandate).toMatchObject({ work_item_id: workId, decision_id: expect.any(String),
      snapshot: { access: 'item', source: expect.objectContaining({ kind: 'feishu' }), capabilities: expect.arrayContaining([expect.objectContaining({ name: 'calendar_create' })]) } });
    expect(detail.decisions.map(row => [row.kind, row.id, row.route_note])).toEqual([['accept', expect.any(String), null], ['revoke', revoked.decisionId, null]]);
    expect((await f.repos.routingDecisions.aboutWork(workId)).find(row => row.id === revoked.decisionId).route_note).toBe(WITHDRAW);
    expect(detail.refusals.map(row => row.code)).toEqual(['revoked']);
  });

});

describe('不能撤回的', () => {
  it('没有这项交办', async () => {
    const { f } = await granted();
    const { call } = await ownerSays(f, 'om_withdraw', `${WITHDRAW}，先别动我的日历`);

    const refused = ok(await call('pa24_route', { revokes: [{ quote: WITHDRAW, workId: 'pa24-work-calendar-nope' }] })).revokes[0];

    expect(refused).toMatchObject({ quote: WITHDRAW, outcome: 'refused', workId: 'pa24-work-calendar-nope' });
    expect(refused.reason).toContain('没有这项交办');
  });

  it('引的那句不在主人这条消息里：拒绝，什么都不写', async () => {
    const { f, workId } = await granted();
    const { call } = await ownerSays(f, 'om_withdraw', `${WITHDRAW}，先别动我的日历`);

    const refused = ok(await call('pa24_route', { revokes: [{ quote: '把日程查询也停了', workId }] })).revokes[0];

    expect(refused).toMatchObject({ quote: '把日程查询也停了', outcome: 'refused' });
    expect(refused.reason).toContain('原话里找不到');
    expect((await decisions(f, workId)).map(row => row.kind)).toEqual(['accept']);
  });

  it('不是经分派接纳的交办：没有可撤回的授权快照，拒绝并说明', async () => {
    const { f } = await granted();
    // A direct-path item, as the compatibility tool or the panel makes one: no decision, no authorization snapshot.
    const direct = await f.rt.repos.workItems.insert({ id: 'pa24-work-calendar-direct', title: '直接分派的', role: 'calendar', instruction: '直接分派的', origin: 'feishu',
      parent_session_id: f.access(), child_session_id: 'pa24-work-calendar-direct', delivery: 'feishu:owner', completion_criteria: '', acceptance_required: false, status: 'queued' });
    const { call } = await ownerSays(f, 'om_withdraw', `${WITHDRAW}，先别动我的日历`);

    const refused = ok(await call('pa24_route', { revokes: [{ quote: WITHDRAW, workId: direct.id }] })).revokes[0];

    expect(refused).toMatchObject({ outcome: 'refused', workId: direct.id });
    expect(refused.reason).toContain('没有可撤回的授权');
    expect(await f.rows('select mandate_state from pa24.work_item where id = $1', [direct.id])).toEqual([{ mandate_state: null }]);
  });
});

describe('谁能撤回、凭什么（路由器的撤回本身）', () => {
  const wordsOf = (trigger, quote) => { const start = trigger.text.indexOf(quote); return { quote, start, end: start + quote.length }; };
  /** The owner's withdrawal has reached the entry; its turn has not dealt with it yet. */
  async function readyToRevoke() {
    const { f, workId } = await granted();
    await ownerMessage(f, 'om_withdraw', `${WITHDRAW}，先别动我的日历`);
    const trigger = await f.rt.repos.triggerEvents.byOrigin('feishu', 'om_withdraw');
    const revoke = (patch = {}) => f.rt.routingFor().router.revoke({ triggerId: trigger.id, caller: { sessionId: f.access() }, workItemId: workId, words: wordsOf(trigger, WITHDRAW), ...patch });
    return { f, workId, trigger, revoke };
  }
  const untouched = async (f, workId) => {
    expect((await decisions(f, workId)).map(row => row.kind)).toEqual(['accept']);
    expect(await f.rows('select mandate_state from pa24.work_item where id = $1', [workId])).toEqual([{ mandate_state: 'active' }]);
  };

  it('不是发起这条消息的入口会话：拒绝，什么都不写', async () => {
    const { f, workId, revoke } = await readyToRevoke();

    await expect(revoke({ caller: { sessionId: 'session-somewhere-else' } })).rejects.toThrow('不属于该事件的发起入口');

    await untouched(f, workId);
  });

  it.each([['source_identity', 'someone-else'], ['binding_generation', 'generation-next']])('授权来自另一个身份或另一代绑定（%s 不同）：拒绝，什么都不写', async (column, value) => {
    const { f, workId, trigger, revoke } = await readyToRevoke();
    await f.rows(`update pa24.trigger_event set ${column} = $1 where id = $2`, [value, trigger.id]);

    expect(await revoke()).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('另一个身份或绑定') });

    await untouched(f, workId);
  });

  it('引的话不是主人这条消息里那个位置上的原话：拒绝，什么都不写', async () => {
    const { f, workId, revoke } = await readyToRevoke();

    await expect(revoke({ words: { quote: '把日程查询也停了', start: 0, end: 6 } })).rejects.toThrow('须逐字引用');

    await untouched(f, workId);
  });

  it('交办经分派接纳、授权快照却不见了：拒绝并报告数据异常，不另记决定', async () => {
    const { f, workId, revoke } = await readyToRevoke();
    await f.rows('delete from pa24.work_mandate where work_item_id = $1', [workId]);

    expect(await revoke()).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('数据异常') });

    await untouched(f, workId);
  });

  it('事件没有登记：拒绝', async () => {
    const { f, workId, revoke } = await readyToRevoke();

    await expect(revoke({ triggerId: 'trigger-never-registered' })).rejects.toThrow('事件尚未登记');

    await untouched(f, workId);
  });
});

describe('模型看到的接口', () => {
  it('pa24_route 的参数里有 revokes：quote 与 workId 必填，缺一不合规格；说明里讲了撤回', () => {
    const definitions = new Map();
    apply({ get: () => ({ toolAuthority: { workspaceRulesSection: () => '', assertCall: async () => {} }, route: async args => args }), on: () => {}, effect: fn => fn(),
      tools: { register: definition => { definitions.set(definition.name, definition); return () => {}; } }, systemPrompt: { section: () => () => {} } });
    const route = definitions.get('pa24_route');

    expect(validateJsonSchemaValue(route.parameters, { revokes: [{ quote: WITHDRAW, workId: 'pa24-work-calendar-x' }] })).toEqual([]);
    expect(validateJsonSchemaValue(route.parameters, { revokes: [{ quote: WITHDRAW }] })).not.toEqual([]);
    expect(validateJsonSchemaValue(route.parameters, { revokes: [{ workId: 'pa24-work-calendar-x' }] })).not.toEqual([]);
    expect(() => assertSupportedJsonSchema(route.parameters)).not.toThrow();
    expect(route.description).toContain('revokes');
    expect(route.description).toContain('不停下运行');
  });
});

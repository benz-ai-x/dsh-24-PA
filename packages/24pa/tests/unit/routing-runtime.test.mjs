import { afterEach, describe, expect, it, vi } from 'vitest';
import { apply } from '../../lib/tools.js';
import { ROUTER_ENTRY_SECTION } from '../../lib/prompts.js';
import { EVENT_E as E, EVENT_F as F, OWNER_TEXT as TEXT, routingFixture, settle, submitted, ticks } from '../helpers/routing-runtime.mjs';

const cleanup = [];
afterEach(async () => { vi.useRealTimers(); for (const fn of cleanup.splice(0).reverse()) await fn(); });

async function fixture(options) {
  const f = await routingFixture(options);
  cleanup.push(() => f.cleanup());
  return f;
}

describe('隔离消息入口的开关', () => {
  it('关着（产品默认）：两条消息都立刻交给接入会话，账本里没有事件和评估——现行行为不变', async () => {
    const f = await fixture();
    await f.inject(E); await settle();
    await f.inject(F, '把本周周报发给团队'); await settle();
    expect(submitted(f.prompts)).toEqual([`feishu:${E}`, `feishu:${F}`]);
    expect(await f.rows('select id from pa24.trigger_event')).toEqual([]);
    expect(await f.rows('select id from pa24.routing_eval')).toEqual([]);
  });
});

describe('隔离消息入口打开之后', () => {
  it('第一条消息交给接入会话并开始评估；第二条照常收下但等前一回合结束才交过去', async () => {
    const f = await fixture({ router: true });
    await f.inject(E);
    await vi.waitFor(() => expect(submitted(f.prompts)).toEqual([`feishu:${E}`]));
    const [trigger] = await f.rows('select id, text from pa24.trigger_event');
    expect(trigger.id).toMatch(/^feishu:[0-9a-f-]{36}:app::om_sample_event_e$/);
    expect(trigger.text).toBe(TEXT);
    expect(await f.rows('select trigger_id, seq, status, policy_version from pa24.routing_eval')).toEqual([{ trigger_id: trigger.id, seq: 1, status: 'active', policy_version: expect.any(String) }]);
    expect(f.prompts[0]).toMatchObject({ sessionId: f.access(), mode: 'queue' });
    expect(f.prompts[0].content[0].text).toContain(TEXT);

    await f.inject(F, '把本周周报发给团队'); await settle();
    expect(submitted(f.prompts)).toEqual([`feishu:${E}`]);
    expect((await f.rows('select event_id, status from pa24.inbox order by event_id')).filter(row => row.event_id !== E)).toEqual([{ event_id: F, status: 'processing' }]);

    f.endTurn(1, [E], '已安排');
    await vi.waitFor(() => expect(submitted(f.prompts)).toEqual([`feishu:${E}`, `feishu:${F}`]));
    const events = (await f.rows('select id from pa24.trigger_event order by id')).map(row => row.id);
    expect(events).toHaveLength(2);
    expect((await f.rows('select trigger_id, status, reason from pa24.routing_eval order by seq')).map(row => [events.indexOf(row.trigger_id), row.status, row.reason]))
      .toEqual([[0, 'closed', 'answered'], [1, 'active', null]]);
    await vi.waitFor(async () => expect((await f.rows('select event_id, status from pa24.inbox order by event_id')).map(row => [row.event_id, row.status])).toEqual([[E, 'delivered'], [F, 'admitted']]));
  });

  it('普通提问：回合输出原样回复主人，评估结束，没有分派项也没有交办', async () => {
    const f = await fixture({ router: true });
    const Q = 'om_sample_question';
    await f.inject(Q, '明天下午我有什么安排');
    await vi.waitFor(() => expect(submitted(f.prompts)).toEqual([`feishu:${Q}`]));
    f.taken(1, Q);
    f.endTurn(1, [Q], '明天下午有两项日程：产品评审和客户通话。');
    await vi.waitFor(async () => expect(await f.outbox()).toEqual([{ key: `reply:${Q}:1`, text: '明天下午有两项日程：产品评审和客户通话。', target: 'owner', channel: 'feishu' }]));
    expect(await f.rows('select status, reason from pa24.routing_eval')).toEqual([{ status: 'closed', reason: 'answered' }]);
    for (const table of ['routing_item', 'routing_decision', 'work_item']) expect(await f.rows(`select 1 as row from pa24.${table}`), table).toEqual([]);
  });

  it('答复之后同一回合又并入 Worker 的结算通知：主人收到的仍是对它那条消息的答复，不是对通知的应答', async () => {
    const f = await fixture({ router: true });
    const Q = 'om_sample_question', ANSWER = '明天下午有两项日程：产品评审和客户通话。';
    await f.inject(Q, '明天下午我有什么安排');
    await vi.waitFor(() => expect(submitted(f.prompts)).toEqual([`feishu:${Q}`]));
    f.taken(1, Q);
    // The host keeps a turn open for an input queued before it ends, and the model answers that input in the
    // same turn: the turn's last words are about the notice.
    f.endTurn(1, [Q], ANSWER, ['settled', '事项已有结果，已记录并汇报。']);
    await vi.waitFor(async () => expect(await f.outbox()).toEqual([{ key: `reply:${Q}:1`, text: ANSWER, target: 'owner', channel: 'feishu' }]));
    await settle();
    expect(await f.outbox()).toHaveLength(1);
    expect(await f.rows('select status, reason from pa24.routing_eval')).toEqual([{ status: 'closed', reason: 'answered' }]);
  });

  it('结算通知在答复之前并入（工具调用之后、答复之前）：随后的答复一并作答，主人收到它', async () => {
    const f = await fixture({ router: true });
    const Q = 'om_sample_question', ANSWER = '明天下午有两项日程：产品评审和客户通话。';
    await f.inject(Q, '明天下午我有什么安排');
    await vi.waitFor(() => expect(submitted(f.prompts)).toEqual([`feishu:${Q}`]));
    f.taken(1, Q);
    f.endTurn(1, [Q], { tool: 'pa24_route' }, ['settled', ANSWER]);
    await vi.waitFor(async () => expect(await f.outbox()).toEqual([{ key: `reply:${Q}:1`, text: ANSWER, target: 'owner', channel: 'feishu' }]));
  });

  it('带着工具调用的那几句话不是答复：通知在调用之后并入，主人收到调用之后的那句', async () => {
    const f = await fixture({ router: true });
    const Q = 'om_sample_question', ANSWER = '明天下午有两项日程：产品评审和客户通话。';
    await f.inject(Q, '明天下午我有什么安排');
    await vi.waitFor(() => expect(submitted(f.prompts)).toEqual([`feishu:${Q}`]));
    f.taken(1, Q);
    f.endTurn(1, [Q], { text: '我先看一下日程。', tool: 'pa24_route' }, ['settled', ANSWER]);
    await vi.waitFor(async () => expect(await f.outbox()).toEqual([{ key: `reply:${Q}:1`, text: ANSWER, target: 'owner', channel: 'feishu' }]));
  });

  it('模型既没说话也没调用工具的那一步不算答复：通知并入之后的答复才是答复，主人收到它', async () => {
    const f = await fixture({ router: true });
    const Q = 'om_sample_question', ANSWER = '明天下午有两项日程：产品评审和客户通话。';
    await f.inject(Q, '明天下午我有什么安排');
    await vi.waitFor(() => expect(submitted(f.prompts)).toEqual([`feishu:${Q}`]));
    f.taken(1, Q);
    f.endTurn(1, [Q], { silent: true }, ['settled', ANSWER]);
    await vi.waitFor(async () => expect(await f.outbox()).toEqual([{ key: `reply:${Q}:1`, text: ANSWER, target: 'owner', channel: 'feishu' }]));
  });

  it('时限从 Lead 取走消息时开始计：到期后重排，等这一回合结束才把消息重新交给 Lead', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-09T10:00:00Z'));
    const f = await fixture({ router: true, dispatchTickMs: 20 });
    await f.inject(E);
    await vi.waitFor(() => expect(submitted(f.prompts)).toEqual([`feishu:${E}`]));
    // Still queued, and the dispatcher's poll has run: no deadline, so nothing to expire.
    vi.setSystemTime(new Date('2026-12-09T10:30:00Z'));
    await ticks();
    expect(await f.rows('select status, delivered_at, due_at from pa24.routing_eval')).toEqual([{ status: 'active', delivered_at: null, due_at: null }]);

    f.taken(1, E);
    await vi.waitFor(async () => expect((await f.rows('select delivered_at from pa24.routing_eval'))[0].delivered_at).toBeInstanceOf(Date));
    const [running] = await f.rows('select delivered_at, due_at from pa24.routing_eval');
    expect(running.due_at.getTime() - running.delivered_at.getTime()).toBe(120_000);
    vi.setSystemTime(new Date(running.due_at.getTime() - 1000));
    await ticks();
    expect(await f.rows('select status from pa24.routing_eval')).toEqual([{ status: 'active' }]);

    vi.setSystemTime(new Date(running.due_at.getTime() + 1000));
    await vi.waitFor(async () => expect(await f.rows('select status, reason from pa24.routing_eval')).toEqual([{ status: 'closed', reason: 'expired' }]));
    expect(submitted(f.prompts)).toEqual([`feishu:${E}`]);

    // The turn runs on past its time and ends with output of its own.
    f.endTurn(1, [E], '这是迟到回合的输出');
    await vi.waitFor(() => expect(submitted(f.prompts)).toEqual([`feishu:${E}`, expect.stringMatching(/^feishu-eval:eval-/)]));
    expect(await f.rows('select seq, status, reason from pa24.routing_eval order by seq')).toEqual([{ seq: 1, status: 'closed', reason: 'expired' }, { seq: 2, status: 'active', reason: null }]);
    // A late turn's output is not the owner's answer: nothing went out for it. The message is read again, and
    // that turn's output is the reply.
    expect(await f.outbox()).toEqual([]);
    f.taken(2, E);
    f.endTurn(2, [E], '明天下午有一项日程：产品评审；今天到期的待办有两项。');
    await vi.waitFor(async () => expect(await f.outbox()).toEqual([{ key: `reply:${E}:2`, text: '明天下午有一项日程：产品评审；今天到期的待办有两项。', target: 'owner', channel: 'feishu' }]));
  });

  it('到期由派发循环自己的轮询发现：不靠别的触发，到点后的下一次轮询就重排', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-09T10:00:00Z'));
    const f = await fixture({ router: true, dispatchTickMs: 20 });
    await f.inject(E);
    await vi.waitFor(() => expect(submitted(f.prompts)).toEqual([`feishu:${E}`]));
    f.taken(1, E);
    await vi.waitFor(async () => expect((await f.rows('select delivered_at from pa24.routing_eval'))[0].delivered_at).toBeInstanceOf(Date));
    vi.setSystemTime(new Date((await f.rows('select due_at from pa24.routing_eval'))[0].due_at.getTime() + 1000));
    // Nothing is called from here: the poll the dispatcher runs by itself finds it.
    await vi.waitFor(async () => expect(await f.rows('select status, reason from pa24.routing_eval')).toEqual([{ status: 'closed', reason: 'expired' }]));
    expect(submitted(f.prompts)).toEqual([`feishu:${E}`]);
  });

  it('连续到期两次后，第三次到期记 unavailable 并在原入口告诉主人原因；之后不再交给 Lead', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-09T10:00:00Z'));
    const f = await fixture({ router: true, dispatchTickMs: 20 });
    await f.inject(E);
    await vi.waitFor(() => expect(submitted(f.prompts)).toEqual([`feishu:${E}`]));
    for (const expiry of [1, 2]) {
      f.taken(expiry, E);
      await vi.waitFor(async () => expect(await f.rows('select delivered_at from pa24.routing_eval where seq = $1', [expiry])).toEqual([{ delivered_at: expect.any(Date) }]));
      vi.setSystemTime(new Date((await f.rows('select due_at from pa24.routing_eval where seq = $1', [expiry]))[0].due_at.getTime() + 1000));
      await vi.waitFor(async () => expect((await f.rows('select reason from pa24.routing_eval order by seq')).at(-1).reason, `重排 ${expiry}`).toBe('expired'));
      f.endTurn(expiry, [E], '');
      await vi.waitFor(() => expect(submitted(f.prompts)).toHaveLength(expiry + 1));
    }
    f.taken(3, E);
    await vi.waitFor(async () => expect(await f.rows('select delivered_at from pa24.routing_eval where seq = 3')).toEqual([{ delivered_at: expect.any(Date) }]));
    vi.setSystemTime(new Date((await f.rows('select due_at from pa24.routing_eval where seq = 3'))[0].due_at.getTime() + 1000));
    const [trigger] = await f.rows('select id from pa24.trigger_event');
    // The notice is the last step of the poll pass that ends the third evaluation.
    await vi.waitFor(async () => expect((await f.outbox()).filter(row => row.key.startsWith('routing-unavailable:'))).toEqual([
      { key: `routing-unavailable:${trigger.id}`, text: expect.stringContaining('待你处理'), target: 'owner', channel: 'feishu' },
    ]));
    expect(await f.rows('select status, reason from pa24.routing_eval order by seq')).toEqual([
      { status: 'closed', reason: 'expired' }, { status: 'closed', reason: 'expired' }, { status: 'closed', reason: 'evaluations_expired' },
    ]);
    f.endTurn(3, [E], '');
    await settle();
    expect(submitted(f.prompts)).toHaveLength(3);
  });

  it('未送达时重启沿原评估投递，送达后中断则共用到期次数，第三次交给主人', async () => {
    const f = await fixture({ router: true });
    await f.inject(E);
    await vi.waitFor(() => expect(f.prompts).toHaveLength(1));
    const history = () => f.rows('select id, status, reason, delivered_at from pa24.routing_eval order by seq');
    const first = await history();
    await f.reopen();
    expect(await history()).toEqual(first);
    expect(f.prompts).toHaveLength(2);
    for (const round of [1, 2, 3]) {
      f.taken(round, E);
      await vi.waitFor(async () => expect((await history()).at(-1).delivered_at).toBeInstanceOf(Date));
      await f.reopen();
    }
    expect((await history()).map(row => row.reason)).toEqual(['expired','expired','evaluations_expired']);
    expect(f.prompts).toHaveLength(4);
    expect(await f.outbox()).toEqual([expect.objectContaining({ text: expect.stringContaining('待你处理') })]);
    await f.reopen();
    expect(f.prompts).toHaveLength(4);
  });

  it('重启时宿主队列仍持有原请求，恢复收件跟踪且不重投', async () => {
    const f = await fixture({ router: true });
    await f.inject(E);
    await vi.waitFor(() => expect(f.prompts).toHaveLength(1));
    f.agents.get(f.access()).session.ownEvents = () => [{ type: 'agent/inbox/spliced', data: { target: 'queue', start: 0,
      inserted: [{ id: 'original', source: { kind: 'user', rpcId: `feishu:${E}` } }] } }];
    await f.reopen();
    expect(f.prompts).toHaveLength(1);
    f.endTurn(1, [E], '原输入的答复');
    await vi.waitFor(async () => expect(await f.outbox()).toEqual([expect.objectContaining({ text: '原输入的答复' })]));
  });

  it('宿主已经取走原请求、送达时间还没写进账本时重启，换用新评估的请求号', async () => {
    const f = await fixture({ router: true });
    await f.inject(E);
    await vi.waitFor(() => expect(f.prompts).toHaveLength(1));
    f.agents.get(f.access()).session.ownEvents = () => f.turnEvents(1, [E], '').slice(0, 2);
    await f.reopen();
    expect(submitted(f.prompts)).toEqual([`feishu:${E}`, expect.stringMatching(/^feishu-eval:eval-/)]);
    expect(await f.rows('select seq,reason from pa24.routing_eval order by seq')).toEqual([{ seq: 1, reason: 'expired' }, { seq: 2, reason: null }]);
  });

  it('明确取消的排队请求不会在启动时重新投递', async () => {
    const f = await fixture({ router: true });
    await f.inject(E);
    await vi.waitFor(() => expect(f.prompts).toHaveLength(1));
    f.agents.get(f.access()).session.ownEvents = () => [
      { type: 'agent/inbox/spliced', data: { target: 'queue', start: 0, inserted: [{ id: 'm', source: { rpcId: `feishu:${E}` } }] } },
      { type: 'agent/inbox/spliced', data: { target: 'queue', start: 0, removedCount: 1, outcome: 'canceled' } },
    ];
    await f.reopen();
    expect(f.prompts).toHaveLength(1);
    expect(await f.rows('select status from pa24.inbox')).toEqual([{ status: 'rejected' }]);
    expect(await f.outbox()).toEqual([]);
  });

  it.each([true, false])('入口 %s，主人答复确定后结算通知报错，保留原答复且不重排', async router => {
    const f = await fixture({ router });
    await f.inject(E);
    await vi.waitFor(() => expect(f.prompts).toHaveLength(1));
    const events = f.turnEvents(1, [E], '明天有会', ['settled']);
    f.rt.onSessionEvent(f.sessionOf(events), { type: 'turn/end', data: { turn: 1, reason: { kind: 'error', error: { message: '结算失败' } } } });
    await vi.waitFor(async () => expect(await f.outbox()).toEqual([expect.objectContaining({ text: '明天有会' })]));
    expect(await f.rows('select status from pa24.inbox')).toEqual([{ status: 'delivered' }]);
    expect(await f.rows('select reason from pa24.routing_eval')).toEqual(router ? [{ reason: 'answered' }] : []);
    expect(f.prompts).toHaveLength(1);
  });

  it('默认入口也按消息配对，忽略同回合后续结算通知的应答', async () => {
    const f = await fixture();
    await f.inject(E);
    await vi.waitFor(() => expect(f.prompts).toHaveLength(1));
    f.endTurn(1, [E], '明天下午开会', ['settled', '已记录通知']);
    await vi.waitFor(async () => expect(await f.outbox()).toEqual([expect.objectContaining({ text: '明天下午开会' })]));
  });
});

describe('隔离消息入口的工具面与提示', () => {
  /** What the plugin lets an agent see when the host creates it, read through the plugin's own agent/created hook. */
  async function mountedFor(f) {
    const allowed = []; let created;
    apply({ get: () => f.rt, effect: fn => fn(), on: (name, fn) => { if (name === 'agent/created') created = fn; },
      tools: { getAll: () => [], register: () => () => {} }, systemPrompt: { section: () => () => {} } });
    const lead = f.agents.get(f.access());
    await created({ agent: { ...lead, ctx: { plugin: spec => ({ await: async () => { spec.apply({ tools: { restrict: ({ allow }) => allowed.push(allow), guard: () => {} } }); } }) } } });
    return allowed.flat();
  }

  it('打开时接入会话多挂 pa24_route，并多一节路由说明；关着时工具面与提示都不变', async () => {
    const on = await fixture({ router: true }), off = await fixture();
    expect(on.rt.toolAuthority.routerEntryTools('feishu-access')).toEqual(['pa24_route']);
    for (const role of ['weixin-access', 'local-robot', 'worker', null]) expect(on.rt.toolAuthority.routerEntryTools(role)).toEqual([]);
    expect(off.rt.toolAuthority.routerEntryTools('feishu-access')).toEqual([]);

    const withEntry = await mountedFor(on), without = await mountedFor(off);
    expect(withEntry).toContain('pa24_route');
    expect(withEntry.filter(name => name !== 'pa24_route')).toEqual(without);
    expect(without).not.toContain('pa24_route');

    expect(on.rt.toolAuthority.routerEntrySection()).toContain('pa24_route');
    expect(off.rt.toolAuthority.routerEntrySection()).toBe('');
    // The routing instructions are a section of their own, never part of the prompt every entry gets.
    // Version 3: the section also says how work goes to a managed business Skill and how an item is authorized (#350).
    // Version 4: and how the owner's withdrawal of an authorization is put on record (#352).
    // Version 5: and that a managed business Skill's item is authorized per item as a professional Worker's is (the
    // review of PR #354).
    // Version 6: and that it is the items pa24_route accepts that are authorized per item — the one pa24_delegate
    // takes on keeps its role's grant (the second review of PR #354).
    // Version 7: and that this last clause stands at the end of the passage, so that what is said of items without
    // `writes` reads of pa24_route's decisions alone (the fourth review of PR #354).
    // Version 8: only verified reads and fixed-target writes may pass from a role or Skill to an item.
    expect(ROUTER_ENTRY_SECTION).toMatchObject({ name: '24pa-router-entry', version: 12 });
    expect(ROUTER_ENTRY_SECTION.text).toContain('today_all_accepted');
    expect(ROUTER_ENTRY_SECTION.text).toContain('today_first_accepted');
    expect(ROUTER_ENTRY_SECTION.text).toContain('writes 的引用须完整落在本项原话内');
    expect(ROUTER_ENTRY_SECTION.text).toContain('不要改用 pa24_delegate 绕过限制');
    expect(ROUTER_ENTRY_SECTION.text).toContain('经 pa24_route 的 decisions 接纳的项按项授权');
    expect(ROUTER_ENTRY_SECTION.text).toContain('不能替原话写进 writes。pa24_delegate 接下的那一项照旧按角色授权，不按项收窄。');
    expect(ROUTER_ENTRY_SECTION.text).not.toContain('经这个入口分派的项按项授权');
    expect(ROUTER_ENTRY_SECTION.order).toBeGreaterThan(901);
    expect(ROUTER_ENTRY_SECTION.order).toBeLessThan(902);
    expect(ROUTER_ENTRY_SECTION.text.startsWith('## ')).toBe(true);
    for (const anchor of ['pa24_route', 'pa24_delegate', '30 词', '100 词', '主人原话', '直接答复', '撤回', 'revokes']) expect(ROUTER_ENTRY_SECTION.text).toContain(anchor);
  });
});

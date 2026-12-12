import { afterEach, describe, expect, it, vi } from 'vitest';
import { routingFixture, EVENT_E, until } from '../helpers/routing-runtime.mjs';
import { A, ITEMS, LINE_A, ok, opened } from '../helpers/routing-followup.mjs';

// #346: the process is lost while the Lead's session has an owner's message and has not finished answering it. The
// next start asks the owner to send it again — unless the turn had already taken work from it. A message sent
// again would have the same work delegated twice. What becomes of that work is then the restart's own: gone on
// with where its session is, started again where it cannot be — and where neither is possible, left for the owner
// to check, as a managed business Skill's is where the host kept no session it can go on in; where the host took
// the wake and opened no turn, it stays running, with no timeout. The start cannot yet know which when it speaks,
// so it promises no more than that: what can be finished is finished and its result sent, and the rest is looked
// for on the panel.

/** How the restart asks for a message nothing says the turn took anything from. */
const UNANSWERED = '服务重启前有一条消息正在处理但未完成；如仍需要请重新发送。';
/** What it says of a message the turn had taken work from. */
const TAKEN = '服务重启打断了这条消息的回复，不用重新发送：交办过的事项，能自动接着办的会办完并通知你；没收到通知的，请到面板里查看交办状态。如还有没交办的事项，请重新说明。';
/** How the message then stands on record: no turn will answer it, and it is not to be sent again. */
const TAKEN_ON_RECORD = '重启中断了回复；这条消息交办过事项，不请重发';
const taken = { told: [['reconcile:om_sample_event_e', TAKEN]], inbox: [{ status: 'rejected', error: TAKEN_ON_RECORD }] };

const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

/** What the restart said to the owner of the message, and how the message stands. */
const toldOf = async f => ({
  told: (await f.outbox()).filter(row => row.key.startsWith('reconcile:')).map(row => [row.key, row.text]),
  inbox: await f.rows('select status, error from pa24.inbox'),
});
const unanswered = { told: [['reconcile:om_sample_event_e', UNANSWERED]], inbox: [{ status: 'rejected', error: '重启中断；请重新发送该消息' }] };

describe('隔离入口关着（产品缺省）：回合没答完就丢了进程', () => {
  /** The entry off: the owner's message has reached the Lead's session, and its turn is open on it. */
  async function open(cleanup) {
    const f = await routingFixture(); cleanup.push(() => f.cleanup());
    await f.inject(EVENT_E, '查一下明天下午的日程');
    await until(async () => (await f.rows('select status from pa24.inbox'))[0]?.status === 'admitted', 'the message to reach the Lead');
    return f;
  }

  it('回合已经交办了事项、答复还没发出：重启后不请主人重新发送，告诉主人交办过的事项会怎样', async () => {
    const f = await open(cleanup);
    await f.rt.delegate({ worker: 'memo', title: '日程查询', instruction: '查一下明天下午的日程' }, f.agents.get(f.access()));

    await f.restart();

    expect(await toldOf(f)).toEqual(taken);
  });

  it('回合还没交办任何事项：照旧请主人重新发送', async () => {
    const f = await open(cleanup);

    await f.restart();

    expect(await toldOf(f)).toEqual(unanswered);
  });

  it('交办在接单那一步就失败了、没有交给任何 Worker：不算已交办，照旧请主人重新发送', async () => {
    const f = await open(cleanup);
    // What follows the acceptance fails, as a ledger fault does: the item ends there, before any Worker is started for it.
    const failed = vi.spyOn(f.rt, 'afterDelegation').mockRejectedValue(new Error('计划来源没有记下'));
    await expect(f.rt.delegate({ worker: 'memo', title: '日程查询', instruction: '查一下明天下午的日程' }, f.agents.get(f.access()))).rejects.toThrow('计划来源没有记下');
    failed.mockRestore();
    expect(await f.rows('select status, active_worker_run_id from pa24.work_item')).toEqual([{ status: 'failed', active_worker_run_id: null }]);

    await f.restart();

    expect(await toldOf(f)).toEqual(unanswered);
  });
});

describe('隔离入口打开着：回合没答完就丢了进程', () => {
  it('全部接纳后在回执入队前中断，按原键发一条带编号的回执，重启不再发', async () => {
    const { f, call } = await opened(cleanup);
    const accepted = ok(await call('pa24_route', { items: [ITEMS[0]], decisions: [{ quote: A, line: LINE_A }] }));
    await f.restart();
    await f.restart();
    expect(await f.outbox()).toEqual([expect.objectContaining({
      key: `reply:${EVENT_E}:1`, text: `已安排交办：${LINE_A}（编号 ${accepted.results[0].workId}）`,
    })]);
    expect((await toldOf(f)).inbox).toEqual([{ status: 'delivered', error: null }]);
    expect(f.prompts).toHaveLength(1);
  });

  it('pa24_route 接纳了其中一项、回执还没发出：重启后不请主人重新发送', async () => {
    const { f, call } = await opened(cleanup);
    ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] }));

    await f.restart();

    expect((await toldOf(f)).inbox).toEqual([{ status: 'admitted', error: null }]);
    expect(await f.outbox()).toContainEqual(expect.objectContaining({ text: expect.stringContaining(LINE_A) }));
    expect(await f.rows('select id from pa24.work_item')).toHaveLength(1);
  });

  it('分派项清单提交了、一项也没接纳：自动重排，不请重发', async () => {
    const { f, call } = await opened(cleanup);
    ok(await call('pa24_route', { items: ITEMS }));
    await f.restart();
    expect(await toldOf(f)).toEqual({ told: [], inbox: [{ status: 'admitted', error: null }] });
    expect(f.prompts).toHaveLength(2);
  });
});

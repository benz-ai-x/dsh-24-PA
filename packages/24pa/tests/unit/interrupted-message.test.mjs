import { afterEach, describe, expect, it, vi } from 'vitest';
import { routingFixture, EVENT_E, until } from '../helpers/routing-runtime.mjs';
import { A, ITEMS, LINE_A, ok, opened } from '../helpers/routing-followup.mjs';

// #346: the process is lost while the Lead's session has an owner's message and has not finished answering it. The
// next start asks the owner to send it again — unless the turn had already taken work from it. That work is then
// the restart's own: gone on with where its session is, started again where it cannot be. Its result will reach
// the owner, and a message sent again would have the same work delegated twice.

/** How the restart asks for a message nothing says the turn took anything from. */
const UNANSWERED = '服务重启前有一条消息正在处理但未完成；如仍需要请重新发送。';
/** What it says of a message the turn had taken work from. */
const TAKEN = '服务重启打断了这条消息的回复。已交办的事项会接着办，办完后通知你，不用重新发送；如还有没交办的事项，请重新说明。';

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

  it('回合已经交办了事项、答复还没发出：重启后不请主人重新发送——告诉主人已交办的事项会接着办', async () => {
    const f = await open(cleanup);
    await f.rt.delegate({ worker: 'memo', title: '日程查询', instruction: '查一下明天下午的日程' }, f.agents.get(f.access()));

    await f.restart();

    expect(await toldOf(f)).toEqual({ told: [['reconcile:om_sample_event_e', TAKEN]], inbox: [{ status: 'rejected', error: '重启中断了回复；已交办的事项照常办理' }] });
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
  it('pa24_route 接纳了其中一项、回执还没发出：重启后不请主人重新发送', async () => {
    const { f, call } = await opened(cleanup);
    ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] }));

    await f.restart();

    expect(await toldOf(f)).toEqual({ told: [['reconcile:om_sample_event_e', TAKEN]], inbox: [{ status: 'rejected', error: '重启中断了回复；已交办的事项照常办理' }] });
  });

  it('分派项清单提交了、一项也没接纳：照旧请主人重新发送', async () => {
    const { f, call } = await opened(cleanup);
    ok(await call('pa24_route', { items: ITEMS }));

    await f.restart();

    expect(await toldOf(f)).toEqual(unanswered);
  });
});

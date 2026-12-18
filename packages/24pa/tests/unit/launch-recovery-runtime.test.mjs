import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { E, A, B, F, ITEMS, LINE_A, LINE_B, ok, opened, reply, handled, runsOf, inputs } from '../helpers/routing-followup.mjs';
import { routingFixture, ownerMessage, leadTurn, ticks, until } from '../helpers/routing-runtime.mjs';
import { managedSkill } from '../helpers/superagent-dispatch.mjs';
import { relayMessage } from '../helpers/relay.mjs';
import { WorkerRuns } from '../../lib/worker-runs.js';
import { rewindLedger } from '../helpers/ledger-rewind.mjs';

// #351: the plugin's process is lost between the host's taking a run's first input and the ledger's getting the
// receipt. What is left is read on the next start — the ledger, and what the host's own store kept of the
// session — and nothing of the start is sent again. Capacity taken, a run marked running or a session that exists
// prove nothing by themselves: only the input the host kept does, and only as acceptance. What the run does with
// that acceptance on record is the lifecycle's own: left cut short, it is asked to go on in its session (#346,
// tests/unit/work-completion.test.mjs). Where that session can never be gone on with — the host kept none, or
// none it will carry a message to — a professional Worker's work is started again, once, in another session, and
// only where nothing of the first start can be repeated (#346, the owner's ruling of 2026-12-10).

const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

/** The ledger refuses to record the host's answer to a start, and nothing else. */
const FAULT = "create trigger launch_receipt_fault before update on pa24_run_launch when NEW.status <> 'claimed' begin select raise(abort, 'LAUNCH_RECEIPT_FAULT'); end";
/** E's two items accepted while the ledger cannot record the host's answer: the host takes both first inputs,
 * and the answer never reaches the ledger. The claims are on record without one; the items are left as they
 * were, running, for the check to say what became of them. */
async function acceptedUnrecorded({ hostFlushed = true, ...options } = {}) {
  const { f, call } = await opened(cleanup, options);
  f.host.flushed = hostFlushed;
  await f.rows(FAULT);
  const accepted = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }, { quote: B, line: LINE_B }] }));
  f.endTurn(1, [E], '已经安排好了。');
  const workA = accepted.results.find(result => result.quote === A).workId, workB = accepted.results.find(result => result.quote === B).workId;
  await until(() => f.launches() === 2, 'the host to take both first inputs');
  await until(async () => { const claims = await f.rows('select status from pa24.run_launch'); return claims.length === 2 && claims.every(row => row.status === 'claimed'); }, 'both claims to be on record without an answer');
  // A run the host may well have started is not stopped for the ledger's fault: nothing says it waits to be checked.
  expect((await f.rows('select status, progress from pa24.work_item where id = any($1) order by id', [[workA, workB]])).map(row => [row.status, /待核对/.test(row.progress)])).toEqual([['running', false], ['running', false]]);
  await f.rows('drop trigger launch_receipt_fault');
  return { f, workA, workB };
}
/** What the ledger says of one item's start and first input. */
const startOf = async (f, workItemId) => ({
  launch: (await f.rows('select status, run_id, native_message_id from pa24.run_launch where work_item_id = $1', [workItemId]))[0],
  input: (await f.rows('select i.status, i.native_message_id from pa24.worker_run_input i join pa24.run_launch l on l.id = i.execution_id where l.work_item_id = $1', [workItemId]))[0],
});
const itemOf = async (f, id) => (await f.rows('select status, progress from pa24.work_item where id = $1', [id]))[0];
/** The item as a restart leaves its execution: which execution, which generation, which session, which run. */
const executionOf = async (f, id) => (await f.rows('select id, status, recovery_gen, execution_id, child_session_id, active_worker_run_id from pa24.work_item where id = $1', [id]))[0];
/** Every start and every run one item has on record, oldest first. */
const startsOf = async (f, id) => ({
  launches: await f.rows('select id, status, native_message_id, reason from pa24.run_launch where work_item_id = $1 order by created_at, id', [id]),
    runs: await f.rows('select id, status, session_id, progress, stop_reason from pa24.worker_run where work_item_id = $1 order by created_at, id', [id]),
});
const results = async f => (await f.outbox()).filter(row => row.key.startsWith('workitem:'));
/** A first input the host's store is found to hold later: the item's own execution marker, sent by the session
 * that asked for the run. */
const nativeInput = async (f, workItemId, id = `start-${workItemId}`) => {
  const [item] = await f.rows('select execution_id, parent_session_id from pa24.work_item where id = $1', [workItemId]);
  return { id, source: { kind: 'agent-message', senderSessionId: item.parent_session_id }, content: [{ type: 'text', text: `[24PA execution: ${item.execution_id}]` }] };
};
const nothingElse = async (f, launchesBefore, sentBefore) => {
  expect(f.launches()).toBe(launchesBefore);
  expect(f.sent.length).toBe(sentBefore);
  expect(await results(f)).toEqual([]);
};
/** The run journal's gate on a Worker session, as the host goes through it: `request` is one model request of that
 *  session that it lets through, or refuses. */
async function gateOf(f, session) {
  const listeners = new Map(), agent = { id: session.id, session, ctx: { plugin: plugin => ({ await: async () => plugin.apply({ on: (event, listener) => listeners.set(event, listener) }) }) } };
  const service = new WorkerRuns({ context: () => ({ repos: f.rt.repos, path: f.path, binding: f.rt.workspaceBinding }), allowed: () => true, expire: async () => {} });
  cleanup.push(() => service.dispose());
  await service.attach(agent);
  const listen = listeners.get('agent/request');
  return { request: next => { if (!listen) throw new Error('运行日志没有守在这个会话上。'); return listen({ agent }, next); } };
}
/** The host's store goes on to show the run's first turn ending with `output`. */
function finishedInTheStore(f, workItemId, output = '已经办好了。') {
  f.histories.get(workItemId).push(
    { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: output }] } } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } });
}

describe('启动断点：宿主已收下首条输入，回执没有进账本（断点 B）', () => {
  it('重启后不重新启动、不重发：在原运行上补回宿主保留的那同一个原生消息 ID，并让原运行接着办；只有接纳证据，不发成功通知', async () => {
    const { f, workA, workB } = await acceptedUnrecorded();
    const launchesBefore = f.launches(), sentBefore = f.sent.length, runsBefore = [await runsOf(f, workA), await runsOf(f, workB)];

    await f.restart();

    // The receipt is on the claim and on the run's own input journal, with the id the host gave: no second run.
    for (const work of [workA, workB]) {
      const { launch, input } = await startOf(f, work);
      expect([launch.status, launch.native_message_id]).toEqual(['accepted', `start-${work}`]);
      expect(input).toEqual({ status: 'received', native_message_id: `start-${work}` });
    }
    expect([await runsOf(f, workA), await runsOf(f, workB)]).toEqual(runsBefore);
    // The host was not asked again, and the first input was not sent again. Each Worker's own session is handed one
    // control message from the session that asked for it, naming the input the host already holds: the run goes on
    // there, and the work is neither said to be done nor left to be checked.
    expect(f.launches()).toBe(launchesBefore);
    expect(f.sent.slice(sentBefore).map(({ parent, childId, text }) => ({ parent, childId, text })))
      .toEqual([workA, workB].map(work => ({ parent: f.access(), childId: work, text: `[24PA recover input: start-${work}]` })));
    for (const work of [workA, workB]) expect(await itemOf(f, work)).toMatchObject({ status: 'running' });
    expect(await results(f)).toEqual([]);

    // The host's store goes on to show the turn the first wake opened — on a note in the wake's place — ending with
    // the work done. The next start finds it there: the item settles on that turn, and its result goes out once.
    f.histories.get(workA).push(
      { type: 'turn/end', data: { turn: 1, reason: { kind: 'interrupted' } } },
      { type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, removedCount: 0, inserted: [relayMessage(f.access(), [{ type: 'text', text: `[24PA recover input: start-${workA}]` }], 'continue-1')] } },
      { type: 'turn/start', data: { turn: 2 } },
      { type: 'user/message', data: relayMessage(f.access(), [{ type: 'text', text: '服务重启打断了上一回合，请接着办。' }], 'continue-1') },
      { type: 'assistant/message', data: { turn: 2, message: { content: [{ type: 'text', text: '日程已经查好。' }] } } },
      { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } });

    await f.restart();

    expect((await itemOf(f, workA)).status).toBe('completed');
    expect(await results(f)).toEqual([{ key: `workitem:${workA}:result:t2`, text: '「日程查询」已完成：\n日程已经查好。', target: 'owner', channel: 'feishu' }]);
    // The work that finished is not asked for again. The other is, once more: the host's store still shows its
    // turn as the process left it, and a wake the host already holds is dropped when the input comes with it.
    expect(f.sent.slice(sentBefore).map(sent => sent.childId).sort()).toEqual([workA, workB, workB].sort());
    expect([await startOf(f, workA), await startOf(f, workB)]).toEqual([await startOf(f, workA), await startOf(f, workB)]);
    expect(f.launches()).toBe(launchesBefore);
    expect(await results(f)).toHaveLength(1);
  });

  it('宿主已接纳但提交回执仍写不进账本：回合核对不能先补输入或唤醒，恢复后沿原运行补同一消息', async () => {
    const { f, workA, workB } = await acceptedUnrecorded();
    const launches = f.launches(), sent = f.sent.length;
    await f.rows(FAULT);

    await f.restart();
    for (const id of [workA, workB]) {
      expect(await startOf(f, id)).toMatchObject({
        launch: { status: 'claimed', native_message_id: null },
        input: { status: 'prepared', native_message_id: null },
      });
    }
    await nothingElse(f, launches, sent);

    await f.rows('drop trigger launch_receipt_fault');
    await f.restart();
    for (const id of [workA, workB]) {
      expect(await startOf(f, id)).toMatchObject({
        launch: { status: 'accepted', native_message_id: `start-${id}` },
        input: { status: 'received', native_message_id: `start-${id}` },
      });
    }
    expect(f.launches()).toBe(launches);
    expect(f.sent.slice(sent).map(row => row.childId).sort()).toEqual([workA, workB].sort());
    expect(await results(f)).toEqual([]);
  });

  it('进程没有丢，只是回执写不进去：运行不被打断；账本能写了，派发循环的下一次轮询在原运行上补记', async () => {
    const { f, workA, workB } = await acceptedUnrecorded({ dispatchTickMs: 20 });
    const launchesBefore = f.launches(), sentBefore = f.sent.length;
    for (const work of [workA, workB]) expect((await startOf(f, work)).launch.status).toBe('claimed');
    // Real time passes here: the poll runs on its own timer.
    await vi.waitFor(async () => expect((await f.rows('select status from pa24.run_launch')).every(row => row.status === 'accepted')).toBe(true));
    expect((await f.rows('select status, progress from pa24.work_item where id = any($1) order by id', [[workA, workB]])).map(row => [row.status, row.progress])).toEqual([['running', 'Worker 正在处理'], ['running', 'Worker 正在处理']]);
    for (const work of [workA, workB]) expect(await startOf(f, work)).toEqual({ launch: { status: 'accepted', run_id: expect.any(String), native_message_id: `start-${work}` },
      input: { status: 'received', native_message_id: `start-${work}` } });
    expect(f.launches()).toBe(launchesBefore);
    expect(f.sent.length).toBe(sentBefore);
    expect(await results(f)).toEqual([]);

    // The run goes on where it was; its result goes out once, under its own identity.
    await f.finishWork(workA, '日程已经查好。');
    expect((await itemOf(f, workA)).status).toBe('completed');
    expect(await results(f)).toEqual([{ key: `workitem:${workA}:result:t1`, text: '「日程查询」已完成：\n日程已经查好。', target: 'owner', channel: 'feishu' }]);
    expect(f.launches()).toBe(launchesBefore);
  });

  it('账本能写了就按听到的写，不去宿主的存储里找：宿主还没确认持久化，回执照样补上', async () => {
    const { f, workA, workB } = await acceptedUnrecorded({ hostFlushed: false, dispatchTickMs: 20 });
    expect(f.histories.size).toBe(0);
    const launchesBefore = f.launches();
    // Every look the plugin takes at a session of the host's — live or stored — goes through here or through
    // the store's `open`; this test says neither happens.
    let reads = 0;
    const flush = f.ctx.sessions.flush, get = f.ctx.get;
    f.ctx.sessions.flush = async session => { reads++; return flush(session); };
    f.ctx.get = name => name === 'sessionPersistence' ? { open: async (id, mode) => { reads++; return get(name).open(id, mode); } } : get(name);

    await vi.waitFor(async () => expect((await f.rows('select status from pa24.run_launch')).every(row => row.status === 'accepted')).toBe(true));

    for (const work of [workA, workB]) {
      expect(await startOf(f, work)).toEqual({ launch: { status: 'accepted', run_id: expect.any(String), native_message_id: `start-${work}` },
        input: { status: 'received', native_message_id: `start-${work}` } });
      expect(await itemOf(f, work)).toMatchObject({ status: 'running' });
    }
    // Nothing was read from any store to decide this.
    expect(f.histories.size).toBe(0);
    // Nor after: a start whose answer is on record is not looked at again at every poll.
    await ticks(80);
    expect(reads).toBe(0);
    expect(f.histories.size).toBe(0);
    expect(f.launches()).toBe(launchesBefore);
  });

  it('回执迟迟写不进去：这段时间里运行照常做完、交办照常结束；回执后来补上，已结束的交办原样不动', async () => {
    const { f, call } = await opened(cleanup, { dispatchTickMs: 20 });
    await f.rows(FAULT);
    ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] }));
    f.endTurn(1, [E], '已经安排好了。');
    const workA = (await f.rows('select id from pa24.work_item'))[0].id;
    await until(() => f.launches() === 1, 'the host to take the first input');
    await until(async () => (await startOf(f, workA)).launch?.status === 'claimed', 'the claim to be on record without an answer');
    const launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.finishWork(workA, '日程已经查好。');

    expect(await itemOf(f, workA)).toMatchObject({ status: 'completed' });
    expect(await results(f)).toEqual([{ key: `workitem:${workA}:result:t1`, text: '「日程查询」已完成：\n日程已经查好。', target: 'owner', channel: 'feishu' }]);
    // The fault outlasted the run. The poll goes on trying, and says nothing was the matter with the work.
    await ticks(120);
    expect(await itemOf(f, workA)).toMatchObject({ status: 'completed' });
    expect((await startOf(f, workA)).launch.status).toBe('claimed');

    await f.rows('drop trigger launch_receipt_fault');

    await vi.waitFor(async () => expect((await startOf(f, workA)).launch.status).toBe('accepted'));
    expect(await startOf(f, workA)).toEqual({ launch: { status: 'accepted', run_id: expect.any(String), native_message_id: `start-${workA}` },
      input: { status: 'received', native_message_id: `start-${workA}` } });
    expect(await itemOf(f, workA)).toMatchObject({ status: 'completed' });
    expect(await results(f)).toHaveLength(1);
    expect(f.launches()).toBe(launchesBefore);
    expect(f.sent.length).toBe(sentBefore);
  });

  it('宿主的记录里输入还排在会话收件箱中、尚无回合取走它（只有 spliced 一条记录）：同样补记', async () => {
    const { f, workA } = await acceptedUnrecorded();
    // What the host keeps of a first input it has just taken, before any turn consumes it.
    f.histories.set(workA, [{ type: 'agent/inbox/spliced', data: { inserted: [await nativeInput(f, workA)] } }]);
    const launchesBefore = f.launches();

    await f.restart();

    expect(await startOf(f, workA)).toEqual({ launch: { status: 'accepted', run_id: expect.any(String), native_message_id: `start-${workA}` },
      input: { status: 'received', native_message_id: `start-${workA}` } });
    expect(f.launches()).toBe(launchesBefore);
  });

  it('宿主保留的记录里这一回合已经做完：沿原运行核对后结束，结果按原投递身份送出一次', async () => {
    const { f, workA } = await acceptedUnrecorded();
    finishedInTheStore(f, workA, '日程已经查好。');
    const launchesBefore = f.launches();

    await f.restart();

    expect((await itemOf(f, workA)).status).toBe('completed');
    expect((await startOf(f, workA)).launch).toMatchObject({ status: 'accepted', native_message_id: `start-${workA}` });
    expect(await results(f)).toEqual([{ key: `workitem:${workA}:result:t1`, text: '「日程查询」已完成：\n日程已经查好。', target: 'owner', channel: 'feishu' }]);
    expect(f.launches()).toBe(launchesBefore);
  });

  it('领取提交才一会儿：宿主可能还在替这次启动建会话——这时不重新启动，只写明正在确认；领取仍在，过了这一会儿再定', async () => {
    const { f, workA, workB } = await acceptedUnrecorded({ hostFlushed: false, dispatchTickMs: 20, startAgainDelayMs: 5000 });
    const launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.restart();
    await ticks(150);

    for (const work of [workA, workB]) {
      expect(await itemOf(f, work)).toEqual({ status: 'needs_reconciliation',
        progress: 'Worker 接纳待核对：宿主里找不到这次运行的原会话，尚未写入或从未建立。正在确认原会话确已不在；稍后仍找不到，就重新启动一次，不重发。' });
      expect((await startOf(f, work)).launch).toMatchObject({ status: 'claimed', native_message_id: null });
    }
    await nothingElse(f, launchesBefore, sentBefore);
  });

  it('宿主的存储里没有这个会话（进程在持久化之前丢了）：重启后重新启动一次——另开一条运行、另起一个会话，原来那次启动记为放弃；不重发，办完后结果送出一次', async () => {
    const { f, workA, workB } = await acceptedUnrecorded({ hostFlushed: false, dispatchTickMs: 20, startAgainDelayMs: 60 });
    expect(f.histories.size).toBe(0);
    const launchesBefore = f.launches(), sentBefore = f.sent.length, runsBefore = [await runsOf(f, workA), await runsOf(f, workB)];
    const first = Object.fromEntries((await f.rows('select id, execution_id from pa24.work_item where id = any($1)', [[workA, workB]])).map(row => [row.id, row.execution_id]));

    await f.restart();
    await vi.waitFor(() => expect(f.launches()).toBe(launchesBefore + 2));

    // Nothing of the first start is with the host, so it cannot have run: the work is started again, once, on
    // another session — not by sending the first input to the old one again.
    expect(f.launches()).toBe(launchesBefore + 2);
    expect(f.launched.slice(launchesBefore).map(entry => entry.spec.childId).sort())
      .toEqual([(await executionOf(f, workA)).child_session_id, (await executionOf(f, workB)).child_session_id].sort());
    for (const [index, work] of [workA, workB].entries()) {
      const item = await executionOf(f, work), { launches, runs } = await startsOf(f, work);
      // Another session, another execution of the work.
      expect(item).toMatchObject({ id: work, status: 'running', recovery_gen: 1, child_session_id: expect.stringMatching(/^pa24-worker-session-/) });
      expect(item.child_session_id).not.toBe(work);
      expect(item.execution_id).not.toBe(first[work]);
      // The first start is closed as given up, with why; the second is on record as any start is.
      expect(launches).toHaveLength(2);
      expect(launches[0]).toMatchObject({ id: first[work], status: 'abandoned', native_message_id: null, reason: expect.stringContaining('已另行启动') });
      expect(launches[1]).toMatchObject({ id: item.execution_id, status: 'accepted', native_message_id: `start-${item.child_session_id}` });
      // Two runs: the first never began and says so; the second is the work's run now.
      expect(await runsOf(f, work)).toBe(runsBefore[index] + 1);
      expect(runs[0]).toMatchObject({ status: 'rejected', progress: expect.stringContaining('已另行启动') });
      expect(runs[1]).toMatchObject({ id: item.active_worker_run_id, status: 'running', session_id: item.child_session_id });
    }
    expect(f.sent.length).toBe(sentBefore);
    expect(await results(f)).toEqual([]);
    // The Worker's tools find the work from the session it was started on again, as from the first one — and so do
    // the budget that belongs to its run and the run journal's gate on the model's requests.
    const session = f.agents.get((await executionOf(f, workA)).child_session_id).session;
    expect(await f.rt.workerActions.run({ action: 'no-such-action' }, f.agents.get(session.id))).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'no-such-action' });
    expect(await f.rt.modelBudgets.owner(session)).toMatchObject({ runId: (await executionOf(f, workA)).active_worker_run_id, workId: workA, sessionId: session.id, kind: 'worker' });
    expect(await (await gateOf(f, session)).request(async () => 'went on')).toBe('went on');

    // The second start's turn ends with the work done: the item settles on it, and its result goes out once.
    await f.finishWork(workA, '日程已经查好。');
    expect((await itemOf(f, workA)).status).toBe('completed');
    expect(await results(f)).toEqual([{ key: `workitem:${workA}:result:t1:g1`, text: '「日程查询」已完成：\n日程已经查好。', target: 'owner', channel: 'feishu' }]);

    // Started once more: nothing is asked of the host again.
    await f.restart();
    expect(f.launches()).toBe(launchesBefore + 2);
    expect(await results(f)).toHaveLength(1);
  });

  it('宿主的存储里没有这个会话，但这次运行已经调用过工具：它可能做过什么——不重新启动，照旧待核对', async () => {
    const { f, workA, workB } = await acceptedUnrecorded({ hostFlushed: false, dispatchTickMs: 20, startAgainDelayMs: 0 });
    await f.rt.repos.workerRuns.call((await executionOf(f, workA)).active_worker_run_id, 'save_file', {});
    const launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.restart();
    await vi.waitFor(() => expect(f.launches()).toBe(launchesBefore + 1));

    // The other item, with nothing of it on record, is started again; this one is left to be checked.
    expect(await executionOf(f, workA)).toMatchObject({ status: 'needs_reconciliation', recovery_gen: 0 });
    expect((await itemOf(f, workA)).progress).toBe('Worker 接纳待核对：宿主里找不到这次运行的原会话，尚未写入或从未建立。没有重新启动，也没有重发；请核对原会话后决定。');
    expect((await startOf(f, workA)).launch).toMatchObject({ status: 'claimed', native_message_id: null });
    expect((await executionOf(f, workB)).recovery_gen).toBe(1);
    expect(f.sent.length).toBe(sentBefore);
    expect(await results(f)).toEqual([]);
  });

  it('宿主的存储里没有这个会话，但账上记着这件交办的一项平台操作：不重新启动，照旧待核对', async () => {
    const { f, workA } = await acceptedUnrecorded({ hostFlushed: false, dispatchTickMs: 20, startAgainDelayMs: 0 });
    await f.rows("insert into pa24.action_operation (id, work_item_id, action, params, status) values ($1, $2, 'calendar_create', '{}', 'unknown')", [randomUUID(), workA]);
    const launchesBefore = f.launches();

    await f.restart();
    await vi.waitFor(() => expect(f.launches()).toBe(launchesBefore + 1));

    expect(await executionOf(f, workA)).toMatchObject({ status: 'needs_reconciliation', recovery_gen: 0 });
    expect((await itemOf(f, workA)).progress).toContain('没有重新启动，也没有重发；请核对原会话后决定。');
    expect((await startOf(f, workA)).launch).toMatchObject({ status: 'claimed', native_message_id: null });
  });

  it('重新启动的那一次也这样丢了：不再启动第二次——交办待核对，写明没有重新启动', async () => {
    const { f, workA } = await acceptedUnrecorded({ hostFlushed: false, dispatchTickMs: 20, startAgainDelayMs: 0 });
    await f.restart();
    await vi.waitFor(async () => expect((await executionOf(f, workA)).recovery_gen).toBe(1));
    const again = await executionOf(f, workA), launchesBefore = f.launches(), sentBefore = f.sent.length;
    // The second start is lost as the first was — the same rows as that one left.
    f.histories.delete(again.child_session_id);
    await f.rows("update pa24.run_launch set status = 'claimed', native_message_id = null where id = $1", [again.execution_id]);
    await f.rows("update pa24.worker_run_input set status = 'prepared', native_message_id = null where execution_id = $1", [again.execution_id]);

    await f.restart();
    await ticks(200);

    expect((await executionOf(f, workA))).toMatchObject({ status: 'needs_reconciliation', recovery_gen: 1, execution_id: again.execution_id });
    expect((await itemOf(f, workA)).progress).toBe('Worker 接纳待核对：宿主里找不到这次运行的原会话，尚未写入或从未建立。没有重新启动，也没有重发；请核对原会话后决定。');
    expect((await startsOf(f, workA)).launches.map(launch => launch.status)).toEqual(['abandoned', 'claimed']);
    await nothingElse(f, launchesBefore, sentBefore);
  });

  /** The record the Lead's session keeps of a Worker's session — what the host carries a message to it along —
   *  is gone, as a process lost before it was written leaves it. */
  const noRecordOf = (f, ...works) => {
    for (const work of works) f.catalogs.set(f.access(), f.catalogs.get(f.access()).filter(child => child.id !== work));
  };
  /** The records the host itself writes as it makes a session for a Worker, which its store keeps ahead of
   *  everything the run puts there — as the real host's does (2026-12-10). Put first in the sessions' histories. */
  const asTheHostMadeThem = (f, ...works) => {
    for (const work of works) f.histories.get(work).unshift(...['session', 'subagent/descriptor', 'model/selection', 'sandbox/mode', 'approval/policy'].map(type => ({ type, data: {} })));
  };

  it('会话在宿主的存储里，发起会话对它的记录却没有留下：会话里只有这次运行的首条输入、一步没有开始——重新启动一次、另起会话；原会话不再被叫，不重发，办完后结果送出一次', async () => {
    const { f, workA, workB } = await acceptedUnrecorded({ dispatchTickMs: 20, startAgainDelayMs: 0 });
    noRecordOf(f, workA, workB);
    asTheHostMadeThem(f, workA, workB);
    const launchesBefore = f.launches(), sentBefore = f.sent.length, runsBefore = [await runsOf(f, workA), await runsOf(f, workB)];
    const first = Object.fromEntries((await f.rows('select id, execution_id from pa24.work_item where id = any($1)', [[workA, workB]])).map(row => [row.id, row.execution_id]));

    await f.restart();
    await vi.waitFor(() => expect(f.launches()).toBe(launchesBefore + 2));

    for (const [index, work] of [workA, workB].entries()) {
      const item = await executionOf(f, work), { launches, runs } = await startsOf(f, work);
      expect(item).toMatchObject({ id: work, status: 'running', recovery_gen: 1, child_session_id: expect.stringMatching(/^pa24-worker-session-/) });
      expect(item.execution_id).not.toBe(first[work]);
      // The host did take the first start's input — its receipt is on record — and the start is closed as given up, with why.
      expect(launches.map(launch => [launch.id, launch.status, launch.native_message_id]))
        .toEqual([[first[work], 'abandoned', `start-${work}`], [item.execution_id, 'accepted', `start-${item.child_session_id}`]]);
      expect(launches[0].reason).toContain('已另行启动');
      expect(runs.map(run => run.status)).toEqual(['rejected', 'running']);
      expect(await runsOf(f, work)).toBe(runsBefore[index] + 1);
    }
    // Nothing is sent to the sessions the first start made.
    expect(f.sent.length).toBe(sentBefore);
    expect(await results(f)).toEqual([]);

    expect(await f.finishWork(workA, '日程已经查好。')).toEqual(expect.any(String));
    expect((await itemOf(f, workA)).status).toBe('completed');
    expect(await results(f)).toEqual([{ key: `workitem:${workA}:result:t1:g1`, text: '「日程查询」已完成：\n日程已经查好。', target: 'owner', channel: 'feishu' }]);
    // Started once more: nothing is asked of the host again.
    await f.restart();
    expect(f.launches()).toBe(launchesBefore + 2);
    expect(await results(f)).toHaveLength(1);
  });

  it('会话在、记录没有留下，但领取提交才一会儿：不往原会话发，也不下结论，交办照常在运行；过了这一会儿再看，仍是这样才重新启动', async () => {
    const { f, workA, workB } = await acceptedUnrecorded({ dispatchTickMs: 20, startAgainDelayMs: 3_600_000 });
    noRecordOf(f, workA, workB);
    asTheHostMadeThem(f, workA, workB);
    const launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.restart();
    await ticks(300);

    expect(f.sent.length).toBe(sentBefore);
    expect(f.launches()).toBe(launchesBefore);
    for (const work of [workA, workB]) {
      expect(await itemOf(f, work)).toMatchObject({ status: 'running' });
      expect(await executionOf(f, work)).toMatchObject({ recovery_gen: 0 });
      expect((await startOf(f, work)).launch.status).toBe('accepted');
    }

    // A while has gone by, and the record is still not there.
    f.options.startAgainDelayMs = 0;
    await vi.waitFor(() => expect(f.launches()).toBe(launchesBefore + 2), { timeout: 4000 });
    for (const work of [workA, workB]) expect(await executionOf(f, work)).toMatchObject({ status: 'running', recovery_gen: 1 });
    expect(f.sent.length).toBe(sentBefore);
    expect(await results(f)).toEqual([]);
  });

  it('会话在、记录没有留下，但会话里已经开始了一步：可能做过什么——不重新启动，不往原会话发，交办待核对', async () => {
    const { f, workA, workB } = await acceptedUnrecorded({ dispatchTickMs: 20, startAgainDelayMs: 0 });
    noRecordOf(f, workA);
    f.histories.get(workA).push({ type: 'step/start', data: { turn: 1, step: 1 } });
    const launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.restart();
    await vi.waitFor(async () => expect((await itemOf(f, workA)).status).toBe('needs_reconciliation'));

    expect(await executionOf(f, workA)).toMatchObject({ recovery_gen: 0 });
    expect((await startsOf(f, workA)).launches.map(launch => launch.status)).toEqual(['accepted']);
    // The other run, whose record is there, goes on where it is.
    expect(f.sent.slice(sentBefore).map(sent => sent.childId)).toEqual([workB]);
    expect(f.launches()).toBe(launchesBefore);
    expect(await results(f)).toEqual([]);
  });

  it('等确认的那一会儿里名额给了别的交办：名额还占着，就不重新启动——照旧写明在等；名额空出来，下一次轮询才重新启动', async () => {
    const { f, call } = await opened(cleanup, { dispatchTickMs: 20, startAgainDelayMs: 3_600_000, config: { maxWorkers: 1 } });
    f.host.flushed = false;
    await f.rows(FAULT);
    const accepted = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }, { quote: B, line: LINE_B }] }));
    f.endTurn(1, [E], '已经安排好了。');
    const lost = accepted.results.find(result => result.quote === A).workId, other = accepted.results.find(result => result.quote === B).workId;
    await until(() => f.launches() === 1, 'the first Worker to take the only slot');
    await f.rows('drop trigger launch_receipt_fault');

    // The lost start is only said to be unconfirmed, so its slot is free — and the one that waited takes it.
    f.host.flushed = true;
    await f.restart();
    await vi.waitFor(() => expect(f.launches()).toBe(2));
    expect(await itemOf(f, other)).toMatchObject({ status: 'running' });

    f.options.startAgainDelayMs = 0;
    await ticks(300);
    expect(await executionOf(f, lost)).toMatchObject({ status: 'needs_reconciliation', recovery_gen: 0 });
    expect(f.launches()).toBe(2);

    // The other Worker's turn ends with its work done: the slot is the lost start's again.
    await f.finishWork(other, '待办已经列好。');
    await vi.waitFor(async () => expect((await executionOf(f, lost)).recovery_gen).toBe(1));
    expect(f.launches()).toBe(3);
    expect(await executionOf(f, lost)).toMatchObject({ status: 'running' });
    expect(await results(f)).toHaveLength(1);
  });

  it('启动请求还在途：宿主答复之前，轮询不把这次启动当成丢了回执', async () => {
    const { f, call } = await opened(cleanup, { dispatchTickMs: 10 });
    let answer = null;
    f.setStartHook(() => new Promise(resolve => { answer = resolve; }));
    // The start is part of the Lead's call, so the call is left to finish on its own once the host answers.
    const deciding = call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] });
    try {
      await until(() => f.launches() === 1, 'the host to be asked');
      const workA = (await f.rows('select id from pa24.work_item'))[0].id;
      // The claim is on record and the store has nothing yet, for as long as the host takes to answer.
      await ticks(120);
      expect((await itemOf(f, workA)).status).toBe('running');
    } finally { answer?.(); }
    ok(await deciding);
    const [workA] = await f.rows('select id from pa24.work_item');
    expect(await startOf(f, workA.id)).toEqual({ launch: { status: 'accepted', run_id: expect.any(String), native_message_id: `start-${workA.id}` },
      input: { status: 'received', native_message_id: `start-${workA.id}` } });
    expect(await itemOf(f, workA.id)).toEqual({ status: 'running', progress: 'Worker 正在处理' });
    expect(f.launched).toHaveLength(1);
  });
});

describe('断点 B：留下的记录对不上，或者还不足以说明宿主收下了输入', () => {
  async function waitingForEvidence() {
    const { f, workA, workB } = await acceptedUnrecorded({ hostFlushed: false, startAgainDelayMs: 600_000 });
    await f.restart();
    for (const id of [workA, workB]) {
      expect((await itemOf(f, id)).status).toBe('needs_reconciliation');
      f.histories.set(id, [{ type: 'turn/start', data: { turn: 1 } }, { type: 'user/message', data: await nativeInput(f, id) }]);
    }
    return { f, workA, workB };
  }

  it('启动待核对只改显示文字，重启仍补记两个原回执，各唤醒一次且无新启动', async () => {
    const { f, workA, workB } = await waitingForEvidence();
    await f.repos.workItems.update(workB, { progress: 'Worker 启动待确认：启动请求没有回音。' });
    await f.restart();
    for (const id of [workA, workB]) {
      expect((await startOf(f, id)).launch.status).toBe('accepted');
      expect((await itemOf(f, id)).status).toBe('running');
      expect(f.sent.filter(msg => msg.childId === id).map(msg => msg.text)).toEqual([`[24PA recover input: start-${id}]`]);
      expect(await runsOf(f, id)).toBe(1);
    }
    expect(f.launches()).toBe(2);
  });

  it('启动待核对被工具等待或主人叫停取代后，迟到的原回执只补记', async () => {
    const { f, workA, workB } = await waitingForEvidence();
    const run = await f.repos.workerRuns.current(workA);
    await f.repos.workerRuns.block(run.id, '工具待核对');
    await f.repos.workItems.update(workA, { progress: 'Worker 接纳待核对：看起来像旧的提示' });
    await f.repos.workItems.stopWithReceipt(workB, 'stopped', '本人要求停止');
    await f.restart();
    for (const id of [workA, workB]) expect((await startOf(f, id)).launch.status).toBe('accepted');
    expect((await itemOf(f, workA)).status).toBe('needs_reconciliation');
    expect((await itemOf(f, workB)).status).toBe('stopped');
    await nothingElse(f, 2, 0);
  });

  it('第 44 版的启动待核对只在升级时识别，旧原因不明的记录不自动放行', async () => {
    const { f, workA, workB } = await acceptedUnrecorded();
    await rewindLedger(f.db, 44);
    await f.rows("update pa24.work_item set status = 'needs_reconciliation', progress = case when id = $1 then 'Worker 接纳待核对：未收到启动答复' else null end", [workA]);
    await f.db.migrate();
    await f.rows("update pa24.work_item set progress = case when id = $1 then '等待宿主确认' else 'Worker 接纳待核对：缺少依据' end", [workA]);
    await f.restart();
    expect((await itemOf(f, workA)).status).toBe('running');
    expect((await itemOf(f, workB)).status).toBe('needs_reconciliation');
    expect(f.sent.map(msg => msg.childId)).toEqual([workA]);
    expect(f.launches()).toBe(2);
  });

  it('两次核对并发读到同一未结启动时，每条回执只补一次，重复核对不再唤醒', async () => {
    const { f, workA, workB } = await waitingForEvidence();
    const admission = f.rt.admissionFor();
    await Promise.all([admission.recover(), admission.recover()]);
    await admission.recover();
    for (const id of [workA, workB]) {
      const native = `start-${id}`;
      expect((await startsOf(f, id)).launches).toEqual([expect.objectContaining({ status: 'accepted', native_message_id: native })]);
      expect(await inputs(f, id)).toEqual([{ status: 'received', native_message_id: native }]);
      expect(f.sent.filter(msg => msg.childId === id).map(msg => msg.text)).toEqual([`[24PA recover input: ${native}]`]);
    }
    expect(f.launches()).toBe(2);
  });

  it('存储里的会话不是这次运行的（父子会话不符）：不补记，待核对并写明哪一处不符', async () => {
    const { f, workA, workB } = await acceptedUnrecorded();
    // The session in the store was asked for by another session: its input is not this run's receipt.
    f.parents.set(workA, 'another-session');
    const launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.restart();

    expect(await startOf(f, workA)).toEqual({ launch: { status: 'claimed', run_id: expect.any(String), native_message_id: null }, input: { status: 'prepared', native_message_id: null } });
    const item = await itemOf(f, workA);
    expect(item.status).toBe('needs_reconciliation');
    expect(item.progress).toContain('待核对');
    expect(item.progress).toContain('父子会话与这次运行不符');
    // Nothing is sent for it. The other run, whose receipt the check did write, is asked to go on.
    expect(f.launches()).toBe(launchesBefore);
    expect(f.sent.slice(sentBefore).map(sent => sent.childId)).toEqual([workB]);
    expect(await results(f)).toEqual([]);
  });

  it('同一执行标识对应两条原生输入：不任选其一补记，待核对并写明', async () => {
    const { f, workA, workB } = await acceptedUnrecorded();
    const history = f.histories.get(workA);
    history.push({ type: 'agent/inbox/spliced', data: { target: 'nextTurn', inserted: [{ ...history[1].data, id: 'start-again' }] } });
    const launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.restart();

    expect((await startOf(f, workA)).launch).toMatchObject({ status: 'claimed', native_message_id: null });
    const item = await itemOf(f, workA);
    expect(item.status).toBe('needs_reconciliation');
    expect(item.progress).toContain('两条输入带着同一次执行的标识');
    // Nothing is sent for it. The other run, whose receipt the check did write, is asked to go on.
    expect(f.launches()).toBe(launchesBefore);
    expect(f.sent.slice(sentBefore).map(sent => sent.childId)).toEqual([workB]);
    expect(await results(f)).toEqual([]);
  });

  it('第一次核对时会话还不在存储里，后来在了：下一次轮询补记，再沿原运行核对', async () => {
    const { f, workA, workB } = await acceptedUnrecorded({ hostFlushed: false, dispatchTickMs: 20 });
    const launchesBefore = f.launches(), sentBefore = f.sent.length;
    await f.restart();
    await until(async () => (await itemOf(f, workA)).progress?.includes('找不到这次运行的原会话'), 'the first check to find nothing');

    // The store is found to hold what it took: one with the turn done, one with the input still untaken.
    const later = await nativeInput(f, workA);
    f.histories.set(workA, [{ type: 'turn/start', data: { turn: 1 } }, { type: 'user/message', data: later },
      { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '日程已经查好。' }] } } },
      { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } }]);
    f.histories.set(workB, [{ type: 'turn/start', data: { turn: 1 } }, { type: 'user/message', data: await nativeInput(f, workB) }]);

    await vi.waitFor(async () => expect((await itemOf(f, workA)).status).toBe('completed'));
    expect(await startOf(f, workA)).toEqual({ launch: { status: 'accepted', run_id: expect.any(String), native_message_id: later.id }, input: { status: 'received', native_message_id: later.id } });
    expect(await results(f)).toEqual([{ key: `workitem:${workA}:result:t1`, text: '「日程查询」已完成：\n日程已经查好。', target: 'owner', channel: 'feishu' }]);
    // The other run's store shows its turn still open as the process left it: the receipt is written and the run
    // is asked to go on where it is — once, in its own session — not left to be checked.
    await vi.waitFor(async () => expect((await startOf(f, workB)).launch.status).toBe('accepted'));
    expect(await itemOf(f, workB)).toMatchObject({ status: 'running' });
    expect((await itemOf(f, workB)).progress).not.toContain('待核对');
    expect(f.sent.slice(sentBefore)).toEqual([expect.objectContaining({ childId: workB, text: `[24PA recover input: start-${workB}]` })]);
    expect(f.launches()).toBe(launchesBefore);
  });

  it('交办是因为别的事情待核对：核对启动不放下它去运行，它原来留着的话不改，后面补上启动核对所缺的证据', async () => {
    const { f, workA, workB } = await acceptedUnrecorded({ hostFlushed: false });
    // Something else about the work is waiting to be checked meanwhile — a tool result with no receipt, say.
    await f.rows("update pa24.work_item set status = 'needs_reconciliation', progress = $2 where id = $1", [workA, '工具结果待核对：日历写入没有回执。']);
    const launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.restart();

    const item = await itemOf(f, workA);
    // What it waited for is still said first; what the launch check found missing is said after it, once.
    expect(item.status).toBe('needs_reconciliation');
    expect(item.progress).toBe('工具结果待核对：日历写入没有回执。启动核对所缺：宿主里找不到这次运行的原会话，尚未写入或从未建立。');
    expect((await itemOf(f, workB)).progress).toContain('待核对');
    await nothingElse(f, launchesBefore, sentBefore);

    // Told once: a process started again finds the evidence already said and writes nothing more.
    await f.restart();
    expect(await itemOf(f, workA)).toEqual(item);
  });

  it('交办是因为别的事情待核对、上面却还没有一句话：启动核对所缺的证据照样写上去', async () => {
    const { f, workA } = await acceptedUnrecorded({ hostFlushed: false });
    await f.rows("update pa24.work_item set status = 'needs_reconciliation', progress = null where id = $1", [workA]);
    expect((await itemOf(f, workA)).progress).toBeNull();

    await f.restart();

    const item = await itemOf(f, workA);
    expect(item.status).toBe('needs_reconciliation');
    expect(item.progress).toBe('启动核对所缺：宿主里找不到这次运行的原会话，尚未写入或从未建立。');
    // Told once.
    await f.restart();
    expect(await itemOf(f, workA)).toEqual(item);
  });

  it('宿主明确不肯启动、回执又写不进去：不被当成成功；下一轮核对在宿主里找不到输入，交办照常记为失败', async () => {
    const { f, call } = await opened(cleanup, { dispatchTickMs: 20 });
    f.setStartHook(async () => { throw Object.assign(new Error('宿主拒绝启动。'), { outcome: 'rejected' }); });
    await f.rows(FAULT);
    ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] }));
    const workA = (await f.rows('select id from pa24.work_item'))[0].id;
    expect((await itemOf(f, workA)).status).toBe('running');
    await f.rows('drop trigger launch_receipt_fault');

    // The store has nothing of this run: the check does not take the claim for a start, and the host's own refusal is the outcome.
    await vi.waitFor(async () => expect((await startOf(f, workA)).launch?.status).toBe('rejected'));
    expect(await itemOf(f, workA)).toEqual({ status: 'failed', progress: 'Worker 未启动：宿主拒绝启动。' });
    expect(f.launches()).toBe(1);
  });

  it('宿主的存储读不出来（不是查无会话）：不当成「原会话不在」，启动这件事不下结论、只记一条告警', async () => {
    const { f, workA } = await acceptedUnrecorded({ hostFlushed: false, dispatchTickMs: 20 });
    const get = f.ctx.get;
    f.ctx.get = name => name === 'sessionPersistence' ? { open: async () => { throw Object.assign(new Error('history unreadable'), { name: 'SessionPersistenceCorruptionError' }); } } : get(name);
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await f.restart();
      // Each start whose check failed is said, once.
      await vi.waitFor(async () => expect(warned.mock.calls.flat().map(String).filter(text => text.includes('启动回执未核对'))).toHaveLength(2));
      // Not decided by the start's check: the claim is as it was, and the item does not say the session is absent.
      expect(await startOf(f, workA)).toMatchObject({ launch: { status: 'claimed', native_message_id: null } });
      expect((await itemOf(f, workA)).progress).not.toContain('找不到这次运行的原会话');
      // A fault that stays is said once, not at every poll.
      await ticks(120);
      expect(warned.mock.calls.flat().map(String).filter(text => text.includes('启动回执未核对'))).toHaveLength(2);
    } finally { warned.mockRestore(); }
    expect(f.launches()).toBe(2);
  });

  it('活会话要先等宿主确认持久化再读：确认不了就不读，也不去问存储', async () => {
    const { readHostSession } = await import('../../lib/host-turn.js');
    let reads = 0;
    const live = { id: 's1', header: { cwd: '/ws' }, ownEvents: () => { reads++; return []; } };
    const ctx = { sessions: { get: () => live, flush: async () => false }, get: () => ({ open: async () => { reads++; throw new Error('the store must not be asked'); } }) };
    await expect(readHostSession(ctx, 's1')).rejects.toThrow('宿主尚未确认持久化运行证据。');
    expect(reads).toBe(0);
  });

  it('交办已经结束（主人叫停）：核对启动找不到证据，也不改写它', async () => {
    const { f, workA, workB } = await acceptedUnrecorded({ hostFlushed: false });
    await f.rows("update pa24.work_item set status = 'stopped', progress = $2 where id = $1", [workA, '本人要求停止；已完成及待核对的外部效果保留']);
    const launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.restart();

    expect(await itemOf(f, workA)).toEqual({ status: 'stopped', progress: '本人要求停止；已完成及待核对的外部效果保留' });
    expect((await startOf(f, workA)).launch.status).toBe('claimed');
    expect((await itemOf(f, workB)).status).toBe('needs_reconciliation');
    await nothingElse(f, launchesBefore, sentBefore);
  });

  it('进程没有丢、宿主有没有启动说不清：核对时写明缺什么，也留着宿主自己说的原因', async () => {
    const { f, call } = await opened(cleanup, { dispatchTickMs: 20, startAgainDelayMs: 3_600_000 });
    f.setStartHook(async () => { throw new Error('启动请求没有回音。'); });
    ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] }));
    const workA = (await f.rows('select id from pa24.work_item'))[0].id;
    await vi.waitFor(async () => expect((await itemOf(f, workA)).progress).toContain('宿主里找不到'));

    const item = await itemOf(f, workA);
    expect(item.status).toBe('needs_reconciliation');
    expect(item.progress).toContain('Worker 接纳待核对：启动请求没有回音。');
    expect(item.progress).toContain('宿主里找不到这次运行的原会话');
    expect((await startOf(f, workA)).launch).toMatchObject({ status: 'unknown', native_message_id: null });
    await nothingElse(f, 1, 0);
  });

  it('宿主有没有启动说不清、它的存储里又没有这次运行的会话，领取已过了一会儿：重新启动一次；宿主自己说的原因留在被放弃的那次启动上', async () => {
    const { f, call } = await opened(cleanup, { dispatchTickMs: 20, startAgainDelayMs: 80 });
    f.setStartHook(async () => { throw new Error('启动请求没有回音。'); });
    ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] }));
    const [workA] = await f.rows('select id, execution_id from pa24.work_item');
    await vi.waitFor(async () => expect((await itemOf(f, workA.id)).progress).toContain('宿主里找不到'));
    // The host's trouble is over by the time the work is started again.
    f.setStartHook(null);

    // The start was made a moment ago, and the host made no session for it: once that has held past the while in
    // which the host might still be making one, the work is started again — once, in another session.
    await vi.waitFor(async () => expect((await executionOf(f, workA.id)).recovery_gen).toBe(1));
    const { launches, runs } = await startsOf(f, workA.id);
    expect(f.launches()).toBe(2);
    // The first attempt made no session; the second is asked for the work's other one.
    expect(f.launched.map(entry => entry.spec.childId)).toEqual([(await executionOf(f, workA.id)).child_session_id]);
    expect(launches.map(launch => launch.status)).toEqual(['abandoned', 'accepted']);
    expect(launches[0].reason).toContain('启动请求没有回音');
    expect(launches[0].reason).toContain('已另行启动');
    expect(runs.map(run => run.status)).toEqual(['rejected', 'running']);
    expect(f.sent).toEqual([]);
    expect(await results(f)).toEqual([]);

    // The second start's turn ends with the work done: its result goes out once, under the work's second generation.
    expect(await f.finishWork(workA.id, '日程已经查好。')).toEqual(expect.any(String));
    expect((await itemOf(f, workA.id)).status).toBe('completed');
    expect(await results(f)).toEqual([{ key: `workitem:${workA.id}:result:t1:g1`, text: '「日程查询」已完成：\n日程已经查好。', target: 'owner', channel: 'feishu' }]);
    // Asked of the host twice in all, and never a third time.
    await f.restart();
    expect(f.launches()).toBe(2);
  });
});

// The managed business Skill the entry accepted starts through the same run admission; what the Skill run
// module makes of the run afterwards is its own account. Here: what the admission writes back, and that it
// leaves the module a run whose first input is on record.
describe('受管业务 Skill 的启动断点', () => {
  const SKILL_TEXT = '下班前把到期待办列出来', SKILL_QUOTE = '把到期待办列出来', MESSAGE = `查一下明天下午的日程，${SKILL_TEXT}，标上来源`;
  /** One owner message with a schedule query and a request for the managed business Skill `todo-digest`, which
   * the workspace allows. `startCalendar` gives the slot to the query; `dispatchSkill` accepts the Skill's item. */
  async function skillOpened(options = {}) {
    const f = await routingFixture({ router: true, ...options }); cleanup.push(() => f.cleanup());
    const skill = await managedSkill(f.rt.db);
    await f.rt.workspacePreferences.update({ enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'], extraBusinessSkills: [skill.entry.name] });
    await ownerMessage(f, 'om_skill', MESSAGE);
    const { call } = await leadTurn(f, 1, 'om_skill');
    ok(await call('pa24_route', { items: [{ quote: A, role: 'calendar', title: '日程查询' }, { quote: SKILL_QUOTE, role: 'skill', title: '到期待办' }] }));
    const startCalendar = async () => ok(await call('pa24_route', { decisions: [{ quote: A, line: LINE_A }] })).results[0];
    const dispatchSkill = () => call('pa24_route', { decisions: [{ quote: SKILL_QUOTE, line: '到期待办：列出今天到期的待办', skill: skill.entry.name, note: '只读待办，不改待办' }] })
      .then(ok).then(answer => answer.results[0]);
    return { f, skill, call, startCalendar, dispatchSkill };
  }
  /** The Skill run started while the ledger could not record the host's answer: the host took the first input. */
  async function skillStartedUnrecorded({ hostFlushed = true, ...options } = {}) {
    const opened = await skillOpened(options);
    opened.f.host.flushed = hostFlushed;
    await opened.f.rows(FAULT);
    await opened.dispatchSkill();
    await until(() => opened.f.launches() === 1, 'the host to take the first input');
    await until(async () => (await opened.f.rows('select status from pa24.run_launch'))[0]?.status === 'claimed', 'the claim to be on record without an answer');
    await opened.f.rows('drop trigger launch_receipt_fault');
    return opened;
  }
  /** The Skill run and what is on record of its start; a Worker of the same message has records of its own. */
  const skillStart = async f => {
    const run = (await f.rows('select id, status, progress, session_id from pa24.skill_run'))[0];
    return { run, launch: (await f.rows('select id, executor, status, native_message_id from pa24.run_launch where id = $1', [run.id]))[0],
      inputs: await f.rows('select run_id, message_id, accepted, session_id from pa24.skill_run_input where run_id = $1', [run.id]) };
  };

  it('重启后：在原运行上补回宿主保留的那同一个原生消息 ID，原输入记为已接纳；不重新启动', async () => {
    const { f } = await skillStartedUnrecorded();
    const launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.restart();

    const { launch, run, inputs } = await skillStart(f);
    expect(launch).toEqual({ id: run.id, executor: 'skill', status: 'accepted', native_message_id: `start-${run.session_id}` });
    // The same run, the same session: the input the host kept is the run's own first input, on record now.
    expect(run.status).not.toBe('pending');
    // The run module reads that session the same way, and does not say the original run's history is missing.
    expect(run.progress).not.toContain('没有可核验的原运行历史');
    expect(inputs).toEqual([{ run_id: run.id, message_id: `start-${run.session_id}`, accepted: true, session_id: run.session_id }]);
    expect(f.launches()).toBe(launchesBefore);
    expect(f.sent.length).toBe(sentBefore);
    expect(await results(f)).toEqual([]);
  });

  it('原会话里只有一条不是这次运行的首条输入：不当成回执，不补记', async () => {
    const { f } = await skillStartedUnrecorded();
    // The session the host kept holds an input, but not this run's: some other message altogether.
    const [run] = await f.rows('select id, session_id from pa24.skill_run');
    f.histories.get(run.session_id)[1] = { type: 'user/message', data: { id: 'another-message', source: { kind: 'agent-message', senderSessionId: 'someone' },
      content: [{ type: 'text', text: '与这次运行无关的一条消息' }] } };
    const launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.restart();

    const { launch } = await skillStart(f);
    expect(launch).toMatchObject({ id: run.id, status: 'claimed', native_message_id: null });
    expect(f.launches()).toBe(launchesBefore);
    expect(f.sent.length).toBe(sentBefore);
    expect(await results(f)).toEqual([]);
  });

  it('进程没有丢，只是回执写不进去：运行不被打断，下一次轮询在原运行上补记', async () => {
    const { f } = await skillStartedUnrecorded({ dispatchTickMs: 20 });
    const workId = (await f.rows('select id from pa24.work_item'))[0].id;
    const progress = (await itemOf(f, workId)).progress, launchesBefore = f.launches(), sentBefore = f.sent.length;
    expect((await itemOf(f, workId)).status).toBe('running');

    await vi.waitFor(async () => expect((await skillStart(f)).launch.status).toBe('accepted'));

    const { launch, run } = await skillStart(f);
    expect(launch).toMatchObject({ status: 'accepted', native_message_id: `start-${run.session_id}` });
    // Nothing was ever the matter with the work as far as it shows: it says what it said before. (The run's
    // own journal of its first input is the run module's to keep from the live session, not written here.)
    expect(await itemOf(f, workId)).toEqual({ status: 'running', progress });
    expect(f.launches()).toBe(launchesBefore);
    expect(f.sent.length).toBe(sentBefore);
  });

  it('宿主的存储里没有这个会话：不补记、不重新启动，运行和交办待核对——交办上留着启动核对写明的所缺证据，运行模块自己找到的同一件事只记在运行上', async () => {
    const { f } = await skillStartedUnrecorded({ hostFlushed: false });
    const original = f.launched[0].spec.childId;
    const events = f.agents.get(original).session.ownEvents();
    const launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.restart();

    const { launch, run } = await skillStart(f);
    expect(launch).toMatchObject({ id: run.id, status: 'claimed', native_message_id: null });
    expect(run.status).toBe('needs_reconciliation');
    expect(run.progress).toContain('没有可核验的原运行历史');
    // The launch check said first, on the item, what the host's store is missing; the run module's recovery found
    // the same lack from its own side, and does not replace that account with its plainer one.
    expect(await f.rows('select status, progress from pa24.work_item')).toEqual([{ status: 'needs_reconciliation',
      progress: 'Skill 运行接纳待核对：宿主里找不到这次运行的原会话，尚未写入或从未建立。没有重新启动，也没有重发；请核对原会话后决定。' }]);
    expect(f.launches()).toBe(launchesBefore);
    expect(f.sent.length).toBe(sentBefore);
    expect(await results(f)).toEqual([]);
    // A late receipt can be recorded, but cannot override the Skill's own terminal hold.
    f.histories.set(original, events);
    await f.restart();
    expect(await skillStart(f)).toMatchObject({ launch: { status: 'accepted' }, run: { status: 'needs_reconciliation' } });
    expect(await f.rows('select status, waiting_launch_id from pa24.work_item')).toEqual([{ status: 'needs_reconciliation', waiting_launch_id: null }]);
    await nothingElse(f, launchesBefore, sentBefore);
  });

  /** The Skill's item accepted behind a Worker that takes the only slot, then the slot freed with no poll run. */
  async function skillQueuedBehindCalendar(options = {}) {
    const opened = await skillOpened({ config: { maxWorkers: 1 }, ...options });
    const calendar = await opened.startCalendar();
    await until(() => opened.f.launches() === 1, 'the Worker to take the slot');
    const result = await opened.dispatchSkill();
    expect((await opened.f.rows('select status from pa24.skill_run'))).toEqual([expect.objectContaining({ status: 'pending' })]);
    await opened.f.rt.repos.workItems.update(calendar.workId, { status: 'completed' });
    return { ...opened, result };
  }

  it('受管业务 Skill，占名额之前退出：重启后启动一次，沿用的就是待启动的那个原运行 ID；再重启新增 0', async () => {
    const { f, result } = await skillQueuedBehindCalendar({ dispatchTickMs: 20 });
    const [run] = await f.rows('select id, status, session_id from pa24.skill_run');
    expect(await f.rows('select id from pa24.run_launch where id = $1', [run.id])).toEqual([]);

    await f.restart();
    await vi.waitFor(async () => expect(f.launches()).toBe(2));

    expect(await skillStart(f)).toMatchObject({ launch: { id: run.id, executor: 'skill', status: 'accepted', native_message_id: `start-${run.session_id}` }, run: { id: run.id } });
    expect(f.launched.filter(entry => entry.spec.childId === run.session_id)).toHaveLength(1);
    expect(await f.rows('select count(*) as n from pa24.skill_run')).toEqual([{ n: 1 }]);

    await f.restart();
    await ticks(60);
    expect(f.launches()).toBe(2);
  });

  it('受管业务 Skill，占了名额、还没领取提交就退出：重启后在原运行上启动一次，运行不被当成丢了历史；再重启新增 0', async () => {
    const { f, result } = await skillQueuedBehindCalendar();
    // The admission's own first step, as the process ran it before it was lost: the run has the slot, the
    // submit is not claimed.
    expect(await f.rt.admissionFor().admit(result.workId)).toEqual({ admitted: true, run: { kind: 'skill', runId: expect.any(String) } });
    const [run] = await f.rows('select id, status, session_id from pa24.skill_run');
    expect([run.status, await f.rows('select id from pa24.run_launch where id = $1', [run.id])]).toEqual(['running', []]);
    expect(f.launches()).toBe(1);

    await f.restart();

    expect(await skillStart(f)).toMatchObject({ launch: { id: run.id, executor: 'skill', status: 'accepted', native_message_id: `start-${run.session_id}` },
      run: { id: run.id, status: 'running' } });
    expect(f.launched.filter(entry => entry.spec.childId === run.session_id)).toHaveLength(1);
    expect(f.launches()).toBe(2);

    await f.restart();
    await ticks(60);
    expect(f.launches()).toBe(2);
  });
});

/** E's two items accepted with one slot between them: A takes it, B waits. A's slot is then set free, and no
 * poll has given it to B: B is accepted and queued, and nothing has been started for it. */
async function oneQueued(cleanup, options = {}) {
  const { f, call } = await opened(cleanup, { config: { maxWorkers: 1 }, ...options });
  const accepted = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }, { quote: B, line: LINE_B }] }));
  await until(() => f.launches() === 1, 'the first Worker to take the only slot');
  await f.rt.repos.workItems.update(accepted.results.find(result => result.quote === A).workId, { status: 'completed' });
  return { f, waiting: accepted.results.find(result => result.quote === B).workId };
}

// Breakpoint A: the plugin's process is lost after the entry's acceptance was committed and before the submit was
// claimed. No claim on record proves the host was never asked, so the start is made once on the next start —
// on the run and the execution the acceptance had already prepared.
describe('断点 A：接纳已经提交，提交还没有领取', () => {
  const LINE = { [A]: LINE_A, [B]: LINE_B };
  /** `second` accepted while `first` takes the only slot of the workspace: accepted, queued, nothing started for it. */
  async function queuedBehindFirst(cleanup, options, second = B) {
    const { f, call } = await opened(cleanup, { dispatchTickMs: 20, config: { maxWorkers: 1 }, ...options });
    const first = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }, { quote: B, line: LINE_B }] }));
    const waiting = first.results.find(result => result.quote === second).workId;
    await until(() => f.launches() === 1, 'the first Worker to take the slot');
    const occupant = first.results.find(result => result.quote !== second).workId;
    // The slot is free again, and no poll has run yet to give it to the one that waits.
    await f.rt.repos.workItems.update(occupant, { status: 'completed' });
    return { f, call, workId: waiting };
  }
  const workerStart = async (f, workItemId) => ({
    item: (await f.rows('select status, execution_id, recovery_gen from pa24.work_item where id = $1', [workItemId]))[0],
    runs: await f.rows('select id, work_item_id from pa24.worker_run where work_item_id = $1', [workItemId]),
    input: (await f.rows('select i.status, i.native_message_id from pa24.worker_run_input i join pa24.worker_run r on r.id = i.run_id where r.work_item_id = $1', [workItemId])),
    launches: (await f.rows('select id, status, native_message_id from pa24.run_launch where work_item_id = $1', [workItemId])),
  });

  it('专业 Worker，占名额之前退出：重启后由派发循环启动一次，首轮恰有一条 WorkerRun；再重启新增 0', async () => {
    const { f, workId } = await queuedBehindFirst(cleanup);
    const before = await workerStart(f, workId);
    expect(before.item.status).toBe('queued');
    expect([before.runs, before.input, before.launches]).toEqual([[], [], []]);
    expect(f.launches()).toBe(1);

    await f.restart();
    // Real time passes here: the poll that starts waiting work runs on its own timer.
    await vi.waitFor(async () => expect(f.launches()).toBe(2));

    const after = await workerStart(f, workId);
    expect(after.item.status).toBe('running');
    expect(after.runs).toHaveLength(1);
    expect(after.input).toEqual([{ status: 'received', native_message_id: `start-${workId}` }]);
    expect(after.launches).toEqual([{ id: after.item.execution_id, status: 'accepted', native_message_id: `start-${workId}` }]);
    expect(f.launched.filter(entry => entry.spec.childId === workId)).toHaveLength(1);

    await f.restart();
    await ticks(60);
    expect(f.launches()).toBe(2);
    expect((await workerStart(f, workId)).runs).toHaveLength(1);
  });

  it('专业 Worker，占了名额、还没领取提交就退出：重启后在原执行上启动一次，不另开 WorkerRun；再重启新增 0', async () => {
    const { f, workId } = await queuedBehindFirst(cleanup);
    // The admission's own first step, as the process ran it before it was lost: the slot is taken, the run and
    // its first input are bound, and the submit is not claimed.
    await f.rt.admissionFor().admit(workId);
    const before = await workerStart(f, workId);
    expect(before.item.status).toBe('running');
    expect(before.runs).toHaveLength(1);
    expect(before.input).toEqual([{ status: 'prepared', native_message_id: null }]);
    expect(before.launches).toEqual([]);
    expect(f.launches()).toBe(1);

    await f.restart();

    const after = await workerStart(f, workId);
    expect(after.item).toEqual({ ...before.item, status: 'running' });
    expect(after.runs).toEqual(before.runs);
    expect(after.input).toEqual([{ status: 'received', native_message_id: `start-${workId}` }]);
    expect(after.launches).toEqual([{ id: before.item.execution_id, status: 'accepted', native_message_id: `start-${workId}` }]);
    expect(f.launches()).toBe(2);
    expect(f.launched.filter(entry => entry.spec.childId === workId)).toHaveLength(1);

    await f.restart();
    await ticks(60);
    expect(f.launches()).toBe(2);
    expect((await workerStart(f, workId)).runs).toEqual(before.runs);
  });

  it('断点 A 重启后启动的那一次，账本存不下宿主的答复：交办照样不动；账本能写了答复补上，运行办完', async () => {
    const { f, workId } = await queuedBehindFirst(cleanup);
    await f.rt.admissionFor().admit(workId);
    await f.rows(FAULT);
    const before = await workerStart(f, workId);
    expect(f.launches()).toBe(1);

    await f.restart();
    await until(() => f.launches() === 2, 'the Worker to be started once on the original execution');

    // Started once, on the execution the acceptance had made; the answer is not on record and the item is not blamed.
    const held = await workerStart(f, workId);
    expect(held.item).toEqual({ ...before.item, status: 'running' });
    expect(held.runs).toEqual(before.runs);
    expect(held.input).toEqual([{ status: 'prepared', native_message_id: null }]);
    expect(held.launches).toEqual([{ id: before.item.execution_id, status: 'claimed', native_message_id: null }]);
    expect(f.launched.filter(entry => entry.spec.childId === workId)).toHaveLength(1);

    await f.rows('drop trigger launch_receipt_fault');
    await vi.waitFor(async () => expect((await workerStart(f, workId)).launches[0].status).toBe('accepted'));
    expect((await workerStart(f, workId)).input).toEqual([{ status: 'received', native_message_id: `start-${workId}` }]);
    await f.finishWork(workId);
    expect((await itemOf(f, workId)).status).toBe('completed');
    expect(f.launches()).toBe(2);
  });

  it('正在启动途中的交办不算「还没启动」：占了名额、提交还没领取的这一瞬，不会被另起一次启动', async () => {
    const { f, call } = await opened(cleanup);
    const admission = f.rt.admissionFor(), admit = admission.admit.bind(admission);
    let letGo = () => {};
    const held = new Promise(resolve => { letGo = resolve; });
    admission.admit = async id => { const result = await admit(id); await held; return result; };
    const deciding = call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] });
    try {
      await until(async () => (await f.rows("select id from pa24.work_item where status = 'running' and execution_id is not null")).length === 1, 'the slot to be taken');
      // The slot is taken and the submit is not claimed: the start is under way, not owed.
      expect(await admission.pendingStarts()).toEqual([]);
    } finally { letGo(); }
    ok(await deciding);
    f.endTurn(1, [E], '已经安排好了。');
    await until(() => f.launches() === 1, 'the Worker to be started once');
    expect(await admission.pendingStarts()).toEqual([]);
    expect(f.launches()).toBe(1);
  });

  it('启动这一步的答复：宿主收下了、账本存不下——按「已启动」答复；宿主明确拒绝、账本也存不下——按「未启动」答复', async () => {
    const taken = await oneQueued(cleanup, { dispatchTickMs: 3_600_000 });
    await taken.f.rows(FAULT);
    expect(await taken.f.rt.admissionFor().start(taken.waiting)).toEqual({ started: true, nativeMessageId: `start-${taken.waiting}` });
    expect(await itemOf(taken.f, taken.waiting)).toMatchObject({ status: 'running' });
    expect((await startOf(taken.f, taken.waiting)).launch.status).toBe('claimed');

    const refused = await oneQueued(cleanup, { dispatchTickMs: 3_600_000 });
    refused.f.setStartHook(async () => { throw Object.assign(new Error('宿主拒绝启动。'), { outcome: 'rejected' }); });
    await refused.f.rows(FAULT);
    expect(await refused.f.rt.admissionFor().start(refused.waiting)).toEqual({ started: false, reason: 'failed', uncertain: false, error: '宿主拒绝启动。' });
    // Not ended yet either: the refusal goes on record first.
    expect(await itemOf(refused.f, refused.waiting)).toMatchObject({ status: 'running' });
    expect((await startOf(refused.f, refused.waiting)).launch.status).toBe('claimed');
  });

  it('领取提交已入账、宿主其实还没被调用（丢在两者之间）：与「已接纳、会话没到存储」留下同一份本地记录，分不出来——也就同样办理：过了一会儿各重新启动一次，原来的会话始终没被叫', async () => {
    const { f, waiting } = await oneQueued(cleanup);
    await f.rt.admissionFor().admit(waiting);
    // The admission's own second step of the start, as the lost process had made it: the claim is on record and
    // the host was not asked.
    const [input] = await f.rows("select id, run_id from pa24.work_input where work_item_id = $1 and kind = 'start'", [waiting]);
    await f.rt.repos.runLaunches.claim({ id: input.id, executor: 'worker', run_id: input.run_id, work_item_id: waiting }, f.rt.db);
    expect(f.launches()).toBe(1);
    // What a start the host did take, whose session never reached the store, leaves: the same rows.
    const lost = await acceptedUnrecorded({ hostFlushed: false });
    expect(await f.rows('select executor, status, native_message_id from pa24.run_launch where id = $1', [input.id]))
      .toEqual(await lost.f.rows('select executor, status, native_message_id from pa24.run_launch where work_item_id = $1', [lost.workA]));

    for (const started of [f, lost.f]) { started.options.dispatchTickMs = 20; started.options.startAgainDelayMs = 60; }
    await f.restart();
    await lost.f.restart();

    // Nothing tells the two apart, and nothing of either can have run where the host kept no session for it: each
    // is started again, once, in another session — the one the host was first asked for is never asked for again.
    await vi.waitFor(async () => expect((await executionOf(f, waiting)).recovery_gen).toBe(1));
    await vi.waitFor(async () => expect((await executionOf(lost.f, lost.workA)).recovery_gen).toBe(1));
    expect(f.launches()).toBe(2);
    // Both of its items: the first Worker's start, and the other start made for each.
    await vi.waitFor(() => expect(lost.f.launches()).toBe(4));
    expect(f.launched.filter(entry => entry.spec.childId === waiting)).toHaveLength(0);
    expect((await startsOf(f, waiting)).launches.map(launch => [launch.id, launch.status]))
      .toEqual([[input.id, 'abandoned'], [(await executionOf(f, waiting)).execution_id, 'accepted']]);
    expect((await startsOf(lost.f, lost.workA)).launches.map(launch => launch.status)).toEqual(['abandoned', 'accepted']);
    expect(await results(f)).toEqual([]);
    expect(await results(lost.f)).toEqual([]);
  });

  it('不是断点：主人给办完的交办补充，接续的那一代执行本来就不领取提交——重启核对不把它当成没启动', async () => {
    const { f, workA, workB } = await acceptedUnrecorded({ dispatchTickMs: 20 });
    await vi.waitFor(async () => expect((await itemOf(f, workA)).status).toBe('running'));
    const result = await f.finishWork(workA, '已经办好了。');
    await reply(f, 'om_later', F, result);
    await handled(f, 'om_later');
    expect(await runsOf(f, workA)).toBe(2);
    const continuing = () => f.rows('select status, progress, recovery_gen from pa24.work_item where id = $1', [workA]);
    expect(await continuing()).toEqual([{ status: 'running', progress: '继续处理', recovery_gen: 1 }]);
    const launchesBefore = f.launches();

    // Real time passes: the poll that checks starts runs on its own timer.
    await ticks(150);
    expect(await f.rt.admissionFor().pendingStarts()).toEqual([]);
    expect(await continuing()).toEqual([{ status: 'running', progress: '继续处理', recovery_gen: 1 }]);
    expect(f.launches()).toBe(launchesBefore);
  });
});

// The same breakpoints where the product has them by default: the entry off, a professional Worker's work
// delegated through pa24_delegate and started by the dispatcher itself. Nothing there claims a submit or keeps the
// host's answer — a restart has the ledger's run, and what the host's store kept of the session.
describe('缺省路径：隔离入口关着，交办直接启动', () => {
  /** The entry off, as the product has it by default: one item the Lead delegates directly, which the host was
   * asked to start and did — its first input is in the session it made. The direct path keeps no receipt of that.
   * `flushed` false: the process was lost before the host's store was written, so the store has no session. */
  async function delegated(cleanup, { flushed = true, loseAnswer = false, beforeLoss, ...options } = {}) {
    const f = await routingFixture({ router: false, ...options });
    cleanup.push(() => f.cleanup());
    f.host.flushed = flushed;
    if (loseAnswer) {
      const accept = f.ctx.subagents.startActivation;
      f.ctx.subagents.startActivation = async spec => {
        await accept(spec);
        await beforeLoss?.(f, spec.childId);
        throw new Error('宿主答复中断');
      };
    }
    const accepted = await f.rt.delegate({ worker: 'memo', title: '日程查询', instruction: '查一下明天下午的日程' }, f.agents.get(f.access()));
    await until(() => f.launches() === 1, 'the host to be asked for the start');
    return { f, work: accepted.workId };
  }

  it.each([44, 45])('第 %i 版直接交办的启动答复丢失，重启只补记原运行的唯一首条输入', async version => {
    const { f, work } = await delegated(cleanup, { loseAnswer: true });
    const before = await executionOf(f, work);
    expect(before.status).toBe('needs_reconciliation');
    if (version === 44) {
      await rewindLedger(f.db, 44);
      await f.db.migrate();
    }
    await f.repos.workItems.update(work, { progress: '等待宿主确认' });
    await f.restart();
    expect(await executionOf(f, work)).toEqual({ ...before, status: 'running' });
    expect(await inputs(f, work)).toEqual([{ status: 'received', native_message_id: `start-${work}` }]);
    expect((await startsOf(f, work)).launches).toEqual([]);
    expect(f.sent.map(msg => msg.text)).toEqual([`[24PA recover input: start-${work}]`]);
    await nothingElse(f, 1, 1);
  });

  it('直接交办的启动答复丢失，证据迟到后并发核对只唤醒一次', async () => {
    const { f, work } = await delegated(cleanup, { loseAnswer: true, startAgainDelayMs: 0 });
    const saved = f.histories.get(work);
    f.histories.delete(work);
    await f.restart();
    expect((await itemOf(f, work)).status).toBe('needs_reconciliation');
    await nothingElse(f, 1, 0);
    f.histories.set(work, saved);
    const admission = f.rt.admissionFor();
    await Promise.all([admission.recover(), admission.recover()]);
    await admission.recover();
    expect((await itemOf(f, work)).status).toBe('running');
    expect(await inputs(f, work)).toEqual([{ status: 'received', native_message_id: `start-${work}` }]);
    expect(f.sent.map(msg => msg.text)).toEqual([`[24PA recover input: start-${work}]`]);
    await nothingElse(f, 1, 1);
  });

  it('直接交办在宿主答复期间已被工具阻断，答复中断不能把它改回启动等待', async () => {
    const { f, work } = await delegated(cleanup, { loseAnswer: true, beforeLoss: async (f, id) => {
      await f.repos.workerRuns.block((await executionOf(f, id)).active_worker_run_id, '工具结果待核对');
    } });
    await f.restart();
    expect(await itemOf(f, work)).toEqual({ status: 'needs_reconciliation', progress: '工具结果待核对' });
    await nothingElse(f, 1, 0);
  });

  it.each(['两条首输入', '其他输入', '工具待核对', '投递授权失效', '主人已停止'])('直接交办的启动答复丢失，%s 不唤醒也不重投', async why => {
    const { f, work } = await delegated(cleanup, { loseAnswer: true, startAgainDelayMs: 0 });
    const history = f.histories.get(work);
    if (why === '两条首输入') history.push({ type: 'user/message', data: await nativeInput(f, work, 'duplicate') });
    if (why === '其他输入') history[1].data.content = [{ type: 'text', text: '[24PA execution: another]' }];
    if (why === '工具待核对') await f.repos.workerRuns.block((await executionOf(f, work)).active_worker_run_id, '工具结果待核对');
    if (why === '投递授权失效') await f.rows("update pa24.work_item set delivery = 'feishu:other' where id = $1", [work]);
    if (why === '主人已停止') await f.repos.workItems.stopWithReceipt(work, 'stopped', '本人要求停止');
    await f.restart();
    expect((await itemOf(f, work)).status).toBe(why === '主人已停止' ? 'stopped' : 'needs_reconciliation');
    expect(await inputs(f, work)).toEqual([{ status: 'prepared', native_message_id: null }]);
    await nothingElse(f, 1, 0);
  });
  /** The host's store goes on to show the turn a wake opened ending with `output`, as the host writes a wake it
   *  already holds: in the step after the input it names. */
  function wentOnInTheStore(f, workItemId, output = '日程已经查好。') {
    f.histories.get(workItemId).push(
      { type: 'turn/end', data: { turn: 1, reason: { kind: 'interrupted' } } },
      { type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, removedCount: 0, inserted: [relayMessage(f.access(), [{ type: 'text', text: `[24PA recover input: start-${workItemId}]` }], 'continue-1')] } },
      { type: 'turn/start', data: { turn: 2 } },
      { type: 'user/message', data: relayMessage(f.access(), [{ type: 'text', text: '服务重启打断了上一回合，请接着办。' }], 'continue-1') },
      { type: 'assistant/message', data: { turn: 2, message: { content: [{ type: 'text', text: output }] } } },
      { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } });
  }

  it('宿主收下了首条输入、账本里没有回执（断点 B 的等价处）：重启后在原运行上补记宿主保留的那一个消息标识，原运行接着办——不重新启动，不重发', async () => {
    const { f, work } = await delegated(cleanup, { dispatchTickMs: 20 });
    expect(await inputs(f, work)).toEqual([{ status: 'prepared', native_message_id: null }]);
    const launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.restart();
    await vi.waitFor(() => expect(f.sent.length).toBe(sentBefore + 1));

    // The receipt is on the run's own input journal, with the id the host gave: no second run, and nothing asked
    // of the host again. The Worker's session is handed one control message naming the input the host holds.
    expect(await inputs(f, work)).toEqual([{ status: 'received', native_message_id: `start-${work}` }]);
    expect(f.sent.slice(sentBefore)).toEqual([{ parent: f.access(), childId: work, text: `[24PA recover input: start-${work}]`,
      texts: [`[24PA recover input: start-${work}]`] }]);
    expect(await itemOf(f, work)).toMatchObject({ status: 'running' });
    expect(await runsOf(f, work)).toBe(1);
    expect(f.launches()).toBe(launchesBefore);
    expect(await results(f)).toEqual([]);

    // The turn the wake opened ends with the work done: the item settles on it, and its result goes out once.
    wentOnInTheStore(f, work);
    await f.restart();

    expect((await itemOf(f, work)).status).toBe('completed');
    expect(await results(f)).toEqual([{ key: `workitem:${work}:result:t2`, text: '「日程查询」已完成：\n日程已经查好。', target: 'owner', channel: 'feishu' }]);
    expect(f.launches()).toBe(launchesBefore);
  });

  it('宿主的存储里没有这次运行的会话（进程在持久化之前丢了）：重启后重新启动一次——另开一条运行、另起一个会话，原来那次启动记为放弃；不重发，办完后结果送出一次', async () => {
    const { f, work } = await delegated(cleanup, { flushed: false, dispatchTickMs: 20, startAgainDelayMs: 0 });
    expect(f.histories.size).toBe(0);
    const first = await executionOf(f, work), launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.restart();
    await vi.waitFor(() => expect(f.launches()).toBe(launchesBefore + 1));

    // Nothing of the first start is with the host, so it cannot have run: the work is started again, once, on
    // another session — not by sending the first input to the old one again, and on no claim: the direct path
    // makes none.
    const item = await executionOf(f, work), { launches, runs } = await startsOf(f, work);
    expect(f.launches()).toBe(launchesBefore + 1);
    expect(f.launched.slice(launchesBefore).map(entry => entry.spec.childId)).toEqual([item.child_session_id]);
    expect(launches).toEqual([]);
    expect(item).toMatchObject({ id: work, status: 'running', recovery_gen: 1, child_session_id: expect.stringMatching(/^pa24-worker-session-/) });
    expect(item.child_session_id).not.toBe(work);
    expect(item.execution_id).not.toBe(first.execution_id);
    // Two runs: the first never began and says so — abandoned, not refused; the second is the work's run now.
    expect(await runsOf(f, work)).toBe(2);
    expect(runs[0]).toMatchObject({ id: first.active_worker_run_id, status: 'rejected', stop_reason: 'abandoned', progress: expect.stringContaining('已另行启动') });
    expect(runs[1]).toMatchObject({ id: item.active_worker_run_id, status: 'running', session_id: item.child_session_id });
    expect(await inputs(f, work)).toEqual([{ status: 'rejected', native_message_id: null }, { status: 'prepared', native_message_id: null }]);
    expect(f.sent.length).toBe(sentBefore);
    expect(await results(f)).toEqual([]);
    // The Worker's tools find the work from the session it was started on again, as from the first one.
    const session = f.agents.get(item.child_session_id).session;
    expect(await f.rt.workerActions.run({ action: 'no-such-action' }, f.agents.get(session.id))).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'no-such-action' });

    // The second start's turn ends with the work done: the item settles on it, and its result goes out once.
    await f.finishWork(work, '日程已经查好。');
    expect((await itemOf(f, work)).status).toBe('completed');
    expect(await results(f)).toEqual([{ key: `workitem:${work}:result:t1:g1`, text: '「日程查询」已完成：\n日程已经查好。', target: 'owner', channel: 'feishu' }]);

    // Started once: nothing is asked of the host again.
    await f.restart();
    expect(f.launches()).toBe(launchesBefore + 1);
    expect(await results(f)).toHaveLength(1);
  });

  it('宿主的存储里没有这个会话，但账上记着这次运行做完的一次调用：它可能改过什么——不重新启动，照旧待核对', async () => {
    const { f, work } = await delegated(cleanup, { flushed: false, dispatchTickMs: 20, startAgainDelayMs: 0 });
    await f.rows("insert into pa24.worker_run_call (id, run_id, tool, args, status) values ('call', $1, 'pa24_work', '{}', 'succeeded')",
      [(await executionOf(f, work)).active_worker_run_id]);
    const launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.restart();
    await ticks(300);

    expect(await executionOf(f, work)).toMatchObject({ status: 'needs_reconciliation', recovery_gen: 0 });
    expect((await itemOf(f, work)).progress).toBe('原生持久历史缺失、损坏或格式无法核验，请先核对原事项结果。');
    expect(await runsOf(f, work)).toBe(1);
    await nothingElse(f, launchesBefore, sentBefore);
  });

  it('重新启动的那一次也这样丢了：不再启动第二次——交办待核对，写明原因', async () => {
    const { f, work } = await delegated(cleanup, { flushed: false, dispatchTickMs: 20, startAgainDelayMs: 0 });
    await f.restart();
    await vi.waitFor(() => expect(f.launches()).toBe(2));
    const again = await executionOf(f, work), launchesBefore = f.launches(), sentBefore = f.sent.length;

    // The second start is lost as the first was: the host's store has no session of it either.
    await f.restart();
    await ticks(300);

    expect(await executionOf(f, work)).toMatchObject({ status: 'needs_reconciliation', recovery_gen: 1, execution_id: again.execution_id });
    expect((await itemOf(f, work)).progress).toBe('原生持久历史缺失、损坏或格式无法核验，请先核对原事项结果。');
    expect((await startsOf(f, work)).runs.map(run => run.status)).toEqual(['rejected', 'needs_reconciliation']);
    await nothingElse(f, launchesBefore, sentBefore);
  });

  it('这次启动才一会儿：宿主可能还在替它建会话——这时不重新启动，交办照常在运行；过了这一会儿再看，仍没有会话才重新启动', async () => {
    const { f, work } = await delegated(cleanup, { flushed: false, dispatchTickMs: 20, startAgainDelayMs: 400 });
    const first = await executionOf(f, work), launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.restart();
    await ticks(150);

    expect(await executionOf(f, work)).toMatchObject({ status: 'running', recovery_gen: 0, execution_id: first.execution_id });
    await nothingElse(f, launchesBefore, sentBefore);

    // Real time passes, and the dispatcher's poll looks again: still no session, so the work is started again.
    await vi.waitFor(() => expect(f.launches()).toBe(launchesBefore + 1), { timeout: 4000 });
    expect((await executionOf(f, work)).recovery_gen).toBe(1);
    expect(f.sent.length).toBe(sentBefore);
  });
});

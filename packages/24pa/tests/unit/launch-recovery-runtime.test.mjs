import { afterEach, describe, expect, it, vi } from 'vitest';
import { E, A, B, F, ITEMS, LINE_A, LINE_B, ok, opened, reply, handled, runsOf } from '../helpers/routing-followup.mjs';
import { routingFixture, ownerMessage, leadTurn, ticks, until } from '../helpers/routing-runtime.mjs';
import { managedSkill } from '../helpers/superagent-dispatch.mjs';
import { relayMessage } from '../helpers/relay.mjs';

// #351: the plugin's process is lost between the host's taking a run's first input and the ledger's getting the
// receipt. What is left is read on the next start — the ledger, and what the host's own store kept of the
// session — and the start is neither made again nor sent again. Capacity taken, a run marked running or a
// session that exists prove nothing by themselves: only the input the host kept does, and only as acceptance.
// What the run does with that acceptance on record is the lifecycle's own: left cut short, it is asked to go on
// in its session (#346, tests/unit/work-completion.test.mjs).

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

  it('宿主的存储里没有这个会话（进程在持久化之前丢了）：待核对，写明缺什么；不启动、不重发、不通知', async () => {
    const { f, workA, workB } = await acceptedUnrecorded({ hostFlushed: false });
    expect(f.histories.size).toBe(0);
    const launchesBefore = f.launches(), sentBefore = f.sent.length;

    await f.restart();

    for (const work of [workA, workB]) {
      const item = await itemOf(f, work);
      expect(item.status).toBe('needs_reconciliation');
      // What is missing is said in the owner's words, and so is what was read.
      expect(item.progress).toContain('待核对');
      expect(item.progress).toContain('宿主');
      expect((await startOf(f, work)).launch).toMatchObject({ status: 'claimed', native_message_id: null });
    }
    expect(f.launches()).toBe(launchesBefore);
    expect(f.sent.length).toBe(sentBefore);
    expect(await results(f)).toEqual([]);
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
    const { f, call } = await opened(cleanup, { dispatchTickMs: 20 });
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
    await f.rt.updateWorkspaceConfig({ enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'], extraBusinessSkills: [skill.entry.name] });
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

  it('领取提交已入账、宿主其实还没被调用（丢在两者之间）：与「已接纳但冷读缺失」留下同一份本地记录，同样待核对；宿主始终没被调用', async () => {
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

    await f.restart();

    // Nothing tells the two apart, so nothing may: no start is made for either, and each waits to be checked.
    const after = await workerStart(f, waiting);
    expect(after.item.status).toBe('needs_reconciliation');
    expect(await f.rows('select executor, status, native_message_id from pa24.run_launch where id = $1', [input.id]))
      .toEqual([{ executor: 'worker', status: 'claimed', native_message_id: null }]);
    expect(f.launches()).toBe(1);
    expect(f.launched.filter(entry => entry.spec.childId === waiting)).toHaveLength(0);
    await lost.f.restart();
    const checked = await itemOf(lost.f, lost.workA);
    expect(checked.status).toBe('needs_reconciliation');
    const progress = (await itemOf(f, waiting)).progress;
    expect(progress.slice(progress.indexOf('：'))).toBe(checked.progress.slice(checked.progress.indexOf('：')));
    expect(await results(f)).toEqual([]);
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

import { afterEach, describe, expect, it } from 'vitest';
import { E, A, F, ITEMS, LINE_A, ok, reply, handled, went, decisions, handed, ownerOutbox, runsOf, inboxRow, took, opened as openedWith } from '../helpers/routing-followup.mjs';
import { routingFixture, until, ticks } from '../helpers/routing-runtime.mjs';

// #352: two rules about work that no run is waiting for any more.
// - A run of work the entry accepted ends with supplements it never read. The owner's words reached nobody and
//   were answered by nobody: they go back to the entry to be evaluated again — unless they stopped the work.
// - Work the entry did not accept (made before the entry, or delegated directly) receives a supplement. With the
//   entry on it goes on only on the evidence its own record keeps; what is missing is said, nothing is invented.

const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });
const opened = (options = {}) => openedWith(cleanup, options);

/** One item of the owner's message accepted and running. Its Worker has read nothing but its first input. */
async function oneDispatched() {
  const { f, call } = await opened();
  const accepted = ok(await call('pa24_route', { items: [ITEMS[0]], decisions: [{ quote: A, line: LINE_A }] }));
  f.endTurn(1, [E], '已经安排好了。');
  return { f, workA: accepted.results[0].workId };
}
/** The entry is done with a reply to old work: it went where it belongs, or was refused. The legacy rule leaves
 * no disposition behind, so the row alone says. */
const settled = (f, eventId) => until(async () => ['delivered', 'admitted', 'rejected'].includes((await inboxRow(f, eventId))[0]?.status), `${eventId} to be handled`);
/** Waits in real time too: a process started again, and the entry it wakes, do not move on microtasks alone. */
async function eventually(check, what) {
  for (let waited = 0; waited < 10000; waited += 40) {
    if (await check()) return;
    await ticks(40);
  }
  throw new Error(`timed out waiting for ${what}`);
}
const supplements = (f, workId) => f.rows("select status, adopted_turn from pa24.worker_run_input where run_id = (select id from pa24.worker_run where work_item_id = $1) and scope->>'input' = 'followup' order by created_at", [workId]);
/** The owner quotes the original message with a supplement for the one item. It reaches the Worker unread; the
 * Lead's turn that saw it arrive has ended. */
async function supplemented() {
  const context = await oneDispatched();
  await reply(context.f, 'om_unread', F, `msg_${E}`);
  await handled(context.f, 'om_unread');
  expect((await supplements(context.f, context.workA)).at(-1)).toMatchObject({ status: 'received', adopted_turn: null });
  expect(leadHeard(context.f)).toHaveLength(0);
  return context;
}
const leadHeard = f => f.prompts.filter(prompt => prompt.requestId === 'feishu:om_unread');

describe('运行结束了，补充还没被读到', () => {
  it('交办办完时补充未被读到、没答过、也没交回：退回入口重新评估，写明是哪项交办、为什么；不新开运行', async () => {
    const { f, workA } = await supplemented();

    await f.finishWork(workA);
    // A quoted supplement goes to the Worker alone. The Lead sees it only after handback.
    await eventually(() => leadHeard(f).length === 1, 'the entry to take the supplement up again');
    expect(await f.rows('select seq, status from pa24.routing_eval e join pa24.trigger_event t on t.id = e.trigger_id where t.origin_event_id = $1 order by seq', ['om_unread']))
      .toEqual([{ seq: 1, status: 'active' }]);

    expect((await decisions(f, 'om_unread')).map(row => [row.kind, row.reason_code, row.work_item_id]))
      .toEqual([['attach', expect.any(String), workA], ['handback', 'ended_unread', workA]]);
    expect((await decisions(f, 'om_unread'))[1].route_note).toContain('没有被读到');
    // On record that the entry took it up again, for the run that ended without reading it.
    expect((await went(f, 'om_unread')).map(entry => entry.kind)).toEqual(['decision', 'reached', 'handback', 'reevaluated']);
    expect(JSON.stringify(leadHeard(f).at(-1))).toContain('没有被读到');
    expect(await runsOf(f, workA)).toBe(1);
    expect((await ownerOutbox(f)).map(row => row.key)).not.toContain('route-stopped:om_unread');
  });

  it('Lead 的回合还没结束时交办就办完了：先记账，等那一回合结束再交给 Lead', async () => {
    const { f, workA } = await oneDispatched();
    await reply(f, 'om_unread', F, `msg_${E}`);
    await handled(f, 'om_unread');
    await f.inject('om_other', '周五开会吗');
    await eventually(() => f.prompts.some(p => p.requestId === 'feishu:om_other'), 'another turn');
    await f.taken(2, 'om_other');

    await f.finishWork(workA);

    // On record and released; not with the Lead while its turn is open.
    await eventually(async () => (await decisions(f, 'om_unread')).some(row => row.kind === 'handback'), 'the handback to be on record');
    expect(await inboxRow(f, 'om_unread')).toEqual([{ status: 'delivered', request_id: 'handback:om_unread', error: null }]);
    expect(leadHeard(f)).toHaveLength(0);
    await f.endTurn(2, ['om_other'], '周五没有会议。');
    await eventually(() => leadHeard(f).length === 1, 'the entry to take the supplement up once the turn is over');
    expect(JSON.stringify(leadHeard(f)[0])).toContain('没有被读到');
    expect(await runsOf(f, workA)).toBe(1);
  });

  it('进程在交办办完、补充还没退回时丢了：重启后照样退回重评', async () => {
    const { f, workA } = await supplemented();
    // Ended, with the supplement still unread, when the process is lost before it could go back.
    await f.rt.repos.workItems.update(workA, { status: 'completed' });

    await f.restart();
    await eventually(() => leadHeard(f).length === 1, 'the unread supplement to go back to the entry');

    expect((await decisions(f, 'om_unread')).map(row => [row.kind, row.reason_code])).toEqual([['attach', expect.any(String)], ['handback', 'ended_unread']]);
    expect((await went(f, 'om_unread')).map(entry => entry.kind)).toEqual(['decision', 'reached', 'handback', 'reevaluated']);
    expect(JSON.stringify(leadHeard(f)[0])).toContain('没有被读到');
    expect(await runsOf(f, workA)).toBe(1);
  });

  it('交办是超时结束的、进程随后丢了：未读的补充照样退回重评，写明是超时结束——超时不是主人亲手停下的', async () => {
    const { f, workA } = await supplemented();
    // The ledger as a run out of time leaves it: the item stopped, its run's reason timed out; the process is
    // lost before the supplement could go back.
    await f.rows("update pa24_work_item set status = 'stopped' where id = $1", [workA]);
    await f.rows("update pa24_worker_run set status = 'timed_out', stop_reason = 'timed_out' where work_item_id = $1", [workA]);

    await f.restart();
    await eventually(() => leadHeard(f).length === 1, 'the unread supplement of the timed-out work to go back to the entry');

    expect((await decisions(f, 'om_unread')).map(row => [row.kind, row.reason_code])).toEqual([['attach', expect.any(String)], ['handback', 'ended_unread']]);
    expect((await decisions(f, 'om_unread'))[1].route_note).toContain('超时结束');
    expect(JSON.stringify(leadHeard(f)[0])).toContain('超时结束');
    expect(await runsOf(f, workA)).toBe(1);
  });

  /** The ledger after a first run ran out of time and the owner had the work go on in a second run: that one is
   * the item's active run, the unread supplement is its, and it stands as `status` and `reason` say. */
  async function continuedAfterTimeout(f, workA, status, reason, itemStatus) {
    const [first] = await f.rows('select * from pa24_worker_run where work_item_id = $1', [workA]);
    await f.rows("update pa24_worker_run set status = 'timed_out', stop_reason = 'timed_out' where id = $1", [first.id]);
    await f.rows(`insert into pa24_worker_run (id, work_item_id, session_id, source, status, instruction, snapshot, stop_reason)
      values ('run-continued', $1, $2, $3, $4, $5, $6, $7)`,
    [workA, first.session_id, first.source, status, first.instruction, typeof first.snapshot === 'string' ? first.snapshot : JSON.stringify(first.snapshot), reason]);
    await f.rows('update pa24_work_item set status = $2, active_worker_run_id = $3 where id = $1', [workA, itemStatus, 'run-continued']);
    await f.rows("update pa24_worker_run_input set run_id = 'run-continued' where run_id = $1 and scope->>'input' = 'followup'", [first.id]);
  }

  // The time a release would need, in real time as the tests of a release wait for one.
  const noReleaseGoesBy = async () => { for (let waited = 0; waited < 1500; waited += 40) await ticks(40); };
  /** Where the unread supplement stands in the runs of the work: which run holds it, how far it got. */
  const supplementStands = async (f, workA) => f.rows("select i.run_id, i.status, i.adopted_turn from pa24_worker_run_input i join pa24_worker_run r on r.id = i.run_id where r.work_item_id = $1 and i.scope->>'input' = 'followup'", [workA]);

  it('交办先超时、主人续办后又亲手停下，进程随后丢了：这次运行没读到的补充不退回——超时的是上一次运行', async () => {
    const { f, workA } = await supplemented();
    await continuedAfterTimeout(f, workA, 'stopped', 'stopped', 'stopped');

    await f.restart();
    await noReleaseGoesBy();

    expect((await decisions(f, 'om_unread')).map(row => row.kind)).toEqual(['attach']);
    expect((await inboxRow(f, 'om_unread'))[0].request_id).not.toBe('handback:om_unread');
    expect(leadHeard(f)).toHaveLength(0);
  });

  it('交办先超时、主人续办后运行还在等这条补充，进程随后丢了：补充留在原处，不退回', async () => {
    const { f, workA } = await supplemented();
    await continuedAfterTimeout(f, workA, 'waiting', null, 'waiting_input');
    const stood = await supplementStands(f, workA);
    // The supplement is the continued run's, still waiting to be taken.
    expect(stood).toEqual([{ run_id: 'run-continued', status: 'received', adopted_turn: null }]);

    await f.restart();
    await noReleaseGoesBy();

    expect((await decisions(f, 'om_unread')).map(row => row.kind)).toEqual(['attach']);
    expect((await inboxRow(f, 'om_unread'))[0].request_id).not.toBe('handback:om_unread');
    expect(leadHeard(f)).toHaveLength(0);
    // The inbox row itself does change on a restart: the dispatcher goes over the row a lost process left
    // unfinished. So that the supplement stays in place is said of the run's input.
    expect(await supplementStands(f, workA)).toEqual(stood);
  });

  it('主人亲手停下的交办：未读的补充不释放，原处不动', async () => {
    const { f, workA } = await supplemented();
    const runs = await runsOf(f, workA);

    await f.rt.workControls.tool({ action: 'stop', workId: workA }, f.agents.get(f.access()));
    // The time a release would need, in real time as the release tests wait for one: that it did not happen is
    // observed, not assumed from asserting at once.
    await noReleaseGoesBy();

    expect((await decisions(f, 'om_unread')).map(row => row.kind)).toEqual(['attach']);
    expect((await inboxRow(f, 'om_unread'))[0].request_id).not.toBe('handback:om_unread');
    expect(leadHeard(f)).toHaveLength(0);
    expect(await runsOf(f, workA)).toBe(runs);
  });

  it('已经被读到的补充不退回：办完后照常结束', async () => {
    const { f, workA } = await supplemented();
    await f.rows("update pa24.worker_run_input set status = 'adopted', adopted_turn = 2 where run_id = (select id from pa24.worker_run where work_item_id = $1) and scope->>'input' = 'followup'", [workA]);

    await f.finishWork(workA);

    expect((await decisions(f, 'om_unread')).map(row => row.kind)).toEqual(['attach']);
    expect(leadHeard(f)).toHaveLength(0);
  });
});

/** Work the entry did not accept, as the compatibility tool or the panel makes it: no decision, no authorization. */
async function legacy(f, fields = {}) {
  const id = 'pa24-work-tasks-legacy-0001';
  await f.rt.repos.workItems.insert({ id, title: '旧待办', role: 'tasks', instruction: '列出今天到期的待办', origin: 'feishu', parent_session_id: f.access(), child_session_id: id,
    delivery: 'feishu:owner', status: 'queued', completion_criteria: '', acceptance_required: false,
    owner_input: { kind: 'feishu', sourceId: 'om_old', messages: [{ id: 'om_old', text: '列出今天到期的待办' }] }, ...fields });
  await f.rt.pump();
  await f.rt.repos.messageRoutes.record('msg_old_result', { kind: 'workitem', workItemId: id });
  return id;
}
const LEGACY_REPLY = '也看一下明天到期的';

describe('未经分派接纳的旧交办收到补充', () => {
  it('证据齐全：按原来的规则续办原项；不补决定，不补授权快照', async () => {
    const { f } = await opened();
    const id = await legacy(f);

    await reply(f, 'om_old_reply', LEGACY_REPLY, 'msg_old_result');
    await settled(f, 'om_old_reply');

    expect(await inboxRow(f, 'om_old_reply')).toEqual([took]);
    expect(handed(f, id).at(-1)).toBe(`[本人补充] ${LEGACY_REPLY}\n\n[路由依据：引用原事项「旧待办」]`);
    expect(await decisions(f, 'om_old_reply')).toEqual([]);
    expect(await went(f, 'om_old_reply')).toEqual([]);
    expect(await f.rows('select decision_id, mandate_id, mandate_state from pa24.work_item where id = $1', [id])).toEqual([{ decision_id: null, mandate_id: null, mandate_state: null }]);
  });

  it('缺主人原话：不续办，把缺口告诉主人；历史仍可查，不新开运行', async () => {
    const { f } = await opened();
    const id = await legacy(f, { owner_input: null });
    const runs = await runsOf(f, id);

    await reply(f, 'om_old_reply', LEGACY_REPLY, 'msg_old_result');
    await settled(f, 'om_old_reply');

    expect(await inboxRow(f, 'om_old_reply')).toEqual([{ status: 'rejected', request_id: null, error: expect.stringContaining('证据不全') }]);
    const [notice] = await ownerOutbox(f);
    expect(notice).toMatchObject({ key: 'route-legacy:om_old_reply', target: 'owner' });
    expect(notice.text).toContain('旧待办');
    expect(notice.text).toContain('缺主人原话');
    expect(handed(f, id)).toEqual([]);
    expect(await runsOf(f, id)).toBe(runs);
    expect((await f.rt.repos.workItems.get(id)).status).toBe('running');
  });

  it('旧写入的来源已变更或移除：不续办，列出是哪个来源', async () => {
    const { f } = await opened();
    const id = await legacy(f);
    const target = { sourceId: 'cal-old', domain: 'calendar', platform: 'feishu', identityKey: 'gone', resource: { id: 'cal_old', kind: 'calendar' }, registrationRevision: 1, scopeHash: 'as-it-was' };
    await f.rt.repos.operations.begin({ id: 'source-calendar:create:legacy:1', workItemId: id, action: 'calendar.create', params: { sourceContract: 1, kind: 'create', sourceName: '旧日历', sourceTarget: target } });
    await f.rt.repos.operations.update('source-calendar:create:legacy:1', { status: 'succeeded', receipt: { eventId: 'evtold_1' } });

    await reply(f, 'om_old_reply', LEGACY_REPLY, 'msg_old_result');
    await settled(f, 'om_old_reply');

    expect(await inboxRow(f, 'om_old_reply')).toEqual([{ status: 'rejected', request_id: null, error: expect.stringContaining('旧日历') }]);
    expect((await ownerOutbox(f))[0].text).toContain('旧日历（cal-old）');
    expect(handed(f, id)).toEqual([]);
  });

  it('接入会话里直接委派的（原话记为那个会话里的消息）：证据齐全，照旧续办', async () => {
    const { f } = await opened();
    // What a delegation from a conversation keeps: the owner's words as that conversation received them, and the
    // origin by which access session it is. This is how every item `pa24_delegate` makes is recorded.
    const id = await legacy(f, { owner_input: { kind: 'session', sourceId: f.access(), turn: 1, messages: [{ id: 'om_old', text: '列出今天到期的待办' }] } });

    await reply(f, 'om_old_reply', LEGACY_REPLY, 'msg_old_result');
    await settled(f, 'om_old_reply');

    expect(await inboxRow(f, 'om_old_reply')).toEqual([took]);
    expect(await decisions(f, 'om_old_reply')).toEqual([]);
    expect(await f.rows('select decision_id, mandate_id, mandate_state from pa24.work_item where id = $1', [id])).toEqual([{ decision_id: null, mandate_id: null, mandate_state: null }]);
  });

  it('原话记在别的会话里：不是这项交办依据的原话，列出缺口、不续办', async () => {
    const { f } = await opened();
    const id = await legacy(f, { owner_input: { kind: 'session', sourceId: 'session-somewhere-else', turn: 1, messages: [{ id: 'm_elsewhere', text: '列出今天到期的待办' }] } });

    await reply(f, 'om_old_reply', LEGACY_REPLY, 'msg_old_result');
    await settled(f, 'om_old_reply');

    expect(await inboxRow(f, 'om_old_reply')).toEqual([{ status: 'rejected', request_id: null, error: expect.stringContaining('证据不全') }]);
    expect((await ownerOutbox(f))[0].text).toContain('原话');
    expect(handed(f, id)).toEqual([]);
  });

  it('入口关着（产品默认）：照旧续办，不做这项核对', async () => {
    const f = await routingFixture({ router: false }); cleanup.push(() => f.cleanup());
    const id = await legacy(f, { owner_input: null });

    await reply(f, 'om_old_reply', LEGACY_REPLY, 'msg_old_result');
    await settled(f, 'om_old_reply');

    expect(await inboxRow(f, 'om_old_reply')).toEqual([took]);
    expect(await ownerOutbox(f)).toEqual([]);
  });
});

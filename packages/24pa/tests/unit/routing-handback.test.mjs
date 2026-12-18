import { afterEach, describe, expect, it } from 'vitest';
import { E, A, B, F, twoDispatched, reply, handled, went, decisions, inputs, handed, inboxRow, ownerOutbox, ledgerCounts, mandateOf, processedAgain } from '../helpers/routing-followup.mjs';
import { routingFixture, ownerMessage, until } from '../helpers/routing-runtime.mjs';

// #350: an executor that cannot do a supplement it holds — it asks for what the item's own authorization does
// not allow — hands it back through the run's standing action, with a reason. It records the reason and names
// no other piece of work: the entry evaluates the message again, where it arrived, and the Lead decides anew.
// A message is handed back by one piece of work once, and never goes back to it.
//
// The records are the design's (spec 2.26): the handback is a decision about that message and that item, on the
// item's own authorization and without an evaluation of the handback's own; where the message went is its
// dispositions — `reached` the work, `handback`, then `reevaluated` when the entry takes it up again.

const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

const REASON = '把结果发给客户不在这一项的授权之内，需要主人自己办理';
/** E's two items under way, and the owner's supplement given to the schedule item's running Worker after one
 * question. `text` is the supplement. */
async function supplemented(text = F) {
  const { f, workA, workB } = await twoDispatched(cleanup);
  // Both Workers have started: the supplement is going to a run that is under way.
  await until(() => f.launches() === 2, 'both Workers to be started');
  await reply(f, 'om_h_f', text, `msg_${E}`);
  await handled(f, 'om_h_f');
  await f.rt.sendOutbox();
  await reply(f, 'om_h_answer', workA, await f.platformMessage('clarify:om_h_f'));
  await handled(f, 'om_h_answer');
  return { f, workA, workB, workerA: f.agents.get(workA), workerB: f.agents.get(workB), supplement: 'om_h_f' };
}
/** What the Lead's session was asked, each time it was handed the message, as the text blocks it got. */
const leadHeard = (f, eventId) => f.prompts.filter(prompt => prompt.requestId === `feishu:${eventId}`)
  .map(prompt => (prompt.content ?? []).filter(block => block.type === 'text').map(block => block.text).join('\n'));
const evaluations = (f, eventId) => f.rows('select seq, status, reason from pa24.routing_eval where trigger_id = (select id from pa24.trigger_event where origin_event_id = $1) order by seq', [eventId]);
const handbacks = (f, eventId) => decisions(f, eventId).then(rows => rows.filter(row => row.kind === 'handback'));

describe('执行者交回它办不了的补充（验收 5）', () => {
  it('持有补充的运行经 pa24_run 带理由交回：业务动作被拒也照常交回；记一次交回，原入口为这条补充新开一次评估，把消息连同交回理由再交给 Lead', async () => {
    const { f, workA, workB, workerA, supplement } = await supplemented();
    const before = await ledgerCounts(f), deliveredBefore = handed(f, workA).length;
    // The action the supplement would take is not this item's to make. Handing the supplement back is not a
    // business action: what refuses the one does not refuse the other.
    const refused = await f.rt.workerActions.run({ action: 'calendar_create', summary: '客户日程', start: '2026-12-10T15:00:00+08:00', end: '2026-12-10T16:00:00+08:00' }, workerA);
    expect(refused).toMatchObject({ status: 'rejected', businessExecuted: false });

    const answer = await f.rt.runControl({ action: 'handback', reason: REASON }, workerA);
    expect(answer).toMatchObject({ runId: expect.any(String), status: 'handed_back', handedBack: [{ eventId: supplement, text: F, repeated: false, decisionId: expect.any(String) }] });
    // What the run is told to do from here: nothing more for this message, and to end as it would have.
    expect(answer.message).toBe('已交回入口重新评估。不要再为这条补充执行动作；照常结束本次运行并答复主人。');

    // On record: one handback decision about that message and that item, on the item's own authorization.
    expect(await decisions(f, supplement)).toEqual([
      { kind: 'attach', reason_code: 'owner_answer', work_item_id: workA, mandate_id: await mandateOf(f, workA), eval_id: null, route_note: '主人回复澄清消息，选定事项「日程查询」' },
      { kind: 'handback', reason_code: 'executor', work_item_id: workA, mandate_id: await mandateOf(f, workA), eval_id: null, route_note: REASON },
    ]);
    // Where the message went, in order: reached the work, handed back by it, taken up again by the entry.
    expect(await went(f, supplement)).toEqual([
      { kind: 'offered', work_item_id: workA, decided: 0 }, { kind: 'offered', work_item_id: workB, decided: 0 },
      { kind: 'decision', work_item_id: workA, decided: 1 }, { kind: 'reached', work_item_id: workA, decided: 1 },
      { kind: 'handback', work_item_id: workA, decided: 1 }, { kind: 'reevaluated', work_item_id: workA, decided: 1 },
    ]);
    expect(await ledgerCounts(f)).toEqual({ ...before, evals: before.evals + 1 });

    // The entry evaluates the message again where it arrived: one evaluation, and the Lead is handed the message —
    // for the first time: as a reply to work it had gone to the work, not to the Lead.
    expect(await evaluations(f, supplement)).toEqual([{ seq: 1, status: 'active', reason: null }]);
    const heard = leadHeard(f, supplement);
    expect(heard).toHaveLength(1);
    // As it arrived, with what the executor said — not the executor's restatement of the owner's words.
    expect(heard[0]).toContain(F);
    expect(heard[0]).toContain('[交回重评');
    expect(heard[0]).toContain('日程查询');
    expect(heard[0]).toContain(REASON);
    expect(heard[0].indexOf(F)).toBeLessThan(heard[0].indexOf('[交回重评'));
    // Nothing more reached the work, and the owner was told nothing on the entry's own behalf.
    expect(handed(f, workA)).toHaveLength(deliveredBefore);
    expect(await inputs(f, workA)).toHaveLength(2);
    expect(await ownerOutbox(f)).toHaveLength(1);
  });

  it('换一次调用重放交回：还是那一次交回，不再开评估，也不再交给 Lead', async () => {
    const { f, workA, workerA, supplement } = await supplemented();
    const first = await f.rt.runControl({ action: 'handback', reason: REASON }, workerA);
    const again = await f.rt.runControl({ action: 'handback', reason: REASON }, workerA);
    // Another tool call id is another call of the same action by the same run about the same message.
    const otherReason = await f.rt.runControl({ action: 'handback', reason: '再说一遍' }, workerA);
    expect(again.handedBack[0]).toMatchObject({ eventId: supplement, repeated: true, decisionId: first.handedBack[0].decisionId });
    expect(otherReason.handedBack[0]).toMatchObject({ eventId: supplement, repeated: true, decisionId: first.handedBack[0].decisionId });
    expect(await handbacks(f, supplement)).toEqual([expect.objectContaining({ kind: 'handback', route_note: REASON })]);
    expect((await went(f, supplement)).filter(entry => ['handback', 'reevaluated'].includes(entry.kind))).toHaveLength(2);
    expect(await evaluations(f, supplement)).toHaveLength(1);
    expect(await leadHeard(f, supplement)).toHaveLength(1);

    // Said again once the Lead's evaluation of it has ended: still that one handback, and not a second evaluation.
    await f.taken(2, supplement);
    await f.endTurn(2, [supplement], '结果不能直接发给客户；我可以整理成文稿，由您转发。');
    await until(async () => (await inboxRow(f, supplement))[0]?.status === 'delivered', 'the re-evaluation to end');
    const late = await f.rt.runControl({ action: 'handback', reason: REASON }, workerA);
    expect(late.handedBack[0]).toMatchObject({ eventId: supplement, repeated: true, decisionId: first.handedBack[0].decisionId });
    expect(await evaluations(f, supplement)).toEqual([{ seq: 1, status: 'closed', reason: 'answered' }]);
    expect(await leadHeard(f, supplement)).toHaveLength(1);
    expect((await went(f, supplement)).filter(entry => entry.kind === 'reevaluated')).toHaveLength(1);
  });

  it('重评的回合结束时评估随之结束，Lead 这一回合的答复回到主人', async () => {
    const { f, workerA, supplement } = await supplemented();
    await f.rt.runControl({ action: 'handback', reason: REASON }, workerA);
    await f.taken(2, supplement);
    // The message went to the Lead, as a message to the Lead does — not to a running Worker.
    expect(await inboxRow(f, supplement)).toEqual([{ status: 'admitted', request_id: `feishu:${supplement}`, error: null }]);
    await f.endTurn(2, [supplement], '结果不能直接发给客户；我可以整理成文稿，由您转发。');
    await until(async () => (await inboxRow(f, supplement))[0]?.status === 'delivered', 'the re-evaluation to end');
    expect(await evaluations(f, supplement)).toEqual([{ seq: 1, status: 'closed', reason: 'answered' }]);
    expect(await f.outbox()).toContainEqual({ key: `reply:${supplement}:2`, text: '结果不能直接发给客户；我可以整理成文稿，由您转发。', target: 'owner', channel: 'feishu' });
    expect(await inboxRow(f, supplement)).toEqual([{ status: 'delivered', request_id: `feishu:${supplement}`, error: null }]);
  });

  it('重评那一回合答复之后又并入交回那个运行的结算通知：主人收到的仍是 Lead 对这条补充的答复', async () => {
    const { f, workerA, supplement } = await supplemented();
    await f.rt.runControl({ action: 'handback', reason: REASON }, workerA);
    await f.taken(2, supplement);
    // The run that handed the message back ends right after, and its settlement notice reaches the Lead's turn
    // before that turn ends.
    await f.endTurn(2, [supplement], '结果不能直接发给客户；我可以整理成文稿，由您转发。', ['settled', '事项已有结果，已记录并汇报。']);
    await until(async () => (await f.outbox()).some(row => row.key === `reply:${supplement}:2`), 'the answer to reach the owner');
    // The notice's answer went nowhere: it is not a message to the owner.
    expect((await f.outbox()).filter(row => row.key.startsWith(`reply:${supplement}`))).toEqual([{ key: `reply:${supplement}:2`, text: '结果不能直接发给客户；我可以整理成文稿，由您转发。', target: 'owner', channel: 'feishu' }]);
    expect(await evaluations(f, supplement)).toEqual([{ seq: 1, status: 'closed', reason: 'answered' }]);
  });

  it('没持有这条补充的运行交回：被拒，什么都不记', async () => {
    const { f, workA, workB, workerA, workerB, supplement } = await supplemented();
    // B's run never saw the supplement; A's had none before it was handed one.
    // Refused as an answer the run can act on — not a failure of the run, which the host would have it reconciled for.
    expect(await f.rt.runControl({ action: 'handback', reason: REASON }, workerB)).toEqual({ status: 'refused', action: 'handback', reason: '这个运行没有持有可交回的补充。' });
    expect(await decisions(f, supplement)).toHaveLength(1);
    expect(await leadHeard(f, supplement)).toHaveLength(0);
    expect(await evaluations(f, supplement)).toEqual([]);
  });

  it('不是运行中 Worker 的会话说交回：被拒，什么都不记', async () => {
    const { f, supplement } = await supplemented();
    expect(await f.rt.runControl({ action: 'handback', reason: REASON }, f.agents.get(f.access())))
      .toEqual({ status: 'refused', action: 'handback', reason: '此会话不是运行中的 Worker，没有可交回的补充。' });
    expect(await decisions(f, supplement)).toHaveLength(1);
    expect(await evaluations(f, supplement)).toEqual([]);
  });

  it('入口没开：运行说交回被拒——交回的补充没有重新评估的入口', async () => {
    const f = await routingFixture({ router: false }); cleanup.push(() => f.cleanup());
    const delegated = await f.rt.delegate({ worker: 'calendar', title: '日程核对', instruction: '本人明确办理日程查询与分派' }, f.agents.get(f.access()));
    expect(await f.rt.runControl({ action: 'handback', reason: REASON }, f.agents.get(delegated.workId)))
      .toEqual({ status: 'refused', action: 'handback', reason: '本宿主未启用隔离消息入口，交回的补充没有重新评估的入口。' });
    expect(await f.rows('select 1 as row from pa24.routing_decision')).toEqual([]);
  });

  it('理由必填：没写、空白或过长都不交回', async () => {
    const { f, workerA, supplement } = await supplemented();
    const why = '交回须写明理由（reason，1–2000 字）：这条补充为什么不在本项授权之内、办不了。';
    expect(await f.rt.runControl({ action: 'handback' }, workerA)).toEqual({ status: 'refused', action: 'handback', reason: why });
    expect(await f.rt.runControl({ action: 'handback', reason: '  ' }, workerA)).toEqual({ status: 'refused', action: 'handback', reason: why });
    expect(await f.rt.runControl({ action: 'handback', reason: '长'.repeat(2001) }, workerA)).toEqual({ status: 'refused', action: 'handback', reason: why });
    expect(await decisions(f, supplement)).toHaveLength(1);
    expect(await leadHeard(f, supplement)).toHaveLength(0);
  });

  it('运行持有两条补充：要写明交回的是哪一条，另一条仍是它的', async () => {
    const { f, workA, workerA } = await supplemented();
    const SECOND = '再按地点排一下';
    await reply(f, 'om_h_g', SECOND, `msg_${E}`);
    await handled(f, 'om_h_g');
    await f.rt.sendOutbox();
    await reply(f, 'om_h_g_answer', workA, await f.platformMessage('clarify:om_h_g'));
    await handled(f, 'om_h_g_answer');
    expect(await inputs(f, workA)).toHaveLength(3);

    expect(await f.rt.runControl({ action: 'handback', reason: REASON }, workerA)).toEqual({ status: 'refused', action: 'handback',
      reason: '这个运行持有 2 条补充，请用 text 写明交回的是哪一条（原话里的一段）。' });
    const answer = await f.rt.runControl({ action: 'handback', reason: REASON, text: SECOND }, workerA);
    expect(answer.handedBack).toEqual([{ eventId: 'om_h_g', text: SECOND, repeated: false, decisionId: expect.any(String) }]);
    expect((await went(f, 'om_h_g')).map(entry => entry.kind)).toEqual(expect.arrayContaining(['handback', 'reevaluated']));
    expect((await went(f, 'om_h_f')).map(entry => entry.kind)).not.toContain('handback');
  });

  it('等着入口接手时同一条消息又被处理一次：不并回原交办、不再问主人，也不说成与 Lead 在一起', async () => {
    const { f, workA, workerA, supplement } = await supplemented();
    await ownerMessage(f, 'om_other', '另外记一条备忘');
    await f.rt.runControl({ action: 'handback', reason: REASON }, workerA);
    const deliveredBefore = handed(f, workA).length;
    await processedAgain(f, supplement);
    await handled(f, supplement);
    expect(await inboxRow(f, supplement)).toEqual([{ status: 'delivered', request_id: `handback:${supplement}`, error: '已由承办的交办交回，不再并回原交办。' }]);
    expect(handed(f, workA)).toHaveLength(deliveredBefore);
    expect((await decisions(f, supplement)).filter(row => row.kind === 'attach')).toHaveLength(1);
    expect(await ownerOutbox(f)).toHaveLength(1);
    expect(await leadHeard(f, supplement)).toHaveLength(0);
    // And when the other evaluation's turn ends, it is handed to the Lead once.
    await f.endTurn(2, ['om_other'], '好的，记下了。');
    await until(async () => (await evaluations(f, supplement)).length === 1, 'the supplement to be handed to the Lead');
    expect(await leadHeard(f, supplement)).toHaveLength(1);
  });

  it('没交回过的补充又被处理一次：照旧不再投递，行上说的是先前的归属，不是交回', async () => {
    const { f, workA, supplement } = await supplemented();
    const deliveredBefore = handed(f, workA).length;
    await processedAgain(f, supplement);
    await handled(f, supplement);
    expect(await inboxRow(f, supplement)).toEqual([{ status: 'delivered', request_id: `attach:${supplement}`, error: null }]);
    expect(handed(f, workA)).toHaveLength(deliveredBefore);
  });

  it('交回过的消息不再并回原交办：同一条消息又被处理一次时，既不再问主人，也不交给那一项', async () => {
    const { f, workA, workerA, supplement } = await supplemented();
    await f.rt.runControl({ action: 'handback', reason: REASON }, workerA);
    const deliveredBefore = handed(f, workA).length;
    // The message is processed again, as a restart finding its row unfinished would.
    await processedAgain(f, supplement);
    await handled(f, supplement);
    expect(handed(f, workA)).toHaveLength(deliveredBefore);
    expect((await decisions(f, supplement)).filter(row => row.kind === 'attach')).toHaveLength(1);
    expect(await leadHeard(f, supplement)).toHaveLength(1);
    expect(await ownerOutbox(f)).toHaveLength(1);
    // The message is still where the handback put it: with the Lead, waiting for its turn.
    expect(await inboxRow(f, supplement)).toEqual([{ status: 'admitted', request_id: `feishu:${supplement}`, error: null }]);
  });

  it('入口正在评估另一条消息时交回：先记账，等那一回合结束再把这条交给 Lead', async () => {
    const { f, workA, workerA, supplement } = await supplemented();
    await ownerMessage(f, 'om_other', '另外记一条备忘');
    await f.rt.runControl({ action: 'handback', reason: REASON }, workerA);
    expect(await handbacks(f, supplement)).toHaveLength(1);
    expect((await went(f, supplement)).map(entry => entry.kind)).not.toContain('reevaluated');
    expect(await evaluations(f, supplement)).toEqual([]);
    expect(await leadHeard(f, supplement)).toHaveLength(0);
    // Not with the Lead yet, and no longer the work's to consume: released, so that the entry can take it up
    // when the other evaluation's turn ends.
    expect(await inboxRow(f, supplement)).toEqual([{ status: 'delivered', request_id: `handback:${supplement}`, error: null }]);

    await f.endTurn(2, ['om_other'], '好的，记下了。');
    await until(async () => (await evaluations(f, supplement)).length === 1, 'the supplement to be handed to the Lead');
    expect(await evaluations(f, supplement)).toEqual([{ seq: 1, status: 'active', reason: null }]);
    expect((await went(f, supplement)).map(entry => entry.kind)).toContain('reevaluated');
    expect(await leadHeard(f, supplement)).toHaveLength(1);
    // The conversation's evaluations, oldest first: the original message, the other message, then the handed-back one.
    expect(await f.rows('select origin_event_id from pa24.routing_eval e join pa24.trigger_event t on t.id = e.trigger_id order by e.created_at, e.seq'))
      .toEqual([{ origin_event_id: E }, { origin_event_id: 'om_other' }, { origin_event_id: supplement }]);
  });
});

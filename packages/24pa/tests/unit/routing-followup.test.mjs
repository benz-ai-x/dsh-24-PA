import { afterEach, describe, expect, it, vi } from 'vitest';
import { E, A, B, F, ITEMS, LINE_A, LINE_B, ok, receiptDelivered, reply, handled, went, decisions, inputs, handed, ownerOutbox, ledgerCounts, runsOf, mandateOf, inboxRow, took,
  opened as openedWith, twoDispatched as twoDispatchedWith, processedAgain } from '../helpers/routing-followup.mjs';
import { routingFixture, ownerMessage, leadTurn, ticks, until, submitted } from '../helpers/routing-runtime.mjs';
import { managedSkill } from '../helpers/superagent-dispatch.mjs';

// #350: an owner's reply that names work already under way or done. It quotes the original message, the merged
// acceptance receipt, or one item's result. What it names without doubt goes to that work as a supplement — no
// new evaluation, work item or mandate. What it leaves open is asked about once; the owner's answer, read back
// by the question's own message id, takes the original words to the item chosen.
//
// The records are the design's (spec 2.26): that the reply belongs to one item is an `attach` decision, made
// without an evaluation and on the item's own mandate; where the reply actually went is its dispositions
// (`offered` to each candidate while the owner is asked, then `decision` and `reached`). What a Worker's
// session received is the Worker run's own record (`worker_run_input`).

const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

/** The shared setup, bound to this file's cleanups. */
const opened = (options = {}) => openedWith(cleanup, options);
const twoDispatched = (options = {}, order) => twoDispatchedWith(cleanup, options, order);
/** One message read as two requests of the same kind: same role, same title. */
async function sameTitlePair() {
  const text = '查一下明天下午的日程，再查一下后天的日程', quotes = ['查一下明天下午的日程', '再查一下后天的日程'];
  const f = await routingFixture({ router: true }); cleanup.push(() => f.cleanup());
  await ownerMessage(f, E, text);
  const { call } = await leadTurn(f);
  const decided = ok(await call('pa24_route', { items: quotes.map(quote => ({ quote, role: 'calendar', title: '日程查询' })), decisions: quotes.map(quote => ({ quote, line: '日程查询' })) }));
  const [first, second] = decided.results.map(result => result.workId);
  f.endTurn(1, [E], '已经安排好了。');
  await receiptDelivered(f);
  return { f, quotes, first, second };
}

describe('主人引用原消息发来补充', () => {
  it('只引用原消息 E：E 建了两项，分不清是哪一项——问主人一次，两项都没有收到；同一条补充重投，不再问第二遍', async () => {
    const { f, workA, workB } = await twoDispatched();
    const before = await ledgerCounts(f);
    await reply(f, 'om_f_quote_e', F, `msg_${E}`);
    await handled(f, 'om_f_quote_e');

    const [question] = await ownerOutbox(f);
    expect(question).toMatchObject({ key: 'clarify:om_f_quote_e', target: 'owner' });
    expect(question.text).toBe([
      '你回复的那条消息对应 2 项交办，请回复本消息并写明是哪一项（事项名或编号）：',
      `1. 日程查询——「${A}」（编号 ${workA}）`,
      `2. 待办清单——「${B}」（编号 ${workB}）`,
    ].join('\n'));
    expect(await inboxRow(f, 'om_f_quote_e')).toEqual([{ status: 'delivered', request_id: 'clarify:om_f_quote_e', error: null }]);
    // What became of the supplement is on record: offered as belonging to both items, decided for neither; nothing reached either.
    const offered = [{ kind: 'offered', work_item_id: workA, decided: 0 }, { kind: 'offered', work_item_id: workB, decided: 0 }];
    expect(await went(f, 'om_f_quote_e')).toEqual(offered);
    expect(await decisions(f, 'om_f_quote_e')).toEqual([]);
    expect(handed(f, workA)).toEqual([]);
    expect(handed(f, workB)).toEqual([]);
    // The supplement itself is on record under its event, with the platform's id of the message that carries it.
    expect(await f.rows('select origin_event_id, origin_message_id, text from pa24.trigger_event where origin_event_id = $1', ['om_f_quote_e']))
      .toEqual([{ origin_event_id: 'om_f_quote_e', origin_message_id: 'msg_om_f_quote_e', text: F }]);

    // Delivered, the question itself can be answered by quoting it.
    await f.rt.sendOutbox();
    // The question's own message id leads back to the message it asks about.
    expect(await f.rows("select message_id, kind, work_item_id, inbox_event_id from pa24.message_route where kind = 'clarify'"))
      .toEqual([{ message_id: await f.platformMessage('clarify:om_f_quote_e'), kind: 'clarify', work_item_id: null, inbox_event_id: 'om_f_quote_e' }]);

    // The platform delivers the same message again: nothing more happens.
    await reply(f, 'om_f_quote_e', F, `msg_${E}`);
    await ticks();
    expect((await ownerOutbox(f)).filter(row => row.key.startsWith('clarify:'))).toHaveLength(1);
    expect(await went(f, 'om_f_quote_e')).toEqual(offered);
    // No new evaluation, work item or mandate for a supplement.
    expect(await ledgerCounts(f)).toEqual(before);
  });

  it('回复澄清消息、写明是哪一项：按澄清消息 ID 查回补充的原话和 ID，交给那一项的运行；另一项没有收到', async () => {
    const { f, workA, workB } = await twoDispatched();
    const before = await ledgerCounts(f);
    await reply(f, 'om_f_quote_e', F, `msg_${E}`);
    await handled(f, 'om_f_quote_e');
    await f.rt.sendOutbox();
    await reply(f, 'om_f_answer', workA, await f.platformMessage('clarify:om_f_quote_e'));
    await handled(f, 'om_f_answer');

    expect(await inboxRow(f, 'om_f_answer')).toEqual([took]);
    // A's running Worker was handed the original words, once; B nothing.
    expect(handed(f, workA)).toEqual([`[本人补充] ${F}\n[主人在选择时写道] ${workA}\n\n[路由依据：主人回复澄清消息，选定事项「日程查询」]`]);
    expect(handed(f, workB)).toEqual([]);
    // Received once: one more input under A's run, none under B's.
    expect(await inputs(f, workA)).toHaveLength(2);
    expect((await inputs(f, workA))[1]).toEqual({ status: 'received', native_message_id: 'continue-1' });
    expect(await inputs(f, workB)).toHaveLength(1);
    // The supplement's words and id, found again by the question's message id, are on A's execution.
    expect((await f.rt.repos.workItems.get(workA)).execution_scope).toMatchObject({ input: 'followup',
      ownerInput: { sourceId: 'om_f_quote_e', messages: [{ id: 'om_f_quote_e', text: F }] } });
    // One attach decision on record, on A's own mandate and without an evaluation; both messages lead to it, and the supplement reached A.
    expect(await decisions(f, 'om_f_quote_e')).toEqual([{ kind: 'attach', reason_code: 'owner_answer', work_item_id: workA,
      mandate_id: await mandateOf(f, workA), eval_id: null, route_note: '主人回复澄清消息，选定事项「日程查询」' }]);
    expect(await went(f, 'om_f_quote_e')).toEqual([
      { kind: 'offered', work_item_id: workA, decided: 0 }, { kind: 'offered', work_item_id: workB, decided: 0 },
      { kind: 'decision', work_item_id: workA, decided: 1 }, { kind: 'reached', work_item_id: workA, decided: 1 },
    ]);
    expect(await went(f, 'om_f_answer')).toEqual([{ kind: 'decision', work_item_id: workA, decided: 1 }, { kind: 'reached', work_item_id: workA, decided: 1 }]);
    expect(await ledgerCounts(f)).toEqual(before);
    expect(await ownerOutbox(f)).toHaveLength(1);
  });

  it('澄清回复里仍分不清是哪一项（两项同名）：把原问题再问一遍；再回复它，仍查得回原补充', async () => {
    const { f, quotes, first, second } = await sameTitlePair();
    await reply(f, 'om_f_quote_e', F, `msg_${E}`);
    await handled(f, 'om_f_quote_e');
    await f.rt.sendOutbox();
    // Both are called "日程查询": the name alone does not say which.
    await reply(f, 'om_f_answer_vague', '日程查询', await f.platformMessage('clarify:om_f_quote_e'));
    await handled(f, 'om_f_answer_vague');
    expect(await inboxRow(f, 'om_f_answer_vague')).toEqual([{ status: 'delivered', request_id: 'clarify:om_f_answer_vague', error: null }]);
    await f.rt.sendOutbox();
    const again = (await ownerOutbox(f)).filter(row => row.key !== 'clarify:om_f_quote_e');
    expect(again.map(row => row.key)).toEqual(['clarify:om_f_answer_vague']);
    expect(again[0].text).toBe([
      '你回复的那条消息仍分不清是哪一项，请回复本消息并写明是哪一项（事项名或编号）：',
      `1. 日程查询——「${quotes[0]}」（编号 ${first}）`,
      `2. 日程查询——「${quotes[1]}」（编号 ${second}）`,
      '请回复本消息并写出完整交办编号确认。',
    ].join('\n'));
    expect(handed(f, first)).toEqual([]);
    expect(handed(f, second)).toEqual([]);
    const offered = [{ kind: 'offered', work_item_id: first, decided: 0 }, { kind: 'offered', work_item_id: second, decided: 0 }];
    expect(await went(f, 'om_f_quote_e')).toEqual(offered);
    expect(await went(f, 'om_f_answer_vague')).toEqual(offered);
    expect(await decisions(f, 'om_f_quote_e')).toEqual([]);

    // Named by its own words in the original message this time: the original supplement, with what the owner wrote while choosing, goes to that item.
    await reply(f, 'om_f_answer_2', second, await f.platformMessage('clarify:om_f_answer_vague'));
    await handled(f, 'om_f_answer_2');
    expect(handed(f, second)).toEqual([`[本人补充] ${F}\n[主人在选择时写道] 日程查询\n${second}\n\n[路由依据：主人回复澄清消息，选定事项「日程查询」]`]);
    expect(handed(f, first)).toEqual([]);
    expect(await went(f, 'om_f_quote_e')).toEqual([...offered, { kind: 'decision', work_item_id: second, decided: 1 }, { kind: 'reached', work_item_id: second, decided: 1 }]);
    expect(await ownerOutbox(f)).toHaveLength(2);
  });

  it('引用的那条消息没有建出任何交办：没有可归属的事项，按新消息交给 Lead 评估', async () => {
    const { f } = await opened();
    f.endTurn(1, [E], '好的，明天下午没有日程。');
    await until(async () => (await f.outbox()).some(row => row.key === `reply:${E}:1`), 'the reply to be queued');
    await f.rt.sendOutbox();
    const evals = (await f.rows('select count(*) as n from pa24.routing_eval'))[0].n;

    await reply(f, 'om_f_plain', F, await f.platformMessage(`reply:${E}:1`));
    await until(() => submitted(f.prompts).includes('feishu:om_f_plain'), 'the reply to reach the Lead as a new message');
    expect((await f.rows('select count(*) as n from pa24.routing_eval'))[0].n).toBe(evals + 1);
    expect(await went(f, 'om_f_plain')).toEqual([]);
    expect(await f.rows('select origin_message_id from pa24.trigger_event where origin_event_id = $1', [E])).toEqual([{ origin_message_id: `msg_${E}` }]);
  });

  it('补充处理完之后，Lead 的下一回合结束不会把它再当成新消息交出去', async () => {
    const { f, receipt, workA, workB } = await twoDispatched();
    await reply(f, 'om_f_quote_r', F, receipt);
    await handled(f, 'om_f_quote_r');
    await f.rt.sendOutbox();
    await reply(f, 'om_f_answer', workA, await f.platformMessage('clarify:om_f_quote_r'));
    await handled(f, 'om_f_answer');
    expect(handed(f, workA)).toHaveLength(1);

    // Another message of the owner's, about something else: it alone is the Lead's.
    await ownerMessage(f, 'om_later', '谢谢');
    f.endTurn(2, ['om_later'], '不客气。');
    await ticks();
    expect(f.prompts.map(prompt => prompt.requestId)).toEqual([`feishu:${E}`, 'feishu:om_later']);
    expect(handed(f, workA)).toHaveLength(1);
    expect(handed(f, workB)).toEqual([]);
  });
});

describe('主人回答澄清消息时怎么写才算选定', () => {
  it('序数按实际展示次序给候选建议，原入口同一次消息只理解一次，完整编号才接续', async () => {
    const { f, receipt, workA, workB } = await twoDispatched({}, [B, A]);
    const original = f.rt.interpretRequirement;
    const interpret = vi.fn(async (system, input) => {
      if (!system.includes('PA24_WORK_CHOICE_V1')) return original(system, input);
      expect(JSON.parse(input)).toMatchObject({ text:'第二个', candidates:[{ title:'待办清单' }, { title:'日程查询' }] });
      return JSON.stringify({ position:2, quote:'第二个' });
    });
    f.rt.interpretRequirement = interpret;
    await reply(f, 'om_f_quote_r', F, receipt);
    await handled(f, 'om_f_quote_r');
    await f.rt.sendOutbox();
    const quoted = await f.platformMessage('clarify:om_f_quote_r');
    await reply(f, 'om_f_suggest', '第二个', quoted);
    await handled(f, 'om_f_suggest');
    await reply(f, 'om_f_suggest', '第二个', quoted);
    const advice = (await ownerOutbox(f)).find(row => row.key === 'clarify:om_f_suggest');
    expect(advice.text).toContain('可先核对第 2 项');
    expect(interpret).toHaveBeenCalledTimes(1);
    expect(handed(f, workA)).toEqual([]);
    expect(handed(f, workB)).toEqual([]);

    await f.rt.sendOutbox();
    await reply(f, 'om_f_answer', workA, await f.platformMessage('clarify:om_f_suggest'));
    await handled(f, 'om_f_answer');
    expect(handed(f, workA)).toHaveLength(1);
    expect(handed(f, workA)[0]).toContain(`[主人在选择时写道] 第二个\n${workA}`);
    expect(handed(f, workB)).toEqual([]);
    expect(interpret).toHaveBeenCalledTimes(1);
  });

  it('模型已理解但建议未落账，恢复同一收件只呈现选项', async () => {
    const { f, receipt, workA, workB } = await twoDispatched();
    const original = f.rt.interpretRequirement;
    const interpret = vi.fn((system, input) => system.includes('PA24_WORK_CHOICE_V1')
      ? Promise.resolve(JSON.stringify({ position: 2, quote: '第二个' })) : original(system, input));
    f.rt.interpretRequirement = interpret;
    await reply(f, 'om_f_quote_r', F, receipt);
    await handled(f, 'om_f_quote_r');
    await f.rt.sendOutbox();

    vi.spyOn(f.rt.repos.inbox, 'finishChoiceIntent').mockRejectedValueOnce(new Error('候选建议尚未落账'));
    const eventId = 'om_f_suggestion_recovery';
    await reply(f, eventId, '第二个', await f.platformMessage('clarify:om_f_quote_r'));
    await until(async () => (await f.rt.repos.inbox.get(eventId))?.error === '候选建议尚未落账', '建议回执中断');
    expect((await f.rt.repos.inbox.get(eventId)).payload.choiceIntent).toMatchObject({ state: 'checking' });
    expect(interpret).toHaveBeenCalledTimes(1);

    await processedAgain(f, eventId);
    await handled(f, eventId);
    expect(await inboxRow(f, eventId)).toEqual([{ status: 'delivered', request_id: `clarify:${eventId}`, error: null }]);
    const choice = (await ownerOutbox(f)).find(row => row.key === `clarify:${eventId}`);
    expect(choice.text).toContain('完整交办编号确认');
    expect(choice.text).not.toContain('可先核对');
    expect(interpret).toHaveBeenCalledTimes(1);
    expect(handed(f, workA)).toEqual([]);
    expect(handed(f, workB)).toEqual([]);
  });

  it.each(['revoke', 'expired', 'timeout'])('旧候选权限变更、过期或模型超时时不直接接续 %s', async fault => {
    const { f, receipt, workA, workB } = await twoDispatched();
    const original = f.rt.interpretRequirement;
    const interpret = vi.fn(async (system, input) => {
      if (!system.includes('PA24_WORK_CHOICE_V1')) return original(system, input);
      throw Error('timeout');
    });
    f.rt.interpretRequirement = interpret;
    await reply(f, 'om_f_quote_r', F, receipt);
    await handled(f, 'om_f_quote_r');
    await f.rt.sendOutbox();
    if (fault === 'revoke') await f.rt.db.withTransaction(tx => f.rt.repos.workItems.setMandateState(tx, workB, 'revoked'));
    if (fault === 'expired') await f.rows("update pa24.trigger_disposition set created_at = '2025-01-01T00:00:00Z' where kind = 'offered'");
    const answer = fault === 'timeout' ? '第二个' : workA;
    await reply(f, 'om_f_review', answer, await f.platformMessage('clarify:om_f_quote_r'));
    await handled(f, 'om_f_review');
    expect(handed(f, workA)).toEqual([]);
    expect(handed(f, workB)).toEqual([]);
    expect(interpret).toHaveBeenCalledTimes(fault === 'timeout' ? 1 : 0);
    const prompt = (await ownerOutbox(f)).find(row => row.key.endsWith(':om_f_review'));
    expect(prompt.text).toContain(fault === 'revoke' ? '授权已变化' : '完整交办编号确认');
  });

  it('同一个澄清问题答两次：第一次选定的算数，第二次不再把原补充交给另一项', async () => {
    const { f, receipt, workA, workB } = await twoDispatched();
    await reply(f, 'om_f_quote_r', F, receipt);
    await handled(f, 'om_f_quote_r');
    await f.rt.sendOutbox();
    const question = await f.platformMessage('clarify:om_f_quote_r');
    await reply(f, 'om_f_answer', workA, question);
    await handled(f, 'om_f_answer');
    await reply(f, 'om_f_answer_again', workB, question);
    await handled(f, 'om_f_answer_again');

    expect(await inboxRow(f, 'om_f_answer_again')).toEqual([{ status: 'delivered', request_id: 'attach:om_f_quote_r', error: null }]);
    expect(handed(f, workA)).toHaveLength(1);
    expect(handed(f, workB)).toEqual([]);
    expect(await decisions(f, 'om_f_quote_r')).toHaveLength(1);
    expect(await ownerOutbox(f)).toHaveLength(1);
  });
});

describe('主人引用合并接纳回执发来补充', () => {
  it('引用整条合并回执：回执列了两项，同样只澄清一次；重投不再问', async () => {
    const { f, receipt, workA, workB } = await twoDispatched();
    await reply(f, 'om_f_quote_r', F, receipt);
    await handled(f, 'om_f_quote_r');
    expect((await ownerOutbox(f)).map(row => row.key)).toEqual(['clarify:om_f_quote_r']);
    const offered = [{ kind: 'offered', work_item_id: workA, decided: 0 }, { kind: 'offered', work_item_id: workB, decided: 0 }];
    expect(await went(f, 'om_f_quote_r')).toEqual(offered);
    expect(handed(f, workA)).toEqual([]);
    await reply(f, 'om_f_quote_r', F, receipt);
    await ticks();
    expect((await ownerOutbox(f)).map(row => row.key)).toEqual(['clarify:om_f_quote_r']);
  });

  it('回执的次序与原消息相反时，澄清按回执的次序列出；按完整编号选定后仍落到同一项', async () => {
    const { f, receipt, workA, workB } = await twoDispatched({}, [B, A]);
    expect((await f.outbox()).find(row => row.key === `reply:${E}:1`).text).toBe(`已安排 2 项交办：\n1. ${LINE_B}（编号 ${workB}）\n2. ${LINE_A}（编号 ${workA}）`);
    await reply(f, 'om_f_quote_r', F, receipt);
    await handled(f, 'om_f_quote_r');
    const [question] = await ownerOutbox(f);
    expect(question.text.split('\n').slice(1)).toEqual([`1. 待办清单——「${B}」（编号 ${workB}）`, `2. 日程查询——「${A}」（编号 ${workA}）`]);
    await f.rt.sendOutbox();
    await reply(f, 'om_f_answer', workA, await f.platformMessage('clarify:om_f_quote_r'));
    await handled(f, 'om_f_answer');
    expect(handed(f, workA)).toHaveLength(1);
    expect(handed(f, workB)).toEqual([]);
  });
});

describe('主人引用某一项的结果发来补充', () => {
  it('那一项还在运行（它的接续运行）：补充直接交给进行中的运行，带着原话和出处，不再评估', async () => {
    const { f, workA, workB } = await twoDispatched();
    const result = await f.finishWork(workA);
    await reply(f, 'om_g_first', F, result);
    await handled(f, 'om_g_first');
    const runs = await runsOf(f, workA);

    await reply(f, 'om_g_result', '按时间排一下', result);
    await handled(f, 'om_g_result');
    expect(await inboxRow(f, 'om_g_result')).toEqual([took]);
    expect(handed(f, workA).at(-1)).toBe('[本人补充] 按时间排一下\n\n[路由依据：引用原事项「日程查询」]');
    expect(handed(f, workB)).toEqual([]);
    // It went into the run already under way: no run was added.
    expect(await runsOf(f, workA)).toBe(runs);
    expect((await f.rt.repos.workItems.get(workA)).execution_scope).toMatchObject({ input: 'followup', ownerInput: { messages: [{ id: 'om_g_result', text: '按时间排一下' }], sourceId: 'om_g_result' } });
    expect(await went(f, 'om_g_result')).toEqual([{ kind: 'decision', work_item_id: workA, decided: 1 }, { kind: 'reached', work_item_id: workA, decided: 1 }]);
    expect(await ownerOutbox(f)).toEqual([]);
  });

  it('同一角色、同一标题的两项：引用哪一项的结果就交给哪一项，不按角色或标题猜', async () => {
    const { f, first, second } = await sameTitlePair();
    const result = await f.finishWork(second);
    await reply(f, 'om_for_second', F, result);
    await handled(f, 'om_for_second');
    expect(await decisions(f, 'om_for_second')).toEqual([{ kind: 'attach', reason_code: 'quoted_result', work_item_id: second,
      mandate_id: await mandateOf(f, second), eval_id: null, route_note: '引用原事项的结果' }]);
    expect(handed(f, second)).toHaveLength(1);
    expect(handed(f, first)).toEqual([]);
  });

  it('那一项已经结束：重验原授权通过后接续一次——只新增 1 条运行，不新增评估、交办和授权，结果仍回它固定的目标', async () => {
    const { f, workA, workB } = await twoDispatched();
    const result = await f.finishWork(workA);
    const before = await ledgerCounts(f), runsBefore = await runsOf(f, workA);

    await reply(f, 'om_h_result', F, result);
    await handled(f, 'om_h_result');
    expect(await inboxRow(f, 'om_h_result')).toEqual([took]);
    expect(handed(f, workA).at(-1)).toBe(`[本人补充] ${F}\n\n[路由依据：引用原事项「日程查询」]`);
    expect(handed(f, workB)).toEqual([]);
    expect(await f.rows('select status, delivery, delivery_target from pa24.work_item where id = $1', [workA])).toEqual([{ status: 'running', delivery: 'feishu:owner', delivery_target: null }]);
    expect(await runsOf(f, workA)).toBe(runsBefore + 1);
    expect((await f.rt.repos.workItems.get(workA)).execution_scope).toMatchObject({ input: 'followup', ownerInput: { messages: [{ id: 'om_h_result', text: F }], sourceId: 'om_h_result' } });
    expect(await decisions(f, 'om_h_result')).toEqual([{ kind: 'attach', reason_code: 'quoted_result', work_item_id: workA,
      mandate_id: await mandateOf(f, workA), eval_id: null, route_note: '引用原事项的结果' }]);
    expect(await went(f, 'om_h_result')).toEqual([{ kind: 'decision', work_item_id: workA, decided: 1 }, { kind: 'reached', work_item_id: workA, decided: 1 }]);
    expect(await ledgerCounts(f)).toEqual(before);
    expect(await ownerOutbox(f)).toEqual([]);
  });

  it('那一项已经结束、但它的角色已被主人停用：重验不通过，不接续，告诉主人原因', async () => {
    const { f, workA } = await twoDispatched();
    const result = await f.finishWork(workA);
    const runsBefore = await runsOf(f, workA);
    await f.rt.workspacePreferences.update({ enabledWorkers: ['memo', 'tasks'] });
    await reply(f, 'om_i_result', F, result);
    await handled(f, 'om_i_result');
    expect(await inboxRow(f, 'om_i_result')).toEqual([{ status: 'rejected', request_id: null, error: expect.stringMatching(/已停用|未启用/) }]);
    expect((await ownerOutbox(f)).map(row => row.text)).toEqual([expect.stringMatching(/^「日程查询」没有接续：.*已停用/)]);
    expect(handed(f, workA)).toEqual([]);
    expect(await decisions(f, 'om_i_result')).toEqual([]);
    expect(await f.rows('select status from pa24.work_item where id = $1', [workA])).toEqual([{ status: 'completed' }]);
    expect(await runsOf(f, workA)).toBe(runsBefore);
  });

  /** The calendar role as the workspace declares it now, with its actions replaced. */
  const calendarRoleWith = (f, actions) => { const role = f.rt.roles.get('calendar'); f.rt.roles.register({ ...role, actions }); };
  it('那一项已经结束、它的职责不再有这项交办获准的某个动作：重验不通过，不接续', async () => {
    const { f, workA } = await twoDispatched();
    const result = await f.finishWork(workA);
    const { calendar_query, ...actions } = f.rt.roles.get('calendar').actions;
    calendarRoleWith(f, actions);
    await reply(f, 'om_j_result', F, result);
    await handled(f, 'om_j_result');
    expect(await inboxRow(f, 'om_j_result')).toEqual([{ status: 'rejected', request_id: null, error: expect.stringMatching(/业务动作已变化/) }]);
    expect((await ownerOutbox(f)).map(row => row.text)).toEqual([expect.stringMatching(/^「日程查询」没有接续：.*业务动作已变化/)]);
    expect(handed(f, workA)).toEqual([]);
    expect(await decisions(f, 'om_j_result')).toEqual([]);
  });

  it('那一项已经结束、它的职责多了一个动作：这项交办获准的没有变，照常接续', async () => {
    const { f, workA } = await twoDispatched();
    const result = await f.finishWork(workA);
    // What the item was granted is the role's as it stood, narrowed to the item: a later action of the role is not
    // the item's, and does not take what is the item's away.
    calendarRoleWith(f, { ...f.rt.roles.get('calendar').actions, overview_week: async () => ({}) });
    await reply(f, 'om_k_result', F, result);
    await handled(f, 'om_k_result');
    expect(await inboxRow(f, 'om_k_result')).toEqual([took]);
    expect(handed(f, workA).at(-1)).toBe(`[本人补充] ${F}\n\n[路由依据：引用原事项「日程查询」]`);
    expect(await ownerOutbox(f)).toEqual([]);
  });

  it('那一项的授权已失效：同样不接续，如实告知', async () => {
    const { f, workA } = await twoDispatched();
    const result = await f.finishWork(workA);
    await f.rt.db.withTransaction(tx => f.rt.repos.workItems.setMandateState(tx, workA, 'revoked'));
    await reply(f, 'om_k_result', F, result);
    await handled(f, 'om_k_result');
    expect(await inboxRow(f, 'om_k_result')).toEqual([{ status: 'rejected', request_id: null, error: expect.stringContaining('授权已失效') }]);
    expect((await ownerOutbox(f)).map(row => row.text)).toEqual([expect.stringMatching(/^「日程查询」的授权已失效，没有接续/)]);
    expect(handed(f, workA)).toEqual([]);
    expect(await f.rows('select status from pa24.work_item where id = $1', [workA])).toEqual([{ status: 'completed' }]);
  });

  it('引用的是不经入口接纳的交办（直接路径建的）：按原来的规则续办，也不成为入口的事件', async () => {
    const { f } = await opened();
    const id = 'pa24-work-tasks-direct-0001';
    await f.rt.repos.workItems.insert({ id, title: '旧待办', role: 'tasks', instruction: '列出今天到期的待办', origin: 'feishu',
      parent_session_id: f.access(), child_session_id: id, delivery: 'feishu:owner', status: 'queued' });
    await f.rt.pump();
    expect(await f.rows('select status, decision_id from pa24.work_item where id = $1', [id])).toEqual([{ status: 'running', decision_id: null }]);
    const result = await f.finishWork(id);

    await reply(f, 'om_direct_reply', F, result);
    await until(async () => (await inboxRow(f, 'om_direct_reply'))[0]?.status === 'rejected', 'the reply to be handled by the rule it always had');
    // The rule of the path that admitted it: a finished item is not continued from a reply.
    expect(await inboxRow(f, 'om_direct_reply')).toEqual([{ status: 'rejected', request_id: 'followup:om_direct_reply', error: expect.stringContaining('已停止或结束') }]);
    expect((await ownerOutbox(f)).map(row => row.text)).toEqual([expect.stringMatching(/^「旧待办」未接纳这次补充：/)]);
    expect(await f.rows('select count(*) as n from pa24.trigger_event where origin_event_id = $1', ['om_direct_reply'])).toEqual([{ n: 0 }]);
  });

  it('那一项是主人亲手停下的：补充不复活它，如实告知', async () => {
    const { f, workA } = await twoDispatched();
    const result = await f.finishWork(workA);
    await f.rt.repos.workItems.update(workA, { status: 'stopped' });
    await reply(f, 'om_j_result', F, result);
    await handled(f, 'om_j_result');
    expect(await inboxRow(f, 'om_j_result')).toEqual([{ status: 'rejected', request_id: null, error: expect.stringContaining('已停止') }]);
    expect((await ownerOutbox(f)).map(row => row.text)).toEqual([expect.stringMatching(/「日程查询」已按你的要求停止/)]);
    expect(handed(f, workA)).toEqual([]);
    expect(await decisions(f, 'om_j_result')).toEqual([]);
  });

  it('那一项还在排队、尚未开始：补充不交给它，如实告知主人等它开始后再发', async () => {
    // One slot for two items: the second waits in the queue.
    const { f, receipt, workA, workB } = await twoDispatched({ config: { maxWorkers: 1 } });
    expect(await f.rows('select id, status from pa24.work_item order by created_at')).toEqual([{ id: workA, status: 'running' }, { id: workB, status: 'queued' }]);
    await reply(f, 'om_f_quote_r', F, receipt);
    await handled(f, 'om_f_quote_r');
    await f.rt.sendOutbox();
    await reply(f, 'om_f_answer', workB, await f.platformMessage('clarify:om_f_quote_r'));
    await handled(f, 'om_f_answer');

    expect(await inboxRow(f, 'om_f_answer')).toEqual([{ status: 'rejected', request_id: null, error: expect.stringContaining('排队') }]);
    // Newest first: the refusal after the question.
    expect((await ownerOutbox(f)).map(row => row.key)).toEqual(['route-queued:om_f_answer', 'clarify:om_f_quote_r']);
    expect((await ownerOutbox(f))[0].text).toBe('「待办清单」还在排队、尚未开始，这次补充没有交给它；它开始后请再发一次。');
    expect(handed(f, workA)).toEqual([]);
    expect(handed(f, workB)).toEqual([]);
    expect(await decisions(f, 'om_f_quote_r')).toEqual([]);
    expect(await f.rows('select status from pa24.work_item where id = $1', [workB])).toEqual([{ status: 'queued' }]);
  });

  it('那一项由业务 Skill 执行：按现行规则请主人到电脑端的运行详情办理，不另起 Worker', async () => {
    const SKILL_QUOTE = '把到期待办列出来';
    const f = await routingFixture({ router: true }); cleanup.push(() => f.cleanup());
    const skill = await managedSkill(f.rt.db);
    await f.rt.workspacePreferences.update({ enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'], extraBusinessSkills: [skill.entry.name] });
    await ownerMessage(f, 'om_skill', `查一下明天下午的日程，${SKILL_QUOTE}`);
    const { call } = await leadTurn(f, 1, 'om_skill');
    ok(await call('pa24_route', { items: [{ quote: SKILL_QUOTE, role: 'skill', title: '到期待办' }] }));
    ok(await call('pa24_route', { decisions: [{ quote: SKILL_QUOTE, line: '到期待办：列出今天到期的待办', skill: skill.entry.name }] }));
    f.endTurn(1, ['om_skill'], '已经安排好了。');
    await until(async () => (await f.outbox()).some(row => row.key === 'reply:om_skill:1'), 'the receipt to be queued');
    await f.rt.sendOutbox();

    await reply(f, 'om_skill_supp', F, await f.platformMessage('reply:om_skill:1'));
    await handled(f, 'om_skill_supp');
    expect(await inboxRow(f, 'om_skill_supp')).toEqual([{ status: 'rejected', request_id: null, error: expect.stringContaining('运行详情') }]);
    expect((await ownerOutbox(f)).map(row => row.text)).toEqual([expect.stringMatching(/^「到期待办」.*运行详情/)]);
    expect(await decisions(f, 'om_skill_supp')).toEqual([]);
  });
});

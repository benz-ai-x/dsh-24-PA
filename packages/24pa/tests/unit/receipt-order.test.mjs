import { afterEach, expect, it } from 'vitest';
import { jsonFingerprint } from '../../lib/util.js';
import { leadTurn, until } from '../helpers/routing-runtime.mjs';
import { A, B, E, F, ITEMS, handed, handled, inboxRow, ok, opened, ownerOutbox, receiptDelivered, reply, twoDispatched } from '../helpers/routing-followup.mjs';

const cleanup = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

async function question(f, id, parent, text = F) {
  await reply(f, id, text, parent);
  await handled(f, id);
  await f.rt.sendOutbox();
  return f.platformMessage(`clarify:${id}`);
}

it('同一毫秒接纳的同名事项按回执顺序编号，序数只提议，完整编号才续办', async () => {
  const { f, call } = await opened(cleanup);
  const { results } = ok(await call('pa24_route', { items: ITEMS.map(item => ({ ...item, title: '查询' })),
    decisions: [B, A].map(quote => ({ quote, line: '查询' })) }));
  const [todo, calendar] = results.map(result => result.workId);
  f.endTurn(1, [E], '已接纳。');
  const receipt = await receiptDelivered(f);
  await f.rows('update pa24.work_item set created_at = (select min(created_at) from pa24.work_item)');
  // Original message: calendar first. Receipt: to-do first. Sort by neither clock nor work id.
  const locate = id => f.routing.attach.locate(id);
  expect((await locate(`msg_${E}`)).candidates.map(row => row.item.id)).toEqual([calendar, todo]);
  const first = await question(f, 'f_first', receipt);
  const again = await question(f, 'f_unsure', first, '查询');
  for (const row of await ownerOutbox(f)) expect(row.text.split('\n').slice(1, 3)).toEqual([
    `1. 查询——「${B}」（编号 ${todo}）`, `2. 查询——「${A}」（编号 ${calendar}）`,
  ]);
  const numbered = await question(f, 'f_numbered', again, '第1项');
  expect(handed(f, todo)).toEqual([]);
  expect(handed(f, calendar)).toEqual([]);
  expect((await ownerOutbox(f)).find(row => row.key === 'clarify:f_numbered').text).toContain('完整交办编号确认');
  await reply(f, 'choice', todo, numbered);
  await handled(f, 'choice');
  expect(handed(f, todo)).toEqual([expect.stringContaining(F)]);
  expect(handed(f, calendar)).toEqual([]);
});

it('升级前已发送的澄清问题按实际回执文字复原编号，缺失候选时不能缩为单选', async () => {
  const { f, receipt, workA, workB } = await twoDispatched(cleanup);
  const message = await question(f, 'f_before', receipt);
  const [prompt] = await ownerOutbox(f);
  const [head, first, second] = prompt.text.split('\n');
  const text = [head, second.replace(/^2/, '1'), first.replace(/^1/, '2')].join('\n');
  await f.rows('update pa24.outbox set content = $1 where message_id = $2', [JSON.stringify({ text }), message]);
  // Legacy offers predated the versioned order fingerprint.
  const trigger = await f.repos.triggerEvents.byOrigin('feishu', 'f_before');
  for (const workId of [workA, workB]) {
    const legacy = 'disposition-' + jsonFingerprint([trigger.id, 'offered', workId]).slice(0, 24);
    await f.rows("update pa24.trigger_disposition set id = $1 where trigger_id = $2 and work_item_id = $3 and kind = 'offered'", [legacy, trigger.id, workId]);
  }
  const locate = () => f.routing.attach.locate(message);
  const historical = await locate();
  expect(historical).toMatchObject({ kind: 'answer', explicit: false, snapshotCurrent: true });
  expect(historical.candidates.map(row => row.item.id)).toEqual([workB, workA]);
  await f.rows("delete from pa24.trigger_disposition where kind = 'offered' and work_item_id = $1", [workA]);
  expect(await locate()).toEqual({ kind: 'invalid' });
});

it.each([
  ['末项决定', 'delete from pa24.routing_decision where work_item_id = (select work_item_id from pa24.routing_receipt_member where seq = 1)'],
  ['末项成员', 'delete from pa24.routing_receipt_member where seq = 1'],
  ['顺序不一致', 'update pa24.routing_receipt_member set seq = 1 - seq'],
  ['末项授权', 'delete from pa24.work_mandate where work_item_id = (select work_item_id from pa24.routing_receipt_member where seq = 1)'],
  ['原接纳回执', 'delete from pa24.routing_receipt'],
])('合并接纳缺证时拒绝引用，不发给仅剩的另一项（%s）', async (reason, damage) => {
  const { f, receipt, workA, workB } = await twoDispatched(cleanup);
  await f.rows(damage);
  if (reason !== '顺序不一致') expect(await f.routing.attach.locate(`msg_${E}`)).toEqual({ kind: 'invalid' });
  await reply(f, 'damaged', F, receipt);
  await handled(f, 'damaged');
  expect(await inboxRow(f, 'damaged')).toEqual([expect.objectContaining({ status: 'rejected' })]);
  expect(f.prompts).toHaveLength(1);
  expect(handed(f, workA)).toEqual([]);
  expect(handed(f, workB)).toEqual([]);
});

it('原结果仍有分派决定但授权丢失时不得按旧委派续办', async () => {
  const { f, workA } = await twoDispatched(cleanup);
  const result = await f.finishWork(workA);
  await f.rows('delete from pa24.work_mandate where work_item_id = $1', [workA]);
  await reply(f, 'missing', F, result);
  await handled(f, 'missing');
  expect(await inboxRow(f, 'missing')).toEqual([expect.objectContaining({ status: 'rejected' })]);
  expect(handed(f, workA)).toEqual([]);
});

it('同一回合的兼容委派由 Lead 自行回复，仍可按收到的完整交办编号补充', async () => {
  const { f, call } = await opened(cleanup);
  ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: '查日程' }] }));
  const { workId } = ok(await call('pa24_delegate', { worker: 'tasks', title: '列待办', instruction: B }));
  f.endTurn(1, [E], '两项均已接单。');
  const receipt = await receiptDelivered(f);
  const prompt = await question(f, 'f_compat', receipt);
  const numbered = await question(f, 'f_numbered', prompt, '2');
  expect(handed(f, workId)).toEqual([]);
  await reply(f, 'choice', workId, numbered);
  await handled(f, 'choice');
  expect(handed(f, workId)).toEqual([expect.stringContaining(F)]);
});

it('一条消息分两次评估接纳，原消息仍列出两项，每份回执只指向该次接单', async () => {
  const { f, call } = await opened(cleanup);
  const entry = f.routing;
  const [todo] = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: B, line: '待办' }] })).results;
  const [first] = await f.rows('select id from pa24.routing_eval');
  expect((await entry.router.expireEvaluation(first.id)).outcome).toBe('requeued');
  f.endTurn(1, [E], '已接纳一项。');
  const receiptB = await receiptDelivered(f);
  await until(() => f.prompts.length === 2, '第二次评估');
  const second = await leadTurn(f, 2, E);
  const [calendar] = ok(await second.call('pa24_route', { items: [...ITEMS].reverse(), decisions: [{ quote: A, line: '日程' }] })).results;
  f.endTurn(2, [E], '已接纳第二项。');
  await until(async () => (await f.outbox()).some(row => row.key === `reply:${E}:2`), '第二份回执');
  await f.rt.sendOutbox();
  const ids = async id => (await entry.attach.locate(id)).candidates.map(row => row.item.id);
  expect(await ids(`msg_${E}`)).toEqual([calendar.workId, todo.workId]);
  expect(await ids(receiptB)).toEqual([todo.workId]);
  expect(await ids(await f.platformMessage(`reply:${E}:2`))).toEqual([calendar.workId]);
});

it('否定一项并提及另一编号时继续澄清，不能按名称子串接单', async () => {
  const { f, receipt, workA, workB } = await twoDispatched(cleanup);
  const first = await question(f, 'ambiguous', receipt, '确认取消这场会议');
  const again = await question(f, 'excluding', first, '不是日程查询，是第二项');
  expect(again).toBeTruthy();
  expect(handed(f, workA)).toEqual([]);
  expect(handed(f, workB)).toEqual([]);
  await reply(f, 'choice', workB, again);
  await handled(f, 'choice');
  expect(handed(f, workB)).toHaveLength(1);
  expect(handed(f, workA)).toEqual([]);
});

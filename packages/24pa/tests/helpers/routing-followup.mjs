import { expect } from 'vitest';
import { EVENT_E as E, QUOTE_A as A, QUOTE_B as B, routingFixture, ownerMessage, leadTurn, until } from './routing-runtime.mjs';

// What the tests of an owner's follow-up to work under way read and drive (#350): the #347 sample message
// with both items accepted, the owner's replies to it, and the records that say where each reply went.

export { E, A, B };
export const ITEMS = [{ quote: A, role: 'calendar', title: '日程查询' }, { quote: B, role: 'tasks', title: '待办清单' }];
export const LINE_A = '日程查询：查明天下午的日程', LINE_B = '待办清单：列出今天到期的待办';
/** The owner's constraint, sent later as a reply. */
export const F = '只看三点以后的';
export const ok = result => { expect(result.isError, JSON.stringify(result)).not.toBe(true); return result.value; };

/** The entry switched on, the sample message with the Lead's turn open on it. `cleanup` is the test file's. */
export async function opened(cleanup, options = {}) {
  const f = await routingFixture({ router: true, ...options }); cleanup.push(() => f.cleanup());
  await ownerMessage(f);
  return { f, ...await leadTurn(f) };
}
/** Waits until the Lead's turn that accepted work has ended and its merged receipt reached the owner. */
export async function receiptDelivered(f) {
  await until(async () => (await f.outbox()).some(row => row.key === `reply:${E}:1`), 'the receipt to be queued');
  await f.rt.sendOutbox();
  return f.platformMessage(`reply:${E}:1`);
}
/** E's two items accepted in one turn, and the merged receipt delivered to the owner. `order` decides them in that order. */
export async function twoDispatched(cleanup, options = {}, order = [A, B]) {
  const { f, call } = await opened(cleanup, options);
  const accepted = ok(await call('pa24_route', { items: ITEMS, decisions: order.map(quote => ({ quote, line: quote === A ? LINE_A : LINE_B })) }));
  f.endTurn(1, [E], '已经安排好了。');
  const receipt = await receiptDelivered(f);
  return { f, call, receipt, workA: accepted.results.find(result => result.quote === A).workId, workB: accepted.results.find(result => result.quote === B).workId };
}

/** A reply from the owner that quotes `parentMessageId`. Its own message id is the one the entry keeps for it. */
export const reply = (f, eventId, text, parentMessageId) => f.inject(eventId, text, { messageId: `msg_${eventId}`, parentMessageId });
/** Where a message's event actually went, in the order it was written. */
export const went = (f, originEventId) => f.rows('select d.kind, d.work_item_id, d.decision_id is not null as decided from pa24.trigger_disposition d join pa24.trigger_event t on t.id = d.trigger_id where t.origin_event_id = $1 order by d.rowid', [originEventId]);
/** The entry is done with the message: it went where it belongs, or was refused. A supplement a Worker's session
 * took stays admitted until the Worker's turn consumes it, as every input to a Worker session does; the last
 * thing written for it is that it reached the work. */
export const handled = (f, eventId) => until(async () => {
  const row = (await f.rows('select status from pa24.inbox where event_id = $1', [eventId]))[0];
  if (!['delivered', 'admitted', 'rejected'].includes(row?.status)) return false;
  return row.status !== 'admitted' || (await went(f, eventId)).some(entry => entry.kind === 'reached');
}, `${eventId} to be handled`);
export const inboxRow = (f, eventId) => f.rows('select status, request_id, error from pa24.inbox where event_id = $1', [eventId]);
/** A message put back as if the dispatcher had not finished with it — its row as a restart finds an unfinished
 * one — and the dispatcher's pass, as an inbound event kicks it. */
export async function processedAgain(f, eventId) {
  await f.rows("update pa24.inbox set status = 'received' where event_id = $1", [eventId]);
  await f.rt.inboxLifecycle.dispatch();
}
/** The fake host's receipt of a message handed to a running session. */
export const took = { status: 'admitted', request_id: expect.stringMatching(/^continue-\d+$/), error: null };
/** What was decided about a message's event. */
export const decisions = (f, originEventId) => f.rows('select kind, reason_code, work_item_id, mandate_id, eval_id, route_note from pa24.routing_decision where trigger_id = (select id from pa24.trigger_event where origin_event_id = $1) order by created_at', [originEventId]);
/** The inputs the work item's runs received, oldest first. */
export const inputs = (f, workItemId) => f.rows('select i.status, i.native_message_id from pa24.worker_run_input i join pa24.worker_run r on r.id = i.run_id where r.work_item_id = $1 order by i.created_at, i.rowid', [workItemId]);
/** What the Worker's session was handed beyond its start, each without the standing guidance and the earlier
 * runs' record that every continuation input also carries. */
export const handed = (f, workItemId) => f.sent.filter(message => message.childId === workItemId)
  .map(message => message.texts[0].split(/\n\n(?:沿原交办完成剩余工作|原执行和核对依据)/)[0]);
/** What the entry told the owner on its own behalf, newest first: neither a turn's reply nor a work result. */
export const ownerOutbox = async f => (await f.outbox()).filter(row => !/^(reply|workitem):/.test(row.key));
/** Evaluations, work items and mandates on record. */
export const ledgerCounts = async f => (await f.rows(`select (select count(*) from pa24.routing_eval) as evals,
  (select count(*) from pa24.work_item) as items, (select count(*) from pa24.work_mandate) as mandates`))[0];
export const runsOf = async (f, workItemId) => (await f.rows('select count(*) as n from pa24.worker_run where work_item_id = $1', [workItemId]))[0].n;
export const mandateOf = async (f, workItemId) => (await f.rows('select mandate_id from pa24.work_item where id = $1', [workItemId]))[0].mandate_id;

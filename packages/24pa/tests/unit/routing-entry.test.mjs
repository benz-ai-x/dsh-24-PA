import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { WorkRouter } from '../../lib/work-router.js';
import { InboxLifecycle } from '../../lib/inbox-lifecycle.js';
import { RoutingEntry } from '../../lib/routing-entry.js';
import { LEDGER, admitting } from '../helpers/superagent-dispatch.mjs';

// The isolated message entry of #349: a verified owner message becomes one event, is handed to the Lead one
// evaluation at a time, and what the Lead's turn decided comes back to the owner as one reply.

let root, db, repos, router, entry, submitted, notices, clock;
const TIMEOUT = 1000;
const T0 = Date.parse('2026-12-09T10:00:00.000Z');
const LEAD = 'sample-access-session';
const OWNER = 'feishu:ou_sample_owner';
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-superagent-entry-')); db = new SqliteDb(join(root, 'pa24.db'));
  await db.migrate(LEDGER); repos = createRepos(db); submitted = []; notices = []; clock = T0;
  build();
});
afterEach(async () => { await db?.close(); await rm(root, { recursive: true, force: true }); });
function build(options = {}) {
  router = new WorkRouter({ db, repos, verify: admitting(), evaluationTimeoutMs: TIMEOUT });
  entry = new RoutingEntry({
    db, repos, router, leadSessionId: () => LEAD, policyVersion: () => 'policy-sample-1', now: () => new Date(clock),
    // As the runtime's admission does: a row handed to the host is 'admitted' from then on.
    submit: async row => { submitted.push(row.event_id); await repos.inbox.mark(row.event_id, { status: 'admitted' }); },
    notify: async (key, text) => { notices.push({ key, text }); }, ...options,
  });
}
const rows = (sql, values = []) => db.query(sql, values).then(result => result.rows);
const TEXT = '查一下明天下午的日程，再列出我今天到期的待办';

/** An owner message as the dispatcher hands the row to the entry: claimed, and not yet submitted. */
async function arrived(id, text = TEXT) {
  await repos.inbox.insert({ eventId: id, source: 'feishu', kind: 'message', payload: { eventId: id, appId: 'cli_sample_app', tenantKey: 'tenant_sample', senderOpenId: 'ou_sample_owner', text } });
  const row = (await repos.inbox.claim(5)).find(candidate => candidate.event_id === id);
  return { row, source: { kind: 'feishu', app: 'cli_sample_app', tenant: 'tenant_sample', owner: 'ou_sample_owner', originEventId: id }, text, replyTarget: OWNER };
}
const receive = input => entry.receive(input);
const evaluations = () => rows('select seq, status, reason from pa24.routing_eval order by seq');
const triggers = () => rows('select id from pa24.trigger_event order by id');
const E = 'om_sample_event_e', F = 'om_sample_event_f';
/** The Lead's turn ends. As in the runtime, each consumed row is settled first: its reply delivered and the
 * row closed as delivered, or as rejected when the turn failed. */
async function endTurn(turn, ids, reply, failed = false) {
  const result = await entry.turnEnd(turn, ids, reply, { failed, settle: async replies => {
    for (const id of Object.keys(replies)) await repos.inbox.mark(id, { status: 'delivered' });
  } });
  return result;
}

function feishuMessage(eventId, messageId, extra = {}) {
  return { eventId, source: 'feishu', kind: 'message', payload: {
    eventId, messageId, appId: 'app', tenantKey: 'tenant', senderOpenId: 'owner', chatType: 'p2p', text: TEXT, ...extra,
  } };
}

describe('入口：登记与串行评估', () => {
  it('一条主人消息到达入口：登记一次、打开评估并交给 Lead；原文与回复目标随事件保存', async () => {
    const message = await arrived(E);
    expect(await receive(message)).toEqual({ waiting: false, trigger: expect.objectContaining({ id: `feishu:${LEDGER.workspaceId}:cli_sample_app:tenant_sample:${E}`, text: TEXT, reply_target: OWNER, session_id: LEAD }) });
    expect(submitted).toEqual([E]);
    expect(await evaluations()).toEqual([{ seq: 1, status: 'active', reason: null }]);
    expect(await rows('select policy_version, lead_session_id, route_key from pa24.routing_eval')).toEqual([
      { policy_version: 'policy-sample-1', lead_session_id: LEAD, route_key: `feishu:${LEDGER.workspaceId}:cli_sample_app/tenant_sample/ou_sample_owner` },
    ]);
  });

  it('只在同一飞书身份内去重。拒收和审核卡不占用消息号，原消息并发重投只入队一次', async () => {
    await repos.inbox.insertRejected(feishuMessage('group', 'msg-1', { chatType: 'group' }), '仅处理主人私聊消息。');
    await repos.inbox.insert({ ...feishuMessage('card', 'msg-1'), kind: 'card' });
    const concurrent = await Promise.all([E, F].map(id => repos.inbox.insert(feishuMessage(id, 'msg-1'))));
    expect(concurrent.filter(result => result.inserted)).toHaveLength(1);
    expect(concurrent.map(result => result.row.event_id)).toEqual([E, E]);
    await repos.inbox.mark(E, { status: 'delivered' });
    expect((await repos.inbox.insert(feishuMessage('retry', 'msg-1'))).inserted).toBe(false);
    for (const field of ['messageId', 'appId', 'tenantKey', 'senderOpenId']) {
      expect((await repos.inbox.insert(feishuMessage(field, 'msg-1', { [field]: 'other' }))).inserted).toBe(true);
    }
  });

  it('旧版本用消息号入账且缺应用和企业，升级后同一主人重投不再入队，也不补写旧授权', async () => {
    const missing = { appId: '', tenantKey: '' };
    const old = feishuMessage('old', 'old', missing);
    await repos.inbox.insert(old);
    await repos.inbox.mark('old', { status: 'delivered' });
    const before = await repos.inbox.get('old');
    expect(await repos.inbox.insert(feishuMessage('replay', 'old'))).toEqual({ inserted: false, row: before });
    expect(await repos.inbox.get('old')).toEqual(before);
    expect(await repos.inbox.get('replay')).toBeNull();
    expect((await repos.inbox.insert(feishuMessage('another', 'old', { senderOpenId: 'other' }))).inserted).toBe(true);
    await repos.inbox.insertRejected(feishuMessage('refused', 'refused', missing), '入口前拒收');
    expect((await repos.inbox.insert(feishuMessage('valid', 'refused'))).inserted).toBe(true);
    await repos.inbox.insert(feishuMessage('different-event', 'msg', missing));
    expect((await repos.inbox.insert(feishuMessage('new', 'msg'))).inserted).toBe(true);
    await repos.inbox.insert(feishuMessage('partial', 'partial', { tenantKey: '' }));
    expect((await repos.inbox.insert(feishuMessage('retry', 'partial'))).inserted).toBe(true);
  });

  it('旧版已回告重复页的消息换事件号重投时沿用原记录', async () => {
    const photo = { messageType: 'image', imageKey: 'same' };
    await repos.inbox.insert(feishuMessage('dup', 'dup', { ...photo, appId: '', tenantKey: '' }));
    await repos.inbox.mark('dup', { status: 'duplicate', error: '重复页' });
    expect(await repos.inbox.insert(feishuMessage('replay', 'dup', photo))).toMatchObject({ inserted: false, row: { event_id: 'dup' } });
  });

  it.each(['image', 'file'])('旧版飞书已登记缺页的 %s 在升级重投后不再新建笔记，补发新页仍可入队', async messageType => {
    const photo = { messageType, [messageType + 'Key']: 'photo-key' };
    await repos.inbox.insert(feishuMessage('photo', 'photo', { ...photo, appId: '', tenantKey: '' }));
    await repos.notes.insertNote({ id: 'note', title: '笔记', origin: 'feishu' });
    await repos.notes.insertPage({ note_id: 'note', page_no: 1, message_id: 'photo', image_key: 'photo-key',
      media_type: 'unknown', byte_size: 0, sha256: '', storage_path: '', source_type: messageType, quality: '格式不支持', status: 'rejected' });
    await repos.inbox.mark('photo', { status: 'rejected', error: '格式不支持' });
    expect(await repos.inbox.insert(feishuMessage('replay', 'photo', photo))).toMatchObject({ inserted: false, row: { event_id: 'photo' } });
    expect((await repos.inbox.insert(feishuMessage('replacement', 'new-photo', photo))).inserted).toBe(true);
  });

  it('重启中断已受理消息的答复，退出试点后更换事件号不能再次入队', async () => {
    await repos.inbox.insert(feishuMessage(E, 'msg-taken'));
    await repos.inbox.mark(E, { status: 'admitted', targetSession: LEAD, requestId: 'original-request' });
    await InboxLifecycle.recover(repos.inbox, async () => true, async () => {});
    expect(await repos.inbox.get(E)).toMatchObject({ status: 'rejected', request_id: 'original-request' });
    expect(await repos.inbox.insert(feishuMessage(F, 'msg-taken'))).toMatchObject({ inserted: false, row: { event_id: E } });
    expect(await repos.inbox.claim(1)).toEqual([]);
  });

  it('同一条飞书原消息用两个事件号并发抵达，已经排队的副本和结束后的重投都不再评估', async () => {
    const first = await arrived(E), second = await arrived(F);
    const send = input => receive({ ...input, originMessageId: 'msg-1' });
    const results = await Promise.all([send(first), send(second)]);
    expect(results[1].trigger.id).toBe(results[0].trigger.id);
    expect(submitted).toEqual([E]);
    expect((await repos.inbox.get(F)).status).toBe('duplicate');
    await endTurn(1, [E], '已安排');
    await send(await arrived('retry'));
    expect((await repos.inbox.get('retry')).status).toBe('duplicate');
    expect(submitted).toEqual([E]);
    expect(await triggers()).toHaveLength(1);
    expect(await evaluations()).toHaveLength(1);
  });

  it('换绑后同号消息按来源身份各自登记，换回原身份还能找到原来的触发', async () => {
    const { source } = await arrived(E);
    const send = (originEventId, tenant) => router.receive({ source: { ...source, originEventId, tenant },
      sessionId: LEAD, text: TEXT, originMessageId: 'msg-1' });
    const original = await send(E, 'first');
    const rebound = await send(F, 'second');
    expect(rebound.repeated).toBe(false);
    expect(rebound.trigger.id).not.toBe(original.trigger.id);
    expect(await send('retry', 'first')).toEqual({ repeated: true, trigger: original.trigger });
    expect(await triggers()).toHaveLength(2);
  });

  it('首个评估还在进行时又来一条消息：照常登记，但不交给 Lead；前一回合结束后才交给它，两次评估各有自己的 ID', async () => {
    const first = await arrived(E), second = await arrived(F, '把本周周报发给团队');
    await receive(first);
    expect(await receive(second)).toMatchObject({ waiting: true });
    expect(submitted).toEqual([E]);
    expect((await triggers()).map(row => row.id)).toHaveLength(2);
    expect(await rows("select trigger_id from pa24.routing_eval where status = 'active'")).toEqual([{ trigger_id: `feishu:${LEDGER.workspaceId}:cli_sample_app:tenant_sample:${E}` }]);

    await endTurn(1, [E], '第一回合的答复');
    expect(submitted).toEqual([E, F]);
    const ids = (await rows('select id from pa24.routing_eval order by seq')).map(row => row.id);
    expect(new Set(ids).size).toBe(2);
    expect(await evaluations()).toEqual([{ seq: 1, status: 'closed', reason: 'answered' }, { seq: 1, status: 'active', reason: null }]);
  });

  it('交给 Lead 时宿主没收下：评估以失败结束、不占住入口，收件记录记为拒绝', async () => {
    build({ submit: async () => { throw Object.assign(new Error('宿主未接纳输入。'), { outcome: 'rejected' }); } });
    const message = await arrived(E);
    await expect(receive(message)).rejects.toThrow(/宿主未接纳输入/);
    expect(await evaluations()).toEqual([{ seq: 1, status: 'closed', reason: 'failed' }]);
    expect((await repos.inbox.get(E)).status).toBe('rejected');
  });
});

describe('入口：回合结束与答复', () => {
  it('普通提问：Lead 直接答复，评估结束，没有分派项也没有交办', async () => {
    await receive(await arrived('om_sample_question', '明天下午我有什么安排'));
    expect(await endTurn(1, ['om_sample_question'], '明天下午有两项日程：产品评审和客户通话。')).toEqual({ om_sample_question: '明天下午有两项日程：产品评审和客户通话。' });
    expect(await evaluations()).toEqual([{ seq: 1, status: 'closed', reason: 'answered' }]);
    expect(await rows('select decision_item_id from pa24.routing_item')).toEqual([]);
    expect(await rows('select id from pa24.work_item')).toEqual([]);
    expect(await rows('select id from pa24.routing_decision')).toEqual([]);
  });

  it('这一回合接纳了交办：回给主人的那条是合并接纳回执，不是 Lead 的整轮输出', async () => {
    const { trigger } = await receive(await arrived(E));
    await entry.delivered(E);
    const evaluation = (await rows('select id from pa24.routing_eval'))[0].id;
    await entry.receipts.record({ inboxEventId: E, triggerId: trigger.id, evalId: evaluation, turn: 1 }, { workItemId: 'pa24-work-calendar-sample-a', decisionItemId: 'item-a', line: '日程查询：查明天下午的日程' });
    await entry.receipts.record({ inboxEventId: E, triggerId: trigger.id, evalId: evaluation, turn: 1 }, { workItemId: 'pa24-work-tasks-sample-b', decisionItemId: 'item-b', line: '待办清单：列出今天到期的待办' });
    expect(await endTurn(1, [E], '好的，我已经为你安排了日程查询和待办清单，稍后分别告诉你结果，请稍候。')).toEqual({
      [E]: '已安排 2 项交办：\n1. 日程查询：查明天下午的日程（编号 pa24-work-calendar-sample-a）\n2. 待办清单：列出今天到期的待办（编号 pa24-work-tasks-sample-b）',
    });
  });

  it('兼容工具接纳的交办没有回执文本：回给主人的仍是 Lead 的整轮输出，成员照样记下', async () => {
    const { trigger } = await receive(await arrived(E));
    await entry.receipts.record({ inboxEventId: E, triggerId: trigger.id, evalId: 'eval-sample', turn: 1 }, { workItemId: 'pa24-work-calendar-sample-a', decisionItemId: 'item-a' });
    expect(await endTurn(1, [E], '已为你安排日程查询，交办编号 pa24-work-calendar-sample-a。')).toEqual({ [E]: '已为你安排日程查询，交办编号 pa24-work-calendar-sample-a。' });
    expect(await rows('select work_item_id, decision_item_id from pa24.routing_receipt_member')).toEqual([{ work_item_id: 'pa24-work-calendar-sample-a', decision_item_id: 'item-a' }]);
  });

  it('到期前兼容工具接纳了交办（没有回执文本）、到期后才结束：回给主人的是 Lead 的整轮输出', async () => {
    const { trigger } = await receive(await arrived(E));
    await entry.receipts.record({ inboxEventId: E, triggerId: trigger.id, evalId: 'eval-sample', turn: 1 }, { workItemId: 'pa24-work-calendar-sample-a', decisionItemId: 'item-a' });
    await entry.delivered(E);
    clock += TIMEOUT;
    await entry.sweep();
    expect(await endTurn(1, [E], '已为你安排日程查询，交办编号 pa24-work-calendar-sample-a。')).toEqual({ [E]: '已为你安排日程查询，交办编号 pa24-work-calendar-sample-a。' });
    expect(submitted).toEqual([E, E]);
  });

  it('失败与到期合计最多重排两次，不把中间失败当成答复', async () => {
    await receive(await arrived(E));
    for (const turn of [1, 2, 3]) {
      await entry.delivered(E);
      if (turn === 2) { clock += TIMEOUT; await entry.sweep(); }
      expect(await endTurn(turn, [E], '本轮未完成：模型执行失败', true)).toEqual({ [E]: null });
    }
    expect((await evaluations()).map(e => e.reason)).toEqual(['expired', 'expired', 'evaluations_expired']);
    expect(submitted).toEqual([E, E, E]);
    expect(notices.map(n => n.text)).toEqual([expect.stringContaining('待你处理')]);
  });
});

describe('入口：评估时限', () => {
  it('时限从 Lead 取走消息时开始计：到期前不动，到期后重排，等这一回合结束才把事件重新交给 Lead', async () => {
    await receive(await arrived(E));
    clock = T0 + 5000;
    await entry.delivered(E);
    expect(await rows('select delivered_at, due_at from pa24.routing_eval')).toEqual([{ delivered_at: new Date(T0 + 5000), due_at: new Date(T0 + 5000 + TIMEOUT) }]);

    clock = T0 + 5000 + TIMEOUT - 1;
    await entry.sweep();
    expect(await evaluations()).toEqual([{ seq: 1, status: 'active', reason: null }]);

    clock = T0 + 5000 + TIMEOUT;
    await entry.sweep();
    expect(await evaluations()).toEqual([{ seq: 1, status: 'closed', reason: 'expired' }]);
    // The Lead's turn is still open: the event is not put in front of the Lead a second time until it ends.
    expect(submitted).toEqual([E]);
    expect(notices).toEqual([]);

    // The turn ends after its evaluation did, with a question of its own: that is nobody's answer, and nothing
    // is sent for it.
    expect(await endTurn(1, [E], '先确认一下：这两件事都要今天办吗？')).toEqual({ [E]: null });
    expect(submitted).toEqual([E, E]);
    // The same event, read again: the re-arranged evaluation is its second.
    expect(await evaluations()).toEqual([{ seq: 1, status: 'closed', reason: 'expired' }, { seq: 2, status: 'active', reason: null }]);
  });

  it('到期前这一回合接纳了交办、到期后才结束：接纳回执照发给主人，其余输出不发；消息重新交给 Lead', async () => {
    const { trigger } = await receive(await arrived(E));
    await entry.delivered(E);
    const evaluation = (await rows('select id from pa24.routing_eval'))[0].id;
    await entry.receipts.record({ inboxEventId: E, triggerId: trigger.id, evalId: evaluation, turn: 1 }, { workItemId: 'pa24-work-calendar-sample-a', decisionItemId: 'item-a', line: '日程查询：查明天下午的日程' });
    clock += TIMEOUT;
    await entry.sweep();
    expect(await endTurn(1, [E], '已经为你安排了日程查询，待办清单也马上处理。')).toEqual({ [E]: '已安排交办：日程查询：查明天下午的日程（编号 pa24-work-calendar-sample-a）' });
    expect(submitted).toEqual([E, E]);
  });

  it('排在前面的五条拒收记录不占用重排位置', async () => {
    for (let index = 0; index < 5; index++) {
      const input = await arrived(`om_old_${index}`);
      await router.receive({ ...input, sessionId: LEAD });
      await repos.inbox.mark(input.row.event_id, { status: 'rejected' });
    }
    await receive(await arrived(E));
    await entry.delivered(E);
    await endTurn(1, [E], '', true);
    expect(submitted).toEqual([E, E]);
  });

  it('第三次到期后丢进程，已接纳项的回执按原键补齐，未决部分仍待本人处理', async () => {
    const { trigger } = await receive(await arrived(E));
    for (const turn of [1, 2]) {
      await entry.delivered(E);
      await endTurn(turn, [E], '', true);
    }
    await entry.delivered(E);
    const evaluation = await repos.routingEvals.activeForTrigger(trigger.id);
    await entry.receipts.record({ inboxEventId: E, triggerId: trigger.id, evalId: evaluation.id, turn: 3 },
      { workItemId: 'work-a', decisionItemId: 'item-a', line: '查日程' });
    clock += TIMEOUT;
    await entry.sweep();
    await entry.restart({ allowed: () => true, defer: () => { throw new Error('不能再重排'); } });
    expect(notices).toContainEqual({ key: `reply:${E}:3`, text: '已安排交办：查日程（编号 work-a）' });
    expect(notices).toContainEqual(expect.objectContaining({ key: `routing-unavailable:${trigger.id}` }));
  });

  it('到期后这一回合又失败，只计算一次重排', async () => {
    await receive(await arrived(E));
    await entry.delivered(E);
    clock += TIMEOUT;
    await entry.sweep();
    expect(await endTurn(1, [E], '本轮未完成：模型执行失败', true)).toEqual({ [E]: null });
    expect(submitted).toEqual([E, E]);
    expect((await repos.inbox.get(E)).status).toBe('admitted');
  });

  it('连续到期两次后，第三次到期记 unavailable 并把原因告诉主人；之后不再交给 Lead', async () => {
    await receive(await arrived(E));
    for (const expiry of [1, 2]) {
      await entry.delivered(E);
      clock += TIMEOUT;
      await entry.sweep();
      await endTurn(expiry + 1, [E], '（本轮没有产生回复）');
      expect(submitted, `重排 ${expiry}`).toHaveLength(expiry + 1);
    }
    await entry.delivered(E);
    clock += TIMEOUT;
    await entry.sweep();
    expect(await rows('select status, reason from pa24.routing_eval order by seq')).toEqual([
      { status: 'closed', reason: 'expired' }, { status: 'closed', reason: 'expired' }, { status: 'closed', reason: 'evaluations_expired' },
    ]);
    expect(await rows("select kind, reason_code from pa24.routing_decision where kind = 'unavailable'")).toEqual([{ kind: 'unavailable', reason_code: 'evaluations_expired' }]);
    expect(notices).toHaveLength(1);
    expect(notices[0].key).toBe(`routing-unavailable:feishu:${LEDGER.workspaceId}:cli_sample_app:tenant_sample:${E}`);
    expect(notices[0].text).toMatch(/待你处理/);
    expect(notices[0].text).toContain(TEXT);

    await endTurn(3, [E], '（本轮没有产生回复）');
    expect(submitted).toHaveLength(3);
    expect(await router.due(`feishu:${LEDGER.workspaceId}:cli_sample_app/tenant_sample/ou_sample_owner`)).toEqual([]);
  });

  it('到期的评估后面还排着另一条消息：重排的事件按到达先后排在前面', async () => {
    await receive(await arrived(E));
    await receive(await arrived(F, '把本周周报发给团队'));
    await entry.delivered(E);
    clock += TIMEOUT;
    await entry.sweep();
    await endTurn(1, [E], '（本轮没有产生回复）');
    expect(submitted).toEqual([E, E]);
    await endTurn(2, [E], '（本轮没有产生回复）');
    expect(submitted).toEqual([E, E, F]);
  });
});

describe('入口：重启之后', () => {
  it('隔离入口停用：活动中的评估记为中断结束，入口不再被它占着', async () => {
    await receive(await arrived(E));
    await RoutingEntry.recover(repos);
    expect(await evaluations()).toEqual([{ seq: 1, status: 'closed', reason: 'interrupted' }]);
    expect(await receive(await arrived(F, '把本周周报发给团队'))).toMatchObject({ waiting: false });
    expect(submitted).toEqual([E, F]);
  });
});

it.each(['before', 'after'])('执行者交回原消息后，迟到的接纳或消费回执不能覆盖入口重评的请求号（%s）', async timing => {
  const inbox = new InboxLifecycle({ repo: () => repos.inbox, available: () => true });
  await arrived('move', '改到后天下午四点');
  const handback = () => inbox.admit(LEAD, 'move', 'feishu:move', async () => {});
  await inbox.admit('worker', 'move', 'followup:move', async () => {
    if (timing === 'before') await handback();
    return 'native-worker-input';
  });
  if (timing === 'after') await handback();
  const current = () => repos.inbox.leadInput('feishu:move', LEAD);
  expect(await current()).toMatchObject({ status: 'admitted' });
  await inbox.complete('worker', new Set(['native-worker-input']), async () => { throw new Error('旧请求不能再生成回执'); });
  expect(await current()).toMatchObject({ status: 'admitted' });
  const replies = [];
  await inbox.complete(LEAD, new Set(['feishu:move']), async id => { replies.push(id); });
  expect(replies).toEqual(['move']);
  expect(await current()).toMatchObject({ status: 'delivered' });
  await inbox.assertIdle();
});

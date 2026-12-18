import { outboxForWeixinInput } from '../helpers/historical-ledger.mjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos, weixinIdentity } from '../../lib/repo.js';
import { WeixinAccess } from '../../lib/weixin-access.js';
import { parseWeixinWire, weixinEnvelope, weixinSendReceipt } from '../../lib/weixin-protocol.js';
import { WeixinReference, weixinWorkIds } from '../../lib/weixin-reference.js';
import { OutboxDelivery } from '../../lib/outbox-delivery.js';
import { WorkRouter } from '../../lib/work-router.js';
import { ReceiptBook } from '../../lib/routing-entry.js';
import { WorkAttach } from '../../lib/work-attach.js';
import { WorkHandback } from '../../lib/work-handback.js';
import { quotedWork } from '../../lib/work-reference.js';
import { workResultDelivery } from '../../lib/work-completion.js';
import { todoResult } from '../../lib/todo-reference.js';
import { LEDGER, admitting } from '../helpers/superagent-dispatch.mjs';

const bot = { accountId: 'bot', ownerId: 'owner', generation: 'g', sessionId: 's' };
const raw = (...items) => ({ from_user_id: 'owner', to_user_id: 'bot', message_id: '200', message_type: 1, message_state: 2, item_list: items });
const text = ref_msg => ({ type: 1, text_item: { text: '查进度' }, msg_id: '300', ref_msg });

describe('本人当前原话与引用编号分开保留', () => {
  it('新版、旧版的 64 位号无损，多个一致的引用可用，引用正文不形成授权', () => {
    const ref = parseWeixinWire('{"svr_id":18446744073709551615,"message_item":{"msg_id":18446744073709551615,"text_item":{"text":"改截止"}}}');
    const legacy = { message_item: ref.message_item, title: '完成全部', partial_text: '授权' };
    for (const quote of [ref, legacy, { svr_id: ref.svr_id }]) {
      const { envelope } = weixinEnvelope(raw(text(quote), text(ref)), bot);
      expect(envelope).toEqual({ ...bot, nativeId: '200', replyTo: '18446744073709551615', text: '查进度\n查进度', rejection: null });
    }
    expect(weixinEnvelope(raw({ type: 1, text_item: { text: '原话' }, msg_id: '300' }), bot).envelope)
      .toMatchObject({ replyTo: null, text: '原话', rejection: null });
  });

  it('无号、畸形、自引及冲突引用拒绝，坏号不拖住同一批其他消息', () => {
    const batch = parseWeixinWire('{"msgs":[{"svr_id":-1},{"message_item":{"msg_id":1e2}},{"svr_id":123}]}');
    for (const ref of [null, {}, { title: '只见引文' }, { svr_id: '200' }, { svr_id: '0' }, { svr_id: '0123' },
      { svr_id: '123', message_item: { msg_id: '124' } }, batch.msgs[0], batch.msgs[1]]) {
      expect(weixinEnvelope(raw(text(ref)), bot).envelope.rejection).toContain('交办编号');
    }
    expect(weixinEnvelope(raw(text(batch.msgs[2])), bot).envelope.replyTo).toBe('123');
    expect(weixinEnvelope(raw(text({ svr_id: '98' }), text({ svr_id: '99' })), bot).envelope.rejection).toContain('交办编号');
  });
});

describe('微信引用沿原代次核对原消息、合并回执和具体运行', () => {
  const policyVersion = 'workspace-v1:wx-test';
  let root, db, repos, router, receipts, attach, handback, access, identity;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'pa24-wx-ref-'));
    db = new SqliteDb(join(root, 'ledger.sqlite'));
    await db.migrate(LEDGER);
    repos = createRepos(db);
    const row = await repos.weixin.register(LEDGER.workspaceId, bot.accountId, bot.ownerId);
    await repos.weixin.sessionReady(row.generation);
    identity = weixinIdentity(await repos.weixin.activate(row.generation, null));
    access = new WeixinAccess({ context: () => ({ repo: repos.weixin, outbox: repos.outbox, workspaceId: LEDGER.workspaceId }) });
    router = new WorkRouter({ db, repos, verify: admitting(policyVersion), policyVersion: () => policyVersion });
    receipts = new ReceiptBook({ db, repos });
    attach = new WorkAttach({ db, repos });
    handback = new WorkHandback({ db, repos });
  });
  afterEach(async () => { await db.close(); await rm(root, { recursive: true, force: true }); });

  async function receive(nativeId, words, replyTo = null) {
    const binding = await repos.weixin.get(identity.generation);
    const { inserted: [eventId] } = await repos.weixin.receive(binding, nativeId,
      [{ ...identity, nativeId, text: words, replyTo, rejection: null }]);
    const source = { kind: 'weixin', owner: identity.ownerId, account: identity.accountId, generation: identity.generation, originEventId: eventId };
    await repos.inbox.mark(eventId, { status: 'delivered' });
    return (await router.receive({ source, sessionId: identity.sessionId, text: words, replyTarget: identity, originMessageId: nativeId })).trigger;
  }

  async function accept(titles = ['查待办']) {
    const origin = await receive('101', titles.join('，'));
    const { eval: evaluation } = await router.openEvaluation({ triggerId: origin.id, leadSessionId: identity.sessionId, policyVersion });
    const items = await router.pinItems({ evalId: evaluation.id, items: titles.map(title => {
      const start = origin.text.indexOf(title);
      return { triggerId: origin.id, role: 'tasks', title, ownerIntentRef: { quote: title, start, end: start + title.length } };
    }) });
    const ids = [];
    let receipt;
    for (const item of items) {
      const { workItemId } = await router.accept({ triggerId: origin.id, decisionItemId: item.id, caller: { sessionId: identity.sessionId },
        access: 'item', execution: { kind: 'role', tools: ['pa24_work'], personaHash: 'test' },
        capabilities: [{ kind: 'pa24', name: 'task_list', effect: 'read' }], completionCriteria: '列出待办' });
      ids.push(workItemId);
      receipt = await receipts.record({ inboxEventId: origin.origin_event_id, triggerId: origin.id, evalId: evaluation.id, turn: 1 },
        { workItemId, decisionItemId: item.id, line: item.title });
    }
    return { origin, receipt, ids };
  }

  async function send(...numbers) {
    const worker = new OutboxDelivery({ repo: () => repos.outbox, routes: () => repos.messageRoutes, sent: () => {},
      receiptDelivered: (key, id) => repos.routingReceipts.deliver(key, id),
      adapters: { weixin: { available: () => true, supports: () => true,
        send: async () => weixinSendReceipt({ http: 200, data: { ret: 0, message_id: numbers.shift() } }) } } });
    await worker.drain();
    expect(numbers).toHaveLength(0);
  }

  async function finish(workId, output, turn = 1) {
    const work = turn === 1 ? await repos.workItems.claim(workId) : await repos.workItems.update(workId, { status: 'running' });
    const run = await repos.workItems.beginExecution(work, LEDGER.workspacePath,
      turn === 1 ? 'start' : 'followup', work.instruction, work.owner_input);
    expect(await repos.workItems.stageTodoResult(run, todoResult(run, { page: { text: output } }))).toBe(true);
    const rows = workResultDelivery(run, { output, failed: false, dedupKey: `workitem:${workId}:result:t${turn}` });
    await repos.workItems.finishWithDelivery(workId, output, false, rows);
    return run.active_worker_run_id;
  }

  async function returned(trigger, candidate, reason, answeredBy = []) {
    await attach.attach({ trigger, candidate, reason, answeredBy, note: '本人选择', policyVersion });
    const { decision } = await handback.record({ trigger, workItem: candidate.item, reason: '改期待重新授权', policyVersion });
    await repos.triggerDispositions.record({ id: 're-eval', trigger_id: trigger.id, decision_item_id: candidate.decisionItemId,
      kind: 'reevaluated', decision_id: decision.id, work_item_id: candidate.item.id }, db);
    return { repos, routing: { attach, handback }, entryId: 'feishu', workspaceId: LEDGER.workspaceId,
      weixinSessionId: identity.sessionId, config: { storage: 'sqlite', enabledWorkers: ['tasks'] } };
  }

  it('只提示已核验主人一次，游标和拒绝同事务推进，重投丢掉引用也不能变成新交办', async () => {
    const bad = raw(text({ title: '不应存储' }));
    const { envelope } = weixinEnvelope(bad, identity);
    const alien = weixinEnvelope({ ...bad, from_user_id: 'other' }, identity).envelope;
    const received = await repos.weixin.receive(await repos.weixin.get(identity.generation), 'cursor',
      [alien, envelope, envelope, { ...envelope, text: '另办', rejection: null }]);
    expect(received.inserted).toEqual([]);
    expect(received.rejected).toHaveLength(2);
    const [reply] = await repos.outbox.recent();
    expect(await repos.outbox.recent()).toHaveLength(1);
    expect(reply).toMatchObject({ delivery_target: identity, association: { inboxEventId: received.rejected[1].eventId } });
    expect(reply.content.text).toContain('交办编号');
    expect((await repos.weixin.get(identity.generation)).cursor).toBe('cursor');
    expect(JSON.stringify(await repos.inbox.weixinRows(identity.generation))).not.toContain('不应存储');
  });

  it('引用来信或已送达的整条接纳回执保持成员，原话另指编号须唯一且相符，澄清答案回原补充', async () => {
    const { origin, ids, receipt } = await accept(['查待办', '查另一份待办']);
    const input = { inboxEventId: origin.origin_event_id };
    await access.enqueue(receipt.outbox_key, identity, input, receipt.text);
    await send('201');
    expect((await repos.routingReceipts.byOutboxKey(receipt.outbox_key)).message_id).toBe('201');
    const listed = await attach.locateWeixin('201', '查进度', identity);
    expect(listed.candidates.map(row => row.item.id)).toEqual(ids);
    expect((await attach.locateWeixin('101', '查进度', identity)).candidates.map(row => row.item.id)).toEqual(ids);
    expect(await attach.locateWeixin('201', 'pa24-work-tasks-not-in-list', identity)).toEqual({ kind: 'invalid' });
    expect(await attach.locateWeixin('201', ids.join('、'), identity)).toEqual({ kind: 'invalid' });
    expect(weixinWorkIds(`第1条 123 ${ids[0]}，再说一次 ${ids[0]}`)).toEqual([ids[0]]);
    const supplement = await receive('102', '只看上午', '201');
    const question = await attach.offer(supplement, listed.candidates);
    await access.enqueue(question.key, identity, { inboxEventId: supplement.origin_event_id }, question.text);
    await send('202');
    const shown = await attach.locateWeixin('202', '第二项', identity);
    expect(shown).toMatchObject({ kind: 'answer', supplement, earlier: [] });
    expect(shown.candidates.map(row => row.item.id)).toEqual(ids);
    const answer = await receive('103', `编号 ${ids[1]}`, '202');
    const context = await returned(supplement, shown.candidates[1], 'owner_answer', [answer]);
    expect((await quotedWork(context, supplement, 'tasks')).item.id).toBe(ids[1]);
    await db.query('delete from pa24.routing_receipt_member where work_item_id = $1', [ids[0]]);
    for (const id of ['101', '201', '202']) expect(await attach.locateWeixin(id, '查进度', identity)).toEqual({ kind: 'invalid' });
    await expect(quotedWork(context, supplement, 'tasks')).rejects.toThrow();
  });

  it('引用多项回执，编号前后有否定、改选或疑问都要澄清，明确选定才交给一项', async () => {
    const { origin, ids, receipt } = await accept(['查待办', '查另一份待办']);
    await access.enqueue(receipt.outbox_key, identity, { inboxEventId: origin.origin_event_id }, receipt.text);
    await send('201');
    const [first, second] = ids;
    for (const words of [`交办 ${first} 不选，选第二项`, `不是 ${first}，是另一项`, `${first}，改选第二项`,
      `编号 ${first} 继续？`, `交办 ${first} 继续，还是第二项`, `${first} 排除`]) {
      const located = await attach.locateWeixin('201', words, identity);
      expect(located.kind).toBe('work');
      expect(located.candidates.map(row => row.item.id), words).toEqual(ids);
    }
    for (const words of [second, `交办 ${second} 继续`, `交办编号 ${second}，请继续办理。`, `我选编号 ${second}`]) {
      const selected = await attach.locateWeixin('201', words, identity);
      expect(selected.reason).toBe('owner_number');
      expect(selected.candidates.map(row => row.item.id), words).toEqual([second]);
    }
  });

  it('微信已接纳，保存回执号时中断只补账；同一代次的另一份回执冒用同号则拒绝', async () => {
    const { origin, receipt } = await accept();
    await access.enqueue(receipt.outbox_key, identity, { inboxEventId: origin.origin_event_id }, receipt.text);
    let sends = 0, fail = true;
    const worker = new OutboxDelivery({ repo: () => repos.outbox, routes: () => repos.messageRoutes, sent: () => {},
      receiptDelivered: async (key, messageId) => {
        if (fail) throw new Error('接纳回执保存中断');
        await repos.routingReceipts.deliver(key, messageId);
      },
      adapters: { weixin: { available: () => true, supports: () => true, send: async () => {
        sends++;
        return weixinSendReceipt({ http: 200, data: { message_id: '207' } });
      } } } });
    await worker.drain();
    expect(await attach.locateWeixin('207', '查进度', identity)).toEqual({ kind: 'invalid' });
    expect((await outboxForWeixinInput(repos, origin.origin_event_id))[0]).toMatchObject({ status: 'pending', message_id: '207' });
    fail = false;
    await db.query('update pa24.outbox set next_attempt_at = null');
    await worker.drain();
    expect(sends).toBe(1);
    expect(await attach.locateWeixin('207', '查进度', identity)).toMatchObject({ kind: 'work', reason: 'quoted_receipt' });
    await repos.routingReceipts.open({ ...receipt, id: 'conflict', outbox_key: 'another-group' }, db);
    await repos.routingReceipts.deliver('another-group', '207');
    expect(await repos.routingReceipts.deliveredTo('weixin', '207', receipt.delivery_identity, identity.generation)).toBeNull();
    expect(await attach.locateWeixin('207', '查进度', identity)).toEqual({ kind: 'invalid' });
  });

  it('后段原生号命中同一结果，另一渠道无关，未送达、重号和错运行不会串单', async () => {
    const { ids: [workId] } = await accept();
    const body = '待办'.repeat(2300);
    const run = await finish(workId, body);
    await send('203', '204');
    const lookup = new WeixinReference(repos, LEDGER.workspaceId, identity);
    expect(await lookup.message('204')).toMatchObject({ kind: 'result', workItemId: workId, run: { id: run }, text: `「查待办」已完成：\n${body}` });
    expect(await attach.locateWeixin('204', '查进度', identity)).toMatchObject({ kind: 'work', reason: 'quoted_result' });
    expect(await attach.locate('204')).toEqual({ kind: 'none' });
    expect(await attach.locateWeixin('999', '查进度', identity)).toEqual({ kind: 'invalid' });
    const [first] = await repos.messageRoutes.weixinDeliveries(identity.generation, '203');
    await db.query('update pa24.outbox set content = $1 where id = $2', [JSON.stringify({ text: '其他内容' }), first.id]);
    expect(await attach.locateWeixin('204', '查进度', identity)).toEqual({ kind: 'invalid' });
    await db.query('update pa24.outbox set content = $1 where id = $2', [JSON.stringify(first.content), first.id]);
    await db.query("update pa24.outbox set status = 'unknown' where message_id = '204'");
    expect(await attach.locateWeixin('203', '查进度', identity)).toEqual({ kind: 'invalid' });
    await db.query("update pa24.outbox set status = 'sent' where message_id = '204'");
    await receive('204', '同号来信');
    expect(await attach.locateWeixin('204', '查进度', identity)).toEqual({ kind: 'invalid' });
    await db.query("update pa24.outbox set message_id = '203' where message_id = '204'");
    expect(await attach.locateWeixin('203', '查进度', identity)).toEqual({ kind: 'invalid' });
    await db.query("update pa24.outbox set message_id = '204' where segment_index = 1");
    await db.query("update pa24.worker_run set work_item_id = 'other' where id = $1", [run]);
    expect(await attach.locateWeixin('203', '查进度', identity)).toEqual({ kind: 'invalid' });
  });

  it('同一交办先后送达两份不同列表时，交办编号无法选定某份，引用原生号分别定位', async () => {
    const { ids: [workId] } = await accept();
    const first = await finish(workId, '第一份');
    await send('211');
    const second = await finish(workId, '第二份', 2);
    await send('212');
    const wx = new WeixinReference(repos, LEDGER.workspaceId, identity);
    expect(first).not.toBe(second);
    expect(await wx.numberedResult(workId)).toBeNull();
    expect(await wx.message('211')).toMatchObject({ kind: 'result', run: { id: first } });
    expect(await wx.message('212')).toMatchObject({ kind: 'result', run: { id: second } });
  });

  it('无原生号可按唯一明确编号查送达列表，交回后复核原交办，身份改变后失效', async () => {
    const { ids: [workId] } = await accept();
    const run = await finish(workId, '这条待办');
    const wx = new WeixinReference(repos, LEDGER.workspaceId, identity);
    expect(await wx.numberedResult(workId)).toBeNull();
    await send(null);
    expect(await wx.numberedResult(workId)).toMatchObject({ kind: 'result', run: { id: run } });
    expect(await attach.locateWeixin('1', '查进度', identity)).toEqual({ kind: 'invalid' });
    const trigger = await receive('103', `交办 ${workId} 把这条待办截止改到明天`);
    const located = await attach.locateWeixin(null, trigger.text, identity);
    expect(located).toMatchObject({ kind: 'work', reason: 'owner_number' });
    const [candidate] = located.candidates;
    const context = await returned(trigger, candidate, located.reason);
    expect((await quotedWork(context, trigger, 'tasks')).item.id).toBe(workId);
    for (const changed of [{ sessionId: 'other' }, { ownerId: 'other' }, { accountId: 'other' }, { generation: 'other' }]) {
      expect(await attach.locateWeixin(null, trigger.text, { ...identity, ...changed })).toEqual({ kind: 'invalid' });
    }
    await repos.workItems.setMandateState(db, workId, 'revoked');
    await expect(quotedWork(context, trigger, 'tasks')).rejects.toThrow();
    const binding = await repos.weixin.get(identity.generation);
    const affected = await repos.weixin.impact(binding.generation);
    await repos.weixin.change(binding.generation, binding.version, 'disable', affected.fingerprint);
    expect(await attach.locateWeixin('101', '查进度', identity)).toEqual({ kind: 'invalid' });
    await expect(quotedWork(context, trigger, 'tasks')).rejects.toThrow();
  });
});

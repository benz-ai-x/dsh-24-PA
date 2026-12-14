import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { ExternalOperations } from '../../lib/external-operations.js';
import { isUnsettled } from '../../lib/operation-receipts.js';
import { WorkRouter } from '../../lib/work-router.js';
import { MIGRATIONS } from '../../lib/db.js';
import { loadLegacyWorkItems, loadSuperagentSamples, readLegacyWorkItems } from '../helpers/superagent-samples.mjs';
import { LEDGER, admitting, dispatched, evaluation, managedSkill, messageE, roleAcceptance, skillAcceptance } from '../helpers/superagent-dispatch.mjs';

let root, file, db, router, verify;
const build = hook => { verify = hook; router = new WorkRouter({ db, repos: createRepos(db), verify }); return router; };
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-superagent-router-')); file = join(root, 'pa24.db');
  db = await open(); build(admitting());
});
afterEach(async () => { await db?.close(); await rm(root, { recursive: true, force: true }); });
async function open() { const db = new SqliteDb(file); await db.migrate(LEDGER); return db; }
const reopen = async () => { await db.close(); db = await open(); build(verify); };
const rows = (sql, values = []) => db.query(sql, values).then(result => result.rows);
const byKey = (list, key) => Object.fromEntries(list.map(row => [row[key], row]));

// Acceptance 1 of #348: one source event is registered once, whatever arrives twice.
describe('登记触发事件', () => {
  it('同一来源事件并发登记、重开库再登记，仍只有一个事件，三次都回到样本里固定的那个事件 ID', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const event = messageE(ownerMessage);
    const [first, second] = await Promise.all([router.receive(event), router.receive(event)]);
    expect([first.repeated, second.repeated].sort()).toEqual([false, true]);
    expect([first.trigger.id, second.trigger.id]).toEqual([ownerMessage.trigger.id, ownerMessage.trigger.id]);

    await reopen();
    const again = await router.receive(event);
    expect(again).toMatchObject({ repeated: true, trigger: { id: ownerMessage.trigger.id } });
    expect(await rows('select id, source_identity, binding_generation from pa24.trigger_event order by id')).toEqual([
      { id: ownerMessage.trigger.id, source_identity: ownerMessage.entry.identityKey, binding_generation: null },
    ]);
  });

  it('登记的事件带着账本登记的工作区、来源身份、发起入口会话与主人原话全文', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const { trigger, repeated } = await router.receive(messageE(ownerMessage));
    expect(repeated).toBe(false);
    expect(trigger).toMatchObject({
      id: ownerMessage.trigger.id, kind: 'message.received', source: 'feishu', workspace_id: LEDGER.workspaceId,
      source_identity: 'cli_sample_app/tenant_sample/ou_sample_owner', origin_event_id: 'om_sample_event_e', binding_generation: null,
      session_id: 'sample-access-session', text: '查一下明天下午的日程，再列出我今天到期的待办',
    });
    expect([trigger.occurred_at, trigger.received_at].filter(value => value instanceof Date)).toHaveLength(2);
  });

  it('同一事件换了来源身份再登记时拒绝，读不到别人的事件', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const event = messageE(ownerMessage);
    await router.receive(event);
    const other = { ...event, source: { ...event.source, owner: 'ou_sample_someone_else' } };
    await expect(router.receive(other)).rejects.toThrow(/其他来源身份或绑定代次/);
    expect(await rows('select source_identity from pa24.trigger_event')).toEqual([{ source_identity: ownerMessage.entry.identityKey }]);
  });

  it('微信事件以绑定代次为身份：换绑后同一平台消息是另一事件，同代次换主人则拒绝', async () => {
    const native = { kind: 'weixin', account: 'wx_sample_bot', owner: 'wx_sample_owner', generation: 'g1', originEventId: 'native-message-1' };
    const input = { source: native, sessionId: 'sample-weixin-session', text: '整理本周合作进展备忘' };
    const first = await router.receive(input);
    const rebound = await router.receive({ ...input, source: { ...native, generation: 'g2' } });
    expect(first.repeated).toBe(false);
    expect(rebound).toMatchObject({ repeated: false, trigger: { id: `weixin:${LEDGER.workspaceId}:g2:native-message-1`, binding_generation: 'g2' } });
    expect(first.trigger.id).toBe(`weixin:${LEDGER.workspaceId}:g1:native-message-1`);
    await expect(router.receive({ ...input, source: { ...native, owner: 'wx_sample_someone_else' } })).rejects.toThrow(/其他来源身份或绑定代次/);
    expect(await rows('select id from pa24.trigger_event order by id')).toEqual([{ id: first.trigger.id }, { id: rebound.trigger.id }]);
  });

  it('账本没有登记工作区时不能登记事件', async () => {
    const blank = new SqliteDb(join(root, 'blank.db'));
    try {
      await blank.migrate();
      const unbound = new WorkRouter({ db: blank, repos: createRepos(blank) });
      await expect(unbound.receive({ source: { kind: 'feishu', app: 'cli_sample_app', tenant: 'tenant_sample', owner: 'ou_sample_owner', originEventId: 'om_sample_event_e' }, sessionId: 's' }))
        .rejects.toThrow(/尚未登记工作区/);
      expect((await blank.query('select id from pa24.trigger_event')).rows).toEqual([]);
    } finally { await blank.close(); }
  });
});

// Acceptance 1 of #348: each item has a stable identity of its own, fixed by the trigger and the owner's words.
/** Message E registered and its evaluation opened; the Lead's items for it, as first read. */
async function openedEval(ownerMessage, policyVersion = 'policy-sample-1') {
  await router.receive(messageE(ownerMessage));
  const { eval: opened } = await router.openEvaluation({ triggerId: ownerMessage.trigger.id, leadSessionId: ownerMessage.entry.accessSessionId, policyVersion });
  return { opened, items: evaluation(ownerMessage).items };
}
const openAgain = (ownerMessage, policyVersion = 'policy-sample-1') =>
  router.openEvaluation({ triggerId: ownerMessage.trigger.id, leadSessionId: ownerMessage.entry.accessSessionId, policyVersion });
const pinnedRows = () => rows('select decision_item_id, seq, role, title, owner_intent_ref, eval_id from pa24.routing_item order by seq');

describe('首次评估与分派项', () => {
  it('首次评估钉住分派项清单：A、B 各有由事件和主人原话确定的稳定身份，指向原话的准确片段', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const { opened, items } = await openedEval(ownerMessage);
    const pinned = await router.pinItems({ evalId: opened.id, items });
    const [saved] = await rows('select * from pa24.routing_eval');
    expect(opened).toMatchObject({ trigger_id: ownerMessage.trigger.id, seq: 1, status: 'active', lead_session_id: 'sample-access-session', policy_version: 'policy-sample-1' });
    expect(saved).toMatchObject({ id: opened.id, trigger_id: ownerMessage.trigger.id, seq: 1, status: 'active', lead_session_id: 'sample-access-session', policy_version: 'policy-sample-1' });
    expect(pinned.map(item => [item.role, item.title, item.ownerIntentRef, ownerMessage.text.slice(item.ownerIntentRef.start, item.ownerIntentRef.end)])).toEqual([
      ['calendar', '日程查询', { quote: '查一下明天下午的日程', start: 0, end: 10 }, '查一下明天下午的日程'],
      ['tasks', '待办清单', { quote: '列出我今天到期的待办', start: 12, end: 22 }, '列出我今天到期的待办'],
    ]);
    expect(pinned.map(item => typeof item.id)).toEqual(['string', 'string']);
    expect(new Set(pinned.map(item => item.id)).size).toBe(2);
    expect(await pinnedRows()).toEqual(pinned.map((item, seq) => ({ decision_item_id: item.id, seq, role: item.role, title: item.title, owner_intent_ref: item.ownerIntentRef, eval_id: opened.id })));
  });

  it('重评时重排、改标题或重开库，都沿用首次评估的清单和分派项身份', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const { opened, items } = await openedEval(ownerMessage);
    const first = await router.pinItems({ evalId: opened.id, items });
    await router.closeEvaluation(opened.id, 'expired');
    const { eval: second } = await openAgain(ownerMessage);

    const reordered = evaluation(ownerMessage, [ownerMessage.intents[1], ownerMessage.intents[0]]).items;
    reordered[1].title = '重评时改过的标题';
    expect(await router.pinItems({ evalId: second.id, items: reordered })).toEqual(first);

    await reopen();
    expect(await router.pinItems({ evalId: second.id, items: evaluation(ownerMessage).items })).toEqual(first);
    expect(await pinnedRows()).toEqual(first.map((item, seq) => ({ decision_item_id: item.id, seq, role: item.role, title: item.title, owner_intent_ref: item.ownerIntentRef, eval_id: opened.id })));
    expect(await rows('select id, seq, status from pa24.routing_eval order by seq')).toEqual([
      { id: opened.id, seq: 1, status: 'closed' }, { id: second.id, seq: 2, status: 'active' },
    ]);
  });

  it('重评给出的是另一份清单时拒绝，首次评估的清单不被改写', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const { opened, items } = await openedEval(ownerMessage);
    await router.pinItems({ evalId: opened.id, items });
    await router.closeEvaluation(opened.id, 'expired');
    const { eval: second } = await openAgain(ownerMessage);
    const before = await pinnedRows();
    const { intents: [a, b] } = ownerMessage;
    const extra = { ...b, ownerIntentRef: { quote: '再列出我今天到期的待办', start: 11, end: 22 } };
    await expect(router.pinItems({ evalId: second.id, items: evaluation(ownerMessage, [a, b, extra]).items })).rejects.toThrow(/重评与首次评估的分派项清单不一致/);
    expect(await pinnedRows()).toEqual(before);
  });

  it('分派项引用的原话与事件原文不符时拒绝钉住清单，账本里没有分派项', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const { opened, items } = await openedEval(ownerMessage);
    items[0].ownerIntentRef = { quote: '查一下明天下午的日程', start: 0, end: 9 };
    await expect(router.pinItems({ evalId: opened.id, items })).rejects.toThrow(/原话/);
    expect(await rows('select decision_item_id from pa24.routing_item')).toEqual([]);
  });

  it('同一事件里两项指向同一段原话时拒绝：一项至多一份稳定身份', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const { opened, items } = await openedEval(ownerMessage);
    const [a, b] = ownerMessage.intents;
    await expect(router.pinItems({ evalId: opened.id, items: evaluation(ownerMessage, [a, { ...b, ownerIntentRef: a.ownerIntentRef }]).items })).rejects.toThrow(/同一段原话/);
    expect(await rows('select decision_item_id from pa24.routing_item')).toEqual([]);
  });

  it('评估已经结束：不能再往它提交分派项', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const { opened, items } = await openedEval(ownerMessage);
    await router.closeEvaluation(opened.id, 'answered');
    await expect(router.pinItems({ evalId: opened.id, items })).rejects.toThrow(/已经结束/);
    expect(await rows('select decision_item_id from pa24.routing_item')).toEqual([]);
  });

  it('事件尚未登记时不能评估', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    await expect(openAgain(ownerMessage)).rejects.toThrow(/尚未登记/);
  });

  it('评估已结束：还没接纳的项不能再接纳，账本里没有记录', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const { opened, items } = await openedEval(ownerMessage);
    const pinned = await router.pinItems({ evalId: opened.id, items });
    await router.closeEvaluation(opened.id, 'answered');
    await expect(router.accept(roleAcceptance(ownerMessage, { A: pinned[0].id }, 'A'))).rejects.toThrow(/没有进行中的评估/);
    expect(await rows('select id from pa24.routing_decision')).toEqual([]);
    expect(await rows('select id from pa24.work_item')).toEqual([]);
  });
});

// Acceptance 1 of #348: items of one message are accepted one by one, each with records of its own.
describe('逐项接纳：专业 Worker', () => {
  it('A、B 各在自己的事务里写下一份接纳决定、一份交办授权、一项交办、一条去向和一条待投首条输入，互不混用', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const ids = await dispatched(router, ownerMessage);
    const a = await router.accept(roleAcceptance(ownerMessage, ids, 'A'));
    const b = await router.accept(roleAcceptance(ownerMessage, ids, 'B'));
    const accepted = { A: a, B: b };
    expect([a.repeated, b.repeated]).toEqual([false, false]);
    expect(new Set([a.decision.id, a.workItemId, a.mandateId, a.run.inputId, b.decision.id, b.workItemId, b.mandateId, b.run.inputId]).size).toBe(8);
    expect([a.run.kind, b.run.kind]).toEqual(['worker', 'worker']);

    const decisions = byKey(await rows('select * from pa24.routing_decision'), 'decision_item_id');
    const items = byKey(await rows('select * from pa24.work_item'), 'id');
    const inputs = byKey(await rows('select * from pa24.work_input'), 'work_item_id');
    const dispositions = byKey(await rows('select * from pa24.trigger_disposition'), 'work_item_id');
    const expectItem = (letter, role, title, words) => {
      const result = accepted[letter];
      expect(decisions[ids[letter]], `决定 ${letter}`).toEqual({ id: result.decision.id, trigger_id: ownerMessage.trigger.id, decision_item_id: ids[letter], eval_id: expect.any(String),
        policy_version: 'policy-sample-1', kind: 'accept', reason_code: 'accepted', work_item_id: result.workItemId, mandate_id: result.mandateId, route_note: expect.any(String), created_at: expect.any(Date) });
      expect(items[result.workItemId], `交办 ${letter}`).toMatchObject({ id: result.workItemId, role, title, instruction: words, execution_mode: 'worker', status: 'queued', origin: 'feishu',
        parent_session_id: 'sample-access-session', child_session_id: result.workItemId, delivery: 'feishu:ou_sample_owner', decision_id: result.decision.id, mandate_id: result.mandateId,
        mandate_state: 'active', owner_input: { kind: 'feishu', sourceId: 'om_sample_event_e', messages: [{ id: 'om_sample_event_e', text: ownerMessage.text }] } });
      expect(inputs[result.workItemId], `待投输入 ${letter}`).toMatchObject({ id: result.run.inputId, work_item_id: result.workItemId, kind: 'start',
        decision_id: result.decision.id, mandate_id: result.mandateId, run_id: null });
      expect(dispositions[result.workItemId], `去向 ${letter}`).toMatchObject({ trigger_id: ownerMessage.trigger.id, decision_item_id: ids[letter], kind: 'decision',
        decision_id: result.decision.id, work_item_id: result.workItemId });
    };
    expectItem('A', 'calendar', '日程查询', '查一下明天下午的日程');
    expectItem('B', 'tasks', '待办清单', '列出我今天到期的待办');
  });

  it('同一 (triggerId, decisionItemId) 并发重投、重开库再接纳，都回到同一决定与交办 ID，账本不多出记录', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const ids = await dispatched(router, ownerMessage);
    const [first, second] = await Promise.all([router.accept(roleAcceptance(ownerMessage, ids, 'A')), router.accept(roleAcceptance(ownerMessage, ids, 'A'))]);
    expect([first.repeated, second.repeated].sort()).toEqual([false, true]);
    expect(second).toMatchObject({ decision: { id: first.decision.id, work_item_id: first.workItemId }, workItemId: first.workItemId, mandateId: first.mandateId, run: first.run });

    await reopen();
    const again = await router.accept(roleAcceptance(ownerMessage, ids, 'A', { routeNote: '重投时换了一条注记', caller: { sessionId: 'sample-access-session' } }));
    expect(again).toMatchObject({ repeated: true, decision: { id: first.decision.id, route_note: first.decision.route_note }, workItemId: first.workItemId, mandateId: first.mandateId, run: first.run });
    // One record of each kind, and each names the same original work item.
    for (const table of ['routing_decision', 'work_mandate', 'work_input', 'trigger_disposition']) {
      expect((await rows(`select work_item_id from pa24.${table}`)).map(row => row.work_item_id), table).toEqual([first.workItemId]);
    }
    expect((await rows('select id from pa24.work_item')).map(row => row.id), 'work_item').toEqual([first.workItemId]);
  });

  it('换一个入口会话拿同一事件和分派项来接纳：被拒绝，读不到别人的决定和交办', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const ids = await dispatched(router, ownerMessage);
    const other = roleAcceptance(ownerMessage, ids, 'A', { caller: { sessionId: 'another-entry-session' } });
    await expect(router.accept(other)).rejects.toThrow(/不属于该事件的发起入口/);
    expect(await rows('select id from pa24.routing_decision')).toEqual([]);
    expect(await rows('select id from pa24.work_item')).toEqual([]);
  });

  it('接纳时重验当前准入：发起入口已不再准入则拒绝，不留半份记录', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const ids = await dispatched(router, ownerMessage);
    const verify = vi.fn(async () => ({ admitted: false, reason: '入口已停用', policyVersion: 'policy-sample-1' }));
    const closed = build(verify);
    await expect(closed.accept(roleAcceptance(ownerMessage, ids, 'A'))).rejects.toThrow(/当前不接纳.*入口已停用/);
    expect(verify).toHaveBeenCalledTimes(1);
    expect((await verify.mock.calls[0][0]).id).toBe(ownerMessage.trigger.id);
    for (const table of ['routing_decision', 'work_mandate', 'work_item', 'work_input', 'trigger_disposition']) {
      expect(await rows(`select id from pa24.${table}`), table).toEqual([]);
    }
  });

  it('重投已接纳的项不再重验准入，直接回到原决定', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const ids = await dispatched(router, ownerMessage);
    const first = await router.accept(roleAcceptance(ownerMessage, ids, 'B'));
    const verify = vi.fn(async () => ({ admitted: false, reason: '入口已停用', policyVersion: 'policy-sample-2' }));
    expect(await build(verify).accept(roleAcceptance(ownerMessage, ids, 'B'))).toMatchObject({ repeated: true, workItemId: first.workItemId });
    expect(verify).not.toHaveBeenCalled();
  });

  it('拿不在首次评估清单里的分派项来接纳：拒绝，账本里没有记录', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    await dispatched(router, ownerMessage);
    await expect(router.accept(roleAcceptance(ownerMessage, { A: 'item-not-in-the-list' }, 'A'))).rejects.toThrow(/首次评估清单/);
    expect(await rows('select id from pa24.routing_decision')).toEqual([]);
    expect(await rows('select id from pa24.work_item')).toEqual([]);
  });

  it('经分派接纳的交办不被旧派发循环领走；运行准入的定向领取照常能领到，旧式交办仍由旧循环领', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const ids = await dispatched(router, ownerMessage);
    const a = await router.accept(roleAcceptance(ownerMessage, ids, 'A'));
    const workItems = createRepos(db).workItems;
    expect(await workItems.claimNext()).toBeNull();
    expect((await workItems.get(a.workItemId)).status).toBe('queued');

    await workItems.insert({ id: 'pa24-work-memo-legacy', title: '旧式交办', role: 'memo', instruction: '直接委派', origin: 'local', parent_session_id: 'local-session',
      child_session_id: 'pa24-work-memo-legacy', delivery: 'local:local-session', status: 'queued' });
    expect((await workItems.claimNext())?.id).toBe('pa24-work-memo-legacy');
    expect((await workItems.claim(a.workItemId))?.id).toBe(a.workItemId);
    expect((await workItems.get(a.workItemId)).status).toBe('running');
  });

  it('事件没有固定的结果投递目标时拒绝接纳，不建单', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const event = messageE(ownerMessage);
    await router.receive({ ...event, replyTarget: undefined });
    const { opened, items } = await openedEval(ownerMessage);
    const pinned = await router.pinItems({ evalId: opened.id, items });
    await expect(router.accept(roleAcceptance(ownerMessage, { A: pinned[0].id }, 'A'))).rejects.toThrow(/结果投递目标/);
    expect(await rows('select id from pa24.work_item')).toEqual([]);
    expect(await rows('select id from pa24.routing_decision')).toEqual([]);
  });

  it('策略版本已与首次评估不同：拒绝接纳，旧策略下不建单', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const ids = await dispatched(router, ownerMessage);
    await expect(build(admitting('policy-sample-2')).accept(roleAcceptance(ownerMessage, ids, 'A'))).rejects.toThrow(/策略已变化/);
    expect(await rows('select id from pa24.work_item')).toEqual([]);
  });
});

// Acceptance 4 and 5 of #348 for a role-executed item.
describe('交办授权的回查', () => {
  it('沿交办读回的授权快照：原话依据、策略版本、角色职责版本与工具清单、获准动作与资源、完成标准、投递身份', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const ids = await dispatched(router, ownerMessage);
    const a = await router.accept(roleAcceptance(ownerMessage, ids, 'A'));
    const mandate = await createRepos(db).workMandates.forWork(a.workItemId);
    expect(mandate).toMatchObject({ id: a.mandateId, work_item_id: a.workItemId, decision_id: a.decision.id, policy_version: 'policy-sample-1' });
    expect(mandate.snapshot).toEqual({
      id: a.mandateId, workItemId: a.workItemId, decisionId: a.decision.id, policyVersion: 'policy-sample-1', strength: 'explicit',
      source: { kind: 'feishu', identityKey: 'cli_sample_app/tenant_sample/ou_sample_owner', sessionId: 'sample-access-session' },
      ownerEvidence: { triggerIds: [ownerMessage.trigger.id], ownerIntentRef: ownerMessage.intents[0].ownerIntentRef,
        instructionDigest: expect.stringMatching(/^[0-9a-f]{64}$/), confirmedAt: expect.any(String) },
      execution: { kind: 'role', role: 'calendar', personaHash: 'persona-A-v1', tools: ['calendar_query', 'calendar_create'], skill: null, completionCriteria: '列出明天下午的日程并注明日历' },
      capabilities: [{ kind: 'pa24', name: 'calendar.query', effect: 'read', targets: [{ calendarId: 'cal_sample_personal' }], recovery: 'ledger' }],
      delivery: { target: 'feishu:ou_sample_owner', identityKey: 'cli_sample_app/tenant_sample/ou_sample_owner' },
      createdAt: expect.any(String),
    });
  });

  it('授权的当前状态与不可变快照分开保存：撤回只改交办上的状态，快照逐字不变', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const ids = await dispatched(router, ownerMessage);
    const a = await router.accept(roleAcceptance(ownerMessage, ids, 'A'));
    const before = (await rows('select snapshot from pa24.work_mandate'))[0].snapshot;
    await db.withTransaction(tx => createRepos(db).workItems.setMandateState(tx, a.workItemId, 'revoked'));
    expect((await rows('select mandate_state from pa24.work_item')).map(row => row.mandate_state)).toEqual(['revoked']);
    expect((await rows('select snapshot from pa24.work_mandate'))[0].snapshot).toEqual(before);
  });
});

// Acceptance 5 of #348 for the managed business Skill.
describe('逐项接纳：受管业务 Skill', () => {
  it('只有一项原交办和一条待启动 SkillRun，运行关联到同一交办、决定与授权，Skill 钉住版本、包哈希与参数', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const ids = await dispatched(router, ownerMessage);
    const skill = await managedSkill(db);
    const b = await router.accept(skillAcceptance(ownerMessage, ids, 'B', skill));
    expect(b).toMatchObject({ repeated: false, run: { kind: 'skill', runId: expect.any(String) } });
    expect(await rows('select id, role, title, execution_mode, status, decision_id, mandate_id, mandate_state, active_skill_run_id, child_session_id from pa24.work_item')).toEqual([
      { id: b.workItemId, role: 'skill', title: '待办清单', execution_mode: 'skill', status: 'queued', decision_id: b.decision.id, mandate_id: b.mandateId, mandate_state: 'active',
        active_skill_run_id: b.run.runId, child_session_id: expect.any(String) },
    ]);
    expect(await rows('select id, work_item_id, status, skill_id, version_id, source_session_id, mode, request_id from pa24.skill_run')).toEqual([
      { id: b.run.runId, work_item_id: b.workItemId, status: 'pending', skill_id: skill.entry.id, version_id: skill.version.id, source_session_id: 'sample-access-session', mode: 'business',
        request_id: expect.any(String) },
    ]);
    expect((await createRepos(db).workMandates.forWork(b.workItemId)).snapshot.execution).toEqual({
      kind: 'skill', skill: { id: skill.entry.id, versionId: skill.version.id, packageHash: skill.version.package_data.hash, parameters: {} }, completionCriteria: '列出今天到期的待办并标注清单来源',
    });

    expect(await router.accept(skillAcceptance(ownerMessage, ids, 'B', skill))).toMatchObject({ repeated: true, workItemId: b.workItemId, decision: { id: b.decision.id }, run: b.run });
    expect(await rows('select id from pa24.skill_run')).toEqual([{ id: b.run.runId }]);
    expect(await rows('select id from pa24.work_item')).toEqual([{ id: b.workItemId }]);
  });

  it('在 B 写到一半时注入失败：A 的记录完整，B 的决定、授权、交办和运行意图都是 0；单独重试只补 B', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const ids = await dispatched(router, ownerMessage);
    const skill = await managedSkill(db);
    const a = await router.accept(roleAcceptance(ownerMessage, ids, 'A'));
    // The Skill's state is re-verified inside the transaction, after B's decision and work item were written.
    const stale = { ...skill, entry: { ...skill.entry, revision: skill.entry.revision - 1 } };
    await expect(router.accept(skillAcceptance(ownerMessage, ids, 'B', stale))).rejects.toThrow(/Skill 状态或版本已改变/);

    // Each kind of record, and which work item each row belongs to.
    const names = async () => Object.fromEntries(await Promise.all(['routing_decision', 'work_mandate', 'work_input', 'trigger_disposition', 'skill_run']
      .map(async table => [table, (await rows(`select work_item_id from pa24.${table}`)).map(row => row.work_item_id)])));
    names.workItems = async () => (await rows('select id from pa24.work_item')).map(row => row.id);
    expect({ ...await names(), work_item: await names.workItems() }).toEqual({ routing_decision: [a.workItemId], work_mandate: [a.workItemId], work_item: [a.workItemId],
      work_input: [a.workItemId], trigger_disposition: [a.workItemId], skill_run: [] });

    const b = await router.accept(skillAcceptance(ownerMessage, ids, 'B', skill));
    expect(b.repeated).toBe(false);
    expect({ ...await names(), work_item: await names.workItems() }).toEqual({ routing_decision: expect.arrayContaining([a.workItemId, b.workItemId]),
      work_mandate: expect.arrayContaining([a.workItemId, b.workItemId]), work_item: expect.arrayContaining([a.workItemId, b.workItemId]), work_input: [a.workItemId],
      trigger_disposition: expect.arrayContaining([a.workItemId, b.workItemId]), skill_run: [b.workItemId] });
    expect((await rows('select id from pa24.routing_decision')).length, '只有 A、B 两份决定').toBe(2);
  });
});

// Acceptance 5 of #348, the upgrade half: a ledger written before dispatch decisions existed stays readable.
describe('升级前的 SQLite 副本', () => {
  it('按迁移 37 建副本再升级：两份旧交办的原 ID、原话、投递目标、原生输入与业务回执都读得回，旧写入来源不变，没有补造决定与授权', async () => {
    const { sample, readback: before } = await loadLegacyWorkItems(await loadSuperagentSamples(), { db });
    expect(await db.schemaVersion()).toBe(37);

    await db.migrate(sample.ledger);
    expect(await db.schemaVersion()).toBe(MIGRATIONS.at(-1).version);
    expect(await readLegacyWorkItems(sample, { db })).toEqual(before);
    expect(await rows('select id, origin, delivery, decision_id, mandate_id, mandate_state from pa24.work_item order by id')).toEqual([
      { id: 'pa24-work-calendar-legacy-complete', origin: 'feishu', delivery: 'feishu:ou_sample_owner', decision_id: null, mandate_id: null, mandate_state: null },
      { id: 'pa24-work-memo-legacy-missing', origin: 'weixin', delivery: 'weixin', decision_id: null, mandate_id: null, mandate_state: null },
    ]);
    expect(await rows(`select id, owner_input->>'sourceId' as source_id from pa24.work_item order by id`)).toEqual([
      { id: 'pa24-work-calendar-legacy-complete', source_id: 'sample-access-session' },
      { id: 'pa24-work-memo-legacy-missing', source_id: null },
    ]);
    expect(await rows('select id from pa24.routing_decision')).toEqual([]);
    expect(await rows('select id from pa24.work_mandate')).toEqual([]);
  });

  it('升级后的账本里新旧交办并存：旧交办照旧没有决定与授权，新接的单带决定、授权与原话依据', async () => {
    const { sample } = await loadLegacyWorkItems(await loadSuperagentSamples(), { db });
    await db.migrate(sample.ledger);
    build(admitting());
    const { ownerMessage } = await loadSuperagentSamples();
    const ids = await dispatched(router, ownerMessage);
    const a = await router.accept(roleAcceptance(ownerMessage, ids, 'A'));

    const items = byKey(await rows('select id, origin, decision_id, mandate_id, mandate_state from pa24.work_item'), 'id');
    expect(items['pa24-work-calendar-legacy-complete']).toMatchObject({ origin: 'feishu', decision_id: null, mandate_id: null, mandate_state: null });
    expect(items[a.workItemId]).toEqual({ id: a.workItemId, origin: 'feishu', decision_id: a.decision.id, mandate_id: a.mandateId, mandate_state: 'active' });
    expect(Object.keys(items).sort()).toEqual(['pa24-work-calendar-legacy-complete', 'pa24-work-memo-legacy-missing', a.workItemId].sort());
    expect((await createRepos(db).workMandates.forWork(a.workItemId)).snapshot.ownerEvidence.ownerIntentRef.quote).toBe('查一下明天下午的日程');
  });
});

it.each([
  ['failed', undefined, false],
  ['failed', null, true],
  ['failed', { eventId: 'known' }, true],
  ['running', undefined, true],
  ['unknown', undefined, true],
  ['succeeded', null, false],
])('重开账本后 %s、平台返回 %j 的待核对判断与 Skill 准入一致', async (status, result, unsettled) => {
  const { ownerMessage } = await loadSuperagentSamples();
  const ids = await dispatched(router, ownerMessage);
  const skill = await managedSkill(db, { name: 'calendar-check', actions: ['calendar_create'], tools: ['pa24_run', 'pa24_work'] });
  const request = skillAcceptance(ownerMessage, ids, 'A', skill, {
    capabilities: [{ kind: 'pa24', name: 'calendar_create', effect: 'write', recovery: 'ledger' }],
  });
  const { workItemId, run } = await router.accept(request);
  const before = createRepos(db);
  const external = new ExternalOperations(() => before.operations);
  const id = 'calendar-operation';
  await external.stageWithId(id, { id: workItemId }, 'calendar.create', { calendarId: 'original' });
  if (result !== undefined) await external.perform(id, async () => result);
  if (status === 'failed') await external.fail(id, Error('本地处理失败'));
  else if (status !== 'running') await before.operations.update(id, { status });
  await before.skillRuns.transition(run.runId, 'failed', '运行结束');
  await reopen();

  const { operations, skillRuns, health } = createRepos(db);
  expect(isUnsettled(await operations.get(id))).toBe(unsettled);
  expect(await health.unsettledWrites()).toBe(unsettled ? 1 : 0);
  expect((await operations.unsettledWork()).includes(workItemId)).toBe(unsettled);
  expect((await operations.unresolvedCalendarCreates()).some(row => row.id === id)).toBe(unsettled);
  expect((await skillRuns.unresolvedOperations(workItemId)).some(row => row.id === id)).toBe(unsettled);
  const admit = () => skillRuns.admit({ ...request.execution.admission, workItemId, request_id: 'new-request', request_hash: 'new-hash' });
  if (unsettled) {
    await expect(skillRuns.checkNewWork(skill.entry.id)).rejects.toThrow(/核对/);
    await expect(admit()).rejects.toThrow(/核对/);
  } else {
    await skillRuns.checkNewWork(skill.entry.id);
    await admit();
  }
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { WorkRouter } from '../../lib/work-router.js';
import { loadSuperagentSamples } from '../helpers/superagent-samples.mjs';
import { LEDGER, admitting, evaluation, messageE, roleAcceptance } from '../helpers/superagent-dispatch.mjs';

let root, db, repos, router;
const build = hook => { router = new WorkRouter({ db, repos, verify: hook }); return router; };
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-superagent-evaluation-')); db = new SqliteDb(join(root, 'pa24.db'));
  await db.migrate(LEDGER); repos = createRepos(db); build(admitting());
});
afterEach(async () => { await db?.close(); await rm(root, { recursive: true, force: true }); });
const rows = (sql, values = []) => db.query(sql, values).then(result => result.rows);

/** A second original message from the same owner in the same entry. */
const messageF = ownerMessage => {
  const event = messageE(ownerMessage);
  return { ...event, source: { ...event.source, originEventId: 'om_sample_event_f' }, text: '把本周周报发给团队' };
};
const open = (triggerId, policyVersion = 'policy-sample-1') =>
  router.openEvaluation({ triggerId, leadSessionId: 'sample-access-session', policyVersion });

/** What the Lead proposes for message E on an evaluation: the sample's two independent requests. */
const proposed = (ownerMessage, items = ownerMessage.intents) => evaluation(ownerMessage, items).items;
/** Message E registered, one evaluation opened for it, and the Lead's items pinned on that evaluation. */
async function pinnedEval(ownerMessage, policyVersion = 'policy-sample-1') {
  const { trigger } = await router.receive(messageE(ownerMessage));
  const { eval: evaluation } = await open(trigger.id, policyVersion);
  const items = await router.pinItems({ evalId: evaluation.id, items: proposed(ownerMessage) });
  return { trigger, evaluation, items, ids: Object.fromEntries(items.map((item, index) => [ownerMessage.intents[index].item, item.id])) };
}

// Acceptance 2 of #349: one evaluation is active at a time for one entry conversation.
describe('按 routeKey 串行评估', () => {
  it('首个评估保持活动时送入另一条原事件：两个事件 ID 各自登记，同时活动的评估最多 1 个，后一事件排在其后', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const first = await router.receive(messageE(ownerMessage));
    const opened = await open(first.trigger.id);
    expect(opened).toMatchObject({ opened: true, eval: { trigger_id: first.trigger.id, status: 'active', policy_version: 'policy-sample-1', lead_session_id: 'sample-access-session' } });

    const second = await router.receive(messageF(ownerMessage));
    expect(second.trigger.id).not.toBe(first.trigger.id);
    expect(second.trigger.route_key).toBe(first.trigger.route_key);
    expect(await open(second.trigger.id)).toEqual({ opened: false, waiting: true, active: opened.eval.id });
    expect(await rows("select trigger_id from pa24.routing_eval where status = 'active'")).toEqual([{ trigger_id: first.trigger.id }]);
    expect(await router.due(first.trigger.route_key)).toEqual([second.trigger.id]);
  });

  it('换一个入口会话来开评估：不接受，活动的评估仍属于原入口', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const { trigger } = await router.receive(messageE(ownerMessage));
    await expect(router.openEvaluation({ triggerId: trigger.id, leadSessionId: 'another-entry-session', policyVersion: 'policy-sample-1' }))
      .rejects.toThrow(/发起入口/);
    expect(await rows('select id from pa24.routing_eval')).toEqual([]);
  });

  it('前一评估结束后，后一事件进入下一批：新评估有自己的 ID', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const first = await router.receive(messageE(ownerMessage));
    const opened = await open(first.trigger.id);
    const second = await router.receive(messageF(ownerMessage));
    await open(second.trigger.id);

    await router.closeEvaluation(opened.eval.id, 'answered');
    expect(await router.due(first.trigger.route_key)).toEqual([second.trigger.id]);
    const next = await open(second.trigger.id);
    expect(next).toMatchObject({ opened: true, eval: { trigger_id: second.trigger.id, status: 'active' } });
    expect(next.eval.id).not.toBe(opened.eval.id);
    expect(await router.due(first.trigger.route_key)).toEqual([]);
    expect(await rows('select status, reason from pa24.routing_eval order by seq')).toEqual([{ status: 'closed', reason: 'answered' }, { status: 'active', reason: null }]);
  });
});

// Acceptance 6 of #349: an evaluation that runs out of time is re-arranged at most twice in a row.
describe('评估到期', () => {
  it('到期后事件回到待评估，重排进入有不同 ID 的新评估；连续到期两次后，第三次到期记 unavailable 与原因，事件不再排给 Lead', async () => {
    const { trigger, evaluation } = await pinnedEval((await loadSuperagentSamples()).ownerMessage);
    expect(await router.expireEvaluation(evaluation.id)).toMatchObject({ outcome: 'requeued', expiries: 1, eval: { id: evaluation.id, status: 'closed', reason: 'expired' } });
    expect(await router.due(trigger.route_key)).toEqual([trigger.id]);

    const second = await open(trigger.id);
    expect(second).toMatchObject({ opened: true, eval: { seq: 2, status: 'active' } });
    expect(second.eval.id).not.toBe(evaluation.id);
    expect(await router.expireEvaluation(second.eval.id)).toMatchObject({ outcome: 'requeued', expiries: 2, eval: { id: second.eval.id, status: 'closed', reason: 'expired' } });
    expect(await router.due(trigger.route_key)).toEqual([trigger.id]);

    const third = await open(trigger.id);
    const last = await router.expireEvaluation(third.eval.id);
    expect(last).toMatchObject({ outcome: 'unavailable', eval: { id: third.eval.id, status: 'closed', reason: 'evaluations_expired' },
      decision: { kind: 'unavailable', reason_code: 'evaluations_expired', trigger_id: trigger.id, eval_id: third.eval.id, decision_item_id: null, work_item_id: null, mandate_id: null, policy_version: 'policy-sample-1' } });
    expect(await router.due(trigger.route_key)).toEqual([]);
    // Ending it again changes nothing.
    expect(await router.expireEvaluation(third.eval.id)).toBeNull();
    expect(await rows('select seq, status, reason from pa24.routing_eval order by seq')).toEqual([
      { seq: 1, status: 'closed', reason: 'expired' }, { seq: 2, status: 'closed', reason: 'expired' }, { seq: 3, status: 'closed', reason: 'evaluations_expired' },
    ]);
    expect(await rows('select kind, reason_code from pa24.routing_decision')).toEqual([{ kind: 'unavailable', reason_code: 'evaluations_expired' }]);
    expect(await rows('select decision_item_id from pa24.routing_item')).toHaveLength(2);
  });

  it('中间有一次评估正常结束就不算连续：之后的到期重新从第一次重排算起', async () => {
    const { trigger, evaluation } = await pinnedEval((await loadSuperagentSamples()).ownerMessage);
    await router.expireEvaluation(evaluation.id);
    const second = await open(trigger.id);
    await router.expireEvaluation(second.eval.id);
    const third = await open(trigger.id);
    await router.closeEvaluation(third.eval.id, 'answered');

    const fourth = await open(trigger.id);
    expect(await router.expireEvaluation(fourth.eval.id)).toMatchObject({ outcome: 'requeued', expiries: 1 });
    expect(await router.due(trigger.route_key)).toEqual([trigger.id]);
    expect(await rows("select reason_code from pa24.routing_decision where kind = 'unavailable'")).toEqual([]);
  });

  it('到期前每一项都已有接纳决定：没有未决项，不重排也不记 unavailable', async () => {
    const { trigger, evaluation, ids } = await pinnedEval((await loadSuperagentSamples()).ownerMessage);
    await router.accept(roleAcceptance((await loadSuperagentSamples()).ownerMessage, ids, 'A'));
    await router.accept(roleAcceptance((await loadSuperagentSamples()).ownerMessage, ids, 'B'));
    expect(await router.expireEvaluation(evaluation.id)).toMatchObject({ outcome: 'decided', eval: { id: evaluation.id, status: 'closed', reason: 'decided' } });
    expect(await router.due(trigger.route_key)).toEqual([]);
    expect((await rows('select kind from pa24.routing_decision order by kind')).map(row => row.kind)).toEqual(['accept', 'accept']);
  });

  it('评估进行中策略变了：旧评估记 unavailable（policy_changed）并回到待评估，按新策略开出的评估有不同 ID', async () => {
    const { trigger, evaluation } = await pinnedEval((await loadSuperagentSamples()).ownerMessage, 'policy-sample-1');
    expect(await router.supersedeEvaluation(evaluation.id, 'policy_changed')).toMatchObject({
      eval: { id: evaluation.id, status: 'closed', reason: 'policy_changed' },
      decision: { kind: 'unavailable', reason_code: 'policy_changed', trigger_id: trigger.id, eval_id: evaluation.id, decision_item_id: null, policy_version: 'policy-sample-1' },
    });
    expect(await router.due(trigger.route_key)).toEqual([trigger.id]);

    const next = await open(trigger.id, 'policy-sample-2');
    expect(next).toMatchObject({ opened: true, eval: { seq: 2, policy_version: 'policy-sample-2', status: 'active' } });
    expect(next.eval.id).not.toBe(evaluation.id);
    expect(await router.supersedeEvaluation(evaluation.id, 'policy_changed')).toBeNull();
    expect(await rows("select reason_code from pa24.routing_decision where kind = 'unavailable'")).toEqual([{ reason_code: 'policy_changed' }]);
  });
});

// The evaluation's time limit runs from the moment the Lead's turn takes the event, not from when it was queued.
describe('评估时限', () => {
  it('排队期间没有截止时间；Lead 取走这条事件时开始计，到期那一刻才列入过期', async () => {
    const { trigger, evaluation } = await pinnedEval((await loadSuperagentSamples()).ownerMessage);
    const at = minute => new Date(`2026-12-09T10:${minute}:00Z`);
    expect(evaluation).toMatchObject({ delivered_at: null, due_at: null });
    expect(await router.overdue(at('00'))).toEqual([]);
    expect(await router.markDelivered(evaluation.id, at('00'))).toMatchObject({ id: evaluation.id, status: 'active', delivered_at: at('00'), due_at: at('02') });
    expect(await rows('select delivered_at, due_at from pa24.routing_eval')).toEqual([{ delivered_at: at('00'), due_at: at('02') }]);
    expect(await router.overdue(at('01'))).toEqual([]);
    expect(await router.overdue(at('02'))).toEqual([expect.objectContaining({ id: evaluation.id })]);
  });

  it('时限不因再次送达而顺延：已计时的评估保持原截止时间，已结束的评估不再改动', async () => {
    const { evaluation } = await pinnedEval((await loadSuperagentSamples()).ownerMessage);
    const at = minute => new Date(`2026-12-09T10:${minute}:00Z`);
    await router.markDelivered(evaluation.id, at('00'));
    expect(await router.markDelivered(evaluation.id, at('30'))).toBeNull();
    expect((await rows('select due_at from pa24.routing_eval'))[0].due_at).toEqual(at('02'));
    await router.closeEvaluation(evaluation.id, 'answered');
    expect(await router.markDelivered(evaluation.id, at('40'))).toBeNull();
    expect(await router.overdue(at('59'))).toEqual([]);
  });
});

// Acceptance 3 of #349: what a later evaluation of one event works from, and what it leaves alone.
describe('未决项重评', () => {
  it('首次评估接纳 A、B 待决定；到期重排后颠倒顺序重报 A、B：分派项 ID 与原话依据对照原表不变，A 回原决定，B 按新评估的策略裁决', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const { trigger, evaluation, ids } = await pinnedEval(ownerMessage);
    const first = await router.accept(roleAcceptance(ownerMessage, ids, 'A'));
    await router.expireEvaluation(evaluation.id);

    build(admitting('policy-sample-2'));
    const next = await open(trigger.id, 'policy-sample-2');
    const again = await router.pinItems({ evalId: next.eval.id, items: proposed(ownerMessage, [ownerMessage.intents[1], ownerMessage.intents[0]]) });
    const table = await rows('select decision_item_id, role, title, owner_intent_ref from pa24.routing_item order by seq');
    expect(again.map(item => [item.id, item.role, item.title, item.ownerIntentRef])).toEqual(table.map(row => [row.decision_item_id, row.role, row.title, row.owner_intent_ref]));
    expect(again.map(item => item.id)).toEqual([ids.A, ids.B]);
    expect(table).toHaveLength(2);

    // A was accepted under the first evaluation: same decision, same work item, same mandate, same launch intent.
    const repeated = await router.accept(roleAcceptance(ownerMessage, ids, 'A', { routeNote: '重报时换了一条注记' }));
    expect(repeated).toMatchObject({ repeated: true, decision: { id: first.decision.id, eval_id: evaluation.id, policy_version: 'policy-sample-1', route_note: first.decision.route_note },
      workItemId: first.workItemId, mandateId: first.mandateId, run: first.run });
    expect(await rows('select work_item_id from pa24.work_mandate')).toEqual([{ work_item_id: first.workItemId }]);

    const b = await router.accept(roleAcceptance(ownerMessage, ids, 'B'));
    expect(b.repeated).toBe(false);
    expect(await rows('select decision_item_id, eval_id, policy_version, work_item_id from pa24.routing_decision order by decision_item_id')).toEqual(expect.arrayContaining([
      { decision_item_id: ids.A, eval_id: evaluation.id, policy_version: 'policy-sample-1', work_item_id: first.workItemId },
      { decision_item_id: ids.B, eval_id: next.eval.id, policy_version: 'policy-sample-2', work_item_id: b.workItemId },
    ]));
    expect((await rows('select work_item_id from pa24.work_mandate')).map(row => row.work_item_id).sort()).toEqual([first.workItemId, b.workItemId].sort());
    expect((await rows('select work_item_id from pa24.work_input')).map(row => row.work_item_id).sort()).toEqual([first.workItemId, b.workItemId].sort());
    expect((await rows('select id from pa24.work_item')).map(row => row.id).sort()).toEqual([first.workItemId, b.workItemId].sort());
    expect(await createRepos(db).workMandates.forWork(b.workItemId)).toMatchObject({ decision_id: b.decision.id, policy_version: 'policy-sample-2',
      snapshot: { ownerEvidence: { ownerIntentRef: ownerMessage.intents[1].ownerIntentRef } } });
  });

  it('重评给出的是另一份清单：拒绝，原表不被改写，B 仍待决定', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const { trigger, evaluation, ids } = await pinnedEval(ownerMessage);
    await router.accept(roleAcceptance(ownerMessage, ids, 'A'));
    await router.supersedeEvaluation(evaluation.id, 'policy_changed');
    const next = await open(trigger.id);
    const { intents: [a, b] } = ownerMessage;
    const extra = { ...b, ownerIntentRef: { quote: '再列出我今天到期的待办', start: 11, end: 22 } };
    await expect(router.pinItems({ evalId: next.eval.id, items: proposed(ownerMessage, [a, b, extra]) })).rejects.toThrow(/重评与首次评估的分派项清单不一致/);
    expect((await rows('select decision_item_id from pa24.routing_item order by seq')).map(row => row.decision_item_id)).toEqual([ids.A, ids.B]);
    await expect(router.accept(roleAcceptance(ownerMessage, { B: 'item-made-up-in-re-evaluation' }, 'B'))).rejects.toThrow(/首次评估清单/);
  });
});

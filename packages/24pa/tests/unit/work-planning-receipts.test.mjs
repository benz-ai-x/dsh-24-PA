import { afterEach, beforeEach, expect, it } from 'vitest';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { hash } from '../../lib/util.js';
import { assessOutcome } from '../../lib/work-planning-evidence.js';
import { WorkPlanning } from '../../lib/work-planning.js';

const date = '2026-12-12', workspacePath = '/workspace', outcome = '提交并验收会议纪要';
const id = 'minutes-work', topic = '合作安排', content = '只在原文中可见', memoId = 'memo:' + id + ':' + hash(topic + '\n' + content);
const receipt = { memoId, docId: 'doc', revision: '4', demo: false };
const actor = { id: 'calendar', role: 'calendar' }, instruction = '确认采纳纪要';
const reference = { kind: 'work', id, purpose: 'fulfills' };
let db, repos, runId, planning, accepted;

beforeEach(async () => {
  db = new SqliteDb(':memory:');
  await db.migrate({ workspaceId: 'personal', workspacePath, ownerOpenId: 'owner' });
  repos = createRepos(db);
});
afterEach(async () => db.close());

async function adopt(criterion = outcome, acceptanceRequired = true) {
  const work = await repos.workItems.insert({ id, role: 'memo', title: topic, status: 'running', instruction: '整理纪要',
    origin: 'local', delivery: 'local:parent', parent_session_id: 'parent', completion_criteria: criterion, acceptance_required: acceptanceRequired });
  runId = (await repos.workItems.beginExecution(work, workspacePath, 'start')).active_worker_run_id;
  planning = new WorkPlanning({ repo: () => repos.workPlanning, timeZone: () => 'Asia/Shanghai',
    work: () => repos.workItems.list(), waiting: async () => [], calendar: async () => ({ events: [], fresh: true }),
    todos: async () => ({ tasks: [], fresh: true }), isBackground: async () => false,
    ownerInput: async () => ({ kind: 'session', sourceId: 'parent', messages: [{ id: 'confirm', text: instruction }] }) });
  await planning.savePlan({ date, focusRevision: 0, expectedRevision: 0, items: [
    { id: 'minutes', title: topic, outcome: criterion, references: [reference], reason: '会议后续', nextAction: '整理记录' },
  ] }, actor);
  accepted = (await planning.confirmPlan({ date, expectedRevision: 1, selectedItemIds: ['minutes'], instruction }, actor)).content.accepted.items[0];
}

async function generate() {
  const call = await repos.workerRuns.call(runId, 'pa24_work', { action: 'minutes_build', topic, content });
  await repos.operations.begin({ id: memoId, workItemId: id, action: 'memo.save_doc', params: { topic, contentHash: hash(content) } });
  await repos.memos.insert({ id: memoId, work_item_id: id, topic, content, doc_id: 'doc', doc_url: 'private-url', doc_revision: '4', source: '交办', occurred_on: date });
  await repos.operations.update(memoId, { status: 'succeeded', receipt });
  const minutesId = 'minutes-id', op = 'minutes.generate:' + minutesId;
  await repos.operations.begin({ id: op, workItemId: id, action: 'minutes.generate', params: { workItemId: id, memoId } });
  await repos.minutes.insert({ id: minutesId, work_item_id: id, topic, event_id: null, memo_id: memoId, doc_url: null, candidates: [], status: 'draft' });
  await repos.operations.update(op, { status: 'succeeded', receipt: { minutesId } });
  await repos.workerRuns.callResult(call, 'succeeded', { value: { minutesId } });
  await repos.workItems.update(id, { result_ref: { operationId: memoId } });
}

async function accept() {
  const row = await repos.workItems.finishWithDelivery(id, '已提交纪要', false, { dedupKey: 'workitem:' + id + ':result:' + runId,
    channel: 'local', target: 'parent', kind: 'text', content: { text: '已提交纪要' } });
  const requestId = 'request-' + runId;
  const input = { op: 'accept', workId: id, requestId, confirm: true, instruction: '仅本人可见的验收说明', expectedRevision: row.revision };
  const change = await repos.workControls.prepare(requestId, hash(JSON.stringify(input)), id, row.revision, input);
  await repos.workControls.acceptance(change.row, row.revision, 'accept', input.instruction);
  return requestId;
}
const review = (status = 'completed', expectedRevision = 0) => planning.saveReview({ date, acceptedRevision: 2, expectedRevision,
  results: [{ itemId: 'minutes', status, detail: '依据原业务记录' }] }, actor);
const result = async (...args) => (await review(...args)).content.results[0];

it.each([
  [false, '缺地址无法提交'],
  [false, '初稿已送到客户手中'],
  [true, '初稿已送到客户手中'],
])('外部交付缺少对应业务凭证，文档生成 %s、回传“%s”不能代替交付', async (generated, reply) => {
  await adopt('向客户交付初稿', false);
  if (generated) await generate();
  await repos.workItems.finishWithDelivery(id, reply, false, { dedupKey: 'workitem:' + id + ':result:' + runId,
    channel: 'local', target: 'parent', kind: 'text', content: { text: reply } });
  await expect(review()).rejects.toThrow(/业务凭证/);
  const saved = await result('unknown');
  expect(saved.outcomeGaps.join('')).toContain('业务凭证');
  const assessment = assessOutcome(accepted, saved.outcomeEvidence);
  expect(assessment).toMatchObject({ produced: generated, delivered: false });
  expect(assessment.evidence[0].observation.submission?.runId).toBe(generated ? runId : undefined);
  // An older review could have recorded any reply as a submission.
  saved.outcomeEvidence[0].observation.submission = { runId, observedAt: new Date().toISOString() };
  const historical = assessOutcome(accepted, saved.outcomeEvidence);
  expect(historical).toMatchObject({ produced: generated, delivered: false });
  expect(historical.evidence[0].observation.submission?.runId).toBe(generated ? runId : undefined);
});

it('需验收的文字答复可核实本次提交，主人验收前不推断已形成成果或已交付', async () => {
  await adopt('提交方案供本人验收');
  await repos.workItems.finishWithDelivery(id, '初稿', false, { dedupKey: 'workitem:' + id + ':result:' + runId,
    channel: 'local', target: 'parent', kind: 'text', content: { text: '初稿' } });
  const saved = await result('unknown');
  expect(saved.outcomeEvidence[0].observation.submission.runId).toBe(runId);
  expect(assessOutcome(accepted, saved.outcomeEvidence)).toMatchObject({ produced: false, delivered: false });
  await expect(review('completed', 1)).rejects.toThrow(/通过验收的回执/);
});

it.each([['无授权编号', false], ['快照编号错配', true]])('交办标为有效但%s时不返回文档或验收凭证', async (_, mismatch) => {
  await adopt(); await generate(); await accept();
  await repos.workItems.setMandateState(db, id, 'active');
  if (mismatch) {
    const decisionId = 'decision', mandateId = 'mandate';
    await db.query('update pa24.work_item set decision_id = $1, mandate_id = $2 where id = $3', [decisionId, mandateId, id]);
    await repos.workMandates.record({ id: mandateId, decisionId, workItemId: id, policyVersion: '1', capabilities: [] }, db);
    await db.query('update pa24.work_mandate set snapshot = $1 where id = $2',
      [{ id: 'different', decisionId, workItemId: id, capabilities: [] }, mandateId]);
  }
  await expect(review()).rejects.toThrow(/完成结论/);
  const saved = await result('unknown');
  expect(JSON.stringify(saved)).not.toContain(runId);
  expect(JSON.stringify(saved)).not.toContain(memoId);
});

it('同一运行的文档、提交与验收均可核对，复盘不保存正文、链接和验收说明', async () => {
  await adopt(); await generate();
  const initial = await result('unknown');
  expect(initial.outcomeEvidence[0].observation).toMatchObject({ documents: [{ operationId: memoId, revision: '4', runId }] });
  expect(initial.outcomeGaps.join('')).toMatch(/提交.*验收/);
  const requestId = await accept(), saved = await result('completed', 1);
  expect(saved.outcomeEvidence[0].observation).toMatchObject({ submission: { runId }, acceptance: { requestId, runId } });
  expect(saved.outcomeGaps).toEqual([]);
  expect(JSON.stringify(saved)).not.toMatch(/只在原文中可见|private-url|仅本人可见/);
  expect(await result('unknown')).toEqual(initial);
});

it.each([
  ['演示模式', () => repos.operations.update(memoId, { status: 'succeeded', receipt: { ...receipt, demo: true } })],
  ['结果未知', () => repos.operations.update(memoId, { status: 'unknown', receipt })],
  ['错修订', () => repos.operations.update(memoId, { status: 'succeeded', receipt: { ...receipt, revision: '5' } })],
  ['错交办', () => db.query("update pa24.memo set work_item_id = 'other'")],
  ['原文不匹配', () => db.query("update pa24.memo set content = '另一份'")],
])('%s 的文档缺少有效版本，即使运行已通过验收也不能确认该项交付', async (_, change) => {
  await adopt(); await generate(); await accept(); await change();
  await expect(review()).rejects.toThrow(/文档版本/);
  const partial = await result('unknown');
  expect(partial.outcomeEvidence[0].observation).toMatchObject({ documents: [], submission: { runId }, acceptance: { runId } });
  expect(assessOutcome(accepted, partial.outcomeEvidence)).toMatchObject({ delivered: false, produced: false });
});

it('后续运行遗留的文档引用不能证明这次提交包含那份文档', async () => {
  await adopt(); await generate(); await accept();
  const again = await repos.workItems.update(id, { status: 'running' });
  runId = (await repos.workItems.beginExecution(again, workspacePath, 'followup')).active_worker_run_id;
  await accept();
  await expect(review()).rejects.toThrow(/这次提交对应的文档/);
  const proof = (await result('unknown')).outcomeEvidence;
  expect(proof[0].observation.documents[0].runId).toBeUndefined();
  expect(assessOutcome(accepted, proof)).toMatchObject({ produced: true, delivered: false });
});

it('渠道受理了其他交办或运行的结果，不能据此认定本次提交', async () => {
  await adopt(); await generate(); await accept();
  await db.query("update pa24.outbox set status = 'sent', association = $1", [{ workItemId: id, workerRunId: 'another' }]);
  await expect(review()).rejects.toThrow(/提交记录/);
  const partial = await result('unknown');
  expect(partial.outcomeEvidence[0].observation.submission).toBeUndefined();
  expect(partial.outcomeEvidence[0].observation.acceptance).toBeUndefined();
  expect(partial.outcomeEvidence[0].observation.documents).toHaveLength(1);
});

it('交办状态已验收仍需核对请求的确认、修订与原运行，工作区错配不带出编号', async () => {
  await adopt(); await generate(); const requestId = await accept();
  const { record } = await repos.workControls.get(requestId);
  for (const change of [
    copy => { copy.input.confirm = false; },
    copy => { copy.input.expectedRevision--; },
    copy => { copy.result.work.active_worker_run_id = 'old'; },
    copy => { copy.op = 'review'; },
  ]) {
    const copy = structuredClone(record); change(copy);
    await db.query('update pa24.work_change set record = $1 where request_id = $2', [copy, requestId]);
    await expect(review()).rejects.toThrow(/通过验收的回执/);
  }
  await db.query('update pa24.work_change set record = $1 where request_id = $2', [record, requestId]);
  const { snapshot } = await repos.workerRuns.get(runId);
  await db.query('update pa24.worker_run set snapshot = $1 where id = $2', [{ ...snapshot, workspaceId: 'another' }, runId]);
  const partial = await result('unknown');
  expect(partial.outcomeEvidence[0].observation.documents).toBeUndefined();
  expect(JSON.stringify(partial)).not.toContain(runId);
});

it('逐项按对象核对，缺失、重复或错来源不得借相邻记录补足，完成标准与验收要求不能降级', async () => {
  await adopt(); await generate(); await accept();
  const [work] = (await result()).outcomeEvidence;
  const todo = { kind: 'todo', id: 'task', purpose: 'fulfills', observation: { kind: 'todo', status: 'open',
    ownerStatus: 'finished', observedAt: '2026-12-12T08:00:00Z', sourceId: 'source', nativeId: 'task-id', identityKey: 'owner',
    registrationRevision: 1, scopeHash: 'scope', platform: 'wecom' } };
  const item = { ...accepted, references: [todo, ...accepted.references] };
  expect(assessOutcome(item, [work]).evidence.map(row => row.id)).toEqual([id]);
  expect(assessOutcome(item, [work, todo]).gaps.join('')).toContain('本人份额');
  const done = { ...todo, observation: { ...todo.observation, status: 'completed' } };
  expect(assessOutcome(item, [work, done]).delivered).toBe(true);
  expect(assessOutcome(item, [work, done, done]).delivered).toBe(false);
  expect(assessOutcome(item, [work, { ...done, observation: { ...done.observation, sourceId: 'other' } }]).delivered).toBe(false);
  for (const patch of [
    { acceptanceRequired: false, acceptanceStatus: 'none', acceptance: undefined }, { completionCriteria: '写个提纲' },
    { acceptance: { ...work.observation.acceptance, runId: 'other' } }, { submission: { runId } },
    { documents: [{ ...work.observation.documents[0], revision: '' }] },
  ]) {
    const check = assessOutcome(item, [done, { ...work, observation: { ...work.observation, ...patch } }]);
    expect(check.delivered).toBe(false);
    expect(JSON.stringify(check.evidence)).not.toContain('other');
  }
});

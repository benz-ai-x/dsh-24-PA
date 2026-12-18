import { afterEach, expect, it } from 'vitest';
import { localDay } from '../../lib/calendar-time.js';
import { EVENT_E, EVENT_F, QUOTE_B, leadTurn, ownerMessage, routingFixture } from '../helpers/routing-runtime.mjs';

const list = { id: 'todo-main', domain: 'todo', platform: 'feishu', name: '我的待办', purpose: 'personal', ownerId: 'owner',
  resourceKind: 'tasklist', resourceId: 'list', filter: 'all', access: 'readwrite', enabled: true };
const sources = { version: 1, entries: [list], defaults: { calendar: null, todo: list.id }, mappings: [], meetingDurationMinutes: null };
let f;
afterEach(async () => { await f?.cleanup(); });

async function route(turn, event, quote, role, decision) {
  await ownerMessage(f, event, quote);
  const { call } = await leadTurn(f, turn, event);
  const answer = await call('pa24_route', { items: [{ quote, role, title: quote }], decisions: [{ quote, line: quote, ...decision }] });
  const [result] = answer.value.results;
  expect(result.outcome, result.reason).toBe('accepted');
  f.endTurn(turn, [event], '已接单。');
  return f.repos.workItems.get(result.workId);
}

it('计划项只引用交办时，撤销原授权固定的清单后不再返回该项成果与提交凭证', async () => {
  f = await routingFixture({ router: true, tenantKey: 'tenant', stubLark: true, cliTimeoutMs: 20_000, config: { sources } });
  const original = await route(1, EVENT_E, QUOTE_B, 'tasks', { targets: { todo: list.id } });
  const tasks = await f.rt.workerActions.run({ action: 'task_list' }, f.agents.get(original.child_session_id));
  expect(tasks.fresh, tasks.sources?.map(row => row.state + ' ' + (row.reason ?? '')).join(', ')).toBe(true);
  // The isolated routing tool fixes the source but does not expose the acceptance
  // switch. Seed a required acceptance, then use the real finish and owner decision.
  await f.rows('update pa24.work_item set acceptance_required = true where id = $1', [original.id]);
  await f.finishWork(original.id, '已列出今日待办。');
  const pending = await f.repos.workItems.get(original.id);
  const { work } = await f.rt.workControls.change({ op: 'accept', workId: original.id, instruction: '已核对汇总', confirm: true,
    requestId: 'confirm-task-list', expectedRevision: pending.revision, workspaceBinding: f.rt.workspaceBinding });
  const { timeZone } = f.rt.config;
  const now = new Date(), date = localDay(now, timeZone).date, id = `day:${timeZone}:${date}`;
  const facts = { revision: work.revision, status: work.status, completionCriteria: work.completion_criteria,
    acceptanceRequired: work.acceptance_required, acceptanceStatus: work.acceptance_status };
  const receipts = () => f.rt.repos.workPlanning.workReceipts({ id: work.id, ...facts });
  const observation = { kind: 'work', observedAt: now.toISOString(), ...facts, ...await receipts() };
  expect(observation.submission?.runId).toBe(work.active_worker_run_id);
  // The fixture's second connection has no knowledge of the active adapter.
  await expect(f.repos.workPlanning.workReceipts({ id: work.id, ...facts })).resolves.toEqual({});
  const items = [
    { id: 'private', title: '到期待办汇总', outcome: facts.completionCriteria, references: [{ kind: 'work', id: work.id, purpose: 'fulfills', observation }] },
    { id: 'public', title: '草拟提纲', outcome: '提纲', references: [] },
  ];
  const accepted = { revision: 1, items, confirmedAt: now.toISOString(), confirmation: '采纳两项', evidence: { focusRevision: 0 } };
  await f.repos.workPlanning.save(id, 0, { date, timeZone, accepted }, 'adopt', 'plan');
  const { workspaceId } = await f.catalog();
  const read = () => f.rt.ontologyDesktop({ type: 'ontology.read', workspaceBinding: f.rt.workspaceBinding,
    ref: { workspaceId, kind: 'planItem', id, version: 1, itemId: 'private' } });
  expect((await read()).facts.delivery).toBe('delivered');
  const question = await route(2, EVENT_F, '今天最重要的三件事完成了吗', 'calendar', { read: 'today_all_accepted' });
  const ask = () => f.rt.workerActions.run({ action: 'accepted_item_evidence' }, f.agents.get(question.child_session_id));
  const before = await ask();
  expect(before.items[0]).toMatchObject({ delivery: 'delivered', title: items[0].title });
  expect(before.items[0].evidence).toContainEqual(expect.objectContaining({ fact: 'submitted', id: work.active_worker_run_id }));
  expect(before.items[0].evidence).toContainEqual(expect.objectContaining({ fact: 'acceptedResult', requestId: 'confirm-task-list' }));

  const setSources = async sources => f.rt.workspacePreferences.update({ sources }, f.rt.workspaceBinding, (await f.rt.sourcePanel.sources()).configHash);
  const verify = () => f.rt.sourceVerification.source({ sourceId: list.id, workspaceBinding: f.rt.workspaceBinding });
  const unavailable = async () => {
    const calls = await f.larkCalls();
    expect((await ask()).items).toEqual([{ unavailable: true }, before.items[1]]);
    await expect(read()).rejects.toThrow(/来源/);
    await expect(receipts()).resolves.toEqual({});
    expect(await f.larkCalls()).toEqual(calls);
  };

  // Even with the same active registration, the connection must still be verified.
  await f.rows("update pa24.source_evidence set connection_hash = 'former' where source_id = $1", [list.id]);
  await unavailable();
  await verify();
  expect(await ask()).toEqual(before);

  const parent = f.agents.get(await f.rt.openLocalSession());
  const reviewer = await f.rt.delegate({ worker: 'calendar', title: '日终复盘', instruction: '核对重点的交付情况' }, parent);
  const review = (expectedRevision, status) => f.rt.workerActions.run({ action: 'daily_review_save', date, acceptedRevision: 1, expectedRevision, results: [
    { itemId: 'public', status: 'unknown', detail: '提纲待核对' },
    { itemId: 'private', status, detail: '核对汇总' },
  ] }, f.agents.get(reviewer.workId));
  // The review refreshes the normal daily context. The adapter now reports
  // another owner, so that refresh cannot restore the lost permission.
  await f.larkNext({ ownerOpenId: 'other' });
  const calls = (await f.larkCalls()).length;
  await expect(review(0, 'completed')).rejects.toThrow(/完成结论/);
  await expect(receipts()).resolves.toEqual({});
  expect((await f.larkCalls()).slice(calls).map(call => call.args[0])).toEqual(['auth']);
  const unknown = await review(0, 'unknown');
  const saved = await f.repos.workPlanning.get(unknown.id);
  expect(JSON.stringify(saved.content.results[0])).not.toContain(work.active_worker_run_id);
  expect(JSON.stringify(saved.content.results[0])).not.toContain('confirm-task-list');
  await f.larkNext({});
  await verify();
  expect((await f.rt.sourcePanel.home()).workPlanning.review.content.results[0]).toMatchObject({
    itemId: 'private', status: 'unknown', unknownReason: 'access',
  });
  const revised = await review(1, 'completed');
  expect(revised.content.results[0].status).toBe('completed');
  expect((await f.repos.workPlanning.get(revised.id)).content.results.map(row => row.itemId)).toEqual(['private', 'public']);
  const restored = (await ask()).items[0];
  expect(restored.delivery).toBe('delivered');
  expect(restored.evidence).toContainEqual(expect.objectContaining({ fact: 'acceptedResult', requestId: 'confirm-task-list' }));

  await setSources({ ...sources, entries: [], defaults: { calendar: null, todo: null } });
  expect((await f.repos.sources.get(list.id)).removed).toBe(true);
  await unavailable();

  // The removed source no longer supplies an ID to planning_context. A
  // review can still cover every visible item, without guessing the missing one.
  const partial = results => f.rt.workerActions.run({ action: 'daily_review_save', date, acceptedRevision: 1, expectedRevision: 2, results },
    f.agents.get(reviewer.workId));
  await expect(partial([])).rejects.toThrow(/覆盖/);
  const visible = { itemId: 'public', status: 'unknown', detail: '提纲待核对' };
  await expect(partial([visible, visible])).rejects.toThrow(/重复/);
  const result = await partial([visible]);
  expect(result.content.results).toMatchObject([visible]);
  expect(result.content.hiddenPositions).toEqual([1]);
  expect(JSON.stringify(result)).not.toContain('private');
  const record = (await f.repos.workPlanning.get(result.id)).content;
  expect(record.results).toMatchObject([{ itemId: 'private', unknownReason: 'access', status: 'unknown', evidence: 'unknown' }, visible]);
  expect(record.results[0].outcomeGaps.join('')).toMatch(/权限|授权/);
  expect(record.results[0].outcomeEvidence).toEqual([]);

  await setSources(sources);
  expect((await verify()).entries[0].status).toBe('verified');
  await unavailable();
});

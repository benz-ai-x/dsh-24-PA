import { action } from '../../lib/panel.js';
import { projectControlResult, workVisibility } from '../../lib/work-visibility.js';
import { afterEach, describe, expect, it } from 'vitest';
import { localDay } from '../../lib/calendar-time.js';
import { weixinIdentity } from '../../lib/repo/weixin.js';
import { executeTool } from '../helpers/tool-runtime.mjs';
import { EVENT_E, EVENT_F, QUOTE_B, leadTurn, ownerMessage, routingFixture, until } from '../helpers/routing-runtime.mjs';

const quote = '今天最重要的三件事完成了吗';
const restricted = /保密报价|受限资料|price-doc-08|底价核对/;
let f;
afterEach(async () => { await f?.cleanup(); });

async function opened() {
  f = await routingFixture({ router: true, tenantKey: 'tenant', stubLark: true });
  const { timeZone } = f.rt.config, now = new Date(), date = localDay(now, timeZone).date;
  const source = await f.repos.workItems.insert({ id: 'context-work', origin: 'local', role: 'memo', parent_session_id: 'parent',
    title: '准备资料', instruction: '核对资料', delivery: 'local:parent', status: 'completed' });
  const items = [
    { id: 'outline', title: '写提纲', outcome: '提交提纲', references: [] },
    { id: 'price-doc-08', title: '保密报价', outcome: '底价核对', references: [{ kind: 'work', id: source.id, purpose: 'context' }] },
  ];
  const accepted = { revision: 1, items, confirmedAt: now.toISOString(), confirmation: '采纳两项', evidence: { focusRevision: 0 } };
  await f.repos.workPlanning.save('day:' + timeZone + ':' + date, 0, { date, timeZone, accepted }, 'adopt', 'plan');
  await ownerMessage(f, EVENT_E, quote);
  const { lead, call } = await leadTurn(f);
  const answer = await call('pa24_route', { items: [{ quote, role: 'calendar', title: '核对成果' }],
    decisions: [{ quote, line: '核对采纳项', read: 'today_all_accepted' }] });
  const [decision] = answer.value.results;
  expect(decision.outcome, decision.reason).toBe('accepted');
  f.endTurn(1, [EVENT_E], '已接单。');
  await until(async () => (await f.outbox()).some(row => row.key === 'reply:' + EVENT_E + ':1'), '接单回执');
  await f.rt.sendOutbox();
  const item = await f.repos.workItems.get(decision.workId);
  return { lead, call, item, workId: item.id, runId: item.active_worker_run_id, workspaceBinding: f.rt.workspaceBinding };
}

async function completed() {
  const sample = await opened();
  const { item, workId, runId } = sample, action = { action: 'accepted_item_evidence' };
  const callId = await f.repos.workerRuns.call(runId, 'pa24_work', action);
  const value = await f.rt.workerActions.run(action, f.agents.get(item.child_session_id));
  expect(value.items[1]).toMatchObject({ title: '保密报价', ref: { itemId: 'price-doc-08' } });
  await f.repos.workerRuns.callResult(callId, 'succeeded', { value });
  await f.finishWork(workId);
  expect((await f.repos.workItems.get(workId)).result).toContain('保密报价');
  await f.repos.workItems.update(workId, { progress: '受限资料', progress_detail: { stage: '底价核对', completed: '保密报价', next: '保密报价' } });
  await f.rows("update pa24.work_item set mandate_state = 'revoked' where id = 'context-work'");
  return sample;
}

describe('采纳计划核对交办的历史可见范围', () => {
  it('部分撤权后，交办、关联运行、导出及搜索均不披露原答复或依据标识，账本仍保留原件', async () => {
    const { call, workId, runId, workspaceBinding } = await completed();
    const list = await call('pa24_jobs', { action: 'list' });
    const inspect = await call('pa24_jobs', { action: 'inspect', workId });
    expect(list.value.items.find(row => row.id === workId)).toMatchObject({ status: 'completed', result: null });
    expect(inspect.value.work).toMatchObject({ id: workId, result: null });
    expect(inspect.value.runs.rows[0]).toMatchObject({ id: runId, summary: null });
    const detail = await f.rt.workerRuns.inspect({ workspaceBinding, runId });
    expect(detail.calls).toMatchObject([{ tool: 'pa24_work', status: 'succeeded' }]);
    expect(detail.deliveries).toMatchObject([{ status: 'sent' }]);
    expect(JSON.stringify([list, inspect, detail])).not.toMatch(restricted);
    for (const kind of ['work', 'runs']) {
      const filter = { kind, workId, workspaceBinding };
      expect((await f.rt.runHistory.list({ ...filter, query: '保密报价' })).total).toBe(0);
      expect((await f.rt.runHistory.list({ ...filter, query: '核对采纳计划' })).total).toBe(1);
      const archive = await f.rt.runHistory.export(filter);
      expect(archive.total).toBe(1);
      expect(archive.content).not.toMatch(restricted);
    }
    expect((await f.repos.workerRuns.get(runId)).result).toContain('保密报价');
    const continued = await call('pa24_jobs', { action: 'continue', workId, instruction: '再查一次' });
    expect(continued.value).toMatchObject({ workId, status: 'running' });
    expect(f.sent.at(-1).text).not.toMatch(restricted);
  });

  it('撤权后普通日程 Worker 的规划上下文不包含核对交办和它写入的受限进度', async () => {
    const { item, lead } = await opened();
    const execute = (agent, name, args) => executeTool(lead.ctx, { agent: { ...agent, ctx: lead.ctx },
      callId: name, name, arguments: args, signal: new AbortController().signal });
    const progress = await execute(f.agents.get(item.child_session_id), 'pa24_run',
      { action: 'progress', stage: '受限资料', completed: '保密报价', next: '底价核对' });
    expect(progress.value.progress.stage).toBe('受限资料');
    const { timeZone } = f.rt.config, date = localDay(new Date(), timeZone).date;
    const planId = 'day:' + timeZone + ':' + date;
    const { accepted } = (await f.repos.workPlanning.get(planId)).content;
    await f.repos.workPlanning.save('review:' + timeZone + ':' + date, 0, { date, timeZone, acceptedRevision: 1,
      results: [{ itemId: 'price-doc-08', status: 'unknown', detail: '底价核对' },
        { itemId: 'outline', status: 'unknown', detail: '提纲待确认' }],
      adjustments: ['保密报价'], question: '底价核对？' }, 'review', 'review');
    await f.repos.workPlanning.save(planId, 1, { date, timeZone, accepted,
      items: [...accepted.items, { id: 'legacy', title: '缺少历史观测', references: [{ kind: 'todo', id: 'old' }] }],
      decisions: ['保密报价'] }, 'proposal', 'proposal');
    const before = (await f.rt.sourcePanel.home()).workPlanning;
    expect(before.plan.content.accepted.items).toMatchObject(accepted.items);
    expect(before.plan.content.accepted.items[0]).not.toHaveProperty('legacyGaps');
    expect(before.plan.content.accepted.items[1].legacyGaps).toEqual(['原记录缺少来源或观测依据。']);
    expect(before.review.content.results.map(row => row.itemId)).toEqual(accepted.items.map(row => row.id));
    expect(before.review.content.results[1].legacyGaps).toEqual(before.plan.content.accepted.items[1].legacyGaps);
    expect(before.plan.content.accepted).not.toHaveProperty('hiddenPositions');
    await f.rows("update pa24.work_item set mandate_state = 'revoked' where id = 'context-work'");
    const instruction = '查一下今天的日程';
    await ownerMessage(f, EVENT_F, instruction);
    const { call } = await leadTurn(f, 2, EVENT_F);
    await call('pa24_route', { items: [{ quote: instruction, role: 'calendar', title: '普通日程查询' }] });
    const delegated = await call('pa24_delegate', { worker: 'calendar', title: '普通日程查询', instruction });
    const worker = await f.repos.workItems.get(delegated.value.workId);
    const context = await execute(f.agents.get(worker.child_session_id), 'pa24_work', { action: 'planning_context' });
    expect(context.value.work.map(row => row.id)).toContain(worker.id);
    expect(context.value.work.map(row => row.id)).not.toContain(item.id);
    expect(JSON.stringify(context.value)).not.toMatch(restricted);
    expect(context.value.work.map(row => row.id)).not.toContain('context-work');
    expect(context.value.plan.content.items.map(row => row.id)).toEqual(['outline', 'legacy']);
    expect(context.value.plan.content.accepted.items).toEqual([accepted.items[0]]);
    expect(context.value.plan.content.items[1].legacyGaps).toEqual(['原记录缺少关联用途。', '原记录缺少来源或观测依据。']);
    expect(context.value.plan.content.hiddenPositions).toEqual([2]);
    expect(context.value.plan.content.accepted.hiddenPositions).toEqual([2]);
    expect(context.value.plan.content.evidence.missing.join('')).toContain('已隐藏');
    expect(context.value.review.content.hiddenPositions).toEqual([2]);
    expect(context.value.review.content.results).toMatchObject([{ itemId: 'outline', detail: '提纲待确认' }]);
    const tomorrow = await execute(f.agents.get(worker.child_session_id), 'pa24_work',
      { action: 'planning_context', date: localDay(date, timeZone, 1).date });
    expect(tomorrow.value.previousDay.reviewedPlan.content.accepted.items).toEqual([accepted.items[0]]);
    expect(tomorrow.value.previousReview.content.results).toHaveLength(1);
    const home = (await f.rt.sourcePanel.home()).workPlanning;
    expect(home.plan.content.accepted.items).toEqual([accepted.items[0]]);
    expect(JSON.stringify([tomorrow.value, home])).not.toMatch(restricted);
    expect((await f.repos.workPlanning.revision(planId, 1)).content.accepted.items).toEqual(accepted.items);
    await f.repos.workPlanning.save('review:' + timeZone + ':' + date, 1, { date, timeZone, acceptedRevision: 99,
      results: [{ itemId: 'outline', status: 'unknown', detail: '底价核对' }], adjustments: ['保密报价'] }, 'review', 'missing-original');
    const orphan = (await f.rt.sourcePanel.home()).workPlanning.review.content;
    expect(orphan.results).toEqual([]);
    expect(orphan.missing.join('')).toContain('缺少复盘对应的原采纳项');
    expect(JSON.stringify(orphan)).not.toMatch(restricted);
  });

  it('跨日读取未引用交办时也重新核对其来源，停用清单后不再返回原进度', async () => {
    const list = { id: 'todo-main', domain: 'todo', platform: 'feishu', name: '我的待办', purpose: 'personal', ownerId: 'owner',
      resourceKind: 'tasklist', resourceId: 'list', filter: 'all', access: 'readwrite', enabled: true };
    const sources = { version: 1, entries: [list], defaults: { calendar: null, todo: list.id }, mappings: [], meetingDurationMinutes: null };
    f = await routingFixture({ router: true, tenantKey: 'tenant', stubLark: true, config: { sources } });
    await ownerMessage(f, EVENT_E, QUOTE_B);
    const { call } = await leadTurn(f);
    const routed = await call('pa24_route', { items: [{ quote: QUOTE_B, role: 'tasks', title: '清单' }],
      decisions: [{ quote: QUOTE_B, line: QUOTE_B, targets: { todo: list.id } }] });
    const task = await f.repos.workItems.get(routed.value.results[0].workId);
    f.endTurn(1, [EVENT_E], '已接单。');
    expect((await f.rt.workerActions.run({ action: 'task_list' }, f.agents.get(task.child_session_id))).fresh).toBe(true);
    await f.finishWork(task.id, '已核对清单。');
    await f.repos.workItems.update(task.id, { progress: '保密报价' });
    const parent = f.agents.get(await f.rt.openLocalSession());
    const reader = await f.rt.delegate({ worker: 'calendar', title: '周末安排', instruction: '读取周末计划' }, parent);
    const context = () => f.rt.workerActions.run({ action: 'planning_context', date: localDay(new Date(), f.rt.config.timeZone, 7).date }, f.agents.get(reader.workId));
    const before = await context();
    expect(before.plan).toBeNull();
    expect(before.work.find(row => row.id === task.id).progress).toBe('保密报价');
    await f.rt.workspacePreferences.update({ sources: { ...sources, entries: [], defaults: { todo: null, calendar: null } } },
      f.rt.workspaceBinding, (await f.rt.sourcePanel.sources()).configHash);
    expect((await f.repos.workItems.get(task.id)).mandate_state).toBe('active');
    const binding = { workspaceBinding: f.rt.workspaceBinding };
    const work = await f.rt.runHistory.work({ ...binding, workId: task.id });
    const run = await f.rt.workerRuns.inspect({ ...binding, runId: task.active_worker_run_id });
    const archive = await f.rt.runHistory.export({ ...binding, kind: 'work', range: 'all', workId: task.id });
    expect(work.work).toMatchObject({ id: task.id, mandate_state: 'active', title: '受限助理交办' });
    expect(JSON.stringify([work, run, archive])).not.toMatch(restricted);
    expect((await f.rt.runHistory.list({ ...binding, kind: 'work', query: '保密报价' })).total).toBe(0);
    const after = await context();
    expect(after.work.map(row => row.id)).toContain(reader.workId);
    expect(after.work.map(row => row.id)).not.toContain(task.id);
    expect(after.missing.join('')).toContain('无法列出全部交办');
    expect(JSON.stringify(after)).not.toMatch(restricted);
  });

  it('接续回执重放仅保留元数据，撤销整项授权后不能再按编号启动', async () => {
    const { workId, workspaceBinding, call } = await completed();
    const control = { op: 'continue', confirm: true, workId, workspaceBinding, requestId: 'test-plan-control-123',
      instruction: '核对保密报价', expectedRevision: (await f.repos.workItems.get(workId)).revision };
    const first = await f.rt.workControls.change(control);
    expect(first.work).toMatchObject({ id: workId, status: 'running' });
    await f.finishWork(workId);
    const revoke = '撤回核对成果的授权';
    await ownerMessage(f, EVENT_F, revoke);
    const next = await leadTurn(f, 2, EVENT_F);
    const answer = await next.call('pa24_route', { revokes: [{ quote: revoke, workId }] });
    expect(answer.value.revokes[0].outcome).toBe('revoked');
    const repeated = await f.rt.workControls.change(control);
    expect(repeated.repeated).toBe(true);
    const detail = await call('pa24_jobs', { action: 'inspect', workId });
    expect(detail.value.work.mandate_state).toBe('revoked');
    expect(JSON.stringify([first, repeated, detail])).not.toMatch(restricted);
    expect((await call('pa24_jobs', { action: 'continue', workId })).isError).toBe(true);
    expect(f.sent).toHaveLength(1);
  });

  it('绑定微信即使明确写出飞书核对交办编号也不能查看、补充、停止或关联新目标，普通业务交办仍可见', async () => {
    const { lead, workId } = await opened();
    const registered = await f.repos.weixin.register(f.rt.backupWorkspaceId, 'wx-bot', 'wx-owner');
    await f.repos.weixin.sessionReady(registered.generation);
    const binding = await f.repos.weixin.activate(registered.generation, null);
    f.rt.weixin.register([binding]);
    const identity = weixinIdentity(binding), text = '停止 ' + workId;
    const { inserted: [eventId] } = await f.repos.weixin.receive(binding, 'cursor', [{ ...identity, nativeId: '1234', text, replyTo: null, rejection: null }]);
    await f.repos.inbox.mark(eventId, { status: 'admitted', requestId: 'wx-request', targetSession: identity.sessionId });
    const events = [{ type: 'turn/start', data: { turn: 1 } }, { type: 'user/message', data: { id: 'message',
      source: { kind: 'user', rpcId: 'wx-request' }, content: [{ type: 'text', text }] } }];
    const agent = { ...lead, id: identity.sessionId, session: { ...lead.session, id: identity.sessionId, ownEvents: () => events } };
    const jobs = args => executeTool(agent.ctx, { agent, callId: 'wx-' + args.action, name: 'pa24_jobs', arguments: args, signal: new AbortController().signal });
    const list = await jobs({ action: 'list' });
    expect(list.value.items.map(row => row.id)).toEqual(['context-work']);
    for (const action of ['inspect', 'stop', 'continue', 'supplement', 'new-goal']) {
      const refused = await jobs({ action, workId, title: '关联新交办', instruction: '继续' });
      expect(refused.isError).toBe(true);
      expect(JSON.stringify(refused)).toContain('事项不存在');
    }
    expect((await f.repos.workItems.get(workId)).status).toBe('running');
    expect(await f.repos.workControls.history(workId)).toHaveLength(0);
    expect(f.sent).toEqual([]);
  });
});


it('failed private calendar delivery protects parameters and result across panels, pagination, export and replay without an outbox row', async () => {
  f = await routingFixture({ stubLark: true });
  const parent = f.agents.get(await f.rt.openLocalSession());
  const secret = '保密日程和收件人-94f';
  const { workId } = await f.rt.delegate({ worker: 'calendar', title: secret, instruction: secret }, parent);
  const work = await f.repos.workItems.get(workId);
  const runId = work.active_worker_run_id;
  const visibility = { workspaceBinding: f.rt.workspaceBinding };
  await f.repos.workItems.update(workId, { progress: secret, result: secret });
  const query = await f.repos.workerRuns.call(runId, 'pa24_work', { action: 'calendar_query', query: secret });
  await f.repos.workerRuns.callResult(query, 'succeeded', { value: secret, calendarRead: { private: secret } });
  const denied = await f.repos.workerRuns.call(runId, 'send_message', { to: secret, text: secret });
  await f.repos.workerRuns.callResult(denied, 'failed', { dispatch: 'denied', error: secret });
  expect(await f.repos.outbox.hasCalendarResult(workId)).toBe(false);
  const detail = await f.rt.workerRuns.inspect({ ...visibility, runId });
  expect(detail.calls).toEqual(expect.arrayContaining([
    { id: denied, tool: 'send_message', status: 'failed', result: { dispatch: 'denied' } },
  ]));
  const listed = await action(f.rt, { ...visibility, type: 'work.list' }, { runHistory: f.rt.runHistory });
  const history = await f.rt.runHistory.work({ ...visibility, workId });
  const diagnostic = await f.rt.runHistory.diagnostics({ ...visibility, runId });
  const protection = await workVisibility(f.repos, work);
  const replay = projectControlResult(protection, work, 'continue', { work, run: { result: secret } });
  expect(JSON.stringify([detail, listed, history, diagnostic, replay])).not.toContain(secret);
  for (const kind of ['work', 'runs']) {
    const filter = { ...visibility, kind, range: 'all', workId };
    expect((await f.rt.runHistory.list({ ...filter, query: secret })).total).toBe(0);
    expect((await f.rt.runHistory.list({ ...filter, query: '日程查询' })).total).toBe(1);
    expect((await f.rt.runHistory.list({ ...filter, offset: 20 })).rows).toHaveLength(0);
    expect((await f.rt.runHistory.export(filter)).content).not.toContain(secret);
  }
  expect((await f.repos.workerRuns.detail(runId)).calls.find(row => row.id === denied).args.to).toBe(secret);
});


it('missing local material provenance also protects the archived work, its run and searchable fields', async () => {
  f = await routingFixture({ stubLark: true });
  const secret = '原听记录音文字-97b', noteId = 'local-material-missing';
  await f.repos.notes.insertNote({ id: noteId, title: secret, origin: 'qwennote' });
  const parent = await f.rt.openLocalSession();
  const item = await f.repos.workItems.insert({ id: 'pa24-material-missing-provenance', title: secret, role: 'handwriting',
    origin: 'local', parent_session_id: parent, delivery: 'local:' + parent, instruction: JSON.stringify({ noteId, instruction: secret }), status: 'running' });
  const run = await f.repos.workerRuns.beginMaterial(item, f.rt.workspace, 'publish_draft');
  await f.repos.workerRuns.finishMaterial(item.id, secret, { quote: secret });
  const panel = { workspaceBinding: f.rt.workspaceBinding };
  const filter = { ...panel, kind: 'work', range: 'all', workId: item.id };
  const details = [
    await action(f.rt, { ...panel, type: 'work.list' }, { runHistory: f.rt.runHistory }),
    await f.rt.runHistory.work({ ...panel, workId: item.id }),
    await f.rt.workerRuns.inspect({ ...panel, runId: run.id }),
    await f.rt.runHistory.export(filter),
  ];
  expect(details[1].work).toMatchObject({ id: item.id, title: '受限助理交办', result: null });
  expect(JSON.stringify(details)).not.toContain(secret);
  expect((await f.rt.runHistory.list({ ...filter, query: secret })).total).toBe(0);
  expect((await f.repos.workerRuns.detail(run.id)).run.result).toContain(secret);
});

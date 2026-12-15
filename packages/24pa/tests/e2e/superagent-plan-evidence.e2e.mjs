// #364 / #399. Real Loader, native Sessions, Worker dispatch, SQLite and restart.
// Only the model, Feishu and clock are controlled. All evidence comes from real business records.
import { afterEach, expect, it } from 'vitest';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { localDay } from '../../lib/calendar-time.js';
import { nativeInputsOf, readExecutorSample, sessionEvents } from '../helpers/executor-samples.mjs';
import { launchObserver, routingBoot, SOURCES, textOf, toolAnswers } from '../helpers/routing-e2e.mjs';
import { until } from '../helpers/until.mjs';

const cleanup = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });
const ask = '查一下今天采纳的第一项工作，告诉我它只排了时间，还是已经交付';
const follow = '你的判断依据是哪一条记录';
const withdraw = '撤回核对第一项工作的授权';
const action = { action: 'accepted_item_evidence' };
const route = { mode: 'dispatch', leadRequestText: ask, leadReply: '已处理。',
  leadTool: { name: 'pa24_route', input: { items: [{ quote: ask, role: 'calendar', title: '核对采纳首项' }],
    decisions: [{ quote: ask, line: '核对采纳首项的安排与交付依据', read: 'today_first_accepted' }] } },
  workerAction: action, workerReply: '使用本次读取结果' };
const script = (opened, model) => writeFile(opened.scriptPath, JSON.stringify(model));

// The single-item model answers from the latest tool result. In the multi-item scenario the product
// must generate the correct authorized answer even if the model repeats an obsolete one.
function lastResult(body) {
  const last = body.messages.findLast(message => message.role === 'user');
  const result = last.content.findLast(part => part.type === 'tool_result');
  return toolAnswers(typeof result?.content === 'string' ? result.content : JSON.stringify(result?.content))[0];
}
function answerFromResult(body, step) {
  if (step.text !== route.workerReply) return;
  const answer = lastResult(body);
  if (answer?.status === 'rejected') { step.text = answer.reason; return; }
  if (!answer?.ref || !answer?.evidence?.length) { step.text = '依据不足，待核对。'; return; }
  const conclusion = { scheduled: '只排了时间，尚无成果证据', delivered: '已交付', unknown: '依据不足' }[answer.delivery];
  step.text = `${answer.title}（采纳版 ${answer.ref.version}）${conclusion}。依据为${answer.evidence.map(e => e.id).join('、')}。`;
}

// Prepare the daily plan via a local native delegation with the owner's own confirmation in the input.
async function localCall(opened, title, input, delegate = {}) {
  const { host } = opened;
  const { workspaceBinding, workspace } = await host.api('snapshot');
  const instruction = delegate.instruction ?? input.instruction ?? `本次请办理「${title}」。`;
  await script(opened, { mode: 'dispatch', leadRequestText: instruction,
    leadTool: { name: 'pa24_delegate', input: { worker: 'calendar', title, instruction, ...delegate } },
    workerTool: { name: 'pa24_work', input }, workerReply: '已返回操作回执。' });
  await host.remote('session/prompt', { request: { requestId: randomUUID(), sessionId: workspace.localSessionId,
    mode: 'queue', content: [{ type: 'text', text: instruction }] } });
  const state = await host.waitUntil(s => s.work.some(row => row.title === title && !['running', 'queued', 'accepted'].includes(row.status)), { label: title, timeoutMs: 30_000 });
  const work = state.work.find(row => row.title === title && !['running', 'queued', 'accepted'].includes(row.status));
  const detail = await host.api('worker.run', { workspaceBinding, runId: work.active_worker_run_id });
  const call = detail.calls.find(row => row.args.action === input.action);
  expect(call, JSON.stringify({ calls: detail.calls, work })).toBeDefined();
  return { call, work };
}
async function local(opened, title, input, delegate) {
  const { call, work } = await localCall(opened, title, input, delegate);
  expect(call.status, JSON.stringify(call)).toBe('succeeded');
  expect(work.status, JSON.stringify(work)).toBe('completed');
  return call.result.value;
}

function sent(opened, workId, index = 0) {
  return until(() => opened.rows("select * from pa24_outbox where status='sent' and dedup_key like ? order by id", `workitem:${workId}:result%`)[index], '结果回执', opened.host);
}
function decision(opened, event) {
  return opened.rows(`select t.id as triggerId, d.decision_item_id as itemId, d.id as decisionId, d.mandate_id as mandateId, d.work_item_id as workId
    from pa24_trigger_event t join pa24_routing_decision d on d.trigger_id=t.id where t.origin_event_id=? and d.kind='accept'`, event)[0];
}

it('真实交办按原采纳版本查询排期和交付，重启重投不重复，引用原回执仍能核对，撤权后拒绝再读', async () => {
  const timeZone = 'Asia/Shanghai', date = localDay(new Date(), timeZone).date;
  const { fixture, record } = await launchObserver(cleanup);
  const observer = async () => (await readFile(record, 'utf8')).trim().split('\n').map(JSON.parse);
  let gate;
  const opened = await routingBoot(cleanup)({ entry: false, text: ask, config: { sources: SOURCES, timeZone }, script: {},
    extraPlugins: [fixture], env: { PA24_TEST_LAUNCH_LOG: record },
    beforeReply: async (body, step) => {
      if (gate && step.tool?.input?.action === action.action && body.messages.at(-1)?.content?.some(b => b.type === 'tool_result')) {
        gate.ready = true; await gate.go.promise;
      }
      answerFromResult(body, step);
    } });
  const { rows, count, larkState } = opened;
  const task = { guid: 'risk-section', summary: '交付风险章节', status: 'open', tasklists: [{ tasklist_guid: 'tl_test' }],
    members: [{ id: 'ou_test_owner', type: 'user', role: 'assignee' }] };
  await appendFile(larkState + '.tasks.jsonl', JSON.stringify(task) + '\n');
  const calendar = await local(opened, '请为编写风险章节排一小时', { action: 'calendar_create', summary: '编写风险章节',
    start: date + 'T14:00:00+08:00', end: date + 'T15:00:00+08:00' });
  expect(calendar.verification.objectId).toBeTruthy();
  expect(Date.parse(calendar.end) - Date.parse(calendar.start)).toBe(3600000);

  await opened.host.stop({ keepRoot: true });
  await opened.legacyCopy(38);
  await opened.relaunch({ PA24_ROUTER_ENTRY: '1', PA24_TEST_BREAKPOINT: 'A1' });
  expect(rows('select max(version) as n from pa24_schema_migrations')[0].n).toBeGreaterThanOrEqual(39);
  const { workspaceBinding } = await opened.host.api('snapshot');
  const todos = await opened.host.api('action', { type: 'todos.verify', workspaceBinding });
  const todoId = todos.tasks.find(row => row.guid === task.guid).objectId;
  const draft = { id: 'risk', title: '风险章节', outcome: '交付可评审的章节', reason: '评审准备', nextAction: '编写章节', references: [
    { kind: 'calendar', id: calendar.verification.objectId, operationId: calendar.operationId, purpose: 'schedules' },
    { kind: 'todo', id: todoId, purpose: 'fulfills' }] };
  const other = { id: 'other', title: '另一项私密工作', reason: '独立目标', outcome: '核对明细', nextAction: '核对' };
  await local(opened, '为今天提出两项安排', { action: 'daily_plan_save', focusRevision: 0, date, expectedRevision: 0, items: [draft, other] });
  const accepted = await local(opened, '采纳安排', { action: 'daily_plan_confirm', date, expectedRevision: 1, selectedItemIds: [draft.id, other.id],
    instruction: '确认采纳第 1 版的风险章节和另一项私密工作。' });

  await script(opened, route);
  void opened.inject('om_scheduled').catch(() => {});
  await until(() => opened.host.child.signalCode || undefined, '接单后断点', opened.host);
  const first = decision(opened, 'om_scheduled'), workId = first.workId;
  expect(readExecutorSample(rows, workId).runs).toHaveLength(0);
  expect((await observer()).at(-1)).toMatchObject({ type: 'lost', point: 'A1', work: workId });
  const [mandate] = rows('select snapshot from pa24_work_mandate where id=?', first.mandateId).map(row => JSON.parse(row.snapshot));
  const ref = { kind: 'planItem', id: accepted.id, itemId: draft.id, version: accepted.revision, workspaceId: rows('select workspace_id from pa24_ledger_owner')[0].workspace_id };
  expect(mandate.capabilities).toEqual([{ kind: 'pa24', name: action.action, effect: 'read', planScope: 'today_first_accepted', planItem: ref, targets: expect.any(Array) }]);
  expect(mandate.capabilities[0].targets.map(row => row.sourceId)).toEqual(['cal-personal', 'todo-main']);
  const host = await opened.relaunch({ PA24_ROUTER_ENTRY: '1', PA24_TEST_BREAKPOINT: '' });
  await opened.inject('om_scheduled');
  const receipt = await sent(opened, workId);
  expect(textOf(receipt)).toContain('只排了时间');
  expect(textOf(receipt)).toContain(calendar.operationId);
  expect(textOf(receipt)).not.toContain(other.title);
  expect(textOf(receipt)).not.toContain('待办已完成（');
  expect(textOf(receipt)).not.toContain('已交付');
  const scheduled = readExecutorSample(rows, workId);
  expect(scheduled.workItem).toMatchObject({ role: 'calendar', ownerInput: { messages: [{ text: ask }] }, delivery: 'feishu:ou_test_owner' });
  expect(scheduled.runs).toHaveLength(1);
  const frozen = JSON.parse(rows('select snapshot from pa24_worker_run where id=?', scheduled.runs[0].id)[0].snapshot);
  expect(frozen.execution.tools).toEqual(['pa24_work', 'pa24_run']);
  expect(scheduled.nativeInputs).toMatchObject([{ status: 'adopted', adoptedTurn: 1 }]);
  expect(scheduled.launches).toMatchObject([{ status: 'accepted', nativeMessageId: scheduled.nativeInputs[0].nativeMessageId }]);
  expect(count('work_mandate')).toBe(1);
  expect(count('routing_receipt')).toBe(1);
  expect((await observer()).filter(row => row.type === 'start-call' && row.child === workId)).toHaveLength(1);
  expect(rows("select id from pa24_trigger_event where origin_event_id='om_scheduled'")).toEqual([{ id: first.triggerId }]);
  expect(rows("select message_id from pa24_outbox where dedup_key like 'reply:om_scheduled:%' and status='sent'")).toHaveLength(1);

  // The same IDs are readable via the local business interface. It can inspect the chain in detail.
  const binding = (await host.api('snapshot')).workspaceBinding;
  const read = (kind, id, fields = {}) => host.api('action', { type: 'ontology.read', workspaceBinding: binding,
    ref: { workspaceId: ref.workspaceId, kind, id, ...fields } });
  const target = (view, purpose) => view.relations.find(row => row.purpose === purpose)?.target.id;
  const trigger = await read('trigger', first.triggerId);
  expect(trigger.facts).toMatchObject({ text: ask, eventId: 'om_scheduled' });
  expect(target(trigger, 'decision')).toBe(first.decisionId);
  expect(target(trigger, 'acknowledgement')).toBeTruthy();
  const acceptedDecision = await read('decision', first.decisionId);
  expect(acceptedDecision.facts).toMatchObject({ kind: 'accept', itemId: first.itemId });
  expect(target(acceptedDecision, 'work')).toBe(workId);
  expect(target(acceptedDecision, 'granted')).toBe(first.mandateId);
  expect((await read('mandate', first.mandateId)).facts).toMatchObject({ state: 'active', executor: 'calendar',
    capabilities: [{ name: action.action, effect: 'read' }] });
  const work = await read('work', workId);
  expect(work.facts).toMatchObject({ delivery: 'feishu:ou_test_owner', role: 'calendar' });
  expect(target(work, 'executedBy')).toBe(scheduled.runs[0].id);
  const run = await read('workerRun', scheduled.runs[0].id);
  expect(run.evidence.find(e => e.fact === 'hostInput')?.value).toMatchObject({ status: 'adopted', nativeMessageId: scheduled.nativeInputs[0].nativeMessageId });
  expect(target(run, 'delivery')).toBe(String(receipt.id));
  const delivery = await read('delivery', String(receipt.id));
  expect(delivery.evidence.find(e => e.fact === 'channelAccepted')?.value.messageId).toBe(receipt.message_id);
  const operation = await read('operation', calendar.operationId);
  expect(operation.facts.action).toBe('calendar.create');
  expect(operation.evidence.find(e => e.fact === 'platformAccepted')?.value.eventId).toBe(calendar.eventId);
  expect((await read(ref.kind, ref.id, ref)).facts.delivery).toBe('scheduled');

  // Deliberate attempts to read an aggregate or supply a different ID are refused before the permitted call.
  await script(opened, { ...route, workerScripts: [{ includes: follow, steps: [{ action: 'planning_context' }, { ...action, objectId: other.id }, action], reply: route.workerReply }] });
  await opened.say('om_why', follow, { parentMessageId: receipt.message_id });
  const explanation = await sent(opened, workId, 1);
  expect(textOf(explanation)).toContain(calendar.operationId);
  expect(rows('select action from pa24_action_refusal where work_item_id=? order by rowid', workId).map(row => row.action)).toEqual(['planning_context', action.action]);
  const continued = readExecutorSample(rows, workId);
  expect(continued.runs).toHaveLength(2);
  expect(continued.nativeInputs.at(-1)).toMatchObject({ status: 'adopted', kind: 'followup' });
  expect(count('work_mandate')).toBe(1);
  expect(count('routing_decision', "where kind='accept'")).toBe(1);
  expect(continued.results.every(r => r.channel === 'feishu' && r.target === 'ou_test_owner' && !!r.messageId)).toBe(true);

  // Only the explicit statement in the adopted owner message proves delivery of this item.
  const instruction = '确认完成「risk」';
  const review = await local(opened, '复盘已采纳工作', { action: 'daily_review_save', date, expectedRevision: 0, acceptedRevision: ref.version,
    results: [{ itemId: draft.id, status: 'completed', detail: '主人已确认交付', instruction },
      { itemId: other.id, status: 'unknown', detail: '待核对' }] }, { instruction });
  await script(opened, route);
  await opened.inject('om_outcome');
  const second = await until(() => decision(opened, 'om_outcome'), '交付核对交办', host);
  const delivered = await sent(opened, second.workId);
  expect(textOf(delivered)).toContain('已交付');
  expect(textOf(delivered)).toContain(review.id);
  expect(textOf(delivered)).not.toContain(instruction);
  const reviewed = await read(ref.kind, ref.id, ref);
  expect(reviewed.facts.delivery).toBe('delivered');
  expect(reviewed.evidence.find(row => row.fact === 'fulfilled')).toMatchObject({
    source: { kind: 'review', id: review.id, version: review.revision, itemId: draft.id },
    value: { instruction, messageId: expect.any(String) },
  });
  const [newGrant] = rows('select snapshot from pa24_work_mandate where id=?', second.mandateId).map(row => JSON.parse(row.snapshot));
  expect(newGrant.capabilities[0].planItem).toEqual(ref);

  // Change today's first item. The original answer still addresses the same accepted revision.
  await local(opened, '调整采纳安排', { action: 'daily_plan_confirm', date, expectedRevision: accepted.revision, selectedItemIds: [other.id],
    instruction: '改为只采纳另一项私密工作。' });
  gate = { ready: false, go: Promise.withResolvers() };
  await script(opened, { ...route, leadTools: [{ includes: withdraw, tool: { name: 'pa24_route', input: { revokes: [{ quote: withdraw, workId: second.workId }] } } }],
    workerScripts: [{ includes: follow, steps: [action, action], reply: route.workerReply }] });
  await opened.say('om_confirm', follow, { parentMessageId: delivered.message_id });
  try {
    await until(() => gate.ready || undefined, '撤权前的读取回执', host);
    await opened.say('om_withdraw', withdraw);
    await until(() => rows("select id from pa24_routing_decision where kind='revoke' and work_item_id=?", second.workId)[0], '撤权决定', host);
  } finally { gate.go.resolve(); }
  const refused = await sent(opened, second.workId, 1);
  expect(textOf(refused)).toContain('撤回');
  expect((await read('mandate', second.mandateId)).facts.state).toBe('revoked');
  const final = readExecutorSample(rows, second.workId);
  const calls = rows('select status, result from pa24_worker_run_call where run_id=? order by rowid', final.runs.at(-1).id);
  expect(calls.map(row => row.status)).toEqual(['succeeded', 'failed']);
  expect(JSON.parse(calls[0].result).value).toMatchObject({ ref, delivery: 'delivered' });
  expect(JSON.parse(calls[1].result).value).toMatchObject({ status: 'rejected', businessExecuted: false });
  expect(JSON.stringify(calls)).not.toContain(other.title);
  const workers = opened.llm.log.filter(row => row.tools.includes('pa24_work') && row.inputs.some(message => message.content.some(block => block.text?.includes(ask))));
  expect(workers.length).toBeGreaterThan(0);
  for (const request of workers) expect(request.tools.toSorted()).toEqual(['pa24_run', 'pa24_work']);
  expect(count('action_operation')).toBe(1);
  expect((await opened.larkCalls()).filter(row => row.args.slice(0, 3).join('/') === 'calendar/events/create')).toHaveLength(1);
  // Disable the source of the original item. Even the unrevoked work cannot revive under a changed scope.
  const catalog = await host.api('sources', { workspaceBinding: binding });
  catalog.config.entries.find(source => source.id === 'todo-main').enabled = false;
  catalog.config.defaults.todo = null;
  for (const entry of catalog.config.entries) if (entry.domain === 'calendar') entry.enabled = false;
  catalog.config.defaults.calendar = null;
  catalog.config.mappings = [];
  await host.api('action', { type: 'workspace.config-update', workspaceBinding: binding, expectedSourcesHash: catalog.configHash, config: { sources: catalog.config } });
  const afterChange = (await host.api('snapshot')).workspaceBinding;
  const inspect = ref => host.api('action', { type: 'ontology.read', workspaceBinding: afterChange, ref });
  await expect(inspect({ workspaceId: ref.workspaceId, kind: 'operation', id: calendar.operationId })).rejects.toThrow(/来源/);
  await expect(inspect(ref)).rejects.toThrow(/来源/);
  const home = await host.api('home', { workspaceBinding: afterChange });
  expect(JSON.stringify(home.workPlanning)).not.toMatch(/"observation"|"outcomeEvidence"/);
  await opened.say('om_disabled', follow, { parentMessageId: explanation.message_id });
  const denied = await until(() => rows("select * from pa24_outbox where dedup_key='route-rejected:om_disabled' and status='sent'")[0], '来源停用后的接续拒绝', host);
  expect(textOf(denied)).toContain('来源');
  expect(textOf(denied)).not.toContain(draft.title);
  expect(readExecutorSample(rows, workId).runs).toHaveLength(2);
  await host.stop({ keepRoot: true });
  for (const sample of [continued, final]) {
    expect(sample.results).toHaveLength(2);
    for (const input of sample.nativeInputs) expect(nativeInputsOf(sessionEvents(opened.hostRoot, input.sessionId), input.nativeMessageId)).toHaveLength(1);
    for (const result of sample.results) expect((await observer()).filter(row => row.type === 'channel-accepted' && row.key === result.dedupKey)).toHaveLength(1);
  }
  console.log('联合验收', JSON.stringify({ date, model: workers[0].model, personaHash: mandate.execution.personaHash, ref, operation: calendar.operationId, event: calendar.eventId, todoId,
    first, second, answers: [receipt, explanation, delivered, refused, denied].map(textOf), continued, final }));
}, 180_000);

const askAll = '今天最重要的三件事完成了吗';
const routeAll = { ...route, leadRequestText: askAll,
  leadTool: { name: 'pa24_route', input: { items: [{ quote: askAll, role: 'calendar', title: '逐项核对今日重点' }],
    decisions: [{ quote: askAll, line: '仅核对当日已采纳各项及其依据', read: 'today_all_accepted' }] } } };

it('三项重点分别核对排期、待办和纪要，日终验收后跨日重启追问仍限原采纳版，撤权项匿名', async () => {
  const timeZone = 'Asia/Shanghai', date = localDay(new Date(), timeZone).date;
  const savedDocument = Promise.withResolvers(), submit = Promise.withResolvers();
  const opened = await routingBoot(cleanup)({ entry: true, text: askAll, config: { sources: SOURCES, timeZone }, script: {},
    beforeReply: async body => {
      // Hold only the memo Worker's final model response. The document already exists, the result is not yet submitted.
      const answer = lastResult(body);
      if (answer?.minutesId) { savedDocument.resolve(answer); await submit.promise; }
    } });
  const { rows, count, binding, larkState } = opened;
  const { workspaceId } = await opened.host.api('action', { type: 'ontology.catalog', workspaceBinding: binding });
  const read = async ref => opened.host.api('action', { type: 'ontology.read', ref: { workspaceId, ...ref },
    workspaceBinding: (await opened.host.api('snapshot')).workspaceBinding });
  const task = { guid: 'customer-copy', summary: '交付客户初稿', status: 'completed', tasklists: [{ tasklist_guid: 'tl_test' }],
    members: [{ id: 'ou_test_owner', type: 'user', role: 'assignee' }] };
  await appendFile(larkState + '.tasks.jsonl', JSON.stringify(task) + '\n');
  const todos = await opened.host.api('action', { type: 'todos.verify', workspaceBinding: binding });
  const todoId = todos.tasks.find(row => row.guid === task.guid).objectId;
  const calendar = await local(opened, '请为评估预算排一小时', { action: 'calendar_create', summary: '评估预算',
    start: date + 'T14:00:00+08:00', end: date + 'T15:00:00+08:00' });
  const focus = { id: 'launch', title: '产品发布', outcome: '客户通过发布评审' };
  await local(opened, '确定近期重点', { action: 'focus_update', expectedRevision: 0, focuses: [focus],
    instruction: '确认近期重点是产品发布，完成标准为客户通过发布评审。' });
  const completionCriteria = '提交评审纪要并由主人验收';
  const minutes = local(opened, '保存发布评审纪要', { action: 'minutes_build', topic: '发布评审',
    content: '内部议价底线只存入纪要。', candidates: [] },
    { worker: 'memo', completionCriteria, acceptanceRequired: true, instruction: '请保存发布评审纪要，交给我验收。' });

  let document, accepted, refs, items;
  try {
    const { minutesId } = await Promise.race([savedDocument.promise, minutes]);
    [document] = rows(`select m.work_item_id as workId, m.id as operationId, m.doc_revision as revision, m.doc_id as docId, a.receipt
      from pa24_minutes n join pa24_memo m on n.memo_id=m.id and n.work_item_id=m.work_item_id
      join pa24_action_operation a on a.work_item_id=m.work_item_id and a.id=m.id
      where n.id=? and a.action='memo.save_doc' and a.status='succeeded'`, minutesId);
    expect(JSON.parse(document.receipt)).toMatchObject({ demo: false, memoId: document.operationId, docId: document.docId, revision: document.revision });
    expect(readExecutorSample(rows, document.workId).workItem.status).toBe('running');
    items = [
      { id: 'budget', title: '预算评估', outcome: '列出各方案预算差异', reason: '评审准备', nextAction: '比较报价', focusId: focus.id,
        references: [{ kind: 'calendar', id: calendar.verification.objectId, operationId: calendar.operationId, purpose: 'schedules' },
          { kind: 'work', id: document.workId, purpose: 'context' }] },
      { id: 'copy', title: '客户初稿', outcome: '向客户交付初稿', reason: '客户核对', nextAction: '提交初稿',
        references: [{ kind: 'todo', id: todoId, purpose: 'fulfills' }] },
      { id: 'minutes', title: '评审纪要', outcome: completionCriteria, reason: '确认决议', nextAction: '提交纪要',
        references: [{ kind: 'work', id: document.workId, purpose: 'fulfills' }] },
    ];
    await local(opened, '建议三项重点', { action: 'daily_plan_save', focusRevision: 1, date, expectedRevision: 0, items });
    accepted = await local(opened, '采纳全部三项', { action: 'daily_plan_confirm', date, expectedRevision: 1,
      selectedItemIds: ['minutes', 'copy', 'budget'], instruction: '按建议的顺序采纳预算评估、客户初稿和评审纪要三项。' });
    expect(accepted).toMatchObject({ id: `day:${timeZone}:${date}`, revision: 2 });
    refs = items.map(item => ({ workspaceId, kind: 'planItem', id: accepted.id, version: accepted.revision, itemId: item.id }));
    const budget = await read(refs[0]);
    const focusRef = budget.relations.find(row => row.purpose === 'focus').target;
    expect(focusRef).toMatchObject({ kind: 'focus', version: 1, itemId: focus.id });
    expect((await read(focusRef)).facts.items).toMatchObject([focus]);
    expect(budget.facts.delivery).toBe('scheduled');
    expect(budget.evidence.some(row => row.fact === 'document')).toBe(false);
    const draft = await read(refs[2]);
    expect(draft.facts.delivery).toBe('produced');
    expect(draft.evidence.find(e => e.fact === 'document')).toMatchObject({ source: { kind: 'operation', id: document.operationId }, value: { revision: document.revision } });
    expect(draft.evidence.some(e => ['submitted', 'acceptedResult', 'fulfilled'].includes(e.fact))).toBe(false);
  } finally {
    submit.resolve();
    await minutes;
  }
  const inspect = async () => (await opened.host.api('work.inspect', { workspaceBinding: binding, workId: document.workId })).work;
  const pending = await inspect(), runId = pending.active_worker_run_id;
  expect(pending).toMatchObject({ status: 'completed', acceptance_status: 'pending', completion_criteria: completionCriteria });
  const reviewInput = (expectedRevision, status, detail) => ({
    action: 'daily_review_save', date, expectedRevision, acceptedRevision: accepted.revision,
    results: [{ itemId: 'budget', status: 'unknown', detail: '仅核实留出时间' },
      { itemId: 'copy', status: 'unknown', detail: '待办已勾选，交付待核对' }, { itemId: 'minutes', status, detail }],
    adjustments: ['明天先核实客户初稿的交付情况'],
  });
  const review = (revision, status, detail) => local(opened, `日终核对第${revision + 1}次`, reviewInput(revision, status, detail));
  const premature = reviewInput(0, 'unknown', '已提交，待主人验收');
  premature.results[1] = { itemId: 'copy', status: 'completed', detail: '仅凭待办勾选认定完成' };
  const refused = await localCall(opened, '核对客户初稿完成依据', premature);
  expect(refused.call.status).not.toBe('succeeded');
  expect(JSON.stringify(refused.call.result)).toContain('成果证据');
  expect((await opened.host.api('home', { workspaceBinding: binding })).workPlanning.review).toBeNull();
  const submitted = await review(0, 'unknown', '已提交，待主人验收');
  expect(JSON.stringify(submitted)).not.toMatch(/"observation"|"outcomeEvidence"/);
  const readReview = revision => read({ kind: 'review', id: submitted.id, version: revision });
  const previous = await readReview(1);
  expect(previous.facts).toMatchObject({ date, timeZone, acceptedRevision: 2, results: [
    { itemId: 'budget', delivery: 'scheduled' }, { itemId: 'copy', delivery: 'unknown' }, { itemId: 'minutes', delivery: 'produced' },
  ] });
  expect(previous.evidence.find(e => e.fact === 'submitted')).toMatchObject({ source: { kind: 'workerRun', id: runId } });
  expect(previous.evidence.some(e => e.fact === 'acceptedResult')).toBe(false);
  await script(opened, routeAll);
  await opened.inject('om_all');
  const first = await until(() => decision(opened, 'om_all'), '核对采纳的三项', opened.host);
  const receipt = await sent(opened, first.workId);
  const mandate = JSON.parse(rows('select snapshot from pa24_work_mandate where id=?', first.mandateId)[0].snapshot);
  expect(mandate.capabilities).toMatchObject([{ kind: 'pa24', name: action.action, effect: 'read', planScope: 'today_all_accepted',
    planItems: refs.map(ref => ({ ref, targets: expect.any(Array) })) }]);
  expect(mandate.capabilities[0].planItems.map(item => item.targets.map(row => row.sourceId))).toEqual([['cal-personal'], ['todo-main'], []]);
  const replyItems = () => {
    const { activeRunId } = readExecutorSample(rows, first.workId);
    const [call] = rows('select status, result from pa24_worker_run_call where run_id=?', activeRunId);
    expect(call.status, call.result).toBe('succeeded');
    return JSON.parse(call.result).value.items;
  };
  const initial = replyItems();
  expect(initial).toMatchObject(items.map(({ title, outcome }, i) => ({ title, outcome, ref: refs[i],
    delivery: ['scheduled', 'unknown', 'produced'][i], gaps: expect.any(Array) })));
  expect(initial[0].evidence.some(e => e.fact === 'scheduled' && e.id === calendar.operationId)).toBe(true);
  expect(JSON.stringify(initial[0])).not.toContain(document.workId);
  expect(initial[1].evidence.find(e => e.fact === 'todoStatus')).toMatchObject({ id: todoId, status: 'completed' });
  expect(initial[1].gaps.join('')).toMatch(/成果|交付/);
  expect(initial[2].evidence.find(e => e.fact === 'document')).toMatchObject({ id: document.operationId, revision: document.revision });
  expect(initial[2].evidence.find(e => e.fact === 'submitted')).toMatchObject({ id: runId });
  expect(initial[2].gaps.join('')).toContain('验收');
  expect(textOf(receipt)).toMatch(/预算评估.*只排了时间.*\n.*客户初稿.*依据不足.*待办已完成.*\n.*评审纪要.*已形成成果.*提交记录/);
  expect(textOf(receipt)).not.toContain('验收记录');
  for (const id of [calendar.operationId, todoId, document.operationId, runId]) expect(textOf(receipt)).not.toContain(id);

  const control = (work, op, instruction) => ({ type: 'work.change', workspaceBinding: binding, workId: work.id, op, instruction,
    requestId: randomUUID(), expectedRevision: work.revision, confirm: true });
  await opened.host.api('action', control(pending, 'return', '请核对纪要中的评审决定'));
  const returned = await inspect();
  expect(returned.acceptance_status).toBe('returned');
  await review(1, 'unknown', '纪要已退回核对');
  const returnedReview = await readReview(2);
  expect(returnedReview.facts.results[2].delivery).toBe('produced');
  expect(returnedReview.evidence.some(e => e.fact === 'acceptedResult')).toBe(false);
  const accept = control(returned, 'accept', '已人工核对内部议价底线及全部评审决定');
  const acceptedResult = await opened.host.api('action', accept);
  expect((await opened.host.api('action', accept)).work.revision).toBe(acceptedResult.work.revision);
  expect(acceptedResult.work.acceptance_status).toBe('accepted');
  await review(2, 'completed', '纪要已提交并验收');
  const completed = await readReview(3);
  expect(completed.facts).toMatchObject({ acceptedRevision: accepted.revision, results: [
    { itemId: 'budget', delivery: 'scheduled' }, { itemId: 'copy', delivery: 'unknown' },
    { itemId: 'minutes', delivery: 'delivered', detail: '纪要已提交并验收' },
  ], adjustments: ['明天先核实客户初稿的交付情况'] });
  expect(completed.evidence.find(e => e.fact === 'acceptedResult')).toMatchObject({
    source: { kind: 'work', id: document.workId }, value: { itemId: 'minutes', requestId: accept.requestId, runId, revision: acceptedResult.work.revision },
  });
  expect(await readReview(1)).toEqual(previous);
  expect(await readReview(2)).toEqual(returnedReview);
  const revised = await local(opened, '重新采纳一项', { action: 'daily_plan_confirm', date, expectedRevision: 2,
    selectedItemIds: ['budget'], instruction: '调整为只采纳预算评估。' });
  expect(revised.revision).toBe(3);
  const stale = await localCall(opened, '按过期版本采纳', { action: 'daily_plan_confirm', date, expectedRevision: 2,
    selectedItemIds: ['minutes'], instruction: '采纳第 2 版的评审纪要。' });
  expect(stale.call.status).not.toBe('succeeded');
  expect(JSON.stringify(stale.call.result)).toContain('版本');

  // The next process starts a day later. The original event and all business rows remain untouched.
  await opened.host.stop({ keepRoot: true });
  const clock = larkState + '.clock.json';
  await writeFile(clock, JSON.stringify({ offsetMs: 86400000 }));
  const host = await opened.relaunch({ PA24_TEST_CLOCK_FILE: clock, NODE_OPTIONS: `--import=${resolve('tests/helpers/clock-boundary.mjs')}` });
  let { workspaceBinding } = await host.api('snapshot');
  const tomorrow = (await host.api('home', { workspaceBinding })).workPlanning;
  expect(tomorrow.date).toBe(localDay(date, timeZone, 1).date);
  expect(tomorrow.plan).toBeNull();
  expect((await read({ kind: 'acceptedPlan', id: accepted.id })).facts.selectedItemIds).toEqual(['budget']);
  // The message's original day and time zone survive a new workspace preference.
  await host.api('action', { type: 'workspace.config-update', workspaceBinding, config: { timeZone: 'Asia/Tokyo' } });
  workspaceBinding = (await host.api('snapshot')).workspaceBinding;
  expect((await host.api('home', { workspaceBinding })).workPlanning.timeZone).toBe('Asia/Tokyo');
  await script(opened, routeAll);
  await opened.inject('om_all');
  await opened.say('om_all_followup', '逐项说明你当时判断的依据', { parentMessageId: receipt.message_id });
  const explanation = await sent(opened, first.workId, 1);
  const after = replyItems();
  expect(after.map(item => item.ref)).toEqual(refs);
  expect(after.map(item => item.delivery)).toEqual(completed.facts.results.map(item => item.delivery));
  expect(after[2].evidence.find(e => e.fact === 'acceptedResult')).toMatchObject({ id: document.workId, requestId: accept.requestId, runId,
    revision: acceptedResult.work.revision, observedAt: expect.any(String) });
  for (const id of [calendar.operationId, todoId, document.operationId, runId, accept.requestId]) expect(textOf(explanation)).toContain(id);
  expect(textOf(explanation)).toContain('评审纪要（采纳版 2）已交付');
  expect(JSON.stringify([after, textOf(explanation)])).not.toMatch(/内部议价底线|明天先核实|docstub|docUrl|contentHash/);

  const catalog = await host.api('sources', { workspaceBinding });
  catalog.config.entries.find(source => source.id === 'todo-main').enabled = false;
  catalog.config.defaults.todo = null;
  await host.api('action', { type: 'workspace.config-update', workspaceBinding, expectedSourcesHash: catalog.configHash,
    config: { sources: catalog.config } });
  await expect(read(refs[1])).rejects.toThrow(/来源/);
  await expect(readReview(3)).rejects.toThrow(/来源/);
  const dashboard = await host.api('snapshot');
  const prior = dashboard.work.find(row => row.id === first.workId);
  const list = await host.api('action', { type: 'work.list', workspaceBinding: dashboard.workspaceBinding });
  expect(list.items.find(row => row.id === first.workId)).toEqual(prior);
  const queued = dashboard.outbox.find(row => row.id === explanation.id);
  expect(prior).toMatchObject({ result: null });
  expect(queued).toMatchObject({ status: 'sent' });
  for (const value of [todoId, task.guid, items[1].title, items[1].outcome])
    expect(JSON.stringify([prior, queued])).not.toContain(value);
  // A model may repeat facts from earlier turns. Only the still-authorized evidence can be sent.
  await script(opened, { ...routeAll, workerReply: `照抄上次回答：${textOf(explanation)}` });
  await opened.say('om_all_restricted', follow, { parentMessageId: explanation.message_id });
  const restricted = await sent(opened, first.workId, 2);
  const visible = replyItems();
  expect(visible).toEqual([after[0], { unavailable: true }, after[2]]);
  expect(textOf(restricted)).toContain('该项已不可查');
  expect(textOf(restricted)).toContain(calendar.operationId);
  expect(textOf(restricted)).toContain(accept.requestId);
  for (const value of [todoId, task.guid, items[1].title, items[1].outcome]) expect(textOf(restricted)).not.toContain(value);
  const sample = readExecutorSample(rows, first.workId);
  expect(count('routing_decision', "where kind='accept'")).toBe(1);
  expect(sample.nativeInputs.map(row => row.kind)).toEqual(['start', 'followup', 'followup']);
  expect(sample.results.every(result => result.channel === 'feishu' && result.target === 'ou_test_owner' && result.status === 'sent')).toBe(true);
  expect(rows('select action from pa24_action_operation order by action').map(row => row.action)).toEqual(['calendar.create', 'memo.save_doc', 'minutes.generate']);
  const calls = (await opened.larkCalls()).map(row => row.args.slice(0, 3).join('/'));
  expect(calls.filter(command => /\/(?:\+?create|patch|delete|\+update|\+complete|\+assign|add)(?:\/|$)/.test(command)))
    .toEqual(['calendar/events/create', expect.stringMatching(/^docs\/\+create\//)]);
  console.log('三项重点核对', JSON.stringify({ date, timeZone, first, refs, calendar: calendar.operationId, todoId,
    document: document.operationId, runId, acceptance: accept.requestId, review: completed.ref, answers: [receipt, explanation, restricted].map(textOf) }));
}, 180_000);

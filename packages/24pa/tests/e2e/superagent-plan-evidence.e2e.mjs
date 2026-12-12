// #364. Real Loader, two native entry Sessions, real Worker dispatch, a copied SQLite ledger and a hard exit.
// Only the model and Feishu are controlled. The model sees the same evidence as the Worker, never test data.
import { afterEach, expect, it } from 'vitest';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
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

// Derive every answer from the *last* tool result in the request. A hard-coded positive reply would hide
// failures of the actual business read or the role checks. Never use the expected outcome or fixture IDs here.
function answerFromResult(body, step) {
  if (step.text !== route.workerReply) return;
  const last = body.messages.findLast(message => message.role === 'user');
  const result = last.content.findLast(part => part.type === 'tool_result');
  const [answer] = toolAnswers(typeof result?.content === 'string' ? result.content : JSON.stringify(result?.content));
  if (answer?.status === 'rejected') { step.text = answer.reason; return; }
  if (!answer?.ref || !answer?.evidence?.length) { step.text = '依据不足，待核对。'; return; }
  const conclusion = { scheduled: '只排了时间，尚无成果证据', delivered: '已交付', unknown: '依据不足' }[answer.delivery];
  step.text = `${answer.title}（采纳版 ${answer.ref.version}）${conclusion}。依据为${answer.evidence.map(e => e.id).join('、')}。`;
}

// Prepare the daily plan via a local native delegation with the owner's own confirmation in the input.
async function local(opened, title, input) {
  const { host } = opened;
  const { workspaceBinding, workspace } = await host.api('snapshot');
  const instruction = input.instruction ?? `本次请办理「${title}」。`;
  await script(opened, { mode: 'dispatch', leadRequestText: instruction,
    leadTool: { name: 'pa24_delegate', input: { worker: 'calendar', title, instruction } },
    workerTool: { name: 'pa24_work', input }, workerReply: '已返回操作回执。' });
  await host.remote('session/prompt', { request: { requestId: randomUUID(), sessionId: workspace.localSessionId,
    mode: 'queue', content: [{ type: 'text', text: instruction }] } });
  const state = await host.waitUntil(s => s.work.some(row => row.title === title && !['running', 'queued', 'accepted'].includes(row.status)), { label: title, timeoutMs: 30_000 });
  const work = state.work.find(row => row.title === title && !['running', 'queued', 'accepted'].includes(row.status));
  const detail = await host.api('worker.run', { workspaceBinding, runId: work.active_worker_run_id });
  const call = detail.calls.find(row => row.args.action === input.action);
  expect(call?.status, JSON.stringify({ calls: detail.calls, work })).toBe('succeeded');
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
  expect(mandate.capabilities).toEqual([{ kind: 'pa24', name: action.action, effect: 'read', planItem: ref, targets: expect.any(Array) }]);
  expect(mandate.capabilities[0].targets.map(row => row.sourceId)).toEqual(['cal-personal', 'todo-main']);
  const host = await opened.relaunch({ PA24_ROUTER_ENTRY: '1', PA24_TEST_BREAKPOINT: '' });
  await opened.inject('om_scheduled');
  const receipt = await sent(opened, workId);
  expect(textOf(receipt)).toContain('只排了时间');
  expect(textOf(receipt)).toContain(calendar.operationId);
  expect(textOf(receipt)).not.toContain(todoId);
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

  // A real review verifies the task. Recording a change in the platform fixture alone is not a review.
  await appendFile(larkState + '.tasks.jsonl', JSON.stringify({ ...task, status: 'completed' }) + '\n');
  await local(opened, '复盘已采纳工作', { action: 'daily_review_save', date, expectedRevision: 0, acceptedRevision: ref.version,
    results: [{ itemId: draft.id, status: 'completed', detail: '已核验原待办完成' }, { itemId: other.id, status: 'unknown', detail: '待核对' }] });
  await script(opened, route);
  await opened.inject('om_outcome');
  const second = await until(() => decision(opened, 'om_outcome'), '交付核对交办', host);
  const delivered = await sent(opened, second.workId);
  expect(textOf(delivered)).toContain('已交付');
  expect(textOf(delivered)).toContain(todoId);
  const reviewed = await read(ref.kind, ref.id, ref);
  expect(reviewed.facts.delivery).toBe('delivered');
  expect(reviewed.evidence.find(row => row.fact === 'fulfilled')?.source.id).toBe(todoId);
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

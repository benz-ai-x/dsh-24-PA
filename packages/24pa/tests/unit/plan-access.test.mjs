import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { TaskPlanAccess, planAuthorizationFingerprint } from '../../lib/task-plan-access.js';
import { assertPlanRun } from '../../lib/plan-run-access.js';
import { TaskPlanEngine, openPlanContinuation } from '../../lib/task-plan-engine.js';
import { taskPlanDraft } from '../../lib/task-plan.js';
import { SkillRuns } from '../../lib/skill-runs.js';
import { SourceRegistry, unknownCapabilities } from '../../lib/source-registry.js';
import { OperationReceipts } from '../../lib/operation-receipts.js';
import { ExternalOperations } from '../../lib/external-operations.js';
import { SourceCalendarWrites } from '../../lib/source-calendar-writes.js';
import { SourceTodoWrites } from '../../lib/source-todo-writes.js';
import { SourceCalendar } from '../../lib/source-calendar.js';
import { SourceTodo } from '../../lib/source-todo.js';
import { captureBusinessReads } from '../../lib/business-read-scope.js';
import { relayMessage } from '../helpers/relay.mjs';
import { LEDGER, managedSkill } from '../helpers/superagent-dispatch.mjs';

let db, repos, registry, config, access, primary, connection, owner, check, runs;
const source = (id, domain = 'calendar') => ({ id, domain, platform: 'feishu', name: id, purpose: 'personal',
  ownerId: LEDGER.ownerOpenId, resourceKind: domain === 'calendar' ? 'calendar' : 'tasklist',
  resourceId: id === 'A' ? 'primary' : id, filter: 'all', access: 'readwrite', enabled: true });
const gate = (_, work) => work();
beforeEach(async () => {
  db = new SqliteDb(':memory:');
  await db.migrate(LEDGER); repos = createRepos(db);
  config = { timeZone: 'Asia/Shanghai', sources: { version: 1, entries: [source('A'), source('B'), source('todos', 'todo')],
    defaults: { calendar: 'A', todo: 'todos' }, mappings: [], meetingDurationMinutes: 60 } };
  primary = 'cal-1'; connection = 'first'; owner = LEDGER.ownerOpenId;
  check = vi.fn(async row => ({ state: 'verified', checkedAt: new Date().toISOString(),
    identity: { platform: 'feishu', ownerId: owner, authority: 'app:original' },
    resource: { kind: row.resourceKind, id: row.resourceId === 'primary' ? primary : row.resourceId },
    capabilities: { ...unknownCapabilities(), read: 'allowed', create: 'allowed' }, message: '已核验' }));
  registry = new SourceRegistry({ config: () => config, repo: () => repos.sources, gate, connectionHash: () => connection, probe: check });
  await registry.synchronize();
  access = new TaskPlanAccess({ sources: registry, readSources: () => config.sources.entries, owner: async () => { throw Error('未选择投递'); } });
});
afterEach(async () => { runs?.dispose(); await db.close(); });

const grant = (...actions) => access.authorize({ selectors: {}, delivery: { channel: 'none' } }, {
  id: 'managed:calendar', name: 'calendar', versionId: 'v1', packageHash: 'same', tools: ['pa24_work'],
  contract: { mode: 'business', actions }, resources: ['SKILL.md'],
}, null);
async function captured(authorization, work) {
  let scope;
  const result = await captureBusinessReads(work, async value => { scope = value; }, access.readLimit(authorization));
  return { result, scope };
}
const range = { from: '2026-12-13T01:00:00.000Z', to: '2026-12-13T03:00:00.000Z' };
function readers(domain, read, projection = repos.sourceProjection) {
  const deps = { config: () => config, registry, projection: () => projection, read, gate,
    localTasks: async () => [], relations: async () => [] };
  const service = domain === 'calendar' ? new SourceCalendar(deps) : new SourceTodo(deps);
  return (id, refresh = true) => service.query({ ...(domain === 'calendar' ? range : {}), ...(id ? { sourceId: id } : {}) }, refresh);
}

it('只读授权覆盖全部已登记的相关来源，默认写入目标改变不影响旧计划，新增来源不自动开放', async () => {
  const authorization = await grant('calendar_query', 'calendar_create');
  expect(authorization.targets.map(row => row.target.sourceId)).toEqual(['A']);
  expect(authorization.readTargets.map(target => target.sourceId)).toEqual(['A', 'B']);
  const copy = structuredClone(authorization);
  copy.checkedAt = copy.targets[0].target.checkedAt = copy.readTargets[0].checkedAt = 'later';
  expect(planAuthorizationFingerprint(copy)).toBe(planAuthorizationFingerprint(authorization));
  copy.readTargets[0].resource.id = 'another';
  expect(planAuthorizationFingerprint(copy)).not.toBe(planAuthorizationFingerprint(authorization));
  config.sources.defaults.calendar = 'B';
  config.sources.entries.push(source('C')); await registry.synchronize();
  expect(await access.action(authorization, 'calendar_create', {})).toMatchObject({ sourceId: 'A' });
  const read = vi.fn(async (_, query) => ({ query, state: 'complete', observedAt: new Date(), items: [] }));
  const query = readers('calendar', read);
  const { result, scope } = await captured(authorization, () => query('B'));
  expect(result).toMatchObject({ total: 0, fresh: true, complete: true });
  expect(scope.targets.map(target => target.sourceId)).toEqual(['B']);
  const denied = await captured(authorization, () => query('C'));
  expect(denied.result).toMatchObject({ total: null, fresh: false, sources: [{ state: 'failed', reason: expect.stringContaining('已确认') }] });
  expect(denied.scope).toMatchObject({ complete: false, targets: [] });
  expect(read).toHaveBeenCalledTimes(1);
  expect(check.mock.calls.some(([row]) => row.id === 'C')).toBe(false);
  config.sources.entries.find(source => source.id === 'C').enabled = false; await registry.synchronize();
  const all = await captured(authorization, () => query());
  expect(all.scope.complete).toBe(true);
  expect(all.scope.targets.map(target => target.sourceId)).toEqual(['A', 'B']);
});

it('计划列举日程登记无需平台探测，不能借该动作读取实际日程或扩大到第三方分派', async () => {
  const authorization = await grant('calendar_sources');
  expect(authorization.targets).toEqual([]);
  expect(authorization.readTargets).toBeUndefined();
  await access.verifyForRun(authorization);
  const request = { action: 'calendar_sources' };
  await expect(access.action(authorization, request.action, request)).resolves.toEqual(request);
  await expect(access.action(authorization, 'calendar_query', range)).rejects.toThrow(/授权/);
  await expect(grant('task_assign')).rejects.toThrow(/固定授权目标/);
  expect(check).not.toHaveBeenCalled();
});

it('日程修改和原生提醒分别核验能力，原计划不改投新默认日历', async () => {
  const probe = check.getMockImplementation();
  let reminders = 'denied';
  check.mockImplementation(async source => {
    const evidence = await probe(source);
    return { ...evidence, capabilities: { ...evidence.capabilities, update: 'allowed', reminders } };
  });
  const event = { eventId: 'native-event' };
  const updating = await grant('calendar_update');
  expect(updating.targets).toEqual([{ capability: 'update', target: expect.objectContaining({ sourceId: 'A' }) }]);
  await expect(grant('calendar_reminders')).rejects.toThrow(/reminders/);
  reminders = 'allowed';
  const notifying = await grant('calendar_reminders');
  expect(notifying.targets).toEqual([{ capability: 'reminders', target: expect.objectContaining({ sourceId: 'A' }) }]);
  config.sources.defaults.calendar = 'B';
  const request = { ...event, reminderMinutes: [15] };
  await expect(access.action(notifying, 'calendar_reminders', request)).resolves.toMatchObject({
    ...request, sourceId: 'A', channel: 'feishu', _sourceTarget: { resource: { id: 'cal-1' } },
  });
  await expect(access.action(notifying, 'calendar_reminders', { ...request, sourceId: 'B' })).rejects.toThrow(/固定授权/);
  reminders = 'denied';
  await expect(access.action(notifying, 'calendar_reminders', request)).rejects.toThrow(/reminders/);
  await expect(access.action(updating, 'calendar_update', event)).resolves.toMatchObject({ ...event, sourceId: 'A' });
  expect(check.mock.calls.every(([source]) => source.id === 'A')).toBe(true);
});

it.each(['calendar', 'todo'])('%s 来源故障、部分读取、撤权不泄露旧缓存，完整空结果可核实', async domain => {
  const calendar = domain === 'calendar', id = calendar ? 'A' : 'todos';
  const authorization = await grant(calendar ? 'calendar_query' : 'task_list');
  const item = (nativeId, summary) => ({ nativeId, active: true,
    locator: calendar ? { eventId: nativeId, calendarId: primary } : { guid: nativeId },
    startTime: calendar ? new Date(range.from) : null, endTime: calendar ? new Date(range.to) : null,
    roles: { complete: true, values: [] }, capabilities: {}, body: { summary, status: 'open' } });
  const observedAt = new Date();
  const read = vi.fn().mockImplementationOnce(async () => ({ query: calendar ? range : { from: null, to: null },
    state: 'complete', observedAt, items: [item('old', '旧正文')] }));
  const query = readers(domain, read), perform = () => captured(authorization, () => query(id));
  expect((await perform()).result).toMatchObject({ total: 1, fresh: true });
  // Another successful scan can remove an object between observation and cache lookup.
  const rival = readers(domain, async () => ({ query: calendar ? range : { from: null, to: null },
    state: 'complete', observedAt, items: [item('old', '旧正文')] }), {
    observe: async () => {},
    cached: async (...args) => ({ ...await repos.sourceProjection.cached(...args), items: [] }),
  });
  const changed = await captured(authorization, () => rival(id));
  expect(changed.result).toMatchObject({ fresh: false, total: null, complete: false, count: 0 });
  expect(changed.scope.complete).toBe(false);
  for (const state of ['throw', 'failed', 'partial']) {
    read.mockImplementationOnce(async () => {
      if (state === 'throw') throw Error('来源不可用');
      return { query: calendar ? range : { from: null, to: null }, state, observedAt, reason: '范围不完整',
        items: state === 'partial' ? [item('new', '本次所见')] : [] };
    });
    const { result, scope } = await perform();
    expect(result).toMatchObject({ fresh: false, total: null, complete: false, count: state === 'partial' ? 1 : 0 });
    expect(JSON.stringify(result)).not.toContain('旧正文');
    expect(scope.complete).toBe(false);
    expect(scope.targets.map(target => target.sourceId)).toEqual(state === 'partial' ? [id] : []);
  }
  expect(JSON.stringify(await query(id, false))).toContain('旧正文');
  owner = 'another-owner';
  const denied = await perform();
  expect(denied.result.sources[0].state).toBe('failed');
  expect(JSON.stringify(denied.result)).not.toMatch(/旧正文|本次所见/);
  expect(denied.scope).toMatchObject({ complete: false, targets: [] });
  owner = LEDGER.ownerOpenId;
  read.mockResolvedValueOnce({ query: calendar ? range : { from: null, to: null }, state: 'complete', observedAt, items: [] });
  expect((await perform()).result).toMatchObject({ total: 0, complete: true, fresh: true });
});

it('原授权核对真实资源、身份与登记代次，既有授权缺失的字段不从新默认补造', async () => {
  const authorization = await grant('calendar_query');
  const old = structuredClone(authorization); delete old.readTargets;
  const configOfPlan = { selectors: {}, delivery: { channel: 'none' } };
  await expect(access.authorize(configOfPlan, old.skill, old)).rejects.toThrow(/读取范围/);
  expect(old).not.toHaveProperty('readTargets');
  connection = 'other';
  await expect(access.verifyForRun(authorization)).rejects.toThrow(/接入配置/);
  await expect(access.verifyReadScope({ version: 1, complete: true, targets: authorization.readTargets })).rejects.toThrow(/接入配置/);
  connection = 'first'; primary = 'cal-2';
  await expect(access.verifyForRun(authorization)).rejects.toThrow(/资源已改变/);
  await expect(access.verifyForRun(old, { version: 1, complete: true, targets: authorization.readTargets })).rejects.toThrow(/资源已改变/);
  primary = 'cal-1'; config.sources.entries.shift(); await registry.synchronize();
  config.sources.entries.unshift(source('A')); await registry.synchronize();
  await expect(access.verifyForRun(authorization)).rejects.toThrow(/重新登记/);
});

it('旧任务缺少读取许可时，历史读取、原写入和新增登记都不能放宽范围', async () => {
  config.sources.entries = [source('A')];
  await registry.synchronize();
  const { readTargets, ...old } = await grant('calendar_query');
  const writer = await grant('calendar_create');
  expect(writer).not.toHaveProperty('readTargets');
  const prior = { version: 1, complete: true, targets: readTargets };
  config.sources.entries.push(source('B'));
  await registry.synchronize();
  await expect(access.verifyForRun(old, prior)).rejects.toThrow(/读取范围/);
  await access.verifyForRun(writer);
  const read = vi.fn(async (_, query) => ({ query, state: 'complete', observedAt: new Date(), items: [] }));
  const query = readers('calendar', read);
  for (const authorization of [old, writer]) {
    const denied = await captured(authorization, () => query('B'));
    expect(denied.result).toMatchObject({ total: null, fresh: false, sources: [{ state: 'failed', reason: expect.stringContaining('已确认') }] });
    expect(denied.scope).toMatchObject({ complete: false, targets: [] });
  }
  expect(check.mock.calls.some(([row]) => row.id === 'B')).toBe(false);
  expect(read).not.toHaveBeenCalled();
  expect((await captured(writer, () => query('A'))).scope.targets.map(t => t.sourceId)).toEqual(['A']);
  const renewed = await grant('calendar_query');
  expect((await captured(renewed, () => query('B'))).scope.targets.map(t => t.sourceId)).toEqual(['B']);
});

it('计划摘要只报告有原凭据的本地待办，日常列表仍保留历史记录', async () => {
  const authorization = await grant('planning_context');
  const missing = { task_guid: 'old', id: 'unknown', channel: 'feishu', summary: '旧记录' };
  const service = new SourceTodo({ operation: async () => null });
  expect(await service.recordLocalReadScope([missing])).toEqual([missing]);
  const { result, scope } = await captured(authorization, () => service.recordLocalReadScope([missing]));
  expect(result).toEqual([]);
  expect(scope).toEqual({ version: 1, complete: false, targets: [] });
});

const identity = () => ({ requestId: randomUUID(), requestHash: randomUUID() });
async function queued(actions = ['calendar_query']) {
  const { entry, version } = await managedSkill(db, { tools: ['pa24_work'], actions });
  const sessionId = 'access', binding = 'workspace', cwd = LEDGER.workspacePath, context = () => ({ binding, repos, cwd, sessionId });
  const startBusiness = vi.fn(), available = { tools: ['pa24_work'], permission: 'granted', enabled: true };
  const events = [];
  const sessions = { get: id => ({ id, header: { cwd, parentSession: sessionId }, ownEvents: () => events }), flush: async () => true };
  runs = new SkillRuns({ context, host: { sessions }, startBusiness, openPlanContinuation, authorizePlan: (...args) => access.authorize(...args),
    packages: { capture: async () => version.package_data, check: async () => [] }, permissionHash: () => available.permission,
    checkBusiness: () => { if (!available.enabled) throw Error('已撤销业务 Skill 放行'); },
    tools: async () => available.tools, verifyPlan: async run => {
      await assertPlanRun(repos, run, cwd, sessionId);
      await access.verifyForRun(run.snapshot.plan.authorization, run.read_scope);
    }, detached: work => work(), control: work => work() });
  const draft = taskPlanDraft({ title: '日历简报', skillId: 'managed:' + entry.id, timing: { type: 'daily' } }, config.timeZone);
  const saved = await repos.taskPlans.save({ ...identity(), ...draft, skill: entry.name, sessionId });
  const prepared = await runs.preparePlan(draft.configuration, sessionId);
  const authorization = await access.authorize(draft.configuration, prepared.skill, null);
  const plan = await repos.taskPlans.authorize({ ...identity(), id: saved.id, expectedRevision: saved.revision, authorization });
  const engine = new TaskPlanEngine({ context, skills: runs, access, permissionHash: () => available.permission });
  const input = { workspaceBinding: binding, id: plan.id }, preview = await engine.previewRun(input);
  const { run } = await engine.runNow({ ...input, requestId: randomUUID(), confirm: true, fingerprint: preview.fingerprint });
  expect(run.status).toBe('pending');
  return { run, available, startBusiness, events };
}
it.each(['role', 'tool', 'permission', 'resource', 'identity', 'package', 'work'])('排队后 %s 改变，重启不启动原运行', async kind => {
  const { run, available, startBusiness } = await queued();
  await assertPlanRun(repos, run, LEDGER.workspacePath, 'access');
  if (kind === 'role') available.enabled = false;
  if (kind === 'tool') available.tools = [];
  if (kind === 'permission') available.permission = 'changed';
  if (kind === 'resource') primary = 'moved';
  if (kind === 'identity') owner = 'another-owner';
  if (kind === 'package') {
    run.snapshot.package.files[0].content = 'AA==';
    await db.query('update pa24.skill_run set snapshot = $2 where id = $1', [run.id, JSON.stringify(run.snapshot)]);
  }
  if (kind === 'work') await db.query("update pa24.work_item set role = 'calendar' where id = $1", [run.work_item_id]);
  await runs.recover();
  expect(startBusiness).not.toHaveBeenCalled();
  expect(await repos.skillRuns.get(run.id)).toMatchObject({ status: 'stopped', stop_reason: 'blocked', progress: expect.stringContaining('核验失败') });
  expect(await repos.planTriggers.get(run.request_id)).toMatchObject({ status: 'skipped', run_id: run.id });
});

it('已采用首条输入的预算唤醒也复验，来源停用后保留同一等待运行及独立阻断原因', async () => {
  const { run, events } = await queued();
  const first = relayMessage(run.source_session_id, [{ type: 'text', text: `[24PA skill run: ${run.id}]` }]);
  events.push({ type: 'agent/inbox/spliced', data: { inserted: [first] } }, { type: 'user/message', data: first });
  await repos.skillRuns.input(run.id, first, true, run.session_id);
  await repos.skillRuns.claimLaunch(run.id, '已启动');
  await repos.skillRuns.transition(run.id, 'waiting', '等待预算核对');
  expect(await runs.resumeBudgetInput(run.id, run.session_id)).toBe(false);
  config.sources.entries[0].enabled = false;
  expect(await runs.resumeBudgetInput(run.id, run.session_id)).toBe(true);
  expect(await repos.skillRuns.get(run.id)).toMatchObject({ status: 'waiting', progress: expect.stringContaining('已变更') });
  expect((await repos.runControls.get(run.id)).state.blocks).toMatchObject([{ key: 'current-plan', kind: 'authorization' }]);
});

const changeCall = (runId, args, callId = 'original') => db.query(
  'update pa24.skill_run_call set arguments=$2 where run_id=$1 and call_id=$3', [runId, JSON.stringify(args), callId]);

async function plannedCreate(input = {}) {
  const action = input.action ?? 'calendar_create';
  const { run } = await queued([action]);
  const item = await repos.workItems.get(run.work_item_id);
  expect(await repos.skillRuns.claimLaunch(run.id, '启动')).toBe(true);
  const args = { action, summary: '原计划', ...(action === 'calendar_create' && { start: range.from, end: range.to }), ...input };
  await repos.skillRuns.beginCall(run.id, 'original', 'pa24_work', args);
  const bound = await access.action(run.snapshot.plan.authorization, action, args);
  const external = new ExternalOperations(() => repos.operations);
  const lark = vi.fn(async () => ({ data: { event: { event_id: 'original-event', summary: args.summary } } }));
  const reader = { object: vi.fn(async () => { throw Error('已知回执可补记，回读另行核验'); }) };
  const Writer = action === 'calendar_create' ? SourceCalendarWrites : SourceTodoWrites;
  const writer = new Writer({ config: () => config, registry, reader, repos: () => repos, external, gate, lark });
  const receipts = new OperationReceipts({ repos: () => repos, checkedWorkspace: async () => repos, registry,
    inFlight: id => external.inFlight(id), reader: () => reader, calendar: () => writer, todoReader: () => reader,
    todo: () => writer, sanitize: value => value });
  return { run, item, bound, lark, reader, writer, receipts };
}

it('日程写入返回空值后仍待核对，重启扫描和并发核对均不补发', async () => {
  const { item, bound, lark, writer, receipts } = await plannedCreate();
  lark.mockResolvedValueOnce(null);
  await expect(writer.write(item, 'create', bound)).rejects.toThrow();
  const [op] = await repos.operations.forWork(item.id);
  expect(op).toMatchObject({ status: 'failed', receipt: { _externalResult: null } });
  await receipts.recover();
  expect((await repos.operations.get(op.id)).receipt._check).toBeDefined();
  const checks = await Promise.all([receipts.recheck(item.id, true), receipts.recheck(item.id, true)]);
  for (const check of checks) expect(check).toMatchObject([{ operationId: op.id, outcome: 'unresolved' }]);
  expect(await repos.operations.unsettledWork()).toEqual([item.id]);
  expect(await repos.operations.forWork(item.id)).toMatchObject([{ id: op.id, status: 'failed' }]);
  expect(lark).toHaveBeenCalledTimes(1);
  expect((await db.query('select id from pa24.outbox')).rows).toEqual([]);
});

it('计划已获平台回执而补账中断，按原决定补记一次，不以当前配置或其他运行代替', async () => {
  const { run, item, bound, lark, reader, writer, receipts } = await plannedCreate();
  vi.spyOn(repos.sourceProjection, 'recordReceipt').mockRejectedValueOnce(Error('本地补账中断'));
  await expect(writer.write(item, 'create', bound)).rejects.toThrow(/本地补账中断/);
  const [op] = await repos.operations.forWork(item.id);
  expect(await repos.operations.unsettledWork()).toEqual([item.id]);
  await expect(repos.skillRuns.checkNewWork(run.skill_id)).rejects.toThrow(/待核对/);
  const restore = params => db.query('update pa24.action_operation set params=$2 where id=$1', [op.id, JSON.stringify(params)]);
  await restore({ ...op.params, request: { ...op.params.request, summary: '已篡改' } });
  expect(await receipts.recheck(item.id)).toMatchObject([{ outcome: 'unresolved' }]);
  await restore(op.params);
  connection = 'replaced';
  expect(await receipts.recheck(item.id)).toMatchObject([{ outcome: 'unresolved' }]);
  expect(reader.object).not.toHaveBeenCalled();
  connection = 'first';
  config.sources.defaults.calendar = 'B';
  await receipts.recover();
  expect(await repos.operations.get(op.id)).toMatchObject({ status: 'succeeded',
    receipt: { settledBy: 'returned', eventId: 'original-event', sourceId: 'A' } });
  expect(await repos.skillRuns.unresolvedOperations(item.id)).toEqual([]);
  expect(await receipts.recheck(item.id)).toEqual([]);
  expect(lark).toHaveBeenCalledTimes(1);
  expect(reader.object).toHaveBeenCalledTimes(1);
  expect((await repos.skillRuns.get(run.id)).status).toBe('running');
  expect((await repos.skillRuns.calls(run.id))[0].status).toBe('running');
  expect((await db.query('select id from pa24.outbox')).rows).toEqual([]);
});

it('旧运行保留计划但缺少授权时仍能检查范围，不能推断操作许可', async () => {
  const { run, item, receipts, lark } = await plannedCreate();
  const snapshot = (await repos.skillRuns.get(run.id)).snapshot;
  delete snapshot.plan.authorization;
  await db.query('update pa24.skill_run set snapshot=$2 where id=$1', [run.id, JSON.stringify(snapshot)]);
  expect(await receipts.scope(await repos.workItems.get(item.id))).toBeNull();
  await expect(receipts.recheck(item.id, true)).rejects.toThrow(/缺少可信/);
  expect(lark).not.toHaveBeenCalled();
});

it.each([
  ['read', 'A'], ['disabled', 'A'], ['removed', 'A'],
  ['read', '团队日历'], ['disabled', '团队日历'], ['removed', '团队日历'],
  ['disabled', '团队日历', '星桥'], ['disabled', undefined, '星桥'],
])('来源变为 %s，原选择 %s、项目 %s 只允许补记已有回执', async (state, sourceId, project) => {
  config.sources.entries[0].name = '团队日历';
  if (project) config.sources.mappings.push({ domain: 'calendar', kind: 'project', name: project, sourceId: 'A' });
  await registry.synchronize();
  const args = { sourceId, project, channel: 'feishu', calendarId: primary };
  const { run, item, bound, lark, reader, writer, receipts } = await plannedCreate(args);
  vi.spyOn(repos.sourceProjection, 'recordReceipt').mockRejectedValueOnce(Error('本地补账中断'));
  await expect(writer.write(item, 'create', bound)).rejects.toThrow(/本地补账中断/);
  const [op] = await repos.operations.forWork(item.id);
  const answer = op.receipt;
  expect(answer._externalResult).toBeTruthy();
  config.sources.defaults.calendar = 'B';
  if (state === 'read') config.sources.entries[0].access = 'read';
  else if (state === 'disabled') config.sources.entries[0].enabled = false;
  else config.sources.entries.shift();
  await registry.synchronize();
  await expect(access.action(run.snapshot.plan.authorization, 'calendar_create', args)).rejects.toThrow();
  const probes = check.mock.calls.length;
  reader.read = vi.fn();
  const reset = receipt => db.query("update pa24.action_operation set status='unknown', receipt=$2 where id=$1", [op.id, JSON.stringify(receipt)]);
  await reset({});
  expect(await receipts.recheck(item.id)).toMatchObject([{ outcome: 'unresolved' }]);
  expect((await repos.operations.get(op.id)).status).toBe('unknown');
  await reset(answer);
  const original = (await repos.skillRuns.calls(run.id))[0].arguments;
  await changeCall(run.id, { ...original, sourceId: 'B' });
  expect(await receipts.recheck(item.id)).toMatchObject([{ outcome: 'unresolved' }]);
  await changeCall(run.id, original);
  if (project) {
    config.sources.mappings[0].sourceId = 'B';
    expect(await receipts.recheck(item.id)).toMatchObject([{ outcome: 'unresolved' }]);
    config.sources.mappings[0].sourceId = 'A';
  }
  await receipts.recover();
  expect(await repos.operations.get(op.id)).toMatchObject({ status: 'succeeded',
    receipt: { settledBy: 'returned', eventId: 'original-event', sourceId: 'A' } });
  expect(check).toHaveBeenCalledTimes(probes);
  expect(reader.read).not.toHaveBeenCalled();
  expect(reader.object).not.toHaveBeenCalled();
  expect(lark).toHaveBeenCalledTimes(1);
});

it('计划邀请只能补记原创建下的完整回执，原事件、来源、名单不符或答复丢失时不补发', async () => {
  const attendees = ['ou_A', 'ou_B'];
  const { item, bound, lark, writer, receipts } = await plannedCreate({ attendees, instruction: '请邀请两位' });
  const accepted = attendees.map(user_id => ({ user_id, type: 'user', attendee_id: 'accepted-' + user_id }));
  const answer = { _externalResult: { data: { attendees: accepted } } };
  lark.mockResolvedValueOnce({ data: { event: { event_id: 'original-event' } } }).mockResolvedValueOnce(answer._externalResult);
  const created = await writer.write(item, 'create', bound);
  expect(created.invitation.state).toBe('succeeded');
  const invite = await repos.operations.get(created.operationId + ':invite');
  const reset = (params, receipt) => db.query("update pa24.action_operation set status='running', params=$2, receipt=$3 where id=$1",
    [invite.id, JSON.stringify(params), JSON.stringify(receipt)]);
  const other = await registry.bind('calendar', { sourceId: 'B' }, 'create');
  for (const [patch, reply] of [
    [{ eventId: 'another-event' }, answer], [{ sourceTarget: other }, answer], [{ attendees: ['ou_A'] }, answer],
    [{}, {}], [{}, { _externalResult: { data: { attendees: accepted.slice(0, 1) } } }],
  ]) {
    await reset({ ...invite.params, ...patch }, reply);
    expect(await receipts.recheck(item.id, true)).toMatchObject([{ operationId: invite.id, outcome: 'unresolved' }]);
    expect(await repos.skillRuns.unresolvedOperations(item.id)).toHaveLength(1);
  }
  await reset(invite.params, answer);
  await receipts.recover();
  expect(await repos.operations.get(invite.id)).toMatchObject({ status: 'succeeded',
    receipt: { eventId: created.eventId, sourceTarget: invite.params.sourceTarget, attendees, settledBy: 'returned' } });
  expect(await receipts.recheck(item.id, true)).toEqual([]);
  expect(lark).toHaveBeenCalledTimes(2);
  expect(await repos.skillRuns.unresolvedOperations(item.id)).toHaveLength(0);
});

it.each(['calendar_create', 'task_create'])('%s 核对前比对原调用、请求和实际写入字段，不能认领另一件相似对象', async action => {
  const { item, writer, lark, reader, receipts, bound, run } = await plannedCreate({ action });
  lark.mockRejectedValueOnce(Error('平台答复丢失'));
  await expect(writer.write(item, 'create', bound)).rejects.toThrow(/答复丢失/);
  const [op] = await repos.operations.forWork(item.id);
  const p = op.params;
  const calendar = action === 'calendar_create';
  let summary = '其他对象';
  const lookup = vi.fn(async () => {
    const body = { summary, start: range.from, end: range.to, dueAt: null, dueDate: null, dueHasTime: false,
      assignees: [{ id: owner, state: 'active' }] };
    const found = { nativeId: 'native', active: true, roles: { values: ['organizer', 'creator'] }, body,
      locator: { eventId: 'native', organizerCalendarId: 'cal-1', reminders: [{ minutes: 5 }] } };
    return calendar ? { state: 'complete', items: [found] } : [found];
  });
  if (calendar) reader.read = lookup;
  else reader.createdWithToken = lookup;
  const write = patch => db.query('update pa24.action_operation set params=$2 where id=$1', [op.id, JSON.stringify({ ...p, ...patch })]);
  const changes = calendar ? [{ summary }, { start: range.to }, { end: range.from }, { reminderMinutes: [15] }]
    : [{ summary }, { values: { ...p.values, summary } }, { due: null }, { assigneeIds: ['other'] }];
  for (const patch of changes) {
    await write(patch);
    expect(await receipts.recheck(item.id, true)).toMatchObject([{ outcome: 'unresolved' }]);
    expect((await repos.operations.get(op.id)).status).toBe('unknown');
  }
  await write({});
  const call = (await repos.skillRuns.calls(run.id))[0];
  const conflicts = [{ summary }, { sourceId: 'B' }, { channel: 'wecom' }, { calendarId: 'B' }, { project: '未登记项目' }];
  const probes = check.mock.calls.length;
  for (const patch of conflicts) {
    await changeCall(run.id, { ...call.arguments, ...patch });
    expect(await receipts.recheck(item.id, true)).toMatchObject([{ outcome: 'unresolved' }]);
    expect((await repos.operations.get(op.id)).status).toBe('unknown');
  }
  expect(check).toHaveBeenCalledTimes(probes);
  expect(lookup).not.toHaveBeenCalled();
  await changeCall(run.id, call.arguments);
  summary = p.summary;
  expect(await receipts.recheck(item.id, true)).toMatchObject([{ outcome: 'settled', by: 'found' }]);
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(lark).toHaveBeenCalledTimes(1);
});

it.each(['calendar', 'invite', 'todo'].flatMap(kind =>
  ['rerun', 'renamed-rerun', 'renamed-retry'].map(mode => [kind, mode])))(
  '%s %s 明确拒绝后重跑或同一运行重试，沿原操作核对等价请求的迟到回执', async (kind, mode) => {
  const invite = kind === 'invite', todo = kind === 'todo';
  const renamed = mode.startsWith('renamed'), sameRun = mode === 'renamed-retry';
  const entry = config.sources.entries.find(row => row.id === (todo ? 'todos' : 'A'));
  if (sameRun) entry.name = '原名称';
  const attendees = ['ou_A', 'ou_B'];
  const original = todo ? { action: 'task_create' } : { action: 'calendar_create',
    ...(invite && { attendees, instruction: '请邀请两位' }) };
  const { run, item, writer, receipts, bound, lark } = await plannedCreate({ ...original, ...(sameRun && { sourceId: entry.name }) });
  const rejected = Object.assign(Error('平台明确拒绝'), { outcome: 'failed' });
  if (invite) lark.mockResolvedValueOnce({ data: { event: { event_id: 'original-event' } } });
  lark.mockRejectedValueOnce(rejected);
  if (invite) expect((await writer.write(item, 'create', bound)).invitation.state).toBe('failed');
  else await expect(writer.write(item, 'create', bound)).rejects.toThrow(/平台明确拒绝/);
  const op = (await repos.operations.forWork(item.id)).find(row => row.status === 'failed');
  expect(op).toBeDefined();
  await repos.skillRuns.finishCall(run.id, 'original', { error: '平台明确拒绝' }, 'failed');
  if (!sameRun) await repos.skillRuns.transition(run.id, 'failed', '平台明确拒绝');
  if (renamed) {
    entry.name = '新名称';
    await registry.synchronize();
  }
  let next = run;
  if (!sameRun) {
    const base = { rerunId: run.id, configuration: 'original', workspaceBinding: 'workspace' };
    const preview = await runs.preview(base);
    vi.spyOn(runs, 'launch').mockResolvedValue(false);
    next = (await runs.start({ ...base, requestId: randomUUID(), confirm: true, fingerprint: preview.fingerprint })).run;
    expect(next.work_item_id).toBe(item.id);
    expect(await repos.skillRuns.claimLaunch(next.id, '重跑')).toBe(true);
  }
  const request = { ...original, ...(renamed && { sourceId: entry.name }), summary: '原计划', ...(todo ? { instruction: '重试原待办' } : { start: range.from, durationMinutes: 120 }) };
  await repos.skillRuns.beginCall(next.id, 'retry', 'pa24_work', request);
  const retry = await access.action((await repos.skillRuns.get(next.id)).snapshot.plan.authorization, request.action, request);
  let beforeReply;
  lark.mockImplementationOnce(async () => {
    beforeReply = (await repos.operations.get(op.id)).receipt;
    if (invite) return { data: { attendees: attendees.map(user_id => ({ type: 'user', user_id, attendee_id: user_id })) } };
    if (todo) return { data: { task: { guid: 'todo-g' } } };
    return { data: { event: { event_id: 'original-event' } } };
  });
  const save = repos.operations.update.bind(repos.operations);
  vi.spyOn(repos.operations, 'update').mockImplementation((id, patch) => {
    if (id === op.id && patch.status === 'succeeded') throw Error('补账中断');
    return save(id, patch);
  });
  if (invite) expect((await writer.write(item, 'create', retry)).invitation.state).toBe('failed');
  else await expect(writer.write(item, 'create', retry)).rejects.toThrow(/补账中断/);
  repos.operations.update.mockRestore();
  const current = await repos.operations.get(op.id);
  expect(current.receipt._externalResult).toBeTruthy();
  expect(current.params).toEqual(op.params);
  // A claimant that saw the earlier explicit refusal cannot overwrite
  // the accepted retry, even though local processing also ended in failed.
  expect(current.status).toBe('failed');
  expect(await repos.operations.claim(op.id, { attempt: op.attempt, receipt: {} })).toBeNull();
  expect((await repos.operations.get(op.id)).receipt).toEqual(current.receipt);
  expect(await repos.operations.forWork(item.id)).toHaveLength(invite ? 2 : 1);
  const prior = (await repos.skillRuns.calls(run.id)).find(call => call.call_id === 'original').arguments;
  const replaceRetry = args => changeCall(next.id, args, 'retry');
  await replaceRetry({ ...request, summary: '无关' });
  expect(await receipts.recheck(item.id)).toMatchObject([{ outcome: 'unresolved' }]);
  await replaceRetry(request);
  await changeCall(run.id, { ...prior, summary: '无关' });
  expect(await receipts.recheck(item.id)).toMatchObject([{ outcome: 'unresolved' }]);
  await changeCall(run.id, prior);
  if (renamed) {
    expect(beforeReply?._externalSourceName).toBe(entry.name);
    expect(current.receipt._externalSourceName).toBe(entry.name);
    entry.name = '别处';
    entry.enabled = false;
    await registry.synchronize();
    await replaceRetry({ ...request, sourceId: '别处' });
    expect(await receipts.recheck(item.id)).toMatchObject([{ outcome: 'unresolved' }]);
    await replaceRetry(request);
  }
  expect(await receipts.recheck(item.id)).toMatchObject([{ operationId: op.id, by: 'returned', outcome: 'settled' }]);
  expect(await repos.skillRuns.unresolvedOperations(item.id)).toEqual([]);
  expect(lark).toHaveBeenCalledTimes(invite ? 3 : 2);
});

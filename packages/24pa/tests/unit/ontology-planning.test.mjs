// Constructed samples. SQLite, projections, operation receipts and planning
// handlers are real. Only the platform, owner input and clock are controlled.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { sourceObjectId } from '../../lib/repo/source-projection.js';
import { sourceScopeFingerprint } from '../../lib/source-config.js';
import { WorkPlanning } from '../../lib/work-planning.js';
import { assertPlanningAccess, firstAccepted, readPlanningObject } from '../../lib/ontology-planning.js';

const workspaceId = 'workspace-A', date = '2026-12-12', timeZone = 'Asia/Shanghai', id = `day:${timeZone}:${date}`;
const start = '2026-12-12T06:00:00.000Z', end = '2026-12-12T07:00:00.000Z';
const actor = { id: 'adopt', role: 'calendar' }, instruction = '确认采纳初稿', outcome = '交付可以评审的初稿';
const item = { id: 'draft', title: '初稿', outcome, reason: '近期重点', nextAction: '整理材料', focusId: 'priority' };
const unrelated = { ...item, id: 'unselected', title: '待讨论' };
const registration = domain => ({ id: domain + '-A', platform: 'feishu', ownerId: 'owner', domain,
  enabled: true, access: 'read', resourceId: domain + '-resource', resourceKind: domain === 'calendar' ? 'calendar' : 'tasklist', filter: 'all' });
const target = domain => ({ sourceId: registration(domain).id, platform: 'feishu', identityKey: 'identity', domain,
  registrationRevision: 1, scopeHash: sourceScopeFingerprint(registration(domain)), resource: { kind: registration(domain).resourceKind, id: registration(domain).resourceId } });
const cal = target('calendar'), todo = target('todo'), eventId = 'event_0', guid = 'draft-task', operationId = 'reserve';
const nativeId = JSON.stringify([cal.resource.id, eventId]), calendarId = sourceObjectId(cal, nativeId), todoId = sourceObjectId(todo, guid);
const schedules = { kind: 'calendar', id: calendarId, purpose: 'schedules', operationId }, fulfills = { kind: 'todo', id: todoId, purpose: 'fulfills' };
const receipt = { kind: 'create', sourceTarget: cal, eventId, start, end, calendarId: cal.resource.id,
  acceptedAt: start, platformAccepted: true, sourceId: cal.sourceId, channel: cal.platform };
const work = { id: 'delivery', status: 'completed', completion_criteria: outcome, acceptance_required: true, acceptance_status: 'pending' };
const delegated = { kind: 'work', id: work.id, purpose: 'fulfills' };
let root, db, repos, service, state, calls;
async function open() {
  db = new SqliteDb(join(root, 'ledger.sqlite'));
  await db.migrate();
  repos = createRepos(db);
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-ontology-planning-'));
  await open();
  for (const domain of ['calendar', 'todo']) {
    const row = target(domain);
    await db.query('insert into pa24.source_registration (id, registration, scope_hash, identity_key) values ($1,$2,$3,$4)',
      [row.sourceId, JSON.stringify(registration(domain)), row.scopeHash, row.identityKey]);
  }
  await repos.operations.begin({ id: operationId, workItemId: 'schedule', action: 'calendar.create', params: { kind: 'create', sourceTarget: cal } });
  await repos.operations.update(operationId, { status: 'succeeded', receipt });
  const fixture = { roles: { complete: true, values: [] }, capabilities: {}, active: true };
  const observedAt = new Date(end), checkedAt = observedAt.toISOString();
  const event = { ...fixture, nativeId, locator: { eventId, calendarId: cal.resource.id }, body: { freeBusy: 'busy' }, startTime: new Date(start), endTime: new Date(end) };
  await repos.sourceProjection.observe(cal, { query: { from: start, to: end }, observedAt, state: 'complete', items: [event] });
  state = { status: 'open', stale: false, required: true, acceptance: 'pending' };
  calls = 0;
  service = new WorkPlanning({
    repo: () => repos.workPlanning, timeZone: () => timeZone, isBackground: async () => false, waiting: async () => [],
    ownerInput: async () => ({ kind: 'session', sourceId: 'session-A',
      messages: [instruction, '确认完成「交付可以评审的初稿」', '确认近期重点', '我还没有交付初稿', '初稿已完成吗？', '确认完成「其他项」',
        '确认完成「draft」', '确认完成「初稿」', '初稿已完成', '确认完成「other」', '交付了可以评审的初稿',
        '已完成初稿？', '我并不认为初稿已完成', '已交付初稿吗', '确认完成「draft」？', '确认完成「draft」但还没交付', ...(state.extraMessages ?? [])].map((text, i) => ({ id: 'user-' + i, text })) }),
    work: async () => [{ ...work, completion_criteria: state.criteria === undefined ? outcome : state.criteria, acceptance_required: state.required, acceptance_status: state.acceptance }],
    calendar: async () => {
      calls++;
      return { fresh: true, events: [{ objectId: calendarId, start, end, eventId, checkedAt, stale: false,
        locations: [{ sourceId: cal.sourceId, checkedAt, stale: false }] }] };
    },
    todos: async () => {
      calls++;
      const observedAt = new Date(Date.parse(end) + calls * 1000), checkedAt = observedAt.toISOString();
      await repos.sourceProjection.observe(todo, { state: 'complete', observedAt, query: { from: null, to: null },
        items: [{ ...fixture, nativeId: guid, locator: { guid }, body: { status: state.status } }] });
      return { fresh: true, tasks: [{ objectId: todoId, guid, status: state.status, stale: state.stale, checkedAt,
        locations: [{ sourceId: todo.sourceId, stale: state.stale, matching: true, checkedAt }] }] };
    },
  });
  await service.updateFocus({ instruction: '确认近期重点', expectedRevision: 0, focuses: [{ id: 'priority', title: '初稿', outcome }] }, actor);
});
afterEach(async () => { await db.close(); await rm(root, { recursive: true, force: true }); });
const propose = (references, expectedRevision = 0) => service.savePlan({ date, focusRevision: 1, expectedRevision, items: [unrelated, { ...item, references }] }, actor);
const confirm = (expectedRevision = 1, selectedItemIds = ['draft']) => service.confirmPlan({ date, expectedRevision, instruction, selectedItemIds }, actor);
const review = (expectedRevision = 0, acceptedRevision = 2, result = {}) => service.saveReview({ date, expectedRevision, acceptedRevision,
  results: [{ status: 'completed', itemId: item.id, detail: '核验结果', ...result }] }, actor);
const read = (kind, version, itemId, sourceId = id) => readPlanningObject(repos, { workspaceId, kind, id: sourceId, version, itemId });
const readItem = () => read('planItem', 2, item.id);
const first = () => firstAccepted(repos, workspaceId, date, timeZone);

it('按采纳版本核对选中项、日程回执与成果观测，过时请求和新建议不改变采纳', async () => {
  await propose([schedules, fulfills]);
  await expect(first()).rejects.toThrow(/采纳/);
  const initial = await confirm();
  expect(initial.revision).toBe(2);
  expect(await confirm()).toEqual(initial);
  await expect(confirm(1, [unrelated.id])).rejects.toThrow(/版本/);
  expect(await first()).toEqual({ kind: 'planItem', workspaceId, version: 2, id, itemId: 'draft' });
  await expect(read('planItem', 2, 'unselected')).rejects.toThrow(/选中/);
  const scheduled = await readItem();
  expect(scheduled.facts).toMatchObject({ delivery: 'scheduled', outcome });
  expect(scheduled.evidence).toEqual(expect.arrayContaining([
    expect.objectContaining({ fact: 'scheduled', source: expect.objectContaining({ kind: 'operation', id: operationId }) }),
    expect.objectContaining({ fact: 'scheduled', source: expect.objectContaining({ kind: 'calendar', id: calendarId }),
      value: expect.objectContaining({ sourceId: cal.sourceId, start, end, eventId, calendarId: cal.resource.id, registrationRevision: 1, identityKey: cal.identityKey, scopeHash: cal.scopeHash }) }),
    expect.objectContaining({ fact: 'accepted', value: expect.objectContaining({ messageId: 'user-0' }) }),
  ]));
  expect(scheduled.relations.find(row => row.purpose === 'focus').target).toMatchObject({ id: 'focus', version: 1, itemId: 'priority' });
  expect((await read('focus', 1, 'priority', 'focus')).facts.items[0].outcome).toBe(outcome);
  await expect(review()).rejects.toThrow(/完成结论/);
  state.status = 'completed'; state.stale = true;
  await expect(review()).rejects.toThrow(/完成结论/);
  state.stale = false;
  await review();
  const delivered = await readItem();
  expect(delivered.facts.delivery).toBe('delivered');
  expect(delivered.evidence.find(row => row.fact === 'fulfilled')).toMatchObject({ source: { kind: 'todo', id: todoId },
    value: { nativeId: guid, sourceId: todo.sourceId, status: 'completed' } });
  state.status = 'open';
  await propose([], 2);
  expect((await read('plan', 3)).facts.acceptedRevision).toBe(2);
  expect((await read('acceptedPlan')).facts.selectedItemIds).toEqual(['draft']);
  await expect(read('acceptedPlan', 3)).rejects.toThrow(/采纳版本/);
  await confirm(3);
  await review(1, 4, { status: 'unknown' });
  const count = calls;
  await db.close(); await open();
  expect((await first()).version).toBe(4);
  expect(await readItem()).toEqual(delivered);
  expect((await read('planItem', 4, 'draft')).facts.delivery).toBe('unknown');
  expect((await read('review', 1, 'draft', `review:${timeZone}:${date}`)).relations[0].target).toMatchObject({ kind: 'planItem', id, version: 2 });
  expect(calls).toBe(count);
});

it('日程、完成的排期交办及背景都不能证明交付，主人说明沿具体消息追溯', async () => {
  await propose([schedules, { ...delegated, purpose: 'schedules' }, { ...fulfills, purpose: 'context' }]);
  await confirm();
  state.status = 'completed'; state.acceptance = 'accepted';
  await expect(review()).rejects.toThrow(/成果关系/);
  await expect(review(0, 2, { instruction: '已完成' })).rejects.toThrow(/完整消息/);
  for (const instruction of ['我还没有交付初稿', '初稿已完成吗？', '确认完成「其他项」', '确认完成「draft」？', '确认完成「draft」但还没交付']) {
    await expect(review(0, 2, { instruction })).rejects.toThrow(/明确确认/);
  }
  await review(0, 2, { instruction: '确认完成「交付可以评审的初稿」' });
  expect((await readItem()).evidence.find(row => row.fact === 'fulfilled')).toMatchObject({ source: { kind: 'review', itemId: item.id, version: 1 },
    value: { messageId: 'user-1', instruction: '确认完成「交付可以评审的初稿」' } });
});

// Simulate a historical review that used an owner's message for the wrong item.
async function replaceConfirmation(saved, index, text) {
  const result = saved.content.results[index];
  result.confirmationMessageId = result.confirmationSource.messages.find(row => row.text === text).id;
  await db.query('update pa24.work_planning_revision set record = $1 where record_id = $2 and revision = 1', [JSON.stringify(saved), saved.id]);
}

it.each([
  ['draft', '确认完成「draft」', '确认完成「draft」'],
  ['初稿', '确认完成「初稿」', '确认完成「draft」'],
  ['初稿', '初稿已完成', '确认完成「draft」'],
  ['另一个初稿', '交付了可以评审的初稿', '确认完成「初稿」'],
  ['另一个初稿', '确认完成「交付可以评审的初稿」', '确认完成「初稿」'],
])('保存和按单项回读均优先编号，拒绝把标题为「%s」的另一项凭「%s」判为已交付', async (title, ambiguous, firstQuote) => {
  const other = { ...item, id: 'other', title };
  await service.savePlan({ date, focusRevision: 1, expectedRevision: 0, items: [item, other] }, actor);
  await confirm(1, [item.id, other.id]);
  const save = instruction => service.saveReview({ date, expectedRevision: 0, acceptedRevision: 2, results: [
    { itemId: item.id, status: 'completed', detail: '主人确认', instruction: firstQuote },
    { itemId: other.id, status: 'completed', detail: '主人确认', instruction },
  ] }, actor);
  await expect(save(ambiguous)).rejects.toThrow(/明确确认/);
  const saved = await save('确认完成「other」');
  const readOther = () => read('planItem', 2, other.id);
  const readReview = () => read('review', 1, other.id, saved.id);
  expect((await readItem()).facts.delivery).toBe('delivered');
  expect((await readOther()).facts.delivery).toBe('delivered');
  expect((await readReview()).evidence.some(row => row.fact === 'fulfilled')).toBe(true);

  await replaceConfirmation(saved, 1, ambiguous);
  expect((await readItem()).facts.delivery).toBe('delivered');
  expect((await readOther()).facts.delivery).toBe('unknown');
  expect((await readReview()).evidence.some(row => row.fact === 'fulfilled')).toBe(false);
});

it.each([
  ['初稿？', outcome, '已完成初稿？'],
  ['我并不认为初稿', outcome, '我并不认为初稿已完成'],
  ['初稿', '交付初稿吗', '已交付初稿吗'],
])('标题或成果的文字不能让「%s」的问句或否定句成为完成证明', async (title, outcome, message) => {
  await service.savePlan({ date, focusRevision: 1, expectedRevision: 0, items: [{ ...item, title, outcome }] }, actor);
  await confirm();
  await expect(review(0, 2, { instruction: message })).rejects.toThrow(/明确确认/);
  const saved = await review(0, 2, { instruction: '确认完成「draft」' });
  expect((await readItem()).facts.delivery).toBe('delivered');
  await replaceConfirmation(saved, 0, message);
  expect((await readItem()).facts.delivery).toBe('unknown');
  expect((await read('review', 1, item.id, saved.id)).evidence.some(row => row.fact === 'fulfilled')).toBe(false);
});

it('多个成果都要满足，交办待验收、退回和缺验收状态均不构成完成', async () => {
  await propose([fulfills, delegated]); await confirm();
  state.status = 'completed';
  for (const status of ['pending', 'returned', 'none']) {
    state.acceptance = status;
    await expect(review()).rejects.toThrow(/完成结论/);
  }
  state.acceptance = 'accepted'; state.status = 'open';
  await expect(review()).rejects.toThrow(/完成结论/);
  state.status = 'completed'; await review();
  expect((await readItem()).evidence.filter(row => row.fact === 'fulfilled').map(row => row.source.kind)).toEqual(['todo', 'work']);
});

it.each(['留一小时讨论初稿', null, ''])('把排程交办标成成果也不能代替采纳项的完成标准 %s', async criteria => {
  Object.assign(state, { criteria, required: false, acceptance: 'none' });
  await propose([delegated]); await confirm();
  await expect(review()).rejects.toThrow(/成果证据/);
  expect((await readItem()).facts.delivery).toBe('unknown');
});

it('旧计划项缺用途与来源时列明缺口，不从当前已完成待办倒推', async () => {
  await expect(propose([{ kind: 'todo', id: todoId }])).rejects.toThrow(/用途/);
  await propose([fulfills]); await confirm(); state.status = 'completed';
  // Recreate a legacy, unqualified relation in both the saved receipt and the current record.
  const row = await repos.workPlanning.revision(id, 2);
  row.content.accepted.items[0].references = [{ kind: 'todo', id: todoId }];
  await db.query('update pa24.work_planning_revision set record = $1 where record_id = $2 and revision = 2', [JSON.stringify(row), id]);
  await db.query('update pa24.work_planning set content = $1 where id = $2', [JSON.stringify(row.content), id]);
  await expect(review()).rejects.toThrow(/成果/);
  const saved = await readItem();
  expect(saved.facts.delivery).toBe('unknown');
  expect(saved.missing.join('')).toMatch(/缺少关联用途.*缺少原来源.*缺少.*成果证据/);
  expect(saved.relations).toContainEqual({ purpose: 'unknown', target: { workspaceId, kind: 'todo', id: todoId }, evidence: [] });
  await db.query('delete from pa24.work_planning_revision where record_id = $1 and revision = 2', [id]);
  await expect(first()).rejects.toThrow(/对象或版本/);
});

it('拒绝虚构回执、同名异目标和版本错配，原平台既有日程可用核验观测作证', async () => {
  await expect(propose([{ ...schedules, purpose: 'fulfills' }])).rejects.toThrow(/日程/);
  await expect(propose([{ ...schedules, operationId: 'invented' }])).rejects.toThrow(/回执/);
  await propose([schedules]);
  for (const diff of [{ eventId: 'other' }, { end: start }, { sourceTarget: { ...cal, identityKey: 'other' } }]) {
    await repos.operations.update(operationId, { status: 'succeeded', receipt: { ...receipt, ...diff } });
    await expect(confirm()).rejects.toThrow(/回执/);
  }
  await propose([{ ...schedules, operationId: undefined }], 1); await confirm(2);
  const view = await read('planItem', 3, 'draft');
  expect(view.facts.delivery).toBe('scheduled');
  expect(view.evidence.some(entry => entry.source.kind === 'operation')).toBe(false);
  await expect(review()).rejects.toThrow(/采纳/);
});

it('来源移除、代次变化阻止历史读取，覆盖建议、采纳、计划项与复盘', async () => {
  await propose([schedules, fulfills]); await confirm(); state.status = 'completed'; await review();
  const views = await Promise.all([read('plan', 1), read('acceptedPlan', 2), readItem(), read('review', 1, undefined, `review:${timeZone}:${date}`)]);
  for (const view of views) await assertPlanningAccess(repos, view);
  await db.query('update pa24.source_registration set removed = true where id = $1', [cal.sourceId]);
  for (const view of views) await expect(assertPlanningAccess(repos, view)).rejects.toThrow(/来源/);
  await db.query('update pa24.source_registration set removed = false, revision = revision + 1 where id = $1', [cal.sourceId]);
  for (const view of views) await expect(assertPlanningAccess(repos, view)).rejects.toThrow(/来源/);
});

it('首项沿采纳快照顺序，历史重点、复盘和原交办的授权各自核对', async () => {
  await db.query(`insert into pa24.work_item (id, title, role, instruction, origin, parent_session_id, delivery, status)
    values ($1, '初稿', 'digest', '交付初稿', 'local', 'parent', 'local:parent', 'completed')`, [work.id]);
  await propose([delegated]);
  await confirm(1, ['draft', unrelated.id]);
  expect((await first()).itemId).toBe(unrelated.id);
  await service.updateFocus({ instruction: '确认近期重点', expectedRevision: 1, focuses: [{ id: 'priority', title: '新重点', outcome: '新标准' }] }, actor);
  const view = await readItem();
  const focus = view.relations.find(row => row.purpose === 'focus').target;
  expect((await readPlanningObject(repos, focus)).facts.items[0].outcome).toBe(outcome);
  await assertPlanningAccess(repos, view);
  await db.query("update pa24.work_item set mandate_state = 'revoked' where id = $1", [work.id]);
  await expect(assertPlanningAccess(repos, view)).rejects.toThrow(/授权/);
  const old = { ...view, evidence: [], relations: [{ purpose: 'unknown', target: { workspaceId, kind: 'work', id: work.id }, evidence: [] }] };
  await expect(assertPlanningAccess(repos, old)).rejects.toThrow(/授权/);
});

it('模型提供的观测和结果字段不能成为证据，缺用途不得被新复盘补猜', async () => {
  await propose([{ ...fulfills, observation: { kind: 'todo', status: 'completed' } }]);
  await confirm();
  expect((await readItem()).evidence.find(row => row.source.kind === 'todo').value.status).toBe('open');
  await expect(review(0, 2, { evidence: 'owner', confirmationMessageId: 'user-1', outcomeEvidence: [{ ...fulfills, status: 'completed' }] }))
    .rejects.toThrow(/成果证据/);
  await review(0, 2, { status: 'unknown' });
  expect((await readItem()).facts.delivery).toBe('unknown');
});

it('改期的原日程、时段与来源均须和回执一致才可用作排期依据', async () => {
  const params = { kind: 'update', sourceTarget: cal, eventId, start, end, calendarId: cal.resource.id, channel: cal.platform };
  const reserve = async (id, change) => {
    await repos.operations.begin({ id, workItemId: 'schedule', action: 'calendar.update', params: { ...params, ...change } });
    await repos.operations.update(id, { status: 'succeeded', receipt: { ...receipt, kind: 'update' } });
    return propose([{ ...schedules, operationId: id }]);
  };
  const request = { eventId, objectId: calendarId, calendarId: cal.resource.id, start, end };
  const before = { nativeId, locator: { eventId, calendarId: cal.resource.id } };
  for (const [index, change] of [{ request: { eventId: 'other' } }, { request: { channel: 'wecom' } },
    { request: { start: end } }, { request: { end: 'missing' } }, { request: { calendarId: 'another' } },
    { request: { objectId: 'another' }, before }, { before: { ...before, nativeId: 'another' } }, { eventId: 'another' }, { eventId: undefined }, { eventId: '' },
    { before: { locator: { eventId: 'another' } } }, { before: { locator: { eventId, calendarId: 'another' } } }, { start: end }, { end: start },
    { calendarId: 'another' }, { channel: 'wecom' }, { kind: 'create' }].entries()) {
    await expect(reserve('update-' + index, change)).rejects.toThrow(/回执/);
  }
  await reserve('update-matched', { before, request });
  await confirm();
  const view = await readItem();
  expect(view.facts.delivery).toBe('scheduled');
  expect(view.evidence.find(row => row.source.kind === 'operation').source.id).toBe('update-matched');
});

it.each([
  ['draft「甲」', '确认完成「draft「甲」」'],
  ['draft「甲」', '确认完成「提交「初稿」」'],
  ['draft「甲」', '确认完成「交付「正式版」」'],
  ['draft」但还没有交付「甲', '确认完成"draft」但还没有交付「甲"'],
  ['draft\n甲', '确认完成"draft\\n甲"'],
])('原编号为 %s 时，完整引用 %s 只确认一个采纳项', async (itemId, message) => {
  const current = { ...item, id: itemId, title: '提交「初稿」', outcome: '交付「正式版」' };
  await service.savePlan({ date, focusRevision: 1, expectedRevision: 0, items: [current] }, actor);
  await confirm(1, [itemId]);
  const save = instruction => review(0, 2, { itemId, instruction });
  const unsafe = '确认完成「draft」但还没有交付「甲」';
  state.extraMessages = [message, unsafe];
  await expect(save(unsafe)).rejects.toThrow(/明确确认/);
  await save(message);
  const result = await read('planItem', 2, itemId);
  expect(result.facts.delivery).toBe('delivered');
  expect(result.evidence.find(row => row.fact === 'fulfilled').value.instruction).toBe(message);
});

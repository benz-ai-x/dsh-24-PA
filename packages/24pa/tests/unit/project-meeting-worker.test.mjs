import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ExternalOperations } from '../../lib/external-operations.js';
import { projectMeeting } from '../../lib/project-meeting.js';
import { SourceCalendarReader } from '../../lib/source-calendar-reader.js';
import { projectMeetingGrant, projectMeetingOperationId, projectMeetingWorkId } from '../../lib/project-meeting-worker.js';
import { createRepos } from '../../lib/repo.js';
import { SourceCalendarWrites } from '../../lib/source-calendar-writes.js';
import { SourceRegistry } from '../../lib/source-registry.js';
import { SqliteDb } from '../../lib/sqlite.js';

const workspaceId = 'workspace', owner = 'owner', sessionId = 'original', timeZone = 'Asia/Shanghai';
const start = '2099-12-14T07:00:00.000Z', end = '2099-12-14T08:00:00.000Z';
const summary = '项目讨论', source = { id: 'team', name: '团队', mappings: [] };
const create = { action: 'calendar_create' };
let db, ctx, target, sources, connection;

beforeEach(async () => {
  db = new SqliteDb(':memory:');
  await db.migrate({ workspaceId, ownerOpenId: owner });
  const repos = createRepos(db);
  await repos.projects.create({ id: 'project', name: '星桥' });
  connection = 'original-connection';
  sources = { version: 1, entries: [{ id: source.id, name: source.name, ownerId: owner, domain: 'calendar', platform: 'feishu',
    resourceKind: 'calendar', resourceId: 'original-calendar', enabled: true, filter: 'all', access: 'readwrite' }],
    defaults: { calendar: source.id }, mappings: [] };
  const registry = new SourceRegistry({ config: () => ({ sources }), repo: () => repos.sources, gate: (_, run) => run(),
    connectionHash: () => connection, probe: async row => ({ state: 'verified', checkedAt: new Date().toISOString(),
      identity: { platform: row.platform, ownerId: owner, authority: 'private-app' }, resource: { kind: row.resourceKind, id: row.resourceId },
      capabilities: row.platform === 'wecom' ? { read: 'allowed', create: 'attemptable', update: 'unknown', cancel: 'unknown' }
        : { read: 'allowed', create: 'allowed', update: 'allowed', cancel: 'allowed' } }) });
  target = await registry.bind('calendar', { sourceId: source.id }, 'create');
  ctx = { repos, registry, workspaceId, owner, sessionId, timeZone };
});
afterEach(async () => {
  vi.restoreAllMocks();
  await db.close();
});

async function approve(confirmedBy, action = create.action, reference = null) {
  const { projectMeetings, workItems } = ctx.repos;
  const revision = reference ? 2 : 1, confirmationId = 'confirm-' + revision, proofId = 'proof-' + revision;
  const workId = projectMeetingWorkId(confirmationId), panel = confirmedBy === 'panel';
  const timing = action === 'calendar_create' ? { summary, start, durationMinutes: 60 }
    : action === 'calendar_update' ? { start: end, durationMinutes: 30 } : {};
  await projectMeetings.save({ meetingId: 'one', revision, workspaceId, owner, projectId: 'project', sessionId, authority: 'authority',
    confirmationId, messageId: 'preview-' + revision, turn: 2, target, reference, instruction: { action, source, timeZone, ...timing } });
  return db.withTransaction(async tx => {
    await projectMeetings.settle({ meetingId: 'one', revision, confirmationId, confirmedBy, proofId, workId }, tx);
    return workItems.insert({ id: workId, title: summary, role: 'calendar', instruction: '按已确认的预览办理', origin: 'local',
      parent_session_id: sessionId, child_session_id: workId, delivery: 'local:' + sessionId, status: 'running',
      owner_input: { kind: panel ? 'panel' : 'session', sourceId: panel ? proofId : sessionId, authority: 'authority', turn: 3,
        messages: [{ id: proofId, text: (panel ? '确认日程 ' : 'Confirm meeting ') + confirmationId }] } }, tx);
  });
}

it.each(['panel', 'chat'])('%s 确认只能执行同一操作，不接受 Worker 扩大权限或变更参数', async channel => {
  const item = await approve(channel);
  const first = await projectMeetingGrant(ctx, item, create);
  expect(first).toMatchObject({ allowed: true, args: { sourceId: 'team', _sourceTarget: target, summary, start, durationMinutes: 60,
    _authorization: { projectMeeting: { confirmedBy: channel } } }, meeting: { operationId: projectMeetingOperationId(item.id) } });
  expect(await projectMeetingGrant(ctx, item, { ...create, sourceId: '团队', summary, start, end })).toEqual(first);
  for (const extra of [{ action: 'calendar_query' }, { action: 'meeting_schedule' }, { action: 'calendar_cancel' }, { action: 'daily_plan_save' },
    { attendees: ['ou_other'] }, { _sourceTarget: target }, { _authorization: {} }, { durationMinutes: 15 }, { start: end }, { sourceId: 'other' }]) {
    expect(await projectMeetingGrant(ctx, item, { ...create, ...extra })).toMatchObject({ allowed: false });
  }
  const proof = item.owner_input;
  for (const patch of [{ origin: 'feishu' }, { role: 'tasks' }, { execution_mode: 'skill' }, { parent_session_id: 'other' }, { delivery: 'local:other' },
    { owner_input: { ...proof, sourceId: 'other' } }, { owner_input: { ...proof, authority: 'other' } }, { owner_input: { ...proof, messages: [] } }]) {
    expect(await projectMeetingGrant(ctx, { ...item, ...patch }, create)).toMatchObject({ allowed: false });
  }
  for (const patch of [{ workspaceId: 'other' }, { owner: 'other' }, { timeZone: 'UTC' }]) {
    expect(await projectMeetingGrant({ ...ctx, ...patch }, item, create)).toMatchObject({ allowed: false });
  }
  sources.entries[0].access = 'read';
  expect(await projectMeetingGrant(ctx, item, create)).toMatchObject({ allowed: false });
  sources.entries[0].access = 'readwrite';
  connection = 'other-connection';
  await ctx.registry.check(source.id);
  expect(await projectMeetingGrant(ctx, item, create)).toMatchObject({ allowed: false });
});

it('排队或重启后时段已过不能补建，也不能在预览回合伪造确认', async () => {
  const item = await approve('chat');
  const sameTurn = { ...item, owner_input: { ...item.owner_input, turn: 2 } };
  expect(await projectMeetingGrant(ctx, sameTurn, create)).toMatchObject({ allowed: false });
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(start));
  expect(await projectMeetingGrant(ctx, item, create)).toMatchObject({ allowed: false });
});

it.each(['calendar_update', 'calendar_cancel'])('%s 必须沿用原平台对象和第一次核验版本，改动后不发送', async action => {
  const item = await approve('chat');
  let current = summary;
  const lark = vi.fn(async () => ({ data: { event: { event_id: 'event', summary } } }));
  const object = async () => ({ nativeId: 'native', active: true, startTime: new Date(start), endTime: new Date(end),
    locator: { eventId: 'event', calendarId: target.resource.id, reminders: [{ minutes: 5 }], detailsHash: 'a'.repeat(64) },
    roles: { complete: true, values: ['organizer'] }, capabilities: { update: 'allowed', cancel: 'allowed', effect: 'whole_event' },
    body: { start, end, summary: current } });
  const writer = new SourceCalendarWrites({ config: () => ({ sources, timeZone }), registry: ctx.registry, reader: { object },
    repos: () => ctx.repos, external: new ExternalOperations(() => ctx.repos.operations), lark, gate: (_, run) => run() });
  const write = async (work, req) => {
    const grant = await projectMeetingGrant(ctx, work, req);
    expect(grant.allowed).toBe(true);
    return writer.write(work, req.action.slice(9), grant.args, grant.meeting.operationId, { ...grant.meeting,
      check: async () => expect(await projectMeetingGrant(ctx, work, req)).toEqual(grant) });
  };
  const result = await write(item, create);
  expect(result.verification.state).toBe('verified');
  expect((await write(item, create)).reused).toBe(true);
  const reference = { workId: item.id, operationId: result.operationId, sourceId: target.sourceId, sourceTarget: target,
    timeZone, ...result.observation };
  const next = await approve('panel', action, reference);
  expect(await projectMeetingGrant(ctx, item, create)).toMatchObject({ allowed: false });
  expect(await projectMeetingGrant(ctx, next, { action, eventId: 'other' })).toMatchObject({ allowed: false });
  expect(await projectMeetingGrant(ctx, next, { action })).toMatchObject({ allowed: true, args: { eventId: 'event', _sourceTarget: target },
    meeting: { previousOperationId: result.operationId, expectedVersion: reference.version } });
  current = '有人已修改原件';
  await expect(write(next, { action })).rejects.toThrow('版本已变化');
  expect(lark).toHaveBeenCalledTimes(1);
  await ctx.repos.operations.update(result.operationId, { status: 'unknown' });
  expect(await projectMeetingGrant(ctx, next, { action })).toMatchObject({ allowed: false });
});

function meetingService() {
  let turn = 0;
  const authority = 'authority';
  const service = { ...ctx, db, enabled: true, active() {}, async verify() {}, authority,
    review: async () => ({ name: '星桥', goal: '展陈', latest: [{ discussedAt: '2025-01-05', confirmedAt: '2025-01-07' }],
      discussionsIncomplete: true, nextStep: '部分资料无法核实', tasks: {} }),
    admit: (row, owner_input, commit) => db.withTransaction(async tx => {
      const id = projectMeetingWorkId(row.confirmationId);
      await commit(tx);
      return ctx.repos.workItems.insert({ id, owner_input, title: summary, role: 'calendar', instruction: '按预览办理',
        origin: 'local', parent_session_id: sessionId, child_session_id: id, delivery: 'local:' + sessionId, status: 'running' }, tx);
    }) };
  return {
    prepare(fields) {
      turn++;
      const ownerInput = async () => ({ kind: 'session', sourceId: sessionId, authority, turn,
        messages: [{ id: 'ask-' + turn, text: '核对星桥项目讨论' }] });
      return projectMeeting({ ...service, ownerInput }, { action: 'prepare', projectId: 'project', ...fields });
    },
    confirm: ({ meetingId, revision, confirmationId }) => projectMeeting(service, { action: 'confirm', meetingId, expectedRevision: revision, confirmationId }),
    read: meetingId => projectMeeting(service, { action: 'read', meetingId }),
  };
}

it('日历遵循明确目标、唯一项目映射、默认的顺序，同名或不可写不回落，补问和卡片都说明讨论范围', async () => {
  const { prepare, read } = meetingService();
  const review = { latest: [{ confirmedAt: '2025-01-07' }], discussionsIncomplete: true, nextStep: '部分资料无法核实' };
  expect(await prepare({})).toMatchObject({ needs: 'time', review });
  sources.entries.push({ ...sources.entries[0], id: 'personal', name: '我的日历', resourceId: 'personal' });
  sources.defaults.calendar = 'personal';
  expect(await prepare({ start, end })).toMatchObject({ calendarName: '我的日历' });
  sources.mappings.push({ domain: 'calendar', kind: 'project', name: '星桥', sourceId: source.id });
  const mapped = await prepare({ start, end });
  expect(mapped).toMatchObject({ state: 'pending', calendarName: source.name, review });
  expect(await read(mapped.meetingId)).toMatchObject({ review });
  expect((await ctx.repos.projectMeetings.current(mapped.meetingId)).target.selectedBy).toBe('mapping');
  sources.entries[0].access = 'read';
  expect(await prepare({ start, end })).toMatchObject({ needs: 'calendar', calendarName: source.name, review });
  sources.entries[0].access = 'readwrite';
  await ctx.repos.projects.create({ id: 'another', name: '星桥', goal: '文稿' });
  expect(await prepare({ start, end })).toMatchObject({ needs: 'calendar', nextStep: expect.stringContaining('同名') });
  expect(await prepare({ start, end, sourceId: 'personal' })).toMatchObject({ state: 'pending', calendarName: '我的日历' });
});

it('企微登记可写、原创建可核对时允许改期和取消，取消后无法读取不宣称已核验', async () => {
  const { prepare, confirm, read } = meetingService();
  sources.entries.push({ ...sources.entries[0], id: 'wx', name: '企微', platform: 'wecom', resourceKind: 'authorized_scope', resourceId: 'authorized' });
  const writes = [];
  let event;
  const wecom = async args => {
    const action = args[2], arg = flag => args[args.indexOf(flag) + 1];
    if (action === 'get') return { data: { schedule_list: event ? [event] : [] } };
    writes.push(action);
    if (action === 'create') {
      event = { schedule_id: 'one', subject: arg('--subject'), begin_time: arg('--begin-time'), end_time: arg('--end-time'),
        attendees: [], reminders: JSON.parse(arg('--reminders')) };
      return { data: { schedule_id: 'one' } };
    }
    const body = JSON.parse(arg('--json'));
    expect(body.schedule_id).toBe('one');
    event = action === 'cancel' ? null : { ...event, ...body };
    return { data: {} };
  };
  const writer = new SourceCalendarWrites({ config: () => ({ sources, timeZone }), registry: ctx.registry,
    reader: new SourceCalendarReader({ timeZone: () => timeZone, wecom }), repos: () => ctx.repos,
    external: new ExternalOperations(() => ctx.repos.operations), wecom, gate: (_, run) => run() });
  const write = async card => {
    expect(card).toMatchObject({ state: 'pending', calendarName: '企微' });
    const { workId } = await confirm(card), item = await ctx.repos.workItems.get(workId);
    const grant = () => projectMeetingGrant(ctx, item, { action: card.action });
    const first = await grant();
    expect(first.allowed).toBe(true);
    await writer.write(item, card.action.slice(9), first.args, first.meeting.operationId,
      { ...first.meeting, check: async () => expect(await grant()).toEqual(first) });
    return read(card.meetingId);
  };
  const created = await write(await prepare({ start, end, sourceId: 'wx' }));
  expect(created).toMatchObject({ state: 'completed', eventId: 'one' });
  const meetingId = created.meetingId;
  const move = await prepare({ meetingId, expectedRevision: 1, start: end, end: '2099-12-14T09:00:00.000Z' });
  sources.entries[1].access = 'read';
  await expect(confirm(move)).rejects.toThrow();
  expect(writes).toEqual(['create']);
  sources.entries[1].access = 'readwrite';
  expect(await write(move)).toMatchObject({ state: 'completed', eventId: 'one', start: end });
  const cancel = await prepare({ meetingId, expectedRevision: 2, operation: 'cancel' });
  expect(await write(cancel)).toMatchObject({ state: 'check', eventId: 'one', accepted: true, verified: false });
  expect(writes).toEqual(['create', 'update', 'cancel']);
});

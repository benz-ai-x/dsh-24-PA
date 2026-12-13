import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ExternalOperations } from '../../lib/external-operations.js';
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
      identity: { platform: row.platform, ownerId: owner, authority: 'private-app' }, resource: { kind: 'calendar', id: row.resourceId },
      capabilities: { read: 'allowed', create: 'allowed', update: 'allowed', cancel: 'allowed' } }) });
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

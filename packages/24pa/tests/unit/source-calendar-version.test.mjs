import { afterEach, expect, it } from 'vitest';
import { ChangedWork } from '../../lib/ontology-business.js';
import { routingFixture } from '../helpers/routing-runtime.mjs';
import { calendarProof, frozenTarget } from '../../lib/source-write-proof.js';
import { calendarReminderMinutes } from '../../lib/source-calendar-version.js';

const cleanup = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f.cleanup(); });

const sourceId = 'legacy-calendar-feishu';
const createArgs = { sourceId, summary: '项目讨论', start: '2026-12-14T07:00:00.000Z', end: '2026-12-14T07:45:00.000Z', reminderMinutes: [30] };
const move = '2026-12-15T08:00:00.000Z';
const allowed = { check: async () => {} };

async function setup() {
  const f = await routingFixture({ stubLark: true, cliTimeoutMs: 20000, config: { calendarId: 'cal_original' } });
  cleanup.push(f);
  const { workItems, operations } = f.rt.repos;
  const work = id => workItems.insert({ id, title: '日程', instruction: '本人安排项目讨论', origin: 'local', role: 'calendar',
    parent_session_id: 'local', delivery: 'session:local', status: 'running' });
  const item = await work('create');
  const writer = f.rt.sourceCalendarWrites;
  const writes = async () => (await f.larkCalls()).filter(({ args }) => args[1] === 'events' && ['create', 'patch', 'delete'].includes(args[2])).map(({ args }) => args[2]);
  return { f, work, item, operations, writer, writes };
}

it('同一授权并发创建仅一次。引用改期保留时长和提醒，旧版本取消不覆盖新版本', async () => {
  const { f, work, item, operations, writer, writes } = await setup();
  const create = () => writer.write(item, 'create', createArgs, 'approved:create', allowed);
  const [first, second] = await Promise.all([create(), create()]);
  expect(first.observation).toMatchObject({ version: expect.stringMatching(/^[a-f0-9]{64}$/), observedAt: expect.any(String),
    start: createArgs.start, end: createArgs.end, reminderMinutes: [30] });
  expect(second.observation).toEqual(first.observation);
  expect((await operations.get(first.operationId)).attempt).toBe(2);
  expect(await writes()).toEqual(['create']);

  const { eventId, observation } = first;
  const guard = { ...allowed, expectedVersion: observation.version };
  const change = await work('move'), cancel = await work('cancel');
  const moved = await writer.write(change, 'update', { sourceId, eventId, start: move }, 'approved:move', guard);
  expect(moved).toMatchObject({ eventId, verification: { state: 'verified' },
    observation: { start: move, end: '2026-12-15T08:45:00.000Z', reminderMinutes: [30] } });
  expect(moved.observation.version).not.toBe(observation.version);
  await expect(writer.write(cancel, 'cancel', { sourceId, eventId }, 'approved:cancel', guard)).rejects.toThrow(/版本已变化/);
  expect(await operations.get('approved:cancel')).toBeNull();
  expect(await f.platformEvents()).toMatchObject([{ event_id: eventId, start: move, reminders: [{ minutes: 30 }] }]);
  expect((await create()).verification.state).toBe('conflict');
  const [current] = await f.platformEvents();
  await f.seedEvents([{ ...current, reminders: [] }]);
  const replay = await writer.write(change, 'update', { sourceId, eventId, start: move }, 'approved:move', guard);
  expect(replay.observation).toEqual(moved.observation);
  expect(replay.verification).toMatchObject({ state: 'conflict', differences: [expect.stringMatching(/提醒/)] });
  expect(await writes()).toEqual(['create', 'patch']);
  await f.restart();
  expect(await f.rt.repos.operations.get(first.operationId)).toMatchObject({ attempt: 2, receipt: { observation } });
  expect((await f.rt.repos.operations.get(moved.operationId)).receipt.observation).toEqual(moved.observation);
});

it('仅在原平台更改提醒也令旧引用失效，重放不刷新原授权所依据的版本', async () => {
  const { f, item, operations, writer, writes } = await setup();
  const first = await writer.write(item, 'create', createArgs, 'approved:create', allowed);
  const [event] = await f.platformEvents();
  await f.seedEvents([{ ...event, reminders: [{ minutes: 10 }] }]);
  const replay = await writer.write(item, 'create', createArgs, 'approved:create', allowed);
  expect(replay.verification.state).toBe('conflict');
  expect(replay.observation).toEqual(first.observation);
  const args = { sourceId, eventId: first.eventId, start: move };
  await expect(writer.write(item, 'update', args, 'approved:move', { ...allowed, expectedVersion: first.observation.version })).rejects.toThrow(/版本已变化/);
  expect((await operations.get(first.operationId)).receipt.observation).toEqual(first.observation);
  expect(await writes()).toEqual(['create']);
});

it('领取操作后、真正写入前撤权零写入，查已完成回执也复核同一交办及授权', async () => {
  const { item, operations, writer, writes } = await setup();
  const id = 'approved:create';
  const changed = new ChangedWork();
  const revoked = { check: async () => { if (await operations.get(id)) throw changed; } };
  await expect(writer.write(item, 'create', createArgs, id, revoked)).rejects.toBe(changed);
  expect(await writes()).toHaveLength(0);
  expect((await operations.get(id)).status).toBe('failed');
  await writer.write(item, 'create', createArgs, id, allowed);
  await expect(writer.write(item, 'create', createArgs, id, revoked)).rejects.toBe(changed);
  await expect(writer.write({ ...item, id: 'other' }, 'create', createArgs, id, allowed)).rejects.toThrow(/交办/);
  expect(await writes()).toEqual(['create']);
});

it('明确未执行的改期重试仍须匹配原操作变更前的版本', async () => {
  const { f, writer, item, operations, writes } = await setup();
  const { eventId } = await writer.write(item, 'create', createArgs, 'approved:create', allowed);
  const id = 'approved:move';
  const denied = { check: async () => { if (await operations.get(id)) throw new ChangedWork(); } };
  const args = { sourceId, eventId, start: move, end: '2026-12-15T08:45:00.000Z' };
  await expect(writer.write(item, 'update', args, id, denied)).rejects.toBeInstanceOf(ChangedWork);
  const previous = (await operations.get(id)).params;
  expect(previous).toMatchObject({ reminderMinutes: [30], before: { body: { summary: createArgs.summary }, startTime: createArgs.start } });
  const [original] = await f.platformEvents();
  await f.seedEvents([{ ...original, summary: '他人已改主题' }]);
  await expect(writer.write(item, 'update', args, id, allowed)).rejects.toThrow(/版本已变化/);
  expect((await operations.get(id)).params).toEqual(previous);
  expect(await writes()).toEqual(['create']);
});

it('平台已写但断线，先核对原操作，晚到的首次有效回读可作为引用依据', async () => {
  const { f, item, operations, writer, writes } = await setup();
  const id = 'approved:create';
  await f.larkNext({ loseNext: { command: 'calendar.events.create' } });
  const create = () => writer.write(item, 'create', createArgs, id, allowed);
  await expect(create()).rejects.toThrow();
  await expect(create()).rejects.toThrow(/待核对/);
  const row = await operations.get(id);
  expect(row.status).toBe('unknown');
  const proof = await calendarProof(row, frozenTarget(row), f.rt.sourceCalendarReader);
  expect(proof.by).toBe('found');
  await writer.completeWrite(row, proof);
  const saved = await operations.get(id);
  expect(saved.receipt).toMatchObject({ settledBy: 'found', observation: { reminderMinutes: [30] } });
  expect((await create()).observation).toEqual(saved.receipt.observation);
  expect(await writes()).toEqual(['create']);
});

it('旧回执缺少版本时不会用今天的观测补造', async () => {
  const { writer, item, operations, writes } = await setup();
  const first = await writer.write(item, 'create', createArgs);
  const replay = await writer.write(item, 'create', createArgs, undefined, allowed);
  expect(replay.operationId).toBe(first.operationId);
  expect((await operations.get(first.operationId)).receipt.observation).toBeUndefined();
  expect(await writes()).toEqual(['create']);
});

it('企微提醒按分钟归一，未知不当作已关闭，空数组和到点提醒可无损回传', () => {
  expect(calendarReminderMinutes('wecom', { is_remind: true, reminder_time: [-1800, 0] })).toEqual([0, 30]);
  expect(calendarReminderMinutes('wecom', { is_remind: false })).toEqual([]);
  expect(calendarReminderMinutes('wecom', {})).toBeNull();
  expect(calendarReminderMinutes('feishu', [{}])).toBeNull();
});

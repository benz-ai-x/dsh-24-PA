import { describe, expect, it } from 'vitest';
import { calendarProof, todoProof } from '../../lib/source-write-proof.js';
import { hash } from '../../lib/util.js';

describe('按原操作保存的渠道答复或原对象逐项核对', () => {
  const target = { platform: 'wecom', resource: { id: 'authorized' } };
  const id = 'op-1', guid = 'x';
  const before = { nativeId: guid, locator: { guid }, active: true, body: { status: 'open', ownerStatus: 'accept', summary: '任务' } };
  const replied = (params, answer) => ({ id, params, receipt: { _externalResult: answer } });
  const read = body => ({ object: async () => ({ ...before, body: { ...before.body, ...body } }) });

  it('单条日程未说明组织者的日历时不能把目标当作归属证据', async () => {
    const params = { kind: 'create', start: '2026-12-17T02:00Z', end: '2026-12-17T03:00Z', summary: '会', reminderMinutes: [] };
    const found = { active: true, body: params, roles: { values: ['organizer'] }, locator: { reminders: [], eventId: 'e1' } };
    const reader = { read: async () => ({ state: 'complete', items: [found] }) };
    const source = { platform: 'feishu', resource: { id: 'team' } };
    expect(await calendarProof({ params }, source, reader)).toHaveProperty('reason');
    found.locator.organizerCalendarId = 'team';
    expect(await calendarProof({ params }, source, reader)).toMatchObject({ by: 'found', eventId: 'e1' });
  });

  it.each([['complete', 'finished'], ['cancel', 'removed']])('本人原份额状态未知时不能确认 %s', async (kind, ownerStatus) => {
    const row = { id, params: { kind, effect: 'self', before: { ...before, body: { ...before.body, ownerStatus: null } }, guid } };
    expect(await todoProof(row, target, read({ ownerStatus }))).toHaveProperty('reason');
  });

  it('单个企微待办回执要有成功标记和相同的对象，不从清单猜测创建结果', async () => {
    const params = { kind: 'create' };
    for (const raw of [{ success: false, todo_id: guid }, { success: true, todo_id: 'other' }, {}, { localPlanningOnly: true }]) {
      expect(await todoProof(replied(params, { guid, raw }), target)).toHaveProperty('reason');
    }
    expect(await todoProof({ id, params }, target)).toHaveProperty('reason');
    expect(await todoProof(replied(params, { guid, raw: { success: true, todo_id: guid } }), target)).toMatchObject({ guid, by: 'returned' });
  });

  it.each([
    ['complete', 'whole', { status: 'completed' }, { ownerStatus: 'finished' }],
    ['complete', 'self', { ownerStatus: 'finished' }, { status: 'completed' }],
    ['cancel', 'whole', { status: 'canceled' }, { ownerStatus: 'removed' }],
    ['cancel', 'self', { ownerStatus: 'removed' }, { status: 'canceled' }],
  ])('待办 %s %s 必须与原操作影响范围相同', async (kind, effect, match, other) => {
    const row = { id, params: { kind, effect, before, guid } };
    expect(await todoProof(row, target, read(match))).toMatchObject({ guid, by: 'found' });
    expect(await todoProof(row, target, read(other))).toHaveProperty('reason');
  });

  it('改动前已经满足的效果不能证明本次写入，截止精度也要一致', async () => {
    const params = { kind: 'update', before, guid, values: { summary: '任务' } };
    expect(await todoProof({ id, params }, target, read({}))).toHaveProperty('reason');
    params.values.due = { dueDate: '2026-12-17', dueAt: null, dueHasTime: false };
    expect(await todoProof({ id, params }, target, read({ ...params.values.due, dueHasTime: true }))).toHaveProperty('reason');
    expect(await todoProof({ id, params }, target, read(params.values.due))).toMatchObject({ guid, by: 'found' });
  });

  it('企微仅凭原答复确认日程创建，修改可按原 ID 和快照核对，重复系列不能由一个实例证实', async () => {
    const eventId = 's1', params = { kind: 'create' };
    expect(await calendarProof({ id, params }, target)).toHaveProperty('reason');
    expect(await calendarProof(replied(params, { data: { schedule_id: eventId } }), target)).toMatchObject({ eventId, by: 'returned' });
    const update = { kind: 'update', eventId, before: { ...before, locator: { eventId } }, summary: '新主题' };
    const reader = { object: async () => ({ ...update.before, body: { summary: update.summary } }) };
    expect(await calendarProof({ params: update }, target, reader)).toMatchObject({ eventId, by: 'found' });
    expect(await calendarProof({ params: { ...update, repeatScope: 'all' } }, target, reader)).toHaveProperty('reason');
  });

  it('飞书清单待办创建证据不接受不同的创建键、清单或对象', async () => {
    const params = { kind: 'create' }, task = { guid, client_token: hash(id), tasklists: [{ tasklist_guid: 'list' }] };
    const check = patch => todoProof(replied(params, { guid, raw: { task: { ...task, ...patch } } }), { platform: 'feishu', resource: { id: 'list', kind: 'tasklist' } });
    expect(await check({})).toMatchObject({ guid, by: 'returned' });
    for (const difference of [{ guid: 'other' }, { tasklists: [] }, { client_token: 'other' }]) expect(await check(difference)).toHaveProperty('reason');
  });
});

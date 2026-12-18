import { expect, it } from 'vitest';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { withDiscussion } from '../helpers/project-discussion.mjs';
import { localDay } from '../../lib/calendar-time.js';

it('本人对话和桌面共用日程预览、确认与原件，修改和取消不重复新建', async () => {
  await withDiscussion(async f => {
    const { list, rpc, ask, field, rows, worker, until, writes } = f;
    const date = localDay(new Date(), 'Asia/Shanghai', 1).date;
    const slot = hour => ({ start: date + 'T' + hour + ':00:00+08:00', end: date + 'T' + (hour + 1) + ':00:00+08:00' });
    const prepare = { action: 'meeting_prepare', projectId: 'p-one' };
    const ids = card => ({ meetingId: card.meetingId, expectedRevision: card.revision, confirmationId: card.confirmationId });
    const reply = card => ask(card.confirmationText, { action: 'meeting_confirm', ...ids(card) });
    const panel = (card, action = 'confirm') => rpc('project.meeting', { action, ...ids(card) });
    const current = async () => (await list())[0];
    const waitResult = async () => {
      let last;
      return until(async () => {
        last = await current();
        return last?.state === 'completed' && last.delivery === 'delivered' && last;
      }).catch(async () => { throw new Error(JSON.stringify({ last, jobs: await rows('select status,progress from pa24.work_item'),
        ops: await rows('select action,status from pa24.action_operation'), tools: f.llm.log.slice(-4).map(row => row.toolResults.at(-1)?.slice(-500)) })); });
    };
    await f.associate();
    expect(await list()).toEqual([]);
    const partial = await ask('安排明天下午的项目讨论，整理上次会议的未完成事项', prepare);
    expect(partial).toContain('交样稿');
    expect(partial).toContain('"needs":"time"');
    expect(await writes()).toEqual([]);
    const preview = await ask('展陈的星桥项目，明天下午三点到四点', { ...prepare, ...slot(15) });
    const id = field(preview, 'meetingId');
    const first = await current();
    expect(first).toMatchObject({ meetingId: id, state: 'pending', revision: 1, confirmationId: field(preview, 'confirmationId') });
    expect(await ask('好', { action: 'meeting_confirm', ...ids(first) })).not.toContain('"working"');
    const edit = { ...prepare, meetingId: id, expectedRevision: 1, ...slot(16) };
    expect(await ask('先改成四点到五点', edit)).toContain('"revision":2');
    expect(await panel(first)).toMatchObject({ state: 'pending', revision: 2 });
    expect(await writes()).toEqual([]);
    const second = await current();
    await worker('calendar_create');
    const both = await Promise.all([reply(second), panel(second)]);
    expect(both[0]).toContain(both[1].workId);
    const created = await waitResult();
    expect(created).toMatchObject({ accepted: true, verified: true, revision: 2, start: new Date(slot(16).start).toISOString() });
    expect((await panel(second)).operationId).toBe(created.operationId);
    expect((await writes()).map(call => call[2])).toEqual(['create']);
    // The CLI returned, but the local receipt was not committed before restart.
    const loseReceipt = (card, receipt) => rows("update pa24.action_operation set status='unknown', receipt=$2 where id=$1",
      [card.operationId, JSON.stringify(receipt)]);
    const saved = event_id => ({ _externalResult: { data: { event: { event_id } } } });
    const receipt = async card => (await rows('select status, receipt from pa24.action_operation where id=$1', [card.operationId]))[0];
    await loseReceipt(created, saved(created.eventId));
    await f.reboot();
    expect(await receipt(created)).toMatchObject({ status: 'succeeded', receipt: { settledBy: 'returned', eventId: created.eventId } });
    expect(await current()).toMatchObject({ state: 'completed', workId: created.workId, operationId: created.operationId });
    const follow = await ask('为什么安排在四点，上次答应的事项是什么？', { action: 'meeting_read', meetingId: id });
    expect(follow).toContain('交样稿'); expect(follow).toContain(created.operationId);
    await ask('改到明天下午五点到六点', { ...edit, expectedRevision: 2, ...slot(17) });
    const next = await current();
    expect(next).toMatchObject({ revision: 3, state: 'pending', previous: { operationId: created.operationId } });
    await worker('calendar_update');
    expect(await reply(next)).toContain('"workId"');
    const moved = await waitResult();
    expect(moved.eventId).toBe(created.eventId);
    expect(moved.start).toBe(new Date(slot(17).start).toISOString());
    // A mismatched reply is never accepted. The explicit desktop check
    // can use the original object's changed time if the reply was lost.
    await loseReceipt(moved, saved('unrelated'));
    const inspect = () => f.host.api('work.inspect', { workspaceBinding: f.binding, workId: moved.workId });
    const detail = await inspect();
    expect(detail.unsettled).toMatchObject([{ operationId: moved.operationId }]);
    const recheck = () => rpc('work.recheck', { expectedRevision: detail.work.revision, workId: moved.workId });
    expect((await recheck()).checks).toMatchObject([{ outcome: 'unresolved' }]);
    expect((await receipt(moved)).status).toBe('unknown');
    await loseReceipt(moved, {});
    expect((await recheck()).checks).toMatchObject([{ outcome: 'settled', by: 'found', eventId: created.eventId }]);
    expect((await recheck()).checks).toEqual([]);
    expect((await inspect()).work.status).toBe(detail.work.status);
    const cancel = { action: 'meeting_prepare', meetingId: id, operation: 'cancel', expectedRevision: 3 };
    await ask('取消这场讨论，先让我看看', cancel);
    expect(await panel(await current(), 'dismiss')).toMatchObject({ state: 'dismissed' });
    expect((await writes()).map(call => call[2])).toEqual(['create', 'patch']);
    await ask('确定要取消原日程，重新预览', { ...cancel, expectedRevision: 4 });
    await worker('calendar_cancel');
    await panel(await current());
    const cancelled = await waitResult();
    expect(cancelled).toMatchObject({ action: 'calendar_cancel', eventId: created.eventId });
    await loseReceipt(cancelled, saved(created.eventId));
    await f.reboot();
    expect(await receipt(cancelled)).toMatchObject({ status: 'succeeded', receipt: {
      settledBy: 'returned', eventId: created.eventId, cancellationReadback: { active: false },
    } });
    expect((await writes()).map(call => call[2])).toEqual(['create', 'patch', 'delete']);
    expect(await rows("select id from pa24.work_item where id like 'pa24-work-calendar-project-%'")).toHaveLength(3);
    expect(await rows("select * from pa24.project_meeting where state='confirmed'")).toHaveLength(3);
    expect(await rows('select * from pa24.task')).toHaveLength(0);
    await ask('明天下午新安排一场项目讨论', { ...prepare, ...slot(18) });
    const stale = (await list()).find(card => card.state === 'pending');
    expect(stale).toMatchObject({ state: 'pending', revision: 1 });
    const before = await rows('select id from pa24.work_item order by id');
    const { workspace } = await f.host.api('snapshot');
    const updated = await rpc('workspace.config-update', {
      config: { enabledWorkers: workspace.config.enabledWorkers.filter(role => role !== 'calendar') },
    });
    expect(updated.workspace.localSessionId).toBe(workspace.localSessionId);
    const previousBinding = f.binding;
    await expect(f.host.api('action', { type: 'project.meeting', action: 'confirm',
      ...ids(stale), workspaceBinding: updated.workspaceBinding })).rejects.toThrow(/已变化|重新核对|重新查看/);
    expect(await reply(stale)).not.toContain('"workId"');
    expect(await rows('select id from pa24.work_item order by id')).toEqual(before);
    const alternate = join(f.root, 'alternate-workspace');
    const switched = await f.host.api('action', { type: 'workspace.bind', path: alternate, workspaceBinding: updated.workspaceBinding });
    expect(switched.workspaceBinding).not.toBe(previousBinding);
    const check = new SqliteDb(join(alternate, 'data', 'pa24.db'));
    try {
      await expect(panel(stale)).rejects.toThrow(/工作区已切换/);
      expect((await check.query('select id from pa24.work_item')).rows).toEqual([]);
      expect(await rows('select id from pa24.work_item order by id')).toEqual(before);
      expect(await rows("select state from pa24.project_meeting where meeting_id=$1", [stale.meetingId])).toContainEqual({ state: 'pending' });
      expect((await writes()).map(call => call[2])).toEqual(['create', 'patch', 'delete']);
    } finally { await check.close(); }

  });
}, 150000);

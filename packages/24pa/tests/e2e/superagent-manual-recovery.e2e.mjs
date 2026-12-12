import { afterEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { manualRecovery } from '../helpers/manual-recovery.mjs';

const cleanup = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

it('原操作现在核对与受管业务 Skill 结果补投分别办理，原日程只写一次，投递仍到原身份', async () => {
  const f = await manualRecovery(cleanup);
  const { host, workId, runId, binding: workspaceBinding } = f;
  const item = () => host.api('work.inspect', { workspaceBinding, workId });
  const skill = () => host.api('skills.run', { workspaceBinding, runId });
  const recheck = async () => host.api('action', { type: 'work.recheck', workspaceBinding, workId, expectedRevision: (await item()).work.revision });
  const before = f.operation(), original = f.result();
  const reads = async () => (await f.larkCalls()).filter(call => call.args[2] === 'instance_view').length;
  const atStart = await reads();
  const detail = await item();
  expect(detail.unsettled).toMatchObject([{ operationId: before.id, target: '团队日历（cal-team）' }]);
  expect(await reads()).toBe(atStart);

  await f.larkNext({ calendarFailures: ['cal_team'] });
  expect((await recheck()).checks).toMatchObject([{ operationId: before.id, outcome: 'unresolved' }]);
  expect(f.operation().status).toBe('unknown');
  expect((await item()).unsettled[0].checked.reason).toBeTruthy();
  await f.larkNext({});
  expect((await recheck()).checks).toMatchObject([{ operationId: before.id, outcome: 'settled' }]);
  expect(f.operation()).toMatchObject({ id: before.id, status: 'succeeded' });
  expect((await item()).unsettled).toEqual([]);
  expect((await item()).work.status).toBe(detail.work.status);
  expect(f.result()).toEqual(original);

  const retry = async () => {
    const result = await skill(), [target] = result.deliveries[0].deliveries;
    expect(target.outbox).toMatchObject({ id: original.id, channel: 'feishu', target: 'ou_test_owner', dedup_key: original.dedup_key });
    return host.api('action', { type: 'plan.delivery', workspaceBinding, requestId: randomUUID(), confirm: true, op: 'retry',
      runId, outboxId: target.outbox_id, fingerprint: target.fingerprint });
  };
  for (const state of [['unknown'], ['failed', 'om_seen'], ['failed', null, { basis: 'owner_visible' }]]) {
    f.setDelivery(...state);
    await expect(retry()).rejects.toThrow('只有明确未发送');
    expect(f.result()).toMatchObject({ status: state[0], attempts: 3 });
  }
  f.setDelivery('failed');
  await retry();
  await host.waitUntil(() => f.result().status === 'sent', { label: '原 Skill 结果补投送达' });
  expect(f.result()).toMatchObject({ id: original.id, target: original.target, dedup_key: original.dedup_key, message_id: expect.any(String), attempts: 1 });
  expect((await skill()).run.delivery_status).toBe('sent');
  expect(f.count('worker_run')).toBe(1);
  expect(f.count('skill_run')).toBe(1);
  expect(f.count('action_operation')).toBe(1);
  expect((await f.larkCalls()).filter(call => call.args[2] === 'create')).toHaveLength(1);
  expect(await f.platformEvents()).toHaveLength(1);
  console.log('现在核对与补投', JSON.stringify({ workId, runId, operation: before.id, outbox: original.id, key: original.dedup_key, target: original.target, reads: await reads(), messageId: f.result().message_id }));
});

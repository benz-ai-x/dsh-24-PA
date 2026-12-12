import { sessionEvents } from '../helpers/executor-samples.mjs';
// The model request is in flight on the real Lead. Only the model and platform are doubles.
import { afterEach, expect, it } from 'vitest';
import { routingBoot } from '../helpers/routing-e2e.mjs';

const cleanup = [];
const boot = routingBoot(cleanup);
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

it('Lead 已收到消息但尚未决定就丢进程，在同一事件上重排并只答复一次', async () => {
  const hold = Promise.withResolvers();
  let calls = 0;
  const f = await boot({ entry: true, script: { steps: [{ text: '中断' }, { text: '已核对日程' }] },
    beforeReply: async () => { if (++calls === 1) await hold.promise; } });
  try {
    await f.inject('om_eval');
    await f.host.waitUntil(() => calls === 1 && f.count('routing_eval', 'where delivered_at is not null') === 1, {label: 'Lead 取用原消息'});
    const child = f.host.child;
    await new Promise(resolve => { child.once('exit', resolve); child.kill('SIGKILL'); });
  } finally { hold.resolve(); }
  await f.relaunch({});
  await f.host.waitUntil(() => f.count('outbox', "where status='sent'") > 0, { label: '重启后的答复', timeoutMs: 30000 });
  expect(calls).toBe(2);
  const session = f.rows('select target_session from pa24_inbox')[0].target_session;
  const inputs = sessionEvents(f.hostRoot, session).filter(e => e.type === 'user/message').map(e => e.data.source?.rpcId).filter(Boolean);
  expect(inputs).toEqual(['feishu:om_eval', expect.stringMatching(/^feishu-eval:eval-/)]);
  expect(f.rows('select seq, reason from pa24_routing_eval order by seq')).toEqual([{ seq: 1, reason: 'expired' }, { seq: 2, reason: 'answered' }]);
  expect(f.count('trigger_event')).toBe(1);
  expect(f.count('work_item')).toBe(0);
  expect(f.rows('select dedup_key,content from pa24_outbox')).toEqual([expect.objectContaining({ dedup_key: expect.stringMatching(/^reply:om_eval:/), content: expect.stringContaining('已核对日程') })]);
});

it('Lead 回合报错，重新评估这条消息，不发送失败回合的产物', async () => {
  const f = await boot({ entry: true, script: { steps: [
    { httpError: { status: 400, type: 'invalid_request_error', message: 'isolated failure' } }, { text: '核对完成' },
  ] } });
  await f.inject('om_failed');
  await f.host.waitUntil(() => f.count('outbox', "where status='sent'") > 0, { label: '重排后的答复', timeoutMs: 30000 });
  expect(f.rows('select seq, reason from pa24_routing_eval order by seq')).toEqual([{ seq: 1, reason: 'expired' }, { seq: 2, reason: 'answered' }]);
  expect(f.rows('select content from pa24_outbox')).toEqual([{ content: expect.stringContaining('核对完成') }]);
});

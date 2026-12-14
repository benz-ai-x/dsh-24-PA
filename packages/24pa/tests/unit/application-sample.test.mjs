import { it, expect, vi } from 'vitest';
import { ApplicationSamples, sampleReceipt, sampleReference, sampleHistory } from '../../lib/application-sample.js';

const result = structuredContent => ({ isError: false, value: { structuredContent } });
const meeting = { minutes_id: 'meeting', account_id: 'owner', title: '周例会', summary: '本周事项' };
const name = 'mcp__qwennote__get_minutes_ai_summary';
const definition = () => ({ parameters: { type: 'object', properties: { minutes_id: { type: 'string' } }, required: ['minutes_id'] } });
const request = { app: 'qwennote', reference: 'meeting' };
function fixture() {
  const samples = new ApplicationSamples();
  const controller = new AbortController();
  const tools = { get: vi.fn().mockReturnValue(definition()), execute: vi.fn(async ({ calls }) =>
    ({ results: [{ callId: calls[0].id, result: result(meeting) }] })) };
  const server = { name: 'qwennote', status: { state: 'connected' } };
  const state = new Map();
  const health = { monitor: key => state.get(key), saveMonitor: vi.fn((key, value) => state.set(key, value)) };
  const scope = { current: () => true, allowed: [name], active: [name], ctx: { get: n => n === 'tools' ? tools : { list: () => [server] } },
    health, owner: 'owner', binding: 'b', sessionId: 's', version: 'v' };
  const check = (props = {}) => samples.check({ ...request, ...props }, scope, {}, controller.signal);
  return { tools, scope, controller, check, server, health };
}

it('仅接受单一编号或规范文档链接，剥离分享参数', () => {
  expect(sampleReference('docs', ' https://docs.qq.com/doc/D_1?private=1#x ')).toBe('D_1');
  for (const value of ['', 0, '1,2', 'https://example.com/doc/1', 'https://docs.qq.com/sheet/1', 'https://docs.qq.com/doc/1/2']) {
    expect(sampleReference('docs', value)).toBeNull();
    expect(sampleReference('qwennote', value)).toBeNull();
  }
});

it.each([
  ['denied', { error: { code: 403 } }], ['login', { error: '401' }], ['removed', { error: '404' }],
  ['expired', { error: 'login expired' }], ['cancelled', { error: 'cancelled' }],
  ['failed', { content: '文字', file_id: 'other' }], ['failed', { content: '文字', records: [] }],
  ['partial', { content: '文字', partial: true }], ['partial', { has_more: true }], ['empty', { content: ' ' }],
  ['failed', {}], ['failed', 'plain text'], ['failed', [{ content: '文字' }]],
])('不把错误、空白、未核实或不完整的文档当成已读 %s %j', (state, payload) => {
  const value = sampleReceipt('docs', 'file_id', 'D1', result(payload));
  expect(value.state).toBe(state);
  expect(value.excerpt).toBeUndefined();
});

it('听记必须是一份本人可读的同编号资料，结果中不含账号', () => {
  const receipt = value => sampleReceipt('qwennote', 'minutes_id', 'meeting', result(value));
  expect(receipt(meeting)).toEqual({ state: 'read', title: '周例会', excerpt: '本周事项', length: 4 });
  for (const change of [{ minutes_id: 'other' }, { account_id: '' }, { summary: 'null' }, { other: 'extra' }]) {
    expect(receipt({ ...meeting, ...change })).toEqual({ state: 'failed' });
  }
  expect(sampleReceipt('qwennote', 'minutes_id', 'meeting', { isError: true, error: { code: 'APPROVAL_REJECTED', message: 'private' } }))
    .toEqual({ state: 'denied' });
});

it('等待登录、服务中断、禁用、未挂载与工具参数未知都不得发起读取', async () => {
  const { check, tools, server, scope } = fixture();
  server.status.state = 'waiting-authorization';
  expect(await check()).toEqual({ state: 'login' });
  server.status.state = 'failed';
  expect(await check()).toEqual({ state: 'unavailable' });
  server.status.state = 'connected';
  scope.allowed = [];
  expect(await check()).toEqual({ state: 'disabled' });
  scope.allowed = [name];
  scope.active = [];
  expect(await check()).toEqual({ state: 'unmounted' });
  scope.active = [name];
  tools.get.mockReturnValue({ parameters: {} });
  expect(await check()).toEqual({ state: 'unmounted' });
  scope.current = () => false;
  expect(await check()).toEqual({ state: 'stale' });
  expect(tools.execute).not.toHaveBeenCalled();
});

it('确认和资料、会话、版本及工具实例绑定，撤销或到期作废', async () => {
  const { check, tools, scope } = fixture();
  const confirm = async () => ({ confirm: true, token: (await check()).token });
  const approval = await confirm();
  expect((await check({ ...approval, reference: 'other' })).state).toBe('stale');
  expect((await check({ ...approval, cancel: true })).state).toBe('cancelled');
  expect((await check(approval)).state).toBe('stale');
  const older = await confirm();
  scope.version = 'v2';
  expect((await check(older)).state).toBe('stale');
  const former = await confirm();
  tools.get.mockReturnValue(definition());
  expect((await check(former)).state).toBe('stale');
  const first = await confirm();
  const last = await confirm();
  expect((await check(first)).state).toBe('stale');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120001);
  try { expect((await check(last)).state).toBe('stale'); } finally { clock.mockRestore(); }
  expect(tools.execute).not.toHaveBeenCalled();
});

it('仅保存历史结果和时间，其他会话不可见，重放不重复读取', async () => {
  const { check, tools, health, scope } = fixture();
  const confirm = { confirm: true, token: (await check()).token };
  const receipt = await check(confirm);
  expect(receipt.state).toBe('read');
  expect((await check(confirm)).state).toBe('stale');
  expect(tools.execute).toHaveBeenCalledOnce();
  expect(health.saveMonitor).toHaveBeenCalledWith(expect.any(String), { state: 'read', checkedAt: receipt.checkedAt });
  expect((await sampleHistory(health, scope)).qwennote).toEqual({ state: 'read', checkedAt: receipt.checkedAt });
  expect((await sampleHistory(health, { ...scope, sessionId: 'other' })).qwennote).toBeNull();
});

it('读取时授权撤回，不返回内容也不留下通过标记', async () => {
  const { check, tools, health, scope } = fixture();
  const confirm = { confirm: true, token: (await check()).token };
  tools.execute.mockImplementationOnce(({ calls }) => {
    scope.current = () => false;
    return { results: [{ callId: calls[0].id, result: result(meeting) }] };
  });
  expect(await check(confirm)).toEqual({ state: 'stale' });
  expect(health.saveMonitor).not.toHaveBeenCalled();
});

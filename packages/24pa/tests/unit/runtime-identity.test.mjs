import { WecomCliError } from '../../lib/wecom.js';
import { afterEach, expect, it } from 'vitest';
import { chmod } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fixture, join, writeFile } from '../helpers/runtime.mjs';

const cleanups = [];
afterEach(async () => { for (const clean of cleanups.splice(0)) await clean(); });
async function setup() {
  const f = await fixture(); cleanups.push(f.cleanup);
  const state = join(f.root, 'wecom.json'), bin = join(f.root, 'wecom-cli');
  await writeFile(state, JSON.stringify({ ownerUserid: 'wou_owner' }));
  await writeFile(bin, '#!/usr/bin/env node\nprocess.env.PA24_WECOM_STUB_STATE=' + JSON.stringify(state) + ';\nawait import(' + JSON.stringify(resolve('tests/helpers/stub-wecom-cli.mjs')) + ');\n');
  await chmod(bin, 0o755); f.options.wecomCliBin = bin;
  const workspace = await f.workspace('identity', { mode: 'feishu', ownerOpenId: 'owner', folderToken: 'folder', tasklistId: 'tasks', notifyChannel: 'wecom', calendarChannel: 'wecom', todoChannel: 'wecom' });
  await f.rt.bind(workspace);
  return { ...f, state, workspace };
}
const authorize = rt => rt.taskPlanAccess.authorize({ selectors: {}, delivery: { channel: 'wecom' } }, { contract: { actions: [] } }, null);

it('健康检查前冻结的企微投递在首次检查、重复检查及重启后均保持有效', async () => {
  const f = await setup(), authorization = await authorize(f.rt);
  await f.rt.taskPlanAccess.verify(authorization);
  expect((await f.rt.connectionDiagnostics.verifyWecom()).identity.state).toBe('ok');
  await f.rt.taskPlanAccess.verify(authorization);
  expect((await f.rt.connectionDiagnostics.verifyWecom()).identity.state).toBe('ok');
  await f.rt.taskPlanAccess.verify(authorization);
  const rt = f.make(); await rt.bind(f.workspace);
  await rt.taskPlanAccess.verify(authorization);
  expect((await rt.repos.health.identity('wecom')).changed).toBe(false);
});
it('来源先核验即建立稳定身份；换机器人后旧缓存和新投递授权均被阻断', async () => {
  const f = await setup(), id = (await f.rt.workspaceSources.registry.list()).entries.find(row => row.platform === 'wecom' && row.domain === 'calendar').id;
  expect((await f.rt.workspaceSources.registry.check(id)).state).toBe('verified');
  expect((await f.rt.workspaceSources.registry.list()).entries.find(row => row.id === id).status).toBe('verified');
  const original = await authorize(f.rt);
  await writeFile(f.state, JSON.stringify({ ownerUserid: 'wou_owner', botId: 'other-bot' }));
  expect((await f.rt.connectionDiagnostics.verifyWecom()).identity.state).toBe('error');
  expect((await f.rt.workspaceSources.registry.list()).entries.find(row => row.id === id).status).toBe('pending');
  await expect(f.rt.taskPlanAccess.verify(original)).rejects.toThrow(/绑定已改变/);
  await expect(authorize(f.rt)).rejects.toThrow(/绑定已改变/);
  expect((await f.rt.workspaceSources.registry.check(id)).state).toBe('failed');
  const rt = f.make(); await rt.bind(f.workspace);
  await expect(authorize(rt)).rejects.toThrow(/绑定已改变/);
});

it.each(['calendar', 'todo'])('全量检查中 %s 的回执换绑，撤回本轮通过结果并停止读取', async domain => {
  const { rt } = await setup();
  const calls = [], original = rt.wecomChannels.wecomRun.bind(rt.wecomChannels);
  rt.wecomChannels.wecomRun = async args => {
    calls.push(args[0]);
    if (args[0] !== domain) return original(args);
    return { raw: { extra_identity_context: '授权真人用户身份： 名字：本人 ID：wou_owner 机器人身份： 名字：新 ID：bot-other' } };
  };
  const result = await rt.connectionDiagnostics.verifyWecom();
  expect(calls.at(-1)).toBe(domain);
  expect(result.identity.state).toBe('error');
  expect(result.services.every(service => service.state === 'error')).toBe(true);
  expect((await rt.repos.health.identity('wecom')).changed).toBe(true);
  const links = await rt.applicationAccess.list(rt.snapshot().workspaceBinding);
  for (const scope of ['wecom.identity', 'wecom.calendar', 'wecom.todo']) expect(links.proofs[scope].state).toBe('fault');
});

it.each(['identity', 'calendar'])('全量检查 %s 的平台原文和 OAuth 回调不进诊断与健康记录', async domain => {
  const { rt } = await setup();
  const original = rt.wecomChannels.wecomRun.bind(rt.wecomChannels);
  rt.wecomChannels.wecomRun = async args => {
    if (args[0] !== domain) return original(args);
    throw new WecomCliError('PRIVATE', 'failed', 850003, '使用链接 https://work.weixin.qq.com/auth?%2563ode=SECRET');
  };
  const result = await rt.connectionDiagnostics.verifyWecom();
  if (domain === 'calendar') {
    expect(result.services[0].state).toBe('expired');
    expect(result.services[1].state).toBe('ok');
  } else expect(result.identity.state).toBe('error');
  expect(JSON.stringify([result, await rt.repos.health.latest()])).not.toMatch(/PRIVATE|SECRET|work\.weixin/);
});

it('全量巡检遇到换绑不能把新机器人的续期链接写入健康记录或交给原主人', async () => {
  const { rt } = await setup();
  const original = rt.wecomChannels.wecomRun.bind(rt.wecomChannels);
  let switched = false;
  rt.wecomChannels.wecomRun = async args => {
    if (args[0] === 'todo') {
      switched = true;
      throw new WecomCliError('expired', 'failed', 850003, 'https://work.weixin.qq.com/ai/aiHelper/authorizationList?type=5');
    }
    if (switched) return { raw: { extra_identity_context: '授权真人用户身份： 名字：本人 ID：wou_owner 机器人身份： 名字：新 ID：bot-other' } };
    return original(args);
  };
  const result = await rt.connectionDiagnostics.verifyWecom();
  expect(result.identity.state).toBe('error');
  expect(result.services.every(service => service.state === 'error')).toBe(true);
  expect(JSON.stringify([result, await rt.repos.health.latest()])).not.toContain('authorizationList');
});

it.each(['type=2&aibotid=other', 'type=2&type=5', 'type=5'])('巡检发现日程续期链接归属不明，只提示本人手动处理 %s', async query => {
  const { rt } = await setup();
  const original = rt.wecomChannels.wecomRun.bind(rt.wecomChannels);
  rt.wecomChannels.wecomRun = async args => {
    if (args[0] === 'calendar') throw new WecomCliError('expired', 'failed', 850003,
      'https://work.weixin.qq.com/ai/aiHelper/authorizationList?' + query);
    return original(args);
  };
  const result = await rt.connectionDiagnostics.verifyWecom();
  expect(result.services.find(service => service.id === 'calendar')).toMatchObject({ state: 'expired' });
  expect(result.nextSteps.join(' ')).toMatch(/本人.*企业微信.*日程/);
  expect(JSON.stringify([result, await rt.repos.health.latest()])).not.toContain('authorizationList');
});

it.each(['manual', 'mixed'])('六小时巡检发给本人的提醒只包含各项能使用的指引 %s', async mode => {
  const { rt } = await setup();
  const original = rt.wecomChannels.wecomRun.bind(rt.wecomChannels);
  const todoLink = 'https://work.weixin.qq.com/ai/aiHelper/authorizationList?type=5';
  rt.wecomChannels.wecomRun = async args => {
    if (args[0] === 'identity') return original(args);
    const link = args[0] === 'todo' && mode === 'mixed' ? todoLink :
      'https://work.weixin.qq.com/ai/aiHelper/authorizationList?type=2&aibotid=123&str_aibotid=bot-stub-1';
    throw new WecomCliError('expired', 'failed', 850003, link);
  };
  await rt.connectionHealth.monitorWecom();
  const notice = (await rt.repos.outbox.recent()).find(row => row.dedup_key.startsWith('health-wecom:'));
  expect(notice.content.text).toContain('工作台 → 智能机器人 → 对应机器人 → 授权管理');
  expect(notice.content.text).not.toContain('aibotid');
  expect(notice.content.text).toContain('联系创建者');
  expect(notice.content.text).toContain('勿转发');
  if (mode === 'mixed') expect(notice.content.text).toContain(todoLink);
  else expect(notice.content.text).not.toMatch(/https:|打开链接/);
});

it.each(['calendar', 'identity'])('企微全量检查保留 %s 超时原因，旧版 error 状态与账号边界不变', async domain => {
  const { rt } = await setup();
  const original = rt.wecomChannels.wecomRun.bind(rt.wecomChannels);
  rt.wecomChannels.wecomRun = async args => {
    if (args[0] === domain) throw new WecomCliError('PRIVATE', 'unknown');
    return original(args);
  };
  const report = await rt.connectionDiagnostics.verifyWecom();
  expect(domain === 'calendar' ? report.services[0] : report.identity).toMatchObject({ state: 'error', reason: 'timeout' });
  const evidence = (await rt.connectionHealth.snapshot()).evidence;
  expect(evidence.find(row => row.scope === 'wecom.calendar')).toMatchObject({
    state: 'fault', detail: { result: 'timeout', identityVerified: domain === 'calendar' },
  });
  expect(JSON.stringify([report, evidence])).not.toContain('PRIVATE');
});

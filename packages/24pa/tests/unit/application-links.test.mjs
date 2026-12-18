import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CliUnavailableError } from '../../lib/cli-source.js';
import { action } from '../../lib/panel.js';
import { appEvidence, appTools } from '../../lib/application-links.js';
import { WecomCliError, wecomTodoListArgs } from '../../lib/wecom.js';
import { fixture } from '../helpers/runtime.mjs';

let f, request, run, read;
beforeEach(async () => {
  f = await fixture({ wecomCliBin: process.execPath });
  await f.rt.start();
  const { workspaceBinding, workspace } = await action(f.rt, { type: 'workspace.start', setupToken: f.rt.snapshot().setupToken }, f.rt);
  read = () => f.rt.applicationAccess.list(workspaceBinding);
  request = (scope, extra) => action(f.rt, { type: 'application.check', scope, workspaceBinding, configVersion: workspace.configVersion, ...extra }, f.rt);
  run = vi.spyOn(f.rt.wecomChannels, 'wecomRun').mockResolvedValue({
    raw: { extra_identity_context: '授权真人用户身份： 名字：本人 ID：current-user 机器人身份： 名字：私助 ID：bot-a' }, data: {},
  });
});
afterEach(async () => { await f.cleanup(); });

it('只读汇总与本工作区绑定，失效配置、未启用来源和推送不执行检查', async () => {
  expect((await read()).proofs['wecom.calendar'].state).toBe('unchecked');
  await expect(f.rt.applicationAccess.list('old')).rejects.toThrow();
  await expect(request('wecom.todo', { configVersion: 'old' })).rejects.toThrow(/配置/);
  await expect(request('wecom.todo', { workspaceBinding: 'old' })).rejects.toThrow();
  await expect(request('wecom.push')).rejects.toThrow(/未知/);
  await expect(request('source:absent')).rejects.toThrow(/未启用/);
  expect(run).not.toHaveBeenCalled();
});

it('按项核验，已过期的待办不会拖累日程，恢复仅回读这一项，续期链接不进历史', async () => {
  const url = 'https://work.weixin.qq.com/auth?service=tasks';
  run.mockResolvedValueOnce(await run.getMockImplementation()()).mockRejectedValueOnce(new WecomCliError('raw-private', 'failed', 850003, url));
  expect(await request('wecom.todo')).toMatchObject({ state: 'expired', renewal: url, identityVerified: true });
  expect(await request('wecom.calendar')).toMatchObject({ state: 'verified' });
  const first = await read();
  expect(first.proofs['wecom.calendar'].state).toBe('verified');
  expect(first.proofs['wecom.todo'].state).toBe('fault');
  expect(first.proofs['wecom.todo'].reason).toBe('expired');
  expect(JSON.stringify(first)).not.toMatch(/raw-private|work.weixin/);
  expect(JSON.stringify(await f.rt.repos.health.latest())).not.toMatch(/raw-private|work.weixin/);
  expect(await request('wecom.todo')).toMatchObject({ state: 'verified' });
  expect((await read()).proofs['wecom.todo'].state).toBe('verified');
  const services = run.mock.calls.map(([argv]) => argv).filter(args => args[0] !== 'identity');
  expect(services).toEqual([wecomTodoListArgs(1), ['calendar', 'schedules', 'list'], wecomTodoListArgs(1)]);
});

it.each([[850002, 'unauthorized'], [853006, 'unavailable'], [undefined, 'timeout']])('授权拒绝、未开放和超时均不泄露原始输出 %s', async (code, state) => {
  for (const url of ['https://work.weixin.qq.com.example.org/auth', 'https://work.weixin.qq.com/auth?code=PRIVATE']) {
    run.mockResolvedValueOnce(await run.getMockImplementation()()).mockRejectedValueOnce(new WecomCliError('PRIVATE', code ? 'failed' : 'unknown', code, url));
    const result = await request('wecom.calendar');
    expect(result.state).toBe(state);
    expect(result).not.toHaveProperty('renewal');
    expect(JSON.stringify(await read())).not.toContain('PRIVATE');
  }
});

it.each(['code=PRIVATE', 'redirect=https%3A%2F%2Fexample.org', '%2563ode=PRIVATE', 'type=1#PRIVATE', 'service=%2570%2577'])('过期续期页拒绝回调和嵌套跳转 %s', async query => {
  const url = 'https://work.weixin.qq.com/ai/aiHelper/authorizationList?' + query;
  run.mockResolvedValueOnce(await run.getMockImplementation()()).mockRejectedValueOnce(new WecomCliError('PRIVATE', 'failed', 850003, url));
  const result = await request('wecom.todo');
  expect(result.state).toBe('expired');
  expect(result).not.toHaveProperty('renewal');
});

it('机器人更换立即停止，不调用业务接口，不改原身份', async () => {
  expect((await request('wecom.calendar')).state).toBe('verified');
  run.mockResolvedValueOnce({ raw: { extra_identity_context: '授权真人用户身份： 名字：本人 ID：current-user 机器人身份： 名字：新 ID：bot-b' } });
  expect((await request('wecom.todo')).state).toBe('changed');
  const links = await read();
  expect(links.changed).toBe(true);
  expect(links.proofs['wecom.calendar'].state).toBe('stale');
  expect((await f.rt.repos.health.identity('wecom')).accepted.authority).toBe('bot:bot-a');
  expect(run).toHaveBeenCalledTimes(4);
});

it('旧证据、错误身份及未挂载工具均不提供可用结论', () => {
  const checkedAt = new Date().toISOString();
  const source = { id: 'a', platform: 'feishu', domain: 'calendar', enabled: true, evidence: { state: 'verified', capabilities: { read: 'allowed' }, checkedAt } };
  const snapshot = { configVersion: 'new', evidence: [
    { scope: 'feishu.identity', state: 'fault', checkedAt, configVersion: 'new' },
    { scope: 'feishu.resource:folder', state: 'verified', checkedAt, configVersion: 'new' },
    { scope: 'wecom.calendar', state: 'verified', checkedAt, configVersion: 'old' },
    { scope: 'wecom.todo', state: 'verified', checkedAt: '2020-01-01', configVersion: 'new' },
    { scope: 'wecom.identity', state: 'fault', checkedAt: '2020-01-01', configVersion: 'new', detail: { result: 'expired' } },
  ] };
  const links = appEvidence(snapshot, { config: { defaults: {} }, entries: [source] });
  expect(links.sources[0].state).toBe('stale');
  for (const name of ['wecom.calendar', 'wecom.todo', 'feishu.resource:folder']) expect(links.proofs[name].state).toBe('stale');
  expect(links.proofs['wecom.identity']).toEqual({ state: 'stale', checkedAt: '2020-01-01' });
  snapshot.evidence[0].checkedAt = new Date(Date.now() - 172_800_000).toISOString();
  const catalog = { config: { defaults: {} }, entries: [source] };
  expect(appEvidence(snapshot, catalog).sources[0].state).toBe('verified');
  expect(appEvidence({ ...snapshot, feishuChanged: true }, catalog).sources[0].state).toBe('stale');
  const config = { extraLocalTools: ['mcp__qwennote__*'] };
  expect(appTools(f.ctx, config, [], null).minutes).toMatchObject({ configured: true, mounted: 0, state: 'unchecked' });
  expect(appTools(f.ctx, config, ['mcp__qwennote__read'], null).minutes.mounted).toBe(1);
});

it('安装包和可执行状态分别展示，来源的写入证据随身份、时效和只读设置收紧', async () => {
  const observed = await read();
  expect(observed.connectorPackages).toEqual(expect.any(Array));
  expect(observed.connectors).toHaveProperty('feishu');
  const now = Date.now(), checkedAt = new Date(now).toISOString();
  const evidence = { state: 'verified', checkedAt, capabilities: { read: 'allowed', create: 'attemptable', update: 'allowed' } };
  const source = { id: 'x', platform: 'feishu', domain: 'calendar', enabled: true, access: 'readwrite', evidence };
  const catalog = { config: { defaults: {} }, entries: [source] };
  const check = (at = now, feishuChanged = false) => appEvidence({ evidence: [], feishuChanged }, catalog, at).sources[0];
  expect(check()).toMatchObject({ state: 'verified', create: 'attemptable', update: 'allowed' });
  for (const row of [check(now, true), check(now + 86_400_001)]) {
    expect(row).toMatchObject({ state: 'stale', create: 'unknown', update: 'unknown' });
  }
  source.access = 'read';
  expect(check()).toMatchObject({ state: 'verified', create: 'denied', update: 'denied' });
});

it('仅按工作区和主人记住目标，保留暂停晨报和复盘，排除单次安排及回收站', async () => {
  const first = await read();
  expect(first.preferenceKey).toBeTruthy();
  expect(first.schedules).toEqual([]);
  const plans = f.rt.repos.digests;
  const list = vi.spyOn(plans, 'listPlans').mockResolvedValue([
    { id: 'A', title: '早安', status: 'paused', kind: 'morning', schedule_spec: { daily: {} } },
    { id: 'B', title: '复盘', status: 'active', kind: 'evening', schedule_spec: { daily: {} }, skill: 'daily-review', task_config: {} },
    { id: 'C', kind: 'morning', schedule_spec: { at: '2026-12-06' } },
    { id: 'D', kind: 'morning', recycled_at: new Date() },
  ]);
  const current = await read();
  expect(current.preferenceKey).toBe(first.preferenceKey);
  expect(current.schedules).toEqual([{ id: 'A', title: '早安', active: false, goal: 'brief' }, { id: 'B', title: '复盘', active: true, goal: 'review' }]);
  expect(list).toHaveBeenCalledTimes(1);
  expect(run).not.toHaveBeenCalled();
  const owner = f.rt.config.ownerOpenId;
  f.rt.config.ownerOpenId = 'different-owner';
  expect((await read()).preferenceKey).not.toBe(first.preferenceKey);
  f.rt.config.ownerOpenId = owner;
  f.rt.backupWorkspaceId = 'different-workspace';
  expect((await read()).preferenceKey).not.toBe(first.preferenceKey);
});

it.each(['service', 'final'])('服务回执或结束复核换了身份时不能记为可用 %s', async step => {
  const original = await run.getMockImplementation()();
  run.mockResolvedValueOnce(original);
  if (step === 'final') run.mockResolvedValueOnce({ raw: {} });
  run.mockResolvedValueOnce({ raw: { extra_identity_context: '授权真人用户身份： 名字：本人 ID：current-user 机器人身份： 名字：新 ID：bot-b' } });
  expect((await request('wecom.todo')).state).toBe('changed');
  expect((await read()).proofs['wecom.todo'].state).toBe('fault');
  expect((await f.rt.repos.health.identity('wecom')).accepted.authority).toBe('bot:bot-a');
});

it.each(['service', 'final', 'unconfirmed'])('续期失败回执与原身份不一致或无法复核时不转交链接 %s', async step => {
  const other = { extra_identity_context: '授权真人用户身份： 名字：本人 ID：current-user 机器人身份： 名字：新 ID：bot-b' };
  const url = 'https://work.weixin.qq.com/ai/aiHelper/authorizationList?type=5';
  run.mockResolvedValueOnce(await run.getMockImplementation()()).mockRejectedValueOnce(
    new WecomCliError('expired', 'failed', 850003, url, step === 'service' ? other : {}));
  if (step === 'final') run.mockResolvedValueOnce({ raw: other });
  if (step === 'unconfirmed') run.mockRejectedValueOnce(new WecomCliError('timeout', 'unknown'));
  const result = await request('wecom.todo');
  expect(result.state).toBe(step === 'unconfirmed' ? 'timeout' : 'changed');
  expect(result).not.toHaveProperty('renewal');
  const links = await read();
  expect(links.proofs['wecom.identity'].state).toBe('fault');
  expect(links.proofs['wecom.todo'].state).toBe('fault');
  expect((await f.rt.repos.health.identity('wecom')).accepted.authority).toBe('bot:bot-a');
});

it.each([
  ['type=5&aibotid=bot-a&str_aibotid=bot-a', true],
  ['type=5&str_aibotid=bot-a', true],
  ['type=5&aibotid=bot-b&str_aibotid=bot-b', false],
  ['type=5&aibotid=bot-a&str_aibotid=bot-b', false],
  ['type=5&aibotid=bot-a&%61ibotid=bot-b', false],
  ['type=2', false], ['type=5&type=2', false], ['type=5&service=calendar', false],
  ['type=5&redirect=PRIVATE', false], ['from=chat', false],
])('单项续期只转交本机器人和待办的唯一授权目标 %s', async (query, allowed) => {
  const url = 'https://work.weixin.qq.com/ai/aiHelper/authorizationList?' + query;
  run.mockResolvedValueOnce(await run.getMockImplementation()()).mockRejectedValueOnce(
    new WecomCliError('expired', 'failed', 850003, url));
  const result = await request('wecom.todo');
  expect(result.state).toBe('expired');
  if (allowed) expect(result.renewal).toBe(url);
  else expect(result).not.toHaveProperty('renewal');
});

it.each(['initial', 'final'])('身份检查返回 850002 时不把账号问题当成待办服务授权 %s', async step => {
  const original = await run.getMockImplementation()();
  if (step === 'final') run.mockResolvedValueOnce(original).mockResolvedValueOnce(original);
  run.mockRejectedValueOnce(new WecomCliError('unauthorized', 'failed', 850002, 'https://work.weixin.qq.com/auth?service=tasks'));
  const result = await request('wecom.todo');
  expect(result).toMatchObject({ state: 'unauthorized', identityVerified: false });
  expect(result).not.toHaveProperty('renewal');
  expect((await read()).proofs['wecom.identity'].state).toBe('fault');
  if (step === 'initial') expect(run.mock.calls.map(([argv]) => argv[0])).not.toContain('todo');
});

it.each(['initial', 'service', 'final'])('企微插件不可用按故障阶段保留身份核验结果，不转交续期链接 %s', async step => {
  if (step !== 'initial') run.mockResolvedValueOnce(await run.getMockImplementation()());
  if (step === 'final') run.mockRejectedValueOnce(new WecomCliError('expired', 'failed', 850003, 'https://work.weixin.qq.com/auth?service=tasks'));
  run.mockRejectedValueOnce(new CliUnavailableError('PRIVATE', 'wecom', { headline: 'PRIVATE' }));
  const result = await request('wecom.todo');
  const identityVerified = step === 'service';
  expect(result).toMatchObject({ state: 'connectorUnavailable', identityVerified });
  expect(result).not.toHaveProperty('renewal');
  if (step === 'initial') expect(run).toHaveBeenCalledTimes(1);
  const rows = await f.rt.repos.health.latest();
  expect(rows.find(row => row.scope === 'wecom.identity').detail).toEqual({
    result: identityVerified ? 'verified' : 'connectorUnavailable', identityVerified,
  });
  expect(rows.find(row => row.scope === 'wecom.todo').detail).toEqual({ result: 'connectorUnavailable', identityVerified });
  expect(JSON.stringify([rows, result])).not.toMatch(/PRIVATE|work.weixin/);
});

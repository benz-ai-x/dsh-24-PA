import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { chmod, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fixture, join, writeFile } from '../helpers/runtime.mjs';
import { effectiveSources, sourceConfigurationFingerprint } from '../../lib/source-config.js';

let f, local, state, workspace, turn;
beforeEach(async () => {
  f = await fixture({ env: { PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: 'app', PA24_FEISHU_APP_SECRET: 'fixture-secret' } });
  turn = 0;
  for (const name of ['lark', 'wecom']) {
    const path = join(f.root, name + '-cli');
    state = join(f.root, name + '.json');
    await writeFile(state, JSON.stringify(name === 'lark' ? { ownerOpenId: 'owner', appId: 'app' } : {}));
    await writeFile(path, '#!/usr/bin/env node\nprocess.env.PA24_' + name.toUpperCase() + '_STUB_STATE=' + JSON.stringify(state)
      + ';\nawait import(' + JSON.stringify(resolve('tests/helpers/stub-' + name + '-cli.mjs')) + ');\n');
    await chmod(path, 0o755); f.options[name + 'CliBin'] = path;
  }
  workspace = await f.workspace('setup', { mode: 'feishu', ownerOpenId: 'owner', folderToken: 'folder', tasklistId: 'list', enabledWorkers: ['memo'] });
  await f.rt.bind(workspace);
  local = f.agents.get(await f.rt.openLocalSession());
});
afterEach(async () => { vi.restoreAllMocks(); await f?.cleanup(); });

function user(text, source = 'user') {
  const id = randomUUID(), number = ++turn;
  local.session.ownEvents = () => [{ type: 'turn/start', data: { turn: number } },
    { type: 'user/message', data: { id, source: { kind: source }, content: [{ type: 'text', text }] } }];
}
const setup = input => f.rt.setupConversation.run(input, local);
const connect = options => setup({ action: 'setup_preview', goal: 'wecom', ...options });
const resume = result => setup({ action: 'setup_resume', setupIntentId: result.setupIntentId });
const confirm = result => setup({ action: 'setup_confirm', setupIntentId: result.setupIntentId });
const morning = () => setup({ action: 'setup_preview', goal: 'morning', time: '08:00' });
const file = () => readFile(join(workspace, 'AGENTS.md'), 'utf8');

it('UX10 只查身份不切换渠道，后台输入和远程会话没有设置能力', async () => {
  const original = await file();
  user('连接企业微信', 'schedule');
  await expect(connect()).rejects.toThrow('主人输入');
  user('连接企业微信');
  await expect(f.rt.setupConversation.run({ action: 'setup_preview', goal: 'wecom' }, f.agents.get(f.rt.accessSessionId))).rejects.toThrow('本地');
  const identity = await connect();
  expect(identity).toMatchObject({ state: 'verified', identity: { ownerId: 'wou_test_owner', authority: 'bot:bot-stub-1' } });
  expect(JSON.stringify(identity)).not.toContain('extra_identity_context');
  expect(await file()).toBe(original);
});

it('UX10 授权过期恢复原服务，确认只认新的完整本人消息，并发只登记一次且保留默认来源', async () => {
  const original = await file();
  user('帮我接入企微待办');
  await writeFile(state, JSON.stringify({ failNext: { command: 'todo.list' } }));
  const blocked = await connect({ service: 'todo' });
  expect(blocked).toMatchObject({ state: 'blocked', reason: 'expired', service: 'todo' });
  expect(blocked.nextStep).toContain('授权管理');
  user('已经续期');
  const preview = await resume(blocked);
  expect(preview).toMatchObject({ state: 'confirmation', source: { domain: 'todo', ownerId: 'wou_test_owner', access: 'read' } });
  await expect(resume(blocked)).rejects.toThrow('失效');
  await expect(confirm(preview)).rejects.toThrow('完整');
  user('不要' + preview.confirmationText);
  await expect(confirm(preview)).rejects.toThrow('完整');
  expect(await file()).toBe(original);
  user(preview.confirmationText);
  const [one, two] = await Promise.all([confirm(preview), confirm(preview)]);
  expect(one).toMatchObject({ configurationSaved: true, state: 'configured', source: { id: preview.source.id } });
  expect(two.state).toBe('submitted');
  expect(f.rt.config.sources.entries).toHaveLength(3);
  expect(f.rt.config.sources.defaults).toEqual({ todo: 'legacy-todo-feishu', calendar: 'legacy-calendar-feishu' });
  user('核对企微待办');
  expect(await connect({ service: 'todo' })).toMatchObject({ state: 'configured', source: { id: preview.source.id } });
  const calls = (await readFile(state + '.calls.jsonl', 'utf8')).trim().split('\n').map(line => JSON.parse(line).args.slice(0, 2).join(' '));
  expect(new Set(calls.filter(call => call !== '--version'))).toEqual(new Set(['identity whoami', 'todo list']));
});

it('UX10 已变更设置和企微身份使旧确认失效，不覆盖新内容，不切换原来源', async () => {
  user('接入企微日程并设为默认');
  const preview = await connect({ service: 'calendar', makeDefault: true, access: 'readwrite' });
  expect(preview).toMatchObject({ state: 'confirmation', selectedDefault: preview.source.id, source: { access: 'readwrite' } });
  await f.rt.workspacePreferences.update({ timeZone: 'Asia/Tokyo' });
  user(preview.confirmationText);
  await expect(confirm(preview)).rejects.toThrow('已变化');
  expect(f.rt.config.timeZone).toBe('Asia/Tokyo');
  const fresh = await resume(preview);
  await writeFile(state, JSON.stringify({ botId: 'other' }));
  user(fresh.confirmationText);
  await expect(confirm(fresh)).rejects.toThrow('已变化');
  expect(await resume(fresh)).toMatchObject({ state: 'blocked', reason: 'changed' });
  expect(f.rt.config.calendarChannel).toBe('feishu');
});

it('UX10 明确切换日程默认目标不迁移历史来源，也不切换待办和通知', async () => {
  user('日程默认用企微');
  const preview = await connect({ service: 'calendar', makeDefault: true, access: 'readwrite' });
  user(preview.confirmationText);
  const result = await confirm(preview);
  expect(result).toMatchObject({ state: 'configured', source: { id: preview.source.id } });
  expect(f.rt.config).toMatchObject({ calendarChannel: 'wecom', todoChannel: 'feishu', notifyChannel: 'feishu',
    sources: { defaults: { calendar: preview.source.id, todo: 'legacy-todo-feishu' } } });
  expect(f.rt.config.sources.entries.find(row => row.id === 'legacy-calendar-feishu')).toBeTruthy();
});

it('UX10 配置回执未知先核对，重放不再提交', async () => {
  user('提醒发到企微');
  const preview = await connect({ service: 'notify' });
  const update = vi.spyOn(f.rt.workspacePreferences, 'update').mockRejectedValueOnce(new Error('unknown'));
  user(preview.confirmationText);
  expect(await confirm(preview)).toMatchObject({ state: 'unconfirmed' });
  expect(await confirm(preview)).toMatchObject({ state: 'submitted' });
  expect(update).toHaveBeenCalledTimes(1);
  expect(f.rt.config.notifyChannel).toBe('feishu');
});

it('UX10 本人授权后继续八点晨报，单独确认启用必需角色和工作方法，不创建计划', async () => {
  user('每天八点请在企微发晨报');
  await writeFile(state, JSON.stringify({ unauthorized: true }));
  const blocked = await setup({ action: 'setup_preview', goal: 'morning', time: '08:00', timeZone: 'Asia/Tokyo', channel: 'wecom' });
  expect(blocked).toMatchObject({ state: 'blocked', time: '08:00:00', timeZone: 'Asia/Tokyo', channel: 'wecom' });
  await writeFile(state, '{}'); user('我已经连接');
  const preview = await resume(blocked);
  expect(preview).toMatchObject({ state: 'confirmation', enableWorkers: ['reminders', 'skill', 'digest'], allowBusinessSkills: ['daily-planning'] });
  expect(f.rt.config.enabledWorkers).toEqual(['memo']);
  user(preview.confirmationText);
  const ready = await confirm(preview);
  expect(ready).toMatchObject({ state: 'ready', time: '08:00:00', timeZone: 'Asia/Tokyo', channel: 'wecom',
    recipient: { ownerId: 'wou_test_owner' }, sources: [{ domain: 'calendar' }, { domain: 'todo' }] });
  expect(f.rt.config).toMatchObject({ enabledWorkers: ['memo', 'reminders', 'skill', 'digest'], extraBusinessSkills: ['daily-planning'], notifyChannel: 'feishu' });
  expect(await f.rt.repos.digests.listPlans()).toEqual([]);
});

it('UX10 来源读取失败、未启用的其他业务 Skill 和过期预览都不能借晨报开放权限', async () => {
  user('每天八点发晨报');
  const sources = structuredClone(effectiveSources(f.rt.config));
  sources.entries.find(row => row.domain === 'todo').resourceId = '';
  const save = patch => f.rt.workspacePreferences.update(patch, f.rt.workspaceBinding, sourceConfigurationFingerprint(effectiveSources(f.rt.config)));
  await save({ sources });
  expect(await morning()).toMatchObject({ state: 'blocked', missing: [{ domain: 'todo' }] });
  sources.entries.find(row => row.domain === 'todo').resourceId = 'list';
  await save({ sources, extraBusinessSkills: ['another'] });
  expect((await morning()).nextStep).toContain('其他已登记');
  await f.rt.workspacePreferences.update({ extraBusinessSkills: [] });
  const preview = await morning();
  user(preview.confirmationText);
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60000);
  await expect(confirm(preview)).rejects.toThrow('失效');
  expect(f.rt.config.enabledWorkers).toEqual(['memo']);
});

it('UX10 未连接企微先指导插件扫码，原会话核对默认通知，不把身份当成送达', async () => {
  await writeFile(state, JSON.stringify({ unauthorized: true }));
  user('连接企业微信');
  const blocked = await connect();
  expect(blocked).toMatchObject({ state: 'blocked', reason: 'unauthorized' });
  expect(blocked.nextStep).toContain('扫码');
  expect(blocked.nextStep).not.toContain('待办');
  await writeFile(state, '{}');
  user('我已经扫码');
  expect(await resume(blocked)).toMatchObject({ state: 'verified' });
  user('把默认通知切换到企微');
  const preview = await connect({ service: 'notify' });
  user(preview.confirmationTextEn);
  const other = { ...local, id: 'other', session: { ...local.session, id: 'other' } };
  await expect(f.rt.setupConversation.run({ action: 'setup_confirm', setupIntentId: preview.setupIntentId }, other)).rejects.toThrow('失效');
  expect(f.rt.config.notifyChannel).toBe('feishu');
  const result = await confirm(preview);
  expect(result).toMatchObject({ state: 'configured', to: 'wecom', configurationSaved: true });
  expect(result.message).toContain('实际送达待回执');
  expect(f.rt.config.notifyChannel).toBe('wecom');
  expect(f.rt.config.sources).toBeNull();
});

it('UX10 体验模式不替本人切换正式接入，完成后原会话恢复八点请求并重新核对权限', async () => {
  await f.rt.workspacePreferences.update({ mode: 'demo' });
  user('每天八点发晨报');
  const blocked = await morning();
  expect(blocked.state).toBe('blocked');
  expect(blocked.nextStep).toContain('体验模式');
  expect(f.rt.config.mode).toBe('demo');
  await f.rt.workspacePreferences.update({ mode: 'feishu' });
  user('已完成正式接入');
  const pending = await resume(blocked);
  expect(pending).toMatchObject({ state: 'confirmation', time: '08:00:00', recipient: { ownerId: 'owner' } });
  expect(f.rt.config.enabledWorkers).toEqual(['memo']);
});

it('UX10 设置保存排队期间切换机器人，独占提交时重新核对并拒绝写入', async () => {
  user('启用企微通知');
  const preview = await connect({ service: 'notify' }), original = await file();
  const save = f.rt.workspacePreferences.update.bind(f.rt.workspacePreferences);
  vi.spyOn(f.rt.workspacePreferences, 'update').mockImplementation(async (...args) => {
    await writeFile(state, JSON.stringify({ botId: 'other-while-saving' }));
    return save(...args);
  });
  user(preview.confirmationText);
  await expect(confirm(preview)).rejects.toThrow('已变化');
  expect(await file()).toBe(original);
  expect(f.rt.config.notifyChannel).toBe('feishu');
});

it('UX10 未固定投递的简报先核对原目标，预览后新增旧计划也不能按旧范围确认', async () => {
  user('切换默认通知到企业微信');
  const preview = await connect({ service: 'notify' });
  const legacy = [{ id: 'original', title: '原简报', status: 'paused', voice: true }];
  vi.spyOn(f.rt.repos.digests, 'listPlans').mockResolvedValue(legacy);
  user(preview.confirmationText);
  await expect(confirm(preview)).rejects.toThrow('已变化');
  const blocked = await connect({ service: 'notify' });
  expect(blocked).toMatchObject({ state: 'blocked', legacy });
  expect(blocked.nextStep).toContain('语音');
  expect(f.rt.config.notifyChannel).toBe('feishu');
});

it('UX10 企微插件不可执行先修复，恢复后复核原身份', async () => {
  const original = await file();
  await chmod(f.options.wecomCliBin, 0o600);
  user('连接企业微信');
  const blocked = await connect();
  expect(blocked).toMatchObject({ state: 'blocked', reason: 'connectorUnavailable' });
  expect(blocked.nextStep).toContain('安装或修复官方企业微信插件');
  expect(blocked.nextStep).not.toMatch(/扫码|授权管理/);
  await chmod(f.options.wecomCliBin, 0o755);
  user('已修复插件');
  expect(await resume(blocked)).toMatchObject({ state: 'verified' });
  expect(await file()).toBe(original);
});

it.each([
  ['unavailable', false, '企业管理员'], ['timeout', false, '超时'], ['fault', false, '身份检查未通过'],
  ['fault', true, '日程检查未通过'], ['connectorUnavailable', true, '安装或修复'],
])('UX10 企微故障按具体原因指引，不误导扫码或服务授权 %s %s', async (reason, identityVerified, guidance) => {
  vi.spyOn(f.rt.applicationAccess, 'verify').mockResolvedValueOnce({ state: reason, identityVerified });
  user('接入企微日程');
  const result = await connect({ service: 'calendar' });
  expect(result).toMatchObject({ state: 'blocked', reason });
  expect(result.nextStep).toContain(guidance);
  expect(result.nextStep).not.toMatch(/扫码|授权管理/);
});

it('未指定渠道的晨报沿用新计划偏好，不覆盖明示渠道，个人微信留给电脑端核对', async () => {
  await f.rt.workspacePreferences.update({ preferences: { notify: 'wecom' } }, f.rt.workspaceBinding);
  user('每天八点发晨报');
  expect(await morning()).toMatchObject({ channel: 'wecom' });
  user('每天八点请在飞书发晨报');
  expect(await setup({ action: 'setup_preview', goal: 'morning', time: '08:00', channel: 'feishu' })).toMatchObject({ channel: 'feishu' });
  await f.rt.workspacePreferences.update({ preferences: { notify: 'weixin' } }, f.rt.workspaceBinding);
  user('每天八点发晨报');
  expect(await morning()).toMatchObject({ state: 'blocked', channel: 'weixin', nextStep: expect.stringContaining('电脑端') });
  expect(f.rt.config.notifyChannel).toBe('feishu');
  expect(await f.rt.repos.digests.listPlans()).toEqual([]);
});

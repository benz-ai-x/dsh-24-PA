import { understand } from '../helpers/controlled-requirement.mjs';
import { journey } from '../helpers/desktop-journey.mjs';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Window } from 'happy-dom';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { DesktopConversation } from '../../lib/desktop-conversation.js';
import { ApplicationSamples } from '../../lib/application-sample.js';
import { goalProofs, goalStep, saveGoalProof } from '../../lib/desktop-goal-proof.js';
import { morningPreview } from '../../lib/morning-preview.js';
import { morningVoice } from '../../lib/morning-brief.js';
import { HealthRepo } from '../../lib/repo/health.js';
import { SqliteDb } from '../../lib/sqlite.js';
import { workspaceLedgerIdentity } from '../../lib/ledger-identity.js';

// Render the actual main slot. The four example buttons, preview, commit and
// deferred steps go through DesktopConversation and an isolated SQLite ledger.
// ApplicationSamples, morningPreview and persisted receipts also run locally.
// External accounts, MCP readers, speech synthesis and deliveries are fixtures.
let React, act, createRoot, factory, Panel, root, host;
let directory, scope, desk, requests, services, links, snapshot, offline, tick, health, samples;
const checkedAt = '2026-12-14T01:15:00.000Z';
const timeZone = 'Asia/Shanghai';
const source = { platform: 'wecom', name: '企微本人授权范围', filter: 'all' };
const event = { id: 'e1', title: '团队评审', start: checkedAt };
const verified = { state: 'verified', checkedAt };
const schedule = { repeat: 'daily', time: '08:00', timeZone, channel: 'feishu', voice: true };

beforeAll(async () => {
  const win = new Window({ url: 'http://localhost/' });
  for (const key of ['window','document','navigator','HTMLElement','HTMLInputElement','HTMLSelectElement','Event','localStorage'])
    vi.stubGlobal(key, key === 'window' ? win : win[key]);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  React = await import('react');
  ({ act } = React);
  ({ createRoot } = await import('react-dom/client'));
  win.__ModuleLoader__ = { load: module => { factory = module.factory; } };
  await import('../../client.js');
});

function mockReaders() {
  const definition = field => ({ parameters: { type: 'object', required: [field], properties: { [field]: { type: 'string' } } } });
  const readers = { mcp__qwennote__get_minutes_ai_summary: definition('minutes_id'), 'mcp__tencent-docs__get_content': definition('file_id') };
  const servers = ['qwennote','tencent-docs'].map(name => ({ name, status: { state: 'connected' } }));
  const tools = { get: name => readers[name], execute: vi.fn(async ({ calls: [call] }) => {
    const { minutes_id, file_id } = JSON.parse(call.arguments);
    const structuredContent = minutes_id ? { minutes_id, title: '周例会', account_id: 'account', summary: '本周事项' } :
      { file_id, content: services.file === 'empty' ? '' : '周报正文', ...(services.file === 'partial' && { partial: true }) };
    return { results: [{ callId: call.id, result: { isError: false, value: { structuredContent } } }] };
  }) };
  const reader = new ApplicationSamples();
  const ctx = { get: name => name === 'tools' ? tools : { list: () => servers } };
  const check = async (input, signal) => {
    if (input.workspaceBinding !== snapshot.workspaceBinding || input.configVersion !== links.configVersion) return { state: 'stale' };
    const config = { ...scope, ctx, binding: snapshot.workspaceBinding, version: links.configVersion, health,
      allowed: Object.keys(readers), active: Object.keys(readers), current: () => true };
    if (input.cancel) return reader.check(input, config, {}, signal);
    const kind = input.app === 'qwennote' ? 'minutes' : 'docs';
    const id = goalStep((await desk.read(scope)).items, input.goalId, kind);
    const receipt = await reader.check(input, config, {}, signal);
    if (input.confirm && receipt.checkedAt) await saveGoalProof(health, scope, id, kind, config.version, receipt);
    return receipt;
  };
  return { check, execute: tools.execute };
}

async function response(endpoint, payload, signal) {
  const { workspaceBinding } = snapshot;
  if (endpoint === 'snapshot') return snapshot;
  if (endpoint === 'home') return { workspaceBinding, observedAt: new Date(Date.parse(checkedAt) + ++tick).toISOString(),
    calendar: null, todos: null, plans: null, runs: null, review: null };
  if (endpoint === 'applications') {
    if (services.delay) await services.delay;
    return { workspaceBinding, ...links };
  }
  if (endpoint === 'desktop') {
    const state = await desk.read(scope);
    if (services.plan) for (const item of state.items) if (item.id === services.plan.itemId) item.planId = services.plan.id;
    const versions = { sample: links.configVersion, voice: morningVoice(services.tts, false).fingerprint };
    return { ...state, wecomRead: services.read, goalProofs: await goalProofs(health, scope, state.items, versions) };
  }
  if (endpoint === 'application.sample') return samples.check(payload, signal);
  if (endpoint !== 'desktop.change') return {};
  const { op, goalId, itemId, service } = payload;
  if (op === 'wecom_preview') {
    services.offer = service;
    return { state: 'confirmation', service, previewId: 'scope-' + service, name: '本人', ownerId: 'person',
      source, authority: '企微机器人', organization: '测试企业', date: '2026-12-14', timeZone };
  }
  if (op === 'wecom_confirm') {
    const key = services.offer;
    const earlier = services.read[key] ? [services.read[key]] : [];
    const result = { checkedAt, timeZone, source, complete: true, items: [], ...services.nextRead };
    services.read[key] = { ...verified, goalId, service: key, complete: result.complete, result, earlier };
    return services.read[key];
  }
  if (op === 'morning_read' && services.plan) return { workspaceBinding, itemId, timeZone, schedule, plan: services.plan,
    receipt: services.receipt, voice: morningVoice(services.tts, false) };
  if (op === 'morning_read' || op === 'morning_listen') {
    return morningPreview({ config: { timeZone, tts: services.tts }, voiceCredential: () => false,
      repos: { health, digests: { listPlans: async () => [] } }, synth: () => services.synth }, scope, payload);
  }
  return desk.run(scope, payload);
}

async function mount() {
  root = createRoot(host);
  await act(async () => root.render(React.createElement(Panel)));
}
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'pa24-progress-'));
  const ledger = await workspaceLedgerIdentity(join(directory, 'workspace'), '');
  const db = new SqliteDb(join(directory, 'local.sqlite'));
  await db.migrate(ledger);
  scope = { db, timeZone, workspaceId: ledger.workspaceId, sessionId: 'local', owner: '', authority: 'binding', active() {} };
  desk = new DesktopConversation(understand);
  requests = []; tick = 0; offline = false;
  health = new HealthRepo(db);
  samples = mockReaders();
  services = { read: {}, file: 'read', tts: { engine: 'melo', voice: '', speed: 1 }, synth: vi.fn(async () => Buffer.from('OggS')) };
  const reader = { server: 'connected', mounted: true, configured: true };
  links = { configVersion: 'v1', connectors: {}, components: {}, proofs: {}, messages: {}, access: [], minutes: reader, docs: reader };
  snapshot = { workspaceBinding: 'binding', setupState: 'ready', workspace: { path: directory, configVersion: 'v1', config: DEFAULT_CONFIG },
    work: [], outbox: [], secrets: {}, readiness: { items: [] } };
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    const request = JSON.parse(init.body);
    requests.push(request);
    if (offline) throw Error('offline');
    const value = structuredClone(await response(request.endpoint, request.payload, init.signal));
    return { ok: true, json: async () => ({ ok: true, value }) };
  }));
  const language = { active: 'zh' };
  factory(name => { if (name !== 'react') throw Error(name); return React; }).apply({
    effect: fn => fn(), get: () => undefined,
    locale: { subscribe: () => () => {}, getSnapshot: () => language, register: () => () => {}, bind: () => key => key, resolveText: ({ zh }) => zh },
    slots: { inject: (_name, fn) => fn(), register: (spec, view) => { if (spec.name === 'main') Panel = view; } },
  });
  host = document.createElement('div');
  document.body.append(host);
  await mount();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  await scope.db.close();
  await rm(directory, { recursive: true, force: true });
});

const node = id => host.querySelector('[data-testid="' + id + '"]');
const progress = () => node('goal-progress');
const current = () => node('goal-current');
const rows = () => [...progress().querySelectorAll('summary')];
const calls = (endpoint, op) => requests.filter(r => r.endpoint === endpoint && (!op || r.payload.op === op)).map(r => r.payload);
const actions = op => calls('desktop.change', op);
const click = async target => {
  const button = typeof target === 'string' ? node(target) : target;
  expect(button).toBeTruthy();
  expect(button.disabled).not.toBe(true);
  await act(async () => button.click());
};
const refresh = () => click('desktop-refresh');
const button = (box, name) => [...box.querySelectorAll('button')].find(b => b.textContent === name);
async function submit(example) {
  await click('desktop-example-' + example);
  const text = node('desktop-compose').value;
  await click('desktop-send');
  expect(node('goal-preview').textContent).toContain(text);
  await click('goal-commit');
  expect(current().textContent).toContain(text);
  return (await desk.read(scope)).items.filter(row => row.quote === text);
}
function count(done, total) {
  expect(progress().querySelector('h3').textContent).toContain(done + ' / ' + total);
  expect(rows()).toHaveLength(total);
  const meter = progress().querySelector('progress');
  expect(meter.value).toBe(done);
  expect(meter.max).toBe(total);
}
async function read(service, result) {
  services.nextRead = result;
  await click('wecom-read-' + service);
  expect(node('wecom-read-preview').textContent).toContain('企微机器人');
  expect(node('wecom-read-organization').value).toBe('测试企业');
  await click('wecom-read-confirm');
}

it('三账号的日程先交付。查看另一项、返回、断线和重开都保留已读与暂缓的步骤', async () => {
  const [calendar, todo] = await submit(0);
  count(0, 5);
  expect(calendar.sourceOnly).toBe(true);
  expect(todo.sourceOnly).toBe(true);
  expect(current().querySelector('h3').textContent).toContain('企微日程来源');
  expect(node('wecom-read-calendar').textContent).toContain('另查今天的企微日程');
  expect(node('wecom-read-calendar').classList.contains('pa24-primary')).toBe(false);
  expect(node('wecom-read-todo')).toBeNull();
  expect(actions().map(row => row.op)).toEqual(['goal_preview','goal_save']);
  const feishu = rows().find(row => row.textContent.includes('飞书'));
  await click(feishu);
  await click(button(feishu.parentElement, '查看这一步'));
  expect(current().textContent).toContain('只需消息连接');
  expect(progress().querySelector('[aria-current=step]').textContent).toContain('企微日程');
  await click(button(current(), '返回当前步骤'));
  await read('calendar', { items: [event] });
  expect(actions('wecom_confirm')).toMatchObject([{ goalId: calendar.sourceId, previewId: 'scope-calendar', confirm: true }]);
  count(1, 5);
  expect(rows()[0].textContent).toContain('已核对一次');
  for (const fragment of ['团队评审','企微本人授权范围',timeZone]) expect(node('wecom-read-result').textContent).toContain(fragment);
  expect(node('wecom-read-todo')).toBeTruthy();
  await click('goal-later');
  expect(actions('edit')).toMatchObject([{ id: todo.id, patch: { paused: true } }]);
  count(1, 5);
  expect(rows()[1].textContent).toContain('已暂缓');
  offline = true;
  await act(() => vi.advanceTimersByTimeAsync(2500));
  expect(node('goal-later').disabled).toBe(true);
  offline = false;
  await act(() => vi.advanceTimersByTimeAsync(2500));
  expect(node('goal-later').disabled).toBe(false);
  await act(async () => root.unmount());
  desk = new DesktopConversation(understand);
  await mount();
  count(1, 5);
  expect(current().textContent).toContain('团队评审');
  expect(current().querySelector('h3').textContent).toContain('飞书');
  await click(rows()[1]);
  await click('goal-toggle-todo');
  expect(node('wecom-read-todo')).toBeTruthy();
  expect(actions('edit').at(-1)).toMatchObject({ id: todo.id, patch: { paused: false } });
  expect(actions('wecom_confirm')).toHaveLength(1);
  expect(calls('action')).toHaveLength(0);
});

it('本人会话拒读的来源在面板确认前逐项列明', async () => {
  const text = '先查企微日程和待办，以后工作日早八点把晨报发到飞书，不要再读企微的任何资料和文档。';
  await desk.run(scope,{action:'desktop_goal'},{id:'restricted',text});
  await refresh();
  expect(node('goal-preview').textContent).toContain('不读取 企微日程来源、企微待办来源');
  expect((await desk.read(scope)).items).toHaveLength(0);
});

it('另行确认的一次查询在本人换号后不再代替来源核对', async () => {
  await submit(0);
  await read('calendar', { items:[event] });
  count(1, 5);
  links.changed = true;
  await refresh();
  count(0, 5);
  expect(current().textContent).toContain('当前登录账号与原确认不同');
  expect(current().textContent).not.toContain('团队评审');
  expect(node('wecom-read-calendar')).toBeNull();
  expect(actions('wecom_confirm')).toHaveLength(1);
});

it('指定企微来源只核对现有授权，已核验来源直接续办，换号或到期后重新核对', async () => {
  const source = { platform:'wecom', domain:'calendar', sourceId:'my-calendar', name:'本人日历', checkedAt, sourceState:'verified', reason:'ready' };
  links.access = [source, { ...source, domain:'todo', sourceId:'tasks', name:'待办清单', reason:'role' }];
  await refresh();
  await click('desktop-example-0');
  await click('desktop-send');
  const preview = node('goal-preview');
  expect(preview.textContent).toContain('企微日程来源');
  expect(preview.textContent).toContain('企微待办来源');
  expect(preview.textContent).toContain('沿用已核验项');
  expect(preview.textContent).not.toMatch(/今天的企微日程|仅本次读取/);
  await click('goal-commit');
  count(1, 5);
  expect(current().textContent).toContain('只需开放工作角色');
  expect(current().querySelector('.pa24-primary').textContent).toBe('核对账号与授权');
  links.access[1].reason = 'ready';
  await refresh();
  count(2, 5);
  expect(current().textContent).toContain('只需消息连接');
  links.changed = true;
  await refresh();
  count(0, 5);
  expect(current().textContent).toContain('当前登录账号与原确认不同');
  links.changed = false;
  source.reason = 'expired';
  await refresh();
  count(1, 5);
  expect(rows()[0].textContent).toContain('待续期');
  expect(actions().map(row => row.op)).toEqual(['goal_preview','goal_save']);
  expect(calls('action')).toHaveLength(0);
});

it('只查企微按原交办区分查全为空和部分结果。返回旧交办不串用最新结果，授权失效后清除旧结果', async () => {
  links.access = [{ platform:'wecom', domain:'calendar', sourceId:'my-calendar', name:'本人日历', checkedAt, sourceState:'verified', reason:'ready' }];
  await refresh();
  const [first] = await submit(1);
  expect(first.sourceOnly).toBeUndefined();
  expect(current().querySelector('h3').textContent).toContain('今天的企微日程');
  expect(node('wecom-read-calendar').classList.contains('pa24-primary')).toBe(true);
  count(0, 1);
  expect(progress().textContent).not.toMatch(/飞书|待办/);
  await read('calendar', { items: [] });
  count(1, 1);
  expect(current().textContent).toContain('已查完所选范围，没有匹配事项');
  const second = (await submit(1)).at(-1);
  expect(second.sourceId).not.toBe(first.sourceId);
  count(0, 1);
  expect(node('wecom-read-result')).toBeNull();
  await read('calendar', { complete: false, items: [event], reason: '一个来源未响应' });
  count(0, 1);
  expect(rows()[0].textContent).toContain('部分结果');
  expect(current().textContent).toContain('一个来源未响应');
  expect(current().textContent).not.toContain('已查完');
  const select = progress().querySelector('select');
  await act(async () => {
    select.value = first.sourceId;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  count(1, 1);
  expect(current().textContent).toContain('没有匹配事项');
  expect(current().textContent).not.toContain('团队评审');
  services.read.calendar = { checkedAt, state: 'blocked', reason: 'expired', goalId: first.sourceId };
  await refresh();
  count(0, 1);
  expect(rows()[0].textContent).toContain('待续期');
  expect(node('wecom-read-result')).toBeNull();
  expect(actions('wecom_confirm').map(a => a.goalId)).toEqual([first.sourceId,second.sourceId]);
  expect(calls('action')).toHaveLength(0);
});

it('只用飞书按日程、待办分开核对。登录不等于可读，组件待加载无需重装，换号后撤销旧进度', async () => {
  links.messages.feishu = { reply: { state: 'unknown', receivedAt: checkedAt } };
  links.connectors.feishu = 'missing';
  links.components.feishu = { cli: 'missing', state: 'pending' };
  links.proofs = { 'feishu.identity': verified, 'feishu.application': verified };
  await refresh();
  await submit(2);
  expect(progress().textContent).not.toContain('待核对回执');
  count(0, 3);
  expect(progress().textContent).not.toMatch(/企微|个人微信/);
  expect(current().textContent).toContain('无需重复安装');
  expect(current().textContent).not.toContain('只需消息连接');
  links.connectors.feishu = 'official';
  links.components.feishu = { cli: 'official', state: 'loaded' };
  const ready = { sourceId: 'personal', name: '本人日历', platform: 'feishu', domain: 'calendar', reason: 'ready', sourceState: 'verified', checkedAt };
  links.access = [ready, { ...ready, domain: 'todo', name: '本人待办', sourceId: 'tasks', reason: 'role' }];
  await act(async () => window.dispatchEvent(new Event('focus')));
  count(1, 3);
  expect(current().textContent).toContain('工作角色');
  links.access[1].reason = 'expired';
  await refresh();
  expect(rows()[1].textContent).toContain('待续期');
  links.access[1].reason = 'ready';
  await refresh();
  count(2, 3);
  expect(node('goal-brief')).toBeTruthy();
  links.feishuChanged = true;
  await refresh();
  count(0, 3);
  expect(rows()[0].textContent).toContain('受阻');
  expect(current().textContent).toContain('当前登录账号与原确认不同');
  expect(actions('wecom_preview')).toHaveLength(0);
  expect(calls('action')).toHaveLength(0);
});

function verifiedChannels() {
  links.proofs = { 'feishu.identity': verified, 'feishu.application': verified };
  snapshot.workspace.config = { ...snapshot.workspace.config, mode: 'feishu' };
  snapshot.transport = { connected: true, name: 'feishu' };
  links.messages.feishu = { credentials: true, simulated: false, reply: { state: 'accepted', receivedAt: checkedAt, checkedAt } };
  snapshot.weixin = { phase: 'polling', binding: { generation: 'generation-a', enabled: true, session_ready: true } };
  links.messages.weixin = { bindingGeneration: 'generation-a', reply: { state: 'accepted', receivedAt: checkedAt, checkedAt } };
}

it('混合交办确认后聚焦新组，接入可按账号核对、暂缓和继续，普通草稿单独调整', async () => {
  await submit(1);
  const [text, request] = journey.prepare;
  await desk.run(scope, request, {id:'mixed', text});
  await refresh();
  expect(node('goal-preview').querySelectorAll('.pa24-desk-item')).toHaveLength(6);
  await click('goal-commit');
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  expect(document.activeElement).toBe(current());
  expect(current().querySelector('strong').textContent).toBe(text);
  count(0, 3);
  expect(rows().map(row => row.textContent)).toEqual([
    expect.stringContaining('接入 · 飞书'), expect.stringContaining('接入 · 企业微信'), expect.stringContaining('工作晨报'),
  ]);
  expect(current().textContent).toContain('只需消息连接');
  expect(node('desktop-item-event').textContent).toContain('产品讨论');
  expect(node('desktop-item-todo').textContent).toContain('准备讨论提纲');
  const [, feishu, wecom, brief] = (await desk.read(scope)).items;
  expect(feishu.kind).toBe('access');
  expect(feishu.sourceId).toBe(brief.sourceId);
  expect(wecom.sourceId).toBe(brief.sourceId);
  links.proofs = { 'feishu.identity':verified, 'feishu.application':verified };
  await refresh();
  count(0, 3);
  verifiedChannels();
  await refresh();
  count(1, 3);
  expect(current().textContent).toContain('核验真人和机器人');
  await click('goal-later');
  expect(actions('edit').at(-1)).toMatchObject({ id:wecom.id, patch:{paused:true} });
  expect(rows()[1].textContent).toContain('已暂缓');
  expect(node('goal-brief')).toBeTruthy();
  links.proofs['wecom.identity'] = verified;
  await refresh();
  count(1, 3);
  await click(rows()[1]);
  await click('goal-toggle-wecom');
  expect(actions('edit').at(-1)).toMatchObject({ id:wecom.id, patch:{paused:false} });
  count(2, 3);
  expect(node('goal-brief')).toBeTruthy();
  expect(actions('wecom_preview')).toHaveLength(0);
  expect(calls('action')).toHaveLength(0);
});

it('飞书收晨报需实际消息证据，旧应用匹配、模拟消息、断线和未知回执均不计完成', async () => {
  await submit(0);
  await click('goal-later');
  await click('goal-later');
  links.proofs = { 'feishu.identity': verified, 'feishu.application': verified };
  await refresh();
  count(0, 5);
  verifiedChannels();
  delete links.messages.weixin;
  links.messages.feishu.reply.state = 'unknown';
  await refresh();
  count(0, 5);
  expect(rows()[2].textContent).toContain('待核对回执');
  expect(current().textContent).toContain('无需重复发送');
  links.messages.feishu.reply.state = 'accepted';
  links.messages.feishu.simulated = true;
  await refresh();
  count(0, 5);
  links.messages.feishu.simulated = false;
  snapshot.transport.connected = false;
  await refresh();
  count(0, 5);
  snapshot.transport.connected = true;
  await refresh();
  count(1, 5);
  links.feishuChanged = true;
  await refresh();
  count(0, 5);
  expect(calls('action')).toHaveLength(0);
});
it('个人微信仅凭连接、无本人私聊、模拟回复或未知回执不算完成，平台接收也不宣称本人已读', async () => {
  await submit(0);
  await click('goal-later');
  await click('goal-later');
  verifiedChannels();
  delete links.messages.weixin.reply.receivedAt;
  await refresh();
  count(1, 5);
  links.messages.weixin.reply.receivedAt = checkedAt;
  links.messages.weixin.simulated = true;
  await refresh();
  count(1, 5);
  links.messages.weixin.simulated = false;
  links.messages.weixin.reply.state = 'unknown';
  await refresh();
  count(1, 5);
  expect(rows()[3].textContent).toContain('待核对回执');
  expect(current().textContent).toContain('无需重复发送');
  links.messages.weixin.reply.state = 'accepted';
  await refresh();
  count(2, 5);
  expect(current().textContent).toContain('无法确认本人已读');
  snapshot.weixin.binding.generation = 'generation-b';
  await refresh();
  count(1, 5);
  links.messages.weixin.bindingGeneration = 'generation-b';
  await refresh();
  count(2, 5);
  snapshot.weixin.binding.session_ready = false;
  await refresh();
  count(1, 5);
  expect(calls('action')).toHaveLength(0);
});

async function selectFile(reference) {
  const input = node('sample-reference');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, reference);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('sample-preview');
}
it('八步含选定资料、语音和晨报。选定、空白、部分正文均不算已读。试听只更新本次原草稿，进度不替代试送', async () => {
  const items = await submit(3);
  const brief = items.find(item => item.kind === 'brief'), goalId = brief.sourceId;
  expect(button(node('desktop-item-brief'), '核对晨报草稿')).toBeTruthy();
  expect(button(node('desktop-item-brief'), '预览晨报')).toBeUndefined();
  count(0, 8);
  await read('calendar', { items: [event] });
  await read('todo', { items: [] });
  verifiedChannels();
  await refresh();
  count(4, 8);
  expect(current().textContent).toContain('听记纪要 ID');
  await selectFile('minutes-1');
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(node('sample-confirm')).toBeTruthy();
  count(4, 8);
  expect(calls('application.sample')).toMatchObject([{ goalId, app: 'qwennote', reference: 'minutes-1' }]);
  expect(samples.execute).not.toHaveBeenCalled();
  await click('sample-confirm');
  count(5, 8);
  expect(node('sample-docs')).toBeTruthy();
  for (const state of ['empty','partial','read']) {
    services.file = state;
    await selectFile('https://docs.qq.com/doc/example?private=x#page');
    count(5, 8);
    await click('sample-confirm');
    if (state !== 'read') {
      expect(node('sample-receipt').textContent).toContain(state === 'partial' ? '只读到部分内容' : '资料为空');
      await refresh();
      count(5, 8);
    }
  }
  count(6, 8);
  const checks = calls('application.sample').filter(r => r.confirm);
  expect(checks.map(r => [r.goalId, r.app, r.reference])).toEqual([
    [goalId, 'qwennote', 'minutes-1'], ...Array(3).fill([goalId, 'docs', 'example']),
  ]);
  expect(samples.execute).toHaveBeenCalledTimes(4);
  expect(JSON.stringify(calls('application.sample'))).not.toContain('private=x');
  expect(actions('morning_listen')).toHaveLength(0);
  await click('morning-listen');
  expect(actions('morning_listen')).toMatchObject([{ goalId, itemId: brief.id, fingerprint: morningVoice(services.tts, false).fingerprint, confirm: true }]);
  count(7, 8);
  expect(current().querySelector('audio')).toBeTruthy();
  await click(button(current(), '继续准备晨报'));
  expect(node('goal-brief')).toBeTruthy();
  await refresh();
  count(7, 8);
  expect(services.synth).toHaveBeenCalledOnce();
  expect(services.synth).toHaveBeenCalledWith(morningVoice(services.tts, false).sample);
  services.tts.speed = 1.2;
  await refresh();
  count(6, 8);
  links.configVersion = snapshot.workspace.configVersion = 'v2';
  await refresh();
  count(4, 8);
  expect(current().textContent).toContain('听记纪要 ID');
  expect(actions().filter(a => /^morning_/.test(a.op) && a.op !== 'morning_read').map(a => a.op)).toEqual(['morning_listen']);
  expect(calls('action')).toHaveLength(0);
});

it('只改用文字时暂缓试听，不合成、不投递。微信稍后连接也能先准备晨报', async () => {
  await submit(3);
  for (let step = 0; step < 6; step++) await click('goal-later');
  await click('morning-text');
  count(0, 8);
  expect(node('goal-brief')).toBeTruthy();
  expect(rows()[6].textContent).toContain('已暂缓');
  await click('goal-brief');
  expect(node('morning-preview').querySelector('fieldset input[type=checkbox]').checked).toBe(false);
  expect(services.synth).not.toHaveBeenCalled();
  expect(actions('edit').at(-1)).toMatchObject({ patch: { paused: true } });
  expect(actions().filter(a => /^morning_/.test(a.op) && a.op !== 'morning_read')).toHaveLength(0);
  expect(calls('application.sample')).toHaveLength(0);
});

it('登录后返回只复核现有选择。复核期间不能读取，换配置后清除旧预览，切换工作区不显示原交办', async () => {
  await submit(3);
  const minutes = rows().find(row => row.textContent.includes('听记'));
  await click(minutes);
  await click(button(minutes.parentElement, '查看这一步'));
  await selectFile('minutes-selected');
  const { promise, resolve } = Promise.withResolvers();
  services.delay = promise;
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(node('sample-confirm').disabled).toBe(true);
  await act(async () => resolve());
  expect(node('sample-confirm').disabled).toBe(false);
  expect(calls('application.sample')).toHaveLength(1);
  links.configVersion = snapshot.workspace.configVersion = 'v2';
  await refresh();
  expect(node('sample-confirm')).toBeNull();
  expect(current().textContent).not.toContain('minutes-selected');
  expect(samples.execute).not.toHaveBeenCalled();
  expect(calls('application.sample').some(row => row.confirm)).toBe(false);
  scope.sessionId = 'other-local';
  scope.authority = snapshot.workspaceBinding = 'other-binding';
  await refresh();
  expect(current()).toBeNull();
  expect(progress()).toBeNull();
  expect(node('desktop-compose').value).toBe('');
});

it('关联旧晨报计划要核对状态。未知回执只能核对原记录，失败、暂停和送达各自显示', async () => {
  const [calendar, todo, brief] = await submit(2);
  links.access = [calendar, todo].map(item => ({ platform: 'feishu', domain: item.title.slice(7), name: '个人',
    sourceId: item.id, reason: 'ready', sourceState: 'verified', checkedAt }));
  services.plan = { id: 'plan', title: '工作晨报', itemId: brief.id, active: true, schedule, target: '本人' };
  services.receipt = { channel: 'feishu', at: checkedAt, target: '本人', state: 'unknown', planId: 'plan', runId: 'original',
    deliveries: [{ id: 'text', channel: 'feishu', state: 'unknown', kind: 'text' }] };
  await refresh();
  count(2, 3);
  expect(rows()[2].textContent).toContain('待核对回执');
  expect(current().textContent).not.toContain('都已核对');
  await click('goal-brief');
  expect(node('morning-receipt').textContent).toContain('original');
  expect(node('morning-send')).toBeNull();
  services.receipt.state = 'failed';
  await click('morning-refresh');
  count(2, 3);
  expect(rows()[2].textContent).toContain('受阻');
  services.receipt.state = 'accepted';
  services.receipt.deliveries[0].state = 'sent';
  services.plan.active = false;
  await click('morning-refresh');
  count(2, 3);
  services.plan.active = true;
  await click('morning-refresh');
  count(3, 3);
  expect(node('morning-receipt').textContent).toContain('无法确认本人已读');
  expect(actions().filter(a => a.op.startsWith('morning_')).every(a => a.op === 'morning_read' && a.itemId === brief.id)).toBe(true);
});

it('从原晨报草稿试听可沿用原交办凭据，独立试听和串用其它目标不计入进度', async () => {
  const [first] = await submit(3);
  const state = await desk.read(scope);
  const item = state.items.find(i => i.kind === 'brief' && i.sourceId === first.sourceId);
  expect(state.morningEditorIds).toContain(item.id);
  const voice = morningVoice(services.tts,false);
  const sample = args => response('desktop.change',{op:'morning_listen',confirm:true,fingerprint:voice.fingerprint,...args});
  const proof = async () => (await response('desktop',{})).goalProofs[first.sourceId]?.voice;
  await sample({});
  expect(await proof()).toBeUndefined();
  await expect(sample({itemId:item.id,goalId:'another'})).rejects.toThrow(/原交办/);
  expect(await proof()).toBeUndefined();
  await sample({itemId:item.id});
  expect(await proof()).toMatchObject({state:'generated'});
  expect(services.synth).toHaveBeenCalledTimes(2);
});

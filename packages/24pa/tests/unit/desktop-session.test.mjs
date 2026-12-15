import { understand } from '../helpers/controlled-requirement.mjs';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { DesktopConversation } from '../../lib/desktop-conversation.js';
import { SqliteDb } from '../../lib/sqlite.js';
import { workspaceLedgerIdentity } from '../../lib/ledger-identity.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Window } from 'happy-dom';

let React, act, createRoot, root, host, factory, ctx, rpc, sessions, release, events, props, readDesktop;
let goalRpc, scope, directory;

// Load the same client entry and main slot that DSH uses. Observe submitted
// requests, retained session bindings and rendered text, including draft state.
beforeAll(async () => {
  const win = new Window({ url: 'http://localhost/' });
  for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLTextAreaElement', 'Event', 'localStorage']) {
    vi.stubGlobal(key, key === 'window' ? win : win[key]);
  }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  React = await import('react');
  ({ act } = React);
  ({ createRoot } = await import('react-dom/client'));
  win.__ModuleLoader__ = { load: module => { factory = module.factory; } };
  await import('../../client.js');
});

function store(initial) {
  const listeners = new Set();
  return { getSnapshot: () => initial,
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    set: next => { initial = next; for (const fn of listeners) fn(); } };
}
const event = (seq, type, data) => ({ type: 'event', event: { seq, time: 1000 + seq, type, data } });
const user = text => event(1, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text }] });
const assistant = text => event(6, 'assistant/message', { message: { content: [
  { type: 'reasoning', text: 'hidden-reasoning' }, { type: 'text', text }, { type: 'tool-call', arguments: 'private' },
] } });
function fixture(sessionId) {
  const permissions = store({ currentValue: 'workspace-write' });
  const agentPreset = store('pa24');
  return { sessionId, permissions, agentPreset, eventSource: store({ entries: [] }),
    session: {
      ...store({ sessionId, openState: 'open', removed: false, subagent: null }),
      projections: { faceOf: key => ({ permissions, agentPreset })[key] },
      beginSubmission: vi.fn(() => ({ requestId: 'request-1', abandon: vi.fn() })),
      prompt: vi.fn(async () => ({ ok: true, value: { accepted: true } })),
    } };
}
const reviewText = () => host.querySelector('[data-testid=desktop-review]').textContent;
const field = () => host.querySelector('[data-testid=desktop-compose]');
const messages = () => [...host.querySelectorAll('.pa24-desk-log article[data-role]')]
  .map(node => ({ role: node.dataset.role, text: node.lastChild.textContent }));
const refresh = async patch => {
  Object.assign(props, patch);
  await act(async () => host.querySelector('[data-testid=desktop-refresh]').click());
};
const send = async (text, twice = false) => {
  const input = field();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(input.value).toBe(text);
  await act(async () => {
    const button = host.querySelector('[data-testid=desktop-send]');
    button.click();
    if (twice) button.click();
  });
  return field()?.value;
};

beforeEach(async () => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  release = vi.fn();
  sessions = { first: fixture('first'), second: fixture('second') };
  events = new Map();
  const on = (key, fn) => { events.set(key, fn); return () => events.delete(key); };
  props = { sessionId: 'first', workspaceBinding: 'workspace-1', offline: false };
  rpc = vi.fn(async () => ({ sessionId: props.sessionId }));
  ctx = { on, get: key => key.startsWith('remote.') ? ctx.remote[key.slice(7)] : undefined, uiWorkspace: { openSession: vi.fn() }, sessions: {
    retain: vi.fn(id => ({ sessionId: id, ready: Promise.resolve(sessions[id]), release })),
  }, remote: { $on: on,
    permissionPresets: { catalog: vi.fn(async () => ({ ok: true, value: { options: [{ value: 'auto' }] } })) },
    pluginManager: { listBundles: vi.fn(async () => ({ ok: true, value: [{ name: '@deepseek-ai/dsh-experimental-auto-review', installed: true }] })) },
  } };
  const desk = new DesktopConversation(understand);
  directory = await mkdtemp(join(tmpdir(), 'pa24-panel-'));
  const ledger = await workspaceLedgerIdentity(join(directory,'workspace'),'');
  const db = new SqliteDb(join(directory,'local.sqlite'));
  await db.migrate(ledger);
  scope = { workspaceId:ledger.workspaceId,owner:'',sessionId:'first',timeZone:DEFAULT_CONFIG.timeZone,db,authority:'initial',active(){} };
  const current = () => ({ ...scope, sessionId:props.sessionId || 'before-open',authority:props.workspaceBinding });
  readDesktop = vi.fn(() => desk.read(current()));
  // Keep session management mocks independent of the side-effect-free
  // classification call. Exercise the same SQLite confirmation as the panel.
  goalRpc = vi.fn(payload => desk.run(current(), payload));
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    const { endpoint, payload } = JSON.parse(init.body);
    if (props.offline) throw Error('offline');
    let value;
    if (endpoint === 'desktop.change' && payload.op.startsWith('goal_')) value = await goalRpc(payload);
    else if (endpoint === 'action' || endpoint === 'desktop.change') value = await rpc(endpoint, payload, init.signal);
    if (endpoint === 'snapshot') value = { workspaceBinding: props.workspaceBinding, setupState: 'ready',
      workspace: { localSessionId: props.sessionId, path: '/workspace', config: DEFAULT_CONFIG },
      work: [], outbox: [], secrets: {}, readiness: { items: [] } };
    if (endpoint === 'applications') value = { workspaceBinding:props.workspaceBinding,access:[],components:{},proofs:{},
      sources:[],connectors:{},connectorPackages:[],schedules:[],messages:{},minutes:{},docs:{} };
    if (endpoint === 'desktop') value = await readDesktop();
    return { ok: true, json: async () => value ? { ok: true, value } : { ok: false, error: { message: 'unavailable' } } };
  }));
  let Panel;
  factory(name => { if (name !== 'react') throw Error(name); return React; }).apply({
    ...ctx, effect: fn => fn(),
    locale: { ...store({ active: 'zh' }), register: () => () => {}, bind: () => key => key, resolveText: ({ zh }) => zh },
    slots: { inject: (_name, fn) => fn(), register: (spec, view) => { if (spec.name === 'main') Panel = view; } },
  });
  await act(async () => root.render(React.createElement(Panel)));
  expect(field()).toBeTruthy();
  readDesktop.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  await scope.db.close();
  await rm(directory,{recursive:true,force:true});
  expect(events.size).toBe(0);
});

it('只问环境继续普通对话。本人再选账号时只出预览，取消不留交办，确认只保存一次', async () => {
  const { session } = sessions.first;
  const question = '现在是不是已经配置好基础环境？';
  expect(await send(question)).toBe('');
  expect(session.prompt).toHaveBeenCalledWith([{type:'text',text:question}], 'queue', expect.anything(), 'request-1');
  expect(host.querySelector('[data-testid=goal-preview]')).toBeNull();
  await send('飞书和企业微信',true);
  const preview = () => host.querySelector('[data-testid=goal-preview]');
  expect(session.beginSubmission.mock.results[1].value.abandon).toHaveBeenCalledOnce();
  expect(preview().textContent).toContain('这样安排，可以吗？');
  expect(preview().textContent).toContain('飞书和企业微信');
  expect((await readDesktop()).items).toEqual([]);
  await act(async () => host.querySelector('[data-testid=goal-cancel]').click());
  expect(preview()).toBeNull();
  expect(await readDesktop()).toMatchObject({revision:0,items:[]});
  await send('帮我接入飞书和企微');
  const proposal = (await readDesktop()).goalPreview;
  await act(async () => {
    const save = host.querySelector('[data-testid=goal-commit]');
    save.click();
    save.click();
  });
  expect(await readDesktop()).toMatchObject({revision:1,items:proposal.steps});
  expect(goalRpc.mock.calls.map(([input]) => input.op))
    .toEqual(['goal_preview','goal_preview','goal_cancel','goal_preview','goal_save']);
  expect(session.prompt).toHaveBeenCalledOnce();
  expect(rpc.mock.calls.map(([_,input])=>input.type)).toEqual(['robot.open']);
});

it('企微独立读取先核对身份，缺少组织不可确认，重复点击只提交一次', async () => {
  const element = key => host.querySelector('[data-testid="wecom-read-' + key + '"]');
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({ state:'confirmation', service:'calendar', source:{ name:'本人范围', filter:'all' },
    previewId:'identity-proof', name:'本人', ownerId:'person', authority:'bot:bot', organization:'' });
  await act(async () => element('calendar').click());
  expect(rpc).toHaveBeenCalledWith('desktop.change', { workspaceBinding: 'workspace-1', op:'wecom_preview', service:'calendar' }, expect.anything());
  expect(element('confirm').disabled).toBe(true);
  await act(async () => {
    const input = element('organization');
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, '示例组织');
    input.dispatchEvent(new Event('input', { bubbles:true }));
  });
  expect(element('confirm').disabled).toBe(false);
  rpc.mockResolvedValueOnce({ state:'verified', service:'calendar' });
  await act(async () => { element('confirm').click(); element('confirm').click(); });
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenLastCalledWith('desktop.change', { workspaceBinding:'workspace-1', op:'wecom_confirm',
    previewId:'identity-proof', organization:'示例组织', confirm:true }, expect.anything());
});

it('只在明确提交时核验绑定，同步双击不重复送达，原文与请求 ID 保持一致', async () => {
  const { session } = sessions.first, text = '明天上午开会\n再列待办';
  await refresh({});
  expect(ctx.sessions.retain).toHaveBeenCalledOnce();
  expect(rpc).not.toHaveBeenCalled();
  expect(session.prompt).not.toHaveBeenCalled();
  expect(await send(text, true)).toBe('');
  expect(rpc).toHaveBeenCalledWith('action', { type: 'robot.open', workspaceBinding: 'workspace-1' }, expect.anything());
  expect(session.beginSubmission).toHaveBeenCalledWith({ mode: 'queue', text, attachments: [] });
  expect(session.prompt).toHaveBeenCalledOnce();
  expect(session.prompt).toHaveBeenCalledWith([{ type: 'text', text }], 'queue', expect.anything(), 'request-1');
  expect(goalRpc).toHaveBeenCalledOnce();
  expect(goalRpc).toHaveBeenCalledWith(expect.objectContaining({
    op:'goal_preview', requestId:session.prompt.mock.calls[0][3], text, clientTimeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,
  }));
  expect(session.beginSubmission.mock.results[0].value.abandon).not.toHaveBeenCalled();
  expect(messages()).toEqual([]);
});

it('尚无本地会话时保留草稿，明确交办后才创建并投递到新绑定的会话', async () => {
  await refresh({ sessionId: null, workspaceBinding: 'new-workspace' });
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValue({ sessionId: 'second' });
  const opening = Promise.withResolvers();
  ctx.sessions.retain.mockReturnValueOnce({ sessionId:'second', ready:opening.promise, release });
  expect(await send('列出我的本地待办')).toBe('列出我的本地待办');
  expect(goalRpc).not.toHaveBeenCalled();
  await act(async () => opening.resolve(sessions.second));
  expect(field().value).toBe('');
  expect(rpc).toHaveBeenCalledWith('action', { type: 'robot.open', workspaceBinding: 'new-workspace' }, expect.anything());
  expect(sessions.first.session.prompt).not.toHaveBeenCalled();
  expect(sessions.second.session.prompt).toHaveBeenCalledOnce();
  expect(goalRpc).toHaveBeenCalledOnce();
  expect(goalRpc.mock.calls[0][0].requestId).toBe(sessions.second.session.prompt.mock.calls[0][3]);
});

it('从会话窗口回读本人和助理纯文本，重连替换不重复发送，不混入其他来源的回复', async () => {
  const entries = [user('本人'),
    event(2, 'user/message', { source: { kind: 'agent-instructions' }, content: [{ type: 'text', text: 'private' }] }),
    event(3, 'user/message', { source: { kind: 'time-context' }, content: [{ type: 'text', text: 'private' }] }),
    assistant('回答'), event(7, 'turn/end', { turn: 1 }),
    event(8, 'user/message', { source: { kind: 'automation' }, content: [{ type: 'text', text: 'internal' }] }),
    assistant('内部回执')];
  await act(async () => sessions.first.eventSource.set({ entries }));
  expect(messages()).toEqual([{ role: 'user', text: '本人' }, { role: 'assistant', text: '回答' }]);
  expect(readDesktop).toHaveBeenCalledOnce();
  await act(async () => events.get('connection/reset')());
  expect(release).toHaveBeenCalledOnce();
  expect(messages()).toHaveLength(2);
  expect(readDesktop).toHaveBeenCalledOnce();
  expect(sessions.first.session.prompt).not.toHaveBeenCalled();
  await refresh({ sessionId: 'second', workspaceBinding: 'workspace-2' });
  await act(async () => sessions.first.eventSource.set({ entries: [user('旧内容')] }));
  expect(messages()).toEqual([]);
});

it('会话改绑、预设变化和离线时隔离已加载的原文，不向旧会话提交', async () => {
  const { session } = sessions.first;
  await act(async () => sessions.first.eventSource.set({ entries: [user('仅原会话可见')] }));
  rpc.mockResolvedValueOnce({ sessionId: 'second' });
  expect(await send('改绑')).toBe('改绑');
  await act(async () => sessions.first.agentPreset.set('other'));
  expect(messages()).toEqual([]);
  expect(await send('其他预设')).toBe('其他预设');
  await refresh({ offline: true });
  expect(await send('离线')).toBe('离线');
  expect(session.prompt).not.toHaveBeenCalled();
});

it('权限状态由原生投影、目录和安装信息分别驱动，已选 Auto 时目录失效应阻止提交', async () => {
  expect(reviewText()).toContain('已安装');
  expect(reviewText()).toContain('本会话未开启');
  await act(async () => sessions.first.permissions.set({ currentValue: 'auto' }));
  expect(reviewText()).toContain('本会话已开启');
  ctx.remote.permissionPresets.catalog.mockResolvedValue({ ok: true, value: { options: [] } });
  await act(async () => events.get('permission-presets/catalog-changed')());
  expect(reviewText()).toContain('当前不可用');
  expect(await send('保留草稿')).toBe('保留草稿');
  await act(async () => sessions.first.permissions.set({ currentValue: 'danger-full-access' }));
  expect(await send('热移除后保留草稿')).toBe('热移除后保留草稿');
  expect(sessions.first.session.prompt).not.toHaveBeenCalled();
  ctx.remote.pluginManager.listBundles.mockResolvedValue({ ok: true, value: [] });
  await act(async () => events.get('plugin-manager/changed')());
  expect(reviewText()).toContain('未安装');
  ctx.remote.pluginManager.listBundles.mockRejectedValue(new Error('private reason'));
  await act(async () => events.get('plugin-manager/changed')());
  expect(reviewText()).toContain('安装状态待核实');
  expect(reviewText()).not.toContain('private reason');
});

it('在原会话审批，关联调用与审批，取消、审查失败和未到达回执分开显示', async () => {
  const entries = [user('提醒我'), event(2, 'tool/call', { callId: 'tool', name: 'pa24_delegate', arguments: 'private-args' }),
    event(3, 'approval/asked', { id: 'ask', callId: 'tool', reason: 'private-reason' })];
  await act(async () => sessions.first.eventSource.set({ entries }));
  expect(reviewText()).toContain('等你决定');
  expect(reviewText()).not.toContain('工具已执行');
  await act(async () => host.querySelector('[data-testid=desktop-review] button').click());
  expect(ctx.uiWorkspace.openSession).toHaveBeenCalledWith('first');
  const cancelled = [...entries, event(4, 'approval/decided', { id: 'ask', outcome: 'cancelled' })];
  await act(async () => sessions.first.eventSource.set({ entries: cancelled }));
  expect(reviewText()).toContain('已取消，未执行');
  await act(async () => sessions.first.eventSource.set({ entries: [...cancelled,
    event(5, 'tool/call', { callId: 'another', name: 'review' }),
    event(6, 'tool/result', { message: { toolCallId: 'another', isError: true, content: 'private-output' }, error: { code: 'AUTO_REVIEW_FAILED' } })] }));
  expect(reviewText()).toContain('审查失败，未执行');
  expect(reviewText()).not.toContain('private-');
});

it('重连后同一草稿先按请求 ID 查证，找回已受理消息后不会再投一次', async () => {
  const { session, eventSource } = sessions.first;
  session.prompt.mockRejectedValueOnce(new Error('lost receipt'));
  expect(await send('只做一次')).toBe('只做一次');
  await act(async () => events.get('connection/reset')());
  expect(await send('只做一次')).toBe('只做一次');
  const accepted = user('只做一次');
  accepted.event.data.source.rpcId = 'request-1';
  await act(async () => eventSource.set({ entries: [accepted] }));
  expect(await send('只做一次')).toBe('');
  expect(session.prompt).toHaveBeenCalledOnce();
  expect(goalRpc).toHaveBeenCalledOnce();
});

it('回执丢失和异步换工作区均不重投', async () => {
  const { session } = sessions.first;
  session.prompt.mockRejectedValueOnce(new Error('private details'));
  expect(await send('交办')).toBe('交办');
  expect(host.querySelector('.pa24-desk [role=alert]').textContent).toContain('避免重复提交');
  await act(async () => events.get('connection/reset')());
  const gate = Promise.withResolvers();
  rpc.mockReturnValueOnce(gate.promise);
  expect(await send('换工作区')).toBe('换工作区');
  expect(rpc).toHaveBeenCalledTimes(2);
  await refresh({ sessionId: 'second', workspaceBinding: 'workspace-2' });
  expect(field().value).toBe('');
  await act(async () => gate.resolve({ sessionId: 'first' }));
  expect(field().value).toBe('');
  expect(session.prompt).toHaveBeenCalledOnce();
  expect(sessions.second.session.prompt).not.toHaveBeenCalled();
});

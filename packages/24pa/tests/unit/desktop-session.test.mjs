import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { Window } from 'happy-dom';

let React, act, createRoot, root, host, value, Desk, create, ctx, rpc, sessions, release, events, props;

// Exercise the exact panel hook and its disclosure without depending on other
// dashboard polls. Production client.js is a single host-loaded factory.
beforeAll(async () => {
  const win = new Window({ url: 'http://localhost/' });
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', win.document);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  React = await import('react');
  ({ act } = React);
  ({ createRoot } = await import('react-dom/client'));
  const source = await readFile(new URL('../../client.js', import.meta.url), 'utf8');
  const fragment = source.slice(source.indexOf('function deskTranscript('), source.indexOf('const openRobot = async workspaceBinding'));
  create = new Function('React', 'h', 'ctx', 'rpc', 'L', 'date', 'icon', fragment + '\nreturn { useDeskSession, DesktopReview };');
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
const render = async patch => {
  props = { ...props, ...patch };
  await act(async () => root.render(React.createElement(Desk)));
};
const send = async text => {
  let result;
  await act(async () => { result = await value.send(text); });
  return result;
};
beforeEach(async () => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  release = vi.fn();
  sessions = { first: fixture('first'), second: fixture('second') };
  events = new Map();
  const on = (key, fn) => { events.set(key, fn); return () => events.delete(key); };
  props = { sessionId: 'first', workspaceBinding: 'workspace-1', offline: false, onChange: vi.fn() };
  rpc = vi.fn(async () => ({ sessionId: props.sessionId }));
  ctx = { on, get: key => key.startsWith('remote.') ? ctx.remote[key.slice(7)] : undefined, uiWorkspace: { openSession: vi.fn() }, sessions: {
    retain: vi.fn(id => ({ sessionId: id, ready: Promise.resolve(sessions[id]), release })),
  }, remote: { $on: on,
    permissionPresets: { catalog: vi.fn(async () => ({ ok: true, value: { options: [{ value: 'auto' }] } })) },
    pluginManager: { listBundles: vi.fn(async () => ({ ok: true, value: [{ name: '@deepseek-ai/dsh-experimental-auto-review', installed: true }] })) },
  } };
  const { useDeskSession, DesktopReview } = create(React, React.createElement, ctx, rpc, zh => zh, String, () => null);
  Desk = () => {
    value = useDeskSession(props);
    return React.createElement(DesktopReview, { review: value.review, openSession: value.openSession });
  };
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  expect(events.size).toBe(0);
});

it('只在明确提交时核验绑定，同步双击不重复送达，原文与请求 ID 保持一致', async () => {
  const { session } = sessions.first, text = '明天上午开会\n再列待办';
  await render({ onChange: vi.fn() });
  expect(ctx.sessions.retain).toHaveBeenCalledOnce();
  expect(rpc).not.toHaveBeenCalled();
  expect(session.prompt).not.toHaveBeenCalled();
  let responses;
  await act(async () => { responses = await Promise.all([value.send(text), value.send(text)]); });
  expect(responses).toEqual([{ ok: true, requestId: 'request-1' }, { ok: false }]);
  expect(rpc).toHaveBeenCalledWith('action', { type: 'robot.open', workspaceBinding: 'workspace-1' }, expect.anything());
  expect(session.beginSubmission).toHaveBeenCalledWith({ mode: 'queue', text, attachments: [] });
  expect(session.prompt).toHaveBeenCalledOnce();
  expect(session.prompt).toHaveBeenCalledWith([{ type: 'text', text }], 'queue', expect.anything(), 'request-1');
  expect(value.messages).toEqual([]);
});

it('从会话窗口回读本人和助理纯文本，重连替换不重复发送，不混入其他来源的回复', async () => {
  const entries = [user('本人'),
    event(2, 'user/message', { source: { kind: 'agent-instructions' }, content: [{ type: 'text', text: 'private' }] }),
    event(3, 'user/message', { source: { kind: 'time-context' }, content: [{ type: 'text', text: 'private' }] }),
    assistant('回答'), event(7, 'turn/end', { turn: 1 }),
    event(8, 'user/message', { source: { kind: 'automation' }, content: [{ type: 'text', text: 'internal' }] }),
    assistant('内部回执')];
  await act(async () => sessions.first.eventSource.set({ entries }));
  expect(value.messages).toEqual([{ id: 1, role: 'user', text: '本人' }, { id: 6, role: 'assistant', text: '回答' }]);
  expect(props.onChange).toHaveBeenCalledOnce();
  await act(async () => events.get('connection/reset')());
  expect(release).toHaveBeenCalledOnce();
  expect(value.messages).toHaveLength(2);
  expect(props.onChange).toHaveBeenCalledOnce();
  expect(sessions.first.session.prompt).not.toHaveBeenCalled();
  await render({ sessionId: 'second', workspaceBinding: 'workspace-2' });
  await act(async () => sessions.first.eventSource.set({ entries: [user('旧内容')] }));
  expect(value.messages).toEqual([]);
});

it('会话改绑、预设变化和离线时隔离已加载的原文，不向旧会话提交', async () => {
  const { session } = sessions.first;
  await act(async () => sessions.first.eventSource.set({ entries: [user('仅原会话可见')] }));
  rpc.mockResolvedValueOnce({ sessionId: 'second' });
  expect((await send('改绑')).ok).toBe(false);
  await act(async () => sessions.first.agentPreset.set('other'));
  expect(value.messages).toEqual([]);
  expect((await send('其他预设')).ok).toBe(false);
  await render({ offline: true });
  expect((await send('离线')).ok).toBe(false);
  expect(session.prompt).not.toHaveBeenCalled();
});

it('权限状态由原生投影、目录和安装信息分别驱动，已选 Auto 时目录失效应阻止提交', async () => {
  expect(host.textContent).toContain('已安装');
  expect(host.textContent).toContain('本会话未开启');
  await act(async () => sessions.first.permissions.set({ currentValue: 'auto' }));
  expect(host.textContent).toContain('本会话已开启');
  ctx.remote.permissionPresets.catalog.mockResolvedValue({ ok: true, value: { options: [] } });
  await act(async () => events.get('permission-presets/catalog-changed')());
  expect(host.textContent).toContain('当前不可用');
  expect((await send('保留草稿')).ok).toBe(false);
  await act(async () => sessions.first.permissions.set({ currentValue: 'danger-full-access' }));
  expect((await send('热移除后保留草稿')).ok).toBe(false);
  expect(sessions.first.session.prompt).not.toHaveBeenCalled();
  ctx.remote.pluginManager.listBundles.mockResolvedValue({ ok: true, value: [] });
  await act(async () => events.get('plugin-manager/changed')());
  expect(host.textContent).toContain('未安装');
  ctx.remote.pluginManager.listBundles.mockRejectedValue(new Error('private reason'));
  await act(async () => events.get('plugin-manager/changed')());
  expect(host.textContent).toContain('安装状态待核实');
  expect(host.textContent).not.toContain('private reason');
});

it('在原会话审批，关联调用与审批，取消、审查失败和未到达回执分开显示', async () => {
  const entries = [user('提醒我'), event(2, 'tool/call', { callId: 'tool', name: 'pa24_delegate', arguments: 'private-args' }),
    event(3, 'approval/asked', { id: 'ask', callId: 'tool', reason: 'private-reason' })];
  await act(async () => sessions.first.eventSource.set({ entries }));
  expect(host.textContent).toContain('等你决定');
  expect(host.textContent).not.toContain('工具已执行');
  await act(async () => host.querySelector('button').click());
  expect(ctx.uiWorkspace.openSession).toHaveBeenCalledWith('first');
  const cancelled = [...entries, event(4, 'approval/decided', { id: 'ask', outcome: 'cancelled' })];
  await act(async () => sessions.first.eventSource.set({ entries: cancelled }));
  expect(host.textContent).toContain('已取消，未执行');
  await act(async () => sessions.first.eventSource.set({ entries: [...cancelled,
    event(5, 'tool/call', { callId: 'another', name: 'review' }),
    event(6, 'tool/result', { message: { toolCallId: 'another', isError: true, content: 'private-output' }, error: { code: 'AUTO_REVIEW_FAILED' } })] }));
  expect(host.textContent).toContain('审查失败，未执行');
  expect(host.textContent).not.toContain('private-');
});

it('重连后同一草稿先按请求 ID 查证，找回已受理消息后不会再投一次', async () => {
  const { session, eventSource } = sessions.first;
  session.prompt.mockRejectedValueOnce(new Error('lost receipt'));
  expect(await send('只做一次')).toMatchObject({ ok: false, uncertain: true });
  await act(async () => events.get('connection/reset')());
  expect(await send('只做一次')).toMatchObject({ ok: false, uncertain: true });
  const accepted = user('只做一次');
  accepted.event.data.source.rpcId = 'request-1';
  await act(async () => eventSource.set({ entries: [accepted] }));
  expect(await send('只做一次')).toEqual({ ok: true, requestId: 'request-1' });
  expect(session.prompt).toHaveBeenCalledOnce();
});

it('回执丢失和异步换工作区均不重投', async () => {
  const { session } = sessions.first;
  session.prompt.mockRejectedValueOnce(new Error('private details'));
  expect(await send('交办')).toMatchObject({ ok: false, uncertain: true });
  expect(value.error).toContain('避免重复提交');
  await act(async () => events.get('connection/reset')());
  const gate = Promise.withResolvers();
  rpc.mockReturnValueOnce(gate.promise);
  let sending;
  await act(async () => { sending = value.send('换工作区'); });
  await render({ sessionId: 'second', workspaceBinding: 'workspace-2' });
  gate.resolve({ sessionId: 'first' });
  expect((await sending).ok).toBe(false);
  expect(session.prompt).toHaveBeenCalledOnce();
  expect(sessions.second.session.prompt).not.toHaveBeenCalled();
});

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fixture } from '../helpers/runtime.mjs';

let f, agent, events, state, hostWorkspace, sample, select, create, request, desk, item;
beforeEach(async () => {
  f = await fixture();
  const { rt, ctx, agents } = f;
  await rt.start();
  await rt.bind(await f.workspace('materials', { storage: 'sqlite' }));
  const { workspaceBinding, workspace: { localSessionId: sessionId, configVersion } } = rt.snapshot();
  desk = (op, args = {}) => rt.ownerWorkspace.desktop({ workspaceBinding, op, ...args });
  const proposal = await desk('goal_preview', { text: '帮我接入听记和腾讯文档', expectedRevision: 0, requestId: 'setup' });
  [item] = (await desk('goal_save', { ...proposal, expectedRevision: 0, confirm: true })).state.items;
  request = { workspaceBinding, app: 'qwennote', reference: 'meeting', goalId: item.sourceId, configVersion };
  sample = patch => rt.applicationAccess.sample({ ...request, ...patch }, new AbortController().signal);
  agent = agents.get(sessionId);
  events = [{ type: 'session/title', data: {} }, { type: 'session/end-seed', data: {} },
    { type: 'agent-preset/selected', data: { agentPreset: 'standard' } }];
  agent.session.ownEvents = () => events;
  state = { running: false, queue: [] };
  ctx.sessionController.state = async () => state;
  hostWorkspace = { ...rt.workspace, sessionIds: [sessionId] };
  ctx.workspaceRegistry.get = id => id === hostWorkspace.id ? hostWorkspace : undefined;
  ctx.workspaceRegistry.archivedSessionIds = [];
  create = vi.spyOn(ctx.sessionController, 'create');
  select = vi.fn(async (_agent, agentPreset) => {
    events.push({ type: 'agent-preset/selected', data: { agentPreset } });
    return agentPreset;
  });
  ctx.agentPresets = { composedPreset: () => events.findLast(e => e.type === 'agent-preset/selected')?.data.agentPreset, select };
});
afterEach(async () => {
  try {
    expect(create).not.toHaveBeenCalled();
    expect(f.prompts).toEqual([]);
    expect((await desk('read')).goalProofs).toEqual({});
  } finally {
    vi.restoreAllMocks();
    await f.cleanup();
  }
});

const restore = (token, patch) => sample({ token, restore: true, confirm: true, reference: undefined, ...patch });
it('单独确认后只改原会话预设。并发确认最多一次，已保存的草稿原样保留', async () => {
  const before = await desk('read');
  const { token, state } = await sample();
  expect(state).toBe('sessionRecovery');
  expect(select).not.toHaveBeenCalled();
  expect((await restore(token, { confirm: false })).state).toBe('stale');
  expect((await restore('other')).state).toBe('stale');
  expect(select).not.toHaveBeenCalled();
  const results = await Promise.all([restore(token), restore(token)]);
  expect(results.map(row => row.state).sort()).toEqual(['restored', 'stale']);
  expect(select).toHaveBeenCalledOnce();
  expect(select).toHaveBeenCalledWith(agent, 'pa24');
  expect((await desk('read')).items).toEqual(before.items);
  expect(await f.rt.desktopSessionId()).toBe(agent.id);
});

it('取消、超时、切换资料或交办、换配置及暂缓后恢复均使原确认失效', async () => {
  const offer = async () => (await sample()).token;
  const first = await offer();
  expect((await sample({ token: first, cancel: true })).state).toBe('cancelled');
  expect((await restore(first)).state).toBe('stale');
  const old = await offer();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120001);
  try { expect((await restore(old)).state).toBe('stale'); } finally { clock.mockRestore(); }
  for (const patch of [{ app: 'docs' }, { goalId: undefined }, { configVersion: 'different' }, { workspaceBinding: 'other' }]) {
    expect((await restore(await offer(), patch)).state).toBe('stale');
  }
  const prior = await offer();
  await desk('edit', { expectedRevision: 1, requestId: 'pause', id: item.id, patch: { paused: true } });
  await expect(restore(prior)).rejects.toThrow('原交办');
  await desk('edit', { expectedRevision: 2, requestId: 'continue', id: item.id, patch: { paused: false } });
  expect((await restore(prior)).state).toBe('stale');
  expect(select).not.toHaveBeenCalled();
});

it('恢复前逐项复核原身份、目录、登记与角色，拒绝不同工作区、归档、子会话和已换登记的会话', async () => {
  const blocked = async () => expect((await sample()).state).toBe('sessionBlocked');
  const header = agent.session.header;
  for (const patch of [{ cwd: '/elsewhere' }, { parentSession: 'parent' }, { origin: 'subagent' }, { isSeeded: true }, { agentPreset: 'standard' }]) {
    agent.session.header = { ...header, ...patch };
    await blocked();
  }
  agent.session.header = header;
  hostWorkspace.sessionIds = [];
  await blocked();
  hostWorkspace.sessionIds.push(agent.id);
  f.ctx.workspaceRegistry.archivedSessionIds.push(agent.id);
  await blocked();
  f.ctx.workspaceRegistry.archivedSessionIds = [];
  const { token } = await sample();
  await f.rt.repos.workspaceState.save(hostWorkspace.path, { localSessionId: 'other-local' });
  expect((await restore(token)).state).toBe('sessionBlocked');
  expect(select).not.toHaveBeenCalled();
});

it('即使当前登记与原会话编号一致，也不恢复已登记的远程身份', async () => {
  f.rt.weixin.register([{ session_id: agent.id, state: 'retired', enabled: false }]);
  expect((await sample()).state).toBe('sessionBlocked');
  expect(select).not.toHaveBeenCalled();
});

it('原对话有消息、已开始回合、排队中、正在运行或在确认前新增输入，均保留原预设', async () => {
  events.push({ type: 'session/end-seed', data: { inherited: true } });
  expect((await sample()).state).toBe('sessionBlocked');
  events.pop();
  for (const type of ['turn/start','user/message','assistant/message','agent/inbox/spliced','tool/call','subagent/descriptor']) {
    events.push({ type, data: {} });
    expect((await sample()).state).toBe('sessionBlocked');
    events.pop();
  }
  for (const invalid of [{ running: true, queue: [] }, { running: false, queue: [{}] }, { running: false, queue: null }]) {
    state = invalid;
    expect((await sample()).state).toBe('sessionBlocked');
  }
  state = { running: false, queue: [] };
  const { token } = await sample();
  events.push({ type: 'user/message', data: {} });
  expect((await restore(token)).state).toBe('sessionBlocked');
  expect(select).not.toHaveBeenCalled();
});

it('宿主拒绝或不支持原位切换时不新建会话，不把恢复计作一次读取', async () => {
  select.mockRejectedValueOnce(new Error('agent-preset/locked'));
  expect((await restore((await sample()).token)).state).toBe('sessionBlocked');
  expect(select).toHaveBeenCalledOnce();
  delete f.ctx.agentPresets.select;
  expect((await sample()).state).toBe('sessionBlocked');
});

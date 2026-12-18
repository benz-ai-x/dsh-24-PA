// arch-2: the panel action seam — dispatch goes through the registry, so
// tests hit the same interface the browser does (replace the old tautology
// guard that only checked the table contains its own strings).
import { describe, expect, it } from 'vitest';
import { fixture } from '../helpers/runtime.mjs';
import { PANEL_RPC, action, registerPanel } from '../../lib/panel.js';

const fakeRuntime = overrides => ({
  reloadWorkspace: async () => ({}),
  updateWorkspaceConfig: async () => ({}),
  ttsProbe: async () => ({ ok: true }),
  ...overrides,
});

describe('面板动作注册表（arch-2 seam 直测）', () => {
  it('未知动作拒绝（不再落同义反复断言）', async () => {
    await expect(action(fakeRuntime(), { type: 'nope.nope' }, fakeRuntime())).rejects.toThrow(/只提供/);
    await expect(action(fakeRuntime(), { type: '' }, fakeRuntime())).rejects.toThrow(/只提供/);
  });

  it('注册表覆盖 PANEL_RPC.actions 全部词汇（词汇表与 dispatch 面等价）', async () => {
    // actions 里的每个名字都可被 dispatch（未知名才被拒）——用受控 runtime
    // 逐名打点，拒绝信息必须是业务校验而非「只提供」。
    for (const name of Object.values(PANEL_RPC.actions)) {
      const rt = fakeRuntime();
      let caught;
      try {
        await action(rt, { type: name }, rt);
      } catch (error) {
        caught = error;
      }
      // 要么成功，要么是 handler 自身的业务校验错——不能是注册表缺失
      expect(caught ? caught.message : '').not.toMatch(/只提供/);
    }
  });

  it('handler 自带 payload 校验：缺配置补丁在 seam 拒绝', async () => {
    await expect(action(fakeRuntime(), { type: PANEL_RPC.actions.workspaceConfigUpdate }, fakeRuntime())).rejects.toThrow(/缺少配置补丁/);
    await expect(action(fakeRuntime(), { type: PANEL_RPC.actions.workspaceSecretUpdate, values: [] }, fakeRuntime())).rejects.toThrow(/缺少密钥补丁/);
    await expect(action(fakeRuntime(), { type: PANEL_RPC.actions.roleRegister }, fakeRuntime())).rejects.toThrow(/缺少角色定义/);
  });

  it('旧简报立即运行缺少计划编号时不产生运行或投递记录', async () => {
    const f = await fixture();
    try {
      await f.rt.bind(await f.workspace('digest-run', { storage: 'sqlite' }));
      const workspaceBinding = f.rt.workspaceBinding;
      const plan = await f.rt.repos.digests.insertPlan({ id: 'existing-brief', kind: 'morning', title: '原计划',
        schedule_id: null, session_id: f.rt.accessSessionId, schedule_spec: {}, status: 'paused', last_window: null,
        voice: false, skill: 'digest-morning' });
      await expect(action(f.rt, { type: PANEL_RPC.actions.digestRunNow, workspaceBinding }, f.rt)).rejects.toThrow(/计划.*不存在/);
      expect(await f.rt.repos.digests.occurrencesOf(plan.id)).toEqual([]);
      expect(await f.rt.repos.outbox.recent()).toEqual([]);
    } finally { await f.cleanup(); }
  });

  it('旧计划读回与修改核对工作区，同名计划不能跨工作区操作', async () => {
    const f = await fixture();
    try {
      await f.rt.bind(await f.workspace('one', { storage: 'sqlite' }));
      const { workspaceBinding } = await f.rt.digestCatalog.list();
      await f.rt.bind(await f.workspace('two', { storage: 'sqlite' }));
      await expect(f.rt.digestCatalog.list(workspaceBinding)).rejects.toThrow(/工作区已切换/);
      const { digestRunNow, digestReschedule, digestSetSkill, digestSetVoice } = PANEL_RPC.actions;
      for (const type of [digestRunNow, digestReschedule, digestSetSkill, digestSetVoice]) {
        await expect(action(f.rt, { type, planId: 'morning' }, f.rt)).rejects.toThrow(/缺少工作区绑定/);
        await expect(action(f.rt, { type, planId: 'morning', workspaceBinding }, f.rt)).rejects.toThrow(/工作区已切换/);
      }
    } finally { await f.cleanup(); }
  });

  it('未挂载原生调度也能从面板读到各自的旧简报和新晨报', async () => {
    const f = await fixture();
    try {
      await f.rt.bind(await f.workspace('digest-catalog', { storage: 'sqlite' }));
      const workspaceBinding = f.rt.workspaceBinding;
      const original = await f.rt.repos.digests.insertPlan({ id: 'legacy-brief', kind: 'morning', title: '固定模板晨报',
        schedule_id: null, session_id: f.rt.accessSessionId, schedule_spec: {}, status: 'paused', last_window: null,
        voice: false, skill: 'digest-morning' });
      const draft = await f.rt.taskPlans.draft({ workspaceBinding, preset: 'morning' });
      const { plan } = await f.rt.taskPlans.submit({ ...draft.form, op: 'save', workspaceBinding, requestId: 'save-original-morning' });
      let route;
      registerPanel({ effect: setup => setup(), connection: { fetch: { register: value => { route = value; } } } }, f.rt, f.rt);
      const request = new Request('http://localhost/api/24pa', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ endpoint: PANEL_RPC.endpoints.digests, payload: { workspaceBinding } }) });
      const response = await (await route.fetch(request)).json();
      expect(response).toMatchObject({ ok: true, value: { workspaceBinding, plans: [
        { planId: original.id, managed: false, status: 'paused', skill: 'digest-morning' },
        { planId: plan.id, managed: true, status: 'paused', skill: 'daily-planning' },
      ] } });
      expect(await f.rt.repos.digests.getPlan(original.id)).toEqual(original);
    } finally { await f.cleanup(); }
  });

  it('sources RPC 传递 workspaceBinding 并返回同一绑定', async () => {
    let route, received;
    const runtime = {
      inspectWorkspace: async work => work(),
      sourcePanel: { sources: async payload => { received = payload; return { workspaceBinding: payload.workspaceBinding, entries: [] }; } },
    };
    registerPanel({ effect: setup => setup(), connection: { fetch: { register: value => { route = value; } } } }, runtime, runtime);
    const response = await route.fetch(new Request('http://localhost/api/24pa', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint: PANEL_RPC.endpoints.sources, payload: { workspaceBinding: 'binding-a' } }) }));
    expect(received).toEqual({ workspaceBinding: 'binding-a' });
    expect(await response.json()).toEqual({ ok: true, value: { workspaceBinding: 'binding-a', entries: [] } });
  });

  it('home RPC 返回同一工作区的组合快照并传递绑定', async () => {
    let route, received;
    const home = { calendar: { count: 2 }, todos: { counts: { open: 3 } }, review: { count: 1 }, plans: { total: 1 }, runs: { runs24: 4 }, observedAt: '2026-11-01T02:00:00Z', workspaceBinding: 'binding-a' };
    const runtime = {
      inspectWorkspace: async work => work(),
      sourcePanel: { home: async payload => { received = payload; return home; } },
    };
    registerPanel({ effect: setup => setup(), connection: { fetch: { register: value => { route = value; } } } }, runtime, runtime);
    const response = await route.fetch(new Request('http://localhost/api/24pa', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint: PANEL_RPC.endpoints.home, payload: { workspaceBinding: 'binding-a' } }) }));
    expect(received).toEqual({ workspaceBinding: 'binding-a' });
    expect(await response.json()).toEqual({ ok: true, value: home });
  });

  it('重载失败经 RPC 传输结构化 saved_not_applied 证据', async () => {
    let route;
    const evidence = { state: 'saved_not_applied', savedHash: 'disk-hash', activeHash: 'runtime-hash' };
    const runtime = {
      inspectWorkspace: async work => work(),
      workspacePreferences: {
        update: async () => { throw Object.assign(new Error('reload failed'), { code: 'workspace_config_not_applied', evidence }); },
      },
    };
    registerPanel({ effect: setup => setup(), connection: { fetch: { register: value => { route = value; } } } }, runtime, runtime);
    const response = await route.fetch(new Request('http://localhost/api/24pa', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        endpoint: 'action',
        payload: { type: PANEL_RPC.actions.workspaceConfigUpdate, workspaceBinding: 'binding-a', config: { sources: {} } },
      }) }));
    expect(await response.json()).toEqual({ ok: false, error: { message: 'reload failed', code: 'workspace_config_not_applied', evidence } });
  });
});

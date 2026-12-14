import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { bootHost, dshBin } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';

it('五组偏好同一版本生效，真实会话新建 45 分钟草稿，冲突和重启保留原交办', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-preferences-')));
  const scriptPath = join(root, 'model.json');
  const model = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json') });
  const env = { PA24_WORKSPACE: '', PA24_TRANSPORT: 'fake', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: model.url };
  const autoReview = resolve(dirname(dshBin()), '../../../packages/experimental/auto-review');
  let host;
  const boot = async (reuseInstalled = false) => {
    host = await bootHost({ root, env, extraPlugins: [autoReview], reuseInstalled });
    return host.waitUntil(s => reuseInstalled ? !!s.workspace?.localSessionId : !!s.readiness.startedAt);
  };
  try {
    const initial = await boot();
    const bound = await host.api('action', { type: 'workspace.start', setupToken: initial.setupToken });
    const { workspaceBinding, workspace: { localSessionId: sessionId } } = bound;
    expect(bound.workspace.config.storage).toBe('sqlite');
    expect((await host.remote('permissionPresets/set', { request: { sessionId, preset: 'auto' } })).currentValue).toBe('auto');
    const patch = {
      preferences: { name: '小林', reminderMinutes: 20, quiet: true, quietStart: '22:30', quietEnd: '07:30',
        calendar: 'wecom', todo: 'feishu', notify: 'weixin', todoFilter: 'responsible' },
      sources: { ...bound.workspace.preferenceSources, meetingDurationMinutes: 45 },
      tts: { engine: 'volcengine', voice: 'zh_female_cancan_uranus_bigtts', speed: 1.2 },
      budget: { ...bound.workspace.config.budget, period: 'day', maxRequests: 20, maxTokens: null, warningRatio: 0.7 },
      workerModels: { memo: { provider: 'fixture', model: 'example' } },
      maxWorkers: 3, diagnosticRetentionDays: 20, enabledWorkers: ['memo', 'calendar'],
    };
    const prepare = async (base, config) => {
      const impact = await host.api('workspace.config-impact', { workspaceBinding, config });
      return () => host.api('action', { type: 'workspace.config-update', workspaceBinding, config,
        expectedConfigHash: base.workspace.sourceHash, expectedSourcesHash: base.workspace.preferenceSourcesHash, expectedImpactVersion: impact.version });
    };
    const save = await prepare(bound, patch);
    const stale = await prepare(bound, { preferences: { name: '另外的值' } });
    expect(model.requests).toEqual([]);
    const saved = await save();
    expect(saved.workspace.config).toMatchObject(patch);
    expect(saved.workspace.localSessionId).toBe(sessionId);
    await expect(stale()).rejects.toThrow(/已变|已被修改/);
    expect(model.requests).toEqual([]);
    const api = (endpoint, args) => host.api(endpoint, { workspaceBinding, ...args });
    const brief = { preset: 'morning' };
    expect((await api('plans.draft', brief)).configuration.delivery.channel).toBe('weixin');
    expect((await api('plans.draft', { ...brief, delivery: { channel: 'none' } })).configuration.delivery.channel).toBe('none');
    expect((await api('apps.compose', { id: 'builtin:daily-planning' })).schedule.channel).toBe('weixin');
    expect((await api('apps.compose', { text: '每天上午八点整理工作晨报' })).schedule.channel).toBe('weixin');
    expect((await api('apps.compose', { text: '每天上午八点整理工作晨报，只保存在工作区' })).schedule.channel).toBe('none');
    expect((await api('desktop.change', { op: 'morning_read' })).schedule.channel).toBe('weixin');
    expect((await api('plans')).total).toBe(0);
    expect(model.requests.map(row => [row.requirement, row.tools, JSON.parse(row.lastUserText).text])).toEqual([
      [true, [], '每天上午八点整理工作晨报'], [true, [], '每天上午八点整理工作晨报，只保存在工作区'],
    ]);
    const quote = '明天 14:00 安排产品讨论';
    const event = { kind: 'event', title: '产品讨论', day: 'tomorrow', time: '14:00', quote };
    await writeFile(scriptPath, JSON.stringify({ steps: [
      { tool: { name: 'pa24_workspace', input: { action: 'desktop_prepare', drafts: [event] } } },
      { text: JSON.stringify({ risk: 'low', decision: 'allow' }) }, { text: '已保存本地草稿。' },
    ] }));
    await host.remote('session/prompt', { request: { sessionId, mode: 'queue', requestId: randomUUID(), clientTimeZone: 'Asia/Shanghai',
      content: [{ type: 'text', text: quote }] } });
    expect((await host.remote('session/wait', { request: { sessionId, timeoutMs: 15000, maxMessages: 1 } })).reason).toBe('idle');
    const items = (await host.api('desktop', { workspaceBinding })).items;
    expect(items).toMatchObject([{ title: event.title, quote, time: '14:00', end: '14:45', defaultMinutes: 45, reminderMinutes: 20 }]);
    expect(items[0].target).toBeUndefined();
    expect(items[0].workId).toBeUndefined();
    const initialBrief = await api('desktop.change', { op: 'morning_read' });
    const schedule = { repeat: 'daily', time: '09:15', channel: 'wecom', voice: false, timeZone: 'Asia/Shanghai' };
    const draft = await api('desktop.change', { op: 'morning_save', requestId: randomUUID(), confirm: true,
      expectedRevision: initialBrief.revision, schedule });
    expect(draft.itemId).toBeTruthy();
    const { plan } = await api('action', { type: 'plan.change', op: 'save', requestId: randomUUID(),
      title: '原计划', skillId: 'builtin:digest-morning', timing: { type: 'daily', time: '09:00:00' },
      delivery: { channel: 'none' } });
    const before = await api('plans.inspect', { id: plan.id });
    expect(before.plan).toMatchObject({ id: plan.id, status: 'paused', owner_enabled: false, task_authorization: null });
    const prior = (await api('desktop')).items;
    expect(prior).toContainEqual(items[0]);
    await host.stop({ keepRoot: true });
    const reopened = await boot(true);
    expect(reopened.workspace.localSessionId).toBe(sessionId);
    expect(reopened.workspace.config).toMatchObject(patch);
    const config = { preferences: { notify: 'feishu' }, sources: { ...patch.sources, meetingDurationMinutes: 60 } };
    const change = await host.api('workspace.config-impact', { workspaceBinding: reopened.workspaceBinding, config });
    await host.api('action', { type: 'workspace.config-update', workspaceBinding: reopened.workspaceBinding, config,
      expectedConfigHash: reopened.workspace.sourceHash, expectedSourcesHash: reopened.workspace.preferenceSourcesHash, expectedImpactVersion: change.version });
    const readback = await host.api('snapshot');
    expect(readback.workspace.config).toMatchObject(config);
    expect(readback.outbox).toEqual([]);
    expect((await host.api('desktop', { workspaceBinding: reopened.workspaceBinding })).items).toEqual(prior);
    const unchanged = await host.api('desktop.change', { workspaceBinding: reopened.workspaceBinding, op: 'morning_read', itemId: draft.itemId });
    expect(unchanged).toMatchObject({ itemId: draft.itemId, schedule, plan: null });
    const after = await host.api('plans.inspect', { workspaceBinding: reopened.workspaceBinding, id: plan.id });
    expect(after.plan).toEqual(before.plan);
    expect(after.triggers.total).toBe(0);
  } finally {
    await host?.stop({ keepRoot: true });
    await model.close();
    await rm(root, { recursive: true, force: true });
  }
});

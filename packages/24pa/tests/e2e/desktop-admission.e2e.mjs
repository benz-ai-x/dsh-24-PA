import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';

it('桌面交办只向已绑定本地会话提交一次，重启后可关联原请求和回答', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-desktop-admission-')));
  const scriptPath = join(root, 'model.json');
  const llm = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json') });
  const env = { PA24_WORKSPACE: '', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url };
  let host;
  const boot = async (reuseInstalled = false) => {
    host = await bootHost({ root, env, extraPlugins: [], reuseInstalled });
    return host.waitUntil(s => !!s.readiness.startedAt, { label: '24私助启动完成' });
  };
  const open = workspaceBinding => host.api('action', { type: 'robot.open', workspaceBinding });
  const requestId = randomUUID();
  const content = [{ type: 'text', text: '请只回复一次，不调用工具或外发。' }];
  const reply = '已收到这次交办。';
  const checkHistory = async sessionId => {
    const { records } = await host.remote('session/events', { request: { address: { kind: 'session', sessionId }, maxMessages: 30 } });
    const events = records.map(row => row.event);
    const users = events.filter(e => e.type === 'user/message' && e.data.source?.kind === 'user');
    expect(users).toHaveLength(1);
    expect(users[0].data).toMatchObject({ source: { rpcId: requestId }, content });
    const after = events.slice(events.indexOf(users[0]) + 1);
    expect(after.filter(e => e.type === 'assistant/message').map(e => e.data.message.content)).toMatchObject([[{ type: 'text', text: reply }]]);
    expect(after.some(e => e.type === 'turn/end')).toBe(true);
    expect(after.some(e => e.type === 'tool/call')).toBe(false);
    expect(llm.requests).toHaveLength(1);
  };
  try {
    await writeFile(scriptPath, JSON.stringify({ steps: [{ text: reply }] }));
    const initial = await boot();
    const bound = await host.api('action', { type: 'workspace.start', setupToken: initial.setupToken });
    const original = bound.workspace.localSessionId;
    expect((await open(bound.workspaceBinding)).sessionId).toBe(original);
    // DSH's New Session action can repurpose a blank 24PA session (#297).
    await host.remote('session/create', { request: { sessionId: original, cwd: bound.workspace.path } });
    expect((await host.api('snapshot')).workspace.localSessionId).toBeNull();
    const { sessionId } = await open(bound.workspaceBinding);
    expect(sessionId).not.toBe(original);
    expect((await host.api('snapshot')).workspace.localSessionId).toBe(sessionId);
    const catalog = await host.remote('permissionPresets/catalog', {});
    expect(catalog.options.some(option => option.value === 'auto')).toBe(false);
    expect(llm.requests).toHaveLength(0);
    await host.remote('session/prompt', { request: { requestId, sessionId, mode: 'queue', content, clientTimeZone: 'Asia/Shanghai' } });
    const status = await host.remote('session/wait', { request: { sessionId, timeoutMs: 15_000, maxMessages: 1 } });
    expect(status.reason).toBe('idle');
    await checkHistory(sessionId);
    await host.stop({ keepRoot: true });
    const restored = await boot(true);
    await expect(open(bound.workspaceBinding)).rejects.toThrow(/工作区已切换/);
    expect(await open(restored.workspaceBinding)).toEqual({ sessionId });
    await checkHistory(sessionId);
  } finally {
    await host?.stop({ keepRoot: true });
    await llm.close();
    await rm(root, { recursive: true, force: true });
  }
}, 600_000);

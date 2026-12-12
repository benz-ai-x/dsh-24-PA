import { expect, it } from 'vitest';
import { mkdtemp, readFile, readdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';

it('首次使用在真实宿主只创建一个本地工作区，重启复用，目录丢失时保留发现记录', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-workspace-start-')));
  const home = join(root, 'home'), discovery = join(home, '24pa', 'workspace.json');
  const created = async () => (await readdir(home)).filter(name => name.startsWith('24pa-workspace-'));
  const llm = await startMockLlm({ scriptPath: join(root, 'model.json'), logPath: join(root, 'requests.json') });
  const env = { PA24_WORKSPACE: '', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url };
  let host;
  const boot = async () => {
    await host?.stop({ keepRoot: true });
    host = await bootHost({ root, env });
    return host.waitUntil(s => !!s.readiness.startedAt, { label: '24私助启动完成' });
  };
  try {
    const initial = await boot();
    expect(initial).toMatchObject({ setupState: 'new', setupDirectory: home, workspace: null });
    expect(await created()).toEqual([]);
    const start = () => host.api('action', { type: 'workspace.start', setupToken: initial.setupToken });
    const results = await Promise.allSettled([start(), start()]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const bound = results.find(r => r.status === 'fulfilled').value;
    expect(bound).toMatchObject({ setupState: 'ready', workspace: { config: { storage: 'sqlite', mode: 'demo' } }, transport: { connected: false }, outbox: [], work: [] });
    const { path, localSessionId } = bound.workspace;
    expect(dirname(path)).toBe(home);
    expect((await stat(join(path, 'AGENTS.md'))).mode & 0o777).toBe(0o600);
    expect(await created()).toEqual([basename(path)]);
    expect(await host.api('action', { type: 'robot.open' })).toEqual({ sessionId: localSessionId });
    const sessions = (await host.remote('session/list', { _request: {} })).items;
    expect(sessions.find(session => session.sessionId === localSessionId)?.blank).toBe(true);
    expect((await stat(join(path, 'data', 'pa24.db'))).size).toBeGreaterThan(0);
    const identity = await readFile(join(path, '.24pa', 'ledger-identity.json'), 'utf8');
    const restored = await boot();
    expect(restored).toMatchObject({ setupState: 'ready', workspace: { path, localSessionId } });
    expect(restored.workspaceBinding).not.toBe(bound.workspaceBinding);
    expect(await readFile(join(path, '.24pa', 'ledger-identity.json'), 'utf8')).toBe(identity);
    await expect(start()).rejects.toThrow(/已失效/);
    await host.stop({ keepRoot: true });
    await rename(path, join(root, 'preserved'));
    expect(await boot()).toMatchObject({ setupState: 'recovery', workspace: null });
    await expect(start()).rejects.toThrow(/已失效/);
    const recover = () => host.api('action', { type: 'workspace.bind', workspaceBinding: null, path });
    await expect(recover()).rejects.toThrow(/恢复原文件夹/);
    expect(JSON.parse(await readFile(discovery, 'utf8'))).toEqual({ path });
    expect(await created()).toEqual([]);
    await rename(join(root, 'preserved'), path);
    expect(await recover()).toMatchObject({ setupState: 'ready', workspace: { path, localSessionId } });
    expect(await readFile(join(path, '.24pa', 'ledger-identity.json'), 'utf8')).toBe(identity);
    await host.stop({ keepRoot: true });
    const db = join(path, 'data', 'pa24.db');
    await rename(db, join(root, 'preserved.db'));
    expect(await boot()).toMatchObject({ setupState: 'recovery', workspace: null });
    await expect(recover()).rejects.toThrow(/恢复完整的工作区/);
    await expect(stat(db)).rejects.toMatchObject({ code: 'ENOENT' });
    await rename(join(root, 'preserved.db'), db);
    expect(await recover()).toMatchObject({ setupState: 'ready', workspace: { path, localSessionId } });
    expect(await readFile(join(path, '.24pa', 'ledger-identity.json'), 'utf8')).toBe(identity);
    expect(llm.requests).toEqual([]);
  } finally {
    await host?.stop({ keepRoot: true });
    await llm.close();
    await rm(root, { recursive: true, force: true });
  }
}, 600_000);

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chmod, mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fixture } from '../helpers/runtime.mjs';

const wecom = '@deepseek-ai/dsh-wecom';
const feishu = '@deepseek-ai/dsh-feishu';
const bundle = { name: wecom, availability: 'profile', version: '0.3.0-rc.1', installed: true, enabled: true,
  rows: [{ entryId: 'apps:wecom', moduleName: wecom }] };
const entry = { entryId: 'apps:wecom', moduleName: wecom, enabled: true, fiberPhase: 'active' };
let f, rt, profile, bundles, entries, services;
const read = () => rt.installationStatus.read(rt.snapshot().workspaceBinding);

beforeEach(async () => {
  f = await fixture({ larkCliBin: undefined, wecomCliBin: undefined });
  profile = { name: 'isolated', dir: join(f.root, 'profile'), installAnchor: join(f.root, 'host.json') };
  await mkdir(profile.dir);
  await writeFile(profile.installAnchor, JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.3.0-rc.1' }));
  bundles = [wecom, feishu].map(name => ({ name, availability: 'missing', enabled: false, installed: false, rows: [] }));
  entries = [];
  services = { profileContext: profile, cliAccounts: {}, hmr: {}, pluginManager: {
    listBundles: vi.fn(async () => bundles), listPlugins: vi.fn(async () => entries),
    setPluginEnabled: vi.fn(), installBundle: vi.fn(),
  }, llm: { listProviders: vi.fn(() => [{ id: 'local-only' }]), listModels: vi.fn(), stream: vi.fn() } };
  const get = f.ctx.get;
  f.ctx.get = id => services[id] ?? get(id);
  rt = f.make();
});
afterEach(async () => { await f.cleanup(); });

async function prepareCli() {
  const base = join(profile.dir, 'node_modules');
  const platform = '@wecom/cli-' + process.platform + '-' + process.arch;
  for (const name of [wecom, '@wecom/cli', platform]) {
    await mkdir(join(base, name), { recursive: true });
    await writeFile(join(base, name, 'package.json'), JSON.stringify({ name, version: bundle.version }));
  }
  const executable = join(base, platform, 'bin', process.platform === 'win32' ? 'wecom-cli.exe' : 'wecom-cli');
  await mkdir(dirname(executable), { recursive: true });
  await writeFile(executable, 'never invoked', { mode: 0o755 });
  return executable;
}

it('同一进程从缺件、补装、等待加载到启用，预检和接入页共用当前实例状态', async () => {
  await rt.start();
  expect(await read()).toMatchObject({ setupState: 'new', profile: 'isolated', compatibility: 'compatible', version: bundle.version,
    model: 'registered', components: { wecom: { state: 'missing', cli: 'missing' } } });
  expect((await readdir(f.root)).filter(name => name.startsWith('24pa-workspace-'))).toEqual([]);
  const executable = await prepareCli();
  bundles[0] = { ...bundle, enabled: false };
  expect((await read()).components.wecom).toMatchObject({ state: 'disabled', cli: 'official' });
  bundles[0] = bundle;
  expect((await read()).components.wecom.state).toBe('pending');
  entries = [{ ...entry, fiberPhase: 'loading' }];
  expect((await read()).components.wecom.state).toBe('pending');
  entries = [entry];
  const loaded = await read();
  expect(loaded.components.wecom).toMatchObject({ state: 'loaded', cli: 'official', version: bundle.version });
  expect(f.prompts).toEqual([]);
  expect(services.llm.listModels).not.toHaveBeenCalled();
  expect(services.llm.stream).not.toHaveBeenCalled();
  expect(services.pluginManager.setPluginEnabled).not.toHaveBeenCalled();
  expect(services.pluginManager.installBundle).not.toHaveBeenCalled();
  await rt.startWorkspace(rt.snapshot().setupToken);
  const binding = rt.snapshot().workspaceBinding;
  await expect(rt.installationStatus.read(null)).rejects.toThrow(/切换/);
  expect((await rt.applicationAccess.list(binding)).components).toEqual(loaded.components);
  await chmod(executable, 0o644);
  expect((await read()).components.wecom).toMatchObject({ state: 'broken', cli: 'missing' });
  entries = [];
  bundles[0] = { ...bundle, availability: 'missing' };
  expect((await read()).components.wecom.state).toBe('broken');
});

it('正在变更、加载失败或没权限查看时不推断缺件，检查结果不透出路径与诊断', async () => {
  await rt.start();
  await prepareCli();
  bundles[0] = { ...bundle, source: 'private-source' };
  entries = [{ ...entry, fiberPhase: 'failed', diagnostic: 'private-diagnostic' }];
  const failed = await read();
  expect(failed.components.wecom).toMatchObject({ state: 'failed', reload: true });
  expect(JSON.stringify(failed)).not.toMatch(/private-source|private-diagnostic|node_modules/);
  delete services.hmr;
  expect((await read()).components.wecom.reload).toBe(false);
  entries = [{ ...entry, enabled: false }];
  expect((await read()).components.wecom.state).toBe('disabled');
  entries = [entry, entry];
  expect((await read()).components.wecom.state).toBe('unknown');
  bundles[0].error = { code: 'incompatible-version' };
  expect((await read()).components.wecom.state).toBe('incompatible');
  services.pluginManager.listBundles.mockRejectedValueOnce(new Error('private-content'));
  expect((await read()).components.wecom.state).toBe('unknown');
  delete services.pluginManager;
  services.llm.listProviders.mockReturnValue([]);
  await writeFile(profile.installAnchor, JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.2.0' }));
  expect(await read()).toMatchObject({ model: 'missing', compatibility: 'incompatible', components: { wecom: { state: 'unknown' } } });
  delete services.llm;
  delete services.profileContext;
  expect(await read()).toMatchObject({ version: null, model: 'unknown', compatibility: 'unknown', profile: null });
});

it('原目录缺失且启动脚本改指空目录时先恢复，不另建账本', async () => {
  await rt.start();
  await rt.startWorkspace(rt.snapshot().setupToken);
  const { path, localSessionId } = rt.snapshot().workspace;
  await rt.stop();
  const saved = join(f.root, 'saved');
  await rename(path, saved);
  f.options.workspacePath = join(f.root, 'empty');
  await mkdir(f.options.workspacePath);
  rt = f.make();
  await rt.start();
  expect(await read()).toMatchObject({ setupState: 'recovery', originalPath: path });
  expect(await readdir(f.options.workspacePath)).toEqual([]);
  await rename(saved, path);
  await rt.bind(path, false, null);
  expect(rt.snapshot().workspace).toMatchObject({ path, localSessionId });
  expect((await read()).setupState).toBe('ready');
});

it('维护前检查未结投递，不发送、不擅自重载，原记录仍可查', async () => {
  await rt.start();
  await rt.startWorkspace(rt.snapshot().setupToken);
  const outbox = rt.repos.outbox;
  const pending = await outbox.enqueue({ dedupKey: 'install-check', channel: 'local', target: 'fixture',
    kind: 'text', content: { text: 'private-data' } });
  const check = await read();
  expect(check.active).toMatchObject({ work: 0, outbox: 1, writes: 0, skills: false });
  expect(JSON.stringify(check)).not.toContain('private-data');
  expect(services.pluginManager.setPluginEnabled).not.toHaveBeenCalled();
  expect((await outbox.get(pending.row.id)).status).toBe('pending');
  expect(f.prompts).toEqual([]);
});

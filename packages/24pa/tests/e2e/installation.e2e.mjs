import { expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';

it('真实 DSH、隔离 SQLite，补装受控的企微组件后在同一实例续办', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-installation-')));
  const llm = await startMockLlm({ scriptPath: join(root, 'model.json'), logPath: join(root, 'calls.json') });
  const env = { PA24_WORKSPACE: '', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url };
  let host;
  try {
    host = await bootHost({ root, vendorClis: false, env });
    const fresh = await host.waitUntil(item => item.setupState === 'new', { label: '工作区检查' });
    const read = (workspaceBinding = null) => host.api('installation', { workspaceBinding });
    const before = await read();
    expect(before).toMatchObject({ profile: 'pa24-test', version: '0.3.0-rc.1', compatibility: 'compatible',
      setupState: 'new', components: { wecom: { state: 'missing', cli: 'missing' } } });
    const bound = await host.api('action', { type: 'workspace.start', setupToken: fresh.setupToken });
    const profile = join(root, 'home/profiles/pa24-test');
    const manifest = JSON.parse(await readFile(join(profile, 'package.json'), 'utf8'));
    // A local bundle with a controlled load failure. No real connector,
    // vendor executable or account is involved. The PluginManager and Loader are real.
    const name = '@deepseek-ai/dsh-wecom';
    const base = join(profile, 'node_modules');
    const plugin = join(base, name);
    const platform = '@wecom/cli-' + process.platform + '-' + process.arch;
    const executable = join(base, platform, 'bin', process.platform === 'win32' ? 'wecom-cli.exe' : 'wecom-cli');
    for (const pkg of [name, '@wecom/cli', platform]) {
      await mkdir(join(base, pkg, 'bin'), { recursive: true });
      const contents = { name: pkg, version: '0.3.0-rc.1', type: 'module', main: 'index.js' };
      if (pkg === name) contents.dsh = { bundle: { patch: './cordis.patch.yml' } };
      await writeFile(join(base, pkg, 'package.json'), JSON.stringify(contents));
    }
    await writeFile(join(plugin, 'index.js'), 'export function apply() { throw Error("fixture waiting"); }');
    await writeFile(join(plugin, 'cordis.patch.yml'), "- insert:\n    - id: wecom\n      name: '@deepseek-ai/dsh-wecom'\n");
    await writeFile(executable, 'never invoked', { mode: 0o755 });
    const save = () => writeFile(join(profile, 'package.json'), JSON.stringify(manifest));
    manifest.dependencies[name] = '0.3.0-rc.1';
    await save();
    const checked = () => read(bound.workspaceBinding);
    expect((await checked()).components.wecom).toMatchObject({ state: 'disabled', cli: 'official' });
    manifest.dsh.profile.bundles.push(name);
    await save();
    expect((await checked()).components.wecom.state).toBe('pending');
    const outcome = await host.remote('pluginManager/setBundleEnabled', { name, enabled: true });
    expect(outcome.application).toBe('failed');
    expect((await checked()).components.wecom).toMatchObject({ state: 'failed', reload: true });
    const plugins = await host.remote('pluginManager/listPlugins', {});
    const entry = plugins.find(item => item.moduleName === name);
    await writeFile(join(plugin, 'index.js'), 'export function apply() {}');
    const retried = await host.remote('pluginManager/setPluginEnabled', { id: entry.entryId, enabled: true });
    expect(retried.application).toBe('applied');
    expect((await checked()).components.wecom.state).toBe('loaded');
    expect((await host.api('applications', { workspaceBinding: bound.workspaceBinding })).components).toEqual((await checked()).components);
    const { path, localSessionId } = bound.workspace;
    expect((await host.api('snapshot')).workspace).toMatchObject({ path, localSessionId });
    await host.stop({ keepRoot: true });
    host = await bootHost({ root, vendorClis: false, env, reuseInstalled: true });
    const restored = await host.waitUntil(item => item.setupState === 'ready');
    expect(restored.workspace).toMatchObject({ path, localSessionId });
    expect(restored.workspaceBinding).not.toBe(bound.workspaceBinding);
    await expect(checked()).rejects.toThrow(/工作区已切换/);
    await expect(host.api('action', { type: 'workspace.start', setupToken: fresh.setupToken })).rejects.toThrow(/已失效/);
    expect((await read(restored.workspaceBinding)).components.wecom.state).toBe('loaded');
    const sessions = (await host.remote('session/list', { _request: {} })).items;
    expect(sessions.find(row => row.sessionId === localSessionId)?.blank).toBe(true);
    expect(bound.workspace.config.storage).toBe('sqlite');
    expect(llm.requests).toEqual([]);
  } finally {
    await host?.stop({ keepRoot: true });
    await llm.close();
    await rm(root, { recursive: true, force: true });
  }
});

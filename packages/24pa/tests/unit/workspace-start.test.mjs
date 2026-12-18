import nodeFs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtemp, readdir, rename, stat, symlink } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { action } from '../../lib/panel.js';
import { fixture, join, mkdir, readFile, writeFile } from '../helpers/runtime.mjs';

let f, record;
beforeEach(async () => {
  f = await fixture();
  record = join(f.options.stateDirectory, 'workspace.json');
});
afterEach(async () => { await f.cleanup(); });
const created = async () => (await readdir(f.root)).filter(name => name.startsWith('24pa-workspace-'));
const start = (token, extra = {}, rt = f.rt) => action(rt, { type: 'workspace.start', setupToken: token, ...extra }, rt);
const bind = (path, extra = {}) => action(f.rt, { type: 'workspace.bind', path, ...extra }, f.rt);

it('启动完成前或停止后不提供新建，丝毫不依赖浏览器偏好或其他 dsh 目录', async () => {
  expect(f.rt.snapshot().setupState).toBe('unavailable');
  await expect(start()).rejects.toThrow(/已失效/);
  f.ctx.workspaceRegistry.list = () => [{ id: 'other', path: f.root, title: '其他工作区' }];
  await f.rt.start();
  expect(f.rt.snapshot()).toMatchObject({ setupState: 'new', setupDirectory: f.root, workspace: null });
  const token = f.rt.snapshot().setupToken;
  expect(token).toBeTruthy();
  expect(f.rt.snapshot().setupToken).toBe(token);
  await expect(start()).rejects.toThrow(/已失效/);
  await expect(start(token, { path: f.root })).rejects.toThrow(/勿指定路径/);
  expect(await created()).toEqual([]);
  await f.rt.stop();
  expect(f.rt.snapshot().setupState).toBe('unavailable');
  await expect(start(token)).rejects.toThrow(/已停止/);
});

it('同一确认并发只创建一次，返回完整快照，不写入并列目录或启动外部业务', async () => {
  const other = await f.workspace('24pa-workspace-existing');
  const before = await readFile(join(other, 'AGENTS.md'), 'utf8');
  await f.rt.start();
  const token = f.rt.snapshot().setupToken;
  const results = await Promise.allSettled([start(token), start(token), bind(other, { workspaceBinding: null })]);
  expect(results.map(row => row.status)).toEqual(['fulfilled', 'rejected', 'rejected']);
  const result = results[0].value;
  expect(result).toMatchObject({ setupState: 'ready', workspace: { config: { mode: 'demo', storage: 'sqlite' } },
    outbox: [], work: [], diagnostics: null, transport: { connected: false }, configMeta: { fields: expect.any(Array) } });
  expect(result.setupToken).toBeUndefined();
  expect(result.setupDirectory).toBeUndefined();
  const path = result.workspace.path;
  expect(dirname(path)).toBe(f.root);
  expect((await created()).sort()).toEqual([basename(other), basename(path)].sort());
  expect(await readFile(join(other, 'AGENTS.md'), 'utf8')).toBe(before);
  expect(JSON.parse(await readFile(record, 'utf8'))).toEqual({ path });
  expect((await stat(join(path, 'data', 'pa24.db'))).size).toBeGreaterThan(0);
  expect(f.prompts).toHaveLength(0);
  expect((await f.rt.taskPlans.summary({ workspaceBinding: result.workspaceBinding })).total).toBe(0);
  await expect(start(token)).rejects.toThrow(/已失效/);
  await expect(bind(other, { workspaceBinding: 'expired' })).rejects.toThrow(/已切换/);
  expect(f.rt.snapshot().workspace.path).toBe(path);
  await expect(bind(other)).rejects.toThrow(/绑定标识/);
  expect((await bind(other, { workspaceBinding: result.workspaceBinding })).workspace.path).toBe(other);
});

it('先绑定已有目录后，旧确认无法创建目录或切走主人', async () => {
  const path = await f.workspace('owner');
  await f.rt.start();
  const token = f.rt.snapshot().setupToken;
  const [chosen, late] = await Promise.allSettled([bind(path, { workspaceBinding: null }), start(token)]);
  expect(chosen.value.workspace.path).toBe(path);
  expect(late.status).toBe('rejected');
  expect(f.rt.snapshot().workspace.path).toBe(path);
  expect(await created()).toEqual([]);
});

it('重启后旧确认失效，未创建目录', async () => {
  await f.rt.start();
  const token = f.rt.snapshot().setupToken;
  await f.rt.stop();
  const restarted = f.make();
  await restarted.start();
  expect(restarted.snapshot().setupState).toBe('new');
  await expect(start(token, {}, restarted)).rejects.toThrow(/已失效/);
  expect(await created()).toEqual([]);
});

it.each(['missing', 'corrupt', 'broken-link'])('发现记录指向缺失目录或不可读时只允许恢复（%s）', async kind => {
  await mkdir(f.options.stateDirectory);
  const missing = join(f.root, 'missing');
  if (kind === 'broken-link') await symlink(missing, record);
  else await writeFile(record, kind === 'corrupt' ? '{' : JSON.stringify({ path: missing }));
  await f.rt.start();
  expect(f.rt.snapshot()).toMatchObject({ setupState: 'recovery', workspace: null });
  await expect(start()).rejects.toThrow(/已失效/);
  await expect(bind(missing, { workspaceBinding: null })).rejects.toThrow();
  const empty = join(f.root, 'empty');
  await mkdir(empty);
  await expect(bind(empty, { workspaceBinding: null })).rejects.toThrow();
  expect(await readdir(empty)).toEqual([]);
  await expect(stat(missing)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await created()).toEqual([]);
});

it('确认前出现的发现记录不会被新建覆盖', async () => {
  await f.rt.start();
  const token = f.rt.snapshot().setupToken;
  const saved = JSON.stringify({ path: await f.workspace('existing') });
  await writeFile(record, saved);
  await expect(start(token)).rejects.toThrow(/记录已变化/);
  expect(f.rt.snapshot().setupState).toBe('recovery');
  expect(await readFile(record, 'utf8')).toEqual(saved);
  expect(await created()).toEqual([]);
});

it('模板写入失败仅清理空目录，须重新确认后重试', async () => {
  await f.rt.start();
  const token = f.rt.snapshot().setupToken;
  vi.spyOn(f.ctx.fs, 'writeText').mockRejectedValueOnce(new Error('cannot write template'));
  await expect(start(token)).rejects.toThrow(/cannot write template/);
  expect(f.rt.snapshot().setupState).toBe('new');
  await expect(start(token)).rejects.toThrow(/已失效/);
  expect(await created()).toEqual([]);
  expect((await start(f.rt.snapshot().setupToken)).setupState).toBe('ready');
  expect(await created()).toHaveLength(1);
});

it('模板生成后会话创建失败不重复建目录，重启恢复已确认的同一目录', async () => {
  await f.rt.start();
  const token = f.rt.snapshot().setupToken;
  vi.spyOn(f.ctx.sessionController, 'create').mockRejectedValueOnce(new Error('session refused'));
  await expect(start(token)).rejects.toThrow(/session refused/);
  const { path } = JSON.parse(await readFile(record, 'utf8'));
  expect(f.rt.snapshot().setupState).toBe('recovery');
  await expect(start(token)).rejects.toThrow(/已失效/);
  await f.rt.stop();
  const restarted = f.make();
  await restarted.start();
  expect(restarted.snapshot()).toMatchObject({ setupState: 'ready', workspace: { path } });
  expect(await created()).toEqual([basename(path)]);
});

it('发现记录写入失败不遗留模板，重启仍可安全确认一次', async () => {
  await f.rt.start();
  const token = f.rt.snapshot().setupToken;
  const link = nodeFs.promises.link;
  const reserve = vi.spyOn(nodeFs.promises, 'link').mockImplementation(async (source, target) => {
    if (target === record) throw new Error('disk full');
    return link(source, target);
  });
  syncBuiltinESMExports();
  try { await expect(start(token)).rejects.toThrow(/disk full/); }
  finally { reserve.mockRestore(); syncBuiltinESMExports(); }
  expect((await readdir(f.options.stateDirectory)).some(name => name.endsWith('.tmp'))).toBe(false);
  expect(await created()).toEqual([]);
  await expect(stat(record)).rejects.toMatchObject({ code: 'ENOENT' });
  await f.rt.stop();
  const restarted = f.make();
  await restarted.start();
  await start(restarted.snapshot().setupToken, {}, restarted);
  expect(await created()).toHaveLength(1);
});

it.each([false, true])('首次登记后尚未写模板即中断，只能续建确认过的同一目录（目录被替换=%s）', async replaced => {
  await mkdir(f.options.stateDirectory);
  const path = await mkdtemp(join(f.root, '24pa-workspace-'));
  const info = await stat(path, { bigint: true });
  const preparing = [info.dev, info.ino, info.birthtimeNs].join(':');
  await writeFile(record, JSON.stringify({ path, preparing }));
  if (replaced) { await rename(path, join(f.root, 'preserved')); await mkdir(path); }
  await f.rt.start();
  if (replaced) {
    expect(f.rt.snapshot().setupState).toBe('recovery');
    expect(await readdir(path)).toEqual([]);
  } else {
    expect(f.rt.snapshot()).toMatchObject({ setupState: 'ready', workspace: { path } });
    expect(JSON.parse(await readFile(record, 'utf8'))).toEqual({ path });
    expect((await stat(join(path, 'data', 'pa24.db'))).size).toBeGreaterThan(0);
  }
  expect(await created()).toEqual([basename(path)]);
});

it.each(['data/pa24.db', '.24pa/ledger-identity.json'])('历史工作区缺少 %s 不补建，恢复后复用同一会话', async file => {
  await f.rt.start();
  const { workspace } = await start(f.rt.snapshot().setupToken);
  await f.rt.stop();
  const missing = join(workspace.path, file);
  await rename(missing, join(f.root, 'preserved'));
  const restarted = f.make();
  await restarted.start();
  expect(restarted.snapshot().setupState).toBe('recovery');
  const recover = () => action(restarted, { type: 'workspace.bind', workspaceBinding: null, path: workspace.path }, restarted);
  await expect(recover()).rejects.toThrow(/恢复完整的工作区/);
  await expect(stat(missing)).rejects.toMatchObject({ code: 'ENOENT' });
  await rename(join(f.root, 'preserved'), missing);
  expect((await recover()).workspace.localSessionId).toBe(workspace.localSessionId);
});

it.each(['ledger', 'folder'])('显式路径经父目录软链接引用同一工作区，缺失 %s 时不补建', async missing => {
  const alias = join(f.root, 'alias');
  await symlink(f.root, alias, 'dir');
  f.options.workspacePath = join(alias, 'owner');
  await f.rt.start();
  const { path, localSessionId } = f.rt.snapshot().workspace;
  expect(path).toBe(join(f.root, 'owner'));
  await f.rt.stop();
  const target = missing === 'folder' ? path : join(path, 'data', 'pa24.db');
  await rename(target, join(f.root, 'preserved'));
  const restarted = f.make();
  await restarted.start();
  expect(restarted.snapshot().setupState).toBe('recovery');
  await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' });
  await restarted.stop();
  await rename(join(f.root, 'preserved'), target);
  const restored = f.make();
  await restored.start();
  expect(restored.snapshot()).toMatchObject({ setupState: 'ready', workspace: { path, localSessionId } });
});

import { chmod, readdir, rename, stat, symlink } from 'node:fs/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { rawAgentsMdConfig } from '../../lib/config.js';
import { writeWorkspaceConfiguration } from '../../lib/workspace-config.js';
import { fixture, join, readFile, writeFile } from '../helpers/runtime.mjs';
import { workspaceFiles } from '../helpers/workspace-files.mjs';

let f, path, file;
const read = () => readFile(file, 'utf8');
const mode = async () => (await stat(file)).mode & 0o777;
const save = (config = { folderToken: 'next' }) => f.rt.workspacePreferences.update(config);
beforeEach(async () => {
  f = await fixture();
  path = await f.workspace('owner', { ownerOpenId: 'ou_owner', folderToken: 'old' });
  file = join(path, 'AGENTS.md');
  await writeFile(file, '\uFEFF' + (await read()).replaceAll('\n', '\r\n') + '\r\n保留这条规则。\r\n');
  await chmod(file, 0o600);
  await f.rt.bind(path);
});
afterEach(async () => { vi.restoreAllMocks(); await f.cleanup(); });

it('只替换配置块，保留主人、规则字节及权限，忽略旧临时文件', async () => {
  const oldTemp = file + '.pa24-tmp';
  await writeFile(oldTemp, '别的文件');
  const before = await read();
  const write = vi.spyOn(f.ctx.fs, 'writeText');
  await save();
  expect(write).toHaveBeenCalledWith(expect.anything(), expect.any(String), { kind: 'replaceIfVersion', version: expect.any(String) },
    undefined, { mode: 'workspace-write', workspaceRoot: path });
  const after = await read();
  const rules = source => source.replace(/^```json\s*\n[\s\S]*?^```/m, '');
  expect(rules(after)).toBe(rules(before));
  expect(rawAgentsMdConfig(after)).toEqual({ ...rawAgentsMdConfig(before), folderToken: 'next' });
  expect(f.rt.config).toMatchObject({ storage: 'sqlite', ownerOpenId: 'ou_owner', folderToken: 'next' });
  expect(await mode()).toBe(0o600);
  expect(await readFile(oldTemp, 'utf8')).toBe('别的文件');
});

it('校验失败不写文件，旧配置继续生效', async () => {
  const before = await read();
  const write = vi.spyOn(f.ctx.fs, 'writeText');
  await expect(save({ maxWorkers: 9 })).rejects.toThrow(/maxWorkers/);
  await expect(save({ ownerOpenId: 'ou_other' })).rejects.toThrow(/主人/);
  expect(write).not.toHaveBeenCalled();
  expect(await read()).toBe(before);
  expect(await mode()).toBe(0o600);
  expect(f.rt.config.ownerOpenId).toBe('ou_owner');
});

it.each(['内容', '权限'])('校验期间其他编辑改变%s，宿主拒绝替换，保留最新文件', async kind => {
  const before = await read();
  const edited = kind === '内容' ? before + '新规则\n' : before;
  const check = async () => {
    if (kind === '内容') await writeFile(file, edited);
    else await chmod(file, 0o400);
  };
  await expect(writeWorkspaceConfiguration(path, { folderToken: 'next' }, check, { fs: f.ctx.fs })).rejects.toThrow(/已被修改/);
  expect(await read()).toBe(edited);
  expect(await mode()).toBe(kind === '内容' ? 0o600 : 0o400);
});

it('私有暂存写完后中断，原文件和旧生效配置不变，无暂存残留', async () => {
  const before = await read();
  const names = (await readdir(path)).sort();
  f.ctx.fs = workspaceFiles({ async inspectTemp({ stagingDir, tempPath }) {
    expect((await stat(stagingDir)).mode & 0o777).toBe(0o700);
    expect((await stat(tempPath)).mode & 0o777).toBe(0o600);
    throw new Error('interrupted publication');
  } });
  await expect(save()).rejects.toThrow(/interrupted publication/);
  expect((await readdir(path)).sort()).toEqual(names);
  expect(await read()).toBe(before);
  expect(await mode()).toBe(0o600);
  expect(f.rt.config.folderToken).toBe('old');
});

it('保存后重载失败时如实回报已写未生效，保留私有文件和原生效配置', async () => {
  vi.spyOn(f.rt, 'loadWorkspaceConfig').mockRejectedValueOnce(new Error('reload failed'));
  await expect(save()).rejects.toMatchObject({ code: 'workspace_config_not_applied', evidence: { state: 'saved_not_applied' } });
  expect(rawAgentsMdConfig(await read()).folderToken).toBe('next');
  expect(await mode()).toBe(0o600);
  expect(f.rt.config.folderToken).toBe('old');
});

it('工作区设置文件被换成链接时不改写链接或所指文件', async () => {
  const other = join(f.root, 'other.md');
  const before = await read();
  await rename(file, other);
  await symlink(other, file);
  await expect(save()).rejects.toThrow(/普通文件/);
  expect(await read()).toBe(before);
  expect(await readFile(other, 'utf8')).toBe(before);
  expect(await mode()).toBe(0o600);
});

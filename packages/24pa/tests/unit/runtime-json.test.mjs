import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createRuntimeJson, replaceRuntimeJson } from '../../lib/runtime-json.js';

it('同一路径并发首次预留仅有一个成功，不覆盖原对象且清理临时文件', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pa24-runtime-json-'));
  const path = join(dir, 'workspace.json');
  try {
    const values = [{ path: 'a' }, { path: 'b' }];
    const outcomes = await Promise.allSettled(values.map(value => createRuntimeJson(path, value)));
    const first = outcomes.findIndex(result => result.status === 'fulfilled');
    expect(first).toBeGreaterThanOrEqual(0);
    expect(outcomes[1 - first]).toMatchObject({ status: 'rejected', reason: { code: 'EEXIST' } });
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(values[first]);
    await expect(createRuntimeJson(path, { path: 'new' })).rejects.toMatchObject({ code: 'EEXIST' });
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(values[first]);
    expect(await readdir(dir)).toEqual(['workspace.json']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('原子替换失败不留临时文件，修复后可写入完整 0600 JSON', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pa24-runtime-json-'));
  const path = join(dir, 'workspace.json');
  try {
    await mkdir(path);
    await expect(replaceRuntimeJson(path, { path: 'current' })).rejects.toThrow();
    expect((await stat(path)).isDirectory()).toBe(true);
    expect(await readdir(dir)).toEqual(['workspace.json']);
    await rm(path, { recursive: true });
    await replaceRuntimeJson(path, { path: 'current' });
    if (process.platform !== 'win32') expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await readFile(path, 'utf8')).toBe('{\n  "path": "current"\n}\n');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

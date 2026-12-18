import { spawnSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const targets = {
  cordis: 'vendor/cordis',
  schemastery: 'vendor/schemastery',
  'dsh-schedule': 'packages/schedule/schedule',
  'dsh-tools': 'packages/core/tools',
  'dsh-tool-registry-native': 'packages/core/tool-registry-native',
  'dsh-system-prompt': 'packages/core/system-prompt',
  'dsh-session-data-persisted': 'packages/session/session-data-persisted',
  'dsh-session-projection': 'packages/session/session-projection',
  'dsh-util-file-operations': 'packages/util/file-operations',
};
let root, pkg, scope, harness;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pa24-peers-'));
  pkg = join(root, 'repo/packages/24pa');
  scope = join(pkg, 'node_modules/@deepseek-ai');
  harness = join(root, 'deepseek-harness');
  mkdirSync(join(pkg, 'scripts'), { recursive: true });
  copyFileSync(resolve(import.meta.dirname, '../../scripts/link-peer.mjs'), join(pkg, 'scripts/link-peer.mjs'));
  for (const name of Object.keys(targets)) {
    mkdirSync(join(scope, name), { recursive: true });
    writeFileSync(join(scope, name, 'original'), name);
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function buildHarness() {
  for (const [name, path] of Object.entries(targets)) {
    const dir = join(harness, path);
    mkdirSync(join(dir, 'lib/types'), { recursive: true });
    copyFileSync(resolve(import.meta.dirname, '../../node_modules/@deepseek-ai', name, 'package.json'), join(dir, 'package.json'));
    for (const ext of name === 'schemastery' ? ['mjs', 'cjs'] : ['js']) writeFileSync(join(dir, 'lib/index.' + ext), '');
    writeFileSync(join(dir, 'lib/types/index.d.ts'), '');
  }
}

function prepare(flag, args = []) {
  const env = { ...process.env, PA24_LINK_DSH: flag };
  return spawnSync(process.execPath, [...args, 'scripts/link-peer.mjs'], { cwd: pkg, env, encoding: 'utf8' });
}

function expectOriginals() {
  expect(readdirSync(scope).sort()).toEqual(Object.keys(targets).sort());
  for (const name of Object.keys(targets)) {
    expect(lstatSync(join(scope, name)).isDirectory()).toBe(true);
    expect(readFileSync(join(scope, name, 'original'), 'utf8')).toBe(name);
  }
}

it('没有相邻宿主时默认静默沿用锁文件', () => {
  const result = prepare();
  expect(result.status).toBe(0);
  expect(result.stderr).not.toContain('[pa24]');
  expectOriginals();
});

it('仅存在相邻宿主或显式关闭联调时保留所有已安装的包', () => {
  buildHarness();
  for (const flag of [undefined, '0']) {
    expect(prepare(flag).status).toBe(0);
    expectOriginals();
  }
});

it('主动联调时切换九个包，重复执行仍指向同一份宿主', () => {
  buildHarness();
  for (let pass = 0; pass < 2; pass++) {
    expect(prepare('1').status).toBe(0);
    expect(readdirSync(scope).sort()).toEqual(Object.keys(targets).sort());
    for (const [name, path] of Object.entries(targets)) {
      expect(realpathSync(join(scope, name))).toBe(realpathSync(join(harness, path)));
    }
  }
});

it.each([
  ['dsh-util-file-operations', 'lib/index.js'],
  ['dsh-schedule', 'lib/types/index.d.ts'],
  ['schemastery', 'lib/index.mjs'],
  ['schemastery', 'lib/index.cjs'],
])('%s 缺少 %s 时指出缺项并保留全部原件', (name, file) => {
  buildHarness();
  rmSync(join(harness, targets[name], file));
  const result = prepare('1');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(name);
  expectOriginals();
});

it('联调目录下包名不符时不替换依赖', () => {
  buildHarness();
  copyFileSync(join(harness, targets.cordis, 'package.json'), join(harness, targets['dsh-tools'], 'package.json'));
  const result = prepare('1');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('dsh-tools');
  expectOriginals();
});

it('创建链接中途出错时恢复已经移动的原件', () => {
  buildHarness();
  writeFileSync(join(pkg, 'fail.cjs'), `
    const fs = require('node:fs');
    const createLink = fs.symlinkSync;
    let created = 0;
    fs.symlinkSync = (...args) => {
      if (++created === 4) throw new Error('fixture link failure');
      return createLink(...args);
    };
  `);
  const result = prepare('1', ['--require', './fail.cjs']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('fixture link failure');
  expectOriginals();
});

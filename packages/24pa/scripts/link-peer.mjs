// Opt in for local development only. npm ci normally keeps the locked peers,
// even when a sibling harness is built. No checkout paths enter the package.
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync } from 'node:fs';
import { relative, resolve } from 'node:path';

const pkgDir = resolve(import.meta.dirname, '..');
const linkDir = resolve(pkgDir, 'node_modules/@deepseek-ai');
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

function checkTarget([name, path]) {
  const target = resolve(pkgDir, '../../../deepseek-harness', path);
  try {
    const pkg = JSON.parse(readFileSync(resolve(target, 'package.json'), 'utf8'));
    if (pkg.name !== '@deepseek-ai/' + name) throw new Error('包名不匹配');
    const entry = pkg.exports?.['.'];
    for (const file of new Set([entry?.types, entry?.import ?? entry?.default, entry?.require ?? entry?.default])) {
      if (!file || !statSync(resolve(target, file)).isFile()) throw new Error(`缺少构建入口 ${file}`);
    }
  } catch (error) {
    throw new Error(`[pa24] 本地 ${name} 不可用（${target}），已保留原依赖。`, { cause: error });
  }
  return { name, target };
}

function linkPeers(peers) {
  mkdirSync(linkDir, { recursive: true });
  const backup = mkdtempSync(resolve(linkDir, '.pa24-peers-'));
  const undo = [];
  try {
    for (const { name, target } of peers) {
      const link = resolve(linkDir, name);
      const original = resolve(backup, name);
      if (lstatSync(link, { throwIfNoEntry: false })) {
        renameSync(link, original);
        undo.push(() => renameSync(original, link));
      }
      symlinkSync(relative(linkDir, target), link, 'dir');
      undo.push(() => unlinkSync(link));
    }
  } catch (error) {
    const failures = [];
    for (const restore of undo.reverse()) {
      try { restore(); } catch (failure) { failures.push(failure); }
    }
    if (failures.length) throw new AggregateError([error, ...failures], `[pa24] 回滚未完成，原依赖保留在 ${backup}`);
    rmSync(backup, { recursive: true });
    throw error;
  }
  rmSync(backup, { recursive: true });
  console.log(`[pa24] 已链接本地 DSH 的 ${peers.length} 个开发依赖。`);
}

if (process.env.PA24_LINK_DSH === '1') linkPeers(Object.entries(targets).map(checkTarget));

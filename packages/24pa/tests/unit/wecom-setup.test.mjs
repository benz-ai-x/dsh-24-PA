// F16/F23 unit: the bundled wecom-setup.md guide must ship with the package
// and carry the step-by-step setup and channel contracts.
import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

describe('企微接入指南（wecom-setup.md）', () => {
  it('默认仅给当前一步，按需查看完整手册和关键契约', async () => {
    const content = await readFile(resolve(pkgDir, 'wecom-setup.md'), 'utf8');
    for (const heading of ['核对已确认范围内的准备情况', '本人操作参考（按需展开）', '块 A', '块 B', '复核当前一步', '授权到期后的续期（持续性）', '已知边界']) {
      expect(content).toContain(heading);
    }
    expect(content).toContain('默认只说明当前一步和原因');
    expect(content).toContain('desktop_goal');
    expect(content).not.toMatch(/一次交付|一口气做完|本人操作全量清单/);
    // #306/#307: the CLI comes from the official WeCom plugin, whose page also binds the bot.
    expect(content).toContain('连接企业微信');
    for (const retired of ['auth init', 'npm i -g', '宿主进程的 PATH']) expect(content).not.toContain(retired);
    expect(content).toContain('850002');
    expect(content).toContain('850003');
    expect(content).toContain('主动推送续期链接');
  });
});

// F15 unit: the bundled feishu-setup.md guide must ship with the package and
// carry every stage, and setupNextSteps must map every diagnostic state to a
// concrete guide-anchored next action.
import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupNextSteps } from '../../lib/feishu.js';

const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const baseConfig = {
  version: 1, mode: 'demo', larkProfile: '24PA', ownerOpenId: 'ou_x', folderToken: 'fld_x',
  tasklistId: 'tl_x', calendarId: 'primary', timeZone: 'Asia/Shanghai',
  appIdEnv: 'PA24_FEISHU_APP_ID', appSecretEnv: 'PA24_FEISHU_APP_SECRET',
  pgDsnEnv: 'PA24_PG_DSN', maxWorkers: 2, enabledWorkers: ['memo'], workerModels: {}, extraLocalTools: [],
};

const diag = (patch = {}) => ({
  checkedAt: '2026-10-07T00:00:00.000Z',
  source: { state: 'ok' },
  cli: { state: 'ok' },
  auth: { state: 'ok', openId: 'ou_x' },
  resources: [
    { id: 'folder', label: '文档目录', value: 'fld_x', state: 'ok' },
    { id: 'tasklist', label: '任务清单', value: 'tl_x', state: 'ok' },
    { id: 'calendar', label: '本人日历', value: 'primary', state: 'ok' },
  ],
  ...patch,
});

describe('飞书接入指南（feishu-setup.md）', () => {
  it('默认仅给当前一步，按需查看完整手册和关键契约', async () => {
    const content = await readFile(resolve(pkgDir, 'feishu-setup.md'), 'utf8');
    for (const heading of ['核对已确认范围内的准备情况', '本人操作参考（按需展开）', '块 A', '块 B', '块 C', '本人回报后你收尾', '复核当前一步', '故障对照表', '安全红线']) {
      expect(content).toContain(heading);
    }
    expect(content).toContain('默认只说明当前一步和原因');
    expect(content).toContain('desktop_goal');
    expect(content).not.toMatch(/一次交付|一口气做完|本人操作全量清单/);
    // #306/#307: the CLI comes from the official Feishu plugin, and linking the
    // app and signing in are that plugin's page operations, named as its page
    // names them; no terminal login or server installation remains.
    for (const anchor of ['官方飞书插件', '关联飞书应用', '登录飞书账号', '已连接', 'vendor-cli']) expect(content).toContain(anchor);
    for (const retired of ['auth login', '--device-code', '--domain im,task', 'config init', 'npm i -g', '宿主进程的 PATH']) expect(content).not.toContain(retired);
    expect(content).toContain('im.message.receive_v1');
    expect(content).toContain('card.action.trigger');
    // Ordering invariant: env before AGENTS.md, restart after.
    expect(content).toContain('先凭据（块 C），后 mode，再验证');
    expect(content).toContain('永不进 AGENTS.md、系统提示与备份');
  });
});

describe('setupNextSteps 状态映射', () => {
  it('CLI 不可执行时下一步就是检查给出的原因，并终止', () => {
    const steps = setupNextSteps(baseConfig, diag({ cli: { state: 'error', message: '找不到可执行的 lark-cli；请安装 lark-cli 并加入启动进程的 PATH。' }, auth: { state: 'missing' } }));
    expect(steps).toEqual(['找不到可执行的 lark-cli；请安装 lark-cli 并加入启动进程的 PATH。']);
  });

  it('AGENTS.md 已改未重载 → reload 提示', () => {
    const steps = setupNextSteps(baseConfig, diag({ source: { state: 'changed' } }));
    expect(steps.join('')).toContain('reload');
  });

  it('AGENTS.md 读取失败时不落入“全部就绪”，给出排查提示', () => {
    const steps = setupNextSteps(baseConfig, diag({ source: { state: 'error' } }));
    expect(steps.join('')).toContain('读取失败');
    expect(steps.join('')).not.toContain('全部就绪');
    expect(steps.join('')).not.toContain('全部通过');
  });

  it('auth missing → 请本人到宿主插件页的飞书插件登录，不再给出终端登录命令（#307）', () => {
    const steps = setupNextSteps(baseConfig, diag({ auth: { state: 'missing' } })).join('');
    for (const anchor of ['「飞书插件」', '「关联飞书应用」', '「登录飞书账号」']) expect(steps).toContain(anchor);
    for (const retired of ['auth login', '--device-code', '--profile']) expect(steps).not.toContain(retired);
  });

  it('auth unbound → 用 auth status 的 openId 绑定主人', () => {
    const steps = setupNextSteps({ ...baseConfig, ownerOpenId: '' }, diag({ auth: { state: 'unbound', openId: 'ou_real' } }));
    expect(steps.join('')).toContain('ownerOpenId');
    expect(steps.join('')).toContain('ou_real');
  });

  it('auth mismatch / unverified / error 各给对应处置', () => {
    expect(setupNextSteps(baseConfig, diag({ auth: { state: 'mismatch' } })).join('')).toContain('不一致');
    expect(setupNextSteps(baseConfig, diag({ auth: { state: 'unverified' } })).join('')).toContain('重新登录');
    expect(setupNextSteps(baseConfig, diag({ auth: { state: 'error' } })).join('')).toContain('更换应用');
  });

  it('资源缺失/报错 → 指南收尾节与权限点提示', () => {
    const steps = setupNextSteps(baseConfig, diag({
      resources: [
        { id: 'folder', label: '文档目录', value: '', state: 'missing' },
        { id: 'tasklist', label: '任务清单', value: 'tl_x', state: 'error' },
        { id: 'calendar', label: '本人日历', value: 'primary', state: 'ok' },
      ],
    }));
    expect(steps.join('')).toContain('folderToken');
    expect(steps.join('')).toContain('权限点');
  });

  it('知识库（F22）未配置是合法回退：不产生阻断步骤，all-clear 不被打断', () => {
    const steps = setupNextSteps(baseConfig, diag({
      resources: [
        { id: 'folder', label: '文档目录', value: 'fld_x', state: 'ok' },
        { id: 'wiki', label: '知识库', value: '', state: 'missing' },
        { id: 'tasklist', label: '任务清单', value: 'tl_x', state: 'ok' },
        { id: 'calendar', label: '本人日历', value: 'primary', state: 'ok' },
      ],
    }));
    expect(steps.join('')).not.toContain('wikiNodeToken');
    expect(steps.join('')).toContain('就绪');
  });

  it('知识库（F22）已配置但读取失败 → 权限提示带 wikiNodeToken 核对指引', () => {
    const steps = setupNextSteps(baseConfig, diag({
      resources: [
        { id: 'folder', label: '文档目录', value: 'fld_x', state: 'ok' },
        { id: 'wiki', label: '知识库', value: 'wikinode_x', state: 'error' },
        { id: 'tasklist', label: '任务清单', value: 'tl_x', state: 'ok' },
        { id: 'calendar', label: '本人日历', value: 'primary', state: 'ok' },
      ],
    }));
    expect(steps.join('')).toContain('wikiNodeToken');
    expect(steps.join('')).toContain('权限');
  });

  it('全部就绪：demo 指引切 feishu（用配置的环境变量名），feishu 指引端到端验收', () => {
    const demo = setupNextSteps(baseConfig, diag()).join('');
    expect(demo).toContain('PA24_FEISHU_APP_ID');
    expect(demo).toContain('feishu');
    const customEnv = setupNextSteps({ ...baseConfig, appIdEnv: 'MY_APP_ID', appSecretEnv: 'MY_APP_SECRET' }, diag()).join('');
    expect(customEnv).toContain('MY_APP_ID/MY_APP_SECRET');
    expect(customEnv).not.toContain('PA24_FEISHU_APP_ID');
    const feishu = setupNextSteps({ ...baseConfig, mode: 'feishu' }, diag()).join('');
    expect(feishu).toContain('/24pa');
  });
});

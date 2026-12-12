// Build the package, then run node scripts/feishu-ui.mjs <private-output-directory>.
// Real host, SQLite and desktop Chrome. Only the platform CLI, bot and model are fixtures.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { bootHost } from '../packages/24pa/tests/helpers/host.mjs';
import { startMockLlm } from '../packages/24pa/tests/helpers/mock-llm.mjs';
import { installSetupCli } from '../packages/24pa/tests/helpers/feishu-setup.mjs';
import { openPanelChrome } from './ui-chrome.mjs';

const destination = process.env.PA24_UI_OUTPUT || process.argv[2];
if (!destination) throw new Error('Supply a private output directory.');
const output = resolve(destination);
await mkdir(output, { recursive: true, mode: 0o700 });
const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-feishu-ui-')));
const version = process.env.PA24_E2E_OFFICIAL_CONNECTORS || '0.3.0-rc.1';
const report = { head: process.env.PA24_UI_HEAD || null, connector: version, node: process.version, screens: {}, keys: [], passed: false };
process.env.PA24_E2E_STORAGE = 'sqlite';
let host, model, cli, ui;
try {
  model = await startMockLlm({ scriptPath: join(root, 'model.json'), logPath: join(root, 'requests.json') });
  host = await bootHost({ root,
    env: { PA24_WORKSPACE: '', PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: 'cli_app', PA24_FEISHU_APP_SECRET: 'secret-test-only',
      DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: model.url },
    vendorClis: false, extraPlugins: ['@deepseek-ai/dsh-feishu@' + version],
    async beforeBoot({ profile }) { cli = await installSetupCli(root, join(profile, 'node_modules/@larksuite/cli/bin/lark-cli')); },
  });
  const initial = await host.waitUntil(row => row.setupState === 'new');
  await host.api('action', { type: 'workspace.start', setupToken: initial.setupToken });
  const launch = join(root, 'launch.json');
  await writeFile(launch, JSON.stringify({ url: host.url }), { mode: 0o600 });
  ui = await openPanelChrome([launch, output], 'feishu-ui.mjs <output-directory>');
  const { send, evaluate, waitFor, viewport, shot, sleep, openPanel } = ui;
  report.browser = await ui.version();
  const area = "document.querySelector('.pa24-fs-setup')";
  const button = label => `[...${area}.querySelectorAll('button')].find(b => !b.disabled && b.textContent.trim() === ${JSON.stringify(label)})`;
  const text = value => waitFor(`${area}?.innerText.includes(${JSON.stringify(value)})`, value, 15000);
  const key = async (key, code) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code,
      ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) });
  };
  const focus = async label => {
    const node = button(label);
    await waitFor('!!' + node, label, 10000);
    await evaluate("document.querySelector('#pa24-content').focus()");
    for (let n = 0; n < 50; n++) {
      if (await evaluate(`document.activeElement === ${node} && document.activeElement.matches(':focus-visible')`)) {
        report.keys.push({ label, tabs: n });
        return;
      }
      await key('Tab', 9);
    }
    throw new Error('Tab did not reach ' + label);
  };
  const choose = async (label, result) => {
    await focus(label);
    await key('Enter', 13);
    if (result) await text(result);
  };
  const matrix = async (lang, label) => {
    await focus(label);
    for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) {
      for (const theme of ['light', 'dark']) {
        await viewport(width, height, theme);
        await sleep(250);
        const id = lang + '-' + width + 'x' + height + '-' + theme;
        const result = await evaluate(`(() => {
          const area = ${area}, main = document.querySelector('.pa24'), button = ${button(label)};
          button.scrollIntoView({block: 'nearest', behavior: 'instant'});
          const bounds = button.getBoundingClientRect(), panel = main.getBoundingClientRect();
          return { focused: button === document.activeElement && button.matches(':focus-visible'),
            visible: bounds.top >= Math.max(panel.top, 0) - 1 && bounds.bottom <= Math.min(panel.bottom, innerHeight) + 1,
            overflow: Math.max(main.scrollWidth - main.clientWidth, area.scrollWidth - area.clientWidth, document.documentElement.scrollWidth - innerWidth),
            svg: area.querySelectorAll('svg').length, background: getComputedStyle(area).backgroundColor,
            private: /secret-test-only|secret-raw-authorization-link/.test(main.innerText) };
        })()`);
        report.screens[id] = result;
        await shot(id);
        assert.ok(result.focused && result.visible && result.svg && result.overflow <= 1 && !result.private, id + JSON.stringify(result));
        if (theme === 'dark') assert.notEqual(result.background, report.screens[id.replace(/dark$/, 'light')].background);
      }
    }
  };
  const timing = report.timing = {
    kind: 'desktop automation', locale: 'zh', viewport: '1440x900 light',
    humanTrials: 0, selfServiceRate: null, helpRequests: null, externalApprovalMs: null,
    platform: 'Pre-authorized CLI fixture. No real login, platform write, bot activation or message.',
    clock: 'Sum of actions starting on App connections. Home navigation measured separately.',
    wait: 'After click or Enter through visible UI readiness, polled every 200 ms. Input includes keyboard focus and CDP.',
    levels: ['App connections', 'Feishu setup with inline lists and previews'], steps: [],
  };
  const measure = async (id, level, input, until) => {
    const start = performance.now();
    await input();
    const entered = performance.now();
    await until();
    const end = performance.now();
    return { id, level, inputMs: Math.round(entered - start), waitMs: Math.round(end - entered),
      elapsedMs: Math.round(end - start) };
  };
  const elapsed = () => timing.steps.reduce((sum, step) => sum + step.elapsedMs, 0);
  const step = async (label, expected) => {
    const row = await measure(label, 2, () => choose(label), () =>
      waitFor(`${area}?.getAttribute('aria-busy') === 'false' && ${area}.innerText.includes(${JSON.stringify(expected)})`, label, 15000));
    timing.steps.push({ ...row, tabs: report.keys.at(-1).tabs });
  };
  const language = async (lang, record = false) => {
    await viewport(1440, 900, 'light');
    await send('Emulation.setUserAgentOverride', { userAgent: await evaluate('navigator.userAgent'),
      acceptLanguage: lang === 'zh' ? 'zh-CN,zh;q=0.9' : 'en-US,en;q=0.9' });
    await openPanel();
    const home = "document.querySelector('[data-testid=home-apps]:enabled')";
    const entry = "document.querySelector('[data-testid=app-feishu]:enabled')";
    await waitFor(home + '?.getClientRects().length', 'App connections link');
    const fromHome = await measure('home-apps', 0, () => evaluate(home + '.click()'),
      () => waitFor(entry + '?.getClientRects().length', 'Feishu entry'));
    const fromApps = await measure('app-feishu', 1, () => evaluate(entry + '.click()'),
      () => waitFor(area + '?.getClientRects().length', 'Feishu setup'));
    if (record) {
      timing.fromHome = fromHome;
      timing.steps.push(fromApps);
    }
  };
  await language('en');
  await cli.change({ error: true });
  await choose('Check sign-in', 'Authorization expired');
  assert.ok(!/secret-test-only|secret-raw-authorization-link/.test(await evaluate(area + '.innerText')));
  await shot('error');
  await cli.change({ error: false });
  await choose('Check sign-in', 'Confirm my account');
  await matrix('en', 'Confirm my account');
  await choose('Exit setup', 'Check sign-in');
  assert.equal((await host.api('snapshot')).workspace.config.ownerOpenId, '');
  await language('zh');
  await choose('核验登录账号', '确认这是我的账号');
  await matrix('zh', '确认这是我的账号');
  await choose('退出设置', '核验登录账号');

  // Fresh route without injected errors or viewport changes. Only the measured actions count.
  await cli.change({ pages: true });
  await language('zh', true);
  await step('核验登录账号', '确认这是我的账号');
  await step('确认这是我的账号', '本人账号已保存');
  timing.ownerVerifiedMs = elapsed();
  timing.ownerStepCount = timing.steps.length;
  for (const [label, resource] of [['选择日历', 'cal1'], ['选择任务清单', 'guid1'], ['选择文档目录', 'folder1']]) {
    await step(label, resource);
    if (label === '选择文档目录') await step('下一页', 'folder2');
    await step('选择', '确认保存目标');
    if (label === '选择文档目录') await shot('folder-preview');
    await step('确认保存目标', '目标已生效');
  }
  timing.resourcesSavedMs = elapsed();
  timing.resourceStepCount = timing.steps.length;
  await step('核对并预览启用', '确认启用飞书模式');
  timing.readyForActivationMs = elapsed();
  timing.stepCount = timing.steps.length;
  const waits = timing.steps.map(step => step.waitMs);
  timing.actionWaitRangeMs = { min: Math.min(...waits), max: Math.max(...waits) };
  const saved = await host.api('snapshot');
  assert.equal(saved.workspace.config.ownerOpenId, cli.initial.user.openId);
  assert.equal(saved.workspace.config.calendarId, 'primary');
  assert.equal(saved.workspace.config.tasklistId, 'guid1');
  assert.equal(saved.workspace.config.folderToken, 'folder2');
  assert.equal(saved.workspace.config.mode, 'demo');
  await choose('取消', '选择文档目录');
  await cli.change({ folders: [] });
  await choose('选择文档目录', '本页没有可列出的资源');
  await shot('empty');
  assert.deepEqual((await cli.read()).writes, []);
  assert.deepEqual(model.requests, []);
  assert.ok(!/secret-test-only|secret-raw-authorization-link/.test(JSON.stringify(host.logs())));
  assert.equal(ui.errors.filter(error => error.startsWith('exception:')).length, 0);
  report.passed = true;
} catch (error) {
  console.error('Feishu UI validation failed', String(error?.message).replaceAll(root, '<temporary-workspace>').slice(0, 400));
  await ui?.shot('failure');
  process.exitCode = 1;
} finally {
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
  console.log(JSON.stringify({ passed: report.passed, screens: Object.keys(report.screens).length, keyboard: report.keys.length }));
  await host?.stop({keepRoot:true});
  await model?.close();
  await rm(root, { recursive: true, force: true });
  await ui?.finish(report.passed);
}

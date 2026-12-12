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
  const language = async lang => {
    await viewport(1440, 900, 'light');
    await send('Emulation.setUserAgentOverride', { userAgent: await evaluate('navigator.userAgent'),
      acceptLanguage: lang === 'zh' ? 'zh-CN,zh;q=0.9' : 'en-US,en;q=0.9' });
    await openPanel();
    await evaluate("document.querySelector('#pa24-tab-setup').click()");
    const entry = `[...document.querySelectorAll('#pa24-content button')].find(b => /：(飞书|Feishu)$/.test(b.getAttribute('aria-label') || ''))`;
    await waitFor('!!' + entry, 'Feishu card');
    await evaluate(entry + '.click()');
    await waitFor('!!' + area, 'Feishu setup');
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
  await choose('确认这是我的账号', '选择文档目录');
  await cli.change({ folders: [] });
  await choose('选择文档目录', '本页没有可列出的资源');
  await shot('empty');
  await cli.change({ folders: cli.initial.folders, pages: true });
  await choose('选择文档目录', 'folder1');
  await choose('下一页', 'folder2');
  await choose('选择', '确认保存目标');
  await shot('folder-preview');
  await choose('确认保存目标', '目标已生效');
  const saved = await host.api('snapshot');
  assert.equal(saved.workspace.config.folderToken, 'folder2');
  assert.equal(saved.workspace.config.mode, 'demo');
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

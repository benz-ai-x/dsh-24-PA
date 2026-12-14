// Headless Chrome over the DevTools protocol for the computer-side walkthrough scripts: one place to launch the
// browser, open the 24私助 panel that an isolated host serves, read the page, take screenshots and collect page
// errors. A driver opens it with the host's output file and an output directory, walks its screens, and ends with
// finish(passed), which closes the browser and exits with 0 or 1.
//   PA24_UI_CHROME path of Chrome (default: the macOS application)
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Reads the page and writes report.json and screenshots into outDir. No real account is contacted. */
export async function openPanelChrome([hostOutput, outDir], usage) {
  if (!hostOutput || !outDir) throw new Error(`usage: ${usage}`);
  const info = JSON.parse(await readFile(hostOutput, 'utf8'));
  await mkdir(outDir, { recursive: true });
  const chromePath = process.env.PA24_UI_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const profile = await mkdtemp(join(tmpdir(), 'pa24-ui-chrome-'));
  const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--lang=zh-CN', '--no-first-run',
    '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  let target;
  for (let attempt = 0; attempt < 100 && !target; attempt++) {
    // Concurrent walkthroughs must not attach to each other's page.
    // Chrome writes its assigned port inside this launch's fresh profile.
    if (chrome.exitCode !== null || chrome.signalCode !== null) break;
    try {
      const [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/);
      if (/^\d+$/.test(port)) {
        const response = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(1000) });
        target = (await response.json()).find(row => row.type === 'page');
      }
    } catch { /* Profile and target list can still be starting. */ }
    if (!target) await sleep(200);
  }
  if (!target) {
    chrome.kill('SIGKILL');
    await rm(profile, { recursive: true, force: true }).catch(() => {});
    throw new Error('Chrome did not expose a page target');
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', reject); });
  let seq = 0; const pending = new Map(); const errors = [];
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); return; }
    if (message.method === 'Runtime.exceptionThrown') errors.push('exception: ' + String(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text).slice(0, 300));
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') errors.push('console.error: ' + message.params.args.map(arg => arg.value ?? arg.description ?? '').join(' ').slice(0, 300));
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') errors.push('log: ' + String(message.params.entry.text).slice(0, 300));
  });
  const send = (method, params = {}) => new Promise(resolve => { const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => {
    const reply = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (reply.result.exceptionDetails) throw new Error('page script failed: ' + JSON.stringify(reply.result.exceptionDetails).slice(0, 400));
    return reply.result.result.value;
  };
  const waitFor = async (expression, label, ms = 30000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (await evaluate(expression)) return true; await sleep(200); }
    throw new Error('timeout waiting for ' + label);
  };
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  // The host shows itself in the browser's language, and a headless page's is named over the protocol: the browser's
  // --lang switch does not reach navigator.language on every Chrome build. The walkthroughs read the Chinese panel.
  await send('Emulation.setUserAgentOverride', { userAgent: await evaluate('navigator.userAgent'), acceptLanguage: 'zh-CN,zh;q=0.9' });

  /** Loads the host's page and dismisses its own preview notice, then opens the 24私助 workspace. */
  // Existing drills exercise the manual cards. New dispatch drills stay in the
  // default view with openPanel({ manual: false }). Older hosts and setup
  // screens already open on their tabs.
  const openPanel = async ({ manual = true } = {}) => {
    await send('Page.navigate', { url: info.url });
    await sleep(2500);
    for (let attempt = 0; attempt < 60; attempt++) {
      // The host can render the panel behind its preview notice while saving the acknowledgement.
      if (await evaluate(`(() => {
        const notice = document.querySelector('[role="dialog"][aria-label="预览版说明"], [role="dialog"][aria-label="Preview Notice"]');
        if (notice) {
          [...notice.querySelectorAll('button:enabled')].find(node => ['继续', 'Continue'].includes(node.textContent.trim()))?.click();
          return false;
        }
        const directory = document.querySelector('[data-testid=desktop-manual]');
        if (directory?.getClientRects().length && !directory.closest('[inert]')) {
          if (!${manual}) return true;
          directory.click();
          return false;
        }
        const panel = document.querySelector('#pa24-content');
        if (panel) return !!document.querySelector('#pa24-tab-work') && !panel.closest('[inert]');
        const entry = [...document.querySelectorAll('span')].find(node => ['24私助工作区', '24PA Workspace'].includes(node.textContent.trim()));
        if (entry && !entry.closest('[inert]')) (entry.closest('[role="treeitem"], button, a, li') ?? entry).click();
        return false;
      })()`)) return;
      await sleep(700);
    }
    throw new Error('the panel did not open');
  };
  /** Opens one view of the workspace tab by the label of its entry (for example 定时任务 or 运行记录). The view
   * itself may still be loading when this returns: the walk waits for what it means to read. */
  const openWorkView = async label => {
    await evaluate(`document.querySelector('#pa24-tab-work').click()`); await sleep(600);
    const clicked = await evaluate(`(() => { const button = [...document.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') ?? '').endsWith('${label}'));
      if (!button) return false; button.click(); return true; })()`);
    if (!clicked) throw new Error(`no entry for ${label}`);
  };
  const shot = async name => {
    if (chrome.exitCode !== null || chrome.signalCode !== null) return;
    const reply = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(outDir, name + '.png'), Buffer.from(reply.result.data, 'base64'));
  };
  const viewport = async (width, height, theme) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
  };
  /** The browser names itself; evidence never hard-codes its version. */
  const version = async () => (await send('Browser.getVersion')).result?.product ?? 'unknown browser';
  /** A scheduling check must observe the actual browser process exit before the next trigger. */
  const close = async () => {
    if (chrome.exitCode === null && chrome.signalCode === null) {
      await new Promise(resolve => {
        const forced = setTimeout(() => chrome.kill('SIGKILL'), 3000);
        chrome.once('exit', () => { clearTimeout(forced); resolve(); });
        chrome.kill('SIGTERM');
      });
    }
    await rm(profile, { recursive: true, force: true, maxRetries:3 });
  };
  /** Closes the browser whatever happened and exits with 0 when passed, else 1. */
  const finish = async passed => {
    await close(); process.exit(passed ? 0 : 1);
  };
  return { info, outDir, send, evaluate, waitFor, sleep, shot, viewport, errors, openPanel, openWorkView, version, close, finish };
}

/** Horizontal overflow of a screen: the page or the section under review is wider than the viewport. `wide` is
 * reported by the readers but not judged: it also counts elements clipped inside a scrolling container. */
export const overflows = view => view.overflow.page > 0 || view.overflow.content > 0;

/** Counts elements reaching past the right edge of the viewport, clipped ones included. */
export const WIDE_COUNT = `[...document.querySelectorAll('*')].filter(node => node.getBoundingClientRect().right > innerWidth + 1).length`;

/** Runs a driver: prints what it recorded and exits through the browser's finish, also when the walk throws. */
export async function drive(ui, walk) {
  let result;
  try { result = await walk(); }
  catch (error) { console.error(error?.stack ?? String(error)); await ui.finish(false); return; }
  console.log(JSON.stringify(result));
  await ui.finish(result.passed === true);
}

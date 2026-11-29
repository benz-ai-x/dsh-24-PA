// Computer-side review of a Feishu row standing in for a WeChat plan result (#315). Walks the panel that
// `weixin-fallback-ui.mjs` serves, in headless Chrome over the DevTools protocol, and records what it shows.
// usage: node scripts/weixin-fallback-ui-drive.mjs <host-output.json> <out-dir> [stoodIn,ownerVerified]
//   PA24_UI_HEAD   recorded in the report; name the commit under review
//   PA24_UI_CHROME path of Chrome (default: the macOS application)
// Writes report.json (what every screen showed, the keyboard walk, page errors) and one screenshot per screen
// (<viewport>-<theme>-stoodIn.png, <viewport>-<theme>-ownerVerified.png, keyboard-1440x900-light-before/after.png).
// Exits with 1 when a screen shows a page error or horizontal overflow, or when the keyboard walk did not
// reach the owner's choice and produce the stand-in. It reads and clicks the isolated review host only: no
// real account is contacted.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.PA24_UI_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!process.argv[2] || !process.argv[3]) throw new Error('usage: weixin-fallback-ui-drive.mjs <host-output.json> <out-dir> [stoodIn,ownerVerified]');
const info = JSON.parse(await readFile(process.argv[2], 'utf8'));
const outDir = process.argv[3]; await mkdir(outDir, { recursive: true });
const only = process.argv[4] ? process.argv[4].split(',') : null;
const port = 9400 + Math.floor(Math.random() * 400);
const profile = await mkdtemp(join(tmpdir(), 'pa24-fallback-chrome-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--lang=zh-CN', '--no-first-run',
  '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let target;
for (let i = 0; i < 100 && !target; i++) {
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(row => row.type === 'page'); } catch {}
  if (!target) await sleep(200);
}
if (!target) throw new Error('Chrome did not expose a page target');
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

const SECTION = `[...document.querySelectorAll('section')].find(node => node.querySelector('h4')?.textContent.trim() === '结果投递与补投')`;
const openPanel = async () => {
  await send('Page.navigate', { url: info.url });
  await sleep(2500);
  // The host's own preview notice comes first on a fresh profile.
  await evaluate(`[...document.querySelectorAll('button')].find(node => node.textContent.trim() === '继续')?.click()`);
  for (let attempt = 0; attempt < 60; attempt++) {
    if (await evaluate(`!!document.querySelector('#pa24-tab-work')`)) return;
    await evaluate(`(() => { const entry = [...document.querySelectorAll('span')].find(node => node.textContent.trim() === '24私助工作区');
      if (entry) (entry.closest('[role="treeitem"], button, a, li') ?? entry).click(); })()`);
    await sleep(700);
  }
  throw new Error('the panel did not open');
};
const openHistory = async () => {
  await evaluate(`document.querySelector('#pa24-tab-work').click()`); await sleep(600);
  const opened = await evaluate(`(() => { const button = [...document.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') ?? '').endsWith('：运行记录'));
    if (!button) return false; button.click(); return true; })()`);
  if (!opened) throw new Error('no run-history entry');
  await waitFor(`[...document.querySelectorAll('button[aria-label]')].some(node => (node.getAttribute('aria-label') ?? '').startsWith('查看执行与投递：'))`, 'the run list');
  await sleep(800);
};
const closeDrawer = async () => { await evaluate(`document.querySelector('button.pa24-drawer-close')?.click()`); await sleep(300); };
const openDelivery = async runId => {
  await closeDrawer();
  const clicked = await evaluate(`(() => {
    const row = [...document.querySelectorAll('article.pa24-history-run-row')].find(node => node.textContent.includes('${runId}'));
    const button = row?.querySelector('button[aria-label^="查看执行与投递："]');
    if (!button) return false; button.click(); return true; })()`);
  if (!clicked) throw new Error('no row for run ' + runId);
  await waitFor(`!!document.querySelector('#pa24-history-drawer-tab-delivery')`, 'the run drawer');
  await evaluate(`document.querySelector('#pa24-history-drawer-tab-delivery').click()`);
  await waitFor(`!!${SECTION}`, 'the delivery section');
  await sleep(400);
};
const read = () => evaluate(`(() => {
  const section = ${SECTION}; if (!section) return null;
  section.scrollIntoView({ block: 'start' });
  const wide = [...document.querySelectorAll('*')].filter(node => node.getBoundingClientRect().right > innerWidth + 1).length;
  const article = section.querySelector('article');
  return { noticeLabel: article?.querySelector('p')?.textContent.trim() ?? null,
    status: section.querySelector('[role="status"]')?.textContent.trim() ?? null,
    rows: [...(article?.querySelectorAll('div.pa24-note') ?? [])].map(node => node.textContent.replace(/\\s+/g, ' ').trim()),
    buttons: [...section.querySelectorAll('button')].map(node => node.textContent.trim()),
    overflow: { page: document.documentElement.scrollWidth - innerWidth, content: section.scrollWidth - section.clientWidth, wide },
    background: getComputedStyle(document.body).backgroundColor };
})()`);
const shot = async name => {
  const reply = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(outDir, name + '.png'), Buffer.from(reply.result.data, 'base64'));
};
const report = [];
const views = { stoodIn: info.runs.stoodIn.id, ownerVerified: info.runs.ownerVerified.id };
for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) for (const theme of ['light', 'dark']) {
  const tag = `${width}x${height}-${theme}`;
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
  await openPanel(); await openHistory();
  const entry = { tag, views: {} };
  for (const [name, runId] of Object.entries(views)) {
    if (only && !only.includes(name)) continue;
    await openDelivery(runId);
    entry.views[name] = await read();
    await shot(`${tag}-${name}`);
  }
  report.push(entry);
}
// Keyboard: reach the owner's choice with Tab only, and press Enter on it.
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
await openPanel(); await openHistory(); await openDelivery(views.ownerVerified);
await evaluate(`(() => { const section = ${SECTION}; section.scrollIntoView({ block: 'start' }); section.setAttribute('tabindex', '-1'); section.focus(); return true; })()`);
let presses = 0, choice = null;
while (presses < 80 && !choice) {
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  presses++;
  const active = await evaluate(`(() => { const node = document.activeElement; if (!node || node === document.body) return null; const style = getComputedStyle(node);
    return { text: node.textContent.trim().slice(0, 40), tag: node.tagName, outline: style.outlineStyle + ' ' + style.outlineWidth, inside: !!node.closest('section') && node.closest('section').querySelector('h4')?.textContent.trim() === '结果投递与补投' }; })()`);
  if (active?.text === '改由飞书送达') choice = active;
}
let afterEnter = null, appeared = false;
if (choice) {
  await shot('keyboard-1440x900-light-before');
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined });
  appeared = await waitFor(`(${SECTION})?.textContent.includes('回退到飞书：原微信投递未能送达。')`, 'the stand-in chosen with the keyboard', 20000).catch(() => false);
  afterEnter = await read();
  await shot('keyboard-1440x900-light-after');
}
const keyboard = { presses, found: Boolean(choice), focus: choice, appeared, afterEnter: afterEnter && { noticeLabel: afterEnter.noticeLabel, status: afterEnter.status, buttons: afterEnter.buttons, rows: afterEnter.rows, overflow: afterEnter.overflow } };
// The browser names itself; the evidence does not hard-code its version.
const version = (await send('Browser.getVersion')).result?.product ?? 'unknown browser';
const output = { head: process.env.PA24_UI_HEAD ?? null, chrome: `${version} headless`, lang: 'zh-CN', report, keyboard, errors: [...new Set(errors)] };
await writeFile(join(outDir, 'report.json'), JSON.stringify(output, null, 2));
// `wide` is reported but not judged: it also counts elements clipped inside a scrolling container.
const over = view => view.overflow.page > 0 || view.overflow.content > 0;
const overflow = report.some(row => Object.values(row.views).some(over)) || Boolean(afterEnter && over(afterEnter));
const passed = output.errors.length === 0 && !overflow && keyboard.found && keyboard.appeared;
console.log(JSON.stringify({ head: output.head, chrome: output.chrome, tags: report.map(row => row.tag), errors: output.errors.length, overflow,
  keyboard: { presses, found: keyboard.found, appeared, after: afterEnter?.noticeLabel ?? null }, passed }));
chrome.kill('SIGKILL'); await rm(profile, { recursive: true, force: true }).catch(() => {}); process.exit(passed ? 0 : 1);

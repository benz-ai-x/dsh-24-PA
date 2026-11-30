// Computer-side review of WeChat as a plan's delivery target in the plan form (#281, spec 2.23). Walks the panel that
// `weixin-open-ui.mjs` serves, in headless Chrome over the DevTools protocol, and records what it shows.
// usage: node scripts/weixin-open-ui-drive.mjs <host-output.json> <out-dir>
//   PA24_UI_HEAD   recorded in the report; name the commit under review
//   PA24_UI_CHROME path of Chrome (default: the macOS application)
// Writes report.json (the delivery options, the chosen value and the notes on every screen, the keyboard walk, page
// errors) and one screenshot per screen (form-<viewport>-<theme>.png, form-1440x900-light-keyboard.png).
// Exits with 1 when a screen shows a page error or horizontal overflow, when WeChat is not listed or its note
// not shown, or when the keyboard walk does not reach WeChat. It reads and clicks the isolated review host only:
// no real account is contacted.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.PA24_UI_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!process.argv[2] || !process.argv[3]) throw new Error('usage: weixin-fallback-ui-drive.mjs <host-output.json> <out-dir> [stoodIn,ownerVerified]');
const info = JSON.parse(await readFile(process.argv[2], 'utf8'));
const outDir = process.argv[3]; await mkdir(outDir, { recursive: true });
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

// The plan form's delivery field: a label whose own text is "结果投递", and the select inside it.
const FIELD = `[...document.querySelectorAll('label')].find(node => [...node.childNodes].some(child => child.nodeType === 3 && child.textContent.trim() === '结果投递'))?.querySelector('select')`;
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
const openForm = async () => {
  await evaluate(`document.querySelector('#pa24-tab-work').click()`); await sleep(600);
  const clicked = await evaluate(`(() => { const button = [...document.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') ?? '').endsWith('：定时任务'));
    if (!button) return false; button.click(); return true; })()`);
  if (!clicked) throw new Error('no scheduled-tasks entry');
  await waitFor(`[...document.querySelectorAll('button')].some(node => node.textContent.trim() === '复盘预设')`, 'the evening preset');
  await sleep(500);
  await evaluate(`[...document.querySelectorAll('button')].find(node => node.textContent.trim() === '复盘预设').click()`);
  await waitFor(`!!${FIELD}`, 'the delivery field of the plan form');
  await sleep(400);
};
const read = () => evaluate(`(() => {
  const select = ${FIELD}; if (!select) return null;
  select.scrollIntoView({ block: 'center' });
  const section = select.closest('section');
  const wide = [...document.querySelectorAll('*')].filter(node => node.getBoundingClientRect().right > innerWidth + 1).length;
  return { options: [...select.options].map(option => option.value), value: select.value,
    notes: [...(section?.querySelectorAll('p.pa24-note') ?? [])].map(node => node.textContent.trim()),
    overflow: { page: document.documentElement.scrollWidth - innerWidth, content: (section?.scrollWidth ?? 0) - (section?.clientWidth ?? 0), wide },
    background: getComputedStyle(document.body).backgroundColor };
})()`);
const chooseWeixin = () => evaluate(`(() => { const select = ${FIELD};
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, 'weixin');
  select.dispatchEvent(new Event('change', { bubbles: true })); return select.value; })()`);
const shot = async name => {
  const reply = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(outDir, name + '.png'), Buffer.from(reply.result.data, 'base64'));
};
const note = '相隔一天以上没有来信时的主动发送，还没有在真实微信上验证过';
const report = [];
for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) for (const theme of ['light', 'dark']) {
  const tag = `${width}x${height}-${theme}`;
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
  await openPanel(); await openForm();
  const before = await read();
  const chosen = await chooseWeixin();
  await sleep(400);
  const after = await read();
  await shot(`form-${tag}`);
  report.push({ tag, before, chosen, after, listed: before?.options.includes('weixin') === true, disclosed: Boolean(after?.notes.some(text => text.includes(note))) });
}
// Keyboard only: Tab into the delivery field from the control before it, then pick WeChat by typing the first
// character of its label. macOS does not move a closed select with the arrow keys; typing chooses by label.
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
await openPanel(); await openForm();
const before = await evaluate(`(() => {
  const focusable = [...document.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')]
    .filter(node => node.offsetParent !== null);
  const index = focusable.indexOf(${FIELD}); if (index <= 0) return null;
  focusable[index - 1].focus(); return focusable[index - 1].tagName; })()`);
let presses = 0, reached = false;
while (presses < 3 && !reached) {
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  presses++;
  reached = await evaluate(`document.activeElement === ${FIELD}`);
}
const ring = await evaluate(`(() => { const style = getComputedStyle(document.activeElement); return style.outlineStyle + ' ' + style.outlineWidth; })()`);
for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: '微', unmodifiedText: '微', ...(type === 'keyDown' ? { text: '微' } : {}) });
await sleep(500);
let value = await evaluate(`${FIELD}.value`);
if (value !== 'weixin') {
  // The label's first character did not take: open the list with the keyboard and move to WeChat.
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, modifiers: 1 });
  await sleep(300);
  for (let step = 0; step < 4 && value !== 'weixin'; step++) {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
    await sleep(150); value = await evaluate(`${FIELD}.value`);
  }
}
await sleep(400);
const keyboardAfter = await read();
const keyboard = { from: before, presses, reached, ring, value, after: keyboardAfter, disclosed: Boolean(keyboardAfter?.notes.some(text => text.includes(note))) };
await shot('form-1440x900-light-keyboard');
const version = (await send('Browser.getVersion')).result?.product ?? 'unknown browser';
const output = { head: process.env.PA24_UI_HEAD ?? null, chrome: `${version} headless`, lang: 'zh-CN', report, keyboard, errors: [...new Set(errors)] };
await writeFile(join(outDir, 'report.json'), JSON.stringify(output, null, 2));
const over = view => view.overflow.page > 0 || view.overflow.content > 0;
const passed = output.errors.length === 0 && report.every(row => row.listed && row.disclosed && row.chosen === 'weixin' && !over(row.after))
  && keyboard.value === 'weixin' && Boolean(keyboardAfter?.notes.some(text => text.includes(note))) && !over(keyboardAfter);
console.log(JSON.stringify({ head: output.head, chrome: output.chrome, screens: report.map(row => `${row.tag}:${row.listed && row.disclosed ? 'ok' : 'MISSING'}`), errors: output.errors.length,
  keyboard: { presses, reached, ring, value, disclosed: keyboard.disclosed }, passed }));
chrome.kill('SIGKILL'); await rm(profile, { recursive: true, force: true }).catch(() => {}); process.exit(passed ? 0 : 1);

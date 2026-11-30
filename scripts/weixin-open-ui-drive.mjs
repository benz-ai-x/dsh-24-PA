// Computer-side review of WeChat as a plan's delivery target in the plan form (#281, spec 2.23). Walks the panel
// that `weixin-open-ui.mjs` serves, in headless Chrome, and records what it shows.
// usage: node scripts/weixin-open-ui-drive.mjs <host-output.json> <out-dir>
//   PA24_UI_HEAD   recorded in the report; name the commit under review
//   PA24_UI_CHROME path of Chrome (default: the macOS application)
// Writes report.json (the delivery options, the chosen value and the notes on every screen, the keyboard walk, page
// errors) and one screenshot per screen (form-<viewport>-<theme>.png, form-1440x900-light-keyboard.png). Exits
// with 1 when a screen shows a page error or horizontal overflow, when WeChat is not listed or its note not shown,
// or when the keyboard walk does not reach the field and pick WeChat. No real account is contacted.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WIDE_COUNT, drive, openPanelChrome, overflows } from './ui-chrome.mjs';

const ui = await openPanelChrome(process.argv.slice(2), 'weixin-open-ui-drive.mjs <host-output.json> <out-dir>');
const { outDir, send, evaluate, waitFor, sleep, shot, viewport, errors, openPanel, openWorkView, version } = ui;

// Judged by the whole clause: a note that only mentions the range ("…已验证" would too) does not count.
const NOTE = '相隔一天以上没有来信时的主动发送，还没有在真实微信上验证过';
// The delivery field of the plan form: the label whose own text is "结果投递", and the select inside it.
const DELIVERY_FIELD = `[...document.querySelectorAll('label')].find(node => [...node.childNodes].some(child => child.nodeType === 3 && child.textContent.trim() === '结果投递'))?.querySelector('select')`;
const openForm = async () => {
  await openWorkView('定时任务');
  await waitFor(`[...document.querySelectorAll('button')].some(node => node.textContent.trim() === '复盘预设')`, 'the evening preset');
  await sleep(500);
  await evaluate(`[...document.querySelectorAll('button')].find(node => node.textContent.trim() === '复盘预设').click()`);
  await waitFor(`!!${DELIVERY_FIELD}`, 'the delivery field of the plan form');
  await sleep(400);
};
const read = () => evaluate(`(() => {
  const select = ${DELIVERY_FIELD}; if (!select) return null;
  select.scrollIntoView({ block: 'center' });
  const section = select.closest('section');
  return { options: [...select.options].map(option => option.value), value: select.value,
    notes: [...(section?.querySelectorAll('p.pa24-note') ?? [])].map(node => node.textContent.trim()),
    overflow: { page: document.documentElement.scrollWidth - innerWidth, content: (section?.scrollWidth ?? 0) - (section?.clientWidth ?? 0), wide: ${WIDE_COUNT} },
    background: getComputedStyle(document.body).backgroundColor };
})()`);
const chooseWeixin = () => evaluate(`(() => { const select = ${DELIVERY_FIELD};
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, 'weixin');
  select.dispatchEvent(new Event('change', { bubbles: true })); return select.value; })()`);
// The walk runs inside drive(), so the browser is closed when any step throws.
await drive(ui, async () => {
const report = [];
for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) for (const theme of ['light', 'dark']) {
  const tag = `${width}x${height}-${theme}`;
  await viewport(width, height, theme);
  await openPanel(); await openForm();
  const before = await read();
  const chosen = await chooseWeixin();
  await sleep(400);
  const after = await read();
  await shot(`form-${tag}`);
  report.push({ tag, before, chosen, after, listed: before?.options.includes('weixin') === true, disclosed: Boolean(after?.notes.some(text => text.includes(NOTE))) });
}
// Keyboard only: Tab into the delivery field from the control before it, then pick WeChat by typing the first
// character of its label. macOS does not move a closed select with the arrow keys; typing chooses by label.
await viewport(1440, 900, 'light');
await openPanel(); await openForm();
const previous = await evaluate(`(() => {
  const focusable = [...document.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')]
    .filter(node => node.offsetParent !== null);
  const index = focusable.indexOf(${DELIVERY_FIELD}); if (index <= 0) return null;
  focusable[index - 1].focus(); return focusable[index - 1].tagName; })()`);
let presses = 0, reached = false;
while (presses < 3 && !reached) {
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  presses++;
  reached = await evaluate(`document.activeElement === ${DELIVERY_FIELD}`);
}
const ring = await evaluate(`(() => { const style = getComputedStyle(document.activeElement); return style.outlineStyle + ' ' + style.outlineWidth; })()`);
if (reached) for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: '微', unmodifiedText: '微', ...(type === 'keyDown' ? { text: '微' } : {}) });
await sleep(600);
const keyboardAfter = await read();
const keyboard = { from: previous, presses, reached, ring, typed: reached ? '微' : null, value: keyboardAfter?.value ?? null, after: keyboardAfter,
  disclosed: Boolean(keyboardAfter?.notes.some(text => text.includes(NOTE))) };
await shot('form-1440x900-light-keyboard');
  const output = { head: process.env.PA24_UI_HEAD ?? null, chrome: `${await version()} headless`, lang: 'zh-CN', report, keyboard, errors: [...new Set(errors)] };
  await writeFile(join(outDir, 'report.json'), JSON.stringify(output, null, 2));
  const focused = keyboard.reached && keyboard.ring !== 'none 0px';
  const passed = output.errors.length === 0 && report.every(row => row.listed && row.disclosed && row.chosen === 'weixin' && !overflows(row.before) && !overflows(row.after))
    // No reading from the keyboard screen counts as a failure, not as a pass.
    && focused && keyboard.value === 'weixin' && keyboard.disclosed && (keyboardAfter ? !overflows(keyboardAfter) : false);
  return { head: output.head, chrome: output.chrome, screens: report.map(row => `${row.tag}:${row.listed && row.disclosed ? 'ok' : 'MISSING'}`), errors: output.errors.length,
    keyboard: { presses, reached, ring, typed: keyboard.typed, value: keyboard.value, disclosed: keyboard.disclosed }, passed };
});

// Computer-side review of the WeChat card when the access session's file is missing (#314): the error and the way
// back it names, the rebuild preview, and the binding after a rebuild. Walks the panel that weixin-rebuild-ui.mjs
// serves, in headless Chrome, and records what it shows.
// usage: node scripts/weixin-rebuild-ui-drive.mjs <host-output.json> <out-dir>
//   PA24_UI_HEAD   recorded in the report; name the commit under review
//   PA24_UI_CHROME path of Chrome (default: the macOS application)
// Writes report.json and screenshots: missing-<viewport>-<theme>.png and preview-<viewport>-<theme>.png (the card
// before and after asking for the rebuild preview), rebuilt-<viewport>-<theme>.png (after the rebuild) and
// keyboard-1440x900-light-after.png. Exits with 1 when a screen shows a page error or horizontal overflow, when the
// missing-session note or the preview's sentence about the lost history is not shown, or when the keyboard walk does
// not reach the preview button and apply the rebuild. No real account is contacted.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WIDE_COUNT, drive, openPanelChrome, overflows } from './ui-chrome.mjs';

const ui = await openPanelChrome(process.argv.slice(2), 'weixin-rebuild-ui-drive.mjs <host-output.json> <out-dir>');
const { outDir, send, evaluate, waitFor, sleep, shot, viewport, errors, openPanel, version } = ui;

const CARD = `document.querySelector('[data-testid="weixin-detail"]')`;
const PREVIEW = `(${CARD}.querySelector('[aria-label="微信绑定变更预览"]'))`;
const MISSING = '的持久文件缺失，入口未启动';
const HISTORY = '原接入会话的历史已缺失，无法找回';
const RENEW = '同一身份续期会保留原会话';
const REBUILT = '重建；此前的会话历史缺失';
const BUTTON = `([...(${CARD}.querySelectorAll('button'))].find(node => node.textContent.trim() === '预览重建会话'))`;
const CHECK = `(${PREVIEW}.querySelector('input[type="checkbox"]'))`;
const APPLY = `([...(${CARD}.querySelectorAll('button'))].find(node => node.textContent.trim() === '确认应用'))`;
const FOCUSABLE = `[...document.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter(node => node.offsetParent !== null)`;
const BADGE = `[...(${CARD}.querySelectorAll('p[role="status"]'))].find(node => node.querySelector('svg'))`;
const note = text => `[...(${CARD}.querySelectorAll('p.pa24-note'))].some(node => node.textContent.includes(${JSON.stringify(text)}))`;
/** Opens the panel and the WeChat card, then waits for the note that names the state under review. */
const openCard = async expected => {
  await openPanel();
  await evaluate(`document.querySelector('#pa24-tab-setup').click()`); await sleep(600);
  await evaluate(`[...document.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') ?? '').endsWith('：微信 ClawBot')).click()`);
  await waitFor(`!!${CARD} && ${note(expected)}`, 'the note ' + expected);
  await sleep(400);
};
const read = () => evaluate(`(() => {
  const card = ${CARD}; if (!card) return null;
  card.scrollIntoView({ block: 'start' });
  const section = card.querySelector('section');
  // The phase badge is the status line that carries the icon; the notice after an action is a status line too.
  return { status: [...card.querySelectorAll('p[role="status"]')].find(node => node.querySelector('svg'))?.textContent.trim() ?? null,
    notice: [...card.querySelectorAll('p[role="status"]')].find(node => !node.querySelector('svg'))?.textContent.trim() ?? null,
    notes: [...card.querySelectorAll('p.pa24-note')].map(node => node.textContent.trim()),
    buttons: [...card.querySelectorAll('button')].map(node => ({ text: node.textContent.trim(), disabled: node.disabled })),
    preview: ${PREVIEW} ? [...${PREVIEW}.querySelectorAll('p')].map(node => node.textContent.trim()) : null,
    overflow: { page: document.documentElement.scrollWidth - innerWidth, content: (section?.scrollWidth ?? 0) - (section?.clientWidth ?? 0), wide: ${WIDE_COUNT} },
    background: getComputedStyle(document.body).backgroundColor };
})()`);
const ring = () => evaluate(`(() => { const style = getComputedStyle(document.activeElement); return style.outlineStyle + ' ' + style.outlineWidth; })()`);
const key = async (name, code, virtual, text) => {
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: name, code, windowsVirtualKeyCode: virtual, ...(text && type === 'keyDown' ? { text } : {}) });
};
/** Tabs from the control before `selector` until it has focus; at most four presses. */
const tabTo = async selector => {
  await evaluate(`(() => { const focusable = ${FOCUSABLE}; const index = focusable.indexOf(${selector}); if (index > 0) focusable[index - 1].focus(); })()`);
  let presses = 0, reached = false;
  while (presses < 4 && !reached) { await key('Tab', 'Tab', 9); presses++; reached = await evaluate(`document.activeElement === ${selector}`); }
  return { presses, reached, ring: await ring() };
};
const has = (row, text) => Boolean(row?.notes.some(note => note.includes(text)));
const button = (row, text) => row?.buttons.find(item => item.text === text);

// The walk runs inside drive(), so the browser is closed when any step throws.
await drive(ui, async () => {
const missing = [], previews = [];
for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) for (const theme of ['light', 'dark']) {
  const tag = `${width}x${height}-${theme}`;
  await viewport(width, height, theme);
  await openCard(MISSING);
  const before = await read();
  await shot(`missing-${tag}`);
  if (!await evaluate(`(() => { const target = ${BUTTON}; if (!target) return false; target.click(); return true; })()`)) throw new Error('no rebuild button on ' + tag);
  await waitFor(`${PREVIEW} && [...${PREVIEW}.querySelectorAll('p')].some(node => node.textContent.includes(${JSON.stringify(HISTORY)}))`, 'the rebuild preview');
  await sleep(300);
  const after = await read();
  await shot(`preview-${tag}`);
  missing.push({ tag, ...before }); previews.push({ tag, ...after });
}
// Keyboard only: Tab to the preview button and press Enter, Tab to the checkbox and press Space, Tab to the apply
// button and press Enter. What the card shows afterwards is read, not assumed.
await viewport(1440, 900, 'light');
await openCard(MISSING);
await evaluate(`${BUTTON}.scrollIntoView({ block: 'center' })`); await sleep(300);
const toButton = await tabTo(BUTTON);
if (toButton.reached) await key('Enter', 'Enter', 13, '\r');
await waitFor(`${PREVIEW} && [...${PREVIEW}.querySelectorAll('p')].some(node => node.textContent.includes(${JSON.stringify(HISTORY)}))`, 'the rebuild preview by keyboard');
const toCheckbox = await tabTo(CHECK);
if (toCheckbox.reached) await key(' ', 'Space', 32, ' ');
const checked = await evaluate(`${CHECK}?.checked ?? null`);
const toApply = await tabTo(APPLY);
if (toApply.reached) await key('Enter', 'Enter', 13, '\r');
await waitFor(`${note(REBUILT)}`, 'the rebuilt note');
// The entry comes back through "connecting"; read it once it receives again.
await waitFor(`${BADGE}?.textContent.trim() === '正在收信'`, 'the entry receiving again');
await sleep(600);
const keyboardAfter = await read();
await shot('keyboard-1440x900-light-after');
const rebuilt = [];
for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) for (const theme of ['light', 'dark']) {
  const tag = `${width}x${height}-${theme}`;
  await viewport(width, height, theme);
  await openCard(REBUILT);
  rebuilt.push({ tag, ...await read() });
  await shot(`rebuilt-${tag}`);
}
const output = { head: process.env.PA24_UI_HEAD ?? null, chrome: `${await version()} headless`, lang: 'zh-CN', missing, previews, keyboard: { toButton, toCheckbox, checked, toApply, after: keyboardAfter, notice: keyboardAfter.notice }, rebuilt, errors: [...new Set(errors)] };
await writeFile(join(outDir, 'report.json'), JSON.stringify(output, null, 2));
const passed = output.errors.length === 0
  && missing.every(row => has(row, MISSING) && button(row, '预览重建会话') && !has(row, REBUILT) && !overflows(row))
  && previews.every(row => row.preview?.some(text => text.includes(HISTORY)) && !row.preview.some(text => text.includes(RENEW)) && button(row, '确认应用')?.disabled === true && !overflows(row))
  && toButton.reached && toButton.ring !== 'none 0px' && toCheckbox.reached && toCheckbox.ring !== 'none 0px' && checked === true && toApply.reached && toApply.ring !== 'none 0px'
  && has(keyboardAfter, REBUILT) && keyboardAfter.status === '正在收信' && !overflows(keyboardAfter)
  && rebuilt.every(row => has(row, REBUILT) && !button(row, '预览重建会话') && row.status === '正在收信' && !overflows(row));
return { head: output.head, chrome: output.chrome,
  missing: missing.map(row => `${row.tag}:${has(row, MISSING) && button(row, '预览重建会话') ? 'ok' : 'MISSING'}`),
  previews: previews.map(row => `${row.tag}:${row.preview?.some(text => text.includes(HISTORY)) ? 'ok' : 'MISSING'}`),
  keyboard: { toButton, toCheckbox, checked, toApply, status: keyboardAfter.status }, rebuilt: rebuilt.map(row => `${row.tag}:${has(row, REBUILT) ? 'ok' : 'MISSING'}`),
  errors: output.errors.length, passed };
});

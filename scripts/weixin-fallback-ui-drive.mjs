// Computer-side review of three things on the panel that `weixin-fallback-ui.mjs` serves, in headless Chrome:
// a Feishu row standing in for a WeChat plan result (#315), the owner's choice between retrying over WeChat and
// sending via Feishu (#315), and the enable preview of a plan with a WeChat target (#281).
// usage: node scripts/weixin-fallback-ui-drive.mjs <host-output.json> <out-dir> [stoodIn,ownerVerified,enablePreview]
//   PA24_UI_HEAD   recorded in the report; name the commit under review
//   PA24_UI_CHROME path of Chrome (default: the macOS application)
// Writes report.json (what every screen showed, the keyboard walk, page errors) and one screenshot per screen:
// <viewport>-<theme>-<view>.png and keyboard-1440x900-light-before/after.png. Exits with 1 when a screen shows a
// page error or horizontal overflow, when the keyboard walk does not reach the owner's choice and produce the
// stand-in, or when the enable preview does not state the unverified range. No real account is contacted.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DELIVERY_FIELD, WIDE_COUNT, drive, openPanelChrome, overflows } from './ui-chrome.mjs';

const only = process.argv[4] ? process.argv[4].split(',') : null;
const ui = await openPanelChrome(process.argv.slice(2), 'weixin-fallback-ui-drive.mjs <host-output.json> <out-dir> [stoodIn,ownerVerified,enablePreview]');
const { info, outDir, send, evaluate, waitFor, sleep, shot, viewport, errors, openPanel, openWorkView, version } = ui;

const SECTION = `[...document.querySelectorAll('section')].find(node => node.querySelector('h4')?.textContent.trim() === '结果投递与补投')`;
// The enable preview's own block, told apart from the form's note by a sentence only the preview has.
const PREVIEW_NOTE = '相隔一天以上没有来信时的主动发送';
const PREVIEW_BLOCK = `[...document.querySelectorAll('div.pa24-note')].find(node => node.textContent.includes('发送前仍须核验账号可用性与平台条件'))`;
const openHistory = async () => {
  await openWorkView('运行记录');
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
const readDelivery = () => evaluate(`(() => {
  const section = ${SECTION}; if (!section) return null;
  section.scrollIntoView({ block: 'start' });
  const article = section.querySelector('article');
  return { noticeLabel: article?.querySelector('p')?.textContent.trim() ?? null,
    status: section.querySelector('[role="status"]')?.textContent.trim() ?? null,
    rows: [...(article?.querySelectorAll('div.pa24-note') ?? [])].map(node => node.textContent.replace(/\\s+/g, ' ').trim()),
    buttons: [...section.querySelectorAll('button')].map(node => node.textContent.trim()),
    overflow: { page: document.documentElement.scrollWidth - innerWidth, content: section.scrollWidth - section.clientWidth, wide: ${WIDE_COUNT} },
    background: getComputedStyle(document.body).backgroundColor };
})()`);
// The enable preview: the plan's row in the scheduled tasks, its form, then "校验并预览时间".
const openEnablePreview = async title => {
  await closeDrawer(); await openWorkView('定时任务');
  const ROW = `[...document.querySelectorAll('.pa24-plan-main button')].find(node => node.textContent.includes('${title}'))`;
  await waitFor(`!!${ROW}`, 'the plan row', 20000);
  await evaluate(`${ROW}.click()`);
  await waitFor(`[...document.querySelectorAll('button')].some(node => node.textContent.trim() === '编辑配置' && !node.disabled)`, 'the edit button');
  await evaluate(`[...document.querySelectorAll('button')].find(node => node.textContent.trim() === '编辑配置').click()`);
  await waitFor(`!!${DELIVERY_FIELD}`, 'the delivery field of the plan form');
  const clicked = await evaluate(`(() => { const button = [...document.querySelectorAll('button')].find(node => node.textContent.trim() === '校验并预览时间');
    if (!button || button.disabled) return false; button.click(); return true; })()`);
  if (!clicked) throw new Error('no enabled preview button');
  await waitFor(`(${PREVIEW_BLOCK})?.textContent.includes('${PREVIEW_NOTE}')`, 'the enable preview', 20000);
  await sleep(500);
};
const readPreview = () => evaluate(`(() => {
  const block = ${PREVIEW_BLOCK}; if (!block) return null;
  block.scrollIntoView({ block: 'center' });
  return { text: block.textContent.replace(/\\s+/g, ' ').trim(), stated: block.textContent.includes('${PREVIEW_NOTE}'),
    delivery: ${DELIVERY_FIELD}?.value ?? null,
    overflow: { page: document.documentElement.scrollWidth - innerWidth, content: block.scrollWidth - block.clientWidth, wide: ${WIDE_COUNT} },
    background: getComputedStyle(document.body).backgroundColor };
})()`);
const report = [];
const views = { stoodIn: info.runs.stoodIn.id, ownerVerified: info.runs.ownerVerified.id, enablePreview: info.plans.stoodIn.title };
for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) for (const theme of ['light', 'dark']) {
  const tag = `${width}x${height}-${theme}`;
  await viewport(width, height, theme);
  await openPanel(); await openHistory();
  const entry = { tag, views: {} };
  for (const [name, key] of Object.entries(views)) {
    if (only && !only.includes(name)) continue;
    if (name === 'enablePreview') { await openEnablePreview(key); entry.views[name] = await readPreview(); }
    else { await openDelivery(key); entry.views[name] = await readDelivery(); }
    await sleep(300);
    await shot(`${tag}-${name}`);
  }
  report.push(entry);
}
// Keyboard: reach the owner's choice with Tab only, and press Enter on it.
await viewport(1440, 900, 'light');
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
  afterEnter = await readDelivery();
  await shot('keyboard-1440x900-light-after');
}
const keyboard = { presses, found: Boolean(choice), focus: choice, appeared, afterEnter: afterEnter && { noticeLabel: afterEnter.noticeLabel, status: afterEnter.status, buttons: afterEnter.buttons, rows: afterEnter.rows, overflow: afterEnter.overflow } };
await drive(ui, async () => {
  const output = { head: process.env.PA24_UI_HEAD ?? null, chrome: `${await version()} headless`, lang: 'zh-CN', report, keyboard, errors: [...new Set(errors)] };
  await writeFile(join(outDir, 'report.json'), JSON.stringify(output, null, 2));
  const overflow = report.some(row => Object.values(row.views).some(overflows)) || Boolean(afterEnter && overflows(afterEnter));
  const previews = report.flatMap(row => Object.values(row.views).filter(view => 'text' in view));
  const previewStated = previews.length > 0 && previews.every(view => view.stated === true && view.text.includes(PREVIEW_NOTE) && !overflows(view));
  const passed = output.errors.length === 0 && !overflow && keyboard.found && keyboard.appeared && previewStated;
  return { head: output.head, chrome: output.chrome, screens: report.flatMap(row => Object.keys(row.views).map(name => `${row.tag}-${name}`)), errors: output.errors.length, overflow, previewStated,
    keyboard: { presses, found: keyboard.found, appeared, after: afterEnter?.noticeLabel ?? null }, passed };
});

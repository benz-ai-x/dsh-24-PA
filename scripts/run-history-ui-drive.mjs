// Computer-side review of what the run history's event list shows of a start given up (#346) beside a start the
// host refused, on the panel that `run-history-ui.mjs` serves, in headless Chrome: the status filter offers
// 「已放弃」, the given-up start's row says so and the refused start's says 「已拒绝」, the summary's caption names
// the abandoned, and the filter, reached and chosen by keyboard alone, leaves the given-up start alone on the list.
// In the light and the dark, at the three computer viewports. No real account is contacted.
// usage: node scripts/run-history-ui-drive.mjs <host-output.json> <out-dir>
//   PA24_UI_HEAD   recorded in the report; name the commit under review
//   PA24_UI_CHROME path of Chrome (default: the macOS application)
// Writes report.json (what each screen showed, the keyboard walk, the empty state, page errors) and one screenshot
// per screen: <viewport>-<theme>-events.png, keyboard-1440x900-light-before/after.png and empty-1440x900-light.png.
// Exits with 1 when a screen shows a page error or horizontal overflow, when the list does not tell the two starts
// apart, when the keyboard does not reach and choose 「已放弃」, or where nothing matches and the list does not say so.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WIDE_COUNT, drive, openPanelChrome, overflows } from './ui-chrome.mjs';

const ui = await openPanelChrome(process.argv.slice(2), 'run-history-ui-drive.mjs <host-output.json> <out-dir>');
const { info, outDir, send, evaluate, waitFor, sleep, shot, viewport, errors, openPanel, openWorkView, version } = ui;

// The status filter of the run history's toolbar, told from the date range's by its label.
const STATUS = `[...document.querySelectorAll('.pa24-run-history .pa24-history-toolbar label')].find(node => /^(当前状态|Current status)/.test(node.textContent.trim()))?.querySelector('select')`;
const ROWS = `[...document.querySelectorAll('.pa24-run-history article.pa24-history-event-row')]`;
const read = () => evaluate(`(() => {
  const section = document.querySelector('.pa24-run-history'); if (!section) return null;
  const status = ${STATUS};
  return {
    eventsSelected: section.querySelector('#pa24-history-tab-events')?.getAttribute('aria-selected'),
    options: status ? [...status.options].map(option => [option.value, option.textContent.trim()]) : null,
    chosen: status?.value ?? null,
    rows: ${ROWS}.map(row => ({ title: row.querySelector('h3, button[aria-label]')?.textContent.trim() ?? null,
      reason: row.querySelectorAll('.pa24-history-cell')[1]?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
      status: row.querySelector('.pa24-badge')?.textContent.trim() ?? null, tone: row.querySelector('.pa24-badge')?.className ?? null })),
    captions: [...section.querySelectorAll('.pa24-history-metric small')].map(node => node.textContent.trim()),
    footer: section.querySelector('.pa24-history-footer .pa24-meta')?.textContent.trim() ?? null,
    // What the list says where it holds no row.
    notice: section.querySelector('.pa24-history-list')?.textContent.replace(/\\s+/g, ' ').trim() || null,
    overflow: { page: document.documentElement.scrollWidth - innerWidth, content: section.scrollWidth - section.clientWidth, wide: ${WIDE_COUNT} },
    background: getComputedStyle(document.body).backgroundColor,
  };
})()`);
const tab = async () => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
};
/** Waits for the list to say what it matches after a change, which is the footer's to say. */
const settled = async (previous) => { await sleep(700); for (let i = 0; i < 40; i++) { const now = await read(); if (now?.footer !== previous) return now; await sleep(250); } return read(); };

await drive(ui, async () => {
  const screens = {}; let passed = true;
  const check = (name, condition, detail) => { if (!condition) { passed = false; console.error(`not as it should be — ${name}: ${JSON.stringify(detail)}`); } };
  await viewport(1440, 900, 'light');
  await openPanel();
  await openWorkView('运行记录');
  await waitFor(`!!document.querySelector('#pa24-history-tab-events')`, 'the run history');
  await evaluate(`document.querySelector('#pa24-history-tab-events').click()`);
  await waitFor(`${ROWS}.length === 2`, 'the two events');
  let view = await read();
  check('the events view is the one selected', view.eventsSelected === 'true', view.eventsSelected);
  check('the status filter offers 已放弃 and 已拒绝', view.options?.some(([value, label]) => value === 'abandoned' && label === '已放弃') && view.options?.some(([value, label]) => value === 'rejected' && label === '已拒绝'), view.options);
  const givenUp = view.rows.find(row => row.title === '整理晨会纪要'), refused = view.rows.find(row => row.title === '汇总本周待办');
  check('the given-up start is 已放弃, saying why', givenUp?.status === '已放弃' && givenUp.reason.includes('这次启动已放弃，未执行任何动作；已另行启动'), { givenUp, refused });
  check('the refused start is 已拒绝', refused?.status === '已拒绝', { givenUp, refused });
  check('the caption names the abandoned among what is not counted', view.captions.includes('跳过、过期、拒绝和放弃不计执行'), view.captions);
  check('two records match', view.footer?.startsWith('匹配记录 2'), view.footer);

  for (const [width, height, theme] of [[1440, 900, 'light'], [1440, 900, 'dark'], [1280, 800, 'light'], [1280, 800, 'dark'], [1920, 1080, 'dark'], [1920, 1080, 'light']]) {
    await viewport(width, height, theme); await sleep(500);
    view = await read();
    screens[`${width}x${height}-${theme}`] = view;
    check(`no horizontal overflow at ${width}x${height} ${theme}`, !overflows(view), view.overflow);
    check(`the two starts are told apart at ${width}x${height} ${theme}`, view.rows.length === 2 && view.rows.some(row => row.status === '已放弃') && view.rows.some(row => row.status === '已拒绝'), view.rows);
    await evaluate(`${ROWS}.at(-1).scrollIntoView({block:'nearest'})`);
    await shot(`${width}x${height}-${theme}-events`);
  }

  // The filter by keyboard alone: two strokes of Tab from the search field reach the status filter. The arrow key
  // and the space would open the menu the browser draws for a select, which a headless page on macOS has none of,
  // so the choice is typed: every option past the first opens with 已, and each stroke takes the next of them.
  await viewport(1440, 900, 'light'); await sleep(400);
  await evaluate(`document.querySelector('.pa24-run-history .pa24-history-toolbar input[type="search"]').focus()`);
  const keyboard = { steps: [] };
  await shot('keyboard-1440x900-light-before');
  await tab(); await tab();
  keyboard.focused = await evaluate(`document.activeElement === ${STATUS}`);
  check('two strokes of Tab reach the status filter', keyboard.focused, keyboard.focused);
  for (let stroke = 0; stroke < 8 && keyboard.chosen !== 'abandoned'; stroke++) {
    const previous = (await read()).footer;
    await send('Input.dispatchKeyEvent', { type: 'char', text: '已', unmodifiedText: '已', key: '已' });
    const after = await settled(previous);
    keyboard.steps.push(after.chosen); keyboard.chosen = after.chosen;
  }
  await waitFor(`${ROWS}.length === 1`, 'the given-up start alone');
  await sleep(400);
  keyboard.after = await read();
  keyboard.stillFocused = await evaluate(`document.activeElement === ${STATUS}`);
  await shot('keyboard-1440x900-light-after');
  check('typing 已 reaches 已放弃', keyboard.chosen === 'abandoned' && keyboard.focused && keyboard.stillFocused, { steps: keyboard.steps, focused: keyboard.focused, stillFocused: keyboard.stillFocused });
  check('chosen, the filter leaves the given-up start alone', keyboard.after.rows.length === 1 && keyboard.after.rows[0].status === '已放弃' && keyboard.after.footer?.startsWith('匹配记录 1'), keyboard.after);

  // The state the list comes to where nothing matches — 已跳过, of which the ledger holds none.
  const before = (await read()).footer;
  await send('Input.dispatchKeyEvent', { type: 'char', text: '已', unmodifiedText: '已', key: '已' });
  keyboard.empty = await settled(before);
  await sleep(400);
  screens['1440x900-light-empty'] = await read();
  await shot('empty-1440x900-light');
  check('where nothing matches, the list says so and offers to clear the filters', keyboard.empty.chosen === 'skipped' && keyboard.empty.rows.length === 0
    && keyboard.empty.notice?.includes('当前筛选没有记录') && await evaluate(`[...document.querySelectorAll('.pa24-run-history button')].some(node => node.textContent.trim() === '清除筛选')`), keyboard.empty);

  // Fail only the list read in the isolated client, leaving the real ledger and other endpoints alone.
  const states = {};
  await evaluate(`(() => {
    const read = window.fetch;
    window.fetch = async (url, init) => {
      if (url === './api/24pa' && JSON.parse(init.body).endpoint === 'runs') {
        if (window.historyFault === 'offline') throw new TypeError('Failed to fetch');
        if (window.historyFault === 'error') return new Response('', {status: 503});
        if (window.historyFault === 'loading') await new Promise(resolve => init.signal.addEventListener('abort', resolve, {once:true}));
      }
      return read(url, init);
    };
    window.restoreHistory = () => { window.fetch = read; };
  })()`);
  for (const [mode, expected] of [['loading', '正在读取档案'], ['error', 'HTTP 503'], ['offline', 'Failed to fetch']]) {
    await evaluate(`window.historyFault = '${mode}'; [...document.querySelectorAll('.pa24-run-history button')].find(b => b.textContent.trim() === '刷新').click()`);
    const status = `[...document.querySelectorAll('#pa24-history-primary [role=status],#pa24-history-primary [role=alert]')].map(el => el.innerText).join(' ')`;
    await waitFor(`${status}.includes('${expected}')`, mode, 5000);
    states[mode] = await evaluate(status);
  }
  await evaluate('window.restoreHistory()');
  await send('Emulation.setUserAgentOverride', { userAgent: await evaluate('navigator.userAgent'), acceptLanguage: 'en-US,en;q=0.9' });
  await openPanel();
  await openWorkView('Run history');
  await waitFor(`!!document.querySelector('#pa24-history-tab-events')`, 'history');
  await evaluate(`document.querySelector('#pa24-history-tab-events').click()`);
  await waitFor(`${ROWS}.length === 2`, 'English events');
  const english = await read();
  check('English status and filter', english.options?.some(([key, label]) => key === 'abandoned' && label === 'Abandoned')
    && english.rows.some(row => row.status === 'Abandoned') && english.rows.some(row => row.status === 'Rejected')
    && english.captions.includes('Skipped, expired, rejected and abandoned'), english);
  await shot('english-events');

  const report = { states, english, head: process.env.PA24_UI_HEAD ?? null, browser: await version(), events: info.events, screens, keyboard, pageErrors: errors, passed: passed && errors.length === 0 };
  await writeFile(join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  return { passed: report.passed, screens: Object.keys(screens).length, keyboard: keyboard.steps, pageErrors: errors.length };
});

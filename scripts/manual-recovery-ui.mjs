// Run after building packages/24pa. The shared #352 fixture uses a real Loader and SQLite, a scripted
// model and a stub Feishu account. Only the Skill delivery receipt is staged. No real account is used.
// Usage: PA24_UI_HEAD=<commit> node scripts/manual-recovery-ui.mjs <output-directory>
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { manualRecovery } from '../packages/24pa/tests/helpers/manual-recovery.mjs';
import { openPanelChrome } from './ui-chrome.mjs';

if (!process.argv[2]) throw new Error('Missing output directory');
const output = resolve(process.argv[2]);
process.chdir(fileURLToPath(new URL('../packages/24pa/', import.meta.url)));
process.env.PA24_E2E_STORAGE = 'sqlite';
const cleanup = [];
let ui, passed = false;
try {
  const fixture = await manualRecovery(cleanup);
  // Keep the launch token inside the fixture's private temporary directory.
  const input = join(dirname(fixture.scriptPath), 'launch.json');
  await writeFile(input, JSON.stringify({ url: fixture.host.url }), { mode: 0o600 });
  ui = await openPanelChrome([input, output], 'manual-recovery-ui.mjs <output-directory>');
  const { waitFor, evaluate, send, viewport, shot, sleep, openPanel, openWorkView } = ui;
  const dialog = "document.querySelector('.pa24-drawer')";
  const button = label => `[...document.querySelectorAll('.pa24-drawer button')].find(b => b.textContent.trim() === '${label}')`;
  const report = { head: process.env.PA24_UI_HEAD ?? null, browser: await ui.version(), screens: {}, states: {}, pageErrors: ui.errors };
  const press = async (key, windowsVirtualKeyCode) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode, ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) });
  };
  const close = async () => { await press('Escape', 27); await waitFor(`!${dialog}`, 'drawer closed'); };
  const focus = async label => {
    await waitFor(`!!${button(label)}`, label);
    for (let i = 0; i < 20; i++) {
      if (await evaluate(`document.activeElement === ${button(label)}`)) return;
      await press('Tab', 9);
    }
    throw new Error('Tab did not reach ' + label);
  };
  const details = async kind => {
    const work = kind === 'work', title = work ? '建复盘会' : '到期待办';
    const row = `[...document.querySelectorAll('article.pa24-history-${work ? 'work' : 'run'}-row button')].find(b => b.textContent.trim() === '${title}')`;
    await waitFor(`!!document.querySelector('#pa24-history-tab-${kind}')`, 'history');
    await evaluate(`document.querySelector('#pa24-history-tab-${kind}').click()`);
    await waitFor(`!!${row}`, title);
    await evaluate(`${row}.click()`);
    if (!work) {
      await waitFor("!!document.querySelector('#pa24-history-drawer-tab-delivery')", 'delivery tab');
      await evaluate("document.querySelector('#pa24-history-drawer-tab-delivery').click()");
    }
  };
  const screen = async (name, label) => {
    await evaluate(`${button(label)}.scrollIntoView({block:'center'})`);
    await sleep(250);
    const view = await evaluate(`(() => {
      const body = document.querySelector('.pa24-drawer-body'), button = ${button(label)}, bounds = button.getBoundingClientRect();
      return { text: body.innerText, background: getComputedStyle(document.body).backgroundColor, focused: button === document.activeElement,
        visible: bounds.top >= 0 && bounds.bottom <= innerHeight, overflow: Math.max(body.scrollWidth - body.clientWidth, document.documentElement.scrollWidth - innerWidth),
        badges: [...body.querySelectorAll('.pa24-badge')].map(b => ({ label: b.innerText, svg: !!b.querySelector('svg') })) };
    })()`);
    assert.ok(view.visible && view.focused && view.overflow <= 0, JSON.stringify(view));
    report.screens[name] = view;
    await shot(name);
  };
  const matrix = async (kind, label) => {
    await details(kind); await focus(label);
    for (const [w, h] of [[1280, 800], [1440, 900], [1920, 1080]]) {
      for (const theme of ['light', 'dark']) {
        await viewport(w, h, theme);
        const name = kind + '-' + w + 'x' + h + '-' + theme;
        await screen(name, label);
        const view = report.screens[name];
        if (kind === 'work') {
          assert.ok(view.text.includes(fixture.operation().id) && view.text.includes('团队日历'));
          assert.ok(view.badges.some(b => b.label === '结果未知' && b.svg));
        } else {
          assert.ok(view.text.includes('ou_test_owner') && view.text.includes('业务不会重跑'));
          assert.ok(view.badges.some(b => b.label === '投递失败' && b.svg));
        }
      }
    }
    await close();
  };
  await viewport(1440, 900, 'light'); await openPanel(); await openWorkView('运行记录');
  await matrix('work', '现在核对');
  await matrix('runs', '明确补投此结果');

  // English on the same profile, preserving the original language of the owner's data.
  await send('Emulation.setUserAgentOverride', { userAgent: await evaluate('navigator.userAgent'), acceptLanguage: 'en-US,en;q=0.9' });
  await viewport(1440, 900, 'light'); await openPanel(); await openWorkView('Run history');
  for (const [kind, label] of [['work', 'Check now'], ['runs', 'Retry this delivery']]) {
    await details(kind); await focus(label); await screen(kind + '-english', label); await close();
  }
  const reads = async () => (await fixture.larkCalls()).filter(c => c.args[2] === 'instance_view').length;
  assert.equal(await reads(), 0);
  await fixture.larkNext({ calendarFailures: ['cal_team'] });
  await details('work'); await focus('Check now'); await press('Enter', 13);
  for (const name of ['unresolved', 'unresolvedAfterRefresh']) {
    await waitFor(`${dialog}?.innerText.includes('Last checked') && ${dialog}?.innerText.includes('Original diagnostic')`, name);
    const text = report.states[name] = await evaluate(`${dialog}.innerText`);
    assert.match(text, /Calendar data is incomplete|Verification failed/);
    assert.doesNotMatch(text, /平台上的日程没有读全|原操作核对未完成|原运行含未核对动作/);
    assert.equal(fixture.operation().status, 'unknown');
    await shot(name); await close();
    if (name === 'unresolved') await details('work');
  }
  const afterFailure = await reads();
  assert.ok(afterFailure > 0);
  await fixture.larkNext({});
  await send('Emulation.setUserAgentOverride', { userAgent: await evaluate('navigator.userAgent'), acceptLanguage: 'zh-CN,zh;q=0.9' });
  await openPanel(); await openWorkView('运行记录');
  // Model only an interrupted read of this work detail, never an action or a platform response.
  await evaluate(`(() => {
    const read = window.fetch;
    window.fetch = async (url, init) => {
      if (url === './api/24pa' && JSON.parse(init.body).endpoint === 'work.inspect') {
        if (window.fault === 'offline') throw new TypeError('Failed to fetch');
        if (window.fault === 'error') return new Response('', {status: 503});
        if (window.fault === 'loading') await new Promise(resolve => init.signal.addEventListener('abort', resolve, {once: true}));
      }
      return read(url, init);
    };
    window.restoreRead = () => { window.fetch = read; };
  })()`);
  for (const [mode, text] of [['loading', '正在读取交办'], ['error', 'HTTP 503'], ['offline', 'Failed to fetch']]) {
    await evaluate(`window.fault = '${mode}'`); await details('work');
    await waitFor(`${dialog}?.innerText.includes('${text}')`, mode);
    report.states[mode] = await evaluate(`${dialog}.innerText`);
    assert.equal(await evaluate(`!!${button('现在核对')}`), false);
    await close();
  }
  await evaluate('window.restoreRead()');
  assert.equal(await reads(), afterFailure);
  assert.equal(fixture.result().status, 'failed');
  // Execute from the keyboard and independently verify the original records.
  await details('work'); await focus('现在核对'); await press('Enter', 13);
  await waitFor(`${dialog}?.innerText.includes('已补记 1 项') && !${button('现在核对')}`, 'repaired and no unresolved operations');
  report.states.repaired = await evaluate(`${dialog}.innerText`); await shot('repaired'); await close();
  assert.equal(fixture.operation().status, 'succeeded');
  assert.equal(fixture.result().status, 'failed');
  // The same delivery may be unknown or already carry evidence. Neither condition allows a retry.
  for (const [mode, state, label] of [
    ['unknown', ['unknown'], '核对原平台是否收到'],
    ['messageId', ['failed', 'om_seen'], 'om_seen'],
    ['acceptance', ['limited', null, { basis: 'owner_visible' }], '本人确认收到'],
  ]) {
    fixture.setDelivery(...state);
    await details('runs');
    await waitFor(`${dialog}?.innerText.includes('${label}')`, mode);
    assert.equal(await evaluate(`!!${button('明确补投此结果')}`), false);
    report.states[mode] = await evaluate(`${dialog}.innerText`);
    await close();
  }
  fixture.setDelivery('failed');
  const original = fixture.result();
  await details('runs'); await focus('明确补投此结果'); await press('Enter', 13);
  await waitFor(`${dialog}?.innerText.includes('平台已接收') && !${button('明确补投此结果')}`, 'original delivery sent');
  report.states.sent = await evaluate(`${dialog}.innerText`); await shot('sent');
  const sent = fixture.result();
  assert.equal(sent.status, 'sent'); assert.equal(sent.id, original.id); assert.equal(sent.attempts, 1);
  assert.equal(sent.dedup_key, original.dedup_key); assert.equal(sent.target, original.target);
  report.ledger = { work: fixture.workId, operation: fixture.operation().id, outbox: sent.id, key: sent.dedup_key, target: sent.target,
    reads: await reads(), creates: (await fixture.larkCalls()).filter(c => c.args[2] === 'create').length,
    skillRuns: fixture.count('skill_run'), workerRuns: fixture.count('worker_run') };
  assert.equal(report.ledger.creates, 1); assert.equal(report.ledger.skillRuns, 1); assert.equal(report.ledger.workerRuns, 1);
  report.passed = !ui.errors.length;
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ screens: Object.keys(report.screens).length, states: Object.keys(report.states), errors: ui.errors, ...report.ledger }));
  passed = report.passed;
} catch (error) {
  if (ui) await ui.shot('failure');
  console.error(error);
} finally {
  for (const close of cleanup.reverse()) await close();
  if (ui) await ui.finish(passed);
  else process.exitCode = 1;
}

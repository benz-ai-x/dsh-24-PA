// Real Chrome + DSH local session + SQLite. Model, transport and calendar use isolated fixtures.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { redactString } from '../packages/24pa/scripts/secrets/redact.mjs';
import { openPanelChrome } from './ui-chrome.mjs';
import { localDay } from '../packages/24pa/lib/calendar-time.js';
import { withDiscussion } from '../packages/24pa/tests/helpers/project-discussion.mjs';

if (!process.argv[2]) throw new Error('Missing output directory');
const output = resolve(process.argv[2]);
process.chdir(fileURLToPath(new URL('../packages/24pa/', import.meta.url)));
process.env.PA24_E2E_STORAGE = 'sqlite';
let ui, passed = false;
function observe() {
  const read = window.fetch;
  const probe = window.meetingProbe = { actions: [], fault: '' };
  window.fetch = async (url, init) => {
    if (url === './api/24pa') {
      const { endpoint, payload } = JSON.parse(init.body);
      if (endpoint === 'action') probe.actions.push(payload.type);
      if (endpoint === 'snapshot' && probe.fault === 'offline') throw new TypeError('Failed to fetch');
      if (endpoint === 'project.meetings') {
        if (probe.fault === 'error') return new Response('', { status: 503 });
        if (probe.fault === 'loading') await new Promise(resolve => init.signal.addEventListener('abort', resolve, { once: true }));
      }
    }
    return read(url, init);
  };
}
try {
  await withDiscussion(async f => {
    await f.associate();
    const input = join(f.root, 'browser.json');
    await writeFile(input, JSON.stringify({ url: f.host.url }), { mode: 0o600 });
    ui = await openPanelChrome([input, output], 'project-meeting-ui.mjs <output-directory>');
    const { evaluate, send, viewport, waitFor, openPanel, shot, sleep } = ui;
    const report = { head: process.env.PA24_UI_HEAD, browser: await ui.version(), screens: [], actions: [], errors: ui.errors };
    // Keep the test tab active while other headless windows open. Actual
    // control focus must still move via Enter and Escape in the product.
    const focus = await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    assert(!focus.error, focus.error?.message);
    const section = "document.querySelector('[data-testid=project-meetings]')";
    const element = key => "document.querySelector('[data-testid=meeting-" + key + "]')";
    const state = value => waitFor(section + "?.dataset.state === '" + value + "'", value);
    const press = async (key, windowsVirtualKeyCode) => {
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode, ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) });
    };
    const activate = async key => {
      await waitFor('!!' + element(key) + ' && !' + element(key) + '.disabled', key);
      await evaluate(element(key) + '.focus()');
      await waitFor(element(key) + ' === document.activeElement', 'focused ' + key);
      await press('Enter', 13);
    };
    const screen = async (name, required = []) => {
      await evaluate(section + ".scrollIntoView({block:'center'})");
      await sleep(120);
      const data = await evaluate(`(() => { const el = ${section}, root = document.documentElement;
        return { content: el.innerText, svg: !!el.querySelector('svg'), overflow: Math.max(root.scrollWidth - root.clientWidth, el.scrollWidth - el.clientWidth) };
      })()`);
      assert(data.svg && data.overflow <= 0 && required.every(text => data.content.includes(text)), JSON.stringify(data));
      await shot(name);
      report.screens.push(name);
    };
    const language = async lang => {
      const acceptLanguage = lang === 'zh' ? 'zh-CN,zh;q=0.9' : 'en-US,en;q=0.9';
      await send('Emulation.setUserAgentOverride', { userAgent: await evaluate('navigator.userAgent'), acceptLanguage });
      await viewport(1440, 900, 'light');
      await openPanel();
      await evaluate("document.querySelector('#pa24-tab-home').click()");
      await waitFor('!!' + section, 'home');
    };
    const matrix = async (lang, stage, checks) => {
      for (const [w, h] of [[1280, 800], [1440, 900], [1920, 1080]]) for (const theme of ['light', 'dark']) {
        await viewport(w, h, theme);
        await screen([lang, stage, w, h, theme].join('-'), checks);
      }
    };
    const draft = async (kind, reference) => {
      await activate(kind);
      await waitFor(element('draft') + ' === document.activeElement', 'focused draft', 5000);
      const text = await evaluate(element('draft') + '.value');
      if (reference) assert(text.includes(reference));
      await press('Escape', 27);
      await waitFor(element(kind) + ' === document.activeElement', 'focus restored');
      return text;
    };
    const changeAccess = async calendarRole => {
      await writeFile(f.state, JSON.stringify({ ...JSON.parse(await readFile(f.state, 'utf8')), calendarRole }));
      await f.rpc('source.check', { sourceId: 'legacy-calendar-feishu' });
      await activate('refresh');
    };
    await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + observe.toString() + ')()' });
    await language('zh');
    await state('empty');
    await screen('zh-empty');
    const question = await draft('start');

    const prepare = { action: 'meeting_prepare', projectId: 'p-one' };
    assert.match(await f.ask(question, prepare), /交样稿/);
    const date = localDay(new Date(), 'Asia/Shanghai', 1).date;
    const slot = hour => ({ start: date + 'T' + hour + ':00:00+08:00', end: date + 'T' + (hour + 1) + ':00:00+08:00' });
    await f.ask('展陈项目讨论，下午三点到四点', { ...prepare, ...slot(15) });
    await activate('refresh');
    await state('pending');
    const [first] = await f.list();
    const change = await draft('change', first.meetingId);
    await f.ask(change + '改在下午四点到五点。', { ...prepare, ...slot(16), meetingId: first.meetingId, expectedRevision: 1 });
    await activate('refresh');
    await waitFor(element('card') + "?.dataset.revision === '2'", 'second revision');
    await changeAccess('reader');
    await state('blocked');
    await screen('zh-access', ['检查应用授权']);
    assert.equal(await evaluate('!!' + element('confirm')), false);
    await changeAccess('owner');
    await state('pending');
    const initial = await f.calls();
    for (const lang of ['zh', 'en']) {
      if (lang === 'en') await language(lang);
      await state('pending');
      await activate('evidence');
      await waitFor(section + ".innerText.includes('交样稿')", 'original discussion');
      await matrix(lang, 'pending', [lang === 'zh' ? '待确认' : 'Awaiting confirmation', 'Asia/Shanghai', '交样稿',
        lang === 'zh' ? '最近可核实的讨论' : 'Latest verified discussion', lang === 'zh' ? '本人确认时间' : 'Confirmed by you on']);
      await evaluate("meetingProbe.fault='loading'");
      await activate('refresh');
      await state('loading');
      await screen(lang + '-loading');
      await evaluate("meetingProbe.fault='error'");
      await activate('refresh');
      await state('error');
      await screen(lang + '-error');
      await evaluate("meetingProbe.fault=''");
      await activate('refresh');
      await state('pending');
      await evaluate("meetingProbe.fault='offline'");
      await state('offline');
      await screen(lang + '-offline');
      await evaluate("meetingProbe.fault=''");
      await activate('refresh');
      await state('pending');
      assert.deepEqual(await evaluate('meetingProbe.actions'), []);
    }
    assert.equal(await f.calls(), initial);
    assert.equal((await f.writes()).length, 0);
    await f.worker('calendar_create');
    await activate('confirm');
    await state('completed');
    await waitFor(section + ".innerText.includes('Notification delivered')", 'local notice');
    report.actions.push(...await evaluate('meetingProbe.actions'));
    const [created] = await f.list();
    assert(created.verified && created.accepted && created.operationId);
    assert.deepEqual(report.actions, ['project.meeting']);
    for (const lang of ['en', 'zh']) {
      if (lang === 'zh') await language(lang);
      await state('completed');
      await matrix(lang, 'completed', [lang === 'zh' ? '已回读核实' : 'Verified by reading back']);
      const question = await draft('ask', first.meetingId);
      const answer = await f.ask(question, { action: 'meeting_read', meetingId: first.meetingId });
      assert(answer.includes(created.operationId) && answer.includes('交样稿'));
      await draft('cancel', first.meetingId);
    }
    await activate('history');
    await waitFor("!!document.querySelector('.pa24-drawer')", 'original work history');
    await press('Escape', 27);
    await waitFor("!document.querySelector('.pa24-drawer')", 'history closed');
    report.writes = (await f.writes()).map(args => args[2]);
    assert.deepEqual(report.writes, ['create']);
    await writeFile(join(output, 'report.json'), redactString(JSON.stringify(report, null, 2)), { mode: 0o600 });
    console.log('project meeting', report.screens.length, 'screens', report.actions, report.writes);
  });
  passed = true;
} catch (error) {
  console.error(error);
  if (ui) console.error(ui.errors.slice(-3), await ui.evaluate("document.querySelector('[data-testid=project-meetings]')?.innerText").catch(() => 'unavailable'));
  process.exitCode = 1;
} finally { await ui?.finish(passed); }

// Build packages/24pa first. Run from the repository root with the isolated e2e host variables.
// PA24_UI_HEAD="$(git rev-parse HEAD)" node scripts/daily-ui.mjs <private-output-directory>
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { bootHost } from '../packages/24pa/tests/helpers/host.mjs';
import { startMockLlm } from '../packages/24pa/tests/helpers/mock-llm.mjs';
import { SqliteDb } from '../packages/24pa/lib/sqlite.js';
import { WorkPlanningRepo } from '../packages/24pa/lib/repo/work-planning.js';
import { openPanelChrome } from './ui-chrome.mjs';

function observe() {
  // Record action names only. No account, request body, workspace path or configuration is logged.
  const read = window.fetch, probe = window.dailyProbe = { actions: [], fault: '' };
  window.fetch = async (url, init) => {
    if (url === './api/24pa') {
      const { endpoint, payload } = JSON.parse(init.body);
      if (endpoint === 'action') probe.actions.push(payload.type);
      if (endpoint === 'applications' && probe.fault === 'links') return new Response('', { status: 503 });
      if (endpoint === 'home' && probe.fault === 'read') return new Response('', { status: 503 });
      if (endpoint === 'snapshot' && probe.fault === 'offline') throw new TypeError('Failed to fetch');
    }
    return read(url, init);
  };
}

// Store a historical plan in the isolated ledger. The live home RPC decides
// which records are still readable and where to mark missing evidence.
async function saveHistoricalPlan(host, ready) {
  const read = async () => (await host.api('home', { workspaceBinding: ready.workspaceBinding })).workPlanning;
  const { date, timeZone, planId, reviewId, observedAt } = await read();
  const db = new SqliteDb(join(ready.workspace.path, 'data', 'pa24.db'));
  try {
    const repo = new WorkPlanningRepo(db);
    const legacy = { id: 'notes', title: 'Draft notes', outcome: 'Draft', reason: 'Review', nextAction: 'Read notes',
      references: [{ kind: 'todo', id: 'old-task' }], focusId: null, estimateMinutes: null, start: null, end: null };
    const hidden = { ...legacy, id: 'private', title: 'Withheld title',
      references: [{ kind: 'work', id: 'unavailable-work', purpose: 'fulfills' }] };
    const evidence = { observedAt, missing: [], focusRevision: 0, capacityMinutes: null, capacityBasis: 'unknown',
      estimateMinutes: 0, unknownEstimates: 2 };
    const content = { date, timeZone, items: [hidden, legacy], decisions: [], workWindows: [], evidence, accepted: null };
    await repo.save(planId, 0, content, 'fixture', 'proposal');
    await repo.save(planId, 1, { ...content, accepted: { revision: 2, items: [hidden], confirmation: 'Withheld choice',
      confirmedAt: observedAt, evidence: { ...evidence, unknownEstimates: 1 } } }, 'fixture', 'adoption');
    await repo.save(reviewId, 0, { date, timeZone, acceptedRevision: 2, observedAt, missing: [], adjustments: [],
      results: [{ itemId: hidden.id, status: 'unknown', detail: 'Withheld detail', evidence: 'unknown' }],
      question: null, questionRepeated: false }, 'fixture', 'review');
  } finally { await db.close(); }
  const snapshot = await read();
  assert.deepEqual(snapshot.plan.content.accepted.hiddenPositions, [1]);
  assert.deepEqual(snapshot.review.content.hiddenPositions, [1]);
  assert.equal(snapshot.plan.content.items[0].legacyGaps.length, 2);
  assert.doesNotMatch(JSON.stringify(snapshot), /Withheld/);
}

const destination = process.env.PA24_UI_OUTPUT || process.argv[2];
if (!destination) throw new Error('Supply a private output directory.');
const output = resolve(destination);
await mkdir(output, { recursive: true, mode: 0o700 });
const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-daily-ui-')));
const report = { head: process.env.PA24_UI_HEAD || null, node: process.version, screens: {}, actions: [], passed: false };
process.env.PA24_E2E_STORAGE = 'sqlite';
let model, host, ui;
try {
  model = await startMockLlm({ scriptPath: join(root, 'model.json'), logPath: join(root, 'requests.json') });
  host = await bootHost({ root, env: { PA24_WORKSPACE: '', PA24_TRANSPORT: 'fake',
    DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: model.url } });
  const initial = await host.waitUntil(s => s.setupState === 'new', { label: 'new workspace' });
  const ready = await host.api('action', { type: 'workspace.start', setupToken: initial.setupToken });
  assert.equal(ready.workspace.config.storage, 'sqlite');
  const launch = join(root, 'launch.json');
  await writeFile(launch, JSON.stringify({ url: host.url }), { mode: 0o600 });
  ui = await openPanelChrome([launch, output], 'daily-ui.mjs <output-directory>');
  const { viewport, shot, evaluate, waitFor, openPanel, sleep, send } = ui;
  report.browser = await ui.version();
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${observe})()` });
  const key = async (key, windowsVirtualKeyCode) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', {
      type, key, code: key, windowsVirtualKeyCode, ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}),
    });
  };
  const select = selector => 'document.querySelector(' + JSON.stringify(selector) + ')';
  const readyFor = selector => waitFor('!!' + select(selector) + '?.getClientRects().length', selector);
  const focused = selector => 'document.activeElement === ' + select(selector);
  const tabTo = async selector => {
    await readyFor(selector);
    // The host can still be saving its preview acknowledgement. The panel is
    // visible behind the modal, but Tab cannot enter its inert subtree yet.
    await waitFor(`(() => {
      const panel = document.querySelector('#pa24-content');
      return panel && !panel.closest('[inert]');
    })()`, 'interactive panel');
    await evaluate(select('#pa24-content') + '.focus()');
    for (let i = 0; i < 50; i++) {
      if (await evaluate(focused(selector))) return;
      await key('Tab', 9);
    }
    throw new Error('Tab failed to reach ' + selector);
  };
  const enter = async selector => { await tabTo(selector); await key('Enter', 13); };
  const matrix = async (lang, view, selector) => {
    for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) {
      for (const theme of ['light', 'dark']) {
        await viewport(width, height, theme);
        await send('Emulation.setEmulatedMedia', { features: [
          { name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' },
        ] });
        await sleep(240);
        const name = `${lang}-${view}-${width}x${height}-${theme}`;
        const screen = report.screens[name] = await evaluate(`(() => {
          const main = document.querySelector('.pa24'), content = document.querySelector('#pa24-content'), node = ${select(selector)};
          main.scrollTo({ top: 0, behavior: 'instant' });
          node.scrollIntoView({ block: 'nearest', behavior: 'instant' });
          const box = node.getBoundingClientRect();
          return { background: getComputedStyle(main).backgroundColor, svg: content.querySelectorAll('svg').length,
            overflow: Math.max(document.documentElement.scrollWidth - innerWidth, main.scrollWidth - main.clientWidth, content.scrollWidth - content.clientWidth),
            reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
            focused: document.activeElement === node && node.matches(':focus-visible'),
            visible: box.top >= main.getBoundingClientRect().top - 1 && box.bottom <= innerHeight + 1,
            heading: content.querySelector('h2').textContent };
        })()`);
        await shot(name);
        assert.ok(screen.focused && screen.visible && screen.reduced && screen.overflow <= 1 && screen.svg, name + ' ' + JSON.stringify(screen));
        assert.equal(/[\u3400-\u9fff]/.test(screen.heading), lang === 'zh');
        if (theme === 'dark') assert.notEqual(screen.background, report.screens[name.replace(/dark$/, 'light')].background, name);
      }
    }
  };
  const openHome = async lang => {
    await viewport(1440, 900, 'light');
    await send('Emulation.setUserAgentOverride', { userAgent: await evaluate('navigator.userAgent'),
      acceptLanguage: lang === 'zh' ? 'zh-CN,zh;q=0.9' : 'en-US,en;q=0.9' });
    await openPanel();
  };
  for (const lang of ['en', 'zh']) {
    await openHome(lang);
    const discuss = '[data-testid=home-discuss]', draft = '.pa24-home-planning-draft textarea';
    const test = id => '[data-testid="' + id + '"]';
    const back = () => enter('.pa24-detail-bar button');
    if (lang === 'zh') await evaluate("dailyProbe.fault = 'links'");
    await enter(test('home-apps'));
    if (lang === 'zh') {
      await readyFor('#pa24-content [role=alert] button');
      await shot('applications-retry');
      await evaluate("dailyProbe.fault = ''");
      await enter('#pa24-content [role=alert] button');
    }
    for (const app of ['feishu', 'wecom', 'weixin', 'qwennote', 'docs']) {
      const choice = test('app-pick-' + app);
      await enter(choice);
      await readyFor(test('app-detail-' + app));
      if (app === 'wecom' || app === 'feishu') await matrix(lang, app, choice);
      else await shot(lang + '-' + app);
    }
    await evaluate("document.querySelector('#pa24-tab-home').click()");
    await enter(test('home-scenarios'));
    for (const goal of ['day', 'todo', 'note', 'minutes', 'review', 'brief']) {
      const choice = test('goal-pick-' + goal);
      await enter(choice);
      await readyFor(test('goal-detail-' + goal));
      if (goal === 'day' || goal === 'brief') await matrix(lang, goal, choice);
      else await shot(lang + '-' + goal);
      if (goal === 'todo') {
        await enter(test('goal-connect'));
        await readyFor(test('app-detail-feishu'));
        await back();
        await readyFor(test('goal-detail-todo'));
      }
    }
    await enter(test('goal-draft'));
    await readyFor('.pa24-manager fieldset legend');
    await shot(lang + '-preview');
    await back();
    await readyFor(test('goal-detail-brief'));
    await evaluate("document.querySelector('#pa24-tab-home').click()");
    await enter(test('home-scenarios'));
    await readyFor(test('goal-detail-brief'));
    await evaluate("document.querySelector('#pa24-tab-home').click()");
    await tabTo(discuss);
    await matrix(lang, 'home', discuss);
    await key('Enter', 13);
    await waitFor(focused(draft), 'chat draft focus');
    assert.equal(await evaluate(`/[\\u3400-\\u9fff]/.test(${select(draft)}.value)`), lang === 'zh');
    await key('Escape', 27);
    await waitFor(focused(discuss), 'return to Discuss plan');
    await enter('[data-testid=home-assistant-status] summary');
    await readyFor('.pa24-home-assistant button');
    await shot(lang + '-status');
    await evaluate("document.querySelector('#pa24-tab-home').focus()");
    await key('ArrowLeft', 37);
    await key('ArrowLeft', 37);
    await waitFor(focused('#pa24-tab-setup'), 'setup tab');
    const preferences = '#pa24-setting-preferences', zone = '#pa24-field-timeZone';
    await tabTo(preferences);
    await matrix(lang, 'settings', preferences);
    await key('Enter', 13);
    await waitFor(focused(zone), 'time zone');
    await matrix(lang, 'preferences', zone);
    assert.ok(!await evaluate("!!document.querySelector('#pa24-content input[type=password]')"));
    await enter('.pa24-detail-bar button');
    await waitFor(focused(preferences), 'return to preferences');
    await enter('#pa24-setting-notifications');
    await waitFor(focused('#pa24-field-notifyChannel'), 'push channel');
    await shot(lang + '-notifications');
    await enter('.pa24-detail-bar button');
    await enter('#pa24-setting-privacy');
    await waitFor(focused('#pa24-field-diagnosticRetentionDays'), 'privacy');
    await shot(lang + '-privacy');
    await enter('.pa24-detail-bar button');
    await enter('[data-testid=settings-advanced] summary');
    await readyFor('#pa24-setting-tools');
    await shot(lang + '-advanced');
    await enter('#pa24-setting-tools');
    await waitFor(focused('#pa24-extra-tools summary') + ' && document.querySelector("#pa24-extra-tools").open', 'advanced tools');
    await enter('.pa24-detail-bar button');
    await waitFor(focused('#pa24-setting-tools'), 'return to advanced tools');
    if (lang === 'zh') {
      await enter(preferences);
      await waitFor(focused(zone), 'time zone');
      const change = value => evaluate(`(() => { const field = ${select(zone)};
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(value)});
        field.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await change('Invalid/Zone');
      await readyFor('#pa24-field-timeZone[aria-invalid=true]');
      await shot('validation');
      await change('Asia/Tokyo');
      await readyFor('.pa24-form-actions button.pa24-primary:not(:disabled)');
      assert.deepEqual(await evaluate('dailyProbe.actions'), []);
      await enter('.pa24-form-actions button.pa24-primary');
      await waitFor("document.querySelector('.pa24-form-actions [role=status]')?.textContent.includes('已保存并重载生效')", 'reload');
      const saved = await host.api('snapshot');
      assert.equal(saved.workspace.config.timeZone, 'Asia/Tokyo');
      assert.equal(saved.workspaceBinding, ready.workspaceBinding);
      await shot('saved');
      await enter('.pa24-detail-bar button');
      await evaluate("dailyProbe.fault = 'read'; document.querySelector('#pa24-tab-home').click(); document.querySelector('.pa24-header .pa24-quiet').click()");
      await readyFor('[data-testid=home-calendar-board] [role=alert]');
      await shot('read-error');
      await evaluate("dailyProbe.fault = ''; document.querySelector('[data-testid=home-calendar-board] [role=alert] button').click()");
      await readyFor(discuss);
      await evaluate("dailyProbe.fault = 'offline'");
      await waitFor("document.querySelector('.pa24 [role=alert]')?.textContent.includes('Failed to fetch')", 'offline state');
      await shot('offline');
      await evaluate("dailyProbe.fault = ''");
      await waitFor("!document.querySelector('.pa24 [role=alert]')", 'reconnect');
    }
    report.actions.push(...await evaluate('dailyProbe.actions'));
  }
  await saveHistoricalPlan(host, ready);
  for (const lang of ['en', 'zh']) {
    await openHome(lang);
    const review = '[data-testid=home-work-review] summary';
    await enter('[data-testid=home-work-proposals] summary');
    await enter(review);
    await readyFor('[data-testid=home-work-review] li');
    const text = await evaluate(select('[data-testid=home-work-planning]') + '.innerText');
    assert.doesNotMatch(text, /今天还没有工作计划|No work plan yet|Withheld|The operation could not be completed/);
    const expected = lang === 'zh' ? ['采纳项 1 已隐藏', '第 2 项 · Draft notes', '缺少关联用途', '缺少来源或核验记录', '复盘第 1 项已隐藏', '查看权限']
      : ['Adopted item 1 hidden', 'Item 2 · Draft notes', 'why this was linked', 'source or verification record', 'Review item 1 hidden', 'Check your permissions'];
    for (const phrase of expected) assert.ok(text.includes(phrase), phrase);
    await matrix(lang, 'planning', review);
    report.actions.push(...await evaluate('dailyProbe.actions'));
  }
  assert.deepEqual(report.actions, ['workspace.config-update']);
  const ledger = new DatabaseSync(join(ready.workspace.path, 'data', 'pa24.db'), { readOnly: true });
  try {
    report.activity = { model: model.requests.length,
      plans: ledger.prepare("SELECT count(*) AS n FROM pa24_digest_plan WHERE status = 'active' OR owner_enabled = 1").get().n,
      workers: ledger.prepare('SELECT count(*) AS n FROM pa24_worker_run').get().n,
      skills: ledger.prepare('SELECT count(*) AS n FROM pa24_skill_run').get().n };
    assert.deepEqual(report.activity, { model: 0, plans: 0, workers: 0, skills: 0 });
  } finally { ledger.close(); }
  assert.deepEqual(ui.errors, []);
  report.passed = true;
} catch (error) {
  console.error(String(error.message).replaceAll(host?.url || '<no-host>', '<host>').replaceAll(root, '<root>'));
  if (ui) await ui.shot('failure').catch(() => {});
} finally {
  try {
    await host?.stop({ keepRoot: true });
    await model?.close();
    await rm(root, { recursive: true, force: true });
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ passed: report.passed, screens: Object.keys(report.screens).length, actions: report.actions, activity: report.activity }));
  } finally {
    if (ui) await ui.finish(report.passed);
    else process.exitCode = 1;
  }
}

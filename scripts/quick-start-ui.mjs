// Build packages/24pa first. From the repository root run
// PA24_UI_HEAD="$(git rev-parse HEAD)" node scripts/quick-start-ui.mjs <private-output-directory>
// One real Loader, a fresh DSH_HOME and a local model request recorder. The only injected
// failures are reads of the panel snapshot. Creation and opening a Session use the actual RPC.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { bootHost } from '../packages/24pa/tests/helpers/host.mjs';
import { startMockLlm } from '../packages/24pa/tests/helpers/mock-llm.mjs';
import { redactString } from '../packages/24pa/scripts/secrets/redact.mjs';
import { openPanelChrome } from './ui-chrome.mjs';

// Installed before the client starts. Keep action names only, never request data or setup tokens.
function observePanel(holdFirstRead, measureOpen) {
  const probe = window.quickProbe = { actions: [], fault: '', hits: 0 };
  // Measure the panel's own first render, excluding the driver's host/notice sleeps.
  if (measureOpen) {
    let mounted;
    const observer = new MutationObserver(() => {
      if (!document.querySelector('.pa24')?.getClientRects().length) return;
      mounted ??= performance.now();
      if (!document.querySelector('[data-testid=quick-goal-brief]:enabled')?.getClientRects().length) return;
      probe.panelReadyMs = Math.round(performance.now() - mounted);
      observer.disconnect();
    });
    observer.observe(document, { childList: true, subtree: true, attributes: true });
  }
  const read = window.fetch;
  window.fetch = async (url, init) => {
    if (url === './api/24pa') {
      const { endpoint, payload } = JSON.parse(init.body);
      if (endpoint === 'action') probe.actions.push(payload.type);
      if (endpoint === 'snapshot') {
        if (holdFirstRead) {
          holdFirstRead = false;
          await new Promise(resolve => { probe.release = resolve; });
        }
        if (probe.fault) probe.hits++;
        if (probe.fault === 'error') return new Response('', { status: 503 });
        if (probe.fault === 'offline') throw new TypeError('Failed to fetch');
      }
    }
    return read(url, init);
  };
}

const destination = process.env.PA24_UI_OUTPUT || process.argv[2];
if (!destination) throw new Error('Supply PA24_UI_OUTPUT or an output directory.');
const output = resolve(destination);
await mkdir(output, { recursive: true, mode: 0o700 });
const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-quick-ui-')));
const report = { head: process.env.PA24_UI_HEAD || null, node: process.version,
  screens: {}, states: {}, keyboard: [], actions: [], passed: false };
process.env.PA24_E2E_STORAGE = 'sqlite';
let host, model, ui;
const privateValues = new Map([[root, '<temporary-root>'], [process.cwd(), '<checkout>']]);
const clean = value => {
  if (typeof value !== 'string') return value;
  for (const [secret, label] of privateValues) if (secret) value = value.replaceAll(secret, label);
  return redactString(value.replace(/\/Users\/[^/\s]+/g, '<home>'));
};
try {
  model = await startMockLlm({ recordInputs: true, scriptPath: join(root, 'model.json'), logPath: join(root, 'requests.json') });
  const boot = () => bootHost({ root, env: { PA24_WORKSPACE: '', PA24_TRANSPORT: 'fake',
    DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: model.url } });
  host = await boot();
  const initial = await host.waitUntil(s => s.setupState === 'new', { label: 'uninitialized workspace' });
  privateValues.set(host.url, '<launch-url>');
  privateValues.set(initial.setupToken, '<setup-token>');
  const parent = initial.setupDirectory;
  assert.equal(parent, join(root, 'home'));
  const created = async () => (await readdir(parent)).filter(name => name.startsWith('24pa-workspace-')).map(name => join(parent, name));
  assert.ok(!initial.workspace);
  assert.deepEqual(await created(), []);
  const launch = join(root, 'launch.json');
  await writeFile(launch, JSON.stringify({ url: host.url }), { mode: 0o600 });
  ui = await openPanelChrome([launch, output], 'quick-start-ui.mjs <output-directory>');
  const { send, evaluate, waitFor, viewport, shot, sleep, openPanel } = ui;
  report.browser = await ui.version();
  const node = id => `document.querySelector('[data-testid="quick-${id}"]')`;
  const visible = id => `!!${node(id)}?.getClientRects().length`;
  const ready = id => waitFor(visible(id), id);
  const key = async (key, windowsVirtualKeyCode) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', {
      type, key, code: key, windowsVirtualKeyCode, ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}),
    });
  };
  // Enter the tabpanel, then reach the control by keyboard in DOM order.
  const focus = async id => {
    await ready(id);
    const focused = `document.activeElement === ${node(id)}`;
    if (!(await evaluate(focused))) await evaluate("document.querySelector('#pa24-content')?.focus()");
    for (let tabs = 0; tabs <= 50; tabs++) {
      if (await evaluate(focused)) { report.keyboard.push({ id, tabs }); return; }
      await key('Tab', 9);
    }
    throw new Error('Tab did not reach ' + id);
  };
  const choose = async (id, next) => {
    await focus(id);
    await key('Enter', 13);
    if (next) await ready(next);
  };
  const state = async name => {
    assert.ok(!await evaluate(`${visible('create')} && !${node('create')}.disabled`));
    report.states[name] = await evaluate("document.querySelector('.pa24').innerText");
    await shot(name);
  };
  const matrix = async (lang, step, id) => {
    await focus(id);
    if (step === 'confirm') {
      const details = await evaluate("document.querySelector('#pa24-content').textContent");
      assert.ok(details.includes(parent) && /SQLite/i.test(details), 'Confirmation must disclose the location and storage');
    }
    for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) {
      for (const theme of ['light', 'dark']) {
        await viewport(width, height, theme);
        await send('Emulation.setEmulatedMedia', { features: [
          { name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' },
        ] });
        await sleep(300);
        const name = `${lang}-${step}-${width}x${height}-${theme}`;
        const screen = report.screens[name] = await evaluate(`(() => {
          const main = document.querySelector('.pa24'), content = document.querySelector('#pa24-content');
          const target = ${node(id)};
          target.scrollIntoView({block: 'nearest', behavior: 'instant'});
          const box = main.getBoundingClientRect(), rect = target.getBoundingClientRect();
          return { text: content.innerText, background: getComputedStyle(main).backgroundColor,
            overflow: Math.max(document.documentElement.scrollWidth - innerWidth, main.scrollWidth - main.clientWidth,
              content.scrollWidth - content.clientWidth), svg: content.querySelectorAll('svg').length,
            reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
            focused: target === document.activeElement && target.matches(':focus-visible'),
            visible: rect.top >= Math.max(box.top, 0) - 1 && rect.bottom <= Math.min(box.bottom, innerHeight) + 1 };
        })()`);
        await shot(name);
        assert.ok(screen.focused && screen.visible && screen.reduced && screen.overflow <= 1 && screen.svg > 0, name + ' ' + JSON.stringify(screen));
        assert.equal(/[\u3400-\u9fff]/.test(screen.text), lang === 'zh', name);
        if (theme === 'dark') assert.notEqual(screen.background, report.screens[name.replace(/dark$/, 'light')].background, name);
      }
    }
  };
  const language = async (lang, hold = false, measureOpen = false) => {
    await viewport(1440, 900, 'light');
    await send('Emulation.setUserAgentOverride', { userAgent: await evaluate('navigator.userAgent'),
      acceptLanguage: lang === 'zh' ? 'zh-CN,zh;q=0.9' : 'en-US,en;q=0.9' });
    const { identifier } = (await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(${observePanel})(${hold}, ${measureOpen})`,
    })).result;
    const opened = openPanel();
    try {
      if (hold) {
        await waitFor("!!window.quickProbe?.release && !!document.querySelector('.pa24')", 'initial read');
        await state('loading');
        await evaluate("quickProbe.fault = 'error'; quickProbe.release()");
        await waitFor("document.querySelector('.pa24 [role=alert]')?.textContent.includes('503')", 'HTTP failure');
        const retry = "document.querySelector('.pa24 [role=alert] button:not(:disabled)')";
        assert.ok(await evaluate(`${retry}?.getClientRects().length && ${retry}.textContent.trim() === 'Retry'`));
        await state('error');
        await evaluate(`quickProbe.fault = ''; ${retry}.click()`);
      }
    } finally {
      await opened;
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    }
  };

  // Until the explicit confirmation all three goals and Back must be read-only.
  for (const lang of ['en', 'zh']) {
    await language(lang, lang === 'en');
    await ready('start');
    await matrix(lang, 'goals', 'goal-day');
    await choose('existing');
    await waitFor("!!document.querySelector('#pa24-content select') && document.querySelector('#pa24-tab-setup')?.ariaSelected === 'true'", 'existing workspace picker');
    await evaluate("document.querySelector('#pa24-tab-setup').focus()");
    await key('Home', 36);
    await choose('skip', 'create');
    await choose('back', 'goal-day');
    await choose('goal-day', 'create');
    await matrix(lang, 'confirm', 'create');
    await choose('back', 'goal-note');
    await choose('goal-note', 'create');
    await choose('back', 'goal-brief');
    await choose('goal-brief', 'create');
    assert.deepEqual(await evaluate('quickProbe.actions'), []);
    assert.ok(!(await host.api('snapshot')).workspace);
    assert.deepEqual(await created(), []);
    if (lang === 'en') {
      await evaluate("quickProbe.fault = 'offline'; quickProbe.hits = 0");
      await waitFor("quickProbe.hits && document.querySelector('.pa24')?.innerText.includes('Failed to fetch')", 'lost connection');
      await state('offline');
      await evaluate("quickProbe.fault = ''");
      await waitFor("!document.querySelector('.pa24')?.innerText.includes('Failed to fetch')", 'reconnected');
    }
  }
  // Reload an empty workspace without fault injection. Never include the matrix, screenshots,
  // retries, host bootstrap sleeps or diagnostic API assertions in the measured steps.
  await language('zh', false, true);
  await waitFor('Number.isFinite(window.quickProbe?.panelReadyMs)', 'interactive empty panel');
  const timing = report.timing = {
    kind: 'desktop automation', locale: 'zh', viewport: '1440x900 light',
    humanTrials: 0, selfServiceRate: null, helpRequests: null, firstBusinessResultMs: null,
    clock: 'Visible 24PA panel to goal controls, then sum of measured actions. Host launch excluded.',
    wait: 'After Enter through visible UI readiness, polled every 200 ms. Input includes keyboard focus and CDP.',
    levels: ['goals', 'create confirmation', 'ready to chat'],
    panelReadyMs: await evaluate('quickProbe.panelReadyMs'), steps: [],
  };
  const measure = async (id, level, until) => {
    const start = performance.now();
    await choose(id);
    const entered = performance.now();
    await until();
    const end = performance.now();
    return { id, level, tabs: report.keyboard.at(-1).tabs, inputMs: Math.round(entered - start),
      waitMs: Math.round(end - entered), elapsedMs: Math.round(end - start) };
  };
  const enabled = id => `${visible(id)} && !${node(id)}.disabled`;
  timing.steps.push(await measure('goal-brief', 1, () => waitFor(enabled('create'), 'create enabled')));
  timing.steps.push(await measure('create', 2, () => waitFor(enabled('chat'), 'local chat enabled')));
  timing.localReadyMs = timing.panelReadyMs + timing.steps.reduce((sum, step) => sum + step.elapsedMs, 0);
  timing.stepCount = timing.steps.length;
  const waits = timing.steps.map(step => step.waitMs);
  timing.actionWaitRangeMs = { min: Math.min(...waits), max: Math.max(...waits) };
  const sampleStart = performance.now();
  await waitFor(`${enabled('copy')} && !!document.querySelector('.pa24-quick-draft')?.innerText.trim()`, 'copyable example');
  timing.sampleWaitMs = Math.round(performance.now() - sampleStart);
  timing.sampleReadyMs = timing.localReadyMs + timing.sampleWaitMs;
  timing.outcome = 'Example visible and copy enabled. No clipboard write, message or model result.';
  const saved = await host.waitUntil(s => s.workspaceBinding && s.workspace?.localSessionId, { label: 'workspace bound' });
  const directory = saved.workspace.path;
  assert.deepEqual(await created(), [directory]);
  assert.equal(saved.setupState, 'ready');
  assert.equal(saved.workspace.config.mode, 'demo');
  assert.equal(saved.workspace.config.storage, 'sqlite');
  assert.match(await readFile(join(directory, 'AGENTS.md'), 'utf8'), /"storage"\s*:\s*"sqlite"/);
  report.actions.push(...await evaluate('quickProbe.actions'));
  assert.deepEqual(report.actions, ['workspace.start']);
  await ready('plans');
  await matrix('zh', 'result', 'chat');
  await choose('home');
  const manualEntry = "document.querySelector('[data-testid=desktop-manual]')";
  await waitFor(manualEntry + '?.getClientRects().length', 'dispatch workspace');
  await evaluate(manualEntry + '.focus()');
  await key('Enter', 13);
  await ready('open');
  assert.ok(!await evaluate(visible('start')));
  await shot('zh-home');
  await language('en');
  await ready('open');
  assert.ok(!await evaluate(visible('start')));
  await choose('open', 'goal-note');
  await choose('goal-note', 'result');
  assert.ok(!await evaluate(visible('create')));
  await ready('connect');
  await matrix('en', 'result', 'chat');
  // Independent segment on the English re-entry path, not part of first-run elapsed time.
  timing.reopenedChat = await measure('chat', 3, () =>
    waitFor("quickProbe.actions.includes('robot.open') && !document.querySelector('.pa24')?.getClientRects().length", 'local conversation'));
  report.actions.push(...await evaluate('quickProbe.actions'));
  assert.deepEqual(report.actions, ['workspace.start', 'robot.open']);
  assert.equal((await host.api('snapshot')).workspaceBinding, saved.workspaceBinding);
  assert.deepEqual(await created(), [directory]);
  report.workspace = { before: initial.setupState, after: saved.setupState, directories: (await created()).length,
    mode: saved.workspace.config.mode, storage: saved.workspace.config.storage, sameBinding: true };
  const ledger = new DatabaseSync(join(directory, 'data', 'pa24.db'), { readOnly: true });
  try {
    report.activity = { model: model.requests.length,
      plans: ledger.prepare("SELECT count(*) AS n FROM pa24_digest_plan WHERE status = 'active' OR owner_enabled = 1").get().n,
      workers: ledger.prepare('SELECT count(*) AS n FROM pa24_worker_run').get().n,
      skills: ledger.prepare('SELECT count(*) AS n FROM pa24_skill_run').get().n };
    assert.deepEqual(report.activity, { model: 0, plans: 0, workers: 0, skills: 0 });
  } finally { ledger.close(); }
  // Only after the no-automatic-work assertion, explicitly submit one artificial
  // note to the local Session. The reply is deterministic, not a model quality trial.
  const question = 'Group these notes into two actions: check the meeting time and prepare a draft.';
  const answer = 'Check the meeting time first. Prepare the draft second.';
  await writeFile(join(root, 'model.json'), JSON.stringify({ steps: [{ text: answer }] }), { mode: 0o600 });
  const composer = "document.querySelector('[data-composer-input][contenteditable=true]')";
  const began = performance.now();
  await waitFor(composer + '?.getClientRects().length', 'editable local chat');
  await evaluate(composer + '.focus()');
  await send('Input.insertText', { text: question });
  await waitFor(composer + '.innerText.includes(' + JSON.stringify(question) + ')', 'local draft');
  await key('Enter', 13);
  const submitted = performance.now();
  await waitFor('document.body.innerText.includes(' + JSON.stringify(answer) + ')', 'scripted reply in the same chat', 30000);
  timing.localExample = { path: 'English notes re-entry, explicit keyboard send to the local test model',
    inputMs: Math.round(submitted - began), replyMs: Math.round(performance.now() - submitted), level: 3 };
  timing.firstBusinessResultMs = timing.reopenedChat.elapsedMs + timing.localExample.inputMs + timing.localExample.replyMs;
  assert.ok(model.requests.some(row => JSON.stringify(row.inputs).includes(question)));
  report.explicitRequests = model.requests.length;
  // Reopen the same profile with its actual saved directory missing. The
  // registry may still list it. Selecting that path must not initialize it.
  await send('Page.navigate', { url: 'about:blank' });
  await waitFor("document.URL === 'about:blank'", 'leaving the old host');
  await host.stop({ keepRoot: true });
  host = null;
  await rename(directory, join(root, 'preserved'));
  host = await boot();
  privateValues.set(host.url, '<recovery-url>');
  ui.info.url = host.url;
  await host.waitUntil(s => s.setupState === 'recovery', { label: 'missing original directory' });
  await language('zh');
  const recover = "document.querySelector('[data-testid=home-overview] button')";
  await waitFor(recover + "?.textContent.includes('选择原文件夹')", 'recover original folder');
  assert.ok(!await evaluate(visible('start')));
  await state('recovery');
  await evaluate(recover + '.click()');
  const picker = "document.querySelector('#pa24-content select')";
  await waitFor('!!' + picker, 'recovery folder picker');
  const stale = await evaluate(`[...${picker}.options].some(option => option.value === ${JSON.stringify(directory)})`);
  if (stale) {
    await evaluate(`(() => { const list = ${picker}; list.value = ${JSON.stringify(directory)};
      list.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const bind = "[...document.querySelectorAll('#pa24-content button')].find(b => b.textContent.includes('绑定所选工作区'))";
    await waitFor(bind + '?.disabled === false', 'selecting the original path');
    await evaluate(bind + '.click()');
    await waitFor("document.querySelector('.pa24 [role=alert]')?.textContent.includes('恢复原文件夹')", 'rejected missing folder');
    await state('missing-folder');
  }
  assert.deepEqual(await created(), []);
  assert.equal((await host.api('snapshot')).setupState, 'recovery');
  assert.deepEqual(await evaluate('quickProbe.actions'), stale ? ['workspace.bind'] : []);
  assert.equal(model.requests.length, report.explicitRequests);
  report.recovery = { staleOption: stale, created: 0 };
  assert.deepEqual(ui.errors, []);
  report.passed = true;
} catch (error) {
  report.error = clean(String(error.stack || error));
  console.error(report.error);
  if (ui) await ui.shot('failure').catch(() => {});
} finally {
  // After this point the host shuts down. Do not record the browser's reconnect attempts as test errors.
  report.errors = ui?.errors.slice() || [];
  let written = false;
  try {
    await host?.stop({ keepRoot: true });
    await model?.close();
    await rm(root, { recursive: true, force: true });
    await writeFile(join(output, 'report.json'), JSON.stringify(report, (_key, value) => clean(value), 2), { mode: 0o600 });
    written = true;
    console.log(JSON.stringify({ output, passed: report.passed, screens: Object.keys(report.screens).length, activity: report.activity }));
  } finally {
    if (ui) await ui.finish(written && report.passed);
    else process.exitCode = 1;
  }
}

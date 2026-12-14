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
import { firstUseBrowser, byId, buildIdentity, reportJson } from './first-use-browser.mjs';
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
      if (!document.querySelector('[data-testid=install-open]:enabled')?.getClientRects().length) return;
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
const report = { ...await buildIdentity(), node: process.version,
  screens: [], states: {}, actions: [], passed: false };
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
  const { send, evaluate, waitFor, viewport, shot, openPanel } = ui;
  report.browser = await ui.version();
  const { press, visible, wait, reach, activate, typeText, choose, matrix } = firstUseBrowser(ui, report);
  const state = async name => {
    assert.ok(!await evaluate(visible('quick-create') + ' && !' + byId('quick-create') + '.disabled'));
    report.states[name] = await evaluate("document.querySelector('.pa24').innerText");
    await shot(name);
  };
  const language = async (lang, hold = false, measureOpen = false) => {
    await viewport(1440, 900, 'light');
    await send('Emulation.setUserAgentOverride', { userAgent: await evaluate('navigator.userAgent'),
      acceptLanguage: lang === 'zh' ? 'zh-CN,zh;q=0.9' : 'en-US,en;q=0.9' });
    const { identifier } = (await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(${observePanel})(${hold}, ${measureOpen})`,
    })).result;
    const opened = openPanel({ manual: false });
    try {
      if (hold) {
        await waitFor("!!window.quickProbe?.release && !!document.querySelector('.pa24')", 'initial read');
        await state('loading');
        await evaluate("quickProbe.fault = 'error'; quickProbe.release()");
        await waitFor("document.querySelector('.pa24 [role=alert]')?.textContent.includes('503')", 'HTTP failure');
        const retry = "document.querySelector('.pa24 [role=alert] button:not(:disabled)')";
        assert.ok(await evaluate(`${retry}?.getClientRects().length && ${retry}.textContent.trim() === 'Retry'`));
        await state('error');
        await evaluate("quickProbe.fault = ''");
        await activate('retry', retry);
      }
    } finally {
      await opened;
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    }
  };

  // First capture what the user sees with no interaction or scroll. Check
  // both locales before confirming a single space on the measured path.
  for (const lang of ['en', 'zh']) {
    await language(lang, lang === 'en');
    await wait('install-open');
    await wait('install-sample');
    const first = await evaluate("document.querySelector('#pa24-content').innerText");
    assert.match(first, lang === 'zh' ? /示例/ : /example|sample/i);
    assert.match(first, lang === 'zh' ? /工作晨报/ : /morning brief/i);
    assert.ok(await evaluate(byId('install-open') + ".matches('.pa24-primary')"));
    await matrix('install', lang, ['install-open', 'install-sample', 'nav-preferences']);
    await activate('install-open');
    await wait('install-host');
    await wait('install-continue');
    await shot('checks-' + lang);
    await activate('install-continue');
    await wait('quick-create');
    const details = await evaluate("document.querySelector('#pa24-content').innerText");
    assert.ok(details.includes(parent) && /SQLite/i.test(details), 'Visible location and storage before confirmation');
    await matrix('create', lang, ['quick-create', 'quick-back']);
    await activate('quick-back');
    await wait('install-open');
    if (lang === 'en') {
      await evaluate("quickProbe.fault = 'offline'; quickProbe.hits = 0");
      await waitFor("quickProbe.hits && document.querySelector('.pa24')?.innerText.includes('Failed to fetch')", 'lost connection');
      await state('offline');
      await evaluate("quickProbe.fault = ''");
      await waitFor("!document.querySelector('.pa24')?.innerText.includes('Failed to fetch')", 'reconnected');
    }
    await activate('quick-existing');
    await waitFor("!!document.querySelector('#pa24-content select')", 'existing workspace picker');
    assert.deepEqual(await evaluate('quickProbe.actions'), []);
    assert.ok(!(await host.api('snapshot')).workspace);
    assert.deepEqual(await created(), []);
    assert.equal(model.requests.length, 0);
  }
  // Exclude the screenshot, fault injection and folder picker checks from timing.
  await language('zh', false, true);
  await waitFor('Number.isFinite(window.quickProbe?.panelReadyMs)', 'interactive empty panel');
  const timing = report.timing = {
    kind: 'desktop automation', locale: 'zh', viewport: '1440x900 light',
    humanTrials: 0, selfServiceRate: null, helpRequests: null,
    clock: 'Visible panel to install action, plus Tab and Enter until each destination is visible. Host launch excluded.',
    panelReadyMs: await evaluate('quickProbe.panelReadyMs'), steps: [],
  };
  const measure = async (id, next) => {
    const start = performance.now();
    await reach(id);
    const target = byId(id);
    assert.ok(await evaluate(target + ".matches('.pa24-primary:focus-visible')"), 'visible keyboard focus ' + id);
    await press('Enter');
    const entered = performance.now();
    await wait(next);
    const end = performance.now();
    timing.steps.push({ id, next, tabs: report.keyboard.at(-1).tabs, inputMs: Math.round(entered - start),
      waitMs: Math.round(end - entered), elapsedMs: Math.round(end - start) });
  };
  await measure('install-open', 'install-continue');
  await measure('install-continue', 'quick-create');
  await measure('quick-create', 'desktop-compose');
  timing.localReadyMs = timing.panelReadyMs + timing.steps.reduce((sum, step) => sum + step.elapsedMs, 0);
  const saved = await host.waitUntil(s => s.workspaceBinding && s.workspace?.localSessionId, { label: 'workspace bound' });
  const directory = saved.workspace.path;
  assert.deepEqual(await created(), [directory]);
  assert.equal(saved.setupState, 'ready');
  assert.equal(saved.workspace.config.mode, 'demo');
  assert.equal(saved.workspace.config.storage, 'sqlite');
  assert.match(await readFile(join(directory, 'AGENTS.md'), 'utf8'), /"storage"\s*:\s*"sqlite"/);
  report.actions.push(...await evaluate('quickProbe.actions'));
  assert.deepEqual(report.actions, ['workspace.start']);
  // No "go home" or example selection between creation and delegation.
  for (const lang of ['zh', 'en']) {
    if (lang === 'en') await language(lang);
    for (const id of ['desktop-compose','desktop-morning','desktop-status','desktop-chat']) await wait(id);
    assert.equal(await evaluate(visible('quick-start')), false);
    assert.equal(await evaluate(byId('nav-desk') + ".getAttribute('aria-pressed')"), 'true');
    const status = lang === 'zh' ? '定时运行需要你确认' : 'Scheduling requires your confirmation';
    await waitFor(byId('desktop-morning') + '.innerText.includes(' + JSON.stringify(status) + ')', 'initial schedule state');
    assert.match(await evaluate(byId('desktop-morning') + '.innerText'), lang === 'zh' ? /工作晨报/ : /morning brief/i);
    await matrix('desk', lang, ['nav-desk','nav-apps','nav-tasks','nav-preferences','desktop-compose','desktop-send','desktop-morning','desktop-status']);
    await reach('desktop-compose');
    assert.ok(await evaluate(byId('desktop-compose') + ".matches(':focus-visible')"));
    if (lang === 'zh') {
      const sample = '明天整理项目记录';
      await typeText('desktop-compose', sample);
      await press('Enter', true);
      await send('Input.imeSetComposition', { text:'不发送', selectionStart:3, selectionEnd:3 });
      for (const type of ['rawKeyDown','keyUp']) await send('Input.dispatchKeyEvent',
        { type, key:'Enter', code:'Enter', windowsVirtualKeyCode:229 });
      await send('Input.insertText', { text:'不发送' });
      assert.equal(await evaluate(byId('desktop-compose') + '.value'), sample + '\n不发送');
    } else await typeText('desktop-compose','Keep this draft local.');
    const draft = await evaluate(byId('desktop-compose') + '.value');
    await activate('desktop-manual');
    await wait('manual-directory');
    const ids = await evaluate("[...document.querySelectorAll('[data-testid^=home-manual-]')].map(button => button.dataset.testid)");
    assert.equal(new Set(ids).size,22);
    await shot(lang+'-home');
    const back = "document.querySelector('.pa24-detail-bar button')";
    const pages = (report.pages ??= {});
    for (const id of ids) {
      await activate(id);
      await waitFor(back + '?.getClientRects().length', 'open ' + id);
      const title = await evaluate("document.querySelector('.pa24-detail-bar h2').innerText");
      assert.equal(/[\u3400-\u9fff]/.test(title), lang === 'zh', title);
      pages[lang+'-'+id] = title;
      await activate('return-'+id, back);
      await waitFor('document.activeElement === ' + byId(id), 'return focus ' + id, 2500);
    }
    await activate('desktop-back');
    await wait('desktop-compose');
    assert.equal(await evaluate(byId('desktop-compose') + '.value'), draft);
  }
  const chatStart = performance.now();
  await activate('desktop-chat');
  await waitFor("quickProbe.actions.includes('robot.open') && !document.querySelector('.pa24')?.getClientRects().length", 'local conversation');
  timing.reopenedChatMs = Math.round(performance.now() - chatStart);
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
  await reach('local-composer', composer);
  await send('Input.insertText', { text: question });
  await waitFor(composer + '.innerText.includes(' + JSON.stringify(question) + ')', 'local draft');
  await press('Enter');
  const submitted = performance.now();
  await waitFor('document.body.innerText.includes(' + JSON.stringify(answer) + ')', 'scripted reply in the same chat', 30000);
  timing.localExample = { path: 'English notes re-entry, explicit keyboard send to the local test model',
    inputMs: Math.round(submitted - began), replyMs: Math.round(performance.now() - submitted), level: 3 };
  timing.firstBusinessResultMs = timing.reopenedChatMs + timing.localExample.inputMs + timing.localExample.replyMs;
  assert.ok(model.requests.some(row => JSON.stringify(row.inputs).includes(question)));
  // Real DSH Session and workspace tool. The model double only chooses the
  // tool and a short reply. Verify the tool output separately from that reply.
  const native = async (text, action, leadReply) => {
    const before = model.requests.length;
    const leadTool = { name:'pa24_workspace', input:{ action } };
    await writeFile(join(root,'model.json'), JSON.stringify({ mode:'dispatch', leadTool, leadReply }));
    await reach('local-composer', composer);
    await send('Input.insertText', { text });
    await waitFor(composer + '.innerText.includes(' + JSON.stringify(text) + ')', 'follow-up draft');
    await press('Enter');
    await waitFor('document.body.innerText.includes(' + JSON.stringify(leadReply) + ')', 'follow-up response');
    const result = model.requests.slice(before).findLast(row => row.step?.text === leadReply && row.toolResults.length);
    assert.ok(result, 'workspace tool actually ran');
    return result.toolResults.at(-1);
  };
  const status = await native('现在是不是已经配置好基础环境？', 'desktop_list', 'SQLite 工作区可用。想接入哪几个账号？');
  assert.ok(status.includes('sqlite') && status.includes('components'));
  const desktop = () => host.api('desktop', { workspaceBinding:saved.workspaceBinding });
  assert.equal((await desktop()).goalPreview, undefined);
  const scope = await native('飞书和企业微信', 'desktop_goal', '请回到工作区确认飞书和企业微信的准备范围。');
  assert.match(scope, /这样安排，可以吗/);
  const { goalPreview, items } = await desktop();
  assert.deepEqual(goalPreview.steps.map(row => row.title), ['wecom','feishu']);
  assert.equal(items.length,0);
  await shot('native-chat');
  await language('zh');
  await wait('goal-preview');
  assert.ok(await evaluate(byId('goal-preview') + ".innerText.includes('飞书和企业微信')"));
  await shot('native-return');
  await activate('goal-cancel');
  await waitFor('!' + visible('goal-preview'), 'cancelled the same request');
  assert.equal((await desktop()).goalPreview,undefined);
  assert.equal((await desktop()).items.length,0);
  report.explicitRequests = model.requests.length;
  report.requirementRequests = model.requirements.length;
  assert.equal(report.requirementRequests, 1);
  assert.equal(JSON.parse(model.requirements[0].lastUserText).text, '飞书和企业微信');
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
  assert.ok(!await evaluate(visible('install-open')));
  await state('recovery');
  await activate('recover', recover);
  const picker = "document.querySelector('#pa24-content select')";
  await waitFor('!!' + picker, 'recovery folder picker');
  const stale = await evaluate(`[...${picker}.options].some(option => option.value === ${JSON.stringify(directory)})`);
  if (stale) {
    await choose('install-folder', directory);
    const bind = "[...document.querySelectorAll('#pa24-content button')].find(b => b.textContent.includes('绑定所选工作区'))";
    await waitFor(bind + '?.disabled === false', 'selecting the original path');
    await activate('bind', bind);
    await waitFor("document.querySelector('.pa24 [role=alert]')?.textContent.includes('恢复原文件夹')", 'rejected missing folder');
    await state('missing-folder');
  }
  assert.deepEqual(await created(), []);
  assert.equal((await host.api('snapshot')).setupState, 'recovery');
  assert.deepEqual(await evaluate('quickProbe.actions'), stale ? ['workspace.bind'] : []);
  assert.equal(model.requests.length, report.explicitRequests);
  report.recovery = { staleOption: stale, created: 0 };
  assert.deepEqual(ui.errors, []);
  assert.deepEqual(report.visualFailures, [], 'First-screen controls must be visible without scrolling');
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
    await writeFile(join(output, 'report.json'), reportJson(report,clean), { mode: 0o600 });
    written = true;
    console.log(clean(JSON.stringify({ output, passed: report.passed, screens: report.screens.length, activity: report.activity })));
  } finally {
    if (ui) await ui.finish(written && report.passed);
    else process.exitCode = 1;
  }
}

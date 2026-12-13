// SQLite, real Loader, native Schedule and Chrome. Only the clock, transport
// and model are isolated. The clock crosses midnight in the plan's pinned zone.
// Usage after build: PA24_UI_HEAD=<commit> node scripts/plan-occurrence-ui.mjs <output>
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { bootHost } from '../packages/24pa/tests/helpers/host.mjs';
import { startMockLlm } from '../packages/24pa/tests/helpers/mock-llm.mjs';
import { DEFAULT_CONFIG } from '../packages/24pa/lib/config.js';
import { withRecoveredPlan } from '../packages/24pa/tests/helpers/plan-budget-wake.mjs';
import { redactString } from '../packages/24pa/scripts/secrets/redact.mjs';
import { openPanelChrome } from './ui-chrome.mjs';

if (!process.argv[2]) throw new Error('Missing output directory');
const output = resolve(process.argv[2]);
process.chdir(fileURLToPath(new URL('../packages/24pa/', import.meta.url)));
process.env.PA24_E2E_STORAGE = 'sqlite';
const root = await mkdtemp(join(tmpdir(), 'pa24-plan-history-')), workspace = join(root, 'workspace');
const clock = join(root, 'clock.json'), scriptPath = join(root, 'model.json');
const timeZone = 'Pacific/Honolulu', title = '工作日晨报', emptyTitle = '未启用的计划';
let host, model, ui, binding, passed = false;
const wait = async (read, check) => {
  for (let attempt = 0; attempt < 150; attempt++) {
    const value = await read();
    if (check(value)) return value;
    await sleep(200);
  }
  throw new Error('Timed out waiting for the scheduled task');
};
const inspect = id => host.api('plans.inspect', { id, workspaceBinding: binding });
const run = runId => host.api('skills.run', { runId, workspaceBinding: binding });
const change = (op, values) => host.api('action', { type: 'plan.change', op, workspaceBinding: binding, requestId: randomUUID(), ...values });
const setClock = utc => writeFile(clock, JSON.stringify({ offsetMs: Date.parse(utc) - Date.now() }));
try {
  await mkdir(workspace);
  await writeFile(join(workspace, 'AGENTS.md'), '# 隔离定时任务验证\n\n```json\n' + JSON.stringify({ ...DEFAULT_CONFIG, storage: 'sqlite',
    enabledWorkers: [...new Set([...DEFAULT_CONFIG.enabledWorkers, 'skill', 'digest'])] }) + '\n```\n');
  await writeFile(scriptPath, JSON.stringify({ steps: [] }));
  model = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json'), recordInputs: true });
  const launch = async previous => {
    host = await bootHost({ root: previous, env: { PA24_WORKSPACE: workspace, PA24_TRANSPORT: 'fake',
      PA24_TEST_CLOCK_FILE: clock, NODE_OPTIONS: '--import=' + resolve('tests/helpers/clock-boundary.mjs'),
      DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: model.url } });
    binding = (await host.waitUntil(value => !!value.workspaceBinding && !!value.workspace?.localSessionId)).workspaceBinding;
  };
  const at = '2026-12-17T10:00:01.000Z';
  await setClock('2026-12-17T09:59:46Z');
  await launch();
  const task = { skillId: 'builtin:digest-morning', timing: { type: 'once', at }, timeZone, delivery: { channel: 'none' } };
  const { plan } = await change('save', { title, ...task });
  const { plan: empty } = await change('save', { title: emptyTitle, ...task });
  const { fingerprint } = await host.api('plans.preview', { id: plan.id, workspaceBinding: binding });
  assert.equal((await inspect(plan.id)).triggers.total, 0);
  await change('enable', { id: plan.id, expectedRevision: plan.revision, fingerprint, confirm: true });
  const first = await wait(() => inspect(plan.id), data => data.triggers.rows.some(row => row.run_id));
  const runId = first.triggers.rows[0].run_id;
  const done = await wait(() => run(runId), data => data.run.status === 'completed' && !!data.planEvidence?.resultHash);
  assert.equal(done.run.delivery_status, 'not_requested');
  assert.ok(done.run.result.includes('晨报'));
  const original = done.planEvidence;
  assert.equal(original.triggeredAt, at);
  assert.equal(original.timeZone, timeZone);
  assert.equal(original.decision, 'accepted');
  assert.deepEqual(original.missing, []);
  assert.ok(original.decisionId && original.authorizationHash && original.messageId && original.resultHash && original.workItemId);
  const prior = host.root;
  await host.stop({ keepRoot: true });
  await setClock('2026-12-18T15:30:00Z');
  await launch(prior);
  const verify = async () => {
    const { triggers } = await inspect(plan.id);
    assert.equal(triggers.total, 1);
    assert.equal(triggers.rows[0].snapshot, undefined);
    assert.deepEqual(triggers.rows[0].evidence, original);
    assert.deepEqual((await run(runId)).planEvidence, original);
    assert.equal((await inspect(empty.id)).triggers.total, 0);
    assert.equal(model.requests.length, 0);
  };
  await verify();
  const input = join(root, 'launch.json');
  await writeFile(input, JSON.stringify({ url: host.url }), { mode: 0o600 });
  ui = await openPanelChrome([input, output], 'plan-occurrence-ui.mjs <output-directory>');
  const { waitFor, evaluate, send, viewport, shot, openPanel, openWorkView } = ui;
  const report = { head: process.env.PA24_UI_HEAD || null, browser: await ui.version(), screens: {}, states: {}, errors: ui.errors };
  const planButton = name => `[...document.querySelectorAll('.pa24-plan-main button')].find(node => node.textContent.trim() === '${name}')`;
  const select = async name => {
    await waitFor('!!' + planButton(name), name);
    await evaluate(planButton(name) + '.click()');
    await waitFor(`[...document.querySelectorAll('.pa24-manager h3')].some(node => node.textContent === '${name}') && !!document.querySelector('.pa24-occurrences')`, 'selected plan');
  };
  const press = async (key, windowsVirtualKeyCode) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode, ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) });
  };
  const open = async selector => {
    await evaluate(`document.querySelector('${selector}').focus()`);
    await press('Enter', 13);
    await waitFor(`!!document.querySelector('${selector}').parentElement.open`, selector);
  };
  const screen = async (key, selector, expected) => {
    await evaluate(`document.querySelector('${selector === '.pa24-budget' ? '.pa24-budget details[open] [role="status"]' : selector}').scrollIntoView({block:'center'})`);
    await sleep(160);
    const view = await evaluate(`(() => {
      const section = document.querySelector('${selector}'), root = document.documentElement;
      return { text: section.innerText, svg: !!section.querySelector('.pa24-badge svg'), overflow: Math.max(root.scrollWidth - root.clientWidth, section.scrollWidth - section.clientWidth) };
    })()`);
    assert.ok(view.overflow <= 0 && view.svg && expected.every(value => view.text.includes(value)), JSON.stringify(view));
    report.screens[key] = view;
    await shot(key);
  };
  for (const language of ['zh', 'en']) {
    const zh = language === 'zh';
    if (!zh) await send('Emulation.setUserAgentOverride', { userAgent: await evaluate('navigator.userAgent'), acceptLanguage: 'en-US,en;q=0.9' });
    await viewport(1440, 900, 'light');
    await openPanel();
    await openWorkView(zh ? '定时任务' : 'Scheduled tasks');
    await select(emptyTitle);
    await open('.pa24-occurrences > summary');
    await waitFor(`document.querySelector('.pa24-occurrences').innerText.includes('${zh ? '还没有到点' : 'No scheduled'}')`, 'paused task has no requests');
    await shot(language + '-empty');
    await select(title);
    await open('.pa24-occurrences > summary');
    const summary = '.pa24-occurrences .pa24-occurrence';
    await waitFor(`!!document.querySelector('${summary} button')`, 'run link');
    const views = async (name, selector, expected) => {
      for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) for (const theme of ['light', 'dark']) {
        await viewport(width, height, theme);
        await screen([language, name, width, height, theme].join('-'), selector, [timeZone, zh ? '已启动' : 'Started', expected]);
      }
    };
    await views('plan', summary, zh ? '查看本次运行与投递' : 'View this run and delivery');
    await evaluate(`document.querySelector('${summary} summary').focus()`);
    await press('Tab', 9);
    assert.equal(await evaluate(`document.activeElement === document.querySelector('${summary} button')`), true);
    await press('Enter', 13);
    const drawer = '.pa24-drawer .pa24-occurrence';
    await waitFor(`!!document.querySelector('${drawer}') && document.querySelector('.pa24-drawer').innerText.includes('${runId}')`, 'original run');
    await views('run', drawer, zh ? '结果引用的业务来源' : 'Business sources for this result');
    await open(drawer + ' summary');
    await screen(language + '-proof', drawer, [original.decisionId, original.resultHash, original.authorizationHash]);
    await evaluate("document.querySelector('#pa24-history-drawer-tab-delivery').click()");
    await waitFor(`document.querySelector('.pa24-drawer').innerText.includes('${zh ? '仅保存' : 'Saved only'}')`, 'save only');
    await shot(language + '-delivery');
    await press('Escape', 27);
    await waitFor("!document.querySelector('.pa24-drawer')", 'drawer closed');
  }
  await openWorkView('Scheduled tasks');
  // Only the isolated page's read is interrupted. Recovery uses the real RPC again.
  await evaluate(`(() => {
    const read = window.fetch;
    window.fetch = async (url, init) => {
      if (url === './api/24pa' && JSON.parse(init.body).endpoint === 'plans.inspect') {
        if (window.planFault === 'offline') throw new TypeError('Failed to fetch');
        if (window.planFault === 'error') return new Response('', {status: 503});
        if (window.planFault === 'loading') await new Promise(resolve => init.signal.addEventListener('abort', resolve, {once:true}));
      }
      return read(url, init);
    };
    window.restore = () => { window.fetch = read; };
  })()`);
  await select(emptyTitle);
  for (const [mode, expected] of [['loading', 'Reading selected plan'], ['error', 'HTTP 503'], ['offline', 'Failed to fetch']]) {
    await evaluate(`window.planFault = '${mode}'; ${planButton(mode === 'error' ? emptyTitle : title)}.click()`);
    const status = "[...document.querySelectorAll('.pa24-manager [role=status],.pa24-manager [role=alert]')].map(node => node.innerText).join(' ')";
    await waitFor(status + `.includes('${expected}')`, mode, 5000);
    report.states[mode] = await evaluate(status);
    await shot(mode);
  }
  await evaluate("window.restore(); [...document.querySelectorAll('.pa24-manager button')].find(b => b.textContent.trim() === 'Retry reading plans').click()");
  await waitFor("!!document.querySelector('.pa24-occurrences')", 'read retried');
  await open('.pa24-occurrences > summary');
  await waitFor("!!document.querySelector('.pa24-occurrence button')", 'read recovered');
  await verify();
  await withRecoveredPlan(async ({ host: recoveredHost, nativeId, ids, binding: resumed, runId: resumedRun }) => {
    ui.info.url = recoveredHost.url;
    const section = '.pa24-budget';
    for (const language of ['en', 'zh']) {
      const zh = language === 'zh', label = zh ? '模型与预算' : 'Models & budget';
      if (zh) await send('Emulation.setUserAgentOverride', { userAgent: await evaluate('navigator.userAgent'), acceptLanguage: 'zh-CN,zh;q=0.9' });
      await openPanel();
      await evaluate("document.querySelector('#pa24-tab-ops').click()");
      const entry = `[...document.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') ?? '').endsWith('${label}'))`;
      await waitFor('!!' + entry, label);
      await evaluate(entry + '.click()');
      const note = zh ? '宿主已接纳，许可还未使用' : 'The host accepted the input.';
      await waitFor(`document.querySelector('${section}')?.innerText.includes('${note}')`, 'accepted input');
      for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) for (const theme of ['light', 'dark']) {
        await viewport(width, height, theme);
        await screen([language, 'budget', width, height, theme].join('-'), section, [note, resumedRun]);
      }
      assert.equal(await evaluate(`[...document.querySelectorAll('.pa24-budget button')].some(b => /重试原许可续办|Retry the existing permit/.test(b.innerText))`), false);
    }
    assert.deepEqual(await ids(), [nativeId]);
    const usage = await recoveredHost.api('budget', { workspaceBinding: resumed });
    assert.equal(usage.releases.length, 1);
    assert.equal(usage.requests, 1);
    // Close the polling page before the temporary host shuts down.
    await send('Page.navigate', { url: 'about:blank' });
    await waitFor("location.href === 'about:blank' && document.readyState === 'complete'", 'leave recovered host');
  });
  assert.deepEqual(ui.errors, []);
  report.passed = passed = true;
  await writeFile(join(output, 'report.json'), redactString(JSON.stringify(report, null, 2)), { mode: 0o600 });
  console.log(JSON.stringify({ screens: Object.keys(report.screens).length, states: Object.keys(report.states), requests: 1, modelCalls: model.requests.length }));
} catch (error) {
  passed = false;
  if (ui) await ui.shot('failure');
  console.error(error);
} finally {
  await host?.stop();
  await model?.close();
  await rm(root, { recursive: true, force: true });
  if (ui) await ui.finish(passed);
  else process.exitCode = 1;
}

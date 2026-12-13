// Build packages/24pa first. Usage from the repository root:
// node packages/24pa/scripts/desktop-walkthrough-ui.mjs <private-output-directory> [--smoke]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { bootHost, dshBin } from '../tests/helpers/host.mjs';
import { startMockLlm } from '../tests/helpers/mock-llm.mjs';
import { journey, modelSteps } from '../tests/helpers/desktop-journey.mjs';
import { openPanelChrome } from '../../../scripts/ui-chrome.mjs';

const [, , directory, mode] = process.argv;
if (!directory || ![undefined, '--smoke'].includes(mode)) throw Error('Expected <output-directory> [--smoke]');
const output = resolve(directory);
await mkdir(output, { recursive: true });
process.env.PA24_E2E_STORAGE = 'sqlite';
const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-journey-')));
const scriptPath = join(root, 'model.json');
const hostRoot = resolve(dirname(dshBin()), '../../..');
const autoReview = join(hostRoot, 'packages/experimental/auto-review');
let interactive = false;
const model = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json'),
  beforeReply: (body, step) => { if (interactive) interactiveFixture(body, step); } });
const env = { PA24_WORKSPACE: '', PA24_TRANSPORT: 'fake', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: model.url };
const readOnly = { tool: { name: 'pa24_jobs', input: { action: 'list' } } };
const allow = { text: JSON.stringify({ risk: 'low', decision: 'allow' }) };
const deny = { text: JSON.stringify({ risk: 'medium', decision: 'deny', reason: 'Ask the owner in this isolated exercise.' }) };
const firstReply = '已回读本地交办列表。';
const fixture = steps => writeFile(scriptPath, JSON.stringify({ steps }));

// Interactive runs only recognize the documented fixture phrases. A request
// for any other tool cannot gain permission through the simulated reviewer.
function interactiveFixture(body, step) {
  const blocks = body.messages.at(-1)?.content ?? [];
  const incoming = blocks.filter(b => b.type === 'text').map(b => b.text.trim());
  const id = Object.keys(journey).find(key => incoming.includes(journey[key][0]));
  delete step.tool;
  delete step.text;
  if (id && body.tools?.some(t => t.name === 'pa24_workspace')) {
    step.tool = modelSteps(id)[0].tool;
  } else if (blocks.some(b => b.type === 'tool_result')) {
    step.text = '请核对工作区中的本次结果。';
  } else {
    let action;
    try { action = JSON.parse(incoming.at(-1)); } catch { /* An ordinary message. */ }
    if (action?.kind === 'tool-call') {
      let args;
      try { args = JSON.parse(action.arguments); } catch { /* Unknown tool request. */ }
      const known = action.name === 'pa24_workspace' && Object.values(journey)
        .some(([, input]) => isDeepStrictEqual(args, input));
      step.text = (known ? allow : deny).text;
    } else step.text = '这是隔离模型替身，请使用验收脚本中的交办原话。';
  }
}
const db = new DatabaseSync(':memory:');
const report = {
  head: process.env.PA24_UI_HEAD ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  node: process.version, sqlite: db.prepare('SELECT sqlite_version() AS version').get().version,
  plugin: JSON.parse(await readFile(new URL('../package.json', import.meta.url))).version,
  clientSha256: createHash('sha256').update(await readFile(new URL('../client.js', import.meta.url))).digest('hex'),
  autoReview: JSON.parse(await readFile(join(autoReview, 'package.json'))).version,
  model: 'scripted, loopback only', platformAccounts: 0, screens: {}, pages: {}, checks: {},
};
db.close();

let host, ui, sessionId, passed = false;
const submit = '[data-testid=desktop-send]', compose = '[data-testid=desktop-compose]';
const manual = '[data-testid=desktop-manual]', back = '[data-testid=desktop-back]';
const review = '[data-testid=desktop-review]', directoryView = '[data-testid=manual-directory]';
const node = selector => 'document.querySelector(' + JSON.stringify(selector) + ')';
const visible = selector => ui.waitFor('!!' + node(selector) + '?.getClientRects().length', selector);
const click = selector => ui.evaluate(node(selector) + '.click()');
const focus = selector => ui.evaluate(node(selector) + '.focus()');
const expectFocus = selector => ui.waitFor('document.activeElement === ' + node(selector), 'focus on ' + selector, 3000);
const keyboard = async (key, code, modifiers = 0) => {
  for (const type of ['keyDown', 'keyUp']) await ui.send('Input.dispatchKeyEvent', {
    type, key, code: key, modifiers, windowsVirtualKeyCode: code, ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}),
  });
};
const enter = (modifiers = 0) => keyboard('Enter', 13, modifiers);
const insert = text => ui.send('Input.insertText', { text });
const history = async () => {
  const { records } = await host.remote('session/events', { request: { address: { kind: 'session', sessionId }, maxMessages: 100 } });
  return records.map(row => row.event);
};

// DSH can claim a blank workspace conversation when opening New Session (#297).
// Request the 24PA session again, select Auto only in the disposable profile
// and let the desktop read that choice through its regular snapshot.
async function selectAuto() {
  const snapshot = await host.api('snapshot');
  ({ sessionId } = await host.api('action', { type: 'robot.open', workspaceBinding: snapshot.workspaceBinding }));
  assert.equal(sessionId, (await host.api('snapshot')).workspace.localSessionId);
  const selection = await host.remote('permissionPresets/set', { request: { sessionId, preset: 'auto' } });
  assert.equal(selection.currentValue, 'auto');
}

async function screenMatrix(lang, view, selector) {
  for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) {
    for (const theme of ['light', 'dark']) {
      const id = `${lang}-${view}-${width}x${height}-${theme}`;
      await ui.viewport(width, height, theme);
      await ui.send('Emulation.setEmulatedMedia', { features: [
        { name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' },
      ] });
      await ui.sleep(240);
      const screen = report.screens[id] = await ui.evaluate(`(() => {
        const main = document.querySelector('.pa24'), node = ${node(selector)};
        if (!main || !node) return { panelVisible: !!main, targetVisible: !!node };
        node.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        const box = node.getBoundingClientRect(), content = document.querySelector('#pa24-content') || main;
        return { background: getComputedStyle(main).backgroundColor,
          overflow: Math.max(document.documentElement.scrollWidth - innerWidth, main.scrollWidth - main.clientWidth, content.scrollWidth - content.clientWidth),
          focused: document.activeElement === node, text: node.getAttribute('placeholder') || node.textContent,
          visible: box.top >= main.getBoundingClientRect().top - 1 && box.bottom <= innerHeight + 1,
          icons: main.querySelectorAll('svg').length };
      })()`);
      await ui.shot(id);
      assert.ok(screen.focused && screen.visible && screen.overflow <= 1 && screen.icons, id + ' ' + JSON.stringify(screen));
      if (theme === 'dark') assert.notEqual(screen.background, report.screens[id.replace(/dark$/, 'light')].background, id);
    }
  }
}

async function walkthrough(lang) {
  const detail = '.pa24-detail-bar button', links = directoryView + ' [data-testid^=home-manual-]';
  await ui.send('Emulation.setUserAgentOverride', { userAgent: await ui.evaluate('navigator.userAgent'),
    acceptLanguage: lang === 'zh' ? 'zh-CN,zh;q=0.9' : 'en-US,en;q=0.9' });
  await ui.openPanel({ manual: false });
  await visible(compose);
  await selectAuto();
  await click('[data-testid=desktop-refresh]');
  await ui.waitFor(`${node(review)}?.textContent.includes('${lang === 'zh' ? '本会话已开启' : 'On in this session'}')`, 'session Auto mode', 6000);
  assert.equal(await ui.evaluate(`document.querySelectorAll('${compose}').length`), 1);
  assert.equal(await ui.evaluate(`document.querySelectorAll('${submit}').length`), 1);
  await focus(compose);
  const draft = '只核对本地交办列表。';
  await insert(draft);
  await ui.evaluate(`${node(compose)}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))`);
  await enter(8);
  await insert('不要外发。');
  const original = await ui.evaluate(node(compose) + '.value');
  assert.equal(original, draft + '\n不要外发。');
  if (mode !== '--smoke') await screenMatrix(lang, 'compose', compose);
  await click(manual);
  await visible(directoryView);
  const groups = await ui.evaluate(`[...document.querySelectorAll('.pa24-directory-group')].map(group => group.querySelectorAll('button').length)`);
  assert.deepEqual(groups, [9, 6, 7]);
  const ids = await ui.evaluate(`[...document.querySelectorAll('${links}')].map(button => button.dataset.testid.slice('home-manual-'.length))`);
  assert.equal(new Set(ids).size, 22);
  if (mode !== '--smoke') {
    const search = directoryView + ' input';
    await focus(search);
    await screenMatrix(lang, 'directory', search);
    for (const id of ids) {
      const selector = `[data-testid=home-manual-${id}]`;
      await focus(selector);
      await enter();
      await visible(detail);
      // Settings focuses the first editable field. Reach its return button
      // by keyboard without modifying that field.
      if (id === 'preferences' || id === 'config') {
        await ui.sleep(300);
        for (let i = 0; i < 15 && !await ui.evaluate('document.activeElement === ' + node(detail)); i++) {
          await keyboard('Tab', 9, 8);
        }
      }
      await expectFocus(detail);
      const title = await ui.evaluate(`document.querySelector('.pa24-detail-bar h2').textContent`);
      report.pages[lang + '-' + id] = title;
      assert.equal(/[\u3400-\u9fff]/.test(title), lang === 'zh', lang + ' ' + id + ' ' + title);
      await screenMatrix(lang, id, detail);
      await enter();
      await visible(directoryView);
      await expectFocus(selector);
    }
  }
  await click(back);
  await visible(compose);
  await expectFocus(compose);
  assert.equal(await ui.evaluate(node(compose) + '.value'), original);
  assert.equal(model.requests.length, 0, 'Reading a page, choosing an IME candidate and keeping a draft cannot run the model');
  report.checks[lang] = { groups, uniquePages: ids.length, draftPreserved: true, modelRequests: 0 };
}

async function checkReview() {
  await enter();
  await ui.waitFor(`document.querySelector('.pa24').textContent.includes('${firstReply}')`, 'tool-backed reply', 10_000);
  await click(review + ' summary');
  await ui.waitFor(`/工具已执行|Tool executed/.test(${node(review)}.textContent)`, 'successful receipt', 5000);
  await ui.shot('review-allow');
  const events = await history();
  assert.equal(events.filter(e => e.type === 'user/message' && e.data.source?.kind === 'user').length, 1);
  assert.equal(events.filter(e => e.type === 'tool/call' && e.data.name === 'pa24_jobs').length, 1);
  assert.equal(events.filter(e => e.type === 'tool/result' && !e.data.message.isError).length, 1);
  assert.equal(events.filter(e => e.type === 'approval/asked').length, 0);
  assert.equal(model.requests.length, 3);
  report.checks.allow = { requests: 3, executions: 1, approvals: 0 };
  await focus(compose);
  await insert('再核对一次本地列表，这次等我决定。');
  await enter();
  await ui.waitFor(`/去原会话审批|Review in session/.test(${node(review)}.textContent)`, 'approval pending', 8000);
  await ui.shot('review-pending');
  await click(review + ' button');
  await ui.waitFor(`[...document.querySelectorAll('button')].some(b => /^(拒绝|Reject)/.test(b.textContent.trim()))`, 'DSH approval card', 6000);
  await ui.shot('review-native');
  await ui.evaluate(`[...document.querySelectorAll('button')].find(b => /^(拒绝|Reject)/.test(b.textContent.trim())).click()`);
  const status = await host.remote('session/wait', { request: { sessionId, timeoutMs: 15_000, maxMessages: 1 } });
  assert.equal(status.reason, 'idle');
  const after = await history();
  const asked = after.filter(e => e.type === 'approval/asked');
  assert.equal(asked.length, 1);
  assert.equal(after.find(e => e.type === 'approval/decided' && e.data.id === asked[0].data.id)?.data.outcome, 'rejected');
  assert.equal(after.find(e => e.type === 'tool/result' && e.data.message.toolCallId === asked[0].data.callId)?.data.error?.code, 'APPROVAL_REJECTED');
  assert.equal(after.filter(e => e.type === 'tool/result' && !e.data.message.isError).length, 1);
  report.checks.reject = { requests: model.requests.length - 3, executions: 0, approvals: 1 };
  await ui.openPanel({ manual: false });
  await ui.waitFor(`/本人拒绝|Declined/.test(${node(review)}?.textContent)`, 'reconnected refusal receipt', 6000);
  await click(review + ' summary');
  await ui.shot('review-rejected');
  assert.equal(model.requests.length, 6, 'reopening must not resubmit');
}


async function checkJourney(workspaceBinding) {
  interactive = true;
  const read = () => host.api('desktop', { workspaceBinding });
  const historyTimes = state => state.items.filter(i => i.kind === 'event').map(i => i.time);
  const say = async (id, screenshot = id) => {
    const count = model.requests.length;
    const number = await ui.evaluate("document.querySelectorAll('.pa24-desk-log article[data-role=assistant]').length");
    await focus(compose);
    await insert(journey[id][0]);
    await enter();
    await ui.waitFor(`document.querySelectorAll('.pa24-desk-log article[data-role=assistant]').length > ${number}`, id + ' reply', 10_000);
    assert.equal(model.requests.length - count, 3, id);
    const events = await history();
    const receipt = events.findLast(e => e.type === 'tool/result');
    assert.equal(receipt.data.message.isError, false, id + ' ' + receipt.data.error?.code);
    await ui.sleep(200);
    await ui.shot('journey-' + screenshot);
    return read();
  };
  if (await ui.evaluate(node(review) + '.open')) await click(review + ' summary');
  const initial = await say('prepare');
  assert.deepEqual(initial.items.map(row => row.kind), ['access', 'access', 'brief', 'event', 'event', 'todo']);
  assert.deepEqual(historyTimes(initial), ['14:00', '16:00']);
  const sync = await say('sync');
  assert.deepEqual(sync.items.slice(3).map(i => i.target), ['feishu', undefined, 'feishu']);
  const paused = await say('pause');
  assert.equal(paused.items.find(i => i.target === 'wecom').paused, true);
  const pending = await say('postpone');
  await visible('[data-testid=desktop-choice]');
  assert.deepEqual(pending.items, paused.items);
  assert.deepEqual((await say('invalid')).items, paused.items);
  const moved = await say('second');
  assert.deepEqual(historyTimes(moved), ['14:00', '16:30']);
  assert.deepEqual((await say('undo')).items, paused.items);
  await click(manual);
  await visible('[data-testid=desktop-redo]');
  await click('[data-testid=desktop-redo]');
  await ui.waitFor(`${node('[data-testid=desktop-redo]')}.disabled`, 'manual redo', 4000);
  await ui.sleep(250);
  assert.deepEqual((await read()).items, moved.items);
  await ui.shot('journey-manual-redo');
  const agenda = '[data-testid=home-manual-agenda]';
  const event = '[data-testid=desktop-item-event]';
  const count = model.requests.length;
  await click(agenda);
  await visible(event);
  await ui.evaluate(`[...${node(event)}.querySelectorAll('button')].find(b => b.textContent === '微调').click()`);
  const title = event + ' input[type=text]';
  await visible(title);
  await focus(title);
  await ui.evaluate(`((field) => field.setSelectionRange(field.value.length, field.value.length))(${node(title)})`);
  await insert('（评审）');
  await click(event + ' button[type=submit]');
  await ui.waitFor(`${node(event + ' strong')}.textContent.includes('产品讨论（评审）')`, 'saved title');
  const edited = await read();
  assert.equal(edited.items.find(row => row.id === moved.items[3].id).title, '产品讨论（评审）');
  await click('.pa24-detail-bar button');
  await expectFocus(agenda);
  await click('[data-testid=home-manual-activity]');
  const journal = '[data-testid=desktop-history]';
  await visible(journal);
  await click(journal + ' summary');
  for (const marker of ['手动调整', '一句话交办', '重做', '产品讨论（评审）']) {
    await ui.waitFor(`${node(journal)}.textContent.includes('${marker}')`, marker, 3000);
  }
  await ui.shot('journey-history');
  assert.equal(model.requests.length, count);
  await click(back);
  await visible(compose);
  assert.deepEqual((await say('undo', 'undo-manual-edit')).items, moved.items);
  assert.equal((await say('another')).items.filter(i => i.kind === 'todo').length, 2);
  assert.equal((await say('bothTodos')).choice.options.length, 2);
  const final = await say('secondTodo');
  assert.deepEqual(final.items.filter(i => i.kind === 'todo').map(i => i.time), ['12:00', '17:30']);
  assert.equal(final.items.some(i => i.workId || i.planId), false);
  assert.equal((await host.api('snapshot')).outbox.length, 0);
  report.checks.journey = { items: initial.items.length, secondMeeting: historyTimes(moved)[1],
    manualRedo: true, manualEditInHistory: true, chatUndidManualEdit: true, invalidChoicePreserved: true,
    localDrafts: final.items.length, externalWrites: 0 };
}

try {
  await fixture([readOnly, allow, { text: firstReply }, readOnly, deny, { text: '本次请求被拒绝，未执行。' }]);
  // DSH watches local plugin files. Pin this walk to one build instead of
  // hot-reloading the browser when a parallel build touches the checkout.
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
  const packageSpec = join(root, 'plugin');
  for (const file of ['package.json', ...pkg.files]) {
    await cp(new URL('../' + file, import.meta.url), join(packageSpec, file), { recursive: true });
  }
  await symlink(await realpath(new URL('../node_modules', import.meta.url)), join(packageSpec, 'node_modules'), 'junction');
  host = await bootHost({ root, env, packageSpec, extraPlugins: [autoReview] });
  const initial = await host.waitUntil(s => !!s.readiness.startedAt);
  const bound = await host.api('action', { type: 'workspace.start', setupToken: initial.setupToken });
  assert.equal(bound.workspace.config.storage, 'sqlite');
  const catalog = await host.remote('permissionPresets/catalog', {});
  assert.ok(catalog.options.some(option => option.value === 'auto'));
  const launch = join(root, 'launch.json');
  await writeFile(launch, JSON.stringify({ url: host.url }), { mode: 0o600 });
  ui = await openPanelChrome([launch, output], 'desktop-walkthrough-ui.mjs <output-directory>');
  report.browser = await ui.version();
  await ui.viewport(1440, 900, 'light');
  if (mode !== '--smoke') await walkthrough('en');
  await walkthrough('zh');
  await checkReview();
  await checkJourney(bound.workspaceBinding);
  report.errors = ui.errors;
  assert.deepEqual(ui.errors, []);
  passed = true;
} catch (error) {
  console.error(error.message);
  await ui?.shot('failure').catch(() => {});
  process.exitCode = 1;
} finally {
  if (ui) {
    report.passed = passed;
    report.errors = ui.errors;
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ passed, pages: Object.keys(report.pages).length, screens: Object.keys(report.screens).length, checks: report.checks }));
  }
  await host?.stop({ keepRoot: true });
  await model.close();
  await rm(root, { recursive: true, force: true });
  await ui?.finish(passed);
}

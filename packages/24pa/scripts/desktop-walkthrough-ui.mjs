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
import { journey as chineseJourney } from '../tests/helpers/desktop-journey.mjs';
import { openPanelChrome } from '../../../scripts/ui-chrome.mjs';

const [, , directory, mode] = process.argv;
if (!directory || ![undefined, '--smoke'].includes(mode)) throw Error('Expected <output-directory> [--smoke]');
const output = resolve(directory);
await mkdir(output, { recursive: true });
process.env.PA24_E2E_STORAGE = 'sqlite';
const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-journey-')));
const hostRoot = resolve(dirname(dshBin()), '../../..');
const autoReview = join(hostRoot, 'packages/experimental/auto-review');
// Both runs start in fresh DSH profiles, each with its own SQLite database.
// The same intent must work with English spans, references and UI labels.
const englishJourney = {
  prepare: ['Connect Feishu and WeCom. Send me a morning brief in Feishu at 08:00 on weekdays. Schedule Product discussion tomorrow from 14:00 to 14:30 and Editorial meeting from 16:00 to 16:30. Add a todo to Prepare outline by noon.', {
    action: 'desktop_prepare', drafts: [
      { kind: 'access', target: 'feishu', quote: 'Feishu' },
      { kind: 'access', target: 'wecom', quote: 'WeCom' },
      { kind: 'brief', time: '08:00', repeat: 'weekdays', target: 'feishu', quote: 'Send me a morning brief in Feishu at 08:00 on weekdays' },
      { kind: 'event', title: 'Product discussion', day: 'tomorrow', time: '14:00', end: '14:30', quote: 'Product discussion tomorrow from 14:00 to 14:30' },
      { kind: 'event', title: 'Editorial meeting', time: '16:00', end: '16:30', quote: 'Editorial meeting from 16:00 to 16:30' },
      { kind: 'todo', title: 'Prepare outline', time: '12:00', quote: 'Prepare outline by noon' },
    ],
  }],
  sync: ['Sync Product discussion and Prepare outline to Feishu', chineseJourney.sync[1]],
  pause: ['Skip WeCom for now', chineseJourney.pause[1]],
  postpone: ['Delay the meeting by half an hour', chineseJourney.postpone[1]],
  invalid: ['The third meeting', chineseJourney.invalid[1]],
  second: ['The second meeting', chineseJourney.second[1]],
  undo: ['Undo', chineseJourney.undo[1]],
  another: ['Add a todo for tomorrow to Organize feedback by 17:00', { action: 'desktop_prepare', drafts: [
    { kind: 'todo', title: 'Organize feedback', day: 'tomorrow', time: '17:00', quote: 'tomorrow to Organize feedback by 17:00' },
  ] }],
  bothTodos: ['Delay the task by half an hour', chineseJourney.bothTodos[1]],
  secondTodo: ['The second task', chineseJourney.secondTodo[1]],
};
const readOnly = { tool: { name: 'pa24_jobs', input: { action: 'list' } } };
const allow = { text: JSON.stringify({ risk: 'low', decision: 'allow' }) };
const deny = { text: JSON.stringify({ risk: 'medium', decision: 'deny', reason: 'Ask the owner in this isolated exercise.' }) };
// Interactive runs only recognize the documented fixture phrases. A request
// for any other tool cannot gain permission through the simulated reviewer.
function interactiveFixture(body, step, journey, L) {
  const blocks = body.messages.at(-1)?.content ?? [];
  const incoming = blocks.filter(b => b.type === 'text').map(b => b.text.trim());
  const id = Object.keys(journey).find(key => incoming.includes(journey[key][0]));
  delete step.tool;
  delete step.text;
  if (id && body.tools?.some(t => t.name === 'pa24_workspace')) {
    step.tool = { name: 'pa24_workspace', input: journey[id][1] };
  } else if (blocks.some(b => b.type === 'tool_result')) {
    step.text = L('请核对工作区中的本次结果。', 'Check this result in the workspace.');
  } else {
    let action;
    try { action = JSON.parse(incoming.at(-1)); } catch { /* An ordinary message. */ }
    if (action?.kind === 'tool-call') {
      let args;
      try { args = JSON.parse(action.arguments); } catch { /* Unknown tool request. */ }
      const known = action.name === 'pa24_workspace' && Object.values(journey)
        .some(([, input]) => isDeepStrictEqual(args, input));
      step.text = (known ? allow : deny).text;
    } else step.text = L('这是隔离模型替身，请使用验收脚本中的交办原话。', 'Please use a test fixture.');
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

let host, model, ui, sessionId, passed = false;
const submit = '[data-testid=desktop-send]', compose = '[data-testid=desktop-compose]';
const manual = '[data-testid=desktop-manual]', back = '[data-testid=desktop-back]';
const review = '[data-testid=desktop-review]', directoryView = '[data-testid=manual-directory]';
const node = selector => 'document.querySelector(' + JSON.stringify(selector) + ')';
const visible = selector => ui.waitFor('!!' + node(selector) + '?.getClientRects().length', selector);
const click = selector => ui.evaluate(node(selector) + '.click()');
const focus = selector => ui.evaluate(node(selector) + '.focus()');
const expectFocus = selector => ui.waitFor('document.activeElement === ' + node(selector), 'focus on ' + selector, 3000);
const waitText = (selector, text, ms = 6000) =>
  ui.waitFor(`${node(selector)}?.textContent.includes(${JSON.stringify(text)})`, text, ms);
const shot = async (lang, id, selector) => {
  await ui.shot(lang === 'en' ? 'en-' + id : id);
  if (lang === 'en' && selector) {
    const content = await ui.evaluate(node(selector) + '.innerText');
    assert.doesNotMatch(content, /[\u3400-\u9fff]/, id + ' contains unexpected Chinese labels');
  }
};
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

async function walkthrough(lang, L) {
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
  const draft = L('只核对本地交办列表。', 'Check my local jobs only.');
  const instruction = L('不要外发。', 'Do not send anything.');
  await insert(draft);
  await ui.evaluate(`${node(compose)}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))`);
  await enter(8);
  await insert(instruction);
  const original = await ui.evaluate(node(compose) + '.value');
  assert.equal(original, draft + '\n' + instruction);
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

async function checkReview(lang, L, firstReply) {
  await enter();
  await waitText('.pa24-desk-log', firstReply, 10_000);
  await click(review + ' summary');
  await waitText(review, L('已安装 · 当前可用 · 会话已选择自动审查', 'Installed · Available · Session uses Auto'));
  const executed = L('工具已执行', 'Tool executed');
  await waitText(review, executed);
  await shot(lang, 'review-allow', review);
  const events = await history();
  assert.equal(events.filter(e => e.type === 'user/message' && e.data.source?.kind === 'user').length, 1);
  assert.equal(events.filter(e => e.type === 'tool/call' && e.data.name === 'pa24_jobs').length, 1);
  assert.equal(events.filter(e => e.type === 'tool/result' && !e.data.message.isError).length, 1);
  assert.equal(events.filter(e => e.type === 'approval/asked').length, 0);
  assert.equal(model.requirements.length, 1);
  assert.equal(model.requests.length, 4);
  report.checks[lang].allow = { requests: 4, executions: 1, approvals: 0, receipt: executed };
  await focus(compose);
  await insert(L('再核对一次本地列表，这次等我决定。', 'Check again and wait for my decision.'));
  await enter();
  await waitText(review, L('去原会话审批', 'Review in session'), 8000);
  await waitText(review, L('等你决定，尚未执行', 'Awaiting your decision'));
  await shot(lang, 'review-pending', review);
  await click(review + ' button');
  const reject = `[...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('${L('拒绝', 'Reject')}'))`;
  await ui.waitFor('!!' + reject, 'DSH approval card', 6000);
  await shot(lang, 'review-native');
  await ui.evaluate(reject + '.click()');
  const status = await host.remote('session/wait', { request: { sessionId, timeoutMs: 15_000, maxMessages: 1 } });
  assert.equal(status.reason, 'idle');
  const after = await history();
  const asked = after.filter(e => e.type === 'approval/asked');
  assert.equal(asked.length, 1);
  assert.equal(after.find(e => e.type === 'approval/decided' && e.data.id === asked[0].data.id)?.data.outcome, 'rejected');
  assert.equal(after.find(e => e.type === 'tool/result' && e.data.message.toolCallId === asked[0].data.callId)?.data.error?.code, 'APPROVAL_REJECTED');
  assert.equal(after.filter(e => e.type === 'tool/result' && !e.data.message.isError).length, 1);
  await ui.openPanel({ manual: false });
  const refused = L('本人拒绝，未执行', 'Declined, not executed');
  await waitText(review, refused);
  await click(review + ' summary');
  await shot(lang, 'review-rejected', review);
  report.checks[lang].reject = { requests: model.requests.length - 4, executions: 0, approvals: 1, receipt: refused };
  assert.equal(model.requirements.length, 2);
  assert.equal(model.requests.length, 8, 'reopening must not resubmit');
}


async function checkJourney(lang, L, journey, workspaceBinding) {
  const read = () => host.api('desktop', { workspaceBinding });
  const rounds = [];
  const historyTimes = state => state.items.filter(i => i.kind === 'event').map(i => i.time);
  const say = async (id, screenshot = id) => {
    const count = model.requests.length;
    const number = await ui.evaluate("document.querySelectorAll('.pa24-desk-log article[data-role=assistant]').length");
    await focus(compose);
    await insert(journey[id][0]);
    const started = performance.now();
    await enter();
    if (id === 'prepare') {
      await visible('[data-testid=goal-preview]');
      // The panel can already display the tool's proposal while the session
      // is still writing its reply. Count requests after the turn finishes.
      const status = await host.remote('session/wait', { request: { sessionId, timeoutMs:15_000, maxMessages:1 } });
      assert.equal(status.reason, 'idle');
    } else await ui.waitFor(`document.querySelectorAll('.pa24-desk-log article[data-role=assistant]').length > ${number}`, id + ' reply', 10_000);
    rounds.push({ step: screenshot, replyMs: Math.round(performance.now() - started) });
    const requests = model.requests.slice(count);
    assert.equal(requests.filter(row => !row.requirement).length, 3, id);
    assert.equal(requests.filter(row => row.requirement).length, journey[id][1].action === 'desktop_prepare' ? 2 : 1, id);
    const events = await history();
    const receipt = events.findLast(e => e.type === 'tool/result');
    assert.equal(receipt.data.message.isError, false, id + ' ' + receipt.data.error?.code);
    await ui.sleep(200);
    await shot(lang, 'journey-' + screenshot, '.pa24-desk');
    return read();
  };
  if (await ui.evaluate(node(review) + '.open')) await click(review + ' summary');
  const preview = await say('prepare');
  assert.deepEqual(preview.items, []);
  assert.equal(preview.goalPreview.steps.length, 6);
  await click('[data-testid=goal-commit]');
  await visible(compose);
  const initial = await read();
  assert.deepEqual(initial.items, preview.goalPreview.steps);
  assert.deepEqual(initial.items.map(row => row.kind), ['access', 'access', 'brief', 'event', 'event', 'todo']);
  assert.deepEqual(historyTimes(initial), ['14:00', '16:00']);
  assert.deepEqual(initial.items.slice(0, 3).map(row => row.target), ['feishu', 'wecom', 'feishu']);
  assert.equal(initial.items[2].time, '08:00');
  assert.equal(initial.items[2].repeat, 'weekdays');
  assert.equal(initial.items[5].time, '12:00');
  await waitText('[data-testid=desktop-item-brief] strong', L('工作晨报', 'Morning brief'));
  const sync = await say('sync');
  assert.deepEqual(sync.items.slice(3).map(i => i.target), ['feishu', undefined, 'feishu']);
  const paused = await say('pause');
  assert.equal(paused.items.find(i => i.target === 'wecom').paused, true);
  const pending = await say('postpone');
  await visible('[data-testid=desktop-choice]');
  await waitText('[data-testid=desktop-choice]', L('你指的是哪一项？', 'Which one did you mean?'));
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
  await shot(lang, 'journey-manual-redo');
  const agenda = '[data-testid=home-manual-agenda]';
  const event = '[data-testid=desktop-item-event]';
  const count = model.requests.length;
  await click(agenda);
  await visible(event);
  await ui.evaluate(`[...${node(event)}.querySelectorAll('button')].find(b => b.textContent === '${L('微调', 'Edit')}').click()`);
  const title = event + ' input[type=text]';
  await visible(title);
  await focus(title);
  await ui.evaluate(`((field) => field.setSelectionRange(field.value.length, field.value.length))(${node(title)})`);
  const suffix = L('（评审）', ' (review)');
  const editedTitle = moved.items[3].title + suffix;
  await insert(suffix);
  await click(event + ' button[type=submit]');
  await waitText(event + ' strong', editedTitle);
  const edited = await read();
  assert.equal(edited.items.find(row => row.id === moved.items[3].id).title, editedTitle);
  await click('.pa24-detail-bar button');
  await expectFocus(agenda);
  await click('[data-testid=home-manual-activity]');
  const journal = '[data-testid=desktop-history]';
  await visible(journal);
  await click(journal + ' summary');
  for (const marker of [L('手动调整', 'Manual change'), L('一句话交办', 'Conversation'), L('重做', 'Redo'), editedTitle]) {
    await waitText(journal, marker);
  }
  await shot(lang, 'journey-history', journal);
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
  report.checks[lang].journey = { items: initial.items.length, brief: initial.items[2].time, secondMeeting: historyTimes(moved)[1],
    manualRedo: true, manualEditInHistory: true, chatUndidManualEdit: true, invalidChoicePreserved: true,
    localDrafts: final.items.length, externalWrites: 0, rounds };
}

try {
  // DSH watches local plugin files. Pin this walk to one build instead of
  // hot-reloading the browser when a parallel build touches the checkout.
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
  const packageSpec = join(root, 'plugin');
  for (const file of ['package.json', ...pkg.files]) {
    await cp(new URL('../' + file, import.meta.url), join(packageSpec, file), { recursive: true });
  }
  await symlink(await realpath(new URL('../node_modules', import.meta.url)), join(packageSpec, 'node_modules'), 'junction');
  for (const lang of ['en', 'zh']) {
    const profile = join(root, lang);
    await mkdir(profile);
    const L = (zh, en) => lang === 'en' ? en : zh;
    const journey = L(chineseJourney, englishJourney);
    const firstReply = L('已回读本地交办列表。', 'I checked your local jobs.');
    const scriptPath = join(profile, 'model.json');
    const steps = [readOnly, allow, { text: firstReply }, readOnly, deny, { text: L('本次请求被拒绝，未执行。', 'Declined. Nothing was executed.') }];
    await writeFile(scriptPath, JSON.stringify({ steps }));
    let interactive = false;
    model = await startMockLlm({ scriptPath, logPath: join(profile, 'requests.json'),
      beforeReply: (body, step) => { if (interactive) interactiveFixture(body, step, journey, L); } });
    const env = { PA24_WORKSPACE: '', PA24_TRANSPORT: 'fake', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: model.url };
    host = await bootHost({ root: profile, env, packageSpec, extraPlugins: [autoReview] });
    const initial = await host.waitUntil(s => !!s.readiness.startedAt);
    const bound = await host.api('action', { type: 'workspace.start', setupToken: initial.setupToken });
    assert.equal(bound.workspace.config.storage, 'sqlite');
    const catalog = await host.remote('permissionPresets/catalog', {});
    assert.ok(catalog.options.some(option => option.value === 'auto'));
    if (!ui) {
      const launch = join(root, 'launch.json');
      await writeFile(launch, JSON.stringify({ url: host.url }), { mode: 0o600 });
      ui = await openPanelChrome([launch, output], 'desktop-walkthrough-ui.mjs <output-directory>');
      report.browser = await ui.version();
    } else ui.info.url = host.url;
    await ui.viewport(1440, 900, 'light');
    await walkthrough(lang, L);
    await checkReview(lang, L, firstReply);
    interactive = true;
    await checkJourney(lang, L, journey, bound.workspaceBinding);
    await ui.send('Page.navigate', { url: 'about:blank' });
    await ui.waitFor('location.href === "about:blank"', 'closing profile');
    await host.stop({ keepRoot: true });
    host = null;
    await model.close();
    model = null;
  }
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
  await model?.close();
  await rm(root, { recursive: true, force: true });
  await ui?.finish(passed);
}

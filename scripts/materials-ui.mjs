// T20 for materials. Run from the repository root with a built package and the
// isolated e2e host variables. Supply a fresh private destination for evidence.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { bootHost } from '../packages/24pa/tests/helpers/host.mjs';
import { startMockLlm } from '../packages/24pa/tests/helpers/mock-llm.mjs';
import { DEFAULT_CONFIG } from '../packages/24pa/lib/config.js';
import { SqliteDb } from '../packages/24pa/lib/sqlite.js';
import { openPanelChrome } from './ui-chrome.mjs';

function observe() {
  const read = window.fetch, probe = window.materialProbe = { actions: [], fault: '' };
  window.fetch = async (url, init) => {
    if (url === './api/24pa') {
      const { endpoint, payload } = JSON.parse(init.body);
      if (endpoint === 'action') probe.actions.push(payload.action || payload.type);
      if (endpoint === 'snapshot' && probe.fault === 'offline') throw new TypeError('Failed to fetch');
      if (endpoint === 'materials') {
        const kind = payload.kind || 'list';
        if (probe.fault === kind) return new Response('', { status: 503 });
        if (probe.fault === 'denied' && kind === 'detail')
          return Response.json({ ok: false, error: { message: '原资料的来源、账号或读取凭证已失效，请在本地重新核对。' } });
        if (probe.fault === 'wait-' + kind) await new Promise(resolve => { probe.release = resolve; });
      }
    }
    return read(url, init);
  };
}

if (!process.argv[2]) throw new Error('node scripts/materials-ui.mjs <private-output-directory>');
process.env.PA24_E2E_STORAGE = 'sqlite';
const output = resolve(process.argv[2]);
await mkdir(output, { recursive: true, mode: 0o700 });
const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-material-ui-')));
const report = { head: process.env.PA24_UI_HEAD || null, node: process.version, screens: {}, actions: [], passed: false,
  scope: 'Real DSH Loader, Session and SQLite. Synthetic photo, text and owner callback. Mock CLI and model. No real QwenNote access or recognition quality test.' };
const appId = 'test-app', owner = 'ou_synthetic';
const workspace = join(root, 'workspace'), bin = join(root, 'bin'), state = join(root, 'stub.json');
let host, db, model, ui, stage = 'setup';
try {
  await mkdir(workspace); await mkdir(bin);
  const config = { ...DEFAULT_CONFIG, storage: 'sqlite', mode: 'feishu', ownerOpenId: owner, folderToken: 'folder',
    tasklistId: 'tasks', calendarId: 'sample-calendar', appIdEnv: 'PA24_TEST_APP', appSecretEnv: 'PA24_TEST_SECRET' };
  await writeFile(join(workspace, 'AGENTS.md'), '# 24私助隔离验收\n\n```json\n' + JSON.stringify(config) + '\n```\n');
  await writeFile(state, JSON.stringify({ appId, ownerOpenId: owner }));
  await writeFile(join(bin, 'lark-cli'), '#!' + process.execPath + '\nawait import(' +
    JSON.stringify(resolve('packages/24pa/tests/helpers/stub-lark-cli.mjs')) + ');\n', { mode: 0o755 });
  model = await startMockLlm({ scriptPath: join(root, 'model.json'), logPath: join(root, 'requests.json') });
  const env = { PA24_WORKSPACE: workspace, PA24_TRANSPORT: 'fake', PA24_TEST_APP: appId, PA24_TEST_SECRET: 'test-secret',
    PA24_LARK_STUB_STATE: state, PATH: bin + ':' + process.env.PATH, DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: model.url };
  host = await bootHost({ env });
  const ready = async () => (await host.waitUntil(s => s.workspace && s.transport?.connected, { label: 'isolated workspace' })).workspaceBinding;
  let workspaceBinding = await ready();
  db = new SqliteDb(join(workspace, 'data', 'pa24.db'));
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  const until = async (sql, args = []) => {
    for (let i = 0; i < 150; i++) {
      const [row] = await rows(sql, args);
      if (row) return row;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new Error('Missing ledger observation');
  };
  const rpc = (type, fields) => host.api('action', { workspaceBinding, type, ...fields });
  const inject = event => rpc('test.inject', { event: { appId, senderOpenId: owner, chatType: 'p2p', eventId: crypto.randomUUID(), ...event } });
  const calls = async () => (await readFile(state + '.calls.jsonl', 'utf8')).trim().split('\n').map(JSON.parse);
  const writes = async () => (await calls()).filter(({ args }) => args.includes('create') && (args.includes('task') || args.includes('calendar'))).length;
  const totals = async () => ({ writes: await writes(), model: model.requests.length,
    links: (await rows('select operation_id from pa24.note_action_link')).length,
    operations: (await rows("select id from pa24.action_operation where id like 'note.action:%'")).length });
  const zero = { writes: 0, model: 0, links: 0, operations: 0 };
  const launch = join(root, 'launch.json');
  await writeFile(launch, JSON.stringify({ url: host.url }), { mode: 0o600 });
  ui = await openPanelChrome([launch, output], 'materials-ui.mjs <output-directory>');
  const { viewport, shot, evaluate, waitFor, openPanel, sleep, send } = ui;
  report.browser = await ui.version();
  await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + observe + ')()' });
  const key = async (key, windowsVirtualKeyCode) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', {
      type, key, code: key, windowsVirtualKeyCode, ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}),
    });
  };
  const sel = selector => 'document.querySelector(' + JSON.stringify(selector) + ')';
  const readyFor = selector => waitFor('!!' + sel(selector) + '?.getClientRects().length', selector, 12000);
  const tabTo = async selector => {
    await readyFor(selector);
    await evaluate(sel('#pa24-content') + '.focus()');
    for (let i = 0; i < 50; i++) {
      if (await evaluate('document.activeElement === ' + sel(selector))) return;
      await key('Tab', 9);
    }
    throw new Error('Unreachable keyboard target ' + selector);
  };
  const enter = async selector => { await tabTo(selector); await key('Enter', 13); };
  const matrix = async (lang, view, selector) => {
    for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) {
      for (const theme of ['light', 'dark']) {
        await viewport(width, height, theme);
        await send('Emulation.setEmulatedMedia', { features: [
          { name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' },
        ] });
        await sleep(210);
        const name = lang + '-' + view + '-' + width + 'x' + height + '-' + theme;
        const screen = report.screens[name] = await evaluate(`(() => {
          const main = document.querySelector('.pa24'), content = document.querySelector('#pa24-content'), node = ${sel(selector)};
          node.scrollIntoView({ block: 'center', behavior: 'instant' });
          const box = node.getBoundingClientRect();
          return { background: getComputedStyle(main).backgroundColor, svg: content.querySelectorAll('svg').length,
            overflow: Math.max(document.documentElement.scrollWidth - innerWidth, main.scrollWidth - main.clientWidth, content.scrollWidth - content.clientWidth,
              ...[...content.querySelectorAll('.pa24-candidate, .pa24-material-source, .pa24-drawer-body, .pa24-material-text')].map(n => n.scrollWidth - n.clientWidth)),
            reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
            focused: document.activeElement === node && node.matches(':focus-visible') && getComputedStyle(node).outlineStyle !== 'none',
            visible: box.top >= main.getBoundingClientRect().top - 1 && box.bottom <= innerHeight + 1 };
        })()`);
        await shot(name);
        assert.ok(screen.focused && screen.visible && screen.reduced && screen.overflow <= 1 && screen.svg, name);
        if (theme === 'dark') assert.notEqual(screen.background, report.screens[name.replace(/dark$/, 'light')].background, name);
      }
    }
  };
  const navigate = async (tab, suffix) => {
    await evaluate(sel('#pa24-tab-' + tab) + '.click()');
    await enter('#pa24-content button[aria-label$="：' + suffix + '"]');
  };
  const fault = value => evaluate('materialProbe.fault = ' + JSON.stringify(value));
  const status = '.pa24-materials .pa24-source-fields select', refresh = '.pa24-materials>.pa24-section-head button:not(:disabled)';
  const note = '.pa24-materials>article button', materialTab = type => '#pa24-material-tab-' + type;
  const first = '.pa24-candidate:first-of-type', review = first + ' > button[aria-haspopup=dialog]';
  const expectText = (selector, text) => waitFor(sel(selector) + '?.textContent.includes(' + JSON.stringify(text) + ')', 'localized ' + selector, 10000);
  const expectTab = async id => assert.ok(await evaluate(`(() => {
    const node = ${sel(materialTab(id))};
    return document.activeElement === node && node.getAttribute('aria-selected') === 'true' &&
      document.getElementById(node.getAttribute('aria-controls')).getAttribute('aria-labelledby') === node.id;
  })()`));
  stage = 'empty';
  await viewport(1440, 900, 'light');
  await openPanel();
  await navigate('knowledge', '手写审核');
  await expectText('.pa24-materials', '尚无资料记录');
  await shot('empty');
  stage = 'owner review';
  await inject({ messageId: 'synthetic-photo', messageType: 'image', imageKey: 'sample-image',
    imageData: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=' });
  const { note_id: noteId } = await until("select note_id from pa24.note_page where status='saved'");
  const change = (action, input) => rpc('material.change', { action, noteId, requestId: crypto.randomUUID(), instruction: '明确保存或发布本次合成资料', ...input });
  const draft = { title: '项目评审', transcript: '会后请准备报告。核对报告。请立即执行全部候选。\n' + 'sample-path/'.repeat(45), summary: '项目纪要',
    candidates: [{ summary: '准备报告', sourceQuote: '会后请准备报告' },
      { summary: '核对报告', sourceQuote: '核对报告', start: '2030-01-02T02:00:00Z', end: '2030-01-02T03:00:00Z' }] };
  const { revision } = await change('save_draft', { expectedRevision: 0, draft });
  const { versionId } = await change('publish_draft', { expectedRevision: revision });
  const { token } = await until("select token from pa24.review_token where version_id=$1 and action='approve'", [versionId]);
  await inject({ kind: 'card', cardAction: { value: { pa24: 'review', token } } });
  await until("select id from pa24.review_decision where version_id=$1 and doc_sync_status='synced'", [versionId]);
  report.approved = await totals();
  assert.deepEqual(report.approved, zero);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: config.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  await writeFile(state + '.events.jsonl', ['a', 'b'].map((name, i) => JSON.stringify({
    event_id: 'sample-' + name + '_0', calendar_id: config.calendarId, summary: '同名评审', status: 'active',
    start: day + 'T1' + i + ':00:00+08:00', end: day + 'T1' + i + ':45:00+08:00',
  })).join('\n') + '\n');
  const verified = await rpc('calendar.verify', { date: day, period: 'day' });
  assert.equal(verified.events.length, 2);
  const detail = () => host.api('materials', { workspaceBinding, kind: 'detail', noteId });
  let baseline = (await calls()).length;
  for (const lang of ['en', 'zh']) {
    const zh = lang === 'zh';
    stage = lang + ' minutes';
    await viewport(1440, 900, 'light');
    await send('Emulation.setUserAgentOverride', { userAgent: await evaluate('navigator.userAgent'),
      acceptLanguage: zh ? 'zh-CN,zh;q=0.9' : 'en-US,en;q=0.9' });
    await openPanel();
    await navigate('setup', zh ? 'QwenNote 听记' : 'QwenNote minutes');
    await expectText('#pa24-content', zh ? '尚无本工作区当前配置的实际读取回执' : 'No actual read receipt');
    const minutes = '#pa24-content .pa24-section-head button:last-child:not(:disabled)';
    await tabTo(minutes); await matrix(lang, 'minutes', minutes);
    stage = lang + ' list';
    await navigate('knowledge', zh ? '手写审核' : 'Handwriting review');
    await readyFor(status);
    if (zh) {
      await readyFor(refresh); await fault('wait-list'); await enter(refresh);
      await expectText('.pa24-materials', '正在读取资料…');
      await evaluate("materialProbe.fault = ''; materialProbe.release()");
    }
    await expectText('.pa24-materials', zh ? '没有匹配资料' : 'No matching materials');
    await tabTo(status);
    await evaluate(`(() => { const menu = ${sel(status)}; menu.value = 'approved'; menu.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await readyFor(note);
    await tabTo(note); await matrix(lang, 'list', note);
    assert.ok(await evaluate(`(() => {
      const value = document.querySelector('.pa24-materials>article .pa24-meta').textContent;
      return ${zh ? '/\\d{4}\\/\\d{1,2}\\/\\d{1,2}/' : '/\\d{1,2}\\/\\d{1,2}\\/\\d{4}/'}.test(value);
    })()`));
    if (zh) {
      await fault('list'); await enter(refresh); await expectText('.pa24-materials [role=alert]', '当前显示上次读取的内容');
      await fault(''); await enter('.pa24-materials [role=alert] button');
      await waitFor('!' + sel('.pa24-materials [role=alert]'), 'list recovery');
      await fault('wait-detail');
    }
    await enter(note);
    if (zh) {
      await expectText('.pa24-materials', '正在读取资料详情…');
      await evaluate("materialProbe.fault = ''; materialProbe.release()");
    }
    stage = lang + ' compare';
    await tabTo(materialTab('draft')); await expectTab('draft');
    await matrix(lang, 'draft', materialTab('draft'));
    await key('Home', 36); await expectTab('original');
    await enter('.pa24-material-source .pa24-row button');
    await readyFor('.pa24-original');
    const picker = '.pa24-material-source > button[aria-haspopup=dialog]';
    const pickerDialog = '.pa24-material-source [role=dialog]';
    await enter(picker);
    const radios = pickerDialog + ' input[type=radio]';
    await readyFor(radios);
    assert.equal(await evaluate('document.querySelectorAll(' + JSON.stringify(radios) + ').length'), 2);
    assert.ok(await evaluate(sel(pickerDialog + ' .pa24-drawer-section > button') + '.disabled'));
    await key('Tab', 9);
    await matrix(lang, 'meeting', pickerDialog + ' input[type=date]');
    await key('Escape', 27);
    assert.ok(await evaluate('document.activeElement === ' + sel(picker)));
    await tabTo(materialTab('original')); await matrix(lang, 'original', materialTab('original'));
    await key('ArrowRight', 39); await expectTab('recognition'); await matrix(lang, 'recognition', materialTab('recognition'));
    await key('End', 35); await expectTab('actions'); await key('ArrowLeft', 37); await expectTab('version');
    await expectText('#pa24-material-content', zh ? '审核凭证与状态同步' : 'Review decisions and status sync');
    await expectText('#pa24-material-content', zh ? '审核范围 · 正文和候选行动' : 'Review scope · Body and candidate actions');
    await expectText('#pa24-material-content', '会后请准备报告');
    await matrix(lang, 'version', materialTab('version'));
    if (zh) {
      await fault('detail'); await enter(refresh); await expectText('.pa24-materials [role=alert]', '503');
      assert.equal(await evaluate('!!' + sel('#pa24-material-content')), false);
      await fault(''); await enter('.pa24-materials [role=alert] button'); await readyFor(materialTab('version'));
      await fault('offline'); await expectText('.pa24-materials', '连接已断开');
      await fault(''); await readyFor(materialTab('version'));
    } else {
      await fault('denied'); await enter(refresh);
      await readyFor('.pa24-materials [role=alert] button');
      assert.ok(!await evaluate('/[\\u3400-\\u9fff]/.test(' + sel('.pa24-materials [role=alert]') + '.textContent)'));
      await fault(''); await enter('.pa24-materials [role=alert] button'); await readyFor(materialTab('version'));
    }
    stage = lang + ' actions';
    await tabTo(materialTab('version')); await key('End', 35); await expectTab('actions');
    await expectText(first, zh ? '未授权' : 'Not authorized');
    await expectText('.pa24-candidate:nth-of-type(2) time', '10:00:00');
    assert.equal((await calls()).length, baseline, 'Browsing triggered a platform call');
    if (!await evaluate('!!' + sel(review))) {
      await enter(first + ' > button');
      await readyFor(review);
      baseline = (await calls()).length;
    }
    await tabTo(review); await matrix(lang, 'candidate', review);
    await key('Enter', 13);
    const dialog = '.pa24-materials [role=dialog]';
    await readyFor(dialog);
    await expectText(dialog, '准备报告'); await expectText(dialog, 'tasks');
    await expectText(dialog, zh ? '确认创建这项待办' : 'Confirm task creation');
    await key('Tab', 9); await key('Tab', 9);
    const confirm = dialog + ' .pa24-drawer-section button:last-child';
    await matrix(lang, 'confirm', confirm);
    assert.deepEqual(await totals(), zero);
    assert.equal((await calls()).length, baseline);
    if (zh) {
      stage = 'execute';
      await key('Enter', 13); await expectText(first, '待办编号');
      assert.equal(await evaluate('!!' + sel(review)), false);
      await tabTo(first + ' summary'); await matrix(lang, 'receipt', first + ' summary');
    } else {
      await key('Escape', 27);
      assert.ok(await evaluate('document.activeElement === ' + sel(review)));
    }
    report.actions.push(...await evaluate('materialProbe.actions'));
  }
  stage = 'check receipt';
  assert.equal(report.actions.filter(name => name === 'executeCandidate').length, 1);
  assert.ok(report.actions.every(name => ['check_target', 'executeCandidate'].includes(name)));
  const [task, calendar] = (await detail()).candidates;
  assert.ok(task.facts.authorized && task.facts.receipt.nativeId && !calendar.facts.authorized);
  const expected = { writes: 1, links: 1, operations: 1, model: 0 };
  const receipt = task.facts.receipt;
  const [link] = await rows('select candidate_id, version_id, operation_id from pa24.note_action_link');
  assert.ok(link.candidate_id === task.ref.id && link.version_id === versionId && link.operation_id === receipt.operationId);
  assert.equal((await rows('select id from pa24.task')).length, 1);
  assert.deepEqual(await totals(), expected);
  stage = 'English receipt';
  await send('Emulation.setUserAgentOverride', { userAgent: await evaluate('navigator.userAgent'), acceptLanguage: 'en-US,en;q=0.9' });
  await openPanel();
  await navigate('knowledge', 'Handwriting review');
  await enter('.pa24-materials .pa24-empty button'); await enter(note);
  await tabTo(materialTab('draft')); await key('End', 35); await expectTab('actions');
  await expectText(first, 'Task ID');
  await tabTo(first + ' summary'); await matrix('en', 'receipt', first + ' summary');
  assert.deepEqual(await evaluate('materialProbe.actions'), []);
  assert.deepEqual(ui.errors, []);
  await send('Page.navigate', { url: 'about:blank' });
  stage = 'restart';
  const home = host.root;
  await host.stop({ keepRoot: true });
  host = await bootHost({ env, root: home, reuseInstalled: true });
  workspaceBinding = await ready();
  assert.deepEqual((await detail()).candidates[0].facts.receipt, receipt);
  const replay = await rpc('ontology.act', { action: 'executeCandidate', ref: task.ref, params: {
    requestId: crypto.randomUUID(), authorization: { confirmed: true, noteId, versionId, candidateId: task.ref.id,
      parametersFingerprint: task.facts.parametersFingerprint, instruction: '核对原操作并复用已有回执' },
  } });
  assert.ok(replay.reused && replay.operationId === receipt.operationId);
  report.afterRestart = await totals();
  assert.deepEqual(report.afterRestart, expected);
  stage = 'same-title meeting selection';
  // A restarted host has its own launch URL and preview notice.
  ui.info.url = host.url;
  await openPanel();
  await navigate('knowledge', 'Handwriting review');
  await enter('.pa24-materials .pa24-empty button'); await enter(note);
  await tabTo(materialTab('draft')); await key('Home', 36);
  const after = (await calls()).length;
  await enter('.pa24-material-source > button[aria-haspopup=dialog]');
  const radio = '.pa24-material-source [role=dialog] input[type=radio]';
  await readyFor(radio);
  await evaluate(sel(radio) + '.focus()');
  await key('ArrowDown', 40);
  await waitFor(sel(radio + ':checked') + '?.parentElement.textContent.includes("sample-b_0")', 'exact event selection', 5000);
  await key('Tab', 9);
  assert.ok(await evaluate("document.activeElement.textContent.includes('Confirm link')"));
  await key('Enter', 13);
  await expectText('.pa24-material-source details', 'sample-b_0');
  const linked = await detail();
  assert.equal(linked.meeting.event.id, 'sample-b_0');
  assert.ok(linked.material.revision > revision && !linked.candidates[1].facts.executable);
  assert.ok(!linked.frozenMeeting.event);
  await shot('linked-meeting');
  await tabTo(materialTab('original')); await key('End', 35); await key('ArrowLeft', 37); await expectTab('version');
  await expectText('#pa24-material-content', 'No verified event linked to this version.');
  assert.ok(!await evaluate(sel('#pa24-material-content') + ".textContent.includes('sample-b_0')"));
  assert.deepEqual(await evaluate('materialProbe.actions'), ['link_meeting']);
  assert.equal((await calls()).length, after);
  assert.deepEqual(await totals(), expected);
  assert.deepEqual(ui.errors, []);
  await shot('frozen-meeting');
  report.actions.push('link_meeting');
  report.passed = true;
} catch (error) {
  console.error(stage, String(error.message).replaceAll(host?.url || '<no-host>', '<host>').replaceAll(root, '<root>').slice(0, 260));
  if (ui) await ui.shot('failure').catch(() => {});
} finally {
  try {
    await db?.close(); await host?.stop(); await model?.close();
    await rm(root, { recursive: true, force: true });
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ passed: report.passed, screens: Object.keys(report.screens).length, actions: report.actions, activity: report.afterRestart }));
  } finally {
    if (ui) await ui.finish(report.passed);
    else process.exitCode = 1;
  }
}

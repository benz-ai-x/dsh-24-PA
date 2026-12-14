// Run after building packages/24pa. Only the isolated host sees these synthetic accounts.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { bootHost } from '../packages/24pa/tests/helpers/host.mjs';
import { startMockLlm } from '../packages/24pa/tests/helpers/mock-llm.mjs';
import { localDay } from '../packages/24pa/lib/calendar-time.js';
import { redactString } from '../packages/24pa/scripts/secrets/redact.mjs';
import { byId as selector, buildIdentity, firstUseBrowser, reportJson } from './first-use-browser.mjs';
import { populatedTasks } from './first-use-tasks.mjs';
import { selectedMaterials } from './first-use-materials.mjs';
import { openPanelChrome } from './ui-chrome.mjs';

const output = resolve(process.argv[2] || 'artifacts/first-use');
await mkdir(output, { recursive: true, mode: 0o700 });
const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-first-use-')));
const state = join(root,'service.json'), launch = join(root,'launch.json');
const report = { ...await buildIdentity(), previews: [], screens: [], steps: [], automated: true, passed: false };
const clean = value => redactString(value.replaceAll(root,'<temporary>').replaceAll(process.cwd(),'<checkout>')
  .replace(/\/Users\/[^/\s]+/g,'<home>').replace(/https?:\/\/\S+/g,'<url>'));
let model, host, ui;
const begin = performance.now();
const mark = name => report.steps.push({ name, elapsedMs: Math.round(performance.now() - begin) });
try {
  process.env.PA24_E2E_STORAGE = 'sqlite';
  const day = localDay(new Date(), 'Asia/Shanghai').date;
  await writeFile(state, JSON.stringify({ calendarListResponse: { schedule_list_count: 1, schedule_list: [{
    schedule_id: 'calendar-1', subject: '设计讨论', begin_time: day + ' 09:30:00', end_time: day + ' 10:00:00',
  }] } }));
  await writeFile(join(root,'wecom-cli'), '#!/usr/bin/env node\nawait import(' +
    JSON.stringify(resolve('packages/24pa/tests/helpers/stub-wecom-cli.mjs')) + ');\n', { mode: 0o755 });
  await writeFile(join(root,'lark-cli'), '#!/usr/bin/env node\nrequire("node:fs").writeFileSync(' +
    JSON.stringify(join(root, 'unexpected-lark')) + ',"called");process.exit(1);\n', { mode: 0o755 });
  model = await startMockLlm({ scriptPath: join(root,'model.json'), logPath: join(root,'requests.json') });
  const env = { PA24_WORKSPACE: '', PA24_TRANSPORT: 'fake', PA24_WECOM_STUB_STATE: state, PATH: root + ':' + process.env.PATH,
    DEEPSEEK_API_KEY:'test-key', DEEPSEEK_BASE_URL: model.url };
  const boot = reuseInstalled => bootHost({ root, env, reuseInstalled });
  mark('before-install');
  host = await boot(false);
  await host.waitUntil(s => s.setupState === 'new');
  mark('host-ready');
  await writeFile(launch, JSON.stringify({ url: host.url }), { mode: 0o600 });
  const launchBrowser = async () => ui = await openPanelChrome([launch, output], 'first-use-ui.mjs <output-directory>');
  await launchBrowser();
  const { evaluate, waitFor, send, openPanel, shot, viewport } = ui;
  report.browser = await ui.version();
  const controls = firstUseBrowser(ui, report);
  const { press, visible, wait, reach, activate: click, typeText, choose, matrix } = controls;
  const value = id => evaluate(selector(id) + '.value');
  const label = id => evaluate(selector(id) + '.innerText');
  const primary = async id => {
    await waitFor(visible(id) + ' && ' + selector(id) + ".matches('.pa24-primary')", 'primary action ' + id, 12000);
    await click(id);
  };
  const enter = async (text, button = false) => {
    await typeText('desktop-compose', text);
    if (button) await primary('desktop-send');
    else await press('Enter');
  };
  await viewport(1440,900,'light');
  await openPanel({ manual:false });
  mark('panel-open');
  await primary('install-open');
  await wait('install-host');
  await primary('install-continue');
  await primary('quick-create');
  await wait('desktop-compose');
  mark('workspace-ready');
  const initial = await host.api('snapshot');
  assert.equal(initial.workspace.config.storage, 'sqlite');
  assert.equal(initial.workspace.config.mode, 'demo');
  const api = (endpoint, payload) => host.api(endpoint, { workspaceBinding:initial.workspaceBinding, ...payload });
  const checkModel = (requirements, trials = 0) => {
    assert.equal(model.requirements.length, requirements, 'only submitted descriptions undergo extraction');
    assert.equal(model.log.length, requirements + trials, 'no other model calls');
  };
  checkModel(0);
  const preview = async (text, titles, button = false, lang = 'zh') => {
    if (button === 'example') {
      assert.ok(await evaluate('document.activeElement === ' + selector('desktop-compose')));
      await press('Enter');
    } else await enter(text, button);
    await wait('goal-preview');
    const result = await label('goal-preview');
    assert.match(result, lang === 'zh' ? /这样安排，可以吗/ : /Does this look right/);
    assert.ok(result.includes(text), 'original words visible');
    const desktop = await api('desktop');
    assert.equal(desktop.items.length, 0);
    assert.deepEqual(desktop.goalPreview.steps.map(step => step.title),titles);
    assert.equal((await api('plans')).total, 0);
    checkModel(report.previews.length + 1);
    assert.equal(JSON.parse(model.requirements.at(-1).lastUserText).text, text);
    const scope = desktop.goalPreview.steps.map(({ title, kind, target, repeat, time }) =>
      ({ title, kind, target, repeat, time }));
    report.previews.push({ lang, text, titles, scope, result });
    return scope;
  };
  const cancel = async () => {
    await click('goal-cancel');
    await waitFor('!' + visible('goal-preview'), 'dismissed preview');
    const desktop = await api('desktop');
    assert.equal(desktop.goalPreview,undefined);
    assert.equal(desktop.items.length, 0);
  };
  const full = '帮我接入飞书、企业微信和个人微信。日程和待办用企业微信，工作日早上八点把晨报发到飞书。';
  const pair = ['wecom','feishu'];
  const three = ['calendar','todo','feishu','weixin','工作晨报'];
  const examples = [
    { zh:'完整接入', en:'Full setup', titles:three },
    { zh:'只查企微日程', en:'WeCom calendar', titles:['calendar'] },
    { zh:'只用飞书', en:'Feishu only', titles:['feishu-calendar','feishu-todo','工作晨报'] },
    { zh:'含语音和资料', en:'Voice and files', titles:['calendar','todo','feishu','weixin','minutes','docs','voice','工作晨报'] },
  ];
  const reopen = async lang => {
    await send('Emulation.setUserAgentOverride', { userAgent:await evaluate('navigator.userAgent'),
      acceptLanguage:lang === 'zh' ? 'zh-CN,zh;q=0.9' : 'en-US,en;q=0.9' });
    await openPanel({manual:false});
  };
  // Keep the original failing inputs ahead of the old known-good query.
  await preview('帮我接入飞书和企微', pair, true);
  await shot('preview-0');
  await cancel();
  await preview(full, three);
  await matrix('preview', 'zh', ['goal-commit']);
  await reopen('en');
  await wait('goal-preview');
  assert.match(await label('goal-preview'),/Does this look right/);
  await matrix('preview','en',['goal-commit']);
  await reopen('zh');
  await click('goal-edit');
  await waitFor('!' + visible('goal-preview'), 'editing the same request');
  assert.equal(await value('desktop-compose'), full);
  await preview(full.replace('八点', '九点'), three);
  assert.match(await label('goal-preview'), /09:00/);
  assert.doesNotMatch(await label('goal-preview'), /08:00/);
  await cancel();
  const scopes = new Map();
  for (const lang of ['zh','en']) {
    if (lang === 'en') await reopen(lang);
    for (const example of examples) {
      const name = example[lang];
      const node = "[...document.querySelectorAll('#pa24-content button')].find(b => b.innerText.trim() === " + JSON.stringify(name) + ")";
      await click(name, node);
      const text = await value('desktop-compose');
      if (name === '完整接入') assert.equal(text, full);
      assert.match(text, lang === 'zh' ? /[\u3400-\u9fff]/ : /^[A-Za-z]/);
      assert.equal(await evaluate(visible('goal-preview')), false);
      const scope = await preview(text, example.titles, 'example',lang);
      if (lang === 'zh') scopes.set(example.zh,scope);
      else assert.deepEqual(scope,scopes.get(example.zh),name + ' must match ' + example.zh);
      if (name === 'Voice and files') {
        assert.match(await label('goal-preview'), /Meeting notes[\s\S]*Tencent Docs[\s\S]*Voice sample/);
        await reach('goal-commit');
        await shot('voice-and-files-en');
      }
      await cancel();
    }
  }
  await reopen('zh');
  await preview('请帮忙把企业微信与飞书接上', pair);
  await cancel();
  await preview('Connect Feishu and WeCom', pair);
  await cancel();
  await preview('工作日早上八点把晨报发到飞书', ['工作晨报']);
  await cancel();
  const probes = await readFile(state + '.calls.jsonl', 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  assert.ok(probes.split('\n').filter(Boolean).every(line => JSON.parse(line).args.join(' ') === '--version'));
  await assert.rejects(readFile(join(root,'unexpected-lark')), {code:'ENOENT'});
  mark('read-only-previews-complete');
  const text = '先查企微日程和待办，以后工作日早八点把晨报发到飞书';
  await preview(text, ['calendar','todo','工作晨报'], true);
  await shot('preview-2');
  await cancel();
  mark('begin-three-account-request');
  await preview(full, three, true);
  await primary('goal-commit');
  await wait('goal-current');
  mark('request-saved');
  await wait('goal-progress');
  await shot('confirmed');
  // Check an unconfirmed identity in both languages. Discard the first
  // challenge on navigation. Only confirm one scoped calendar read.
  await reopen('en');
  await click('wecom-read-calendar');
  await wait('wecom-read-organization');
  await matrix('authorize','en');
  await reopen('zh');
  mark('request-identity');
  await click('wecom-read-calendar');
  await wait('wecom-read-organization');
  mark('identity-shown');
  await matrix('authorize','zh');
  mark('enter-identity');
  await typeText('wecom-read-organization','示例组织');
  mark('confirm-identity');
  await click('wecom-read-confirm');
  await waitFor(selector('goal-current') + "?.textContent.includes('设计讨论')", 'first scoped calendar result', 15000);
  mark('first-result');
  checkModel(report.previews.length);
  await wait('wecom-read-todo');
  await matrix('result','zh');
  await reopen('en');
  await wait('wecom-read-todo');
  assert.ok((await label('goal-current')).includes('设计讨论'));
  await matrix('result','en');
  await reopen('zh');
  await wait('wecom-read-todo');
  if (await evaluate(selector('goal-toggle-todo') + '?.closest("details")?.open === false')) {
    await click('todo-progress', selector('goal-toggle-todo') + '?.closest("details")?.querySelector("summary")');
  }
  await click('goal-toggle-todo');
  await waitFor(selector('goal-current') + "?.innerText.includes('只需消息连接')", 'Feishu needs messages only');
  assert.match(await label('goal-current'), /本人飞书私聊/);
  await shot('feishu-receive');
  await click('goal-later');
  await waitFor(selector('goal-current') + "?.innerText.includes('本人微信私聊')", 'WeChat private chat check');
  await shot('wechat-self');
  await click('goal-later');
  await wait('goal-brief');
  assert.deepEqual((await api('desktop')).items.filter(step => step.paused).map(step => step.title),['todo','feishu','weixin']);
  await shot('progress-deferred');
  await click('nav-preferences');
  await wait('pref-minutes');
  await press('Escape');
  await waitFor('document.activeElement === ' + selector('nav-preferences'), 'Esc restores focus');
  await click('nav-preferences');
  await typeText('pref-name','小林');
  await typeText('pref-minutes','0');
  await wait('pref-error');
  await click('pref-error');
  await waitFor('document.activeElement === '+selector('pref-minutes'),'field error focus');
  await typeText('pref-minutes','45');
  await click('pref-tab-source');
  await choose('pref-todoFilter','responsible');
  await click('pref-tab-voice');
  await choose('pref-engine','volcengine');
  await choose('pref-voice', await evaluate(selector('pref-voice') + '.options[1].value'));
  await choose('pref-speed','1.2');
  await click('pref-tab-model');
  await typeText('pref-maxRequests','25');
  await click('pref-tab-advanced');
  await typeText('pref-retention','45');
  await click('pref-tab-basic');
  assert.equal(await evaluate(selector('pref-minutes')+'.value'),'45');
  await click('pref-review');
  await wait('pref-summary');
  await shot('settings-review');
  await click('pref-confirm');
  await wait('pref-notice');
  assert.equal(await evaluate(selector('pref-notice')+".getAttribute('role')"),'status');
  await click('pref-cancel');
  await wait('goal-brief');
  assert.ok(await evaluate(selector('goal-current') + "?.textContent.includes('设计讨论')"));
  await click('goal-brief');
  await click('morning-load');
  await waitFor(selector('morning-preview') + "?.innerText.includes('飞书已暂缓')", 'deferred Feishu target blocked');
  assert.equal((await api('plans')).total,0);
  await shot('deferred-channel');
  await choose('studio-channel','none');
  await click('morning-load');
  await wait('morning-copy');
  assert.ok(await evaluate(selector('morning-preview') + "?.textContent.includes('此版本尚未试运行')"));
  const copy = selector('morning-copy');
  assert.ok(await evaluate(copy + ".querySelector('p').clientWidth > " + copy + ".clientWidth * .8"), 'full-width briefing');
  await reach('morning-save');
  await shot('draft-only');
  await click('morning-save');
  await waitFor(selector('morning-save') + '?.disabled === false','save draft');
  await waitFor(selector('goal-current') + "?.textContent.includes('已保存草稿')",'morning saved');
  checkModel(report.previews.length);
  await evaluate(`(() => {
    const read = window.fetch;
    window.applicationFault = 'hold';
    window.fetch = async (url, init) => {
      if (url === './api/24pa') {
        const {endpoint} = JSON.parse(init.body);
        if (endpoint === 'snapshot' && window.applicationFault === 'offline') throw new TypeError('Failed to fetch');
        if (endpoint === 'skills.catalog' && window.applicationFault === 'hold') {
          await new Promise(resolve => { window.releaseCatalog = resolve; });
          return new Response('', {status:503});
        }
      }
      return read(url, init);
    };
  })()`);
  await click('nav-apps');
  await waitFor("!!window.releaseCatalog && "+selector('skill-library')+".textContent.includes('读取应用中')",'catalog loading');
  await shot('loading');
  await evaluate("window.applicationFault=''; window.releaseCatalog()");
  await wait('studio-retry');
  await shot('catalog-error');
  await click('studio-retry');
  await wait('studio-morning');
  await shot('catalog-initial');
  await typeText('studio-search','不存在的应用');
  await waitFor(selector('skill-library')+".textContent.includes('没有匹配的应用')",'empty search');
  await shot('no-match');
  await typeText('studio-search','工作晨报');
  await wait('studio-morning');
  await typeText('studio-search', '');
  await click('app-try-builtin:daily-planning');
  await wait('studio-preview');
  assert.ok(await evaluate(selector('studio-preview') + "?.textContent.includes('试运行')"));
  await click('studio-confirm');
  await waitFor(selector('studio-result') + "?.querySelector('pre')?.textContent.includes('未外发')",'trial finished',18000);
  await shot('trial-result');
  await click('studio-example');
  await click('studio-compose');
  await wait('studio-title');
  assert.equal(await evaluate(selector('studio-time') + '.value'), '17:00');
  assert.equal(await evaluate(selector('studio-channel') + '.value'), 'feishu');
  await reach('studio-source-calendar');
  await shot('weekly-editor');
  await press('Space');
  assert.equal(await evaluate(selector('studio-source-calendar') + '.checked'),false);
  await click('studio-save');
  await waitFor(selector('studio-publish') + '?.disabled === false', 'saved personal draft',12000);
  await click('studio-publish');
  await waitFor("Array.from(document.querySelectorAll('.pa24-app-entry')).some(node => node.textContent.includes('工作周报'))",'personal app in list');
  await waitFor(selector('studio-schedule') + '?.disabled === false', 'published app',12000);
  await click('studio-schedule');
  await wait('studio-preview');
  await reach('studio-nav');
  const tabsToHeaderButton = report.keyboard.at(-1).tabs;
  await shot('weekly-schedule');
  await press('Enter');
  await waitFor('document.activeElement === ' + selector('nav-apps'),'return focus to Apps');
  await click('nav-tasks');
  const tabsToTasks = report.keyboard.at(-1).tabs;
  assert.equal(tabsToTasks,1,'Tasks follows Apps');
  assert.ok(tabsToHeaderButton + tabsToTasks < 48,'shorter return from the weekly schedule preview');
  report.weeklyNavigation = { tabsToHeaderButton, tabsToTasks, enterPresses:2 };
  await wait('task-center');
  await wait('task-active');
  await wait('task-plans');
  await wait('task-runs');
  await choose('task-skill','builtin:daily-planning');
  await shot('trial-history');
  await evaluate("window.applicationFault='offline'");
  await waitFor("Array.from(document.querySelectorAll('.pa24 [role=alert]')).some(node => node.textContent.includes('Failed to fetch'))",'offline',16000);
  await shot('offline');
  await evaluate("window.applicationFault=''");
  await waitFor("!Array.from(document.querySelectorAll('.pa24 [role=alert]')).some(node => node.textContent.includes('Failed to fetch'))",'recovery',16000);
  await click('nav-desk');
  await wait('goal-brief');
  for (const lang of ['zh','en']) {
    await reopen(lang);
    await wait('goal-brief');
    if (lang === 'en') assert.ok(await evaluate(selector('goal-current') + "?.textContent.includes('Review morning draft')"));
    await matrix('progress',lang);
    await click('nav-preferences');
    await wait('pref-minutes');
    assert.equal(await value('pref-minutes'),'45');
    await matrix('settings',lang);
    await click('pref-tab-voice');
    await wait('pref-speed');
    assert.equal(await value('pref-speed'),'1.2');
    await click('pref-cancel');
    await click('goal-brief');
    await click('morning-load');
    await wait('morning-copy');
    assert.equal(await value('studio-channel'),'none');
    if (lang === 'en') {
      assert.ok(await evaluate(selector('morning-copy') + "?.textContent.includes('Morning brief · ')"));
      assert.ok(await evaluate(selector('morning-preview') + "?.textContent.includes('Trial runs 1')"));
      assert.ok(await evaluate(selector('application-access') + "?.textContent.includes('Calendar')"));
    }
    await reach('morning-save');
    // Scroll from the controls into the actual generated text with a keyboard.
    // The top portion of this form is already covered by the draft-only view.
    await press('PageDown');
    await waitFor(copy + '.getBoundingClientRect().bottom <= innerHeight', 'briefing copy scrolled',3000);
    await ui.sleep(200);
    for (let i = 0; i < 4; i++) await press('ArrowUp');
    await ui.sleep(200);
    await waitFor(copy + '.getBoundingClientRect().bottom <= innerHeight && ' +
      copy + '.getBoundingClientRect().top >= 60','briefing copy in viewport',3000);
    await matrix('morning',lang);
    await click('nav-apps');
    await waitFor(selector('skill-library') + "?.textContent.includes('工作周报')",'reopened application',12000);
    await matrix('catalog',lang);
    await click('studio-morning');
    await wait('studio-editor');
    await matrix('apps',lang);
    await click('app-tasks-builtin:daily-planning');
    await wait('task-center');
    await wait('task-runs');
    assert.equal(await value('task-skill'),'builtin:daily-planning');
    await shot('trial-history-'+lang);
  }
  assert.equal((await host.api('plans',{ workspaceBinding:initial.workspaceBinding })).total,0);
  checkModel(report.previews.length + 1, 1); // One weekly report description and one confirmed trial.
  await assert.rejects(readFile(join(root,'unexpected-lark')), { code:'ENOENT' });
  const calls = (await readFile(state+'.calls.jsonl','utf8')).trim().split('\n').map(line => JSON.parse(line).args[0]);
  assert.equal(calls.filter(name=>name === 'calendar').length, 1);
  assert.ok(!calls.includes('todo'));
  report.calendarReads = 1;
  // Two further requests use the same authenticated scope and the original
  // desktop entry. Only a complete response is allowed to claim the day is free.
  await click('nav-desk');
  for (const partial of [false,true]) {
    await writeFile(state,JSON.stringify({calendarListResponse:{schedule_list_count:0,has_more:partial}}));
    await typeText('desktop-compose','只查今天的企微日程，不接飞书');
    await click('desktop-send');
    await click('goal-commit');
    await waitFor("!!"+selector('goal-current') + "?.querySelector('[data-testid=wecom-read-calendar]')",'current request ready');
    await click('wecom-read-calendar');
    await click('wecom-read-confirm');
    await waitFor(selector('goal-current') + "?.querySelector('[data-testid=wecom-read-result]')?.textContent.includes(" +
      JSON.stringify(partial?'Partial':'Checked') + ')','scoped zero result');
    const { wecomRead } = await host.api('desktop',{workspaceBinding:initial.workspaceBinding});
    assert.equal(wecomRead.calendar.complete,!partial);
    assert.equal(wecomRead.calendar.count,0);
    assert.equal(wecomRead.calendar.earlier.at(-1).result.items[0].title,'设计讨论');
    await shot(partial?'partial':'empty');
  }
  checkModel(report.previews.length + 3, 1);
  await assert.rejects(readFile(join(root,'unexpected-lark')), {code:'ENOENT'});
  report.additionalCases=['verified-empty','partial'];
  // Start at Delegate, not the app example buttons. Unsupported inputs must
  // stay editable and must never become a calendar-and-tasks suggestion.
  const runCount = async () => (await api('runs',{kind:'runs',range:'all'})).total;
  const serviceCalls = async () => (await readFile(state+'.calls.jsonl','utf8')).trim().split('\n')
    .map(line => JSON.parse(line).args).filter(args => !args.includes('--version'));
  const previousRuns = await runCount(), previousCalls = await serviceCalls();
  const unsupported = ['每周五下午五点，用销售明细整理成工作周报，发到飞书',
    '每周五下午五点，用听记和腾讯文档整理成工作周报，发到飞书'];
  for (const request of unsupported) {
    await reopen('zh');
    await enter(request);
    await waitFor("Array.from(document.querySelectorAll('.pa24-desk [role=alert]')).some(node => " +
      "node.innerText.includes('个人应用目前只能读取日程和待办'))",'unsupported report source');
    assert.equal(await value('desktop-compose'),request);
    assert.equal(await evaluate(visible('studio-editor') + ' || ' + visible('goal-preview')),false);
  }
  const custom = '每天早上八点，帮我做一份只看日程的晨报，留在工作区。';
  await enter(custom);
  await wait('studio-title');
  const editor = {
    title:await value('studio-title'),
    sources:await evaluate(`[...document.querySelectorAll('[data-testid^="studio-source-"]:checked')]
      .map(node => node.dataset.testid.slice('studio-source-'.length))`),
    repeat:await evaluate(selector('studio-time') + ".closest('fieldset').querySelector('select').value"),
    time:await value('studio-time'), channel:await value('studio-channel'),
  };
  assert.deepEqual(editor,{title:'工作晨报',sources:['calendar'],repeat:'daily',time:'08:00',channel:'none'});
  assert.equal(await evaluate(selector('studio-source-todo') + '.checked'),false);
  assert.equal(await evaluate(selector('studio-schedule') + '.disabled'),true);
  assert.equal((await api('plans')).total,0);
  assert.equal(await runCount(),previousRuns);
  checkModel(report.previews.length + 3 + unsupported.length + 1, 1);
  report.modelRequests = model.log.length;
  report.requirementRequests = model.requirements.length;
  assert.deepEqual(await serviceCalls(),previousCalls);
  await assert.rejects(readFile(join(root,'unexpected-lark')), {code:'ENOENT'});
  report.personalDraft = { custom, editor, unsupported, inputsPreserved:true, plans:0, newRuns:0 };
  await send('Page.navigate',{url:'about:blank'});
  await selectedMaterials(ui, controls, report);
  await populatedTasks(ui, controls, report, launchBrowser);
  assert.equal(ui.errors.filter(error=>error.startsWith('exception:')).length,0,'uncaught page errors');
  assert.deepEqual(report.visualFailures, [], 'First-screen controls must be visible without scrolling');
  report.passed = true;
} catch (error) {
  await ui?.shot('failure').catch(()=>{});
  for (const issue of ui?.errors || []) console.error(clean(issue).slice(0,200));
  const source = error.stack?.split('\n').slice(1,3).join(' ') ?? '';
  console.error(clean(source), clean(error.name), clean(error.message).slice(0,240));
  process.exitCode = 1;
} finally {
  await host?.stop({keepRoot:true});
  await model?.close();
  await rm(root,{recursive:true,force:true});
  await writeFile(join(output,'first-use.json'), reportJson(report,clean),{mode:0o600});
  console.log(report.passed,report.steps,report.screens.length);
  await ui?.finish(report.passed);
}

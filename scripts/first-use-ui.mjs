// Run after building packages/24pa. Only the isolated host sees these synthetic accounts.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { bootHost } from '../packages/24pa/tests/helpers/host.mjs';
import { startMockLlm } from '../packages/24pa/tests/helpers/mock-llm.mjs';
import { localDay } from '../packages/24pa/lib/calendar-time.js';
import { openPanelChrome } from './ui-chrome.mjs';

const output = resolve(process.argv[2] || 'artifacts/first-use');
await mkdir(output, { recursive: true, mode: 0o700 });
const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-first-use-')));
const state = join(root,'service.json'), launch = join(root,'launch.json');
const report = { head: process.env.PA24_UI_HEAD, screens: [], steps: [], automated: true, passed: false };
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
  ui = await openPanelChrome([launch, output], 'first-use-ui.mjs <output-directory>');
  const { evaluate, waitFor, send, openPanel, shot, viewport, sleep } = ui;
  report.browser = await ui.version();
  const selector = id => 'document.querySelector(' + JSON.stringify('[data-testid="' + id + '"]') + ')';
  const visible = id => selector(id) + '?.getClientRects().length';
  const wait = id => waitFor(visible(id), id, 12000);
  const click = async id => {
    const node = selector(id);
    await waitFor(visible(id) + ' && !' + node + '.disabled', id, 12000);
    await evaluate(node + '.focus()');
    assert.ok(await evaluate('document.activeElement === ' + node), 'keyboard focus ' + id);
    for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent', { type, key:'Enter', code:'Enter', windowsVirtualKeyCode:13,
      ...(type === 'keyDown' ? { text: '\r' } : {}) });
  };
  const typeText = async (id, text) => {
    await wait(id);
    await evaluate(selector(id) + '.focus()');
    await evaluate(selector(id) + '.select()');
    await send('Input.insertText', { text });
  };
  const choose = async (id, value) => {
    await wait(id);
    await waitFor('Array.from('+selector(id)+'.options).some(o=>o.value==='+JSON.stringify(value)+')','option for '+id);
    await evaluate("(() => {const el=" + selector(id) + "; el.value="+JSON.stringify(value)+"; el.dispatchEvent(new Event('change',{bubbles:true}));})()");
    assert.equal(await evaluate(selector(id)+'.value'),value);
  };
  const matrix = async (name, lang) => {
    for (const [w,h] of [[1280,800],[1440,900],[1920,1080]]) for (const theme of ['light','dark']) {
      await viewport(w,h,theme);
      await sleep(200);
      const key = [name, lang, w, theme].join('-');
      if (name === 'morning') {
        const copy = selector('morning-copy');
        assert.ok(await evaluate(copy + ".querySelector('p').clientWidth > " + copy + ".clientWidth * .8"), 'full-width briefing ' + key);
      }
      const overflow = await evaluate("(() => {const el=document.querySelector('#pa24-content'); return el.scrollWidth-el.clientWidth;})()");
      report.screens.push({ key, overflow });
      await shot(key);
      assert.ok(overflow < 3, 'horizontal overflow ' + key);
    }
  };
  await viewport(1440,900,'light');
  await openPanel({ manual:false });
  mark('panel-open');
  await click('install-open');
  await wait('install-host');
  await click('install-continue');
  await click('quick-create');
  await wait('quick-home');
  await click('quick-home');
  await wait('desktop-compose');
  mark('workspace-ready');
  const initial = await host.api('snapshot');
  assert.equal(initial.workspace.config.storage, 'sqlite');
  assert.equal(initial.workspace.config.mode, 'demo');
  const text = '先查企微日程和待办，以后工作日早八点把晨报发到飞书';
  await typeText('desktop-compose', text);
  await click('desktop-send');
  await wait('goal-preview');
  assert.equal((await host.api('desktop',{ workspaceBinding:initial.workspaceBinding })).items.length, 0);
  await click('goal-commit');
  await wait('goal-current');
  mark('request-saved');
  await click('wecom-read-calendar');
  await wait('wecom-read-organization');
  mark('identity-shown');
  await typeText('wecom-read-organization','示例组织');
  mark('confirm-identity');
  await click('wecom-read-confirm');
  await waitFor(selector('goal-current') + "?.textContent.includes('设计讨论')", 'first scoped calendar result', 15000);
  mark('first-result');
  assert.equal(model.log.length,0,'one-time calendar reads need no model call');
  await wait('wecom-read-todo');
  await evaluate(selector('goal-toggle-todo') + '.closest("details").open=true');
  await click('goal-toggle-todo');
  await wait('goal-brief');
  await matrix('progress','zh');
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
  await matrix('settings','zh');
  await click('pref-confirm');
  await wait('pref-notice');
  assert.equal(await evaluate(selector('pref-notice')+".getAttribute('role')"),'status');
  await click('pref-cancel');
  await wait('goal-brief');
  assert.ok(await evaluate(selector('goal-current') + "?.textContent.includes('设计讨论')"));
  await click('goal-brief');
  await click('morning-load');
  await wait('morning-copy');
  assert.ok(await evaluate(selector('morning-preview') + "?.textContent.includes('此版本尚未试运行')"));
  await evaluate(selector('morning-copy')+".scrollIntoView({block:'center'})");
  await matrix('morning','zh');
  await click('morning-save');
  await waitFor(selector('morning-save') + '?.disabled === false','save draft');
  await waitFor(selector('goal-current') + "?.textContent.includes('已保存草稿')",'morning saved');
  assert.equal(model.log.length,0,'no model before a confirmed application trial');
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
  await click('studio-morning');
  await typeText('studio-search','不存在的应用');
  await waitFor(selector('skill-library')+".textContent.includes('没有匹配的应用')",'empty search');
  await shot('no-match');
  await typeText('studio-search','工作晨报');
  await wait('studio-morning');
  await evaluate(selector('studio-search')+'.select()');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});
  await wait('studio-copy');
  await click('studio-try');
  await wait('studio-preview');
  assert.ok(await evaluate(selector('studio-preview') + "?.textContent.includes('试运行')"));
  await click('studio-confirm');
  await waitFor(selector('studio-result') + "?.querySelector('pre')?.textContent.includes('未外发')",'trial finished',18000);
  await click('studio-example');
  await click('studio-compose');
  await wait('studio-title');
  assert.equal(await evaluate(selector('studio-time') + '.value'), '17:00');
  assert.equal(await evaluate(selector('studio-channel') + '.value'), 'feishu');
  await evaluate(selector('studio-source-calendar') + '.click()');
  await click('studio-save');
  await waitFor(selector('studio-publish') + '?.disabled === false', 'saved personal draft',12000);
  await click('studio-publish');
  await waitFor("Array.from(document.querySelectorAll('.pa24-app-entry')).some(node => node.textContent.includes('工作周报'))",'personal app in list');
  await waitFor(selector('studio-schedule') + '?.disabled === false', 'published app',12000);
  await click('studio-schedule');
  await wait('studio-preview');
  await matrix('apps','zh');
  await click('nav-tasks');
  await wait('task-center');
  await click('task-runs');
  await choose('task-skill','builtin:daily-planning');
  await matrix('runs','zh');
  await evaluate("window.applicationFault='offline'");
  await waitFor("Array.from(document.querySelectorAll('.pa24 [role=alert]')).some(node => node.textContent.includes('Failed to fetch'))",'offline',16000);
  await shot('offline');
  await evaluate("window.applicationFault=''");
  await waitFor("!Array.from(document.querySelectorAll('.pa24 [role=alert]')).some(node => node.textContent.includes('Failed to fetch'))",'recovery',16000);
  await click('nav-desk');
  await wait('goal-brief');
  await send('Emulation.setUserAgentOverride', { userAgent: await evaluate('navigator.userAgent'), acceptLanguage: 'en-US,en;q=0.9' });
  await openPanel({ manual:false });
  await wait('goal-brief');
  assert.ok(await evaluate(selector('goal-current') + "?.textContent.includes('Review morning draft')"));
  await matrix('progress','en');
  await click('nav-preferences');
  await wait('pref-minutes');
  assert.equal(await evaluate(selector('pref-minutes')+'.value'),'45');
  await click('pref-tab-voice');
  await wait('pref-speed');
  assert.equal(await evaluate(selector('pref-speed')+'.value'),'1.2');
  await matrix('settings','en');
  await click('pref-cancel');
  await click('goal-brief');
  await click('morning-load');
  await wait('morning-copy');
  assert.ok(await evaluate(selector('morning-copy') + "?.textContent.includes('Morning brief · ')"));
  assert.ok(await evaluate(selector('morning-preview') + "?.textContent.includes('Trial runs 1')"));
  assert.ok(await evaluate(selector('application-access') + "?.textContent.includes('Calendar')"));
  await evaluate(selector('morning-copy')+".scrollIntoView({block:'center'})");
  await matrix('morning','en');
  await click('nav-apps');
  await waitFor(selector('skill-library') + "?.textContent.includes('工作周报')",'reopened application',12000);
  await click('studio-morning');
  await wait('studio-editor');
  await matrix('apps','en');
  await click('nav-tasks');
  await wait('task-center');
  await matrix('runs','en');
  assert.equal((await host.api('plans',{ workspaceBinding:initial.workspaceBinding })).total,0);
  assert.equal(model.log.length,1,'only the confirmed read-only trial invokes the model');
  await assert.rejects(readFile(join(root,'unexpected-lark')), { code:'ENOENT' });
  const calls = (await readFile(state+'.calls.jsonl','utf8')).trim().split('\n').map(line => JSON.parse(line).args[0]);
  assert.equal(calls.filter(name=>name === 'calendar').length, 1);
  assert.ok(!calls.includes('todo'));
  report.calendarReads = 1;
  report.modelRequests = model.log.length;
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
  assert.equal(model.log.length,1);
  await assert.rejects(readFile(join(root,'unexpected-lark')), {code:'ENOENT'});
  report.additionalCases=['verified-empty','partial'];
  assert.equal(ui.errors.filter(error=>error.startsWith('exception:')).length,0,'uncaught page errors');
  report.passed = true;
} catch (error) {
  await ui?.shot('failure').catch(()=>{});
  for (const issue of ui?.errors || []) console.error(issue.replaceAll(root, '<temporary>').replace(/https?:\/\/\S+/g,'<url>').slice(0,200));
  console.error(error.name, error.message.replaceAll(root, '<temporary>').replace(/https?:\/\/\S+/g,'<url>').slice(0,240));
  process.exitCode = 1;
} finally {
  await host?.stop({keepRoot:true});
  await model?.close();
  await rm(root,{recursive:true,force:true});
  await writeFile(join(output,'first-use.json'), JSON.stringify(report,null,2),{mode:0o600});
  console.log(report.passed,report.steps,report.screens.length);
  await ui?.finish(report.passed);
}

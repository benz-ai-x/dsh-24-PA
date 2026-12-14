// Independent, populated "existing space" scenario. Use public operations for
// every plan, run and delivery. No fixture inserts or rewrites SQLite records.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { bootHost } from '../packages/24pa/tests/helpers/host.mjs';
import { confirmation, installSetupCli } from '../packages/24pa/tests/helpers/feishu-setup.mjs';
import { startMockLlm } from '../packages/24pa/tests/helpers/mock-llm.mjs';
import { byId,firstUseBrowser } from './first-use-browser.mjs';

async function until(label, read, done) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const result = await read();
    if (done(result)) return result;
    await delay(150);
  }
  throw new Error('Timed out waiting for ' + label);
}

export async function populatedTasks(firstBrowser, controls, report, relaunch) {
  const root = await realpath(await mkdtemp(join(tmpdir(),'pa24-task-ui-')));
  const state = join(root,'platform.jsonl'), scriptPath = join(root,'model.json');
  const gate = Promise.withResolvers();
  let host, model, hold;
  try {
    await installSetupCli(root);
    await writeFile(state, '{}');
    // Log the one test delivery, then omit the platform acknowledgement.
    // Unknown delivery must be derived by the actual outbox and run services.
    const wecom = join(root,'wecom-cli');
    await writeFile(wecom, `#!/usr/bin/env node
if (process.argv.includes('aibot') && process.argv.includes('send')) {
  process.getBuiltinModule('node:fs').appendFileSync(process.env.PA24_WECOM_STUB_STATE + '.attempts', 'send\\n');
  console.log('{}');
} else await import(${JSON.stringify(resolve('packages/24pa/tests/helpers/stub-wecom-cli.mjs'))});
`, { mode:0o755 });
    await writeFile(scriptPath, JSON.stringify({ onlySkillRuns:true, steps:[
      { text:'请核对今天的安排。' }, { text:'隔离工作晨报。' },
    ] }));
    model = await startMockLlm({ scriptPath, logPath:join(root,'requests.json'), beforeReply: () => hold && gate.promise });
    const env = { PA24_WORKSPACE:'', PA24_TRANSPORT:'fake', PA24_FEISHU_APP_ID:'cli_app', PA24_FEISHU_APP_SECRET:'test-only',
      PA24_WECOM_STUB_STATE:state, PATH:root + ':' + process.env.PATH, DEEPSEEK_API_KEY:'test-key', DEEPSEEK_BASE_URL:model.url };
    host = await bootHost({ root, env });
    const fresh = await host.waitUntil(s => s.setupState === 'new');
    let { workspaceBinding } = await host.api('action',{type:'workspace.start',setupToken:fresh.setupToken});
    const api = (endpoint, input) => host.api(endpoint, { workspaceBinding, ...input });
    const action = input => api('action', { requestId:crypto.randomUUID(), ...input });
    const setup = (op, input) => api('feishu.setup',{ op, ...input });
    const { token } = await setup('confirm', confirmation(await setup('check')));
    await setup('confirm', confirmation(await setup('messagesPreview',{token}), token));
    workspaceBinding = (await host.api('snapshot')).workspaceBinding;
    const id = 'builtin:daily-planning';
    // Keep the test-send plan's own next trigger hours away from this walk.
    const schedule = { repeat:'daily', timeZone:'UTC', time:new Date(Date.now()+6*3600000).toISOString().slice(11,16), channel:'wecom' };
    const check = () => api('apps.preview', { id, purpose:'enable', schedule });
    const { grant } = await check();
    if (grant) workspaceBinding = (await action({type:'workspace.config-update',config:grant})).workspaceBinding;
    const preview = await check();
    assert.deepEqual(preview.missing, []);
    const enable = () => action({ type:'app.change', op:'enable', id, schedule, fingerprint:preview.fingerprint, confirm:true });
    const { plan } = await enable();
    assert.equal((await enable()).plan.id, plan.id);
    const morning = (op,input) => api('desktop.change', { op:'morning_'+op, planId:plan.id, ...input });
    const { fingerprint } = await morning('send_preview');
    const trial = () => morning('send',{ fingerprint, confirm:true });
    const { receipt } = await trial();
    const waiting = await until('unknown delivery', () => morning('read'),
      result => result.receipt?.deliveries.some(d => d.state === 'unknown'));
    assert.equal(waiting.receipt.state,'unknown');
    assert.equal(waiting.receipt.triggerId, receipt.triggerId);
    assert.equal(waiting.plan.firstAt, preview.firstAt);
    assert.equal((await trial()).receipt.triggerId, receipt.triggerId);
    const save = async (title, skillId, time) => (await action({type:'plan.change', op:'save', title, skillId, timeZone:'UTC',
      timing:{type:'daily',time}, delivery:{channel:'none'} })).plan;
    const other = await save('另一份模板', 'builtin:digest-morning', '07:00:00');
    const at = new Date(Date.now() + 12000).toISOString().slice(11,19);
    const scheduled = await save('只保存在本地的晨报', id, at);
    const ready = await api('plans.preview', { id:scheduled.id });
    hold = true;
    await action({ type:'plan.change', op:'enable', id:scheduled.id, expectedRevision:scheduled.revision,
      confirm:true, fingerprint:ready.fingerprint });
    const inspect = plan => api('plans.inspect', {id:plan.id});
    const readRun = runId => api('skills.run',{runId});
    firstBrowser.info.url = host.url;
    await firstBrowser.openPanel({manual:false});
    await controls.activate('nav-tasks');
    await controls.wait('task-plan-' + scheduled.id);
    assert.equal(firstBrowser.errors.filter(row => row.startsWith('exception:')).length,0);
    await firstBrowser.close();
    assert.equal((await inspect(scheduled)).triggers.total,0);
    const fired = await until('DSH schedule with Chrome closed', () => inspect(scheduled),
      p => p.triggers.rows.some(t => t.run_id));
    const runId = fired.triggers.rows[0].run_id;
    const active = await until('live run', () => readRun(runId), row => row.run.status === 'running');
    assert.equal(active.run.trigger_kind, 'schedule');
    assert.equal(active.run.plan_id, scheduled.id);
    const ui = await relaunch();
    ui.info.url = host.url;
    const { evaluate, send, waitFor, shot } = ui;
    const { activate, choose, reach, press, wait, matrix } = firstUseBrowser(ui,report);
    await ui.viewport(1440,900,'light');
    const run = 'task-run-' + runId, stop = 'task-stop-' + runId;
    const pending = 'task-run-' + waiting.receipt.runId;
    for (const lang of ['en','zh']) {
      await send('Emulation.setUserAgentOverride', { userAgent:await evaluate('navigator.userAgent'),
        acceptLanguage:lang === 'zh' ? 'zh-CN,zh;q=0.9' : 'en-US,en;q=0.9' });
      await ui.openPanel({manual:false});
      await activate('nav-tasks');
      await wait('task-plan-' + scheduled.id);
      for (const target of ['task-active','task-plans','task-runs',run,stop,pending,'task-plan-'+plan.id,'task-plan-'+other.id]) await wait(target);
      const contents = await evaluate(byId('task-center')+'.innerText');
      assert.match(contents, lang === 'zh' ? /正在运行[\s\S]*定时任务[\s\S]*运行记录/ : /running[\s\S]*schedule[\s\S]*(history|records|runs)/i);
      assert.match(await evaluate(byId(pending)+'.innerText'), lang === 'zh' ? /待核对|未知/ : /unknown|review|verify|check/i);
      await matrix('runs',lang,['task-skill']);
      if (lang === 'en') {
        await choose('task-skill',id);
      } else {
        await activate('nav-apps');
        await waitFor(byId('app-card-'+id) + "?.innerText.includes('正在运行 1')", 'one active run on morning card');
        await activate('app-tasks-'+id);
        await wait('task-skill');
        assert.equal(await evaluate(byId('task-skill') + '.value'),id);
      }
      await waitFor('!' + byId('task-plan-'+other.id), 'unrelated plan filtered');
      for (const target of [run,stop,pending,'task-plan-'+plan.id,'task-plan-'+scheduled.id]) await wait(target);
      await shot('filtered-'+lang);
      await choose('task-skill','');
      await wait('task-plan-'+other.id);
      await reach('pending-receipt', byId(pending) + "?.querySelector('button')");
      await matrix('receipt',lang);
    }
    await activate('task-plan-'+scheduled.id);
    await activate('task-pause-'+scheduled.id);
    await until('pause future triggers', () => inspect(scheduled), row => row.plan.status === 'paused');
    assert.equal((await inspect(plan)).plan.status,'active');
    assert.equal((await readRun(runId)).run.status,'running');
    await activate('task-resume-'+scheduled.id);
    const confirm = "[...document.querySelectorAll('[data-testid=task-plans] button')].find(b => b.innerText.trim() === '确认执行此操作')";
    const approve = confirm + '?.closest("section")?.querySelector("input[type=checkbox]")';
    await reach('review-resume', approve);
    assert.ok(await evaluate(confirm+'.disabled'));
    assert.equal((await inspect(scheduled)).plan.status,'paused');
    await shot('review-resume');
    await press('Space');
    await activate('confirm-resume', confirm);
    await until('resume same plan', () => inspect(scheduled),row => row.plan.status === 'active');
    await activate(stop);
    await wait('task-stop-confirm-'+runId);
    assert.equal((await readRun(runId)).run.status,'running');
    await shot('confirm-stop');
    await activate('task-stop-confirm-'+runId);
    await until('stop accepted', () => readRun(runId), detail => ['stopping','stopped'].includes(detail.run.status));
    gate.resolve();
    const stopped = await until('stop current run', () => readRun(runId), detail => detail.run.status === 'stopped');
    assert.equal((await inspect(scheduled)).plan.status,'active');
    assert.equal((await inspect(plan)).plan.status,'active');
    assert.equal((await inspect(scheduled)).triggers.total,1);
    assert.equal((await inspect(plan)).triggers.total,1);
    assert.equal((await trial()).receipt.triggerId,receipt.triggerId);
    assert.equal(await readFile(state+'.attempts','utf8'),'send\n');
    assert.equal(model.requests.length,2);
    report.tasks = { plans:(await api('plans')).total, triggerWhileBrowserClosed:true, testDeliveryAttempts:1, testDeliveryState:waiting.receipt.state,
      originalTrigger:receipt.triggerId, scheduleTriggers:fired.triggers.total, scheduleId:scheduled.id,
      stopped:stopped.run.id, planAfterStop:(await inspect(scheduled)).plan.status, modelRequests:model.requests.length };
    assert.equal(report.tasks.plans,3);
  } finally {
    gate.resolve();
    await host?.stop({keepRoot:true});
    await model?.close();
    await rm(root,{recursive:true,force:true});
  }
}

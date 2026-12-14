import { expect, it } from 'vitest';
import { mkdir, mkdtemp, writeFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { localDay } from '../../lib/calendar-time.js';

it('S65 晨报预览、保存草稿、单独启用与原计划试送，重复确认和重启均不重发', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(),'pa24-morning-')));
  const workspace = join(root,'workspace'), scriptPath = join(root,'script.json'), state = join(root,'lark.json');
  await mkdir(workspace);
  await writeFile(scriptPath,JSON.stringify({onlySkillRuns:true,steps:[{text:'今日工作建议，请核对清单。'}]}));
  await writeFile(state, JSON.stringify({ownerOpenId:'ou_morning',appId:'cli_test_app'}));
  const today=localDay(new Date(),'Asia/Shanghai').date;
  await writeFile(state+'.events.jsonl',JSON.stringify({event_id:'evt-1',calendar_id:'calendar',summary:'核对设计稿',
    start:today+'T09:00:00+08:00',end:today+'T10:00:00+08:00'})+'\n');
  await writeFile(state+'.tasks.jsonl',JSON.stringify({guid:'t-1',summary:'发送预算表',tasklistId:'tasks',status:'open',due:today+'T14:00:00+08:00'})+'\n');
  await writeFile(join(root,'lark-cli'),'#!/usr/bin/env node\nawait import('+JSON.stringify(resolve('tests/helpers/stub-lark-cli.mjs'))+');\n',{mode:0o755});
  await writeFile(join(workspace,'AGENTS.md'),'# S65\n\n```json\n'+JSON.stringify({...DEFAULT_CONFIG, storage:'sqlite', mode:'feishu',
    ownerOpenId:'ou_morning',folderToken:'folder',calendarId:'calendar',tasklistId:'tasks',enabledWorkers:['skill','digest','calendar','tasks','reminders'],
    extraBusinessSkills:['daily-planning']})+'\n```\n');
  const llm = await startMockLlm({scriptPath, logPath:join(root,'requests.json')});
  const env = {PA24_WORKSPACE:workspace, PA24_TRANSPORT:'fake', PA24_FEISHU_APP_ID:'cli_test_app', PA24_FEISHU_APP_SECRET:'test_only_secret',
    PA24_LARK_STUB_STATE:state,PATH:root+':'+process.env.PATH, DEEPSEEK_API_KEY:'test-key',DEEPSEEK_BASE_URL:llm.url};
  let host,workspaceBinding;
  const boot = async reuseInstalled => {
    host=await bootHost({root,env,reuseInstalled});
    workspaceBinding=(await host.waitUntil(s => s.workspaceBinding && s.workspace.localSessionId && s.transport?.connected)).workspaceBinding;
  };
  const api=(op,data={})=>host.api('desktop.change',{workspaceBinding,op:'morning_'+op,...data});
  const plans=()=>host.api('plans',{workspaceBinding});
  const schedule={repeat:'weekdays',time:'08:00',channel:'feishu',voice:false};
  try {
    await boot(false);
    const initial=await api('read');
    expect(initial.plan).toBeNull();
    expect(initial.voice.available).toBe(false);
    const sources=await host.api('sources',{workspaceBinding});
    for(const source of sources.entries) await host.api('action',{type:'source.check',workspaceBinding,sourceId:source.id});
    const saved=await api('save',{schedule,expectedRevision:initial.revision,requestId:randomUUID(),confirm:true});
    expect(saved.itemId).toBeTruthy();
    expect((await plans()).total).toBe(0);
    const args={itemId:saved.itemId,schedule};
    const preview=await api('preview',{...args,draftVersion:saved.draftVersion});
    expect(preview.text).toContain('昨日未记录复盘');
    expect(preview.text).toContain('核对设计稿');
    expect(preview.text).toContain('发送预算表');
    expect(preview.enable.target).toBe('ou_morning');
    expect(preview.enable.firstAt).toBeTruthy();
    expect((await host.api('snapshot')).outbox).toEqual([]);
    const activation={...args,expectedRevision:preview.revision,confirm:true,fingerprint:preview.enable.fingerprint,requestId:randomUUID()};
    const enabled=await api('enable',activation);
    expect(enabled.plan.active).toBe(true);
    expect((await host.api('desktop',{workspaceBinding})).items.find(i=>i.id===saved.itemId).planId).toBe(enabled.plan.id);
    expect((await plans()).total).toBe(1);
    expect((await host.api('snapshot')).outbox).toEqual([]);
    const ready=await api('send_preview',{planId:enabled.plan.id});
    const trial={planId:enabled.plan.id,confirm:true,fingerprint:ready.fingerprint};
    const [one,two]=await Promise.all([api('send',trial),api('send',trial)]);
    expect(one.receipt.triggerId).toBe(two.receipt.triggerId);
    expect(one.receipt.runId).toBeTruthy();
    let receipt;
    for(let i=0;i<100;i++){
      receipt=(await api('read')).receipt;
      if(receipt?.state==='accepted') break;
      await delay(200);
    }
    expect(receipt).toMatchObject({state:'accepted',target:'ou_morning',versionId:enabled.plan.versionId});
    const current=await api('read');
    expect(current.plan.firstAt).toBe(enabled.plan.firstAt);
    expect(current.plan.id).toBe(enabled.plan.id);
    // Hold back the simulated platform's acceptance, then restore it to the
    // same immutable outbox row. No second trigger or delivery is permitted.
    const { DatabaseSync }=createRequire(import.meta.url)('node:sqlite');
    const db=new DatabaseSync(join(workspace,'data','pa24.db'));
    try {
      const id=receipt.deliveries[0].id;
      const original=db.prepare('select * from pa24_outbox where id=?').get(id);
      db.prepare("update pa24_outbox set status='unknown',message_id=null,sent_at=null where id=?").run(id);
      expect((await api('read')).receipt.state).toBe('unknown');
      expect((await api('send',trial)).receipt.state).toBe('unknown');
      const pending=db.prepare('select status,attempts from pa24_outbox where id=?').get(id);
      expect(pending).toMatchObject({status:'unknown',attempts:original.attempts});
      db.prepare("update pa24_outbox set status='sent',message_id=?,sent_at=? where id=?").run(original.message_id,original.sent_at,id);
      expect((await api('read')).receipt.state).toBe('accepted');
      expect((await host.api('plans.inspect',{workspaceBinding,id:enabled.plan.id})).triggers.total).toBe(1);
    } finally { db.close(); }
    await host.stop({keepRoot:true});
    await boot(true);
    const repeated=await api('send',trial);
    expect(repeated.receipt.triggerId).toBe(one.receipt.triggerId);
    expect((await plans()).total).toBe(1);
    expect((await host.api('plans.inspect',{workspaceBinding,id:enabled.plan.id})).triggers.total).toBe(1);
    const filter={workspaceBinding,planId:enabled.plan.id,range:'all'};
    const history=await host.api('runs',{...filter,source:'manual'});
    expect(history.rows).toMatchObject([{id:one.receipt.runId,source:'manual',test_delivery:true,trigger_id:one.receipt.triggerId}]);
    expect((await host.api('runs',{...filter,source:'trial'})).total).toBe(0);
    expect((await host.api('runs',{...filter,source:'schedule'})).total).toBe(0);
    const detail=await host.api('skills.run',{workspaceBinding,runId:one.receipt.runId});
    expect(detail.planEvidence).toMatchObject({source:'manual',test_delivery:true,triggerId:one.receipt.triggerId,runId:one.receipt.runId});
    expect(JSON.stringify(repeated)).not.toContain('test_only_secret');
  } finally {
    await host?.stop({keepRoot:true}); await llm.close(); await rm(root,{recursive:true,force:true});
  }
},600000);

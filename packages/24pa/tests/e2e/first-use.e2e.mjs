import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';
import { startWeixinServer } from '../helpers/weixin-server.mjs';
import { confirmation, installSetupCli } from '../helpers/feishu-setup.mjs';
import { localDay } from '../../lib/calendar-time.js';

it('S66 空工作区逐项接入，暂缓待办后换页、绑定消息、查两份资料、启用同一晨报并核对原回执', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-path-')));
  const scriptPath = join(root,'model.json'), state = join(root,'data.json'), samples = join(root,'calls.ndjson');
  const model = await startMockLlm({ scriptPath, logPath:join(root,'requests.json') });
  const wx = await startWeixinServer(), cli = await installSetupCli(root);
  const env = { PA24_WORKSPACE:'', PA24_TRANSPORT:'fake', PA24_FEISHU_APP_ID:'cli_app', PA24_FEISHU_APP_SECRET:'secret-test-only',
    PA24_WECOM_STUB_STATE:state, DEEPSEEK_API_KEY:'test-key', DEEPSEEK_BASE_URL:model.url, PA24_TEST_WEIXIN_URL:wx.url,
    NODE_OPTIONS:'--import=' + resolve('tests/helpers/weixin-fetch-boundary.mjs') };
  const beforeBoot = ({addPatch}) => addPatch([
    '- id: mcp-manager','  config:','    servers:',
    ...['qwennote','tencent-docs'].flatMap(server => [
      '      ' + server + ':','        transport: stdio','        command: '+JSON.stringify(process.execPath),
      '        args: '+JSON.stringify([resolve('tests/helpers/sample-mcp.mjs'),server,samples]),
      '        toolLoading: '+(server==='qwennote'?'eager':'on-demand'),
    ]),
  ].join('\n'));
  let host, workspaceBinding;
  const boot = async reuseInstalled => {
    host = await bootHost({ root, env, beforeBoot, reuseInstalled, vendorClis:{larkCliBin:cli.path,wecomCliBin:join(root,'wecom-cli')} });
    if (reuseInstalled) workspaceBinding = (await host.waitUntil(s=>s.workspace?.localSessionId)).workspaceBinding;
    else {
      const initial = await host.waitUntil(s=>s.setupState === 'new');
      workspaceBinding = (await host.api('action',{type:'workspace.start',setupToken:initial.setupToken})).workspaceBinding;
    }
  };
  const api = (name, data={})=>host.api(name,{workspaceBinding,...data});
  const desk = (op,data={})=>api('desktop.change',{op,...data});
  const update = async config => {
    const snapshot = await host.api('snapshot');
    const impact=await api('workspace.config-impact',{config});
    const result = await api('action',{type:'workspace.config-update',expectedConfigHash:snapshot.workspace.sourceHash,config,
      expectedImpactVersion:impact.version,...(config.sources && {expectedSourcesHash:snapshot.workspace.preferenceSourcesHash})});
    workspaceBinding = result.workspaceBinding;
  };
  const until = async (read, done) => {
    for(let i=0;i<150;i++) {
      const row=await read();
      if (done(row)) return row;
      await delay(200);
    }
    throw Error('未收到预期状态');
  };
  try {
    const timeZone = 'Asia/Shanghai', day = localDay(new Date(),timeZone).date;
    await writeFile(scriptPath,JSON.stringify({onlySkillRuns:true,steps:[{text:'今日工作建议，请核对清单。'}]}));
    await writeFile(samples,'');
    await writeFile(state,JSON.stringify({calendarListResponse:{schedule_list_count:1,schedule_list:[{
      schedule_id:'meeting',subject:'设计讨论',begin_time:day+' 09:00:00',end_time:day+' 10:00:00',
    }]}}));
    await writeFile(join(root,'wecom-cli'),'#!/usr/bin/env node\nawait import('+JSON.stringify(resolve('tests/helpers/stub-wecom-cli.mjs'))+');\n',{mode:0o755});
    await boot(false);
    const initial = (await host.api('snapshot')).workspace;
    expect(initial.config).toMatchObject({mode:'demo',storage:'sqlite',folderToken:'',tasklistId:'',ownerOpenId:''});
    const input = {text:'先查企微日程和待办，以后工作日早八点把晨报发到飞书',timeZone,requestId:randomUUID(),expectedRevision:0};
    const proposal = await desk('goal_preview',input);
    expect(proposal.steps).toHaveLength(3);
    const { state:goal } = await desk('goal_save',{...input,requestId:proposal.requestId,confirm:true});
    const [calendar,todo,brief]=goal.items;
    const goalId=calendar.sourceId;
    const once = async service => {
      const {previewId}=await desk('wecom_preview',{goalId,service});
      expect(previewId).toBeTruthy();
      return desk('wecom_confirm',{goalId,previewId,organization:'示例组织',confirm:true});
    };
    const pause = async paused => desk('edit',{id:todo.id,expectedRevision:(await api('desktop')).revision,requestId:randomUUID(),patch:{paused}});
    expect(await once('calendar')).toMatchObject({complete:true,items:[{title:'设计讨论'}]});
    await pause(true);
    await expect(desk('wecom_preview',{goalId,service:'todo'})).rejects.toThrow();
    const setup=(op,args={})=>api('feishu.setup',{op,...args});
    const {token}=await setup('confirm',confirmation(await setup('check')));
    const review=await setup('messagesPreview',{token});
    expect(await setup('confirm',confirmation(review,token))).toMatchObject({saved:'messages',connected:true});
    workspaceBinding=(await host.api('snapshot')).workspaceBinding;
    const saved=await api('desktop');
    expect(saved.items).toContainEqual(expect.objectContaining({id:todo.id,paused:true}));
    expect(saved.wecomRead.calendar).toMatchObject({goalId,complete:true,result:{items:[{title:'设计讨论'}]}});
    expect((await cli.read()).writes).toHaveLength(0);
    await pause(false);
    const result=await once('todo');
    expect(['verified','partial']).toContain(result.state);
    const weixin=(action,args={})=>api('action',{type:'weixin.change',action,...args});
    await weixin('login');
    await until(()=>api('weixin'),s=>s.candidate);
    const {previewId}=await weixin('preview',{op:'activate'});
    await weixin('apply',{previewId,confirm:true});
    await until(()=>api('weixin'),s=>s.phase==='polling');
    wx.input('连上了吗？');
    await until(()=>api('weixin'),s=>s.deliveries.some(o=>o.status==='sent'));
    expect(wx.sent).toHaveLength(1);

    await update({ extraLocalTools:['mcp__qwennote__get_minutes_ai_summary','mcp__tencent-docs__*'],
      diagnosticRetentionDays:45,maxWorkers:3 });
    expect((await api('desktop')).wecomRead.calendar.goalId).toBe(goalId);
    await host.stop({keepRoot:true});
    await boot(true);
    expect((await api('desktop')).wecomRead.calendar.goalId).toBe(goalId);
    const {configVersion}=(await host.api('snapshot')).workspace;
    for(const [app,reference] of [['qwennote','meeting-1'],['docs','D123']]){
      const request={app,reference,configVersion};
      const offer=await api('application.sample',request);
      expect(offer.state,app).toBe('preview');
      expect((await api('application.sample',{...request,token:offer.token,confirm:true})).state).toBe('read');
    }
    expect((await readFile(samples,'utf8')).trim().split('\n')).toHaveLength(2);
    expect(model.log).toMatchObject([{ requirement:true, tools:[], toolResults:[] }]);
    // Explicitly opt into recurring reads separately from the two one-time checks.
    const entries=['calendar','todo'].map(domain=>({domain,id:'approved-'+domain,platform:'wecom',ownerId:'wou_test_owner',
      name:'企业微信 '+domain,purpose:'personal',enabled:true,access:'read',resourceKind:'authorized_scope',resourceId:'authorized',filter:'all'}));
    const sources={...(await host.api('snapshot')).workspace.preferenceSources,entries,meetingDurationMinutes:45};
    await update({sources,enabledWorkers:['memo','skill','calendar','tasks','digest'],extraBusinessSkills:['daily-planning']});
    for(const row of entries) await api('action',{type:'source.check',sourceId:row.id});
    const params={itemId:brief.id,schedule:{repeat:'weekdays',time:'08:00',channel:'feishu',voice:false}};
    const savedBrief=await desk('morning_save',{...params,expectedRevision:(await api('desktop')).revision,requestId:randomUUID(),confirm:true});
    const preview=await desk('morning_preview',{...params,draftVersion:savedBrief.draftVersion});
    expect(preview.text).toContain('设计讨论');
    expect(preview.enable.target).toBe('ou_friend');
    expect((await api('plans')).total).toBe(0);
    const enabled=await desk('morning_enable',{...params,expectedRevision:preview.revision,requestId:randomUUID(),confirm:true,
      fingerprint:preview.enable.fingerprint});
    expect(enabled.plan.active).toBe(true);
    const planId=enabled.plan.id;
    const trial=await desk('morning_send_preview',{planId});
    const send=()=>desk('morning_send',{planId,fingerprint:trial.fingerprint,confirm:true});
    const sent=await send();
    await until(()=>desk('morning_read',{planId}),s=>s.receipt?.state==='accepted');
    await host.stop({keepRoot:true});
    await boot(true);
    expect((await host.api('snapshot')).workspace).toMatchObject({localSessionId:initial.localSessionId,config:{diagnosticRetentionDays:45,maxWorkers:3}});
    expect((await api('desktop')).items.find(row=>row.id===brief.id)).toMatchObject({quote:input.text,planId});
    expect((await send()).receipt.triggerId).toBe(sent.receipt.triggerId);
    expect((await api('plans')).total).toBe(1);
    expect((await api('plans.inspect',{id:planId})).triggers.total).toBe(1);
  } finally {
    await host?.stop({keepRoot:true});
    await wx.close();
    await model.close();
    await rm(root,{recursive:true,force:true});
  }
},600000);

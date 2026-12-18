import { expect, it, vi } from 'vitest';
import { desktopGoal, asksForWecomRead } from '../../lib/desktop-goal.js';
import { parseRequirement, understandWith } from '../../lib/requirement.js';
import { understand } from '../helpers/controlled-requirement.mjs';
import { fixture } from '../helpers/runtime.mjs';

const zone = 'Asia/Shanghai';
const proposal = object => parseRequirement(JSON.stringify(object));
const morning = { kind:'morning', period:'day', time:'08:00', repeat:'weekdays', delivery:'feishu' };
const brief = report => ({intent:'prepare', primary:'morning', reports:[report]});

it.each([
  ['帮我接入飞书、企业微信、个人微信、听记和腾讯文档。日程和待办用企微，每天早上八点把语音晨报发到飞书。不授权腾讯文档。', ['calendar','todo','feishu','weixin','minutes','voice','工作晨报']],
  ['只帮我查今天的企微日程，不接飞书。不读任何文档。', ['calendar']],
  ['用飞书查日程和待办，每天早上八点把晨报发到飞书。不读取任何文档。', ['feishu-calendar','feishu-todo','工作晨报']],
  ['先查企微日程和待办，以后工作日早八点把晨报发到飞书，不要查看任何文档。', ['calendar','todo','工作晨报']],
  ['帮我接入飞书和企微，不读飞书文档和企微文档。', ['wecom','feishu']],
  ['先查企微日程和待办，以后工作日早八点把晨报发到飞书，不要再读企微的任何资料和文档。', ['工作晨报']],
  ['帮我接入飞书、企业微信、个人微信、听记和腾讯文档。日程和待办用企微，每天早上八点把语音晨报发到飞书。不读听记和腾讯文档。', ['calendar','todo','feishu','weixin','voice','工作晨报']],
  ['只查企微日程，不读企微文档《待办清单》。', ['calendar']],
])('交接第 68 轮在 SQLite 核对实际保存步骤和立即查询范围 · %s', async (text,expected) => {
  const f = await fixture();
  try {
    const {rt} = f;
    await rt.bind(await f.workspace('scope', {storage:'sqlite'}));
    const call = (op, args={}) => rt.ownerWorkspace.desktop({op, workspaceBinding:rt.workspaceBinding, expectedRevision:0, ...args});
    const result = await call('goal_preview',{text,requestId:'input'});
    expect(result.steps.map(s => s.title)).toEqual(expected);
    expect((await call('read')).items).toEqual([]);
    const request = await understand(text, {entry:'desktop', timeZone:zone});
    for (const service of ['calendar','todo'])
      expect(asksForWecomRead(request, service)).toBe(expected.includes(service) && !text.startsWith('帮我接入'));
    await call('goal_save',{...result,steps:[{title:'docs'}],confirm:true});
    expect((await call('read')).items).toEqual(result.steps);
    expect(await rt.repos.outbox.recent()).toEqual([]);
    expect(await rt.repos.digests.listPlans()).toEqual([]);
  } finally { await f.cleanup(); }
});

it.each([
  {intent:'other',mixed:true}, {intent:'prepare',accounts:['wecom'],mixed:'yes'}, null, [], {}, {intent:'shell'}, {intent:'prepare'}, {intent:'prepare',accounts:['other']},
  {intent:'prepare',reads:['calendar'],confirm:true}, {intent:'status', reads:['todo']},
  {intent:'prepare',reads:['calendar'],queries:['todo']}, {intent:'prepare',reads:['calendar'],excluded:['wecom']},
  {intent:'prepare',reads:['calendar'],excluded:['calendar']}, {intent:'prepare',accounts:['docs','docs']},
  {intent:'prepare',accounts:['feishu'],deferred:['weixin']}, {intent:'other', workspaceBinding:'spoof'},
  {intent:'application',reports:[morning,{kind:'weekly',period:'week'}]},
  {intent:'application',reports:[morning],primary:'weekly'}, {intent:'application',primary:'morning',reports:[morning,morning]},
  ...[{ time:'24:00' }, {timeZone:'bad/zone'}, {sources:['todo']}, {repeat:'monthly'}, {repeat:'weekly'},
    {weekdays:[2]}, {owner:'other'}, {delivery:'someone'}, {excludedChannels:['feishu']}, {permission:'all'},
    {format:'voice',delivery:'wecom'}, {actions:['calendar_create']}, {kind:'weekly'}].map(patch => brief({...morning,...patch})),
])('未知、越权或冲突的模型结果不能建立预览 · %#', value => {
  expect(() => proposal(value)).toThrow(/核对/);
});

it('模型只收到本人原话和必要上下文，无法提供确认或账号标识', async () => {
  const model = vi.fn(async () => JSON.stringify({intent:'prepare',reads:['calendar']}));
  const text = '这次日程就走我的那个公司账号吧';
  const request = await understandWith(model)(text,{entry:'desktop',timeZone:zone});
  expect(JSON.parse(model.mock.calls[0][1])).toEqual({text,entry:'desktop',timeZone:zone});
  expect(asksForWecomRead(request,'calendar')).toBe(false);
  expect(desktopGoal(request, text, 'proposal', zone)).toMatchObject([{kind:'goal',title:'calendar',quote:text}]);
  for (const raw of ['invalid', '{"intent":"prepare","accounts":["docs"],"confirm":true}', '{"intent":"prepare","revision":true,"reads":["todo"]}'])
    await expect(understandWith(async () => raw)(text,{entry:'desktop',timeZone:zone})).rejects.toThrow(/核对/);
});

it('每周和指定时区留在原晨报安排，微信不被映射为企微，明确本地不回落偏好', () => {
  const request = proposal(brief({...morning, repeat:'weekly', weekdays:[2], timeZone:'Asia/Tokyo', delivery:'weixin'}));
  expect(desktopGoal(request,'东京时间周二八点发到微信','proposal',zone)[0].briefSchedule)
    .toEqual({repeat:'weekly',weekdays:[2],time:'08:00',timeZone:'Asia/Tokyo',channel:'weixin',voice:false});
  const local = proposal(brief({...morning, delivery:'none'}));
  expect(desktopGoal(local,'留在工作区','local',zone)[0].excludedChannels).toEqual(['wecom','feishu','weixin']);
});

it('唯一的报告直接绑定自身，避免要求模型重复报告名', () => {
  const request = proposal({intent:'prepare',reports:[morning]});
  expect(desktopGoal(request,'工作日八点发晨报','proposal',zone)).toMatchObject([{time:'08:00',target:'feishu'}]);
});

it('禁读资料随晨报保留，预览、启用及旧入口都在账号核验前停止', async () => {
  const f = await fixture({ wecomCliBin:process.execPath, env:{ PA24_TRANSPORT:'fake', PA24_FEISHU_APP_ID:'app', PA24_FEISHU_APP_SECRET:'fixture-secret' } });
  const { rt } = f;
  try {
    const probe = rt.wecomChannels.wecomRun = vi.fn(async () => ({
      raw:{extra_identity_context:'授权真人用户身份： 名字：测试主人 ID：u-person 机器人身份：名字：机器人 ID：b-demo'},
      data:{items:[],has_more:false,schedule_list_count:0,schedule_list:[]},
    }));
    await rt.start();
    await rt.bind(await f.workspace('exclude', {storage:'sqlite',mode:'feishu',ownerOpenId:'owner',folderToken:'folder',tasklistId:'list',
      calendarChannel:'wecom',todoChannel:'wecom',enabledWorkers:['calendar','tasks','skill','digest'],extraBusinessSkills:['daily-planning']}));
    const call = (op, args={}) => rt.ownerWorkspace.desktop({ op, workspaceBinding:rt.workspaceBinding, expectedRevision:0, requestId:crypto.randomUUID(), ...args });
    for (const source of (await rt.workspaceSources.registry.list()).entries.filter(s => s.platform === 'wecom')) await rt.workspaceSources.registry.check(source.id);
    expect(probe).toHaveBeenCalled();
    probe.mockClear();
    const draft = await call('goal_preview',{text:'先查企微日程和待办，以后工作日早八点把晨报发到飞书，不要再读企微的任何资料和文档。'});
    const { state } = await call('goal_save',{...draft,confirm:true});
    const [{id:itemId,excludedReads}] = state.items;
    expect(excludedReads).toEqual(['calendar','todo']);
    const {schedule,draftVersion} = await call('morning_read',{itemId});
    const old = await call('preview',{id:itemId,expectedRevision:state.revision});
    expect(old.preview.blocked).toBe(true);
    expect(old.preview.details.join('')).toContain('排除');
    await expect(call('morning_preview',{itemId,draftVersion,schedule})).rejects.toThrow(/排除/);
    const saved = await call('morning_save',{itemId,schedule,expectedRevision:state.revision,confirm:true});
    await expect(call('morning_enable',{itemId,schedule,expectedRevision:saved.revision,confirm:true,fingerprint:'forged'})).rejects.toThrow(/排除/);
    expect(probe).not.toHaveBeenCalled();
    expect(await rt.repos.digests.listPlans()).toEqual([]);
  } finally { await f.cleanup(); }
});

it('未指定时区的每日语音晨报也必须从原草稿预览，旧入口不能改为文字计划', async () => {
  const f = await fixture(), {rt} = f;
  try {
    await rt.bind(await f.workspace('spoken',{storage:'sqlite',timeZone:zone}));
    const call = (op, args={}) => rt.ownerWorkspace.desktop({op,workspaceBinding:rt.workspaceBinding,expectedRevision:0,requestId:crypto.randomUUID(),...args});
    const draft = await call('goal_preview',{text:'帮我接入飞书和听记，每天早上八点把语音晨报发到飞书。'});
    const {state} = await call('goal_save',{...draft,confirm:true});
    const brief = state.items.find(row => row.kind === 'brief');
    const request = {id:brief.id,expectedRevision:state.revision};
    const {preview} = await call('preview', request);
    expect(preview.blocked).toBe(true);
    expect(preview.details.join('')).toContain('回到首份晨报');
    await expect(call('confirm',{...request,confirm:true,fingerprint:preview.fingerprint})).rejects.toThrow(/回到首份晨报/);
    expect((await call('morning_read',{itemId:brief.id})).schedule)
      .toMatchObject({repeat:'daily',voice:true,channel:'feishu',time:'08:00'});
    expect(await rt.repos.digests.listPlans()).toEqual([]);
  } finally { await f.cleanup(); }
});

it.each(['weekly','daily'])('明确的时区不跟随偏好变动，语音可改文字并由本人重新选择 · %s', async repeat => {
  const f = await fixture(), {rt} = f;
  try {
    await rt.bind(await f.workspace('voice',{storage:'sqlite',timeZone:zone}));
    const request = brief({...morning,repeat,format:'voice',timeZone:zone,weekdays:repeat==='weekly'?[1]:[]});
    f.ctx.get('llm').stream = async function *() {
      yield {type:'block-end',block:{type:'text',text:JSON.stringify(request)}};
      yield {type:'finish',reason:{kind:'stop'}};
    };
    const call = (op, args={}) => rt.ownerWorkspace.desktop({op,workspaceBinding:rt.workspaceBinding,expectedRevision:0,requestId:crypto.randomUUID(),...args});
    const draft = await call('goal_preview',{text:(repeat === 'weekly' ? '每周一':'每天')+'北京时间8点发语音晨报到飞书'});
    const {state} = await call('goal_save',{...draft,confirm:true});
    const [{id},{id:itemId}] = state.items;
    const read = async () => (await call('morning_read',{itemId})).schedule;
    expect(await read()).toMatchObject({voice:true, timeZone:zone, repeat});
    const edited = await call('edit',{expectedRevision:state.revision,id,patch:{paused:true}});
    await rt.workspacePreferences.update({timeZone:'Asia/Tokyo'});
    const schedule = await read();
    expect(schedule).toMatchObject({voice:false,timeZone:zone,time:'08:00',repeat});
    await call('morning_save',{itemId,expectedRevision:edited.state.revision,confirm:true,schedule:{...schedule,voice:true}});
    expect(await read()).toMatchObject({voice:true,timeZone:zone});
  } finally { await f.cleanup(); }
});

it('微信即使已绑定，原交办暂缓期间也不能启用投递。仍可改为本地或恢复账号', async () => {
  const f = await fixture(), {rt} = f;
  try {
    await rt.bind(await f.workspace('deferred',{storage:'sqlite',timeZone:zone}));
    const request = {...brief({...morning,delivery:'weixin'}),accounts:['weixin'],deferred:['weixin']};
    f.ctx.get('llm').stream = async function *() {
      yield {type:'block-end',block:{type:'text',text:JSON.stringify(request)}};
      yield {type:'finish',reason:{kind:'stop'}};
    };
    const call = (op, args={}) => rt.ownerWorkspace.desktop({op,workspaceBinding:rt.workspaceBinding,expectedRevision:0,requestId:crypto.randomUUID(),...args});
    const draft = await call('goal_preview',{text:'个人微信稍后再接，工作日早八点把晨报发到我的微信。'});
    const {state} = await call('goal_save',{...draft,confirm:true});
    const [{id},{id:itemId}] = state.items;
    const {schedule,draftVersion} = await call('morning_read',{itemId});
    expect(schedule.channel).toBe('weixin');
    const preview = vi.spyOn(rt.applications,'preview').mockImplementation(async input => input.purpose === 'trial'
      ? {purpose:'trial',targets:[],missing:[],permissions:[]}
      : {purpose:'enable',authorization:{delivery:input.schedule.channel === 'weixin' ? {channel:'weixin',target:'me',generation:'active'} : undefined},
        missing:[],fingerprint:'valid'});
    await expect(call('morning_preview',{itemId,draftVersion,schedule})).rejects.toThrow(/个人微信已暂缓/);
    await expect(call('morning_enable',{itemId,schedule,confirm:true,expectedRevision:state.revision,fingerprint:'old'})).rejects.toThrow(/个人微信已暂缓/);
    expect(preview).not.toHaveBeenCalled();
    const local = await call('morning_preview',{itemId,draftVersion,schedule:{...schedule,channel:'none'}});
    expect(local.schedule.channel).toBe('none');
    expect(local.enable.target).toBeUndefined();
    await call('edit',{expectedRevision:state.revision,id,patch:{paused:false}});
    const restored = await call('morning_preview',{itemId,draftVersion,schedule});
    expect(restored.enable.target).toBe('me');
    expect(await rt.repos.digests.listPlans()).toEqual([]);
  } finally { await f.cleanup(); }
});

it('从晨报编辑器只保存文字时同步暂缓本组语音，可撤销，不影响独立试听和其他草稿', async () => {
  const f = await fixture(), {rt} = f;
  try {
    await rt.bind(await f.workspace('voice-edits',{storage:'sqlite',timeZone:zone}));
    const call = (op, args={}) => rt.ownerWorkspace.desktop({op,workspaceBinding:rt.workspaceBinding,requestId:crypto.randomUUID(),...args});
    const prepare = async text => {
      const expectedRevision = (await call('read')).revision;
      const draft = await call('goal_preview',{text,expectedRevision});
      await call('goal_save',{...draft,expectedRevision,confirm:true});
      return draft.steps.find(row => row.kind === 'brief').id;
    };
    const itemId = await prepare('帮我接入飞书和听记，每天早上八点把语音晨报发到飞书。');
    const listen = await prepare('用飞书查日程和待办，每天早上八点把晨报发到飞书，只发文字。单独试听语音。');
    expect((await call('morning_read')).itemId).toBeUndefined();
    const save = async (itemId,voice) => {
      const {schedule,revision} = await call('morning_read',{itemId});
      await call('morning_save',{itemId,schedule:{...schedule,voice},expectedRevision:revision,confirm:true});
      return call('read');
    };
    const voiceSteps = state => state.items.filter(row => row.kind === 'goal' && row.title === 'voice');
    expect(voiceSteps(await save(listen,false))[1]).toMatchObject({listenOnly:true});
    const before = await call('morning_read',{itemId});
    const textOnly = await save(itemId,false);
    const probe = vi.spyOn(rt.applications,'preview');
    const changed = await call('morning_preview',{itemId,draftVersion:before.draftVersion,schedule:before.schedule});
    expect(changed.draftVersion).not.toBe(before.draftVersion);
    expect(changed.schedule.voice).toBe(false);
    expect(changed.enable).toBeUndefined();
    expect(probe).not.toHaveBeenCalled();
    expect(voiceSteps(textOnly).map(row => !!row.paused)).toEqual([true,false]);
    expect((await call('morning_read',{itemId})).schedule.voice).toBe(false);
    await call('undo',{expectedRevision:textOnly.revision,stepId:textOnly.undo.id,confirm:true});
    expect(voiceSteps(await call('read')).map(row => !!row.paused)).toEqual([false,false]);
    expect((await call('morning_read',{itemId})).schedule.voice).toBe(true);
    const anotherText = await save(itemId,false);
    const text = await call('morning_read',{itemId});
    const [voiceStep] = voiceSteps(anotherText);
    await call('edit',{id:voiceStep.id,expectedRevision:text.revision,patch:{paused:false}});
    const resumed = await call('morning_read',{itemId});
    expect(resumed.schedule).toEqual(text.schedule);
    expect(resumed.draftVersion).not.toBe(text.draftVersion);
    const stale = await call('morning_preview',{itemId,draftVersion:text.draftVersion,schedule:{...text.schedule,time:'09:30'}});
    expect(stale.draftVersion).toBe(resumed.draftVersion);
    expect(stale.enable).toBeUndefined();
    expect(probe).not.toHaveBeenCalled();
    const timeOnly = await call('morning_save',{itemId,expectedRevision:resumed.revision,confirm:true,
      schedule:{...resumed.schedule,time:'09:30'}});
    expect(timeOnly.draftVersion).toBe((await call('morning_read',{itemId})).draftVersion);
    expect(voiceSteps(await call('read'))[0].paused).toBe(false);
    expect(voiceSteps(await save(itemId,true)).map(row => !!row.paused)).toEqual([false,false]);
    expect(await rt.repos.digests.listPlans()).toEqual([]);
  } finally { await f.cleanup(); }
});

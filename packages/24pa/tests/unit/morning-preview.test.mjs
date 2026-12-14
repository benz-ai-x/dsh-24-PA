import { expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { fixture } from '../helpers/runtime.mjs';
import { morningCopy, morningVoice, listenMorning, trialStatus } from '../../lib/morning-preview.js';

const date = '2026-12-14', zone = 'Asia/Shanghai';
const report = { first:date, timeZone:zone, coverage:['日历 · 未查全'], facts:[
  { name:'个人', events:[{ summary:'例会', start:'2026-12-14T01:00:00Z' }, { summary:'过期会', stale:true }] },
  { name:'本周', tasks:[{ summary:'到期报告',dueAt:'2026-12-13T16:01:00Z', status:'open' },
    { summary:'已完成事项', status:'completed', dueDate:date }, { summary:'过期任务',dueDate:date,stale:true }, { summary:'未来任务',dueDate:'2026-12-16' }] }] };

it('按本人时区只列今日实际日程与到期，部分结果不补样例，复盘必须有采纳依据', () => {
  const previous = { missing:['昨日未记录复盘'], review:null, reviewedPlan:null };
  const copy = morningCopy(report, previous);
  expect(copy).toContain('09:00');
  expect(copy).toContain('例会');
  expect(copy).toContain('到期报告');
  expect(copy).toContain('未查全');
  expect(copy).toContain('昨日未记录复盘');
  expect(copy).not.toMatch(/已完成事项|过期会|过期任务|未来任务/);
  const review = { content:{ results:[{ itemId:'a',status:'progress',evidence:'owner',detail:'第一稿完成' },
    { itemId:'b', status:'completed', evidence:'unknown', detail:'未知内容' }] } };
  expect(morningCopy(report, {...previous, review})).not.toContain('第一稿完成');
  const reviewedPlan = { content:{ accepted:{ items:[{id:'a',title:'实施报告'}, {id:'b',title:'其他'}] } } };
  const text = morningCopy(report, {missing:[],review,reviewedPlan});
  expect(text).toContain('实施报告');
  expect(text).toContain('第一稿完成');
  expect(text).not.toContain('未知内容');
});
it('云端试听用固定短句，确认前、配置变化或缺少凭据时均不外发。失败可改文字', async () => {
  const cloud = morningVoice({engine:'volcengine',voice:'voice-cloud',speed:1.2},true);
  const local = morningVoice({engine:'melo',voice:'',speed:0.8},false);
  const none = morningVoice({engine:'none',voice:''},false);
  const missing = morningVoice({engine:'volcengine',voice:'voice-cloud'},false);
  expect(cloud).toMatchObject({cloud:true,speed:1.2,available:true});
  expect(local).toMatchObject({cloud:false,speed:0.8,available:true});
  expect(none.available).toBe(false);
  expect(missing.available).toBe(false);
  const synth = vi.fn(async () => Buffer.from('OggS'));
  for(const input of [{}, {confirm:true,fingerprint:'changed'}]) await expect(listenMorning(cloud,input,synth)).rejects.toThrow();
  await expect(listenMorning(missing,{confirm:true,fingerprint:missing.fingerprint},synth)).rejects.toThrow();
  expect(synth).not.toHaveBeenCalled();
  expect((await listenMorning(cloud,{confirm:true,fingerprint:cloud.fingerprint,text:'私有资料'},synth)).audio).toMatch(/^data:audio\/ogg/);
  expect(synth).toHaveBeenCalledWith(cloud.sample);
  await expect(listenMorning(local,{confirm:true,fingerprint:local.fingerprint},async () => {throw Error('secret');})).rejects.toThrow(/仅文字/);
});
it('生成与投递分开。本人核对、未知、部分失败和平台接收有独立状态', () => {
  const sent = {status:'sent',message_id:'ack'};
  expect(trialStatus([])).toBe('generated');
  expect(trialStatus([{...sent,message_id:null}])).toBe('unknown');
  expect(trialStatus([{...sent,status:'unknown'}])).toBe('unknown');
  expect(trialStatus([sent,{status:'failed'}])).toBe('partial');
  expect(trialStatus([sent])).toBe('accepted');
  expect(trialStatus([{...sent,acceptance:{basis:'owner_visible'}}])).toBe('owner');
});

it('未接入日程、待办或消息时保留空白依据，旧确认不得越过授权要求启用', async () => {
  const f = await fixture();
  try {
    const rt = f.rt;
    await rt.start();
    await rt.bind(await f.workspace('morning-missing'),true,null);
    const workspaceBinding = rt.snapshot().workspaceBinding;
    const schedule = {repeat:'daily',time:'08:30',channel:'feishu',voice:false};
    const args = {workspaceBinding,schedule};
    const view = await rt.desktopWorkspace({...args,op:'morning_preview'});
    expect(view.text).toMatch(/尚未接入|尚未核对/);
    expect(view.enable.missing.length).toBeGreaterThan(0);
    expect(view.enable.fingerprint).toBeNull();
    await expect(rt.desktopWorkspace({...args,op:'morning_enable',requestId:randomUUID(),
      expectedRevision:view.revision,confirm:true,fingerprint:'old'})).rejects.toThrow();
    expect(await rt.repos.digests.listPlans()).toEqual([]);
    expect(await rt.repos.outbox.recent()).toEqual([]);
  } finally { await f.cleanup(); }
});

it('新工作区仅保存每周草稿。凭据不足保留文字，改成企微语音时明确阻止，不私自调整渠道', async () => {
  const f = await fixture();
  try {
    const rt = f.rt;
    await rt.start();
    await rt.bind(await f.workspace('morning-weekly',{tts:{engine:'volcengine',voice:'zh_female_cancan_uranus_bigtts',speed:1.2}}),true,null);
    const workspaceBinding = rt.snapshot().workspaceBinding;
    const api = (op, args = {}) => rt.desktopWorkspace({ op:'morning_'+op,workspaceBinding,...args });
    const initial = await api('read');
    expect(initial.voice).toMatchObject({available:false,cloud:true,speed:1.2});
    const schedule = {repeat:'weekly',weekdays:[5],time:'07:55',channel:'none',voice:false,timeZone:'Asia/Shanghai'};
    const input = {schedule,requestId:randomUUID(),expectedRevision:initial.revision};
    await expect(api('save',input)).rejects.toThrow();
    await expect(api('save',{...input,confirm:true,schedule:{...schedule,channel:'wecom',voice:true}})).rejects.toThrow(/仅可选飞书/);
    const saved = await api('save',{...input,confirm:true});
    expect((await api('read',{itemId:saved.itemId})).schedule).toEqual(schedule);
    const desktop = await rt.desktopWorkspace({op:'read',workspaceBinding});
    expect(desktop.gaps).toEqual([]);
    expect(desktop.items[0]).toMatchObject({briefSchedule:schedule});
    expect(desktop.undo).toBeTruthy();
    expect(await rt.repos.digests.listPlans()).toEqual([]);
    expect(await rt.repos.outbox.recent()).toEqual([]);
  } finally { await f.cleanup(); }
});

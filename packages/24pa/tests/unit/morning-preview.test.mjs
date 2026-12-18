import { expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { fixture } from '../helpers/runtime.mjs';
import { routingFixture } from '../helpers/routing-runtime.mjs';
import { localDay } from '../../lib/calendar-time.js';
import { sourceObjectId } from '../../lib/repo/source-projection.js';
import { morningCopy, morningVoice, listenMorning, trialStatus } from '../../lib/morning-preview.js';
import { sourceDisplayLabel, migrateLegacySourceChange } from '../../lib/source-config.js';

it('英文只翻译预设编号、平台、领域和名称全部相符的旧来源', () => {
  const todo = { id:'legacy-todo-wecom', domain:'todo',platform:'wecom',name:'企微原待办来源' };
  expect(sourceDisplayLabel(todo).nameEn).toBe('WeCom task list');
  for (const change of [{id:'my-list'},{domain:'calendar'},{platform:'feishu'}]) {
    expect(sourceDisplayLabel({...todo,...change}).nameEn).toBe(todo.name);
  }
  expect(sourceDisplayLabel({...todo,name:'我的待办'}).nameEn).toBe('我的待办');
  const old = {sources:null,ownerOpenId:'owner',calendarId:'primary',calendarChannel:'feishu',todoChannel:'feishu',tasklistId:'list'};
  const next = migrateLegacySourceChange(old,{...old,calendarId:'calendar-2'});
  const changed = next.entries.find(row => row.id === next.defaults.calendar);
  expect(changed.id).toMatch(/^legacy-calendar-feishu-[a-f0-9]{12}$/);
  expect(sourceDisplayLabel(changed).nameEn).toBe('Feishu calendar');
  for (const patch of [{access:'read'}, {enabled:false}, {access:'read',enabled:false}]) {
    const edited = {...changed,...patch};
    expect(sourceDisplayLabel(edited).nameEn).toBe('Feishu calendar');
    expect(edited).toMatchObject(patch);
    expect(sourceDisplayLabel({...edited,name:'产品排期'}).nameEn).toBe('产品排期');
  }
  expect(sourceDisplayLabel({...changed,id:'legacy-calendar-feishu-aaaaaaaaaaaa'}).nameEn).toBe(changed.name);
});

const date = '2026-12-14', zone = 'Asia/Shanghai';
const report = { first:date, timeZone:zone, coverage:['日历 · 未查全'], facts:[
  { name:'个人', events:[{ summary:'例会', start:'2026-12-14T01:00:00Z' }, { summary:'过期会', stale:true }] },
  { name:'本周', tasks:[{ summary:'到期报告',dueAt:'2026-12-13T16:01:00Z', status:'open' },
    { summary:'已完成事项', status:'completed', dueDate:date }, { summary:'过期任务',dueDate:date,stale:true }, { summary:'未来任务',dueDate:'2026-12-16' }] }] };

it('按本人时区只列今日实际日程与到期，中英文都保留资料缺口与原始工作内容', () => {
  const previous = { missing:['review'], progress:[] };
  const copy = morningCopy(report, previous);
  expect(copy).toContain('09:00');
  expect(copy).toContain('例会');
  expect(copy).toContain('到期报告');
  expect(copy).toContain('未查全');
  expect(copy).toContain('昨日未记录复盘');
  expect(copy).not.toMatch(/已完成事项|过期会|过期任务|未来任务/);
  const en = morningCopy({ ...report, coverageEn: ['Calendar · partial results'] }, previous, true);
  expect(en).toContain('09:00 例会');
  expect(en).toContain('Due today');
  expect(en).toContain('到期报告');
  expect(en).toContain('partial results');
  expect(en).toContain('No review was recorded yesterday');
  expect(en).not.toMatch(/已完成事项|过期会|过期任务|未来任务|未核实|未列入|未查全/);
});

it('昨日复盘后撤销交办或移除成果来源，晨报只列仍可核验的原采纳项，不改写历史', async () => {
  const f = await routingFixture({ stubLark: true, config: { enabledWorkers: ['calendar', 'tasks', 'skill', 'digest'],
    extraBusinessSkills: ['daily-planning'] } });
  try {
    const { rt, repos } = f, { timeZone } = rt.config;
    const date = localDay(new Date(), timeZone, -1).date;
    const day = { date, timeZone }, planId = `day:${timeZone}:${date}`, reviewId = `review:${timeZone}:${date}`;
    const source = (await rt.workspaceSources.registry.list()).entries.find(row => row.domain === 'todo');
    expect((await rt.workspaceSources.registry.check(source.id)).state).toBe('verified');
    const target = await rt.workspaceSources.registry.storedReadTarget(source.id);
    const observedAt = new Date().toISOString(), nativeId = 'contract';
    const proof = { kind: 'todo', id: sourceObjectId(target, nativeId), purpose: 'fulfills',
      observation: { ...target, kind: 'todo', nativeId, observedAt, status: 'completed' } };
    const work = await repos.workItems.insert({ id: 'proposal', origin: 'local', role: 'memo', parent_session_id: 'parent',
      title: '报价', instruction: '核对', delivery: 'local:parent', status: 'completed' });
    const items = [
      { id: 'price', title: '保密报价', references: [{ kind: 'work', id: work.id, purpose: 'context',
        observation: { kind: 'work', observedAt } }] },
      { id: 'sign', title: '签约', references: [] },
      { id: 'draft', title: '原版提纲', references: [] },
    ];
    const progress = (itemId, detail) => ({ itemId, detail, status: 'progress', evidence: 'owner',
      confirmationSource: { kind: 'session', sourceId: 'parent', messages: [{ id: itemId, text: detail }] }, confirmationMessageId: itemId });
    const results = [progress('draft', '写好第一节'), { ...progress('sign', '甲方已回复'), outcomeEvidence: [proof] },
      progress('price', '底价待确认')];
    await repos.workPlanning.save(planId, 0, { ...day, items, accepted: { revision: 1, items } }, 'adopt', 'original');
    await repos.workPlanning.save(reviewId, 0, { ...day, acceptedRevision: 1, results }, 'review', 'review');
    await repos.workPlanning.save(planId, 1, { ...day, accepted: { revision: 2, items: [{ ...items[2], title: '后来改版' }] } }, 'adopt', 'later');
    const query = vi.spyOn(rt.workspaceSources.todos, 'query');
    const preview = () => rt.ownerWorkspace.desktop({ workspaceBinding: rt.workspaceBinding, op: 'morning_preview',
      schedule: { repeat: 'daily', time: '08:00', channel: 'none', voice: false } });
    const before = await preview();
    expect(before.text).toContain('保密报价 · 底价待确认');
    expect(before.text).toContain('签约 · 甲方已回复');
    expect(before.textEn).toContain('签约 · 甲方已回复');
    expect(before.textEn).toContain('Feishu task list');
    expect(query).toHaveBeenCalledTimes(1);
    // The registered list is still readable locally, but is outside this schedule's original scope.
    vi.spyOn(rt.repos.digests, 'listPlans').mockResolvedValueOnce([{ id: 'prior', kind: 'morning', status: 'paused',
      task_authorization: { skill: {}, readTargets: [{ ...target, resource: { ...target.resource, id: 'other-list' } }] } }]);
    const restricted = await preview();
    expect(restricted.textEn).toContain('original schedule');
    expect(restricted.text + restricted.textEn).not.toMatch(/签约|甲方已回复/);
    expect(restricted.text).toContain('保密报价 · 底价待确认');
    expect(query).toHaveBeenCalledTimes(1);
    await f.rows("update pa24.work_item set mandate_state = 'revoked' where id = $1", [work.id]);
    await f.rows('update pa24.source_registration set removed = true where id = $1', [source.id]);
    const after = await preview();
    for (const copy of [after.text, after.textEn]) {
      expect(copy).toContain('原版提纲 · 写好第一节');
      expect(copy).not.toMatch(/保密报价|底价待确认|签约|甲方已回复|后来改版/);
    }
    expect(after.text).toMatch(/昨日.*授权.*未列入/);
    expect(after.textEn).toMatch(/access to a source or assignment/);
    expect((await repos.workPlanning.get(reviewId)).content.results).toEqual(results);
  } finally { await f.cleanup(); }
});

it('缺少原采纳版本、平台成果证据或本人确认依据时，不能将复盘结论写进晨报', async () => {
  const f = await fixture();
  try {
    const { rt } = f;
    await rt.start();
    await rt.bind(await f.workspace('morning-evidence'), true, null);
    const { timeZone } = rt.config, date = localDay(new Date(), timeZone, -1).date;
    const items = ['platform', 'owner', 'unknown'].map(id => ({ id, title: '历史标题' + id, references: [] }));
    const results = items.map(({ id }) => ({ itemId: id, detail: '历史说明' + id, status: 'completed', evidence: id }));
    const preview = () => rt.ownerWorkspace.desktop({ workspaceBinding: rt.workspaceBinding, op: 'morning_preview',
      schedule: { repeat: 'daily', time: '08:00', channel: 'none', voice: false } });
    await rt.repos.workPlanning.save(`review:${timeZone}:${date}`, 0, { date, timeZone, acceptedRevision: 1, results }, 'review', 'review');
    const orphan = await preview();
    expect(orphan.text).toMatch(/原采纳项/);
    expect(orphan.textEn).toContain('original accepted plan');
    await rt.repos.workPlanning.save(`day:${timeZone}:${date}`, 0, { date, timeZone, items, accepted: { revision: 1, items } }, 'adopt', 'adopt');
    const incomplete = await preview();
    expect(incomplete.text).toMatch(/缺少依据/);
    expect(incomplete.textEn).toContain('supporting evidence');
    for (const view of [orphan, incomplete]) expect(view.text + view.textEn).not.toMatch(/历史标题|历史说明/);
  } finally { await f.cleanup(); }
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
  const seen = {...sent,id:1,acceptance:{basis:'owner_visible'}};
  expect(trialStatus([seen,{...sent,id:2}])).toBe('accepted');
  expect(trialStatus([seen,{...sent,id:2}],new Set([2]))).toBe('owner');
  expect(trialStatus([{...sent,id:1},{...sent,id:2}],new Set([1]))).toBe('accepted');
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
    const view = await rt.ownerWorkspace.desktop({...args,op:'morning_preview'});
    expect(view.text).toMatch(/尚未接入|尚未核对/);
    expect(view.textEn).toContain('not connected or enabled');
    expect(view.textEn).not.toMatch(/[\u4e00-\u9fff]/);
    expect(view.enable.missing.length).toBeGreaterThan(0);
    expect(view.enable.fingerprint).toBeNull();
    await expect(rt.ownerWorkspace.desktop({...args,op:'morning_enable',requestId:randomUUID(),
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
    const api = (op, args = {}) => rt.ownerWorkspace.desktop({ op:'morning_'+op,workspaceBinding,...args });
    const initial = await api('read');
    expect(initial.voice).toMatchObject({available:false,cloud:true,speed:1.2});
    const schedule = {repeat:'weekly',weekdays:[5],time:'07:55',channel:'none',voice:false,timeZone:'Asia/Shanghai'};
    const input = {schedule,requestId:randomUUID(),expectedRevision:initial.revision};
    await expect(api('save',input)).rejects.toThrow();
    await expect(api('save',{...input,confirm:true,schedule:{...schedule,channel:'wecom',voice:true}})).rejects.toThrow(/仅可选飞书/);
    const saved = await api('save',{...input,confirm:true});
    expect((await api('read',{itemId:saved.itemId})).schedule).toEqual(schedule);
    const desktop = await rt.ownerWorkspace.desktop({op:'read',workspaceBinding});
    expect(desktop.gaps).toEqual([]);
    expect(desktop.items[0]).toMatchObject({briefSchedule:schedule});
    expect(desktop.undo).toBeTruthy();
    expect(await rt.repos.digests.listPlans()).toEqual([]);
    expect(await rt.repos.outbox.recent()).toEqual([]);
  } finally { await f.cleanup(); }
});

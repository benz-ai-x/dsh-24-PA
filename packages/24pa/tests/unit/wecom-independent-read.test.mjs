import { afterEach, beforeEach, expect, it } from 'vitest';
import { fixture } from '../helpers/runtime.mjs';
import { localDay } from '../../lib/calendar-time.js';
import { WecomCliError } from '../../lib/wecom.js';
import { effectiveSources } from '../../lib/source-config.js';

let f, state, calls;
const actor = () => ({ extra_identity_context: `授权真人用户身份： 名字：测试主人 ID：${state.owner} 机器人身份： 名字：测试机器人 ID：${state.bot}` });
const act = (op, input = {}) => f.rt.ownerWorkspace.desktop({ op, workspaceBinding: f.rt.workspaceBinding, ...input });
const preview = (service = 'calendar') => act('wecom_preview', { service });
const approve = (offer, input = {}) => act('wecom_confirm', { previewId: offer.previewId, organization: '示例组织', confirm: true, ...input });
const calendar = () => calls.filter(row => row.startsWith('calendar '));

beforeEach(async () => {
  f = await fixture();
  f.options.wecomCliBin = process.execPath; // Check the executable before running the boundary stand-in below.
  calls = [];
  state = { owner: 'u-person', bot: 'b-demo' };
  await f.rt.bind(await f.workspace('new', { storage: 'sqlite' }));
  f.rt.wecomChannels.wecomRun = async args => {
    calls.push(args.join(' '));
    if (args[0] === 'identity') return { raw: state.missing ? {} : actor(), data: {} };
    if (args[0] === 'todo') {
      if (state.todo) return { raw:actor(), data:{items:[{ todo_id:'task1', title:'汇总节奏', status:'proceed' }], has_more:false} };
      throw new WecomCliError('private', 'failed', 850002);
    }
    if (args.slice(0, 3).join(' ') !== 'calendar schedules list') throw Error('Unexpected command');
    if (state.expired) throw new WecomCliError('private', 'failed', 850003);
    if (state.swap) state.bot = 'another';
    const day = localDay(new Date(), 'Asia/Shanghai').date;
    return { raw: state.reply || {}, data: state.data || { schedule_list_count: 1, schedule_list: [{
      schedule_id: 'w1', subject: '唯一日程', begin_time: day + ' 09:00:00', end_time: day + ' 10:00:00',
      timezone: { timezone_id: 'Asia/Shanghai' }
    }] } };
  };
});
afterEach(async () => { await f.cleanup(); });

it('空白工作区先预览后查一次。旧入口和角色不变，新增待办未授权不影响已有日程', async () => {
  const before = structuredClone(f.rt.config);
  expect((await act('wecom_status')).calendar.state).toBe('unconfirmed');
  expect(calls).toEqual([]);
  const offer = await preview();
  expect(offer).toMatchObject({ state: 'confirmation', service: 'calendar', ownerId: 'u-person', authority: 'bot:b-demo' });
  expect(calendar()).toEqual([]);
  await expect(approve(offer, { confirm: false })).rejects.toThrow();
  await expect(approve(offer, { organization: '  ' })).rejects.toThrow();
  const result = await approve(offer);
  expect(result).toMatchObject({ state: 'verified', complete: true, source: { platform: 'wecom' }, items: [{ title: '唯一日程' }] });
  expect((await f.rt.ownerWorkspace.wecomStatus()).calendar.state).toBe('verified');
  expect(JSON.stringify(await f.rt.ownerWorkspace.wecomStatus())).not.toContain('唯一日程');
  expect((await act('read')).wecomRead.calendar).toMatchObject({ count:1, complete:true, result:{items:[{ title:'唯一日程' }]} });
  await expect(approve(offer)).rejects.toThrow();
  expect(calendar()).toHaveLength(1);
  expect(calls.every(value => /^(identity whoami|calendar schedules list )/.test(value))).toBe(true);
  expect(f.rt.config).toEqual(before);
  expect(await approve(await preview('todo'))).toMatchObject({ state: 'blocked', reason: 'unauthorized' });
  expect((await act('wecom_status')).calendar.state).toBe('verified');
  expect(calendar()).toHaveLength(1);
  await expect(f.rt.workspaceSources.registry.check('legacy-calendar-feishu')).resolves.toMatchObject({ state: 'failed' });
});
it('本人撤回、跨工作区、未核对组织及旧确认都不能查询', async () => {
  await approve(await preview());
  const offer = await preview();
  await expect(approve(offer, { organization: '未知公司' })).rejects.toThrow();
  await act('wecom_revoke', { confirm: true });
  await expect(approve(offer)).rejects.toThrow();
  expect((await f.rt.ownerWorkspace.wecomStatus()).calendar.state).not.toBe('verified');
  expect(JSON.stringify(await act('read'))).not.toContain('唯一日程');
  const old = await preview();
  await f.rt.bind(await f.workspace('other', { storage: 'sqlite' }));
  await expect(approve(old)).rejects.toThrow();
  expect(calendar()).toHaveLength(1);
});
it.each(['owner','bot'])('预览后替换 %s 阻止发起查询', async field => {
  const offer = await preview();
  state[field] = 'replacement';
  expect(await approve(offer)).toMatchObject({ state: 'blocked' });
  expect(calendar()).toEqual([]);
});
it.each(['swap','reply','expired','missing'])('身份中途改变、回执冲突或过期不显示旧日程 · %s', async field => {
  await approve(await preview());
  const offer = await preview();
  state[field] = field==='reply' ? { extra_identity_context: '授权真人用户身份：名字：他人 ID：other 机器人身份：名字：机器人 ID：b-demo' } : true;
  const result = await approve(offer);
  expect(result.state).toBe('blocked');
  expect(JSON.stringify(result)).not.toMatch(/唯一日程|private/);
  expect((await f.rt.ownerWorkspace.wecomStatus()).calendar.state).not.toBe('verified');
  expect(JSON.stringify(await act('read'))).not.toContain('唯一日程');
});
it('按本次交办关联回执，变更绑定或失效后不回显。平台撤权的更新覆盖旧观察', async () => {
  const details = { requestId:'original-goal', expectedRevision:0, timeZone:'Asia/Shanghai', text:'帮我查企微日程和待办。' };
  details.requestId = (await act('goal_preview', details)).requestId;
  const { state:goal } = await act('goal_save', { ...details, confirm:true });
  const request = { service:'calendar', goalId:goal.items[0].sourceId };
  await expect(act('wecom_preview', { service:'calendar', goalId:'other' })).rejects.toThrow();
  const offer = await act('wecom_preview', request);
  await expect(approve(offer, { goalId:'other-goal' })).rejects.toThrow();
  await approve(offer, request);
  const saved = (await act('read')).wecomRead.calendar;
  expect(saved.goalId).toBe(request.goalId);
  expect(saved.result.items[0].title).toBe('唯一日程');
  state.todo = true;
  const todo = await act('wecom_preview', { service:'todo', goalId:request.goalId });
  expect(await approve(todo, { goalId:request.goalId })).toMatchObject({state:'partial', items:[{title:'汇总节奏'}]});
  await f.rt.repos.health.save({ scope:'wecom.calendar', configVersion:f.rt.connectionVersion(), checkedAt:new Date(Date.now()+50).toISOString(),
    state:'fault', message:'未授权', coverage:'', impact:'', nextSteps:[], detail:{ result:'unauthorized' } });
  expect((await act('read')).wecomRead.calendar.state).toBe('stale');
  expect(JSON.stringify(await act('read'))).not.toContain('唯一日程');
});
it('授权过期回到同一次交办，暂缓再继续不会重查或误报已完成', async () => {
  const details = { text:'先查企微日程和待办',requestId:'expired-goal',expectedRevision:0,timeZone:'Asia/Shanghai' };
  details.requestId = (await act('goal_preview', details)).requestId;
  const { state:goal } = await act('goal_save',{ ...details,confirm:true });
  const { sourceId:goalId,id } = goal.items[0];
  const request = { service:'calendar',goalId };
  const offer = await act('wecom_preview',request);
  expect(offer.state).toBe('confirmation');
  await act('edit',{id,expectedRevision:1,requestId:'pause-calendar',patch:{paused:true}});
  await expect(approve(offer,request)).rejects.toThrow();
  expect(calendar()).toEqual([]);
  await act('edit',{id,expectedRevision:2,requestId:'resume-calendar',patch:{paused:false}});
  await expect(approve(offer,request)).rejects.toThrow();
  expect(calendar()).toEqual([]);
  state.expired = true;
  const fresh = await act('wecom_preview',request);
  expect(await approve(fresh,request)).toMatchObject({state:'blocked',reason:'expired'});
  const saved = (await act('read')).wecomRead;
  expect(saved.calendar).toMatchObject({goalId,state:'blocked',reason:'expired'});
  expect(saved.calendar.result).toBeUndefined();
  expect(saved.todo.state).toBe('unconfirmed');
  expect(calendar()).toHaveLength(1);
});
it('只有完整零结果可称查空。还有下一页的空列表只标部分读取', async () => {
  state.data = { schedule_list_count: 0 };
  expect(await approve(await preview())).toMatchObject({ state: 'verified', complete: true, items: [] });
  state.data = { schedule_list_count: 0, has_more: true };
  expect(await approve(await preview())).toMatchObject({ state: 'partial', complete: false });
});
it('已有双平台按原登记查询，不改默认值或项目绑定，已停用来源不能开新范围', async () => {
  const sources = effectiveSources({ ...f.rt.config, ownerOpenId: 'old', tasklistId: 'list' });
  sources.entries.push({ ...sources.entries[0], id: 'wx', ownerId: state.owner, name: '授权范围A', platform: 'wecom',
    resourceKind: 'authorized_scope', resourceId: 'authorized', access: 'read' });
  sources.mappings.push({ domain: 'calendar', kind: 'project', name: '资料', sourceId: 'legacy-calendar-feishu' });
  const old = { storage: 'sqlite', mode: 'feishu', ownerOpenId: 'old', tasklistId: 'list', folderToken: 'folder', sources };
  await f.rt.bind(await f.workspace('existing', old));
  const before = structuredClone(f.rt.config);
  expect(await approve(await preview())).toMatchObject({ source: { id: 'wx', name: '授权范围A' }, items: [{ title: '唯一日程' }] });
  expect(f.rt.config).toEqual(before);
  sources.entries.at(-1).enabled = false;
  await f.rt.bind(await f.workspace('disabled', old));
  expect(await preview()).toMatchObject({ state: 'blocked' });
  expect(calendar()).toHaveLength(1);
});

it('同一会话的两次交办各自保留当时的范围与结果，其他入口只见摘要，撤权同时清除', async () => {
  const request = async (requestId, expectedRevision) => {
    const details = { requestId, expectedRevision, timeZone:'Asia/Shanghai', text:'查今天的企微日程' };
    details.requestId = (await act('goal_preview', details)).requestId;
    const { state:goal } = await act('goal_save',{ ...details, confirm:true });
    const goalId = goal.items.at(-1).sourceId;
    await approve(await act('wecom_preview',{ service:'calendar', goalId }),{ goalId });
    return goalId;
  };
  const first = await request('first-check',0);
  state.data = { schedule_list_count:0 };
  const second = await request('second-check',1);
  expect((await act('read')).wecomRead.calendar).toMatchObject({ goalId:second, count:0, complete:true,
    earlier:[{ goalId:first, result:{items:[{title:'唯一日程'}]} }] });
  expect((await act('wecom_status')).calendar).not.toHaveProperty('earlier');
  expect(JSON.stringify(await f.rt.ownerWorkspace.wecomStatus())).not.toContain('唯一日程');
  await act('wecom_revoke',{confirm:true});
  expect(JSON.stringify(await act('read'))).not.toContain('唯一日程');
});

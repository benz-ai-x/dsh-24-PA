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
    const call = (op, args={}) => rt.desktopWorkspace({op, workspaceBinding:rt.workspaceBinding, expectedRevision:0, ...args});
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
  null, [], {}, {intent:'shell'}, {intent:'prepare'}, {intent:'prepare',accounts:['other']},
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

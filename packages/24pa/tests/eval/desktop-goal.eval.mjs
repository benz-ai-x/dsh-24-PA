import { expect, it } from 'vitest';
import { desktopGoal, asksForWecomRead as asks } from '../../lib/desktop-goal.js';
import { replay } from './replay.mjs';

const desktopRoute = text => replay(text, 'desktop').intent === 'application' ? 'personalSkill' : 'other';
const asksForWecomRead = (text, service) => asks(replay(text, 'desktop'), service);

const parse = text => desktopGoal(replay(text, 'desktop'), text, 'same-request', 'Asia/Shanghai');
const titles = text => parse(text).map(s => s.title);

it.each([
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书并停止发送到其他渠道。',
  '先查企微日程和待办，跳过飞书任务，以后工作日早八点把晨报发到飞书。',
  '帮我接入飞书、企业微信和个人微信。日程和待办用企业微信，工作日早上八点把晨报发到飞书。跳过飞书的资料授权。',
  '用飞书查日程和待办，每天早上八点把晨报发到飞书。停止发送语音，只发文字。',
  '用飞书查日程和待办，每天早上八点把语音晨报发到飞书。停止发送语音，只发文字。',
  '用飞书查日程和待办，每天早上八点把晨报发到飞书。停止发送语音并只发文字。',
  '用飞书查日程和待办，每天早上八点把晨报发到飞书。只发文字，跳过语音。',
  '用飞书查日程和待办，每天早上八点把晨报发到飞书。只发文字，跳过语音版。',
  '帮我接入飞书、企业微信和个人微信。日程和待办用企业微信，工作日早上八点把晨报发到飞书。跳过飞书文档授权。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过飞书的文档授权。',
  '用飞书查日程和待办，每天早上八点把晨报发到飞书。跳过飞书文档的授权。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过飞书表格和腾讯文档授权。',
  '帮我接入飞书、企业微信和个人微信。日程和待办用企业微信，工作日早上八点把晨报发到飞书。跳过飞书知识库和文档授权。',
  '帮我接入飞书、企业微信和个人微信。日程和待办用企业微信，工作日早上八点把晨报发到飞书。跳过飞书《收件记录》文档授权。',
  '帮我接入飞书、企业微信和个人微信。日程和待办用企业微信，工作日早上八点把晨报发到飞书。跳过飞书的渠道分析文档授权。',
  '帮我接入飞书、企业微信和个人微信。日程和待办用企业微信，工作日早上八点把晨报发到飞书。跳过飞书《渠道和客户》文档授权。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过企微的晨报收件和飞书文档授权。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过企微的晨报收件和飞书《渠道和客户》文档授权。',
  '帮我接入飞书、企业微信和个人微信。日程和待办用企业微信，工作日早上八点把晨报发到飞书。跳过企微收件还有飞书的《项目清单》文档授权。',
  '帮我接入飞书、企业微信和个人微信。日程和待办用企业微信，工作日早上八点把晨报发到飞书。跳过飞书文档授权但保留飞书收件。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过飞书文档授权但保留飞书晨报收件。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过企微《晨报发送记录》文档授权。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过企微《语音晨报发送记录》文档授权。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过飞书文档授权但保留飞书收件、停发其他渠道的通知。',
  '每天早上八点发晨报，跳过飞书文档授权但保留飞书晨报推送、跳过听记。',
  '每天早上八点发晨报，跳过飞书文档授权但保留该账号的晨报推送。',
  '每天早上八点把晨报发到飞书，跳过飞书文档授权及该账号的文档通知。',
  '每天早上八点把晨报发到飞书，跳过飞书文档授权和该账号的文档同步还有文档更新通知、企微通知。',
  '每天早上八点把晨报发到飞书，跳过企微文档授权但保留企微通知、停发其他渠道的文档通知。',
  '每天早上八点把晨报发到飞书，跳过企微文档授权但保留企微通知，停发其他渠道的文档通知。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过企微文档授权但保留企微通知、停发其他渠道的文档更新通知。',
  '每天早上八点发晨报，跳过飞书文档授权但保留飞书收取晨报。',
  '每天早上八点发晨报，跳过飞书《项目进度》文档授权但保留飞书收取晨报。',
  '每天早上八点发晨报，跳过飞书《不用接入》文档授权但保留飞书收取晨报。',
  '每天早上八点把晨报发到飞书，停发飞书文档通知。',
  '每天早上八点把晨报发到飞书，停止发送飞书文档通知。',
  '每天早上八点把晨报发到飞书，停止推送飞书文档通知。',
  '每天早上八点把晨报发到飞书，停发飞书和企微的文档通知。',
  '每天早上八点发晨报，请把文字版发到飞书。',
  '每天早上八点发晨报，文字版发到飞书即可。',
  '每天早上八点发晨报，文字版发到飞书给我。',
  '每天早上八点发晨报，文字版发到飞书就行。',
  '每天早上八点发晨报，文字版请发到飞书。',
  '每天早上八点发晨报，把文字版发到飞书即可。',
  '每天早上八点把晨报发到飞书，语音版停止推送到飞书。',
  '每天早上八点把晨报发到飞书，语音版请停止推送到飞书。',
  '每天早上八点把晨报发到飞书，文档通知改用企微发送。',
  '每天早上八点把晨报发到飞书并将日程提醒改用企微发送。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，其他通知改发到企微。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，日历提醒改发到企微。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，日程提醒都改发到企微。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过飞书《日程提醒改发到企微》文档授权。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，停止给企微发文字晨报。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，停止通过企微发送晨报。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，停止给企微发文字版晨报。',
  '每天早上八点把晨报发到飞书，停止给飞书发语音版晨报。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，停止给企微发语音晨报。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，文字版停止推送到企微。',
  '每天早上八点把晨报发到飞书，停发飞书文档通知并停发企微文档通知。',
  '每天早上八点发晨报，文字版发到飞书，停止把语音版晨报发到飞书。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，停发其他渠道的通知，停止把晨报推到企微。',
  '每天早上八点发晨报，跳过飞书文档授权但保留飞书收件，停发其他渠道的通知，停发飞书的文档通知。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，停发其他渠道的晨报。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，停发其他渠道的通知。',
  '每天早上八点把晨报发到飞书并跳过飞书文档授权但保留飞书收件。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书并跳过飞书文档授权但保留飞书收件。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过企微文档授权和该账号的文档通知还有晨报收件。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过企微文档授权但保留晨报、停发个人微信通知。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过企微文档授权但保留上述晨报推送、跳过听记。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过飞书文档授权及该账号的文档通知和企微晨报通知。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过飞书文档授权和该账号的文档更新通知、企微的晨报通知。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过飞书文档授权和企微这个账号的晨报通知。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，跳过企微收件、该账号的文档授权和飞书文档授权。',
])('保留指定的飞书文字晨报 %s', text => {
  const items = parse(text);
  expect(items.map(item => item.title)).not.toContain('voice');
  expect(items.at(-1)).toMatchObject({ kind:'brief', target:'feishu', time:'08:00' });
  expect(items.at(-1).excludedChannels ?? []).not.toContain('feishu');
});

it.each(['跳过','请先跳过'])('飞书晨报%s企微时只排除企微', skip => {
  const goal = parse('用飞书查日程和待办，每天早上八点把晨报发到飞书并'+skip+'企微。');
  expect(goal.at(-1)).toMatchObject({ kind:'brief', target:'feishu', excludedChannels:['wecom'] });
});

it.each(['不授权飞书收取晨报。','跳过飞书收件和腾讯文档授权。','跳过飞书渠道和腾讯文档授权。',
  '跳过飞书收取晨报和腾讯文档授权。','跳过飞书的晨报收件和腾讯文档授权。',
  '跳过飞书作为收件渠道的授权和腾讯文档授权。','跳过飞书收件但保留腾讯文档授权。',
  '跳过飞书收件还有腾讯文档授权。','跳过飞书《收件和归档》文档授权和飞书晨报收件。',
  '跳过飞书文档授权但保留企微收件、停发飞书通知。','跳过飞书文档授权但保留日历授权、跳过飞书通知。'])('明确拒绝飞书收件时不从偏好恢复 · %s', tail => {
  expect(parse('先查企微日程和待办，以后工作日早八点发晨报，'+tail).at(-1))
    .toMatchObject({ kind:'brief', excludedChannels:['feishu'] });
});

it('不授权飞书文档仍可单独核对飞书身份和收件', () => {
  const items = parse('帮我接入飞书、企业微信和个人微信。日程和待办用企业微信，工作日早上八点把晨报发到飞书。不授权飞书文档。');
  expect(items.map(item => item.title)).toContain('feishu');
  expect(items.at(-1)).toMatchObject({target:'feishu'});
});

it.each(['待办','待办查询','待办事项'])('只查日程并跳过%s时不能用同一句话发起待办查询', skipped => {
  const text = '只查今天的企微日程并跳过'+skipped+'，不接飞书。';
  expect(titles(text)).toEqual(['calendar']);
  expect(asksForWecomRead(text, 'calendar')).toBe(true);
  expect(asksForWecomRead(text, 'todo')).toBe(false);
});

it.each(['现在改成语音晨报。','单独试听语音。'])('文字晨报后追加%s', tail => {
  expect(titles('用飞书查日程和待办，每天早上八点把晨报发到飞书，只发文字。'+tail))
    .toEqual(['feishu-calendar','feishu-todo','voice','工作晨报']);
});

it.each(['把语音晨报发到飞书','把语音版晨报发到飞书','通过飞书发送语音晨报','通过飞书发送文字版晨报和语音版晨报'])('先试听不取消同句明确要求投递的%s', action => {
  const steps = parse('每天早上八点'+action+'前先试听。');
  expect(steps.map(item => item.title)).toEqual(['voice','工作晨报']);
  expect(steps[0].listenOnly).toBeUndefined();
});

it.each(['晨报通知','文档通知和晨报通知'])('文档授权后同一账号的%s限制不影响企微收件', notices => {
  const steps = parse('先查企微日程和待办，以后工作日早八点把晨报发到企微，跳过飞书文档授权及该账号的'+notices+'。');
  expect(steps.at(-1)).toMatchObject({target:'wecom',excludedChannels:['feishu']});
});

it('同一账号的文档同步和晨报收件都跳过', () => {
  expect(parse('每天早上八点发晨报，跳过飞书文档授权和该账号的文档同步、晨报收件。').at(-1))
    .toMatchObject({kind:'brief',excludedChannels:['feishu']});
});

it.each(['飞书收件、','飞书收取晨报、','飞书收件，','飞书收取晨报，','通过飞书收取晨报、'])('停发其他渠道时保留%s且不能恢复企微或微信偏好', inbox => {
  const plan = parse('每天早上八点发晨报，跳过飞书文档授权但保留'+inbox+'停发其他渠道的通知。').at(-1);
  expect(plan.target).toBe('feishu');
  expect(plan.excludedChannels).toEqual(expect.arrayContaining(['wecom','weixin']));
  expect(plan.excludedChannels).not.toContain('feishu');
});

it.each(['晨报','定时推送'])('只保留飞书收取晨报而停发其他渠道的%s', notice => {
  const plan = parse('每天早上八点发晨报，跳过飞书文档授权但保留飞书收取晨报、停发其他渠道的'+notice+'。').at(-1);
  expect(plan.target).toBe('feishu');
  expect(plan.excludedChannels).toEqual(expect.arrayContaining(['wecom','weixin']));
});

it.each(['改发到企微','还是改发到企微吧'])('保留收件后又明确%s时按最后的要求', change => {
  const plan = parse('每天早上八点发晨报，跳过飞书文档授权但保留飞书收取晨报，'+change+'。').at(-1);
  expect(plan.target).toBe('wecom');
});

it.each(['停止把晨报发到企微','停止给企微发晨报','停止向企微推送晨报','停发企微晨报'])('保留收件后的%s不是新去向', stop => {
  const plan = parse('每天早上八点发晨报，跳过飞书文档授权但保留飞书收取晨报，'+stop+'。').at(-1);
  expect(plan.target).toBe('feishu');
  expect(plan.excludedChannels).toContain('wecom');
});

it('停发其他渠道后还明确停发飞书', () => {
  const plan = parse('每天早上八点发晨报，跳过飞书文档授权但保留飞书收取晨报，停发其他渠道的晨报、停发飞书。').at(-1);
  expect(plan.target).toBeUndefined();
  expect(plan.excludedChannels).toContain('feishu');
});

it('同一停发动作可以列出多个收件方', () => {
  const plan = parse('每天早上八点把晨报发到飞书，停止给飞书和企微发晨报。').at(-1);
  expect(plan.target).toBeUndefined();
  expect(plan.excludedChannels).toEqual(expect.arrayContaining(['feishu','wecom']));
});

it.each(['改用企微发送','改发企微','改发到企业微信上','改发到我的企微','改发到企微就可以了','改发到企微并停发其他渠道的通知',
  '以后改发到企微','后续改发到企微','请把晨报改发到企微','以后改发到企微，停发其他渠道的通知','停止发到飞书后改为发到企微'])('改发时按新收件方核对其他渠道 · %s', change => {
  const plan = parse('先查企微日程和待办，以后工作日早八点把晨报发到飞书，'+change+'。').at(-1);
  expect(plan.target).toBe('wecom');
  if (change.includes('停发')) expect(plan.excludedChannels).toEqual(expect.arrayContaining(['feishu','weixin']));
});

it.each(['只保存在本地但日程提醒改发到企微','只保存在工作区、日程提醒改发到企微'])('独立提醒不能解除本地限制 · %s', end => {
  const local = parse('每天早上八点生成晨报，'+end+'。');
  expect(local.at(-1).excludedChannels).toEqual(expect.arrayContaining(['wecom','feishu','weixin']));
});

it('日程提醒的渠道不改变晨报的资料与保存范围', () => {
  expect(titles('只查今天的企微日程，不接飞书，待办提醒改用企微发送。')).toEqual(['calendar']);
  const denied = parse('先查企微日程和待办，以后工作日早八点把晨报发到飞书，不要再发到飞书但日程提醒改发到企微。');
  expect(denied.at(-1).excludedChannels).toContain('feishu');
  expect(titles('每天早上八点把晨报发到飞书，日程提醒改用企微发送。')).toEqual(['工作晨报']);
});

it('独立任务提醒不要求读取待办', () => {
  expect(titles('只查今天的企微日程，不接飞书，任务提醒改用企微发送。')).toEqual(['calendar']);
});

it.each(['跳过企微《待办提醒改用企微发送》文档授权','跳过腾讯文档《待办提醒改用企微发送》'])('文档标题不增加待办读取 · %s', note => {
  expect(titles('只查今天的企微日程，不接飞书，'+note+'。')).toEqual(['calendar']);
});

it.each(['跳过飞书《日程提醒改用飞书发送》文档授权','不读腾讯文档《日程提醒改发到飞书》',
  '不读飞书《日程提醒改发到企微》文档','跳过飞书文档《日程提醒改发到飞书》的授权'])('标题不改变日程平台或晨报去向 · %s', note => {
  const text = '先查企微日程和待办，以后工作日早八点把晨报发到飞书，'+note+'。';
  const items = parse(text);
  expect(items.map(s => s.title)).toEqual(['calendar','todo','工作晨报']);
  expect(items.at(-1)).toMatchObject({target:'feishu',quote:text});
});

it.each(['不读《待办清单》文档','不读企微文档《待办清单》'])('排除文档仍保留独立日程读取 · %s', note => {
  expect(titles('只查今天的企微日程，不接飞书，'+note+'。')).toEqual(['calendar']);
});

it.each(['不读飞书文档《待办》','不读飞书《待办》文档'])('指定文档不影响飞书接入 · %s', note => {
  const base = '帮我接入飞书、企业微信和个人微信。日程和待办用企业微信，工作日早上八点把晨报发到飞书。';
  expect(titles(base+note+'。')).toEqual(titles(base));
});

it('不读飞书文档可保留独立日程及待办', () => {
  const base = '用飞书查日程和待办，每天早上八点把晨报发到飞书。';
  expect(titles(base+'不读飞书文档《日程提醒改发到企微》。')).toEqual(titles(base));
});

it.each([
  '只查今天的企微日程，不接飞书，暂时不要读取企微任何资料或文档。',
  '先查企微日程和待办，以后工作日早八点把晨报发到飞书，不要再读企微的任何资料和文档。',
])('整个平台禁读时没有读取步骤，也不查身份 · %s', text => {
  for (const key of ['calendar','todo']) {
    expect(asksForWecomRead(text,key)).toBe(false);
    expect(titles(text)).not.toContain(key);
  }
});

it('读取文档与另一项接入同时被拒绝时保留两项排除', () => {
  expect(titles('帮我接入飞书和企微，不要接飞书或查看文档。')).toEqual(['wecom']);
  const steps = titles('帮我接入飞书、企业微信、个人微信、听记和腾讯文档。日程和待办用企微，每天早上八点把语音晨报发到飞书。不读听记和腾讯文档。');
  expect(steps).not.toContain('minutes');
  expect(steps).not.toContain('docs');
  expect(steps).toHaveLength(6);
});

it.each(['取消周报','周报不要做了'])('取消周报后按晨报的通知要求改发 · %s', cancel => {
  expect(parse(cancel+'。先查企微日程和待办，以后工作日早八点把晨报发到飞书，晨报的定时任务通知改发到企微。').at(-1).target).toBe('wecom');
});

it('其他晨报的通知不改变本报告的收件方', () => {
  const steps = parse('先查企微日程和待办，以后工作日早八点把晨报发到飞书，其他晨报的定时任务通知改发到企微。');
  expect(steps.at(-1).target).toBe('feishu');
});

it('晨报的定时任务通知沿用本报告的操作', () => {
  const steps = parse('先查企微日程和待办，以后工作日早八点把晨报发到飞书，晨报的定时任务通知改发到企微。');
  expect(steps.at(-1).target).toBe('wecom');
});

it.each(['只发文字版到企微','把文字版发到企微'])('停发语音和改发文字写在一起时仍核对文字的收件方 · %s', written => {
  const steps = parse('帮我接入飞书、企业微信、个人微信、听记和腾讯文档。日程和待办用企微，每天早上八点把语音晨报发到飞书。别发语音版并'+written+'，停发其他渠道。');
  expect(steps.at(-1).target).toBe('wecom');
  expect(steps.map(s => s.title)).not.toContain('voice');
});

it('单独改发日程提醒时保留飞书语音晨报', () => {
  const steps = parse('帮我接入飞书、企业微信、个人微信、听记和腾讯文档。日程和待办用企微，每天早上八点把语音晨报发到飞书。日程提醒都改用企微发送。');
  expect(steps.at(-1).target).toBe('feishu');
  expect(steps.find(s => s.title === 'voice')).toMatchObject({kind:'goal'});
});

it('明确试听后不要语音版仍可试听', () => {
  const steps = parse('每天早上八点把晨报发到飞书，先试听语音，不要语音版。');
  expect(steps[0]).toMatchObject({title:'voice',listenOnly:true});
  expect(steps.at(-1).target).toBe('feishu');
});

it('同一句先给出原渠道再改发时只取新收件方', () => {
  expect(parse('每天早上八点把晨报发到飞书后改发到企微。').at(-1).target).toBe('wecom');
});

it.each(['停止把语音版推送到企微','文字版停止推送到企微','文字版晨报停止推送到企微','文字版晨报请停止推送到企微'])('%s不取消飞书语音', stop => {
  const steps = parse('每天早上八点把语音晨报发到飞书，'+stop+'。');
  expect(steps.at(-1).target).toBe('feishu');
  expect(steps[0].title).toBe('voice');
  expect(steps[0].listenOnly).toBeUndefined();
});

it.each(['、停发其他渠道的通知和飞书的晨报通知','，停发其他渠道的通知和飞书的晨报','，停发其他渠道的通知，停发飞书晨报'])('停发其他渠道之外又明确停发飞书，不恢复收件 · %s', stops => {
  const plan = parse('每天早上八点发晨报，跳过飞书文档授权但保留飞书收件'+stops+'。').at(-1);
  expect(plan.target).toBeUndefined();
  expect(plan.excludedChannels).toEqual(expect.arrayContaining(['feishu','wecom','weixin']));
});

it('文档通知后面的晨报通知仍指向该账号', () => {
  expect(parse('每天早上八点把晨报发到企微，跳过飞书文档授权及该账号的文档通知还有晨报通知。').at(-1))
    .toMatchObject({target:'wecom',excludedChannels:['feishu']});
});

it.each(['读取日程','查日程'])('保留日历权限并%s仍能单独停发', read => {
  const plan = parse('每天早上八点发晨报，跳过飞书文档授权但保留日历权限并'+read+'、停发飞书通知。').at(-1);
  expect(plan.excludedChannels).toEqual(['feishu']);
});

it.each(['晨报通知','通知记录','晨报推送记录'])('文档标题中的%s不代表停发', name => {
  const steps = parse('先查企微日程和待办，以后工作日早八点把晨报发到企微，跳过飞书《'+name+'》文档授权。');
  expect(steps.at(-1)).toMatchObject({target:'wecom'});
});

it.each(['把语音版晨报留在本地、把文字版晨报发到飞书','把语音晨报关掉、把文字晨报发到飞书'])('语音没有指定投递时只试听 · %s', action => {
  const steps = parse('每天早上八点先试听再'+action+'。');
  expect(steps[0]).toMatchObject({title:'voice',listenOnly:true});
});

it.each(['跳过飞书《项目》文档授权和该账号、企微的通知','跳过飞书《项目清单》文档授权及该账号的晨报通知和企微通知',
  '跳过飞书文档授权及该账号的文档通知还有晨报通知、企微通知',
  '跳过飞书文档授权但保留日历授权并停发飞书通知、停发企微通知'])('保留同一账号和另一账号的两项禁发 · %s', tail => {
  const plan = parse('先查企微日程和待办，以后工作日早八点把晨报发到飞书，'+tail+'。').at(-1);
  expect(plan.excludedChannels).toEqual(expect.arrayContaining(['wecom','feishu']));
  expect(plan.target).toBeUndefined();
});

it.each(['把语音晨报发到飞书再把文字晨报发到飞书','把语音版晨报发到飞书、把文字版晨报发到飞书',
  '把语音晨报推到飞书、把文字晨报发到飞书','把语音版晨报推到飞书、把文字版晨报发到飞书',
  '把语音晨报推到飞书、把文字晨报推到飞书'])('先试听再发两种格式 · %s', send => {
  const steps = parse('每天早上八点先试听再'+send+'。');
  expect(steps[0].title).toBe('voice');
  expect(steps[0].listenOnly).toBeUndefined();
});

it.each(['语音晨报再把文字版发到飞书、语音版也发到飞书','语音版晨报再把文字版推到飞书、语音版也推到飞书',
  '语音晨报再把文字版发到飞书、语音版也要发到飞书','语音版晨报再把文字版推到飞书、语音版也要推到飞书'])('试听后两个版本都要求发送 · %s', send => {
  const steps = parse('每天早上八点先试听'+send+'。');
  expect(steps[0].title).toBe('voice');
  expect(steps[0].listenOnly).toBeUndefined();
  expect(steps.at(-1).target).toBe('feishu');
});

it.each(['发送文字版晨报和语音版晨报','发送语音版晨报、发送文字版晨报','发语音晨报也发文字晨报'])('先试听再发两个版本时保留语音建议 · %s', send => {
  const steps = parse('每天早上八点先试听再通过飞书'+send+'。');
  expect(steps[0].title).toBe('voice');
  expect(steps[0].listenOnly).toBeUndefined();
});

it.each(['语音晨报','语音版晨报'])('通过飞书发文字，%s只试听', sample => {
  const steps = parse('每天早上八点通过飞书发送文字版晨报前先试听'+sample+'。');
  expect(steps[0]).toMatchObject({title:'voice',listenOnly:true});
  expect(steps.at(-1)).toMatchObject({kind:'brief',target:'feishu'});
});

it.each(['通过飞书发送文字版晨报','把文字版晨报发到飞书','只把文字版推到飞书','把文字版推到飞书','只发送文字版到飞书',
  '只推送文字版到飞书','仅发送文字版到飞书','把文字版发到飞书、停止把语音版推送到飞书',
  '把文字版发到飞书，停止把语音版推送到飞书','把文字版发到飞书、停止把语音版晨报推送到飞书',
  '把文字版发到飞书，停止把语音晨报推送到飞书','把文字版发到飞书，停止把语音版推到飞书'])('先试听语音再发送文字时不建议语音投递 · %s', send => {
  const steps = parse('每天早上八点先试听语音版晨报再'+send+'。');
  expect(steps[0]).toMatchObject({title:'voice',listenOnly:true});
  expect(steps.at(-1)).toMatchObject({kind:'brief',target:'feishu'});
});

it.each(['只发文字版','只发文字版晨报','只发文字版到飞书','只发文字版晨报到飞书','停止发送语音版',
  '请不要语音版','不用语音版','别发语音版并只发文字版','只把文字版推到飞书','只要文字版','别发语音版',
  '只发文字版晨报到飞书即可','不要语音版','只把文字版发到飞书','停发语音版'])('含语音和资料的例句追加%s后取消语音建议', format => {
  const steps = parse('帮我接入飞书、企业微信、个人微信、听记和腾讯文档。日程和待办用企微，每天早上八点把语音晨报发到飞书。'+format+'。');
  expect(steps.map(item => item.title)).not.toContain('voice');
  expect(steps.at(-1).target).toBe('feishu');
});

it.each([
  ['帮我接入飞书和企微', ['wecom', 'feishu']],
  ['企业微信、飞书都帮我连上', ['wecom', 'feishu']],
  ['请把企微和飞书接起来', ['wecom', 'feishu']],
  ['Connect Feishu and WeCom', ['wecom', 'feishu']],
  ['Link WeCom and Lark', ['wecom', 'feishu']],
  ['只帮我查今天的企微日程，不接飞书。', ['calendar']],
  ['只查今天的企微日程，不接飞书', ['calendar']],
  ['只查企微日程不要看待办', ['calendar']],
  ['不要接入飞书，只查今天的企微日程', ['calendar']],
  ["Only check today's WeCom calendar, without Feishu", ['calendar']],
  ['用飞书查日程和待办，每天早上八点把晨报发到飞书。', ['feishu-calendar', 'feishu-todo', '工作晨报']],
  ['帮我接入飞书、企业微信、个人微信、听记和腾讯文档。日程和待办用企微，每天早上八点把语音晨报发到飞书。',
    ['calendar', 'todo', 'feishu', 'weixin', 'minutes', 'docs', 'voice', '工作晨报']],
  ['帮我接入飞书、企业微信和个人微信。日程和待办用企业微信，工作日早上八点把晨报发到飞书。',
    ['calendar', 'todo', 'feishu', 'weixin', '工作晨报']],
  ['Connect Feishu, WeCom and WeChat. Use WeCom for my calendar and tasks, and send a morning brief to Feishu at 8 am on weekdays.',
    ['calendar', 'todo', 'feishu', 'weixin', '工作晨报']],
  ['Connect Feishu, WeCom and WeChat. Check my WeCom calendar and tasks and send a morning brief to Feishu at 8 am on weekdays.',
    ['calendar', 'todo', 'feishu', 'weixin', '工作晨报']],
  ['Only check my WeCom calendar today, without Feishu.', ['calendar']],
  ['Check my Feishu calendar and tasks. Send a morning brief to Feishu at 8 am daily.',
    ['feishu-calendar', 'feishu-todo', '工作晨报']],
  ['Connect Feishu, WeCom, WeChat, meeting notes and Tencent Docs. Check my WeCom calendar and tasks. Send a voice morning brief to Feishu at 8 am daily.',
    ['calendar', 'todo', 'feishu', 'weixin', 'minutes', 'docs', 'voice', '工作晨报']],
  ['Link meeting notes and Tencent Docs.', ['minutes', 'docs']],
  ['Connect Feishu, without meeting notes or Tencent Docs.', ['feishu']],
  ['工作日早上八点把晨报发到飞书', ['工作晨报']],
  ['Send me a Feishu brief at 8 am on weekdays', ['工作晨报']],
  ['先查企微日程和待办，以后工作日早八点把晨报发到飞书', ['calendar', 'todo', '工作晨报']],
  ['以后工作日早八点把晨报发到飞书，先查企微日程和待办', ['calendar', 'todo', '工作晨报']],
  ['Check my WeCom calendar and tasks, then send a morning brief to Feishu at 8 am on weekdays',
    ['calendar', 'todo', '工作晨报']],
])('按原话限定账号、读取范围和晨报草稿 · %s', (text, expected) => {
  const steps = parse(text);
  expect(titles(text)).toEqual(expected);
  expect(new Set(steps.map(s => s.sourceId)).size).toBe(1);
  expect(steps.every(s => s.quote === text)).toBe(true);
  expect(steps.filter(s => s.kind === 'goal').every(s => !s.target && !s.planId && !s.workId)).toBe(true);
  if (expected.includes('工作晨报')) expect(steps.at(-1)).toMatchObject({
    kind: 'brief', time: '08:00', target: 'feishu', repeat: /每天|daily/i.test(text) ? 'daily' : 'weekdays',
  });
});

it.each(['现在是不是已经配置好基础环境？', '企业微信接入了吗？', '只看飞书和企微的接入状态', '查一下飞书的连接情况',
  '飞书和企微', '如何接入飞书？', '不要接入', '别接入企微和飞书', '不要查企微日程', '不设置工作日晨报',
  '帮我看看飞书接入了没？', '飞书接上没有？', '帮我看看飞书接入没？', '我不希望飞书和企微接入', '我不希望接入飞书和企微', '我不想让你连接飞书和企微',
  'I do not want to connect Feishu or WeCom.', 'Did you connect Feishu yet?', 'Please check if I connected Feishu.',
  'Do not connect meeting notes or Tencent Docs.', 'Show me my meeting notes.', 'Do not connect Feishu and WeCom', 'Check the WeCom calendar connection status', 'Are we already connected to WeCom?',
  '今天很开心', '你好', '明天14:00安排产品讨论', '明天提醒我查企微日程', '在企微新建一个日程',
  '每周五只用飞书查日程和文档做周报', '每周五用企微查日程和待办做周报',
  'Use Feishu to check the calendar for my weekly report.', '定制一个工作日早报应用', '把明天的飞书日程改期', '查明天企微日程', '同步到企微日历',
  '同事说：“请帮我接入飞书和企业微信”', '示例：帮我接入飞书和企微', '取消工作日晨报',
])('提问、否定、引用、普通交办及已有计划操作不产生接入预览 · %s', text => {
  expect(parse(text)).toEqual([]);
});

it('绑定和偏好不授权读取，飞书与企微各自限定服务', () => {
  for (const text of ['每周五用企微查日程做周报', '用飞书查日程', '帮我连接企业微信', '日程和待办用企微', '不要查企微日程', '查企微日程的授权状态']) {
    expect(asksForWecomRead(text, 'calendar')).toBe(false);
  }
  const text = '只查今天的企微日程，不接飞书';
  expect(asksForWecomRead(text, 'calendar')).toBe(true);
  expect(asksForWecomRead(text, 'todo')).toBe(false);
});

it.each([
  ['每天早上八点发晨报，不要发到飞书', ['feishu']],
  ['每天早上八点发晨报不要发到飞书', ['feishu']],
  ['Send my morning brief at 8 am daily without Feishu.', ['feishu']],
  ['每天早上八点发晨报，不希望推送到企业微信', ['wecom']],
  ['每天早上八点发晨报到飞书，但别发到飞书', ['feishu']],
  ['Send my morning brief at 8 am daily, but not to Feishu.', ['feishu']],
  ["Send my morning brief at 8 am daily, don't send it to WeCom or WeChat.", ['wecom','weixin']],
])('晨报草稿保留时间和频率，明确排除优先于冲突的接收方 · %s', (text, excludedChannels) => {
  const steps = parse(text);
  expect(steps).toMatchObject([{ kind: 'brief', time: '08:00', repeat: 'daily', excludedChannels }]);
  expect(steps[0]).not.toHaveProperty('target');
});

it('另选晨报渠道不增加接入或读取步骤', () => {
  expect(parse('每天早上八点把晨报发到企微，不要发到飞书')).toMatchObject([
    { kind: 'brief', target: 'wecom', excludedChannels: ['feishu'] },
  ]);
});

it.each(['每天早上八点发晨报，别发到飞书，改发到企微',
  '每天早上八点发晨报到飞书，别发到飞书，改发到企微',
  'Send a morning brief at 8 am daily, not to Feishu, send it to WeCom instead.'])(
  '明确改发至企微时保留飞书排除项 · %s', text => {
    expect(parse(text)).toMatchObject([{kind:'brief', time:'08:00', repeat:'daily', target:'wecom', excludedChannels:['feishu']}]);
  });

it.each(['飞书连接正常吗？','我暂时不准备接入飞书和企微','企微接入正常不正常？','Is Feishu connected?',
  '飞书已接入吗？','企微已连接吗？','飞书和企微已绑定吗？','Is Feishu set up?', 'Has WeCom been set up?'])(
  '询问运行情况和明确拒绝不生成接入步骤 · %s', text => expect(parse(text)).toEqual([]));

it.each(['每天早上八点发晨报，不向飞书发送','每天早上八点发晨报，不使用飞书','每天早上八点发晨报，别发到飞书'])(
  '排除的投递关系不能回落到默认通知 · %s', text => {
    expect(parse(text)).toMatchObject([{kind:'brief', excludedChannels:['feishu']}]);
  });

it.each(['帮我查企微日程和待办，不查待办','帮我查企微日程和待办，待办不要读',
  '只查企微日程，不用发消息', '只查今天的企微日程，不用推送',
  'Check my WeCom calendar and tasks, but skip the tasks.'])('后文排除同时约束预览和本人会话的一次读取 · %s', text => {
  expect(titles(text)).toEqual(['calendar']);
  expect(asksForWecomRead(text,'todo')).toBe(false);
  expect(asksForWecomRead(text,'calendar')).toBe(true);
});

it('把原型的个人定制晨报交给应用编辑器，避免普通晨报覆盖选定资料和工作区内保存', () => {
  expect(parse('每天早上八点，帮我做一份只看日程的晨报，留在工作区。')).toEqual([]);
});

it.each(['帮我接入飞书和企微，不要飞书', '帮我接入飞书和企微，不接飞书', '接入企微和飞书，飞书除外', 'Connect Feishu and WeCom, except Feishu.'])(
  '后置账号限制可只写平台名 · %s', text => expect(titles(text)).toEqual(['wecom']));

it.each(['帮我查企微日程和待办，不用发给我','帮我查企微日程和待办，不用企微发给我','Check my WeCom calendar and tasks, do not send results.'])(
  '拒绝外发保留已经指定的一次只读范围 · %s', text => {
    expect(titles(text)).toEqual(['calendar','todo']);
    for (const service of ['calendar','todo']) expect(asksForWecomRead(text,service)).toBe(true);
  });
it('排除账号同时撤回对应的读取提议', () => {
  const text = '帮我查企微日程和待办，不要企微';
  expect(titles(text)).toEqual([]);
  expect(asksForWecomRead(text,'calendar')).toBe(false);
});

it.each(['不查待办也不推送', '不查待办也不发消息', '不查待办、不发消息', '不用推送也不要查待办',
  '别读待办，别推给我', '不推送且不查待办', '不读取待办并且不要向我发送',
  '别推送，待办也不用', '待办也不要读，别发消息', '待办也不要读也别推送', '不查推广相关的待办',
  '不查产品发布相关的待办', '不查发票相关的待办', 'tasks 也不要读',
  '不要待办和产品发布消息。', '不包括产品发布会相关的待办',
  '不要版本发布记录和待办。', '不要把产品发布相关的待办算进去',
  '不要版本发布会议记录和任何待办。','不要把产品发布会议的待办算进去',
  '不要财报发布会议记录和任何待办。','不要把财报发布会议的待办算进去',
  '不要把『未经本人同意发布会议纪要』相关的待办算进去',
  '不要把关于“未经我同意发布会议纪要”一事的待办算进去',
  '不要把“未经我同意发布会议纪要”这个项目的待办算进去',
  '不要把“未经我同意发布会议纪要”和任何待办算进去',
  '不要把关于“未经我同意发布会议日程”一事的待办算进去',
  '不要把“产品发布会议的待办”算进去','不要把“版本发布会议记录和所有待办”读进来',
  '不要把“版本发布会议记录和所有待办”算进去',
  '不要把“在群里发布会议纪要的任务”或其他任何待办算进去',
  '不要把“在群里发布会议纪要的任务”和其他待办算进去',
  '不要把产品发布会议上的待办算进去','不要版本发布会议材料和任何待办'])(
  '一条输入可以同时限制读取与投递 · %s', tail => {
    const request = '帮我查企微日程和待办，' + tail;
    expect(titles(request)).toEqual(['calendar']);
    expect(asksForWecomRead(request,'calendar')).toBe(true);
    expect(asksForWecomRead(request,'todo')).toBe(false);
  });

it.each([
  '只查今天的企微日程，不要把“未经我同意发布会议日程”这个项目的待办算进去',
  '只查今天的企微日程，不要把“在群里发布会议日程”这项待办算进去。',
  '只查今天的企微日程，不要把“在群里发布会议日程”这条任务算进去。',
  '只查今天的企微日程，不要把“发布会议日程”这条待办算进去',
])('过滤标题中的日程字样不撤销单独的日程读取 · %s', text => {
  expect(titles(text)).toEqual(['calendar']);
  expect(asksForWecomRead(text,'calendar')).toBe(true);
  expect(asksForWecomRead(text,'todo')).toBe(false);
});

it('拒绝一项连接及推送，保留其他账号', () => {
  expect(titles('帮我接入企微和飞书，不接入飞书也不推送')).toEqual(['wecom']);
  expect(parse('每天早上八点发晨报，不要推给我')[0].excludedChannels).toContain('feishu');
});
it.each(['工作周报不读日程','每天早上八点，帮我做一份不读待办的晨报，留在工作区。'])(
  '仅排除资料不取消定制请求 · %s', text => {
    expect(desktopRoute(text)).toBe('personalSkill');
    expect(parse(text)).toEqual([]);
  });
it.each(['不要做周报','不需要定制晨报','不要帮我做一个周报 Skill','周报不要做了','工作周报不用做了',
  '每周五下午五点，工作周报不要做了','定制的晨报取消','周报不用了','周报先别做',
  '每周五下午五点，工作周报，不要做了','每周五下午五点，工作周报也不要做了',
  '每周五下午五点的周报，不要做了。'])('拒绝创建时不打开编辑器 · %s', text => {
  expect(desktopRoute(text)).not.toBe('personalSkill');
});

it.each(['不要推报告给我','别推结果','不用推结果','禁止对外发布数据','不要发布相关消息'])('拒绝推送不依赖推送内容的名字 · %s', tail => {
  expect(parse('每天早上八点发晨报，'+tail)[0].excludedChannels).toContain('feishu');
  expect(desktopRoute('周报'+tail)).toBe('personalSkill');
});

it('后置的资料排除不能撤回另一项查询', () => {
  const text = '帮我查企微日程，别发消息，待办也不要读';
  expect(titles(text)).toEqual(['calendar']);
  expect(asksForWecomRead(text,'calendar')).toBe(true);
  expect(asksForWecomRead(text,'todo')).toBe(false);
});

it.each(['帮我查企微日程和待办，晨报不要了','晨报不要做了，帮我查企微日程和待办',
  '帮我查企微日程和待办，不要在企微发布消息','帮我查企微日程和待办，不要在企微发布',
  '帮我查企微日程和待办，不要在群里发布会议日程和待办','帮我查企微日程和待办，禁止在群里发布会议日程和待办。',
  '帮我查企微日程和待办，不要在群里发布会议记录和待办',
  '帮我查企微日程和待办，不要擅自发布会议记录和待办','帮我查企微日程和待办，禁止擅自发布会议的日程和待办',
  '帮我查企微日程和待办，不允许发布会议记录和待办','帮我查企微日程和待办，禁止未经允许发布会议的日程和待办',
  '帮我查企微日程和待办，不准发布会议日程和任何待办','帮我查企微日程和待办，禁止未经本人同意发布会议日程和任何待办。',
  '帮我查企微日程和待办，禁止未经我同意发布会议日程和任何待办',
  '帮我查企微日程和待办，禁止未经我的同意发布会议日程和任何待办',
  '帮我查企微日程和待办，不要发布记录和待办','帮我查企微日程和待办，不要把产品发布相关的待办推给我'])(
  '取消其他事项仍保留单项核验和完整原话 · %s', text => {
    expect(titles(text)).toEqual(['calendar','todo']);
    expect(parse(text).every(item => item.quote === text)).toBe(true);
    expect(asksForWecomRead(text,'todo')).toBe(true);
    expect(asksForWecomRead(text,'calendar')).toBe(true);
  });

it('取消晨报不影响接入、周报或同一交办内的其他限制', () => {
  expect(titles('帮我接入飞书和企微，晨报不要做了。')).toEqual(['wecom','feishu']);
  expect(desktopRoute('每周五下午五点，用日程做周报，晨报不用做了')).toBe('personalSkill');
  expect(titles('查企微日程和待办，晨报不要了，不读待办')).toEqual(['calendar']);
  expect(titles('每天早上八点发晨报，晨报不要了')).toEqual([]);
  expect(titles('用企微日程，做周报，不要做了')).toEqual([]);
  expect(parse('每天早上八点发晨报，别把晨报发布出去')[0].excludedChannels).toEqual(['wecom','feishu','weixin']);
});

it.each(['帮我接入企微，飞书，每天早上八点发晨报。晨报取消。','帮我接入飞书，企微，做晨报。晨报取消。'])(
  '取消报告不丢掉共用接入动作的后续账号 · %s', text => {
    expect(titles(text).sort()).toEqual(['feishu','wecom']);
  });

it('取消晨报后其收件渠道不接续之前的账号列表', () => {
  expect(titles('只接入企微，做晨报，发到微信，和飞书。晨报取消。')).toEqual(['wecom']);
});

it.each([
  ['帮我接入飞书、企业微信、个人微信、听记和腾讯文档。日程和待办用企微，每天早上八点把语音晨报发到飞书。不授权腾讯文档。', ['calendar','todo','feishu','weixin','minutes','voice','工作晨报']],
  ['只帮我查今天的企微日程，不接飞书。不读任何文档。', ['calendar'], ['calendar']],
  ['用飞书查日程和待办，每天早上八点把晨报发到飞书。不读取任何文档。', ['feishu-calendar','feishu-todo','工作晨报']],
  ['先查企微日程和待办，以后工作日早八点把晨报发到飞书，不要查看任何文档。', ['calendar','todo','工作晨报'], ['calendar','todo']],
  ['帮我接入飞书和企微，不读飞书文档和企微文档。', ['wecom','feishu']],
  ['先查企微日程和待办，以后工作日早八点把晨报发到飞书，不要再读企微的任何资料和文档。', ['工作晨报']],
  ['帮我接入飞书、企业微信、个人微信、听记和腾讯文档。日程和待办用企微，每天早上八点把语音晨报发到飞书。不读听记和腾讯文档。', ['calendar','todo','feishu','weixin','voice','工作晨报']],
  ['只查企微日程，不读企微文档《待办清单》。', ['calendar'], ['calendar']],
])('交接第 68 轮核对准备范围和独立读取 · %s', (text,expected,queries=[]) => {
  expect(titles(text)).toEqual(expected);
  for (const service of ['calendar','todo']) expect(asksForWecomRead(text,service)).toBe(queries.includes(service));
});

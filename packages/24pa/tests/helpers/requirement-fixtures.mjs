// Scripted model answers shared by the in-process host and the real DSH provider.
// Match whole inputs only. These fixtures exercise the code's treatment of a
// model response, not the model's ability to understand a new utterance.
import { journey } from './desktop-journey.mjs';
import { readFixture } from './read-intent.mjs';

const responses = new Map();
function record(response, ...inputs) {
  for (const text of inputs) responses.set(text, response);
}

const readBoth = ['calendar', 'todo'];
const feishuReads = ['feishu-calendar', 'feishu-todo'];
const accounts = ['wecom', 'feishu', 'weixin'];
const pair = { intent: 'prepare', accounts: ['wecom', 'feishu'] };
const calendar = { intent: 'prepare', reads: ['calendar'], queries: ['calendar'] };
const queryBoth = { reads: readBoth, queries: readBoth };
const weekdays = { repeat: 'weekdays', time: '08:00', delivery: 'feishu' };
const daily = { repeat: 'daily', time: '08:00' };
const morning = (report, scope) => ({
  intent: 'prepare', ...scope, primary: 'morning', reports: [{ kind: 'morning', period: 'day', ...report }],
});
const original = '先查企微日程和待办，以后工作日早八点把晨报发到飞书';
const complete = '帮我接入飞书、企业微信和个人微信。日程和待办用企业微信，工作日早上八点把晨报发到飞书。';
const voice = '帮我接入飞书、企业微信、个人微信、听记和腾讯文档。日程和待办用企微，每天早上八点把语音晨报发到飞书。';
const feishu = '用飞书查日程和待办，每天早上八点把晨报发到飞书。';

record(pair, '帮我接入飞书和企微', '连接飞书和企微', '企业微信、飞书都帮我连上',
  '请帮忙把企业微信与飞书接上', 'Link WeCom and Lark', 'Connect Feishu and WeCom');
record(calendar, '只帮我查今天的企微日程，不接飞书。', 'Only check my WeCom calendar today, without Feishu.',
  '只查今天的企微日程，不接飞书', '查今天的企微日程');
record({ ...calendar, excluded: ['todo'] }, '帮我查企微日程和待办，不查待办');
record({ ...calendar, excluded: ['feishu'] }, '只查今天的企微日程，不要同步到飞书');
record({ intent:'draft', excluded:['feishu'], drafts:[{kind:'note', title:'买米', quote:'记一条笔记买米'}] },
  '不要接入飞书，也不要每天八点发晨报到飞书。记一条笔记买米');
const mixed = drafts => morning(weekdays, { accounts:['feishu', 'wecom'], mixed:true, drafts });
record(mixed(journey.prepare[1].drafts.map(item => item.end ? { ...item, endQuote:item.end } : { ...item, owner:'self', ownerQuote:'记一条待办' })), journey.prepare[0]);
record(mixed([
  { kind:'event', title:'Product discussion', day:'tomorrow', time:'14:00', end:'14:30', endQuote:'14:30', quote:'Product discussion tomorrow from 14:00 to 14:30' },
  { kind:'event', title:'Editorial meeting', time:'16:00', end:'16:30', endQuote:'16:30', quote:'Editorial meeting from 16:00 to 16:30' },
  { kind:'todo', owner:'self', title:'Prepare outline', time:'12:00', ownerQuote:'Add a todo', quote:'Add a todo to Prepare outline by noon' },
]),
  'Connect Feishu and WeCom. Send me a morning brief in Feishu at 08:00 on weekdays. Schedule Product discussion tomorrow from 14:00 to 14:30 and Editorial meeting from 16:00 to 16:30. Add a todo to Prepare outline by noon.');
record({ intent: 'prepare', ...queryBoth }, '帮我查企微日程和待办。', '先查企微日程和待办');
record({ intent: 'prepare', accounts: ['minutes', 'docs'] }, '帮我接入听记和腾讯文档');
record(morning(weekdays, queryBoth), original);
record(morning(weekdays, { reads: readBoth, accounts }), complete,
  'Connect Feishu, WeCom and WeChat. Use WeCom for my calendar and tasks, and send a morning brief to Feishu at 8 am on weekdays.');
record(morning({ ...weekdays, time: '09:00' }, { reads: readBoth, accounts }), complete.replace('八点', '九点'));
record(morning(weekdays, { ...queryBoth, accounts: ['weixin'], deferred: ['weixin'] }), original + '，个人微信稍后再接');
record(morning({ ...daily, time: '11:30' }, calendar), '查企微日程，以后每天上午十一点半发晨报');
record(morning(weekdays), '工作日早上八点把晨报发到飞书');
record(morning(daily), '每天早上八点发晨报');
record(morning({ ...daily, excludedChannels: ['feishu'] }), '每天早上八点发晨报，不使用飞书', '每天早上八点发晨报，不向飞书发送',
  '每天早上八点发晨报，不要发到飞书', 'Send my morning brief at 8 am daily, but not to Feishu.');
record(morning({ ...daily, excludedChannels: ['wecom'] }), '每天早上八点发晨报，不要发到企微');
record(morning({ ...daily, delivery: 'wecom', excludedChannels: ['feishu'] }), '每天早上八点把晨报发到企微，不要发到飞书');
const onFeishu = { ...daily, delivery: 'feishu' };
const spoken = { ...onFeishu, format: 'voice' };
record(morning(onFeishu, { reads: feishuReads }), feishu,
  'Check my Feishu calendar and tasks. Send a morning brief to Feishu at 8 am daily.');
record(morning(spoken, { reads: readBoth, accounts: [...accounts, 'minutes', 'docs'] }), voice,
  'Connect Feishu, WeCom, WeChat, meeting notes and Tencent Docs. Use WeCom for my calendar and tasks. Send a voice morning brief to Feishu at 8 am daily.');
record(morning(spoken, { reads: readBoth, accounts: [...accounts, 'minutes'], excluded: ['docs'] }), voice + '不授权腾讯文档。');
record(morning(spoken, { reads: readBoth, accounts, excluded: ['minutes', 'docs'] }), voice + '不读听记和腾讯文档。');
const documents = ['docs', 'feishu-docs', 'wecom-docs'];
record({ ...calendar, excluded: ['feishu', ...documents] }, '只帮我查今天的企微日程，不接飞书。不读任何文档。');
record({ ...calendar, excluded: ['wecom-docs'] }, '只查企微日程，不读企微文档《待办清单》。');
record(morning(onFeishu, { reads: feishuReads, excluded: documents }), feishu + '不读取任何文档。');
record(morning(weekdays, { ...queryBoth, excluded: documents }), original + '，不要查看任何文档。');
record(morning(weekdays, { excluded: [...readBoth, 'wecom-docs'] }), original + '，不要再读企微的任何资料和文档。');
record({ ...pair, excluded: ['feishu-docs', 'wecom-docs'] }, '帮我接入飞书和企微，不读飞书文档和企微文档。');
record(morning(spoken, { accounts: ['feishu', 'minutes'] }), '帮我接入飞书和听记，每天早上八点把语音晨报发到飞书。');
const sample = feishu.slice(0, -1) + '，只发文字。';
record(morning(spoken, { reads: feishuReads }), sample + '现在改成语音晨报。');
record(morning({ ...onFeishu, format: 'listen' }, { reads: feishuReads }), sample + '单独试听语音。', sample + '单独试听一段语音。',
  sample + '单独试听语音晨报的发音。', sample + '试听语音晨报后只发文字。');

const application = report => ({ intent: 'application', primary: report.kind, reports: [report] });
const friday = { kind: 'weekly', period: 'week', sources: readBoth, repeat: 'weekly', weekdays: [5] };
const weekly = { ...friday, delivery: 'feishu', time: '17:00' };
const textBrief = { kind: 'morning', period: 'day', delivery: 'wecom' };
record(application(weekly),
  '每周五下午五点，把这周的日程和待办整理成工作周报，发到飞书', '每周五下午五点，帮我把这周的日程和待办整理成工作周报，发到飞书');
record({ ...application(weekly), reports: [weekly, textBrief] },
  '每周五下午五点，把这周的日程和待办整理成工作周报，通过飞书发送，请把文字版晨报发到企微。');
record({ ...application(weekly), reports: [textBrief, weekly] },
  '把文字版晨报发到企微。每周五下午五点，把这周的日程和待办整理成工作周报，发到飞书。');
record(application({ ...friday, delivery: 'feishu' }), '帮我做一个每周五发到飞书的周报 Skill',
  'Make a Skill that sends my weekly report to Feishu every Friday.');
record(application({ ...friday, excludedChannels: ['feishu'] }), '每周五把日程和待办整理成周报，别发到飞书');
const custom = { kind: 'morning', period: 'day', sources: ['calendar'] };
record(application(custom), '制作一份只看日程的晨报', 'Customize a morning brief using only my calendar.');
record(application({ ...custom, repeat: 'weekdays' }), '创建一个只看日程的工作日晨报应用');
record(application({ ...custom, repeat: 'daily' }), 'Make a daily morning brief using only my calendar.');
record(application({ ...custom, ...daily, sources: readBoth }), '定制一个每天早上八点的晨报', '每天上午八点整理工作晨报');
record(application({ ...custom, ...daily, sources: readBoth, delivery: 'none' }), '每天上午八点整理工作晨报，只保存在工作区');
record(application({ ...custom, ...daily, delivery: 'none' }), '每天早上八点，帮我制作一份只看日程的晨报，留在工作区。',
  '每天早上八点，帮我做一份只看日程的晨报，留在工作区。');
record({ intent: 'clarify', clarification: 'sources' }, '每周五只用飞书查日程和文档做周报',
  '每周五下午五点，用销售明细整理成工作周报，发到飞书', '每周五下午五点，用听记和腾讯文档整理成工作周报，发到飞书');

record({ intent: 'status' }, '现在是不是已经配置好基础环境？', '飞书连接正常吗？', '帮我看看飞书接入了没？',
  '飞书已接入吗？', '只看飞书接入状态', 'Did you connect Feishu yet?');
record({ intent: 'other' }, '我暂时不准备接入飞书和企微', '我不希望接入飞书和企微', 'Do not connect meeting notes or Tencent Docs.',
  '只核对本地交办列表。\n不要外发。', 'Check my local jobs only.\nDo not send anything.',
  '再核对一次本地列表，这次等我决定。', 'Check again and wait for my decision.',
  '不要接入飞书', '怎么配置飞书？', '不要查企微日程', '查明天企微日程', '给企微日历添加会议', '明天提醒我提交周报',
  '你好', '明天提醒我写周报', '一次性制作一份晨报', '不要制作晨报', '示例：创建一个周报 Skill', '我再想想',
  'Remind me to submit the weekly report tomorrow.', '明天上午开会\n再列待办', '列出我的本地待办', '改绑', '其他预设',
  '离线', '保留草稿', '热移除后保留草稿', '只做一次', '交办', '换工作区',
  '同事说：“记一条待办，整理反馈”', '帮我记录一件事', journey.chat[0]);

const draft = (quote, item) => record({ intent:'draft', drafts:[{ quote, ...item }] }, quote);
draft(journey.another[0], { ...journey.another[1].drafts[0], owner:'self', ownerQuote:'提醒我' });
draft('Add a todo for tomorrow to Organize feedback by 17:00', { kind:'todo', owner:'self', ownerQuote:'Add a todo', title:'Organize feedback', day:'tomorrow', time:'17:00' });
draft('明天 14:00 安排产品讨论', { kind:'event', title:'产品讨论', day:'tomorrow', time:'14:00' });
draft('明天 14:15 安排新议题', { kind:'event', title:'新议题', day:'tomorrow', time:'14:15' });
draft('明天 15:00 到 15:30 安排讨论', { kind:'event', title:'讨论', day:'tomorrow', time:'15:00', end:'15:30', endQuote:'15:30' });
draft('今天 11:00 到 11:30 安排例会', { kind:'event', title:'例会', day:'today', time:'11:00', end:'11:30', endQuote:'11:30' });
for (const title of ['复盘','总结','待核对专场']) draft('明天 18:00 到 18:30 安排'+title+'并同步到飞书',
  { kind:'event', title, day:'tomorrow', time:'18:00', end:'18:30', endQuote:'18:30', target:'feishu', syncQuote:'同步到飞书' });
for (const title of ['调研提纲','整理反馈']) draft('记一条笔记，'+title, { kind:'note', title, body:title });
draft('记一条笔记，准备讨论提纲，先看产品反馈', { kind:'note', title:'准备讨论提纲', body:'先看产品反馈' });
record({ intent:'draft', drafts:[
  { kind:'event', quote:'明天14点开周会', title:'周会', day:'tomorrow', time:'14:00' },
  { kind:'todo', quote:'另外记一个待办买米', title:'买米', owner:'self', ownerQuote:'记一个待办' },
] }, '明天14点开周会，另外记一个待办买米');
record({ intent:'clarify', clarification:'scope' }, journey.delegate[0]);
record({ intent:'cancel' }, '取消', '先不改', '不要接入');
record({ intent:'undo' }, journey.undo[0], 'Undo', '刚才改错了，撤销');
record({ intent:'redo' }, journey.redo[0]);
for (const [quote, position] of [['把笔记转成待办'],['把第二条笔记转成待办',2],['把第三条笔记转成待办',3]])
  record({ intent:'extract', references:[{ quote, kind:'note', position, positionQuote:position && quote[2] }] }, quote);

const named = (kind, title) => ({ kind, title, quote:title });
const adjust = (text, change, ...references) => record({ intent:'adjust', change:{ quote:text, ...change }, references }, text);
const sync = { target:'feishu' };
adjust(journey.sync[0], sync, named('event','产品讨论'), named('todo','准备讨论提纲'));
adjust('Sync Product discussion and Prepare outline to Feishu', sync, named('event','Product discussion'), named('todo','Prepare outline'));
adjust('把产品讨论同步到飞书', sync, named('event','产品讨论'));
adjust('把产品讨论同步到企微', {target:'wecom'}, named('event','产品讨论'));
adjust('把产品讨论和没有的待办同步到飞书', sync, named('event','产品讨论'), named('todo','没有的待办'));
adjust('把预算待办同步到飞书', sync, named('todo','预算'));
adjust('把会议同步到飞书', sync, {kind:'event',quote:'会议'});
for (const [quote, kind, position] of [['第三场','event',3],['第二条待办','todo',2],['第三场待办','todo',3],['第一条','todo',1]])
  adjust('把'+quote+'同步到飞书', sync, {kind,quote,position,positionQuote:quote[1]});
for (const quote of [journey.pause[0], 'Skip WeCom for now'])
  adjust(quote, {paused:true}, {kind:'access', target:'wecom', quote});
const delay = {shiftMinutes:30};
for (const quote of [journey.postpone[0],'Delay the meeting by half an hour']) adjust(quote, delay, {kind:'event', quote});
for (const quote of [journey.bothTodos[0],'Delay the task by half an hour']) adjust(quote, delay, {kind:'todo', quote});
adjust('今天的会议推迟半小时', delay, {kind:'event', quote:'今天的会议', day:'today'});
adjust('上午九点的会议推迟半小时', delay, {kind:'event', quote:'上午九点的会议', time:'09:00', timeQuote:'上午九点'});
adjust('预算会议推迟半小时', delay, named('event','预算会议'));
adjust('第六场会议推迟半小时', delay, {kind:'event', quote:'第六场会议', position:6, positionQuote:'六'});
draft(journey.review[0], { kind:'event', title:'评审会', day:'tomorrow', time:'14:00', end:'15:00', endQuote:'15:00' });
for (const id of ['delay','later','move']) adjust(journey[id][0], delay, named('event','评审会'));
for (const text of ['不是选题会',journey.negative[0]]) record({intent:'other',negated:[text]}, text);
for (const [quote, selector] of [
  ['第二场',{position:2,positionQuote:'二'}], ['第三场',{position:3,positionQuote:'三'}],
  ['The third meeting',{position:3,positionQuote:'third'}], ['The second meeting',{position:2,positionQuote:'second'}],
  ['第二条',{kind:'todo',position:2,positionQuote:'二'}], ['The second task',{kind:'todo',position:2,positionQuote:'second'}],
  ['选题会',{title:'选题会'}], ['16:00',{time:'16:00',timeQuote:'16:00'}], ['下午四点那场',{time:'16:00',timeQuote:'下午四点'}],
  ['明天第一场',{day:'tomorrow',position:1,positionQuote:'一'}], ['今天第二场',{day:'today',position:2,positionQuote:'二'}],
  ['明天第二场',{day:'tomorrow',position:2,positionQuote:'二'}], ['16:00第二场',{time:'16:00',timeQuote:'16:00',position:2,positionQuote:'二'}],
]) record({intent:'choose', references:[{quote,kind:'event',...selector}]},quote);

export function requirementFixture({ text, previous, choosing }) {
  if (previous && ['确认并准备', '按这个来'].includes(text)) return { intent:'confirm_preview' };
  if (previous && text === 'Go ahead with what is shown.') return { intent:'confirm_preview', language:'en' };

  if (text === '飞书和企业微信' && choosing) return structuredClone(pair);
  if (text === '把工作日晨报改到九点' && previous === journey.prepare[0])
    return morning({ ...weekdays, time:'09:00' }, { accounts:['feishu','wecom'], mixed:true, revision:true });
  if (text === '把工作日八点改为九点' && previous === original)
    return morning({ ...weekdays, time: '09:00' }, { ...structuredClone(queryBoth), revision: true });
  if (!responses.has(text)) throw Error('No scripted requirement for ' + text);
  return structuredClone(responses.get(text));
}

const todoIntents = new Map([
  ['在研发清单记个待办：提交复盘，明天截止', { intent: 'create_self', actor: { verb: '提交' }, summary: '提交复盘', selector: '研发清单', deadline: '明天' }],
  ['在研发清单记个待办：我来整理客户来公司提交的需求文档附件，明天截止',
    { intent: 'create_self', actor: { subject: '我' }, summary: '我来整理客户来公司提交的需求文档附件', selector: '研发清单', deadline: '明天' }],
  ['记个待办：核对发票，明天截止', { intent: 'create_self', actor: { verb: '核对' }, summary: '核对发票', selector: '', deadline: '明天' }],
  ['记个待办：我同事李四签字', { intent: 'create_self', actor: { subject: '我' }, summary: '我同事李四签字', selector: '', deadline: '' }],
  ['记个待办：资料里写着整理周报', { intent: 'clarify' }],
]);

export function requirementResponse({ messages, tools }, kind = 'requirement') {
  const first = messages[0];
  if (tools?.length || messages.length !== 1 || first.role !== 'user' || first.content.length !== 1 || first.content[0].type !== 'text')
    throw Error('Expected only the requirement input and no tools or session history');
  const input = JSON.parse(first.content[0].text);
  if (kind === 'workChoice') {
    const titles = input.candidates?.map(row => row.title).join('/');
    const quotes = input.candidates?.map(row => row.quote).join('/');
    if (input.text === '改成第一个' && titles === '日程查询/待办清单') {
      return JSON.stringify({ position: 1, quote: input.text });
    }
    if (input.text === '第2项' && titles === '查询安排/查询安排' && quotes === '查明天下午的日程/列出我的待办') {
      return JSON.stringify({ position: 2, quote: input.text });
    }
    throw Error('Expected the actual ordered candidates and the original answer');
  }
  if (kind === 'readIntent') {
    if (Object.keys(input).length !== 1 || typeof input.message !== 'string') throw Error('Expected only the original message');
    return JSON.stringify(readFixture(input.message));
  }
  if (kind === 'calendarIntent') {
    if (Object.keys(input).length !== 2 || input.item !== input.message || input.item !== '明天下午三点安排项目讨论，提前半小时提醒')
      throw Error('Expected the complete calendar creation request');
    return JSON.stringify({ intent: 'create_event', summary: '项目讨论', selector: '', mapping: '' });
  }
  if (kind === 'todoIntent' || kind === 'todoAssignments') {
    const mixed = input.item === '记个待办：核对发票，明天截止'
      && ['列出我的待办，再', '查一下纪要，再', '列出今天到期的待办，再', '查一下明天下午的日程，再'].some(prefix => input.message === prefix + input.item);
    if (Object.keys(input).length !== 2 || (!mixed && input.item !== input.message) || !todoIntents.has(input.item))
      throw Error('Expected one complete scripted owner message and its matching item');
    const task = todoIntents.get(input.item);
    if (kind === 'todoAssignments' && input.item === '记个待办：我同事李四签字')
      return JSON.stringify({ assignments: [{ task: '我同事李四签字', performer: 'other' }] });
    if (kind === 'todoAssignments') return JSON.stringify({ assignments: [
      { task: task.summary, performer: task.actor.subject ? 'owner' : 'implicit' },
    ] });
    return JSON.stringify(task);
  }
  return JSON.stringify(requirementFixture(input));
}

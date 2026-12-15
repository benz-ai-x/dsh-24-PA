// Scripted model outputs for the isolated Feishu entry. Only whole messages
// are matched. Other routing fixtures exercise unrelated business actions.
const cases = new Map();
const record = (message, ...items) => cases.set(message, { items });
const all = quote => ({ kind: 'today_all_accepted', quote });
const calendar = (quote, selector = '') => ({ kind: 'calendar', quote, selector });
const other = quote => ({ kind: 'other', quote });
const unclear = quote => ({ kind: 'unclear', quote });
const daily = '今天最重要的三件事完成了吗', english = 'Have I completed my top three priorities today';
const query = '查一下明天下午的日程', task = '列出我今天到期的待办';
const memo = '请把今天采纳的所有修改意见整理成备忘', three = '请把今天采纳的三项修改意见整理成备忘';

for (const quote of ['查一下今天采纳的第一项工作，告诉我它只排了时间，还是已经交付',
  'Was the first item I accepted today scheduled or delivered?', '今天采纳的 第1项工作完成了吗？',
  '今天采纳的首项完成了吗', '今天采纳的首项完成了么', '今天采纳的 第一项工作完成了吗'])
  record(quote, { kind: 'today_first_accepted', quote });
for (const quote of [daily, daily + '？', english + '?', '今天采纳的全部工作完成了吗？',
  '今天采纳的三项都完成了吗？', '今天采纳的各项进展如何？', '今天采纳的所有任务完成了吗？', '今天采纳的全部进行得咋样了'])
  record(quote, all(quote));
for (const quote of ['今天采纳的第一项工作完成了吗？只看第一项', '今天采纳的第1项工作完成了吗？只看第1项',
  daily + '，只看第一项', '今天采纳的所有项，分别完成了吗？', '今天采纳的全部，哪些已经交付？',
  '请把今天采纳的三项意见整理成备忘，再告诉我哪些已经交付？', '今天采纳的三项反馈整理任务都完成了吗？',
  '把今天采纳的三项意见整理成备忘，完成了吗？', '今天采纳的三项意见整理成备忘了吗？',
  '不要查，' + daily, '转述“' + daily + '”']) record(quote, unclear(quote));
record(query, calendar(query));
record('只查团队日历', calendar('只查团队日历', '团队日历'));
const todoRead = (quote, selector) => ({ kind: 'todo_read', quote, selector });
const todoWrite = quote => ({ kind: 'todo_write', quote });
const calendarWrite = quote => ({ kind: 'calendar_write', quote });
const createEvent = '明天下午三点安排项目讨论，提前半小时提醒';
const meeting = '在团队日历上建一个复盘会', due = '列出今天到期的待办';
const invoice = '记个待办：核对发票，明天截止';
const teamQuery = '在团队日历上查一下明天的日程', list = '把到期待办列出来';
const customerTask = '建一条待办：给客户回电话';
for (const quote of [meeting, '建一个客户复盘会', '查一下团队日历，明天下午三点到四点安排项目讨论，提前半小时提醒'])
  record(quote, calendarWrite(quote));
record('上午建一个复盘会，下午建一个复盘会', calendarWrite('上午建一个复盘会'), calendarWrite('下午建一个复盘会'));
record('只查研发清单', todoRead('只查研发清单', '研发清单'));
record('查一下纪要', other('查一下纪要'));
record(task, todoRead(task));
record(invoice, todoWrite(invoice));
record(teamQuery + '，' + meeting, calendar(teamQuery, '团队日历'), calendarWrite(meeting));
record(meeting + '，再' + list, calendarWrite(meeting), todoRead(list));
record(query + '，' + meeting, calendar(query), calendarWrite(meeting));
for (const quote of [meeting, '建一个复盘会', '建一个客户复盘会发给客户'])
  record(query + '，' + quote + '，再' + due, calendar(query), calendarWrite(quote), todoRead(due));
record(query + '，' + customerTask + '，再' + due, calendar(query), todoWrite(customerTask), todoRead(due));
record('列出我的待办，再' + invoice, todoRead('列出我的待办', '我的待办'), todoWrite(invoice));
record(due + '，再' + invoice, todoRead(due), todoWrite(invoice));
record(query + '，再' + invoice, calendar(query), todoWrite(invoice));
record('查一下纪要，再' + invoice, other('查一下纪要'), todoWrite(invoice));
record(createEvent + '，再列出今天到期的待办', calendarWrite(createEvent), todoRead('列出今天到期的待办'));
record('查一下团队日历，' + createEvent, calendar('查一下团队日历', '团队日历'), calendarWrite(createEvent));
record('记个待办：提交复盘，记个待办：核对合同', todoWrite('记个待办：提交复盘'), todoWrite('记个待办：核对合同'));
record('明天下午三点安排项目讨论，记个待办：整理安排表', calendarWrite('明天下午三点安排项目讨论'), todoWrite('记个待办：整理安排表'));
const teamTodo = '在研发清单记个待办：提交复盘，明天截止';
record('列出我负责的待办，再' + teamTodo, todoRead('列出我负责的待办'), todoWrite(teamTodo));
record(teamTodo + '，前面这条先别记', todoWrite(teamTodo), unclear('前面这条先别记'));
record(query + '，再' + task, calendar(query), todoRead(task));
record(daily + '？另外' + task, all(daily), todoRead(task));
record(daily + '。另外' + task, all(daily), todoRead(task));
record('今天采纳的第一项工作完成了吗？只看第一项。另外' + task, unclear('今天采纳的第一项工作完成了吗？只看第一项'), todoRead(task));
record(memo + '，并' + query, other(memo), calendar(query));
record(memo + '。另外' + query + '，再' + task, other(memo), calendar(query), todoRead(task));
for (const quote of ['查一下我的待办', '列出逾期的待办', '列出今天待办', '列出下周的待办', '列出我负责的待办', '列出我关注的待办', '列出我创建的待办'])
  record(daily + '？另外' + query + '。再' + quote, all(daily), calendar(query), todoRead(quote));

for (const first of [memo, three]) {
  for (const quote of [query, '明天的项目进度会几点开', '明天的产品评审会几点开始', '明天的会议几点开', '明天有空吗', '查明天的重点项目会议',
    '查一下12月15日的会议', '查一下明天的会议几点结束', '查一下明天的项目进度会几点开', '查一下明天的项目进展会'])
    for (const join of ['。另外', '。另外，', '，并', '，顺便']) record(first + join + quote + '？', other(first), calendar(quote));
  for (const quote of ['冲突什么时候结束', '查一下翻译协会', '不要查我的日历', '别查明天的会议', '只查未登记的日历',
    '查一下今天我选定的全部重点的交付进度和日程安排', '查一下今天已选中的三项重点各自的交付进度和明天的日程',
    '核对这三项计划各自的排期和成果证据', '核对今天已采纳的这三项各自有无验收凭证', daily, '今天采纳的所有任务完成了吗',
    '今天采纳的全部工作完成了吗', '今天采纳的所有项，哪些已经交付'])
    for (const join of ['。另外', '，并']) record(first + join + quote + '？', other(first), unclear(quote));
}

const mixed = (quote, ...items) => record(daily + '？另外' + quote, all(daily), ...items);
mixed(query, calendar(query));
mixed('查日程。不要列待办。', calendar('查日程'), unclear('不要列待办'));
record('今天采纳的三项分别完成了吗？另外查明天的日程', all('今天采纳的三项分别完成了吗'), calendar('查明天的日程'));
record('查明天的日程。另外' + daily + '？', calendar('查明天的日程'), all(daily));
for (const quote of ['我已经知道明天的会议几点开。', '我明天有空。', '查日程。仅限研发日历', '不要，查日程', '仅限研发日历，查日程',
  '不要查日程', '查明天的日程，但不要执行', '转述“查一下明天的日程”']) mixed(quote, unclear(quote));
for (const quote of ['只查团队日历', '查团队日历的冲突', '查团队日历冲突', '查明天的日程，只查团队日历', '查明天的日程。只查团队日历'])
  mixed(quote, calendar(quote, '团队日历'));
mixed('团队日历的周会几点开？', calendar('团队日历的周会几点开', '团队日历'));
for (const [quote, selector] of [['只查新团队日历', '新团队日历'], ['只查 cal-team-2 的日程', 'cal-team-2'],
  ['查明天的日程。只查未登记的日历', '未登记的日历'], ['查明天的日程。仅限研发日历', '研发日历']])
  mixed(quote, calendar(quote, selector));
for (const qualifier of ['请仅限团队日历', '范围是团队日历', '请不要查个人日历', '只查团队日历',
  '只查 cal-team 并列出我的待办', '只查 Apollo 的会议和待办']) mixed('查日程，' + qualifier, unclear('查日程，' + qualifier));
for (const verb of ['查', '只查']) {
  const team = verb + '明天的团队日历', personal = verb + '后天的个人日历';
  mixed(team + '。再' + personal + '。', calendar(team, '团队日历'), calendar(personal, '个人日历'));
}
for (const quote of ['check Apollo', '查 Apollo', '查 Apollo 的冲突', '查今日头条', '今日工作例会几点开', 'Do not check my calendar'])
  record(english + '? Also ' + quote, all(english), unclear(quote));
record(english + '? Do not check my calendar', all(english), unclear('Do not check my calendar'));
record(english + '? Also check tomorrow’s calendar', all(english), calendar('check tomorrow’s calendar'));
record(english + '? Also check My Calendar', all(english), calendar('check My Calendar', 'My Calendar'));

export function readFixture(message) {
  return cases.get(message) ?? { items: [other(message)] };
}

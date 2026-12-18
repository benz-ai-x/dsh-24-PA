import { expect, it } from 'vitest';
import { calendarGrant } from '../../lib/calendar-reference.js';
import { bindCalendarInstruction, calendarInstruction } from '../../lib/calendar-instruction.js';

const received = new Date('2026-12-13T15:59:55Z');
const zone = 'Asia/Shanghai';
const source = { id: 'personal', name: '个人日历', mappings: [] };
const teamSource = { id: 'team', name: '团队日历', mappings: [{ kind: 'project', name: 'IT' }] };
const create = '明天下午三点安排项目讨论，提前半小时提醒';
const parse = (action, words, duration = 45) => calendarInstruction(action, words, received, zone, duration, source);
const original = parse('calendar_create', create);
const move = parse('calendar_update', '改到后天下午四点');
const _authorization = { mandateId: 'mandate', basis: { quote: create } };
const request = { action: 'calendar_create', sourceId: 'personal', summary: '项目讨论', start: '2026-12-14T15:00:00+08:00', reminderMinutes: [30], _authorization };

it('接单时冻结主人原话、提醒和预设时长，重启后只接受同一时刻和时长', () => {
  const frozen = JSON.parse(JSON.stringify(original));
  expect(frozen).toMatchObject({ timeZone: zone, start: '2026-12-14T07:00:00.000Z', summary: '项目讨论', durationMinutes: 45, defaultDuration: true, reminderMinutes: [30] });
  const bound = bindCalendarInstruction(frozen, { ...request, end: '2026-12-14T15:45:00+08:00' });
  expect(bound).toEqual({ ...request, start: frozen.start, durationMinutes: 45, timeZone: zone });
  expect(bindCalendarInstruction(frozen, { action: request.action, _authorization })).toEqual(bound);
  expect(bindCalendarInstruction(frozen, { ...request, start: frozen.start, durationMinutes: 45 })).toEqual(bound);
});

it('改期使用新消息的当地日期；不替原日程补造结束时间和提醒', () => {
  expect(bindCalendarInstruction(move, { action: move.action, start: '2026-12-15T16:00:00+08:00' }, 'event'))
    .toMatchObject({ action: move.action, timeZone: zone, sourceId: 'personal', start: '2026-12-15T08:00:00.000Z', eventId: 'event' });
  expect(move).not.toHaveProperty('durationMinutes');
  expect(move).not.toHaveProperty('reminderMinutes');
  const later = calendarInstruction('calendar_update', '把这场会议改到后天下午四点', new Date('2026-12-13T16:00:05Z'), zone, 60, source);
  expect(later.start).toBe('2026-12-16T08:00:00.000Z');
  for (const patch of [{ eventId: 'other' }, { end: '2026-12-15T09:00:00Z' }, { durationMinutes: 10 }, { reminderMinutes: [5] }, { summary: '替换' }])
    expect(() => bindCalendarInstruction(move, { action: move.action, ...patch }, 'event')).toThrow();
  expect(() => bindCalendarInstruction(move, { action: move.action, eventId: 'event' })).toThrow();
});

it('只给星期仍要求明确日期，本人补齐日期后按原工作区时区办理', () => {
  const structured = time => calendarInstruction('calendar_update', '把这场会议改到' + time, received, zone, 45, source, {
    write:{ action:'calendar_update', target:'这场会议', time },
  });
  expect(() => structured('周五上午十点')).toThrow(/明确.*日期/);
  expect(structured('2026-12-18上午十点')).toMatchObject({ action:'calendar_update', start:'2026-12-18T02:00:00.000Z', timeZone:zone });
});

it('当地日期使用日历加法。夏令时空缺先澄清，重叠时沿用宿主取较早时刻', () => {
  const local = (words, time) => calendarInstruction('calendar_update', words, new Date(time), 'America/New_York', null, source);
  expect(() => local('改到明天02:30', '2026-03-08T04:59:55Z')).toThrow(/不存在/);
  expect(local('改到明天下午四点', '2026-03-08T04:59:55Z').start).toBe('2026-03-08T20:00:00.000Z');
  expect(local('改到明天01:30', '2026-11-01T03:59:55Z').start).toBe('2026-11-01T05:30:00.000Z');
});

it('来源仅从日历选择语句提取。标题中的 team 不改变来源', () => {
  expect(parse('calendar_create', '明天下午三点安排 team 例会')).toMatchObject({ summary: 'team 例会', source });
  const team = calendarInstruction('calendar_create', '请帮我在团队日历上明天下午三点安排复盘会', received, zone, 45, teamSource);
  expect(team.source).toEqual(teamSource);
  expect(bindCalendarInstruction(team, { action: team.action, sourceId: 'team' })).toMatchObject({ summary: '复盘会', sourceId: 'team' });
  expect(() => bindCalendarInstruction(team, { action: team.action, sourceId: 'IT' })).toThrow();
  expect(() => parse('calendar_create', '请帮我在团队日历上明天下午三点安排复盘会')).toThrow();
  expect(() => calendarInstruction('calendar_create', '明天下午三点安排在team开会', received, zone, 45, teamSource)).toThrow();
  expect(() => calendarInstruction('calendar_create', '明天下午三点安排在 team 开会', received, zone, 45, teamSource)).toThrow();
});

it.each([
  ['明天下午三点到四点安排项目讨论，提前半小时提醒', 60, [30]],
  ['2026年12月14日15:00安排项目讨论，时长一个半小时，提前十五分钟提醒我。', 90, [15]],
  ['2026-12-14 15:00安排项目讨论，时长45分钟', 45, [5]],
  ['明天15点安排项目讨论，持续半小时', 30, [5]],
])('明确日期、区间或时长允许无默认值 %s', (words, durationMinutes, reminderMinutes) => {
  const instruction = parse('calendar_create', words, null);
  expect(instruction).toMatchObject({ summary: '项目讨论', start: original.start, durationMinutes, reminderMinutes });
  expect(instruction).not.toHaveProperty('defaultDuration');
});

it('授权中的映射缺少公司或项目类别时要求重新确认', () => {
  expect(() => calendarInstruction('calendar_create', create, received, zone, 45,
    { ...teamSource, mappings: ['IT'] })).toThrow(/明确|核对/);
});

it('只有主人明确改时长才写结束时间', () => {
  const change = parse('calendar_update', '改到后天下午四点，时长一小时');
  expect(bindCalendarInstruction(change, { action: change.action }, 'event')).toMatchObject({ end: '2026-12-15T09:00:00.000Z' });
});

it('确认取消这场会议与调整本人提醒互不授权', () => {
  const cancel = parse('calendar_cancel', '确认取消这场会议');
  expect(bindCalendarInstruction(cancel, { action: cancel.action, effect: 'whole_event' }, 'event')).toMatchObject({ eventId: 'event' });
  for (const [words, reminderMinutes] of [['提前十分钟提醒我', [10]], ['把提醒改为提前15分钟', [15]], ['将这场会议的提醒改为提前一小时', [60]], ['取消这场会议的提醒', []]]) {
    const adjust = parse('calendar_reminders', words);
    expect(bindCalendarInstruction(adjust, { action: adjust.action, effect: 'personal_reminder' }, 'event')).toMatchObject({ reminderMinutes });
    expect(() => parse('calendar_cancel', words)).toThrow();
    expect(() => bindCalendarInstruction(adjust, { action: adjust.action, effect: 'whole_event' }, 'event')).toThrow();
  }
  expect(() => parse('calendar_reminders', '确认取消这场会议')).toThrow();
});

it('时间、时长、提醒、主题、目标、动作、邀请、重复范围均不能由执行者改写', () => {
  for (const patch of [
    { action: 'calendar_cancel' }, { sourceId: 'other' }, { sourceId: ['personal'] }, { eventId: 'other' }, { objectId: 'event' }, { _sourceTarget: {} },
    { timeZone: 'UTC' }, { start: '2026-12-14T15:00:00Z' }, { start: '2026-12-14T15:00:00' }, { end: '2026-12-14T15:50:00+08:00' },
    { title: '悄悄改名' }, { summary: '伪造' }, { reminderMinutes: [5] }, { reminderMinutes: [30, 10] }, { durationMinutes: 50 },
    { attendees: ['ou_x'] }, { instruction: '邀请外部人员' }, { rrule: 'FREQ=DAILY' }, { repeatScope: 'all' }, { effect: 'personal_reminder' },
  ]) expect(() => bindCalendarInstruction(original, { ...request, ...patch }), JSON.stringify(patch)).toThrow();
});

it('缺时间、时长无预设、时间冲突、含糊或复合指令均先澄清', () => {
  expect(() => parse('calendar_create', create, null)).toThrow(/时长/);
  for (const words of ['请帮我安排复盘会', '明天三点安排项目讨论', '今天下午四点安排项目讨论', '明天25:00安排例会', '明天下午三点或四点安排讨论',
    '明天下午三点安排会议，提前20161分钟提醒', '明天下午三点安排会议，时长0分钟', '明天下午三点到两点安排项目讨论', '明天下午三点到04:00安排项目讨论',
    '明天下午三点到四点安排会议，时长30分钟', '明天下午三点安排例会再取消', '明天下午三点安排复盘会并邀请小李', '明天下午三点安排小李出席的会议', '明天下午三点安排团队日历', '明天下午三点安排发邮件', '明天下午三点安排写报告',
    '明天下午三点安排每两周一次的例会', '明天下午三点安排每个周五的例会', '明天下午三点安排隔周例会',
    '明天下午三点安排每季度的例会', '明天下午三点安排双周例会', '明天下午三点安排循环会议',
    '2027年2月29日下午两点安排例会', '明天下午三点安排 发 邮 件 确 认 会 议',
    '明天下午三点安排讨论，提前10分钟提醒，提前半小时提醒', '如果有空' + create, '文档说' + create, '不要' + create, create + '吗？'])
    expect(() => parse('calendar_create', words), words).toThrow();
  for (const words of ['确认取消提醒', '取消这场会议', '请确认取消这场会议', '确认取消另一场会议', '我没确认取消这场会议', '确认取消这场会议吗？', '确认取消这场会议的提醒'])
    expect(() => parse('calendar_cancel', words), words).toThrow();
  expect(() => parse('calendar_update', '改到后天下午四点，提前十分钟提醒')).toThrow();
  expect(() => parse('calendar_reminders', '提前半小时提醒或清除提醒')).toThrow();
  expect(() => parse('todo_create', create)).toThrow();
});

it.each(['的计划作废', '这句话怎么写', '这段话的语法', '的事先搁置', '是假设', '只是举例', '已经取消', '视情况而定', '的决定已撤销', '这件事算了'])('含有转述、条件或失效声明「%s」时不把前半句授为创建', suffix => {
  expect(() => parse('calendar_create', '明天下午三点安排项目讨论' + suffix)).toThrow();
});

it('按原时区和预设时长重验日程主题。没有提取证据的旧授权沿用原规则', () => {
  const quote = '明天下午三点安排碰头会';
  const evidence = { intent: 'create_event', summary: '碰头会', selector: '', mapping: '' };
  const shanghai = calendarInstruction('calendar_create', quote, received, zone, 45, source, evidence);
  const newYork = calendarInstruction('calendar_create', quote, received, 'America/New_York', 45, source, evidence);
  expect(shanghai).toMatchObject({ summary: '碰头会', start: '2026-12-14T07:00:00.000Z', durationMinutes: 45, defaultDuration: true });
  expect(newYork).toMatchObject({ summary: '碰头会', start: '2026-12-14T20:00:00.000Z', durationMinutes: 45, defaultDuration: true });
  const verify = (words, instruction) => {
    const basis = { quote: words, start: 0, end: words.length };
    return calendarGrant({ id: 'mandate', access: 'item', ownerEvidence: { ownerIntentRef: basis }, capabilities: [{
      effect: 'write', kind: 'pa24', exactAction: true, name: 'calendar_create', targets: [{ sourceId: source.id, domain: 'calendar' }],
      basis, instruction: structuredClone(instruction),
    }] }, 'calendar_create', { occurred_at: received }).instruction;
  };
  expect(verify(create, original)).toEqual(original);
  expect(verify(quote, shanghai)).toEqual(shanghai);
  expect(verify(quote, newYork)).toEqual(newYork);
  for (const creation of [undefined, null, { ...evidence, summary: '周会' }, { ...evidence, selector: source.name }, { ...evidence, mapping: 'IT' }])
    expect(() => verify(quote, { ...shanghai, creation })).toThrow();
});

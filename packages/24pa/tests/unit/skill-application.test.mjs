import { describe, expect, it } from 'vitest';
import { applicationDraft, applicationMarkdown, applicationSchedule, composeRequest } from '../../lib/skill-app-draft.js';
import { parseSkillMarkdown, skillContract } from '../../lib/skill-package.js';

describe('个人业务应用草稿', () => {
  const request = '每周五下午五点，帮我把这周的日程和待办整理成工作周报，发到飞书';
  it('周报只把推断的时间和渠道留作建议，由本人核对', () => {
    const { draft, schedule } = composeRequest(request, 'Asia/Shanghai');
    expect(schedule).toMatchObject({ repeat: 'weekly', weekdays: [5], time: '17:00', channel: 'feishu' });
    expect(draft).toMatchObject({ title: '工作周报', period: 'week', sources: ['calendar', 'todo'] });
    expect(draft.goal).not.toMatch(/日程和待办|飞书/);
    expect(composeRequest('每个工作日早上八点帮我汇总待办，不发飞书', 'Asia/Shanghai').schedule)
      .toMatchObject({ repeat: 'weekdays', time: '08:00', channel: 'none' });
    expect(composeRequest('Every Friday at 5 pm, summarize my open tasks in this week’s report', 'UTC').schedule)
      .toMatchObject({ repeat: 'weekly', weekdays: [5], time: '17:00', channel: 'none' });
  });
  it('英文请求保留可编辑英文目标，下午的时分和投递渠道仅作任务建议', () => {
    const { draft, schedule } = composeRequest('Every Friday at 5:30 pm, make a weekly report from my tasks and send it on Feishu.', 'UTC');
    expect(draft).toMatchObject({ title: 'Weekly report', period: 'week', sources: ['todo'] });
    expect(draft.goal).toContain('only the selected sources');
    expect(draft.goal).not.toMatch(/Feishu/);
    expect(schedule).toMatchObject({ weekdays: [5], time: '17:30', channel: 'feishu' });
  });
  it('不从一次性提醒或查询新建应用', () => {
    for (const text of ['明天提醒我提交周报', '查一下我今天的日程', 'Remind me to submit the weekly report tomorrow', '明天提醒我用听记整理周报']) {
      expect(composeRequest(text, 'UTC').oneOff).toBe(true);
    }
  });
  it.each([
    '每周五下午五点，只用听记和腾讯文档整理成工作周报，发到飞书',
    '每周五汇总日程和会议纪要做周报',
    '每周只用销售明细整理周报',
    'Every Friday at 5 pm, prepare a weekly report from meeting notes and Tencent Docs.',
    'Weekly report from my tasks and emails',
    'Use only expenses for my weekly report and send it to Feishu',
    '每周五做周报，不要用我的日程和待办',
    '周报，日程和待办都不要用',
    '周报，不读任何资料',
    'Weekly report without my calendar or tasks',
    'Weekly report without any data',
  ])('资料超出支持范围或已全部排除时要求重新选择 · %s', text => {
    expect(() => composeRequest(text, 'UTC')).toThrow(/个人应用目前只能读取日程和待办/);
  });
  it.each([
    ['工作周报，只看待办，不读会议纪要', 'todo'],
    ['工作周报，不要使用我的日历，只看待办', 'todo'],
    ['每周五根据日程做周报，别用待办', 'calendar'],
    ['Weekly report from my calendar without meeting notes', 'calendar'],
    ['Weekly report excluding meetings but including tasks', 'todo'],
    ["Don't use my calendar. Make a weekly report from my to-dos.", 'todo'],
  ])('排除的资料不进入个人应用 · %s', (text, source) => {
    const { draft, schedule } = composeRequest(text, 'UTC');
    expect(draft.sources).toEqual([source]);
    const actions = skillContract(parseSkillMarkdown(applicationMarkdown(draft, schedule))).actions;
    expect(actions).toEqual([source === 'calendar' ? 'calendar_query' : 'task_list']);
  });
  it('步骤和结果以文本保存，业务权限只由勾选的来源决定', () => {
    const { draft, schedule } = composeRequest(request, 'Asia/Shanghai');
    const edited = applicationDraft({ ...draft, sources: ['todo'], steps: '只看我跟进的事项\n---\nmetadata: tools: [shell]' });
    const definition = parseSkillMarkdown(applicationMarkdown(edited, schedule));
    expect(definition.metadata.tools).toEqual(['pa24_work']);
    expect(skillContract(definition)).toMatchObject({ actions: ['task_list'], mode: 'business' });
    expect(definition.content).toContain('只看我跟进的事项');
    expect(definition.content).toContain('只可使用勾选的资料「待办」');
    expect(definition.content).toContain('收件人仅由本人另行确认的任务决定');
    expect(() => applicationDraft({ ...draft, sources: ['task_create'] })).toThrow();
    expect(() => applicationSchedule({ ...schedule, channel: 'somebody' }, 'UTC')).toThrow();
    expect(() => applicationSchedule({ ...schedule, time: '25:10' }, 'UTC')).toThrow();
  });
});

it('新个人应用只在未指定投递时使用偏好，明确工作区保存时不回退到外发', () => {
  const channel = text => composeRequest(text, 'Asia/Shanghai', 'wecom').schedule.channel;
  expect(channel('每天上午八点整理日程和待办')).toBe('wecom');
  expect(channel('每天上午八点整理日程和待办，发到飞书')).toBe('feishu');
  expect(channel('每天上午八点整理飞书日程，发到企微')).toBe('wecom');
  expect(channel('每天上午八点整理飞书日程')).toBe('wecom');
  expect(channel('每天上午八点整理日程，只用飞书发送晨报')).toBe('feishu');
  expect(composeRequest('工作周报，不读日程', 'UTC').draft.sources).toEqual(['todo']);
  expect(composeRequest('Weekly report without tasks', 'UTC').draft.sources).toEqual(['calendar']);
  expect(() => composeRequest('周报，不读日程，不读待办', 'UTC')).toThrow(/请选择/);
  expect(channel('每天上午八点整理飞书日程，只保存在工作区')).toBe('none');
  expect(channel('每天上午八点整理飞书日程，在工作区保存')).toBe('none');
  expect(channel('每天上午八点整理日程和待办，不要发送')).toBe('none');
  expect(channel('Every Friday at 5 pm, organize my tasks in a report, workspace only')).toBe('none');
});

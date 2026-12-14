import { expect, it } from 'vitest';
import { desktopGoal, asksForWecomRead } from '../../lib/desktop-goal.js';

const parse = text => desktopGoal(text, 'same-request');
const titles = text => parse(text).map(s => s.title);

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
    kind: 'brief', time: '08:00', target: 'feishu', repeat: text.includes('每天') ? 'daily' : 'weekdays',
  });
});

it.each(['现在是不是已经配置好基础环境？', '企业微信接入了吗？', '只看飞书和企微的接入状态', '查一下飞书的连接情况',
  '飞书和企微', '如何接入飞书？', '不要接入', '别接入企微和飞书', '不要查企微日程', '不设置工作日晨报',
  'Do not connect Feishu and WeCom', 'Check the WeCom calendar connection status', 'Are we already connected to WeCom?',
  '今天很开心', '你好', '明天14:00安排产品讨论', '明天提醒我查企微日程', '在企微新建一个日程',
  '定制一个工作日早报应用', '把明天的飞书日程改期', '查明天企微日程', '同步到企微日历',
  '同事说：“请帮我接入飞书和企业微信”', '示例：帮我接入飞书和企微', '取消工作日晨报',
])('提问、否定、引用、普通交办及已有计划操作不产生接入预览 · %s', text => {
  expect(parse(text)).toEqual([]);
});

it('绑定和偏好不授权读取，飞书与企微各自限定服务', () => {
  for (const text of ['用飞书查日程', '帮我连接企业微信', '日程和待办用企微', '不要查企微日程', '查企微日程的授权状态']) {
    expect(asksForWecomRead(text, 'calendar')).toBe(false);
  }
  const text = '只查今天的企微日程，不接飞书';
  expect(asksForWecomRead(text, 'calendar')).toBe(true);
  expect(asksForWecomRead(text, 'todo')).toBe(false);
});

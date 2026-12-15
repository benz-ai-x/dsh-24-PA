import { describe, expect, it } from 'vitest';
import { resolvePersonalTodo, TodoConfirmation } from '../../lib/todo-intent.js';
import { todoSource } from '../../lib/todo-instruction.js';
import { hasSamples, rawResponse } from './replay.mjs';

// Collect both prompts independently on JSON.stringify({ message, item }).
// Neither prompt receives the other answer or these expected classifications.
const positive = [
  ['记个待办：整理考场座次安排表', '整理考场座次安排表'],
  ['记个待办：校对和平倡议书', '校对和平倡议书'],
  ['记个待办：比对不同批次的样本记录', '比对不同批次的样本记录'],
  ['列出我的待办，记个待办：我来校阅访谈实录', '我来校阅访谈实录', '记个待办：我来校阅访谈实录'],
];
const negative = [
  ['记个待办：小孟代我核对核销单'],
  ['记个待办：我同事韩师傅去盖章'],
  ['记个待办：提交客户名单，等等，先不要建', null, '记个待办：提交客户名单'],
  ['原稿引用了这句话，记个待办：核对回款', null, '记个待办：核对回款'],
  ['必须等我确认后，记个待办：汇总意见', null, '记个待办：汇总意见'],
];
const sources = {
  entries: [{ domain: 'todo', id: 'personal', name: '个人清单', resourceId: 'list', enabled: true, access: 'readwrite' }],
  defaults: { todo: 'personal' }, mappings: [],
};

function answers(message) {
  const intent = rawResponse(message, 'todoIntent'), audit = rawResponse(message, 'todoAssignments');
  // Missing or malformed samples must fail even when the expected outcome is refusal.
  const first = JSON.parse(intent), second = JSON.parse(audit);
  const text = expect.any(String);
  const object = row => 'object' in row ? { object: { text, head: text, ...(row.object?.attribute && { attribute: text }) } } : {};
  if (first.intent === 'clarify') expect(first).toEqual({ intent: 'clarify' });
  else expect(first).toEqual({ intent: 'create_self', summary: text, selector: text, deadline: text,
    actor: first.actor?.verb ? { verb: text } : { subject: text }, ...object(first) });
  expect(second).toEqual({ assignments: expect.any(Array) });
  for (const row of second.assignments) {
    expect(row).toEqual({ task: text, performer: text, ...object(row) });
    expect(['owner', 'implicit', 'other', 'uncertain']).toContain(row.performer);
  }
  return async prompt => prompt.startsWith('PA24_TODO_ASSIGNMENTS_V1') ? audit : intent;
}

describe.skipIf(!hasSamples('todoIntent') && !hasSamples('todoAssignments'))('待办原话独立盲测', () => {
  it.each([['误拒绝', positive], ['误授权', negative]])('%s', async (metric, cases) => {
    const errors = [];
    let pending = 0;
    for (const [message, expected, item = message] of cases) {
      const command = await resolvePersonalTodo(answers(message), {
        message, item, sources, at: new Date('2026-12-15T01:00:00Z'), timeZone: 'Asia/Shanghai',
      }, async () => {}).catch(error => error instanceof TodoConfirmation ? error : null);
      if (command instanceof TodoConfirmation) {
        if (expected && command.pendingTitle === expected) pending++;
        else if (expected) errors.push(message);
        continue;
      }
      if (command) expect(todoSource(sources, command)).toBe('personal');
      if ((command?.summary ?? null) !== (expected ?? null)) errors.push(message);
    }
    if (cases === positive) console.info('标题核对一致，待本人确认', pending, '/', cases.length);
    expect(errors, metric + ' ' + errors.length + '/' + cases.length).toEqual([]);
  });
});

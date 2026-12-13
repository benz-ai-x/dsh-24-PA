import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMockLlm } from '../helpers/mock-llm.mjs';

let root, scriptPath, llm;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-mock-llm-'));
  scriptPath = join(root, 'script.json');
});
afterEach(async () => {
  await llm?.close();
  llm = null;
  await rm(root, { recursive: true, force: true });
});
const request = async (payload = {}) => {
  const response = await fetch(llm.url + '/messages', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'test', messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }], ...payload }) });
  expect(response.status).toBe(200);
  return response.text();
};

it.each(['dispatch', 'native-run'])('%s 只读脚本请求不得回写旧快照', async mode => {
  const script = mode === 'dispatch' ? { mode, defaultReply: 'done' } : { mode, rootStep: { text: 'done' } };
  await writeFile(scriptPath, JSON.stringify(script));
  await utimes(scriptPath, 0, 0);
  llm = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json') });
  expect(await request()).toContain('done');
  expect((await stat(scriptPath)).mtimeMs).toBe(0);
});

it.each(['old-tool-result', 'settlement-notice'])('明确的新维护指令与 %s 合并时仍执行一次，旧回执本身不触发维护', async kind => {
  const leadRequestText = '隔离测试：本人明确备份 request-unique';
  await writeFile(scriptPath, JSON.stringify({ mode: 'dispatch', leadRequestText,
    leadTool: { name: 'pa24_maintenance', input: { action: 'backup_create', requestId: 'request-unique' } }, leadReply: '已返回结果' }));
  llm = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json') });
  const older = kind === 'old-tool-result' ? { type: 'tool_result', tool_use_id: 'old-delegation', content: '已接纳旧交办' }
    : { type: 'text', text: 'Background subagent finished' };
  const tools = [{ name: 'pa24_delegate' }, { name: 'pa24_maintenance' }];
  const mixed = await request({ tools, messages: [{ role: 'user', content: [older, { type: 'text', text: leadRequestText }] }] });
  expect(mixed).toContain('"type":"tool_use"'); expect(mixed).toContain('"name":"pa24_maintenance"');
  const stale = await request({ tools, messages: [{ role: 'user', content: [older] }] });
  expect(stale).not.toContain('"type":"tool_use"'); expect(stale).toContain('已返回结果');
});

it.each([
  ['写方案那件事改到下午两点', { worker: 'calendar', title: '改期写方案', instruction: '改到 14:00' }],
  ['安排两个评审', ['A', 'B'].map(title => ({ worker: 'calendar', title, instruction: '安排评审' + title }))],
])('同批有旧通知和工具回执时，只委派本人这次的「%s」', async (leadRequestText, delegate) => {
  await writeFile(scriptPath, JSON.stringify({ mode: 'dispatch', leadRequestText, delegate }));
  llm = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json') });
  const older = [{ type: 'text', text: 'Background subagent finished: ' + leadRequestText },
    { type: 'tool_result', tool_use_id: 'old-calendar', content: leadRequestText }];
  const mixed = { role: 'user', content: [...older, { type: 'text', text: leadRequestText }] };
  const tools = [{ name: 'pa24_delegate' }];
  const reply = await request({ tools, messages: [mixed] });
  const expected = [].concat(delegate);
  expect(reply.match(/"name":"pa24_delegate"/g) ?? []).toHaveLength(expected.length);
  const calls = reply.split('\n').filter(line => line.startsWith('data:') && line.includes('input_json_delta'))
    .map(line => JSON.parse(JSON.parse(line.slice(5)).delta.partial_json));
  expect(calls).toEqual(expected);
  const unrelated = { type: 'text', text: '查一下今天的天气' };
  for (const content of [older, [...older, unrelated], [{ type: 'text', text: '[事项回传] ' + leadRequestText }, unrelated]]) {
    const stale = await request({ tools, messages: [mixed, { role: 'user', content }] });
    expect(stale).not.toContain('"type":"tool_use"');
  }
});

it('主人后续消息的那次调用：`{{workId}}` 取这段对话里路由答复给出的 workId', async () => {
  // #352. The answer of a routing call reaches the model as text blocks; the id is inside their text.
  const later = '撤回「建复盘会」的授权';
  const answer = JSON.stringify([{ type: 'text', text: JSON.stringify({ results: [{ quote: '建复盘会', outcome: 'accepted', workId: 'pa24-work-calendar-7f3a' }] }) }]);
  await writeFile(scriptPath, JSON.stringify({ mode: 'dispatch', leadRequestText: '建复盘会', leadTool: { name: 'pa24_route', input: { items: [] } },
    leadTools: [{ includes: later, tool: { name: 'pa24_route', input: { revokes: [{ quote: later, workId: '{{workId}}' }] } } }] }));
  llm = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json') });
  const tools = [{ name: 'pa24_delegate' }, { name: 'pa24_route' }];
  const history = [{ role: 'user', content: [{ type: 'text', text: '建复盘会' }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'text', text: JSON.stringify({ results: [{ quote: '建复盘会', outcome: 'accepted', workId: 'pa24-work-calendar-7f3a' }] }) }] }] }];
  expect(answer).toContain('pa24-work-calendar-7f3a');
  const asked = await request({ tools, messages: [...history, { role: 'user', content: [{ type: 'text', text: later }] }] });
  const call = JSON.parse(asked.split('\n').find(line => line.startsWith('data:') && line.includes('input_json_delta')).slice(5));
  expect(call.delta.partial_json).toBe(JSON.stringify({ revokes: [{ quote: later, workId: 'pa24-work-calendar-7f3a' }] }));
});

it('宿主附在末尾的「工具有增减」系统消息不算输入：仍按它前面主人那条消息回答，不重复委派', async () => {
  // A tool list that changed between two turns — the isolated entry switched on across a restart — makes the host
  // add a system message after the owner's message. It is a note, not a new request nor a continuation.
  const later = '把日程查询再办一遍';
  await writeFile(scriptPath, JSON.stringify({ mode: 'dispatch', leadRequestText: '查一下明天下午的日程', leadReply: '已经安排好了。',
    leadTool: { name: 'pa24_route', input: { items: [] } },
    leadTools: [{ includes: later, tool: { name: 'pa24_jobs', input: { action: 'continue', workId: 'pa24-work-calendar-7f3a' } } }] }));
  llm = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json') });
  const tools = [{ name: 'pa24_delegate' }, { name: 'pa24_route' }];
  const note = { role: 'system', content: [{ type: 'tool_addition', text: 'A tool was added to this conversation.' }] };
  const requestText = '查一下明天下午的日程';
  const history = [{ role: 'user', content: [{ type: 'text', text: requestText }] }];
  const first = await request({ tools, messages: [...history, { role: 'user', content: [{ type: 'text', text: later }] }, note] });
  expect(first).toContain('"name":"pa24_jobs"');
  const continued = await request({ tools, messages: [...history,
    { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'pa24_route', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '已接纳' }] }, note] });
  expect(continued).not.toContain('"type":"tool_use"'); expect(continued).toContain('已经安排好了。');
});

it('Worker 续办会话的脚本只数它自己那几次调用的结果：宿主替上一回合没答完的调用补的结果不算一步', async () => {
  // #346. A Worker whose run was interrupted goes on in its own session, and the host closes the call the lost
  // turn left — after the continuation has arrived, in the order it resolves them. What answers a call made
  // before the continuation is not a result of the continuation's steps.
  const later = '把建复盘会接着办完', create = { action: 'calendar_create', summary: '复盘会' };
  await writeFile(scriptPath, JSON.stringify({ mode: 'dispatch', workerTool: { name: 'pa24_work', input: { action: 'calendar_query' } },
    workerScripts: [{ includes: later, steps: [{ tool: 'pa24_work', input: create }], reply: '复盘会已经在，没有重复建。' }] }));
  llm = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json') });
  const tools = [{ name: 'pa24_run' }, { name: 'pa24_work' }];
  const before = [{ role: 'user', content: [{ type: 'text', text: '在团队日历上建一个复盘会' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'pa24_work', input: create }] }];
  const closed = { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'The tool call was interrupted.' }] };
  const again = await request({ tools, messages: [...before, { role: 'user', content: [{ type: 'text', text: later }] }, closed] });
  expect(again).toContain('"name":"pa24_work"'); expect(again).toContain('calendar_create');
  const done = await request({ tools, messages: [...before, { role: 'user', content: [{ type: 'text', text: later }] }, closed,
    { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_2', name: 'pa24_work', input: create }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_2', content: '{"eventId":"evt-1"}' }] }] });
  expect(done).not.toContain('"type":"tool_use"'); expect(done).toContain('复盘会已经在，没有重复建。');
});

it('顺序脚本仍原子保存游标', async () => {
  await writeFile(scriptPath, JSON.stringify({ steps: [{ text: 'done' }] }));
  await utimes(scriptPath, 0, 0);
  llm = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json') });
  expect(await request()).toContain('done');
  expect((await stat(scriptPath)).mtimeMs).toBeGreaterThan(0);
  expect(JSON.parse(await readFile(scriptPath, 'utf8')).nextIndex).toBe(1);
});

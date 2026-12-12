// #352. Hold the Worker's model response while the native inbox takes a supplement.
// Both cases end in stopped work, but only the running clock can return the unread input.
import { once } from 'node:events';
import { afterEach, expect, it } from 'vitest';
import { LINE_A, QUOTE_A, SUPPLEMENT, routingBoot, textBlocks, textOf } from '../helpers/routing-e2e.mjs';

const cleanup = [];
const boot = routingBoot(cleanup);
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

const HALT = '把日程查询停下', ANSWER = '请确认要查的是明天下午三点以后吗？';

async function unread(stopReason) {
  const timeout = stopReason === 'timed_out';
  let resume, release, held = false;
  const first = new Promise(resolve => { resume = resolve; });
  const second = new Promise(resolve => { release = resolve; });
  const opened = await boot({ entry: true, text: QUOTE_A, beforeReply: async body => {
    if (!body.tools?.some(tool => tool.name === 'pa24_work')) return;
    if (!(body.messages ?? []).findLast(message => message.role === 'user')?.content.some(block => block.type === 'tool_result')) return first;
    held = true;
    await second;
  }, script: { mode: 'dispatch', leadRequestText: QUOTE_A, leadReply: '已经安排好了。',
    leadReplyWhen: { includes: '[交回重评', text: ANSWER },
    leadTool: { name: 'pa24_route', input: {
      items: [{ quote: QUOTE_A, role: 'calendar', title: '日程查询' }],
      decisions: [{ quote: QUOTE_A, line: LINE_A }] } },
    leadTools: [{ includes: HALT, tool: { name: 'pa24_jobs', input: { action: 'stop', workId: '{{workId}}' } } }],
    workerTool: { name: 'pa24_run', input: { action: 'progress', stage: '已读到主人原话', completed: '确认要办的事项', next: '答复' } },
    workerReply: '已经查过日程。' } });
  cleanup.push(release, resume);
  const { host, llm, rows, count, ledger } = opened;
  const wait = (predicate, label) => host.waitUntil(predicate, { label, timeoutMs: 60_000 });
  const followup = () => rows("select status, adopted_turn from pa24_worker_run_input where scope->>'input' = 'followup'");
  const replies = () => rows("select status, content from pa24_outbox where dedup_key like 'reply:om_unread:%'");
  const history = () => rows("select d.kind from pa24_trigger_disposition d join pa24_trigger_event t on t.id = d.trigger_id where t.origin_event_id = 'om_unread' order by d.rowid").map(row => row.kind);
  await opened.inject('om_original', { messageId: 'msg_original' });
  await wait(() => count('outbox', "where dedup_key = 'reply:om_original:1' and status = 'sent'") && llm.log.some(request => request.tools.includes('pa24_work')), '交办已接纳、运行正在等待模型');
  if (timeout) {
    // Replace the 15 minute allowance before the next native step arms its timer.
    // The running host alone records the stop, the reason and what happened to the input.
    expect(ledger.prepare("update pa24_skill_run_control set state = json_set(state, '$.limitMs', 12000) where run_id in (select id from pa24_worker_run)").run().changes).toBe(1);
  }
  resume();
  await wait(() => held, '运行等待第二次模型答复');
  await opened.say('om_unread', SUPPLEMENT, { messageId: 'msg_unread', parentMessageId: 'msg_original' });
  await wait(() => followup()[0]?.status === 'received' && history().includes('reached'), '原运行收到补充');
  expect(followup()).toEqual([{ status: 'received', adopted_turn: null }]);
  expect(history()).toEqual(['decision', 'reached']);
  expect(replies()).toHaveLength(0);
  const [{ id: workId, status }] = rows('select id, status from pa24_work_item');
  expect(status).toBe('running');
  if (!timeout) await opened.say('om_halt', HALT);
  await wait(() => count('work_item', "where status = 'stopped'"), '交办停止');
  release();
  await wait(() => count('worker_run', "where status in ('stopped','timed_out')"), '停止回执');
  if (timeout) await wait(() => replies().some(row => row.status === 'sent'), '未读补充重评答复送达');
  else await wait(() => count('outbox', "where dedup_key like 'reply:om_halt:%' and status = 'sent'"), '停止答复送达');
  const check = () => {
    expect(rows('select id, status from pa24_work_item')).toEqual([{ id: workId, status: 'stopped' }]);
    expect(rows('select work_item_id, status, stop_reason from pa24_worker_run')).toEqual([{ work_item_id: workId, status: stopReason, stop_reason: stopReason }]);
    expect(followup()).toEqual([{ status: 'received', adopted_turn: null }]);
    expect(llm.log.filter(request => request.tools.includes('pa24_work')).flatMap(request => request.inputs.flatMap(textBlocks)).join('\n')).not.toContain(SUPPLEMENT);
    expect(history()).toEqual(timeout ? ['decision', 'reached', 'handback', 'reevaluated'] : ['decision', 'reached']);
    const returned = rows("select d.reason_code, d.route_note from pa24_routing_decision d join pa24_trigger_event t on t.id = d.trigger_id where t.origin_event_id = 'om_unread' and d.kind = 'handback'");
    expect(returned).toEqual(timeout ? [{ reason_code: 'ended_unread', route_note: expect.stringContaining('超时结束') }] : []);
    const evaluations = rows("select e.status, e.reason from pa24_routing_eval e join pa24_trigger_event t on t.id = e.trigger_id where t.origin_event_id = 'om_unread'");
    expect(evaluations).toEqual(timeout ? [{ status: 'closed', reason: 'answered' }] : []);
    expect(replies().map(textOf)).toEqual(timeout ? [ANSWER] : []);
    const lead = llm.log.filter(request => request.tools.includes('pa24_route')).flatMap(request => request.inputs.flatMap(textBlocks));
    const note = lead.find(text => text.includes('[交回重评'));
    if (timeout) {
      expect(note).toContain(`交办「日程查询」（编号 ${workId}）`);
      expect(note).toContain('没有被读到');
      expect(lead.some(text => text.includes(SUPPLEMENT) && !text.includes('[交回重评'))).toBe(true);
    } else expect(note).toBeUndefined();
  };
  check();
  const gone = once(host.child, 'exit');
  host.child.kill('SIGKILL'); await gone;
  await opened.relaunch({});
  check();
}

it('交办超时结束，未读、未答、未交回的补充退回原入口重评一次，重启不重复', () => unread('timed_out'), 600_000);
it('主人主动停止交办，未读补充不退回重评，重启也不再交办', () => unread('stopped'), 600_000);

// Superagent dispatch core, first phase: an authorization withdrawn, answers lost, a notice redelivered (#352), on
// the real Loader. Only the model and the Feishu platform are controlled. What is counted here is not the plugin's
// own account: the stub platform's own processes record the business writes it was asked for and the events it
// holds; the test reads the ledger from outside, across restarts of the host process.
//
// A Worker issues its next tool call only after the previous one has answered. So the write refused after the
// withdrawal is asked for once the first write's late answer has come; the order the two are in is the host's.
//
// What is damaged or missing is arranged in the ledger, as a process that lost a row leaves it: an item the entry
// accepted without its authorization; an item made before the entry whose record of the owner's words is gone.
// (With the entry on, `pa24_delegate` answers `needs-routing` in the entry's turn: old work is made with the entry
// off, and the host is started again with it on.)
import { afterEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { DAY, SOURCES, routingBoot } from '../helpers/routing-e2e.mjs';
import { deliveryFingerprint } from '../../lib/repo/plan-result.js';

const cleanup = [];
const boot = routingBoot(cleanup);
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

const WRITE_QUOTE = '在团队日历上建一个复盘会', WRITE_LINE = '建复盘会：在团队日历上建一个复盘会', WRITE_REPLY = '已在团队日历建好复盘会。';
const CREATE = { tool: 'pa24_work', input: { action: 'calendar_create', summary: '复盘会', start: `${DAY}T15:00:00+08:00`, end: `${DAY}T16:00:00+08:00` } };
/** The same first call as the scripted model's one call of a Worker (`workerTool` is `{ name, input }`; a step is `{ tool, input }`). */
const FIRST = { name: CREATE.tool, input: CREATE.input };
/** Another write the item was granted — to the same approved source — asked for after the withdrawal. */
const AGAIN = { tool: 'pa24_work', input: { action: 'calendar_create', summary: '第二次复盘会', start: `${DAY}T16:00:00+08:00`, end: `${DAY}T17:00:00+08:00`, sourceId: 'cal-team' } };
const WITHDRAW = '撤回「建复盘会」的授权，先别动我的日历', WITHDRAW_QUOTE = '撤回「建复盘会」的授权', HALT = '把建复盘会停下';
const READ_QUOTE = '查一下明天下午的日程', READ_LINE = '日程查询：查明天下午的日程';
/** The Lead's calls: the item is routed with the calendar write on the team calendar; later messages of the
 *  owner's withdraw it or stop the work. `{{workId}}` is the id the routing call answered with. */
const calls = later => ({ leadTool: { name: 'pa24_route', input: { items: [{ quote: WRITE_QUOTE, role: 'calendar', title: '建复盘会' }],
    decisions: [{ quote: WRITE_QUOTE, line: WRITE_LINE, writes: [{ domain: 'calendar', quote: WRITE_QUOTE }], targets: { calendar: 'cal-team' } }] } },
  ...(later ? { leadTools: [].concat(later) } : {}) });
const withdraw = { includes: WITHDRAW, tool: { name: 'pa24_route', input: { revokes: [{ quote: WITHDRAW_QUOTE, workId: '{{workId}}' }] } } };
const halt = { includes: HALT, tool: { name: 'pa24_jobs', input: { action: 'stop', workId: '{{workId}}' } } };
const SUPPLEMENT = '只看三点以后的', CONTINUE = '把日程查询再办一遍';
const QUERY = { name: 'pa24_work', input: { action: 'calendar_query', from: `${DAY}T13:00:00+08:00`, to: `${DAY}T18:00:00+08:00` } };
/** A Worker's call that makes its run wait for the owner; they answer with a reply, as a supplement reaches it. */
const WAIT = { name: 'pa24_run', input: { action: 'wait', kind: 'input', reason: '请说明范围' } };
const WAITING = { workerTool: WAIT, workerReply: '等待说明。' };

const gone = async host => { if (host.child.exitCode === null && host.child.signalCode === null) await new Promise(resolve => host.child.once('exit', resolve)); };
/** The host process is lost the way a crash loses it, and starts again on what it left. */
async function restart(opened, patch = {}) {
  const running = opened.host;
  running.child.kill('SIGKILL'); await gone(running);
  return opened.relaunch(patch);
}
/** Waits until the ledger and the stub platform say `check` holds; a wait that does not end says what they came to.
 *  (The host's own wait takes a snapshot predicate; these read files and a second ledger connection.) */
async function settled(opened, check, label, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    let holds = false;
    try { holds = await check(); } catch { holds = false; }
    if (holds) return;
    const short = (text, length = 500) => typeof text === 'string' ? text.slice(0, length) : text;
    // What the model was last asked and what it answered: a call that was refused, or never asked for, shows here.
    const texts = message => (message?.content ?? []).filter(block => block.type === 'text').map(block => short(block.text, 300));
    const model = opened.llm.requests.slice(-6).map(request => ({ tools: request.tools.filter(name => name.startsWith('pa24_')), step: request.step,
      last: short(request.lastUserText, 400), lastMessages: (request.inputs ?? []).slice(-2).map(texts), results: request.toolResults.slice(-2).map(result => short(result, 700)) }));
    const readings = JSON.stringify({ items: opened.rows('select id, status, progress, mandate_state from pa24_work_item'), operations: operations(opened).map(row => [row.action, row.status]),
      runs: opened.rows('select id, status, stop_reason, progress, result from pa24_worker_run').map(row => ({ ...row, id: short(row.id, 40), result: short(row.result, 500) })),
      runCalls: opened.rows('select tool, status, result from pa24_worker_run_call order by created_at, id').map(row => ({ tool: row.tool, status: row.status, result: short(row.result, 500) })),
      notices: opened.rows("select dedup_key, status, content from pa24_outbox where dedup_key like 'workitem:%'").map(row => ({ key: short(row.dedup_key, 80), status: row.status, content: short(row.content, 700) })),
      inbox: opened.rows('select event_id, status, request_id, error from pa24_inbox'), outbox: opened.rows('select dedup_key, status from pa24_outbox'),
      ...trace(opened),
      lark: (await creates(opened)).length, model, stderr: opened.host.logs().stderr.slice(-1500) }, null, 1);
    if (opened.host.child.exitCode !== null || opened.host.child.signalCode !== null) throw new Error(`等待${label}时宿主进程已退出。${readings}`);
    if (Date.now() > end) throw new Error(`等待${label}超时。${readings}`);
    await new Promise(resolve => setTimeout(resolve, 300));
  }
}
/** What the entry wrote about the owner's messages, and what the runs were given: where a message stopped on its way. */
function trace(opened) {
  const read = sql => { try { return opened.rows(sql); } catch { return null; } };
  return { dispositions: read('select t.origin_event_id as event, d.kind, d.work_item_id as work from pa24_trigger_disposition d join pa24_trigger_event t on t.id = d.trigger_id order by d.created_at, d.id'),
    decisions: opened.rows('select kind, reason_code from pa24_routing_decision order by created_at, id').map(row => [row.kind, row.reason_code]),
    inputs: read("select run_id, scope->>'input' as scope, status, adopted_turn from pa24_worker_run_input order by created_at") };
}
/** The creates the platform was asked for, whoever asked. */
const creates = async opened => (await opened.larkCalls()).filter(call => call.args[0] === 'calendar' && call.args[1] === 'events' && call.args[2] === 'create');
const item = opened => opened.rows('select id, status, mandate_state, decision_id from pa24_work_item')[0];
const operations = opened => opened.rows('select id, action, status, receipt, error from pa24_action_operation order by created_at, id');
const refusals = opened => opened.rows('select action, requested_domain, requested_source_id, code, reason from pa24_action_refusal order by created_at, id');
const decisions = opened => opened.rows('select kind, reason_code, work_item_id, mandate_id, route_note from pa24_routing_decision order by created_at, id');
const runs = opened => opened.rows('select id, status from pa24_worker_run');
const callsOf = opened => opened.rows('select tool, status from pa24_worker_run_call order by created_at, id');
const results = opened => opened.rows("select dedup_key, status from pa24_outbox where dedup_key like 'workitem:%'");
const json = value => typeof value === 'string' ? JSON.parse(value) : value;
/** The scripted model is changed between steps: it reads its script before every request. */
const rescript = (opened, script) => writeFile(opened.scriptPath, JSON.stringify(script));
/** An outbound row by the end of its key. */
const outbound = (opened, suffix) => opened.rows('select status, message_id, target, content from pa24_outbox where dedup_key like ?', `%${suffix}`)[0];
const supplements = (opened, workId) => opened.rows("select status, adopted_turn from pa24_worker_run_input where run_id in (select id from pa24_worker_run where work_item_id = ?) and scope->>'input' = 'followup' order by created_at", workId);

/** The owner's message goes in; the platform is asked for the write once and holds its answer. */
async function writingHeld(opened) {
  await opened.larkNext({ holdNext: { command: 'calendar.events.create' } });
  void opened.inject('om_e').catch(() => {});
  await settled(opened, async () => (await creates(opened)).length === 1 && (await opened.platformEvents()).length === 1, '平台收下写入、压着答复');
  await settled(opened, () => operations(opened).length === 1 && operations(opened)[0].status === 'running', '操作记为已领取');
}

it('同一运行内撤权：平台已写入 1 次、回执迟到；主人只撤权；之后同一运行再向原获准目标写——拒绝并记录；迟到的回执只补记原操作；平台累计 1 次', async () => {
  const opened = await boot({ entry: true, text: WRITE_QUOTE, config: { sources: SOURCES }, script: { mode: 'dispatch', leadRequestText: WRITE_QUOTE, leadReply: '已经安排好了。',
    ...calls([withdraw]), workerTool: FIRST, workerScripts: [{ includes: WRITE_QUOTE, steps: [CREATE, AGAIN, { tool: 'pa24_memory', input: { action: 'search', query: '敏感记忆' } }], reply: WRITE_REPLY }] } });
  await writingHeld(opened);
  const before = operations(opened)[0];

  void opened.say('om_withdraw', WITHDRAW).catch(() => {});
  await settled(opened, () => item(opened).mandate_state === 'revoked' && decisions(opened).some(row => row.kind === 'revoke'), '撤回入账');
  const held = await creates(opened);
  expect(held).toHaveLength(1);

  await opened.releaseLark();
  await settled(opened, () => refusals(opened).some(row => row.code === 'revoked'), '撤回之后的写入被拒');
  await settled(opened, () => results(opened).length > 0 && results(opened).every(row => row.status === 'sent'), '结果送达');

  expect(await creates(opened)).toHaveLength(1);
  expect(await opened.platformEvents()).toHaveLength(1);
  expect(operations(opened)).toMatchObject([{ id: before.id, action: 'calendar.create', status: 'succeeded', error: null }]);
  expect(refusals(opened)).toEqual([{ action: 'calendar_create', requested_domain: 'calendar', requested_source_id: 'cal-team', code: 'revoked', reason: expect.stringContaining('撤回') }]);
  expect(decisions(opened).map(row => [row.kind, row.reason_code, row.route_note])).toEqual([['accept', 'accepted', null], ['revoke', 'owner_revoked', WITHDRAW_QUOTE]]);
  expect(decisions(opened).every(row => row.work_item_id === item(opened).id && row.mandate_id !== null)).toBe(true);
  expect(item(opened)).toMatchObject({ status: 'completed', mandate_state: 'revoked' });
  expect(await runs(opened)).toHaveLength(1);
  expect(callsOf(opened).filter(row => row.tool === 'pa24_work').map(row => row.status)).toEqual(['succeeded', 'failed']);
  expect(opened.llm.requests.some(request => request.tools.includes('pa24_memory'))).toBe(true);
  const [memory] = opened.rows("select status, result from pa24_worker_run_call where tool = 'pa24_memory'");
  expect(memory).toMatchObject({ status: 'failed' });
  expect(json(memory.result).dispatch).toBe('denied');
  console.log('撤权 读数:', JSON.stringify({ creates: (await creates(opened)).length, platform: (await opened.platformEvents()).length, operations: operations(opened).map(row => row.status),
    refusals: refusals(opened).map(row => row.code), runs: (await runs(opened)).length, workItem: item(opened).id }));
});

it('主人主动停止后收到迟到回执：只补记原操作和原运行；新运行 0、新动作 0、结果通知 0', async () => {
  const opened = await boot({ entry: true, text: WRITE_QUOTE, config: { sources: SOURCES }, script: { mode: 'dispatch', leadRequestText: WRITE_QUOTE, leadReply: '已经安排好了。',
    ...calls([halt]), workerTool: FIRST } });
  await writingHeld(opened);
  const before = operations(opened)[0];

  void opened.say('om_halt', HALT).catch(() => {});
  await settled(opened, () => item(opened).status === 'stopped', '交办停止');
  const held = await creates(opened);
  expect(held).toHaveLength(1);

  // The answer arrives — for the run, or lost with the turn the stop ended, it is found again on a restart.
  await opened.releaseLark();
  await new Promise(resolve => setTimeout(resolve, 1500));
  await restart(opened);
  await settled(opened, () => operations(opened).some(row => row.id === before.id && row.status === 'succeeded'), '原操作补记', 120_000);

  expect(await creates(opened)).toHaveLength(1);
  expect(await opened.platformEvents()).toHaveLength(1);
  expect(operations(opened)).toHaveLength(1);
  expect((await runs(opened)).length).toBe(1);
  expect(refusals(opened)).toEqual([]);
  expect(results(opened).filter(row => row.status === 'sent')).toEqual([]);
  expect(item(opened)).toMatchObject({ status: 'stopped' });
  console.log('停止后迟到回执 读数:', JSON.stringify({ creates: (await creates(opened)).length, operations: operations(opened).map(row => row.status), runs: (await runs(opened)).length,
    workItem: item(opened), settledBy: json(operations(opened)[0].receipt).settledBy ?? null }));
});

it('平台写了 1 次、本地回执丢了：重启后沿原操作读回，只补记原操作；不换操作号、不新开运行、新增写入 0、成功通知 0', async () => {
  const opened = await boot({ entry: true, text: WRITE_QUOTE, config: { sources: SOURCES }, script: { mode: 'dispatch', leadRequestText: WRITE_QUOTE, leadReply: '已经安排好了。',
    ...calls(), workerTool: FIRST } });
  await opened.larkNext({ loseNext: { command: 'calendar.events.create' } });
  void opened.inject('om_e').catch(() => {});
  await settled(opened, () => operations(opened).length === 1 && operations(opened)[0].status === 'unknown', '操作结果未知');
  const lost = operations(opened)[0];
  expect(await creates(opened)).toHaveLength(1);

  await restart(opened);
  await settled(opened, () => operations(opened).some(row => row.id === lost.id && row.status === 'succeeded'), '原操作补记', 120_000);

  const receipt = json(operations(opened)[0].receipt);
  expect(await creates(opened)).toHaveLength(1);
  expect(await opened.platformEvents()).toHaveLength(1);
  expect(operations(opened)).toMatchObject([{ id: lost.id, action: 'calendar.create', status: 'succeeded' }]);
  expect(receipt).toMatchObject({ eventId: expect.stringMatching(/^evtstub-/), settledBy: 'found', sourceId: 'cal-team',
    // How it was proven stays on the operation: the object found to be its own.
    _reconciled: { by: 'unique_object', eventId: expect.stringMatching(/^evtstub-/) } });
  expect((await runs(opened)).length).toBe(1);
  expect(results(opened).filter(row => row.status === 'sent')).toEqual([]);
  expect(refusals(opened)).toEqual([]);
  console.log('丢回执 读数:', JSON.stringify({ creates: (await creates(opened)).length, platform: (await opened.platformEvents()).length, operation: lost.id, settledBy: receipt.settledBy, runs: (await runs(opened)).length }));
});

it('主人停下之后进程丢了、答复从未到达：重启后读回补记原操作；交办不复活、不新开运行、不发通知', async () => {
  const opened = await boot({ entry: true, text: WRITE_QUOTE, config: { sources: SOURCES }, script: { mode: 'dispatch', leadRequestText: WRITE_QUOTE, leadReply: '已经安排好了。',
    ...calls([halt]), workerTool: FIRST } });
  await writingHeld(opened);
  const before = operations(opened)[0];

  void opened.say('om_halt', HALT).catch(() => {});
  await settled(opened, () => item(opened).status === 'stopped', '交办停止');
  // The process is lost with the answer still held: it never reaches the ledger.
  await restart(opened);
  await settled(opened, () => operations(opened).some(row => row.id === before.id && row.status === 'succeeded'), '原操作补记', 120_000);

  const receipt = json(operations(opened)[0].receipt);
  expect(await creates(opened)).toHaveLength(1);
  expect(await opened.platformEvents()).toHaveLength(1);
  expect(operations(opened)).toMatchObject([{ id: before.id, action: 'calendar.create', status: 'succeeded' }]);
  expect(receipt).toMatchObject({ settledBy: 'found', _reconciled: { by: 'unique_object', eventId: receipt.eventId } });
  expect(item(opened)).toMatchObject({ status: 'stopped', mandate_state: 'active' });
  expect((await runs(opened)).length).toBe(1);
  expect(results(opened).filter(row => row.status === 'sent')).toEqual([]);
  expect(refusals(opened)).toEqual([]);
  console.log('停下后进程丢失 读数:', JSON.stringify({ creates: (await creates(opened)).length, platform: (await opened.platformEvents()).length, operations: operations(opened).map(row => row.status),
    workItem: item(opened).status, runs: (await runs(opened)).length, settledBy: receipt.settledBy }));
});

it('新版交办找不到授权快照：报告数据异常，之后的业务动作拒绝并记录；已获准的写入仍只那 1 次', async () => {
  const opened = await boot({ entry: true, text: WRITE_QUOTE, config: { sources: SOURCES }, script: { mode: 'dispatch', leadRequestText: WRITE_QUOTE, leadReply: '已经安排好了。',
    ...calls(), workerTool: FIRST, workerScripts: [{ includes: WRITE_QUOTE, steps: [CREATE, AGAIN], reply: WRITE_REPLY }] } });
  await writingHeld(opened);
  // The item the entry accepted, with its authorization gone from the ledger while its first write is under way.
  opened.ledger.prepare('delete from pa24_work_mandate where work_item_id = ?').run(item(opened).id);

  await opened.releaseLark();
  await settled(opened, () => refusals(opened).length > 0 && results(opened).length > 0 && results(opened).every(row => row.status === 'sent'), '动作被拒、结果送达');

  // The write authorized before the authorization was lost stands; the next one, on the same source and granted at
  // acceptance, is refused: the record is damaged, and nothing runs until it is understood.
  expect(await creates(opened)).toHaveLength(1);
  expect(await opened.platformEvents()).toHaveLength(1);
  expect(operations(opened)).toMatchObject([{ action: 'calendar.create', status: 'succeeded', error: null }]);
  expect(refusals(opened)).toEqual([{ action: 'calendar_create', requested_domain: 'calendar', requested_source_id: 'cal-team', code: 'no_mandate', reason: expect.stringContaining('数据异常') }]);
  expect((await runs(opened)).length).toBe(1);
  expect(item(opened)).toMatchObject({ status: 'completed', mandate_state: 'active' });
  console.log('缺授权快照 读数:', JSON.stringify({ creates: (await creates(opened)).length, platform: (await opened.platformEvents()).length, operations: operations(opened).map(row => row.status),
    refusals: refusals(opened).map(row => row.code), runs: (await runs(opened)).length, workItem: item(opened).status }));
});

/** An item as work was made before the entry, and still is where the entry is off: `pa24_delegate`, no routing
 *  decision, no authorization. Its first run asked for the schedule and ended. Then the instance is started again
 *  with the entry on, the owner has it continued, and the continued run waits for their word. */
async function legacyView(opened) {
  const { workspaceBinding } = await opened.host.api('snapshot');
  const { workspaceId } = await opened.host.api('action', { type: 'ontology.catalog', workspaceBinding });
  return opened.host.api('action', { type: 'ontology.read', workspaceBinding, ref: { workspaceId, kind: 'work', id: item(opened).id } });
}

async function oldWaiting() {
  const opened = await boot({ text: READ_QUOTE, config: { sources: SOURCES }, script: { mode: 'dispatch', leadReply: '已经安排好了。',
    delegate: { worker: 'calendar', title: '日程查询', instruction: READ_QUOTE }, workerTool: QUERY, workerReply: '明天下午三点是团队周会。' } });
  void opened.inject('om_e').catch(() => {});
  await settled(opened, () => outbound(opened, ':result:t1')?.status === 'sent', '首个运行的结果送达');
  const first = outbound(opened, ':result:t1');
  expect(item(opened)).toMatchObject({ status: 'completed', decision_id: null, mandate_state: null });

  const workId = item(opened).id;
  opened.host.child.kill('SIGKILL'); await gone(opened.host);
  await opened.legacyCopy(38);
  await opened.relaunch({ PA24_ROUTER_ENTRY: '1' });
  expect(opened.rows('select max(version) as revision from pa24_schema_migrations')[0].revision).toBeGreaterThanOrEqual(39);
  expect(item(opened).id).toBe(workId);
  expect(await legacyView(opened)).toMatchObject({ ref: { id: workId }, facts: { legacy: true, legacyEvidenceComplete: true }, missing: [] });
  expect(outbound(opened, ':result:t1').message_id).toBe(first.message_id);
  console.log('旧库升级原交办及回执', JSON.stringify({ workId, receipt: first.message_id, target: first.target }));
  await rescript(opened, { mode: 'dispatch', leadRequestText: READ_QUOTE, leadReply: '已经安排好了。',
    leadTools: [{ includes: CONTINUE, tool: { name: 'pa24_jobs', input: { action: 'continue', workId: item(opened).id, instruction: CONTINUE } } }], ...WAITING });
  void opened.say('om_continue', CONTINUE).catch(() => {});
  await settled(opened, () => item(opened).status === 'waiting_input', '续办的运行等待补充', 120_000);
  const answered = () => opened.rows("select status from pa24_outbox where dedup_key like 'reply:om_continue:%'");
  await settled(opened, () => answered().length > 0 && answered().every(row => row.status === 'sent'), '续办请求的答复送达');
  await rescript(opened, { mode: 'dispatch', leadRequestText: READ_QUOTE, leadReply: '好的，记下了。', ...WAITING, workerReplyWhen: { includes: SUPPLEMENT, text: '已按补充重新看过。' } });
  return { opened, first };
}
const noInvented = opened => expect(opened.rows('select decision_id, mandate_id, mandate_state from pa24_work_item where id = ?', item(opened).id))
  .toEqual([{ decision_id: null, mandate_id: null, mandate_state: null }]);

it('旧交办没有新版的授权快照、证据齐全：按原来的规则续办原项、回原身份；不补决定，不补快照', async () => {
  const { opened, first } = await oldWaiting();

  void opened.say('om_supplement', SUPPLEMENT, { parentMessageId: first.message_id }).catch(() => {});
  await settled(opened, async () => (await runs(opened)).length === 2 && item(opened).status === 'completed', '续办的运行按补充办完');

  // Their supplement went to the run that was waiting for it: no third run, nothing decided or authorized on their behalf.
  expect((await runs(opened)).length).toBe(2);
  expect((await supplements(opened, item(opened).id)).at(-1)).toMatchObject({ status: 'adopted' });
  noInvented(opened);
  expect(await opened.rows('select id from pa24_routing_decision where work_item_id = ?', item(opened).id)).toEqual([]);
  expect(opened.rows("select status, error from pa24_inbox where event_id = 'om_supplement'")).toEqual([{ status: 'delivered', error: null }]);
  // The answer comes back where the item's results always went: to the owner, on the channel they wrote on.
  const answers = opened.rows("select channel, target from pa24_outbox where dedup_key like 'workitem:%' and status = 'sent'");
  expect(answers.length).toBeGreaterThan(1);
  expect(answers.every(row => row.channel === 'feishu' && row.target === 'ou_test_owner')).toBe(true);
  console.log('旧交办证据齐全 读数:', JSON.stringify({ runs: (await runs(opened)).length, supplements: await supplements(opened, item(opened).id), answers: answers.length }));
});

it('旧交办的证据不全（主人原话的记录没有了）：不续办，把缺口告诉主人；历史仍可查，新运行 0、对外动作 0', async () => {
  const { opened, first } = await oldWaiting();
  opened.ledger.prepare('update pa24_work_item set owner_input = null where id = ?').run(item(opened).id);
  const sentBefore = new Set(opened.rows("select dedup_key from pa24_outbox where status = 'sent'").map(row => row.dedup_key));
  // What the continued run was given to start with (the owner's instruction to continue).
  const handedBefore = (await supplements(opened, item(opened).id)).length;

  void opened.say('om_supplement', SUPPLEMENT, { parentMessageId: first.message_id }).catch(() => {});
  await settled(opened, () => outbound(opened, 'route-legacy:om_supplement')?.status === 'sent', '缺口通知送达');

  expect(opened.rows("select status, error from pa24_inbox where event_id = 'om_supplement'")[0]).toMatchObject({ status: 'rejected', error: expect.stringContaining('证据不全') });
  expect(json(outbound(opened, 'route-legacy:om_supplement').content).text).toContain('缺主人原话');
  // Not continued: the run still waits, nothing was handed to it, and the only message sent since is the one about the gap.
  expect((await runs(opened)).length).toBe(2);
  expect(await supplements(opened, item(opened).id)).toHaveLength(handedBefore);
  expect(item(opened)).toMatchObject({ status: 'waiting_input' });
  const fresh = opened.rows('select dedup_key, channel from pa24_outbox where status = ?', 'sent').filter(row => !sentBefore.has(row.dedup_key));
  expect(fresh.map(row => [row.dedup_key, row.channel])).toEqual([['route-legacy:om_supplement', 'feishu']]);
  noInvented(opened);
  // The history is still there to be read.
  // (The workspace binding is the running host's: the one the file booted with ended with that process.)
  const binding = (await opened.host.api('snapshot')).workspaceBinding;
  const history = await opened.host.api('work.inspect', { workspaceBinding: binding, workId: item(opened).id });
  expect(history.work).toMatchObject({ id: item(opened).id, status: 'waiting_input' });
  expect(history.runs.total).toBe(2);
  const view = await legacyView(opened);
  expect(view).toMatchObject({ ref: { id: item(opened).id }, facts: { legacy: true, legacyEvidenceComplete: false } });
  expect(view.missing.join(' ')).toContain('主人原话');
  console.log('旧交办证据不全 读数:', JSON.stringify({ runs: (await runs(opened)).length, workItem: item(opened).status, gap: json(outbound(opened, 'route-legacy:om_supplement').content).text }));
});

it('通知补投三组：明确未送达可补投（接纳 1 次）；已有消息 ID 拒绝补投；未知不自动重发、补投被拒；三组业务写入 0', async () => {
  const opened = await boot({ entry: true, text: READ_QUOTE, events: [{ event_id: 'team-1', calendar_id: 'cal_team', summary: '团队周会', start: new Date(`${DAY}T15:00:00+08:00`).toISOString(),
    end: new Date(`${DAY}T16:00:00+08:00`).toISOString(), timezone: 'Asia/Shanghai', status: 'active' }], config: { sources: SOURCES }, script: { mode: 'dispatch', leadRequestText: READ_QUOTE, leadReply: '已经安排好了。',
    leadTool: { name: 'pa24_route', input: { items: [{ quote: READ_QUOTE, role: 'calendar', title: '日程查询' }], decisions: [{ quote: READ_QUOTE, line: READ_LINE }] } },
    workerTool: { name: 'pa24_work', input: { action: 'calendar_query', from: `${DAY}T13:00:00+08:00`, to: `${DAY}T18:00:00+08:00` } }, workerReply: '明天下午三点是团队周会。' } });
  void opened.inject('om_e').catch(() => {});
  await settled(opened, () => results(opened).length === 1 && results(opened)[0].status === 'sent', '结果送达');
  const row = opened.rows("select id, dedup_key from pa24_outbox where dedup_key like 'workitem:%'")[0];
  const [run] = await runs(opened);
  // The business result stands; only the delivery's own outcome is changed, as a delivery group starts.
  const id = row.id, deliveredAs = (status, messageId = null) => opened.ledger.prepare('update pa24_outbox set status = ?, message_id = ?, acceptance = NULL, attempts = 3, revision = revision + 1 where id = ?')
    .run(status, messageId, id);
  const delivery = () => opened.rows('select status, attempts, message_id from pa24_outbox where id = ?', id)[0];
  const fingerprint = () => deliveryFingerprint(opened.rows('select * from pa24_outbox where id = ?', id)[0]);
  const retry = () => opened.host.api('action', { type: 'plan.delivery', workspaceBinding: opened.binding, requestId: randomUUID(), confirm: true,
    op: 'retry', runId: run.id, outboxId: row.id, fingerprint: fingerprint() });

  // Not sent and no answer to go on: nothing is sent again by itself, and a retry is refused.
  deliveredAs('unknown');
  await new Promise(resolve => setTimeout(resolve, 8000));
  expect(delivery()).toMatchObject({ status: 'unknown', attempts: 3 });
  await expect(retry()).rejects.toThrow();

  // The platform already took it (its message id is on record): only the ledger says so; nothing is sent again.
  deliveredAs('failed', 'om_already');
  await expect(retry()).rejects.toThrow();
  expect(delivery()).toMatchObject({ status: 'failed', attempts: 3, message_id: 'om_already' });

  // Known not delivered, and retryable: this one notice is sent again — once — and nothing else is written.
  deliveredAs('failed');
  await retry();
  await settled(opened, () => delivery().status === 'sent', '补投送达');

  expect(delivery()).toMatchObject({ status: 'sent', attempts: 1, message_id: expect.any(String) });
  expect(await creates(opened)).toEqual([]);
  // The only event on the platform is the one the file started with (the sample of the schedule query).
  expect((await opened.platformEvents()).map(row => row.event_id)).toEqual(['team-1']);
  console.log('补投 读数:', JSON.stringify(delivery()));
});

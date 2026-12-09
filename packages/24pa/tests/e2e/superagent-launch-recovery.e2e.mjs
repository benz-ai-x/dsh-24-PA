// Superagent dispatch core, first phase: the two launch breakpoints (#351), on the real Loader, with the host
// process lost the way a crash loses it — SIGKILL at a named point — and started again on what it left. Only the
// model and the Feishu platform are controlled. What is counted here is not the plugin's own account: a test
// plugin in the isolated profile records every start the plugin asked the host for, what the host took, what
// was sent on to a run's session and what the channel was asked to deliver; the stub platform's own processes
// record the business writes; the test reads the ledger and the host's session store from outside.
//
// Breakpoint A: the entry's acceptance is committed, and the submit was never claimed — before the capacity was
// taken (A1), or after it (A2). No claim on record proves the host was never asked: the start is made once.
// Breakpoint B: the host took the first input, and the ledger has no receipt — the process is lost as the start
// returned (B1), or after the input was in the session and its writer confirmed it in the store (B2).
import { afterEach, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { managedSkillMarkdown } from '../helpers/superagent-dispatch.mjs';
import { sessionEvents } from '../helpers/executor-samples.mjs';
import { until } from '../helpers/until.mjs';
import { DAY, LINE_A, QUOTE_A, SOURCES, event, routingBoot } from '../helpers/routing-e2e.mjs';

const cleanup = [];
const boot = routingBoot(cleanup);
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

const lead = (quote, title, line, extra = {}) => ({ name: 'pa24_route', input: { items: [{ quote, role: 'calendar', title }], decisions: [{ quote, line, ...extra }] } });
/** The schedule Worker's one item, read-only: it asks the platform for the afternoon and says what it was shown. */
const READ = { text: QUOTE_A, script: { mode: 'dispatch', leadRequestText: QUOTE_A, leadReply: '已经安排好了。',
  leadTool: lead(QUOTE_A, '日程查询', LINE_A),
  workerTool: { name: 'pa24_work', input: { action: 'calendar_query', from: `${DAY}T13:00:00+08:00`, to: `${DAY}T18:00:00+08:00` } }, workerReply: '明天下午三点是团队周会。' } };
/** The schedule Worker's one item with a write behind it: it creates one event on the team calendar. */
const WRITE_QUOTE = '在团队日历上建一个复盘会', WRITE_LINE = '建复盘会：在团队日历上建一个复盘会', WRITE_REPLY = '已在团队日历建好复盘会。';
const WRITE = { text: WRITE_QUOTE, create: { name: 'pa24_work', input: { action: 'calendar_create', summary: '复盘会', start: `${DAY}T15:00:00+08:00`, end: `${DAY}T16:00:00+08:00` } },
  script: { mode: 'dispatch', leadRequestText: WRITE_QUOTE, leadReply: '已经安排好了。',
    leadTool: lead(WRITE_QUOTE, '建复盘会', WRITE_LINE, { writes: [{ domain: 'calendar', quote: WRITE_QUOTE }], targets: { calendar: 'cal-team' } }) } };
/** The managed business Skill's one item. */
const SKILL = { text: '下班前把到期待办列出来，标上来源', quote: '把到期待办列出来', line: '到期待办：列出今天到期的待办', result: '今天到期的待办有两项，均来自「工作」清单。' };

/** What the observer's record comes to. `resends` counts what would put a run's first input before its session
 *  again; `wakes` counts the Skill run module's control messages, which name an input already taken and carry
 *  no instruction of their own. `ownerTold` is how each message to the owner opens. */
function tally(list) {
  const of = type => list.filter(row => row.type === type);
  const results = new Set(of('channel-call').filter(row => /^「[^」]+」(?:已完成|未完成)：/.test(row.opens ?? '')).map(row => row.key));
  return {
    startCalls: of('start-call').length, refused: of('start-refused').length, hostAccepted: of('start-returned').length, flushConfirmed: of('flush').length,
    capacityCalls: of('capacity-call').length, submitCalls: of('submit-call').length,
    resends: of('send').filter(row => row.blocks.some(part => /^\[24PA (?:execution|skill run): /.test(part.marker ?? ''))).length,
    wakes: of('send').filter(row => row.blocks.some(part => (part.marker ?? '').startsWith('[24PA recover input:'))).length,
    resultsAsked: results.size, resultsAccepted: of('channel-accepted').filter(row => results.has(row.key)).length,
    ownerTold: of('channel-call').map(row => row.opens ?? `[${row.method}]`),
  };
}
/** Nothing was asked, taken, sent or delivered. */
const still = { startCalls: 0, refused: 0, hostAccepted: 0, flushConfirmed: 0, capacityCalls: 0, submitCalls: 0, resends: 0, wakes: 0, resultsAsked: 0, resultsAccepted: 0 };
/** The id the host gave the start it took the nth time the host process ran. */
const nativeId = (runs, index) => runs[index]?.find(row => row.type === 'start-returned')?.messageId ?? null;
const gone = async host => { if (host.child.exitCode === null && host.child.signalCode === null) await new Promise(resolve => host.child.once('exit', resolve)); };
const platformWrites = async opened => (await opened.larkCalls()).filter(call => call.args[0] === 'calendar' && call.args[1] === 'events' && call.args[2] === 'create');

/** The workspace with the observer installed, the host to be lost where `point` says. */
async function observed({ point, ...options }) {
  const fixture = await mkdtemp(join(tmpdir(), 'pa24-launch-observer-')); cleanup.push(() => rm(fixture, { recursive: true, force: true }));
  await writeFile(join(fixture, 'package.json'), JSON.stringify({ name: 'pa24-test-launch-breakpoint', version: '0.0.0', type: 'module', exports: { '.': './index.mjs' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }));
  await writeFile(join(fixture, 'cordis.patch.yml'), '- insert:\n    - id: pa24-test-launch-breakpoint\n      name: pa24-test-launch-breakpoint\n');
  await writeFile(join(fixture, 'index.mjs'), await readFile(new URL('../helpers/launch-breakpoint.mjs', import.meta.url)));
  const record = join(fixture, 'launch.jsonl'); await writeFile(record, '');
  const opened = await boot({ entry: true, events: [event('team-1', 'cal_team', '团队周会', '15:00', '16:00')], config: { sources: SOURCES },
    extraPlugins: [fixture], env: { PA24_TEST_LAUNCH_LOG: record, PA24_TEST_BREAKPOINT: point }, ...options });
  /** The observer's record, one list for each time the host process ran, in that order. */
  const runs = async () => {
    const list = (await readFile(record, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line));
    return [...new Set(list.map(row => row.boot))].map(id => list.filter(row => row.boot === id));
  };
  /** The owner's message goes in, and the process is lost where the point says: the answer never comes. */
  const lose = async (eventId = 'om_breakpoint') => {
    void opened.inject(eventId).catch(() => {});
    await gone(opened.host);
    return runs();
  };
  /** The host process starts again on what it left, with no point to be lost at. */
  const restart = async () => {
    const running = opened.host;
    if (running.child.exitCode === null && running.child.signalCode === null) { running.child.kill('SIGTERM'); await gone(running); }
    return opened.relaunch({ PA24_TEST_BREAKPOINT: '' });
  };
  /** What the ledger, the observer and the host say now, for a wait that did not end. */
  const diagnose = async () => {
    const pick = { work_item: 'id, status, progress, recovery_gen, execution_id, active_worker_run_id, active_skill_run_id', run_launch: 'id, status, native_message_id, reason',
      worker_run: 'id, status', worker_run_input: 'run_id, status, native_message_id, adopted_turn', skill_run: 'id, status, progress, session_id, recovery',
      skill_run_input: 'run_id, message_id, accepted, session_id', skill_run_native: 'run_id, kind, owner_id, native_id, start_data, end_data', skill_run_control: 'run_id, state',
      skill_run_session: 'run_id, session_id, parent_session_id', skill_run_call: 'run_id, tool, status', outbox: 'dedup_key, status, attempts', inbox: 'event_id, status, error',
      action_operation: 'action, status', action_refusal: 'action, code, reason' };
    const ledger = Object.fromEntries(Object.entries(pick).map(([table, columns]) => [table, opened.rows(`select ${columns} from pa24_${table}`)]));
    return JSON.stringify({ ledger, observer: (await runs()).map(tally), stderr: opened.host.logs().stderr.slice(-1200) }, null, 1);
  };
  /** Waits until `check` holds; a wait that does not end says what everything came to. */
  const settled = async (check, label, timeoutMs = 180_000) => {
    // A check that cannot be read yet — there is no such row — is one that does not hold yet.
    const holds = snapshot => { try { return check(snapshot); } catch { return false; } };
    try { await opened.host.waitUntil(holds, { label, timeoutMs, intervalMs: 300 }); }
    catch (error) { console.log(`${label}没有等到，各项读数：`, await diagnose()); throw new Error(`${label}没有等到：${error.message.split('\n')[0]}`); }
  };
  const opening = message => (message?.content ?? []).filter(part => part.type === 'text').map(part => String(part.text ?? '').slice(0, 48))[0] ?? null;
  /** What a breakpoint came to, in one line for the record: what each process did, what the host's own store
   * said of the run's session before the restart and says now, and the ids the original run kept. */
  const readings = async (point, sessionId, coldBefore, ids) => {
    console.log(`${point} 读数:`, JSON.stringify({ counts: (await runs()).map(row => { const { ownerTold, ...counts } = tally(row); return counts; }),
      coldBefore, coldAfter: coldRead(sessionId), ids }));
  };
  /** The host's own store of the run's session, read from outside every process that wrote it. */
  const coldRead = sessionId => {
    let events;
    try { events = sessionEvents(opened.hostRoot, sessionId); }
    catch { return { found: false, ended: 0, inputs: [] }; }
    const inputs = events.flatMap(entry => entry.type === 'user/message' ? [{ where: 'taken', id: entry.data?.id, from: entry.data?.source?.kind, opens: opening(entry.data) }]
      : entry.type === 'agent/inbox/spliced' ? (entry.data?.inserted ?? []).map(message => ({ where: 'queued', id: message.id, from: message.source?.kind, opens: opening(message) })) : []);
    return { found: true, ended: events.filter(entry => entry.type === 'turn/end').length, inputs };
  };
  const work = () => opened.rows('select id, title, status, progress, execution_id, execution_mode, active_worker_run_id, active_skill_run_id, child_session_id, recovery_gen from pa24_work_item');
  const runRows = () => opened.rows('select id, work_item_id, run_id, status, native_message_id from pa24_run_launch order by id');
  const runOf = itemId => opened.rows('select id, session_id, status from pa24_worker_run where work_item_id = ?', itemId);
  const inputOf = itemId => opened.rows('select i.status, i.native_message_id, i.adopted_turn from pa24_worker_run_input i join pa24_worker_run r on r.id = i.run_id where r.work_item_id = ? order by i.created_at, i.rowid', itemId);
  const results = itemId => opened.rows('select dedup_key, status, message_id, attempts from pa24_outbox where dedup_key like ? order by id', `workitem:${itemId}:result%`);
  /** Waits until the item's result has been delivered, and gives the outbox rows that carried one. */
  const delivered = itemId => settled(() => results(itemId).length > 0 && results(itemId).every(row => row.status === 'sent'), '结果送达').then(() => results(itemId));
  // Not a spread of `opened`: its `host` is a getter that follows restarts, and a spread would freeze the first.
  return { get host() { return opened.host; }, llm: opened.llm, ledger: opened.ledger, rows: opened.rows, count: opened.count, inject: opened.inject,
    scriptPath: opened.scriptPath, binding: opened.binding, larkCalls: opened.larkCalls, calendarOf: opened.calendarOf, platformEvents: opened.platformEvents,
    hostRoot: opened.hostRoot, runs, lose, restart, coldRead, work, runRows, runOf, inputOf, results, delivered, settled, diagnose, readings };
}

/** A managed business Skill installed and allowed for dispatch, as the owner does it from the Skill page. */
async function skillAllowed(opened) {
  const command = payload => opened.host.api('action', { type: 'skill.change', workspaceBinding: opened.binding, requestId: randomUUID(), ...payload });
  const created = (await command({ op: 'save', displayName: '到期待办', markdown: managedSkillMarkdown() })).entry;
  const entry = (await command({ op: 'publish', id: `managed:${created.id}`, expectedRevision: created.revision, confirm: true })).entry;
  await opened.host.api('action', { type: 'workspace.config-update', workspaceBinding: opened.binding, config: { enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'], extraBusinessSkills: [entry.name] } });
  await writeFile(opened.scriptPath, JSON.stringify({ mode: 'dispatch', leadRequestText: SKILL.quote, leadReply: '已经安排好了。',
    leadTool: { name: 'pa24_route', input: { items: [{ quote: SKILL.quote, role: 'skill', title: '到期待办' }], decisions: [{ quote: SKILL.quote, line: SKILL.line, skill: entry.name, note: '只读待办，不改待办' }] } },
    skillReply: SKILL.result }));
}
/** The Skill's run as the ledger has it: the run, its one work item and what is on record of its start. */
const skillOf = opened => ({
  run: opened.rows('select id, status, progress, session_id from pa24_skill_run')[0],
  item: opened.rows('select id, status, progress, active_skill_run_id, recovery_gen from pa24_work_item')[0],
  launches: opened.rows('select id, executor, status, native_message_id from pa24_run_launch'),
  inputs: opened.rows('select run_id, message_id, accepted from pa24_skill_run_input'),
});

// ---- breakpoint A: accepted and committed, the submit never claimed --------------------------------------

it('断点 A1（专业 Worker）：接纳已提交、还没占名额就退出——退出前启动调用 0；重启后启动 1 次，首轮恰有一条 WorkerRun，沿原交办跑完；再重启新增 0', async () => {
  const opened = await observed({ point: 'A1', text: READ.text, script: READ.script });
  const first = await opened.lose();
  expect(first).toHaveLength(1);
  expect(tally(first[0])).toMatchObject({ ...still, capacityCalls: 1 });
  // The acceptance is all there is: the item waits for a slot, nothing of a run exists.
  const [item] = opened.work();
  const coldBefore = opened.coldRead(item.child_session_id);
  expect(item).toMatchObject({ status: 'queued', execution_mode: 'worker', execution_id: null, active_worker_run_id: null, recovery_gen: 0 });
  expect([opened.runRows(), opened.runOf(item.id)]).toEqual([[], []]);
  expect(opened.rows('select kind, run_id from pa24_work_input')).toEqual([{ kind: 'start', run_id: null }]);

  await opened.restart();
  await opened.settled(() => opened.work()[0].status === 'completed', '交办完成');
  const sent = await opened.delivered(item.id);

  const second = tally((await opened.runs())[1]);
  expect(second).toMatchObject({ ...still, startCalls: 1, hostAccepted: 1, submitCalls: 1, resultsAsked: 1, resultsAccepted: 1 });
  const [run] = opened.runOf(item.id), [after] = opened.work(), native = nativeId(await opened.runs(), 1);
  expect(after).toMatchObject({ id: item.id, status: 'completed', recovery_gen: 0 });
  expect(run.id).toBe(after.active_worker_run_id);
  // The id the host gave when it took the input is the receipt, and what the run is verified by.
  expect(opened.runRows()).toEqual([{ id: after.execution_id, work_item_id: item.id, run_id: run.id, status: 'accepted', native_message_id: native }]);
  expect(opened.inputOf(item.id)).toEqual([{ status: 'adopted', native_message_id: native, adopted_turn: 1 }]);
  expect(sent.map(row => [row.dedup_key, row.attempts])).toEqual([[`workitem:${item.id}:result:t1`, 1]]);
  console.log('A1 owner told after restart:', JSON.stringify(second.ownerTold));

  // Started again once more: the start is on record, so nothing is started again.
  await opened.restart();
  await new Promise(resolve => setTimeout(resolve, 2500));
  expect(tally((await opened.runs())[2])).toMatchObject(still);
  expect(opened.runOf(item.id)).toHaveLength(1);
  console.log('A1 owner told, third start:', JSON.stringify(tally((await opened.runs())[2]).ownerTold));
  await opened.readings('A1（专业 Worker）', after.child_session_id, coldBefore, { work: after.id, execution: after.execution_id, run: run.id, native });
}, 600_000);

it('断点 A2（专业 Worker）：占了名额、还没领取提交就退出——退出前启动调用 0；重启后在原执行上启动 1 次，不另开 WorkerRun；再重启新增 0', async () => {
  const opened = await observed({ point: 'A2', text: READ.text, script: READ.script });
  const first = await opened.lose();
  expect(first).toHaveLength(1);
  expect(tally(first[0])).toMatchObject({ ...still, capacityCalls: 1, submitCalls: 1 });
  // The slot is taken and the run with its first input is bound; the host was never asked.
  const [item] = opened.work(), [run] = opened.runOf(item.id);
  const coldBefore = opened.coldRead(item.child_session_id);
  expect(item).toMatchObject({ status: 'running', execution_mode: 'worker', recovery_gen: 0 });
  expect(item.execution_id).toEqual(expect.any(String));
  expect(item.active_worker_run_id).toBe(run.id);
  expect(opened.rows('select kind, run_id from pa24_work_input')).toEqual([{ kind: 'start', run_id: run.id }]);
  expect(opened.runRows()).toEqual([]);
  expect(opened.inputOf(item.id)).toEqual([{ status: 'prepared', native_message_id: null, adopted_turn: null }]);

  await opened.restart();
  await opened.settled(() => opened.work()[0].status === 'completed', '交办完成');
  await opened.delivered(item.id);

  const second = tally((await opened.runs())[1]);
  expect(second).toMatchObject({ ...still, startCalls: 1, hostAccepted: 1, submitCalls: 1, resultsAsked: 1, resultsAccepted: 1 });
  const [after] = opened.work(), native = nativeId(await opened.runs(), 1);
  expect(after).toMatchObject({ id: item.id, execution_id: item.execution_id, active_worker_run_id: run.id, status: 'completed', recovery_gen: 0 });
  expect(opened.runOf(item.id)).toEqual([{ ...run, status: 'completed' }]);
  expect(opened.runRows()).toEqual([{ id: item.execution_id, work_item_id: item.id, run_id: run.id, status: 'accepted', native_message_id: native }]);
  expect(opened.inputOf(item.id)).toEqual([{ status: 'adopted', native_message_id: native, adopted_turn: 1 }]);
  console.log('A2 owner told after restart:', JSON.stringify(second.ownerTold));

  await opened.restart();
  await new Promise(resolve => setTimeout(resolve, 2500));
  expect(tally((await opened.runs())[2])).toMatchObject(still);
  expect(opened.runOf(item.id)).toEqual([{ ...run, status: 'completed' }]);
  await opened.readings('A2（专业 Worker）', after.child_session_id, coldBefore, { work: after.id, execution: item.execution_id, run: run.id, native });
}, 600_000);

it('断点 A1（受管业务 Skill）：还没占名额就退出——重启后启动 1 次，沿用的就是待启动的那个原运行 ID；再重启新增 0', async () => {
  const opened = await observed({ point: 'A1', text: SKILL.text, script: { steps: [] } });
  await skillAllowed(opened);
  const first = await opened.lose();
  expect(first).toHaveLength(1);
  expect(tally(first[0])).toMatchObject({ ...still, capacityCalls: 1 });
  const before = skillOf(opened);
  expect([before.run.status, before.item.status, before.item.active_skill_run_id]).toEqual(['pending', 'queued', before.run.id]);
  const coldBefore = opened.coldRead(before.run.session_id);
  expect([before.launches, before.inputs]).toEqual([[], []]);

  await opened.restart();
  await opened.settled(() => skillOf(opened).run.status === 'completed', 'Skill 运行完成');
  await opened.delivered(before.item.id);

  const second = tally((await opened.runs())[1]);
  expect(second).toMatchObject({ ...still, startCalls: 1, hostAccepted: 1, submitCalls: 1, resultsAsked: 1, resultsAccepted: 1 });
  const after = skillOf(opened);
  expect([after.run.id, after.run.session_id, after.item.id]).toEqual([before.run.id, before.run.session_id, before.item.id]);
  expect(opened.count('skill_run')).toBe(1);
  expect(after.launches).toEqual([{ id: before.run.id, executor: 'skill', status: 'accepted', native_message_id: nativeId(await opened.runs(), 1) }]);
  expect(after.inputs).toEqual([{ run_id: before.run.id, message_id: after.launches[0].native_message_id, accepted: 1 }]);
  console.log('A1 skill owner told after restart:', JSON.stringify(second.ownerTold));

  await opened.restart();
  await new Promise(resolve => setTimeout(resolve, 2500));
  expect(tally((await opened.runs())[2])).toMatchObject(still);
  expect(opened.count('skill_run')).toBe(1);
  await opened.readings('A1（受管业务 Skill）', before.run.session_id, coldBefore, { work: before.item.id, run: after.run.id, session: after.run.session_id, native: after.launches[0].native_message_id });
}, 600_000);

it('断点 A2（受管业务 Skill）：占了名额、还没领取提交就退出——重启后在原运行上启动 1 次，不被当成丢了历史；再重启新增 0', async () => {
  const opened = await observed({ point: 'A2', text: SKILL.text, script: { steps: [] } });
  await skillAllowed(opened);
  const first = await opened.lose();
  expect(first).toHaveLength(1);
  expect(tally(first[0])).toMatchObject({ ...still, capacityCalls: 1, submitCalls: 1 });
  const before = skillOf(opened);
  expect([before.run.status, before.item.status, before.item.active_skill_run_id]).toEqual(['running', 'running', before.run.id]);
  const coldBefore = opened.coldRead(before.run.session_id);
  expect([before.launches, before.inputs]).toEqual([[], []]);

  await opened.restart();
  await opened.settled(() => skillOf(opened).run.status === 'completed', 'Skill 运行完成');
  await opened.delivered(before.item.id);

  const second = tally((await opened.runs())[1]);
  expect(second).toMatchObject({ ...still, startCalls: 1, hostAccepted: 1, submitCalls: 1, resultsAsked: 1, resultsAccepted: 1 });
  const after = skillOf(opened);
  expect([after.run.id, after.run.session_id, after.item.id, opened.count('skill_run')]).toEqual([before.run.id, before.run.session_id, before.item.id, 1]);
  expect(after.launches).toEqual([{ id: before.run.id, executor: 'skill', status: 'accepted', native_message_id: nativeId(await opened.runs(), 1) }]);
  console.log('A2 skill owner told after restart:', JSON.stringify(second.ownerTold));

  await opened.restart();
  await new Promise(resolve => setTimeout(resolve, 2500));
  expect(tally((await opened.runs())[2])).toMatchObject(still);
  await opened.readings('A2（受管业务 Skill）', before.run.session_id, coldBefore, { work: before.item.id, run: after.run.id, session: after.run.session_id, native: after.launches[0].native_message_id });
}, 600_000);

// ---- breakpoint B: the host took the first input, the ledger has no receipt ---------------------------------

it('断点 B1（专业 Worker）：启动接口返回后进程立刻丢失——宿主接纳 1、本地回执 0；重启后不重新启动、不重发；冷读找不到会话，交办待核对并写明所缺证据', async () => {
  const opened = await observed({ point: 'B1', text: READ.text, script: READ.script });
  const first = await opened.lose();
  expect(first).toHaveLength(1);
  expect(tally(first[0])).toMatchObject({ ...still, startCalls: 1, hostAccepted: 1, capacityCalls: 1, submitCalls: 1 });

  // The ledger has the claim and nothing after it: what a start nobody can vouch for leaves.
  const [item] = opened.work();
  const claim = { id: item.execution_id, work_item_id: item.id, run_id: item.active_worker_run_id, status: 'claimed', native_message_id: null };
  expect(item).toMatchObject({ status: 'running', execution_mode: 'worker', recovery_gen: 0 });
  expect(opened.runRows()).toEqual([claim]);
  const cold = opened.coldRead(item.child_session_id);
  console.log('B1 cold read:', JSON.stringify(cold), 'taken as:', first[0].find(row => row.type === 'start-returned').messageId);

  await opened.restart();
  await opened.settled(() => opened.work()[0].status !== 'running', '交办核对', 120_000);

  const second = tally((await opened.runs())[1]);
  expect(second).toMatchObject({ ...still, resultsAsked: 0, resultsAccepted: 0 });
  const settled = opened.work()[0];
  expect(settled.id).toBe(item.id);
  expect(settled.status).toBe('needs_reconciliation');
  expect(settled.progress).toContain('待核对');
  expect(opened.runRows()).toEqual([claim]);
  expect(await platformWrites(opened)).toEqual([]);
  console.log('B1 progress:', settled.progress, '| owner told:', JSON.stringify(second.ownerTold));
  await opened.readings('B1（专业 Worker）', item.child_session_id, cold, { work: item.id, execution: item.execution_id, run: item.active_worker_run_id, takenAs: first[0].find(row => row.type === 'start-returned').messageId });
}, 600_000);

it('断点 B2（专业 Worker）：原生输入已在会话里、持久化确认后进程丢失——宿主接纳 1、本地回执 0；重启后在原运行补回同一个原生消息 ID，不重新启动、不重发；回合没有做完，不发成功通知', async () => {
  const opened = await observed({ point: 'B2', text: READ.text, script: READ.script });
  const first = await opened.lose();
  expect(first).toHaveLength(1);
  const taken = first[0].find(row => row.type === 'start-returned').messageId;
  expect(tally(first[0])).toMatchObject({ ...still, startCalls: 1, hostAccepted: 1, flushConfirmed: 1, capacityCalls: 1, submitCalls: 1 });

  const [item] = opened.work();
  expect(opened.runRows()).toEqual([{ id: item.execution_id, work_item_id: item.id, run_id: item.active_worker_run_id, status: 'claimed', native_message_id: null }]);
  const cold = opened.coldRead(item.child_session_id);
  console.log('B2 cold read:', JSON.stringify(cold), 'taken as:', taken);
  // The store has the input the host took — once — and no turn that took it to its end.
  expect(cold.found).toBe(true);
  expect(cold.inputs.map(row => row.id)).toEqual([taken]);

  await opened.restart();
  await opened.settled(() => opened.work()[0].status !== 'running', '交办核对', 120_000);

  const second = tally((await opened.runs())[1]);
  expect(second).toMatchObject({ ...still, resultsAsked: 0, resultsAccepted: 0 });
  const settled = opened.work()[0];
  // The same native message id is on the claim and on the run's first input; the work waits to be checked, for
  // no turn that took the input has ended.
  expect(opened.runRows()).toEqual([{ id: item.execution_id, work_item_id: item.id, run_id: item.active_worker_run_id, status: 'accepted', native_message_id: taken }]);
  expect(opened.inputOf(item.id)).toEqual([{ status: 'received', native_message_id: taken, adopted_turn: null }]);
  expect(settled).toMatchObject({ id: item.id, status: 'needs_reconciliation', execution_id: item.execution_id, active_worker_run_id: item.active_worker_run_id });
  expect(opened.coldRead(item.child_session_id)).toEqual(cold);
  expect(await platformWrites(opened)).toEqual([]);
  console.log('B2 progress:', settled.progress, '| owner told:', JSON.stringify(second.ownerTold));
  await opened.readings('B2（专业 Worker）', item.child_session_id, cold, { work: item.id, execution: item.execution_id, run: item.active_worker_run_id, takenAs: taken });
}, 600_000);

it('断点 B1（受管业务 Skill）：启动接口返回后进程立刻丢失——重启后不重新启动、不重发；运行和交办待核对', async () => {
  const opened = await observed({ point: 'B1', text: SKILL.text, script: { steps: [] } });
  await skillAllowed(opened);
  const first = await opened.lose();
  expect(first).toHaveLength(1);
  expect(tally(first[0])).toMatchObject({ ...still, startCalls: 1, hostAccepted: 1, capacityCalls: 1, submitCalls: 1 });
  const before = skillOf(opened);
  expect([before.run.status, before.item.status]).toEqual(['running', 'running']);
  expect(before.launches).toEqual([{ id: before.run.id, executor: 'skill', status: 'claimed', native_message_id: null }]);
  const cold = opened.coldRead(before.run.session_id);
  console.log('B1 skill cold read:', JSON.stringify(cold));

  await opened.restart();
  await opened.settled(() => skillOf(opened).run.status !== 'running', 'Skill 运行核对', 120_000);

  const after = skillOf(opened), second = tally((await opened.runs())[1]);
  expect(second).toMatchObject({ ...still, resultsAsked: 0, resultsAccepted: 0 });
  expect([after.run.id, after.run.status, after.item.status]).toEqual([before.run.id, 'needs_reconciliation', 'needs_reconciliation']);
  expect(after.launches).toEqual(before.launches);
  console.log('B1 skill progress:', after.run.progress, '| item:', after.item.progress, '| owner told:', JSON.stringify(second.ownerTold));
  await opened.readings('B1（受管业务 Skill）', before.run.session_id, cold, { work: before.item.id, run: before.run.id, session: before.run.session_id, takenAs: nativeId(first, 0) });
}, 600_000);

it('断点 B2（受管业务 Skill）：原生输入已在会话里、持久化确认后进程丢失——重启后在原运行补回同一个原生消息 ID、不重新启动、不重发；发起会话对子会话的记录没有落盘，Skill 运行模块不沿它续办，运行和交办待核对', async () => {
  const opened = await observed({ point: 'B2', text: SKILL.text, script: { steps: [] } });
  await skillAllowed(opened);
  const first = await opened.lose();
  expect(first).toHaveLength(1);
  const taken = nativeId(first, 0);
  expect(tally(first[0])).toMatchObject({ ...still, startCalls: 1, hostAccepted: 1, flushConfirmed: 1, capacityCalls: 1, submitCalls: 1 });
  const before = skillOf(opened);
  expect(before.launches).toEqual([{ id: before.run.id, executor: 'skill', status: 'claimed', native_message_id: null }]);
  const cold = opened.coldRead(before.run.session_id);
  console.log('B2 skill cold read:', JSON.stringify(cold), 'taken as:', taken);
  expect(cold.inputs.map(row => row.id)).toEqual([taken]);

  await opened.restart();
  await opened.settled(() => skillOf(opened).run.status !== 'running', 'Skill 运行核对', 120_000);

  const after = skillOf(opened), second = tally((await opened.runs())[1]);
  // The receipt is back on the original run. Continuing it is the Skill run module's, by the host's own record
  // of which session asked for it — a record this exit left unconfirmed — so it waits to be checked instead.
  expect(second).toMatchObject({ ...still, resultsAsked: 0, resultsAccepted: 0 });
  expect([after.run.id, after.run.session_id, after.run.status]).toEqual([before.run.id, before.run.session_id, 'needs_reconciliation']);
  expect(after.run.progress).toContain('原 Worker 不属于原发起会话');
  expect(after.launches).toEqual([{ id: before.run.id, executor: 'skill', status: 'accepted', native_message_id: taken }]);
  expect(after.inputs).toEqual([{ run_id: before.run.id, message_id: taken, accepted: 1 }]);
  console.log('B2 skill progress:', after.run.progress, '| owner told:', JSON.stringify(second.ownerTold));
  await opened.readings('B2（受管业务 Skill）', before.run.session_id, cold, { work: before.item.id, run: before.run.id, session: before.run.session_id, takenAs: taken });
}, 600_000);

it('断点 B3（受管业务 Skill）：运行会话和发起会话的记录都确认落盘后进程丢失——重启后在原运行补回同一个原生消息 ID、不重新启动；原输入沿原会话续办到底，结果送出一次', async () => {
  const opened = await observed({ point: 'B3', text: SKILL.text, script: { steps: [] } });
  await skillAllowed(opened);
  const first = await opened.lose();
  expect(first).toHaveLength(1);
  const taken = nativeId(first, 0);
  expect(tally(first[0])).toMatchObject({ ...still, startCalls: 1, hostAccepted: 1, flushConfirmed: 2, capacityCalls: 1, submitCalls: 1 });
  const before = skillOf(opened);
  const cold = opened.coldRead(before.run.session_id);
  expect(cold.inputs.map(row => row.id)).toEqual([taken]);

  await opened.restart();
  await opened.settled(() => skillOf(opened).run.status === 'completed', 'Skill 运行完成');
  const sent = await opened.delivered(before.item.id);

  const after = skillOf(opened), second = tally((await opened.runs())[1]);
  // One start in all: the run's session was woken for the input it already held — a control message naming that
  // input, carrying no instruction — not asked for it again.
  expect(second).toMatchObject({ ...still, wakes: 1, resultsAsked: 1, resultsAccepted: 1 });
  expect([after.run.id, after.run.session_id, after.run.status, opened.count('skill_run')]).toEqual([before.run.id, before.run.session_id, 'completed', 1]);
  expect(after.launches).toEqual([{ id: before.run.id, executor: 'skill', status: 'accepted', native_message_id: taken }]);
  expect(after.inputs).toEqual([{ run_id: before.run.id, message_id: taken, accepted: 1 }]);
  expect(sent.map(row => [row.dedup_key, row.status, row.attempts])).toEqual([[`workitem:${before.item.id}:result:run:${before.run.id}`, 'sent', 1]]);
  console.log('B3 skill owner told after restart:', JSON.stringify(second.ownerTold));
  await opened.readings('B3（受管业务 Skill）', before.run.session_id, cold, { work: before.item.id, run: before.run.id, session: before.run.session_id, takenAs: taken });
}, 600_000);

it('断点 B3（专业 Worker）：运行会话和发起会话的记录都确认落盘后进程丢失——重启后同样在原运行补回同一个原生消息 ID；没有谁来接续 Worker 的首条输入，交办待核对', async () => {
  const opened = await observed({ point: 'B3', text: READ.text, script: READ.script });
  const first = await opened.lose();
  expect(first).toHaveLength(1);
  const taken = nativeId(first, 0);
  expect(tally(first[0])).toMatchObject({ ...still, startCalls: 1, hostAccepted: 1, flushConfirmed: 2, capacityCalls: 1, submitCalls: 1 });
  const [item] = opened.work();
  expect(opened.runRows()).toEqual([{ id: item.execution_id, work_item_id: item.id, run_id: item.active_worker_run_id, status: 'claimed', native_message_id: null }]);
  const cold = opened.coldRead(item.child_session_id);
  expect(cold.inputs.map(row => row.id)).toEqual([taken]);

  await opened.restart();
  await opened.settled(() => opened.work()[0].status !== 'running', '交办核对', 120_000);

  const second = tally((await opened.runs())[1]);
  expect(second).toMatchObject({ ...still, resultsAsked: 0, resultsAccepted: 0 });
  expect(opened.runRows()).toEqual([{ id: item.execution_id, work_item_id: item.id, run_id: item.active_worker_run_id, status: 'accepted', native_message_id: taken }]);
  expect(opened.inputOf(item.id)).toEqual([{ status: 'received', native_message_id: taken, adopted_turn: null }]);
  expect(opened.work()[0]).toMatchObject({ id: item.id, status: 'needs_reconciliation' });
  console.log('B3 worker progress:', opened.work()[0].progress);
  await opened.readings('B3（专业 Worker）', item.child_session_id, cold, { work: item.id, execution: item.execution_id, run: item.active_worker_run_id, takenAs: taken });
}, 600_000);

// ---- the host answered and the ledger could not keep it ------------------------------------------------
//
// Not a lost process: the host took the first input and said so, and the ledger refused the answer. The run is
// the host's to finish; it is not stopped for the ledger's fault. The answer is written when the ledger takes
// it — from what this process heard, or, if the process is lost meanwhile, from what the host's store kept.

const RECEIPT_FAULT = "create trigger launch_receipt_fault before update on pa24_run_launch when NEW.status <> 'claimed' begin select raise(abort, 'LAUNCH_RECEIPT_FAULT'); end";
/** Waits until `read()` shows the run ended as `done` says, and fails at once if `held` says it was held
 * on the way. Reads the ledger from outside the process; the host must still be there. */
async function endsWhen(opened, read, done, held) {
  for (let waited = 0; waited < 180_000; waited += 300) {
    if (opened.host.child.exitCode !== null || opened.host.child.signalCode !== null) throw new Error(`宿主提前退出：${opened.host.logs().stderr.slice(-1500)}`);
    const state = read();
    if (held(state)) throw new Error(`运行被按住：${JSON.stringify(state)}\n${await opened.diagnose()}`);
    if (done(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error(`没有等到办完：${await opened.diagnose()}`);
}
const workerItem = opened => opened.work()[0];
const HELD = status => status === 'needs_reconciliation' || status === 'failed';
/** The process is lost with no say in the matter, as a crash loses it. */
const crash = async host => { host.child.kill('SIGKILL'); await gone(host); };
/** The workspace with the write behind it, the ledger refusing the host's answer to the start from the first
 * moment. Gives the id the host gave the first input it took. */
async function writeWithFault() {
  const opened = await observed({ point: '', text: WRITE.text, script: { ...WRITE.script, workerTool: WRITE.create, workerReply: WRITE_REPLY } });
  // Only the ledger's record of the host's answer is refused; nothing else is touched.
  opened.ledger.exec(RECEIPT_FAULT);
  await opened.inject('om_receipt');
  // `until` stops at anything but undefined: an id not there yet is undefined, not the null `nativeId` gives.
  const taken = await until(async () => nativeId(await opened.runs(), 0) ?? undefined, '宿主接纳', opened.host);
  await opened.settled(() => opened.runRows()[0]?.status === 'claimed', '领取入账');
  return { opened, taken };
}
/** What is on record once the receipt is written back on the original run, the run having ended. */
function receiptWritten(opened, item, taken, sent) {
  expect(opened.runRows()).toEqual([{ id: item.execution_id, work_item_id: item.id, run_id: item.active_worker_run_id, status: 'accepted', native_message_id: taken }]);
  expect(opened.inputOf(item.id)).toEqual([{ status: 'adopted', native_message_id: taken, adopted_turn: 1 }]);
  expect(sent.map(row => [row.dedup_key, row.status, row.attempts])).toEqual([[`workitem:${item.id}:result:t1`, 'sent', 1]]);
}

it('回执写不进去（专业 Worker，进程没有丢）：宿主已收下首条输入——运行不被打断，业务真写入 1 次、结果送出 1 次；账本能写了，下一次轮询把听到的答复补上', async () => {
  const { opened, taken } = await writeWithFault();

  // The host took the input, so the run is the host's to finish — though the ledger has no receipt.
  const done = await endsWhen(opened, () => workerItem(opened), item => item?.status === 'completed', item => HELD(item?.status));
  const sent = await opened.delivered(done.id);
  expect(opened.runRows()).toEqual([{ id: done.execution_id, work_item_id: done.id, run_id: done.active_worker_run_id, status: 'claimed', native_message_id: null }]);
  // The business result is the platform's to check: one event, written once.
  expect(await platformWrites(opened)).toHaveLength(1);
  expect((await opened.platformEvents()).filter(row => row.summary === '复盘会')).toHaveLength(1);
  // The run's own adoption of its input is the run's record, made from the host's session; it is not the receipt.
  expect(opened.inputOf(done.id)).toMatchObject([{ status: 'adopted', adopted_turn: 1 }]);

  // The ledger takes the answer now. It is written as it was heard; nothing is read to decide anything.
  opened.ledger.exec('drop trigger launch_receipt_fault');
  await opened.settled(() => opened.runRows()[0].status === 'accepted', '回执补记');

  const seen = tally((await opened.runs())[0]);
  expect(seen).toMatchObject({ ...still, startCalls: 1, hostAccepted: 1, capacityCalls: 1, submitCalls: 1, resultsAsked: 1, resultsAccepted: 1 });
  const [after] = opened.work();
  expect(after).toMatchObject({ id: done.id, status: 'completed', execution_id: done.execution_id, active_worker_run_id: done.active_worker_run_id, recovery_gen: 0 });
  expect(opened.runOf(done.id)).toHaveLength(1);
  receiptWritten(opened, after, taken, sent);
  expect(await platformWrites(opened)).toHaveLength(1);
  expect(opened.rows('select action, status, attempt from pa24_action_operation')).toEqual([{ action: 'calendar.create', status: 'succeeded', attempt: 2 }]);
  // Nothing of this was put to the owner as a problem with the work.
  expect(seen.ownerTold.filter(words => /待核对|未启动|重新发送/.test(words))).toEqual([]);
  console.log('receipt fault, worker, same process:', JSON.stringify({ sent, ownerTold: seen.ownerTold }));
}, 600_000);

it('回执写不进去、随后进程丢失（专业 Worker）：运行已经办完才丢——重启后从宿主自己的存储补回同一个原生消息 ID；不重新启动、不重发、不二次通知', async () => {
  const { opened, taken } = await writeWithFault();

  const done = await endsWhen(opened, () => workerItem(opened), item => item?.status === 'completed', item => HELD(item?.status));
  const sent = await opened.delivered(done.id);
  expect(await platformWrites(opened)).toHaveLength(1);
  // What the first process leaves: the work finished and its result out, the receipt still missing — and the
  // host's own store holding the input it took and the turn that consumed it.
  expect(opened.runRows()).toEqual([{ id: done.execution_id, work_item_id: done.id, run_id: done.active_worker_run_id, status: 'claimed', native_message_id: null }]);
  const cold = opened.coldRead(done.child_session_id);
  console.log('receipt fault then crash, cold read:', JSON.stringify(cold));
  // The store holds the input the host took — queued into the session, then taken by its turn — and that
  // turn ended. What else the session took is the host's own context for that turn (its instructions, runtime,
  // skill catalog and time), under sources of its own — nothing of the plugin's.
  expect(cold.found).toBe(true);
  expect(cold.ended).toBe(1);
  expect(cold.inputs.slice(0, 2).map(({ where, id }) => ({ where, id }))).toEqual([{ where: 'queued', id: taken }, { where: 'taken', id: taken }]);
  expect(cold.inputs.slice(2).every(row => row.where === 'taken' && row.id !== taken)).toBe(true);
  const [runBefore] = opened.runOf(done.id);
  await crash(opened.host);

  // The ledger can record again, on a process that never heard the answer.
  opened.ledger.exec('drop trigger launch_receipt_fault');
  await opened.restart();
  await opened.settled(() => opened.runRows()[0].status === 'accepted', '回执补记');

  const second = tally((await opened.runs())[1]);
  expect(second).toMatchObject(still);
  const [after] = opened.work();
  expect(after).toMatchObject({ id: done.id, status: 'completed', execution_id: done.execution_id, active_worker_run_id: done.active_worker_run_id, recovery_gen: 0 });
  expect(opened.runOf(done.id)).toEqual([{ ...runBefore, status: 'completed' }]);
  receiptWritten(opened, after, taken, sent);
  // One result in all: asked for and taken once, in the process that ran the work.
  expect(tally((await opened.runs()).flat()).resultsAccepted).toBe(1);
  expect(await platformWrites(opened)).toHaveLength(1);
  console.log('receipt fault then crash, worker: owner told after restart:', JSON.stringify(second.ownerTold));
}, 600_000);

it('回执写不进去（受管业务 Skill，进程没有丢）：运行不被打断、办完、结果送出 1 次；账本能写了，下一次轮询补上听到的答复', async () => {
  const opened = await observed({ point: '', text: SKILL.text, script: { steps: [] } });
  await skillAllowed(opened);
  opened.ledger.exec(RECEIPT_FAULT);
  await opened.inject('om_receipt');
  const taken = await until(async () => nativeId(await opened.runs(), 0) ?? undefined, '宿主接纳', opened.host);
  await opened.settled(() => opened.runRows()[0]?.status === 'claimed', '领取入账');
  const before = skillOf(opened);
  // The Skill has no tool to call first: by now its turn may already be over. What matters is that nothing
  // held it, and where it ended.
  await endsWhen(opened, () => skillOf(opened), state => state.run.status === 'completed', state => HELD(state.run.status) || HELD(state.item.status));
  const sent = await opened.delivered(before.item.id);
  expect(opened.rows('select status from pa24_work_item where id = ?', before.item.id)).toEqual([{ status: 'completed' }]);
  expect(opened.runRows()).toMatchObject([{ id: before.run.id, status: 'claimed', native_message_id: null }]);
  expect(skillOf(opened).launches).toEqual([{ id: before.run.id, executor: 'skill', status: 'claimed', native_message_id: null }]);

  opened.ledger.exec('drop trigger launch_receipt_fault');
  await opened.settled(() => opened.runRows()[0].status === 'accepted', '回执补记');

  const seen = tally((await opened.runs())[0]);
  expect(seen).toMatchObject({ ...still, startCalls: 1, hostAccepted: 1, capacityCalls: 1, submitCalls: 1, resultsAsked: 1, resultsAccepted: 1 });
  const after = skillOf(opened);
  expect([after.run.id, after.run.status, after.item.status, opened.count('skill_run')]).toEqual([before.run.id, 'completed', 'completed', 1]);
  expect(after.launches).toEqual([{ id: before.run.id, executor: 'skill', status: 'accepted', native_message_id: taken }]);
  // The run's own journal of its first input was the run module's to keep from the live session; the receipt
  // adds nothing to it.
  expect(after.inputs).toEqual([{ run_id: before.run.id, message_id: taken, accepted: 1 }]);
  expect(sent.map(row => [row.dedup_key, row.status, row.attempts])).toEqual([[`workitem:${before.item.id}:result:run:${before.run.id}`, 'sent', 1]]);
  console.log('receipt fault, skill:', JSON.stringify({ sent, ownerTold: seen.ownerTold }));
}, 600_000);

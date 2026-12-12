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
// returned (B1), or after the input was in the session and its writer confirmed it in the store (B2). Where the
// session of the start can never be gone on with — the host kept none (B1), or none it will carry a message to
// (B2) — a professional Worker's work is started again, once, as another run in another session, and nothing is
// sent to the first (#346; the owner's ruling of 2026-12-10). A Skill run's is left to be checked.
// After the launch: the Worker's first model request is in flight — the receipt on record, the first input in the
// conversation — when the process is lost, or when the service is stopped; and the service stopped once more
// while the turn a wake opened is running.
// Where the entry is off — the product's default, where the Lead's `pa24_delegate` starts the run and no claim is
// made — the same lost process and stop go on with the run the same way, and the three points are measured as they
// come on that path. The plugin tells the host's bus nothing with the entry off, so the observer has no record of
// what the owner was told there: the ledger's outbox rows say it.
import { afterEach, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { deliveryFingerprint } from '../../lib/repo/plan-result.js';
import { managedSkillMarkdown } from '../helpers/superagent-dispatch.mjs';
import { sessionEvents } from '../helpers/executor-samples.mjs';
import { until } from '../helpers/until.mjs';
import { DAY, LINE_A, QUOTE_A, SOURCES, event, routingBoot, textOf } from '../helpers/routing-e2e.mjs';

const cleanup = [];
const boot = routingBoot(cleanup);
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

const lead = (quote, title, line, extra = {}) => ({ name: 'pa24_route', input: { items: [{ quote, role: 'calendar', title }], decisions: [{ quote, line, ...extra }] } });
/** The schedule Worker's one item, read-only: it asks the platform for the afternoon and says what it was shown. */
const READ = { text: QUOTE_A, script: { mode: 'dispatch', leadRequestText: QUOTE_A, leadReply: '已经安排好了。',
  leadTool: lead(QUOTE_A, '日程查询', LINE_A),
  workerTool: { name: 'pa24_work', input: { action: 'calendar_query', from: `${DAY}T13:00:00+08:00`, to: `${DAY}T18:00:00+08:00` } }, workerReply: '明天下午三点是团队周会。' } };
/** The same item where the entry is off, the product's default: the Lead hands it to the Worker with `pa24_delegate`,
 *  and no routing decision and no authorization is made. */
const DIRECT = { text: QUOTE_A, entry: false, script: { mode: 'dispatch', leadReply: '已经安排好了。',
  delegate: { worker: 'calendar', title: '日程查询', instruction: QUOTE_A }, workerTool: READ.script.workerTool, workerReply: READ.script.workerReply } };
/** The schedule Worker's one item with a write behind it: it creates one event on the team calendar. */
const WRITE_QUOTE = '在团队日历上建一个复盘会', WRITE_LINE = '建复盘会：在团队日历上建一个复盘会', WRITE_REPLY = '已在团队日历建好复盘会。';
const WRITE = { text: WRITE_QUOTE, create: { name: 'pa24_work', input: { action: 'calendar_create', summary: '复盘会', start: `${DAY}T15:00:00+08:00`, end: `${DAY}T16:00:00+08:00` } },
  script: { mode: 'dispatch', leadRequestText: WRITE_QUOTE, leadReply: '已经安排好了。',
    leadTool: lead(WRITE_QUOTE, '建复盘会', WRITE_LINE, { writes: [{ domain: 'calendar', quote: WRITE_QUOTE }], targets: { calendar: 'cal-team' } }) } };
/** The managed business Skill's one item. */
const SKILL = { text: '下班前把到期待办列出来，标上来源', quote: '把到期待办列出来', line: '到期待办：列出今天到期的待办', result: '今天到期的待办有两项，均来自「工作」清单。' };

/** What the observer's record comes to. `resends` counts what would put a run's first input before its session
 *  again; `wakes` counts the recovery wake — the Skill run module's after a restart, and the Worker's — a control
 *  message that names an input already taken and carries no instruction of its own. `ownerTold` is how each message
 *  to the owner opens. */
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
/** What the restart tells the owner of a message whose turn was lost after it took work from it. It cannot yet know
 *  what becomes of that work — gone on with, started again, left to be checked, or left running where the host
 *  opens no turn — so it promises only what is finished, and sends the owner to the panel for the rest. */
const TAKEN = '服务重启打断了这条消息的回复，不用重新发送：交办过的事项，能自动接着办的会办完并通知你；没收到通知的，请到面板里查看交办状态。如还有没交办的事项，请重新说明。';
/** How such a message then stands on record. */
const INTERRUPTED = '重启中断了回复；这条消息交办过事项，不请重发';
/** Whether the restart's word to the owner of a message whose turn it lost has reached the channel. */
const skillReceiptSent = opened => opened.rows("select status from pa24_outbox where dedup_key = 'reply:om_breakpoint:1'")[0]?.status === 'sent';
const restartNoticeSent = opened => { const rows = opened.rows("select status from pa24_outbox where dedup_key like 'reconcile:%'"); return rows.length > 0 && rows.every(row => row.status === 'sent'); };
/** The id the host gave the start it took the nth time the host process ran. */
const nativeId = (runs, index) => runs[index]?.find(row => row.type === 'start-returned')?.messageId ?? null;
const gone = async host => { if (host.child.exitCode === null && host.child.signalCode === null) await new Promise(resolve => host.child.once('exit', resolve)); };
const platformWrites = async opened => (await opened.larkCalls()).filter(call => call.args[0] === 'calendar' && call.args[1] === 'events' && call.args[2] === 'create');
/** The types of the events a session holds in the host's own store, for the record; a session the store does not
 *  have yet is said so, not thrown. */
const eventTypesOf = (opened, sessionId) => { try { return sessionEvents(opened.hostRoot, sessionId).map(entry => entry.type); } catch (error) { return `not read: ${error.message}`; } };

/** The workspace with the observer installed, the host to be lost where `point` says. `entry` is whether the
 *  isolated message entry is on; off is the product's default. */
async function observed({ point, entry = true, ...options }) {
  const fixture = await mkdtemp(join(tmpdir(), 'pa24-launch-observer-')); cleanup.push(() => rm(fixture, { recursive: true, force: true }));
  await writeFile(join(fixture, 'package.json'), JSON.stringify({ name: 'pa24-test-launch-breakpoint', version: '0.0.0', type: 'module', exports: { '.': './index.mjs' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }));
  await writeFile(join(fixture, 'cordis.patch.yml'), '- insert:\n    - id: pa24-test-launch-breakpoint\n      name: pa24-test-launch-breakpoint\n');
  await writeFile(join(fixture, 'index.mjs'), await readFile(new URL('../helpers/launch-breakpoint.mjs', import.meta.url)));
  const record = join(fixture, 'launch.jsonl'); await writeFile(record, '');
  const opened = await boot({ entry, events: [event('team-1', 'cal_team', '团队周会', '15:00', '16:00')], config: { sources: SOURCES },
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
      action_operation: 'action, status', action_refusal: 'action, code, reason', worker_run_call: 'run_id, tool, status, substr(result, 1, 300) as result' };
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
  /** The one work item is decided: done, or left to be checked for good — not merely said to be unconfirmed while a
   *  start that may be lost is being confirmed. */
  const decided = () => { const [row] = work(); return row.status === 'completed' || (row.status === 'needs_reconciliation' && !row.progress.includes('正在确认')); };
  /** Waits until the item's result has been delivered, and gives the outbox rows that carried one. */
  const delivered = itemId => settled(() => results(itemId).length > 0 && results(itemId).every(row => row.status === 'sent'), '结果送达').then(() => results(itemId));
  // Not a spread of `opened`: its `host` is a getter that follows restarts, and a spread would freeze the first.
  return { get host() { return opened.host; }, llm: opened.llm, ledger: opened.ledger, rows: opened.rows, count: opened.count, inject: opened.inject, say: opened.say,
    scriptPath: opened.scriptPath, binding: opened.binding, larkCalls: opened.larkCalls, calendarOf: opened.calendarOf, platformEvents: opened.platformEvents,
    hostRoot: opened.hostRoot, runs, lose, restart, relaunch: opened.relaunch, coldRead, work, runRows, runOf, inputOf, results, delivered, decided, settled, diagnose, readings,
    /** How the stub platform answers its next write, and the release of an answer it holds (#352's ways). */
    larkNext: opened.larkNext, releaseLark: opened.releaseLark };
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
  run: opened.rows('select id, status, progress, session_id, work_item_id, skill_id, version_id from pa24_skill_run')[0],
  item: opened.rows('select id, status, progress, active_skill_run_id, recovery_gen from pa24_work_item')[0],
  launches: opened.rows('select id, executor, status, native_message_id from pa24_run_launch'),
  inputs: opened.rows('select run_id, message_id, accepted from pa24_skill_run_input'),
});
/** The version of the business Skill a run was pinned to, as the ledger keeps it: what the run's own record
 *  names, and the package and policy its authorization fixed. */
const pinnedSkill = (opened, run) => {
  const mandate = opened.rows('select policy_version, snapshot from pa24_work_mandate where work_item_id = ?', run.work_item_id)[0];
  return { skillId: run.skill_id, versionId: run.version_id, packageHash: json(mandate.snapshot).execution?.skill?.packageHash ?? null, policyVersion: mandate.policy_version };
};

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
  // On the restart the dispatcher's poll claims the capacity the lost process never did, then submits once.
  expect(second).toMatchObject({ ...still, capacityCalls: 1, startCalls: 1, hostAccepted: 1, submitCalls: 1, resultsAsked: 1, resultsAccepted: 1 });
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
  // As for a Worker: the dispatcher's poll claims the capacity on the restart, then submits once.
  expect(second).toMatchObject({ ...still, capacityCalls: 1, startCalls: 1, hostAccepted: 1, submitCalls: 1, resultsAsked: 1, resultsAccepted: 1 });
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

it('断点 B1（专业 Worker）：启动接口返回后进程立刻丢失——宿主接纳 1、本地回执 0；宿主的存储里没有这次运行的会话，重启后重新启动一次：另开一条运行、另起一个会话，原来那次启动记为放弃；不重发、不往原会话发，办完后结果送出一次；再重启新增 0', async () => {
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
  // The host's own store has no session for the start: nothing of it can have run.
  expect(cold).toEqual({ found: false, ended: 0, inputs: [] });

  await opened.restart();
  await opened.settled(opened.decided, '交办重新启动后办完');
  // Decided, but not as it should be: say what everything came to before saying so.
  if (opened.work()[0].status !== 'completed') console.log('came to:', await opened.diagnose());
  expect(opened.work()[0].status).toBe('completed');
  const sent = await opened.delivered(item.id);

  const second = tally((await opened.runs())[1]);
  // Nothing was sent to the session of the first start, and the first input was not sent again: the work is
  // started once more, in another session, and that run does the work.
  expect(second).toMatchObject({ ...still, startCalls: 1, hostAccepted: 1, submitCalls: 1, resultsAsked: 1, resultsAccepted: 1 });
  const [after] = opened.work(), runs = Object.fromEntries(opened.runOf(item.id).map(run => [run.id, run])), native = nativeId(await opened.runs(), 1);
  expect(after).toMatchObject({ id: item.id, status: 'completed', recovery_gen: 1 });
  expect(after.child_session_id).toMatch(/^pa24-worker-session-/);
  expect(after.child_session_id).not.toBe(item.child_session_id);
  // The first run never began and says so; the second is the work's run now, in the other session.
  expect(runs[item.active_worker_run_id]).toEqual({ id: item.active_worker_run_id, session_id: item.child_session_id, status: 'rejected' });
  expect(runs[after.active_worker_run_id]).toEqual({ id: after.active_worker_run_id, session_id: after.child_session_id, status: 'completed' });
  // The first start is closed as given up; the second is on record as any start is.
  const launches = Object.fromEntries(opened.runRows().map(row => [row.id, row]));
  expect(Object.keys(launches).sort()).toEqual([item.execution_id, after.execution_id].sort());
  expect(launches[item.execution_id]).toEqual({ id: item.execution_id, work_item_id: item.id, run_id: item.active_worker_run_id, status: 'abandoned', native_message_id: null });
  expect(launches[after.execution_id]).toEqual({ id: after.execution_id, work_item_id: item.id, run_id: after.active_worker_run_id, status: 'accepted', native_message_id: native });
  expect(opened.inputOf(item.id)).toEqual([
    { status: 'rejected', native_message_id: null, adopted_turn: null },
    { status: 'adopted', native_message_id: native, adopted_turn: 1 }]);
  expect(opened.rows('select status, progress from pa24_worker_run order by created_at')).toEqual([
    { status: 'rejected', progress: '宿主里没有留下这次运行的原会话。这次启动已放弃，未执行任何动作；已另行启动。' },
    { status: 'completed', progress: expect.any(String) }]);
  // The work's result goes out once, under the generation its second execution is.
  expect(sent.map(row => [row.dedup_key, row.attempts])).toEqual([[`workitem:${item.id}:result:t1:g1`, 1]]);
  expect(await platformWrites(opened)).toEqual([]);
  console.log('B1 owner told after restart:', JSON.stringify(second.ownerTold));

  // Started once more: nothing is asked of the host again.
  await opened.restart();
  await new Promise(resolve => setTimeout(resolve, 2500));
  expect(tally((await opened.runs())[2])).toMatchObject(still);
  expect(opened.runOf(item.id)).toHaveLength(2);
  await opened.readings('B1（专业 Worker）', item.child_session_id, cold, { work: item.id, firstExecution: item.execution_id, execution: after.execution_id,
    run: after.active_worker_run_id, session: after.child_session_id, takenAs: native });
}, 600_000);

it('断点 B2（专业 Worker）：原生输入已在会话里、持久化确认后进程丢失——宿主接纳 1、本地回执 0；发起会话对运行会话的记录没有留下，原会话接不上，而会话里一步没有开始：重启后重新启动一次，另起会话；不重发、不往原会话发，办完后结果送出一次；再重启新增 0', async () => {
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
  // What the session of the first start holds, as the host's own store keeps it: for the record, what "nothing of
  // the run begun" is on the real host.
  console.log('B2 first session events:', JSON.stringify(eventTypesOf(opened, item.child_session_id)));

  await opened.restart();
  await opened.settled(opened.decided, '交办重新启动后办完');
  // Decided, but not as it should be: say what everything came to before saying so.
  if (opened.work()[0].status !== 'completed') console.log('came to:', await opened.diagnose());
  expect(opened.work()[0].status).toBe('completed');
  const sent = await opened.delivered(item.id);

  const second = tally((await opened.runs())[1]);
  expect(second).toMatchObject({ ...still, startCalls: 1, hostAccepted: 1, submitCalls: 1, resultsAsked: 1, resultsAccepted: 1 });
  const [after] = opened.work(), runs = Object.fromEntries(opened.runOf(item.id).map(run => [run.id, run])), native = nativeId(await opened.runs(), 1);
  expect(after).toMatchObject({ id: item.id, status: 'completed', recovery_gen: 1 });
  expect(after.child_session_id).toMatch(/^pa24-worker-session-/);
  expect(after.child_session_id).not.toBe(item.child_session_id);
  expect(runs[item.active_worker_run_id]).toEqual({ id: item.active_worker_run_id, session_id: item.child_session_id, status: 'rejected' });
  expect(runs[after.active_worker_run_id]).toEqual({ id: after.active_worker_run_id, session_id: after.child_session_id, status: 'completed' });
  const launches = Object.fromEntries(opened.runRows().map(row => [row.id, row]));
  expect(Object.keys(launches).sort()).toEqual([item.execution_id, after.execution_id].sort());
  expect(launches[item.execution_id]).toEqual({ id: item.execution_id, work_item_id: item.id, run_id: item.active_worker_run_id, status: 'abandoned', native_message_id: taken });
  expect(launches[after.execution_id]).toEqual({ id: after.execution_id, work_item_id: item.id, run_id: after.active_worker_run_id, status: 'accepted', native_message_id: native });
  // The host did take the first start's input: that receipt stays on the record of the run that was given up.
  expect(opened.inputOf(item.id)).toEqual([
    { status: 'rejected', native_message_id: taken, adopted_turn: null },
    { status: 'adopted', native_message_id: native, adopted_turn: 1 }]);
  expect(opened.rows('select status, progress from pa24_worker_run order by created_at')).toEqual([
    { status: 'rejected', progress: '宿主没有留下发起会话对运行会话的记录，原会话无法接续。这次启动已放弃，未执行任何动作；已另行启动。' },
    { status: 'completed', progress: expect.any(String) }]);
  expect(sent.map(row => [row.dedup_key, row.attempts])).toEqual([[`workitem:${item.id}:result:t1:g1`, 1]]);
  // The session of the first start is as the process left it: nothing was sent to it, and nothing ran there.
  expect(opened.coldRead(item.child_session_id)).toEqual(cold);
  // For the record: what the session started again holds once the work is done in it — the host's own records of
  // making it first, then what the run did.
  console.log('B2 second session events:', JSON.stringify(eventTypesOf(opened, after.child_session_id)));
  expect(await platformWrites(opened)).toEqual([]);
  console.log('B2 owner told after restart:', JSON.stringify(second.ownerTold));

  // Started once more: nothing is asked of the host again.
  await opened.restart();
  await new Promise(resolve => setTimeout(resolve, 2500));
  expect(tally((await opened.runs())[2])).toMatchObject(still);
  expect(opened.runOf(item.id)).toHaveLength(2);
  await opened.readings('B2（专业 Worker）', item.child_session_id, cold, { work: item.id, firstExecution: item.execution_id, execution: after.execution_id,
    run: after.active_worker_run_id, session: after.child_session_id, takenAs: native });
}, 600_000);

it('断点 B1（受管业务 Skill）：启动接口返回后进程立刻丢失——重启后不重新启动、不重发；运行和交办待核对，交办上写明所缺证据', async () => {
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
  await opened.settled(() => skillReceiptSent(opened), '重启后原接纳回执送达');

  const after = skillOf(opened), second = tally((await opened.runs())[1]);
  expect(second).toMatchObject({ ...still, resultsAsked: 0, resultsAccepted: 0 });
  expect([after.run.id, after.run.status, after.item.status]).toEqual([before.run.id, 'needs_reconciliation', 'needs_reconciliation']);
  // The item says what the launch check found missing; the run module's plainer account of the same lack stays on the run.
  expect(after.item.progress).toMatch(/^Skill 运行接纳待核对：宿主里找不到这次运行的原会话/);
  expect(after.run.progress).toContain('没有可核验的原运行历史');
  expect(after.launches).toEqual(before.launches);
  // The Lead's turn had taken work from the owner's message when the process was lost: the restart does not ask for
  // it again — and as this work is left to be checked, not finished, it does not say the work will be finished.
  expect(await ownerRows(opened)).toEqual([{ dedup_key: 'reply:om_breakpoint:1', kind: 'text', status: 'sent', attempts: 1, message_id: expect.any(String), text: `已安排交办：${SKILL.line}（编号 ${before.item.id}）` }]);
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
  await opened.settled(() => skillReceiptSent(opened), '重启后原接纳回执送达');

  const after = skillOf(opened), second = tally((await opened.runs())[1]);
  // The receipt is back on the original run. Continuing it is the Skill run module's, by the host's own record
  // of which session asked for it — a record this exit left unconfirmed — so it waits to be checked instead.
  expect(second).toMatchObject({ ...still, resultsAsked: 0, resultsAccepted: 0 });
  expect([after.run.id, after.run.session_id, after.run.status]).toEqual([before.run.id, before.run.session_id, 'needs_reconciliation']);
  expect(after.run.progress).toContain('原 Worker 不属于原发起会话');
  expect(after.launches).toEqual([{ id: before.run.id, executor: 'skill', status: 'accepted', native_message_id: taken }]);
  expect(after.inputs).toEqual([{ run_id: before.run.id, message_id: taken, accepted: 1 }]);
  // The owner is not asked for the message again, and is not told the work will be finished: it is left to be checked.
  expect(await ownerRows(opened)).toEqual([{ dedup_key: 'reply:om_breakpoint:1', kind: 'text', status: 'sent', attempts: 1, message_id: expect.any(String), text: `已安排交办：${SKILL.line}（编号 ${before.item.id}）` }]);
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
  await opened.readings('B3（受管业务 Skill）', before.run.session_id, cold, { work: before.item.id, run: before.run.id, session: before.run.session_id, takenAs: taken, skill: pinnedSkill(opened, after.run) });
}, 600_000);

it('断点 B3（专业 Worker）：运行会话和发起会话的记录都确认落盘后进程丢失——重启后在原运行补回同一个原生消息 ID，不重新启动、不重发；原运行沿原会话接着办完，结果送出一次', async () => {
  const continued = continuedTurnHold();
  const opened = await observed({ point: 'B3', text: READ.text, script: READ.script, beforeReply: continued.wrap() });
  const first = await opened.lose();
  expect(first).toHaveLength(1);
  const taken = nativeId(first, 0);
  expect(tally(first[0])).toMatchObject({ ...still, startCalls: 1, hostAccepted: 1, flushConfirmed: 2, capacityCalls: 1, submitCalls: 1 });
  const [item] = opened.work();
  expect(opened.runRows()).toEqual([{ id: item.execution_id, work_item_id: item.id, run_id: item.active_worker_run_id, status: 'claimed', native_message_id: null }]);
  const cold = opened.coldRead(item.child_session_id);
  expect(cold.inputs.map(row => row.id)).toEqual([taken]);

  const arrived = continued.arm();
  await opened.restart();
  await whileTheContinuedTurnRuns(arrived, opened, item);
  continued.letGo();
  await opened.settled(() => opened.work()[0].status === 'completed', '交办完成');
  const sent = await opened.delivered(item.id);

  const second = tally((await opened.runs())[1]);
  // One start in all. The restart has the session that asked for the run send its child one control message, which
  // names the input the host already holds: the host returns that input to the queue and takes it with the wake in
  // one turn. Not a start, and not the first input again.
  expect(second).toMatchObject({ ...still, wakes: 1, resultsAsked: 1, resultsAccepted: 1 });
  expect(second.ownerTold.filter(text => /^「[^」]+」(?:已完成|未完成)：/.test(text))).toEqual(['「日程查询」已完成：\n明天下午三点是团队周会。']);
  const [after] = opened.work(), [run] = opened.runOf(item.id);
  expect(after).toMatchObject({ id: item.id, status: 'completed', recovery_gen: 0, execution_id: item.execution_id, active_worker_run_id: item.active_worker_run_id });
  expect(run.id).toBe(after.active_worker_run_id);
  expect(opened.runRows()).toEqual([{ id: item.execution_id, work_item_id: item.id, run_id: run.id, status: 'accepted', native_message_id: taken }]);
  // The same input, taken to the end by the turn the wake opened; which turn number that is belongs to the host.
  expect(opened.inputOf(item.id)).toMatchObject([{ status: 'adopted', native_message_id: taken }]);
  expect(sent.map(row => [row.dedup_key, row.status, row.attempts])).toEqual([[`workitem:${item.id}:result:t2`, 'sent', 1]]);

  // Started again once more: the start and the end are on record, so nothing is asked again.
  await opened.restart();
  await new Promise(resolve => setTimeout(resolve, 2500));
  expect(tally((await opened.runs())[2])).toMatchObject(still);
  console.log('B3 worker owner told after restart:', JSON.stringify(second.ownerTold));
  await opened.readings('B3（专业 Worker）', item.child_session_id, cold, { work: item.id, execution: item.execution_id, run: item.active_worker_run_id, takenAs: taken });
}, 600_000);

// ---- after the launch: the Worker's first model request is in flight ------------------------------------
//
// The receipt is on record and the first input is in the conversation; the host is waiting for the model. The
// process is lost the way a crash loses it, or stopped the way a service is — which closes the open turn as aborted.
// Either way the run was cut short with nothing unknown about it: on the restart it goes on in its own session, and
// the work is completed and delivered once. The owner is not told it failed. A stop that comes again while the
// woken turn runs is the same case once more.

/** The scripted model's hold on the Worker's first request after `arm` was called: in a process started again that
 *  is the first request of the turn a recovery wake opened. `wrap` gives the model's reply hook, around the one a
 *  test has of its own. `reached` says the request came, `letGo` answers it. Held, the turn stays open across the
 *  plugin's own polls, as a turn doing real work does. */
function continuedTurnHold() {
  const hold = { armed: false, seen: false, reached: () => {}, letGo: () => {} };
  const wrap = inner => async body => {
    if (hold.armed && !hold.seen && (body.tools ?? []).some(tool => tool.name === 'pa24_work')) {
      hold.seen = true; hold.reached(); await new Promise(resolve => { hold.letGo = resolve; });
    }
    await inner?.(body);
  };
  return { wrap, arm: () => { hold.armed = true; hold.seen = false; return { reached: new Promise(resolve => { hold.reached = resolve; }) }; }, letGo: () => hold.letGo() };
}
/** The restarted plugin is given the turn the wake opened to wait on, and nothing is decided about the work while
 *  it runs: it is not failed, not left to be checked, and the owner is told nothing. */
async function whileTheContinuedTurnRuns(continued, opened, item) {
  await Promise.race([continued.reached, new Promise((_, reject) => setTimeout(() => reject(new Error('接续的那一回合没有开始')), 120_000))]);
  await new Promise(resolve => setTimeout(resolve, 3000));
  expect(opened.work()[0]).toMatchObject({ id: item.id, status: 'running', recovery_gen: 0, execution_id: item.execution_id, active_worker_run_id: item.active_worker_run_id });
  expect(await opened.results(item.id)).toEqual([]);
}

/** The owner's message goes in, and the scripted model holds the Worker's first request from then on: the host has
 *  the first input in the conversation, as its own store keeps it, and is waiting for the model until `release`. */
async function inFirstRequest(eventId, continued, way = READ) {
  let reached, release, seen = false;
  const inFlight = new Promise(resolve => { reached = resolve; }), held = new Promise(resolve => { release = resolve; });
  // The Worker's very first request: its tools are on it, its first input with the execution marker is in it, and
  // it has said nothing yet.
  const firstRequest = async body => {
    const texts = (body.messages ?? []).filter(message => message.role === 'user').flatMap(message => (message.content ?? []).filter(part => part.type === 'text').map(part => String(part.text ?? '')));
    if (!seen && (body.tools ?? []).some(tool => tool.name === 'pa24_work') && texts.some(text => text.includes('[24PA execution:')) && !(body.messages ?? []).some(message => message.role === 'assistant')) {
      seen = true; reached(); await held;
    }
  };
  const opened = await observed({ point: '', text: way.text, script: way.script, entry: way.entry ?? true, beforeReply: continued.wrap(firstRequest) });
  void opened.inject(eventId).catch(() => {});
  await Promise.race([inFlight, new Promise((_, reject) => setTimeout(() => reject(new Error('Worker 的首个模型请求没有来')), 120_000))]);
  const [item] = opened.work();
  // What a step took is in the conversation only once the host's store has it.
  for (let waited = 0; waited < 60_000 && !opened.coldRead(item.child_session_id).inputs.some(row => row.where === 'taken'); waited += 200) await new Promise(resolve => setTimeout(resolve, 200));
  return { opened, item, release };
}
/** The schedule Worker's one answer, as the owner is told it. */
const DONE = '「日程查询」已完成：\n明天下午三点是团队周会。';
/** What the ledger says the owner was told: every row asked of the channel, with how the channel answered and the
 *  text of it. Where the entry is off the plugin tells the host's bus nothing, so the observer has no record of
 *  it; the outbox has, whichever way the work came in. */
const ownerRows = async opened => (await opened.rows('select dedup_key, kind, status, attempts, message_id, content from pa24_outbox order by id'))
  .map(row => ({ dedup_key: row.dedup_key, kind: row.kind, status: row.status, attempts: row.attempts, message_id: row.message_id, text: textOf(row) }));
/** Waits until the Lead's turn is over and its answer has reached the channel: the owner's message stands as
 *  answered, and the Worker's request is the only thing in flight. */
async function leadAnswered(opened) {
  const answered = () => opened.rows('select status from pa24_inbox')[0]?.status === 'delivered'
    && opened.rows("select status from pa24_outbox where dedup_key like 'reply:%'").length > 0
    && opened.rows("select status from pa24_outbox where dedup_key like 'reply:%'").every(row => row.status === 'sent');
  for (let waited = 0; waited < 60_000 && !answered(); waited += 200) await new Promise(resolve => setTimeout(resolve, 200));
}
/** What the restart came to for a Worker whose run it found cut short in its first model request. With the entry
 *  on, a claim of the start is on record and the owner is told through the host's bus; with it off — the product's
 *  default — no claim is made, and the outbox says what the owner was told. `answered`: the Lead's turn was over
 *  before the restart, so the owner's message stood as answered. */
async function wentOn(opened, item, taken, label, continued, { entry = true, answered = false } = {}) {
  const arrived = continued.arm();
  const toldBefore = entry ? 0 : (await ownerRows(opened)).length;
  await opened.restart();
  await whileTheContinuedTurnRuns(arrived, opened, item);
  continued.letGo();
  await opened.settled(() => opened.work()[0].status === 'completed', '交办完成');
  const sent = await opened.delivered(item.id);

  const second = tally((await opened.runs())[1]);
  const told = entry ? second.ownerTold : (await ownerRows(opened)).slice(toldBefore).map(row => row.text);
  // For the record: what the restart asked of the host, what the owner was told while it ran, and how the owner's
  // message stands.
  console.log(`${label} after the restart:`, JSON.stringify({ asked: second, ownerTold: told, inbox: await opened.rows('select event_id, status, error from pa24_inbox order by rowid') }));
  // One start in all. The restart has the session that asked for the run send its child one control message, which
  // names the input the host already holds: a step had taken it, so the step takes a note in the wake's place that
  // says the turn was cut off. Not a start, and not the first input again. The result is asked of the channel once
  // and taken once, and the owner is not told the work failed: with the entry on, as the plugin tells the host's
  // bus; with it off nothing is told, and the outbox says the same. Where the owner's message stood as answered
  // before the restart, they are not asked to send it again either: the result is all they are told.
  if (entry) {
    expect(second).toMatchObject({ ...still, wakes: 1, resultsAsked: 1, resultsAccepted: 1 });
    expect(told.filter(text => /^「[^」]+」(?:已完成|未完成)：/.test(text))).toEqual([DONE]);
    if (answered) expect(told).toEqual([DONE]);
  } else {
    expect(second).toEqual({ ...still, wakes: 1, ownerTold: [] });
    expect(await ownerRows(opened)).toHaveLength(toldBefore + 1);
    expect((await ownerRows(opened)).slice(toldBefore)).toEqual([{ dedup_key: `workitem:${item.id}:result:t2`, kind: 'text', status: 'sent', attempts: 1, message_id: expect.any(String), text: DONE }]);
    expect(await opened.rows('select status, error from pa24_inbox')).toEqual([{ status: 'delivered', error: null }]);
  }
  const [after] = opened.work(), [run] = opened.runOf(item.id);
  expect(after).toMatchObject({ id: item.id, status: 'completed', recovery_gen: 0, execution_id: item.execution_id, active_worker_run_id: item.active_worker_run_id });
  expect(run.id).toBe(after.active_worker_run_id);
  // The claim the entry's acceptance made of the start, as the host took it; none is made with the entry off.
  if (entry) expect(opened.runRows()).toEqual([{ id: item.execution_id, work_item_id: item.id, run_id: run.id, status: 'accepted', native_message_id: taken }]);
  else expect(opened.runRows()).toEqual([]);
  expect(opened.inputOf(item.id)).toEqual([{ status: 'adopted', native_message_id: taken, adopted_turn: 1 }]);
  expect(sent.map(row => [row.dedup_key, row.status, row.attempts])).toEqual([[`workitem:${item.id}:result:t2`, 'sent', 1]]);

  // Started again once more: the start and the end are on record, so nothing is asked again and the owner is told nothing.
  await opened.restart();
  await new Promise(resolve => setTimeout(resolve, 2500));
  expect(tally((await opened.runs())[2])).toMatchObject(still);
  if (!entry) expect(await ownerRows(opened)).toHaveLength(toldBefore + 1);
}

it('首个模型请求进行中进程丢失（专业 Worker）：回执已记账、首条输入已进对话——重启后不重新启动、不重发，原运行沿原会话接着办完，结果送出一次', async () => {
  const continued = continuedTurnHold();
  const { opened, item, release } = await inFirstRequest('om_inflight_lost', continued);
  const taken = opened.inputOf(item.id)[0].native_message_id;
  expect(opened.runRows()).toEqual([{ id: item.execution_id, work_item_id: item.id, run_id: item.active_worker_run_id, status: 'accepted', native_message_id: taken }]);
  // The process is lost with no say in the matter, as a crash loses it: the turn is left open.
  opened.host.child.kill('SIGKILL'); await gone(opened.host); release();
  const cold = opened.coldRead(item.child_session_id);
  expect(cold).toMatchObject({ found: true, ended: 0 });

  await wentOn(opened, item, taken, 'in-flight, lost:', continued);
  await opened.readings('首个模型请求进行中进程丢失', item.child_session_id, cold, { work: item.id, execution: item.execution_id, run: item.active_worker_run_id, takenAs: taken });
}, 600_000);

it('首个模型请求进行中服务正常停止（专业 Worker）：宿主把开着的回合记为中止——重启后不判失败、不发「未完成」，原运行沿原会话接着办完，结果送出一次', async () => {
  const continued = continuedTurnHold();
  const { opened, item, release } = await inFirstRequest('om_inflight_stopped', continued);
  const taken = opened.inputOf(item.id)[0].native_message_id;
  // Stopped the way a service is stopped: the host closes the open turn as aborted before it goes.
  opened.host.child.kill('SIGTERM'); await gone(opened.host); release();
  const cold = opened.coldRead(item.child_session_id);
  expect(cold).toMatchObject({ found: true, ended: 1 });

  await wentOn(opened, item, taken, 'in-flight, stopped:', continued);
  await opened.readings('首个模型请求进行中服务正常停止', item.child_session_id, cold, { work: item.id, execution: item.execution_id, run: item.active_worker_run_id, takenAs: taken });
}, 600_000);

// The same stop with the Lead's turn over before it: the owner's message stands as answered. The owner is then not
// asked to send it again — a restart is asked that only where it finds the Lead's own turn still open, as one at a
// launch breakpoint does by nature — and is told the result and nothing else.
it('首个模型请求进行中服务正常停止，Lead 的回合已经结束（专业 Worker）：重启后不请主人重发、不发「未完成」，原运行沿原会话接着办完，结果送出一次', async () => {
  const continued = continuedTurnHold();
  const { opened, item, release } = await inFirstRequest('om_inflight_stopped_answered', continued);
  await leadAnswered(opened);
  // The entry answers for the Lead: what was handed to which Worker, and under what number.
  expect(await ownerRows(opened)).toMatchObject([{ status: 'sent', attempts: 1, text: expect.stringContaining('已安排交办：日程查询') }]);
  const taken = opened.inputOf(item.id)[0].native_message_id;
  // Stopped the way a service is stopped: the host closes the open turn as aborted before it goes.
  opened.host.child.kill('SIGTERM'); await gone(opened.host); release();
  const cold = opened.coldRead(item.child_session_id);
  expect(cold).toMatchObject({ found: true, ended: 1 });

  await wentOn(opened, item, taken, 'in-flight, stopped, Lead answered:', continued, { answered: true });
  await opened.readings('首个模型请求进行中服务正常停止（Lead 的回合已经结束）', item.child_session_id, cold, { work: item.id, execution: item.execution_id, run: item.active_worker_run_id, takenAs: taken });
}, 600_000);

it('接续出来的那一回合跑到一半服务又正常停止：再次重启后照样接着办，不判失败、不发「未完成」，结果送出一次', async () => {
  const continued = continuedTurnHold();
  const { opened, item, release } = await inFirstRequest('om_inflight_stopped_again', continued);
  const taken = opened.inputOf(item.id)[0].native_message_id;
  // Stopped the way a service is stopped: the host closes the open turn as aborted before it goes.
  opened.host.child.kill('SIGTERM'); await gone(opened.host); release();

  // Started again: the run goes on in its own session, and the turn the wake opened is at its first request.
  const arrived = continued.arm();
  await opened.restart();
  await whileTheContinuedTurnRuns(arrived, opened, item);
  const second = tally((await opened.runs())[1]);
  expect(second).toMatchObject({ ...still, wakes: 1 });
  // Stopped once more while that turn ran: the host closes that turn as aborted too, and nothing was decided while
  // the plugin was stopping.
  opened.host.child.kill('SIGTERM'); await gone(opened.host); continued.letGo();
  const cold = opened.coldRead(item.child_session_id);
  expect(cold).toMatchObject({ found: true, ended: 2 });
  expect((await opened.work())[0]).toMatchObject({ id: item.id, status: 'running', recovery_gen: 0, execution_id: item.execution_id });

  // Started once more: asked to go on again, in the same session and on the same run; the third turn does the work.
  await opened.restart();
  await opened.settled(() => opened.work()[0].status === 'completed', '交办完成');
  const sent = await opened.delivered(item.id);

  const third = tally((await opened.runs())[2]), [after] = opened.work(), [run] = opened.runOf(item.id);
  expect(third).toMatchObject({ ...still, wakes: 1, resultsAsked: 1, resultsAccepted: 1 });
  expect([...second.ownerTold, ...third.ownerTold].filter(text => /^「[^」]+」(?:已完成|未完成)：/.test(text))).toEqual(['「日程查询」已完成：\n明天下午三点是团队周会。']);
  expect(after).toMatchObject({ id: item.id, status: 'completed', recovery_gen: 0, execution_id: item.execution_id, active_worker_run_id: item.active_worker_run_id });
  expect(run.id).toBe(after.active_worker_run_id);
  expect(opened.runRows()).toEqual([{ id: item.execution_id, work_item_id: item.id, run_id: run.id, status: 'accepted', native_message_id: taken }]);
  expect(sent.map(row => [row.dedup_key, row.status, row.attempts])).toEqual([[`workitem:${item.id}:result:t3`, 'sent', 1]]);
  console.log('in-flight, stopped twice: owner told after each restart:', JSON.stringify({ second: second.ownerTold, third: third.ownerTold }));
  await opened.readings('接续出来的那一回合中再次正常停止', item.child_session_id, cold, { work: item.id, execution: item.execution_id, run: item.active_worker_run_id, takenAs: taken });
}, 600_000);

// The same two where the entry is off — the product's default, and the way work is made on an instance that has
// not turned the entry on: the Lead's `pa24_delegate` started the run, and no claim of the start is on record. The
// restart goes on with the run the same way; the fresh start is not this path's.

/** The default path's item, as the first process left it: the Lead's own delegation, started without a claim, and
 *  the Lead's turn over — the owner has its answer, and the Worker's first request is what is in flight. */
async function inFirstRequestDirect(eventId, continued) {
  const { opened, item, release } = await inFirstRequest(eventId, continued, DIRECT);
  expect(opened.rows('select decision_id, mandate_id from pa24_work_item')).toEqual([{ decision_id: null, mandate_id: null }]);
  expect(opened.runRows()).toEqual([]);
  await leadAnswered(opened);
  expect(await ownerRows(opened)).toEqual([{ dedup_key: `reply:${eventId}:1`, kind: 'text', status: 'sent', attempts: 1, message_id: expect.any(String), text: '已经安排好了。' }]);
  expect(await opened.rows('select status, error from pa24_inbox')).toEqual([{ status: 'delivered', error: null }]);
  return { opened, item, release, taken: opened.inputOf(item.id)[0].native_message_id };
}

it('首个模型请求进行中进程丢失（隔离入口关、pa24_delegate 交办，产品缺省）：重启后不重新启动、不重发，原运行沿原会话接着办完，结果送出一次', async () => {
  const continued = continuedTurnHold();
  const { opened, item, release, taken } = await inFirstRequestDirect('om_inflight_lost_direct', continued);
  // The process is lost with no say in the matter, as a crash loses it: the turn is left open.
  opened.host.child.kill('SIGKILL'); await gone(opened.host); release();
  const cold = opened.coldRead(item.child_session_id);
  expect(cold).toMatchObject({ found: true, ended: 0 });

  await wentOn(opened, item, taken, 'in-flight, lost, entry off:', continued, { entry: false });
  await opened.readings('首个模型请求进行中进程丢失（隔离入口关）', item.child_session_id, cold, { work: item.id, execution: item.execution_id, run: item.active_worker_run_id, takenAs: taken });
}, 600_000);

it('首个模型请求进行中服务正常停止（隔离入口关、pa24_delegate 交办，产品缺省）：重启后不判失败、不发「未完成」，原运行沿原会话接着办完，结果送出一次', async () => {
  const continued = continuedTurnHold();
  const { opened, item, release, taken } = await inFirstRequestDirect('om_inflight_stopped_direct', continued);
  // Stopped the way a service is stopped: the host closes the open turn as aborted before it goes.
  opened.host.child.kill('SIGTERM'); await gone(opened.host); release();
  const cold = opened.coldRead(item.child_session_id);
  expect(cold).toMatchObject({ found: true, ended: 1 });

  await wentOn(opened, item, taken, 'in-flight, stopped, entry off:', continued, { entry: false });
  await opened.readings('首个模型请求进行中服务正常停止（隔离入口关）', item.child_session_id, cold, { work: item.id, execution: item.execution_id, run: item.active_worker_run_id, takenAs: taken });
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

// ---- the same piece of work, both recoveries at once (#346) -------------------------------------------------
//
// One Worker run crosses both faults. The platform has taken its one write and is holding its answer; the host's
// own store holds the input the run took and the turn that is consuming it; and the process is lost. The recovery
// of starts (#351) keeps the run and its input; the recovery of receipts (#352) goes for the answer of the write
// on the operation's own record. Neither starts, sends, writes or announces anything again. On what the owner
// then has had verified they finish the work, and the notice of its result is put right in the two ways an
// outbox row can need.

/** How the work goes on once the owner has had the write verified. The Worker asks for its write once more — what
 *  a model may do on being told its call was interrupted — and then reports; the plugin is what keeps the
 *  platform from being written twice. */
const JOINT_CONTINUE = '把建复盘会接着办完：先看团队日历上有没有，没有再建', JOINT_REPLY = '复盘会已经在团队日历上，没有重复建。';
const json = value => typeof value === 'string' ? JSON.parse(value) : value;
/** The id of every layer the original run is on record by, and where its write stands. */
const layers = opened => {
  const [item] = opened.work(), launch = opened.runRows()[0], operation = opened.rows('select id, status from pa24_action_operation')[0];
  return { work: item.id, run: item.active_worker_run_id, launch: launch.id, takenAs: launch.native_message_id, operation: operation.id, write: operation.status };
};
/** What the host's own store says of the run's session, in counts: the input it took, by the id the host gave;
 *  the turns that began and ended; the call the lost turn was making. */
function storeOf(opened, sessionId, taken) {
  const events = sessionEvents(opened.hostRoot, sessionId).map(entry => entry.type === 'user/message' ? (entry.data?.id === taken ? 'the input taken' : entry.type) : entry.type);
  const of = type => events.filter(type_ => type_ === type).length;
  return { taken: of('the input taken'), turnStarted: of('turn/start'), turnEnded: of('turn/end'), toolCalled: of('tool/call') };
}
/** Waits, in real time and reading from outside the process, until `check` holds; a wait that does not end says
 *  what the ledger, the observer and the host came to. */
async function comesTo(opened, check, label, timeoutMs = 180_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    let holds = false;
    try { holds = await check(); } catch { holds = false; }
    if (holds) return;
    if (opened.host.child.exitCode !== null || opened.host.child.signalCode !== null) throw new Error(`等待${label}时宿主进程已退出：${opened.host.logs().stderr.slice(-1500)}`);
    if (Date.now() > end) throw new Error(`等待${label}超时：${await opened.diagnose()}`);
    await new Promise(resolve => setTimeout(resolve, 300));
  }
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
/** What the plugin asked the channel for on one outbox row, over every process, and what the channel took. */
async function channelOf(opened, key) {
  const rows = (await opened.runs()).flat().filter(row => row.type.startsWith('channel-') && row.key === key);
  return { asked: rows.filter(row => row.type === 'channel-call').length, taken: rows.filter(row => row.type === 'channel-accepted').length };
}

it('同一交办的联合恢复：平台收下 1 次写入、答复未到账时进程丢失——重启后原交办、运行、启动、操作 ID 不变，待核对的操作和目标列出；核实前不重新启动、不重发、不再写、不发成功通知；读回原回执后补记原操作，平台累计仍是 1', async () => {
  const opened = await observed({ point: '', text: WRITE.text, script: { ...WRITE.script, workerTool: WRITE.create, workerReply: WRITE_REPLY,
    workerScripts: [{ includes: JOINT_CONTINUE, steps: [{ tool: WRITE.create.name, input: WRITE.create.input }], reply: JOINT_REPLY }] } });
  const operation = () => opened.rows('select id, status, receipt from pa24_action_operation')[0];
  const item = () => opened.work()[0];
  /** What the plugin shows of the work and of its current run, on the binding the process running now answers for. */
  const detail = async () => {
    const workspaceBinding = (await opened.host.api('snapshot')).workspaceBinding, current = item();
    const history = await opened.host.api('work.inspect', { workspaceBinding, workId: current.id });
    return { workspaceBinding, work: history.work, runs: history.runs.total, unsettled: history.unsettled,
      run: await opened.host.api('worker.run', { workspaceBinding, runId: current.active_worker_run_id }) };
  };
  /** The owner's command on the work, from the panel, on the revision the plugin last showed them. */
  const command = (shown, op, extra = {}) => opened.host.api('action', { type: 'work.change', workspaceBinding: shown.workspaceBinding, workId: shown.work.id,
    expectedRevision: shown.work.revision, requestId: randomUUID(), op, instruction: '', confirm: true, ...extra });
  /** The process is lost with the write's answer still held, and starts again on a platform that answers as `platform` says. */
  const lostThen = async platform => { await crash(opened.host); await opened.larkNext(platform); await opened.relaunch({ PA24_TEST_BREAKPOINT: '' }); };
  /** Whether the host's own store proves the input the run took and the turn consuming it. */
  const storeProves = () => { try { return storeOf(opened, item().child_session_id, opened.runRows()[0].native_message_id); } catch { return null; } };
  /** The counts that stand on their own at one moment: the platform's own record of writes, the write on the
   *  ledger, and what each process asked of the host and of the channel. */
  const counts = async () => ({ creates: (await platformWrites(opened)).length, operation: operation().status, process: (await opened.runs()).map(row => { const { ownerTold, ...counts } = tally(row); return counts; }) });

  // The platform writes and holds its answer. The ledger has the write claimed and no receipt of it; the host's
  // store has the input the run took, the turn that took it, and the call that turn is waiting on. The Lead's
  // acceptance has reached the owner: nothing of the first process is left waiting to go out.
  await opened.larkNext({ holdNext: { command: 'calendar.events.create' } });
  void opened.inject('om_joint').catch(() => {});
  const acceptedSent = () => { const rows = opened.rows("select status from pa24_outbox where dedup_key like 'reply:%'"); return rows.length > 0 && rows.every(row => row.status === 'sent'); };
  await comesTo(opened, async () => (await platformWrites(opened)).length === 1 && operation()?.status === 'running'
    && storeProves()?.taken === 1 && storeProves()?.toolCalled === 1 && acceptedSent(), '平台收下写入、压着答复');
  const before = layers(opened), store = storeProves();
  expect(operation()).toEqual({ id: before.operation, status: 'running', receipt: null });
  expect(store).toEqual({ taken: 1, turnStarted: 1, turnEnded: 0, toolCalled: 1 });
  expect(opened.runRows()).toEqual([{ id: before.launch, work_item_id: before.work, run_id: before.run, status: 'accepted', native_message_id: before.takenAs }]);
  expect(opened.inputOf(before.work)).toEqual([{ status: 'adopted', native_message_id: before.takenAs, adopted_turn: 1 }]);
  expect(opened.rows('select run_id, tool, status from pa24_worker_run_call')).toEqual([{ run_id: before.run, tool: 'pa24_work', status: 'running' }]);
  expect((await opened.platformEvents()).filter(row => row.summary === '复盘会')).toHaveLength(1);
  expect(opened.results(before.work)).toEqual([]);
  const first = tally((await opened.runs())[0]), countsLost = await counts();
  expect(first).toMatchObject({ ...still, startCalls: 1, hostAccepted: 1, capacityCalls: 1, submitCalls: 1 });
  // What the owner has been told is the one acceptance of their message.
  expect(first.ownerTold).toHaveLength(1);
  expect(first.ownerTold[0]).toMatch(/^已安排交办：建复盘会：/);

  // Lost; the next process finds the calendar of the write unreadable. Nothing is proven, so nothing is done:
  // the work and its run wait to be checked, and what has to be checked — the operation, and where — is listed.
  await lostThen({ calendarFailures: ['cal_team'] });
  await comesTo(opened, async () => { const shown = await detail(); return shown.work.status === 'needs_reconciliation' && shown.unsettled?.length === 1; }, '交办待核对、待核对的操作列出');
  await pause(5000);
  const blind = await detail(), second = tally((await opened.runs())[1]);
  const ids = state => { const { write, ...ids } = state; return ids; };
  expect(ids(layers(opened))).toEqual(ids(before));
  expect(blind.work).toMatchObject({ id: before.work, status: 'needs_reconciliation', active_worker_run_id: before.run });
  expect(blind.unsettled).toMatchObject([{ operationId: before.operation, action: 'calendar.create', status: 'running', target: '团队日历（cal-team）',
    checked: { at: expect.stringMatching(/^\d{4}-/), reason: expect.stringContaining('没有读全') } }]);
  expect(json(operation().receipt)).toMatchObject({ _check: { reason: expect.stringContaining('没有读全') } });
  expect(second).toMatchObject(still);
  // The owner is not told of a result (there is none), nor that anything has to be checked: they are told that when
  // they look at the work.
  expect(second.ownerTold).toEqual([]);
  expect(await platformWrites(opened)).toHaveLength(1);
  expect(opened.results(before.work)).toEqual([]);
  expect(storeProves()).toEqual(store);
  const countsBlind = await counts();

  // Lost again; the next process can read the platform, and the write is settled on the one event that answers
  // to it. The run itself is still the owner's to check: no turn of it came to an end.
  await lostThen({});
  await comesTo(opened, () => operation().status === 'succeeded', '原操作补记');
  await pause(5000);
  const event = (await opened.platformEvents()).find(row => row.summary === '复盘会'), third = tally((await opened.runs())[2]);
  expect(operation()).toMatchObject({ id: before.operation, status: 'succeeded' });
  expect(json(operation().receipt)).toMatchObject({ settledBy: 'found', eventId: event.event_id, _reconciled: { by: 'unique_object', eventId: event.event_id } });
  expect(await platformWrites(opened)).toHaveLength(1);
  expect((await opened.platformEvents()).map(row => row.summary).sort()).toEqual(['团队周会', '复盘会']);
  expect(ids(layers(opened))).toEqual(ids(before));
  expect(third).toMatchObject(still);
  expect(third.ownerTold).toEqual([]);
  expect(opened.results(before.work)).toEqual([]);
  expect(storeProves()).toEqual(store);
  const checked = await detail();
  expect(checked.work).toMatchObject({ id: before.work, status: 'needs_reconciliation', active_worker_run_id: before.run });
  expect(checked.unsettled ?? []).toEqual([]);
  const countsSettled = await counts();

  // The owner stops the run they cannot vouch for, records what they verified of it, and has the work go on.
  await command(checked, 'stop');
  await comesTo(opened, async () => { const shown = await detail(); return shown.work.status === 'stopped' && shown.run.run.status === 'stopped'; }, '交办与运行停止');
  const stopped = await detail(), unvouched = stopped.run.calls.filter(call => ['running', 'unknown'].includes(call.status));
  expect(unvouched.map(call => call.tool)).toEqual(['pa24_work']);
  await command(stopped, 'review', { runId: before.run, fingerprint: stopped.run.fingerprint, summary: '复盘会已在团队日历上，原操作已按它补记', completed: '建复盘会',
    remaining: '把结果报告给主人', calls: unvouched.map(call => ({ id: call.id, outcome: 'completed', evidence: '团队日历上有且只有这一条复盘会，平台写入累计 1 次' })) });
  await command(await detail(), 'continue', { instruction: JOINT_CONTINUE });
  // The work goes on to its end. A run held on the way is said at once, with what the ledger came to.
  let held = null;
  await comesTo(opened, () => { const current = item(); if (current.status === 'completed') return true;
    if (['needs_reconciliation', 'failed'].includes(current.status)) { held = current.progress; return true; } return false; }, '续办办完');
  if (held) throw new Error(`续办运行没有办完，被按住：${held}\n${await opened.diagnose()}`);
  const sent = await opened.delivered(before.work);
  const done = await detail(), goneOn = tally((await opened.runs())[2]);
  expect(done.work).toMatchObject({ id: before.work, status: 'completed' });
  expect(done.runs).toBe(2);
  expect(opened.runOf(before.work).map(row => [row.id, row.status])).toEqual([[before.run, 'stopped'], [done.work.active_worker_run_id, 'completed']]);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ dedup_key: expect.stringMatching(new RegExp(`^workitem:${before.work}:result:`)), status: 'sent', attempts: 1 });
  // The work goes on in the Worker's own session — its second turn, a new run on the same work — not by a new
  // start: the launch on record is still the original one. The one input the session took besides its first is
  // the continuation the owner asked for, marked as the execution it is; the result is asked for and taken once.
  expect(opened.runRows()).toEqual([{ id: before.launch, work_item_id: before.work, run_id: before.run, status: 'accepted', native_message_id: before.takenAs }]);
  expect(opened.inputOf(before.work).map(row => [row.status, row.native_message_id === before.takenAs, row.adopted_turn])).toEqual([['adopted', true, 1], ['adopted', false, 2]]);
  expect(goneOn).toMatchObject({ ...still, resends: 1, resultsAsked: 1, resultsAccepted: 1 });
  // The second run asks for the same write once more and reports: the plugin answers with the original
  // operation, and the platform is not written again. Nothing else was asked for, nothing refused.
  expect(await platformWrites(opened)).toHaveLength(1);
  expect(opened.rows('select id, action, status from pa24_action_operation')).toEqual([{ id: before.operation, action: 'calendar.create', status: 'succeeded' }]);
  expect(opened.rows('select action, code from pa24_action_refusal')).toEqual([]);
  const asked = opened.llm.requests.filter(request => (request.inputs ?? []).some(message => JSON.stringify(message.content).includes(JOINT_CONTINUE)));
  expect(asked).toHaveLength(2);
  // What the Worker is shown to go on from: the host's own word that its earlier call was interrupted with no
  // result recorded, and — in the continuation — the owner's review of the run.
  expect(asked[0].toolResults).toHaveLength(1);
  expect(asked[0].toolResults[0]).toContain('was interrupted');
  expect(asked[0].step).toEqual({ tool: WRITE.create });
  const continuation = (asked[0].inputs ?? []).flatMap(message => (message.content ?? []).filter(part => part.type === 'text').map(part => String(part.text))).join('\n');
  expect(continuation).toContain('原执行和核对依据');
  expect(continuation).toContain('复盘会已在团队日历上，原操作已按它补记');
  expect(asked[1].toolResults).toHaveLength(2);
  expect(asked[1].toolResults[1]).toContain(event.event_id);
  expect(asked[1].step).toEqual({ text: JOINT_REPLY });
  const countsGoneOn = await counts();

  // The notice of that result, from the state the owner has had verified. The business result stands; only what
  // came of its delivery is set, as a delivery group finds a row.
  const [notice] = sent, key = notice.dedup_key;
  const outboxId = opened.rows('select id from pa24_outbox where dedup_key = ?', key)[0].id;
  const deliveredAs = (status, messageId = null) => opened.ledger.prepare('update pa24_outbox set status = ?, message_id = ?, acceptance = NULL, attempts = 3, revision = revision + 1 where id = ?')
    .run(status, messageId, outboxId);
  const delivery = () => opened.rows('select status, attempts, message_id, dedup_key, channel, binding_generation, delivery_target from pa24_outbox where id = ?', outboxId)[0];
  const fingerprint = () => deliveryFingerprint(opened.rows('select * from pa24_outbox where id = ?', outboxId)[0]);
  const own = ({ status, attempts, message_id, ...row }) => row;

  // Known not delivered, and retryable: sent again under the same key, identity and target — and taken once.
  // What the channel was asked is heard per delivery key; the fake transport names a message by its own key.
  const original = delivery(), channelBefore = await channelOf(opened, key);
  deliveredAs('failed');
  await opened.host.api('action', { type: 'plan.delivery', workspaceBinding: done.workspaceBinding, requestId: randomUUID(), confirm: true, op: 'retry',
    runId: done.work.active_worker_run_id, outboxId, fingerprint: fingerprint() });
  await comesTo(opened, () => delivery().status === 'sent', '补投送达');
  const again = delivery();
  // The fake transport names a message by its key, so the id is the same one again; what came of the delivery
  // is on the row.
  expect(again).toMatchObject({ status: 'sent', attempts: 1, message_id: expect.any(String) });
  expect(own(again)).toEqual(own(original));
  const redelivered = await channelOf(opened, key);
  expect(channelBefore).toEqual({ asked: 1, taken: 1 });
  expect(redelivered).toEqual({ asked: 2, taken: 2 });

  // The channel had taken it, and the process was lost before the ledger said so — its message id is on the row,
  // nothing else is. The next process completes the record and sends nothing.
  deliveredAs('sending', 'om_taken_before_the_loss');
  await opened.restart();
  await comesTo(opened, () => delivery().status === 'sent', '本地记录补上');
  await pause(3000);
  expect(delivery()).toMatchObject({ status: 'sent', message_id: 'om_taken_before_the_loss' });
  expect(await channelOf(opened, key)).toEqual(redelivered);
  expect(tally((await opened.runs()).at(-1))).toMatchObject(still);
  expect(await platformWrites(opened)).toHaveLength(1);

  // Every id of every layer, and what stood on its own count before the recovery and after it.
  console.log('联合恢复 读数:', JSON.stringify({ ids: { work: before.work, run: before.run, launch: before.launch, takenAs: before.takenAs, operation: before.operation,
    event: event.event_id, continuedRun: done.work.active_worker_run_id, notice: { id: outboxId, key },
    messageIds: { first: original.message_id, redelivered: again.message_id, repaired: delivery().message_id } },
    lost: countsLost, blind: countsBlind, settled: countsSettled, goneOn: countsGoneOn, channel: await channelOf(opened, key) }, null, 1));
}, 600_000);

// ---- the same points where the entry is off: the product's default -----------------------------------------
//
// No claim of the start is made on this path: a restart does not look at the start as a claim. It has the ledger's
// run and what the host's own store kept of the session, and decides by the rules made for work the entry accepted
// (#346). At B1 the store has no session for the start, so nothing of it can have run: the work is started again,
// once, in another session, and the start that was lost is closed as given up. At B2 the store has the first input,
// and the session which asked for the run kept no record of the session it made: nothing can be carried there, and
// the session shows nothing of the run begun in it — the work is started again the same way. At B3 the store
// confirmed the first input before the process was lost, and the run goes on in its own session as any run found
// cut short does. Nothing of the first input is sent again, and nothing is sent to the session of the first start.
// At all three the Lead's turn was open when the process was lost, and had already taken work from the owner's
// message: the owner is told that the reply was cut off and the work goes on, and is not asked for the message
// again — sent again, the same work would be delegated twice.

/** The input of an execution as the ledger keeps it before it has heard the host take it. */
const NOT_VOUCHED = [{ status: 'prepared', native_message_id: null, adopted_turn: null }];

/** The default path's work, the process lost where `point` says and the host started again on what it left, read
 *  once the restart's word to the owner has reached the channel. */
async function lostAtStart(point) {
  const opened = await observed({ point, entry: false, text: DIRECT.text, script: DIRECT.script });
  const first = await opened.lose();
  const [item] = opened.work(), cold = opened.coldRead(item.child_session_id);
  expect(item).toMatchObject({ status: 'running', recovery_gen: 0 });
  expect(opened.runRows()).toEqual([]);
  expect(opened.inputOf(item.id)).toEqual(NOT_VOUCHED);
  await opened.restart();
  await opened.settled(opened.decided, '交办定下来');
  await opened.settled(() => restartNoticeSent(opened), '重启对主人说的话送达');
  const second = tally((await opened.runs())[1]);
  // For the record: what each process asked of the host, and what the work, its run and the owner's message came to.
  console.log(`${point}（隔离入口关）读数:`, JSON.stringify({ counts: [tally(first[0]), second].map(({ ownerTold, ...counts }) => counts), work: opened.work()[0],
    runs: opened.runOf(item.id), inputs: opened.inputOf(item.id), told: (await ownerRows(opened)).map(row => [row.dedup_key, row.status, row.text]),
    inbox: await opened.rows('select status, error from pa24_inbox'), coldBefore: cold, coldAfter: opened.coldRead(item.child_session_id),
    firstSession: eventTypesOf(opened, item.child_session_id) }));
  return { opened, item, cold, first: tally(first[0]), second, taken: first[0].find(row => row.type === 'start-returned').messageId };
}

/** What each comes to where the work is started again on this path. Another session and another run carry the work,
 *  and the start that was lost is closed as given up, saying `why`; nothing was sent to the session of the first
 *  start, and the first input was not sent again; the work is done and its result goes out once, under the
 *  generation of its second execution. `vouched`: the host's store kept the first input, so its taking stays on the
 *  record of the run that was given up. The owner is told once that the restart cut off their reply and the work
 *  goes on — and is not asked for the message — and then the result; a later start asks nothing of the host again
 *  and tells the owner nothing more. */
async function startedAgain({ opened, item, cold, second, taken, vouched, why, label }) {
  // Decided, but not as it should be: say what everything came to before saying so.
  if (opened.work()[0].status !== 'completed') console.log('came to:', await opened.diagnose());
  expect(opened.work()[0].status).toBe('completed');
  const sent = await opened.delivered(item.id);
  // One start more, and the second process's is the only one asked of the host: the work is started again in another
  // session, and that run does the work. No claim is made on this path, and nothing is told to the host's bus: that
  // the result was asked of the channel once is the outbox row's to say.
  expect(second).toEqual({ ...still, startCalls: 1, hostAccepted: 1, ownerTold: [] });
  const [after] = opened.work(), runs = Object.fromEntries(opened.runOf(item.id).map(run => [run.id, run])), native = nativeId(await opened.runs(), 1);
  expect(after).toMatchObject({ id: item.id, status: 'completed', recovery_gen: 1 });
  expect(after.child_session_id).toMatch(/^pa24-worker-session-/);
  expect(after.child_session_id).not.toBe(item.child_session_id);
  expect(after.execution_id).not.toBe(item.execution_id);
  // The first run never began and says so; the second is the work's run now, in the other session.
  expect(runs[item.active_worker_run_id]).toEqual({ id: item.active_worker_run_id, session_id: item.child_session_id, status: 'rejected' });
  expect(runs[after.active_worker_run_id]).toEqual({ id: after.active_worker_run_id, session_id: after.child_session_id, status: 'completed' });
  expect(opened.runRows()).toEqual([]);
  expect(opened.inputOf(item.id)).toEqual([
    { status: 'rejected', native_message_id: vouched ? taken : null, adopted_turn: null },
    { status: 'adopted', native_message_id: native, adopted_turn: 1 }]);
  expect(opened.rows('select status, stop_reason, progress from pa24_worker_run order by created_at')).toEqual([
    { status: 'rejected', stop_reason: 'abandoned', progress: `${why}这次启动已放弃，未执行任何动作；已另行启动。` },
    { status: 'completed', stop_reason: null, progress: expect.any(String) }]);
  expect(sent.map(row => [row.dedup_key, row.status, row.attempts])).toEqual([[`workitem:${item.id}:result:t1:g1`, 'sent', 1]]);
  // The session of the first start is as the process left it: nothing was sent to it, and nothing ran there.
  expect(opened.coldRead(item.child_session_id)).toEqual(cold);
  expect(await platformWrites(opened)).toEqual([]);
  expect(await ownerRows(opened)).toEqual([{ dedup_key: 'reconcile:om_breakpoint', kind: expect.any(String), status: 'sent', attempts: expect.any(Number), message_id: expect.any(String), text: TAKEN },
    { dedup_key: `workitem:${item.id}:result:t1:g1`, kind: 'text', status: 'sent', attempts: 1, message_id: expect.any(String), text: DONE }]);
  expect(await opened.rows('select status, error from pa24_inbox')).toEqual([{ status: 'rejected', error: INTERRUPTED }]);

  // Started once more: nothing is asked of the host again, and the owner is told nothing more.
  await opened.restart();
  await new Promise(resolve => setTimeout(resolve, 2500));
  expect(tally((await opened.runs())[2])).toEqual({ ...still, ownerTold: [] });
  expect(opened.runOf(item.id)).toHaveLength(2);
  expect(await ownerRows(opened)).toHaveLength(2);
  await opened.readings(label, item.child_session_id, cold, { work: item.id, firstExecution: item.execution_id, execution: after.execution_id,
    run: after.active_worker_run_id, session: after.child_session_id, takenAs: native });
}

it('断点 B1（隔离入口关、pa24_delegate 交办，产品缺省）：启动接口返回后进程立刻丢失——这条路径没有启动领取；宿主的存储里没有这次运行的会话，重启后重新启动一次：另开一条运行、另起一个会话，原来那次启动记为放弃；不重发、不往原会话发，办完后结果送出一次；再重启新增 0', async () => {
  const lost = await lostAtStart('B1');
  expect(lost.first).toEqual({ ...still, startCalls: 1, hostAccepted: 1, ownerTold: [] });
  // The host's own store kept no session for the start: nothing of it can have run.
  expect(lost.cold).toEqual({ found: false, ended: 0, inputs: [] });
  await startedAgain({ ...lost, vouched: false, why: '宿主里没有留下这次运行的原会话。', label: '断点 B1（隔离入口关）' });
}, 600_000);

it('断点 B2（隔离入口关、pa24_delegate 交办，产品缺省）：原生输入已在会话里、持久化确认后进程丢失——发起会话对运行会话的记录没有留下，原会话接不上，而会话里一步没有开始：重启后重新启动一次，另起会话；不重发、不往原会话发，办完后结果送出一次；再重启新增 0', async () => {
  const lost = await lostAtStart('B2');
  expect(lost.first).toEqual({ ...still, startCalls: 1, hostAccepted: 1, flushConfirmed: 1, ownerTold: [] });
  // The store keeps the first input, once, in the queue of a turn nothing was begun in.
  expect(lost.cold).toMatchObject({ found: true, ended: 0 });
  expect(lost.cold.inputs.map(row => [row.where, row.id])).toEqual([['queued', lost.taken]]);
  await startedAgain({ ...lost, vouched: true, why: '宿主没有留下发起会话对运行会话的记录，原会话无法接续。', label: '断点 B2（隔离入口关）' });
}, 600_000);

it('断点 B3（隔离入口关、pa24_delegate 交办，产品缺省）：运行会话和发起会话的记录都确认落盘后进程丢失——回执已随会话的落盘记下；重启后不重新启动、不重发，原运行沿原会话接着办完，结果送出一次', async () => {
  const opened = await observed({ point: 'B3', entry: false, text: DIRECT.text, script: DIRECT.script });
  const first = await opened.lose();
  const taken = first[0].find(row => row.type === 'start-returned').messageId;
  expect(tally(first[0])).toEqual({ ...still, startCalls: 1, hostAccepted: 1, flushConfirmed: 2, ownerTold: [] });
  const [item] = opened.work();
  expect(item).toMatchObject({ status: 'running', recovery_gen: 0 });
  // No claim is made on this path. What the host's store kept of the first input, as the store confirmed it, is
  // on record as the receipt.
  expect(opened.runRows()).toEqual([]);
  expect(opened.inputOf(item.id)).toEqual([{ status: 'received', native_message_id: taken, adopted_turn: null }]);
  const cold = opened.coldRead(item.child_session_id);
  expect(cold).toMatchObject({ found: true, ended: 0 });
  expect(cold.inputs.map(row => [row.where, row.id])).toEqual([['queued', taken]]);

  // The Lead's turn was still open when the process was lost, and had already delegated the work: the restart tells
  // the owner so instead of asking for the message again — and the work goes on and is done all the same.
  await opened.restart();
  await opened.settled(() => restartNoticeSent(opened), '重启对主人说的话送达');
  await opened.settled(() => opened.work()[0].status === 'completed', '交办完成');
  const sent = await opened.delivered(item.id);

  const second = tally((await opened.runs())[1]);
  expect(second).toEqual({ ...still, wakes: 1, ownerTold: [] });
  const [after] = opened.work(), [run] = opened.runOf(item.id);
  expect(after).toMatchObject({ id: item.id, status: 'completed', recovery_gen: 0, execution_id: item.execution_id, active_worker_run_id: item.active_worker_run_id });
  expect(run.id).toBe(after.active_worker_run_id);
  // The same input, taken to its end by the turn the wake opened; which turn number that is belongs to the host.
  expect(opened.inputOf(item.id)).toMatchObject([{ status: 'adopted', native_message_id: taken }]);
  expect(sent.map(row => [row.dedup_key, row.status, row.attempts])).toEqual([[`workitem:${item.id}:result:t2`, 'sent', 1]]);
  expect(await ownerRows(opened)).toMatchObject([{ dedup_key: 'reconcile:om_breakpoint', status: 'sent', text: TAKEN },
    { dedup_key: `workitem:${item.id}:result:t2`, status: 'sent', attempts: 1, text: DONE }]);
  expect(await opened.rows('select status, error from pa24_inbox')).toEqual([{ status: 'rejected', error: INTERRUPTED }]);

  // Started once more: nothing is asked of the host again, and the owner is told nothing more.
  await opened.restart();
  await new Promise(resolve => setTimeout(resolve, 2500));
  expect(tally((await opened.runs())[2])).toEqual({ ...still, ownerTold: [] });
  expect(await ownerRows(opened)).toHaveLength(2);
  await opened.readings('断点 B3（隔离入口关）', item.child_session_id, cold, { work: item.id, execution: item.execution_id, run: item.active_worker_run_id, takenAs: taken });
}, 600_000);

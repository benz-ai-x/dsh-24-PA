// The real host as the phase's acceptance file needs it: one boot of the pinned host on a fresh SQLite
// workspace in Feishu mode, with a scripted model, the fake transport and stub CLIs. Only the model and
// the platforms are controlled. Shared by the e2e files of the phase, so that a later ticket makes the
// same samples the acceptance file does.
import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { SqliteDb } from '../../lib/sqlite.js';
import { rewindLedger } from './ledger-rewind.mjs';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { bootHost } from './host.mjs';
import { startMockLlm } from './mock-llm.mjs';

// Count the shared interpretation and the separate performer review for
// this original message across routing, the Worker and restart replay.
export function checkTodoIntent(llm, quote, verifyAssignments = true, message = quote) {
  assert.equal(llm.requests.filter(row => row.todoIntent).length, 0);
  const calls = llm.requests.filter(row => (row.readIntent || row.todoAssignments) && JSON.parse(row.lastUserText).message === message);
  const stages = verifyAssignments ? ['readIntent', 'todoAssignments'] : ['readIntent'];
  assert.equal(calls.length, stages.length);
  for (const [index, stage] of stages.entries()) {
    const call = calls[index];
    assert.equal(call[stage], true);
    assert.deepEqual(call.tools, []);
    assert.deepEqual(JSON.parse(call.lastUserText), stage === 'readIntent' ? { message } : { message, item: quote });
  }
}

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');

// The owner's message of the phase's main sample: a schedule query (A) and a to-do list (B).
export const OWNER_TEXT = '查一下明天下午的日程，再列出我今天到期的待办';
export const QUOTE_A = '查一下明天下午的日程', QUOTE_B = '列出我今天到期的待办';
export const LINE_A = '日程查询：查明天下午的日程', LINE_B = '待办清单：列出今天到期的待办';
/** The owner's constraint, sent later as a reply. */
export const SUPPLEMENT = '只看三点以后的';
export const textOf = row => (typeof row.content === 'string' ? JSON.parse(row.content) : row.content).text;

/** The day after today in the workspace's zone. */
export const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + 86400000));
export const CALENDAR = { domain: 'calendar', platform: 'feishu', purpose: 'personal', ownerId: 'ou_test_owner', resourceKind: 'calendar', filter: 'all', access: 'readwrite', enabled: true };
/** Two registered calendars, the personal one the workspace's default; a to-do list as the sample message needs. */
export const SOURCES = { version: 1, entries: [
  { ...CALENDAR, id: 'cal-personal', name: '个人日历', resourceId: 'cal_personal' },
  { ...CALENDAR, id: 'cal-team', name: '团队日历', purpose: 'company', resourceId: 'cal_team' },
  { id: 'todo-main', domain: 'todo', platform: 'feishu', name: '我的待办', purpose: 'personal', ownerId: 'ou_test_owner', resourceKind: 'tasklist', resourceId: 'tl_test', filter: 'all', access: 'readwrite', enabled: true },
], defaults: { calendar: 'cal-personal', todo: 'todo-main' }, mappings: [], meetingDurationMinutes: null };
/** An event on the stub platform's calendar, as the stub keeps one. */
export const event = (id, calendarId, summary, start, end) => ({ event_id: id, calendar_id: calendarId, summary, start: new Date(`${DAY}T${start}+08:00`).toISOString(),
  end: new Date(`${DAY}T${end}+08:00`).toISOString(), timezone: 'Asia/Shanghai', status: 'active' });

/** `boot` for one test file: a host on a fresh SQLite workspace in Feishu mode, leaving the removing to
 *  `cleanup`, the file's. `entry` is whether the isolated message entry is on; off is the product default.
 *  `config` is added to the workspace's configuration, `text` is the owner's message, `events` are on the stub
 *  platform's calendars from the start. `env` and `extraPlugins` go to the host as they are.
 *
 *  What it gives back follows the host: `host` is the one running now. `relaunch(patch)` starts the host
 *  process again on everything the last one left — profile, workspace, model and stub platform — with `patch`
 *  added to its environment, as a restart after a crash does; a test kills the running one first. */
export function routingBoot(cleanup) {
  return async function boot({ entry, script, config = {}, text = OWNER_TEXT, beforeReply, events = [], env: extraEnv = {}, extraPlugins = [], beforeBoot }) {
    const root = await mkdtemp(join(tmpdir(), 'pa24-routing-')); cleanup.push(() => rm(root, { recursive: true, force: true }));
    const workspace = join(root, 'workspace'), scriptPath = join(root, 'script.json'), bin = join(root, 'bin'), larkState = join(root, 'lark.json');
    await mkdir(workspace); await mkdir(bin);
    // Only install the WeCom stand-in for workspaces with registered WeCom sources.
    const wecomState = config.sources?.entries?.some(source => source.platform === 'wecom') ? join(root, 'wecom.json') : null;
    if (wecomState) await writeFile(wecomState, '{}');
    await writeFile(larkState, JSON.stringify({ ownerOpenId: 'ou_test_owner' }));
    await writeFile(`${larkState}.events.jsonl`, events.map(row => JSON.stringify(row) + '\n').join(''));
    for (const name of wecomState ? ['lark', 'wecom'] : ['lark']) {
      const file = join(bin, name + '-cli');
      await writeFile(file, `#!/bin/sh\nexec "${process.execPath}" "${resolve('tests/helpers/stub-' + name + '-cli.mjs')}" "$@"\n`);
      await chmod(file, 0o755);
    }
    await writeFile(join(workspace, 'AGENTS.md'), '# 隔离交办验证\n\n```json\n' + JSON.stringify({
      ...DEFAULT_CONFIG, storage: 'sqlite', mode: 'feishu', ownerOpenId: 'ou_test_owner', folderToken: 'fld_test', tasklistId: 'tl_test', enabledWorkers: ['memo', 'calendar', 'tasks'], ...config,
    }) + '\n```\n');
    await writeFile(scriptPath, JSON.stringify(script));
    const llm = await startMockLlm({ scriptPath, logPath: join(root, 'llm.json'), recordSystem: true, recordInputs: true, beforeReply }); cleanup.push(() => llm.close());
    const baseEnv = {
      PA24_WORKSPACE: workspace, PA24_FEISHU_APP_ID: 'cli_test_app', PA24_FEISHU_APP_SECRET: 'test_secret', PA24_TRANSPORT: 'fake',
      DEEPSEEK_BASE_URL: llm.url, DEEPSEEK_API_KEY: 'test-key', PA24_LARK_STUB_STATE: larkState, PATH: `${bin}:${process.env.PATH}`,
      ...(wecomState ? { PA24_WECOM_STUB_STATE: wecomState } : {}),
      ...(entry ? { PA24_ROUTER_ENTRY: '1' } : {}), ...extraEnv,
    };
    /** The plugin answers for a bound workspace. A host that is starting, or reloading its plugins after a
     *  restart, answers nothing for a while; one that has exited answers never. */
    const ready = async host => {
      const end = Date.now() + 180_000;
      for (;;) {
        let snapshot = null, failure = null;
        try { snapshot = await host.api('snapshot'); } catch (error) { failure = error; }
        if (snapshot && !!snapshot.workspace?.localSessionId && !!snapshot.workspaceBinding && snapshot.transport?.connected === true) return snapshot;
        const logs = JSON.stringify(host.logs()).slice(-3000);
        if (host.child.exitCode !== null || host.child.signalCode !== null) throw new Error(`宿主进程已退出（${host.child.exitCode ?? host.child.signalCode}）。\n${logs}`);
        if (Date.now() > end) throw new Error(`等待插件就绪超时${failure ? `：${failure.message}` : ''}\n${logs}`);
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    };
    let host = await bootHost({ env: baseEnv, extraPlugins, beforeBoot });
    const hosts = [host], hostRoot = host.root;
    cleanup.push(async () => { for (const one of hosts) await one.stop(); await rm(hostRoot, { recursive: true, force: true }); });
    const binding = (await ready(host)).workspaceBinding;
    // A second connection reads the workspace's ledger, as the acceptance counts are ledger facts. It stays
    // open across restarts of the host: what each start committed is there to be read.
    const file = join(workspace, 'data', 'pa24.db');
    // Fault injection can write while the independent Host holds the ledger.
    // Use the same bounded lock wait as SqliteDb, including after legacy restore.
    const openLedger = () => new DatabaseSync(file, { timeout: 5000 });
    let sqlite = openLedger(); cleanup.push(() => { if (sqlite.isOpen) sqlite.close(); });
    // Build a previous-schema fixture only on a stopped, isolated Host. Its own SQLite snapshot goes to
    // the next Loader boot. Keep the original under a different name so it cannot be upgraded by accident.
    const legacyCopy = async version => {
      if (host.child.exitCode === null && host.child.signalCode === null) throw new Error('请先停止测试宿主。');
      sqlite.close();
      const original = new SqliteDb(file);
      let backup;
      try {
        await rewindLedger(original, version);
        [backup] = await original.backup();
      } finally { await original.close(); }
      await rename(file, file + '.legacy');
      await writeFile(file, backup.bytes);
      sqlite = openLedger();
      if (sqlite.prepare('select max(version) as version from pa24_schema_migrations').get().version !== version) throw new Error('旧库版次不符。');
    };
    const rows = (sql, ...values) => sqlite.prepare(sql).all(...values);
    const count = (table, where = '') => Object.values(rows(`select count(*) as n from pa24_${table} ${where}`)[0])[0];
    // `extra` carries what a reply has on the platform: its own message id and the id of the message it quotes.
    const inject = (eventId, extra = {}) => host.api('action', { type: 'test.inject', event: { eventId, senderOpenId: 'ou_test_owner', appId: 'cli_test_app', text, ...extra } });
    /** Every call the stub CLI got, in order. */
    const larkCalls = async () => {
      let text;
      try { text = await readFile(`${larkState}.calls.jsonl`, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; return []; }
      return text.trim().split('\n').filter(Boolean).map(JSON.parse);
    };
    /** What calendar a call was for, where it names one. */
    const calendarOf = call => call.args[call.args.indexOf('--calendar-id') + 1];
    /** The stub platform's calendars as they stand now: the latest record of each event. */
    const platformEvents = async () => {
      const latest = new Map();
      for (const line of (await readFile(`${larkState}.events.jsonl`, 'utf8')).split('\n').filter(Boolean)) { const row = JSON.parse(line); latest.set(row.event_id, row); }
      return [...latest.values()];
    };
    /** The owner says `text` — a message of their own, or a reply quoting `parentMessageId` — whatever text the
     *  file booted with. */
    const say = (eventId, text, extra = {}) => host.api('action', { type: 'test.inject', event: { eventId, senderOpenId: 'ou_test_owner', appId: 'cli_test_app', text, ...extra } });
    /** How the stub platform answers its next create (#352): held — it writes, then waits for the release file
     *  before answering; lost — it writes, then ends the way a crashed CLI does. */
    const larkNext = async behaviour => writeFile(larkState, JSON.stringify({ ownerOpenId: 'ou_test_owner', ...behaviour }));
    const releaseLark = () => writeFile(`${larkState}.release`, 'released');
    return { get host() { return host; }, llm, get ledger() { return sqlite; }, legacyCopy, rows, count, inject, say, larkNext, releaseLark, scriptPath, binding, larkCalls, calendarOf, platformEvents, hostRoot, larkState, wecomState,
      relaunch: async patch => {
        host = await bootHost({ env: { ...baseEnv, ...patch }, root: hostRoot, extraPlugins, beforeBoot }); hosts.push(host);
        await ready(host);
        return host;
      } };
  };
}

/** The id the fake platform gave the message that carried outbox row `dedupKey`. */
export const platformMessageOf = (rows, dedupKey) => rows('select message_id from pa24_outbox where dedup_key = ?', dedupKey)[0]?.message_id;
export const textBlocks = message => (message?.content ?? []).filter(block => block.type === 'text').map(block => block.text);
/** The business answer a recorded tool result carries: its blocks' text, parsed where it is JSON. */
export const toolAnswers = result => { try { return JSON.parse(result).map(block => { try { return JSON.parse(block.text); } catch { return block.text; } }); } catch { return []; } };

/** A test plugin observing starts and deliveries, with an optional hard-stop breakpoint. */
export async function launchObserver(cleanup) {
  const fixture = await mkdtemp(join(tmpdir(), 'pa24-launch-observer-')); cleanup.push(() => rm(fixture, { recursive: true, force: true }));
  await writeFile(join(fixture, 'package.json'), JSON.stringify({ name: 'pa24-test-launch-breakpoint', version: '0.0.0', type: 'module', exports: { '.': './index.mjs' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }));
  await writeFile(join(fixture, 'cordis.patch.yml'), '- insert:\n    - id: pa24-test-launch-breakpoint\n      name: pa24-test-launch-breakpoint\n');
  await writeFile(join(fixture, 'index.mjs'), await readFile(new URL('./launch-breakpoint.mjs', import.meta.url)));
  const record = join(fixture, 'launch.jsonl'); await writeFile(record, '');
  return { fixture, record };
}

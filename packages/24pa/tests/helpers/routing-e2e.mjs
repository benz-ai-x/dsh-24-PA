// The real host as the phase's acceptance file needs it: one boot of dsh 0.2.3-alpha.3 on a fresh SQLite
// workspace in Feishu mode, with a scripted model, the fake transport and the stub lark-cli. Only the model and
// the Feishu platform are controlled. Shared by the e2e files of the phase, so that a later ticket makes the
// same samples the acceptance file does.
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { bootHost } from './host.mjs';
import { startMockLlm } from './mock-llm.mjs';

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
 *  platform's calendars from the start. */
export function routingBoot(cleanup) {
  return async function boot({ entry, script, config = {}, text = OWNER_TEXT, beforeReply, events = [] }) {
    const root = await mkdtemp(join(tmpdir(), 'pa24-routing-')); cleanup.push(() => rm(root, { recursive: true, force: true }));
    const workspace = join(root, 'workspace'), scriptPath = join(root, 'script.json'), bin = join(root, 'bin'), larkState = join(root, 'lark.json');
    await mkdir(workspace); await mkdir(bin);
    // The Feishu CLI as a stand-in, so the connection check passes; the channel itself is the fake transport.
    await writeFile(larkState, JSON.stringify({ ownerOpenId: 'ou_test_owner' }));
    await writeFile(`${larkState}.events.jsonl`, events.map(row => JSON.stringify(row) + '\n').join(''));
    await writeFile(join(bin, 'lark-cli'), `#!/bin/sh\nexec "${process.execPath}" "${resolve('tests/helpers/stub-lark-cli.mjs')}" "$@"\n`);
    await chmod(join(bin, 'lark-cli'), 0o755);
    await writeFile(join(workspace, 'AGENTS.md'), '# 隔离交办验证\n\n```json\n' + JSON.stringify({
      ...DEFAULT_CONFIG, storage: 'sqlite', mode: 'feishu', ownerOpenId: 'ou_test_owner', folderToken: 'fld_test', tasklistId: 'tl_test', enabledWorkers: ['memo', 'calendar', 'tasks'], ...config,
    }) + '\n```\n');
    await writeFile(scriptPath, JSON.stringify(script));
    const llm = await startMockLlm({ scriptPath, logPath: join(root, 'llm.json'), recordSystem: true, recordInputs: true, beforeReply }); cleanup.push(() => llm.close());
    const host = await bootHost({ env: {
      PA24_WORKSPACE: workspace, PA24_FEISHU_APP_ID: 'cli_test_app', PA24_FEISHU_APP_SECRET: 'test_secret', PA24_TRANSPORT: 'fake',
      DEEPSEEK_BASE_URL: llm.url, DEEPSEEK_API_KEY: 'test-key', PA24_LARK_STUB_STATE: larkState, PATH: `${bin}:${process.env.PATH}`,
      ...(entry ? { PA24_ROUTER_ENTRY: '1' } : {}),
    } });
    const hostRoot = host.root; cleanup.push(async () => { await host.stop(); await rm(hostRoot, { recursive: true, force: true }); });
    const binding = (await host.waitUntil(s => !!s.workspace?.localSessionId && !!s.workspaceBinding && s.transport?.connected === true, { label: '插件就绪', timeoutMs: 180_000 })).workspaceBinding;
    // A second connection reads the workspace's ledger, as the acceptance counts are ledger facts.
    const sqlite = new DatabaseSync(join(workspace, 'data', 'pa24.db')); cleanup.push(() => sqlite.close());
    const rows = (sql, ...values) => sqlite.prepare(sql).all(...values);
    const count = (table, where = '') => Object.values(rows(`select count(*) as n from pa24_${table} ${where}`)[0])[0];
    // `extra` carries what a reply has on the platform: its own message id and the id of the message it quotes.
    const inject = (eventId, extra = {}) => host.api('action', { type: 'test.inject', event: { eventId, senderOpenId: 'ou_test_owner', appId: 'cli_test_app', text, ...extra } });
    /** Every call the stub CLI got, in order. */
    const larkCalls = async () => (await readFile(`${larkState}.calls.jsonl`, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
    /** What calendar a call was for, where it names one. */
    const calendarOf = call => call.args[call.args.indexOf('--calendar-id') + 1];
    return { host, llm, ledger: sqlite, rows, count, inject, scriptPath, binding, larkCalls, calendarOf };
  };
}

/** The id the fake platform gave the message that carried outbox row `dedupKey`. */
export const platformMessageOf = (rows, dedupKey) => rows('select message_id from pa24_outbox where dedup_key = ?', dedupKey)[0]?.message_id;
export const textBlocks = message => (message?.content ?? []).filter(block => block.type === 'text').map(block => block.text);
/** The business answer a recorded tool result carries: its blocks' text, parsed where it is JSON. */
export const toolAnswers = result => { try { return JSON.parse(result).map(block => { try { return JSON.parse(block.text); } catch { return block.text; } }); } catch { return []; } };

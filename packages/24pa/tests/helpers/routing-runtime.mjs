import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PaRuntime } from '../../lib/runtime.js';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { SqliteDb } from '../../lib/sqlite.js';
import { relayMessage } from './relay.mjs';

// The real runtime on one workspace with the fake Feishu transport, for the isolated message entry of #349.
// Owner messages go through the router only where the entry is switched on (PA24_ROUTER_ENTRY); off is the
// product default. The caller runs `cleanup` when done.

export const OWNER_TEXT = '查一下明天下午的日程，再列出我今天到期的待办';
export const EVENT_E = 'om_sample_event_e', EVENT_F = 'om_sample_event_f';
/** The two requests of the #347 sample, as the Lead quotes them from the owner's message. */
export const QUOTE_A = '查一下明天下午的日程', QUOTE_B = '列出我今天到期的待办';
export const submitted = prompts => prompts.map(prompt => prompt.requestId);
export const settle = () => new Promise(resolve => setImmediate(resolve));

export async function routingFixture({ router = false, evaluationTimeoutMs, dispatchTickMs } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-routing-runtime-')));
  const cleanups = [() => rm(root, { recursive: true, force: true })];
  const agents = new Map(), prompts = [], catalogs = new Map();
  // The host's subagent start, as tests/helpers/runtime.mjs stubs it: the direct (legacy) delegation path
  // launches a Worker right after admitting it, the routed path does not. `launches` counts the calls.
  let launches = 0;
  const ctx = {
    skills: null, get: name => name === 'sessionQuery' ? { observeSession: async id => ({ projections: { values: { subagentCatalog: catalogs.get(id) ?? [] } }, [Symbol.dispose]: () => {} }) } : name === 'agents' ? agents : null,
    workspaceRegistry: { create: async path => ({ id: path, path, title: '24私助' }) },
    sessionController: {
      create: async request => { agents.set(request.sessionId, { id: request.sessionId, status: 'idle', whenIdle: async () => {}, ctx: {}, session: { id: request.sessionId, header: { cwd: request.workspaceId, agentPreset: request.agentPreset }, ownEvents: () => [] } }); return { sessionId: request.sessionId }; },
      rename: async () => {}, resolveAgent: async id => agents.has(id) ? { agent: agents.get(id) } : { error: new Error('missing agent') },
      prompt: async request => { prompts.push(request); return { accepted: true }; },
    },
    sessions: { get: id => agents.get(id)?.session, flush: async () => true },
    subagents: {
      startActivation: async spec => {
        launches++;
        const events = [];
        agents.set(spec.childId, { id: spec.childId, status: 'idle', whenIdle: async () => {}, session: { id: spec.childId, header: { cwd: spec.parent.session.header.cwd, parentSession: { id: spec.parent.id }, origin: 'subagent' }, ownEvents: () => events } });
        catalogs.set(spec.parent.id, [...(catalogs.get(spec.parent.id) ?? []), { id: spec.childId }]);
        return { messageId: relayMessage(spec.parent.id, spec.prompt, 'start-' + spec.childId).id };
      },
      sendMessage: async (parent, _id, content) => 'continue-' + launches, interrupt: () => {},
      rootOf: agent => agent, drainDescendants: async () => {},
    },
  };
  // Every periodic job stays idle unless a test asks for the dispatcher's poll, as tests/helpers/runtime.mjs has it.
  const options = { stateDirectory: root, workspacePath: '', larkCliBin: 'lark-cli', wecomCliBin: 'wecom-cli', cliTimeoutMs: 1000,
    reminderTickMs: 600000, dispatchTickMs: dispatchTickMs ?? 600000, outboxTickMs: 600000, noteVerifyTickMs: 600000, reviewReminderTickMs: 600000,
    env: { PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: 'app', PA24_FEISHU_APP_SECRET: 'key', ...(router ? { PA24_ROUTER_ENTRY: '1' } : {}) }, ...(evaluationTimeoutMs ? { evaluationTimeoutMs } : {}) };
  const make = () => { const rt = new PaRuntime(ctx, options); cleanups.push(() => rt.stop()); return rt; };
  let rt = make();
  const path = join(root, 'ws'); await mkdir(path);
  await writeFile(join(path, 'AGENTS.md'), '```json\n' + JSON.stringify({ ...DEFAULT_CONFIG, mode: 'feishu', ownerOpenId: 'owner', folderToken: 'folder', tasklistId: 'list', enabledWorkers: ['memo', 'calendar', 'tasks'] }) + '\n```\n');
  // As the host does it: the plugin starts (its poll timers with it), then the workspace is bound.
  await rt.start();
  await rt.bind(path);
  // A second connection reads the same ledger: the runtime's own is not reachable from here.
  const ledger = new SqliteDb(join(path, 'data', 'pa24.db')); cleanups.push(() => ledger.close());
  const access = () => rt.accessSessionId;
  const inject = (id, text = OWNER_TEXT) => rt.getTransport().inject({ eventId: id, kind: 'message', appId: 'app', tenantKey: '', senderOpenId: 'owner', chatType: 'p2p', text });
  /** The access session's history for one turn that consumed `ids` and said `reply`. */
  const turnEvents = (turn, ids, reply) => [
    { type: 'turn/start', data: { turn } },
    ...ids.map((id, index) => ({ type: 'user/message', data: { id: `msg-${turn}-${index}`, source: { kind: 'user', rpcId: `feishu:${id}` }, content: [{ type: 'text', text: 'x' }] } })),
    { type: 'assistant/message', data: { turn, message: { content: [{ type: 'text', text: reply }] } } },
  ];
  const sessionOf = events => ({ id: access(), header: { cwd: path, agentPreset: 'pa24' }, ownEvents: () => events });
  /** The Lead's turn takes the message. */
  const taken = (turn, id) => { const events = turnEvents(turn, [id], ''); rt.onSessionEvent(sessionOf(events), { type: 'user/message', data: events[1].data }); };
  /** The Lead's turn ends. */
  const endTurn = (turn, ids, reply) => rt.onSessionEvent(sessionOf(turnEvents(turn, ids, reply)), { type: 'turn/end', data: { turn } });
  const rows = (sql, values = []) => ledger.query(sql, values).then(result => result.rows);
  const outbox = async () => (await rt.repos.outbox.recent(50)).map(row => ({ key: row.dedup_key, text: row.content.text, target: row.target, channel: row.channel }));
  const f = { root, rt, ctx, options, path, agents, prompts, access, inject, taken, endTurn, turnEvents, sessionOf, rows, outbox, launches: () => launches,
    cleanup: async () => { for (const fn of cleanups.splice(0).reverse()) await fn(); } };
  /** The same workspace on a freshly started runtime: the ledger and the host sessions are all that is kept. */
  f.reopen = async () => { await rt.stop(); const next = make(); await next.start(); f.rt = rt = next; return next; };
  return f;
}

/** Real time passing. The dispatcher's poll runs on a real timer, so a faked clock does not move it. */
export const ticks = (millis = 90) => new Promise(resolve => setTimeout(resolve, millis));

/** Waits until `check` holds, yielding to the runtime between looks. */
export async function until(check, what) {
  for (let looks = 0; looks < 500; looks++) {
    if (await check()) return;
    await settle();
  }
  throw new Error(`timed out waiting for ${what}`);
}
/** Injects the sample message and waits until the Lead's session has it: where the tool tests start. */
export async function ownerMessage(f, id = EVENT_E, text = OWNER_TEXT) {
  await f.inject(id, text);
  await until(() => submitted(f.prompts).includes(`feishu:${id}`), `feishu:${id} to reach the Lead`);
}

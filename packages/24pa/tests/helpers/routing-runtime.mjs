import { workspaceFiles } from './workspace-files.mjs';
import { requirementResponse } from './requirement-fixtures.mjs';
import { appendFile, chmod, mkdtemp, mkdir, readFile, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PaRuntime } from '../../lib/runtime.js';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { WorkAttach } from '../../lib/work-attach.js';
import { WorkHandback } from '../../lib/work-handback.js';
import { WorkRouter } from '../../lib/work-router.js';
import { createRepos } from '../../lib/repo.js';
import { SqliteDb } from '../../lib/sqlite.js';
import { Context } from '@deepseek-ai/cordis';
import { apply } from '../../lib/tools.js';
import { relayMessage } from './relay.mjs';
import { installToolRuntime, executeTool } from './tool-runtime.mjs';

// The real runtime on one workspace with the fake Feishu transport, for the isolated message entry of #349.
// Owner messages go through the router only where the entry is switched on (PA24_ROUTER_ENTRY); off is the
// product default. `stubLark` puts the stub lark-cli (tests/helpers/stub-lark-cli.mjs) where the plugin looks
// for the CLI, for the tests whose business action reaches a platform handler: the plugin spawns a real
// process and parses real stdout, and only the Feishu network side is replaced. Without it no test may reach a
// platform handler — the CLI on this machine is a real one. The caller runs `cleanup` when done.

export const OWNER_TEXT = '查一下明天下午的日程，再列出我今天到期的待办';
export const EVENT_E = 'om_sample_event_e', EVENT_F = 'om_sample_event_f';
/** The two requests of the #347 sample, as the Lead quotes them from the owner's message. */
export const QUOTE_A = '查一下明天下午的日程', QUOTE_B = '列出我今天到期的待办';
export const submitted = prompts => prompts.map(prompt => prompt.requestId);
export const settle = () => new Promise(resolve => setImmediate(resolve));

export function* modelResponse(response) {
  yield { type: 'block-end', block: { type: 'text', text: typeof response === 'string' ? response : JSON.stringify(response) } };
  yield { type: 'usage', usage: { inputTokens: 60, outputTokens: 20 } };
  yield { type: 'finish', reason: { kind: 'stop' } };
}

export async function routingFixture({ router = false, tenantKey = '', evaluationTimeoutMs, dispatchTickMs, config = {}, stubLark = false, cliTimeoutMs = 1000, startAgainDelayMs } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-routing-runtime-')));
  const cleanups = [() => rm(root, { recursive: true, force: true })];
  const agents = new Map(), prompts = [], catalogs = new Map(), currentRequest = new Map();
  // Every message the host was asked to hand a running child beyond its start: to which child, and what —
  // `text` is all text blocks joined, `texts` the blocks themselves (the input comes first).
  const sent = [];
  // The host's subagent start, as tests/helpers/runtime.mjs stubs it: the direct (legacy) delegation path
  // launches a Worker right after admitting it, the routed path does not. `launches` counts the calls.
  let launches = 0;
  // Every start the host was asked for: its spec, and the message id it answered with.
  const launched = [];
  // A test's own hold on the host's start: it may refuse or go silent before the host answers.
  let startHook = null, silentStart = false;
  // What the host kept of its sessions. The Skill run module reads it to tell a start that never made the
  // run's session from one that may have; a test says which sessions exist.
  const persisted = new Set();
  /** What the host's own store keeps of a session, as a flush leaves it: its events, and — for a session the
   * host made for a Worker or a Skill run — which session asked for it. A start puts what it took here unless
   * the test says the process was lost before the flush; a test adds what the run went on to do. */
  const histories = new Map(), parents = new Map();
  const host = { flushed: true, /** The host took the input, and the process was lost before its answer got anywhere. */ hangAfterAccept: false };
  // The host's event bus as the host has it, as far as the plugin uses it: who listens to what. `emit` calls every
  // listener of an event in a row and lets one that fails stop the row; `events.dispatch` hands them over one by one.
  const listeners = new Map();
  const readModel = {
    async *stream(input) {
      if (!input.system.includes('PA24_READ_INTENT_V1')) throw Error('Unexpected model request');
      yield* modelResponse(requirementResponse(input, 'readIntent'));
    },
  };
  const ctx = {
    on: (name, listen) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(listen); return () => listeners.get(name)?.delete(listen); },
    emit: (name, ...params) => { for (const listen of listeners.get(name) ?? []) listen(...params); },
    events: { dispatch: (type, args) => [...(listeners.get(args[0]) ?? [])].map(listen => (...params) => listen(...params)) },
    skills: null, get: name => name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'fixture', model: 'read' }) }
      : name === 'llm' ? readModel : name === 'sessionQuery' ? { observeSession: async id => ({ projections: { values: { subagentCatalog: catalogs.get(id) ?? [] } }, [Symbol.dispose]: () => {} }) } : name === 'agents' ? agents
      // `path` is the workspace, defined below: the session's recorded working directory.
      : name === 'sessionPersistence' ? { open: async (id, mode) => {
        if (!persisted.has(id) && !histories.has(id)) throw Object.assign(new Error(`session "${id}" not found`), { name: 'SessionPersistenceNotFoundError' });
        return { header: { id, cwd: path, ...(parents.has(id) ? { parentSession: { id: parents.get(id) } } : {}) }, inheritedEventCount: 0,
          read: async () => ({ events: histories.get(id) ?? [] }), close: async () => {} };
      } } : null,
    fs: workspaceFiles(),
    workspaceRegistry: { create: async path => ({ id: path, path, title: '24私助' }) },
    sessionController: {
      create: async request => { agents.set(request.sessionId, { id: request.sessionId, status: 'idle', whenIdle: async () => {}, ctx: {}, session: { id: request.sessionId, header: { cwd: request.workspaceId, agentPreset: request.agentPreset }, ownEvents: () => [] } }); return { sessionId: request.sessionId }; },
      rename: async () => {}, resolveAgent: async id => agents.has(id) ? { agent: agents.get(id) } : { error: new Error('missing agent') },
      prompt: async request => {
        prompts.push(request);
        if (request.requestId.startsWith('feishu-eval:')) {
          const [row] = await rows('select event_id from pa24.inbox where request_id = $1', [request.requestId]);
          currentRequest.set(row.event_id, request.requestId);
        }
        return { accepted: true };
      },
    },
    sessions: { get: id => agents.get(id)?.session, flush: async () => true },
    subagents: {
      startActivation: async spec => {
        launches++;
        if (startHook) await startHook(spec);
        const message = relayMessage(spec.parent.id, spec.prompt, 'start-' + spec.childId), messageId = message.id;
        launched.push({ spec, messageId });
        // The session holds what the host took from the moment it took it; the host's store holds it once a
        // flush has made it so — which a test may say never happened.
        const events = [{ type: 'turn/start', data: { turn: 1 } }, { type: 'user/message', data: message }];
        agents.set(spec.childId, { id: spec.childId, status: 'idle', whenIdle: async () => {}, session: { id: spec.childId, header: { cwd: spec.parent.session.header.cwd, parentSession: { id: spec.parent.id }, origin: 'subagent' }, ownEvents: () => events } });
        catalogs.set(spec.parent.id, [...(catalogs.get(spec.parent.id) ?? []), { id: spec.childId }]);
        parents.set(spec.childId, spec.parent.id);
        if (host.flushed) histories.set(spec.childId, events.slice());
        if (host.hangAfterAccept) return new Promise(() => {});
        return silentStart ? {} : { messageId };
      },
      sendMessage: async (parent, childId, content) => {
        const texts = (content ?? []).filter(block => block.type === 'text').map(block => block.text);
        sent.push({ parent: parent.id, childId, text: texts.join('\n'), texts });
        return `continue-${sent.length}`;
      },
      interrupt: () => {},
      // The real host lists a session's native children; these sessions have none.
      listDescendants: async () => [], rootOf: agent => agent, drainDescendants: async () => {},
    },
  };
  // Every periodic job stays idle unless a test asks for the dispatcher's poll, as tests/helpers/runtime.mjs has it.
  const appId = 'app';
  let lark = null;
  if (stubLark) {
    const state = join(root, 'lark-stub.json'), bin = join(root, 'lark-cli');
    await writeFile(state, JSON.stringify({ appId, ownerOpenId: 'owner' }));
    await writeFile(bin, '#!/usr/bin/env node\nprocess.env.PA24_LARK_STUB_STATE=' + JSON.stringify(state) + ';\nawait import('
      + JSON.stringify(fileURLToPath(new URL('./stub-lark-cli.mjs', import.meta.url))) + ');\n');
    await chmod(bin, 0o755);
    lark = { state, bin };
  }
  const options = { stateDirectory: root, workspacePath: '', larkCliBin: lark?.bin ?? 'lark-cli', wecomCliBin: 'wecom-cli', cliTimeoutMs,
    reminderTickMs: 600000, dispatchTickMs: dispatchTickMs ?? 600000, outboxTickMs: 600000, noteVerifyTickMs: 600000, reviewReminderTickMs: 600000,
    env: { PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: appId, PA24_FEISHU_APP_SECRET: 'key', ...(router ? { PA24_ROUTER_ENTRY: '1' } : {}) }, ...(evaluationTimeoutMs ? { evaluationTimeoutMs } : {}),
    // How long a start that left no session must have been claimed before its work is started again (#346).
    ...(startAgainDelayMs !== undefined ? { startAgainDelayMs } : {}) };
  const make = () => { const rt = new PaRuntime(ctx, options); cleanups.push(() => rt.stop()); return rt; };
  let rt = make();
  const path = join(root, 'ws'); await mkdir(path);
  await writeFile(join(path, 'AGENTS.md'), '```json\n' + JSON.stringify({ ...DEFAULT_CONFIG, mode: 'feishu', ownerOpenId: 'owner', folderToken: 'folder', tasklistId: 'list', enabledWorkers: ['memo', 'calendar', 'tasks'], ...config }) + '\n```\n');
  // As the host does it: the plugin starts (its poll timers with it), then the workspace is bound.
  await rt.start();
  await rt.bind(path);
  // A second connection reads the same ledger: the runtime's own is not reachable from here.
  const ledger = new SqliteDb(join(path, 'data', 'pa24.db')); cleanups.push(() => ledger.close());
  const access = () => rt.accessSessionId;
  // `extra` carries what a reply has on the platform: its own message id and the id of the message it quotes.
  const inject = (id, text = OWNER_TEXT, extra = {}) => rt.getTransport().inject({ eventId: id, kind: 'message', appId, tenantKey, senderOpenId: 'owner', chatType: 'p2p', text, messageId: `msg_${id}`, ...extra });
  /** The model's step in a turn, as the host records it: a string — words; `{ text, tool }` — words with a tool
   *  call; an object with neither — a step with no words and no call. */
  const said = (turn, step, index) => ({ type: 'assistant/message', data: { turn, message: { content: [
    ...(typeof step === 'string' || step.text ? [{ type: 'text', text: typeof step === 'string' ? step : step.text }] : []),
    ...(typeof step === 'object' && step.tool ? [{ type: 'tool-call', id: `call-${turn}-${index}`, name: step.tool, input: {} }] : [])] } } });
  /** The access session's history for one turn that consumed `ids` and said `reply`. `after` is what else
   * happened in that turn, in order: 'settled' — the host appended a subagent's settlement notice, as it does
   * for one queued before the turn ends; a string — the model's next words; `{ text, tool }` — words with a call. */
  const turnEvents = (turn, ids, reply, after = []) => [
    { type: 'turn/start', data: { turn } },
    ...ids.map((id, index) => ({ type: 'user/message', data: { id: `msg-${turn}-${index}`, source: { kind: 'user', rpcId: currentRequest.get(id) ?? `feishu:${id}` }, content: [{ type: 'text', text: 'x' }] } })),
    said(turn, reply, 0),
    ...after.flatMap((step, index) => step === 'settled'
      ? [{ type: 'user/message', data: { id: `msg-${turn}-settled-${index}`, source: { kind: 'subagent-settled', form: 'notice' }, content: [{ type: 'text', text: 'Background subagent agent-1 finished and will do no further work unless you send it more.' }] } }]
      : [said(turn, step, index + 1)]),
  ];
  const sessionOf = events => ({ id: access(), header: { cwd: path, agentPreset: 'pa24' }, ownEvents: () => events });
  /** The Lead's turn takes the message. */
  const taken = (turn, id) => { const events = turnEvents(turn, [id], ''); rt.onSessionEvent(sessionOf(events), { type: 'user/message', data: events[1].data }); };
  /** The Lead's turn ends. */
  const endTurn = (turn, ids, reply, after) => rt.onSessionEvent(sessionOf(turnEvents(turn, ids, reply, after)), { type: 'turn/end', data: { turn } });
  const rows = (sql, values = []) => ledger.query(sql, values).then(result => result.rows);
  const outbox = async () => (await rt.repos.outbox.recent(50)).map(row => ({ key: row.dedup_key, text: row.content.text, target: row.target, channel: row.channel }));
  /** The id the platform gave the message that carried outbox row `dedupKey`, once it was delivered: what a
   * reply to it quotes. The fake transport derives it from the row, as the real one's idempotency key is. */
  const platformMessage = async dedupKey => (await rows('select message_id from pa24.outbox where dedup_key = $1', [dedupKey]))[0]?.message_id ?? null;
  const services = { db: ledger, repos: createRepos(ledger) };
  const routing = { attach: new WorkAttach(services), handback: new WorkHandback(services),
    router: new WorkRouter({ ...services, verify: async () => { throw new Error('read fixture'); } }) };
  const catalog = async () => {
    const { workspaceBinding } = await rt.sourcePanel.sources();
    return rt.ontologyDesktop({ type: 'ontology.catalog', workspaceBinding });
  };
  const f = { ...services, routing, appId, catalog, root, rt, ctx, options, path, agents, prompts, sent, access, inject, taken, endTurn, turnEvents, sessionOf, rows, outbox, platformMessage, launches: () => launches, launched, persisted, histories, parents, host, catalogs,
    setStartHook: hook => { startHook = hook; }, startSilently: () => { silentStart = true; },
    /** The plugin's process starts again on the workspace it had: no Worker or Skill run session is live any
     * more, and what they left is read from the host's store. */
    restart: async () => {
      const lead = rt.accessSessionId;
      await rt.stop();
      for (const id of [...agents.keys()]) if (id !== lead) agents.delete(id);
      const next = make(); await next.start();
      f.rt = rt = next; return next;
    },
    /** The Worker's turn that took its first input ends with `output`: the item settles on the host's evidence
     * and its result is queued for the owner. Answers the platform message id of that result. */
    finishWork: async (workItemId, output = '已经办好了。') => {
      const [item] = await rows('select execution_id, child_session_id, recovery_gen from pa24.work_item where id = $1', [workItemId]);
      const events = [
        { type: 'turn/start', data: { turn: 1 } },
        { type: 'user/message', data: relayMessage(f.access(), [{ type: 'text', text: `[24PA execution: ${item.execution_id}]` }], `start-${item.child_session_id}`) },
        { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: output }] } } },
        { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
      ];
      agents.get(item.child_session_id).session.ownEvents = () => events;
      rt.onSessionEvent(agents.get(item.child_session_id).session, { type: 'turn/end', data: { turn: 1 } });
      await until(async () => ['completed', 'failed', 'needs_reconciliation'].includes((await rows('select status from pa24.work_item where id = $1', [workItemId]))[0]?.status), `work ${workItemId} to settle`);
      await rt.sendOutbox();
      // A result carries the generation its execution was the work's: the first one's key has none.
      return platformMessage(`workitem:${workItemId}:result:t1${item.recovery_gen ? `:g${item.recovery_gen}` : ''}`);
    },
    cleanup: async () => { for (const fn of cleanups.splice(0).reverse()) await fn(); } };
  if (lark) {
    /** Every call the stub CLI got, in order. */
    f.larkCalls = async () => { try { return (await readFile(`${lark.state}.calls.jsonl`, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse); } catch { return []; } };
    /** Puts events on the stub platform's calendars; `calendar_id` is the registered resource of a source. */
    f.seedEvents = events => appendFile(`${lark.state}.events.jsonl`, events.map(event => JSON.stringify(event) + '\n').join(''));
    /** The stub platform's events as they stand now, the latest record of each. */
    /** How the stub platform answers its next call of a command: `holdNext` writes, then waits for
     * `releaseLark()` before answering; `loseNext` writes, then ends without an answer. */
    f.larkNext = behaviour => writeFile(lark.state, JSON.stringify({ appId, ownerOpenId: 'owner', ...behaviour }));
    f.releaseLark = () => writeFile(`${lark.state}.release`, 'released');
    f.platformEvents = async () => {
      const latest = new Map();
      for (const line of (await readFile(`${lark.state}.events.jsonl`, 'utf8')).split('\n').filter(Boolean)) { const record = JSON.parse(line); latest.set(record.event_id, record); }
      return [...latest.values()];
    };
  }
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

/** The plugin's tools, mounted for real, for the Lead's turn that is open on the owner's message: what the
 * two dispatch tools are called through. */
export async function leadTurn(f, turn = 1, eventId = EVENT_E) {
  const lead = f.agents.get(f.access());
  const events = f.turnEvents(turn, [eventId], '');
  lead.session.ownEvents = () => events;
  const ctx = new Context(); await installToolRuntime(ctx);
  lead.ctx = ctx;
  apply({ get: () => f.rt, on: () => {}, effect: fn => fn(), tools: ctx.tools, systemPrompt: { section: () => () => {} } });
  let sequence = 0;
  const call = (name, args) => executeTool(ctx, { callId: `call-${sequence++}`, name, arguments: args, agent: lead, signal: new AbortController().signal });
  return { lead, call };
}
/** The entry switched on, the sample message with the Lead's turn open on it, and the tools to call. */
export async function toolFixture(options = {}) {
  const f = await routingFixture({ router: true, ...options });
  await ownerMessage(f);
  return { f, ...await leadTurn(f) };
}

import { workspaceFiles } from './workspace-files.mjs';
import { chmod, mkdtemp, mkdir, writeFile, readFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PaRuntime } from '../../lib/runtime.js';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { relayMessage } from './relay.mjs';
import { requirementResponse } from './requirement-fixtures.mjs';
export { PaRuntime, DEFAULT_CONFIG, mkdir, writeFile, readFile, rm, join };
export const delay = ms => new Promise(r => setTimeout(r, ms));
/** An lark-cli that is where the plugin row says and still cannot start: the Feishu channel switches on (#306 refuses one whose CLI cannot run), and every call on it fails to spawn, as a name that is nowhere on PATH did. */
export async function unstartableCli(f) {
  const path = join(f.root, 'unstartable-lark-cli');
  await writeFile(path, '#!/no-such-interpreter\n', { mode: 0o755 }); await chmod(path, 0o755);
  return path;
}
export const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject }; };
export async function fixture(overrides = {}, { startInputSource = 'relay' } = {}) {
  // dsh 0.2.3-alpha.1 and later record a subagent's first task as an agent
  // message relayed from the parent, behind a sender block; hosts through
  // 0.2.2-rc.5 recorded a user message. Tests default to the supported host
  // and pass 'user' to stand for sessions written before the upgrade.
  const relayed = startInputSource === 'relay';
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-runtime-'))), agents = new Map(), prompts = [], catalogs = new Map();
  // The host's session-title service; `calls` records every naming.
  const titles = { calls: [], rename(session, title) { titles.calls.push({ sessionId: session.id, title }); return { title }; } };
  const nativeInputs = new Map(), storedSessions = new Map(); let continuation = 0;
  const acceptInput = (id, content, source) => { const message = { id, content, source }; nativeInputs.set(id, message); return id; };
  const persistence = { open: async (id, access) => {
    if (access !== 'read') throw new Error('fixture persistence is read-only');
    const stored = storedSessions.get(id); if (!stored) throw Object.assign(new Error('stored Session missing'), { name: 'SessionPersistenceNotFoundError' });
    return { header: structuredClone(stored.header), inheritedEventCount: 0,
      read: async () => ({ events: structuredClone(stored.events) }), close: async () => {} };
  } };
  // The host's event bus as the host has it, as far as the plugin uses it: who listens to what. `emit` calls every
  // listener of an event in a row and lets one that fails stop the row; `events.dispatch` hands them over one by one.
  const listeners = new Map();
  const requirementCalls = [];
  const model = { currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-flash' }) };
  const llm = {
    async *stream(request) {
      if (!request.system.includes('PA24_REQUIREMENT_V1')) throw Error('Unscripted model request');
      requirementCalls.push(request);
      const text = requirementResponse(request);
      yield { type: 'block-end', index: 0, block: { type: 'text', text } };
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
  const ctx = {
    on: (name, listen) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(listen); return () => listeners.get(name)?.delete(listen); },
    emit: (name, ...params) => { for (const listen of listeners.get(name) ?? []) listen(...params); },
    events: { dispatch: (type, args) => [...(listeners.get(args[0]) ?? [])].map(listen => (...params) => listen(...params)) },
    skills: null, get: name => name === 'agentDefaultModel' ? model : name === 'llm' ? llm
      : name === 'sessionPersistence' ? persistence : name === 'sessionQuery' ? { observeSession: async id => ({ projections: { values: { subagentCatalog: catalogs.get(id) ?? [] } }, [Symbol.dispose]: () => {} }) } : name === 'agents' ? agents : name === 'sessionTitle' ? titles : null, fs: workspaceFiles(),
    workspaceRegistry: { list: () => [], create: async path => ({ id: path, path, title: '24私助' }) },
    sessionController: { create: async request => { if (!agents.has(request.sessionId)) agents.set(request.sessionId, { id: request.sessionId, status: 'idle', whenIdle: async () => { }, ctx: {}, session: { id: request.sessionId, header: { cwd: request.workspaceId, agentPreset: request.agentPreset }, ownEvents: () => [] } }); return { sessionId: request.sessionId }; }, rename: async request => {
      // As on the host: the session controller does not name a subagent-owned Session.
      if (agents.get(request.sessionId)?.session.header.origin === 'subagent') throw new Error(`session "${request.sessionId}" is owned by subagent routing`);
    }, resolveAgent: async id => agents.has(id) ? { agent: agents.get(id) } : { error: new Error('missing agent') }, prompt: async request => { prompts.push(request); return { accepted: true } } },
    sessions: { get: id => agents.get(id)?.session, flush: async session => { storedSessions.set(session.id, { header: { ...structuredClone(session.header), id: session.id }, events: structuredClone(session.ownEvents()) }); return true; } },
    subagents: {
      startActivation: async spec => {
        const events = [];
        agents.set(spec.childId, { id: spec.childId, status: 'idle', whenIdle: async () => { }, session: { id: spec.childId, header: { cwd: spec.parent.session.header.cwd, parentSession: { id: spec.parent.id }, origin: 'subagent' }, ownEvents: () => events } });
        catalogs.set(spec.parent.id, [...(catalogs.get(spec.parent.id) ?? []), { id: spec.childId }]);
        const input = relayed ? relayMessage(spec.parent.id, spec.prompt, 'start-' + spec.childId) : { id: 'start-' + spec.childId, content: spec.prompt, source: { kind: 'user' } };
        return { messageId: acceptInput(input.id, input.content, input.source) };
      },
      sendMessage: async (parent, _id, content) => acceptInput('continue-' + continuation++, content, { kind: 'agent-message', senderSessionId: parent.id }),
      interrupt: () => {},
      rootOf: agent => {
        let current = agent;
        const seen = new Set();
        while (current.session.header.origin === 'subagent') {
          if (seen.has(current.id)) throw new Error('cyclic subagent ancestry');
          seen.add(current.id);
          const parent = current.session.header.parentSession;
          const parentId = typeof parent === 'string' ? parent : parent?.id;
          current = agents.get(parentId);
          if (!current) throw new Error('inactive activation');
        }
        return current;
      },
      drainDescendants: async () => {},
    },
};
  const options = { stateDirectory: join(root, 'state'), workspacePath: '', env: {}, larkCliBin: 'missing', wecomCliBin: 'missing', cliTimeoutMs: 10000, reminderTickMs: 600000, dispatchTickMs: 600000, outboxTickMs: 600000, noteVerifyTickMs: 600000, reviewReminderTickMs: 600000, ...overrides };
  const runtimes = []; const make = () => { const rt = new PaRuntime(ctx, options); runtimes.push(rt); return rt; }; const rt = make();
  const workspace = async (name, patch = {}) => { const path = join(root, name); await mkdir(path, { recursive: true }); await writeFile(join(path, 'AGENTS.md'), '# 主人规则\n\n```json\n' + JSON.stringify({ ...DEFAULT_CONFIG, ...patch }) + '\n```\n'); return path; };
  const cleanup = async () => { for (const runtime of runtimes) await runtime.stop(); await rm(root, { recursive: true, force: true }); };
  return { root, ctx, options, rt, make, agents, prompts, requirementCalls, nativeInputs, storedSessions, catalogs, acceptInput, workspace, cleanup, titles };
}

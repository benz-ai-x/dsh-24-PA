// #297: the dsh web page names a blank workspace session in session/create without a preset, and that
// re-organizes the session — 24PA's own access or local session included. The fake host here follows the host's
// real contract for a named session (packages/api/session-controller agent.ts, claim/reuseLive): a blank one is
// reused and switched to the named preset; one that has started a turn is left alone and another blank session
// is minted under a new identity.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PaRuntime } from '../../lib/runtime.js';
import { DEFAULT_CONFIG } from '../../lib/config.js';

const cleanup = [];
afterEach(async () => { vi.restoreAllMocks(); for (const fn of cleanup.splice(0).reverse()) await fn(); });

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-owned-session-')));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const agents = new Map(), creates = [], prompts = [], catalogs = new Map();
  // Knobs for the two host behaviours the runtime has to cope with but this fake does not produce by itself.
  const host = { handBackAnother: false, roster: true };
  const blank = agent => !agent.session.ownEvents().some(event => event.type === 'turn/start');
  const add = (id, cwd, preset, ownEvents = () => []) => { const agent = { id, status: 'idle', whenIdle: async () => {}, ctx: {}, session: { id, header: { cwd, agentPreset: preset }, ownEvents } }; agents.set(id, agent); return agent; };
  const mint = preset => add(`session-${agents.size + 1}`, 'ws', preset).id;
  const ctx = {
    skills: null, get: name => name === 'sessionQuery' ? { observeSession: async id => ({ projections: { values: { subagentCatalog: catalogs.get(id) ?? [] } }, [Symbol.dispose]: () => {} }) } : name === 'agents' ? agents : null,
    workspaceRegistry: { create: async path => ({ id: path, path, title: '24私助' }) },
    sessionController: {
      create: async request => {
        creates.push(request.sessionId);
        if (!host.roster && agents.has(request.sessionId)) throw Object.assign(new Error('preset conflict'), { code: 'agent-preset/conflict' });
        // Absent, or blank: the named session comes out under the requested preset. Started: left alone, another one is minted.
        const named = agents.get(request.sessionId);
        const id = named && !blank(named) ? mint(request.agentPreset) : request.sessionId;
        if (!named) add(id, request.workspaceId, request.agentPreset);
        else if (id === request.sessionId) named.session.header.agentPreset = request.agentPreset;
        // The session started a turn between the host's looks, or its preset is locked: the host hands back another one.
        if (host.handBackAnother) { host.handBackAnother = false; return { sessionId: mint(request.agentPreset) }; }
        return { sessionId: id };
      },
      rename: async () => {}, resolveAgent: async id => agents.has(id) ? { agent: agents.get(id) } : { error: new Error('missing agent') },
      prompt: async request => { prompts.push(request); return { accepted: true }; },
    },
    sessions: { get: id => agents.get(id)?.session, flush: async () => true },
    subagents: { drainDescendants: async () => {} },
  };
  const rt = new PaRuntime(ctx, { stateDirectory: root, workspacePath: '', reminderTickMs: 60000, larkCliBin: 'lark-cli', wecomCliBin: 'wecom-cli', cliTimeoutMs: 1000,
    env: { PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: 'app', PA24_FEISHU_APP_SECRET: 'key' } });
  cleanup.push(() => rt.stop());
  const path = join(root, 'ws'); await mkdir(path);
  await writeFile(join(path, 'AGENTS.md'), '```json\n' + JSON.stringify({ ...DEFAULT_CONFIG, mode: 'feishu', ownerOpenId: 'owner', folderToken: 'folder', tasklistId: 'list' }) + '\n```');
  await rt.bind(path);
  const settled = promise => promise.then(() => ({ ok: true }), error => ({ ok: false, error }));
  const inbound = async id => { await settled(rt.getTransport().inject({ eventId: id, kind: 'message', appId: 'app', tenantKey: '', senderOpenId: 'owner', chatType: 'p2p', text: id })); await vi.waitFor(() => expect(prompts.some(p => p.requestId === `feishu:${id}`)).toBe(true)); return prompts.find(p => p.requestId === `feishu:${id}`).sessionId; };
  const started = agent => { agent.session.ownEvents = () => [{ type: 'turn/start', data: { turn: 1 } }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } }]; };
  const notices = async () => (await rt.repos.outbox.recent()).filter(row => row.dedup_key.startsWith('notice:session-rebound:'));
  const state = async () => rt.repos.workspaceState.get(path);
  return { rt, path, agents, creates, prompts, host, inbound, started, notices, state, access: () => rt.accessSessionId, local: () => rt.localSessionId };
}

describe('自有会话被网页点名之后（#297）', () => {
  it('接入会话按24私助预设在用时，入站不再对它点名 create，不多铸会话', async () => {
    const f = await fixture(); const access = f.access(), local = f.local();
    f.started(f.agents.get(access));
    f.creates.length = 0;
    expect(await f.inbound('evt-1')).toBe(access);
    expect(await f.inbound('evt-2')).toBe(access);
    // Only the two own sessions exist: nothing was minted for the started access session.
    expect([...f.agents.keys()].sort()).toEqual([access, local].sort());
    expect(f.creates).toEqual([]);
    expect(await f.notices()).toEqual([]);
  });

  it('接入会话已开始对话且被改成其他预设：保留它，另建接入会话承接入站，记录并通知主人', async () => {
    const f = await fixture(); const access = f.access();
    f.started(f.agents.get(access)); f.agents.get(access).session.header.agentPreset = 'standard';
    const target = await f.inbound('evt-taken');
    expect(target).not.toBe(access);
    expect(f.agents.get(target).session.header.agentPreset).toBe('pa24');
    expect(f.agents.get(access).session.header.agentPreset).toBe('standard');
    expect([...f.agents.keys()].sort()).toEqual([access, target, f.local()].sort());
    expect((await f.state()).feishu_session_id).toBe(target);
    const notices = await f.notices();
    expect(notices.map(row => row.dedup_key)).toEqual([`notice:session-rebound:${target}`]);
    expect(JSON.stringify(notices[0].content)).toContain(`旧会话 ${access} 已选择其他预设`);
    // From now on the new session is the access session, and nothing else is created.
    f.creates.length = 0;
    expect(await f.inbound('evt-after')).toBe(target);
    expect(f.creates).toEqual([]);
  });

  it('空白的接入会话被改成其他预设：点名一次改回原位，不另建、不通知', async () => {
    const f = await fixture(); const access = f.access(), local = f.local();
    f.agents.get(access).session.header.agentPreset = 'standard';
    f.creates.length = 0;
    expect(await f.inbound('evt-blank')).toBe(access);
    expect(f.creates).toEqual([access]);
    expect(f.agents.get(access).session.header.agentPreset).toBe('pa24');
    expect([...f.agents.keys()].sort()).toEqual([access, local].sort());
    expect(await f.notices()).toEqual([]);
  });

  it('空白的本地会话被改成其他预设：点名一次改回原位，不另建、不通知（与修前相同）', async () => {
    const f = await fixture(); const access = f.access(), local = f.local();
    f.agents.get(local).session.header.agentPreset = 'standard';
    f.creates.length = 0;
    expect(await f.inbound('evt-local-blank')).toBe(access);
    expect(f.creates).toEqual([local]);
    expect(f.agents.get(local).session.header.agentPreset).toBe('pa24');
    expect(f.local()).toBe(local);
    expect([...f.agents.keys()].sort()).toEqual([access, local].sort());
    expect(await f.notices()).toEqual([]);
  });

  it('本地会话有过对话且被改成其他预设：不动它，另建本地会话并通知', async () => {
    const f = await fixture(); const access = f.access(), local = f.local();
    f.started(f.agents.get(local)); f.agents.get(local).session.header.agentPreset = 'standard';
    expect(await f.inbound('evt-local-started')).toBe(access);
    const fresh = f.local();
    expect(fresh).not.toBe(local);
    expect(f.agents.get(local).session.header.agentPreset).toBe('standard');
    expect(f.agents.get(fresh).session.header.agentPreset).toBe('pa24');
    expect((await f.state()).local_session_id).toBe(fresh);
    expect((await f.notices()).map(row => row.dedup_key)).toEqual([`notice:session-rebound:${fresh}`]);
  });

  it('宿主对点名交回另一个编号时按交回的收编：记录、通知，不留下空会话', async () => {
    const f = await fixture(); const access = f.access(), local = f.local();
    f.agents.get(access).session.header.agentPreset = 'standard';
    f.host.handBackAnother = true;
    const target = await f.inbound('evt-handed-back');
    expect(target).not.toBe(access);
    expect(f.agents.get(target).session.header.agentPreset).toBe('pa24');
    expect([...f.agents.keys()].sort()).toEqual([access, target, local].sort());
    expect((await f.state()).feishu_session_id).toBe(target);
    expect((await f.notices()).map(row => row.dedup_key)).toEqual([`notice:session-rebound:${target}`]);
  });

  it('没有预设名册的宿主报 agent-preset/conflict 时仍另建并通知', async () => {
    const f = await fixture(); const access = f.access(), local = f.local();
    f.agents.get(access).session.header.agentPreset = 'standard';
    f.host.roster = false;
    const target = await f.inbound('evt-conflict');
    expect(target).not.toBe(access);
    expect(f.agents.get(target).session.header.agentPreset).toBe('pa24');
    expect([...f.agents.keys()].sort()).toEqual([access, target, local].sort());
    expect((await f.notices()).map(row => row.dedup_key)).toEqual([`notice:session-rebound:${target}`]);
  });
});

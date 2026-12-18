import { randomUUID } from 'node:crypto';
import type { DshAgent, DshContext, ToolDefinition } from './host.js';
import type { HealthRepo } from './repo/health.js';
import { MCP_LOADER_TOOL, mcpToolPrefixOf, mcpToolWildcardOf } from './config.js';
import { mcpServerState } from './local-tool-access.js';
import { qwenBody } from './qwen-read-evidence.js';
import { hash } from './util.js';

const readers = {
  qwennote: { server: 'qwennote', reader: 'get_minutes_ai_summary', keys: ['minutes_id', 'minutesId'] },
  docs: { server: 'tencent-docs', reader: 'get_content', keys: ['file_id'] },
} as const;
type App = keyof typeof readers;
type Status = 'missing' | 'login' | 'unavailable' | 'disabled' | 'unmounted' | 'selection' | 'stale' | 'cancelled'
  | 'sessionRecovery' | 'sessionBlocked' | 'restored'
  | 'denied' | 'removed' | 'expired' | 'failed' | 'partial' | 'empty' | 'read' | 'preview';
type Receipt = { state: Status; title?: string; excerpt?: string; length?: number; checkedAt?: string; reference?: string; token?: string };
type Scope = {
  ctx: Pick<DshContext, 'get'>; binding: string; version: string; sessionId: string; owner: string;
  allowed: readonly string[]; active: readonly string[]; health: HealthRepo;
  current: (agent: DshAgent) => boolean;
};
interface Result {
  isError: boolean;
  error?: { code?: string; message?: string };
  content?: { type: string; text?: string }[];
  value?: { content?: { type: string; text?: string }[]; structuredContent?: unknown };
}
interface Tools {
  get(name: string, agent: DshAgent): ToolDefinition | undefined;
  execute(input: { agent: DshAgent; signal: AbortSignal; calls: { type: string; id: string; name: string; arguments: string }[] }):
    Promise<{ results: { callId: string; result: Result }[] }>;
}

export function sampleReference(app: App, value: unknown) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (app === 'docs') {
    const match = /^https:\/\/docs\.qq\.com\/doc\/([A-Za-z0-9_-]{1,256})\/?(?:[?#].*)?$/.exec(text);
    return match?.[1] ?? (/^[A-Za-z0-9_-]{1,256}$/.test(text) ? text : null);
  }
  return /^[A-Za-z0-9_.:@-]{1,256}$/.test(text) ? text : null;
}

function failure(reason: unknown): Receipt {
  const issue = String(reason ?? '').slice(0, 1024);
  if (/APPROVAL_CANCELLED|ABORTED|cancelled|取消/i.test(issue)) return { state: 'cancelled' };
  if (/expired|已过期|过期授权/i.test(issue)) return { state: 'expired' };
  if (/401|sign.in|log.in|unauthenticated|未登录/i.test(issue)) return { state: 'login' };
  if (/403|permission|denied|forbidden|APPROVAL_REJECTED|无权|拒绝/i.test(issue)) return { state: 'denied' };
  if (/404|document not found|removed|已删除|不存在/i.test(issue)) return { state: 'removed' };
  if (/MCP_SERVER_UNAVAILABLE|UNKNOWN_TOOL|APPROVAL_UNAVAILABLE/i.test(issue)) return { state: 'unavailable' };
  return { state: 'failed' };
}

function object(value: unknown): Record<string, any> | null {
  if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return null; } }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : null;
}

// Only a single canonical tool result for this object can supply an excerpt.
// Empty and incomplete reads are separate from a successful non-empty sample.
export function sampleReceipt(app: App, key: string, reference: string, result: Result): Receipt {
  if (result.isError !== false || result.error) {
    return failure([result.error?.code, result.error?.message, result.content?.[0]?.text].join(' '));
  }
  const value = result.value;
  const blocks = value?.content;
  const payload = object(value?.structuredContent ?? (blocks?.length === 1 && blocks[0]?.type === 'text' ? blocks[0].text : null));
  if (!payload) return { state: 'failed' };
  if (payload.error || payload.isError) return failure([payload.error?.code, payload.error?.message ?? payload.error].join(' '));
  if (payload.has_more || payload.hasMore || payload.truncated || payload.partial) return { state: 'partial' };
  if (app === 'docs' && (payload.file_id !== undefined && payload.file_id !== reference
    || Object.keys(payload).some(k => !['file_id', 'title', 'content', 'error', 'trace_id'].includes(k)))) return { state: 'failed' };
  const text = app === 'qwennote' ? qwenBody(payload, key, reference, 'minutes')?.text : payload.content;
  if (typeof text !== 'string') return { state: 'failed' };
  const heading = typeof payload.title === 'string' && payload.title.trim() || /^#\s+([^\r\n]+)/.exec(text)?.[1] || reference;
  const title = heading.slice(0, 120);
  if (!text.trim()) return { state: 'empty', title, length: 0 };
  const excerpt = Array.from(text.trim().slice(0, 360)).slice(0, 180).join('');
  return { state: 'read', title, excerpt, length: text.length };
}

function readerKey(tool: ToolDefinition, keys: readonly string[]) {
  const schema = tool.parameters;
  if (schema.type !== 'object' || !Array.isArray(schema.required) || schema.required.length !== 1) return null;
  const key = schema.required[0];
  return typeof key === 'string' && keys.includes(key) && object(schema.properties)?.[key]?.type === 'string' ? key : null;
}

async function invoke(tools: Tools, agent: DshAgent, name: string, args: Record<string, unknown>, signal: AbortSignal) {
  // The agent supplies its own restrictions, approval and guards. No model turn,
  // transcript injection, direct definition.execute or general MCP proxy.
  const id = randomUUID();
  const { results } = await tools.execute({ agent, signal, calls: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }] });
  if (results.length !== 1 || results[0]!.callId !== id) throw new Error('Unmatched result');
  return results[0]!.result;
}

const historyKey = (app: App, scope: Pick<Scope, 'owner' | 'sessionId' | 'version'>) =>
  'sample:' + app + ':' + hash(JSON.stringify([scope.owner, scope.sessionId, scope.version]));

export async function sampleHistory(health: HealthRepo, scope: Pick<Scope, 'owner' | 'sessionId' | 'version'>) {
  const previous = async (app: App) => {
    const row = await health.monitor(historyKey(app, scope));
    return row && ['read', 'empty'].includes(row.state) && typeof row.checkedAt === 'string'
      ? { state: row.state, checkedAt: row.checkedAt } : null;
  };
  return { qwennote: await previous('qwennote'), docs: await previous('docs') };
}

// DSH can repurpose an empty workspace session when its browser opens (#297).
// Only setup events are expected. In particular a queued input, message,
// subagent descriptor or unfinished turn rules out changing its preset.
const setupEvents = new Set(['session', 'session/title', 'agent-preset/selected', 'model/selection',
  'sandbox/mode', 'approval/policy', 'permission/preset']);
type Recovery = {
  ctx: DshContext; sessionId: string; directory: string; workspaceId: string;
  revision: number; owner: string; active: () => boolean; restored: () => boolean;
};

/** At most one short-lived confirmation per source. Keep only the server-side selection fingerprint. */
export class ApplicationSamples {
  private readonly pending = new Map<App, { token: string; key: string; expires: number; tool: ToolDefinition }>();
  private recovery?: { token: string; key: string; expires: number };

  async recover(input: Record<string, unknown>, scope: Recovery, agent: DshAgent, signal: AbortSignal): Promise<Receipt> {
    const { ctx, sessionId, workspaceId, directory } = scope, { app } = input;
    const stale = { state: 'stale' } as const, blocked = { state: 'sessionBlocked' } as const;
    if (app !== 'qwennote' && app !== 'docs') return { state: 'selection' };
    const restore = input.restore === true;
    if (!restore && (input.confirm || !sampleReference(app, input.reference))) return stale;
    const offer = this.recovery;
    if (restore && (input.confirm !== true || !offer || offer.token !== input.token || offer.expires <= Date.now())) return stale;
    this.recovery = undefined;
    this.pending.clear();
    const presets = ctx.agentPresets;
    if (!presets?.select || !ctx.sessionController.state) return blocked;
    try {
      const state = await ctx.sessionController.state({ sessionId }, signal);
      const workspace = ctx.workspaceRegistry.get(workspaceId);
      const session = ctx.sessions.get?.(sessionId);
      if (signal.aborted || !scope.active() || !session || session !== agent.session || agent.id !== sessionId ||
          session.id !== sessionId || session.header.cwd !== directory || session.header.parentSession ||
          session.header.origin === 'subagent' || session.header.isSeeded || workspace?.path !== directory || !workspace.sessionIds?.includes(sessionId) ||
          ctx.workspaceRegistry.archivedSessionIds?.includes(sessionId) !== false ||
          agent.status !== 'idle' || state.running || state.queue?.length !== 0) return blocked;
      const events = session.ownEvents();
      const choices = events.filter(row => row.type === 'agent-preset/selected').map(row => row.data.agentPreset);
      const preset = agent.ctx && presets.composedPreset(agent.ctx);
      // DSH session-store appends an empty end-seed marker on restart. A
      // marker carrying inherited history belongs to a different case.
      if (!preset || preset === 'pa24' || choices.at(-1) !== preset ||
          !(session.header.agentPreset === 'pa24' || choices.includes('pa24')) ||
          !events.every(row => setupEvents.has(row.type) ||
            row.type === 'session/end-seed' && Object.keys(row.data).length === 0)) return blocked;
      const key = hash(JSON.stringify([input.workspaceBinding, input.configVersion, sessionId, workspaceId,
        scope.owner, scope.revision, input.goalId, app, preset, events.length]));
      if (!restore) {
        this.recovery = { token: randomUUID(), key, expires: Date.now() + 120000 };
        return { state: 'sessionRecovery', token: this.recovery.token };
      }
      if (offer?.key !== key) return stale;
      // Unlike session/create, registry.select is locked by a started turn
      // and never creates, replaces or adopts a different session.
      const selected = await presets.select(agent, 'pa24');
      return selected === 'pa24' && scope.restored() && ctx.sessions.get?.(sessionId) === session
        ? { state: 'restored' } : blocked;
    } catch {
      return blocked;
    }
  }

  async check(input: Record<string, unknown>, scope: Scope, agent: DshAgent, signal: AbortSignal): Promise<Receipt> {
    const app = input.app;
    if (app !== 'qwennote' && app !== 'docs') return { state: 'selection' };
    if (input.cancel === true) {
      if (this.recovery?.token === input.token) this.recovery = undefined;
      if (this.pending.get(app)?.token === input.token) this.pending.delete(app);
      return { state: 'cancelled' };
    }
    const reference = sampleReference(app, input.reference);
    if (!reference) return { state: 'selection' };
    if (!scope.current(agent)) return { state: 'stale' };
    const { server, reader, keys } = readers[app];
    const prefix = mcpToolPrefixOf(server), name = prefix + reader, loaderName = prefix + MCP_LOADER_TOOL;
    const status = mcpServerState(scope.ctx as DshContext, server);
    const viaLoader = app === 'docs' && scope.active.includes(loaderName) && scope.allowed.includes(mcpToolWildcardOf(server));
    if (status === 'waiting-credentials' || status === 'waiting-authorization') return { state: 'login' };
    if (!status && (app === 'docs' || !scope.active.includes(name))) return { state: 'missing' };
    if (status && status !== 'connected') return { state: 'unavailable' };
    if (!scope.allowed.includes(name) && !scope.allowed.includes(mcpToolWildcardOf(server))) return { state: 'disabled' };
    if (!scope.active.includes(name) && !viaLoader) return { state: 'unmounted' };
    const tools = scope.ctx.get('tools') as Tools | undefined;
    const tool = tools?.get(name, agent);
    const candidate = tool ?? (viaLoader ? tools?.get(loaderName, agent) : undefined);
    if (!tools?.execute || !candidate || (tool && !readerKey(tool, keys))) return { state: 'unmounted' };
    const key = hash(JSON.stringify([scope.binding, scope.version, scope.sessionId, scope.owner, input.goalId, app, reference, candidate.parameters]));
    if (input.confirm !== true) {
      const token = randomUUID();
      this.pending.set(app, { token, key, expires: Date.now() + 120000, tool: candidate });
      return { state: 'preview', token, reference };
    }
    const proof = this.pending.get(app);
    if (!proof || proof.token !== input.token || proof.key !== key || proof.tool !== candidate || proof.expires <= Date.now()) return { state: 'stale' };
    this.pending.delete(app);
    const current = () => scope.current(agent) && !signal.aborted && mcpServerState(scope.ctx as DshContext, server) === status;
    try {
      if (!current()) return { state: 'stale' };
      if (!tool) {
        const loaded = await invoke(tools, agent, loaderName, { tools: [reader] }, signal);
        if (loaded.isError) return failure(loaded.error?.code);
      }
      const live = tools.get(name, agent);
      const property = live && readerKey(live, keys);
      if (!live || !property) return { state: 'unmounted' };
      if (!current() || tool && tool !== live) return { state: 'stale' };
      const response = await invoke(tools, agent, name, { [property]: reference }, signal);
      if (!current() || tools.get(name, agent) !== live) return { state: 'stale' };
      const receipt = sampleReceipt(app, property, reference, response);
      const checkedAt = new Date().toISOString();
      if (receipt.state === 'read' || receipt.state === 'empty') {
        await scope.health.saveMonitor(historyKey(app, scope), { state: receipt.state, checkedAt });
      }
      return current() ? { ...receipt, reference, checkedAt } : { state: 'stale' };
    } catch {
      return { state: signal.aborted ? 'cancelled' : 'failed' };
    }
  }
}

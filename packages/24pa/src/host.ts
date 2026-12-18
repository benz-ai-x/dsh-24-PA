// Minimal structural types for the dsh host services this plugin consumes.
// Signatures follow engines.dsh. The e2e suite boots the real Host through
// the official CLI, so drift fails loudly in tests instead of being papered
// over here.

import type ConnectorAccounts from '@deepseek-ai/dsh-client-ui-connector-account';
import type McpServerManager from '@deepseek-ai/dsh-mcp-manager';
import type { McpManagedServerStatus } from '@deepseek-ai/dsh-mcp-manager';
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess';

export type { SubprocessOutcome as SubprocessExitFacts } from '@deepseek-ai/dsh-subprocess';

export interface ContentBlock {
  type: string;
  text?: string;
  mediaType?: string;
  data?: string;
  [key: string]: unknown;
}

export interface SessionHeader {
  cwd?: string;
  parentSession?: { id: string } | string;
  delegationDepth?: number;
  agentPreset?: string;
  origin?: string;
  [key: string]: unknown;
}

export interface SessionEvent {
  type: string;
  time?: number;
  data: Record<string, any>;
}

export interface DshSession {
  id: string;
  header: SessionHeader;
  ownEvents(): SessionEvent[];
}

export interface RunInput { id: string; content: ContentBlock[]; source?: { kind?: string; rpcId?: string; name?: string; senderSessionId?: string }; [key: string]: unknown }

export interface DshAgent {
  id: string;
  session: DshSession;
  status: string;
  whenIdle?(): Promise<void>;
  ctx?: DshContext;
}

/** The host's agent registry, looked up by session id. */
export interface AgentRegistry {
  get?(id: string): DshAgent | undefined;
}

/** The host's `sessionTitle` service. Unlike the session controller it also
 *  names a subagent-owned session. */
export interface SessionTitleService {
  rename(session: DshSession, title: string): unknown;
}

export type McpServerState = McpManagedServerStatus['state'];
export type ConnectorAccountsService = Pick<ConnectorAccounts, 'register'>;
export type SubprocessService = Pick<SubprocessRuntime, 'spawn'>;

/** The profile this process runs, as the launcher provides it. */
export interface ProfileContextService {
  readonly installAnchor?: string;
  readonly name: string;
  /** The profile directory: packages installed into the profile resolve from its node_modules. */
  readonly dir: string;
}

export interface CreateSessionRequest {
  sessionId?: string;
  workspaceId?: string;
  cwd?: string;
  agentPreset?: string;
}

export interface PromptRequest {
  requestId: string;
  sessionId: string;
  mode: 'queue' | 'steer';
  content: ContentBlock[];
  clientTimeZone?: string;
}

export type AgentResolution = { agent: DshAgent } | { error: Error & { code?: string } };

export interface SubagentStartRequest {
  parent: DshAgent;
  prompt: ContentBlock[];
  maxDepth?: number;
  /** Per-child provider/model override; dsh merges it over the parent's options. */
  agentOptions?: { provider: string; model: string };
}

export interface ContinuableStartSpec extends SubagentStartRequest {
  provider: string;
  label: string;
  childId: string;
  signal: AbortSignal;
  /** 'parent' also notifies the Lead when the child completes. */
  delivery: 'parent' | 'caller';
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  output: { schema?: Record<string, unknown>; render?: (args: unknown, value: unknown) => unknown[] };
  execute: (args: any, exec: ToolRunContext) => Promise<unknown>;
  timeoutMs?: number;
}

export interface ToolRunContext {
  agent?: DshAgent;
  signal: AbortSignal;
  [key: string]: unknown;
}

/** A dsh 0.2.3-alpha.3 root tool registry: it receives registrations and inclusions, and answers the entries a viewing scope (an Agent, or omitted for the unscoped view) sees. */
export interface ToolRegistry {
  register(tool: ToolDefinition): () => void;
  include(registry: Pick<ToolRegistry, 'get' | 'getAll'>): () => void;
  get(name: string, scope?: unknown): ToolDefinition | undefined;
  getAll(scope?: unknown): readonly ToolDefinition[];
}

/** The blocking approval contract of the optional DSH user-questions service. */
export interface UserQuestions {
  ask(request: {
    agent: DshAgent;
    signal: AbortSignal;
    questions: { id: string; question: string; detail: string; options: { label: string }[];
      intent: { kind: 'approval'; approve: string; reject: string } }[];
  }): Promise<{ answers: { id: string; selected: string[]; custom?: string }[] }>;
}

export interface WorkspaceInfo {
  id: string;
  title: string;
  path: string;
  readonly sessionIds?: readonly string[];
}

/**
 * Host-native scheduling surface (moved from runtime in the round-3 review):
 * the contract digest-service consumes and the runtime adapts from the host
 * context — defined beside the other host interfaces so no module imports
 * runtime just for a type (the old circular seam).
 */
export interface NativeScheduleService {
  create(sessionId: string, request: Record<string, unknown>, signal?: AbortSignal): Promise<{ id: string; scheduledAt?: string } & Record<string, unknown>>;
  delete(request: { sessionId: string; id: string }): Promise<unknown>;
  catalog?(): Promise<Array<Record<string, unknown> & { id: string; sessionId: string; status: string; prompt: string }>>;
  update?(request: { sessionId: string; id: string; expected: Record<string, unknown>; change: Record<string, unknown>; title: string; prompt: string }): Promise<{ id: string; updated: boolean; record?: Record<string, unknown>; code?: string }>;
  history(request: { sessionId: string; id: string; limit: number; before?: string }): Promise<{ records?: unknown[] } & Record<string, unknown>>;
}

export interface FsTarget {
  path: string;
  [key: string]: unknown;
}

export interface FsWriteIntent {
  kind: string;
  version?: unknown;
}

export interface FsWritePolicy {
  mode: string;
  workspaceRoot?: string;
}

export interface SystemPromptSection {
  name: string;
  order: number;
  /** Static text, or a function re-evaluated at render time (e.g. reloadable workspace rules). */
  text: string | (() => string);
  /** Whether prompt variables are interpolated; false preserves literal text. */
  interpolate?: boolean;
}

export interface ConnectionFetchRoute {
  path: string;
  methods: readonly ('GET' | 'HEAD' | 'POST')[];
  requestBody: 'buffered' | 'streaming';
  fetch: (request: Request) => Promise<Response>;
}

export type Disposer = () => void | Promise<void>;

export interface DshContext {
  on(event: 'agent/pre-step', listener: (data: { agent: DshAgent; messages: RunInput[] },
    next: () => Promise<{ kind: 'reject' } | { kind: 'enter'; messages: RunInput[] }>) => Promise<{ kind: 'reject' } | { kind: 'enter'; messages: RunInput[] }>): () => void;
  on(event: 'session/event', listener: (session: DshSession, event: SessionEvent) => void): () => void;
  on(event: 'agent/created', listener: (data: { agent: DshAgent }) => void | Promise<void>): () => void;
  /** The host's event bus as far as the plugin tells it something (`Pa24Events`): `dispatch` gives the listeners of
   *  one event, each ready to be called with the event's arguments. */
  events: { dispatch(type: 'emit', args: unknown[]): ((...args: unknown[]) => unknown)[] };
  effect(factory: () => Disposer | void | Promise<void>): void;
  plugin(definition: any): { await(): Promise<void> } & Record<string, any>;
  reflect: { provide(name: string, value: unknown): void };
  sessionController: {
    create(request: CreateSessionRequest): Promise<{ sessionId: string }>;
    prompt(request: PromptRequest, signal?: AbortSignal): Promise<{ accepted: boolean } | { error: Error }>;
    resolveAgent(sessionId: string): Promise<AgentResolution>;
    rename(request: { sessionId: string; title: string }): Promise<unknown>;
    inspect(sessionId: string, signal?: AbortSignal): Promise<unknown>;
    state?(request: { sessionId: string }, signal: AbortSignal): Promise<{ running: boolean; queue: readonly { rpcId?: string }[] | null }>;
  };
  sessions: {
    flush(session: DshSession): Promise<boolean>;
    get?(id: string): DshSession | undefined;
  };
  subagents: {
    startActivation(spec: ContinuableStartSpec): Promise<unknown>;
    sendMessage(sender: DshAgent, targetId: string, content: ContentBlock[], options?: { signal?: AbortSignal }): Promise<unknown>;
    interrupt(targetSessionId: string, authority: { kind: 'user' }): void;
    rootOf(agent: DshAgent): DshAgent;
    drainDescendants(parents: readonly DshAgent[]): Promise<unknown>;
    /** Named-provider probe (F18): no result means the provider bundle is not installed. */
    getProvider?(name: string): unknown;
  };
  tools: {
    register(definition: ToolDefinition): () => void;
    restrict(filter: { allow?: string[]; deny?: string[] }): void;
    /** Public scoped guard and root registry; required by WeChat and business Worker admission. */
    guard?(check: (exec: { agent?: DshAgent; name: string }) => string | undefined): () => void;
    /** Root tool registry (dsh 0.2.3-alpha.3, replaces setExecutor): the host hands it each scope's registrations and reads the entries a scope sees; dispatch and logging stay with the host. */
    setRoot?(registry: ToolRegistry): () => void;
    /** Entries of the selected root as the viewing scope sees them, after restrictions (dsh 0.2.3-alpha.3, replaces schemas()); the unscoped view is the host plane where profile-level MCP tools mount (F18). Throws when no root is selected. */
    getAll?(scope?: unknown): ToolDefinition[];
  };
  systemPrompt: {
    section(section: SystemPromptSection): () => void;
  };
  fs: {
    resolve(path: string, options?: { cwd?: string; signal?: AbortSignal }): Promise<FsTarget>;
    stat(target: FsTarget): Promise<{ version?: unknown; [key: string]: unknown } | null>;
    readText(target: FsTarget, signal?: AbortSignal): Promise<string>;
    writeText(target: FsTarget, content: string, expected?: FsWriteIntent, signal?: AbortSignal, policy?: FsWritePolicy): Promise<unknown>;
  };
  workspaceRegistry: {
    create(path: string, title?: string): Promise<WorkspaceInfo>;
    list(): WorkspaceInfo[];
    get(id: string): WorkspaceInfo | undefined;
    readonly archivedSessionIds?: readonly string[];
  };
  agentPresets?: {
    composedPreset(ctx: DshContext): string | undefined;
    select?(agent: DshAgent, preset: string): Promise<string>;
  };
  connection: {
    fetch: { register(route: ConnectionFetchRoute): Promise<void> | void };
  };
  /** Runs the callback once each named service is available, and again whenever one changes; its scope ends with this plugin. */
  inject(deps: readonly string[], callback: (scope: DshContext) => void): unknown;
  /** The host's Plugins page account registry; a host that loads no web application has none. */
  connectorAccounts?: ConnectorAccountsService;
  /** The host's MCP manager (the web profile loads one): says of each server how its connection stands. */
  mcpManager?: Pick<McpServerManager, 'list'>;
  /** The host's subprocess service, which the plugin requires (#310): every CLI it runs starts through it. */
  subprocess: SubprocessService;
  get(service: string): any;
}

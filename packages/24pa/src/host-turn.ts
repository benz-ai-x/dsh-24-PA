import type { ContentBlock, PromptRequest, DshContext, DshSession, SessionEvent, SessionHeader } from './host.js';

export class ResumePromptRejected extends Error {}

/** DSH 0.3.0-alpha.1 rechecks the request receipt before reporting agent-busy.
 * Only classify a failure of prompt itself, never a later checkpoint error. */
export async function submitResumePrompt(host: DshContext, input: PromptRequest): Promise<void> {
  try {
    const receipt = await host.sessionController.prompt(input, new AbortController().signal);
    if ('error' in receipt) throw new ResumePromptRejected(receipt.error.message, { cause: receipt.error });
    if (!receipt.accepted) throw new ResumePromptRejected('宿主未接纳恢复输入。');
  } catch (error) {
    if (error && typeof error === 'object' && 'isDSHRemoteError' in error && error.isDSHRemoteError === true
      && 'code' in error && error.code === 'session/agent-busy') {
      throw new ResumePromptRejected('宿主忙，未接纳恢复输入。', { cause: error });
    }
    throw error;
  }
}

export function agentRelayBody(message: any, parentId: string): ContentBlock[] | null {
  if (message.source?.kind !== 'agent-message' || message.source.senderSessionId !== parentId || message.content.length < 1) return null;
  const prefix = message.content[0];
  if (prefix?.type !== 'text' || !/^Agent .+ sent a message: $/.test(prefix.text)) return null;
  return message.content.slice(1);
}

/** Whether a host message source may carry a delegated run's input. A follow-up
 *  was always an agent message relayed by the parent session. The first input
 *  was a user message through dsh 0.2.2-rc.5; since 0.2.3-alpha.1 the
 *  in-process subagent backend records it as an agent message from the parent
 *  session as well. Both forms stay accepted because sessions written before
 *  the upgrade keep the older one. */
export function isDelegatedInputSource(source: { kind?: string; senderSessionId?: string } | undefined, input: 'start' | 'followup', parentSessionId: string): boolean {
  if (source?.kind === 'agent-message') return source.senderSessionId === parentSessionId;
  return input === 'start' && source?.kind === 'user';
}

/** A message the host's context renderers emit into the queue (workspace instructions, runtime context). */
export function hostContext(message: { source?: { kind?: string } }): boolean {
  return ['agent-instructions', 'runtime-context'].includes(message.source?.kind ?? '');
}

/** Explicit cancellation is different from a crash or an authorization gate.
 * Keep queue cancellation by identity, allowing an atomic replacement or an
 * internal recovery move to retain the same original input. */
export function canceledInputIds(session: DshSession, recoveryInputId: (message: any) => string | null = () => null, preserveInputsOnParentAbort: boolean | ((turn: number) => boolean) = false): Set<string> {
  const canceled = new Set<string>(), explicitlyCanceled = new Set<string>();
  const recovering = new Set<string>(), queues = new Map<string, any[]>();
  let turn: number | undefined;
  for (const event of session.ownEvents()) {
    if (event.type === 'turn/start') { turn = event.data.turn; explicitlyCanceled.clear(); recovering.clear(); }
    if (event.type === 'agent/inbox/spliced') {
      const { target, start, removedCount = 0, inserted = [], outcome } = event.data;
      const queue = queues.get(target) ?? [], removed = queue.splice(start, removedCount, ...inserted);
      queues.set(target, queue);
      if (outcome !== 'canceled' && turn !== undefined) for (const message of removed) {
        const id = recoveryInputId(message); if (id) recovering.add(id);
      }
      if (outcome === 'canceled' && !inserted.length) for (const message of removed) if (!recovering.has(message.id)) {
        const id = recoveryInputId(message) ?? message.id;
        canceled.add(id); explicitlyCanceled.add(id);
      }
    }
    if (event.type === 'turn/end') {
      const reason = event.data.reason;
      const consumed = new Set([...consumedTurn(session, event.data.turn).messageIds, ...recovering]);
      const preserved = reason?.reason?.kind === 'disposed' || (reason?.reason?.kind === 'parent'
        && (typeof preserveInputsOnParentAbort === 'function' ? preserveInputsOnParentAbort(event.data.turn) : preserveInputsOnParentAbort));
      if (reason?.kind === 'aborted' && preserved) {
        for (const id of consumed) if (!explicitlyCanceled.has(id)) canceled.delete(id);
      } else if (reason?.kind === 'aborted' && ['user', 'parent', 'legacy'].includes(reason.reason?.kind)) {
        for (const id of consumed) canceled.add(id);
      }
      turn = undefined; recovering.clear(); explicitlyCanceled.clear();
    }
  }
  return canceled;
}

/** The host remembers even a request it has already taken. Reusing that id would acknowledge it
 * without starting a turn. A request still queued, on the other hand, needs only its reply tracking. */
export function leadRequests(session: DshSession): Map<string, 'queued' | 'taken' | 'canceled'> {
  const requests = new Map<string, 'queued' | 'taken' | 'canceled'>();
  const queues = new Map<string, any[]>();
  const remember = (message: any, state: 'queued' | 'taken' | 'canceled') => {
    const id = message.source?.rpcId;
    if (typeof id === 'string') requests.set(id, state);
  };
  for (const event of session.ownEvents()) {
    if (event.type === 'user/message') remember(event.data, 'taken');
    if (event.type !== 'agent/inbox/spliced') continue;
    const { target, start, removedCount = 0, inserted = [], outcome } = event.data;
    const queue = queues.get(target) ?? [];
    const removed = queue.splice(start, removedCount, ...inserted);
    for (const message of removed) remember(message, outcome === 'canceled' ? 'canceled' : 'taken');
    queues.set(target, queue);
  }
  for (const queue of queues.values()) for (const message of queue) remember(message, 'queued');
  return requests;
}

/** What a turn said in answer to each input it took, by the input's request id. The host keeps a turn open for
 *  an input queued before the turn ends: after the model has answered the owner, a subagent's settlement notice
 *  may follow in the same turn, and the model answers that too. A message is answered by what was said last
 *  before another input followed a finished answer — words without a tool call. An input that came before any
 *  answer is answered with what came before it. What was left unanswered gets the turn's last words. */
export function turnAnswers(session: DshSession, turn: number, lastWords?: string): Map<string, string> {
  const answers = new Map<string, string>();
  let open = false, waiting: string[] = [], said: string | null = null;
  for (const event of session.ownEvents()) {
    if (event.type === 'turn/start') { open = event.data.turn === turn; waiting = []; said = null; continue; }
    if (!open) continue;
    if (event.type === 'turn/end') break;
    if (event.type === 'user/message') {
      if (said !== null) { for (const id of waiting) answers.set(id, said); waiting = []; said = null; }
      const requestId = event.data?.source?.rpcId;
      if (typeof requestId === 'string') waiting.push(requestId);
    }
    if (event.type === 'assistant/message' && event.data.turn === turn && !event.data.interrupted) {
      const content: readonly { type?: string; text?: unknown }[] = event.data.message?.content ?? [];
      const text = content.filter(block => block.type === 'text').map(block => String(block.text ?? '')).join('\n').trim();
      if (text && !content.some(block => block.type === 'tool-call')) said = text;
    }
  }
  // A failed final step has no answer. Preserve only replies already separated by a later input.
  if (lastWords !== undefined) for (const id of waiting) answers.set(id, lastWords);
  return answers;
}

/** What the host kept of one session, read as whoever cannot see it live reads it (#351): the live session's
 *  events once its writer confirmed them in the store, else what the store holds. Null when the store has no
 *  such session. A store that cannot be read at all is an error, not an absent session. */
export async function readHostSession(ctx: DshContext, sessionId: string): Promise<DshSession | null> {
  const live = ctx.sessions.get?.(sessionId);
  if (live) {
    try {
      if (!await ctx.sessions.flush(live)) throw new Error('宿主尚未确认持久化运行证据。');
      const events = live.ownEvents().slice();
      return { id: live.id, header: live.header, ownEvents: () => events };
    } catch (error) {
      // Closing a write handle drains it, even while the session stays live. Only a retired session falls back to the store.
      const closed = error instanceof Error && error.name === 'SessionHandleClosedError';
      const retired = error instanceof Error && ctx.sessions.get?.(sessionId) !== live
        && error.message === `session "${sessionId}" is not live in this store`;
      if (!closed && !retired) throw error;
    }
  }
  const store = ctx.get('sessionPersistence') as { open(id: string, mode: 'read'): Promise<{ header: SessionHeader & { id: string }; inheritedEventCount: number; read(start: number): Promise<{ events: SessionEvent[] }>; close(): Promise<void> }> } | null;
  if (!store?.open) throw new Error('宿主未提供可核验的持久会话历史。');
  let handle: Awaited<ReturnType<typeof store.open>> | undefined;
  try {
    handle = await store.open(sessionId, 'read');
    const { events } = await handle.read(0), own = events.slice(handle.inheritedEventCount);
    return { id: handle.header.id, header: handle.header, ownEvents: () => own };
  } catch (error) { if ((error as Error).name === 'SessionPersistenceNotFoundError') return null; throw error; }
  finally { await handle?.close(); }
}

/** A claimed inbox item can be rejected before it reaches the model history. */
export function turnHasModelInput(session: DshSession, turn: number): boolean {
  let open: number | undefined;
  for (const event of session.ownEvents()) {
    if (event.type === 'turn/start') open = event.data.turn;
    if (open === turn && (event.type === 'user/message' || event.type === 'assistant/attempt' || event.type === 'assistant/message')) return true;
    if (event.type === 'turn/end') open = undefined;
  }
  return false;
}

/** The installed host records queue acceptance separately from consumption.
 * Replay its splices so even a pre-step rejection is tied to the input it took;
 * user/message is additional evidence for injected/steered model-visible input. */
export function consumedTurn(session: DshSession, turn: number): { messageIds: Set<string>; requestIds: Set<string> } {
  const messageIds = new Set<string>(), requestIds = new Set<string>();
  visitInputs(session, { consumed(open, message) {
    if (open !== turn) return;
    if (typeof message?.id === 'string') messageIds.add(message.id);
    if (typeof message?.source?.rpcId === 'string') requestIds.add(message.source.rpcId);
  }, through: turn });
  return { messageIds, requestIds };
}

// All admitted inputs identify the request. Only actual consumption (even
// before cancellation or a crash) determines which turn took it.
export function requestHistory(session: DshSession, requestId: string) {
  const turns = new Set<number>(), ids = new Set<string>();
  let missingId = false;
  const matches = (message: any) => message?.source?.kind === 'user' && message.source.rpcId === requestId;
  const queues = visitInputs(session, {
    admitted(message) {
      if (!matches(message)) return;
      if (typeof message.id === 'string' && message.id.trim()) ids.add(message.id);
      else missingId = true;
    },
    consumed(turn, message) { if (matches(message)) turns.add(turn); },
  });
  return { turns, ids, missingId, queued: [...queues.values()].some(queue => queue.some(matches)) };
}

function visitInputs(session: DshSession, visitor: {
  admitted?(message: any): void;
  consumed(turn: number, message: any): void;
  through?: number;
}) {
  const queues = new Map<string, any[]>();
  let open: number | undefined;
  const consume = (message: any) => { if (open !== undefined) visitor.consumed(open, message); };
  for (const event of session.ownEvents()) {
    if (event.type === 'turn/start') open = event.data.turn;
    if (event.type === 'agent/inbox/spliced') {
      const { target, start, removedCount = 0, inserted = [], outcome } = event.data;
      const queue = queues.get(target) ?? [];
      const removed = queue.splice(start, removedCount, ...inserted);
      queues.set(target, queue);
      if (visitor.admitted) inserted.forEach(visitor.admitted);
      if (outcome !== 'canceled' && !inserted.length) removed.forEach(consume);
    }
    if (event.type === 'user/message') { visitor.admitted?.(event.data); consume(event.data); }
    if (event.type === 'turn/end') {
      if (visitor.through !== undefined && event.data.turn === visitor.through) break;
      open = undefined;
    }
  }
  return queues;
}

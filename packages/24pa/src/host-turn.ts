import type { ContentBlock, DshSession } from './host.js';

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

/** What a turn said in answer to each input it took, by the input's request id. The host keeps a turn open for
 *  an input queued before the turn ends: after the model has answered the owner, a subagent's settlement notice
 *  may follow in the same turn, and the model answers that too. A message is answered by what was said last
 *  before another input followed a finished answer — words without a tool call. An input that came before any
 *  answer is answered with what came before it. What was left unanswered gets the turn's last words. */
export function turnAnswers(session: DshSession, turn: number, lastWords: string): Map<string, string> {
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
  for (const id of waiting) answers.set(id, lastWords);
  return answers;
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
  const queues = new Map<string, any[]>();
  let open: number | undefined;
  const consume = (message: any) => {
    if (open !== turn) return;
    if (typeof message?.id === 'string') messageIds.add(message.id);
    if (typeof message?.source?.rpcId === 'string') requestIds.add(message.source.rpcId);
  };
  for (const event of session.ownEvents()) {
    if (event.type === 'turn/start') open = event.data.turn;
    if (event.type === 'agent/inbox/spliced') {
      const { target, start, removedCount = 0, inserted = [], outcome } = event.data;
      const queue = queues.get(target) ?? [];
      const removed = queue.splice(start, removedCount, ...inserted);
      queues.set(target, queue);
      if (outcome !== 'canceled' && !inserted.length) removed.forEach(consume);
    }
    if (event.type === 'user/message') consume(event.data);
    if (event.type === 'turn/end') {
      if (event.data.turn === turn) break;
      open = undefined;
    }
  }
  return { messageIds, requestIds };
}

import type { DshSession } from './host.js';
import { canceledInputIds, requestHistory } from './host-turn.js';

/** Captured by trusted admission code, never accepted from model arguments. */
export interface WorkOwnerInput {
  kind: 'session' | 'panel' | 'feishu' | 'weixin';
  remoteIdentity?: import('./weixin-protocol.js').WeixinIdentity;
  sourceId: string;
  /** Inbox event ID -> consumed Host message ID, captured before delegation.
   * Older persisted inputs have only sourceId and remain readable. */
  inboxInputs?: Record<string, string>;
  turn?: number;
  /** Trusted runtime identity at admission; never supplied by model arguments. */
  authority?: string;
  messages: { id: string; text: string }[];
}

/** Only owner messages consumed in this open turn establish a delegation's
 * authority. Queued, canceled, historical and background inputs do not. */
export function captureWorkOwnerInput(session: DshSession): WorkOwnerInput | null {
  let turn: number | undefined;
  let messages: WorkOwnerInput['messages'] = [];
  let background = false;
  const canceled = canceledInputIds(session);
  for (const event of session.ownEvents()) {
    if (event.type === 'turn/start') { turn = event.data.turn; messages = []; background = false; }
    if (event.type === 'turn/end') { turn = undefined; messages = []; }
    if (turn === undefined || event.type !== 'user/message') continue;
    const message = event.data;
    if (message.source?.kind === 'schedule') background = true;
    if (message.source?.kind !== 'user' || typeof message.id !== 'string' || canceled.has(message.id)) continue;
    const text = (message.content ?? []).filter((block: { type: string }) => block.type === 'text')
      .map((block: { text?: string }) => block.text ?? '').join('\n').trim();
    if (text) messages.push({ id: message.id, text });
  }
  return turn !== undefined && messages.length && !background ? { kind: 'session', sourceId: session.id, turn, messages } : null;
}

/** DSH records a principal only for non-owner callers. Use the consumed
 * message for desktop attribution and keep transport details out of durable
 * WorkOwnerInput, worker prompts and tool arguments. */
export function captureDesktopMessage(session: DshSession, proof: WorkOwnerInput | null, sessionId = session.id) {
  const message = proof?.messages[0];
  const events = session.ownEvents();
  const event = events.findLast(e => e.type === 'user/message' && e.data.id === message?.id);
  const source = event?.data.source;
  if (!proof || !message || proof.messages.length !== 1 || proof.kind !== 'session' || proof.sourceId !== session.id || session.id !== sessionId
    || proof.turn === undefined || !event || source?.kind !== 'user' || source.principal !== undefined)
    throw new Error('请在当前电脑端会话单独说出要处理的事。');
  const { rpcId, clientTimeZone } = source;
  const content = event.data.content;
  // Only the panel's exact single text block can claim a preview. Native
  // messages without that evidence still have their own independent entry.
  if (typeof rpcId !== 'string' || !rpcId || typeof clientTimeZone !== 'string'
    || content?.length !== 1 || content[0].type !== 'text' || content[0].text !== message.text) return message;
  const history = requestHistory(session, rpcId);
  if (history.queued || history.missingId || history.ids.size !== 1 || !history.ids.has(message.id)
    || history.turns.size !== 1 || !history.turns.has(proof.turn)) return message;
  const queued = events.find(e => e.type === 'agent/inbox/spliced'
    && e.data.inserted?.some((m: { id:string }) => m.id === message.id));
  return { ...message, rpcId, clientTimeZone, receivedAt:(queued ?? event).time };
}

export function workOwnerInputPrompt(input?: WorkOwnerInput | null): string {
  return input ? `本次主人原始输入（确认依据须逐字引用完整消息；委派文字不替代本人授权）：\n${JSON.stringify(input.messages)}`
    : '本次没有可核验的主人输入；可提出建议，不能确认近期重点、工作时段或采纳安排。';
}

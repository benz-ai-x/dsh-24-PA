import type { InboxRow } from './repo/inbox.js';
import type { OutboxRow } from './repo/outbox.js';
import type { Repos } from './repo.js';
import { matchesWeixinDelivery, sameWeixinIdentity, weixinIdentity, type WeixinIdentity } from './weixin-binding.js';
import type { WeixinEnvelope } from './weixin-protocol.js';

/** Only classify a whole message as seen when every part has owner evidence. */
export function acceptedMessageState(rows: OutboxRow[], reviewed?: ReadonlySet<OutboxRow['id']>) {
  return rows.length && rows.every(row => row.acceptance?.basis === 'owner_visible' || reviewed?.has(row.id)) ? 'owner' : 'accepted';
}

export function isWeixinConnectionQuestion(input: Pick<WeixinEnvelope, 'text'> & Partial<Pick<WeixinEnvelope, 'replyTo'>>) {
  return !input.replyTo && /^(?:微信)?(?:连(?:接)?(?:上|好|通)(?:了)?[吗没]|连接正常吗|(?:你)?能收到(?:我(?:的)?)?消息吗)[?？!！。]*$/u.test(input.text.trim());
}

export type MessageProof = { state: 'no_activity' | 'unverified' | 'pending' | 'unknown' | 'fault' | 'accepted' | 'owner' | 'stale';
  receivedAt?: string; checkedAt?: string };

/** A current channel or an unrelated notification is insufficient. Pair a
 * specific accepted input and its reply without exposing either message. */
export function messageProof(inbox: InboxRow | null, rows: OutboxRow[], target: WeixinIdentity | string, now = Date.now()): MessageProof {
  const channel = typeof target === 'string' ? 'feishu' : 'weixin';
  const missing: MessageProof = { state:'no_activity' };
  if (!inbox || inbox.source !== channel || inbox.status === 'rejected') return missing;
  if (typeof target !== 'string' && (inbox.binding_generation !== target.generation || !inbox.payload?.nativeId ||
      !sameWeixinIdentity(inbox.payload, target))) return missing;
  if (typeof target === 'string' && inbox.payload?.senderOpenId !== target) return missing;
  const receivedAt = new Date(inbox.created_at).toISOString();
  const age = now - Date.parse(receivedAt);
  if (age > 86_400_000 || age < -60_000) return { state:'stale', receivedAt };
  const replies = rows.filter(row => row.channel === channel && row.association?.inboxEventId === inbox.event_id &&
    (typeof target === 'string' ? row.target === target : matchesWeixinDelivery(row, target)));
  if (!replies.length) return { state:'unverified', receivedAt };
  if (replies.some(row => row.status === 'unknown')) return { state:'unknown', receivedAt };
  if (replies.some(row => ['pending','sending'].includes(row.status))) return { state:'pending', receivedAt };
  if (replies.some(row => row.status !== 'sent')) return { state:'fault', receivedAt };
  const checkedAt = replies.at(-1)?.sent_at?.toISOString();
  if (replies.some(row => {
    if (channel === 'feishu') return !row.message_id;
    const receipt = row.acceptance;
    return !receipt || !(receipt.basis === 'owner_visible' || (receipt.basis === 'explicit_zero' && receipt.ret === 0 ||
      receipt.basis === 'native_message_id' && row.message_id) && receipt.http && receipt.http >= 200 && receipt.http < 300);
  })) return { state:'unknown', receivedAt };
  return { state:acceptedMessageState(replies), receivedAt, checkedAt };
}

/** Both the access report and the binding panel read the same original reply evidence. */
export async function weixinReplyProof(repos: Repos<'inbox' | 'outbox'>, binding: Parameters<typeof weixinIdentity>[0], exclude?: string) {
  const original = await repos.inbox.latestWeixinMessage(binding.generation, exclude);
  return original ? messageProof(original, await repos.outbox.messageReplies(original.event_id), weixinIdentity(binding)) : null;
}

export function weixinConnectionAnswer(previous: MessageProof | null) {
  const prior = previous?.state === 'accepted' ? '平台已接收这次绑定下上一条消息的回复，不能据此判断你是否已读。'
    : previous?.state === 'owner' ? '你已在电脑端确认看到了上次回复。'
    : previous?.state === 'unknown' ? '上次回复还要核对原回执，暂不重发。'
    : '此前的回复尚未核验。';
  return '已收到你从当前绑定的微信发来的这条私聊。' + prior +
    '这条回复发出前还没有本次平台回执。日程、待办等权限需单独核验。';
}

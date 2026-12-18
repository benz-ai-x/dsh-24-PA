import type { DeliveryAssociation, NewOutbox } from './repo/outbox.js';
import { hash } from './util.js';

/** The fixed identity of a WeChat binding, including its generation and original native session. */
export interface WeixinIdentity { accountId: string; ownerId: string; generation: string; sessionId: string }

export function weixinIdentity(row: { generation: string; account_id: string; owner_id: string; session_id: string }): WeixinIdentity {
  return { generation: row.generation, accountId: row.account_id, ownerId: row.owner_id, sessionId: row.session_id };
}

export const sameWeixinIdentity = (a: WeixinIdentity, b: WeixinIdentity): boolean =>
  a.accountId === b.accountId && a.ownerId === b.ownerId && a.generation === b.generation && a.sessionId === b.sessionId;

export const weixinNativeId = (value: unknown): string | null => typeof value === 'string' && /^[1-9]\d*$/.test(value) ? value : null;

/** Durable lookup of one native message inside its original binding. */
export const weixinEventId = (identity: WeixinIdentity, nativeId: string) =>
  `weixin-${hash(JSON.stringify([identity.accountId, identity.generation, 'message', nativeId, null]))}`;

export function matchesWeixinDelivery(row: { channel: string; target: string; binding_generation?: string | null; delivery_target?: WeixinIdentity | null },
  identity: WeixinIdentity): boolean {
  return row.channel === 'weixin' && row.target === identity.ownerId && row.binding_generation === identity.generation
    && !!row.delivery_target && sameWeixinIdentity(row.delivery_target, identity);
}



/** The published WeChat client splits each text segment at 4000 UTF-16 code units. */
export function splitWeixinText(text: string, limit = 4000): string[] {
  if (!Number.isInteger(limit) || limit < 2) throw new Error('微信分段上限无效。');
  const chunks: string[] = []; let chunk = '';
  for (const char of text) {
    if (chunk.length + char.length > limit) { chunks.push(chunk); chunk = ''; }
    chunk += char;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

export function weixinTextDelivery(key: string, target: WeixinIdentity, association: DeliveryAssociation, text: string): NewOutbox[] {
  return splitWeixinText(text).map((part, index) => ({ dedupKey: `${key}:segment:${index}`, channel: 'weixin', target: target.ownerId,
    kind: 'text', content: { text: part }, deliveryTarget: target, association, segmentGroup: key, segmentIndex: index }));
}

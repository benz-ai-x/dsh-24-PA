import type { OutboxRow } from './repo/outbox.js';
import type { PlanDelivery } from './repo/plan-result.js';
import { matchesWeixinDelivery, type WeixinIdentity } from './weixin-binding.js';

export function matchesPlanWeixinAssociation(row: OutboxRow, planId: string, runId: string, noticeId: string): boolean {
  const association = row.association;
  return association?.planId === planId && association.skillRunId === runId && association.noticeId === noticeId
    && !association.workItemId && !association.workerRunId && !association.inboxEventId;
}

export function matchesPlanWeixinOriginal(row: OutboxRow, identity: WeixinIdentity, planId: string, runId: string, noticeId: string): boolean {
  return row.segment_group === noticeId && matchesWeixinDelivery(row, identity) && matchesPlanWeixinAssociation(row, planId, runId, noticeId);
}

/** #315: the Feishu row that stands in for a WeChat plan result the platform did not take. */
export const FALLBACK_NOTE = '微信未能送达，改由飞书送达';
export const FALLBACK_NOTE_FROM = (index: number): string => `第 ${index + 1} 段起微信未能送达，改由飞书送达`;
export const FALLBACK_MINIMUM_MS = 300_000;
export const FALLBACK_HORIZON_MS = 86_400_000;

/** The key of the Feishu row standing in for one WeChat row: one at most per segment. */
export const fallbackKey = (noticeId: string, index: number): string => `${noticeId}:text:segment:${index}:fallback-feishu`;
export const fallbackGroup = (noticeId: string): string => `${noticeId}:fallback`;

/** Whether a WeChat plan row definitely did not reach the platform. The platform was either never asked
 * (the target could not be verified) or refused three times; either way there is no receipt to honour.
 * This is the in-memory form of the SQL predicate `REDIRECTABLE` in repo/plan-result.ts, which selects the
 * rows and this re-checks under lock: the two must admit the same rows. */
export function undelivered(row: Pick<OutboxRow, 'channel' | 'status' | 'attempts' | 'message_id' | 'acceptance'>): boolean {
  return row.channel === 'weixin' && !row.message_id && !row.acceptance
    && (row.status === 'limited' || (row.status === 'failed' && row.attempts >= 3));
}

// Only fixed explanations leave the ledger. Never copy a transport error,
// credential or the owner's private review notes to the alternative channel.
const explanations = {
  limited: '原微信投递受限，无法发出。',
  failed: '微信连续三次发送失败，均未送达。',
  owner: '原微信投递尚未送达，已按你的选择改投。',
} as const;
export type FallbackCause = keyof typeof explanations;

/** The text of the Feishu row standing in for `original`. Only the lowest redirected segment of a notice
 * carries the note, and the note says whether that segment was the whole result. */
export function fallbackText(original: Pick<OutboxRow, 'content' | 'segment_index'>, firstIndex: number, cause?: FallbackCause): string {
  const text = String(original.content?.text ?? '');
  if (original.segment_index !== firstIndex) return text;
  const note = firstIndex === 0 ? FALLBACK_NOTE : FALLBACK_NOTE_FROM(firstIndex);
  return `${note}\n${cause ? explanations[cause] + '\n' : ''}${text}`;
}

/** A Feishu row is a valid stand-in only while its WeChat row says so and nothing was edited in between. */
export function matchesStandIn(fallback: { content: { text?: unknown } | null | undefined; segment_index?: number; channel: string; kind: string },
  original: Pick<OutboxRow, 'content' | 'segment_index' | 'status' | 'channel'>, firstIndex: number, cause?: FallbackCause): boolean {
  return fallback.channel === 'feishu' && fallback.kind === 'text' && original.channel === 'weixin' && original.status === 'redirected'
    && fallback.segment_index === original.segment_index && String(fallback.content?.text ?? '') === fallbackText(original, firstIndex, cause);
}

export type PlanDeliveryRow = PlanDelivery & { outbox: OutboxRow };

/** The rows that decide a notice's status: each WeChat row that was redirected is replaced by the Feishu row
 * standing in for it. A redirected row without its stand-in counts as failed, never as silent success. */
export function standingRows(rows: PlanDeliveryRow[]): OutboxRow[] {
  const standIns = new Map(rows.filter(row => row.fallback_for_outbox_id != null)
    .map(row => [Number(row.fallback_for_outbox_id), row.outbox] as const));
  return rows.filter(row => row.fallback_for_outbox_id == null).map(row => row.outbox.status !== 'redirected' ? row.outbox
    : standIns.get(Number(row.outbox_id)) ?? { ...row.outbox, status: 'failed', last_error: '回退到飞书的记录缺失，请核对原始账本。' });
}

import { isDeepStrictEqual } from 'node:util';
import { checkWeixinEntry } from './ontology-worker.js';
import type { Repos } from './repo/index.js';
import type { OutboxRow } from './repo/outbox.js';
import type { TriggerEventRow } from './repo/trigger-event.js';
import { weixinEventId } from './repo/weixin.js';
import type { WorkItemRow } from './repo/work.js';
import type { WorkMandate } from './repo/work-mandate.js';
import { splitWeixinText, weixinNativeId, type WeixinIdentity } from './weixin-protocol.js';

/** Only explicit work numbers in the owner's current text. An item number
 * in a task list or a platform message number is not a work number. */
export const weixinWorkIds = (text: string) => [...new Set(text.match(/(?<![A-Za-z0-9_-])pa24-work-[A-Za-z0-9_-]+/gu))];

export const isWeixinStopCommand = (text: string) => /^(?:请)?(?:停止|停下|终止)(?:交办|事项)?\s*[:：]?\s*pa24-work-[a-zA-Z0-9_-]+[。!！]?$/u.test(text.trim());

export function weixinRevocationTarget(text: string): string | undefined {
  const [id, ...others] = weixinWorkIds(text);
  if (!id || others.length) return;
  const command = text.replace(id, '#').replace(/\s+/gu, '');
  return /^(?:请)?撤回(?:授权#|#(?:的)?授权)[。！!]?$/u.test(command) ? id : undefined;
}

type InterpretNumberedReply = (system: string, input: string) => Promise<string>;

const NUMBERED_REPLY_INTENT = 'PA24_WEIXIN_NUMBERED_REPLY_V1. Return JSON with kind (supplement or ordinary) and quote (the complete message). Choose supplement only when the owner adds to, corrects or explicitly continues the exact work item identified by workId. Choose ordinary for independent requests, progress or status questions, control requests, mentions, quoted speech or ambiguity. Do not invent a work ID or authorize any action.';

export async function numberedReplyIntent(interpret: InterpretNumberedReply, message: string,
  work: Pick<WorkItemRow, 'id' | 'title' | 'role'>): Promise<'supplement' | 'ordinary' | 'unconfirmed'> {
  try {
    const value = JSON.parse(await interpret(NUMBERED_REPLY_INTENT, JSON.stringify({ message, workId: work.id, title: work.title, role: work.role })));
    if (value?.quote === message && (value.kind === 'supplement' || value.kind === 'ordinary')) return value.kind;
  } catch { /* Missing, interrupted or invalid model output cannot select an item. */ }
  return 'unconfirmed';
}

export class WeixinReference {
  constructor(private readonly repos: Repos, private readonly workspaceId: string, readonly identity: WeixinIdentity) {}

  private async trigger(eventId: string) {
    const trigger = await this.repos.triggerEvents.byOrigin('weixin', eventId);
    if (!trigger) return null;
    const target = await checkWeixinEntry(this.repos, this.workspaceId, this.identity.sessionId, trigger).catch(() => null);
    return isDeepStrictEqual(target, this.identity) ? trigger : null;
  }

  async owns(item: WorkItemRow, triggerId: string, mandate: WorkMandate) {
    const { generation, sessionId } = this.identity;
    if (item.origin !== 'weixin' || item.parent_session_id !== sessionId || item.delivery !== 'weixin'
      || !isDeepStrictEqual(item.delivery_target, this.identity) || item.owner_input?.kind !== 'weixin'
      || !isDeepStrictEqual(item.owner_input.remoteIdentity, this.identity)) return false;
    const trigger = await this.trigger(item.owner_input.sourceId);
    return trigger?.id === triggerId && mandate.source?.kind === 'weixin' && mandate.source.generation === generation
      && mandate.source.sessionId === sessionId && mandate.source.identityKey === trigger.source_identity
      && mandate.delivery?.identityKey === trigger.source_identity && mandate.delivery.generation === generation
      && isDeepStrictEqual(mandate.delivery.target, this.identity);
  }

  /** A quote has no direction bit. An incoming and an outgoing record with
   * the same number are ambiguous, even when one is still being processed. */
  async message(messageId: string) {
    if (!weixinNativeId(messageId)) return null;
    const { accountId, generation, sessionId } = this.identity;
    const { messageRoutes, inbox, routingReceipts } = this.repos;
    const eventId = weixinEventId(this.identity, messageId);
    const incoming = await inbox.get(eventId);
    const sent = await messageRoutes.weixinDeliveries(generation, messageId);
    const route = await messageRoutes.lookupRemote('weixin', accountId, generation, messageId);
    if (incoming) {
      if (route || sent.length || !['admitted', 'delivered'].includes(incoming.status)) return null;
      const trigger = await this.trigger(eventId);
      return trigger?.origin_message_id === messageId ? { kind: 'own' as const, trigger } : null;
    }

    const row = sent[0];
    if (!route || sent.length !== 1 || !row || !route.inboxEventId || !isDeepStrictEqual(row.association, route)) return null;
    const trigger = await this.trigger(route.inboxEventId);
    if (!trigger) return null;
    if (route.workItemId) return this.result(row, trigger);

    const delivery = await this.delivery(row);
    if (!delivery || !isDeepStrictEqual(route, { inboxEventId: trigger.origin_event_id })) return null;
    const { group, text, firstMessage } = delivery;
    if (group === `clarify:${trigger.origin_event_id}`) {
      const parent = (await inbox.get(trigger.origin_event_id))?.payload?.replyTo;
      return weixinNativeId(parent) ? { kind: 'question' as const, trigger, parent: String(parent), text } : null;
    }
    if (!firstMessage) return null;
    const receipt = await routingReceipts.deliveredTo('weixin', firstMessage, trigger.source_identity, generation);
    if (receipt?.outbox_key !== group || receipt.trigger_id !== trigger.id || receipt.inbox_event_id !== trigger.origin_event_id
      || receipt.lead_session_id !== sessionId || !receipt.text) return null;
    return { kind: 'receipt' as const, receipt, text };
  }

  /** No native quote: use only the single completed list or operation
   * delivered for the exact work number the owner gave. Never use the latest. */
  async numberedResult(workId: string) {
    const row = await this.repos.workerRuns.numberedTodoResult(workId);
    if (!row?.association?.inboxEventId || row.association.workItemId !== workId) return null;
    const trigger = await this.trigger(row.association.inboxEventId);
    return trigger && this.result(row, trigger);
  }

  private async result(row: OutboxRow, trigger: TriggerEventRow) {
    const { workItemId, workerRunId } = row.association ?? {};
    if (!workItemId || !workerRunId || !isDeepStrictEqual(row.association, {
      workItemId, workerRunId, inboxEventId: trigger.origin_event_id,
    })) return null;
    const delivery = await this.delivery(row);
    if (!delivery) return null;
    // worker_run.outbox_key is the first segment, even if a later one was quoted.
    const run = await this.repos.workerRuns.deliveredResult(workItemId, delivery.key);
    if (run?.id !== workerRunId || run.snapshot?.workspaceId !== this.workspaceId || run.snapshot.origin !== 'weixin'
      || run.snapshot.parentSessionId !== this.identity.sessionId || run.snapshot.delivery !== 'weixin') return null;
    const ref = run.result_ref as { docUrl?: string; operationId?: string } | null;
    const source = ref?.docUrl ? `\n出处：${ref.docUrl}\n操作编号：${ref.operationId}` : '';
    if (!run.result || delivery.text !== `「${run.snapshot.title}」已完成：\n${run.result}${source}`) return null;
    const inputs = await this.repos.workerRuns.inputs(run.id);
    if (!inputs.some(({ scope }) => scope?.ownerInput?.kind === 'weixin' && scope.ownerInput.sourceId === trigger.origin_event_id
      && scope.workspaceId === this.workspaceId && scope.parentSessionId === this.identity.sessionId
      && isDeepStrictEqual(scope.ownerInput.remoteIdentity, this.identity))) return null;
    return { kind: 'result' as const, workItemId, run, text: delivery.text };
  }

  private async delivery(row: OutboxRow) {
    const group = row.segment_group;
    if (!group) return null;
    const parts = await this.repos.messageRoutes.segments(group);
    if (!parts.length || !parts.some(part => part.id === row.id)) return null;
    if (parts.some(part => typeof part.content?.text !== 'string')) return null;
    const text = parts.map(part => part.content.text).join('');
    const segments = splitWeixinText(text);
    if (segments.length !== parts.length || parts.some((part, index) =>
      part.channel !== 'weixin' || part.status !== 'sent' || part.kind !== 'text' || !accepted(part)
      || part.target !== this.identity.ownerId || part.binding_generation !== this.identity.generation
      || !isDeepStrictEqual(part.delivery_target, this.identity) || !isDeepStrictEqual(part.association, row.association)
      || part.segment_index !== index || part.content?.text !== segments[index])) return null;
    return { key: parts[0]!.dedup_key, group, text, firstMessage: parts.find(part => part.message_id)?.message_id };
  }
}

/** A manual confirmation can settle delivery but cannot supply a native message ID. */
function accepted(part: OutboxRow) {
  const proof = part.acceptance;
  if (!proof || (part.message_id !== null && !weixinNativeId(part.message_id))) return false;
  if (proof.basis === 'owner_visible') return part.message_id === null;
  return proof.basis === 'explicit_zero' ? proof.ret === 0 : proof.basis === 'native_message_id' && !!part.message_id;
}

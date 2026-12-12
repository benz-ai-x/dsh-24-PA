import type { OutboxRepo, OutboxRow, MessageRouteRepo } from './repo.js';
import { redactDiagnostic } from './diagnostic-redaction.js';
import type { WeixinAcceptance } from './weixin-protocol.js';

export interface DeliveryAdapter {
  available(): boolean;
  supports(kind: OutboxRow['kind']): boolean;
  send(row: OutboxRow): Promise<{ messageId?: string; acceptance?: WeixinAcceptance }>;
}
export interface DeliveryHold { status: 'pending' | 'limited' | 'failed' | 'expired'; error: string; retryInMs?: number }
export type PreparedDeliveryCheck = DeliveryHold | (() => DeliveryHold | null) | null;
/** Finish prepared synchronous checks at the actual dispatch boundary. */
export function finishDeliveryCheck(prepared: PreparedDeliveryCheck): DeliveryHold | null {
  try { return typeof prepared === 'function' ? prepared() : prepared; }
  catch (error) { return { status: 'pending', error: `投递前核验未完成：${redactDiagnostic((error as Error).message)}`, retryInMs: 60000 }; }
}
/** Preparation completed, but no platform request has been dispatched. */
export class DeliveryHeld extends Error {
  constructor(readonly hold: DeliveryHold) { super(hold.error); }
}
export async function checkDeliveryHold(check?: () => Promise<DeliveryHold | null>): Promise<DeliveryHold | null> {
  try { return await check?.() ?? null; }
  catch (error) { return { status: 'pending', error: `投递前核验未完成：${redactDiagnostic((error as Error).message)}`, retryInMs: 60000 }; }
}

/** Owns durable delivery through platform confirmation and local reply routing.
 * A recorded message id is never sent again, even when route storage fails. */
export class OutboxDelivery {
  private draining: Promise<void> | null = null;
  private paused = false;
  constructor(private readonly deps: {
    repo(): OutboxRepo;
    routes(): MessageRouteRepo;
    /** Keeps the channel's message id on the acceptance receipt a reply carries (#349). */
    receiptDelivered?(key: string, messageId: string): Promise<void>;
    adapters: Partial<Record<OutboxRow['channel'], DeliveryAdapter>>;
    sent(row: OutboxRow, messageId: string | undefined): void | Promise<void>;
    /** The channel is asked for a row now, and has not answered. */
    asked?(row: OutboxRow): void;
    sanitizeError?(error: unknown): string;
    beforeSend?(row: OutboxRow): Promise<DeliveryHold | null>;
    updated?(row: OutboxRow): Promise<void>;
  }) {}
  private error(error: unknown): string { return this.deps.sanitizeError?.(error) ?? redactDiagnostic(String((error as Error)?.message ?? error)); }

  recover(): Promise<void> { return this.deps.repo().recoverInterrupted(); }

  idle(): Promise<void> { return this.draining ?? Promise.resolve(); }
  async pause(): Promise<void> { this.paused = true; await this.idle(); }
  resume(): void { this.paused = false; }

  drain(): Promise<void> {
    if (this.paused) return Promise.resolve();
    if (this.draining) return this.draining;
    this.draining = this.deliver().finally(() => { this.draining = null; });
    return this.draining;
  }

  private async deliver(): Promise<void> {
    const repo = this.deps.repo();
    for (;;) {
      if (this.paused) return;
      const rows = await repo.claim(5);
      if (!rows.length) return;
      for (const row of rows) {
        try { await this.deliverRow(repo, row); }
        finally {
          try { await this.deps.updated?.(row); }
          catch (error) { console.warn(`[pa24] 投递回执汇总待补记：${this.error(error)}`); }
        }
      }
    }
  }
  private async deliverRow(repo: OutboxRepo, row: OutboxRow): Promise<void> {
    let messageId = row.message_id ?? undefined, acceptance = row.acceptance ?? undefined;
    if (!messageId && !acceptance) {
      const hold = await checkDeliveryHold(this.deps.beforeSend ? () => this.deps.beforeSend!(row) : undefined);
      if (hold) { await repo.mark(row.id, { ...hold, releaseAttempt: true }); return; }
      const adapter = this.deps.adapters[row.channel];
      if (!adapter?.supports(row.kind)) {
        await repo.mark(row.id, { status: 'failed', error: '当前渠道不支持该消息类型。' });
        return;
      }
      if (!adapter.available()) {
        await repo.mark(row.id, { status: 'pending', error: '传输未连接，暂缓投递', retryInMs: 60_000 });
        return;
      }
      try {
        this.deps.asked?.(row);
        const receipt = await adapter.send(row);
        messageId = receipt.messageId; acceptance = receipt.acceptance;
        if (!messageId && !acceptance) throw Object.assign(new Error('平台未返回接纳依据；请先核对。'), { outcome: 'unknown' });
      } catch (error) {
        if (error instanceof DeliveryHeld) { await repo.mark(row.id, { ...error.hold, releaseAttempt: true }); return; }
        const unknown = (error as { outcome?: string })?.outcome !== 'failed';
        const limited = !unknown && row.channel === 'weixin' && (error as { needsLogin?: boolean })?.needsLogin === true;
        await repo.mark(row.id, { status: unknown ? 'unknown' : limited ? 'limited' : row.attempts >= 3 ? 'failed' : 'pending', error: this.error(error), ...(!unknown && !limited && row.attempts < 3 ? { retryInMs: 2000 * row.attempts } : {}) });
        return;
      }
      try {
        // Keep sending until routing is durable. Crash recovery sees this
        // receipt and repairs the local step without invoking the adapter.
        await repo.mark(row.id, { status: 'sending', messageId, acceptance });
      } catch (error) {
        await repo.mark(row.id, { status: 'unknown', messageId, acceptance, error: `平台已确认，本地回执保存失败：${this.error(error)}` }).catch(() => {});
        return;
      }
      try { await this.deps.sent(row, messageId); }
      catch (error) { console.warn(`[pa24] 接入送达证据待补记：${this.error(error)}`); }
    }
    try {
      if (messageId && row.channel === 'feishu') await this.route(row.dedup_key, messageId);
      if (messageId && row.channel === 'weixin' && row.delivery_target && row.association) {
        await this.deps.routes().recordRemote('weixin', row.delivery_target.accountId, row.delivery_target.generation, messageId, row.association);
        // The receipt owns the whole group. Keep its first numbered segment
        // and retain every segment's actual message ID on the Outbox.
        if (row.segment_group && row.association.inboxEventId && !row.association.workItemId)
          await this.deps.receiptDelivered?.(row.segment_group, messageId);
      }
      await repo.mark(row.id, { status: 'sent', messageId, acceptance });
    } catch (error) {
      // Retrying this row means routing only because message_id survives.
      await repo.mark(row.id, { status: 'pending', messageId, acceptance, error: `已接纳，回复关联待补记：${this.error(error)}`, retryInMs: Math.min(60_000, 2000 * row.attempts) }).catch(() => {});
    }
  }

  private async route(key: string, messageId: string): Promise<void> {
    const [prefix, id] = key.split(':');
    if (!id) return;
    if (prefix === 'workitem') await this.deps.routes().record(messageId, { kind: 'workitem', workItemId: id });
    else if (prefix === 'noteack' || prefix === 'notereview') await this.deps.routes().record(messageId, { kind: 'note', noteId: id });
    // The entry's question about a reply (#350): answering it quotes this message, which names the reply asked about.
    else if (prefix === 'clarify') await this.deps.routes().record(messageId, { kind: 'clarify', inboxEventId: id });
    else if (prefix === 'reply') {
      await this.deps.routes().record(messageId, { kind: 'reply', inboxEventId: id });
      // The acceptance receipt of that Lead's turn names its members by this message's id from now on.
      await this.deps.receiptDelivered?.(key, messageId);
    }
  }
}

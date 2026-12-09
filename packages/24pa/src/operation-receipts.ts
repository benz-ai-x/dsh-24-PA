import type { ActionOperationRow, Repos } from './repo.js';
import type { SourceCalendarReader } from './source-calendar-reader.js';
import type { SourceCalendarWrites } from './source-calendar-writes.js';
import type { SourceTarget } from './source-registry.js';
import type { ObservedSourceItem } from './repo/source-projection.js';

const RESULT_KEY = '_externalResult';
const has = (value: unknown, key: string): boolean => !!value && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, key);

/** An operation the ledger has no answer for (#352): claimed or unknown, or failed after the platform had answered. */
export const isUnsettled = (row: Pick<ActionOperationRow, 'status' | 'receipt'>): boolean =>
  ['running', 'unknown'].includes(row.status) || (row.status === 'failed' && has(row.receipt, RESULT_KEY));

/** Where an operation was going, as its own record says: the source's name and its id. */
export const operationTarget = (row: Pick<ActionOperationRow, 'params'>): string => {
  const params = row.params ?? {};
  const name = params.sourceName ?? (params.sourceTarget as { sourceId?: string } | undefined)?.sourceId, id = params.sourceTarget?.sourceId ?? params.sourceId;
  if (!name && !id) return '未记录目标';
  return name && id && name !== id ? `${name}（${id}）` : String(name ?? id);
};

/** What one such operation came to when it was checked. */
export type ReceiptCheck =
  | { operationId: string; action: string; target: string; outcome: 'settled'; by: 'returned' | 'found'; eventId: string }
  | { operationId: string; action: string; outcome: 'unresolved'; status: string; target: string; reason: string };

/** What one operation's check came to, before it is said with the operation it is about. */
type OneCheck =
  | { outcome: 'settled'; by: 'returned' | 'found'; eventId: string }
  | { outcome: 'unresolved'; status: string; reason: string };
type Proven = { by: 'returned' | 'found'; eventId: string; found?: ObservedSourceItem };
type NotProven = { reason: string };

/** What came of platform writes the ledger has no answer for (#352). The platform may hold the object while its
 * answer never reaches the ledger again: the process that asked may be gone. Nothing is ever asked for twice.
 * Each operation is checked on its own record — what it asked, whose it was, where it was going — by reading the
 * platform. What that proves repairs the original operation and the business record that goes with it, nothing
 * else: no new operation, no new run, no message to anyone. What it does not prove stays as it is and is said. */
export class OperationReceipts {
  constructor(private readonly deps: {
    repos(): Repos;
    calendar(): SourceCalendarWrites;
    reader(): SourceCalendarReader;
    /** Whether the platform's answer to an operation is still on its way to this process. */
    inFlight(id: string): boolean;
  }) {}

  /** Checks the unanswered writes of one item the entry accepted. Work the entry did not accept keeps the rule
   * it always had: nothing is checked for it here. */
  async recheck(workItemId: string): Promise<ReceiptCheck[]> {
    const { repos } = this.deps, item = await repos().workItems.get(workItemId);
    if (!item?.decision_id) return [];
    const checks: ReceiptCheck[] = [];
    for (const row of await repos().operations.forWork(workItemId)) {
      if (!isUnsettled(row)) continue;
      const target = operationTarget(row);
      // Its own answer is still coming: another look now would find the question, not the answer.
      if (this.deps.inFlight(row.id)) {
        checks.push({ operationId: row.id, action: row.action, outcome: 'unresolved', status: row.status, target, reason: '平台的答复还在路上，等它自己的答复；这一轮不核对。' });
        continue;
      }
      const check = await this.checkOne(row);
      if (check.outcome === 'unresolved') await this.note(row, check.reason);
      checks.push({ operationId: row.id, action: row.action, target, ...check });
    }
    return checks;
  }

  /** After a restart: every item the entry accepted that holds such a write is checked once, before its work is
   * recovered. No answer is on its way any more. A check that fails decides nothing and is said. */
  async recover(): Promise<void> {
    for (const workItemId of await this.deps.repos().operations.unsettledWork()) {
      try { await this.recheck(workItemId); }
      catch (error) { console.warn(`[pa24] 原操作核对未完成，将不在本次下结论（${workItemId}）：${(error as Error).message}`); }
    }
  }

  /** One operation, on its own record. */
  private async checkOne(row: ActionOperationRow): Promise<OneCheck> {
    const target = row.params?.sourceTarget as SourceTarget | undefined;
    // This version reads back one kind of write: a Feishu calendar event created under the source contract.
    // Everything else keeps the rule it always had and is left to the owner.
    if (row.action !== 'calendar.create' || row.params?.sourceContract !== 1 || target?.platform !== 'feishu') {
      return { outcome: 'unresolved', status: row.status, reason: '这一版不自动核对这类操作（只核对飞书日程的创建）；请在平台上核对后人工核对运行。' };
    }
    try {
      const evidence = await this.evidenceOf(row, target);
      if ('reason' in evidence) return { outcome: 'unresolved', status: row.status, reason: evidence.reason };
      await this.deps.calendar().completeCreate(row.id, { eventId: evidence.eventId, by: evidence.by, url: evidence.found ? String(evidence.found.locator.url ?? '') || null : null });
      return { outcome: 'settled', by: evidence.by, eventId: evidence.eventId };
    } catch (error) {
      return { outcome: 'unresolved', status: row.status, reason: `补记未完成，原操作保持原状：${(error as Error).message}` };
    }
  }

  /** What proves the platform holds this create: its own answer, where the ledger kept that; else the one event on
   * the calendar it was going to that is exactly what it asked for, made by the owner. Nothing else does. */
  private async evidenceOf(row: ActionOperationRow, target: SourceTarget): Promise<Proven | NotProven> {
    const params = row.params;
    const answered = row.receipt?.[RESULT_KEY] as { data?: { event?: { event_id?: unknown }; event_id?: unknown } } | undefined;
    const eventId = answered?.data?.event?.event_id ?? answered?.data?.event_id;
    if (typeof eventId === 'string' && eventId) return { by: 'returned', eventId };
    if (!params.summary || !params.start || !params.end) return { reason: '原操作记下的请求不完整，无从在平台上对应；请人工核对。' };
    const read = await this.deps.reader().read(target, { from: params.start, to: params.end });
    if (read.state !== 'complete') return { reason: `平台上的日程没有读全（${read.reason ?? '读取不完整'}），无法证实。` };
    const sameSecond = (left: unknown, right: string) => typeof left === 'string' && Math.floor(Date.parse(left) / 1000) === Math.floor(Date.parse(right) / 1000);
    const matches = read.items.filter(found => found.active && found.body.summary === params.summary && sameSecond(found.body.start, params.start) && sameSecond(found.body.end, params.end)
      && found.roles.values.includes('organizer') && (found.locator.organizerCalendarId ?? target.resource.id) === target.resource.id);
    if (matches.length === 1) return { by: 'found', eventId: String(matches[0]!.locator.eventId), found: matches[0]! };
    return { reason: matches.length
      ? `平台上有 ${matches.length} 个与这次创建一致的日程，无法唯一对应原操作；请在日历上确认是哪一个后人工核对。`
      : '平台上没有找到与这次创建一致、由主人组织的日程：可能没有写成；请在日历上确认后人工核对。' };
  }

  /** The last look at an operation that proved nothing stays with it, so that the next person sees why. */
  private async note(row: ActionOperationRow, reason: string): Promise<void> {
    await this.deps.repos().operations.update(row.id, { status: row.status, receipt: { ...row.receipt, _check: { at: new Date().toISOString(), reason } } });
  }
}

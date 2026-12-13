import type { ActionOperationRow, Repos, WorkItemRow } from './repo.js';
import { preconfirmedScope } from './preconfirmed-receipts.js';
import type { SourceCalendarReader } from './source-calendar-reader.js';
import type { SourceCalendarWrites } from './source-calendar-writes.js';
import type { SourceRegistry } from './source-registry.js';
import type { SourceTodoWrites } from './source-todo-writes.js';
import type { SourceTodoReader } from './source-todo-reader.js';
import { calendarProof, frozenTarget, todoProof } from './source-write-proof.js';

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

type OneCheck =
  | { outcome: 'settled'; by: 'returned' | 'found'; eventId: string }
  | { outcome: 'settled'; by: 'returned' | 'found'; guid: string }
  | { outcome: 'unresolved'; status: string; reason: string };
export type ReceiptCheck = { operationId: string; action: string; target: string } & OneCheck;

/** What came of platform writes the ledger has no answer for (#352). The platform may hold the object while its
 * answer never reaches the ledger again: the process that asked may be gone. Nothing is ever asked for twice.
 * Each operation is checked on its own record — what it asked, whose it was, where it was going — by reading the
 * platform. What that proves repairs the original operation and the business record that goes with it, nothing
 * else: no new operation, no new run, no message to anyone. What it does not prove stays as it is and is said. */
export class OperationReceipts {
  constructor(private readonly deps: {
    repos(): Repos;
    checkedWorkspace(): Promise<Repos | null>;
    calendar(): SourceCalendarWrites;
    reader(): SourceCalendarReader;
    todo(): SourceTodoWrites;
    todoReader(): SourceTodoReader;
    registry: SourceRegistry;
    sanitize(message: string): string;
    /** Whether the platform's answer to an operation is still on its way to this process. */
    inFlight(id: string): boolean;
  }) {}

  /** A direct delegation has neither a routing decision nor a verified
   * confirmation. Keep it outside both the recovery scan and desktop action. */
  async scope(item: WorkItemRow) {
    if (item.decision_id) return () => true;
    if (!item.active_skill_run_id && item.role !== 'calendar') return null;
    const repos = await this.deps.checkedWorkspace();
    return repos ? preconfirmedScope(repos, item, this.deps.registry) : null;
  }

  async recheck(workItemId: string, explicit = false): Promise<ReceiptCheck[]> {
    const { repos } = this.deps, item = await repos().workItems.get(workItemId);
    const scope = item && await this.scope(item);
    if (!scope) {
      if (explicit) throw new Error('原交办缺少可信的接纳决定或授权记录，请核对账本。');
      return [];
    }
    const checks: ReceiptCheck[] = [];
    for (const row of await repos().operations.forWork(workItemId)) {
      if (!isUnsettled(row)) continue;
      const target = operationTarget(row);
      // Its own answer is still coming: another look now would find the question, not the answer.
      if (this.deps.inFlight(row.id)) {
        checks.push({ operationId: row.id, action: row.action, outcome: 'unresolved', status: row.status, target, reason: '平台的答复还在路上，等它自己的答复；这一轮不核对。' });
        continue;
      }
      const check: OneCheck = !scope(row)
        ? { outcome: 'unresolved', status: row.status, reason: '原操作与本人确认的请求或来源不符，请核对原回执。' }
        : await this.checkOne(row, !item.decision_id);
      if (check.outcome === 'unresolved') await repos().operations.noteCheck(row, check.reason);
      checks.push({ operationId: row.id, action: row.action, target, ...check });
    }
    return checks;
  }

  /** After a restart: every item the entry accepted that holds such a write is checked once, before its work is
   * recovered. No answer is on its way any more. A check that fails decides nothing and is said. */
  async recover(): Promise<void> {
    for (const workItemId of await this.deps.repos().operations.unsettledWork()) {
      try { await this.recheck(workItemId); }
      catch (error) { console.warn(`[pa24] 原操作核对未完成，将不在本次下结论（${workItemId}）：${this.deps.sanitize(String((error as Error)?.message ?? error))}`); }
    }
  }

  /** One operation, on its own record. */
  private async checkOne(row: ActionOperationRow, preconfirmed: boolean): Promise<OneCheck> {
    const unresolved = (reason: string): OneCheck => ({ outcome: 'unresolved', status: row.status, reason });
    const target = frozenTarget(row);
    if (!target) return unresolved('原操作没有可核实的冻结身份、目标或操作契约，不自动核对。请在原平台核对。');
    if (preconfirmed && !this.deps.registry.isOriginalConnection(target))
      return unresolved('原接入配置已变化，请核验原身份后再核对。');
    try {
      // A stored reply is tied to the original operation. Only a fresh read needs the current account.
      if (!has(row.receipt, RESULT_KEY)) {
        if (row.action === 'calendar.invite') return unresolved('邀请没有完整的平台回执，无法证实，不补发邀请。');
        await this.deps.registry.verify(target, 'read');
      }
      if (target.domain === 'todo') {
        const proof = await todoProof(row, target, this.deps.todoReader());
        if ('reason' in proof) return unresolved(proof.reason);
        await this.deps.todo().completeWrite(row, proof);
        return { outcome: 'settled', by: proof.by, guid: proof.guid };
      }
      const proof = await calendarProof(row, target, this.deps.reader());
      if ('reason' in proof) return unresolved(proof.reason);
      await this.deps.calendar().completeWrite(row, proof);
      return { outcome: 'settled', by: proof.by, eventId: proof.eventId };
    } catch (error) {
      return unresolved(`原操作核对未完成：${this.deps.sanitize(String((error as Error)?.message ?? error))}`);
    }
  }
}

import type { ActionOperationRepo, ActionOperationRow, WorkItemRow } from './repo.js';
import { hash } from './util.js';
import { hasExternalResult, RESULT_KEY } from './operation-state.js';

const unknownError = (message: string): Error => Object.assign(new Error(message), { outcome: 'unknown' });

/** Durable external-write stages. An acknowledged write can repair its local
 * projection; an unacknowledged running write must be reconciled, never replayed. */
export class ExternalOperations {
  constructor(private readonly repo: () => ActionOperationRepo,
    private readonly policies: {
      register?: ActionOperationRepo['begin'];
      acknowledged?(row: ActionOperationRow): boolean;
    } = {}) {}
  /** The operations this process is waiting for the platform to answer right now. */
  private readonly sent = new Set<string>();
  /** Whether the platform's answer to an operation is still on its way to this process (#352). */
  inFlight(id: string): boolean { return this.sent.has(id); }

  stage(item: Pick<WorkItemRow, 'id'>, action: string, paramsKey: string, params: Record<string, unknown>, hint?: string) {
    return this.stageWithId(`${action}:${item.id}:${hash(paramsKey)}`, item, action, params, hint);
  }

  async stageWithId(id: string, item: Pick<WorkItemRow, 'id'>, action: string, params: Record<string, unknown>,
    hint = '请先核对远端实际对象，确认后再继续，不自动重试。', sourceName?: string): Promise<{ created: boolean; row: ActionOperationRow }> {
    const input = { id, workItemId: item.id, action, params };
    const { row } = this.policies.register ? await this.policies.register(input) : await this.repo().begin(input);
    if (row.action !== action) throw unknownError('原操作类型与当前执行器不符，请先核对原渠道，不会重发。');
    if (row.status === 'succeeded') return { created: false, row };
    if (hasExternalResult(row) || this.policies.acknowledged?.(row)) return { created: true, row };
    if (row.status === 'unknown' || (row.status === 'running' && !hasExternalResult(row))) {
      throw unknownError(`上次操作结果未知或仍在执行；${hint}`);
    }
    // Record this attempt's verified name before sending, even if the
    // process never receives a reply. Do not change the original request.
    const claimed = await this.repo().claim(id, { attempt: row.attempt,
      receipt: sourceName ? { ...row.receipt, _externalSourceName: sourceName } : undefined });
    if (!claimed) throw unknownError(`该操作已被认领；${hint}`);
    return { created: true, row: claimed };
  }

  async perform<T>(id: string, invoke: () => Promise<T>, authorize?: () => Promise<void>): Promise<T> {
    const row = await this.repo().get(id);
    if (!row) throw new Error('外部操作尚未登记。');
    if (hasExternalResult(row)) return row.receipt![RESULT_KEY] as T;
    if (row.status !== 'running') throw unknownError('操作未持有执行资格；请先核对远端实际对象。');
    let result: T;
    this.sent.add(id);
    try {
      if (authorize) {
        // A rejected preflight has not reached the platform and can be recorded as failed.
        try { await authorize(); }
        catch (error) {
          throw Object.assign(error instanceof Error ? error : new Error(String(error)), { outcome: 'failed' });
        }
      }
      try {
        result = await invoke();
      } catch (error) {
        // Only a failure that proves nothing ran is safe to retry: a platform's explicit rejection, or a CLI that could not be
        // started. Broken envelopes, timeouts and arbitrary transport errors carry no proof of non-execution.
        if ((error as { outcome?: string })?.outcome === 'failed') throw error;
        throw unknownError((error as Error).message);
      }
      try {
        await this.repo().update(id, { status: 'running', receipt: { ...row.receipt, [RESULT_KEY]: result ?? null, _externalAcceptedAt: new Date().toISOString() } });
      } catch (error) {
        throw unknownError(`远端已返回，但回执保存失败；请先核对远端，不要重试：${(error as Error).message}`);
      }
    } finally { this.sent.delete(id); }
    return result;
  }

  async settle<T, Receipt>(staged: Awaited<ReturnType<ExternalOperations['stageWithId']>>, invoke: () => Promise<T>,
    accept: (result: T) => Promise<Receipt>, authorize?: () => Promise<void>): Promise<Receipt | NonNullable<ActionOperationRow['receipt']>> {
    const { created, row } = staged;
    if (!created) return row.receipt!;
    try { return await accept(await this.perform(row.id, invoke, authorize)); }
    catch (error) { await this.fail(row.id, error); throw error; }
  }

  async fail(id: string, error: unknown): Promise<void> {
    const row = await this.repo().get(id);
    // Local post-processing cannot revoke a completed remote operation.
    if (row?.status === 'succeeded') return;
    const status = ['unknown', 'invalid-envelope'].includes((error as { outcome?: string })?.outcome ?? '') ? 'unknown' : 'failed';
    await this.repo().update(id, { status, error: (error as Error).message });
  }
}

import type { Repos, OutboxRow } from './repo.js';
import type { TaskPlanAccess } from './task-plan-access.js';
import { finishDeliveryCheck, type DeliveryHold, type PreparedDeliveryCheck } from './outbox-delivery.js';
import { taskPlanFingerprint } from './task-plan-access.js';
import type { TaskPlanDestination } from './task-plan.js';
import { sameWeixinIdentity, type WeixinIdentity } from './weixin-protocol.js';
import { FALLBACK_HORIZON_MS, FALLBACK_MINIMUM_MS, matchesStandIn } from './plan-fallback.js';

/** The destination is an intersection with a union, so the discriminant alone does not narrow it. */
const isWeixinTarget = (destination: TaskPlanDestination): destination is TaskPlanDestination & WeixinIdentity => destination.channel === 'weixin';

/** Delivery uses the saved recipient and current identity. Business target
 * revocation may cause an error notice, so it cannot forbid that notice. */
export class PlanResults {
  constructor(private readonly deps: { repos(): Repos; access: TaskPlanAccess;
    silence: { prepare(): Promise<() => Date | null>; silentUntil(): Promise<Date | null> }; binding?(): string | null;
    /** #315: the Feishu owner a row standing in for an undelivered WeChat result goes to. Without it, or when it
     * resolves to null, undelivered WeChat rows stay as they are. Resolved only once a row is waiting for it. */
    fallbackTarget?(): Promise<string | null> }) {}
  async reconcile(): Promise<void> {
    const repo = this.deps.repos().planResults;
    await repo.reconcile();
    if (!this.deps.fallbackTarget || !await repo.hasRedirectable()) return;
    await repo.redirect({ target: await this.deps.fallbackTarget().catch(() => null), minimumMs: FALLBACK_MINIMUM_MS, horizonMs: FALLBACK_HORIZON_MS });
  }
  async change(input: Record<string, unknown>) {
    if (typeof input.workspaceBinding !== 'string' || input.workspaceBinding !== this.deps.binding?.()) throw new Error('工作区已切换，请刷新运行记录。');
    if (typeof input.requestId !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(input.requestId) || input.confirm !== true) throw new Error('请确认本次投递处理。');
    if (input.op !== 'retry' && input.op !== 'review' && input.op !== 'fallback') throw new Error('投递操作无效。');
    const repo = this.deps.repos().planResults;
    await repo.repair({ requestId: input.requestId, requestHash: taskPlanFingerprint(input), runId: String(input.runId), outboxId: Number(input.outboxId),
      fingerprint: String(input.fingerprint), op: input.op, outcome: input.outcome as 'sent' | 'not_sent' | undefined,
      evidence: typeof input.evidence === 'string' ? input.evidence.trim().slice(0, 4000) : undefined,
      messageId: typeof input.messageId === 'string' ? input.messageId.trim().slice(0, 500) : undefined,
      ...(input.op === 'fallback' ? { target: await this.deps.fallbackTarget?.().catch(() => null) ?? null } : {}) });
    return { deliveries: await repo.inspect(String(input.runId)), workspaceBinding: input.workspaceBinding };
  }
  async beforeSend(row: OutboxRow): Promise<DeliveryHold | null> {
    return finishDeliveryCheck(await this.prepareSend(row));
  }
  async prepareSend(row: OutboxRow): Promise<PreparedDeliveryCheck> {
    const selected = await this.deps.repos().planResults.delivery(Number(row.id));
    if (!selected) return row.association?.planId || row.association?.skillRunId || row.association?.noticeId || row.dedup_key.startsWith('plan-result-')
      ? { status: 'failed', error: '缺少原计划的固定投递关联，未发送。' } : null;
    const { delivery, notice, run, obsolete } = selected, plan = run.snapshot.plan;
    if (delivery.fallback_for_outbox_id != null) return this.prepareStandIn(row, selected);
    if (!plan || run.plan_id !== plan.id || notice.plan_id !== plan.id || notice.run_id !== run.id || delivery.run_id !== run.id
      || !notice.destination || taskPlanFingerprint(notice.destination) !== taskPlanFingerprint(plan.authorization.delivery)
      || plan.configuration.delivery.channel !== notice.destination.channel
      || notice.destination.channel !== row.channel || notice.destination.target !== row.target || delivery.component !== row.kind
      || row.kind === 'audio' && (notice.kind !== 'result' || row.channel !== 'feishu' || !plan.configuration.delivery.voice)) {
      return { status: 'failed', error: '投递与原计划、运行、通知或格式的关联不符，未发送。' };
    }
    // Narrowed once: the fields only a WeChat target carries are read below.
    const weixinTarget = isWeixinTarget(notice.destination) ? notice.destination : null, toWeixin = weixinTarget !== null;
    if (weixinTarget && (!row.delivery_target || !sameWeixinIdentity(weixinTarget, row.delivery_target)
      || row.target !== weixinTarget.ownerId || row.binding_generation !== weixinTarget.generation
      || row.association?.planId !== plan.id || row.association?.skillRunId !== run.id || row.association?.noticeId !== notice.id
      || row.association.inboxEventId || row.association.workItemId || row.association.workerRunId || row.segment_group !== notice.id)) {
      return { status: 'failed', error: '微信投递与原计划结果及固定身份的关联不符，未发送。' };
    }
    if (obsolete) return { status: 'expired', error: '原处理要求已经结束或更新，旧通知保留而不再推送。' };
    if (delivery.expires_at && new Date(delivery.expires_at).getTime() <= Date.now()) return { status: 'expired', error: '普通结果超过本次触发的投递有效期，结果仍保留。' };
    // The channels that came before WeChat ask first whether it is quiet, as they always did: a pause comes before any
    // identity check, and a preference that cannot be read is a warning, not a hold. WeChat may not take that reading as
    // permission (WX-18), so it verifies its identity first and reads the preference failing closed.
    const quietUntil = toWeixin || delivery.override_quiet ? null : await this.deps.silence.silentUntil();
    if (quietUntil && quietUntil.getTime() > Date.now()) return this.held(quietUntil, delivery);
    try { await this.deps.access.verifyDelivery(notice.destination); }
    catch (error) { return { status: toWeixin ? 'limited' : 'failed', error: `固定投递目标核验失败：${(error as Error).message}` }; }
    const quiet = toWeixin && !delivery.override_quiet ? await this.deps.silence.prepare() : null;
    // The original request may have been resolved while identity or quiet
    // preferences were being read. Recheck the saved intent after preparation.
    const latest = await this.deps.repos().planResults.delivery(Number(row.id));
    if (!latest || taskPlanFingerprint([latest.delivery, latest.notice, latest.run.plan_id, latest.run.snapshot.plan])
      !== taskPlanFingerprint([delivery, notice, run.plan_id, plan])) {
      return { status: 'failed', error: '投递准备期间原计划结果关联已变化，未发送。' };
    }
    if (latest.obsolete) return { status: 'expired', error: '原处理要求已经结束或更新，旧通知保留而不再推送。' };
    // Keep this check until the transport has finished every async step.
    // A successful preflight must not discard the authority version or clock.
    return () => {
      const until = quiet ? quiet() : quietUntil, now = Date.now();
      if (delivery.expires_at && new Date(delivery.expires_at).getTime() <= now) return { status: 'expired', error: '投递准备完成时已超过有效期，结果仍保留。' };
      if (until && until.getTime() > now) return this.held(until, delivery);
      return null;
    };
  }
  /** A Feishu row standing in for a WeChat row (#315) is checked against that row rather than against the
   * notice's WeChat destination, then follows the order Feishu always had: quiet hours, then identity. The
   * WeChat row's own checks are untouched. */
  private async prepareStandIn(row: OutboxRow, selected: NonNullable<Awaited<ReturnType<Repos['planResults']['delivery']>>>): Promise<PreparedDeliveryCheck> {
    const { delivery, notice, run, obsolete } = selected, plan = run.snapshot.plan, repo = this.deps.repos().planResults;
    const originalId = delivery.fallback_for_outbox_id == null ? null : Number(delivery.fallback_for_outbox_id);
    const original = originalId == null ? null : await repo.delivery(originalId), originalRow = originalId == null ? null : await this.deps.repos().outbox.get(originalId);
    if (!plan || run.plan_id !== plan.id || notice.plan_id !== plan.id || notice.run_id !== run.id || delivery.run_id !== run.id || !original || !originalRow
      || original.delivery.fallback_for_outbox_id != null || original.delivery.notice_id !== notice.id || original.delivery.run_id !== run.id
      || !original.notice.destination || taskPlanFingerprint(original.notice.destination) !== taskPlanFingerprint(notice.destination)
      || originalRow.channel !== 'weixin'
      || row.association?.planId !== plan.id || row.association?.skillRunId !== run.id || row.association?.noticeId !== notice.id
      || row.association.inboxEventId || row.association.workItemId || row.association.workerRunId
      || !matchesStandIn(row, originalRow, await repo.firstStandInIndex(notice.id))) {
      return { status: 'failed', error: '回退到飞书的投递与原微信投递的关联不符，未发送。' };
    }
    if (obsolete) return { status: 'expired', error: '原处理要求已经结束或更新，旧通知保留而不再推送。' };
    if (delivery.expires_at && new Date(delivery.expires_at).getTime() <= Date.now()) return { status: 'expired', error: '普通结果超过本次触发的投递有效期，结果仍保留。' };
    const quietUntil = delivery.override_quiet ? null : await this.deps.silence.silentUntil();
    if (quietUntil && quietUntil.getTime() > Date.now()) return this.held(quietUntil, delivery);
    let target: string;
    try { target = await this.deps.access.fallbackTarget(); }
    catch (error) { return { status: 'failed', error: `固定投递目标核验失败：${(error as Error).message}` }; }
    if (target !== row.target) return { status: 'failed', error: '飞书主人已改变，回退未发送；请在电脑端核对。' };
    // The original request may have been resolved while the identity was read: recheck both rows.
    const latest = await repo.delivery(Number(row.id)), latestOriginal = await this.deps.repos().outbox.get(originalId!);
    if (!latest || !latestOriginal || latestOriginal.status !== 'redirected'
      || taskPlanFingerprint([latest.delivery, latest.notice, latest.run.plan_id, latest.run.snapshot.plan]) !== taskPlanFingerprint([delivery, notice, run.plan_id, plan])) {
      return { status: 'failed', error: '投递准备期间原计划结果关联已变化，未发送。' };
    }
    if (latest.obsolete) return { status: 'expired', error: '原处理要求已经结束或更新，旧通知保留而不再推送。' };
    return () => {
      const now = Date.now();
      if (delivery.expires_at && new Date(delivery.expires_at).getTime() <= now) return { status: 'expired', error: '投递准备完成时已超过有效期，结果仍保留。' };
      if (quietUntil && quietUntil.getTime() > now) return this.held(quietUntil, delivery);
      return null;
    };
  }
  private held(silentUntil: Date, delivery: { expires_at: Date | null }): DeliveryHold {
    return { status: 'pending', error: '免打扰期间暂缓投递。',
      retryInMs: Math.max(1, Math.min(silentUntil.getTime(), delivery.expires_at?.getTime() ?? Infinity) - Date.now()) };
  }
  async updated(row: OutboxRow): Promise<void> {
    const repos = this.deps.repos(), record = await repos.planResults.delivery(Number(row.id));
    if (record) await repos.planResults.refresh(record.run.id);
  }
}

import type { Repos, OutboxRow } from './repo.js';
import type { PlanNoticeDecision, PlanNoticeIntent, PlanResultBusiness, PlanSettlement } from './repo/plan-result.js';
import type { SkillRunRow } from './repo/skill-run.js';
import type { TaskPlanRow } from './repo/task-plan.js';
import type { TaskPlanAccess } from './task-plan-access.js';
import { finishDeliveryCheck, type DeliveryHold, type PreparedDeliveryCheck } from './outbox-delivery.js';
import { jsonFingerprint } from './util.js';
import type { TaskPlanDestination } from './task-plan.js';
import type { WeixinIdentity } from './weixin-binding.js';
import { matchesPlanWeixinOriginal, matchesStandIn } from './plan-fallback.js';
import { todoQueryFilters } from './source-todo.js';
import { buildSpokenVariant } from './spoken-result.js';
import { splitWeixinText } from './weixin-binding.js';

/** The destination is an intersection with a union, so the discriminant alone does not narrow it. */
const isWeixinTarget = (destination: TaskPlanDestination): destination is TaskPlanDestination & WeixinIdentity => destination.channel === 'weixin';
type StoredDelivery = NonNullable<Awaited<ReturnType<Repos['planResults']['delivery']>>>;
type SelectedDelivery = StoredDelivery & { obsolete: boolean };

const attention = (run: SkillRunRow) => ['waiting', 'needs_reconciliation'].includes(run.status);
const noticeId = (run: SkillRunRow, kind: PlanNoticeIntent['kind']) => `plan-result-${jsonFingerprint([run.id, kind, kind === 'attention' ? [run.status, run.progress] : null])}`;

function settle(run: SkillRunRow, plan: TaskPlanRow): PlanSettlement {
  if (attention(run)) return { notice: { kind: 'attention' } };
  if (!['completed', 'failed', 'timed_out', 'stopped'].includes(run.status)) return {};
  const outcome = { status: run.status, resultHash: run.status === 'completed' ? jsonFingerprint(run.result ?? '') : null };
  if (run.status === 'completed') {
    const changed = outcome.resultHash !== plan.last_success_hash;
    const mode = run.snapshot.plan!.configuration.delivery.mode;
    return { outcome, successHash: outcome.resultHash, failureCount: 0,
      notice: { kind: 'result', suppressed: mode === 'errors' ? '计划仅通知异常，本次结果已保存。'
        : mode === 'changed' && !changed ? '完整结果正文与最近成功结果相同，已保存而不推送。' : undefined } };
  }
  if (run.status === 'failed' || run.status === 'timed_out') {
    const failureCount = plan.failure_count + 1;
    const pauseReason = failureCount >= 3 ? `连续 ${failureCount} 次最终执行失败，请处理后明确解除此阻断。` : undefined;
    return { outcome, failureCount, pauseReason,
      notice: { kind: 'failure', extra: pauseReason ? '计划已因连续失败暂停；主人启停选择保留。' : undefined } };
  }
  if (run.stop_reason === 'blocked') return { outcome,
    notice: { kind: 'blocked', extra: '本次未启动，须修复原计划的权限或依赖；不计入连续失败。' } };
  return { outcome, notice: { kind: 'stopped', suppressed: '主人已停止运行，不计入连续失败。' } };
}

function notice(run: SkillRunRow, decision: PlanNoticeDecision): PlanNoticeIntent {
  const { kind, suppressed, extra } = decision;
  const plan = run.snapshot.plan!, id = noticeId(run, kind), configuration = plan.configuration;
  const destination = plan.authorization.delivery;
  const status = !destination || configuration.delivery.channel === 'none' ? 'not_requested' : suppressed ? 'suppressed' : 'queued';
  const label = kind === 'result' ? '执行结果' : kind === 'failure' ? '执行未完成' : '需要处理';
  const body = kind === 'result' ? run.result ?? '' : run.progress ?? run.status;
  const text = `24私助 · ${plan.title}\n${label}\n${body}${extra ? `\n${extra}` : ''}\n\nSkill 版本：${run.version_id}\n运行：${run.id}`
    + (kind !== 'result' ? '\n请在24私助工作区的运行记录中处理，后续触发不会替代本次核对。' : '');
  const components: PlanNoticeIntent['components'] = [];
  const kinds: Array<'text' | 'audio'> = kind === 'result' && configuration.delivery.voice && destination?.channel === 'feishu' ? ['text', 'audio'] : ['text'];
  for (const component of kinds) {
    const parts = destination?.channel === 'weixin' ? splitWeixinText(text) : [component === 'audio' ? buildSpokenVariant(body) : text];
    for (const [index, part] of parts.entries()) {
      components.push({ component, dedupKey: `${id}:${component}${destination?.channel === 'weixin' ? `:segment:${index}` : ''}`,
        content: { text: part },
        expiresAt: kind === 'result' ? new Date(new Date(run.triggered_at ?? run.created_at).getTime() + configuration.deliveryTtlMs) : null,
        overrideQuiet: kind === 'result' && configuration.delivery.overrideQuiet,
        ...(destination?.channel === 'weixin' ? {
          deliveryTarget: { accountId: destination.accountId, ownerId: destination.ownerId, generation: destination.generation, sessionId: destination.sessionId },
          association: { planId: plan.id, skillRunId: run.id, noticeId: id }, segmentGroup: id, segmentIndex: index,
        } : {}) });
    }
  }
  return { id, kind, status, reason: suppressed ?? (status === 'not_requested' ? '计划选择仅保存结果。' : null), destination, components };
}

export const planResultBusiness: PlanResultBusiness = {
  settle,
  notice,
  obsolete: (notice, run) => notice.kind === 'attention' && (!attention(run) || notice.id !== noticeId(run, 'attention')),
};

/** A later successful query corrects the rejected fields only, for the same source and request. */
function correctedTaskQuery(request: Record<string, unknown>, later: readonly Record<string, unknown>[]): boolean {
  const { invalid } = todoQueryFilters(request);
  if (!invalid.length) return false;
  return later.some(candidate => {
    const corrected = { ...request };
    for (const field of invalid) corrected[field] = candidate[field];
    return jsonFingerprint(corrected) === jsonFingerprint(candidate);
  });
}

/** Delivery uses the saved recipient and current identity. Business target
 * revocation may cause an error notice, so it cannot forbid that notice. */
export class PlanResults {
  constructor(private readonly deps: { repos(): Repos<'outbox' | 'planResults'>; access: TaskPlanAccess;
    lease?<T>(work: () => Promise<T>): Promise<T>;
    silence: { prepare(): Promise<() => Date | null>; silentUntil(): Promise<Date | null> }; binding?(): string | null;
    /** #315: where a Feishu row standing in for an undelivered WeChat result goes: the Feishu owner saved in the
     * workspace configuration, the value owner notifications use. It is a saved recipient, not an identity check:
     * the stand-in verifies the owner's identity before it is sent. Without this dependency, or when it resolves
     * to null, undelivered WeChat rows stay as they are and the reason is recorded. */
    fallbackTarget?(): Promise<string | null> }) {}
  async reconcile(): Promise<void> {
    const repo = this.deps.repos().planResults;
    await repo.reconcile(planResultBusiness);
    if (!this.deps.fallbackTarget || !await repo.hasRedirectable()) return;
    await repo.redirect({ target: await this.deps.fallbackTarget().catch(() => null) });
  }
  change(input: Record<string, unknown>) {
    const repair = () => this.repair(input);
    return this.deps.lease ? this.deps.lease(repair) : repair();
  }
  skillResult(repos: Repos<'planResults'>, runId: string) {
    return repos.planResults.skillResult(runId, correctedTaskQuery);
  }
  private async repair(input: Record<string, unknown>) {
    if (typeof input.workspaceBinding !== 'string' || input.workspaceBinding !== this.deps.binding?.()) throw new Error('工作区已切换，请刷新运行记录。');
    if (typeof input.requestId !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(input.requestId) || input.confirm !== true) throw new Error('请确认本次投递处理。');
    if (input.op !== 'retry' && input.op !== 'review' && input.op !== 'fallback') throw new Error('投递操作无效。');
    const repo = this.deps.repos().planResults;
    await repo.repair({ requestId: input.requestId, requestHash: jsonFingerprint(input), runId: String(input.runId), outboxId: Number(input.outboxId),
      fingerprint: String(input.fingerprint), op: input.op, outcome: input.outcome as 'sent' | 'not_sent' | undefined,
      evidence: typeof input.evidence === 'string' ? input.evidence.trim().slice(0, 4000) : undefined,
      messageId: typeof input.messageId === 'string' ? input.messageId.trim().slice(0, 500) : undefined,
      ...(input.op === 'fallback' ? { target: await this.deps.fallbackTarget?.().catch(() => null) ?? null } : {}) }, correctedTaskQuery);
    return { deliveries: await repo.inspect(String(input.runId)), workspaceBinding: input.workspaceBinding };
  }
  private async delivery(outboxId: number): Promise<SelectedDelivery | null> {
    const selected = await this.deps.repos().planResults.delivery(outboxId);
    return selected ? { ...selected, obsolete: planResultBusiness.obsolete(selected.notice, selected.run) } : null;
  }
  async beforeSend(row: OutboxRow): Promise<DeliveryHold | null> {
    return finishDeliveryCheck(await this.prepareSend(row));
  }
  async prepareSend(row: OutboxRow): Promise<PreparedDeliveryCheck> {
    const selected = await this.delivery(Number(row.id));
    if (!selected) return row.association?.planId || row.association?.skillRunId || row.association?.noticeId || row.dedup_key.startsWith('plan-result-')
      ? { status: 'failed', error: '缺少原计划的固定投递关联，未发送。' } : null;
    const { delivery, notice, run } = selected, plan = run.snapshot.plan;
    if (delivery.fallback_for_outbox_id != null) return this.prepareStandIn(row, selected);
    if (!plan || run.plan_id !== plan.id || notice.plan_id !== plan.id || notice.run_id !== run.id || delivery.run_id !== run.id
      || !notice.destination || jsonFingerprint(notice.destination) !== jsonFingerprint(plan.authorization.delivery)
      || plan.configuration.delivery.channel !== notice.destination.channel
      || notice.destination.channel !== row.channel || notice.destination.target !== row.target || delivery.component !== row.kind
      || row.kind === 'audio' && (notice.kind !== 'result' || row.channel !== 'feishu' || !plan.configuration.delivery.voice)) {
      return { status: 'failed', error: '投递与原计划、运行、通知或格式的关联不符，未发送。' };
    }
    // Narrowed once: the fields only a WeChat target carries are read below.
    const weixinTarget = isWeixinTarget(notice.destination) ? notice.destination : null, toWeixin = weixinTarget !== null;
    if (weixinTarget && !matchesPlanWeixinOriginal(row, weixinTarget, plan.id, run.id, notice.id)) {
      return { status: 'failed', error: '微信投递与原计划结果及固定身份的关联不符，未发送。' };
    }
    const ended = this.ended(selected); if (ended) return ended;
    // The channels that came before WeChat ask first whether it is quiet, as they always did: a pause comes before any
    // identity check, and a preference that cannot be read is a warning, not a hold. WeChat may not take that reading as
    // permission (WX-18), so it verifies its identity first and reads the preference failing closed.
    const quietUntil = toWeixin || delivery.override_quiet ? null : await this.deps.silence.silentUntil();
    if (quietUntil && quietUntil.getTime() > Date.now()) return this.held(quietUntil, delivery);
    try { await this.deps.access.verifyDelivery(notice.destination); }
    catch (error) { return { status: toWeixin ? 'limited' : 'failed', error: `固定投递目标核验失败：${(error as Error).message}` }; }
    const quiet = toWeixin && !delivery.override_quiet ? await this.deps.silence.prepare() : null;
    const changed = await this.changedSince(selected); if (changed) return changed;
    // Keep this check until the transport has finished every async step.
    // A successful preflight must not discard the authority version or clock.
    return this.finalCheck(delivery, () => quiet ? quiet() : quietUntil);
  }
  /** Validity is the same for a row and for the row standing in for it: a notice that is no longer current,
   * or a deadline that has passed, ends the delivery while the result stays readable. */
  private ended(selected: SelectedDelivery): DeliveryHold | null {
    if (selected.obsolete) return { status: 'expired', error: '原处理要求已经结束或更新，旧通知保留而不再推送。' };
    if (selected.delivery.expires_at && new Date(selected.delivery.expires_at).getTime() <= Date.now()) return { status: 'expired', error: '普通结果超过本次触发的投递有效期，结果仍保留。' };
    return null;
  }
  /** The saved intent may be resolved while identity or quiet preferences are being read. Read it again and
   * refuse to send when anything the preparation was based on has changed. */
  private async changedSince(selected: SelectedDelivery): Promise<DeliveryHold | null> {
    const { delivery, notice, run } = selected;
    const latest = await this.delivery(Number(delivery.outbox_id));
    if (!latest || jsonFingerprint([latest.delivery, latest.notice, latest.run.plan_id, latest.run.snapshot.plan])
      !== jsonFingerprint([delivery, notice, run.plan_id, run.snapshot.plan])) {
      return { status: 'failed', error: '投递准备期间原计划结果关联已变化，未发送。' };
    }
    return latest.obsolete ? { status: 'expired', error: '原处理要求已经结束或更新，旧通知保留而不再推送。' } : null;
  }
  /** Kept until the transport has finished every async step, so a successful preflight does not discard the
   * authority version or the clock reading it was based on. */
  private finalCheck(delivery: { expires_at: Date | null }, quiet: () => Date | null): () => DeliveryHold | null {
    return () => {
      const until = quiet(), now = Date.now();
      if (delivery.expires_at && new Date(delivery.expires_at).getTime() <= now) return { status: 'expired', error: '投递准备完成时已超过有效期，结果仍保留。' };
      if (until && until.getTime() > now) return this.held(until, delivery);
      return null;
    };
  }
  /** A Feishu row standing in for a WeChat row (#315) is checked against that row rather than against the
   * notice's WeChat destination, then follows the order Feishu always had: quiet hours, then identity. The
   * WeChat row's own checks are untouched. */
  private async prepareStandIn(row: OutboxRow, selected: SelectedDelivery): Promise<PreparedDeliveryCheck> {
    const { delivery, notice, run } = selected, plan = run.snapshot.plan;
    const originalId = delivery.fallback_for_outbox_id == null ? null : Number(delivery.fallback_for_outbox_id);
    const original = originalId == null ? null : await this.delivery(originalId),
      originalRow = originalId == null ? null : await this.deps.repos().outbox.get(originalId);
    if (!plan || run.plan_id !== plan.id || notice.plan_id !== plan.id || notice.run_id !== run.id || delivery.run_id !== run.id || !original || !originalRow
      || original.delivery.fallback_for_outbox_id != null || original.delivery.notice_id !== notice.id || original.delivery.run_id !== run.id
      || !original.notice.destination || jsonFingerprint(original.notice.destination) !== jsonFingerprint(notice.destination)
      || originalRow.channel !== 'weixin'
      || row.association?.planId !== plan.id || row.association?.skillRunId !== run.id || row.association?.noticeId !== notice.id
      || row.association.inboxEventId || row.association.workItemId || row.association.workerRunId
      || !matchesStandIn(row, originalRow, delivery.fallback_first_index ?? 0,
        await this.deps.repos().planResults.fallbackCause(Number(originalRow.id), Number(row.id)))) {
      return { status: 'failed', error: '回退到飞书的投递与原微信投递的关联不符，未发送。' };
    }
    const ended = this.ended(selected); if (ended) return ended;
    const quietUntil = delivery.override_quiet ? null : await this.deps.silence.silentUntil();
    if (quietUntil && quietUntil.getTime() > Date.now()) return this.held(quietUntil, delivery);
    let target: string;
    try { target = await this.deps.access.fallbackTarget(); }
    catch (error) { return { status: 'failed', error: `固定投递目标核验失败：${(error as Error).message}` }; }
    if (target !== row.target) return { status: 'failed', error: '飞书主人已改变，回退未发送；请在电脑端核对。' };
    // The original request may have been resolved while the identity was read: recheck the original row too.
    if ((await this.deps.repos().outbox.get(originalId!))?.status !== 'redirected') return { status: 'failed', error: '投递准备期间原计划结果关联已变化，未发送。' };
    const changed = await this.changedSince(selected); if (changed) return changed;
    return this.finalCheck(delivery, () => quietUntil);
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

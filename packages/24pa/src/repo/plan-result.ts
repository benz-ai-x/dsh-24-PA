import type { PaDb, PaQueryer } from '../db.js';
import type { TaskPlanAuthorization } from '../task-plan.js';
import type { SkillRunRow } from './skill-run.js';
import type { TaskPlanRow } from './task-plan.js';
import { enqueueOutbox, type OutboxRow } from './outbox.js';
import { todoQueryFilters } from '../source-todo.js';
import { taskPlanFingerprint } from '../task-plan-access.js';
import { buildSpokenVariant } from '../spoken-result.js';
import { splitWeixinText } from '../weixin-protocol.js';
import { FALLBACK_HORIZON_MS, FALLBACK_MINIMUM_MS, fallbackGroup, fallbackKey, fallbackText, standingRows, undelivered, type FallbackCause, type PlanDeliveryRow } from '../plan-fallback.js';

export type PlanDeliveryStatus = 'not_requested' | 'suppressed' | 'pending' | 'sent' | 'partial' | 'limited' | 'failed' | 'unknown' | 'expired';
export interface PlanNotice {
  id: string; run_id: string; plan_id: string; kind: 'result' | 'failure' | 'attention' | 'stopped' | 'blocked';
  status: 'not_requested' | 'suppressed' | 'queued'; reason: string | null;
  destination: TaskPlanAuthorization['delivery']; created_at: Date;
}
export interface PlanDelivery {
  outbox_id: number; notice_id: string; run_id: string; component: 'text' | 'audio';
  expires_at: Date | null; override_quiet: boolean;
  /** Set on the Feishu row standing in for the WeChat row it names (#315). */
  fallback_for_outbox_id?: number | null;
  /** The lowest segment index redirected when this stand-in was created; only that segment's row carries the note. */
  fallback_first_index?: number | null;
}
/** #315: where a stand-in row goes. Without a Feishu owner the WeChat row is left as it is and the reason is recorded. */
export interface FallbackRequest { target: string | null }
/** A WeChat row the platform did not take (the query form of `undelivered()` in plan-fallback.ts, which
 * re-checks the same rows under lock), with no stand-in yet, not handled by the owner, not already recorded
 * as blocked, and still inside its validity (or the horizon of the notices that have none). */
const REDIRECTABLE = `o.channel = 'weixin' and o.status in ('limited', 'failed') and (o.status = 'limited' or o.attempts >= 3)
  and o.message_id is null and o.acceptance is null
  and not exists (select 1 from pa24.task_plan_delivery_change c where c.outbox_id = o.id
    and (c.record->>'actor' = 'owner' or c.record->>'op' = 'fallback_blocked'))
  and not exists (select 1 from pa24.delivery_review r where r.outbox_id = o.id)
  and (d.expires_at is not null and d.expires_at > $1
    or d.expires_at is null and exists (select 1 from pa24.skill_run r where r.id = d.run_id and coalesce(r.triggered_at, r.created_at) > $2))`;
const attention = (run: SkillRunRow) => ['waiting', 'needs_reconciliation'].includes(run.status);
const noticeId = (run: SkillRunRow, kind: PlanNotice['kind']) => `plan-result-${taskPlanFingerprint([run.id, kind, kind === 'attention' ? [run.status, run.progress] : null])}`;
export const deliveryFingerprint = (row: OutboxRow) => taskPlanFingerprint([row.id, row.status, row.message_id, row.acceptance, row.revision, row.attempts, row.last_error]);

/** A dispatched business Skill has one result keyed by work item and run, without a plan notice.
 * The run list, details and repair must all read the same original recipient and acceptance. */
export const SKILL_RESULT_MATCH = `o.dedup_key = 'workitem:' || r.work_item_id || ':result:run:' || r.id
  and r.plan_id is null and r.mode = 'business' and o.kind = 'text'
  and exists (select 1 from pa24.work_item w join pa24.routing_decision d on d.id = w.decision_id
    where w.id = r.work_item_id and w.execution_mode = 'skill' and d.kind = 'accept' and d.work_item_id = w.id
      and o.channel = w.origin and ((w.origin = 'feishu' and w.delivery = 'feishu:' || o.target)
        or (w.origin = 'local' and w.parent_session_id = o.target)))`;

export const SKILL_RESULT_STATUS = `case when o.status = 'sending' then 'pending' when o.status = 'redirected' then 'failed'
  else coalesce(o.status, r.delivery_status) end`;

const SKILL_OPERATION = `(a.work_item_id in (r.work_item_id, r.session_id)
  or a.work_item_id in (select s.session_id from pa24.skill_run_session s where s.run_id = r.id))`;

/** The same work item can have several runs. Only a matching write started during this
 * run can repair a failed tool call. A past write can never vouch for a later read. */
const RECOVERED_SKILL_WRITE = `(c.status = 'failed' and exists (
  select 1 from pa24.action_operation a where ${SKILL_OPERATION}
    and a.created_at between c.created_at and c.updated_at and a.status = 'succeeded' and a.receipt is not null
    and case c.arguments->>'action'
      when 'calendar_create' then a.action in ('calendar.create', 'wecom_calendar.create')
      when 'calendar_update' then a.action in ('calendar.update', 'wecom_calendar.update')
      when 'calendar_cancel' then a.action in ('calendar.cancel', 'wecom_calendar.cancel')
      when 'calendar_reminders' then a.action = 'calendar.reminders'
      when 'task_create' then a.action in ('task.create', 'wecom_todo.create')
      when 'task_update' then a.action in ('task.update', 'wecom_todo.update')
      when 'task_cancel' then a.action in ('task.delete', 'wecom_todo.delete')
      when 'task_complete' then a.action in ('task.complete', 'wecom_todo.finish')
      else false end))`;

// A source query may return normally even on total failure. A verified empty
// list still counts. Keep the original operation and the original call together.
const SKILL_CALL_CONFIRMED = `(${RECOVERED_SKILL_WRITE} or (c.status = 'returned' and c.result is not null
  and coalesce(c.result->'value'->>'status', '') not in ('rejected', 'failed')
  and coalesce(c.result->'value'->'businessExecuted', 'true') <> 'false'
  and (c.arguments->>'action' not in ('task_list', 'calendar_query', 'calendar_busy')
    or (c.result->'value'->'fresh' = 'true' and c.result->'value'->'complete' = 'true'))))`;

// A rejected task_list filter has not run. It may be corrected for the same
// source and query. An authorization refusal is not a validation error.
function correctedTaskQuery(request: Record<string, unknown>, later: Record<string, unknown>[]): boolean {
  const { invalid } = todoQueryFilters(request);
  if (!invalid.length) return false;
  return later.some(candidate => {
    const corrected = { ...request };
    for (const field of invalid) corrected[field] = candidate[field];
    return taskPlanFingerprint(corrected) === taskPlanFingerprint(candidate);
  });
}

/** The details and the retry transaction both require the original result and settled operations. */
const SKILL_RESULT_CONFIRMED = `(r.status = 'completed' and trim(coalesce(r.result, '')) <> ''
  and not exists (select 1 from pa24.skill_run_call c where c.run_id = r.id and c.status in ('running', 'unknown'))
  and not exists (select 1 from pa24.action_operation a where ${SKILL_OPERATION}
    and (a.status <> 'succeeded' or a.receipt is null)))`;

function aggregate(notice: PlanNotice, rows: PlanDeliveryRow[]): PlanDeliveryStatus {
  const effective = standingRows(rows);
  if (notice.status !== 'queued') return notice.status;
  if (!effective.length) return 'failed';
  if (effective.every(row => row.status === 'sent')) return 'sent';
  if (effective.some(row => row.status === 'sent')) return 'partial';
  if (effective.some(row => row.status === 'unknown')) return 'unknown';
  if (effective.some(row => row.status === 'limited')) return 'limited';
  if (effective.some(row => ['pending', 'sending'].includes(row.status))) return 'pending';
  if (effective.every(row => row.status === 'expired')) return 'expired';
  return 'failed';
}

/** Completion accounting, the comparison baseline and notification intents
 * share a transaction. Sending and repairing delivery never execute a Skill. */
export class PlanResultRepo {
  constructor(private readonly db: PaDb) {}

  async reconcile(): Promise<void> {
    const plans = (await this.db.query<{ plan_id: string }>(`select distinct r.plan_id from pa24.skill_run r where r.plan_id is not null and
      (r.status in ('waiting', 'needs_reconciliation') or (r.status in ('completed', 'failed', 'timed_out', 'stopped')
        and not exists (select 1 from pa24.task_plan_run_outcome o where o.run_id = r.id)))`)).rows;
    for (const row of plans) await this.db.withTransaction(tx => this.settlePlan(row.plan_id, tx));
    // A blocked first segment cannot prevent later unsent segments from
    // expiring. Do not erase a dispatched unknown or a recorded receipt.
    await this.db.query(`update pa24.outbox set status = 'expired', revision = revision + 1,
      last_error = '普通结果超过本次触发的投递有效期，结果仍保留。', next_attempt_at = null
      where status in ('pending', 'limited', 'failed') and message_id is null and acceptance is null
        and id in (select outbox_id from pa24.task_plan_delivery where expires_at <= $1)`, [new Date()]);
    const deliveries = (await this.db.query<{ id: string }>(`select id from pa24.skill_run r where r.plan_id is not null and r.delivery_status in ('pending', 'partial', 'limited', 'failed')
      or exists (select 1 from pa24.task_plan_delivery d where d.run_id = r.id and d.fallback_for_outbox_id is not null)`)).rows;
    for (const run of deliveries) await this.refresh(run.id);
  }

  async settlePlan(id: string, tx: PaQueryer): Promise<void> {
    const plan = (await tx.query<TaskPlanRow>('select * from pa24.digest_plan where id = $1 for update', [id])).rows[0];
    if (!plan) return;
    // Include and lock unfinished runs too: a concurrent terminal transition
    // cannot fall between failure accounting and the next trigger's overlap
    // check. Already accounted terminal history needs no repeated row locks.
    const runs = (await tx.query<SkillRunRow>(`select * from pa24.skill_run r where plan_id = $1 and
      not exists (select 1 from pa24.task_plan_run_outcome o where o.run_id = r.id) order by created_at, id for update`, [id])).rows;
    for (const run of runs) {
      if (!run.snapshot.plan) continue;
      if (attention(run)) {
        await this.notice(tx, run, 'attention');
        await this.refresh(run.id, tx);
        continue;
      }
      if (!['completed', 'failed', 'timed_out', 'stopped'].includes(run.status)) continue;
      const resultHash = run.status === 'completed' ? taskPlanFingerprint(run.result ?? '') : null;
      const recorded = await tx.query(`insert into pa24.task_plan_run_outcome (run_id, plan_id, status, result_hash)
        values ($1,$2,$3,$4) on conflict (run_id) do nothing returning run_id`, [run.id, id, run.status, resultHash]);
      if (!recorded.rowCount) continue;
      if (run.status === 'completed') {
        const changed = resultHash !== plan.last_success_hash;
        plan.failure_count = 0; plan.last_success_hash = resultHash;
        await tx.query('update pa24.digest_plan set failure_count = 0, last_success_hash = $2, updated_at = now() where id = $1', [id, resultHash]);
        const mode = run.snapshot.plan.configuration.delivery.mode;
        await this.notice(tx, run, 'result', mode === 'errors' ? '计划仅通知异常，本次结果已保存。'
          : mode === 'changed' && !changed ? '完整结果正文与最近成功结果相同，已保存而不推送。' : undefined);
      } else if (run.status === 'failed' || run.status === 'timed_out') {
        plan.failure_count++;
        await tx.query('update pa24.digest_plan set failure_count = $2, updated_at = now() where id = $1', [id, plan.failure_count]);
        const stopped = plan.failure_count >= 3;
        if (stopped) {
          await tx.query(`insert into pa24.task_plan_block (plan_id, key, kind, reason) values ($1,'failures','failures',$2)
            on conflict (plan_id, key) do update set reason = excluded.reason`, [id, `连续 ${plan.failure_count} 次最终执行失败，请处理后明确解除此阻断。`]);
          await tx.query("update pa24.digest_plan set status = 'paused', revision = revision + 1, updated_at = now() where id = $1", [id]);
        }
        await this.notice(tx, run, 'failure', undefined, stopped ? '计划已因连续失败暂停；主人启停选择保留。' : undefined);
      } else if (run.stop_reason === 'blocked') await this.notice(tx, run, 'blocked', undefined, '本次未启动，须修复原计划的权限或依赖；不计入连续失败。');
      else await this.notice(tx, run, 'stopped', '主人已停止运行，不计入连续失败。');
      await this.refresh(run.id, tx);
    }
  }

  private async notice(tx: PaQueryer, run: SkillRunRow, kind: PlanNotice['kind'], suppressed?: string, extra?: string): Promise<void> {
    const plan = run.snapshot.plan!, id = noticeId(run, kind), configuration = plan.configuration;
    const destination = plan.authorization.delivery;
    const status = !destination || configuration.delivery.channel === 'none' ? 'not_requested' : suppressed ? 'suppressed' : 'queued';
    const added = await tx.query(`insert into pa24.task_plan_notice (id, run_id, plan_id, kind, status, reason, destination)
      values ($1,$2,$3,$4,$5,$6,$7) on conflict (id) do nothing returning id`,
    [id, run.id, plan.id, kind, status, suppressed ?? (status === 'not_requested' ? '计划选择仅保存结果。' : null), destination ? JSON.stringify(destination) : null]);
    if (!added.rowCount || status !== 'queued' || !destination) return;
    const label = kind === 'result' ? '执行结果' : kind === 'failure' ? '执行未完成' : '需要处理';
    const body = kind === 'result' ? run.result ?? '' : run.progress ?? run.status;
    const text = `24私助 · ${plan.title}\n${label}\n${body}${extra ? `\n${extra}` : ''}\n\nSkill 版本：${run.version_id}\n运行：${run.id}`
      + (kind !== 'result' ? '\n请在24私助工作区的运行记录中处理，后续触发不会替代本次核对。' : '');
    const components: Array<'text' | 'audio'> = kind === 'result' && configuration.delivery.voice && destination.channel === 'feishu' ? ['text', 'audio'] : ['text'];
    for (const component of components) {
      const parts = destination.channel === 'weixin' ? splitWeixinText(text) : [component === 'audio' ? buildSpokenVariant(body) : text];
      for (const [index, part] of parts.entries()) {
        const queued = await enqueueOutbox(tx, { dedupKey: `${id}:${component}${destination.channel === 'weixin' ? `:segment:${index}` : ''}`,
          channel: destination.channel, target: destination.target, kind: component, content: { text: part },
          ...(destination.channel === 'weixin' ? {
            deliveryTarget: { accountId: destination.accountId, ownerId: destination.ownerId, generation: destination.generation, sessionId: destination.sessionId },
            association: { planId: plan.id, skillRunId: run.id, noticeId: id }, segmentGroup: id, segmentIndex: index,
          } : {}) });
        const expiresAt = kind === 'result' ? new Date(new Date(run.triggered_at ?? run.created_at).getTime() + configuration.deliveryTtlMs) : null;
        await tx.query(`insert into pa24.task_plan_delivery (outbox_id, notice_id, run_id, component, expires_at, override_quiet)
          values ($1,$2,$3,$4,$5,$6) on conflict (outbox_id) do nothing`,
        [queued.row.id, id, run.id, component, expiresAt, kind === 'result' && configuration.delivery.overrideQuiet]);
      }
    }
  }

  /** #315: whether any WeChat row is waiting for a Feishu row to stand in for it. Asked before the Feishu
   * owner is resolved, so a tick with nothing to redirect does not resolve it. */
  async hasRedirectable(): Promise<boolean> {
    // The cheap test keeps the dispatcher tick from running the full query when nothing is waiting.
    if (!(await this.db.query(`select 1 from pa24.outbox o where o.channel = 'weixin' and o.status in ('limited', 'failed') limit 1`)).rows.length) return false;
    return (await this.waiting()).length > 0;
  }
  /** The notices with a WeChat row that may be redirected now. */
  private async waiting(): Promise<string[]> {
    const now = Date.now();
    return (await this.db.query<{ notice_id: string }>(`select distinct d.notice_id from pa24.task_plan_delivery d
      join pa24.outbox o on o.id = d.outbox_id join pa24.task_plan_notice n on n.id = d.notice_id
      where d.fallback_for_outbox_id is null and n.status = 'queued' and ${REDIRECTABLE}`,
    [new Date(now + FALLBACK_MINIMUM_MS), new Date(now - FALLBACK_HORIZON_MS)])).rows.map(row => row.notice_id);
  }

  /** #315: a WeChat row the platform did not take gets a Feishu row standing in for it under the same notice.
   * The original keeps its recipient and binding and is closed as `redirected`, so it is never sent twice.
   * One transaction per notice: either every stand-in of the notice is recorded, or none. */
  async redirect(request: FallbackRequest): Promise<void> {
    const now = new Date();
    for (const waitingNotice of await this.waiting()) {
      try {
        // The run's stored status follows at once, so a stand-in held by quiet hours already reads as pending.
        const runId = await this.db.withTransaction(tx => this.standIn(tx, { noticeId: waitingNotice, target: request.target, now, actor: 'system' }));
        if (runId) await this.refresh(runId);
      } catch (error) { console.warn(`[pa24] 回退到飞书未记录，下次对账再试：${(error as Error).message}`); }
    }
  }

  /** Closes WeChat rows as redirected and records the Feishu rows standing in for them. `only` names the one
   * row the owner asked about; the segments after it follow because WeChat can no longer send them. */
  private async standIn(tx: PaQueryer, input: { noticeId: string; target: string | null; now: Date; actor: 'system' | 'owner';
    only?: OutboxRow; request?: { id: string; hash: string } }): Promise<string | null> {
    const { noticeId, target, now, actor, only, request } = input;
    const notice = (await tx.query<PlanNotice>('select * from pa24.task_plan_notice where id = $1', [noticeId])).rows[0];
    const run = notice ? (await tx.query<SkillRunRow>('select * from pa24.skill_run where id = $1', [notice.run_id])).rows[0] : undefined;
    if (!notice || !run || !notice.destination || notice.destination.channel !== 'weixin') { if (only) throw new Error('只有微信目标的投递可以改由飞书送达。'); return null; }
    const rows: PlanDeliveryRow[] = [];
    for (const linked of (await tx.query<PlanDelivery>('select * from pa24.task_plan_delivery where notice_id = $1 order by outbox_id', [noticeId])).rows) {
      // Lock each mutable receipt, as `repair` does, before reading what the dispatcher may have settled.
      const outbox = (await tx.query<OutboxRow>('select * from pa24.outbox where id = $1 for update', [linked.outbox_id])).rows[0];
      if (outbox) rows.push({ ...linked, outbox });
    }
    const originals = rows.filter(row => row.fallback_for_outbox_id == null)
      .sort((a, b) => (a.outbox.segment_index ?? 0) - (b.outbox.segment_index ?? 0) || Number(a.outbox_id) - Number(b.outbox_id));
    const startedAt = new Date(run.triggered_at ?? run.created_at);
    // Whatever the owner already did to a row (plan panel or WeChat card) keeps the system out of it.
    const handled = new Set([
      ...(await tx.query<{ outbox_id: number }>(`select c.outbox_id from pa24.task_plan_delivery_change c
        join pa24.task_plan_delivery d on d.outbox_id = c.outbox_id where d.notice_id = $1 and c.record->>'actor' = 'owner'`, [noticeId])).rows,
      ...(await tx.query<{ outbox_id: number }>(`select r.outbox_id from pa24.delivery_review r
        join pa24.task_plan_delivery d on d.outbox_id = r.outbox_id where d.notice_id = $1`, [noticeId])).rows,
    ].map(row => Number(row.outbox_id)));
    const within = (row: PlanDeliveryRow): boolean => row.expires_at ? new Date(row.expires_at).getTime() > now.getTime() + FALLBACK_MINIMUM_MS : startedAt.getTime() > now.getTime() - FALLBACK_HORIZON_MS;
    let chosen: PlanDeliveryRow[];
    if (only) {
      const row = originals.find(item => Number(item.outbox_id) === Number(only.id));
      if (!row || row.outbox.status === 'redirected') throw new Error('此投递已经回退到飞书，不能重复改投。');
      if (!['failed', 'limited', 'pending'].includes(row.outbox.status) || row.outbox.message_id || row.outbox.acceptance) throw new Error('只有明确未发送的投递可以改由飞书送达；未知结果须先核对。');
      if (!within(row)) throw new Error('此投递已超过有效期或时限，不能改由飞书送达。');
      chosen = [row];
    } else chosen = originals.filter(row => undelivered(row.outbox) && !handled.has(Number(row.outbox_id)) && within(row));
    if (!chosen.length) return null;
    if (!target && actor === 'owner') throw new Error('未配置飞书主人，无法改由飞书送达。');
    // The dispatcher only claims a segment once every earlier one was sent, so the pending segments after a
    // redirected one can no longer go out over WeChat. They stand in with it and keep their own text.
    // The rows the step is about: the undelivered one, or the one the owner named. Anything joined below is a
    // segment that follows one of them.
    const primary = new Set(chosen.map(row => Number(row.outbox_id)));
    const chosenIds = new Set(primary);
    for (const row of originals) {
      if (chosenIds.has(Number(row.outbox_id)) || handled.has(Number(row.outbox_id)) || row.outbox.status !== 'pending' || row.outbox.message_id || row.outbox.acceptance) continue;
      if (chosen.some(item => (item.outbox.segment_index ?? 0) < (row.outbox.segment_index ?? 0) && (row.outbox.segment_group ?? null) === (item.outbox.segment_group ?? null))) { chosen.push(row); chosenIds.add(Number(row.outbox_id)); }
    }
    chosen.sort((a, b) => (a.outbox.segment_index ?? 0) - (b.outbox.segment_index ?? 0));
    const firstIndex = Math.min(...chosen.map(row => row.outbox.segment_index ?? 0));
    for (const row of chosen) {
      const id = Number(row.outbox_id), index = row.outbox.segment_index ?? 0, revision = row.outbox.revision ?? 0;
      const cause: FallbackCause = actor === 'owner' ? 'owner' : row.outbox.status === 'limited' ? 'limited' : 'failed';
      let standInId: number | null = null;
      if (target) {
        standInId = Number((await enqueueOutbox(tx, { dedupKey: fallbackKey(noticeId, index), channel: 'feishu', target, kind: 'text',
          content: { text: fallbackText(row.outbox, firstIndex, cause) }, association: row.outbox.association ?? undefined,
          segmentGroup: fallbackGroup(noticeId), segmentIndex: index })).row.id);
        await tx.query(`insert into pa24.task_plan_delivery (outbox_id, notice_id, run_id, component, expires_at, override_quiet, fallback_for_outbox_id, fallback_first_index)
          values ($1,$2,$3,'text',$4,$5,$6,$7) on conflict (outbox_id) do nothing`, [standInId, noticeId, notice.run_id, row.expires_at, row.override_quiet, id, firstIndex]);
        await tx.query(`update pa24.outbox set status = 'redirected', revision = revision + 1, next_attempt_at = null where id = $1`, [id]);
      }
      await tx.query('insert into pa24.task_plan_delivery_change (request_id, request_hash, outbox_id, record) values ($1,$2,$3,$4)',
        // The owner's own request id covers the row they asked about; the segments after it keep their own ids.
        [request && Number(only?.id) === id ? request.id : `${target ? 'fallback' : 'fallback-blocked'}:${id}:${revision}`,
          request && Number(only?.id) === id ? request.hash : deliveryFingerprint(row.outbox), id, JSON.stringify({ actor, op: target ? 'fallback' : 'fallback_blocked',
          outboxId: id, fallbackOutboxId: standInId, fallbackTarget: target, before: row.outbox,
          ...(target && index === firstIndex ? { cause } : {}),
          ...(request && Number(only?.id) === id ? { requestId: request.id } : {}),
          // A segment after the one the step is about was never tried over WeChat: once an earlier segment was
          // held it could not go out, whether or not a Feishu owner was there to stand in for it.
          reason: !primary.has(id) ? (target ? '前段已回退到飞书，这一段经微信也无法发出，一并回退。' : '前段未能送达，这一段经微信也无法发出；未配置飞书主人，无法回退。')
            : !target ? '微信未能送达，且未配置飞书主人，无法回退。'
            : actor === 'owner' ? '本人选择改由飞书送达。' : '微信未能送达，改由飞书送达。' })]);
    }
    return notice.run_id;
  }

  /** Redirects recorded before the explanation was added keep the
   * original shorter wording. The outgoing text never chooses its own format. */
  async fallbackCause(originalId: number, replacementId: number): Promise<FallbackCause | undefined> {
    const { rows } = await this.db.query<{ record: { cause?: string; fallbackOutboxId: number } }>(
      `select record from pa24.task_plan_delivery_change where outbox_id = $1 and record->>'op' = 'fallback'`, [originalId]);
    const record = rows[0]?.record;
    if (rows.length !== 1 || !record || Number(record.fallbackOutboxId) !== replacementId) throw new Error('回退记录与原微信投递不一致。');
    if (record.cause !== undefined && record.cause !== 'owner' && record.cause !== 'failed' && record.cause !== 'limited')
      throw new Error('原投递未送达的原因无法核对。');
    return record.cause;
  }

  async delivery(outboxId: number) {
    const delivery = (await this.db.query<PlanDelivery>('select * from pa24.task_plan_delivery where outbox_id = $1', [outboxId])).rows[0];
    if (!delivery) return null;
    const notice = (await this.db.query<PlanNotice>('select * from pa24.task_plan_notice where id = $1', [delivery.notice_id])).rows[0];
    const run = (await this.db.query<SkillRunRow>('select * from pa24.skill_run where id = $1', [delivery.run_id])).rows[0];
    if (!notice || !run) throw new Error('投递缺少原运行依据，未发送。');
    return { delivery, notice, run, obsolete: notice.kind === 'attention' && (!attention(run) || notice.id !== noticeId(run, 'attention')) };
  }

  /** Check each original business request independently. SQLite stores JSON as text
   * and timestamps to milliseconds. Use the same stable order as Worker evidence and
   * a canonical fingerprint so key order never changes the identity of a retry. */
  private async skillCallsConfirmed(runId: string, tx: PaQueryer): Promise<boolean> {
    const order = this.db.kind === 'sqlite' ? 'c.rowid' : 'c.call_id';
    const calls = (await tx.query<{ request: string | Record<string, unknown>; confirmed: boolean; invalid_filter: boolean }>(
      `select c.arguments as request, ${SKILL_CALL_CONFIRMED} as confirmed,
        (c.status = 'returned' and c.arguments->>'action' = 'task_list'
          and c.result->'value'->>'status' = 'rejected' and c.result->'value'->'businessExecuted' = 'false'
          and c.result->'value'->'allowedActions' is null) as invalid_filter
       from pa24.skill_run_call c join pa24.skill_run r on r.id = c.run_id
       where c.run_id = $1 and c.tool = 'pa24_work'
         and coalesce(c.arguments->>'action', '') not in ('skill_run', 'skill_resource', 'skill_wait')
       order by c.created_at desc, ${order} desc`, [runId])).rows;
    const success = new Set<string>(), taskQueries: Record<string, unknown>[] = [];
    for (const call of calls) {
      const args = typeof call.request === 'string' ? JSON.parse(call.request) : call.request;
      const key = taskPlanFingerprint(args);
      if (success.has(key)) continue;
      if (!call.confirmed) {
        if (call.invalid_filter && correctedTaskQuery(args, taskQueries)) continue;
        return false;
      }
      success.add(key);
      if (args.action === 'task_list') taskQueries.push(args);
    }
    return true;
  }

  async skillResult(runId: string, tx: PaQueryer = this.db) {
    // Keep outbox as the first FROM so SQLite decodes the acceptance used by deliveryFingerprint.
    const result = (await tx.query<OutboxRow & { delivery_status: PlanDeliveryStatus; confirmed: boolean }>(
      `select o.*, ${SKILL_RESULT_STATUS} as delivery_status, r.confirmed from pa24.outbox o
       join (select r.*, ${SKILL_RESULT_CONFIRMED} as confirmed from pa24.skill_run r where r.id = $1) r
       on ${SKILL_RESULT_MATCH}`, [runId])).rows[0];
    if (!result) return [];
    const { delivery_status: deliveryStatus, confirmed, ...row } = result;
    return [{ id: row.dedup_key, deliveryStatus, businessConfirmed: !!confirmed && await this.skillCallsConfirmed(runId, tx), fallback: false, kind: 'work_result' as const,
      deliveries: [{ outbox_id: row.id, component: row.kind, outbox: row, fingerprint: deliveryFingerprint(row) }] }];
  }

  async inspect(runId: string, tx: PaQueryer = this.db) {
    const notices = (await tx.query<PlanNotice>('select * from pa24.task_plan_notice where run_id = $1 order by created_at, id', [runId])).rows;
    const deliveries = (await tx.query<PlanDelivery>('select * from pa24.task_plan_delivery where run_id = $1 order by outbox_id', [runId])).rows;
    const outbox = (await tx.query<OutboxRow>('select o.* from pa24.outbox o join pa24.task_plan_delivery d on d.outbox_id = o.id where d.run_id = $1 order by o.id', [runId])).rows;
    const changes = (await tx.query<{ outbox_id: number; record: Record<string, unknown>; created_at: Date }>(
      // A manual fallback can immediately follow an unknown-delivery
      // review in the same SQLite millisecond. UUID order is not chronology.
      `select c.* from pa24.task_plan_delivery_change c join pa24.task_plan_delivery d on d.outbox_id = c.outbox_id
        where d.run_id = $1 order by c.created_at, ${this.db.kind === 'sqlite' ? 'c.rowid' : 'c.request_id'}`, [runId])).rows;
    return notices.map(notice => {
      const rows = deliveries.filter(row => row.notice_id === notice.id).map(row => {
        const saved = outbox.find(item => Number(item.id) === Number(row.outbox_id));
        if (!saved) throw new Error('投递记录不完整，请检查原始账本。');
        return { ...row, outbox: saved, fingerprint: deliveryFingerprint(saved), changes: changes.filter(change => Number(change.outbox_id) === Number(row.outbox_id)) };
      });
      return { ...notice, deliveryStatus: aggregate(notice, rows), deliveries: rows, fallback: rows.some(row => row.fallback_for_outbox_id != null) };
    });
  }
  async repair(input: { requestId: string; requestHash: string; runId: string; outboxId: number; fingerprint: string;
    op: 'retry' | 'review' | 'fallback'; outcome?: 'sent' | 'not_sent'; evidence?: string; messageId?: string; target?: string | null }): Promise<void> {
    if (input.op !== 'retry' && input.op !== 'review' && input.op !== 'fallback') throw new Error('投递操作无效。');
    await this.db.withTransaction(async tx => {
      // Lock the immutable intent first, then its mutable delivery receipt.
      const linked = (await tx.query<PlanDelivery>('select * from pa24.task_plan_delivery where outbox_id = $1 for update', [input.outboxId])).rows[0];
      if (!linked || linked.run_id !== input.runId) {
        const worker = (await tx.query<{ id: string }>(`select r.id from pa24.worker_run r join pa24.outbox o on o.dedup_key = r.outbox_key
          where r.id = $1 and o.id = $2 for update`, [input.runId, input.outboxId])).rows[0];
        // The result of a managed business Skill's run (#352): queued for the work it was accepted for, under the run's own id.
        if (!worker) {
          const skill = (await tx.query<{ confirmed: boolean }>(`select ${SKILL_RESULT_CONFIRMED} as confirmed
            from pa24.skill_run r join pa24.outbox o on ${SKILL_RESULT_MATCH}
            where r.id = $1 and o.id = $2 for update`, [input.runId, input.outboxId])).rows[0];
          if (!skill) throw new Error('投递不属于此运行。');
          if (input.op === 'retry' && (!skill.confirmed || !await this.skillCallsConfirmed(input.runId, tx))) throw new Error('缺少原业务成功证据，不能补投此结果。');
        }
      }
      const prior = (await tx.query<{ request_hash: string }>('select request_hash from pa24.task_plan_delivery_change where request_id = $1', [input.requestId])).rows[0];
      if (prior) { if (prior.request_hash !== input.requestHash) throw new Error('投递操作标识已用于其他内容。'); return; }
      const row = (await tx.query<OutboxRow>('select * from pa24.outbox where id = $1 for update', [input.outboxId])).rows[0];
      if (!row || deliveryFingerprint(row) !== input.fingerprint) throw new Error('投递回执已变化，请刷新后处理。');
      if (input.op === 'retry' && (!['failed', 'limited'].includes(row.status) || row.message_id || row.acceptance)) throw new Error('只有明确未发送的失败或受限结果可补投；未知结果须先核对。');
      if (input.op === 'retry' && (input.outcome !== undefined || input.messageId !== undefined)) throw new Error('补投不能附带新的送达结论。');
      if (input.op === 'fallback') {
        // The owner chose a Feishu stand-in for this row. The stand-in records the request itself, with
        // the owner's request id, so a repeated request changes nothing.
        if (!linked) throw new Error('投递不属于此运行。');
        if (row.channel !== 'weixin' || row.status === 'redirected') throw new Error('只有微信目标的投递可以改由飞书送达，且只能一次。');
        await this.standIn(tx, { noticeId: linked.notice_id, target: input.target ?? null, now: new Date(), actor: 'owner', only: row,
          request: { id: input.requestId, hash: input.requestHash } });
        return;
      }
      if (input.op === 'review' && (row.status !== 'unknown' || row.message_id || row.acceptance)) throw new Error('此投递无需未知结果核对，请刷新。');
      if (input.op === 'review' && (!input.evidence?.trim() || !['sent', 'not_sent'].includes(input.outcome ?? ''))) throw new Error('请填写本人核对依据并明确是否收到原投递。');
      if (input.op === 'review' && input.outcome === 'sent' && row.channel !== 'weixin' && !input.messageId?.trim()) throw new Error('确认送达还须填写原平台消息 ID。');
      await tx.query('insert into pa24.task_plan_delivery_change (request_id, request_hash, outbox_id, record) values ($1,$2,$3,$4)',
        [input.requestId, input.requestHash, input.outboxId, JSON.stringify({ actor: 'owner', ...input, before: row })]);
      // A not-sent review only resolves uncertainty. Retrying remains a
      // separate explicit action, with the original recipient and deadline.
      const status = input.op === 'retry' || input.outcome === 'sent' ? 'pending' : 'failed';
      await tx.query(`update pa24.outbox set status = $2, message_id = $3, next_attempt_at = null,
        attempts = case when $4 then 0 else attempts end, last_error = $5, acceptance = $6, revision = revision + 1 where id = $1`,
      [input.outboxId, status, input.outcome === 'sent' ? input.messageId ?? null : null, input.op === 'retry',
        input.op === 'retry' ? '主人明确补投原结果。' : `主人核对：${input.evidence}`,
        input.outcome === 'sent' && row.channel === 'weixin' ? JSON.stringify({ basis: 'owner_visible', at: new Date().toISOString() }) : null]);
    });
    await this.refresh(input.runId);
  }
  async refresh(runId: string, tx: PaQueryer = this.db): Promise<void> {
    const notices = await this.inspect(runId, tx);
    const latest = notices.find(notice => notice.kind !== 'attention') ?? notices.at(-1);
    await tx.query('update pa24.skill_run set delivery_status = $2 where id = $1', [runId, latest?.deliveryStatus ?? 'not_requested']);
  }
}

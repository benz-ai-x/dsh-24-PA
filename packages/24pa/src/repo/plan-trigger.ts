import type { PaDb, PaQueryer } from '../db.js';
import { SkillRunRepo, type SkillRunAdmission, type SkillRunRow } from './skill-run.js';
import { TaskPlanRepo, type TaskPlanRow } from './task-plan.js';
import { lockPlanSkill } from './skill.js';
import { planAuthorizationFingerprint, taskPlanFingerprint } from '../task-plan-access.js';
import type { TaskPlanAuthorization, TaskPlanConfiguration } from '../task-plan.js';
import { readLedgerOwner } from './ledger.js';
import { PlanResultRepo } from './plan-result.js';

type Reason = 'preauthorized' | 'plan_changed' | 'inactive' | 'legacy_window' | 'expired' | 'superseded' | 'overlap' | 'cancelled' | 'future' | 'blocked';
interface AuthorizationRef {
  hash: string; checkedAt: string; changeId: string | null; revision: number | null;
}
export interface PlanDecision {
  id: string; policyVersion: 1; workspaceId: string | null; origin: 'schedule.occurred' | 'manual.requested';
  decidedAt: string; kind: 'accepted' | 'rejected' | 'skipped' | 'expired'; reasonCode: Reason;
  planRevision: number; configurationHash: string; authorization: AuthorizationRef | null;
  verifiedAt: string | null; workItemId: string | null; runId: string | null; fromRunId: string | null;
}
interface PlanSnapshot {
  configuration?: TaskPlanConfiguration; authorization?: TaskPlanAuthorization | null;
  nativeInput?: { encoding: string; jsonBase64: string }; sessionId?: string; scheduleId?: string;
  messageId?: string; triggeredAt?: string; requestHash?: string; decision?: PlanDecision;
}
export interface PlanTriggerRow {
  id: string; plan_id: string; generation: string; occurrence: string; source: 'schedule' | 'manual';
  status: 'queued' | 'started' | 'skipped' | 'rejected' | 'expired'; reason: string | null; run_id: string | null;
  snapshot: PlanSnapshot; created_at: Date; updated_at: Date;
}
export interface PlanTriggerInput {
  plan: TaskPlanRow; source: 'schedule' | 'manual'; generation: string; occurrence: string; triggeredAt: Date;
  scheduleId?: string; messageId?: string; sessionId: string; rejection?: string;
  rejectionCode?: 'cancelled' | 'future'; skipReason?: string; nativeMessage?: unknown; requestHash?: string;
  admission?: SkillRunAdmission;
}
export const planTriggerId = (planId: string, generation: string, occurrence: string) => `trigger-${taskPlanFingerprint([planId, generation, occurrence])}`;

// The mutable state (started, cancelled before launch, etc.) is deliberately
// outside this identity. The original input, choice and destination stay bound.
export const planDecisionId = (id: string, snapshot: PlanSnapshot, decision: Omit<PlanDecision, 'id'>) =>
  `plan-decision-${taskPlanFingerprint([id, { ...snapshot, decision: undefined }, { ...decision, id: undefined }])}`;

/** An occurrence and its Run are admitted in the same business transaction.
 * Skips and rejected/expired triggers remain events, never fictional Runs. */
export class PlanTriggerRepo {
  constructor(private readonly db: PaDb) {}
  async get(id: string, tx: PaQueryer = this.db): Promise<PlanTriggerRow | null> {
    return (await tx.query<PlanTriggerRow>('select * from pa24.plan_trigger where id = $1', [id])).rows[0] ?? null;
  }
  async repeated(id: string, hash: string | undefined, options: { tx?: PaQueryer; legacyHash?: string } = {}) {
    const { tx = this.db, legacyHash = hash } = options;
    const trigger = await this.get(id, tx);
    if (!trigger) return null;
    if (trigger.snapshot.requestHash !== hash && trigger.snapshot.requestHash !== legacyHash)
      throw new Error('触发操作标识已用于其他内容。');
    const run = trigger.run_id ? (await tx.query<SkillRunRow>(
      'select * from pa24.skill_run where id = $1 and request_id = $2 and plan_id = $3', [trigger.run_id, id, trigger.plan_id])).rows[0] : null;
    if (trigger.run_id && !run) throw new Error('原运行与发生记录不符。');
    return { trigger, run: run ?? null, repeated: true };
  }
  async workspaceId(tx: PaQueryer = this.db) {
    return (await readLedgerOwner(tx))?.workspace_id ?? null;
  }
  private async grant(tx: PaQueryer, plan: TaskPlanRow): Promise<AuthorizationRef | null> {
    const grant = plan.task_authorization;
    if (!grant) return null;
    // Further settings and pause receipts can carry the same grant. Pin
    // the earliest exact witness once, then use its primary key on every read.
    const hash = planAuthorizationFingerprint(grant);
    const rows = (await tx.query<{ request_id: string; result: TaskPlanRow }>(`select request_id, result from pa24.task_plan_change
      where result->>'id' = $1 and result->'task_authorization'->>'checkedAt' = $2 and result->>'revision' <= $3
      order by result->>'revision', created_at, request_id`, [plan.id, grant.checkedAt, plan.revision])).rows;
    const witness = rows.find(({ result }) => result.task_authorization && planAuthorizationFingerprint(result.task_authorization) === hash);
    return { hash, checkedAt: grant.checkedAt, changeId: witness?.request_id ?? null, revision: witness?.result.revision ?? null };
  }
  async authorized(planId: string, revision: number, ref: AuthorizationRef): Promise<boolean> {
    if (!ref.changeId || !ref.revision || ref.revision > revision) return false;
    const saved = (await this.db.query<{ result: TaskPlanRow | null }>(
      'select result from pa24.task_plan_change where request_id = $1', [ref.changeId])).rows[0]?.result;
    return saved?.id === planId && saved.revision === ref.revision && !!saved.task_authorization
      && saved.task_authorization.checkedAt === ref.checkedAt && planAuthorizationFingerprint(saved.task_authorization) === ref.hash;
  }
  async outcome(runId: string) {
    return (await this.db.query<{ plan_id: string; status: string; result_hash: string | null }>(
      'select plan_id, status, result_hash from pa24.task_plan_run_outcome where run_id = $1', [runId])).rows[0];
  }
  private async decision(tx: PaQueryer, input: PlanTriggerInput, id: string, snapshot: PlanSnapshot,
    status: Exclude<PlanTriggerRow['status'], 'started'>, reasonCode: Reason, run: SkillRunRow | null): Promise<PlanDecision> {
    const workspaceId = await this.workspaceId(tx), fromRunId = input.admission?.snapshot.continuation?.fromRunId ?? null;
    let authorization: AuthorizationRef | null;
    // Original-snapshot reruns keep the original confirmation. A later
    // reconfiguration of this plan cannot be used to fill a historical gap.
    if (fromRunId && input.admission?.originalRerun) {
      const prior = (await tx.query<PlanTriggerRow>(`select t.* from pa24.plan_trigger t join pa24.skill_run r
        on r.request_id = t.id and r.id = t.run_id where r.id = $1 and t.plan_id = $2`, [fromRunId, input.plan.id])).rows[0];
      const original = prior?.snapshot.decision;
      authorization = prior && original?.workspaceId === workspaceId && original.id === planDecisionId(prior.id, prior.snapshot, original)
        ? original.authorization : null;
    } else authorization = await this.grant(tx, input.plan);
    const detail = {
      policyVersion: 1, workspaceId, decidedAt: new Date().toISOString(), origin: input.source === 'schedule' ? 'schedule.occurred' : 'manual.requested',
      kind: status === 'queued' ? 'accepted' : status, reasonCode, planRevision: input.plan.revision,
      configurationHash: taskPlanFingerprint(snapshot.configuration), authorization,
      verifiedAt: input.admission?.snapshot.plan?.authorization.checkedAt ?? null,
      workItemId: run?.work_item_id ?? null, runId: run?.id ?? null, fromRunId,
    } as const;
    return { ...detail, id: planDecisionId(id, snapshot, detail) };
  }
  async admit(input: PlanTriggerInput): Promise<{ trigger: PlanTriggerRow; run: SkillRunRow | null; repeated: boolean }> {
    return this.db.withTransaction(async tx => {
      const plans = new TaskPlanRepo(this.db), runs = new SkillRunRepo(this.db);
      const skillId = input.admission?.skill_id ?? input.plan.task_config!.skillId.replace(/^managed:/, '');
      await runs.lockAdmission(skillId, tx);
      let rejected = input.rejection;
      try { await lockPlanSkill(tx, input.plan.skill, input.plan.id); } catch (error) { rejected ??= (error as Error).message; }
      await new PlanResultRepo(this.db).settlePlan(input.plan.id, tx);
      const plan = (await tx.query<TaskPlanRow>('select * from pa24.digest_plan where id = $1 for update', [input.plan.id])).rows[0];
      if (!plan?.task_config) throw new Error('计划已不存在或尚未使用通用配置。');
      const id = planTriggerId(plan.id, input.generation, input.occurrence);
      const prior = await this.repeated(id, input.requestHash, { tx });
      if (prior) return prior;
      if (this.db.kind === 'sqlite' && input.source === 'manual' && (await tx.query(
        "select id from pa24.plan_trigger where source = 'manual' and occurrence = $1 limit 1", [input.occurrence])).rowCount)
        throw new Error('触发操作标识已用于其他内容。');
      let status: PlanTriggerRow['status'] = 'queued', reason: string | null = null, code: Reason = 'preauthorized';
      if (plan.revision !== input.plan.revision || plan.session_id !== input.sessionId || plan.recycled_at || plan.delete_when_idle
        || !plan.task_authorization || (await plans.blocks(plan.id, tx)).length) { status = 'rejected'; code = 'plan_changed'; reason = '计划配置、授权或阻断已改变。'; }
      else if (input.source === 'schedule' && (!plan.owner_enabled || plan.status !== 'active' || plan.schedule_id !== input.scheduleId || plan.schedule_generation !== input.generation)) { status = 'rejected'; code = 'inactive'; reason = '计划已暂停或原生触发属于旧代次。'; }
      else if (input.source === 'schedule' && await plans.legacyTriggerHandled(plan.id, input.scheduleId, input.triggeredAt, tx)) { status = 'skipped'; code = 'legacy_window'; reason = '此触发窗口已有旧简报发生记录，迁移后不重复执行或投递。'; }
      else if (input.source === 'schedule' && Date.now() - input.triggeredAt.getTime() > plan.task_config.missedTtlMs) { status = 'expired'; code = 'expired'; reason = '已超过本次触发的补执行有效期。'; }
      else if (input.skipReason) { status = 'skipped'; code = 'superseded'; reason = input.skipReason; }
      else if ((await plans.activeRuns(plan.id, tx)).length) { status = 'skipped'; code = 'overlap'; reason = '本计划仍有运行或待核对动作，本次重叠触发跳过。'; }
      else if (rejected || !input.admission) { status = 'rejected'; code = input.rejectionCode ?? 'blocked'; reason = rejected ?? '缺少完整的运行准入依据。'; }
      let run: SkillRunRow | null = null;
      if (status === 'queued') {
        const admission = input.admission!;
        // Prior tool calls contain Date columns. Hash their durable ISO values
        // so a continuation reads back with the same identity after a restart.
        const saved = this.db.kind === 'sqlite' && admission.snapshot.continuation
          ? JSON.parse(JSON.stringify(admission.snapshot)) : admission.snapshot;
        run = await runs.admitOn({ ...admission, request_id: id, request_hash: taskPlanFingerprint([id, saved]),
          plan_id: plan.id, trigger_kind: input.source, triggered_at: input.triggeredAt }, tx);
      }
      const snapshot: PlanSnapshot = {
        configuration: input.admission?.snapshot.plan?.configuration ?? input.plan.task_config!,
        authorization: input.admission?.snapshot.plan?.authorization ?? input.plan.task_authorization,
        requestHash: input.requestHash,
        nativeInput: input.nativeMessage ? { encoding: 'native-input-json-base64-v1', jsonBase64: Buffer.from(JSON.stringify(input.nativeMessage), 'utf8').toString('base64') } : undefined,
        sessionId: input.sessionId, scheduleId: input.scheduleId, messageId: input.messageId, triggeredAt: input.triggeredAt.toISOString(),
      };
      if (this.db.kind === 'sqlite') snapshot.decision = await this.decision(tx, input, id, snapshot, status, code, run);
      const trigger = (await tx.query<PlanTriggerRow>(`insert into pa24.plan_trigger
        (id, plan_id, generation, occurrence, source, status, reason, run_id, snapshot) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
      [id, plan.id, input.generation, input.occurrence, input.source, status, reason, run?.id ?? null, JSON.stringify(snapshot)])).rows[0]!;
      if (status === 'expired' && plan.kind === 'once') {
        await tx.query(`insert into pa24.task_plan_block (plan_id, key, kind, reason) values ($1,'expired-once','manual',$2)
          on conflict (plan_id, key) do nothing`, [plan.id, '一次性计划错过有效期，请调整时间或手工处理。']);
        await tx.query("update pa24.digest_plan set status = 'paused', revision = revision + 1, updated_at = now() where id = $1", [plan.id]);
      }
      return { trigger, run, repeated: false };
    });
  }
  async list(planId: string, offset = 0, limit = 20) {
    const total = Number((await this.db.query<{ count: string }>('select count(*) as count from pa24.plan_trigger where plan_id = $1', [planId])).rows[0]!.count);
    const rows = (await this.db.query<PlanTriggerRow>('select * from pa24.plan_trigger where plan_id = $1 order by created_at desc, id limit $2 offset $3', [planId, limit, offset])).rows;
    return { rows, total };
  }
}

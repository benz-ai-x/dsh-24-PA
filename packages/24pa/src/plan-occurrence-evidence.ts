import { planReadSummary } from './ontology-sources.js';
import type { SourceRegistry } from './source-registry.js';
import type { Repos, SkillRunRow } from './repo.js';
import type { PlanTriggerRow } from './repo/plan-trigger.js';
import type { PlanDecision } from './task-plan.js';
import { scheduleGeneration } from './digest-trigger.js';
import { scheduleReminders } from './schedule-message.js';
import { firstSend, MORNING_APPLICATION } from './skill-app-draft.js';
import { manualPlanTriggerId, planDecisionId, planTriggerId, taskPlanFingerprint } from './task-plan-access.js';

export interface PlanOccurrenceEvidence {
  triggerId: string | null; planId: string | null; source: 'schedule' | 'manual' | 'rerun' | null;
  test_delivery?: true;
  generation: string | null; status: PlanTriggerRow['status'] | null; messageId: string | null;
  triggeredAt: string | null; windowAt: string | null; timeZone: string | null;
  decisionId: string | null; decision: PlanDecision['kind'] | null; reasonCode: PlanDecision['reasonCode'] | null;
  decidedAt: string | null; policyVersion: number | null; planRevision: number | null;
  configurationHash: string | null; authorizationHash: string | null; authorizedAt: string | null; verifiedAt: string | null;
  skillId: string | null; versionId: string | null; packageHash: string | null;
  tools: string[]; actions: string[]; resourceCount: number | null; targetCount: number | null; readTargetCount: number | null;
  workItemId: string | null; runId: string | null; fromRunId: string | null;
  runStatus: SkillRunRow['status'] | null; deliveryStatus: SkillRunRow['delivery_status'] | null;
  resultHash: string | null; missing: string[];
}

/** Display only. A sample keeps its manual source, even if delivery failed or never started. */
export function isMorningTestDelivery(trigger: { id: unknown; plan_id: unknown; generation: unknown; occurrence: unknown }, skillId: unknown) {
  if (skillId !== MORNING_APPLICATION || typeof trigger.plan_id !== 'string' || typeof trigger.occurrence !== 'string') return false;
  const request = firstSend(trigger.plan_id), generation = `manual:${request}`;
  return trigger.occurrence === request && trigger.generation === generation
    && trigger.id === manualPlanTriggerId(trigger.plan_id, request);
}

function nativeMessage(trigger: PlanTriggerRow) {
  const { nativeInput, messageId, scheduleId } = trigger.snapshot;
  if (nativeInput?.encoding !== 'native-input-json-base64-v1' || !messageId || !scheduleId) return null;
  try {
    const message = JSON.parse(Buffer.from(nativeInput.jsonBase64, 'base64').toString('utf8'));
    return message.id === messageId && scheduleReminders(message)?.some(row =>
      row.schedule_id === scheduleId && row.occurrence_at === trigger.occurrence
      && row.reminder_prompt.startsWith(`[24PA计划 ${trigger.plan_id}]`)
      && (scheduleGeneration(row.reminder_prompt) ?? 'unverified') === trigger.generation) ? messageId : null;
  } catch { return null; }
}

function matchesSnapshot(trigger: PlanTriggerRow, run: SkillRunRow) {
  if (taskPlanFingerprint([trigger.id, run.snapshot]) === run.request_hash) return true;
  const prior = run.snapshot.continuation;
  if (trigger.snapshot.decision || !prior) return false;
  // Historical reruns hashed the in-memory Date columns of each tool call
  // as empty objects. Only these two columns had that representation.
  const runs = prior.runs.map(row => ({ ...row, calls: row.calls.map(call => ({ ...call, created_at: {}, updated_at: {} })) }));
  return taskPlanFingerprint([trigger.id, { ...run.snapshot, continuation: { ...prior, runs } }]) === run.request_hash;
}

export function matchesRun(row: PlanTriggerRow, run: SkillRunRow) {
  const snapshot = row.snapshot, plan = run.snapshot.plan, skill = plan?.authorization?.skill;
  return run.id === row.run_id && run.request_id === row.id && run.plan_id === row.plan_id && plan?.id === row.plan_id
    && run.source_session_id === snapshot.sessionId && run.trigger_kind === row.source && plan.source === row.source
    && plan.generation === row.generation && run.triggered_at?.toISOString() === snapshot.triggeredAt
    && (run.snapshot.continuation ? row.source === 'manual' : plan.triggeredAt === snapshot.triggeredAt)
    && matchesSnapshot(row, run)
    && taskPlanFingerprint([plan.configuration, plan.authorization]) === taskPlanFingerprint([snapshot.configuration, snapshot.authorization])
    && skill?.id === plan.configuration?.skillId && skill?.id === (run.snapshot.provider ? run.skill_id : `managed:${run.skill_id}`)
    && skill.versionId === run.version_id && skill.packageHash === run.snapshot.package?.hash
    && (!snapshot.decision || (snapshot.decision.workItemId === run.work_item_id
      && snapshot.decision.fromRunId === (run.snapshot.continuation?.fromRunId ?? null)));
}

export function matchesPlanDecision(trigger: PlanTriggerRow, workspaceId: string | null): boolean {
  const { id, plan_id, generation, occurrence, source, snapshot, run_id } = trigger;
  const decision = snapshot.decision;
  return !!decision && decision.policyVersion === 1 && !!workspaceId && decision.workspaceId === workspaceId
    && id === planTriggerId(plan_id, generation, occurrence) && decision.id === planDecisionId(id, snapshot, decision)
    && decision.runId === run_id && (decision.kind === 'accepted') === !!run_id
    && (run_id ? ['queued', 'started', 'skipped'].includes(trigger.status) : decision.kind === trigger.status)
    && (decision.kind !== 'accepted' || !!decision.verifiedAt && (decision.authorization !== null || !!decision.fromRunId))
    && decision.origin === (source === 'schedule' ? 'schedule.occurred' : 'manual.requested')
    && !!snapshot.configuration && decision.configurationHash === taskPlanFingerprint(snapshot.configuration)
    && (source === 'schedule' ? occurrence === snapshot.triggeredAt : generation === `manual:${occurrence}`);
}

export function manualPlanOccurrence(repos: Repos<'planTriggers'>, planId: string, requestId: string) {
  return repos.planTriggers.get(manualPlanTriggerId(planId, requestId));
}

/** Project the original choice and the independently recorded disposition.
 * Neither a missing snapshot nor a mismatched link can be filled from the current plan. */
export async function planEvidence(repos: Repos<'planTriggers' | 'skillRuns' | 'workItems'>, row: PlanTriggerRow | SkillRunRow): Promise<PlanOccurrenceEvidence> {
  const trigger = 'request_id' in row ? await repos.planTriggers.get(row.request_id) : row;
  const summary: PlanOccurrenceEvidence = {
    triggerId: null, planId: null, source: null, generation: null, status: null, messageId: null,
    triggeredAt: null, windowAt: null, timeZone: null, decisionId: null, decision: null, reasonCode: null,
    decidedAt: null, policyVersion: null, planRevision: null, configurationHash: null, authorizationHash: null,
    authorizedAt: null, verifiedAt: null, skillId: null, versionId: null, packageHash: null, tools: [], actions: [],
    resourceCount: null, targetCount: null, readTargetCount: null, workItemId: null, runId: null, fromRunId: null, runStatus: null, deliveryStatus: null, resultHash: null, missing: [],
  };
  const missing = summary.missing;
  if (!trigger) { missing.push('缺少原发生记录。'); return summary; }
  const { id, plan_id, generation, source, snapshot } = trigger;
  const { decision, configuration, authorization } = snapshot;
  if ('request_id' in row && (trigger.run_id !== row.id || row.plan_id !== plan_id)) {
    missing.push('原运行与发生记录不符。'); return summary;
  }
  if (decision && !matchesPlanDecision(trigger, await repos.planTriggers.workspaceId())) {
    missing.push('原接纳决定与发生记录不符。'); return summary;
  }
  summary.triggerId = id; summary.planId = plan_id; summary.generation = generation;
  summary.status = trigger.status; summary.source = source; summary.triggeredAt = snapshot.triggeredAt ?? null;
  if (source === 'manual' && isMorningTestDelivery(trigger, configuration?.skillId))
    summary.test_delivery = true;
  summary.timeZone = configuration?.timeZone ?? null;
  if (source === 'schedule') {
    summary.messageId = nativeMessage(trigger);
    if (!summary.messageId) missing.push('缺少可核对的原生计划输入。');
    summary.windowAt = snapshot.triggeredAt ?? null;
  }
  if (!decision) missing.push('缺少原接纳决定。');
  else {
    summary.decisionId = decision.id; summary.decision = decision.kind; summary.reasonCode = decision.reasonCode;
    summary.decidedAt = decision.decidedAt; summary.policyVersion = decision.policyVersion;
    summary.planRevision = decision.planRevision; summary.configurationHash = decision.configurationHash;
    summary.verifiedAt = decision.verifiedAt;
    const grant = decision.authorization;
    if (grant && await repos.planTriggers.authorized(plan_id, decision.planRevision, grant)) {
      summary.authorizationHash = grant.hash; summary.authorizedAt = grant.checkedAt;
    } else missing.push('缺少原授权依据。');
  }
  const skill = authorization?.skill;
  if (decision && skill && Array.isArray(skill.resources) && Array.isArray(authorization.targets)) {
    summary.skillId = skill.id; summary.versionId = skill.versionId; summary.packageHash = skill.packageHash;
    summary.tools = skill.tools; summary.actions = skill.contract?.actions ?? [];
    summary.resourceCount = skill.resources.length; summary.targetCount = authorization.targets.length;
    summary.readTargetCount = authorization.readTargets?.length ?? null;
  }
  if (!trigger.run_id) return summary;
  const run = 'request_id' in row ? row : await repos.skillRuns.get(trigger.run_id);
  if (!run || !matchesRun(trigger, run)) {
    missing.push('原运行与发生记录不符。'); return summary;
  }
  const work = await repos.workItems.get(run.work_item_id);
  if (work?.execution_mode !== 'skill' || work.role !== 'skill' || work.decision_id || work.mandate_id
    || work.parent_session_id !== run.source_session_id) {
    missing.push('原交办与运行不符。'); return summary;
  }
  const plan = run.snapshot.plan!, from = run.snapshot.continuation?.fromRunId;
  if (from) {
    const original = await repos.skillRuns.get(from);
    const prior = original && await repos.planTriggers.get(original.request_id);
    if (from === run.id || original?.work_item_id !== work.id || original.plan_id !== plan_id
      || original.snapshot.plan?.triggeredAt !== plan.triggeredAt || original.source_session_id !== run.source_session_id
      || !prior || !matchesRun(prior, original) || (prior.snapshot.decision && !matchesPlanDecision(prior, decision?.workspaceId ?? null))) {
      missing.push('重跑与原运行不符。'); return summary;
    }
    summary.source = 'rerun'; summary.fromRunId = from;
  }
  summary.windowAt = plan.triggeredAt;
  summary.runId = run.id; summary.workItemId = work.id;
  summary.runStatus = run.status; summary.deliveryStatus = run.delivery_status;
  if (run.status === 'completed') {
    const outcome = await repos.planTriggers.outcome(run.id);
    const hash = taskPlanFingerprint(run.result ?? '');
    if (!outcome) missing.push('尚无可核对的结果回执。');
    else if (outcome.status !== 'completed' || outcome.plan_id !== plan_id || outcome.result_hash !== hash)
      missing.push('结果与原运行不符。');
    else summary.resultHash = hash;
  }
  return summary;
}

export async function planRunView(
  context: { repos: Repos<'workPlanning' | 'planTriggers' | 'workItems' | 'skillRuns' | 'runHistory'>; registry?: SourceRegistry },
  run: SkillRunRow,
) {
  const evidence = run.plan_id && context.repos.workPlanning.storage === 'sqlite' ? await planEvidence(context.repos, run) : undefined;
  const checked = run.plan_id && run.read_scope?.version === 1 && Array.isArray(run.read_scope.targets) && run.read_scope.targets.length
    ? await planReadSummary(context.registry, run) : undefined;
  // A known source changed, or is no longer visible. A free-form result
  // cannot reliably be split by source after the fact.
  const visible = context.registry ? await context.registry.visible() : undefined;
  const restricted = !!checked && checked.sources.length !== run.read_scope!.targets.length
    || (await context.repos.runHistory.restrictions([run.work_item_id], { visible })).has(run.work_item_id);
  return { planEvidence: evidence, planReads: evidence?.runId === run.id
    ? checked ?? await planReadSummary(context.registry, run) : undefined, restricted };
}

export async function skillRunListView(
  context: { repos: Repos<'runHistory'>; registry?: SourceRegistry },
  summary: Awaited<ReturnType<Repos['skillRuns']['list']>>,
) {
  const visible = context.registry ? await context.registry.visible() : undefined;
  const protectedWork = await context.repos.runHistory.restrictions(summary.rows.map(row => row.work_item_id), { visible });
  return { ...summary, rows: summary.rows.map(row => protectedWork.has(row.work_item_id) ? {
    id: row.id, work_item_id: row.work_item_id, skill_id: row.skill_id, version_id: row.version_id, mode: row.mode, trial: row.trial,
    status: row.status, delivery_status: row.delivery_status, created_at: row.created_at, updated_at: row.updated_at,
    restriction: 'revoked' as const, progress: '当前来源权限已变化。原结果已隐藏。', result: null,
  } : row) };
}

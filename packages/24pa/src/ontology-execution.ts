import type { OutboxRow, SkillRunRow } from './repo.js';
import type { PlanNotice, PlanDelivery } from './repo/plan-result.js';
import { fallbackGroup, fallbackKey, matchesStandIn } from './plan-fallback.js';
import { planEvidence } from './plan-occurrence-evidence.js';
import { jsonFingerprint } from './util.js';
import { sameWeixinIdentity } from './weixin-protocol.js';
import { assertSourceRead } from './ontology-sources.js';
import { matchesOperationSource } from './source-write-proof.js';
import { type LedgerContext, type projection, required } from './ontology-projection.js';

type View = ReturnType<typeof projection>;

async function readWork({ db, repos, legacy }: LedgerContext, { ref, view, record, link }: View) {
  const work = required(await repos.workItems.get(ref.id)), at = work.created_at;
  record({ title: work.title, role: work.role, status: work.status, acceptance: work.acceptance_status,
    mandateState: work.mandate_state, origin: work.origin, delivery: work.delivery }, work.updated_at, work.revision);
  link('acceptedBy', 'decision', work.decision_id, at);
  link('authorizedBy', 'mandate', work.mandate_id, at);
  const runs = (await db.query<Pick<SkillRunRow, 'id' | 'plan_id' | 'created_at'>>(
    'select id, plan_id, created_at from pa24.skill_run where work_item_id = $1', [work.id])).rows;
  if (runs.some(row => row.plan_id) && !work.decision_id && !work.mandate_id) {
    // Time and manual requests do not carry a message dispatch mandate.
    view.facts.planWork = true;
  } else if (!work.decision_id && !work.mandate_id) {
    const evidence = await legacy(work);
    view.facts.legacy = true;
    view.facts.legacyEvidenceComplete = evidence.complete;
    if (!evidence.complete) view.missing.push(...evidence.gaps.map(row => row.detail));
  } else {
    const mandate = await repos.workMandates.forWork(work.id);
    if (!mandate || mandate.id !== work.mandate_id || mandate.decision_id !== work.decision_id) view.missing.push('原交办缺少匹配的授权记录。');
  }
  for (const row of await repos.routingDecisions.aboutWork(work.id)) {
    if (row.id !== work.decision_id) link('decision', 'decision', row.id, row.created_at);
  }
  for (const row of (await db.query<{ id: string; created_at: Date }>('select id, created_at from pa24.worker_run where work_item_id = $1', [work.id])).rows)
    link('executedBy', 'workerRun', row.id, row.created_at);
  for (const row of runs) {
    if (row.plan_id) {
      const proof = await planEvidence(repos, required(await repos.skillRuns.get(row.id)));
      view.missing.push(...proof.missing);
      if (proof.workItemId !== work.id) continue;
      link('acceptedAt', 'occurrence', proof.triggerId, row.created_at, proof.generation!);
    }
    link('executedBy', 'skillRun', row.id, row.created_at);
  }
  for (const op of await repos.operations.forWork(work.id)) link('operation', 'operation', op.id, op.created_at);
}

async function readDispatch(ctx: LedgerContext, p: View) {
  const { db, repos } = ctx, { ref, view, record, link } = p;
  if (ref.kind === 'trigger') {
    const event = required(await repos.triggerEvents.get(ref.id));
    required(event.workspace_id === ref.workspaceId);
    record({ origin: event.source, eventId: event.origin_event_id, messageId: event.origin_message_id, text: event.text,
      sessionId: event.session_id, occurredAt: event.occurred_at }, event.received_at);
    for (const row of (await db.query<{ id: string; created_at: Date }>('select id, created_at from pa24.routing_decision where trigger_id = $1', [ref.id])).rows)
      link('decision', 'decision', row.id, row.created_at);
    for (const row of await repos.triggerDispositions.ofTrigger(ref.id)) {
      link(row.kind, 'work', row.work_item_id, row.created_at);
      view.evidence.push({ source: ref, fact: 'disposition', observedAt: row.created_at.toISOString(),
        value: { id: row.id, kind: row.kind, decision: row.decision_id, work: row.work_item_id } });
    }
    const receipts = await db.query<{ id: number; created_at: Date }>(`select o.id, o.created_at from pa24.routing_receipt r
      join pa24.outbox o on r.outbox_key = o.dedup_key where r.trigger_id = $1`, [ref.id]);
    for (const row of receipts.rows) link('acknowledgement', 'delivery', String(row.id), row.created_at);
    if (!event.text) view.missing.push('未记录主人原话。');
  } else if (ref.kind === 'decision') {
    const row = required(await repos.routingDecisions.get(ref.id));
    record({ kind: row.kind, reason: row.reason_code, itemId: row.decision_item_id, policyVersion: row.policy_version }, row.created_at);
    link('respondsTo', 'trigger', row.trigger_id, row.created_at);
    link('work', 'work', row.work_item_id, row.created_at);
    link('granted', 'mandate', row.mandate_id, row.created_at);
  } else {
    const row = required(await repos.workMandates.get(ref.id)), snapshot = row.snapshot, execution = snapshot.execution;
    const item = required(await repos.workItems.get(row.work_item_id));
    required(snapshot.id === ref.id && snapshot.workItemId === item.id && item.mandate_id === ref.id && row.decision_id === item.decision_id);
    record({ state: item.mandate_state, policyVersion: row.policy_version, executor: execution.kind === 'role' ? execution.role : 'skill',
      deliveryIdentity: snapshot.delivery.identityKey, generation: snapshot.delivery.generation,
      capabilities: snapshot.capabilities.map(c => ({ name: c.name, effect: c.effect })) }, row.created_at);
    link('authorizes', 'work', row.work_item_id, row.created_at);
    link('grantedBy', 'decision', row.decision_id, row.created_at);
    for (const id of snapshot.ownerEvidence.triggerIds) link('basedOn', 'trigger', id, row.created_at);
    link('pinned', 'skillVersion', execution.skill?.versionId, row.created_at);
  }
}

// The durable notice is authoritative even for Feishu and WeCom, where
// outbox.association did not historically contain the skill run identifier.
async function matchesDelivery(ctx: LedgerContext, run: SkillRunRow, notice: PlanNotice, d: PlanDelivery, row: OutboxRow): Promise<boolean> {
  const { repos, db } = ctx, plan = run.snapshot.plan, target = notice.destination, association = row.association;
  if (!plan || !target || run.plan_id !== plan.id || notice.plan_id !== plan.id || notice.run_id !== run.id
    || notice.status !== 'queued' || d.notice_id !== notice.id || d.run_id !== run.id || d.outbox_id !== row.id
    || d.component !== row.kind || jsonFingerprint(target) !== jsonFingerprint(plan.authorization.delivery)
    || target.channel !== plan.configuration.delivery.channel) return false;
  const key = `${notice.id}:${d.component}`;
  if (target.channel !== 'weixin') return !d.fallback_for_outbox_id && row.channel === target.channel && row.target === target.target
    && row.dedup_key === key && (!association || association.skillRunId === run.id)
    && (d.component !== 'audio' || (notice.kind === 'result' && row.channel === 'feishu' && plan.configuration.delivery.voice));
  if (association?.skillRunId !== run.id || association.planId !== plan.id || association.noticeId !== notice.id
    || association.workItemId || association.workerRunId || association.inboxEventId || d.component !== 'text') return false;
  if (d.fallback_for_outbox_id == null) return row.channel === 'weixin' && row.target === target.target && row.target === target.ownerId
    && row.binding_generation === target.generation && !!row.delivery_target && sameWeixinIdentity(target, row.delivery_target)
    && row.segment_group === notice.id && row.dedup_key === `${key}:segment:${row.segment_index}`;
  const original = await repos.planResults.delivery(d.fallback_for_outbox_id), source = await repos.outbox.get(d.fallback_for_outbox_id);
  if (!source || !original || original.delivery.fallback_for_outbox_id != null || row.segment_group !== fallbackGroup(notice.id)
    || row.dedup_key !== fallbackKey(notice.id, row.segment_index!) || !await matchesDelivery(ctx, run, notice, original.delivery, source)) return false;
  const recorded = await db.query(`select outbox_id from pa24.task_plan_delivery_change
    where outbox_id = $1 and record->>'op' = 'fallback' and record->>'fallbackOutboxId' = $2 and record->>'fallbackTarget' = $3`,
  [source.id, row.id, row.target]);
  if (recorded.rowCount !== 1) return false;
  const cause = await repos.planResults.fallbackCause(source.id, row.id);
  return matchesStandIn(row, source, d.fallback_first_index ?? 0, cause);
}

async function planRun(ctx: LedgerContext, { ref, view, link }: View, run: SkillRunRow) {
  const { repos, registry, db } = ctx;
  const proof = await planEvidence(repos, run);
  view.missing.push(...proof.missing);
  if (!proof.runId) return false;
  link('triggeredBy', 'occurrence', proof.triggerId, run.created_at, proof.generation!);
  link('executes', 'work', proof.workItemId, run.created_at);
  link('reruns', 'skillRun', proof.fromRunId, run.created_at);
  if (proof.messageId) view.evidence.push({ source: ref, fact: 'scheduleInput', observedAt: proof.decidedAt,
    value: { nativeMessageId: proof.messageId, occurredAt: proof.triggeredAt } });
  if (proof.resultHash) view.facts.resultHash = proof.resultHash;
  if (!run.read_scope?.complete) view.missing.push('原运行的读取来源记录不完整。');
  for (const target of run.read_scope?.targets ?? []) {
    try {
      await assertSourceRead(registry, target);
      required(registry.isOriginalConnection(target));
      link('readFrom', 'source', target.sourceId, new Date(target.checkedAt), target.registrationRevision);
    } catch { view.missing.push('原读取来源已不可核验。'); }
  }
  const operations = await db.query<{ id: string; created_at: Date }>(`select o.id, o.created_at from pa24.action_operation o
    join pa24.skill_run_session s on o.work_item_id = s.session_id where s.run_id = $1`, [run.id]);
  for (const op of operations.rows) link('operation', 'operation', op.id, op.created_at);
  for (const notice of await repos.planResults.inspect(run.id)) {
    if (notice.plan_id !== run.plan_id || jsonFingerprint(notice.destination) !== jsonFingerprint(run.snapshot.plan!.authorization.delivery)) {
      view.missing.push('通知与原运行不符。'); continue;
    }
    view.evidence.push({ source: ref, fact: 'planNotice', observedAt: notice.created_at.toISOString(),
      value: { id: notice.id, kind: notice.kind, status: notice.status, channel: notice.destination?.channel ?? 'none' } });
    if (notice.status === 'queued' && !notice.deliveries.length) view.missing.push('已请求投递，缺少发件记录。');
    for (const d of notice.deliveries) {
      if (await matchesDelivery(ctx, run, notice, d, d.outbox)) link('delivery', 'delivery', String(d.outbox_id), d.outbox.created_at);
      else view.missing.push('投递与原运行或通知不符。');
    }
  }
  return true;
}

async function readRun(ctx: LedgerContext, p: View) {
  const { db, repos } = ctx, { ref, view, link, record } = p;
  if (ref.kind === 'workerRun') {
    const run = required(await repos.workerRuns.get(ref.id));
    record({ status: run.status, sessionId: run.session_id, role: run.snapshot.role }, run.updated_at);
    link('executes', 'work', run.work_item_id, run.created_at);
    for (const input of await repos.workerRuns.inputs(run.id)) {
      view.evidence.push({ source: ref, fact: 'hostInput', observedAt: input.created_at.toISOString(),
        value: { nativeMessageId: input.native_message_id, status: input.status, generation: input.scope.generation } });
    }
    if (run.outbox_key) {
      const row = (await db.query<{ id: number }>('select id from pa24.outbox where dedup_key = $1', [run.outbox_key])).rows[0];
      if (row) link('delivery', 'delivery', String(row.id), run.updated_at);
      else view.missing.push('原投递键缺少发件记录。');
    }
  } else {
    const run = required(await repos.skillRuns.get(ref.id));
    record({ status: run.status, sessionId: run.session_id, trial: run.trial, mode: run.mode }, run.updated_at);
    if (run.plan_id) {
      if (!await planRun(ctx, p, run)) return;
    } else {
      link('executes', 'work', run.work_item_id, run.created_at);
      const messages = await db.query<{ id: number; created_at: Date }>(
        "select id, created_at from pa24.outbox where association->>'skillRunId' = $1 and association->>'planId' is null", [run.id]);
      for (const row of messages.rows) link('delivery', 'delivery', String(row.id), row.created_at);
    }
    if (run.snapshot.provider) {
      // File providers have no managed version row. The package used by this run is the original evidence.
      view.evidence.push({ source: ref, fact: 'skillVersion', observedAt: run.created_at.toISOString(),
        value: { skillId: run.skill_id, versionId: run.version_id, packageHash: run.snapshot.package.hash } });
    } else link('pinned', 'skillVersion', run.version_id, run.created_at);
    for (const input of await repos.skillRuns.inputs(run.id)) {
      view.evidence.push({ source: ref, fact: 'hostInput', observedAt: null,
        value: { nativeMessageId: input.message_id, accepted: input.accepted } });
    }
    if (run.plan_id && (run.mode === 'template' || ['pending', 'stopped'].includes(run.status))) return;
  }
  if (!view.evidence.some(e => e.fact === 'hostInput' && e.value?.nativeMessageId)) view.missing.push('缺少原生输入回执。');
}

async function readReceipt(ctx: LedgerContext, { ref, view, record, link }: View) {
  const { repos, registry } = ctx;
  if (ref.kind === 'operation') {
    const op = required(await repos.operations.get(ref.id));
    record({ action: op.action, status: op.status, attempt: op.attempt }, op.updated_at);
    if (await repos.workItems.get(op.work_item_id)) link('requestedBy', 'work', op.work_item_id, op.created_at);
    else {
      const run = await repos.skillRuns.bySession(op.work_item_id);
      if (run?.plan_id && (await planEvidence(repos, run)).runId === run.id) link('requestedBy', 'skillRun', run.id, op.created_at);
    }
    const receipt = op.receipt, target = op.action === 'reminder.calendar' ? op.params?.calendar?._sourceTarget : op.params?.sourceTarget;
    if (target) await assertSourceRead(registry, target);
    if (!matchesOperationSource(op, target)) {
      view.missing.push(target ? '平台回执与原操作的来源或目标不符。' : '缺少原操作目标的来源依据，无法核对平台回执。');
      return;
    }
    if (receipt?.platformAccepted === true || receipt?._externalAcceptedAt) {
      view.evidence.push({ source: ref, fact: 'platformAccepted', observedAt: receipt._externalAcceptedAt ?? receipt.acceptedAt ?? null,
        value: { eventId: receipt.eventId, guid: receipt.guid, sourceId: receipt.sourceId } });
    } else view.missing.push('未记录可独立核对的平台接纳凭证。');
    if (target?.domain === 'calendar' && op.status === 'succeeded' && receipt?.observation) {
      const { eventId, observedAt, version, start, end, reminderMinutes } = receipt.observation;
      if (!eventId || eventId !== receipt.eventId) {
        view.missing.push('回读日程与原操作的对象不符。');
        return;
      }
      view.evidence.push({ source: ref, fact: 'calendarReadback', observedAt,
        value: { eventId, version, start, end, reminderMinutes, deviceDelivery: 'unknown' } });
    }
    const prior = op.params?.previousOperationId;
    if (target?.domain === 'calendar' && typeof prior === 'string' && prior !== op.id) {
      const original = await repos.operations.get(prior);
      if (original?.status === 'succeeded' && matchesOperationSource(original, target)
        && original.receipt?.eventId && original.receipt.eventId === op.params.eventId
        && original.receipt.observation?.version && original.receipt.observation.version === op.params.versionCheck?.expected)
        link('changes', 'operation', prior, op.created_at);
      else view.missing.push('原日程的操作回执与本次引用不符。');
    }
  } else {
    required(Number.isSafeInteger(Number(ref.id)) && String(Number(ref.id)) === ref.id);
    const row = required(await repos.outbox.get(Number(ref.id)));
    record({ channel: row.channel, status: row.status, attempts: row.attempts, key: row.dedup_key, generation: row.binding_generation }, row.created_at);
    const selected = await repos.planResults.delivery(row.id);
    if (selected) {
      const { delivery, notice, run } = selected;
      if (!await matchesDelivery(ctx, run, notice, delivery, row) || (await planEvidence(repos, run)).runId !== run.id) {
        view.missing.push('投递与原运行或通知不符。'); return;
      }
      link('reports', 'skillRun', run.id, row.created_at);
      if (delivery.fallback_for_outbox_id != null) link('replaces', 'delivery', String(delivery.fallback_for_outbox_id), row.created_at);
    } else if (row.association?.planId || row.dedup_key.startsWith('plan-result-')) {
      view.missing.push('缺少原计划通知。'); return;
    } else {
      link('notifies', 'work', row.association?.workItemId, row.created_at);
      link('reports', 'workerRun', row.association?.workerRunId, row.created_at);
      link('reports', 'skillRun', row.association?.skillRunId, row.created_at);
    }
    const receipt = await repos.routingReceipts.byOutboxKey(row.dedup_key);
    if (receipt) link('acknowledges', 'trigger', receipt.trigger_id, row.created_at);
    if (row.status === 'sent' && row.acceptance?.basis === 'owner_visible') {
      view.evidence.push({ source: ref, fact: 'ownerConfirmed', observedAt: row.acceptance.at });
    } else if (row.status === 'sent' && (row.message_id || row.acceptance?.basis === 'explicit_zero' && row.acceptance.ret === 0)) {
      view.evidence.push({ source: ref, fact: 'channelAccepted', observedAt: row.sent_at?.toISOString() ?? null,
        value: { messageId: row.message_id, clientId: row.client_id } });
    } else view.missing.push('没有可确认渠道接纳的回执。');
  }
}

export async function readExecution(ctx: LedgerContext, p: View) {
  const { repos } = ctx, { ref, record, link } = p;
  switch (ref.kind) {
    case 'work': return readWork(ctx, p);
    case 'decision': case 'mandate': case 'trigger': return readDispatch(ctx, p);
    case 'workerRun': case 'skillRun': return readRun(ctx, p);
    case 'delivery': case 'operation': return readReceipt(ctx, p);
    case 'taskPlan': {
      const row = required(await repos.taskPlans.get(ref.id));
      record({ title: row.title, status: row.status, enabled: row.owner_enabled, scheduleId: row.schedule_id,
        generation: row.schedule_generation }, row.updated_at, row.revision);
      const triggers = await ctx.db.query<{ id: string; generation: string; created_at: Date }>(
        'select id, generation, created_at from pa24.plan_trigger where plan_id = $1 order by created_at desc, id', [row.id]);
      for (const trigger of triggers.rows) link('occurrence', 'occurrence', trigger.id, trigger.created_at, trigger.generation);
      if (!row.task_config) {
        p.view.facts.legacy = true;
        p.view.missing.push('旧简报沿原发生窗口核对，没有通用计划授权。');
      }
      const skill = row.task_authorization?.skill;
      if (skill?.id.startsWith('managed:')) link('pinned', 'skillVersion', skill.versionId, row.updated_at);
      else if (skill) p.view.evidence.push({ source: ref, fact: 'skillVersion', observedAt: row.task_authorization!.checkedAt,
        value: { skillId: skill.id, versionId: skill.versionId, packageHash: skill.packageHash } });
      return;
    }
    case 'occurrence': {
      const row = required(await repos.planTriggers.get(ref.id));
      const { missing, ...proof } = await planEvidence(repos, row);
      record({ ...proof, occurrence: row.occurrence }, row.updated_at, row.generation);
      p.view.missing.push(...missing);
      link('scheduledBy', 'taskPlan', proof.planId, row.created_at);
      if (proof.decisionId) p.view.evidence.push({ source: ref, fact: 'directDecision', observedAt: proof.decidedAt,
        value: { id: proof.decisionId, decision: proof.decision, reason: proof.reasonCode, authorizationHash: proof.authorizationHash } });
      link('work', 'work', proof.workItemId, row.created_at);
      link(row.status === 'started' ? 'started' : 'admitted', 'skillRun', proof.runId, row.status === 'started' ? row.updated_at : row.created_at);
      if (proof.skillId?.startsWith('managed:')) link('pinned', 'skillVersion', proof.versionId, row.created_at);
      return;
    }
    case 'skill': {
      const row = required(await repos.skills.get(ref.id));
      record({ name: row.name, status: row.status }, row.updated_at, row.revision);
      link('active', 'skillVersion', row.active_version, row.updated_at);
      link('draft', 'skillVersion', row.draft_version, row.updated_at);
      return;
    }
    case 'skillVersion': {
      const row = required(await repos.skills.version(ref.id));
      record({ skillId: row.skill_id, validated: !row.validation_error }, row.created_at);
      link('versionOf', 'skill', row.skill_id, row.created_at);
      return;
    }
    default: throw new Error('无法读取该类对象。');
  }
}

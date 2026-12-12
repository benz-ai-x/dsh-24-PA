import { isDeepStrictEqual } from 'node:util';
import { assertSourceRead } from './ontology-sources.js';
import { type LedgerContext, type projection, required } from './ontology-projection.js';
import type { ActionOperationRow } from './repo.js';
import type { SourceTarget } from './source-registry.js';

type View = ReturnType<typeof projection>;

async function readWork({ db, repos, legacy }: LedgerContext, { ref, view, record, link }: View) {
  const work = required(await repos.workItems.get(ref.id)), at = work.created_at;
  record({ title: work.title, role: work.role, status: work.status, acceptance: work.acceptance_status,
    mandateState: work.mandate_state, origin: work.origin, delivery: work.delivery }, work.updated_at, work.revision);
  link('acceptedBy', 'decision', work.decision_id, at);
  link('authorizedBy', 'mandate', work.mandate_id, at);
  if (!work.decision_id && !work.mandate_id) {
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
  for (const row of (await db.query<{ id: string; created_at: Date }>('select id, created_at from pa24.skill_run where work_item_id = $1', [work.id])).rows)
    link('executedBy', 'skillRun', row.id, row.created_at);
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

async function readRun({ db, repos }: LedgerContext, { ref, view, link, record }: View) {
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
    link('executes', 'work', run.work_item_id, run.created_at);
    if (run.snapshot.provider) {
      // File providers have no managed version row. The package used by this run is the original evidence.
      view.evidence.push({ source: ref, fact: 'skillVersion', observedAt: run.created_at.toISOString(),
        value: { skillId: run.skill_id, versionId: run.version_id, packageHash: run.snapshot.package.hash } });
    } else link('pinned', 'skillVersion', run.version_id, run.created_at);
    for (const input of await repos.skillRuns.inputs(run.id)) {
      view.evidence.push({ source: ref, fact: 'hostInput', observedAt: null,
        value: { nativeMessageId: input.message_id, accepted: input.accepted } });
    }
    const messages = await db.query<{ id: number; created_at: Date }>(`select id, created_at from pa24.outbox
      where association->>'skillRunId' = $1 or id in (select outbox_id from pa24.task_plan_delivery where run_id = $1)`, [run.id]);
    for (const row of messages.rows) link('delivery', 'delivery', String(row.id), row.created_at);
  }
  if (!view.evidence.some(e => e.fact === 'hostInput' && e.value?.nativeMessageId)) view.missing.push('缺少原生输入回执。');
}

function matchesOperationSource({ action, params, receipt }: ActionOperationRow, target?: SourceTarget): boolean {
  // Legacy writes predate sourceContract. A native ID or a reply alone cannot identify the authorized source.
  const calendar = /^(calendar|wecom_calendar)\./.test(action) || action === 'reminder.calendar';
  const todo = /^(task|wecom_todo|todo)\./.test(action);
  if (!target) return !(calendar || todo || params?.sourceContract || params?.sourceId
    || receipt?.sourceId || receipt?.sourceTarget || receipt?.eventId || receipt?.guid);
  if ((calendar && target.domain !== 'calendar') || (todo && target.domain !== 'todo')) return false;
  if ((calendar || todo) && action !== 'reminder.calendar' && action.startsWith('wecom_') !== (target.platform === 'wecom')) return false;
  if (receipt?.sourceTarget !== undefined && !isDeepStrictEqual(receipt.sourceTarget, target)) return false;
  if (receipt?.sourceId !== undefined && receipt.sourceId !== target.sourceId) return false;
  if (receipt?.channel !== undefined && receipt.channel !== target.platform) return false;
  if (receipt?.calendarChannel !== undefined && receipt.calendarChannel !== target.platform) return false;
  if (receipt?.calendarId !== undefined && receipt.calendarId !== target.resource.id) return false;
  if (receipt?.eventId && (target.domain !== 'calendar' || (params.eventId && params.eventId !== receipt.eventId))) return false;
  if (receipt?.guid && (target.domain !== 'todo' || (params.guid && params.guid !== receipt.guid))) return false;
  return true;
}

async function readReceipt({ repos, registry }: LedgerContext, { ref, view, record, link }: View) {
  if (ref.kind === 'operation') {
    const op = required(await repos.operations.get(ref.id));
    record({ action: op.action, status: op.status, attempt: op.attempt }, op.updated_at);
    if (await repos.workItems.get(op.work_item_id)) link('requestedBy', 'work', op.work_item_id, op.created_at);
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
  } else {
    required(Number.isSafeInteger(Number(ref.id)) && String(Number(ref.id)) === ref.id);
    const row = required(await repos.outbox.get(Number(ref.id)));
    record({ channel: row.channel, status: row.status, attempts: row.attempts, key: row.dedup_key, generation: row.binding_generation }, row.created_at);
    link('notifies', 'work', row.association?.workItemId, row.created_at);
    link('reports', 'workerRun', row.association?.workerRunId, row.created_at);
    link('reports', 'skillRun', row.association?.skillRunId, row.created_at);
    const receipt = await repos.routingReceipts.byOutboxKey(row.dedup_key);
    if (receipt) link('acknowledges', 'trigger', receipt.trigger_id, row.created_at);
    if (row.status === 'sent' && (row.message_id || row.acceptance)) {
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
      const skill = row.task_authorization?.skill;
      if (skill?.id.startsWith('managed:')) link('pinned', 'skillVersion', skill.versionId, row.updated_at);
      else if (skill) p.view.evidence.push({ source: ref, fact: 'skillVersion', observedAt: row.task_authorization!.checkedAt,
        value: { skillId: skill.id, versionId: skill.versionId, packageHash: skill.packageHash } });
      return;
    }
    case 'occurrence': {
      const row = required(await repos.planTriggers.get(ref.id));
      record({ source: row.source, occurrence: row.occurrence, status: row.status }, row.updated_at, row.generation);
      link('scheduledBy', 'taskPlan', row.plan_id, row.created_at);
      link('started', 'skillRun', row.run_id, row.created_at);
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

import { matchesOperationSource } from './source-write-proof.js';
import type { WorkPlanningRepo } from './repo/work-planning.js';
import type { SourceMembershipRow } from './repo/source-projection.js';
import type { ActionOperationRow } from './repo/work.js';
import type { SourceTarget } from './source-registry.js';
import type { WorkPlanning } from './work-planning.js';
import { hasSubmissionBasis, type PlanningObservation, type PlanningReference, type PlatformObservation, type WorkPlanItem } from './work-planning-model.js';

// Keep a label inside one quoted field, even when it contains quotes itself.
// For unmatched punctuation or line breaks, show the exact escaped string to copy.
export function deliveryConfirmation(label: string): string {
  let depth = 0;
  for (const char of label) {
    if (char === '「') depth++;
    if (char === '」' && --depth < 0) break;
  }
  const field = depth === 0 && !/[\r\n]/.test(label) ? `「${label}」` : JSON.stringify(label);
  return `确认完成${field}`;
}

// The owner must affirm one item in the whole original selection. A title or
// outcome may itself contain a question or negation, so it stays inside the quotes.
export function confirmsDelivery(text: string, itemId: string, selected: readonly { id: string; title: string; outcome: string }[]): boolean {
  const message = text.trim().replace(/[。！!]$/, '');
  const explicit = selected.find(item => deliveryConfirmation(item.id) === message);
  if (explicit) return explicit.id === itemId;
  const matches = selected.filter(item => deliveryConfirmation(item.title) === message || deliveryConfirmation(item.outcome) === message);
  return matches.length === 1 && matches[0]?.id === itemId;
}

type Facts = Awaited<ReturnType<WorkPlanning['context']>>;

function scheduleReceipt(operation: ActionOperationRow, row: SourceMembershipRow): boolean {
  const { receipt, params } = operation, target = params?.sourceTarget as SourceTarget | undefined;
  return operation.status === 'succeeded' && receipt?.platformAccepted === true && target?.domain === 'calendar'
    && (params.kind === 'create' || params.kind === 'update') && receipt.kind === params.kind
    && operation.action === (row.platform === 'wecom' ? 'wecom_calendar.' : 'calendar.') + params.kind
    && !!receipt.sourceTarget && matchesOperationSource(operation, target) && target.identityKey === row.identity_key && target.platform === row.platform
    && target.sourceId === row.source_id && target.scopeHash === row.scope_hash && target.registrationRevision === row.registration_revision
    && (params.before?.nativeId === undefined || params.before.nativeId === row.native_id)
    && receipt.eventId === row.locator.eventId && receipt.sourceId === row.source_id && receipt.channel === row.platform
    && !!target.resource?.id && receipt.calendarId === target.resource.id && (row.platform !== 'feishu' || row.locator.calendarId === receipt.calendarId)
    && Date.parse(receipt.start) === row.start_time?.getTime() && Date.parse(receipt.end) === row.end_time?.getTime();
}

/** Keep only the exact membership used in the fresh, visible result. Aggregation can
 * expose multiple locations, with different ages, roles and even different values. */
async function observePlatform(repo: WorkPlanningRepo, facts: Facts, ref: PlanningReference): Promise<PlanningObservation | null> {
  const event = ref.kind === 'calendar' ? facts.calendar?.events.find(row => row.objectId === ref.id) : undefined;
  const task = ref.kind === 'todo' ? facts.todos?.tasks.find(row => row.objectId === ref.id) : undefined;
  const object = event ?? task;
  if (!object || object.stale || !object.checkedAt) return null;
  const operation = ref.operationId ? await repo.operation(ref.operationId) : null;
  const rows = await repo.locations(ref.id);
  for (const row of rows) {
    if (row.domain !== ref.kind || !row.active || row.observed_at.toISOString() !== object.checkedAt
      || !object.locations.some(loc => loc.sourceId === row.source_id && !loc.stale && loc.checkedAt === object.checkedAt
        && (!('matching' in loc) || loc.matching))) continue;
    const source = { sourceId: row.source_id, platform: row.platform, nativeId: row.native_id, identityKey: row.identity_key,
      registrationRevision: row.registration_revision, scopeHash: row.scope_hash, observedAt: object.checkedAt };
    if (task && task.guid === row.native_id && task.status === row.body.status) {
      const ownerStatus = row.body.ownerStatus;
      return { ...source, kind: 'todo', status: task.status, ...(typeof ownerStatus === 'string' ? { ownerStatus } : {}) };
    }
    if (event && row.start_time?.toISOString() === event.start && row.end_time?.toISOString() === event.end
      && typeof row.locator.eventId === 'string' && row.locator.eventId
      && (ref.purpose !== 'schedules' || row.body.freeBusy !== 'free')
      && (!ref.operationId || (operation && scheduleReceipt(operation, row)))) {
      const calendarId = row.locator.calendarId;
      if (row.platform === 'feishu' && (typeof calendarId !== 'string' || !calendarId || calendarId === 'primary')) continue;
      return { ...source, kind: 'calendar', ...(typeof calendarId === 'string' ? { calendarId } : {}), eventId: row.locator.eventId, start: event.start, end: event.end,
        ...(operation ? { operationId: operation.id, acceptedAt: operation.receipt.acceptedAt ?? null } : {}) };
    }
  }
  return null;
}

async function observe(repo: WorkPlanningRepo, facts: Facts, ref: PlanningReference): Promise<PlanningObservation | null> {
  if (ref.kind !== 'work') return observePlatform(repo, facts, ref);
  const work = facts.work.find(row => row.id === ref.id);
  return work && !work.revoked ? { kind: 'work', observedAt: facts.observedAt, status: work.status, revision: work.revision,
    acceptanceStatus: work.acceptanceStatus ?? 'none', acceptanceRequired: work.acceptanceRequired, completionCriteria: work.completionCriteria,
    ...(ref.purpose === 'fulfills' ? await repo.workReceipts(work) : {}) } : null;
}

function sameSource(before: PlatformObservation, after: PlatformObservation) {
  return before.sourceId === after.sourceId && before.platform === after.platform && before.identityKey === after.identityKey
    && before.nativeId === after.nativeId && before.registrationRevision === after.registrationRevision && before.scopeHash === after.scopeHash;
}

export async function acceptedReference(repo: WorkPlanningRepo, facts: Facts, ref: PlanningReference): Promise<PlanningReference> {
  if (!ref.purpose) return ref;
  const observation = await observe(repo, facts, ref);
  if (!observation) throw new Error('无法核验计划项引用的当前来源、时段或排期回执，请重新读取。');
  const previous = ref.observation;
  if (previous && previous.kind !== 'work' && observation.kind !== 'work' && !sameSource(previous, observation)) {
    throw new Error('计划项的原来源已改变，请重新规划。');
  }
  if (previous?.kind === 'calendar' && observation.kind === 'calendar' && previous.calendarId !== observation.calendarId)
    throw new Error('原日历已改变，请重新规划。');
  if (previous?.kind === 'calendar' && observation.kind === 'calendar' && ref.purpose === 'schedules'
    && (previous.start !== observation.start || previous.end !== observation.end)) throw new Error('原日程时段已改变，请重新规划。');
  return { ...ref, observation };
}

type WorkObservation = Extract<PlanningObservation, { kind: 'work' }>;
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const timestamp = (value: string) => text(value) && Number.isFinite(Date.parse(value));

// Historical records can be incomplete. Keep independently verified facts and
// drop invalid receipts before they can be reported, even for an unknown item.
function verifiedWorkObservation(value: WorkObservation): WorkObservation {
  const { documents, submission, acceptance, ...basic } = value;
  const observed: WorkObservation = basic;
  if (documents !== undefined) observed.documents = Array.isArray(documents)
    ? documents.filter(doc => text(doc?.operationId) && text(doc.revision) && timestamp(doc.observedAt)) : [];
  if (!submission || value.status !== 'completed' || !text(submission.runId) || !timestamp(submission.observedAt)
    || !hasSubmissionBasis(value.acceptanceRequired, observed.documents, submission.runId)) return observed;
  observed.submission = submission;
  if (value.acceptanceRequired === true && value.acceptanceStatus === 'accepted' && text(acceptance?.requestId)
    && acceptance.runId === submission.runId && Number.isSafeInteger(acceptance.revision) && acceptance.revision === value.revision
    && timestamp(acceptance.observedAt)) observed.acceptance = acceptance;
  return observed;
}

function matchesObservation(before: PlanningReference, proof: PlanningReference) {
  const original = before.observation, current = proof.observation;
  if (!text(before.id) || proof.purpose !== 'fulfills' || !original || !current || original.kind !== before.kind || current.kind !== before.kind
    || !timestamp(original.observedAt) || !timestamp(current.observedAt) || Date.parse(current.observedAt) < Date.parse(original.observedAt)) return false;
  if (original.kind === 'work') return current.kind === 'work'
    && (original.revision === undefined || (current.revision !== undefined && current.revision >= original.revision));
  return original.kind === 'todo' && current.kind === 'todo' && !!original.sourceId && !!original.identityKey && !!original.platform
    && !!original.nativeId && !!original.scopeHash && original.registrationRevision > 0 && sameSource(original, current);
}

function assessWork(before: WorkObservation, after: WorkObservation, outcome: string, gaps: Set<string>): boolean {
  if (!text(outcome) || !text(before.completionCriteria) || !text(after.completionCriteria)
    || before.completionCriteria.trim() !== outcome.trim() || after.completionCriteria.trim() !== outcome.trim()) {
    gaps.add('交办在采纳或核对时的完成标准与本项预期成果不符。');
    return false;
  }
  const { documents, submission, acceptance } = after;
  if (!submission) gaps.add('缺少原交办对应运行的成果提交记录。');
  if ((before.documents || documents) && !documents?.length) gaps.add('缺少可核实的文档版本回执。');
  else if (documents && submission && !documents.some(doc => doc.runId === submission.runId))
    gaps.add('尚未核实这次提交对应的文档版本。');

  if (typeof before.acceptanceRequired !== 'boolean' || typeof after.acceptanceRequired !== 'boolean')
    gaps.add('原记录缺少交办验收要求。');
  else if (before.acceptanceRequired || after.acceptanceRequired) {
    if (after.acceptanceStatus === 'returned') gaps.add('交办成果已退回，尚未通过验收。');
    else if (!acceptance) gaps.add('缺少本次提交通过验收的回执。');
  } else {
    if (after.acceptanceStatus !== 'none') gaps.add('交办验收状态与验收要求不一致。');
    // The criterion is free text. A matching label, saved draft or reply to
    // the owner cannot establish that the requested business action occurred.
    gaps.add('缺少符合本项完成标准的业务凭证或本人确认。交办回传不能证明已对外交付。');
  }
  return before.documents || documents ? !!documents?.length : !!acceptance;
}

/** Shared by review writes and historical reads. A checked task is a required
 * fact if selected, but only a matching work result can establish delivery. */
export function assessOutcome(item: WorkPlanItem, proof: PlanningReference[]) {
  if (!Array.isArray(proof)) proof = [];
  const outcomes = item.references.filter(ref => ref.purpose === 'fulfills');
  const evidence: PlanningReference[] = [], gaps = new Set<string>();
  let produced = false;
  if (!outcomes.some(ref => ref.kind === 'work')) gaps.add(outcomes.length
    ? '仅凭待办状态无法核实交付，还需成果证据或本人确认。'
    : '缺少成果证据或本人确认。');
  for (const ref of outcomes) {
    const matches = proof.filter(row => row?.kind === ref.kind && row.id === ref.id);
    const current = matches[0];
    if (!current || matches.length !== 1 || !matchesObservation(ref, current)) {
      gaps.add(ref.kind === 'todo' ? '缺少原来源的待办状态核验记录。' : '缺少对应交办的成果核验记录。');
      continue;
    }
    const before = ref.observation, after = current.observation;
    if (before?.kind === 'work' && after?.kind === 'work') {
      const observation = verifiedWorkObservation(after);
      produced = assessWork(before, observation, item.outcome, gaps) || produced;
      evidence.push({ ...current, observation });
      continue;
    }
    if (after?.kind === 'todo' && after.status !== 'completed') {
      gaps.add(after.ownerStatus === 'finished' || after.ownerStatus === 'completed'
        ? '本人份额已完成，仍缺整项待办完成的记录。' : '尚未核实整项待办已完成。');
    }
    evidence.push(current);
  }
  if (proof.length !== evidence.length) gaps.add('部分证据与原采纳项无法一一对应。');
  return { delivered: produced && !gaps.size, produced, evidence, gaps: [...gaps] };
}

export async function outcomeEvidence(repo: WorkPlanningRepo, facts: Facts, item: WorkPlanItem) {
  const proof: PlanningReference[] = [];
  for (const ref of item.references) {
    if (ref.purpose !== 'fulfills') continue;
    const observation = await observe(repo, facts, ref);
    if (observation) proof.push({ ...ref, observation });
  }
  return assessOutcome(item, proof);
}

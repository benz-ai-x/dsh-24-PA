import { matchesOperationSource } from './ontology-sources.js';
import type { WorkPlanningRepo } from './repo/work-planning.js';
import type { SourceMembershipRow } from './repo/source-projection.js';
import type { ActionOperationRow } from './repo/work.js';
import type { SourceTarget } from './source-registry.js';
import type { WorkPlanning } from './work-planning.js';
import type { PlanningObservation, PlanningReference, PlatformObservation } from './work-planning-model.js';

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
      return { ...source, kind: 'todo', status: task.status };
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
    acceptanceStatus: work.acceptanceStatus ?? 'none', acceptanceRequired: work.acceptanceRequired, completionCriteria: work.completionCriteria } : null;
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

export function provesOutcome(accepted: PlanningReference, proof: PlanningReference, outcome: string): boolean {
  const before = accepted.observation, after = proof.observation;
  if (accepted.purpose !== 'fulfills' || proof.purpose !== 'fulfills' || accepted.kind !== proof.kind || accepted.id !== proof.id
    || !before || !after || before.kind !== accepted.kind || after.kind !== accepted.kind || !after.observedAt) return false;
  if (before.kind === 'work' && after.kind === 'work') return after.status === 'completed'
    && (after.acceptanceStatus === 'accepted' || (!after.acceptanceRequired && after.acceptanceStatus === 'none'))
    && !!outcome.trim() && before.completionCriteria?.trim() === outcome.trim()
    && after.completionCriteria?.trim() === outcome.trim();
  return before.kind === 'todo' && after.kind === 'todo' && after.status === 'completed'
    && sameSource(before, after);
}

export async function outcomeEvidence(repo: WorkPlanningRepo, facts: Facts, references: PlanningReference[], outcome: string): Promise<PlanningReference[]> {
  const outcomes = references.filter(ref => ref.purpose === 'fulfills');
  const evidence: PlanningReference[] = [];
  for (const ref of outcomes) {
    const observation = await observe(repo, facts, ref);
    if (!observation || !provesOutcome(ref, { ...ref, observation }, outcome)) throw new Error('完成结论缺少对应的当前成果证据。');
    evidence.push({ ...ref, observation });
  }
  if (!evidence.length) throw new Error('完成结论缺少成果关系或本人说明，排期和背景不能证明交付。');
  return evidence;
}

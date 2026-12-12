import type { EvidenceRef, ObjectRef, ObjectView } from './ontology-types.js';
import type { Repos } from './repo.js';
import type { PlanningRow } from './repo/work-planning.js';
import type { WorkOwnerInput } from './work-owner-input.js';
import { visibleSources } from './ontology-sources.js';
import type { SourceRegistry } from './source-registry.js';
import { sourceScopeFingerprint } from './source-config.js';
import { confirmsDelivery, provesOutcome } from './work-planning-evidence.js';
import type { AcceptedWorkPlan, DailyWorkPlan, DailyWorkReview, FocusSet, PlanningContent, PlanningReference, ReviewResult, WorkPlanItem } from './work-planning-model.js';

const dayId = (day: DailyWorkPlan | DailyWorkReview) => `day:${day.timeZone}:${day.date}`;
const reviewId = (day: DailyWorkPlan | DailyWorkReview) => `review:${day.timeZone}:${day.date}`;
const absent = '找不到指定的工作规划对象或版本。';

async function readRow<T extends PlanningContent>(repos: Repos, id: string, version?: ObjectRef['version']) {
  if (version !== undefined && (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1)) throw new Error('工作规划版本无效。');
  const row = version === undefined ? await repos.workPlanning.get<T>(id) : await repos.workPlanning.revision<T>(id, version);
  if (!row || row.id !== id || (version !== undefined && row.revision !== version)) throw new Error(absent);
  return row;
}

/** A later proposal carries a copy of the accepted snapshot. Always resolve the
 * revision that actually established the decision, including when looking up "today". */
async function acceptance(repos: Repos, id: string, version?: ObjectRef['version']) {
  if (!id.startsWith('day:')) throw new Error(absent);
  const revision = version ?? (await readRow<DailyWorkPlan>(repos, id)).content.accepted?.revision;
  if (!revision) throw new Error('尚无主人采纳的每日工作计划。');
  const row = await readRow<DailyWorkPlan>(repos, id, revision), accepted = row.content.accepted;
  if (!accepted || accepted.revision !== row.revision || dayId(row.content) !== id) throw new Error('该修订不是指定的采纳版本。');
  return { row, accepted };
}

export async function firstAccepted(repos: Repos, workspaceId: string, date: string, timeZone: string, version?: ObjectRef['version']): Promise<ObjectRef> {
  const id = `day:${timeZone}:${date}`, { accepted } = await acceptance(repos, id, version);
  const first = accepted.items[0];
  if (!first) throw new Error('该采纳版本没有选中项。');
  return { workspaceId, kind: 'planItem', id, version: accepted.revision, itemId: first.id };
}

function relate(view: ObjectView, purpose: string, target: ObjectRef, evidence: EvidenceRef[] = []) {
  view.relations.push({ purpose, target, evidence });
  view.evidence.push(...evidence);
}

function ownerProof(view: ObjectView, source: ObjectRef, fact: string, at: string, input?: WorkOwnerInput, quote?: string, messageId?: string) {
  const message = input?.messages?.find(row => messageId ? row.id === messageId : row.text === quote);
  if (!message?.id || !message.text || !input?.sourceId) {
    view.missing.push('缺少主人确认的原消息依据。');
    return;
  }
  view.evidence.push({ source, fact, observedAt: at, value: { sourceId: input.sourceId, kind: input.kind, messageId: message.id, instruction: message.text } });
}

function reference(view: ObjectView, itemId: string, ref: PlanningReference, fulfilled = false) {
  const observed = ref.observation, workspaceId = view.ref.workspaceId;
  const target: ObjectRef = { workspaceId, kind: ref.kind, id: ref.id };
  const evidence: EvidenceRef[] = [];
  if (!ref.purpose) view.missing.push(`缺少关联用途（${ref.id}）。`);
  if (!observed || observed.kind !== ref.kind || !observed.observedAt || (observed.kind !== 'work'
    && (!observed.sourceId || !observed.nativeId || !observed.identityKey || !observed.registrationRevision || !observed.scopeHash))) {
    view.missing.push(`缺少原来源或观测依据（${ref.id}）。`);
  } else {
    if (observed.kind !== 'work') Object.assign(target, { platform: observed.platform, identityKey: observed.identityKey, containerId: observed.sourceId });
    const scheduled = observed.kind === 'calendar' && ref.purpose === 'schedules';
    const fact = fulfilled ? 'fulfilled' : scheduled ? 'scheduled' : ref.purpose === 'context' ? 'context' : 'observed';
    evidence.push({ source: target, fact, observedAt: observed.observedAt, value: { ...observed, itemId } });
    if (scheduled && observed.operationId) {
      const operation: ObjectRef = { workspaceId, kind: 'operation', id: observed.operationId };
      relate(view, 'schedules', operation, [{ source: operation, fact: 'scheduled', observedAt: observed.acceptedAt ?? null, value: { ...observed, itemId } }]);
    }
  }
  const prior = fulfilled && view.relations.find(row => row.purpose === ref.purpose && row.target.kind === ref.kind
    && row.target.id === ref.id && row.evidence.some(entry => entry.value?.itemId === itemId));
  if (prior) {
    prior.evidence.push(...evidence);
    view.evidence.push(...evidence);
  } else relate(view, ref.purpose ?? 'unknown', target, evidence);
}

function reviewOutcome(view: ObjectView, item: WorkPlanItem, selected: WorkPlanItem[], review: PlanningRow<DailyWorkReview>, source: ObjectRef, result: ReviewResult) {
  if (result.status !== 'completed') return;
  if (result.evidence === 'owner' && result.confirmationMessageId) {
    const text = result.confirmationSource?.messages.find(row => row.id === result.confirmationMessageId)?.text;
    if (!text || !confirmsDelivery(text, item.id, selected)) return;
    ownerProof(view, source, 'fulfilled', review.content.observedAt, result.confirmationSource, undefined, result.confirmationMessageId);
    return;
  }
  const outcomes = item.references.filter(ref => ref.purpose === 'fulfills'), proof = result.outcomeEvidence ?? [];
  if (result.evidence === 'platform' && outcomes.length && proof.length === outcomes.length
    && outcomes.every((ref, index) => provesOutcome(ref, proof[index]!, item.outcome))) {
    for (const ref of proof) reference(view, item.id, ref, true);
  }
}

async function itemView(repos: Repos, view: ObjectView, day: DailyWorkPlan, accepted: AcceptedWorkPlan) {
  const { id, workspaceId, itemId } = view.ref;
  const item = accepted.items.find(row => row.id === itemId);
  if (!item) throw new Error('指定的计划项不在该采纳版本的选中项内。');
  const plan: ObjectRef = { workspaceId, kind: 'acceptedPlan', id, version: accepted.revision };
  relate(view, 'acceptedIn', plan);
  ownerProof(view, plan, 'accepted', accepted.confirmedAt, accepted.confirmationSource, accepted.confirmation);
  if (item.focusId) {
    const version = accepted.evidence.focusRevision;
    const focus = version && await repos.workPlanning.revision<FocusSet>('focus', version);
    if (focus && focus.revision === version && focus.content.items.some(row => row.id === item.focusId)) {
      relate(view, 'focus', { workspaceId, kind: 'focus', id: 'focus', version, itemId: item.focusId });
    } else view.missing.push('缺少采纳时的近期重点版本。');
  }
  for (const ref of item.references) reference(view, item.id, ref);

  const review = await repos.workPlanning.reviewForAcceptance(reviewId(day), accepted.revision);
  if (review && review.id === reviewId(day) && reviewId(review.content) === review.id && review.content.acceptedRevision === accepted.revision) {
    const result = review.content.results.find(row => row.itemId === item.id);
    if (result) {
      const source: ObjectRef = { workspaceId, kind: 'review', id: review.id, version: review.revision, itemId };
      relate(view, 'reviewedBy', source, [{ source, fact: 'reviewed', observedAt: review.content.observedAt,
        value: { status: result.status, acceptedRevision: accepted.revision } }]);
      reviewOutcome(view, item, accepted.items, review, source, result);
    } else view.missing.push('原复盘缺少对应计划项。');
  }
  const delivered = view.evidence.some(row => row.fact === 'fulfilled');
  if (!delivered) view.missing.push('缺少该采纳项的成果证据。');
  const delivery = delivered ? 'delivered' : view.evidence.some(row => row.fact === 'scheduled') ? 'scheduled' : 'unknown';
  view.facts = { title: item.title, outcome: item.outcome, nextAction: item.nextAction, delivery };
}

/** Read recorded observations only. Authorization of the caller and its sources
 * belongs to the shared boundary, before returning this view to that caller. */
export async function readPlanningObject(repos: Repos, ref: ObjectRef): Promise<ObjectView> {
  const { id, kind, workspaceId, itemId, version } = ref;
  const view: ObjectView = { ref: { ...ref }, facts: {}, evidence: [], relations: [], missing: [] };
  if (kind === 'focus' && id === 'focus') {
    const row = await readRow<FocusSet>(repos, id, version), set = row.content;
    const items = itemId === undefined ? set.items : set.items.filter(item => item.id === itemId);
    if (itemId !== undefined && !items.length) throw new Error(absent);
    view.ref.version = row.revision;
    view.facts = { items };
    ownerProof(view, view.ref, 'confirmed', row.updated_at.toISOString(), set.confirmationSource, set.confirmation);
  } else if (kind === 'plan' && id.startsWith('day:') && itemId === undefined) {
    const row = await readRow<DailyWorkPlan>(repos, id, version), day = row.content;
    if (dayId(day) !== id) throw new Error(absent);
    view.ref.version = row.revision;
    view.facts = { date: day.date, timeZone: day.timeZone, decisions: day.decisions,
      items: day.items.map(({ id, title, outcome, nextAction }) => ({ id, title, outcome, nextAction })), acceptedRevision: day.accepted?.revision ?? null };
    if (day.accepted) relate(view, 'accepted', { workspaceId, kind: 'acceptedPlan', id, version: day.accepted.revision });
    for (const item of day.items) for (const ref of item.references) reference(view, item.id, ref);
  } else if ((kind === 'acceptedPlan' && itemId === undefined) || (kind === 'planItem' && version !== undefined && itemId)) {
    const { row, accepted } = await acceptance(repos, id, version);
    view.ref.version = accepted.revision;
    if (kind === 'planItem') await itemView(repos, view, row.content, accepted);
    else {
      view.facts = { confirmedAt: accepted.confirmedAt, selectedItemIds: accepted.items.map(item => item.id), resolvedDecisions: accepted.resolvedDecisions ?? [] };
      ownerProof(view, view.ref, 'accepted', accepted.confirmedAt, accepted.confirmationSource, accepted.confirmation);
      for (const item of accepted.items) {
        relate(view, 'contains', { workspaceId, kind: 'planItem', id, version: accepted.revision, itemId: item.id });
        for (const ref of item.references) reference(view, item.id, ref);
      }
    }
  } else if (kind === 'review' && id.startsWith('review:')) {
    const row = await readRow<DailyWorkReview>(repos, id, version), review = row.content;
    if (reviewId(review) !== id) throw new Error(absent);
    const results = itemId === undefined ? review.results : review.results.filter(item => item.itemId === itemId);
    if (itemId !== undefined && !results.length) throw new Error(absent);
    view.ref.version = row.revision;
    view.facts = { acceptedRevision: review.acceptedRevision, results: results.map(({ itemId, status, detail }) => ({ itemId, status, detail })) };
    const plan = await repos.workPlanning.revision<DailyWorkPlan>(dayId(review), review.acceptedRevision);
    const selected = plan?.content.accepted?.revision === review.acceptedRevision ? plan.content.accepted.items : [];
    for (const result of results) {
      const target: ObjectRef = { workspaceId, kind: 'planItem', id: dayId(review), version: review.acceptedRevision, itemId: result.itemId };
      relate(view, 'reviews', target);
      const item = selected.find(item => item.id === result.itemId);
      if (!item) view.missing.push('缺少复盘对应的原采纳项。');
      else {
        for (const ref of item.references) reference(view, item.id, ref);
        const before = view.evidence.length;
        reviewOutcome(view, item, selected, row, { ...view.ref, itemId: item.id }, result);
        if (view.evidence.length === before) view.missing.push(`缺少成果证据（${item.id}）。`);
      }
    }
  } else throw new Error(absent);
  return view;
}

/** Frozen observations survive changes to business state. Access to those
 * observations does not survive removal of their source or original grant. */
export async function assertPlanningAccess(repos: Repos, view: ObjectView, registry?: SourceRegistry): Promise<void> {
  const denied = () => new Error('工作规划原来源、身份或交办授权已变化，无法读取历史依据。');
  // Check relationships directly. Older work references have no observations, but still identify a grant.
  const checked = new Set<string>();
  for (const { target } of view.relations) {
    if (target.kind !== 'work' || checked.has(target.id)) continue;
    checked.add(target.id);
    const work = await repos.workItems.get(target.id);
    if (!work || work.mandate_state === 'revoked') throw denied();
    if (work.decision_id || work.mandate_id) {
      const mandate = await repos.workMandates.forWork(work.id);
      if (work.mandate_state !== 'active' || !mandate || mandate.id !== work.mandate_id || mandate.decision_id !== work.decision_id
        || mandate.snapshot.workItemId !== work.id || mandate.snapshot.decisionId !== work.decision_id) throw denied();
    }
  }
  const sources = await repos.sources.list();
  const current = registry && await visibleSources(registry);
  for (const { source, value } of view.evidence) {
    if (source.workspaceId !== view.ref.workspaceId) throw denied();
    if (source.kind === 'calendar' || source.kind === 'todo') {
      const row = sources.find(entry => entry.id === value?.sourceId);
      if (!value || !row || row.removed || !row.registration.enabled || row.registration.domain !== source.kind
        || !row.identity_key || row.identity_key !== value.identityKey || row.registration.platform !== value.platform
        || row.revision !== value.registrationRevision || row.scope_hash !== value.scopeHash || row.scope_hash !== sourceScopeFingerprint(row.registration)) throw denied();
      const visible = current?.find(entry => entry.id === row.id && entry.identityKey === row.identity_key
        && entry.revision === row.revision && entry.scopeHash === row.scope_hash);
      if (current && !visible) throw denied();
      if (row.registration.resourceKind === 'calendar') {
        // Pinning runs in the acceptance transaction with the local registry rows.
        // The actual read also requires the current connection via visibleSources.
        let calendarId = visible?.resource.id ?? row.registration.resourceId;
        if (calendarId === 'primary') {
          const proof = await repos.sources.evidence(row.id);
          if (proof?.registration_revision !== row.revision || proof.scope_hash !== row.scope_hash
            || proof.evidence.state !== 'verified' || proof.evidence.capabilities.read !== 'allowed'
            || proof.evidence.resource?.kind !== 'calendar') throw denied();
          calendarId = proof.evidence.resource.id;
        }
        if (!calendarId || calendarId === 'primary' || calendarId !== value.calendarId) throw denied();
      }
    }
  }
}

import type { EvidenceRef, ObjectRef, ObjectView } from './ontology-types.js';
import type { Repos } from './repo.js';
import { sourceObjectId } from './repo/source-projection.js';
import type { WorkOwnerInput } from './work-owner-input.js';
import { visibleSources } from './ontology-sources.js';
import type { SourceRegistry } from './source-registry.js';
import { sourceScopeFingerprint } from './source-config.js';
import { assessOutcome, confirmsDelivery } from './work-planning-evidence.js';
import type { AcceptedWorkPlan, DailyWorkPlan, DailyWorkReview, FocusSet, PlanningContent, PlanningObservation, PlanningReference, ReviewResult, WorkPlanItem } from './work-planning-model.js';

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
  const items = accepted.items;
  if (!Array.isArray(items) || !items.length || items.length > 3 || items.some(item => typeof item?.id !== 'string' || !item.id.trim() || item.id.trim() !== item.id)
    || new Set(items.map(item => item.id)).size !== items.length) throw new Error('采纳版本须有一至三项编号明确且不重复的选中项。');
  return { row, accepted };
}

export async function acceptedItems(repos: Repos, workspaceId: string, date: string, timeZone: string, version?: ObjectRef['version']): Promise<ObjectRef[]> {
  const id = `day:${timeZone}:${date}`, { accepted } = await acceptance(repos, id, version);
  return accepted.items.map(item => ({ workspaceId, kind: 'planItem', id, version: accepted.revision, itemId: item.id }));
}

export async function firstAccepted(repos: Repos, workspaceId: string, date: string, timeZone: string, version?: ObjectRef['version']): Promise<ObjectRef> {
  return (await acceptedItems(repos, workspaceId, date, timeZone, version))[0]!;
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

// Result receipts pass through assessOutcome before being exposed as separate
// facts. In particular an old work status alone cannot establish a submission.
function observedFact(source: ObjectRef, fact: string, itemId: string, observed: PlanningObservation): EvidenceRef {
  if (observed.kind !== 'work') return { source, fact, observedAt: observed.observedAt, value: { ...observed, itemId } };
  const { kind, observedAt, status, acceptanceStatus, acceptanceRequired, revision, completionCriteria } = observed;
  return { source, fact, observedAt, value: { itemId, kind, observedAt, status, acceptanceStatus, acceptanceRequired, revision, completionCriteria } };
}

function resultFacts(target: ObjectRef, itemId: string, proof: PlanningObservation, fulfilled: boolean): EvidenceRef[] {
  if (proof.kind === 'todo') return [observedFact(target, 'todoStatus', itemId, proof)];
  if (proof.kind !== 'work') return [];
  const evidence = [observedFact(target, fulfilled ? 'fulfilled' : 'observed', itemId, proof)];
  for (const doc of proof.documents ?? []) {
    const source: ObjectRef = { workspaceId: target.workspaceId, kind: 'operation', id: doc.operationId };
    evidence.push({ source, fact: 'document', observedAt: doc.observedAt, value: { itemId, revision: doc.revision, runId: doc.runId } });
  }
  if (proof.submission) {
    const source: ObjectRef = { workspaceId: target.workspaceId, kind: 'workerRun', id: proof.submission.runId };
    evidence.push({ source, fact: 'submitted', observedAt: proof.submission.observedAt, value: { itemId } });
  }
  if (proof.acceptance) {
    const { requestId, runId, revision, observedAt } = proof.acceptance;
    evidence.push({ source: target, fact: 'acceptedResult', observedAt, value: { itemId, requestId, runId, revision } });
  }
  return evidence;
}

interface Assessment { evidence: PlanningReference[]; reviewed: boolean; fulfilled: boolean; gaps: string[] }

function reference(view: ObjectView, itemId: string, ref: PlanningReference, assessment?: Assessment) {
  const observed = ref.observation, workspaceId = view.ref.workspaceId;
  const target: ObjectRef = { workspaceId, kind: ref.kind, id: ref.id };
  const evidence: EvidenceRef[] = [];
  if (!ref.purpose) {
    view.missing.push(`缺少关联用途（${ref.id}）。`);
    assessment?.gaps.push('原记录缺少关联用途。');
  }
  const platform = observed && observed.kind === ref.kind && observed.kind !== 'work' ? observed : undefined;
  if (platform?.sourceId) Object.assign(target, { platform: platform.platform, identityKey: platform.identityKey, containerId: platform.sourceId });
  if (!observed || observed.kind !== ref.kind || !Number.isFinite(Date.parse(observed.observedAt)) || (platform
    && (!platform.sourceId || !platform.platform || !platform.nativeId || !platform.identityKey || !platform.registrationRevision || !platform.scopeHash))) {
    view.missing.push(`缺少原来源或观测依据（${ref.id}）。`);
    assessment?.gaps.push('原记录缺少来源或观测依据。');
    // A missing observation time does not erase the source's permission check.
    if (platform?.sourceId) {
      const { sourceId, registrationRevision, scopeHash, identityKey, nativeId } = platform;
      evidence.push({ source: target, fact: 'source', observedAt: null, value: { itemId, sourceId, registrationRevision,
        scopeHash, identityKey, nativeId, platform: platform.platform, ...(platform.kind === 'calendar' && { calendarId: platform.calendarId }) } });
    }
  } else {
    const scheduled = observed.kind === 'calendar' && ref.purpose === 'schedules';
    const fact = scheduled ? 'scheduled' : ref.purpose === 'context' ? 'context' : 'observed';
    const proof = ref.purpose === 'fulfills' && assessment?.evidence.find(row => row.kind === ref.kind && row.id === ref.id)?.observation;
    // Keep the adoption observation as well, so even a later review rechecks the original grant.
    if (!proof || assessment?.reviewed) evidence.push(observedFact(target, fact, itemId, observed));
    if (proof && assessment) evidence.push(...resultFacts(target, itemId, proof, assessment.fulfilled));
    if (scheduled && observed.operationId) {
      const operation: ObjectRef = { workspaceId, kind: 'operation', id: observed.operationId };
      relate(view, 'schedules', operation, [{ source: operation, fact: 'scheduled', observedAt: observed.acceptedAt ?? null, value: { ...observed, itemId } }]);
    }
  }
  relate(view, ref.purpose ?? 'unknown', target, evidence);
}

type ReviewEntry = { result: ReviewResult; source: ObjectRef; observedAt: string };

// A review is a frozen observation in its own right. Never fill missing proof
// from a different review, a new run, or today's platform projection.
function itemOutcome(view: ObjectView, item: WorkPlanItem, selected: WorkPlanItem[], review?: ReviewEntry) {
  const result = review?.result;
  const proof = result ? result.outcomeEvidence ?? [] : item.references.filter(ref => ref.purpose === 'fulfills');
  const assessment = assessOutcome(item, proof);
  const platform = assessment.delivered && (!result || (result.status === 'completed' && result.evidence === 'platform'));
  const gaps: string[] = [], before = view.evidence.length;
  const judgment = { evidence: assessment.evidence, reviewed: !!review, fulfilled: platform, gaps };
  for (const ref of item.references) reference(view, item.id, ref, judgment);
  if (review && result?.status === 'completed' && result.evidence === 'owner') {
    const message = result.confirmationSource?.messages?.find(row => row.id === result.confirmationMessageId);
    if (message?.id && message.text && result.confirmationSource?.sourceId && confirmsDelivery(message.text, item.id, selected)) {
      ownerProof(view, review.source, 'fulfilled', review.observedAt, result.confirmationSource, undefined, message.id);
    } else gaps.push('缺少本人明确确认这项交付的原消息。');
  }
  const evidence = view.evidence.slice(before);
  const delivered = evidence.some(entry => entry.fact === 'fulfilled');
  if (!delivered) {
    gaps.push(...assessment.gaps);
    if (result?.status === 'completed') gaps.push('原复盘记为完成，留存的依据不足以核实交付。');
    else if (result && assessment.delivered) gaps.push('原复盘未确认交付。');
    if (!gaps.length) gaps.push('缺少该采纳项的成果证据。');
  }
  const delivery = delivered ? 'delivered' : assessment.produced ? 'produced'
    : evidence.some(entry => entry.fact === 'scheduled') ? 'scheduled' : 'unknown';
  const unique = [...new Set(gaps)];
  view.missing.push(...unique);
  return { delivery, gaps: unique };
}

async function itemView(repos: Repos, view: ObjectView, day: DailyWorkPlan, accepted: AcceptedWorkPlan) {
  const { id, workspaceId, itemId } = view.ref;
  const item = accepted.items.find(row => row.id === itemId);
  if (!item) throw new Error('指定的计划项不在该采纳版本的选中项内。');
  const plan: ObjectRef = { workspaceId, kind: 'acceptedPlan', id, version: accepted.revision };
  relate(view, 'acceptedIn', plan);
  ownerProof(view, plan, 'accepted', accepted.confirmedAt, accepted.confirmationSource, accepted.confirmation);
  if (item.focusId) {
    const version = accepted.evidence?.focusRevision;
    const focus = version && await repos.workPlanning.revision<FocusSet>('focus', version);
    if (focus && focus.id === 'focus' && focus.revision === version && focus.content.items.some(row => row.id === item.focusId)) {
      relate(view, 'focus', { workspaceId, kind: 'focus', id: 'focus', version, itemId: item.focusId });
    } else view.missing.push('缺少采纳时的近期重点版本。');
  }
  const review = await repos.workPlanning.reviewForAcceptance(reviewId(day), accepted.revision);
  let entry: ReviewEntry | undefined;
  if (review) {
    if (review.id !== reviewId(day) || reviewId(review.content) !== review.id || review.content.acceptedRevision !== accepted.revision) throw new Error(absent);
    const results = review.content.results.filter(row => row.itemId === item.id);
    if (results.length !== 1) throw new Error('原复盘缺少唯一对应的计划项。');
    const source: ObjectRef = { workspaceId, kind: 'review', id: review.id, version: review.revision, itemId };
    entry = { source, result: results[0]!, observedAt: review.content.observedAt };
    relate(view, 'reviewedBy', source, [{ source, fact: 'reviewed', observedAt: entry.observedAt,
      value: { status: entry.result.status, acceptedRevision: accepted.revision } }]);
  }
  view.facts = { date: day.date, timeZone: day.timeZone, acceptedRevision: accepted.revision,
    title: item.title, outcome: item.outcome, nextAction: item.nextAction, ...itemOutcome(view, item, accepted.items, entry) };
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
      view.facts = { date: row.content.date, timeZone: row.content.timeZone, confirmedAt: accepted.confirmedAt, selectedItemIds: accepted.items.map(item => item.id), resolvedDecisions: accepted.resolvedDecisions ?? [] };
      ownerProof(view, view.ref, 'accepted', accepted.confirmedAt, accepted.confirmationSource, accepted.confirmation);
      for (const item of accepted.items) {
        relate(view, 'contains', { workspaceId, kind: 'planItem', id, version: accepted.revision, itemId: item.id });
        for (const ref of item.references) reference(view, item.id, ref);
      }
    }
  } else if (kind === 'review' && id.startsWith('review:')) {
    const row = await readRow<DailyWorkReview>(repos, id, version), review = row.content;
    if (reviewId(review) !== id) throw new Error(absent);
    if (!Number.isSafeInteger(review.acceptedRevision) || review.acceptedRevision < 1) throw new Error('原复盘缺少采纳版本。');
    const results = itemId === undefined ? review.results : review.results.filter(item => item.itemId === itemId);
    view.ref.version = row.revision;
    const { accepted } = await acceptance(repos, dayId(review), review.acceptedRevision);
    const selected = itemId === undefined ? accepted.items : accepted.items.filter(item => item.id === itemId);
    if (!selected.length || results.length !== selected.length) throw new Error(absent);
    const facts = selected.map(item => {
      const result = results.find(row => row.itemId === item.id);
      if (!result) throw new Error('原复盘缺少对应计划项。');
      const { itemId, status, detail } = result;
      relate(view, 'reviews', { workspaceId, kind: 'planItem', id: dayId(review), version: review.acceptedRevision, itemId });
      const entry = { result, source: { ...view.ref, itemId }, observedAt: review.observedAt };
      return { itemId, status, detail, ...itemOutcome(view, item, accepted.items, entry) };
    });
    view.facts = { date: review.date, timeZone: review.timeZone, acceptedRevision: review.acceptedRevision, results: facts,
      ...(itemId === undefined ? { adjustments: review.adjustments, question: review.question } : {}) };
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
    if (work.decision_id || work.mandate_id || work.mandate_state) {
      const mandate = await repos.workMandates.forWork(work.id);
      if (work.mandate_state !== 'active' || !mandate || mandate.id !== work.mandate_id || mandate.decision_id !== work.decision_id
        || mandate.snapshot?.id !== mandate.id || mandate.snapshot.workItemId !== work.id || mandate.snapshot.decisionId !== work.decision_id) throw denied();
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
      if (typeof value.nativeId === 'string' && source.id !== sourceObjectId({
        domain: source.kind, platform: row.registration.platform, identityKey: row.identity_key,
      }, value.nativeId)) throw denied();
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

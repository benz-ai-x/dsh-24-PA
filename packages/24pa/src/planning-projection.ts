import { visibleSources, visibleTarget } from './ontology-sources.js';
import { canReadPlanningWork, canReadPlanningObservation, completePlanningObservation } from './planning-work-access.js';
import { assessOutcome, confirmsDelivery } from './work-planning-evidence.js';
import type { Repos } from './repo.js';
import type { PlanningRow } from './repo/work-planning.js';
import type { SourceRegistry, SourceTarget } from './source-registry.js';
import type { WorkPlanning } from './work-planning.js';
import type { DailyWorkPlan, DailyWorkReview, PlanningReference, ReviewResult, WorkPlanItem } from './work-planning-model.js';

type Context = Awaited<ReturnType<WorkPlanning['context']>>;
type Snapshot = Awaited<ReturnType<WorkPlanning['snapshot']>> & Partial<Pick<Context, 'previousDay' | 'work' | 'missing'>>;
const hidden = '因来源或交办授权变化，部分内容已隐藏。请按原编号核对，不能把后面的项当成缺失项。复盘只提交可见项，隐藏项将记为未知。';
function hiddenPositions<T>(all: T[] = [], visible: T[]) {
  return all.flatMap((row, index) => visible.includes(row) ? [] : [index + 1]);
}

function withGaps<T>(row: T, item: WorkPlanItem) {
  const refs = item.references ?? [], legacyGaps = [];
  if (refs.some(ref => !ref.purpose)) legacyGaps.push('原记录缺少关联用途。');
  if (refs.some(ref => !completePlanningObservation(ref))) legacyGaps.push('原记录缺少来源或观测依据。');
  return legacyGaps.length ? { ...row, legacyGaps } : row;
}

async function planningReader(repos: Repos<'sources' | 'workItems'>, registry: SourceRegistry, targets?: SourceTarget[]) {
  const [sources, visible] = await Promise.all([repos.sources.list(), visibleSources(registry)]);
  const current = targets ? targets.flatMap(target => {
    const source = visibleTarget(visible, target);
    return source && registry.isOriginalConnection(target) ? [source] : [];
  }) : visible;
  const workAccess = new Map<string, boolean>();

  async function loadWork(ids: string[]) {
    const missing = [...new Set(ids.filter(id => !workAccess.has(id)))];
    if (!missing.length) return;
    const grants = await repos.workItems.planningGrants(missing);
    for (const id of missing) workAccess.set(id, false);
    for (const { work, mandate } of grants) workAccess.set(work.id, canReadPlanningWork(work, mandate, sources, current));
  }

  async function readable(refs: PlanningReference[] = []) {
    await loadWork(refs.filter(ref => ref.kind === 'work').map(ref => ref.id));
    for (const ref of refs) {
      if (ref.kind === 'work') {
        if (!workAccess.get(ref.id)) return false;
        continue;
      }
      const pin = ref.observation;
      // Legacy platform references with no source are gaps, not proof of revocation.
      if (!pin || pin.kind !== ref.kind || !pin.sourceId) continue;
      if (!await canReadPlanningObservation(repos, ref.kind, ref.id, pin, sources, current)) return false;
    }
    return true;
  }

  async function items(rows: WorkPlanItem[] = []) {
    const result = [];
    for (const row of rows) if (await readable(row.references)) result.push(row);
    return result;
  }

  async function reviewEntry(item: WorkPlanItem | undefined, results: ReviewResult[]) {
    const matches = item && results.filter(result => result.itemId === item.id);
    const result = matches?.length === 1 ? matches[0] : undefined;
    if (!item || !result) return { missing: 'plan' as const };
    if (!await readable(item.references) || !await readable(result.outcomeEvidence)) return { missing: 'access' as const };
    return { item, result };
  }

  return { reviewEntry, items, loadWork, workAccess };
}

function supportedProgress(item: WorkPlanItem, result: ReviewResult, selected: WorkPlanItem[]): boolean {
  const proof = result.outcomeEvidence ?? [];
  if (!item.references || [...item.references, ...proof].some(ref => !ref.purpose || !completePlanningObservation(ref))) return false;
  if (result.evidence === 'platform') return result.status === 'completed' && assessOutcome(item, proof).delivered;
  const message = result.confirmationSource?.messages?.find(row => row.id === result.confirmationMessageId);
  if (result.evidence !== 'owner' || !result.confirmationSource?.sourceId || !message?.id || !message.text?.trim()) return false;
  return result.status === 'completed' ? confirmsDelivery(message.text, item.id, selected) : ['progress', 'blocked', 'changed'].includes(result.status);
}

// A preview has the additional limit of the sources available to this trial.
// Never pass the original messages, evidence or unreviewed plan to the renderer.
export async function visibleMorningProgress(previous: Context['previousDay'], repos: Repos<'sources' | 'workItems'>, registry: SourceRegistry, targets: SourceTarget[]) {
  const progress: { title: string; detail: string }[] = [];
  const missing = new Set<'review' | 'plan' | 'access' | 'evidence'>();
  const review = previous.review?.content, accepted = previous.reviewedPlan?.content.accepted;
  if (!review) missing.add('review');
  else if (!accepted || review.date !== previous.date || review.timeZone !== previous.timeZone ||
    accepted.revision !== review.acceptedRevision || previous.reviewedPlan?.revision !== review.acceptedRevision) missing.add('plan');
  else {
    const { reviewEntry } = await planningReader(repos, registry, targets);
    for (const item of accepted.items) {
      const entry = await reviewEntry(item, review.results);
      if (!entry.result) missing.add(entry.missing);
      else if (!supportedProgress(item, entry.result, accepted.items)) missing.add('evidence');
      else progress.push({ title: item.title, detail: entry.result.detail });
    }
  }
  return { progress, missing: [...missing] };
}

export async function hiddenPlanningItems(repos: Repos<'sources' | 'workItems' | 'workPlanning'>, registry: SourceRegistry, items: WorkPlanItem[]): Promise<Set<string>> {
  if (repos.workPlanning.storage !== 'sqlite') return new Set();
  const reader = await planningReader(repos, registry);
  const visible = await reader.items(items);
  return new Set(items.filter(item => !visible.includes(item)).map(item => item.id));
}

// Only project outgoing records. Validation and review still need the complete
// ledger, and a later proposal may carry an earlier acceptance.
export async function visiblePlanning(value: unknown, repos: Repos<'sources' | 'workItems' | 'workPlanning'>, registry: SourceRegistry) {
  if (repos.workPlanning.storage !== 'sqlite' || !value || typeof value !== 'object') return value;
  const snapshot = 'planId' in value && 'reviewId' in value;
  const id = 'id' in value && typeof value.id === 'string' && 'content' in value ? value.id : '';
  if (!snapshot && !id.startsWith('day:') && !id.startsWith('review:')) return value;
  const { reviewEntry, items, loadWork, workAccess } = await planningReader(repos, registry);

  async function plan(row: PlanningRow<DailyWorkPlan> | null) {
    if (!row) return null;
    const day = row.content, accepted = day.accepted;
    const proposals = await items(day.items), selected = await items(accepted?.items);
    const incomplete = proposals.length !== (day.items?.length ?? 0) || selected.length !== (accepted?.items.length ?? 0);
    // Shared free text can name several items, including the withheld one.
    // Determine positions before decorating visible items with legacy gaps.
    return { ...row, content: { ...day, items: proposals.map(item => withGaps(item, item)),
      ...(incomplete && { hiddenPositions: hiddenPositions(day.items, proposals), decisions: [], evidence: { ...day.evidence, missing: [hidden] } }),
      accepted: accepted && { ...accepted, items: selected.map(item => withGaps(item, item)),
        ...(incomplete && { hiddenPositions: hiddenPositions(accepted.items, selected), confirmation: '', confirmationSource: undefined,
          resolvedDecisions: [], evidence: { ...accepted.evidence, missing: [hidden] } }) } } };
  }

  async function review(row: PlanningRow<DailyWorkReview> | null) {
    if (!row) return null;
    const day = row.content;
    const planId = `day:${day.timeZone}:${day.date}`;
    const original = day.acceptedRevision && await repos.workPlanning.revision<DailyWorkPlan>(planId, day.acceptedRevision);
    const accepted = original && original.id === planId && original.revision === day.acceptedRevision
      && original.content.accepted?.revision === day.acceptedRevision ? original.content.accepted : null;
    const results = [], missing = [], positions = [];
    // Older reviews kept submission order. Positions refer to the original
    // accepted revision, even when the next proposal or access has changed.
    const originalItems = accepted?.items ?? [];
    for (let index = 0; index < Math.max(originalItems.length, day.results.length); index++) {
      const entry = await reviewEntry(originalItems[index], day.results);
      if (entry.result) {
        results.push(withGaps(entry.result, entry.item));
        continue;
      }
      missing.push(entry.missing === 'access' ? hidden : '缺少复盘对应的原采纳项，已隐藏该项，不能用其他项替代。');
      positions.push(index + 1);
    }
    if (!positions.length) return { ...row, content: { ...day, results } };
    return { ...row, content: { ...day, adjustments: [], question: null, questionRepeated: false, missing: [...new Set(missing)],
      hiddenPositions: positions,
      results: results.map(result => ({ ...result, confirmationSource: undefined, confirmationMessageId: undefined })) } };
  }

  if (!snapshot) return id.startsWith('day:') ? plan(value as PlanningRow<DailyWorkPlan>) : review(value as PlanningRow<DailyWorkReview>);
  const day = value as Snapshot, previous = day.previousDay;
  // Context work spans dates and may have no relation to either day's plan.
  if (day.work) await loadWork(day.work.map(row => row.id));
  const work = day.work?.filter(row => !row.revoked && workAccess.get(row.id));
  return { ...day, work, plan: await plan(day.plan), review: await review(day.review), previousReview: await review(day.previousReview),
    previousDay: previous && { ...previous, plan: await plan(previous.plan), reviewedPlan: await plan(previous.reviewedPlan), review: await review(previous.review) },
    ...(work && work.length !== day.work?.length && {
      missing: [...(day.missing ?? []), '部分交办的来源或授权变化，当前无法列出全部交办。'],
    }) };
}

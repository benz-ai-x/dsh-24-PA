import { visibleSources } from './ontology-sources.js';
import { canReadPlanningWork, planningSource } from './planning-work-access.js';
import type { Repos } from './repo.js';
import { sourceObjectId } from './repo/source-projection.js';
import type { PlanningRow } from './repo/work-planning.js';
import type { SourceRegistry } from './source-registry.js';
import type { WorkPlanning } from './work-planning.js';
import type { DailyWorkPlan, DailyWorkReview, PlanningReference, WorkPlanItem } from './work-planning-model.js';

type Context = Awaited<ReturnType<WorkPlanning['context']>>;
type Snapshot = Awaited<ReturnType<WorkPlanning['snapshot']>> & Partial<Pick<Context, 'previousDay' | 'work'>>;
const hidden = '因来源或交办授权变化，部分内容已隐藏。请按原编号核对，不能把后面的项当成缺失项。';
function hiddenPositions<T>(all: T[] = [], visible: T[]) {
  return all.flatMap((row, index) => visible.includes(row) ? [] : [index + 1]);
}

// Only project outgoing records. Validation and review still need the complete
// ledger, and a later proposal may carry an earlier acceptance.
export async function visiblePlanning(value: unknown, repos: Repos, registry: SourceRegistry) {
  if (repos.workPlanning.storage !== 'sqlite' || !value || typeof value !== 'object') return value;
  const snapshot = 'planId' in value && 'reviewId' in value;
  const id = 'id' in value && typeof value.id === 'string' && 'content' in value ? value.id : '';
  if (!snapshot && !id.startsWith('day:') && !id.startsWith('review:')) return value;
  const [sources, current] = await Promise.all([repos.sources.list(), visibleSources(registry)]);
  const workAccess = new Map<string, boolean>();

  async function readable(refs: PlanningReference[] = []) {
    let allowed = true;
    for (const ref of refs) {
      if (ref.kind === 'work') {
        if (!workAccess.has(ref.id)) {
          const work = await repos.workItems.get(ref.id);
          workAccess.set(ref.id, !!work && canReadPlanningWork(work, await repos.workMandates.forWork(ref.id), sources, current));
        }
        if (!workAccess.get(ref.id)) allowed = false;
        continue;
      }
      const pin = ref.observation;
      // Legacy platform references with no source are gaps, not proof of revocation.
      if (!pin || pin.kind !== ref.kind || !pin.sourceId) continue;
      const access = planningSource(ref.kind, pin, sources, current);
      if (!access || access.row.registration.platform !== pin.platform || !pin.identityKey
        || (pin.nativeId && ref.id !== sourceObjectId({ domain: ref.kind, platform: access.row.registration.platform, identityKey: pin.identityKey }, pin.nativeId))
        || (pin.kind === 'calendar' && access.visible?.resource.id !== pin.calendarId)) allowed = false;
    }
    return allowed;
  }

  async function items(rows: WorkPlanItem[] = []) {
    const result = [];
    for (const row of rows) if (await readable(row.references)) result.push(row);
    return result;
  }

  async function plan(row: PlanningRow<DailyWorkPlan> | null) {
    if (!row) return null;
    const day = row.content, accepted = day.accepted;
    const proposals = await items(day.items), selected = await items(accepted?.items);
    if (proposals.length === (day.items?.length ?? 0) && selected.length === (accepted?.items.length ?? 0)) return row;
    // Shared free text can name several items, including the withheld one.
    return { ...row, content: { ...day, items: proposals, hiddenPositions: hiddenPositions(day.items, proposals),
      decisions: [], evidence: { ...day.evidence, missing: [hidden] },
      accepted: accepted && { ...accepted, items: selected, hiddenPositions: hiddenPositions(accepted.items, selected),
        confirmation: '', confirmationSource: undefined, resolvedDecisions: [],
        evidence: { ...accepted.evidence, missing: [hidden] } } } };
  }

  async function review(row: PlanningRow<DailyWorkReview> | null) {
    if (!row) return null;
    const day = row.content;
    const planId = `day:${day.timeZone}:${day.date}`;
    const original = day.acceptedRevision && await repos.workPlanning.revision<DailyWorkPlan>(planId, day.acceptedRevision);
    const accepted = original && original.id === planId && original.revision === day.acceptedRevision
      && original.content.accepted?.revision === day.acceptedRevision ? original.content.accepted : null;
    const results = [], missing = [];
    for (const result of day.results) {
      const item = accepted?.items.find(entry => entry.id === result.itemId);
      if (!item) {
        missing.push('缺少复盘对应的原采纳项，已隐藏该项，不能用其他项替代。');
      } else if (await readable(item.references) && await readable(result.outcomeEvidence)) results.push(result);
      else missing.push(hidden);
    }
    if (results.length === day.results.length) return row;
    return { ...row, content: { ...day, adjustments: [], question: null, questionRepeated: false, missing: [...new Set(missing)],
      hiddenPositions: hiddenPositions(day.results, results),
      results: results.map(result => ({ ...result, confirmationSource: undefined, confirmationMessageId: undefined })) } };
  }

  if (!snapshot) return id.startsWith('day:') ? plan(value as PlanningRow<DailyWorkPlan>) : review(value as PlanningRow<DailyWorkReview>);
  const day = value as Snapshot, previous = day.previousDay;
  return { ...day, plan: await plan(day.plan), review: await review(day.review), previousReview: await review(day.previousReview),
    previousDay: previous && { ...previous, plan: await plan(previous.plan), reviewedPlan: await plan(previous.reviewedPlan), review: await review(previous.review) },
    work: day.work?.filter(row => !row.revoked && workAccess.get(row.id) !== false) };
}

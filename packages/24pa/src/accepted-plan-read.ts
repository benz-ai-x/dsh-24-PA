import { isDeepStrictEqual } from 'node:util';
import { localDay } from './calendar-time.js';
import type { PaConfig } from './config.js';
import { acceptedItems, assertPlanningAccess, firstAccepted, readPlanningObject } from './ontology-planning.js';
import type { EvidenceRef, ObjectRef, ObjectView } from './ontology-types.js';
import type { EvidenceContext } from './ontology-worker.js';
import type { Repos } from './repo/index.js';
import type { TriggerEventRow } from './repo/trigger-event.js';
import type { CapabilityGrant, GrantTarget } from './repo/work-mandate.js';

type PlanRead = 'today_first_accepted' | 'today_all_accepted';

/** A Lead cannot manufacture a broader question by clipping a quote, using a title or adding a note. */
export function planQuestionScope(text: string | null | undefined, quote?: string): PlanRead | undefined {
  const question = (value: string) => value.normalize('NFKC').trim().replace(/[?。.!]+$/u, '').trim().toLowerCase();
  if (!text) return;
  const words = question(text);
  if (quote !== undefined && words !== question(quote)) return;
  const zh = words.replace(/^(?:请)?(?:帮我)?(?:查一下|核对一下|核对|看看|查查)?/u, '');
  const first = /^(?:今天|今日)(?:我)?(?:已)?采纳的(?:第一项(?:工作|重点)?|首项)/u;
  const all = /^(?:今天|今日)(?:我)?(?:最重要的(?:三|3)件事|(?:已)?采纳的(?:全部|所有|各项)(?:工作|事项|重点|计划项)|(?:已)?采纳的(?:三|3)项(?:工作|重点))/u;
  const progress = /^(?:都|分别)?(?:完成了吗|完成了没|交付了吗|做完了吗|进展如何|进度怎么样|完成情况|的进展|的交付依据|是否完成|是否交付)$/u;
  if (first.test(zh)) {
    const detail = zh.replace(first, '');
    if (!detail || progress.test(detail) || detail === '的排期' || detail === ',告诉我它只排了时间,还是已经交付')
      return 'today_first_accepted';
  }
  if (all.test(zh) && progress.test(zh.replace(all, ''))) return 'today_all_accepted';
  if (/^was the first item i accepted today (?:just scheduled, or has it been delivered|scheduled or delivered)$/.test(words))
    return 'today_first_accepted';
  if (/^(?:have i completed my top (?:three|3) priorities today|have i completed all the items i accepted today)$/.test(words))
    return 'today_all_accepted';
}

// An ambiguous plan check cannot downgrade to a general calendar delegation.
// This guard only asks for clarification. It never grants a read.
export function needsPlanScope(text: string | null | undefined) {
  const words = text?.normalize('NFKC').toLowerCase() ?? '';
  return !!planQuestionScope(words)
    || /(?:今天|今日)(?:我)?(?:(?:已)?采纳的(?:第一项|首项|全部|所有|各项|三项|3项)|最重要的(?:三|3)件事)/u.test(words)
    || /(?:first item i accepted today|my top (?:three|3) priorities today|all the items i accepted today)/u.test(words);
}

async function selectionAtReceipt(repos: Repos, trigger: TriggerEventRow, timeZone: string) {
  const origin = await repos.inbox.get(trigger.origin_event_id);
  if (!origin || origin.source !== 'feishu' || origin.created_at.getTime() !== trigger.occurred_at.getTime()) throw changed();
  const date = localDay(origin.created_at, timeZone).date;
  const pin = origin.payload.receivedPlan;
  if (pin === undefined) return { date, version: await repos.workPlanning.acceptedRevisionAt(date, timeZone, origin.created_at) };
  if (pin?.date !== date || pin.timeZone !== timeZone) throw changed();
  const version: number = pin.revision;
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('原请求时尚无主人采纳的每日工作计划。');
  return { date, version };
}

const changed = () => new Error('该采纳项的来源、身份或权限已变化，无法核对原依据。');

/** Only target identities are stored in the mandate. Do not copy business facts into it. */
function targetsFor(view: ObjectView): GrantTarget[] {
  const targets = new Map<string, GrantTarget>();
  for (const { source, value } of view.evidence) {
    const domain = source.kind;
    if (domain !== 'calendar' && domain !== 'todo') continue;
    const { containerId: sourceId, identityKey } = source;
    const { scopeHash, registrationRevision } = value ?? {};
    if (!sourceId || !identityKey || typeof scopeHash !== 'string' || typeof registrationRevision !== 'number') throw changed();
    targets.set(sourceId, { domain, sourceId, scopeHash, registrationRevision, identityKey, capability: 'read' });
  }
  return [...targets.values()].sort((a, b) => a.sourceId.localeCompare(b.sourceId));
}

async function pinTargets(repos: Repos, ref: ObjectRef) {
  const view = await readPlanningObject(repos, ref);
  await assertPlanningAccess(repos, view);
  return targetsFor(view);
}

/** Inside the acceptance transaction. The original request time fixes the workday. */
export async function pinAcceptedItems(repos: Repos, trigger: TriggerEventRow, config: PaConfig, scope: PlanRead): Promise<CapabilityGrant> {
  const { date, version } = await selectionAtReceipt(repos, trigger, config.timeZone);
  const grant = { kind: 'pa24', name: 'accepted_item_evidence', effect: 'read' } as const;
  if (scope === 'today_first_accepted') {
    const planItem = await firstAccepted(repos, trigger.workspace_id, date, config.timeZone, version);
    return { ...grant, planItem, targets: await pinTargets(repos, planItem) };
  }
  const refs = await acceptedItems(repos, trigger.workspace_id, date, config.timeZone, version);
  const planItems = [];
  for (const ref of refs) {
    try { planItems.push({ ref, targets: await pinTargets(repos, ref) }); }
    catch { planItems.push({ ref, targets: null }); }
  }
  if (!planItems.some(item => item.targets !== null)) throw changed();
  return { ...grant, planItems };
}

/** Project only the identifiers, statuses and times needed to explain this item's conclusion. */
export interface PlanFact {
  kind: ObjectRef['kind']; id: string; version?: ObjectRef['version']; fact: string; observedAt: string | null;
  revision?: string | number; runId?: string; requestId?: string; status?: string; ownerStatus?: string;
}

function publicFact({ source, fact, observedAt, value }: EvidenceRef): PlanFact | null {
  const { kind, id, version } = source;
  const base = { kind, id, ...(version === undefined ? {} : { version }), fact, observedAt };
  if (fact === 'scheduled' && (kind === 'calendar' || kind === 'operation')) return base;
  if (fact === 'fulfilled' && (kind === 'work' || kind === 'review')) return base;
  if (fact === 'todoStatus' && kind === 'todo' && typeof value?.status === 'string')
    return { ...base, status: value.status, ...(typeof value.ownerStatus === 'string' ? { ownerStatus: value.ownerStatus } : {}) };
  if (fact === 'document' && kind === 'operation' && typeof value?.revision === 'string')
    return { ...base, revision: value.revision, ...(typeof value.runId === 'string' ? { runId: value.runId } : {}) };
  if (fact === 'submitted' && kind === 'workerRun') return base;
  if (fact === 'acceptedResult' && kind === 'work' && typeof value?.requestId === 'string'
    && typeof value.runId === 'string' && typeof value.revision === 'number')
    return { ...base, requestId: value.requestId, runId: value.runId, revision: value.revision };
  return null;
}

function evidenceSummary(view: ObjectView) {
  const { title, outcome, delivery, gaps } = view.facts;
  const evidence = view.evidence.flatMap(row => {
    if (row.source.workspaceId !== view.ref.workspaceId) throw changed();
    const fact = publicFact(row);
    return fact ? [fact] : [];
  });
  if (typeof title !== 'string' || typeof outcome !== 'string' || !Array.isArray(gaps)
    || !gaps.every(message => typeof message === 'string')
    || (delivery !== 'unknown' && delivery !== 'scheduled' && delivery !== 'produced' && delivery !== 'delivered')) throw changed();
  return { ref: view.ref, title, outcome, delivery, evidence, gaps } as const;
}

async function itemEvidence(context: EvidenceContext, ref: ObjectRef, targets: GrantTarget[] | null | undefined) {
  if (!Array.isArray(targets)) throw changed();
  const view = await context.read(ref);
  if (!isDeepStrictEqual(view.ref, ref) || !isDeepStrictEqual(targets, targetsFor(view))) throw changed();
  return evidenceSummary(view);
}

/** Re-derive the full selection before reading any evidence. Recheck access separately for each item. */
export async function readAcceptedPlan(context: EvidenceContext, grant: CapabilityGrant, trigger: TriggerEventRow, quote: string) {
  const { repos, workspaceId, config: { timeZone } } = context;
  if (grant?.kind !== 'pa24' || grant.name !== 'accepted_item_evidence' || grant.effect !== 'read') throw changed();
  const { date, version } = await selectionAtReceipt(repos, trigger, timeZone);
  const scope = planQuestionScope(trigger.text, quote);
  if (grant.planItems === undefined) {
    // Historical first-item mandates predate the explicit question forms. They can never read a second item.
    const ref = grant.planItem;
    if (!ref || ref.version !== version || planQuestionScope(trigger.text) === 'today_all_accepted'
      || !isDeepStrictEqual(ref, await firstAccepted(repos, workspaceId, date, timeZone, ref.version))) throw changed();
    return itemEvidence(context, ref, grant.targets);
  }
  const selected = grant.planItems;
  if (scope !== 'today_all_accepted' || grant.planItem !== undefined || grant.targets !== undefined
    || !Array.isArray(selected) || selected[0]?.ref?.version !== version) throw changed();
  const expected = await acceptedItems(repos, workspaceId, date, timeZone, version);
  if (!isDeepStrictEqual(expected, selected.map(row => row.ref))) throw changed();

  const items = [];
  for (const { ref, targets } of selected) {
    try { items.push(await itemEvidence(context, ref, targets)); }
    catch { items.push({ unavailable: true } as const); }
  }
  if (items.every(row => 'unavailable' in row)) throw changed();
  return { items };
}

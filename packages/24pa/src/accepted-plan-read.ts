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

const question = (value: string) => value.normalize('NFKC').trim().replace(/[?。.!]+$/u, '').trim().toLowerCase();

// A different object and a complete recording instruction are both required.
// A noun such as “反馈整理任务” is not an instruction to record feedback.
function recordsFeedback(before: string, detail: string): boolean {
  if (!/(?:把|将)$/u.test(before)) return false;
  const object = /^(?:修改|修订|评审|审阅)?(?:意见|批注|反馈),?(?:请)?(?:都|全部|分别|一起)?/u.exec(detail);
  if (!object) return false;
  const command = detail.slice(object[0].length);
  const record = /^(?:整理|汇总|记录|写|做|保存|记|归档)(?:成|为|到|入)?(?:一条|一份|一个)?(?:备忘录?|笔记)(?=$|[,.!?;。])/u.exec(command);
  if (!record) return false;
  const followUp = command.slice(record[0].length);
  if (!followUp) return true;
  // A calendar role also has planning tools. Only disambiguate a separate,
  // dated calendar lookup. A meeting title may itself mention progress.
  const lookup = /^(?:[,.!?;。]+(?:另外|并且?|再|然后|同时|顺便|还)?[,]?)(?:请)?(?:帮我)?(?:查(?:询|一下)?|看看|列出)(?:我(?:的)?)?(?:今天|今日|明天|后天|昨天|(?:本|下|这)周[一二三四五六日天]?)/u.exec(followUp);
  if (!lookup) return false;
  const subject = followUp.slice(lookup[0].length);
  return !/采纳|这[三3]项|计划项|[,.!?;。]/u.test(subject)
    && /(?:日程|日历|会议?)(?:安排|几点(?:开|开始)?|什么时候开始)?$/u.test(subject);
}

// A partial match can only require clarification. Granting access requires
// one complete question, and an exact quote of that question.
function planIntent(value: string | null | undefined): { scope: PlanRead; complete: boolean } | undefined {
  if (!value) return;
  const words = question(value).replace(/\s+/gu, ' ');
  const zh = words.replace(/\s/gu, '').replace(/^(?:请)?(?:帮我)?(?:查一下|核对一下|核对|看看|查查)?/u, '');
  const first = /(?:今天|今日)(?:我)?(?:已)?采纳的(?:第[一1]项(?:工作|重点)?|首项)/u.exec(zh);
  const all = /(?:今天|今日)(?:我)?(?:最重要的[三3]件事|(?:已)?采纳的(?:全部|所有|各项|[三3]项)(?:工作|事项|重点|计划项)?)/gu;
  const progress = /^(?:都|分别)?(?:完成了吗|完成了没|交付了吗|做完了吗|进展如何|进度怎么样|完成情况|的进展|的交付依据|是否完成|是否交付)$/u;
  if (first) {
    const detail = zh.slice(first[0].length);
    return { scope: 'today_first_accepted', complete: first.index === 0 && (!detail || progress.test(detail)
      || detail === '的排期' || detail === ',告诉我它只排了时间,还是已经交付') };
  }
  for (const match of zh.matchAll(all)) {
    const detail = zh.slice(match.index + match[0].length);
    // Only skip an explicit request to record editorial feedback. Unknown
    // nouns and punctuation still require clarification. Keep scanning the
    // original message so a later question cannot inherit general access.
    if (/(?:所有|全部|各项|[三3]项)$/u.test(match[0]) && recordsFeedback(zh.slice(0, match.index), detail)) continue;
    return { scope: 'today_all_accepted', complete: match.index === 0 && progress.test(detail) };
  }
  const firstEn = 'first item i accepted today', prefix = 'was the ' + firstEn + ' ';
  if (words.includes(firstEn)) return { scope: 'today_first_accepted', complete: words.startsWith(prefix)
    && /^(?:just scheduled, or has it been delivered|scheduled or delivered)$/.test(words.slice(prefix.length)) };
  const allEn = /my top (?:three|3) priorities today|all the items i accepted today/u.exec(words);
  if (allEn) return { scope: 'today_all_accepted', complete: words === 'have i completed ' + allEn[0] };
}

export function planQuestionScope(text: string | null | undefined, quote?: string): PlanRead | undefined {
  if (!text || (quote !== undefined && question(text) !== question(quote))) return;
  const intent = planIntent(text);
  return intent?.complete ? intent.scope : undefined;
}

/** In a mixed message an unrelated task can proceed if the executor has
 * no way to read the plan. Never let a clipped quote grant general access. */
export function needsPlanScope(text: string | null | undefined, quote: string, actions: readonly string[]) {
  const intent = planIntent(text);
  if (!intent) return false;
  // A single complete question has no independent task, even if a clipped
  // quote is routed to a different role with no planning tools.
  return intent.complete || !!planIntent(quote) || actions.some(name =>
    name === 'planning_context' || name === 'accepted_item_evidence' || name === 'daily_plan_save' || name === 'daily_review_save');
}

async function selectionAtReceipt(repos: Repos, trigger: TriggerEventRow, fallbackZone: string) {
  const origin = await repos.inbox.get(trigger.origin_event_id);
  if (!origin || origin.source !== 'feishu' || origin.created_at.getTime() !== trigger.occurred_at.getTime()) throw changed();
  const pin = origin.payload.receivedPlan;
  if (pin === undefined) {
    const date = localDay(origin.created_at, fallbackZone).date;
    return { date, timeZone: fallbackZone, version: await repos.workPlanning.acceptedRevisionAt(date, fallbackZone, origin.created_at) };
  }
  if (typeof pin?.timeZone !== 'string') throw changed();
  const timeZone: string = pin.timeZone;
  const date = localDay(origin.created_at, timeZone).date;
  if (pin.date !== date) throw changed();
  const version: number = pin.revision;
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('原请求时尚无主人采纳的每日工作计划。');
  return { date, timeZone, version };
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
  const { date, timeZone, version } = await selectionAtReceipt(repos, trigger, config.timeZone);
  const grant = { kind: 'pa24', name: 'accepted_item_evidence', effect: 'read' } as const;
  if (scope === 'today_first_accepted') {
    const planItem = await firstAccepted(repos, trigger.workspace_id, date, timeZone, version);
    return { ...grant, planItem, targets: await pinTargets(repos, planItem) };
  }
  const refs = await acceptedItems(repos, trigger.workspace_id, date, timeZone, version);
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
  const { repos, workspaceId, config } = context;
  if (grant?.kind !== 'pa24' || grant.name !== 'accepted_item_evidence' || grant.effect !== 'read') throw changed();
  const { date, timeZone, version } = await selectionAtReceipt(repos, trigger, config.timeZone);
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

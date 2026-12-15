import type { Repos } from './repo/index.js';
import type { WorkItemRow } from './repo/work.js';

/** What a dispatched item's first input rests on, read from the records its acceptance wrote: the owner's
 * words, this item's own words and the routing note. */
export interface DispatchBasis {
  ownerMessages: { id: string; text: string }[];
  quote: string;
  routeNote: string | null;
}

/** Null for an item the direct path admitted. A dispatched item without these is damaged data: it is not
 * started on the Lead's word alone. */
export async function dispatchBasis(repos: Repos<'routingDecisions' | 'workMandates'>, item: WorkItemRow): Promise<DispatchBasis | null> {
  if (!item.decision_id) return null;
  const mandate = await repos.workMandates.forWork(item.id);
  const decision = await repos.routingDecisions.get(item.decision_id);
  const ownerMessages = item.owner_input?.messages ?? [];
  if (!mandate || !decision || !ownerMessages.length) throw new Error('交办缺少授权快照、分派决定或主人原话，不能启动。');
  return { ownerMessages, quote: mandate.snapshot.ownerEvidence.ownerIntentRef.quote, routeNote: decision.route_note };
}

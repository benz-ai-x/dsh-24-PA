import { isDeepStrictEqual } from 'node:util';
import type { SourceMembershipRow, SourceObservation } from './repo/source-projection.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { SourceTarget } from './source-registry.js';

/** Evidence of the sources whose data reached a business result. Missing or
 * incomplete evidence cannot be reconstructed from today's default sources. */
export interface BusinessReadScope { version: 1; complete: boolean; targets: SourceTarget[] }
/** A result whose evidence of what it read is missing or incomplete: not a matter of today's authorization, so handling
 * authorization again will not change the answer. */
export class IncompleteReadScope extends Error {
  constructor() { super('原结果没有完整的业务读取来源依据，不能在微信披露，请在电脑端查看。'); this.name = 'IncompleteReadScope'; }
}
const active = new AsyncLocalStorage<{ scope: BusinessReadScope; allowed?: SourceTarget[] }>();
export const emptyBusinessReadScope = (): BusinessReadScope => ({ version: 1, complete: true, targets: [] });

const targetKey = (target: SourceTarget) => JSON.stringify([target.sourceId, target.domain, target.platform,
  target.identityKey, target.resource.kind, target.resource.id, target.registrationRevision, target.scopeHash, target.connectionHash]);
export const sameBusinessSource = (left: SourceTarget, right: SourceTarget) => targetKey(left) === targetKey(right);
export function mergeBusinessReadScopes(...scopes: Array<BusinessReadScope | null | undefined>): BusinessReadScope {
  const result = emptyBusinessReadScope(), targets = new Map<string, SourceTarget>();
  for (const scope of scopes) {
    if (scope?.version !== 1 || scope.complete !== true || !Array.isArray(scope.targets)) result.complete = false;
    for (const target of scope?.targets ?? []) targets.set(targetKey(target), structuredClone(target));
  }
  result.targets = [...targets.values()];
  return result;
}
/** Plan reads may narrow the approved set, never follow a new default or registration. */
export function mayReadBusinessSource(id: string, target?: SourceTarget): boolean {
  const allowed = active.getStore()?.allowed;
  return !allowed || allowed.some(row => row.sourceId === id && (!target || sameBusinessSource(row, target)));
}
export function capturingBusinessReads(): boolean { return active.getStore() !== undefined; }
export function assertBusinessSource(id: string, target?: SourceTarget): void {
  if (!mayReadBusinessSource(id, target)) throw new Error('来源不在计划已确认的身份和资源范围内，请核验原来源或重配计划。');
}
export function recordBusinessSource(target: SourceTarget): void {
  const scope = active.getStore()?.scope; if (!scope) return;
  assertBusinessSource(target.sourceId, target);
  if (!scope.targets.some(row => sameBusinessSource(row, target))) scope.targets.push(structuredClone(target));
}
export function unverifiedBusinessRead(): void { const scope = active.getStore()?.scope; if (scope) scope.complete = false; }

/** A partial scan deliberately keeps old memberships for local browsing.
 * A plan may use only records actually returned by this call, even if a
 * concurrent observation, or an old cache, has the same timestamp. */
export function businessObservation(target: SourceTarget, read: SourceObservation) {
  if (read.state !== 'complete') unverifiedBusinessRead();
  if (read.state === 'failed') return;
  recordBusinessSource(target);
  return { target, observedAt: read.observedAt, complete: read.state === 'complete',
    activeCount: read.items.filter(item => item.active).length, items: new Map(read.items.map(item => [item.nativeId, item])) };
}
function matchesBusinessObservation(row: SourceMembershipRow, live: ReturnType<typeof businessObservation>): boolean {
  const item = live?.items.get(row.native_id);
  return !!live && !!item?.active && row.identity_key === live.target.identityKey
    && row.observed_at.getTime() === live.observedAt.getTime() && isDeepStrictEqual(item.body, row.body)
    && isDeepStrictEqual(item.locator, row.locator) && isDeepStrictEqual(item.roles, row.roles)
    && isDeepStrictEqual(item.capabilities, row.capabilities)
    && item.startTime?.getTime() === row.start_time?.getTime() && item.endTime?.getTime() === row.end_time?.getTime();
}

export function currentBusinessRows(items: SourceMembershipRow[], live: ReturnType<typeof businessObservation>) {
  const visible = items.filter(row => matchesBusinessObservation(row, live));
  const complete = !!live?.complete && visible.length === items.length && visible.length === live.activeCount;
  if (live && !complete) unverifiedBusinessRead();
  return { visible, complete };
}

/** Save before a tool result or template result can leave the operation. */
export async function captureBusinessReads<T>(work: () => Promise<T>, save: (scope: BusinessReadScope) => Promise<void>, allowed?: SourceTarget[]): Promise<T> {
  const scope = emptyBusinessReadScope();
  return active.run({ scope, allowed }, async () => {
    let outcome: T;
    try { outcome = await work(); }
    catch (error) {
      // The failure of the work is the one reported; a failure of the saving after it is noted and dropped.
      await save(scope).catch(saveError => console.warn(`[pa24] 记录本次读取的业务来源失败：${(saveError as Error).message}`));
      throw error;
    }
    // A result that could not record what it read is not let out: read later, it would look complete and empty.
    await save(scope);
    return outcome;
  });
}

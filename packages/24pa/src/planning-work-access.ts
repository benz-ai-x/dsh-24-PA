import type { visibleSources } from './ontology-sources.js';
import type { SourceRegistrationRow } from './repo/source.js';
import type { GrantTarget, WorkMandateRow } from './repo/work-mandate.js';
import type { WorkItemRow } from './repo/work.js';
import { sourceScopeFingerprint, type SourceDomain } from './source-config.js';

type VisibleSources = Awaited<ReturnType<typeof visibleSources>>;
type SourcePin = { sourceId?: unknown; registrationRevision?: unknown; scopeHash?: unknown; identityKey?: unknown };

/** Pinning and receipt collection run against the ledger. Before disclosing
 * facts, the runtime also checks current connection and read permissions. */
export function planningSource(domain: SourceDomain, pin: SourcePin, sources: SourceRegistrationRow[], current?: VisibleSources) {
  const row = sources.find(entry => entry.id === pin.sourceId);
  if (!row || row.removed || !row.registration?.enabled || row.registration.domain !== domain || !row.identity_key
    || row.registration.id !== row.id || row.revision !== pin.registrationRevision || row.scope_hash !== pin.scopeHash
    || row.scope_hash !== sourceScopeFingerprint(row.registration)) return;
  // A first-use grant may predate the first platform check. Its scope still
  // fixes the registered owner, and the registration must now be verified.
  if (pin.identityKey === undefined ? !row.registration.ownerId?.trim() : pin.identityKey !== row.identity_key) return;
  const visible = current?.find(entry => entry.id === row.id && entry.identityKey === row.identity_key
    && entry.revision === row.revision && entry.scopeHash === row.scope_hash);
  if (current && !visible) return;
  return { row, visible };
}

/** A work-only reference still depends on the sources fixed at dispatch.
 * No platform calls and no re-resolution of today's defaults or names. */
export function canReadPlanningWork(work: WorkItemRow, mandate: WorkMandateRow | null,
  sources: SourceRegistrationRow[], current?: VisibleSources): boolean {
  if (!mandate) return work.mandate_id == null && work.decision_id == null && work.mandate_state == null;
  const snapshot = mandate.snapshot;
  if (work.mandate_state !== 'active' || mandate.id !== work.mandate_id || mandate.work_item_id !== work.id
    || mandate.decision_id !== work.decision_id || snapshot?.id !== mandate.id || snapshot.workItemId !== work.id
    || snapshot.decisionId !== work.decision_id || !Array.isArray(snapshot.capabilities)) return false;

  const allowed = (targets: GrantTarget[]) => Array.isArray(targets) && targets.every(target =>
    target && planningSource(target.domain, target, sources, current));
  return snapshot.capabilities.every(grant => {
    if (!grant || (grant.targets !== undefined && !allowed(grant.targets))) return false;
    // A null list permanently withheld that item from the original answer.
    return grant.planItems === undefined || (Array.isArray(grant.planItems)
      && grant.planItems.every(item => item && (item.targets === null || allowed(item.targets))));
  });
}

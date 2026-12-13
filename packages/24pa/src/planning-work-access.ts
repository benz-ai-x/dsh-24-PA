import type { PlanningReference } from './work-planning-model.js';
import type { Repos } from './repo.js';
import { sourceObjectId } from './repo/source-projection.js';
import type { visibleSources } from './ontology-sources.js';
import type { SourceRegistrationRow } from './repo/source.js';
import type { GrantTarget, WorkMandateRow } from './repo/work-mandate.js';
import type { WorkItemRow } from './repo/work.js';
import { sourceScopeFingerprint, type SourceDomain } from './source-config.js';

type VisibleSources = Awaited<ReturnType<typeof visibleSources>>;
type SourcePin = { sourceId?: unknown; registrationRevision?: unknown; scopeHash?: unknown; identityKey?: unknown };

/** Pinning runs against the ledger. Both receipt collection and historical
 * reads also check the current connection and read permissions. */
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
export function canReadPlanningWork(work: Pick<WorkItemRow, 'id' | 'decision_id' | 'mandate_id' | 'mandate_state'>,
  mandate: Pick<WorkMandateRow, 'id' | 'decision_id' | 'work_item_id' | 'snapshot'> | null,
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

type ObservationPin = SourcePin & { platform?: unknown; nativeId?: unknown; calendarId?: unknown };

export async function canReadPlanningObservation(repos: Repos, domain: SourceDomain, id: string, value: ObservationPin,
  sources: SourceRegistrationRow[], current?: VisibleSources): Promise<boolean> {
  const access = planningSource(domain, value, sources, current);
  if (!access || typeof value.identityKey !== 'string' || access.row.registration.platform !== value.platform) return false;
  const { row, visible } = access;
  if (typeof value.nativeId === 'string' && id !== sourceObjectId({
    domain, platform: row.registration.platform, identityKey: value.identityKey,
  }, value.nativeId)) return false;
  // A WeCom authorized_scope covers events in different calendars. Only a
  // registration pinned to a particular calendar requires a calendar ID match.
  if (row.registration.resourceKind !== 'calendar') return true;
  let calendarId = visible?.resource.id ?? row.registration.resourceId;
  if (calendarId === 'primary') {
    const proof = await repos.sources.evidence(row.id);
    if (proof?.registration_revision !== row.revision || proof.scope_hash !== row.scope_hash
      || proof.evidence.state !== 'verified' || proof.evidence.capabilities.read !== 'allowed'
      || proof.evidence.resource?.kind !== 'calendar') return false;
    calendarId = proof.evidence.resource.id;
  }
  return !!calendarId && calendarId !== 'primary' && calendarId === value.calendarId;
}

export function completePlanningObservation(ref: PlanningReference) {
  const pin = ref.observation;
  if (!pin || pin.kind !== ref.kind || !Number.isFinite(Date.parse(pin.observedAt))) return;
  if (pin.kind !== 'work' && (!pin.sourceId || !pin.platform || !pin.nativeId
    || !pin.identityKey || !pin.registrationRevision || !pin.scopeHash)) return;
  return pin;
}

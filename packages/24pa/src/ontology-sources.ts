import { isDeepStrictEqual } from 'node:util';
import { absoluteInstant } from './calendar-time.js';
import { sourceObjectId } from './repo/source-projection.js';
import { frozenTarget } from './source-write-proof.js';
import type { SkillRunRow } from './repo/skill-run.js';
import type { ActionOperationRow } from './repo/work.js';
import { sourceScopeFingerprint } from './source-config.js';
import { sourceIdentityKey, type SourceRegistry, type SourceTarget } from './source-registry.js';

// Reuse the registry's local check of connection and credential identity. Calling check()/bind()
// here would turn a historical read into an implicit platform request.
export async function visibleSources(registry: SourceRegistry) {
  const { entries } = await registry.list();
  return entries.flatMap(row => {
    const proof = row.evidence;
    if (!row.enabled || !row.revision || proof?.state !== 'verified' || proof.capabilities.read !== 'allowed' || !proof.identity
      || !proof.resource?.id || proof.resource.kind !== row.resourceKind || proof.resource.id === 'primary'
      || (row.resourceId !== 'primary' && row.resourceId !== proof.resource.id)) return [];
    return [{ ...row, revision: row.revision, resource: proof.resource, identityKey: sourceIdentityKey(proof.identity), checkedAt: proof.checkedAt, scopeHash: sourceScopeFingerprint(row) }];
  });
}

export function visibleTarget(sources: Awaited<ReturnType<typeof visibleSources>>, target: SourceTarget) {
  return sources.find(row => row.id === target.sourceId && row.domain === target.domain && row.platform === target.platform
    && row.identityKey === target.identityKey && row.revision === target.registrationRevision && row.scopeHash === target.scopeHash
    && row.resource.kind === target.resource?.kind && row.resource.id === target.resource.id);
}

export async function assertSourceRead(registry: SourceRegistry, target: SourceTarget) {
  if (!visibleTarget(await visibleSources(registry), target)) throw new Error('原来源的连接或读取权限已改变，请核验后再查。');
}

/** Only the recorded business reads, not the plan's allowed write destinations.
 * Continuations also cover any context inherited from earlier runs. */
export async function planReadSummary(registry: SourceRegistry | undefined, run: SkillRunRow) {
  const scope = run.read_scope, inherited = !!run.snapshot.continuation;
  if (!registry || scope?.version !== 1 || !Array.isArray(scope.targets)) return { sources: [], complete: false, inherited };
  const visible = scope.targets.length ? await visibleSources(registry) : [];
  const sources = scope.targets.flatMap(target => {
    const row = target && visibleTarget(visible, target);
    return row && registry.isOriginalConnection(target) ? [{ domain: row.domain, platform: row.platform, name: row.name }] : [];
  });
  return { sources, complete: scope.complete === true && sources.length === scope.targets.length, inherited };
}

// Check the saved selectors against the *original* resolution. Re-resolving a
// display name, a default or a project now could select a different calendar.
function matchesOriginalRequest({ params, receipt }: ActionOperationRow, target: SourceTarget) {
  const request = params.request;
  if (request === undefined) return true;
  if (!request || typeof request !== 'object' || Array.isArray(request)) return false;
  if (request.eventId !== undefined && (request.eventId !== params.eventId || request.eventId !== receipt?.eventId)) return false;
  if (request.objectId !== undefined && (!params.before?.nativeId || request.objectId !== sourceObjectId(target, params.before.nativeId))) return false;
  if (request.channel !== undefined && request.channel !== target.platform) return false;
  if (request.sourceId !== undefined && (typeof request.sourceId !== 'string'
    || ![target.sourceId, params.sourceName].includes(request.sourceId.trim()))) return false;
  if (request.calendarId !== undefined && request.calendarId !== target.resource.id
    && !(request.calendarId === 'primary' && params.registeredResourceId === 'primary' && target.platform === 'feishu')
    && !(request.calendarId === 'wecom' && target.platform === 'wecom')) return false;
  try {
    for (const key of ['start', 'end']) {
      if (request[key] !== undefined && absoluteInstant(request[key]).getTime() !== Date.parse(params[key])) return false;
    }
    if (params.kind === 'create' && request.end === undefined && request.durationMinutes !== undefined
      && Date.parse(params.end) - Date.parse(params.start) !== Number(request.durationMinutes) * 60000) return false;
  } catch { return false; }
  return true;
}

function matchesCalendarRequest({ action, params, receipt }: ActionOperationRow, target: SourceTarget): boolean {
  const kind = action.slice(action.indexOf('.') + 1);
  if (params.kind !== undefined && params.kind !== kind) return false;
  if (receipt?.kind !== undefined && receipt.kind !== kind) return false;
  if (target.resource.kind !== (target.platform === 'feishu' ? 'calendar' : 'authorized_scope')) return false;
  const originalCalendar = params.before?.locator?.calendarId;
  if (target.platform === 'feishu' && originalCalendar !== undefined && originalCalendar !== target.resource.id) return false;
  if (params.calendarId !== undefined && params.calendarId !== target.resource.id) return false;
  if (kind === 'update' && (typeof params.eventId !== 'string' || !params.eventId.trim() || params.eventId !== receipt?.eventId)) return false;
  if (params.before?.locator?.eventId !== undefined && params.before.locator.eventId !== params.eventId) return false;
  for (const field of ['start', 'end']) {
    if (params[field] != null && Date.parse(params[field]) !== Date.parse(receipt?.[field])) return false;
  }
  return true;
}

export function matchesOperationSource(operation: ActionOperationRow, target?: SourceTarget): boolean {
  const { action, params, receipt } = operation;
  // Legacy writes predate sourceContract. A native ID or a reply alone cannot identify the authorized source.
  const calendar = /^(calendar|wecom_calendar)\./.test(action) || action === 'reminder.calendar';
  const todo = /^(task|wecom_todo|todo)\./.test(action);
  if (!target) return !(calendar || todo || params?.sourceContract || params?.sourceId
    || receipt?.sourceId || receipt?.sourceTarget || receipt?.eventId || receipt?.guid);
  if ((calendar && target.domain !== 'calendar') || (todo && target.domain !== 'todo')) return false;
  if ((calendar || todo) && action !== 'reminder.calendar' && action.startsWith('wecom_') !== (target.platform === 'wecom')) return false;
  if (!target.resource?.id) return false;
  if (params.sourceId !== undefined && params.sourceId !== target.sourceId) return false;
  if (params.channel !== undefined && params.channel !== target.platform) return false;
  if (calendar && action !== 'reminder.calendar') {
    if (params.sourceContract === 1 && !frozenTarget(operation)) return false;
    if (!matchesOriginalRequest(operation, target) || !matchesCalendarRequest(operation, target)) return false;
  }
  if (receipt?.sourceTarget !== undefined && !isDeepStrictEqual(receipt.sourceTarget, target)) return false;
  if (receipt?.sourceId !== undefined && receipt.sourceId !== target.sourceId) return false;
  if (receipt?.channel !== undefined && receipt.channel !== target.platform) return false;
  if (receipt?.calendarChannel !== undefined && receipt.calendarChannel !== target.platform) return false;
  if (receipt?.calendarId !== undefined && receipt.calendarId !== target.resource.id) return false;
  if (receipt?.eventId && (target.domain !== 'calendar' || (params.eventId && params.eventId !== receipt.eventId))) return false;
  if (receipt?.guid && (target.domain !== 'todo' || (params.guid && params.guid !== receipt.guid))) return false;
  return true;
}

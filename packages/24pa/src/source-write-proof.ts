import { isDeepStrictEqual } from 'node:util';
import { absoluteInstant } from './calendar-time.js';
import { sourceIdentityKey, sourceObjectId } from './source-config.js';
import type { ActionOperationRow } from './repo.js';
import type { ObservedSourceItem } from './repo/source-projection.js';
import type { SourceTarget } from './source-registry.js';
import type { SourceCalendarReader } from './source-calendar-reader.js';
import type { SourceTodoReader, TodoPerson } from './source-todo-reader.js';
import { hash } from './util.js';

export interface WriteGuard {
  check(): Promise<void>;
  operationId?: string;
  expectedVersion?: string;
  previousOperationId?: string;
}

export type CalendarProof = { by: 'returned' | 'found'; eventId: string; url?: string | null };
export type TodoProof = { by: 'returned' | 'found'; guid: string; url?: string | null };
type NotProven = { reason: string };

const present = (id: unknown): id is string => typeof id === 'string' && !!id.trim();
const sameSecond = (left: unknown, right: string) => typeof left === 'string' && Math.floor(Date.parse(left) / 1000) === Math.floor(Date.parse(right) / 1000);
const mismatch = { reason: '原平台回执的身份、目标或对象不符，不能据此补记。' };
const unchanged = { reason: '原对象没有证实这次变更的全部效果，请在原平台核对。' };

/** A missing reply must never send a read to a new default. A durable reply remains evidence even after removal. */
export function frozenTarget(row: ActionOperationRow): SourceTarget | null {
  const p = row.params, target = p?.sourceTarget as SourceTarget | undefined;
  if (!target || !present(target.sourceId) || !present(target.resource?.id) || !['feishu', 'wecom'].includes(target.platform)
    || !present(target.identity?.ownerId) || !present(target.identity?.authority) || target.identity.platform !== target.platform
    || target.identityKey !== sourceIdentityKey(target.identity)) return null;
  const feishu = target.platform === 'feishu';
  if (row.action === 'calendar.invite') return feishu && target.domain === 'calendar' && present(p.eventId) ? target : null;
  if (p.sourceContract !== 1 || p.channel !== target.platform || !present(p.requestHash) || !p.request) return null;
  // Candidate and reminder writes have their own stable keys. Ordinary writes include the original work and request.
  if (row.id.startsWith('source-') && row.id !== ['source-' + target.domain, p.kind, row.work_item_id, p.requestHash].join(':')) return null;
  if (target.domain === 'calendar') {
    if (p.calendarId !== target.resource.id || !['create', 'update', 'cancel', 'reminders'].includes(p.kind)
      || p.receiptFormat !== target.platform + '-calendar-v1' || (!feishu && p.kind === 'reminders')
      || (p.kind !== 'create' && (!present(p.eventId) || p.before?.locator?.eventId !== p.eventId))) return null;
    return row.action === (feishu ? 'calendar.' : 'wecom_calendar.') + p.kind ? target : null;
  }
  if (target.domain !== 'todo' || p.tasklistId !== target.resource.id || !p.values || !['create', 'update', 'complete', 'assign', 'cancel'].includes(p.kind)
    || (p.kind !== 'create' && (!present(p.guid) || p.before?.nativeId !== p.guid))) return null;
  const verb = p.kind === 'cancel' ? 'delete' : !feishu && p.kind === 'complete' ? 'finish' : p.kind;
  return row.action === (feishu ? 'task.' : 'wecom_todo.') + verb ? target : null;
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

/** A cited receipt must repeat the original target, including account and access evidence. */
export function verifiedReceiptTarget(row: ActionOperationRow): SourceTarget | null {
  const target = frozenTarget(row);
  return target && row.receipt?.sourceTarget !== undefined && matchesOperationSource(row, target) ? target : null;
}

function sameReminders(item: ObservedSourceItem, minutes: number[]) {
  const reminders = item.locator.reminders;
  if (!Array.isArray(reminders) || !Array.isArray(minutes) || reminders.length !== minutes.length) return false;
  const expected = [...minutes].sort();
  return reminders.map(r => r?.minutes).sort().every((value, index) => value === expected[index]);
}

// Matching one platform object is insufficient if several original requests can account for it.
// Direct platform receipts take precedence over a match by description, regardless of recovery order.
export function competingCreate(row: ActionOperationRow, proof: CalendarProof, other: ActionOperationRow): boolean {
  if (other.id === row.id) return false;
  const p = row.params, q = other.params, target = p.sourceTarget, candidate = q?.sourceTarget;
  if (candidate?.identityKey !== target.identityKey || candidate?.resource?.id !== target.resource.id) return false;
  const raw = other.receipt?._externalResult?.data;
  const accepted = other.receipt?.eventId ?? raw?.event?.event_id ?? raw?.event_id ?? raw?.schedule_id;
  if (present(accepted)) return accepted === proof.eventId;
  if (proof.by === 'returned') return false;
  return p.summary === q.summary && sameSecond(q.start, p.start) && sameSecond(q.end, p.end);
}

/** Direct reads must show a change from the snapshot taken before this write. A missing event is not a cancellation. */
export async function calendarProof(row: ActionOperationRow, target: SourceTarget, reader: SourceCalendarReader): Promise<CalendarProof | NotProven> {
  const p = row.params;
  if (Object.hasOwn(row.receipt ?? {}, '_externalResult')) {
    const data = row.receipt._externalResult?.data, event = data?.event ?? data;
    const returned = target.platform === 'feishu' ? event?.event_id : data?.schedule_id;
    const eventId = p.kind === 'create' ? returned : p.eventId;
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.success === false || !present(eventId)
      || (returned !== undefined && returned !== eventId) || (event?.calendar_id && event.calendar_id !== target.resource.id)) return mismatch;
    return { by: 'returned', eventId, url: event?.app_link ?? event?.url ?? null };
  }
  if (p.rrule || p.repeatScope || p.before?.body?.recurring) return { reason: '单个实例不能证实重复日程的变更范围，请核对原系列。' };
  if (p.kind === 'create') {
    if (target.platform !== 'feishu') return { reason: '企微日程列表不能核实组织者，请核对原创建回执。' };
    if (!p.summary || !p.start || !p.end) return { reason: '原操作记下的请求不完整，无从在平台上对应；请人工核对。' };
    const read = await reader.read(target, { from: p.start, to: p.end });
    if (read.state !== 'complete') return { reason: '平台上的日程没有读全，无法证实。' };
    const matches = read.items.filter(found => found.active && !found.body.recurring && !found.body.allDay
      && found.body.summary === p.summary && sameSecond(found.body.start, p.start) && sameSecond(found.body.end, p.end)
      && found.roles.values.includes('organizer') && found.locator.organizerCalendarId === target.resource.id
      && sameReminders(found, p.reminderMinutes));
    if (matches.length === 1 && present(matches[0]?.locator.eventId)) return { by: 'found', eventId: matches[0].locator.eventId, url: String(matches[0].locator.url ?? '') || null };
    return { reason: matches.length ? '平台上有 ' + matches.length + ' 个与这次创建一致的日程，无法唯一对应原操作。'
      : '平台上没有找到与这次创建一致、由主人组织的日程，请在日历上人工核对。' };
  }
  const found = await reader.object(target, p.eventId), before: ObservedSourceItem = p.before;
  if (found.nativeId !== before.nativeId || found.locator.eventId !== p.eventId || !before.active || found.body.recurring) return unchanged;
  if (p.kind === 'reminders' && !Array.isArray(before.locator.reminders)) return unchanged;
  const matches = (item: ObservedSourceItem) => p.kind === 'cancel' ? !item.active : item.active && (p.kind === 'reminders'
    ? sameReminders(item, p.reminderMinutes)
    : (p.summary === undefined || item.body.summary === p.summary) && (!p.start || sameSecond(item.body.start, p.start)) && (!p.end || sameSecond(item.body.end, p.end)));
  return matches(found) && !matches(before) ? { by: 'found', eventId: p.eventId, url: String(found.locator.url ?? '') || null } : unchanged;
}

function matchesTodo(p: ActionOperationRow['params'], item: ObservedSourceItem) {
  const b = item.body, v = p.values;
  if (p.kind === 'cancel') return p.effect === 'whole' ? b.status === 'canceled' : p.effect === 'self' && b.ownerStatus === 'removed';
  if (!item.active) return false;
  if (p.kind === 'complete') return p.effect === 'whole' ? b.status === 'completed' : p.effect === 'self' && ['finished', 'completed'].includes(String(b.ownerStatus));
  if (p.kind === 'create' && (!item.roles.values.includes('creator') || !v.assigneeIds?.length)) return false;
  const active = (b.assignees as TodoPerson[] ?? []).filter(person => !['removed', 'reject', 'notshow'].includes(person.state ?? ''));
  return (v.summary === undefined || b.summary === v.summary)
    && (v.description === undefined || b.description === v.description)
    && (!v.due || (b.dueAt === v.due.dueAt && b.dueDate === v.due.dueDate && b.dueHasTime === v.due.dueHasTime))
    && (!v.assigneeIds || v.assigneeIds.every((id: string) => active.some(person => person.id === id)));
}

/** Creation has no original GUID. Require the exact idempotency key from the platform when the reply was lost. */
export async function todoProof(row: ActionOperationRow, target: SourceTarget, reader: SourceTodoReader): Promise<TodoProof | NotProven> {
  const p = row.params;
  if (Object.hasOwn(row.receipt ?? {}, '_externalResult')) {
    const answer = row.receipt._externalResult, guid = answer?.guid, raw = answer?.raw;
    if (!present(guid) || (p.kind !== 'create' && guid !== p.guid) || raw?.success === false || (raw?.task?.guid && raw.task.guid !== guid)
      || (p.kind === 'create' && target.platform === 'feishu' && (raw?.task?.guid !== guid
        || (raw.task.client_token && raw.task.client_token !== hash(row.id))
        || (target.resource.kind === 'tasklist' && Array.isArray(raw.task.tasklists) && !raw.task.tasklists.some((list: { tasklist_guid: string }) => list.tasklist_guid === target.resource.id))))
      || (target.platform === 'wecom' && !(p.kind === 'update' && raw?.localPlanningOnly) && (raw?.success !== true || raw.todo_id !== guid))) return mismatch;
    return { by: 'returned', guid, url: raw?.task?.url ?? null };
  }
  if (p.kind === 'create') {
    if (target.platform !== 'feishu') return { reason: '企微清单无法确认完整范围及原创建请求，请核对原待办回执。' };
    const matches = await reader.createdWithToken(target, hash(row.id));
    if (matches.length !== 1 || !matchesTodo(p, matches[0]!)) return { reason: '没有找到可唯一对应原创建请求的待办，请在原清单核对。' };
    return { by: 'found', guid: matches[0]!.nativeId, url: String(matches[0]!.locator.url ?? '') || null };
  }
  if (p.kind === 'complete' || p.kind === 'cancel') {
    const before = p.before?.body;
    const status = p.effect === 'self' ? before?.ownerStatus : before?.status;
    const eligible = p.effect === 'self' ? ['open', 'accept'] : ['open'];
    if (p.kind === 'cancel') eligible.push('completed', 'finished');
    if (!eligible.includes(status)) return unchanged;
  }
  const found = await reader.object(target, p.guid);
  if (found.nativeId !== p.guid || !matchesTodo(p, found) || matchesTodo(p, p.before)) return unchanged;
  return { by: 'found', guid: p.guid, url: String(found.locator.url ?? '') || null };
}

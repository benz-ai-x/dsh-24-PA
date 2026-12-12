import type { ObservedSourceItem } from './repo/source-projection.js';
import type { SourceTarget } from './source-registry.js';
import { taskPlanFingerprint } from './task-plan-access.js';
import { hash } from './util.js';

/** The first verified read of one operation. A later query must not move this baseline. */
export interface CalendarObservation {
  eventId: string;
  version: string;
  detailsHash: string;
  observedAt: string;
  start: string;
  end: string;
  reminderMinutes: number[] | null;
}

export function calendarReminderMinutes(platform: SourceTarget['platform'], raw: unknown): number[] | null {
  let minutes: number[];
  if (platform === 'feishu') {
    if (!Array.isArray(raw)) return null;
    minutes = raw.map(entry => entry?.minutes);
  } else {
    const reminders = raw as { is_remind?: boolean; reminder_time?: number[] } | null;
    if (reminders?.is_remind === false) return [];
    if (!Array.isArray(reminders?.reminder_time) || !reminders.reminder_time.every(Number.isFinite)) return null;
    minutes = reminders.reminder_time.map(seconds => seconds === 0 ? 0 : -seconds / 60);
  }
  return minutes.every(Number.isSafeInteger) ? minutes.sort((a, b) => a - b) : null;
}

/** Keep private text and participant identities out of projections, operation snapshots and
 * receipts. API page order and object key order are irrelevant. Unknown membership is not empty. */
export function calendarDetailsHash(raw: Record<string, any>, participants: string[] | null): string | null {
  if (!participants) return null;
  return taskPlanFingerprint([
    participants.sort(), raw.event_organizer?.user_id, raw.organizer_id, raw.creator, raw.creator_userid,
    raw.location, raw.description, raw.meeting_room_id, raw.vchat, raw.video_meeting, raw.meeting_id,
    raw.attendee_ability, raw.visibility, raw.recurrence, raw.repeat_rule,
  ]);
}

/** The adapters expose no common revision token. Compare the native location, content and
 * personal reminders, not the time of the query, temporary URL or registration check. */
export function calendarObservation(target: SourceTarget, item: ObservedSourceItem, observedAt = new Date()): CalendarObservation {
  const { locator, body } = item;
  const detailsHash = locator.detailsHash;
  if (typeof detailsHash !== 'string' || !/^[a-f0-9]{64}$/.test(detailsHash)) throw new Error('日程参与者或原版本依据不完整，请重新核验原日程。');
  const start = new Date(String(body.start)).toISOString(), end = new Date(String(body.end)).toISOString();
  const reminderMinutes = calendarReminderMinutes(target.platform, locator.reminders);
  const version = hash(JSON.stringify([
    target.platform, target.identityKey, target.sourceId, target.registrationRevision, target.scopeHash, target.resource.id,
    item.nativeId, locator.eventId, locator.calendarId, locator.organizerCalendarId, locator.seriesEventId,
    item.active, body.summary, start, end, body.timezone, body.allDay, body.recurring, body.freeBusy,
    locator.selfRsvpStatus, item.capabilities.effect, reminderMinutes, detailsHash,
  ]));
  return { eventId: String(locator.eventId ?? ''), version, detailsHash, observedAt: observedAt.toISOString(), start, end, reminderMinutes };
}

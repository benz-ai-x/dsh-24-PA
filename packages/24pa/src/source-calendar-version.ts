import type { ObservedSourceItem } from './repo/source-projection.js';
import type { SourceTarget } from './source-registry.js';
import { hash } from './util.js';

/** The first verified read of one operation. A later query must not move this baseline. */
export interface CalendarObservation {
  eventId: string;
  version: string;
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

/** The adapters expose no common revision token. Compare the native location, content and
 * personal reminders, not the time of the query, temporary URL or registration check. */
export function calendarObservation(target: SourceTarget, item: ObservedSourceItem, observedAt = new Date()): CalendarObservation {
  const { locator, body } = item;
  const start = new Date(String(body.start)).toISOString(), end = new Date(String(body.end)).toISOString();
  const reminderMinutes = calendarReminderMinutes(target.platform, locator.reminders);
  const version = hash(JSON.stringify([
    target.platform, target.identityKey, target.sourceId, target.registrationRevision, target.scopeHash, target.resource.id,
    item.nativeId, locator.eventId, locator.calendarId, locator.organizerCalendarId, locator.seriesEventId,
    item.active, body.summary, start, end, body.timezone, body.allDay, body.recurring, body.freeBusy,
    locator.selfRsvpStatus, item.capabilities.effect, reminderMinutes,
  ]));
  return { eventId: String(locator.eventId ?? ''), version, observedAt: observedAt.toISOString(), start, end, reminderMinutes };
}

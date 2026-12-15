import type { DesktopItem, DesktopState } from './desktop-journal.js';
import type { DesktopChoice } from './desktop-intent.js';
import type { Requirement } from './requirement.js';
import { localDay } from './calendar-time.js';

export const boundItem = (item: DesktopItem) => !!(item.planId || item.workId);

export function desktopCandidates(state: DesktopState & { choice?: DesktopChoice }, today: string) {
  const items = state.choice ? state.choice.options.map(row => row.before) : state.items.filter(item => !boundItem(item) && item.kind !== 'goal');
  // The model sees the display order, never an executable ID, body, account, or source grant.
  const rows = items.map(({ kind, title, date, time, end, target }) => ({ kind, title, date, time, end, target }));
  return { today, choosing: !!state.choice, rows };
}
export type DesktopCandidates = ReturnType<typeof desktopCandidates>;

const date = /今天|今日|明天|明日|后天|today|tomorrow|\d{4}-\d{2}-\d{2}|(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]/i;
export function dateMentions(text: string, today: string) {
  return [...text.matchAll(new RegExp(date, 'gi'))].map(([word, year, month, day]) => ({
    word,
    day: month && day ? [year ?? today.slice(0, 4), month.padStart(2, '0'), day.padStart(2, '0')].join('-')
      : /^\d/.test(word) ? word : localDay(today, 'UTC',
      /明天|明日|tomorrow/i.test(word) ? 1 : word === '后天' ? 2 : 0).date,
  }));
}

export function onDay(day: unknown, today: string) {
  if (day === undefined) return;
  if (day === 'today') return today;
  if (day === 'tomorrow') return localDay(today, 'UTC', 1).date;
  if (day === 'day_after_tomorrow') return localDay(today, 'UTC', 2).date;
  if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) return localDay(day, 'UTC').date;
  throw new Error('请补充具体日期。');
}

// Resolve every supplied restriction against the same authoritative rows.
// A choice number belongs to the original displayed list. A new request can
// number a subset, e.g. the second meeting on a particular day.
export function matches(items: DesktopItem[], ref: Requirement['references'][number], today: string, choosing = false) {
  const day = onDay(ref.day, today);
  const rows = items.filter(row => !boundItem(row) && row.kind === ref.kind &&
    (ref.title === undefined || row.title === ref.title) && (!day || row.date === day) &&
    (ref.time === undefined || row.time === ref.time) && (!ref.target || row.target === ref.target));
  if (ref.position === undefined) return rows;
  const selected = (choosing ? items : rows)[ref.position - 1];
  return rows.filter(row => row === selected);
}

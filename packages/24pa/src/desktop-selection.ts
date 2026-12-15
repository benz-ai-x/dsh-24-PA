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

const date = /今天|今日|明天|明日|后天|today|tomorrow|\d{4}-\d{2}-\d{2}|(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]/gi;
export function dateMentions(text: string, today: string) {
  return [...text.matchAll(date)].map(([word, year, month, day]) => ({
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

function numberValue(token: string) {
  if (/^\d+$/.test(token)) return Number(token);
  const digits = '零一二三四五六七八九', value = token.replace('两', '二');
  if (value.length === 1 && digits.includes(value)) return digits.indexOf(value);
  const tens = /^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(value);
  if (tens) return digits.indexOf(tens[1] || '一') * 10 + digits.indexOf(tens[2] || '零');
  return NaN;
}

const clock = /(?:(上午|下午|晚上|早上|中午)\s*)?([零一二三四五六七八九十两\d]+)(?:[:：](?=\d{2})|[点时])(\d{2}|半)?(?!\d)(?:\s*(am|pm)\b)?/gi;
function toTime(match: RegExpMatchArray) {
  let hour = numberValue(match[2]!);
  if (hour < 12 && (['下午', '晚上', '中午'].includes(match[1] || '') || match[4]?.toLowerCase() === 'pm')) hour += 12;
  if (hour === 12 && match[4]?.toLowerCase() === 'am') hour = 0;
  return String(hour).padStart(2, '0') + ':' + (match[3] === '半' ? '30' : match[3] || '00');
}

// Resolve every supplied restriction against the same authoritative rows.
// A choice number belongs to the original displayed list. A new request can
// number a subset, e.g. the second meeting on a particular day.
export function matches(items: DesktopItem[], ref: Requirement['references'][number], today: string, choosing = false) {
  // Inspect complete numeric tokens in the owner's message. A model can
  // quote "6:00" from "16:00", or omit the afternoon part of an hour.
  const start = ref.source.indexOf(ref.quote), end = start + ref.quote.length;
  const inside = (m: RegExpMatchArray) => m.index! >= start && m.index! + m[0].length <= end;
  let day: string | undefined;
  if (ref.day !== undefined) {
    try { day = onDay(ref.day, today); } catch { return []; }
    const dates = dateMentions(ref.context, today);
    if (!dates.length || dates.some(d => d.day !== day)) return [];
  }
  if (ref.time !== undefined && ![...ref.source.matchAll(clock)].some(m => inside(m) && m[0] === ref.timeQuote && toTime(m) === ref.time)) return [];
  if (ref.position !== undefined) {
    // Only a complete number outside the title, date and clock can identify a row.
    const covered = (value: string) => '\0'.repeat(value.length);
    const numbers = ref.source.replace(date, covered).replace(clock, covered).matchAll(/[a-z\d零一二三四五六七八九十两百千万亿]+/gi);
    const token = ref.positionQuote;
    if (!token || ![...numbers].some(m => inside(m) && m[0] === token)) return [];
    const ordinal = ['first', 'second', 'third', 'fourth'].indexOf(token.toLowerCase()) + 1;
    if ((ordinal || numberValue(token)) !== ref.position) return [];
  }
  const rows = items.filter(row => !boundItem(row) && row.kind === ref.kind &&
    (ref.title === undefined || row.title === ref.title) && (!day || row.date === day) &&
    (ref.time === undefined || row.time === ref.time) && (!ref.target || row.target === ref.target));
  if (ref.position === undefined) return rows;
  const selected = (choosing ? items : rows)[ref.position - 1];
  return rows.filter(row => row === selected);
}

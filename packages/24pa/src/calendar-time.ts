import { Temporal } from '@js-temporal/polyfill';

/** Minutes since midnight for an HH:mm wall time. */
export function clockMinutes(time: string) {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

export function localDay(input: string | Date, timeZone: string, addDays = 0) {
  const date = (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)
    ? Temporal.PlainDate.from(input, { overflow: 'reject' })
    : Temporal.Instant.from(input instanceof Date ? input.toISOString() : input).toZonedDateTimeISO(timeZone).toPlainDate()).add({ days: addDays });
  return { date: date.toString(),
    from: new Date(date.toZonedDateTime(timeZone).epochMilliseconds),
    to: new Date(date.add({ days: 1 }).toZonedDateTime(timeZone).epochMilliseconds) };
}

/** Match the host: reject a nonexistent wall time; choose the earlier overlap. */
export function localInstant(date: string, time: string, timeZone: string): Date {
  const local = Temporal.PlainDateTime.from(`${date}T${time}`, { overflow: 'reject' });
  const zoned = local.toZonedDateTime(timeZone, { disambiguation: 'earlier' });
  if (!zoned.toPlainDateTime().equals(local)) throw new Error('该本地时刻因时区切换不存在，请另选时间。');
  return new Date(zoned.epochMilliseconds);
}

export function absoluteInstant(input: unknown): Date {
  return new Date(Temporal.Instant.from(String(input ?? '')).epochMilliseconds);
}

/** Proposed wall time for the desktop draft. The owner confirms the final schedule. */
export function suggestedTime(text: string) {
  const match = /(?<!\d)(上午|早上|早晨|晚上|下午|中午|早|晚)?\s*([01]?\d|2[0-3]|十[一二]?|[一二三四五六七八九])(?:[:：]([0-5]\d)(?:\s*(am|pm)\b)?|[点时](半|[0-5]?\d分?)?|\s*(am|pm)\b)/i.exec(text);
  if (!match) return;
  const cn = '零一二三四五六七八九十', digit = match[2]!;
  let hour = /^\d+$/.test(digit) ? Number(digit) : digit.length === 2 ? 10 + cn.indexOf(digit[1]!) : cn.indexOf(digit);
  const meridiem = (match[4] ?? match[6])?.toLowerCase();
  if (meridiem && (hour < 1 || hour > 12)) return;
  if ((/晚|下午|中午/.test(match[1] ?? '') || meridiem === 'pm') && hour < 12) hour += 12;
  if ((match[1] === '上午' || meridiem === 'am') && hour === 12) hour = 0;
  const minute = match[3] ?? (match[5] === '半' ? '30' : match[5]?.replace('分', '') ?? '00');
  return String(hour).padStart(2, '0') + ':' + minute.padStart(2, '0');
}

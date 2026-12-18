import { assertWriteConsent } from './write-consent.js';
import { isDeepStrictEqual } from 'node:util';
import { absoluteInstant, localDay, localInstant } from './calendar-time.js';
import type { SourceMapping } from './source-config.js';

export interface CalendarInstructionSource {
  id: string;
  name: string;
  mappings: Pick<SourceMapping, 'kind' | 'name'>[];
  /** Legacy grants alone retained other labels for the old title check. */
  topicNames?: string[];
}

export interface CalendarCreation {
  intent: 'create_event';
  summary: string;
  selector: string;
  mapping: string;
}

function clarifyCreation(): never {
  throw new Error('请明确一场单次日程的完整主题和唯一日历，或核对公司、项目对应的日历。');
}

function assertCalendarCreation(result: CalendarCreation, item: string) {
  if (result?.intent !== 'create_event' || Object.keys(result).length !== 4 || !result.summary
    || ![result.summary, result.selector, result.mapping].every(word => typeof word === 'string' && word.trim() === word && item.includes(word))
    || !result.summary.includes(result.mapping)) return clarifyCreation();
}

function mappingLabel(label: string, { name, kind }: CalendarInstructionSource['mappings'][number]) {
  const suffix = kind === 'project' ? '项目' : '公司';
  return label === name || label === name + suffix;
}

/** Resolve literal source names, never meeting types. An explicit calendar wins
 * even when the title describes a project that belongs to another calendar. */
export function namedCalendarSource({ summary, selector, mapping }: CalendarCreation, sources: CalendarInstructionSource[]) {
  const unique = (rows: CalendarInstructionSource[]) => rows.length === 1 ? rows[0]!.id : clarifyCreation();
  if (selector) {
    const named = sources.filter(row => [row.name, row.id].some(name => selector === name || selector === name + '日历'));
    const label = selector.replace(/日历$/u, '');
    return unique(named.length ? named : sources.filter(row => row.mappings.some(m => mappingLabel(selector, m) || mappingLabel(label, m))));
  }

  // A short code inside a longer identifier (IT in MIT or IT2) is not a separate source name.
  const mentioned = (name: string) => {
    for (let start = summary.indexOf(name); start >= 0; start = summary.indexOf(name, start + 1)) {
      const end = start + name.length;
      if (start && /[\w-]/u.test(name[0]!) && /[\w-]/u.test(summary[start - 1]!)) continue;
      if (end < summary.length && /[\w-]/u.test(name.at(-1)!) && /[\w-]/u.test(summary[end]!)) continue;
      return true;
    }
    return false;
  };
  if (mapping && (!mentioned(mapping) || summary.includes(mapping + '公司') || summary.includes(mapping + '项目'))) return clarifyCreation();
  const candidates = sources.filter(row => row.mappings.some(m => mappingLabel(mapping, m)));
  // Reject omissions and conflicting labels. An exact, delimited longer name
  // distinguishes it from a shorter registered prefix.
  for (const row of sources) {
    if (candidates.includes(row)) continue;
    for (const m of row.mappings) {
      if (!mentioned(m.name)) continue;
      if (mapping.startsWith(m.name) && (mapping.endsWith('公司') || mapping.endsWith('项目')
        || /^[\s的]/u.test(summary.slice(summary.indexOf(mapping) + mapping.length)))) continue;
      return clarifyCreation();
    }
  }
  return mapping ? unique(candidates) : undefined;
}

/** A single, fully understood clause, evaluated once against the owner's message clock. */
export interface CalendarInstruction {
  action: 'calendar_create' | 'calendar_update' | 'calendar_cancel' | 'calendar_reminders';
  timeZone: string;
  source: CalendarInstructionSource;
  start?: string;
  summary?: string;
  /** Present on model-extracted creations. Older grants use their original topic check. */
  creation?: CalendarCreation;
  durationMinutes?: number;
  defaultDuration?: true;
  reminderMinutes?: number[];
  evidence?: CalendarWriteEvidence;
}

export type CalendarWriteEvidence =
  | { action: 'calendar_create'; summary: string; selector: string; mapping: string; time: string; duration?: string; reminder?: string }
  | { action: 'calendar_update'; time: string; duration?: string; target?: string }
  | { action: 'calendar_reminders'; reminder: string | null; target?: string }
  | { action: 'calendar_cancel'; target?: string };

function clarify(): never {
  throw new Error('请明确一场会议的日期、时间和要办理的动作。取消会议须明确确认，调整提醒请注明提前多久。');
}

function parseNumber(text: string): number {
  if (/^\d{1,5}$/u.test(text)) return Number(text);
  const digit = (value: string) => '零一二三四五六七八九'.indexOf(value.replace('两', '二'));
  if (text.length === 1 && digit(text) >= 0) return digit(text);
  const match = /^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/u.exec(text);
  if (!match) return clarify();
  return (match[1] ? digit(match[1]) : 1) * 10 + (match[2] ? digit(match[2]) : 0);
}

function minutes(text: string): number {
  if (text === '半小时' || text === '半个小时') return 30;
  const amount = /^([\d零一二两三四五六七八九十]+)(分(?:钟)?|个?小时|个半小时|小时半)$/u.exec(text);
  if (!amount) return clarify();
  const value = parseNumber(amount[1]!);
  return amount[2]!.startsWith('分') ? value : 60 * value + (amount[2]!.includes('半') ? 30 : 0);
}

function reminder(text: string) {
  const count = minutes(text);
  if (count > 20160) return clarify();
  return [count];
}

function clock(date: string, text: string, zone: string, inherited = '') {
  const match = /^(凌晨|上午|中午|下午|晚上)?([\d零一二两三四五六七八九十]{1,3})(?::(\d{2})|[点时](半|[\d零一二两三四五六七八九十]{1,3}分)?)$/u.exec(text);
  if (!match) return clarify();
  // A range like 下午三点到四点 inherits 下午. A 24-hour end time already identifies its part of day.
  const absoluteClock = !!match[3] && /^\d{2}$/u.test(match[2]!);
  const part = match[1] ?? (absoluteClock ? '' : inherited);
  let hour = parseNumber(match[2]!);
  const minute = match[4] === '半' ? 30 : parseNumber(match[3] ?? match[4]?.slice(0, -1) ?? '0');
  if (hour > 23 || minute > 59) return clarify();
  if ((part === '下午' || part === '晚上' || part === '中午') && hour >= 1 && hour <= 11) hour += 12;
  if ((part === '凌晨' && hour > 5) || (part === '上午' && (hour < 1 || hour >= 12))
    || (part === '中午' && (hour < 12 || hour > 13)) || (part === '下午' && (hour < 12 || hour > 18))
    || (part === '晚上' && hour < 18)) return clarify();
  // Bare 三点 is ambiguous. A 24-hour clock such as 03:00 specifies the intended half of the day.
  if (!part && hour <= 12 && !absoluteClock) return clarify();
  const pad = (n: number) => String(n).padStart(2, '0');
  return { part, at: localInstant(date, pad(hour) + ':' + pad(minute), zone) };
}

function when(words: string, receivedAt: Date, timeZone: string) {
  const dateTime = /^(今天|明天|后天|(\d{4})年(\d{1,2})月(\d{1,2})[日号]|\d{4}-\d{2}-\d{2})\s*(.+)$/u.exec(words);
  if (!dateTime) return clarify();
  const offset = ['今天', '明天', '后天'].indexOf(dateTime[1]!);
  const date = offset >= 0 ? localDay(receivedAt, timeZone, offset).date
    : dateTime[2] ? [dateTime[2], dateTime[3]!.padStart(2, '0'), dateTime[4]!.padStart(2, '0')].join('-') : dateTime[1]!;
  const [from, to, extra] = dateTime[5]!.split(/\s*(?:到|至|-)\s*/u);
  if (extra !== undefined) return clarify();
  try {
    const start = clock(date, from!, timeZone);
    if (start.at <= receivedAt) throw new Error('指定的日程时间在收到消息时已经过去，请重新确认。');
    const duration = to === undefined ? null : (clock(date, to, timeZone, start.part).at.getTime() - start.at.getTime()) / 60000;
    return { start: start.at.toISOString(), duration };
  } catch (error) {
    if (error instanceof RangeError) return clarify();
    throw error;
  }
}

const event = '(?:这场|这次|这个|该|本次)(?:会议|日程)';
const cancel = new RegExp('^我?(?:明确)?确认取消' + event + '$', 'u');
const move = new RegExp('^(?:(?:把|将)?' + event + ')?(?:改到|改为|改期到|调整到|调整至|移到)(.+)$', 'u');
const clear = new RegExp('^(?:确认)?只?(?:取消|清除)(?:' + event + '的)?(?:我的|本人的?)?提醒$', 'u');
const exactEvent = new RegExp('^' + event + '$', 'u');
const adjust = new RegExp('^(?:(?:把|将)?' + event + '的?)?(?:把|将)?(?:我的|本人)?提醒(?:时间)?(?:改为|改成|调整为|设为|设置为)提前(.+)$', 'u');

/** Apply the same test to the entire owner message and to any single frozen clause. */
export function assertDirectCalendarWords(words: string) {
  const compact = assertWriteConsent(words);
  const quoted = /["'\x60“”‘’「」『』《》<>#]|(?<!\d):|:(?!\d)|示例|举例|例句|转发|转述|原文|资料|文档|引述|引用|提到|写着|说|语法|这段话|这句话|翻译|改写|润色/u;
  if (quoted.test(compact)) throw new Error('本次写入的意图不明确，请主人直接确认要办理的动作。');
}

// Frozen pre-extraction grants must pass the exact vocabulary check used at admission.
// Never use this vocabulary to classify a new request or select its calendar.
const meetingNoun = /(?=(?:日程|会议|开会|周例会|月例会|例会|周会|月会|年会|校友会|启动会|总结会|沟通会|会面|讨论会?|复盘会?|约谈|面谈|面试|评审会?|约会|培训会?|拜访|见面|聚餐|预约)$)/gu;
const knownCalendarTopic = /^(?:项目|团队|个人|产品|技术|方案|需求|设计|业务|客户|开发|研发|销售|工作|小组|部门|进度|财务|项目进度|产品需求|产品设计|项目方案|team|[A-Z][A-Z0-9]{0,15})$/u;

function instructionText(words: string) {
  return words.trim().replace(/[。.!！]+$/u, '').replace(/，/gu, ',').replace(/：/gu, ':');
}

function assertLegacyTopic(summary: string, source: CalendarInstructionSource) {
  const names = new Set([...source.mappings.map(m => m.name), ...source.topicNames ?? []]);
  for (const noun of summary.matchAll(meetingNoun)) {
    const prefix = summary.slice(0, noun.index).trim();
    if (!prefix) return;
    const subject = prefix.replace(/的$/u, '').trim();
    if (!subject) continue;
    const qualifier = /^(.+?)(公司|项目)$/u.exec(subject);
    const label = qualifier ? qualifier[1]!.trim() : subject;
    const tokens = label.split(/\s+/u);
    if (names.has(label) || names.has(subject) || tokens.every(word => knownCalendarTopic.test(word) || names.has(word))) return;
  }
  throw new Error('请明确一场单次会议的主题和日历，例如“明天下午三点安排项目讨论”。');
}

const createVerb = /(?:新建|创建|安排|添加|新增|建|约)/u.source;
const legacyCreation = new RegExp('^(.*?)' + createVerb + '(.+)$', 'u');
const beforeTitle = new RegExp('^(.*?)' + createVerb + '\\s*(?:一个|一场|一次)?$', 'u');

function creationParts(words: string, evidence?: CalendarCreation) {
  // Validate the command immediately before the extracted title. A verb
  // inside an earlier calendar name must not split the owner’s request.
  if (evidence !== undefined) {
    assertCalendarCreation(evidence, words);
    if (!words.endsWith(evidence.summary)) return clarify();
  }
  const match = evidence ? beforeTitle.exec(words.slice(0, -evidence.summary.length).trimEnd()) : legacyCreation.exec(words);
  if (!match) return clarify();
  const time = match[1]!.trim().replace(/(?:请)?(?:帮我|给我|替我|为我)$/u, '').trim();
  const summary = evidence?.summary ?? match[2]!.trim().replace(/^(?:一个|一场|一次(?!性))/u, '').trim();
  return { time, summary };
}

function calendarSelector(time: string, names: string[]) {
  return names.flatMap(name => {
    const label = name.endsWith('日历') ? name : name + '日历';
    return ['在' + name, '在' + label, label].flatMap(key => [key, key + '上']);
  }).sort((a, b) => b.length - a.length).find(key => time.startsWith(key) || time.endsWith(key));
}

// Consume a selector only from the time clause. It cannot be borrowed
// from the title or another item. A missing selector leaves an invalid time.
function creation(words: string, source: CalendarInstructionSource, evidence?: CalendarCreation) {
  const { time, summary } = creationParts(words, evidence);
  if (!summary || summary.length > 500 || !/^[\p{L}\p{N} &+._-]+$/u.test(summary)) return clarify();
  let selector: string | undefined;
  if (evidence !== undefined) {
    if (source.topicNames !== undefined) return clarify();
    namedCalendarSource(evidence, [source]);
    if (evidence.selector) {
      selector = calendarSelector(time, [evidence.selector]);
      if (!selector || ![evidence.selector, '在' + evidence.selector].some(name => selector === name || selector === name + '上')) return clarify();
    }
  } else {
    assertLegacyTopic(summary, source);
    selector = calendarSelector(time, [source.id, source.name, ...source.mappings.map(m => m.name)]);
  }
  const slot = selector ? (time.startsWith(selector) ? time.slice(selector.length) : time.slice(0, -selector.length)).trim() : time;
  return { time: slot.replace(/^[在于]/u, ''), summary };
}

export function calendarInstruction(action: string, words: string, receivedAt: Date, timeZone: string, durationMinutes: number | null,
  source: CalendarInstructionSource, pinned?: CalendarCreation | { write: CalendarWriteEvidence; originalTitle?: string }): CalendarInstruction {
  if (!source?.id?.trim() || !source.name?.trim() || !Array.isArray(source.mappings)
    || source.mappings.some(m => !m || (m.kind !== 'company' && m.kind !== 'project') || typeof m.name !== 'string' || !m.name.trim())
    || (source.topicNames !== undefined && (!Array.isArray(source.topicNames)
      || source.topicNames.some(name => typeof name !== 'string' || !name.trim() || !words.includes(name))))
    || !timeZone || !Number.isFinite(receivedAt.getTime()) || words.length > 1000) return clarify();
  try { new Intl.DateTimeFormat('en', { timeZone }); } catch { return clarify(); }
  const structured = pinned && 'write' in pinned ? pinned : undefined;
  const evidence = structured?.write;
  if (evidence) {
    if (evidence.action !== action || Object.entries(evidence).some(([key, value]) =>
      key !== 'action' && value !== null && (typeof value !== 'string' || value.trim() !== value || !words.includes(value)))) return clarify();
    if ('target' in evidence && evidence.target && !exactEvent.test(evidence.target) && evidence.target !== structured?.originalTitle) return clarify();
  }
  let request = instructionText(words);
  assertDirectCalendarWords(request);
  const base = { timeZone, source: { id: source.id, name: source.name, mappings: [...source.mappings],
    ...(source.topicNames?.length && { topicNames: [...source.topicNames] }) }, ...(evidence && { evidence }) };
  if (action === 'calendar_cancel') {
    if (!cancel.test(request)) throw new Error('取消会议需主人明确确认取消这场会议。');
    return { ...base, action };
  }
  request = request.replace(/^(?:请|麻烦)?(?:帮我|替我|为我|给我)?\s*/u, '');
  if (evidence && 'target' in evidence && evidence.target && evidence.target === structured?.originalTitle) {
    request = request.replace(evidence.target, '这场会议');
  }
  if (action === 'calendar_reminders') {
    const amount = clear.test(request) ? null
      : adjust.exec(request)?.[1] ?? /^(?:改为|改成|设置)?提前(.+?)提醒我?$/u.exec(request)?.[1];
    if (amount === undefined) return clarify();
    const reminderMinutes = amount === null ? [] : reminder(amount);
    if (evidence?.action === action && !isDeepStrictEqual(reminderMinutes, evidence.reminder === null ? [] : reminder(evidence.reminder))) return clarify();
    return { ...base, action, reminderMinutes };
  }
  if (action !== 'calendar_update' && action !== 'calendar_create') return clarify();
  const result: CalendarInstruction = { ...base, action };
  const alert = /,?\s*提前(.+?)提醒我?$/u.exec(request);
  if (alert && action === 'calendar_create') {
    result.reminderMinutes = reminder(alert[1]!);
    request = request.slice(0, alert.index).trim();
  }
  const length = /,?\s*(?:时长(?:为)?|持续)(.+)$/u.exec(request);
  if (length) request = request.slice(0, length.index).trim();
  let time: string;
  const explicitLength = length?.[1];
  if (action === 'calendar_create') {
    const creationEvidence = evidence?.action === action
      ? { intent: 'create_event' as const, summary: evidence.summary, selector: evidence.selector, mapping: evidence.mapping }
      : pinned && 'intent' in pinned ? pinned : undefined;
    const parsed = creation(request, source, creationEvidence);
    if (creationEvidence) result.creation = creationEvidence;
    result.summary = parsed.summary;
    result.reminderMinutes ??= [5];
    time = parsed.time;
  } else {
    const target = move.exec(request)?.[1];
    if (!target) return clarify();
    time = target;
  }
  const { start, duration } = when(time.trim(), receivedAt, timeZone);
  result.start = start;
  if (explicitLength && duration !== null) return clarify();
  const explicit = explicitLength ? minutes(explicitLength) : duration;
  if (evidence?.action === 'calendar_create' || evidence?.action === 'calendar_update') {
    const exact = when(evidence.time, receivedAt, timeZone);
    const exactDuration = evidence.duration === undefined ? exact.duration : minutes(evidence.duration);
    if ((evidence.duration !== undefined && exact.duration !== null) || start !== exact.start || explicit !== exactDuration) return clarify();
    if (evidence.action === 'calendar_create'
      && !isDeepStrictEqual(result.reminderMinutes, evidence.reminder === undefined ? [5] : reminder(evidence.reminder))) return clarify();
  }
  if (explicit === null && action === 'calendar_update') return result;
  const value = explicit ?? durationMinutes;
  if (!value || !Number.isInteger(value) || value < 1 || value > 1440) {
    if (evidence?.action === 'calendar_update') return clarify();
    throw new Error('请补充明确的结束时间或会议时长（1–1440 分钟）。');
  }
  result.durationMinutes = value;
  if (explicit === null) result.defaultDuration = true;
  return result;
}

/** After work authorization. Worker arguments can repeat the frozen facts but
 * cannot supply missing authority. The parent receipt alone names the event. */
export function bindCalendarInstruction(instruction: CalendarInstruction, params: Record<string, unknown>, eventId?: string): Record<string, unknown> {
  const { action, source, timeZone, summary, start, durationMinutes, reminderMinutes } = instruction;
  function mismatch(): never { throw new Error('本次参数与原日程操作的授权不符，请按主人原话及原回执核对。'); }
  if (params.action !== action || (action === 'calendar_create' ? eventId !== undefined : !eventId?.trim())) return mismatch();
  if (params.sourceId !== undefined && (typeof params.sourceId !== 'string' || !params.sourceId || ![source.id, source.name].includes(params.sourceId))) return mismatch();
  const bound: Record<string, unknown> = { action, timeZone, sourceId: params.sourceId ?? source.id, _authorization: params._authorization };
  if (eventId) bound.eventId = eventId;
  if (summary) bound.summary = summary;
  if (start) bound.start = start;
  if (reminderMinutes) bound.reminderMinutes = [...reminderMinutes];
  const end = start && durationMinutes ? new Date(Date.parse(start) + durationMinutes * 60000).toISOString() : undefined;
  if (action === 'calendar_create') bound.durationMinutes = durationMinutes;
  if (action === 'calendar_update' && end) bound.end = end;
  const expected: Record<string, unknown> = { ...bound, title: summary, end, durationMinutes, effect: action === 'calendar_reminders' ? 'personal_reminder' : 'whole_event' };
  for (const [key, value] of Object.entries(params)) {
    if (!Object.hasOwn(expected, key)) return mismatch();
    const authorized = expected[key];
    if (authorized === undefined) return mismatch();
    if (key === 'start' || key === 'end') {
      if (typeof value !== 'string') return mismatch();
      let actual: Date;
      try { actual = absoluteInstant(value); } catch { return mismatch(); }
      if (actual.toISOString() !== authorized) return mismatch();
    } else if (!isDeepStrictEqual(value, authorized)) return mismatch();
  }
  return bound;
}

import { createHash, randomUUID } from 'node:crypto';
import { clockMinutes, localDay as calendarDay } from './calendar-time.js';
import type { draftDefaults } from './preferences.js';
import { dateMentions, matchAdjustment } from './desktop-selection.js';
import type { DesktopItem, DesktopState } from './desktop-journal.js';

type Input = Record<string, unknown>;
type Kind = DesktopItem['kind'];
export type OwnerMessage = { id: string; text: string };
export interface DesktopChoice {
  id: string;
  options: { before: DesktopItem; after: DesktopItem }[];
}

export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const present = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const optional = (v: unknown) => present(v) ? v.trim() : undefined;
const kinds: Kind[] = ['event', 'todo', 'note'];
const patterns = { feishu: /飞书|feishu|lark/i, wecom: /企微|企业微信|wecom/i };
const write = /同步|写入|加入.{0,8}(?:日历|清单)|\b(?:sync|publish)\b/i;
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const format = (n: number) => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
export const boundItem = (item: DesktopItem) => !!(item.planId || item.workId);
const noMatch = () => new Error('未找到唯一对应的本地草稿，请补充名称、来源或时间。已受理事项请先核对平台回执。');

const quoted = () => new Error('请单独说出你要办理的事。转述、示例和材料不会作为交办执行。');

export function requireDirectMessage({ text }: OwnerMessage) {
  if (!text.trim() || text.length > 8000 || /^(?:以下|这段|原文|材料|转述|引用|示例|例如|摘录|请?翻译|请?总结|「|“|>|\x60{3}|quote\b|example\b)|(?:说|原话|原文|材料|示例|转述|记录如下)[：:「“]|仅供/i.test(text)) throw quoted();
}

// Legacy operations with no proposal must still guard the full instruction.
// In a mixed proposal a restriction can refer to a different, independent step.
export function requireInstruction(message: OwnerMessage) {
  requireDirectMessage(message);
  if (/不要(?:执行|安排|记录|操作|同步)|别执行|do not (?:act|execute)/i.test(message.text)) throw quoted();
}

function targetOf(raw: unknown, evidence: string) {
  if (raw === undefined) return;
  if ((raw !== 'feishu' && raw !== 'wecom') || !patterns[raw].test(evidence)) throw new Error('请指明使用飞书还是企微。');
  return raw;
}

export function localDay(timeZone: string, now = new Date()) {
  return calendarDay(now, timeZone).date;
}
function onDay(day: unknown, today: string) {
  if (day === undefined) return;
  if (day === 'today') return today;
  if (day === 'tomorrow') return calendarDay(today, 'UTC', 1).date;
  if (day === 'day_after_tomorrow') return calendarDay(today, 'UTC', 2).date;
  if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) return calendarDay(day, 'UTC').date;
  throw new Error('请补充具体日期。');
}

// The model chooses the operative span. Date tokens only check its civil
// date and preserve old single-date drafts that omitted the normalized day.
function draftDate(raw: Input, quote: string, today: string, inherited?: string) {
  const chosen = raw.dayQuote, discarded = raw.supersededDays ?? [];
  const day = onDay(raw.day, today);
  const unclear = () => new Error('请确认本项最终采用的日期。');
  if (!Array.isArray(discarded) || discarded.some(word => !present(word) || !quote.includes(word))) throw unclear();
  // A date in the subject is not itself a deadline.
  if (raw.kind === 'todo' && !raw.time && !day && chosen === undefined && !discarded.length) return;
  const dates = dateMentions(quote, today);
  if (chosen !== undefined || discarded.length) {
    if (!present(chosen) || !quote.includes(chosen) || !day || discarded.includes(chosen)) throw unclear();
    if (dates.some(d => d.word === chosen ? d.day !== day : !discarded.includes(d.word))) throw unclear();
    if (!dates.some(d => d.word === chosen)) {
      const [year, month, date] = day.split('-');
      const local = Number(month) + '月' + Number(date) + '日';
      if (chosen !== local && chosen !== year + '年' + local) throw unclear();
    }
    return day;
  }
  const expected = day ?? onDay(dates[0]?.day, today);
  if (dates.some(d => d.day !== expected)) throw unclear();
  return expected ?? inherited;
}

function validateRange(item: DesktopItem) {
  if ([item.time, item.end].some(t => t !== undefined && !timePattern.test(t)) ||
    (item.end && (!item.time || item.end <= item.time))) throw new Error('请核对起止时间，结束时间须晚于开始。');
  return item;
}

export function desktopGaps(items: DesktopItem[]) {
  const gaps: { id: string; reason: string }[] = [];
  for (const item of items) {
    if (boundItem(item)) continue;
    const gap = (reason: string) => gaps.push({ id: item.id, reason });
    if (item.kind === 'event') {
      if (!item.date || !item.time) gap('请补充日期和开始时间。');
      else if (!item.end) gap('这场会议开多久？');
      else if (items.some(other => other.id !== item.id && other.kind === 'event' && other.date === item.date &&
        other.time && other.end && item.time! < other.end && item.end! > other.time)) gap('与另一项日程重叠，请核对时间。');
    }
    if (item.kind === 'brief' && !item.briefSchedule && (!item.time || !item.repeat || !item.target && !item.excludedChannels?.length)) gap('请补充晨报时间、频率和本人接收渠道中缺少的部分。');
    if (item.target && item.kind !== 'access' && items.some(other => other.kind === 'access' && other.target === item.target && other.paused)) {
      gap('对应应用已暂缓，草稿保留。');
    }
  }
  return gaps;
}

/** The model identifies spans and normalizes civil times. Neither its object
 * identifiers nor its assumptions about permissions enter the ledger. */
export function prepareDrafts(items: DesktopItem[], message: OwnerMessage, drafts: unknown, today: string, defaultMinutes?: number | null, defaults?: ReturnType<typeof draftDefaults>) {
  if (!Array.isArray(drafts) || !drafts.length || drafts.length > 32) throw new Error('请按原话逐项列出交办。');
  const result = items.slice(), spans = new Map<string, string[]>();
  let inherited: string | undefined;
  for (const raw of drafts as Input[]) {
    const kind = raw?.kind as Kind, quote = optional(raw?.quote);
    if (!kinds.includes(kind) || !quote || !message.text.includes(quote)) throw new Error('每项交办都需要对应本轮本人原话。');
    const target = targetOf(raw.target, quote);
    const title = optional(raw.title);
    if (!title || title.length > 500 || !quote.includes(title)) throw new Error('请用原文中的名称标记事项。');
    if (kind === 'note' && !/笔记|记录|记下|note/i.test(message.text)) throw new Error('请确认是否记录笔记。');
    if ((kind === 'event' || kind === 'todo') && target && !write.test(quote)) throw new Error('尚未要求同步这项日程或待办，请留在本地。');
    const item: Omit<DesktopItem, 'id'> = { kind, title, quote, sourceId: message.id };
    if (target) item.target = target;
    if (kind === 'event' && defaults && defaults.reminderMinutes !== 5) item.reminderMinutes = defaults.reminderMinutes;
    if (defaults && (kind === 'event' || kind === 'todo') && write.test(quote)) {
      const preferred = kind === 'event' ? defaults.calendar : defaults.todo;
      // A local draft remains local. Only apply the preference to an explicit
      // sync request, and never replace a platform named by the owner.
      if (preferred && !target && !patterns.feishu.test(quote) && !patterns.wecom.test(quote)) item.target = preferred.platform;
      if (preferred?.id && item.target === preferred.platform) item.destinationId = preferred.id;
    }
    if (kind === 'event' || kind === 'todo') {
      // An untimed todo does not inherit a deadline from the last event.
      const canInherit = kind === 'event' || !!raw.time;
      const day = draftDate(raw, quote, today, canInherit ? inherited : undefined);
      if (day) item.date = inherited = day;
    }
    if ((kind === 'event' || kind === 'todo') && optional(raw.time)) item.time = optional(raw.time);
    if (kind === 'event' && optional(raw.end)) {
      if (!/(?:到|至|[-–—~～]|分钟|小时|半个?钟|until|to\b|minutes?|hours?)/i.test(quote)) throw new Error('没有给出结束时间，请先保留未定时长。');
      item.end = optional(raw.end);
    }
    if (kind === 'event' && !item.end && item.time && defaultMinutes && clockMinutes(item.time) + defaultMinutes < 1440) {
      item.end = format(clockMinutes(item.time) + defaultMinutes);
      item.defaultMinutes = defaultMinutes;
    }
    if (kind === 'note') {
      item.body = optional(raw.body) || quote;
      if (!quote.includes(item.body)) throw new Error('请按原文记录笔记。');
    }
    // The same request can be cited as a whole sentence and as a shorter
    // span, with one of the two dates implicit. Compare resolved values.
    const key = JSON.stringify([kind, target, title, item.date, item.time, item.end, item.repeat, item.body]);
    const same = spans.get(key) || [];
    if (same.some(span => span.includes(quote) || quote.includes(span))) continue;
    spans.set(key, [...same, quote]);
    const id = 'd-' + digest(JSON.stringify([message.id, key, quote])).slice(0, 32);
    result.push(validateRange({ id, ...item }));
  }
  return result;
}

const editable: Record<Kind, readonly string[]> = {
  event: ['date', 'time', 'end', 'title'], todo: ['date', 'time', 'title', 'done'],
  brief: ['time', 'repeat', 'paused'], access: ['paused'], note: ['title', 'body'], goal: ['paused'],
};
export function editDraft(item: DesktopItem, patch: unknown) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || boundItem(item)) throw noMatch();
  for (const [key, value] of Object.entries(patch)) {
    if (!editable[item.kind].includes(key) || (['done', 'paused'].includes(key)
      ? typeof value !== 'boolean' : !present(value) || value.length > (key === 'title' ? 500 : 8000))) {
      throw new Error('只能微调草稿的可编辑字段。');
    }
  }
  const updated = validateRange({ ...item, ...patch });
  if (updated.defaultMinutes && updated.time && updated.end && clockMinutes(updated.end) - clockMinutes(updated.time) !== updated.defaultMinutes)
    delete updated.defaultMinutes;
  return updated;
}

function shift(item: DesktopItem, delta: number) {
  if (!Number.isSafeInteger(delta) || !delta || !item.time) throw new Error('请补充要调整的时间。');
  const from = clockMinutes(item.time) + delta, to = item.end && clockMinutes(item.end) + delta;
  if (from < 0 || from >= 1440 || (typeof to === 'number' && (to < 0 || to >= 1440))) throw new Error('跨天调整请明确新日期和起止时间。');
  return { ...item, time: format(from), ...(typeof to === 'number' ? { end: format(to) } : {}) };
}

export function propose(items: DesktopItem[], text: string, args: Input, today: string): DesktopChoice & { applyAllNamedMatches: boolean } {
  const sync = write.test(text);
  const target = targetOf(args.target, text);
  if (sync && !target) throw new Error('要同步到哪个应用？');
  const candidates = items.filter(item => !boundItem(item) && (sync ? ['event', 'todo'].includes(item.kind) :
    item.kind === args.kind && (item.kind !== 'access' || target && item.target === target)));
  const access = args.kind === 'access' && !sync;
  if (access && !(args.paused === true ? /暂缓|跳过|稍后|先不接|skip|pause|later/i : /继续|恢复|resume|continue/i).test(text))
    throw noMatch();
  const { selected, applyAllNamedMatches } = access ? { selected: candidates, applyAllNamedMatches: false }
    : matchAdjustment(candidates, text, today, sync);
  if (!selected.length) throw noMatch();
  const options = selected.map(before => {
    let after: DesktopItem;
    if (sync) {
      after = { ...before, target };
      if (target !== before.target) delete after.destinationId;
    }
    else if (args.shiftMinutes !== undefined) {
      if (!/推迟|推后|延后|顺延|提前|往[前后]|delay|postpone|earlier|later/i.test(text) || !['event', 'todo'].includes(before.kind)) throw noMatch();
      after = shift(before, Number(args.shiftMinutes));
    } else {
      const patch: Input = {};
      for (const key of ['time', 'end', 'paused', 'repeat', 'done']) if (args[key] !== undefined) patch[key] = args[key];
      if (args.day) patch.date = onDay(args.day, today);
      if (!Object.keys(patch).length) throw new Error('要改到什么时间，或要修改哪个状态？');
      if (before.kind === 'event' && before.time && before.end && present(patch.time) && !patch.end) {
        patch.end = shift(before, clockMinutes(patch.time) - clockMinutes(before.time)).end;
      }
      after = editDraft(before, patch);
    }
    return { before, after: validateRange(after) };
  });
  return { id: randomUUID(), options, applyAllNamedMatches };
}

export function extractNote(state: DesktopState, note: DesktopItem) {
  if (note.kind !== 'note' || !note.body) throw noMatch();
  const id = 'd-' + digest(JSON.stringify([note.id, note.title, note.body])).slice(0, 32);
  if (state.items.some(item => item.id === id)) return state.items;
  const item: DesktopItem = { id, kind: 'todo', title: note.title, sourceId: note.id, quote: note.body };
  return [...state.items, item];
}

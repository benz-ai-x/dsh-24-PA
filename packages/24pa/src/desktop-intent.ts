import { createHash, randomUUID } from 'node:crypto';
import { localDay as calendarDay } from './calendar-time.js';
import type { DesktopItem, DesktopState, DesktopStep } from './desktop-journal.js';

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
const kinds: Kind[] = ['access', 'event', 'todo', 'brief', 'note'];
const patterns = { feishu: /飞书|feishu|lark/i, wecom: /企微|企业微信|wecom/i };
const write = /同步|写入|加入.{0,8}(?:日历|清单)|\b(?:sync|publish)\b/i;
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const minutes = (time: string) => +time.slice(0, 2) * 60 + +time.slice(3);
const format = (n: number) => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
export const boundItem = (item: DesktopItem) => !!(item.planId || item.workId);
const noMatch = () => new Error('未找到唯一对应的本地草稿，请补充名称、来源或时间。已受理事项请先核对平台回执。');

export function requireInstruction({ text }: OwnerMessage) {
  if (!text.trim() || text.length > 8000 || /^(?:以下|这段|原文|材料|转述|引用|示例|例如|摘录|请?翻译|请?总结|「|“|>|\x60{3}|quote\b|example\b)|(?:说|原话|原文|材料|示例|转述|记录如下)[：:「“]|不要(?:执行|安排|记录|操作|同步)|仅供|别执行|do not (?:act|execute)/i.test(text)) {
    throw new Error('请单独说出你要办理的事。转述、示例和材料不会作为交办执行。');
  }
}

function targetOf(raw: unknown, evidence: string) {
  if (raw === undefined) return;
  if ((raw !== 'feishu' && raw !== 'wecom') || !patterns[raw].test(evidence)) throw new Error('请指明使用飞书还是企微。');
  return raw;
}

export function localDay(timeZone: string, now = new Date()) {
  return calendarDay(now, timeZone).date;
}
function onDay(day: unknown, today: string, fallback?: string) {
  if (!day) return fallback;
  if (day === 'today') return today;
  if (day === 'tomorrow') return calendarDay(today, 'UTC', 1).date;
  if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  throw new Error('请补充具体日期。');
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
    if (item.kind === 'brief' && (!item.time || !item.repeat || !item.target)) gap('请补充晨报时间、频率和本人接收渠道中缺少的部分。');
    if (item.target && item.kind !== 'access' && items.some(other => other.kind === 'access' && other.target === item.target && other.paused)) {
      gap('对应应用已暂缓，草稿保留。');
    }
  }
  return gaps;
}

/** The model identifies spans and normalizes civil times. Neither its object
 * identifiers nor its assumptions about permissions enter the ledger. */
export function prepareDrafts(items: DesktopItem[], message: OwnerMessage, drafts: unknown, today: string) {
  if (!Array.isArray(drafts) || !drafts.length || drafts.length > 32) throw new Error('请按原话逐项列出交办。');
  const result = items.slice(), seen = new Set<string>();
  let inherited: string | undefined;
  for (const raw of drafts as Input[]) {
    const kind = raw?.kind as Kind, quote = optional(raw?.quote);
    if (!kinds.includes(kind) || !quote || !message.text.includes(quote)) throw new Error('每项交办都需要对应本轮本人原话。');
    const target = targetOf(raw.target, quote);
    const title = kind === 'access' ? (target === 'wecom' ? '企业微信' : '飞书') :
      kind === 'brief' ? '工作晨报' : optional(raw.title);
    if (!title || title.length > 500 || (!['access', 'brief'].includes(kind) && !quote.includes(title))) throw new Error('请用原文中的名称标记事项。');
    if (kind === 'access' && (!target || !/连接|接入|绑定|配置|安装|connect|link/i.test(message.text))) throw new Error('请指明要接入的应用。');
    if (kind === 'brief' && !/晨报|早报|brief/i.test(quote)) throw new Error('请核对晨报要求。');
    if (kind === 'note' && !/笔记|记录|记下|note/i.test(message.text)) throw new Error('请确认是否记录笔记。');
    if ((kind === 'event' || kind === 'todo') && target && !write.test(quote)) throw new Error('尚未要求同步这项日程或待办，请留在本地。');
    const key = JSON.stringify([kind, target, title, quote]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (kind === 'access' && result.some(item => item.kind === kind && item.target === target)) continue;
    const item: DesktopItem = { id: 'd-' + digest(message.id + key).slice(0, 32), kind, title, quote, sourceId: message.id };
    if (target) item.target = target;
    if (kind === 'event' || kind === 'todo') {
      const explicit = /后天/.test(quote) ? onDay('tomorrow', onDay('tomorrow', today)!) :
        /明天|明日|tomorrow/i.test(quote) ? 'tomorrow' : /今天|今日|today/i.test(quote) ? 'today' : raw.day;
      inherited = onDay(explicit, today, inherited);
      if (inherited) item.date = inherited;
    }
    if (['event', 'todo', 'brief'].includes(kind) && optional(raw.time)) item.time = optional(raw.time);
    if (kind === 'event' && optional(raw.end)) {
      if (!/(?:到|至|[-–—~～]|分钟|小时|半个?钟|until|to\b|minutes?|hours?)/i.test(quote)) throw new Error('没有给出结束时间，请先保留未定时长。');
      item.end = optional(raw.end);
    }
    if (kind === 'brief' && (raw.repeat === 'daily' || raw.repeat === 'weekdays')) item.repeat = raw.repeat;
    if (kind === 'note') {
      item.body = optional(raw.body) || quote;
      if (!quote.includes(item.body)) throw new Error('请按原文记录笔记。');
    }
    result.push(validateRange(item));
  }
  return result;
}

const editable: Record<Kind, readonly string[]> = {
  event: ['date', 'time', 'end', 'title'], todo: ['date', 'time', 'title', 'done'],
  brief: ['time', 'repeat'], access: ['paused'], note: ['title', 'body'],
};
export function editDraft(item: DesktopItem, patch: unknown) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || boundItem(item)) throw noMatch();
  for (const [key, value] of Object.entries(patch)) {
    if (!editable[item.kind].includes(key) || (['done', 'paused'].includes(key)
      ? typeof value !== 'boolean' : !present(value) || value.length > (key === 'title' ? 500 : 8000))) {
      throw new Error('只能微调草稿的可编辑字段。');
    }
  }
  return validateRange({ ...item, ...patch });
}

function shift(item: DesktopItem, delta: number) {
  if (!Number.isSafeInteger(delta) || !delta || !item.time) throw new Error('请补充要调整的时间。');
  const from = minutes(item.time) + delta, to = item.end && minutes(item.end) + delta;
  if (from < 0 || from >= 1440 || (typeof to === 'number' && (to < 0 || to >= 1440))) throw new Error('跨天调整请明确新日期和起止时间。');
  return { ...item, time: format(from), ...(typeof to === 'number' ? { end: format(to) } : {}) };
}

export function chooseByWords(items: DesktopItem[], text: string) {
  const ordinal = /^(?:选|改|就|选择)?第?([一二三四五六七八九十两\d]+)(?:个|项|条|场|号|次)?(?:那场|那个|吧|的)?[。！! ]*$/.exec(text.trim());
  if (ordinal) {
    const n = Number(ordinal[1]) || '一二三四五六七八九十'.indexOf(ordinal[1]!.replace('两', '二')) + 1;
    return items.filter((_, i) => i === n - 1);
  }
  const clock = /(上午|下午|晚上|早上|中午)?\s*([零一二三四五六七八九十两\d]+)(?:[:：点时])(\d{2}|半)?/.exec(text);
  let matches = items;
  if (clock) {
    const digits = clock[2]!.replace('两', '二');
    let hour = /^\d+$/.test(digits) ? Number(digits) : digits.split('').reduce((sum, c) => sum + '零一二三四五六七八九十'.indexOf(c), 0);
    if (hour < 12 && ['下午', '晚上', '中午'].includes(clock[1] || '')) hour += 12;
    const time = format(hour * 60 + (clock[3] === '半' ? 30 : Number(clock[3] || '0')));
    matches = matches.filter(item => item.time === time);
  }
  const named = matches.filter(item => text.includes(item.title));
  return named.length ? named : clock ? matches : [];
}

export function propose(items: DesktopItem[], text: string, args: Input, today: string): DesktopChoice & { all: boolean } {
  const sync = write.test(text);
  const target = targetOf(args.target, text);
  const kind = /待办|todo/i.test(text) ? 'todo' : /会议|场会|日程|meeting/i.test(text) ? 'event'
    : /晨报|brief/i.test(text) ? 'brief' : args.kind;
  if (sync && !target) throw new Error('要同步到哪个应用？');
  const candidates = items.filter(item => !boundItem(item) && (sync ? ['event', 'todo'].includes(item.kind) :
    item.kind === kind && (kind !== 'access' || target && item.target === target)));
  const named = candidates.filter(item => text.includes(item.title));
  const source = text.split(/改到|推迟|提前|改成|移到|顺延|推后|往后/)[0]!;
  const timed = chooseByWords(named.length ? named : candidates, source);
  const specifiesTime = /[零一二三四五六七八九十两\d](?:点|时|[:：]\d)/.test(source);
  if (specifiesTime && !timed.length) throw noMatch();
  // An unknown title is not a generic request to change any meeting.
  const qualifier = source.replace(/^(?:请|帮我|把|将|那个|一下|这个|我的|明天|今天|的|全部|所有|\s)+/, '');
  if (!named.length && !specifiesTime && /.+(?:会议|日程|待办)$/.test(qualifier) &&
      !/第[一二三四五六七八九十\d]+/.test(source)) throw noMatch();
  const ordinal = /第([一二三四五六七八九十\d]+)(?:场|个|条|项)/.exec(source);
  const selected = ordinal ? chooseByWords(candidates, ordinal[0]) : timed.length ? timed : named.length ? named : candidates;
  if (!selected.length || (!named.length && !ordinal && !timed.length && kind !== 'access' &&
    !/会议|日程|待办|晨报|全部|所有|meeting|todo|brief/i.test(text))) throw noMatch();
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
        patch.end = shift(before, minutes(patch.time) - minutes(before.time)).end;
      }
      after = editDraft(before, patch);
    }
    return { before, after: validateRange(after) };
  });
  return { id: randomUUID(), options, all: sync && named.length > 1 && new Set(named.map(i => i.title)).size === named.length };
}

export function requiresPreview(step: DesktopStep) {
  return !!step.locked?.length || step.before.length > 1 || step.after.length > 1 ||
    [...step.before, ...step.after].some(item => item.kind === 'access');
}

export function extractNote(state: DesktopState, note: DesktopItem) {
  if (note.kind !== 'note' || !note.body) throw noMatch();
  const id = 'd-' + digest(JSON.stringify([note.id, note.title, note.body])).slice(0, 32);
  if (state.items.some(item => item.id === id)) return state.items;
  const item: DesktopItem = { id, kind: 'todo', title: note.title, sourceId: note.id, quote: note.body };
  return [...state.items, item];
}

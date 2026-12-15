import type { DesktopItem } from './desktop-journal.js';
import { localDay } from './calendar-time.js';

const ordinal = /^(?:第)?([一二三四五六七八九十两\d]+)(?:个|项|条|场|号|次)?$|^(?:the )?(first|second|third|fourth)(?: one| meeting| task)?$/i;
const clock = /(上午|下午|晚上|早上|中午)?\s*([零一二三四五六七八九十两\d]+)(?:[:：点时])(\d{2}|半)?\s*(am|pm)?/i;
const date = /今天|今日|明天|明日|后天|today|tomorrow|\d{4}-\d{2}-\d{2}|(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]/i;
const negative = /取消|不[要是改用选行同]|先别|别动|除外|除了|不要|别选|不是|neither|don't|not\b|except/i;
const filler = /^(?:请|给我|我想|帮我|麻烦|一下|把|将|选择|选(?=第|[一二三四五六七八九十\d])|就|是|那个|这个|我的|所有|全部|的|那场|那条|那项|the\b|choose\b|select\b|\s)+|(?:那场|那条|那项|那个|的|吧|[。！!,，\s])+$/gi;
const clean = (s: string) => s.trim().replace(filler, '').trim();

export function dateMentions(text: string, today: string) {
  return [...text.matchAll(new RegExp(date, 'gi'))].map(([word, year, month, day]) => ({
    word,
    day: month && day ? [year ?? today.slice(0, 4), month.padStart(2, '0'), day.padStart(2, '0')].join('-')
      : /^\d/.test(word) ? word : localDay(today, 'UTC',
      /明天|明日|tomorrow/i.test(word) ? 1 : word === '后天' ? 2 : 0).date,
  }));
}

function toTime(match: RegExpExecArray): string | undefined {
  const digits = match[2]!.replace('两', '二');
  if (!/^(?:\d{1,2}|[零一二三四五六七八九]|十[一二三四五六七八九]?|二十[一二三]?)$/.test(digits)) return;
  let hour = /^\d+$/.test(digits) ? Number(digits) : digits.startsWith('二十')
    ? 20 + '零一二三'.indexOf(digits[2] ?? '') : digits.split('').reduce((n, c) => n + '零一二三四五六七八九十'.indexOf(c), 0);
  if (hour < 12 && (['下午', '晚上', '中午'].includes(match[1] || '') || match[4]?.toLowerCase() === 'pm')) hour += 12;
  if (hour === 12 && match[4]?.toLowerCase() === 'am') hour = 0;
  return String(hour).padStart(2, '0') + ':' + (match[3] === '半' ? '30' : match[3] || '00');
}

function ordinalIndex(match: RegExpExecArray) {
  if (match[2]) return ['first', 'second', 'third', 'fourth'].indexOf(match[2].toLowerCase());
  const value = match[1]!.replace('两', '二');
  if (/^\d+$/.test(value)) return Number(value) - 1;
  const digits = '一二三四五六七八九';
  const tens = /^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(value);
  if (tens) return (tens[1] ? digits.indexOf(tens[1]) + 1 : 1) * 10 + (tens[2] ? digits.indexOf(tens[2]) : -1);
  return value.length === 1 ? digits.indexOf(value) : -1;
}

function typeWord(word: string) {
  if (/^(?:场会|会|会议|日程|meeting|event)s?$/i.test(word)) return 'event';
  if (/^(?:待办|任务|todo|task)s?$/i.test(word)) return 'todo';
  if (/^(?:晨报|工作晨报|brief)$/i.test(word)) return 'brief';
  if (/^(?:笔记|note)$/i.test(word)) return 'note';
}

/** Match an entire reference, including any qualifying date and time. Never
 * silently drop an unknown name or retry without a failed restriction. */
export function chooseByWords(items: DesktopItem[], text: string, today: string, generic = false): DesktopItem[] {
  if (negative.test(text)) return [];
  const original = items;
  let label = clean(text);
  const exact = items.filter(row => row.title === label);
  if (exact.length && !typeWord(label)) return exact;
  const [when] = dateMentions(label, today), time = clock.exec(label);
  if (when) {
    items = items.filter(row => row.date === when.day);
    label = clean(label.replace(when.word, ''));
  }
  if (time) {
    const expected = toTime(time);
    if (!expected) return [];
    items = items.filter(row => row.time === expected);
    label = clean(label.replace(time[0].trim(), ''));
  }
  if (!label) return time || when ? items : [];
  const name = items.filter(row => row.title === label);
  if (name.length && !typeWord(label)) return name;
  const suffix = /(会议|日程|待办|任务|晨报|笔记|\b(?:meetings?|events?|tasks?|todos?|notes?|brief))$/i.exec(label);
  if (suffix) {
    items = items.filter(row => row.kind === typeWord(suffix[0]));
    label = clean(label.slice(0, -suffix[0].length));
  }
  if (!label) return generic || time || when ? items : [];
  const number = ordinal.exec(label);
  if (!number) return items.filter(row => row.title === label);
  if (label.endsWith('场')) items = items.filter(row => row.kind === 'event');
  if (label.endsWith('条')) items = items.filter(row => row.kind === 'todo' || row.kind === 'note');
  // Only a new request can number a subset. When answering the numbered
  // choices, every qualifier must match the item at its displayed position.
  const selected = (generic ? items : original)[ordinalIndex(number)];
  return items.filter(row => row === selected);
}

export function matchAdjustment(items: DesktopItem[], text: string, today: string, sync: boolean) {
  const empty = { selected: [], applyAllNamedMatches: false };
  if (negative.test(text)) return empty;
  const source = sync
    ? text.replace(/(?:同步|写入|加入)(?:到|至|进|到我的|到本人)?(?:飞书|企微|企业微信)(?:日历|清单)?[。！! ]*$/i, '')
      .replace(/^(?:sync|publish)\s+|\s+to\s+(?:feishu|lark|wecom)[.! ]*$/gi, '')
    : text.split(/改到|推迟|提前|改成|改为|移到|顺延|推后|延后|往后|往前|调整到|标为|设为|延迟|\s+(?:by|to)\s+/i)[0]!
      .replace(/^(?:完成|恢复|勾选|推迟|提前|delay |move |postpone |complete |reopen )|(?:标记)?(?:已完成|完成了?|做完了?)$/gi, '');
  const single = chooseByWords(items, source, today, true);
  if (single.length || !sync) return { selected: single, applyAllNamedMatches: false };
  const parts = source.split(/以及|、|和|与|，|,|\s+and\s+/i);
  if (parts.length < 2) return empty;
  const named = parts.map(part => chooseByWords(items, part, today, true));
  if (named.some(group => !group.length)) return empty;
  return { selected: [...new Set(named.flat())], applyAllNamedMatches: named.every(group => group.length === 1) };
}

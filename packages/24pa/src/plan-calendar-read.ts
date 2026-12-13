import { knownCalendarTopic } from './calendar-instruction.js';
import { planQuestionScope, recordsFeedback } from './accepted-plan-read.js';
import type { RoutingItemRow } from './repo/routing-eval.js';
import { selectSource, type SourceConfiguration } from './source-config.js';

function clarify(): never {
  throw new Error('请单独确认日程查询和日历范围，再用 pa24_route 逐项办理。');
}

const normalized = (value: string) => value.normalize('NFKC').toLowerCase().trim();

const separator = /[,.!?;。]/u;
const connector = /(?:另外|并且?|再|然后|同时|顺便|还|also\b|and\b)/u.source;
const conjunction = new RegExp('^' + connector + ',?\\s*', 'u');
const clause = (quote: string) => normalized(quote).replace(conjunction, '').replace(/[?。.!]+$/u, '').trim();
const trailingJoin = new RegExp('[,.!?;。]\\s*' + connector + '$', 'u');

export interface MixedRequest {
  message: string;
  item: RoutingItemRow;
  items: readonly RoutingItemRow[];
}
const affirmative = /^(?:(?:请|帮我|只|仅)\s*)*(?:查(?:询|看|一下)?|看(?:看|一下)?|列出|显示)\s*/u;

// Qualifiers outside a proposed item cannot silently change its scope. A
// separate request has its own original span, even if both ask for calendars.
function checkBoundary({ message, item, items }: MixedRequest, sources: SourceConfiguration, named?: string) {
  // Check the positions of every uncovered span. A later token with the
  // same spelling cannot stand in for an omitted qualifier.
  const spans = items.map(row => row.owner_intent_ref).sort((a, b) => a.start - b.start);
  const gap = (raw: string) => {
    const words = normalized(raw).replace(/^[,.!?;。\s]+|[,.!?;。\s]+$/gu, '');
    if (!words || !words.replace(conjunction, '')) return;
    const separate = words.replace(trailingJoin, '').replace(conjunction, '');
    if (planQuestionScope(separate) || /^不要(?:列|查|显示)(?:出)?待办$/u.test(separate)) return;
    return clarify();
  };
  let offset = 0;
  for (const span of spans) {
    if (span.start < offset || message.slice(span.start, span.end) !== span.quote) return clarify();
    const between = message.slice(offset, span.start);
    if (offset && !separator.test(normalized(between)) && !separator.test(normalized(message.slice(offset - 1, offset)))) return clarify();
    gap(between);
    if (span.start !== item.owner_intent_ref.start) checkSeparateRequest(span.quote, sources, named);
    offset = span.end;
  }
  gap(message.slice(offset));
}

const taskSubject = /^(?:我|今天|明天|后天|今日|(?:本|这|下)(?:周[一二三四五六日天]?|月)内?|负责|关注|创建|到期|逾期|未完成|已完成|全部|所有|的)*待办(?:列表|事项|清单)?$/u;

// A model-proposed item is not evidence that a qualifier stands alone.
// Require an independent request, regardless of its proposed title or role.
function checkSeparateRequest(quote: string, sources: SourceConfiguration, named?: string) {
  const words = clause(quote);
  if (planQuestionScope(words) || recordsFeedback(words)) return;
  // Avoid treating a calendar qualifier with a trailing task as an
  // independent request. Only allow task dates, states and owners here.
  if (affirmative.test(words) && taskSubject.test(words.replace(affirmative, ''))) return;
  if (!named && /只|仅|\bonly\b/u.test(words)) return clarify();
  calendarSelector(words, sources);
}

// This grammar is deliberately limited to independent lookups alongside
// a possible plan check. A statement of availability is not a request.
const date = /^(?:(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]|今天|今日|明天|后天|昨天|(?:本|下|这)周[一二三四五六日天]?)?(?:早上|上午|中午|下午|晚上)?的?\s*/u;
const free = /^(?:我)?(?:今天|明天|后天|本周|下周)?(?:上午|下午|晚上)?(?:我)?(?:有空吗|有没有空|什么时候有空|空闲吗)$/u;
const meeting = /^(.*?)(会议|例会|周会|进度会|进展会|评审会|讨论会|复盘会)$/u;
const when = /(?:几点(?:开|开始|结束)?|什么时候(?:开始|结束))$/u;
const englishSubject = /^(?:calendar|schedule|meetings|availability)$/u;

// A time question can have a topic, but a sentence merely ending in
// "会议几点开" need not be a question. Allow the known topic vocabulary.
function calendarSubject(value: string, withVerb: boolean): boolean {
  if (!withVerb && !when.test(value)) return false;
  const noun = value.replace(when, '').replace(/(?:安排|详情)$/u, '');
  if (/^(?:日程|日历|空闲时间|忙闲|日历冲突|日程冲突)$/u.test(noun)) return true;
  const match = meeting.exec(noun);
  if (!match || /日历|日程|限定|仅限|只查|只看/u.test(match[1]!)) return false;
  return withVerb ? /^[\p{L}\d]{0,24}$/u.test(match[1]!)
    : !match[1] || knownCalendarTopic.test(match[1]);
}

function calendarSelector(words: string, sources: SourceConfiguration) {
  const english = /^(?:please )?(?:check|show|list)\s+(.+)$/u.exec(words);
  const body = english?.[1] ?? words.replace(affirmative, '');
  const object = english ? body.replace(/^(?:today|tomorrow)['’]s\s+/u, '') : body.replace(date, '');
  if (/[不勿]|(?<!分)别|禁止|无需|取消|撤回|采纳|重点(?!项目)|成果依据|验收凭证|交付进度|计划项|这[三3]项/u.test(words)) return clarify();
  const withVerb = !!english || affirmative.test(words);
  const asksAvailability = free.test(words) || /^am i free (?:today|tomorrow)$/u.test(words);
  const matches = new Set<string>();
  const calendars = sources.entries.filter(row => row.domain === 'calendar')
    .flatMap(row => [row.id, row.name].map(name => ({ name, sourceId: row.id, mapped: false })));
  const mappings = sources.mappings.filter(row => row.domain === 'calendar').map(row => ({ ...row, mapped: true }));
  const labels = [...calendars, ...mappings];
  for (const { name, sourceId, mapped } of labels) {
    const label = normalized(name);
    for (const phrase of [body, object]) {
      if (!label || !phrase.startsWith(label)) continue;
      const tail = phrase.slice(label.length);
      const explicitCalendar = !mapped && /(?:日历|日程|\bcalendar\b|\bschedule\b)/u.test(label);
      if (!tail) {
        // Check both the original and date-stripped object. "今日" can
        // itself be part of a company name. A project alone is never enough.
        if (!explicitCalendar || !withVerb) return clarify();
        matches.add(sourceId);
        continue;
      }
      if (tail !== '冲突' && !/^[\s的]/u.test(tail)) continue;
      const subject = tail.trim().replace(/^的/u, '').replace(date, '');
      if (explicitCalendar && withVerb && subject === '冲突') matches.add(sourceId);
      else if (english ? englishSubject.test(subject) : calendarSubject(subject, withVerb)) matches.add(sourceId);
    }
  }
  if (matches.size > 1) return clarify();
  if (matches.size === 1) return [...matches][0];
  // If a registered label was used in an unrecognized position, never
  // fall back to a lookup across sources.
  if (labels.some(({ name }) => {
    const label = normalized(name);
    return [body, object].some(phrase => /^[a-z0-9_-]+$/u.test(label)
      ? phrase.split(/[^a-z0-9_-]+/u).includes(label)
      : label.length > 0 && phrase.includes(label));
  })) return clarify();
  if (english) {
    if (!englishSubject.test(object.replace(/^my /u, ''))) return clarify();
    return;
  }
  if (asksAvailability) return;
  if (/只|仅/u.test(words) || !calendarSubject(object, withVerb)) return clarify();
}

/** A decision can narrow an unqualified lookup. It cannot replace the
 * owner's explicit calendar or turn an unknown selector into global access. */
export function mixedCalendarTarget(request: MixedRequest, sources: SourceConfiguration, requested?: unknown) {
  const named = calendarSelector(clause(request.item.owner_intent_ref.quote), sources);
  checkBoundary(request, sources, named);
  if (requested !== undefined && typeof requested !== 'string') return clarify();
  const id = requested === undefined ? named : selectSource(sources, 'calendar', { sourceId: requested }, false).source.id;
  if (named && named !== id) return clarify();
  return id;
}

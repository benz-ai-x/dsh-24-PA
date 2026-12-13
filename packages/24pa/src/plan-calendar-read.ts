import { planQuestionScope, recordsFeedback } from './accepted-plan-read.js';
import type { RoutingItemRow } from './repo/routing-eval.js';
import { selectSource, type SourceConfiguration } from './source-config.js';

function clarify(): never {
  throw new Error('请单独确认日程查询和日历范围，再用 pa24_route 逐项办理。');
}

const normalized = (value: string) => value.normalize('NFKC').toLowerCase().trim();

const clause = (quote: string) => normalized(quote).replace(conjunction, '').replace(/[?。.!]+$/u, '').trim();
const separator = /[,.!?;。]/u;
const connector = /(?:另外|并且?|再|然后|同时|顺便|还|also\b|and\b)/u.source;
const conjunction = new RegExp('^' + connector + ',?\\s*', 'u');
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

// A model-proposed item is not evidence that a qualifier stands alone.
// Require an independent request, regardless of its proposed title or role.
function checkSeparateRequest(quote: string, sources: SourceConfiguration, named?: string) {
  const words = clause(quote);
  if (planQuestionScope(words) || recordsFeedback(words)) return;
  // A separately requested to-do list need not use the calendar's query
  // syntax. Reject attempts to hide a calendar qualifier in that span.
  if (affirmative.test(words) && /待办(?:列表|事项|清单)?$/u.test(words)
    && !/日历|日程|calendar|范围|仅限|[,.!?;。]/u.test(words)) return;
  if (!named && /只|仅|\bonly\b/u.test(words)) return clarify();
  calendarSelector(words, sources);
}

// This grammar is deliberately limited to independent lookups alongside
// a possible plan check. A statement of availability is not a request.
const date = /^(?:(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]|今天|今日|明天|后天|昨天|(?:本|下|这)周[一二三四五六日天]?)?(?:早上|上午|中午|下午|晚上)?的?\s*/u;
const free = /^(?:我)?(?:今天|明天|后天|本周|下周)?(?:上午|下午|晚上)?(?:我)?(?:有空吗|有没有空|什么时候有空|空闲吗)$/u;
const calendarSubject = /^(?:日程|日历|空闲时间|忙闲|冲突|[\p{L}\d]{0,24}(?:会议|例会|周会|进度会|进展会|评审会|讨论会|复盘会))(?:安排|详情|几点(?:开|开始|结束)?|什么时候(?:开始|结束))?$/u;

function calendarSelector(words: string, sources: SourceConfiguration) {
  const english = /^(?:please )?(?:check|show|list)\s+(.+)$/u.exec(words);
  const body = english?.[1] ?? words.replace(affirmative, '');
  const object = english ? body.replace(/^(?:today|tomorrow)['’]s\s+/u, '') : body.replace(date, '');
  if (/[不勿]|(?<!分)别|禁止|无需|取消|撤回|采纳|重点(?!项目)|成果依据|验收凭证|交付进度|计划项|这[三3]项/u.test(words)) return clarify();
  // Without an explicit lookup verb, require the entire subject to be
  // a direct time question. A sentence ending in “几点开” is insufficient.
  const timeQuestion = /^(?:会议|例会|周会|进度会|进展会|评审会|讨论会|复盘会)(?:几点(?:开|开始|结束)?|什么时候(?:开始|结束))$/u.test(object);
  const asksAvailability = free.test(words) || /^am i free (?:today|tomorrow)$/u.test(words);
  if (!english && !affirmative.test(words) && !timeQuestion && !asksAvailability) return clarify();
  if (english && !/\b(?:calendar|schedule|meetings|availability)\b/u.test(body)) return clarify();
  const matches = new Set<string>();
  // A mapping describes a project or company. Naming it alone does not
  // ask for a calendar. Keep mappings in the ambiguity check as well.
  const mappings = sources.mappings.filter(row => row.domain === 'calendar');
  if (mappings.some(row => normalized(row.name) === object)) return clarify();
  const labels = sources.entries.filter(row => row.domain === 'calendar')
    .flatMap(row => [row.id, row.name].map(name => ({ name, sourceId: row.id })))
    .concat(mappings);
  for (const { name, sourceId } of labels) {
    const label = normalized(name);
    for (const phrase of [body, object]) {
      if (!label || !phrase.startsWith(label)) continue;
      const tail = phrase.slice(label.length);
      const subject = tail.trim().replace(/^的/u, '').replace(date, '');
      if (!tail || (/^[\s的]/u.test(tail) && (calendarSubject.test(subject)
        || (english && /^(?:calendar|meetings|schedule|availability)$/u.test(subject)))))
        matches.add(sourceId);
    }
  }
  if (matches.size > 1) return clarify();
  if (matches.size === 1) return [...matches][0];
  // If a registered label was used in an unrecognized position, never
  // fall back to a lookup across sources.
  if (labels.some(({ name }) => {
    const label = normalized(name);
    if (/^[a-z0-9_-]+$/u.test(label)) return object.split(/[^a-z0-9_-]+/u).includes(label);
    return label.length > 0 && object.includes(label);
  })) return clarify();
  if (english) {
    if (!/^(?:my |today['’]s |tomorrow['’]s )?(?:calendar|schedule|meetings|availability)$/u.test(body)) return clarify();
    return;
  }
  if (asksAvailability) return;
  if (/只|仅/u.test(words) || !calendarSubject.test(object) || /(?:日历|日程).*会/u.test(object)) return clarify();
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

import { planQuestionScope } from './accepted-plan-read.js';
import type { OwnerIntentRef } from './repo/routing-eval.js';
import { selectSource, type SourceConfiguration } from './source-config.js';

function clarify(): never {
  throw new Error('请单独确认日程查询和日历范围，再用 pa24_route 逐项办理。');
}

const normalized = (value: string) => value.normalize('NFKC').toLowerCase().trim();

const separator = /[,.!?;。]/u;
const conjunction = /^(?:另外|并且?|再|然后|同时|顺便|还|also\b|and\b),?\s*/u;
const affirmative = /^(?:(?:请|帮我|只|仅)\s*)*(?:查(?:询|看|一下)?|看(?:看|一下)?|列出|显示)\s*/u;

// Qualifiers outside a proposed item cannot silently change its scope. A
// separate request has its own original span, even if both ask for calendars.
function checkBoundary(message: string, intent: OwnerIntentRef, items: OwnerIntentRef[]) {
  // Check the positions of every uncovered span. A later token with the
  // same spelling cannot stand in for an omitted qualifier.
  const spans = [...items].sort((a, b) => a.start - b.start);
  const gap = (raw: string) => {
    const words = normalized(raw).replace(/^[,.!?;。\s]+|[,.!?;。\s]+$/gu, '');
    if (!words || !words.replace(conjunction, '')) return;
    const separate = words.replace(/(?:[,.!?;。]\s*)(?:另外|并且?|再|然后|同时|顺便|还|also|and)$/u, '').replace(conjunction, '');
    if (planQuestionScope(separate) || /^不要(?:列|查|显示)(?:出)?待办$/u.test(separate)) return;
    return clarify();
  };
  let offset = 0;
  for (const span of spans) {
    if (span.start < offset || message.slice(span.start, span.end) !== span.quote) return clarify();
    const between = message.slice(offset, span.start);
    if (offset && !separator.test(normalized(between)) && !separator.test(normalized(message.slice(offset - 1, offset)))) return clarify();
    gap(between);
    if (span.start !== intent.start && /^(?:只|仅|限于|但|而|除|取消|不要|别|勿)/u.test(normalized(span.quote).replace(conjunction, '')))
      return clarify();
    offset = span.end;
  }
  gap(message.slice(offset));
}

// This grammar is deliberately limited to independent lookups alongside
// a possible plan check. A statement of availability is not a request.
const date = /^(?:(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]|今天|今日|明天|后天|昨天|(?:本|下|这)周[一二三四五六日天]?)?(?:早上|上午|中午|下午|晚上)?的?\s*/u;
const free = /^(?:我)?(?:今天|明天|后天|本周|下周)?(?:上午|下午|晚上)?(?:我)?(?:有空吗|有没有空|什么时候有空|空闲吗)$/u;
const calendarSubject = /^(?:日程|日历|空闲时间|忙闲|冲突|(?:[\p{L}\d]{0,24})会议?)(?:安排|详情|几点(?:开|开始|结束)?|什么时候(?:开始|结束))?$/u;

function calendarSelector(quote: string, sources: SourceConfiguration) {
  const words = normalized(quote).replace(conjunction, '').replace(/[?。.!]+$/u, '').trim();
  if (free.test(words) || /^(?:(?:please )?(?:check|show|list) (?:my |today['’]s |tomorrow['’]s )?(?:calendar|schedule|meetings|availability)|am i free (?:today|tomorrow))$/u.test(words)) return;
  if (!affirmative.test(words) || /[不勿]|(?<!分)别|禁止|无需|取消|撤回|采纳|重点(?!项目)|成果依据|验收凭证|交付进度|计划项|这[三3]项/u.test(words)) return clarify();
  const body = words.replace(affirmative, ''), object = body.replace(date, '');
  const matches = new Set<string>();
  const labels = sources.entries.filter(row => row.domain === 'calendar')
    .flatMap(row => [row.id, row.name].map(name => ({ name, sourceId: row.id })))
    .concat(sources.mappings.filter(row => row.domain === 'calendar'));
  for (const { name, sourceId } of labels) {
    const label = normalized(name);
    for (const phrase of [body, object]) {
      if (!label || !phrase.startsWith(label)) continue;
      const tail = phrase.slice(label.length);
      if (!tail || (/^[\s的]/u.test(tail) && calendarSubject.test(tail.trim().replace(/^的/u, '').replace(date, ''))))
        matches.add(sourceId);
    }
  }
  if (matches.size > 1) return clarify();
  if (matches.size === 1) return [...matches][0];
  if (/只|仅/u.test(words) || !calendarSubject.test(object) || /(?:日历|日程).*会/u.test(object)) return clarify();
}

/** A decision can narrow an unqualified lookup. It cannot replace the
 * owner's explicit calendar or turn an unknown selector into global access. */
export function mixedCalendarTarget(message: string, intent: OwnerIntentRef, items: OwnerIntentRef[],
  sources: SourceConfiguration, requested?: unknown) {
  checkBoundary(message, intent, items);
  const named = calendarSelector(intent.quote, sources);
  if (requested !== undefined && typeof requested !== 'string') return clarify();
  const id = requested === undefined ? named : selectSource(sources, 'calendar', { sourceId: requested }, false).source.id;
  if (named && named !== id) return clarify();
  return id;
}

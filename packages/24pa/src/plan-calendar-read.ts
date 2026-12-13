import type { OwnerIntentRef } from './repo/routing-eval.js';
import { selectSource, type SourceConfiguration } from './source-config.js';

function clarify(): never {
  throw new Error('请单独确认日程查询和日历范围，再用 pa24_route 逐项办理。');
}

const normalized = (value: string) => value.normalize('NFKC').toLowerCase().trim();

// The item must be an affirmative request in its own right. Check both
// boundaries against the original offsets, including text outside the quote.
function calendarQuestion(message: string, { quote, start, end }: OwnerIntentRef) {
  if (message.slice(start, end) !== quote) return clarify();
  const before = normalized(message.slice(0, start)), after = normalized(message.slice(end));
  const words = normalized(quote).replace(/[?。.!]+$/u, '').trim();
  if (!/(?:^|[,.!?;。]\s*)(?:(?:另外|并且?|再|然后|同时|顺便|还|also|and),?\s*)?$/u.test(before)
    || !/^(?:[.!?;。]*$|[.!?;。]|,\s*(?:再|另外|并且?|同时|然后|顺便|also\b|and\b))/u.test(after)) return clarify();
  if (/[不勿]|(?<!分)别|禁止|无需|取消|撤回|暂停|如果|假如|转述|引用|示例|翻译|[“”「」"《》]|\b(?:no|not|never|skip|avoid|cancel|ignore|unless|if|quote|example)\b|n['’]t\b/u.test(normalized(message)))
    return clarify();
  if (/采纳|重点(?!项目)|成果依据|验收凭证|交付进度|计划项|这[三3]项|\b(?:priorities|accepted)\b/u.test(words)) return clarify();
  const asks = /查|看|列出|几点|何时|什么时候|哪些|有没有|有空|空闲|\b(?:check|show|list|when|what|am i|is there)\b/u;
  const calendar = /日程|日历|会议|会$|会几点|有空|空闲|冲突|\b(?:calendar|schedule|meetings?|free|available|availability|conflicts?)\b/u;
  if (!asks.test(words) || !calendar.test(words)) return clarify();
  return words;
}

/** A decision can narrow an unqualified lookup. It cannot replace the
 * owner's explicit calendar or turn an unknown selector into global access. */
export function mixedCalendarTarget(message: string, intent: OwnerIntentRef, sources: SourceConfiguration, requested?: unknown) {
  const words = calendarQuestion(message, intent);
  const selected = new Set<string>();
  const labels = sources.entries.filter(row => row.domain === 'calendar')
    .flatMap(row => [row.id, row.name].map(name => ({ name, sourceId: row.id })))
    .concat(sources.mappings.filter(row => row.domain === 'calendar'));
  for (const { name, sourceId } of labels) {
    const label = normalized(name);
    if (label && words.includes(label)) selected.add(sourceId);
  }
  if (selected.size > 1) return clarify();
  const [named] = selected;
  // A source named just outside the proposed quote is not proof that the
  // owner granted unrestricted access. Ask for a self-contained question.
  const outside = normalized(message.slice(0, intent.start) + ' ' + message.slice(intent.end));
  if (labels.some(({ name, sourceId }) => sourceId !== named && normalized(name) && outside.includes(normalized(name))))
    return clarify();
  if (!named && (/只查|仅查|只看|仅看|\bonly\b/u.test(words)
    || /日历/u.test(words.replace(/(?:查(?:一下|询|看)?|看(?:一下|看)?|列出|今天|明天|后天|本周|这周|下午|上午|晚上)的?日历/gu, ''))
    || /\bcalendar\b/u.test(words) && !/\b(?:check|show|list|today['’]s|tomorrow['’]s|my) calendar\b/u.test(words))) return clarify();
  if (requested !== undefined && typeof requested !== 'string') return clarify();
  const id = requested === undefined ? named : selectSource(sources, 'calendar', { sourceId: requested }, false).source.id;
  if (named && named !== id) return clarify();
  return id;
}

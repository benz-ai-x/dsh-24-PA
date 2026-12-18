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

function clarify(): never {
  throw new Error('请明确一场单次日程的完整主题和唯一日历，或核对公司、项目对应的日历。');
}

export function assertCalendarCreation(result: CalendarCreation, item: string) {
  if (result?.intent !== 'create_event' || Object.keys(result).length !== 4 || !result.summary
    || ![result.summary, result.selector, result.mapping].every(word => typeof word === 'string' && word.trim() === word && item.includes(word))
    || !result.summary.includes(result.mapping)) return clarify();
}

function mappingLabel(label: string, { name, kind }: CalendarInstructionSource['mappings'][number]) {
  const suffix = kind === 'project' ? '项目' : '公司';
  return label === name || label === name + suffix;
}

/** Resolve literal source names, never meeting types. An explicit calendar wins
 * even when the title describes a project that belongs to another calendar. */
export function namedCalendarSource({ summary, selector, mapping }: CalendarCreation, sources: CalendarInstructionSource[]) {
  const unique = (rows: CalendarInstructionSource[]) => rows.length === 1 ? rows[0]!.id : clarify();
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
  if (mapping && (!mentioned(mapping) || summary.includes(mapping + '公司') || summary.includes(mapping + '项目'))) return clarify();
  const candidates = sources.filter(row => row.mappings.some(m => mappingLabel(mapping, m)));
  // Reject omissions and conflicting labels. An exact, delimited longer name
  // distinguishes it from a shorter registered prefix.
  for (const row of sources) {
    if (candidates.includes(row)) continue;
    for (const m of row.mappings) {
      if (!mentioned(m.name)) continue;
      if (mapping.startsWith(m.name) && (mapping.endsWith('公司') || mapping.endsWith('项目')
        || /^[\s的]/u.test(summary.slice(summary.indexOf(mapping) + mapping.length)))) continue;
      return clarify();
    }
  }
  return mapping ? unique(candidates) : undefined;
}

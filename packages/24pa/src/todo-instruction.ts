import { isDeepStrictEqual } from 'node:util';
import { Temporal } from '@js-temporal/polyfill';
import { localDay } from './calendar-time.js';
import { selectSource, type SourceConfiguration } from './source-config.js';
import type { TodoReference } from './todo-reference.js';

export interface TodoInstruction {
  action: 'task_create' | 'task_update' | 'task_complete';
  timeZone: string;
  selector: string;
  summary?: string;
  due?: string;
  effect?: 'whole' | 'self';
}

function clarify(): never {
  throw new Error('请明确一条待办、来源和要做的修改。改截止或标记完成时请引用原列表或办理结果。');
}

function deadline(words: string, at: Date, zone: string) {
  const date = /^(今天|明天|后天|\d{4}-\d{2}-\d{2})(?:\s*(\d{2}:\d{2}))?$/u.exec(words);
  if (!date) return clarify();
  const offset = ['今天', '明天', '后天'].indexOf(date[1]!);
  const day = offset < 0 ? Temporal.PlainDate.from(date[1]!).toString() : localDay(at, zone, offset).date;
  if (!date[2]) return day;
  return Temporal.PlainDateTime.from(day + 'T' + date[2]).toZonedDateTime(zone, { disambiguation: 'reject' }).toInstant().toString();
}

function selectWords(words: string) {
  const item = words.replace(/^(?:把|将)?(?:其中的?)?/u, '');
  if (!item && words) return clarify();
  if (!item || /^(?:这|该|那)(?:一?条|个)?(?:待办)?$/u.test(item)) return '';
  const ordinal = /^第?([1-9]\d{0,2})(?:项|条)(?:待办)?$/u.exec(item);
  if (ordinal) return ordinal[1]!;
  const name = /^(.+?)(?:的?(?:这|那)(?:一?条|个)(?:待办)?|的待办)$/u.exec(item);
  if (!name || /^[0-9]+$/u.test(name[1]!)) return clarify();
  return name[1]!;
}

/** A separate owner instruction for each effect. No LLM-supplied title, GUID, or date identifies a write. */
export function todoInstruction(action: string, quote: string, at: Date, timeZone: string): TodoInstruction {
  if (!quote.trim() || quote.length > 800 || !Number.isFinite(at.getTime()) || !timeZone) return clarify();
  const words = quote.trim().replace(/[。!！]+$/u, '').replace(/^(?:请|麻烦)?(?:帮我|替我|给我|为我)?/u, '').trim();
  if (action === 'task_create') {
    const create = /^(?:在([^，,。:：]+?)(?:里|中)?)?(?:记(?:一?个|一?条)?|新增|添加|创建|新建)(?:一?个|一?条)?待办(?:事项)?(?:[：:]|\s+)(.+)$/u.exec(words);
    if (!create) return clarify();
    const [title, dueWords, extra] = create[2]!.split(/[,，]/u);
    const summary = title?.trim();
    if (!summary || summary.length > 500 || extra !== undefined || !/^[\p{L}\p{N} &+._-]+$/u.test(summary)
      || /截止|到期|提醒|分配|分派|指派|负责人|发送|通知|邀请|抄送|明天|今天|后天|每周|重复|交给|发给|另记|再建|并且|然后|顺便|再帮|再记|另外|同时|标记完成|帮我完成|^(?:给|让|请|代|替).{1,12}(?:写|做|办|建|提交|完成)/u.test(summary)) return clarify();
    const due = dueWords === undefined ? undefined : /^(?:截止(?:到|时间)?\s*(.+)|(.+?)\s*(?:截止|到期))$/u.exec(dueWords.trim());
    if (dueWords !== undefined && !due) return clarify();
    return { action, timeZone, summary, selector: create[1]?.trim() ?? '',
      ...(due && { due: deadline((due[1] ?? due[2])!.trim(), at, timeZone) }) };
  }
  if (action === 'task_update') {
    const change = /^(.*?)的?(?:截止(?:日期|时间)?|到期日)(?:改到|改为|改成|调整到|设为|延到|延期到)(.+)$/u.exec(words);
    if (!change) return clarify();
    return { action, timeZone, selector: selectWords(change[1]!), due: deadline(change[2]!.trim(), at, timeZone) };
  }
  if (action === 'task_complete') {
    const done = /^(.*?)(?:标记(?:为)?完成|标为已完成|标记为已完成|勾选完成)(?:[，,]?(只完成我的部分|确认完成整项))?$/u.exec(words);
    if (!done) return clarify();
    return { action, timeZone, selector: selectWords(done[1]!),
      ...(done[2] && { effect: done[2] === '只完成我的部分' ? 'self' as const : 'whole' as const }) };
  }
  return clarify();
}

function todoDestination(config: SourceConfiguration, { selector, summary = '' }: TodoInstruction) {
  const sources = config.entries.filter(s => s.domain === 'todo');
  const platform = selector === '飞书' ? 'feishu' : ['企微', '企业微信'].includes(selector) ? 'wecom' : null;
  // Only an explicit destination or a qualified company/project label can redirect a creation.
  // Bare substrings in the task title (e.g. a teammate's name) never select a list.
  const named = sources.filter(s => selector === s.name || selector === s.id || platform === s.platform);
  if (named.length > 1) return clarify();
  if (named[0]) return named[0].id;
  const labelOf = (m: SourceConfiguration['mappings'][number]) => m.name + (m.kind === 'project' ? '项目' : '公司');
  const mappings = config.mappings.filter(m => m.domain === 'todo');
  const matched = mappings.filter(m => {
    const label = labelOf(m);
    return selector ? selector === m.name || selector === label : summary.includes(label);
  });
  const ids = new Set(matched.map(m => m.sourceId));
  if (!selector) {
    let unmatched = summary;
    for (const mapping of matched) unmatched = unmatched.replaceAll(labelOf(mapping), '');
    if (/项目|公司|清单|企业微信|飞书|企微/u.test(unmatched)) return clarify();
    if (!ids.size) return undefined;
  }
  if (ids.size !== 1) return clarify();
  return matched[0]!.sourceId;
}

export function todoSource(config: SourceConfiguration, instruction: TodoInstruction, reference?: TodoReference) {
  const sourceId = reference?.sourceTarget.sourceId ?? todoDestination(config, instruction);
  if (instruction.action !== 'task_create' && !reference) return clarify();
  return selectSource(config, 'todo', { sourceId }).source.id;
}

export function bindTodoInstruction(instruction: TodoInstruction, sourceId: string, args: Record<string, unknown>, ref?: TodoReference) {
  const { action, summary, due, effect } = instruction;
  const bound: Record<string, unknown> = { action, sourceId, _authorization: args._authorization,
    ...(summary && { summary }), ...(due && { due }), ...(effect && { effect }),
    ...(ref && { guid: ref.guid, objectId: ref.objectId, _sourceTarget: ref.sourceTarget }) };
  for (const [name, value] of Object.entries(args)) {
    if (!Object.hasOwn(bound, name) || !isDeepStrictEqual(bound[name], value)) return clarify();
  }
  return bound;
}

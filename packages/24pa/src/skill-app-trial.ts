import { Temporal } from '@js-temporal/polyfill';
import { captureBusinessReads } from './business-read-scope.js';
import { localDay } from './calendar-time.js';
import type { SourceCalendar } from './source-calendar.js';
import type { SourceTodo } from './source-todo.js';
import type { SourceTarget } from './source-registry.js';
import type { AppDraft } from './skill-app-draft.js';

type TrialSource = {
  sourceId: string; name: string; checkedAt: unknown;
  events?: Array<{ summary: string; start: string; end: string; stale: boolean }>;
  tasks?: Array<{ summary: string; status: string; dueAt: unknown; dueDate: unknown; stale: boolean }>;
};

/** A source chosen by the owner can have the same name as a migrated default. */
export function englishSourceName(source: Pick<SourceTarget,'platform'|'domain'> & ({ id:string } | { sourceId:string }), name: string) {
  const { domain, platform } = source;
  const id = 'sourceId' in source ? source.sourceId : source.id;
  if (id !== `legacy-${domain}-${platform}`) return name;
  const preset = (platform === 'feishu' ? '飞书' : '企微') + (domain === 'calendar' ? '原日历来源' : '原待办来源');
  if (name !== preset) return name;
  return (platform === 'feishu' ? 'Feishu' : 'WeCom') + (domain === 'calendar' ? ' calendar' : ' task list');
}

/** Project only the current observations into the isolated trial. Do not give
 * the model any channel, planning save, memory, shell or connector tool. */
export async function trialReport(draft: AppDraft, zone: string, targets: SourceTarget[], missing: string[],
  readers: { calendar: SourceCalendar; todo: SourceTodo }, missingEn: string[]) {
  const today = localDay(new Date(), zone).date;
  const first = localDay(today, zone, draft.period === 'week' ? 1 - Temporal.PlainDate.from(today).dayOfWeek : 0);
  const last = localDay(first.date, zone, draft.period === 'week' ? 6 : 0);
  const facts: TrialSource[] = [], coverage = [...missing], coverageEn = [...missingEn];
  const sourceNamesEn = new Map<string,string>();
  function record(target: SourceTarget, fact: TrialSource, partial: boolean, reason?: string | null) {
    facts.push(fact);
    const name = englishSourceName(target, fact.name);
    sourceNamesEn.set(fact.sourceId, name);
    const count = fact.events?.length ?? fact.tasks!.length;
    coverage.push(`${fact.name} · ${count} 项${fact.events ? '日程' : '待办'}${partial ? '，未查全' : ''}${reason ? '，' + reason : ''}`);
    coverageEn.push(`${name} · ${count} ${fact.events ? 'event' : 'task'}${count === 1 ? '' : 's'}${partial || reason ? ' (partial results)' : ''}`);
  }
  await captureBusinessReads(async () => {
    for (const target of targets) {
      const sourceId = target.sourceId;
      try {
        if (target.domain === 'calendar') {
          const page = await readers.calendar.query({ sourceId, from: first.from.toISOString(), to: last.to.toISOString(), limit: 100 });
          const source = page.sources[0];
          if (!source || !['complete', 'partial'].includes(source.state)) throw new Error();
          const events = page.events.map(({ summary, start, end, stale }) => ({ summary: summary.slice(0, 240), start, end, stale }));
          record(target, { sourceId, name: source.name, checkedAt: source.checkedAt, events }, page.hasMore || !page.fresh, source.reason);
        } else {
          const page = await readers.todo.query({ sourceId, status: 'all', deadline: 'all', limit: 100 });
          const source = page.sources[0];
          if (!source || !['complete', 'partial'].includes(source.state)) throw new Error();
          const tasks = page.tasks.map(({ summary, status, dueAt, dueDate, stale }) => ({ summary: summary.slice(0, 240), status, dueAt, dueDate, stale }));
          record(target, { sourceId, name: source.name, checkedAt: source.checkedAt, tasks }, page.hasMore || !page.fresh, source.reason);
        }
      } catch {
        coverage.push(`${target.domain === 'todo' ? '待办' : '日程'}来源未能核验，未引用旧资料。`);
        coverageEn.push(`A ${target.domain === 'todo' ? 'task list' : 'calendar'} could not be verified. Cached entries were excluded.`);
      }
    }
  }, async () => {}, targets);
  return { first: first.date, last: last.date, timeZone: zone, facts, coverage, coverageEn, sourceNamesEn };
}

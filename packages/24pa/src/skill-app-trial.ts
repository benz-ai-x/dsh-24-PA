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

/** Project only the current observations into the isolated trial. Do not give
 * the model any channel, planning save, memory, shell or connector tool. */
export async function trialReport(draft: AppDraft, zone: string, targets: SourceTarget[], missing: string[],
  readers: { calendar: SourceCalendar; todo: SourceTodo }) {
  const today = localDay(new Date(), zone).date;
  const first = localDay(today, zone, draft.period === 'week' ? 1 - Temporal.PlainDate.from(today).dayOfWeek : 0);
  const last = localDay(first.date, zone, draft.period === 'week' ? 6 : 0);
  const facts: TrialSource[] = [], coverage = [...missing];
  await captureBusinessReads(async () => {
    for (const target of targets) {
      const sourceId = target.sourceId;
      try {
        if (target.domain === 'calendar') {
          const page = await readers.calendar.query({ sourceId, from: first.from.toISOString(), to: last.to.toISOString(), limit: 100 });
          const source = page.sources[0];
          if (!source || !['complete', 'partial'].includes(source.state)) throw new Error();
          const events = page.events.map(({ summary, start, end, stale }) => ({ summary: summary.slice(0, 240), start, end, stale }));
          facts.push({ sourceId, name: source.name, checkedAt: source.checkedAt, events });
          coverage.push(`${source.name} · ${events.length} 项日程${page.hasMore || !page.fresh ? '，未查全' : ''}${source.reason ? '，' + source.reason : ''}`);
        } else {
          const page = await readers.todo.query({ sourceId, status: 'all', deadline: 'all', limit: 100 });
          const source = page.sources[0];
          if (!source || !['complete', 'partial'].includes(source.state)) throw new Error();
          const tasks = page.tasks.map(({ summary, status, dueAt, dueDate, stale }) => ({ summary: summary.slice(0, 240), status, dueAt, dueDate, stale }));
          facts.push({ sourceId, name: source.name, checkedAt: source.checkedAt, tasks });
          coverage.push(`${source.name} · ${tasks.length} 项待办${page.hasMore || !page.fresh ? '，未查全' : ''}${source.reason ? '，' + source.reason : ''}`);
        }
      } catch { coverage.push(`${target.domain === 'todo' ? '待办' : '日程'}来源未能核验，未引用旧资料。`); }
    }
  }, async () => {}, targets);
  return { first: first.date, last: last.date, timeZone: zone, facts, coverage };
}

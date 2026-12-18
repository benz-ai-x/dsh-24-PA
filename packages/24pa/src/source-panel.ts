import { localDay, localInstant } from './calendar-time.js';
import type { PaConfig } from './config.js';
import { actOnObject } from './ontology-actions.js';
import { effectiveSources, sourceConfigurationFingerprint } from './source-config.js';
import type { SourceCalendar } from './source-calendar.js';
import type { SourceRegistry } from './source-registry.js';
import type { SourceTodo } from './source-todo.js';

type Input = Record<string, unknown>;
type Request = { ref: unknown };
type Calendar = ReturnType<SourceCalendar['query']>;
type Todos = ReturnType<SourceTodo['query']>;
type SourceList = ReturnType<SourceRegistry['list']>;
type Scope = { workspaceBinding: string | null; config: PaConfig; sqlite: boolean };
type SourceAction = `${'calendar' | 'todo'}_${'history' | 'verify'}`;

interface WorkspaceAccess {
  context(): Scope | null;
  assertBinding(expected: string | null): void;
  workspaceId(): Promise<string>;
}

function context(deps: WorkspaceAccess): Scope {
  const scope = deps.context();
  if (!scope) throw new Error('尚未绑定工作区。');
  return scope;
}

function readSource<T extends object>(deps: WorkspaceAccess, scope: Scope, action: SourceAction, input: Input,
  query: (args: Input) => Promise<T>, request?: Request) {
  const run = async () => ({ ...await query(action.startsWith('calendar_') ? calendarRange(input, scope.config.timeZone) : input),
    workspaceBinding: scope.workspaceBinding });
  if (!scope.sqlite) return run();
  return deps.workspaceId().then(workspaceId => actOnObject({
    workspaceId, role: 'local-panel', check: async () => deps.assertBinding(scope.workspaceBinding), run,
  }, action, request ? request.ref : { workspaceId, kind: 'workspace', id: workspaceId }, input));
}

function calendarRange(input: Input, timeZone: string): Input {
  if (input.from !== undefined || input.to !== undefined) return input;
  const day = localDay(input.date ? String(input.date) : new Date(), timeZone), period = String(input.period ?? 'day');
  if (!['day', 'morning', 'afternoon', 'evening'].includes(period)) throw new Error('日程时段筛选无效。');
  const noon = localInstant(day.date, '12:00:00', timeZone), evening = localInstant(day.date, '18:00:00', timeZone);
  return { ...input, from: (period === 'afternoon' ? noon : period === 'evening' ? evening : day.from).toISOString(),
    to: (period === 'morning' ? noon : period === 'afternoon' ? evening : day.to).toISOString() };
}

interface ReadDeps extends WorkspaceAccess {
  read<T>(work: () => Promise<T>): Promise<T>;
  storedCalendar(input: Input): Calendar;
  storedTodos(input: Input): Todos;
  listSources(): SourceList;
  reviewQueue(): Promise<unknown>;
  planSummary(workspaceBinding: string | null): Promise<unknown>;
  runSummary(workspaceBinding: string | null): Promise<unknown>;
  workPlanning(): Promise<unknown>;
}

/** The passive panel can read saved facts. No live verification is available to this service. */
export class SourcePanelReads {
  constructor(private readonly deps: ReadDeps) {}

  private read<T>(input: Input, work: (scope: Scope) => Promise<T>): Promise<T> {
    return this.deps.read(() => {
      const scope = context(this.deps);
      if (input.workspaceBinding !== undefined) this.deps.assertBinding(String(input.workspaceBinding));
      return work(scope);
    });
  }

  calendar(input: Input = {}, request?: Request) {
    return this.read(input, scope => readSource(this.deps, scope, 'calendar_history', input, args => this.deps.storedCalendar(args), request));
  }

  todos(input: Input = {}, request?: Request) {
    return this.read(input, scope => readSource(this.deps, scope, 'todo_history', input, args => this.deps.storedTodos(args), request));
  }

  sources(input: Input = {}) {
    return this.read(input, async ({ workspaceBinding, config }) =>
      ({ ...await this.deps.listSources(), configHash: sourceConfigurationFingerprint(effectiveSources(config)), workspaceBinding }));
  }

  home(input: Input = {}) {
    return this.read(input, async ({ workspaceBinding }) => {
      const [calendar, todos, review, plans, runs, workPlanning] = await Promise.all([
        this.calendar({ workspaceBinding, period: 'day', offset: 0, limit: 50 }),
        this.todos({ workspaceBinding, status: 'open', deadline: 'all', offset: 0, limit: 50 }),
        this.deps.reviewQueue(), this.deps.planSummary(workspaceBinding), this.deps.runSummary(workspaceBinding), this.deps.workPlanning(),
      ]);
      return { calendar, todos, review, plans, runs, workPlanning, observedAt: new Date().toISOString(), workspaceBinding };
    });
  }
}

interface VerificationDeps extends WorkspaceAccess {
  run<T>(work: () => Promise<T>): Promise<T>;
  observeCalendar(input: Input): Calendar;
  observeTodos(input: Input): Todos;
  checkSource(sourceId: string): Promise<unknown>;
  listSources(): SourceList;
}

/** An explicit verification holds the bound workspace throughout the probe and evidence write. */
export class SourcePanelVerification {
  constructor(private readonly deps: VerificationDeps) {}

  private verify<T>(input: Input, work: (scope: Scope) => Promise<T>): Promise<T> {
    return this.deps.run(() => {
      this.deps.assertBinding(typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null);
      return work(context(this.deps));
    });
  }

  calendar(input: Input, request?: Request) {
    return this.verify(input, scope => readSource(this.deps, scope, 'calendar_verify', input, args => this.deps.observeCalendar(args), request));
  }

  todos(input: Input, request?: Request) {
    return this.verify(input, scope => readSource(this.deps, scope, 'todo_verify', input, args => this.deps.observeTodos(args), request));
  }

  source(input: Input) {
    return this.verify(input, async () => {
      await this.deps.checkSource(String(input.sourceId ?? ''));
      return this.deps.listSources();
    });
  }
}

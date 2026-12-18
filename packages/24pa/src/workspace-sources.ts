import type { ExternalOperations } from './external-operations.js';
import type { KeyedQueue } from './keyed-queue.js';
import type { Repos } from './repo.js';
import type { HealthIdentityRow } from './repo/health.js';
import type { ObservedSourceItem } from './repo/source-projection.js';
import { SourceAccess } from './source-access.js';
import { SourceCalendar } from './source-calendar.js';
import { SourceCalendarReader } from './source-calendar-reader.js';
import { SourceCalendarWrites } from './source-calendar-writes.js';
import { SourceRegistry, type SourceTarget } from './source-registry.js';
import { SourceTodo } from './source-todo.js';
import { SourceTodoReader } from './source-todo-reader.js';
import { SourceTodoWrites } from './source-todo-writes.js';
import { eventFingerprint } from './util.js';
import { observeCalendar } from './calendar-observation.js';
import { isCandidateOperation } from './candidate-target.js';
import { saveTaskObservation, taskPlanKey } from './task-lifecycle.js';

/** Registered sources and legacy channel rechecks share the business ledger rules. */
export const legacySourcePolicies = { observeCalendar, saveTaskObservation, taskPlanKey, isCandidateOperation };

type Platform = SourceTarget['platform'];
type Mode = 'write' | 'recheck';
type Repositories = Repos<'calendar' | 'operations' | 'projects' | 'sourceProjection' | 'sources' | 'tasks'>;
type Adapters = ConstructorParameters<typeof SourceAccess>[0];

interface Dependencies extends Adapters {
  repos(): Repositories;
  gate: KeyedQueue['run'];
  operations: ExternalOperations;
  connectionHash(platform: Platform): string;
  identity(): HealthIdentityRow | null;
  invalidateMeeting(eventId: string, fingerprint: string | null, target: SourceTarget): Promise<void>;
  notify(domain: 'calendar' | 'task', id: string, fingerprint: string | null, mode: Mode): Promise<void>;
}

/** Keep the platform observation, original resource, and legacy ledger
 * adapters together. Entry points receive only the service they need. */
export class WorkspaceSources {
  readonly access: SourceAccess;
  readonly registry: SourceRegistry;
  readonly calendarReader: SourceCalendarReader;
  readonly todoReader: SourceTodoReader;
  readonly calendar: SourceCalendar;
  readonly todos: SourceTodo;
  readonly calendarWrites: SourceCalendarWrites;
  readonly todoWrites: SourceTodoWrites;

  constructor(private readonly deps: Dependencies) {
    const { config, repos, lark, wecom, gate, operations: external, connectionHash } = deps;
    const channels = { lark, wecom };
    const readers = { ...channels, timeZone: () => config().timeZone };
    this.access = new SourceAccess(deps);
    this.registry = new SourceRegistry({ config, gate, connectionHash, repo: () => repos().sources,
      evidenceCurrent: evidence => {
        const accepted = deps.identity();
        return evidence.identity?.platform !== 'wecom' || !accepted || !accepted.changed
          && evidence.identity.ownerId === accepted.observed.ownerId && evidence.identity.authority === accepted.observed.authority
          && Date.parse(evidence.checkedAt) >= Math.max(new Date(accepted.accepted_at).getTime(), new Date(accepted.observed_at).getTime());
      },
      probe: source => this.access.probe(source),
    });
    const registry = this.registry, projection = () => repos().sourceProjection;
    this.calendarReader = new SourceCalendarReader(readers);
    this.todoReader = new SourceTodoReader(readers);
    this.calendar = new SourceCalendar({ config, registry, projection, gate,
      read: (target, query) => this.calendarReader.read(target, query), object: (target, id) => this.calendarReader.object(target, id),
    });
    this.todos = new SourceTodo({ config, registry, projection, gate,
      read: target => this.todoReader.read(target), object: (target, id) => this.todoReader.object(target, id),
      localTasks: () => repos().tasks.all(), operation: id => repos().operations.get(id), relations: () => repos().operations.todoRelations(),
      projectTasks: id => repos().projects.tasksOf(id),
    });
    const writing = { ...channels, config, registry, repos, external, gate };
    this.calendarWrites = new SourceCalendarWrites({ ...writing, reader: this.calendarReader,
      mirror: (target, observation, mode) => this.mirrorCalendar(target, observation, mode) });
    this.todoWrites = new SourceTodoWrites({ ...writing, reader: this.todoReader, todos: this.todos,
      notify: (id, fingerprint, mode) => this.deps.notify('task', id, fingerprint, mode) });
  }

  private async mirrorCalendar(target: SourceTarget, observed: ObservedSourceItem, mode: Mode) {
    const eventId = String(observed.locator.eventId), old = await this.deps.repos().calendar.findEvent(eventId);
    const calendarId = target.platform === 'wecom' ? 'wecom' : target.resource.id;
    const fingerprint = observed.active ? eventFingerprint({ event_id: eventId, summary: String(observed.body.summary), start_time: observed.startTime! }) : null;
    if (mode === 'write') await this.deps.invalidateMeeting(eventId, fingerprint, target);
    // Legacy links retain their original ownership. A colliding native ID
    // remains available through the new object/location projection instead.
    if (old && (old.channel !== target.platform || old.calendar_id !== calendarId)) return;
    await this.deps.repos().calendar.upsertEvent({ event_id: eventId, calendar_id: calendarId, channel: target.platform,
      summary: String(observed.body.summary ?? ''), start_time: observed.startTime!, end_time: observed.endTime!,
      is_all_day: observed.body.allDay === true, timezone: String(observed.body.timezone ?? this.deps.config().timeZone),
      status: observed.active ? 'active' : 'canceled', recurring: observed.body.recurring === true, attendees: null,
      url: typeof observed.locator.url === 'string' ? observed.locator.url : null, raw: { sourceTarget: target, ...observed.locator } });
    if (old && (mode === 'recheck' || !observed.active || old.summary !== observed.body.summary || old.start_time.getTime() !== observed.startTime!.getTime())) {
      await this.deps.notify('calendar', eventId, fingerprint, mode);
    }
  }
}

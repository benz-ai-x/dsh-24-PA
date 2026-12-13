import { effectiveSources, selectSource, sourceScopeFingerprint, type LegacySourceConfiguration, type SourceRegistration } from './source-config.js';
import type { SourceRegistry, SourceTarget } from './source-registry.js';
import type { SourceProjectionRepo, SourceMembershipRow, SourceObservation, ObservedSourceItem, SourceRoles } from './repo/source-projection.js';
import type { TaskRow, ActionOperationRow } from './repo.js';
import { sourceObjectId } from './repo/source-projection.js';
import { activeTodoPerson } from './source-todo-reader.js';
import { buildTodoPage, type TodoPage } from './todo-page.js';
import { projectObservation, readableProjectTarget } from './project-tasks.js';
import { visibleSources } from './ontology-sources.js';
import { localDay } from './calendar-time.js';
import { isDeepStrictEqual } from 'node:util';
import { businessObservation, capturingBusinessReads, currentBusinessRows, mayReadBusinessSource, recordBusinessSource, sameBusinessSource, unverifiedBusinessRead } from './business-read-scope.js';

export type TodoRole = 'all' | 'responsible' | 'following' | 'assigned' | 'creator';

/** Only query argument checks before any source read or projection update may
 * use this error. Transport and execution failures retain their own outcome. */
export class TodoQueryValidationError extends Error {
  constructor(message: string) { super(message); this.name = 'TodoQueryValidationError'; }
}
/** The query and its delivery evidence must agree on exactly which filters
 * were rejected. A bad offset, for example, does not invalidate the limit. */
export function todoQueryFilters(args: Record<string, unknown>) {
  const role = args.role === undefined || args.role === '' ? null : String(args.role) as TodoRole;
  const status = String(args.status ?? 'all'), deadline = String(args.deadline ?? 'all');
  const offset = Number(args.offset ?? 0), limit = Number(args.limit ?? 50);
  const invalid: string[] = [];
  if (role !== null && !['all', 'responsible', 'following', 'assigned', 'creator'].includes(role)) invalid.push('role');
  if (!['all', 'open', 'completed', 'canceled'].includes(status)) invalid.push('status');
  if (!['all', 'overdue', 'today', 'undated', 'upcoming'].includes(deadline)) invalid.push('deadline');
  if (!Number.isInteger(offset) || offset < 0) invalid.push('offset');
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) invalid.push('limit');
  if (args.channel !== undefined && !['feishu', 'wecom'].includes(String(args.channel))) invalid.push('channel');
  return { role, status, deadline, offset, limit, invalid };
}

const query = { from: null, to: null };
interface SourceTodoDeps {
  config(): LegacySourceConfiguration & { timeZone: string; storage?: 'sqlite' | 'postgres' };
  registry: SourceRegistry;
  projection(): SourceProjectionRepo;
  read(target: SourceTarget): Promise<SourceObservation>;
  object(target: SourceTarget, guid: string): Promise<ObservedSourceItem>;
  localTasks(): Promise<TaskRow[]>;
  operation(id: string): Promise<ActionOperationRow | null>;
  relations(): Promise<ActionOperationRow[]>;
  projectTasks?(id: string): Promise<TaskRow[]>;
  gate<T>(key: string, work: () => Promise<T>): Promise<T>;
}
function unknownRole(roles: SourceRoles, role: TodoRole): boolean {
  return role !== 'all' && (roles.unknown ? roles.unknown.includes(role) : !roles.complete);
}

/** Complete filtering precedes pagination and counting. The panel reads this
 * saved view; only an explicit refresh crosses the platform boundary. */
export class SourceTodo {
  constructor(private readonly deps: SourceTodoDeps) {}

  roles(row: SourceMembershipRow, relations: ActionOperationRow[], original?: SourceTarget): SourceRoles {
    const assigned = relations.some(operation => {
      const target = operation.params.sourceTarget as SourceTarget | undefined;
      if (original && (!target?.resource || !target.identity || !sameBusinessSource(target, original))) return false;
      return target?.identityKey === row.identity_key && target.platform === row.platform && operation.receipt?.guid === row.native_id
        && Array.isArray(operation.params.assigneeIds) && operation.params.assigneeIds.some((id: string) => id !== target.identity.ownerId && Array.isArray(row.body.assignees) && row.body.assignees.some((person: any) => person.id === id && activeTodoPerson(person)))
        && typeof operation.params.instruction === 'string' && operation.params.instruction.trim();
    });
    return assigned ? { ...row.roles, values: [...new Set([...row.roles.values, 'assigned'])], unknown: row.roles.unknown?.filter(value => value !== 'assigned') } : row.roles;
  }

  /** A legacy task GUID alone proves neither the platform identity nor the
   * original source. Only a durable receipt or a qualified projection ID links it. */
  async localReference(task: TaskRow): Promise<{ objectId: string; target?: SourceTarget } | null> {
    const operation = await this.deps.operation(task.id), receipt = operation?.receipt;
    const target = operation?.params.sourceTarget as SourceTarget | undefined;
    if (operation?.status === 'succeeded' && target?.domain === 'todo' && target.platform === task.channel
      && receipt?.guid === task.task_guid && receipt.channel === task.channel && isDeepStrictEqual(receipt.sourceTarget, target)
      && receipt.objectId === sourceObjectId(target, task.task_guid)) return { objectId: receipt.objectId, target };
    if (task.id.startsWith('object:')) {
      const locations = await this.deps.projection().locations(task.id);
      if (locations.some(row => row.domain === 'todo' && row.platform === task.channel && row.native_id === task.task_guid
        && sourceObjectId({ domain: row.domain, platform: row.platform, identityKey: row.identity_key }, row.native_id) === task.id)) return { objectId: task.id };
    }
    return null;
  }

  async localObjectId(task: TaskRow): Promise<string | null> { return (await this.localReference(task))?.objectId ?? null; }

  /** Legacy projections without an original identity cannot lend today's
   * default identity to a historical result. */
  async recordLocalReadScope(tasks: TaskRow[]): Promise<TaskRow[]> {
    if (!capturingBusinessReads()) return tasks;
    const visible: TaskRow[] = [];
    for (const task of tasks) {
      const target = (await this.localReference(task))?.target;
      if (!target || !mayReadBusinessSource(target.sourceId, target)) { unverifiedBusinessRead(); continue; }
      recordBusinessSource(target);
      visible.push(task);
    }
    return visible;
  }

  private selected(args: Record<string, unknown>, invalid: string[]): SourceRegistration[] {
    const config = effectiveSources(this.deps.config());
    let entries = config.entries.filter(row => row.domain === 'todo');
    if (args.sourceId !== undefined || args.company !== undefined || args.project !== undefined) entries = [selectSource(config, 'todo', {
      ...(args.sourceId !== undefined ? { sourceId: String(args.sourceId) } : {}),
      ...(args.company !== undefined ? { company: String(args.company) } : {}), ...(args.project !== undefined ? { project: String(args.project) } : {}),
    }, false).source];
    if (args.channel !== undefined) {
      if (invalid.includes('channel')) throw new TodoQueryValidationError('待办平台筛选无效；可用 feishu / wecom。');
      entries = entries.filter(row => row.platform === args.channel);
    }
    return entries;
  }

  async query(args: Record<string, unknown> = {}, refresh = true, paginate = true, capture?: (page: TodoPage) => Promise<void>) {
    const { role, status, deadline, offset, limit, invalid } = todoQueryFilters(args);
    if (invalid.includes('role')) throw new TodoQueryValidationError('待办角色筛选无效；可用 all / responsible / following / assigned / creator。');
    if (invalid.includes('status')) throw new TodoQueryValidationError('待办状态筛选无效；可用 all / open / completed / canceled，未完成用 open。');
    if (invalid.includes('deadline')) throw new TodoQueryValidationError('待办截止筛选无效；可用 all / overdue / today / undated / upcoming。');
    if (invalid.includes('offset') || invalid.includes('limit')) throw new TodoQueryValidationError('待办分页参数无效；offset 为不小于 0 的整数，limit 为 1–200 的整数。');
    const search = String(args.query ?? '').trim().toLowerCase();
    const selected = this.selected(args, invalid), snapshot = await this.deps.registry.list();
    const [locals, relations] = await Promise.all([this.deps.localTasks(), this.deps.relations()]);
    const localRefs = new Map(await Promise.all(locals.map(async task => [task.id, await this.localReference(task)] as const)));
    const projectTasks = args.projectId === undefined ? null : await this.deps.projectTasks?.(String(args.projectId)) ?? [];
    // Filter before merging locations. Membership of the same native object
    // in a different list must not restore a withdrawn project association.
    const project = projectTasks && this.deps.config().storage === 'sqlite' ? new Map(projectTasks.flatMap(task => {
      const ref = localRefs.get(task.id);
      return ref?.target ? [[ref.objectId, { task, target: ref.target }] as const] : [];
    })) : null;
    const readable = project && !refresh ? await visibleSources(this.deps.registry) : [];
    const objects = new Map<string, { row: SourceMembershipRow; locations: any[]; match: boolean; stale: boolean }>();
    const sources = [];
    const reads = capture || capturingBusinessReads() || (project && refresh) ? new Map<string, NonNullable<ReturnType<typeof businessObservation>>>() : undefined;
    for (const source of selected) {
      const stored = snapshot.entries.find(row => row.id === source.id);
      const scope = { sourceId: source.id, registrationRevision: stored?.revision ?? 0, scopeHash: sourceScopeFingerprint(source) };
      let failure: string | null = null, refreshed = false;
      if (refresh && source.enabled) try {
        await this.deps.gate(`source-todo:${source.id}`, async () => {
          const target = await this.deps.registry.bind('todo', { sourceId: source.id }, 'read', false, 'observation');
          if (target.registrationRevision !== scope.registrationRevision || target.scopeHash !== scope.scopeHash) throw new Error('查询期间来源已改变，请重试。');
          const read = await this.deps.read(target);
          await this.deps.projection().observe(target, read);
          if (reads) {
            const live = businessObservation(target, read);
            if (live) reads.set(source.id, live);
            else failure = read.reason ?? '待办读取失败，未采用旧缓存。';
          }
        }); refreshed = true;
      } catch (error) { failure = (error as Error).message; }
      if (source.enabled && (!refreshed || failure)) unverifiedBusinessRead();
      const cache = await this.deps.projection().cached(scope, query), observation = cache.observation;
      const current = effectiveSources(this.deps.config()).entries.find(row => row.id === source.id);
      if (!current || sourceScopeFingerprint(current) !== scope.scopeHash) throw new Error('查询期间来源配置已改变，请重新查询。');
      const filter = role ?? source.filter as TodoRole;
      let unknownRoles = 0, matching = 0;
      // An interactive reply can only include objects read under this call's identity.
      // A failed or partial scan leaves historical memberships for the local history panel.
      const observed = reads && (refresh || capturingBusinessReads()) ? currentBusinessRows(cache.items, reads.get(source.id)) : undefined;
      const verified = reads?.get(source.id)?.target;
      const candidates = observed?.visible ?? cache.items;
      const visible = !project ? candidates : candidates.filter(row => {
        const original = project.get(row.object_id);
        if (!original || !observation || observation.state === 'failed') return false;
        const { target, task } = original;
        if (refresh ? !verified || !target.resource || !sameBusinessSource(target, verified)
          : !readableProjectTarget(this.deps.registry, target, readable)) return false;
        return !!projectObservation(task, target, row);
      });
      const rows = visible.map(row => {
        const roles = this.roles(row, relations, project?.get(row.object_id)?.target);
        if (unknownRole(roles, filter)) unknownRoles++;
        return { ...row, roles };
      });
      let state = !source.enabled ? 'disabled' : failure ? 'failed' : !refreshed && stored?.evidence?.state === 'failed' ? 'failed'
        : !refreshed && stored?.evidence?.state !== 'verified' ? 'unverified' : observation?.state ?? 'unverified';
      if (observed && state === 'complete' && !observed.complete) state = 'partial';
      if (state === 'complete' && unknownRoles) state = 'partial';
      if (state === 'complete' && status === 'canceled') state = 'partial';
      const fresh = refreshed && state === 'complete';
      if (source.enabled) for (const row of rows) {
        const matches = (filter === 'all' || row.roles.values.includes(filter));
        if (matches) matching++;
        const stale = !fresh || !observation || row.observed_at < observation.observed_at;
        const location = { sourceId: source.id, sourceName: source.name, platform: source.platform, locator: row.locator,
          roles: row.roles, capabilities: source.access === 'read' ? { ...row.capabilities, update: 'denied', complete: 'denied', cancel: 'denied' } : row.capabilities,
          filter, matching: matches, checkedAt: row.observed_at.toISOString(), stale };
        const existing = objects.get(row.object_id);
        if (existing) { existing.locations.push(location); existing.match ||= matches; existing.stale &&= stale; if (row.observed_at > existing.row.observed_at) existing.row = row; }
        else objects.set(row.object_id, { row, locations: [location], match: matches, stale });
      }
      sources.push({ sourceId: source.id, name: source.name, platform: source.platform, filter, state, fresh, matching, unknownRoles,
        checkedAt: observation?.observed_at.toISOString() ?? null, lastCompleteAt: observation?.last_complete_at?.toISOString() ?? null,
        reason: !source.enabled ? '来源已停用，本次不读取或计入待办' : failure ?? observation?.reason ?? (status === 'canceled' ? '原生列表不提供完整已删除待办范围，不能报告已删除总数' : unknownRoles ? `${unknownRoles} 项待办的所选角色尚未核实，可能遗漏匹配结果` : stored?.evidence?.state === 'failed' ? stored.evidence.message : state === 'unverified' ? '尚未核验此来源' : null) });
    }
    if (project && objects.size) {
      const current = await visibleSources(this.deps.registry);
      for (const [objectId, { locations }] of objects) {
        const original = project.get(objectId)!;
        const source = readableProjectTarget(this.deps.registry, original.target, current);
        if (!source || (!role && source.filter !== locations[0]?.filter)) throw new Error('项目待办来源或角色已改变，请重新查询。');
      }
    }
    const today = localDay(new Date(), this.deps.config().timeZone), now = Date.now();
    const bucket = (body: Record<string, unknown>): string => {
      if (!body.dueAt && !body.dueDate) return 'undated';
      if (body.dueDate) return String(body.dueDate) < today.date ? 'overdue' : body.dueDate === today.date ? 'today' : 'upcoming';
      const time = Date.parse(String(body.dueAt));
      return time < now ? 'overdue' : time < today.to.getTime() ? 'today' : 'upcoming';
    };
    const all = [...objects].filter(([, object]) => object.match).map(([objectId, { row, locations, stale }]) => {
      const links = locals.filter(task => localRefs.get(task.id)?.objectId === objectId);
      const original = project?.get(objectId);
      const relatedWork = relations.filter(operation => {
        const target = operation.params.sourceTarget as SourceTarget | undefined, receipt = operation.receipt;
        if (original && (!target?.resource || !sameBusinessSource(target, original.target))) return false;
        return operation.status === 'succeeded' && target?.domain === 'todo' && receipt?.guid === row.native_id
          && receipt.channel === row.platform && target.platform === row.platform && target.identityKey === row.identity_key
          && receipt.objectId === objectId && isDeepStrictEqual(receipt.sourceTarget, target);
      }).map(operation => operation.work_item_id);
      return { ...row.body, objectId, guid: row.native_id, channel: row.platform, summary: String(row.body.summary ?? ''),
        status: String(row.body.status), description: String(row.body.description ?? ''), assignees: (row.body.assignees ?? []) as any[], dueAt: row.body.dueAt ?? null, dueDate: row.body.dueDate ?? null, bucket: bucket(row.body), locations, stale,
        checkedAt: row.observed_at.toISOString(), url: locations.find(location => location.locator.url)?.locator.url ?? null,
        workItemIds: [...new Set([...links.map(task => task.work_item_id), ...relatedWork].filter(Boolean))], taskId: links.length === 1 ? links[0]!.id : null,
        plannedAt: links.length === 1 ? links[0]!.planned_at?.toISOString() ?? null : null, estimateMinutes: links.length === 1 ? links[0]!.estimate_minutes : null };
    }).filter(row => (project || projectTasks === null || projectTasks.some(task => localRefs.get(task.id)?.objectId === row.objectId))
      && (status === 'all' || row.status === status) && (deadline === 'all' || row.bucket === deadline)
      && (!search || [row.summary, row.description,
        ...row.assignees.flatMap((person: any) => [person.name, person.id]),
        ...row.locations.flatMap((location: any) => [location.sourceName, location.sourceId, location.platform]),
      ].filter(Boolean).join('\n').toLowerCase().includes(search)));
    const weight = { overdue: 0, today: 1, upcoming: 2, undated: 3 };
    all.sort((a, b) => weight[a.bucket as keyof typeof weight] - weight[b.bucket as keyof typeof weight]
      || String(a.dueAt ?? a.dueDate ?? '').localeCompare(String(b.dueAt ?? b.dueDate ?? '')) || a.objectId.localeCompare(b.objectId));
    const enabled = sources.filter(source => source.state !== 'disabled');
    const projectGap = project && (!objects.size || objects.size !== projectTasks?.length);
    const complete = !projectGap && enabled.length > 0 && enabled.every(source => source.state === 'complete'), fresh = complete && enabled.every(source => source.fresh);
    const counts = { open: all.filter(row => row.status === 'open').length, overdue: all.filter(row => row.status === 'open' && row.bucket === 'overdue').length,
      today: all.filter(row => row.status === 'open' && row.bucket === 'today').length,
      undated: all.filter(row => row.status === 'open' && row.bucket === 'undated').length };
    const result = { sources, complete, fresh, counts, count: all.length, total: complete ? all.length : null, offset, limit, hasMore: paginate && offset + limit < all.length,
      tasks: paginate ? all.slice(offset, offset + limit) : all,
      message: !selected.length ? '没有已登记的待办来源，请在参数配置登记；不能据此判断没有待办。' : fresh ? `已核验 ${enabled.length} 个来源，匹配 ${all.length} 项待办。`
        : `当前可展示 ${all.length} 项待办；请查看来源范围和核验时间，未完整核验时不能据此判断全部完成。` };
    if (capture && reads) await capture(buildTodoPage(result, reads, objects, this.deps.config().timeZone, args, paginate));
    return result;
  }

  async resolve(args: Record<string, unknown>): Promise<{ target: SourceTarget; guid: string; item: ObservedSourceItem }> {
    const config = effectiveSources(this.deps.config());
    const explicit = args.sourceId === undefined && args.company === undefined && args.project === undefined ? null : selectSource(config, 'todo', {
      ...(args.sourceId !== undefined ? { sourceId: String(args.sourceId) } : {}), ...(args.company !== undefined ? { company: String(args.company) } : {}), ...(args.project !== undefined ? { project: String(args.project) } : {}),
    }, false).source;
    const key = String(args.taskId ?? args.guid ?? '');
    const local = (await this.deps.localTasks()).find(task => task.id === key);
    if (local && args.guid !== undefined && args.guid !== local.task_guid && args.guid !== local.id) throw new Error('指定 GUID 与本地待办原对象不符。');
    const reference = local ? await this.localReference(local) : null;
    if (local && !reference) throw new Error('旧待办缺少原身份和来源的持久证据，不能按裸 GUID 自动绑定；请先查询并核对原平台对象。');
    if (reference && args.objectId !== undefined && args.objectId !== reference.objectId) throw new Error('指定对象与原待办持久回执不符。');
    const guid = local?.task_guid ?? key;
    if (reference?.target) {
      const target = reference.target;
      if ((explicit && explicit.id !== target.sourceId) || (args.channel !== undefined && args.channel !== target.platform)
        || ((args.tasklistId ?? args._tasklistId) !== undefined && (args.tasklistId ?? args._tasklistId) !== target.resource.id)) throw new Error('指定来源、平台或清单与原待办持久回执不符。');
      await this.deps.registry.verify(target, 'read');
      return { target, guid, item: await this.deps.object(target, guid) };
    }
    const objectId = reference?.objectId ?? (args.objectId ? String(args.objectId) : null);
    const locations = objectId ? await this.deps.projection().locations(objectId) : await this.deps.projection().todoLocations(guid);
    const valid = locations.filter(row => row.domain === 'todo' && row.active && (!guid || row.native_id === guid) && (!explicit || row.source_id === explicit.id)
      && (!args.channel || row.platform === args.channel) && config.entries.some(source => source.enabled && source.id === row.source_id && sourceScopeFingerprint(source) === row.scope_hash));
    const destinations = new Set(valid.map(row => JSON.stringify([row.platform, row.identity_key, row.native_id])));
    if (destinations.size > 1) throw new Error('该标识对应多个平台或身份的待办，请明确来源和原对象。');
    if (!valid[0] && (!explicit || !guid || objectId)) throw new Error('请先核验待办来源并确定原对象；不能用当前默认目标猜测旧对象。');
    const sourceId = valid[0]?.source_id ?? explicit!.id;
    const target = await this.deps.registry.bind('todo', { sourceId }, 'read');
    if ((args.channel !== undefined && args.channel !== target.platform) || ((args.tasklistId ?? args._tasklistId) !== undefined && (args.tasklistId ?? args._tasklistId) !== target.resource.id)) throw new Error('指定平台或清单与原待办来源不符。');
    if (valid[0] && (valid[0].identity_key !== target.identityKey || valid[0].registration_revision !== target.registrationRevision)) throw new Error('原待办身份或来源代次已改变，请重新查询核验。');
    const id = valid[0]?.native_id ?? guid;
    const item = await this.deps.object(target, id);
    return { target, guid: id, item };
  }

  async get(args: Record<string, unknown>) {
    const { target, guid, item } = await this.resolve(args);
    await this.deps.projection().observe(target, { query, items: [item], observedAt: new Date(), state: 'partial', reason: '仅核验单个待办，未核验全部来源范围' });
    return { ...item.body, objectId: sourceObjectId(target, guid), guid, sourceTarget: target, channel: target.platform, url: item.locator.url, roles: item.roles, stale: false, message: `已按${target.platform === 'feishu' ? '飞书' : '企微'}最新状态刷新原待办，业务状态以原平台读回为准。` };
  }
}

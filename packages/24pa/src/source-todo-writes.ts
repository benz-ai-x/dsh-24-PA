import { Temporal } from '@js-temporal/polyfill';
import type { WorkerActionHandler } from './roles.js';
import { todoObservation, todoReadbackIssue } from './source-todo-version.js';
import type { TodoProof } from './source-write-proof.js';
import type { PaConfig } from './config.js';
import { effectiveSources, selectSource, sourceScopeFingerprint, SourcePreparationError } from './source-config.js';
import { sourceIdentityKey, type SourceRegistry, type SourceTarget } from './source-registry.js';
import type { SourceTodo } from './source-todo.js';
import { activeTodoPerson, type SourceTodoReader, type TodoPerson } from './source-todo-reader.js';
import type { Repos, WorkItemRow, ActionOperationRow } from './repo.js';
import { sourceObjectId, type ObservedSourceItem } from './repo/source-projection.js';
import { ExternalOperations, isCandidateOperation } from './external-operations.js';
import { isDeepStrictEqual } from 'node:util';
import { hash, text } from './util.js';
import { wecomWallTime } from './wecom.js';
import { taskFingerprint } from './task-lifecycle.js';
import { desktopTodoAllowed, isDesktopWork } from './desktop-work.js';

export type TodoMutation = 'create' | 'update' | 'complete' | 'cancel' | 'assign';
type WriteGuard = Parameters<WorkerActionHandler>[3];
interface TodoWritesDeps {
  config(): PaConfig;
  registry: SourceRegistry;
  todos: SourceTodo;
  reader: SourceTodoReader;
  repos(): Repos;
  external: ExternalOperations;
  lark(args: string[]): Promise<{ data: any }>;
  wecom(args: string[]): Promise<{ data: any }>;
  gate<T>(key: string, work: () => Promise<T>): Promise<T>;
  notify(guid: string, fingerprint: string | null, mode: 'write' | 'recheck'): Promise<void>;
}
const unknown = (message: string): Error => Object.assign(new Error(message), { outcome: 'unknown' });
const query = { from: null, to: null };
const fields = ['sourceId', 'company', 'project', 'channel', 'taskId', 'guid', 'objectId', 'tasklistId', '_tasklistId', 'summary', 'description', 'due',
  'assigneeIds', 'effect', 'instruction', '_instruction', 'reason', 'plannedAt', 'estimateMinutes', 'projectId', 'opSuffix', '_authorization', '_sourceTarget'];
function canonical(value: any): any {
  return Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
}
export function todoDue(value: unknown, zone: string) {
  if (value === null || value === '' || value === undefined) return { dueAt: null, dueDate: null, dueHasTime: false };
  const input = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(input)) return { dueAt: null, dueDate: Temporal.PlainDate.from(input, { overflow: 'reject' }).toString(), dueHasTime: false };
  const instant = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(input) ? Temporal.Instant.from(input)
    : Temporal.PlainDateTime.from(input, { overflow: 'reject' }).toZonedDateTime(zone, { disambiguation: 'reject' }).toInstant();
  return { dueAt: new Date(instant.epochMilliseconds).toISOString(), dueDate: null, dueHasTime: true };
}

/** Every mutation retains its first source, request and acceptance. A new
 * default, a restarted run or a failed readback cannot authorize recreation. */
export class SourceTodoWrites {
  constructor(private readonly deps: TodoWritesDeps) {}

  async target(args: Record<string, unknown>, capability: 'read' | 'create' = 'create'): Promise<SourceTarget> {
    if (args._sourceTarget) {
      const target = args._sourceTarget as SourceTarget;
      if (target.domain !== 'todo') throw new Error('冻结来源不是待办来源。');
      await this.deps.registry.verify(target, capability);
      const explicit = effectiveSources(this.deps.config()).entries.find(source => source.id === args.sourceId || source.name === args.sourceId);
      if (args.sourceId !== undefined && explicit?.id !== target.sourceId) throw new Error('本次来源与获准的固定待办目标不符。');
      if ((args.channel && args.channel !== target.platform) || ((args.tasklistId ?? args._tasklistId) !== undefined && (args.tasklistId ?? args._tasklistId) !== target.resource.id)) throw new Error('指定平台或清单与获准固定来源不符。');
      if (args.company !== undefined || args.project !== undefined) {
        const mapped = selectSource(effectiveSources(this.deps.config()), 'todo', { ...(args.company !== undefined ? { company: String(args.company) } : {}), ...(args.project !== undefined ? { project: String(args.project) } : {}) }, false);
        if (mapped.source.id !== target.sourceId) throw new Error('公司或项目与获准固定来源不符。');
      }
      return target;
    }
    let sourceId = args.sourceId === undefined ? undefined : String(args.sourceId);
    const tasklistId = args.tasklistId ?? args._tasklistId;
    if (sourceId === undefined && tasklistId !== undefined) {
      const matches = effectiveSources(this.deps.config()).entries.filter(source => source.domain === 'todo' && source.resourceId === tasklistId && (!args.channel || source.platform === args.channel));
      if (matches.length !== 1) throw new Error('任务清单未对应唯一登记来源，请明确 sourceId。');
      sourceId = matches[0]!.id;
    }
    const target = await this.deps.registry.bind('todo', { ...(sourceId !== undefined ? { sourceId } : {}),
      ...(args.company !== undefined ? { company: String(args.company) } : {}), ...(args.project !== undefined ? { project: String(args.project) } : {}) }, capability);
    if ((args.channel && args.channel !== target.platform) || (tasklistId !== undefined && tasklistId !== target.resource.id)) throw new Error('指定平台或清单与来源不符，不改投其他目标。');
    return target;
  }

  /** Used by plans before executing each business call. Actual object reads
   * and the write still enforce the same frozen resource below. */
  async checkAction(target: SourceTarget, action: string, args: Record<string, unknown>): Promise<void> {
    if (!['task_create', 'task_update', 'task_complete', 'task_cancel', 'task_assign', 'task_get', 'task_list'].includes(action)) throw new Error('此待办操作不在固定来源授权范围。');
    await this.target({ ...args, _sourceTarget: target }, action === 'task_create' ? 'create' : 'read');
    if (!['task_get', 'task_list'].includes(action) && effectiveSources(this.deps.config()).entries.find(source => source.id === target.sourceId)?.access !== 'readwrite') throw new Error('获准来源仅登记为读取，不能变更待办。');
    if (!['task_create', 'task_get', 'task_list'].includes(action)) {
      const resolved = await this.deps.todos.resolve({ ...args, sourceId: target.sourceId });
      if (resolved.target.identityKey !== target.identityKey || resolved.target.resource.id !== target.resource.id) throw new Error('原待办不属于获准的固定来源。');
    }
  }

  /** Only server-bound arguments can enter the single-action path. The public
   * task editor also accepts planning fields and assignments, which a grant to
   * change the deadline or mark a task complete must never inherit. */
  private checkGrant(item: WorkItemRow, kind: TodoMutation, args: Record<string, unknown>, guard: NonNullable<WriteGuard>) {
    const auth = args._authorization as Record<string, unknown> | undefined;
    const action = `task_${kind}`;
    const allowed = ['action', 'sourceId', '_authorization', '_sourceTarget',
      ...(kind === 'create' ? ['summary', 'due'] : ['guid', 'objectId', kind === 'update' ? 'due' : 'effect'])];
    const desktop = isDesktopWork(item.id);
    if (desktop ? (kind !== 'create' || !desktopTodoAllowed(item, args, guard.operationId))
      : !['create', 'update', 'complete'].includes(kind) || !item.mandate_id || auth?.mandateId !== item.mandate_id
      || item.mandate_state === 'revoked' || (item.decision_id && auth.decisionId !== item.decision_id)
      || guard.operationId !== `granted:${item.mandate_id}:${action}` || (args.action !== undefined && args.action !== action)
      || (args.effect !== undefined && args.effect !== 'whole' && args.effect !== 'self')
      || Object.keys(args).some(key => !allowed.includes(key))
      || Object.keys(auth).some(key => !['mandateId', 'decisionId', 'ownerInput', 'basis'].includes(key))) {
      throw new Error('待办动作、操作号或参数超出本次交办授权。');
    }
    const target = args._sourceTarget as SourceTarget;
    if (target?.domain !== 'todo' || target.sourceId !== args.sourceId || target.platform !== target.identity?.platform
      || sourceIdentityKey(target.identity) !== target.identityKey) throw new Error('缺少获准的待办来源与原账号。');
    if (kind === 'create') {
      if (guard.expectedVersion || guard.previousOperationId) throw new Error('待办创建不能覆盖原对象。');
    } else if (!guard.expectedVersion || typeof args.guid !== 'string' || !args.guid.trim()
      || sourceObjectId(target, args.guid) !== args.objectId || (kind === 'update' && args.due === undefined)) {
      throw new Error('原待办标识、版本或本次变更内容未核实。');
    }
  }

  async write(item: WorkItemRow, kind: TodoMutation, args: Record<string, unknown>, context?: WriteGuard): Promise<unknown> {
    const guard = context?.operationId ? context : undefined;
    if (!guard && String(args._operationId ?? '').startsWith('granted:')) throw new Error('缺少本次待办操作的交办授权。');
    if (guard) {
      this.checkGrant(item, kind, args, guard);
      args = structuredClone(args);
    }
    const request = SourceTodoWrites.request(args);
    const requestHash = hash(JSON.stringify(canonical(request)));
    const override = guard?.operationId ?? (args._operationId ? String(args._operationId) : null);
    let id = override ?? `source-todo:${kind}:${item.id}:${requestHash}`;
    return this.deps.gate(`source-todo-intent:${override ?? item.id}`, async () => {
      let previous = await this.deps.repos().operations.get(id);
      if (!previous && !override) {
        const matches = (await this.deps.repos().operations.todoWritesForWork(item.id)).filter(row => row.params.kind === kind && SourceTodoWrites.sameIntent(args, row.params));
        if (matches.length > 1) throw unknown('已有多条等价待办操作，请核对原回执，不再创建新操作。');
        if (matches[0]) { previous = matches[0]; id = previous.id; }
      }
      if (previous && (previous.params.sourceContract !== 1 || !previous.params.sourceTarget || previous.params.kind !== kind)) throw unknown('原待办操作使用不同恢复契约，不能按当前默认重建。');
      if (previous) this.validateRecovery(previous, args);
      if (previous && (guard || previous.params.versionCheck)) {
        const p = previous.params;
        // Binding the same approved source again can refresh its check time.
        const pinned = { ...request, _sourceTarget: { ...(request._sourceTarget as SourceTarget), checkedAt: p.sourceTarget.checkedAt } };
        if (!guard || !p.versionCheck || previous.work_item_id !== item.id
          || p.versionCheck.expected !== (guard.expectedVersion ?? null)
          || (p.previousOperationId ?? null) !== (guard.previousOperationId ?? null)
          || !isDeepStrictEqual(p.request._sourceTarget, p.sourceTarget)
          || !isDeepStrictEqual(p.values, SourceTodoWrites.values(kind, args, p.sourceTarget, p.timeZone))
          || p.projectId != null || (kind === 'complete' && p.effect !== (args.effect ?? (p.channel === 'wecom' ? 'self' : 'whole')))
          || p.requestHash !== hash(JSON.stringify(canonical(pinned))) || p.requestHash !== hash(JSON.stringify(canonical(p.request)))
          || (kind !== 'create' && (p.guid !== args.guid || p.before?.nativeId !== p.guid
            || todoObservation(p.sourceTarget, p.before).version !== guard.expectedVersion))) {
          throw unknown('原待办操作与本次交办、授权、对象版本或请求不符，请核对原回执。');
        }
      } else if (previous && previous.params.requestHash !== requestHash && !SourceTodoWrites.sameIntent(args, previous.params)) throw unknown('原待办操作参数或授权已变化，请沿原对象明确修改，不能覆盖原创建。');
      let params: Record<string, any>;
      if (previous) params = previous.params;
      else {
        try { params = await this.prepare(kind, args, guard); }
        catch (error) { throw new SourcePreparationError(error); }
        params = { ...params, sourceContract: 1, requestHash, request, ...(args._authorization as Record<string, unknown> ?? {}),
          ...(guard ? { versionCheck: { expected: guard.expectedVersion ?? null }, previousOperationId: guard.previousOperationId ?? null } : {}) };
      }
      const target = params.sourceTarget as SourceTarget;
      return this.deps.gate(`source-todo-object:${JSON.stringify([target.platform, target.identityKey, params.guid ?? target.resource.id])}`,
        () => this.writeFrozen(item, kind, id, params, previous, guard));
    });
  }

  private validateRecovery(row: ActionOperationRow, args: Record<string, unknown>): void {
    const p = row.params, target = p.sourceTarget as SourceTarget;
    const present = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
    if (target.domain !== 'todo' || !['feishu', 'wecom'].includes(target.platform)
      || !present(target.sourceId) || !present(target.identity?.ownerId) || !present(target.identity?.authority)
      || target.identity.platform !== target.platform || target.identityKey !== sourceIdentityKey(target.identity)
      || !present(target.resource?.id) || !['tasklist', 'authorized_scope'].includes(target.resource.kind)
      || p.channel !== target.platform || p.tasklistId !== target.resource.id
      || !p.values || !p.request || !present(p.requestHash) || !present(p.timeZone)
      || (p.receiptFormat !== undefined && p.receiptFormat !== `${target.platform}-task-v1`)) {
      throw unknown('原待办操作的来源、目标或恢复格式不足，需核对原回执，不能重建。');
    }
    if (isCandidateOperation(row.id)) {
      const authorization = args._authorization as Record<string, unknown> | undefined;
      const scope = row.id.startsWith('note.action:') ? ['noteId', 'versionId', 'index'] : ['minutesId', 'index'];
      if (p.kind !== 'create' || !row.work_item_id || !present(p.instruction)
        || scope.some(key => p[key] === undefined || !isDeepStrictEqual(p[key], authorization?.[key])
          || !isDeepStrictEqual(p[key], p.request._authorization?.[key]))) {
        throw unknown('候选原操作的资料来源或授权身份不符，请先核对，不能沿当前交办重建。');
      }
    }
    if (row.status === 'succeeded' && !present(row.receipt?.guid)) throw unknown('原待办操作缺少可信对象回执，请先核对。');
  }

  static sameIntent(args: Record<string, unknown>, saved: Record<string, any>): boolean {
    if (saved.sourceContract !== 1 || !saved.sourceTarget || !saved.request) return false;
    const target = saved.sourceTarget as SourceTarget;
    if (args.channel && args.channel !== target.platform) return false;
    if (args._sourceTarget && JSON.stringify(canonical(args._sourceTarget)) !== JSON.stringify(canonical(target))) return false;
    if (args.sourceId !== undefined && args.sourceId !== target.sourceId && args.sourceId !== saved.sourceName) return false;
    if (['company', 'project', 'opSuffix', 'projectId'].some(key => args[key] !== saved.request[key])) return false;
    if (args._authorization !== undefined || saved.request._authorization !== undefined) {
      if (JSON.stringify(canonical(args._authorization)) !== JSON.stringify(canonical(saved.request._authorization))) return false;
    }
    if ((args.tasklistId ?? args._tasklistId) !== undefined && (args.tasklistId ?? args._tasklistId) !== target.resource.id) return false;
    if (saved.kind !== 'create' && String(args.guid ?? args.taskId ?? args.objectId ?? '') !== String(saved.request.guid ?? saved.request.taskId ?? saved.request.objectId ?? '')) return false;
    try {
      const normalized = SourceTodoWrites.values(saved.kind, args, target, saved.timeZone);
      const original = { ...saved.values };
      // Added wording is not a new business operation or permission to replay
      // an uncertain write. Explicit candidate authorization is checked above.
      delete normalized.instruction; delete original.instruction;
      return JSON.stringify(canonical(normalized)) === JSON.stringify(canonical(original));
    } catch { return false; }
  }

  private static request(args: Record<string, unknown>) {
    return Object.fromEntries(fields.filter(key => args[key] !== undefined).map(key => [key, args[key]]));
  }

  // The proof reader uses values, while the local projection also consumes
  // their flattened copies. Neither copy can supply a different intent.
  static matchesFrozenRequest(p: Record<string, any>, args: Record<string, unknown>, aliases: Map<string, string>): boolean {
    try {
      if (!isDeepStrictEqual(p.request, this.request(args)) || p.projectId !== (args.projectId ?? null)) return false;
      const values = this.values(p.kind, args, p.sourceTarget, p.timeZone);
      if (!isDeepStrictEqual(values, p.values)) return false;
      const expected: Record<string, any> = { ...values, values, instruction: String(args.instruction ?? args._instruction ?? '') };
      if (p.kind === 'create') {
        if (p.guid !== null || p.before !== null) return false;
      } else {
        const objectId = sourceObjectId(p.sourceTarget, p.guid);
        if (args.objectId !== undefined && args.objectId !== objectId) return false;
        const key = String(args.taskId ?? args.guid ?? '');
        if (!key && !args.objectId || key && key !== p.guid && key !== objectId && aliases.get(key) !== objectId) return false;
        this.checkEffect(p.kind, p.sourceTarget, expected, p.before);
      }
      return ['summary', 'description', 'due', 'assigneeIds', 'instruction', 'plannedAt', 'estimateMinutes', 'effect', 'reason']
        .every(key => isDeepStrictEqual(expected[key], p[key]));
    } catch { return false; }
  }

  private static values(kind: TodoMutation, args: Record<string, unknown>, target: SourceTarget, timeZone: string): Record<string, any> {
    const result: Record<string, any> = {};
    if (kind === 'create' || args.summary !== undefined) result.summary = text(args.summary, 500);
    if (args.description !== undefined) result.description = String(args.description).slice(0, 3000);
    if (kind === 'create' || args.due !== undefined) result.due = todoDue(args.due, timeZone);
    if (kind === 'create' || kind === 'assign') {
      const ids = args.assigneeIds === undefined && kind === 'create' ? [target.identity.ownerId] : args.assigneeIds;
      if (!Array.isArray(ids) || !ids.length || ids.length > 50 || ids.some(id => typeof id !== 'string' || !id.trim() || !/^[A-Za-z0-9_-]+$/.test(id))) throw new Error('负责人需提供 1–50 个已确定的用户 ID，不以关注人代替。');
      result.assigneeIds = [...new Set(ids)].sort();
      const instruction = String(args.instruction ?? args._instruction ?? '').trim();
      if (ids.some(id => id !== target.identity.ownerId) && !instruction) throw new Error('分派给他人需要本人的明确指令，请补充 instruction。');
      if (instruction) result.instruction = instruction;
    }
    if (args.plannedAt !== undefined) result.plannedAt = args.plannedAt === null ? null : Temporal.Instant.from(String(args.plannedAt)).toString();
    if (args.estimateMinutes !== undefined) {
      if (args.estimateMinutes !== null && (!Number.isFinite(Number(args.estimateMinutes)) || Number(args.estimateMinutes) < 0)) throw new Error('投入估时须为非负分钟数。');
      result.estimateMinutes = args.estimateMinutes === null ? null : Math.round(Number(args.estimateMinutes));
    }
    if (kind === 'complete' || kind === 'cancel') {
      if (args.effect !== undefined && !['self', 'whole'].includes(String(args.effect))) throw new Error('影响范围须明确为 self（本人）或 whole（整项）。');
      result.effect = args.effect ?? null;
      if (kind === 'cancel') { result.reason = text(args.reason ?? args.instruction ?? '', 500); }
    }
    return result;
  }

  private async prepare(kind: TodoMutation, args: Record<string, unknown>, guard?: WriteGuard): Promise<Record<string, any>> {
    // A quoted native GUID may also be an unrelated legacy local task ID.
    // Never run an already bound reference through that alias lookup.
    const resolved = guard ? { target: args._sourceTarget as SourceTarget, guid: args.guid as string | undefined }
      : kind === 'create' ? null : await this.deps.todos.resolve(args._sourceTarget ? { ...args, sourceId: (args._sourceTarget as SourceTarget).sourceId } : args);
    const target = resolved?.target ?? await this.target(args);
    if (!guard && args._sourceTarget) {
      const frozen = await this.target(args, kind === 'create' ? 'create' : 'read');
      if (target.identityKey !== frozen.identityKey || target.resource.id !== frozen.resource.id || target.registrationRevision !== frozen.registrationRevision || target.scopeHash !== frozen.scopeHash) throw new Error('原待办与获准固定来源不符。');
    }
    const source = effectiveSources(this.deps.config()).entries.find(row => row.id === target.sourceId);
    if (!source?.enabled || source.access !== 'readwrite') throw new Error('原来源仅登记为读取，不能变更待办。');
    const timeZone = this.deps.config().timeZone;
    const values = SourceTodoWrites.values(kind, args, target, timeZone);
    if (kind === 'update' && !Object.keys(values).length) throw new Error('请明确要修改的内容、截止时间或投入计划。');
    return { kind, sourceTarget: target, sourceName: source.name, channel: target.platform,
      tasklistId: target.resource.id, guid: resolved?.guid ?? null, before: null,
      values, ...values, timeZone, instruction: String(args.instruction ?? args._instruction ?? ''),
      projectId: args.projectId ?? null };
  }

  private static checkEffect(kind: TodoMutation, target: SourceTarget, params: Record<string, any>, before: ObservedSourceItem): void {
    const assignees = before.body.assignees as TodoPerson[] ?? [];
    if (kind === 'complete') {
      if (target.platform === 'wecom') {
        params.effect = params.effect ?? 'self';
        if (params.effect === 'whole' && (before.body.creator as TodoPerson | null)?.id !== target.identity.ownerId) throw new Error('尚未核实本人为企微创建者，不能提升为整项完成；可以明确完成本人份额。');
        if (params.effect === 'self' && !before.roles.values.includes('responsible')) throw new Error('尚未核实本人承担该待办份额，请核对分派与参与状态。');
      } else {
        if (assignees.length > 1 && !params.effect) throw new Error('该待办有多个负责人，请明确完成本人份额还是整项待办。');
        params.effect = params.effect ?? 'whole';
        if (params.effect === 'self' && !assignees.some(person => person.id === target.identity.ownerId)) throw new Error('尚未核实本人是该待办负责人，不能确认完成本人份额。');
        if (params.effect === 'self' && assignees.length > 1) throw new Error('当前飞书适配器未接通单个会签份额的可靠完成接口，请在原平台完成本人份额；不会改为整项完成。');
      }
    }
    if (kind === 'cancel') {
      if (target.platform === 'feishu') {
        if (params.effect === 'self') throw new Error('本人退出与整项删除不同，当前接口未接通退出，不会删除整项待办。');
        params.effect = 'whole';
      } else {
        const creator = (before.body.creator as TodoPerson | null)?.id;
        if (!creator) throw new Error('企微创建者身份未核实，不能确定删除或退出的影响。');
        const effect = creator === target.identity.ownerId ? 'whole' : 'self';
        if (!params.effect) throw new Error(`企微此操作会${effect === 'whole' ? '删除整项待办' : '退出本人的参与'}，请明确 effect。`);
        if (params.effect !== effect) throw new Error('本次指定影响与原平台身份不符，未执行删除或退出。');
      }
    }
    if (target.platform === 'wecom' && kind === 'update' && params.values.due && !params.values.due.dueAt && !params.values.due.dueDate) throw new Error('当前企微修改契约未提供可靠清空截止的字段；请在原平台清空，不以重建代替。');
  }

  private async verifyGrantSource(target: SourceTarget, kind: TodoMutation) {
    const proof = await this.deps.registry.verify(target, kind === 'create' ? 'create' : 'read', true);
    const stored = await this.deps.repos().sources.evidence(target.sourceId);
    if (stored?.connection_hash !== target.connectionHash || proof.capabilities.read !== 'allowed'
      || (kind !== 'create' && ['denied', 'adapter_unavailable'].includes(proof.capabilities.update))
      || (target.resource.kind === 'tasklist' && proof.capabilities.create !== 'allowed' && proof.capabilities.update !== 'allowed')) {
      throw new Error('原账号连接或待办来源写权限已变化，请重新核验。');
    }
  }

  private verifyChange(target: SourceTarget, params: Record<string, any>, current: ObservedSourceItem) {
    const observation = todoObservation(target, current);
    if (observation.version !== params.versionCheck.expected || observation.objectId !== params.request.objectId
      || !current.active || observation.status !== 'open') throw new Error('原待办版本已变化或已结束，请重新查询后明确操作。');
    const people = observation.assignees;
    if (!people.length || !current.roles.values.some(role => role === 'responsible' || role === 'creator')) {
      throw new Error('无法核实负责人或本人变更权限，请先核对原待办。');
    }
    if (params.kind === 'complete') {
      if (people.length > 1 && !params.effect) throw new Error('该待办有多个负责人，请明确完成本人份额还是整项待办。');
      if (target.platform === 'wecom' && params.effect !== 'whole' && observation.ownerStatus !== 'accept') {
        throw new Error('本人份额已完成或参与状态不明，请先核对原待办。');
      }
    } else if (params.due.dueAt === observation.dueAt && params.due.dueDate === observation.dueDate
      && params.due.dueHasTime === observation.dueHasTime) throw new Error('原待办截止已符合要求，无需重复修改。');
  }

  private async writeFrozen(item: WorkItemRow, kind: TodoMutation, id: string, params: Record<string, any>,
    previous: ActionOperationRow | null, guard?: WriteGuard): Promise<unknown> {
    await guard?.check();
    const target = params.sourceTarget as SourceTarget;
    const action = `${target.platform === 'feishu' ? 'task' : 'wecom_todo'}.${kind === 'cancel' ? 'delete' : target.platform === 'wecom' && kind === 'complete' ? 'finish' : kind}`;
    if (previous && previous.action !== action) throw unknown('原待办操作渠道或动作与冻结目标不符。');
    const acknowledged = previous?.receipt && (previous.status === 'succeeded' || Object.hasOwn(previous.receipt, '_externalResult'));
    if (guard && acknowledged) {
      await this.verifyGrantSource(target, kind);
      if (previous?.status === 'succeeded') {
        const receipt = previous.receipt;
        if (receipt?.objectId !== sourceObjectId(target, receipt?.guid) || !isDeepStrictEqual(receipt.sourceTarget, target)
          || (kind !== 'create' && receipt.guid !== params.guid)) throw unknown('原待办操作与回执对象不符。');
      }
    }
    if (!acknowledged) {
      if (previous && ['running', 'unknown'].includes(previous.status)) throw unknown('原待办操作结果未知，请先核对原对象；不会重复写入。');
      try {
        if (guard) await this.verifyGrantSource(target, kind);
        else await this.deps.registry.verify(target, kind === 'create' ? 'create' : 'read');
        const source = effectiveSources(this.deps.config()).entries.find(row => row.id === target.sourceId);
        if (!source || source.access !== 'readwrite' || sourceScopeFingerprint(source) !== target.scopeHash) throw new Error('原待办来源已变更或不可写。');
        if (kind !== 'create') {
          const current = await this.deps.reader.object(target, params.guid);
          // begin() never replaces an existing operation's evidence. Retrying
          // against a changed object could attribute an intervening edit to us.
          if (guard) this.verifyChange(target, params, current);
          else if (previous && (params.before?.active !== current.active || !isDeepStrictEqual(params.before?.body, JSON.parse(JSON.stringify(current.body))))) {
            throw new Error('待办状态已变化，请核对最新内容后再发起新的操作。');
          }
          // Use the same locked snapshot for the ledger, effect checks and
          // invocation, including the participants retained by WeCom.
          params = { ...params, before: current };
          SourceTodoWrites.checkEffect(kind, target, params, current);
        }
      } catch (error) {
        if (previous) throw error;
        throw new SourcePreparationError(error);
      }
    }
    const staged = await this.deps.external.stageWithId(id, item, action, params, undefined,
      this.deps.registry.attemptName(target, item.role));
    if (guard && (staged.row.work_item_id !== item.id || staged.row.params.requestHash !== params.requestHash
      || !isDeepStrictEqual(staged.row.params.versionCheck, params.versionCheck))) throw unknown('原待办操作已由其他请求登记，请核对原回执。');
    let receipt: Record<string, any>;
    try {
      if (!staged.created) receipt = staged.row.receipt!;
      else {
        const response = await this.deps.external.perform(id, async () => {
          if (guard) try {
            await this.verifyGrantSource(target, kind);
            await guard.check();
          } catch (error) {
            throw Object.assign(error instanceof Error ? error : new Error(String(error)), { outcome: 'failed' });
          }
          return this.invoke(id, kind, target, params);
        });
        receipt = await this.accept(kind, id, params, response);
      }
    } catch (error) { await this.deps.external.fail(id, error); throw error; }
    await guard?.check();
    return this.reported(staged.row, receipt, guard ? !staged.created : !!previous);
  }

  /** Complete only the original operation. No path from a check reaches invoke(), even after an interrupted repair. */
  async completeWrite(row: ActionOperationRow, proof: TodoProof): Promise<void> {
    const { id, params } = row, target = params.sourceTarget as SourceTarget;
    await this.deps.gate(`source-todo-object:${JSON.stringify([target.platform, target.identityKey, params.guid ?? target.resource.id])}`, async () => {
      const current = await this.deps.repos().operations.get(id);
      if (current?.status === 'succeeded') return;
      if (!current || current.attempt !== row.attempt || current.status !== row.status) throw new Error('原操作已经改变，请重新核对。');
      if (params.versionCheck && proof.by === 'found') {
        // A matching deadline alone cannot attribute an unrelated edit to this grant.
        const found = await this.readOriginal(target, proof.guid, true);
        todoObservation(target, found);
        if (params.kind !== 'create' && (params.guid !== proof.guid
          || todoObservation(target, params.before).version !== params.versionCheck.expected)) throw new Error('待办操作前版本无法核实。');
        const differences = this.readbackDifferences(params, found);
        if (differences.length) throw new Error(differences.join('；'));
      }
      const response = current.receipt?._externalResult ?? { guid: proof.guid, raw: { task: { url: proof.url } } };
      const receipt = await this.accept(params.kind, id, params, response, proof);
      await this.reported(current, receipt, true, 'recheck');
    });
  }

  private async accept(kind: TodoMutation, id: string, params: Record<string, any>, response: { guid: string; raw: any }, proof?: TodoProof) {
    const target = params.sourceTarget as SourceTarget;
    const evidence = proof?.by === 'found' ? { _reconciled: { by: 'unique_object', guid: proof.guid, checkedAt: new Date().toISOString() } } : null;
    if (evidence) {
      const current = (await this.deps.repos().operations.get(id))!;
      await this.deps.repos().operations.update(id, { status: current.status, receipt: { ...current.receipt, ...evidence } });
    }
    if (typeof response?.guid !== 'string' || !response.guid.trim()) throw unknown('平台接受后缺少原待办标识，请核对原回执。');
    const receipt = { guid: response.guid, objectId: sourceObjectId(target, response.guid), sourceTarget: target, sourceId: target.sourceId,
      sourceName: params.sourceName, permissionEvidence: target.permission ?? null, channel: target.platform, kind, effect: params.effect ?? null, platformAccepted: true,
      ...(proof ? { settledBy: proof.by, ...evidence } : {}),
      url: response.raw?.task?.url ?? params.before?.locator.url ?? null,
      acceptedAt: (await this.deps.repos().operations.get(id))?.receipt?._externalAcceptedAt ?? null };
    const before = params.before as ObservedSourceItem | null;
    const observed: ObservedSourceItem = { nativeId: response.guid, locator: { guid: response.guid, resourceId: target.resource.id, url: receipt.url },
      body: { ...before?.body, summary: params.summary ?? before?.body.summary ?? '', status: kind === 'cancel' && target.platform === 'feishu' ? 'canceled' : before?.body.status ?? 'unknown',
        ...(params.due ?? {}), assignees: before?.body.assignees ?? [], verification: 'pending' },
      roles: before?.roles ?? { complete: false, values: [], unknown: ['responsible', 'following', 'creator', 'assigned'], reason: '创建已接收，负责人需原平台读回核验' },
      capabilities: before?.capabilities ?? {}, active: !(kind === 'cancel' && target.platform === 'feishu') };
    await this.deps.repos().sourceProjection.recordReceipt(id, target, observed);
    await this.deps.repos().operations.update(id, { status: 'succeeded', receipt });
    return receipt;
  }

  private readbackDifferences(params: Record<string, any>, observed: ObservedSourceItem) {
    const kind = params.kind;
    const differences: string[] = [];
    if (params.summary !== undefined && params.summary !== observed.body.summary) differences.push('标题与请求不符');
    if (params.description !== undefined && params.description !== observed.body.description) differences.push('描述与请求不符');
    if (params.due && JSON.stringify(canonical(params.due)) !== JSON.stringify(canonical({ dueAt: observed.body.dueAt, dueDate: observed.body.dueDate, dueHasTime: observed.body.dueHasTime }))) differences.push('截止时间或精度与请求不符');
    if (params.assigneeIds?.some((expected: string) => !(observed.body.assignees as TodoPerson[] ?? []).some(person => person.id === expected && activeTodoPerson(person)))) differences.push('请求的负责人未在原对象中落实，请沿该对象补齐分派');
    if (kind === 'complete' && (params.effect === 'whole' ? observed.body.status !== 'completed' : !['finished', 'completed'].includes(String(observed.body.ownerStatus)))) differences.push('所选完成范围尚未在原平台读回确认');
    if (kind === 'cancel' && (params.effect === 'whole' ? observed.body.status !== 'canceled' : observed.body.ownerStatus !== 'removed')) differences.push('删除或退出影响尚未在原平台读回确认');
    if (params.versionCheck) {
      const issue = todoReadbackIssue(params.sourceTarget, params, observed);
      if (issue) differences.push(issue);
    }
    return differences;
  }

  private async readOriginal(target: SourceTarget, guid: string, checkConnection: boolean) {
    await this.deps.registry.verify(target, 'read');
    if (checkConnection && (await this.deps.repos().sources.evidence(target.sourceId))?.connection_hash !== target.connectionHash) {
      throw new Error('原待办连接已变化，请核对原回执。');
    }
    return this.deps.reader.object(target, guid);
  }

  private async reported(row: ActionOperationRow, receipt: Record<string, any>, previous: boolean, mode: 'write' | 'recheck' = 'write'): Promise<unknown> {
    const { id, params } = row, kind = params.kind as TodoMutation, target = params.sourceTarget as SourceTarget;
    let verification: Record<string, unknown>, actual: Record<string, unknown> = {};
    if (kind === 'cancel' && target.platform === 'feishu') {
      verification = { state: 'verified', message: '飞书删除接口已确认整项删除；不是完成或退出' };
      actual.status = 'canceled';
      const local = await this.deps.repos().tasks.byGuid(receipt.guid);
      if (local && await this.deps.todos.localObjectId(local) === sourceObjectId(target, receipt.guid)) {
        await this.deps.notify(receipt.guid, null, mode);
        await this.deps.repos().tasks.save({ ...local, status: 'canceled', last_synced_at: new Date() });
      }
    } else try {
      const observed = await this.readOriginal(target, receipt.guid, !!params.versionCheck);
      const observedAt = new Date();
      await this.deps.repos().sourceProjection.observe(target, { query, items: [observed], observedAt, state: 'partial', reason: '仅核验本次待办变更，完整来源范围待查询' });
      actual = observed.body;
      const differences = this.readbackDifferences(params, observed);
      if (params.versionCheck) {
        const observation = todoObservation(target, observed, observedAt);
        if (receipt.todoReadback) {
          if (receipt.todoReadback.version !== observation.version) differences.push('原待办与首次核验版本不一致');
        } else if (previous && mode === 'write') {
          differences.push('原回执缺少首次核验，不能以本次读回替代');
        } else if (!differences.length) {
          const saved = await this.deps.repos().operations.recordObservation(id, receipt, observation, 'todoReadback');
          if (!saved) throw new Error('待办核验依据未能保存。');
          receipt = saved.receipt;
        }
      }
      await this.mirror(row.work_item_id, id, target, observed, params, mode);
      verification = { state: differences.length ? 'mismatch' : 'verified', differences, message: differences.length ? differences.join('；') : '已读回原待办并核验负责人、截止和业务状态' };
    } catch (error) { verification = { state: 'pending', message: `平台已接收，原对象核验尚未完成：${(error as Error).message}` }; }
    const platform = target.platform === 'feishu' ? '飞书' : '企微';
    const outcome = kind === 'create' ? '已创建' : kind === 'complete' && actual.status === 'completed' ? '整项已完成'
      : kind === 'complete' && ['finished', 'completed'].includes(String(actual.ownerStatus)) ? '本人份额已完成，整项仍未完成'
      : kind === 'cancel' && actual.status === 'canceled' ? '整项已删除' : kind === 'cancel' && actual.ownerStatus === 'removed' ? '本人已退出，其他人的工作保留'
      : `${{ update: '修改', complete: '完成', cancel: '取消', assign: '分派' }[kind]}已被平台接收`;
    return { operationId: id, reused: !!previous, ...receipt, ...actual, verification,
      message: `${previous ? '沿用原回执，未重复写入。' : ''}${platform}待办${outcome}；${String(verification.message)}。${target.platform === 'wecom' && (params.due?.dueAt || params.due?.dueDate) ? '企微截止时间可能触发平台默认提醒，24私助未另建日程或提醒。' : ''}${kind === 'create' ? '记录待办不代表业务已经完成。' : ''}` };
  }

  private async invoke(id: string, kind: TodoMutation, target: SourceTarget, params: Record<string, any>): Promise<{ guid: string; raw: any }> {
    if (target.platform === 'feishu') {
      const value = params.values, body: Record<string, any> = {};
      if (value.summary !== undefined) body.summary = value.summary;
      if (value.description !== undefined) body.description = value.description;
      if (value.due?.dueAt || value.due?.dueDate) body.due = { timestamp: String(new Date(value.due.dueAt ?? value.due.dueDate).getTime()), is_all_day: !value.due.dueHasTime };
      let args: string[];
      if (kind === 'create') args = ['task', 'tasks', 'create', '--as', 'user', '--user-id-type', 'open_id', '--data', JSON.stringify({ ...body,
        client_token: hash(id), members: value.assigneeIds.map((person: string) => ({ id: person, type: 'user', role: 'assignee' })),
        ...(target.resource.kind === 'tasklist' ? { tasklists: [{ tasklist_guid: target.resource.id }] } : {}) })];
      else if (kind === 'cancel') args = ['task', 'tasks', 'delete', '--as', 'user', '--task-guid', params.guid];
      else if (kind === 'assign') args = ['task', 'members', 'add', '--as', 'user', '--task-guid', params.guid, '--user-id-type', 'open_id', '--data', JSON.stringify({ client_token: hash(id), members: value.assigneeIds.map((person: string) => ({ id: person, type: 'user', role: 'assignee' })) })];
      else {
        if (kind === 'complete') body.completed_at = String(Date.now());
        const updateFields = Object.keys(body);
        if (Object.hasOwn(value, 'due') && !updateFields.includes('due')) updateFields.push('due');
        if (!updateFields.length) return { guid: params.guid, raw: { localPlanningOnly: true } };
        args = ['task', 'tasks', 'patch', '--as', 'user', '--task-guid', params.guid, '--user-id-type', 'open_id', '--data', JSON.stringify({ task: body, update_fields: updateFields })];
      }
      const { data } = await this.deps.lark(args);
      const guid = kind === 'create' ? data?.task?.guid : params.guid;
      if (params.versionCheck && (data?.success === false || data?.task?.guid !== guid
        || (kind === 'create' && data?.task?.client_token && data.task.client_token !== hash(id)))) throw unknown('飞书回执与本次待办操作不符。');
      if (typeof guid !== 'string' || !guid) throw unknown('飞书回执缺少真实待办 GUID。');
      return { guid, raw: data };
    }
    const value = params.values, body: Record<string, any> = kind === 'create' ? {} : { todo_id: params.guid };
    if (value.summary !== undefined) body.title = value.summary;
    if (value.description !== undefined) body.description = value.description;
    if (value.due?.dueAt || value.due?.dueDate) body.deadline = { type: value.due.dueHasTime ? 'datetime' : 'date', value: value.due.dueHasTime ? wecomWallTime(new Date(value.due.dueAt), params.timeZone) : value.due.dueDate };
    if (kind === 'create') body.follower_ids = value.assigneeIds;
    if (kind === 'assign') body.followers = [...new Set([...(params.before.body.native?.followers ?? []).map((person: any) => person.userid), ...value.assigneeIds])].map(userid => ({ userid }));
    if (kind === 'complete') body.finished_all = params.effect === 'whole';
    if (kind === 'update' && Object.keys(body).length === 1) return { guid: params.guid, raw: { localPlanningOnly: true } };
    const command = kind === 'cancel' ? 'delete' : kind === 'complete' ? 'finish' : kind === 'assign' ? 'update' : kind;
    const { data } = await this.deps.wecom(['todo', command, '--items', JSON.stringify([body])]);
    const result = Array.isArray(data?.items) && data.items.length === 1 ? data.items[0] : null;
    if (result?.success === false) throw Object.assign(new Error(result.errmsg || '企微明确拒绝待办操作。'), { outcome: 'failed' });
    if (result?.success !== true || typeof result.todo_id !== 'string' || !result.todo_id || (kind !== 'create' && result.todo_id !== params.guid)) throw unknown('企微待办回执缺少匹配标识或成功标志。');
    return { guid: result.todo_id, raw: result };
  }

  private async mirror(workItemId: string | null, id: string, target: SourceTarget, observed: ObservedSourceItem, params: Record<string, any>, mode: 'write' | 'recheck'): Promise<void> {
    const repo = this.deps.repos(), prior = await repo.tasks.byGuid(observed.nativeId);
    if (prior && await this.deps.todos.localObjectId(prior) !== sourceObjectId(target, observed.nativeId)) throw new Error('本地旧待办 GUID 与当前身份对象冲突，已保留原关联；原平台已接收的变更不会重发。');
    const row = { id: prior?.id ?? id, work_item_id: prior?.work_item_id ?? (params.kind === 'create' ? workItemId : null),
      task_guid: observed.nativeId, url: typeof observed.locator.url === 'string' ? observed.locator.url : null,
      summary: String(observed.body.summary), due_at: observed.body.dueAt || observed.body.dueDate ? new Date(String(observed.body.dueAt ?? observed.body.dueDate)) : null,
      due_has_time: observed.body.dueHasTime === true, planned_at: params.values.plannedAt === undefined ? prior?.planned_at ?? null : params.values.plannedAt === null ? null : new Date(params.values.plannedAt),
      estimate_minutes: params.values.estimateMinutes === undefined ? prior?.estimate_minutes ?? null : params.values.estimateMinutes,
      status: String(observed.body.status), last_synced_at: new Date(), external_updated_at: new Date(), channel: target.platform };
    if (prior && (mode === 'recheck' || taskFingerprint(prior) !== taskFingerprint(row) || prior.status !== row.status)) {
      await this.deps.notify(observed.nativeId, row.status === 'open' ? taskFingerprint(row) : null, mode);
    }
    const saved = await repo.tasks.save(row);
    if (params.projectId) await repo.projects.link(params.projectId, saved.id);
  }
}

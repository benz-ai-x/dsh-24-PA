import { isCandidateOperation, type ExternalOperations } from './external-operations.js';
import { hasExternalResult } from './operation-state.js';
import type { ActionOperationRepo, ActionOperationRow, DataChannel, TaskRepo, TaskRow, WorkItemRow } from './repo.js';
import type { WorkerActionHandler } from './roles.js';
import type { SourceTodoWrites } from './source-todo-writes.js';
import { hash, isoDate, text } from './util.js';

/** The creation marker is not an owner edit. Date-only legacy keys stay stable; time precision is part of the identity. */
export function taskFingerprint(task: { task_guid: string; summary: string; due_at: Date | null; due_has_time?: boolean }): string {
  return hash(`${task.task_guid}\n${task.summary.replace(/^\[24PA\] /, '')}\n${isoDate(task.due_at) ?? ''}${task.due_at && task.due_has_time ? '\ntime' : ''}`);
}

/** Publish a complete observation only after dependent sources are invalidated.
 * Local planning fields and the original platform ownership are preserved. */
export async function saveTaskObservation(task: TaskRow,
  observed: Pick<TaskRow, 'summary' | 'status' | 'due_at' | 'due_has_time'>,
  repo: TaskRepo,
  notify: (sourceType: 'task', sourceId: string, fingerprint: string | null) => Promise<void>,
): Promise<TaskRow> {
  const next = { ...task, ...observed, summary: observed.summary.replace(/^\[24PA\] /, '') };
  if (task.status !== next.status || taskFingerprint(task) !== taskFingerprint(next) || task.due_has_time !== next.due_has_time) {
    await notify('task', task.task_guid, next.status === 'open' ? taskFingerprint(next) : null);
  }
  return repo.save({ ...next, last_synced_at: new Date(), external_updated_at: new Date() });
}

/** Preserve old keys for requests without local planning fields. Omitted,
 * explicit null and concrete values represent different owner instructions. */
export function taskPlanKey(args: Record<string, unknown>): string {
  if (args.plannedAt === undefined && args.estimateMinutes === undefined) return '';
  return `\nplan:${JSON.stringify({
    plannedAt: args.plannedAt === undefined ? 'unchanged' : args.plannedAt === null ? null : new Date(String(args.plannedAt)).toISOString(),
    estimateMinutes: args.estimateMinutes === undefined ? 'unchanged' : args.estimateMinutes === null ? null : Math.round(Number(args.estimateMinutes)),
  })}`;
}

interface TaskAdapter {
  resume(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown>;
  refresh(task: TaskRow): Promise<TaskRow | null>;
}

function unverifiedOperation() {
  return Object.assign(new Error('已有旧待办操作，请先核对原回执和来源；不能按当前默认重建。'), { outcome: 'unknown' });
}

/** New requests use registered sources. Only a recorded operation can select
 * a legacy adapter, and only its original channel may resume it. */
export class TaskLifecycle {
  constructor(private readonly deps: {
    operations(): Pick<ActionOperationRepo, 'get' | 'todoWritesForWork'>;
    external: Pick<ExternalOperations, 'candidateCreation'>;
    sources: Pick<SourceTodoWrites, 'write'>;
    gate<T>(key: string, work: () => Promise<T>): Promise<T>;
    adapters: Record<DataChannel, TaskAdapter>;
  }) {}

  async create(item: WorkItemRow, args: Record<string, unknown>, guard?: Parameters<WorkerActionHandler>[3]): Promise<unknown> {
    const id = String(args._operationId ?? '');
    if (isCandidateOperation(id)) {
      const previous = await this.deps.operations().get(id);
      if (previous && previous.params.sourceContract !== 1) {
        return this.deps.gate(`candidate:${id}`, async () => {
          const original = await this.deps.external.candidateCreation(id, 'task', args);
          if (!original) throw unverifiedOperation();
          return this.deps.adapters[original.channel].resume(item, original.args);
        });
      }
    } else if (!id) {
      // Ordinary pre-Manticore creates used a channel-specific key. Looking
      // up today's default first could create a second remote object.
      const old = (await this.deps.operations().todoWritesForWork(item.id)).filter(row => row.params.sourceContract !== 1
        && ['task.create', 'wecom_todo.create'].includes(row.action) && row.params.summary === text(args.summary, 500));
      if (old.length > 1) throw unverifiedOperation();
      if (old[0]) return this.recover(item, args, old[0]);
    }
    return this.deps.sources.write(item, 'create', args, guard);
  }

  private async recover(item: WorkItemRow, args: Record<string, unknown>, row: ActionOperationRow): Promise<unknown> {
    if (String(row.params.due ?? '') !== String(args.due ?? '')) throw unverifiedOperation();
    const channel = row.action === 'task.create' ? 'feishu' : 'wecom';
    if (row.status === 'succeeded' && typeof row.receipt?.guid === 'string') {
      return { operationId: row.id, reused: true, ...row.receipt, channel,
        verification: { state: 'pending', message: '旧回执缺少来源与负责人核验，请在登记来源中核对原对象。' } };
    }
    if (!hasExternalResult(row) || (channel === 'feishu' && typeof row.params.tasklistId !== 'string')) throw unverifiedOperation();
    return this.deps.adapters[channel].resume(item, { ...args, _operationId: row.id, summary: row.params.summary, due: row.params.due,
      _tasklistId: row.params.tasklistId, timeZone: row.params.timeZone, _instruction: row.params.instruction });
  }

  refresh(task: TaskRow): Promise<TaskRow | null> {
    return this.deps.adapters[task.channel].refresh(task);
  }
}

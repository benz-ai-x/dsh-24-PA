import { sourceIdentityKey } from './source-config.js';
import { mayReadBusinessSource, recordBusinessSource, unverifiedBusinessRead } from './business-read-scope.js';
import { visibleSources } from './ontology-sources.js';
import type { Repos, TaskRow } from './repo.js';
import type { SourceMembershipRow } from './repo/source-projection.js';
import type { SourceRegistry, SourceTarget } from './source-registry.js';
import type { SourceTodo } from './source-todo.js';
import { todoObservation } from './source-todo-version.js';
import { taskFingerprint } from './task-lifecycle.js';
import { isoDate } from './util.js';

interface ProjectTaskContext {
  repos: Repos<'operations' | 'projects' | 'sourceProjection'>;
  registry: SourceRegistry;
  todos: Pick<SourceTodo, 'localReference' | 'roles' | 'recordLocalReadScope'>;
}

export function readableProjectTarget(registry: SourceRegistry, target: SourceTarget, sources: Awaited<ReturnType<typeof visibleSources>>) {
  if (!target.resource || !target.identity || sourceIdentityKey(target.identity) !== target.identityKey
    || !registry.isOriginalConnection(target) || !mayReadBusinessSource(target.sourceId, target)) return;
  return sources.find(row => row.domain === 'todo' && row.id === target.sourceId && row.platform === target.platform
    && row.identityKey === target.identityKey && row.revision === target.registrationRevision && row.scopeHash === target.scopeHash
    && row.resource.kind === target.resource.kind && row.resource.id === target.resource.id);
}

// A reminder check can update the legacy task mirror independently of the
// original list. A newer conflicting mirror requires a fresh scoped read.
export function projectObservation(task: TaskRow, target: SourceTarget, row: SourceMembershipRow) {
  if (!row.active || row.domain !== 'todo' || row.platform !== target.platform || row.identity_key !== target.identityKey
    || row.native_id !== task.task_guid || row.source_id !== target.sourceId || row.registration_revision !== target.registrationRevision
    || row.scope_hash !== target.scopeHash || row.locator_id !== row.object_id) return;
  try {
    const proof = todoObservation(target, { ...row, nativeId: row.native_id }, row.observed_at);
    if (proof.objectId !== row.object_id || !['open', 'completed'].includes(proof.status)) return;
    const due = proof.dueAt ?? proof.dueDate;
    const checked: TaskRow = { ...task, status: proof.status, summary: String(row.body.summary),
      due_at: due ? new Date(due) : null, due_has_time: proof.dueHasTime, last_synced_at: row.observed_at };
    if (checked.due_at && !Number.isFinite(checked.due_at.getTime())) return;
    if (task.last_synced_at && task.last_synced_at >= row.observed_at
      && (task.status !== checked.status || taskFingerprint(task) !== taskFingerprint(checked))) return;
    return checked;
  } catch { return; } // A pending receipt or a partial list entry has no verified object version.
}

/** Resolve the original write and its exact location. An object ID alone
 * cannot prove which registration the project adopted, even for the same account. */
async function checkedTasks({ repos, registry, todos }: ProjectTaskContext, tasks: TaskRow[]) {
  const result = new Map<string, { task: TaskRow; objectId: string; sourceId: string }>();
  if (!tasks.length) return result;
  const refs = await Promise.all(tasks.map(async task => ({ task, ref: await todos.localReference(task) })));
  const initial = await visibleSources(registry);
  const locations = new Map<string, Map<string, SourceMembershipRow>>();
  for (const { ref } of refs) {
    const target = ref?.target;
    if (!target || locations.has(target.sourceId) || !readableProjectTarget(registry, target, initial)) continue;
    const { items, observation } = await repos.sourceProjection.cached(target, { from: null, to: null });
    locations.set(target.sourceId, new Map(!observation || observation.state === 'failed' ? [] : items.map(row => [row.object_id, row])));
  }
  const relations = initial.some(source => source.domain === 'todo' && source.filter === 'assigned')
    ? await repos.operations.todoRelations() : [];
  // Revocation while reading a second list also applies to the first list.
  const sources = await visibleSources(registry);
  for (const { task, ref } of refs) {
    const target = ref?.target;
    if (!ref || !target) continue;
    const source = readableProjectTarget(registry, target, sources);
    if (!source) continue;
    const row = locations.get(source.id)?.get(ref.objectId);
    if (!row) continue;
    const checked = projectObservation(task, target, row);
    if (!checked) continue;
    if (source.filter !== 'all') {
      const roles = todos.roles(row, relations, target);
      if (!roles.values.includes(source.filter) || roles.unknown?.includes(source.filter)) continue;
    }
    recordBusinessSource(target);
    result.set(task.id, { task: checked, objectId: ref.objectId, sourceId: source.id });
  }
  if (result.size !== tasks.length) unverifiedBusinessRead();
  return result;
}

export async function readProjectTasks(context: ProjectTaskContext, projectId: string) {
  const linked = await context.repos.projects.tasksOf(projectId);
  const checked = await checkedTasks(context, linked);
  const tasks = [...checked.values()].map(({ task, objectId, sourceId }) => ({
    objectId, sourceId, guid: task.task_guid, channel: task.channel, status: task.status, summary: task.summary,
    dueAt: isoDate(task.due_at), plannedAt: isoDate(task.planned_at), estimateMinutes: task.estimate_minutes,
    checkedAt: task.last_synced_at!.toISOString(),
  }));
  const missing = !tasks.length || tasks.length !== linked.length
    ? ['可核验的项目待办范围有限。请核对原来源、角色与待办状态，不能据此判断项目已完成。'] : [];
  return { tasks, missing, cached: true };
}

/** Today's project counts and its due/completed lists must use the same
 * observations. Preserve the existing read policy for unrelated tasks. */
export async function readDigestTasks(context: ProjectTaskContext, tasks: TaskRow[]) {
  const linked = await context.repos.projects.linkedTaskIds();
  const checked = await checkedTasks(context, tasks.filter(task => linked.has(task.id)));
  const visible = tasks.flatMap(task => linked.has(task.id) ? checked.get(task.id)?.task ?? [] : task);
  return context.todos.recordLocalReadScope(visible);
}

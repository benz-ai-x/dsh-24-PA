import { sourceObjectId } from './source-config.js';
import type { ObservedSourceItem } from './repo/source-projection.js';
import type { SourceTarget } from './source-registry.js';
import { activeTodoPerson, type TodoPerson } from './source-todo-reader.js';
import { jsonFingerprint } from './util.js';

export interface TodoObservation {
  version: string;
  guid: string;
  objectId: string;
  observedAt: string;
  dueAt: string | null;
  dueDate: string | null;
  dueHasTime: boolean;
  status: string;
  ownerStatus: string | null;
  assignees: TodoPerson[];
}

// Compare native responsibilities, not names, query roles, page order or temporary links.
// Completing one's own share can change the aggregate but not a colleague's share.
function facts({ active, body, locator }: ObservedSourceItem, completing?: 'whole' | 'self', owner?: string) {
  const retain = (id: string) => !completing || (completing === 'self' && id !== owner);
  const people = (rows: TodoPerson[]) => rows.map(row => jsonFingerprint([row.id, retain(row.id) ? row.state : null])).sort();
  const native = body.native as { completedAt?: string; assigneeRelated?: { id: string; completed_at: string }[] };
  const completions = native.assigneeRelated?.filter(row => retain(row.id))
    .map(row => jsonFingerprint([row.id, row.completed_at])).sort() ?? [];
  return [
    active, body.summary, body.description, locator.contentHash, locator.listsHash, body.mode,
    (body.creator as TodoPerson | null)?.id, people(body.assignees as TodoPerson[]), people(body.followers as TodoPerson[]),
    Array.isArray(body.reminder) ? body.reminder.map(jsonFingerprint).sort() : body.reminder,
    completions, completing ? null : [body.status, body.ownerStatus, native.completedAt],
  ];
}

const deadline = (body: ObservedSourceItem['body']) => ({
  dueAt: body.dueAt as string | null, dueDate: body.dueDate as string | null, dueHasTime: body.dueHasTime === true,
});

/** A verified original object in one registered location. A receipt projection
 * or a list summary after a failed detail read is not a native version. */
export function todoObservation(target: SourceTarget, item: ObservedSourceItem, observedAt = new Date()): TodoObservation {
  const { nativeId: guid, locator, body, roles } = item;
  if (!guid || guid !== locator.guid || locator.resourceId !== target.resource.id || body.verification === 'pending'
    || item.capabilities.detail === 'unverified' || roles.unknown?.includes('responsible') || !body.native
    || !Array.isArray(body.assignees) || !Array.isArray(body.followers) || typeof body.summary !== 'string'
    || typeof body.dueHasTime !== 'boolean' || typeof body.status !== 'string') {
    throw new Error('原待办、清单或负责人信息不完整，请重新核验原对象。');
  }
  const objectId = sourceObjectId(target, guid);
  const version = jsonFingerprint([objectId, target.sourceId, target.registrationRevision, target.scopeHash,
    target.connectionHash, target.resource, locator.nativeRevision, facts(item), deadline(body)]);
  return { guid, objectId, version, observedAt: observedAt.toISOString(), ...deadline(body),
    assignees: (body.assignees as TodoPerson[]).filter(activeTodoPerson),
    status: body.status, ownerStatus: typeof body.ownerStatus === 'string' ? body.ownerStatus : null };
}

/** Compare the fields which this particular grant did not authorize changing. */
export function todoReadbackIssue(target: SourceTarget, params: Record<string, any>, after: ObservedSourceItem): string | null {
  if (!after.active) return '原待办已失效';
  if (params.kind === 'create') {
    const assignees = after.body.assignees as TodoPerson[];
    return after.body.status === 'open' && assignees.length === 1 && assignees[0]?.id === target.identity.ownerId
      && after.roles.values.includes('responsible') ? null : '新建待办的状态或负责人不符';
  }
  const before: ObservedSourceItem = params.before;
  const completing = params.kind === 'complete' ? params.effect : undefined;
  if (completing === 'self' && target.platform === 'wecom' && after.body.status === 'completed'
    && (before.body.assignees as TodoPerson[]).some(p => p.id !== target.identity.ownerId && p.state === 'accept')) {
    return '请求仅完成本人份额，原平台却显示整项完成，请核对其他负责人的状态';
  }
  const preserved = (item: ObservedSourceItem) => jsonFingerprint([
    facts(item, completing, target.identity.ownerId), completing ? deadline(item.body) : null,
  ]);
  return before.nativeId === after.nativeId && preserved(before) === preserved(after) ? null
    : '原待办在本次操作范围之外的内容、成员、状态、提醒或截止发生变化';
}

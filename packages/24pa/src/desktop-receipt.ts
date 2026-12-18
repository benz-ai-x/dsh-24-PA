import { isDeepStrictEqual } from 'node:util';
import { desktopArgs, desktopOperationId, desktopProof, isDesktopWork } from './desktop-work.js';
import type { ActionOperationRow, WorkItemRow } from './repo.js';
import { SourceCalendarWrites } from './source-calendar-writes.js';
import { SourceTodoWrites } from './source-todo-writes.js';
import { frozenTarget } from './source-write-proof.js';
import { jsonFingerprint } from './util.js';

/** The recorded approval fixes the write even after the desk is edited. */
export function desktopReceiptCheck(item: WorkItemRow) {
  if (!isDesktopWork(item.id)) return;
  const proof = desktopProof(item);
  if (!proof) return null;
  const args = desktopArgs(proof), aliases = new Map<string, string>();
  return (op: ActionOperationRow) => op.id === desktopOperationId(item.id) && op.work_item_id === item.id &&
    op.params.kind === 'create' && isDeepStrictEqual(frozenTarget(op), proof.target) &&
    op.params.requestHash === jsonFingerprint(op.params.request) &&
    (proof.target.domain === 'calendar' ? SourceCalendarWrites.matchesFrozenRequest(op.params, args)
      : SourceTodoWrites.matchesFrozenRequest(op.params, args, aliases));
}

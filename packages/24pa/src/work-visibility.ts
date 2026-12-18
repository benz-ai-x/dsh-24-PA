import { isPlanReadWork } from './accepted-plan-result.js';
import type { Repos, WorkItemRow } from './repo.js';
import type { OutboxRow } from './repo/outbox.js';
import { PLAN_READ_TITLE, CALENDAR_READ_TITLE, RESERVED_WORK_TITLE, restrictionKind, type ReadableSourcePin, type WorkRestriction } from './repo/run-history.js';
import { runControlSummary } from './run-control.js';

type WorkReadRepos = Repos<'workMandates' | 'runHistory'>;
type WorkerDetail = Awaited<ReturnType<Repos['workerRuns']['detail']>>;
export function hasCalendarReturn(repos: Repos<'outbox'>, item: WorkItemRow) {
  return item.origin === 'local' && item.role === 'calendar' && repos.outbox.hasCalendarResult(item.id);
}
const restrictedCopy = {
  [PLAN_READ_TITLE]: { progress: '请在原交办中重新核对采纳项及依据。' },
  [CALENDAR_READ_TITLE]: { progress: '日程已读，内容只回传到原会话。' },
  [RESERVED_WORK_TITLE]: { progress: '当前权限或原依据无法核实。原内容已隐藏。' },
} as const;

function restrictedMetadata(title: WorkRestriction, item: WorkItemRow, current = item) {
  // Identity and current authorization are never overwritten by a saved
  // pre-revocation control receipt.
  const { id, role, status, origin, revision, active_worker_run_id, execution_mode, acceptance_required,
    acceptance_status, created_at, updated_at } = item;
  const { mandate_id, mandate_state } = current;
  return { id, role, status, origin, revision, active_worker_run_id, execution_mode, acceptance_required,
    acceptance_status, mandate_id, mandate_state, created_at, updated_at, title, delivery: origin, restriction: restrictionKind[title],
    progress: restrictedCopy[title].progress, result: null };
}

export interface WorkProtection {
  kind: 'plan' | 'calendar' | 'revoked';
  project(item: WorkItemRow): ReturnType<typeof restrictedMetadata>;
}

export async function workVisibility(repos: WorkReadRepos, work: WorkItemRow, visible?: readonly ReadableSourcePin[], hiddenMaterials?: readonly string[]): Promise<WorkProtection | null> {
  const title = (await repos.runHistory.restrictions([work.id], { visible, hiddenMaterials })).get(work.id)
    ?? (await isPlanReadWork(repos, work) ? PLAN_READ_TITLE : undefined);
  return title ? { kind: restrictionKind[title], project: item => restrictedMetadata(title, item, work) } : null;
}

export async function projectWorkList(repos: WorkReadRepos, work: WorkItemRow[], visible?: readonly ReadableSourcePin[], hiddenMaterials?: readonly string[]) {
  const restricted = await repos.runHistory.restrictions(work.map(item => item.id), { visible, hiddenMaterials });
  return Promise.all(work.map(async item => {
    const title = restricted.get(item.id) ?? (await isPlanReadWork(repos, item) ? PLAN_READ_TITLE : undefined);
    return title ? restrictedMetadata(title, item) : item;
  }));
}

export async function projectOutboxList(repos: WorkReadRepos & Repos<'workItems'>, rows: OutboxRow[], visible?: readonly ReadableSourcePin[], hiddenMaterials?: readonly string[]) {
  const byKey = (row: OutboxRow) => row.association?.workItemId ?? /^workitem:([^:]+):result:/.exec(row.dedup_key)?.[1];
  const ids = rows.flatMap(row => {
    const id = byKey(row);
    return id ? [id] : [];
  });
  const restricted = await repos.runHistory.restrictions(ids, { visible, hiddenMaterials });
  return Promise.all(rows.map(async row => {
    const id = byKey(row);
    let title = row.association?.calendarCallId ? CALENDAR_READ_TITLE : row.association?.acceptedPlanCheck ? PLAN_READ_TITLE : id ? restricted.get(id) : undefined;
    if (!title && id) {
      const item = await repos.workItems.get(id);
      if (item && await isPlanReadWork(repos, item)) title = PLAN_READ_TITLE;
    }
    if (!title) return row;
    const { channel, kind, status, created_at } = row;
    return { id: row.id, channel, kind, status, created_at, content: { text: restrictedCopy[title].progress } };
  }));
}

export function projectControlResult(protection: WorkProtection | null, current: WorkItemRow, operation: string, result: unknown) {
  const saved = result as { work?: WorkItemRow; workId?: string };
  if (!protection) return result as object;
  return operation === 'new-goal' ? { workId: saved?.workId } : { work: protection.project(saved?.work ?? current) };
}

export function workerRunView(work: WorkItemRow, detail: WorkerDetail, workspaceBinding: string, protection: WorkProtection | null) {
  if (!protection) return { ...detail, work, execution: detail.control ? runControlSummary(detail.control.state) : null, workspaceBinding };
  const { id, work_item_id, source, status, created_at, updated_at } = detail.run;
  const metadata = protection.project(work);
  return { work: metadata, run: { id, work_item_id, source, status, created_at, updated_at, restriction: protection.kind, progress: metadata.progress },
    calls: detail.calls.map(({ id, tool, status, result }) => ({ id, tool, status,
      ...((result as { dispatch?: string } | null)?.dispatch === 'denied' && { result: { dispatch: 'denied' } }) })),
    inputs: detail.inputs.map(({ execution_id, status }) => ({ execution_id, status })),
    deliveries: detail.deliveries.map(({ id, channel, kind, status, fingerprint }) => ({ id, channel, kind, status, fingerprint, target: channel })),
    fingerprint: detail.fingerprint, reviewed: detail.reviewed, reviews: [], operations: [], workspaceBinding };
}

// Runtime still needs the one-purpose views where access is checked by the
// original-session control logic. Each view uses the same field allowlist.
export const planReadMetadata = (item: WorkItemRow) => restrictedMetadata(PLAN_READ_TITLE, item);
export const calendarReadMetadata = (item: WorkItemRow) => restrictedMetadata(CALENDAR_READ_TITLE, item);

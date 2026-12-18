import { planRead } from './work-mandate.js';
import { calendarResultFor } from './outbox.js';
import { SKILL_RESULT_MATCH, SKILL_RESULT_STATUS } from './plan-result.js';
import type { PaDb } from '../db.js';
import { legacyDeliveryStatus, legacyExecutionStatus } from './legacy-plan-history.js';

export const PLAN_READ_TITLE = '核对采纳计划';
export const CALENDAR_READ_TITLE = '日程查询';
export const RESERVED_WORK_TITLE = '受限助理交办';

export type WorkRestriction = typeof PLAN_READ_TITLE | typeof CALENDAR_READ_TITLE | typeof RESERVED_WORK_TITLE;
export const restrictionKind = { [PLAN_READ_TITLE]: 'plan', [CALENDAR_READ_TITLE]: 'calendar', [RESERVED_WORK_TITLE]: 'revoked' } as const;
export interface ReadableSourcePin { id: string; revision: number; scopeHash: string; identityKey: string }
export interface WorkReadBoundary {
  visible?: readonly ReadableSourcePin[];
  hiddenMaterials?: readonly string[];
}

function excludedTarget(value: string, boundary?: string) {
  return `not exists (select 1 from pa24.source_registration source
    where source.id = ${value}->>'sourceId' and source.removed = false and source.registration->>'enabled' = true
      and source.revision = ${value}->>'registrationRevision' and source.scope_hash = ${value}->>'scopeHash'
      and (${value}->>'identityKey' is null or source.identity_key = ${value}->>'identityKey')
      and (${value}->>'connectionHash' is null or exists (select 1 from pa24.source_evidence proof
        where proof.source_id = source.id and proof.registration_revision = source.revision and proof.scope_hash = source.scope_hash
          and proof.connection_hash = ${value}->>'connectionHash'))
      ${boundary ? `and (${boundary}->'visible' is null or exists (select 1 from json_each(${boundary}, '$.visible') v
        where v.value->>'id' = source.id and v.value->>'revision' = source.revision
          and v.value->>'scopeHash' = source.scope_hash and v.value->>'identityKey' = source.identity_key))` : ''})`;
}

// A work may contain a denied host-send receipt even if no outbox row was
// ever queued. Preserve that boundary for search, export and older runs.
function restrictedWork(workId: 'r.id' | 'r.work_item_id', boundary?: string) {
  const deniedCalendar = `exists (select 1 from pa24.worker_run wr
    where wr.work_item_id = ${workId}
      and exists (select 1 from pa24.worker_run_call c where c.run_id = wr.id and json_type(c.result, '$.calendarRead') = 'object')
      and exists (select 1 from pa24.worker_run_call d where d.run_id = wr.id and d.tool = 'send_message' and d.result->>'dispatch' = 'denied'))`;
  const protectedGrant = `exists (select 1 from pa24.work_item w left join pa24.work_mandate m on m.work_item_id = w.id
    where w.id = ${workId} and (w.mandate_state = 'revoked'
      or ((w.mandate_id is not null or w.decision_id is not null) and (
        w.mandate_state is not 'active' or m.id is null or m.id is not w.mandate_id or m.decision_id is not w.decision_id
        or coalesce(m.snapshot->>'workItemId', '') <> w.id or coalesce(m.snapshot->>'id', '') <> m.id
        or json_type(m.snapshot, '$.capabilities') is not 'array'
        or exists (select 1 from json_each(m.snapshot, '$.capabilities') cap, json_each(cap.value, '$.targets') target
          where ${excludedTarget('target.value', boundary)})))))`;
  const protectedPlan = `exists (select 1 from pa24.skill_run sr, json_each(sr.read_scope, '$.targets') target
    where sr.work_item_id = ${workId} and sr.plan_id is not null and ${excludedTarget('target.value', boundary)})`;
  const protectedMaterial = boundary && `exists (select 1 from pa24.work_item owner
    join json_each(${boundary}, '$.hiddenMaterials') material on material.value =
      (case when json_valid(owner.instruction) then owner.instruction->>'noteId' end)
    where owner.id = ${workId} and owner.id like 'pa24-material-%')`;
  return `case when ${planRead(workId)} then '${PLAN_READ_TITLE}'
    when ${calendarResultFor(workId)} or ${deniedCalendar} then '${CALENDAR_READ_TITLE}'
    when ${protectedGrant} or ${protectedPlan}${protectedMaterial ? ' or ' + protectedMaterial : ''} then '${RESERVED_WORK_TITLE}' end`;
}

export type HistoryKind = 'runs' | 'work' | 'events' | 'legacy';
export interface HistoryManualTrigger {
  id: unknown; plan_id: unknown; generation: unknown; occurrence: unknown; skillId: unknown;
}
export interface HistoryFilter {
  kind: HistoryKind; from: Date | null; to: Date | null; includeUnresolved: boolean;
  attention?: 'waiting' | 'unresolved';
  query?: string; status?: string; deliveryStatus?: string; source?: string;
  workId?: string; planId?: string; skillId?: string; versionId?: string; offset: number; limit: number;
}
const EXECUTIONS = `(select r.id, r.request_id, r.work_item_id, r.skill_id, r.version_id, r.plan_id, r.status,
  ${SKILL_RESULT_STATUS} as delivery_status,
  r.progress, r.result, r.snapshot, r.trial, r.trigger_kind, r.triggered_at, r.stop_reason, r.created_at, r.updated_at,
  'skill' as record_kind, cast(null as text) as source from pa24.skill_run r left join pa24.outbox o on ${SKILL_RESULT_MATCH}
  union all
  select r.id, cast(null as text), r.work_item_id, cast(null as text), cast(null as text), cast(null as text), r.status,
    case when o.status = 'sent' then 'sent' when o.status in ('pending','sending') then 'pending'
      when o.status = 'unknown' then 'unknown' when o.status in ('failed','dead') then 'failed' else 'not_requested' end,
    r.progress, r.result, r.snapshot, false, cast(null as text), r.created_at, cast(null as text), r.created_at, r.updated_at,
    'worker', r.source from pa24.worker_run r left join pa24.outbox o on o.dedup_key = r.outbox_key)`;
/** A Worker's run that never began is kept in the ledger as rejected. One given up because the session of its start
 *  could not be gone on with (#346) says so by its stop reason, and the run history shows it as that: abandoned. */
const EVENTS = `(select t.id, p.title, t.plan_id, t.run_id, t.source, t.status, t.reason, t.created_at, t.updated_at, t.occurrence, t.generation, t.snapshot,
  'skill' as record_kind, s.work_item_id, s.skill_id from pa24.plan_trigger t left join pa24.digest_plan p on p.id = t.plan_id left join pa24.skill_run s on s.id = t.run_id
  union all select r.id, w.title, cast(null as text), r.id, r.source,
    case when r.stop_reason = 'abandoned' then 'abandoned' else r.status end, r.progress, r.created_at, r.updated_at, cast(r.created_at as text), cast(null as text), r.snapshot,
  'worker', r.work_item_id, cast(null as text) as skill_id from pa24.worker_run r join pa24.work_item w on w.id = r.work_item_id where r.status = 'rejected')`;
const RUN_SOURCE = `case when r.record_kind = 'worker' then r.source when r.trial then 'trial'
  when r.snapshot->'continuation'->>'fromRunId' is not null then
    case when coalesce(r.snapshot->'continuation'->>'instruction', '') <> '' then 'continuation' else 'rerun' end
  when r.trigger_kind = 'schedule' then 'schedule' else 'manual' end`;
const executionRecord = (alias = 'r') => `${alias}.status <> 'rejected' and not exists (select 1 from pa24.plan_trigger unexecuted
  where unexecuted.run_id = ${alias}.id and unexecuted.status in ('skipped', 'rejected', 'expired'))`;
const EXECUTION_RECORD = executionRecord();
const DELIVERY_FAILED = `(r.delivery_status = 'failed' or exists (select 1 from pa24.task_plan_delivery d join pa24.outbox o on o.id = d.outbox_id
  where d.run_id = r.id and o.status = 'failed'))`;
const DELIVERY_UNKNOWN = `(r.delivery_status = 'unknown' or exists (select 1 from pa24.task_plan_delivery d join pa24.outbox o on o.id = d.outbox_id
  where d.run_id = r.id and o.status = 'unknown'))`;
const DELIVERY_LIMITED = `(r.delivery_status = 'limited' or exists (select 1 from pa24.task_plan_delivery d join pa24.outbox o on o.id = d.outbox_id
  where d.run_id = r.id and o.status = 'limited'))`;
const DELIVERY_UNRESOLVED = `(${DELIVERY_FAILED} or ${DELIVERY_UNKNOWN} or ${DELIVERY_LIMITED})`;
const PLAN_BLOCKED = (planId: string) => `exists (select 1 from pa24.digest_plan blocked_plan where blocked_plan.id = ${planId}
  and blocked_plan.recycled_at is null and (exists (select 1 from pa24.task_plan_block b where b.plan_id = blocked_plan.id)
  or exists (select 1 from pa24.skill_plan_block b where b.plan_id = blocked_plan.id)))`;
const EVENT_UNRESOLVED = `((${PLAN_BLOCKED('r.plan_id')} and (r.status in ('rejected', 'expired')
  or exists (select 1 from pa24.skill_run stopped where stopped.id = r.run_id and stopped.stop_reason = 'blocked')))
  or exists (select 1 from pa24.task_plan_delivery d join pa24.outbox o on o.id = d.outbox_id
    where d.run_id = r.run_id and o.status in ('failed', 'unknown')))`;
const RUN_UNRESOLVED = `(r.status in ('waiting', 'needs_reconciliation', 'stopping') or ${DELIVERY_UNRESOLVED}
  or (r.stop_reason = 'blocked' and ${PLAN_BLOCKED('r.plan_id')})
  or (r.status in ('failed', 'timed_out') and not exists (select 1 from ${EXECUTIONS} later
    where later.work_item_id = r.work_item_id and later.created_at > r.created_at and later.status = 'completed')))`;
const WORK_WAITING = `(r.status in ('waiting_input', 'needs_reconciliation') or (r.status = 'completed' and r.acceptance_required = true and r.acceptance_status in ('pending','returned')))`;

/** The stand-ins of every run, for the list marker. Stand-in rows only, which is the shape the partial index of
 * migration 36 serves: with a GROUP BY in the query SQLite reads the run index over every delivery row instead,
 * so which runs are complete is worked out from these rows rather than in SQL. Exported for the one test that
 * reads SQLite's plan for this very query. */
export const STAND_IN_ROWS_SQL = `select fd.run_id, fo.status from pa24.task_plan_delivery fd
  join pa24.outbox fo on fo.id = fd.outbox_id where fd.fallback_for_outbox_id is not null`;

/** Read projections keep executions, work goals and non-execution events
 * separate. Counts use the entire matching ledger, never a recent-row cache. */
export class RunHistoryRepo {
  constructor(private readonly db: PaDb) {}
  async restrictions(ids: readonly string[], boundary?: WorkReadBoundary): Promise<Map<string, WorkRestriction>> {
    if (this.db.kind !== 'sqlite' || !ids.length) return new Map();
    const sql = restrictedWork('r.id', boundary ? '$2' : undefined);
    const rows = (await this.db.query<{ id: string; title: WorkRestriction | null }>(
      `select r.id, ${sql} as title from pa24.work_item r where r.id in (select value from json_each($1))`,
      boundary ? [JSON.stringify(ids), JSON.stringify(boundary)] : [JSON.stringify(ids)],
    )).rows;
    return new Map(rows.flatMap(row => row.title ? [[row.id, row.title]] : []));
  }
  async list(filter: HistoryFilter, boundary?: WorkReadBoundary) {
    const values: unknown[] = [], clauses: string[] = [];
    const bind = (value: unknown) => { values.push(value); return `$${values.length}`; };
    let table: string, fields: string, search: string[], unresolved: string;
    if (filter.kind === 'runs') {
      table = `${EXECUTIONS} r left join pa24.work_item w on w.id = r.work_item_id`;
      fields = `r.id, r.record_kind, coalesce(r.snapshot->'plan'->>'title', w.title, r.snapshot->>'name') as title,
        r.snapshot->>'name' as skill_name, r.skill_id, r.version_id, r.work_item_id, r.plan_id,
        r.status, r.delivery_status, r.progress, substr(r.result, 1, 300) as summary,
        ${RUN_SOURCE} as source, r.created_at, r.updated_at, r.triggered_at`;
      search = ['r.id', 'w.title', "r.snapshot->'plan'->>'title'", "r.snapshot->>'name'", 'r.progress', 'r.result']; unresolved = RUN_UNRESOLVED;
      clauses.push(EXECUTION_RECORD);
      for (const [key, column] of [['workId', 'r.work_item_id'], ['planId', 'r.plan_id'], ['skillId', 'r.skill_id'], ['versionId', 'r.version_id'], ['deliveryStatus', 'r.delivery_status']] as const) {
        if (filter[key]) clauses.push(`${column} = ${bind(filter[key])}`);
      }
      if (filter.source) clauses.push(`(${RUN_SOURCE}) = ${bind(filter.source)}`);
    } else if (filter.kind === 'work') {
      table = 'pa24.work_item r';
      fields = `r.id, r.title, r.origin as source, r.status, r.progress, r.progress_detail, r.acceptance_required, r.acceptance_status, substr(r.result, 1, 300) as summary, r.created_at, r.updated_at, r.active_skill_run_id, r.role,
        (select count(*) from ${EXECUTIONS} linked where linked.work_item_id = r.id and ${executionRecord('linked')}) as run_count`;
      search = ['r.id', 'r.title', 'r.instruction', 'r.progress', 'r.result'];
      unresolved = "(r.status in ('waiting_input', 'needs_reconciliation', 'failed') or (r.status = 'completed' and r.acceptance_required = true and r.acceptance_status in ('pending','returned')))";
      if (filter.source) clauses.push(`r.origin = ${bind(filter.source)}`);
      if (filter.workId) clauses.push(`r.id = ${bind(filter.workId)}`);
      if (filter.planId) clauses.push(`exists (select 1 from pa24.skill_run linked where linked.work_item_id = r.id and linked.plan_id = ${bind(filter.planId)})`);
      if (filter.skillId) clauses.push(`exists (select 1 from pa24.skill_run linked where linked.work_item_id = r.id and linked.skill_id = ${bind(filter.skillId)})`);
    } else if (filter.kind === 'events') {
      table = `${EVENTS} r`;
      fields = 'r.id, r.title, r.record_kind, r.skill_id, r.plan_id, r.run_id, r.work_item_id, r.source, r.status, r.reason as summary, r.created_at, r.updated_at, r.occurrence';
      search = ['r.id', 'r.title', 'r.reason']; unresolved = EVENT_UNRESOLVED;
      if (filter.workId) clauses.push(`r.work_item_id = ${bind(filter.workId)}`);
      clauses.push("r.status in ('skipped', 'rejected', 'expired', 'abandoned')");
      if (filter.planId) clauses.push(`r.plan_id = ${bind(filter.planId)}`);
      if (filter.skillId) clauses.push(`r.snapshot->'configuration'->>'skillId' = ${bind(filter.skillId.startsWith('builtin:') || filter.skillId.startsWith('project-dsh:') ? filter.skillId : `managed:${filter.skillId}`)}`);
      if (filter.source) clauses.push(`r.source = ${bind(filter.source)}`);
    } else {
      table = 'pa24.digest_occurrence r left join pa24.digest_plan p on p.id = r.plan_id';
      fields = `r.id, p.title, r.plan_id, r.window_key, r.status, ${legacyExecutionStatus} as execution_status,
        ${legacyDeliveryStatus} as delivery_status, r.error as progress, r.report, r.outbox_key, r.created_at, r.updated_at`;
      search = ['r.id', 'p.title', 'r.error']; unresolved = "r.status not in ('model_done', 'sent')";
      if (filter.planId) clauses.push(`r.plan_id = ${bind(filter.planId)}`);
    }
    if (filter.attention === 'waiting') clauses.push(WORK_WAITING);
    if (filter.attention === 'unresolved') clauses.push(unresolved);
    if (filter.status) clauses.push(`r.status = ${bind(filter.status)}`);
    const workId = filter.kind === 'work' ? 'r.id' : 'r.work_item_id';
    const currentPins = boundary ? JSON.stringify(boundary) : null;
    const protection = (pins?: string) => this.db.kind === 'sqlite' && filter.kind !== 'legacy' ? restrictedWork(workId, pins) : null;
    const queryPins = currentPins !== null && this.db.kind === 'sqlite' && filter.kind !== 'legacy' && filter.query?.trim()
      ? bind(currentPins) : undefined;
    const protectedSearch = filter.query?.trim() ? protection(queryPins) : null;
    if (filter.query?.trim()) {
      const query = bind(`%${filter.query.trim().toLowerCase().replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`);
      const matches = (column: string) => `lower(coalesce(${column}, '')) like ${query} escape '\\'`;
      const full = search.map(matches).join(' or ');
      clauses.push(protectedSearch
        ? `(case when (${protectedSearch}) is not null then ${matches('r.id')} or ${matches(protectedSearch)} else ${full} end)`
        : `(${full})`);
    }
    const dates = [filter.from ? `r.created_at >= ${bind(filter.from)}` : '', filter.to ? `r.created_at <= ${bind(filter.to)}` : ''].filter(Boolean);
    if (dates.length) clauses.push(`((${dates.join(' and ')})${filter.includeUnresolved ? ` or ${unresolved}` : ''})`);
    const where = clauses.length ? `where ${clauses.join(' and ')}` : '';
    const total = Number((await this.db.query<{ count: string }>(`select count(*) as count from ${table} ${where}`, values)).rows[0]!.count);
    // Only an empty match needs a separate inventory check. Filters can hide
    // records, so zero matches alone cannot establish an empty ledger.
    const empty = total ? false : !(await this.db.query(`select r.id from ${table}
      ${filter.kind === 'runs' ? `where ${EXECUTION_RECORD}` : filter.kind === 'events' ? "where r.status in ('skipped', 'rejected', 'expired', 'abandoned')" : ''} limit 1`)).rowCount;
    const selectPins = queryPins ?? (currentPins !== null && this.db.kind === 'sqlite' && filter.kind !== 'legacy' ? bind(currentPins) : undefined);
    const protectedWork = protectedSearch ?? protection(selectPins);
    if (protectedWork) fields += `, ${protectedWork} as protected_title`;
    // Join by the immutable request, plan and run. The current plan can change
    // or disappear without changing the original purpose of a manual trigger.
    if (this.db.kind === 'sqlite' && filter.kind === 'runs') {
      table += ` left join pa24.plan_trigger t on t.id = r.request_id and t.run_id = r.id and t.plan_id = r.plan_id
        and t.source = 'manual' and r.trigger_kind = 'manual'`;
      fields += ', t.id as trigger_id, t.generation as trigger_generation, t.occurrence as trigger_occurrence';
    } else if (this.db.kind === 'sqlite' && filter.kind === 'events') {
      fields += ", r.id as trigger_id, r.generation as trigger_generation, r.occurrence as trigger_occurrence, r.snapshot->'configuration'->>'skillId' as trigger_skill";
    }
    const manualTriggers = new Map<unknown, HistoryManualTrigger>();
    const rows = (await this.db.query<Record<string, unknown>>(`select ${fields} from ${table} ${where}
      order by r.created_at desc, r.id limit ${bind(filter.limit)} offset ${bind(filter.offset)}`, values)).rows
      .map<Record<string, unknown>>(({ protected_title, trigger_id, trigger_generation, trigger_occurrence, trigger_skill, ...row }) => {
        if (row.source === 'manual' && trigger_id) manualTriggers.set(row.id, {
          id: trigger_id, plan_id: row.plan_id, generation: trigger_generation, occurrence: trigger_occurrence, skillId: trigger_skill ?? row.skill_id,
        });
        if (protected_title) {
          row.title = protected_title;
          row.restriction = restrictionKind[protected_title as WorkRestriction];
          for (const field of ['progress', 'progress_detail', 'summary', 'skill_name']) if (field in row) row[field] = null;
        }
        // Delivery subqueries make this a mixed-table projection. Decode the
        // legacy report explicitly; PostgreSQL has already decoded its jsonb.
        if (filter.kind === 'legacy' && this.db.kind === 'sqlite' && typeof row.report === 'string') return { ...row, report: JSON.parse(row.report) };
        if (filter.kind !== 'work') return row;
        return { ...row,
          ...(typeof row.progress_detail === 'string' ? { progress_detail: JSON.parse(row.progress_detail) } : {}),
          ...(row.acceptance_required === 1 ? { acceptance_required: true } : row.acceptance_required === 0 ? { acceptance_required: false } : {}) };
      });
    return { kind: filter.kind, rows: filter.kind === 'runs' ? await this.withStandIns(rows) : rows, manualTriggers,
      total, empty, offset: filter.offset, limit: filter.limit };
  }
  /** #315: the run list says which runs were delivered by Feishu rows standing in for WeChat, and only once
   * every stand-in of the run was sent: a failed or held one says the result is not (wholly) there yet. It
   * says so about the stand-ins, not about every notice of the run: a superseded "attention" notice that was
   * never redirected does not count against it. Read apart from the list query: a subquery projected before
   * the main table would change the columns SQLite types the mixed projection after, and the export lists
   * every run, so the page's ids are not passed back in. */
  private async withStandIns(rows: Record<string, unknown>[]): Promise<Record<string, unknown>[]> {
    const standIns = (await this.db.query<{ run_id: string; status: string }>(STAND_IN_ROWS_SQL)).rows;
    const withStandIn = new Set(standIns.map(row => row.run_id)), incomplete = new Set(standIns.filter(row => row.status !== 'sent').map(row => row.run_id));
    return rows.map(row => ({ ...row, delivery_stand_in_sent: withStandIn.has(String(row.id)) && !incomplete.has(String(row.id)) }));
  }
  async summary(now = new Date()) {
    const since = new Date(now.getTime() - 86400000);
    const counts = async (sql: string) => Object.fromEntries(Object.entries((await this.db.query<Record<string, number | string | null>>(sql, [since])).rows[0]!).map(([key, value]) => [key, Number(value ?? 0)]));
    const runs = await counts(`select count(*) as run_total, sum(case when r.created_at >= $1 then 1 else 0 end) as runs24,
      sum(case when r.created_at >= $1 and r.status in ('failed', 'timed_out') then 1 else 0 end) as failed24,
      sum(case when r.created_at >= $1 and ${DELIVERY_FAILED} then 1 else 0 end) as delivery_failed24,
      sum(case when r.created_at >= $1 and ${DELIVERY_UNKNOWN} then 1 else 0 end) as delivery_unknown24,
      sum(case when ${RUN_UNRESOLVED} then 1 else 0 end) as unresolved from ${EXECUTIONS} r where ${EXECUTION_RECORD}`);
    const work = await counts(`select count(*) as work_total, sum(case when r.status in ('accepted', 'queued', 'running') then 1 else 0 end) as active_work,
      sum(case when ${WORK_WAITING} then 1 else 0 end) as waiting_work,
      sum(case when r.status = 'failed' then 1 else 0 end) as failed_work,
      sum(case when r.created_at >= $1 then 1 else 0 end) as work24 from pa24.work_item r`);
    const events = await counts(`select (select count(*) from pa24.digest_occurrence) as legacy_total, count(*) as event_total,
      sum(case when r.created_at >= $1 then 1 else 0 end) as unexecuted24,
      sum(case when ${EVENT_UNRESOLVED} then 1 else 0 end) as unresolved_events
      from ${EVENTS} r where r.status in ('skipped', 'rejected', 'expired', 'abandoned')`);
    const empty = (runs.run_total ?? 0) + (work.work_total ?? 0) + (events.event_total ?? 0) + (events.legacy_total ?? 0) === 0;
    return { ...runs, ...work, ...events, empty, from: since.toISOString(), observedAt: now.toISOString() };
  }
}

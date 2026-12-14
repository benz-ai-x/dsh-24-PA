import { channels, reads } from './requirement.js';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { clockMinutes } from './calendar-time.js';
import type { PaDb, PaQueryer } from './db.js';
import { readLedgerOwner } from './repo/ledger.js';
import { canonical } from './memory-model.js';
import { desktopProof, isDesktopWork } from './desktop-work.js';
import type { WorkItemRow } from './repo/work.js';
import { applicationSchedule, type AppSchedule } from './skill-app-draft.js';

export interface DesktopScope {
  db: PaDb;
  workspaceId: string;
  owner: string;
  sessionId: string;
  planSessionId?: string;
  active: () => void;
}

export interface DesktopItem {
  id: string;
  kind: 'event' | 'todo' | 'brief' | 'note' | 'access' | 'goal';
  title: string;
  date?: string;
  time?: string;
  end?: string;
  defaultMinutes?: number;
  reminderMinutes?: number;
  repeat?: 'daily' | 'weekdays';
  target?: 'feishu' | 'wecom';
  sourceId?: string;
  quote?: string;
  destinationId?: string;
  done?: boolean;
  paused?: boolean;
  body?: string;
  workId?: string;
  planId?: string;
  briefSchedule?: AppSchedule;
  listenOnly?: true;
  sourceOnly?: true;
  excludedReads?: (typeof reads)[number][];
  excludedChannels?: ('feishu' | 'wecom' | 'weixin')[];
}

type Origin = 'chat' | 'panel';
type Direction = 'undo' | 'redo';

export interface DesktopStep {
  id: string;
  label: string;
  before: DesktopItem[];
  after: DesktopItem[];
  /** Already accepted items in the same batch. Never part of the reversal. */
  locked?: string[];
  needConfirm?: boolean;
}

export interface DesktopEntry {
  revision: number;
  origin: Origin;
  action: 'commit' | 'bind' | Direction;
  label: string;
  stepId: string;
  itemIds: string[];
  createdAt: string;
}

export interface DesktopState {
  revision: number;
  items: DesktopItem[];
  morningEditorIds: string[];
  undo: DesktopStep | null;
  redo: DesktopStep | null;
  history: DesktopEntry[];
  undoUnavailable?: string;
}

interface Request {
  expectedRevision: number;
  requestId: string;
}
export interface DesktopCommit extends Request {
  label: string;
  items: DesktopItem[];
  origin: Origin;
  /** Original chat turn and any revisions accepted by a separate confirmation. */
  sourceRequestIds?: string[];
}
export interface DesktopReverse extends Request {
  direction: Direction;
  stepId: string;
  origin: Origin;
  confirm?: boolean;
}
export interface DesktopBind extends Request {
  id: string;
  workId?: string;
  planId?: string;
  origin?: Origin;
}

export function desktopRead(scope: DesktopScope): Promise<DesktopState> {
  return transact(scope);
}

export function desktopCommit(scope: DesktopScope, request: DesktopCommit): Promise<DesktopState> {
  return transact(scope, { ...request, action: 'commit' });
}

export function desktopReverse(scope: DesktopScope, request: DesktopReverse): Promise<DesktopState> {
  if (!['undo', 'redo'].includes(request.direction)) return Promise.reject(new Error('请选择撤销或重做。'));
  return transact(scope, { ...request, action: request.direction });
}

export function desktopBind(scope: DesktopScope, request: DesktopBind, insert?: (tx: PaQueryer) => Promise<void>): Promise<DesktopState> {
  return transact(scope, { ...request, origin: request.origin ?? 'panel', action: 'bind' }, insert);
}

type Change = (DesktopCommit & { action: 'commit' }) | (DesktopReverse & { action: Direction })
  | (DesktopBind & { action: 'bind'; origin: Origin });
interface ItemRow {
  owner_open_id: string; session_id: string; item_id: string; revision: number; draft: DesktopItem;
  work_id: string | null; plan_id: string | null; plan_session_id: string | null;
}
interface Effect { id: string; before: string | null; after: string | null }
interface EntryRow {
  workspace_id: string; owner_open_id: string; session_id: string; revision: number;
  request_hash: string; action: DesktopEntry['action']; origin: Origin; effects: Effect[];
  step_id: string; label: string; direction: Direction | null; delta: DesktopStep | null; created_at: Date;
}

const LIMIT = 25;
const scoped = 'owner_open_id = $1 and session_id = $2';
const outdated = () => new Error('交办已在别处修改，请刷新并核对最新内容。');
const locked = () => new Error('事项已由业务受理，不能用本地撤销修改。请先核对原回执，再单独预览和确认变更。');
const present = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && !value.includes('\0');
const fields = new Set(['id', 'kind', 'title', 'date', 'time', 'end', 'defaultMinutes', 'reminderMinutes', 'repeat', 'target', 'sourceId', 'quote', 'destinationId', 'done', 'paused', 'body', 'workId', 'planId', 'briefSchedule', 'excludedReads', 'excludedChannels', 'listenOnly', 'sourceOnly']);
const ids = (step: DesktopStep) => [...new Set([...step.before, ...step.after].map(item => item.id))];
const bound = (item?: DesktopItem) => !!(item?.workId || item?.planId);
const key = (scope: DesktopScope) => [scope.owner, scope.sessionId];
const hashOf = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex');

function effects(step: DesktopStep): Effect[] {
  const before = index(step.before), after = index(step.after);
  return ids(step).map(id => ({ id, before: before.has(id) ? hashOf(before.get(id)) : null,
    after: after.has(id) ? hashOf(after.get(id)) : null }));
}

function validExclusions(item: DesktopItem, values: unknown, allowed: readonly string[]) {
  return values === undefined || item.kind === 'brief' && Array.isArray(values) && values.length > 0 &&
    values.length === new Set(values).size && values.every(value => allowed.includes(value));
}

function validate(item: DesktopItem) {
  const day = item?.date;
  if (!item || Object.keys(item).some(name => !fields.has(name)) || !present(item.id) || !present(item.title)
    || !['event', 'todo', 'brief', 'note', 'access', 'goal'].includes(item.kind)
    || (item.kind === 'goal' && (!['calendar', 'todo', 'feishu-calendar', 'feishu-todo', 'feishu', 'wecom', 'weixin', 'minutes', 'docs', 'voice'].includes(item.title)
      || !present(item.sourceId) || !present(item.quote) || !!item.target || bound(item)))
    || (day !== undefined && (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)
      || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day))
    || [item.time, item.end].some(t => t !== undefined && (typeof t !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)))
    || (item.reminderMinutes !== undefined && (item.kind !== 'event' || !Number.isInteger(item.reminderMinutes)
      || item.reminderMinutes < 0 || item.reminderMinutes > 1440))
    || (item.defaultMinutes !== undefined && (item.kind !== 'event' || !item.time || !item.end
      || !Number.isSafeInteger(item.defaultMinutes) || item.defaultMinutes < 1 || item.defaultMinutes > 1440
      || clockMinutes(item.end) - clockMinutes(item.time) !== item.defaultMinutes))
    || (item.repeat !== undefined && !['daily', 'weekdays'].includes(item.repeat))
    || (item.sourceOnly !== undefined && (item.kind !== 'goal' || !['calendar', 'todo'].includes(item.title) || item.sourceOnly !== true))
    || (item.listenOnly !== undefined && (item.kind !== 'goal' || item.title !== 'voice' || item.listenOnly !== true))
    || !validExclusions(item, item.excludedChannels, channels)
    || !validExclusions(item, item.excludedReads, reads)
    || (item.briefSchedule !== undefined && (item.kind !== 'brief'
      || !isDeepStrictEqual(applicationSchedule(item.briefSchedule, ''), item.briefSchedule)))
    || (item.target !== undefined && !['feishu', 'wecom'].includes(item.target))
    || [item.done, item.paused].some(v => v !== undefined && typeof v !== 'boolean')
    || (item.body !== undefined && typeof item.body !== 'string')
    || [item.sourceId, item.quote, item.destinationId, item.workId, item.planId].some(v => v !== undefined && !present(v))) {
    throw new Error('交办草稿的内容、日期或时间无效。');
  }
}

function index(items: DesktopItem[]) {
  if (!Array.isArray(items)) throw new Error('缺少交办事项。');
  const result = new Map<string, DesktopItem>();
  for (const item of items) {
    validate(item);
    if (result.has(item.id)) throw new Error('交办事项编号重复。');
    result.set(item.id, item);
  }
  return result;
}

function fromRow(row: ItemRow): DesktopItem {
  validate(row.draft);
  if (row.item_id !== row.draft.id || bound(row.draft)) throw outdated();
  return { ...row.draft, ...(row.work_id ? { workId: row.work_id } : {}), ...(row.plan_id ? { planId: row.plan_id } : {}) };
}

function diff(items: DesktopItem[], input: DesktopCommit): DesktopStep {
  const current = index(items), next = index(input.items);
  const step: DesktopStep = { id: randomUUID(), label: input.label, before: [], after: [] };
  if (!present(step.label)) throw new Error('缺少本次交办说明。');
  for (const id of new Set([...current.keys(), ...next.keys()])) {
    const old = current.get(id), item = next.get(id);
    if (isDeepStrictEqual(old, item)) continue;
    if (bound(old) || bound(item)) throw locked();
    if (old && item && old.kind !== item.kind) throw new Error('不能更换原事项类型。');
    if (old) step.before.push(old);
    if (item) step.after.push(item);
  }
  return step;
}

export function needsConfirmation(step: DesktopStep): boolean {
  return ids(step).length > 1 || !!step.locked?.length || [...step.before, ...step.after].some(item => item.kind === 'access');
}

function reversal(state: DesktopState, input: DesktopReverse): DesktopStep {
  const step = state[input.direction];
  if (!step) throw new Error(input.direction === 'undo' ? state.undoUnavailable : '当前没有可重做的本地修改。');
  if (!present(input.stepId) || input.stepId !== step.id) throw outdated();
  if (needsConfirmation(step) && input.confirm !== true) throw new Error('请先核对本轮变更范围和已受理的事项，再确认。');
  const undo = input.direction === 'undo';
  return { id: step.id, label: step.label, before: undo ? step.after : step.before, after: undo ? step.before : step.after };
}

type WorkLink = Pick<WorkItemRow, 'origin' | 'parent_session_id' | 'role'>;
function workMatches(item: DesktopItem, session: string, work?: WorkLink) {
  const role = item.kind === 'todo' ? 'tasks' : item.kind === 'event' ? 'calendar' : null;
  return !!role && work?.origin === 'local' && work.parent_session_id === session && work.role === role;
}

async function binding(tx: PaQueryer, scope: DesktopScope, state: DesktopState, input: DesktopBind,
  insert?: (tx: PaQueryer) => Promise<void>): Promise<DesktopStep> {
  if (!present(scope.owner)) throw new Error('请先连接本人的正式工作区，再确认受理。');
  const item = state.items.find(it => it.id === input.id);
  if (!item) throw outdated();
  if (bound(item)) throw locked();
  if (present(input.workId) === present(input.planId)) throw new Error('受理需关联唯一的交办或计划。');
  await insert?.(tx);
  let accepted: DesktopItem;
  if (present(input.workId)) {
    const work = (await tx.query<WorkLink>('select origin, role, parent_session_id from pa24.work_item where id = $1', [input.workId])).rows[0];
    if (!workMatches(item, scope.sessionId, work)) throw new Error('无法核对原交办的角色和本地会话。');
    accepted = { ...item, workId: input.workId };
  } else {
    const plan = (await tx.query('select session_id from pa24.digest_plan where id = $1', [input.planId])).rows[0];
    if (item.kind !== 'brief' || !present(scope.planSessionId) || plan?.session_id !== scope.planSessionId) {
      throw new Error('无法核对晨报计划的所属会话。');
    }
    accepted = { ...item, planId: input.planId };
  }
  return { id: randomUUID(), label: '关联已受理的事项', before: [item], after: [accepted] };
}

async function read(tx: PaQueryer, scope: DesktopScope) {
  const rows = (await tx.query<ItemRow>(`select * from pa24.desktop_item where ${scoped} order by rowid`, key(scope))).rows;
  const entries = (await tx.query<EntryRow>(`select * from pa24.desktop_journal where ${scoped} and revision is not null
    order by revision desc limit 50`, key(scope))).rows;
  // A long sequence of undo/redo actions can push the original edits out of the activity list.
  const stack = (await tx.query<EntryRow>(`select * from pa24.desktop_journal where ${scoped} and direction is not null
    order by revision desc`, key(scope))).rows;
  if (stack.length > LIMIT || [...entries, ...stack].some(row => row.workspace_id !== scope.workspaceId)) throw outdated();
  const items = rows.map(fromRow);
  const preview = (step?: DesktopStep | null) => step ? { ...step, needConfirm: needsConfirmation(step) } : null;
  const undo = preview(stack.find(row => row.direction === 'undo')?.delta);
  const redo = preview(stack.findLast(row => row.direction === 'redo')?.delta);
  // Both the panel and the legacy handoff need the same decision. The legacy
  // text form cannot represent a full schedule or a linked voice selection.
  const voiceGroups = new Set(items.filter(row => row.kind === 'goal' && row.title === 'voice').map(row => row.sourceId));
  const morningEditorIds = items.filter(row => row.kind === 'brief' && (row.briefSchedule ||
    row.sourceId && voiceGroups.has(row.sourceId))).map(row => row.id);
  const state: DesktopState = {
    revision: entries[0]?.revision ?? 0, items, morningEditorIds, undo, redo,
    history: entries.map(row => ({ revision: row.revision, origin: row.origin, action: row.action, label: row.label,
      stepId: row.step_id, itemIds: row.effects.map(effect => effect.id), createdAt: row.created_at.toISOString() })),
  };
  if (!undo) state.undoUnavailable = items.some(bound) ? locked().message : '当前没有可撤销的本地修改。只保留最近 25 步。';
  return { state, stack, rows };
}

// Remove an accepted object from every still-reversible change, keeping the
// rest of each batch available. The immutable activity and request receipt stay.
async function updateStack(tx: PaQueryer, scope: DesktopScope, stack: EntryRow[], change: Change, step: DesktopStep) {
  let remaining = LIMIT - 1;
  for (const row of stack) {
    let direction = row.direction, delta = row.delta!;
    if (change.action === 'commit') {
      if (direction !== 'redo' && remaining-- > 0) continue;
      direction = null;
    } else if (change.action === 'bind') {
      const id = change.id;
      if (!ids(delta).includes(id)) continue;
      const keep = (item: DesktopItem) => item.id !== id;
      delta = { ...delta, before: delta.before.filter(keep), after: delta.after.filter(keep), locked: [...(delta.locked ?? []), id] };
      if (!ids(delta).length) direction = null;
    } else {
      if (row.step_id !== step.id) continue;
      direction = change.direction === 'undo' ? 'redo' : 'undo';
    }
    await tx.query(`update pa24.desktop_journal set direction = $4, delta = $5 where ${scoped} and revision = $3`,
      [...key(scope), row.revision, direction, direction ? delta : null]);
  }
}

async function writeItems(tx: PaQueryer, scope: DesktopScope, rows: ItemRow[], change: Change, step: DesktopStep, revision: number) {
  const current = new Map(rows.map(row => [row.item_id, row]));
  const before = index(step.before), after = index(step.after);
  for (const id of ids(step)) {
    const row = current.get(id);
    const previous = row && fromRow(row), next = after.get(id);
    if (bound(previous) || (bound(next) && change.action !== 'bind')) throw locked();
    if (!isDeepStrictEqual(previous, before.get(id))) throw outdated();
    const params = [...key(scope), id];
    if (!next) {
      if (!row || !(await tx.query(`delete from pa24.desktop_item where ${scoped} and item_id = $3 and revision = $4`,
        [...params, row.revision])).rowCount) throw outdated();
      continue;
    }
    const { workId, planId, ...draft } = next;
    const values = [...params, revision, draft, workId, planId, planId ? scope.planSessionId : null];
    if (!row) {
      await tx.query(`insert into pa24.desktop_item
        (owner_open_id,session_id,item_id,revision,draft,work_id,plan_id,plan_session_id)
        values ($1,$2,$3,$4,$5,$6,$7,$8)`, values);
    } else if (!(await tx.query(`update pa24.desktop_item set revision=$4,draft=$5,work_id=$6,plan_id=$7,plan_session_id=$8
      where ${scoped} and item_id=$3 and revision=$9 and work_id is null and plan_id is null`,
      [...values, row.revision])).rowCount) throw outdated();
  }
}

async function transact(scope: DesktopScope, input?: Change, insert?: (tx: PaQueryer) => Promise<void>): Promise<DesktopState> {
  if (scope.db.kind !== 'sqlite' || !present(scope.workspaceId) || !present(scope.sessionId)) throw new Error('请先绑定本地工作区和 SQLite 账本。');
  scope.active();
  // Snapshot the request before queuing. A caller cannot replace its proposed
  // values while waiting on another SQLite writer.
  const change: Change | undefined = input && JSON.parse(JSON.stringify(input));
  if (change && (!present(change.requestId) || !['chat', 'panel'].includes(change.origin)
    || !['commit', 'bind', 'undo', 'redo'].includes(change.action))) throw new Error('交办请求无效。');
  return scope.db.withTransaction(async tx => {
    scope.active();
    const owner = await readLedgerOwner(tx);
    if (owner?.workspace_id !== scope.workspaceId || owner.owner_open_id !== scope.owner) {
      throw new Error('交办账本的工作区或主人已变化，请重新进入。');
    }
    const { state, stack, rows } = await read(tx, scope);
    scope.active();
    if (!change) return state;
    const hash = hashOf(change);
    const replay = (await tx.query<EntryRow>(`select request_hash from pa24.desktop_journal where ${scoped} and request_id = $3`,
      [...key(scope), change.requestId])).rows[0];
    if (replay) {
      if (replay.request_hash !== hash) throw new Error('同一交办请求的内容已改变，请核对原记录。');
      scope.active();
      return state;
    }
    if (change.expectedRevision !== state.revision) throw outdated();
    const step = change.action === 'commit' ? diff(state.items, change)
      : change.action === 'bind' ? await binding(tx, scope, state, change, insert)
      : reversal(state, change);
    const changes = effects(step);
    const revision = changes.length ? state.revision + 1 : null;
    const record = revision && change.action === 'commit';
    scope.active();
    // The preview itself is read-only. Consume the original handoff and
    // the approval atomically, even if the owner later undoes the edit.
    for (const id of change.action === 'commit' ? change.sourceRequestIds ?? [] : []) {
      if (!/^chat-[a-f0-9]{64}$/.test(id) || id === change.requestId) throw outdated();
      const receipt = await tx.query(`insert into pa24.desktop_journal
        (owner_open_id,session_id,workspace_id,request_id,request_hash,origin,action,step_id,label,effects)
        values ($1,$2,$3,$4,$5,'chat','noop',$6,$7,$8)
        on conflict (owner_open_id,session_id,request_id) do nothing`,
      [...key(scope), scope.workspaceId, id, hash, step.id, step.label, '[]']);
      if (!receipt.rowCount) throw outdated();
    }
    await tx.query(`insert into pa24.desktop_journal
      (owner_open_id,session_id,workspace_id,request_id,request_hash,revision,origin,action,step_id,label,effects,direction,delta)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [...key(scope), scope.workspaceId, change.requestId, hash, revision, change.origin, revision ? change.action : 'noop',
      step.id, step.label, JSON.stringify(changes), record ? 'undo' : null, record ? step : null]);
    if (revision) {
      await writeItems(tx, scope, rows, change, step, revision);
      await updateStack(tx, scope, stack, change, step);
    }
    const result = revision ? (await read(tx, scope)).state : state;
    scope.active();
    return result;
  });
}

// Inspect the restored copy without migrating it or relying on live permissions.
// The hashes preserve continuity after old before/after values have expired.
export function checkDesktopJournal(records: Record<string, Record<string, any>[]>) {
  const owner = records.ledger_owner?.[0];
  const entries = (records.desktop_journal ?? []) as EntryRow[];
  const items = (records.desktop_item ?? []) as ItemRow[];
  const sessions = new Map<string, number>();
  const latest = new Map<string, { revision: number; hash: string; bound: boolean }>();
  const sessionKey = (row: EntryRow | ItemRow) => JSON.stringify([row.owner_open_id, row.session_id]);
  const itemKey = (row: EntryRow | ItemRow, id: string) => JSON.stringify([row.owner_open_id, row.session_id, id]);
  for (const row of [...entries].sort((a, b) => a.revision - b.revision)) {
    const session = sessionKey(row);
    // A first login may leave unrelated demo sessions unclaimed.
    if (!owner || row.workspace_id !== owner.workspace_id || (row.owner_open_id !== owner.owner_open_id && row.owner_open_id !== '')
        || !present(row.session_id) || !present(row.step_id) || !/^[0-9a-f]{64}$/.test(row.request_hash)) throw outdated();
    if (row.revision === null) continue;
    if (row.revision !== (sessions.get(session) ?? 0) + 1 || !row.effects.length) throw outdated();
    sessions.set(session, row.revision);
    for (const effect of row.effects) {
      const id = itemKey(row, effect.id), old = latest.get(id);
      if (old?.bound || (old?.hash ?? null) !== effect.before || (row.action === 'bind' && (!old || !effect.after))) throw outdated();
      if (effect.after) latest.set(id, { revision: row.revision, hash: effect.after, bound: row.action === 'bind' });
      else latest.delete(id);
    }
  }
  const retained = new Map<string, number>();
  for (const row of entries) if (row.delta) {
    const count = (retained.get(sessionKey(row)) ?? 0) + 1;
    retained.set(sessionKey(row), count);
    const lockedIds = row.delta.locked ?? [];
    if (count > LIMIT || row.step_id !== row.delta.id || row.label !== row.delta.label
      || lockedIds.some(id => !latest.get(itemKey(row, id))?.bound)
      || !isDeepStrictEqual(effects(row.delta), row.effects.filter(effect => !lockedIds.includes(effect.id)))) throw outdated();
  }
  const work = new Map(((records.work_item ?? []) as WorkItemRow[]).map(row => [row.id, row]));
  const plans = new Map((records.digest_plan ?? []).map(row => [row.id, row]));
  for (const row of items) {
    const key = itemKey(row, row.item_id), last = latest.get(key);
    const item = fromRow(row);
    if (!last || last.revision !== row.revision || last.bound !== bound(item) || last.hash !== hashOf(item)) throw outdated();
    if (row.work_id && !workMatches(item, row.session_id, work.get(row.work_id))) throw outdated();
    if (row.work_id && isDesktopWork(row.work_id)) {
      const proof = desktopProof(work.get(row.work_id)!);
      if (proof?.owner !== row.owner_open_id || proof.workspaceId !== owner?.workspace_id || proof.itemId !== row.item_id
        || proof.revision + 1 !== row.revision || proof.draftHash !== hashOf(row.draft)) throw outdated();
    }
    if (row.plan_id && (item.kind !== 'brief' || plans.get(row.plan_id)?.session_id !== row.plan_session_id)) throw outdated();
    latest.delete(key);
  }
  if (latest.size) throw outdated();
}

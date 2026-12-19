import type { PaDb } from './db.js';
import { readLedgerOwner } from './repo/ledger.js';
import type { ObjectKind, ObjectRef } from './ontology-types.js';
import type { Repos, WorkItemRow } from './repo.js';
import { sourceWorkActions, type SourceWorkActionName } from './source-actions.js';

const work = {
  kind: 'work', version: '交办修订、当前运行、来源登记版本及可用的原对象版本',
  authorization: '当前交办、角色与受管 Skill 的授权交集，不接受调用方提供的身份',
} as const;
const read = { ...work, requires: '获准的登记来源和明确时段', target: '已启用的日历来源', input: '起止时间、可选来源与筛选',
  proof: '来源、观测时间、范围完整性及对象标识' };
const write = { ...work, requires: '主人原话、唯一获准目标、写入能力及原对象当前权限',
  target: '原日历、平台身份和原生日程', handler: 'SourceCalendarWrites.write',
  proof: '操作编号、原生日程 ID、平台接纳和回读差异，投递另查' };

const todoRead = { ...work, requires: '登记来源和本次读取授权', target: '可访问的清单或范围',
  input: '来源、角色及筛选', proof: '原生对象、角色、平台状态、截止时间和读取范围' } as const;
const todoWrite = { ...write, target: '引用的原生待办、清单与账号', handler: 'SourceTodoWrites.write',
  proof: '原操作号、对象标识、平台接纳与首次回读，平台完成与成果证据分开' } as const;

/** The input is the live work revision, never a bare platform ID. The handler
 * resolves the destination under that work's authority. */
const workActionCatalog = {
  task_list: { ...todoRead, handler: 'SourceTodo.query' },
  task_get: { ...todoRead, input: '待办原生标识与来源', handler: 'SourceTodo.get' },
  task_create: { ...todoWrite, target: '唯一获准清单或范围', input: '本人明确的内容和可选截止时间' },
  task_update: { ...todoWrite, input: '原待办与新的截止时间' },
  task_complete: { ...todoWrite, input: '原待办与本人确认的完成范围' },
  calendar_sources: { ...read, input: '当前交办', requires: '当前工作区登记', handler: 'SourceRegistry.list', proof: '登记状态与历史核验时间' },
  calendar_query: { ...read, handler: 'SourceCalendar.query' },
  calendar_busy: { ...read, handler: 'SourceCalendar.all' },
  calendar_create: { ...write, target: '唯一获准的日历', input: '主题、时间、时区、可选时长与提醒' },
  calendar_update: { ...write, input: '原对象与变更字段' },
  calendar_cancel: { ...write, input: '原对象与明确的取消范围' },
  calendar_reminders: { ...write, input: '原对象与本人的提醒提前量' },
} as const satisfies Partial<Record<SourceWorkActionName, typeof work & {
  requires: string; target: string; input: string; handler: string; proof: string;
}>>;

type CatalogActionName = keyof typeof workActionCatalog;
export const workActions = Object.fromEntries(
  (Object.keys(workActionCatalog) as CatalogActionName[]).map(name => {
    const { kind, ...display } = workActionCatalog[name];
    return [name, { kind, role: sourceWorkActions[name].role, ...display }];
  }),
) as { [Name in CatalogActionName]: (typeof workActionCatalog)[Name] & { role: (typeof sourceWorkActions)[Name]['role'] } };

const panel = {
  kind: 'workspace', role: 'local-panel', authorization: '本地管理端的当前工作区绑定',
  target: '已登记日历', input: '日期或时段、可选来源与筛选', requires: '工作区与主人匹配',
  proof: read.proof, version: '来源登记版本和观测时间',
} as const;
const todoPanel = { ...panel, target: todoRead.target, input: todoRead.input, proof: todoRead.proof } as const;
export const panelSourceActions = {
  todo_history: { ...todoPanel, handler: 'SourceTodo.query(refresh=false)' },
  todo_verify: { ...todoPanel, handler: 'SourceTodo.query(refresh=true)' },
  calendar_history: { ...panel, handler: 'SourceCalendar.query(refresh=false)' },
  calendar_verify: { ...panel, handler: 'SourceCalendar.query(refresh=true)' },
} as const;

export class ChangedWork extends Error {
  constructor() { super('交办版本、运行、入口身份或授权已变化，请核对后再办理。'); }
}

/** A tool dispatched by a prior session must not inherit a later run's authority. */
export async function currentWork(repos: Repos<'skillRuns' | 'workItems' | 'workerRuns'>, workspaceId: string, original: WorkItemRow, sessionId: string, action: string, finishing: boolean) {
  const item = await repos.workItems.get(original.id);
  const working = (status: string) => status === 'running' || (finishing && (status === 'waiting_input' || status === 'waiting'));
  if (!item || !working(item.status) || item.revision !== original.revision || item.role !== original.role
    || item.child_session_id !== sessionId || item.parent_session_id !== original.parent_session_id
    || item.decision_id !== original.decision_id || item.mandate_id !== original.mandate_id || item.mandate_state === 'revoked'
    || item.execution_mode !== original.execution_mode || item.execution_id !== original.execution_id) throw new ChangedWork();
  if (item.execution_mode === 'skill') {
    const run = await repos.skillRuns.latestForWork(item.id);
    if (!run || !working(run.status) || run.session_id !== sessionId || run.id !== original.active_skill_run_id
      || run.mode !== 'business' || !run.snapshot.contract?.actions?.includes(action)) throw new ChangedWork();
  } else {
    const run = await repos.workerRuns.current(item.id);
    if (!run || !working(run.status) || run.session_id !== sessionId || run.id !== original.active_worker_run_id
      || run.snapshot.workspaceId !== workspaceId || run.snapshot.parentSessionId !== item.parent_session_id
      || run.snapshot.role !== item.role || run.snapshot.origin !== item.origin || run.snapshot.delivery !== item.delivery) throw new ChangedWork();
  }
  return item;
}

interface Contract { id: string; authority: string; version?: string; keys?: readonly string[] }
const planning = 'work_planning_revision';
const platform = { id: 'object_id', authority: '平台原对象，按登记位置读取本地观测', keys: ['containerId', 'platform', 'identityKey'], version: 'observed_at' };
const note = { keys: ['noteId', 'versionId'], version: 'note_version.version' };
export const contracts: Record<ObjectKind, Contract> = {
  workspace: { id: 'workspace_id', authority: 'ledger_owner' },
  owner: { id: 'owner_open_id', authority: 'ledger_owner' },
  entry: { id: 'feishu:app_id:tenant_key 或 weixin:generation', authority: 'binding / weixin_binding', version: '绑定代次或更新时间' },
  identity: { id: 'identity_key', authority: 'source_registration', keys: ['platform'] },
  source: { id: 'source_id', authority: 'source_registration', version: 'revision' },
  focus: { id: 'focus', authority: planning, version: 'revision', keys: ['itemId'] },
  plan: { id: 'day:<timeZone>:<date>', authority: planning, version: 'revision' },
  acceptedPlan: { id: 'day:<timeZone>:<date>', authority: planning, version: 'accepted.revision' },
  planItem: { id: 'day:<timeZone>:<date> + itemId', authority: planning, version: 'accepted.revision', keys: ['itemId'] },
  review: { id: 'review:<timeZone>:<date>', authority: planning, version: 'revision', keys: ['itemId'] },
  todo: platform, calendar: platform,
  noteVersion: { id: 'note_version.id', authority: 'note_version', ...note },
  reviewDecision: { id: '审核凭证 ID + noteId + versionId', authority: 'review_decision', ...note },
  candidateAction: { id: 'candidate_id + noteId + versionId', authority: 'note_version', ...note },
  actionAuthorization: { id: 'note_action_link.operation_id + noteId + versionId', authority: 'note_action_link', ...note },
  memory: { id: 'record.id', authority: '工作区记忆 JSON', version: '文件修订' },
  taskPlan: { id: 'plan_id', authority: 'digest_plan', version: 'revision' },
  occurrence: { id: 'plan_trigger.id', authority: 'plan_trigger', version: 'generation' },
  trigger: { id: 'trigger_event.id', authority: 'trigger_event / trigger_disposition' },
  decision: { id: 'routing_decision.id', authority: 'routing_decision' },
  mandate: { id: 'work_mandate.id', authority: 'work_mandate' },
  work: { id: 'work_item.id', authority: 'work_item', version: 'revision' },
  skill: { id: 'skill_entry.id', authority: 'skill_entry', version: 'revision' },
  skillVersion: { id: 'skill_version.id', authority: 'skill_version' },
  workerRun: { id: 'worker_run.id', authority: 'worker_run / DSH' },
  skillRun: { id: 'skill_run.id', authority: 'skill_run / DSH' },
  operation: { id: 'action_operation.id', authority: 'action_operation / 平台' },
  delivery: { id: 'outbox.id', authority: 'outbox / 渠道接纳回执' },
};

export const actions = {
  ...workActions, ...panelSourceActions,
  confirmPlan: { kind: 'plan', role: 'calendar', input: 'daily_plan_confirm', authorization: '本次交互采用的主人原话',
    requires: '当前建议版本、重点、来源、选中项与取舍', handler: 'WorkPlanning.confirmPlan', proof: '采纳修订和选中项' },
  executeCandidate: { kind: 'candidateAction', role: 'local-panel', input: 'requestId, authorization',
    authorization: '主人单项授权，绑定笔记、版本、候选与最终参数', requires: '当前获批版本、远端核验、目标权限',
    handler: 'ontology.act/executeCandidate', proof: '行动授权、操作编号与实际结果' },
} as const;

export async function checkLedger(db: PaDb, workspaceId: string, owner: string) {
  const row = await readLedgerOwner(db);
  if (db.kind !== 'sqlite' || !workspaceId || row?.workspace_id !== workspaceId || row.owner_open_id !== owner)
    throw new Error('无法核对当前 SQLite 工作区与主人。');
}

export function fields(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

const identifier = (v: unknown) => typeof v === 'string' && v.trim() === v && !!v && !/[\x00-\x1f]/.test(v);

/** Strict decoding matters for historical queries: never drop a qualifier and silently return a different object. */
export function objectRef(workspaceId: string, input: unknown): ObjectRef {
  if (!fields(input) || !workspaceId || input.workspaceId !== workspaceId) throw new Error('对象不属于当前工作区。');
  if (!identifier(input.id) || typeof input.kind !== 'string' || !Object.hasOwn(contracts, input.kind)) throw new Error('对象类型或编号无效。');
  const rule = contracts[input.kind as ObjectKind];
  const allowed = ['workspaceId', 'kind', 'id', ...rule.keys ?? []];
  for (const [key, value] of Object.entries(input)) {
    if (key === 'version' && rule.version && (identifier(value) || (Number.isSafeInteger(value) && Number(value) >= 0))) continue;
    if (!allowed.includes(key) || !identifier(value)) throw new Error('对象限定或版本无效。');
  }
  if (input.kind === 'planItem' && (!input.itemId || !input.version)) throw new Error('请指定采纳版本与计划项。');
  return { ...input } as unknown as ObjectRef;
}

// Only trusted adapters supply the role and the bound business handler. A reference, a quoted
// instruction, or a role provided by an API caller cannot select a more privileged handler.
type ActionScope = { workspaceId: string; role: 'calendar' | 'tasks' | 'local-panel';
  check?: () => Promise<void>;
  run: (ref: ObjectRef, params: Record<string, unknown>) => Promise<unknown> };

export async function actOnObject(scope: ActionScope, action: unknown, input: unknown, params: unknown) {
  if (typeof action !== 'string' || !Object.hasOwn(actions, action) || !fields(params)) throw new Error('未知动作或参数不完整。');
  const rule = actions[action as keyof typeof actions], ref = objectRef(scope.workspaceId, input);
  if (scope.role !== rule.role || ref.kind !== rule.kind) throw new Error('当前身份或对象不允许此动作。');
  if (Object.hasOwn(workActions, action) || Object.hasOwn(panelSourceActions, action)) {
    if (!scope.check || (ref.kind === 'work' && (!Number.isSafeInteger(ref.version) || params.action !== action))
      || (ref.kind === 'workspace' && ref.id !== scope.workspaceId)) throw new Error('缺少有效的工作区、交办版本或调用授权。');
    await scope.check();
  }
  if (action === 'confirmPlan' && (!ref.version || ref.version !== params.expectedRevision)) throw new Error('请核对原计划版本。');
  if (action === 'executeCandidate' && (!ref.noteId || !ref.versionId || Object.keys(params).some(k => !['requestId', 'authorization'].includes(k))))
    throw new Error('缺少有效的行动授权。请核对笔记、版本、所选候选和最终参数。');
  return scope.run(ref, params);
}

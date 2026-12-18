import { panelSourceActions, workActions } from './ontology-business.js';
import type { PaDb } from './db.js';
import { readLedgerOwner } from './repo/ledger.js';
import { objectKinds, type ObjectKind, type ObjectRef, type ObjectView } from './ontology-types.js';
import { readMemoryObject } from './ontology-memory.js';
import { readNoteObject } from './ontology-notes.js';
import { assertPlanningAccess, readPlanningObject } from './ontology-planning.js';
import { readLedgerObject } from './ontology-records.js';
import type { CandidateSources } from './candidate-target.js';
import type { MemoryStore } from './memory.js';
import type { LedgerContext } from './ontology-projection.js';
import type { SourcePanelReads, SourcePanelVerification } from './source-panel.js';

interface Contract { id: string; authority: string; version?: string; keys?: readonly string[] }
const planning = 'work_planning_revision';
const platform = { id: 'object_id', authority: '平台原对象，按登记位置读取本地观测', keys: ['containerId', 'platform', 'identityKey'], version: 'observed_at' };
const note = { keys: ['noteId', 'versionId'], version: 'note_version.version' };
const contracts: Record<ObjectKind, Contract> = {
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

const actions = {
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

export function ontologyCatalog(workspaceId: string) {
  return { workspaceId, objects: objectKinds.map(kind => ({
    kind, workspaceId, visibility: '当前绑定的本地管理端', ...contracts[kind],
  })), actions: Object.entries(actions).map(([name, rule]) => ({ name, ...rule })) };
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

export async function readObject(workspaceId: string, input: unknown, resolve: (ref: ObjectRef) => Promise<ObjectView>) {
  const ref = objectRef(workspaceId, input);
  const view = await resolve({ ...ref });
  if (Object.keys(ref).some(key => view.ref[key as keyof ObjectRef] !== ref[key as keyof ObjectRef])
    || view.evidence.some(row => row.source.workspaceId !== workspaceId)
    || view.relations.some(row => row.target.workspaceId !== workspaceId || row.evidence.some(e => e.source.workspaceId !== workspaceId)))
    throw new Error('核对到的对象、版本或证据不符。');
  return view;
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


interface WorkspaceObjectContext extends LedgerContext {
  workspaceId: string;
  memory(): MemoryStore;
  checkMaterial(noteId: string): Promise<unknown>;
  candidates(): CandidateSources;
}

/** One read path for desktop objects and evidence from a verified workspace. */
export function readWorkspaceObject(context: WorkspaceObjectContext, input: unknown): Promise<ObjectView> {
  const { repos, registry, owner, workspaceId } = context;
  return readObject(workspaceId, input, async ref => {
    if (['focus', 'plan', 'acceptedPlan', 'planItem', 'review'].includes(ref.kind)) {
      const view = await readPlanningObject(repos, ref);
      await assertPlanningAccess(repos, view, registry);
      return view;
    }
    if (['noteVersion', 'reviewDecision', 'candidateAction', 'actionAuthorization'].includes(ref.kind)) {
      const version = await repos.notes.getVersion(ref.kind === 'noteVersion' ? ref.id : String(ref.versionId ?? ''));
      if (version) await context.checkMaterial(version.note_id);
      return readNoteObject(repos, owner, ref, context.candidates());
    }
    return ref.kind === 'memory' ? readMemoryObject(context.memory(), ref) : readLedgerObject(context, ref);
  });
}


/** The historical ontology action names share each owning source entry. */
export function panelSourceOperation(input: Record<string, unknown>, binding: string | null,
  read: Pick<SourcePanelReads, 'calendar' | 'todos'>, verify: Pick<SourcePanelVerification, 'calendar' | 'todos'>): Promise<unknown> | undefined {
  if (input.type !== 'ontology.act' || typeof input.action !== 'string' || !Object.hasOwn(panelSourceActions, input.action)) return;
  if (!fields(input.params)) throw new Error('请指定核对范围。');
  const payload = { ...input.params, workspaceBinding: binding }, request = { ref: input.ref };
  switch (input.action) {
    case 'calendar_history': return read.calendar(payload, request);
    case 'todo_history': return read.todos(payload, request);
    case 'calendar_verify': return verify.calendar(payload, request);
    case 'todo_verify': return verify.todos(payload, request);
  }
}

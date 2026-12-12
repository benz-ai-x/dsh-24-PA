import { isDeepStrictEqual } from 'node:util';
import { matchesOperationSource } from './ontology-sources.js';
import type { TriggerEventRow } from './repo/trigger-event.js';
import type { ActionOperationRow, WorkItemRow } from './repo/work.js';
import type { WorkMandate } from './repo/work-mandate.js';
import { sourceObjectId } from './repo/source-projection.js';
import { effectiveSources } from './source-config.js';
import type { SourceTarget } from './source-registry.js';
import { frozenTarget } from './source-write-proof.js';
import { todoObservation } from './source-todo-version.js';
import { taskPlanFingerprint } from './task-plan-access.js';
import { bindTodoInstruction, todoInstruction } from './todo-instruction.js';
import { selectTodo, todoLine, type TodoPage } from './todo-page.js';
import { wecomWallTime } from './wecom.js';
import { authorizeWorkAction } from './work-authorization.js';
import { quotedWork, singleWrite, verifiedRegistration, type ReferenceContext } from './work-reference.js';

export interface TodoReference {
  workId: string;
  runId: string;
  messageId: string;
  operationId?: string;
  guid: string;
  objectId: string;
  version: string;
  sourceTarget: SourceTarget;
}

const uncertain = () => new Error('原待办、回执、版本或授权无法核对，请重新查询后引用最新结果。');

export function todoGrant(mandate: WorkMandate, action: string, trigger: TriggerEventRow) {
  const { grant, sourceId, operationId } = singleWrite(mandate, action, 'todo');
  const instruction = grant.todoInstruction, reference = grant.todoReference;
  if (instruction?.action !== action
    || !isDeepStrictEqual(instruction, todoInstruction(action, mandate.ownerEvidence.ownerIntentRef.quote, trigger.occurred_at, instruction.timeZone))
    || (action === 'task_create' ? !!reference : reference?.sourceTarget.sourceId !== sourceId)) throw uncertain();
  return { grant, instruction, reference, sourceId, operationId };
}

// The journal copies this reference to the specific run that produced the message.
// Later runs can have different results without changing an earlier numbered list.
export function todoResult(item: WorkItemRow, evidence: { page: TodoPage } | { operation: ActionOperationRow }) {
  const binding = { workId: item.id, runId: item.active_worker_run_id, mandateId: item.mandate_id };
  if ('page' in evidence) {
    const record = { ...binding, text: evidence.page.text, page: evidence.page };
    return { ...record, digest: taskPlanFingerprint(record) };
  }
  const { id, params, receipt, status } = evidence.operation;
  const read = receipt?.todoReadback;
  const platform = params.sourceTarget?.platform === 'wecom' ? '企微' : '飞书';
  const heading = todoLine(`${platform} · ${params.sourceName} · ${params.summary ?? params.before?.body?.summary ?? '待办'}`);
  const deadline = read?.dueHasTime && read.dueAt
    ? `${wecomWallTime(new Date(read.dueAt), params.timeZone)} ${params.timeZone}` : read?.dueDate ?? '未设置';
  const state = read?.status === 'completed' ? '已完成' :
    ['completed', 'finished'].includes(read?.ownerStatus) ? '本人份额已完成，整项仍未完成' : '未完成';
  const text = status === 'succeeded' && read
    ? [heading, `截止时间 ${deadline}`, `平台状态 ${state}。工作成果需另行核对。`].join('\n')
    : `${heading}\n待核对，请先查看原操作结果，不要重复提交。`;
  const record = { ...binding, text, operationId: id, version: read?.version ?? null };
  return { ...record, digest: taskPlanFingerprint(record) };
}

function fromOperation(op: ActionOperationRow, item: WorkItemRow, mandate: WorkMandate, original: TriggerEventRow, selector: string) {
  const { receipt, params } = op;
  const target = frozenTarget(op), read = receipt?.todoReadback;
  if (!target || target.domain !== 'todo' || op.status !== 'succeeded' || op.work_item_id !== item.id
    || !receipt?.platformAccepted || !matchesOperationSource(op, target) || !isDeepStrictEqual(target, receipt.sourceTarget)
    || !read || !receipt.guid || receipt.guid !== read.guid || read.objectId !== receipt.objectId
    || sourceObjectId(target, read.guid) !== read.objectId || !Number.isFinite(Date.parse(read.observedAt))
    || !['create', 'update'].includes(params.kind) || receipt.kind !== params.kind
    || receipt.channel !== target.platform || receipt.sourceId !== target.sourceId
    || op.action !== (target.platform === 'feishu' ? 'task.' : 'wecom_todo.') + params.kind
    || !params.request || taskPlanFingerprint(params.request) !== params.requestHash) throw uncertain();
  const { instruction, sourceId, operationId, reference } = todoGrant(mandate, 'task_' + params.kind, original);
  const auth = params.request?._authorization;
  if (sourceId !== target.sourceId || op.id !== operationId || auth?.mandateId !== mandate.id || auth.decisionId !== mandate.decisionId
    || !isDeepStrictEqual(auth.ownerInput, item.owner_input) || !isDeepStrictEqual(auth.basis, mandate.ownerEvidence.ownerIntentRef)
    || (params.previousOperationId ?? null) !== (reference?.operationId ?? null)
    || (params.versionCheck?.expected ?? null) !== (reference?.version ?? null)
    || (reference && (!params.before?.active || todoObservation(target, params.before).version !== reference.version
      || reference.guid !== read.guid || reference.objectId !== read.objectId
      || !isDeepStrictEqual(reference.sourceTarget, target)))) throw uncertain();
  const expected = bindTodoInstruction(instruction, sourceId, { _authorization: auth }, reference);
  delete expected.action;
  if (!isDeepStrictEqual(params.request, { ...expected, _sourceTarget: target })) throw uncertain();
  const channel = target.platform === 'feishu' ? ['飞书'] : ['企微', '企业微信'];
  if (selector && ![params.sourceName, ...channel].includes(selector)) throw uncertain();
  return { operationId, guid: read.guid, objectId: read.objectId, sourceTarget: target, version: read.version as string };
}

export async function todoReference(context: ReferenceContext, trigger: TriggerEventRow, selector: string): Promise<TodoReference> {
  const { repos, config } = context;
  const { item, mandate, original } = await quotedWork(context, trigger, 'tasks');
  const messageId = (await repos.inbox.get(trigger.origin_event_id))?.payload?.parentMessageId;
  const delivery = await repos.routingReceipts.delivery(messageId);
  if (!delivery || item.delivery !== 'feishu:' + delivery.target || !delivery.dedup_key.startsWith('workitem:' + item.id + ':result:')) throw uncertain();
  const run = await repos.workerRuns.deliveredResult(item.id, delivery.dedup_key);
  const result = (run?.result_ref as { todoResult?: ReturnType<typeof todoResult> } | null)?.todoResult;
  if (!run || !result || result.mandateId !== mandate.id || result.runId !== run.id || result.workId !== item.id
    || run.snapshot.workspaceId !== trigger.workspace_id || run.snapshot.delivery !== item.delivery || run.snapshot.role !== item.role
    || run.result !== result.text || delivery.content.text !== `「${item.title}」已完成：\n${result.text}`) throw uncertain();
  const { digest, ...record } = result;
  if (digest !== taskPlanFingerprint(record)) throw uncertain();

  const ops = await repos.operations.todoWritesForWork(item.id);
  const op = ops[0];
  const page = 'page' in result ? result.page : null;
  if (page ? ops.length || page.text !== result.text || mandate.capabilities.some(g => g.effect === 'write')
    : !op || ops.length !== 1 || !isDeepStrictEqual(todoResult({ ...item, active_worker_run_id: run.id }, { operation: op }), result)) throw uncertain();
  const chosen = page ? selectTodo(page, selector) : fromOperation(op!, item, mandate, original, selector);
  const target = chosen.sourceTarget;
  if (!/^[a-f0-9]{64}$/.test(chosen.version)) throw uncertain();
  const registration = await verifiedRegistration(context, target);
  const verdict = authorizeWorkAction({ action: page ? 'task_list' : 'task_' + op!.params.kind, args: { sourceId: target.sourceId },
    mandate, owner: item.owner_input ?? null, decisionId: item.decision_id, mandateState: item.mandate_state,
    registrations: [registration], sources: effectiveSources(config) });
  if (!verdict.allowed) throw uncertain();
  return { workId: item.id, runId: run.id, messageId, ...chosen };
}

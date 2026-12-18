import { formatLocalWallTime } from './calendar-time.js';
import { isDeepStrictEqual } from 'node:util';
import type { TriggerEventRow } from './repo/trigger-event.js';
import type { ActionOperationRow, WorkItemRow } from './repo/work.js';
import type { WorkMandate } from './repo/work-mandate.js';
import { sourceObjectId, effectiveSources, type SourceConfiguration } from './source-config.js';
import type { SourceRegistry, SourceTarget } from './source-registry.js';
import { verifiedReceiptTarget } from './source-write-proof.js';
import { todoObservation, type TodoObservation } from './source-todo-version.js';
import { jsonFingerprint } from './util.js';
import { bindTodoInstruction, matchesTodoCreation, todoInstruction, type TodoInstruction } from './todo-instruction.js';
import { selectTodo, todoLine, todoLocator, todoPeople, type TodoPage } from './todo-page.js';
import { todoPlatform } from './todo-selector.js';
import { authorizeWorkAction, matchesOwnerEvidence } from './work-authorization.js';
import { quotedWork, singleWrite, verifiedRegistration, type ReferenceContext } from './work-reference.js';
import { WeixinReference } from './weixin-reference.js';

export interface TodoReference {
  workId: string;
  runId: string;
  /** Null when the owner supplied the work number instead of a native quote. */
  messageId: string | null;
  operationId?: string;
  assigneeCount: number;
  guid: string;
  objectId: string;
  version: string;
  sourceTarget: SourceTarget;
}

const uncertain = () => new Error('原待办、回执、版本或授权无法核对，请重新查询后引用最新结果。');

export function todoGrant(mandate: WorkMandate, action: string, trigger: TriggerEventRow, sources: SourceConfiguration) {
  const { grant, sourceId, operationId } = singleWrite(mandate, action, 'todo');
  const instruction = grant.todoInstruction, reference = grant.todoReference;
  if (instruction?.action !== action || (action === 'task_create' ? !!reference : reference?.sourceTarget.sourceId !== sourceId))
    throw uncertain();
  if (!matchesOwnerEvidence(trigger, mandate.ownerEvidence, grant.basis)) throw uncertain();
  const { quote } = mandate.ownerEvidence.ownerIntentRef;
  const matches = action === 'task_create'
    ? matchesTodoCreation(instruction, quote, trigger.occurred_at, sources, sourceId)
    : isDeepStrictEqual(instruction, todoInstruction(action, quote, trigger.occurred_at, instruction.timeZone, trigger.source, instruction.evidence));
  if (!matches) throw uncertain();
  return { grant, instruction, reference, sourceId, operationId };
}

/** The original list establishes the object version. A create pins its target before dispatch. */
export function bindGrantedTodoWrite(context: () => ReferenceContext, trigger: TriggerEventRow, mandate: WorkMandate,
  action: string, params: Record<string, unknown>, sources: SourceConfiguration) {
  const { instruction, reference, sourceId, operationId } = todoGrant(mandate, action, trigger, sources);
  const args = bindTodoInstruction(instruction, sourceId, params, reference);
  if (reference) args._sourceTarget = reference.sourceTarget;
  return {
    args, operationId, timeZone: instruction.timeZone,
    expectedVersion: reference?.version, previousOperationId: reference?.operationId,
    verifyReference: async () => !reference ||
      isDeepStrictEqual(reference, await todoReference(context(), trigger, instruction.selector)),
    targetForCreate: (registry: Pick<SourceRegistry, 'bind'>) =>
      reference ? undefined : registry.bind('todo', { sourceId }, 'create'),
  };
}

function todoHeading({ params }: ActionOperationRow) {
  const platform = params.sourceTarget?.platform === 'wecom' ? '企微' : '飞书';
  const effect = params.kind === 'create' ? '新建' : params.kind === 'update' ? '改期'
    : params.effect === 'self' ? '完成本人份额' : '完成整项';
  return todoLine(`${effect} · ${platform} · ${params.sourceName} · ${params.summary ?? params.before?.body?.summary ?? '待办'}`);
}

// The journal copies this reference to the specific run that produced the message.
// Later runs can have different results without changing an earlier numbered list.
export function todoResult(item: WorkItemRow, evidence: { page: TodoPage } | { operation: ActionOperationRow; verification: unknown }) {
  const binding = { workId: item.id, runId: item.active_worker_run_id, mandateId: item.mandate_id };
  if ('page' in evidence) {
    const record = { ...binding, text: evidence.page.text, page: evidence.page };
    return { ...record, digest: jsonFingerprint(record) };
  }
  const { id, params, receipt, status } = evidence.operation;
  const read = receipt?.todoReadback as TodoObservation | undefined;
  const verification = evidence.verification;
  const checked = verification && typeof verification === 'object' && 'state' in verification ? verification.state : null;
  const verified = status === 'succeeded' && !!read && checked === 'verified';
  const deadline = read?.dueHasTime && read.dueAt
    ? `${formatLocalWallTime(new Date(read.dueAt), params.timeZone)} ${params.timeZone}` : read?.dueDate ?? '未设置';
  const state = read?.status === 'completed' ? '已完成' :
    ['completed', 'finished'].includes(read?.ownerStatus ?? '') ? '本人份额已完成，整项仍未完成' : '未完成';
  const lines = [todoHeading(evidence.operation)];
  if (receipt?.guid) lines.push(todoLocator(receipt.guid, receipt.url));
  if (verified && read) {
    lines.push(`负责人 ${todoPeople(read.assignees, params.sourceTarget.identity.ownerId) || '未核实'} · 截止时间 ${deadline}`,
      `平台状态 ${state}。工作成果需另行核对。`);
    if (params.channel === 'wecom' && (params.due?.dueAt || params.due?.dueDate)) lines.push('企微可能按截止时间提醒，24私助未另建提醒。');
  } else {
    const reason = checked === 'mismatch' ? '当前读回与原请求或首次核验有差异' : '尚未核实当前结果';
    if (checked === 'mismatch' && verification && typeof verification === 'object' && 'differences' in verification
      && Array.isArray(verification.differences)) lines.push(...verification.differences.map(todoLine));
    lines.push(`${receipt?.platformAccepted ? '平台已接收，' : ''}${reason}。请到原平台核对，不要重复提交。`);
  }
  const record = { ...binding, text: lines.join('\n'), operationId: id, version: verified ? read!.version : null };
  return { ...record, digest: jsonFingerprint(record) };
}

export function todoPending(op: ActionOperationRow) {
  const ref = op.params.guid ? '\n' + todoLocator(op.params.guid, op.params.before?.locator?.url) : '';
  return `${todoHeading(op)}${ref}\n操作编号 ${op.id}\n待核对。请到原平台查看这次待办操作，暂时不要重复提交。`;
}

const missingTurn = '\n执行回合未正常结束，以上为平台核验结果，请勿重复提交。';

// A model turn can end normally even if a platform call was interrupted. A task
// write needs its own confirmed outcome before the owner sees a success.
export async function todoCompletion(repos: ReferenceContext['repos'], item: WorkItemRow, turnFailed: boolean) {
  if (item.role !== 'tasks' || !item.mandate_id) return;
  const todo = item.result_ref?.todoResult as ReturnType<typeof todoResult> | undefined;
  if (todo && todo.workId === item.id && todo.runId === item.active_worker_run_id && todo.mandateId === item.mandate_id) {
    const { digest, ...record } = todo;
    if (item.mandate_state !== 'active' || digest !== jsonFingerprint(record)) {
      return { output: '授权或原记录已变化，请核对后重新查询。', failed: true };
    }
    if (!('operationId' in todo)) return turnFailed ? undefined : { output: todo.text, failed: false };
    return { output: todo.text + (turnFailed && todo.version ? missingTurn : ''), failed: !todo.version };
  }
  const mandate = (await repos.workMandates.forWork(item.id))?.snapshot;
  if (!mandate?.capabilities.some(grant => grant.todoInstruction)) return;
  const [op] = await repos.operations.todoWritesForWork(item.id);
  if (item.execution_scope?.input === 'followup' && op?.receipt?.todoReadback) return;
  const output = op && op.status !== 'failed'
    ? todoPending(op)
    : '尚未确认这次待办操作成功，请核对原指令和授权。';
  return { output, failed: true };
}

export function todoScopeQuestion(instruction: TodoInstruction, reference: TodoReference) {
  if (instruction.action !== 'task_complete' || reference.assigneeCount <= 1) return;
  if (instruction.effect === 'whole' || (instruction.effect === 'self' && reference.sourceTarget.platform === 'wecom')) return;
  if (instruction.effect === 'self') return '这条待办有多个负责人，尚未操作。请在飞书原件上完成本人的份额。';
  const self = reference.sourceTarget.platform === 'wecom'
    ? '只完成自己的份额请在原话后加“只完成我的部分”。'
    : '只完成自己的份额请在飞书原件上办理。';
  return `这条待办有多个负责人，尚未操作。${self}完成全部请加“确认完成整项”。请重新引用原列表或改期结果，保留原来的选项和完成指令。`;
}

function fromOperation(op: ActionOperationRow, item: WorkItemRow, mandate: WorkMandate, original: TriggerEventRow, selector: string, sources: SourceConfiguration) {
  const { receipt, params } = op;
  const target = verifiedReceiptTarget(op), read = receipt?.todoReadback;
  if (!target || target.domain !== 'todo' || op.status !== 'succeeded' || op.work_item_id !== item.id
    || !receipt?.platformAccepted
    || !read || !receipt.guid || receipt.guid !== read.guid || read.objectId !== receipt.objectId
    || sourceObjectId(target, read.guid) !== read.objectId || !Number.isFinite(Date.parse(read.observedAt))
    || !['create', 'update'].includes(params.kind) || receipt.kind !== params.kind
    || receipt.channel !== target.platform || receipt.sourceId !== target.sourceId
    || op.action !== (target.platform === 'feishu' ? 'task.' : 'wecom_todo.') + params.kind
    || !params.request || jsonFingerprint(params.request) !== params.requestHash) throw uncertain();
  const { instruction, sourceId, operationId, reference } = todoGrant(mandate, 'task_' + params.kind, original, sources);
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
  const channel = todoPlatform(selector);
  if (selector && (channel ? channel !== target.platform : selector !== params.sourceName || /^\d+$/u.test(selector))) throw uncertain();
  return { operationId, assigneeCount: read.assignees.length, guid: read.guid, objectId: read.objectId, sourceTarget: target, version: read.version as string };
}

async function deliveredTodo(context: ReferenceContext, { item, identity }: Awaited<ReturnType<typeof quotedWork>>,
  payload: { replyTo?: string | null; parentMessageId?: string; numberedIntent?: { state: string; workId: string } } | undefined) {
  const { repos } = context;
  if (identity) {
    const wx = new WeixinReference(repos, context.workspaceId, identity);
    const messageId = payload?.replyTo;
    if (messageId === undefined) throw uncertain();
    const intent = payload?.numberedIntent;
    if (messageId === null && intent !== undefined && intent?.workId !== item.id) {
      throw new Error('此消息未核验为该交办的补充，请引用已送达的待办结果。');
    }
    const result = messageId === null ? await wx.numberedResult(item.id) : await wx.message(messageId);
    if (result?.kind !== 'result' || result.workItemId !== item.id)
      throw new Error('无法核对唯一送达的待办结果，请引用已送达的列表或重新查询后再办理。');
    return { run: result.run, messageId, text: result.text };
  }
  const messageId = payload?.parentMessageId;
  if (!messageId) throw uncertain();
  const delivery = await repos.routingReceipts.delivery(messageId);
  if (!delivery || item.delivery !== 'feishu:' + delivery.target || !delivery.dedup_key.startsWith('workitem:' + item.id + ':result:')) throw uncertain();
  const run = await repos.workerRuns.deliveredResult(item.id, delivery.dedup_key);
  return { run, messageId, text: delivery.content.text };
}

export async function todoReference(context: ReferenceContext, trigger: TriggerEventRow, selector: string,
  otherSelectors: readonly string[] = []): Promise<TodoReference> {
  const { repos, config } = context;
  const payload = (await repos.inbox.get(trigger.origin_event_id))?.payload;
  if (trigger.source === 'weixin' && payload?.replyTo === null
    && payload.numberedIntent !== undefined && payload.numberedIntent?.state !== 'supplement') {
    throw new Error('此消息未核验为该交办的补充，请引用已送达的待办结果。');
  }
  const quoted = await quotedWork(context, trigger, 'tasks');
  const { item, mandate, original } = quoted;
  const { run, messageId, text } = await deliveredTodo(context, quoted, payload);
  const result = (run?.result_ref as { todoResult?: ReturnType<typeof todoResult> } | null)?.todoResult;
  if (!run || !result || result.mandateId !== mandate.id || result.runId !== run.id || result.workId !== item.id
    || run.snapshot.workspaceId !== trigger.workspace_id || run.snapshot.delivery !== item.delivery || run.snapshot.role !== item.role
    || (run.result !== result.text && !('version' in result && result.version && run.result === result.text + missingTurn))
    || text !== `「${item.title}」已完成：\n${run.result}`) throw uncertain();
  const { digest, ...record } = result;
  if (digest !== jsonFingerprint(record)) throw uncertain();

  const ops = await repos.operations.todoWritesForWork(item.id);
  const op = ops[0];
  const page = 'page' in result ? result.page : null;
  if (page ? ops.length || page.text !== result.text || mandate.capabilities.some(g => g.effect === 'write')
    : !op || ops.length !== 1 || !('version' in result) || !result.version
      || !isDeepStrictEqual(todoResult({ ...item, active_worker_run_id: run.id }, { operation: op, verification: { state: 'verified' } }), result)) throw uncertain();
  const sources = effectiveSources(config);
  const select = (name: string) => page ? selectTodo(page, name) : fromOperation(op!, item, mandate, original, name, sources);
  const chosen = select(selector);
  if (otherSelectors.some(other => other === selector || select(other).objectId === chosen.objectId)) {
    throw new Error('同一条原待办有多项相同范围的变更，请确认最终要办理哪一项。');
  }
  const target = chosen.sourceTarget;
  if (!/^[a-f0-9]{64}$/.test(chosen.version)) throw uncertain();
  const registration = await verifiedRegistration(context, target);
  const verdict = authorizeWorkAction({ action: page ? 'task_list' : 'task_' + op!.params.kind, args: { sourceId: target.sourceId },
    mandate, owner: item.owner_input ?? null, decisionId: item.decision_id, mandateState: item.mandate_state,
    registrations: [registration], sources });
  if (!verdict.allowed) throw uncertain();
  return { workId: item.id, runId: run.id, messageId, ...chosen };
}

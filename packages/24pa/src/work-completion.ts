import type { ContentBlock, DshContext, DshSession, SessionEvent, SessionHeader } from './host.js';
import { agentRelayBody, consumedTurn, isDelegatedInputSource, readHostSession } from './host-turn.js';
import type { WorkExecutionScope, WorkItemRow } from './repo/work.js';
import type { LaunchIntent, LaunchRead } from './run-admission.js';
import { sessionUntouched } from './launch-recovery.js';
import type { RunInput } from './skill-run-host.js';
import type { NewOutbox } from './repo/outbox.js';
import { sameWeixinIdentity, splitWeixinText } from './weixin-protocol.js';

/** How the owner, or the session that asked, hears how one work item ended: the result goes back the way the
 * item came, in the same words whichever executor did the work. `source` is what the result cites. */
export function workResultDelivery(row: WorkItemRow, result: { failed: boolean; output: string; dedupKey: string; source?: string }): NewOutbox | NewOutbox[] {
  const { failed, output, dedupKey } = result, source = result.source ?? '';
  if (row.origin === 'weixin') {
    if (!row.delivery_target) throw new Error('微信事项缺少原结果目标，保留结果待核对。');
    const input = row.execution_scope?.ownerInput ?? row.owner_input;
    const inboxEventId = input?.kind === 'weixin' && input.remoteIdentity && sameWeixinIdentity(input.remoteIdentity, row.delivery_target) ? input.sourceId : undefined;
    return splitWeixinText(`「${row.title}」${failed ? '未完成' : '已完成'}：\n${output}${source}`).map((part, index) => ({
      dedupKey: `${dedupKey}:segment:${index}`, channel: 'weixin' as const, target: row.delivery_target!.ownerId,
      kind: 'text' as const, content: { text: part }, deliveryTarget: row.delivery_target!,
      association: { workItemId: row.id, workerRunId: row.active_worker_run_id ?? undefined,
        inboxEventId }, segmentGroup: dedupKey, segmentIndex: index,
    }));
  }
  return row.origin === 'local'
    ? { dedupKey, channel: 'local', target: row.parent_session_id, kind: 'text', content: { text: `[事项回传]「${row.title}」${failed ? '未完成' : '已完成'}；请向本人汇报要点与出处。\n\n${output}${source}` } }
    : { dedupKey, channel: 'feishu', target: row.delivery.replace(/^feishu:/, ''), kind: 'text', content: { text: `「${row.title}」${failed ? '未完成' : '已完成'}：\n${output}${source}` } };
}

/** What tells the owner that a managed business Skill run ended for work the isolated message entry accepted
 * (#350). A Skill run keeps its own result; only work that came in through the entry has an owner waiting
 * for it, at the target fixed when its message arrived. Null when there is nothing to send: another run's
 * item, or a success that said nothing. */
export function dispatchedResult(item: WorkItemRow, result: { failed: boolean; output: string; key: string }): NewOutbox | NewOutbox[] | null {
  if (!item.decision_id) return null;
  if (!result.failed && !result.output.trim()) return null;
  return workResultDelivery(item, { failed: result.failed, output: result.output, dedupKey: result.key });
}

/** The text of an execution input's marker block; ownership is decided by
 *  comparing against exactly this. */
export function executionMarker(executionId: string): string {
  return `[24PA execution: ${executionId}]`;
}

/** The marker is part of the exact native input, not assistant output. The
 * durable intent is committed before sending it; a returned messageId alone
 * would leave a crash window between native acceptance and the DB receipt. */
export function workExecutionContent(item: WorkItemRow): ContentBlock {
  if (!item.execution_id) throw new Error('事项缺少持久执行关联。');
  return { type: 'text', text: executionMarker(item.execution_id) };
}

/** The text of the plugin's own recovery wake after a restart: it names, by native id, an input the host already
 *  holds, and carries no instruction of its own. */
export const recoverInputMarker = (id: string) => `[24PA recover input: ${id}]`;

/** The input a host message names as a recovery wake, or null when it is none: it came from the session that asked
 *  for the run, and its whole content is the one marker. */
export function recoverInputId(message: { content?: ContentBlock[]; source?: { kind?: string; senderSessionId?: string } }, parentSessionId: string): string | null {
  const body = agentRelayBody(message, parentSessionId);
  const text = body?.length === 1 && body[0]?.type === 'text' ? body[0].text : undefined;
  return typeof text === 'string' ? /^\[24PA recover input: ([^\]\r\n]+)\]$/.exec(text)?.[1] ?? null : null;
}

/** Whether a host message is one of a work item's execution inputs: it carries
 *  the execution marker from an origin the scope accepts. */
export function isWorkExecutionInput(
  message: { content?: ContentBlock[]; source?: { kind?: string; senderSessionId?: string } },
  executionId: string,
  scope: Pick<WorkExecutionScope, 'input' | 'parentSessionId'>,
): boolean {
  return !!message.content?.some(block => block.type === 'text' && block.text === executionMarker(executionId))
    && isDelegatedInputSource(message.source, scope.input, scope.parentSessionId);
}

/** The persisted session and the host's exact inputs carrying this launch's marker. */
export async function readLaunchEvidence(host: DshContext, intent: LaunchIntent,
  ownsSkillInput: (runId: string) => Promise<((message: RunInput) => boolean) | undefined>): Promise<LaunchRead> {
  const session = await readHostSession(host, intent.childSessionId);
  if (!session) return { session: { found: false, matchesRun: false, executionInputs: [] }, messages: {} };
  const skillInput = intent.executor === 'skill' ? await ownsSkillInput(intent.runId) : undefined;
  const workerScope = { input: 'start' as const, parentSessionId: intent.parentSessionId };
  const owns = (message: RunInput): boolean => intent.executor === 'worker'
    ? isWorkExecutionInput(message, intent.id, workerScope)
    : skillInput?.(message) === true;
  const messages: Record<string, unknown> = {};
  for (const event of session.ownEvents()) {
    const inputs: RunInput[] = event.type === 'user/message' ? [event.data] : event.type === 'agent/inbox/spliced' ? event.data.inserted ?? [] : [];
    for (const message of inputs) if (typeof message?.id === 'string' && owns(message)) messages[message.id] = message;
  }
  const parent = session.header.parentSession, parentId = typeof parent === 'string' ? parent : parent?.id;
  return { session: { found: true, executionInputs: Object.keys(messages),
    matchesRun: session.id === intent.childSessionId && parentId === intent.parentSessionId && session.header.cwd === intent.workspacePath }, messages };
}

export function untouchedWorkerSession(item: WorkItemRow, session: DshSession | null): boolean {
  const { execution_id: execution, parent_session_id: parent } = item;
  return !!session && !!execution && !!parent && sessionUntouched(session.ownEvents(), message =>
    isWorkExecutionInput(message, execution, { input: 'start', parentSessionId: parent }));
}

export type WorkCompletion =
  /** `input`: the session holds exactly one input of the execution, and this is its native id — what a restart
   *  puts on record as the run's receipt where the ledger has none (#351's rule, for a start that kept no claim). */
  | { kind: 'pending'; input?: string }
  /** `interrupted`: the one end there is closed a turn that was cut off; `cutOff`: the turn that ended was aborted
   *  by a stop, the plugin's own going away. A restart that finds either is not finding a result. An abort from
   *  the host is the user's, and is not marked: the work was stopped. `absent`: the host's store has no session of
   *  the run at all — as a process lost before its flush leaves one — so nothing of it can have run (#346). */
  | { kind: 'unproven'; reason: string; interrupted?: true; absent?: true }
  | { kind: 'complete'; executionId: string; generation: number; turn: number; output: string; failure?: string; cutOff?: true };

/** What a restart finds when a run was cut short: its input with the host and no turn at an end that decides
 *  anything, a turn a lost process left open, or a turn a stop aborted. None says how the work stood. */
export const cutShort = (evidence: WorkCompletion): boolean =>
  evidence.kind === 'pending' || (evidence.kind === 'unproven' && evidence.interrupted === true) || (evidence.kind === 'complete' && evidence.cutOff === true);

/** What a restart finds of a run whose session the host kept none of: nothing of it can have run, so where nothing
 *  else of it is on record its work is started again, not gone on with (#346). */
export const neverRan = (evidence: WorkCompletion): boolean => evidence.kind === 'unproven' && evidence.absent === true;

/** The end of a turn cut short before it could finish: the host's closing, as it restores a session, of a turn a
 *  lost process left open, or the abort of the plugin's own going away. */
const cutShortEnd = (event: SessionEvent): boolean => {
  const reason = event.data.reason;
  return reason?.kind === 'interrupted' || (reason?.kind === 'aborted' && reason.reason?.kind === 'parent');
};

/** Read-only host adapter. No Agent resolution, model input, or private log
 * writes are permitted here. Live flush and cold reads share one verifier. */
export interface WorkContinuation { messageId?: string | null; consumedAt: string }
export class WorkCompletionHistory {
  constructor(private readonly ctx: DshContext, private readonly continuations: (item: WorkItemRow) => Promise<WorkContinuation[]> = async () => []) {}

  async checkpoint(session: DshSession): Promise<void> {
    if (!await this.ctx.sessions.flush(session)) throw new Error('宿主没有持久化监听者，原回合结算等待持久化确认。');
  }

  async read(item: WorkItemRow): Promise<WorkCompletion> {
    const childId = item.child_session_id ?? item.id;
    const live = this.ctx.sessions.get?.(childId);
    if (live) {
      try {
        await this.checkpoint(live);
        return verifyWorkCompletion(item, live, await this.continuations(item));
      } catch (error) {
        // A closed write handle has drained its log. Only a retired Session
        // may use the not-live fallback; other checkpoint failures stay visible.
        const closed = error instanceof Error && error.name === 'SessionHandleClosedError';
        const retired = error instanceof Error && this.ctx.sessions.get?.(childId) !== live
          && error.message === `session "${childId}" is not live in this store`;
        if (!closed && !retired) throw error;
      }
    }
    const persistence = this.ctx.get('sessionPersistence') as {
      open?(id: string, access: 'read'): Promise<{ header: SessionHeader & { id: string }; inheritedEventCount: number;
        read(start: number): Promise<{ events: SessionEvent[] }>; close(): Promise<void> }>;
    } | null;
    if (!persistence?.open) return { kind: 'unproven', reason: '宿主未提供公开持久历史读取能力，请核对原事项结果。' };
    let handle: Awaited<ReturnType<NonNullable<typeof persistence.open>>> | undefined;
    try {
      handle = await persistence.open(childId, 'read');
      const { events } = await handle.read(0);
      const inheritedEventCount = handle.inheritedEventCount;
      return verifyWorkCompletion(item, { id: handle.header.id, header: handle.header,
        ownEvents: () => events.slice(inheritedEventCount) }, await this.continuations(item));
    } catch (error) {
      const name = (error as Error).name;
      if (['SessionPersistenceNotFoundError', 'SessionPersistenceCorruptionError', 'SessionFormatUnsupportedError'].includes(name)) {
        // Only a session the store has none of is one nothing can have run in. One it cannot read back may have.
        return { kind: 'unproven', reason: '原生持久历史缺失、损坏或格式无法核验，请先核对原事项结果。', ...(name === 'SessionPersistenceNotFoundError' ? { absent: true as const } : {}) };
      }
      throw error;
    } finally { await handle?.close(); }
  }
}

function verifyWorkCompletion(item: WorkItemRow, session: DshSession, continuations: WorkContinuation[]): WorkCompletion {
  const scope = item.execution_scope;
  const parent = session.header.parentSession;
  const parentId = typeof parent === 'string' ? parent : parent?.id;
  if (!item.execution_id || !scope || scope.generation !== (item.recovery_gen ?? 0)
    || scope.parentSessionId !== item.parent_session_id || scope.childSessionId !== (item.child_session_id ?? item.id)
    || session.id !== scope.childSessionId || parentId !== scope.parentSessionId || session.header.cwd !== scope.workspacePath) {
    return { kind: 'unproven', reason: '原回合的工作区、父子会话或代次无法核实，请核对原事项结果。' };
  }
  const events = session.ownEvents();
  const executionId = item.execution_id;
  const accepted = new Set<string>(), wakes = new Set<string>();
  const checkInput = (message: any) => {
    if (typeof message?.id !== 'string') return;
    if (isWorkExecutionInput(message, executionId, scope)) accepted.add(message.id);
    // A recovery wake names an input this execution was given: a turn that takes it goes on with the same work.
    else if (accepted.has(recoverInputId(message, scope.parentSessionId) ?? '')) wakes.add(message.id);
  };
  for (const event of events) {
    if (event.type === 'user/message') checkInput(event.data);
    if (event.type === 'agent/inbox/spliced') (event.data.inserted ?? []).forEach(checkInput);
  }
  if (accepted.size > 1) return { kind: 'unproven', reason: '同一执行标识对应多个宿主输入，需核对实际执行结果。' };
  if (!accepted.size) return { kind: 'pending' };
  const input = accepted.values().next().value as string;
  const continuationIds = new Set([...continuations.map(row => row.messageId).filter(Boolean), ...wakes]);
  const ends = events.filter(event => event.type === 'turn/end' && Number.isInteger(event.data.turn)
    && [...consumedTurn(session, event.data.turn).messageIds].some(id => accepted.has(id) || continuationIds.has(id)));
  // The first turn that took the work to a successful end completed it. A turn a lost process or a stop cut short
  // is closed as interrupted or aborted, and the input is then taken again or the run goes on by a wake: the
  // closing of such a turn, before the last end, is history — not a result, and not a second completion.
  const done = ends.findIndex(event => event.data.reason?.kind === 'completed');
  let settled = done === -1 ? ends : ends.slice(done, done + 1);
  if (done === -1) {
    settled = settled.filter(event => {
      // A durable consumed budget grant proves a later request belongs to this
      // same execution. Earlier rejected/error turns remain history, not a
      // second completion. Never replace an earlier successful completion.
      const kind = event.data.reason?.kind, endedAt = event.time;
      return !(['blocked', 'error'].includes(kind) && typeof endedAt === 'number'
        && continuations.some(row => Date.parse(row.consumedAt) > endedAt));
    });
    const last = settled.at(-1);
    settled = settled.filter((event, index) => index === settled.length - 1 || !cutShortEnd(event));
    // A turn that started after a cut-short end is still open: as a first turn in flight, it has said nothing yet.
    const lastStart = events.findLastIndex(event => event.type === 'turn/start');
    if (last && cutShortEnd(last) && lastStart > Math.max(events.findLastIndex(event => event.type === 'turn/end'), events.indexOf(last))) {
      return { kind: 'pending', input };
    }
  }
  if (!settled.length) return { kind: 'pending', input };
  if (settled.length !== 1) return { kind: 'unproven', reason: '同一输入的完成回合不唯一，请核对实际执行结果。' };
  const terminal = settled[0]!;
  const kind = terminal.data.reason?.kind;
  if (!['completed', 'error', 'aborted', 'blocked', 'max-tokens'].includes(kind)) {
    return { kind: 'unproven', reason: '原回合只有中断或无法识别的结束记录，不能证明任务完成。', ...(kind === 'interrupted' ? { interrupted: true as const } : {}) };
  }
  const messages = events.filter(event => event.type === 'assistant/message' && event.data.turn === terminal.data.turn && !event.data.interrupted);
  const output = ((messages.at(-1)?.data.message?.content ?? []) as ContentBlock[])
    .filter(block => block.type === 'text').map(block => String(block.text ?? '')).join('\n').trim();
  const failure = kind !== 'completed' ? String(terminal.data.reason?.error?.message ?? `Worker 回合未正常完成（${kind}）`)
    : !output ? 'Worker 未产生结果' : undefined;
  return { kind: 'complete', executionId: item.execution_id, generation: scope.generation,
    turn: terminal.data.turn, output, ...(failure ? { failure } : {}), ...(cutShortEnd(terminal) ? { cutOff: true as const } : {}) };
}

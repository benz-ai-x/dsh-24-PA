import type { ModelBudgets } from './model-budgets.js';
import type { DshAgent, DshSession } from './host.js';
import type { Repos } from './repo.js';
import { isPlanReadWork } from './accepted-plan-result.js';
import { calendarReadMetadata, hasCalendarReturn, planReadMetadata } from './run-history.js';
import type { RunInput, RunToolCall, RunToolResult } from './skill-run-host.js';
import { SkillRunClock } from './skill-run-clock.js';
import { beginRunAttempt, canFinishDispatchedStep, blockRun, clearRunBlock, runControlSummary } from './run-control.js';
import { executionMarker, isWorkExecutionInput, recoverInputId } from './work-completion.js';
import { canceledInputIds, consumedTurn, turnHasModelInput } from './host-turn.js';
import type { WorkerInputRow } from './repo/worker-run.js';
import { messageDeniedBeforeDispatch } from './business-tool-scope.js';
import type { CalendarProof } from './calendar-read-result.js';

/** What the Worker is told when its run goes on after a restart cut its turn off: the work is the one already before it. */
const RECOVERY_NOTE = '服务重启打断了上一回合，这项交办还没有办完。请沿上面的交办接着办：先核对上一回合已发出的动作及其外部结果，已成功的不要重复执行，结果未知的先查清；办完按原要求交回。';

interface WorkerScope {
  on(event: 'agent/request', listener: (payload: { agent: DshAgent; turn: number; step: number }, next: () => Promise<unknown>) => Promise<unknown>): void;
  on(event: 'agent/pre-step', listener: (payload: { agent: DshAgent; messages: RunInput[] }, next: () => Promise<unknown>) => Promise<unknown>): void;
  on(event: 'tools/execute', listener: (call: RunToolCall, next: () => Promise<RunToolResult>) => Promise<unknown>): void;
  on(event: 'tools/result', listener: (call: RunToolCall, result: RunToolResult) => Promise<void>): void;
}
function resultStatus(call: RunToolCall, result: RunToolResult): 'succeeded' | 'failed' | 'unknown' {
  const business = result.value as { status?: unknown; businessExecuted?: unknown } | undefined;
  const rejected = call.name === 'pa24_work' && business?.status === 'rejected' && business.businessExecuted === false;
  if (result.error?.info?.code === 'ABORTED_BEFORE_DISPATCH') return 'failed';
  return (result.isError || call.signal.aborted) ? 'unknown' : rejected ? 'failed' : 'succeeded';
}

/** Observes the existing native Worker. It never starts another model or
 * reassigns the Skill execution engine's session ownership. */
export class WorkerRuns {
  private readonly clock: SkillRunClock;
  private readonly activeCalls = new Set<string>();
  private readonly callKeys = new WeakMap<RunToolCall, { runId: string; key: string; calendar?: CalendarProof }>();
  private readonly seenDenials = new WeakSet<RunToolCall>();
  private readonly blocked = new Set<string>();
  private readonly revived = new Set<string>();
  constructor(private readonly deps: {
    budget?: ModelBudgets;
    calendarRead?(value: unknown): Promise<CalendarProof | undefined>;
    lease?<T>(work: () => Promise<T>): Promise<T>;
    context(): { repos: Repos; path: string; binding: string } | null;
    allowed(role: string): boolean;
    authorizeTool?(item: import('./repo.js').WorkItemRow, name: string): Promise<void>;
    expire(workId: string): Promise<void>;
    cancel?(workId: string): Promise<void>;
  }) {
    this.clock = new SkillRunClock(async id => {
      const context = this.deps.context(), run = await context?.repos.workerRuns.get(id);
      if (run && ['running', 'waiting'].includes(run.status)) await this.deps.expire(run.work_item_id);
    });
  }
  dispose(): void { this.clock.dispose(); this.revived.clear(); }
  private async recordResult(owned: NonNullable<Awaited<ReturnType<WorkerRuns['owned']>>>, call: RunToolCall, result: RunToolResult, runId: string, key: string, status = resultStatus(call, result)): Promise<void> {
    if (status === 'unknown') { this.blocked.add(runId); this.clock.disarm(runId); }
    const proof = this.callKeys.get(call)?.calendar;
    await owned.context.repos.workerRuns.callResult(key, status, proof && status === 'succeeded' ? { ...result, calendarRead: proof } : result);
    try { await owned.context.repos.workItems.assertKnownEffects(owned.item.id, true, this.activeCalls); }
    catch (error) {
      this.blocked.add(runId); this.clock.disarm(runId);
      await owned.context.repos.workerRuns.block(runId, (error as Error).message);
    }
  }
  private async owned(session: DshSession) {
    const context = this.deps.context(); if (!context) return null;
    const item = await context.repos.workItems.byWorkerSession(session.id);
    if (!item || item.execution_mode === 'skill' || !item.active_worker_run_id) return null;
    const run = await context.repos.workerRuns.get(item.active_worker_run_id);
    const parent = session.header.parentSession, parentId = typeof parent === 'string' ? parent : parent?.id;
    if (!run || run.session_id !== session.id || run.snapshot.parentSessionId !== parentId
      || run.snapshot.workspacePath !== context.path || session.header.cwd !== context.path
      || !await context.repos.workItems.ownsExecution(item)) throw new Error('交办运行与当前工作区、原父子会话不符。');
    return { context, item, run };
  }
  private async authorized(agent: DshAgent) {
    const owned = await this.owned(agent.session);
    if (!owned || !this.deps.allowed(owned.item.role)) throw new Error('此交办已停止或授权发生变化；未开始新的动作。');
    const control = await owned.context.repos.runControls.get(owned.run.id);
    if (control && !canFinishDispatchedStep(control.state)) throw new Error(control.state.blocks.map(block => block.reason).join('；') || '原运行不可继续。');
    const budgetWaiting = control?.state.blocks.some(block => block.kind === 'budget');
    if ((owned.item.status !== 'running' && !(owned.item.status === 'waiting_input' && budgetWaiting))
      || (owned.run.status !== 'running' && !(owned.run.status === 'waiting' && budgetWaiting))) throw new Error('此交办已等待或停止；未开始新的动作。');
    try {
      if (this.blocked.has(owned.run.id)) throw new Error('原运行工具回执待核对，不能继续执行。');
      await owned.context.repos.workItems.assertKnownEffects(owned.item.id, true, this.activeCalls);
    }
    catch (error) {
      this.blocked.add(owned.run.id);
      this.clock.disarm(owned.run.id);
      await owned.context.repos.workerRuns.block(owned.run.id, (error as Error).message);
      throw error;
    }
    const canceled = canceledInputIds(agent.session, undefined, this.revived.has(owned.run.id));
    if ((await owned.context.repos.workerRuns.inputs(owned.run.id)).some(input => input.native_message_id && canceled.has(input.native_message_id))) {
      void this.deps.cancel?.(owned.item.id).catch(() => {});
      throw new Error('原交办输入已取消，不能继续执行。');
    }
    return owned;
  }
  async observe(session: DshSession, live = false): Promise<void> {
    const owned = await this.owned(session); if (!owned) return;
    const { run, context } = owned;
    const events = session.ownEvents().filter(event => typeof event.time === 'number' && event.time >= run.snapshot.startedAt);
    for (const input of await context.repos.workerRuns.inputs(run.id)) {
      const candidates: RunInput[] = events.flatMap(event => event.type === 'user/message' ? [event.data as RunInput] : event.type === 'agent/inbox/spliced' ? event.data.inserted ?? [] : []);
      const accepted = candidates.filter(message => isWorkExecutionInput(message, input.execution_id, input.scope));
      const unique = [...new Map(accepted.map(message => [message.id, message])).values()];
      if (unique.length === 1) {
        await context.repos.workerRuns.saveInput(input.execution_id, unique[0]!);
        const turn = events.find(event => ['step/start', 'turn/end'].includes(event.type) && turnHasModelInput(session, event.data.turn) && consumedTurn(session, event.data.turn).messageIds.has(unique[0]!.id))?.data.turn;
        await context.repos.workerRuns.inputReceipt(input.execution_id, turn === undefined ? 'received' : 'adopted', unique[0]!.id, turn);
      }
    }
    await this.clock.observe(context.repos.runControls, run.id, [{ ...session, ownEvents: () => events }], () => live);
  }
  async attach(agent: DshAgent): Promise<void> {
    const owned = await this.owned(agent.session); if (!owned || !agent.ctx) return;
    await agent.ctx.plugin({ name: 'pa24-worker-run-journal', apply: (scope: WorkerScope) => {
      scope.on('agent/pre-step', async ({ agent: current, messages }, next) => {
        if (current.id !== agent.id) return next();
        const active = await this.owned(current.session); if (!active) return { kind: 'reject' };
        const replacements = new Map<string, RunInput[]>();
        for (const message of messages) replacements.set(message.id, this.deps.budget ? (await this.deps.budget.inputs(active.run.id, current.session, [message])) : [message]);
        const replace = (items: RunInput[]) => [...new Map(items.flatMap(message => (replacements.get(message.id) ?? [message]).map(value => [value.id, value] as const))).values()];
        const inputs = await active.context.repos.workerRuns.inputs(active.run.id), wakes = new Set<string>();
        for (const message of messages) {
          const instead = this.recoveryWake(current, inputs, message, messages);
          if (instead) { replacements.set(message.id, instead); wakes.add(message.id); }
        }
        const admitted = replace(messages);
        if (messages.length && !admitted.length) return { kind: 'reject' };
        for (const message of admitted) {
          const input = inputs.find(input => isWorkExecutionInput(message, input.execution_id, input.scope));
          if (input) await active.context.repos.workerRuns.saveInput(input.execution_id, message);
          else if (wakes.has(message.id)) continue; // what stands in for a wake keeps its id
          else if (!await this.deps.budget?.ownsWake(active.run.id, current.id, message)) {
            await active.context.repos.workItems.update(active.item.id, { status: 'needs_reconciliation', progress: '原交办会话收到未关联输入，请通过原交办补充并核对。' });
            return { kind: 'reject' };
          }
        }
        if (messages.some(message => inputs.some(input => input.scope.input !== 'start' && message.content.some(block => block.text === executionMarker(input.execution_id))))) await this.clearWait(active.item.id);
        if (this.deps.budget && !await this.deps.budget.check(active.run.id, current.session)) { this.clock.disarm(active.run.id); return { kind: 'reject' }; }
        await this.authorized(current);
        const decision = await next() as { kind: 'reject' } | { kind: 'enter'; messages: RunInput[] };
        return decision.kind === 'enter' ? { ...decision, messages: replace(decision.messages) } : decision;
      });
      scope.on('agent/request', async ({ agent: current, turn, step }, next) => {
        if (current.id !== agent.id) return next();
        const active = await this.authorized(current); await this.observe(current.session, true);
        const control = await active.context.repos.runControls.get(active.run.id);
        if (control && control.state.executionMs >= control.state.limitMs) { void this.deps.expire(active.item.id).catch(() => {}); throw new Error('交办累计执行时限已用尽。'); }
        if (control?.state.attempts.length && control.state.attempts.at(-1)!.endedAt !== null) await active.context.repos.runControls.change(active.run.id, state => beginRunAttempt(state));
        const route = await next();
        await this.deps.budget?.check(active.run.id, current.session, { turn, step, route: route as { provider: string; model: string } });
        return route;
      });
      scope.on('tools/execute', async (call, next) => {
        if (call.agent?.id !== agent.id) return next();
        const current = call.agent;
        const execute = async () => {
        const active = await this.authorized(current);
        await this.observe(current.session, true);
        await this.deps.authorizeTool?.(active.item, call.name);
        const key = await active.context.repos.workerRuns.call(active.run.id, call.name, call.arguments);
        this.activeCalls.add(key);
        this.callKeys.set(call, { runId: active.run.id, key });
        try {
          const result = await next();
          if (call.name === 'pa24_work' && call.arguments.action === 'calendar_query'
            && active.item.origin === 'local' && active.item.role === 'calendar' && resultStatus(call, result) === 'succeeded') {
            this.callKeys.get(call)!.calendar = await this.deps.calendarRead?.(result.value);
          }
          // ToolRuntime returns handler failures as values, including a lost
          // acknowledgement after a write. Only its pre-dispatch cancellation
          // proves that this call did not execute.
          await this.recordResult(active, call, result, active.run.id, key);
          return result;
        } catch (error) {
          this.blocked.add(active.run.id);
          this.clock.disarm(active.run.id);
          await active.context.repos.workerRuns.callResult(key, 'unknown', { message: (error as Error).message }).catch(() => {});
          throw error;
        } finally { this.activeCalls.delete(key); }
        };
        return this.deps.lease ? this.deps.lease(execute) : execute();
      });
      scope.on('tools/result', async (call, result) => {
        if (call.agent?.id !== agent.id) return;
        const owned = await this.owned(call.agent.session); if (!owned) return;
        const existing = this.callKeys.get(call);
        if (!existing && call.name === 'send_message' && result.isError && messageDeniedBeforeDispatch(call)
          && owned.item.origin === 'local' && owned.item.role === 'calendar') {
          if (this.seenDenials.has(call)) return;
          this.seenDenials.add(call);
          const id = await owned.context.repos.workerRuns.call(owned.run.id, call.name, call.arguments);
          const denied = { ...result, dispatch: 'denied' };
          await this.recordResult(owned, call, denied, owned.run.id, id, 'failed');
          return;
        }
        const original = existing ? await owned.context.repos.workerRuns.get(existing.runId) : null;
        if (existing && (!original || original.session_id !== call.agent.id || original.work_item_id !== owned.item.id)) throw new Error('工具回执的原运行归属不符。');
        const key = existing?.key ?? await owned.context.repos.workerRuns.call(owned.run.id, call.name, call.arguments);
        const status = existing ? resultStatus(call, result) : result.error?.info?.code === 'ABORTED_BEFORE_DISPATCH' ? 'failed' : 'unknown';
        await this.recordResult(owned, call, result, existing?.runId ?? owned.run.id, key, status);
      });
    } }).await();
  }
  /** The run was gone on with after a restart. The turn a stop cut off was closed as aborted by the plugin's own
   *  going-away — it drains its Workers' sessions so that none outlives it — which the host records as the parent's
   *  doing. For these runs that is no cancellation of the input; the owner's own still is. */
  goneOnWith(runId: string): void { this.revived.add(runId); }
  /** What a recovery wake stands for at this step, or undefined when the message is not one of this run's. The wake
   *  is the plugin's own message after a restart (#346): it came from the session that asked for the run, names, by
   *  native id, an input of this run the host already holds, and carries no instruction. The input it names is what
   *  goes to the model — the one in this same batch when the host has just taken it back, or the one still parked,
   *  which the wake then carries in its place — or, when a step had taken it and its turn was cut off, a note under
   *  the wake's own id that says so. */
  private recoveryWake(agent: DshAgent, inputs: WorkerInputRow[], message: RunInput, batch: RunInput[]): RunInput[] | undefined {
    const session = agent.session, parent = session.header.parentSession;
    const parentId = typeof parent === 'string' ? parent : parent?.id;
    const nativeId = parentId ? recoverInputId(message, parentId) : null;
    if (!nativeId) return undefined;
    if (!inputs.some(row => row.native_message_id === nativeId && ['received', 'adopted'].includes(row.status))) return undefined;
    // A later wake for the same run — a start asked once more before the host took the first — says nothing more:
    // the one before it in this batch stands for the run.
    if (parentId && batch.slice(0, batch.indexOf(message)).some(other => recoverInputId(other, parentId) === nativeId)) return [];
    const events = session.ownEvents();
    if (events.some(event => event.type === 'user/message' && event.data?.id === nativeId)) {
      // A turn that took it to a successful end finished the work: a wake that comes after it says nothing.
      const done = events.some(event => event.type === 'turn/end' && event.data.reason?.kind === 'completed' && consumedTurn(session, event.data.turn).messageIds.has(nativeId));
      return done ? [] : [{ ...message, content: [{ type: 'text', text: RECOVERY_NOTE }] }];
    }
    if (batch.some(other => other.id === nativeId)) return [];
    // A copy still parked would be run a second time after this one.
    (agent as DshAgent & { inbox?: { remove(id: string): boolean } }).inbox?.remove(nativeId);
    const kept = events.flatMap(event => event.type === 'agent/inbox/spliced' ? event.data.inserted ?? [] : []).find(kept => kept.id === nativeId);
    return kept ? [kept] : [];
  }
  /** The run this session is, whoever may do what: the item and the run, where the session is the item's run.
   * For what a run says about itself — that it hands a message back — which is not a business action. */
  holding(agent: DshAgent) { return this.owned(agent.session); }
  async wait(agent: DshAgent, reason: unknown, kind: unknown = 'input') {
    const active = await this.authorized(agent);
    if (typeof reason !== 'string' || !reason.trim() || reason.length > 2000) throw new Error('等待须说明所需信息或外部结果。');
    if (!['input', 'external'].includes(String(kind))) throw new Error('等待类型须为主人信息或外部结果。');
    await active.context.repos.runControls.change(active.run.id, state => blockRun(state, { key: String(kind), kind: kind === 'external' ? 'dependency' : 'input', reason }));
    await active.context.repos.workItems.update(active.item.id, { status: 'waiting_input', progress: `${kind === 'external' ? '等待外部结果' : '等待主人补充'}：${reason}` });
    return { runId: active.run.id, status: 'waiting', message: '已保存等待；补充须绑定原交办，未结束运行沿原档案继续。' };
  }
  async progress(agent: DshAgent, input: Record<string, unknown>) {
    const active = await this.authorized(agent);
    const read = (key: string) => { const value = input[key]; if (typeof value !== 'string' || !value.trim() || value.length > 4000) throw new Error('请分别填写真实阶段、已完成内容和下一步。'); return value.trim(); };
    const progress = { stage: read('stage'), completed: read('completed'), next: read('next') };
    await active.context.repos.workItems.update(active.item.id, { progress: progress.stage, progress_detail: progress });
    return { runId: active.run.id, progress };
  }
  async clearWait(workId: string): Promise<void> {
    const context = this.deps.context(), run = await context?.repos.workerRuns.current(workId);
    if (!context || !run || !['running', 'waiting'].includes(run.status)) return;
    await context.repos.runControls.change(run.id, state => { clearRunBlock(state, 'input'); clearRunBlock(state, 'external'); });
  }
  async inspect(input: Record<string, unknown>) {
    const context = this.deps.context();
    if (!context || context.binding !== input.workspaceBinding) throw new Error('运行所属工作区已切换。');
    const detail = await context.repos.workerRuns.detail(String(input.runId));
    const work = await context.repos.workItems.get(detail.run.work_item_id);
    if (!work) throw new Error('运行所属交办不存在。');
    const calendarRead = await hasCalendarReturn(context.repos, work)
      || detail.calls.some(c => (c.result as { calendarRead?: CalendarProof } | null)?.calendarRead)
        && detail.calls.some(c => c.tool === 'send_message' && (c.result as { dispatch?: string } | null)?.dispatch === 'denied');
    if (calendarRead || await isPlanReadWork(context.repos, work)) {
      const { id, work_item_id, source, status, created_at, updated_at } = detail.run;
      const metadata = calendarRead ? calendarReadMetadata(work) : planReadMetadata(work);
      // Preserve call status and review handles. Input, snapshots, tool results,
      // control reasons and delivery bodies can all contain earlier evidence.
      return { work: metadata, run: { id, work_item_id, source, status, created_at, updated_at, progress: metadata.progress },
        calls: detail.calls.map(({ id, tool, status }) => ({ id, tool, status })),
        inputs: detail.inputs.map(({ execution_id, status }) => ({ execution_id, status })),
        deliveries: detail.deliveries.map(({ id, channel, kind, status, fingerprint }) => ({ id, channel, kind, status, fingerprint, target: channel })),
        fingerprint: detail.fingerprint, reviewed: detail.reviewed, reviews: [], operations: [], workspaceBinding: context.binding };
    }
    return { ...detail, work, execution: detail.control ? runControlSummary(detail.control.state) : null, workspaceBinding: context.binding };
  }
}

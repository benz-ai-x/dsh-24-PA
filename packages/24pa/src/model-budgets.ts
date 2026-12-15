import { isDeepStrictEqual } from 'node:util';
import { recoverInputMarker } from './work-completion.js';
import type { DshAgent, DshContext, DshSession, SessionEvent, SessionHeader } from './host.js';
import type { Repos } from './repo.js';
import type { RunInput } from './skill-run-host.js';
import type { BudgetOwner, BudgetReleaseRow, WakeFailure } from './repo/model-budget.js';
import { budgetHash, budgetUsage, type BudgetConfig } from './model-budget.js';
import { submitResumePrompt, ResumePromptRejected, agentRelayBody, consumedTurn, turnHasModelInput, canceledInputIds } from './host-turn.js';
import { toolStateForResume, canFinishDispatchedStep, budgetBlockKey } from './run-control.js';
import { directChild } from './subagent-access.js';
const wakeMarker = (id: string) => `[24PA budget wake: ${id}]`;
const adopted = (session: DshSession) => new Set(session.ownEvents().filter(event => event.type === 'turn/end' || event.type === 'step/start')
  .filter(event => turnHasModelInput(session, event.data.turn)).flatMap(event => [...consumedTurn(session, event.data.turn).messageIds])
  .filter(id => session.ownEvents().some(event => event.type === 'user/message' && event.data.id === id)));
interface BudgetContext { repos: Repos<'modelBudget' | 'runControls' | 'skillRuns' | 'workItems' | 'workerRuns'>; path: string; binding: string; config: BudgetConfig; timeZone: string; maxWorkers: number }
/** Model accounting and releases are independent of result persistence and
 * outbox delivery. No platform action or template runs through this gate. */
export class ModelBudgets {
  private readonly waking = new Set<string>();
  // Legacy storage keeps its per-process dispatch guard and single-step claim.
  private readonly legacySent = new Set<string>();
  constructor(private readonly deps: { host: () => DshContext; context(): BudgetContext | null; activate(runId: string): void; resumeInput?(runId: string, sessionId: string): Promise<boolean>; detached<T>(work: () => T): T;
    /** How long a wake waits for a closing session to leave the live store before it fails as it used to (#298). */
    closingSessionWaitMs?: number }) {}
  private context(binding?: unknown) { const ctx = this.deps.context(); if (!ctx || (binding !== undefined && ctx.binding !== binding)) throw new Error('预算所属工作区已切换，请刷新。'); return ctx; }
  async owner(session: DshSession): Promise<BudgetOwner | null> {
    const ctx = this.context(); if (session.header.cwd !== ctx.path) return null;
    const item = await ctx.repos.workItems.byWorkerSession(session.id);
    if (item?.execution_mode === 'worker' && item.active_worker_run_id) return { runId: item.active_worker_run_id, workId: item.id, sessionId: session.id, kind: 'worker' };
    const run = await ctx.repos.skillRuns.bySession(session.id);
    return run ? { runId: run.id, workId: run.work_item_id, sessionId: session.id, kind: 'skill' } : null;
  }
  async paused(session: DshSession): Promise<boolean> {
    const ctx = this.context(), owner = await this.owner(session); if (!owner) return false;
    const run = await ctx.repos.modelBudget.owner(owner.runId), control = await ctx.repos.runControls.get(owner.runId);
    if (!run || !['running', 'waiting'].includes(run.status) || !control || control.state.terminal || control.state.stop) return false;
    return control.state.blocks.some(block => block.key === budgetBlockKey(session.id) && block.kind === 'budget')
      || (await ctx.repos.modelBudget.releases(owner.runId)).some(row => row.session_id === session.id && row.status === 'ready' && !row.record.error);
  }
  async observe(session: DshSession): Promise<void> {
    const ctx = this.context(), owner = await this.owner(session); if (!owner) return;
    const startedAt = owner.kind === 'worker' ? (await ctx.repos.workerRuns.get(owner.runId))?.snapshot.startedAt ?? 0 : 0;
    let actual: { provider: string; model: string } | undefined;
    for (const [index, event] of session.ownEvents().entries()) {
      if (event.type === 'request/header') actual = event.data.header?.config;
      if (!['assistant/message','assistant/attempt'].includes(event.type) || typeof event.time !== 'number' || event.time < startedAt) continue;
      const source = event.data.message?.source;
      const route = source?.provider && source?.model ? { provider: source.provider, model: source.model } : actual;
      const usage = event.data.usage ?? event.data.stream?.findLast((record: any) => record.type === 'chunk' && record.chunk?.type === 'usage')?.chunk.usage;
      await ctx.repos.modelBudget.event(owner, { id: `${session.id}:${(event as SessionEvent & { seq?: number }).seq ?? index}`, turn: event.data.turn, step: event.data.step,
        at: new Date(event.time).toISOString(), actual: route && { provider: route.provider, model: route.model }, usage: budgetUsage(usage), type: event.type, interrupted: event.data.interrupted === true }, ctx.config);
    }
  }
  async check(runId: string, session: DshSession, request?: { turn: number; step: number; route: { provider: string; model: string } }): Promise<boolean> {
    const ctx = this.context(), owner = await this.owner(session); if (!owner || owner.runId !== runId) throw new Error('无法证明模型请求属于原运行。');
    await this.observe(session);
    const result = await ctx.repos.modelBudget.gate(owner, ctx.config, ctx.timeZone, request);
    if (!result.allowed && request) throw new Error(result.reason ?? '等待预算处理');
    return result.allowed;
  }
  private matches(release: BudgetReleaseRow, session: DshSession, message: RunInput): boolean {
    if (session.id !== release.session_id) return false;
    const parent = session.header.parentSession, parentId = typeof parent === 'string' ? parent : parent?.id;
    if (parentId) {
      const body = agentRelayBody(message, parentId);
      return body?.length === 1 && body[0]?.type === 'text' && body[0].text === wakeMarker(release.id);
    }
    return message.source?.kind === 'user' && message.source.rpcId === `pa24-budget:${release.id}` && message.content.length === 1 && message.content[0]?.type === 'text' && message.content[0].text === wakeMarker(release.id);
  }
  private pendingOriginals(release: BudgetReleaseRow, session: DshSession, candidates: RunInput[],
    taken: Set<string>, receipts: BudgetReleaseRow[]): RunInput[] {
    // A wake replaced by pending inputs has no user/message of its own. It stays
    // in the input ledger for audit, but cannot become work for another permit.
    const controls = new Map<string, RunInput>();
    for (const row of receipts) {
      if (row.run_id !== release.run_id || row.work_item_id !== release.work_item_id || row.session_id !== release.session_id
        || row.status !== 'used' || row.record.wake !== 'sent' || row.record.input || row.record.error) continue;
      const control = row.record.control;
      if (control && row.native_message_id === control.id && this.matches(row, session, control)) controls.set(control.id, control);
    }
    return candidates.filter(message => !taken.has(message.id) && !isDeepStrictEqual(controls.get(message.id), message));
  }
  async ownsWake(runId: string, sessionId: string, message: RunInput): Promise<boolean> {
    const budget = this.context().repos.modelBudget;
    return (await budget.releases(runId)).some(row => row.session_id === sessionId && row.native_message_id === message.id
      && (!budget.durableWake || (!row.record.input && row.status === 'ready' && !row.record.error && isDeepStrictEqual(row.record.control?.source, message.source))));
  }
  async inputs(runId: string, session: DshSession, messages: RunInput[]): Promise<RunInput[]> {
    const ctx = this.context(), releases = await ctx.repos.modelBudget.releases(runId), result: RunInput[] = [];
    const durable = ctx.repos.modelBudget.durableWake;
    const input = durable ? releases.find(row => row.session_id === session.id && row.status === 'ready' && row.record.input && !row.record.error) : undefined;
    const matchInput = input && await this.inputMatcher(ctx, input, session);
    for (const message of messages) {
      const release = releases.find(row => this.matches(row, session, message));
      if (!release) {
        // The owner supplement or original has its own admission handler.
        // Record its receipt without converting it to a generic wake.
        if (input && matchInput?.matches(message)) await ctx.repos.modelBudget.acceptedWake(input.id, message);
        result.push(message); continue;
      }
      if (release.status !== 'ready') continue;
      const canceled = canceledInputIds(session), taken = adopted(session);
      if (durable && (!release.record.wake || release.record.input || release.record.error || canceled.has(message.id) || taken.has(message.id))) continue;
      const canonical = durable ? message : release.record.control ?? message;
      await ctx.repos.modelBudget.acceptedWake(release.id, canonical);
      const owner = await ctx.repos.modelBudget.owner(runId);
      if (owner?.kind === 'skill') await ctx.repos.skillRuns.input(runId, canonical, true, session.id);
      const originals = this.pendingOriginals(release, session, release.record.originals ?? [], taken, durable ? releases : []);
      if (originals.length) {
        if (originals.some(original => canceled.has(original.id))) throw new Error('原输入已取消，预算放行不能重新采用。');
        result.push(...originals);
      } else result.push({ ...canonical, content: [{ type: 'text', text: '主人已明确放行本运行的下一次模型请求。沿原会话继续剩余工作，先核对已有工具回执，不重做已完成动作。' }] });
    }
    return [...new Map(result.map(message => [message.id, message])).values()];
  }
  async snapshot(input: Record<string, unknown> = {}) {
    const ctx = this.context(input.workspaceBinding), summary = await ctx.repos.modelBudget.summary(ctx.config, ctx.timeZone);
    const waiting = [];
    for (const row of await ctx.repos.modelBudget.waiters()) {
      const control = await ctx.repos.runControls.get(row.run_id), owner = await ctx.repos.modelBudget.owner(row.run_id);
      if (!owner || !['running','waiting'].includes(owner.status) || !control || control.state.terminal) continue;
      if (!control.state.blocks.some(block => block.key === budgetBlockKey(row.session_id) && block.kind === 'budget')) continue;
      const work = await ctx.repos.workItems.get(row.work_item_id);
      waiting.push({ ...row, title: work?.title ?? row.work_item_id, blocks: control.state.blocks });
    }
    return { ...summary, waiting, releases: await ctx.repos.modelBudget.releases(), config: ctx.config, fingerprint: budgetHash(ctx.config), workspaceBinding: ctx.binding,
      coverage: '本工作区的需求理解、受管 Skill 和普通助理交办的模型请求。不含自由对话、外部 CLI、TTS 或升级前未记录的请求。',
      basis: '需求理解按单次请求计量，受管运行按宿主持久 Session 事件与派发意向去重。估算费用采用请求时的每百万 token 价格，实际费用以供应商账单为准。未知费用保留为未知。',
      notice: '仅暂停新的受管模型请求；已发请求可能继续计费，原生日历提醒、已完成结果保存与投递继续。' };
  }
  async grant(input: Record<string, unknown>) {
    if (typeof input.workspaceBinding !== 'string' || !input.workspaceBinding) throw new Error('缺少预算所属工作区标识。');
    const ctx = this.context(input.workspaceBinding);
    if (input.confirm !== true || typeof input.requestId !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(input.requestId) || input.scope !== 'next-model-request') throw new Error('请确认仅放行原交办／运行指定会话的下一次模型请求。');
    const release = await ctx.repos.modelBudget.grant({ id: input.requestId, hash: budgetHash({ runId: input.runId, workId: input.workId, sessionId: input.sessionId, scope: input.scope }), runId: String(input.runId), workId: String(input.workId), sessionId: String(input.sessionId) });
    await this.poll();
    const saved = await ctx.repos.modelBudget.release(release.id);
    const record = saved?.record;
    if (record?.error && record.wakeFailure === 'accepted') return { release: saved, message: record.error };
    const next = record?.wake || record?.wakeFailure === 'unknown' ? '接纳状态未知，请先核对原运行。' : '可重试原许可，不会新增放行。';
    return { release: saved, message: record?.error ? `一次放行已保存，续办失败：${record.error}。${next}` : '一次放行已保存，只解除预算阻断；其他阻断、授权与时限继续生效。' };
  }
  private async history(id: string): Promise<DshSession | null> {
    const host = this.deps.host(), deadline = Date.now() + (this.deps.closingSessionWaitMs ?? 3000);
    for (;;) {
      const live = host.sessions.get?.(id);
      if (!live) break;
      try { if (!await host.sessions.flush(live)) throw new Error('宿主尚未持久化原运行。'); return live; }
      catch (error) {
        // The Host disposes a native Worker's agent when its activation ends: its handle closes first and it
        // leaves the live store a moment later. A wake that looks in between finds a session it cannot flush;
        // under load that moment is long enough to lose the wake, which then stays "not accepted" until someone
        // retries it (#298). The log is complete once the session is gone, as every wake of an already finished
        // turn already relies on.
        if ((error as Error)?.name !== 'SessionHandleClosedError' || Date.now() >= deadline) throw error;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
    const store = host.get('sessionPersistence') as { open(id: string, mode: 'read'): Promise<{ header: SessionHeader & { id: string }; inheritedEventCount: number; read(start: number): Promise<{ events: SessionEvent[] }>; close(): Promise<void> }> } | null;
    if (!store) throw new Error('宿主缺少持久历史读取接口。');
    let handle: Awaited<ReturnType<typeof store.open>> | undefined;
    try { handle = await store.open(id, 'read'); const { events } = await handle.read(0); return { id: handle.header.id, header: handle.header, ownEvents: () => events.slice(handle!.inheritedEventCount) }; }
    catch (error) { if ((error as Error).name === 'SessionPersistenceNotFoundError') return null; throw error; }
    finally { await handle?.close(); }
  }
  private async verifySession(ctx: BudgetContext, release: BudgetReleaseRow, owner: BudgetOwner, session: DshSession) {
    const parent = session.header.parentSession, parentId = typeof parent === 'string' ? parent : parent?.id;
    if (session.header.cwd !== ctx.path) throw new Error('原会话历史或工作区归属无法核验。');
    if (!ctx.repos.modelBudget.durableWake) return parentId;
    if (session.id !== release.session_id || owner.workId !== release.work_item_id) throw new Error('原会话历史或工作区归属无法核验。');
    if (owner.kind === 'skill') {
      const owned = (await ctx.repos.skillRuns.sessions(owner.runId)).find(row => row.session_id === session.id);
      if (!owned || owned.workspace_path !== ctx.path || owned.parent_session_id !== (parentId ?? null)) throw new Error('预算恢复不能改变原运行和父子会话。');
    } else {
      const worker = await ctx.repos.workerRuns.get(owner.runId);
      if (!worker || worker.session_id !== session.id || (parentId && worker.snapshot.parentSessionId !== parentId)
        || (!parentId && session.header.origin === 'subagent')) throw new Error('预算恢复不能改变原交办的父子会话。');
    }
    if (parentId && (session.header.origin !== 'subagent' || !await directChild(this.deps.host(), parentId, session.id))) throw new Error('预算恢复不能改变原父子会话。');
    return parentId;
  }
  private async inputMatcher(ctx: BudgetContext, release: BudgetReleaseRow, session: DshSession) {
    const input = release.record.input;
    const parent = session.header.parentSession, parentId = typeof parent === 'string' ? parent : parent?.id;
    const resume = input?.kind === 'supplement'
      ? (await ctx.repos.runControls.resumes(release.run_id)).find(row => row.request_id === input.id && row.status !== 'prepared') : null;
    const matches = (message: RunInput): boolean => {
      if (!input) return this.matches(release, session, message);
      const body = parentId ? agentRelayBody(message, parentId) : message.source?.kind === 'user' ? message.content : null;
      if (!body) return false;
      if (input.kind === 'original') return (!!parentId || message.source?.rpcId === `pa24-recovery:${release.run_id}:${input.id}`)
        && body.length === 1 && body[0]?.type === 'text' && body[0].text === recoverInputMarker(input.id);
      return !!resume && (!!parentId || message.source?.rpcId === input.id) && isDeepStrictEqual(body, resume.message.content);
    };
    return { matches, resume };
  }
  /** Startup owns the workspace exclusively. Never infer a crash from a
   * concurrent poll: an ordinary dispatcher may still be awaiting the host. */
  async recover(): Promise<void> {
    const ctx = this.context();
    if (!ctx.repos.modelBudget.durableWake) return this.poll();
    for (const release of await ctx.repos.modelBudget.releases()) {
      if (release.status !== 'ready' || release.record.error || !release.record.wake) continue;
      const owner = await ctx.repos.modelBudget.owner(release.run_id);
      if (!owner || !['running', 'waiting'].includes(owner.status)) continue;
      const { wake, input } = release.record;
      if (wake === 'claimed' && !release.native_message_id) {
        await ctx.repos.modelBudget.wakeError(release.id, '重启前尚未向宿主提交。', 'not-sent', { wake });
        continue;
      }
      try {
        const session = await this.history(release.session_id);
        if (!session) throw new Error('原会话历史缺失。');
        await this.verifySession(ctx, release, owner, session);
        const { matches, resume } = await this.inputMatcher(ctx, release, session);
        const admissions = session.ownEvents().filter(event => event.type === 'agent/inbox/spliced').flatMap(event => event.data.inserted ?? []) as RunInput[];
        const received = admissions.filter(matches), message = received[0];
        if (!message?.id || received.some(other => other.id !== message.id)
          || admissions.some(other => other.id === message.id && !isDeepStrictEqual(other, message))
          || (resume?.native_message_id && resume.native_message_id !== message.id)) throw new Error('原会话缺少唯一匹配的预算续办接纳记录。');
        await ctx.repos.modelBudget.acceptedWake(release.id, message);
        if (resume && !await ctx.repos.runControls.submitted(resume.request_id, message.id)) throw new Error('主人补充的接纳记录冲突。');
        if (owner.kind === 'skill' && input?.kind !== 'original') await ctx.repos.skillRuns.input(owner.runId, message, true, session.id);
        const ids = [message.id, ...(release.record.originals ?? []).map(row => row.id)];
        if (input?.kind === 'original') ids.push(input.id);
        const canceled = canceledInputIds(session), taken = adopted(session);
        const reason = ids.some(id => canceled.has(id)) ? '输入已取消' : ids.some(id => taken.has(id)) ? '已采用输入' : '尚无采用记录';
        await ctx.repos.modelBudget.wakeError(release.id, `宿主已接纳预算续办，${reason}，许可尚未消费。请核对原运行，不重复提交。`, 'accepted');
      } catch (error) {
        await ctx.repos.modelBudget.wakeError(release.id, error instanceof Error ? error.message : String(error), 'unknown');
      }
    }
    await this.poll();
  }
  async poll(): Promise<void> {
    const ctx = this.context(), durable = ctx.repos.modelBudget.durableWake;
    for (const sessionId of new Set((await ctx.repos.modelBudget.requests()).filter(row => !row.event_id).map(row => row.session_id))) {
      const history = await this.history(sessionId); if (history) await this.observe(history);
    }
    const releases = await ctx.repos.modelBudget.releases();
    for (const release of releases) {
      if (release.status !== 'ready' || release.record.error || this.waking.has(release.id)) continue;
      if (durable ? release.record.wake : this.legacySent.has(release.id)) continue;
      this.waking.add(release.id);
      let failure: WakeFailure = 'not-sent', wake: BudgetReleaseRow['record']['wake'];
      try {
        const owner = await ctx.repos.modelBudget.owner(release.run_id), control = await ctx.repos.runControls.get(release.run_id);
        if (!owner || !['running','waiting'].includes(owner.status) || !control || !canFinishDispatchedStep(control.state) || control.state.stop) continue;
        if (owner.kind === 'skill' && await this.deps.resumeInput?.(owner.runId, release.session_id)) continue;
        const agents = this.deps.host().get('agents') as { get?(id: string): DshAgent & { inbox?: { nextTurn: RunInput[]; nextStep: RunInput[] } } } | null;
        const live = agents?.get?.(release.session_id);
        // Workspace-instruction middleware may park context in nextStep after
        // rejecting the task. It must travel with the wake, not prevent it.
        const queued = [...(live?.inbox?.nextTurn ?? []), ...(live?.inbox?.nextStep ?? [])];
        if (live && (live.status !== 'idle' || queued.some(message => !['agent-instructions', 'runtime-context'].includes(message.source?.kind ?? '')))) continue;
        const history = await this.history(release.session_id);
        if (!history) throw new Error('原会话历史或工作区归属无法核验。');
        const parentId = await this.verifySession(ctx, release, owner, history);
        await this.observe(history);
        await ctx.repos.workItems.assertKnownEffects(owner.workId, true);
        if (owner.kind === 'skill') {
          const tools = toolStateForResume(await ctx.repos.skillRuns.calls(owner.runId), release.session_id, id => agents?.get?.(id)?.status === 'running');
          if (tools === 'unknown') throw new Error('原运行工具动作待核对。');
          if (tools === 'busy') continue;
        }
        const candidates = owner.kind === 'worker' ? (await ctx.repos.workerRuns.inputs(owner.runId)).flatMap(row => row.message ? [row.message] : [])
          : (await ctx.repos.skillRuns.inputs(owner.runId)).filter(row => row.accepted && row.session_id === release.session_id).map(row => row.message as RunInput);
        const canceled = canceledInputIds(history), adoptedIds = adopted(history);
        const taskInputs = candidates.filter(row => !['agent-instructions', 'runtime-context'].includes(row.source?.kind ?? ''));
        const originals = this.pendingOriginals(release, history, taskInputs, adoptedIds, durable ? releases : []);
        if (originals.some(row => canceled.has(row.id))) throw new Error('原输入已取消，不能预算恢复。');
        if (!durable && release.native_message_id && adoptedIds.has(release.native_message_id)) continue;
        if (!await ctx.repos.modelBudget.claimWake(release, originals, ctx.maxWorkers)) continue;
        if (durable) wake = 'claimed';
        else this.deps.activate(owner.runId);
        const parentAgent = parentId ? await this.deps.host().sessionController.resolveAgent(parentId) : null;
        if (parentAgent && 'error' in parentAgent) throw parentAgent.error;
        if (durable) {
          if (parentAgent && parentAgent.agent.id !== parentId) throw new Error('预算恢复不能改变原父子会话。');
          if (!await ctx.repos.modelBudget.beginWake(release.id)) continue;
          wake = 'sending';
          this.deps.activate(owner.runId);
        } else if (parentId && !await directChild(this.deps.host(), parentId, release.session_id)) throw new Error('预算恢复不能改变原父子会话。');
        failure = 'unknown';
        if (parentAgent) {
          await this.deps.detached(() => this.deps.host().subagents.sendMessage(parentAgent.agent, release.session_id, [{ type: 'text', text: wakeMarker(release.id) }], { signal: new AbortController().signal }));
        } else {
          await this.deps.detached(() => submitResumePrompt(this.deps.host(), {
            sessionId: release.session_id, requestId: `pa24-budget:${release.id}`, mode: 'queue', content: [{ type: 'text', text: wakeMarker(release.id) }],
          }));
        }
        if (!durable) this.legacySent.add(release.id);
      } catch (error) {
        await ctx.repos.modelBudget.wakeError(release.id, error instanceof Error ? error.message : String(error), error instanceof ResumePromptRejected ? 'rejected' : failure, { wake });
      }
      finally { this.waking.delete(release.id); }
    }
  }
}

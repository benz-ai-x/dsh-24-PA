import { UNSETTLED_WORK_STATUSES } from './repo/work.js';
import type { WorkItemRepo, WorkItemRow } from './repo/work.js';
import type { NewOutbox } from './repo/outbox.js';
import { cutShort, neverRan, workResultDelivery, type WorkCompletion } from './work-completion.js';
import type { WorkOwnerInput } from './work-owner-input.js';

/** How a run ended without the owner stopping it: it finished, or it ran out of time. */
export type WorkEnd = 'ended' | 'timed_out';

/** The single-host admission gate owns capacity for new work AND continuations.
 * Native child operations stay behind the host adapter; durable state stays in
 * the same repository on SQLite and PostgreSQL. */
export class WorkItemLifecycle {
  private serial: Promise<unknown> = Promise.resolve();
  private readonly pending = new Map<string, { failures: number; nextAt: number; recovering: boolean; revision: number; checkpoints: number }>();
  /** The work a restart asked the host to go on with in this process, by its item's id — with the number of the
   *  turn a stop had left aborted where that is what the restart found, and with nothing where it found no turn at
   *  an end. It is waited for as a live turn is: what the host writes of the turn that was cut short is not a
   *  result. */
  private readonly goneOn = new Map<string, number | null>();
  private settling: Promise<void> | null = null;
  constructor(private readonly deps: {
    repo: () => WorkItemRepo; maxWorkers: () => number; available: () => boolean;
    start: (item: WorkItemRow) => Promise<void>;
    resume: (item: WorkItemRow, input: string) => Promise<string | void>;
    interrupt: (item: WorkItemRow) => Promise<void>;
    quiesce?: (item: WorkItemRow) => Promise<void>;
    track: (item: WorkItemRow) => void;
    completion?: { workspacePath: () => string; read: (item: WorkItemRow) => Promise<WorkCompletion>;
      resolve?: (item: WorkItemRow, turnFailed: boolean) => Promise<{
        calendarRead?: { workerRunId: string; workItemId: string; calendarCallId: string };
        output: string; failed: boolean; verifiedReply?: Pick<NewOutbox, 'content' | 'association'>;
      } | undefined>;
      delivered: () => void; warn: (message: string) => void };
    /** A run ended on its own — finished, failed or out of time, not stopped by the owner: what it never read
     * goes back to where it came from (#352), said which of the two it was. Not awaited here: the lifecycle's own
     * order goes on. */
    release?: (item: WorkItemRow, end: WorkEnd) => Promise<void>;
    /** Asks the host to go on with a Worker's run a restart found cut short, in its own session and on the input it
     * already holds — which the evidence names, where the ledger has no receipt of it; true when it did. A run
     * whose session the host kept none of is not gone on with: its work is started again, where nothing else of it
     * is on record. 'again' when the work was started again as another run, which leaves this check nothing of that
     * run to read; 'later' when it may yet be gone on with or started again, and is asked again. What is neither is
     * decided as it was. */
    revive?: (item: WorkItemRow, evidence: WorkCompletion) => Promise<boolean | 'again' | 'later'>;
  }) {}

  private gate<T>(run: () => Promise<T>): Promise<T> {
    const result = this.serial.then(run);
    this.serial = result.catch(() => {});
    return result;
  }

  pump(): Promise<void> { return this.gate(() => this.fillSlots()); }
  idle(): Promise<void> { return this.gate(async () => {}); }
  retryStops(): Promise<void> {
    return this.gate(async () => {
      if (!this.deps.available() || !this.deps.quiesce) return;
      const repo = this.deps.repo();
      for (const item of await repo.pendingStops()) {
        try { await this.deps.interrupt(item); await this.deps.quiesce(item); await repo.stopReceipt(item.id, true, item.stop_reason); }
        catch (error) { await repo.stopReceipt(item.id, false, item.stop_reason, (error as Error).message); }
      }
    });
  }

  admit(create: () => Promise<WorkItemRow>): Promise<WorkItemRow> {
    return this.gate(async () => {
      if (!this.deps.available()) throw new Error('事项调度尚未就绪或工作区正在切换，请稍后重试。');
      const item = await create();
      this.deps.track(item);
      await this.fillSlots();
      return (await this.deps.repo().get(item.id))!;
    });
  }

  private async fillSlots() {
    if (!this.deps.available()) return;
    const repo = this.deps.repo();
    while (this.deps.available()) {
      const item = await repo.claimNext(this.deps.maxWorkers());
      if (!item) break;
      this.deps.track(item);
      let executing = item;
      try {
        if (this.deps.completion) executing = await repo.beginExecution(item, this.deps.completion.workspacePath(), 'start');
        this.deps.track(executing);
        await this.deps.start(executing);
      }
      catch (error) {
        const unknown = (error as { outcome?: string }).outcome === 'unknown';
        const failed = await repo.update(item.id, { status: unknown ? 'needs_reconciliation' : 'failed', waiting_launch_id: executing.execution_id,
          progress: `${unknown ? 'Worker 接纳待核对' : 'Worker 未启动'}：${(error as Error).message}` });
        if (!unknown) await repo.rejectedExecution(item.id, (error as Error).message);
        if (failed) this.deps.track(failed);
      }
    }
  }

  resume(id: string, input: string, supplement = false, ownerInput: WorkOwnerInput | null = null): Promise<WorkItemRow & { acceptedMessageId?: string }> {
    return this.gate(async () => {
      if (!this.deps.available()) throw new Error('事项调度尚未就绪。');
      const repo = this.deps.repo();
      const item = await repo.get(id);
      if (!item?.child_session_id) throw new Error('此事项尚无原生 Worker 会话，请核对后重新委派。');
      if (item.status === 'needs_reconciliation') throw new Error('上次输入接纳结果待核对，请先核对外部结果并明确停止本事项，再决定是否继续。');
      if (supplement && ['stopped', 'completed', 'failed'].includes(item.status)) throw new Error('交办已停止或结束，补充不会复活；请明确接续后建立新运行。');
      if (['accepted', 'queued'].includes(item.status)) throw new Error('事项尚在排队，请启动后再补充。');
      if (!supplement && item.status === 'running') throw new Error('事项正在运行或排队中。');
      await repo.assertResumable(id);
      if (item.status !== 'running') {
        await this.deps.quiesce?.(item);
        await repo.setRecoveryGen(id, (item.recovery_gen ?? 0) + 1);
      }
      let running = await repo.update(id, { status: 'running', progress: supplement ? '收到补充输入，等待执行采用' : '继续处理' }, this.deps.maxWorkers());
      this.deps.track(running!);
      let acceptedMessageId: string | void = undefined, submitted = false;
      try {
        if (this.deps.completion) running = await repo.beginExecution(running!, this.deps.completion.workspacePath(), 'followup', input, ownerInput);
        this.deps.track(running!);
        acceptedMessageId = await this.deps.resume(running!, input); submitted = true;
        if (running?.execution_id) await repo.inputReceipt(running.execution_id, 'received', typeof acceptedMessageId === 'string' ? acceptedMessageId : undefined);
      }
      catch (error) {
        const outcome = (error as { outcome?: string }).outcome ?? (submitted ? 'unknown' : 'rejected');
        if (outcome === 'unknown' && running?.execution_id) await repo.inputReceipt(running.execution_id, 'unknown').catch(() => {});
        try {
          if (outcome === 'rejected' && running?.execution_id && running.execution_id !== item.execution_id) await repo.restoreExecution(id, running.execution_id, item);
          const restored = await repo.update(id, {
            status: outcome === 'unknown' ? 'needs_reconciliation' : item.status,
            progress: `${outcome === 'unknown' ? '继续输入接纳待核对，勿自动重发' : '继续输入未送达'}：${(error as Error).message}`,
          });
          if (restored) this.deps.track(restored);
        } catch (localError) {
          throw Object.assign(new Error(`${(error as Error).message}；本地状态待核对：${(localError as Error).message}`), { outcome });
        }
        throw Object.assign(error as Error, { outcome });
      }
      return { ...running!, ...(typeof acceptedMessageId === 'string' ? { acceptedMessageId } : {}) };
    }).catch(error => {
      // The host adapter explicitly tags uncertain send outcomes. Validation,
      // capacity, parent/skill resolution and local intent failures precede it.
      throw Object.assign(error, { outcome: error.outcome ?? 'rejected' });
    });
  }

  private async stopItem(id: string, status: 'stopped' | 'timed_out' = 'stopped'): Promise<void> {
    const repo = this.deps.repo();
    const item = await repo.get(id);
    if (!item || !UNSETTLED_WORK_STATUSES.some(status => status === item.status)) throw new Error('此事项已结束。');
    // One write: the work stops, and its run is asked to stop for that same reason. Two left a window — the work
    // stopped, the run not told why — in which a lost process made a restart take one that had run out of time for
    // one the owner stopped (#352).
    const stopped = await repo.stopWithReceipt(id, status, '本人要求停止；已完成及待核对的外部效果保留');
    this.deps.track(stopped!);
    // Out of time is not the owner's stop: what the run never read is still theirs to have evaluated again.
    if (status === 'timed_out' && stopped) this.releaseUnread(stopped, 'timed_out');
    if (item.status === 'running' || item.status === 'needs_reconciliation') await this.deps.interrupt(item);
    if (item.active_worker_run_id) {
      try {
        if (!this.deps.quiesce) throw new Error('宿主没有提供停止确认能力。');
        await this.deps.quiesce(item); await repo.stopReceipt(id, true, status);
      } catch (error) { await repo.stopReceipt(id, false, status, (error as Error).message); }
    }
  }

  stop(id: string, status: 'stopped' | 'timed_out' = 'stopped'): Promise<void> {
    return this.gate(async () => {
      try { await this.stopItem(id, status); }
      finally { await this.fillSlots(); }
    });
  }

  /** Archive stops the selected queue as one admission decision. Never start a
   * queued worker between two stops, even when an uncertain item freed a slot. */
  stopMany(ids: readonly string[]): Promise<void> {
    return this.gate(async () => { for (const id of ids) await this.stopItem(id); });
  }

  finish(id: string, result: { output: string; failed?: boolean; generation?: number; executionId?: string; delivery: (item: WorkItemRow, output: string, failed: boolean) => NewOutbox | NewOutbox[] }): Promise<void> {
    return this.gate(async () => {
      const repo = this.deps.repo();
      const item = await repo.get(id);
      if (!item || item.status !== 'running' || (result.generation !== undefined && result.generation !== (item.recovery_gen ?? 0))
        || (result.executionId !== undefined && result.executionId !== item.execution_id)) return;
      const resolved = await this.deps.completion?.resolve?.(item, result.failed === true);
      if (resolved) result = { ...result, ...resolved };
      const delivery = result.delivery(item, result.output, result.failed === true);
      if (resolved?.calendarRead) {
        if (Array.isArray(delivery) || delivery.kind !== 'text' || delivery.channel !== 'local'
          || delivery.target !== item.parent_session_id) throw new Error('日程结果只能返回原本地会话。');
        delivery.association = resolved.calendarRead;
      }
      if (resolved?.verifiedReply) {
        if (Array.isArray(delivery) || delivery.kind !== 'text' || delivery.channel !== 'feishu') throw new Error('核验答复的原投递入口不匹配。');
        Object.assign(delivery, resolved.verifiedReply);
      }
      const finished = await repo.finishWithDelivery(id, result.output, result.failed === true, delivery,
        { generation: item.recovery_gen ?? 0, executionId: result.executionId });
      if (finished) {
        this.deps.track(finished);
        this.releaseUnread(finished, 'ended');
      }
      await this.fillSlots();
    });
  }

  private releaseUnread(item: WorkItemRow, end: WorkEnd): void {
    if (!this.deps.release) return;
    void this.deps.release(item, end).catch(error => this.deps.completion?.warn(`未读补充退回重评未完成：${(error as Error).message}`));
  }

  private deferRetry(attempt: { failures: number; nextAt: number }): void {
    attempt.failures += 1;
    attempt.nextAt = Date.now() + Math.min(30_000, 400 * 2 ** Math.min(attempt.failures - 1, 7));
  }

  /** Events are hints to read durable evidence. A failed hint remains queued;
   * the normal dispatcher retries it without model or external action calls. */
  async complete(id: string, checkpoint?: () => Promise<void>): Promise<void> {
    const pending = this.pending.get(id) ?? { failures: 0, nextAt: 0, recovering: false, revision: 0, checkpoints: 0 };
    pending.revision += 1; pending.recovering = false; if (!pending.failures) pending.nextAt = 0;
    pending.checkpoints += 1; this.pending.set(id, pending);
    // Flush the native completion even when the first ledger read fails. The
    // already-committed input marker plus this independent log survives exit.
    try { await checkpoint?.(); }
    catch (error) {
      this.deferRetry(pending);
      this.deps.completion?.warn(`原回合持久化待确认，将自动重试：${(error as Error).message}`);
      return;
    } finally { pending.checkpoints -= 1; }
    return this.retryCompletions();
  }

  /** One running Worker's completion is to be checked again (#351): as a restart checks it once its session is
   * no longer live — once, deciding what the evidence allows — or as a turn's end does while it still is. */
  reverify(id: string, live: boolean): Promise<void> {
    if (!this.deps.completion || !this.deps.available()) return Promise.resolve();
    this.pending.set(id, { failures: 0, nextAt: 0, recovering: !live, revision: 0, checkpoints: 0 });
    return this.retryCompletions();
  }

  reset(): void { this.pending.clear(); this.goneOn.clear(); }

  retryCompletions(): Promise<void> {
    if (this.settling) return this.settling;
    if (!this.deps.completion || !this.pending.size || !this.deps.available()) return Promise.resolve();
    // Reading/flushing a native session stays outside the lifecycle gate: a
    // newer supplement may arrive while the old turn flushes. Commit rechecks
    // its identity under the gate and in SQL, so the old turn cannot win.
    const run = async () => {
      for (const [id, attempt] of [...this.pending]) {
        if (!this.deps.available() || attempt.checkpoints || Date.now() < attempt.nextAt) continue;
        const revision = attempt.revision;
        const consumed = () => { if (attempt.revision === revision) { this.pending.delete(id); this.goneOn.delete(id); } else attempt.nextAt = 0; };
        let executionId: string | null | undefined;
        try {
          await this.idle();
          if (attempt.checkpoints) continue;
          const item = await this.deps.repo().get(id);
          if (!item || item.status !== 'running') {
            // The transaction may have committed before its acknowledgement
            // was lost. Reconcile capacity as well as the idempotent receipt.
            await this.pump();
            consumed(); continue;
          }
          executionId = item.execution_id;
          const evidence = await this.deps.repo().ownsExecution(item) ? await this.deps.completion!.read(item)
            : { kind: 'unproven' as const, reason: '执行记录与当前账本归属不符，请核对原事项。' };
          if (evidence.kind === 'pending' && !attempt.recovering) { attempt.nextAt = Date.now() + 1000; continue; }
          // A restart finds the run cut short — its input with the host and no turn at an end that decides anything,
          // or a turn cut off by a lost process or a stop — which is not a result. It is first asked to go on where
          // it is; gone on with, it is waited for as a live turn is. And it finds runs the host kept no session of:
          // nothing of those can have run, and the work is started again where nothing else of it is on record (#346).
          if (attempt.recovering && (cutShort(evidence) || neverRan(evidence))) {
            const revived = await this.deps.revive?.(item, evidence);
            if (revived === true) {
              attempt.recovering = false;
              this.goneOn.set(id, evidence.kind === 'complete' ? evidence.turn : null);
              attempt.nextAt = Date.now() + 1000; continue;
            }
            // Started again as another run: the run this check was reading is the one that was given up.
            if (revived === 'again') { consumed(); continue; }
            // Not decided yet — the host may still be making what the run needs: asked again after a pause.
            if (revived === 'later') { attempt.nextAt = Date.now() + 1000; continue; }
          }
          // Gone on with, the host's closing of the turn a lost process left open, and the abort a stop left before
          // the turn the wake opens has run, are not decided against the work. A later turn's abort is, as a live
          // turn's is.
          if (this.goneOn.has(id) && cutShort(evidence) && (evidence.kind !== 'complete' || evidence.turn === this.goneOn.get(id))) {
            attempt.nextAt = Date.now() + 1000; continue;
          }
          if (evidence.kind !== 'complete') {
            await this.gate(async () => {
              const fresh = await this.deps.repo().get(id);
              if (fresh?.status !== 'running' || fresh.execution_id !== item.execution_id) return;
              const reconciled = await this.deps.repo().update(id, { status: 'needs_reconciliation',
                progress: evidence.kind === 'unproven' ? evidence.reason : '重启后未找到可核验的原完成回合，请先核对实际结果，勿盲目重发。' });
              if (reconciled) this.deps.track(reconciled);
              await this.fillSlots();
            });
          } else {
            const failed = !!evidence.failure;
            const result = failed ? `「${item.title}」未完成：${evidence.failure}` : evidence.output;
            await this.finish(id, { output: result, failed, generation: evidence.generation, executionId: evidence.executionId,
              delivery: (row, output, failed) => {
                const ref = row.result_ref as { docUrl?: string; operationId?: string } | null;
                return workResultDelivery(row, { failed, output, dedupKey: `workitem:${row.id}:result:t${evidence.turn}${row.recovery_gen ? `:g${row.recovery_gen}` : ''}`,
                  source: ref?.docUrl ? `\n出处：${ref.docUrl}\n操作编号：${ref.operationId}` : '' });
              } });
            this.deps.completion!.delivered();
          }
          consumed();
        } catch (error) {
          this.deferRetry(attempt);
          const message = `原回合结算暂未提交，将自动重试：${(error as Error).message}`;
          this.deps.completion!.warn(message);
          try {
            await this.gate(async () => {
              const fresh = await this.deps.repo().get(id);
              if (fresh?.status === 'running' && fresh.execution_id === executionId) {
                const updated = await this.deps.repo().update(id, { progress: message });
                if (updated) this.deps.track(updated);
              }
            });
          } catch { /* DB can be wholly unavailable; the native evidence remains independent. */ }
        }
      }
    };
    this.settling = run().finally(() => { this.settling = null; });
    return this.settling;
  }

  /** Resume persisted children first, then fill slots even when the restart
   * contains only queued/accepted items. Failed recovery is visible and does
   * not consume capacity forever. */
  async recover(skip?: ReadonlySet<string>): Promise<void> {
    await this.retryStops();
    if (this.deps.completion) {
      for (const item of await this.deps.repo().list(['running'], 10000, true)) {
        // Work whose submit was never claimed (#351) was not asked of the host; it is started, not checked.
        if (item.execution_id && !skip?.has(item.id)) this.pending.set(item.id, { failures: 0, nextAt: 0, recovering: true, revision: 0, checkpoints: 0 });
      }
      await this.retryCompletions();
    }
    return this.gate(async () => {
      const repo = this.deps.repo();
      for (const item of await repo.list(['running'], 10000, true)) {
        if (item.execution_id) continue; // Same-generation settlement owns these; never resend the input.
        if (item.id.startsWith('pa24-work-notes-')) {
          await repo.update(item.id, { status: 'failed', progress: '重启中断了候选刷新；请重新发起。' });
          continue;
        }
        const gen = (item.recovery_gen ?? 0) + 1;
        await repo.setRecoveryGen(item.id, gen);
        try {
          if (!item.child_session_id) throw new Error('缺少原生 Worker 会话映射');
          await this.deps.quiesce?.(item);
          const current = { ...item, recovery_gen: gen };
          const executing = this.deps.completion ? await repo.beginExecution(current, this.deps.completion.workspacePath(), 'followup') : current;
          await this.deps.resume(executing, `[恢复 第${gen}代] 服务重启。请先核对已完成步骤与外部结果，再继续未完成部分；已成功的操作不要重复执行。`);
          await repo.update(item.id, { progress: `重启恢复（第 ${gen} 代）；等待 Worker 核对后续办` });
        } catch (error) {
          await repo.update(item.id, { status: 'needs_reconciliation', progress: `恢复输入未确认：${(error as Error).message}` });
        }
        const fresh = await repo.get(item.id);
        if (fresh) this.deps.track(fresh);
      }
      await this.fillSlots();
    });
  }
}

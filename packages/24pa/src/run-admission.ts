import { randomUUID } from 'node:crypto';
import type { PaDb, PaQueryer } from './db.js';
import type { Repos } from './repo/index.js';
import type { LaunchStatus, RunLaunchRow } from './repo/run-launch.js';
import type { WorkItemRow } from './repo/work.js';
import { launchWaitingWords } from './repo/work-item-state.js';
import { classifyLaunchRecovery, type HostSessionRead } from './launch-recovery.js';
import { hasExecutionCapacity } from './repo/execution-capacity.js';
import { neverRan, type WorkCompletion } from './work-completion.js';
import type { RunInput } from './skill-run-host.js';
import type { Pa24Start } from './host-events.js';
import { canFinishDispatchedStep } from './run-control.js';

/** What the host is asked to do once: start one run with its first input. */
export interface LaunchIntent {
  /** The first input's identifier: a Worker's execution id, or the Skill run's id. */
  id: string;
  executor: 'worker' | 'skill';
  runId: string;
  workItemId: string;
  parentSessionId: string;
  childSessionId: string;
  workspacePath: string;
  /** A direct delegation was submitted by the dispatcher and has no run_launch row. */
  direct?: true;
}

/** The host's answer. `rejected` means the host definitely did not take the input; anything the launcher
 * cannot vouch for is `unknown`. */
export type LaunchOutcome =
  | { outcome: 'accepted'; nativeMessageId: string }
  | { outcome: 'rejected' | 'unknown'; reason?: string; /** The executor's own module already ended the run and the work item (a Skill run); only the claim is left to settle. */ settled?: boolean };

export type LaunchResult = LaunchOutcome | { outcome: 'already-claimed'; status: LaunchStatus };

export type AdmittedRun = { kind: 'worker'; runId: string; inputId: string } | { kind: 'skill'; runId: string };

/** What the host kept of the session a start was to make (#351), and the inputs in it that carry the run's
 *  own marker, by native message id. */
export interface LaunchRead {
  session: HostSessionRead;
  messages: Record<string, unknown>;
}

function currentLaunchId(item: WorkItemRow) {
  return item.execution_mode === 'skill' ? item.active_skill_run_id : item.execution_id;
}

/** A late receipt belongs to its original input, never to a continuation or replacement run. */
export function isCurrentLaunch(item: WorkItemRow, intent: LaunchIntent): boolean {
  if (intent.direct ? item.decision_id || item.mandate_id : !item.decision_id) return false;
  return item.id === intent.workItemId && item.execution_mode === intent.executor && currentLaunchId(item) === intent.id
    && (intent.executor === 'worker' ? item.active_worker_run_id === intent.runId && item.execution_scope?.input === 'start' : intent.id === intent.runId);
}

export function isWaitingForLaunch(item: WorkItemRow): boolean {
  if (item.status !== 'needs_reconciliation') return false;
  const skill = item.execution_mode === 'skill';
  // The frozen PostgreSQL schema predates v45. SQLite always has the field, including when null.
  if (!('waiting_launch_id' in item)) return !!item.progress?.startsWith(launchWaitingWords[skill ? 'skill' : 'worker']);
  return !!item.waiting_launch_id && item.waiting_launch_id === currentLaunchId(item);
}
/** How long a start must have been claimed before work whose session is gone is started again (#346). A start
 *  claimed a moment ago may be one the host is still making — a plugin loaded again while the host it asked is
 *  not done — whose session is not there yet because it is on its way. */
export const DEFAULT_START_AGAIN_DELAY_MS = 5000;

/** The evidence a start's check found missing, in the owner's words. */
export const LAUNCH_GAPS: Readonly<Record<string, string>> = {
  'ledger.submitClaim': '账本里没有领取提交的记录',
  'host.session': '宿主里找不到这次运行的原会话，尚未写入或从未建立',
  'host.runIdentity': '原会话的工作区或父子会话与这次运行不符',
  'host.executionInput': '原会话里没有带这次执行标识的首条输入',
  'host.executionInput.ambiguous': '原会话里有两条输入带着同一次执行的标识',
};

/** What came of trying to start one work item the entry accepted. */
export type StartResult =
  | { started: true; nativeMessageId: string }
  /** Capacity is taken right now, or the submit was already claimed and recovery owns it (#351). */
  | { started: false; reason: 'no-capacity' | 'claimed-before' }
  /** The start did not happen, or nobody can vouch that it did not: the item says which. */
  | { started: false; reason: 'failed'; uncertain: boolean; error: string };

/** The host answered a start and the ledger could not keep the answer (#351). The claim is on record, and
 * the answer is kept by the admission until a later poll writes it. Nothing is decided about the work here:
 * a run the host took goes on, and is not stopped for the ledger's fault. */
export class ReceiptUnwrittenError extends Error {
  constructor(readonly outcome: LaunchOutcome, cause: unknown) {
    super(`启动回执未入账：${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = 'ReceiptUnwrittenError';
  }
}

/** How a Run is safely formed and started, for every kind of executor: execution capacity, the durable
 * submit claim and the host's receipt. Why the work is allowed is WorkRouter's. */
export class RunAdmission {
  constructor(private readonly deps: {
    db: PaDb; repos: Repos<'workItems' | 'workInputs' | 'workerRuns' | 'runLaunches' | 'skillRuns' | 'runControls' | 'modelBudget'>; maxWorkers: () => number; workspacePath: () => string;
    launch: (intent: LaunchIntent) => Promise<LaunchOutcome>;
    read: (intent: LaunchIntent) => Promise<LaunchRead>;
    canResumeDirect: (item: WorkItemRow) => Promise<boolean>;
    skillProven: (runId: string, message: RunInput) => Promise<void>;
    reverify: (workItemId: string, childSessionId: string) => Promise<void>;
    enabledWorker: (role: string) => boolean;
    wake: (item: WorkItemRow, runId: string, nativeMessageId: string) => Promise<boolean | 'missing-parent'>;
    untouched: (item: WorkItemRow) => Promise<boolean>;
    restarted: (previous: WorkItemRow, next: WorkItemRow) => Promise<void>;
    track: (item: WorkItemRow) => void;
    /** How long a start must have been claimed before it can be taken for lost (#346): the host may still be
     *  making one it was asked for a moment ago. */
    startAgainDelayMs?: () => number;
    /** Told as a step of a start begins, before anything of it is done. */
    step?(event: Pa24Start): void;
  }) {}

  /** The starts this process is asking the host right now. Their answer is on its way; a check would only
   * find the claim and mistake it for a lost answer. */
  private readonly asking = new Set<string>();
  /** The work items a start is being made for right now, from the capacity claim on. */
  private readonly starting = new Set<string>();
  /** The host's answers the ledger could not keep (#351), by launch id, until a later poll writes them.
   * An answer kept here is not looked for in the host's store: it is not in doubt. */
  private readonly unwritten = new Map<string, LaunchOutcome>();
  private recovery: Promise<void> | null = null;
  /** What the last failed write or check of one start said, so that a fault that stays is not repeated at every poll. */
  private readonly said = new Map<string, string>();

  /** Claims execution capacity for one accepted work item, after its acceptance has committed. A
   * professional Worker's first input is bound to a new run here; a Skill run keeps the id it was given. */
  async admit(workItemId: string): Promise<{ admitted: boolean; run: AdmittedRun | null }> {
    this.deps.step?.({ step: 'capacity', workItemId });
    return this.deps.db.withTransaction(async tx => {
      const { workItems, workInputs, skillRuns } = this.deps.repos;
      const item = await workItems.get(workItemId);
      if (!item) throw new Error('交办不存在，不能领取执行资格。');
      const maxWorkers = this.deps.maxWorkers();
      if (item.execution_mode === 'skill') {
        const runId = item.active_skill_run_id;
        if (!runId) throw new Error('交办没有待启动的 Skill 运行。');
        if ((await skillRuns.get(runId))?.status === 'running') return { admitted: true, run: { kind: 'skill', runId } };
        const admitted = await skillRuns.claimLaunch(runId, '正在提交原生运行', maxWorkers);
        return { admitted, run: admitted ? { kind: 'skill', runId } : null };
      }
      const first = (await workInputs.forWork(workItemId, tx)).find(input => input.kind === 'start');
      if (!first) throw new Error('交办没有待投的首条输入。');
      if (first.run_id) return { admitted: true, run: { kind: 'worker', runId: first.run_id, inputId: first.id } };
      const claimed = await workItems.claim(workItemId, maxWorkers);
      if (!claimed) return { admitted: false, run: null };
      const executing = await workItems.beginExecution(claimed, this.deps.workspacePath(), 'start', undefined, undefined, first.id);
      await workInputs.bind(tx, first.id, executing.active_worker_run_id!);
      return { admitted: true, run: { kind: 'worker', runId: executing.active_worker_run_id!, inputId: first.id } };
    });
  }

  /** Starts one work item the entry accepted, now: its capacity first and — once that is claimed — its submit. */
  async start(workItemId: string): Promise<StartResult> {
    const item = await this.deps.repos.workItems.get(workItemId);
    return item ? this.startItem(item) : { started: false, reason: 'failed', uncertain: false, error: '交办不存在，不能启动。' };
  }

  /** Starts what the entry accepted and is still waiting, oldest first, each as far as capacity allows. */
  async pump(): Promise<void> {
    for (const item of await this.deps.repos.workItems.dispatchWaiting()) await this.startItem(item);
  }

  private async startItem(item: WorkItemRow): Promise<StartResult> {
    let launchId: string | undefined;
    this.starting.add(item.id);
    try {
      const { admitted, run } = await this.admit(item.id);
      if (!admitted || !run) return { started: false, reason: 'no-capacity' };
      launchId = run.kind === 'worker' ? run.inputId : run.runId;
      const result = await this.launch(launchId);
      if (result.outcome === 'already-claimed') return { started: false, reason: 'claimed-before' };
      if (result.outcome === 'accepted') return { started: true, nativeMessageId: result.nativeMessageId };
      // The host declined for sure, or nobody can vouch either way: the item ends or waits to be checked, as
      // the direct path's does.
      await this.notStarted(item, result.outcome === 'unknown', result.reason ?? '宿主未说明原因', launchId, result.settled);
      return { started: false, reason: 'failed', uncertain: result.outcome === 'unknown', error: result.reason ?? '' };
    } catch (error) {
      // The host answered and only the ledger refused the answer. A start the host took is a start; one it
      // did not take is ended when its answer is on record. The run is not stopped for the ledger's fault.
      if (error instanceof ReceiptUnwrittenError) {
        if (error.outcome.outcome === 'accepted') return { started: true, nativeMessageId: error.outcome.nativeMessageId };
        return { started: false, reason: 'failed', uncertain: error.outcome.outcome === 'unknown', error: error.outcome.reason ?? '' };
      }
      // Before the submit was claimed nothing reached the host; after it, only a check can tell.
      const uncertain = !!launchId;
      await this.notStarted(item, uncertain, (error as Error).message, launchId);
      return { started: false, reason: 'failed', uncertain, error: (error as Error).message };
    } finally { this.starting.delete(item.id); }
  }

  /** Work the process that was lost had prepared and never asked the host for (#351): its capacity taken, its
   * run and first input bound, and no submit claim on record. The other recoveries of a restart leave it
   * alone — nothing was ever asked for it — until `startClaimed` makes the start. A later execution of the
   * same work — the owner's supplement to a finished run — goes to the session that exists and claims
   * nothing: it is not a start, whatever else it has in common with one. */
  async pendingStarts(): Promise<WorkItemRow[]> {
    return (await this.deps.repos.workItems.takenUnsubmitted())
      .filter(item => (item.execution_mode === 'skill' || item.execution_scope?.input === 'start') && !this.starting.has(item.id));
  }

  /** Starts work found by `pendingStarts`, once each, on the run and the execution its acceptance had made.
   * What the host answers is recorded as for any start. */
  async startClaimed(items: readonly WorkItemRow[]): Promise<void> {
    for (const item of items) {
      this.starting.add(item.id);
      const launchId = currentLaunchId(item)!;
      try {
        const result = await this.launch(launchId);
        // Claimed since it was found: that start is another's, or its answer is on record already.
        if (result.outcome === 'accepted' || result.outcome === 'already-claimed') continue;
        await this.notStarted(item, result.outcome === 'unknown', result.reason ?? '宿主未说明原因', launchId, result.settled);
      } catch (error) {
        // The host answered and only the ledger refused the answer: the item is told once the answer is written.
        if (!(error instanceof ReceiptUnwrittenError)) await this.notStarted(item, true, (error as Error).message, launchId);
      } finally { this.starting.delete(item.id); }
    }
  }

  /** Brings the ledger up to date for the starts whose answer is not on record (#351). An answer this
   * process heard and could not write is written as heard, and nothing is read. Anything else was lost with
   * a process — between the host's taking a first input and its receipt — and is decided from the ledger and
   * from what the host's own store kept of the session: nothing else. The host is not asked again from here
   * and nothing is sent: one input found is the original's own receipt, written back on the original run;
   * anything else is left to be checked, with the item saying what is missing. In one case the item says
   * instead that the start is being confirmed, and the work is started again by `startAgain` — elsewhere, in
   * the recovery's own order. A start whose write or check fails is not decided, and does not stop the others. */
  recover(): Promise<void> {
    // Concurrent polls must wait for the same receipt and the same post-commit check.
    return this.recovery ??= this.recoverClaims().finally(() => { this.recovery = null; });
  }

  private async recoverClaims(): Promise<void> {
    for (const row of await this.deps.repos.runLaunches.unanswered()) {
      if (this.asking.has(row.id)) continue;
      const heard = this.unwritten.get(row.id);
      try {
        if (heard) {
          await this.writeHeard(row.id, heard);
          continue;
        }
        const intent = await this.intent(row.id, this.deps.db);
        const read = await this.deps.read(intent);
        const decision = classifyLaunchRecovery({ submitClaimed: true }, read.session);
        // Host reads occur outside the transaction. Another poll may have settled
        // or abandoned the claim in the meantime, even while this read was pending.
        const backfilled = await this.deps.db.withTransaction(async tx => {
          const claim = await this.deps.repos.runLaunches.get(row.id, tx);
          if (!claim || claim.native_message_id || !['claimed', 'unknown'].includes(claim.status)
            || claim.run_id !== intent.runId || claim.work_item_id !== intent.workItemId || claim.executor !== intent.executor) return false;
          if (decision.disposition !== 'backfill') {
            await this.unverified(intent, decision.gaps ?? [], claim.reason, tx);
            return false;
          }
          const nativeMessageId = decision.nativeMessageId!;
          await this.record(intent, { outcome: 'accepted', nativeMessageId }, tx);
          await this.backfill(intent, read.messages[nativeMessageId], tx);
          return true;
        });
        if (backfilled) await this.checked(intent);
        this.said.delete(row.id);
      } catch (error) { this.reportCheckError(row.id, error); }
    }
    for (const item of await this.deps.repos.workItems.directLaunchWaits()) {
      try {
        await this.recoverDirect(item);
        this.said.delete(item.execution_id!);
      } catch (error) { this.reportCheckError(item.execution_id!, error); }
    }
  }

  /** A launch receipt and its original waiting state move together in the ledger. */
  private async backfill(intent: LaunchIntent, message: unknown, tx: PaQueryer): Promise<void> {
    const { workItems, skillRuns } = this.deps.repos;
    if (intent.executor === 'skill') await this.deps.skillProven(intent.runId, message as RunInput);
    const item = await workItems.get(intent.workItemId, tx);
    if (!item || !isCurrentLaunch(item, intent) || !isWaitingForLaunch(item)) return;
    if (intent.executor === 'skill' && (await skillRuns.get(intent.runId))?.status !== 'running') return;
    const updated = await workItems.update(item.id, { status: 'running', progress: '启动回执已补记；沿原运行核对采用与结果。' }, undefined, tx);
    if (updated) this.deps.track(updated);
  }

  private async checked(intent: LaunchIntent): Promise<void> {
    const item = await this.deps.repos.workItems.get(intent.workItemId);
    if (item?.status === 'running' && intent.executor === 'worker' && isCurrentLaunch(item, intent)) {
      await this.deps.reverify(item.id, intent.childSessionId);
    }
  }

  private async restartIfSafe(item: WorkItemRow, launchId: string, reason: string): Promise<'again' | 'waiting' | false> {
    const again = await this.startAgain(item.id, launchId, reason);
    if (!again || again === 'waiting') return again ?? false;
    await this.deps.restarted(item, again);
    return 'again';
  }

  /** Whether the host took a first input cannot be told from what is on record (#351). The item says what is
   * missing; it is not resent, and nothing is sent on its behalf. It is started again in one case: the host kept
   * no session for the start, so nothing of it can have run (#346). An item that waits for some other reason
   * keeps what it says, and has what is missing said after it. */
  private async unverified(intent: LaunchIntent, gaps: string[], reason: string | null, tx: PaQueryer): Promise<void> {
    const item = await this.deps.repos.workItems.get(intent.workItemId, tx);
    if (!item || !['running', 'needs_reconciliation'].includes(item.status) || !isCurrentLaunch(item, intent)) return;
    const waiting = launchWaitingWords[item.execution_mode === 'skill' ? 'skill' : 'worker'];
    const missing = gaps.map(gap => LAUNCH_GAPS[gap] ?? gap).join('；'), lack = reason ? `${reason}（${missing}）` : missing;
    if (item.status === 'needs_reconciliation' && !isWaitingForLaunch(item)) {
      // Told once, whatever had the item wait first, or though it has said nothing yet: the evidence is shown for
      // this reason too.
      const note = `启动核对所缺：${lack}。`;
      if (item.progress?.includes(note)) return;
      const noted = await this.deps.repos.workItems.update(item.id, { progress: `${item.progress ?? ''}${note}` }, undefined, tx);
      if (noted) this.deps.track(noted);
      return;
    }
    // The host kept no session for this start: nothing of it can have run. The work is started again, as another
    // run in another session — unless the start was claimed a moment ago, when the host may still be making it
    // and the item only says so until the next look.
    if (intent.executor === 'worker' && gaps.length === 1 && gaps[0] === 'host.session') {
      const again = await this.restartIfSafe(item, intent.id, '宿主里没有留下这次运行的原会话。');
      if (again === 'again') return;
      if (again === 'waiting') {
        const confirming = `${waiting}：${lack}。正在确认原会话确已不在；稍后仍找不到，就重新启动一次，不重发。`;
        if (item.status === 'needs_reconciliation' && item.progress === confirming) return;
        const updated = await this.deps.repos.workItems.update(item.id, { status: 'needs_reconciliation', waiting_launch_id: intent.id, progress: confirming }, undefined, tx);
        if (updated) this.deps.track(updated);
        return;
      }
    }
    const progress = `${waiting}：${lack}。没有重新启动，也没有重发；请核对原会话后决定。`;
    if (item.status === 'needs_reconciliation' && item.progress === progress) return;
    const updated = await this.deps.repos.workItems.update(item.id, { status: 'needs_reconciliation', waiting_launch_id: intent.id, progress }, undefined, tx);
    if (updated) this.deps.track(updated);
  }

  /** Resume an interrupted run on its original accepted input, or decide when one replacement is possible. */
  async reviveWorker(item: WorkItemRow, evidence: WorkCompletion): Promise<boolean | 'again' | 'later'> {
    if (item.execution_mode !== 'worker' || !item.child_session_id || !item.parent_session_id || !item.execution_id) return false;
    const { db, repos } = this.deps, executionId = item.execution_id;
    try {
      const run = await repos.workerRuns.current(item.id);
      if (!run || run.status !== 'running' || !this.deps.enabledWorker(item.role)) return false;
      if (db.kind === 'sqlite' && (await repos.modelBudget.releases(run.id)).some(row => row.status === 'ready')) return 'later';
      const control = await repos.runControls.get(run.id);
      if (control && (!canFinishDispatchedStep(control.state) || control.state.blocks.some(block => block.kind === 'budget'))) return false;
      await repos.workItems.assertKnownEffects(item.id, true);
      if (neverRan(evidence)) {
        const restarted = await this.restartIfSafe(item, executionId, '宿主里没有留下这次运行的原会话。');
        return restarted === 'waiting' ? 'later' : restarted;
      }

      const nativeId = await db.withTransaction(async tx => {
        const current = await repos.workItems.get(item.id, tx);
        if (!current || current.status !== 'running' || current.execution_id !== executionId || current.active_worker_run_id !== run.id
          || current.revision !== item.revision || !await repos.workItems.ownsExecution(current)) return null;
        const input = (await repos.workerRuns.inputs(run.id, tx)).find(row => row.execution_id === executionId);
        if (!input || input.status === 'rejected') return null;
        // Routed first starts are settled by recoverClaims. The completion read
        // cannot bypass the durable submit claim or its exact native receipt.
        if (current.decision_id && current.execution_scope?.input === 'start') {
          const claim = await repos.runLaunches.get(executionId, tx);
          if (claim?.status === 'claimed' || claim?.status === 'unknown') return false;
          return claim?.status === 'accepted' && claim.native_message_id === input.native_message_id ? input.native_message_id : null;
        }
        if (input.native_message_id) return input.native_message_id;
        // A direct start or a supplement has no separate launch claim.
        if (evidence.kind !== 'pending' || !evidence.input) return null;
        await repos.workerRuns.inputReceipt(executionId, 'received', evidence.input, undefined, undefined, tx);
        return evidence.input;
      });
      if (nativeId === false) return 'later';
      if (!nativeId) return false;
      const wake = await this.deps.wake(item, run.id, nativeId);
      if (wake !== 'missing-parent') return wake;
      if (!await this.deps.untouched(item)) return false;
      const restarted = await this.restartIfSafe(item, executionId, '宿主没有留下发起会话对运行会话的记录，原会话无法接续。');
      return restarted === 'waiting' ? 'later' : restarted;
    } catch (error) {
      console.warn(`[pa24] 原运行未能接续，按未接续处理（${item.id}）：${(error as Error).message}`);
      return false;
    }
  }

  private reportCheckError(id: string, error: unknown): void {
    const message = (error as Error).message;
    if (this.said.get(id) !== message) console.warn(`[pa24] 启动回执未核对：${message}`);
    this.said.set(id, message);
  }

  /** A direct start waiting for a lost answer has already been submitted. No evidence here permits another submit. */
  private async recoverDirect(item: WorkItemRow): Promise<void> {
    const { workItems, workerRuns, runControls } = this.deps.repos;
    const scope = item.execution_scope!;
    const intent: LaunchIntent = { direct: true, executor: 'worker', id: item.execution_id!, runId: item.active_worker_run_id!,
      workItemId: item.id, parentSessionId: scope.parentSessionId, childSessionId: scope.childSessionId, workspacePath: scope.workspacePath };
    const read = await this.deps.read(intent);
    const { nativeMessageId } = classifyLaunchRecovery({ directSubmitted: true }, read.session);
    if (!nativeMessageId || !await this.deps.canResumeDirect(item)) return;
    const resumed = await this.deps.db.withTransaction(async tx => {
      const [current] = await workItems.directLaunchWaits(tx, item.id);
      if (!current || current.revision !== item.revision || current.delivery !== item.delivery || current.role !== item.role || !isCurrentLaunch(current, intent)
        || (current.native_message_id && current.native_message_id !== nativeMessageId)) return false;
      const control = await runControls.get(intent.runId);
      if (!control || !canFinishDispatchedStep(control.state) || control.state.blocks.length) return false;
      if (!await hasExecutionCapacity(tx, this.deps.maxWorkers(), { workId: item.id, parentSessionId: item.parent_session_id })) return false;
      await workItems.assertKnownEffects(item.id, true);
      await workerRuns.inputReceipt(intent.id, 'received', nativeMessageId, undefined, undefined, tx);
      await this.backfill(intent, read.messages[nativeMessageId], tx);
      return true;
    });
    if (resumed) await this.checked(intent);
  }

  /** A start's answer this process could not write when it came, written now. One the host did not confirm
   * ends its item as it would have at the time; one the host took leaves the item with its run. */
  private async writeHeard(id: string, outcome: LaunchOutcome): Promise<void> {
    const intent = await this.intent(id, this.deps.db);
    await this.settle(intent, outcome);
    this.unwritten.delete(id);
    if (outcome.outcome === 'accepted') return;
    const item = await this.deps.repos.workItems.get(intent.workItemId);
    if (item) await this.notStarted(item, outcome.outcome === 'unknown', outcome.reason ?? '宿主未说明原因', id, outcome.settled);
    this.said.delete(id);
  }

  /** Starts the work of a Worker's first execution again, as another run on another session, and gives up the
   *  start that was lost (#346; the owner's ruling of 2026-12-10): the host kept no session for it, or one it
   *  will not carry a message to, so that run can never go on where it is. Only where nothing of the first start
   *  can be repeated — the run is the work's first, and no call of it and no operation of the work is on record —
   *  and only once: a second start lost as the first was is left to be checked, as any other is. What the first
   *  start took stays on record, closed as given up. The work takes another execution, in another session: started
   *  as work whose submit was never claimed is where the entry made it — in the recovery's own order, not from
   *  here — and as work taken and not yet started is where the dispatcher starts work itself, the direct path,
   *  which keeps no decision and no claim of a start. Gives the item as it stands then, null when the work is not
   *  started again, and 'waiting' when the start was made too recently to be one the host is not still making: it
   *  is looked at again later. */
  async startAgain(workItemId: string, launchId: string, reason: string): Promise<WorkItemRow | 'waiting' | null> {
    const { workItems, workInputs, runLaunches, workerRuns } = this.deps.repos;
    return this.deps.db.withTransaction(async tx => {
      const item = await workItems.get(workItemId, tx);
      if (!item || item.execution_mode !== 'worker' || item.execution_id !== launchId || !item.active_worker_run_id) return null;
      // Work the direct path took has no decision, and made no claim for its start.
      const direct = !item.decision_id;
      if (!direct && !item.mandate_id) return null;
      if (item.status !== 'running' && !isWaitingForLaunch(item)) return null;
      // The first execution of the work: a later one, a start already started again, or one whose answer is on
      // its way to the ledger, is left as it is.
      if ((item.recovery_gen ?? 0) !== 0 || item.execution_scope?.input !== 'start' || this.asking.has(launchId) || this.unwritten.has(launchId)) return null;
      const launch = direct ? null : await runLaunches.get(launchId, tx);
      if (!direct && (!launch || launch.run_id !== item.active_worker_run_id || launch.work_item_id !== item.id || launch.executor !== 'worker')) return null;
      // A start taken a moment ago may be one the host is still making, whose session is not there yet because it
      // is on its way: when its claim was made says so, or — where none was — when its run was.
      const takenAt = launch ? launch.created_at : (await workerRuns.get(item.active_worker_run_id, tx))?.created_at;
      if (!takenAt || Date.now() - takenAt.getTime() < (this.deps.startAgainDelayMs?.() ?? DEFAULT_START_AGAIN_DELAY_MS)) return 'waiting';
      if (await workerRuns.did(workItemId, tx)) return null;
      // As any start, it waits for a slot: the one the lost start had was let go while it was being confirmed,
      // and may have been taken since. On the direct path the queue is where it waits.
      if (!direct && !await hasExecutionCapacity(tx, this.deps.maxWorkers(), { workId: workItemId })) return 'waiting';
      // What the host itself said of the start, where it said anything, stays with the claim that is given up.
      const said = launch?.reason ? `${reason}宿主当时说：${launch.reason}` : reason;
      const givenUp = `${said}这次启动已放弃，未执行任何动作；已另行启动。`;
      if (launch) await runLaunches.settle(launchId, 'abandoned', { reason: givenUp }, tx);
      await workerRuns.giveUp(item.active_worker_run_id, givenUp, tx);
      if (direct) return workItems.startAgain(workItemId, { session: `pa24-worker-session-${randomUUID()}`, generation: 1,
        progress: '原会话接不上，已重新启动；排队等待 Worker', queued: true }, tx);
      const again = await workItems.startAgain(workItemId, { session: `pa24-worker-session-${randomUUID()}`, generation: 1,
        progress: '原会话接不上，已重新启动；Worker 正在处理' }, tx);
      const executionId = randomUUID();
      // The start is the work's own again, on the decision and the mandate it was accepted by.
      await workInputs.prepare({ id: executionId, workItemId, decisionId: item.decision_id!, mandateId: item.mandate_id! }, tx);
      const executing = await workItems.beginExecution(again, this.deps.workspacePath(), 'start', undefined, undefined, executionId);
      await workInputs.bind(tx, executionId, executing.active_worker_run_id!);
      return await workItems.get(workItemId, tx);
    });
  }

  private async notStarted(item: WorkItemRow, uncertain: boolean, reason: string, launchId?: string, settled = false): Promise<void> {
    if (settled) return;
    const { workItems, runLaunches } = this.deps.repos;
    await this.deps.db.withTransaction(async tx => {
      const current = await workItems.get(item.id, tx);
      if (!current || !['running', 'queued'].includes(current.status)) return;
      if (launchId) {
        const claim = await runLaunches.get(launchId, tx);
        if (launchId !== currentLaunchId(current)
          || claim?.status === 'accepted' || claim?.status === 'abandoned') return;
      }
      await workItems.recordStartFailure(current, { unknown: uncertain, reason, launchId }, tx);
    });
  }

  /** Claims the right to submit one run's first input, durably, and only then calls the host. The claim
   * is on record before the call, so a process lost in between is never read as "never submitted". */
  async launch(id: string): Promise<LaunchResult> {
    this.deps.step?.({ step: 'submit', launchId: id });
    const claim: { existing: RunLaunchRow } | { intent: LaunchIntent } = await this.deps.db.withTransaction(async tx => {
      const { runLaunches } = this.deps.repos;
      const prior = await runLaunches.get(id, tx);
      if (prior) return { existing: prior };
      const intent = await this.intent(id, tx);
      const claimed = await runLaunches.claim({ id: intent.id, executor: intent.executor, run_id: intent.runId, work_item_id: intent.workItemId }, tx);
      return claimed ? { intent } : { existing: (await runLaunches.get(id, tx))! };
    });
    if (!('intent' in claim)) return { outcome: 'already-claimed', status: claim.existing.status };

    let outcome: LaunchOutcome;
    this.asking.add(claim.intent.id);
    try {
      try { outcome = await this.deps.launch(claim.intent); }
      catch (error) { outcome = { outcome: 'unknown', reason: (error as Error).message }; }
      try { await this.settle(claim.intent, outcome); }
      catch (error) { this.unwritten.set(claim.intent.id, outcome); throw new ReceiptUnwrittenError(outcome, error); }
      return outcome;
    } finally { this.asking.delete(claim.intent.id); }
  }

  /** The run and sessions one first input belongs to, read from the run's own records. */
  private async intent(id: string, tx: PaQueryer): Promise<LaunchIntent> {
    const { workInputs, workItems, skillRuns } = this.deps.repos;
    const input = await workInputs.get(id, tx);
    if (input) {
      if (!input.run_id) throw new Error('这条首条输入尚未领取执行资格，不能领取提交。');
      const item = (await workItems.get(input.work_item_id))!, scope = item.execution_scope!;
      return { id, executor: 'worker', runId: input.run_id, workItemId: item.id, parentSessionId: scope.parentSessionId, childSessionId: scope.childSessionId, workspacePath: scope.workspacePath };
    }
    const run = await skillRuns.get(id);
    if (run) return { id, executor: 'skill', runId: run.id, workItemId: run.work_item_id, parentSessionId: run.source_session_id, childSessionId: run.session_id, workspacePath: run.workspace_path };
    throw new Error('没有这个待启动的运行意图。');
  }

  /** The host's answer goes on the claim. A Worker's first input also gets it in the run's input journal;
   * a Skill run's inputs are recorded from the host's own events. */
  private async settle(intent: LaunchIntent, outcome: LaunchOutcome): Promise<void> {
    await this.deps.db.withTransaction(tx => this.record(intent, outcome, tx));
  }

  private async record(intent: LaunchIntent, outcome: LaunchOutcome, tx: PaQueryer): Promise<void> {
    await this.deps.repos.runLaunches.settle(intent.id, outcome.outcome,
      { nativeMessageId: outcome.outcome === 'accepted' ? outcome.nativeMessageId : null, reason: outcome.outcome === 'accepted' ? null : outcome.reason ?? null }, tx);
    if (intent.executor === 'worker') {
      await this.deps.repos.workerRuns.inputReceipt(intent.id, outcome.outcome === 'accepted' ? 'received' : outcome.outcome,
        outcome.outcome === 'accepted' ? outcome.nativeMessageId : undefined, undefined, outcome.outcome === 'accepted' ? undefined : outcome.reason, tx);
    }
  }
}

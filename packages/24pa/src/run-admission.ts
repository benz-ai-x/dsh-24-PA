import type { PaDb, PaQueryer } from './db.js';
import type { Repos } from './repo/index.js';
import type { LaunchStatus, RunLaunchRow } from './repo/run-launch.js';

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
}

/** The host's answer. `rejected` means the host definitely did not take the input; anything the launcher
 * cannot vouch for is `unknown`. */
export type LaunchOutcome =
  | { outcome: 'accepted'; nativeMessageId: string }
  | { outcome: 'rejected' | 'unknown'; reason?: string };

export type LaunchResult = LaunchOutcome | { outcome: 'already-claimed'; status: LaunchStatus };

export type AdmittedRun = { kind: 'worker'; runId: string; inputId: string } | { kind: 'skill'; runId: string };

/** How a Run is safely formed and started, for every kind of executor: execution capacity, the durable
 * submit claim and the host's receipt. Why the work is allowed is WorkRouter's. */
export class RunAdmission {
  constructor(private readonly deps: {
    db: PaDb; repos: Repos; maxWorkers: () => number; workspacePath: () => string;
    launch: (intent: LaunchIntent) => Promise<LaunchOutcome>;
  }) {}

  /** Claims execution capacity for one accepted work item, after its acceptance has committed. A
   * professional Worker's first input is bound to a new run here; a Skill run keeps the id it was given. */
  async admit(workItemId: string): Promise<{ admitted: boolean; run: AdmittedRun | null }> {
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

  /** Claims the right to submit one run's first input, durably, and only then calls the host. The claim
   * is on record before the call, so a process lost in between is never read as "never submitted". */
  async launch(id: string): Promise<LaunchResult> {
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
    try { outcome = await this.deps.launch(claim.intent); }
    catch (error) { outcome = { outcome: 'unknown', reason: (error as Error).message }; }
    await this.settle(claim.intent, outcome);
    return outcome;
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
    await this.deps.db.withTransaction(async tx => {
      await this.deps.repos.runLaunches.settle(intent.id, outcome.outcome,
        { nativeMessageId: outcome.outcome === 'accepted' ? outcome.nativeMessageId : null, reason: outcome.outcome === 'accepted' ? null : outcome.reason ?? null }, tx);
      if (intent.executor === 'worker') {
        await this.deps.repos.workerRuns.inputReceipt(intent.id, outcome.outcome === 'accepted' ? 'received' : outcome.outcome,
          outcome.outcome === 'accepted' ? outcome.nativeMessageId : undefined, undefined, outcome.outcome === 'accepted' ? undefined : outcome.reason, tx);
      }
    });
  }
}

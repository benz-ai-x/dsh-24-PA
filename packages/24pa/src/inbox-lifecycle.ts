import type { InboxRepo, InboxRow } from './repo.js';

// Only for a local receipt transaction which did not commit. Leave the claim
// in processing for resetProcessing on restart, never retry in the same drain.
export class RetryInboxOnRestart extends Error {}

/** Owns a received message until its reply is durable. A workspace may retire
 * only after both dispatch and admitted turns have released its ledger. */
export class InboxLifecycle {
  private paused = false;
  private draining: Promise<void> | null = null;
  private readonly admissions = new Map<string, Promise<void>>();
  private readonly replies = new Map<string, { inboxId: string; requestId: string; provisional?: string; finish?: () => Promise<void> }[]>();
  private finishing: Promise<void> | null = null;

  constructor(private readonly deps: {
    repo(): InboxRepo | null;
    available(): boolean;
    process(row: InboxRow): Promise<void>;
    execute?<T>(work: () => Promise<T>): Promise<T>;
  }) {}

  async assertIdle(): Promise<void> {
    await this.flushReplies();
    if (this.admissions.size || [...this.replies.values()].some(q => q.length) || await this.deps.repo()?.hasUnsettled()) {
      throw new Error('有已接收消息正在处理或等待回传；请完成后再切换工作区或接入身份。');
    }
    await this.draining;
  }

  async pauseForSwitch(): Promise<void> { this.paused = true; await this.assertIdle(); }
  resume(): void { this.paused = false; this.dispatch(); }
  async stop(): Promise<void> { this.paused = true; await this.draining; await this.flushReplies().catch(() => {}); }

  dispatch(): void {
    if (this.paused || this.draining || !this.deps.available()) return;
    const repo = this.deps.repo();
    if (!repo) return;
    this.draining = (this.deps.execute ? this.deps.execute(() => this.drain(repo)) : this.drain(repo)).catch(() => {}).finally(() => { this.draining = null; });
  }

  private async drain(repo: InboxRepo): Promise<void> {
    await this.flushReplies();
    while (!this.paused && this.deps.available()) {
      const rows = await repo.claim(5);
      if (!rows.length) return;
      for (const row of rows) {
        try { await this.deps.process(row); }
        catch (error) {
          if (error instanceof RetryInboxOnRestart) {
            await repo.mark(row.event_id, { status: 'processing', error: error.message }).catch(() => {});
            continue;
          }
          const admitted = (await repo.get(row.event_id))?.status === 'admitted';
          const status = admitted && (error as { outcome?: string }).outcome !== 'rejected' ? 'admitted' : 'rejected';
          // Local bookkeeping failure after acceptance never makes an input
          // retryable. The persisted intent and in-memory identity survive.
          await repo.mark(row.event_id, { status, error: (error as Error).message }).catch(() => {});
        }
      }
    }
  }

  async admit(sessionId: string, inboxId: string, requestId: string, submit: () => Promise<string | void>): Promise<void> {
    const repo = this.deps.repo()!;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    this.admissions.set(sessionId, pending);
    try {
      // Persist intent before crossing the host boundary. A timeout after
      // acceptance must never turn into an automatically resendable input.
      await repo.mark(inboxId, { status: 'admitted', requestId, targetSession: sessionId });
      const queue = this.replies.get(sessionId) ?? [];
      const reply = { inboxId, requestId, provisional: requestId };
      queue.push(reply);
      this.replies.set(sessionId, queue);
      try {
        const acceptedMessageId = await submit();
        if (typeof acceptedMessageId === 'string') {
          // Keep the host identity before any fallible local write. A later
          // consumed-turn receipt can repair this write without resending.
          reply.requestId = acceptedMessageId;
          await repo.mark(inboxId, { status: 'admitted', requestId: acceptedMessageId }, { sessionId, requestId });
        }
      }
      catch (error) {
        if ((error as { outcome?: string }).outcome === 'rejected') {
          queue.splice(queue.indexOf(reply), 1);
          throw error;
        }
        await repo.mark(inboxId, { status: 'admitted', requestId: reply.requestId, error: `宿主接纳待核对，不能自动重发：${(error as Error).message}` },
          { sessionId, requestId: reply.requestId, provisional: requestId }).catch(() => {});
      }
    } finally {
      this.admissions.delete(sessionId);
      release();
    }
  }

  async complete(sessionId: string, requestIds: ReadonlySet<string>, deliver: (inboxId: string) => Promise<void>, failure?: string | ((inboxId: string) => string | undefined)): Promise<void> {
    await this.admissions.get(sessionId);
    const repo = this.deps.repo()!;
    for (const pending of this.replies.get(sessionId) ?? []) {
      // If saving the host id failed, recovery still identifies this one
      // admission by its provisional id. Check the current row below too.
      if (pending.finish || !(requestIds.has(pending.requestId) || pending.provisional && requestIds.has(pending.provisional))) continue;
      pending.finish = async () => {
        const current = await repo.get(pending.inboxId);
        if (current?.status !== 'admitted' || current.target_session !== sessionId
          || (current.request_id !== pending.requestId && current.request_id !== pending.provisional)) return;
        await deliver(pending.inboxId);
        const error = typeof failure === 'function' ? failure(pending.inboxId) : failure;
        await repo.mark(pending.inboxId, { status: error ? 'rejected' : 'delivered', requestId: pending.requestId, error },
          { sessionId, requestId: pending.requestId, provisional: pending.provisional });
      };
    }
    await this.flushReplies();
  }

  async cancelTarget(sessionId: string, error: string): Promise<void> {
    await this.admissions.get(sessionId);
    await this.deps.repo()!.rejectForTarget(sessionId, error);
    this.replies.delete(sessionId);
  }
  restore(row: InboxRow): void {
    if (row.status !== 'admitted' || !row.target_session || !row.request_id) return;
    const queue = this.replies.get(row.target_session) ?? [];
    if (!queue.some(item => item.inboxId === row.event_id)) queue.push({ inboxId: row.event_id, requestId: row.request_id });
    this.replies.set(row.target_session, queue);
  }

  private flushReplies(): Promise<void> {
    if (this.finishing) return this.finishing;
    this.finishing = (async () => {
      for (const queue of this.replies.values()) {
        for (let index = 0; index < queue.length;) {
          const reply = queue[index]!;
          if (!reply.finish) { index++; continue; }
          await reply.finish(); queue.splice(index, 1);
        }
      }
    })().finally(() => { this.finishing = null; });
    return this.finishing;
  }

  /** What a start does with the messages the Lead's session had taken when the process was lost, none of whose
   *  turns finished answering (#346) — WeChat's excepted, which are settled by the record of their own input
   *  instead. Each is asked of `took` whether its turn had taken work from it, said of through `say`, and closed as
   *  an input: no turn will answer it. Where work was taken the message is not to be sent again: sent again, the
   *  same work would be delegated twice. What becomes of that work is then the start's own — gone on with where
   *  its session is, started again where it cannot be, where neither is possible left for the owner to check, and
   *  where the host took the wake and opened no turn still running, with no timeout — and the start does not yet
   *  know which when it speaks, the work being gone on with after. Anything else the turn did not get to is still
   *  the owner's to say again. */
  static async recover(repo: InboxRepo, took: (row: InboxRow) => Promise<boolean>, say: (row: InboxRow, taken: boolean) => Promise<void>, retained: ReadonlySet<string> = new Set()): Promise<void> {
    await repo.resetProcessing();
    for (const row of await repo.listAdmitted()) {
      // WeChat reconciles the original persistent input instead of asking for a resend.
      if (row.source === 'weixin' || retained.has(row.event_id)) continue;
      const taken = await took(row);
      await say(row, taken);
      // Either way the message is over as an input: no turn will answer it.
      await repo.mark(row.event_id, taken ? { status: 'rejected', error: '重启中断了回复；这条消息交办过事项，不请重发' } : { status: 'rejected', error: '重启中断；请重新发送该消息' });
    }
  }
}

/** How a start answers for a message whose turn was lost before it answered. Of a message the turn had taken work
 *  from it promises only what it knows: what can be finished is finished and its result sent, and for the rest the
 *  owner is sent to the panel, where the work is found as it stands. What does not finish is more than one thing,
 *  and not all of it comes to a settled state: where the run cannot be gone on with — a managed business Skill's
 *  whose session the host kept none of, a Worker's with a call or a write unknown — it is left as needs
 *  reconciliation, and where the host took the wake and opened no turn it stays running, with no timeout. Nothing
 *  further is sent to the owner about either. */
export const INTERRUPTED = {
  taken: '服务重启打断了这条消息的回复，不用重新发送：交办过的事项，能自动接着办的会办完并通知你；没收到通知的，请到面板里查看交办状态。如还有没交办的事项，请重新说明。',
  unanswered: '服务重启前有一条消息正在处理但未完成；如仍需要请重新发送。',
} as const;

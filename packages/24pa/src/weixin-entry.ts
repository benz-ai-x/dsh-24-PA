import { isDeepStrictEqual } from 'node:util';
import { isWeixinConnectionQuestion, messageProof, weixinConnectionAnswer } from './message-proof.js';
import { matchesWeixinInput } from './repo/weixin.js';
import { sameWeixinIdentity, weixinIdentity, type WeixinIdentity } from './weixin-binding.js';
import { isWeixinStopCommand, numberedReplyIntent, weixinRevocationTarget, weixinWorkIds } from './weixin-reference.js';
import type { WeixinEnvelope } from './weixin-protocol.js';
import { inspectWeixinInput, readWeixinSession } from './weixin-session.js';
import { requiresOriginalSession } from './work-visibility.js';
import type { PaConfig } from './config.js';
import type { PaDb } from './db.js';
import type { ContentBlock, DshAgent, DshContext, DshSession } from './host.js';
import type { InboxLifecycle } from './inbox-lifecycle.js';
import type { KeyedQueue } from './keyed-queue.js';
import type { Repos, TriggerEventRow, WorkItemRow } from './repo.js';
import type { InboxRow, WeixinNumberedIntent } from './repo/inbox.js';
import { weixinRequest, type RoutingEntry } from './routing-entry.js';
import type { WeixinAccess } from './weixin-access.js';
import type { Located } from './work-attach.js';
import type { WorkOwnerInput } from './work-owner-input.js';
import type { WorkspaceExecution } from './workspace-execution.js';

type OwnerMessage = Parameters<RoutingEntry['registerMessage']>[0];

const BINDING_OPS = ['activate', 'enable', 'disable', 'retire', 'rebuild'] as const;

interface EntryContext {
  repos: Repos | null;
  storage?: PaDb['kind'];
  config: PaConfig | null;
  workspace: { id: string; statePath: string } | null;
  binding: string | null;
  workspaceId: string | null;
  actorSessionId: string | null;
}

interface WeixinEntryDeps {
  access(): WeixinAccess;
  context(): EntryContext;
  host(): DshContext;
  shutdown(): AbortSignal;
  assertBinding(binding: unknown): void;
  entryId(): string | undefined;
  gate: KeyedQueue['run'];
  inbox: InboxLifecycle;
  executions: Pick<WorkspaceExecution, 'run'>;
  routing(): RoutingEntry | null;
  pilot(): boolean;
  kick(): void;
  attach(message: OwnerMessage, parent: string | null, identity: WeixinIdentity, verified?: Located): Promise<boolean>;
  submit(sessionId: string, requestId: string, content: ContentBlock[], timeZone: string, inboxId: string): Promise<void>;
  interpret(system: string, input: string): Promise<string>;
}

// A quoted supplement is admitted to a Worker. A crash can leave it open after the
// adopted input and the run's delivery were committed. This only settles the inbox.
async function weixinSupplementFinished(repos: Repos, workspaceId: string | null, trigger: TriggerEventRow, row: InboxRow) {
  if (!workspaceId || !row.binding_generation || !row.target_session || !row.request_id) return false;
  const binding = await repos.weixin.get(row.binding_generation);
  const identity = weixinIdentity(binding);
  if (binding.workspace_id !== workspaceId || !matchesWeixinInput(workspaceId, identity, trigger, row)) return false;
  const receipt = await repos.workerRuns.supplementResult(trigger.id, row.target_session);
  if (!receipt || (row.request_id !== receipt.native_message_id && row.request_id !== `followup:${row.event_id}`)) return false;
  const { scope } = receipt;
  if (scope.workspaceId !== workspaceId || scope.parentSessionId !== identity.sessionId
    || scope.childSessionId !== row.target_session || scope.ownerInput?.kind !== 'weixin'
    || !isDeepStrictEqual(scope.ownerInput.remoteIdentity, identity)) return false;
  const delivery = await repos.outbox.get(receipt.outbox_id);
  return delivery?.channel === 'weixin' && delivery.binding_generation === identity.generation
    && delivery.target === identity.ownerId && isDeepStrictEqual(delivery.delivery_target, identity)
    && delivery.association?.workerRunId === receipt.run_id && delivery.association.workItemId === receipt.work_item_id;
}

// A Worker receives agent messages without a Lead rpcId. A cold host reports queue=null,
// so replay both inboxes before treating that session as idle.
function hasQueuedWorkerInput(history: DshSession): boolean {
  const queues = new Map<string, number>();
  for (const event of history.ownEvents()) {
    if (event.type !== 'agent/inbox/spliced') continue;
    const { target, start, removedCount = 0, inserted = [] } = event.data;
    const length = queues.get(target) ?? 0;
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(removedCount)
      || removedCount < 0 || start + removedCount > length || !Array.isArray(inserted)) throw new Error('原会话的持久队列无法核对。');
    queues.set(target, length - removedCount + inserted.length);
  }
  return [...queues.values()].some(length => length > 0);
}

/** Owns verified message input, continuation and original-session receipts. */
export class WeixinEntry {
  constructor(private readonly deps: WeixinEntryDeps) {}

  async captureOwnerInput(agent: DshAgent, input: WorkOwnerInput): Promise<WorkOwnerInput | null> {
    const remoteIdentity = weixinIdentity(await this.deps.access().assertActive(agent.id));
    const inbox = this.deps.context().repos!.inbox, inboxInputs: Record<string, string> = {};
    const events = agent.session.ownEvents();
    let sourceId = '';
    for (const message of input.messages) {
      const event = events.find(row => row.type === 'user/message' && row.data.id === message.id);
      const requestId = event?.data.source?.rpcId;
      const row = typeof requestId === 'string' ? await inbox.forRequest(requestId, agent.id) : null;
      if (!row || row.source !== 'weixin' || row.status !== 'admitted' || row.binding_generation !== remoteIdentity.generation
        || !sameWeixinIdentity(row.payload, remoteIdentity) || !row.payload.nativeId || !row.payload.text) return null;
      message.text = row.payload.text; sourceId = row.event_id; inboxInputs[row.event_id] = message.id;
    }
    if (!await this.deps.host().sessions.flush(agent.session)) throw new Error('微信主人输入尚未确认持久化。');
    return { ...input, kind: 'weixin', sourceId, inboxInputs, remoteIdentity };
  }

  async rejectReference(row: InboxRow, target: WeixinIdentity) {
    const error = '无法核对引用、原交办或当前权限。请引用同一微信已收到的结果，或单独写明一个交办编号。';
    await this.deps.access().enqueue(`route-unknown:${row.event_id}`, target, { inboxEventId: row.event_id }, error);
    await this.deps.context().repos!.inbox.mark(row.event_id, { status: 'rejected', error });
  }

  async receive(row: InboxRow): Promise<void> {
    const { repos, storage, workspace, config } = this.deps.context();
    if (!repos || !workspace || !config) throw new Error('微信入口的原工作区未就绪。');
    const access = this.deps.access(), payload = row.payload as WeixinEnvelope;
    let binding;
    try { binding = await access.assertActive(payload.sessionId); }
    catch {
      await repos.inbox.mark(row.event_id, { status: 'received', error: '微信绑定已停止，保留消息待原身份恢复。' }); return;
    }
    if (!row.binding_generation || row.binding_generation !== binding.generation || !sameWeixinIdentity(payload, weixinIdentity(binding)) ||
        !payload.nativeId || payload.rejection || !payload.text.trim()) {
      await repos.inbox.mark(row.event_id, { status: 'rejected', error: '微信清洁收件与当前绑定不符。' }); return;
    }
    if (storage === 'sqlite' && isWeixinConnectionQuestion(payload)) {
      const target = weixinIdentity(binding);
      const prior = await repos.inbox.latestWeixinMessage(binding.generation, row.event_id);
      const evidence = messageProof(prior, prior ? await repos.outbox.messageReplies(prior.event_id) : [], target);
      await access.enqueue(`weixin-connection:${row.event_id}`, target, { inboxEventId: row.event_id }, weixinConnectionAnswer(evidence));
      await repos.inbox.mark(row.event_id, { status: 'delivered' });
      return;
    }
    if (['/24pa', '/帮助'].includes(payload.text.trim())) {
      await access.enqueue(`weixin-help:${row.event_id}`, weixinIdentity(binding), { inboxEventId: row.event_id },
        '24私助已收到你的消息。你可以用文字交办日程、待办、备忘，查看进度，按事项编号补充、停止或继续，也可以管理晨报、复盘等常用计划。配置、资料审核和投递核对请到电脑端。计划结果可以发到微信：在电脑端为选定计划选择「微信本人（文本）」，只发文本。'
        + (this.deps.pilot() ? '你还可以引用原消息追问，或引用待办列表说“把第1条截止改到明天”。找不到原消息时，请写明交办编号。' : ''));
      await repos.inbox.mark(row.event_id, { status: 'delivered' }); return;
    }
    await access.sessions.ensure(binding, { id: workspace.id, path: workspace.statePath }, false);
    await this.deps.gate(binding.session_id, async () => {
      const identity = weixinIdentity(await access.assertActive(binding.session_id));
      const routing = this.deps.pilot() && this.deps.routing();
      if (routing) {
        const message: OwnerMessage = {
          row, text: payload.text.trim(), originMessageId: payload.nativeId!,
          source: { kind: 'weixin', account: identity.accountId, owner: identity.ownerId, generation: identity.generation, originEventId: row.event_id },
          replyTarget: identity,
        };
        const ids = weixinWorkIds(message.text);
        if (payload.replyTo) {
          const located = await routing.attach.locateWeixin(payload.replyTo, message.text, identity);
          if (ids.length) {
            const named = 'candidates' in located && located.candidates.find(candidate => candidate.item.id === ids[0]);
            if (!named || !await this.allowsWork(named.item, identity.sessionId)) return this.rejectReference(row, identity);
          }
          if (await this.deps.attach(message, payload.replyTo, identity, located)) return;
        } else {
          if (ids.length > 1) return this.rejectReference(row, identity);
          if (ids.length === 1 && !weixinRevocationTarget(message.text)) {
            const workId = ids[0]!;
            const item = await repos.workItems.get(workId);
            if (!item || item.origin !== 'weixin' || item.delivery !== 'weixin'
              || !await this.allowsWork(item, identity.sessionId)) return this.rejectReference(row, identity);
            const maySupplement = item.status !== 'stopped' && (!item.mandate_id || item.mandate_state === 'active');
            const revision = item.revision ?? 0, prior = row.payload.numberedIntent as WeixinNumberedIntent | undefined;
            // An inactive item can still be inspected or stopped by the same owner, without lending its old mandate.
            if (!maySupplement && prior && prior.state !== 'ordinary') return this.rejectReference(row, identity);
            const located = maySupplement && !isWeixinStopCommand(message.text)
              ? await routing.attach.locateWeixin(null, message.text, identity) : { kind: 'none' as const };
            if (located.kind === 'invalid') return this.rejectReference(row, identity);
            let state = prior?.workId === workId && prior.revision === revision ? prior.state : 'unconfirmed';
            if (!prior && await repos.inbox.startNumberedIntent(row.event_id, identity.generation, workId, revision)) {
              const verdict = located.kind === 'work' ? await numberedReplyIntent(this.deps.interpret, message.text, item) : 'ordinary';
              const current = await repos.workItems.get(workId);
              const binding = await access.assertActive(identity.sessionId).catch(() => null);
              state = binding && sameWeixinIdentity(weixinIdentity(binding), identity) && current
                && (verdict !== 'supplement' || current.status !== 'stopped') && current.mandate_state === item.mandate_state
                && (current.revision ?? 0) === revision && await this.allowsWork(current, identity.sessionId) ? verdict : 'unconfirmed';
              if (!await repos.inbox.finishNumberedIntent(row.event_id, identity.generation, { workId, revision, state })) return;
            }
            if (state === 'checking' || state === 'unconfirmed') return this.rejectReference(row, identity);
            if (state === 'supplement' && await this.deps.attach(message, null, identity)) return;
          }
        }
        await routing.receive(message);
        return;
      }
      await this.deps.submit(binding.session_id, `weixin:${row.event_id}`, [{ type: 'text', text: payload.text }], config.timeZone, row.event_id);
    });
  }

  async panel(input: Record<string, unknown>, action?: string): Promise<unknown> {
    return this.deps.executions.run(async () => {
      this.deps.assertBinding(input.workspaceBinding);
      const { repos, actorSessionId, workspaceId, storage, binding: workspaceBinding } = this.deps.context();
      if (!actorSessionId || !repos) throw new Error('电脑端管理会话未就绪。');
      const read = async () => {
        const state = await this.deps.access().loginState(), generation = typeof input.generation === 'string' ? input.generation : state.binding?.generation;
        const offset = Number(input.offset ?? 0);
        if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('页码无效。');
        const bindings = (await repos.weixin.list()).filter(row => row.workspace_id === workspaceId)
          .map(({ cursor: _cursor, ...row }) => row);
        if (generation && !bindings.some(row => row.generation === generation)) throw new Error('微信历史不属于此工作区。');
        const original = state.binding && storage === 'sqlite' ? await repos.inbox.latestWeixinMessage(state.binding.generation) : null;
        const reply = original && state.binding ? messageProof(original, await repos.outbox.messageReplies(original.event_id), weixinIdentity(state.binding)) : null;
        return { ...state, bindings, generation, offset, workspaceBinding, reply,
          inbox: generation ? await repos.inbox.weixinRows(generation, offset) : [],
          deliveries: generation ? await repos.outbox.weixinRows(generation, offset) : [] };
      };
      if (!action) return read();
      return this.deps.gate('weixin-desktop', async () => {
        if (action === 'login') await this.deps.access().startLogin();
        else if (action === 'cancel') this.deps.access().cancelLogin();
        else if (action === 'code') this.deps.access().submitCode(String(input.code ?? ''));
        else if (action === 'preview') {
          if (typeof input.op !== 'string' || !BINDING_OPS.includes(input.op as typeof BINDING_OPS[number])) throw new Error('微信绑定操作无效。');
          return { ...await this.deps.access().preview(input.op as typeof BINDING_OPS[number]), workspaceBinding };
        } else if (action === 'apply') {
          if (input.confirm !== true) throw new Error('请确认预览中的微信身份与影响。');
          await this.deps.access().apply(String(input.previewId ?? ''));
          const sessionId = this.deps.entryId();
          if (sessionId) await this.deps.gate(sessionId, async () => {
            await this.deps.routing()?.arrangeNext(await repos.triggerEvents.routeKeys(sessionId));
          });
          this.deps.inbox.dispatch(); void this.deps.kick();
        } else if (action === 'delivery' || action === 'input-close') {
          const generation = String(input.generation ?? ''), binding = await repos.weixin.get(generation);
          const evidence = String(input.evidence ?? '').trim(), requestId = String(input.requestId ?? '');
          if (binding.workspace_id !== workspaceId || input.confirm !== true || !evidence || evidence.length > 2000 || !/^[a-zA-Z0-9-]{16,100}$/.test(requestId)) throw new Error('请核对原微信身份，并填写本人核对依据。');
          if (action === 'delivery') {
            if (typeof input.op !== 'string' || !['received', 'retry', 'abandon'].includes(input.op) || !Number.isSafeInteger(input.id) || !Number.isSafeInteger(input.revision)) throw new Error('投递操作或版本无效。');
            await repos.outbox.review({ id: Number(input.id), revision: Number(input.revision), requestId, actorSessionId,
              generation, action: input.op as 'received' | 'retry' | 'abandon', evidence });
          } else {
            await this.deps.gate(binding.session_id, async () => {
              if (binding.enabled) throw new Error('先停止微信入口，再核对未结输入。');
              const row = await repos.inbox.get(String(input.eventId ?? ''));
              if (!row || row.source !== 'weixin' || row.binding_generation !== generation) throw new Error('原输入身份不符。');
              const review = () => repos.weixin.reviewInput({ eventId: row.event_id, generation, requestId, actorSessionId, evidence });
              if (row.status !== 'admitted') return review();
              const target = row.target_session, request = row.request_id;
              if (!target || !request) throw new Error('原输入缺少会话或请求编号。');
              const close = async () => {
                const current = await repos.inbox.get(row.event_id);
                if (current?.status !== 'admitted' || current.target_session !== target || current.request_id !== request
                  || current.binding_generation !== generation) throw new Error('原输入状态或身份已改变。');
                await this.checkInputIdle(target, request, binding.session_id);
                // Commit the owner's decision even when the in-memory reply was lost on restart.
                await review();
                await this.deps.inbox.complete(target, new Set([request]), async () => {});
              };
              if (target === binding.session_id) return close();
              await this.verifyChild(row, target, weixinIdentity(binding));
              await this.deps.gate(target, close);
            });
          }
        } else throw new Error('未知微信管理操作。');
        return read();
      });
    });
  }

  private async verifyChild(row: InboxRow, target: string, identity: WeixinIdentity): Promise<void> {
    const repos = this.deps.context().repos!, trigger = await repos.triggerEvents.byOrigin('weixin', row.event_id);
    const work = await repos.workItems.byWorkerSession(target);
    if (trigger && matchesWeixinInput(this.deps.context().workspaceId, identity, trigger, row)
      && work?.origin === 'weixin' && work.parent_session_id === identity.sessionId && work.child_session_id === target
      && work.delivery === 'weixin' && isDeepStrictEqual(work.delivery_target, identity)) {
      for (const link of await repos.triggerDispositions.ofTrigger(trigger.id)) {
        if (link.kind !== 'decision' || !link.decision_id || link.work_item_id !== work.id) continue;
        const decision = await repos.routingDecisions.get(link.decision_id);
        if (decision?.kind === 'attach' && decision.work_item_id === work.id && decision.decision_item_id === link.decision_item_id) return;
      }
    }
    throw new Error('无法核对微信补充与原交办会话的归属。');
  }

  private async checkInputIdle(target: string, request: string, entry: string): Promise<void> {
    let history: DshSession;
    try { history = await readWeixinSession(this.deps.host(), target); }
    catch (error) {
      // #338: a genuinely absent session cannot run or queue the input.
      if ((error as Error).name === 'SessionPersistenceNotFoundError' && !this.deps.host().sessions.get?.(target)) return;
      throw error;
    }
    const parent = history.header.parentSession, child = target !== entry;
    if (history.id !== target || history.header.cwd !== this.deps.context().workspace?.statePath
      || (typeof parent === 'string' ? parent : parent?.id) !== (child ? entry : undefined)) throw new Error('原会话工作区或父子归属不符。');
    const host = await this.deps.host().sessionController.state?.({ sessionId: target }, this.deps.shutdown());
    if (!host || host.running || (child ? host.queue?.length || hasQueuedWorkerInput(history)
      : host.queue?.some(item => item.rpcId === request) || inspectWeixinInput(history, request).state === 'queued')) {
      throw new Error('原会话仍在运行或排队，请先在原会话取消或完成；不会重复提交。');
    }
  }

  async reconcile(sessionId?: string): Promise<void> {
    const { repos, workspace, workspaceId } = this.deps.context();
    if (!repos || !workspace) return;
    for (const candidate of await repos.inbox.listAdmitted()) {
      if (candidate.source !== 'weixin' || !candidate.request_id || !candidate.target_session || sessionId && candidate.target_session !== sessionId) continue;
      // Share the admission/manual-close gate, then read the current row. A
      // snapshot taken before the owner closed an input must not revive it.
      await this.deps.gate(candidate.target_session, async () => {
        const row = await repos.inbox.get(candidate.event_id);
        if (!row || row.status !== 'admitted' || !row.request_id || !row.target_session ||
            row.request_id !== candidate.request_id || row.target_session !== candidate.target_session) return;
        const trigger = await repos.triggerEvents.byOrigin('weixin', row.event_id);
        if (trigger && trigger.session_id !== row.target_session) {
          if (!await weixinSupplementFinished(repos, workspaceId, trigger, row).catch(() => false)) return;
          this.deps.inbox.restore(row);
          await this.deps.inbox.complete(row.target_session, new Set([row.request_id]), async () => {});
          return;
        }
        if (trigger) {
          try {
            await this.recoverRoutedReply(row, trigger);
          } catch {
            await repos.inbox.mark(row.event_id, { status: 'admitted', error: '原微信输入或回执待核对；未重新提交。' },
              { sessionId: row.target_session, requestId: row.request_id }).catch(() => {});
          }
          return;
        }
        this.deps.inbox.restore(row);
        try {
          const envelope = row.payload as WeixinEnvelope, binding = await repos.weixin.get(row.binding_generation!);
          if (binding.workspace_id !== workspaceId || !sameWeixinIdentity(envelope, weixinIdentity(binding)) || row.target_session !== binding.session_id) throw new Error('原微信输入归属无法核对。');
          const history = await readWeixinSession(this.deps.host(), row.target_session);
          if (history.id !== binding.session_id || history.header.cwd !== workspace.statePath || history.header.parentSession) throw new Error('原微信会话历史归属不符。');
          const evidence = inspectWeixinInput(history, row.request_id);
          if (evidence.state === 'complete' || evidence.state === 'canceled') {
            await this.deps.inbox.complete(row.target_session, new Set([row.request_id]), async inboxId => {
              await this.deps.access().enqueue(`weixin-reply:${inboxId}`, weixinIdentity(binding), { inboxEventId: inboxId }, evidence.text);
            }, evidence.state === 'canceled' ? '原输入已取消，不重复执行。' : undefined);
          } else {
            // Follow the adopted input through its durable WorkerRun even when a
            // continuation reports to the work's original (different) entrance.
            const results = await repos.workerRuns.ownerInputResults(row.event_id);
            const complete = results.length > 0 && results.every(result => {
              const source = result.scope.ownerInput;
              return result.scope.workspaceId === workspaceId && source?.kind === 'weixin' && source.remoteIdentity &&
                sameWeixinIdentity(source.remoteIdentity, weixinIdentity(binding)) && result.adopted === 'adopted' &&
                ['completed', 'failed'].includes(result.status) && !!result.outbox_key;
            });
            if (complete) await this.deps.inbox.complete(row.target_session, new Set([row.request_id]), async () => {});
            else if ('reason' in evidence && row.error !== evidence.reason) await repos.inbox.mark(row.event_id, { status: 'admitted', error: evidence.reason });
          }
        } catch {
          const reason = '原微信输入持久记录待核对；未自动重发，请在电脑端核对原交办。';
          if (row.error !== reason) await repos.inbox.mark(row.event_id, { status: 'admitted', error: reason }).catch(() => {});
        }
      });
    }
  }

  /** Reconcile the original admitted Lead input under the session gate. An open receipt may
   * still be gaining members, but a finished turn can release the next input without a reply. */
  async recoverRoutedReply(row: InboxRow, trigger: TriggerEventRow): Promise<boolean> {
    const { repos, workspaceId, workspace } = this.deps.context();
    if (!repos || !workspace) return false;
    const requestId = row.request_id, sessionId = row.target_session;
    if (row.status !== 'admitted' || !sessionId || !requestId || !row.binding_generation) return false;
    const binding = await repos.weixin.get(row.binding_generation), identity = weixinIdentity(binding);
    if (binding.workspace_id !== workspaceId || identity.sessionId !== sessionId ||
        !matchesWeixinInput(workspaceId, identity, trigger, row) || await repos.weixin.inputClosed(row.event_id)) return false;
    const request = await weixinRequest(repos, row, trigger);
    if (!request) return false;
    const { receipt, last } = request;
    const advance = async () => {
      await this.deps.routing()?.arrangeNext([trigger.route_key]);
      return true;
    };
    let reply = receipt?.text ? { key: receipt.outbox_key, text: receipt.text } : null;
    let failure: string | undefined;
    // A closed acceptance is durable even if the session is gone. If
    // history exists, always compare the consumed turn, including after expiry.
    const history = await readWeixinSession(this.deps.host(), sessionId).catch(error => {
      if (reply && last.status === 'closed' && error?.name === 'SessionPersistenceNotFoundError') return null;
      throw error;
    });
    if (history) {
      if (history.id !== sessionId || history.header.cwd !== workspace.statePath || history.header.parentSession) return false;
      if (await request.holdIfTurnConflicts(history)) return advance();
      const evidence = inspectWeixinInput(history, requestId);
      if (evidence.state === 'canceled') {
        if (!reply) failure = evidence.text;
      } else if (evidence.state === 'complete') {
        reply ??= { key: `reply:${row.event_id}:${evidence.turn}`, text: evidence.text };
      } else if (!reply || last.status === 'active' && evidence.turn === undefined) {
        const finished = evidence.turn !== undefined;
        if (finished && last.status === 'active') await repos.routingEvals.close(last.id, 'interrupted');
        if ((finished || last.status === 'closed') && row.error !== evidence.reason) {
          await repos.inbox.mark(row.event_id, { status: 'admitted', error: evidence.reason }, { sessionId, requestId });
        }
        return finished ? advance() : false;
      }
      if (last.status === 'active') await repos.routingEvals.close(last.id, failure ? 'interrupted' : 'answered');
    }
    this.deps.inbox.restore(row);
    await this.deps.inbox.complete(sessionId, new Set([requestId]), async inboxEventId => {
      if (reply) await this.deps.access().enqueue(reply.key, identity, { inboxEventId }, reply.text);
    }, failure);
    return (await repos.inbox.get(row.event_id))?.status !== 'admitted' ? advance() : false;
  }

  async allowsWork(item: WorkItemRow, sessionId: string): Promise<boolean> {
    const { repos, workspaceId, config } = this.deps.context();
    if (!repos || !config || await requiresOriginalSession(repos, item)) return false;
    if (item.origin === 'weixin' || item.delivery === 'weixin') {
      const binding = this.deps.access().remote(sessionId);
      if (!binding?.enabled || binding.state !== 'active' || binding.workspace_id !== workspaceId
        || item.parent_session_id !== sessionId || !item.delivery_target || !sameWeixinIdentity(item.delivery_target, weixinIdentity(binding))) return false;
    }
    return item.execution_mode !== 'skill' && !item.id.startsWith('pa24-material-') &&
      !!config.enabledWorkers.includes(item.role) && !['handwriting', 'minutes', 'digest'].includes(item.role) &&
      (item.role !== 'skill' || !!item.skill && config.extraBusinessSkills.includes(item.skill));
  }
  workView(item: WorkItemRow) {
    return { id: item.id, title: item.title, role: item.role, status: item.status, progress: item.progress,
      result: item.result, revision: item.revision, createdAt: item.created_at, updatedAt: item.updated_at };
  }
}

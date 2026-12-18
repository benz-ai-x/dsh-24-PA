import { randomUUID } from 'node:crypto';
import { isPlanReadWork } from './accepted-plan-result.js';
import type { DshAgent } from './host.js';
import type { Repos, WorkItemRow } from './repo/index.js';
import type { WorkChange } from './repo/work-control.js';
import type { RuntimeRole } from './roles.js';
import type { DelegationArgs } from './routing-tools.js';
import type { ReadableSourcePin } from './repo/run-history.js';
import { projectControlResult, workVisibility } from './work-visibility.js';
import { hash, text } from './util.js';
import { weixinWorkIds } from './weixin-reference.js';
import type { WorkItemLifecycle } from './work-item-lifecycle.js';
import type { WorkOwnerInput } from './work-owner-input.js';

type ControlContext = {
  repos: Repos<'workItems' | 'workControls' | 'workerRuns' | 'routingDecisions' | 'workMandates' | 'notes' | 'skillRuns' | 'runHistory'>;
  binding: string | null;
  routerPilot: boolean;
  sqlite: boolean;
};
type ControlInput = Record<string, unknown> & { workId?: string; action: string; instruction?: string; requestId?: string; expectedRevision?: number };
type ControlRole = 'feishu-access' | 'weixin-access' | 'local-robot';
type ControlResult = { work?: WorkItemRow; workId?: string; repeated?: boolean };
const operations = ['supplement', 'continue', 'stop', 'accept', 'return', 'new-goal', 'review'];
const advancesWork = (op: unknown) => op === 'supplement' || op === 'continue' || op === 'new-goal';

/** Owner-facing job controls. Durable claims stay in WorkControlRepo;
 * approved business effects stay in the existing lifecycle and receipt services. */
export class WorkControls {
  constructor(private readonly deps: {
    context: () => ControlContext;
    lease: <T>(work: () => Promise<T>) => Promise<T>;
    gate: <T>(id: string, work: () => Promise<T>) => Promise<T>;
    assertBinding(expected: string | null): void;
    assertCall(agent: DshAgent): Promise<void>;
    role(agent: DshAgent): RuntimeRole;
    actor(agent?: DshAgent): string;
    lifecycle: Pick<WorkItemLifecycle, 'stop' | 'resume'>;
    cancelInputs(sessionId: string, reason: string): Promise<unknown>;
    openLocalAgent(): Promise<DshAgent>;
    delegate(args: DelegationArgs, agent: DshAgent, input?: WorkOwnerInput): Promise<unknown>;
    capture(agent: DshAgent): Promise<WorkOwnerInput | null>;
    panelInput(requestId: string, instruction: string): WorkOwnerInput;
    admitContinuation(item: WorkItemRow): Promise<unknown>;
    readAcceptedEvidence(item: WorkItemRow): Promise<unknown>;
    originalPlanEntry(item: WorkItemRow, agent: DshAgent): Promise<boolean>;
    remoteWork(item: WorkItemRow, sessionId: string): Promise<boolean>;
    remoteView(item: WorkItemRow): unknown;
    checkMaterial(noteId: string): Promise<unknown>;
    visibleSources(): Promise<readonly ReadableSourcePin[]>;
    inspect(workId: string, binding: string | null): Promise<unknown>;
    recheckReceipts(workId: string): Promise<unknown>;
    stopSkill(runId: string, binding: string | null): Promise<unknown>;
  }) {}

  /** Reconcile the original accepted object. No new operation is admitted. */
  recheck(input: Record<string, unknown>) {
    return this.deps.lease(async () => {
      this.deps.assertBinding(typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null);
      if (typeof input.workId !== 'string' || !input.workId || !Number.isSafeInteger(input.expectedRevision)) throw new Error('缺少交办编号或修订。');
      const id = input.workId, { repos, binding } = this.deps.context();
      return this.deps.gate(id, async () => {
        const item = await repos.workItems.get(id);
        if (!item || item.revision !== input.expectedRevision) throw new Error('原交办已变化或不存在，请刷新后核对。');
        const decision = item.decision_id && await repos.routingDecisions.get(item.decision_id);
        const mandate = item.mandate_id && await repos.workMandates.get(item.mandate_id);
        if (item.decision_id && (!decision || decision.kind !== 'accept' || decision.work_item_id !== id || !mandate || decision.mandate_id !== mandate.id
          || mandate.work_item_id !== id || mandate.decision_id !== decision.id || mandate.snapshot?.workItemId !== id
          || mandate.snapshot.decisionId !== decision.id)) throw new Error('原交办缺少可信的接纳决定或授权记录，请核对账本。');
        return { checks: await this.deps.recheckReceipts(id), workspaceBinding: binding };
      });
    });
  }

  change(input: Record<string, unknown>, requester?: DshAgent) {
    return this.deps.lease(async () => {
      this.deps.assertBinding(typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null);
      const { repos, binding } = this.deps.context();
      return this.changeInContext(repos, binding, input, requester);
    });
  }

  private async changeInContext(repos: ControlContext['repos'], binding: string | null, input: Record<string, unknown>, requester?: DshAgent, chat = false) {
    const requestId = String(input.requestId ?? ''), id = String(input.workId ?? ''), op = String(input.op);
    if (!/^[a-zA-Z0-9-]{16,100}$/.test(requestId) || !Number.isSafeInteger(input.expectedRevision)) throw new Error('缺少有效操作标识或交办修订。');
    if (!operations.includes(op)) throw new Error('未知交办操作。');
    if (input.confirm !== true) throw new Error('请确认针对原交办执行此项操作。');
    return this.deps.gate(id, async () => {
      const item = await repos.workItems.get(id);
      if (!item) throw new Error('原交办不存在。');
      if (item.id.startsWith('pa24-material-') && !['review', 'new-goal'].includes(op)) throw new Error('资料直接操作请在原资料详情核对回执并明确重试；不能启动或接续模型 Worker。');
      const planRead = await isPlanReadWork(repos, item);
      await this.authorize(item, op, requester, planRead);
      const actor = this.deps.actor(requester);
      const { workspaceBinding: _binding, ...stable } = input;
      const { result, repeated } = await repos.workControls.execute(requestId, hash(JSON.stringify(stable)), id, Number(input.expectedRevision), stable, actor, async row => {
        const current = await repos.workItems.get(id);
        if (!current || current.revision !== input.expectedRevision) {
          throw Object.assign(new Error('交办已有新进展，请刷新后重新操作。'), { outcome: 'rejected' });
        }
        await this.authorize(current, op, requester, planRead);
        if (advancesWork(op) && current.mandate_state === 'revoked') {
          throw Object.assign(new Error('原交办授权已撤回，不能继续执行。'), { outcome: 'rejected' });
        }
        if (this.deps.actor(requester) !== actor) throw new Error('原操作不属于当前身份，请刷新。');
        return this.apply(repos, binding, current, row, op, input, requester, planRead, chat);
      });
      // Project even a replay against the current item, after the last permission check.
      const current = (await repos.workItems.get(id)) ?? item;
      await this.authorize(current, op, requester, planRead);
      if (this.deps.actor(requester) !== actor) throw new Error('原操作不属于当前身份，请刷新。');
      const protection = await workVisibility(repos, current, await this.deps.visibleSources());
      const value = projectControlResult(protection, current, op, result);
      return { ...value, ...(repeated ? { repeated: true } : {}), workspaceBinding: binding };
    });
  }

  private async authorize(item: WorkItemRow, op: string, requester: DshAgent | undefined, planRead: boolean) {
    if (requester) {
      const role = await this.caller(requester);
      if (role === 'weixin-access' && (!await this.deps.remoteWork(item, requester.id) || op === 'review')) throw new Error('此交办或核对操作仅可在电脑端办理。');
      if (planRead && !await this.deps.originalPlanEntry(item, requester)) throw new Error('原交办不存在。');
    }
  }

  private async apply(repos: ControlContext['repos'], binding: string | null, item: WorkItemRow, row: WorkChange, op: string,
    input: Record<string, unknown>, requester: DshAgent | undefined, planRead: boolean, chat: boolean) {
    const id = item.id;
    if (op === 'review') return repos.workerRuns.review(row, input);
    if (op === 'accept' || op === 'return') return repos.workControls.acceptance(row, Number(input.expectedRevision), op, text(input.instruction, 4000));
    if (op === 'new-goal') {
      const parent = requester ?? await this.deps.openLocalAgent(), instruction = text(input.instruction, 20000);
      return this.deps.delegate({ worker: String(input.worker ?? item.role), title: text(input.title, 200), instruction,
        parentWorkId: id, completionCriteria: input.completionCriteria ? String(input.completionCriteria) : undefined,
        acceptanceRequired: input.acceptanceRequired === true }, parent, requester ? undefined : {
          kind: 'panel', sourceId: row.request_id, messages: [{ id: row.request_id, text: instruction }],
        });
    }
    if (item.execution_mode === 'skill') {
      if (!chat) throw new Error('Skill 交办请通过原运行详情核对后接续或停止。');
      const run = await repos.skillRuns.latestForWork(id);
      if (!run) throw new Error('此 Skill 交办缺少运行记录，请先核对。');
      if (op === 'stop') return this.deps.stopSkill(run.id, binding);
      if (op === 'continue') throw new Error('请在 Skill 运行详情核对原结果，再选择原快照或当前配置预览接续；不能以普通 Worker 重开此交办。');
      throw new Error('Skill 交办请通过原运行详情核对后接续或停止。');
    }
    if (op === 'stop') {
      if (item.status !== 'stopped') await this.deps.lifecycle.stop(id);
      await this.deps.cancelInputs(item.child_session_id ?? id, chat ? '本人要求停止事项，补充输入不再续办。' : '本人要求停止交办。');
    } else {
      if (planRead) await this.deps.readAcceptedEvidence(item);
      await this.deps.admitContinuation(item);
      const instruction = chat && op === 'continue' ? text(input.instruction ?? '请继续处理本事项。', 2000) : text(input.instruction, 20000);
      const ownerInput = requester ? await this.deps.capture(requester) : this.deps.panelInput(row.request_id, instruction);
      await this.deps.lifecycle.resume(id, instruction, op === 'supplement', ownerInput);
    }
    return { work: await repos.workItems.get(id), run: await repos.workerRuns.current(id) };
  }

  private async caller(agent: DshAgent): Promise<ControlRole> {
    await this.deps.assertCall(agent);
    const role = this.deps.role(agent);
    if (role !== 'feishu-access' && role !== 'weixin-access' && role !== 'local-robot') throw new Error('事项调度由24私助会话负责。');
    return role;
  }

  private async visibleMaterial(context: ControlContext, item: WorkItemRow, local: boolean) {
    if (!context.sqlite || !item.id.startsWith('pa24-material-')) return true;
    try {
      const { noteId } = JSON.parse(item.instruction);
      if (typeof noteId !== 'string' || !noteId || !await context.repos.notes.getNote(noteId)) return false;
      if (!local && await context.repos.notes.isLocalMaterial(noteId)) return false;
      await this.deps.checkMaterial(noteId);
      return true;
    } catch { return false; }
  }

  private async list(context: ControlContext, role: ControlRole, agent: DshAgent) {
    const { repos } = context, local = role === 'local-robot', items = [];
    const sources = await this.deps.visibleSources();
    for (const item of await repos.workItems.list(undefined, 50)) {
      if (role === 'weixin-access') {
        if (await this.deps.remoteWork(item, agent.id)) {
          const protection = await workVisibility(repos, item, sources);
          items.push(protection ? protection.project(item) : this.deps.remoteView(item));
        }
        continue;
      }
      const protection = await workVisibility(repos, item, sources);
      if (protection) {
        if (local || (protection.kind === 'plan' && await this.deps.originalPlanEntry(item, agent))) items.push(protection.project(item));
      } else if (await this.visibleMaterial(context, item, local)) {
        const { instruction, result_ref, ...view } = item;
        items.push(view);
      }
    }
    return { items };
  }

  tool(args: ControlInput, agent: DshAgent, callId?: string) {
    return this.deps.lease(async () => {
      const role = await this.caller(agent), remote = role === 'weixin-access', local = role === 'local-robot';
      const context = this.deps.context(), { repos, binding } = context;
      if (args.action === 'list') return this.list(context, role, agent);
      const id = String(args.workId ?? ''), item = await repos.workItems.get(id);
      if (!item || (remote && !await this.deps.remoteWork(item, agent.id)) || !await this.visibleMaterial(context, item, local)) throw new Error('事项不存在。');
      if (await isPlanReadWork(repos, item) && !(local && args.action === 'inspect') && !await this.deps.originalPlanEntry(item, agent)) throw new Error('事项不存在。');
      if (remote) {
        const owner = await this.deps.capture(agent);
        const ids = owner?.messages.length === 1 ? weixinWorkIds(owner.messages[0]!.text) : [];
        if (ids.length !== 1 || ids[0] !== id) throw new Error('请在本次微信消息里明确写出一个交办编号。');
        if (args.action === 'stop' && !/^(?:请)?(?:停止|停下|终止)(?:交办|事项)?\s*[:：]?\s*pa24-work-[a-zA-Z0-9_-]+[。!！]?$/u.test(owner!.messages[0]!.text.trim())) {
          throw new Error('如需停止，请明确说“停止 交办编号”。');
        }
        if (context.routerPilot && item.decision_id && !['inspect', 'stop'].includes(args.action)) throw new Error('请引用原交办的微信结果，按本次原话继续办理。');
      }
      if (args.action === 'inspect') {
        if (!remote) return this.deps.inspect(id, binding);
        const protection = await workVisibility(repos, item, await this.deps.visibleSources());
        return protection ? protection.project(item) : this.deps.remoteView(item);
      }
      if (!operations.includes(args.action) || args.action === 'review') throw new Error('未知事项操作。');
      if (item.id.startsWith('pa24-material-') && ['continue', 'stop'].includes(args.action)) {
        throw new Error('资料直接操作请回原资料核对回执后明确重试，不能作为模型 Worker 接续或停止。');
      }
      const requestId = args.requestId ?? (callId ? `job-${hash(JSON.stringify([agent.id, callId])).slice(0, 32)}` : randomUUID());
      const prior = args.expectedRevision === undefined ? await repos.workControls.get(requestId) : null;
      const expectedRevision = args.expectedRevision ?? (prior?.work_item_id === id ? Number(prior.record.input.expectedRevision) : item.revision);
      const result = await this.changeInContext(repos, binding, { ...args, op: args.action, confirm: true, requestId, expectedRevision }, agent, true) as ControlResult;
      if (args.action === 'stop' && item.execution_mode === 'skill') return result;
      if (args.action === 'stop' || args.action === 'continue') return { workId: id, status: args.action === 'stop' ? 'stopped' : 'running' };
      if (!remote) return result;
      const work = await repos.workItems.get(args.action === 'new-goal' ? result.workId! : id);
      const protection = work && await workVisibility(repos, work, await this.deps.visibleSources());
      return { work: work && (protection ? protection.project(work) : this.deps.remoteView(work)) };
    });
  }
}

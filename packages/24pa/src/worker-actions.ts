import { isDeepStrictEqual } from 'node:util';
import { readAcceptedPlan } from './accepted-plan-read.js';
import { localDay } from './calendar-time.js';
import { bindGrantedCalendarWrite, calendarReference } from './calendar-reference.js';
import type { PaConfig } from './config.js';
import type { PaDb } from './db.js';
import { desktopGrant, isDesktopWork } from './desktop-work.js';
import type { AgentResolution, DshAgent } from './host.js';
import { actOnObject, ChangedWork, currentWork, workActions } from './ontology-actions.js';
import type { ObjectRef, ObjectView } from './ontology-types.js';
import { assertRoutedEntry, authorizeAcceptedPlan, evidenceTools, isPilotPolicy, type RoutedEntryContext } from './routed-authority.js';
import { capturePlanReads } from './plan-run-access.js';
import { isProjectMeetingWork, projectMeetingGrant, type ProjectMeetingGrant } from './project-meeting-worker.js';
import type { Repos, TriggerEventRow, WorkItemRow } from './repo.js';
import { roleGrant, type RoleRegistry, type RuntimeRole, type WorkerActionGuard, type WorkerActionHandler } from './roles.js';
import { readSkillFile } from './skill-package.js';
import type { SkillRuns } from './skill-runs.js';
import { effectiveSources, SourcePreparationError } from './source-config.js';
import type { SourceRegistry } from './source-registry.js';
import { taskPlanFingerprint, type TaskPlanAccess } from './task-plan-access.js';
import type { TodoPage } from './todo-page.js';
import { bindGrantedTodoWrite, todoPending, todoResult } from './todo-reference.js';
import type { WeixinAccess } from './weixin-access.js';
import { sameNames, WorkAttach } from './work-attach.js';
import { authorizeWorkAction, itemReadAllowed, type ActionVerdict } from './work-authorization.js';
import { WorkHandback } from './work-handback.js';
import { fixedPlanningWindow } from './work-planning-validation.js';
import type { WorkerRuns } from './worker-runs.js';

interface Dependencies {
  workspace(): { id: string | null; db: PaDb | null; config: PaConfig | null; repos: Repos | null;
    cwd?: string; localSessionId: string | null; accessSessionId: string | null };
  lease<T>(work: () => Promise<T>): Promise<T>;
  roles: RoleRegistry;
  registry: SourceRegistry;
  ontology(): Promise<{ workspaceId: string; owner: string; repos: Repos }>;
  entry(id: string): RoutedEntryContext;
  planAccess: TaskPlanAccess;
  skills(): Pick<SkillRuns, 'waitForInput'>;
  workerRuns(): Pick<WorkerRuns, 'wait' | 'observe'>;
  remote(): Pick<WeixinAccess, 'matchActiveRecipient'>;
  resolve(id: string): Promise<AgentResolution>;
  role(agent: DshAgent): RuntimeRole;
  canFinish(id?: string | null): Promise<boolean>;
  skillHandler(action: string): WorkerActionHandler;
  planning(action: string): boolean;
  planningArgs(item: WorkItemRow, args: Record<string, unknown>): Promise<Record<string, unknown>>;
  hasRoutingEntry(): boolean;
  readObject(ref: ObjectRef): Promise<ObjectView>;
  onPending(key: string, text: string, trigger: TriggerEventRow): Promise<void>;
  dispatch(handler: WorkerActionHandler, args: Record<string, unknown>, item: WorkItemRow, guard?: WorkerActionGuard): Promise<unknown>;
}

// The plan-only compatibility path has one durable id per owner message.
// Ordinary delegations (including those predating the pilot) use random UUIDs.
export const weixinPlanWorkId = (sessionId: string, eventId: string) =>
  `pa24-work-reminders-${taskPlanFingerprint([sessionId, eventId])}`;
const ordinaryWeixinReminder = /^pa24-work-reminders-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export class WorkerActions {
  private readonly mandateMissing = new Set<string>();

  constructor(private readonly deps: Dependencies) {}

  private get repos() { return this.deps.workspace().repos; }
  private get config() { return this.deps.workspace().config; }
  private get db() {
    const { db } = this.deps.workspace();
    if (!db) throw new Error('业务账本未连接。');
    return db;
  }

  quotedContext(trigger: TriggerEventRow) {
    const { db, id, repos } = this.deps.workspace();
    if (!db || !repos || trigger.workspace_id !== id) throw new ChangedWork();
    // A previously accepted change still has to prove the original quote after opt-out.
    // Read its evidence directly without reopening the path that admits new requests.
    const deps = { db, repos };
    return { ...this.deps.entry(trigger.workspace_id),
      routing: { attach: new WorkAttach(deps), handback: new WorkHandback(deps) } };
  }

  async quotedCalendar(trigger: TriggerEventRow) {
    return calendarReference(this.quotedContext(trigger), trigger);
  }

  /** Roles and Skill contracts select an existing handler. Neither a panel argument nor
   * a business object can choose the execution identity or its authorization. */
  private async invokeWork(handler: WorkerActionHandler, item: WorkItemRow, sessionId: string,
    request: Record<string, unknown>, params: Record<string, unknown>, finishing: boolean, meeting?: ProjectMeetingGrant) {
    const action = String(request.action);
    if ((isProjectMeetingWork(item.id) || isDesktopWork(item.id)) && !meeting) throw new ChangedWork();
    if (this.db.kind !== 'sqlite' || !Object.hasOwn(workActions, action)) return this.deps.dispatch(handler, params, item);
    if (Object.keys(request).some(key => key.startsWith('_'))) throw new ChangedWork();
    const { workspaceId, repos } = await this.deps.ontology();
    const role = workActions[action as keyof typeof workActions].role;
    const mandate = item.mandate_id ? (await repos.workMandates.forWork(item.id))?.snapshot : null;
    const grant = mandate?.capabilities.find(row => row.kind === 'pa24' && row.name === action);
    // A pilot grant authorizes one effect. A retry with different parameters
    // must meet the existing operation, including after a missing reply.
    const exact = mandate && isPilotPolicy(mandate.policyVersion) && grant?.effect === 'write';
    const trigger = exact ? await repos.triggerEvents.get(mandate.ownerEvidence.triggerIds[0]!) : null;
    if (exact && !trigger) throw new ChangedWork();
    const calendar = exact && trigger && role === 'calendar'
      ? bindGrantedCalendarWrite(() => this.quotedContext(trigger), trigger, mandate, action, params) : undefined;
    const todo = exact && trigger && role === 'tasks'
      ? bindGrantedTodoWrite(() => this.quotedContext(trigger), trigger, mandate, action, params, effectiveSources(this.config!)) : undefined;
    const fixed = calendar ?? todo;
    const check = async () => {
      const live = await this.deps.ontology(), config = this.config!;
      if (live.workspaceId !== workspaceId || live.repos !== repos || !config.enabledWorkers.includes(role)
        || this.deps.roles.get(role)?.actions[action] !== handler) throw new ChangedWork();
      const current = await currentWork(repos, workspaceId, item, sessionId, action, finishing);
      if (current.execution_mode === 'skill') {
        if (!config.enabledWorkers.includes('skill') || this.deps.skillHandler(action) !== handler) throw new ChangedWork();
      } else if (current.role !== role) throw new ChangedWork();
      const now = await this.checkWorkOrigin(current, workspaceId);
      if (mandate && !isDeepStrictEqual(now, mandate)) throw new ChangedWork();
      if (fixed && trigger) {
        if (fixed.timeZone !== config.timeZone || !isDeepStrictEqual(trigger, await repos.triggerEvents.get(trigger.id))
          || !await fixed.verifyReference()) throw new ChangedWork();
      }
      const verdict = await this.authorizedWorkAction(current, action, request);
      if (!verdict.allowed || !isDeepStrictEqual(verdict.meeting, meeting)
        || (meeting && !isDeepStrictEqual(verdict.args, params))
        || !isDeepStrictEqual(verdict.args._authorization, params._authorization)
        || (current.mandate_id && verdict.args.sourceId !== params.sourceId)) throw new ChangedWork();
    };
    const report = item.role === 'tasks' && isPilotPolicy(mandate?.policyVersion);
    return actOnObject({ workspaceId, role, check, run: async (_, args) => {
      const target = await todo?.targetForCreate(this.deps.registry);
      if (target) args._sourceTarget = target;
      const captureTodos = report && action === 'task_list'
        ? async (page: TodoPage) => {
          await check();
          if (mandate?.capabilities.some(g => g.effect === 'write')) return;
          if (!await repos.workItems.stageTodoResult(item, todoResult(item, { page }))) throw new ChangedWork();
        } : undefined;
      const result = await this.deps.dispatch(handler, args, item, {
        check, operationId: meeting?.operationId ?? fixed?.operationId,
        expectedVersion: meeting?.expectedVersion ?? fixed?.expectedVersion, previousOperationId: meeting?.previousOperationId ?? fixed?.previousOperationId,
        defaultDuration: calendar?.defaultDuration, captureTodos,
      }).catch(async error => {
        // An unknown tool outcome blocks the run before there is a final turn to deliver.
        // Give the original sender a durable notice without marking the work complete.
        if (todo && trigger) {
          const op = await repos.operations.get(todo.operationId);
          const pending = op?.work_item_id === item.id && op.status === 'unknown';
          if (pending || error instanceof SourcePreparationError) {
            const message = pending ? todoPending(op) : '未提交待办变更。原件、权限或变更条件无法核实，请重新查询后引用最新结果。';
            await this.deps.onPending(`todo-check:${todo.operationId}`, message, trigger);
          }
        }
        throw error;
      });
      if (report && todo) {
        const operation = await repos.operations.get(todo.operationId);
        const verification = result && typeof result === 'object' && 'verification' in result ? result.verification : null;
        if (!operation || operation.work_item_id !== item.id
          || !await repos.workItems.stageTodoResult(item, todoResult(item, { operation, verification }))) throw new ChangedWork();
      }
      return result;
    } }, action, { kind: 'work', id: item.id, version: item.revision, workspaceId }, fixed?.args ?? params);
  }

  async checkWorkOrigin(item: WorkItemRow, workspaceId: string) {
    if (item.decision_id || item.mandate_id) {
      try { return (await assertRoutedEntry(this.deps.entry(workspaceId), item)).mandate; }
      catch { throw new ChangedWork(); }
    } else if (item.origin === 'weixin') {
      if (!await this.deps.remote().matchActiveRecipient(item.parent_session_id, item.delivery_target, workspaceId)) throw new ChangedWork();
    } else if (item.origin === 'feishu') {
      if (item.parent_session_id !== this.deps.workspace().accessSessionId || item.delivery !== `feishu:${this.config?.ownerOpenId}`) throw new ChangedWork();
    } else if (item.delivery !== `local:${item.parent_session_id}`) throw new ChangedWork();
  }

  async run(args: Record<string, unknown>, agent: DshAgent): Promise<unknown> {
    return this.deps.lease(async () => {
      // A Worker's session is looked up in the durable ledger, for the live
      // status instead of a cached snapshot: it is the work item's own id, or
      // — for work started again on another session (#346) — the session the
      // item names.
      if (!this.repos) throw new Error('业务账本未就绪。');
      const ownedRun = await this.repos.skillRuns.bySession(agent.id);
      const run = ownedRun?.session_id === agent.id ? ownedRun : null;
      if (run && args.action === 'skill_wait' && (run.status === 'running' || (run.status === 'waiting' && await this.deps.canFinish(run.id)))) return this.deps.skills().waitForInput(run, args.reason);
      const item = run ? await this.repos.workItems.get(run.work_item_id) : await this.repos.workItems.byWorkerSession(agent.id);
      const budgetWaiting = item?.status === 'waiting_input' && await this.deps.canFinish(run?.id ?? item.active_worker_run_id);
      if (!item || (item.status !== 'running' && !budgetWaiting) || (run && (run.mode !== 'business' || (run.status !== 'running' && !(run.status === 'waiting' && budgetWaiting)) || item.child_session_id !== agent.id))) {
        throw new Error('此会话不是运行中的 Worker，或事项已停止。');
      }
      try {
        if (this.db.kind === 'sqlite' && ['minutes_adopt_actions', 'note_adopt_actions'].includes(String(args.action))) {
          return { status: 'rejected', businessExecuted: false, reason: '请在电脑端资料中单独确认当前版本的一项行动和办理位置。' };
        }
        if (run) {
          const action = String(args.action ?? '');
          if (action === 'skill_resource') {
            const path = String(args.resourcePath ?? '');
            const bytes = readSkillFile(run.snapshot.package, path);
            if (bytes.length > 65536 || bytes.includes(0)) throw new Error('后台静态资源读取只支持不超过 64 KiB 的文本文件。');
            return { path, versionId: run.version_id, content: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
          }
          if (action === 'skill_run') return { skill: run.snapshot.definition.name, content: run.snapshot.definition.content, parameters: run.snapshot.parameters };
          if (!run.snapshot.contract?.actions?.includes(action)) throw new Error('此业务动作不在本次 Skill 的明确操作范围内。');
          // The contract is the run's; the authorization underneath it is the owner's, read again as it stands now
          // (#352), and fixed to the item (#350): withdrawn allows nothing, one gone missing is damaged data, and
          // what may run goes on as the item is allowed to ask for it. The run's own plan authorization follows.
          const standing = await this.authorizedWorkAction(item, action, args);
          if (!standing.allowed) return await this.refusedWorkAction(item, action, standing);
          return await capturePlanReads(this.repos!, this.deps.planAccess, run, async () => {
            let authorized = run.snapshot.plan ? await this.deps.planAccess.action(run.snapshot.plan.authorization, action, standing.args) : standing.args;
            if (run.snapshot.plan && this.deps.planning(action)) {
              const timeZone = run.snapshot.plan.configuration.timeZone;
              const date = localDay(run.snapshot.plan.triggeredAt, timeZone).date;
              authorized = fixedPlanningWindow(authorized, date, timeZone);
            }
            return this.invokeWork(this.deps.skillHandler(action), item, agent.id, args, authorized, !!budgetWaiting);
          });
        }
        const role = this.deps.roles.get(item.role);
        const action = String(args.action ?? '');
        const handler = role && Object.hasOwn(role.actions, action) ? role.actions[action] : undefined;
        // No handler has run: report a correctable business rejection without
        // turning it into an ambiguous host/tool failure after dispatch.
        if (!handler) return { status: 'rejected', businessExecuted: false, action,
          reason: `此 Worker 不支持这项操作（${item.role}/${action}），未执行业务动作；请使用当前职责允许的动作。`,
          allowedActions: Object.keys(role?.actions ?? {}) };
        // #350: an item the entry accepted may run a business action only as its own authorization allows, and only
        // on the source it fixed. Decided here, before any handler: what is refused reaches no platform, and is on
        // record. What may run goes to the handler as the item is allowed to ask for it.
        const verdict = await this.authorizedWorkAction(item, action, args);
        if (!verdict.allowed) return await this.refusedWorkAction(item, action, verdict);
        const allowed = verdict.args;
        if (['focus_update', 'daily_plan_confirm', 'daily_plan_save', 'daily_review_save', 'digest_enable', 'digest_control'].includes(action)) await this.deps.workerRuns().observe(agent.session, true);
        const bounded = this.deps.planning(action) ? await this.deps.planningArgs(item, allowed) : allowed;
        return await this.invokeWork(handler, item, agent.id, args, bounded, !!budgetWaiting, verdict.meeting);
      } catch (error) {
        const refusal = error instanceof SourcePreparationError ? error.cause : error;
        if (refusal instanceof ChangedWork) return this.refusedWorkAction(item, String(args.action), {
          allowed: false, code: 'not_granted', reason: refusal.message, target: null, grant: null, allowedActions: [],
        });
        if (!(error instanceof SourcePreparationError)) throw error;
        const reason = `本次尚未提交平台写入，需补充或修复后继续：${error.message}`.slice(0, 2000);
        const waiting = run ? await this.deps.skills().waitForInput(run, reason) : await this.deps.workerRuns().wait(agent, reason);
        return { ...(waiting as Record<string, unknown>), businessExecuted: false, reason, requested: args };
      }
    });
  }

  /** Why finished work may not be continued on its mandate (spec 2.26: re-verify before work is revived). The
   * mandate itself never changes; what can have changed since is whether the owner still lets this role work,
   * and what a session of the role now carries. Null when it may be continued. */
  async continuationRefused(item: WorkItemRow): Promise<string | null> {
    const mandate = (await this.repos!.workMandates.forWork(item.id))?.snapshot;
    if (!mandate) return '这项交办没有授权记录';
    const execution = mandate.execution;
    if (execution.kind !== 'role' || execution.role !== item.role) return '原授权记录与这项交办的执行方不符';
    if (!this.config?.enabledWorkers.includes(item.role)) return `执行角色 ${item.role} 已停用（enabledWorkers）`;
    const roleDef = this.deps.roles.get(item.role);
    if (!roleDef) return `执行角色 ${item.role} 已注销`;
    if (!roleDef.available) return `执行角色「${roleDef.name}」的业务能力尚未交付`;
    const grant = roleGrant(roleDef), name = (capability: typeof grant.capabilities[number]) => `${capability.kind}:${capability.name}:${capability.effect}`;
    const planRead = mandate.access === 'item' && mandate.capabilities.some(row => row.name === 'accepted_item_evidence');
    if (!sameNames(execution.tools, planRead ? evidenceTools : grant.tools) || execution.tools.some(tool => !grant.tools.includes(tool))) return '这个职责可用的工具已变化';
    // What the item was granted is the role's actions as they stood, narrowed to the item (#350). It must still be
    // the role's to grant: an action of the role that is gone takes the item's with it. An action the role gained
    // since is not the item's, and changes nothing the item has.
    const current = new Set(grant.capabilities.map(name));
    // An item may hold a verified read where the old role-wide declaration conservatively said write.
    // Keep both spellings for the membership check. Execution still checks the item's actual grant.
    if (mandate.access === 'item') for (const capability of grant.capabilities) {
      if (itemReadAllowed(capability.name, false)) current.add(name({ ...capability, effect: 'read' }));
    }
    if (mandate.capabilities.some(capability => !current.has(name(capability)))) return '这个职责获准的业务动作已变化';
    if (planRead) {
      try { await this.readAcceptedEvidence(item); }
      catch { return '原授权、入口、来源或采纳项依据已变化，不能读取'; }
    }
    return null;
  }

  async readAcceptedEvidence(item: WorkItemRow) {
    const { workspaceId } = await this.deps.ontology();
    const context = this.deps.entry(workspaceId);
    if (!this.deps.hasRoutingEntry() || !context.entryId) throw new Error('工作区尚未就绪。');
    const { grant, trigger, quote } = await authorizeAcceptedPlan(context, item);
    return readAcceptedPlan({ ...context, read: this.deps.readObject }, grant, trigger, quote);
  }

  /** No platform calls. Keep revalidation and the historical read on a single SQLite snapshot. */
  async workerPlanEvidence(item: WorkItemRow) {
    return this.db.withTransaction(async () => {
      const current = await this.repos!.workItems.get(item.id);
      if (current?.status === 'running' && current.active_worker_run_id === item.active_worker_run_id) {
        try { return await this.readAcceptedEvidence(current); }
        catch { /* Missing or stale evidence cannot grant access to a different revision. */ }
      }
      return this.refusedWorkAction(item, 'accepted_item_evidence', { allowed: false, code: 'not_granted',
        reason: '原授权、入口、来源或采纳项依据已变化，不能读取，请重新核对。', target: null, grant: null, allowedActions: [] });
    });
  }

  /** A business action the item's authorization did not allow (#350, #352): put on record and answered as
   * something the run can act on. No handler ran and nothing reached a platform. Authorization gone missing is
   * also said in the log, once for an item: that is damaged data, not a decision anyone made. */
  private async refusedWorkAction(item: WorkItemRow, action: string, verdict: Extract<ActionVerdict, { allowed: false }>): Promise<Record<string, unknown>> {
    await this.repos!.actionRefusals.record({ work_item_id: item.id, mandate_id: item.mandate_id ?? null, action,
      requested_domain: verdict.target?.domain ?? null, requested_source_id: verdict.target?.sourceId ?? null,
      granted: verdict.grant, code: verdict.code, reason: verdict.reason });
    if (verdict.code === 'no_mandate' && !this.mandateMissing.has(item.id)) {
      this.mandateMissing.add(item.id);
      console.warn(`[pa24] 数据异常：交办「${item.title}」（${item.id}）经分派接纳，却找不到授权快照；它的业务动作一律拒绝。`);
    }
    return { status: 'rejected', businessExecuted: false, action, reason: verdict.reason, allowedActions: verdict.allowedActions };
  }

  /** Whether a work item's business action may run, as the item's own authorization allows (#350), as that
   * authorization stands now (#350 fixed it, #352 reads its state): withdrawn allows nothing, and missing is
   * damaged data. Only an authorization fixed to the item is read otherwise; an item without one — delegated
   * directly, or by the compatible tool — is left to the action's own checks, as before. */
  private async authorizedWorkAction(item: WorkItemRow, action: string, args: Record<string, unknown>):
    Promise<ActionVerdict & { meeting?: ProjectMeetingGrant }> {
    if (isProjectMeetingWork(item.id) || isDesktopWork(item.id)) {
      const { localSessionId } = this.deps.workspace();
      if (this.db.kind !== 'sqlite' || !localSessionId || item.parent_session_id !== localSessionId) throw new ChangedWork();
      const parent = await this.deps.resolve(localSessionId);
      if ('error' in parent || parent.agent.id !== this.deps.workspace().localSessionId || this.deps.role(parent.agent) !== 'local-robot') throw new ChangedWork();
      const context = { ...await this.deps.ontology(), sessionId: parent.agent.id,
        timeZone: this.config!.timeZone, registry: this.deps.registry };
      if (isDesktopWork(item.id)) {
        if (parent.agent.session.header.parentSession || parent.agent.session.header.cwd !== this.deps.workspace().cwd
          || !this.config?.enabledWorkers.includes(item.role)) throw new ChangedWork();
        return desktopGrant({ ...context, db: this.db }, item, args);
      }
      return projectMeetingGrant(context, item, args);
    }
    if (item.origin === 'weixin' && item.role === 'reminders' && !ordinaryWeixinReminder.test(item.id)) {
      const source = item.owner_input;
      if (source?.kind !== 'weixin' || !source.sourceId || item.id !== weixinPlanWorkId(item.parent_session_id, source.sourceId))
        return { allowed: false, code: 'not_granted', reason: '微信计划交办的原消息与编号不符，请核对原交办。', target: null, grant: null, allowedActions: [] };
      const allowedActions = ['digest_list', 'digest_control', 'digest_enable'];
      if (!allowedActions.includes(action)) return { allowed: false, code: 'not_granted',
        reason: '微信常用计划只开放查询、预览和本人确认。', target: null, grant: null, allowedActions };
    }
    const mandate = item.mandate_id ? await this.repos!.workMandates.forWork(item.id) : null;
    if (mandate && isPilotPolicy(mandate.policy_version) && !Object.hasOwn(workActions, action) && item.mandate_state !== 'revoked') {
      const { workspaceId } = await this.deps.ontology();
      await this.checkWorkOrigin(item, workspaceId);
    }
    const registrations = mandate?.snapshot.access === 'item' && mandate.snapshot.capabilities.some(grant => grant.targets?.length)
      ? await this.repos!.sources.list() : [];
    return authorizeWorkAction({ action, args, registrations, owner: item.owner_input ?? null, sources: effectiveSources(this.config!), recipient: this.config?.ownerOpenId ?? null,
      decisionId: item.decision_id, mandateState: item.mandate_state,
      mandate: mandate ? { id: mandate.id, decisionId: mandate.decision_id, capabilities: mandate.snapshot.capabilities, ownerEvidence: mandate.snapshot.ownerEvidence,
        ...(mandate.snapshot.access ? { access: mandate.snapshot.access } : {}) } : null });
  }
}

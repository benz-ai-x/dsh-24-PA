import { hash } from './util.js';
import { sourceWorkAction, type SourceWorkActionName, type SourceWorkActionsFor } from './source-actions.js';
import { PLAN_CHECK_PREFIX, type CapabilityGrant } from './repo/work-mandate.js';
import type { TodoPage } from './todo-page.js';
import type { CalendarWriteGuard } from './source-calendar-writes.js';
import type { PaRuntime } from './runtime.js';
import type { WorkItemRow } from './repo.js';

// Professional worker roles. Registration is declarative so later feature
// groups (calendar/tasks/reminders/handwriting) plug in without a new
// coordination runtime; unavailable roles are listed but refuse delegation.

export type RuntimeRole = 'feishu-access' | 'weixin-access' | 'local-robot' | 'worker' | null;
export interface WorkerActionGuard extends CalendarWriteGuard {
  captureTodos?(page: TodoPage): Promise<void>;
}

/** Public callback order is also used by existing workspace role extensions. */
export type WorkerActionHandler = (
  args: Record<string, unknown>,
  item: WorkItemRow,
  runtime: PaRuntime,
  guard?: WorkerActionGuard,
) => Promise<unknown>;

export type BuiltinAction = (
  args: Record<string, unknown>, item: WorkItemRow, guard?: WorkerActionGuard,
) => Promise<unknown>;

/** Built-in registrations supply each source handler under its declared role. */
export type BuiltinRoleActions<Role extends BuiltinWorkerId> = Record<string, BuiltinAction>
  & Record<SourceWorkActionsFor<Role>, BuiltinAction>
  & Partial<Record<Exclude<SourceWorkActionName, SourceWorkActionsFor<Role>>, never>>;

/** Only extension callbacks receive the runtime. */
export function bindBuiltinAction(run: BuiltinAction): WorkerActionHandler {
  return (args, item, _runtime, guard) => run(args, item, guard);
}

export interface WorkerRoleDefinition {
  id: string;
  name: string;
  persona: string;
  brief: string;
  /** Business actions this role can execute through pa24_work. */
  actions: Record<string, WorkerActionHandler>;
  /** Registered but not yet implemented features delegate with a clear refusal. */
  available: boolean;
  /** Extra tool names beyond pa24_work/pa24_memory for this role's children. */
  tools?: readonly string[];
}

export class RoleRegistry {
  private readonly roles = new Map<string, WorkerRoleDefinition>();

  register(definition: WorkerRoleDefinition): void {
    if (!definition || typeof definition !== 'object') throw new Error('角色定义无效。');
    if (!/^[a-z][a-z0-9_]{1,30}$/.test(definition.id ?? '')) throw new Error('角色 id 必须是小写字母/数字/下划线（2–31 字符）。');
    if (typeof definition.name !== 'string' || !definition.name.trim()) throw new Error('角色名称不能为空。');
    if (typeof definition.persona !== 'string' || definition.persona.trim().length < 10) throw new Error('角色 persona 至少 10 字，说明职责与边界。');
    if (typeof definition.brief !== 'string') throw new Error('角色工作说明（brief）不能为空。');
    if (!definition.actions || typeof definition.actions !== 'object') throw new Error('角色必须声明可执行的业务动作。');
    // Re-registering the same id with a valid definition replaces it; the
    // previous registration survives any invalid attempt.
    this.roles.set(definition.id, definition);
  }

  constructor(definitions: readonly WorkerRoleDefinition[] = []) {
    for (const definition of definitions) this.register(definition);
  }

  replace(definitions: readonly WorkerRoleDefinition[]): void {
    const checked = new RoleRegistry(definitions);
    this.roles.clear();
    for (const definition of checked.list()) this.roles.set(definition.id, definition);
  }

  get(id: string): WorkerRoleDefinition | undefined {
    return this.roles.get(id);
  }

  hasRegistered(id: string): boolean {
    return this.roles.has(id);
  }

  list(): WorkerRoleDefinition[] {
    return [...this.roles.values()];
  }

  /** Registered and currently implementable roles for delegation. */
  available(): WorkerRoleDefinition[] {
    return this.list().filter(r => r.available);
  }
}

/** Workspace declarations resolve actions against the same registered implementations. */
export class WorkspaceRoles extends RoleRegistry {
  private builtIns: WorkerRoleDefinition[] = [];

  constructor(private readonly action: (name: string) => WorkerActionHandler | undefined) { super(); }

  captureBuiltIns(): void { this.builtIns = this.list(); }

  private actions(names: readonly string[]): Record<string, WorkerActionHandler> {
    return Object.fromEntries(names.map(name => {
      const action = this.action(name);
      if (!action) throw new Error(`未提供该动作实现：${name}。`);
      return [name, action];
    }));
  }

  prepare(declarations: unknown): WorkerRoleDefinition[] {
    if (!Array.isArray(declarations)) throw new Error('工作区角色目录必须为数组。');
    const candidate = new RoleRegistry(this.builtIns);
    for (const role of declarations) {
      if (!role || typeof role !== 'object' || Array.isArray(role)) throw new Error('工作区角色声明无效。');
      if (candidate.hasRegistered(role.id)) throw new Error(`工作区角色重复或覆盖内置角色：${role.id}。`);
      candidate.register({ ...role, actions: this.actions(Array.isArray(role.actionNames) ? role.actionNames : []) });
    }
    return candidate.list();
  }

  async registerDeclared(definition: WorkerRoleDefinition, names: readonly string[],
    save: (declarations: Array<Omit<WorkerRoleDefinition, 'actions' | 'tools'> & { actionNames: string[] }>) => Promise<void>): Promise<void> {
    if (this.hasRegistered(definition.id)) throw new Error(`角色已注册：${definition.id}。`);
    const candidate = new RoleRegistry(this.list());
    candidate.register({ ...definition, actions: { ...definition.actions, ...this.actions(names) } });
    const declarations = candidate.list().filter(role => !this.builtIns.some(builtin => builtin.id === role.id))
      .map(({ id, name, persona, brief, available, actions }) => {
        const actionNames = Object.keys(actions);
        this.actions(actionNames);
        return { id, name, persona, brief, available, actionNames };
      });
    await save(declarations);
    this.replace(candidate.list());
  }

  registerActions(roleId: string, names: readonly string[]): void {
    const role = this.get(roleId);
    if (!role) throw new Error(`角色未注册：${roleId}。`);
    this.register({ ...role, actions: { ...role.actions, ...this.actions(names) } });
  }
}

export const PLAN_ITEM_CRITERIA = PLAN_CHECK_PREFIX + '，不传其他参数。每次追问都按本次工具结果答复。按原采纳版本与顺序逐项说明预期成果、证据编号和缺口。scheduled 只说明已排时间，produced 表示已有成果但未证实交付，delivered 才可称已交付，unknown 表示证据不足。勾选待办、消息受理都不证明交付。unavailable 的项只说明本次无法核对，不得引用历史内容。工具拒绝时只说明原因。';

// Keep the original built-in brief and completion contract for persisted grants.
export interface WorkerContract {
  /** Tool list annotation appended to the delegation prompt; no responsibilities. */
  brief: string;
  /** Done Criteria for the delegation prompt; omitted line when absent. */
  doneCriteria: string;
  /** Copy version within PROMPTS_VERSION; bump when this set's text changes. */
  version: number;
}

export type BuiltinWorkerId = 'memo' | 'tasks' | 'digest' | 'calendar' | 'reminders' | 'handwriting' | 'skill';

/** All seven builtin sets are present; string keys (runtime role ids) may miss. */
export const WORKER_CONTRACTS: Record<BuiltinWorkerId, WorkerContract> & { [roleId: string]: WorkerContract | undefined } = {
  memo: {
    brief: 'memo_save（保存到配置的飞书目录或知识库，演示模式仅入账本）、memo_find（按主题/日期/关键词检索）、minutes_build（会议纪要。行动需主人在电脑端资料中逐项确认）。',
    doneCriteria: '保存/检索结果已返回，且带文档出处或账本操作编号。',
    version: 2,
  },
  tasks: {
    brief: 'task_create {summary,due?,sourceId?/company?/project?,assigneeIds?,instruction?}；task_list {role?:all/responsible/following/assigned/creator,status?:all/open/completed/canceled,sourceId?,query?,limit?,offset?}，未完成用 open；task_get/update/complete/cancel/assign {guid或objectId,sourceId?,effect?:self/whole} 操作原待办；project_*（拆解与入账）、outreach_send/task_assign（需 instruction 依据）、task_repeat_*（周期模板）、waiting_*（等待事项与检查点，只提醒本人不催办他人）。',
    doneCriteria: '平台回执（任务链接/操作编号）已取得并交回；结果未知时已核对后再答复。',
    version: 4,
  },
  skill: {
    brief: 'skill_run {skill}（载入放行的任务 skill 正文并按其执行；仅 extraBusinessSkills 放行面内可达）。',
    doneCriteria: 'skill 指令执行完毕且完成标准逐项核对（含未达项说明）。',
    version: 1,
  },
  digest: {
    brief: 'digest_build {planId}（模板轨直接交付；agent 轨返回任务指令与事实，由你按指令生成简报全文后以 digest_deliver {planId, report} 交付，未达完成标准时如实说明）。工作方法：planning_context {date?,timeZone?} 读取依据；daily_plan_save 保存今日建议；daily_review_save 对照采纳版本保存复盘；不能确认重点或采纳安排。',
    doneCriteria: '简报文本已产出：事实/建议分开、逐条带来源、缺失如实列出。',
    version: 1,
  },
  calendar: {
    brief: 'calendar_sources（登记、默认目标和已存检查）、calendar_query/calendar_busy（多来源、角色/时间筛选、分页与新鲜度）、calendar_create/update/cancel/reminders（固定原目标的操作与回读）、meeting_schedule、plan_today/plan_preview/plan_adopt、meeting_prep_*、overview_today；planning_context {date?} 读取近期重点/建议/采纳/复盘；focus_update {expectedRevision,focuses:[{id,title,outcome,until?}],instruction}；daily_plan_save {date,expectedRevision,focusRevision,items,decisions?,workWindows?,instruction?}；daily_plan_confirm {date,expectedRevision,selectedItemIds,instruction}；daily_review_save {date,expectedRevision,acceptedRevision,results,adjustments?,question?}。',
    doneCriteria: '读操作带新鲜度说明；写操作取得平台回执（日程标识）后交回；规划建议按事实/建议/来源/缺失四栏给出。',
    version: 3,
  },
  reminders: {
    brief: 'reminder_create（once/daily/weekly 原生日历）、reminder_list/cancel/status（稍后/改期由 App 办理）。digest_list {query?,offset?} 读同一计划及执行/投递；digest_enable {kind:morning/evening/weekly/once,setupIntentId?,op?:new,time?,timeZone?,weekdays?,voice?,skill?} 预览新计划，本地晨报已准备则原样传入 setupIntentId，展示 readSources、firstAt 和接收身份；晨报默认 daily-planning，明确固定模板可选 digest-morning；已有同类先选择原计划，明确另建则 op:new 并展示现有计划后确认新增；digest_control {planId,op:pause/resume/adjust/voice/skill/stop,time?,timeZone?,weekdays?,at?,voice?,instruction?} 操作原计划。先展示预览，再让主人回复返回的 confirmationText；digest_control {op:confirm,previewId,instruction:主人完整原文} 才确认。暂停/停止/换旧 Skill 也须 instruction 原文。旧计划不迁移。',
    doneCriteria: '平台接受状态（规则/实例编号）已返回；绑定来源的提醒已带来源标识。',
    version: 3,
  },
  handwriting: {
    brief: 'note_submit（转写/摘要/AI建议/疑点/候选行动/相对日期）、notes_search。',
    doneCriteria: 'note_submit 已提交结构化候选内容；无法辨认处已列为未知；空的可选部分留空未硬凑。',
    version: 2,
  },
};

/** What a set of declared business actions grants: each action once, with its effect as the product knows it. */
export function actionGrants(actions: readonly string[]): CapabilityGrant[] {
  return [...new Set(actions)].sort().map(name => ({
    kind: 'pa24', name,
    effect: sourceWorkAction(name)?.effect ?? (name === 'memo_find' || name === 'accepted_item_evidence' ? 'read' : 'write'),
    recovery: 'ledger',
  }));
}

export const WORKER_BASE_TOOLS: readonly string[] = Object.freeze(['pa24_work', 'pa24_memory', 'pa24_run']);

export function workerRoleTools(role?: WorkerRoleDefinition): string[] {
  return [...WORKER_BASE_TOOLS, ...(role?.tools ?? [])];
}

/** What a professional role is granted, all of it from the role definition: the version of its
 * responsibilities, the tools its sessions carry, and the business actions it declares. */
export function roleGrant(roleDef: WorkerRoleDefinition): { personaHash: string; tools: string[]; capabilities: CapabilityGrant[] } {
  const actions = Object.keys(roleDef.actions);
  return {
    personaHash: hash(JSON.stringify([roleDef.id, roleDef.persona, roleDef.brief, [...actions].sort()])),
    tools: workerRoleTools(roleDef),
    capabilities: actionGrants(actions),
  };
}

import type { Repos, WorkItemRow } from './repo.js';

const work = {
  kind: 'work', role: 'calendar', version: '交办修订、当前运行、来源登记版本及可用的原对象版本',
  authorization: '当前交办、角色与受管 Skill 的授权交集，不接受调用方提供的身份',
} as const;
const read = { ...work, requires: '获准的登记来源和明确时段', target: '已启用的日历来源', input: '起止时间、可选来源与筛选',
  proof: '来源、观测时间、范围完整性及对象标识' };
const write = { ...work, requires: '主人原话、唯一获准目标、写入能力及原对象当前权限',
  target: '原日历、平台身份和原生日程', handler: 'SourceCalendarWrites.write',
  proof: '操作编号、原生日程 ID、平台接纳和回读差异，投递另查' };

const todoRead = { ...work, role: 'tasks', requires: '登记来源和本次读取授权', target: '可访问的清单或范围',
  input: '来源、角色及筛选', proof: '原生对象、角色、平台状态、截止时间和读取范围' } as const;
const todoWrite = { ...write, role: 'tasks', target: '引用的原生待办、清单与账号', handler: 'SourceTodoWrites.write',
  proof: '原操作号、对象标识、平台接纳与首次回读，平台完成与成果证据分开' } as const;

/** The input is the live work revision, never a bare platform ID. The handler
 * resolves the destination under that work's authority. */
export const workActions = {
  task_list: { ...todoRead, handler: 'SourceTodo.query' },
  task_get: { ...todoRead, input: '待办原生标识与来源', handler: 'SourceTodo.get' },
  task_create: { ...todoWrite, target: '唯一获准清单或范围', input: '本人明确的内容和可选截止时间' },
  task_update: { ...todoWrite, input: '原待办与新的截止时间' },
  task_complete: { ...todoWrite, input: '原待办与本人确认的完成范围' },
  calendar_sources: { ...read, input: '当前交办', requires: '当前工作区登记', handler: 'SourceRegistry.list', proof: '登记状态与历史核验时间' },
  calendar_query: { ...read, handler: 'SourceCalendar.query' },
  calendar_busy: { ...read, handler: 'SourceCalendar.all' },
  calendar_create: { ...write, target: '唯一获准的日历', input: '主题、时间、时区、可选时长与提醒' },
  calendar_update: { ...write, input: '原对象与变更字段' },
  calendar_cancel: { ...write, input: '原对象与明确的取消范围' },
  calendar_reminders: { ...write, input: '原对象与本人的提醒提前量' },
} as const;

const panel = {
  kind: 'workspace', role: 'local-panel', authorization: '本地管理端的当前工作区绑定',
  target: '已登记日历', input: '日期或时段、可选来源与筛选', requires: '工作区与主人匹配',
  proof: read.proof, version: '来源登记版本和观测时间',
} as const;
const todoPanel = { ...panel, target: todoRead.target, input: todoRead.input, proof: todoRead.proof } as const;
export const panelSourceActions = {
  todo_history: { ...todoPanel, handler: 'SourceTodo.query(refresh=false)' },
  todo_verify: { ...todoPanel, handler: 'SourceTodo.query(refresh=true)' },
  calendar_history: { ...panel, handler: 'SourceCalendar.query(refresh=false)' },
  calendar_verify: { ...panel, handler: 'SourceCalendar.query(refresh=true)' },
} as const;

export class ChangedWork extends Error {
  constructor() { super('交办版本、运行、入口身份或授权已变化，请核对后再办理。'); }
}

/** A tool dispatched by a prior session must not inherit a later run's authority. */
export async function currentWork(repos: Repos<'skillRuns' | 'workItems' | 'workerRuns'>, workspaceId: string, original: WorkItemRow, sessionId: string, action: string, finishing: boolean) {
  const item = await repos.workItems.get(original.id);
  const working = (status: string) => status === 'running' || (finishing && (status === 'waiting_input' || status === 'waiting'));
  if (!item || !working(item.status) || item.revision !== original.revision || item.role !== original.role
    || item.child_session_id !== sessionId || item.parent_session_id !== original.parent_session_id
    || item.decision_id !== original.decision_id || item.mandate_id !== original.mandate_id || item.mandate_state === 'revoked'
    || item.execution_mode !== original.execution_mode || item.execution_id !== original.execution_id) throw new ChangedWork();
  if (item.execution_mode === 'skill') {
    const run = await repos.skillRuns.latestForWork(item.id);
    if (!run || !working(run.status) || run.session_id !== sessionId || run.id !== original.active_skill_run_id
      || run.mode !== 'business' || !run.snapshot.contract?.actions?.includes(action)) throw new ChangedWork();
  } else {
    const run = await repos.workerRuns.current(item.id);
    if (!run || !working(run.status) || run.session_id !== sessionId || run.id !== original.active_worker_run_id
      || run.snapshot.workspaceId !== workspaceId || run.snapshot.parentSessionId !== item.parent_session_id
      || run.snapshot.role !== item.role || run.snapshot.origin !== item.origin || run.snapshot.delivery !== item.delivery) throw new ChangedWork();
  }
  return item;
}

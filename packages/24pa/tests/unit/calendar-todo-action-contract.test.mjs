import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { actOnObject } from '../../lib/ontology.js';
import { roleGrant } from '../../lib/roles.js';
import { weixinCapability, weixinGrantAllowed } from '../../lib/routed-authority.js';
import { routingFixture } from '../helpers/routing-runtime.mjs';

// This is the externally observable matrix, independent of how production
// projects a role, its action catalog, and a routed channel's allowed subset.
// 对象目录与微信分别决定各自入口的动作范围。
const actions = [
  ['calendar_sources', 'calendar', 'read', true, true],
  ['calendar_query', 'calendar', 'read', true, true],
  ['calendar_busy', 'calendar', 'read', true, true],
  ['calendar_create', 'calendar', 'write', true, true],
  ['calendar_update', 'calendar', 'write', true, true],
  ['calendar_cancel', 'calendar', 'write', true, true],
  ['calendar_reminders', 'calendar', 'write', true, true],
  ['task_list', 'tasks', 'read', true, true],
  ['task_get', 'tasks', 'read', true, true],
  ['task_create', 'tasks', 'write', true, true],
  ['task_update', 'tasks', 'write', true, true],
  ['task_complete', 'tasks', 'write', true, true],
  ['task_cancel', 'tasks', 'write', false, false],
];

let fixture, catalog;
beforeAll(async () => {
  fixture = await routingFixture({ stubLark: true, cliTimeoutMs: 5000,
    config: { storage: 'sqlite', enabledWorkers: ['calendar', 'tasks', 'memo'] } });
  catalog = await fixture.catalog();
});
afterAll(async () => fixture?.cleanup());

it.each(actions)('%s 保留专业工作角色、工作对象动作和微信授权范围', async (name, role, effect, inCatalog, inWeixin) => {
  const declared = roleGrant(fixture.rt.roles.get(role)).capabilities.find(row => row.name === name);
  expect(declared).toEqual({ kind: 'pa24', name, effect, recovery: 'ledger' });
  const otherRole = role === 'calendar' ? 'tasks' : 'calendar';
  expect(roleGrant(fixture.rt.roles.get(otherRole)).capabilities.some(row => row.name === name)).toBe(false);
  const action = catalog.actions.find(row => row.name === name);
  const ref = { workspaceId: catalog.workspaceId, kind: 'work', id: 'action-scope', version: 1 };
  const check = vi.fn(async () => {}), run = vi.fn(async () => 'dispatched');
  const scope = { workspaceId: catalog.workspaceId, role, check, run };
  if (inCatalog) {
    expect(action).toMatchObject({ role, kind: 'work' });
    await expect(actOnObject({ ...scope, role: otherRole }, name, ref, { action: name, role })).rejects.toThrow(/身份/);
    await expect(actOnObject({ ...scope, check: undefined }, name, ref, { action: name })).rejects.toThrow(/授权/);
    expect(run).not.toHaveBeenCalled();
    await expect(actOnObject(scope, name, ref, { action: name })).resolves.toBe('dispatched');
    expect(check).toHaveBeenCalledOnce();
  } else {
    expect(action).toBeUndefined();
    await expect(actOnObject(scope, name, ref, { action: name })).rejects.toThrow();
    expect(check).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  }
  const call = { ...declared, exactAction: true };
  expect(weixinCapability(role, declared)).toBe(inWeixin && effect === 'read');
  expect(weixinCapability(role, call)).toBe(inWeixin);
  expect(weixinCapability(otherRole, call)).toBe(false);
  expect(weixinCapability(role, { ...call, effect: effect === 'read' ? 'write' : 'read' })).toBe(false);
});

it('微信只允许一次明确写入，备忘查询可用而资料和原采纳证据仍由各自入口控制', () => {
  const grant = (name, effect, exactAction) => ({ kind: 'pa24', name, effect, exactAction, recovery: 'ledger' });
  const read = grant('task_list', 'read'), create = grant('task_create', 'write', true), update = grant('task_update', 'write', true);
  const execution = { kind: 'role', role: 'tasks', skill: null, tools: ['pa24_work', 'pa24_run'] };
  expect(weixinGrantAllowed('tasks', 'item', execution, [read, create])).toBe(true);
  expect(weixinGrantAllowed('tasks', 'item', execution, [read, create, update])).toBe(false);
  expect(weixinGrantAllowed('tasks', 'role', execution, [read])).toBe(false);
  expect(weixinGrantAllowed('tasks', 'item', { ...execution, tools: [...execution.tools, 'pa24_manage'] }, [read])).toBe(false);
  expect(weixinCapability('memo', grant('memo_find', 'read'))).toBe(true);
  expect(weixinCapability('memo', grant('memo_save', 'write', true))).toBe(false);
  expect(weixinCapability('calendar', grant('accepted_item_evidence', 'read'))).toBe(false);
  expect(weixinCapability('tasks', grant('task_assign', 'write', true))).toBe(false);
});

it('同一台账的本地待办 Worker 可取消原对象，日程职责试调用不会触达平台', async () => {
  const lead = fixture.agents.get(await fixture.rt.openLocalSession());
  const start = async (worker, title) => {
    const { workId } = await fixture.rt.delegate({ worker, title, instruction: title }, lead);
    const agent = fixture.agents.get(workId);
    await fixture.rt.workerRuns.attach(agent);
    return agent;
  };
  const taskWorker = await start('tasks', '本人登记并取消待办');
  const calendarWorker = await start('calendar', '核对同一待办的职责边界');
  const invoke = (agent, input) => fixture.rt.workerActions.run(input, agent);
  const todo = await invoke(taskWorker, { action: 'task_create', summary: '收回原待办' });
  expect(todo).toMatchObject({ guid: expect.any(String), verification: { state: 'verified' } });
  const cancel = { action: 'task_cancel', guid: todo.guid, effect: 'whole', reason: '本人取消' };
  const before = await fixture.larkCalls();
  expect(await invoke(calendarWorker, cancel)).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'task_cancel' });
  expect(await fixture.larkCalls()).toEqual(before);
  expect(await invoke(taskWorker, cancel)).toMatchObject({ guid: todo.guid, status: 'canceled' });
  const writes = (await fixture.larkCalls()).slice(before.length).filter(({ args }) => args[0] === 'task' && args[2] === 'delete');
  expect(writes).toHaveLength(1);
  expect(writes[0].args).toContain(todo.guid);
  const receipts = await fixture.rows('select work_item_id, status, receipt from pa24.action_operation where work_item_id = $1 order by created_at', [taskWorker.id]);
  expect(receipts).toHaveLength(2);
  expect(receipts.every(row => row.status === 'succeeded' && row.receipt.guid === todo.guid)).toBe(true);
});

import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRepos } from '../../lib/repo.js';
import { SqliteDb } from '../../lib/sqlite.js';
import { workVisibility } from '../../lib/work-visibility.js';
import { WorkControls } from '../../lib/work-controls.js';
import { WorkItemLifecycle } from '../../lib/work-item-lifecycle.js';

let db, repos, controls, lifecycle, resume, interrupt, cancel, delegate, actor, role;
const agent = { id: 'owner-session' }, binding = 'workspace-binding';
const followup = '明确继续把原交办未完成的部分办完。';
beforeEach(async () => {
  db = new SqliteDb(':memory:');
  await db.migrate({ workspaceId: 'workspace', workspacePath: '/workspace', ownerOpenId: 'owner' });
  repos = createRepos(db);
  actor = 'owner-a';
  role = 'local-robot';
  resume = vi.fn(async () => randomUUID()); interrupt = vi.fn(async () => {}); cancel = vi.fn(async () => {});
  delegate = vi.fn(async ({ parentWorkId }) => {
    const work = await make({ parent_work_item_id: parentWorkId });
    return { workId: work.id };
  });
  lifecycle = new WorkItemLifecycle({ repo: () => repos.workItems, maxWorkers: () => 5, available: () => true,
    start: async () => {}, resume, interrupt, track() {}, quiesce: async () => {},
    completion: { workspacePath: () => '/workspace', read: async () => ({ kind: 'pending' }), delivered() {}, warn() {} } });
  controls = new WorkControls({
    context: () => ({ repos, binding, sqlite: true, routerPilot: true }), lease: execute => execute(), gate: (_id, execute) => execute(),
    assertBinding: expected => { if (expected !== binding) throw new Error('工作区已切换'); },
    assertCall: async () => {}, role: () => role, actor: () => actor, lifecycle, cancelInputs: cancel,
    openLocalAgent: async () => agent, delegate, capture: async () => null,
    panelInput: (id, text) => ({ kind: 'panel', sourceId: id, messages: [{ id, text }] }),
    admitContinuation: async () => {}, readAcceptedEvidence: async () => {}, originalPlanEntry: async () => true,
    remoteWork: async () => false, remoteView: value => value, checkMaterial: async () => {}, projector: async repos => item => workVisibility(repos, item, { visible: [] }),
    inspect: async id => repos.workItems.get(id), recheckReceipts: async () => [], stopSkill: async () => {},
  });
});
afterEach(async () => db?.close());
const make = async (extra = {}) => {
  const id = randomUUID();
  return repos.workItems.insert({ id, title: '原交办', role: 'memo', instruction: '原始委托', origin: 'local',
    parent_session_id: agent.id, child_session_id: id, delivery: 'local:owner-session', status: 'queued', acceptance_required: true, ...extra });
};
const finish = id => lifecycle.finish(id, { output: '已办理',
  delivery: () => ({ dedupKey: `workitem:${id}:result:fixture`, channel: 'local', target: agent.id, kind: 'text', content: { text: '已办理' } }),
});

it.each(['supplement', 'continue', 'stop', 'accept', 'return', 'new-goal', 'review'])('SQLite 同一 %s 控制重放只返回原结果', async op => {
  const { id } = await make();
  await lifecycle.pump();
  if (['continue', 'accept', 'return', 'review'].includes(op)) await finish(id);
  const item = await repos.workItems.get(id), run = await repos.workerRuns.current(id);
  const input = { workspaceBinding: binding, requestId: randomUUID(), workId: id, op, expectedRevision: item.revision, confirm: true,
    instruction: followup, title: '新的关联目标' };
  if (op === 'review') Object.assign(input, { runId: run.id, fingerprint: (await repos.workerRuns.evidence(run.id)).fingerprint,
    calls: [], summary: '核对摘要', completed: '已完成项', remaining: '剩余项' });

  const first = await controls.change(input);
  const observed = await repos.workItems.get(id);
  const replay = await controls.change(input);
  expect(JSON.parse(JSON.stringify(replay))).toEqual({ ...JSON.parse(JSON.stringify(first)), repeated: true });
  expect((await repos.workItems.get(id)).revision).toBe(observed.revision);
  expect(await repos.workControls.history(id)).toHaveLength(1);
  expect((await repos.workControls.history(id))[0].record.phase).toBe('completed');
  expect(resume).toHaveBeenCalledTimes(['supplement', 'continue'].includes(op) ? 1 : 0);
  expect(cancel).toHaveBeenCalledTimes(op === 'stop' ? 1 : 0);
  expect(interrupt).toHaveBeenCalledTimes(op === 'stop' ? 1 : 0);
  expect(delegate).toHaveBeenCalledTimes(op === 'new-goal' ? 1 : 0);
  if (op === 'new-goal') expect((await repos.workItems.get(first.workId)).parent_work_item_id).toBe(id);
});

it('工具没有显式修订时，同一原生 callId 仍重放原控制，换权限或工作区不生效', async () => {
  const { id } = await make();
  await lifecycle.pump();
  const first = await controls.tool({ action: 'stop', workId: id }, agent, 'native-call');
  expect(await controls.tool({ action: 'stop', workId: id }, agent, 'native-call')).toEqual(first);
  expect(cancel).toHaveBeenCalledTimes(1);
  actor = 'owner-b';
  await expect(controls.tool({ action: 'stop', workId: id }, agent, 'native-call')).rejects.toThrow('不属于当前身份');
  role = null;
  await expect(controls.tool({ action: 'stop', workId: id }, agent, 'native-call')).rejects.toThrow('24私助会话');
  await expect(controls.change({ workspaceBinding: 'previous', workId: id })).rejects.toThrow('工作区已切换');
  expect(await repos.workControls.history(id)).toHaveLength(1);
});

it('结果未知的原接续保留接纳记录；原操作与新请求重试都不会再发送', async () => {
  const { id } = await make();
  await lifecycle.pump();
  await finish(id);
  resume.mockRejectedValueOnce(Object.assign(new Error('宿主回执未知'), { outcome: 'unknown' }));
  const base = { workspaceBinding: binding, workId: id, expectedRevision: (await repos.workItems.get(id)).revision, confirm: true,
    op: 'continue', requestId: randomUUID(), instruction: followup };
  await expect(controls.change(base)).rejects.toThrow('宿主回执未知');
  await expect(controls.change(base)).rejects.toThrow('待核对');
  await expect(controls.change({ ...base, requestId: randomUUID(), expectedRevision: (await repos.workItems.get(id)).revision })).rejects.toThrow('待核对');
  expect((await repos.workControls.get(base.requestId)).record.phase).toBe('unknown');
  expect(resume).toHaveBeenCalledTimes(1);
});

it('已撤权的补充重放只显示受限资料，新补充不向 Worker 发出', async () => {
  const { id } = await make();
  await lifecycle.pump();
  const input = { workspaceBinding: binding, workId: id, expectedRevision: (await repos.workItems.get(id)).revision, confirm: true,
    op: 'supplement', requestId: randomUUID(), instruction: followup };
  await controls.change(input);
  await db.query("update pa24.work_item set mandate_state = 'revoked', revision = revision + 1 where id = $1", [id]);
  const replay = await controls.change(input);
  expect(replay).toMatchObject({ repeated: true, work: { id, mandate_state: 'revoked', result: null } });
  expect(replay.work).not.toHaveProperty('instruction');
  await expect(controls.change({ ...input, requestId: randomUUID(), expectedRevision: (await repos.workItems.get(id)).revision })).rejects.toThrow('授权已撤回');
  expect(resume).toHaveBeenCalledTimes(1);
});

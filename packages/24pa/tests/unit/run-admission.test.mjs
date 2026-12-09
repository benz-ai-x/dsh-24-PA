import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { WorkRouter } from '../../lib/work-router.js';
import { RunAdmission } from '../../lib/run-admission.js';
import { loadSuperagentSamples } from '../helpers/superagent-samples.mjs';
import { LEDGER, admitting, dispatched, managedSkill, roleAcceptance, skillAcceptance } from '../helpers/superagent-dispatch.mjs';

let root, db, repos;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-superagent-admission-')); db = new SqliteDb(join(root, 'pa24.db'));
  await db.migrate(LEDGER); repos = createRepos(db);
});
afterEach(async () => { await db?.close(); await rm(root, { recursive: true, force: true }); });
const rows = (sql, values = []) => db.query(sql, values).then(result => result.rows);
const router = () => new WorkRouter({ db, repos, verify: admitting() });
/** An independent SQLite connection to the same ledger: what another process would see right now. */
async function otherConnection() { const other = new SqliteDb(join(root, 'pa24.db')); return { read: async sql => (await other.query(sql)).rows, close: () => other.close() }; }

/** The host boundary as #348 observes it: the launch interface is entered once the submit is claimed,
 * and a host call is counted only after the gate opens. */
function pausableLaunch(reply = count => ({ outcome: 'accepted', nativeMessageId: `native-${count}` })) {
  let open = () => {};
  const gate = new Promise(resolve => { open = resolve; });
  const hostCalls = [];
  const launch = vi.fn(async intent => { await gate; hostCalls.push(intent); return reply(hostCalls.length); });
  return { launch, hostCalls, release: () => open(), entered: () => vi.waitFor(() => expect(launch).toHaveBeenCalledTimes(1)) };
}
const admission = (launch, maxWorkers = 2) => new RunAdmission({ db, repos, maxWorkers: () => maxWorkers, workspacePath: () => LEDGER.workspacePath, launch });

/** Item A of message E accepted for its professional role. */
async function acceptedWorker() {
  const { ownerMessage } = await loadSuperagentSamples();
  const ids = await dispatched(router(), ownerMessage);
  return (await router().accept(roleAcceptance(ownerMessage, ids, 'A')));
}
/** Item B of message E accepted for a managed business Skill. */
async function acceptedSkill() {
  const { ownerMessage } = await loadSuperagentSamples();
  const ids = await dispatched(router(), ownerMessage);
  return (await router().accept(skillAcceptance(ownerMessage, ids, 'B', await managedSkill(db))));
}
/** A running standalone Worker that holds one execution slot. */
async function occupySlot() {
  await repos.workItems.insert({ id: 'occupied', title: '占位', role: 'memo', instruction: '等待', origin: 'local', parent_session_id: 'lead-session',
    child_session_id: 'occupied', delivery: 'local:lead-session', status: 'running' });
}

// Acceptance 5 of #348: execution capacity is claimed after the acceptance committed.
describe('领取执行资格：专业 Worker', () => {
  it('接单后能查到原待投输入、尚无运行；领取执行资格时才绑定一条 WorkerRun，首条输入的标识成为这次执行的标识', async () => {
    const a = await acceptedWorker();
    expect(await repos.workInputs.forWork(a.workItemId)).toEqual([expect.objectContaining({ id: a.run.inputId, work_item_id: a.workItemId, kind: 'start',
      decision_id: a.decision.id, mandate_id: a.mandateId, run_id: null })]);
    expect(await repos.workerRuns.current(a.workItemId)).toBeNull();
    expect((await repos.workItems.get(a.workItemId)).status).toBe('queued');

    const admitted = await admission(pausableLaunch().launch).admit(a.workItemId);
    expect(admitted).toEqual({ admitted: true, run: { kind: 'worker', runId: expect.any(String), inputId: a.run.inputId } });
    const { runId } = admitted.run;
    expect(await repos.workerRuns.current(a.workItemId)).toMatchObject({ id: runId, work_item_id: a.workItemId, status: 'running', session_id: a.workItemId });
    expect(await repos.workInputs.forWork(a.workItemId)).toEqual([expect.objectContaining({ id: a.run.inputId, run_id: runId })]);
    expect(await repos.workItems.get(a.workItemId)).toMatchObject({ status: 'running', execution_id: a.run.inputId, active_worker_run_id: runId });
    expect(await repos.workerRuns.inputs(runId)).toEqual([expect.objectContaining({ execution_id: a.run.inputId, run_id: runId, status: 'prepared', native_message_id: null,
      instruction: '查一下明天下午的日程',
      scope: expect.objectContaining({ workspaceId: LEDGER.workspaceId, workspacePath: LEDGER.workspacePath, parentSessionId: 'sample-access-session', childSessionId: a.workItemId,
        generation: 0, input: 'start', ownerInput: expect.objectContaining({ kind: 'feishu', sourceId: 'om_sample_event_e' }) }) })]);
  });

  it('名额已满时领不到执行资格：不绑定运行、启动接口调用 0、输入仍在待投；名额空出后才领取', async () => {
    const a = await acceptedWorker();
    await occupySlot();
    const paused = pausableLaunch();
    const full = admission(paused.launch, 1);
    expect(await full.admit(a.workItemId)).toEqual({ admitted: false, run: null });
    expect(await repos.workerRuns.current(a.workItemId)).toBeNull();
    expect((await repos.workItems.get(a.workItemId)).status).toBe('queued');
    expect((await repos.workInputs.forWork(a.workItemId))[0].run_id).toBeNull();
    expect(paused.hostCalls).toHaveLength(0);

    await repos.workItems.update('occupied', { status: 'completed' });
    expect(await full.admit(a.workItemId)).toMatchObject({ admitted: true, run: { kind: 'worker', inputId: a.run.inputId } });
    expect(await rows('select id from pa24.worker_run')).toHaveLength(1);
  });

  it('重复领取同一交办不新开运行，回到同一条 WorkerRun', async () => {
    const a = await acceptedWorker();
    const runs = admission(pausableLaunch().launch);
    const first = await runs.admit(a.workItemId), again = await runs.admit(a.workItemId);
    expect(again).toEqual(first);
    expect(await rows('select id from pa24.worker_run')).toEqual([{ id: first.run.runId }]);
  });
});

describe('领取执行资格：受管业务 Skill', () => {
  it('领取后原待启动的 SkillRun 占住名额转为 running，仍沿用原运行 ID', async () => {
    const b = await acceptedSkill();
    expect((await repos.skillRuns.get(b.run.runId)).status).toBe('pending');
    expect(await admission(pausableLaunch().launch).admit(b.workItemId)).toEqual({ admitted: true, run: { kind: 'skill', runId: b.run.runId } });
    expect(await repos.skillRuns.get(b.run.runId)).toMatchObject({ id: b.run.runId, work_item_id: b.workItemId, status: 'running' });
    expect(await repos.workItems.get(b.workItemId)).toMatchObject({ status: 'running', active_skill_run_id: b.run.runId });
  });

  it('名额已满时待启动的 SkillRun 保持 pending，启动接口调用 0；名额空出后才领取', async () => {
    const b = await acceptedSkill();
    await occupySlot();
    const paused = pausableLaunch();
    const full = admission(paused.launch, 1);
    expect(await full.admit(b.workItemId)).toEqual({ admitted: false, run: null });
    expect((await repos.skillRuns.get(b.run.runId)).status).toBe('pending');
    expect(paused.hostCalls).toHaveLength(0);
    await repos.workItems.update('occupied', { status: 'completed' });
    expect(await full.admit(b.workItemId)).toEqual({ admitted: true, run: { kind: 'skill', runId: b.run.runId } });
  });
});

// Acceptance 3 of #348: the submit is claimed durably before the host is called.
describe('领取提交资格先于宿主调用', () => {
  it('专业 Worker：获准者即将调用宿主时暂停，启动调用为 0，独立 SQLite 连接已能读到领取记录、原交办、运行和首条输入标识；放行后启动接口调用共 1 次', async () => {
    const a = await acceptedWorker();
    const paused = pausableLaunch();
    const runs = admission(paused.launch);
    const { runId } = (await runs.admit(a.workItemId)).run;
    const launching = runs.launch(a.run.inputId);
    await paused.entered();
    expect(paused.hostCalls).toHaveLength(0);

    const other = await otherConnection();
    try {
      expect(await other.read('select id, executor, run_id, work_item_id, status, native_message_id from pa24.run_launch')).toEqual([
        { id: a.run.inputId, executor: 'worker', run_id: runId, work_item_id: a.workItemId, status: 'claimed', native_message_id: null }]);
      expect(await other.read('select id, decision_id, mandate_id, active_worker_run_id from pa24.work_item')).toEqual([
        { id: a.workItemId, decision_id: a.decision.id, mandate_id: a.mandateId, active_worker_run_id: runId }]);
      expect(await other.read('select id, work_item_id, status from pa24.worker_run')).toEqual([{ id: runId, work_item_id: a.workItemId, status: 'running' }]);
      expect(await other.read('select execution_id, run_id, status from pa24.worker_run_input')).toEqual([{ execution_id: a.run.inputId, run_id: runId, status: 'prepared' }]);
    } finally { await other.close(); }

    paused.release();
    expect(await launching).toEqual({ outcome: 'accepted', nativeMessageId: 'native-1' });
    expect(paused.hostCalls).toHaveLength(1);
    expect(paused.hostCalls[0]).toMatchObject({ id: a.run.inputId, executor: 'worker', runId, workItemId: a.workItemId, parentSessionId: 'sample-access-session', childSessionId: a.workItemId });
  });

  it('受管业务 Skill：获准者即将调用宿主时暂停，启动调用为 0，独立 SQLite 连接已能读到领取记录、原交办、运行和首条输入标识；放行后启动接口调用共 1 次', async () => {
    const b = await acceptedSkill();
    const paused = pausableLaunch();
    const runs = admission(paused.launch);
    await runs.admit(b.workItemId);
    const launching = runs.launch(b.run.runId);
    await paused.entered();
    expect(paused.hostCalls).toHaveLength(0);

    const other = await otherConnection();
    try {
      expect(await other.read('select id, executor, run_id, work_item_id, status from pa24.run_launch')).toEqual([
        { id: b.run.runId, executor: 'skill', run_id: b.run.runId, work_item_id: b.workItemId, status: 'claimed' }]);
      expect(await other.read('select id, decision_id, mandate_id, active_skill_run_id from pa24.work_item')).toEqual([
        { id: b.workItemId, decision_id: b.decision.id, mandate_id: b.mandateId, active_skill_run_id: b.run.runId }]);
      expect(await other.read('select id, work_item_id, status from pa24.skill_run')).toEqual([{ id: b.run.runId, work_item_id: b.workItemId, status: 'running' }]);
    } finally { await other.close(); }

    paused.release();
    expect(await launching).toEqual({ outcome: 'accepted', nativeMessageId: 'native-1' });
    expect(paused.hostCalls).toHaveLength(1);
    expect(paused.hostCalls[0]).toMatchObject({ id: b.run.runId, executor: 'skill', runId: b.run.runId, workItemId: b.workItemId, parentSessionId: 'sample-access-session' });
  });

  it('对同一待启动意图两个调度者并发领取提交资格：仅一方成功并调用启动接口，另一方不调用；之后再启动新增 0', async () => {
    const a = await acceptedWorker();
    const paused = pausableLaunch(); paused.release();
    const first = admission(paused.launch), second = admission(paused.launch);
    await first.admit(a.workItemId);
    const outcomes = await Promise.all([first.launch(a.run.inputId), second.launch(a.run.inputId)]);
    expect(outcomes.map(result => result.outcome).sort()).toEqual(['accepted', 'already-claimed']);
    expect(paused.hostCalls).toHaveLength(1);
    expect(await rows('select status, native_message_id from pa24.run_launch')).toEqual([{ status: 'accepted', native_message_id: 'native-1' }]);

    expect(await second.launch(a.run.inputId)).toMatchObject({ outcome: 'already-claimed' });
    expect(paused.hostCalls).toHaveLength(1);
  });

  it('尚未占名额、以及已占名额尚未领取提交的样本：都没有领取记录，启动接口调用为 0', async () => {
    const a = await acceptedWorker();
    const paused = pausableLaunch();
    const runs = admission(paused.launch);
    expect(await rows('select id from pa24.run_launch')).toEqual([]);
    await runs.admit(a.workItemId);
    expect(await rows('select id from pa24.run_launch')).toEqual([]);
    expect(paused.hostCalls).toHaveLength(0);
    expect(await repos.workerRuns.current(a.workItemId)).toMatchObject({ status: 'running' });
  });

  it('尚未领取执行资格的首条输入不能领取提交', async () => {
    const a = await acceptedWorker();
    const paused = pausableLaunch();
    await expect(admission(paused.launch).launch(a.run.inputId)).rejects.toThrow(/尚未领取执行资格/);
    expect(paused.launch).not.toHaveBeenCalled();
    expect(await rows('select id from pa24.run_launch')).toEqual([]);
  });
});

// "宿主接纳后再记原生回执": the receipt follows the host's answer and never precedes it.
describe('宿主接纳后记回执', () => {
  it('专业 Worker 被宿主接纳后：领取记录转为已接纳并带原生消息 ID，首条输入按已接收记下回执', async () => {
    const a = await acceptedWorker();
    const { runId } = (await admission(pausableLaunch().launch).admit(a.workItemId)).run;
    const accepted = admission(async () => ({ outcome: 'accepted', nativeMessageId: 'om_native_first' }));
    expect(await accepted.launch(a.run.inputId)).toEqual({ outcome: 'accepted', nativeMessageId: 'om_native_first' });
    expect(await rows('select * from pa24.run_launch')).toEqual([{ id: a.run.inputId, executor: 'worker', run_id: runId, work_item_id: a.workItemId,
      status: 'accepted', native_message_id: 'om_native_first', reason: null, created_at: expect.any(Date), updated_at: expect.any(Date) }]);
    expect(await repos.workerRuns.inputs(runId)).toEqual([expect.objectContaining({ execution_id: a.run.inputId, status: 'received', native_message_id: 'om_native_first' })]);
  });

  it('受管业务 Skill 被宿主接纳后：领取记录转为已接纳并带原生消息 ID，仍是原运行', async () => {
    const b = await acceptedSkill();
    await admission(pausableLaunch().launch).admit(b.workItemId);
    expect(await admission(async () => ({ outcome: 'accepted', nativeMessageId: 'om_native_skill' })).launch(b.run.runId)).toEqual({ outcome: 'accepted', nativeMessageId: 'om_native_skill' });
    expect(await rows('select id, run_id, work_item_id, status, native_message_id, reason from pa24.run_launch')).toEqual([
      { id: b.run.runId, run_id: b.run.runId, work_item_id: b.workItemId, status: 'accepted', native_message_id: 'om_native_skill', reason: null }]);
    expect(await rows('select id, status from pa24.skill_run')).toEqual([{ id: b.run.runId, status: 'running' }]);
  });

  it.each([
    ['宿主明确未接纳', { outcome: 'rejected', reason: '父会话已结束，宿主未接纳输入' }, 'rejected'],
    ['启动调用后结果不明', { outcome: 'unknown', reason: '等待宿主回执时连接中断' }, 'unknown'],
    ['启动接口抛出异常、无从判断宿主是否收到', new Error('启动通道关闭'), 'unknown'],
  ])('%s：领取记录与首条输入都如实记下，不写成已接纳', async (_what, reply, status) => {
    const a = await acceptedWorker();
    const { runId } = (await admission(pausableLaunch().launch).admit(a.workItemId)).run;
    const answered = reply instanceof Error ? (async () => { throw reply; }) : (async () => reply);
    const result = await admission(answered).launch(a.run.inputId);
    const reason = reply instanceof Error ? reply.message : reply.reason;
    expect(result).toEqual({ outcome: status, reason });
    expect(await rows('select status, native_message_id, reason from pa24.run_launch')).toEqual([{ status, native_message_id: null, reason }]);
    expect(await repos.workerRuns.inputs(runId)).toEqual([expect.objectContaining({ execution_id: a.run.inputId, status, native_message_id: null })]);
  });
});

// Acceptance 2 of #348, the scheduling half: A is not held back by B's failure, and only B is added on retry.
describe('B 中途失败不影响 A 的调度', () => {
  it('B 写到一半失败后 A 照常领取并启动 1 次；单独重试只补 B，B 的宿主启动调用随后为 1', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const ids = await dispatched(router(), ownerMessage);
    const skill = await managedSkill(db);
    const a = await router().accept(roleAcceptance(ownerMessage, ids, 'A'));
    const paused = pausableLaunch(); paused.release();
    const runs = admission(paused.launch);
    const stale = { ...skill, entry: { ...skill.entry, revision: skill.entry.revision - 1 } };
    await expect(router().accept(skillAcceptance(ownerMessage, ids, 'B', stale))).rejects.toThrow(/Skill 状态或版本已改变/);

    // B's records are absent, so nothing of B can reach the host; A is on its own.
    expect((await rows('select id from pa24.run_launch')).map(row => row.id)).toEqual([]);
    expect(await runs.admit(a.workItemId)).toMatchObject({ admitted: true });
    expect(await runs.launch(a.run.inputId)).toMatchObject({ outcome: 'accepted' });
    expect(paused.hostCalls.map(call => [call.executor, call.workItemId])).toEqual([['worker', a.workItemId]]);

    const b = await router().accept(skillAcceptance(ownerMessage, ids, 'B', skill));
    expect(await runs.admit(b.workItemId)).toMatchObject({ admitted: true });
    expect(await runs.launch(b.run.runId)).toMatchObject({ outcome: 'accepted' });
    expect(paused.hostCalls.map(call => [call.executor, call.workItemId])).toEqual([['worker', a.workItemId], ['skill', b.workItemId]]);
  });
});

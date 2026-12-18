import { afterEach, beforeEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { ModelBudgets } from '../../lib/model-budgets.js';
import { DEFAULT_BUDGET } from '../../lib/model-budget.js';
import { blockRun, clearRunBlock } from '../../lib/run-control.js';
import { admitClockSkill } from '../helpers/clock-skill.mjs';

let path, db, repos, run, owner, session, events, permit, command, sends, original;
const config = { ...DEFAULT_BUDGET, maxRequests: 1 };
const request = step => ({ turn: 1, step, route: { provider: 'fixture', model: 'fixture' } });
const gate = step => repos.modelBudget.gate(owner, config, 'Asia/Shanghai', request(step));
const receipt = () => repos.modelBudget.release(permit.id);
const control = () => ({ id: randomUUID(), role: 'user', source: { kind: 'user', rpcId: 'pa24-budget:' + permit.id },
  content: [{ type: 'text', text: '[24PA budget wake: ' + permit.id + ']' }] });
const splice = (inserted, removedCount = 0, outcome) => ({ type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount, inserted, outcome } });
const host = {
  sessions: { get: () => undefined },
  get: key => key === 'sessionPersistence' ? { open: async () => ({
    header: { id: session.id, ...session.header }, inheritedEventCount: 0,
    read: async () => ({ events: structuredClone(events) }), close: async () => {},
  }) } : null,
  sessionController: { prompt: async input => { sends.push(input); return { accepted: true }; } },
};
function service() {
  return new ModelBudgets({ executions: { run: work => work() }, host: () => host, detached: fn => fn(), activate() {},
    context: () => ({ path, repos, config, binding: 'fixture', timeZone: 'Asia/Shanghai', maxWorkers: 1 }) });
}
async function open() {
  db = new SqliteDb(join(path, 'ledger.db'));
  await db.migrate({ workspaceId: 'test', workspacePath: path, ownerOpenId: 'fixture' });
  repos = createRepos(db);
}
async function restart() {
  await db.close(); await open(); await service().recover();
  await service().poll();
}
beforeEach(async () => {
  path = await mkdtemp(join(tmpdir(), 'pa24-plan-budget-'));
  await open();
  run = await admitClockSkill(repos, path);
  await repos.skillRuns.transition(run.id, 'running', '执行中');
  await repos.runControls.change(run.id, state => { state.executionMs = 500; });
  owner = { kind: 'skill', runId: run.id, sessionId: run.session_id, workId: run.work_item_id };
  original = { id: randomUUID(), role: 'user', source: { kind: 'user', rpcId: run.request_id }, content: [{ type: 'text', text: '只办一次' }] };
  await repos.skillRuns.input(run.id, original, true, run.session_id);
  sends = [];
  events = [splice([original]), { type: 'turn/start', data: { turn: 1 } }, splice([], 1),
    { type: 'step/start', data: { turn: 1, step: 1 } }, { type: 'user/message', data: original },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'blocked' } } }];
  session = { id: run.session_id, header: { cwd: path }, ownEvents: () => events };
  expect(await gate(1)).toMatchObject({ allowed: true });
  expect(await gate(2)).toMatchObject({ allowed: false });
  command = { ...owner, id: randomUUID(), hash: randomUUID() };
  permit = await repos.modelBudget.grant(command);
});
afterEach(async () => { await db.close(); await rm(path, { recursive: true, force: true }); });

it('同一次许可只可领取一次，重启前尚未提交的许可只允许本人沿原编号重试', async () => {
  const claim = () => repos.modelBudget.claimWake(permit, [], 1);
  expect((await Promise.all([claim(), claim()])).sort()).toEqual([false, true]);
  expect(await repos.runControls.claimRecovery(run.id, original, 1)).toBe(false);
  await restart();
  expect(await receipt()).toMatchObject({ status: 'ready', record: { wakeFailure: 'not-sent' } });
  expect(sends).toHaveLength(0);
  await repos.modelBudget.grant(command);
  await Promise.all([service().poll(), service().poll()]);
  expect(sends).toHaveLength(1);
  expect(await claim()).toBe(false);
  const wake = control();
  await service().inputs(run.id, session, [wake]);
  expect(await claim()).toBe(false);
  expect(await gate(2)).toMatchObject({ allowed: true });
  expect(await gate(3)).toMatchObject({ allowed: false });
  await restart();
  expect(await receipt()).toMatchObject({ status: 'used', native_message_id: wake.id });
  expect((await repos.runControls.get(run.id)).state).toMatchObject({ executionMs: 500, blocks: [{ kind: 'budget' }] });
  expect(await repos.modelBudget.requests()).toHaveLength(2);
  expect(sends).toHaveLength(1);
});

it.each(['未记接纳', '已记接纳', '已采用输入', '输入已取消'])('重启核对宿主输入与模型消费，不重发、不占用并发名额（%s）', async phase => {
  await service().poll();
  const wake = control();
  events.push(splice([wake]));
  if (phase === '已记接纳') await service().inputs(run.id, session, [wake]);
  if (phase === '已采用输入') events.push({ type: 'turn/start', data: { turn: 2 } }, splice([], 1),
    { type: 'step/start', data: { turn: 2, step: 1 } }, { type: 'user/message', data: wake });
  if (phase === '输入已取消') events.push(splice([], 1, 'canceled'));
  await restart(); await restart();
  expect(await receipt()).toMatchObject({ status: 'ready', native_message_id: wake.id, record: { wake: 'sent', wakeFailure: 'accepted',
    error: expect.stringContaining(['已采用输入', '输入已取消'].includes(phase) ? phase : '尚无采用记录') } });
  expect((await repos.skillRuns.get(run.id)).status).toBe('needs_reconciliation');
  await repos.modelBudget.grant(command); await service().poll();
  await expect(gate(2)).rejects.toThrow(/待核对/);
  expect(await repos.modelBudget.requests()).toHaveLength(1);
  expect(sends).toHaveLength(1);
  const other = await admitClockSkill(repos, path);
  expect(await repos.skillRuns.claimLaunch(other.id, '其他运行', 1)).toBe(true);
});

it.each(['无回执', '错误来源', '消息号冲突', '父会话改变', '工作区改变', '不同原生消息'])('提交后缺少唯一可靠的接纳证据，保留未知且不重复唤醒（%s）', async phase => {
  await service().poll();
  const wake = control();
  if (phase === '错误来源') wake.source.kind = 'agent-message';
  if (phase === '消息号冲突') await repos.modelBudget.acceptedWake(permit.id, control());
  if (phase === '父会话改变') session.header.parentSession = 'other';
  if (phase === '工作区改变') session.header.cwd = '/other';
  if (phase === '不同原生消息') events.push(splice([control()]));
  if (phase !== '无回执') events.push(splice([wake]));
  await restart();
  expect(await receipt()).toMatchObject({ status: 'ready', record: { wakeFailure: 'unknown' } });
  expect((await repos.skillRuns.get(run.id)).status).toBe('needs_reconciliation');
  expect(sends).toHaveLength(1);
});

it('已准备的主人补充优先占用本次许可，普通唤醒与原输入不能重复领取', async () => {
  const id = randomUUID(), content = [{ type: 'text', text: '原补充' }];
  await repos.runControls.prepareResume({ runId: run.id, requestId: id, hash: 'resume', message: { content }, change() {} });
  expect(await repos.modelBudget.claimWake(permit, [], 1)).toBe(false);
  expect(await repos.runControls.claimResume(id, 1)).toBe(true);
  const message = { id: randomUUID(), source: { kind: 'user', rpcId: id }, content };
  events.push(splice([message]));
  expect(await repos.runControls.submitted(id, message.id)).toBe(true);
  expect(await repos.modelBudget.claimWake(permit, [], 1)).toBe(false);
  expect(await repos.runControls.claimRecovery(run.id, original, 1)).toBe(false);
  await restart();
  expect(await receipt()).toMatchObject({ native_message_id: message.id, record: { wakeFailure: 'accepted' } });
  expect(sends).toHaveLength(0);
});

it('领取后出现停止、授权阻断或时限耗尽，提交前须重验，已停止的运行不会复活', async () => {
  expect(await repos.modelBudget.claimWake(permit, [], 1)).toBe(true);
  await repos.runControls.change(run.id, state => blockRun(state, { key: 'auth', kind: 'authorization', reason: '账号变更' }));
  await expect(repos.modelBudget.beginWake(permit.id)).rejects.toThrow(/阻断/);
  await repos.runControls.change(run.id, state => { clearRunBlock(state, 'auth'); state.executionMs = state.limitMs; });
  await expect(repos.modelBudget.beginWake(permit.id)).rejects.toThrow(/阻断/);
  await repos.skillRuns.transition(run.id, 'stopped', '本人停止');
  await restart();
  expect((await repos.skillRuns.get(run.id)).status).toBe('stopped');
  expect(sends).toHaveLength(0);
});

it('原输入恢复与普通唤醒互斥，宿主接纳控制消息不等同采用原输入', async () => {
  events.splice(3, 2);
  const claim = () => repos.runControls.claimRecovery(run.id, original, 1);
  expect((await Promise.all([claim(), claim()])).sort()).toEqual([false, true]);
  expect(await repos.modelBudget.claimWake(permit, [original], 1)).toBe(false);
  const wake = { id: randomUUID(), role: 'user', source: { kind: 'user', rpcId: 'pa24-recovery:' + run.id + ':' + original.id },
    content: [{ type: 'text', text: '[24PA recover input: ' + original.id + ']' }] };
  events.push(splice([wake]));
  expect(await service().inputs(run.id, session, [wake])).toEqual([wake]);
  expect(await receipt()).toMatchObject({ status: 'ready', native_message_id: wake.id, record: { wake: 'sent' } });
  await restart();
  expect(await receipt()).toMatchObject({ status: 'ready', record: { wakeFailure: 'accepted', error: expect.stringContaining('尚无采用记录') } });
  expect((await repos.runControls.get(run.id)).state.terminal.status).toBe('needs_reconciliation');
  expect(sends).toHaveLength(0);
});

it('迟到的旧检查和未提交结论不能覆盖已经发出的唤醒，另一编号不能新增同范围许可', async () => {
  await service().poll();
  await repos.modelBudget.wakeError(permit.id, '已失效的检查', 'not-sent', { wake: undefined });
  await expect(repos.modelBudget.grant({ ...command, id: randomUUID() })).rejects.toThrow(/尚未消费|等待范围/);
  const wake = control();
  await service().inputs(run.id, session, [wake]);
  await repos.modelBudget.wakeError(permit.id, '已失效的拒绝', 'rejected');
  expect((await receipt()).record.error).toBeUndefined();
  await expect(service().inputs(run.id, session, [control()])).rejects.toThrow(/身份冲突/);
  expect(await gate(2)).toMatchObject({ allowed: true });
  expect(await service().inputs(run.id, session, [wake])).toEqual([]);
  expect(await repos.modelBudget.releases()).toHaveLength(1);
});

it.each(['新放行', '旧快照'])('上次放行唤醒已用，子任务新通知只采用一次（%s）', async phase => {
  const notice = text => ({ id: randomUUID(), role: 'user', content: [{ type: 'text', text }],
    source: { kind: 'subagent-settled', senderSessionId: 'child', form: 'notice' } });
  const first = notice('子任务预算等待'), second = notice('子任务已完成');
  await repos.skillRuns.input(run.id, first, true, session.id);
  await service().poll();
  const old = control();
  events.push(splice([old]));
  expect(await service().inputs(run.id, session, [old])).toEqual([first]);
  events.push({ type: 'turn/start', data: { turn: 2 } }, splice([], 1), { type: 'step/start', data: { turn: 2, step: 1 } },
    { type: 'user/message', data: first }, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } });
  expect(await gate(2)).toMatchObject({ allowed: true });
  expect(await gate(3)).toMatchObject({ allowed: false });
  await repos.skillRuns.input(run.id, second, true, session.id);
  await restart();
  permit = await repos.modelBudget.grant({ ...command, id: randomUUID() });
  if (phase === '旧快照') {
    expect(await repos.modelBudget.claimWake(permit, [old, second], 1)).toBe(true);
    expect(await repos.modelBudget.beginWake(permit.id)).toBe(true);
  } else {
    await service().poll();
    expect((await receipt()).record.originals).toEqual([second]);
  }
  const next = control();
  events.push(splice([next]));
  expect(await service().inputs(run.id, session, [next])).toEqual([second]);
  expect(await gate(3)).toMatchObject({ allowed: true });
  expect(await gate(4)).toMatchObject({ allowed: false });
  expect(await repos.modelBudget.requests()).toHaveLength(3);
});

it.each(['编号', '来源', '正文'])('旧快照里%s不同的输入不能被当成用过的放行指令丢弃', async field => {
  await service().poll();
  const old = control();
  await service().inputs(run.id, session, [old]);
  expect(await gate(2)).toMatchObject({ allowed: true });
  expect(await gate(3)).toMatchObject({ allowed: false });
  permit = await repos.modelBudget.grant({ ...command, id: randomUUID() });
  const message = structuredClone(old);
  if (field === '编号') message.id = randomUUID();
  if (field === '来源') message.source.rpcId = randomUUID();
  if (field === '正文') message.content[0].text = '请保留这条补充';
  expect(await repos.modelBudget.claimWake(permit, [message], 1)).toBe(true);
  expect(await repos.modelBudget.beginWake(permit.id)).toBe(true);
  expect(await service().inputs(run.id, session, [control()])).toEqual([message]);
});

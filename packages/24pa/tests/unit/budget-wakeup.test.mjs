import { beforeEach, afterEach, it, expect } from 'vitest';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { admitClockSkill } from '../helpers/clock-skill.mjs';
import { DEFAULT_BUDGET } from '../../lib/model-budget.js';
import { ModelBudgets } from '../../lib/model-budgets.js';
import { SkillRuns } from '../../lib/skill-runs.js';
import { beginRunAttempt, blockRun, clearRunBlock, recordRunStep } from '../../lib/run-control.js';

let path, db, repos, run, runs, budget, root, child, wakes, rejectWake, host, permission;
const grant = agent => repos.modelBudget.grant({ id: randomUUID(), hash: randomUUID(),
  runId: run.id, workId: run.work_item_id, sessionId: agent.id });

function agent(id, parentSession) {
  const events = [], listeners = new Map();
  const scope = { skills: { registerProvider() {} }, tools: { restrict() {}, guard(check) { listeners.set('guard', check); } },
    on: (name, callback) => listeners.set(name, callback) };
  return { id, listeners, events, status: parentSession ? 'running' : 'idle',
    session: { id, header: { cwd: path, origin: parentSession ? 'subagent' : 'local', parentSession }, ownEvents: () => events },
    inbox: { nextTurn: [], nextStep: [] }, ctx: { plugin: plugin => ({ await: () => plugin.apply(scope) }) } };
}

beforeEach(async () => {
  path = await realpath(await mkdtemp(join(tmpdir(), 'pa24-wakeup-')));
  db = new SqliteDb(join(path, 'ledger.db')); await db.migrate(); repos = createRepos(db);
  run = await admitClockSkill(repos, path, ['bash']);
  await repos.skillRuns.transition(run.id, 'running', '执行中');
  await repos.runControls.change(run.id, state => beginRunAttempt(state));
  root = agent(run.session_id); child = agent(randomUUID(), root.id);
  const agents = new Map([[root.id, root], [child.id, child]]);
  wakes = []; rejectWake = false; permission = 'allowed';
  const services = { agents, sessionQuery: { observeSession: async () => ({
    projections: { values: { subagentCatalog: [{ id: child.id }] } }, [Symbol.dispose]() {},
  }) } };
  host = { sessions: { get: id => agents.get(id)?.session, flush: async () => true },
    get: name => services[name], subagents: { rootOf: () => root, listDescendants: async () => [] },
    sessionController: { resolveAgent: async () => ({ agent: root }), prompt: async input => {
      wakes.push(input);
      if (rejectWake === 'unknown') throw Object.assign(new Error('lost response'), { code: 'session/agent-busy' });
      if (rejectWake) throw Object.assign(new Error('prompt rejected'), { isDSHRemoteError: true, code: 'session/agent-busy' });
      root.events.push({ type: 'agent/inbox/spliced', data: { inserted: [{ id: randomUUID(), role: 'user', content: input.content, source: { kind: 'user', rpcId: input.requestId } }] } });
      return { accepted: true };
    } } };
  const config = { ...DEFAULT_BUDGET, maxRequests: 0 };
  budget = new ModelBudgets({ executions: { run: work => work() }, host: () => host, activate: id => runs.activateBudget(id), detached: fn => fn(),
    resumeInput: (id, session) => runs.resumeBudgetInput(id, session),
    context: () => ({ repos, path, binding: 'binding', config, timeZone: 'Asia/Shanghai', maxWorkers: 8 }) });
  runs = new SkillRuns({ host, budget, context: () => ({ binding: 'binding', cwd: path, repos }), packages: {},
    permissionHash: () => permission, detached: fn => fn(), lease: fn => fn(), control: fn => fn() });
  await runs.attach(root);
});
afterEach(async () => { runs?.dispose(); await db.close(); await rm(path, { recursive: true, force: true }); });

async function releaseBoth(supplement) {
  await runs.attach(child);
  if (supplement) await runs.waitForInput(run, '请补充主题');
  for (const agent of [root, child]) expect(await budget.check(run.id, agent.session)).toBe(false);
  if (supplement) await runs.resume({ runId: run.id, requestId: randomUUID(), confirm: true, instruction: '会议主题', workspaceBinding: 'binding' });
  expect(await repos.modelBudget.claimWake(await grant(child), [], 8)).toBe(true);
  const step = { turn: 2, step: 1 };
  child.events.push({ type: 'turn/start', data: { turn: 2 }, time: Date.now() }, { type: 'step/start', data: step, time: Date.now() });
  await child.listeners.get('agent/request')({ agent: child, ...step }, async () => ({ provider: 'test', model: 'test' }));
  const permit = await grant(root);
  expect((await repos.skillRuns.get(run.id)).status).toBe('waiting');
  expect((await repos.runControls.get(run.id)).state.blocks).toEqual([]);
  return permit;
}

it.each([false, true])('主会话获准尚未唤醒，子工具收尾一次，再唤醒原输入（有补充=%s）', async supplement => {
  const permit = await releaseBoth(supplement);
  const call = { agent: child, name: 'bash', arguments: {}, callId: 'once', signal: new AbortController().signal };
  expect(child.listeners.get('guard')(call)).toBeUndefined();
  let count = 0;
  const execute = () => child.listeners.get('tools/execute')(call, async () => {
    count++;
    await budget.poll();
    expect(wakes).toHaveLength(0);
    return { content: [] };
  });
  await expect(repos.skillRuns.beginCall(run.id, 'root', 'bash', {}, root.id)).rejects.toThrow(/等待/);
  await expect(repos.skillRuns.beginCall(run.id, 'other', 'bash', {}, randomUUID())).rejects.toThrow(/等待/);
  await execute();
  const pending = await repos.modelBudget.release(permit.id);
  expect(pending.status).toBe('ready');
  expect(pending.record.error).toBeUndefined();
  expect((await repos.skillRuns.get(run.id)).status).toBe('waiting');
  await expect(execute()).rejects.toThrow(/不能重复/);
  expect(count).toBe(1);
  expect(await repos.skillRuns.calls(run.id)).toMatchObject([{ session_id: child.id, status: 'returned' }]);
  await repos.runControls.change(run.id, state => blockRun(state, { key: 'auth', kind: 'authorization', reason: '等待授权' }));
  await expect(repos.skillRuns.beginCall(run.id, 'blocked', 'bash', {}, child.id)).rejects.toThrow(/等待/);
  await repos.runControls.change(run.id, state => {
    clearRunBlock(state, 'auth');
    recordRunStep(state, child.id + ':2:1', 'end', Date.now());
  });
  await expect(repos.skillRuns.beginCall(run.id, 'late', 'bash', {}, child.id)).rejects.toThrow(/等待/);
  await budget.poll();
  const request = { turn: 3, step: 1, route: { provider: 'test', model: 'test' } };
  expect(wakes.map(wake => wake.sessionId)).toEqual([root.id]);
  expect((await repos.skillRuns.get(run.id)).status).toBe('running');
  expect(await budget.check(run.id, root.session, request)).toBe(true);
  await expect(budget.check(run.id, root.session, request)).rejects.toThrow();
  await budget.poll();
  expect(wakes).toHaveLength(1);
});

it.each([false, true])('宿主明确拒绝主唤醒，子工具仍能收尾，不自动重试主许可（有补充=%s）', async supplement => {
  const permit = await releaseBoth(supplement);
  rejectWake = true;
  await budget.poll();
  expect((await repos.modelBudget.release(permit.id)).record.wakeFailure).toBe('rejected');
  expect(await budget.check(run.id, root.session)).toBe(false);
  await repos.skillRuns.beginCall(run.id, 'finish', 'bash', {}, child.id);
  await repos.skillRuns.finishCall(run.id, 'finish', {}, 'returned', child.id);
  await budget.poll();
  expect(wakes).toHaveLength(1);
  expect((await repos.modelBudget.release(permit.id)).status).toBe('ready');
  if (supplement) {
    const [saved] = await repos.runControls.resumes(run.id);
    expect(saved.status).toBe('prepared');
    expect(await repos.runControls.claimResume(saved.request_id)).toBe(false);
  }
  rejectWake = false;
  await repos.modelBudget.grant({ id: permit.id, hash: permit.request_hash, runId: run.id, workId: run.work_item_id, sessionId: root.id });
  await budget.poll();
  expect(wakes).toHaveLength(2);
  expect(wakes[1].requestId).toBe(wakes[0].requestId);
});

it.each([false, true])('接纳结果未知时不凭同名错误放行或重发（有补充=%s）', async supplement => {
  await releaseBoth(supplement);
  rejectWake = 'unknown';
  await budget.poll();
  await budget.poll();
  expect(wakes).toHaveLength(1);
  expect((await repos.skillRuns.get(run.id)).status).toBe('needs_reconciliation');
  await expect(repos.skillRuns.beginCall(run.id, 'late', 'bash', {}, child.id)).rejects.toThrow(/等待核对/);
});

it.each(['running', 'unknown'])('唤醒认领时再次核对并发写入的子工具回执 %s', async status => {
  const permit = await releaseBoth(true);
  const [saved] = await repos.runControls.resumes(run.id);
  await repos.skillRuns.beginCall(run.id, 'race', 'bash', {}, child.id);
  if (status === 'unknown') await repos.skillRuns.finishCall(run.id, 'race', {}, 'unknown', child.id);
  expect(await repos.modelBudget.claimWake(permit, [], 8)).toBe(false);
  expect(await repos.runControls.claimResume(saved.request_id, 8)).toBe(false);
  expect(await repos.runControls.claimRecovery(run.id, { id: 'original' }, 8)).toBe(false);
  expect((await repos.modelBudget.release(permit.id)).record.wake).toBeUndefined();
  expect((await repos.skillRuns.get(run.id)).status).toBe('waiting');
});

it('补充落盘即恢复授权，未经主人重新检查仍不提交', async () => {
  permission = 'blocked';
  await runs.waitForInput(run, '请补充会议主题');
  host.sessions.flush = async () => {
    if ((await repos.runControls.resumes(run.id)).some(row => row.status === 'prepared')) permission = 'allowed';
    return true;
  };
  const held = await runs.resume({ runId: run.id, requestId: randomUUID(), confirm: true, instruction: '会议主题：项目验收', workspaceBinding: 'binding' });
  expect(held.run.status).toBe('waiting');
  expect(held.execution.blocks.map(block => block.kind)).toEqual(['authorization']);
  expect((await repos.runControls.resumes(run.id)).map(row => row.status)).toEqual(['prepared']);
  expect(wakes).toHaveLength(0);
  permission = 'allowed';
  await runs.poll();
  expect(wakes).toHaveLength(0);
  expect((await repos.skillRuns.get(run.id)).status).toBe('waiting');
  expect((await repos.runControls.get(run.id)).state.blocks.map(block => block.key)).toEqual(['current-authorization']);
  await runs.resume({ op: 'recheck', runId: run.id, requestId: randomUUID(), confirm: true, workspaceBinding: 'binding' });
  expect(wakes).toHaveLength(1);
  expect((await repos.runControls.resumes(run.id)).map(row => row.status)).toEqual(['submitted']);
});

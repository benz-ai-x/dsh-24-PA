import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { WorkRouter } from '../../lib/work-router.js';
import { SkillRuns } from '../../lib/skill-runs.js';
import { runMarker } from '../../lib/skill-run-host.js';
import { dispatchedResult } from '../../lib/work-completion.js';
import { loadSuperagentSamples } from '../helpers/superagent-samples.mjs';
import { LEDGER, admitting, dispatched, managedSkill, skillAcceptance } from '../helpers/superagent-dispatch.mjs';

// How a managed business Skill run the isolated message entry accepted reports its end (#350). The run module
// settles the run and its work item from the native evidence; telling the owner is the entry's business, and
// the owner's fixed result target is on the work item.

let root, db, repos, runs, resultDelivery;
const rows = (sql, values = []) => db.query(sql, values).then(result => result.rows);
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-skill-settlement-'));
  db = new SqliteDb(join(root, 'pa24.db')); await db.migrate(LEDGER);
  repos = createRepos(db);
  resultDelivery = vi.fn(async () => {});
});
afterEach(async () => { await db?.close(); await rm(root, { recursive: true, force: true }); });

/** The run as the host has it once its first turn ended with a reply: the input the run owns, taken by a completed turn. */
function endedSession(run, output, reason = { kind: 'completed' }) {
  const message = { id: 'native-1', role: 'user', source: { kind: 'agent-message', senderSessionId: run.source_session_id },
    content: [{ type: 'text', text: runMarker(run) }, { type: 'text', text: '执行一次交办运行' }] };
  const events = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', data: message },
    { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: output }] } } },
    { type: 'turn/end', data: { turn: 1, reason } },
  ];
  const session = { id: run.session_id, header: { cwd: run.workspace_path, parentSession: run.source_session_id }, ownEvents: () => events };
  return { session, message };
}

/** A managed business Skill run accepted for item B of the sample message, started, with its first input taken. */
async function acceptedRun(output = '今天到期的待办有两项。', reason) {
  const { ownerMessage } = await loadSuperagentSamples();
  const router = new WorkRouter({ db, repos, verify: admitting() });
  const ids = await dispatched(router, ownerMessage);
  const skill = await managedSkill(db);
  const accepted = await router.accept(skillAcceptance(ownerMessage, ids, 'B', skill));
  const run = await repos.skillRuns.claimLaunch(accepted.run.runId, '正在提交原生运行', 2).then(() => repos.skillRuns.get(accepted.run.runId));
  const ended = endedSession(run, output, reason);
  const host = { sessions: { get: () => ended.session, flush: async () => true }, subagents: { listDescendants: async () => [] }, get: () => null };
  runs = new SkillRuns({ host, context: () => ({ binding: 'binding', cwd: LEDGER.workspacePath, repos }), packages: {},
    sourceSession: async () => ownerMessage.entry.accessSessionId, tools: async () => [], permissionHash: () => 'policy-sample-1', checkBusiness() {}, checkTemplate() {},
    startBusiness: async () => 'native-1', template: async () => '', lease: work => work(), control: work => work(), detached: work => work(), resultDelivery });
  // The native evidence is the host's to read; here it is the ended session above, read once.
  runs.native.observe = async () => ({ pending: false, root: ended.session, histories: [ended.session] });
  runs.native.flush = async () => {};
  await repos.skillRuns.input(run.id, ended.message, true, run.session_id);
  return { run, workItemId: accepted.workItemId };
}

describe('经分派接纳的 Skill 运行结束之后', () => {
  it('运行完成：运行和交办按原生证据结算，结果交给结果投递一次——运行、结论、答复原文和同一事务；之后的轮询不再交', async () => {
    const { run, workItemId } = await acceptedRun();
    await runs.poll();
    expect(await repos.skillRuns.get(run.id)).toMatchObject({ id: run.id, status: 'completed', result: '今天到期的待办有两项。' });
    expect(await repos.workItems.get(workItemId)).toMatchObject({ status: 'completed', result: '今天到期的待办有两项。' });
    expect(resultDelivery).toHaveBeenCalledTimes(1);
    expect(resultDelivery.mock.calls[0]).toEqual([expect.objectContaining({ id: run.id, work_item_id: workItemId }), 'completed', '今天到期的待办有两项。', expect.anything()]);
    // Settled once: the next polls have nothing to settle and tell the owner nothing again.
    await runs.poll(); await runs.poll();
    expect(resultDelivery).toHaveBeenCalledTimes(1);
  });

  it('执行回合以错误结束：按失败结算，结果投递收到的是未完成、已答的部分和失败原因', async () => {
    const { run } = await acceptedRun('只列出了一部分。', { kind: 'error', error: { message: '平台读取失败' } });
    await runs.poll();
    expect(await repos.skillRuns.get(run.id)).toMatchObject({ status: 'failed', progress: '执行未完成：平台读取失败' });
    // The partial reply, and why it failed.
    expect(resultDelivery.mock.calls.map(call => call.slice(1, 3))).toEqual([['failed', '只列出了一部分。\n执行未完成：平台读取失败']]);
  });
});

describe('经分派接纳的交办结束时发给主人的那条消息', () => {
  const dispatchedItem = { id: 'pa24-work-skill-a', title: '到期待办', decision_id: 'decision-a', origin: 'feishu', delivery: 'feishu:ou_owner', delivery_target: null };
  it('交给主人的结果与 Worker 的结果同一措辞，发到交办固定的目标，每次运行一把投递键；主人答复为空时没有话可说，不发', () => {
    expect(dispatchedResult(dispatchedItem, { failed: false, output: '今天到期的待办有两项。', key: 'workitem:pa24-work-skill-a:result:run:r1' }))
      .toEqual({ dedupKey: 'workitem:pa24-work-skill-a:result:run:r1', channel: 'feishu', target: 'ou_owner', kind: 'text', content: { text: '「到期待办」已完成：\n今天到期的待办有两项。' } });
    expect(dispatchedResult(dispatchedItem, { failed: true, output: '只列出了一部分。', key: 'workitem:pa24-work-skill-a:result:run:r1' }))
      .toMatchObject({ content: { text: '「到期待办」未完成：\n只列出了一部分。' } });
    expect(dispatchedResult(dispatchedItem, { failed: false, output: '', key: 'k' })).toBeNull();
  });
  it('不是经入口接纳的交办（手工运行、计划运行）：没有要发的消息，结果留在运行记录里', () => {
    expect(dispatchedResult({ ...dispatchedItem, decision_id: null, origin: 'local', delivery: 'local:session' }, { failed: false, output: '结果', key: 'k' })).toBeNull();
  });
});

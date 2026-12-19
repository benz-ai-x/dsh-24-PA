import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRepos } from '../../lib/repo.js';
import { SqliteDb } from '../../lib/sqlite.js';
import { TaskPlanAccess, planAuthorizationFingerprint, taskPlanFingerprint } from '../../lib/task-plan-access.js';
import { TaskPlanEngine } from '../../lib/task-plan-engine.js';
import { taskPlanDraft } from '../../lib/task-plan.js';
import { skillContract } from '../../lib/skill-package.js';
import { readLedgerObject } from '../../lib/ontology-records.js';
import { readObject } from '../../lib/ontology.js';
import { planEvidence } from '../../lib/plan-occurrence-evidence.js';
import { planResultBusiness } from '../../lib/plan-results.js';
import { LEDGER, managedSkill } from '../helpers/superagent-dispatch.mjs';

let dir, db, repos, engine, prepared, plan, access, binding;
const session = 'fixed-entry';
const request = () => ({ requestId: randomUUID(), requestHash: randomUUID() });
const read = (kind, id) => readObject(LEDGER.workspaceId, { kind, id, workspaceId: LEDGER.workspaceId },
  ref => readLedgerObject({ db, repos, legacy: () => { throw Error('定时任务不要求主人原话'); } }, ref));
const links = (view, kind) => view.relations.filter(r => r.target.kind === kind).map(r => r.target.id);
const events = async () => (await repos.planTriggers.list(plan.id)).rows;
const reminder = (p = plan, at = Date.now() - 500) => ({ schedule_id: p.schedule_id, occurrence_at: new Date(at).toISOString(),
  reminder_prompt: `[24PA计划 ${p.id}] private-input\n24PA计划操作：${p.schedule_generation}` });
const message = (...items) => ({ id: randomUUID(), source: { kind: 'schedule' },
  content: [{ type: 'text', text: '[SCHEDULE REMINDER BATCH]\nreminders_json: ' + JSON.stringify(items) }] });
async function open() {
  db = new SqliteDb(join(dir, 'ledger.db')); await db.migrate(LEDGER);
  repos = createRepos(db); binding = randomUUID();
  engine = new TaskPlanEngine({ context: () => ({ binding, repos, sessionId: session, cwd: LEDGER.workspacePath }),
    access, permissionHash: () => 'policy', skills: { preparePlan: async () => prepared } });
}
async function enabled(channel = 'feishu') {
  const { title, kind, configuration, scheduleSpec } = taskPlanDraft({ title: '核对计划', timing: { type: 'daily' },
    skillId: prepared.skill.id, delivery: { channel } }, 'Pacific/Honolulu');
  const saved = await repos.taskPlans.save({ ...request(), title, kind, scheduleSpec, configuration, skill: prepared.skill.name, sessionId: session });
  const auth = await access.authorize(configuration, prepared.skill, null);
  const authorized = await repos.taskPlans.authorize({ ...request(), id: saved.id, expectedRevision: saved.revision,
    authorization: { ...auth, checkedAt: '2026-09-01T00:00:00.000Z' } });
  await repos.taskPlans.chooseEnabled({ ...request(), id: saved.id, expectedRevision: authorized.revision, enabled: true });
  await db.query("update pa24.digest_plan set status = 'active', schedule_id = $1, schedule_generation = $2 where id = $3", [randomUUID(), randomUUID(), saved.id]);
  return repos.taskPlans.get(saved.id);
}
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'plan-evidence-'));
  access = new TaskPlanAccess({ owner: async channel => ({ channel, identityKey: 'hidden-identity', connectionHash: 'private-connection',
    target: 'private-owner', ...(channel === 'weixin' ? { accountId: 'account', ownerId: 'private-owner', generation: 'gen', sessionId: 'wx' } : {}) }) });
  await open();
  const { entry, version } = await managedSkill(db, { actions: [], content: 'private-package' });
  const contract = skillContract(version.definition), pkg = version.package_data;
  prepared = { skill_id: entry.id, version_id: version.id, expectedRevision: entry.revision,
    source_session_id: session, mode: 'business', workspace_path: LEDGER.workspacePath,
    skill: { id: 'managed:' + entry.id, name: entry.name, versionId: version.id, packageHash: pkg.hash,
      tools: ['pa24_run'], contract, resources: pkg.files.map(f => f.path) },
    snapshot: { name: entry.name, definition: version.definition, package: pkg, parameters: {}, tools: ['pa24_run'], contract } };
  plan = await enabled();
});
afterEach(async () => {
  vi.useRealTimers(); await db.close(); await rm(dir, { recursive: true, force: true });
});

it('两份原生消息、同批两条计划及跨日重投只按各自原窗口接纳，业务与投递分别核对', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const other = await enabled('none'), input = message(reminder(), reminder(other));
  await Promise.all([engine.consume([input], session), engine.consume([{ ...input, id: randomUUID() }], session)]);
  const [trigger] = await events(), [second] = (await repos.planTriggers.list(other.id)).rows;
  expect((await events()).length).toBe(1); expect(second.run_id).not.toBe(trigger.run_id);
  const proof = await planEvidence(repos, trigger);
  expect(proof).toMatchObject({ decision: 'accepted', reasonCode: 'preauthorized', status: 'queued', missing: [],
    planRevision: plan.revision, timeZone: 'Pacific/Honolulu', source: 'schedule', messageId: input.id,
    authorizationHash: planAuthorizationFingerprint(plan.task_authorization), authorizedAt: plan.task_authorization.checkedAt,
    versionId: prepared.version_id, packageHash: prepared.snapshot.package.hash, tools: ['pa24_run'] });
  expect(proof.verifiedAt).not.toBe(proof.authorizedAt);
  expect(Date.parse(proof.decidedAt)).toBeGreaterThanOrEqual(Date.parse(proof.triggeredAt));
  expect((await read('occurrence', trigger.id)).relations.some(r => r.purpose === 'started')).toBe(false);
  await db.close(); vi.advanceTimersByTime(86_400_000); await open();
  await engine.recover({ id: session, ownEvents: () => [{ type: 'user/message', data: { ...input, id: randomUUID() } }] });
  expect(await events()).toHaveLength(1);
  for (const row of [trigger, second]) {
    expect(await repos.skillRuns.claimLaunch(row.run_id, '执行')).toBe(true);
    await repos.skillRuns.transition(row.run_id, 'completed', '完成', 'private-result');
  }
  expect((await planEvidence(repos, trigger)).missing).toEqual(['尚无可核对的结果回执。']);
  await Promise.all([repos.planResults.reconcile(planResultBusiness), repos.planResults.reconcile(planResultBusiness)]);
  const [notice] = await repos.planResults.inspect(trigger.run_id), [{ outbox_id: delivery }] = notice.deliveries;
  await repos.outbox.mark(delivery, { status: 'sent', messageId: 'platform-receipt' });
  const run = await repos.skillRuns.get(trigger.run_id);
  await repos.operations.begin({ id: 'write', workItemId: run.session_id, action: 'local.save', params: {} });
  const task = await read('taskPlan', plan.id), current = await read('occurrence', trigger.id);
  const work = await read('work', proof.workItemId), business = await read('skillRun', run.id);
  const operation = await read('operation', 'write'), receipt = await read('delivery', String(delivery));
  expect(links(task, 'occurrence')).toEqual([trigger.id]); expect(links(current, 'work')).toEqual([proof.workItemId]);
  expect(current.facts).toMatchObject({ decisionId: proof.decisionId, status: 'started', resultHash: taskPlanFingerprint('private-result') });
  expect(current.relations.find(r => r.purpose === 'started').target.id).toBe(run.id);
  expect(links(work, 'occurrence')).toEqual([trigger.id]); expect(links(business, 'occurrence')).toEqual([trigger.id]);
  expect(links(business, 'operation')).toEqual(['write']); expect(links(operation, 'skillRun')).toEqual([run.id]);
  expect(links(business, 'delivery')).toEqual([String(delivery)]); expect(links(receipt, 'skillRun')).toEqual([run.id]);
  expect(receipt.evidence.find(e => e.fact === 'channelAccepted').value.messageId).toBe('platform-receipt');
  expect((await read('skillRun', second.run_id)).evidence.find(e => e.fact === 'planNotice').value.status).toBe('not_requested');
  expect(JSON.stringify([proof, task, current, work, business, receipt])).not.toMatch(/private-|hidden-identity|sample\/workspace|jsonBase64/);
  await db.query("update pa24.outbox set target = 'wrong-person' where id = $1", [delivery]);
  expect(links(await read('delivery', String(delivery)), 'skillRun')).toEqual([]);
  expect(links(await read('skillRun', run.id), 'delivery')).toEqual([]);
  expect((await db.query('select id from pa24.skill_run')).rows).toHaveLength(2);
  expect((await db.query('select id from pa24.routing_decision')).rows).toEqual([]);
  await db.query("update pa24.skill_run set result = 'wrong' where id = $1", [run.id]);
  expect(await planEvidence(repos, trigger)).toMatchObject({ resultHash: null, missing: ['结果与原运行不符。'] });
});

it('暂停只改变排队状态，原决定和确认不变，继续保留跨重启手工请求身份', async () => {
  await engine.consume([message(reminder())], session);
  const [row] = await events(), original = await planEvidence(repos, row);
  await repos.taskPlans.chooseEnabled({ ...request(), id: plan.id, expectedRevision: plan.revision, enabled: false });
  const cancelled = await planEvidence(repos, (await events())[0]);
  expect(cancelled).toEqual({ ...original, status: 'skipped', runStatus: 'stopped' });
  const input = async id => ({ id, workspaceBinding: binding, requestId: randomUUID(), confirm: true,
    fingerprint: (await engine.previewRun({ id, workspaceBinding: binding })).fingerprint });
  const command = await input(plan.id);
  const [one, two] = await Promise.all([engine.runNow(command), engine.runNow(command)]);
  expect(one.run.id).toBe(two.run.id);
  await db.close(); await open();
  const replay = await engine.runNow({ ...command, workspaceBinding: binding });
  expect(replay.run.id).toBe(one.run.id); expect((await planEvidence(repos, replay.run)).source).toBe('manual');
  await expect(engine.runNow({ ...command, workspaceBinding: binding, confirm: false })).rejects.toThrow(/其他内容/);
  const other = await enabled();
  await expect(engine.runNow({ ...await input(other.id), requestId: command.requestId })).rejects.toThrow(/其他内容/);
  expect((await repos.planTriggers.list(other.id)).total).toBe(0);
  await db.query('update pa24.plan_trigger set run_id = $1 where id = $2', [row.run_id, one.trigger.id]);
  await expect(engine.runNow({ ...command, workspaceBinding: binding })).rejects.toThrow(/发生记录不符/);
});

it('暂停与准入交错，拒绝决定使用待处理输入的旧修订，错失、取消、过期不建交办', async () => {
  const old = plan.revision;
  const blocked = vi.spyOn(access, 'authorize').mockImplementationOnce(async () => {
    await repos.taskPlans.chooseEnabled({ ...request(), id: plan.id, expectedRevision: old, enabled: false });
    return plan.task_authorization;
  });
  await engine.consume([message(reminder())], session); blocked.mockRestore();
  expect(await planEvidence(repos, (await events())[0])).toMatchObject({ planRevision: old, decision: 'rejected', reasonCode: 'plan_changed', runId: null });
  plan = await enabled();
  const now = Date.now(), cancel = message(reminder(plan, now - 800));
  await engine.consume([message(reminder(plan, now - 4_000_000))], session);
  await engine.consume([message(reminder(plan, now - 3_000), reminder(plan, now - 1_000))], session, new Set());
  await repos.skillRuns.cancelQueuedPlan(plan.id, '取消', db);
  await engine.consume([cancel], session, new Set([cancel.id]));
  expect((await events()).map(r => r.snapshot.decision.reasonCode).sort()).toEqual(['cancelled', 'expired', 'preauthorized', 'superseded']);
  expect((await db.query('select id from pa24.work_item')).rows).toHaveLength(1);
});

it('旧快照不回填，授权、工作区、运行、版本不符不得借用最新计划', async () => {
  await engine.consume([message(reminder())], session);
  const [row] = await events(), run = await repos.skillRuns.get(row.run_id);
  for (const bad of [
    { ...run, version_id: 'wrong' }, { ...run, work_item_id: 'wrong' }, { ...run, source_session_id: 'wrong' },
    { ...run, snapshot: { ...run.snapshot, plan: { ...run.snapshot.plan, generation: 'wrong' } } },
  ]) expect((await planEvidence(repos, bad)).runId).toBeNull();
  const changed = structuredClone(row); changed.snapshot.decision.workspaceId = 'other';
  expect(await planEvidence(repos, changed)).toMatchObject({ decision: null, runId: null });
  // Leave the later enable receipt intact. It cannot replace the exact confirmation.
  await db.query('update pa24.task_plan_change set result = null where request_id = $1', [row.snapshot.decision.authorization.changeId]);
  expect(await planEvidence(repos, row)).toMatchObject({ authorizedAt: null, missing: ['缺少原授权依据。'] });
  const legacy = structuredClone(row.snapshot); delete legacy.decision;
  await db.query('update pa24.plan_trigger set snapshot = $1 where id = $2', [JSON.stringify(legacy), row.id]);
  expect(await planEvidence(repos, run)).toMatchObject({ decision: null, missing: ['缺少原接纳决定。'], runId: run.id });
  expect((await events())[0].snapshot).toEqual(legacy);
});

it('微信明确失败的回退行可沿原通知核对，不把回退当成已送达', async () => {
  plan = await enabled('weixin');
  await engine.consume([message(reminder())], session);
  const [row] = await events(); await repos.skillRuns.claimLaunch(row.run_id, '执行');
  await repos.skillRuns.transition(row.run_id, 'completed', '完成', '原结果');
  await repos.planResults.reconcile(planResultBusiness);
  const [notice] = await repos.planResults.inspect(row.run_id), id = notice.deliveries[0].outbox_id;
  await repos.outbox.mark(id, { status: 'limited' });
  await repos.planResults.redirect({ target: 'feishu-owner' });
  const [redirected] = await repos.planResults.inspect(row.run_id), replacement = redirected.deliveries[1].outbox_id;
  const view = await read('delivery', String(replacement));
  expect(links(view, 'delivery')).toEqual([String(id)]); expect(links(view, 'skillRun')).toEqual([row.run_id]);
  expect(view.evidence.some(e => e.fact === 'channelAccepted')).toBe(false);
  await db.query("update pa24.outbox set target = 'other-owner' where id = $1", [replacement]);
  expect(links(await read('delivery', String(replacement)), 'skillRun')).toEqual([]);
});

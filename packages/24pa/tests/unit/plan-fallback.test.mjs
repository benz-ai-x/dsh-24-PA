import { describeStorage } from '../helpers/storage-suites.mjs';
import { beforeAll, beforeEach, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { SqliteDb } from '../../lib/sqlite.js';
import { PaDatabase } from '../../lib/pg.js';
import { createRepos } from '../../lib/repo.js';
import { makeSkillPackage, parseSkillMarkdown } from '../../lib/skill-package.js';
import { taskPlanDraft } from '../../lib/task-plan.js';
import { PlanResults } from '../../lib/plan-results.js';
import { OutboxDelivery } from '../../lib/outbox-delivery.js';
import { FALLBACK_MINIMUM_MS } from '../../lib/plan-fallback.js';
import { startPgCluster } from '../helpers/pg.mjs';

// #315: a WeChat plan result the platform did not take gets a Feishu row standing in for it.
describeStorage(`微信结果回退到飞书 (%s)`, backend => {
  let db, cluster, repos, entry, version, plan, config, authorization, results, silentUntil, state, sent;
  const identity = () => ({ requestId: randomUUID(), requestHash: randomUUID() });
  const weixin = { channel: 'weixin', target: 'owner-wx', accountId: 'bot-wx', ownerId: 'owner-wx', generation: 'gen-wx', sessionId: 'pa24-weixin-test', identityKey: 'wx-key', connectionHash: 'wx-connection' };
  beforeAll(async () => {
    if (backend === 'postgres') { cluster = await startPgCluster(); db = new PaDatabase(cluster.dsn); } else db = new SqliteDb(':memory:');
    await db.migrate(); repos = createRepos(db);
  });
  afterAll(async () => { await db?.close(); await cluster?.stop(); });
  beforeEach(async () => {
    for (const table of ['task_plan_delivery_change', 'task_plan_delivery', 'task_plan_notice', 'task_plan_run_outcome', 'plan_trigger', 'task_plan_change', 'task_plan_block',
      'skill_run_call', 'skill_run_native', 'skill_run_review', 'skill_run_session', 'skill_run_control', 'skill_run_resume', 'skill_run', 'work_item', 'digest_plan', 'delivery_review', 'outbox']) await db.query(`delete from pa24.${table}`);
    const markdown = '---\nname: fallback-test\ndescription: result\nmetadata:\n  track: agent\n  tools: []\n---\nReturn a result.';
    entry = await repos.skills.change({ ...identity(), op: 'save', displayName: '回退核验', version: { package_data: makeSkillPackage([{ path: 'SKILL.md', bytes: Buffer.from(markdown) }]), definition: parseSkillMarkdown(markdown), validation_error: null } });
    entry = await repos.skills.change({ ...identity(), op: 'publish', id: entry.id, expectedRevision: entry.revision, versionId: entry.draft_version });
    version = await repos.skills.version(entry.active_version);
    const draft = taskPlanDraft({ title: '微信日报', skillId: `managed:${entry.id}`, timing: { type: 'daily' }, delivery: { channel: 'weixin' } }, 'Asia/Shanghai');
    config = draft.configuration;
    authorization = { checkedAt: new Date().toISOString(), skill: { id: config.skillId, name: entry.name, versionId: version.id, packageHash: version.package_data.hash, tools: [], contract: null, resources: [] },
      targets: [], delivery: { ...weixin } };
    plan = await repos.taskPlans.save({ ...identity(), title: draft.title, kind: draft.kind, skill: entry.name, sessionId: 'parent', scheduleSpec: draft.scheduleSpec, configuration: config });
    plan = await repos.taskPlans.authorize({ ...identity(), id: plan.id, expectedRevision: plan.revision, authorization });
    plan = await repos.taskPlans.chooseEnabled({ ...identity(), id: plan.id, expectedRevision: plan.revision, enabled: true });
    // What the two channels answer with: WeChat cannot verify its target (no reply context), Feishu takes everything.
    state = { weixinAvailable: false, weixinOutcome: 'held', feishuOutcome: 'sent', feishuOwner: 'owner-feishu', feishuConfigured: true };
    silentUntil = null; sent = { weixin: [], feishu: [] };
    results = new PlanResults({ repos: () => repos,
      access: { verifyDelivery: async destination => { if (destination.channel === 'weixin' && !state.weixinAvailable) throw new Error('微信缺少本人会话的回复上下文，请先发来文字再预览通知目标。'); },
        fallbackTarget: async () => { if (!state.feishuConfigured) throw new Error('体验模式不能把飞书、企微或微信的主人设为投递身份。'); return state.feishuOwner; } },
      silence: { silentUntil: async () => silentUntil, prepare: async () => () => null }, binding: () => 'workspace',
      fallbackTarget: async () => state.feishuConfigured ? state.feishuOwner : null });
  });
  const admit = (overrides = {}) => repos.skillRuns.admit({ request_id: randomUUID(), request_hash: 'new', skill_id: entry.id, version_id: version.id,
    expectedRevision: entry.revision, source_session_id: 'parent', workspace_path: '/workspace', mode: 'template', trial: false,
    plan_id: plan.id, triggered_at: new Date(), trigger_kind: 'manual',
    snapshot: { name: entry.name, definition: version.definition, package: version.package_data, contract: null, parameters: {}, tools: [], permissionHash: 'same',
      plan: { id: plan.id, title: plan.title, generation: 'manual', source: 'manual', triggeredAt: new Date().toISOString(), configuration: structuredClone(config), authorization: structuredClone(authorization) } }, ...overrides });
  const finish = async (status = 'completed', result = '结果正文', overrides) => {
    const run = await admit(overrides); await repos.skillRuns.transition(run.id, status, status === 'completed' ? '已保存结果' : '执行错误', result); return run;
  };
  const notices = run => repos.planResults.inspect(run.id);
  const rows = async run => (await notices(run))[0].deliveries;
  const worker = () => new OutboxDelivery({ repo: () => repos.outbox, routes: () => repos.messageRoutes, sent() {},
    adapters: {
      weixin: { available: () => state.weixinAvailable, supports: kind => kind === 'text', send: async row => {
        sent.weixin.push(row.content.text);
        if (state.weixinOutcome === 'held') throw new Error('不应到达微信适配器');
        if (state.weixinOutcome === 'unknown') throw new Error('回执丢失');
        throw Object.assign(new Error('微信明确拒绝本次请求。'), { outcome: 'failed' });
      } },
      feishu: { available: () => true, supports: kind => kind === 'text', send: async row => {
        sent.feishu.push(row.content.text);
        if (state.feishuOutcome === 'failed') throw Object.assign(new Error('飞书未确认消息发送'), { outcome: 'failed' });
        if (state.feishuOutcome === 'unknown') throw new Error('回执丢失');
        return { messageId: `feishu-${sent.feishu.length}` };
      } },
    }, beforeSend: row => results.beforeSend(row), updated: row => results.updated(row) });
  // A full pass: settle the run, let the dispatcher try WeChat, then let the next reconciliation stand Feishu in.
  const pass = async () => { await results.reconcile(); await worker().drain(); await results.reconcile(); await worker().drain(); };
  const changeFor = async (run, op, extra = {}, index = 0) => {
    const row = (await notices(run)).at(-1).deliveries[index];
    return { op, runId: run.id, outboxId: Number(row.outbox_id), fingerprint: row.fingerprint, requestId: randomUUID(), workspaceBinding: 'workspace', confirm: true, ...extra };
  };
  const originals = async run => (await rows(run)).filter(row => !row.fallback_for_outbox_id);
  const standIns = async run => (await rows(run)).filter(row => row.fallback_for_outbox_id);

  it('微信受限后飞书顶上：原行已回退、回退行带注明并送达，微信不再发送', async () => {
    const run = await finish(); await pass();
    const [original] = await originals(run), [standIn] = await standIns(run);
    expect(original.outbox).toMatchObject({ channel: 'weixin', status: 'redirected', target: 'owner-wx', binding_generation: 'gen-wx' });
    expect(original.outbox.attempts).toBe(0);
    expect(standIn).toMatchObject({ notice_id: original.notice_id, run_id: run.id, component: 'text' });
    expect(Number(standIn.fallback_for_outbox_id)).toBe(Number(original.outbox_id));
    expect(standIn.outbox).toMatchObject({ channel: 'feishu', status: 'sent', target: 'owner-feishu' });
    expect(standIn.outbox.content.text.startsWith('微信未能送达，改由飞书送达\n原微信投递受限，无法发出。\n24私助 · 微信日报\n执行结果\n结果正文')).toBe(true);
    expect(standIn.outbox.segment_group).toBe(`${original.notice_id}:fallback`);
    expect(Number(standIn.fallback_for_outbox_id)).toBe(Number(original.outbox.id));
    expect(sent.weixin).toEqual([]); expect(sent.feishu).toHaveLength(1);
    expect(sent.feishu[0].startsWith('微信未能送达，改由飞书送达\n')).toBe(true);
    const [notice] = await notices(run);
    expect(notice).toMatchObject({ deliveryStatus: 'sent', fallback: true });
    expect(notice.destination).toEqual(authorization.delivery);
    expect(await repos.skillRuns.get(run.id)).toMatchObject({ status: 'completed', delivery_status: 'sent', result: '结果正文' });
    const changes = (await db.query("select record from pa24.task_plan_delivery_change where record->>'actor' = 'system'")).rows.map(row => row.record);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ op: 'fallback', outboxId: Number(original.outbox.id), fallbackOutboxId: Number(standIn.outbox_id), fallbackTarget: 'owner-feishu' });
    expect(changes[0].before.status).toBe('limited');
  });

  it('结果未知不回退；本人核对为未收到后仍不自动回退，本人选择后才改由飞书送达', async () => {
    state.weixinAvailable = true; state.weixinOutcome = 'unknown';
    const run = await finish(); await pass();
    expect((await originals(run))[0].outbox.status).toBe('unknown'); expect(await standIns(run)).toEqual([]);
    // An unknown result is neither retried nor redirected until the owner has verified it.
    await expect(results.change(await changeFor(run, 'retry'))).rejects.toThrow(/未知/);
    await expect(results.change(await changeFor(run, 'fallback'))).rejects.toThrow(/未知结果须先核对/);
    const reviewed = await changeFor(run, 'review', { requestId: 'z-' + randomUUID(), outcome: 'not_sent', evidence: '在微信里核对该时间段，没有这条消息。' });
    await results.change(reviewed); await results.reconcile();
    expect((await originals(run))[0].outbox.status).toBe('failed'); expect(await standIns(run)).toEqual([]);
    await results.change(await changeFor(run, 'fallback'));
    expect((await originals(run))[0].outbox.status).toBe('redirected');
    await worker().drain();
    expect(sent.feishu).toHaveLength(1); expect(sent.feishu[0].startsWith('微信未能送达，改由飞书送达\n')).toBe(true);
    expect((await notices(run))[0].deliveryStatus).toBe('sent');
    // Make both writes land in the same millisecond in reverse UUID order.
    if (backend === 'sqlite') await db.query('update pa24.task_plan_delivery_change set created_at = $1 where outbox_id = $2',
      [new Date('2026-12-01T00:00:00Z'), reviewed.outboxId]);
    // The record names the owner's choice, not a segment following another one.
    expect((await originals(run))[0].changes.at(-1).record).toMatchObject({ actor: 'owner', op: 'fallback', reason: '本人选择改由飞书送达。' });
    // Asking again changes nothing.
    await expect(results.change(await changeFor(run, 'fallback'))).rejects.toThrow(/只能一次/);
  });

  it('平台明确拒绝三次后回退', async () => {
    state.weixinAvailable = true; state.weixinOutcome = 'rejected';
    const run = await finish(); await results.reconcile();
    const pump = worker();
    for (let attempt = 0; attempt < 3; attempt++) { await pump.drain(); const [row] = await originals(run); await repos.outbox.mark(row.outbox_id, { status: row.outbox.status === 'pending' ? 'pending' : row.outbox.status, retryInMs: 0 }); }
    expect((await originals(run))[0].outbox).toMatchObject({ status: 'failed', attempts: 3 });
    expect(sent.weixin).toHaveLength(3);
    await results.reconcile(); await pump.drain();
    expect((await originals(run))[0].outbox.status).toBe('redirected'); expect(sent.feishu).toHaveLength(1);
  });

  it('完整性检查失败的行不回退', async () => {
    const run = await finish(); await results.reconcile();
    const [row] = await originals(run);
    // A row that no longer matches its notice's recipient fails the integrity check, with no attempt counted.
    await db.query('update pa24.outbox set target = $2 where id = $1', [row.outbox_id, 'someone-else']);
    await worker().drain(); await results.reconcile(); await worker().drain();
    expect((await originals(run))[0].outbox).toMatchObject({ status: 'failed', attempts: 0 });
    expect(await standIns(run)).toEqual([]); expect(sent.feishu).toEqual([]);
  });

  it('过期后不回退；剩余有效期不足下限也不回退', async () => {
    const late = await finish('completed', '很晚的结果', { triggered_at: new Date(Date.now() - 3600001) });
    await results.reconcile(); await worker().drain(); await results.reconcile(); await worker().drain();
    expect((await originals(late))[0].outbox.status).toBe('expired'); expect(sent.feishu).toEqual([]);
    const soon = await finish(); await results.reconcile(); await worker().drain();
    await db.query(`update pa24.task_plan_delivery set expires_at = $2 where run_id = $1 and fallback_for_outbox_id is null`, [soon.id, new Date(Date.now() + FALLBACK_MINIMUM_MS - 1000)]);
    await results.reconcile(); await worker().drain();
    expect((await originals(soon))[0].outbox.status).toBe('limited'); expect(await standIns(soon)).toEqual([]);
  });

  it('没有有效期的四类通知，只在运行开始后二十四小时以内回退', async () => {
    const stale = await finish('failed', undefined, { triggered_at: new Date(Date.now() - 25 * 3600000) });
    await results.reconcile(); await worker().drain(); await results.reconcile();
    expect((await originals(stale))[0]).toMatchObject({ component: 'text' }); expect(await standIns(stale)).toEqual([]);
    const fresh = await finish('failed'); await pass();
    expect((await originals(fresh))[0].outbox.status).toBe('redirected');
    expect(sent.feishu.at(-1)).toContain('执行未完成');
  });

  it('前段未知时后段不回退；前段受限时后段一并回退，只有第一段带注明', async () => {
    state.weixinAvailable = true; state.weixinOutcome = 'unknown';
    const unknown = await finish('completed', '一'.repeat(4100)); await pass();
    expect((await originals(unknown)).map(row => row.outbox.status)).toEqual(['unknown', 'pending']);
    expect(await standIns(unknown)).toEqual([]);
    state.weixinAvailable = false; state.weixinOutcome = 'held';
    const limited = await finish('completed', '二'.repeat(4100)); await pass();
    expect((await originals(limited)).map(row => row.outbox.status)).toEqual(['redirected', 'redirected']);
    const standIn = await standIns(limited);
    expect(standIn.map(row => row.outbox.status)).toEqual(['sent', 'sent']);
    expect(standIn[0].outbox.content.text.startsWith('微信未能送达，改由飞书送达\n')).toBe(true);
    expect(standIn[1].outbox.content.text.startsWith('二')).toBe(true);
    expect(standIn[1].outbox.segment_index).toBe(1);
    expect((await originals(limited)).map(row => row.changes.at(-1).record.reason)).toEqual(['微信未能送达，改由飞书送达。', '前段已回退到飞书，这一段经微信也无法发出，一并回退。']);
    expect((await notices(limited))[0].deliveryStatus).toBe('sent');
  });

  it('回退行遵守免打扰，继承了覆盖才照发；覆盖的回退行不会因免打扰暂缓', async () => {
    config.delivery.overrideQuiet = false; silentUntil = new Date(Date.now() + 7200000);
    const quiet = await finish(); await results.reconcile(); await worker().drain(); await results.reconcile();
    let standIn = (await standIns(quiet))[0];
    expect(standIn.outbox).toMatchObject({ status: 'pending', attempts: 0 }); expect(new Date(standIn.outbox.next_attempt_at).getTime()).toBeLessThan(silentUntil.getTime());
    // The stored status follows the stand-in at once; it does not keep saying limited while the row waits.
    expect(await repos.skillRuns.get(quiet.id)).toMatchObject({ delivery_status: 'pending' });
    config.delivery.overrideQuiet = true;
    const override = await finish(); await pass();
    expect((await standIns(override))[0].outbox.status).toBe('sent');
    silentUntil = null; await repos.outbox.mark(standIn.outbox_id, { status: 'pending', retryInMs: 0 }); await worker().drain();
    expect((await standIns(quiet))[0].outbox.status).toBe('sent');
  });

  it('回退行自己失败时按普通飞书行处理；原行已回退，微信恢复后也不再经微信补投或发送', async () => {
    const run = await finish(); await results.reconcile(); await worker().drain();
    state.feishuOutcome = 'failed'; await results.reconcile();
    const pump = worker();
    for (let attempt = 0; attempt < 3; attempt++) { await pump.drain(); const [row] = await standIns(run); await repos.outbox.mark(row.outbox_id, { status: row.outbox.status, retryInMs: 0 }); }
    expect((await standIns(run))[0].outbox.status).toBe('failed'); expect((await notices(run))[0].deliveryStatus).toBe('failed');
    state.feishuOutcome = 'sent'; state.weixinAvailable = true; state.weixinOutcome = 'sent';
    await expect(results.change(await changeFor(run, 'retry'))).rejects.toThrow(/失败或受限/);
    await results.reconcile(); await pump.drain();
    expect((await originals(run))[0].outbox.status).toBe('redirected'); expect(sent.weixin).toEqual([]);
    expect((await standIns(run))[0].outbox.status).toBe('failed');
  });

  it('前段经微信送达、后段本人核对为未收到后选择回退：注明写「第 2 段起」，回退行按这一段核对', async () => {
    state.weixinAvailable = true; state.weixinOutcome = 'unknown';
    const run = await finish('completed', '三'.repeat(4100)); await results.reconcile(); await worker().drain();
    expect((await originals(run)).map(row => row.outbox.status)).toEqual(['unknown', 'pending']);
    await results.change(await changeFor(run, 'review', { outcome: 'sent', evidence: '本人在微信里看到了第 1 段。' }, 0));
    await worker().drain();
    expect((await originals(run)).map(row => row.outbox.status)).toEqual(['sent', 'unknown']);
    await results.change(await changeFor(run, 'review', { outcome: 'not_sent', evidence: '本人在微信里没有看到第 2 段。' }, 1));
    await results.change(await changeFor(run, 'fallback', {}, 1)); await worker().drain();
    const [standIn] = await standIns(run), [, second] = await originals(run);
    expect(standIn.outbox).toMatchObject({ status: 'sent', segment_index: 1 });
    expect(Number(standIn.fallback_first_index)).toBe(1);
    expect(standIn.outbox.content.text).toBe(`第 2 段起微信未能送达，改由飞书送达\n原微信投递尚未送达，已按你的选择改投。\n${second.outbox.content.text}`);
    expect(sent.weixin).toHaveLength(2); expect(sent.feishu).toHaveLength(1);
    expect((await notices(run))[0]).toMatchObject({ deliveryStatus: 'sent', fallback: true });
  });

  it('本人先回退后段、再回退前段：每条回退行按各自建立时的起点核对正文与注明', async () => {
    state.weixinAvailable = true; state.weixinOutcome = 'unknown';
    const run = await finish('completed', '四'.repeat(8300)); await results.reconcile(); await worker().drain();
    expect((await originals(run)).map(row => row.outbox.status)).toEqual(['unknown', 'pending', 'pending']);
    await results.change(await changeFor(run, 'fallback', {}, 1));
    expect((await originals(run)).map(row => row.outbox.status)).toEqual(['unknown', 'redirected', 'redirected']);
    expect((await standIns(run)).map(row => row.outbox.status)).toEqual(['pending', 'pending']);
    await results.change(await changeFor(run, 'review', { outcome: 'not_sent', evidence: '本人在微信里没有看到第 1 段。' }, 0));
    await results.change(await changeFor(run, 'fallback', {}, 0));
    // Nothing went out in between: by now the lowest redirected segment is the first one, so a stand-in
    // checked against the notice's lowest segment instead of its own would be refused as mismatched.
    await worker().drain();
    expect((await originals(run)).map(row => row.outbox.status)).toEqual(['redirected', 'redirected', 'redirected']);
    expect((await standIns(run)).map(row => [Number(row.fallback_first_index), row.outbox.status])).toEqual([[1, 'sent'], [1, 'sent'], [0, 'sent']]);
    // Sent in segment order: the first segment's stand-in goes first even though it was chosen last.
    const firstLines = sent.feishu.map(text => text.split('\n')[0]);
    expect(firstLines.slice(0, 2)).toEqual(['微信未能送达，改由飞书送达', '第 2 段起微信未能送达，改由飞书送达']);
    expect(firstLines[2].startsWith('四')).toBe(true);
    expect(sent.weixin).toHaveLength(1);
    expect((await notices(run))[0]).toMatchObject({ deliveryStatus: 'sent', fallback: true });
  });

  if (backend === 'sqlite') it('升级前已排队的旧回退行沿原记录投递，不改写正文或重复投递', async () => {
    const run = await finish(); await results.reconcile(); await worker().drain(); await results.reconcile();
    const [original] = await originals(run), [standIn] = await standIns(run);
    const { cause, ...legacy } = original.changes.at(-1).record;
    expect(cause).toBe('limited');
    const text = '微信未能送达，改由飞书送达\n' + original.outbox.content.text;
    await db.query('update pa24.task_plan_delivery_change set record = $2 where outbox_id = $1',
      [original.outbox_id, JSON.stringify(legacy)]);
    await db.query('update pa24.outbox set content = $2 where id = $1', [standIn.outbox_id, JSON.stringify({ text })]);
    await worker().recover(); await worker().drain(); await results.reconcile(); await worker().drain();
    expect(sent.feishu).toEqual([text]); expect(sent.weixin).toEqual([]);
    expect((await notices(run))[0]).toMatchObject({ deliveryStatus: 'sent', fallback: true });
  });

  it('回退行在发送途中重启只补本地状态，不重复发送', async () => {
    const run = await finish(); await results.reconcile(); await worker().drain(); await results.reconcile();
    await repos.outbox.claim(5);
    const claimed = (await db.query("select id, status from pa24.outbox where status = 'sending'")).rows;
    expect(claimed).toHaveLength(1);
    await db.query('update pa24.outbox set message_id = $2 where id = $1', [claimed[0].id, 'feishu-confirmed']);
    await worker().recover(); await worker().drain();
    expect(sent.feishu).toEqual([]); expect((await standIns(run))[0].outbox).toMatchObject({ status: 'sent', message_id: 'feishu-confirmed' });
  });

  it('回退不新增运行、不执行 Skill；飞书主人改变时回退行不发出', async () => {
    const run = await finish(); await results.reconcile(); await worker().drain(); await results.reconcile();
    const before = (await db.query('select count(*) as n from pa24.skill_run')).rows[0].n;
    state.feishuOwner = 'someone-else'; await worker().drain();
    expect((await standIns(run))[0].outbox).toMatchObject({ status: 'failed' }); expect(sent.feishu).toEqual([]);
    expect((await db.query('select count(*) as n from pa24.skill_run')).rows[0].n).toBe(before);
    expect((await notices(run))[0].deliveryStatus).toBe('failed');
  });

  it('本人在微信卡上处理过的行，系统不再自动回退', async () => {
    const run = await finish(); await results.reconcile(); await worker().drain();
    const [row] = await originals(run);
    // The owner retried from the WeChat card; WeChat is limited again afterwards.
    await db.query("insert into pa24.delivery_review (request_id, outbox_id, actor_session_id, action, evidence) values ($1, $2, 'local', 'retry', $3)",
      [randomUUID(), row.outbox_id, JSON.stringify({ text: '本人已核对原投递，等待补投。' })]);
    await results.reconcile(); await worker().drain();
    expect((await originals(run))[0].outbox.status).toBe('limited'); expect(await standIns(run)).toEqual([]);
    expect(await repos.planResults.hasRedirectable()).toBe(false);
  });
  it('没有飞书主人时原行保持受限，原因记在案，之后的对账不再反复处理', async () => {
    const run = await finish(); await results.reconcile(); await worker().drain();
    state.feishuConfigured = false;
    await results.reconcile(); await results.reconcile();
    expect((await originals(run))[0].outbox.status).toBe('limited'); expect(await standIns(run)).toEqual([]);
    const blocked = (await db.query("select record from pa24.task_plan_delivery_change where record->>'op' = 'fallback_blocked'")).rows;
    expect(blocked).toHaveLength(1);
    expect(blocked[0].record.reason).toContain('未配置飞书主人');
    expect(await repos.planResults.hasRedirectable()).toBe(false);
    await expect(results.change(await changeFor(run, 'fallback'))).rejects.toThrow(/未配置飞书主人/);
  });
  it('多段结果在没有飞书主人时每段各记一条受阻原因；配好主人后本人选择即整份回退', async () => {
    const run = await finish('completed', '五'.repeat(4100)); await results.reconcile(); await worker().drain();
    state.feishuConfigured = false;
    await results.reconcile(); await results.reconcile();
    expect((await originals(run)).map(row => row.outbox.status)).toEqual(['limited', 'pending']); expect(await standIns(run)).toEqual([]);
    const blocked = (await db.query("select record from pa24.task_plan_delivery_change where record->>'op' = 'fallback_blocked'")).rows.map(row => row.record);
    expect(blocked.map(row => row.outboxId)).toEqual((await originals(run)).map(row => Number(row.outbox_id)));
    expect(blocked.every(row => row.actor === 'system' && row.reason.includes('未配置飞书主人'))).toBe(true);
    // The second segment was never tried over WeChat: its reason says so instead of calling it undelivered.
    expect(blocked[0].reason).toBe('微信未能送达，且未配置飞书主人，无法回退。');
    expect(blocked[1].reason).toBe('前段未能送达，这一段经微信也无法发出；未配置飞书主人，无法回退。');
    // A Feishu owner is configured later: nothing happens by itself, and the owner's choice takes both segments.
    state.feishuConfigured = true; await results.reconcile();
    expect((await originals(run)).map(row => row.outbox.status)).toEqual(['limited', 'pending']);
    await results.change(await changeFor(run, 'fallback', {}, 0)); await worker().drain();
    expect((await originals(run)).map(row => row.outbox.status)).toEqual(['redirected', 'redirected']);
    expect((await standIns(run)).map(row => row.outbox.status)).toEqual(['sent', 'sent']);
    expect(sent.feishu[0].startsWith('微信未能送达，改由飞书送达\n')).toBe(true);
    expect((await originals(run))[0].changes.at(-1).record).toMatchObject({ actor: 'owner', op: 'fallback' });
  });
});

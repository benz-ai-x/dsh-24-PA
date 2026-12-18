import { describeStorage } from '../helpers/storage-suites.mjs';
import { beforeAll, afterAll, beforeEach, it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { PaDatabase } from '../../lib/pg.js';
import { createRepos } from '../../lib/repo.js';
import { DigestService } from '../../lib/digest-service.js';
import { SkillCatalog } from '../../lib/skills.js';
import { createAtScheduleRecord, createDailyScheduleRecord, createWeeklyScheduleRecord, createEveryScheduleRecord, createCronScheduleRecord, ScheduleId } from '@deepseek-ai/dsh-schedule';
import { startPgCluster } from '../helpers/pg.mjs';

describeStorage(`周期计划配置恢复 (%s)`, backend => {
  let db, root, cluster, repos, native, entries, creates, deletes, service, deps;
  const rebuild = () => { repos = createRepos(db); service = new DigestService(deps); };
  beforeAll(async () => {
    if (backend === 'postgres') { cluster = await startPgCluster(); db = new PaDatabase(cluster.dsn); }
    else { root = await mkdtemp(join(tmpdir(), 'pa24-plan-')); db = new SqliteDb(join(root, 'ledger.db')); }
    await db.migrate();
  });
  afterAll(async () => { await db?.close(); await cluster?.stop(); if (root) await rm(root, { recursive: true, force: true }); });
  beforeEach(async () => {
    await db.query('delete from pa24.digest_plan'); entries = []; creates = 0; deletes = [];
    native = {
      create: async (sessionId, request) => {
        const id = ScheduleId(`schedule-${++creates}`);
        const record = request.daily ? createDailyScheduleRecord(id, request.prompt, request.daily, Date.now(), request.title)
          : request.weekly ? createWeeklyScheduleRecord(id, request.prompt, request.weekly, Date.now(), request.title)
          : request.every_seconds ? createEveryScheduleRecord(id, request.prompt, request.every_seconds, Date.now(), request.title)
          : request.cron ? createCronScheduleRecord(id, request.prompt, request.cron, Date.now(), request.title)
          : createAtScheduleRecord(id, request.prompt, request.at, Date.now(), request.title);
        entries.push({ ...record, sessionId, status: 'active' }); return record;
      },
      catalog: async () => structuredClone(entries),
      delete: async ({ id }) => { deletes.push(id); const found = entries.some(e => e.id === id); entries = entries.filter(e => e.id !== id); return found ? { id, deleted: true } : { id, deleted: false, code: 'schedule_not_found' }; },
      update: async request => {
        expect(request.expected).not.toHaveProperty('sessionId'); expect(request.expected).not.toHaveProperty('status');
        const entry = entries.find(e => e.id === request.id);
        Object.assign(entry, createDailyScheduleRecord(entry.id, request.prompt, request.change.daily, Date.now(), request.title));
        const { sessionId, status, ...record } = entry;
        return { id: entry.id, updated: true, record };
      },
      history: async () => ({ records: [] }),
    };
    deps = { repos: () => repos, nativeSchedule: () => native, accessSessionId: () => 'access', workspace: () => ({ statePath: '/test/workspace' }), config: () => ({ timeZone: 'Asia/Shanghai' }), skillCatalog: () => new SkillCatalog(null) };
    rebuild();
  });
  const delivery = { channel: 'feishu', target: 'owner', configurationKey: 'same-owner' };
  const legacyMorning = { id: 'dig-morning-d910f618', kind: 'morning', title: '晨报', skill: 'digest-morning',
    session_id: 'access', last_window: null, voice: false,
    schedule_spec: { daily: { time: '08:00:00', time_zone: 'Asia/Shanghai' }, title: '[24PA] 晨报', time_zone: 'Asia/Shanghai' } };
  const enable = () => service.plans.enable(legacyMorning);
  const mountCustomBrief = () => {
    const definition = { name: 'standup-prep', description: '原自定义简报', content: '按主人要求准备简报', source: 'project-dsh', metadata: {} };
    deps.skillCatalog = () => new SkillCatalog({ list: async () => [definition], get: async () => definition });
  };

  it.each([{ every_seconds: 120 }, { cron: { expression: '0 9 31 * *', time_zone: 'Asia/Shanghai' } }])('通用规则 %j 回执丢失后恢复原原生身份', async spec => {
    const create = native.create;
    native.create = async (...args) => { await create(...args); throw new Error('reply lost'); };
    await expect(service.plans.enable({ id: 'general-plan', kind: 'skill', title: '通用计划', session_id: 'access', schedule_spec: spec,
      last_window: null, voice: false, skill: 'digest-morning' })).rejects.toThrow('reply lost');
    rebuild(); native.create = create; await service.recoverPlans();
    const plan = await repos.digests.getPlan('general-plan');
    expect(plan.status).toBe('active'); expect(plan.schedule_id).toBe('schedule-1'); expect(creates).toBe(1);
  });

  it('本地首次持久化失败不能留下无账本原生计划', async () => {
    repos.digests.insertPlan = async () => { throw new Error('ledger offline'); };
    await expect(enable()).rejects.toThrow('ledger offline'); expect(creates).toBe(0);
  });
  it('远端已创建而本地回执失败，重建服务从 catalog 收编同一原生ID', async () => {
    const create = native.create;
    native.create = async (...args) => { const result = await create(...args); entries[0].status = 'inactive'; throw new Error('reply lost'); };
    await expect(enable()).rejects.toThrow('reply lost'); expect(creates).toBe(1);
    const before = (await repos.digests.listPlans())[0]; expect(before).toBeTruthy();
    rebuild(); native.create = create;
    await service.recoverPlans(); const after = await repos.digests.getPlan(before.id);
    expect(after.schedule_id).toBe('schedule-1'); expect(after.status).toBe('active'); expect(creates).toBe(1);
  });
  it('创建结果未知且零个或多个匹配时不重建、不任意选择', async () => {
    native.create = async () => { creates++; throw new Error('unknown create'); };
    await expect(enable()).rejects.toThrow('unknown create');
    rebuild(); await service.recoverPlans(); expect(creates).toBe(1);
    let plan = (await repos.digests.listPlans())[0]; expect(plan.status).toBe('paused'); expect(plan.lifecycle).toBeTruthy();
    const prompt = plan.lifecycle.request.prompt;
    entries = ['a', 'b'].map(id => ({ id, sessionId: 'access', status: 'active', prompt }));
    await service.recoverPlans(); plan = await repos.digests.getPlan(plan.id);
    expect(plan.schedule_id).toBeNull(); expect(plan.lifecycle.error).toMatch(/多个|歧义/); expect(creates).toBe(1);
  });
  it.each(['recover', 'pause', 'stop'])('自定义计划创建回执丢失后 %s，旧确认重试只核对原计划且不覆盖后续选择', async op => {
    mountCustomBrief();
    const input = { kind: 'morning', skill: 'standup-prep', time: '08:00:00', voice: true, intentKey: 'owner-preview-1' };
    const preview = await service.customPlanPreview(input, delivery), create = native.create;
    expect(await repos.digests.listPlans()).toEqual([]);
    native.create = async (...args) => { await create(...args); throw new Error('reply lost'); };
    await expect(service.customPlanCreate(input, delivery, preview.fingerprint)).rejects.toThrow('reply lost');
    native.create = create;
    if (op !== 'recover') await service.digestControl({ planId: preview.planId, op });
    rebuild();
    const result = await service.customPlanCreate(input, delivery, preview.fingerprint);
    expect(result.plan).toMatchObject({ id: preview.planId, voice: true, status: op === 'recover' ? 'active' : op === 'pause' ? 'paused' : 'stopped' });
    await service.customPlanCreate(input, delivery, preview.fingerprint);
    expect(creates).toBe(1); expect(entries).toHaveLength(op === 'recover' ? 1 : 0);
    expect(await repos.taskPlans.get(preview.planId)).toMatchObject({ task_config: null, task_authorization: null });
  });
  it('暂停先阻止业务运行，删除失败保留ID；重建后继续清理 paused 计划', async () => {
    const result = await enable(); const del = native.delete;
    native.delete = async () => { expect((await repos.digests.getPlan(result.id)).status).toBe('paused'); throw new Error('delete offline'); };
    const stopped = await service.digestControl({ planId: result.id, op: 'pause' }); expect(stopped.nativeWarning).toContain('delete offline');
    expect((await repos.digests.getPlan(result.id)).schedule_id).toBe('schedule-1');
    rebuild(); native.delete = del; await service.recoverPlans();
    expect((await repos.digests.getPlan(result.id)).schedule_id).toBeNull(); expect(deletes).toEqual(['schedule-1']);
    await service.digestControl({ planId: result.id, op: 'resume' }); expect(creates).toBe(2);
  });
  it('调整使用 expected 比较更新，同ID保留；冲突停止自动覆盖', async () => {
    const result = await enable();
    await service.digestControl({ planId: result.id, op: 'adjust', time: '09:00:00' });
    const updated = await repos.digests.getPlan(result.id);
    expect(updated.schedule_id).toBe('schedule-1'); expect(updated.schedule_spec.daily.time).toBe('09:00:00'); expect(creates).toBe(1); expect(deletes).toHaveLength(0);
    native.update = async () => ({ id: 'schedule-1', updated: false, code: 'schedule_conflict' });
    await expect(service.digestControl({ planId: result.id, op: 'adjust', time: '10:00:00' })).rejects.toThrow(/conflict|冲突/);
    expect((await repos.digests.getPlan(result.id)).schedule_spec.daily.time).toBe('09:00:00');
    rebuild(); await service.recoverPlans(); expect(creates).toBe(1); expect(deletes).toHaveLength(0);
  });
  it('相对一次计划先固定绝对时间，未知重试不移动目标', async () => {
    const original = { ...legacyMorning, id: 'dig-once-e6667abee6137adca41dac43', kind: 'once', title: '一次性简报',
      schedule_spec: { after_seconds: 300, title: '[24PA] 一次性简报', time_zone: 'Asia/Shanghai' } };
    native.create = async (_session, request) => { creates++; expect(request.after_seconds).toBeUndefined(); expect(request.at).toBeTruthy(); throw new Error('unknown create'); };
    await expect(service.plans.enable(original)).rejects.toThrow('unknown create');
    const plan = (await repos.digests.listPlans())[0], at = plan.schedule_spec.at;
    rebuild(); await expect(service.plans.enable(original)).rejects.toThrow(/未知|核对/);
    expect((await repos.digests.getPlan(plan.id)).schedule_spec.at).toBe(at); expect(creates).toBe(1);
  });
  it('创建回执落账失败后仅补账，更新回执丢失也按 marker 恢复', async () => {
    const compare = repos.digests.comparePlan.bind(repos.digests); let fail = true;
    repos.digests.comparePlan = async (row, patch) => { if (patch.status === 'active' && fail) { fail = false; throw new Error('ack disk failure'); } return compare(row, patch); };
    await expect(enable()).rejects.toThrow('ack disk failure'); expect(creates).toBe(1);
    rebuild(); await service.recoverPlans(); const plan = (await repos.digests.listPlans())[0];
    expect(plan.schedule_id).toBe('schedule-1');
    const update = native.update; native.update = async args => { await update(args); throw new Error('update reply lost'); };
    await expect(service.digestControl({ planId: plan.id, op: 'adjust', time: '09:30:00' })).rejects.toThrow('update reply lost');
    rebuild(); await service.recoverPlans();
    expect((await repos.digests.getPlan(plan.id)).schedule_spec.daily.time).toBe('09:30:00'); expect(creates).toBe(1); expect(deletes).toHaveLength(0);
  });
  it('在途创建、并发恢复与暂停共用同一计划队列，切换前等待原操作', async () => {
    const create = native.create; let release, entered;
    const ready = new Promise(resolve => { entered = resolve; }), held = new Promise(resolve => { release = resolve; });
    native.create = async (...args) => { entered(); await held; return create(...args); };
    const starting = enable(); await ready;
    const recovery = service.recoverPlans(); let paused = false;
    const pausing = service.pause().then(() => { paused = true; });
    await new Promise(resolve => setTimeout(resolve, 10)); expect(paused).toBe(false);
    release(); await Promise.all([starting, recovery, pausing]); expect(creates).toBe(1);
    await expect(enable()).rejects.toThrow(/切换或停止/); service.resume();
  });

  it('恢复核对目标规则：marker 相同但宿主随后改时，保留冲突不提交旧目标', async () => {
    const result = await enable(); const update = native.update;
    native.update = async args => { await update(args); throw new Error('lost reply'); };
    await expect(service.digestControl({ planId: result.id, op: 'adjust', time: '09:00:00' })).rejects.toThrow('lost reply');
    entries[0].time = '10:00:00.000';
    rebuild(); await service.recoverPlans();
    const plan = await repos.digests.getPlan(result.id);
    expect(plan.status).toBe('paused'); expect(plan.lifecycle.phase).toBe('conflict');
    expect(plan.schedule_spec.daily.time).toBe('08:00:00'); expect(entries[0].time).toBe('10:00:00.000');
    expect(creates).toBe(1); expect(deletes).toHaveLength(0);
  });
  it('周期任务自然推进 scheduledAt 后仍可按同一规则恢复', async () => {
    const create = native.create;
    native.create = async (...args) => { await create(...args); entries[0].scheduledAt = new Date(Date.now() + 7 * 86400000).toISOString(); throw new Error('lost reply'); };
    await expect(enable()).rejects.toThrow('lost reply'); rebuild(); await service.recoverPlans();
    expect((await repos.digests.listPlans())[0].lifecycle).toBeNull(); expect(creates).toBe(1);
  });
  it('一次性委托重放复用原计划，不同事项相同参数分别创建；周期ID兼容旧账本', async () => {
    mountCustomBrief();
    const inputs = ['work-a', 'work-b'].map(intentKey => ({ kind: 'once', skill: 'standup-prep',
      at: '2099-07-02T12:00:00.000Z', intentKey }));
    const [one, other] = await Promise.all(inputs.map(input => service.customPlanPreview(input, delivery)));
    const a = await service.customPlanCreate(inputs[0], delivery, one.fingerprint);
    rebuild();
    const replay = await service.customPlanCreate(inputs[0], delivery, one.fingerprint);
    const b = await service.customPlanCreate(inputs[1], delivery, other.fingerprint);
    expect(replay.plan.id).toBe(a.plan.id); expect(b.plan.id).not.toBe(a.plan.id); expect(creates).toBe(2);
    const morning = await enable();
    rebuild();
    expect(await repos.digests.getPlan(legacyMorning.id)).toMatchObject({ id: legacyMorning.id, schedule_id: morning.schedule_id });
    await expect(enable()).rejects.toThrow('计划已存在'); expect(creates).toBe(3);
  });
  for (const op of ['stop', 'voice', 'skill']) it(`pause 等待整个 ${op} 请求（含首次账本读取）再允许切换`, async () => {
    const result = await enable(), read = repos.digests.getPlan.bind(repos.digests);
    let entered, release, first = true;
    const ready = new Promise(resolve => { entered = resolve; }), held = new Promise(resolve => { release = resolve; });
    repos.digests.getPlan = async id => { const row = await read(id); if (first) { first = false; entered(); await held; } return row; };
    const work = service.digestControl({ planId: result.id, op, voice: true, skill: 'digest-weekly' }); await ready;
    let paused = false; const pausing = service.pause().then(() => { paused = true; });
    await new Promise(resolve => setTimeout(resolve, 5));
    try { expect(paused).toBe(false); } finally { release(); await Promise.allSettled([work, pausing]); }
    await expect(work).resolves.toMatchObject({ planId: result.id });
    const plan = await read(result.id);
    if (op === 'stop') { expect(plan.status).toBe('stopped'); expect(deletes).toEqual(['schedule-1']); }
    if (op === 'voice') expect(plan.voice).toBe(true);
    if (op === 'skill') expect(plan.skill).toBe('digest-weekly');
    await expect(service.digestControl({ planId: result.id, op: 'voice' })).rejects.toThrow(/切换或停止/);
  });
  it('未知模板种类在建原生计划前拒绝，存量计划立即运行也不发布', async () => {
    deps.skillCatalog = () => new SkillCatalog({ get: async name => ({ name, source: 'project-dsh', content: 'CUSTOM', metadata: { track: 'template', kind: 'unknown-monthly' } }) });
    const input = { kind: 'morning', time: '08:00:00', skill: 'custom', intentKey: 'owner-preview' };
    await expect(service.customPlanPreview(input, delivery)).rejects.toThrow(/模板.*种类/);
    expect(creates).toBe(0); expect(await repos.digests.listPlans()).toHaveLength(0);
    await repos.digests.insertPlan({ id: 'legacy', kind: 'morning', title: '自定义', status: 'active', schedule_id: null, session_id: 'access', schedule_spec: {}, last_window: null, voice: false, skill: 'custom' });
    await expect(service.digestRunNow('legacy')).rejects.toThrow(/模板.*种类/); expect(await repos.outbox.recent()).toHaveLength(0);
  });

});

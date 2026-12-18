import { describeStorage } from '../helpers/storage-suites.mjs';
import { beforeEach, afterEach, expect, it } from 'vitest';
import { hash } from '../../lib/util.js';
import { effectiveSources } from '../../lib/source-config.js';
import { chmod } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fixture, join, readFile, writeFile, deferred } from '../helpers/runtime.mjs';
import { FakeFeishuTransport } from '../../lib/feishu.js';
import { createAtScheduleRecord, ScheduleId } from '@deepseek-ai/dsh-schedule';
import { startPgCluster } from '../helpers/pg.mjs';

describeStorage(`R3 周期与等待公开入口 (%s)`, backend => {
  let f, local, cluster, nativeCreates, entries, nativeUnknown, workspacePath;
  beforeEach(async () => {
    f = await fixture({ cliTimeoutMs: 10000 }); nativeCreates = 0; entries = []; nativeUnknown = false;
    for (const [name, variable] of [['lark', 'PA24_LARK_STUB_STATE'], ['wecom', 'PA24_WECOM_STUB_STATE']]) {
      const state = join(f.root, name + '.json'), bin = join(f.root, name + '-cli');
      await writeFile(state, JSON.stringify({ ownerOpenId: 'owner' }));
      await writeFile(bin, '#!/usr/bin/env node\nprocess.env.' + variable + '=' + JSON.stringify(state) + ';\nawait import(' + JSON.stringify(resolve('tests/helpers/stub-' + name + '-cli.mjs')) + ');\n'); await chmod(bin, 0o755);
      f.options[name + 'CliBin'] = bin;
    }
    const schedule = {
      create: async (sessionId, request) => {
        const record = createAtScheduleRecord(ScheduleId('schedule-' + (++nativeCreates)), request.prompt, request.at, Date.now(), request.title);
        entries.push({ ...record, sessionId, status: 'active' });
        if (nativeUnknown) throw new Error('native receipt lost'); return record;
      }, catalog: async () => structuredClone(entries), history: async () => ({ entries: [] }),
      delete: async ({ id }) => { entries = entries.filter(row => row.id !== id); return { deleted: true }; },
    };
    const get = f.ctx.get;
    f.ctx.get = name => name === 'schedule' ? schedule : name === 'attachments' ? { admitPromptContent: async blocks => blocks } : get(name);
    if (backend === 'postgres') { cluster = await startPgCluster(); f.options.env.PA24_R3_TEST_DSN = cluster.dsn; }
    workspacePath = await f.workspace('a', { mode: 'feishu', ownerOpenId: 'owner', tasklistId: 'list', calendarId: 'calendar', folderToken: 'folder', maxWorkers: 8,
      enabledWorkers: ['memo', 'calendar', 'reminders', 'tasks', 'digest'], ...(backend === 'postgres' ? { storage: 'postgres', pgDsnEnv: 'PA24_R3_TEST_DSN' } : {}) });
    await f.rt.bind(workspacePath); f.rt.transport = new FakeFeishuTransport('test'); local = f.agents.get(await f.rt.openLocalSession());
  });
  afterEach(async () => { await f?.cleanup(); await cluster?.stop(); cluster = null; });
  const worker = async role => {
    if (role === 'digest') local.session.ownEvents = () => [{ type: 'turn/start', data: { turn: 1 } }, { type: 'user/message', data: { id: 'owner-request', source: { kind: 'user' }, content: [{ type: 'text', text: '本人要求跟进当前检查点' }] } }];
    return { id: (await f.rt.delegate({ worker: role, title: role, instruction: '本人交办' }, local)).workId };
  };
  const dueTemplate = async id => {
    const due = new Date(Date.now() - 1000), instance = (await f.rt.repos.taskTemplates.instancesOf(id)).find(row => row.status === 'pending');
    await f.rt.db.query('update pa24.task_template_instance set id = $2, due_at = $3 where id = $1', [instance.id, `${id}:${due.toISOString()}`, due]);
    await f.rt.repos.taskTemplates.update(id, { next_due_at: due }); return `${id}:${due.toISOString()}`;
  };
  const journal = async name => (await readFile(join(f.root, name), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(JSON.parse);
  const newWaiting = async child => f.rt.workerActions.run({ action: 'waiting_create', title: '等预算回复', dedupKey: 'mail-1', checkpointAt: new Date(Date.now() - 1000).toISOString() }, child);

  // Rows persisted before F45. No timer or dispatcher is needed to exercise
  // restart, cancellation, source changes and historical receipt lookup.
  const legacyRule = async ({ status = 'active', taskGuid } = {}) => {
    const id = 'rmd-legacy', due = new Date(Date.now() - 1000);
    await f.rt.repos.reminders.insertRule({
      id, kind: 'once', text: '旧提醒', record: { type: 'at', scheduledAt: due.toISOString() }, status,
      next_due_at: status === 'completed' ? null : due, time_zone: 'UTC', origin_expression: due.toISOString(),
      source: null, work_item_id: null, link_source_type: taskGuid ? 'task' : null,
      link_source_id: taskGuid ?? null, link_fingerprint: taskGuid ? 'old' : null,
    });
    return id;
  };
  const legacyOccurrence = async (ruleId, id) => {
    await f.rt.repos.reminders.insertOccurrence({ id, ruleId, dueAt: new Date(Date.now() - 1000) });
  };
  const reopen = async () => {
    await f.rt.stop();
    f.rt = f.make();
    await f.rt.bind(workspacePath);
    f.rt.transport = new FakeFeishuTransport('test');
    local = f.agents.get(await f.rt.openLocalSession());
  };

  it('完整规则去重、仅星期/时区变化可替换；skip 保留后继，stop 保留历史', async () => {
    const child = await worker('tasks');
    const args = { action: 'task_repeat_create', title: '检查预算', kind: 'weekly', time: '09:00:00', weekdays: [1], timeZone: 'Asia/Shanghai' };
    const created = await Promise.all(Array.from({ length: 5 }, () => f.rt.workerActions.run(args, child)));
    expect(new Set(created.map(row => row.templateId)).size).toBe(1);
    const first = created[0].templateId;
    const unchanged = await f.rt.workerActions.run({ action: 'task_repeat_update', templateId: first, weekdays: [1] }, child);
    expect(unchanged).toMatchObject({ templateId: first, reused: true }); expect(unchanged.oldTemplateStopped).toBeUndefined();
    const changed = await f.rt.workerActions.run({ action: 'task_repeat_update', templateId: first, weekdays: [2] }, child);
    expect(changed.templateId).not.toBe(first); expect((await f.rt.repos.taskTemplates.get(first)).status).toBe('stopped');
    const zoned = await f.rt.workerActions.run({ action: 'task_repeat_update', templateId: changed.templateId, timeZone: 'UTC' }, child);
    expect(zoned.templateId).not.toBe(changed.templateId);
    const before = (await f.rt.repos.taskTemplates.get(zoned.templateId)).next_due_at;
    await f.rt.workerActions.run({ action: 'task_repeat_skip', templateId: zoned.templateId }, child);
    const rows = await f.rt.repos.taskTemplates.instancesOf(zoned.templateId);
    expect(rows.map(row => row.status).sort()).toEqual(['pending', 'skipped']);
    expect((await f.rt.repos.taskTemplates.get(zoned.templateId)).next_due_at.getTime()).toBeGreaterThan(before.getTime());
    await f.rt.workerActions.run({ action: 'task_repeat_stop', templateId: zoned.templateId }, child);
    expect((await f.rt.repos.taskTemplates.instancesOf(zoned.templateId)).every(row => row.status === 'skipped')).toBe(true);
  });

  it('首实例失败回滚；远端成功/本地失败保留回执，后继与投影均可恢复', async () => {
    const child = await worker('tasks'), args = { action: 'task_repeat_create', title: '检查账单', kind: 'every', everySeconds: 60 };
    const repo = f.rt.repos.taskTemplates, insert = repo.insertInstance.bind(repo);
    repo.insertInstance = async () => { throw new Error('first instance unavailable'); };
    await expect(f.rt.workerActions.run(args, child)).rejects.toThrow('first instance unavailable'); expect(await repo.list('active')).toHaveLength(0);
    repo.insertInstance = insert;
    const { templateId } = await f.rt.workerActions.run(args, child), instanceId = await dueTemplate(templateId);
    const save = f.rt.repos.tasks.save.bind(f.rt.repos.tasks); let failed = false;
    f.rt.repos.tasks.save = async row => { if (!failed) { failed = true; throw new Error('projection failed'); } return save(row); };
    await f.rt.materializeTemplateInstances(); expect((await repo.instance(instanceId)).status).toBe('failed');
    await f.rt.materializeTemplateInstances(); expect((await repo.instance(instanceId)).status).toBe('generated');
    expect(await journal('lark.json.tasks.jsonl')).toHaveLength(1);
    expect((await repo.instancesOf(templateId)).filter(row => row.status === 'pending')).toHaveLength(1);
  });

  it('claim 后重启恢复；无回执 running 作为未知不重放，仍推进下一发生', async () => {
    const child = await worker('tasks'), { templateId } = await f.rt.workerActions.run({ action: 'task_repeat_create', title: '巡检', kind: 'every', everySeconds: 60 }, child);
    const first = await dueTemplate(templateId); await f.rt.repos.taskTemplates.claimDueInstances(new Date(), 5);
    await f.rt.stop(); f.rt = f.make(); await f.rt.bind(workspacePath); f.rt.transport = new FakeFeishuTransport('test');
    await f.rt.materializeTemplateInstances(); expect((await f.rt.repos.taskTemplates.instance(first)).status).toBe('generated');
    const second = await dueTemplate(templateId);
    const op = `ttask:${second}`; await f.rt.repos.operations.begin({ id: op, workItemId: 'pa24-system-templates', action: 'task.repeat_generate', params: { title: '巡检' } }); await f.rt.repos.operations.claim(op);
    await f.rt.materializeTemplateInstances();
    expect((await f.rt.repos.operations.get(op)).status).toBe('unknown'); expect((await f.rt.repos.taskTemplates.instance(second)).error).toContain('未知');
    expect((await f.rt.repos.taskTemplates.instancesOf(templateId)).some(row => row.status === 'pending')).toBe(true);
    expect(await journal('lark.json.tasks.jsonl')).toHaveLength(1);
  });

  it('后继提交失败不丢当前发生，成功操作恢复不重复远端写入', async () => {
    const child = await worker('tasks'), { templateId } = await f.rt.workerActions.run({ action: 'task_repeat_create', title: '同步报告', kind: 'every', everySeconds: 60 }, child);
    const id = await dueTemplate(templateId), repo = f.rt.repos.taskTemplates, insert = repo.insertInstance.bind(repo);
    repo.insertInstance = async () => { throw new Error('successor unavailable'); };
    await expect(f.rt.materializeTemplateInstances()).rejects.toThrow('successor unavailable');
    expect((await f.rt.repos.operations.get(`ttask:${id}`)).status).toBe('succeeded');
    repo.insertInstance = insert; await f.rt.materializeTemplateInstances();
    expect((await repo.instance(id)).status).toBe('generated'); expect((await repo.instancesOf(templateId)).filter(row => row.status === 'pending')).toHaveLength(1);
    expect(await journal('lark.json.tasks.jsonl')).toHaveLength(1);
  });

  it('同源等待唯一且原生计划唯一，tick 不询问；agent skill 只交付一次', async () => {
    const child = await worker('tasks'), results = await Promise.all(Array.from({ length: 5 }, () => newWaiting(child)));
    expect(new Set(results.map(row => row.waitingId)).size).toBe(1); expect(nativeCreates).toBe(1);
    await Promise.all([f.rt.dispatchWaitingCheckpoints(), f.rt.dispatchWaitingCheckpoints()]);
    expect((await f.rt.repos.waiting.get(results[0].waitingId)).ask_count).toBe(0); expect(await f.rt.repos.outbox.recent()).toHaveLength(0);
    const digest = await worker('digest'), planId = results[0].planId;
    expect(await f.rt.workerActions.run({ action: 'digest_build', planId }, digest)).toMatchObject({ agentTrack: true, skill: { name: 'waiting-followup' }, facts: { waiting: { title: '等预算回复' } } });
    await Promise.all(Array.from({ length: 3 }, () => f.rt.workerActions.run({ action: 'digest_deliver', planId, report: '预算回复收到了吗？来源：等待事项。可选择收到、继续等、改时间或取消。' }, digest)));
    const waiting = await f.rt.repos.waiting.get(results[0].waitingId); expect(waiting.ask_count).toBe(1); expect(waiting.checkpoint_at).toBeNull();
    expect((await f.rt.repos.outbox.recent()).filter(row => row.dedup_key.startsWith('digest:'))).toHaveLength(1);
    await f.rt.workerActions.run({ action: 'waiting_control', waitingId: waiting.id, op: 'received' }, child);
    expect((await f.rt.repos.outbox.recent()).find(row => row.dedup_key.startsWith('digest:')).status).toBe('expired');
    const replacement = await newWaiting(child); expect(replacement.waitingId).not.toBe(waiting.id);
    for (const op of ['keep', 'reschedule']) await expect(f.rt.workerActions.run({ action: 'waiting_control', waitingId: waiting.id, op, inSeconds: 300 }, child)).rejects.toThrow('当前为');
    expect((await newWaiting(child)).waitingId).toBe(replacement.waitingId);
  });

  it.each(['received', 'cancel'])('%s 与慢免打扰读取交叠时不新增过期询问', async op => {
    const child = await worker('tasks'), waiting = await newWaiting(child), digest = await worker('digest');
    await f.rt.workerActions.run({ action: 'digest_build', planId: waiting.planId }, digest);
    const entered = deferred(), release = deferred(); f.rt.silencePolicy.silentUntil = async () => { entered.resolve(); return release.promise; };
    const delivery = f.rt.workerActions.run({ action: 'digest_deliver', planId: waiting.planId, report: '收到了吗？' }, digest); const settled = delivery.catch(error => error);
    await entered.promise; await f.rt.workerActions.run({ action: 'waiting_control', waitingId: waiting.waitingId, op }, child); release.resolve(null);
    expect((await settled).message).toContain('已改变'); expect((await f.rt.repos.waiting.get(waiting.waitingId)).ask_count).toBe(0);
    expect((await f.rt.repos.outbox.recent()).filter(row => row.dedup_key.startsWith('digest:'))).toHaveLength(0);
  });

  it('免打扰延期为新原生检查点，通知事务失败不增加询问次数', async () => {
    const child = await worker('tasks'), waiting = await newWaiting(child), digest = await worker('digest');
    await f.rt.workerActions.run({ action: 'digest_build', planId: waiting.planId }, digest);
    const until = new Date(Date.now() + 3600000); f.rt.silencePolicy.silentUntil = async () => until;
    await expect(f.rt.workerActions.run({ action: 'digest_deliver', planId: waiting.planId, report: '收到了吗？' }, digest)).rejects.toThrow('免打扰');
    expect((await f.rt.repos.waiting.get(waiting.waitingId)).checkpoint_at.toISOString()).toBe(until.toISOString()); expect(nativeCreates).toBe(2);
    expect((await f.rt.repos.waiting.get(waiting.waitingId)).ask_count).toBe(0);
    f.rt.silencePolicy.silentUntil = async () => null;
    const second = await f.rt.workerActions.run({ action: 'waiting_create', title: '等新材料', dedupKey: 'mail-2', checkpointAt: new Date(Date.now() - 1000).toISOString() }, child), another = await worker('digest');
    await f.rt.workerActions.run({ action: 'digest_build', planId: second.planId }, another);
    const transaction = f.rt.db.withTransaction.bind(f.rt.db); let fail = true;
    f.rt.db.withTransaction = work => transaction(client => work({ query: async (sql, values) => { if (fail && sql.includes('insert into pa24.outbox')) { fail = false; throw new Error('outbox unavailable'); } return client.query(sql, values); } }));
    await expect(f.rt.workerActions.run({ action: 'digest_deliver', planId: second.planId, report: '材料收到了吗？' }, another)).rejects.toThrow('outbox unavailable');
    expect((await f.rt.repos.waiting.get(second.waitingId)).ask_count).toBe(0);
    await f.rt.workerActions.run({ action: 'digest_deliver', planId: second.planId, report: '材料收到了吗？' }, another);
    expect((await f.rt.repos.waiting.get(second.waitingId)).ask_count).toBe(1);
  });

  it('原生创建未知经重启恢复；旧同源多项报告歧义', async () => {
    const child = await worker('tasks'); nativeUnknown = true;
    await expect(newWaiting(child)).rejects.toThrow('native receipt lost');
    await f.rt.stop(); f.rt = f.make(); await f.rt.bind(workspacePath); f.rt.transport = new FakeFeishuTransport('test'); local = f.agents.get(await f.rt.openLocalSession()); nativeUnknown = false;
    const result = await newWaiting(await worker('tasks')); expect(result.reused).toBe(true); expect(nativeCreates).toBe(1);
    await f.rt.repos.waiting.insert({ id: 'historical-duplicate', title: '旧重复项', dedupKey: 'mail-1' });
    await expect(newWaiting(await worker('tasks'))).rejects.toThrow('多个历史活动项');
  });

  it.each(['feishu', 'wecom'])('%s 三类日历提醒按原归属取消，周期明确 all', async channel => {
    f.rt.config.calendarChannel = channel;
    const originalSources = effectiveSources(f.rt.config), other = effectiveSources({ ...f.rt.config, calendarChannel: channel === 'feishu' ? 'wecom' : 'feishu' }).entries[0];
    f.rt.config.sources = { ...originalSources, entries: [...originalSources.entries, other] };
    const child = await worker('reminders');
    for (const kind of ['once', 'daily', 'weekly']) {
      const request = { action: 'reminder_create', kind, text: `测试 ${kind}`, ...(kind === 'once' ? { afterSeconds: 300 } : { time: '09:00:00', ...(kind === 'weekly' ? { weekdays: [1, 3] } : {}) }) };
      const created = await f.rt.workerActions.run(request, child);
      const listed = await f.rt.workerActions.run({ action: 'reminder_list' }, child), row = listed.rules.find(row => row.ruleId === created.ruleId);
      expect(row).toMatchObject({ calendarChannel: channel, eventId: created.eventId, status: 'delegated', nextDueAt: null }); expect(row.firstStart).toBeTruthy();
      expect(listed.occurrences).toHaveLength(0);
      await expect(f.rt.workerActions.run({ action: 'reminder_snooze', ruleId: created.ruleId, seconds: 60, reason: '稍后' }, child)).rejects.toThrow('App 原生提醒');
      f.rt.config.calendarChannel = channel === 'feishu' ? 'wecom' : 'feishu';
      f.rt.config.sources.defaults.calendar = other.id;
      const canceled = await f.rt.workerActions.run({ action: 'reminder_cancel', ruleId: created.ruleId, reason: '本人取消整条规则' }, child);
      if (channel === 'wecom') {
        // The fixed get endpoint omits canceled schedules. Absence alone is
        // not a verified cancellation; retain the acceptance without replay.
        expect(canceled).toMatchObject({ pendingCancellation: true, verification: { state: 'unverified' } });
        expect((await f.rt.repos.reminders.getRule(created.ruleId)).status).toBe('delegated');
        expect(await f.rt.workerActions.run(request, child)).toMatchObject({ ruleId: created.ruleId, pendingCancellation: true });
      } else {
        expect((await f.rt.repos.reminders.getRule(created.ruleId)).status).toBe('stopped');
        expect(await f.rt.workerActions.run(request, child)).toMatchObject({ ruleId: created.ruleId, status: 'stopped', reused: true });
      }
      f.rt.config.calendarChannel = channel;
      f.rt.config.sources.defaults.calendar = originalSources.entries[0].id;
    }
    if (channel === 'wecom') {
      const calls = (await journal('wecom.json.calls.jsonl')).filter(row => row.args.includes('cancel'));
      expect(calls).toHaveLength(3); expect(JSON.parse(calls[0].args[calls[0].args.indexOf('--json') + 1]).repeat_mod).toBeUndefined();
      for (const row of calls.slice(1)) expect(JSON.parse(row.args[row.args.indexOf('--json') + 1]).repeat_mod).toEqual({ repeat_edit_type: 'all' });
    }
  });

  it('升级保留企微创建旧操作身份，同一事项重试不新增日程', async () => {
    f.rt.config.calendarChannel = 'wecom'; const child = await worker('calendar');
    const args = { summary: '旧版已建立', start: '2026-10-20T01:00:00.000Z', end: '2026-10-20T02:00:00.000Z' };
    // fafc67c 的 paramsKey 契约；先按旧 ID 留下一次真实 CLI 桩创建回执。
    const oldKey = `wecom\ncreate\n\n${args.summary}\n${args.start}\n${args.end}\nAsia/Shanghai\nnull`;
    const oldId = `wecom_calendar.create:${child.id}:${hash(oldKey)}`;
    const original = await f.rt.wecomChannels.wecomCalendarWrite(await f.rt.repos.workItems.get(child.id), 'create', args, oldId);
    const repeated = await f.rt.workerActions.run({ action: 'calendar_create', ...args }, child);
    expect(repeated).toMatchObject({ operationId: oldId, eventId: original.eventId, reused: true });
    expect(await journal('wecom.json.schedules.jsonl')).toHaveLength(1);
  });

  it('归档默认保留原生提醒；显式停止报告部分失败与剩余规则', async () => {
    const child = await worker('reminders');
    const one = await f.rt.workerActions.run({ action: 'reminder_create', text: '一', afterSeconds: 300 }, child);
    const two = await f.rt.workerActions.run({ action: 'reminder_create', text: '二', afterSeconds: 600 }, child);
    await f.rt.maintenance.tool({ action: 'archive_execute', confirmStop: true, stopRules: false }, local);
    expect((await f.rt.repos.reminders.getRule(one.ruleId)).status).toBe('delegated');
    const write = f.rt.calendarWrite.bind(f.rt); f.rt.calendarWrite = async (item, kind, args, id) => { if (args.eventId === two.eventId) throw new Error('platform unavailable'); return write(item, kind, args, id); };
    const result = await f.rt.maintenance.tool({ action: 'archive_execute', confirmStop: true, stopRules: true }, local);
    expect(result.rulesStopped).toBe(1); expect(result.failures).toHaveLength(1); expect(result.remaining.reminderRules.map(row => row.id)).toEqual([two.ruleId]);
    expect((await f.rt.repos.reminders.getRule(two.ruleId)).status).toBe('delegated');
  });

  it('旧计时入口及旧规则上的计时操作均明确拒绝，保留历史不新增实例', async () => {
    const child = await worker('reminders'), ruleId = await legacyRule();
    for (const args of [{ kind: 'every', everySeconds: 60 }, { kind: 'once', afterSeconds: 1, linkTaskGuid: 't' }, { kind: 'once', afterSeconds: 1, linkEventId: 'e' }]) {
      await expect(f.rt.workerActions.run({ action: 'reminder_create', text: '旧规则', ...args }, child)).rejects.toThrow('已退役');
    }
    for (const action of ['reminder_pause', 'reminder_resume', 'reminder_skip', 'reminder_snooze']) {
      await expect(f.rt.workerActions.run({ action, ruleId, seconds: 5, reason: '本人指令' }, child)).rejects.toThrow('已退役');
    }
    expect((await f.rt.workerActions.run({ action: 'reminder_list' }, child)).rules).toEqual([expect.objectContaining({ ruleId, status: 'active' })]);
    expect(await f.rt.repos.reminders.recentOccurrences()).toHaveLength(0);
  });

  it.each(['active', 'paused', 'completed', 'stopped'])('重复打开旧库停止 %s 规则并清理待发送意图，不重新投递', async status => {
    const ruleId = await legacyRule({ status });
    await legacyOccurrence(ruleId, 'due');
    const { row } = await f.rt.repos.outbox.enqueue({ dedupKey: 'reminder:due', channel: 'feishu', target: 'owner', kind: 'text', content: { text: '旧提醒' } });
    for (let attempt = 0; attempt < 2; attempt++) {
      await reopen();
      await f.rt.sendOutbox();
      expect(f.rt.transport.sent).toHaveLength(0);
      expect(await f.rt.repos.reminders.getRule(ruleId)).toMatchObject({
        status: 'stopped', next_due_at: null, record: { previousStatus: status, stopReason: expect.stringContaining('F45') },
      });
      expect(await f.rt.repos.reminders.recentOccurrences()).toEqual([expect.objectContaining({ id: 'due', status: 'canceled' })]);
      expect(await f.rt.repos.outbox.recent()).toEqual([expect.objectContaining({ id: row.id, status: 'expired', attempts: 0 })]);
    }
  });

  it('混有旧规则的账本重开后保留原生日历备份，不重建事件或本地实例', async () => {
    const created = await f.rt.workerActions.run({ action: 'reminder_create', text: '日历提醒', afterSeconds: 300 }, await worker('reminders'));
    const oldId = await legacyRule();
    await reopen();
    const listed = await f.rt.workerActions.run({ action: 'reminder_list' }, await worker('reminders'));
    expect(listed.rules).toContainEqual(expect.objectContaining({ ruleId: created.ruleId, eventId: created.eventId, status: 'delegated', nextDueAt: null }));
    expect(listed.rules).toContainEqual(expect.objectContaining({ ruleId: oldId, status: 'stopped', nextDueAt: null }));
    expect(listed.occurrences).toHaveLength(0);
    expect(await journal('lark.json.events.jsonl')).toHaveLength(1);
    expect(await f.rt.repos.outbox.recent()).toHaveLength(0);
  });

  it('旧派发入队后未回写投递键就中断，重开仍能核对历史发送，缺少回执时不推测', async () => {
    const ruleId = await legacyRule();
    await legacyOccurrence(ruleId, 'interrupted');
    await legacyOccurrence(ruleId, 'missing');
    const { row } = await f.rt.repos.outbox.enqueue({ dedupKey: 'reminder:interrupted', channel: 'feishu', target: 'owner', kind: 'text', content: { text: '旧提醒' } });
    await f.rt.repos.outbox.mark(row.id, { status: 'sent', messageId: 'sent-before-crash' });
    await reopen();
    const child = await worker('reminders');
    expect(await f.rt.workerActions.run({ action: 'reminder_status', occurrenceId: 'interrupted' }, child)).toMatchObject({
      ruleId, delivery: { status: 'sent', messageId: 'sent-before-crash' },
    });
    expect(await f.rt.workerActions.run({ action: 'reminder_status', occurrenceId: 'missing' }, child)).toMatchObject({
      ruleId, delivery: null, message: '未查到投递回执。',
    });
    expect(f.rt.transport.sent).toHaveLength(0);
  });

  it('旧库重开保留发送、未知和过期状态，按原实例查到最近 200 条以外的投递', async () => {
    const ruleId = await legacyRule({ status: 'completed' });
    const states = ['sent', 'unknown', 'expired'];
    for (const status of states) {
      await legacyOccurrence(ruleId, status);
      const dedupKey = `reminder:${status}`;
      await f.rt.repos.reminders.updateOccurrence(status, { status: 'sent', outbox_dedup_key: dedupKey });
      const { row } = await f.rt.repos.outbox.enqueue({ dedupKey, channel: 'feishu', target: 'owner', kind: 'text', content: { text: '旧提醒' } });
      await f.rt.repos.outbox.mark(row.id, { status, messageId: status === 'sent' ? 'old-receipt' : undefined });
    }
    await reopen();
    await f.rt.sendOutbox();
    expect(f.rt.transport.sent).toHaveLength(0);
    await f.rt.repos.outbox.enqueueGroup(Array.from({ length: 200 }, (_, i) => ({
      dedupKey: `later:${i}`, channel: 'feishu', target: 'owner', kind: 'text', content: { text: '后续消息' },
    })));
    const child = await worker('reminders');
    for (const status of states) {
      expect(await f.rt.workerActions.run({ action: 'reminder_status', occurrenceId: status }, child)).toMatchObject({
        ruleId, status: 'sent', delivery: { status, messageId: status === 'sent' ? 'old-receipt' : null },
        message: expect.stringContaining(status === 'sent' ? '仅代表平台接受，不代表已读' : '未确认投递成功'),
      });
    }
  });

  it('升级过期旧等待询问；控制取消新旧待投递意图而保留已发生历史', async () => {
    const child = await worker('tasks'), waiting = await newWaiting(child);
    for (const suffix of ['pending', 'sent', 'unknown']) {
      await f.rt.repos.outbox.enqueue({ dedupKey: `waiting:${waiting.waitingId}:${suffix}`, channel: 'feishu', target: 'owner', kind: 'text', content: { text: '旧询问' } });
      await f.rt.db.query('update pa24.outbox set status = $2 where dedup_key = $1', [`waiting:${waiting.waitingId}:${suffix}`, suffix]);
    }
    await f.rt.stop(); f.rt = f.make(); await f.rt.bind(workspacePath); local = f.agents.get(await f.rt.openLocalSession());
    const states = Object.fromEntries((await f.rt.repos.outbox.recent()).filter(row => row.dedup_key.startsWith('waiting:')).map(row => [row.dedup_key.split(':').at(-1), row.status]));
    expect(states).toEqual({ pending: 'expired', sent: 'sent', unknown: 'unknown' });
    await f.rt.repos.outbox.enqueue({ dedupKey: `waiting:${waiting.waitingId}:late`, channel: 'feishu', target: 'owner', kind: 'text', content: { text: '旧询问残留' } });
    await f.rt.workerActions.run({ action: 'waiting_control', waitingId: waiting.waitingId, op: 'cancel' }, await worker('tasks'));
    expect((await f.rt.repos.outbox.recent()).find(row => row.dedup_key.endsWith(':late')).status).toBe('expired');
  });

  it('后继仅失败一次也保留成功任务，重复 tick 修复实例而不重复创建', async () => {
    const child = await worker('tasks'), { templateId } = await f.rt.workerActions.run({ action: 'task_repeat_create', title: '一次事务故障', kind: 'every', everySeconds: 60 }, child);
    const id = await dueTemplate(templateId), repo = f.rt.repos.taskTemplates, insert = repo.insertInstance.bind(repo); let failed = false;
    repo.insertInstance = (...args) => { if (!failed) { failed = true; throw new Error('one successor failure'); } return insert(...args); };
    await f.rt.materializeTemplateInstances(); await f.rt.materializeTemplateInstances();
    expect(await repo.instance(id)).toMatchObject({ status: 'generated', task_id: `ttask:${id}` });
    expect(await journal('lark.json.tasks.jsonl')).toHaveLength(1);
    expect((await repo.instancesOf(templateId)).filter(row => row.status === 'pending')).toHaveLength(1);
  });

  it('停止后重启仍修复已确认远端任务的投影，不产生未来实例', async () => {
    const child = await worker('tasks'), { templateId } = await f.rt.workerActions.run({ action: 'task_repeat_create', title: '停止仍需回执', kind: 'every', everySeconds: 60 }, child);
    const id = await dueTemplate(templateId); f.rt.repos.tasks.save = async () => { throw new Error('projection unavailable'); };
    await f.rt.materializeTemplateInstances(); await f.rt.workerActions.run({ action: 'task_repeat_stop', templateId }, child);
    await f.rt.stop(); f.rt = f.make(); await f.rt.bind(workspacePath);
    await f.rt.materializeTemplateInstances();
    expect(await f.rt.repos.taskTemplates.instance(id)).toMatchObject({ status: 'generated', task_id: `ttask:${id}` });
    expect((await f.rt.db.query('select * from pa24.task where id = $1', [`ttask:${id}`])).rowCount).toBe(1);
    expect((await f.rt.repos.taskTemplates.instancesOf(templateId)).some(row => row.status === 'pending')).toBe(false);
    expect(await journal('lark.json.tasks.jsonl')).toHaveLength(1);
  });

  it('未来检查点不能由跳过 facts 的直接交付提前消费', async () => {
    const child = await worker('tasks'), waiting = await f.rt.workerActions.run({ action: 'waiting_create', title: '等明天', checkpointInSeconds: 86400 }, child), digest = await worker('digest');
    await expect(f.rt.workerActions.run({ action: 'digest_build', planId: waiting.planId }, digest)).rejects.toThrow('尚未到达');
    await expect(f.rt.workerActions.run({ action: 'digest_deliver', planId: waiting.planId, report: '提前询问' }, digest)).rejects.toThrow('尚未到达');
    expect((await f.rt.repos.waiting.get(waiting.waitingId)).ask_count).toBe(0); expect(await f.rt.repos.outbox.recent()).toHaveLength(0);
  });

  it('询问已入队但事项回执保存失败，自动停止后重试补齐实际结果', async () => {
    const waiting = await newWaiting(await worker('tasks')), digest = await worker('digest');
    await f.rt.workerActions.run({ action: 'digest_build', planId: waiting.planId }, digest);
    const update = f.rt.repos.workItems.update.bind(f.rt.repos.workItems); let failed = false;
    f.rt.repos.workItems.update = (id, patch) => { if (patch.result_ref && !failed) { failed = true; throw new Error('result ref unavailable'); } return update(id, patch); };
    await expect(f.rt.workerActions.run({ action: 'digest_deliver', planId: waiting.planId, report: '收到了吗？' }, digest)).rejects.toThrow('result ref unavailable');
    await f.rt.dispatchWaitingCheckpoints(); expect((await f.rt.repos.digests.getPlan(waiting.planId)).status).toBe('stopped');
    expect(await f.rt.workerActions.run({ action: 'digest_deliver', planId: waiting.planId, report: '重试' }, digest)).toMatchObject({ reused: true });
    expect(await f.rt.workerActions.run({ action: 'digest_build', planId: waiting.planId }, digest)).toMatchObject({ reused: true });
    expect((await f.rt.repos.workItems.get(digest.id)).result_ref.planId).toBe(waiting.planId);
    expect((await f.rt.repos.waiting.get(waiting.waitingId)).ask_count).toBe(1); expect(await f.rt.repos.outbox.recent()).toHaveLength(1);
  });

  it('旧提醒通知目标晚于公开取消才返回，不新增投递或复活实例', async () => {
    const child = await worker('reminders'), ruleId = await legacyRule({ status: 'completed' });
    await legacyOccurrence(ruleId, 'late');
    const entered = deferred(), release = deferred(); f.rt.config.notifyChannel = 'wecom';
    f.rt.wecomChannels.wecomOwnerUserid = async () => { entered.resolve(); await release.promise; return { userid: 'owner' }; };
    const notification = f.rt.notifyOwner('reminder:late', '旧提醒');
    await entered.promise;
    await f.rt.workerActions.run({ action: 'reminder_cancel', ruleId }, child);
    release.resolve();
    await expect(notification).rejects.toThrow('已停止');
    expect(await f.rt.repos.outbox.recent()).toHaveLength(0);
    expect(await f.rt.repos.reminders.occurrence('late')).toMatchObject({ status: 'canceled' });
  });

  it('归档盘点并停止已完成但仍在途的一次性提醒', async () => {
    const ruleId = await legacyRule({ status: 'completed' });
    await legacyOccurrence(ruleId, 'pending');
    expect((await f.rt.maintenance.tool({ action: 'archive_check' }, local)).externalPgReminders.reminderRules).toEqual([expect.objectContaining({ id: ruleId, status: 'completed' })]);
    const result = await f.rt.maintenance.tool({ action: 'archive_execute', confirmStop: true, stopRules: true }, local);
    expect(result).toMatchObject({ rulesStopped: 1, failures: [], remaining: { reminderRules: [], outboxPending: 0 } });
    expect(await f.rt.repos.reminders.getRule(ruleId)).toMatchObject({ status: 'stopped' });
    expect(await f.rt.repos.reminders.occurrence('pending')).toMatchObject({ status: 'canceled' });
    expect(await f.rt.repos.outbox.recent()).toHaveLength(0);
  });

  it.each(['pending', 'unknown'])('来源失效通知 %s 随公开取消清理或如实披露', async status => {
    const child = await worker('reminders'), ruleId = await legacyRule({ status: 'completed', taskGuid: 'legacy' });
    await legacyOccurrence(ruleId, 'changed');
    await f.rt.repos.reminders.updateOccurrence('changed', { status: 'canceled' });
    const { row } = await f.rt.repos.outbox.enqueue({ dedupKey: 'remindsrc:changed', channel: 'feishu', target: 'owner', kind: 'text', content: { text: '旧来源通知' } });
    await f.rt.repos.outbox.mark(row.id, { status });
    const result = await f.rt.workerActions.run({ action: 'reminder_cancel', ruleId }, child);
    expect(result).toMatchObject({ pendingCanceled: status === 'pending' ? 1 : 0, unresolvedSends: status === 'unknown' ? 1 : 0 });
    expect((await f.rt.repos.outbox.get(row.id)).status).toBe(status === 'pending' ? 'expired' : 'unknown');
    expect((await f.rt.maintenance.tool({ action: 'archive_check' }, local)).externalPgReminders.reminderRules).toHaveLength(status === 'unknown' ? 1 : 0);
  });

  it.each(['paused', 'completed'])('历史 %s 延期实例被公开取消后不能被晚到的写入复活', async status => {
    const child = await worker('reminders'), ruleId = await legacyRule({ status });
    await legacyOccurrence(ruleId, 'delayed');
    const patch = { status: 'pending', deferred_until: new Date(Date.now() + 60000) };
    await f.rt.repos.reminders.updateOccurrence('delayed', patch);
    await f.rt.workerActions.run({ action: 'reminder_cancel', ruleId }, child);
    await f.rt.repos.reminders.updateOccurrence('delayed', patch, 'pending');
    expect((await f.rt.repos.reminders.occurrence('delayed')).status).toBe('canceled');
    expect((await f.rt.maintenance.tool({ action: 'archive_check' }, local)).externalPgReminders.reminderRules).toHaveLength(0);
  });

  it('升级清理规则级旧通知，退役来源不阻断公开任务更新', async () => {
    const child = await worker('tasks'); const task = await f.rt.workerActions.run({ action: 'task_create', summary: '旧来源' }, child);
    const ruleId = await legacyRule({ taskGuid: task.guid, status: 'stopped' });
    await legacyOccurrence(ruleId, 'old-instance');
    for (const prefix of ['remindsrc', 'srccorr']) await f.rt.repos.outbox.enqueue({ dedupKey: `${prefix}:${ruleId}:fingerprint`, channel: 'feishu', target: 'owner', kind: 'text', content: { text: '旧来源通知' } });
    expect((await f.rt.maintenance.tool({ action: 'archive_check' }, local)).externalPgReminders.reminderRules).toHaveLength(1);
    await reopen();
    expect((await f.rt.repos.outbox.recent()).every(row => row.status === 'expired')).toBe(true);
    const updated = await f.rt.workerActions.run({ action: 'task_update', guid: task.guid, summary: '最新来源' }, await worker('tasks'));
    expect(updated.guid).toBe(task.guid); expect((await f.rt.repos.tasks.byGuid(task.guid)).summary).toBe('最新来源');
    expect((await f.rt.repos.outbox.recent()).every(row => row.status === 'expired')).toBe(true);
  });

  it('来源变更时停止旧规则，待发和已发实例各通知一次，公开取消一并清理', async () => {
    const child = await worker('tasks'), task = await f.rt.workerActions.run({ action: 'task_create', summary: '原来源' }, child);
    const ruleId = await legacyRule({ taskGuid: task.guid });
    await legacyOccurrence(ruleId, 'sent');
    await f.rt.repos.reminders.updateOccurrence('sent', { status: 'sent' });
    await f.rt.workerActions.run({ action: 'task_update', guid: task.guid, summary: '新来源' }, child);
    expect((await f.rt.repos.reminders.getRule(ruleId)).status).toBe('stopped');
    const notices = await f.rt.repos.outbox.recent();
    expect(notices).toHaveLength(2);
    for (const prefix of ['remindsrc', 'srccorr']) {
      expect(notices).toContainEqual(expect.objectContaining({ status: 'pending', dedup_key: expect.stringContaining(`${prefix}:${ruleId}:`) }));
    }
    const result = await f.rt.workerActions.run({ action: 'reminder_cancel', ruleId }, await worker('reminders'));
    expect(result.pendingCanceled).toBe(2);
    expect((await f.rt.repos.outbox.recent()).map(row => row.status)).toEqual(['expired', 'expired']);
  });

  it('来源更正目标解析晚于公开取消，业务更新收口但不新增通知', async () => {
    const child = await worker('tasks'), cancelChild = await worker('reminders');
    const task = await f.rt.workerActions.run({ action: 'task_create', summary: '来源竞态' }, child);
    const ruleId = await legacyRule({ taskGuid: task.guid });
    const entered = deferred(), release = deferred(); f.rt.config.notifyChannel = 'wecom';
    f.rt.wecomChannels.wecomOwnerUserid = async () => { entered.resolve(); await release.promise; return { userid: 'owner' }; };
    const updating = f.rt.workerActions.run({ action: 'task_update', guid: task.guid, summary: '新标题' }, child); await entered.promise;
    await f.rt.workerActions.run({ action: 'reminder_cancel', ruleId }, cancelChild); release.resolve(); await updating;
    expect((await f.rt.repos.tasks.byGuid(task.guid)).summary).toBe('新标题'); expect(await f.rt.repos.outbox.recent()).toHaveLength(0);
    expect((await f.rt.repos.reminders.getRule(ruleId)).status).toBe('stopped');
  });

});

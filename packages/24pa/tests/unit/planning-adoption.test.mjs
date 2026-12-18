import { describeStorage } from '../helpers/storage-suites.mjs';
import { beforeEach, afterEach, expect, it } from 'vitest';
import { chmod } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fixture, join, readFile, writeFile } from '../helpers/runtime.mjs';
import { FakeFeishuTransport } from '../../lib/feishu.js';
import { startPgCluster } from '../helpers/pg.mjs';

for (const channel of ['feishu', 'wecom']) describeStorage(`规划采纳公开 Runtime (%s/${channel})`, backend => {
  let f, cluster, workspacePath, local;
  const start = new Date(Date.now() + 86400000); start.setUTCHours(1, 0, 0, 0);
  const at = minutes => new Date(start.getTime() + minutes * 60000).toISOString();
  const blocks = [
    { summary: '首块', start: at(0), end: at(60) },
    { summary: '重叠块', start: at(30), end: at(90) },
  ];
  const stubName = channel === 'feishu' ? 'lark' : 'wecom';
  beforeEach(async () => {
    f = await fixture({ cliTimeoutMs: 10000 });
    for (const [name, variable] of [['lark', 'PA24_LARK_STUB_STATE'], ['wecom', 'PA24_WECOM_STUB_STATE']]) {
      const state = join(f.root, name + '.json'), bin = join(f.root, name + '-cli');
      await writeFile(state, JSON.stringify({ ownerOpenId: 'owner' })); await writeFile(bin, '#!/usr/bin/env node\nprocess.env.' + variable + '=' + JSON.stringify(state) + ';\nawait import(' + JSON.stringify(resolve('tests/helpers/stub-' + name + '-cli.mjs')) + ');\n'); await chmod(bin, 0o755); f.options[name + 'CliBin'] = bin;
    }
    if (backend === 'postgres') { cluster = await startPgCluster(); f.options.env.PA24_E_TEST_DSN = cluster.dsn; }
    workspacePath = await f.workspace('a', { mode: 'feishu', ownerOpenId: 'owner', folderToken: 'folder', tasklistId: 'list', calendarId: 'cal', calendarChannel: channel, maxWorkers: 8, enabledWorkers: ['calendar'], ...(backend === 'postgres' ? { storage: 'postgres', pgDsnEnv: 'PA24_E_TEST_DSN' } : {}) });
    await f.rt.bind(workspacePath); f.rt.transport = new FakeFeishuTransport('test'); local = f.agents.get(await f.rt.openLocalSession());
  });
  afterEach(async () => { await f?.cleanup(); await cluster?.stop(); cluster = null; });
  const worker = async () => ({ id: (await f.rt.delegate({ worker: 'calendar', title: '采纳选定时间块', instruction: '本人明确采纳所选时间块' }, local)).workId });
  const adopt = (child, selected = blocks) => f.rt.workerActions.run({ action: 'plan_adopt', blocks: selected }, child);
  const remote = async () => (await readFile(join(f.root, stubName + '.json.' + (channel === 'feishu' ? 'events' : 'schedules') + '.jsonl'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(JSON.parse);
  const fault = command => writeFile(join(f.root, stubName + '.json'), JSON.stringify({ ownerOpenId: 'owner', failNext: { command } }));

  it('远端已写而回执落盘失败保留占用，重启/换事项不重复，核对成功沿原身份续办', async () => {
    const child = await worker(), update = f.rt.repos.operations.update.bind(f.rt.repos.operations); let fail = true;
    f.rt.repos.operations.update = (id, patch) => { if (fail && patch.receipt?._externalResult) { fail = false; throw new Error('receipt storage unavailable'); } return update(id, patch); };
    const first = await adopt(child); expect(first).toMatchObject({ adopted: 0, unknown: 1, failed: 1 }); expect(first.results[1].skipped).toBe('unknown_conflict'); expect(await remote()).toHaveLength(1);
    const operationId = first.results[0].operationId; expect((await f.rt.repos.operations.get(operationId)).status).toBe('unknown');
    const acceptedInputs = f.nativeInputs.size;
    await f.rt.stop(); f.rt = f.make(); await f.rt.bind(workspacePath); f.rt.transport = new FakeFeishuTransport('test'); local = f.agents.get(await f.rt.openLocalSession());
    // This worker has no durable completed turn. Recovery must not replay its
    // actions; unknown external writes must be reconciled before continuation.
    expect((await f.rt.repos.workItems.get(child.id)).status).toBe('needs_reconciliation');
    expect(f.nativeInputs.size).toBe(acceptedInputs);
    await expect(adopt(child, [blocks[0]])).rejects.toThrow('不是运行中的 Worker');
    await f.rt.workControls.tool({ action: 'stop', workId: child.id }, local);
    await expect(f.rt.workControls.tool({ action: 'continue', workId: child.id, instruction: '本人确认继续核对原操作，未知结果不能重发。' }, local)).rejects.toThrow('未知外部操作');
    expect((await adopt(await worker(), [blocks[1]])).results[0].skipped).toBe('unknown_conflict');
    // Explicit maintenance reconciliation after reading the real CLI journal;
    // the application must consume that durable result, never re-send it.
    const [actual] = await remote(), eventId = actual.event_id ?? actual.schedule_id;
    await f.rt.repos.operations.update(operationId, { status: 'succeeded', receipt: { eventId, kind: 'create' } });
    await f.rt.workControls.tool({ action: 'continue', workId: child.id, instruction: '原操作已核对成功，只修复关联，不重做。' }, local);
    f.rt.config.timeZone = 'UTC'; expect((await adopt(child, [blocks[0]])).results[0].error).toContain('不能改投'); f.rt.config.timeZone = 'Asia/Shanghai';
    expect((await adopt(child, [blocks[0]])).results[0]).toMatchObject({ outcome: 'succeeded', eventId, operationId }); expect(await remote()).toHaveLength(1);
  });

  it('确定拒绝释放时段，后续重叠块正常成功', async () => {
    await fault('calendar.create'); const result = await adopt(await worker());
    expect(result).toMatchObject({ adopted: 1, unknown: 0, failed: 1 }); expect(result.results.map(r => r.outcome)).toEqual(['failed', 'succeeded']); expect(await remote()).toHaveLength(1);
  });

  it('CLI 在原处不可执行时采纳按明确未执行记：冲突核对先失败，不写操作记录、不记未知，修好后同一事项可重试', async () => {
    const child = await worker(), bin = f.options[stubName + 'CliBin'];
    await chmod(bin, 0o644);
    const refused = await adopt(child, [blocks[0]]);
    expect(refused).toMatchObject({ adopted: 0, unknown: 0, failed: 1 });
    expect(refused.results[0]).toMatchObject({ outcome: 'failed', error: '日历同步不完整，无法确认冲突；已有未知操作保持待核对，请恢复同步后沿原操作续办。' });
    expect(await f.rt.repos.operations.calendarCreatesForWork(child.id)).toHaveLength(0); expect(await remote()).toHaveLength(0);
    await chmod(bin, 0o755);
    const retry = await adopt(child, [blocks[0]]); expect(retry.results[0].outcome).toBe('succeeded'); expect(await remote()).toHaveLength(1);
  });

  it('确认实际未写后，同一未知操作可安全续办且身份不变', async () => {
    await fault('calendar.create_unknown'); const child = await worker(), first = await adopt(child, [blocks[0]]), operationId = first.results[0].operationId;
    expect(first.unknown).toBe(1); expect(await remote()).toHaveLength(0);
    // Operator verified no remote event. No automatically inferred retry.
    await f.rt.repos.operations.update(operationId, { status: 'failed', error: '维护核对：确定未写入' });
    const retry = await adopt(child, [blocks[0]]); expect(retry.results[0]).toMatchObject({ operationId, outcome: 'succeeded' }); expect(await remote()).toHaveLength(1);
  });

  it('已存远端回执但本地投影失败，同项重试修复投影且不被自身日程挡住', async () => {
    const child = await worker(), save = f.rt.repos.calendar.upsertEvent.bind(f.rt.repos.calendar); let failed = false;
    f.rt.repos.calendar.upsertEvent = (...args) => { if (!failed) { failed = true; throw new Error('projection unavailable'); } return save(...args); };
    const first = await adopt(child); expect(first.unknown).toBe(1); expect(first.results[1].skipped).toBe('unknown_conflict');
    const retry = await f.rt.workerActions.run({ action: 'plan_adopt', blocks: [blocks[0]], calendarId: channel === 'wecom' ? 'wecom' : 'cal' }, child); expect(retry.adopted).toBe(1); expect(retry.results[0].operationId).toBe(first.results[0].operationId); expect(await remote()).toHaveLength(1);
  });

  it('升级认领旧渠道创建身份，已存回执的投影故障沿原操作恢复', async () => {
    const child = await worker(), item = await f.rt.repos.workItems.get(child.id), save = f.rt.repos.calendar.upsertEvent.bind(f.rt.repos.calendar);
    f.rt.repos.calendar.upsertEvent = async () => { throw new Error('old projection failure'); };
    await expect(f.rt.calendarWrite(item, 'create', { ...blocks[0], calendarId: channel === 'wecom' ? 'wecom' : 'cal' })).rejects.toThrow('old projection failure');
    const [original] = await f.rt.repos.operations.calendarCreatesForWork(child.id); expect(original.receipt._externalResult).toBeTruthy();
    f.rt.repos.calendar.upsertEvent = save;
    const repaired = await adopt(child, [blocks[0]]); expect(repaired).toMatchObject({ adopted: 1, unknown: 0 });
    expect(repaired.results[0].operationId).toBe(original.id); expect(await remote()).toHaveLength(1);
    expect((await f.rt.repos.operations.calendarCreatesForWork(child.id))).toHaveLength(1);
    if (channel === 'wecom') f.rt.config.calendarChannel = 'feishu';
    const otherTarget = await f.rt.workerActions.run({ action: 'plan_adopt', calendarId: 'different-cal', blocks: [blocks[0]] }, child);
    expect(otherTarget).toMatchObject({ adopted: 0, unknown: 1 }); expect(otherTarget.results[0].error).toContain('不能改投');
    expect(await remote()).toHaveLength(1);
  });

});

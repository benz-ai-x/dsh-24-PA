import { formatLocalWallTime } from '../../lib/calendar-time.js';
import { afterEach, expect, it } from 'vitest';
import { chmod } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { apply } from '../../lib/tools.js';
import { fixture, join, readFile, writeFile } from '../helpers/runtime.mjs';
import { installToolRuntime, executeTool } from '../helpers/tool-runtime.mjs';

const cleanups = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

async function setup() {
  const f = await fixture();
  cleanups.push(f.cleanup);
  const state = join(f.root, 'wecom.json'), bin = join(f.root, 'wecom-cli');
  await writeFile(state, JSON.stringify({ ownerUserid: 'wou_owner' }));
  await writeFile(bin, '#!/usr/bin/env node\nprocess.env.PA24_WECOM_STUB_STATE=' + JSON.stringify(state) + ';\nawait import(' + JSON.stringify(resolve('tests/helpers/stub-wecom-cli.mjs')) + ');\n');
  await chmod(bin, 0o755);
  f.options.wecomCliBin = bin;
  const workspace = await f.workspace('calendar', { storage: 'sqlite', mode: 'feishu', ownerOpenId: 'owner',
    tasklistId: 'list', folderToken: 'folder', enabledWorkers: ['calendar'], calendarChannel: 'wecom' });
  await f.rt.bind(workspace);
  const lead = f.agents.get(await f.rt.openLocalSession());
  const { workId } = await f.rt.delegate({ worker: 'calendar', title: '查看今天的日程', instruction: '只查企微日程' }, lead);
  const agent = f.agents.get(workId), ctx = new Context();
  await installToolRuntime(ctx);
  cleanups.push(() => ctx.fiber.dispose());
  agent.ctx = ctx;
  await f.rt.workerRuns.attach(agent);
  apply({ get: () => f.rt, on: () => {}, effect: fn => fn(), tools: ctx.tools, systemPrompt: { section: () => () => {} } });
  let sequence = 0;
  const call = async (args = { action: 'calendar_sources' }) => {
    const result = await executeTool(ctx, { name: 'pa24_work', agent, callId: 'source-' + sequence++, arguments: args, signal: new AbortController().signal });
    expect(result.isError, JSON.stringify(result)).toBe(false);
    return result.value;
  };
  return { ...f, state, workspace, call, calls: () => readFile(state + '.calls.jsonl', 'utf8') };
}

it('核验前后均能从同一日程交办列举来源并继续读取，失效时只保留上次核验时间', async () => {
  const f = await setup(), id = 'legacy-calendar-wecom';
  const entry = result => result.entries.find(row => row.id === id);
  expect(entry(await f.call())).toMatchObject({ previousCheckAt: null, status: 'pending', evidence: null });
  const proof = await f.rt.workspaceSources.registry.check(id);
  expect(proof.state).toBe('verified');
  const before = await f.calls();
  expect(entry(await f.call())).toMatchObject({ previousCheckAt: proof.checkedAt, status: 'verified', evidence: proof });
  expect(await f.calls()).toBe(before);

  const now = Date.now(), wall = minutes => formatLocalWallTime(new Date(now + minutes * 60000), 'Asia/Shanghai');
  await writeFile(f.state + '.schedules.jsonl', JSON.stringify({ schedule_id: 's1', subject: '设计评审',
    begin_time: wall(3), end_time: wall(33), attendees: [], timezone: { timezone_id: 'Asia/Shanghai' } }) + '\n');
  const window = { action: 'calendar_query', sourceId: id, from: new Date(now).toISOString(), to: new Date(now + 3600000).toISOString() };
  expect(await f.call(window)).toMatchObject({ count: 1, events: [{ summary: '设计评审' }], sources: [{ sourceId: id }] });
  const previous = entry(await f.call()).previousCheckAt;
  await writeFile(f.state, JSON.stringify({ ownerUserid: 'wou_owner', botId: 'other-bot' }));
  expect((await f.rt.connectionDiagnostics.verifyWecom()).identity.state).toBe('error');
  expect(entry(await f.call())).toMatchObject({ previousCheckAt: previous, status: 'pending', evidence: null });
  const reopened = f.make();
  await reopened.bind(f.workspace);
  expect(entry(await reopened.workspaceSources.registry.list())).toMatchObject({ previousCheckAt: previous, status: 'pending', evidence: null });
});

it('历史来源被移除后仍能通过 DSH 列举，日期保持数据库原值，不重新启用', async () => {
  const f = await setup();
  const config = (await f.rt.workspaceSources.registry.list()).config;
  const history = { ...config.entries[0], id: 'former', name: '旧日历' };
  await f.rt.repos.sources.synchronize({ ...config, entries: [...config.entries, history] });
  await f.rt.workspaceSources.registry.synchronize();
  const row = await f.rt.repos.sources.get(history.id);
  expect(row.removed).toBe(true);
  const result = await f.call();
  expect(result.entries.some(source => source.id === history.id)).toBe(false);
  expect(result.removed).toContainEqual({ ...row, created_at: row.created_at.toISOString(), updated_at: row.updated_at.toISOString() });
});

it('只有本次读取完整且确实为空时才报告零条，缺字段、分页、无权限分别说明', async () => {
  const f = await setup(), now = Date.now();
  const query = { action: 'calendar_query', sourceId: 'legacy-calendar-wecom',
    from: new Date(now).toISOString(), to: new Date(now + 3600000).toISOString() };
  const read = async state => {
    await writeFile(f.state, JSON.stringify({ ownerUserid: 'wou_owner', ...state }));
    await f.call();
    return f.call(query);
  };
  expect(await read({})).toMatchObject({ complete: true, fresh: true, total: 0, events: [] });
  const missing = await read({ calendarListResponse: {} });
  const partial = await read({ calendarListResponse: { schedule_list: [], schedule_list_count: 0, has_more: true } });
  const denied = await read({ calendarUnauthorized: true });
  for (const result of [missing, partial, denied]) {
    expect(result).toMatchObject({ complete: false, fresh: false, total: null });
    expect(result.message).toContain('不能据此断言没有日程');
  }
  expect(missing.sources[0].state).toBe('failed');
  expect(partial.sources[0].state).toBe('partial');
  expect(denied.sources[0].state).toBe('failed');
  expect(new Set([missing, partial, denied].map(row => row.sources[0].reason)).size).toBe(3);
});

it('日历忙闲只返回占用时间的事项，原事件列表仍包括空闲日程', async () => {
  const f = await setup();
  const events = [{ summary: '会议', freeBusy: 'busy' }, { summary: '纪念日', freeBusy: 'free' }];
  f.rt.workspaceSources.calendar.all = async () => ({ events: structuredClone(events) });
  const result = await f.call({ action: 'calendar_busy', from: '2026-12-15T00:00:00Z', to: '2026-12-16T00:00:00Z' });
  expect(result).toMatchObject({ events, busy: [events[0]] });
});

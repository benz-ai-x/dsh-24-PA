import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { chmod, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { createWeeklyScheduleRecord, ScheduleId } from '@deepseek-ai/dsh-schedule';
import { apply } from '../../lib/tools.js';
import { fixture, join, writeFile } from '../helpers/runtime.mjs';
import { installToolRuntime, executeTool } from '../helpers/tool-runtime.mjs';
import { desktopCommit, desktopRead } from '../../lib/desktop-journal.js';
import { desktopHandoff } from '../../lib/desktop-handoff.js';
import { extractNote } from '../../lib/desktop-intent.js';
import { localDay } from '../../lib/calendar-time.js';
import { readLedgerOwner } from '../../lib/repo/ledger.js';

let f, scope, toolContext, nativeRows, active, file;
const event = { id: 'e', kind: 'event', title: '选题会', date: '2099-12-14', time: '16:00', end: '16:30', target: 'feishu' };
const todo = { id: 't', kind: 'todo', title: '整理反馈', date: '2099-12-14', time: '17:00', target: 'feishu' };
const brief = { id: 'b', kind: 'brief', title: '工作晨报', repeat: 'weekdays', time: '08:00', target: 'feishu' };
beforeEach(async () => {
  f = await fixture({ env: { PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: 'app', PA24_FEISHU_APP_SECRET: 'fixture-secret' } });
  active = true;
  nativeRows = [];
  const native = { create: async (sessionId, input) => {
    const record = createWeeklyScheduleRecord(ScheduleId('test-native-' + randomUUID()), input.prompt, input.weekly, Date.now(), input.title);
    const row = { ...record, status: 'active', sessionId };
    nativeRows.push(row);
    return row;
  }, catalog: async () => structuredClone(nativeRows) };
  const get = f.ctx.get;
  f.ctx.get = name => name === 'schedule' ? native : get(name);
  file = join(f.root, 'lark.json');
  const bin = join(f.root, 'lark-cli');
  await writeFile(file, JSON.stringify({ ownerOpenId: 'owner', appId: 'app' }));
  await writeFile(bin, '#!/usr/bin/env node\nprocess.env.PA24_LARK_STUB_STATE=' + JSON.stringify(file) + ';\nawait import(' + JSON.stringify(resolve('tests/helpers/stub-lark-cli.mjs')) + ');\n');
  await chmod(bin, 0o755);
  f.options.larkCliBin = bin;
  await f.rt.bind(await f.workspace('desktop', { mode: 'feishu', ownerOpenId: 'owner', folderToken: 'folder', tasklistId: 'list',
    maxWorkers: 8, enabledWorkers: ['reminders', 'skill', 'digest', 'calendar', 'tasks'], extraBusinessSkills: ['daily-planning'] }));
  const sessionId = await f.rt.openLocalSession(), db = f.rt.dbRef, ledger = await readLedgerOwner(db);
  scope = { db, sessionId, workspaceId: ledger.workspace_id, owner: 'owner', planSessionId: f.rt.accessSessionId,
    active: () => { if (!active) throw new Error('撤权'); } };
  toolContext = new Context();
  await installToolRuntime(toolContext);
  apply({ get: () => f.rt, on: () => {}, effect: fn => fn(), tools: { register: value => {
    if (value.name === 'pa24_work') toolContext.tools.register(value);
    return () => {};
  } }, systemPrompt: { section: () => () => {} } });
  await desktopCommit(scope, { expectedRevision: 0, items: [event, todo, brief], origin: 'chat', requestId: randomUUID(), label: '创建安排' });
});
afterEach(async () => { vi.restoreAllMocks(); await toolContext?.fiber.dispose(); await f?.cleanup(); });

const request = (item, expectedRevision = 1) => ({ id: item.id, workspaceBinding: f.rt.workspaceBinding, requestId: randomUUID(), expectedRevision });
const act = args => f.rt.desktopWorkspace(args);
const preview = async input => (await act({ ...input, op: 'preview' })).preview;
const submit = (input, shown) => act({ ...input, op: 'confirm', confirm: true, fingerprint: shown.fingerprint });
const calls = async () => (await readFile(file + '.calls.jsonl', 'utf8')).trim().split('\n').map(line => JSON.parse(line).args);
function worker(workId) {
  const child = f.agents.get(workId);
  child.session.ownEvents().push(...[{ type: 'turn/start', data: { turn: 1 } }, { type: 'user/message', data: f.nativeInputs.get('start-' + workId) },
    { type: 'step/start', data: { turn: 1, step: 1 } }].map(row => ({ ...row, time: Date.now() })));
  return args => executeTool(toolContext, { callId: randomUUID(), name: 'pa24_work', arguments: args,
    agent: child, signal: new AbortController().signal });
}

it('工作日晨报先展示本人、时间、费用，再确认唯一创建与启用。重放不会重复创建或投递', async () => {
  const input = request(brief), shown = await preview(input);
  expect(shown.details.join(' ')).toMatch(/周一至周五.*08:00.*本人.*费用/);
  expect(nativeRows).toHaveLength(0);
  expect(await f.rt.repos.digests.listPlans()).toEqual([]);
  await expect(submit(input, { fingerprint: 'wrong' })).rejects.toThrow();
  const accepted = await submit(input, shown);
  expect(accepted.receipt).toMatchObject({ status: 'enabled', planId: expect.any(String) });
  expect((await submit(input, shown)).receipt).toEqual(accepted.receipt);
  expect(nativeRows).toHaveLength(1);
  const rows = await f.rt.repos.digests.listPlans();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ skill: 'daily-planning', schedule_spec: { weekly: { weekdays: [1, 2, 3, 4, 5] } } });
});

it('晨报无账号时也能预览当地时间、当天草稿和费用。缺授权确认不执行，暂缓企微不影响飞书草稿', async () => {
  const today = localDay(new Date(), 'Asia/Shanghai').date;
  const morning = { ...brief, repeat: 'daily', time: '23:59' };
  const tomorrow = localDay(today, 'Asia/Shanghai', 1).date;
  await desktopCommit(scope, { expectedRevision: 1, origin: 'panel', requestId: randomUUID(), label: '核对时间',
    items: [morning, { ...event, date: today }, { ...todo, date: tomorrow, title: '选题会' },
      { kind: 'access', id: 'wecom', target: 'wecom', title: '企微', paused: true }] });
  const input = request(morning, 2);
  f.rt.config.mode = 'demo';
  const shown = await preview(input);
  expect(shown).toMatchObject({ blocked: true, fingerprint: '' });
  expect(shown.details.join(' ')).toMatch(/每天 23:59.*飞书本人.*选题会.*费用.*环境与接入/);
  await expect(submit(input, shown)).rejects.toThrow();
  expect(nativeRows).toHaveLength(0);
  f.rt.config.mode = 'feishu';
  const valid = await preview(input);
  expect(valid.blocked).not.toBe(true);
  expect(nativeRows).toHaveLength(0);
});

it('笔记原文变更使候选失效，先暂缓飞书则不能预览或执行已排队的待办', async () => {
  const note = { id: 'd-note', kind: 'note', title: '确认场地', body: '周五确认场地' };
  const access = { id: 'a', kind: 'access', target: 'feishu', title: '飞书', paused: true };
  const extracted = { ...extractNote({ items: [note] }, note)[1], target: 'feishu' };
  const change = (revision, ...items) => desktopCommit(scope, { expectedRevision: revision,
    origin: 'panel', requestId: randomUUID(), label: '核对原文', items });
  await change(1, note, extracted, access);
  await expect(preview(request(extracted, 2))).rejects.toThrow(/暂缓/);
  await change(2, { ...note, body: '不再需要场地' }, extracted);
  await expect(preview(request(extracted, 3))).rejects.toThrow(/笔记已修改/);
  await change(3, note, extracted);
  const input = request(extracted, 4), shown = await preview(input);
  const accepted = await submit(input, shown);
  await change(5, ...accepted.state.items, access);
  const result = await worker(accepted.receipt.workId)({ action: 'task_create' });
  expect(result.value).toMatchObject({ status: 'rejected', businessExecuted: false });
  expect((await calls()).filter(args => args[2] === 'create')).toHaveLength(0);
});

it.each([[event, 'calendar_create'], [todo, 'task_create']])('只有固定参数的本人确认可交给 Worker 创建、读回和复用 %s', async (item, action) => {
  const input = request(item), shown = await preview(input);
  expect((await desktopRead(scope)).revision).toBe(1);
  await expect(submit(input, { fingerprint: 'fake' })).rejects.toThrow();
  const first = await submit(input, shown);
  const { workId } = first.receipt;
  expect(first.receipt.status).toBe('processing');
  const execute = worker(workId);
  const forged = await execute({ action, summary: '另外办一件事' });
  expect(forged.value).toMatchObject({ status: 'rejected', businessExecuted: false });
  const result = await execute({ action });
  expect(result.isError, JSON.stringify(result)).toBe(false);
  const accepted = await act({ ...input, op: 'inspect' });
  expect(accepted.receipt, JSON.stringify(result)).toMatchObject({ workId, status: 'verified', objectId: expect.any(String) });
  await execute({ action });
  expect((await submit(input, shown)).receipt).toEqual(accepted.receipt);
  expect((await calls()).filter(args => args[2] === 'create')).toHaveLength(1);
});

it('两个窗口先后确认，平台接收待办但回执丢失，检查只返回原操作而不补发', async () => {
  const first = request(todo), second = request(todo);
  const a = await preview(first), b = await preview(second);
  const accepted = await submit(first, a);
  const repeated = await submit(second, b);
  expect(repeated.receipt.workId).toBe(accepted.receipt.workId);
  await writeFile(file, JSON.stringify({ ownerOpenId: 'owner', appId: 'app', loseNext: { command: 'task.create' } }));
  const execute = worker(accepted.receipt.workId);
  await execute({ action: 'task_create' });
  const receipt = (await act({ ...first, op: 'inspect' })).receipt;
  expect(receipt).toMatchObject({ status: 'unknown', workId: accepted.receipt.workId, operationId: expect.any(String) });
  expect((await submit(first, a)).receipt).toEqual(receipt);
  expect((await calls()).filter(args => args[2] === 'create')).toHaveLength(1);
});

it('会话归属和业务角色变化时，不执行已排队的动作', async () => {
  const input = request(event), shown = await preview(input);
  const accepted = await submit(input, shown);
  const execute = worker(accepted.receipt.workId);
  f.rt.config.enabledWorkers = ['tasks'];
  const result = await execute({ action: 'calendar_create' });
  expect(result.isError || result.value?.businessExecuted === false).toBeTruthy();
  expect((await calls()).filter(args => args[2] === 'create')).toHaveLength(0);
});

it('撤权、旧修订和未确认的请求不提交，旧预览不能覆盖其他窗口的操作', async () => {
  const input = request(todo), shown = await preview(input);
  await expect(act({ ...input, op: 'confirm', fingerprint: shown.fingerprint })).rejects.toThrow();
  active = false;
  await expect(desktopHandoff(f.rt, scope, { ...input, op: 'confirm', confirm: true, fingerprint: shown.fingerprint })).rejects.toThrow(/撤权/);
  active = true;
  await desktopCommit(scope, { items: [{ ...todo, done: true }], origin: 'panel', requestId: randomUUID(), label: '完成', expectedRevision: 1 });
  await expect(submit(input, shown)).rejects.toThrow();
  await desktopCommit(scope, { items: [{ ...todo, target: undefined }], origin: 'panel', requestId: randomUUID(), label: '恢复', expectedRevision: 2 });
  await expect(preview(request(todo, 3))).rejects.toThrow(/明确要同步/);
  expect((await calls()).filter(args => args[2] === 'create')).toHaveLength(0);
});

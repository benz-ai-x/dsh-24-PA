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
import { extractNote, prepareDrafts } from '../../lib/desktop-intent.js';
import { localDay } from '../../lib/calendar-time.js';
import { readLedgerOwner } from '../../lib/repo/ledger.js';

let f, scope, toolContext, nativeRows, file;
const event = { id: 'e', kind: 'event', title: '选题会', date: '2099-12-14', time: '16:00', end: '16:30', target: 'feishu' };
const todo = { id: 't', kind: 'todo', title: '整理反馈', date: '2099-12-14', time: '17:00', target: 'feishu' };
const brief = { id: 'b', kind: 'brief', title: '工作晨报', repeat: 'weekdays', time: '08:00', target: 'feishu' };
beforeEach(async () => {
  f = await fixture({ env: { PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: 'app', PA24_FEISHU_APP_SECRET: 'fixture-secret' } });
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
    active: () => {} };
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
const act = args => f.rt.ownerWorkspace.desktop(args);
const preview = async input => (await act({ ...input, op: 'preview' })).preview;
const submit = (input, shown) => act({ ...input, op: 'confirm', confirm: true, fingerprint: shown.fingerprint });
const calls = async () => (await readFile(file + '.calls.jsonl', 'utf8')).trim().split('\n').map(line => JSON.parse(line).args);
it('首份晨报原交办启用后换日历或换号，预览不扩展范围、旧试送确认失效，原计划不换人、不新建', async () => {
  const api = (op, args = {}) => act({ workspaceBinding:f.rt.workspaceBinding,itemId:brief.id,op:'morning_'+op,...args });
  const {schedule,draftVersion} = await api('read');
  const shown = await api('preview',{draftVersion,schedule});
  expect(shown.enable.needsSave).toBe(false);
  const enabled = await api('enable',{schedule,requestId:randomUUID(),confirm:true,expectedRevision:shown.revision,fingerprint:shown.enable.fingerprint});
  const planId = enabled.plan.id;
  // Opening the built-in app without a selection, then following its plan,
  // must resolve the same briefing as the original request.
  const fromList = await api('read',{itemId:undefined});
  expect(fromList.plan.id).toBe(planId);
  const fromPlan = await api('preview',{itemId:undefined,planId:fromList.plan.id,
    draftVersion:fromList.draftVersion,schedule:fromList.plan.schedule});
  expect(fromPlan.text).toBeTruthy();
  expect(fromList).toMatchObject({itemId:brief.id,draftVersion});
  expect(fromPlan).toMatchObject({itemId:brief.id,draftVersion});
  const original = await f.rt.repos.taskPlans.get(planId);
  const calendar = original.task_authorization.readTargets.find(t => t.domain === 'calendar');
  expect(calendar).toBeTruthy();
  const read = vi.spyOn(f.rt.workspaceSources.calendar,'query');
  const proposals = vi.spyOn(f.rt.applications,'preview').mockResolvedValueOnce({purpose:'trial',missing:[],
    targets:[{...calendar,resource:{...calendar.resource,id:'another-calendar'}}]});
  const revised = await api('preview',{draftVersion,schedule,planId});
  expect(revised.text).toContain('仅列原计划已授权且当前可核验的来源');
  expect(read).not.toHaveBeenCalled();
  proposals.mockRestore();
  const check = await api('send_preview',{planId});
  await writeFile(file, JSON.stringify({ ownerOpenId:'somebody',appId:'app' }));
  await expect(api('send',{planId,fingerprint:check.fingerprint,confirm:true})).rejects.toThrow();
  expect((await f.rt.repos.planTriggers.list(planId)).total).toBe(0);
  expect((await f.rt.repos.taskPlans.get(planId)).task_authorization.delivery.target).toBe('owner');
  expect(nativeRows).toHaveLength(1);
});

it('启用后关联前中断，重试只补关联。另一份九点晨报独立预览和启用', async () => {
  const api = (op, args = {}) => act({ workspaceBinding:f.rt.workspaceBinding,itemId:brief.id,op:'morning_'+op,...args });
  const {schedule,draftVersion} = await api('read');
  const shown = await api('preview',{draftVersion,schedule});
  const confirm = { schedule, requestId:randomUUID(),confirm:true,expectedRevision:shown.revision,fingerprint:shown.enable.fingerprint };
  const change = f.rt.applications.change.bind(f.rt.applications);
  vi.spyOn(f.rt.applications,'change').mockImplementationOnce(async input => { await change(input); throw Error('关联前中断'); });
  await expect(api('enable',confirm)).rejects.toThrow(/关联前中断/);
  expect(nativeRows).toHaveLength(1);
  const first = await api('enable',confirm);
  const state = await desktopRead(scope);
  expect(state.items.find(i=>i.id===brief.id).planId).toBe(first.plan.id);
  expect(nativeRows).toHaveLength(1);
  const itemId = 'second';
  await desktopCommit(scope,{expectedRevision:state.revision,requestId:randomUUID(),origin:'panel',label:'另一份晨报',
    items:[...state.items,{...brief,id:itemId,time:'09:00'}]});
  const next = await api('read',{itemId});
  expect(next.plan).toBeNull();
  expect(next.schedule.time).toBe('09:00');
  await expect(api('read',{itemId,planId:first.plan.id})).rejects.toThrow();
  const preview = await api('preview',{itemId,draftVersion:next.draftVersion,schedule:next.schedule});
  const second = await api('enable',{itemId,schedule:next.schedule,requestId:randomUUID(),confirm:true,
    expectedRevision:preview.revision,fingerprint:preview.enable.fingerprint});
  expect(second.plan.id).not.toBe(first.plan.id);
  expect(second.plan.schedule.time).toBe('09:00');
  expect(nativeRows).toHaveLength(2);
});

it('存在已登记的日程和待办来源时，缺少相应业务权限须逐项授权后再预览', async () => {
  f.rt.config.enabledWorkers = ['skill','digest'];
  const api = (op, args = {}) => act({workspaceBinding:f.rt.workspaceBinding,itemId:brief.id,op:'morning_'+op,...args});
  const {schedule,draftVersion} = await api('read');
  const shown = await api('preview',{draftVersion,schedule});
  expect(shown.enable.grant.enabledWorkers).toEqual(expect.arrayContaining(['calendar','tasks']));
  expect(shown.enable.fingerprint).toBeNull();
  expect(shown.enable.authorization).toBeUndefined();
  expect(nativeRows).toEqual([]);
});

it('旧模板保留，已有安排不得从首份晨报入口静默改绑或触发', async () => {
  const legacy = await f.rt.repos.digests.insertPlan({id:'old-morning',title:'原模板',kind:'morning',skill:'digest-morning',
    voice:false,session_id:scope.planSessionId,schedule_spec:{daily:{time:'08:00:00',time_zone:'Asia/Shanghai'}},
    last_window:null,status:'paused',schedule_id:null,lifecycle:null});
  const api = (op, args = {}) => act({ workspaceBinding:f.rt.workspaceBinding,itemId:brief.id,op:'morning_'+op,...args });
  expect((await api('read')).plan).toBeNull();
  const current = await api('read',{itemId:undefined,planId:legacy.id});
  expect(current.plan).toMatchObject({legacy:true,id:legacy.id});
  await expect(api('enable',{schedule:current.schedule,requestId:randomUUID(),confirm:true,expectedRevision:1,fingerprint:'old'})).rejects.toThrow();
  await expect(api('send_preview',{planId:legacy.id})).rejects.toThrow();
  expect((await f.rt.repos.digests.listPlans()).map(r=>r.skill)).toEqual(['digest-morning']);
  expect(nativeRows).toEqual([]);
});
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
  const english = await preview({ ...input, locale: 'en' });
  expect(english.fingerprint).toBe(shown.fingerprint);
  expect(english.details.join(' ')).toMatch(/Monday to Friday.*08:00.*Your Feishu account.*model charges.*Read only/);
  expect(english.title + english.details.join(' ')).not.toMatch(/\p{Script=Han}/u);
  expect(nativeRows).toHaveLength(0);
  expect(await f.rt.repos.digests.listPlans()).toEqual([]);
  await expect(submit(input, { fingerprint: 'wrong' })).rejects.toThrow();
  const accepted = await submit(input, shown);
  expect(accepted.receipt).toMatchObject({ status: 'enabled', planId: expect.any(String) });
  expect((await submit(input, shown)).receipt).toEqual(accepted.receipt);
  expect((await submit({ ...input, locale: 'en' }, shown)).receipt.message).toMatch(/morning brief is enabled/);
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
  const english = await preview({ ...input, locale: 'en' });
  expect(english).toMatchObject({ title: 'Morning brief preview', blocked: true, fingerprint: '' });
  expect(english.details.join(' ')).toMatch(/Every day 23:59.*Your Feishu account.*选题会.*model charges.*Connections/);
  await expect(submit({ ...input, locale: 'en' }, english)).rejects.toThrow(/Connections/);
  await expect(submit(input, shown)).rejects.toThrow();
  expect(nativeRows).toHaveLength(0);
  f.rt.config.mode = 'feishu';
  const valid = await preview(input);
  expect(valid.blocked).not.toBe(true);
  expect(nativeRows).toHaveLength(0);
});

it('无法核验晨报时，预览及确认保留脱敏诊断原文和双语提示，不创建计划', async () => {
  const failure = new Error('权限核验失败 #76，api_key=example-value');
  vi.spyOn(f.rt.taskPlans, 'creationPreview').mockRejectedValue(failure);
  const input = { ...request(brief), locale: 'en' };
  const shown = await preview(input);
  expect(shown.blocked).toBe(true);
  expect(shown.details.join(' ')).toContain('Brief permissions could not be verified');
  expect(shown.diagnostic).toBe('权限核验失败 #76，api_key=[已隐藏]');
  await expect(submit(input, shown)).rejects.toMatchObject({ evidence: {
    desktopMessage: { zh: expect.stringContaining('尚未核验晨报权限'), en: expect.stringContaining('Brief permissions') },
    desktopDiagnostic: shown.diagnostic,
  } });
  vi.spyOn(f.rt.repos.digests, 'listPlans').mockRejectedValue(failure);
  await expect(submit(input, shown)).rejects.toMatchObject({
    message: expect.stringContaining('Check the original request'), evidence: { desktopDiagnostic: shown.diagnostic },
  });
  expect(nativeRows).toHaveLength(0);
});

it('日程展示本人设置的默认时长。中英文共用确认凭据，切换语言会翻译错误和回执', async () => {
  const quote = '后天改为明天 16:00 安排 Planning 并同步到飞书';
  const items = prepareDrafts({ id: randomUUID(), text: quote }, [{
    kind: 'event', quote, title: 'Planning', target: 'feishu', syncQuote:'同步到飞书', time: '16:00',
    day: 'tomorrow', dayQuote: '明天', supersededDays: ['后天'],
  }], '2099-12-13', 30);
  expect(items[0].date).toBe('2099-12-14');
  await desktopCommit(scope, { items, origin: 'chat', requestId: randomUUID(), label: 'Update', expectedRevision: 1 });
  const input = request(items[0], 2), en = { ...input, locale: 'en' };
  const binding = vi.spyOn(f.rt.workspaceSources.registry, 'bind');
  const shown = await preview(input);
  expect(binding).toHaveBeenCalledTimes(1);
  const english = await preview(en);
  expect(shown.copy).toEqual({
    zh: { title: shown.title, details: shown.details },
    en: { title: english.title, details: english.details },
  });
  expect(english.fingerprint).toBe(shown.fingerprint);
  expect(shown.details.join(' ')).toMatch(/默认时长 30 分钟/);
  expect(english.title + english.details.join(' ')).not.toMatch(/\p{Script=Han}/u);
  expect(english.details.join(' ')).toMatch(/Dec 14, 2099.*16:00–16:30.*Using your default duration of 30 minutes/);
  await expect(submit(en, { fingerprint: 'wrong' })).rejects.toThrow(/new preview/);
  const accepted = await submit(en, shown);
  expect(accepted.receipt.message).toMatch(/waiting for the platform receipt/);
  expect(accepted.receipt.messages).toEqual({ zh: expect.stringContaining('等待平台回执'), en: accepted.receipt.message });
  const execute = worker(accepted.receipt.workId);
  await execute({ action: 'calendar_create' });
  const { receipt } = await act({ ...en, op: 'inspect' });
  expect(receipt.status).toBe('verified');
  expect(receipt.message).toMatch(/original item was verified/);
  expect(receipt.message).not.toMatch(/\p{Script=Han}/u);
  expect((await calls()).filter(args => args[2] === 'create')).toHaveLength(1);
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
  const resolved = await f.ctx.sessionController.resolveAgent(scope.sessionId);
  const old = resolved.agent;
  const observation = vi.spyOn(f.ctx.sessionController, 'resolveAgent').mockResolvedValueOnce({
    agent: { ...old, session: { ...old.session, header: { ...old.session.header, parentSession: 'another-owner' } } },
  });
  const callsBefore = await calls();
  await expect(submit(input, shown)).rejects.toThrow(/原工作区|身份或授权/);
  expect(await calls()).toEqual(callsBefore);
  expect(await f.rt.repos.workItems.list()).toEqual([]);
  observation.mockRestore();
  await desktopCommit(scope, { items: [{ ...todo, done: true }], origin: 'panel', requestId: randomUUID(), label: '完成', expectedRevision: 1 });
  await expect(submit(input, shown)).rejects.toThrow();
  await desktopCommit(scope, { items: [{ ...todo, target: undefined }], origin: 'panel', requestId: randomUUID(), label: '恢复', expectedRevision: 2 });
  await expect(preview(request(todo, 3))).rejects.toThrow(/明确要同步/);
  expect((await calls()).filter(args => args[2] === 'create')).toHaveLength(0);
});

it('工作晨报关闭待办后，固定清单在试送、到点和运行中均不可读，恢复能力沿用原计划', async () => {
  const workspaceBinding = f.rt.workspaceBinding;
  const api = (op, args = {}) => act({ workspaceBinding, itemId: brief.id, op: 'morning_' + op, ...args });
  const { schedule, draftVersion } = await api('read');
  const shown = await api('preview', { schedule, draftVersion });
  const { plan: { id } } = await api('enable', { schedule, requestId: randomUUID(), confirm: true,
    expectedRevision: shown.revision, fingerprint: shown.enable.fingerprint });
  const plan = await f.rt.repos.taskPlans.get(id);
  const authorization = plan.task_authorization;
  expect(authorization.readTargets.some(t => t.domain === 'todo')).toBe(true);
  const original = f.rt.config.enabledWorkers;
  const binds = vi.spyOn(f.rt.workspaceSources.registry, 'verify');
  f.rt.config.enabledWorkers = original.filter(role => role !== 'tasks');
  const reason = /待办.*能力与维护/;
  await expect(api('send_preview', { planId: id })).rejects.toThrow(reason);
  await expect(f.rt.taskPlanAccess.action(authorization, 'planning_context', {})).rejects.toThrow(reason);
  const calendarOnly = { ...authorization, readTargets: authorization.readTargets.filter(t => t.domain === 'calendar') };
  await expect(f.rt.taskPlanAccess.action(calendarOnly, 'planning_context', {})).resolves.toEqual({});
  await expect(f.rt.taskPlanAccess.verifyForRun(calendarOnly, { targets: authorization.readTargets })).rejects.toThrow(reason);
  const reminder = { schedule_id: plan.schedule_id, occurrence_at: new Date().toISOString(), reminder_prompt: nativeRows[0].prompt };
  const text = '[SCHEDULE REMINDER BATCH]\nreminders_json: ' + JSON.stringify([reminder]);
  await f.rt.planEngine.consume([{id: randomUUID(), source: { kind: 'schedule' }, content: [{ type: 'text', text }] }], scope.planSessionId);
  expect(await f.rt.repos.taskPlans.blocks(id)).toMatchObject([{ kind: 'authorization', reason: expect.stringMatching(reason) }]);
  expect((await f.rt.repos.planTriggers.list(id)).rows).toMatchObject([{ status: 'rejected', run_id: null }]);
  expect(binds).not.toHaveBeenCalled();
  f.ctx.get('schedule').delete = async ({id}) => {
    nativeRows = nativeRows.filter(row => row.id !== id);
    return { deleted: true };
  };
  await f.rt.taskPlans.reconcile();
  expect(nativeRows).toEqual([]);
  f.rt.config.enabledWorkers = original;
  const restored = await f.rt.taskPlans.preview({ workspaceBinding, id });
  expect(restored.authorization.readTargets).toEqual(authorization.readTargets);
  await f.rt.taskPlans.change({ workspaceBinding, id, op: 'enable', confirm: true, requestId: randomUUID(),
    expectedRevision: restored.revision, fingerprint: restored.fingerprint });
  expect(await f.rt.repos.taskPlans.blocks(id)).toEqual([]);
  expect((await api('send_preview', { planId: id })).plan.id).toBe(id);
  expect(nativeRows).toHaveLength(1);
  await expect(f.rt.taskPlanAccess.action(authorization, 'planning_context', {})).resolves.toEqual({});
});

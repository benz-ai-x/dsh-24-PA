import { afterEach, describe, expect, it, vi } from 'vitest';
import { OWNER_TEXT as TEXT, QUOTE_A as A, QUOTE_B as B, routingFixture, ownerMessage, until, leadTurn, ticks } from '../helpers/routing-runtime.mjs';
import { managedSkill } from '../helpers/superagent-dispatch.mjs';

// #350: work the isolated entry accepted starts on the host through the run admission — capacity, then the
// durable submit claim, then the start — and its first input carries the owner's words and this item's basis.

const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

async function opened(options = {}) {
  const f = await routingFixture({ router: true, ...options }); cleanup.push(() => f.cleanup());
  return f;
}
async function setup(options = {}) {
  const f = await opened(options);
  await ownerMessage(f);
  return { f, ...await leadTurn(f) };
}
const ITEMS = [{ quote: A, role: 'calendar', title: '日程查询' }, { quote: B, role: 'tasks', title: '待办清单' }];
const LINE_A = '日程查询：查明天下午的日程';
const ok = result => { expect(result.isError, JSON.stringify(result)).not.toBe(true); return result.value; };
const textOf = spec => spec.prompt.filter(block => block.type === 'text').map(block => block.text).join('\n');

describe('经分派接纳的专业 Worker 的启动', () => {
  it('接纳后随即启动一次：先领取执行资格、落盘提交领取，再调用宿主；首条输入带主人原话全文和本项原文依据，路由注记在其后', async () => {
    const { f, call } = await setup();
    const decided = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, note: '只读日程，不改日程', line: LINE_A }] }));
    const workA = decided.results[0].workId;
    await until(() => f.launches() === 1, 'the Worker to be started');

    // One start, for that work item's own child session, under the fixed access session.
    expect(f.launched).toHaveLength(1);
    const [{ spec, messageId }] = f.launched;
    expect(spec.childId).toBe(workA);
    expect(spec.parent.id).toBe(f.access());
    const input = textOf(spec);
    const words = input.indexOf(TEXT), basis = input.indexOf(`「${A}」`), note = input.indexOf('只读日程，不改日程');
    expect(words).toBeGreaterThanOrEqual(0);
    expect(basis).toBeGreaterThan(words);
    expect(note).toBeGreaterThan(basis);
    expect(input).toContain('事项：日程查询');
    // The owner's words come once, at the head; the run guidance and the execution marker follow.
    expect(input.split(TEXT)).toHaveLength(2);
    const guidance = input.indexOf('pa24_run action=progress');
    expect(guidance).toBeGreaterThan(note);
    const executionId = (await f.rows('select execution_id from pa24.work_item'))[0].execution_id;
    expect(input.trim().endsWith(`[24PA execution: ${executionId}]`)).toBe(true);

    // Capacity, the submit claim and the host's answer are all on record, under the first input's identifier.
    const [item] = await f.rows('select status, active_worker_run_id, execution_id from pa24.work_item');
    expect(item.status).toBe('running');
    expect(await f.rows('select id, kind, run_id from pa24.work_input')).toEqual([{ id: item.execution_id, kind: 'start', run_id: item.active_worker_run_id }]);
    expect(await f.rows('select id, executor, run_id, work_item_id, status, native_message_id from pa24.run_launch')).toEqual([
      { id: item.execution_id, executor: 'worker', run_id: item.active_worker_run_id, work_item_id: workA, status: 'accepted', native_message_id: messageId },
    ]);
    expect(await f.rows('select execution_id, run_id, status, native_message_id from pa24.worker_run_input')).toEqual([
      { execution_id: item.execution_id, run_id: item.active_worker_run_id, status: 'received', native_message_id: messageId },
    ]);
    // The item not decided yet has nothing started.
    expect(await f.rows("select id, kind, run_id from pa24.work_input where id <> $1", [item.execution_id])).toEqual([]);
  });

  it('名额已满时照常排队、不丢单：名额空出来后由派发循环自己的轮询启动', async () => {
    const { f, call } = await setup({ dispatchTickMs: 20, config: { maxWorkers: 1 } });
    const first = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] }));
    await until(() => f.launches() === 1, 'the first Worker to be started');
    const second = ok(await call('pa24_route', { decisions: [{ quote: B, line: '待办清单：列出今天到期的待办' }] }));
    const workB = second.results[0].workId;
    await ticks();
    expect(f.launches()).toBe(1);
    expect(await f.rows('select id, status from pa24.work_item order by created_at, id')).toEqual([{ id: first.results[0].workId, status: 'running' }, { id: workB, status: 'queued' }]);
    // Its first input is kept at the work item, bound to no run while there is no capacity.
    expect(await f.rows('select work_item_id, kind, run_id from pa24.work_input where work_item_id = $1', [workB])).toEqual([{ work_item_id: workB, kind: 'start', run_id: null }]);
    expect(await f.rows('select work_item_id from pa24.run_launch')).toEqual([{ work_item_id: first.results[0].workId }]);

    // The first Worker finishes: its slot is free, and the poll that runs by itself starts the second.
    await f.rt.repos.workItems.update(first.results[0].workId, { status: 'completed' });
    // Real time passes here: the poll runs on its own timer.
    await vi.waitFor(() => expect(f.launches()).toBe(2));

    expect(f.launched[1].spec.childId).toBe(workB);
  });

  /** One owner message with three requests, one slot at a time, the dispatcher's poll running, and the
   * three items named in the Lead's turn. `decide(index)` accepts one and gives its work id. */
  async function threeWaiting() {
    const f = await opened({ dispatchTickMs: 20, config: { maxWorkers: 1 } });
    await ownerMessage(f, 'om_three', '记一条备忘，查一下明天的日程，再列出本周到期的待办');
    const quotes = ['记一条备忘', '查一下明天的日程', '列出本周到期的待办'], roles = ['memo', 'calendar', 'tasks'];
    const { call } = await leadTurn(f, 1, 'om_three');
    ok(await call('pa24_route', { items: quotes.map((quote, index) => ({ quote, role: roles[index], title: `事项${index + 1}` })) }));
    const decide = async index => ok(await call('pa24_route', { decisions: [{ quote: quotes[index], line: `事项${index + 1}` }] })).results[0].workId;
    return { f, decide };
  }
  const startedIds = f => f.launched.map(({ spec }) => spec.childId);
  const finish = (f, workId) => f.rt.repos.workItems.update(workId, { status: 'completed' });

  it('排队的几项按接纳先后启动，名额空一个启动一个', async () => {
    const { f, decide } = await threeWaiting();
    const memo = await decide(0);
    await until(() => f.launches() === 1, 'the first Worker to be started');
    const calendar = await decide(1), tasks = await decide(2);
    expect(startedIds(f)).toEqual([memo]);

    await finish(f, memo);
    await vi.waitFor(() => expect(f.launches()).toBe(2));
    expect(startedIds(f)).toEqual([memo, calendar]);
    await finish(f, calendar);
    await vi.waitFor(() => expect(f.launches()).toBe(3));
    expect(startedIds(f)).toEqual([memo, calendar, tasks]);
  });

  it('排队期间记录损坏的交办：不调用宿主，记为失败并说明缺什么；它旁边的照常启动', async () => {
    const { f, decide } = await threeWaiting();
    const memo = await decide(0);
    await until(() => f.launches() === 1, 'the first Worker to be started');
    const calendar = await decide(1), tasks = await decide(2);
    // Damaged while they wait: one has lost its pending first input, the other the owner's words its
    // first input rests on. A dispatched item does not start on the Lead's word alone.
    await f.rows('delete from pa24.work_input where work_item_id = $1', [calendar]);
    await f.rows('update pa24.work_item set owner_input = null where id = $1', [tasks]);

    await finish(f, memo);
    await vi.waitFor(async () => expect(await f.rows('select id, status from pa24.work_item order by id')).toEqual([
      { id: calendar, status: 'failed' }, { id: memo, status: 'completed' }, { id: tasks, status: 'failed' },
    ]));
    expect(await f.rows('select progress from pa24.work_item where id = $1', [calendar])).toEqual([{ progress: 'Worker 未启动：交办没有待投的首条输入。' }]);
    expect(await f.rows('select progress from pa24.work_item where id = $1', [tasks])).toEqual([{ progress: 'Worker 未启动：交办缺少授权快照、分派决定或主人原话，不能启动。' }]);
    expect(startedIds(f)).toEqual([memo]);
    // The first never reached the point where its submit was claimed; the other's submit was claimed
    // and — as the host was never asked — recorded as refused.
    expect(await f.rows('select work_item_id, status from pa24.run_launch order by work_item_id')).toEqual([
      { work_item_id: memo, status: 'accepted' }, { work_item_id: tasks, status: 'rejected' },
    ]);
  });

  it('宿主明确不肯启动：交办记为失败并说明原因，提交领取记为被拒，之后不再重试', async () => {
    const { f, call } = await setup({ dispatchTickMs: 20 });
    f.setStartHook(async () => { throw Object.assign(new Error('宿主拒绝启动。'), { outcome: 'rejected' }); });
    const decided = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] }));
    const workA = decided.results[0].workId;
    expect(await f.rows('select status, progress from pa24.work_item')).toEqual([{ status: 'failed', progress: 'Worker 未启动：宿主拒绝启动。' }]);
    expect(await f.rows('select work_item_id, status, reason from pa24.run_launch')).toEqual([{ work_item_id: workA, status: 'rejected', reason: '宿主拒绝启动。' }]);
    // The run it had begun is over as one the host refused; the first input says so too.
    expect(await f.rows('select status from pa24.worker_run')).toEqual([{ status: 'rejected' }]);
    expect(await f.rows('select status, reason from pa24.worker_run_input')).toEqual([{ status: 'rejected', reason: '宿主拒绝启动。' }]);
    await ticks();
    expect(f.launches()).toBe(1);
  });

  it('宿主有没有启动说不清：交办记为待核对、不自动重发，之后不再重试', async () => {
    const { f, call } = await setup({ dispatchTickMs: 20 });
    f.setStartHook(async () => { throw new Error('启动请求没有回音。'); });
    const decided = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] }));
    expect(await f.rows('select status, progress from pa24.work_item')).toEqual([{ status: 'needs_reconciliation', progress: 'Worker 接纳待核对：启动请求没有回音。' }]);
    expect(await f.rows('select work_item_id, status, reason from pa24.run_launch')).toEqual([{ work_item_id: decided.results[0].workId, status: 'unknown', reason: '启动请求没有回音。' }]);
    await ticks();
    expect(f.launches()).toBe(1);
  });

  it('宿主没有交回首条输入的消息标识：说不清有没有启动，按待核对处理', async () => {
    const { f, call } = await setup();
    f.startSilently();
    const decided = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] }));
    expect(await f.rows('select status, progress from pa24.work_item')).toEqual([{ status: 'needs_reconciliation', progress: 'Worker 接纳待核对：宿主没有返回首条输入的消息标识。' }]);
    expect(await f.rows('select work_item_id, status from pa24.run_launch')).toEqual([{ work_item_id: decided.results[0].workId, status: 'unknown' }]);
    const item = await f.repos.workItems.get(decided.results[0].workId);
    expect(item.waiting_launch_id).toBe(item.execution_id);
    await f.repos.workItems.update(item.id, { progress: '启动等待已登记' });
    await f.restart();
    expect(await f.repos.workItems.get(item.id)).toMatchObject({ status: 'running', waiting_launch_id: null });
    expect(f.sent.map(msg => msg.childId)).toEqual([item.id]);
    expect(f.launches()).toBe(1);
  });

  it('已经启动的不再启动：派发循环反复轮询，宿主只被调用一次', async () => {
    const { f, call } = await setup({ dispatchTickMs: 20 });
    ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }, { quote: B, line: '待办清单：列出今天到期的待办' }] }));
    await ticks(250);
    expect(f.launches()).toBe(2);
    expect(await f.rows('select status from pa24.run_launch order by work_item_id')).toEqual([{ status: 'accepted' }, { status: 'accepted' }]);
  });
});

// A managed business Skill the entry accepted starts through the same run admission; the Skill run module does
// the host start, and settles what became of the run and the item when it does not go through.
describe('经分派接纳的受管业务 Skill 的启动', () => {
  const SKILL_TEXT = '下班前把到期待办列出来', SKILL_QUOTE = '把到期待办列出来', MESSAGE = `查一下明天下午的日程，${SKILL_TEXT}，标上来源`;
  const accepted = result => { expect(result.outcome, JSON.stringify(result)).toBe('accepted'); return result; };
  /** One owner message with a schedule query and a request for the managed business Skill `todo-digest`, which the workspace allows. */
  async function skillOpened(options = {}) {
    const f = await opened(options);
    const skill = await managedSkill(f.rt.db);
    await f.rt.workspacePreferences.update({ enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'], extraBusinessSkills: [skill.entry.name] });
    await ownerMessage(f, 'om_skill', MESSAGE);
    const { call } = await leadTurn(f, 1, 'om_skill');
    ok(await call('pa24_route', { items: [{ quote: A, role: 'calendar', title: '日程查询' }, { quote: SKILL_QUOTE, role: 'skill', title: '到期待办' }] }));
    const startCalendar = async () => ok(await call('pa24_route', { decisions: [{ quote: A, line: LINE_A }] })).results[0];
    const dispatchSkill = () => call('pa24_route', { decisions: [{ quote: SKILL_QUOTE, line: '到期待办：列出今天到期的待办', skill: skill.entry.name, note: '只读待办，不改待办' }] })
      .then(ok).then(answer => accepted(answer.results[0]));
    return { f, skill, call, startCalendar, dispatchSkill };
  }
  const runRows = f => f.rows('select id, status, progress, session_id from pa24.skill_run');
  const claimRows = f => f.rows('select id, executor, run_id, work_item_id, status, reason, native_message_id from pa24.run_launch order by id');

  it('接纳后随即启动一次：提交领取记在运行 ID 下，首条输入在第一行之后是主人原话全文和本项原文依据，Skill 的固定文字在后，路由注记收尾', async () => {
    const { f, skill, dispatchSkill } = await skillOpened();
    const result = await dispatchSkill();
    await until(() => f.launches() === 1, 'the Skill run to be started');
    expect(f.launched).toHaveLength(1);
    const [{ spec, messageId }] = f.launched;
    const [run] = await runRows(f);
    expect([run.status, spec.childId, spec.parent.id]).toEqual(['running', run.session_id, f.access()]);
    expect(await claimRows(f)).toEqual([{ id: run.id, executor: 'skill', run_id: run.id, work_item_id: result.workId, status: 'accepted', reason: null, native_message_id: messageId }]);
    expect(await f.rows('select id, status from pa24.work_item where id = $1', [result.workId])).toEqual([{ id: result.workId, status: 'running' }]);

    // The run's marker stays a block of its own: the host's own events tell the run's input by it. The
    // execution's marker follows the input, as a Worker's does.
    expect(spec.prompt.map(block => block.type)).toEqual(['text', 'text', 'text']);
    expect(spec.prompt[0]).toEqual({ type: 'text', text: `[24PA skill run: ${run.id}]` });
    expect(spec.prompt[2].text.trim()).toBe(`[24PA execution: ${(await f.rows('select execution_id from pa24.work_item where id = $1', [result.workId]))[0].execution_id}]`);
    const input = spec.prompt[1].text;
    // The owner's words are the basis and come first, once; then what the Skill is and says.
    expect(input.slice(0, input.indexOf('固定版本：')).trimEnd()).toBe([
      '执行一次交办运行：到期待办',
      '主人原话（本次交办的依据，逐字保留；Skill 的文字不替代本人授权）：',
      MESSAGE,
      `本项原文依据：「${SKILL_QUOTE}」`,
    ].join('\n'));
    expect(input.split(MESSAGE)).toHaveLength(2);
    expect(input).toContain(`固定版本：${skill.version.id}；参数：{}`);
    expect(input).toContain('完成标准：标注清单来源');
    expect(input.slice(input.indexOf('任务指令：'))).toBe('任务指令：\n列出今天到期的待办。\n路由注记：只读待办，不改待办');
  });

  it('名额已满时照常排队：Skill 运行停在待启动，不占用提交领取；名额空出来后由派发循环自己的轮询启动', async () => {
    const { f, startCalendar, dispatchSkill } = await skillOpened({ dispatchTickMs: 20, config: { maxWorkers: 1 } });
    await startCalendar();
    await until(() => f.launches() === 1, 'the Worker to be started');
    const result = await dispatchSkill();
    await ticks();
    expect(await runRows(f)).toEqual([expect.objectContaining({ status: 'pending' })]);
    expect(await f.rows('select status from pa24.work_item where id = $1', [result.workId])).toEqual([{ status: 'queued' }]);
    expect((await claimRows(f)).map(row => row.executor)).toEqual(['worker']);

    await f.rt.repos.workItems.update((await f.rows("select id from pa24.work_item where role = 'calendar'"))[0].id, { status: 'completed' });
    // Real time passes here: the poll runs on its own timer, and the run admission makes the start — a
    // submit claim of its own is the evidence, not merely a call to the host.
    await vi.waitFor(async () => expect((await claimRows(f)).map(row => [row.executor, row.status]).sort()).toEqual([['skill', 'accepted'], ['worker', 'accepted']]));
    expect(f.launched).toHaveLength(2);
    expect(f.launched[1].spec.childId).toBe((await runRows(f))[0].session_id);
  });

  it('排队中的交办已经没有待启动的 Skill 运行（记录损坏）：不调用宿主，记为失败并说明缺什么', async () => {
    const { f, startCalendar, dispatchSkill } = await skillOpened({ dispatchTickMs: 20, config: { maxWorkers: 1 } });
    const calendar = await startCalendar();
    await until(() => f.launches() === 1, 'the Worker to be started');
    const result = await dispatchSkill();
    await f.rows('update pa24.work_item set active_skill_run_id = null where id = $1', [result.workId]);
    await f.rt.repos.workItems.update(calendar.workId, { status: 'completed' });
    await vi.waitFor(async () => expect(await f.rows('select status, progress from pa24.work_item where id = $1', [result.workId]))
      .toEqual([{ status: 'failed', progress: 'Skill 运行未启动：交办没有待启动的 Skill 运行。' }]));
    expect(f.launches()).toBe(1);
    expect(await claimRows(f)).toEqual([expect.objectContaining({ executor: 'worker' })]);
  });

  it('宿主拒绝启动、运行会话没有建起来：运行和交办都记为失败并说明原因，提交领取记为被拒，之后不再重试', async () => {
    const { f, dispatchSkill } = await skillOpened({ dispatchTickMs: 20 });
    f.setStartHook(async () => { throw Object.assign(new Error('宿主拒绝启动。'), { outcome: 'rejected' }); });
    const result = await dispatchSkill();
    expect(await runRows(f)).toEqual([expect.objectContaining({ status: 'failed', progress: '启动未完成：宿主拒绝启动。' })]);
    // What became of the item is the Skill run module's account, in its own words.
    expect(await f.rows('select status, progress from pa24.work_item where id = $1', [result.workId])).toEqual([{ status: 'failed', progress: '启动未完成：宿主拒绝启动。' }]);
    expect(await claimRows(f)).toEqual([expect.objectContaining({ executor: 'skill', work_item_id: result.workId, status: 'rejected', reason: '启动未完成：宿主拒绝启动。' })]);
    await ticks(250);
    expect(f.launches()).toBe(1);
  });

  it('运行会话已经建起来、启动却没有回音：说不清有没有启动，运行和交办记为待核对，不自动重发', async () => {
    const { f, dispatchSkill } = await skillOpened({ dispatchTickMs: 20 });
    f.setStartHook(async spec => { f.persisted.add(spec.childId); throw new Error('启动请求没有回音。'); });
    const result = await dispatchSkill();
    expect(await runRows(f)).toEqual([expect.objectContaining({ status: 'needs_reconciliation', progress: '启动未完成：启动请求没有回音。；请核对原会话，不重复提交。' })]);
    expect(await f.rows('select status from pa24.work_item where id = $1', [result.workId])).toEqual([{ status: 'needs_reconciliation' }]);
    expect(await claimRows(f)).toEqual([expect.objectContaining({ status: 'unknown', reason: '启动未完成：启动请求没有回音。' })]);
    await ticks(250);
    expect(f.launches()).toBe(1);
  });

  it('宿主没有交回首条输入的消息标识：说不清有没有启动，按待核对处理', async () => {
    const { f, dispatchSkill } = await skillOpened();
    f.startSilently();
    const result = await dispatchSkill();
    expect(await f.rows('select status from pa24.work_item where id = $1', [result.workId])).toEqual([{ status: 'needs_reconciliation' }]);
    expect(await runRows(f)).toEqual([expect.objectContaining({ status: 'needs_reconciliation' })]);
    expect(await claimRows(f)).toEqual([expect.objectContaining({ executor: 'skill', status: 'unknown', reason: '宿主没有返回首条输入的消息标识。' })]);
  });
});

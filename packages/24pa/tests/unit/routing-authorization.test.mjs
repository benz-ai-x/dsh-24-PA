import { afterEach, describe, expect, it, vi } from 'vitest';
import { OWNER_TEXT as TEXT, QUOTE_A as A, QUOTE_B as B, EVENT_E, routingFixture, ownerMessage, until, leadTurn } from '../helpers/routing-runtime.mjs';
import { managedSkill } from '../helpers/superagent-dispatch.mjs';

// #350: a work item the isolated entry accepted runs a business action only as its own authorization allows —
// what the owner's words asked of it, on the source they named. The check is made before any handler: what is
// refused reaches no platform and is on record; what may run goes to the handler as the item is allowed to.

const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

const CALENDAR = { domain: 'calendar', platform: 'feishu', purpose: 'personal', ownerId: 'owner', resourceKind: 'calendar', filter: 'all', access: 'readwrite', enabled: true };
const PERSONAL = { ...CALENDAR, id: 'cal-personal', name: '个人日历', resourceId: 'cal_personal' };
const TEAM = { ...CALENDAR, id: 'cal-team', name: '团队日历', purpose: 'company', resourceId: 'cal_team' };
const TODO = { id: 'todo-main', domain: 'todo', platform: 'feishu', name: '我的待办', purpose: 'personal', ownerId: 'owner', resourceKind: 'tasklist', resourceId: 'list',
  filter: 'all', access: 'readwrite', enabled: true };
/** Two registered calendars; the workspace's default is the personal one. */
const SOURCES = { version: 1, entries: [PERSONAL, TEAM, TODO], defaults: { calendar: 'cal-personal', todo: 'todo-main' }, mappings: [], meetingDurationMinutes: null };
/** The day after today in the workspace's zone, as the business actions name instants. */
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + 86400000));
const at = time => new Date(`${DAY}T${time}+08:00`).toISOString();
const WINDOW = { from: `${DAY}T13:00:00+08:00`, to: `${DAY}T18:00:00+08:00` };
const CREATE = { summary: '复盘会', start: `${DAY}T15:00:00+08:00`, end: `${DAY}T16:00:00+08:00` };
const LINE_A = '日程查询：查明天下午的日程';
const QUERY = { quote: A, role: 'calendar', title: '日程查询' }, LIST = { quote: B, role: 'tasks', title: '待办清单' };
/** The to-do list as the messages with a calendar write in between name it. */
const LIST_AFTER_WRITE = { quote: '列出今天到期的待办', role: 'tasks', title: '待办清单' };

/** A tool answer that is not a failure: neither an error result nor the tool's own `{ error }`.
 * `accepted` is the outcome to look at for a decision that did not take. */
const ok = result => {
  expect(result.isError, JSON.stringify(result)).not.toBe(true);
  expect(result.value?.error, JSON.stringify(result)).toBeUndefined();
  return result.value;
};
async function opened() {
  const f = await routingFixture({ router: true, stubLark: true, config: { sources: SOURCES } }); cleanup.push(() => f.cleanup());
  await f.seedEvents([
    { event_id: 'team-1', calendar_id: 'cal_team', summary: '团队周会', start: at('15:00'), end: at('16:00'), timezone: 'Asia/Shanghai', status: 'active' },
    { event_id: 'personal-1', calendar_id: 'cal_personal', summary: '体检复查', start: at('15:30'), end: at('16:30'), timezone: 'Asia/Shanghai', status: 'active' },
  ]);
  return f;
}
/** One owner message, its items named in the Lead's turn, one of them accepted — with `decision` added to the
 * decision — and its Worker started. */
async function accepted({ quote = A, line = LINE_A, decision = {}, message = TEXT, items = [QUERY, LIST] } = {}) {
  const f = await opened();
  await ownerMessage(f, EVENT_E, message);
  const { call } = await leadTurn(f, 1, EVENT_E);
  ok(await call('pa24_route', { items }));
  const decided = ok(await call('pa24_route', { decisions: [{ quote, line, ...decision }] })).results[0];
  expect(decided.outcome, JSON.stringify(decided)).toBe('accepted');
  await until(() => f.launches() === 1, 'the Worker to be started');
  return { f, workId: decided.workId, worker: f.agents.get(decided.workId) };
}
/** The schedule item of the #347 sample message. */
const queryItem = (decision = {}) => accepted({ decision });
/** A message that also asks for a calendar write; its write item is accepted as `decision` says. */
const WRITE = '在团队日历上建一个复盘会';
const writeItem = (decision = {}, words = WRITE, message = `查一下明天下午的日程，${words}，再列出今天到期的待办`, item = { quote: words, role: 'calendar', title: '建复盘会' }) =>
  accepted({ quote: words, line: '建复盘会', decision, message, items: [QUERY, item, LIST_AFTER_WRITE] });
/** The calendar reads the platform got, by the calendar each was for. */
const reads = async f => (await f.larkCalls()).filter(call => call.args.includes('instance_view')).map(call => call.args[call.args.indexOf('--calendar-id') + 1]);
/** The calls that would create, change or delete something on the platform, add someone to it, or send a message. */
const writes = async f => (await f.larkCalls()).filter(call => call.args.slice(1, 3).some(arg => ['create', '+create', 'patch', 'delete', '+update', '+delete'].includes(arg))
  || (call.args[1] === 'members' && call.args[2] === 'add') || call.args[0] === 'im');
/** The calls that invite someone to an event, or send a message. */
const sends = async f => (await f.larkCalls()).filter(call => (call.args[1] === 'event.attendees' && call.args[2] === 'create') || call.args[0] === 'im');
const createdOn = async f => (await f.larkCalls()).filter(call => call.args[0] === 'calendar' && call.args[1] === 'events' && call.args[2] === 'create')
  .map(call => call.args[call.args.indexOf('--calendar-id') + 1]);
const refusals = (f, workId) => f.rows('select work_item_id, mandate_id, action, requested_domain, requested_source_id, granted, code, reason from pa24.action_refusal where work_item_id = $1 order by created_at, id', [workId]);
const mandateOf = async (f, workId) => (await f.rows('select mandate_id from pa24.work_item where id = $1', [workId]))[0].mandate_id;
const summaries = answer => answer.events.map(event => event.summary);

describe('读：本项只获准读一个来源（验收 3）', () => {
  it('扩展回调第三个参数仍为原运行时，第四个参数核对当前动作的授权', async () => {
    const { f, worker, workId } = await queryItem({ targets: { calendar: 'cal-team' } });
    const role = f.rt.roles.get('calendar');
    const extension = vi.fn(async (args, item, runtime, guard) => {
      expect(runtime).toBe(f.rt);
      expect(item.id).toBe(workId);
      await guard.check();
      return role.actions.calendar_query(args, item, runtime, guard);
    });
    f.rt.roles.register({ ...role, actions: { ...role.actions, calendar_query: extension } });
    await f.rt.workerActions.run({ action: 'calendar_query', ...WINDOW, sourceId: PERSONAL.id }, worker);
    expect(extension).not.toHaveBeenCalled();
    const result = await f.rt.workerActions.run({ action: 'calendar_query', ...WINDOW }, worker);
    expect(extension).toHaveBeenCalledTimes(1);
    expect(summaries(result)).toEqual(['团队周会']);
    expect(await reads(f)).toEqual(['cal_team']);
  });

  it('执行者发起未指定来源的查询：只读获准的来源，答复含其日程；另一来源读 0 次', async () => {
    const { f, worker } = await queryItem({ targets: { calendar: 'cal-team' } });
    const answer = await f.rt.workerActions.run({ action: 'calendar_query', ...WINDOW }, worker);
    expect(await reads(f)).toEqual(['cal_team']);
    expect(answer.sources.map(source => source.sourceId)).toEqual(['cal-team']);
    expect(answer.fresh).toBe(true);
    expect(summaries(answer)).toEqual(['团队周会']);
  });

  it('附带采纳核对的独立查询仍按指定日历运行，不能读取规划或写日程', async () => {
    const { f, worker } = await accepted({ message: '今天最重要的三件事完成了吗？另外' + A,
      items: [QUERY], decision: { targets: { calendar: 'cal-team' } } });
    expect(summaries(await f.rt.workerActions.run({ action: 'calendar_query', ...WINDOW }, worker))).toEqual(['团队周会']);
    for (const args of [{ action: 'calendar_query', ...WINDOW, sourceId: PERSONAL.id },
      { action: 'calendar_create', ...CREATE }, { action: 'planning_context' }]) {
      expect(await f.rt.workerActions.run(args, worker)).toMatchObject({ status: 'rejected', businessExecuted: false });
    }
    expect(await reads(f)).toEqual(['cal_team']);
    expect(await writes(f)).toEqual([]);
  });

  async function mixedLookup(f, quote, tool, line) {
    const { call } = await leadTurn(f, 1, EVENT_E);
    ok(await call('pa24_route', { items: [{ ...QUERY, quote }] }));
    if (tool === 'pa24_delegate') {
      const attempt = await call(tool, { worker: 'calendar', title: QUERY.title, instruction: quote });
      return attempt.isError ? { outcome: 'refused' } : { ...ok(attempt), outcome: 'accepted' };
    }
    return ok(await call(tool, { decisions: [{ quote, line }] })).results[0];
  }

  async function expectMixedLookupRefused(f, quote, tool) {
    expect((await mixedLookup(f, quote, tool, LINE_A)).outcome).toBe('refused');
    expect(f.launches()).toBe(0);
  }

  async function acceptMixedLookup(f, quote, tool, line) {
    const { outcome, workId } = await mixedLookup(f, quote, tool, line);
    expect(outcome).toBe('accepted');
    expect(workId).toBeTruthy();
    return workId;
  }

  it.each(['pa24_route', 'pa24_delegate'].flatMap(tool =>
    ['只查团队日历', '查团队日历的冲突', '查团队日历冲突'].map(quote => [tool, quote])))('%s 省略目标也只能查原话点名的团队日历 %s', async (tool, quote) => {
    const f = await opened();
    await ownerMessage(f, EVENT_E, '今天最重要的三件事完成了吗？另外' + quote);
    const workId = await acceptMixedLookup(f, quote, tool, LINE_A);
    await until(() => f.launches() === 1, 'calendar worker');
    const ask = sourceId => f.rt.workerActions.run({ action: 'calendar_query', ...WINDOW, sourceId }, f.agents.get(workId));
    expect(await ask(PERSONAL.id)).toMatchObject({ status: 'rejected', businessExecuted: false });
    expect(summaries(await ask())).toEqual(['团队周会']);
    expect(await reads(f)).toEqual(['cal_team']);
  });

  it.each(['遗漏原话中的日历', '理解期间换了配置'])('单独查询也不能扩大点名日历的授权范围 %s', async scenario => {
    const f = await opened(), quote = '只查团队日历';
    await ownerMessage(f, EVENT_E, quote);
    vi.spyOn(f.rt, 'interpretRequirement').mockImplementation(async () => {
      if (scenario === '理解期间换了配置') f.rt.config.sources.entries.find(row => row.id === TEAM.id).resourceId = 'new-team';
      return JSON.stringify({ items: [{ kind: 'calendar', quote, selector: scenario === '遗漏原话中的日历' ? '' : TEAM.name }] });
    });
    const result = await mixedLookup(f, quote, 'pa24_route', LINE_A);
    expect(result.outcome).toBe('refused');
    expect(result.reason).toMatch(scenario === '理解期间换了配置' ? /变化/ : /日历/);
    expect(f.launches()).toBe(0);
    expect(await reads(f)).toEqual([]);
  });

  it('不能替换点名的日历，也不能截去原话末尾的来源限定', async () => {
    for (const [quote, suffix] of [['查明天的日程', '，只查团队日历'], ['查明天的日程，只查团队日历', ''],
      ['查明天的日程', '。只查团队日历']]) {
      const f = await opened();
      await ownerMessage(f, EVENT_E, '今天最重要的三件事完成了吗？另外' + quote + suffix);
      const { call } = await leadTurn(f, 1, EVENT_E);
      const { results } = ok(await call('pa24_route', { items: [{ ...QUERY, quote }],
        decisions: [{ quote, line: LINE_A, targets: { calendar: PERSONAL.id } }] }));
      expect(results[0].outcome).toBe('refused');
      expect(f.launches()).toBe(0);
    }
  });

  it.each(['pa24_route', 'pa24_delegate'])('%s 不能把未知日历当成已登记来源或无限定读取', async tool => {
    for (const [quote, suffix] of [['只查新团队日历', ''], ['只查 cal-team-2 的日程', ''],
      ['查明天的日程', '。只查未登记的日历'], ['查明天的日程', '。仅限研发日历']]) {
      const f = await opened();
      await ownerMessage(f, EVENT_E, '今天最重要的三件事完成了吗？另外' + quote + suffix);
      await expectMixedLookupRefused(f, quote, tool);
      expect(await reads(f)).toEqual([]);
    }
  });

  const newTeam = { ...TEAM, id: 'cal-team-2', name: '新团队日历', resourceId: 'cal_team_2' };
  async function overlappingCalendars(quote) {
    const f = await routingFixture({ router: true,
      config: { sources: { ...SOURCES, entries: [...SOURCES.entries, newTeam] } } });
    cleanup.push(() => f.cleanup());
    await ownerMessage(f, EVENT_E, '今天最重要的三件事完成了吗？另外' + quote);
    return f;
  }

  it.each([['pa24_route', '只查新团队日历'], ['pa24_delegate', '只查 cal-team-2 的日程']])(
    '%s 只按完整登记名或编号授权，嵌套的短名称不算另一来源 %s', async (tool, quote) => {
      const f = await overlappingCalendars(quote);
      const workId = await acceptMixedLookup(f, quote, tool, LINE_A);
      const { snapshot } = await f.repos.workMandates.forWork(workId);
      expect(snapshot.capabilities.map(c => c.targets.map(t => t.sourceId))).toEqual([[newTeam.id], [newTeam.id]]);
    });

  it.each([
    ['只查新团队日历', TEAM.name],
    ['只查新团队日历和团队日历', newTeam.name],
    ['只查团队日历和新团队日历', newTeam.name],
  ])('不能截短登记名或忽略另一个独立出现的来源 %s', async (quote, selector) => {
    const f = await overlappingCalendars(quote);
    const question = '今天最重要的三件事完成了吗';
    vi.spyOn(f.rt, 'interpretRequirement').mockResolvedValue(JSON.stringify({
      items: [{ kind: 'today_all_accepted', quote: question }, { kind: 'calendar', quote, selector }],
    }));
    await expectMixedLookupRefused(f, quote, 'pa24_route');
  });

  it.each(['pa24_route', 'pa24_delegate'])('%s 命中完整英文登记名时只读该日历', async tool => {
    const f = await routingFixture({ router: true, stubLark: true,
      config: { sources: { ...SOURCES, entries: [{ ...PERSONAL, name: 'My Calendar' }, TEAM, TODO] } } });
    cleanup.push(() => f.cleanup());
    const quote = 'check My Calendar';
    await ownerMessage(f, EVENT_E, 'Have I completed my top three priorities today? Also ' + quote);
    const workId = await acceptMixedLookup(f, quote, tool, 'Check calendar');
    const { snapshot } = await f.repos.workMandates.forWork(workId);
    expect(snapshot.capabilities.map(c => c.targets?.map(t => t.sourceId))).toEqual([[PERSONAL.id], [PERSONAL.id]]);
  });

  it.each(['pa24_route', 'pa24_delegate'])('%s 只提项目名不授予日历读取', async tool => {
    for (const [name, quote] of [['Apollo', 'check Apollo'], ['Apollo', '查 Apollo'], ['Apollo', '查 Apollo 的冲突'], ['今日头条', '查今日头条'], ['今日工作', '今日工作例会几点开']]) {
      const f = await routingFixture({ router: true, stubLark: true,
        config: { sources: { ...SOURCES, mappings: [{ domain: 'calendar', kind: 'project', name, sourceId: TEAM.id }] } } });
      cleanup.push(() => f.cleanup());
      await ownerMessage(f, EVENT_E, 'Have I completed my top three priorities today? Also ' + quote);
      await expectMixedLookupRefused(f, quote, tool);
    }
  });
  it.each(['pa24_route', 'pa24_delegate'])('%s 带来源名称的会议时间问题只授权该来源', async tool => {
    const f = await opened(), quote = '团队日历的周会几点开';
    await ownerMessage(f, EVENT_E, '今天最重要的三件事完成了吗？另外' + quote + '？');
    const workId = await acceptMixedLookup(f, quote, tool, LINE_A);
    const { snapshot } = await f.repos.workMandates.forWork(workId);
    expect(snapshot.capabilities.map(c => c.targets?.map(t => t.sourceId))).toEqual([[TEAM.id], [TEAM.id]]);
  });

  it.each(['请仅限团队日历', '范围是团队日历', '请不要查个人日历', '只查团队日历',
    '只查 cal-team 并列出我的待办', '只查 Apollo 的会议和待办'])('不能另列一个分派项丢弃限定语 %s', async qualifier => {
    const f = await opened(), quote = '查日程';
    await ownerMessage(f, EVENT_E, '今天最重要的三件事完成了吗？另外' + quote + '，' + qualifier);
    const { call } = await leadTurn(f, 1, EVENT_E);
    const items = [{ ...QUERY, quote }, { quote: qualifier, role: 'memo', title: '记录' }];
    const { results } = ok(await call('pa24_route', { items, decisions: [{ quote, line: LINE_A }] }));
    expect(results[0].outcome).toBe('refused');
    expect(f.launches()).toBe(0);
  });

  it.each(['查', '只查'])('两个独立日历查询各自固定原话指向的来源 %s', async verb => {
    const f = await opened(), team = verb + '明天的团队日历', personal = verb + '后天的个人日历';
    await ownerMessage(f, EVENT_E, '今天最重要的三件事完成了吗？另外' + team + '。再' + personal + '。');
    const { call } = await leadTurn(f, 1, EVENT_E);
    const items = [team, personal].map(quote => ({ ...QUERY, quote }));
    const first = ok(await call('pa24_route', { items, decisions: [{ quote: team, line: LINE_A }] })).results[0];
    expect(first.outcome, first.reason).toBe('accepted');
    const second = ok(await call('pa24_delegate', { worker: 'calendar', title: QUERY.title, instruction: personal }));
    for (const [work, source] of [[first, TEAM], [second, PERSONAL]]) {
      const { snapshot } = await f.repos.workMandates.forWork(work.workId);
      expect(snapshot.capabilities.map(c => c.targets.map(t => t.sourceId))).toEqual([[source.id], [source.id]]);
    }
  });

  it('指明了获准的来源：照原请求放行', async () => {
    const { f, worker } = await queryItem({ targets: { calendar: 'cal-team' } });
    const answer = await f.rt.workerActions.run({ action: 'calendar_query', ...WINDOW, sourceId: 'cal-team' }, worker);
    expect(summaries(answer)).toEqual(['团队周会']);
    expect(await reads(f)).toEqual(['cal_team']);
  });

  it('指明了另一个登记的来源：拒绝并记录，处理器不运行', async () => {
    const { f, workId, worker } = await queryItem({ targets: { calendar: 'cal-team' } });
    const answer = await f.rt.workerActions.run({ action: 'calendar_query', ...WINDOW, sourceId: 'cal-personal' }, worker);
    expect(answer).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'calendar_query' });
    expect(answer.reason).toContain('个人日历');
    expect(answer.reason).toContain('团队日历');
    expect(await refusals(f, workId)).toEqual([{ work_item_id: workId, mandate_id: await mandateOf(f, workId), action: 'calendar_query',
      requested_domain: 'calendar', requested_source_id: 'cal-personal', granted: expect.objectContaining({ name: 'calendar_query' }), code: 'target_outside', reason: answer.reason }]);
    expect(await reads(f)).toEqual([]);
  });

  it('没给本项指定来源：读照旧覆盖全部登记来源', async () => {
    const { f, worker } = await queryItem();
    const answer = await f.rt.workerActions.run({ action: 'calendar_query', ...WINDOW }, worker);
    expect(answer.sources.map(source => source.sourceId)).toEqual(['cal-personal', 'cal-team']);
    expect(summaries(answer)).toEqual(['团队周会', '体检复查']);
    expect((await reads(f)).sort()).toEqual(['cal_personal', 'cal_team']);
  });
});

describe('写：只凭本项拿到的那份写授权（验收 4）', () => {
  it('专业 Worker 的旧授权快照含创建项目和跨来源查询，也不能执行或当作可用动作返回', async () => {
    const { f, worker, workId } = await accepted({ quote: B, line: '待办查询', decision: { targets: { todo: 'todo-main' } } });
    const { snapshot } = await f.rt.repos.workMandates.forWork(workId);
    const inherited = ['project_create', 'project_progress'].map(name => ({ kind: 'pa24', name, effect: 'write', recovery: 'ledger' }));
    snapshot.capabilities.push(...inherited);
    await f.rows('update pa24.work_mandate set snapshot = $1 where work_item_id = $2', [JSON.stringify(snapshot), workId]);
    for (const { name: action } of inherited) {
      const result = await f.rt.workerActions.run({ action, name: '越权项目' }, worker);
      expect(result).toMatchObject({ status: 'rejected', businessExecuted: false, allowedActions: ['task_get', 'task_list'] });
    }
    expect((await refusals(f, workId)).map(row => row.granted)).toEqual(inherited);
    expect(await f.rows('select 1 from pa24.project')).toEqual([]);
  });

  it('指定日历后，不能用规划汇总绕开读取范围，也不能凭日历写授权采纳计划', async () => {
    const { f, worker, workId } = await writeItem({ writes: [{ domain: 'calendar', quote: WRITE }], targets: { calendar: 'cal-team' } });
    const actions = ['plan_today', 'overview_today', 'planning_context', 'plan_preview', 'plan_adopt'];
    for (const action of actions) {
      const result = await f.rt.workerActions.run({ action }, worker);
      expect(result).toMatchObject({ status: 'rejected', businessExecuted: false, action });
      expect(result.allowedActions).not.toContain(action);
    }
    expect((await refusals(f, workId)).map(row => row.action)).toEqual(actions);
    expect(await reads(f)).toEqual([]);
    expect(await writes(f)).toEqual([]);
  });

  it('没拿到写授权的项调 calendar_create：拒绝并记录，平台写 0；答复列出本项获准的动作', async () => {
    const { f, workId, worker } = await queryItem({ targets: { calendar: 'cal-team' } });
    const answer = await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, worker);
    expect(answer).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'calendar_create' });
    expect(answer.reason).toContain('calendar_create');
    // What the item may do instead is what it was granted, not everything its role could ever do.
    expect(answer.allowedActions).toContain('calendar_query');
    expect(answer.allowedActions).not.toContain('calendar_create');
    expect(await refusals(f, workId)).toEqual([{ work_item_id: workId, mandate_id: await mandateOf(f, workId), action: 'calendar_create',
      requested_domain: null, requested_source_id: null, granted: null, code: 'not_granted', reason: answer.reason }]);
    expect(await writes(f)).toEqual([]);
  });

  it('拿到写授权的项：获准日历写 1 次、操作记录带主人原话依据；另一日历 0', async () => {
    const { f, workId, worker } = await writeItem({ writes: [{ domain: 'calendar', quote: WRITE }], targets: { calendar: 'cal-team' } });
    const done = await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, worker);
    expect(done.status).not.toBe('rejected');
    expect(done.sourceId).toBe('cal-team');
    expect(await createdOn(f)).toEqual(['cal_team']);
    expect((await f.platformEvents()).map(event => [event.calendar_id, event.summary])).toContainEqual(['cal_team', '复盘会']);
    // The operation keeps the words of the owner it rests on, and the authorization it was granted under.
    const [operation] = await f.rows('select action, params from pa24.action_operation where work_item_id = $1', [workId]);
    expect(operation.action).toBe('calendar.create');
    expect(operation.params.request._authorization).toMatchObject({ mandateId: await mandateOf(f, workId), basis: { quote: WRITE },
      // The owner's words the item rests on, as the entry took them down — not the executor's restatement of them.
      ownerInput: { kind: 'feishu', sourceId: EVENT_E, messages: [{ id: EVENT_E, text: `查一下明天下午的日程，${WRITE}，再列出今天到期的待办` }] } });
    expect(operation.params.mandateId).toBe(await mandateOf(f, workId));

    // The other calendar is outside this item's authorization.
    const other = await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE, sourceId: 'cal-personal' }, worker);
    expect(other).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'calendar_create' });
    expect((await refusals(f, workId)).at(-1)).toMatchObject({ action: 'calendar_create', requested_source_id: 'cal-personal', code: 'target_outside' });
    expect(await createdOn(f)).toEqual(['cal_team']);
  });

  it('旧快照用同一消息里另一项的真实文字作为写依据，调用仍被拒且不改快照', async () => {
    const { f, worker, workId } = await writeItem({ writes: [{ domain: 'calendar', quote: WRITE }] });
    const { snapshot } = await f.rt.repos.workMandates.forWork(workId);
    const grant = snapshot.capabilities.find(grant => grant.name === 'calendar_create');
    grant.basis = { quote: A, start: 0, end: A.length };
    await f.rows('update pa24.work_mandate set snapshot = $1 where work_item_id = $2', [JSON.stringify(snapshot), workId]);
    const answer = await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, worker);
    expect(answer).toMatchObject({ status: 'rejected', businessExecuted: false });
    expect(answer.allowedActions).not.toContain('calendar_create');
    expect((await refusals(f, workId))[0]).toMatchObject({ granted: grant, code: 'not_granted' });
    expect((await f.rt.repos.workMandates.forWork(workId)).snapshot).toEqual(snapshot);
    expect(await writes(f)).toEqual([]);
  });

  it('同一来源 ID 改登记其他日历，Worker 不可再读写，原授权保留', async () => {
    const { f, worker, workId } = await writeItem({ writes: [{ domain: 'calendar', quote: WRITE }], targets: { calendar: 'cal-team' } });
    const { snapshot } = await f.rt.repos.workMandates.forWork(workId);
    await f.rt.workspacePreferences.update({ sources: { ...SOURCES, entries: [PERSONAL, { ...TEAM, resourceId: 'another' }, TODO] } },
      f.rt.workspaceBinding, (await f.rt.sourcePanel.sources()).configHash);
    for (const args of [{ action: 'calendar_query', ...WINDOW }, { action: 'calendar_create', ...CREATE, sourceId: TEAM.id }]) {
      const result = await f.rt.workerActions.run(args, worker);
      expect(result).toMatchObject({ status: 'rejected', businessExecuted: false });
      expect(result.allowedActions).not.toContain(args.action);
    }
    expect(await refusals(f, workId)).toHaveLength(2);
    expect((await f.rt.repos.workMandates.forWork(workId)).snapshot).toEqual(snapshot);
    expect(await reads(f)).toEqual([]);
    expect(await writes(f)).toEqual([]);
  });

  it('来源移除后以完全相同的登记重建，即使指纹相同也不再沿用上次的写授权', async () => {
    const { f, worker } = await writeItem({ writes: [{ domain: 'calendar', quote: WRITE }], targets: { calendar: TEAM.id } });
    for (const entries of [[PERSONAL, TODO], SOURCES.entries]) {
      await f.rt.workspacePreferences.update({ sources: { ...SOURCES, entries } }, f.rt.workspaceBinding, (await f.rt.sourcePanel.sources()).configHash);
    }
    expect(await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, worker)).toMatchObject({ status: 'rejected', businessExecuted: false });
    expect(await writes(f)).toEqual([]);
  });

  it('拿到写授权、没指定来源的项：写到接纳时的工作区缺省日历，之后缺省变了也不跟', async () => {
    const WORDS = '建一个复盘会';
    const { f, worker } = await writeItem({ writes: [{ domain: 'calendar', quote: WORDS }] }, WORDS);
    // As the panel saves it: against the sources the editor loaded.
    await f.rt.workspacePreferences.update({ sources: { ...SOURCES, defaults: { ...SOURCES.defaults, calendar: 'cal-team' } } },
      f.rt.workspaceBinding, (await f.rt.sourcePanel.sources()).configHash);
    const done = await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, worker);
    expect(done.sourceId).toBe('cal-personal');
    expect(await createdOn(f)).toEqual(['cal_personal']);
  });

  it('主人要「发给客户」：会议邀请、带参会人的日程都拒绝并记录，对客户发 0', async () => {
    const WORDS = '建一个客户复盘会发给客户';
    const { f, workId, worker } = await writeItem({ writes: [{ domain: 'calendar', quote: '建一个客户复盘会' }] }, WORDS);
    const meeting = await f.rt.workerActions.run({ action: 'meeting_schedule', title: '客户复盘会', start: CREATE.start, end: CREATE.end, attendees: [{ openId: 'ou_customer' }], instruction: '发给客户' }, worker);
    expect(meeting).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'meeting_schedule' });
    const withGuests = await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE, attendees: ['ou_customer'], instruction: '发给客户' }, worker);
    expect(withGuests).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'calendar_create' });
    expect((await refusals(f, workId)).map(row => [row.action, row.code])).toEqual([['meeting_schedule', 'third_party'], ['calendar_create', 'third_party']]);
    expect(await writes(f)).toEqual([]);
    // The same event without guests is on the owner's own calendar: it may be written, and still invites nobody.
    const own = await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, worker);
    expect(own.status).not.toBe('rejected');
    // The calendar as the platform names it: this item fixed no source, so it is the workspace default.
    expect(await createdOn(f)).toEqual(['cal_personal']);
    expect(await sends(f)).toEqual([]);
  });

  it('待办的项：把待办分派给别人、对外发信、建待办时把别人设成负责人——都拒绝并记录，平台写 0；负责人是主人自己的照常建', async () => {
    const WORDS = '建一条待办：给客户回电话';
    const { f, workId, worker } = await writeItem({ writes: [{ domain: 'todo', quote: WORDS }] }, WORDS, `查一下明天下午的日程，${WORDS}，再列出今天到期的待办`,
      { quote: WORDS, role: 'tasks', title: '客户回电' });
    const asked = { summary: '给客户回电话', due: `${DAY}T17:00:00+08:00` };
    const assigned = await f.rt.workerActions.run({ action: 'task_create', ...asked, assigneeIds: ['ou_customer'] }, worker);
    const reassigned = await f.rt.workerActions.run({ action: 'task_assign', guid: 'tskstub-1', assigneeIds: ['ou_customer'] }, worker);
    const mailed = await f.rt.workerActions.run({ action: 'outreach_send', content: '您好，方便时回个电话', instruction: '发给客户' }, worker);
    for (const answer of [assigned, reassigned, mailed]) expect(answer).toMatchObject({ status: 'rejected', businessExecuted: false });
    expect((await refusals(f, workId)).map(row => [row.action, row.code])).toEqual([['task_create', 'third_party'], ['task_assign', 'third_party'], ['outreach_send', 'third_party']]);
    expect(await writes(f)).toEqual([]);
    // The owner's own to-do is what the item was asked for.
    const own = await f.rt.workerActions.run({ action: 'task_create', ...asked, assigneeIds: ['owner'] }, worker);
    expect(own.status).not.toBe('rejected');
    expect((await f.larkCalls()).filter(call => call.args[0] === 'task' && call.args[2] === 'create').map(call => JSON.parse(call.args[call.args.indexOf('--data') + 1]).members))
      .toEqual([[{ id: 'owner', type: 'user', role: 'assignee' }]]);
    expect(await sends(f)).toEqual([]);
  });

  it('拒绝记录在运行详情里可查，按先后', async () => {
    const { f, workId, worker } = await queryItem({ targets: { calendar: 'cal-team' } });
    await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, worker);
    await f.rt.workerActions.run({ action: 'calendar_query', ...WINDOW, sourceId: 'cal-personal' }, worker);
    const detail = await f.rt.runHistory.work({ workId, workspaceBinding: f.rt.workspaceBinding });
    expect(detail.refusals.map(row => [row.action, row.code])).toEqual([['calendar_create', 'not_granted'], ['calendar_query', 'target_outside']]);
    expect(detail.refusals.every(row => row.work_item_id === workId)).toBe(true);
  });
});

describe('不经入口接纳的交办', () => {
  it('直接分派的交办照旧：读覆盖全部登记来源，不记录拒绝', async () => {
    const f = await routingFixture({ stubLark: true, config: { sources: SOURCES } }); cleanup.push(() => f.cleanup());
    await f.seedEvents([
      { event_id: 'team-1', calendar_id: 'cal_team', summary: '团队周会', start: at('15:00'), end: at('16:00'), timezone: 'Asia/Shanghai', status: 'active' },
      { event_id: 'personal-1', calendar_id: 'cal_personal', summary: '体检复查', start: at('15:30'), end: at('16:30'), timezone: 'Asia/Shanghai', status: 'active' },
    ]);
    const delegated = await f.rt.delegate({ worker: 'calendar', title: '日程核对', instruction: '本人明确办理日程查询与分派' }, f.agents.get(f.access()));
    const answer = await f.rt.workerActions.run({ action: 'calendar_query', ...WINDOW }, f.agents.get(delegated.workId));
    expect(answer.sources.map(source => source.sourceId)).toEqual(['cal-personal', 'cal-team']);
    expect(await f.rows('select count(*) as n from pa24.action_refusal')).toEqual([{ n: 0 }]);
  });
});

// #352: the authorization is read again at every action, as it stands now. One the owner withdrew allows nothing
// from then on, for either executor; one gone missing from work the entry accepted is damaged data and runs nothing.
describe('#352 授权撤回之后，或快照缺失', () => {
  const GRANT = { writes: [{ domain: 'calendar', quote: WRITE }], targets: { calendar: 'cal-team' } };
  const revoke = (f, workId) => f.rt.db.withTransaction(tx => f.rt.repos.workItems.setMandateState(tx, workId, 'revoked'));
  /** A managed business Skill's item, accepted read-only as the sample asks, its run started. */
  async function skillItem() {
    const f = await routingFixture({ router: true, stubLark: true, config: { sources: SOURCES } }); cleanup.push(() => f.cleanup());
    const skill = await managedSkill(f.rt.db);
    await f.rt.workspacePreferences.update({ enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'], extraBusinessSkills: [skill.entry.name] });
    await ownerMessage(f, EVENT_E, '下班前把到期待办列出来，标上来源');
    const { call } = await leadTurn(f, 1, EVENT_E);
    const decided = ok(await call('pa24_route', { items: [{ quote: '把到期待办列出来', role: 'skill', title: '到期待办' }],
      decisions: [{ quote: '把到期待办列出来', line: '到期待办：列出今天到期的待办', skill: skill.entry.name, note: '只读待办，不改待办' }] })).results[0];
    expect(decided.outcome, JSON.stringify(decided)).toBe('accepted');
    await until(() => f.launches() === 1, 'the Skill run to be started');
    const [run] = await f.rows('select session_id from pa24.skill_run');
    return { f, workId: decided.workId, runner: f.agents.get(run.session_id) };
  }
  it('主人撤回了这一项的授权、运行还在：同一运行向原获准目标再发起原本允许的写入——拒绝并记录，平台新增写入 0；交办和运行不动', async () => {
    const { f, workId, worker } = await writeItem(GRANT);
    // Before the withdrawal: one real write to the approved target.
    expect((await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, worker)).status).not.toBe('rejected');
    expect(await createdOn(f)).toEqual(['cal_team']);

    await revoke(f, workId);

    const again = await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE, summary: '第二次复盘会' }, worker);
    expect(again).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'calendar_create', allowedActions: [] });
    expect(again.reason).toContain('撤回');
    // The request named no source: what it was going to is the one it was granted.
    expect((await refusals(f, workId)).at(-1)).toMatchObject({ work_item_id: workId, mandate_id: await mandateOf(f, workId), action: 'calendar_create',
      requested_domain: 'calendar', requested_source_id: 'cal-team', granted: expect.objectContaining({ name: 'calendar_create' }), code: 'revoked', reason: again.reason });
    expect(await createdOn(f)).toEqual(['cal_team']);
    expect(await f.rows('select status, mandate_state from pa24.work_item where id = $1', [workId])).toEqual([{ status: 'running', mandate_state: 'revoked' }]);
  });

  it('读也一样：撤回的是整项授权', async () => {
    const { f, workId, worker } = await queryItem({ targets: { calendar: 'cal-team' } });
    await revoke(f, workId);
    expect(await f.rt.workerActions.run({ action: 'calendar_query', ...WINDOW }, worker)).toMatchObject({ status: 'rejected', allowedActions: [] });
    expect((await refusals(f, workId)).at(-1)).toMatchObject({ action: 'calendar_query', code: 'revoked' });
    expect(await reads(f)).toEqual([]);
  });

  it('受管业务 Skill 的运行：主人撤回授权后，业务动作同样拒绝并记录', async () => {
    const { f, workId, runner } = await skillItem();
    expect((await f.rt.workerActions.run({ action: 'task_list' }, runner)).status).not.toBe('rejected');

    await revoke(f, workId);

    const after = await f.rt.workerActions.run({ action: 'task_list' }, runner);
    expect(after).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'task_list', allowedActions: [] });
    expect(after.reason).toContain('撤回');
    expect((await refusals(f, workId)).at(-1)).toMatchObject({ action: 'task_list', code: 'revoked', reason: after.reason });
  });

  it('受管业务 Skill 的运行丢了授权快照：同样按数据异常拒绝', async () => {
    const { f, workId, runner } = await skillItem();
    await f.rows('delete from pa24.work_mandate where work_item_id = $1', [workId]);

    const after = await f.rt.workerActions.run({ action: 'task_list' }, runner);

    expect(after).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'task_list', allowedActions: [] });
    expect(after.reason).toContain('数据异常');
    expect((await refusals(f, workId)).at(-1)).toMatchObject({ action: 'task_list', code: 'no_mandate' });
  });

  it('经分派接纳的交办丢了授权快照：动作一律拒绝、记为数据异常并告警一次，平台 0', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { f, workId, worker } = await writeItem(GRANT);
      await f.rows('delete from pa24.work_mandate where work_item_id = $1', [workId]);
      const first = await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, worker);
      expect(first).toMatchObject({ status: 'rejected', businessExecuted: false, allowedActions: [] });
      expect(first.reason).toContain('数据异常');
      await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, worker);
      expect((await refusals(f, workId)).map(row => row.code)).toEqual(['no_mandate', 'no_mandate']);
      expect(warned.mock.calls.filter(call => String(call[0]).includes('数据异常'))).toHaveLength(1);
      expect(await writes(f)).toEqual([]);
    } finally { warned.mockRestore(); }
  });
});

// #350: a managed business Skill's item is authorized as a professional role's is — on what the Skill declares,
// narrowed to the item. The read-only schedule executor of the acceptance may be either.
describe('受管业务 Skill 的项：同样只凭本项拿到的那份授权', () => {
  const ACTIONS = ['calendar_query', 'calendar_create'];
  /** A managed business Skill that declares `actions`; its one item is the owner's `words`, accepted as `decision`
   *  says, and its run is started. */
  async function skillItem(actions, decision = {}, words = WRITE) {
    const f = await opened();
    const skill = await managedSkill(f.rt.db, { displayName: '日程助手', name: 'schedule-helper', actions });
    await f.rt.workspacePreferences.update({ enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'], extraBusinessSkills: [skill.entry.name] });
    await ownerMessage(f, EVENT_E, words);
    const { call } = await leadTurn(f, 1, EVENT_E);
    const decided = ok(await call('pa24_route', { items: [{ quote: words, role: 'skill', title: '建复盘会' }],
      decisions: [{ quote: words, line: '建复盘会：在团队日历上建一个复盘会', skill: skill.entry.name, ...decision }] })).results[0];
    expect(decided.outcome, JSON.stringify(decided)).toBe('accepted');
    await until(() => f.launches() === 1, 'the Skill run to be started');
    const [run] = await f.rows('select session_id from pa24.skill_run');
    return { f, workId: decided.workId, runner: f.agents.get(run.session_id) };
  }

  it('只变更同一来源 ID 的登记身份也不能沿用受管业务 Skill 的读写授权', async () => {
    const { f, workId, runner } = await skillItem(ACTIONS, { writes: [{ domain: 'calendar', quote: WRITE }], targets: { calendar: TEAM.id } });
    await f.rt.workspacePreferences.update({ sources: { ...SOURCES, entries: [PERSONAL, { ...TEAM, ownerId: 'new-owner' }, TODO] } },
      f.rt.workspaceBinding, (await f.rt.sourcePanel.sources()).configHash);
    for (const args of [{ action: 'calendar_query', ...WINDOW, sourceId: TEAM.id }, { action: 'calendar_create', ...CREATE }]) {
      expect(await f.rt.workerActions.run(args, runner)).toMatchObject({ status: 'rejected', businessExecuted: false, allowedActions: [] });
    }
    expect(await refusals(f, workId)).toHaveLength(2);
    expect(await reads(f)).toEqual([]);
    expect(await writes(f)).toEqual([]);
  });

  it('受管业务 Skill 的备忘查询可执行，声明的保存动作在接纳与旧快照调用时都被挡住', async () => {
    const { f, workId, runner } = await skillItem(['memo_find', 'memo_save'], {}, '查找纪要');
    const { snapshot } = await f.rt.repos.workMandates.forWork(workId);
    expect(snapshot.capabilities.map(grant => grant.name)).toEqual(['memo_find']);
    expect(await f.rt.workerActions.run({ action: 'memo_find', query: '纪要' }, runner)).toMatchObject({ count: 0 });
    const args = { action: 'memo_save', topic: '纪要', content: '不能保存' };
    const denied = { status: 'rejected', businessExecuted: false, allowedActions: ['memo_find'] };
    expect(await f.rt.workerActions.run(args, runner)).toMatchObject(denied);
    const old = { kind: 'pa24', name: 'memo_save', effect: 'write', recovery: 'ledger' };
    snapshot.capabilities.push(old);
    await f.rows('update pa24.work_mandate set snapshot = $1 where work_item_id = $2', [JSON.stringify(snapshot), workId]);
    expect(await f.rt.workerActions.run(args, runner)).toMatchObject(denied);
    expect((await refusals(f, workId)).map(row => [row.code, row.granted])).toEqual([['not_granted', null], ['not_granted', old]]);
    expect(await f.rows('select 1 from pa24.action_operation where work_item_id = $1', [workId])).toEqual([]);
    expect(await f.larkCalls()).toEqual([]);
  });

  it('没拿到写授权：Skill 声明了的 calendar_create 也拒绝并记录，平台写 0；答复列出本项获准的动作', async () => {
    const { f, workId, runner } = await skillItem(ACTIONS);
    const answer = await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, runner);
    expect(answer).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'calendar_create' });
    expect(answer.allowedActions).toEqual(['calendar_query']);
    expect((await refusals(f, workId)).at(-1)).toMatchObject({ work_item_id: workId, mandate_id: await mandateOf(f, workId), action: 'calendar_create',
      requested_domain: null, requested_source_id: null, granted: null, code: 'not_granted', reason: answer.reason });
    expect(await writes(f)).toEqual([]);
  });

  it('拿到写授权：只写获准日历，操作记录带主人原话依据；另一日历拒绝并记录', async () => {
    const { f, workId, runner } = await skillItem(ACTIONS, { writes: [{ domain: 'calendar', quote: WRITE }], targets: { calendar: 'cal-team' } });
    const done = await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, runner);
    expect(done.status).not.toBe('rejected');
    expect(done.sourceId).toBe('cal-team');
    expect(await createdOn(f)).toEqual(['cal_team']);
    // The operation keeps the words of the owner it rests on, and the authorization it was granted under.
    const [operation] = await f.rows('select action, params from pa24.action_operation where work_item_id = $1', [workId]);
    expect(operation.action).toBe('calendar.create');
    expect(operation.params.request._authorization).toMatchObject({ mandateId: await mandateOf(f, workId), basis: { quote: WRITE },
      ownerInput: { kind: 'feishu', sourceId: EVENT_E, messages: [{ id: EVENT_E, text: WRITE }] } });
    const other = await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE, sourceId: 'cal-personal' }, runner);
    expect(other).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'calendar_create' });
    expect((await refusals(f, workId)).at(-1)).toMatchObject({ action: 'calendar_create', requested_source_id: 'cal-personal', code: 'target_outside' });
    expect(await createdOn(f)).toEqual(['cal_team']);
  });

  it('主人要「发给客户」：带参会人的日程拒绝并记录，对客户发 0；不带参会人的照常写，也不邀请任何人', async () => {
    const WORDS = '建一个客户复盘会';
    const { f, workId, runner } = await skillItem(ACTIONS, { writes: [{ domain: 'calendar', quote: WORDS }] }, WORDS);
    const withGuests = await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE, attendees: ['ou_customer'], instruction: '发给客户' }, runner);
    expect(withGuests).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'calendar_create' });
    expect((await refusals(f, workId)).map(row => [row.action, row.code])).toEqual([['calendar_create', 'third_party']]);
    expect(await writes(f)).toEqual([]);
    expect((await f.rt.workerActions.run({ action: 'calendar_create', ...CREATE }, runner)).status).not.toBe('rejected');
    expect(await sends(f)).toEqual([]);
  });

  it('受管 Skill 独立查询日历只可使用已声明的日程查询和原话指定的来源', async () => {
    const { f, workId, runner } = await skillItem([...ACTIONS, 'task_list'], {}, '只查团队日历');
    const { snapshot } = await f.rt.repos.workMandates.forWork(workId);
    expect(snapshot.capabilities).toMatchObject([{ name: 'calendar_query', effect: 'read', targets: [{ sourceId: TEAM.id }] }]);
    for (const args of [{ action: 'calendar_query', ...WINDOW, sourceId: PERSONAL.id },
      { action: 'calendar_create', ...CREATE }, { action: 'task_list' }])
      expect(await f.rt.workerActions.run(args, runner)).toMatchObject({ status: 'rejected', businessExecuted: false });
    await expect(f.rt.workerActions.run({ action: 'planning_context' }, runner)).rejects.toThrow('明确操作范围');
    expect(summaries(await f.rt.workerActions.run({ action: 'calendar_query', ...WINDOW }, runner))).toEqual(['团队周会']);
    expect(await reads(f)).toEqual(['cal_team']);
    expect(await writes(f)).toEqual([]);
  });

  it('读：本项只获准读一个来源——未指定来源的查询只读获准的来源，另一来源读 0 次', async () => {
    const { f, runner } = await skillItem(ACTIONS, { targets: { calendar: 'cal-team' } });
    const answer = await f.rt.workerActions.run({ action: 'calendar_query', ...WINDOW }, runner);
    expect(await reads(f)).toEqual(['cal_team']);
    expect(answer.sources.map(source => source.sourceId)).toEqual(['cal-team']);
    expect(summaries(answer)).toEqual(['团队周会']);
  });
});

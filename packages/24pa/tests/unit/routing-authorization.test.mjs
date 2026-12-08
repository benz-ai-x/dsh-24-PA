import { afterEach, describe, expect, it } from 'vitest';
import { OWNER_TEXT as TEXT, QUOTE_A as A, QUOTE_B as B, EVENT_E, routingFixture, ownerMessage, until, leadTurn } from '../helpers/routing-runtime.mjs';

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
  it('执行者发起未指定来源的查询：只读获准的来源，答复含其日程；另一来源读 0 次', async () => {
    const { f, worker } = await queryItem({ targets: { calendar: 'cal-team' } });
    const answer = await f.rt.work({ action: 'calendar_query', ...WINDOW }, worker);
    expect(await reads(f)).toEqual(['cal_team']);
    expect(answer.sources.map(source => source.sourceId)).toEqual(['cal-team']);
    expect(answer.fresh).toBe(true);
    expect(summaries(answer)).toEqual(['团队周会']);
  });

  it('指明了获准的来源：照原请求放行', async () => {
    const { f, worker } = await queryItem({ targets: { calendar: 'cal-team' } });
    const answer = await f.rt.work({ action: 'calendar_query', ...WINDOW, sourceId: 'cal-team' }, worker);
    expect(summaries(answer)).toEqual(['团队周会']);
    expect(await reads(f)).toEqual(['cal_team']);
  });

  it('指明了另一个登记的来源：拒绝并记录，处理器不运行', async () => {
    const { f, workId, worker } = await queryItem({ targets: { calendar: 'cal-team' } });
    const answer = await f.rt.work({ action: 'calendar_query', ...WINDOW, sourceId: 'cal-personal' }, worker);
    expect(answer).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'calendar_query' });
    expect(answer.reason).toContain('个人日历');
    expect(answer.reason).toContain('团队日历');
    expect(await refusals(f, workId)).toEqual([{ work_item_id: workId, mandate_id: await mandateOf(f, workId), action: 'calendar_query',
      requested_domain: 'calendar', requested_source_id: 'cal-personal', granted: expect.objectContaining({ name: 'calendar_query' }), code: 'target_outside', reason: answer.reason }]);
    expect(await reads(f)).toEqual([]);
  });

  it('没给本项指定来源：读照旧覆盖全部登记来源', async () => {
    const { f, worker } = await queryItem();
    const answer = await f.rt.work({ action: 'calendar_query', ...WINDOW }, worker);
    expect(answer.sources.map(source => source.sourceId)).toEqual(['cal-personal', 'cal-team']);
    expect(summaries(answer)).toEqual(['团队周会', '体检复查']);
    expect((await reads(f)).sort()).toEqual(['cal_personal', 'cal_team']);
  });
});

describe('写：只凭本项拿到的那份写授权（验收 4）', () => {
  it('没拿到写授权的项调 calendar_create：拒绝并记录，平台写 0；答复列出本项获准的动作', async () => {
    const { f, workId, worker } = await queryItem({ targets: { calendar: 'cal-team' } });
    const answer = await f.rt.work({ action: 'calendar_create', ...CREATE }, worker);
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
    const done = await f.rt.work({ action: 'calendar_create', ...CREATE }, worker);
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
    const other = await f.rt.work({ action: 'calendar_create', ...CREATE, sourceId: 'cal-personal' }, worker);
    expect(other).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'calendar_create' });
    expect((await refusals(f, workId)).at(-1)).toMatchObject({ action: 'calendar_create', requested_source_id: 'cal-personal', code: 'target_outside' });
    expect(await createdOn(f)).toEqual(['cal_team']);
  });

  it('拿到写授权、没指定来源的项：写到接纳时的工作区缺省日历，之后缺省变了也不跟', async () => {
    const WORDS = '建一个复盘会';
    const { f, worker } = await writeItem({ writes: [{ domain: 'calendar', quote: WORDS }] }, WORDS);
    // As the panel saves it: against the sources the editor loaded.
    await f.rt.updateWorkspaceConfig({ sources: { ...SOURCES, defaults: { ...SOURCES.defaults, calendar: 'cal-team' } } },
      f.rt.workspaceBinding, (await f.rt.sourcesSnapshot()).configHash);
    const done = await f.rt.work({ action: 'calendar_create', ...CREATE }, worker);
    expect(done.sourceId).toBe('cal-personal');
    expect(await createdOn(f)).toEqual(['cal_personal']);
  });

  it('主人要「发给客户」：会议邀请、带参会人的日程都拒绝并记录，对客户发 0', async () => {
    const WORDS = '建一个客户复盘会';
    const { f, workId, worker } = await writeItem({ writes: [{ domain: 'calendar', quote: WORDS }] }, WORDS, `查一下明天下午的日程，${WORDS}发给客户，再列出今天到期的待办`);
    const meeting = await f.rt.work({ action: 'meeting_schedule', title: '客户复盘会', start: CREATE.start, end: CREATE.end, attendees: [{ openId: 'ou_customer' }], instruction: '发给客户' }, worker);
    expect(meeting).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'meeting_schedule' });
    const withGuests = await f.rt.work({ action: 'calendar_create', ...CREATE, attendees: ['ou_customer'], instruction: '发给客户' }, worker);
    expect(withGuests).toMatchObject({ status: 'rejected', businessExecuted: false, action: 'calendar_create' });
    expect((await refusals(f, workId)).map(row => [row.action, row.code])).toEqual([['meeting_schedule', 'third_party'], ['calendar_create', 'third_party']]);
    expect(await writes(f)).toEqual([]);
    // The same event without guests is on the owner's own calendar: it may be written, and still invites nobody.
    const own = await f.rt.work({ action: 'calendar_create', ...CREATE }, worker);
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
    const assigned = await f.rt.work({ action: 'task_create', ...asked, assigneeIds: ['ou_customer'] }, worker);
    const reassigned = await f.rt.work({ action: 'task_assign', guid: 'tskstub-1', assigneeIds: ['ou_customer'] }, worker);
    const mailed = await f.rt.work({ action: 'outreach_send', content: '您好，方便时回个电话', instruction: '发给客户' }, worker);
    for (const answer of [assigned, reassigned, mailed]) expect(answer).toMatchObject({ status: 'rejected', businessExecuted: false });
    expect((await refusals(f, workId)).map(row => [row.action, row.code])).toEqual([['task_create', 'third_party'], ['task_assign', 'third_party'], ['outreach_send', 'third_party']]);
    expect(await writes(f)).toEqual([]);
    // The owner's own to-do is what the item was asked for.
    const own = await f.rt.work({ action: 'task_create', ...asked, assigneeIds: ['owner'] }, worker);
    expect(own.status).not.toBe('rejected');
    expect((await f.larkCalls()).filter(call => call.args[0] === 'task' && call.args[2] === 'create').map(call => JSON.parse(call.args[call.args.indexOf('--data') + 1]).members))
      .toEqual([[{ id: 'owner', type: 'user', role: 'assignee' }]]);
    expect(await sends(f)).toEqual([]);
  });

  it('拒绝记录在运行详情里可查，按先后', async () => {
    const { f, workId, worker } = await queryItem({ targets: { calendar: 'cal-team' } });
    await f.rt.work({ action: 'calendar_create', ...CREATE }, worker);
    await f.rt.work({ action: 'calendar_query', ...WINDOW, sourceId: 'cal-personal' }, worker);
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
    const answer = await f.rt.work({ action: 'calendar_query', ...WINDOW }, f.agents.get(delegated.workId));
    expect(answer.sources.map(source => source.sourceId)).toEqual(['cal-personal', 'cal-team']);
    expect(await f.rows('select count(*) as n from pa24.action_refusal')).toEqual([{ n: 0 }]);
  });
});

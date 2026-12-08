import { describe, expect, it } from 'vitest';
import { authorizeWorkAction } from '../../lib/work-authorization.js';

// #350: every business action of a work item the entry routed is checked against that item's own authorization
// before any handler runs. The decision is made here, from the mandate fixed at acceptance and the request:
// what is not granted is refused, a target outside the grant is refused, and a request that names no target
// takes the one the grant fixed. Refusing is what reaches no handler and no platform.

const MESSAGE = '查一下明天下午的日程，在团队日历上建一个复盘会';
const ASKED = '在团队日历上建一个复盘会';
const SOURCES = { version: 1, entries: [
  { id: 'cal-personal', domain: 'calendar', platform: 'feishu', name: '个人日历', purpose: 'personal', ownerId: 'owner', resourceKind: 'calendar', resourceId: 'cal_personal', filter: 'all', access: 'readwrite', enabled: true },
  { id: 'cal-team', domain: 'calendar', platform: 'feishu', name: '团队日历', purpose: 'company', ownerId: 'owner', resourceKind: 'calendar', resourceId: 'cal_team', filter: 'all', access: 'readwrite', enabled: true },
], defaults: { calendar: 'cal-personal', todo: null }, mappings: [], meetingDurationMinutes: null };
const BASIS = { quote: ASKED, start: MESSAGE.indexOf(ASKED), end: MESSAGE.length };
const OWNER = { kind: 'feishu', sourceId: 'om_e', authority: 'authority-1', messages: [{ id: 'om_e', text: MESSAGE }] };
const grant = (name, extra = {}) => ({ kind: 'pa24', name, effect: 'read', recovery: 'ledger', ...extra });
const TEAM = { domain: 'calendar', sourceId: 'cal-team', capability: 'read' };
/** What accepting "在团队日历上建一个复盘会" as a calendar item fixed: reads and the calendar writes on the team calendar, the write on the owner's words. */
const ITEM = { id: 'mandate-a', decisionId: 'decision-a', access: 'item', ownerEvidence: { triggerIds: ['om_e'], ownerIntentRef: BASIS }, capabilities: [
  grant('calendar_busy', { targets: [TEAM] }), grant('calendar_query', { targets: [TEAM] }),
  grant('calendar_create', { effect: 'write', targets: [{ ...TEAM, capability: 'create' }], basis: BASIS }),
  grant('meeting_schedule', { effect: 'write' }), grant('plan_today', { effect: 'write' }),
] };
/** The owner as the platform knows her: who a to-do's assignee or a message's recipient may be. */
const RECIPIENT = 'ou_owner';
const ask = (action, args, mandate = ITEM) => authorizeWorkAction({ action, args, mandate, owner: OWNER, sources: SOURCES, recipient: RECIPIENT });
/** A to-do item granted the to-do write on its list, as the role declares the rest. */
const LIST = { domain: 'todo', sourceId: 'todo-list', capability: 'create' };
const TODOS = { ...ITEM, id: 'mandate-b', decisionId: 'decision-b', capabilities: [
  grant('task_list', { targets: [{ ...LIST, capability: 'read' }] }), grant('task_get', { targets: [{ ...LIST, capability: 'read' }] }),
  grant('task_create', { effect: 'write', targets: [LIST], basis: BASIS }), grant('task_complete', { effect: 'write', targets: [{ ...LIST, capability: 'update' }], basis: BASIS }),
  grant('task_cancel', { effect: 'write', targets: [{ ...LIST, capability: 'cancel' }], basis: BASIS }), grant('task_assign', { effect: 'write' }), grant('outreach_send', { effect: 'write' }),
] };
const refused = verdict => { expect(verdict.allowed, JSON.stringify(verdict)).toBe(false); return verdict; };
const WINDOW = { from: '2026-12-10T13:00:00+08:00', to: '2026-12-10T18:00:00+08:00' };

describe('读：只读授权里登记的那个来源', () => {
  it('请求没指明来源：固定到授权里的来源，处理器拿到的是它', () => {
    expect(ask('calendar_query', { ...WINDOW })).toEqual({ allowed: true, args: { ...WINDOW, sourceId: 'cal-team' } });
  });
  it('指明了获准的来源（编号或名称）：照原请求放行', () => {
    expect(ask('calendar_query', { ...WINDOW, sourceId: 'cal-team' })).toEqual({ allowed: true, args: { ...WINDOW, sourceId: 'cal-team' } });
    expect(ask('calendar_query', { ...WINDOW, sourceId: '团队日历' }).allowed).toBe(true);
  });
  it('指明了另一个已登记的来源：拒绝，记下请求的目标；原请求不被改写', () => {
    const verdict = refused(ask('calendar_query', { ...WINDOW, sourceId: 'cal-personal' }));
    expect(verdict).toMatchObject({ code: 'target_outside', target: { domain: 'calendar', sourceId: 'cal-personal' } });
    expect(verdict.reason).toContain('团队日历');
  });
  it('按原生日历标识指到另一个来源：同样拒绝', () => {
    expect(refused(ask('calendar_busy', { ...WINDOW, calendarId: 'cal_personal' })).code).toBe('target_outside');
  });
  it('指到没登记的来源：拒绝并说明，不改用缺省来源', () => {
    expect(refused(ask('calendar_query', { ...WINDOW, calendarId: 'cal_other' })).code).toBe('target_unknown');
    expect(refused(ask('calendar_query', { ...WINDOW, sourceId: 'nope' })).reason).toContain('明确指定的来源未登记');
  });
  it('授权没限定来源的读：原请求放行', () => {
    const open = { ...ITEM, capabilities: [grant('calendar_query')] };
    expect(ask('calendar_query', { ...WINDOW, sourceId: 'cal-personal' }, open)).toEqual({ allowed: true, args: { ...WINDOW, sourceId: 'cal-personal' } });
  });
});

describe('写：只凭本项拿到的那份写授权', () => {
  const CREATE = { summary: '复盘会', start: '2026-12-11T15:00:00+08:00', end: '2026-12-11T16:00:00+08:00' };
  it('没指明来源：固定到授权里的来源，并带上本项的主人原话依据', () => {
    expect(ask('calendar_create', CREATE)).toEqual({ allowed: true, args: { ...CREATE, sourceId: 'cal-team',
      _authorization: { mandateId: 'mandate-a', decisionId: 'decision-a', ownerInput: OWNER, basis: BASIS } } });
  });
  it('指明了授权里的来源：放行并带依据', () => {
    expect(ask('calendar_create', { ...CREATE, calendarId: 'cal_team' })).toMatchObject({ allowed: true, args: { _authorization: { mandateId: 'mandate-a', basis: BASIS } } });
  });
  it('指明了另一个已登记的来源：拒绝，记下请求的目标', () => {
    expect(refused(ask('calendar_create', { ...CREATE, sourceId: 'cal-personal' }))).toMatchObject({ code: 'target_outside', target: { domain: 'calendar', sourceId: 'cal-personal' } });
  });
  it('这一项没有拿到的写动作：拒绝，并列出它有的动作', () => {
    const verdict = refused(ask('task_create', { summary: 'x' }));
    expect(verdict.code).toBe('not_granted');
    expect(verdict.grant).toBeNull();
    expect(verdict.reason).toContain('task_create');
    expect(verdict.reason).toContain('calendar_create');
  });
  it('每次拒绝都列出这一项获准的动作：执行者据此改正，而不是去猜角色还有什么', () => {
    expect(refused(ask('task_create', { summary: 'x' })).allowedActions).toEqual(['calendar_busy', 'calendar_create', 'calendar_query', 'meeting_schedule', 'plan_today']);
    // Only the calendar writes were granted out of the plan write table: that is what the list shows.
    expect(refused(ask('calendar_query', { ...WINDOW, sourceId: 'cal-personal' })).allowedActions).toContain('calendar_create');
    expect(refused(ask('meeting_schedule', { summary: 'x', attendees: ['ou_a'] })).allowedActions).toContain('meeting_schedule');
    // A Skill's or a legacy item's authorization is not read here: it is never refused.
  });
});

describe('向第三人发送不在交办授权之内', () => {
  it('会议邀请、带参会人的日程：拒绝', () => {
    expect(refused(ask('meeting_schedule', { summary: 'x', attendees: ['ou_a'] })).code).toBe('third_party');
    expect(refused(ask('calendar_create', { summary: '复盘会', attendees: ['ou_customer'] })).code).toBe('third_party');
  });
  it('对外发信、把待办分派给他人：拒绝，哪怕角色有这两个动作', () => {
    expect(refused(ask('outreach_send', { content: '本周进展如下', instruction: '发给客户' }, TODOS)).code).toBe('third_party');
    expect(refused(ask('task_assign', { guid: 'g1', assigneeIds: ['ou_customer'] }, TODOS)).code).toBe('third_party');
    expect(refused(ask('task_assign', { guid: 'g1', assignee: '张三' }, TODOS)).code).toBe('third_party');
    expect(refused(ask('task_create', { summary: '给客户的方案', assigneeIds: ['ou_customer'] }, TODOS)).code).toBe('third_party');
    expect(refused(ask('task_create', { summary: '给客户的方案', assigneeIds: [RECIPIENT, 'ou_customer'] }, TODOS)).code).toBe('third_party');
    // The reason says what the action would have done, and to whom it does not go.
    expect(refused(ask('outreach_send', { content: 'x', instruction: '发给客户' }, TODOS)).reason).toContain('「outreach_send」向他人发信：交办只把结果回给主人，不向他人发送');
    expect(refused(ask('task_create', { summary: 'x', assigneeIds: ['ou_customer'] }, TODOS)).reason).toContain('把待办的负责人设为他人');
  });
  it('待办的负责人是主人自己，或不写（缺省就是主人）：不受影响；完成、取消自己的待办照旧', () => {
    expect(ask('task_create', { summary: '买牛奶', assigneeIds: [RECIPIENT] }, TODOS).allowed).toBe(true);
    expect(ask('task_create', { summary: '买牛奶' }, TODOS)).toMatchObject({ allowed: true, args: { summary: '买牛奶', sourceId: 'todo-list' } });
    expect(ask('task_complete', { guid: 'g1', effect: 'self' }, TODOS).allowed).toBe(true);
    expect(ask('task_cancel', { guid: 'g1', reason: '不买了' }, TODOS).allowed).toBe(true);
  });
  it('不带参会人的日程不受影响；授权表之外的动作照原请求放行', () => {
    expect(ask('calendar_create', { summary: '复盘会' }).allowed).toBe(true);
    expect(ask('plan_today', { date: '2026-12-10' })).toEqual({ allowed: true, args: { date: '2026-12-10' } });
  });
});

describe('不是按项授权的交办', () => {
  it('授权照角色定的（兼容工具、业务 Skill、旧交办）：一律照原请求放行，什么都不加', () => {
    const roleWide = { ...ITEM, access: undefined };
    expect(ask('calendar_query', WINDOW, roleWide)).toEqual({ allowed: true, args: WINDOW });
    expect(ask('calendar_create', { summary: 'x', sourceId: 'cal-personal' }, roleWide)).toEqual({ allowed: true, args: { summary: 'x', sourceId: 'cal-personal' } });
    expect(ask('meeting_schedule', { summary: 'x', attendees: ['ou_a'] }, roleWide).allowed).toBe(true);
  });
  it('交办没有授权记录：同样照原请求放行', () => {
    expect(authorizeWorkAction({ action: 'calendar_create', args: { summary: 'x' }, mandate: null, owner: null, sources: SOURCES })).toEqual({ allowed: true, args: { summary: 'x' } });
    expect(authorizeWorkAction({ action: 'outreach_send', args: { content: 'x', instruction: '发给客户' }, mandate: null, owner: null, sources: SOURCES })).toEqual({ allowed: true, args: { content: 'x', instruction: '发给客户' } });
  });
  it('不知道主人在平台上的身份：建待办时不许写任何负责人，其余照常', () => {
    const unknown = (action, args) => authorizeWorkAction({ action, args, mandate: TODOS, owner: OWNER, sources: SOURCES, recipient: null });
    expect(refused(unknown('task_create', { summary: 'x', assigneeIds: ['ou_customer'] })).code).toBe('third_party');
    expect(unknown('task_create', { summary: 'x' })).toMatchObject({ allowed: true, args: { summary: 'x', sourceId: 'todo-list' } });
    expect(refused(unknown('outreach_send', { content: 'x', instruction: '发给客户' })).code).toBe('third_party');
  });
});

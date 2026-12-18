import { describe, expect, it } from 'vitest';
import { itemCapabilities } from '../../lib/work-authorization.js';
import { sourceScopeFingerprint } from '../../lib/source-config.js';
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
  { id: 'todo-list', domain: 'todo', platform: 'feishu', name: '清单', purpose: 'personal', ownerId: 'owner', resourceKind: 'tasklist', resourceId: 'list', filter: 'all', access: 'readwrite', enabled: true },
], defaults: { calendar: 'cal-personal', todo: null }, mappings: [], meetingDurationMinutes: null };
const registrations = SOURCES.entries.map(source => ({ id: source.id, revision: 1, scope_hash: sourceScopeFingerprint(source), removed: false }));
const BASIS = { quote: ASKED, start: MESSAGE.indexOf(ASKED), end: MESSAGE.length };
const OWNER = { kind: 'feishu', sourceId: 'om_e', authority: 'authority-1', messages: [{ id: 'om_e', text: MESSAGE }] };
const grant = (name, extra = {}) => ({ kind: 'pa24', name, effect: 'read', recovery: 'ledger', ...extra });
const TEAM = { registrationRevision: 1, scopeHash: sourceScopeFingerprint(SOURCES.entries[1]), domain: 'calendar', sourceId: 'cal-team', capability: 'read' };
/** What accepting "在团队日历上建一个复盘会" as a calendar item fixed: reads and the calendar writes on the team calendar, the write on the owner's words. */
const ITEM = { id: 'mandate-a', decisionId: 'decision-a', access: 'item', ownerEvidence: { triggerIds: ['om_e'], ownerIntentRef: BASIS }, capabilities: [
  grant('calendar_busy', { targets: [TEAM] }), grant('calendar_query', { targets: [TEAM] }),
  grant('calendar_create', { effect: 'write', targets: [{ ...TEAM, capability: 'create' }], basis: BASIS }),
  grant('meeting_schedule', { effect: 'write' }), grant('plan_today', { effect: 'write' }),
] };
/** The owner as the platform knows them: who a to-do's assignee or a message's recipient may be. */
const RECIPIENT = 'ou_owner';
const ask = (action, args, mandate = ITEM) => authorizeWorkAction({ registrations, action, args, mandate, owner: OWNER, sources: SOURCES, recipient: RECIPIENT });
/** A to-do item granted the to-do write on its list, as the role declares the rest. */
const LIST = { registrationRevision: 1, scopeHash: sourceScopeFingerprint(SOURCES.entries[2]), domain: 'todo', sourceId: 'todo-list', capability: 'create' };
const TODOS = { ...ITEM, id: 'mandate-b', decisionId: 'decision-b', capabilities: [
  grant('task_list', { targets: [{ ...LIST, capability: 'read' }] }), grant('task_get', { targets: [{ ...LIST, capability: 'read' }] }),
  grant('task_create', { effect: 'write', targets: [LIST], basis: BASIS }), grant('task_complete', { effect: 'write', targets: [{ ...LIST, capability: 'update' }], basis: BASIS }),
  grant('task_cancel', { effect: 'write', targets: [{ ...LIST, capability: 'cancel' }], basis: BASIS }), grant('task_assign', { effect: 'write' }), grant('outreach_send', { effect: 'write' }),
] };
const refused = verdict => { expect(verdict.allowed, JSON.stringify(verdict)).toBe(false); return verdict; };
const WINDOW = { from: '2026-12-10T13:00:00+08:00', to: '2026-12-10T18:00:00+08:00' };

it('核对采纳项必须持有有效的单项授权，不能从旧入口、角色默认权限、其他读取权限或参数获得', () => {
  const action = 'accepted_item_evidence';
  const planItem = { kind: 'planItem', workspaceId: 'one', id: 'day:Asia/Shanghai:2026-12-10', version: 3, itemId: 'A' };
  const mandate = { ...ITEM, capabilities: [grant(action, { planItem, targets: [TEAM] })] };
  const check = (extra = {}) => authorizeWorkAction({ registrations, action, args: { action }, mandate, mandateState: 'active',
    owner: OWNER, sources: SOURCES, recipient: RECIPIENT, ...extra });
  expect(check()).toMatchObject({ allowed: true, args: { action } });
  const selected = { ref: planItem, targets: [TEAM] };
  const multi = entries => ({ ...mandate, capabilities: [grant(action, { planItems: entries })] });
  const both = multi([selected, { ref: { ...planItem, itemId: 'B' }, targets: null }]);
  expect(check({ mandate: both }).allowed).toBe(true);
  refused(check({ mandate: both, args: { action, itemId: 'B' } }));
  refused(check({ mandate: both, action: 'planning_context' }));
  refused(check({ mandate: both, mandateState: 'revoked' }));
  for (const entries of [[], Array(4).fill(selected), [{ ref: planItem }], [null]]) refused(check({ mandate: multi(entries) }));
  for (const other of [null, ITEM, { ...mandate, access: undefined }, { ...mandate, capabilities: [grant(action)] }])
    refused(check({ mandate: other }));
  for (const args of [{ itemId: 'B' }, { sourceId: 'todo-list' }, { version: 4 }]) refused(check({ args: { action, ...args } }));
  for (const name of ['planning_context', 'calendar_query', 'task_list']) refused(check({ action: name, args: { action: name } }));
  expect(refused(check({ mandateState: 'revoked' })).code).toBe('revoked');
});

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
    expect(refused(ask('task_create', { summary: 'x' })).allowedActions).toEqual(['calendar_busy', 'calendar_create', 'calendar_query']);
    // Only the calendar writes were granted out of the plan write table: that is what the list shows.
    expect(refused(ask('calendar_query', { ...WINDOW, sourceId: 'cal-personal' })).allowedActions).toContain('calendar_create');
    expect(refused(ask('meeting_schedule', { summary: 'x', attendees: ['ou_a'] })).allowedActions).not.toContain('meeting_schedule');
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
  it('不带参会人的日程不受影响，旧快照里标为写入的汇总查询不能绕过限定来源', () => {
    expect(ask('calendar_create', { summary: '复盘会' }).allowed).toBe(true);
    expect(refused(ask('plan_today', { date: '2026-12-10' })).code).toBe('not_granted');
  });
});

describe('旧版按项授权快照仍按当前动作分类核验', () => {
  it.each(['memo_save', 'daily_plan_save', 'digest_enable', 'project_create', 'reminder_create', 'new_operation', 'constructor'])('旧快照声明了 %s 也不执行，保留原授予以便核对', action => {
    for (const effect of ['read', 'write']) {
      const original = grant(action, { effect });
      const result = refused(ask(action, {}, { ...ITEM, capabilities: [original] }));
      expect(result).toMatchObject({ code: 'not_granted', allowedActions: [], grant: original });
      expect(result.reason).toContain(action);
    }
  });
  it('旧快照只有来源 ID，不能用当前同名登记补足原来缺失的指纹', () => {
    for (const name of ['calendar_create', 'calendar_query']) {
      const original = structuredClone(ITEM.capabilities.find(grant => grant.name === name));
      delete original.targets[0].scopeHash;
      expect(refused(ask(name, {}, { ...ITEM, capabilities: [original] }))).toMatchObject({ grant: original, allowedActions: [] });
    }
  });
  it('变更显示名不换目标，清单同 ID 换资源或移除后用另一来源冒名都不再允许读写', () => {
    const attempt = (source, action) => authorizeWorkAction({ registrations: [{ id: source.id, revision: 1, scope_hash: sourceScopeFingerprint(source) }],
      mandate: TODOS, action, args: {}, owner: OWNER, sources: { ...SOURCES, entries: [source] } });
    const list = SOURCES.entries[2];
    for (const action of ['task_create', 'task_list']) {
      expect(attempt({ ...list, name: '我的待办' }, action).allowed).toBe(true);
      for (const change of [{ resourceId: 'other' }, { id: 'new-list', name: list.id }, { enabled: false }, { ownerId: 'other' }]) {
        expect(refused(attempt({ ...list, ...change }, action)).allowedActions).toEqual([]);
      }
    }
  });
  it('登记未填主人 ID 时沿用已核验的来源身份，换绑或证据缺失后不再放行', () => {
    const source = { ...SOURCES.entries[1], ownerId: '' };
    const sources = { ...SOURCES, entries: [source] };
    const row = { id: source.id, revision: 8, scope_hash: sourceScopeFingerprint(source), identity_key: 'verified-owner' };
    const capabilities = itemCapabilities([grant('calendar_query')], { writes: [], targets: { calendar: source.id } }, sources, [row]);
    const query = identity_key => authorizeWorkAction({ registrations: [{ ...row, identity_key }], mandate: { ...ITEM, capabilities },
      action: 'calendar_query', args: {}, owner: OWNER, sources });
    expect(query('verified-owner').allowed).toBe(true);
    expect(query('other').allowed).toBe(false);
    expect(query(null).allowed).toBe(false);
  });
  it('写依据必须落在真实且完整的本项原文区间内，允许本项子串，拒绝越界或本项依据缺失', () => {
    const check = intent => ask('calendar_create', {}, { ...ITEM, ownerEvidence: { ownerIntentRef: intent } });
    expect(check({ quote: MESSAGE, start: 0, end: MESSAGE.length }).allowed).toBe(true);
    for (const intent of [undefined, { ...BASIS, quote: '不是原文' }, { quote: ASKED.slice(1), start: BASIS.start + 1, end: BASIS.end },
      { quote: ASKED.slice(0, -1), start: BASIS.start, end: BASIS.end - 1 }]) {
      expect(refused(check(intent)).allowedActions).not.toContain('calendar_create');
    }
  });
  it('已分类的写入要有原话和相符的唯一目标，不能只凭动作名放行', () => {
    const write = ITEM.capabilities.find(entry => entry.name === 'calendar_create');
    for (const patch of [{ targets: undefined }, { targets: [] }, { targets: [TEAM] }, { targets: [LIST] }, { targets: [...write.targets, ...write.targets] },
      { basis: undefined }, { basis: { quote: MESSAGE } }, { basis: { ...BASIS, quote: '替换的依据' } }, { effect: 'read' }]) {
      const verdict = refused(ask('calendar_create', {}, { ...ITEM, capabilities: [{ ...write, ...patch }] }));
      expect(verdict).toMatchObject({ code: 'not_granted', allowedActions: [] });
    }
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
    expect(authorizeWorkAction({ registrations, action: 'calendar_create', args: { summary: 'x' }, mandate: null, owner: null, sources: SOURCES })).toEqual({ allowed: true, args: { summary: 'x' } });
    expect(authorizeWorkAction({ registrations, action: 'outreach_send', args: { content: 'x', instruction: '发给客户' }, mandate: null, owner: null, sources: SOURCES })).toEqual({ allowed: true, args: { content: 'x', instruction: '发给客户' } });
  });
  it('不知道主人在平台上的身份：建待办时不许写任何负责人，其余照常', () => {
    const unknown = (action, args) => authorizeWorkAction({ registrations, action, args, mandate: TODOS, owner: OWNER, sources: SOURCES, recipient: null });
    expect(refused(unknown('task_create', { summary: 'x', assigneeIds: ['ou_customer'] })).code).toBe('third_party');
    expect(unknown('task_create', { summary: 'x' })).toMatchObject({ allowed: true, args: { summary: 'x', sourceId: 'todo-list' } });
    expect(refused(unknown('outreach_send', { content: 'x', instruction: '发给客户' })).code).toBe('third_party');
  });
});

// #352: the authorization is read again at every action. One the owner withdrew refuses everything from then
// on; work the entry accepted that has lost its authorization is damaged data, not old work, and runs nothing.
describe('#352 授权已撤回，或快照缺失', () => {
  const askAbout = (extra, action = 'calendar_create', args = { summary: '复盘会' }) =>
    authorizeWorkAction({ registrations, action, args, owner: OWNER, sources: SOURCES, recipient: RECIPIENT, ...extra });
  it('主人在运行中撤回了这一项的授权：新的写动作一律拒绝，写明是撤回；没有获准的动作', () => {
    const verdict = refused(askAbout({ mandate: ITEM, mandateState: 'revoked' }));
    expect(verdict).toMatchObject({ code: 'revoked', allowedActions: [] });
    expect(verdict.reason).toContain('撤回');
  });
  it('拒绝记录里仍有这次动作指向哪里、依据的是哪条授予：没指明来源就是获准的那个，指明了就记指明的', () => {
    // Nothing ran, but what was asked stays on record: the request was going to the team calendar, as it was granted.
    expect(refused(askAbout({ mandate: ITEM, mandateState: 'revoked' }))).toMatchObject({
      code: 'revoked', target: { domain: 'calendar', sourceId: 'cal-team' }, grant: expect.objectContaining({ name: 'calendar_create' }) });
    // A request that names where it is going is recorded as that, wherever it points.
    expect(refused(askAbout({ mandate: ITEM, mandateState: 'revoked' }, 'calendar_create', { summary: '复盘会', sourceId: 'cal-personal' })))
      .toMatchObject({ code: 'revoked', target: { domain: 'calendar', sourceId: 'cal-personal' } });
    expect(refused(askAbout({ mandate: ITEM, mandateState: 'revoked' }, 'calendar_create', { summary: '复盘会', sourceId: 'no-such-calendar' })))
      .toMatchObject({ code: 'revoked', target: null });
    // An action the item was never granted has no target and no grant to show.
    expect(refused(askAbout({ mandate: ITEM, mandateState: 'revoked' }, 'task_create', { summary: '待办' }))).toMatchObject({ code: 'revoked', target: null, grant: null });
    // An authorization not narrowed to a source (a managed business Skill's) names the action only.
    expect(refused(askAbout({ mandate: { ...ITEM, access: undefined, capabilities: [grant('calendar_create', { effect: 'write' })] }, mandateState: 'revoked' })))
      .toMatchObject({ code: 'revoked', target: null, grant: expect.objectContaining({ name: 'calendar_create' }) });
  });
  it('读也一样：撤回的是整项授权', () => {
    expect(refused(askAbout({ mandate: ITEM, mandateState: 'revoked' }, 'calendar_query', { ...WINDOW })).code).toBe('revoked');
  });
  it('授权还在：照常按本项授权裁决', () => {
    expect(askAbout({ mandate: ITEM, mandateState: 'active' }).allowed).toBe(true);
  });
  it('经分派接纳的交办却找不到授权快照：报告数据异常并拒绝，不按旧授权放行', () => {
    const verdict = refused(askAbout({ mandate: null, decisionId: 'decision-a', mandateState: 'active' }));
    expect(verdict).toMatchObject({ code: 'no_mandate', target: null, grant: null, allowedActions: [] });
    expect(verdict.reason).toContain('数据异常');
    // Where the request said it was going stays on record: the source it named, where that is one registered. What
    // it was granted cannot be read from a snapshot that is not there, so no grant is shown.
    expect(refused(askAbout({ mandate: null, decisionId: 'decision-a', mandateState: 'active' }, 'calendar_create', { summary: '复盘会', sourceId: 'cal-team' })))
      .toMatchObject({ code: 'no_mandate', target: { domain: 'calendar', sourceId: 'cal-team' }, grant: null });
    expect(refused(askAbout({ mandate: null, decisionId: 'decision-a', mandateState: 'active' }, 'calendar_create', { summary: '复盘会', sourceId: 'no-such-calendar' })))
      .toMatchObject({ code: 'no_mandate', target: null });
  });
  it('旧交办与直接路径的交办（没有分派决定、没有快照）：照旧按原请求放行', () => {
    expect(askAbout({ mandate: null, decisionId: null, mandateState: null })).toEqual({ allowed: true, args: { summary: '复盘会' } });
  });
});

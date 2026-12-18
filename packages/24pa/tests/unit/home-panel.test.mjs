import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { Window } from 'happy-dom';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { understand } from '../helpers/controlled-requirement.mjs';
import { composeRequest } from '../../lib/skill-app-draft.js';

let React, act, createRoot, win, root, container, requests, binding, scenario, poll, homePoll, meetingPoll, delayCalendar, releaseCalendar, language, localeListener, localeSnapshot;
const zone = 'Asia/Shanghai';
const source = (id, domain, platform, state = 'complete') => ({ sourceId: id, name: id === 'personal' ? '个人来源' : '项目来源', platform, filter: 'all', state, fresh: false, reason: state === 'complete' ? null : '授权范围未完整核验', checkedAt: '2026-11-01T00:30:00Z', lastCompleteAt: state === 'complete' ? '2026-11-01T00:30:00Z' : null });
const location = (sourceId, platform, url = 'https://calendar.example/review') => ({ sourceId, sourceName: sourceId === 'personal' ? '个人来源' : '项目来源', platform, roles: { complete: true, values: ['organizer'] }, capabilities: { update: 'allowed', cancel: 'allowed' }, locator: { eventId: 'native-' + sourceId, url } });
const event = (patch = {}) => ({ objectId: 'event-current', eventId: 'native-current', summary: '产品评审', start: '2026-11-01T01:00:00Z', end: '2026-11-01T03:00:00Z', timezone: zone, recurring: false, stale: true, checkedAt: '2026-11-01T00:30:00Z', locations: [location('personal', 'feishu')], ...patch });
const calendarData = () => {
  if (scenario === 'malformed') return {};
  if (scenario === 'no-sources') return { workspaceBinding: binding, sources: [], events: [], next: null, conflicts: [], fresh: false, complete: false, count: 0, total: null, hasMore: false };
  if (scenario === 'empty') return { workspaceBinding: binding, sources: [source('personal', 'calendar', 'feishu')], events: [], next: null, conflicts: [], fresh: false, complete: true, count: 0, total: 0, hasMore: false };
  const current = event(), later = event({ objectId: 'event-later', eventId: 'native-later', summary: '项目同步', start: '2026-11-01T02:30:00Z', end: '2026-11-01T04:00:00Z', locations: [location('project', 'wecom', 'https://calendar.example/project')] });
  const partial = scenario === 'partial';
  return { workspaceBinding: binding, sources: [source('personal', 'calendar', 'feishu', partial ? 'failed' : 'complete'), source('project', 'calendar', 'wecom')], events: [current, later], next: current,
    conflicts: [{ a: current.objectId, b: later.objectId, aSummary: current.summary, bSummary: later.summary }], fresh: false, complete: !partial, count: 2, total: partial ? null : 2, hasMore: false };
};
const todo = (patch = {}) => ({ objectId: 'todo-overdue', guid: 'guid-overdue', summary: '提交预算', status: 'open', dueAt: null, dueDate: '2026-10-31', bucket: 'overdue', assignees: [{ id: 'owner', name: '本人' }], url: 'https://todo.example/budget', workItemIds: ['work-1'], stale: true,
  locations: [{ sourceId: 'personal', sourceName: '个人来源', platform: 'feishu', roles: { complete: true, values: ['responsible'] }, capabilities: { update: 'allowed' }, locator: { url: 'https://todo.example/budget' } }], ...patch });
const todoData = () => {
  if (scenario === 'malformed') return {};
  if (scenario === 'no-sources') return { workspaceBinding: binding, sources: [], tasks: [], counts: { overdue: 0, today: 0, open: 0, undated: 0 }, fresh: false, complete: false, count: 0, total: null, hasMore: false };
  if (scenario === 'empty') return { workspaceBinding: binding, sources: [source('personal', 'todo', 'feishu')], tasks: [], counts: { overdue: 0, today: 0, open: 0, undated: 0 }, fresh: false, complete: true, count: 0, total: 0, hasMore: false };
  const rows = [todo(), todo({ objectId: 'todo-today', guid: 'guid-today', summary: '回复合同', dueDate: null, dueAt: '2026-11-01T02:00:00Z', bucket: 'today', workItemIds: [], locations: [{ sourceId: 'project', sourceName: '项目来源', platform: 'wecom', roles: { complete: true, values: ['responsible'] }, capabilities: {}, locator: {} }] }),
    todo({ objectId: 'todo-undated', guid: 'guid-undated', summary: '整理旅行清单', dueDate: null, dueAt: null, bucket: 'undated', workItemIds: [] })];
  const partial = scenario === 'partial';
  return { workspaceBinding: binding, sources: [source('personal', 'todo', 'feishu'), source('project', 'todo', 'wecom', partial ? 'partial' : 'complete')], tasks: rows,
    counts: { overdue: 2, today: 3, open: 8, undated: 1 }, fresh: false, complete: !partial, count: 8, total: partial ? null : 8, hasMore: true };
};
const runSummary = () => ({ workspaceBinding: binding, runs24: 12, failed24: 1, delivery_failed24: 2, delivery_unknown24: 1, waiting_work: 4, active_work: 3, failed_work: 1, unresolved: 2, unresolved_events: 1, empty: false, observedAt: '2026-11-01T01:00:00Z' });
const planSummary = () => ({ workspaceBinding: binding, total: 3, enabled: 2, paused: 1, blocked: 1, next: { id: 'plan-morning', title: '项目晨报', at: '2026-11-02T01:00:00Z', timeZone: zone } });
const reviewSummary = () => ({ count: 5, counts: { awaiting_review: 3, returned: 1, needs_rereview: 1, verificationUnknown: 1 }, items: [] });
const workPlanning = () => {
  const item = { id: 'outcome-1', title: '客户方案', outcome: '交付可评审初稿', reason: '本周确认的重要成果', nextAction: '整理需求', estimateMinutes: 60, start: '2026-11-01T02:00:00Z', end: '2026-11-01T03:00:00Z' };
  const resolved = scenario === 'resolved-decision';
  return { date: '2026-11-01', timeZone: zone, focus: { revision: 1, content: { items: [{ id: 'focus-1', title: '客户成果', outcome: '初稿通过评审', until: null }] } },
    plan: { revision: scenario === 'partial-adoption' ? 2 : 3, content: { items: scenario === 'partial-adoption' ? [item, { ...item, id: 'outcome-2', title: '尚未采纳的整理工作' }] : [{ ...item, title: '后续建议' }], decisions: resolved ? [] : ['归档和初稿如何取舍？'], evidence: { missing: [] }, accepted: { revision: 2, items: [item], resolvedDecisions: resolved ? ['先完成初稿，归档后续安排'] : [] } } },
    review: { content: { date: '2026-11-01', acceptedRevision: 2, results: [{ itemId: 'outcome-1', status: 'unknown', detail: '待确认进度' }], adjustments: ['明天核对客户输入'], question: '还缺哪些输入？' } } };
};
const snapshot = () => ({ workspace: { path: '/workspace-' + binding, config: { ...DEFAULT_CONFIG, timeZone: zone } }, workspaceBinding: binding, work: [], outbox: [], secrets: {}, readiness: { items: [] } });
const valueFor = (endpoint, payload) => {
  if (endpoint === 'snapshot') return snapshot();
  if (endpoint === 'desktop') return { revision: 0, items: [], undo: null, redo: null, history: [] };
  if (endpoint === 'project.meetings') return { workspaceBinding: binding, items: [] };
  if (endpoint === 'home') return { workspaceBinding: binding, observedAt: '2026-11-01T01:30:00Z', calendar: calendarData(), todos: todoData(), review: reviewSummary(), plans: planSummary(), runs: runSummary(), workPlanning: ['planning', 'partial-adoption', 'resolved-decision'].includes(scenario) ? workPlanning() : { date: '2026-11-01', timeZone: zone, focus: null, plan: null, review: null, previousReview: null } };
  if (endpoint === 'calendar') return calendarData();
  if (endpoint === 'todos') return todoData();
  if (endpoint === 'runs.summary') return runSummary();
  if (endpoint === 'plans.summary') return planSummary();
  if (endpoint === 'notes.queue') return reviewSummary();
  if (endpoint === 'sources') return { workspaceBinding: binding, configHash: 'source-hash', config: { version: 1, entries: [], defaults: { calendar: null, todo: null }, mappings: [] }, entries: [] };
  if (endpoint === 'runs') return { workspaceBinding: binding, kind: payload.kind, rows: [], total: 0, empty: true, timeZone: zone };
  if (endpoint === 'materials') return { workspaceBinding: binding, items: [], total: 0, matched: 0, counts: {}, offset: 0, limit: 20 };
  if (endpoint === 'health') return { capabilities: [] };
  if (endpoint === 'memory') return { items: [], total: 0, matched: 0 };
  if (endpoint === 'reminders' || endpoint === 'digests') return { workspaceBinding: binding, rules: [], occurrences: [], plans: [], skills: [] };
  return {};
};

beforeAll(async () => {
  win = new Window({ url: 'http://localhost/' });
  for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'Event', 'MouseEvent', 'KeyboardEvent', 'localStorage']) vi.stubGlobal(key, key === 'window' ? win : win[key]);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  React = await import('react'); ({ act } = React); ({ createRoot } = await import('react-dom/client'));
});
beforeEach(async () => {
  requests = []; binding = 'binding-a'; scenario = 'default'; delayCalendar = false; releaseCalendar = null; language = 'zh'; localeListener = null; localeSnapshot = { active: 'zh', locales: [], revision: 0 }; homePoll = null; win.localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-01T01:30:00Z'));
  const interval = globalThis.setInterval;
  vi.spyOn(globalThis, 'setInterval').mockImplementation((fn, delay, ...args) => { if (delay === 2500) poll = fn; if (delay === 30000) homePoll = fn; if (delay === 5000) meetingPoll = fn; return interval(fn, delay, ...args); });
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    const request = JSON.parse(init.body); requests.push(request);
    if (scenario === 'error' && ['home', 'calendar', 'todos'].includes(request.endpoint)) return { ok: true, json: async () => ({ ok: false, error: { message: '本地读取离线' } }) };
    if (request.endpoint === 'home' && delayCalendar) {
      const value = valueFor('home', {}); value.calendar.events[0].summary = '旧工作区日程'; value.calendar.next.summary = '旧工作区日程';
      return new Promise(resolve => { releaseCalendar = () => resolve({ ok: true, json: async () => ({ ok: true, value }) }); });
    }
    return { ok: true, json: async () => ({ ok: true, value: valueFor(request.endpoint, request.payload) }) };
  }));
  let module, Panel; win.__ModuleLoader__ = { load: value => { module = value; } };
  new Function('window', 'document', 'navigator', await readFile(new URL('../../client.js', import.meta.url), 'utf8'))(win, win.document, win.navigator);
  module.factory(name => { if (name !== 'react') throw Error(name); return React; }).apply({ effect: fn => fn(), get: service => service === 'pluginNavigation' ? win.installNavigation : undefined,
    locale: { register: () => () => {}, bind: () => key => key, resolveText: ({ zh, en }) => language === 'en' ? en : zh, subscribe: listener => { localeListener = listener; return () => {}; }, getSnapshot: () => localeSnapshot },
    slots: { inject: (_name, fn) => fn(), register: (spec, view) => { if (spec.name === 'main') Panel = view; } }, uiWorkspace: { openSession: () => {} } });
  container = win.document.createElement('div'); win.document.body.append(container); root = createRoot(container);
  await act(async () => root.render(React.createElement(Panel)));
});
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });
const click = async node => { expect(node).toBeTruthy(); await act(async () => node.click()); };
const metric = id => container.querySelector(`[data-testid=${id}]`);
const metricValue = id => metric(id)?.querySelector('strong')?.textContent;
const home = async () => click(container.querySelector('#pa24-tab-home'));
const refresh = async () => click([...container.querySelectorAll('button')].find(node => node.textContent === '刷新'));
const lastRequest = endpoint => requests.filter(request => request.endpoint === endpoint).at(-1);

it('范围不全时限定正数，无依据的零与完整观察为空分开', async () => {
  scenario = 'partial'; await refresh();
  expect(metric('home-metric-overdue').textContent).toContain('部分');
  expect(metric('home-metric-calendar').textContent).toContain('部分');
  const next = fetch.getMockImplementation();
  fetch.mockImplementation(async (...args) => {
    if (JSON.parse(args[1].body).endpoint !== 'home') return next(...args);
    const value = valueFor('home', {});
    value.calendar = { ...value.calendar, count: 0, events: [], next: null, conflicts: [] };
    value.todos = { ...value.todos, counts: { open: 0, today: 0, overdue: 0 }, tasks: [] };
    return { ok: true, json: async () => ({ ok: true, value }) };
  });
  await refresh();
  for (const key of ['calendar', 'overdue', 'today']) expect(metricValue('home-metric-' + key)).toBe('—');
  expect(metric('home-calendar-board').textContent).toContain('核验来源');
  expect(metric('home-todo-board').textContent).toContain('核验来源');
  expect(requests.filter(request => request.endpoint === 'action')).toHaveLength(0);
});

it('无活动时不宣称异常，投递未知和阻塞计划在收起状态下仍有提示', async () => {
  const status = () => metric('home-assistant-status').querySelector('summary');
  expect(metric('home-assistant-status').open).toBe(false);
  expect(status().textContent).toContain('有定时任务需要检查');
  let idle = false;
  const next = fetch.getMockImplementation();
  fetch.mockImplementation(async (...args) => {
    if (JSON.parse(args[1].body).endpoint !== 'home') return next(...args);
    const value = valueFor('home', {});
    value.runs = { ...value.runs, runs24: idle ? 0 : 1, failed24: 0, delivery_failed24: 0, delivery_unknown24: idle ? 0 : 1,
      waiting_work: 0, active_work: 0, failed_work: 0, unresolved: idle ? 0 : 1, unresolved_events: 0, empty: idle };
    value.plans = { total: 0, enabled: 0, paused: 0, blocked: 0, next: null };
    value.review = { count: 0, counts: {}, items: [] };
    return { ok: true, json: async () => ({ ok: true, value }) };
  });
  await refresh();
  expect(status().textContent).toContain('投递需要核对');
  idle = true; scenario = 'empty'; await refresh();
  expect(status().textContent).toContain('暂无定时任务');
  expect(status().textContent).not.toContain('需要核对');
  expect(metric('home-discuss')).toBeTruthy();
  expect(container.querySelector('.pa24-home-kpis .attention')).toBeNull();
  expect(requests.filter(request => request.endpoint === 'action')).toHaveLength(0);
});

it('待审资料保留原待审筛选，日常讨论草稿可用 Esc 收起并返回触发点', async () => {
  scenario = 'planning'; await refresh();
  const board = metric('home-work-planning');
  expect(board.querySelector('[role=note]').textContent).toContain('归档和初稿如何取舍');
  expect(metricValue('home-metric-review')).toBe('5');
  metric('home-discuss').focus();
  await click(metric('home-discuss'));
  expect(win.document.activeElement).toBe(board.querySelector('textarea'));
  await act(async () => board.querySelector('textarea').dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(win.document.activeElement).toBe(metric('home-discuss'));
  expect(board.querySelector('textarea')).toBeNull();
  await click(metric('home-metric-review'));
  expect(lastRequest('materials').payload).toMatchObject({ status: 'pending', offset: 0 });
  expect(requests.filter(request => request.endpoint === 'action')).toHaveLength(0);
});

it('默认首页使用真实摘要与双看板，保留五类导航且普通刷新没有业务动作', async () => {
  expect(container.querySelector('[data-testid=home-overview]')).toBeTruthy();
  expect(container.querySelectorAll('[role=tab]')).toHaveLength(5);
  expect(container.querySelector('#pa24-tab-home').getAttribute('aria-selected')).toBe('true');
  expect([...container.querySelectorAll('button')].some(node => node.textContent === '管理卡片')).toBe(false);
  expect(metricValue('home-metric-calendar')).toBe('2'); expect(metricValue('home-metric-overdue')).toBe('2'); expect(metricValue('home-metric-today')).toBe('3');
  expect(metricValue('home-metric-work')).toBe('4'); expect(metricValue('home-metric-review')).toBe('5'); expect(metricValue('home-metric-runs')).toBe('2');
  expect(container.querySelector('[data-testid=home-calendar-board]').textContent).toContain('产品评审'); expect(container.querySelector('[data-testid=home-calendar-board]').textContent).toContain('项目同步');
  expect(container.querySelector('[data-testid=home-calendar-board]').textContent).toContain('项目来源'); expect(container.querySelector('[data-testid=home-calendar-board]').textContent).toContain('时间冲突');
  expect(container.querySelectorAll('[data-testid=home-todo-row]')).toHaveLength(3); expect(container.querySelector('[data-testid=home-todo-board]').textContent).toContain('整理旅行清单');
  expect(container.querySelector('[data-testid=home-assistant-status]').textContent).toContain('项目晨报'); expect(container.querySelector('[data-testid=home-assistant-status]').textContent).toContain('投递待核对');
  expect(lastRequest('home').payload).toMatchObject({ workspaceBinding: 'binding-a' });
  expect(requests.some(request => ['calendar', 'todos', 'notes.queue', 'plans.summary', 'runs.summary'].includes(request.endpoint))).toBe(false);
  const before = requests.filter(request => request.endpoint === 'home').length;
  await refresh(); expect(requests.filter(request => request.endpoint === 'home')).toHaveLength(before + 1);
  expect(requests.filter(request => request.endpoint === 'action')).toHaveLength(0);
});

it('指标进入原详情并保留日程与待办筛选', async () => {
  await click(metric('home-metric-overdue'));
  expect(container.querySelector('[data-testid=todo-detail]')).toBeTruthy(); expect(lastRequest('todos').payload).toMatchObject({ status: 'open', deadline: 'overdue', offset: 0 });
  await home(); await click(metric('home-metric-today'));
  expect(lastRequest('todos').payload).toMatchObject({ status: 'open', deadline: 'today', offset: 0 });
  await home(); await click(metric('home-metric-calendar'));
  expect(container.querySelector('[data-testid=calendar-detail]')).toBeTruthy(); expect(lastRequest('calendar').payload).toMatchObject({ date: '2026-11-01', period: 'day', offset: 0 });
  await home(); await click(metric('home-metric-work'));
  expect(lastRequest('runs').payload).toMatchObject({ kind: 'work', range: 'all', includeUnresolved: true, attention: 'waiting' });
  await home(); await click(metric('home-metric-runs'));
  expect(lastRequest('runs').payload).toMatchObject({ kind: 'runs', range: 'all', includeUnresolved: true, attention: 'unresolved' });
  await home(); await click([...container.querySelectorAll('button')].find(node => node.textContent === '关联交办'));
  expect(lastRequest('runs').payload).toMatchObject({ kind: 'work', workId: 'work-1', range: 'all', offset: 0 });
  expect(requests.filter(request => request.endpoint === 'action')).toHaveLength(0);
});

it('部分失败、读取失败、无来源、完整空结果和不完整响应分别呈现', async () => {
  scenario = 'partial'; await refresh();
  expect(container.querySelector('[data-testid=home-calendar-board]').textContent).toContain('部分来源核验失败');
  expect(container.querySelector('[data-testid=home-todo-board]').textContent).toContain('来源范围未完整核验');
  expect(metricValue('home-metric-calendar')).toBe('2'); expect(metricValue('home-metric-overdue')).toBe('2'); expect(metricValue('home-metric-today')).toBe('3');
  expect(container.querySelector('.pa24-home-kpis').textContent).not.toContain('可展示');
  expect(container.textContent).not.toContain('全部空闲'); expect(container.textContent).not.toContain('全部完成。');
  scenario = 'error'; await refresh();
  expect(metricValue('home-metric-calendar')).toBe('—'); expect(metricValue('home-metric-overdue')).toBe('—');
  expect(container.querySelector('[data-testid=home-calendar-board]').textContent).toContain('日程读取失败'); expect(container.querySelector('[data-testid=home-todo-board]').textContent).toContain('待办读取失败');
  scenario = 'no-sources'; await refresh();
  expect(metricValue('home-metric-calendar')).toBe('—'); expect(metricValue('home-metric-today')).toBe('—');
  expect(container.textContent).toContain('尚未登记日历来源'); expect(container.textContent).toContain('尚未登记待办来源');
  scenario = 'empty'; await refresh();
  expect(metricValue('home-metric-calendar')).toBe('0'); expect(metricValue('home-metric-today')).toBe('0');
  expect(container.textContent).toContain('保存的完整观察为空'); expect(container.textContent).toContain('保存观察中没有未完成待办');
  scenario = 'malformed'; await refresh();
  expect(metricValue('home-metric-calendar')).toBe('—'); expect(container.querySelectorAll('[data-testid=home-overview]')).toHaveLength(1);
  expect(container.querySelector('[data-testid=home-calendar-board]').textContent).toContain('首页响应不完整');
});

it('首页每轮只重读一次组合快照，首次加载和定时刷新都不请求角色列表或触发业务动作', async () => {
  expect(homePoll).toBeTruthy();
  expect(requests.filter(request => request.endpoint === 'home')).toHaveLength(1);
  await act(async () => homePoll());
  expect(requests.filter(request => request.endpoint === 'home')).toHaveLength(2);
  expect(lastRequest('roles')).toBeUndefined();
  expect(requests.filter(request => request.endpoint === 'action')).toHaveLength(0);
});

it('工作区切换后忽略迟到的旧首页响应', async () => {
  delayCalendar = true; await refresh();
  binding = 'binding-b'; delayCalendar = false; await act(async () => { await poll(); });
  expect(container.querySelector('[data-testid=home-calendar-board]').textContent).toContain('产品评审');
  await act(async () => releaseCalendar());
  expect(container.textContent).not.toContain('旧工作区日程');
  expect(container.querySelector('[data-testid=home-calendar-board]').textContent).toContain('产品评审');
});

it('首页与四分类支持键盘导航，返回首页后隐藏卡片管理', async () => {
  const first = container.querySelector('#pa24-tab-home'); first.focus();
  await act(async () => first.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })));
  expect(container.querySelector('#pa24-tab-work').getAttribute('aria-selected')).toBe('true'); expect(win.document.activeElement.id).toBe('pa24-tab-work');
  expect([...container.querySelectorAll('button')].some(node => node.textContent === '管理卡片')).toBe(true);
  const work = container.querySelector('#pa24-tab-work');
  await act(async () => work.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true })));
  expect(container.querySelector('#pa24-tab-home').getAttribute('aria-selected')).toBe('true');
  expect([...container.querySelectorAll('button')].some(node => node.textContent === '管理卡片')).toBe(false);
});


it('英文界面切换覆盖首页、对话草稿和后台技术错误', async () => {
  language = 'en'; localeSnapshot = { active: 'en', locales: [], revision: 1 }; await act(async () => localeListener());
  expect(container.querySelector('.pa24-home-hero').textContent).toContain('Focus on what matters today');
  expect(container.querySelector('.pa24-home-kpis').textContent).not.toMatch(/[\u3400-\u9fff]/);
  expect(container.querySelector('[data-testid=home-calendar-board]').textContent).toContain('Saved complete observations');
  expect(container.querySelector('[data-testid=home-todo-board]').textContent).toContain('Saved complete observations');
  await click(metric('home-metric-overdue'));
  await click([...container.querySelector('[data-testid=todo-detail]').querySelectorAll('button')].find(node => node.textContent === 'Reschedule or edit'));
  const todoDraft = container.querySelector('textarea[aria-label="Todo chat draft"]');
  expect(todoDraft.value).toContain('Please reschedule or edit this todo.'); expect(todoDraft.value).not.toContain('请帮我');
  await home(); await click(metric('home-metric-calendar'));
  await click([...container.querySelector('[data-testid=calendar-detail]').querySelectorAll('button')].find(node => node.textContent === 'Create event'));
  const calendarDraft = container.querySelector('textarea[aria-label="Calendar chat draft"]');
  expect(calendarDraft.value).toContain('Please create an event.'); expect(calendarDraft.value).not.toContain('请帮我');
  await home(); scenario = 'error';
  await click([...container.querySelectorAll('button')].find(node => node.textContent === 'Refresh'));
  expect(container.querySelector('[data-testid=home-calendar-board]').textContent).toContain('The local read failed.');
  expect(container.querySelector('[data-testid=home-todo-board]').textContent).toContain('The local read failed.');
  expect(container.textContent).not.toContain('本地读取离线');
});

it('已显示的技术错误在语言切换后随之更新', async () => {
  scenario = 'error'; await refresh();
  expect(container.querySelector('[data-testid=home-calendar-board]').textContent).toContain('本地读取离线');
  language = 'en'; localeSnapshot = { active: 'en', locales: [], revision: 1 };
  await act(async () => localeListener());
  expect(container.querySelector('[data-testid=home-calendar-board]').textContent).toContain('The local read failed.');
  expect(container.querySelector('[data-testid=home-calendar-board]').textContent).not.toContain('本地读取离线');
  await click(metric('home-metric-calendar'));
  expect(container.querySelector('[data-testid=calendar-detail]').textContent).toContain('The local read failed.');
  expect(container.querySelector('[data-testid=calendar-detail]').textContent).not.toContain('本地读取离线');
  language = 'zh'; localeSnapshot = { active: 'zh', locales: [], revision: 2 };
  await act(async () => localeListener());
  expect(container.querySelector('[data-testid=calendar-detail]').textContent).toContain('本地读取离线');
});

it('今日工作区分采纳与新建议，草稿携带日期版本，切换工作区会清除草稿', async () => {
  scenario = 'planning'; await refresh();
  const board = () => container.querySelector('[data-testid=home-work-planning]');
  expect(board().textContent).toContain('客户成果'); expect(board().textContent).toContain('已采纳');
  expect(board().textContent).toContain('查看尚未采纳的新建议'); expect(board().textContent).toContain('后续建议');
  expect(board().textContent).toContain('对照已采纳版本 2'); expect(board().textContent).toContain('10:00–11:00');
  await click([...board().querySelectorAll('button')].find(node => node.textContent === '讨论安排'));
  expect(board().querySelector('textarea').value).toContain('每日计划版本 3');
  expect(board().querySelector('textarea').value).toContain('2026-11-01');
  expect(requests.filter(request => request.endpoint === 'action')).toHaveLength(0);
  binding = 'binding-b'; await act(async () => { await poll(); });
  expect(board().querySelector('textarea')).toBeNull();
});

it('工作规划操作和草稿随语言切换，业务正文保留原样', async () => {
  scenario = 'planning'; await refresh();
  await click([...container.querySelector('[data-testid=home-work-planning]').querySelectorAll('button')].find(node => node.textContent === '开始复盘'));
  expect(container.querySelector('[data-testid=home-work-planning] textarea').value).toContain('请读取当天');
  language = 'en'; localeSnapshot = { active: 'en', locales: [], revision: 1 }; await act(async () => localeListener());
  const board = container.querySelector('[data-testid=home-work-planning]');
  expect(board.textContent).toContain('Today’s work'); expect(board.textContent).toContain('客户方案'); expect(board.textContent).toContain('Adopted');
  expect(board.querySelector('textarea').value).toContain('daily plan revision 3');
  expect(board.querySelector('textarea').value).not.toMatch(/[\u3400-\u9fff]/);
});

it('只采纳部分重点时仍能查看其余建议', async () => {
  scenario = 'partial-adoption'; await refresh();
  const board = container.querySelector('[data-testid=home-work-planning]');
  expect(board.textContent).toContain('客户方案'); expect(board.textContent).toContain('已采纳');
  expect(board.textContent).toContain('查看其他未采纳建议'); expect(board.textContent).toContain('尚未采纳的整理工作');
});

const hiddenReason = '因来源或交办授权变化，部分内容已隐藏。请按原编号核对，不能把后面的项当成缺失项。';
const legacyGaps = ['原记录缺少关联用途。', '原记录缺少来源或观测依据。'];
async function showPlanning(planning) {
  const next = fetch.getMockImplementation();
  fetch.mockImplementation(async (...args) => {
    if (JSON.parse(args[1].body).endpoint !== 'home') return next(...args);
    const value = { ...valueFor('home', {}), workPlanning: planning };
    return { ok: true, json: async () => ({ ok: true, value }) };
  });
  await refresh();
  return metric('home-work-planning');
}

it('复盘仅翻译系统标明的授权变化，保留文字相同的本人说明', async () => {
  const planning = workPlanning(), detail = '原来源或交办授权已变化，暂时无法核实。';
  planning.review.content.results = [
    { itemId: 'unavailable', status: 'unknown', unknownReason: 'access', detail },
    { itemId: 'owner', status: 'unknown', detail },
  ];
  await showPlanning(planning);
  const rows = () => [...metric('home-work-review').querySelector('ul').children].map(node => node.textContent);
  expect(rows()).toEqual(['待核实 · ' + detail, '待核实 · ' + detail]);
  language = 'en'; localeSnapshot = { active: 'en', locales: [], revision: 1 }; await act(async () => localeListener());
  expect(rows()[0]).toContain('Access to the original source or assignment changed');
  expect(rows()[0]).not.toMatch(/[\u3400-\u9fff]/);
  expect(rows()[1]).toBe('Unknown · ' + detail);
});

it('工作计划与复盘使用英文提示，未识别的中文诊断可查原文', async () => {
  const planning = workPlanning(), diagnostic = '旧日历连接返回了未知的资源标识';
  planning.plan.content.evidence.missing = [diagnostic];
  planning.review.content.missing = [diagnostic];
  const board = await showPlanning(planning);
  const notices = () => [board, metric('home-work-review')].map(node => node.querySelector('[role=status]'));
  for (const row of notices()) expect(row.textContent).toContain(diagnostic);
  language = 'en'; localeSnapshot = { active: 'en', locales: [], revision: 1 }; await act(async () => localeListener());
  for (const row of notices()) {
    expect(row.textContent).toContain('Missing data');
    expect(row.textContent).not.toMatch(/[\u3400-\u9fff]/);
    expect(row.title).toBe(diagnostic);
  }
});

it('采纳项全部隐藏仍列原位置，复盘缺少原采纳项时指向原版本', async () => {
  const planning = workPlanning();
  planning.plan.content = { items: [], hiddenPositions: [1, 2], evidence: { missing: [hiddenReason] },
    accepted: { revision: 2, items: [], hiddenPositions: [1], evidence: { missing: [hiddenReason] } } };
  planning.previousReview = { content: { date: '2026-10-31', acceptedRevision: 7, results: [], adjustments: [],
    hiddenPositions: [1], missing: ['缺少复盘对应的原采纳项，已隐藏该项，不能用其他项替代。'] } };
  planning.review = null;
  const board = await showPlanning(planning);
  expect(board.textContent).not.toContain('今天还没有工作计划');
  expect(board.textContent).toContain('采纳项 1 已隐藏');
  expect(board.textContent).toContain('核对原来源或交办的查看权限');
  expect(board.textContent).toContain('建议第 2 项已隐藏');
  expect(board.textContent).toContain('复盘第 1 项已隐藏');
  expect(board.textContent).toContain('按复盘日期和版本核对原计划');
  expect(board.textContent).not.toContain('后续调整建议');
  language = 'en'; localeSnapshot = { active: 'en', locales: [], revision: 1 }; await act(async () => localeListener());
  expect(board.textContent).not.toMatch(/No work plan yet|The operation could not be completed|复盘|隐藏/);
  expect(board.textContent).toContain('Adopted item 1 hidden');
  expect(board.textContent).toContain('Proposal 2 hidden');
  expect(board.textContent).toContain('Review item 1 hidden');
  expect(board.textContent).toContain('Check the original plan');
  expect(board.textContent).toContain('Compared with adopted revision 7');
  expect(requests.filter(request => request.endpoint === 'action')).toHaveLength(0);
});

it('计划和复盘按各自原顺序保留空位，只在对应历史项注明缺失的用途或来源', async () => {
  const planning = workPlanning(), plan = planning.plan.content, review = planning.review.content;
  const [item] = plan.accepted.items;
  const old = { ...item, id: 'legacy', title: '历史方案', legacyGaps };
  plan.accepted = { revision: 2, items: [old, item], hiddenPositions: [1], evidence: { missing: [hiddenReason] } };
  plan.items = [old]; plan.hiddenPositions = [2]; plan.evidence.missing = [hiddenReason];
  review.results.push({ itemId: 'legacy', detail: '核对历史方案', status: 'unknown', legacyGaps });
  review.hiddenPositions = [2]; review.missing = [hiddenReason];
  const board = await showPlanning(planning);
  const adopted = board.querySelector('.pa24-home-list');
  expect(adopted.textContent).toMatch(/采纳项 1 已隐藏.*第 2 项.*历史方案.*缺少关联用途.*缺少来源或核验记录.*第 3 项.*客户方案/);
  expect(adopted.lastElementChild.textContent).not.toContain('缺少');
  const reviewSection = metric('home-work-review');
  expect(reviewSection.textContent).toMatch(/第 1 项.*待确认进度.*复盘第 2 项已隐藏.*第 3 项.*核对历史方案.*缺少关联用途/);
  expect(reviewSection.textContent).toContain('核对原来源或交办的查看权限');
  language = 'en'; localeSnapshot = { active: 'en', locales: [], revision: 1 }; await act(async () => localeListener());
  for (const block of [adopted, reviewSection, metric('home-work-proposals')]) {
    expect(block.textContent).toContain('The original record does not say why this was linked.');
    expect(block.textContent).toContain('source or verification record');
    expect(block.textContent).not.toMatch(/缺少|隐藏|The operation could not be completed/);
  }
  expect(requests.filter(request => request.endpoint === 'action')).toHaveLength(0);
});

it('只有建议且已隐藏时不显示空计划，未能识别采纳关系时不声称原建议未被采纳', async () => {
  const planning = workPlanning();
  const plan = planning.plan.content;
  plan.items = []; plan.hiddenPositions = [1, 2]; plan.evidence.missing = [hiddenReason]; plan.accepted = null;
  const board = await showPlanning(planning);
  expect(board.textContent).toContain('建议第 2 项已隐藏');
  expect(board.textContent).not.toContain('今天还没有工作计划');
  plan.accepted = { revision: planning.plan.revision, items: [], hiddenPositions: [1] };
  await refresh();
  expect(board.textContent).toContain('查看原建议');
  expect(board.textContent).not.toContain('未采纳');
});

it('已解决取舍保留为历史说明，不继续显示待决定', async () => {
  scenario = 'resolved-decision'; await refresh();
  const board = container.querySelector('[data-testid=home-work-planning]');
  expect(board.textContent).toContain('已确认的取舍');
  expect(board.textContent).toContain('先完成初稿，归档后续安排');
  expect(board.textContent).not.toContain('待你决定');
  language = 'en'; localeSnapshot = { active: 'en', locales: [], revision: 1 }; await act(async () => localeListener());
  expect(board.textContent).toContain('Confirmed tradeoffs');
  expect(board.textContent).not.toContain('Your decision needed');
});

const quick = id => metric('quick-' + id);
const firstStart = { setupState: 'new', setupDirectory: '/private/instance', setupToken: 'first-confirmation', workspace: null, workspaceBinding: null, readiness: { items: [] } };
const readySnapshot = () => ({ ...snapshot(), setupState: 'ready', workspace: { ...snapshot().workspace, localSessionId: 'local', config: { ...DEFAULT_CONFIG, mode: 'demo' } } });
function setupReads(current, create) {
  vi.mocked(fetch).mockImplementation(async (_url, init) => {
    const { endpoint, payload } = JSON.parse(init.body);
    requests.push({ endpoint, payload });
    const value = endpoint === 'snapshot' ? current()
      : endpoint === 'installation' ? { workspaceBinding:null, setupState:'new', compatibility:'compatible', version:'0.3.0-rc.1', model:'registered',
          components:{ wecom:{state:'missing'}, feishu:{state:'missing'} } }
      : endpoint === 'skills.runs' && payload.overview ? { workspaceBinding:binding, counts:[], active:[] }
      : payload?.type === 'workspace.start' ? await create(payload) : valueFor(endpoint, payload);
    return { ok: true, json: async () => ({ ok: true, value }) };
  });
}

// The last column is the page's existing read-only retry control. Omitted
// for the views that share the panel's snapshot, home or desktop reads.
const manualPages = [
  ['agenda', '我的安排', 'home', '正在读取日程和待办', '保存的完整观察为空'],
  ['reminders', '日程', 'calendar', '正在读取保存的来源观察', '保存的完整观察为空', '重试读取'],
  ['work', '待办', 'todos', '正在读取保存的来源观察', '保存的完整观察为空', '重试读取'],
  ['brief', '工作晨报', 'applications', '正在读取连接记录', '还没有晨报计划', '重新读取'],
  ['planning', '今日计划与复盘', 'home', '正在读取今日工作', '今天还没有工作计划'],
  ['digest', '定时任务', 'plans', '正在读取计划', '尚无计划', '重试读取计划'],
  ['alerts', '提醒', 'reminders', '正在读取提醒', '还没有提醒', '刷新'],
  ['skills', 'Skill 管理', 'skills.catalog', '正在读取 Skill 目录', '本次未返回目录项', '刷新目录'],
  ['activity', '运行记录', 'runs', '正在读取档案', '此类档案尚无记录', '刷新'],
  ['notes', '本地笔记', 'desktop', '正在读取本地交办记录', '还没有本地笔记'],
  ['qwennote', '听记', 'minutes', '正在读取…', '尚无本工作区当前配置的实际读取回执', '刷新接入记录'],
  ['review', '手写审核', 'materials', '正在读取资料', '尚无资料记录', '重试读取'],
  ['wiki', '飞书知识库', 'snapshot', '刷新中', '未配置（可选）'],
  ['memory', '结构化记忆', 'memory', '正在读取记忆内容', '当前没有记忆正文', '重试读取'],
  ['discussions', '项目讨论', 'project.meetings', '正在读取安排', '还没有安排', '重试'],
  ['applications', '应用连接', 'applications', '正在读取连接记录', '未找到组件', '重新读取'],
  ['preferences', '偏好与通知', 'workspace.evidence', '正在读取配置状态', '已保存并生效', '读取配置状态'],
  ['workspace', '工作区与配置', 'workspace.evidence', '正在读取配置来源', '已保存并生效', '读取配置状态'],
  ['config', '参数配置', 'workspace.evidence', '正在读取配置来源', '已保存并生效', '读取配置状态'],
  ['healthcheck', '健康检查', 'health.snapshot', '正在读取检查证据', '当前配置版本：v1', '重试读取'],
  ['budget', '模型与预算', 'budget', '正在读取持久用量', '本周期尚无受管请求', '重试读取'],
  ['storage', '账本与备份', 'backups', '正在读取备份记录', '尚无持久备份记录', '重试记录'],
].map(([id, title, endpoint, loading, initial, retry]) => ({ id, title, endpoint, loading, initial, retry }));
const manualLink = id => metric('home-manual-' + id);
const openDirectory = async () => {
  setupReads(readySnapshot, vi.fn());
  await act(async () => poll());
  expect(metric('manual-directory')).toBeNull();
  expect(container.querySelectorAll('button.pa24-primary')).toHaveLength(1);
  expect(container.querySelector('button.pa24-primary') === metric('desktop-send')).toBe(true);
  expect(metric('desktop-refresh')).toBeTruthy();
  expect(container.querySelector('#pa24-tab-home')).toBeNull();
  await click(metric('desktop-manual'));
  expect(metric('manual-directory')).toBeTruthy();
};

it('从交办直达手动版 9＋6＋7 页，返回时恢复目录焦点，浏览不做业务写入', async () => {
  await openDirectory();
  expect([...metric('manual-directory').querySelectorAll('.pa24-directory-list')].map(group => group.querySelectorAll('button').length)).toEqual([9, 6, 7]);
  for (const { id, title } of manualPages) {
    await click(manualLink(id));
    const header = container.querySelector('.pa24-detail-bar');
    expect(header?.textContent, id).toContain(title);
    if (id === 'agenda') {
      expect(metric('home-calendar-board').textContent).toContain('产品评审');
      expect(metric('home-todo-board').textContent).toContain('提交预算');
    }
    if (id === 'work') {
      expect(metric('todo-detail').textContent).toContain('提交预算');
      expect(metric('todo-row').textContent).toContain('本人关系：我负责的');
      expect([...container.querySelectorAll('button.pa24-primary')].map(node => node.textContent)).toEqual(['记录待办']);
    }
    if (id === 'activity') {
      expect(container.querySelector('[aria-label="运行档案主视图"]').textContent).toContain('助理交办');
      expect(lastRequest('runs').payload.kind).toBe('runs');
    }
    if (id === 'alerts') expect(container.textContent).toContain('提醒管理');
    if (id === 'discussions') expect(lastRequest('project.meetings').payload.workspaceBinding).toBe(binding);
    await click(header.querySelector('button'));
    expect(manualLink(id), id).toBeTruthy();
    expect(win.document.activeElement === manualLink(id), id).toBe(true);
  }
  await click(metric('desktop-back'));
  expect(metric('desktop-manual')).toBeTruthy();
  expect(requests.filter(request => request.endpoint === 'action')).toEqual([]);
});

it('工作区详情直接展示当前配置中已启用的角色，配置变化后随快照刷新', async () => {
  await openDirectory();
  await click(manualLink('workspace'));
  const enabled = () => [...container.querySelectorAll('dt')].find(node => node.textContent === '已启用 Worker').nextElementSibling.textContent;
  expect(enabled()).toBe('备忘整理');
  const current = readySnapshot();
  current.workspace.config.enabledWorkers = ['calendar', 'tasks'];
  setupReads(() => current, vi.fn());
  await act(async () => poll());
  expect(enabled()).toBe('日程编排、待办管理');
  expect(lastRequest('roles')).toBeUndefined();
});

it('搜索按中英文页名和应用别名筛选，保留筛选，输入法选字不误进详情', async () => {
  await openDirectory();
  const search = () => metric('manual-directory').querySelector('input[type=search]');
  const setQuery = async value => act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(search(), value);
    search().dispatchEvent(new win.Event('input', { bubbles: true }));
  });
  const press = async (key, isComposing = false) => act(async () => {
    search().dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, isComposing }));
  });
  await setQuery('企微');
  expect(manualLink('applications')).toBeTruthy();
  expect(metric('manual-directory').querySelectorAll('button')).toHaveLength(1);
  await setQuery('no match');
  expect(metric('manual-directory').querySelector('[role=status]')).toBeTruthy();
  await setQuery('工作晨报');
  await press('Enter', true);
  expect(manualLink('brief')).toBeTruthy();
  await press('Enter');
  expect(container.querySelector('.pa24-detail-bar')?.textContent).toContain('工作晨报');
  await click(container.querySelector('.pa24-detail-bar button'));
  expect(search().value).toBe('工作晨报');
  await press('Escape');
  expect(metric('manual-directory').querySelectorAll('button')).toHaveLength(22);
  language = 'en'; localeSnapshot = { active: 'en', locales: [], revision: 1 }; await act(async () => localeListener());
  expect(metric('manual-directory').textContent).not.toMatch(/[\u3400-\u9fff]/);
  await setQuery('LOCAL NOTES');
  expect(manualLink('notes').textContent).toBe('Local notes');
  expect(requests.filter(request => request.endpoint === 'action')).toEqual([]);
});

it.each([
  ['reminders', '改期', 'eventId=native-personal', 'objectId=event-current'],
  ['work', '延期或修改', 'guid=guid-overdue', 'sourceId=personal'],
  ['planning', '讨论安排', '每日计划版本 3', '2026-11-01'],
  ['discussions', '安排讨论', '项目讨论', '整理上次会议'],
])('从 %s 把原事项草稿带回同一输入框，保留未发文字，不调用业务动作', async (page, title, reference, context) => {
  scenario = 'planning';
  await openDirectory();
  await click(metric('desktop-refresh'));
  await click(metric('desktop-back'));
  const compose = metric('desktop-compose');
  await act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, 'value').set.call(compose, '先核对一下');
    compose.dispatchEvent(new win.Event('input', { bubbles: true }));
  });
  await click(metric('desktop-manual'));
  await click(manualLink(page));
  await click([...container.querySelectorAll('#pa24-content button')].find(button => button.textContent === title));
  await click(metric('manual-continue'));
  const text = metric('desktop-compose').value;
  expect(text).toMatch(/^先核对一下\n/);
  expect(text).toContain(reference);
  expect(text).toContain(context);
  expect(requests.filter(request => ['action', 'desktop.change'].includes(request.endpoint))).toEqual([]);
});

it('运行记录仅链接当前仍可见的交办，撤销历史不恢复已移除原文', async () => {
  await openDirectory();
  const read = fetch.getMockImplementation();
  fetch.mockImplementation(async (...args) => {
    if (JSON.parse(args[1].body).endpoint !== 'desktop') return read(...args);
    return { ok: true, json: async () => ({ ok: true, value: {
      ...valueFor('desktop'), items: [{ id: 'one', title: '当前日程', kind: 'event', workId: 'work-1' }],
      history: [{ revision: 2, createdAt: '2026-11-01T02:00:00Z', action: 'undo', origin: 'panel', label: '不展示历史原文', itemIds: ['removed', 'one'] }],
    } }) };
  });
  await click(metric('desktop-refresh'));
  await click(manualLink('activity'));
  const history = metric('desktop-history');
  expect(history.textContent).toContain('撤销');
  expect(history.textContent).toContain('手动调整');
  expect(history.textContent).toContain('原事项已移除');
  expect(history.textContent).not.toContain('不展示历史原文');
  expect(history.querySelector('button').textContent).toBe('当前日程');
  expect(history.querySelectorAll('button')).toHaveLength(1);
});

it('交办和接入详情区分组件、身份、来源读写与投递，企微可单独暂缓和继续', async () => {
  const current = readySnapshot();
  current.workspace.configVersion = 'v1';
  current.workspace.config.mode = 'feishu';
  const checkedAt = new Date().toISOString();
  const app = { workspaceBinding: binding, configVersion: 'v1', readAt: checkedAt,
    connectorPackages: ['@deepseek-ai/dsh-feishu@0.3.0-rc.1', '@deepseek-ai/dsh-wecom@0.3.0-rc.1'],
    connectors: { feishu: 'missing', wecom: 'official' }, sources: [], docs: {}, minutes: {}, schedules: [],
    proofs: { 'wecom.identity': { state: 'stale', checkedAt } } };
  let desktop = { ...valueFor('desktop'), items: [
    { id: 'w', title: '企业微信', kind: 'access', target: 'wecom' },
    { id: 'e', title: '产品讨论', kind: 'event', target: 'feishu' },
  ] };
  setupReads(() => current, vi.fn());
  const read = fetch.getMockImplementation();
  fetch.mockImplementation(async (...args) => {
    const { endpoint, payload } = JSON.parse(args[1].body);
    if (!['desktop', 'desktop.change', 'applications'].includes(endpoint)) return read(...args);
    requests.push({ endpoint, payload });
    if (endpoint === 'desktop.change') desktop = { ...desktop, revision: desktop.revision + 1,
      items: desktop.items.map(item => item.id === payload.id ? { ...item, ...payload.patch } : item) };
    const value = endpoint === 'desktop.change' ? { state: desktop } : endpoint === 'desktop' ? desktop : app;
    return { ok: true, json: async () => ({ ok: true, value }) };
  });
  await act(async () => poll());
  const progress = platform => metric('connection-progress-' + platform);
  expect(progress('feishu').textContent).toContain('已安装，组件不可用');
  expect(progress('wecom').textContent).toContain('需重新检查');
  await click(metric('access-toggle-wecom'));
  expect(lastRequest('desktop.change').payload).toMatchObject({ op: 'edit', expectedRevision: 0, id: 'w', patch: { paused: true } });
  expect(progress('wecom').textContent).toContain('已暂缓');
  expect(progress('feishu').textContent).toContain('已安装，组件不可用');
  await click(metric('access-toggle-wecom'));
  expect(lastRequest('desktop.change').payload).toMatchObject({ expectedRevision: 1, id: 'w', patch: { paused: false } });
  app.connectors.feishu = 'official';
  app.proofs['wecom.identity'] = { state: 'fault', reason: 'expired', checkedAt };
  for (const scope of ['feishu.identity', 'feishu.application', 'feishu.send']) app.proofs[scope] = { state: 'verified', checkedAt };
  app.sources.push({ id: 'c', platform: 'feishu', domain: 'calendar', name: '项目日历', state: 'verified', checkedAt,
    create: 'attemptable', update: 'denied' });
  await click(progress('feishu').querySelector('button'));
  expect(metric('environment-status')).toBeTruthy();
  expect(progress('feishu').textContent).toContain('身份已核验，写入待核实');
  expect(metric('app-detail-feishu').textContent).toContain('读取 已核验 · 新建 待实际核验 · 修改 不允许');
  expect(metric('app-detail-feishu').textContent).toContain('平台接收不代表设备已送达');
  await click(metric('desktop-back'));
  expect(progress('feishu').textContent).toContain('身份已核验，写入待核实');
  expect(progress('wecom').textContent).toContain('授权已过期');
  expect(progress('wecom').textContent).toContain('续期');
  expect(requests.filter(request => request.endpoint === 'action')).toEqual([]);
});

async function showDesktop(desktop, change, applications, weixin) {
  const current = readySnapshot();
  if (weixin) current.weixin = weixin;
  current.workspace.configVersion = 'v1';
  current.workspace.config.mode = 'feishu';
  setupReads(() => current, vi.fn());
  const read = fetch.getMockImplementation();
  fetch.mockImplementation(async (...args) => {
    const { endpoint, payload } = JSON.parse(args[1].body);
    if (!['desktop', 'desktop.change'].includes(endpoint) && !(endpoint === 'applications' && applications)) return read(...args);
    requests.push({ endpoint, payload });
    const body = endpoint === 'desktop.change' ? await change(payload)
      : { ok: true, value: endpoint === 'desktop' ? desktop : applications };
    return { ok: true, json: async () => body };
  });
  await act(async () => poll());
}
async function switchLanguage(next) {
  const count = fetch.mock.calls.length;
  language = next; localeSnapshot = { active: next, locales: [], revision: localeSnapshot.revision + 1 };
  await act(async () => localeListener());
  expect(fetch).toHaveBeenCalledTimes(count);
}
const deskResponse = () => container.querySelector('.pa24-desk-response');
const deskRequests = () => requests.filter(r => r.endpoint === 'desktop.change').map(r => r.payload);
it('混合交办逐项显示时间、原题、同步目标和笔记正文，切换语言保留本人的文字', async () => {
  const steps = [
    {id:'f',kind:'access',target:'feishu',title:'飞书'},
    {id:'w',kind:'access',target:'wecom',title:'企业微信'},
    {id:'b',kind:'brief',title:'工作晨报',time:'08:00',repeat:'weekdays',target:'feishu'},
    {id:'e',kind:'event',title:'产品讨论',date:'2026-12-18',time:'14:00',end:'14:30',target:'feishu',destinationId:'calendar-a'},
    {id:'t',kind:'todo',title:'准备讨论提纲',date:'2026-12-18',time:'12:00',target:'wecom'},
    {id:'n',kind:'note',title:'calendar',body:'原话第一行\n第二行'},
  ];
  const desktop = { ...valueFor('desktop'), items:[], destinations:[
    {id:'calendar-a',platform:'feishu',domain:'calendar',name:'产品日历'},
  ], goalPreview:{requestId:'mixed',text:'接入并准备几件事',revision:0,timeZone:zone,steps} };
  await showDesktop(desktop,vi.fn(),emptyResponse('applications'));
  const rows = () => [...metric('goal-preview').querySelectorAll('.pa24-desk-item')].map(row => row.textContent);
  expect(rows()).toEqual([
    expect.stringMatching(/接入.*飞书.*本地/), expect.stringMatching(/接入.*企业微信.*本地/),
    expect.stringMatching(/工作晨报.*工作日.*08:00.*飞书本人/),
    expect.stringMatching(/日程.*产品讨论.*2026.*14:00–14:30.*飞书.*产品日历.*本地草稿.*确认.*同步/),
    expect.stringMatching(/待办.*准备讨论提纲.*2026.*12:00.*企业微信.*待核对目标清单.*本地草稿/),
    expect.stringMatching(/笔记.*calendar.*本地草稿.*原话第一行\n第二行/),
  ]);
  await switchLanguage('en');
  expect(rows()).toEqual([
    expect.stringMatching(/Connection.*Feishu/), expect.stringMatching(/Connection.*WeCom/),
    expect.stringMatching(/Morning brief.*Weekdays.*08:00/),
    expect.stringMatching(/Event.*产品讨论.*14:00–14:30.*Feishu.*产品日历/),
    expect.stringMatching(/Todo.*准备讨论提纲.*12:00.*WeCom.*Check target task list/),
    expect.stringMatching(/Note.*calendar.*原话第一行\n第二行/),
  ]);
  expect(deskRequests()).toEqual([]);
});

it('旧接入暂缓时即使有有效凭据也不能把新组标为完成，需本人到原卡片恢复', async () => {
  const original = {id:'old',sourceId:'local',kind:'access',target:'wecom',title:'企业微信',paused:true};
  const desktop = {...valueFor('desktop'),items:[original,
    {id:'new',sourceId:'goal-new',kind:'goal',title:'wecom',quote:'接入企微，再加一条待办'},
    {id:'todo',sourceId:'goal-new',kind:'todo',title:'feishu',time:'12:00'},
  ]};
  const applications = {...emptyResponse('applications'),proofs:{'wecom.identity':{state:'verified'}}};
  await showDesktop(desktop,({patch}) => {
    original.paused = patch.paused;
    return {ok:true,value:{state:desktop}};
  },applications);
  expect(metric('goal-progress').textContent).toContain('0 / 1');
  expect(metric('goal-progress').textContent).toContain('原接入已暂缓');
  expect(metric('goal-current').textContent).toContain('不会自动恢复账号');
  expect(metric('goal-progress').querySelector('select')).toBeNull();
  await click(metric('goal-current').querySelector('.pa24-primary'));
  expect(metric('app-detail-wecom')).toBeTruthy();
  expect(metric('access-toggle-wecom').textContent).toContain('继续接入');
  expect(deskRequests()).toEqual([]);
  await click(metric('access-toggle-wecom'));
  expect(deskRequests()).toMatchObject([{op:'edit',id:'old',patch:{paused:false}}]);
  await click(metric('desktop-back'));
  await click(metric('desktop-refresh'));
  expect(metric('goal-progress').textContent).toContain('1 / 1');
});

it('接入请求与原生预览共用编号，修改和取消均不提交，改九点后才保存', async () => {
  const desktop = { ...valueFor('desktop'), revision:7,items:[] };
  const steps = text => [{id:'a',sourceId:'goal-a',kind:'goal',title:'weixin',quote:text},
    {id:'b',sourceId:'goal-a',kind:'brief',title:'工作晨报',quote:text,time:text.includes('九点')?'09:00':'08:00',target:'feishu'}];
  await showDesktop(desktop,({op,requestId,text}) => {
    if (op === 'goal_preview') {
      desktop.goalPreview = {requestId,text,revision:7,steps:steps(text),timeZone:zone};
      return {ok:true,value:desktop.goalPreview};
    }
    expect(desktop.goalPreview.requestId).toBe(requestId);
    if (op === 'goal_save') desktop.items = desktop.goalPreview.steps;
    delete desktop.goalPreview;
    return {ok:true,value:{state:desktop}};
  }, emptyResponse('applications'));
  await click(metric('desktop-example-0'));
  await click(metric('desktop-send'));
  expect(metric('goal-preview').textContent).toMatch(/这样安排.*个人微信.*08:00/);
  await click(metric('goal-edit'));
  const input = metric('desktop-compose');
  await act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype,'value').set.call(input,input.value.replace('八点','九点'));
    input.dispatchEvent(new win.Event('input',{bubbles:true}));
  });
  await click(metric('desktop-send'));
  expect(metric('goal-preview').textContent).toContain('09:00');
  expect(metric('goal-preview').textContent).not.toContain('08:00');
  await click(metric('goal-cancel'));
  expect(desktop.items).toEqual([]);
  desktop.goalPreview = {requestId:'owner-1',text:'个人微信，九点发晨报',revision:7,steps:steps('九点'),timeZone:zone};
  await click(metric('desktop-refresh'));
  await click(metric('goal-commit'));
  expect(deskRequests().map(r=>r.op)).toEqual(['goal_preview','goal_cancel','goal_preview','goal_cancel','goal_save']);
  expect(deskRequests().at(-1)).toMatchObject({confirm:true,text:'个人微信，九点发晨报',requestId:'owner-1'});
  expect(metric('goal-progress')).toBeTruthy();
});
it.each(['Customize a morning brief using only my calendar.', '帮我做一个每周五发到飞书的周报 Skill'])(
  '按服务端的个人 Skill 标记打开编辑器，保留资料和定时建议 · %s', async text => {
    const application = composeRequest(await understand(text, { entry:'desktop', timeZone:zone }), zone);
    await showDesktop(valueFor('desktop'), () => ({ok:true, value:{steps:[], personalSkill:true, application}}), emptyResponse('applications'));
    const read = fetch.getMockImplementation();
    fetch.mockImplementation(async (...args) => {
      const request = JSON.parse(args[1].body);
      if (request.endpoint !== 'apps.compose') return read(...args);
      requests.push(request);
      const value = request.payload;
      return {ok:true,json:async () => ({ok:true,value})};
    });
    const input = metric('desktop-compose');
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype,'value').set.call(input,text);
      input.dispatchEvent(new win.Event('input',{bubbles:true}));
    });
    await click(metric('desktop-send'));
    expect(deskRequests().map(row => row.op)).toEqual(['goal_preview']);
    expect(lastRequest('apps.compose').payload).toMatchObject({draft:application.draft,schedule:application.schedule});
    expect(lastRequest('apps.compose').payload).not.toHaveProperty('text');
    expect(metric('studio-editor')).toBeTruthy();
    expect(metric('studio-source-calendar').checked).toBe(true);
    if (text.includes('周报')) {
      await click(metric('studio-add-schedule'));
      expect(metric('studio-channel').value).toBe('feishu');
      const days = [...metric('studio-channel').closest('fieldset').querySelectorAll('input[type=checkbox]')];
      expect(days.slice(0,7).map(day => day.checked)).toEqual([false,false,false,false,true,false,false]);
    } else expect(metric('studio-source-todo').checked).toBe(false);
    expect(lastRequest('action')).toBeUndefined();
  });

it('个人应用试运行结果与范围切换英文，微信投递缺授权打开微信', async () => {
  await showDesktop(valueFor('desktop'),vi.fn(),emptyResponse('applications'));
  const read = fetch.getMockImplementation();
  const app = { id:'managed:report', name:'Weekly', applicationEditor:true, versionId:'v1', activeVersion:'v1',
    schedule:{channel:'weixin',repeat:'daily',time:'08:00',timeZone:zone},
    draft:{title:'Weekly',goal:'Review',period:'day',sources:['todo'],steps:'Read',output:'List'} };
  fetch.mockImplementation(async (...args) => {
    const {endpoint,payload} = JSON.parse(args[1].body);
    const result = endpoint === 'skills.catalog' ? {entries:[app]}
      : endpoint === 'apps.compose' ? app
      : endpoint === 'apps.preview' ? payload.purpose === 'trial' ? {purpose:'trial',fingerprint:'f',
          permissions:[{domain:'todo',name:'企微原待办来源',nameEn:'WeCom task list'}],
          missing:[{code:'disabled',text:'日程未连接',textEn:'Calendar unavailable'}]}
        : {purpose:'enable',schedule:app.schedule,missing:[{code:'connection',text:'请检查微信'}]}
      : endpoint === 'action' && payload.type === 'app.change' ? {run:{id:'trial'}}
      : endpoint === 'skills.run' ? {run:{id:'trial',trial:true,status:'completed',progress:'已执行',result:'只读试运行',resultEn:'Read-only trial'}}
      : null;
    if (!result) return read(...args);
    return {ok:true,json:async()=>({ok:true,value:{workspaceBinding:binding,...result}})};
  });
  await click(metric('nav-apps'));
  await click(container.querySelector('.pa24-app-entry button'));
  await click(metric('studio-try'));
  await switchLanguage('en');
  expect(metric('application-access').textContent).toContain('WeCom task list');
  expect(metric('application-access').textContent).toContain('Calendar unavailable');
  await click(metric('studio-confirm'));
  expect(metric('studio-result').textContent).toContain('Read-only trial');
  expect(metric('studio-result').textContent).not.toMatch(/\p{Script=Han}/u);
  await click(metric('studio-schedule'));
  await click(metric('studio-nav'));
  expect(document.activeElement).toBe(metric('nav-apps'));
  expect(metric('studio-preview')).toBeTruthy();
  await click(metric('studio-access'));
  expect(metric('app-detail-weixin')).toBeTruthy();
});
it.each([['no_activity',false],['pending',false],['unknown',false],['stale',false],['accepted',true],['owner',true],['accepted',false,true]])(
  '微信轮询就绪，本人私聊有可核验收发回执才标记完成 %s %s', async (state,done,paused=false) => {
    const desktop = { ...valueFor('desktop'), items:[{ id:'wechat',kind:'goal',sourceId:'g',title:'weixin',quote:'看看个人微信',paused }] };
    const messages = {weixin:{bindingGeneration:'generation-a',reply:{state,receivedAt:new Date().toISOString()}}};
    await showDesktop(desktop,vi.fn(),{...emptyResponse('applications'),messages},
      {phase:'polling',binding:{generation:'generation-a',enabled:true,session_ready:true},verified:true});
    expect(metric('goal-progress').textContent).toContain(done ? '1 / 1' : '0 / 1');
    const prompt = metric('goal-current').textContent;
    expect(prompt).toContain(done ? '本次要求都已核对' : paused ? '还有暂缓项' :
      ['pending','unknown'].includes(state) ? '无需重复发送' : '连上了吗');
    if (paused) expect(metric('goal-toggle-weixin').textContent).toBe('继续');
    expect(deskRequests()).toEqual([]);
  });
async function reviewMorningDraft(load = async app => app) {
  const schedule = {repeat:'daily',channel:'feishu',time:'07:30',weekdays:[],voice:true,timeZone:zone};
  const stored = { schedule,revision:0 };
  const brief = {id:'specific',kind:'brief',sourceId:'goal-draft',title:'工作晨报',time:schedule.time,target:'feishu'};
  const desktop = {...valueFor('desktop'),morningEditorIds:[brief.id],items:[
    {id:'other',kind:'brief',title:'另一份晨报',time:'10:00'},
    {id:'first',kind:'goal',sourceId:brief.sourceId,title:'weixin',quote:'先连接微信'},
    {id:'second',kind:'goal',sourceId:brief.sourceId,title:'feishu',paused:true},
    {id:'sample',kind:'goal',sourceId:brief.sourceId,title:'voice'},brief,
  ]};
  const app = {workspaceBinding:binding,id:'builtin:daily-planning',builtin:true,name:'Morning'};
  await showDesktop(desktop,({op,itemId,planId,schedule:form}) => {
    if (op === 'morning_read' && !itemId && !planId && stored.otherPlan)
      return {ok:true,value:{workspaceBinding:binding,plan:stored.otherPlan,voice:{},revision:stored.revision,timeZone:zone}};
    if (op === 'morning_listen') desktop.goalProofs = {[brief.sourceId]:{voice:{state:'generated',checkedAt:'2026-11-01T00:30:00Z'}}};
    if (op === 'morning_save') { stored.schedule = form; stored.revision++; }
    const draftVersion = JSON.stringify([stored.itemId || itemId || brief.id,stored.schedule]);
    return {ok:true,value:{workspaceBinding:binding,itemId:itemId || brief.id,...stored,timeZone:zone,draftVersion,
      voice:{available:true,engine:'melo',speed:1,sample:'试听',fingerprint:'sample'}}};
  },emptyResponse('applications'));
  const read = fetch.getMockImplementation();
  fetch.mockImplementation(async (...args) => {
    const request = JSON.parse(args[1].body);
    if (!['apps.compose','skills.catalog'].includes(request.endpoint)) return read(...args);
    requests.push(request);
    const value = request.endpoint === 'apps.compose' ? await load(app) : {workspaceBinding:binding,entries:[app]};
    return {ok:true,json:async()=>({ok:true,value})};
  });
  await click(metric('desktop-manual'));
  await click(manualLink('brief'));
  expect(deskButton(container.querySelector('#desk-other'),'预览晨报')).toBeTruthy();
  await click(deskButton(container.querySelector('#desk-specific'),'核对晨报草稿'));
  expect(lastRequest('apps.compose').payload).toMatchObject({workspaceBinding:binding,id:app.id});
  return stored;
}

it('应用列表和晨报深链都先确认放弃未保存的应用编辑，取消时保留输入', async () => {
  const morning = { id:'builtin:daily-planning', name:'Morning', builtin:true };
  const personal = { id:'managed:weekly', name:'Weekly', applicationEditor:true, versionId:'v1', activeVersion:'v1',
    draft:{title:'Weekly',goal:'Review',period:'day',sources:['todo'],steps:'Read',output:'List'} };
  const brief = {id:'specific',kind:'brief',title:'工作晨报',time:'07:30'};
  await showDesktop({...valueFor('desktop'),items:[brief],morningEditorIds:[brief.id]}, vi.fn(), emptyResponse('applications'));
  const fetchPrevious = fetch.getMockImplementation(), composed = [];
  fetch.mockImplementation(async (...args) => {
    const {endpoint,payload} = JSON.parse(args[1].body);
    if (endpoint === 'skills.catalog') return {ok:true,json:async () => ({ok:true,value:{workspaceBinding:binding,entries:[morning,personal]}})};
    if (endpoint !== 'apps.compose') return fetchPrevious(...args);
    composed.push(payload.id);
    const app = payload.id === personal.id ? personal : morning;
    return {ok:true,json:async () => ({ok:true,value:{...app,workspaceBinding:binding}})};
  });
  const confirm = win.confirm = vi.fn(() => false);
  try {
    const appButton = () => container.querySelector('[data-testid="app-card-managed:weekly"] button');
    await click(metric('nav-apps'));
    await click(appButton());
    await act(async () => {
      const input = metric('studio-title');
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype,'value').set.call(input,'Weekly draft');
      input.dispatchEvent(new win.Event('input',{bubbles:true}));
    });
    await click(metric('studio-morning'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(metric('studio-title').value).toBe('Weekly draft');
    expect(composed).toEqual([personal.id]);
    await click(metric('nav-desk'));
    await click(metric('desktop-manual'));
    await click(manualLink('brief'));
    const openBrief = () => deskButton(container.querySelector('#desk-specific'),'核对晨报草稿');
    await click(openBrief());
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(confirm).toHaveBeenLastCalledWith('切换会放弃尚未保存的修改，继续吗？');
    expect(composed).toEqual([personal.id]);
    expect(openBrief()).toBeTruthy();
    confirm.mockReturnValue(true);
    await click(openBrief());
    expect(composed).toEqual([personal.id,morning.id]);
    expect(metric('studio-title')).toBeNull();
    expect(metric('morning-preview')).toBeTruthy();
  } finally {
    delete win.confirm;
  }
});

it('查看与调整中打开原晨报草稿，保留暂缓信息和试听证据，重新选择应用才显示通用操作', async () => {
  await reviewMorningDraft();
  expect(metric('studio-editor')).toBeTruthy();
  expect(metric('morning-preview').textContent).toContain('这个账号已暂缓');
  expect(metric('studio-copy')).toBeNull();
  expect(metric('studio-try')).toBeNull();
  expect(deskRequests()).toMatchObject([{op:'morning_read',itemId:'specific'}]);
  const reads = () => requests.filter(row => row.endpoint === 'desktop').length;
  const before = reads();
  await click(metric('morning-listen'));
  expect(deskRequests().at(-1)).toMatchObject({op:'morning_listen',itemId:'specific',confirm:true});
  expect(reads()).toBeGreaterThan(before);
  await click(metric('nav-desk'));
  expect(metric('goal-progress').textContent).toContain('语音试听 · 已核对');
  await click(metric('nav-apps'));
  await click(metric('studio-morning'));
  expect(metric('studio-copy')).toBeTruthy();
  expect(metric('studio-try')).toBeTruthy();
  expect(deskRequests().at(-1).itemId).toBeUndefined();
  await click(metric('morning-listen'));
  expect(deskRequests().at(-1)).toMatchObject({op:'morning_listen',confirm:true});
  expect(deskRequests().at(-1)).not.toHaveProperty('itemId');
  expect(lastRequest('action')).toBeUndefined();
});

async function change(id, value) {
  await act(async () => {
    const node = metric(id);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value').set.call(node, value);
    node.dispatchEvent(new win.Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles:true }));
  });
}
async function returnFromTasks() {
  await click(metric('nav-tasks'));
  expect(metric('task-center')).toBeTruthy();
  await click(metric('nav-apps'));
}

it('晨报时间和接收渠道跨页面保留，其他交办更新不丢输入，保存后不重复套用旧表单', async () => {
  const stored = await reviewMorningDraft();
  await change('studio-time','09:15');
  await change('studio-channel','wecom');
  stored.revision++;
  await returnFromTasks();
  expect(metric('studio-time').value).toBe('09:15');
  expect(metric('studio-channel').value).toBe('wecom');
  await click(metric('studio-morning'));
  expect(metric('studio-time').value).toBe('07:30');
  expect(metric('studio-channel').value).toBe('feishu');
  await click(metric('nav-desk'));
  await click(deskButton(container.querySelector('#desk-specific'),'核对晨报草稿'));
  expect(metric('studio-time').value).toBe('09:15');
  await click(metric('morning-save'));
  expect(deskRequests().at(-1)).toMatchObject({op:'morning_save',itemId:'specific',expectedRevision:1,
    schedule:{time:'09:15',channel:'wecom',voice:false}});
  stored.schedule = {...stored.schedule,time:'10:40'};
  stored.revision++;
  await returnFromTasks();
  expect(metric('studio-time').value).toBe('10:40');
});

it('从应用列表编辑晨报，切页保留输入，默认草稿换成相同安排时不覆盖新对象', async () => {
  const stored = await reviewMorningDraft();
  await click(metric('studio-morning'));
  await change('studio-time','09:25');
  await change('studio-channel','wecom');
  await returnFromTasks();
  expect(metric('studio-time').value).toBe('09:25');
  expect(metric('studio-channel').value).toBe('wecom');
  expect(metric('morning-save').disabled).toBe(false);
  stored.itemId = 'other';
  stored.revision++;
  await returnFromTasks();
  expect(metric('studio-time').value).toBe('09:25');
  expect(metric('morning-save').disabled).toBe(true);
  expect(metric('morning-load').disabled).toBe(true);
  expect(metric('studio-time').closest('fieldset').disabled).toBe(true);
  await click(metric('morning-reload'));
  expect(metric('studio-time').value).toBe('07:30');
  expect(deskRequests().every(row => row.op === 'morning_read')).toBe(true);
});

it('在应用列表修改过时间后再切页，新增其他草稿或计划不会替换正在编辑的晨报', async () => {
  const stored = await reviewMorningDraft();
  await click(metric('studio-morning'));
  await change('studio-time','09:45');
  stored.otherPlan = {id:'other-plan',title:'另一份计划',active:true,schedule:stored.schedule};
  stored.revision++;
  await returnFromTasks();
  expect(deskRequests().at(-1)).toMatchObject({op:'morning_read',itemId:'specific'});
  expect(metric('studio-time').value).toBe('09:45');
  expect(metric('morning-save').disabled).toBe(false);
  await click(metric('morning-listen'));
  expect(deskRequests().at(-1)).not.toHaveProperty('itemId');
});

it.each(['specific',undefined])('从应用列表核对未知试送只读原计划，新默认对象不替换原回执，草稿编号 %s', async itemId => {
  const stored = await reviewMorningDraft();
  stored.itemId = itemId;
  stored.plan = {id:'sent-plan',title:'原计划',active:true,schedule:stored.schedule};
  stored.receipt = {planId:stored.plan.id,triggerId:'sent-once',state:'unknown',channel:'feishu',deliveries:[]};
  await click(metric('studio-morning'));
  expect(metric('morning-receipt').textContent).toContain('sent-once');
  stored.otherPlan = {id:'other-plan',title:'另一份计划',active:true,schedule:stored.schedule};
  const before = deskRequests().length;
  await click(metric('morning-refresh'));
  expect(deskRequests().slice(before)).toMatchObject([{op:'morning_read',planId:'sent-plan'}]);
  expect(deskRequests().at(-1).itemId).toBe(itemId);
  expect(metric('morning-receipt').textContent).toContain('sent-once');
  expect(metric('morning-send')).toBeNull();
  await returnFromTasks();
  expect(deskRequests().slice(before+1)).toMatchObject([{op:'morning_read',planId:'sent-plan'}]);
  expect(metric('morning-receipt').textContent).toContain('sent-once');
});

it('预览核对已存草稿，其他交办更新后仍可保存，与原草稿冲突则不覆盖', async () => {
  const stored = await reviewMorningDraft();
  await change('studio-time','09:15');
  stored.revision++;
  await click(metric('morning-load'));
  expect(metric('studio-time').value).toBe('09:15');
  expect(metric('morning-save').disabled).toBe(false);
  await click(metric('morning-save'));
  expect(deskRequests().at(-1)).toMatchObject({op:'morning_save',expectedRevision:1,schedule:{time:'09:15'}});
  const draftVersion = JSON.stringify(['specific',stored.schedule]);
  stored.schedule = {...stored.schedule,time:'10:40',voice:false};
  stored.revision++;
  await click(metric('morning-load'));
  expect(deskRequests().at(-1)).toMatchObject({op:'morning_preview',draftVersion});
  expect(metric('morning-save').disabled).toBe(true);
  expect(metric('morning-text')).toBeNull();
  await click(metric('morning-reload'));
  expect(metric('studio-time').value).toBe('10:40');
});

it('同一晨报已被其他入口修改时保留输入供核对，不用新版本提交旧表单', async () => {
  const stored = await reviewMorningDraft();
  await change('studio-time','09:15');
  stored.schedule = {...stored.schedule,time:'10:40'};
  stored.revision++;
  await returnFromTasks();
  expect(metric('studio-time').value).toBe('09:15');
  expect(metric('morning-save').disabled).toBe(true);
  await click(metric('morning-reload'));
  expect(metric('studio-time').value).toBe('10:40');
  expect(deskRequests().every(row => row.op === 'morning_read')).toBe(true);
});

it('编辑期间原晨报已经启用时，只显示已关联计划', async () => {
  const stored = await reviewMorningDraft();
  await change('studio-time','09:15');
  stored.plan = {id:'plan-original',title:'已确认的工作晨报',active:true,schedule:stored.schedule};
  stored.revision++;
  await returnFromTasks();
  expect(metric('morning-preview').textContent).toContain('已确认的工作晨报');
  expect(metric('morning-save')).toBeNull();
  expect(metric('studio-time')).toBeNull();
  expect(metric('morning-reload')).toBeNull();
  expect(deskRequests().every(row => row.op === 'morning_read')).toBe(true);
});

it.each(['leave','mismatch','switch'])('打开晨报草稿期间离开详情或切换工作区时不跳转 %s', async reason => {
  let release;
  await reviewMorningDraft(app => new Promise(resolve => {
    release = () => resolve(reason === 'mismatch' ? {...app,workspaceBinding:'another'} : app);
  }));
  if (reason === 'leave') await click(container.querySelector('.pa24-detail-bar button'));
  if (reason === 'switch') {
    const value = {...readySnapshot(), workspaceBinding:'another'};
    fetch.mockImplementationOnce(async () => ({ok:true,json:async()=>({ok:true,value})}));
    await act(async () => poll());
    expect(lastRequest('desktop').payload.workspaceBinding).toBe('another');
  }
  await act(async () => release());
  expect(metric('studio-editor')).toBeNull();
  expect(reason === 'leave' ? manualLink('brief') : container.querySelector('#desk-specific')).toBeTruthy();
  expect(deskRequests()).toEqual([]);
});

it('微信晨报确认列明来源、绑定版本、超时限制和飞书回退。切语言复用文稿，重放暂停计划不会显示已启用',async () => {
  const desktop = { ...valueFor('desktop'), revision:7,items:[
    { id:'read',kind:'goal',sourceId:'g',title:'calendar',quote:'我想看晨报',paused:true },
    { id:'brief-2',kind:'brief',sourceId:'g',title:'工作晨报',time:'08:00' },
  ] };
  const schedule = {repeat:'daily',channel:'weixin',time:'08:00',weekdays:[],voice:false,timeZone:zone};
  const base = {workspaceBinding:binding,itemId:'brief-2',schedule,revision:7,voice:{available:false,cloud:false,sample:'早上好',speed:1}};
  const authorization = {skill:{name:'daily-planning',versionId:'one',resources:[],tools:[]},targets:[],
    readTargets:[{domain:'calendar',platform:'wecom',resource:{id:'calendar-a'},sourceId:'one'}],
    delivery:{channel:'weixin',target:'me',ownerId:'wx-me',accountId:'wx-acc',generation:'wx-gen'}};
  await showDesktop(desktop,async payload=>({ok:true,value:payload.op === 'morning_preview'
    ? {...base,text:'昨日复盘',textEn:'Yesterday’s progress',enable:{versionId:'one',fingerprint:'enable',target:'me',authorization,
      sourceLabels:[{id:'one',name:'企微原日历来源',nameEn:'WeCom calendar'}], firstAt:'2026-11-02T00:00:00Z'}}
    : payload.op === 'morning_enable' ? {...base,plan:{id:'old',active:false,schedule}} : base}));
  await click(metric('goal-brief'));
  expect(metric('morning-preview').textContent).toContain('相隔一天以上');
  await click(metric('morning-load'));
  expect(metric('application-access').textContent).toContain('绑定版本');
  await switchLanguage('en');
  expect(metric('morning-copy').textContent).toContain('Yesterday’s progress');
  expect(metric('morning-preview').textContent).toContain('This version has not been tested');
  for (const text of ['WeCom calendar','calendar-a','wx-me','wx-acc','wx-gen','more than a day','Feishu']) {
    expect(metric('application-access').textContent).toContain(text);
  }
  await click(metric('morning-enable'));
  expect(metric('morning-preview').textContent).toContain('schedule is inactive');
  expect(metric('morning-preview').textContent).not.toContain('Schedule enabled');
});
it('原交办内核对首份晨报，预览、仅文字、启用、试送和原回执分别操作，切语言不重送', async () => {
  const desktop = { ...valueFor('desktop'), revision:7,items:[
    { id:'read-calendar',kind:'goal',sourceId:'copy',title:'calendar',quote:'先看日程，再试晨报',paused:true },
    { id:'brief-1',kind:'brief',sourceId:'copy',title:'工作晨报',time:'08:00',repeat:'daily',target:'feishu' },
  ] };
  const schedule = {repeat:'daily',channel:'feishu',time:'08:00',weekdays:[],voice:true,timeZone:zone};
  const base = {workspaceBinding:binding,itemId:'brief-1',schedule,revision:7,voice:{available:false,cloud:true,sample:'早上好',speed:1.1}};
  const plan = {id:'plan-1',title:'工作晨报',target:'me',active:true,versionId:'one',schedule:{...schedule,voice:false}};
  const receipt = {planId:'plan-1',triggerId:'first',runId:'run-1',state:'unknown',target:'me',channel:'feishu',deliveries:[]};
  let sent = false;
  await showDesktop(desktop, async payload => {
    if (payload.op === 'morning_enable') {
      desktop.items[1] = {...desktop.items[1],planId:plan.id};
      desktop.revision++;
    }
    const value = payload.op === 'morning_preview' ? { ...base,schedule:payload.schedule,text:'昨日未记录复盘',
      enable:{versionId:'one',trialCount:2,fingerprint:'activation',target:'me',firstAt:'2026-11-02T00:00:00Z'} }
      : payload.op === 'morning_enable' ? {...base,plan}
      : payload.op === 'morning_send_preview' ? {plan,fingerprint:'send'}
      : payload.op === 'morning_send' ? (sent=true,{receipt})
      : sent ? {...base,plan,receipt} : desktop.items[1].planId ? {...base,plan} : base;
    return {ok:true,value};
  });
  await click(metric('goal-brief'));
  expect(metric('morning-listen').disabled).toBe(true);
  await click(metric('morning-load'));
  expect(metric('morning-copy').textContent).toContain('昨日未记录复盘');
  expect(metric('morning-preview').textContent).toContain('已试运行 2');
  expect(metric('morning-enable').disabled).toBe(true);
  await click(metric('morning-text'));
  await click(metric('morning-load'));
  await click(metric('morning-enable'));
  expect(deskRequests().find(r => r.op==='morning_enable')).toMatchObject({itemId:'brief-1',confirm:true,fingerprint:'activation',schedule:{voice:false}});
  expect(metric('goal-brief').textContent).toContain('核对原晨报');
  expect(deskRequests().at(-1)).toMatchObject({op:'morning_read',itemId:'brief-1'});
  expect(sent).toBe(false);
  await click(metric('morning-send'));
  expect(sent).toBe(false);
  await click(metric('morning-confirm-send'));
  expect(deskRequests().at(-1)).toMatchObject({op:'morning_send',planId:'plan-1',confirm:true,fingerprint:'send'});
  expect(metric('morning-receipt').textContent).toContain('待核对原回执');
  await click(metric('morning-refresh'));
  await switchLanguage('en');
  expect(metric('morning-receipt').textContent).toContain('Receipt uncertain');
  expect(deskRequests().filter(r => r.op === 'morning_send')).toHaveLength(1);
});
const deskButton = (parent, label) => [...parent.querySelectorAll('button')].find(node => node.textContent === label);
const desktopEvent = { id: 'event', title: '产品讨论', kind: 'event', date: '2026-11-02', time: '14:00', end: '14:30', target: 'feishu' };

const eventCopy = {
  zh: { title: '确认同步日程', details: [desktopEvent.title, '不邀请其他人。'] },
  en: { title: 'Sync this event?', details: [desktopEvent.title, 'No guests.'] },
};
it('切换语言只使用原预览和回执的双语快照，确认在途也不发请求或重放写入', async () => {
  const desktop = { ...valueFor('desktop'), revision: 3, items: [desktopEvent] };
  const confirmed = Promise.withResolvers();
  const messages = { zh: '等待平台回执。', en: 'Waiting for the platform receipt.' };
  await showDesktop(desktop, async ({ op, locale, requestId }) => {
    if (op === 'preview') return { ok: true, value: { state: desktop, preview: {
      ...eventCopy[locale], copy: eventCopy, requestId, fingerprint: 'original' } } };
    if (op === 'confirm') {
      await confirmed.promise;
      desktop.revision++;
      desktop.items = [{ ...desktopEvent, workId: 'w' }];
    }
    return { ok: true, value: { state: desktop, receipt: { status: 'processing', workId: 'w', delivery: 'pending',
      message: messages[locale], messages } } };
  });
  await click(deskButton(metric('desktop-item-event'), '预览同步'));
  expect(deskResponse().textContent).toContain('确认同步日程产品讨论不邀请其他人。');
  expect(metric('desktop-item-event').textContent).toContain('2026年11月2日');
  const { requestId } = deskRequests()[0];
  await switchLanguage('en');
  expect(deskResponse().textContent).toContain('Sync this event?产品讨论No guests.');
  expect(metric('desktop-item-event').textContent).toContain('November 2, 2026');
  expect(metric('desktop-status').textContent).toContain('November 1, 2026');
  await click(deskButton(deskResponse(), 'Confirm'));
  await switchLanguage('zh');
  expect(deskResponse()).toBeNull();
  await act(async () => confirmed.resolve());
  expect(deskResponse().textContent).toContain('等待平台回执。待投递');
  await switchLanguage('en');
  expect(deskResponse().textContent).toContain('Waiting for the platform receipt.Delivery pending');
  const base = { workspaceBinding: binding, id: desktopEvent.id, requestId, expectedRevision: 3 };
  expect(deskRequests()).toEqual([
    { ...base, op: 'preview', locale: 'zh' },
    { ...base, op: 'confirm', locale: 'en', confirm: true, fingerprint: 'original' },
  ]);
});

it('在途预览按最新语言呈现，修订变化后切换语言也不能沿用旧确认', async () => {
  const desktop = { ...valueFor('desktop'), items: [desktopEvent] };
  const first = Promise.withResolvers();
  await showDesktop(desktop, async ({ requestId, locale }) => {
    await first.promise;
    return { ok: true, value: { state: { ...desktop }, preview: { ...eventCopy[locale], copy: eventCopy,
      requestId, fingerprint: 'original' } } };
  });
  await click(deskButton(metric('desktop-item-event'), '预览同步'));
  await switchLanguage('en');
  await act(async () => first.resolve());
  expect(deskResponse().textContent).toContain('Sync this event?产品讨论No guests.');
  expect(deskButton(deskResponse(), 'Confirm').disabled).toBe(false);
  desktop.revision++;
  await click(metric('desktop-refresh'));
  await switchLanguage('zh');
  expect(deskResponse().textContent).toContain('确认同步日程产品讨论不邀请其他人。');
  expect(deskButton(deskResponse(), '确认办理').disabled).toBe(true);
  await click(deskButton(deskResponse(), '暂不办理'));
  await switchLanguage('en');
  expect(deskResponse()).toBeNull();
  expect(deskRequests().map(row => row.op)).toEqual(['preview']);
});

it('旧响应缺少双语快照时保留预览和回执原文，切换语言不重新核验', async () => {
  const desktop = { ...valueFor('desktop'), items: [desktopEvent, { ...desktopEvent, id: 'bound', workId: 'work' }] };
  await showDesktop(desktop, async ({ requestId, op }) => ({ ok: true, value: { state: desktop, ...(op === 'preview'
    ? { preview: { requestId, ...eventCopy.zh, fingerprint: 'original' } }
    : { receipt: { message: 'Original receipt', status: 'processing', workId: 'work' } }) } }));
  await click(deskButton(container, '预览同步'));
  await switchLanguage('en');
  expect(deskResponse().textContent).toContain('确认同步日程产品讨论不邀请其他人。');
  await click(deskButton(container, 'Check receipt'));
  await switchLanguage('zh');
  expect(deskResponse().textContent).toContain('Original receipt');
  expect(deskRequests().map(row => row.op)).toEqual(['preview', 'inspect']);
});

it('错误跟随宿主语言，技术详情仅显示未知原文或明确脱敏的诊断，阻塞的晨报也可查看', async () => {
  const desktop = { ...valueFor('desktop'), items: [{ id: 'brief', title: '晨报', kind: 'brief', target: 'feishu' }] };
  const known = { zh: '请核对晨报计划。', en: 'Check the brief schedule.' };
  const copy = { zh: { title: '晨报预览', details: [] }, en: { title: 'Preview brief', details: [] } };
  const diagnostic = 'adapter [redacted]';
  const errors = [
    { message: known.zh, evidence: { desktopMessage: known, unrelated: 'never render' } },
    { message: '新类型报错 785', evidence: { unrelated: 'never render' } },
    { message: 'Check connections.', evidence: { desktopDiagnostic: diagnostic, unrelated: 'never render' } },
  ];
  await showDesktop(desktop, async ({ requestId, locale }) => errors.length ? { ok: false, error: errors.shift() } :
    { ok: true, value: { state: desktop, preview: { requestId, ...copy[locale], copy, blocked: true, fingerprint: '', diagnostic } } });
  const alert = () => container.querySelector('.pa24-desk-tip[role=alert]');
  const briefLabel = () => container.querySelector('.pa24-desk-agenda button').textContent;
  expect(briefLabel()).toBe('工作晨报');
  await click(deskButton(metric('desktop-item-brief'), '预览晨报'));
  expect(alert().textContent).toContain(known.zh);
  await switchLanguage('en');
  expect(briefLabel()).toBe('Morning brief');
  expect(alert().textContent).toContain(known.en);
  expect(alert().querySelector('details')).toBeNull();
  await click(deskButton(metric('desktop-item-brief'), 'Preview brief'));
  expect(alert().textContent).toContain('The operation could not be completed');
  expect(alert().querySelector('details pre').textContent).toBe('新类型报错 785');
  expect(alert().textContent).not.toContain('never render');
  await switchLanguage('zh');
  expect(alert().textContent).toContain('新类型报错 785');
  await switchLanguage('en');
  await click(deskButton(metric('desktop-item-brief'), 'Preview brief'));
  expect(alert().querySelector('details pre').textContent).toBe(diagnostic);
  expect(alert().textContent).not.toContain('never render');
  await click(deskButton(metric('desktop-item-brief'), 'Preview brief'));
  expect(deskResponse().querySelector('details pre').textContent).toBe(diagnostic);
  await switchLanguage('zh');
  expect(deskResponse().textContent).toContain('晨报预览技术详情');
  expect(deskResponse().querySelector('.pa24-primary')).toBeNull();
  expect(deskRequests().map(row => row.op)).toEqual(['preview', 'preview', 'preview', 'preview']);
});

const calendarTarget = { id: 'cal-b', name: '项目日历', domain: 'calendar', platform: 'feishu' };
const todoTarget = { id: 'tasks', name: '项目清单', domain: 'todo', platform: 'feishu' };
const otherTarget = { ...calendarTarget, id: 'cal-a', name: '个人日历' };
const wecomTarget = { ...calendarTarget, id: 'wecom-a', name: '销售日历', platform: 'wecom' };
const originalItems = [{ ...desktopEvent, target: undefined, sourceId: 'm1' },
  { id: 'todo', title: '跟进', kind: 'todo', sourceId: 'd-note' }];
const forFeishu = [{ ...desktopEvent, destinationId: 'cal-b', sourceId: 'm1' }, { ...originalItems[1], target: 'feishu' }];
const note = { id: 'd-note', kind: 'note', title: '客户记录' };

it('多项撤销和重做逐项区分未同步、待确认的目标与已受理项，不把本地变更显示为已同步', async () => {
  const step = { id: 'batch', before: originalItems, after: forFeishu, locked: ['locked'], needConfirm: true };
  const desktop = { ...valueFor('desktop'), undo: step, destinations: [otherTarget, calendarTarget, todoTarget, wecomTarget],
    items: [...forFeishu, note, { ...desktopEvent, id: 'locked', title: '已提交', workId: 'work', target: 'wecom' }] };
  await showDesktop(desktop);
  await click(metric('desktop-undo'));
  const lines = () => [...metric('desktop-reversal').querySelectorAll('p')].map(p => p.textContent);
  expect(lines()[0]).toMatch(/产品讨论.*2026年11月2日.*飞书 · 项目日历.*待确认同步 → .*本地草稿 · 未同步/);
  expect(metric('desktop-reversal').querySelector('p span').title).toContain('cal-b');
  expect(lines()[1]).toMatch(/来自笔记「客户记录」.*飞书 · 项目清单.*待确认同步 → .*本地草稿 · 未同步/);
  expect(lines()[2]).toContain('企业微信 · 已受理，保留原回执');
  expect(metric('desktop-reversal').textContent).not.toMatch(/已同步|个人日历|销售日历/);
  await click(deskButton(metric('desktop-reversal'), '取消'));
  desktop.undo = null;
  desktop.redo = step;
  desktop.items = [...originalItems, note, desktop.items.at(-1)];
  await click(metric('desktop-refresh'));
  await click(metric('desktop-redo'));
  await switchLanguage('en');
  expect(lines()[0]).toMatch(/November 2, 2026.*Not synced → .*Feishu · 项目日历.*Pending confirmation/);
  expect(lines()[1]).toMatch(/From note “客户记录”.*Not synced → .*Feishu · 项目清单.*Pending confirmation/);
  expect(lines()[2]).toContain('WeCom · Accepted, receipt retained');
  expect(deskRequests()).toEqual([]);
});

it('澄清展示原来源、原目标与拟修改目标，已失效和待选择的目标不套用别的日历', async () => {
  const previous = { ...desktopEvent, sourceId: 'm2', target: 'wecom', destinationId: 'wecom-a' };
  const missing = { ...desktopEvent, id: 'other', sourceId: 'm3', destinationId: 'removed' };
  const desktop = { ...valueFor('desktop'), destinations: [calendarTarget, otherTarget, wecomTarget], items: [previous, missing],
    choice: { id: 'pending', options: [
      { before: previous, after: { ...previous, target: 'feishu', destinationId: undefined } },
      { before: missing, after: { ...missing, time: '16:00', end: '16:30' } },
    ] } };
  await showDesktop(desktop);
  expect(metric('desk-option-1').textContent).toMatch(/本地交办.*企业微信 · 销售日历.* → .*飞书 · 待核对目标日历/);
  expect(metric('desk-option-1').querySelector('span').title).toBe('m2 · wecom-a');
  expect(metric('desk-option-2').textContent).toMatch(/removed（需重新核对）.*待确认同步.*14:00–14:30.* → .*16:00–16:30/);
  expect(metric('desktop-choice').textContent).not.toMatch(/已同步|个人日历|项目日历|2026-11-02/);
  await switchLanguage('en');
  expect(metric('desk-option-1').textContent).toMatch(/Local request.*November 2, 2026.*WeCom · 销售日历.* → .*Feishu · Check target calendar/);
  expect(metric('desk-option-2').textContent).toContain('removed (check again)');
  expect(deskRequests()).toEqual([]);
});

it('接入进度先匹配唯一可写目标，再核实同来源的新建证据，缺少、过期或不确定都保留待核实', async () => {
  const checkedAt = new Date().toISOString(), verified = { checkedAt, state: 'verified' };
  const target = { ...calendarTarget, ...verified, create: 'allowed' };
  const app = { workspaceBinding: binding, configVersion: 'v1', readAt: checkedAt,
    connectors: { feishu: 'official', wecom: 'missing' }, docs: {}, minutes: {}, schedules: [],
    proofs: { 'feishu.identity': verified, 'feishu.application': verified },
    sources: [{ ...otherTarget, ...verified, create: 'denied' }, target] };
  const desktop = { ...valueFor('desktop'), items: [desktopEvent], destinations: [wecomTarget, todoTarget, calendarTarget] };
  const progress = () => metric('connection-progress-feishu').textContent;
  await showDesktop(desktop, undefined, app);
  expect(progress()).toContain('本人和应用已核验');
  for (const [destinations, proof, destinationId] of [
    [[], target], [[calendarTarget], null], [[calendarTarget], { ...target, state: 'stale' }],
    [[calendarTarget], { ...target, create: 'unknown' }], [[calendarTarget], { ...target, create: 'attemptable' }],
    [[calendarTarget], { ...target, domain: 'todo' }], [[calendarTarget], { ...target, platform: 'wecom' }],
    [[calendarTarget, otherTarget], target], [[calendarTarget], target, 'removed'],
  ]) {
    desktop.destinations = destinations;
    desktop.items = [{ ...desktopEvent, destinationId }];
    app.sources = proof ? [proof] : [];
    await click(metric('desktop-refresh'));
    expect(progress()).toContain('写入待核实');
  }
  desktop.destinations = [otherTarget, calendarTarget];
  desktop.items = [forFeishu[0]];
  await click(metric('desktop-refresh'));
  expect(progress()).toContain('本人和应用已核验');
  expect(deskRequests()).toEqual([]);
});

const inspectInstall = async () => {
  expect(metric('install-sample').textContent).toContain('示例');
  expect(container.querySelector('.pa24-primary') === metric('install-open')).toBe(true);
  await click(metric('install-open'));
  await click(metric('install-continue'));
};
it('新空间需要本人确认，返回及轮询均不写入，成功后直接到交办，例句只填入', async () => {
  let saved = firstStart;
  const create = vi.fn(() => (saved = readySnapshot()));
  setupReads(() => saved, create);
  await act(async () => poll());
  await inspectInstall();
  expect(quick('create').disabled).toBe(false);
  expect(quick('start').textContent).toMatch(/private\/instance.*SQLite/);
  await click(quick('back'));
  await inspectInstall();
  await act(async () => poll());
  expect(create).not.toHaveBeenCalled();
  await click(quick('create'));
  expect(create).toHaveBeenCalledTimes(1); expect(create).toHaveBeenCalledWith({ type: 'workspace.start', setupToken: 'first-confirmation' });
  expect(metric('desktop-send').textContent).toContain('交给24私助');
  expect(metric('desktop-status').textContent).toContain('SQLite');
  expect(metric('desktop-chat')).toBeTruthy();
  expect(metric('desktop-morning').textContent).toContain('定时运行需要你确认');
  expect(metric('desktop-compose').value).toMatch(/飞书、企业微信和个人微信/);
  for (const i of [0,1,2,3]) {
    const example = metric('desktop-example-' + i);
    await click(example);
    expect(metric('desktop-compose').value).toBe(example.title);
    expect(win.document.activeElement === metric('desktop-compose')).toBe(true);
  }
  expect(deskRequests()).toEqual([]);
  expect(quick('start')).toBeNull();
  await click(metric('desktop-manual'));
  await click(quick('open'));
  await click(quick('goal-note'));
  expect(quick('chat')).toBeTruthy();
  expect(quick('create')).toBeNull();
  expect(requests.filter(r => r.endpoint === 'action').map(r => r.payload.type)).toEqual(['workspace.start']);
  binding = 'other';
  saved = readySnapshot();
  await act(async () => poll());
  expect(quick('result')).toBeNull();
});
it('恢复失败和不可用不能新建，过期确认回到选择目标', async () => {
  let saved = firstStart;
  setupReads(() => saved, vi.fn());
  await act(async () => poll());
  await inspectInstall();
  expect(quick('create')).toBeTruthy();
  saved = { ...firstStart, setupToken: 'different' };
  await act(async () => poll());
  expect(quick('create')).toBeNull();
  for (const setupState of ['recovery', 'unavailable']) {
    saved = { ...firstStart, setupState };
    await act(async () => poll());
    expect(quick('start')).toBeNull();
    expect(quick('create')).toBeNull();
    expect(container.textContent).toContain(setupState === 'recovery' ? '恢复' : '暂不可用');
  }
});
it('保存失败时保留选择，断线禁止提交，用户可以返回重选', async () => {
  const create = vi.fn(() => { throw Error('not saved'); });
  setupReads(() => firstStart, create);
  await act(async () => poll());
  await inspectInstall();
  await click(quick('create'));
  expect(container.querySelector('[role="alert"]')).toBeTruthy();
  expect(quick('create')).toBeTruthy();
  vi.mocked(fetch).mockRejectedValueOnce(Error('offline'));
  await act(async () => poll());
  expect(quick('create').disabled).toBe(true);
  await act(async () => poll());
  await click(quick('back'));
  expect(metric('install-open')).toBeTruthy();
  expect(create).toHaveBeenCalledTimes(1);
});

it('回执丢失后读取实际绑定，回到当前首页，不重放创建也不沿用旧目标', async () => {
  let saved = firstStart;
  const create = vi.fn(() => { saved = readySnapshot(); throw Error('lost reply'); });
  setupReads(() => saved, create);
  await act(async () => poll());
  await inspectInstall();
  await click(quick('create'));
  expect(quick('start')).toBeNull();
  await click(metric('desktop-manual'));
  expect(quick('open')).toBeTruthy();
  expect(container.textContent).not.toContain('lost reply');
  await act(async () => poll());
  expect(create).toHaveBeenCalledTimes(1);
});

it('复制示例不发送，剪贴板不可用时提示手动复制', async () => {
  setupReads(readySnapshot, vi.fn());
  await act(async () => poll());
  await click(metric('desktop-manual'));
  await click(quick('open'));
  await click(quick('goal-day'));
  const write = vi.spyOn(win.navigator.clipboard, 'writeText').mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('denied'));
  await click(quick('copy'));
  expect(write).toHaveBeenCalledWith(quick('result').querySelector('.pa24-quick-draft').textContent);
  expect(quick('result').textContent).toContain('已复制');
  await click(quick('copy'));
  expect(quick('result').textContent).toContain('手动复制');
  expect(requests.filter(request => request.endpoint === 'action')).toHaveLength(0);
});

it('服务暂不可用时打开健康报告，不触发主动平台检查', async () => {
  setupReads(() => ({ ...firstStart, setupState: 'unavailable' }), vi.fn());
  await act(async () => poll());
  await click(container.querySelector('[data-testid=home-overview] button'));
  expect(container.querySelector('#pa24-tab-ops').getAttribute('aria-selected')).toBe('true');
  expect(container.querySelector('#pa24-content').textContent).toContain('全应用健康检查');
  expect(requests.filter(r => r.endpoint === 'action')).toHaveLength(0);
});

it('在另一个窗口完成绑定后，已有文件夹选择失效，不能用旧选择改绑', async () => {
  const availableWorkspaces = [{ id: 'old', path: '/old', title: '原工作区' }];
  let saved = firstStart;
  setupReads(() => ({ ...saved, availableWorkspaces }), vi.fn());
  await act(async () => poll());
  await click(quick('existing'));
  const select = () => container.querySelector('#pa24-content select');
  await act(async () => {
    select().value = '/old';
    select().dispatchEvent(new win.Event('change', { bubbles: true }));
  });
  expect(select().value).toBe('/old');
  saved = readySnapshot();
  await act(async () => poll());
  expect(metric('desktop-send')).toBeTruthy();
  expect(metric('install-bind')).toBeNull();
  await click(metric('desktop-manual'));
  await click(manualLink('workspace'));
  expect(select().value).toBe('');
  expect(metric('install-bind').disabled).toBe(true);
  expect(requests.filter(r => r.endpoint === 'action')).toHaveLength(0);
});

it('企微服务卡在切换语言后保留待办续期地址，日程给出本人手动授权路径', async () => {
  const url = 'https://work.weixin.qq.com/ai/aiHelper/authorizationList?from=chat&type=5';
  const services = [
    { id: 'calendar', state: 'unauthorized', message: '「日程」尚未授权（850002）',
      helpMessage: '请本人打开企业微信「工作台 → 智能机器人 → 对应机器人 → 授权管理」，授权「日程」后重新检查。' },
    { id: 'todo', state: 'expired', renewal: url, message: '当前机器人「待办」使用权限已过期（850003）',
      helpMessage: `请在企业微信内[点击这里](${url})授权「待办」。` },
  ];
  setupReads(() => ({ ...snapshot(), wecom: { checkedAt: '2026-11-01T01:30:00Z',
    cli: { state: 'ok', message: 'wecom-cli 1.3.4' }, identity: { state: 'ok', message: 'OK' },
    services, nextSteps: services.map(row => row.helpMessage) } }), vi.fn());
  await act(async () => poll());
  await click(container.querySelector('#pa24-tab-setup'));
  await click(container.querySelector('[aria-label="接入详情：企业微信"]'));
  const card = name => [...container.querySelectorAll('.pa24-resource')].find(node => node.querySelector('h3')?.textContent === name);
  expect(card('日程').textContent).toContain('授权管理');
  expect(card('日程').querySelector('input')).toBeNull();
  expect(card('待办').querySelector('input').value).toBe(url);
  expect(card('待办').textContent).toContain('勿转发');
  language = 'en'; localeSnapshot = { active: 'en', locales: [], revision: 1 };
  await act(async () => localeListener());
  expect(card('Calendar').textContent).toContain('Manage permissions');
  expect(card('Calendar').querySelector('input')).toBeNull();
  expect(card('Todo').querySelector('input').value).toBe(url);
  expect(card('Todo').textContent).toContain('850003');
  for (const name of ['Calendar', 'Todo']) {
    expect(card(name).textContent).toContain('ask the creator');
    expect(card(name).textContent).not.toMatch(/点击这里|授权管理|The operation could not be completed/);
  }
  expect(requests.filter(r => r.endpoint === 'action')).toHaveLength(0);
});

it('应用卡区分账号未连接和单项授权失败，身份未核验不提供服务链接', async () => {
  const base = { workspaceBinding: binding, configVersion: 'v1' };
  const saved = snapshot();
  saved.workspace.configVersion = base.configVersion;
  let verified = false, outcome = 'connectorUnavailable';
  const next = fetch.getMockImplementation();
  fetch.mockImplementation(async (...args) => {
    const { endpoint, payload } = JSON.parse(args[1].body);
    const value = endpoint === 'snapshot' ? saved : endpoint === 'applications'
      ? { ...base, proofs: {}, connectors: { wecom: 'official' }, sources: [], docs: {}, minutes: {} }
      : payload?.type === 'application.check' ? { ...base, scope: payload.scope, state: outcome, identityVerified: verified } : null;
    return value ? { ok: true, json: async () => ({ ok: true, value }) } : next(...args);
  });
  await refresh();
  await click(metric('home-apps'));
  await click(metric('app-pick-wecom'));
  await click(container.querySelector('[data-testid="app-check-wecom.todo"]'));
  expect(metric('app-receipt').textContent).toContain('安装或修复官方企业微信插件');
  expect(metric('app-receipt').textContent).not.toMatch(/扫码|授权管理/);
  outcome = 'unauthorized';
  await click(container.querySelector('[data-testid="app-check-wecom.todo"]'));
  expect(metric('app-receipt').textContent).toContain('扫码');
  expect(metric('app-receipt').textContent).not.toContain('授权管理');
  expect(metric('app-receipt').querySelector('input')).toBeNull();
  verified = true;
  await click(container.querySelector('[data-testid="app-check-wecom.todo"]'));
  expect(metric('app-receipt').textContent).toContain('授权管理');
  expect(metric('app-receipt').textContent).toContain('联系创建者处理「待办」');
  expect(metric('app-receipt').textContent).not.toContain('扫码');
});

it('重启后切换语言，证据和修复页保留单项续期步骤，过期记录不再展示历史链接', async () => {
  setupReads(snapshot, vi.fn());
  const next = fetch.getMockImplementation();
  const row = { scope: 'wecom.todo', configVersion: 'v1', checkedAt: new Date().toISOString(), state: 'fault',
    detail: { result: 'expired', identityVerified: true }, message: '旧诊断', impact: '旧影响', coverage: '旧记录',
    nextSteps: ['https://work.weixin.qq.com/auth?service=tasks&bot=OLD'] };
  const evidence = [row, { ...row, scope: 'wecom.calendar', state: 'stale' },
    { ...row, scope: 'wecom.identity', detail: { result: 'connectorUnavailable', identityVerified: false } }];
  fetch.mockImplementation(async (...args) => JSON.parse(args[1].body).endpoint === 'health.snapshot'
    ? { ok: true, json: async () => ({ ok: true, value: { configVersion: 'v1', evidence, tests: [] } }) } : next(...args));
  await act(async () => poll());
  await click(container.querySelector('#pa24-tab-setup'));
  await click(container.querySelector('[aria-label="接入详情：企业微信"]'));
  const saved = () => [...container.querySelectorAll('.pa24-health .pa24-resource')];
  expect(saved()[0].textContent).toContain('联系创建者处理「待办」');
  language = 'en'; localeSnapshot = { active: 'en', locales: [], revision: 1 };
  await act(async () => localeListener());
  const [todo, stale, identity] = saved();
  expect(todo.textContent).toContain('850003');
  expect(todo.textContent).toContain('Manage permissions');
  expect(stale.textContent).toContain('Check again');
  expect(stale.textContent).not.toContain('Manage permissions');
  expect(identity.textContent).toContain('Install or repair');
  expect(identity.textContent).not.toContain('scan the code');
  await click(todo.querySelector('button'));
  const repair = container.querySelector('[aria-label="Repair context"]');
  for (const item of [todo, repair]) {
    expect(item.textContent).toContain('ask the creator to authorize Todo');
    expect(item.textContent).not.toMatch(/OLD|旧|The operation could not be completed/);
    expect(item.querySelector('input')).toBeNull();
  }
  expect(requests.filter(r => r.endpoint === 'action')).toHaveLength(0);
});

it.each([true, false])('全量报告英文版独立呈现飞书和企微的连接建议或成功结果 %s', async healthy => {
  const state = healthy ? 'ok' : 'error';
  setupReads(() => ({ ...firstStart, setupState: 'unavailable',
    diagnostics: { cli: { state: 'ok' }, source: { state: 'ok' }, auth: { state }, resources: [],
      nextSteps: [healthy ? '接入检查全部通过：重启宿主' : '飞书插件尚未登录账号：请本人关联应用'] },
    wecom: { cli: { state: 'ok' }, identity: { state }, services: [{ id: 'todo', state }], nextSteps: ['人工文案可能改变'] } }), vi.fn());
  await act(async () => poll());
  await click(container.querySelector('[data-testid=home-overview] button'));
  language = 'en'; localeSnapshot = { active: 'en', locales: [], revision: 1 };
  await act(async () => localeListener());
  const steps = [...container.querySelectorAll('summary')].find(node => node.textContent === 'Next steps').parentNode.textContent;
  expect(steps).toContain(healthy ? 'Feishu checks passed' : 'link the Feishu app');
  expect(steps).toContain(healthy ? 'Read-only checks passed' : 'scan the code');
  expect(steps).not.toMatch(/人工文案|The operation could not be completed/);
});

it.each([
  ['wecom.push', 'no_activity', '尚无合格活动证据；无活动不等于故障。', '明确触发发送测试，或查看正常业务投递回执。', 'does not indicate a fault', 'delivery receipt'],
  ['feishu', 'verified', '飞书只读检查完成；不包含真实消息、审核回调或资源写入。', '接入检查全部通过：重启宿主', 'read-only checks finished', 'Feishu checks passed'],
  ['feishu.identity', 'verified', '登录用户令牌有效，身份与主人一致', '接入检查全部通过：重启宿主', 'account matches the owner', 'Feishu checks passed'],
  ['feishu.resource:folder', 'unverified', '未配置', '文档目录（folderToken）未配置：请在「飞书接入」按名称选择并确认保存。', 'Not configured', 'select the document folder by name'],
  ['wecom.calendar', 'fault', '检查超时', '复查', 'timed out', 'Verify the current account'],
  ['wecom.identity', 'fault', '原身份核对失败', '复查', 'did not pass', 'Verify the current account'],
  ['wecom.identity', 'fault', '全量身份未核验', '复查', 'has not been verified', 'If disconnected', 'error'],
])('证据和修复依据在切换语言后保留真实状态与下一步 %s', async (scope, state, message, step, result, action, reason) => {
  setupReads(snapshot, vi.fn());
  const next = fetch.getMockImplementation();
  const evidence = [{ scope, configVersion: 'v1', checkedAt: new Date().toISOString(), state,
    detail: { result: reason || (scope === 'wecom.calendar' ? 'timeout' : state) }, message, coverage: '检查范围',
    impact: '只证明这次事件覆盖的链路，不证明所有能力。', nextSteps: [step] }];
  fetch.mockImplementation(async (...args) => JSON.parse(args[1].body).endpoint === 'health.snapshot'
    ? { ok: true, json: async () => ({ ok: true, value: { configVersion: 'v1', evidence, tests: [] } }) } : next(...args));
  await act(async () => poll());
  await click(container.querySelector('#pa24-tab-setup'));
  const app = scope.startsWith('wecom') ? '企业微信' : '飞书';
  await click(container.querySelector('[aria-label="接入详情：' + app + '"]'));
  const row = container.querySelector('.pa24-health .pa24-resource');
  if (scope === 'wecom.calendar') expect(row.textContent).toContain('超时');
  language = 'en'; localeSnapshot = { active: 'en', locales: [], revision: 1 };
  await act(async () => localeListener());
  await click(row.querySelector('button'));
  for (const node of [row, container.querySelector('[aria-label="Repair context"]')]) {
    expect(node.textContent).toContain(result);
    expect(node.textContent).toContain(action);
    if (reason !== 'error') expect(node.textContent).not.toContain('scan the code');
    expect(node.textContent).not.toMatch(/The operation could not be completed|[\u3400-\u9fff]/);
  }
  expect(requests.filter(r => r.endpoint === 'action')).toHaveLength(0);
});

it('切换语言和证据过期均保留来源原名，名称中的错误关键词不触发错误翻译', async () => {
  setupReads(snapshot, vi.fn());
  const next = fetch.getMockImplementation();
  const names = ['项目未授权', 'Team A', '杭州团队', '项目未授权 · 归档'];
  const evidence = names.map((name, i) => ({ scope: 'source:source-' + i, checkedAt: new Date().toISOString(),
    state: i < 2 ? 'verified' : 'stale', configVersion: 'v1', message: '检查结束', impact: '单一来源', nextSteps: [],
    coverage: 'calendar · feishu · ' + name + '；读/写授权逐项证据，不创建对象' }));
  fetch.mockImplementation(async (...args) => {
    const { endpoint } = JSON.parse(args[1].body);
    const value = endpoint === 'health.snapshot' ? { configVersion: 'v1', evidence, tests: [] }
      : endpoint === 'sources' ? { entries: names.map((name, i) => ({ id: 'source-' + i, platform: 'feishu', name: '新名称' })) } : null;
    return value ? { ok: true, json: async () => ({ ok: true, value }) } : next(...args);
  });
  await act(async () => poll());
  await click(container.querySelector('#pa24-tab-setup'));
  await click(container.querySelector('[aria-label="接入详情：飞书"]'));
  const texts = () => [...container.querySelectorAll('.pa24-health .pa24-resource')].map(row => row.textContent);
  expect(texts()).toHaveLength(names.length);
  names.forEach((name, i) => expect(texts()[i]).toContain('calendar · feishu · ' + name + '；读/写授权'));
  language = 'en'; localeSnapshot = { active: 'en', locales: [], revision: 1 };
  await act(async () => localeListener());
  names.forEach((name, i) => {
    expect(texts()[i]).toContain('calendar · feishu · ' + name + ' · Read and write');
    expect(texts()[i]).not.toMatch(/Permission denied|新名称|读\/写授权/);
  });
  expect(requests.filter(r => r.endpoint === 'action')).toHaveLength(0);
});

const meeting = (patch = {}) => ({
  meetingId: 'meeting-1', revision: 3, projectId: 'p1', name: '星桥', goal: '展陈',
  action: 'calendar_create', summary: '样稿讨论', start: '2026-11-02T07:00:00Z', end: '2026-11-02T08:00:00Z',
  timeZone: zone, calendarName: '展陈日历', platform: 'feishu', state: 'pending', delivery: 'none',
  accepted: false, verified: false, confirmationId: 'opaque-evidence',
  review: { latest: [{ title: '星桥纪要', discussedAt: '2026-10-30T09:00:00Z', noteId: 'n1', version: 2, meeting: { title: '样稿评审' },
    participants: [{ text: '阿禾', context: '展陈的【阿禾】' }], commitments: [{ text: '我来交样稿' }] }],
    tasks: { tasks: [{ summary: '核对场地', status: 'open', checkedAt: '2026-10-31T04:00:00Z' },
      { summary: '完成会场签到', status: 'completed', checkedAt: '2026-10-31T04:00:00Z' }], missing: [] } },
  ...patch,
});
const meetingResponse = value => ({ ok: true, json: async () => ({ ok: true, value }) });
const meetings = (read, change) => {
  const next = fetch.getMockImplementation();
  fetch.mockImplementation(async (...args) => {
    const request = JSON.parse(args[1].body);
    if (request.endpoint !== 'project.meetings' && request.payload.type !== 'project.meeting') return next(...args);
    requests.push(request);
    return request.endpoint === 'project.meetings' ? read(request.payload) : change(request.payload);
  });
};

it('项目讨论只读打开、按原会议整理约定和未完成待办，引用改期的草稿随语言和版本更新', async () => {
  expect(metric('project-meetings').dataset.state).toBe('empty');
  await click(metric('meeting-start'));
  expect(metric('meeting-draft').value).toBe('安排明天下午的项目讨论，整理上次会议的未完成事项');
  let item = meeting();
  meetings(() => meetingResponse({ workspaceBinding: binding, items: [item] }));
  await click(metric('meeting-refresh'));
  expect(lastRequest('project.meetings').payload).toEqual({ workspaceBinding: 'binding-a' });
  const card = () => metric('meeting-card');
  for (const text of ['待确认', '星桥', '展陈日历', '样稿评审', '星桥纪要', '第 2 版', '展陈的【阿禾】', '我来交样稿', '核对场地'])
    expect(card().textContent).toContain(text);
  for (const text of ['opaque-evidence', '完成会场签到']) expect(card().textContent).not.toContain(text);
  await click(metric('meeting-change'));
  expect(win.document.activeElement).toBe(metric('meeting-draft'));
  expect(metric('meeting-draft').value).toContain('meeting-1（版本 3）');
  language = 'en'; localeSnapshot = { active: 'en', locales: [], revision: 1 }; await act(async () => localeListener());
  expect(metric('meeting-draft').value).toContain('revision 3');
  expect(card().textContent).toContain('Awaiting confirmation');
  expect(card().textContent).toContain('Nov 2');
  expect(card().textContent).toContain('我来交样稿');
  await act(async () => metric('meeting-draft').dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(win.document.activeElement).toBe(metric('meeting-change'));
  await click(metric('meeting-ask'));
  item = meeting({ state: 'completed', accepted: true, verified: true, delivery: 'failed', workId: 'w-original', revision: 4 });
  await act(async () => meetingPoll());
  expect(metric('meeting-draft')).toBeNull();
  expect(metric('meeting-confirm')).toBeNull();
  expect(card().textContent).toContain('Notification not delivered');
  expect(card().textContent).toContain('Verified by reading back');
  await click(metric('meeting-cancel'));
  expect(metric('meeting-draft').value).toContain('revision 4');
  expect(requests.filter(row => row.endpoint === 'action')).toEqual([]);
});

it('项目讨论的旧轮询不能覆盖确认结果，双击按当前修订只提交一次', async () => {
  const pending = Promise.withResolvers(), late = Promise.withResolvers();
  const initial = { workspaceBinding: binding, items: [meeting()] };
  meetings(() => meetingResponse(initial), () => pending.promise);
  await click(metric('meeting-refresh'));
  meetings(() => late.promise, () => pending.promise);
  await act(async () => { void meetingPoll(); });
  const confirm = metric('meeting-confirm');
  await act(async () => { confirm.click(); confirm.click(); });
  expect(confirm.disabled).toBe(true);
  expect(requests.filter(row => row.endpoint === 'action').map(row => row.payload)).toEqual([{
    type: 'project.meeting', action: 'confirm', meetingId: 'meeting-1', confirmationId: 'opaque-evidence',
    workspaceBinding: 'binding-a', expectedRevision: 3,
  }]);
  await act(async () => pending.resolve(meetingResponse(meeting({ workspaceBinding: binding, state: 'working', workId: 'w-original' }))));
  await act(async () => late.resolve(meetingResponse(initial)));
  expect(metric('project-meetings').dataset.state).toBe('working');
  expect(metric('meeting-confirm')).toBeNull();
  await click(metric('meeting-history'));
  expect(lastRequest('runs').payload).toMatchObject({ kind: 'work', workId: 'w-original', range: 'all' });
  expect(lastRequest('work.inspect').payload).toMatchObject({ workId: 'w-original' });
});

it('项目讨论读取中、失败、切换工作区和撤权时不保留可确认的旧预览或受限内容', async () => {
  const late = Promise.withResolvers();
  meetings(() => late.promise);
  await click(metric('meeting-refresh'));
  expect(metric('project-meetings').dataset.state).toBe('loading');
  binding = 'binding-b';
  let item = meeting({ state: 'blocked', reason: 'access', name: '培训', review: null, start: '', end: '', calendarName: '' });
  meetings(() => meetingResponse({ workspaceBinding: binding, items: [item] }),
    () => meetingResponse({ ...item, workspaceBinding: binding, state: 'dismissed', start: meeting().start, end: meeting().end }));
  await act(async () => poll());
  await act(async () => late.resolve(meetingResponse({ workspaceBinding: 'binding-a', items: [meeting()] })));
  const panel = () => metric('project-meetings');
  expect(panel().textContent).toContain('培训');
  expect(panel().textContent).not.toContain('星桥纪要');
  expect(metric('meeting-confirm')).toBeNull();
  expect(metric('meeting-access')).toBeTruthy();
  await click(metric('meeting-dismiss'));
  expect(lastRequest('action').payload).toMatchObject({ action: 'dismiss', expectedRevision: 3, workspaceBinding: 'binding-b' });
  item = meeting({ timeZone: 'nowhere' });
  await act(async () => meetingPoll());
  expect(panel().dataset.state).toBe('error');
  expect(metric('meeting-confirm')).toBeNull();
  item = meeting({ state: 'blocked', reason: 'expired' });
  await click(metric('meeting-refresh'));
  expect(panel().textContent).toContain('重新预览');
  expect(metric('meeting-confirm')).toBeNull();
  expect(metric('meeting-access')).toBeNull();
  expect(metric('meeting-change')).toBeTruthy();
});

it('项目讨论旧预览只回读新修订，不把旧操作自动重交', async () => {
  const first = meeting(), second = meeting({ meetingId: 'other', revision: 2, goal: '培训' });
  const fresh = meeting({ meetingId: 'other', revision: 3, confirmationId: 'new-preview', goal: '培训', summary: '变更后的安排' });
  meetings(() => meetingResponse({ workspaceBinding: binding, items: [first, second] }),
    () => meetingResponse({ workspaceBinding: binding, ...fresh }));
  await click(metric('meeting-refresh'));
  const choice = metric('meeting-select');
  choice.value = 'other';
  await act(async () => choice.dispatchEvent(new win.Event('change', { bubbles: true })));
  await click(metric('meeting-confirm'));
  expect(lastRequest('action').payload).toMatchObject({ meetingId: 'other', expectedRevision: 2, confirmationId: second.confirmationId });
  expect(metric('meeting-card').textContent).toContain('变更后的安排');
  expect(metric('project-meetings').textContent).toContain('旧操作未提交');
  expect(requests.filter(row => row.endpoint === 'action')).toHaveLength(1);
});

const emptyResponse = (endpoint, payload) => {
  const base = { workspaceBinding: binding };
  if (endpoint === 'snapshot') {
    const state = readySnapshot();
    state.workspace.configVersion = 'v1';
    state.workspace.sourceHash = 'source-v1';
    return state;
  }
  if (endpoint === 'home') return { ...valueFor('home', payload),
    review: { count: 0, counts: {}, items: [] }, plans: { ...base, total: 0, enabled: 0, paused: 0, blocked: 0, next: null },
    runs: { ...base, runs24: 0, failed24: 0, delivery_failed24: 0, delivery_unknown24: 0, waiting_work: 0, active_work: 0,
      failed_work: 0, unresolved: 0, unresolved_events: 0, empty: true, observedAt: new Date().toISOString() } };
  if (endpoint === 'workspace.evidence') return { ...base, state: 'applied', savedHash: 'source-v1', activeHash: 'source-v1',
    loadedAt: new Date().toISOString(), impacts: { work: 0, outbox: 0, reviews: 0, plans: 0 } };
  if (endpoint === 'health.snapshot') return { ...base, configVersion: 'v1', readAt: new Date().toISOString(), evidence: [], tests: [] };
  if (endpoint === 'weixin') return { ...base, binding: null, bindings: [], phase: 'unbound', loginPhase: 'idle', candidate: null, verified: false, inbox: [], deliveries: [] };
  if (endpoint === 'minutes') return { ...base, mounted: false, lastRead: null, tools: [] };
  if (endpoint === 'applications') return { ...base, configVersion: 'v1', connectorPackages: [], connectors: { feishu: 'missing', wecom: 'missing' },
    sources: [], docs: {}, minutes: {}, schedules: [], proofs: {} };
  if (endpoint === 'memory') return { ...base, revision: 0, total: 0, matched: 0, limit: 20, offset: 0, records: [], counts: { facts: 0, clues: 0, inactive: 0, recycled: 0, conflicts: 0, permanent: 0 } };
  if (endpoint === 'skills.catalog') return { ...base, entries: [], discovery: 'complete' };
  if (endpoint === 'plans' || endpoint === 'backups') return { ...base, rows: [], total: 0, limit: 20, offset: 0 };
  if (endpoint === 'budget') return { ...base, status: 'ok', currency: 'CNY', requests: 0, tokens: 0, estimatedCost: 0, unknownUsage: 0, unknownCost: 0, pending: 0,
    period: { from: '2026-10-01T00:00:00Z', to: '2026-11-01T00:00:00Z', timeZone: zone }, config: DEFAULT_CONFIG.budget, reasons: [], warnings: [], waiting: [], releases: [], records: [] };
  return valueFor(endpoint, payload);
};

it.each(manualPages)('手动页 $id 的加载、读取出错、权限不足、重试、空白或默认配置、离线与重连', async ({ id, title, endpoint, loading, initial, retry }) => {
  const pending = Promise.withResolvers();
  // Wiki reads the already rendered workspace snapshot. Delay its next read.
  const snapshotOnly = endpoint === 'snapshot';
  let mode = snapshotOnly ? 'ready' : 'pending';
  binding = 'empty-workspace';
  scenario = 'empty';
  const failure = '本地账本读取中断', denied = '权限不足，请联系工作区主人';
  vi.mocked(fetch).mockImplementation(async (_url, init) => {
    const request = JSON.parse(init.body);
    requests.push(request);
    if (request.endpoint === 'snapshot' && mode === 'offline') throw new TypeError('Failed to fetch');
    if (request.endpoint === endpoint) {
      if (mode === 'pending') await pending.promise;
      if (mode === 'error' || mode === 'denied') {
        const error = mode === 'error' ? { message: failure } : { message: denied, code: 'permission_denied' };
        return { ok: true, json: async () => ({ ok: false, error }) };
      }
    }
    return { ok: true, json: async () => ({ ok: true, value: emptyResponse(request.endpoint, request.payload) }) };
  });
  await act(async () => poll());
  await click(metric('desktop-manual'));
  await click(manualLink(id));
  const page = () => container.querySelector('#pa24-content').textContent;
  const alerts = () => [...container.querySelectorAll('[role=alert]')].map(row => row.textContent).join(' ');
  const retryRead = async () => {
    const before = requests.length;
    await click(retry ? [...container.querySelectorAll('#pa24-content button')].find(node => node.textContent === retry) : metric('desktop-refresh'));
    expect(requests.slice(before).some(request => request.endpoint === endpoint)).toBe(true);
  };
  if (snapshotOnly) {
    mode = 'pending';
    await retryRead();
    expect(metric('desktop-refresh').textContent).toContain(loading);
  } else {
    expect(page()).toContain(loading);
    expect(page()).not.toContain(initial);
  }
  mode = 'error';
  await act(async () => pending.resolve());
  expect(alerts()).toContain(failure);
  if (!snapshotOnly) {
    expect(page()).not.toContain(initial);
    expect(page()).not.toContain(loading);
  }
  mode = 'denied';
  await retryRead();
  expect(alerts()).toContain(denied);
  if (!snapshotOnly) expect(page()).not.toContain(initial);
  mode = 'ready';
  await retryRead();
  expect(alerts()).not.toMatch(/权限不足|本地账本读取中断/);
  expect(page()).toContain(initial);
  expect(page()).not.toContain('undefined');
  if (id === 'agenda') expect(metric('home-todo-board').textContent).toContain('保存观察中没有未完成待办');
  if (id === 'config') expect(page()).toContain('尚未登记来源');
  if (id === 'healthcheck') expect(page()).toContain('尚未执行主动检查');
  mode = 'offline';
  await act(async () => poll());
  expect(alerts()).toContain('连接暂时中断，以下为上次读取的状态');
  expect(container.querySelector('.pa24-detail-bar').textContent).toContain(title);
  mode = 'ready';
  await act(async () => poll());
  expect(alerts()).not.toContain('连接暂时中断');
  expect(page()).toContain(initial);
  const example = metric('manual-example').title;
  expect(example.trim()).not.toBe('');
  await click(metric('manual-example'));
  expect(metric('desktop-compose').value).toBe(example);
  expect(requests.filter(request => ['action', 'desktop.change'].includes(request.endpoint))).toEqual([]);
});

it('既有 PG 工作区仍打开原首页和旧日程草稿，浏览不读取 SQLite 交办记录', async () => {
  const state = readySnapshot();
  state.workspace.config.storage = 'postgres';
  setupReads(() => state, vi.fn());
  await act(async () => poll());
  expect(metric('home-overview')).toBeTruthy();
  expect(container.querySelectorAll('[role=tab]')).toHaveLength(5);
  expect(metric('desktop-compose')).toBeNull();
  expect(metric('desktop-manual')).toBeNull();
  expect(metric('manual-directory')).toBeNull();
  await click(metric('home-metric-calendar'));
  await click([...metric('calendar-detail').querySelectorAll('button')].find(node => node.textContent === '改期'));
  expect(metric('manual-continue')).toBeNull();
  expect(metric('calendar-detail').querySelector('textarea').value).toContain('产品评审');
  expect(requests.filter(request => ['desktop', 'desktop.change', 'action'].includes(request.endpoint))).toEqual([]);
});

it('交办首页区分部分来源、无来源、读失败与完整空结果，两处入口跳到同一天与同一待办范围', async () => {
  setupReads(readySnapshot, vi.fn());
  const panel = () => metric('desktop-agenda');
  const entry = name => [...panel().querySelectorAll('button')].find(button => button.textContent.startsWith(name));
  const counts = () => [entry('平台今日日程').textContent, entry('平台待办').textContent];
  scenario = 'partial';
  await refresh();
  expect(counts()).toEqual(['平台今日日程 2 · 部分', '平台待办 8 · 部分']);
  expect(panel().textContent.match(/1 \/ 2 个完整来源/g)).toHaveLength(2);
  await click(entry('平台今日日程'));
  expect(lastRequest('calendar').payload).toMatchObject({ date: '2026-11-01', period: 'day', offset: 0 });
  expect(metric('calendar-detail').textContent).toContain('部分来源核验失败');
  await click(metric('desktop-back'));
  await click(entry('平台待办'));
  expect(lastRequest('todos').payload).toMatchObject({ status: 'open', deadline: 'all', offset: 0 });
  expect(metric('todo-detail').textContent).toContain('来源范围未完整核验');
  await click(metric('desktop-back'));
  scenario = 'no-sources';
  await refresh();
  expect(counts()).toEqual(['平台今日日程 —', '平台待办 —']);
  expect(panel().textContent.match(/尚未登记来源/g)).toHaveLength(2);
  await click(entry('查看全部'));
  expect(metric('home-calendar-board').textContent).toContain('尚未登记日历来源');
  expect(metric('home-todo-board').textContent).toContain('尚未登记待办来源');
  await click(metric('desktop-back'));
  const read = fetch.getMockImplementation();
  fetch.mockImplementation(async (...args) => JSON.parse(args[1].body).endpoint === 'home'
    ? { ok: true, json: async () => ({ ok: false, error: { message: '读取失败，请重试' } }) } : read(...args));
  await refresh();
  expect(counts()).toEqual(['平台今日日程 —', '平台待办 —']);
  expect(panel().textContent).toContain('读取失败，请重试');
  fetch.mockImplementation(read);
  scenario = 'empty';
  await refresh();
  expect(counts()).toEqual(['平台今日日程 0', '平台待办 0']);
  expect(panel().textContent).not.toContain('读取失败');
  expect(requests.filter(request => ['action', 'desktop.change'].includes(request.endpoint))).toEqual([]);
});

it('查看与调整保留原四类 17 张卡和设置入口，按目标预览晨报后回到原目标', async () => {
  binding = 'existing-workspace';
  vi.mocked(fetch).mockImplementation(async (_url, init) => {
    const request = JSON.parse(init.body);
    requests.push(request);
    return { ok: true, json: async () => ({ ok: true, value: emptyResponse(request.endpoint, request.payload) }) };
  });
  await act(async () => poll());
  await click(metric('desktop-manual'));
  for (const [tab, titles] of [
    ['work', ['Skill 管理', '待办', '日程', '定时任务', '运行记录']],
    ['knowledge', ['手写审核', '结构化记忆']],
    ['setup', ['飞书', '微信 ClawBot', '企业微信', 'QwenNote 听记', '飞书知识库', '工作区与配置', '参数配置']],
    ['ops', ['全应用健康检查', '模型与预算', '账本与备份']],
  ]) {
    const trigger = container.querySelector('#pa24-tab-' + tab);
    await click(trigger);
    for (const title of titles) {
      const card = [...container.querySelectorAll('.pa24-cap-foot button')].find(node => node.getAttribute('aria-label')?.endsWith('：' + title));
      await click(card);
      const header = container.querySelector('.pa24-detail-bar');
      expect(header.querySelector('h2').firstChild.textContent).toBe(title);
      expect(header.querySelector('button').textContent).toBe('返回卡片');
      await click(header.querySelector('button'));
      expect(trigger.getAttribute('aria-selected')).toBe('true');
    }
  }
  await click(container.querySelector('#pa24-tab-setup'));
  for (const id of ['preferences', 'notifications', 'privacy', 'apps']) {
    await click(metric('settings-' + id));
    expect(container.querySelector('.pa24-detail-bar button').textContent).toBe('返回设置');
    expect(metric('manual-example')).toBeTruthy();
    await click(container.querySelector('.pa24-detail-bar button'));
    expect(win.document.activeElement === metric('settings-' + id)).toBe(true);
  }
  await home();
  for (const id of ['home-calendar-board', 'home-todo-board', 'home-work-planning', 'project-meetings']) expect(metric(id)).toBeTruthy();
  await click(metric('home-scenarios'));
  await click(metric('goal-pick-note'));
  expect(metric('goal-detail-note')).toBeTruthy();
  await click(metric('goal-pick-brief'));
  await click(metric('goal-draft'));
  expect(container.querySelector('.pa24-detail-bar').textContent).toContain('定时任务');
  await click(container.querySelector('.pa24-detail-bar button'));
  expect(metric('goal-detail-brief')).toBeTruthy();
  expect(requests.filter(request => ['action', 'desktop.change'].includes(request.endpoint))).toEqual([]);
});

it('知识库显式选定的节点因失权不可读时保留原目标，恢复仅回读同一节点', async () => {
  const current = readySnapshot();
  current.workspace.config.wikiNodeToken = 'selected-node';
  const wiki = { id: 'wiki', state: 'error', message: '原节点权限不足，无法读取' };
  current.diagnostics = { resources: [wiki] };
  setupReads(() => current, vi.fn());
  await act(async () => poll());
  await click(metric('desktop-manual'));
  await click(manualLink('wiki'));
  const fields = () => container.querySelector('#pa24-content dl').textContent;
  expect(fields()).toContain('原节点权限不足');
  expect(fields()).toContain('selected-node');
  expect(fields()).not.toContain('回退文档目录');
  Object.assign(wiki, { state: 'ok', message: '原节点已可读' });
  await refresh();
  expect(fields()).toContain('原节点已可读');
  expect(fields()).toContain('selected-node');
  expect(requests.filter(request => ['action', 'desktop.change'].includes(request.endpoint))).toEqual([]);
});

it('安装首页的旧检查不能让继续按钮先出现再消失', async () => {
  setupReads(() => firstStart, vi.fn());
  await act(async () => poll());
  const released = Promise.withResolvers();
  const next = fetch.getMockImplementation();
  fetch.mockImplementation(async (...args) => {
    if (JSON.parse(args[1].body).endpoint === 'installation') await released.promise;
    return next(...args);
  });
  const removed = [];
  const capture = changes => {
    for (const change of changes) for (const node of change.removedNodes) {
      const button = '[data-testid="install-continue"]';
      if (node.matches?.(button) || node.querySelector?.(button)) removed.push('install-continue');
    }
  };
  const observer = new win.MutationObserver(capture);
  observer.observe(container, { childList:true, subtree:true });
  try {
    await click(metric('install-open'));
    expect(metric('install-continue')).toBeNull();
    expect(metric('install-check').querySelector('[role=status]')).toBeTruthy();
    await act(async () => released.resolve());
    expect(metric('install-continue')).toBeTruthy();
    capture(observer.takeRecords());
    expect(removed).toEqual([]);
  } finally {
    observer.disconnect();
    released.resolve();
  }
});

it('安装前展示检查，补装后不重复安装，待加载、重试和已加载分别反馈', async () => {
  const nav = { openList: vi.fn(), openBundle: vi.fn() };
  win.installNavigation = nav;
  const current = { workspaceBinding: null, setupState: 'new', profile: 'test-instance', version: '0.3.0-rc.1',
    compatibility: 'compatible', model: 'registered', components: { wecom: { state: 'missing', cli: 'missing' }, feishu: { state: 'missing', cli: 'missing' } } };
  setupReads(() => firstStart, vi.fn());
  const next = fetch.getMockImplementation();
  let unavailable = false;
  fetch.mockImplementation(async (...args) => {
    const request = JSON.parse(args[1].body);
    if (request.endpoint !== 'installation') return next(...args);
    expect(request.payload.workspaceBinding).toBeNull();
    if (unavailable) throw new Error('offline');
    return { ok: true, json: async () => ({ ok: true, value: structuredClone(current) }) };
  });
  try {
    await act(async () => poll());
    await click(metric('install-open'));
    expect(metric('install-host').textContent).toContain('test-instance');
    expect(metric('install-model').textContent).toContain('尚未试用');
    expect(metric('install-workspace').textContent).toContain('SQLite');
    await click(metric('install-plugin-wecom'));
    expect(nav.openList).toHaveBeenCalledTimes(1);
    current.components.wecom = { state: 'pending', cli: 'official', hmr: false };
    await click(metric('install-refresh'));
    expect(metric('install-wecom').textContent).toContain('已安装，待加载');
    expect(metric('install-wecom').textContent).toContain('取得中断许可');
    expect(metric('install-wecom').textContent).not.toContain('前往插件安装');
    await click(metric('install-plugin-wecom'));
    expect(nav.openBundle).toHaveBeenCalledWith('@deepseek-ai/dsh-wecom');
    current.components.wecom = { state: 'failed', cli: 'official', reload: true };
    await click(metric('install-refresh'));
    expect(metric('install-plugin-wecom').textContent).toContain('重试');
    unavailable = true;
    await click(metric('install-refresh'));
    expect(metric('install-check').textContent).toContain('暂时无法核对');
    expect(metric('install-continue')).toBeNull();
    unavailable = false;
    current.components.wecom = { state: 'loaded', cli: 'official' };
    await click(metric('install-refresh'));
    expect(metric('install-wecom').textContent).toContain('组件已加载');
    await click(metric('install-continue'));
    expect(quick('create')).toBeTruthy();
    expect(requests.filter(request => request.endpoint === 'action')).toHaveLength(0);
  } finally {
    delete win.installNavigation;
  }
});

it('应用内核对一份资料，返回修改或取消不读取，切换来源清除片段', async () => {
  const base = { workspaceBinding: binding, configVersion: 'v1' };
  const saved = snapshot();
  saved.workspace.configVersion = base.configVersion;
  const next = fetch.getMockImplementation(), reads = [];
  fetch.mockImplementation(async (...args) => {
    const { endpoint, payload } = JSON.parse(args[1].body);
    const app = { server: 'connected', configured: true, mounted: 1 };
    const value = endpoint === 'snapshot' ? saved : endpoint === 'applications'
      ? { ...base, proofs: {}, connectors: {}, sources: [], docs: app, minutes: app }
      : endpoint !== 'application.sample' ? null : payload.cancel ? { state: 'cancelled' } : payload.confirm
        ? (reads.push(payload), { state: 'read', title: '报告', reference: 'D1', excerpt: '核验片段', checkedAt: new Date().toISOString() })
        : { state: 'preview', token: 'once', reference: 'D1' };
    return value ? { ok: true, json: async () => ({ ok: true, value }) } : next(...args);
  });
  await refresh();
  await click(metric('home-apps'));
  await click(metric('app-pick-docs'));
  expect(metric('sample-preview').disabled).toBe(true);
  await act(async () => {
    const input = metric('sample-reference');
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(input, 'D1');
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
  });
  await click(metric('sample-preview'));
  expect(metric('sample-docs').textContent).toContain('只读取这一份资料');
  await click(metric('sample-back'));
  expect(metric('sample-reference').value).toBe('D1');
  await click(metric('sample-preview'));
  await click(metric('sample-cancel'));
  expect(metric('sample-receipt').textContent).toContain('已取消');
  expect(reads).toEqual([]);
  await click(metric('sample-preview'));
  await click(metric('sample-confirm'));
  expect(reads).toEqual([{ ...base, app: 'docs', reference: 'D1', confirm: true, token: 'once' }]);
  expect(metric('sample-receipt').textContent).toContain('核验片段');
  await click(metric('app-pick-qwennote'));
  expect(metric('sample-reference').value).toBe('');
  expect(container.textContent).not.toContain('核验片段');
});

it('参数设置保留交办原话和五页输入，错误能定位，预览后只提交改动，取消不写', async () => {
  const current = readySnapshot(), writes = [];
  current.workspace.sourceHash = 'old';
  current.workspace.preferenceSourcesHash = 'sources';
  current.workspace.preferenceSources = { entries: [], defaults: { calendar: null, todo: null }, meetingDurationMinutes: null, version: 1, mappings: [] };
  current.configMeta = { fields: [{ name: 'tts.voice', options: [{ value: 'test_voice', label: '测试音色' }] }] };
  setupReads(() => current, vi.fn());
  const read = fetch.getMockImplementation();
  fetch.mockImplementation(async (...args) => {
    const { endpoint, payload } = JSON.parse(args[1].body);
    if (endpoint === 'workspace.config-impact') return { ok: true, json: async () => ({ ok: true, value: { workspaceBinding: binding, version: 'impact' } }) };
    if (payload?.type !== 'workspace.config-update') return read(...args);
    writes.push(payload);
    const config = current.workspace.config, patch = payload.config;
    current.workspace = { ...current.workspace, sourceHash: 'new', preferenceSources: patch.sources,
      config: { ...config, ...patch, preferences: { ...config.preferences, ...patch.preferences }, tts: { ...config.tts, ...patch.tts } } };
    return { ok: true, json: async () => ({ ok: true, value: current }) };
  });
  await act(async () => poll());
  await change('desktop-compose', '先请你帮我核对原任务');
  await click(metric('nav-preferences'));
  await change('pref-minutes', '0');
  await click(metric('pref-tab-source'));
  await click(metric('pref-error'));
  expect(document.activeElement).toBe(metric('pref-minutes'));
  await change('pref-name', '小林');
  await change('pref-minutes', '45');
  await click(metric('pref-tab-source'));
  await change('pref-todoFilter', 'following');
  await click(metric('pref-tab-voice'));
  await change('pref-engine', 'volcengine');
  await change('pref-voice', 'test_voice');
  await change('pref-speed', '1.2');
  await click(metric('pref-tab-model'));
  await change('pref-maxRequests', '0');
  await click(metric('pref-tab-advanced'));
  await change('pref-workers', '3');
  await click(metric('pref-tab-basic'));
  expect(metric('pref-minutes').value).toBe('45');
  expect(metric('pref-review').disabled).toBe(false);
  await click(metric('pref-review'));
  expect(metric('pref-summary').textContent).toContain('小林');
  expect(writes).toEqual([]);
  await click(metric('pref-confirm'));
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ expectedSourcesHash: 'sources', expectedConfigHash: 'old', expectedImpactVersion: 'impact',
    config: { preferences: { name: '小林', todoFilter: 'following' }, sources: { meetingDurationMinutes: 45 },
      maxWorkers: 3, budget: { maxRequests: 0 }, tts: { engine: 'volcengine', voice: 'test_voice', speed: 1.2 } } });
  expect(metric('pref-notice').textContent).toContain('已保存');
  await click(metric('pref-cancel'));
  expect(metric('desktop-compose').value).toBe('先请你帮我核对原任务');
  expect(container.querySelector('#desk-title').textContent).toContain('小林');
  await click(metric('nav-preferences'));
  expect(metric('pref-minutes').value).toBe('45');
  await change('pref-minutes', '55');
  await click(metric('pref-cancel'));
  expect(writes).toHaveLength(1);
});

it('重新打开只保存的周报再添加时间，保留每周五和工作区内保存，不能套用飞书偏好', async () => {
  const current = readySnapshot();
  current.workspace.config.preferences = { ...current.workspace.config.preferences, notify:'feishu' };
  const app = { id:'managed:friday', name:'Friday', applicationEditor:true, versionId:'v1', schedule:null,
    draft:{title:'Friday',goal:'Review',period:'week',sources:['todo'],steps:'Read',output:'List',
      scheduleDefaults:{repeat:'weekly',weekdays:[5],channel:'none'} } };
  await showDesktop(valueFor('desktop'),vi.fn(),emptyResponse('applications'));
  const read = fetch.getMockImplementation();
  fetch.mockImplementation(async (...args) => {
    const {endpoint} = JSON.parse(args[1].body);
    if (endpoint === 'snapshot') return {ok:true,json:async()=>({ok:true,value:current})};
    const result = endpoint === 'skills.catalog' ? {entries:[app]} : endpoint === 'apps.compose' ? app : null;
    if (!result) return read(...args);
    return {ok:true,json:async()=>({ok:true,value:{workspaceBinding:binding,...result}})};
  });
  await click(metric('desktop-refresh'));
  await click(metric('nav-apps'));
  await click(container.querySelector('.pa24-app-entry button'));
  await click(metric('studio-add-schedule'));
  expect(metric('studio-channel').value).toBe('none');
  expect(metric('studio-time').closest('fieldset').querySelector('select').value).toBe('weekly');
  expect(requests.filter(r => r.endpoint === 'action')).toEqual([]);
});

async function openTasks(intercept = () => {}) {
  const plans = ['alpha', 'beta'].map(id => ({ id, title: '计划-' + id, revision: 3, status: 'active', owner_enabled: true,
    skill: id, task_config: { skillId: id, executionLimitMs: 60000, timeZone: zone } }));
  const form = skillId => ({ title: '计划-' + skillId, skillId, executionLimitMs: 60000, timing: { type: 'daily', time: '07:00:00' },
    parameters: {}, delivery: { channel: 'none', mode: 'always', voice: false, overrideQuiet: false }, selectors: {}, timeZone: zone });
  const active = plans.map(plan => ({ id: 'run-' + plan.id, name: plan.title, status: 'running', skill_id: plan.id, plan_id: plan.id }));
  fetch.mockImplementation(async (_url, { body, signal }) => {
    const { endpoint, payload } = JSON.parse(body);
    requests.push({ endpoint, payload });
    const workspaceBinding = binding;
    const rows = (endpoint === 'plans' ? plans : active).filter(row => !payload.skillId || (row.skill_id || row.id) === payload.skillId);
    const result = endpoint === 'snapshot' ? readySnapshot()
      : endpoint === 'skills.catalog' ? { workspaceBinding, discovery: 'complete', entries: plans.map(({ id }) => ({ id, type: 'task', name: workspaceBinding + '/' + id })) }
      : endpoint === 'skills.runs' ? { workspaceBinding, active }
      : endpoint === 'plans.inspect' ? { workspaceBinding, plan: plans.find(plan => plan.id === payload.id), form: form(payload.id) }
      : endpoint === 'plans.draft' || endpoint === 'skills.inspect' ? { workspaceBinding }
      : ['plans', 'runs'].includes(endpoint) ? { workspaceBinding, rows, total: rows.length }
      : valueFor(endpoint, payload);
    const value = await intercept(endpoint, payload, signal) ?? result;
    return { ok: true, json: async () => ({ ok: true, value }) };
  });
  await act(async () => poll());
  await click(metric('nav-tasks'));
}

it('任务中心共用一份目录，切换应用同步过滤三个视图，刷新取消旧读取，换工作区不串数据', async () => {
  const delayed = Promise.withResolvers();
  let delay = false, signal;
  await openTasks((endpoint, payload, current) => {
    if (delay && endpoint === 'skills.catalog') { signal = current; return delayed.promise; }
  });
  const reads = () => requests.filter(r => r.endpoint === 'skills.catalog');
  expect(reads()).toHaveLength(1);
  expect(metric('task-skill').textContent).toContain('binding-a/alpha');
  await change('task-skill', 'beta');
  expect(metric('task-plan-alpha')).toBeNull();
  expect(metric('task-run-run-alpha')).toBeNull();
  expect(metric('task-history-run-alpha')).toBeNull();
  for (const id of ['task-plan-beta', 'task-run-run-beta', 'task-history-run-beta']) expect(metric(id)).toBeTruthy();
  await click(deskButton(metric('task-center'), '清除筛选'));
  expect(metric('task-plan-alpha')).toBeTruthy();
  expect(reads()).toHaveLength(1);
  delay = true;
  await click(deskButton(metric('task-plans'), '刷新'));
  expect(reads()).toHaveLength(2);
  binding = 'binding-b'; delay = false;
  await act(async () => poll());
  expect(signal.aborted).toBe(true);
  await click(metric('nav-tasks'));
  await act(async () => delayed.resolve());
  expect(metric('task-skill').textContent).toContain('binding-b/alpha');
  expect(metric('task-skill').textContent).not.toContain('binding-a');
  expect(reads()).toHaveLength(3);
});

it('暂停在途时清除应用筛选，同一计划不能重复暂停，原请求失败后可在全部应用重试', async () => {
  const pause = Promise.withResolvers(), actions = [];
  await openTasks((endpoint, payload) => {
    if (endpoint !== 'action') return;
    actions.push(payload);
    if (actions.length === 1) return pause.promise;
    return { workspaceBinding: binding, plan: { id: payload.id } };
  });
  await change('task-skill', 'alpha');
  await click(metric('task-plan-alpha'));
  await click(metric('task-pause-alpha'));
  await click(deskButton(metric('task-center'), '清除筛选'));
  await click(metric('task-plan-alpha'));
  expect(metric('task-pause-alpha').disabled).toBe(true);
  await click(metric('task-pause-alpha'));
  expect(actions).toMatchObject([{ op: 'pause', id: 'alpha', requestId: expect.any(String) }]);
  await act(async () => pause.reject(new Error('暂停回执未收到')));
  expect(metric('task-pause-alpha').disabled).toBe(false);
  expect(metric('task-plans').textContent).toContain('暂停回执未收到');
  await click(metric('task-pause-alpha'));
  expect(actions).toEqual([actions[0], actions[0]]);
  await change('task-skill', 'alpha');
  expect(metric('task-plans').textContent).not.toContain('暂停回执未收到');
  expect(metric('task-plans').textContent).toContain('操作已保存');
});

it('按应用刷新一次计划后，切换应用和清除筛选复用已刷新的目录', async () => {
  await openTasks();
  const reads = () => requests.filter(r => r.endpoint === 'skills.catalog');
  await change('task-skill', 'alpha');
  await click(deskButton(metric('task-plans'), '刷新'));
  expect(reads()).toHaveLength(2);
  await change('task-skill', 'beta');
  await change('task-skill', 'alpha');
  await click(deskButton(metric('task-center'), '清除筛选'));
  expect(reads()).toHaveLength(2);
});

it('确认停止后切换应用再返回，停止失败立即解锁并只在原应用提示', async () => {
  const stop = Promise.withResolvers(), runId = 'run-alpha';
  await openTasks(endpoint => endpoint === 'action' ? stop.promise : undefined);
  await change('task-skill', 'alpha');
  await click(metric(`task-stop-${runId}`));
  await click(metric(`task-stop-confirm-${runId}`));
  await change('task-skill', 'beta');
  await change('task-skill', 'alpha');
  expect(metric(`task-stop-${runId}`).disabled).toBe(true);
  await act(async () => stop.reject(new Error('停止失败，请重试')));
  expect(metric(`task-stop-${runId}`).disabled).toBe(false);
  expect(metric('task-active').textContent).toContain('停止失败，请重试');
  await change('task-skill', 'beta');
  expect(metric('task-active').textContent).not.toContain('停止失败，请重试');
});

it('暂停计划失败重试复用原请求，连续点击只执行一次，停止本次不修改计划', async () => {
  const actions = [];
  await openTasks((endpoint, payload) => {
    if (endpoint !== 'action') return;
    actions.push(payload);
    if (actions.length === 1) throw new Error('未收到操作回执');
    return { workspaceBinding: binding };
  });
  const twice = id => act(async () => { const button = metric(id); button.click(); button.click(); });
  await click(metric('task-plan-alpha'));
  await twice('task-pause-alpha');
  expect(metric('task-plans').textContent).toContain('未收到操作回执');
  await twice('task-pause-alpha');
  const runId = 'run-alpha';
  await click(metric(`task-stop-${runId}`));
  await twice(`task-stop-confirm-${runId}`);
  expect(actions).toMatchObject([
    { type: 'plan.change', op: 'pause', id: 'alpha', expectedRevision: 3, requestId: expect.any(String) },
    { type: 'plan.change', op: 'pause', id: 'alpha', expectedRevision: 3, requestId: actions[0].requestId },
    { type: 'skill.run', op: 'stop', runId, workspaceBinding: binding },
  ]);
});

it('目录首次读取失败，计划刷新和页头刷新各只重读一次，被动刷新不重复读取', async () => {
  let attempts = 0;
  await openTasks(endpoint => {
    if (endpoint === 'skills.catalog' && ++attempts === 1) throw new Error('应用目录暂时不可用');
  });
  expect(metric('task-center').textContent).toContain('应用目录暂时不可用');
  await click(deskButton(metric('task-plans'), '刷新'));
  expect(metric('task-center').textContent).not.toContain('应用目录暂时不可用');
  expect(metric('task-skill').textContent).toContain('binding-a/alpha');
  expect(attempts).toBe(2);
  await click(metric('desktop-refresh'));
  await act(async () => homePoll());
  expect(attempts).toBe(3);
});

it('应用切换会取消尚未完成的计划和历史读取，即使旧请求返回也只显示新选择', async () => {
  const old = Promise.withResolvers(), signals = [];
  await openTasks((endpoint, payload, signal) => {
    if (payload.skillId === 'alpha' && ['plans', 'runs'].includes(endpoint)) {
      signals.push(signal);
      return old.promise;
    }
  });
  await change('task-skill', 'alpha');
  expect(signals).toHaveLength(2);
  expect(metric('task-plan-beta')).toBeNull();
  expect(metric('task-history-run-beta')).toBeNull();
  await change('task-skill', 'beta');
  expect(signals.every(signal => signal.aborted)).toBe(true);
  await act(async () => old.resolve());
  expect(metric('task-plan-beta')).toBeTruthy();
  expect(metric('task-history-run-beta')).toBeTruthy();
  expect(metric('task-plan-alpha')).toBeNull();
  expect(metric('task-history-run-alpha')).toBeNull();
});

it('切换应用隔离计划草稿和迟到的保存结果，回原应用可继续编辑', async () => {
  const saved = Promise.withResolvers();
  await openTasks((endpoint, payload) => {
    if (endpoint === 'action') return saved.promise;
    if (endpoint === 'plans.inspect' && payload.id === 'alpha-copy')
      return { workspaceBinding: binding, plan: { id: 'alpha-copy', title: '原应用的副本' } };
  });
  const panel = metric('task-plans');
  await change('task-skill', 'alpha');
  await click(metric('task-plan-alpha'));
  await click(deskButton(panel, '复制为新计划'));
  await change('task-skill', 'beta');
  expect(panel.querySelector('fieldset')).toBeNull();
  await change('task-skill', 'alpha');
  expect(panel.querySelector('fieldset input').value).toBe('计划-alpha 副本');
  await click(deskButton(panel, '校验并预览时间'));
  await click(deskButton(panel, '保存为暂停'));
  expect(lastRequest('action').payload).toMatchObject({ op: 'save', skillId: 'alpha' });
  await change('task-skill', 'beta');
  await act(async () => saved.resolve({ plan: { id: 'alpha-copy' }, workspaceBinding: binding }));
  expect(panel.textContent).not.toContain('操作已保存');
  expect(panel.textContent).not.toContain('原应用的副本');
  expect(lastRequest('plans.inspect').payload.id).not.toBe('alpha-copy');
  await change('task-skill', 'alpha');
  expect(panel.textContent).toContain('原应用的副本');
});

it('保存失败只提示原草稿，重新编辑后消除旧错误', async () => {
  await openTasks(endpoint => { if (endpoint === 'action') throw new Error('副本保存失败'); });
  const panel = metric('task-plans');
  await change('task-skill', 'alpha');
  await click(metric('task-plan-alpha'));
  await click(deskButton(panel, '复制为新计划'));
  await click(deskButton(panel, '校验并预览时间'));
  await click(deskButton(panel, '保存为暂停'));
  expect(panel.querySelector('.pa24-form-actions [role="alert"]').textContent).toContain('副本保存失败');
  await change('task-skill', '');
  expect(panel.textContent).not.toContain('副本保存失败');
  await change('task-skill', 'alpha');
  expect(panel.textContent).toContain('副本保存失败');
  await click(deskButton(panel, '新建计划'));
  expect(panel.textContent).not.toContain('副本保存失败');
});

it('暂停失败只在原应用报告，切换应用后仍能用原请求号重试', async () => {
  const pause = Promise.withResolvers();
  await openTasks(endpoint => endpoint === 'action' ? pause.promise : undefined);
  await change('task-skill', 'alpha');
  await click(metric('task-plan-alpha'));
  await click(metric('task-pause-alpha'));
  const original = lastRequest('action').payload.requestId;
  await change('task-skill', 'beta');
  await act(async () => pause.reject(new Error('原应用暂停失败')));
  expect(metric('task-plans').textContent).not.toContain('原应用暂停失败');
  await change('task-skill', 'alpha');
  expect(metric('task-plans').textContent).toContain('原应用暂停失败');
  await click(metric('task-pause-alpha'));
  expect(requests.filter(row => row.endpoint === 'action').map(row => row.payload.requestId)).toEqual([original, original]);
});

it('停止在途运行时清除筛选不重复提交，也不锁住另一条运行', async () => {
  const stop = Promise.withResolvers(), runId = 'run-alpha';
  await openTasks(endpoint => endpoint === 'action' ? stop.promise : undefined);
  await change('task-skill', 'alpha');
  await click(metric(`task-stop-${runId}`));
  await click(metric(`task-stop-confirm-${runId}`));
  await click(deskButton(metric('task-center'), '清除筛选'));
  await click(metric(`task-stop-${runId}`));
  if (metric(`task-stop-confirm-${runId}`)) await click(metric(`task-stop-confirm-${runId}`));
  expect(metric('task-stop-run-beta').disabled).toBe(false);
  expect(requests.filter(row => row.endpoint === 'action')).toHaveLength(1);
  await act(async () => stop.resolve({ workspaceBinding: binding }));
});

it('按应用筛选不展示旧简报，初次读取及操作读回均核对工作区', async () => {
  let wrong = false;
  await openTasks(endpoint => {
    if (endpoint === 'action') { wrong = true; return {}; }
    if (endpoint === 'digests') return { workspaceBinding: wrong ? 'other' : binding, plans: [{
      title: wrong ? '错误工作区' : '旧简报', planId: 'old', status: 'active', schedule: { daily: { time: '08:00:00' } }
    }] };
  });
  await click(metric('desktop-refresh'));
  const panel = metric('task-plans');
  expect(panel.textContent).toContain('旧计划兼容控制');
  await change('task-skill','alpha');
  expect(panel.textContent).not.toContain('旧计划兼容控制');
  await change('task-skill','');
  await click(deskButton(panel, '立即运行一次'));
  expect(lastRequest('action').payload).toMatchObject({ workspaceBinding: binding, type: 'digest.run-now' });
  expect(requests.filter(row => row.endpoint === 'digests').every(row => row.payload.workspaceBinding === binding)).toBe(true);
  expect(panel.textContent).not.toContain('错误工作区');
  expect(panel.textContent).toContain('工作区已变化');
  await click(metric('desktop-refresh'));
  expect(panel.textContent).not.toContain('错误工作区');
  expect(panel.textContent).toContain('工作区已变化');
});

it('在途概览读取失败后重试未完成时不恢复旧数字与停止按钮', async () => {
  const retry = Promise.withResolvers();
  let reads = 0;
  await openTasks(endpoint => {
    if (endpoint !== 'skills.runs') return;
    if (++reads === 2) throw new Error('读取失败');
    if (reads === 3) return retry.promise;
  });
  expect(metric('nav-count').textContent).toBe('2');
  await click(metric('desktop-refresh'));
  expect(metric('nav-count')).toBeNull();
  await click(metric('desktop-refresh'));
  expect(metric('task-stop-run-alpha')).toBeNull();
  expect(metric('nav-count')).toBeNull();
  await act(async () => retry.resolve());
  expect(metric('nav-count').textContent).toBe('2');
});

it('刷新应用目录失败时新计划保留选中的 Skill 标识，预览对象与表单一致', async () => {
  let reads = 0;
  await openTasks(endpoint => {
    if (endpoint === 'skills.catalog' && ++reads === 2) throw new Error('目录刷新失败');
  });
  const panel = metric('task-plans');
  await click(deskButton(panel, '新建计划'));
  const select = panel.querySelector('fieldset select');
  await act(async () => { select.value = 'alpha'; select.dispatchEvent(new win.Event('change', { bubbles: true })); });
  await click(metric('desktop-refresh'));
  expect(select.value).toBe('alpha');
  expect(select.textContent).toContain('alpha');
  await click(deskButton(panel, '校验并预览时间'));
  expect(lastRequest('plans.draft').payload.skillId).toBe(select.value);
});

it('交办运行详情读取失败隐藏加载提示，刷新成功恢复详情', async () => {
  const run = { id: 'worker-a', record_kind: 'worker', title: '交办记录', status: 'completed' };
  let failed = true;
  await openTasks(endpoint => {
    if (endpoint === 'runs') return { workspaceBinding: binding, rows: [run], total: 1 };
    if (endpoint === 'worker.run') {
      if (failed) throw new Error('运行暂不可读');
      return { workspaceBinding: binding, run };
    }
  });
  await click(metric('task-run-worker-a').querySelector('button'));
  expect(document.body.textContent).toContain('运行暂不可读');
  expect(document.body.textContent).not.toContain('正在读取运行…');
  failed = false;
  await click(deskButton(document.body, '刷新运行状态'));
  expect(document.body.textContent).not.toContain('运行暂不可读');
  expect(document.body.textContent).toContain('查看原助理交办');
});

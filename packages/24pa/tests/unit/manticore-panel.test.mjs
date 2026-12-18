import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { Window } from 'happy-dom';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { taskPlanDraft, taskPlanPreset } from '../../lib/task-plan.js';
import { planSettingsForm } from '../../lib/task-plan-settings.js';
let React, act, createRoot, win, root, container, binding, requests, plan, run, fault, delayed, savedBlob, intervals, work, emptyHistory, language, weixin, authorizationDelivery, wecomHealth;
const source = await readFile(new URL('../../client.js', import.meta.url), 'utf8');
const form = () => ({ title: '项目晨报', skillId: 'builtin:digest-morning', parameters: { title: '项目晨报正文' }, timeZone: 'Asia/Shanghai', timing: { type: 'daily', time: '09:00:00' }, executionLimitMs: 900000, selectors: {}, delivery: { channel: 'none', mode: 'always', voice: false, overrideQuiet: false } });
const auth = () => ({ skill: { id: 'builtin:digest-morning', name: 'digest-morning', versionId: 'builtin-v1', tools: [], resources: [] }, targets: [], delivery: authorizationDelivery });
beforeAll(async () => {
  win = new Window({ url: 'http://localhost/' });
  for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Event', 'MouseEvent', 'localStorage']) vi.stubGlobal(key, key === 'window' ? win : win[key]);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); React = await import('react'); ({ act } = React); ({ createRoot } = await import('react-dom/client'));
});
const button = text => [...container.querySelectorAll('button')].find(node => node.textContent === text || node.getAttribute('aria-label') === text || node.getAttribute('aria-label')?.startsWith(text + '：'));
const managerButton = text => [...container.querySelectorAll('.pa24-manager button')].find(node => node.textContent === text);
const field = label => [...container.querySelectorAll('label')].find(node => [...node.childNodes].some(child => child.nodeType === 3 && child.textContent === label))?.querySelector('input,select,textarea');
const click = async node => { expect(node).toBeTruthy(); await act(async () => node.click()); };
const change = async (node, value) => { expect(node).toBeTruthy(); await act(async () => {
  if (node.tagName === 'SELECT') { node.value = value; node.dispatchEvent(new win.Event('change', { bubbles: true })); }
  else { Object.getOwnPropertyDescriptor(node.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype, 'value').set.call(node, value); node.dispatchEvent(new win.Event('input', { bubbles: true })); }
}); };
const open = async title => { await click(container.querySelector('#pa24-tab-work')); await click([...container.querySelectorAll('button')].find(node => node.getAttribute('aria-label')?.endsWith('：' + title))); };
beforeEach(async () => {
  language = 'zh'; binding = 'binding-a'; requests = []; fault = null; delayed = null; savedBlob = null; intervals = []; emptyHistory = false; win.localStorage.clear();
  weixin = { phase: 'unbound', binding: null };
  authorizationDelivery = null;
  wecomHealth = { id: 'wecom-cli', state: 'info', message: '企微来源或渠道已启用，尚无可用接入检查证据（用 pa24_connection action=wecom_check 发起只读检查）' };
  const draft = taskPlanDraft(form(), 'Asia/Shanghai');
  plan = { id: 'plan-a', kind: 'daily', title: '项目晨报', revision: 1, skill: 'digest-morning', status: 'paused', owner_enabled: false, task_config: draft.configuration, task_authorization: auth(), schedule_spec: draft.scheduleSpec, schedule_id: null, recycled_at: null, blocks: [], nextTimes: draft.nextTimes };
  work = { id: 'work-a', title: '原交办目标', instruction: '原请求', status: 'completed', origin: 'local', delivery: 'local', result: '原交付物', progress_detail: { stage: '等待主人确认', completed: '原资料已核对', next: '交付结果和出处' }, revision: 1, execution_mode: 'worker', acceptance_required: true, acceptance_status: 'pending', completion_criteria: '核对交付物' };
  run = { run: { id: 'run-a', status: 'completed', delivery_status: 'partial', progress: '结果已保存', result: '完整结果', mode: 'template', work_item_id: 'work-a', skill_id: 'builtin:digest-morning', version_id: 'v1', created_at: new Date().toISOString() },
    calls: [], inputs: [], native: [], reviews: [], unresolvedOperations: [], attempts: [], execution: { executionMs: 500, remainingMs: 899500, queuedMs: 10, waitingMs: 0, blocks: [] },
    deliveries: [{ id: 'notice', deliveryStatus: 'partial', deliveries: [{ outbox_id: 12, fingerprint: 'delivery-fingerprint', component: 'audio', outbox: { status: 'failed', channel: 'feishu', target: 'owner', attempts: 1, last_error: '语音合成失败' } }] }] };
  vi.spyOn(globalThis, 'setInterval').mockImplementation((fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }); vi.spyOn(globalThis, 'clearInterval').mockImplementation(() => {});
  vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => { savedBlob = blob; return 'blob:export'; }); vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {}); vi.spyOn(win.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    const request = JSON.parse(init.body); requests.push(request); const p = request.payload, endpoint = request.endpoint;
    try {
      if (fault === endpoint) throw new Error('离线读取失败'); if (delayed?.endpoint === endpoint) return await delayed.promise;
      let value;
      if (endpoint === 'snapshot') value = { workspace: { path: '/workspace', config: DEFAULT_CONFIG }, work: [], outbox: [], readiness: { items: [] } };
      else if (endpoint === 'home') value = { calendar: {}, todos: {}, review: {},
        plans: plan.empty ? { total: 0, enabled: 0, paused: 0, blocked: 0, next: null } : { total: 1, enabled: 0, paused: 1, blocked: 0, next: { id: plan.id, title: plan.title, at: plan.nextTimes[0], timeZone: plan.task_config?.timeZone || 'Asia/Shanghai' } },
        runs: emptyHistory ? { runs24: 0, failed24: 0, delivery_failed24: 0, delivery_unknown24: 0, unresolved: 0, unresolved_events: 0, unexecuted24: 0, active_work: 0, waiting_work: 0, failed_work: 0, run_total: 0, work_total: 0, event_total: 0, legacy_total: 0, empty: true, observedAt: new Date().toISOString() } : { runs24: 31, failed24: 2, delivery_failed24: 1, delivery_unknown24: 2, unresolved: 3, unresolved_events: 1, unexecuted24: 2, active_work: 1, waiting_work: work.acceptance_status === 'accepted' ? 1 : 2, failed_work: 3, empty: false, observedAt: new Date().toISOString() }, observedAt: new Date().toISOString() };
      else if (endpoint === 'plans.summary') value = plan.empty ? { total: 0, enabled: 0, paused: 0, blocked: 0, next: null } : { total: 1, enabled: 0, paused: 1, blocked: 0, next: { id: plan.id, title: plan.title, at: plan.nextTimes[0], timeZone: plan.task_config?.timeZone || 'Asia/Shanghai' } };
      else if (endpoint === 'runs.summary') value = emptyHistory ? { runs24: 0, failed24: 0, delivery_failed24: 0, delivery_unknown24: 0, unresolved: 0, unresolved_events: 0, unexecuted24: 0, active_work: 0, waiting_work: 0, failed_work: 0, run_total: 0, work_total: 0, event_total: 0, legacy_total: 0, empty: true, observedAt: new Date().toISOString() } : { runs24: 31, failed24: 2, delivery_failed24: 1, delivery_unknown24: 2, unresolved: 3, unresolved_events: 1, unexecuted24: 2, active_work: 1, waiting_work: work.acceptance_status === 'accepted' ? 1 : 2, failed_work: 3, empty: false, observedAt: new Date().toISOString() };
      else if (endpoint === 'skills.catalog') value = { entries: [{ id: 'builtin:daily-planning', name: 'daily-planning', type: 'task', source: 'builtin' }, ...['morning', 'evening', 'weekly'].map(kind => ({ id: 'builtin:digest-' + kind, name: 'digest-' + kind, type: 'template', source: 'builtin' }))], discovery: 'complete' };
      else if (endpoint === 'weixin') value = weixin;
      else if (endpoint === 'skills.inspect') value = p.id === 'builtin:daily-planning'
        ? { id: p.id, type: 'task', metadata: { track: 'agent', pa24: { parameters: { date: { type: 'string' } } } } }
        : { id: p.id, type: 'template', metadata: { track: 'template', pa24: true } };
      else if (endpoint === 'plans') { const empty = p.state === 'recycled' || (p.query && !plan.title.includes(p.query)); value = { rows: empty ? [] : [structuredClone(plan)], total: empty ? 0 : 1, offset: p.offset, limit: 20 }; }
      else if (endpoint === 'plans.inspect') value = { plan: structuredClone(plan), form: plan.task_config ? { ...form(), title: plan.title } : null, settings: planSettingsForm(plan, 'Asia/Shanghai'), blocks: plan.blocks, activeRuns: [], legacyHistory: plan.legacyHistory || [] };
      else if (endpoint === 'plans.draft') { const form = p.preset ? taskPlanPreset(p, { timeZone: 'Asia/Shanghai', deliveryChannel: 'none' }) : p; value = { ...taskPlanDraft(form, 'Asia/Shanghai'), form }; }
      else if (['plans.preview', 'plans.run-preview', 'plans.migration-preview', 'plans.settings-preview'].includes(endpoint)) value = { planId: plan.id, revision: plan.revision, timeZone: plan.task_config?.timeZone || 'Asia/Shanghai', fingerprint: 'plan-fingerprint-' + plan.revision, authorization: auth(), nextTimes: plan.nextTimes, message: '已核验当前目标', messageEn: 'Current targets verified'  };
      else if (endpoint === 'runs') {
        const matched = !emptyHistory && (!p.query || '项目晨报'.includes(p.query));
        const runRows = matched ? Array.from({ length: p.offset ? 11 : 20 }, (_, index) => ({ id: !index && !p.offset ? 'run-a' : 'run-' + (index + p.offset), title: '项目晨报', record_kind: run.run.record_kind || 'skill', skill_id: 'builtin:digest-morning', skill_name: '项目晨报', version_id: index === 1 ? null : 'v1', status: 'completed', delivery_status: index === 1 ? 'failed' : index === 2 ? 'sent' : 'partial', delivery_stand_in_sent: index === 2, summary: '结果摘要', source: 'schedule', created_at: new Date().toISOString() })) : [];
        if (run.planEvidence?.test_delivery && runRows.length) {
          Object.assign(runRows[0], { source: 'manual', test_delivery: true, skill_id: 'builtin:daily-planning' });
          runRows[1].source = 'trial';
          runRows[2].source = 'manual';
        }
        const workRows = matched ? [{ id: work.id, title: work.title, restriction: work.restriction, status: work.status, source: work.origin, progress_detail: work.progress_detail, acceptance_required: work.acceptance_required, acceptance_status: work.acceptance_status, summary: work.result, run_count: 2, created_at: new Date().toISOString() }] : [];
        const eventRows = matched ? [{ id: 'event-a', title: '项目晨报', run_id: 'run-a', plan_id: 'plan-a', work_item_id: 'work-a', record_kind: 'skill', skill_id: 'builtin:digest-morning', status: 'skipped', summary: '同一计划已有运行在执行', source: 'schedule', created_at: new Date().toISOString() }] : [];
        value = { kind: p.kind, rows: p.kind === 'runs' ? runRows : p.kind === 'work' ? workRows : p.kind === 'events' ? eventRows : [], total: matched && p.kind !== 'legacy' ? p.kind === 'runs' ? 31 : 1 : 0, empty: emptyHistory, timeZone: 'Asia/Shanghai' };
      }
      else if (endpoint === 'skills.run') value = structuredClone(run);
      else if (endpoint === 'worker.run') value = { ...structuredClone(run), work: structuredClone(work), operations: [], reviews: [], deliveries: [{ id: 12, status: 'failed', target: 'original-parent', channel: 'local', kind: 'text', fingerprint: 'worker-delivery' }] };
      else if (endpoint === 'runs.diagnostics') value = { filename: 'diagnostic.json', content: '{"runId":"run-a"}', message: '已脱敏，请预览' };
      else if (endpoint === 'runs.export') value = { filename: 'runs.json', content: JSON.stringify({ total: 31, planId: p.planId }) };
      else if (endpoint === 'work.inspect') value = { work: structuredClone(work), unsettled: structuredClone(work.unsettled), changes: [], runs: { rows: [{ ...run.run }], total: 1, offset: 0 } };
      else if (endpoint === 'action') {
        if (p.type === 'work.recheck') {
          value = { checks: work.unsettled.map(item => ({ ...item, outcome: 'settled' })) };
          work.unsettled = [];
        } else if (p.type === 'plan.change') {
          if (p.op === 'save') { const draft = taskPlanDraft(p, 'Asia/Shanghai'); plan = { ...plan, title: p.title, task_config: draft.configuration, task_authorization: p.id ? plan.task_authorization : null, schedule_spec: draft.scheduleSpec, revision: plan.revision + 1, status: 'paused', owner_enabled: false }; }
          if (p.op === 'enable') { expect(p.fingerprint).toBe('plan-fingerprint-' + plan.revision); plan.task_authorization = { ...auth(), skill: { ...auth().skill, id: plan.task_config.skillId } }; plan.status = 'active'; plan.owner_enabled = true; plan.schedule_id = 'native'; plan.revision++; }
          if (p.op === 'settings') { expect(p.fingerprint).toBe('plan-fingerprint-' + plan.revision); if (p.settings.time) plan.schedule_spec.daily.time = p.settings.time; if (p.settings.voice !== undefined) plan.voice = p.settings.voice; plan.revision++; }
          if (p.op === 'pause') { plan.status = 'paused'; plan.owner_enabled = false; plan.schedule_id = null; plan.revision++; }
          value = p.op === 'run' ? { trigger: { status: 'queued' }, run: run.run } : { plan: structuredClone(plan) };
        } else if (p.type === 'work.change') { expect(p.expectedRevision).toBe(work.revision); work.revision++; if (p.op === 'accept') work.acceptance_status = 'accepted'; value = { work: structuredClone(work) }; } else if (p.type === 'plan.delivery') value = { deliveries: run.deliveries };
        else throw Error('unexpected action ' + p.type);
      } else if (endpoint === 'digests') value = { plans: [], skills: [] };
      else if (endpoint === 'health') value = { capabilities: [wecomHealth] };
      else if (endpoint === 'memory') value = { items: [], total: 0, matched: 0 };
      else value = {};
      return { ok: true, json: async () => ({ ok: true, value: { ...value, workspaceBinding: binding } }) };
    } catch (error) { return { ok: true, json: async () => ({ ok: false, error: { message: error.message } }) }; }
  }));
  let mod, Panel; win.__ModuleLoader__ = { load: value => { mod = value; } };
  new Function('window', 'document', 'navigator', source)(win, win.document, win.navigator);
  mod.factory(() => React).apply({ effect: fn => fn(), locale: { register: () => () => {}, bind: () => key => key, resolveText: value => value[language], subscribe: () => () => {}, getSnapshot: () => language }, slots: { inject: (_name, fn) => fn(), register: (spec, view) => { if (spec.name === 'main') Panel = view; } }, uiWorkspace: { openSession: () => {} } });
  container = win.document.createElement('div'); win.document.body.append(container); root = createRoot(container); await act(async () => root.render(React.createElement(Panel)));
});
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); vi.restoreAllMocks(); });

describe('M02 管理界面', () => {
  it('WX-17 微信目标始终列为选项，不依赖微信状态的读取；选中后说明还没有在真实微信上验证的范围', async () => {
    const asked = requests.length;
    await open('定时任务'); await click(button('复盘预设'));
    expect(field('结果投递').querySelector('option[value="weixin"]')).toBeTruthy();
    // Listing the option asked nothing about WeChat's state: the form does not read the WeChat snapshot.
    expect(requests.slice(asked).filter(row => row.endpoint === 'weixin')).toHaveLength(0);
    await change(field('结果投递'), 'weixin');
    expect(field('结果投递').value).toBe('weixin');
    expect(container.textContent).toContain('相隔一天以上没有来信时的主动发送，还没有在真实微信上验证过');
    expect(requests.filter(row => row.endpoint === 'action')).toHaveLength(0);
  });
  it('WX-17 微信启用预览显示固定账号、主人和绑定版本，由本人确认后启用', async () => {
    authorizationDelivery = { channel: 'weixin', accountId: 'fixed-wx-bot', target: 'fixed-wx-owner', ownerId: 'fixed-wx-owner', generation: 'fixed-wx-generation', sessionId: 'fixed-wx-session' };
    plan.task_config.delivery.channel = 'weixin';
    await open('定时任务'); await click(button('项目晨报')); await click(button('核验并启用'));
    expect(container.textContent).toContain('微信账号：fixed-wx-bot');
    expect(container.textContent).toContain('微信明确发不出去时，同一份结果改由飞书送达并在正文开头注明');
    expect(container.textContent).toContain('接收主人：fixed-wx-owner');
    expect(container.textContent).toContain('绑定版本：fixed-wx-generation');
    expect(container.textContent).toContain('发送前仍须核验账号可用性与平台条件');
    // The preview says what has not been verified on the real platform (spec 2.23).
    expect(container.textContent).toContain('主人相隔一天以上没有来信时的主动发送，还没有在真实微信上验证过');
    expect(button('确认执行此操作').disabled).toBe(true);
    expect(requests.filter(row => row.endpoint === 'action')).toHaveLength(0);
    await click(field('确认本计划的工具、资源、目标和此项操作')); await click(button('确认执行此操作'));
    expect(requests.filter(row => row.endpoint === 'action').at(-1).payload).toMatchObject({ op: 'enable', fingerprint: 'plan-fingerprint-1', confirm: true });
  });
  it('WX-17 已有语音选择改用微信时须明确选文本，保留原渠道不会关闭语音', async () => {
    weixin = { phase: 'polling', binding: { enabled: true, account_id: 'wx-account', owner_id: 'wx-owner', generation: 'wx-generation' } };
    await open('定时任务'); await click(button('复盘预设'));
    await change(field('结果投递'), 'feishu'); await click(field('语音并附完整文本'));
    await change(field('结果投递'), 'weixin');
    expect(field('结果投递').value).toBe('feishu'); expect(field('语音并附完整文本').checked).toBe(true);
    expect(container.textContent).toContain('微信仅支持文本');
    await click(button('保留原渠道和语音'));
    expect(field('结果投递').value).toBe('feishu'); expect(field('语音并附完整文本').checked).toBe(true);
    await change(field('结果投递'), 'weixin'); await click(button('改用微信文本'));
    expect(field('结果投递').value).toBe('weixin'); expect(field('语音并附完整文本')).toBeUndefined();
    await click(button('校验并预览时间')); await click(button('保存为暂停'));
    expect(requests.filter(row => row.endpoint === 'action' && row.payload.op === 'save').at(-1).payload.delivery).toMatchObject({ channel: 'weixin', voice: false });
  });
  it('重配保持暂停，预览明确固定时区', async () => {
    plan.task_config.timeZone = 'America/New_York';
    await open('定时任务'); await click(button('项目晨报')); await click(button('重新绑定目标 · 先预览'));
    expect(container.textContent).toContain('未来触发时间 · America/New_York');
    await click(field('确认本计划的工具、资源、目标和此项操作')); await click(button('确认执行此操作'));
    expect(requests.filter(row => row.endpoint === 'action').at(-1).payload.op).toBe('rebind');
    expect(plan.owner_enabled).toBe(false);
  });
  it('JSON与参数字段共用唯一输入；无效JSON不被字段编辑覆盖', async () => {
    await open('定时任务'); await click(button('复盘预设'));
    await change(field('参数对象'), '{"title":"JSON标题","custom":"保留值"}');
    expect(field('title · 结果标题').value).toBe('JSON标题');
    await change(field('title · 结果标题'), '字段标题');
    expect(JSON.parse(field('参数对象').value)).toEqual({ title: '字段标题', custom: '保留值' });
    await change(field('参数对象'), '{'); expect(field('title · 结果标题').disabled).toBe(true);
    expect(field('参数对象').value).toBe('{');
  });
  it('目录或详情读取失败时刷新可恢复，保留表单输入', async () => {
    fault = 'skills.catalog'; await open('定时任务'); await click(button('复盘预设'));
    await change(field('名称'), '保留草稿');
    expect(field('Skill').querySelectorAll('option')).toHaveLength(1);
    fault = 'skills.inspect'; await click(managerButton('刷新'));
    expect(field('Skill').querySelectorAll('option')).toHaveLength(5);
    fault = null; await click(managerButton('刷新'));
    expect(field('名称').value).toBe('保留草稿'); expect(field('title · 结果标题')).toBeTruthy();
    expect(requests.filter(row => row.endpoint === 'skills.catalog')).toHaveLength(3);
    expect(requests.filter(row => row.endpoint === 'skills.inspect')).toHaveLength(3);
  });

  it('晨报预设使用智能规划并说明模型用量，打开表单不改旧计划', async () => {
    await open('定时任务'); await click(button('晨报预设'));
    expect(field('Skill').value).toBe('builtin:daily-planning');
    expect(field('名称').value).toBe('智能工作晨报');
    expect(container.textContent).toContain('智能工作晨报会使用模型');
    expect(plan.task_config.skillId).toBe('builtin:digest-morning');
    expect(requests.some(row => row.endpoint === 'action')).toBe(false);
  });

  it('智能晨报日期填写后清空，预览与保存恢复使用计划触发日期', async () => {
    await open('定时任务'); await click(button('晨报预设'));
    const workDate = () => field('工作日期（可选，YYYY-MM-DD；定时晨报留空）');
    await change(workDate(), '2026-11-02'); await click(button('校验并预览时间'));
    expect(requests.filter(row => row.endpoint === 'plans.draft').at(-1).payload.parameters).toEqual({ date: '2026-11-02' });
    await change(workDate(), ''); expect(button('保存为暂停').disabled).toBe(true);
    await click(button('校验并预览时间')); await click(button('保存为暂停'));
    expect(requests.filter(row => row.endpoint === 'plans.draft').at(-1).payload.parameters).toEqual({});
    expect(requests.filter(row => row.endpoint === 'action' && row.payload.op === 'save').at(-1).payload.parameters).toEqual({});
    expect(plan.task_config.parameters).toEqual({});
  });

  it('原晨报先暂停再切换，保存保留计划身份、时间与投递选择', async () => {
    plan.status = 'active'; plan.owner_enabled = true; plan.schedule_id = 'native';
    await open('定时任务'); await click(button('项目晨报'));
    expect(button('改用智能工作晨报').disabled).toBe(true);
    await click(button('暂停未来运行')); await click(button('改用智能工作晨报'));
    expect(field('Skill').value).toBe('builtin:daily-planning');
    expect(JSON.parse(field('参数对象').value)).toEqual({});
    expect(plan.task_config.skillId).toBe('builtin:digest-morning');
    await click(button('校验并预览时间')); await click(button('保存为暂停'));
    const saved = requests.filter(row => row.endpoint === 'action' && row.payload.op === 'save').at(-1).payload;
    expect(saved).toMatchObject({ id: 'plan-a', title: '项目晨报', skillId: 'builtin:daily-planning', timeZone: 'Asia/Shanghai', timing: form().timing, delivery: form().delivery });
    expect(plan.id).toBe('plan-a'); expect(plan.owner_enabled).toBe(false);
    expect(plan.task_config.skillId).toBe('builtin:daily-planning');
    await click(button('核验新 Skill 并启用'));
    expect(requests.filter(row => row.endpoint === 'plans.preview').at(-1).payload.rebind).toBe(true);
    await click(field('确认本计划的工具、资源、目标和此项操作')); await click(button('确认执行此操作'));
    expect(requests.filter(row => row.endpoint === 'action').at(-1).payload).toMatchObject({ op: 'enable', rebind: true, confirm: true, id: 'plan-a' });
    expect(plan.owner_enabled).toBe(true);
  });
  it('切换工作区后补充读取挂起也不能显示原运行摘要', async () => {
    await open('运行记录');
    const summary = () => [...container.querySelectorAll('.pa24-manager .pa24-history-metric')].find(node => node.textContent.includes('24 小时运行'))?.querySelector('strong')?.textContent;
    expect(summary()).toBe('31'); await click(button('返回卡片'));
    let release; delayed = { endpoint: 'home', promise: new Promise(resolve => { release = resolve; }) };
    binding = 'binding-b'; await act(async () => intervals.find(row => row.ms === 2500).fn());
    await open('运行记录'); expect(summary()).toBeUndefined();
    await act(async () => release({ ok: true, json: async () => ({ ok: true, value: { calendar: {}, todos: {}, review: {}, plans: {}, runs: { runs24: 0 }, workspaceBinding: binding } }) }));
  });
  it('预设统一表单先预览后保存暂停；离页保留草稿，授权确认后启用', async () => {
    await open('定时任务'); await click(button('晨报预设')); await change(field('名称'), '调整后的晨报'); expect(button('保存为暂停').disabled).toBe(true);
    await change(field('日历公司'), '甲公司'); await change(field('日历项目'), 'Manticore');
    await click(button('返回卡片')); await open('定时任务'); expect(field('名称').value).toBe('调整后的晨报'); expect(field('日历项目').value).toBe('Manticore');
    await click(button('校验并预览时间')); expect(container.textContent).toContain('未来触发时间'); await click(button('保存为暂停')); expect(plan.status).toBe('paused'); expect(plan.task_config.selectors).toEqual({ calendar: { company: '甲公司', project: 'Manticore' } });
    await click(button('核验并启用')); expect(button('确认执行此操作').disabled).toBe(true); await click(field('确认本计划的工具、资源、目标和此项操作')); await click(button('确认执行此操作'));
    expect(plan.status).toBe('active'); expect(button('编辑配置').disabled).toBe(true); await click(button('暂停未来运行')); expect(plan.status).toBe('paused');
    const actions = requests.filter(row => row.endpoint === 'action').map(row => row.payload); expect(actions.map(row => row.op)).toEqual(['save', 'enable', 'pause']); expect(actions.every(row => row.workspaceBinding === binding && row.requestId)).toBe(true);
  });
  it('跨卡进入运行记录保留计划筛选，准确分页和导出不执行业务', async () => {
    await open('定时任务'); await click(button('项目晨报')); await click(button('查看全部运行'));
    await click(container.querySelector('.pa24-history-advanced-toggle'));
    expect(field('计划标识').value).toBe('plan-a'); expect(field('时间范围').value).toBe('all'); expect(container.textContent).toContain('匹配记录 31');
    await click(button('下一页')); expect(requests.filter(row => row.endpoint === 'runs').at(-1).payload).toMatchObject({ planId: 'plan-a', offset: 20, range: 'all' });
    await click(button('导出全部筛选结果')); expect(JSON.parse(await savedBlob.text())).toMatchObject({ total: 31, planId: 'plan-a' });
    expect(requests.filter(row => row.endpoint === 'runs.export').at(-1).payload.offset).toBeUndefined(); expect(requests.some(row => row.endpoint === 'action')).toBe(false);
  });
  it.each(['failed', 'stopped', 'completed'])('业务运行 %s 缺少业务成功证据时展示投递历史且不提供补投', async status => {
    Object.assign(run.run, { mode: 'business', status, delivery_status: 'failed' });
    Object.assign(run.deliveries[0], { kind: 'work_result', businessConfirmed: false, deliveryStatus: 'failed' });
    await open('运行记录'); await click(button('查看执行与投递')); await click(button('投递'));
    expect(container.textContent).toContain('固定接收者 owner');
    expect(container.textContent).toContain('业务成功');
    expect(button('明确补投此结果')).toBeUndefined();
    expect(requests.filter(row => row.endpoint === 'action')).toHaveLength(0);
  });
  it('失败只补投，诊断先预览后下载，原交办可打开', async () => {
    await open('运行记录'); await click(button('查看执行与投递')); expect(container.querySelector('[role="dialog"]')).toBeTruthy();
    await click(button('投递')); expect(container.textContent).toContain('部分投递'); expect(container.textContent).not.toContain('结果投递：未请求');
    await click(button('明确补投此结果')); expect(requests.filter(row => row.endpoint === 'action').map(row => row.payload.type)).toEqual(['plan.delivery']);
    await click(button('诊断')); await click(button('预览脱敏诊断')); expect(savedBlob).toBeNull(); expect(container.textContent).toContain('已脱敏，请预览'); await click(button('确认下载这份诊断')); expect(await savedBlob.text()).toContain('run-a');
    await click(button('概览')); await click(button('查看原助理交办')); expect(container.textContent).toContain('原交办目标'); expect(container.textContent).toContain('原请求');
  });
  it('受限交办用当前界面语言显示元数据和裁剪原因', async () => {
    Object.assign(work, { title: '受限助理交办', restriction: 'revoked', progress: '当前权限或原依据无法核实。原内容已隐藏。',
      instruction: undefined, progress_detail: null, result: null });
    await open('运行记录'); await click(button('助理交办'));
    expect(container.textContent).toContain('受限助理交办');
    language = 'en'; await click(managerButton('刷新'));
    expect(button('View work item：Restricted work item')).toBeTruthy();
    await click(button('View work item：Restricted work item'));
    expect(container.querySelector('[role="dialog"]').textContent).toContain('The original content is hidden.');
    expect(container.querySelector('[role="dialog"]').textContent).not.toContain('原内容已隐藏');
  });
  it('原操作与上次核对结论可查，刷新不读平台，明确核对后显示补记结果', async () => {
    work.unsettled = [{ operationId: 'create-123', action: 'calendar.create', target: '团队日历', status: 'unknown', checked: { reason: '还未读全' } }];
    await open('运行记录'); await click(button('助理交办')); await click(button('查看交办详情'));
    await act(async () => intervals.filter(row => row.ms === 5000).at(-1).fn());
    expect(requests.filter(row => row.endpoint === 'action')).toHaveLength(0);
    for (const text of ['create-123', '团队日历', '还未读全']) expect(container.textContent).toContain(text);
    fault = 'action'; await click(button('现在核对'));
    expect(container.textContent).toContain('离线读取失败'); expect(button('现在核对').disabled).toBe(false);
    fault = null; await click(button('现在核对'));
    expect(requests.filter(row => row.endpoint === 'action').at(-1).payload).toEqual({ type: 'work.recheck', workId: work.id, workspaceBinding: binding, expectedRevision: work.revision });
    expect(container.textContent).toContain('已补记 1 项');
    expect(button('现在核对')).toBeUndefined();
  });

  it('交办验收绑定已查看的修订，进展刷新后清除旧确认', async () => {
    await open('运行记录'); await click(button('查看执行与投递')); await click(button('查看原助理交办'));
    await change(field('交办操作'), 'accept'); await change(field('补充、剩余工作或验收依据'), '已核对交付文件'); await click(field('确认针对这项交办执行所选操作'));
    expect(button('提交交办操作').disabled).toBe(false);
    work.revision++; await act(async () => intervals.filter(row => row.ms === 5000).at(-1).fn());
    expect(button('提交交办操作').disabled).toBe(true); expect(field('补充、剩余工作或验收依据').value).toBe('已核对交付文件');
    await click(field('确认针对这项交办执行所选操作')); await click(button('提交交办操作'));
    expect(requests.filter(row => row.endpoint === 'action').at(-1).payload).toMatchObject({ type: 'work.change', op: 'accept', expectedRevision: 2, workId: 'work-a', confirm: true });
    expect(container.textContent).toContain('已接受');
    await act(async () => intervals.filter(row => row.ms === 5000).at(-1).fn());
    expect(container.querySelector('[role="dialog"]').textContent).toContain('主人已验收');
    expect(container.querySelector('[role="dialog"]').textContent).not.toContain('真实阶段等待主人确认');
    expect(container.querySelector('[role="dialog"]').textContent).not.toContain('下一步：交付结果和出处');
    await click(button('助理交办')); await act(async () => intervals.find(row => row.ms === 2500).fn());
    const waitingMetric = [...container.querySelectorAll('.pa24-history-metric')].find(node => node.textContent.includes('待我处理'));
    expect(waitingMetric.querySelector('strong').textContent).toBe('1');
    const acceptedRow = container.querySelector('.pa24-history-work-row:not(.pa24-history-header)');
    expect(acceptedRow.children[1].textContent).toContain('主人已验收'); expect(acceptedRow.children[1].textContent).not.toContain('等待主人确认');
    expect(acceptedRow.children[2].textContent).toContain('原资料已核对'); expect(acceptedRow.children[2].textContent).not.toContain('下一步：交付结果和出处');
    expect(acceptedRow.children[3].textContent).toContain('completed');
    const acceptedBadge = [...acceptedRow.children[3].querySelectorAll('.pa24-badge')].find(node => node.textContent === '主人已验收');
    expect(acceptedBadge).toBeTruthy(); expect(acceptedBadge.querySelector('svg')).toBeTruthy(); expect(acceptedBadge.className).toContain('blue');
  });
  it('验收退回、非验收工作和未知验收状态分别呈现', async () => {
    work.acceptance_status = 'returned'; await open('运行记录'); await click(button('助理交办'));
    let row = container.querySelector('.pa24-history-work-row:not(.pa24-history-header)');
    expect(row.children[1].textContent).toContain('验收退回，待继续处理'); expect(row.children[2].textContent).toContain('下一步：交付结果和出处');
    let acceptance = [...row.children[3].querySelectorAll('.pa24-badge')].find(node => node.textContent === '验收退回');
    expect(acceptance).toBeTruthy(); expect(acceptance.querySelector('svg')).toBeTruthy(); expect(acceptance.className).toContain('amber');
    work.acceptance_required = false; work.acceptance_status = 'none'; work.status = 'running';
    work.progress_detail = { stage: '资料整理中', completed: '已保存阶段成果', next: '继续整理' };
    await act(async () => intervals.filter(row => row.ms === 5000).at(-1).fn());
    row = container.querySelector('.pa24-history-work-row:not(.pa24-history-header)');
    expect(row.children[1].textContent).toContain('资料整理中'); expect(row.children[2].textContent).toContain('已保存阶段成果'); expect(row.children[2].textContent).toContain('下一步：继续整理');
    expect([...row.children[3].querySelectorAll('.pa24-badge')].every(node => !/验收|主人/.test(node.textContent))).toBe(true);
    work.acceptance_required = true; work.status = 'completed'; work.acceptance_status = 'legacy_unknown';
    await act(async () => intervals.filter(row => row.ms === 5000).at(-1).fn());
    row = container.querySelector('.pa24-history-work-row:not(.pa24-history-header)');
    expect(row.children[1].textContent).toContain('验收状态待核验'); expect(row.children[2].textContent).toContain('下一步：核对验收记录'); expect(row.children[2].textContent).not.toContain('继续整理');
    acceptance = [...row.children[3].querySelectorAll('.pa24-badge')].find(node => node.textContent === '验收状态未知');
    expect(acceptance).toBeTruthy(); expect(acceptance.querySelector('svg')).toBeTruthy(); expect(acceptance.className).toContain('neutral'); expect(acceptance.className).not.toContain('danger'); expect(acceptance.className).not.toContain('amber');
    expect(requests.filter(row => row.endpoint === 'action')).toHaveLength(0);
  });
  it('普通 Worker 运行打开独立详情并只补投原结果', async () => {
    run.run.record_kind = 'worker'; run.inputs = [{ execution_id: 'execution', instruction: '补充的主题', status: 'adopted' }];
    await open('运行记录'); await click(button('查看执行与投递'));
    expect(container.textContent).toContain('交办执行与投递'); expect(container.textContent).toContain('补充的主题');
    await click(button('投递')); await click(button('明确补投此结果'));
    expect(requests.filter(row => row.endpoint === 'action').at(-1).payload).toMatchObject({ type: 'plan.delivery', runId: 'run-a', outboxId: 12, fingerprint: 'worker-delivery', op: 'retry' });
    expect(requests.filter(row => row.endpoint === 'worker.run').length).toBeGreaterThan(0);
  });
  it('资料直接运行及关联交办显示业务结果，折叠输入与回执不暴露授权且无通用接续', async () => {
    work.id = 'pa24-material-a'; work.acceptance_required = false; work.acceptance_status = null;
    work.instruction = JSON.stringify({ action: 'adopt_actions', noteId: 'N-1', versionId: 'N-1:v1', candidateIds: ['c-123'],
      instruction: 'private-authorization', destination: { identityKey: 'private-account' } });
    work.result = JSON.stringify({ message: '已返回原行动对象', results: [{ ok: true, reused: true, url: 'https://example.test/original-task', _authorization: { sourceSessionId: 'private-session' } }] });
    Object.assign(run.run, { record_kind: 'worker', work_item_id: work.id, instruction: work.instruction, result: work.result, snapshot: { executor: 'material-action', title: '明确执行资料候选' } });
    run.execution = null;
    await open('运行记录'); await click(button('查看执行与投递'));
    const verify = () => {
      expect(container.textContent).toContain('已返回原行动对象');
      expect(container.textContent).toContain('历史操作已记录，原对象待核对');
      expect(container.textContent).toContain('c-123');
      expect(container.textContent).not.toMatch(/private-(authorization|account|session)/);
      expect(container.querySelector('a[href="https://example.test/original-task"]')).not.toBeNull();
      for (const node of container.querySelectorAll('pre,p')) if (node.textContent.trim().startsWith('{')) {
        expect(node.closest('details')).not.toBeNull(); expect(node.closest('details').open).toBe(false);
      }
    };
    verify(); await click(button('查看原助理交办')); verify();
    expect([...field('交办操作').options].map(option => option.value)).not.toContain('continue');
    expect(requests.filter(row => row.endpoint === 'action')).toHaveLength(0);
  });
  it('未知投递先填平台证据，未收到结论不自动补投', async () => {
    run.deliveries[0].deliveries[0].outbox.status = 'unknown'; await open('运行记录'); await click(button('查看执行与投递')); await click(button('投递'));
    expect(button('明确补投此结果')).toBeUndefined(); await click(button('核对原平台是否收到')); expect(button('确认并保存投递核对').disabled).toBe(true);
    await change(field('核对依据'), '已检查原平台无此消息'); await click(button('确认并保存投递核对'));
    const actions = requests.filter(row => row.endpoint === 'action'); expect(actions).toHaveLength(1); expect(actions[0].payload).toMatchObject({ type: 'plan.delivery', op: 'review', outcome: 'not_sent', confirm: true });
  });
  it('微信计划未知投递允许本人凭据核对，无原生消息号也可确认收到', async () => {
    Object.assign(run.deliveries[0].deliveries[0], { component: 'text', outbox: { status: 'unknown', channel: 'weixin', target: 'wx-original-owner', message_id: null } });
    await open('运行记录'); await click(button('查看执行与投递')); await click(button('投递'));
    await click(button('核对原平台是否收到')); await change(field('核对结果'), 'sent');
    expect(button('确认并保存投递核对').disabled).toBe(true);
    await change(field('核对依据'), '本人已在原微信会话看到此段，平台没有消息号。');
    expect(field('原平台消息标识（选填）')).toBeTruthy();
    expect(button('确认并保存投递核对').disabled).toBe(false);
    await click(button('确认并保存投递核对'));
    expect(requests.filter(row => row.endpoint === 'action').at(-1).payload).toMatchObject({ type: 'plan.delivery', op: 'review', outcome: 'sent',
      evidence: '本人已在原微信会话看到此段，平台没有消息号。', messageId: '' });
  });
  it('微信通知受限显示原因和补投入口，本人确认收到不冒充平台接纳', async () => {
    Object.assign(run.run, { delivery_status: 'limited' });
    Object.assign(run.deliveries[0], { deliveryStatus: 'limited', deliveries: [
      { outbox_id: 12, fingerprint: 'limited-receipt', component: 'text', outbox: { status: 'limited', channel: 'weixin', target: 'wx-owner', last_error: '微信绑定已停用' } },
      { outbox_id: 13, fingerprint: 'owner-receipt', component: 'text', outbox: { status: 'sent', channel: 'weixin', target: 'wx-owner', acceptance: { basis: 'owner_visible' } } },
    ] });
    await open('运行记录'); await click(button('查看执行与投递')); await click(button('投递'));
    expect(container.textContent).toContain('投递受限'); expect(container.textContent).toContain('微信绑定已停用');
    expect(container.textContent).toContain('本人确认收到');
    await click(button('明确补投此结果'));
    expect(requests.filter(row => row.endpoint === 'action').at(-1).payload).toMatchObject({ type: 'plan.delivery', op: 'retry', outboxId: 12 });
  });
  it('运行记录列表标出经飞书回退送达的运行', async () => {
    await open('运行记录');
    expect(container.textContent.match(/经飞书回退送达/g)).toHaveLength(1);
    expect(container.querySelector('.pa24-history-status .pa24-meta')?.textContent).toBe('经飞书回退送达');
  });
  it('英文试运行详情使用本次的英文状态、标题和来源说明，保留模型正文',async () => {
    Object.assign(run.run,{trial:true, status:'completed', progress:'本次执行已完成',
      result:'只读试运行 · 未外发\n飞书原日历来源\n原始正文', resultEn:'Read-only trial\nFeishu calendar\n原始正文'});
    await open('运行记录');
    await click(button('查看执行与投递'));
    expect(container.textContent).toContain('只读试运行 · 未外发');
    language = 'en'; await click(managerButton('刷新'));
    expect(container.textContent).toContain('Read-only trial\nFeishu calendar\n原始正文');
    expect(container.textContent).not.toMatch(/本次执行已完成|只读试运行 · 未外发|飞书原日历来源/);
  });
  it.each([
    ['failed', '启动未完成：会话初始化被中断', 'The trial could not start'],
    ['needs_reconciliation', '启动未完成：超时；请核对原会话，不重复提交。', 'Check the original session'],
    ['failed', '未知执行异常甲', 'The trial failed'],
  ])('试运行 %s 详情保留诊断原文并说明如何核对 %s', async (status, progress, advice) => {
    Object.assign(run.run, { trial:true, status, progress, result:null });
    await open('运行记录');
    await click(button('查看执行与投递'));
    expect(container.textContent).toContain(progress);
    language = 'en'; await click(managerButton('刷新'));
    expect(container.textContent).toContain(advice);
    const diagnostic = [...container.querySelectorAll('details')].find(node => node.querySelector('summary')?.textContent === 'Original error');
    expect(diagnostic?.open).toBe(false);
    expect(diagnostic.querySelector('pre').textContent).toBe(progress);
  });
  it('运行列表、详情和发生记录用中英文区分晨报试送、试运行、普通手工与到点触发', async () => {
    run.planEvidence = { source: 'manual', test_delivery: true, triggerId: 'sample-trigger', runId: 'run-a', status: 'started' };
    await open('运行记录');
    const labels = () => [...container.querySelectorAll('.pa24-history-run-row .pa24-history-record-main p')].slice(0, 4)
      .map(node => node.textContent.split(' · ')[0]);
    expect(labels()).toEqual(['晨报试送', '试运行', '手工', '到点触发']);
    await click(button('查看执行与投递'));
    expect(container.querySelector('.pa24-drawer-header').textContent).toContain('晨报试送');
    expect(container.querySelector('.pa24-occurrence').textContent).toContain('晨报试送');
    language = 'en'; await click(managerButton('刷新'));
    expect(labels()).toEqual(['Test delivery', 'Trial', 'Manual', 'Scheduled']);
    expect(container.querySelector('.pa24-drawer-header').textContent).toContain('Test delivery');
    expect(container.querySelector('.pa24-occurrence').textContent).toContain('Test delivery');
  });
  it('微信未能送达而飞书顶上时，通知与两行分别说明，已回退的原行不能再补投', async () => {
    Object.assign(run.run, { delivery_status: 'sent' });
    Object.assign(run.deliveries[0], { deliveryStatus: 'sent', fallback: true, deliveries: [
      { outbox_id: 12, fingerprint: 'redirected-receipt', component: 'text', changes: [{ record: { actor: 'system', op: 'fallback', reason: '微信未能送达，改由飞书送达。' } }],
        outbox: { status: 'redirected', channel: 'weixin', target: 'wx-owner', last_error: '微信缺少本人会话的回复上下文', segment_group: 'notice', segment_index: 0 } },
      { outbox_id: 14, fingerprint: 'stand-in-receipt', component: 'text', fallback_for_outbox_id: 12, outbox: { status: 'sent', channel: 'feishu', target: 'ou_owner', segment_group: 'notice:fallback', segment_index: 0 } },
    ] });
    await open('运行记录'); await click(button('查看执行与投递'));
    await click(button('投递'));
    const text = container.textContent;
    // The delivery tab sums the run up the same way as the notice it lists.
    expect(text).toContain('当前投递状态：已送达（微信未能送达，改由飞书送达）');
    expect(text).toContain('已送达（微信未能送达，改由飞书送达）');
    expect(text).toContain('已回退到飞书，不再经微信发送。 微信未能送达，改由飞书送达。');
    expect(text).toContain('回退到飞书：原微信投递未能送达。');
    expect(button('明确补投此结果')).toBeUndefined(); expect(button('改由飞书送达')).toBeUndefined();
    expect(requests.filter(row => row.endpoint === 'action')).toHaveLength(0);
  });
  it('微信投递受限时本人可以改由飞书送达，请求只带确认不带核对结论', async () => {
    Object.assign(run.run, { delivery_status: 'limited' });
    Object.assign(run.deliveries[0], { deliveryStatus: 'limited', fallback: false, deliveries: [
      { outbox_id: 12, fingerprint: 'limited-receipt', component: 'text', outbox: { status: 'limited', channel: 'weixin', target: 'wx-owner', message_id: null, acceptance: null } },
    ] });
    await open('运行记录'); await click(button('查看执行与投递')); await click(button('投递'));
    await click(button('改由飞书送达'));
    expect(requests.filter(row => row.endpoint === 'action').at(-1).payload).toMatchObject({ type: 'plan.delivery', op: 'fallback', outboxId: 12, confirm: true });
    expect(requests.filter(row => row.endpoint === 'action').at(-1).payload).not.toHaveProperty('outcome');
    expect(container.textContent).toContain('已改为由飞书投递；是否送达看投递状态，业务不会重跑。');
    // A Feishu row of the same notice never offers the action.
    run.deliveries[0].deliveries[0].outbox = { status: 'failed', channel: 'feishu', target: 'ou_owner', message_id: null, acceptance: null };
    await open('运行记录'); await click(button('查看执行与投递')); await click(button('投递'));
    expect(button('改由飞书送达')).toBeUndefined();
  });
  it('未配置飞书主人而没有自动回退时，原行写明「未自动回退」的原因，仍保留「改由飞书送达」', async () => {
    Object.assign(run.run, { delivery_status: 'limited' });
    Object.assign(run.deliveries[0], { deliveryStatus: 'limited', fallback: false, deliveries: [
      { outbox_id: 12, fingerprint: 'blocked-receipt', component: 'text', changes: [{ record: { actor: 'system', op: 'fallback_blocked', reason: '微信未能送达，且未配置飞书主人，无法回退。' } }],
        outbox: { status: 'limited', channel: 'weixin', target: 'wx-owner', message_id: null, acceptance: null } },
    ] });
    await open('运行记录'); await click(button('查看执行与投递')); await click(button('投递'));
    expect(container.textContent).toContain('未自动回退：微信未能送达，且未配置飞书主人，无法回退。');
    // The owner's choice stays available: once a Feishu owner is configured, it goes through from here.
    expect(button('改由飞书送达')).toBeDefined(); expect(button('明确补投此结果')).toBeDefined();
    // The owner handled the row since; the record is history, not the current state.
    run.deliveries[0].deliveries[0].changes.push({ record: { actor: 'owner', op: 'retry' } });
    await open('运行记录'); await click(button('查看执行与投递')); await click(button('投递'));
    expect(container.textContent).not.toContain('未自动回退'); expect(button('改由飞书送达')).toBeDefined();
  });
  it('受阻记录之后这一段经微信送出，页面不再把旧原因当作现状', async () => {
    Object.assign(run.run, { delivery_status: 'sent' });
    Object.assign(run.deliveries[0], { deliveryStatus: 'sent', fallback: false, deliveries: [
      { outbox_id: 13, fingerprint: 'sent-after-blocked', component: 'text', changes: [{ record: { actor: 'system', op: 'fallback_blocked', reason: '微信未能送达，且未配置飞书主人，无法回退。' } }],
        outbox: { status: 'sent', channel: 'weixin', target: 'wx-owner', message_id: 'wx-1', acceptance: null, segment_group: 'notice', segment_index: 1 } },
    ] });
    await open('运行记录'); await click(button('查看执行与投递')); await click(button('投递'));
    expect(container.textContent).toContain('wx-1');
    expect(container.textContent).not.toContain('未自动回退'); expect(container.textContent).not.toContain('未配置飞书主人');
    expect(button('改由飞书送达')).toBeUndefined(); expect(button('明确补投此结果')).toBeUndefined();
  });
  it('同一筛选手动刷新失败保留旧结果；筛选改变后不冒充新匹配', async () => {
    await open('运行记录'); expect(container.textContent).toContain('匹配记录 31');
    fault = 'runs'; await click(managerButton('刷新')); expect(container.textContent).toContain('离线读取失败'); expect(container.textContent).toContain('匹配记录 31');
    await change(field('标题、摘要或标识'), '新筛选'); expect(container.textContent).not.toContain('匹配记录 31');
    fault = null; await click(button('返回卡片')); await open('定时任务'); expect(container.textContent).toContain('匹配计划 1');
    fault = 'plans'; await click(managerButton('刷新')); expect(container.textContent).toContain('离线读取失败'); expect(container.textContent).toContain('匹配计划 1');
    await change(field('搜索计划'), '新计划'); expect(container.textContent).not.toContain('匹配计划 1');
    fault = 'snapshot'; await click(managerButton('刷新')); expect(container.textContent).toContain('连接暂时中断');
  });
  it('错误和无匹配分开，切换工作区不接纳旧列表', async () => {
    fault = 'runs'; await open('运行记录'); expect(container.textContent).toContain('离线读取失败'); expect(container.textContent).not.toContain('匹配记录 0');
    fault = null; await click(managerButton('刷新')); await change(field('标题、摘要或标识'), '无匹配'); expect(container.textContent).toContain('当前筛选没有记录');
    let release; delayed = { endpoint: 'runs', promise: new Promise(resolve => { release = resolve; }) }; await change(field('标题、摘要或标识'), '项目');
    binding = 'binding-b'; await act(async () => intervals.find(row => row.ms === 2500).fn());
    await act(async () => release({ ok: true, json: async () => ({ ok: true, value: { rows: [{ id: 'old', title: '旧工作区敏感资料' }], total: 1, workspaceBinding: 'binding-a' } }) }));
    expect(container.textContent).not.toContain('旧工作区敏感资料');
  });
  it('摘要与桌面计划行使用真实下次运行，分组表单和固定操作栏保留预览流程', async () => {
    plan.task_config.timeZone = 'America/New_York';
    await open('定时任务');
    expect(container.querySelector('.pa24-plan-metrics')).toBeTruthy();
    expect(container.querySelector('.pa24-plan-row.pa24-plan-header')).toBeTruthy();
    expect(container.querySelector('.pa24-plan-metrics').textContent).toContain('下一次运行');
    await click(managerButton('刷新'));
    expect(container.textContent).toContain('America/New_York');
    await click(button('晨报预设'));
    expect(container.querySelectorAll('.pa24-form-section')).toHaveLength(3);
    expect(container.querySelector('.pa24-form-actions')).toBeTruthy();
    expect(button('保存为暂停').disabled).toBe(true);
    await click(button('校验并预览时间'));
    expect(container.textContent).toContain('未来触发时间');
    expect(container.textContent).toContain('结果、投递与授权');
  });
  it('计划行分别呈现状态、执行、投递和执行时间', async () => {
    plan.recentRun = { status: 'completed', delivery_status: 'partial', created_at: '2001-02-03T04:05:06.000Z' };
    await open('定时任务');
    const cells = container.querySelectorAll('.pa24-plan-row:not(.pa24-plan-header) .pa24-plan-cell');
    expect(container.querySelector('.pa24-plan-header').textContent).toContain('最近执行');
    expect(cells).toHaveLength(4);
    expect(cells[2].textContent).toContain('已暂停');
    expect(cells[3].textContent).toContain('最近执行');
    expect(cells[3].textContent).toContain('投递：');
    expect(cells[3].textContent).toContain('2001');
  });
  it('旧启用计划列表使用 schedule_spec 的固定时区', async () => {
    plan.task_config = null; plan.schedule_spec = { daily: { time: '08:30:00', time_zone: 'Asia/Tokyo' } };
    plan.status = 'active'; plan.owner_enabled = true; plan.nextTimes = ['2001-01-01T00:00:00.000Z'];
    await open('定时任务');
    const expected = new Date(plan.nextTimes[0]).toLocaleString('zh-CN', { timeZone: 'Asia/Tokyo', hour12: false });
    expect(container.querySelector('.pa24-plan-row:not(.pa24-plan-header)').textContent).toContain(expected);
  });
  it('无匹配和回收站空态不渲染无意义分页', async () => {
    await open('定时任务'); await change(field('搜索计划'), '不存在的计划');
    expect(container.textContent).toContain('没有匹配的计划');
    expect(button('上一页')).toBeUndefined();
    await change(field('搜索计划'), ''); await change(field('计划状态'), 'recycled');
    expect(container.textContent).toContain('回收站为空');
    expect(button('上一页')).toBeUndefined();
  });
  it('空计划总览使用专用图标和中性空态，不冒充健康', async () => {
    await click(container.querySelector('#pa24-tab-work'));
    plan.empty = true; await click(button('刷新'));
    const card = [...container.querySelectorAll('.pa24-cap')].find(node => node.textContent.includes('时间 + Skill'));
    expect(card.textContent).toContain('暂无计划');
    expect(card.textContent).not.toContain('正常');
    expect(card.textContent).not.toContain('暂无已核验触发时间');
    expect(card.querySelector('svg path').getAttribute('d')).toContain('M8 2v4m8-4v4');
  });
  it('预览错误进入固定操作栏，失败后不能沿用旧预览保存', async () => {
    await open('定时任务'); await click(button('晨报预设')); await click(button('校验并预览时间'));
    expect(button('保存为暂停').disabled).toBe(false);
    fault = 'plans.draft'; await click(button('校验并预览时间'));
    const actions = container.querySelector('.pa24-form-actions');
    expect(actions.querySelector('[role="alert"]').textContent).toContain('离线读取失败');
    expect(actions.textContent).toContain('请先校验并预览时间');
    expect(button('保存为暂停').disabled).toBe(true);
  });
  it('编辑计划时，详情启用错误不归入表单固定栏', async () => {
    await open('定时任务'); await click(button('项目晨报')); await click(button('编辑配置'));
    fault = 'plans.preview'; await click(button('核验并启用'));
    expect(container.querySelector('.pa24-form-actions [role="alert"]')).toBeNull();
    expect(container.querySelector('.pa24-manager > [role="alert"]').textContent).toContain('离线读取失败');
  });
  it('旧简报只进入兼容与历史，不形成第二套计划空态', async () => {
    await open('定时任务');
    expect(container.textContent).toContain('兼容与历史');
    expect(container.textContent).not.toContain('还没有周期服务计划');
    expect(container.textContent).not.toContain('对24私助说「开启晨报」');
  });
  it('旧简报历史沿原计划进入旧档案', async () => {
    plan.legacyHistory = [{ id: 'occurrence-a', report: '历史完整结果' }];
    await open('定时任务'); await click(button('项目晨报')); await click(button('查看旧简报历史'));
    expect(requests.filter(row => row.endpoint === 'runs').at(-1).payload).toMatchObject({ kind: 'legacy', planId: 'plan-a', range: 'all' });
  });
  it('三个主视图独立统计，执行与投递分列，键盘导航和真实交办投影一致', async () => {
    await open('运行记录');
    const tabs = container.querySelector('[aria-label="运行档案主视图"]');
    expect(tabs.querySelectorAll('[role="tab"]')).toHaveLength(3); expect(tabs.textContent).not.toContain('旧简报');
    expect(container.querySelectorAll('.pa24-history-metric')).toHaveLength(4);
    const second = container.querySelectorAll('.pa24-history-run-row:not(.pa24-history-header)')[1];
    expect(second.children[2].textContent).toContain('历史未记录'); expect(second.children[3].textContent).toContain('执行已结束'); expect(second.children[4].textContent).toContain('投递失败');
    const press = async (node, key) => { await act(async () => node.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))); };
    const runsTab = container.querySelector('#pa24-history-tab-runs'); runsTab.focus(); await press(runsTab, 'ArrowRight');
    expect(win.document.activeElement.id).toBe('pa24-history-tab-work'); expect(container.querySelector('#pa24-history-tab-work').getAttribute('aria-selected')).toBe('true');
    expect(container.querySelectorAll('.pa24-history-metric')).toHaveLength(3);
    const workRow = container.querySelector('.pa24-history-work-row:not(.pa24-history-header)');
    expect(workRow.textContent).toContain('关联 2 次运行'); expect(workRow.children[1].textContent).toContain('交付待主人验收'); expect(workRow.children[2].textContent).toContain('原资料已核对'); expect(workRow.children[2].textContent).toContain('下一步：等待主人验收');
    const pendingBadge = [...workRow.querySelectorAll('.pa24-badge')].find(node => node.textContent === '待主人验收');
    expect(pendingBadge).toBeTruthy(); expect(pendingBadge.querySelector('svg')).toBeTruthy(); expect(pendingBadge.className).toContain('amber');
    expect([...container.querySelectorAll('.pa24-history-metric')].some(node => node.textContent.includes('24 小时执行失败'))).toBe(false);
    await click(button('查看交办详情')); await act(async () => intervals.filter(row => row.ms === 5000).at(-1).fn());
    expect(container.querySelector('[role="dialog"]').textContent).toContain('真实阶段'); await click(button('关闭详情'));
    await press(container.querySelector('#pa24-history-tab-work'), 'ArrowRight');
    expect(container.querySelectorAll('.pa24-history-metric')).toHaveLength(2); expect(container.querySelector('.pa24-history-event-row:not(.pa24-history-header)').textContent).toContain('同一计划已有运行在执行');
    expect([...container.querySelectorAll('.pa24-history-metric')].some(node => node.textContent.includes('进行中交办'))).toBe(false);
    await click(button('核对未执行原记录')); expect(requests.filter(row => row.endpoint === 'skills.run').at(-1).payload.runId).toBe('run-a'); await click(button('关闭详情'));
    await press(container.querySelector('#pa24-history-tab-events'), 'Home'); expect(container.querySelector('#pa24-history-tab-runs').getAttribute('aria-selected')).toBe('true');
  });
  it('未执行事件保留并可选接续来源', async () => {
    await open('运行记录'); await click(container.querySelector('.pa24-history-advanced-toggle'));
    await change(field('发起来源'), 'continuation'); await click(button('未执行事件'));
    expect(field('发起来源').value).toBe('continuation');
    expect([...field('发起来源').options].some(option => option.value === 'continuation' && option.textContent === '接续')).toBe(true);
    expect(requests.filter(row => row.endpoint === 'runs').at(-1).payload).toMatchObject({ kind: 'events', source: 'continuation', offset: 0 });
    expect(requests.filter(row => row.endpoint === 'action')).toHaveLength(0);
  });
  it('投递实际失败与待核对分开呈现，未知不使用失败红也不增加统计卡', async () => {
    await open('运行记录');
    const failed = [...container.querySelectorAll('.pa24-history-metric')].find(node => node.textContent.includes('24 小时投递失败'));
    expect(failed.querySelector('strong').textContent).toBe('1'); expect(failed.className).toContain('danger');
    const unknown = [...container.querySelectorAll('.pa24-history-scope .pa24-badge')].find(node => node.textContent.includes('24 小时投递待核对'));
    expect(unknown).toBeTruthy(); expect(unknown.textContent).toContain('2'); expect(unknown.className).toContain('amber'); expect(unknown.className).not.toContain('danger');
    expect(container.querySelectorAll('.pa24-history-metric')).toHaveLength(4);
    expect(container.querySelector('.pa24-run-history').textContent).toContain('未知不计入投递失败，仍保留在全量待处理');
    await click(button('返回卡片'));
    const card = [...container.querySelectorAll('.pa24-cap')].find(node => node.textContent.includes('执行 · 投递 · 助理交办'));
    expect(card.textContent).toContain('24 小时投递待核对'); expect(card.textContent).toContain('24 小时投递失败');
  });
  it('高级筛选显示有效数量，视图切换清理不支持字段、页码归零并关闭详情', async () => {
    await open('定时任务'); await click(button('项目晨报')); await click(button('查看全部运行')); await click(container.querySelector('.pa24-history-advanced-toggle'));
    await change(field('交办标识'), 'work-a'); await change(field('Skill ID'), 'builtin:digest-morning'); await change(field('版本标识'), 'v1');
    await change(field('发起来源'), 'schedule'); await change(field('投递状态'), 'failed'); await change(field('当前状态'), 'completed');
    expect(container.querySelector('.pa24-history-advanced-toggle .pa24-badge').textContent).toBe('6');
    await click(button('下一页')); await click(button('查看执行与投递')); expect(container.querySelector('[role="dialog"]')).toBeTruthy();
    await click(button('助理交办')); expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(requests.filter(row => row.endpoint === 'runs').at(-1).payload).toMatchObject({ kind: 'work', offset: 0, planId: 'plan-a', workId: 'work-a', skillId: 'builtin:digest-morning', status: 'completed' });
    const workFilter = requests.filter(row => row.endpoint === 'runs').at(-1).payload;
    expect(workFilter.source).toBeUndefined(); expect(workFilter.deliveryStatus).toBeUndefined(); expect(workFilter.versionId).toBeUndefined();
    expect(container.querySelector('.pa24-history-advanced-toggle .pa24-badge').textContent).toBe('3');
    await click(button('未执行事件')); expect(requests.filter(row => row.endpoint === 'runs').at(-1).payload).toMatchObject({ kind: 'events', offset: 0, planId: 'plan-a', workId: 'work-a', skillId: 'builtin:digest-morning' });
    expect(requests.filter(row => row.endpoint === 'runs').at(-1).payload.status).toBeUndefined();
    await click([...container.querySelectorAll('summary')].find(node => node.textContent === '兼容与历史')); await click(button('查看旧简报档案'));
    const legacyFilter = requests.filter(row => row.endpoint === 'runs').at(-1).payload;
    expect(legacyFilter).toMatchObject({ kind: 'legacy', offset: 0, planId: 'plan-a' }); expect(legacyFilter.workId).toBeUndefined(); expect(legacyFilter.skillId).toBeUndefined(); expect(legacyFilter.source).toBeUndefined();
    expect(container.querySelector('.pa24-history-advanced-toggle .pa24-badge').textContent).toBe('1');
  });
  it('Drawer 标题、初始焦点、焦点圈定、Esc 与焦点归还正确，关闭不发起业务操作', async () => {
    await open('运行记录'); const opener = button('查看执行与投递'); opener.focus(); await click(opener);
    const dialog = container.querySelector('[role="dialog"]'); expect(dialog.getAttribute('aria-modal')).toBe('true'); expect(dialog.querySelector('h2').textContent).toBe('项目晨报');
    const close = button('关闭详情'); expect(win.document.activeElement).toBe(close);
    const focusable = [...dialog.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])')]
      .filter(node => !node.closest('[hidden]') && !(node.closest('details:not([open])') && node.tagName !== 'SUMMARY'));
    const last = focusable.at(-1), press = async (node, key, shiftKey = false) => { await act(async () => node.dispatchEvent(new win.KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }))); };
    last.focus(); await press(last, 'Tab'); expect(win.document.activeElement).toBe(close);
    await press(close, 'Tab', true); expect(win.document.activeElement).toBe(last);
    await press(close, 'Escape'); expect(container.querySelector('[role="dialog"]')).toBeNull(); expect(win.document.activeElement).toBe(opener);
    expect(requests.filter(row => row.endpoint === 'action')).toHaveLength(0);
    await click(opener); await click(button('关闭详情')); expect(container.querySelector('[role="dialog"]')).toBeNull(); expect(win.document.activeElement).toBe(opener);
    expect(run.run.status).toBe('completed'); expect(requests.filter(row => row.endpoint === 'action')).toHaveLength(0);
  });
  it('筛选变化关闭 Drawer，但不停止或改写运行', async () => {
    await open('运行记录'); await click(button('查看执行与投递')); expect(container.querySelector('[role="dialog"]')).toBeTruthy();
    await change(field('标题、摘要或标识'), '项目'); expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(requests.filter(row => row.endpoint === 'runs').at(-1).payload).toMatchObject({ query: '项目', offset: 0 });
    expect(run.run.status).toBe('completed'); expect(requests.filter(row => row.endpoint === 'action')).toHaveLength(0);
  });
  it('交办 Drawer 读取失败明确呈现并可在原工作区重试', async () => {
    fault = 'work.inspect'; await open('运行记录'); await click(button('助理交办')); await click(button('查看交办详情'));
    await act(async () => intervals.filter(row => row.ms === 5000).at(-1).fn());
    expect(container.querySelector('[role="dialog"] [role="alert"]').textContent).toContain('离线读取失败');
    expect(container.querySelector('[role="dialog"]').textContent).not.toContain('正在读取交办');
    fault = null; await click(button('重试交办读取')); await act(async () => intervals.filter(row => row.ms === 5000).at(-1).fn());
    expect(container.querySelector('[role="dialog"]').textContent).toContain('真实阶段'); expect(container.querySelector('[role="dialog"] [role="alert"]')).toBeNull();
    expect(requests.filter(row => row.endpoint === 'action')).toHaveLength(0);
  });
  it('空运行档案使用独立 History 与中性状态，不冒充健康或故障', async () => {
    await click(container.querySelector('#pa24-tab-work'));
    emptyHistory = true; await click(button('刷新'));
    const card = [...container.querySelectorAll('.pa24-cap')].find(node => node.textContent.includes('执行 · 投递 · 助理交办'));
    expect(card.textContent).toContain('暂无档案'); expect(card.textContent).toContain('暂无运行档案'); expect(card.textContent).not.toContain('正常');
    expect(card.querySelector('svg path').getAttribute('d')).toContain('M3 12a9 9');
    await open('运行记录'); const blank = container.querySelector('.pa24-run-history .pa24-empty');
    expect(blank.textContent).toContain('此类档案尚无记录'); expect(blank.textContent).toContain('普通查看不会启动运行'); expect(blank.querySelector('svg path').getAttribute('d')).toContain('M3 12a9 9');
    expect(requests.filter(row => row.endpoint === 'action')).toHaveLength(0);
  });
});

for (const legacy of [false, true]) it(`F50 ${legacy ? '旧' : '通用'}启用计划可只改时间，预览与确认保留语音和其他字段`, async () => {
  if (legacy) { plan.kind = 'morning'; plan.task_config = null; plan.task_authorization = null; }
  plan.status = 'active'; plan.owner_enabled = !legacy; plan.schedule_id = 'original-native'; plan.voice = true;
  await open('定时任务'); await click(button('项目晨报'));
  if (legacy) expect(container.textContent).toContain('旧计划可继续使用，无需迁移');
  await change(field('时刻'), '10:30'); await click(button('预览时间与语音调整'));
  expect(plan.schedule_spec.daily.time).toBe('09:00:00');
  expect(button('确认执行此操作').disabled).toBe(true);
  await click(field('确认本计划的工具、资源、目标和此项操作')); await click(button('确认执行此操作'));
  expect(plan).toMatchObject({ id: 'plan-a', status: 'active', schedule_id: 'original-native', voice: true });
  expect(requests.find(row => row.endpoint === 'action' && row.payload.op === 'settings').payload).toMatchObject({ id: 'plan-a', expectedRevision: 1, settings: { time: '10:30' }, confirm: true });
  expect(plan.task_config === null).toBe(legacy);
});
it('F50 调整预览失败不显示可确认操作，旧计划历史使用正确类别', async () => {
  plan.kind = 'morning'; plan.task_config = null; plan.task_authorization = null;
  await open('定时任务'); await click(button('项目晨报')); await change(field('时刻'), '10:30');
  fault = 'plans.settings-preview'; await click(button('预览时间与语音调整'));
  expect(container.textContent).toContain('离线读取失败'); expect(button('确认执行此操作')).toBeUndefined();
  fault = null; await click(button('查看全部运行'));
  expect(requests.filter(row => row.endpoint === 'runs').at(-1).payload).toMatchObject({ kind: 'legacy', planId: 'plan-a', range: 'all' });
});

it('F50 英文预览读取服务端英文提示，保留原计划核验与调整', async () => {
  plan.kind = 'morning'; plan.task_config = null; plan.task_authorization = null;
  await open('定时任务'); await click(button('项目晨报'));
  language = 'en'; await click(managerButton('刷新'));
  await click(button('Verify and enable'));
  expect(container.textContent).toContain('Current targets verified'); expect(container.textContent).not.toContain('已核验当前目标');
  await change(field('Time'), '10:30'); await click(button('Preview timing and voice changes'));
  expect(container.textContent).toContain('Current targets verified'); expect(container.textContent).not.toContain('已核验当前目标');
});

it('英文健康报告显示企微尚未检查及只读指引，不误报故障', async () => {
  language = 'en';
  await click(container.querySelector('#pa24-tab-ops'));
  await click([...container.querySelectorAll('button')].find(node => node.getAttribute('aria-label')?.endsWith('Full-app health check')));
  const wecom = [...container.querySelectorAll('.pa24-ready-item')].find(node => node.querySelector('strong')?.textContent === 'WeCom CLI');
  expect(wecom?.textContent).toContain('No access check result is available');
  expect(wecom?.textContent).toContain('action=wecom_check');
  expect(wecom?.textContent).not.toContain('operation could not be completed');
});

it.each([
  ['fault', 'error', 'The saved WeCom check found a problem'],
  ['stale', 'warn', 'The saved WeCom check is out of date'],
  ['partial', 'warn', 'Full WeCom access has yet to be confirmed'],
  ['verified', 'ok', 'The saved read-only WeCom check passed'],
])('英文健康报告保留重开后的企微证据状态 %s', async (state, capabilityState, message) => {
  language = 'en';
  wecomHealth = { id: 'wecom-cli', state: capabilityState, message: '企微只读检查已有保存结果', detail: { state } };
  await click(container.querySelector('#pa24-tab-ops'));
  await click([...container.querySelectorAll('button')].find(node => node.getAttribute('aria-label')?.endsWith('Full-app health check')));
  const wecomCard = () => [...container.querySelectorAll('.pa24-ready-item')].find(node => node.querySelector('strong')?.textContent === 'WeCom CLI');
  await click([...wecomCard().closest('section').querySelectorAll('button')].find(node => node.textContent === 'Refresh'));
  const wecom = wecomCard();
  expect(wecom?.textContent).toContain(message);
  expect(wecom?.textContent).not.toContain('No access check result is available');
});

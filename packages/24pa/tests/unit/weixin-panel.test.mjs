import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { Window } from 'happy-dom';
import { DEFAULT_CONFIG } from '../../lib/config.js';
let React, act, createRoot, win, root, container, requests, state, offline, language;
const source = await readFile(new URL('../../client.js', import.meta.url), 'utf8');
beforeAll(async () => {
  win = new Window({ url: 'http://localhost/' });
  for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Event', 'MouseEvent', 'localStorage']) vi.stubGlobal(key, key === 'window' ? win : win[key]);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); React = await import('react'); ({ act } = React); ({ createRoot } = await import('react-dom/client'));
});
const button = text => [...container.querySelectorAll('button')].find(node => node.textContent === text);
const click = async node => { expect(node).toBeTruthy(); await act(async () => node.click()); };
const field = text => [...container.querySelectorAll('label')].find(node => node.textContent.includes(text))?.querySelector('input');
beforeEach(async () => {
  language = 'zh'; offline = false; requests = []; win.localStorage.clear();
  state = { binding: null, bindings: [], phase: 'unbound', loginPhase: 'idle', candidate: null, verified: false, inbox: [], deliveries: [], workspaceBinding: 'binding-a' };
  vi.spyOn(globalThis, 'setInterval').mockReturnValue(1); vi.spyOn(globalThis, 'clearInterval').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    const req = JSON.parse(init.body); requests.push(req); let value = {};
    if (req.endpoint === 'snapshot') value = { workspace: { path: '/wx-test', config: DEFAULT_CONFIG }, workspaceBinding: 'binding-a', work: [], outbox: [], readiness: { items: [] }, weixin: state };
    if (req.endpoint === 'weixin') {
      if (offline) return { ok: true, json: async () => ({ ok: false, error: { message: '微信状态读取离线' } }) };
      value = structuredClone(state);
    }
    if (req.endpoint === 'action' && req.payload.type === 'weixin.change') {
      if (req.payload.action === 'login') Object.assign(state, { loginPhase: 'candidate', candidate: { id: 'candidate', accountId: 'test-bot', ownerId: 'test-owner' } });
      value = req.payload.action === 'preview' ? { workspaceBinding: 'binding-a', previewId: 'preview-a', action: req.payload.op ?? 'activate', candidate: state.candidate, sessionMissing: req.payload.op === 'rebuild',
        ...(req.payload.op === 'rebuild' ? { credentials: state.rebuildCredentials ?? 'present' } : {}),
        impact: req.payload.op === 'rebuild' ? { inbox: [], work: [], deliveries: [], unknown: [] } : { inbox: ['original-input'], work: [], deliveries: [3], unknown: [3] } } : structuredClone(state);
    }
    return { ok: true, json: async () => ({ ok: true, value }) };
  }));
  let mod, Panel; win.__ModuleLoader__ = { load: value => { mod = value; } };
  new Function('window', 'document', 'navigator', source)(win, win.document, win.navigator);
  mod.factory(() => React).apply({ effect: fn => fn(), locale: { register: () => () => {}, bind: () => key => key, resolveText: value => value[language], subscribe: () => () => {}, getSnapshot: () => language },
    slots: { inject: (_name, fn) => fn(), register: (spec, view) => { if (spec.name === 'main') Panel = view; } }, uiWorkspace: { openSession: () => {} } });
  container = win.document.createElement('div'); win.document.body.append(container); root = createRoot(container); await act(async () => root.render(React.createElement(Panel)));
  await click(container.querySelector('#pa24-tab-setup'));
  await click([...container.querySelectorAll('button')].find(node => node.getAttribute('aria-label')?.endsWith('：微信 ClawBot')));
});
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); vi.restoreAllMocks(); });
it('查看未绑定状态不发起登录，候选身份与影响预览后才可明确启用', async () => {
  expect(container.textContent).toContain('尚未绑定'); expect(requests.filter(row => row.endpoint === 'action')).toEqual([]);
  await click(button('扫码绑定微信')); expect(container.textContent).toContain('test-owner');
  await click(button('预览启用此身份')); expect(container.textContent).toContain('1 条输入'); expect(container.textContent).toContain('1 条发送待核对');
  expect(button('确认应用').disabled).toBe(true); await click(field('我已核对身份与上述影响')); await click(button('确认应用'));
  expect(requests.at(-1).payload).toMatchObject({ action: 'apply', previewId: 'preview-a', confirm: true, workspaceBinding: 'binding-a' });
});
it('未知投递只能核对收到或明确补投，保留原身份与修订并要求本人依据', async () => {
  state.deliveries = [{ id: 13, revision: 4, binding_generation: 'original-generation', status: 'unknown', target: 'original-owner', content: { text: '原业务结果' }, association: { workItemId: 'work-original' } }];
  await click(button('刷新状态')); expect(container.textContent).toContain('original-owner'); expect(button('放弃未发送投递')).toBeUndefined();
  // A reply to an input names that input and its work item, and nothing about a plan.
  expect(container.textContent).toContain('原消息'); expect(container.textContent).toContain('work-original'); expect(container.textContent).not.toContain('原计划');
  await click(button('我已收到')); expect(button('保存核对').disabled).toBe(true);
  await act(async () => { const input = field('本人核对依据'); Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(input, '本人已看到原文'); input.dispatchEvent(new win.Event('input', { bubbles: true })); });
  await click(field('我已核对原记录')); await click(button('保存核对'));
  expect(requests.at(-1).payload).toMatchObject({ action: 'delivery', op: 'received', id: 13, revision: 4, generation: 'original-generation', evidence: '本人已看到原文', confirm: true });
});
it('受限计划通知可核对后放弃，显示原计划关联并区分本人确认收到', async () => {
  state.deliveries = [
    { id: 21, revision: 3, binding_generation: 'original-generation', status: 'limited', target: 'original-owner',
      content: { text: '原计划结果' }, last_error: '原微信绑定已停止', association: { planId: 'original-plan', skillRunId: 'original-run', noticeId: 'original-notice' } },
    { id: 22, revision: 5, binding_generation: 'original-generation', status: 'sent', target: 'original-owner',
      content: { text: '本人已收到的结果' }, acceptance: { basis: 'owner_visible' } },
  ];
  await click(button('刷新状态'));
  expect(button('核对后补投')).toBeTruthy(); expect(button('放弃未发送投递')).toBeTruthy();
  expect(container.textContent).toContain('original-plan'); expect(container.textContent).toContain('original-run'); expect(container.textContent).toContain('original-notice');
  // A plan result has no input or work item to name: those two rows are not shown as "not configured".
  const limited = [...container.querySelectorAll('article')].find(node => node.textContent.includes('原计划结果'));
  expect(limited.textContent).toContain('原计划'); expect(limited.textContent).not.toContain('原消息'); expect(limited.textContent).not.toContain('原交办');
  const received = [...container.querySelectorAll('article')].find(node => node.textContent.includes('本人已收到的结果'));
  expect(received.textContent).toContain('本人确认收到'); expect(received.textContent).not.toContain('平台已接收'); expect(received.querySelectorAll('button')).toHaveLength(0);
  await click(button('放弃未发送投递')); expect(button('保存核对').disabled).toBe(true);
  await act(async () => { const input = field('本人核对依据'); Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(input, '本次通知不再需要，保留原结果'); input.dispatchEvent(new win.Event('input', { bubbles: true })); });
  await click(field('我已核对原记录')); await click(button('保存核对'));
  expect(requests.at(-1).payload).toMatchObject({ action: 'delivery', op: 'abandon', id: 21, revision: 3, generation: 'original-generation', evidence: '本次通知不再需要，保留原结果', confirm: true });
});
it('离线不显示仍在收信，二维码隐藏且写操作停用；刷新恢复', async () => {
  Object.assign(state, { phase: 'polling', qrImage: 'data:image/png;base64,test', loginPhase: 'wait' });
  await click(button('刷新状态')); expect(container.querySelector('img')).toBeTruthy();
  offline = true; await click(button('刷新状态'));
  expect(container.textContent).toContain('状态读取失败'); expect(container.querySelector('img')).toBeNull(); expect(button('扫码绑定微信').disabled).toBe(true);
  offline = false; await click(button('刷新状态')); expect(button('扫码绑定微信').disabled).toBe(false);
});
it('英文入口和状态有对应文案，按钮保留原生键盘语义', async () => {
  language = 'en'; await click(button('刷新状态'));
  expect(container.textContent).toContain('WeChat ClawBot'); expect(container.textContent).toContain('Not bound'); expect(button('Bind WeChat').tagName).toBe('BUTTON');
  expect(container.querySelector('[data-testid="weixin-detail"] svg').getAttribute('aria-hidden')).toBe('true');
});
it('接入会话文件缺失：说明缺的是什么，预览重建写明历史无法找回，应用后显示重建时间（#314）', async () => {
  state.binding = { generation: 'generation-a', account_id: 'test-bot', owner_id: 'test-owner', state: 'active', enabled: true, session_id: 'pa24-weixin-missing', last_received_at: null, last_sent_at: null };
  state.phase = 'error'; state.errorKind = 'session_missing';
  state.error = '微信接入会话 pa24-weixin-missing 的持久文件缺失，入口未启动；绑定已保存。凭据完好：可在电脑端预览并确认「重建会话」，沿用原绑定与凭据新建空白会话（原会话的历史无法找回）；或预览解绑后重新扫码。';
  await click(button('刷新状态'));
  expect(container.textContent).toContain('pa24-weixin-missing 的持久文件缺失'); expect(container.textContent).not.toContain('此前的会话历史缺失');
  await click(button('预览重建会话'));
  expect(requests.at(-1).payload).toMatchObject({ action: 'preview', op: 'rebuild', workspaceBinding: 'binding-a' });
  expect(container.textContent).toContain('0 条未结投递'); expect(container.textContent).toContain('原接入会话的历史已缺失，无法找回');
  expect(container.textContent).not.toContain('同一身份续期会保留原会话');
  expect(button('确认应用').disabled).toBe(true); await click(field('我已核对身份与上述影响')); await click(button('确认应用'));
  expect(requests.at(-1).payload).toMatchObject({ action: 'apply', previewId: 'preview-a', confirm: true });
  // After the rebuild the binding is the same and says when its session was rebuilt; the way back is no longer offered.
  Object.assign(state, { phase: 'polling', error: null, errorKind: null }); state.binding.session_rebuilt_at = '2026-12-01T10:00:00.000Z';
  await click(button('刷新状态'));
  expect(container.textContent).toContain('重建；此前的会话历史缺失'); expect(button('预览重建会话')).toBeUndefined();
});
it('英文界面按错误类别说明入口缺的是什么（会话缺失按凭据状态分句），不落成通用句', async () => {
  language = 'en';
  state.binding = { generation: 'generation-a', account_id: 'test-bot', owner_id: 'test-owner', state: 'active', enabled: true, session_id: 'pa24-weixin-missing', last_received_at: null, last_sent_at: null };
  state.phase = 'error'; state.errorKind = 'session_missing';
  state.error = '微信接入会话 pa24-weixin-missing 的持久文件缺失，入口未启动；绑定已保存。凭据完好：可在电脑端预览并确认「重建会话」，沿用原绑定与凭据新建空白会话（原会话的历史无法找回）；或预览解绑后重新扫码。';
  // The card was opened in Chinese; its first refresh re-renders it in English.
  await click(button('刷新状态'));
  expect(container.textContent).toContain('The persisted file of access session pa24-weixin-missing is missing'); expect(container.textContent).toContain('The credentials are intact');
  expect(container.textContent).not.toContain('could not be completed');
  state.error = '微信接入会话 pa24-weixin-missing 的持久文件缺失，入口未启动；绑定已保存。凭据也不在：可在电脑端先预览并确认「重建会话」（原会话的历史无法找回），再重新扫码登录；或预览解绑后重新绑定。';
  await click(button('Refresh')); expect(container.textContent).toContain('The credentials are gone too');
  state.errorKind = 'credentials_unreadable'; state.error = '微信凭据库无法读取，请在电脑端核对或重新登录。绑定与接入会话已保存，入口未启动；请在电脑端核对 .24pa/weixin/secrets.json，或预览解绑后重新扫码。';
  await click(button('Refresh')); expect(container.textContent).toContain('The WeChat credential store cannot be read'); expect(button('Preview session rebuild')).toBeUndefined();
  // The kind stays while a later sign-in error is shown; that error is not re-told as a credential problem.
  state.errorKind = 'session_missing'; state.error = '微信二维码获取失败，请重试。';
  await click(button('Refresh')); expect(container.textContent).not.toContain('do not belong to this binding'); expect(container.textContent).not.toContain('is missing and the entry is not running');
});
it('会话缺失且凭据不可用时，重建预览不再许诺重建后照常收信，而是写明还要重新扫码登录', async () => {
  state.binding = { generation: 'generation-a', account_id: 'test-bot', owner_id: 'test-owner', state: 'active', enabled: true, session_id: 'pa24-weixin-missing', last_received_at: null, last_sent_at: null };
  state.phase = 'error'; state.errorKind = 'session_missing'; state.error = '微信接入会话 pa24-weixin-missing 的持久文件缺失，入口未启动；绑定已保存。凭据也不在：可在电脑端先预览并确认「重建会话」，再重新扫码登录；或预览解绑后重新绑定。';
  state.rebuildCredentials = 'absent';
  await click(button('刷新状态')); await click(button('预览重建会话'));
  expect(container.textContent).toContain('凭据当前不可用，重建后还需要重新扫码登录才能收信'); expect(container.textContent).not.toContain('之后照常收信');
});

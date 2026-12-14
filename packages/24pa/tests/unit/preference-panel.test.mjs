import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { Window } from 'happy-dom';
import { DEFAULT_CONFIG } from '../../lib/config.js';

let win, React, act, createRoot, root, current, poll, writes, calls, failRead, update, desktop, morning;
const empty = { workspaceBinding: null, setupState: 'new', setupDirectory: '/example', setupToken: 'mock', readiness: { items: [] } };
function ready(binding = 'first', name = '小林', version = 'one') {
  return { setupState:'ready', workspaceBinding:binding, readiness:{ items:[] }, work:[], outbox:[], secrets:{},
    workspace:{ path:'/example', localSessionId:'local', sourceHash:version, preferenceSourcesHash:'sources', configVersion:version,
      preferenceSources:{version:1,entries:[],defaults:{calendar:null,todo:null},meetingDurationMinutes:45,mappings:[]},
      config:{ ...DEFAULT_CONFIG, storage:'sqlite', preferences:{...DEFAULT_CONFIG.preferences, name} } } };
}
const field = id => document.querySelector('[data-testid="' + id + '"]');
const click = async id => act(async () => {
  const el = field(id);
  expect(el, id).toBeTruthy();
  el.focus(); el.click();
});
const change = async (id, value) => act(async () => {
  const el = field(id);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
  el.dispatchEvent(new win.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles:true }));
});
const refresh = () => act(async () => poll());
const result = value => ({ ok:true, json:async () => ({ok:true,value}) });
beforeAll(async () => {
  win = new Window({url:'http://localhost/'});
  for (const id of ['window','document','navigator','HTMLElement','HTMLInputElement','HTMLSelectElement','Event','MouseEvent','KeyboardEvent','localStorage'])
    vi.stubGlobal(id,id==='window' ? win : win[id]);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  React = await import('react');
  ({ act } = React);
  ({ createRoot } = await import('react-dom/client'));
});
beforeEach(async () => {
  current = ready(); writes = []; calls = []; failRead = false;
  desktop = { revision:1,items:[],history:[] };
  morning = [];
  update = payload => { current = ready('first', payload.config.preferences.name, 'two'); return result(current); };
  const interval = globalThis.setInterval;
  vi.spyOn(globalThis,'setInterval').mockImplementation((fn, ms, ...args) => {
    if (ms===2500) poll=fn;
    return interval(fn,ms,...args);
  });
  vi.stubGlobal('fetch', async (_, init) => {
    const {endpoint,payload} = JSON.parse(init.body);
    calls.push(endpoint);
    const workspaceBinding = current.workspaceBinding, version = current.workspace?.sourceHash;
    if (endpoint === 'snapshot') {
      if (failRead) throw Error('offline');
      return result(current);
    }
    if (endpoint === 'desktop') return result(desktop);
    if (endpoint === 'desktop.change') {
      morning.push(payload);
      return result({ workspaceBinding, itemId:payload.itemId, revision:1,
        voice:{available:false,cloud:true,sample:'早上好',speed:1},
        schedule:{repeat:'daily',time:'08:00',channel:'feishu',voice:true,timeZone:'Asia/Shanghai',weekdays:[]} });
    }
    if (endpoint === 'workspace.config-impact') return result({workspaceBinding,version:'impact-'+version});
    if (endpoint === 'workspace.evidence') return result({state:'applied',savedHash:version,activeHash:version});
    if (endpoint === 'applications') return result({ workspaceBinding,configVersion:version,connectors:{feishu:'missing',wecom:'missing'},proofs:{},sources:[],access:[] });
    if (endpoint === 'action') { writes.push(payload); return update(payload); }
    return result({});
  });
  let module, Panel;
  win.__ModuleLoader__ = {load: value => { module=value; }};
  new Function('window','document','navigator',await readFile(new URL('../../client.js',import.meta.url),'utf8'))(win,win.document,win.navigator);
  const locale = {active:'zh',locales:[],revision:0};
  module.factory(() => React).apply({ effect:fn=>fn(), get:()=>undefined,
    locale:{register:()=>()=>{}, bind:()=>k=>k, resolveText:value=>value.zh, subscribe:()=>()=>{},getSnapshot:()=>locale},
    slots:{inject:(_,fn)=>fn(),register:(spec,view)=>{if(spec.name==='main') Panel=view;}}, uiWorkspace:{} });
  root=createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(React.createElement(Panel)));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.restoreAllMocks(); });

it('首次打开只读说明，关闭后仍在原入口，不创建工作区也不读写偏好', async () => {
  current=empty;
  await refresh();
  calls=[];
  await click('nav-preferences');
  expect(field('preferences-dialog').textContent).toContain('创建或选择工作区');
  expect(field('pref-review')).toBeNull();
  await click('pref-cancel');
  expect(document.activeElement).toBe(field('nav-preferences'));
  expect(calls.filter(key=>key.startsWith('workspace.'))).toEqual([]);
  expect(writes).toEqual([]);
});

it('来自右栏的分组、来源状态、零预算、关闭位置与交办原文', async () => {
  await change('desktop-compose','周报留在本工作区');
  await click('desktop-source');
  expect(field('pref-tab-source').getAttribute('aria-pressed')).toBe('true');
  await change('pref-calendar','wecom');
  expect(field('pref-availability').textContent).toMatch(/企业微信.*组件/);
  await click('pref-cancel');
  expect(document.activeElement).toBe(field('desktop-source'));
  await click('desktop-model');
  expect(field('pref-tab-model').getAttribute('aria-pressed')).toBe('true');
  await change('pref-maxRequests','0');
  await click('pref-tab-voice');
  expect(field('pref-budget-block').textContent).toContain('模型');
  await click('pref-cancel');
  expect(field('desktop-compose').value).toBe('周报留在本工作区');
  expect(writes).toEqual([]);
});

it('并发保存带回最新值，保留本人原输入并禁止重复提交旧预览', async () => {
  await click('nav-preferences');
  await change('pref-name','本人草稿');
  await click('pref-review');
  update = () => {
    current = ready('first','另一窗口','two');
    return {ok:true,json:async ()=>({ok:false,error:{message:'配置已变更'}})};
  };
  await click('pref-confirm');
  expect(field('pref-name').value).toBe('本人草稿');
  expect(field('pref-conflict').textContent).toContain('另一窗口');
  expect(field('pref-review').disabled).toBe(true);
  await click('pref-use-current');
  expect(field('pref-name').value).toBe('另一窗口');
  expect(writes).toHaveLength(1);
});

it('断线撤销待确认，重连保留输入，切换工作区后旧窗口不重现', async () => {
  await click('nav-preferences');
  await change('pref-name','本人草稿');
  await click('pref-review');
  failRead=true; await refresh();
  expect(field('pref-confirm')).toBeNull();
  expect(field('pref-review').disabled).toBe(true);
  failRead=false; await refresh();
  expect(field('pref-name').value).toBe('本人草稿');
  current=ready('second','乙'); await refresh();
  expect(field('preferences-dialog')).toBeNull();
  current=ready(); await refresh();
  expect(field('preferences-dialog')).toBeNull();
  await click('nav-preferences');
  expect(field('pref-name').value).toBe('小林');
  expect(writes).toEqual([]);
});

it('保存后重新读回生效值，保留原话，关闭重进回显，旧工作区响应不带入新空间', async () => {
  await change('desktop-compose','晨报只收文字');
  await click('nav-preferences');
  await change('pref-name','小赵');
  await click('pref-review');
  await click('pref-confirm');
  expect(writes[0]).toMatchObject({workspaceBinding:'first',expectedConfigHash:'one',expectedImpactVersion:'impact-one'});
  expect(field('pref-notice').textContent).toContain('已保存');
  expect(calls.slice(calls.lastIndexOf('action'))).toContain('snapshot');
  await click('pref-cancel');
  expect(field('desktop-compose').value).toBe('晨报只收文字');
  await click('nav-preferences');
  expect(field('pref-name').value).toBe('小赵');
  await change('pref-name','离开前的输入');
  await click('pref-review');
  let finish;
  update=()=>new Promise(done=>{finish=done;});
  await click('pref-confirm');
  current=ready('second','乙'); await refresh();
  await click('nav-preferences');
  await act(async ()=>finish(result(ready('first','离开前的输入','three'))));
  expect(field('pref-name').value).toBe('乙');
  expect(field('pref-notice')).toBeNull();
  expect(writes.map(x=>x.workspaceBinding)).toEqual(['first','first']);
});

it('同一晨报取消和保存后均保留原交办、刚修改的时间和接收人，缺少凭据时不试听、不投递', async () => {
  const quote = '先看日程，再试晨报';
  desktop = {revision:1,history:[],items:[
    {id:'calendar',sourceId:'example',kind:'goal',title:'calendar',paused:true,quote},
    {id:'brief',sourceId:'example',kind:'brief',title:'工作晨报',target:'feishu',repeat:'daily',time:'08:00',quote},
  ]};
  current=ready('morning');
  await refresh();
  await click('goal-brief');
  expect(field('morning-listen').disabled).toBe(true);
  await change('studio-time','09:15');
  await change('studio-channel','wecom');
  const verifyDraft=()=>{
    expect(field('goal-current').textContent).toContain(quote);
    expect(field('studio-time').value).toBe('09:15');
    expect(field('studio-channel').value).toBe('wecom');
    expect(document.activeElement).toBe(field('morning-configure-voice'));
  };
  await click('morning-configure-voice');
  expect(field('pref-tab-voice').getAttribute('aria-pressed')).toBe('true');
  await change('pref-engine','volcengine');
  expect(field('preferences-dialog').textContent).toMatch(/未配置云端凭据.*仅文字/);
  await click('pref-cancel');
  verifyDraft();
  expect(writes).toEqual([]);
  update = payload => { current = ready('morning',payload.config.preferences.name,'two'); return result(current); };
  await click('morning-configure-voice');
  await click('pref-tab-basic');
  await change('pref-name','小赵');
  await click('pref-review');
  await click('pref-confirm');
  await click('pref-cancel');
  verifyDraft();
  expect(document.querySelector('#desk-title').textContent).toContain('小赵');
  expect(writes).toHaveLength(1);
  expect(writes[0].config).toEqual({preferences:{name:'小赵'}});
  expect(morning.length).toBeGreaterThanOrEqual(2);
  for (const request of morning) expect(request).toMatchObject({op:'morning_read',workspaceBinding:'morning',itemId:'brief'});
});

it('独立回读与回执版本不一致时保留原输入，不宣布已生效', async () => {
  await click('nav-preferences');
  await change('pref-name','我的名字');
  await click('pref-review');
  update = () => { current = ready('first','又更新了','three'); return result(ready('first','我的名字','two')); };
  await click('pref-confirm');
  expect(field('pref-notice').textContent).toContain('不一致');
  expect(field('pref-conflict').textContent).toContain('又更新了');
  expect(field('pref-name').value).toBe('我的名字');
  expect(field('pref-review').disabled).toBe(true);
});

it('只有来源版本变化也禁止旧草稿覆盖', async () => {
  await click('nav-preferences');
  await change('pref-minutes','75');
  await click('pref-review');
  current = ready();
  current.workspace.preferenceSourcesHash='sources-2';
  current.workspace.preferenceSources.meetingDurationMinutes=30;
  await refresh();
  expect(field('pref-confirm')).toBeNull();
  expect(field('pref-conflict').textContent).toContain('30 → 75');
  expect(field('pref-minutes').value).toBe('75');
  expect(field('pref-review').disabled).toBe(true);
  expect(writes).toEqual([]);
});

it('新增模型价格缺项时可跨组返回并聚焦折叠内的具体字段', async () => {
  await click('desktop-model');
  await click('pref-add-price');
  await click('pref-tab-source');
  await click('pref-error');
  expect(field('pref-tab-model').getAttribute('aria-pressed')).toBe('true');
  expect(document.activeElement.dataset.pref).toBe('price-0-provider');
  expect(document.activeElement.closest('details').open).toBe(true);
  expect(field('pref-review').disabled).toBe(true);
  expect(writes).toEqual([]);
});

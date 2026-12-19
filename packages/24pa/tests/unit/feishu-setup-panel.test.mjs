import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fixture, join, readFile, writeFile } from '../helpers/runtime.mjs';
import { confirmation, installSetupCli } from '../helpers/feishu-setup.mjs';
import { installedSubprocess } from '../helpers/subprocess.mjs';
import { feishuBindingConflict } from '../../lib/feishu-setup.js';
import { resourcePatch } from '../../lib/feishu-resources.js';
import { hash } from '../../lib/util.js';
import { verifiedLarkUser } from '../../lib/lark.js';

let f, cli, path, binding, runtime;
const api = (op, args = {}) => runtime.feishuSetup.handle({ workspaceBinding: binding, op, ...args });
const bind = async () => {
  const check = await api('check');
  expect(check).toMatchObject({ bound: false, preview: { action: 'bind' } });
  const result = await api('confirm', confirmation(check));
  expect(result).toMatchObject({ bound: true, saved: 'bind' });
  return result.token;
};
const restart = async () => {
  await runtime.stop();
  runtime = f.make();
  await runtime.start();
  binding = runtime.snapshot().workspaceBinding;
};
beforeEach(async () => {
  f = await fixture();
  cli = await installSetupCli(f.root);
  f.options.larkCliBin = cli.path;
  runtime = f.rt;
  path = await f.workspace('owner');
  await runtime.start();
  await runtime.bind(path, true, null);
  binding = runtime.snapshot().workspaceBinding;
});
afterEach(async () => { vi.restoreAllMocks(); await f.cleanup(); });

it('核验官方与旧版回执，冲突的证据、无连接器、授权失效和超时均不认主', async () => {
  const data = { verified:true, identities:{ user:{ tokenStatus:'valid' } } };
  expect(verifiedLarkUser(data)).toBe(true);
  expect(verifiedLarkUser({ ...data, identities:{user:{ ...data.identities.user, verified:false }} })).toBe(false);
  await runtime.feishuEntry.handleInbound({ eventId:'first', kind:'message', senderOpenId:'ou_friend', chatType:'p2p', text:'你好' });
  expect((await runtime.repos.inbox.get('first')).status).toBe('rejected');
  expect(runtime.config.ownerOpenId).toBe('');
  const check = await api('check');
  expect(check).toMatchObject({ bound:false, account:{ name:'李明', owner:'ou_friend' } });
  await cli.change({ user: { status: 'missing' } });
  expect(await api('confirm', confirmation(check))).toMatchObject({ problem:'signedOut' });
  await cli.change({ user: { ...cli.initial.user, verified:false } });
  expect(await api('check')).toMatchObject({ problem:'expired' });
  await cli.change({ error:true });
  expect(JSON.stringify(await api('check'))).not.toContain('secret-raw-authorization-link');
  await cli.change({ error:false, timeout:true });
  f.options.cliTimeoutMs = 80;
  expect(await api('check')).toMatchObject({ problem:'timeout' });
  f.options.larkCliBin = join(f.root, 'absent');
  expect(await api('check')).toMatchObject({ problem:'connector' });
  expect(runtime.config.ownerOpenId).toBe('');
});

it('退出、过期、工作区切换、账号变更和确认版本冲突不会覆盖配置', async () => {
  const before = await readFile(join(path, 'AGENTS.md'),'utf8');
  const first = await api('check');
  await api('cancel', { token:first.token });
  expect(await api('confirm', confirmation(first))).toMatchObject({ problem:'stale' });
  const second = await api('check');
  vi.spyOn(Date, 'now').mockReturnValue(second.expires + 1);
  expect(await api('confirm', confirmation(second))).toMatchObject({ problem:'stale' });
  vi.restoreAllMocks();
  const verify = await api('check');
  await cli.change({ user: { ...cli.initial.user, openId:'stranger' } });
  expect(await api('confirm', confirmation(verify))).toMatchObject({ problem:'owner' });
  await cli.change(cli.initial);
  const changed = await api('check');
  expect(await api('confirm', { ...confirmation(changed), impactVersion:'wrong' })).toMatchObject({ problem:'changed' });
  const older = await api('check');
  const other = await f.workspace('different');
  await runtime.bind(other, true, binding);
  expect(await api('confirm', confirmation(older))).toMatchObject({ problem:'changed' });
  expect(runtime.config.ownerOpenId).toBe('');
  expect(await readFile(join(path, 'AGENTS.md'),'utf8')).toBe(before);
});

it('已确认身份跨重启保护主人、应用、企业，体验模式不启用机器人', async () => {
  const token = await bind();
  expect(runtime.snapshot()).toMatchObject({ transport:{connected:false}, workspace:{config:{ mode:'demo',ownerOpenId:'ou_friend' }} });
  await restart();
  expect(await api('list',{token,kind:'calendar'})).toMatchObject({ problem:'stale' });
  await cli.change({ appId:'other' });
  expect(await api('check')).toMatchObject({problem:'app'});
  await cli.change({ appId:cli.initial.appId, tenantKey:'wrong' });
  expect(await api('check')).toMatchObject({problem:'tenant'});
  await cli.change({ tenantKey:cli.initial.tenantKey, user:{ ...cli.initial.user, openId:'other' } });
  expect(await api('check')).toMatchObject({problem:'owner'});
  await cli.change(cli.initial);
  const next = await api('check');
  expect(next).toMatchObject({ bound:true });
  expect(await api('enablePreview', { token:next.token })).toMatchObject({problem:'credentials'});
  expect(await api('messagesPreview', { token:next.token })).toMatchObject({problem:'credentials'});
  expect((await runtime.applicationAccess.list(binding)).messages.feishu.credentials).toBe(false);
  expect(await readFile(join(path,'AGENTS.md'),'utf8')).toContain('# 主人规则');
});

it('分页重名按对象选择，目录删除阻止保存，失效目录可替换并保留原知识库与来源', async () => {
  const token = await bind();
  await cli.change({ pages:true });
  const first = await api('list',{token,kind:'folder'});
  expect(first.page).toMatchObject({ items:[{id:'folder1',name:'笔记'}], more:true });
  expect(await api('preview',{token,id:'folder2'})).toMatchObject({problem:'stale'});
  const next = await api('list',{token,kind:'folder',next:true});
  expect(next.page).toMatchObject({ items:[{id:'folder2',name:'笔记'}], more:false });
  const select = await api('preview',{token,id:'folder2'});
  await cli.change({ folders:[cli.initial.folders[0]] });
  expect(await api('confirm',confirmation(select, token))).toMatchObject({problem:'deleted'});
  expect(runtime.config.folderToken).toBe('');
  await runtime.workspacePreferences.update({ folderToken:'removed',wikiNodeToken:'wiki' });
  const current = (await api('check')).token;
  await api('list',{token:current,kind:'folder'});
  const preview = await api('preview',{token:current,id:'folder1'});
  const result = await api('confirm',confirmation(preview, current));
  expect(result).toMatchObject({ saved:'save', mode:'demo' });
  expect(runtime.config).toMatchObject({folderToken:'folder1',wikiNodeToken:'wiki',calendarId:'primary',tasklistId:''});
  expect((await runtime.maintenanceHealth.snapshot(binding)).evidence.find(row=>row.scope==='feishu.resource:folder')).toMatchObject({state:'verified'});
});

it('个人主日历复用原默认来源，删除、未授权、空页与不完整分页有区别', async () => {
  const token = await bind();
  const old = runtime.config.sources;
  const rows = await api('list',{token,kind:'calendar'});
  expect(rows.page.items[1].access).toBe('deleted');
  expect(await api('preview',{token,id:'gone'})).toMatchObject({problem:'deleted'});
  const preview = await api('preview',{token,id:'cal1'});
  const after = await api('confirm',confirmation(preview, token));
  expect(after).toMatchObject({saved:'save',resources:[{kind:'calendar',id:'cal1',primary:true}]});
  expect(runtime.config.calendarId).toBe('primary');
  expect(runtime.config.sources).toEqual(old);
  await cli.change({denied:true,folders:[]});
  expect(await api('list',{token:after.token,kind:'tasklist'})).toMatchObject({problem:'denied'});
  expect(await api('list',{token:after.token,kind:'folder'})).toMatchObject({page:{items:[],more:false}});
  await cli.change({broken:true});
  expect(await api('list',{token:after.token,kind:'folder'})).toMatchObject({problem:'incomplete'});
});

async function enableMessages() {
  Object.assign(f.options.env, { PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: cli.initial.appId, PA24_FEISHU_APP_SECRET: 'test-only' });
  await restart();
  const start = installedSubprocess.specs.length;
  const { token } = await api('check');
  const preview = await api('messagesPreview', { token });
  expect(preview).toMatchObject({ preview: { action: 'messages' } });
  expect(await api('confirm', confirmation(preview, token))).toMatchObject({ saved: 'messages', mode: 'feishu', resources: [] });
  const calls = installedSubprocess.specs.slice(start).map(spec => spec.argv);
  expect(calls.filter(args => args.some(arg => ['calendar', 'task', 'drive', 'wiki'].includes(arg)))).toEqual([]);
  return preview.preview.resources;
}

it.each([
  { history: '旧版保存回执', legacy: true },
  { history: '旧版登录失效后重新登录', legacy: true, expired: true },
  { history: '旧版健康记录已清理', legacy: true, cleared: true },
  { history: '登录曾失效', expired: true },
])('$history，重启后仅接入飞书消息保留已确认的个人主日历', async ({ legacy, expired, cleared }) => {
  const token = await bind();
  const { entries, defaults } = runtime.config.sources;
  const calendar = entries.find(row => row.id === defaults.calendar);
  await api('list', { token, kind: 'calendar' });
  const preview = await api('preview', { token, id: 'cal1' });
  expect(await api('confirm', confirmation(preview, token))).toMatchObject({ saved: 'save' });
  if (legacy) {
    const { appId, tenantKey: tenant, user } = cli.initial;
    await runtime.repos.health.saveMonitor('feishu-setup:owner:' + hash(user.openId), { appId, tenant });
  }
  if (cleared) await runtime.db.query("delete from pa24.health_evidence where scope='feishu.resource:calendar'");
  if (expired) {
    await cli.change({ user: { ...cli.initial.user, verified: false } });
    expect(await api('check')).toMatchObject({ problem: 'expired' });
    await cli.change(cli.initial);
  }
  const retained = await enableMessages();
  expect(runtime.config.calendarId).toBe('primary');
  expect(runtime.config.sources.defaults).toEqual({ calendar: calendar.id, todo: null });
  expect(runtime.config.sources.entries).toEqual([calendar]);
  expect(retained).toEqual(legacy ? [{ kind: 'calendar', name: calendar.name, id: 'primary', primary: true, access: 'unknown' }] : []);
});

it('仅选择清单后接入飞书消息保留原清单，不连带启用示例主日历', async () => {
  const token = await bind();
  await api('list', { token, kind: 'tasklist' });
  const preview = await api('preview', { token, id: 'guid1' });
  expect(await api('confirm', confirmation(preview, token))).toMatchObject({ saved: 'save' });
  const { entries, defaults } = runtime.config.sources;
  const todo = entries.find(row => row.id === defaults.todo);
  expect(await enableMessages()).toEqual([]);
  expect(runtime.config).toMatchObject({ calendarId: '', tasklistId: 'guid1',
    sources: { entries: [todo], defaults: { calendar: null, todo: todo.id } } });
});

it('消息预览之后另页保存主日历，原预览不能清空新选择', async () => {
  Object.assign(f.options.env, { PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: cli.initial.appId, PA24_FEISHU_APP_SECRET: 'test-only' });
  const first = await bind();
  const messages = await api('messagesPreview', { token: first });
  const { token } = await api('check');
  await api('list', { token, kind: 'calendar' });
  const preview = await api('preview', { token, id: 'cal1' });
  expect(await api('confirm', confirmation(preview, token))).toMatchObject({ saved: 'save' });
  expect(await api('confirm', confirmation(messages, first))).toMatchObject({ problem: 'changed' });
  expect(runtime.config).toMatchObject({ mode: 'demo', calendarId: 'primary' });
});

it.each(['绑定前', '绑定后'])('%s只改会议时长，接入飞书消息不登记示例日历和空清单', async when => {
  if (when === '绑定后') await bind();
  const { preferenceSources, preferenceSourcesHash } = runtime.snapshot().workspace;
  await runtime.workspacePreferences.update({ sources: { ...preferenceSources, meetingDurationMinutes: 45 } }, binding, preferenceSourcesHash);
  if (when === '绑定前') await bind();
  expect(await enableMessages()).toEqual([]);
  expect(runtime.config).toMatchObject({ calendarId: '', tasklistId: '',
    sources: { entries: [], defaults: { calendar: null, todo: null }, meetingDurationMinutes: 45 } });
});

it('专用清单创建与设为默认分开确认，重复提交只写一次，文件变更后拒绝覆盖', async () => {
  const token = await bind();
  await api('list',{token,kind:'tasklist'});
  expect(await api('createPreview',{token,name:'清单'})).toMatchObject({problem:'exists'});
  const preview = await api('createPreview',{token,name:'专用'});
  expect((await cli.read()).writes).toEqual([]);
  const results = await Promise.all([api('confirm',confirmation(preview, token)),api('confirm',confirmation(preview, token))]);
  expect(results.filter(row=>row.created)).toHaveLength(1);
  expect((await cli.read()).writes).toEqual([{name:'专用'}]);
  expect(runtime.config.tasklistId).toBe('');
  const select = await api('preview',{token,id:'new-list'});
  const file = join(path, 'AGENTS.md');
  const external = '# 手写变更\n'+await readFile(file,'utf8');
  await writeFile(file,external);
  expect(await api('confirm',confirmation(select, token))).toMatchObject({problem:'changed'});
  expect(await readFile(file,'utf8')).toBe(external);
});

it('目录创建回执丢失，重开后先复查且不重发，出现对象后可明确选择', async () => {
  const token = await bind();
  await api('list',{token,kind:'folder'});
  await cli.change({lost:true,dropObject:true});
  const preview = await api('createPreview',{token,name:'私人'});
  expect(await api('confirm',confirmation(preview, token))).toMatchObject({problem:'reconcile'});
  await restart();
  const second = (await api('check')).token;
  await api('list',{token:second,kind:'folder'});
  expect(await api('createPreview',{token:second,name:'私人'})).toMatchObject({problem:'reconcile'});
  expect((await cli.read()).writes).toEqual([{folder_token:'',name:'私人'}]);
  await cli.change({folders:[{type:'folder',token:'recovered',name:'私人'}]});
  await api('list',{token:second,kind:'folder'});
  const save = await api('preview',{token:second,id:'recovered'});
  expect(await api('confirm',confirmation(save,second))).toMatchObject({saved:'save'});
  expect(runtime.config.folderToken).toBe('recovered');
});

it('先确认的企业约束首条入站及后续来源核验，冲突或缺失不能抢占原归属', async () => {
  Object.assign(f.options.env, { PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: cli.initial.appId, PA24_FEISHU_APP_SECRET: 'test-only' });
  await bind();
  await runtime.workspacePreferences.update({ mode: 'feishu', folderToken: 'folder1', tasklistId: 'guid1' });
  await restart();
  const event = { appId: cli.initial.appId, kind: 'message', senderOpenId: cli.initial.user.openId, chatType: 'p2p', text: '/24pa' };
  const proof = tenant => feishuBindingConflict(runtime.repos, event.senderOpenId, event.appId, tenant, { requireEstablishedTenant: true });
  expect(await proof(cli.initial.tenantKey)).toBeNull();
  expect(await proof('foreign')).toBe('tenant');
  for (const tenantKey of ['foreign', '']) {
    const eventId = 'attempt-' + tenantKey;
    await runtime.feishuEntry.handleInbound({ ...event, eventId, tenantKey });
    expect((await runtime.repos.inbox.get(eventId)).status).toBe('rejected');
  }
  expect(await runtime.repos.bindings.tenantsFor(event.appId, event.senderOpenId)).toEqual([]);
  const health = await runtime.maintenanceHealth.snapshot(binding);
  expect(health.evidence.find(row => row.scope === 'feishu.receive').state).toBe('no_activity');
  const id = runtime.config.sources.defaults.calendar;
  for (const change of [{ tenantKey: 'foreign' }, { tenantKey: '' }, { appId: 'other' }]) {
    await cli.change({ ...cli.initial, ...change });
    const result = await runtime.sourceVerification.source({ workspaceBinding: binding, sourceId: id });
    expect(result.entries.find(row => row.id === id).status).toBe('failed');
    expect((await runtime.connectionDiagnostics.verifyFeishu()).auth.state).toBe('mismatch');
  }
  await cli.change(cli.initial);
  const recovered = await runtime.sourceVerification.source({ workspaceBinding: binding, sourceId: id });
  expect(recovered.entries.find(row => row.id === id).status).toBe('verified');
  await runtime.feishuEntry.handleInbound({ ...event, eventId: 'first-owner', tenantKey: cli.initial.tenantKey });
  expect(await runtime.repos.bindings.tenantsFor(event.appId, event.senderOpenId)).toEqual([cli.initial.tenantKey]);
  expect((await runtime.repos.inbox.get('first-owner')).status).not.toBe('rejected');
});

it.each(['预览后', '替换前'])('%s 配置冲突不占用首次绑定，补齐企业后可重新确认', async when => {
  await cli.change({ tenantKey: '' });
  const first = await api('check');
  const file = join(path, 'AGENTS.md');
  const external = '# 保留手写规则\n' + await readFile(file, 'utf8');
  if (when === '预览后') await writeFile(file, external);
  else {
    const original = f.ctx.fs.writeText.bind(f.ctx.fs);
    vi.spyOn(f.ctx.fs, 'writeText').mockImplementationOnce(async (...args) => {
      await writeFile(file, external);
      return original(...args);
    });
  }
  expect(await api('confirm', confirmation(first))).toMatchObject({ problem: 'changed' });
  expect(await runtime.repos.health.monitor('feishu-setup:owner:' + hash(cli.initial.user.openId))).toBeNull();
  expect(await readFile(file, 'utf8')).toBe(external);
  await restart();
  await cli.change(cli.initial);
  await bind();
  await cli.change({ tenantKey: 'foreign' });
  expect(await api('check')).toMatchObject({ problem: 'tenant' });
});

it('重试时写入失败不释放已有的主人约束', async () => {
  const key = 'feishu-setup:owner:' + hash(cli.initial.user.openId);
  const previous = { appId: cli.initial.appId, tenant: cli.initial.tenantKey };
  await runtime.repos.health.saveMonitor(key, previous);
  const first = await api('check');
  vi.spyOn(f.ctx.fs, 'writeText').mockRejectedValueOnce(new Error('disk'));
  expect((await api('confirm', confirmation(first))).problem).toBe('changed');
  expect(await runtime.repos.health.monitor(key)).toEqual(previous);
  await cli.change({ tenantKey: 'foreign' });
  const retry = await api('check');
  expect((await api('confirm', confirmation(retry))).problem).toBe('changed');
  expect(runtime.config.ownerOpenId).toBe('');
});

it('写盘回执丢失保留身份约束，重启后不能换企业', async () => {
  const first = await api('check');
  const original = f.ctx.fs.writeText.bind(f.ctx.fs);
  vi.spyOn(f.ctx.fs, 'writeText').mockImplementationOnce(async (...args) => {
    await original(...args);
    throw new Error('lost receipt');
  });
  expect((await api('confirm', confirmation(first))).problem).toBe('changed');
  await restart();
  expect(runtime.config.ownerOpenId).toBe(cli.initial.user.openId);
  await cli.change({ tenantKey: 'foreign' });
  expect(await api('check')).toMatchObject({ problem: 'tenant' });
});

it('绑定写盘后重载中断，重启保留确认的企业和应用，身份登记失败先阻断保存', async () => {
  const start = await api('check');
  vi.spyOn(runtime.repos.health, 'reserveMonitor').mockRejectedValueOnce(new Error('disk'));
  expect((await api('confirm', confirmation(start))).problem).toBe('changed');
  expect(runtime.config.ownerOpenId).toBe('');
  const retry = await api('check');
  vi.spyOn(runtime, 'loadWorkspaceConfig').mockRejectedValueOnce(new Error('reload'));
  expect((await api('confirm', confirmation(retry))).problem).toBe('notApplied');
  await restart();
  expect(runtime.config.ownerOpenId).toBe(cli.initial.user.openId);
  await cli.change({ tenantKey: 'other-tenant' });
  expect(await api('check')).toMatchObject({ problem: 'tenant' });
  await cli.change(cli.initial);
  expect(await api('check')).toMatchObject({ bound: true });
});

it('共享清单默认只看本人负责，保存前共享范围变化要求复核，来源失败原文不落库', async () => {
  Object.assign(f.options.env, { PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: cli.initial.appId, PA24_FEISHU_APP_SECRET: 'test-only' });
  const token = await bind();
  const list = { guid: 'project', name: '项目清单', owner: { type: 'user', id: 'other' } };
  await cli.change({ lists: [list] });
  await api('list', { token, kind: 'tasklist' });
  const first = await api('preview', { token, id: 'project' });
  expect(first.preview.resources[0].shared).toBe(true);
  await cli.change({ lists: [{ ...list, owner: { type: 'user', id: cli.initial.user.openId } }] });
  expect((await api('confirm', confirmation(first, token))).problem).toBe('changed');
  await cli.change({ lists: [list] });
  const next = await api('preview', { token, id: 'project' });
  const result = await api('confirm', { ...confirmation(next), token });
  expect(result.saved).toBe('save');
  const { entries, defaults } = runtime.config.sources;
  const id = defaults.todo;
  expect(entries.find(item => item.id === id)).toMatchObject({ purpose: 'project', filter: 'responsible', access: 'read' });
  await runtime.workspacePreferences.update({ mode: 'feishu', folderToken: 'folder1' });
  await cli.change({ error: true });
  const failed = await runtime.sourceVerification.source({ workspaceBinding: binding, sourceId: id });
  expect(failed.entries.find(item => item.id === id).status).toBe('failed');
  expect(JSON.stringify(await runtime.repos.sources.evidence(id))).not.toContain('secret-raw-authorization-link');
  await cli.change({ error: false, lists: [{ ...list, archive_msec: '100' }] });
  const archived = await runtime.sourceVerification.source({ workspaceBinding: binding, sourceId: id });
  expect(archived.entries.find(item => item.id === id).evidence.message).toContain('归档');
});

it('共享日历默认仅本人参与，重选原来源仍保留主人配置', async () => {
  const config = { ...runtime.config, ownerOpenId: 'owner' };
  const item = { kind: 'calendar', id: 'shared', name: '项目日历', shared: true, access: 'read' };
  const patch = resourcePatch(config, item);
  const entry = patch.sources.entries.find(row => row.id === patch.sources.defaults.calendar);
  expect(entry).toMatchObject({ purpose: 'project', filter: 'involved', access: 'read' });
  entry.filter = 'all';
  const again = resourcePatch({ ...config, ...patch }, item);
  expect(again.sources.entries).toEqual(patch.sources.entries);
});

async function setPilot(enabled) {
  f.options.env.PA24_ROUTER_WORKSPACES = enabled
    ? (await runtime.ontologyDesktop({ type: 'ontology.catalog', workspaceBinding: binding })).workspaceId : '';
  await restart();
}

const waitForReceipt = (id, expected) => vi.waitFor(async () => {
  expect(await runtime.repos.inbox.get(id)).toMatchObject(expected);
});

async function startInbound({ pilot = true, confirmedTenant = false } = {}) {
  const { appId, user } = cli.initial;
  if (!confirmedTenant) await cli.change({ tenantKey: '' });
  Object.assign(f.options.env, { PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: appId, PA24_FEISHU_APP_SECRET: 'test-only' });
  await bind();
  await runtime.workspacePreferences.update({ mode: 'feishu', folderToken: 'folder1', tasklistId: 'guid1' });
  await setPilot(pilot);
  return { appId, senderOpenId: user.openId, kind: 'message', chatType: 'p2p', text: '/24pa' };
}

it('飞书首条入站并发时只能登记一个企业，已有两个未确认企业时停止试点收件', async () => {
  const event = await startInbound();
  const receive = tenantKey => runtime.feishuEntry.handleInbound({ ...event, eventId: tenantKey, messageId: tenantKey, tenantKey });
  await Promise.all([receive('first'), receive('other')]);
  const { bindings, inbox } = runtime.repos;
  expect(await bindings.tenantsFor(event.appId, event.senderOpenId)).toEqual(['first']);
  expect((await inbox.get('other')).status).toBe('rejected');
  await bindings.upsert({ appId: event.appId, tenantKey: 'other', ownerOpenId: event.senderOpenId, larkProfile: runtime.config.larkProfile });
  for (const tenantKey of ['first', 'other']) {
    await runtime.feishuEntry.handleInbound({ ...event, kind: 'card', eventId: 'card-' + tenantKey, tenantKey });
    expect((await inbox.get('card-' + tenantKey)).status).toBe('rejected');
  }
});

it('飞书试点收件和绑定一并提交，退回旧入口后，撤销绑定的在途卡片和附件不继续办理', async () => {
  const event = { ...await startInbound(), tenantKey: 'first' };
  await runtime.inboxLifecycle.pauseForSwitch();
  const upsert = vi.spyOn(runtime.repos.bindings, 'upsert').mockRejectedValueOnce(new Error('binding failure'));
  await expect(runtime.feishuEntry.handleInbound({ ...event, eventId: 'rollback' })).rejects.toThrow('binding failure');
  expect(await runtime.repos.inbox.get('rollback')).toBeNull();
  upsert.mockRestore();
  await runtime.feishuEntry.handleInbound({ ...event, eventId: 'photo', messageId: 'photo', messageType: 'image', imageKey: 'key' });
  await runtime.feishuEntry.handleInbound({ ...event, kind: 'card', eventId: 'review', pilotProfile: 'forged' });
  expect(await runtime.repos.inbox.get('review')).toMatchObject({ status: 'received' });
  expect(await runtime.repos.inbox.claim(2)).toHaveLength(2);
  await runtime.db.query("update pa24.binding set status='revoked' where tenant_key='first'");
  await setPilot(false);
  await runtime.feishuEntry.handleInbound({ ...event, eventId: 'default', messageId: 'default', tenantKey: '' });
  await waitForReceipt('default', { status: 'delivered' });
  for (const id of ['photo', 'review']) {
    await waitForReceipt(id, { status: 'rejected', error: expect.stringContaining('绑定') });
  }
});

it.each([{ appId: '' }, { tenantKey: '' }, { tenantKey: 'unknown' }, { tenantKey: ' ' }, { appId: '', tenantKey: '' }])(
  '默认入口缺身份 %j 的私聊可收件，补齐身份重投也不能为试点审核卡建立企业依据', async missing => {
    const event = { ...await startInbound({ pilot: false }), tenantKey: 'first', messageId: 'native' };
    await runtime.feishuEntry.handleInbound({ ...event, eventId: 'partial', ...missing });
    await waitForReceipt('partial', { status: 'delivered', payload: missing });
    expect(await runtime.repos.bindings.tenantsFor(event.appId, event.senderOpenId)).toEqual([]);
    await setPilot(true);
    const { inbox, bindings } = runtime.repos;
    await runtime.feishuEntry.handleInbound({ ...event, eventId: 'retry' });
    expect(await inbox.get('retry')).toBeNull();
    await runtime.feishuEntry.handleInbound({ ...event, kind: 'card', eventId: 'click' });
    expect(await inbox.get('click')).toMatchObject({ status: 'rejected', error: expect.stringContaining('租户') });
    expect(await bindings.tenantsFor(event.appId, event.senderOpenId)).toEqual([]);
  });

it('试点完整私聊已送达，退回默认入口后缺企业重投不再次办理，新私聊仍可接收', async () => {
  const event = { ...await startInbound(), tenantKey: 'first', messageId: 'native' };
  await runtime.feishuEntry.handleInbound({ ...event, eventId: 'original' });
  await waitForReceipt('original', { status: 'delivered' });
  const { evidence } = await runtime.maintenanceHealth.snapshot(binding);
  for (const scope of ['feishu.inbound-enterprise', 'feishu.receive']) {
    expect(evidence).toContainEqual(expect.objectContaining({ scope, state: 'verified' }));
  }
  await runtime.feishuEntry.handleInbound({ ...event, tenantKey: '', eventId: 'incomplete', messageId: 'another' });
  expect(await runtime.repos.inbox.get('incomplete')).toMatchObject({ status: 'rejected' });
  await setPilot(false);
  await runtime.feishuEntry.handleInbound({ ...event, tenantKey: '', eventId: 'retry' });
  expect(await runtime.repos.inbox.get('retry')).toBeNull();
  await runtime.feishuEntry.handleInbound({ ...event, tenantKey: '', eventId: 'new', messageId: 'another' });
  await waitForReceipt('new', { status: 'delivered' });
});

it('默认入口缺企业只保留首次占位，空白企业不能成为绑定', async () => {
  const event = await startInbound({ pilot: false });
  const { bindings } = runtime.repos;
  const placeholder = () => bindings.get(event.appId, 'unknown', event.senderOpenId);
  await runtime.feishuEntry.handleInbound({ ...event, eventId: 'missing', messageId: 'first', tenantKey: '' });
  expect(await placeholder()).toMatchObject({ lark_profile: runtime.config.larkProfile });
  await runtime.db.query("update pa24.binding set lark_profile='previous', status='revoked'");
  for (const tenantKey of ['', 'unknown', ' ']) {
    await runtime.feishuEntry.handleInbound({ ...event, eventId: 'event-' + tenantKey, messageId: 'message-' + tenantKey, tenantKey });
    const { evidence } = await runtime.maintenanceHealth.snapshot(binding);
    expect(evidence).not.toContainEqual(expect.objectContaining({ scope: 'feishu.inbound-enterprise', state: 'verified' }));
    expect(evidence).toContainEqual(expect.objectContaining({ scope: 'feishu.receive', state: 'no_activity' }));
  }
  expect(await placeholder()).toMatchObject({ status: 'revoked', lark_profile: 'previous' });
  expect(await bindings.tenantsFor(event.appId, event.senderOpenId)).toEqual([]);
});

it('默认入口切换 profile 后，缺应用的私聊和补齐身份的同一消息都不能刷新绑定', async () => {
  const event = { ...await startInbound({ pilot: false }), tenantKey: 'tenant', messageId: 'native' };
  const { inbox, bindings } = runtime.repos;
  await bindings.upsert({ appId: event.appId, tenantKey: event.tenantKey, ownerOpenId: event.senderOpenId, larkProfile: 'previous' });
  const previous = await bindings.get(event.appId, event.tenantKey, event.senderOpenId);
  await runtime.feishuEntry.handleInbound({ ...event, eventId: 'partial', appId: '' });
  expect(await bindings.get(event.appId, event.tenantKey, event.senderOpenId)).toEqual(previous);
  await runtime.feishuEntry.handleInbound({ ...event, eventId: 'retry' });
  expect(await inbox.get('retry')).toBeNull();
  expect(await bindings.get(event.appId, event.tenantKey, event.senderOpenId)).toEqual(previous);
});

it('默认入口切换 profile 后，仅同一主人、应用和企业的新私聊能刷新有效绑定，旧收件不能随之迁移', async () => {
  const event = { ...await startInbound({ pilot: false, confirmedTenant: true }), tenantKey: cli.initial.tenantKey };
  const previous = runtime.config.larkProfile;
  const receive = (id, patch = {}) => runtime.feishuEntry.handleInbound({ ...event, eventId: id, messageId: id, ...patch });
  const getBinding = () => runtime.repos.bindings.get(event.appId, event.tenantKey, event.senderOpenId);
  const receipt = id => runtime.repos.inbox.get(id);
  // Keep the original receipts for two crash windows without starting a host turn.
  await runtime.inboxLifecycle.pauseForSwitch();
  for (const id of ['first', 'queued']) {
    await receive(id, { receivedProfile: 'second', pilotProfile: 'second' });
    await runtime.repos.inbox.mark(id, { status: 'delivered' });
  }
  await runtime.workspacePreferences.update({ larkProfile: 'second' });
  f.options.dispatchTickMs = 25;
  await runtime.repos.inbox.mark('queued', { status: 'processing' });
  await restart();
  await waitForReceipt('queued', { status: 'rejected', error: expect.stringContaining('入账记录') });
  await receive('retry', { messageId: 'first' });
  await receive('replay', { messageId: 'queued' });
  for (const id of ['retry', 'replay']) expect(await receipt(id)).toBeNull();
  await receive('card', { kind: 'card' });
  await receive('foreign', { tenantKey: 'other' });
  for (const id of ['card', 'foreign']) expect((await receipt(id)).status).toBe('rejected');
  expect(await getBinding()).toMatchObject({ status: 'active', lark_profile: previous });
  await receive('group', { chatType: 'group', messageId: 'new', receivedProfile: 'forged' });
  expect((await receipt('group')).status).toBe('rejected');
  await receive('new', { receivedProfile: 'forged', pilotProfile: 'forged' });
  await waitForReceipt('new', { status: 'delivered' });
  expect(await getBinding()).toMatchObject({ status: 'active', lark_profile: 'second' });
  // Recover an earlier receipt after the active binding has moved.
  await runtime.repos.inbox.mark('first', { status: 'processing' });
  await restart();
  await waitForReceipt('first', { status: 'rejected', error: expect.stringContaining('入账记录') });
  await runtime.db.query("update pa24.binding set status='revoked', lark_profile=$1", [previous]);
  await receive('revoked');
  expect((await receipt('revoked')).status).toBe('rejected');
  expect(await getBinding()).toMatchObject({ status: 'revoked', lark_profile: previous });
});

it('试点入口的新私聊不能刷新另一 profile 的绑定', async () => {
  const event = { ...await startInbound(), tenantKey: 'tenant', eventId: 'pilot', messageId: 'pilot' };
  const { bindings, inbox } = runtime.repos;
  await bindings.upsert({ appId: event.appId, tenantKey: event.tenantKey, ownerOpenId: event.senderOpenId, larkProfile: 'previous' });
  await runtime.feishuEntry.handleInbound(event);
  expect(await inbox.get('pilot')).toMatchObject({ status: 'rejected', error: expect.stringContaining('绑定') });
  expect((await bindings.get(event.appId, event.tenantKey, event.senderOpenId)).lark_profile).toBe('previous');
});

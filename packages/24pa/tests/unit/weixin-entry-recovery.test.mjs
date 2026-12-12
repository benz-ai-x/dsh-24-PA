import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { weixinIdentity } from '../../lib/repo/weixin.js';
import { WeixinCredentialVault } from '../../lib/weixin-credentials.js';
import { WeixinAccess } from '../../lib/weixin-access.js';

// #314: what the entry says when the access session or the credentials cannot be restored, and the way back
// that keeps the binding. The ledger and the credential file are real; the Host session services and the
// iLink endpoint are stand-ins. The real Loader path is covered by weixin.e2e.mjs.
let available, workspaceBinding, updates;
let root, db, repos, access, binding, identity, live, stored, created, resumed, sent;
const notFound = () => Object.assign(new Error('session not found'), { name: 'SessionPersistenceNotFoundError' });
const agentOf = (id, header, events = []) => ({ session: { id, header: { id, ...header }, ownEvents: () => events } });
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-wx-entry-'));
  db = new SqliteDb(':memory:'); await db.migrate(); repos = createRepos(db); live = undefined; stored = undefined; created = []; resumed = []; sent = [];
  binding = await repos.weixin.register('workspace', 'bot', 'owner'); await repos.weixin.sessionReady(binding.generation); binding = await repos.weixin.activate(binding.generation, null);
  identity = weixinIdentity(binding);
  const agents = {
    get: () => live,
    create: async options => { created.push(options); live = agentOf(options.sessionId, options.meta); await options.setup({}, live); return { agent: live, dispose: async () => { live = undefined; } }; },
    resume: async options => { resumed.push(options); live = agentOf(stored.header.id, stored.header, stored.events); await options.setup({}, live); return { agent: live, dispose: async () => { live = undefined; } }; },
  };
  const host = { get: name => name === 'agents' ? agents
    : name === 'sessionPersistence' ? { open: async (id, access) => { if (!stored) throw notFound(); return { header: { ...stored.header }, inheritedEventCount: 0, read: async () => ({ events: stored.events }), close: async () => {} }; } }
    : name === 'loader' ? { import: async () => ({ installModelSelection() {} }) }
    : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-flash' }) }
    : name === 'agentPresets' ? { mount: async () => {} } : null,
    sessions: { get: () => live?.session, flush: async () => true }, workspaceRegistry: { get: () => ({ attachSession: async () => {} }) } };
  available = true; workspaceBinding = 'binding';
  updates = () => ({ http: 200, data: { ret: 0, msgs: [], get_updates_buf: '' } });
  access = new WeixinAccess({ host, context: () => ({ workspaceId: 'workspace', hostWorkspaceId: 'host-workspace', workspacePath: root, binding: workspaceBinding, repo: repos.weixin, outbox: repos.outbox }),
    available: () => available, execute: work => work(), received: () => {},
    request: async (endpoint, options) => {
      if (endpoint.endsWith('getupdates')) return updates(options.body.get_updates_buf);
      if (endpoint.includes('get_bot_qrcode')) return { http: 500, data: {} };
      if (endpoint.endsWith('sendmessage')) { sent.push(endpoint); return { http: 200, data: { ret: 0 } }; }
      throw new Error('Unexpected external endpoint');
    } });
});
afterEach(async () => { vi.restoreAllMocks(); await access?.close(); await db?.close(); if (root) await rm(root, { recursive: true, force: true }); });
const own = () => ({ header: { id: binding.session_id, cwd: root, agentPreset: 'pa24' }, events: [] });
// start() only launches the poll loop; the entry reports "polling" after its first successful poll.
const settled = async check => { for (let n = 0; n < 100; n++) { const state = await access.snapshot(); if (check(state)) return state; await new Promise(resolve => setTimeout(resolve, 20)); } throw new Error('微信入口没有在预期时间内到达目标状态'); };
const corrupt = async () => { await mkdir(join(root, '.24pa/weixin'), { recursive: true }); await writeFile(join(root, '.24pa/weixin/secrets.json'), '{incomplete'); };
const credentials = () => new WeixinCredentialVault(root).save({ ...identity, base: 'https://ilinkai.weixin.qq.com', token: 'test-private-token', context: 'test-private-context' });

async function holdFirstPoll() {
  stored = own(); await credentials();
  const pending = Promise.withResolvers(), cursors = [];
  updates = cursor => {
    cursors.push(cursor);
    if (cursors.length === 1) return pending.promise;
    return { http: 200, data: { ret: 0, msgs: [], get_updates_buf: 'resumed' } };
  };
  await access.start();
  await vi.waitFor(() => expect(cursors).toHaveLength(1));
  return { pending, cursors };
}

it.each(['response', 'error'])('工作区保存配置时轮询返回 %s：不推进游标，同一绑定恢复后继续收信', async result => {
  const { pending, cursors } = await holdFirstPoll();
  available = false;
  if (result === 'error') pending.reject(new Error('request failed during configuration update'));
  else pending.resolve({ http: 200, data: { ret: 0, msgs: [], get_updates_buf: 'uncommitted' } });
  await new Promise(resolve => setImmediate(resolve));
  expect((await repos.weixin.get(binding.generation)).cursor).toBe(cursors[0]);
  available = true;
  await vi.waitFor(async () => expect((await repos.weixin.get(binding.generation)).cursor).toBe('resumed'), { timeout: 2000 });
  expect(cursors[1]).toBe(cursors[0]);
});

it.each(['stop', 'switch'])('工作区不可用期间发生 %s：旧轮询丢弃迟到回复，不能继续收信', async operation => {
  const { pending, cursors } = await holdFirstPoll();
  available = false;
  if (operation === 'switch') workspaceBinding = 'new-binding';
  const stopping = operation === 'stop' ? access.stop() : null;
  pending.resolve({ http: 200, data: { ret: 0, msgs: [], get_updates_buf: 'stale' } });
  await stopping;
  available = true;
  await new Promise(resolve => setTimeout(resolve, 450));
  expect(cursors).toHaveLength(1);
  expect((await repos.weixin.get(binding.generation)).cursor).toBe(cursors[0]);
});

it('接入会话的持久文件缺失：说清缺的是会话、凭据完好，并给出重建与解绑两条下一步', async () => {
  await credentials(); await access.start();
  const state = await access.snapshot();
  expect(state).toMatchObject({ phase: 'error', errorKind: 'session_missing' });
  expect(state.error).toContain(binding.session_id); expect(state.error).toContain('「重建会话」'); expect(state.error).toContain('重新扫码');
  expect(state.error).not.toContain('会话或凭据未恢复'); expect(created).toEqual([]); expect(resumed).toEqual([]);
});
it('会话缺失时凭据也不在、或凭据库读不出来：下一步分别写明，不混成一句话', async () => {
  await access.start(); expect(await access.snapshot()).toMatchObject({ errorKind: 'session_missing' }); expect((await access.snapshot()).error).toContain('凭据也不在');
  await corrupt();
  await access.start(); expect(await access.snapshot()).toMatchObject({ errorKind: 'session_missing' }); expect((await access.snapshot()).error).toContain('凭据库也无法读取');
  await mkdir(join(root, '.24pa/weixin'), { recursive: true }); await writeFile(join(root, '.24pa/weixin/secrets.json'), JSON.stringify({ version: 1, bindings: { [identity.generation]: { ...identity, accountId: 'another-bot', token: 'test-private-token', base: 'https://ilinkai.weixin.qq.com' } } }));
  await access.start(); expect((await access.snapshot()).error).toContain('凭据与原绑定不一致');
});
it('会话在但不是本绑定的24私助会话：报归属不符，不报缺失，也不提供重建', async () => {
  stored = { header: { id: binding.session_id, cwd: root, agentPreset: 'standard' }, events: [] }; await credentials(); await access.start();
  expect(await access.snapshot()).toMatchObject({ phase: 'error', errorKind: 'session_mismatch' });
  await expect(access.preview('rebuild')).rejects.toThrow('无须重建');
});
it('凭据库读不出来、凭据属于别的绑定：与会话问题分开报，各给下一步', async () => {
  stored = own();
  await corrupt(); await access.start();
  expect(await access.snapshot()).toMatchObject({ phase: 'error', errorKind: 'credentials_unreadable' }); expect((await access.snapshot()).error).toContain('secrets.json');
  const file = join(root, '.24pa/weixin/secrets.json');
  await writeFile(file, JSON.stringify({ version: 1, bindings: {} })); await credentials();
  const vault = JSON.parse(await readFile(file, 'utf8'));
  vault.bindings[identity.generation].accountId = 'another-bot'; await writeFile(file, JSON.stringify(vault));
  await access.start(); expect(await access.snapshot()).toMatchObject({ phase: 'error', errorKind: 'credentials_mismatch' }); expect((await access.snapshot()).error).toContain('凭据归属');
});
it('宿主读会话的能力不可用时按原话报告原因，不归到缺失', async () => {
  await credentials();
  const broken = new WeixinAccess({ host: { get: () => null, sessions: { get: () => undefined, flush: async () => true } },
    context: () => ({ workspaceId: 'workspace', hostWorkspaceId: 'host-workspace', workspacePath: root, binding: 'binding', repo: repos.weixin, outbox: repos.outbox }),
    available: () => true, execute: work => work(), received: () => {}, request: async () => ({ http: 200, data: { ret: 0, msgs: [], get_updates_buf: '' } }) });
  await broken.start(); expect(await broken.snapshot()).toMatchObject({ phase: 'error', errorKind: 'unavailable' });
  expect((await broken.snapshot()).error).toContain('微信接入需要 dsh 的公开会话工厂'); await broken.close();
});
it('绑定退休后入口回到未绑定，不再带着上一条绑定的错误', async () => {
  await access.start(); expect((await access.snapshot()).error).toBeTruthy();
  const row = await repos.weixin.get(binding.generation);
  await repos.weixin.change(row.generation, row.version, 'retire', (await repos.weixin.impact(row.generation)).fingerprint);
  await access.start();
  expect(await access.snapshot()).toMatchObject({ phase: 'unbound', binding: null, error: null, errorKind: null });
});
it('重建会话：有未结投递或会话仍在时预览被拒；无未结时预览、确认后按原编号新建空白会话并沿用绑定', async () => {
  await credentials(); await access.start(); expect(await access.snapshot()).toMatchObject({ errorKind: 'session_missing' });
  const pending = await repos.outbox.enqueue({ dedupKey: 'pending-result', channel: 'weixin', target: 'owner', kind: 'text', content: { text: '原结果' }, deliveryTarget: identity, association: { inboxEventId: 'original-input' } });
  await expect(access.preview('rebuild')).rejects.toThrow('未结');
  await db.query('delete from pa24.outbox where id = $1', [pending.row.id]);
  const preview = await access.preview('rebuild');
  expect(preview).toMatchObject({ action: 'rebuild', sessionMissing: true, credentials: 'present', impact: { inbox: [], work: [], deliveries: [], unknown: [] }, current: { accountId: 'bot', ownerId: 'owner' } });
  expect(created).toEqual([]);
  await access.apply(preview.previewId);
  const state = await settled(value => value.phase === 'polling');
  expect(state).toMatchObject({ phase: 'polling', error: null, errorKind: null, binding: { generation: binding.generation, session_id: binding.session_id, session_ready: true } });
  expect(state.binding.session_rebuilt_at).toBeInstanceOf(Date);
  expect(created).toHaveLength(1); expect(created[0]).toMatchObject({ sessionId: binding.session_id, meta: { cwd: root, agentPreset: 'pa24' } });
  expect(resumed).toEqual([]);
  // The session is there now: a second rebuild must not touch it.
  await expect(access.preview('rebuild')).rejects.toThrow('仍在');
});
it('会话缺失且凭据不在时预览照常给出，但写明凭据不可用；登录失败等无关错误不清掉入口问题的类别，重建入口仍在', async () => {
  await access.start(); expect(await access.snapshot()).toMatchObject({ errorKind: 'session_missing' });
  expect(await access.preview('rebuild')).toMatchObject({ sessionMissing: true, credentials: 'absent' });
  await access.startLogin(); expect(await access.snapshot()).toMatchObject({ errorKind: 'session_missing' });
  expect((await access.snapshot()).error).toContain('微信二维码获取失败');
});
it('预览之后、确认之前出现未结记录：应用被拒，不新建会话', async () => {
  await credentials(); await access.start();
  const preview = await access.preview('rebuild');
  await repos.outbox.enqueue({ dedupKey: 'late-result', channel: 'weixin', target: 'owner', kind: 'text', content: { text: '原结果' }, deliveryTarget: identity, association: { inboxEventId: 'original-input' } });
  await expect(access.apply(preview.previewId)).rejects.toThrow('已改变');
  expect(created).toEqual([]); expect((await repos.weixin.get(binding.generation)).session_rebuilt_at).toBeNull();
});
it('同一身份续期遇到会话文件缺失：预览即说明无法保留原会话并指向重建，不在应用时才失败', async () => {
  await access.start();
  access.candidate = { id: 'candidate', accountId: 'bot', ownerId: 'owner', base: 'https://ilinkai.weixin.qq.com', token: 'test-private-token', workspaceBinding: 'binding' };
  await expect(access.preview('activate')).rejects.toThrow('续期无法保留原会话');
});

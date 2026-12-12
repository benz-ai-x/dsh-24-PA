import { expect, it } from 'vitest';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';
import { confirmation, installSetupCli } from '../helpers/feishu-setup.mjs';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const version = process.env.PA24_E2E_OFFICIAL_CONNECTORS;
it.skipIf(!version)('官方飞书连接器和真实宿主从体验模式核验、选择、重开并确认启用，外部平台由替身提供', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-setup-')));
  const llm = await startMockLlm({ scriptPath: join(root,'model.json'), logPath: join(root,'log.json') });
  let host, cli, workspaceBinding;
  const api = (op, data = {}) => host.api('feishu.setup', { workspaceBinding, op, ...data });
  const boot = async () => {
    await host?.stop({ keepRoot: true });
    host = await bootHost({ root,
      env: { PA24_WORKSPACE: '', PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: 'cli_app', PA24_FEISHU_APP_SECRET: 'secret-test-only',
        DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url },
      extraPlugins: ['@deepseek-ai/dsh-feishu@' + version], vendorClis: false,
      async beforeBoot({ profile }) { cli = await installSetupCli(root, join(profile, 'node_modules/@larksuite/cli/bin/lark-cli')); },
    });
    const current = await host.waitUntil(s => s.setupState === 'new' || s.setupState === 'ready');
    const state = current.setupState === 'new' ? await host.api('action', { type: 'workspace.start', setupToken: current.setupToken }) : current;
    workspaceBinding = state.workspaceBinding;
    return state;
  };
  try {
    const initial = await boot();
    const preview = await api('check');
    expect(preview).toMatchObject({ bound: false, account: { owner: 'ou_friend' }, preview: { action: 'bind' } });
    expect((await host.api('snapshot')).workspace.config.ownerOpenId).toBe('');
    const bound = await api('confirm', confirmation(preview));
    expect(bound).toMatchObject({ bound: true, mode: 'demo', connected: false, saved: 'bind' });
    let token = bound.token;
    for (const [kind,id] of [['calendar','cal1'], ['tasklist','guid1'], ['folder','folder2']]) {
      const list = await api('list', { kind, token });
      expect(list.page?.items.map(row => row.id)).toContain(id);
      const select = await api('preview', { token, id });
      expect(select.preview.action).toBe('save');
      const result = await api('confirm', confirmation(select, token));
      expect(result).toMatchObject({ saved: 'save', mode: 'demo', connected: false });
      token = result.token;
    }
    expect((await cli.read()).writes).toEqual([]);
    const old = workspaceBinding;
    const restored = await boot();
    expect(restored.workspace).toMatchObject({ localSessionId: initial.workspace.localSessionId,
      config: { mode: 'demo', ownerOpenId: 'ou_friend', folderToken: 'folder2', tasklistId: 'guid1', calendarId: 'primary' } });
    expect((await api('check', { workspaceBinding: old })).problem).toBe('changed');
    token = (await api('check')).token;
    const enable = await api('enablePreview', { token });
    expect(enable.preview.resources).toHaveLength(3);
    expect((await host.api('snapshot')).transport.connected).toBe(false);
    expect(await api('confirm', confirmation(enable, token))).toMatchObject({ saved: 'enable', mode: 'feishu', connected: true });
    const state = await host.api('snapshot');
    expect(state).toMatchObject({ workspace: { config: { mode: 'feishu' } }, work: [], outbox: [] });
    const sources = await host.api('sources', { workspaceBinding });
    expect(sources.entries.map(row => row.status)).toEqual(['verified', 'verified']);
    expect(await readFile(join(state.workspace.path,'AGENTS.md'),'utf8')).not.toContain('secret-test-only');
    const id = sources.entries.find(row => row.domain === 'calendar').id;
    const check = () => host.api('action', { type: 'source.check', sourceId: id, workspaceBinding })
      .then(result => result.entries.find(row => row.id === id).status);
    for (const change of [{ appId: 'wrong-app' }, { tenantKey: 'wrong-tenant' }]) {
      await cli.change({ ...cli.initial, ...change });
      expect(await check()).toBe('failed');
    }
    await cli.change(cli.initial);
    expect(await check()).toBe('verified');
    const inject = (eventId, tenantKey) => host.api('action', { type: 'test.inject',
      event: { eventId, tenantKey, senderOpenId: cli.initial.user.openId, appId: cli.initial.appId, text: '/24pa' } });
    await inject('foreign', 'wrong-tenant');
    await inject('owner', cli.initial.tenantKey);
    const delivered = await host.waitUntil(s => s.outbox.some(row => row.dedup_key === 'status:owner' && row.status === 'sent'),
      { label: 'original organization receives the status reply' });
    expect(delivered.outbox.some(row => row.dedup_key === 'status:foreign')).toBe(false);
    const db = new DatabaseSync(join(state.workspace.path, 'data', 'pa24.db'), { readOnly: true });
    try {
      expect(db.prepare("SELECT status FROM pa24_inbox WHERE event_id='foreign'").get().status).toBe('rejected');
      expect(db.prepare("SELECT tenant_key FROM pa24_binding WHERE tenant_key <> 'unknown'").all().map(row => row.tenant_key)).toEqual([cli.initial.tenantKey]);
    } finally { db.close(); }
    expect(llm.requests).toEqual([]);
  } finally {
    await host?.stop({ keepRoot: true });
    await llm.close();
    await rm(root, { recursive: true, force: true });
  }
}, 600000);

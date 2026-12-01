// #297 end-to-end: the dsh web page names a blank workspace session in session/create without a preset, and
// the host reorganizes that session under the default preset — including 24私助's own access session. Real dsh
// Loader and Host, real native sessions, SQLite, fake Feishu transport, scripted model. The page's request is
// replayed with `cwd` instead of `workspaceId`: the host accepts either and reuses a named blank session the
// same way. Each describe boots its own host so the access session starts blank.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
import { randomUUID } from 'node:crypto';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';
import { DEFAULT_CONFIG } from '../../lib/config.js';

const boot = async () => {
  const root = await mkdtemp(join(tmpdir(), 'pa24-owned-session-')), workspace = join(root, 'workspace'); await mkdir(workspace);
  await writeFile(join(workspace, 'AGENTS.md'), '# 自有会话预设验证\n\n```json\n' + JSON.stringify({ ...DEFAULT_CONFIG, storage: 'sqlite', mode: 'feishu', larkProfile: 'default', ownerOpenId: 'ou_test_owner', folderToken: 'fld_test', tasklistId: 'tl_test', calendarId: 'primary' }) + '\n```\n');
  const scriptPath = join(root, 'script.json'); await writeFile(scriptPath, JSON.stringify({ text: '已收到。' }));
  // Feishu mode needs a lark-cli the plugin row can name: a stand-in that only knows the owner.
  const binDir = join(root, 'bin'); await mkdir(binDir);
  const stubStatePath = join(root, 'lark-stub-state.json'); await writeFile(stubStatePath, JSON.stringify({ ownerOpenId: 'ou_test_owner' }));
  await writeFile(join(binDir, 'lark-cli'), `#!/bin/sh\nexec ${process.execPath} ${resolve(here, '../helpers/stub-lark-cli.mjs')} "$@"\n`); await chmod(join(binDir, 'lark-cli'), 0o755);
  const llm = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json'), recordInputs: true });
  const host = await bootHost({ env: { PA24_WORKSPACE: workspace, PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: 'cli_test_app', PA24_FEISHU_APP_SECRET: 'test_secret', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url, PA24_LARK_STUB_STATE: stubStatePath, PATH: `${binDir}:${process.env.PATH}` } });
  const h = {
    host, llm, workspace, api: host.api,
    async stop() { await host.stop(); await llm.close(); await rm(root, { recursive: true, force: true }); },
    inject: (eventId, text) => host.api('action', { type: 'test.inject', event: { eventId, senderOpenId: 'ou_test_owner', appId: 'cli_test_app', text } }),
    // What the page sends when it picks a blank session of the workspace: no preset named.
    webTakeover: sessionId => host.remote('session/create', { request: { sessionId, cwd: workspace } }),
    // Someone typing in that conversation on the page.
    webSay: (sessionId, text) => host.remote('session/prompt', { request: { requestId: randomUUID(), sessionId, mode: 'queue', content: [{ type: 'text', text }], clientTimeZone: 'Asia/Shanghai' } }),
    sessions: async () => (await host.remote('session/list', { _request: {} })).items,
    requestsWith: text => llm.requests.filter(request => (request.inputs ?? []).some(message => (message.content ?? []).some(part => part.type === 'text' && part.text?.includes(text)))),
    toolsOf(text) { return this.requestsWith(text).at(-1)?.tools; },
    async until(read, check, label, timeoutMs = 60_000) {
      for (let i = 0; i < timeoutMs / 250; i++) { const value = await read(); if (check(value)) return value; await new Promise(resolve => setTimeout(resolve, 250)); }
      throw new Error(`等待${label}超时：${JSON.stringify(await read()).slice(0, 1500)}\n宿主日志：${JSON.stringify(host.logs()).slice(-6000)}`);
    },
    async ready() {
      return host.waitUntil(value => value.workspace?.accessSessionId && value.transport?.connected === true, { label: '插件就绪' });
    },
  };
  return h;
};
const has24pa = tools => Array.isArray(tools) && tools.includes('pa24_delegate');

describe('接入会话：被网页点名之后', () => {
  let h, access, local;
  beforeAll(async () => { h = await boot(); const snap = await h.ready(); access = snap.workspace.accessSessionId; local = snap.workspace.localSessionId; }, 600000);
  afterAll(async () => { await h?.stop(); });

  it('空白时被网页改写，下一条飞书入站原地改回，不多出会话', async () => {
    expect((await h.sessions()).find(item => item.sessionId === access)?.blank).toBe(true);
    await h.webTakeover(access);
    expect((await h.sessions()).find(item => item.sessionId === access)?.blank).toBe(true);
    await h.inject('evt-1', '接入会话自愈验证');
    await h.until(() => h.toolsOf('接入会话自愈验证'), tools => Array.isArray(tools), '模型请求');
    expect(has24pa(h.toolsOf('接入会话自愈验证'))).toBe(true);
    expect((await h.sessions()).map(item => item.sessionId).sort()).toEqual([access, local].sort());
    expect((await h.api('snapshot')).workspace.accessSessionId).toBe(access);
  });

  it('有过对话之后，每条飞书入站都不再多铸会话', async () => {
    expect((await h.sessions()).find(item => item.sessionId === access)?.blank).toBe(false);
    for (const n of [2, 3]) {
      await h.inject(`evt-${n}`, `普通交办${n}`);
      await h.until(() => h.toolsOf(`普通交办${n}`), tools => Array.isArray(tools), `第 ${n} 条入站的模型请求`);
      expect(has24pa(h.toolsOf(`普通交办${n}`))).toBe(true);
      await new Promise(resolve => setTimeout(resolve, 1500));
      expect((await h.sessions()).map(item => item.sessionId).sort()).toEqual([access, local].sort());
    }
    expect((await h.api('snapshot')).workspace.accessSessionId).toBe(access);
  });
});

describe('接入会话：被网页收编并有人在网页里说话之后', () => {
  let h, access, local;
  beforeAll(async () => { h = await boot(); const snap = await h.ready(); access = snap.workspace.accessSessionId; local = snap.workspace.localSessionId; }, 600000);
  afterAll(async () => { await h?.stop(); });

  it('飞书入站改由新的接入会话承接，旧会话原样保留，主人收到通知', async () => {
    await h.webTakeover(access);
    await h.webSay(access, '在网页里说一句');
    await h.until(() => h.toolsOf('在网页里说一句'), tools => Array.isArray(tools), '网页那一句的模型请求');
    expect(has24pa(h.toolsOf('在网页里说一句'))).toBe(false); // the page's conversation runs under the default preset
    await h.inject('evt-after-takeover', '收编之后的飞书入站');
    await h.until(() => h.toolsOf('收编之后的飞书入站'), tools => Array.isArray(tools), '入站的模型请求');
    expect(has24pa(h.toolsOf('收编之后的飞书入站'))).toBe(true);
    const snap = await h.until(() => h.api('snapshot'), value => value.workspace.accessSessionId !== access, '新的接入会话');
    const fresh = snap.workspace.accessSessionId;
    expect(fresh).not.toBe(access);
    const ids = (await h.sessions()).map(item => item.sessionId).sort();
    expect(ids).toEqual([access, fresh, local].sort());
    expect((await h.sessions()).find(item => item.sessionId === access)?.blank).toBe(false);
    await h.until(() => h.api('snapshot'), value => (value.outbox ?? []).some(row => row.dedup_key === `notice:session-rebound:${fresh}` && row.status === 'sent'), '另建会话的通知');
    // The new access session carries the next inbound too.
    await h.inject('evt-after-rebind', '另建之后再来一条');
    await h.until(() => h.toolsOf('另建之后再来一条'), tools => Array.isArray(tools), '入站的模型请求');
    expect(has24pa(h.toolsOf('另建之后再来一条'))).toBe(true);
    expect((await h.sessions()).map(item => item.sessionId).sort()).toEqual([access, fresh, local].sort());
  });
});

// Computer-side review of the WeChat entry whose access session's file is missing (#314): what the card says, the
// rebuild preview, and the binding after a rebuild. An isolated real Host (SQLite); WeChat, Feishu and the model are
// local stand-ins. No real account is contacted.
// Prints one JSON object (the page address among it) once the entry is in the missing-session state.
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { bootHost } from '../packages/24pa/tests/helpers/host.mjs';
import { startMockLlm } from '../packages/24pa/tests/helpers/mock-llm.mjs';
import { startWeixinServer } from '../packages/24pa/tests/helpers/weixin-server.mjs';
import { DEFAULT_CONFIG } from '../packages/24pa/lib/config.js';

process.env.PA24_E2E_STORAGE = 'sqlite';
const root = await mkdtemp(join(tmpdir(), 'pa24-weixin-rebuild-ui-')), workspace = join(root, 'workspace'); await mkdir(workspace);
const scriptPath = join(root, 'model.json'); await writeFile(scriptPath, JSON.stringify({ text: '已收到本人文字。' }));
const llm = await startMockLlm({ scriptPath, logPath: join(root, 'model-requests.json') }); const wx = await startWeixinServer();
const state = join(root, 'lark.json'), bin = join(root, 'lark-cli');
await writeFile(state, JSON.stringify({ ownerOpenId: 'wx-fixture-feishu-owner', appId: 'cli_test_app' }));
await writeFile(bin, '#!/usr/bin/env node\nawait import(' + JSON.stringify(resolve('packages/24pa/tests/helpers/stub-lark-cli.mjs')) + ');\n'); await chmod(bin, 0o755);
await writeFile(join(workspace, 'AGENTS.md'), '# 微信接入会话缺失走查隔离工作区\n\n```json\n' + JSON.stringify({ ...DEFAULT_CONFIG, storage: 'sqlite', mode: 'feishu', ownerOpenId: 'wx-fixture-feishu-owner', folderToken: 'fixture-folder', tasklistId: 'fixture-list' }) + '\n```\n');
const env = { PA24_WORKSPACE: workspace, PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: 'cli_test_app', PA24_FEISHU_APP_SECRET: 'fixture-secret',
  PA24_LARK_STUB_STATE: state, PATH: `${root}:${process.env.PATH}`, DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url,
  PA24_TEST_WEIXIN_URL: wx.url, NODE_OPTIONS: `--import=${resolve('packages/24pa/tests/helpers/weixin-fetch-boundary.mjs')}` };
const boot = async reuse => {
  const host = await bootHost({ env, ...(reuse ? { root: reuse } : {}) });
  const binding = (await host.waitUntil(s => !!s.workspaceBinding && s.transport?.connected)).workspaceBinding;
  return { host, binding };
};
let { host, binding } = await boot();
const weixin = () => host.api('weixin', { workspaceBinding: binding });
const action = (action, extra = {}) => host.api('action', { type: 'weixin.change', action, workspaceBinding: binding, ...extra });
const waitFor = async check => {
  for (let n = 0; n < 150; n++) { const current = await weixin(); if (check(current)) return current; await delay(200); }
  throw new Error('微信状态超时: ' + JSON.stringify(await weixin()));
};
await action('login'); await waitFor(s => !!s.candidate);
const activation = await action('preview', { op: 'activate' }); await action('apply', { previewId: activation.previewId, confirm: true });
const bound = await waitFor(s => s.phase === 'polling');
// The file is removed the way a lost store leaves it: with the Host stopped.
const reuse = host.root, home = join(reuse, 'home'), session = bound.binding.session_id;
await host.stop({ keepRoot: true });
let removed = 0;
for (const key of await readdir(join(home, 'sessions'))) {
  try { await rm(join(home, 'sessions', key, session), { recursive: true }); removed++; } catch (error) { if (error.code !== 'ENOENT') throw error; }
}
if (removed !== 1) throw new Error(`expected one session directory for the binding, removed ${removed}`);
({ host, binding } = await boot(reuse));
const broken = await waitFor(s => s.phase === 'error');
console.log(JSON.stringify({ url: host.url, root, workspaceBinding: binding, weixin: { phase: broken.phase, errorKind: broken.errorKind, error: broken.error },
  boundary: '真实 dsh + SQLite；微信、飞书与模型均为本地替身，无真实账号调用；接入会话的持久目录已在宿主停止时删除，入口因文件缺失未启动' }, null, 2));
let stopping = false;
const stop = async () => { if (stopping) return; stopping = true; await host.stop(); await llm.close(); await wx.close(); await rm(root, { recursive: true, force: true }); process.exit(0); };
process.once('SIGINT', () => void stop()); process.once('SIGTERM', () => void stop());

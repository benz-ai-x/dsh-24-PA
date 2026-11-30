// Isolated review of WeChat as a plan's delivery target on a Host that carries no test mark (#281, spec 2.23).
// Until 2026-11-30 only a Host started with PA24_TRANSPORT=fake listed the option. Nothing here sets that mark:
// the workspace runs in demo mode with no channel at all, so what the page shows is what a working instance shows
// before its owner binds WeChat. The model is a local stub; no real account is contacted.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootHost } from '../packages/24pa/tests/helpers/host.mjs';
import { startMockLlm } from '../packages/24pa/tests/helpers/mock-llm.mjs';
import { DEFAULT_CONFIG } from '../packages/24pa/lib/config.js';

process.env.PA24_E2E_STORAGE = 'sqlite';
delete process.env.PA24_TRANSPORT;
const root = await mkdtemp(join(tmpdir(), 'pa24-weixin-open-ui-')), workspace = join(root, 'workspace');
await mkdir(workspace);
const llm = await startMockLlm({ logPath: join(root, 'model-requests.json') });
await writeFile(join(workspace, 'AGENTS.md'), '# 微信目标开放评审隔离工作区\n\n```json\n' + JSON.stringify({ ...DEFAULT_CONFIG, storage: 'sqlite' }) + '\n```\n');
const host = await bootHost({ env: { PA24_WORKSPACE: workspace, DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url } });
const snapshot = await host.waitUntil(row => !!row.workspaceBinding, { label: '微信目标开放评审工作区' });
const weixin = await host.api('weixin', { workspaceBinding: snapshot.workspaceBinding });
console.log(JSON.stringify({ url: host.url, root, workspaceBinding: snapshot.workspaceBinding, mode: DEFAULT_CONFIG.mode, PA24_TRANSPORT: process.env.PA24_TRANSPORT ?? null,
  transport: snapshot.transport, weixin: { phase: weixin.phase, binding: weixin.binding, hasSwitch: Object.keys(weixin).includes('notificationSupported') },
  boundary: '真实 dsh + SQLite；演示模式、没有任何渠道；模型为本地桩，无真实账号调用；没有设置 PA24_TRANSPORT=fake' }, null, 2));
let stopping = false;
const stop = async () => { if (stopping) return; stopping = true; await host.stop(); await llm.close(); await rm(root, { recursive: true, force: true }); process.exit(0); };
process.once('SIGINT', () => void stop()); process.once('SIGTERM', () => void stop());

// Shared by the Feishu suites. Each invocation owns its workspace, ledger,
// scripted model, CLI state and host, including any replacement after restart.
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { bootHost } from './host.mjs';
import { startMockLlm } from './mock-llm.mjs';
import { startHostLedger } from './pg.mjs';

export const unescapeJsonish = text => text.replace(/\\"/g, '"').replace(/\\\\/g, '\\');

export async function startFeishuSuite(name, { config = {}, memoScript, wikiNodeToken } = {}) {
  const resources = new AsyncDisposableStack();
  const close = () => resources.disposeAsync();
  try {
    const root = await mkdtemp(join(tmpdir(), `pa24-${name}-`));
    resources.defer(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
    const cluster = await startHostLedger();
    resources.defer(() => cluster.stop());
    const rows = async sql => JSON.parse(await cluster.query(`select coalesce(json_agg(t), '[]'::json) as v from (${sql}) t`));
    const scriptPath = join(root, 'llm-script.json');
    const writeScript = script => writeFile(scriptPath, JSON.stringify(script, null, 2));
    const llm = await startMockLlm({ scriptPath, logPath: join(root, 'llm-log.json') });
    resources.defer(() => llm.close());

    const workspace = join(root, 'workspace'), binDir = join(root, 'bin');
    await mkdir(workspace);
    await mkdir(binDir);
    const stubStatePath = join(root, 'lark-stub-state.json');
    const state = { ownerOpenId: 'ou_test_owner' };
    if (memoScript) Object.assign(state, { docs: [], calls: [], appId: 'cli_test_app' });
    await writeFile(stubStatePath, JSON.stringify(state));
    const launcher = join(binDir, 'lark-cli');
    await writeFile(launcher, `#!/bin/sh\nexec "${process.execPath}" "${join(import.meta.dirname, 'stub-lark-cli.mjs')}" "$@"\n`);
    await chmod(launcher, 0o755);
    const writeConfig = (patch = {}) => {
      const settings = {
        version: 1, storage: process.env.PA24_E2E_STORAGE === 'sqlite' ? 'sqlite' : 'postgres',
        mode: 'feishu', larkProfile: 'default', ownerOpenId: state.ownerOpenId, folderToken: 'fld_test',
        tasklistId: 'tl_test', calendarId: 'primary', timeZone: 'Asia/Shanghai', appIdEnv: 'PA24_FEISHU_APP_ID',
        appSecretEnv: 'PA24_FEISHU_APP_SECRET', pgDsnEnv: 'PA24_PG_DSN', workerModels: {},
        maxWorkers: memoScript ? 2 : 3,
        enabledWorkers: memoScript ? ['memo'] : ['memo', 'tasks', 'reminders', 'calendar', 'digest'],
        ...config, ...patch,
      };
      const intro = memoScript ? '固定接入会话接收委托，memo Worker 保存备忘。\n\n' : '';
      return writeFile(join(workspace, 'AGENTS.md'), '# 24私助工作区\n\n' + intro + '```json\n' + JSON.stringify(settings, null, 2) + '\n```\n');
    };
    await writeConfig({ wikiNodeToken });
    if (memoScript) await writeScript(memoScript);

    const env = {
      PA24_WORKSPACE: workspace, ...(cluster.dsn && { PA24_PG_DSN: cluster.dsn }),
      PA24_FEISHU_APP_ID: 'cli_test_app', PA24_FEISHU_APP_SECRET: 'test_secret', PA24_TRANSPORT: 'fake',
      DEEPSEEK_BASE_URL: llm.url, DEEPSEEK_API_KEY: 'test-key',
      PA24_LARK_STUB_STATE: stubStatePath, PATH: `${binDir}:${process.env.PATH}`,
    };
    const hostRoot = join(root, 'host');
    await mkdir(hostRoot);
    let host = await bootHost({ root: hostRoot, env });
    resources.defer(() => host.stop());
    const restart = async () => {
      await host.stop({ keepRoot: true });
      host = await bootHost({ root: hostRoot, env });
      return host;
    };
    const ready = () => host.waitUntil(
      s => s.readiness?.items?.some(i => i.id === 'postgres' && i.state === 'ok') && !!s.workspace && s.transport?.connected === true,
      { label: name + ' 插件就绪' },
    );
    const inject = event => host.api('action', { type: 'test.inject', event });
    const waitWorkItem = (title, label, timeoutMs = 180_000) =>
      host.waitUntil(s => (s.work ?? []).some(w => w.title === title && w.status === 'completed'), { timeoutMs, label });
    const waitOutbox = async (prefix, label, timeoutMs = 60_000) => {
      const sent = row => row.dedup_key.startsWith(prefix) && row.status === 'sent';
      const snap = await host.waitUntil(s => s.outbox?.some(sent), { timeoutMs, label: `${name} 发送（${label}）` });
      return snap.outbox.find(sent);
    };
    const waitToolResult = async (toolName, substr, label, timeoutMs = 60_000, since = 0) => {
      const latest = () => llm.log.slice(since).findLast(r => r.tools.includes(toolName) && r.toolResults.length > 0);
      const end = Date.now() + timeoutMs;
      do {
        const last = latest();
        if (last) {
          const result = unescapeJsonish(last.toolResults.join(''));
          if (result.includes(substr)) return result;
        }
        await delay(500);
      } while (Date.now() < end);
      const last = latest();
      throw new Error(`${name} 等待工具结果（${label}，含 "${substr}"）超时；最后工具结果：${last ? unescapeJsonish(last.toolResults.join('')).slice(0, 500) : '无'}`);
    };
    return { root, workspace, stubStatePath, cluster, rows, llm, get host() { return host; }, writeConfig, writeScript,
      inject, waitWorkItem, waitOutbox, waitToolResult, ready, restart, close };
  } catch (error) {
    await close();
    throw error;
  }
}

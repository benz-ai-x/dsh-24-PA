// Actual local Loader / SQLite UI fixture for the run history's event list; mock model, no external accounts.
// Puts on the ledger, through the product's own repositories, a start a restart gave up because the session of
// the run was nowhere to be gone on with (#346) and a start the host refused — as a restart leaves the one and a
// refused start leaves the other — each on a work item of its own.
// Build first; keep this worktree's lib unchanged while the fixture is running.
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_CONFIG } from '../packages/24pa/lib/config.js';
import { SqliteDb } from '../packages/24pa/lib/sqlite.js';
import { createRepos } from '../packages/24pa/lib/repo.js';
import { bootHost } from '../packages/24pa/tests/helpers/host.mjs';
import { startMockLlm } from '../packages/24pa/tests/helpers/mock-llm.mjs';
let root, host, llm, stopping = false;
async function stop() { if (stopping) return; stopping = true; await host?.stop(); await llm?.close(); if (root) await rm(root, { recursive: true, force: true }); }
process.once('SIGINT', () => void stop().then(() => process.exit(0)));
process.once('SIGTERM', () => void stop().then(() => process.exit(0)));
try {
  process.env.PA24_E2E_STORAGE = 'sqlite';
  root = await mkdtemp(join(tmpdir(), 'pa24-history-ui-')); const workspace = join(root, 'workspace'); await mkdir(workspace);
  await writeFile(join(workspace, 'AGENTS.md'), '# Isolated run history UI fixture\n\n```json\n' + JSON.stringify({ ...DEFAULT_CONFIG, storage: 'sqlite', enabledWorkers: ['memo'] }) + '\n```\n');
  const scriptPath = join(root, 'script.json'); await writeFile(scriptPath, JSON.stringify({ steps: [] }));
  llm = await startMockLlm({ scriptPath, logPath: join(root, 'model.json') });
  host = await bootHost({ env: { PA24_WORKSPACE: workspace, PA24_TRANSPORT: 'fake', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url } });
  const snapshot = await host.waitUntil(value => !!value.workspaceBinding && !!value.workspace?.localSessionId);

  const db = new SqliteDb(join(workspace, 'data', 'pa24.db')), repos = createRepos(db);
  /** A work item whose Worker's run has begun, as the admission leaves it. */
  const begun = async (id, title) => {
    const item = await repos.workItems.insert({ id, title, role: 'memo', instruction: `整理：${title}`, origin: 'local', parent_session_id: snapshot.workspace.localSessionId,
      delivery: 'parent', status: 'running', completion_criteria: '纪要已保存' });
    return repos.workItems.beginExecution(item, workspace, 'start');
  };
  const givenUp = await begun('pa24-work-memo-ui-given-up', '整理晨会纪要');
  await repos.workerRuns.giveUp(givenUp.active_worker_run_id, '宿主里没有留下这次运行的原会话。这次启动已放弃，未执行任何动作；已另行启动。');
  await repos.workItems.update(givenUp.id, { status: 'completed', progress: '执行已结束，结果已保存' });
  const refused = await begun('pa24-work-memo-ui-refused', '汇总本周待办');
  await db.withTransaction(tx => repos.workerRuns.rejected(refused.id, '宿主明确未接纳输入', tx));
  await repos.workItems.update(refused.id, { status: 'failed', progress: '宿主未接纳输入' });
  const events = (await db.query('select w.title, r.status, r.stop_reason from pa24.worker_run r join pa24.work_item w on w.id = r.work_item_id order by r.created_at')).rows;
  console.log(JSON.stringify({ url: host.url, root, workspace, boundary: true, platform: 'local stubs only; no external account writes',
    events }, null, 2));
  await new Promise(() => {});
} catch (error) { await stop(); throw error; }

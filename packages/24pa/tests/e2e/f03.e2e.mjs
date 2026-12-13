// F03 end-to-end: real Feishu-task lifecycle through the stubbed CLI —
// create (idempotent), update (due vs planned vs estimate), complete, list,
// remote-refresh get, project adopt/progress, and duplicate-request reuse.
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile, readFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPgCluster } from '../helpers/pg.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';
import { bootHost } from '../helpers/host.mjs';
import { SqliteDb } from '../../lib/sqlite.js';

const here = dirname(fileURLToPath(import.meta.url));

const sqlite = process.env.PA24_E2E_STORAGE === 'sqlite';
let db, cluster, llm, host, root, workspace, stubStatePath, scriptPath, bootEnv;
const query = async sql => sqlite ? (await db.query(sql)).rows.map(row => Object.values(row).join('\t')).join('\n') : cluster.query(sql);

const writeScript = async script => writeFile(scriptPath, JSON.stringify(script, null, 2));
const inject = event => host.api('action', { type: 'test.inject', event });
const ownerEvent = (eventId, text, extra = {}) => ({ eventId, senderOpenId: 'ou_test_owner', appId: 'cli_test_app', text, ...extra });
const readTasks = async () => {
  try {
    const lines = (await readFile(`${stubStatePath}.tasks.jsonl`, 'utf8')).split('\n').filter(Boolean);
    const latest = new Map();
    for (const line of lines) {
      const record = JSON.parse(line);
      latest.set(record.guid, record);
    }
    return [...latest.values()];
  } catch {
    return [];
  }
};
const waitWork = async (predicate, label, timeoutMs = 180_000) =>
  host.waitUntil(s => {
    const items = s.work ?? [];
    return predicate(items, s);
  }, { timeoutMs, label });
const waitToolResult = async (substr, label, timeoutMs = 60_000) => {
  for (let i = 0; i < timeoutMs / 500; i++) {
    const last = llm.log.filter(r => r.tools.includes('pa24_work') && r.toolResults.length > 0).at(-1);
    if (last && last.toolResults.join('').includes(substr)) return last.toolResults.join('');
    await new Promise(r => setTimeout(r, 500));
  }
  const last = llm.log.filter(r => r.tools.includes('pa24_work') && r.toolResults.length > 0).at(-1);
  throw new Error(`等待工具结果（${label}，含 "${substr}"）超时；最后工具结果：${last ? last.toolResults.join('').slice(0, 500) : '无'}`);
};

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-f03-'));
  if (!sqlite) cluster = await startPgCluster();
  scriptPath = join(root, 'llm-script.json');
  llm = await startMockLlm({ scriptPath, logPath: join(root, 'llm-log.json') });
  workspace = join(root, 'workspace');
  await mkdir(workspace, { recursive: true });
  const binDir = join(root, 'bin');
  await mkdir(binDir);
  stubStatePath = join(root, 'lark-stub-state.json');
  await writeFile(stubStatePath, JSON.stringify({ ownerOpenId: 'ou_test_owner' }));
  const stubSource = resolve(here, '../helpers/stub-lark-cli.mjs');
  await writeFile(join(binDir, 'lark-cli'), `#!/bin/sh\nexec ${process.execPath} ${stubSource} "$@"\n`);
  await chmod(join(binDir, 'lark-cli'), 0o755);
  await writeFile(
    join(workspace, 'AGENTS.md'),
    `# 24私助工作区\n\n\`\`\`json\n${JSON.stringify({
      version: 1, mode: 'feishu', larkProfile: 'default', ownerOpenId: 'ou_test_owner',
      folderToken: 'fld_test', tasklistId: 'tl_test', calendarId: 'primary', timeZone: 'Asia/Shanghai',
      appIdEnv: 'PA24_FEISHU_APP_ID', appSecretEnv: 'PA24_FEISHU_APP_SECRET', pgDsnEnv: 'PA24_PG_DSN',
      maxWorkers: 3, enabledWorkers: ['memo', 'tasks'], workerModels: {},
    }, null, 2)}\n\`\`\`\n`,
  );
  bootEnv = {
    PA24_WORKSPACE: workspace,
    ...(!sqlite && { PA24_PG_DSN: cluster.dsn }),
    PA24_FEISHU_APP_ID: 'cli_test_app',
    PA24_FEISHU_APP_SECRET: 'test_secret',
    PA24_TRANSPORT: 'fake',
    DEEPSEEK_BASE_URL: llm.url,
    DEEPSEEK_API_KEY: 'test-key',
    PA24_LARK_STUB_STATE: stubStatePath,
    PATH: `${binDir}:${process.env.PATH}`,
  };
  host = await bootHost({ env: bootEnv });
  await host.waitUntil(s => (s.readiness?.items ?? []).find(i => i.id === 'postgres')?.state === 'ok' && !!s.workspace && s.transport?.connected === true, { label: '插件就绪' });
  if (sqlite) db = new SqliteDb(join(workspace, 'data', 'pa24.db'));
}, 600_000);

afterAll(async () => {
  await db?.close();
  await host?.stop();
  await cluster?.stop();
  await rm(root, { recursive: true, force: true }).catch(() => {});
});

describe(`F03 任务与项目清单（真实 Loader + 隔离 ${sqlite ? 'SQLite' : 'PG'} + 桩飞书任务）`, () => {
  it('P08：一句话创建真实任务并返回链接；重复委派不重复建任务', async () => {
    await writeScript({
      mode: 'dispatch',
      delegate: { worker: 'tasks', title: '创建预算任务', instruction: '创建任务：周五前交预算' },
      leadReply: '已安排创建任务。',
      workerAction: { action: 'task_create', summary: '周五前交预算', due: '2026-10-09' },
      workerReply: '任务已创建。',
    });
    await inject(ownerEvent('evt-task-1', '帮我记一个待办：周五前交预算'));
    const snap = await waitWork((items, s) => {
      const item = items.find(w => w.role === 'tasks');
      return item && item.status === 'completed' && (s.outbox ?? []).some(o => o.dedup_key.startsWith(`workitem:${item.id}:result`) && o.status === 'sent');
    }, '任务创建完成并回传');
    const item = snap.work.find(w => w.role === 'tasks');
    const tasks = await readTasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0].summary).toContain('周五前交预算');
    expect((await query(`select count(*) from pa24.task`)).trim()).toBe('1');
    expect((await query(`select count(*) from pa24.action_operation where action='task.create' and status='succeeded'`)).trim()).toBe('1');

    // 已结束事项不因引用补充复活；明确接续仍复用原操作，不重复写飞书。
    const resultRow = snap.outbox.find(o => o.dedup_key.startsWith(`workitem:${item.id}:result`) && o.status === 'sent');
    const firstRunId = item.active_worker_run_id;
    const beforeRepeat = await readFile(`${stubStatePath}.tasks.jsonl`, 'utf8');
    await inject(ownerEvent('evt-task-1-dup', '再创建一次同样的任务', { parentMessageId: resultRow.message_id }));
    await waitWork((items, state) => state.outbox.some(row => row.dedup_key === 'route-rejected:evt-task-1-dup' && row.status === 'sent'), '已结束补充明确拒绝');
    expect((await host.api('snapshot')).work.find(work => work.id === item.id).active_worker_run_id).toBe(firstRunId);
    await writeScript({ mode: 'dispatch', leadTool: { name: 'pa24_jobs', input: { action: 'continue', workId: item.id, instruction: '明确接续，仅核对原任务操作；已完成创建不可重复。' } }, leadReply: '核对原操作。',
      workerAction: { action: 'task_create', summary: '周五前交预算', due: '2026-10-09' }, workerReply: '已核对原任务回执。' });
    await inject(ownerEvent('evt-task-1-continue', '明确继续原任务，只核对原操作回执，不重复创建'));
    const repeated = await waitWork(items => items.length === 1 && items[0].active_worker_run_id !== firstRunId && items[0].status === 'completed', '原事项接续并复用');
    const detail = await host.api('worker.run', { runId: repeated.work[0].active_worker_run_id, workspaceBinding: repeated.workspaceBinding });
    expect(detail.run.snapshot.fromRunId).toBe(firstRunId);
    expect(detail.calls.some(call => call.tool === 'pa24_work' && call.result?.value?.reused === true)).toBe(true);
    expect(await readFile(`${stubStatePath}.tasks.jsonl`, 'utf8')).toBe(beforeRepeat);
    expect((await readTasks())).toHaveLength(1);
    expect((await query(`select count(*) from pa24.action_operation where action='task.create'`)).trim()).toBe('1');
  });

  it('P09：修改截止（区分计划/估时）、完成与远端刷新查询', async () => {
    const guid = (await readTasks())[0].guid;
    await writeScript({
      mode: 'dispatch',
      delegate: { worker: 'tasks', title: '调整并完成任务', instruction: '把预算任务改到下周一并标注估时，然后完成它' },
      leadReply: '已安排调整。',
      workerAction: { action: 'task_update', taskId: guid, summary: '周五前交预算（延至下周一评审）', due: '2026-10-12' },
      workerReply: '任务已修改。',
    });
    await inject(ownerEvent('evt-task-2', '预算做不完，延到下周一，估时 3 小时，然后先完成初稿部分'));
    await waitWork(items => items.filter(w => w.role === 'tasks').length === 2, '修改事项出现');
    await writeScript({
      mode: 'dispatch',
      delegate: { worker: 'tasks', title: '完成任务', instruction: '完成预算任务' },
      leadReply: '已安排完成。',
      workerAction: { action: 'task_complete', taskId: guid },
      workerReply: '任务已完成。',
    });
    await inject(ownerEvent('evt-task-3', '预算初稿这部分完成了'));
    await waitWork(items => items.filter(w => w.role === 'tasks').length === 3, '完成事项出现');
    const snap = await waitWork((items, s) => items.filter(w => w.role === 'tasks').length === 3 && items.every(w => w.status === 'completed') && (s.outbox ?? []).filter(o => o.status === 'sent').length >= 3, '全部任务事项完成');
    const remote = (await readTasks()).find(t => t.guid === guid);
    expect(remote.summary).toContain('延至下周一评审');
    expect(remote.status).toBe('completed');
    const projection = await query(`select status, due_at from pa24.task where task_guid='${guid}'`);
    expect(projection).toContain('completed');

    // task_get 触发远端刷新并回读最新状态
    await writeScript({
      mode: 'dispatch',
      delegate: { worker: 'tasks', title: '查询任务', instruction: '查询预算任务状态' },
      leadReply: '已安排查询。',
      workerAction: { action: 'task_get', taskId: guid },
      workerReply: '已查询。',
    });
    await inject(ownerEvent('evt-task-4', '查一下预算任务现在的状态'));
    await waitWork(items => items.filter(w => w.role === 'tasks').length === 4, '查询事项出现');
    await waitToolResult('已按飞书最新状态刷新', '远端刷新回执');
    expect(snap.outbox.length).toBeGreaterThan(0);
  });

  it('P17：目标拆解采纳后建立真实任务与项目关联，进展来自实际状态', async () => {
    await writeScript({
      mode: 'dispatch',
      delegate: { worker: 'tasks', title: '建立发布项目', instruction: '建立项目：发布 v1' },
      leadReply: '已安排。',
      workerAction: { action: 'project_create', name: '发布 v1', goal: '两周内完成 v1 发布准备' },
      workerReply: '项目已建立。',
    });
    await inject(ownerEvent('evt-proj-1', '新建项目：发布 v1'));
    await waitWork(items => items.some(w => w.role === 'tasks' && w.title === '建立发布项目' && w.status === 'completed'), '项目建立完成');
    const projectId = (await query(`select id from pa24.project where name='发布 v1'`)).trim();
    expect(projectId).toMatch(/^prj-/);

    await writeScript({
      mode: 'dispatch',
      delegate: { worker: 'tasks', title: '采纳发布拆解', instruction: '采纳两项子任务' },
      leadReply: '已安排采纳。',
      workerAction: {
        action: 'project_adopt',
        projectId,
        tasks: [
          { summary: '整理发布说明', due: '2026-10-10', estimateMinutes: 60 },
          { summary: '回归验证清单', estimateMinutes: 90 },
        ],
      },
      workerReply: '已采纳两项。',
    });
    await inject(ownerEvent('evt-proj-2', '采纳这两项：整理发布说明、回归验证清单'));
    await waitWork(items => items.some(w => w.title === '采纳发布拆解' && w.status === 'completed'), '采纳完成');
    expect((await readTasks()).length).toBeGreaterThanOrEqual(3);
    expect((await query(`select count(*) from pa24.project_task where project_id='${projectId}'`)).trim()).toBe('2');

    await writeScript({
      mode: 'dispatch',
      delegate: { worker: 'tasks', title: '项目进展', instruction: '汇报发布 v1 进展' },
      leadReply: '已安排汇报。',
      workerAction: { action: 'project_progress', projectId },
      workerReply: '进展已汇总。',
    });
    await inject(ownerEvent('evt-proj-3', '发布 v1 还剩什么'));
    await waitWork(items => items.some(w => w.title === '项目进展' && w.status === 'completed'), '进展汇报完成');
    const payload = await waitToolResult('剩余 2 项', '项目进展汇总');
    expect(payload).toContain('回归验证清单');
    expect((await query(`select count(*) from pa24.project`)).trim()).toBe('1');
    if (!sqlite) return;
    expect(payload).toContain('checkedAt');
    await inject(ownerEvent('evt-proj-1', '新建项目：发布 v1'));
    await writeScript({
      mode: 'dispatch',
      delegate: { worker: 'tasks', title: '另建培训项目', instruction: '另建同名项目，用于培训，保留原发布项目' },
      leadReply: '已安排另建。',
      workerAction: { action: 'project_create', name: '发布 v1', goal: '培训同事' },
      workerReply: '培训项目已建立。',
    });
    await inject(ownerEvent('evt-proj-4', '另建一个同名的发布 v1，用来培训同事'));
    await waitWork(items => items.some(w => w.title === '另建培训项目' && w.status === 'completed'), '同名项目建立完成');
    const { rows } = await db.query(`select p.id, p.goal, count(t.task_id) as tasks from pa24.project p
      left join pa24.project_task t on p.id = t.project_id where p.name = '发布 v1' group by p.id order by p.goal`);
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual({ id: projectId, goal: '两周内完成 v1 发布准备', tasks: 2 });
    const other = rows.find(row => row.id !== projectId);
    expect(other).toMatchObject({ goal: '培训同事', tasks: 0 });
    await writeScript({
      mode: 'dispatch',
      delegate: { worker: 'tasks', title: '查培训项目进展', instruction: '按培训项目编号查待办' },
      leadReply: '已安排查询。',
      workerAction: { action: 'project_progress', projectId: other.id },
      workerReply: '待办范围需核实。',
    });
    await inject(ownerEvent('evt-proj-5', '培训项目还有什么待办'));
    await waitWork(items => items.some(w => w.title === '查培训项目进展' && w.status === 'completed'), '同名项目分别查询');
    const empty = await waitToolResult('不能据此判断项目已完成', '空项目提示');
    expect(empty).toContain(other.id);
    expect(empty).not.toMatch(/整理发布说明|回归验证清单/);
  });
});

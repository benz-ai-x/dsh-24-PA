import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { SqliteDb } from '../../lib/sqlite.js';
import { bootHost, dshBin } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';
import { journey, modelSteps } from '../helpers/desktop-journey.mjs';

// The Loader, owner session, Auto plugin, SQLite ledger, native schedule and
// worker actions are real. Only the model and platform responses are scripted.
it('桌面只受理本人确认的两项同步和工作日晨报，重启核对原件不重复创建', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-desktop-work-')));
  const workspace = join(root, 'workspace'), file = join(root, 'lark.json'), scriptPath = join(root, 'model.json');
  const appId = 'cli_test_app', ownerOpenId = 'ou_synthetic';
  const autoReview = resolve(dirname(dshBin()), '../../../packages/experimental/auto-review');
  let host, model, db, binding, sessionId;
  try {
    await mkdir(workspace);
    const config = { ...DEFAULT_CONFIG, storage: 'sqlite', mode: 'feishu', ownerOpenId, folderToken: 'folder', tasklistId: 'tasks',
      calendarId: 'day', enabledWorkers: ['calendar', 'tasks', 'skill', 'digest', 'reminders'], extraBusinessSkills: ['daily-planning'] };
    await writeFile(join(workspace, 'AGENTS.md'), '# 24私助\n\n\x60\x60\x60json\n' + JSON.stringify(config) + '\n\x60\x60\x60\n');
    await writeFile(file, JSON.stringify({ appId, ownerOpenId }));
    await writeFile(join(root, 'lark-cli'), '#!' + process.execPath + '\nawait import(' + JSON.stringify(resolve('tests/helpers/stub-lark-cli.mjs')) + ');\n');
    await chmod(join(root, 'lark-cli'), 0o755);
    await writeFile(scriptPath, '{}');
    model = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json') });
    const env = { PA24_WORKSPACE: workspace, PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: appId, PA24_FEISHU_APP_SECRET: 'fixture-secret',
      PA24_LARK_STUB_STATE: file, PATH: root + ':' + process.env.PATH, DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: model.url };
    const boot = async (reuseInstalled = false) => {
      host = await bootHost({ root, env, extraPlugins: [autoReview], reuseInstalled });
      const snap = await host.waitUntil(s => s.workspaceBinding && s.workspace?.localSessionId && s.transport?.connected);
      binding = snap.workspaceBinding;
      sessionId = snap.workspace.localSessionId;
    };
    await boot();
    db = new SqliteDb(join(workspace, 'data', 'pa24.db'));
    const read = () => host.api('desktop', { workspaceBinding: binding });
    const writes = async () => (await readFile(file + '.calls.jsonl', 'utf8')).trim().split('\n').map(line => JSON.parse(line).args)
      .filter(args => args[2] === 'create' && ['calendar', 'task'].includes(args[0])).map(args => args[0]);
    expect((await host.remote('permissionPresets/set', { request: { sessionId, preset: 'auto' } })).currentValue).toBe('auto');
    const change = input => host.api('desktop.change', { workspaceBinding: binding, ...input });
    for (const id of ['prepare', 'sync', 'pause']) {
      await writeFile(scriptPath, JSON.stringify({ steps: modelSteps(id) }));
      await host.remote('session/prompt', { request: { sessionId, mode: 'queue', requestId: randomUUID(),
        content: [{ type: 'text', text: journey[id][0] }], clientTimeZone: 'Asia/Shanghai' } });
      const status = await host.remote('session/wait', { request: { sessionId, timeoutMs: 15000, maxMessages: 1 } });
      expect(status.reason).toBe('idle');
      if (id === 'prepare') {
        const {items, revision, goalPreview} = await read();
        expect(items).toEqual([]);
        const result = await change({ op:'goal_save', expectedRevision:revision, ...goalPreview, confirm:true });
        expect(result.state.items).toEqual(goalPreview.steps);
      }
    }
    const original = await read();
    expect(original.items).toHaveLength(6);
    expect(original.items.find(item => item.target === 'wecom').paused).toBe(true);
    const receipts = [];
    const inspect = id => change({ op: 'inspect', id, requestId: randomUUID(), expectedRevision: 0 });
    for (const kind of ['brief', 'event', 'todo']) {
      const state = await read();
      const item = state.items.find(row => row.kind === kind && row.target === 'feishu');
      const input = { id: item.id, expectedRevision: state.revision, requestId: randomUUID() };
      const { preview } = await change({ op: 'preview', ...input });
      expect(!!preview.blocked, preview.details.join(' ')).toBe(false);
      expect((await read()).revision).toBe(state.revision);
      await writeFile(scriptPath, JSON.stringify({ mode: 'dispatch', workerAction: { action: kind === 'event' ? 'calendar_create' : 'task_create' },
        defaultReply: JSON.stringify({ risk: 'low', decision: 'allow' }) }));
      const confirmation = { ...input, op: 'confirm', confirm: true, fingerprint: preview.fingerprint };
      const { receipt } = await change(confirmation);
      expect((await change(confirmation)).state.revision).toBe(state.revision + 1);
      if (kind === 'brief') {
        expect(receipt.status, receipt.message).toBe('enabled');
        receipts.push({ id: item.id, planId: receipt.planId, status: 'enabled' });
      } else {
        let latest;
        for (let i = 0; i < 70; i++) {
          latest = (await inspect(item.id)).receipt;
          if (latest.status === 'verified' && latest.delivery === 'delivered') break;
          await new Promise(resolve => setTimeout(resolve, 250));
        }
        if (latest.status !== 'verified' || latest.delivery !== 'delivered') {
          const work = (await db.query('select id,status,progress,result from pa24.work_item where id=$1', [receipt.workId])).rows;
          const worker = model.log.filter(row => row.tools.includes('pa24_work')).map(row => [row.step, row.toolResults.at(-1)?.slice(0, 450)]);
          throw new Error(JSON.stringify({ work, worker, latest }));
        }
        expect(latest, latest.message).toMatchObject({ status: 'verified', workId: receipt.workId, objectId: expect.any(String) });
        receipts.push({ id: item.id, status: 'verified', workId: latest.workId, objectId: latest.objectId, operationId: latest.operationId });
      }
    }
    expect(await writes()).toEqual(['calendar', 'task']);
    expect((await db.query('select schedule_spec from pa24.digest_plan')).rows)
      .toMatchObject([{ schedule_spec: { weekly: { weekdays: [1, 2, 3, 4, 5], time: '08:00:00' } } }]);
    const originalSession = sessionId;
    await host.stop({ keepRoot: true });
    await boot(true);
    expect(sessionId).toBe(originalSession);
    for (const { id, ...expected } of receipts) expect((await inspect(id)).receipt).toMatchObject(expected);
    expect((await read()).items.find(row => row.title === '选题会').workId).toBeUndefined();
    expect(await writes()).toEqual(['calendar', 'task']);
    // A panel confirmation never stands in for the worker's own host review.
    // Both a valid denial and an unreadable decision must stop before the CLI.
    for (const [title, expected, review] of [['复盘', 'denied', JSON.stringify({ risk: 'medium', decision: 'deny' })],
      ['总结', 'review_failed', '不是有效的审查结果']]) {
      const text = '明天 18:00 到 18:30 安排' + title + '并同步到飞书';
      const steps = modelSteps('prepare');
      steps[0].tool.input = { action: 'desktop_prepare', drafts: [{ kind: 'event', title, day: 'tomorrow',
        time: '18:00', end: '18:30', target: 'feishu', quote: text }] };
      await writeFile(scriptPath, JSON.stringify({ steps }));
      await host.remote('session/prompt', { request: { sessionId, mode: 'queue', requestId: randomUUID(),
        content: [{ type: 'text', text }], clientTimeZone: 'Asia/Shanghai' } });
      await host.remote('session/wait', { request: { sessionId, timeoutMs: 15000, maxMessages: 1 } });
      const state = await read();
      const id = state.items.find(row => row.title === title).id;
      const input = { id, expectedRevision: state.revision, requestId: randomUUID() };
      const { preview } = await change({ ...input, op: 'preview' });
      await writeFile(scriptPath, JSON.stringify({ mode: 'dispatch', workerAction: { action: 'calendar_create' }, defaultReply: review }));
      const confirm = { ...input, op: 'confirm', confirm: true, fingerprint: preview.fingerprint };
      const { receipt } = await change(confirm);
      let latest;
      for (let i = 0; i < 40; i++) {
        latest = (await inspect(id)).receipt;
        if (latest.status === expected) break;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      expect(latest).toMatchObject({ status: expected, workId: receipt.workId });
      expect((await change(confirm)).receipt).toEqual(latest);
      expect((await change({ ...confirm, locale: 'en' })).receipt).toMatchObject({
        status: expected, workId: receipt.workId, message: expect.stringMatching(/DSH Auto review.*tool did not run/),
      });
      expect((await db.query('select id from pa24.action_operation where work_item_id=$1', [receipt.workId])).rows).toEqual([]);
      expect(await writes()).toEqual(['calendar', 'task']);
    }
    const previouslyUnsettled = (await db.query(
      "select id, revision from pa24.work_item where status in ('accepted','queued','running','waiting_input','needs_reconciliation')",
    )).rows;
    for (const item of previouslyUnsettled) {
      await host.api('action', { type: 'work.change', op: 'stop', confirm: true, workId: item.id, requestId: randomUUID(), expectedRevision: item.revision, workspaceBinding: binding });
    }
    const pendingTitle = '待核对专场';
    const pendingText = '明天 18:00 到 18:30 安排' + pendingTitle + '并同步到飞书';
    const steps = modelSteps('prepare');
    steps[0].tool.input = { action: 'desktop_prepare', drafts: [{ kind: 'event', title: pendingTitle, day: 'tomorrow',
      time: '18:00', end: '18:30', target: 'feishu', quote: pendingText }] };
    await writeFile(scriptPath, JSON.stringify({ steps }));
    await host.remote('session/prompt', { request: { sessionId, mode: 'queue', requestId: randomUUID(),
      content: [{ type: 'text', text: pendingText }], clientTimeZone: 'Asia/Shanghai' } });
    await host.remote('session/wait', { request: { sessionId, timeoutMs: 15000, maxMessages: 1 } });
    const stale = await read();
    const unsynced = stale.items.find(row => row.title === pendingTitle);
    expect(unsynced).toMatchObject({ target: 'feishu' });
    const staleRequest = { id: unsynced.id, expectedRevision: stale.revision, requestId: randomUUID() };
    const { preview: stalePreview } = await change({ op: 'preview', ...staleRequest });
    expect(stalePreview.fingerprint).toBeTruthy();
    const oldBinding = binding;
    const workBefore = (await db.query('select id from pa24.work_item order by id')).rows;
    const remaining = config.enabledWorkers.filter(role => role !== 'calendar');
    const updated = await host.api('action', { type: 'workspace.config-update', workspaceBinding: binding, config: { enabledWorkers: remaining } });
    expect(updated.workspace.localSessionId).toBe(sessionId);
    binding = updated.workspaceBinding;
    const confirmation = { ...staleRequest, op: 'confirm', confirm: true, fingerprint: stalePreview.fingerprint };
    await expect(change(confirmation)).rejects.toThrow(/启用|变化|核对|确认/);
    expect((await db.query('select id from pa24.work_item order by id')).rows).toEqual(workBefore);
    expect((await read()).items.find(row => row.id === unsynced.id).workId).toBeUndefined();
    const alternate = join(root, 'alternate-workspace');
    const switched = await host.api('action', { type: 'workspace.bind', path: alternate, workspaceBinding: binding });
    expect(switched.workspaceBinding).not.toBe(oldBinding);
    const check = new SqliteDb(join(alternate, 'data', 'pa24.db'));
    try {
      await expect(host.api('desktop.change', { workspaceBinding: oldBinding, ...confirmation })).rejects.toThrow(/工作区已切换/);
      expect((await check.query('select id from pa24.work_item')).rows).toEqual([]);
      expect((await db.query('select id from pa24.work_item order by id')).rows).toEqual(workBefore);
      expect(await writes()).toEqual(['calendar', 'task']);
    } finally { await check.close(); }
  } finally {
    await db?.close();
    await host?.stop();
    await model?.close();
    await rm(root, { recursive: true, force: true });
  }
});

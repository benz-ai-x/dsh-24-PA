// Real Loader, native Sessions, scheduler and ledger. Only model responses and
// platform processes are local fixtures; this is not a five-day user trial.
import { expect, it } from 'vitest';
import { appendFile, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';
import { startPgCluster } from '../helpers/pg.mjs';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { localDay } from '../../lib/calendar-time.js';

it('近期重点→建议→采纳→复盘→原生定时建议→重启：首页与对话共享记录', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pa24-method-e2e-')), workspace = join(root, 'workspace'), bin = join(root, 'bin');
  let host, cluster, llm;
  try {
    const storage = process.env.PA24_E2E_STORAGE === 'postgres' ? 'postgres' : 'sqlite', zone = 'Asia/Shanghai', date = localDay(new Date(), zone).date;
    if (storage === 'postgres') cluster = await startPgCluster();
    await mkdir(workspace); await mkdir(bin);
    const state = join(root, 'lark.json'), scriptPath = join(root, 'script.json');
    await writeFile(state, JSON.stringify({ ownerOpenId: 'ou_methods', appId: 'cli_methods' }));
    const task = { guid: 'important-undated', summary: '客户方案', status: 'open', tasklists: [{ tasklist_guid: 'personal-list' }], members: [{ id: 'ou_methods', type: 'user', role: 'assignee' }] };
    await appendFile(state + '.tasks.jsonl', JSON.stringify(task) + '\n');
    await writeFile(join(bin, 'lark-cli'), '#!/usr/bin/env node\nawait import(' + JSON.stringify(resolve('tests/helpers/stub-lark-cli.mjs')) + ');\n');
    await chmod(join(bin, 'lark-cli'), 0o755);
    const sources = { version: 1, entries: [{ id: 'todos', domain: 'todo', platform: 'feishu', name: '个人待办', purpose: 'personal', ownerId: 'ou_methods', resourceKind: 'tasklist', resourceId: 'personal-list', filter: 'all', access: 'readwrite', enabled: true }], defaults: { calendar: null, todo: 'todos' }, mappings: [], meetingDurationMinutes: null };
    await writeFile(join(workspace, 'AGENTS.md'), '# 工作方法隔离验收\n\n```json\n' + JSON.stringify({ ...DEFAULT_CONFIG, storage, mode: 'feishu', ownerOpenId: 'ou_methods', timeZone: zone, folderToken: 'folder', tasklistId: 'personal-list',
      sources, enabledWorkers: ['calendar', 'digest', 'skill'], extraBusinessSkills: ['daily-planning', 'daily-review'] }) + '\n```\n');
    await writeFile(scriptPath, '{}'); llm = await startMockLlm({ scriptPath, logPath: join(root, 'llm.json'), recordInputs: true });
    const env = { PA24_WORKSPACE: workspace, PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: 'cli_methods', PA24_FEISHU_APP_SECRET: 'methods-test-secret', PA24_LARK_STUB_STATE: state,
      PATH: `${bin}:${process.env.PATH}`, DEEPSEEK_API_KEY: 'methods-test-key', DEEPSEEK_BASE_URL: llm.url, ...(cluster ? { PA24_PG_DSN: cluster.dsn } : {}) };
    host = await bootHost({ env });
    let ready = await host.waitUntil(row => !!row.workspaceBinding && !!row.workspace?.localSessionId && row.transport?.connected);
    const binding = ready.workspaceBinding;
    const invoke = async (title, input, worker = 'calendar') => {
      await writeFile(scriptPath, JSON.stringify({ mode: 'dispatch', delegate: { worker, title, instruction: '本人确认近期重点是客户方案；确认采纳方案。', completionCriteria: '取得工具回执' },
        workerTool: { name: 'pa24_work', input }, workerReply: '规划操作已返回，请依据记录核对。' }));
      await host.remote('session/prompt', { request: { requestId: randomUUID(), sessionId: ready.workspace.localSessionId, mode: 'queue', content: [{ type: 'text', text: input.instruction ?? title }] } });
      try {
        const result = await host.waitUntil(row => row.work.some(work => work.title === title && ['completed', 'failed', 'needs_reconciliation'].includes(work.status)), { label: title, timeoutMs: 15000 });
        expect(result.work.find(work => work.title === title).status, JSON.stringify(result.work)).toBe('completed');
        return result.work.find(work => work.title === title);
      } catch (error) {
        const work = (await host.api('snapshot')).work;
        const run = work.find(row => row.title === title);
        const detail = run ? await host.api('worker.run', { runId: run.active_worker_run_id, workspaceBinding: binding }) : null;
        throw new Error(JSON.stringify({ work, calls: detail?.calls, logs: host.logs() }) + '\n' + error.message);
      }
    };
    await invoke('确认近期成果', { action: 'focus_update', expectedRevision: 0, focuses: [{ id: 'client', title: '客户方案', outcome: '交付可评审的初稿' }], instruction: '本人确认近期重点是客户方案' });
    const todos = await host.api('action', { type: 'todos.verify', workspaceBinding: binding });
    const item = { id: 'draft', title: '客户方案初稿', outcome: '交付初稿', reason: '推进主人确认的近期成果', nextAction: '整理客户需求', focusId: 'client', references: [{ kind: 'todo', id: todos.tasks[0].objectId, purpose: 'fulfills' }], estimateMinutes: 60 };
    const proposed = await invoke('提出今日安排', { action: 'daily_plan_save', focusRevision: 1, date, expectedRevision: 0, items: [item] });
    expect((await host.api('home', { workspaceBinding: binding })).workPlanning.plan.content.accepted).toBeNull();
    await writeFile(scriptPath, JSON.stringify({ mode: 'dispatch', leadTool: { name: 'pa24_jobs', input: { action: 'continue', workId: proposed.id, instruction: '按主人这次原始输入处理采纳。' } },
      workerTool: { name: 'pa24_work', input: { action: 'daily_plan_confirm', date, expectedRevision: 1, selectedItemIds: ['draft'], instruction: '确认采纳方案' } }, workerReply: '已保存主人明确采纳的安排。' }));
    await host.remote('session/prompt', { request: { requestId: randomUUID(), sessionId: ready.workspace.localSessionId, mode: 'queue', content: [{ type: 'text', text: '确认采纳方案' }] } });
    try {
      await host.waitUntil(row => row.work.some(work => work.id === proposed.id && work.active_worker_run_id !== proposed.active_worker_run_id && work.status === 'completed'), { label: '同一交办的后续采纳', timeoutMs: 15000 });
    } catch (error) {
      const work = (await host.api('work.inspect', { workId: proposed.id, workspaceBinding: binding })).work;
      const detail = await host.api('worker.run', { runId: work.active_worker_run_id, workspaceBinding: binding });
      throw new Error(JSON.stringify({ work, inputs: detail.inputs, calls: detail.calls }) + '\n' + error.message);
    }
    const adopted = (await host.api('home', { workspaceBinding: binding })).workPlanning.plan.content.accepted;
    expect(adopted.confirmationSource.messages.some(message => message.text === '确认采纳方案')).toBe(true);
    const originalTask = adopted.items[0].references[0];
    expect(originalTask).toEqual({ kind: 'todo', purpose: 'fulfills', id: todos.tasks[0].objectId });
    const { workspaceId } = await host.api('action', { type: 'ontology.catalog', workspaceBinding: binding });
    const readItem = () => host.api('action', { type: 'ontology.read', workspaceBinding: binding,
      ref: { workspaceId, kind: 'planItem', id: `day:${zone}:${date}`, version: 2, itemId: 'draft' } });
    const frozenTask = (await readItem()).evidence.find(row => row.source.id === originalTask.id).value;
    expect(frozenTask).toMatchObject({ sourceId: 'todos', nativeId: task.guid, status: 'open' });
    await appendFile(state + '.tasks.jsonl', JSON.stringify({ ...task, status: 'completed' }) + '\n');
    // A tick in the original task is a fact. There is no draft or owner confirmation in this sample.
    const result = storage === 'sqlite'
      ? { itemId: 'draft', status: 'unknown', detail: '原待办已核验完成，初稿交付待核对' }
      : { itemId: 'draft', status: 'completed', detail: '原待办已核验完成' };
    const review = { action: 'daily_review_save', acceptedRevision: 2, results: [result], adjustments: ['明天先确认客户反馈'] };
    await invoke('日终核对成果', { ...review, date, expectedRevision: 0 }, 'digest');
    const reviewed = await host.api('home', { workspaceBinding: binding });
    expect(reviewed.workPlanning.review.content.results[0]).toMatchObject({ ...result, evidence: storage === 'sqlite' ? 'unknown' : 'platform' });
    expect(reviewed.workPlanning.review.content.results[0]).not.toHaveProperty('outcomeEvidence');
    if (storage === 'sqlite') {
      const checked = await readItem();
      expect(checked.facts.delivery).toBe('unknown');
      expect(checked.facts.gaps.join('')).toMatch(/成果|交付/);
      expect(checked.evidence.some(row => row.fact === 'fulfilled')).toBe(false);
      expect(checked.evidence).toContainEqual(expect.objectContaining({ fact: 'todoStatus', source: expect.objectContaining({ kind: 'todo', id: originalTask.id }),
        value: expect.objectContaining({ sourceId: 'todos', nativeId: task.guid, status: 'completed', identityKey: frozenTask.identityKey,
          registrationRevision: frozenTask.registrationRevision }) }));
    }

    const contextWork = await invoke('读取次日晨报依据', { action: 'planning_context', date: localDay(date, zone, 1).date });
    const contextRun = await host.api('worker.run', { runId: contextWork.active_worker_run_id, workspaceBinding: binding });
    const contextCall = contextRun.calls.find(call => call.args?.action === 'planning_context');
    expect(contextCall?.status, JSON.stringify(contextRun.calls)).toBe('succeeded');
    const prior = contextCall.result.value.previousDay;
    expect(JSON.stringify(prior)).not.toMatch(/"observation"|"outcomeEvidence"/);
    expect(prior.date).toBe(date);
    expect(prior.review.content.results[0]).toMatchObject(result);
    expect(prior.reviewedPlan.content.accepted).toMatchObject({ revision: 2, items: [{ id: 'draft', outcome: '交付初稿' }] });

    const scheduled = async (skillId, input) => {
      await writeFile(scriptPath, JSON.stringify({ onlySkillRuns: true, steps: [
        { tool: { name: 'pa24_work', input: { action: 'planning_context' } } },
        { tool: { name: 'pa24_work', input } },
        { text: '业务记录已保存，原采纳安排仍保留。' },
      ] }));
      const change = payload => host.api('action', { workspaceBinding: binding, requestId: randomUUID(), ...payload });
      const created = await change({ type: 'plan.change', op: 'save', title: skillId, skillId, timing: { type: 'once', at: new Date(Date.now() + 5000).toISOString() }, delivery: { channel: 'none' } });
      const preview = await host.api('plans.preview', { id: created.plan.id, workspaceBinding: binding });
      await change({ type: 'plan.change', op: 'enable', id: created.plan.id, expectedRevision: created.plan.revision, confirm: true, fingerprint: preview.fingerprint });
      let run;
      const deadline = Date.now() + 45000;
      while (Date.now() < deadline) {
        const inspection = await host.api('plans.inspect', { id: created.plan.id, workspaceBinding: binding });
        const id = inspection.triggers.rows.find(row => row.run_id)?.run_id;
        if (id) { run = (await host.api('skills.run', { runId: id, workspaceBinding: binding })).run; if (!['pending', 'running', 'waiting'].includes(run.status)) break; }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      expect(run?.status, JSON.stringify(run)).toBe('completed');
      return run;
    };
    const morningRun = await scheduled('builtin:daily-planning', { action: 'daily_plan_save', focusRevision: 1, expectedRevision: 2, items: [{ ...item, id: 'feedback', title: '核对客户反馈', references: [] }] });
    expect(morningRun.contract.expectedResult).toContain('智能工作晨报');
    expect(morningRun.mode).toBe('business');
    await scheduled('builtin:daily-review', { ...review, expectedRevision: 1 });
    const home = await host.api('home', { workspaceBinding: binding });
    expect(home.workPlanning.review.revision).toBe(2);
    expect(home.workPlanning.review.content.results[0]).toMatchObject(result);
    expect((await readFile(state + '.tasks.jsonl', 'utf8')).trim().split('\n').map(JSON.parse)).toEqual([task, { ...task, status: 'completed' }]);
    expect(home.workPlanning.plan.revision).toBe(3); expect(home.workPlanning.plan.content.accepted.items[0].id).toBe('draft');
    expect(home.workPlanning.plan.content.items[0].id).toBe('feedback');
    const models = llm.requests.length, calls = await readFile(state + '.calls.jsonl', 'utf8');
    await host.api('home', { workspaceBinding: binding }); expect(llm.requests.length).toBe(models); expect(await readFile(state + '.calls.jsonl', 'utf8')).toBe(calls);
    const hostRoot = host.root; await host.stop({ keepRoot: true }); host = await bootHost({ env, root: hostRoot });
    ready = await host.waitUntil(row => !!row.workspaceBinding && !!row.workspace?.localSessionId);
    const restored = await host.api('home', { workspaceBinding: ready.workspaceBinding });
    expect(restored.workPlanning.plan.content.accepted.items[0].id).toBe('draft'); expect(restored.workPlanning.review.content.adjustments).toEqual(['明天先确认客户反馈']);

    const changePlan = input => host.api('action', { type: 'plan.change', workspaceBinding: ready.workspaceBinding, requestId: randomUUID(), ...input });
    const checkPlan = (row, rebind = false) => host.api('plans.preview', { id: row.id, rebind, workspaceBinding: ready.workspaceBinding });
    const enablePlan = async (row, rebind = false) => {
      const checked = await checkPlan(row, rebind);
      return (await changePlan({ op: 'enable', id: row.id, expectedRevision: row.revision, rebind, confirm: true, fingerprint: checked.fingerprint })).plan;
    };
    let legacy = (await changePlan({ op: 'save', title: '保留原时间的晨报', skillId: 'builtin:digest-morning',
      timing: { type: 'once', at: new Date(Date.now() + 86400000).toISOString() }, delivery: { channel: 'none' } })).plan;
    legacy = await enablePlan(legacy);
    legacy = (await changePlan({ op: 'pause', id: legacy.id, expectedRevision: legacy.revision })).plan;
    const original = await host.api('plans.inspect', { id: legacy.id, workspaceBinding: ready.workspaceBinding });
    let intelligent = (await changePlan({ op: 'save', ...original.form, id: legacy.id, expectedRevision: legacy.revision, skillId: 'builtin:daily-planning', parameters: {} })).plan;
    await expect(checkPlan(intelligent)).rejects.toThrow(/显式重新配置/);
    intelligent = await enablePlan(intelligent, true);
    expect(intelligent.id).toBe(legacy.id);
    expect(intelligent.schedule_spec).toEqual(original.plan.schedule_spec);
    expect(intelligent.task_config.delivery).toEqual(original.plan.task_config.delivery);
    expect(intelligent.task_authorization.skill.id).toBe('builtin:daily-planning');
    await changePlan({ op: 'pause', id: intelligent.id, expectedRevision: intelligent.revision });
  } finally { await host?.stop(); await llm?.close(); await cluster?.stop(); await rm(root, { recursive: true, force: true }); }
}, 180000);

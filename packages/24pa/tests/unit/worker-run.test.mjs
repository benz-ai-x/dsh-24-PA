import { describeStorage } from '../helpers/storage-suites.mjs';
import { beforeAll, afterAll, beforeEach, afterEach, it, expect, vi } from 'vitest';
import { Context } from '@deepseek-ai/cordis';
import { installToolRuntime, executeTool } from '../helpers/tool-runtime.mjs';
import { randomUUID } from 'node:crypto';
import { SqliteDb } from '../../lib/sqlite.js';
import { PaDatabase } from '../../lib/pg.js';
import { createRepos } from '../../lib/repo.js';
import { WorkItemLifecycle } from '../../lib/work-item-lifecycle.js';
import { historyFilter } from '../../lib/run-history.js';
import { WorkerRuns } from '../../lib/worker-runs.js';
import { executionMarker } from '../../lib/work-completion.js';
import { relayMessage } from '../helpers/relay.mjs';
import { startPgCluster } from '../helpers/pg.mjs';
describeStorage(`ordinary worker run journal / %s`, backend => {
  let db, repos, cluster, life, quiesce, services;
  beforeAll(async () => { if (backend === 'postgres') cluster = await startPgCluster(); });
  beforeEach(async () => {
    if (cluster) { await cluster.query('drop schema if exists pa24 cascade'); db = new PaDatabase(cluster.dsn); } else db = new SqliteDb(':memory:');
    await db.migrate({ workspaceId: 'workspace', workspacePath: '/workspace', ownerOpenId: 'owner' }); repos = createRepos(db);
    quiesce = null; services = [];
    life = new WorkItemLifecycle({ repo: () => repos.workItems, maxWorkers: () => 8, available: () => true,
      start: async () => {}, resume: async () => 'native-' + randomUUID(), interrupt: () => {}, track: () => {}, quiesce: async () => quiesce?.(),
      completion: { workspacePath: () => '/workspace', read: async () => ({ kind: 'pending' }), delivered() {}, warn() {} } });
  });
  afterEach(async () => { for (const service of services) service.dispose(); await db?.close(); });
  afterAll(async () => { await cluster?.stop(); });
  const make = async (extra = {}) => { const id = randomUUID(); return repos.workItems.insert({ id, title: '真实交付', role: 'memo', instruction: '保存原请求', origin: 'local', parent_session_id: 'parent', child_session_id: id, delivery: 'local:parent', status: 'queued', ...extra }); };
  const list = workId => repos.runHistory.list(historyFilter({ kind: 'runs', range: 'all', workId }, 'Asia/Shanghai'));
  const finish = item => life.finish(item.id, { output: '交付物与原对象凭证', executionId: item.execution_id, generation: item.recovery_gen,
    delivery: () => ({ dedupKey: `workitem:${item.id}:result:${item.execution_id}`, channel: 'local', target: 'parent', kind: 'text', content: { text: '回传' } }) });
  const journal = async (item, extra = {}, sessionId = item.id) => {
    const listeners = new Map(), agent = { id: sessionId, session: { id: sessionId, header: { cwd: '/workspace', parentSession: 'parent' }, ownEvents: () => [] },
      ctx: { plugin: plugin => ({ await: async () => plugin.apply({ on: (event, listener) => listeners.set(event, listener) }) }) } };
    const service = new WorkerRuns({ context: () => ({ repos, path: '/workspace', binding: 'binding' }), allowed: () => true, expire: async () => {}, ...extra });
    services.push(service); await service.attach(agent);
    return { agent, service, request: async next => { const listen = listeners.get('agent/request'); if (!listen) throw new Error('运行日志没有守在这个会话上。'); return listen({ agent }, next); },
      pre: (messages, next) => listeners.get('agent/pre-step')({ agent, messages }, next),
      execute: (next, signal = new AbortController().signal, callId = randomUUID(), call) => listeners.get('tools/execute')(call ?? { agent, callId, name: 'save_file', arguments: {}, signal }, next),
      result: (call, result) => listeners.get('tools/result')(call.agent ? call : { agent, ...call }, result) };
  };
  it('会话既不是交办自己的编号、也不是交办所指的那个会话：运行日志不守在它上面', async () => {
    const item = await make(); await life.pump();
    const other = await journal(item, {}, 'some-other-session');
    await expect(other.request(async () => 'went on')).rejects.toThrow('运行日志没有守在这个会话上');
  });
  it('主人一条输入名下各次运行的结果：已放弃的那次不算——事情已另行启动，看的是接下去的那次；放弃之后没有别的运行，结果为空，不算办完', async () => {
    const owner = { kind: 'weixin', sourceId: 'event-1', messages: [{ id: 'event-1', text: '查日程' }] };
    let item = await make({ owner_input: owner }); await life.pump(); item = await repos.workItems.get(item.id);
    // The first start is lost, and the work is started again as another run — as a restart does it (#346).
    await repos.workerRuns.giveUp(item.active_worker_run_id, '原会话接不上，已另行启动。');
    await repos.workItems.beginExecution(item, '/workspace', 'start', undefined, owner, randomUUID());
    item = await repos.workItems.get(item.id);
    await repos.workerRuns.inputReceipt(item.execution_id, 'adopted', 'start-again', 1);
    await finish(item);
    expect((await repos.workerRuns.ownerInputResults('event-1')).map(result => [result.adopted, result.status, !!result.outbox_key]))
      .toEqual([['adopted', 'completed', true]]);

    const declined = await make({ owner_input: { kind: 'weixin', sourceId: 'event-2', messages: [] } }); await life.pump();
    await repos.workerRuns.giveUp((await repos.workItems.get(declined.id)).active_worker_run_id, '宿主未接纳输入');
    expect(await repos.workerRuns.ownerInputResults('event-2')).toEqual([]);
  });
  it('旧交办不伪造档案；首次执行、运行中补充和结束后接续有稳定且不同的身份', async () => {
    const old = await make({ status: 'completed' }); expect((await list(old.id)).total).toBe(0);
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id); const first = item.active_worker_run_id;
    expect(first).toBeTruthy(); expect((await repos.workerRuns.inputs(first))[0].instruction).toBe('保存原请求');
    await life.resume(item.id, '补充资料B', true); item = await repos.workItems.get(item.id);
    expect(item.active_worker_run_id).toBe(first); expect(await repos.workerRuns.inputs(first)).toHaveLength(2);
    await finish(item); expect((await repos.workerRuns.get(first)).result).toBe('交付物与原对象凭证');
    await expect(life.resume(item.id, '迟到补充', true)).rejects.toThrow('结束');
    await life.resume(item.id, '只完成剩余C'); item = await repos.workItems.get(item.id);
    expect(item.active_worker_run_id).not.toBe(first); expect((await repos.workerRuns.get(item.active_worker_run_id)).snapshot.fromRunId).toBe(first);
    const history = await list(item.id); expect(history.total).toBe(2); expect(history.rows.map(row => row.source).sort()).toEqual(['continuation','manual']);
    expect(history.rows.every(row => row.record_kind === 'worker')).toBe(true); await life.stop(item.id);
  });
  it('完成、运行结果、主人验收状态与投递在同一事务；投递失败回滚结果', async () => {
    let item = await make({ acceptance_required: true, completion_criteria: '可核对原对象' }); await life.pump(); item = await repos.workItems.get(item.id);
    await expect(life.finish(item.id, { output: '不得提交', delivery: () => ({ dedupKey: null, channel: 'local', target: 'parent', kind: 'text', content: {} }) })).rejects.toThrow();
    expect((await repos.workerRuns.get(item.active_worker_run_id)).status).toBe('running');
    await finish(item); await finish(item);
    expect(await repos.workItems.get(item.id)).toMatchObject({ status: 'completed', acceptance_status: 'pending' });
    const detail = await repos.workerRuns.detail(item.active_worker_run_id); expect(detail.deliveries).toHaveLength(1); expect(detail.control.state.terminal.status).toBe('completed');
  });
  it('停止请求与实际确认分开，未确认占用执行名额且不能盲接续', async () => {
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id);
    quiesce = () => { throw new Error('native drain unavailable'); }; await life.stop(item.id); quiesce = null;
    let detail = await repos.workerRuns.detail(item.active_worker_run_id); expect(detail.run.status).toBe('stopping'); expect(detail.control.state.stop.settledAt).toBeNull();
    await expect(life.resume(item.id, '继续')).rejects.toThrow('尚未确认停止');
    await repos.workItems.stopReceipt(item.id, true); detail = await repos.workerRuns.detail(item.active_worker_run_id);
    expect(detail.run.status).toBe('stopped'); expect(detail.control.state.stop.settledAt).toBeTypeOf('number');
  });
  it('验收回执与状态原子保存，重复操作只返回原修订，旧确认不覆盖进展', async () => {
    expect((await repos.runHistory.summary()).waiting_work).toBe(0);
    let item = await make({ acceptance_required: true }); await life.pump(); item = await repos.workItems.get(item.id); await finish(item); item = await repos.workItems.get(item.id);
    expect((await repos.runHistory.summary()).waiting_work).toBe(1);
    const input = { op: 'accept', instruction: '人工核对交付物', expectedRevision: item.revision }, id = randomUUID();
    const claimed = await repos.workControls.prepare(id, id, item.id, item.revision, input);
    const one = await repos.workControls.acceptance(claimed.row, item.revision, 'accept', input.instruction);
    const again = await repos.workControls.acceptance(claimed.row, item.revision, 'accept', input.instruction);
    expect(again.work.revision).toBe(one.work.revision); expect((await repos.workControls.get(id)).record.phase).toBe('completed');
    await expect(repos.workControls.prepare(randomUUID(), 'stale', item.id, item.revision, input)).rejects.toThrow('新进展');
    const summary = await repos.runHistory.summary(); expect(summary.waiting_work).toBe(0);
  });
  it('重启可继续核对停止，不把未确认停止当完成；保留超时原因', async () => {
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id);
    quiesce = () => { throw Error('暂未结束'); }; await life.stop(item.id, 'timed_out');
    expect((await repos.workerRuns.get(item.active_worker_run_id)).status).toBe('stopping');
    quiesce = null; await life.retryStops(); const detail = await repos.workerRuns.detail(item.active_worker_run_id);
    expect(detail.run.status).toBe('timed_out'); expect(detail.control.state.terminal.status).toBe('timed_out');
  });
  it('原交办结果未知先核对，补投只改原 Outbox 且不新建执行', async () => {
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id); await finish(item);
    let detail = await repos.workerRuns.detail(item.active_worker_run_id); const id = Number(detail.deliveries[0].id);
    await repos.outbox.mark(id, { status: 'unknown', error: '回执丢失' }); detail = await repos.workerRuns.detail(item.active_worker_run_id);
    await expect(repos.planResults.repair({ runId: detail.run.id, outboxId: id, fingerprint: detail.deliveries[0].fingerprint, requestId: randomUUID(), requestHash: 'blocked', op: 'retry' })).rejects.toThrow('未知结果须先核对');
    await repos.planResults.repair({ runId: detail.run.id, outboxId: id, fingerprint: detail.deliveries[0].fingerprint, requestId: randomUUID(), requestHash: 'review', op: 'review', outcome: 'not_sent', evidence: '原入口确认未接纳' });
    detail = await repos.workerRuns.detail(item.active_worker_run_id); expect(detail.deliveries[0].status).toBe('failed');
    const retry = { runId: detail.run.id, outboxId: id, fingerprint: detail.deliveries[0].fingerprint, requestId: randomUUID(), requestHash: 'retry', op: 'retry' };
    await repos.planResults.repair(retry); await repos.planResults.repair(retry);
    detail = await repos.workerRuns.detail(item.active_worker_run_id); expect(detail.deliveries[0].status).toBe('pending'); expect((await list(item.id)).total).toBe(1);
    expect(detail.deliveries[0].target).toBe('parent'); expect(detail.run.result).toBe('交付物与原对象凭证');
  });
  if (backend === 'sqlite') it('平台已返回空值而本地失败，不得用接续或运行复核绕过原对象核对', async () => {
    const item = await make(); await life.pump(); await life.stop(item.id);
    const id = randomUUID();
    await repos.operations.begin({ id, workItemId: item.id, action: 'memo.save_doc', params: {} });
    await repos.operations.update(id, { status: 'failed', receipt: { _externalResult: null } });
    await expect(life.resume(item.id, '继续剩余部分')).rejects.toThrow('未知外部操作');
    const stopped = await repos.workItems.get(item.id);
    const detail = await repos.workerRuns.detail(stopped.active_worker_run_id);
    const input = { op: 'review', runId: detail.run.id, fingerprint: detail.fingerprint,
      summary: '核对工作记录', completed: '整理材料', remaining: '更新文档', calls: [] };
    const request = randomUUID();
    const claim = await repos.workControls.prepare(request, request, item.id, stopped.revision, input);
    await expect(repos.workerRuns.review(claim.row, input)).rejects.toThrow('关联平台动作仍待核对');
    expect((await repos.workerRuns.detail(detail.run.id)).reviewed).toBe(false);
    expect((await list(item.id)).total).toBe(1);
    await repos.operations.update(id, { status: 'succeeded', receipt: { docId: 'original' } });
    await repos.workerRuns.review(claim.row, input);
    await life.resume(item.id, '只核对已写入的文档');
    expect((await list(item.id)).total).toBe(2);
  });
  if (backend === 'sqlite') it('资料操作即使返回成功计数，未核实的空回执仍使动作留在未知状态', async () => {
    const item = await make({ status: 'running' });
    const run = await repos.workerRuns.beginMaterial(item, { path: '/workspace', id: 'workspace' }, 'publish_draft');
    const id = randomUUID();
    await repos.operations.begin({ id, workItemId: item.id, action: 'note.document.create', params: {} });
    await repos.operations.update(id, { status: 'failed', receipt: { _externalResult: null } });
    await repos.workerRuns.finishMaterial(item.id, '处理完毕', { failed: 0 });
    expect(await repos.workerRuns.detail(run.id)).toMatchObject({ run: { status: 'failed' }, calls: [{ status: 'unknown' }] });
  });
  it('未知动作须逐项核对；迟到证据使核对失效，原回执从不改写为成功', async () => {
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id);
    const callId = await repos.workerRuns.call(item.active_worker_run_id, 'save_file', { path: '/workspace/result' });
    await repos.workerRuns.callResult(callId, 'unknown', { error: 'lost acknowledgement' }); await life.stop(item.id);
    await expect(life.resume(item.id, '继续剩余部分')).rejects.toThrow('未核对动作');
    const detail = await repos.workerRuns.detail(item.active_worker_run_id); item = await repos.workItems.get(item.id);
    const input = { op: 'review', runId: detail.run.id, fingerprint: detail.fingerprint, summary: '文件核对完成', completed: '文件A已保存', remaining: '仅整理摘要', calls: [{ id: callId, outcome: 'completed', evidence: '/workspace/result 已有原文件' }] };
    const id = randomUUID(), claim = await repos.workControls.prepare(id, id, item.id, item.revision, input);
    await repos.workerRuns.review(claim.row, input); const saved = await repos.workerRuns.detail(detail.run.id);
    expect(saved.reviewed).toBe(true); expect(saved.calls[0].status).toBe('unknown'); await repos.workItems.assertResumable(item.id);
    await life.resume(item.id, '只完成剩余摘要'); const continued = await repos.workItems.get(item.id);
    expect(continued.active_worker_run_id).not.toBe(detail.run.id);
    await repos.workerRuns.callResult(callId, 'unknown', { error: 'new conflicting receipt' });
    expect((await repos.workItems.get(item.id)).status).toBe('running');
    expect((await repos.workerRuns.detail(detail.run.id)).reviewed).toBe(false);
    await expect(repos.workItems.assertResumable(item.id)).rejects.toThrow('未核对动作');
    const cold = await journal(continued);
    await expect(cold.request(async () => { throw Error('must not dispatch'); })).rejects.toThrow('未核对动作');
    expect((await repos.workerRuns.get(continued.active_worker_run_id)).status).toBe('needs_reconciliation');
    expect((await repos.workerRuns.get(detail.run.id)).status).toBe('stopped');
  });
  it('明确未接纳的交办单列拒绝事件，不计一次执行', async () => {
    const item = await make();
    const failing = new WorkItemLifecycle({ repo: () => repos.workItems, maxWorkers: () => 8, available: () => true, start: async () => { throw Error('职责配置缺失'); }, resume: async () => {}, interrupt() {}, track() {}, completion: { workspacePath: () => '/workspace', read: async () => ({ kind: 'pending' }), delivered() {}, warn() {} } });
    await failing.pump(); expect((await list(item.id)).total).toBe(0);
    const events = await repos.runHistory.list(historyFilter({ kind: 'events', range: 'all', workId: item.id }, 'Asia/Shanghai'));
    expect(events.total).toBe(1); expect(events.rows[0]).toMatchObject({ status: 'rejected', record_kind: 'worker', summary: '职责配置缺失' });
    const first = (await repos.workItems.get(item.id)).active_worker_run_id;
    await life.resume(item.id, '职责已修复，明确接续');
    const continued = await repos.workItems.get(item.id);
    expect(continued.active_worker_run_id).not.toBe(first);
    expect((await repos.workerRuns.get(continued.active_worker_run_id)).snapshot.fromRunId).toBe(first);
    expect((await repos.workerRuns.get(first)).status).toBe('rejected');
    expect((await list(item.id)).total).toBe(1);
    expect((await repos.runHistory.list(historyFilter({ kind: 'events', range: 'all', workId: item.id }, 'Asia/Shanghai'))).total).toBe(1);
  });
  it('真实 ToolRuntime 在写入后包装的错误仍是未知，冷读门禁阻止后续模型、工具和补充', async () => {
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id);
    const hook = await journal(item), ctx = new Context(); let writes = 0;
    try {
      await installToolRuntime(ctx);
      ctx.tools.register({ name: 'save_file', description: 'test write', parameters: { type: 'object', properties: {} },
        output: { schema: { type: 'object' }, render: () => [] },
        execute: async () => { writes++; throw Error('write completed but acknowledgement lost'); } });
      const result = await hook.execute(() => executeTool(ctx, { callId: 'real-tool', name: 'save_file', arguments: {}, signal: new AbortController().signal }));
      expect(result.isError).toBe(true); expect(writes).toBe(1);
      const detail = await repos.workerRuns.detail(item.active_worker_run_id);
      expect(detail.calls[0].status).toBe('unknown'); expect(detail.run.status).toBe('needs_reconciliation');
      expect((await repos.workItems.get(item.id)).status).toBe('needs_reconciliation');
      await expect(life.resume(item.id, '换个参数再试', true)).rejects.toThrow('核对');
      // A stale status projection cannot bypass durable unresolved evidence.
      await repos.workItems.update(item.id, { status: 'running' });
      const cold = await journal(item); let models = 0;
      await expect(cold.request(async () => { models++; })).rejects.toThrow('核对');
      await expect(cold.execute(async () => { writes++; return {}; })).rejects.toThrow();
      expect(models).toBe(0); expect(writes).toBe(1);
    } finally { await ctx.fiber.dispose(); }
  });
  it('关联平台动作未知也在模型和工具边界阻断，不能换参数绕过', async () => {
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id);
    const hook = await journal(item); let dispatched = 0;
    await repos.operations.begin({ id: 'external', workItemId: item.id, action: 'calendar.create', params: {} });
    await repos.operations.update('external', { status: 'unknown', error: 'lost receipt' });
    await expect(hook.request(async () => { dispatched++; })).rejects.toThrow('核对');
    await expect(hook.execute(async () => { dispatched++; return {}; })).rejects.toThrow();
    expect(dispatched).toBe(0); expect((await repos.workItems.get(item.id)).status).toBe('needs_reconciliation');
  });
  it('未知回执写库失败后，当前门禁与冷恢复都保留未结清调用的阻断', async () => {
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id);
    const hook = await journal(item), save = repos.workerRuns.callResult;
    repos.workerRuns.callResult = async () => { throw Error('receipt ledger unavailable'); };
    try { await expect(hook.execute(async () => ({ isError: true }))).rejects.toThrow('ledger unavailable'); }
    finally { repos.workerRuns.callResult = save; }
    expect((await repos.workerRuns.detail(item.active_worker_run_id)).calls[0].status).toBe('running');
    await expect(hook.request(async () => { throw Error('must not dispatch'); })).rejects.toThrow('核对');
    await repos.workItems.update(item.id, { status: 'running' });
    const cold = await journal(item);
    await expect(cold.request(async () => { throw Error('must not dispatch'); })).rejects.toThrow('核对');
  });
  it.each(['unknown', 'succeeded'])('停止期间到达的 %s 工具凭证只修复原记录，不复活交办', async outcome => {
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id);
    const hook = await journal(item); let release, entered;
    const pending = new Promise(resolve => { entered = resolve; });
    const execution = hook.execute(async () => { entered(); return new Promise(resolve => { release = resolve; }); });
    await pending; await life.stop(item.id);
    release(outcome === 'unknown' ? { isError: true, error: { message: 'lost receipt' } } : { value: { saved: true } });
    await execution;
    const detail = await repos.workerRuns.detail(item.active_worker_run_id);
    expect(detail.calls[0].status).toBe(outcome); expect(detail.run.status).toBe('stopped');
    expect((await repos.workItems.get(item.id)).status).toBe('stopped');
    await expect(life.resume(item.id, '迟到补充', true)).rejects.toThrow('补充不会复活');
  });
  it('执行前权限拒绝也保存原回执，不执行工具也不重复记账', async () => {
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id);
    const ctx = new Context(); let writes = 0;
    const agent = { id: item.id, session: { id: item.id, header: { cwd: '/workspace', parentSession: 'parent' }, ownEvents: () => [] }, ctx };
    const service = new WorkerRuns({ context: () => ({ repos, path: '/workspace', binding: 'binding' }), allowed: () => true, expire: async () => {} });
    services.push(service);
    try {
      await installToolRuntime(ctx); await service.attach(agent);
      ctx.tools.register({ name: 'note_approve', description: 'test approval', parameters: { type: 'object', properties: {} },
        output: { schema: { type: 'object' }, render: () => [] }, execute: async () => { writes++; return { approved: true }; } });
      ctx.tools.guard(() => '没有执行这项操作的权限');
      const call = { agent, callId: 'guard-denied', name: 'note_approve', arguments: {}, signal: new AbortController().signal };
      const result = await executeTool(ctx, call);
      expect(result.error.message).toBe('没有执行这项操作的权限'); expect(writes).toBe(0);
      // The host notifies the journal asynchronously. A call can already
      // exist while its denial receipt has not been recorded yet.
      await vi.waitFor(async () => {
        const detail = await repos.workerRuns.detail(item.active_worker_run_id);
        expect(detail.calls).toHaveLength(1);
        expect(detail.calls[0]).toMatchObject({ status: 'unknown', result: { error: { message: '没有执行这项操作的权限' } } });
        expect(detail.run.status).toBe('needs_reconciliation');
      });
      await expect(journal(item).then(hook => hook.request(async () => { writes++; }))).rejects.toThrow();
      expect(writes).toBe(0);
    } finally { await ctx.fiber.dispose(); }
  });
  it('宿主异步结果通知不重复登记已执行调用', async () => {
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id);
    const ctx = new Context();
    const agent = { id: item.id, session: { id: item.id, header: { cwd: '/workspace', parentSession: 'parent' }, ownEvents: () => [] }, ctx };
    const service = new WorkerRuns({ context: () => ({ repos, path: '/workspace', binding: 'binding' }), allowed: () => true, expire: async () => {} });
    services.push(service);
    try {
      await installToolRuntime(ctx); await service.attach(agent);
      ctx.tools.register({ name: 'save_file', description: 'test write', parameters: { type: 'object', properties: {} },
        output: { schema: { type: 'object' }, render: () => [] }, execute: async () => ({ saved: true }) });
      const result = await executeTool(ctx, { agent, callId: 'ordinary-result', name: 'save_file', arguments: {}, signal: new AbortController().signal });
      expect(result.isError).not.toBe(true);
      await vi.waitFor(async () => expect((await repos.workerRuns.detail(item.active_worker_run_id)).calls).toHaveLength(1));
      await new Promise(resolve => setImmediate(resolve));
      const detail = await repos.workerRuns.detail(item.active_worker_run_id);
      expect(detail.calls).toHaveLength(1); expect(detail.calls[0].status).toBe('succeeded');
      expect(detail.run.status).toBe('running');
    } finally { await ctx.fiber.dispose(); }
  });
  it('最终通知更新原调用；明确未执行的取消不冒充未知', async () => {
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id);
    const hook = await journal(item), call = { agent: hook.agent, callId: 'late-cancel', name: 'save_file', arguments: {}, signal: new AbortController().signal };
    await hook.execute(async () => ({ isError: false, value: { saved: true } }), call.signal, call.callId, call);
    await hook.result(call, { isError: true, error: { message: 'late cancellation', info: { code: 'ABORTED' } } });
    let detail = await repos.workerRuns.detail(item.active_worker_run_id);
    expect(detail.calls).toHaveLength(1); expect(detail.calls[0].status).toBe('unknown');
    await hook.result({ ...call, callId: 'before-dispatch' }, { isError: true, error: { message: 'not dispatched', info: { code: 'ABORTED_BEFORE_DISPATCH' } } });
    detail = await repos.workerRuns.detail(item.active_worker_run_id);
    expect(detail.calls).toHaveLength(2); expect(detail.calls[1].status).toBe('failed');
  });
  // SQLite only: its now() has millisecond precision, so the two results of one cancellation can share created_at.
  if (backend === 'sqlite') it('同一毫秒记录的两次调用结果按记录次序返回，证据指纹不随读取变化', async () => {
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id);
    const hook = await journal(item), call = { agent: hook.agent, callId: 'late-cancel', name: 'save_file', arguments: {}, signal: new AbortController().signal };
    await hook.execute(async () => ({ isError: false, value: { saved: true } }), call.signal, call.callId, call);
    await hook.result(call, { isError: true, error: { message: 'late cancellation', info: { code: 'ABORTED' } } });
    await hook.result({ ...call, callId: 'before-dispatch' }, { isError: true, error: { message: 'not dispatched', info: { code: 'ABORTED_BEFORE_DISPATCH' } } });
    // The same millisecond whatever the clock did, with ids in the order that used to decide it.
    await db.query("update pa24.worker_run_call set created_at = '2026-12-01T00:00:00.000Z', id = case when status = 'unknown' then 'zz-first' else 'aa-second' end where run_id = $1", [item.active_worker_run_id]);
    const detail = await repos.workerRuns.detail(item.active_worker_run_id);
    expect(detail.calls.map(row => row.id)).toEqual(['zz-first', 'aa-second']);
    expect(detail.fingerprint).toBe((await repos.workerRuns.evidence(item.active_worker_run_id)).fingerprint);
  });
  it('续办后的迟到成功只修复原运行，不在新运行伪造 unknown', async () => {
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id);
    const hook = await journal(item), first = item.active_worker_run_id;
    const call = { agent: hook.agent, callId: 'late-original', name: 'save_file', arguments: {}, signal: new AbortController().signal };
    await hook.execute(async () => ({ isError: false, value: { saved: true } }), call.signal, call.callId, call);
    await finish(item);
    await life.resume(item.id, '继续原交办'); item = await repos.workItems.get(item.id);
    expect(item.active_worker_run_id).not.toBe(first);
    await hook.result(call, { isError: false, value: { saved: true } });
    const original = await repos.workerRuns.detail(first), current = await repos.workerRuns.detail(item.active_worker_run_id);
    expect(original.calls).toHaveLength(1); expect(original.calls[0].status).toBe('succeeded');
    expect(current.calls).toHaveLength(0); expect(current.run.status).toBe('running');
  });
  it('收到与采用以原生消费证据区分，工具计时不包含等待', async () => {
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id); const run = await repos.workerRuns.get(item.active_worker_run_id);
    const at = run.snapshot.startedAt + 1, input = { id: 'message-' + item.id, source: { kind: 'user' }, content: [{ type: 'text', text: `[24PA execution: ${item.execution_id}]` }] };
    const events = [{ type: 'agent/inbox/spliced', time: at, data: { target: 'queue', start: 0, removedCount: 0, inserted: [input] } }];
    const session = { id: item.id, header: { cwd: '/workspace', parentSession: 'parent' }, ownEvents: () => events };
    const service = new WorkerRuns({ context: () => ({ repos, path: '/workspace', binding: 'binding' }), allowed: () => true, expire: async () => {} });
    await service.observe(session); expect((await repos.workerRuns.inputs(run.id))[0].status).toBe('received');
    events.push({ type: 'turn/start', time: at + 1, data: { turn: 1 } },
      { type: 'agent/inbox/spliced', time: at + 2, data: { target: 'queue', start: 0, removedCount: 1, inserted: [], outcome: 'consumed' } },
      { type: 'user/message', time: at + 3, data: input }, { type: 'step/start', time: at + 4, data: { turn: 1, step: 1 } },
      { type: 'step/end', time: at + 104, data: { turn: 1, step: 1 } });
    await service.observe(session); expect((await repos.workerRuns.inputs(run.id))[0]).toMatchObject({ status: 'adopted', adopted_turn: 1 });
    expect((await repos.runControls.get(run.id)).state.executionMs).toBe(100);
    service.dispose(); await life.stop(item.id);
  });
  it('起始输入认 dsh 0.2.3 的父会话中继，其他会话的中继不认领', async () => {
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id); const run = await repos.workerRuns.get(item.active_worker_run_id);
    const relay = (id, senderSessionId) => relayMessage(senderSessionId, [{ type: 'text', text: executionMarker(item.execution_id) }], id);
    const events = [], session = { id: item.id, header: { cwd: '/workspace', parentSession: 'parent' }, ownEvents: () => events };
    const service = new WorkerRuns({ context: () => ({ repos, path: '/workspace', binding: 'binding' }), allowed: () => true, expire: async () => {} });
    services.push(service);
    const splice = (time, inserted) => events.push({ type: 'agent/inbox/spliced', time, data: { target: 'queue', start: 0, inserted } });
    splice(run.snapshot.startedAt + 1, [relay('foreign', 'someone-else')]);
    await service.observe(session); expect((await repos.workerRuns.inputs(run.id))[0].status).toBe('prepared');
    splice(run.snapshot.startedAt + 2, [relay('relayed', 'parent')]);
    await service.observe(session);
    expect(await repos.workerRuns.inputs(run.id)).toHaveLength(1);
    expect((await repos.workerRuns.inputs(run.id))[0]).toMatchObject({ status: 'received', native_message_id: 'relayed' });
    await life.stop(item.id);
  });

  // ---- the pre-step and a recovery wake (#346) ------------------------------------------------------------
  /** A started Worker whose ledger holds the host's receipt of its first input. `events` and `parked` are given the
   *  input to build the session's events and what is still parked in its inbox; the pre-step is the one the journal
   *  mounts on the Worker's agent. `next` answers as the host does: with the messages the step was given. */
  const wokenSession = async (events = () => [], parked = () => [], extra = {}) => {
    let item = await make(); await life.pump(); item = await repos.workItems.get(item.id);
    const input = relayMessage('parent', [{ type: 'text', text: '保存原请求' }, { type: 'text', text: executionMarker(item.execution_id) }], 'taken');
    await repos.workerRuns.inputReceipt(item.execution_id, 'received', input.id);
    const made = await journal(item, extra);
    const inbox = { nextTurn: [...parked(input)], nextStep: [], remove(id) { const before = this.nextTurn.length + this.nextStep.length; this.nextTurn = this.nextTurn.filter(message => message.id !== id); this.nextStep = this.nextStep.filter(message => message.id !== id); return before !== this.nextTurn.length + this.nextStep.length; } };
    made.agent.inbox = inbox; made.agent.session.ownEvents = () => events(input);
    return { ...made, item, input, inbox, wake: relayMessage('parent', [{ type: 'text', text: `[24PA recover input: ${input.id}]` }], 'wake') };
  };
  const queued = message => ({ type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, inserted: [message] } });
  const claimed = () => ({ type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [] } });
  const turnStart = turn => ({ type: 'turn/start', data: { turn } });
  const shown = message => ({ type: 'user/message', data: message });
  const ended = (turn, kind) => ({ type: 'turn/end', data: { turn, reason: { kind } } });
  /** The Worker's session as a stop of the service left it: a step had taken the first input, and the turn was cut
   *  off — by the plugin draining its Workers on its way out, which the host records as the parent's doing — or by
   *  the owner. */
  const stoppedBy = who => input => [queued(input), turnStart(1), claimed(), { type: 'step/start', data: { turn: 1, step: 1 } }, shown(input),
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'aborted', reason: { kind: who } } } }];
  const text = message => message.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
  const entering = messages => async () => ({ kind: 'enter', messages });

  it('预检认得重启后的唤醒：宿主把原输入退回队列、与唤醒同批取走——唤醒丢弃，交给模型的是原输入本身', async () => {
    const s = await wokenSession(input => [queued(input), turnStart(1), claimed(), ended(1, 'interrupted'), queued(input)]);
    expect(await s.pre([s.wake, s.input], entering([s.wake, s.input]))).toEqual({ kind: 'enter', messages: [s.input] });
    expect((await repos.workItems.get(s.item.id)).status).toBe('running');
  });
  it('预检认得重启后的唤醒：原输入已被某一步取用、回合被打断——唤醒换成一句接续说明，沿用唤醒的编号', async () => {
    const s = await wokenSession(input => [queued(input), turnStart(1), claimed(), { type: 'step/start', data: { turn: 1, step: 1 } }, shown(input), ended(1, 'interrupted')]);
    const decision = await s.pre([s.wake], entering([s.wake]));
    expect(decision.kind).toBe('enter');
    expect(decision.messages).toHaveLength(1);
    expect(decision.messages[0]).toMatchObject({ id: s.wake.id, source: s.wake.source });
    expect(text(decision.messages[0])).not.toContain('recover input');
    expect(text(decision.messages[0])).toContain('上一回合');
    expect((await repos.workItems.get(s.item.id)).status).toBe('running');
  });
  it('预检认得重启后的唤醒：原输入那一回已经成功结束——唤醒什么都不说，这一步不进模型，交办不受影响', async () => {
    const s = await wokenSession(input => [queued(input), turnStart(1), claimed(), shown(input), ended(1, 'completed')]);
    const next = vi.fn(entering([s.wake]));
    expect(await s.pre([s.wake], next)).toEqual({ kind: 'reject' });
    expect(next).not.toHaveBeenCalled();
    expect((await repos.workItems.get(s.item.id)).status).toBe('running');
  });
  it('预检认得重启后的唤醒：原输入不在这一批、还有一份排在队列里——唤醒带着原输入，队列里那份移走，不被跑两遍', async () => {
    const s = await wokenSession(input => [queued(input), turnStart(1), claimed(), ended(1, 'interrupted'), queued(input)], input => [input]);
    expect(await s.pre([s.wake], entering([s.wake]))).toEqual({ kind: 'enter', messages: [s.input] });
    expect(s.inbox.nextTurn).toEqual([]);
  });
  it('点名不是本运行登记过的输入的唤醒不放行：交办照旧待核对', async () => {
    const s = await wokenSession();
    const foreign = relayMessage('parent', [{ type: 'text', text: '[24PA recover input: someone-elses]' }], 'foreign');
    expect(await s.pre([foreign], entering([foreign]))).toEqual({ kind: 'reject' });
    expect(await repos.workItems.get(s.item.id)).toMatchObject({ status: 'needs_reconciliation', progress: '原交办会话收到未关联输入，请通过原交办补充并核对。' });
  });
  it('同一批里有两条唤醒——重启后又重启了一次，宿主还没取用第一条：只有前一条换成接续说明，后一条不出声', async () => {
    const s = await wokenSession(input => [queued(input), turnStart(1), claimed(), { type: 'step/start', data: { turn: 1, step: 1 } }, shown(input), ended(1, 'interrupted')]);
    const again = relayMessage('parent', [{ type: 'text', text: `[24PA recover input: ${s.input.id}]` }], 'wake-again');
    expect(await s.pre([s.wake, again], entering([s.wake, again]))).toEqual({ kind: 'enter', messages: [expect.objectContaining({ id: s.wake.id })] });
    expect((await repos.workItems.get(s.item.id)).status).toBe('running');
  });

  // ---- a run gone on with after a restart, and the turn a stop cut off --------------------------------------
  it('不是重启后接续出来的运行：上一回合被父会话中止——照旧当成输入已取消，交办停止', async () => {
    const cancelled = [];
    const s = await wokenSession(stoppedBy('parent'), () => [], { cancel: async workId => { cancelled.push(workId); } });
    await expect(s.pre([s.wake], entering([s.wake]))).rejects.toThrow('原交办输入已取消，不能继续执行。');
    expect(cancelled).toEqual([s.item.id]);
  });
  it('重启后接续的运行：上一回合是停服务打断的（宿主记为父会话中止）——不算主人取消，唤醒换成接续说明', async () => {
    const cancelled = [];
    const s = await wokenSession(stoppedBy('parent'), () => [], { cancel: async workId => { cancelled.push(workId); } });
    s.service.goneOnWith(s.item.active_worker_run_id);
    const decision = await s.pre([s.wake], entering([s.wake]));
    expect(decision.kind).toBe('enter');
    expect(text(decision.messages[0])).toContain('上一回合');
    expect(cancelled).toEqual([]);
    expect((await repos.workItems.get(s.item.id)).status).toBe('running');
  });
  it('重启后接续的运行：上一回合是主人自己取消的——照旧停止', async () => {
    const cancelled = [];
    const s = await wokenSession(stoppedBy('user'), () => [], { cancel: async workId => { cancelled.push(workId); } });
    s.service.goneOnWith(s.item.active_worker_run_id);
    await expect(s.pre([s.wake], entering([s.wake]))).rejects.toThrow('原交办输入已取消，不能继续执行。');
    expect(cancelled).toEqual([s.item.id]);
  });
});

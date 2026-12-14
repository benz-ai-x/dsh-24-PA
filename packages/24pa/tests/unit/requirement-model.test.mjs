import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { BackupInspectionRepo } from '../../lib/repo/backup-inspection.js';
import { requirementModel } from '../../lib/requirement-model.js';

const route = { provider: 'fixture', model: 'one-shot' };
const text = value => ({ type: 'block-end', block: { type: 'text', text: value } });
const finish = kind => ({ type: 'finish', reason: { kind } });
const usage = { type: 'usage', usage: { inputTokens: 20, outputTokens: 10, extra: 'private-diagnostic' } };
const system = 'private-prompt', input = 'private-request', answer = '{"kind":"private-answer"}';
const success = [text(answer), usage, finish('stop')];
const identity = { workspaceId: 'test-workspace', workspacePath: '/workspace', ownerOpenId: 'owner' };
let db, workspace, services, stream, request;
const summary = () => workspace.repos.modelBudget.summary(workspace.config.budget, workspace.config.timeZone);
beforeEach(async () => {
  db = new SqliteDb(':memory:');
  await db.migrate(identity);
  workspace = { binding: 'binding', repos: createRepos(db), config: structuredClone(DEFAULT_CONFIG) };
  workspace.config.budget.prices = [{ ...route, inputPerMillion: 1, outputPerMillion: 3, basis: 'fixture price' }];
  stream = vi.fn(async function* () { yield* success; });
  services = { llm: { stream }, agentDefaultModel: { currentSelection: () => ({ ...route, reasoningEffort: 'low' }) } };
  request = requirementModel({ get: name => services[name] }, () => workspace);
});
afterEach(async () => { vi.restoreAllMocks(); await db.close(); });

it('按宿主默认路由只提交原话与系统指令，忽略推理及重复增量，计量不含原话或模型回答', async () => {
  stream.mockImplementationOnce(async function* () {
    yield { type: 'block-end', block: { type: 'reasoning', text: 'private-thought' } };
    yield { type: 'text-delta', text: answer };
    yield* success;
  });
  expect(await request(system, input)).toBe(answer);
  expect(stream).toHaveBeenCalledTimes(1);
  expect(stream).toHaveBeenCalledWith({ ...route, reasoningEffort: 'low', system, signal: expect.any(AbortSignal),
    maxTokens: expect.any(Number), messages: [{ role: 'user', content: [{ type: 'text', text: input }] }] });
  const report = await summary();
  expect(report).toMatchObject({ requests: 1, tokens: 30, pending: 0, records: [{ record: { actual: route, eventType: 'requirement', interrupted: false } }] });
  expect(report.estimatedCost).toBeCloseTo(0.00005, 9);
  expect(JSON.stringify(report)).not.toContain('private-');
  expect(report.records[0]).not.toHaveProperty('run_id');
  expect(await workspace.repos.modelBudget.requests()).toEqual([]);
});

it.each(['maxRequests', 'maxTokens', 'maxEstimatedCost'])('预算 %s 为零时没有派发请求或虚增计量', async key => {
  workspace.config.budget[key] = 0;
  await expect(request(system, input)).rejects.toMatchObject({ code: 'budget' });
  expect(stream).not.toHaveBeenCalled();
  expect(await summary()).toMatchObject({ requests: 0, status: 'blocked' });
});

it('并发最后一个名额只派发一次，之后按本周期已用量核验', async () => {
  workspace.config.budget.maxRequests = 1;
  const results = await Promise.allSettled([request(system, input), request(system, input)]);
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.find(result => result.status === 'rejected').reason).toMatchObject({ code: 'budget' });
  workspace.config.budget.maxRequests = null;
  workspace.config.budget.maxTokens = 30;
  await expect(request(system, input)).rejects.toMatchObject({ code: 'budget' });
  expect(stream).toHaveBeenCalledTimes(1);
});

it.each([
  ['无结束事件', [text(answer)]],
  ['错误', [text(answer), finish('error')]],
  ['中止', [text(answer), finish('aborted')]],
  ['截断', [text(answer), finish('max-tokens')]],
  ['声称调用工具', [text(answer), finish('tool-calls')]],
  ['输出工具块', [{ type: 'block-end', block: { type: 'tool-call' } }, text(answer), finish('stop')]],
  ['输出工具增量', [{ type: 'tool-call-delta' }, text(answer), finish('stop')]],
  ['结束后再输出', [text(answer), finish('stop'), text(answer)]],
  ['只有空白', [text('  '), finish('stop')]],
  ['超长', [text('x'.repeat(33_000)), finish('stop')]],
])('%s 时不返回已收到的片段，缺用量时阻止下一次受限请求', async (_, chunks) => {
  stream.mockImplementationOnce(async function* () { yield* chunks; });
  workspace.config.budget.maxTokens = 100;
  await expect(request(system, input)).rejects.toMatchObject({ code: 'unavailable' });
  expect(await summary()).toMatchObject({ requests: 1, pending: 0, tokens: null, estimatedCost: null });
  await expect(request(system, input)).rejects.toMatchObject({ code: 'budget' });
  expect(stream).toHaveBeenCalledTimes(1);
});

it('不可用或派发前取消不扣预算，宿主抛错不泄露诊断且不自动重试', async () => {
  await expect(request(system, input, AbortSignal.abort())).rejects.toMatchObject({ code: 'cancelled' });
  services.agentDefaultModel = undefined;
  await expect(request(system, input)).rejects.toMatchObject({ code: 'unavailable' });
  expect(await summary()).toMatchObject({ requests: 0 });
  services.agentDefaultModel = { currentSelection: () => route };
  stream.mockImplementationOnce(() => { throw new Error('private-diagnostic'); });
  await expect(request(system, input)).rejects.toThrow(/^暂时无法通过模型理解需求/);
  expect(stream).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(await summary())).not.toContain('private-');
});

it.each(['cancelled', 'timeout'])('等待时 %s 会给宿主信号，忽略迟到回复并保留未知用量', async code => {
  const control = new AbortController();
  if (code === 'timeout') vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(control.signal);
  const started = Promise.withResolvers(), late = Promise.withResolvers();
  stream.mockImplementationOnce(async function* ({ signal }) {
    started.resolve(signal);
    await late.promise;
    yield* success;
  });
  const result = request(system, input, code === 'cancelled' ? control.signal : undefined);
  const forwarded = await started.promise;
  expect(await summary()).toMatchObject({ requests: 1, pending: 1 });
  control.abort();
  await expect(result).rejects.toMatchObject({ code });
  expect(forwarded.aborted).toBe(true);
  late.resolve();
  expect(await summary()).toMatchObject({ requests: 1, pending: 0, unknownUsage: 1 });
});

it('调用中换号后丢弃结果，已发生的调用仍按原路由计量', async () => {
  stream.mockImplementationOnce(async function* () { workspace.config.ownerOpenId = 'another'; yield* success; });
  await expect(request(system, input)).rejects.toMatchObject({ code: 'changed' });
  expect(await summary()).toMatchObject({ requests: 1, tokens: 30 });
});

it('等待预算锁时取消不派发也不消耗名额', async () => {
  const locked = Promise.withResolvers(), release = Promise.withResolvers();
  const barrier = db.withTransaction(async () => { locked.resolve(); await release.promise; });
  await locked.promise;
  const control = new AbortController();
  const pending = request(system, input, control.signal);
  control.abort();
  release.resolve();
  await barrier;
  await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
  expect(stream).not.toHaveBeenCalled();
  expect(await summary()).toMatchObject({ requests: 0 });
});

it('等待回复时预算变更不改变历史计价，禁止把迟到回复作为新预览', async () => {
  stream.mockImplementationOnce(async function* () {
    workspace.config.budget.prices[0].inputPerMillion = 10;
    yield* success;
  });
  await expect(request(system, input)).rejects.toMatchObject({ code: 'changed' });
  expect((await summary()).estimatedCost).toBeCloseTo(0.00005, 9);
});

it('从第 43 版升级，SQLite 备份恢复后保留预算与历史工作区，没有虚构运行和会话', async () => {
  await db.query('drop table pa24.requirement_request');
  await db.query('delete from pa24.schema_migrations where version >= 44');
  await db.query('insert into pa24.workspace_state (path,local_session_id) values ($1,$2)', [identity.workspacePath, 'original']);
  expect(await db.schemaVersion()).toBe(43);
  await db.migrate(identity);
  await request(system, input);
  const root = await mkdtemp(join(tmpdir(), 'pa24-model-'));
  try {
    const [snapshot] = await db.backup();
    const path = join(root, snapshot.name);
    await writeFile(path, snapshot.bytes);
    const restored = new SqliteDb(path);
    try {
      const inspection = new BackupInspectionRepo(restored, 'sqlite');
      expect(await inspection.schemaErrors(await restored.schemaVersion())).toEqual([]);
      const { records, counts } = await inspection.read();
      expect(counts).toMatchObject({ requirement_request: 1, budget_request: 0, work_item: 0, skill_run: 0, worker_run: 0 });
      expect(records.workspace_state).toMatchObject([{ local_session_id: 'original' }]);
      await restored.migrate(identity);
      workspace.repos = createRepos(restored);
      workspace.config.budget.maxRequests = 1;
      await expect(request(system, input)).rejects.toMatchObject({ code: 'budget' });
      expect(await summary()).toMatchObject({ requests: 1, tokens: 30 });
    } finally { await restored.close(); }
  } finally { await rm(root, { recursive: true, force: true }); }
});

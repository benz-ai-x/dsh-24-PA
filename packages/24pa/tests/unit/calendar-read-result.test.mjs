import { it, expect, vi } from 'vitest';
import { Context } from '@deepseek-ai/cordis';
import { installToolRuntime, executeTool, mountAgentScope } from '../helpers/tool-runtime.mjs';
import { mountBusinessToolScope, messageDeniedBeforeDispatch } from '../../lib/business-tool-scope.js';
import { calendarAccepted, calendarProof, calendarReadCompletion, mayDeliverCalendar, readSummary } from '../../lib/calendar-read-result.js';
import { workResultDelivery } from '../../lib/work-completion.js';

it('DSH 真实执行门禁拒绝发信，派发数为零；相同文案的工具失败不算门禁证据', async () => {
  const ctx = new Context();
  try {
    await installToolRuntime(ctx);
    const agent = await mountAgentScope(ctx, { id: 'worker', session: { id: 'worker', header: { cwd: '/workspace' }, ownEvents: () => [] } });
    let allow = ['send_message'], writes = 0;
    await mountBusinessToolScope({ get: key => key === 'loader' ? { import: name => import(name) } : ctx.get(key) },
      agent, () => ({ active: true, allow }));
    const seen = [];
    // The catalog may itself hide an unlisted tool. Exercise the later
    // dispatch guard by withdrawing approval after the tool was resolved.
    ctx.on('tools/pre-execute', async call => {
      if (call.callId === 'denied') allow = [];
      return { kind: 'allow' };
    });
    ctx.on('tools/result', call => { seen.push(messageDeniedBeforeDispatch(call)); });
    agent.ctx.tools.register({ name: 'send_message', description: '受控替身', parameters: { type: 'object', properties: {} },
      output: { schema: { type: 'object' }, render: () => [] },
      execute: async () => { writes++; throw Error('该工具不在当前业务会话授权范围内。'); } });
    const send = callId => executeTool(ctx, { agent, callId, name: 'send_message', arguments: {}, signal: new AbortController().signal });
    const denied = await send('denied');
    expect(denied.isError).toBe(true);
    expect(writes).toBe(0);
    await vi.waitFor(() => expect(seen).toEqual([true]));
    allow = ['send_message'];
    const failed = await send('failed');
    expect(failed.error.message).toBe(denied.error.message);
    expect(writes).toBe(1);
    await vi.waitFor(() => expect(seen).toEqual([true, false]));
  } finally { await ctx.fiber.dispose(); }
});

function fixture() {
  const from = '2026-12-14T09:00:00+08:00', to = '2026-12-14T11:00:00+08:00';
  const source = { sourceId: 'source', name: '办公日历', state: 'complete', platform: 'wecom', filter: 'all', fresh: true, checkedAt: from };
  const page = { from, to, complete: true, fresh: true, offset: 0, hasMore: false, total: 1, sources: [source],
    events: [{ start: from, end: to, summary: '合成标题', locations: [{ sourceId: 'source' }] }] };
  const identity = { platform: 'wecom', ownerId: 'original', authority: 'robot' };
  const current = { enabled: true, id: 'source', platform: 'wecom', domain: 'calendar', revision: 1,
    evidence: { state: 'verified', capabilities: { read: 'allowed' }, identity, resource: { id: 'authorized', kind: 'authorized_scope' } } };
  const ctx = { registry: { list: async () => ({ entries: [current] }) }, owner: 'owner', workspace: '/workspace', timeZone: 'Asia/Shanghai', identity: async () => identity };
  const item = { id: 'work', active_worker_run_id: 'run', execution_id: 'execution', execution_scope: { parentSessionId: 'parent', workspaceId: 'original' },
    title: '查日程', origin: 'local', role: 'calendar', delivery: 'local:parent', parent_session_id: 'parent' };
  const run = { id: 'run', work_item_id: item.id, status: 'completed', outbox_key: 'workitem:work:result:t1',
    snapshot: { workspaceId: 'original', workspacePath: '/workspace', parentSessionId: 'parent' }, result: readSummary(page, ctx.timeZone) };
  const calls = [{ id: 'query', tool: 'pa24_work', args: { action: 'calendar_query' }, status: 'succeeded', result: { value: page } },
    { id: 'denial', tool: 'send_message', status: 'failed', result: { dispatch: 'denied' } }];
  const repos = { workerRuns: { get: async () => run, evidence: async () => ({ calls, inputs: [{ execution_id: 'execution', status: 'adopted' }] }) },
    workItems: { get: async () => item, ownsExecution: async () => true, assertKnownEffects: vi.fn() } };
  const row = { ...workResultDelivery(item, { output: run.result, failed: false, dedupKey: run.outbox_key }), dedup_key: run.outbox_key,
    association: { workerRunId: run.id, workItemId: item.id, calendarCallId: 'query' } };
  return { page, ctx, current, calls, repos, item, row, run };
}

it('原读取、原交办和原身份缺一不可，不能改投或搬用旧内容', async () => {
  const { page, ctx, calls, current, row, repos, item } = fixture();
  calls[0].result.calendarRead = await calendarProof(page, ctx);
  expect(await mayDeliverCalendar(repos, row, ctx)).toBe(true);
  for (const patch of [{ target: 'other' }, { channel: 'wecom' }, { content: { text: '被替换' } }, { dedup_key: 'old' }]) {
    expect(await mayDeliverCalendar(repos, { ...row, ...patch }, ctx)).toBe(false);
  }
  for (const patch of [{ workspace: '/other' }, { owner: 'new' }, { identity: async () => ({ ...current.evidence.identity, authority: 'different' }) }]) {
    expect(await mayDeliverCalendar(repos, row, { ...ctx, ...patch })).toBe(false);
  }
  item.mandate_state = 'revoked';
  expect(await mayDeliverCalendar(repos, row, ctx)).toBe(false);
  item.mandate_state = 'active';
  current.evidence.capabilities.read = 'denied';
  expect(await mayDeliverCalendar(repos, row, ctx)).toBe(false);
  current.evidence.capabilities.read = 'allowed';
  current.revision++;
  expect(await mayDeliverCalendar(repos, row, ctx)).toBe(false);
});

it('保留成功的非目标回复，混合写入、取消和未知结果不按读取完成', async () => {
  const { page, ctx, calls, repos, item } = fixture();
  calls[0].result.calendarRead = await calendarProof(page, ctx);
  const complete = (failed = false) => calendarReadCompletion(repos, item, failed);
  expect(await complete()).toMatchObject({ failed: false, output: expect.stringContaining('合成标题') });
  expect(await complete(true)).toBeUndefined();
  repos.workItems.assertKnownEffects.mockRejectedValueOnce(Error('外部写入结果未知'));
  await expect(complete()).rejects.toThrow('外部写入结果未知');
  const denied = calls.pop();
  expect(await complete()).toBeUndefined();
  calls.push({ ...denied, status: 'unknown', result: { error: { message: '该工具不在当前业务会话授权范围内。' } } });
  expect(await complete()).toBeUndefined();
  calls.push(denied);
  expect(await complete()).toBeUndefined();
  calls.splice(1, 1, { tool: 'pa24_work', args: { action: 'calendar_create' }, status: 'succeeded' });
  expect(await complete()).toBeUndefined();
});

it('没有覆盖全部来源或分页时不宣称空闲，也不转述失败来源的旧日程', () => {
  const { page, ctx } = fixture();
  expect(readSummary({ ...page, events: [], total: 0 }, ctx.timeZone)).toContain('所查范围内没有日程');
  expect(readSummary({ ...page, hasMore: true }, ctx.timeZone)).toContain('仅展示本页');
  page.sources[0].state = 'failed';
  const partial = readSummary({ ...page, fresh: false, complete: false }, ctx.timeZone);
  expect(partial).toContain('范围未查全');
  expect(partial).not.toContain('合成标题');
});

it('仅认原父会话中唯一、内容一致且未取消的原生请求，重复或迟到内容不能伪造回传', () => {
  const { row, ctx } = fixture();
  const message = { id: 'receipt', source: { kind: 'user', rpcId: row.dedup_key }, content: [{ type: 'text', text: row.content.text }] };
  const accepted = { type: 'user/message', data: message };
  const session = { id: row.target, header: { agentPreset: 'pa24', cwd: ctx.workspace } };
  const verify = (...events) => calendarAccepted({ ...session, ownEvents: () => events }, row, ctx.workspace);
  expect(verify(accepted)).toBe(true);
  expect(verify({ type: 'assistant/message', data: message })).toBe(false);
  expect(verify({ ...accepted, data: { ...message, content: [{ type: 'text', text: '旧回复' }] } })).toBe(false);
  expect(verify(accepted, { ...accepted, data: { ...message, id: 'other' } })).toBe(false);
  const queued = { type: 'agent/inbox/spliced', data: { start: 0, target: 'queue', inserted: [message] } };
  expect(verify(queued)).toBe(true);
  expect(verify(queued, { ...queued, data: { ...queued.data, inserted: [], removedCount: 1, outcome: 'canceled' } })).toBe(false);
  session.id = 'other';
  expect(verify(accepted)).toBe(false);
});

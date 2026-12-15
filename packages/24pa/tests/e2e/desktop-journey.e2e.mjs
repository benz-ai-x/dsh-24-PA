import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { bootHost, dshBin } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';
import { journey, modelSteps } from '../helpers/desktop-journey.mjs';

// Real web Loader, session controller, official Auto plugin and SQLite.
// Three session responses per turn, plus a tool-free decision for each new request.
it('一句话六项交办，按用途接入、澄清两种歧义并跨入口撤销，重启回读原对象', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-desktop-journey-')));
  const scriptPath = join(root, 'model.json');
  const hold = Promise.withResolvers();
  const model = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json'),
    beforeReply: (_, step) => step.hold && hold.promise });
  const env = { PA24_WORKSPACE: '', PA24_TRANSPORT: 'fake', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: model.url };
  const autoReview = resolve(dirname(dshBin()), '../../../packages/experimental/auto-review');
  let host, workspaceBinding, sessionId;
  const boot = async (reuseInstalled = false) => {
    host = await bootHost({ root, env, extraPlugins: [autoReview], reuseInstalled });
    return host.waitUntil(s => !!s.readiness.startedAt);
  };
  const read = () => host.api('desktop', { workspaceBinding });
  const budget = () => host.api('budget', { workspaceBinding });
  const prompt = (requestId, text) => host.remote('session/prompt', { request: {
    sessionId, mode:'queue', requestId, clientTimeZone:'Asia/Shanghai', content:[{ type:'text', text }] } });
  const say = async (id, { panel = false, twoTools = false, queued = false } = {}) => {
    if (queued) {
      const count = model.requests.length;
      await writeFile(scriptPath, JSON.stringify({ steps:[{ text:'好的。', hold:true }] }));
      await prompt(randomUUID(), '稍等一会。');
      await host.waitUntil(() => model.requests[count]?.step?.hold);
    }
    const requestId = randomUUID();
    const requests = model.requests.length;
    const before = await budget(), text = journey[id][0];
    if (panel) {
      const preview = await host.api('desktop.change', { workspaceBinding, op:'goal_preview', requestId, text,
        clientTimeZone:'Asia/Shanghai', expectedRevision:(await read()).revision });
      expect(preview.steps).toEqual([]);
      expect((await budget()).requests).toBe(before.requests + 1);
      expect((await host.api('action', { type:'robot.open', workspaceBinding })).sessionId).toBe(sessionId);
    }
    const steps = modelSteps(id);
    if (twoTools) steps.unshift({ tool:{ name:'pa24_workspace', input:{ action:'desktop_goal' } } }, steps[1]);
    await writeFile(scriptPath, JSON.stringify({ steps }));
    await prompt(requestId, text);
    if (queued) hold.resolve();
    const status = await host.remote('session/wait', { request: { sessionId, timeoutMs: 15_000, maxMessages: 1 } });
    expect(status.reason).toBe('idle');
    const turnRequests = model.requests.slice(requests);
    expect(turnRequests.filter(row => !row.requirement), id).toHaveLength(steps.length);
    expect(turnRequests.filter(row => row.requirement).map(row => JSON.parse(row.lastUserText).text), id)
      .toEqual([text]);
    const after = await budget();
    expect(after).toMatchObject({ requests:before.requests + 1, tokens:before.tokens + 15, pending:0 });
    expect(after.records.at(-1).record.eventType).toBe('requirement');
    const { records } = await host.remote('session/events', { request: { address: { kind: 'session', sessionId }, maxMessages: 30 } });
    const events = records.map(row => row.event);
    const start = events.findIndex(e => e.type === 'user/message' && e.data.source?.rpcId === requestId);
    expect(start).toBeGreaterThanOrEqual(0);
    const message = events[start].data;
    expect(message.content).toEqual([{ type:'text', text }]);
    if (queued) expect(events.some(e => e.type === 'agent/inbox/spliced'
      && e.data.inserted?.some(m => m.id === message.id && m.source?.rpcId === requestId))).toBe(true);
    const turn = events.slice(start);
    expect(turn.some(e => e.type === 'approval/asked')).toBe(false);
    const calls = turn.filter(e => e.type === 'tool/call');
    expect(calls.map(e => e.data.name)).toEqual(twoTools ? ['pa24_workspace','pa24_workspace'] : ['pa24_workspace']);
    for (const call of calls) {
      const receipt = turn.find(e => e.type === 'tool/result' && e.data.message.toolCallId === call.data.callId);
      expect(receipt?.data.message.isError, id + ' ' + (receipt?.data.error?.code || '')).toBe(false);
    }
    const state = await read();
    if (id === 'another') expect(state.items.at(-1).sourceId).toBe(message.id);
    return state;
  };
  const change = async (state, op, params) => (await host.api('desktop.change', {
    workspaceBinding, op, requestId: randomUUID(), expectedRevision: state.revision, ...params,
  })).state;
  const byKind = (state, kind) => state.items.filter(item => item.kind === kind);
  const times = (state, kind = 'event') => byKind(state, kind).map(item => item.time);
  try {
    const initial = await boot();
    const bound = await host.api('action', { type: 'workspace.start', setupToken: initial.setupToken });
    workspaceBinding = bound.workspaceBinding;
    sessionId = bound.workspace.localSessionId;
    expect(bound.workspace.config.storage).toBe('sqlite');
    expect((await host.remote('permissionPresets/set', { request: { sessionId, preset: 'auto' } })).currentValue).toBe('auto');
    expect((await read()).items).toEqual([]);
    expect(model.requests).toHaveLength(0);

    const native = await say('prepare');
    const cancelled = await change(native, 'goal_cancel', { requestId:native.goalPreview.requestId });
    expect(cancelled.items).toEqual([]);
    const preview = await say('prepare', { panel:true, twoTools:true });
    expect(preview.items).toEqual([]);
    expect(preview.goalPreview.steps).toHaveLength(6);
    expect(preview.goalPreview.requestId).not.toBe(native.goalPreview.requestId);
    const prepared = await change(preview, 'goal_save', { ...preview.goalPreview, confirm:true });
    expect(prepared.items).toEqual(preview.goalPreview.steps);
    expect(prepared.items.map(i => i.kind)).toEqual(['access', 'access', 'brief', 'event', 'event', 'todo']);
    expect(byKind(prepared, 'brief')[0]).toMatchObject({ target: 'feishu', time: '08:00', repeat: 'weekdays' });
    expect(times(prepared)).toEqual(['14:00', '16:00']);
    const date = byKind(prepared, 'event')[0].date;
    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(prepared.items.slice(3).every(item => item.date === date && !item.target)).toBe(true);
    const synced = await say('sync');
    expect(synced.items.slice(3).map(i => i.target)).toEqual(['feishu', undefined, 'feishu']);
    const paused = await say('pause');
    expect(paused.items.find(i => i.target === 'wecom')?.paused).toBe(true);
    const pending = await say('postpone');
    expect(pending.items).toEqual(paused.items);
    expect(pending.choice.options.map(o => o.after.time)).toEqual(['14:30', '16:30']);
    const invalid = await say('invalid');
    expect(invalid.items).toEqual(pending.items);
    expect(invalid.choice).toEqual(pending.choice);
    const moved = await say('second');
    expect(times(moved)).toEqual(['14:00', '16:30']);
    expect(byKind(moved, 'event')[1].end).toBe('17:00');
    const undone = await say('undo');
    expect(undone.items).toEqual(paused.items);
    const redone = await change(undone, 'redo', { stepId: undone.redo.id });
    expect(redone.items).toEqual(moved.items);
    const operation = { stepId: redone.undo.id };
    const attempts = await Promise.allSettled([change(redone, 'undo', operation), change(redone, 'undo', operation)]);
    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect((await read()).items).toEqual(undone.items);
    expect((await say('redo')).items).toEqual(moved.items);
    const two = await say('another', { panel:true });
    expect(times(two, 'todo')).toEqual(['12:00', '17:00']);
    expect((await say('bothTodos')).choice.options).toHaveLength(2);
    const final = await say('secondTodo');
    expect(times(final, 'todo')).toEqual(['12:00', '17:30']);
    expect(final.items.slice(0, 6).map(i => i.id)).toEqual(prepared.items.map(i => i.id));
    expect(final.items.every(item => !item.workId && !item.planId)).toBe(true);
    expect((await host.api('snapshot')).outbox).toEqual([]);
    const count = model.requests.length;
    await host.stop({ keepRoot: true });
    const restored = await boot(true);
    expect(restored.workspace.localSessionId).toBe(sessionId);
    await expect(read()).rejects.toThrow();
    workspaceBinding = restored.workspaceBinding;
    expect((await read()).items).toEqual(final.items);
    expect(model.requests).toHaveLength(count);

    const original = await say('review');
    const review = original.items.at(-1);
    expect(review).toMatchObject({ title:'评审会', time:'14:00', end:'15:00' });
    for (const id of ['negative','chat','delegate']) {
      const state = await say(id);
      expect(state.items).toEqual(original.items);
      expect(state.revision).toBe(original.revision);
    }
    for (const id of ['delay','later','move']) {
      const changed = await say(id, { panel:true });
      expect(changed.items.slice(0, -1)).toEqual(final.items);
      expect(changed.items.at(-1)).toEqual({ ...review, time:'14:30', end:'15:30' });
      expect((await change(changed,'undo',{ stepId:changed.undo.id })).items).toEqual(original.items);
    }
    const restoredDraft = await read();
    expect((await change(restoredDraft,'undo',{ stepId:restoredDraft.undo.id })).items).toEqual(final.items);
    expect((await host.api('snapshot')).outbox).toEqual([]);

    // Only one extraction fits. The real session queues the second message
    // behind a busy turn and must reuse that settled request after admission.
    const prior = await budget();
    workspaceBinding = (await host.api('action', { type:'workspace.config-update', workspaceBinding,
      config:{ budget:{ ...prior.config, maxRequests:prior.requests + 1 } } })).workspaceBinding;
    const limited = await say('another', { panel:true, queued:true });
    expect(limited.items).toHaveLength(final.items.length + 1);
    expect(limited.items.at(-1)).toMatchObject({ kind:'todo', title:'整理反馈' });
    expect((await budget()).requests).toBe(prior.requests + 1);
    await expect(host.api('desktop.change', { workspaceBinding, op:'goal_preview', requestId:randomUUID(),
      text:journey.another[0], expectedRevision:limited.revision })).rejects.toThrow(/预算/);
  } finally {
    hold.resolve();
    await host?.stop({ keepRoot: true });
    await model.close();
    await rm(root, { recursive: true, force: true });
  }
}, 600_000);

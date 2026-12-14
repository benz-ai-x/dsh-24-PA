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
  const model = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json') });
  const env = { PA24_WORKSPACE: '', PA24_TRANSPORT: 'fake', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: model.url };
  const autoReview = resolve(dirname(dshBin()), '../../../packages/experimental/auto-review');
  let host, workspaceBinding, sessionId;
  const boot = async (reuseInstalled = false) => {
    host = await bootHost({ root, env, extraPlugins: [autoReview], reuseInstalled });
    return host.waitUntil(s => !!s.readiness.startedAt);
  };
  const read = () => host.api('desktop', { workspaceBinding });
  const say = async id => {
    const requestId = randomUUID();
    const requests = model.requests.length;
    await writeFile(scriptPath, JSON.stringify({ steps: modelSteps(id) }));
    await host.remote('session/prompt', { request: { sessionId, mode: 'queue', requestId, clientTimeZone: 'Asia/Shanghai',
      content: [{ type: 'text', text: journey[id][0] }] } });
    const status = await host.remote('session/wait', { request: { sessionId, timeoutMs: 15_000, maxMessages: 1 } });
    expect(status.reason).toBe('idle');
    const turnRequests = model.requests.slice(requests);
    expect(turnRequests.filter(row => !row.requirement), id).toHaveLength(3);
    expect(turnRequests.filter(row => row.requirement).map(row => JSON.parse(row.lastUserText).text), id)
      .toEqual(journey[id][1].action === 'desktop_prepare' ? [journey[id][0]] : []);
    const { records } = await host.remote('session/events', { request: { address: { kind: 'session', sessionId }, maxMessages: 30 } });
    const events = records.map(row => row.event);
    const start = events.findIndex(e => e.type === 'user/message' && e.data.source?.rpcId === requestId);
    expect(start).toBeGreaterThanOrEqual(0);
    const turn = events.slice(start);
    expect(turn.some(e => e.type === 'approval/asked')).toBe(false);
    const calls = turn.filter(e => e.type === 'tool/call');
    expect(calls.map(e => e.data.name)).toEqual(['pa24_workspace']);
    const receipt = turn.find(e => e.type === 'tool/result' && e.data.message.toolCallId === calls[0].data.callId);
    expect(receipt?.data.message.isError, id + ' ' + (receipt?.data.error?.code || '')).toBe(false);
    return read();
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

    const preview = await say('prepare');
    expect(preview.items).toEqual([]);
    expect(preview.goalPreview.steps).toHaveLength(6);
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
    const two = await say('another');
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
  } finally {
    await host?.stop({ keepRoot: true });
    await model.close();
    await rm(root, { recursive: true, force: true });
  }
}, 600_000);

import { expect, it, vi } from 'vitest';
import { KeyedQueue } from '../../lib/keyed-queue.js';
import { deferred, fixture } from '../helpers/runtime.mjs';

it('failed work releases only its own entry and cannot let a later call overtake the tail', async () => {
  const queue = new KeyedQueue(), first = deferred(), second = deferred();
  const failed = queue.run('same', () => first.promise);
  const next = queue.run('same', () => second.promise);
  await expect(queue.run('other', async () => 42)).resolves.toBe(42);
  first.reject(new Error('failed'));
  await expect(failed).rejects.toThrow('failed');
  const last = vi.fn(async () => 'done');
  const result = queue.run('same', last);
  await Promise.resolve();
  expect(last).not.toHaveBeenCalled();
  second.resolve();
  await queue.idle();
  await next;
  expect(await result).toBe('done');
  expect(last).toHaveBeenCalledTimes(1);
});

it('releases keys and results after both success and failure', async () => {
  const queue = new KeyedQueue();
  await Promise.all(Array.from({ length: 2000 }, (_, i) => queue.run(String(i), async () => ({ i }))));
  await expect(queue.run('failed', async () => { throw new Error('error'); })).rejects.toThrow('error');
  expect(queue.pending.size).toBe(0);
});

it('polls skip overlaps, retry after errors and release the initial check on stop', async () => {
  const f = await fixture({ outboxTickMs: 20, noteVerifyTickMs: 20, reviewReminderTickMs: 20 });
  const { rt } = f, blocker = deferred();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  try {
    rt.sendOutbox = vi.fn(() => blocker.promise);
    rt.pollPendingNotes = vi.fn(async () => { throw new Error('transient failure'); });
    rt.dispatchReviewReminders = vi.fn(() => blocker.promise);
    rt.followupTick = vi.fn();
    await rt.start();
    expect(vi.getTimerCount()).toBe(6);
    await vi.advanceTimersByTimeAsync(60);
    expect(rt.sendOutbox).toHaveBeenCalledTimes(1);
    expect(rt.pollPendingNotes).toHaveBeenCalledTimes(3);
    expect(rt.dispatchReviewReminders).toHaveBeenCalledTimes(1);
    expect(rt.followupTick).toHaveBeenCalledTimes(3);
    blocker.resolve();
    await vi.advanceTimersByTimeAsync(20);
    expect(rt.sendOutbox).toHaveBeenCalledTimes(2);
    await rt.stop();
    await rt.stop();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    blocker.resolve();
    vi.useRealTimers();
    await f.cleanup();
  }
});

it('switching SQLite workspaces and restarting does not accumulate timers', async () => {
  const f = await fixture();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  try {
    await f.rt.start();
    await f.rt.bind(await f.workspace('a', { storage: 'sqlite' }));
    const active = vi.getTimerCount();
    await f.rt.bind(await f.workspace('b', { storage: 'sqlite' }));
    expect(vi.getTimerCount()).toBe(active);
    await f.rt.stop();
    expect(vi.getTimerCount()).toBe(0);
    const restarted = f.make();
    await restarted.start();
    expect(vi.getTimerCount()).toBe(active);
    await restarted.stop();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
    await f.cleanup();
  }
});

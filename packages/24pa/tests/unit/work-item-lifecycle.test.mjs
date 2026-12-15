import { describeStorage } from '../helpers/storage-suites.mjs';
import { beforeAll, afterAll, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { PaDatabase } from '../../lib/pg.js';
import { createRepos } from '../../lib/repo.js';
import { WorkItemLifecycle } from '../../lib/work-item-lifecycle.js';
import { startPgCluster } from '../helpers/pg.mjs';

describeStorage(`WorkItem lifecycle / %s`, backend => {
  let db, repos, cluster, root, lifecycle, starts, resumes, interrupts, failStart, failResume;
  beforeAll(async () => {
    if (backend === 'postgres') { cluster = await startPgCluster(); db = new PaDatabase(cluster.dsn); }
    else { root = await mkdtemp(join(tmpdir(), 'pa24-lifecycle-')); db = new SqliteDb(join(root, 'pa24.db')); }
    await db.migrate(); repos = createRepos(db);
  });
  afterAll(async () => { await db?.close(); await cluster?.stop(); if (root) await rm(root, { recursive: true, force: true }); });
  beforeEach(async () => {
    await db.query('delete from pa24.outbox'); await db.query('delete from pa24.work_item');
    starts = []; resumes = []; interrupts = []; failStart = new Set(); failResume = false;
    lifecycle = new WorkItemLifecycle({ repo: () => repos.workItems, maxWorkers: () => 1, available: () => true,
      start: async item => { starts.push(item.id); if (failStart.has(item.id)) throw new Error('start unavailable'); },
      resume: async (item, input) => { resumes.push({ id: item.id, parent: item.parent_session_id, child: item.child_session_id, input }); if (failResume) throw new Error('send unavailable'); },
      interrupt: async item => interrupts.push(item.id), track: () => {},
    });
  });
  const item = (id, status = 'queued') => repos.workItems.insert({ id, title: id, role: 'memo', instruction: 'save', origin: 'local',
    parent_session_id: 'original-parent', child_session_id: `child-${id}`, delivery: 'local:original-parent', status });
  const finish = (id, failed = false) => lifecycle.finish(id, { output: failed ? 'failed output' : 'completed output', failed,
    delivery: row => ({ dedupKey: `workitem:${row.id}:t1`, channel: 'local', target: row.parent_session_id, kind: 'text', content: { text: 'result' } }) });

  it('concurrent pumps keep one running worker and completion/stop refill FIFO slots', async () => {
    await item('a'); await item('b'); await item('c');
    await Promise.all(Array.from({ length: 8 }, () => lifecycle.pump()));
    expect(starts).toEqual(['a']); expect(await repos.workItems.countByStatus('running')).toBe(1);
    await finish('a'); expect(starts).toEqual(['a', 'b']);
    await lifecycle.stop('b'); expect(starts).toEqual(['a', 'b', 'c']); expect(interrupts).toEqual(['b']);
    expect((await repos.outbox.recent())[0]).toMatchObject({ channel: 'local', target: 'original-parent', status: 'pending' });
  });
  it('start failure and failed turns release capacity', async () => {
    failStart.add('a'); await item('a'); await item('b'); await item('c');
    await lifecycle.pump(); expect(starts).toEqual(['a', 'b']);
    expect((await repos.workItems.get('a')).status).toBe('failed');
    await finish('b', true); expect(starts).toEqual(['a', 'b', 'c']);
    expect((await repos.workItems.get('b')).result).toBe('failed output');
  });
  it('continuation failure restores status; supplements cannot bypass the capacity gate', async () => {
    await item('a', 'completed'); failResume = true;
    await expect(lifecycle.resume('a', 'continue')).rejects.toThrow('send unavailable');
    expect((await repos.workItems.get('a')).status).toBe('completed');
    failResume = false; await item('b'); await lifecycle.pump();
    await expect(lifecycle.resume('a', 'supplement', true)).rejects.toThrow('已停止或结束');
    expect((await repos.workItems.get('a')).status).toBe('completed');
    await lifecycle.resume('b', 'supplement', true);
    expect(resumes.at(-1)).toMatchObject({ id: 'b', child: 'child-b', parent: 'original-parent' });
  });
  it('restart consumes accepted/queued work without resurrecting stopped items', async () => {
    await item('a', 'stopped'); await item('b', 'accepted'); await item('c');
    await lifecycle.recover(); expect(starts).toEqual(['b']);
    expect((await repos.workItems.get('a')).status).toBe('stopped');
    await expect(lifecycle.resume('a', 'reply', true)).rejects.toThrow('停止');
  });
  it('failed restart input becomes visible reconciliation work and releases a slot', async () => {
    await item('a', 'running'); await item('b'); failResume = true;
    await lifecycle.recover(); expect(starts).toEqual(['b']);
    expect(await repos.workItems.get('a')).toMatchObject({ status: 'needs_reconciliation', recovery_gen: 1 });
  });
  it('result state and durable delivery roll back together; repeated turn does not redeliver', async () => {
    await item('a', 'running');
    await expect(lifecycle.finish('a', { output: 'result', delivery: () => ({ dedupKey: null, channel: 'local', target: 'parent', kind: 'text', content: {} }) })).rejects.toThrow();
    expect((await repos.workItems.get('a')).status).toBe('running');
    await finish('a'); await finish('a');
    expect(await repos.outbox.recent()).toHaveLength(1);
  });
  // A stop is one write: the work stopped, and its run told why (#352's gap). A process lost between two left the
  // work stopped and its run without a reason — a restart then took a run that had run out of time for one the
  // owner stopped, and what it never read was not given back. SQLite only: the refusal is put on the ledger itself.
  // The ledger is this test's own, with a workspace, as beginning an execution takes.
  if (backend === 'sqlite') it('stop and its reason are one write — a ledger that refuses the run\'s leaves the work running; told the reason, the stop goes through', async () => {
    const own = new SqliteDb(':memory:');
    try {
      await own.migrate({ workspaceId: 'workspace', workspacePath: '/workspace', ownerOpenId: 'owner' });
      const ownRepos = createRepos(own);
      const life = new WorkItemLifecycle({ repo: () => ownRepos.workItems, maxWorkers: () => 8, available: () => true,
        start: async () => {}, resume: async () => 'native', interrupt() {}, track() {},
        completion: { workspacePath: () => '/workspace', read: async () => ({ kind: 'pending' }), delivered() {}, warn() {} } });
      await ownRepos.workItems.insert({ id: 'a', title: 'a', role: 'memo', instruction: 'save', origin: 'local',
        parent_session_id: 'original-parent', child_session_id: 'child-a', delivery: 'local:parent', status: 'queued' });
      await life.pump();
      expect(await ownRepos.workerRuns.current('a')).toMatchObject({ status: 'running', stop_reason: null });

      // The ledger refuses to record why the run stopped — the write that came second.
      await own.query("create trigger refuse_run_stop before update on pa24.worker_run when NEW.stop_reason is not null begin select raise(abort, 'RUN_STOP_REFUSED'); end");
      try { await expect(life.stop('a', 'timed_out')).rejects.toThrow('RUN_STOP_REFUSED'); }
      finally { await own.query('drop trigger refuse_run_stop'); }
      expect(await ownRepos.workItems.get('a')).toMatchObject({ status: 'running' });
      expect(await ownRepos.workerRuns.current('a')).toMatchObject({ status: 'running', stop_reason: null });

      await life.stop('a', 'timed_out');
      expect(await ownRepos.workItems.get('a')).toMatchObject({ status: 'stopped' });
      expect(await ownRepos.workerRuns.current('a')).toMatchObject({ status: 'stopping', stop_reason: 'timed_out' });
    } finally { await own.close(); }
  });
  it('ended work that may hold an unread supplement is handed to the release: finished, failed, or out of time — the last with its own reason; what the owner stopped themself is not', async () => {
    const released = [];
    lifecycle = new WorkItemLifecycle({ repo: () => repos.workItems, maxWorkers: () => 1, available: () => true,
      start: async () => {}, resume: async () => 'native', interrupt() {}, track() {}, release: async (item, end) => { released.push([item.id, end]); } });
    await item('done', 'running'); await item('failed', 'running'); await item('late', 'running'); await item('mine', 'running');
    await finish('done'); await finish('failed', true);
    await lifecycle.stop('late', 'timed_out');
    await lifecycle.stop('mine');
    expect(released).toEqual([['done', 'ended'], ['failed', 'ended'], ['late', 'timed_out']]);
  });
  /** A lifecycle that checks a running Worker's completion, as the runtime's does: every read finds the run cut
   *  short, and `revive` answers what the test says. It has a ledger of its own — one with a workspace, as
   *  beginning an execution takes; these are the file's last tests, so the one they replace is not missed. */
  const reviving = async revive => {
    const own = cluster ? new PaDatabase(cluster.dsn) : new SqliteDb(':memory:');
    if (cluster) await cluster.query('drop schema if exists pa24 cascade');
    await own.migrate({ workspaceId: 'workspace', workspacePath: '/workspace', ownerOpenId: 'owner' });
    const ownRepos = createRepos(own), reads = [];
    const life = new WorkItemLifecycle({ repo: () => ownRepos.workItems, maxWorkers: () => 8, available: () => true,
      start: async () => {}, resume: async () => 'native', interrupt() {}, track() {},
      completion: { workspacePath: () => '/workspace', read: async work => { reads.push(work.id); return { kind: 'pending' }; }, delivered() {}, warn() {} }, revive });
    await ownRepos.workItems.insert({ id: 'a', title: 'a', role: 'memo', instruction: 'save', origin: 'local',
      parent_session_id: 'original-parent', child_session_id: 'child-a', delivery: 'local:original-parent', status: 'queued' });
    return { life, reads, work: () => ownRepos.workItems.get('a'), outbox: () => ownRepos.outbox.recent(), close: () => own.close() };
  };
  /** The clock moves forward without waiting: only Date is faked, the ledger keeps its own time. */
  const later = async millis => { vi.setSystemTime(Date.now() + millis); await new Promise(resolve => setImmediate(resolve)); };
  it('接续的答复是「已另行启动」：这一轮的核对就此放下——交办照常在运行，不按原来那次运行下结论，也不再去看它', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { life, reads, work, close } = await reviving(async () => 'again');
      await life.pump();
      await life.recover();
      expect(await work()).toMatchObject({ status: 'running' });
      const looked = reads.length;
      await later(1500); await life.retryCompletions();
      expect(reads).toHaveLength(looked);
      await close();
    } finally { vi.useRealTimers(); }
  });
  it('接续的答复是「稍后再看」：这一轮不下结论，交办照常在运行；过一会儿再问，问到下结论为止', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let answer = 'later';
      const { life, reads, work, outbox, close } = await reviving(async () => answer);
      await life.pump();
      await life.recover();
      expect(await work()).toMatchObject({ status: 'running' });
      const asked = reads.length;
      // Not before the pause is over.
      await later(500); await life.retryCompletions();
      expect(reads).toHaveLength(asked);
      await later(600); await life.retryCompletions();
      expect(reads).toHaveLength(asked + 1);
      expect(await work()).toMatchObject({ status: 'running' });
      // Asked again, it is answered for good: the run is gone on with, and waited for.
      answer = true;
      await later(1100); await life.retryCompletions();
      expect(reads).toHaveLength(asked + 2);
      expect(await work()).toMatchObject({ status: 'running' });
      expect(await outbox()).toEqual([]);
      await close();
    } finally { vi.useRealTimers(); }
  });
});

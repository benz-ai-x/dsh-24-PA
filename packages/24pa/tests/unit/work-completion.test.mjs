import { describeStorage } from '../helpers/storage-suites.mjs';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { fixture, deferred } from '../helpers/runtime.mjs';
import { startPgCluster } from '../helpers/pg.mjs';
import { WorkCompletionHistory } from '../../lib/work-completion.js';
import { relayMessage } from '../helpers/relay.mjs';

describeStorage(`original work completion / %s`, storage => {
  let cluster, f;
  beforeAll(async () => { if (storage === 'postgres') cluster = await startPgCluster(); });
  afterEach(async () => { vi.restoreAllMocks(); await f?.cleanup(); f = null; });
  afterAll(async () => { await cluster?.stop(); });
  async function setup(host) {
    if (cluster) await cluster.query('drop schema if exists pa24 cascade');
    f = await fixture({ dispatchTickMs: 50, env: cluster ? { PA24_PG_DSN: cluster.dsn } : {} }, host);
    f.a = await f.workspace('a', { storage }); f.options.workspacePath = f.a;
    await f.rt.start(); f.parent = f.agents.get(await f.rt.openLocalSession());
    return f;
  }
  async function delegate(title = 'work') {
    const { workId } = await f.rt.delegate({ worker: 'memo', title, instruction: '保存并报告' }, f.parent);
    return workId;
  }
  function end(id, { turn = 1, input = f.nativeInputs.get('start-' + id), output = 'original result', reason = { kind: 'completed' }, notify = true } = {}) {
    const child = f.agents.get(id);
    const events = [...child.session.ownEvents(),
      { type: 'agent/inbox/spliced', data: { target: 'queue', start: 0, removedCount: 0, inserted: [input] } },
      { type: 'turn/start', data: { turn } },
      { type: 'agent/inbox/spliced', data: { target: 'queue', start: 0, removedCount: 1, inserted: [], outcome: 'consumed' } },
      { type: 'user/message', data: input },
      ...(output ? [{ type: 'assistant/message', data: { turn, message: { content: [{ type: 'text', text: output }] } } }] : []),
      { type: 'turn/end', data: { turn, reason } }];
    child.session.ownEvents = () => events;
    if (notify) f.rt.onSessionEvent(child.session, events.at(-1));
    return child.session;
  }
  /** How the host ends a turn each of these cut off: a stop drains the Worker, and the plugin's own going away is
   *  the parent's doing; an abort from the host is the user's. */
  const CLOSINGS = { interrupted: { kind: 'interrupted' }, aborted: { kind: 'aborted', reason: { kind: 'parent' } }, user: { kind: 'aborted', reason: { kind: 'user' } } };
  const ended = (turn, reason) => ({ type: 'turn/end', data: { turn, reason } });
  /** The Worker's first turn as a lost process or a stop left it: the first input taken from the queue by a turn
   *  that never reached its end — not yet shown to the model, or (`stepped`) shown by a step that was cut off,
   *  closed by the host as `interrupted`, by a stop as `aborted`, or aborted from the host as `user`. The ledger
   *  holds the host's receipt of that input by then, as it does once a start is made. */
  async function cutOff(id, { stepped = false, reason } = {}) {
    const input = f.nativeInputs.get('start-' + id), child = f.agents.get(id);
    await f.rt.repos.workerRuns.inputReceipt((await work(id)).execution_id, 'received', input.id);
    const events = [...child.session.ownEvents(),
      { type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 0, inserted: [input] } },
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [] } },
      ...(stepped ? [{ type: 'step/start', data: { turn: 1, step: 1 } }, { type: 'user/message', data: input }] : []),
      ...(reason ? [ended(1, CLOSINGS[reason])] : [])];
    child.session.ownEvents = () => events;
    return child.session;
  }
  /** The stored session as the host restores it for a recovery wake, as the real host did on 2026-12-10: a turn
   *  left open is closed as interrupted. Gives the events from there, for what goes on next. */
  function restored(id, { stepped = false } = {}) {
    const events = [...f.storedSessions.get(id).events];
    if (!events.some(event => event.type === 'turn/end')) {
      if (stepped) events.push({ type: 'step/end', data: { turn: 1, step: 1 } });
      events.push(ended(1, CLOSINGS.interrupted));
    }
    return events;
  }
  /** What the host does with the wake, on the events so far: it is put in the step queue and taken by the next
   *  turn — together with the first input, put back in the queue when no step had shown it to the model, or with a
   *  note standing in for the wake under its own id when one had. The turn is left open. */
  function goneOn(events, id, wake, { stepped = false } = {}) {
    const input = f.nativeInputs.get('start-' + id), turn = events.filter(event => event.type === 'turn/start').length + 1;
    const relay = (content, messageId) => relayMessage(f.parent.id, content, messageId);
    events.push({ type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, removedCount: 0, inserted: [relay(wake.content, wake.id)] } },
      { type: 'turn/start', data: { turn } },
      { type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, removedCount: 1, inserted: [] } });
    if (!stepped) events.push({ type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [] } });
    events.push({ type: 'step/start', data: { turn, step: 1 } },
      { type: 'user/message', data: stepped ? relay([{ type: 'text', text: '服务重启打断了上一回合，请接着办。' }], wake.id) : input });
    return events;
  }
  /** The open turn ends with `reason`, after the model said `output`. */
  function finished(events, reason, output = 'continued result') {
    const turn = events.filter(event => event.type === 'turn/start').length;
    events.push({ type: 'assistant/message', data: { turn, message: { content: [{ type: 'text', text: output }] } } }, ended(turn, reason));
    return events;
  }
  /** The Worker is live again with these events; gives its session, to tell the runtime its turn ended. */
  function live(id, events) {
    const stored = f.storedSessions.get(id), session = { id, header: stored.header, ownEvents: () => events };
    f.agents.set(id, { id, status: 'idle', whenIdle: async () => {}, session });
    return session;
  }
  /** The stored session restored for a wake, the turn the wake opens run to a successful end; the Worker live again. */
  const woken = (id, wake, shape) => live(id, finished(goneOn(restored(id, shape), id, wake, shape), { kind: 'completed' }));
  /** Real time for the dispatcher's polls to pass over what was told: they run on their own timer. */
  const polls = (millis = 300) => new Promise(resolve => setTimeout(resolve, millis));
  const work = id => f.rt.repos.workItems.get(id);
  const results = async id => (await f.rt.repos.outbox.recent(100)).filter(r => r.dedup_key.startsWith(`workitem:${id}:result:`));
  async function fault(phase) {
    if (storage === 'sqlite') {
      const spec = phase === 'outbox' ? "insert on pa24_outbox when NEW.dedup_key like 'workitem:%:result:%'"
        : "update on pa24_work_item when NEW.status in ('completed','failed')";
      await f.rt.db.query(`create trigger settlement_fault before ${spec} begin select raise(abort, 'SETTLEMENT_SQL_DOWN'); end`);
      return () => f.rt.db.query('drop trigger settlement_fault');
    }
    const condition = phase === 'outbox' ? "NEW.dedup_key like 'workitem:%:result:%'" : "NEW.status in ('completed','failed')";
    const target = phase === 'outbox' ? 'insert on pa24.outbox' : 'update on pa24.work_item';
    await f.rt.db.query(`create function pa24.settlement_fault() returns trigger language plpgsql as $$ begin if ${condition} then raise exception 'SETTLEMENT_SQL_DOWN'; end if; return NEW; end $$`);
    await f.rt.db.query(`create trigger settlement_fault before ${target} for each row execute function pa24.settlement_fault()`);
    return async () => { await f.rt.db.query(`drop trigger settlement_fault on pa24.${phase === 'outbox' ? 'outbox' : 'work_item'}`); await f.rt.db.query('drop function pa24.settlement_fault()'); };
  }
  async function restartCold(id) {
    await f.rt.stop(); f.agents.delete(id); f.rt = f.make(); await f.rt.start();
  }

  it.each(['before-update', 'outbox'])('%s fault automatically retries the same generation and releases both slots', async phase => {
    await setup(); const a = await delegate('a'), b = await delegate('b'), c = await delegate('c');
    const remove = await fault(phase); end(a); end(b);
    await vi.waitFor(async () => expect((await work(a)).progress).toContain('自动重试'));
    expect(await results(a)).toEqual([]); expect((await work(c)).status).toBe('queued');
    await remove();
    await vi.waitFor(async () => expect((await work(a)).status).toBe('completed'), { timeout: 5000 });
    await vi.waitFor(async () => expect((await work(b)).status).toBe('completed'), { timeout: 5000 });
    expect(await work(a)).toMatchObject({ recovery_gen: 0, result: 'original result' });
    expect((await work(c)).status).toBe('running'); expect(f.nativeInputs.size).toBe(3);
    expect(await results(a)).toHaveLength(1); expect(await results(b)).toHaveLength(1);
  });

  it('total ledger outage still checkpoints the Session before exit; cold restart never resends', async () => {
    await setup(); const id = await delegate();
    const down = vi.spyOn(f.rt.db, 'query').mockRejectedValue(new Error('all ledger reads/writes unavailable'));
    end(id);
    await vi.waitFor(() => expect(f.storedSessions.get(id)?.events.at(-1)?.type).toBe('turn/end'));
    await f.rt.stop(); down.mockRestore(); f.agents.delete(id); f.rt = f.make(); await f.rt.start();
    expect(await work(id)).toMatchObject({ status: 'completed', recovery_gen: 0, result: 'original result' });
    expect(f.nativeInputs.size).toBe(1); expect(await results(id)).toHaveLength(1);
  });

  it('committed transaction with lost acknowledgement is not delivered twice after restart', async () => {
    await setup(); const id = await delegate(); const transaction = f.rt.db.withTransaction.bind(f.rt.db);
    let lost = false;
    vi.spyOn(f.rt.db, 'withTransaction').mockImplementation(async fn => {
      const result = await transaction(fn);
      if (!lost && result?.id === id && result.status === 'completed') { lost = true; throw new Error('commit acknowledgement lost'); }
      return result;
    });
    end(id); await vi.waitFor(() => expect(lost).toBe(true));
    await restartCold(id);
    expect((await work(id)).recovery_gen).toBe(0); expect(await results(id)).toHaveLength(1); expect(f.nativeInputs.size).toBe(1);
  });

  it('lost commit acknowledgements still automatically fill the next free slot', async () => {
    await setup(); const a = await delegate('a'), b = await delegate('b'), c = await delegate('c');
    const transaction = f.rt.db.withTransaction.bind(f.rt.db), lost = new Set();
    vi.spyOn(f.rt.db, 'withTransaction').mockImplementation(async fn => {
      const result = await transaction(fn);
      if ([a, b].includes(result?.id) && result.status === 'completed' && !lost.has(result.id)) {
        lost.add(result.id); throw new Error('commit acknowledgement lost');
      }
      return result;
    });
    end(a); end(b); await vi.waitFor(() => expect(lost.size).toBe(2));
    // Capacity is claimed before the new input is durably prepared and sent.
    // Wait for native admission as well, rather than racing that SQL boundary.
    await vi.waitFor(async () => {
      expect((await work(c)).status).toBe('running'); expect(f.nativeInputs.size).toBe(3);
    }, { timeout: 3000 });
    expect(await results(a)).toHaveLength(1); expect(await results(b)).toHaveLength(1);
  });

  it('temporary cold-read failure retries evidence without resuming the Worker', async () => {
    await setup(); const id = await delegate(), session = end(id, { notify: false });
    await f.ctx.sessions.flush(session);
    const persistence = f.ctx.get('sessionPersistence');
    const open = vi.spyOn(persistence, 'open').mockRejectedValueOnce(new Error('history backend unavailable'));
    await restartCold(id); expect((await work(id)).status).toBe('running');
    await vi.waitFor(async () => expect((await work(id)).status).toBe('completed'), { timeout: 5000 });
    expect(f.nativeInputs.size).toBe(1); expect(open).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['SessionPersistenceNotFoundError', true],
    ['SessionPersistenceCorruptionError', undefined],
    ['SessionFormatUnsupportedError', undefined],
  ])('cold read %s distinguishes missing history from unreadable history and closes the handle', async (name, absent) => {
    await setup(); const id = await delegate(), item = await work(id);
    f.agents.delete(id);
    const close = vi.fn();
    const read = vi.fn().mockRejectedValue(Object.assign(new Error('history read failed'), { name }));
    const open = vi.spyOn(f.ctx.get('sessionPersistence'), 'open').mockResolvedValue({ read, close });
    const evidence = await new WorkCompletionHistory(f.ctx).read(item);
    expect(evidence.kind).toBe('unproven');
    expect(evidence.absent).toBe(absent);
    expect(open).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith(id, 'read');
    expect(read).toHaveBeenCalledWith(0);
    expect(close).toHaveBeenCalledOnce();
  });

  it('cold history ignores an inherited execution marker but detects conflicting IDs in its own events', async () => {
    await setup(); const id = await delegate(), item = await work(id);
    const native = f.nativeInputs.get('start-' + id);
    const session = end(id, { notify: false });
    f.agents.delete(id);
    const splice = { type: 'agent/inbox/spliced', data: { target: 'queue', start: 0, inserted: [{ ...native, id: 'other-id' }] } };
    const handle = { header: { ...session.header, id }, inheritedEventCount: 1,
      read: async () => ({ events: [splice, ...session.ownEvents()] }), close: vi.fn() };
    vi.spyOn(f.ctx.get('sessionPersistence'), 'open').mockResolvedValue(handle);
    const history = new WorkCompletionHistory(f.ctx);
    await expect(history.read(item)).resolves.toMatchObject({ kind: 'complete', output: 'original result' });
    handle.inheritedEventCount = 0;
    await expect(history.read(item)).resolves.toMatchObject({ kind: 'unproven', reason: expect.stringContaining('多个宿主输入') });
    expect(handle.close).toHaveBeenCalledTimes(2);
  });

  it('a start input the older host recorded as a user message still settles from persisted history', async () => {
    await setup({ startInputSource: 'user' }); const id = await delegate(), session = end(id, { notify: false });
    await f.ctx.sessions.flush(session);
    await restartCold(id);
    expect(await work(id)).toMatchObject({ status: 'completed', recovery_gen: 0, result: 'original result' });
    expect(f.nativeInputs.size).toBe(1); expect(await results(id)).toHaveLength(1);
  });

  it('a relayed start input from another session settles nothing until the parent is the sender', async () => {
    await setup(); const id = await delegate(), input = f.nativeInputs.get('start-' + id), sender = input.source.senderSessionId;
    expect(input.source).toMatchObject({ kind: 'agent-message', senderSessionId: f.parent.id });
    input.source = { ...input.source, senderSessionId: 'someone-else' };
    const session = end(id);
    expect(await new WorkCompletionHistory(f.ctx).read(await work(id))).toMatchObject({ kind: 'pending' });
    expect((await work(id)).status).toBe('running'); expect(await results(id)).toEqual([]);
    input.source = { ...input.source, senderSessionId: sender };
    f.rt.onSessionEvent(session, session.ownEvents().at(-1));
    await vi.waitFor(async () => expect((await work(id)).status).toBe('completed'), { timeout: 5000 });
    expect(await results(id)).toHaveLength(1);
  });

  it('a live Worker with a closed write handle settles from drained history without resend', async () => {
    await setup(); const id = await delegate(); const original = f.ctx.sessions.flush;
    const closed = vi.spyOn(f.ctx.sessions, 'flush').mockImplementation(async session => {
      if (session.id !== id) return original(session);
      const error = new Error(`session "${id}": flush on a closed handle`);
      error.name = 'SessionHandleClosedError'; throw error;
    });
    try {
      const session = end(id);
      await original(session);
      await expect(new WorkCompletionHistory(f.ctx).read(await work(id))).resolves.toMatchObject({ kind: 'complete', output: 'original result' });
      await vi.waitFor(async () => expect((await work(id)).status).toBe('completed'), { timeout: 5000 });
      expect(f.nativeInputs.size).toBe(1);
    } finally { closed.mockRestore(); }
  });

  it('a retired Worker completion still reaches durable completion handling', async () => {
    await setup(); const id = await delegate(), get = f.ctx.sessions.get.bind(f.ctx.sessions), flush = f.ctx.sessions.flush;
    const getMock = vi.spyOn(f.ctx.sessions, 'get').mockImplementation(sessionId => sessionId === id ? undefined : get(sessionId));
    const flushMock = vi.spyOn(f.ctx.sessions, 'flush').mockImplementation(async session => {
      if (session.id !== id) return flush(session);
      throw new Error(`session "${session.id}" is not live in this store`);
    });
    f.rt.skillRuns.host.live.set(id, f.agents.get(id));
    try {
      const session = end(id);
      await flush(session);
      await vi.waitFor(async () => expect((await work(id)).status).toBe('completed'), { timeout: 2000 });
      expect(f.nativeInputs.size).toBe(1);
    } finally { flushMock.mockRestore(); getMock.mockRestore(); }
  });

  it.each(['false', 'throw'])('flush %s does not authorize completion; a later successful checkpoint retries automatically', async mode => {
    await setup(); const id = await delegate(); const original = f.ctx.sessions.flush;
    const blocked = vi.spyOn(f.ctx.sessions, 'flush').mockImplementation(async session => {
      if (session.id !== id) return original(session);
      if (mode === 'throw') throw new Error('native checkpoint failed');
      return false;
    });
    end(id); await new Promise(resolve => setTimeout(resolve, 200));
    expect((await work(id)).status).toBe('running'); expect(await results(id)).toEqual([]);
    blocked.mockRestore();
    await vi.waitFor(async () => expect((await work(id)).status).toBe('completed'), { timeout: 5000 });
    expect(f.nativeInputs.size).toBe(1);
  });

  /** The ledger's record of one work's runs after its work was started again (#346): the run whose session could not
   *  be gone on with never began and says so; the other is the work's run now. */
  const startedAgain = async (id, before, lost) => {
    const again = await work(id);
    expect(again).toMatchObject({ status: 'running', recovery_gen: 1, child_session_id: expect.stringMatching(/^pa24-worker-session-/) });
    expect(again.child_session_id).not.toBe(id);
    expect(again.execution_id).not.toBe(before.execution_id);
    const runs = (await f.rt.db.query('select id, status, stop_reason from pa24.worker_run where work_item_id = $1', [id])).rows;
    expect(runs.find(row => row.id === before.active_worker_run_id)).toMatchObject({ status: 'rejected', stop_reason: 'abandoned' });
    expect(runs.find(row => row.id === again.active_worker_run_id)).toMatchObject({ status: 'running', stop_reason: null });
    // Nothing was asked of the old session. The new one is given the first input of its own execution.
    expect([...f.nativeInputs.keys()]).toEqual([`start-${id}`, `start-${again.child_session_id}`]);
    expect(await results(id)).toEqual([]);
    return again;
  };

  it('cold missing evidence is no fabricated result: the host kept no session of the run, and nothing of the run is on record — the work is started again on another session, and its result goes out once', async () => {
    await setup(); const id = await delegate(), before = await work(id);
    await f.ctx.sessions.flush(end(id, { notify: false }));
    f.storedSessions.delete(id);
    f.options.startAgainDelayMs = 0;
    await restartCold(id);

    const again = await startedAgain(id, before);
    end(again.child_session_id);
    await vi.waitFor(async () => expect((await work(id)).status).toBe('completed'), { timeout: 2000 });
    expect(await results(id)).toHaveLength(1);
    expect(f.nativeInputs.size).toBe(2);
  });

  it.each(['wrong-parent', 'wrong-workspace', 'foreign-ledger'])('cold %s evidence is explicit reconciliation, never a fabricated result or new input', async corruption => {
    await setup(); const id = await delegate(); const session = end(id, { notify: false });
    await f.ctx.sessions.flush(session);
    const stored = f.storedSessions.get(id);
    if (corruption === 'wrong-parent') stored.header.parentSession = 'other-parent';
    if (corruption === 'wrong-workspace') stored.header.cwd = '/other-workspace';
    if (corruption === 'foreign-ledger') {
      const item = await work(id);
      await f.rt.db.query('update pa24.work_item set execution_scope = $2 where id = $1', [id, JSON.stringify({ ...item.execution_scope, workspaceId: 'another-ledger' })]);
    }
    await restartCold(id);
    expect((await work(id)).status).toBe('needs_reconciliation');
    expect(await results(id)).toEqual([]); expect(f.nativeInputs.size).toBe(1);
  });

  it.each([['its first input back in the queue', {}], ['its first step cut off', { stepped: true }],
    ['a step cut off and already closed as interrupted', { stepped: true, reason: 'interrupted' }], ['a step cut off by a normal stop', { stepped: true, reason: 'aborted' }]])(
    'after a restart a Worker whose turn never ended goes on in its own session — %s: one control message naming the first input the host already holds, nothing of a first input again, and the work completes once',
    async (_name, shape) => {
      await setup(); const id = await delegate(), before = await work(id);
      await f.ctx.sessions.flush(await cutOff(id, shape));
      await restartCold(id);
      // Nothing is decided about the work: it waits as a live turn does, on the same run, and the host is asked to go
      // on with the first input it already holds.
      expect(await work(id)).toMatchObject({ status: 'running', recovery_gen: before.recovery_gen, execution_id: before.execution_id, active_worker_run_id: before.active_worker_run_id });
      const wake = f.nativeInputs.get('continue-0');
      expect(wake).toMatchObject({ content: [{ type: 'text', text: `[24PA recover input: start-${id}]` }], source: { kind: 'agent-message', senderSessionId: f.parent.id } });
      expect(await results(id)).toEqual([]);
      f.rt.onSessionEvent(woken(id, wake, shape), f.agents.get(id).session.ownEvents().at(-1));
      await vi.waitFor(async () => expect((await work(id)).status).toBe('completed'), { timeout: 5000 });
      expect(await work(id)).toMatchObject({ recovery_gen: before.recovery_gen, result: 'continued result' });
      expect(await results(id)).toHaveLength(1);
      // One first input in all: the wake opened a turn on it or on a note, not a new start.
      expect([...f.nativeInputs.keys()]).toEqual([`start-${id}`, 'continue-0']);
    });

  it.each([['its first input back in the queue', {}], ['its first step cut off', { stepped: true }],
    ['a step cut off and already closed as interrupted', { stepped: true, reason: 'interrupted' }], ['a step cut off by a normal stop', { stepped: true, reason: 'aborted' }]])(
    'after a restart the run is gone on with, and what the host writes next of the turn that was cut short reaches the plugin on its own: nothing is decided against the work while the turn the wake opens runs, and its end settles the work — %s',
    async (_name, shape) => {
      await setup(); const id = await delegate();
      await f.ctx.sessions.flush(await cutOff(id, shape));
      await restartCold(id);
      const wake = f.nativeInputs.get('continue-0');
      // The host restores the session for the wake, and tells of the turn it closes in doing so.
      const session = live(id, restored(id, shape));
      f.rt.onSessionEvent(session, session.ownEvents().at(-1));
      await polls();
      expect(await work(id)).toMatchObject({ status: 'running' });
      // The turn the wake opens runs for a while: the polls that pass in the meantime decide nothing.
      goneOn(session.ownEvents(), id, wake, shape);
      await polls();
      expect(await work(id)).toMatchObject({ status: 'running' });
      expect(await results(id)).toEqual([]);
      // Its end with the work done settles the item on it, once.
      finished(session.ownEvents(), { kind: 'completed' });
      f.rt.onSessionEvent(session, session.ownEvents().at(-1));
      await vi.waitFor(async () => expect((await work(id)).status).toBe('completed'), { timeout: 5000 });
      expect(await work(id)).toMatchObject({ result: 'continued result' });
      expect(await results(id)).toHaveLength(1);
      expect([...f.nativeInputs.keys()]).toEqual([`start-${id}`, 'continue-0']);
    });

  it.each([[CLOSINGS.user, 'Worker 回合未正常完成（aborted）'], [CLOSINGS.aborted, 'Worker 回合未正常完成（aborted）'],
    [{ kind: 'error', error: { message: 'provider failed' } }, 'provider failed']])(
    'the turn the wake opens ends %j while the plugin is running: the work is failed on that end, as a live turn\'s is — what the host wrote of the turn before it is history',
    async (reason, failure) => {
      await setup(); const id = await delegate(), shape = { stepped: true };
      await f.ctx.sessions.flush(await cutOff(id, shape));
      await restartCold(id);
      const wake = f.nativeInputs.get('continue-0'), session = live(id, goneOn(restored(id, shape), id, wake, shape));
      finished(session.ownEvents(), reason);
      f.rt.onSessionEvent(session, session.ownEvents().at(-1));
      await vi.waitFor(async () => expect((await work(id)).status).toBe('failed'), { timeout: 5000 });
      expect(await work(id)).toMatchObject({ result: `「work」未完成：${failure}` });
      // Told once, and asked for nothing more.
      expect(await results(id)).toHaveLength(1);
      expect(f.nativeInputs.size).toBe(2);
    });

  it('a stop again cuts off the turn the first wake opened: the work is not failed on it — the next start goes on with the run once more, and it completes then', async () => {
    await setup(); const id = await delegate(), stopped = { stepped: true, reason: 'aborted' }, open = { stepped: true };
    await f.ctx.sessions.flush(await cutOff(id, stopped));
    await restartCold(id);
    const first = f.nativeInputs.get('continue-0');
    // Stopped once more while the turn the wake opened ran. Nothing is decided while the plugin is stopping: what
    // is left is the abort in the host's store.
    await f.ctx.sessions.flush(live(id, finished(goneOn(restored(id, open), id, first, open), CLOSINGS.aborted)));
    await restartCold(id);
    // The run is asked to go on again, in the same session, and is waited for as before.
    expect(await work(id)).toMatchObject({ status: 'running' });
    const second = f.nativeInputs.get('continue-1');
    expect(second).toMatchObject({ content: [{ type: 'text', text: `[24PA recover input: start-${id}]` }], source: { kind: 'agent-message', senderSessionId: f.parent.id } });
    expect(await results(id)).toEqual([]);
    // The third turn does the work, on a note in the wake's place.
    const session = live(id, finished(goneOn([...f.storedSessions.get(id).events], id, second, open), { kind: 'completed' }));
    f.rt.onSessionEvent(session, session.ownEvents().at(-1));
    await vi.waitFor(async () => expect((await work(id)).status).toBe('completed'), { timeout: 5000 });
    expect(await work(id)).toMatchObject({ result: 'continued result' });
    expect(await results(id)).toHaveLength(1);
    expect(f.nativeInputs.size).toBe(3);
  });

  it('a turn aborted from the host before the restart is not gone on with: the work is failed on it, as before', async () => {
    await setup(); const id = await delegate();
    await f.ctx.sessions.flush(await cutOff(id, { stepped: true, reason: 'user' }));
    await restartCold(id);
    expect(await work(id)).toMatchObject({ status: 'failed', result: '「work」未完成：Worker 回合未正常完成（aborted）' });
    expect(f.nativeInputs.size).toBe(1);
  });

  it.each([['waits to be checked', {}], ['is failed as it was cut off', { stepped: true, reason: 'aborted' }]])(
    'a run the restart finds with an action whose result is not on record is not gone on with: it %s, as before', async (expected, shape) => {
      await setup(); const id = await delegate();
      await f.ctx.sessions.flush(await cutOff(id, shape));
      const { active_worker_run_id: run } = await work(id);
      await f.rt.db.query("insert into pa24.worker_run_call (id, run_id, tool, args, status) values ('call', $1, 'pa24_work', '{}', 'unknown')", [run]);
      await restartCold(id);
      expect((await work(id)).status).toBe(expected === 'waits to be checked' ? 'needs_reconciliation' : 'failed');
      expect(f.nativeInputs.size).toBe(1);
      if (expected === 'waits to be checked') expect(await results(id)).toEqual([]);
    });

  /** The record the Lead's session keeps of a Worker's session — what the host carries a message to it along — is
   *  gone, as a process lost before it was written leaves it. */
  const noRecordOf = id => f.catalogs.set(f.parent.id, (f.catalogs.get(f.parent.id) ?? []).filter(entry => entry.id !== id));

  it('a run whose session the session that asked for it no longer has on record cannot be gone on with — the host would refuse it: the session shows nothing of the run begun in it, so the work is started again on another session, and its result goes out once', async () => {
    await setup(); const id = await delegate(), before = await work(id);
    await f.ctx.sessions.flush(await cutOff(id));
    noRecordOf(id);
    f.options.startAgainDelayMs = 0;
    await restartCold(id);

    const again = await startedAgain(id, before);
    end(again.child_session_id);
    await vi.waitFor(async () => expect((await work(id)).status).toBe('completed'), { timeout: 2000 });
    expect(await results(id)).toHaveLength(1);
    expect(f.nativeInputs.size).toBe(2);
  });

  it('a run whose session the session that asked for it no longer has on record, and whose session shows a step begun: it may have done something — not gone on with and not started again, it waits to be checked', async () => {
    await setup(); const id = await delegate();
    await f.ctx.sessions.flush(await cutOff(id, { stepped: true }));
    noRecordOf(id);
    f.options.startAgainDelayMs = 0;
    await restartCold(id);
    expect((await work(id)).status).toBe('needs_reconciliation');
    expect(f.nativeInputs.size).toBe(1); expect(await results(id)).toEqual([]);
  });

  it('a turn cut off while the plugin is running is not gone on with by itself: the work waits to be checked', async () => {
    await setup(); const id = await delegate();
    // Nothing keeps the run from being gone on with but this: the restart is what asks for it.
    await f.rt.repos.workerRuns.inputReceipt((await work(id)).execution_id, 'received', f.nativeInputs.get('start-' + id).id);
    end(id, { reason: { kind: 'interrupted' } });
    await vi.waitFor(async () => expect((await work(id)).status).toBe('needs_reconciliation'), { timeout: 5000 });
    expect(f.nativeInputs.size).toBe(1); expect(await results(id)).toEqual([]);
  });

  it.each([{ kind: 'error', error: { message: 'provider failed' } }, { kind: 'max-tokens' }, { kind: 'completed' }])('failed/no-output turns release capacity once: %j', async reason => {
    await setup(); const id = await delegate(); const session = end(id, { reason, output: '' });
    await vi.waitFor(async () => expect((await work(id)).status).toBe('failed'));
    f.rt.onSessionEvent(session, session.ownEvents().at(-1));
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(await results(id)).toHaveLength(1); expect((await work(id)).recovery_gen).toBe(0);
  });

  it('stop defeats a queued settlement; continuation only accepts the new execution identity', async () => {
    await setup(); const id = await delegate(), remove = await fault('outbox'); end(id);
    await vi.waitFor(async () => expect((await work(id)).progress).toContain('自动重试'));
    await f.rt.workControls.tool({ action: 'stop', workId: id }, f.parent); await remove();
    await f.rt.workControls.tool({ action: 'continue', workId: id }, f.parent);
    const child = f.agents.get(id).session;
    f.rt.onSessionEvent(child, child.ownEvents().at(-1));
    await new Promise(resolve => setTimeout(resolve, 600));
    expect((await work(id)).status).toBe('running'); expect(await results(id)).toEqual([]);
    end(id, { turn: 2, input: f.nativeInputs.get('continue-0'), output: 'new generation result' });
    await vi.waitFor(async () => expect((await work(id)).status).toBe('completed'), { timeout: 3000 });
    expect(await work(id)).toMatchObject({ recovery_gen: 1, result: 'new generation result' }); expect(await results(id)).toHaveLength(1);
  });

  it('persistent SQL failure uses bounded retry and duplicate end events do not reset backoff', async () => {
    await setup(); const id = await delegate(), remove = await fault('outbox');
    const attempts = vi.spyOn(f.rt.repos.workItems, 'finishWithDelivery');
    const session = end(id);
    await vi.waitFor(() => expect(attempts).toHaveBeenCalledTimes(1));
    for (let i = 0; i < 30; i++) f.rt.onSessionEvent(session, session.ownEvents().at(-1));
    await new Promise(resolve => setTimeout(resolve, 950));
    expect(attempts.mock.calls.length).toBeLessThanOrEqual(3);
    expect((await work(id)).progress).toContain('自动重试');
    await remove(); await vi.waitFor(async () => expect((await work(id)).status).toBe('completed'), { timeout: 5000 });
    expect(f.nativeInputs.size).toBe(1); expect(await results(id)).toHaveLength(1);
  });

  it('workspace switch waits for an accepted checkpoint; stopped A cannot settle into B', async () => {
    await setup(); const id = await delegate(), entered = deferred(), release = deferred();
    const original = f.ctx.sessions.flush;
    vi.spyOn(f.ctx.sessions, 'flush').mockImplementationOnce(async session => { entered.resolve(); await release.promise; return original(session); });
    end(id); await entered.promise; await f.rt.workControls.tool({ action: 'stop', workId: id }, f.parent);
    const b = await f.workspace('b'); let switched = false;
    const switching = f.rt.bind(b).then(() => { switched = true; });
    await new Promise(resolve => setTimeout(resolve, 30)); expect(switched).toBe(false);
    release.resolve(); await switching;
    expect(await f.rt.repos.workItems.list()).toEqual([]); expect(await f.rt.repos.outbox.recent()).toEqual([]);
  });
});

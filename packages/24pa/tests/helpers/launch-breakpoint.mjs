// Installed only in the isolated Loader profile of the launch-recovery e2e (#351). It has two jobs, and the
// plugin's own recovery reads neither: it is the test's own record of every start the plugin asked the host
// for — those the host refused included — of what the host took, of what was sent on to a run's session, of
// the plugin's two steps of a start and of what the channel was asked to deliver; and it is where the process
// is lost, at a named point, the way a crash loses it. A record is appended synchronously before the line that
// follows it runs, so it outlives the exit that comes next. The external writes are the stub platform's own
// record, made by other processes.
// What it wraps is the host's own public services, and what it hears of the plugin is what the plugin tells the
// host's event bus as it goes: nothing of the plugin's inside is reached for.
import { appendFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export const name = 'pa24-test-launch-breakpoint';
export const inject = ['pa24', 'subagents', 'sessions'];

export function apply(ctx) {
  const log = process.env.PA24_TEST_LAUNCH_LOG, breakpoint = process.env.PA24_TEST_BREAKPOINT ?? '';
  if (!log) throw new Error('The launch breakpoint observer needs a record file of its own.');
  const boot = randomUUID();
  const record = entry => appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), boot, ...entry }) + '\n');
  /** The process is lost here, as a crash loses it: no line after this one runs, and nothing is flushed. */
  const lose = (point, detail) => { record({ type: 'lost', point, ...detail }); process.kill(process.pid, 'SIGKILL'); };
  /** What a text block is, as far as the record needs: how it opens, and the run's own marker where it carries one. */
  const block = text => ({ opens: text.slice(0, 60), marker: /^\[24PA (?:execution|skill run|recover input): [^\]]+\]$/.exec(text)?.[0] ?? null });
  const texts = content => (content ?? []).filter(part => part.type === 'text').map(part => block(String(part.text ?? '')));
  record({ type: 'boot', point: breakpoint });

  // ---- the host's start and what is sent on to a run's session ------------------------------------------
  const subagents = ctx.subagents, start = subagents.startActivation.bind(subagents), send = subagents.sendMessage.bind(subagents);
  subagents.startActivation = async spec => {
    record({ type: 'start-call', child: spec.childId, parent: spec.parent?.id });
    let answer;
    try { answer = await start(spec); }
    catch (error) { record({ type: 'start-refused', child: spec.childId, error: String(error?.message ?? error) }); throw error; }
    record({ type: 'start-returned', child: spec.childId, messageId: answer?.messageId ?? null });
    if (breakpoint === 'B1') lose('B1', { child: spec.childId });
    if (breakpoint === 'B2' || breakpoint === 'B3') {
      // The input the host took is in its session now; the writer is asked to confirm it in the store, as the
      // host does once a step is over, before the process is lost.
      const session = ctx.sessions.get(spec.childId);
      const flushed = session ? await ctx.sessions.flush(session) : false;
      record({ type: 'flush', child: spec.childId, flushed });
      if (breakpoint === 'B3') {
        // … and so is what the session that asked for the run keeps of its children.
        const flushedParent = spec.parent?.session ? await ctx.sessions.flush(spec.parent.session) : false;
        record({ type: 'flush', child: spec.parent?.id, flushed: flushedParent });
      }
      lose(breakpoint, { child: spec.childId });
    }
    return answer;
  };
  subagents.sendMessage = async (parent, childId, content, options) => {
    record({ type: 'send', child: childId, blocks: texts(content) });
    return send(parent, childId, content, options);
  };

  // ---- the plugin's own two steps of a start: capacity, then the submit -----------------------------------
  // The plugin tells the host as each step begins, before anything of it is done: there the process is lost
  // for the points A1 and A2. Whoever claims the capacity — the acceptance's own start or the dispatcher's
  // poll — is heard the same.
  ctx.on('pa24/start', event => {
    if (event.step === 'capacity') {
      record({ type: 'capacity-call', work: event.workItemId });
      if (breakpoint === 'A1') lose('A1', { work: event.workItemId });
    } else {
      record({ type: 'submit-call', id: event.launchId });
      if (breakpoint === 'A2') lose('A2', { id: event.launchId });
    }
  });

  // ---- what the channel is asked to deliver ---------------------------------------------------------------
  // Told by the plugin as it asks the channel for an outbox row, and again as the channel takes it. A row is
  // named by its delivery key.
  const method = row => (row.kind === 'card' ? 'sendCard' : 'sendText');
  ctx.on('pa24/delivery', ({ phase, row, messageId }) => {
    if (row.kind === 'audio') return;
    if (phase === 'asked') record({ type: 'channel-call', method: method(row), key: row.dedup_key, ...(row.kind === 'card' ? {} : { opens: String(row.content?.text ?? '').slice(0, 60) }) });
    else record({ type: 'channel-accepted', method: method(row), key: row.dedup_key, messageId: messageId ?? null });
  });
}

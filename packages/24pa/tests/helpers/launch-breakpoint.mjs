// Installed only in the isolated Loader profile of the launch-recovery e2e (#351). It has two jobs, and the
// plugin's own recovery reads neither: it is the test's own record of every start the plugin asked the host
// for — those the host refused included — of what the host took, of what was sent on to a run's session and of
// what the channel was asked to deliver; and it is where the process is lost, at a named point, the way a
// crash loses it. A record is appended synchronously before the line that follows it runs, so it outlives the
// exit that comes next. The external writes are the stub platform's own record, made by other processes.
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
  // The plugin's run admission is reached through the runtime; its two entry points are wrapped where they are
  // first handed out, so that the record is made before either step begins.
  const runtime = ctx.get('pa24'), admissionFor = runtime.admissionFor.bind(runtime), wrapped = new Set();
  runtime.admissionFor = () => {
    const admission = admissionFor();
    if (admission && !wrapped.has(admission)) {
      wrapped.add(admission);
      const capacity = admission.start.bind(admission), submit = admission.launch.bind(admission);
      admission.start = async workItemId => {
        record({ type: 'capacity-call', work: workItemId });
        if (breakpoint === 'A1') lose('A1', { work: workItemId });
        return capacity(workItemId);
      };
      admission.launch = async id => {
        record({ type: 'submit-call', id });
        if (breakpoint === 'A2') lose('A2', { id });
        return submit(id);
      };
    }
    return admission;
  };

  // ---- what the channel is asked to deliver ---------------------------------------------------------------
  const prepare = runtime.prepareTransport.bind(runtime), channels = new Set();
  runtime.prepareTransport = async (...args) => {
    const prepared = await prepare(...args);
    const transport = prepared?.transport;
    if (transport && !channels.has(transport)) {
      channels.add(transport);
      for (const method of ['sendText', 'sendCard']) {
        const deliver = transport[method].bind(transport);
        transport[method] = async (...call) => {
          record({ type: 'channel-call', method, key: call[2], ...(method === 'sendText' ? { opens: String(call[1]).slice(0, 60) } : {}) });
          const answer = await deliver(...call);
          record({ type: 'channel-accepted', method, key: call[2], messageId: answer?.messageId ?? null });
          return answer;
        };
      }
    }
    return prepared;
  };
}

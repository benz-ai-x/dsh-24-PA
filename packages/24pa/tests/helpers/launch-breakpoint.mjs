// Isolated Loader profiles only (#351, #395). Record starts and deliveries independently of the
// product ledger. The observer can kill the process at a start breakpoint or make the fake Feishu
// transport refuse a specific result. The plugin never reads this log.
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
  // #395. The failure lasts for this boot only. Reject at the fake transport, leaving the outbox
  // in charge of its own retry schedule, failure count and final disposition.
  const refuseText = process.env.PA24_TEST_FEISHU_REFUSE_TEXT;
  ctx.on('pa24/delivery', ({ phase, row, messageId }) => {
    if (row.kind === 'audio') return;
    if (refuseText && phase === 'asked' && row.channel === 'feishu' && row.kind === 'text'
      && row.dedup_key.startsWith('workitem:') && row.content?.text?.includes(refuseText)) {
      const transport = ctx.pa24.getTransport();
      if (transport?.name !== 'fake') throw new Error('Expected the isolated fake Feishu transport.');
      const send = transport.sendText;
      transport.sendText = async (target, text, uuid) => {
        transport.sendText = send;
        if (target !== row.target || text !== row.content.text) return send.call(transport, target, text, uuid);
        record({ type: 'channel-rejected', key: row.dedup_key, target, uuid });
        throw Object.assign(new Error('飞书替身明确拒绝发送此通知'), { outcome: 'failed' });
      };
    }
    if (phase === 'asked') record({ type: 'channel-call', method: method(row), key: row.dedup_key, ...(row.kind === 'card' ? {} : { opens: String(row.content?.text ?? '').slice(0, 60) }) });
    else record({ type: 'channel-accepted', method: method(row), key: row.dedup_key, messageId: messageId ?? null });
  });
}

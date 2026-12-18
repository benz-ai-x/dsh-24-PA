import { Context } from '@deepseek-ai/cordis';
import { SessionId, SessionSeq, buildSessionHeader } from '@deepseek-ai/dsh-session';
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted';
import SessionStore from '@deepseek-ai/dsh-session-store';
import { expect, it, vi } from 'vitest';
import { canceledInputIds, inputEvidence } from '../../lib/host-turn.js';

function speak(session, turn, id, reason = { kind: 'completed' }) {
  session.append('turn/start', { turn });
  session.append('step/start', { turn, step: 1 });
  session.append('user/message', { id, role: 'user', content: [{ type: 'text', text: id }], source: { kind: 'user' } }, { surfaceOp: 'append' });
  session.append('step/end', { turn, step: 1 });
  session.append('turn/end', { turn, reason });
}

it('native Session snapshots are read once for cancellation, and forked budget evidence excludes the inherited parent', async () => {
  const ctx = new Context();
  let data, childData, detachParent, detachChild;
  try {
    await ctx.plugin(SessionStore);
    await ctx.plugin(PersistedSessionDataService);
    data = await ctx.sessionData.create(buildSessionHeader(SessionId('pa24-budget-parent')));
    const parent = ctx.sessions.prepare(data, { mode: 'create' });
    detachParent = ctx.sessions.enter(parent);
    ctx.sessions.announce(parent);
    speak(parent, 1, 'parent');
    childData = await data.fork(SessionId('pa24-budget-child'), { at: SessionSeq(parent.seq - 1) });
    const child = ctx.sessions.prepare(childData, { mode: 'create' });
    detachChild = ctx.sessions.enter(child);
    ctx.sessions.announce(child);
    const ids = Array.from({ length: 100 }, (_, index) => `child-${index + 1}`);
    ids.forEach((id, index) => speak(child, index + 2, id));
    speak(child, 102, 'abort', { kind: 'aborted', reason: { kind: 'user' } });

    const own = vi.spyOn(child, 'ownEvents');
    expect(canceledInputIds(child)).toEqual(new Set(['abort']));
    expect(own).toHaveBeenCalledTimes(1);
    const snapshot = child.ownEvents();
    speak(child, 103, 'later');
    expect(inputEvidence(snapshot)).toEqual({ canceled: new Set(['abort']), taken: new Set([...ids, 'abort']) });
    expect(inputEvidence(child.ownEvents()).taken.size).toBe(102);
    expect(inputEvidence(parent.ownEvents()).taken).toEqual(new Set(['parent']));
  } finally {
    detachChild?.();
    detachParent?.();
    await childData?.close();
    await data?.close();
    await ctx.fiber.dispose();
  }
});

it('replaying an atomic inbox replacement does not count its removed input as adopted or canceled', () => {
  const older = { id: 'older' }, replacement = { id: 'replacement' };
  const events = [
    { type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, inserted: [older] } },
    { type: 'turn/start', data: { turn: 2 } },
    { type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, removedCount: 1, inserted: [replacement] } },
    { type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, removedCount: 1 } },
    { type: 'user/message', data: replacement },
    { type: 'step/start', data: { turn: 2, step: 1 } },
    { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } },
  ];
  expect(inputEvidence(events)).toEqual({ canceled: new Set(), taken: new Set(['replacement']) });
});

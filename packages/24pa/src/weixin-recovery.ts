import type { DshContext } from './host.js';
import type { InboxLifecycle } from './inbox-lifecycle.js';
import type { Repos } from './repo/index.js';
import type { InboxRow } from './repo/inbox.js';
import type { TriggerEventRow } from './repo/trigger-event.js';
import { matchesWeixinInput, weixinIdentity } from './repo/weixin.js';
import { weixinRequest, type RoutingEntry } from './routing-entry.js';
import type { WeixinAccess } from './weixin-access.js';
import { inspectWeixinInput, readWeixinSession } from './weixin-session.js';

interface Recovery {
  repos: Repos;
  routing: RoutingEntry | null;
  host: DshContext;
  workspaceId: string | null;
  cwd: string;
  inbox: InboxLifecycle;
  weixin: Pick<WeixinAccess, 'enqueue'>;
}

/** Reconcile an admitted Lead input under its session gate, including after a
 * workspace has left the pilot. A closed acceptance receipt is already durable.
 * An open one may still be gaining members, so wait for the original turn.
 * A finished turn need not have a usable answer to release the next input. */
export async function recoverWeixinReply(context: Recovery, row: InboxRow, trigger: TriggerEventRow) {
  const canAdvance = await reconcileTurn(context, row, trigger);
  if (canAdvance) await context.routing?.arrangeNext([trigger.route_key]);
  return canAdvance;
}

async function reconcileTurn({ repos, host, workspaceId, cwd, inbox, weixin }: Recovery,
  row: InboxRow, trigger: TriggerEventRow): Promise<boolean> {
  const requestId = row.request_id, sessionId = row.target_session;
  if (row.status !== 'admitted' || !sessionId || !requestId || !row.binding_generation) return false;
  const binding = await repos.weixin.get(row.binding_generation), identity = weixinIdentity(binding);
  if (binding.workspace_id !== workspaceId || identity.sessionId !== sessionId ||
      !matchesWeixinInput(workspaceId, identity, trigger, row) || await repos.weixin.inputClosed(row.event_id)) return false;
  const request = await weixinRequest(repos, row, trigger);
  if (!request) return false;
  const { receipt, last } = request;
  let reply = receipt?.text ? { key: receipt.outbox_key, text: receipt.text } : null;
  let failure: string | undefined;
  // A closed acceptance is durable even if the session is gone. If
  // history exists, always compare the consumed turn, including after expiry.
  const history = await readWeixinSession(host, sessionId).catch(error => {
    if (reply && last.status === 'closed' && error?.name === 'SessionPersistenceNotFoundError') return null;
    throw error;
  });
  if (history) {
    if (history.id !== sessionId || history.header.cwd !== cwd || history.header.parentSession) return false;
    const evidence = inspectWeixinInput(history, requestId);
    if (await request.conflicts('turn' in evidence ? evidence.turn : undefined)) return true;
    if (evidence.state === 'canceled') {
      if (!reply) failure = evidence.text;
    } else if (evidence.state === 'complete') {
      reply ??= { key: `reply:${row.event_id}:${evidence.turn}`, text: evidence.text };
    } else if (!reply || last.status === 'active' && evidence.turn === undefined) {
      const finished = evidence.turn !== undefined;
      if (finished && last.status === 'active') await repos.routingEvals.close(last.id, 'interrupted');
      if ((finished || last.status === 'closed') && row.error !== evidence.reason) {
        await repos.inbox.mark(row.event_id, { status: 'admitted', error: evidence.reason }, { sessionId, requestId });
      }
      return finished;
    }
    if (last.status === 'active') await repos.routingEvals.close(last.id, failure ? 'interrupted' : 'answered');
  }
  inbox.restore(row);
  await inbox.complete(sessionId, new Set([requestId]), async inboxEventId => {
    if (reply) await weixin.enqueue(reply.key, identity, { inboxEventId }, reply.text);
  }, failure);
  return (await repos.inbox.get(row.event_id))?.status !== 'admitted';
}

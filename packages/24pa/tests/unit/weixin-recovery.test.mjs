import { expect, it, vi } from 'vitest';
import { PaRuntime } from '../../lib/runtime.js';
import { inspectWeixinInput, readWeixinSession } from '../../lib/weixin-session.js';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { weixinIdentity } from '../../lib/repo/weixin.js';
import { InboxLifecycle } from '../../lib/inbox-lifecycle.js';
import { LEDGER } from '../helpers/superagent-dispatch.mjs';
const identity = { accountId: 'bot', ownerId: 'owner', generation: 'generation-b', sessionId: 'wx-session' };
const input = { id: 'native-input-b', source: { kind: 'user', rpcId: 'rpc-b' }, content: [{ type: 'text', text: '明确继续原事项' }] };
const events = [{ type: 'turn/start', data: { turn: 2 } }, { type: 'user/message', data: input }];
for (const [scenario, adopted, status, outbox, generation, expected] of [
  ['本次输入已完成并有原投递记录', 'adopted', 'completed', 'original-result', identity.generation, true],
  ['尚未采用的补充', 'received', 'completed', 'original-result', identity.generation, false],
  ['旧代次不能证明本次完成', 'adopted', 'completed', 'original-result', 'old-generation', false],
  ['运行尚未结束', 'adopted', 'running', null, identity.generation, false],
  ['缺少原结果投递记录', 'adopted', 'completed', null, identity.generation, false],
]) it(`冷恢复：${scenario}，不重新提交或投递`, async () => {
  const complete = vi.fn(), enqueue = vi.fn(), close = vi.fn(), mark = vi.fn();
  const row = { source: 'weixin', status: 'admitted', event_id: 'input-b', request_id: 'rpc-b', target_session: identity.sessionId, binding_generation: identity.generation, payload: identity };
  const runtime = { workspace: { statePath: '/workspace' }, backupWorkspaceId: 'workspace-id', gate: (_key, work) => work(),
    ctx: { sessions: { get: () => null }, get: () => ({ open: async () => ({ header: { id: identity.sessionId, cwd: '/workspace' }, inheritedEventCount: 0, read: async () => ({ events }), close }) }) },
    inboxLifecycle: { restore: () => {}, complete }, weixin: { enqueue },
    repos: { triggerEvents: { byOrigin: async () => null }, inbox: { listAdmitted: async () => [row], get: async () => row, mark },
      weixin: { get: async () => ({ workspace_id: 'workspace-id', account_id: identity.accountId, owner_id: identity.ownerId, session_id: identity.sessionId, generation: identity.generation }) },
      workerRuns: { ownerInputResults: async () => [{ adopted, status, outbox_key: outbox, scope: { workspaceId: 'workspace-id', parentSessionId: 'original-local-entry', ownerInput: { kind: 'weixin', sourceId: 'input-b', remoteIdentity: { ...identity, generation } } } }] } } };
  await PaRuntime.prototype.reconcileWeixinInputs.call(runtime);
  expect(complete).toHaveBeenCalledTimes(expected ? 1 : 0); expect(enqueue).not.toHaveBeenCalled(); expect(close).toHaveBeenCalledOnce();
  if (!expected) expect(mark).toHaveBeenCalledWith('input-b', expect.objectContaining({ status: 'admitted' }));
});
it('原输入还在持久队列时只报告等待；flush 未确认不能使用内存完成证据', async () => {
  const session = { id: 'wx-session', header: { cwd: '/workspace' }, ownEvents: () => [{ type: 'agent/inbox/spliced', data: { target: 'queue', start: 0, removedCount: 0, inserted: [input] } }] };
  expect(inspectWeixinInput(session, 'rpc-b').state).toBe('queued');
  await expect(readWeixinSession({ sessions: { get: () => session, flush: async () => false } }, session.id)).rejects.toThrow('持久化');
});
it('WX-05 同回合采用多条微信原文，逐条保留 Inbox 与宿主消息关联', async () => {
  const binding = { generation: identity.generation, account_id: identity.accountId, owner_id: identity.ownerId, session_id: identity.sessionId };
  const rows = ['a', 'b'].map(suffix => ({ event_id: `input-${suffix}`, source: 'weixin', status: 'admitted', binding_generation: identity.generation,
    payload: { ...identity, nativeId: suffix === 'a' ? '101' : '102', text: `本人原文-${suffix}` } }));
  const runtime = { weixin: { remote: () => true, assertActive: async () => binding },
    repos: { inbox: { forRequest: async id => rows.find(row => id === `rpc-${row.event_id}`) } },
    ctx: { sessions: { flush: async () => true } }, planConversationAuthority: () => 'current-owner' };
  const agent = { id: identity.sessionId, session: { id: identity.sessionId, ownEvents: () => [
    { type: 'turn/start', data: { turn: 1 } }, ...rows.map(row => ({ type: 'user/message', data: { id: `native-${row.event_id}`,
      source: { kind: 'user', rpcId: `rpc-${row.event_id}` }, content: [{ type: 'text', text: '宿主展示文字' }] } })),
  ] } };
  const captured = await PaRuntime.prototype.captureOwnerInput.call(runtime, agent);
  expect(captured.messages.map(message => message.text)).toEqual(['本人原文-a', '本人原文-b']);
  expect(captured.inboxInputs).toEqual({ 'input-a': 'native-input-a', 'input-b': 'native-input-b' });
  expect(captured.sourceId).toBe('input-b'); // Keep old readers compatible; recovery must use every association.
});

it.each([
  ['已答复', 'closed', 'answered', false, identity.sessionId, true],
  ['消费后中断', 'closed', 'interrupted', false, identity.sessionId, true],
  ['评估尚未结束', 'active', null, false, identity.sessionId, false],
  ['已生成单独回执', 'closed', 'answered', true, identity.sessionId, false],
  ['补充在子会话', 'closed', 'answered', false, 'worker-id', false],
])('微信试点冷恢复只补原回合普通答复 %s', async (_, status, reason, receipt, target, expected) => {
  const row = { source: 'weixin', event_id: 'input-b', status: 'admitted', request_id: 'weixin:input-b',
    target_session: target, binding_generation: identity.generation, payload: identity };
  const trigger = { id: 'linked', session_id: identity.sessionId };
  const notifyEntry = vi.fn();
  const history = [events[0], { type: 'user/message', data: { ...input, source: { kind: 'user', rpcId: row.request_id } } },
    { type: 'assistant/message', data: { turn: 2, message: { content: [{ type: 'text', text: '原答复' }] } } },
    { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } }];
  const runtime = { workspace: { statePath: '/workspace' }, backupWorkspaceId: 'workspace-id', gate: (_key, work) => work(), notifyEntry,
    ctx: { sessions: { get: () => ({ id: identity.sessionId, header: { cwd: '/workspace' }, ownEvents: () => history }), flush: async () => true } },
    inboxLifecycle: { restore: () => {}, complete: async (_session, _requests, submit) => submit(row.event_id) },
    repos: { inbox: { listAdmitted: async () => [row], get: async () => row, mark: vi.fn() },
      triggerEvents: { byOrigin: async () => trigger }, routingEvals: { forTrigger: async () => [{ id: 'eval', seq: 1, status, reason }] },
      routingReceipts: { forEvaluation: async () => receipt ? { text: '接纳回执' } : null },
      weixin: { get: async () => ({ workspace_id: 'workspace-id', account_id: identity.accountId, owner_id: identity.ownerId,
        session_id: identity.sessionId, generation: identity.generation }) } } };
  await PaRuntime.prototype.reconcileWeixinInputs.call(runtime);
  expect(notifyEntry.mock.calls).toEqual(expected ? [['reply:input-b:2', '原答复', trigger]] : []);
  expect(runtime.repos.inbox.mark).not.toHaveBeenCalled();
});

it.each([false, true])('微信补充已采用后中断，仅凭原运行及投递补账一次，含澄清选择=%s', async choice => {
  const db = new SqliteDb(':memory:');
  try {
    await db.migrate(LEDGER);
    const repos = createRepos(db), { workspaceId } = LEDGER;
    const registration = await repos.weixin.register(workspaceId, 'bot', 'owner');
    await repos.weixin.sessionReady(registration.generation);
    const binding = await repos.weixin.activate(registration.generation, null), target = weixinIdentity(binding);
    const receive = async (nativeId, text) => {
      const { inserted: [originEventId] } = await repos.weixin.receive(await repos.weixin.active(workspaceId), nativeId,
        [{ ...target, nativeId, text, replyTo: '100', rejection: null }]);
      return (await repos.triggerEvents.register({ sessionId: target.sessionId, text, replyTarget: target, originMessageId: nativeId,
        source: { kind: 'weixin', account: 'bot', owner: 'owner', generation: target.generation, originEventId } }, db)).trigger;
    };
    const original = await receive('101', '说下进展'), admission = choice ? await receive('102', '第一项') : original;
    const eventId = admission.origin_event_id;
    if (choice) await repos.inbox.mark(original.origin_event_id, { status: 'delivered' });
    await repos.inbox.mark(eventId, { status: 'admitted', requestId: 'native', targetSession: 'child' });
    await repos.routingDecisions.record({ id: 'attach', trigger_id: original.id, kind: 'attach', decision_item_id: 'item',
      work_item_id: 'work', policy_version: 'test', reason_code: choice ? 'owner_answer' : 'quoted_result' }, db);
    await repos.triggerDispositions.record({ id: 'selected', trigger_id: admission.id, kind: 'decision',
      decision_item_id: 'item', decision_id: 'attach', work_item_id: 'work' }, db);
    await db.query("insert into pa24.work_item (id,title,role,instruction,origin,parent_session_id,delivery,status) values ('work','原交办','memo','核对','weixin',$1,'weixin','completed')", [target.sessionId]);
    await db.query("insert into pa24.worker_run (id,work_item_id,session_id,source,status,instruction,snapshot,outbox_key) values ('run','work','child','continuation','completed','核对','{}','result')");
    const scope = { workspaceId, parentSessionId: target.sessionId, childSessionId: 'child', input: 'followup',
      ownerInput: { kind: 'weixin', sourceId: original.origin_event_id, remoteIdentity: target } };
    await db.query("insert into pa24.worker_run_input (execution_id,run_id,scope,instruction,status,native_message_id) values ('exec','run',$1,'核对','adopted','native')", [scope]);
    const runtime = { backupWorkspaceId: workspaceId, workspace: { statePath: LEDGER.workspacePath }, repos, gate: (_key, work) => work(),
      inboxLifecycle: new InboxLifecycle({ repo: () => repos.inbox }) };
    const reconcile = async () => {
      await PaRuntime.prototype.reconcileWeixinInputs.call(runtime);
      return (await repos.inbox.get(eventId)).status;
    };
    expect(await reconcile()).toBe('admitted');
    await repos.outbox.enqueue({ dedupKey: 'result', channel: 'weixin', target: 'owner', kind: 'text', deliveryTarget: target,
      content: { text: '进展' }, association: { workerRunId: 'run', workItemId: 'work', inboxEventId: original.origin_event_id } });
    await repos.inbox.mark(eventId, { status: 'admitted', requestId: 'other' });
    expect(await reconcile()).toBe('admitted');
    await repos.inbox.mark(eventId, { status: 'admitted', requestId: choice ? 'native' : 'followup:' + eventId });
    expect(await reconcile()).toBe('delivered');
    expect(await reconcile()).toBe('delivered');
    expect((await db.query('select dedup_key, status from pa24.outbox')).rows).toEqual([{ dedup_key: 'result', status: 'pending' }]);
  } finally { await db.close(); }
});

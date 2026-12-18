import { outboxForWeixinInput } from '../helpers/historical-ledger.mjs';
import { expect, it, vi } from 'vitest';
import { PaRuntime } from '../../lib/runtime.js';
import { WeixinEntry } from '../../lib/weixin-entry.js';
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
  const entry = new WeixinEntry({ context: () => ({ repos: runtime.repos, workspace: runtime.workspace, workspaceId: runtime.backupWorkspaceId }),
    gate: runtime.gate, host: () => runtime.ctx, access: () => runtime.weixin, inbox: runtime.inboxLifecycle });
  await entry.reconcile();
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
  runtime.weixinEntry = new WeixinEntry({ access: () => runtime.weixin, context: () => ({ repos: runtime.repos }), host: () => runtime.ctx });
  const agent = { id: identity.sessionId, session: { id: identity.sessionId, ownEvents: () => [
    { type: 'turn/start', data: { turn: 1 } }, ...rows.map(row => ({ type: 'user/message', data: { id: `native-${row.event_id}`,
      source: { kind: 'user', rpcId: `rpc-${row.event_id}` }, content: [{ type: 'text', text: '宿主展示文字' }] } })),
  ] } };
  const captured = await PaRuntime.prototype.captureOwnerInput.call(runtime, agent);
  expect(captured.messages.map(message => message.text)).toEqual(['本人原文-a', '本人原文-b']);
  expect(captured.inboxInputs).toEqual({ 'input-a': 'native-input-a', 'input-b': 'native-input-b' });
  expect(captured.sourceId).toBe('input-b'); // Keep old readers compatible; recovery must use every association.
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
    const entry = new WeixinEntry({ context: () => ({ workspaceId, workspace: { statePath: LEDGER.workspacePath }, repos }),
      gate: (_key, work) => work(), inbox: new InboxLifecycle({ repo: () => repos.inbox }) });
    const reconcile = async () => {
      await entry.reconcile();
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

it.each(['idle', 'missing', 'unrecorded', 'running', 'queued', 'cold-queue', 'other-parent', 'other-workspace', 'other-generation', 'unrelated-missing'])(
  '电脑端按微信补充实际接纳的子会话核对关闭：%s', async scenario => {
    const { fixture } = await import('../helpers/runtime.mjs');
    const f = await fixture();
    try {
      const { rt, ctx, storedSessions } = f;
      const cwd = await f.workspace('workspace');
      await rt.bind(cwd); await rt.openLocalSession();
      const { repos, db, backupWorkspaceId } = rt;
      const registration = await repos.weixin.register(backupWorkspaceId, 'bot', 'owner');
      const binding = await repos.weixin.activate(registration.generation, null), target = weixinIdentity(binding);
      const text = '说下进展', child = 'worker-child', nativeId = '101';
      const { inserted: [eventId] } = await repos.weixin.receive(binding, 'cursor', [{ ...target, nativeId, text, replyTo: '100', rejection: null }]);
      const { trigger } = await repos.triggerEvents.register({ sessionId: target.sessionId, text, replyTarget: target, originMessageId: nativeId,
        source: { kind: 'weixin', account: 'bot', owner: 'owner', generation: target.generation, originEventId: eventId } }, db);
      await repos.workItems.insert({ id: 'work', title: '原交办', role: 'memo', instruction: '查进展', origin: 'weixin', status: 'failed',
        child_session_id: child, parent_session_id: target.sessionId, delivery: 'weixin',
        delivery_target: scenario === 'other-generation' ? { ...target, generation: 'other' } : target });
      await repos.routingDecisions.record({ id: 'attach', trigger_id: trigger.id, kind: 'attach', decision_item_id: 'item',
        work_item_id: 'work', policy_version: 'test', reason_code: 'quoted_result' }, db);
      await repos.triggerDispositions.record({ id: 'selected', trigger_id: trigger.id, kind: 'decision', decision_item_id: 'item',
        decision_id: 'attach', work_item_id: scenario === 'unrelated-missing' ? 'other' : 'work' }, db);
      if (scenario === 'unrecorded') await db.query(`create trigger no_native before update on pa24_inbox
        when new.request_id = 'native' begin select raise(abort, 'TRANSIENT_WRITE'); end`);
      await rt.inboxLifecycle.admit(child, eventId, 'followup:' + eventId, async () => 'native');
      if (scenario === 'unrecorded') {
        await db.query('drop trigger no_native');
        expect((await repos.inbox.get(eventId)).request_id).toBe('followup:' + eventId);
      }
      await repos.weixin.change(target.generation, binding.version, 'disable', (await repos.weixin.impact(target.generation)).fingerprint);
      if (!scenario.endsWith('missing')) storedSessions.set(child, {
        header: { id: child, origin: 'subagent', cwd: scenario === 'other-workspace' ? '/other' : cwd,
          parentSession: { id: scenario === 'other-parent' ? 'other' : target.sessionId } },
        events: scenario === 'cold-queue' ? [{ type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0,
          inserted: [{ id: 'native', source: { kind: 'agent-message', senderSessionId: target.sessionId } }] } }] : [],
      });
      ctx.sessionController.state = vi.fn(async ({ sessionId }, signal) => {
        expect(sessionId).toBe(child); signal.throwIfAborted();
        return { running: scenario === 'running', queue: scenario === 'queued' ? [{ id: 'native' }] : null };
      });
      const request = { workspaceBinding: rt.workspaceBinding, generation: target.generation, eventId, requestId: 'manual-review-12345',
        confirm: true, evidence: '已人工核对原交办，关闭补充，不重新执行。' };
      const close = () => rt.weixinEntry.panel(request, 'input-close');
      const allowed = ['idle', 'missing', 'unrecorded'].includes(scenario);
      if (allowed) {
        await close(); await close();
      } else await expect(close()).rejects.toThrow(/仍在运行或排队|归属/);
      if (scenario.endsWith('missing')) expect(ctx.sessionController.state).not.toHaveBeenCalled();
      expect((await repos.inbox.get(eventId)).status).toBe(allowed ? 'rejected' : 'admitted');
      expect((await db.query('select event_id, request_id from pa24.weixin_input_review')).rows)
        .toEqual(allowed ? [{ event_id: eventId, request_id: request.requestId }] : []);
      expect(await outboxForWeixinInput(repos, eventId)).toEqual([]); expect(f.prompts).toEqual([]);
      if (allowed) await rt.bind(await f.workspace('next-workspace'));
    } finally { await f.cleanup(); }
  });

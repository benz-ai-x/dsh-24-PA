import { expect, it, vi } from 'vitest';
import { fixture } from '../helpers/runtime.mjs';
import { weixinIdentity } from '../../lib/repo/weixin.js';
import { WeixinCredentialVault } from '../../lib/weixin-credentials.js';

it('电脑端停用微信、核对关闭首条后，重新启用只把原本等待的下一条提交给原会话一次', async () => {
  const messages = ['查今天的待办', '查明天的日程'].map((text, index) => ({
    from_user_id: 'owner', to_user_id: 'bot', message_id: String(101 + index), message_type: 1, message_state: 2,
    item_list: [{ type: 1, text_item: { text } }],
  }));
  const f = await fixture({ weixinRequest: async (endpoint, { body }) => {
    if (endpoint !== 'ilink/bot/getupdates') throw new Error('未预期的微信调用');
    return { http: 200, data: { ret: 0, msgs: body.get_updates_buf ? [] : messages, get_updates_buf: 'next' } };
  } });
  try {
    const { rt, ctx, prompts } = f, path = await f.workspace('workspace');
    await rt.bind(path); await rt.openLocalSession();
    f.options.env.PA24_ROUTER_WORKSPACES = rt.backupWorkspaceId;
    const { weixin } = rt.repos;
    const { generation } = await weixin.register(rt.backupWorkspaceId, 'bot', 'owner');
    await weixin.sessionReady(generation);
    const identity = weixinIdentity(await weixin.activate(generation, null));
    await new WeixinCredentialVault(path).save({ ...identity, base: 'https://ilinkai.weixin.qq.com', token: 'fixture' });
    const { sessionId } = identity;
    await ctx.sessionController.create({ sessionId, workspaceId: path, agentPreset: 'pa24' });
    ctx.sessionController.state = async () => ({ running: false, queue: [] });
    // The public factory must exist even when the Host already has this exact session.
    const unexpected = async () => { throw new Error('原会话已就绪'); };
    Object.assign(f.agents, { create: unexpected, resume: unexpected });
    const desktop = (action, input = {}) => rt.weixinEntry.panel({ workspaceBinding: rt.workspaceBinding, generation, ...input }, action);
    const change = async op => {
      const { previewId } = await desktop('preview', { op });
      return desktop('apply', { previewId, confirm: true });
    };
    await change('disable'); await change('enable');
    let first, waiting;
    await vi.waitFor(async () => {
      const { inbox } = await desktop();
      first = inbox.find(row => row.status === 'admitted');
      waiting = inbox.find(row => row.status === 'processing');
      expect(first && waiting).toBeTruthy();
      expect(await rt.repos.triggerEvents.byOrigin('weixin', waiting.event_id)).toBeTruthy();
    });
    expect(prompts).toMatchObject([{ sessionId, requestId: 'weixin:' + first.event_id }]);
    await change('disable');
    const closed = await desktop('input-close', { eventId: first.event_id, requestId: 'review-000000000001',
      evidence: '本人已核对首条没有执行，关闭该输入。', confirm: true });
    expect(closed.inbox.find(row => row.event_id === first.event_id).status).toBe('rejected');
    expect(prompts).toHaveLength(1);
    const resumed = await change('enable');
    expect(resumed.inbox.find(row => row.event_id === waiting.event_id)).toMatchObject({ status: 'admitted', target_session: sessionId });
    await change('disable'); await change('enable');
    expect(prompts).toMatchObject([
      { sessionId, requestId: 'weixin:' + first.event_id, content: [{ text: first.payload.text }] },
      { sessionId, requestId: 'weixin:' + waiting.event_id, content: [{ text: waiting.payload.text }] },
    ]);
  } finally { await f.cleanup(); }
});

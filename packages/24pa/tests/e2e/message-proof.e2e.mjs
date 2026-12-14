import { expect, it } from 'vitest';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';
import { startWeixinServer } from '../helpers/weixin-server.mjs';
import { confirmation, installSetupCli } from '../helpers/feishu-setup.mjs';

it('真实宿主消息入口对照原信和原回执，微信未知结果不重发，不从其他渠道借用依据', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-messages-')));
  const llm = await startMockLlm({ scriptPath: join(root,'model.json'), logPath: join(root,'log.json') });
  const wx = await startWeixinServer(), cli = await installSetupCli(root);
  let host;
  try {
    host = await bootHost({ root, vendorClis:{larkCliBin:cli.path},
      env: { PA24_WORKSPACE: '', PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: 'cli_app', PA24_FEISHU_APP_SECRET: 'secret-test-only',
        DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url, PA24_TEST_WEIXIN_URL:wx.url,
        NODE_OPTIONS:'--import=' + resolve('tests/helpers/weixin-fetch-boundary.mjs') } });
    const initial = await host.waitUntil(s => s.setupState === 'new');
    const { workspaceBinding } = await host.api('action', { type:'workspace.start', setupToken:initial.setupToken });
    const setup = (op, args = {}) => host.api('feishu.setup', {workspaceBinding, op, ...args});
    const read = async () => (await host.api('applications', { workspaceBinding })).messages;
    const check = await setup('check');
    const { token } = await setup('confirm', confirmation(check));
    const preview = await setup('messagesPreview', { token });
    expect(await setup('confirm', confirmation(preview,token))).toMatchObject({saved:'messages',connected:true});
    expect((await read()).feishu.reply.state).toBe('no_activity');
    const inject = (eventId, tenantKey) => host.api('action', { type:'test.inject',
      event:{ eventId, tenantKey, appId:'cli_app', senderOpenId:'ou_friend', text:'/24pa' } });
    await inject('wrong','elsewhere');
    await inject('owner','tenant');
    await host.waitUntil(s => s.outbox.some(row => row.dedup_key === 'status:owner' && row.status === 'sent'));
    expect((await read()).feishu.reply.state).toBe('accepted');
    const act = (action, args = {}) => host.api('action', { type:'weixin.change', workspaceBinding, action, ...args });
    const until = async check => {
      for (let i=0; i<160; ++i) {
        const state = await host.api('weixin', {workspaceBinding});
        if (check(state)) return state;
        await delay(200);
      }
      throw Error('微信状态未更新');
    };
    await act('login');
    await until(s => s.candidate);
    const { previewId } = await act('preview', {op:'activate'});
    await act('apply', {previewId,confirm:true});
    const { binding } = await until(s => s.phase === 'polling');
    expect(binding.owner_id).toBe(wx.state.owner);
    expect((await read()).weixin.reply.state).toBe('no_activity');
    wx.state.sendMode='no-id';
    const input = wx.input('连上了吗？');
    wx.messages.push(input);
    await until(s => s.deliveries.some(o => o.status === 'sent'));
    expect(wx.sent).toHaveLength(1);
    expect(wx.sent[0].item_list[0].text_item.text).toMatch(/已收到.*微信.*尚未核验/);
    expect((await read()).weixin.reply.state).toBe('accepted');
    wx.state.sendMode='unknown';
    wx.input('连上了吗');
    await until(s => s.deliveries.some(o => o.status === 'unknown'));
    expect(wx.sent[1].item_list[0].text_item.text).toContain('平台已接收');
    for(let i=0;i<2;i++) expect((await read()).weixin.reply.state).toBe('unknown');
    expect(wx.sent).toHaveLength(2);
    expect(JSON.stringify(await read())).not.toMatch(/test-private|secret-test-only/);
    expect(llm.requests).toEqual([]);
  } finally {
    await host?.stop({keepRoot:true});
    await wx.close();
    await llm.close();
    await rm(root,{recursive:true,force:true});
  }
}, 600000);

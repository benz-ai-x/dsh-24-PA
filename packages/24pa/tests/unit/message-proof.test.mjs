import { afterEach, beforeEach, expect, it } from 'vitest';
import { fixture } from '../helpers/runtime.mjs';
import { confirmation, installSetupCli } from '../helpers/feishu-setup.mjs';
import { DEFAULT_CONFIG, validateConfig, requiredNoteParent } from '../../lib/config.js';
import { isWeixinConnectionQuestion, messageProof } from '../../lib/message-proof.js';

let f, cli, rt, workspaceBinding;
const setup = (op, args = {}) => rt.feishuSetup.handle({ workspaceBinding, op, ...args });
const begin = async () => {
  const check = await setup('check');
  expect(check).toMatchObject({ bound: false, preview: { action: 'bind' } });
  return setup('confirm', confirmation(check));
};
beforeEach(async () => {
  f = await fixture({ env: { PA24_TRANSPORT:'fake', PA24_FEISHU_APP_ID:'cli_app', PA24_FEISHU_APP_SECRET:'fixture-only' } });
  cli = await installSetupCli(f.root);
  f.options.larkCliBin = cli.path;
  rt = f.rt;
  await rt.start();
  await rt.bind(await f.workspace('message'), true, null);
  workspaceBinding = rt.snapshot().workspaceBinding;
});
afterEach(async () => { await f.cleanup(); });

it('仅接收晨报时独立确认开通消息，没有资料和写入目的地，不触发测试消息', async () => {
  await cli.change({ denied:true, broken:true });
  const { token } = await begin();
  expect(await setup('enablePreview', { token })).toHaveProperty('problem');
  const plan = await setup('messagesPreview', { token });
  expect(plan).toMatchObject({ preview: { action:'messages', resources:[] } });
  expect(rt.config.mode).toBe('demo');
  const done = await setup('confirm', confirmation(plan, token));
  expect(done).toMatchObject({ saved:'messages', mode:'feishu', connected:true });
  expect(rt.config).toMatchObject({ folderToken:'', tasklistId:'', sources:{ entries:[] } });
  expect((await rt.applicationAccess.list(workspaceBinding)).messages.feishu).toMatchObject({ credentials:true, reply:{state:'no_activity'} });
  expect((await cli.read()).writes).toEqual([]);
  expect(await rt.repos.outbox.recent()).toEqual([]);
  expect(() => requiredNoteParent(rt.config)).toThrow(/文档目录或知识库/);
  expect(() => validateConfig({ ...DEFAULT_CONFIG, mode:'feishu', ownerOpenId:'ou_friend' })).toThrow(/folderToken/);
  expect(() => validateConfig({ ...rt.config, storage:'postgres' })).toThrow(/folderToken/);
  expect(() => validateConfig({ ...rt.config, ownerOpenId:'' })).toThrow(/ownerOpenId/);
});

it('无企业信息只确认登录者，不把换号或过期授权归到原主人，退出后不能用旧票据', async () => {
  await cli.change({ tenantKey:'' });
  const { token } = await begin();
  const state = await rt.applicationAccess.list(workspaceBinding);
  expect(state.proofs['feishu.login'].state).toBe('verified');
  expect(state.proofs['feishu.tenant'].state).toBe('unverified');
  const plan = await setup('messagesPreview', { token });
  await setup('cancel', { token });
  expect(await setup('confirm', confirmation(plan,token))).toHaveProperty('problem','stale');
  const next = await setup('check');
  const preview = await setup('messagesPreview', { token:next.token });
  await cli.change({ user: { ...cli.initial.user, openId:'different' } });
  expect(await setup('confirm', confirmation(preview,next.token))).toHaveProperty('problem','owner');
  expect(rt.config.ownerOpenId).toBe('ou_friend');
  expect(rt.config.mode).toBe('demo');
  await cli.change({ user: { ...cli.initial.user, verified:false } });
  expect(await setup('check')).toHaveProperty('problem','expired');
  expect((await rt.applicationAccess.list(workspaceBinding)).proofs['feishu.login'].state).toBe('unverified');
  expect(JSON.stringify(await rt.applicationAccess.list(workspaceBinding))).not.toContain('fixture-only');
});

it('微信仅匹配单独的连通性问题，引用、交办与其他渠道不被截走', () => {
  for (const text of ['连上了吗', '微信连接好了吗？', '  你能收到我的消息吗？']) expect(isWeixinConnectionQuestion({text})).toBe(true);
  for (const text of ['飞书连上了吗', '连上了吗，查下待办', '今天的日程']) expect(isWeixinConnectionQuestion({text})).toBe(false);
  expect(isWeixinConnectionQuestion({text:'连上了吗', replyTo:'123'})).toBe(false);
});

it('只有同一微信原消息、代次、本人和平台依据齐全时才展示平台已接收', () => {
  const identity = { generation:'g', accountId:'a', ownerId:'o', sessionId:'s' };
  const inbox = { event_id:'e', source:'weixin', binding_generation:'g', created_at:new Date(), payload:{...identity, nativeId:'123'} };
  const row = { channel:'weixin', target:'o', binding_generation:'g', delivery_target:identity, association:{ inboxEventId:'e' }, status:'sent',
    client_id:'local', acceptance:{basis:'explicit_zero', ret:0, http:200}, sent_at:new Date() };
  const proof = (change = {}, origin = inbox) => messageProof(origin, [{...row,...change}], identity);
  expect(proof().state).toBe('accepted');
  for (const change of [{ binding_generation:'other' }, { delivery_target:{ ...identity, ownerId:'other' } },
    { association:{ inboxEventId:'x' } }, { acceptance:null }, { target:'other' }]) expect(proof(change).state).not.toBe('accepted');
  expect(proof({status:'unknown',acceptance:null}).state).toBe('unknown');
  expect(proof({acceptance:{basis:'owner_visible'}}).state).toBe('owner');
  const seen = {...row,acceptance:{basis:'owner_visible'}};
  expect(messageProof(inbox,[seen,row],identity).state).toBe('accepted');
  expect(messageProof(inbox,[seen,seen],identity).state).toBe('owner');
  expect(proof({}, {...inbox, created_at:new Date(0)}).state).toBe('stale');
  expect(proof({}, {...inbox, binding_generation:'new'}).state).toBe('no_activity');
  expect(JSON.stringify(proof())).not.toContain('local');
});

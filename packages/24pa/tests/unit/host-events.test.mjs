import { afterEach, describe, expect, it, vi } from 'vitest';
import { QUOTE_A as A, routingFixture, ownerMessage, leadTurn, until, submitted, settle } from '../helpers/routing-runtime.mjs';

// What the plugin tells the host's event bus as it goes (#351): the steps of a start, each told as it begins, and
// an outbox row's asking of the channel and the channel's taking it. Whoever needs to know where a start or a
// delivery stands — a test losing the process between two steps among them — listens to these; nothing of the
// plugin's inside is reached for.

const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

async function setup() {
  const f = await routingFixture({ router: true }); cleanup.push(() => f.cleanup());
  await ownerMessage(f);
  return { f, ...await leadTurn(f) };
}
const ITEMS = [{ quote: A, role: 'calendar', title: '日程查询' }];
const LINE_A = '日程查询：查明天下午的日程';
const ok = result => { expect(result.isError, JSON.stringify(result)).not.toBe(true); return result.value; };

/** Listens to the bus as any listener would, and keeps for each thing heard what was on record at that moment: how
 *  many starts the host had been asked for, how many messages the channel had been asked for, and a ledger read
 *  queued as it was heard — which runs before the step's own first write, queued after it. */
function listening(f) {
  const heard = [];
  for (const name of ['pa24/start', 'pa24/delivery']) f.ctx.on(name, event => {
    heard.push({ name, ...event, startsSoFar: f.launches(), sentSoFar: f.rt.getTransport()?.sent.length ?? 0, claims: f.rows('select count(*) as n from pa24.run_launch') });
  });
  return heard;
}

/** The Lead answers a plain question of the owner's; the answer waits in the outbox. */
async function answered(cleanup) {
  const f = await routingFixture({ router: true }); cleanup.push(() => f.cleanup());
  const Q = 'om_sample_question', reply = '明天下午有两项日程：产品评审和客户通话。';
  await f.inject(Q, '明天下午我有什么安排');
  await vi.waitFor(() => expect(submitted(f.prompts)).toEqual([`feishu:${Q}`]));
  f.taken(1, Q);
  f.endTurn(1, [Q], reply);
  await vi.waitFor(async () => expect(await f.outbox()).toEqual([{ key: `reply:${Q}:1`, text: reply, target: 'owner', channel: 'feishu' }]));
  return { f, key: `reply:${Q}:1`, reply };
}

describe('插件在宿主总线上的告知', () => {
  it('领执行资格之前，总线上先有一条 pa24/start：step 为 capacity、带着交办号；说的时候宿主还没被叫过', async () => {
    const { f, call } = await setup();
    const heard = listening(f);
    const workA = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, note: '只读日程，不改日程', line: LINE_A }] })).results[0].workId;
    await until(() => f.launches() === 1, 'the Worker to be started');
    const said = heard.filter(entry => entry.name === 'pa24/start');
    expect(said.find(entry => entry.step === 'capacity')).toEqual({ name: 'pa24/start', step: 'capacity', workItemId: workA, startsSoFar: 0, sentSoFar: 0, claims: expect.any(Promise) });
  });

  it('领提交之前，总线上再有一条 pa24/start：step 为 submit、带着首条输入号；说的时候账上还没有提交领取，宿主还没被叫过；一次启动先 capacity 后 submit，各一条', async () => {
    const { f, call } = await setup();
    const heard = listening(f);
    const workA = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, note: '只读日程，不改日程', line: LINE_A }] })).results[0].workId;
    await until(() => f.launches() === 1, 'the Worker to be started');
    const [item] = await f.rows('select execution_id from pa24.work_item where id = $1', [workA]);
    const said = heard.filter(entry => entry.name === 'pa24/start');
    expect(said.map(({ startsSoFar, sentSoFar, claims, ...entry }) => entry)).toEqual([
      { name: 'pa24/start', step: 'capacity', workItemId: workA },
      { name: 'pa24/start', step: 'submit', launchId: item.execution_id },
    ]);
    expect(said.map(entry => entry.startsSoFar)).toEqual([0, 0]);
    expect(await Promise.all(said.map(entry => entry.claims.then(rows => rows[0])))).toEqual([{ n: 0 }, { n: 0 }]);
    expect(await f.rows('select count(*) as n from pa24.run_launch')).toEqual([{ n: 1 }]);
  });

  it('问渠道之前，总线上先有一条 pa24/delivery：phase 为 asked、带着这条出站行；说的时候渠道还没被问过', async () => {
    const opened = await answered(cleanup);
    const heard = listening(opened.f);
    await opened.f.rt.sendOutbox();
    const said = heard.filter(entry => entry.name === 'pa24/delivery' && entry.phase === 'asked');
    expect(said.map(({ startsSoFar, sentSoFar, claims, ...entry }) => entry)).toEqual([
      { name: 'pa24/delivery', phase: 'asked', row: expect.objectContaining({ dedup_key: opened.key, channel: 'feishu', kind: 'text', target: 'owner' }) },
    ]);
    expect(said.map(entry => entry.sentSoFar)).toEqual([0]);
  });

  it('渠道收下之后，再有一条 pa24/delivery：phase 为 accepted、带着这条出站行和渠道给的消息标识；一条出站行先 asked 后 accepted，各一条', async () => {
    const opened = await answered(cleanup);
    const heard = listening(opened.f);
    await opened.f.rt.sendOutbox();
    const said = heard.filter(entry => entry.name === 'pa24/delivery');
    const row = expect.objectContaining({ dedup_key: opened.key, channel: 'feishu', kind: 'text', target: 'owner' });
    expect(said.map(({ startsSoFar, sentSoFar, claims, ...entry }) => entry)).toEqual([
      { name: 'pa24/delivery', phase: 'asked', row },
      { name: 'pa24/delivery', phase: 'accepted', row, messageId: await opened.f.platformMessage(opened.key) },
    ]);
    expect(said.map(entry => entry.sentSoFar)).toEqual([0, 1]);
  });

  it('总线上的一个监听方当场出错：交办照常启动，不因别人听错话而失败；排在它后面的监听方照样听到；出错在日志里说', async () => {
    const { f, call } = await setup();
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    f.ctx.on('pa24/start', () => { throw new Error('a listener broke'); });
    const heard = listening(f);
    const workA = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, note: '只读日程，不改日程', line: LINE_A }] })).results[0].workId;
    await until(() => f.launches() === 1, 'the Worker to be started');
    expect(await f.rows('select status, progress from pa24.work_item where id = $1', [workA])).toEqual([{ status: 'running', progress: expect.not.stringContaining('a listener broke') }]);
    expect(heard.map(entry => entry.step)).toEqual(['capacity', 'submit']);
    expect(warned.mock.calls.filter(args => String(args[0]).includes('pa24/start'))).toHaveLength(2);
  });

  it('总线上的一个监听方没有当场出错、它交回的承诺却没有兑现：也只进日志，进程不倒，交办照常启动', async () => {
    const { f, call } = await setup();
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    f.ctx.on('pa24/start', () => Promise.reject(new Error('a listener broke later')));
    const workA = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, note: '只读日程，不改日程', line: LINE_A }] })).results[0].workId;
    await until(() => f.launches() === 1, 'the Worker to be started');
    await settle();
    expect(await f.rows('select status, progress from pa24.work_item where id = $1', [workA])).toEqual([{ status: 'running', progress: expect.not.stringContaining('a listener broke') }]);
    expect(warned.mock.calls.filter(args => String(args[0]).includes('pa24/start'))).toHaveLength(2);
  });

  it('总线上的一个监听方交回的不是承诺、只是带 then 的东西，它也没有兑现：同样只进日志，说的是它给的那个错', async () => {
    const { f, call } = await setup();
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    f.ctx.on('pa24/start', () => ({ then(resolve, reject) { reject(new Error('a listener broke later, not as a promise')); } }));
    const workA = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, note: '只读日程，不改日程', line: LINE_A }] })).results[0].workId;
    await until(() => f.launches() === 1, 'the Worker to be started');
    await settle();
    expect(await f.rows('select status, progress from pa24.work_item where id = $1', [workA])).toEqual([{ status: 'running', progress: expect.not.stringContaining('a listener broke') }]);
    expect(warned.mock.calls.filter(args => String(args[0]).includes('pa24/start')).map(args => String(args[0]))).toEqual([
      expect.stringContaining('a listener broke later, not as a promise'),
      expect.stringContaining('a listener broke later, not as a promise'),
    ]);
  });

  it('总线上的监听方出了错：出站消息照常问渠道、照常记为送达', async () => {
    const opened = await answered(cleanup);
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    opened.f.ctx.on('pa24/delivery', () => { throw new Error('a listener broke'); });
    await opened.f.rt.sendOutbox();
    expect(await opened.f.rt.getTransport().sent).toEqual([expect.objectContaining({ text: opened.reply })]);
    expect(await opened.f.rows('select status from pa24.outbox where dedup_key = $1', [opened.key])).toEqual([{ status: 'sent' }]);
    expect(warned.mock.calls.filter(args => String(args[0]).includes('pa24/delivery'))).toHaveLength(2);
  });

  it('渠道早已收下、只是账上没记完的出站行：补完记录时不再说 asked，也不报 accepted——这一轮没有问过渠道', async () => {
    const opened = await answered(cleanup);
    await opened.f.rt.sendOutbox();
    // The ledger as a process lost after the channel took the message leaves it: the channel's id on the row,
    // the delivery not yet marked sent. The plugin starts again on it.
    const [row] = await opened.f.rows('select id from pa24.outbox where dedup_key = $1', [opened.key]);
    await opened.f.rows("update pa24.outbox set status = 'sending', attempts = 3 where id = $1", [row.id]);
    await opened.f.reopen();
    const heard = listening(opened.f);
    await opened.f.rt.sendOutbox();
    expect(await opened.f.rows('select status from pa24.outbox where id = $1', [row.id])).toEqual([{ status: 'sent' }]);
    expect(heard.filter(entry => entry.name === 'pa24/delivery')).toEqual([]);
    expect(await opened.f.rt.getTransport().sent).toEqual([]);
  });

  it('入口关着（产品默认）：出站消息照常问渠道、照常送达，总线上什么都不说——入口关着时这个分支的东西一件都不在路径上', async () => {
    const f = await routingFixture({ router: false }); cleanup.push(() => f.cleanup());
    await f.rt.repos.outbox.enqueue({ dedupKey: 'reply:om_off:1', channel: 'feishu', target: 'owner', kind: 'text', content: { text: '入口关着时的一条答复' } });
    const heard = listening(f);
    await f.rt.sendOutbox();
    expect(await f.rt.getTransport().sent).toEqual([expect.objectContaining({ text: '入口关着时的一条答复' })]);
    expect(await f.rows('select status from pa24.outbox where dedup_key = $1', ['reply:om_off:1'])).toEqual([{ status: 'sent' }]);
    expect(heard).toEqual([]);
  });
});

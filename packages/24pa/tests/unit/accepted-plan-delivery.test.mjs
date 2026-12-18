import { afterEach, describe, expect, it } from 'vitest';
import { localDay } from '../../lib/calendar-time.js';
import { EVENT_E, EVENT_F, leadTurn, ownerMessage, routingFixture, until } from '../helpers/routing-runtime.mjs';

const question = '今天最重要的三件事完成了吗';
const action = { action: 'accepted_item_evidence' };
const stale = '旧答复：报价和合同均已交付。';
let f;
afterEach(async () => { await f?.cleanup(); });

async function accept(eventId, turn) {
  if (turn === 1) {
    const { timeZone } = f.rt.config;
    const now = new Date(), date = localDay(now, timeZone).date;
    const work = await f.repos.workItems.insert({ id: 'contract', title: '核对合同', role: 'memo', instruction: '核对保密条款',
      origin: 'local', parent_session_id: 'parent', delivery: 'local:parent', status: 'completed' });
    const items = [
      { id: 'quote', title: '客户报价', outcome: '提交报价单', references: [] },
      { id: 'terms', title: '合同条款', outcome: '确认保密条款', references: [{ kind: 'work', id: work.id, purpose: 'context' }] },
    ];
    const accepted = { revision: 1, items, confirmedAt: now.toISOString(), confirmation: '采纳两项', evidence: { focusRevision: 0 } };
    await f.repos.workPlanning.save(`day:${timeZone}:${date}`, 0, { date, timeZone, accepted }, 'adopt', 'plan');
  }
  await ownerMessage(f, eventId, question);
  const { call } = await leadTurn(f, turn, eventId);
  const answer = await call('pa24_route', { items: [{ quote: question, role: 'calendar', title: '核对成果' }],
    decisions: [{ quote: question, line: '核对成果', read: 'today_all_accepted' }] });
  const [decision] = answer.value.results;
  expect(decision.outcome, decision.reason).toBe('accepted');
  f.endTurn(turn, [eventId], '已接单。');
  await until(async () => (await f.outbox()).some(row => row.key === `reply:${eventId}:${turn}`), '接单回执入账');
  await f.rt.sendOutbox();
  return f.repos.workItems.get(decision.workId);
}

async function revoke(item) {
  const quote = '撤回核对成果的授权';
  await ownerMessage(f, EVENT_F, quote);
  const { call } = await leadTurn(f, 2, EVENT_F);
  const answer = await call('pa24_route', { revokes: [{ quote, workId: item.id }] });
  expect(answer.value.revokes[0].outcome).toBe('revoked');
  expect((await f.repos.workItems.get(item.id)).mandate_state).toBe('revoked');
}

async function read(item) {
  // The fixture has no host tool loop. Record the real handler's response on the active run.
  const id = await f.repos.workerRuns.call(item.active_worker_run_id, 'pa24_work', action);
  const value = await f.rt.workerActions.run(action, f.agents.get(item.child_session_id));
  expect(value.items.map(row => row.title)).toEqual(['客户报价', '合同条款']);
  await f.repos.workerRuns.callResult(id, 'succeeded', { value });
  return value;
}

// Pause only the transport. Worker completion persists the run and its reply together.
// Read both back over the fixture's second SQLite connection before allowing delivery.
async function queue(item, status = 'completed') {
  await f.rt.outboxDelivery.pause();
  await f.finishWork(item.id, stale);
  const run = await f.repos.workerRuns.get(item.active_worker_run_id);
  expect(run).toMatchObject({ status, work_item_id: item.id });
  const [row] = await f.rows('select * from pa24.outbox where dedup_key = $1', [run.outbox_key]);
  expect(row).toMatchObject({ status: 'pending', message_id: null, attempts: 0, target: 'owner', channel: 'feishu',
    association: { acceptedPlanCheck: true, workItemId: item.id, workerRunId: run.id }, content: { text: run.result } });
  expect(row.content.text).not.toContain(stale);
  if (status === 'completed') expect(row.content.text).toMatch(/1\. 客户报价.*\n2\. 合同条款/u);
  return row;
}

async function drain() {
  const sent = f.rt.getTransport().sent;
  const before = sent.length;
  f.rt.outboxDelivery.resume();
  await f.rt.sendOutbox();
  await f.rt.sendOutbox();
  return sent.slice(before);
}

async function held(row) {
  expect(await f.repos.outbox.get(row.id)).toMatchObject({
    status: 'failed', message_id: null, attempts: 0, last_error: expect.stringMatching(/重新询问/),
    dedup_key: row.dedup_key, content: row.content,
  });
}

async function opened() {
  f = await routingFixture({ router: true, tenantKey: 'tenant' });
  return accept(EVENT_E, 1);
}

describe('采纳计划的核对答复在投递前重新核验', () => {
  it('原授权与依据未变，延迟投递只发送一次账本中的原答复', async () => {
    const item = await opened();
    await read(item);
    const row = await queue(item);
    const sent = await drain();
    expect(sent).toMatchObject([{ openId: 'owner', text: row.content.text }]);
    expect(await f.repos.outbox.get(row.id)).toMatchObject({ status: 'sent', attempts: 1, message_id: sent[0].messageId });
  });

  it('引用追问不能把排队中的概览改成详答或阻止投递', async () => {
    const item = await opened();
    await read(item);
    const row = await queue(item);
    expect(row.content.text).not.toContain('预期成果为');
    await f.rows('update pa24.work_item set execution_scope=$1 where id=$2',
      [JSON.stringify({ ...item.execution_scope, input: 'followup' }), item.id]);
    expect(await drain()).toMatchObject([{ openId: 'owner', text: row.content.text }]);
  });

  it('答复入账后主人撤权，旧答复保留在原记录中且不发出', async () => {
    const item = await opened();
    await read(item);
    const row = await queue(item);
    await revoke(item);
    expect(await drain()).toEqual([]);
    await held(row);
  });

  it('某一项的来源失效，既不发送旧答复也不在原投递键下改发删减版', async () => {
    const item = await opened();
    await read(item);
    const row = await queue(item);
    await f.rows("update pa24.work_item set mandate_state = 'revoked' where id = 'contract'");
    expect(await drain()).toEqual([]);
    await held(row);
  });

  it('升级前的未投答复缺少新关联，来源撤销后依旧阻止发送', async () => {
    const item = await opened();
    await read(item);
    const row = await queue(item);
    await f.rows('update pa24.outbox set association=null where id=$1', [row.id]);
    await f.rows("update pa24.work_item set mandate_state = 'revoked' where id = 'contract'");
    expect(await drain()).toEqual([]);
    await held(row);
  });

  it('接收身份被替换，不能向其他人发送', async () => {
    const item = await opened();
    await read(item);
    const row = await queue(item);
    await f.rows('update pa24.outbox set target = $1 where id = $2', ['another-owner', row.id]);
    expect(await drain()).toEqual([]);
    await held(row);
  });

  it('另一项交办的答复内容和目标即使相同，也不能调换运行', async () => {
    const item = await opened();
    const other = await accept(EVENT_F, 2);
    await read(item);
    await read(other);
    const row = await queue(item);
    const second = await queue(other);
    expect(second.content).toEqual(row.content);
    const swapped = { ...row.association, workerRunId: second.association.workerRunId };
    await f.rows('update pa24.outbox set association = $1 where id = $2', [JSON.stringify(swapped), row.id]);
    const sent = await drain();
    await held(row);
    expect(sent).toHaveLength(1);
    expect(await f.repos.outbox.get(second.id)).toMatchObject({ status: 'sent', message_id: sent[0].messageId });
  });

  it('核对失败的提示也须验证原接入绑定', async () => {
    const item = await opened();
    const row = await queue(item, 'failed');
    await f.repos.bindings.upsert({ appId: f.appId, tenantKey: 'tenant', ownerOpenId: 'owner', larkProfile: 'changed' });
    expect(await drain()).toEqual([]);
    await held(row);
  });

  it.each(['未调用', '上次读取失败', '读取后撤权'])('%s时只投递不含原内容的核对提示', async reason => {
    const item = await opened();
    if (reason !== '未调用') await read(item);
    if (reason === '上次读取失败') {
      const id = await f.repos.workerRuns.call(item.active_worker_run_id, 'pa24_work', action);
      await f.repos.workerRuns.callResult(id, 'failed', { error: '不可读' });
    }
    if (reason === '读取后撤权') await revoke(item);
    const row = await queue(item, 'failed');
    expect(row.content.text).toMatch(/请重新核对/);
    expect(row.content.text).not.toMatch(/报价|合同|保密条款|已交付/);
    expect(await drain()).toMatchObject([{ openId: 'owner', text: row.content.text }]);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Context } from '@deepseek-ai/cordis';
import { installToolRuntime, executeTool } from '../helpers/tool-runtime.mjs';
import { apply } from '../../lib/tools.js';
import { wordCount } from '../../lib/word-count.js';
import { WORKER_PROMPTS } from '../../lib/prompts.js';
import { EVENT_E as E, QUOTE_A as A, QUOTE_B as B, routingFixture, ownerMessage, until, submitted } from '../helpers/routing-runtime.mjs';

// #349: the two tools share one acceptance interface. `pa24_route` names the items of an owner message by her
// own words and decides them one by one; `pa24_delegate` keeps its arguments and accepts the one item left
// when the turn leaves no doubt which one is meant. Everything goes through WorkRouter.accept.

const cleanup = [];
afterEach(async () => { vi.useRealTimers(); for (const fn of cleanup.splice(0).reverse()) await fn(); });

/** The plugin's tools, mounted for real, for the Lead's turn that is open on the owner's message. */
async function leadTurn(f, turn = 1) {
  const lead = f.agents.get(f.access());
  const events = f.turnEvents(turn, [E], '');
  lead.session.ownEvents = () => events;
  const ctx = new Context(); await installToolRuntime(ctx);
  lead.ctx = ctx;
  apply({ get: () => f.rt, on: () => {}, effect: fn => fn(), tools: ctx.tools, systemPrompt: { section: () => () => {} } });
  let sequence = 0;
  const call = (name, args) => executeTool(ctx, { callId: `call-${sequence++}`, name, arguments: args, agent: lead, signal: new AbortController().signal });
  return { lead, call };
}
async function opened(options = {}) {
  const f = await routingFixture({ router: true, ...options }); cleanup.push(() => f.cleanup());
  return f;
}
async function setup(options = {}) {
  const f = await opened(options);
  await ownerMessage(f);
  return { f, ...await leadTurn(f) };
}
const ITEMS = [{ quote: A, role: 'calendar', title: '日程查询' }, { quote: B, role: 'tasks', title: '待办清单' }];
const LINE_A = '日程查询：查明天下午的日程', LINE_B = '待办清单：列出今天到期的待办';
const NOTHING = { routing_decision: 0, work_item: 0, work_mandate: 0, work_input: 0, routing_receipt: 0, run_launch: 0 };
const ok = result => { expect(result.isError, JSON.stringify(result)).not.toBe(true); return result.value; };
/** A text of exactly `count` words, to sit on a limit. */
function wordsOf(count) {
  let text = '';
  while (wordCount(text + ' 安排') <= count) text += ' 安排';
  return text.trim();
}
/** How many rows of each kind the ledger holds: what "only one of each" is checked against. */
const counts = async f => Object.fromEntries(await Promise.all([
  ['routing_decision', 'accept'], ['work_item', null], ['work_mandate', null], ['work_input', null], ['routing_receipt', null], ['run_launch', null],
].map(async ([table, kind]) => [table, (await f.rows(`select 1 as row from pa24.${table}${kind ? ` where kind = '${kind}'` : ''}`)).length])));
const mandateOf = async (f, workItemId) => (await f.rt.repos.workMandates.forWork(workItemId)).snapshot;

describe('pa24_route：按主人原话显式选择', () => {
  it('先提交这条消息的分派项清单，再逐项接纳：每项一份决定、交办、授权和待启动意图；此时不启动', async () => {
    const { f, call } = await setup();
    const pinned = ok(await call('pa24_route', { items: ITEMS }));
    expect(pinned.items).toEqual([{ quote: A, role: 'calendar', title: '日程查询', state: 'undecided' }, { quote: B, role: 'tasks', title: '待办清单', state: 'undecided' }]);
    const decided = ok(await call('pa24_route', { decisions: [{ quote: A, note: '只读日程，不改日程', line: LINE_A }, { quote: B, line: LINE_B }] }));
    expect(decided.results.map(result => [result.quote, result.outcome, result.workId])).toEqual([
      [A, 'accepted', expect.stringMatching(/^pa24-work-calendar-[0-9a-f-]{36}$/)], [B, 'accepted', expect.stringMatching(/^pa24-work-tasks-[0-9a-f-]{36}$/)],
    ]);
    expect(decided.results.every(result => result.decisionId && result.mandateId)).toBe(true);
    expect(await counts(f)).toEqual({ ...NOTHING, routing_decision: 2, work_item: 2, work_mandate: 2, work_input: 2, routing_receipt: 1 });
    expect((await f.rows('select role, status, execution_mode, decision_id from pa24.work_item order by role')).map(row => [row.role, row.status, row.execution_mode, !!row.decision_id]))
      .toEqual([['calendar', 'queued', 'worker', true], ['tasks', 'queued', 'worker', true]]);

    // The mandate pins what the role definition grants: nobody declared tools or actions in the call.
    const calendar = await mandateOf(f, decided.results[0].workId);
    // Nothing was started: the runs wait for the launch admission (#350).
    expect(f.launches()).toBe(0);
    expect(calendar.execution).toEqual({ kind: 'role', role: 'calendar', personaHash: expect.stringMatching(/^[0-9a-f]{64}$/), tools: ['pa24_work', 'pa24_memory', 'pa24_run'],
      skill: null, completionCriteria: WORKER_PROMPTS.calendar.doneCriteria });
    expect(calendar.capabilities).toEqual(expect.arrayContaining([
      { kind: 'pa24', name: 'calendar_query', effect: 'read', recovery: 'ledger' }, { kind: 'pa24', name: 'calendar_create', effect: 'write', recovery: 'ledger' },
    ]));
    const tasks = await mandateOf(f, decided.results[1].workId);
    expect(tasks.capabilities).toEqual(expect.arrayContaining([
      { kind: 'pa24', name: 'task_list', effect: 'read', recovery: 'ledger' }, { kind: 'pa24', name: 'task_create', effect: 'write', recovery: 'ledger' },
    ]));
    expect(tasks.execution.completionCriteria).toBe(WORKER_PROMPTS.tasks.doneCriteria);
  });

  it('分派项的原话须能在这条消息里定位：找不到的不保存；出现多次又没指明第几处的，请指明', async () => {
    const f = await opened();
    await ownerMessage(f, E, '列出今天的待办，再列出明天的待办');
    const { call } = await leadTurn(f);
    expect(ok(await call('pa24_route', { items: [{ quote: '把周报发给团队', role: 'memo', title: '周报' }] })).error).toMatch(/原话/);
    expect(ok(await call('pa24_route', { items: [{ quote: '列出', role: 'tasks', title: '待办' }] })).error).toMatch(/出现 2 次|第几处/);
    expect(await f.rows('select 1 as row from pa24.routing_item')).toEqual([]);
    // Said which one: it is that one.
    const pinned = ok(await call('pa24_route', { items: [{ quote: '列出今天的待办', role: 'tasks', title: '今天的待办' }, { quote: '列出', occurrence: 2, role: 'tasks', title: '明天的待办' }] }));
    expect(pinned.items.map(item => item.quote)).toEqual(['列出今天的待办', '列出']);
    expect(await f.rows('select decision_item_id from pa24.routing_item')).toHaveLength(2);
  });

  it('路由注记最多 30 词：第 31 词的这一项被拒、不建单；同批另一项照常提交', async () => {
    const { f, call } = await setup();
    expect(wordCount(wordsOf(30))).toBe(30);
    expect(wordCount(wordsOf(31))).toBe(31);
    const decided = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, note: wordsOf(31), line: LINE_A }, { quote: B, note: wordsOf(30), line: LINE_B }] }));
    expect(decided.results[0]).toMatchObject({ quote: A, outcome: 'refused', reason: expect.stringMatching(/30 词/) });
    expect(decided.results[1]).toMatchObject({ quote: B, outcome: 'accepted' });
    expect(await f.rows('select role from pa24.work_item')).toEqual([{ role: 'tasks' }]);
    expect((await f.rows("select route_note from pa24.routing_decision where kind = 'accept'"))[0].route_note).toBe(wordsOf(30));
    // One item on its own: a single line, unnumbered, still naming the work item.
    expect(await f.rows('select text from pa24.routing_receipt')).toEqual([{ text: `已安排交办：${LINE_B}（编号 ${decided.results[1].workId}）` }]);
  });

  it('批量里一个无效项不妨碍另一个合法项：不在清单里的引文、角色未启用，各自被拒，其余照常', async () => {
    const { f, call } = await setup();
    await call('pa24_route', { items: [{ quote: A, role: 'calendar', title: '日程查询' }, { quote: B, role: 'reminders', title: '提醒' }] });
    const decided = ok(await call('pa24_route', { decisions: [{ quote: A, line: LINE_A }, { quote: '再列出我今天到期的待办', line: '不在清单里' }, { quote: B, line: LINE_B }] }));
    expect(decided.results.map(result => [result.quote, result.outcome])).toEqual([[A, 'accepted'], ['再列出我今天到期的待办', 'refused'], [B, 'refused']]);
    expect(decided.results[1].reason).toMatch(/清单/);
    expect(decided.results[2].reason).toMatch(/未在配置中启用/);
    expect(await f.rows('select role from pa24.work_item')).toEqual([{ role: 'calendar' }]);
  });

  it('合并接纳回执最多 100 词，只列这一回合新接纳的项，能分别指明 A、B；重投不增行、不增发', async () => {
    const { f, call } = await setup();
    const first = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] }));
    const second = ok(await call('pa24_route', { decisions: [{ quote: B, line: LINE_B }] }));
    const workA = first.results[0].workId, workB = second.results[0].workId;
    const text = `已安排 2 项交办：\n1. ${LINE_A}（编号 ${workA}）\n2. ${LINE_B}（编号 ${workB}）`;
    expect(wordCount(text)).toBeLessThanOrEqual(100);
    expect(await f.rows('select text from pa24.routing_receipt')).toEqual([{ text }]);
    expect(await f.rows('select decision_item_id, work_item_id from pa24.routing_receipt_member order by seq')).toEqual([
      { decision_item_id: first.results[0].decisionItemId, work_item_id: workA }, { decision_item_id: second.results[0].decisionItemId, work_item_id: workB },
    ]);

    // Said again in the same turn, with another call id and another line: the original stands, nothing is added.
    const again = ok(await call('pa24_route', { decisions: [{ quote: A, note: '重投时换了一条注记', line: '重报时多出的一行' }] }));
    expect(again.results[0]).toMatchObject({ quote: A, outcome: 'repeated', workId: workA, decisionId: first.results[0].decisionId });
    expect(again.receipt).toBe(text);
    expect(await counts(f)).toEqual({ ...NOTHING, routing_decision: 2, work_item: 2, work_mandate: 2, work_input: 2, routing_receipt: 1 });

    f.endTurn(1, [E], '好的，我已经为你安排了日程查询和待办清单，两项办完后分别告诉你结果，请稍等。');
    await until(async () => (await f.outbox()).some(row => row.key === `reply:${E}:1`), 'the reply');
    expect((await f.outbox()).filter(row => row.key.startsWith(`reply:${E}:`))).toEqual([{ key: `reply:${E}:1`, text, target: 'owner', channel: 'feishu' }]);
  });

  it('合并接纳回执送到主人那里之后，按渠道消息 ID 和投递身份能查回它的成员；换一个身份或绑定代次查不到', async () => {
    const { f, call } = await setup();
    const accepted = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }, { quote: B, line: LINE_B }] }));
    f.endTurn(1, [E], '已经安排好了。');
    await until(async () => (await f.outbox()).some(row => row.key === `reply:${E}:1`), 'the receipt to be queued');
    await f.rt.sendOutbox();
    const sent = f.rt.getTransport().sent.find(row => row.text?.includes('已安排 2 项交办'));
    expect(sent).toMatchObject({ openId: 'owner' });
    const [receipt] = await f.rows('select channel, delivery_identity, binding_generation, message_id from pa24.routing_receipt');
    expect(receipt).toEqual({ channel: 'feishu', delivery_identity: 'app//owner', binding_generation: null, message_id: sent.messageId });
    const members = await f.rt.repos.routingReceipts.membersOf('feishu', sent.messageId, receipt.delivery_identity);
    expect(members.map(member => member.work_item_id).sort()).toEqual(accepted.results.map(result => result.workId).sort());
    expect(members.map(member => member.decision_item_id)).toEqual(accepted.results.map(result => result.decisionItemId));
    expect(await f.rt.repos.routingReceipts.membersOf('feishu', sent.messageId, 'app//someone-else')).toEqual([]);
    expect(await f.rt.repos.routingReceipts.membersOf('feishu', sent.messageId, receipt.delivery_identity, 'another-generation')).toEqual([]);
  });

  it('回执一行写到超过 100 词：这一项整项不接纳，说明上限；没有可用的回执行也不接纳', async () => {
    const { f, call } = await setup();
    await call('pa24_route', { items: ITEMS });
    const decided = ok(await call('pa24_route', { decisions: [{ quote: A, line: wordsOf(101) }, { quote: B, line: '   ' }, { quote: B, line: '' }] }));
    expect(decided.results[0]).toMatchObject({ quote: A, outcome: 'refused', reason: expect.stringMatching(/100 词/) });
    expect(decided.results[1]).toMatchObject({ quote: B, outcome: 'refused', reason: expect.stringMatching(/接纳需要一行回执/) });
    expect(decided.results[2]).toMatchObject({ quote: B, outcome: 'refused', reason: expect.stringMatching(/接纳需要一行回执/) });
    expect(await counts(f)).toEqual(NOTHING);
  });
});

describe('pa24_delegate：兼容工具从受信回合定位分派项', () => {
  it('还没提交分派项清单：不建单，请先评估', async () => {
    const { f, call } = await setup();
    const result = ok(await call('pa24_delegate', { worker: 'calendar', title: '日程查询', instruction: '查一下明天下午的日程' }));
    expect(result).toMatchObject({ status: 'needs-routing' });
    expect(result.message).toMatch(/pa24_route/);
    expect(await counts(f)).toEqual(NOTHING);
  });

  it('两个未选定项：建单 0、启动 0，返回待选项；相同标题、列表次序、模型注记都不能替主人选项', async () => {
    const f = await opened();
    // Two requests of the same role under the same title: a title cannot tell them apart.
    const A2 = '查一下下周三下午的日程';
    await ownerMessage(f, E, `查一下明天下午的日程，再${A2}`);
    const { call } = await leadTurn(f);
    await call('pa24_route', { items: [{ quote: A, role: 'calendar', title: '日程查询' }, { quote: A2, role: 'calendar', title: '日程查询' }] });
    const refused = ok(await call('pa24_delegate', { worker: 'calendar', title: '日程查询', instruction: '查一下明天下午的日程', completionCriteria: '列出明天下午的日程并注明日历' }));
    expect(refused).toMatchObject({ status: 'needs-selection', options: [{ quote: A, role: 'calendar', title: '日程查询' }, { quote: A2, role: 'calendar', title: '日程查询' }] });
    expect(refused.message).toMatch(/pa24_route/);
    expect(refused.workId).toBeUndefined();
    expect(f.launches()).toBe(0);
    expect(await counts(f)).toEqual(NOTHING);
  });

  it('只剩一项未决定：接下这一项，完整 instruction 与现有完成标准留在交办上；再说一次回到原交办', async () => {
    const { f, call } = await setup();
    await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] });
    const instruction = '列出我今天到期的待办，逐条注明所属清单与截止时间；'.repeat(30) + '不要创建或修改任何待办';
    const accepted = ok(await call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction, completionCriteria: '列出今天到期的待办并注明清单' }));
    expect(accepted).toMatchObject({ worker: 'tasks', status: 'queued', message: '事项已接纳；接纳不代表完成。' });
    const item = (await f.rows("select * from pa24.work_item where role = 'tasks'"))[0];
    expect(item).toMatchObject({ id: accepted.workId, instruction, completion_criteria: '列出今天到期的待办并注明清单', status: 'queued', decision_id: expect.any(String), mandate_id: expect.any(String) });

    const again = ok(await call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction }));
    expect(again.status).toBe('already-accepted');
    expect(again.accepted.map(entry => [entry.quote, entry.workId])).toEqual(expect.arrayContaining([[B, accepted.workId]]));
    expect(await counts(f)).toEqual({ ...NOTHING, routing_decision: 2, work_item: 2, work_mandate: 2, work_input: 2, routing_receipt: 1 });
    // The compatibility tool leaves the reply to the Lead: the receipt keeps the members and no text of its own.
    expect(await f.rows('select text from pa24.routing_receipt')).toEqual([{ text: null }]);
  });

  it('接单后的跟进步骤失败：交办记为失败、授权撤回；决定与授权记录保留，不留在排队里', async () => {
    const { f, call } = await setup();
    await call('pa24_route', { items: [ITEMS[1]] });
    f.rt.afterDelegation = async () => { throw new Error('跟进步骤失败'); };
    const failed = await call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction: '列出我今天到期的待办' });
    expect(JSON.stringify(failed)).toMatch(/跟进步骤失败/);
    expect(await f.rows('select status, progress, mandate_state from pa24.work_item')).toEqual([{ status: 'failed', progress: '事项准入未完成：跟进步骤失败', mandate_state: 'revoked' }]);
    expect(await counts(f)).toEqual({ ...NOTHING, routing_decision: 1, work_item: 1, work_mandate: 1, work_input: 1 });
  });

  it('兼容工具的回合输出原样作回复、不截断；回归记下它的实际长度', async () => {
    const { f, call } = await setup();
    await call('pa24_route', { items: [ITEMS[1]] });
    ok(await call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction: '列出我今天到期的待办并注明清单' }));
    const output = `已为你安排待办清单：${'我会列出今天到期的待办，逐条注明清单与截止时间，完成后把结果发回这里；'.repeat(6)}`;
    f.endTurn(1, [E], output);
    await until(async () => (await f.outbox()).some(row => row.key === `reply:${E}:1`), 'the reply');
    expect((await f.outbox()).find(row => row.key === `reply:${E}:1`).text).toBe(output);
    // Spec 2.26 leaves the compatibility tool's turn output to the prompt, and has the regression record how
    // long it actually ran. This is that record.
    console.info(`[#349 回归记录] pa24_delegate 回合输出实际长度：${output.length} 字，${wordCount(output)} 词`);
  });

  it('委派的 Worker 与那一项分派的角色不一致：拒绝', async () => {
    const { f, call } = await setup();
    await call('pa24_route', { items: [{ quote: B, role: 'tasks', title: '待办清单' }] });
    const mismatch = await call('pa24_delegate', { worker: 'calendar', title: '待办清单', instruction: '列出我今天到期的待办' });
    expect(mismatch.isError, JSON.stringify(mismatch)).toBe(true);
    expect(await counts(f)).toEqual(NOTHING);
  });
});

describe('两个工具交错、重开库后逆序重放', () => {
  it('每项只返回原决定和交办 ID，各份记录始终只有一份，全回合只有一条接纳回执', async () => {
    const { f, call } = await setup();
    const viaNew = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, note: '只读日程，不改日程', line: LINE_A }] }));
    const viaOld = ok(await call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction: '列出我今天到期的待办并注明清单' }));
    const a = viaNew.results[0], b = viaOld.workId;
    const before = await counts(f);

    await f.reopen();
    const replay = await leadTurn(f);
    const bAgain = ok(await replay.call('pa24_route', { decisions: [{ quote: B, line: '重放时多出的一行' }] }));
    const aAgain = ok(await replay.call('pa24_delegate', { worker: 'calendar', title: '日程查询', instruction: '查一下明天下午的日程' }));
    expect(bAgain.results[0]).toMatchObject({ quote: B, outcome: 'repeated', workId: b });
    expect(aAgain.status).toBe('already-accepted');
    expect(aAgain.accepted.map(entry => [entry.quote, entry.workId])).toEqual(expect.arrayContaining([[A, a.workId], [B, b]]));
    expect(await counts(f)).toEqual(before);
  });
});

describe('未决项重评：到期重排与策略变化', () => {
  it('A 已接纳、B 待决定时到期重排：新评估有不同 ID；新工具显式选 A 回原决定，旧工具接下唯一未决定的 B', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-09T10:00:00Z'));
    const { f, call } = await setup({ dispatchTickMs: 20 });
    const first = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, note: '只读日程，不改日程', line: LINE_A }] }));
    const workA = first.results[0].workId, decisionA = first.results[0].decisionId;
    const [evaluation] = await f.rows('select id from pa24.routing_eval');

    // The Lead's turn takes too long: the evaluation runs out of time and the event is arranged again.
    f.taken(1, E);
    await until(async () => (await f.rows('select delivered_at from pa24.routing_eval'))[0].delivered_at instanceof Date, 'the deadline to start');
    vi.setSystemTime(new Date((await f.rows('select due_at from pa24.routing_eval'))[0].due_at.getTime() + 1));
    await vi.waitFor(async () => expect((await f.rows('select status, reason from pa24.routing_eval'))[0]).toEqual({ status: 'closed', reason: 'expired' }));
    f.endTurn(1, [E], '已经为你安排了日程查询。');
    await until(() => submitted(f.prompts).length === 2, 'the message to reach the Lead again');
    const next = (await f.rows('select id, seq from pa24.routing_eval order by seq'))[1];
    expect(next.seq).toBe(2);
    expect(next.id).not.toBe(evaluation.id);

    // The Lead reads the message again and says A, B the other way round: the same two items, as first pinned.
    const replay = await leadTurn(f, 2);
    f.taken(2, E);
    const said = ok(await replay.call('pa24_route', { items: [ITEMS[1], ITEMS[0]], decisions: [{ quote: A, note: '重评时换了一条注记', line: '重评时多出的一行' }] }));
    expect(said.items).toEqual([
      { quote: A, role: 'calendar', title: '日程查询', state: 'accepted' }, { quote: B, role: 'tasks', title: '待办清单', state: 'undecided' },
    ]);
    expect(said.results[0]).toMatchObject({ quote: A, outcome: 'repeated', workId: workA, decisionId: decisionA });
    expect(await f.rows("select route_note from pa24.routing_decision where kind = 'accept'")).toEqual([{ route_note: '只读日程，不改日程' }]);

    // One item left undecided: the compatibility tool can only mean B.
    const viaOld = ok(await replay.call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction: '列出我今天到期的待办并注明清单' }));
    expect(viaOld).toMatchObject({ status: 'queued' });
    expect(await f.rows("select eval_id, work_item_id from pa24.routing_decision where kind = 'accept' order by created_at")).toEqual(expect.arrayContaining([
      { eval_id: evaluation.id, work_item_id: workA }, { eval_id: next.id, work_item_id: viaOld.workId },
    ]));
    expect(await counts(f)).toEqual({ ...NOTHING, routing_decision: 2, work_item: 2, work_mandate: 2, work_input: 2, routing_receipt: 2 });
  });

  it('到期之后这一回合才来提交或接纳：一律拒绝，不开新评估、不建单；到期前已接纳的照常回到原决定', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-09T10:00:00Z'));
    const { f, call } = await setup({ dispatchTickMs: 20 });
    const first = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] }));
    const accepted = { ...NOTHING, routing_decision: 1, work_item: 1, work_mandate: 1, work_input: 1, routing_receipt: 1 };
    f.taken(1, E);
    await until(async () => (await f.rows('select delivered_at from pa24.routing_eval'))[0].delivered_at instanceof Date, 'the deadline to start');
    vi.setSystemTime(new Date((await f.rows('select due_at from pa24.routing_eval'))[0].due_at.getTime() + 1));
    await vi.waitFor(async () => expect((await f.rows('select status, reason from pa24.routing_eval'))[0]).toEqual({ status: 'closed', reason: 'expired' }));

    const late = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: B, line: LINE_B }] }));
    expect(late.error).toMatch(/这次评估已到期/);
    expect(late.items).toBeUndefined();
    expect(late.results).toEqual([{ quote: B, outcome: 'refused', reason: expect.stringMatching(/这次评估已到期/) }]);
    expect(await f.rows('select seq, status, reason from pa24.routing_eval')).toEqual([{ seq: 1, status: 'closed', reason: 'expired' }]);
    expect(await counts(f)).toEqual(accepted);
    // The old tool decides nothing more either.
    expect(JSON.stringify(await call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction: '列出我今天到期的待办' }))).toMatch(/这次评估已到期/);
    // What was accepted in time still answers for itself.
    expect(ok(await call('pa24_route', { decisions: [{ quote: A, line: '迟到时换的一行' }] })).results[0]).toMatchObject({ quote: A, outcome: 'repeated', workId: first.results[0].workId });
    expect(await counts(f)).toEqual(accepted);
  });

  it('评估进行中策略变了：旧评估记 unavailable 并按新策略重评；A 沿用原决定与原策略，B 按新评估的有效策略裁决', async () => {
    const { f, call } = await setup();
    const first = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] }));
    const workA = first.results[0].workId;
    const [before] = await f.rows('select id, policy_version from pa24.routing_eval');
    // Another worker becomes able to take work: the policy in force is another one now.
    await f.rt.updateWorkspaceConfig({ enabledWorkers: ['memo', 'calendar', 'tasks', 'reminders'] });
    const after = ok(await call('pa24_route', { decisions: [{ quote: B, line: LINE_B }] }));
    expect(after.results[0]).toMatchObject({ quote: B, outcome: 'accepted' });
    const evaluations = await f.rows('select id, seq, status, reason, policy_version, delivered_at, due_at from pa24.routing_eval order by seq');
    expect(evaluations.map(row => [row.seq, row.status, row.reason])).toEqual([[1, 'closed', 'policy_changed'], [2, 'active', null]]);
    // The evaluation opened inside the running turn is already with the Lead: its time started when it opened.
    expect(evaluations[1].delivered_at).toBeInstanceOf(Date);
    expect(evaluations[1].due_at.getTime() - evaluations[1].delivered_at.getTime()).toBe(120_000);
    expect(evaluations[0].policy_version).toBe(before.policy_version);
    expect(evaluations[1].policy_version).not.toBe(before.policy_version);
    expect(await f.rows("select kind, reason_code, eval_id from pa24.routing_decision where kind = 'unavailable'")).toEqual([{ kind: 'unavailable', reason_code: 'policy_changed', eval_id: before.id }]);
    expect(await f.rows("select work_item_id, eval_id, policy_version from pa24.routing_decision where kind = 'accept' order by created_at")).toEqual(expect.arrayContaining([
      { work_item_id: workA, eval_id: before.id, policy_version: before.policy_version },
      { work_item_id: after.results[0].workId, eval_id: evaluations[1].id, policy_version: evaluations[1].policy_version },
    ]));
    expect(await counts(f)).toEqual({ ...NOTHING, routing_decision: 2, work_item: 2, work_mandate: 2, work_input: 2, routing_receipt: 1 });
  });
});

describe('这一回合握着的消息已不再是它的', () => {
  it('收件记录已被拒：不能再提交或接纳新项，已接纳的回到原决定，没有任何新增', async () => {
    const { f, call } = await setup();
    const first = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] }));
    const accepted = { ...NOTHING, routing_decision: 1, work_item: 1, work_mandate: 1, work_input: 1, routing_receipt: 1 };
    // As a cancelled turn's row is left: refused, with the reason.
    await f.rt.repos.inbox.mark(E, { status: 'rejected', error: '目标会话已取消' });
    const refused = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: B, line: LINE_B }, { quote: A, line: '再说一次' }] }));
    expect(refused.error).toMatch(/评估已经结束/);
    expect(refused.items).toBeUndefined();
    expect(refused.results[0]).toMatchObject({ quote: B, outcome: 'refused', reason: expect.stringMatching(/评估已经结束/) });
    expect(refused.results[1]).toMatchObject({ quote: A, outcome: 'repeated', workId: first.results[0].workId });
    expect(JSON.stringify(await call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction: '列出我今天到期的待办' }))).toMatch(/评估已经结束/);
    expect(await counts(f)).toEqual(accepted);
  });
});

describe('入口打开时，这一回合取用的不是经它评估的消息', () => {
  it('pa24_route 无从分派；pa24_delegate 照旧直接建单，不带决定与授权，也不登记事件', async () => {
    const f = await opened();
    const { lead, call } = await leadTurn(f);
    // A reply that carries a handwritten note reaches the access session by its own route, outside the entry.
    lead.session.ownEvents = () => [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: { id: 'msg-note-1', source: { kind: 'user', rpcId: 'feishu:om_note_reply' }, content: [{ type: 'text', text: '把这份手写稿整理成笔记' }] } },
    ];
    const refused = await call('pa24_route', { items: ITEMS });
    expect(refused.isError, JSON.stringify(refused)).toBe(true);
    expect(JSON.stringify(refused)).toMatch(/这一回合没有取用经隔离入口送来的主人消息/);
    const legacy = ok(await call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction: '列出我今天到期的待办' }));
    expect(legacy).toMatchObject({ worker: 'tasks', status: expect.stringMatching(/^(queued|running)$/) });
    expect(await f.rows('select decision_id, mandate_id from pa24.work_item')).toEqual([{ decision_id: null, mandate_id: null }]);
    expect(await f.rows('select 1 as row from pa24.trigger_event')).toEqual([]);
  });
});

describe('这一版 pa24_route 不分派的角色', () => {
  it('手写整理、受管业务 Skill、没注册的角色、已注册但未交付的角色：各自被拒、不建单，并说明该走哪条路', async () => {
    const f = await opened();
    f.rt.roles.register({ id: 'filing', name: '归档', persona: '负责把办结的材料归档；业务能力交付之前不接受委派。', brief: '归档办结材料', actions: {}, available: false });
    await f.rt.updateWorkspaceConfig({ enabledWorkers: ['memo', 'calendar', 'tasks', 'handwriting', 'skill', 'filing'] });
    const quotes = ['把这份手写稿整理成笔记', '再让周报 skill 生成本周周报', '再办一件没人能办的事', '最后把材料归档'];
    await ownerMessage(f, E, `${quotes[0]}，${quotes[1]}，${quotes[2]}，${quotes[3]}`);
    const { call } = await leadTurn(f);
    ok(await call('pa24_route', { items: [
      { quote: quotes[0], role: 'handwriting', title: '手写整理' }, { quote: quotes[1], role: 'skill', title: '周报' },
      { quote: quotes[2], role: 'nobody', title: '无人能办' }, { quote: quotes[3], role: 'filing', title: '归档' }] }));
    const decided = ok(await call('pa24_route', { decisions: quotes.map(quote => ({ quote, line: '受理' })) }));
    expect(decided.results.map(result => result.outcome)).toEqual(['refused', 'refused', 'refused', 'refused']);
    expect(decided.results[0].reason).toMatch(/请用 pa24_delegate 委派 handwriting/);
    expect(decided.results[1].reason).toMatch(/受管业务 Skill 暂不经 pa24_route 分派/);
    expect(decided.results[2].reason).toMatch(/未注册的 Worker 类型：nobody/);
    expect(decided.results[3].reason).toMatch(/「归档」已注册但业务能力尚未交付/);
    expect(await counts(f)).toEqual(NOTHING);
    expect(f.launches()).toBe(0);
  });

  it('只剩一项受管业务 Skill 待决定时，兼容工具也不接它：不建单、不启动', async () => {
    const f = await opened();
    await f.rt.updateWorkspaceConfig({ enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'] });
    await ownerMessage(f, E, '让周报 skill 生成本周周报');
    const { call } = await leadTurn(f);
    ok(await call('pa24_route', { items: [{ quote: '让周报 skill 生成本周周报', role: 'skill', title: '周报' }] }));
    const refused = await call('pa24_delegate', { worker: 'skill', skill: 'weekly-report', title: '周报', instruction: '生成本周周报' });
    expect(JSON.stringify(refused)).toMatch(/内联任务 skill 暂不经隔离消息入口委派/);
    expect(await counts(f)).toEqual(NOTHING);
    expect(f.launches()).toBe(0);
  });
});

describe('隔离消息入口关着', () => {
  it('pa24_route 明确不可用；pa24_delegate 照旧直接建单，不带决定与授权', async () => {
    const f = await opened({ router: false });
    await ownerMessage(f);
    const { call } = await leadTurn(f);
    const refused = await call('pa24_route', { items: ITEMS });
    expect(refused.isError, JSON.stringify(refused)).toBe(true);
    expect(JSON.stringify(refused)).toMatch(/本宿主未启用隔离消息入口，pa24_route 不可用；交办请用 pa24_delegate/);
    const legacy = ok(await call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction: '列出我今天到期的待办' }));
    expect(legacy).toMatchObject({ worker: 'tasks', status: expect.stringMatching(/^(queued|running)$/) });
    // The direct path starts the Worker itself; nothing of the router is involved.
    expect(f.launches()).toBe(1);
    expect(await f.rows('select decision_id, mandate_id from pa24.work_item')).toEqual([{ decision_id: null, mandate_id: null }]);
    expect(await f.rows('select 1 as row from pa24.trigger_event')).toEqual([]);
  });
});

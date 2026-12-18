import { afterEach, describe, expect, it, vi } from 'vitest';
import { localDay } from '../../lib/calendar-time.js';
import { sourceScopeFingerprint } from '../../lib/source-config.js';
import { randomUUID } from 'node:crypto';
import { wordCount } from '../../lib/word-count.js';
import { WORKER_PROMPTS } from '../../lib/prompts.js';
import { EVENT_E as E, QUOTE_A as A, QUOTE_B as B, routingFixture, ownerMessage, until, submitted, leadTurn, modelResponse } from '../helpers/routing-runtime.mjs';
import { requirementResponse } from '../helpers/requirement-fixtures.mjs';
import { managedSkill } from '../helpers/superagent-dispatch.mjs';

// #349: the two tools share one acceptance interface. `pa24_route` names the items of an owner message by their
// own words and decides them one by one; `pa24_delegate` keeps its arguments and accepts the one item left
// when the turn leaves no doubt which one is meant. Everything goes through WorkRouter.accept.

const cleanup = [];
afterEach(async () => { vi.useRealTimers(); for (const fn of cleanup.splice(0).reverse()) await fn(); });

async function opened(options = {}) {
  const f = await routingFixture({ router: true, ...options }); cleanup.push(() => f.cleanup());
  return f;
}
async function setup(options = {}, message) {
  const f = await opened(options);
  await ownerMessage(f, E, message);
  return { f, ...await leadTurn(f) };
}
async function pilot(config) {
  const f = await opened({ router: false, tenantKey: 'tenant', config });
  f.options.env.PA24_ROUTER_WORKSPACES = (await f.catalog()).workspaceId;
  await f.restart();
  return f;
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

describe('按原话逐项核对当日采纳版本', () => {
  const all = '今天最重要的三件事完成了吗';
  const first = '查一下今天采纳的第一项工作，告诉我它只排了时间，还是已经交付';
  const route = async (text, read, quote = text, extra = {}, legacy = false) => {
    const f = await opened({ tenantKey: 'tenant' });
    const timeZone = f.rt.config.timeZone;
    const now = new Date(), date = localDay(now, timeZone).date;
    const items = ['b', 'a'].map(id => ({ id, title: '重点' + id, outcome: '成果' + id, references: [] }));
    const accepted = { revision: 1, items, confirmedAt: now.toISOString(),
      confirmation: '采纳两项', evidence: { focusRevision: 0 } };
    await f.rt.repos.workPlanning.save(`day:${timeZone}:${date}`, 0, { date, timeZone, accepted }, 'adopt', 'plan');
    await ownerMessage(f, E, text);
    // A different selection became current before the Lead handled the message.
    const changed = { ...accepted, revision: 2, items: [items[1]] };
    await f.rt.repos.workPlanning.save(`day:${timeZone}:${date}`, 1, { date, timeZone, accepted: changed }, 'adopt2', 'plan2');
    if (legacy) await f.rows("update pa24.inbox set payload=json_remove(payload, '$.receivedPlan') where event_id=$1", [E]);
    // SQLite clocks can assign both writes the very same millisecond.
    await f.rows("update pa24.work_planning_revision set created_at=(select created_at from pa24.inbox where event_id=$1) where request_key='plan2'", [E]);
    const { call } = await leadTurn(f);
    const [result] = ok(await call('pa24_route', { items: [{ quote, role: 'calendar', title: all }],
      decisions: [{ quote, line: '核对成果', read, ...extra }] })).results;
    return { f, result };
  };

  it.each([
    ['今天采纳的第一项工作完成了吗？只看第一项', undefined, '今天采纳的第一项工作完成了吗'],
    [all + '，只看第一项', undefined, all],
    ['今天采纳的第1项工作完成了吗？只看第1项', undefined, '今天采纳的第1项工作完成了吗'],
    ['今天采纳的 第一项工作完成了吗', undefined, '第一项工作'],
    ['今天采纳的三项都完成了吗？', undefined], ['今天采纳的各项进展如何？', undefined],
    ['今天采纳的所有任务完成了吗？', undefined],
    [all, undefined], [first, undefined, '今天采纳的第一项工作'], [all, undefined, '今天最重要的三件事'],
    [first, 'today_all_accepted'], [all, 'today_first_accepted'], ['今天有哪些日程', 'today_all_accepted'],
    ['不要查，' + all, 'today_all_accepted', all], ['转述“' + all + '”', 'today_all_accepted', all],
    [all + '，只看第一项', 'today_all_accepted', all], [all, 'today_all_accepted', all, { writes: [] }],
    [all, 'today_all_accepted', all, { targets: [] }],
  ])('不能从标题、局部引文或错误范围接纳 %s / %s', async (...input) => {
    const { f, result } = await route(...input);
    expect(result).toMatchObject({ outcome: 'refused' });
    expect(await counts(f)).toEqual(NOTHING);
  });

  it.each([
    [first, 'today_first_accepted'], [all, 'today_all_accepted'],
  ])('重放旧授权只按当时的问句与原采纳版本核对，不再询问模型 %s', async (text, read) => {
    const { f, result } = await route(text, read);
    const model = vi.spyOn(f.rt, 'interpretRequirement').mockRejectedValue(new Error('不得重新理解旧原话'));
    const snapshot = await mandateOf(f, result.workId);
    const [grant] = snapshot.capabilities;
    expect(grant.planScope).toBe(read);
    const ask = async () => {
      await f.rows('update pa24.work_mandate set snapshot=$1 where id=$2', [JSON.stringify(snapshot), snapshot.id]);
      return f.rt.workerActions.run({ action: 'accepted_item_evidence' }, f.agents.get(result.workId));
    };
    grant.planScope = text === first ? 'today_all_accepted' : 'today_first_accepted';
    expect(await ask()).toMatchObject({ status: 'rejected', businessExecuted: false });
    delete grant.planScope;
    const old = await ask();
    if (text === first) {
      expect(old.ref).toMatchObject({ version: 1, itemId: 'b' });
      expect(old.items).toBeUndefined();
    } else {
      expect(old.items.map(row => row.ref.itemId)).toEqual(['b', 'a']);
      expect(old.items.every(row => row.ref.version === 1)).toBe(true);
    }
    expect(model).not.toHaveBeenCalled();
  });

  it.each([
    ['格式错误', 'invalid'], ['未给出分项', { items: [] }],
    ['改写原文', { items: [{ kind: 'calendar', quote: '查日历', selector: '' }] }],
    ['遗漏否定', { items: [{ kind: 'calendar', quote: A, selector: '' }] }],
    ['试图增加权限', { items: [{ kind: 'calendar', quote: '不要' + A, selector: '', writes: [] }] }],
    ['范围不明', { items: [{ kind: 'unclear', quote: '不要' + A }] }],
    ['伪造来源', { items: [{ kind: 'calendar', quote: '不要' + A, selector: '研发日历' }] }],
  ])('只读模型结果无法核对时拒绝授权，不能回退到角色权限 %s', async (_case, output) => {
    const { f, call } = await setup({}, '不要' + A);
    const model = vi.spyOn(f.rt, 'interpretRequirement').mockResolvedValue(typeof output === 'string' ? output : JSON.stringify(output));
    const args = { quote: A, line: LINE_A };
    const { results } = ok(await call('pa24_route', { items: [ITEMS[0]], decisions: [args, args] }));
    expect(results.map(row => row.outcome)).toEqual(['refused', 'refused']);
    expect(model).toHaveBeenCalledTimes(1);
    expect(model).toHaveBeenCalledWith(expect.stringContaining('PA24_READ_INTENT_V1'), JSON.stringify({ message: '不要' + A }));
    const delegated = await call('pa24_delegate', { worker: 'calendar', title: '日程查询', instruction: A });
    expect(delegated.isError).toBe(true);
    expect(await counts(f)).toEqual(NOTHING);
  });

  it.each([first, '今天采纳的第一项工作完成了吗？只看第一项'])('不能截去上下文后借兼容委派索取整份计划 %s', async message => {
    const f = await opened();
    await ownerMessage(f, E, message);
    const { call } = await leadTurn(f);
    ok(await call('pa24_route', { items: [{ quote: '今天采纳的第一项工作', role: 'calendar', title: '查重点' }] }));
    const attempted = await call('pa24_delegate', { worker: 'calendar', title: '查重点', instruction: message });
    expect(JSON.stringify(attempted)).toContain('pa24_route');
    expect(await counts(f)).toEqual(NOTHING);
  });

  it('升级前缺少采纳编号，同毫秒无法还原先后时拒绝猜测', async () => {
    const { result, f } = await route(first, 'today_first_accepted', first, {}, true);
    expect(result).toMatchObject({ outcome: 'refused', reason: expect.stringMatching(/顺序无法核实/) });
    expect(await counts(f)).toEqual(NOTHING);
  });

  it.each(['今天采纳的三项都完成了吗？', '今天采纳的各项进展如何？'])('省略重点名词也不能用兼容委派取得完整规划 %s', async message => {
    const f = await opened();
    await ownerMessage(f, E, message);
    const { call } = await leadTurn(f);
    ok(await call('pa24_route', { items: [{ quote: message, role: 'calendar', title: '查重点' }] }));
    const attempted = await call('pa24_delegate', { worker: 'calendar', title: '查重点', instruction: message });
    expect(JSON.stringify(attempted)).toContain('pa24_route');
    expect(await counts(f)).toEqual(NOTHING);
  });

  it('入账时尚未采纳，同一消息重投也不能补取后来才有的版本', async () => {
    const f = await opened(), { timeZone } = f.rt.config;
    const date = localDay(new Date(), timeZone).date;
    await ownerMessage(f, E, all);
    const accepted = { revision: 1, confirmedAt: new Date().toISOString(), confirmation: '采纳', evidence: { focusRevision: 0 },
      items: [{ id: 'later', title: '后续事项', outcome: '后续成果', references: [] }] };
    await f.repos.workPlanning.save(`day:${timeZone}:${date}`, 0, { date, timeZone, accepted }, 'adopt', 'plan');
    await f.inject(E, all);
    const { call } = await leadTurn(f);
    const [result] = ok(await call('pa24_route', { items: [{ quote: all, role: 'calendar', title: all }],
      decisions: [{ quote: all, line: '核对成果', read: 'today_all_accepted' }] })).results;
    expect(result).toMatchObject({ outcome: 'refused', reason: expect.stringMatching(/原请求时尚无/) });
    expect(await counts(f)).toEqual(NOTHING);
  });

  it.each(['今天采纳的第一项工作完成了吗？只看第一项', all])('核对范围需澄清时，独立的待办项仍可接单 %s', async question => {
    const f = await opened();
    await ownerMessage(f, E, question + '。另外' + B);
    const { call } = await leadTurn(f);
    const quote = question.split('？')[0];
    const { results } = ok(await call('pa24_route', {
      items: [{ quote, role: 'calendar', title: '核对重点' }, ITEMS[1]],
      decisions: [{ quote, line: '核对进度' }, { quote: B, line: LINE_B }],
    }));
    expect(results.map(r => r.outcome)).toEqual(['refused', 'accepted']);
    const grant = await mandateOf(f, results[1].workId);
    expect(grant.capabilities.map(c => c.name)).toContain('task_list');
    expect(grant.capabilities.map(c => c.name)).not.toContain('planning_context');
    expect((await counts(f)).work_item).toBe(1);
  });

  it('独立待办可由兼容委派办理，不能取得同信核对项的读取能力', async () => {
    const f = await opened();
    await ownerMessage(f, E, all + '？另外' + B);
    const { call } = await leadTurn(f);
    ok(await call('pa24_route', { items: [ITEMS[1]] }));
    const { workId } = ok(await call('pa24_delegate', { worker: 'tasks', title: '到期待办', instruction: B }));
    const grant = await mandateOf(f, workId);
    expect(grant.capabilities.map(c => c.name)).toContain('task_list');
    expect(grant.capabilities.map(c => c.name)).not.toContain('planning_context');
  });

  it.each([all, '今天最重要的三件事', '完成了吗'])('核对问题整句或片段均不能改投有写权限的角色 %s', async quote => {
    const f = await opened();
    await ownerMessage(f, E, quote === all ? all : all + '？');
    const { call } = await leadTurn(f);
    const { results } = ok(await call('pa24_route', { items: [{ quote, role: 'memo', title: '备忘' }],
      decisions: [{ quote, line: '备忘' }] }));
    expect(results[0].outcome).toBe('refused');
    const attempted = await call('pa24_delegate', { worker: 'memo', title: '备忘', instruction: quote });
    expect(attempted.isError).toBe(true);
    expect(JSON.stringify(attempted)).toContain('pa24_route');
    expect(await counts(f)).toEqual(NOTHING);
  });

  it('试点不能截出采纳核对的问句末尾，改投待办查询', async () => {
    const f = await pilot();
    await ownerMessage(f, E, all);
    const model = vi.spyOn(f.rt, 'interpretRequirement');
    const { call } = await leadTurn(f), quote = '完成了吗';
    const { results } = ok(await call('pa24_route', { items: [{ quote, role: 'tasks', title: '待办' }],
      decisions: [{ quote, line: '列出待办' }] }));
    expect(results[0].outcome).toBe('refused');
    expect(model).toHaveBeenCalledWith(expect.stringContaining('PA24_READ_INTENT_V1'), JSON.stringify({ message: all }));
    expect(ok(await call('pa24_delegate', { worker: 'tasks', title: '待办', instruction: quote })))
      .toMatchObject({ status: 'needs-routing', businessExecuted: false });
    expect(await counts(f)).toEqual(NOTHING);
  });

  const memo = '请把今天采纳的所有修改意见整理成备忘';
  const three = '请把今天采纳的三项修改意见整理成备忘';
  const memoItem = quote => ({ quote, role: 'memo', title: '整理备忘' });
  const calendarItem = quote => ({ quote, role: 'calendar', title: quote === A ? '日程查询' : '核对成果' });
  const decision = ({ quote, title }) => ({ quote, line: title });
  // Compare the two ways of deciding the final item. Compatibility
  // delegation requires exactly one undecided item to remain.
  const routes = [
    ['pa24_route', async (call, items) => {
      const { results } = ok(await call('pa24_route', { items, decisions: items.map(decision) }));
      return results.map(row => row.outcome);
    }],
    ['pa24_delegate', async (call, items) => {
      const prior = items.slice(0, -1), { role, title, quote } = items.at(-1);
      const initial = ok(await call('pa24_route', { items, ...(prior.length && { decisions: prior.map(decision) }) }));
      const attempt = await call('pa24_delegate', { worker: role, title, instruction: quote });
      if (attempt.isError) expect(JSON.stringify(attempt)).toContain('pa24_route');
      else expect(ok(attempt).status).toBe('queued');
      return [...(prior.length ? initial.results.map(row => row.outcome) : []), attempt.isError ? 'refused' : 'accepted'];
    }],
  ];
  describe.each(routes)('%s 按原话区分独立备忘、日程和采纳核对', (_name, decide) => {
    it.each([memo, three, '请把今天采纳的所有修改意见都整理成备忘', '请把今天采纳的所有修改意见，整理成备忘',
      '请将今天采纳的所有评审反馈汇总成一份笔记'])('正常办理修改意见 %s', async quote => {
      const { call } = await setup({}, quote);
      expect(await decide(call, [memoItem(quote)])).toEqual(['accepted']);
    });
    it.each([
      [memo, A, 'accepted'], [three, A, 'accepted'],
      [memo, '明天的项目进度会几点开', 'accepted'], [three, '明天的产品评审会几点开始', 'accepted'],
      [memo, '冲突什么时候结束', 'refused'], [memo, '明天的会议几点开', 'accepted'], [memo, '查一下翻译协会', 'refused'],
      [memo, '明天有空吗', 'accepted'], [three, '查明天的重点项目会议', 'accepted'],
      [memo, '不要查我的日历', 'refused'], [three, '别查明天的会议', 'refused'],
      [memo, '只查未登记的日历', 'refused'],
      [memo, A, 'accepted', '，并'], [three, A, 'accepted', '，顺便'],
      [memo, all, 'refused', '，并'],
      [memo, '查一下12月15日的会议', 'accepted'], [three, '查一下明天的会议几点结束', 'accepted'],
      [three, '查一下今天我选定的全部重点的交付进度和日程安排', 'refused', '，并'],
      [three, '查一下今天已选中的三项重点各自的交付进度和明天的日程', 'refused'],
      [memo, '查一下明天的项目进度会几点开', 'accepted', '。另外，'],
      [memo, '查一下明天的项目进展会', 'accepted', '。另外'],
      [three, '核对这三项计划各自的排期和成果证据', 'refused', '，并'],
      [three, '核对今天已采纳的这三项各自有无验收凭证', 'refused', '，并'],
      [memo, all, 'refused'], [memo, '今天采纳的所有任务完成了吗', 'refused'],
      [three, '今天采纳的全部工作完成了吗', 'refused'], [memo, '今天采纳的所有项，哪些已经交付', 'refused'],
    ])('先整理修改意见，后续请求单独判断 %s %s %s %s', async (firstQuote, quote, expected, join = '。另外') => {
      const { f, call } = await setup({}, firstQuote + join + quote + '？');
      expect(await decide(call, [memoItem(firstQuote), calendarItem(quote)])).toEqual(['accepted', expected]);
      expect((await counts(f)).work_item).toBe(expected === 'accepted' ? 2 : 1);
      if (expected === 'accepted') {
        const [row] = await f.rows("select id from pa24.work_item where role = 'calendar'");
        const grant = await mandateOf(f, row.id);
        expect(grant.access).toBe('item');
        expect(grant.capabilities.map(c => c.name)).toEqual(['calendar_busy', 'calendar_query']);
        expect(grant.capabilities.every(c => c.effect === 'read')).toBe(true);
      }
    });
    it.each([
      ['今天采纳的三项分别完成了吗？另外查明天的日程', '查明天的日程', 'accepted'],
      ['今天最重要的三件事完成了吗？另外我已经知道明天的会议几点开。', '我已经知道明天的会议几点开', 'refused'],
      ['今天最重要的三件事完成了吗？另外我明天有空。', '我明天有空', 'refused'],
      ['今天最重要的三件事完成了吗？另外查日程。不要列待办。', '查日程', 'accepted'],
      ['今天最重要的三件事完成了吗？另外查日程。仅限研发日历', '查日程', 'refused'],
      ['今天最重要的三件事完成了吗？另外不要，查日程', '查日程', 'refused'],
      ['今天最重要的三件事完成了吗？另外仅限研发日历，查日程', '查日程', 'refused'],
      ['查明天的日程。另外今天最重要的三件事完成了吗？', '查明天的日程', 'accepted'],
      ['今天最重要的三件事完成了吗？另外不要查日程', '查日程', 'refused'],
      ['今天最重要的三件事完成了吗？另外查明天的日程，但不要执行', '查明天的日程', 'refused'],
      ['今天最重要的三件事完成了吗？另外转述“查一下明天的日程”', '查一下明天的日程', 'refused'],
      ['Have I completed my top three priorities today? Also check tomorrow’s calendar', 'check tomorrow’s calendar', 'accepted'],
      ['Have I completed my top three priorities today? Do not check my calendar', 'check my calendar', 'refused'],
    ])('只办理独立的完整查询 %s', async (message, quote, expected) => {
      const { f, call } = await setup({}, message);
      expect(await decide(call, [calendarItem(quote)])).toEqual([expected]);
      expect((await counts(f)).work_item).toBe(expected === 'accepted' ? 1 : 0);
    });
    it('备忘、日程和待办三项独立接纳', async () => {
      const { f, call } = await setup({}, memo + '。另外' + A + '，再' + B);
      expect(await decide(call, [memoItem(memo), ITEMS[1], calendarItem(A)])).toEqual(['accepted', 'accepted', 'accepted']);
      expect((await counts(f)).work_item).toBe(3);
    });
    it.each(['查一下我的待办', '列出逾期的待办', '列出今天待办', '列出下周的待办', '列出我负责的待办', '列出我关注的待办', '列出我创建的待办'])('日历项不受相邻待办口吻影响 %s', async todo => {
      const { f, call } = await setup({}, all + '？另外' + A + '。再' + todo);
      const items = [{ quote: todo, role: 'tasks', title: '列待办' }, calendarItem(A)];
      expect(await decide(call, items)).toEqual(['accepted', 'accepted']);
      expect((await counts(f)).work_item).toBe(2);
    });
    it('执行独立日程时拒绝规划读取与写操作', async () => {
      const { f, call } = await setup({}, memo + '，并' + A);
      expect(await decide(call, [memoItem(memo), calendarItem(A)])).toEqual(['accepted', 'accepted']);
      const [row] = await f.rows("select id, child_session_id from pa24.work_item where role = 'calendar'");
      const worker = f.agents.get(row.child_session_id);
      for (const action of ['planning_context', 'accepted_item_evidence', 'plan_today', 'calendar_sources', 'calendar_create']) {
        expect(await f.rt.workerActions.run({ action }, worker)).toMatchObject({ action, status: 'rejected', businessExecuted: false });
      }
      expect((await counts(f)).work_item).toBe(2);
    });
    it.each(['今天采纳的所有项，分别完成了吗？', '今天采纳的全部，哪些已经交付？',
      '请把今天采纳的三项意见整理成备忘，再告诉我哪些已经交付？',
      '今天采纳的三项反馈整理任务都完成了吗？', '把今天采纳的三项意见整理成备忘，完成了吗？', '今天采纳的三项意见整理成备忘了吗？'])('量词有歧义时不能取得一般授权 %s', async quote => {
      const { f, call } = await setup({}, quote);
      expect(await decide(call, [calendarItem(quote)])).toEqual(['refused']);
      expect(await counts(f)).toEqual(NOTHING);
    });
  });

  it('兼容委派仍按原角色交付普通日程结果', async () => {
    const f = await opened();
    await ownerMessage(f, E, A);
    const { call } = await leadTurn(f);
    ok(await call('pa24_route', { items: [ITEMS[0]] }));
    const { workId } = ok(await call('pa24_delegate', { worker: 'calendar', title: '日程查询', instruction: A }));
    await f.finishWork(workId, '日程已核验');
    expect(await f.repos.workItems.get(workId)).toMatchObject({ status: 'completed', result: '日程已核验' });
  });

  it.each([[all, 'today_all_accepted'], ['今天采纳的全部工作完成了吗？', 'today_all_accepted'],
    ['今天采纳的三项都完成了吗？', 'today_all_accepted'], ['今天采纳的各项进展如何？', 'today_all_accepted'],
    ['Have I completed my top three priorities today?', 'today_all_accepted'], [first, 'today_first_accepted'],
    ['Was the first item I accepted today scheduled or delivered?', 'today_first_accepted'],
    ['今天采纳的首项完成了吗', 'today_first_accepted'], ['今天采纳的首项完成了么', 'today_first_accepted'],
    ['今天采纳的全部进行得咋样了', 'today_all_accepted'], ['今天采纳的 第1项工作完成了吗？', 'today_first_accepted']])(
    '只读本次明确询问的采纳项并按实际顺序冻结 %s', async (text, read) => {
      const { f, result } = await route(text, read);
      expect(result.outcome, result.reason).toBe('accepted');
      const mandate = await mandateOf(f, result.workId);
      expect(mandate.capabilities).toHaveLength(1);
      const [grant] = mandate.capabilities;
      const item = await f.rt.repos.workItems.get(result.workId);
      const getProof = () => f.rt.workerActions.run({ action: 'accepted_item_evidence' }, f.agents.get(item.child_session_id));
      const proof = await getProof();
      if (read === 'today_first_accepted') {
        expect(grant.planItems).toBeUndefined();
        expect(proof.ref).toEqual(grant.planItem);
        expect(proof.ref).toMatchObject({ version: 1, itemId: 'b' });
        expect(proof.items).toBeUndefined();
        return;
      }
      expect(grant.planItem).toBeUndefined();
      expect(grant.planItems.map(row => row.ref.itemId)).toEqual(['b', 'a']);
      expect(proof.items.map(row => row.ref)).toEqual(grant.planItems.map(row => row.ref));
      expect(proof.items.map(row => row.title)).toEqual(['重点b', '重点a']);
      expect(JSON.stringify(proof)).not.toContain('采纳两项');
      grant.planItems.reverse();
      await f.rt.db.query('update pa24.work_mandate set snapshot=$1 where id=$2', [JSON.stringify(mandate), mandate.id]);
      expect(await getProof()).toMatchObject({ status: 'rejected', businessExecuted: false });
    });
});

describe('pa24_route：按主人原话显式选择', () => {
  it('采纳首项的读取不能换角色、扩来源、附写入，在无采纳时也不接单', async () => {
    const { f, call } = await setup();
    const read = 'today_first_accepted';
    const options = [{ targets: [] }, { writes: [] }, { read: 'any' }, {}];
    const result = ok(await call('pa24_route', { items: ITEMS, decisions: [
      { quote: B, line: LINE_B, read }, ...options.map(extra => ({ quote: A, line: LINE_A, read, ...extra })),
    ] }));
    expect(result.results.map(row => row.outcome)).toEqual(Array(5).fill('refused'));
    expect(result.results.at(-1).reason).toMatch(/采纳|没有|找不到|不存在/);
    expect(await counts(f)).toEqual(NOTHING);
  });

  it('先提交这条消息的分派项清单，再逐项接纳：每项一份决定、交办、授权和一条运行，并随即各启动一次', async () => {
    const { f, call } = await setup();
    const pinned = ok(await call('pa24_route', { items: ITEMS }));
    expect(pinned.items).toEqual([{ quote: A, role: 'calendar', title: '日程查询', state: 'undecided' }, { quote: B, role: 'tasks', title: '待办清单', state: 'undecided' }]);
    const decided = ok(await call('pa24_route', { decisions: [{ quote: A, note: '只读日程，不改日程', line: LINE_A }, { quote: B, line: LINE_B }] }));
    expect(decided.results.map(result => [result.quote, result.outcome, result.workId])).toEqual([
      [A, 'accepted', expect.stringMatching(/^pa24-work-calendar-[0-9a-f-]{36}$/)], [B, 'accepted', expect.stringMatching(/^pa24-work-tasks-[0-9a-f-]{36}$/)],
    ]);
    expect(decided.results.every(result => result.decisionId && result.mandateId)).toBe(true);
    expect(await counts(f)).toEqual({ ...NOTHING, routing_decision: 2, work_item: 2, work_mandate: 2, work_input: 2, run_launch: 2, routing_receipt: 1 });
    expect((await f.rows('select role, status, execution_mode, decision_id from pa24.work_item order by role')).map(row => [row.role, row.status, row.execution_mode, !!row.decision_id]))
      .toEqual([['calendar', 'running', 'worker', true], ['tasks', 'running', 'worker', true]]);

    // The mandate pins what the role definition grants: nobody declared tools or actions in the call. A
    // platform write is granted only where the owner's own words asked for it (#350), and nothing here did.
    const calendar = await mandateOf(f, decided.results[0].workId);
    // Each item started once, for its own child session (#350).
    expect(f.launches()).toBe(2);
    expect(f.launched.map(({ spec }) => spec.childId).sort()).toEqual(decided.results.map(result => result.workId).sort());
    expect(calendar.execution).toEqual({ kind: 'role', role: 'calendar', personaHash: expect.stringMatching(/^[0-9a-f]{64}$/), tools: ['pa24_work', 'pa24_memory', 'pa24_run'],
      skill: null, completionCriteria: WORKER_PROMPTS.calendar.doneCriteria });
    expect(calendar.access).toBe('item');
    expect(calendar.capabilities.map(row => row.name)).not.toContain('accepted_item_evidence');
    expect(calendar.capabilities).toEqual([
      { kind: 'pa24', name: 'calendar_busy', effect: 'read', recovery: 'ledger' },
      { kind: 'pa24', name: 'calendar_query', effect: 'read', recovery: 'ledger' },
    ]);
    expect(calendar.capabilities.filter(capability => capability.effect === 'write')).toEqual([]);
    const tasks = await mandateOf(f, decided.results[1].workId);
    expect(tasks.capabilities).toEqual(expect.arrayContaining([{ kind: 'pa24', name: 'task_list', effect: 'read', recovery: 'ledger' }]));
    expect(tasks.capabilities.filter(capability => capability.effect === 'write')).toEqual([]);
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
    expect(await counts(f)).toEqual({ ...NOTHING, routing_decision: 2, work_item: 2, work_mandate: 2, work_input: 2, run_launch: 2, routing_receipt: 1 });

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
    const delivered = await f.rt.repos.routingReceipts.deliveredTo('feishu', sent.messageId, receipt.delivery_identity);
    expect(delivered).toMatchObject(receipt);
    const members = await f.rt.repos.routingReceipts.members(delivered.id);
    expect(members.map(member => member.work_item_id).sort()).toEqual(accepted.results.map(result => result.workId).sort());
    expect(members.map(member => member.decision_item_id)).toEqual(accepted.results.map(result => result.decisionItemId));
    expect(await f.rt.repos.routingReceipts.deliveredTo('feishu', sent.messageId, 'app//someone-else')).toBeNull();
    expect(await f.rt.repos.routingReceipts.deliveredTo('feishu', sent.messageId, receipt.delivery_identity, 'another-generation')).toBeNull();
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

  it('接纳写了账、回执那一行却写不进去：两项一起不留——这一项答复为拒绝并说明原因，不建单、不启动；账本能写了再提交，照常接纳并列进回执', async () => {
    const { f, call } = await setup();
    ok(await call('pa24_route', { items: ITEMS }));
    const join = vi.spyOn(f.rt.repos.routingReceipts, 'join').mockRejectedValueOnce(new Error('账本写不进回执'));
    const first = ok(await call('pa24_route', { decisions: [{ quote: A, line: LINE_A }] })).results[0];
    expect(first).toMatchObject({ quote: A, outcome: 'refused', reason: '账本写不进回执' });
    expect(await counts(f)).toEqual(NOTHING);
    expect(await f.rows('select 1 as row from pa24.routing_receipt')).toEqual([]);
    expect(f.launches()).toBe(0);
    join.mockRestore();

    const again = ok(await call('pa24_route', { decisions: [{ quote: A, line: LINE_A }] })).results[0];
    expect(again.outcome).toBe('accepted');
    expect(await f.rows('select work_item_id, line from pa24.routing_receipt_member')).toEqual([{ work_item_id: again.workId, line: LINE_A }]);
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
    // The tool says the work was accepted; by the time it answers, the run admission has started it.
    expect(item).toMatchObject({ id: accepted.workId, instruction, completion_criteria: '列出今天到期的待办并注明清单', status: 'running', decision_id: expect.any(String), mandate_id: expect.any(String) });
    // Both started once: A when pa24_route accepted it, this one through the compatibility tool.
    expect(f.launches()).toBe(2);
    expect(f.launched.map(({ spec }) => spec.childId)).toContain(accepted.workId);

    const again = ok(await call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction }));
    expect(again.status).toBe('already-accepted');
    expect(again.accepted.map(entry => [entry.quote, entry.workId])).toEqual(expect.arrayContaining([[B, accepted.workId]]));
    expect(await counts(f)).toEqual({ ...NOTHING, routing_decision: 2, work_item: 2, work_mandate: 2, work_input: 2, run_launch: 2, routing_receipt: 1 });
    // The compatibility tool leaves the reply to the Lead: the receipt keeps the members and no text of its own.
    expect(await f.rows('select text from pa24.routing_receipt')).toEqual([{ text: null }]);
  });

  it('接单后的跟进步骤失败：接纳、授权与回执那一行都不留——同一笔写，一步失败整笔不算；错误答给模型，不启动；再说一次照常接下', async () => {
    const { f, call } = await setup();
    await call('pa24_route', { items: [ITEMS[1]] });
    const follow = f.rt.afterDelegation;
    f.rt.afterDelegation = async () => { throw new Error('跟进步骤失败'); };
    const failed = await call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction: '列出我今天到期的待办' });
    expect(JSON.stringify(failed)).toMatch(/跟进步骤失败/);
    expect(await f.rows('select 1 from pa24.work_item')).toEqual([]);
    expect(await counts(f)).toEqual(NOTHING);
    expect(f.launches()).toBe(0);

    // Nothing is on record as decided: said again, the item is taken as it would have been the first time — not
    // answered with a work item that failed.
    f.rt.afterDelegation = follow;
    const again = ok(await call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction: '列出我今天到期的待办' }));
    expect(again).toMatchObject({ status: 'queued' });
    expect(await counts(f)).toEqual({ ...NOTHING, routing_decision: 1, work_item: 1, work_mandate: 1, work_input: 1, routing_receipt: 1, run_launch: 1 });
    expect(f.launches()).toBe(1);
  });

  it('接单后的跟进步骤都成了、回执那一行却写不进去：接纳也不留——没有哪一项「接纳了却不在回执里」；错误答给模型，不启动；账本能写了再说一次照常接下', async () => {
    const { f, call } = await setup();
    await call('pa24_route', { items: [ITEMS[1]] });
    const join = vi.spyOn(f.rt.repos.routingReceipts, 'join').mockRejectedValueOnce(new Error('账本写不进回执'));
    const failed = await call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction: '列出我今天到期的待办' });
    expect(JSON.stringify(failed)).toMatch(/账本写不进回执/);
    expect(await f.rows('select 1 from pa24.work_item')).toEqual([]);
    expect(await f.rows('select 1 from pa24.routing_receipt_member')).toEqual([]);
    expect(f.launches()).toBe(0);
    expect(await counts(f)).toEqual(NOTHING);
    join.mockRestore();

    const again = ok(await call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction: '列出我今天到期的待办' }));
    expect(again).toMatchObject({ status: 'queued' });
    expect(await f.rows('select work_item_id from pa24.routing_receipt_member')).toEqual([{ work_item_id: again.workId }]);
  });

  it('接下了、还没轮到启动：交办在排队中，进展上写着「排队等待 Worker」——与接单、跟进步骤、回执是同一笔；这一笔失败就什么都不留', async () => {
    const { f, call } = await setup();
    await call('pa24_route', { items: [ITEMS[1]] });
    // The run admission has not started the work by the time the tool answers, as it has not when every slot is taken.
    const held = vi.spyOn(f.rt, 'acceptedWork').mockResolvedValue(undefined);
    const taken = ok(await call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction: '列出我今天到期的待办' }));
    expect(await f.rows('select id, status, progress from pa24.work_item')).toEqual([{ id: taken.workId, status: 'queued', progress: '排队等待 Worker' }]);
    expect(await f.rows('select work_item_id from pa24.routing_receipt_member')).toEqual([{ work_item_id: taken.workId }]);
    expect(f.launches()).toBe(0);
    held.mockRestore();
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
    expect(await counts(f)).toEqual({ ...NOTHING, routing_decision: 2, work_item: 2, work_mandate: 2, work_input: 2, run_launch: 2, routing_receipt: 2 });
  });

  it('到期之后这一回合才来提交或接纳：一律拒绝，不开新评估、不建单；到期前已接纳的照常回到原决定', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-09T10:00:00Z'));
    const { f, call } = await setup({ dispatchTickMs: 20 });
    const first = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] }));
    const accepted = { ...NOTHING, routing_decision: 1, work_item: 1, work_mandate: 1, work_input: 1, run_launch: 1, routing_receipt: 1 };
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
    await f.rt.workspacePreferences.update({ enabledWorkers: ['memo', 'calendar', 'tasks', 'reminders'] });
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
    expect(await counts(f)).toEqual({ ...NOTHING, routing_decision: 2, work_item: 2, work_mandate: 2, work_input: 2, run_launch: 2, routing_receipt: 1 });
  });
});

describe('这一回合握着的消息已不再是它的', () => {
  it('收件记录已被拒：不能再提交或接纳新项，已接纳的回到原决定，没有任何新增', async () => {
    const { f, call } = await setup();
    const first = ok(await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] }));
    const accepted = { ...NOTHING, routing_decision: 1, work_item: 1, work_mandate: 1, work_input: 1, run_launch: 1, routing_receipt: 1 };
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
    await f.rt.workspacePreferences.update({ enabledWorkers: ['memo', 'calendar', 'tasks', 'handwriting', 'skill', 'filing'] });
    const quotes = ['把这份手写稿整理成笔记', '再让周报 skill 生成本周周报', '再办一件没人能办的事', '最后把材料归档'];
    await ownerMessage(f, E, `${quotes[0]}，${quotes[1]}，${quotes[2]}，${quotes[3]}`);
    const { call } = await leadTurn(f);
    ok(await call('pa24_route', { items: [
      { quote: quotes[0], role: 'handwriting', title: '手写整理' }, { quote: quotes[1], role: 'skill', title: '周报' },
      { quote: quotes[2], role: 'nobody', title: '无人能办' }, { quote: quotes[3], role: 'filing', title: '归档' }] }));
    const decided = ok(await call('pa24_route', { decisions: quotes.map(quote => ({ quote, line: '受理' })) }));
    expect(decided.results.map(result => result.outcome)).toEqual(['refused', 'refused', 'refused', 'refused']);
    expect(decided.results[0].reason).toMatch(/请用 pa24_delegate 委派 handwriting/);
    expect(decided.results[1].reason).toMatch(/这一项交给受管业务 Skill：请在决定里用 skill 写明业务 Skill 的名字/);
    expect(decided.results[2].reason).toMatch(/未注册的 Worker 类型：nobody/);
    expect(decided.results[3].reason).toMatch(/「归档」已注册但业务能力尚未交付/);
    expect(await counts(f)).toEqual(NOTHING);
    expect(f.launches()).toBe(0);
  });

  it('只剩一项受管业务 Skill 待决定时，兼容工具也不接它：不建单、不启动', async () => {
    const f = await opened();
    await f.rt.workspacePreferences.update({ enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'] });
    await ownerMessage(f, E, '让周报 skill 生成本周周报');
    const { call } = await leadTurn(f);
    ok(await call('pa24_route', { items: [{ quote: '让周报 skill 生成本周周报', role: 'skill', title: '周报' }] }));
    const refused = await call('pa24_delegate', { worker: 'skill', skill: 'weekly-report', title: '周报', instruction: '生成本周周报' });
    expect(JSON.stringify(refused)).toMatch(/内联任务 skill 暂不经隔离消息入口委派/);
    expect(await counts(f)).toEqual(NOTHING);
    expect(f.launches()).toBe(0);
  });
});

describe('受管业务 Skill 经 pa24_route 分派（#350）', () => {
  const SKILL_TEXT = '列出我今天到期的待办', LINE = '到期待办：列出今天到期的待办';
  /** A managed business Skill installed and enabled in the workspace, which then allows it — as an owner does,
   * by the Skill's name in extraBusinessSkills — and the Lead's turn open on one request. */
  async function skillFixture(options, message = SKILL_TEXT) {
    const f = await opened();
    const skill = await managedSkill(f.rt.db, options);
    await f.rt.workspacePreferences.update({ enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'], extraBusinessSkills: [skill.entry.name] });
    await ownerMessage(f, E, message);
    return { f, skill, ...await leadTurn(f) };
  }
  /** One request, read as an item for a managed business Skill, and what the Lead decides for it. */
  const route = (call, decision = {}) => call('pa24_route', {
    items: [{ quote: SKILL_TEXT, role: 'skill', title: '到期待办' }], decisions: [{ quote: SKILL_TEXT, line: LINE, ...decision }],
  });

  it.each([
    [A + '，再', 'accepted'],
    ['今天最重要的三件事完成了吗？另外', 'refused'],
    ['今天采纳的第一项工作完成了吗？只看第一项。另外', 'refused'],
  ])('受管 Skill 只在其他分项明确且不涉及采纳核对时读取待办 %s', async (prefix, outcome) => {
    const { f, call, skill } = await skillFixture({ actions: ['calendar_query', 'task_list', 'task_create'] }, prefix + SKILL_TEXT);
    const [result] = ok(await route(call, { skill: skill.entry.name })).results;
    expect(result.outcome).toBe(outcome);
    if (outcome === 'refused') expect(await counts(f)).toEqual(NOTHING);
    else expect((await mandateOf(f, result.workId)).capabilities).toMatchObject([{ name: 'task_list', effect: 'read' }]);
  });

  it('分派项标为 skill、决定写明业务 Skill 名：接纳为同一交办上一条关联本决定与授权的 SkillRun，钉住启用版本与参数；完成标准取自 Skill 契约，授权是 Skill 声明的业务动作', async () => {
    const { f, call, skill } = await skillFixture();
    const decided = ok(await route(call, { skill: skill.entry.name, note: '只读待办，不改待办' }));
    const [result] = decided.results;
    expect(result).toMatchObject({ quote: SKILL_TEXT, outcome: 'accepted', workId: expect.stringMatching(/^pa24-work-skill-[0-9a-f-]{36}$/), decisionId: expect.any(String), mandateId: expect.any(String) });
    const [item] = await f.rows('select id, role, title, execution_mode, status, decision_id, mandate_id, child_session_id from pa24.work_item');
    expect(item).toMatchObject({ id: result.workId, role: 'skill', title: '到期待办', execution_mode: 'skill', decision_id: result.decisionId, mandate_id: result.mandateId, child_session_id: expect.stringMatching(/^pa24-skill-/) });
    expect(item.status).not.toBe('queued');

    // One Skill run, waiting at this work item when accepted: the entry session is its source, the request id names the decision.
    const [run] = await f.rows('select id, work_item_id, skill_id, version_id, source_session_id, session_id, mode, trial, request_id from pa24.skill_run');
    expect(run).toEqual({ id: expect.any(String), work_item_id: result.workId, skill_id: skill.entry.id, version_id: skill.version.id, source_session_id: f.access(),
      session_id: item.child_session_id, mode: 'business', trial: false, request_id: `dispatch:${result.decisionId}` });
    // The mandate pins the Skill's identity, parameters and version; nobody declared tools or actions in the call.
    const mandate = await mandateOf(f, result.workId);
    expect(mandate.execution).toEqual({ kind: 'skill', skill: { id: skill.entry.id, versionId: skill.version.id, packageHash: skill.version.package_data.hash, parameters: {} },
      completionCriteria: '标注清单来源' });
    expect(mandate.capabilities).toEqual([{ kind: 'pa24', name: 'task_list', effect: 'read', recovery: 'ledger' }]);
    expect(mandate.source).toMatchObject({ kind: 'feishu', sessionId: f.access() });
    expect((await f.rt.repos.routingDecisions.get(result.decisionId)).route_note).toBe('只读待办，不改待办');
    expect(await counts(f)).toEqual({ ...NOTHING, routing_decision: 1, work_item: 1, work_mandate: 1, run_launch: 1, routing_receipt: 1 });
    // One receipt to the owner, in the form a professional Worker's takes.
    expect(decided.receipt).toBe(`已安排交办：${LINE}（编号 ${result.workId}）`);
  });

  it('参数按 Skill 契约校验：缺必填参数、带未声明的参数、不是字段映射，都不接纳并说明，什么也不留下；补齐后参数钉在授权和运行里', async () => {
    const { f, call, skill } = await skillFixture({ parameters: { sourceId: { type: 'string', required: true }, limit: { type: 'integer', default: 20 } } });
    const refused = ok(await route(call, { skill: skill.entry.name, parameters: {} }));
    expect(refused.results[0]).toMatchObject({ quote: SKILL_TEXT, outcome: 'refused', reason: expect.stringMatching(/缺少必填参数：sourceId/) });
    expect(ok(await route(call, { skill: skill.entry.name, parameters: { sourceId: '清单甲', extra: 1 } })).results[0].reason).toMatch(/未知参数：extra/);
    expect(ok(await route(call, { skill: skill.entry.name, parameters: '清单甲' })).results[0].reason).toBe('parameters 须为字段映射。');
    expect(await counts(f)).toEqual({ ...NOTHING, routing_decision: 0, work_item: 0, work_mandate: 0, run_launch: 0, routing_receipt: 0 });
    expect(await f.rows('select 1 as row from pa24.skill_run')).toEqual([]);

    const accepted = ok(await route(call, { skill: skill.entry.name, parameters: { sourceId: '清单甲', limit: 5 } }));
    expect(accepted.results[0].outcome).toBe('accepted');
    const pinned = { id: skill.entry.id, versionId: skill.version.id, packageHash: skill.version.package_data.hash, parameters: { sourceId: '清单甲', limit: 5 } };
    expect((await mandateOf(f, accepted.results[0].workId)).execution).toEqual({ kind: 'skill', skill: pinned, completionCriteria: '标注清单来源' });
    const [run] = await f.rows('select snapshot from pa24.skill_run');
    expect(run.snapshot.parameters).toEqual({ sourceId: '清单甲', limit: 5 });
  });

  it('Lead 不能把工作交给的 Skill，各自说明原因：目录里没有、没放行、业务 Skill 没启用；每次被拒后账本里什么也没有', async () => {
    const { f, call, skill } = await skillFixture();
    expect(ok(await route(call, { skill: 'pa24-not-there' })).results[0].reason).toMatch(/「pa24-not-there」不在24私助的 Skill 目录里/);
    const allowed = f.rt.config.extraBusinessSkills;
    await f.rt.workspacePreferences.update({ extraBusinessSkills: [] });
    expect(ok(await route(call, { skill: skill.entry.name })).results[0].reason).toMatch(/未在 extraBusinessSkills 放行/);
    await f.rt.workspacePreferences.update({ extraBusinessSkills: allowed, enabledWorkers: ['memo', 'calendar', 'tasks'] });
    expect(ok(await route(call, { skill: skill.entry.name })).results[0].reason).toBe('业务 Skill（skill）未在配置中启用（enabledWorkers）。');
    expect(await counts(f)).toEqual(NOTHING);
    expect(await f.rows('select 1 as row from pa24.skill_run')).toEqual([]);

    // Allowed again, the same decision is accepted: the refusals left nothing behind.
    await f.rt.workspacePreferences.update({ enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'] });
    expect(ok(await route(call, { skill: skill.entry.name })).results[0].outcome).toBe('accepted');
  });

  it('分派给专业角色的项带上 skill 或 parameters：被拒并说明，这两个字段不会被悄悄忽略', async () => {
    const { f, call } = await setup();
    ok(await call('pa24_route', { items: ITEMS }));
    const decided = ok(await call('pa24_route', { decisions: [{ quote: A, line: LINE_A, skill: 'pa24-whatever' }, { quote: B, line: LINE_B, parameters: { a: 1 } }] }));
    for (const result of decided.results) expect(result.reason).toMatch(/这一项分派给专业 Worker「(calendar|tasks)」：skill 和 parameters 只用于 role 为 skill 的分派项/);
    expect(await counts(f)).toEqual(NOTHING);
    expect(f.launches()).toBe(0);
  });

  it('已禁用的受管业务 Skill、确定性模板和本地编程 Skill：都不经消息入口分派，说明是哪一种', async () => {
    const { f, call, skill: managed } = await skillFixture();
    const template = await managedSkill(f.rt.db, { name: 'weekly-rollup', displayName: '本周汇总', track: 'template', content: '汇总本周。' });
    const local = await managedSkill(f.rt.db, { name: 'code-refactor', displayName: '代码重构', mode: 'local', content: '重构这段代码。' });
    await f.rt.workspacePreferences.update({ enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'], extraBusinessSkills: [managed.entry.name, template.entry.name, local.entry.name] });
    await f.rt.repos.skills.change({ requestId: randomUUID(), requestHash: randomUUID(), op: 'disable', id: managed.entry.id, expectedRevision: managed.entry.revision });

    const reasons = [];
    for (const skill of [managed, template, local]) reasons.push(ok(await route(call, { skill: skill.entry.name })).results[0].reason);
    expect(reasons[0]).toMatch(/Skill 已禁用、删除或不存在/);
    expect(reasons[1]).toBe('「本周汇总」是确定性模板，不经消息入口分派。');
    expect(reasons[2]).toBe('「代码重构」是本地编程 Skill，不经消息入口分派。');
    expect(await counts(f)).toEqual(NOTHING);
    expect(await f.rows('select 1 as row from pa24.skill_run')).toEqual([]);
    expect(f.launches()).toBe(0);
  });
});

// #350: what a routed item may touch is fixed when it is accepted, item by item. A platform write rests on the
// owner's own words in their message; a read is narrowed to the source they named, where they named one.
describe('pa24_route 按项授权（#350）：写授权落在主人原话上，读授权可按登记来源收窄', () => {
  /** Two calendar sources and one to-do list, as the owner registered them; the personal calendar is the default. */
  const SOURCES = { version: 1, entries: [
    { id: 'cal-personal', domain: 'calendar', platform: 'feishu', name: '个人日历', purpose: 'personal', ownerId: 'owner', resourceKind: 'calendar', resourceId: 'cal_personal', filter: 'all', access: 'readwrite', enabled: true },
    { id: 'cal-team', domain: 'calendar', platform: 'feishu', name: '团队日历', purpose: 'company', ownerId: 'owner', resourceKind: 'calendar', resourceId: 'cal_team', filter: 'all', access: 'readwrite', enabled: true },
    { id: 'list-inbox', domain: 'todo', platform: 'feishu', name: '待办清单', purpose: 'personal', ownerId: 'owner', resourceKind: 'tasklist', resourceId: 'list_inbox', filter: 'all', access: 'readwrite', enabled: true },
  ], defaults: { calendar: 'cal-personal', todo: 'list-inbox' }, mappings: [], meetingDurationMinutes: null };
  const teamHash = sourceScopeFingerprint(SOURCES.entries[1]);
  const personalHash = sourceScopeFingerprint(SOURCES.entries[0]);
  const ASKED = '在团队日历上建一个复盘会';
  const MESSAGE = `查一下明天下午的日程，${ASKED}`;
  const ITEM = { quote: ASKED, role: 'calendar', title: '建复盘会' }, LINE = '建复盘会：在团队日历上建一个复盘会';
  const CALENDAR_WRITES = ['calendar_cancel', 'calendar_create', 'calendar_reminders', 'calendar_update'];
  const refused = result => { expect(result.outcome, JSON.stringify(result)).toBe('refused'); return result.reason; };
  async function routed(options = {}) {
    const f = await opened({ config: { sources: SOURCES }, ...options }); cleanup.push(() => f.cleanup());
    await ownerMessage(f, E, MESSAGE);
    return { f, ...await leadTurn(f) };
  }
  async function decide(call, decision, items = [ITEM]) {
    ok(await call('pa24_route', { items }));
    return ok(await call('pa24_route', { decisions: [{ quote: ASKED, line: LINE, ...decision }] })).results[0];
  }
  const grantsOf = async (f, workId) => (await mandateOf(f, workId)).capabilities;

  const invoice = '记个待办：核对发票，明天截止';
  it.each([
    ['memo', '查一下纪要', 'memo_find'], ['skill', '查一下纪要', 'memo_find'],
    ['skill', '列出今天到期的待办', 'task_list'], ['skill', '查一下明天下午的日程', 'calendar_query'],
  ])('试点交给 %s 办理「%s」，独立的待办仍可按原话创建', async (role, query, action) => {
    const f = await pilot({ sources: SOURCES });
    let skill;
    if (role === 'skill') {
      skill = (await managedSkill(f.rt.db, { actions: [action] })).entry.name;
      await f.rt.workspacePreferences.update({ enabledWorkers: ['memo', 'tasks', 'calendar', 'skill'], extraBusinessSkills: [skill] });
    }
    await ownerMessage(f, E, query + '，再' + invoice);
    const llm = f.ctx.get('llm'), read = llm.stream;
    vi.spyOn(llm, 'stream').mockImplementation(async function* (input) {
      if (input.system.includes('PA24_TODO_INTENT_V1')) return yield* modelResponse(requirementResponse(input, 'todoIntent'));
      if (input.system.includes('PA24_TODO_ASSIGNMENTS_V1')) return yield* modelResponse(requirementResponse(input, 'todoAssignments'));
      yield* read(input);
    });
    const { call } = await leadTurn(f);
    const { results } = ok(await call('pa24_route', {
      items: [{ quote: query, title: query, role }, { quote: invoice, title: '核对发票', role: 'tasks' }],
      decisions: [{ quote: query, line: query, skill },
        { quote: invoice, line: '核对发票', writes: [{ quote: invoice, domain: 'todo', action: 'task_create' }] }],
    }));
    expect(results.map(row => row.outcome), JSON.stringify(results)).toEqual(['accepted', 'accepted']);
    expect((await grantsOf(f, results[0].workId)).map(g => g.name)).toEqual([action]);
    expect((await grantsOf(f, results[1].workId)).filter(g => g.effect === 'write')).toMatchObject([
      { name: 'task_create', basis: { quote: invoice }, todoInstruction: { summary: '核对发票' } },
    ]);
  });

  it('试点不能把被识别为 other 的限定语当作日历项，借相邻原话写入', async () => {
    const f = await pilot({ sources: SOURCES }), quote = '只在研发清单';
    await ownerMessage(f, E, quote + '，' + invoice);
    const model = vi.spyOn(f.rt, 'interpretRequirement').mockResolvedValue(JSON.stringify({
      items: [{ kind: 'other', quote }, { kind: 'todo_write', quote: invoice }],
    }));
    const { call } = await leadTurn(f);
    const { results } = ok(await call('pa24_route', {
      items: [{ quote, title: quote, role: 'calendar' }, { quote: invoice, title: '核对发票', role: 'tasks' }],
      decisions: [{ quote: invoice, line: '核对发票', writes: [{ quote: invoice, domain: 'todo', action: 'task_create' }] }],
    }));
    expect(results[0].outcome).toBe('refused');
    expect(model).toHaveBeenCalledTimes(1);
    expect(await counts(f)).toEqual(NOTHING);
  });

  it.each([[ASKED, 'todo', 'calendar'], [invoice, 'calendar', 'todo']])('受管 Skill 同时声明两个域也只能按原话写入 %s', async (quote, wrong, domain) => {
    const f = await opened({ config: { sources: SOURCES } });
    const skill = (await managedSkill(f.rt.db, { actions: ['calendar_create', 'task_create'] })).entry.name;
    await f.rt.workspacePreferences.update({ enabledWorkers: ['calendar', 'tasks', 'skill'], extraBusinessSkills: [skill] });
    await ownerMessage(f, E, quote);
    const { call } = await leadTurn(f);
    const { results } = ok(await call('pa24_route', {
      items: [{ quote, role: 'skill', title: '创建' }],
      decisions: [wrong, domain].map(domain => ({ quote, line: '创建', skill, writes: [{ quote, domain }] })),
    }));
    expect(results.map(row => row.outcome), JSON.stringify(results)).toEqual(['refused', 'accepted']);
    expect((await grantsOf(f, results[1].workId)).filter(g => g.effect === 'write')).toMatchObject([
      { name: domain === 'todo' ? 'task_create' : 'calendar_create', basis: { quote } },
    ]);
  });

  it('待办查询不能请求写入或改查日历，补正后只读指定待办清单', async () => {
    const { f, call } = await setup({ config: { sources: SOURCES } }, B);
    const { results } = ok(await call('pa24_route', { items: [ITEMS[1]], decisions: [
      { quote: B, line: LINE_B, writes: [{ quote: B, domain: 'todo' }] },
      { quote: B, line: LINE_B, targets: { calendar: 'cal-team' } },
      { quote: B, line: LINE_B, targets: { todo: 'list-inbox' } },
    ] }));
    expect(results.map(row => row.outcome)).toEqual(['refused', 'refused', 'accepted']);
    expect(await grantsOf(f, results[2].workId)).toMatchObject(['task_get', 'task_list'].map(name =>
      ({ name, effect: 'read', targets: [{ domain: 'todo', sourceId: 'list-inbox' }] })));
  });

  it.each(['pa24_route', 'pa24_delegate'])('%s 只查研发清单，不能调换为个人清单或遗漏限定', async tool => {
    const quote = '只查研发清单';
    const team = { ...SOURCES.entries[2], id: 'list-team', name: '研发清单', purpose: 'project', resourceId: 'list_team' };
    const sources = { ...SOURCES, entries: [...SOURCES.entries, team] };
    const { f, call } = await setup({ stubLark: true, config: { sources } }, quote);
    const model = vi.spyOn(f.rt, 'interpretRequirement').mockResolvedValueOnce(JSON.stringify({ items: [{ kind: 'todo_read', quote, selector:'研发清单' }] }));
    const decide = targets => call('pa24_route', { decisions: [{ quote, line: LINE_B, targets }] });
    ok(await call('pa24_route', { items: [{ ...ITEMS[1], quote }] }));
    expect(ok(await decide({ todo: 'list-inbox' })).results[0].outcome).toBe('refused');
    expect(model).toHaveBeenCalledTimes(1);
    expect(await counts(f)).toEqual(NOTHING);
    const accepted = tool === 'pa24_route' ? ok(await decide()).results[0]
      : ok(await call(tool, { worker: 'tasks', title: '研发待办', instruction: quote }));
    expect(await grantsOf(f, accepted.workId)).toMatchObject(['task_get', 'task_list'].map(name =>
      ({ name, effect: 'read', targets: [{ domain: 'todo', sourceId: team.id }] })));
    expect(await f.rt.workerActions.run({ action: 'task_list', sourceId: 'list-inbox' }, f.agents.get(accepted.workId)))
      .toMatchObject({ status: 'rejected', businessExecuted: false });
    expect(await f.larkCalls()).toEqual([]);
  });

  it('查一下纪要不能作为新建待办的原话依据', async () => {
    const quote = '查一下纪要';
    const { f, call } = await setup({ config: { sources: SOURCES } }, quote);
    const { results } = ok(await call('pa24_route', { items: [{ ...ITEMS[1], quote }],
      decisions: [{ quote, line: '记录待办', writes: [{ domain: 'todo', quote }] }] }));
    expect(results[0].outcome).toBe('refused');
    expect(await counts(f)).toEqual(NOTHING);
  });

  it('主人原话要求改动的那一项：决定里用 writes 逐字引用那句原话，这一项才拿到该域的平台写授权——各带固定的目标与原话依据；没引用到的域仍然没有', async () => {
    const { f, call } = await routed();
    const decided = await decide(call, { writes: [{ domain: 'calendar', quote: ASKED }], targets: { calendar: '团队日历' } });
    expect(decided.outcome).toBe('accepted');
    const grants = await grantsOf(f, decided.workId);
    const basis = { quote: ASKED, start: MESSAGE.indexOf(ASKED), end: MESSAGE.length };
    expect(grants.filter(capability => CALENDAR_WRITES.includes(capability.name))).toEqual(CALENDAR_WRITES.map((name, index) => ({
      kind: 'pa24', name, effect: 'write', recovery: 'ledger', basis, targets: [{ domain: 'calendar', sourceId: 'cal-team', scopeHash: teamHash, registrationRevision: 1, capability: ['cancel', 'create', 'reminders', 'update'][index] }],
    })));
    // The same source, named by the owner, narrows the reads of that domain; the to-do writes are not this item's to make.
    expect(grants.find(capability => capability.name === 'calendar_query')).toEqual({ kind: 'pa24', name: 'calendar_query', effect: 'read', recovery: 'ledger', targets: [{ domain: 'calendar', sourceId: 'cal-team', scopeHash: teamHash, registrationRevision: 1, capability: 'read' }] });
    expect(grants.some(capability => capability.name === 'task_create')).toBe(false);
    // An aggregate that reads every calendar cannot honour the selected source.
    expect(grants.map(grant => grant.name)).toEqual(['calendar_busy', 'calendar_cancel', 'calendar_create', 'calendar_query', 'calendar_reminders', 'calendar_sources', 'calendar_update']);
  });

  it.each([
    ['reminders', '查一下提醒', ['digest_list', 'reminder_list', 'reminder_status']],
    ['memo', '查一下纪要', ['memo_find']],
    ['digest', '看一下规划', ['planning_context']],
    ['tasks', '查一下项目进展', ['project_progress', 'task_get', 'task_list', 'task_repeat_list', 'waiting_list']],
    ['calendar', '看一下今日概览', ['calendar_busy', 'calendar_query', 'calendar_sources', 'overview_today', 'plan_preview', 'plan_today', 'planning_context']],
  ])('%s 只授予已核实的读取动作，未分类动作和没有固定目标的写入不随角色进入交办授权', async (role, quote, reads) => {
    const f = await opened({ config: { enabledWorkers: [role] } });
    const current = f.rt.roles.get(role);
    f.rt.roles.register({ ...current, actions: { ...current.actions, new_operation: async () => ({}) } });
    await ownerMessage(f, E, quote);
    const { call } = await leadTurn(f);
    const [result] = ok(await call('pa24_route', { items: [{ quote, title: quote, role }], decisions: [{ quote, line: quote }] })).results;
    expect(result.outcome, JSON.stringify(result)).toBe('accepted');
    expect(await grantsOf(f, result.workId)).toEqual(reads.map(name => ({ kind: 'pa24', name, effect: 'read', recovery: 'ledger' })));
  });

  it('没写 targets：写目标取接纳时工作区的缺省来源，读不收窄', async () => {
    const { f, call } = await routed();
    const decided = await decide(call, { writes: [{ domain: 'calendar', quote: ASKED }] });
    const grants = await grantsOf(f, decided.workId);
    expect(grants.find(capability => capability.name === 'calendar_create').targets).toEqual([{ domain: 'calendar', sourceId: 'cal-personal', scopeHash: personalHash, registrationRevision: 1, capability: 'create' }]);
    expect(grants.find(capability => capability.name === 'calendar_query')).toEqual({ kind: 'pa24', name: 'calendar_query', effect: 'read', recovery: 'ledger' });
  });

  it('只写 targets、没写 writes：读收窄到那个来源，仍然没有平台写授权', async () => {
    const { f, call } = await routed();
    const decided = await decide(call, { targets: { calendar: 'cal-team' } });
    const grants = await grantsOf(f, decided.workId);
    expect(grants.find(capability => capability.name === 'calendar_query').targets).toEqual([{ domain: 'calendar', sourceId: 'cal-team', scopeHash: teamHash, registrationRevision: 1, capability: 'read' }]);
    expect(grants.filter(capability => CALENDAR_WRITES.includes(capability.name))).toEqual([]);
  });

  it('同一条消息里，查询项不能借另一项的写依据，写入项能引用本项中的短句', async () => {
    const { f, call } = await routed();
    const query = { ...ITEM, quote: '查一下明天下午的日程', title: '查日程' };
    const [read, write] = ok(await call('pa24_route', { items: [query, ITEM], decisions: [
      { quote: query.quote, line: query.title, writes: [{ domain: 'calendar', quote: ASKED }] },
      { quote: ASKED, line: LINE, writes: [{ domain: 'calendar', quote: '建一个复盘会' }] },
    ] })).results;
    expect(refused(read)).toContain('本项');
    expect(write.outcome).toBe('accepted');
    expect((await grantsOf(f, write.workId)).find(grant => grant.name === 'calendar_create').basis)
      .toEqual({ quote: '建一个复盘会', start: MESSAGE.indexOf('建一个复盘会'), end: MESSAGE.length });
    expect(await f.rows('select 1 from pa24.work_mandate')).toHaveLength(1);
  });

  it('两处相同文字以原消息中的区间判定，只有落在本项内的那一处能授予写入', async () => {
    const f = await opened({ config: { sources: SOURCES } });
    await ownerMessage(f, E, '上午建一个复盘会，下午建一个复盘会');
    const { call } = await leadTurn(f);
    const decision = occurrence => ({ quote: '下午建一个复盘会', writes: [{ domain: 'calendar', quote: '建一个复盘会', occurrence }] });
    const items = [{ ...ITEM, quote: '下午建一个复盘会' }];
    expect(refused(await decide(call, decision(1), items))).toContain('本项');
    expect(await counts(f)).toEqual(NOTHING);
    expect((await decide(call, decision(2), items)).outcome).toBe('accepted');
  });

  it('只读来源可以固定为读目标，缺少登记身份或没有写权限时不能授予写入', async () => {
    const read = { ...SOURCES.entries[1], access: 'read' };
    const unbound = { ...SOURCES.entries[0], ownerId: '' };
    const { f, call } = await routed({ config: { sources: { ...SOURCES, entries: [unbound, read, SOURCES.entries[2]] } } });
    const writes = [{ domain: 'calendar', quote: ASKED }];
    expect(refused(await decide(call, { writes }))).toContain('缺少登记身份');
    expect(refused(await decide(call, { writes, targets: { calendar: read.id } }))).toContain('仅登记为读取');
    expect(await counts(f)).toEqual(NOTHING);
    const accepted = await decide(call, { targets: { calendar: read.id } });
    expect(accepted.outcome).toBe('accepted');
    expect((await grantsOf(f, accepted.workId)).find(grant => grant.name === 'calendar_query').targets)
      .toEqual([{ domain: 'calendar', sourceId: read.id, scopeHash: sourceScopeFingerprint(read), registrationRevision: 1, capability: 'read' }]);
  });

  it('writes 引的原话不在主人这条消息里：这一项被拒并指回原话；域不是这个角色有平台写动作的域，同样被拒', async () => {
    const { f, call } = await routed();
    expect(refused(await decide(call, { writes: [{ domain: 'calendar', quote: '把周报发给客户' }] }))).toMatch(/原话里找不到「把周报发给客户」/);
    expect(refused(await decide(call, { writes: [{ domain: 'todo', quote: ASKED }] }))).toMatch(/没有 todo 的平台写动作/);
    expect(refused(await decide(call, { writes: 'calendar' }))).toMatch(/writes 须为数组/);
    expect(await counts(f)).toEqual(NOTHING);
  });

  it('targets 指到没登记的来源、或不是来源 ID／名称：这一项被拒并说明，不改用缺省来源', async () => {
    const { f, call } = await routed();
    expect(refused(await decide(call, { targets: { calendar: 'nope' } }))).toMatch(/明确指定的来源未登记/);
    // A source of a domain this item's role never writes is still checked when it is named: the Lead's decision is wrong as it stands.
    expect(refused(await decide(call, { targets: { todo: 'nope' } }))).toMatch(/明确指定的来源未登记/);
    expect(refused(await decide(call, { targets: { calendar: 7 } }))).toMatch(/targets\.calendar 须为来源 ID 或名称/);
    expect(refused(await decide(call, { targets: { mail: 'cal-team' } }))).toMatch(/targets 不认识业务域「mail」/);
    expect(await counts(f)).toEqual(NOTHING);
  });

  it('受管业务 Skill 的项同样按项授权：没凭主人原话拿到的写动作不授予，快照带 access 标记；域不是这个 Skill 有平台写动作的域，照旧被拒并说明', async () => {
    const f = await opened({ config: { sources: SOURCES } }); cleanup.push(() => f.cleanup());
    const skill = await managedSkill(f.rt.db, { actions: ['calendar_query', 'calendar_create'] });
    await f.rt.workspacePreferences.update({ enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'], extraBusinessSkills: [skill.entry.name] });
    await ownerMessage(f, E, MESSAGE);
    const { call } = await leadTurn(f);
    const skillItem = { quote: ASKED, role: 'skill', title: '建复盘会' };
    ok(await call('pa24_route', { items: [skillItem] }));
    const decideSkill = async decision => ok(await call('pa24_route', { decisions: [{ quote: ASKED, line: LINE, skill: skill.entry.name, ...decision }] })).results[0];
    // The Skill has no platform write of that domain: nothing could be written, whatever the owner asked.
    expect(refused(await decideSkill({ writes: [{ domain: 'calendar', quote: '查一下明天下午的日程' }] }))).toContain('本项');
    expect(refused(await decideSkill({ writes: [{ domain: 'todo', quote: ASKED }] }))).toMatch(/没有 todo 的平台写动作/);
    expect(await counts(f)).toEqual(NOTHING);
    // The owner's words asked for a write, but the decision did not hand it to this item: what the Skill
    // declares is narrowed to a read, as a professional role's would be.
    const decided = await decideSkill({});
    expect(decided.outcome).toBe('accepted');
    expect(await grantsOf(f, decided.workId)).toEqual([{ kind: 'pa24', name: 'calendar_query', effect: 'read', recovery: 'ledger' }]);
    expect((await mandateOf(f, decided.workId)).access).toBe('item');
  });

  it('受管业务 Skill 的项拿到写授权：Skill 声明了的该域写动作授予，带固定的目标与主人原话依据；读收窄到那个来源', async () => {
    const f = await opened({ config: { sources: SOURCES } }); cleanup.push(() => f.cleanup());
    const skill = await managedSkill(f.rt.db, { actions: ['calendar_query', 'calendar_create'] });
    await f.rt.workspacePreferences.update({ enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'], extraBusinessSkills: [skill.entry.name] });
    await ownerMessage(f, E, MESSAGE);
    const { call } = await leadTurn(f);
    ok(await call('pa24_route', { items: [{ quote: ASKED, role: 'skill', title: '建复盘会' }] }));
    const decided = ok(await call('pa24_route', { decisions: [{ quote: ASKED, line: LINE, skill: skill.entry.name, writes: [{ domain: 'calendar', quote: ASKED }], targets: { calendar: '团队日历' } }] })).results[0];
    expect(decided.outcome).toBe('accepted');
    const basis = { quote: ASKED, start: MESSAGE.indexOf(ASKED), end: MESSAGE.length };
    expect(await grantsOf(f, decided.workId)).toEqual([
      { kind: 'pa24', name: 'calendar_create', effect: 'write', recovery: 'ledger', basis, targets: [{ domain: 'calendar', sourceId: 'cal-team', scopeHash: teamHash, registrationRevision: 1, capability: 'create' }] },
      { kind: 'pa24', name: 'calendar_query', effect: 'read', recovery: 'ledger', targets: [{ domain: 'calendar', sourceId: 'cal-team', scopeHash: teamHash, registrationRevision: 1, capability: 'read' }] },
    ]);
  });

  it('兼容工具 pa24_delegate 接下待办查询也只取得逐项读取权限', async () => {
    const { f, call } = await setup();
    await call('pa24_route', { items: ITEMS, decisions: [{ quote: A, line: LINE_A }] });
    const accepted = ok(await call('pa24_delegate', { worker: 'tasks', title: '待办清单', instruction: '列出今天到期的待办' }));
    const mandate = await mandateOf(f, accepted.workId);
    expect(mandate.access).toBe('item');
    expect(mandate.capabilities).toEqual(['task_get', 'task_list'].map(name => ({ kind: 'pa24', name, effect: 'read', recovery: 'ledger' })));
    for (const action of ['task_create', 'project_create'])
      expect(await f.rt.workerActions.run({ action }, f.agents.get(accepted.workId))).toMatchObject({ status: 'rejected', businessExecuted: false });
  });

  it.each([[ASKED, 'calendar', 'calendar_create'], [invoice, 'tasks', 'task_create']])(
    '非试点兼容委派仍按原角色接纳明确写入 %s', async (quote, worker, action) => {
      const { f, call } = await setup({ config: { sources: SOURCES } }, quote);
      ok(await call('pa24_route', { items: [{ quote, role: worker, title: '创建' }] }));
      const { workId } = ok(await call('pa24_delegate', { worker, title: '创建', instruction: quote }));
      const mandate = await mandateOf(f, workId);
      expect(mandate.access).toBeUndefined();
      expect(mandate.capabilities).toContainEqual({ kind: 'pa24', name: action, effect: 'write', recovery: 'ledger' });
    });
});

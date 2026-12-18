// Superagent dispatch core, first phase, on the real Loader, a native Session and a SQLite workspace. Only
// the model and the Feishu platform are controlled: a scripted model and the fake transport. This file is the
// phase's acceptance file: the isolated message entry and its two tools (#349), the executors it starts
// work with, the owner's follow-ups to work under way, and what each item's own authorization lets its executor
// do (#350). The business actions here reach the stub lark-cli, so what was asked of the platform is on record.
// Hand-back joins it with #350 as well, and so do the samples it leaves for the recovery tickets.
import { afterEach, expect, it } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { managedSkillMarkdown } from '../helpers/superagent-dispatch.mjs';
import { exportSamples, nativeInputsOf, readExecutorSample, sessionEvents } from '../helpers/executor-samples.mjs';
import { DAY, LINE_A, LINE_B, OWNER_TEXT, QUOTE_A, QUOTE_B, SOURCES, SUPPLEMENT, event, platformMessageOf, routingBoot, textBlocks, textOf, toolAnswers } from '../helpers/routing-e2e.mjs';

const cleanup = [];
const boot = routingBoot(cleanup);
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

it('入口打开：主人的一条消息经评估，Lead 用 pa24_route 接纳两项，主人收到一条合并接纳回执；两项随即各启动一次、带着主人原话跑完，结果分别回到主人', async () => {
  const { host, llm, rows, count, inject } = await boot({ entry: true, script: { mode: 'dispatch', leadRequestText: QUOTE_B, leadReply: '已经安排好了。',
    leadTool: { name: 'pa24_route', input: {
      items: [{ quote: QUOTE_A, role: 'calendar', title: '日程查询' }, { quote: QUOTE_B, role: 'tasks', title: '待办清单' }],
      decisions: [{ quote: QUOTE_A, note: '只读日程，不改日程', line: LINE_A }, { quote: QUOTE_B, line: LINE_B }] } },
    workerTool: { name: 'pa24_run', input: { action: 'progress', stage: '已读到主人原话', completed: '确认要办的事项', next: '答复' } }, workerReply: '已按主人原话办完。' } });
  await inject('om_route_e');
  const state = await host.waitUntil(s => (s.outbox ?? []).some(o => o.dedup_key === 'reply:om_route_e:1' && o.status === 'sent'), { label: '接纳回执', timeoutMs: 120_000 });

  const work = rows('select id, role, status, decision_id, mandate_id from pa24_work_item order by role');
  expect(work.map(row => [row.role, !!row.decision_id, !!row.mandate_id])).toEqual([['calendar', true, true], ['tasks', true, true]]);
  // One message to the owner for the Lead's turn, and it is the acceptance receipt of both items, not the Lead's output.
  const replies = state.outbox.filter(row => row.dedup_key.startsWith('reply:om_route_e:'));
  expect(replies.map(row => row.dedup_key)).toEqual(['reply:om_route_e:1']);
  expect(textOf(replies[0])).toBe(`已安排 2 项交办：\n1. ${LINE_A}（编号 ${work[0].id}）\n2. ${LINE_B}（编号 ${work[1].id}）`);

  // One event, one evaluation, a decision and a mandate per item, one receipt.
  expect(count('trigger_event')).toBe(1);
  expect(rows('select seq, status, reason from pa24_routing_eval')).toEqual([{ seq: 1, status: 'closed', reason: 'answered' }]);
  expect(rows("select role, kind from pa24_routing_decision d join pa24_work_item w on w.id = d.work_item_id order by role")).toEqual([{ role: 'calendar', kind: 'accept' }, { role: 'tasks', kind: 'accept' }]);
  expect(count('work_mandate')).toBe(2);
  expect(count('routing_receipt')).toBe(1);
  expect(count('routing_receipt_member')).toBe(2);

  // Each item started once on the host, under its first input's identifier, and ran to its result.
  await host.waitUntil(s => work.every(item => (s.work ?? []).some(row => row.id === item.id && row.status === 'completed')), { label: '两项交办完成', timeoutMs: 120_000 });
  const launches = rows('select executor, run_id, work_item_id, status, native_message_id from pa24_run_launch order by work_item_id');
  expect(launches.map(row => [row.executor, row.work_item_id, row.status])).toEqual([['worker', work[0].id, 'accepted'], ['worker', work[1].id, 'accepted']]);
  expect(new Set(launches.map(row => row.native_message_id)).size).toBe(2);
  for (const launch of launches) expect(launch.native_message_id).toBeTruthy();
  expect(rows('select execution_id, run_id, status, native_message_id from pa24_worker_run_input order by run_id').map(row => row.status)).toEqual(['adopted', 'adopted']);
  expect(count('worker_run')).toBe(2);
  const settled = await host.waitUntil(s => work.every(item => (s.outbox ?? []).some(row => row.dedup_key.startsWith(`workitem:${item.id}:result`) && row.status === 'sent')), { label: '结果送达', timeoutMs: 120_000 });
  for (const item of work) expect(settled.outbox.filter(row => row.dedup_key.startsWith(`workitem:${item.id}:result`) && row.status === 'sent')).toHaveLength(1);

  // The Lead's real model request offered the tool and carried the routing instructions; each Worker's first
  // request carried the owner's whole message, this item's own words and the routing note after them.
  const lead = llm.log.filter(request => request.tools.includes('pa24_route'));
  expect(lead.length).toBeGreaterThan(0);
  for (const request of lead) expect(request.system).toContain('## 24私助：分派主人消息（pa24_route）');
  // Closed by what may be dispatched to, as the configuration stands: the three professional Workers switched on, no business Skill.
  expect(lead[0].system).toContain('\n可分派的执行方（按当前配置）：\n- 专业 Worker：memo（备忘整理）、calendar（日程编排）、tasks（待办管理）');
  expect(lead[0].system).not.toContain('- 受管业务 Skill：');
  const workers = llm.log.filter(request => request.tools.includes('pa24_work') && !request.tools.includes('pa24_route'));
  expect(workers.length).toBeGreaterThan(0);
  // Every request of one Worker carries that Worker's first input as its first user message.
  const firstInputs = [...new Set(workers.map(request => (request.inputs[0].content ?? []).filter(block => block.type === 'text').map(block => block.text).join('\n')))];
  expect(firstInputs).toHaveLength(2);
  const [calendar, tasks] = [QUOTE_A, QUOTE_B].map(quote => firstInputs.find(text => text.includes(`本项原文依据：「${quote}」`)));
  for (const [name, text, quote] of [['日程', calendar, QUOTE_A], ['待办', tasks, QUOTE_B]]) {
    const words = text.indexOf(OWNER_TEXT), basis = text.indexOf(`本项原文依据：「${quote}」`);
    expect(words, `${name}：主人原话全文`).toBeGreaterThanOrEqual(0);
    expect(basis, `${name}：本项原文依据`).toBeGreaterThan(words);
  }
  expect(calendar).toContain('路由注记：只读日程，不改日程');
  expect(tasks).not.toContain('路由注记：');
}, 600_000);

it('入口关着（产品默认）：主人消息照旧直接交给接入会话并得到答复；Lead 的工具里没有 pa24_route，系统提示里没有路由说明，账本里没有事件和评估', async () => {
  const answer = '今天到期的待办有两项；明天下午没有日程。';
  const { host, llm, rows, count, inject } = await boot({ entry: false, script: { steps: [{ text: answer }] } });
  await inject('om_legacy_e');
  const state = await host.waitUntil(s => (s.outbox ?? []).some(o => o.dedup_key === 'reply:om_legacy_e:1' && o.status === 'sent'), { label: '答复', timeoutMs: 120_000 });
  expect(textOf(state.outbox.find(row => row.dedup_key === 'reply:om_legacy_e:1'))).toBe(answer);

  expect(llm.log.length).toBeGreaterThan(0);
  for (const request of llm.log) {
    expect(request.tools).not.toContain('pa24_route');
    expect(request.system).not.toContain('pa24_route');
    expect(request.system).not.toContain('可分派的执行方');
  }
  for (const table of ['trigger_event', 'routing_eval', 'routing_decision', 'work_item', 'work_mandate']) expect(count(table), table).toBe(0);
  expect(rows("select event_id, status from pa24_inbox where event_id = 'om_legacy_e'")).toEqual([{ event_id: 'om_legacy_e', status: 'delivered' }]);
}, 600_000);

it('入口打开：一项交给受管业务 Skill——Lead 在决定里指明业务 Skill，Skill 运行经运行准入启动一次、带着主人原话跑完，结果回到主人；原生会话、来源、输入和运行可回查', async () => {
  const text = '下班前把到期待办列出来，标上来源', quote = '把到期待办列出来', line = '到期待办：列出今天到期的待办', result = '今天到期的待办有两项，均来自「工作」清单。';
  const opened = await boot({ entry: true, text, script: { steps: [] } });
  const { host, llm, rows, count, inject, scriptPath, binding } = opened;
  // As the owner does it: a managed business Skill installed and enabled from the Skill page, then allowed for dispatch.
  const command = payload => host.api('action', { type: 'skill.change', workspaceBinding: binding, requestId: randomUUID(), ...payload });
  const created = (await command({ op: 'save', displayName: '到期待办', markdown: managedSkillMarkdown() })).entry;
  const entry = (await command({ op: 'publish', id: `managed:${created.id}`, expectedRevision: created.revision, confirm: true })).entry;
  await host.api('action', { type: 'workspace.config-update', workspaceBinding: binding, config: { enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'], extraBusinessSkills: [entry.name] } });
  await writeFile(scriptPath, JSON.stringify({ mode: 'dispatch', leadRequestText: quote, leadReply: '已经安排好了。',
    leadTool: { name: 'pa24_route', input: { items: [{ quote, role: 'skill', title: '到期待办' }], decisions: [{ quote, line, skill: entry.name, note: '只读待办，不改待办' }] } },
    skillReply: result }));
  await inject('om_route_skill');
  const state = await host.waitUntil(s => (s.outbox ?? []).some(o => o.dedup_key === 'reply:om_route_skill:1' && o.status === 'sent'), { label: '接纳回执', timeoutMs: 120_000 });

  // One work item for the Skill, bound to its decision and mandate, and one Skill run waiting at it.
  const work = rows('select id, role, execution_mode, decision_id, mandate_id, child_session_id from pa24_work_item');
  expect(work).toHaveLength(1);
  expect([work[0].role, work[0].execution_mode, !!work[0].decision_id, !!work[0].mandate_id]).toEqual(['skill', 'skill', true, true]);
  const [run] = rows('select id, work_item_id, skill_id, version_id, source_session_id, session_id, mode, request_id from pa24_skill_run');
  const [trigger] = rows('select session_id, route_key from pa24_trigger_event');
  expect(run).toEqual({ id: expect.any(String), work_item_id: work[0].id, skill_id: created.id, version_id: entry.active_version, source_session_id: trigger.session_id,
    session_id: work[0].child_session_id, mode: 'business', request_id: `dispatch:${work[0].decision_id}` });
  expect(textOf(state.outbox.find(row => row.dedup_key === 'reply:om_route_skill:1'))).toBe(`已安排交办：${line}（编号 ${work[0].id}）`);
  expect(count('run_launch')).toBe(1);

  // The run started once under its own id, and its first input was taken once by the host.
  await host.waitUntil(() => rows('select status from pa24_skill_run')[0].status === 'completed', { label: 'Skill 运行完成', timeoutMs: 120_000 });
  const [claim] = rows('select id, executor, run_id, work_item_id, status, native_message_id from pa24_run_launch');
  expect([claim.executor, claim.run_id, claim.work_item_id, claim.status, claim.id === run.id]).toEqual(['skill', run.id, work[0].id, 'accepted', true]);
  expect(claim.native_message_id).toBeTruthy();
  const inputs = rows('select run_id, session_id, message_id, accepted from pa24_skill_run_input');
  expect(inputs).toEqual([{ run_id: run.id, session_id: run.session_id, message_id: claim.native_message_id, accepted: 1 }]);
  expect(count('worker_run')).toBe(0);
  // The result goes back to the owner, at the identity fixed when the message arrived.
  const settled = await host.waitUntil(s => (s.outbox ?? []).some(row => row.dedup_key.startsWith(`workitem:${work[0].id}:result`) && row.status === 'sent'), { label: '结果送达', timeoutMs: 120_000 });
  const results = settled.outbox.filter(row => row.dedup_key.startsWith(`workitem:${work[0].id}:result`) && row.status === 'sent');
  expect(results).toHaveLength(1);
  expect(textOf(results[0])).toBe(`「到期待办」已完成：\n${result}`);

  // The Lead was shown the Skill it may name; the Skill run's first request opened with the owner's words and
  // closed with the routing note, the Skill's own text between them.
  const lead = llm.log.filter(request => request.tools.includes('pa24_route'));
  expect(lead.length).toBeGreaterThan(0);
  expect(lead[0].system).toContain(`- 受管业务 Skill：${entry.name}（到期待办）——列出到期待办；参数：无`);
  const runs = llm.log.filter(request => (request.inputs ?? []).some(message => (message.content ?? []).some(block => block.type === 'text' && block.text === `[24PA skill run: ${run.id}]`)));
  expect(runs.length).toBeGreaterThan(0);
  // The host's relay opens the input with a line of its own; the run's marker follows it as a block of its own.
  const blocks = runs[0].inputs[0].content.filter(block => block.type === 'text').map(block => block.text);
  const marker = blocks.indexOf(`[24PA skill run: ${run.id}]`);
  expect(marker).toBeGreaterThan(-1);
  const first = blocks[marker + 1], words = first.indexOf(text), basis = first.indexOf(`本项原文依据：「${quote}」`), instruction = first.indexOf('任务指令：');
  expect(first.slice(0, words).trimEnd()).toBe('执行一次交办运行：到期待办\n主人原话（本次交办的依据，逐字保留；Skill 的文字不替代本人授权）：');
  expect([basis > words, instruction > basis, first.includes('列出今天到期的待办。'), first.trimEnd().endsWith('路由注记：只读待办，不改待办')]).toEqual([true, true, true, true]);
  // The Skill worker's session is the work item's child of the entry session.
  expect(runs[0].tools).not.toContain('pa24_route');
}, 600_000);


it('入口打开：主人的补充归到已在办的交办——引用原消息、引用合并回执各只澄清一次，两项都没有收到；主人选定后原话交给那一项的运行并被采用；引用它的最终结果只新增 1 条接续运行；评估、交办、授权都没有新增', async () => {
  // Both Workers' first turns stay open until released, so the owner's supplement reaches work still under way.
  let release; const held = new Promise(resolve => { release = resolve; });
  const { host, llm, rows, count, inject } = await boot({ entry: true, beforeReply: async body => {
    const last = (body.messages ?? []).at(-1), tools = (body.tools ?? []).map(tool => tool.name);
    if (tools.includes('pa24_work') && last?.role === 'user' && (last.content ?? []).some(block => block.type === 'tool_result')) await held;
  }, script: { mode: 'dispatch', leadRequestText: QUOTE_B, leadReply: '已经安排好了。',
    leadTool: { name: 'pa24_route', input: {
      items: [{ quote: QUOTE_A, role: 'calendar', title: '日程查询' }, { quote: QUOTE_B, role: 'tasks', title: '待办清单' }],
      decisions: [{ quote: QUOTE_A, note: '只读日程，不改日程', line: LINE_A }, { quote: QUOTE_B, line: LINE_B }] } },
    workerTool: { name: 'pa24_run', input: { action: 'progress', stage: '已读到主人原话', completed: '确认要办的事项', next: '答复' } }, workerReply: '已按主人原话办完。',
    // Once a Worker's inputs hold the supplement, its reply is the one that keeps to the owner's constraint.
    workerReplyWhen: { includes: `[本人补充] ${SUPPLEMENT}`, text: `按「${SUPPLEMENT}」筛选：明天 15:00 产品评审。` } } });
  const inputsOf = id => rows('select i.status, i.adopted_turn, i.scope from pa24_worker_run_input i join pa24_worker_run r on r.id = i.run_id where r.work_item_id = ? order by i.created_at', id);
  const runsOf = id => rows('select count(*) as n from pa24_worker_run where work_item_id = ?', id)[0].n;
  const sent = dedupKey => host.waitUntil(() => rows('select status from pa24_outbox where dedup_key = ?', dedupKey).some(row => row.status === 'sent'), { label: `${dedupKey} 送达`, timeoutMs: 120_000 });
  const waitingOnModel = request => request.tools.includes('pa24_work') && (request.inputs?.at(-1)?.content ?? []).some(block => block.type === 'tool_result');

  await inject('om_follow_e', { messageId: 'om_msg_e' });
  await sent('reply:om_follow_e:1');
  const receipt = platformMessageOf(rows, 'reply:om_follow_e:1');
  const [a, b] = rows('select id, role from pa24_work_item order by role');
  expect([a.role, b.role]).toEqual(['calendar', 'tasks']);
  // Each Worker took its first input and is waiting on its model.
  await host.waitUntil(() => llm.log.filter(waitingOnModel).length === 2, { label: '两项都在进行', timeoutMs: 120_000 });

  // A supplement quoting the original message: it may belong to either item, so the owner is asked — once.
  const supplement = SUPPLEMENT;
  await inject('om_follow_f', { text: supplement, messageId: 'om_msg_f', parentMessageId: 'om_msg_e' });
  await sent('clarify:om_follow_f');
  // The same, quoting the merged receipt.
  await inject('om_follow_f2', { text: supplement, messageId: 'om_msg_f2', parentMessageId: receipt });
  await sent('clarify:om_follow_f2');
  expect(rows("select dedup_key, message_id from pa24_outbox where dedup_key like 'clarify:%' order by dedup_key").map(row => [row.dedup_key, !!row.message_id]))
    .toEqual([['clarify:om_follow_f', true], ['clarify:om_follow_f2', true]]);
  expect(textOf(rows("select content from pa24_outbox where dedup_key = 'clarify:om_follow_f'")[0]))
    .toBe(`你回复的那条消息对应 2 项交办，请回复本消息并写明是哪一项（事项名或编号）：\n1. 日程查询——「${QUOTE_A}」（编号 ${a.id}）\n2. 待办清单——「${QUOTE_B}」（编号 ${b.id}）`);
  // Each was offered to both items and decided for neither; neither Worker was handed anything.
  const offered = rows("select t.origin_event_id, w.role from pa24_trigger_disposition d join pa24_trigger_event t on t.id = d.trigger_id join pa24_work_item w on w.id = d.work_item_id where d.kind = 'offered' order by t.origin_event_id, w.role");
  expect(offered).toEqual([{ origin_event_id: 'om_follow_f', role: 'calendar' }, { origin_event_id: 'om_follow_f', role: 'tasks' }, { origin_event_id: 'om_follow_f2', role: 'calendar' }, { origin_event_id: 'om_follow_f2', role: 'tasks' }]);
  expect(count('routing_decision', "where kind = 'attach'")).toBe(0);
  // Each still has only the input it started with.
  expect([inputsOf(a.id).length, inputsOf(b.id).length]).toEqual([1, 1]);
  expect(rows("select event_id, status, request_id from pa24_inbox where event_id like 'om_follow_f%' order by event_id"))
    .toEqual([{ event_id: 'om_follow_f', status: 'delivered', request_id: 'clarify:om_follow_f' }, { event_id: 'om_follow_f2', status: 'delivered', request_id: 'clarify:om_follow_f2' }]);
  // Each question's own message id leads back to the message it asks about.
  expect(rows("select kind, inbox_event_id from pa24_message_route where kind = 'clarify' order by inbox_event_id"))
    .toEqual([{ kind: 'clarify', inbox_event_id: 'om_follow_f' }, { kind: 'clarify', inbox_event_id: 'om_follow_f2' }]);

  // The owner answers the first question by quoting it: the original words, found again by the question's message id, go to the item they named.
  await inject('om_follow_proposal', { text: '改成第一个', messageId: 'om_msg_proposal', parentMessageId: platformMessageOf(rows, 'clarify:om_follow_f') });
  await sent('clarify:om_follow_proposal');
  const suggested = rows("select content from pa24_outbox where dedup_key = 'clarify:om_follow_proposal'")[0];
  expect(textOf(suggested)).toContain('先核对第 1 项');
  expect([inputsOf(a.id).length, inputsOf(b.id).length]).toEqual([1, 1]);
  expect(count('routing_decision', "where kind = 'attach'")).toBe(0);
  expect(llm.log.filter(entry => entry.workChoice)).toMatchObject([{ tools:[], toolResults:[] }]);
  await inject('om_follow_answer', { text: a.id, messageId: 'om_msg_answer', parentMessageId: platformMessageOf(rows, 'clarify:om_follow_proposal') });
  await host.waitUntil(() => inputsOf(a.id).length === 2, { label: '补充交给日程', timeoutMs: 120_000 });
  expect(inputsOf(b.id)).toHaveLength(1);
  expect(count('routing_decision', "where kind = 'attach'")).toBe(1);
  release();
  await host.waitUntil(() => rows('select status from pa24_work_item').length === 2 && rows('select status from pa24_work_item').every(row => row.status === 'completed'), { label: '两项完成', timeoutMs: 120_000 });

  // Received once and adopted once by the schedule Worker's running session; the to-do Worker never saw it; no run was added.
  const aInputs = inputsOf(a.id);
  expect(aInputs.map(row => row.status)).toEqual(['adopted', 'adopted']);
  expect(Number.isInteger(aInputs[1].adopted_turn)).toBe(true);
  expect(JSON.parse(aInputs[1].scope).ownerInput).toEqual({ kind: 'feishu', sourceId: 'om_follow_f', authority: expect.any(String), messages: [{ id: 'om_follow_f', text: supplement }] });
  expect(inputsOf(b.id).map(row => row.status)).toEqual(['adopted']);
  expect([runsOf(a.id), runsOf(b.id)]).toEqual([1, 1]);
  // Only the schedule Worker's session was shown it: the owner's words as they wrote them, then what they wrote while choosing.
  const handed = llm.log.filter(request => (request.inputs ?? []).some(message => textBlocks(message).some(text => text.includes('[本人补充]'))));
  expect(handed.length).toBeGreaterThan(0);
  const words = [...new Set(handed.flatMap(request => request.inputs).flatMap(textBlocks).filter(text => text.includes('[本人补充]')))];
  expect(words).toHaveLength(1);
  expect(words[0]).toContain(`[本人补充] ${supplement}\n[主人在选择时写道] 改成第一个\n${a.id}\n\n[路由依据：主人回复澄清消息，选定事项「日程查询」]`);
  expect(handed.every(request => textBlocks(request.inputs[0]).join('\n').includes(`本项原文依据：「${QUOTE_A}」`))).toBe(true);
  expect(rows("select t.origin_event_id, d.kind, w.role from pa24_trigger_disposition d join pa24_trigger_event t on t.id = d.trigger_id join pa24_work_item w on w.id = d.work_item_id where d.kind in ('decision', 'reached') and t.origin_event_id <> 'om_follow_e' order by t.origin_event_id, d.kind"))
    .toEqual([
      { origin_event_id: 'om_follow_answer', kind: 'decision', role: 'calendar' }, { origin_event_id: 'om_follow_answer', kind: 'reached', role: 'calendar' },
      { origin_event_id: 'om_follow_f', kind: 'decision', role: 'calendar' }, { origin_event_id: 'om_follow_f', kind: 'reached', role: 'calendar' },
      { origin_event_id: 'om_follow_proposal', kind: 'decision', role: 'calendar' }, { origin_event_id: 'om_follow_proposal', kind: 'reached', role: 'calendar' },
    ]);
  expect(rows("select status from pa24_inbox where event_id = 'om_follow_answer'")).toEqual([{ status: 'delivered' }]);

  // The reply that kept to the owner's constraint is the one the owner got from the run that adopted it, in the turn that adopted it.
  await host.waitUntil(() => rows("select status from pa24_outbox where dedup_key like ?", `workitem:${a.id}:result:%`).length === 1 && rows("select status from pa24_outbox where dedup_key like ?", `workitem:${a.id}:result:%`)[0].status === 'sent', { label: '日程结果送达', timeoutMs: 120_000 });
  const [firstResult] = rows("select dedup_key, content from pa24_outbox where dedup_key like ? order by created_at", `workitem:${a.id}:result:%`);
  expect(textOf(firstResult)).toBe(`「日程查询」已完成：\n按「${supplement}」筛选：明天 15:00 产品评审。`);
  // The scripted model gives that reply only to a request whose inputs hold the supplement, and the turn that
  // ended with it is the turn that adopted the supplement or a later one.
  expect(Number.isInteger(aInputs[1].adopted_turn)).toBe(true);
  expect(Number(firstResult.dedup_key.match(/:result:t(\d+)/)[1])).toBeGreaterThanOrEqual(aInputs[1].adopted_turn);
  const result = rows("select message_id from pa24_outbox where dedup_key like ? and status = 'sent'", `workitem:${a.id}:result:%`)[0];
  await inject('om_follow_result', { text: '按时间顺序再给我一份', messageId: 'om_msg_result', parentMessageId: result.message_id });
  await host.waitUntil(() => runsOf(a.id) === 2 && rows('select status from pa24_work_item where id = ?', a.id)[0].status === 'completed', { label: '接续一次', timeoutMs: 120_000 });
  await host.waitUntil(() => rows("select status from pa24_outbox where dedup_key like ?", `workitem:${a.id}:result:%`).length === 2 && rows("select status from pa24_outbox where dedup_key like ?", `workitem:${a.id}:result:%`).every(row => row.status === 'sent'), { label: '接续结果送达', timeoutMs: 120_000 });
  expect(inputsOf(a.id).map(row => row.status)).toEqual(['adopted', 'adopted', 'adopted']);

  // All along: one message evaluated, two work items, two mandates. Every supplement is an attach decision on the item's own mandate, without an evaluation.
  expect(count('routing_eval')).toBe(1);
  expect([count('work_item'), count('work_mandate')]).toEqual([2, 2]);
  expect(count('trigger_event')).toBe(6);
  expect(rows("select t.origin_event_id, d.reason_code, w.role, d.mandate_id = w.mandate_id as own_mandate, d.eval_id from pa24_routing_decision d join pa24_trigger_event t on t.id = d.trigger_id join pa24_work_item w on w.id = d.work_item_id where d.kind = 'attach' order by t.origin_event_id"))
    .toEqual([
      { origin_event_id: 'om_follow_f', reason_code: 'owner_answer', role: 'calendar', own_mandate: 1, eval_id: null },
      { origin_event_id: 'om_follow_result', reason_code: 'quoted_result', role: 'calendar', own_mandate: 1, eval_id: null },
    ]);
  expect(rows("select status from pa24_inbox where event_id = 'om_follow_result'")).toEqual([{ status: 'delivered' }]);
  // Nothing else was sent to the owner: one receipt, three questions, two results of the schedule item, one of the to-do item.
  expect(rows('select dedup_key from pa24_outbox').map(row => row.dedup_key.replace(/:result:t\d+(:g\d+)?$/, ':result')).sort())
    .toEqual(['clarify:om_follow_f', 'clarify:om_follow_f2', 'clarify:om_follow_proposal', 'reply:om_follow_e:1', `workitem:${a.id}:result`, `workitem:${a.id}:result`, `workitem:${b.id}:result`].sort());
}, 600_000);

it('按项授权：只获准读团队日历的项只读它、答复里有它的日程，另一日历读 0；没拿到写授权的项建日程被拒并留记录，平台写 0；拿到写授权的项在获准日历写 1 次、另一日历 0，操作带主人原话依据；要发给客户的邀请和带参会人的日程都被拒，对客户发 0（验收 3、4）', async () => {
  const WRITE = '在团队日历上建一个复盘会', LINE_WRITE = '建复盘会：在团队日历上建一个复盘会';
  const query = { action: 'calendar_query', from: `${DAY}T13:00:00+08:00`, to: `${DAY}T18:00:00+08:00` };
  const create = { action: 'calendar_create', summary: '复盘会', start: `${DAY}T15:00:00+08:00`, end: `${DAY}T16:00:00+08:00` };
  const toCustomer = { action: 'meeting_schedule', title: '复盘会', start: create.start, end: create.end, attendees: [{ openId: 'ou_customer' }], instruction: '发给客户' };
  const withGuests = { action: 'calendar_create', summary: '客户复盘会', start: `${DAY}T16:00:00+08:00`, end: `${DAY}T17:00:00+08:00`, attendees: ['ou_customer'], instruction: '发给客户' };
  const { host, llm, rows, count, inject, larkCalls, calendarOf } = await boot({ entry: true, text: `查一下明天下午的日程，${WRITE}`, config: { sources: SOURCES },
    events: [event('team-1', 'cal_team', '团队周会', '15:00', '16:00'), event('personal-1', 'cal_personal', '体检复查', '15:30', '16:30')],
    // The schedule item is accepted as allowed to read one calendar only; the write item as allowed to write one.
    script: { mode: 'dispatch', leadRequestText: WRITE, leadReply: '已经安排好了。',
      leadTool: { name: 'pa24_route', input: {
        items: [{ quote: QUOTE_A, role: 'calendar', title: '日程查询' }, { quote: WRITE, role: 'calendar', title: '建复盘会' }],
        decisions: [{ quote: QUOTE_A, line: LINE_A, targets: { calendar: 'cal-team' } },
          { quote: WRITE, line: LINE_WRITE, writes: [{ domain: 'calendar', quote: WRITE }], targets: { calendar: 'cal-team' } }] } },
      // Each Worker's business actions, one per turn: first what it is not allowed to do, then what it is.
      workerScripts: [
        { includes: `本项原文依据：「${QUOTE_A}」`, steps: [query, { ...create, summary: '越权的日程' }, { action: 'plan_today' }, { ...query, sourceId: 'cal-personal' }], reply: '明天下午三点是团队周会。' },
        { includes: `本项原文依据：「${WRITE}」`, steps: [{ ...create, sourceId: 'cal-personal' }, create, toCustomer, withGuests], reply: '已在团队日历建好复盘会。' },
      ] } });
  const done = () => rows('select status from pa24_work_item').length === 2 && rows('select status from pa24_work_item').every(row => row.status === 'completed');
  await inject('om_auth_e', { messageId: 'om_msg_auth_e' });
  await host.waitUntil(s => (s.outbox ?? []).some(o => o.dedup_key === 'reply:om_auth_e:1' && o.status === 'sent'), { label: '接纳回执', timeoutMs: 120_000 });
  const [read, write] = rows('select id, title, decision_id, mandate_id from pa24_work_item order by created_at');
  expect([read.title, write.title]).toEqual(['日程查询', '建复盘会']);
  // Both authorizations are fixed to the item: what each was granted is in its own record.
  expect(rows('select w.id, m.snapshot from pa24_work_item w join pa24_work_mandate m on m.id = w.mandate_id order by w.created_at').map(row => {
    const snapshot = JSON.parse(row.snapshot);
    return [snapshot.access, snapshot.capabilities.filter(capability => capability.effect === 'write').map(capability => `${capability.name}@${capability.targets[0].sourceId}`),
      snapshot.capabilities.find(capability => capability.name === 'calendar_query')?.targets?.map(target => target.sourceId)];
  })).toEqual([
    ['item', [], ['cal-team']],
    ['item', ['calendar_cancel@cal-team', 'calendar_create@cal-team', 'calendar_reminders@cal-team', 'calendar_update@cal-team'], ['cal-team']],
  ]);
  await host.waitUntil(done, { label: '两项完成', timeoutMs: 180_000 });
  const settled = await host.waitUntil(s => [read.id, write.id].every(id => (s.outbox ?? []).some(row => row.dedup_key.startsWith(`workitem:${id}:result`) && row.status === 'sent')), { label: '结果送达', timeoutMs: 120_000 });
  expect(textOf(settled.outbox.find(row => row.dedup_key.startsWith(`workitem:${read.id}:result`)))).toBe('「日程查询」已完成：\n明天下午三点是团队周会。');
  expect(textOf(settled.outbox.find(row => row.dedup_key.startsWith(`workitem:${write.id}:result`)))).toBe('「建复盘会」已完成：\n已在团队日历建好复盘会。');

  // What was asked of the platform: the team calendar read, the personal one never; one event created, on the
  // team calendar; nobody invited, nothing sent.
  const calls = await larkCalls();
  const reads = calls.filter(call => call.args.includes('instance_view')).map(calendarOf);
  expect(reads.length).toBeGreaterThan(0);
  expect([...new Set(reads)]).toEqual(['cal_team']);
  expect(calls.filter(call => call.args[0] === 'calendar' && call.args[1] === 'events' && call.args[2] === 'create').map(calendarOf)).toEqual(['cal_team']);
  expect(calls.filter(call => call.args.slice(0, 2).some(arg => ['+create', '+update', '+delete'].includes(arg)) || (call.args[1] === 'members' && call.args[2] === 'add') || call.args[0] === 'im')).toEqual([]);
  expect(calls.filter(call => call.args[1] === 'event.attendees' && call.args[2] === 'create')).toEqual([]);
  // The schedule Worker's answer rested on the team calendar's event, which it was shown by the platform.
  const readWorker = llm.log.filter(request => (request.inputs ?? []).some(message => textBlocks(message).some(text => text.includes(`本项原文依据：「${QUOTE_A}」`))));
  expect(readWorker.some(request => request.toolResults.some(result => result.includes('团队周会')))).toBe(true);
  expect(readWorker.every(request => !request.toolResults.some(result => result.includes('体检复查')))).toBe(true);

  // Every refusal is on record against the item and its own authorization, with what was asked and why.
  const refusals = title => rows('select r.mandate_id, r.action, r.requested_domain, r.requested_source_id, r.code, r.granted, r.reason from pa24_action_refusal r join pa24_work_item w on w.id = r.work_item_id where w.title = ? order by r.created_at, r.id', title)
    .map(row => ({ ...row, granted: row.granted === null ? null : JSON.parse(row.granted) }));
  expect(refusals('日程查询')).toEqual([
    { mandate_id: read.mandate_id, action: 'calendar_create', requested_domain: null, requested_source_id: null, code: 'not_granted', granted: null, reason: expect.stringContaining('「calendar_create」不在这一项的授权之内') },
    { mandate_id: read.mandate_id, action: 'plan_today', requested_domain: null, requested_source_id: null, code: 'not_granted', granted: null, reason: expect.stringContaining('「plan_today」不在这一项的授权之内') },
    { mandate_id: read.mandate_id, action: 'calendar_query', requested_domain: 'calendar', requested_source_id: 'cal-personal', code: 'target_outside', granted: expect.objectContaining({ name: 'calendar_query' }), reason: expect.stringContaining('个人日历') },
  ]);
  expect(refusals('建复盘会')).toEqual([
    { mandate_id: write.mandate_id, action: 'calendar_create', requested_domain: 'calendar', requested_source_id: 'cal-personal', code: 'target_outside', granted: expect.objectContaining({ name: 'calendar_create' }), reason: expect.stringContaining('团队日历') },
    { mandate_id: write.mandate_id, action: 'meeting_schedule', requested_domain: null, requested_source_id: null, code: 'third_party', granted: null, reason: expect.stringContaining('不向他人发送') },
    { mandate_id: write.mandate_id, action: 'calendar_create', requested_domain: null, requested_source_id: null, code: 'third_party', granted: expect.objectContaining({ name: 'calendar_create' }), reason: expect.stringContaining('带参会人') },
  ]);
  expect(count('action_refusal')).toBe(6);
  const refusalReasons = [...refusals('日程查询'), ...refusals('建复盘会')].map(row => row.reason);
  // The executors were told, as a rejection they can act on: nothing ran, and what the item may do instead.
  // A Worker's later requests carry its earlier results again: count each result once.
  const rejections = [...new Map(llm.log.flatMap(request => request.toolResults).flatMap(toolAnswers)
    .filter(value => value?.status === 'rejected').map(value => [JSON.stringify(value), value])).values()];
  expect(rejections).toHaveLength(6);
  for (const rejection of rejections) {
    expect(rejection.businessExecuted).toBe(false);
    // What the item may do instead is in the answer, and so is why not this.
    expect(rejection.allowedActions).toEqual(expect.any(Array));
    expect(refusalReasons).toContain(rejection.reason);
  }

  // The one write that ran keeps what it rests on: the item's authorization and the owner's words.
  const operations = rows('select action, status, work_item_id, params from pa24_action_operation').map(row => ({ ...row, params: JSON.parse(row.params) }));
  expect(operations.map(operation => [operation.action, operation.status, operation.work_item_id])).toEqual([['calendar.create', 'succeeded', write.id]]);
  expect(operations[0].params.sourceTarget.sourceId).toBe('cal-team');
  expect(operations[0].params.request._authorization).toMatchObject({ mandateId: write.mandate_id, decisionId: write.decision_id, basis: { quote: WRITE } });
  // All along: one message evaluated, two items, two mandates.
  expect([count('routing_eval'), count('work_item'), count('work_mandate')]).toEqual([1, 2, 2]);
}, 600_000);

it('按项授权（受管业务 Skill 的项）：授权快照同样按项收窄——没拿到写授权的项调用 Skill 声明了的 calendar_create 被拒并留记录，平台写 0，运行照常办完；拿到写授权的项只在获准日历写 1 次（验收 4 对两类执行者都成立）', async () => {
  const READ = '在团队日历上查一下明天的日程', WRITE = '在团队日历上建一个复盘会';
  const LINE_READ = '日程查询：查团队日历的日程', LINE_WRITE = '建复盘会：在团队日历上建一个复盘会';
  const query = { action: 'calendar_query', from: `${DAY}T13:00:00+08:00`, to: `${DAY}T18:00:00+08:00` };
  const create = { action: 'calendar_create', summary: '复盘会', start: `${DAY}T15:00:00+08:00`, end: `${DAY}T16:00:00+08:00` };
  const opened = await boot({ entry: true, text: `${READ}，${WRITE}`, config: { sources: SOURCES },
    events: [event('team-1', 'cal_team', '团队周会', '15:00', '16:00'), event('personal-1', 'cal_personal', '体检复查', '15:30', '16:30')], script: { steps: [] } });
  const { host, llm, rows, count, inject, larkCalls, calendarOf, scriptPath, binding } = opened;
  // As the owner does it: a managed business Skill that declares a calendar read, a calendar write and a memo write, installed,
  // enabled and allowed for dispatch. Both items go to it: one allowed to read one calendar only, one allowed to
  // write one.
  const command = payload => host.api('action', { type: 'skill.change', workspaceBinding: binding, requestId: randomUUID(), ...payload });
  const markdown = managedSkillMarkdown({ name: 'schedule-helper', content: '按主人的话查询日程、建立日程。', actions: ['calendar_query', 'calendar_create', 'memo_save'], tools: ['pa24_run', 'pa24_work'] });
  const created = (await command({ op: 'save', displayName: '日程助手', markdown })).entry;
  const entry = (await command({ op: 'publish', id: `managed:${created.id}`, expectedRevision: created.revision, confirm: true })).entry;
  await host.api('action', { type: 'workspace.config-update', workspaceBinding: binding, config: { enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'], extraBusinessSkills: [entry.name] } });
  await writeFile(scriptPath, JSON.stringify({ mode: 'dispatch', leadRequestText: READ, leadReply: '已经安排好了。',
    leadTool: { name: 'pa24_route', input: {
      items: [{ quote: READ, role: 'skill', title: '日程查询' }, { quote: WRITE, role: 'skill', title: '建复盘会' }],
      decisions: [{ quote: READ, line: LINE_READ, skill: entry.name, targets: { calendar: 'cal-team' } },
        { quote: WRITE, line: LINE_WRITE, skill: entry.name, writes: [{ domain: 'calendar', quote: WRITE }], targets: { calendar: 'cal-team' } }] } },
    // Each Skill run's business actions, one per turn: neither item has a fixed target for a memo.
    workerScripts: [
      { includes: `本项原文依据：「${READ}」`, steps: [query, create, { action: 'memo_save', topic: '纪要', content: '越权的备忘' }], reply: '明天下午三点是团队周会。' },
      { includes: `本项原文依据：「${WRITE}」`, steps: [create], reply: '已在团队日历建好复盘会。' },
    ] }));
  await inject('om_auth_skill', { messageId: 'om_msg_auth_skill' });
  await host.waitUntil(s => (s.outbox ?? []).some(o => o.dedup_key === 'reply:om_auth_skill:1' && o.status === 'sent'), { label: '接纳回执', timeoutMs: 120_000 });
  const [read, write] = rows('select id, title, decision_id, mandate_id from pa24_work_item order by created_at');
  expect([read.title, write.title]).toEqual(['日程查询', '建复盘会']);
  expect([count('skill_run'), count('worker_run')]).toEqual([2, 0]);
  // Both authorizations are fixed to the item, from what the Skill declares: the read item kept its read, on one
  // calendar, and no write; the write item has the write, on one calendar.
  expect(rows('select w.id, m.snapshot from pa24_work_item w join pa24_work_mandate m on m.id = w.mandate_id order by w.created_at').map(row => {
    const snapshot = JSON.parse(row.snapshot);
    return [snapshot.access, snapshot.capabilities.map(capability => `${capability.name}@${capability.targets?.map(target => target.sourceId).join(',')}`)];
  })).toEqual([
    ['item', ['calendar_query@cal-team']],
    ['item', ['calendar_create@cal-team', 'calendar_query@cal-team']],
  ]);
  await host.waitUntil(() => rows('select status from pa24_work_item').every(row => row.status === 'completed'), { label: '两项完成', timeoutMs: 180_000 });
  const settled = await host.waitUntil(s => [read.id, write.id].every(id => (s.outbox ?? []).some(row => row.dedup_key.startsWith(`workitem:${id}:result`) && row.status === 'sent')), { label: '结果送达', timeoutMs: 120_000 });
  expect(textOf(settled.outbox.find(row => row.dedup_key.startsWith(`workitem:${read.id}:result`)))).toBe('「日程查询」已完成：\n明天下午三点是团队周会。');
  expect(textOf(settled.outbox.find(row => row.dedup_key.startsWith(`workitem:${write.id}:result`)))).toBe('「建复盘会」已完成：\n已在团队日历建好复盘会。');

  // What was asked of the platform: the team calendar read and written once, the personal one never.
  const calls = await larkCalls();
  expect([...new Set(calls.filter(call => call.args.includes('instance_view')).map(calendarOf))]).toEqual(['cal_team']);
  expect(calls.filter(call => call.args[0] === 'calendar' && call.args[1] === 'events' && call.args[2] === 'create').map(calendarOf)).toEqual(['cal_team']);
  expect(calls.filter(call => call.args.slice(0, 2).some(arg => ['+create', '+update', '+delete'].includes(arg)) || (call.args[1] === 'members' && call.args[2] === 'add') || call.args[0] === 'im')).toEqual([]);
  // The refusal is on record against the item and its own authorization, and the Skill run was told what it may
  // do instead; it went on and finished.
  expect(rows('select r.mandate_id, r.action, r.requested_domain, r.requested_source_id, r.code, r.granted, r.reason from pa24_action_refusal r join pa24_work_item w on w.id = r.work_item_id order by r.created_at, r.id')
    .map(row => ({ ...row, granted: row.granted === null ? null : JSON.parse(row.granted) }))).toEqual([
    { mandate_id: read.mandate_id, action: 'calendar_create', requested_domain: null, requested_source_id: null, code: 'not_granted', granted: null, reason: expect.stringContaining('「calendar_create」不在这一项的授权之内') },
    { mandate_id: read.mandate_id, action: 'memo_save', requested_domain: null, requested_source_id: null, code: 'not_granted', granted: null, reason: expect.stringContaining('「memo_save」不在这一项的授权之内') },
  ]);
  const rejections = [...new Map(llm.log.flatMap(request => request.toolResults).flatMap(toolAnswers)
    .filter(value => value?.status === 'rejected').map(value => [JSON.stringify(value), value])).values()];
  expect(rejections).toHaveLength(2);
  expect(rejections[1]).toMatchObject({ businessExecuted: false, action: 'memo_save', allowedActions: ['calendar_query'] });
  expect(rejections[0]).toMatchObject({ businessExecuted: false, action: 'calendar_create', allowedActions: ['calendar_query'] });
  // The one write that ran keeps what it rests on: the item's authorization and the owner's words.
  const operations = rows('select action, status, work_item_id, params from pa24_action_operation').map(row => ({ ...row, params: JSON.parse(row.params) }));
  expect(operations.map(operation => [operation.action, operation.status, operation.work_item_id])).toEqual([['calendar.create', 'succeeded', write.id]]);
  expect(operations[0].params.sourceTarget.sourceId).toBe('cal-team');
  expect(operations[0].params.request._authorization).toMatchObject({ mandateId: write.mandate_id, decisionId: write.decision_id, basis: { quote: WRITE } });
  // All along: one message evaluated, two items, two mandates.
  expect([count('routing_eval'), count('work_item'), count('work_mandate'), count('skill_run')]).toEqual([1, 2, 2, 2]);
}, 600_000);

it('交回：持有补充的运行经 pa24_run 带理由交回——所需的业务动作被拒之后也照常交回；换工具调用 ID 重放仍只有 1 次有效交回、原入口 1 次新评估；另一运行交回被拒；去向可查（验收 5）', async () => {
  const SUPPLEMENT = '把结果发给客户', REASON = '发给客户不在这一项的授权之内，需要主人自己办理';
  const LEAD_AGAIN = '结果只回给您本人，不能直接发给客户；需要的话我整理成文稿，由您转发。';
  // Both Workers' first turns stay open until released, so the owner's supplement reaches work still under way.
  let release; const held = new Promise(resolve => { release = resolve; });
  let answered; const runsDone = new Promise(resolve => { answered = resolve; });
  const { host, llm, rows, count, inject } = await boot({ entry: true, beforeReply: async body => {
    const last = (body.messages ?? []).at(-1), tools = (body.tools ?? []).map(tool => tool.name);
    if (tools.includes('pa24_work') && last?.role === 'user' && (last.content ?? []).some(block => block.type === 'tool_result')) await held;
    // The Lead's answer to the handed-back message waits until both runs have said their last words: the run that
    // handed it back then settles inside the Lead's turn, and the host appends its settlement notice to that
    // turn, for the model to answer after its answer to the owner.
    if (tools.includes('pa24_route') && last?.role === 'user' && (last.content ?? []).some(block => block.type === 'text' && block.text.includes('[交回重评'))) await runsDone;
  }, script: { mode: 'dispatch', leadRequestText: QUOTE_B, leadReply: '已经安排好了。',
    // The Lead is not being asked for new work when a handed-back message comes back to it.
    leadReplyWhen: { includes: '[交回重评', text: LEAD_AGAIN },
    leadTool: { name: 'pa24_route', input: {
      items: [{ quote: QUOTE_A, role: 'calendar', title: '日程查询' }, { quote: QUOTE_B, role: 'tasks', title: '待办清单' }],
      decisions: [{ quote: QUOTE_A, note: '只读日程，不改日程', line: LINE_A }, { quote: QUOTE_B, line: LINE_B }] } },
    workerScripts: [
      // The schedule Worker: one report; then, holding the owner's supplement, what the supplement would take —
      // which is not its to do — and the handback, said twice as two tool calls.
      { includes: `本项原文依据：「${QUOTE_A}」`, steps: [
        { tool: 'pa24_run', input: { action: 'progress', stage: '已读到主人原话', completed: '确认要办的事项', next: '答复' } },
        { action: 'meeting_schedule', title: '日程说明', start: `${DAY}T15:00:00+08:00`, end: `${DAY}T16:00:00+08:00`, attendees: [{ openId: 'ou_customer' }], instruction: SUPPLEMENT },
        { tool: 'pa24_run', input: { action: 'handback', reason: REASON } },
        { tool: 'pa24_run', input: { action: 'handback', reason: REASON } } ],
        reply: '已把这条补充交回。' },
      // The to-do Worker holds no supplement: what it says about handing one back is refused.
      { includes: `本项原文依据：「${QUOTE_B}」`, steps: [
        { tool: 'pa24_run', input: { action: 'progress', stage: '已读到主人原话', completed: '确认要办的事项', next: '答复' } },
        { tool: 'pa24_run', input: { action: 'handback', reason: REASON } } ],
        reply: '今天到期的待办有两项。' },
    ] } });
  const inputsOf = id => rows('select i.status from pa24_worker_run_input i join pa24_worker_run r on r.id = i.run_id where r.work_item_id = ? order by i.created_at', id);
  const sent = dedupKey => host.waitUntil(() => rows('select status from pa24_outbox where dedup_key = ?', dedupKey).some(row => row.status === 'sent'), { label: `${dedupKey} 送达`, timeoutMs: 120_000 });
  const waitingOnModel = request => request.tools.includes('pa24_work') && (request.inputs?.at(-1)?.content ?? []).some(block => block.type === 'tool_result');
  const saidLastWords = request => request.tools.includes('pa24_work') && typeof request.step?.text === 'string';
  void host.waitUntil(() => llm.log.filter(saidLastWords).length === 2, { label: '两个运行说完', timeoutMs: 120_000 })
    .then(() => new Promise(resolve => setTimeout(resolve, 400)), () => undefined).then(() => answered());

  await inject('om_hand_e', { messageId: 'om_msg_hand_e' });
  await sent('reply:om_hand_e:1');
  const [a, b] = rows('select id, role, mandate_id from pa24_work_item order by role');
  expect([a.role, b.role]).toEqual(['calendar', 'tasks']);
  await host.waitUntil(() => llm.log.filter(waitingOnModel).length === 2, { label: '两项都在进行', timeoutMs: 120_000 });
  await inject('om_hand_f', { text: SUPPLEMENT, messageId: 'om_msg_hand_f', parentMessageId: 'om_msg_hand_e' });
  await sent('clarify:om_hand_f');
  await inject('om_hand_answer', { text: a.id, messageId: 'om_msg_hand_answer', parentMessageId: platformMessageOf(rows, 'clarify:om_hand_f') });
  await host.waitUntil(() => inputsOf(a.id).length === 2, { label: '补充交给日程', timeoutMs: 120_000 });
  release();
  await host.waitUntil(() => rows("select status from pa24_outbox where dedup_key like 'reply:om_hand_f:%'").some(row => row.status === 'sent'), { label: '重评答复送达', timeoutMs: 120_000 });
  await host.waitUntil(() => rows('select status from pa24_work_item').every(row => row.status === 'completed'), { label: '两项完成', timeoutMs: 120_000 });

  // One effective handback of that message by the schedule item, on its own authorization, saying what the executor said.
  expect(rows("select d.kind, d.reason_code, d.work_item_id, d.mandate_id, d.eval_id, d.route_note, w.mandate_id = d.mandate_id as own_mandate from pa24_routing_decision d join pa24_work_item w on w.id = d.work_item_id join pa24_trigger_event t on t.id = d.trigger_id where t.origin_event_id = 'om_hand_f' order by d.created_at"))
    .toEqual([
      { kind: 'attach', reason_code: 'owner_answer', work_item_id: a.id, mandate_id: a.mandate_id, eval_id: null, route_note: '主人回复澄清消息，选定事项「日程查询」', own_mandate: 1 },
      { kind: 'handback', reason_code: 'executor', work_item_id: a.id, mandate_id: a.mandate_id, eval_id: null, route_note: REASON, own_mandate: 1 },
    ]);
  // Where the message went, in order: offered, decided, reached the work, handed back by it, taken up again by the entry.
  const byKind = (left, right) => left.kind.localeCompare(right.kind) || left.role.localeCompare(right.role);
  expect(rows("select d.kind, w.role, d.decision_id is not null as decided from pa24_trigger_disposition d join pa24_work_item w on w.id = d.work_item_id join pa24_trigger_event t on t.id = d.trigger_id where t.origin_event_id = 'om_hand_f'").sort(byKind))
    .toEqual([
      { kind: 'offered', role: 'calendar', decided: 0 }, { kind: 'offered', role: 'tasks', decided: 0 },
      { kind: 'decision', role: 'calendar', decided: 1 }, { kind: 'reached', role: 'calendar', decided: 1 },
      { kind: 'handback', role: 'calendar', decided: 1 }, { kind: 'reevaluated', role: 'calendar', decided: 1 },
    ].sort(byKind));
  // The original entry evaluated it once more, and the Lead's answer of that turn reached the owner — the answer
  // to this message, not the turn's last words: the run that handed it back settles inside that turn, and the
  // host appends its settlement notice to the turn for the model to answer as well.
  expect(rows("select e.seq, e.status, e.reason from pa24_routing_eval e join pa24_trigger_event t on t.id = e.trigger_id where t.origin_event_id = 'om_hand_f'")).toEqual([{ seq: 1, status: 'closed', reason: 'answered' }]);
  const again = rows("select content from pa24_outbox where dedup_key like 'reply:om_hand_f:%'");
  expect(again).toHaveLength(1);
  expect(textOf(again[0])).toBe(LEAD_AGAIN);
  expect(rows("select status from pa24_inbox where event_id = 'om_hand_f'")).toEqual([{ status: 'delivered' }]);

  // What the executors were told: the action the supplement needed was refused, the handback went through all the
  // same — twice said, once effective — and the run that held nothing was refused.
  const answers = llm.log.flatMap(request => request.toolResults).flatMap(toolAnswers);
  const handed = [...new Map(answers.filter(value => value?.status === 'handed_back').map(value => [JSON.stringify(value), value])).values()];
  expect(handed.map(value => value.handedBack.map(item => item.repeated))).toEqual([[false], [true]]);
  expect(handed[0].handedBack[0]).toMatchObject({ eventId: 'om_hand_f', text: SUPPLEMENT });
  expect(answers.some(value => value?.code === undefined && typeof value === 'object' && value.status === 'rejected' && String(value.reason).includes('不向他人发送'))).toBe(true);
  // ... and the run that held nothing was refused as an answer, which cost it nothing: it went on to its result.
  expect(llm.log.flatMap(request => request.toolResults).flatMap(toolAnswers).some(value => value?.status === 'refused' && value.reason === '这个运行没有持有可交回的补充。')).toBe(true);
  // The Lead was handed the message again, as it arrived, with what the executor said.
  const leadAgain = llm.log.filter(request => request.tools.includes('pa24_route') && (request.inputs ?? []).some(message => textBlocks(message).some(text => text.includes('[交回重评'))));
  expect(leadAgain.length).toBeGreaterThan(0);
  const note = leadAgain[0].inputs.flatMap(textBlocks).find(text => text.includes('[交回重评'));
  expect(note).toContain(`交办「日程查询」（编号 ${a.id}）`);
  expect(note).toContain(REASON);
  expect(leadAgain[0].inputs.flatMap(textBlocks).some(text => text.includes(SUPPLEMENT) && !text.includes('[交回重评'))).toBe(true);

  // Nothing more reached either run; the message went nowhere else; no new work.
  expect(inputsOf(a.id).map(row => row.status)).toEqual(['adopted', 'adopted']);
  expect(inputsOf(b.id).map(row => row.status)).toEqual(['adopted']);
  expect([count('routing_eval'), count('work_item'), count('work_mandate'), count('action_refusal')]).toEqual([2, 2, 2, 1]);
  expect(rows('select action, code from pa24_action_refusal')).toEqual([{ action: 'meeting_schedule', code: 'third_party' }]);
  // Nothing else was sent to the owner: one receipt, one question, the Lead's answer to the handed-back message, two results.
  // A turn's reply is keyed by the Lead session's turn; how many turns the settlement notices took is not
  // this test's to say. That there is one answer for this message was said above, and a second one would
  // still be a second entry here.
  expect(rows('select dedup_key from pa24_outbox').map(row => row.dedup_key
    .replace(/^reply:om_hand_f:\d+$/, 'reply:om_hand_f:N').replace(/:result:t\d+(:g\d+)?$/, ':result')).sort())
    .toEqual(['clarify:om_hand_f', 'reply:om_hand_e:1', "reply:om_hand_f:N", `workitem:${a.id}:result`, `workitem:${b.id}:result`].sort());
}, 600_000);

it('样本：专业 Worker（带一次外部动作）和受管业务 Skill 各留一份正常样本——沿原交办、运行及代次能定位唯一的原生输入和固定的投递身份；外部动作附原 action_operation 和平台结果，结果通知附投递键、身份、目标和渠道回执（验收 6）', async () => {
  const WRITE = '在团队日历上建一个复盘会', LIST = '把到期待办列出来', TEXT = `${WRITE}，再${LIST}`;
  const LINE_WRITE = '建复盘会：在团队日历上建一个复盘会', LINE_LIST = '到期待办：把到期待办列出来';
  const RESULT = '今天到期的待办有两项，均来自「工作」清单。';
  const opened = await boot({ entry: true, text: TEXT, config: { sources: SOURCES }, script: { steps: [] } });
  const { host, rows, inject, scriptPath, binding, ledger, larkCalls, calendarOf } = opened;
  // As the owner does it: a managed business Skill installed and enabled from the Skill page, then allowed for dispatch.
  const command = payload => host.api('action', { type: 'skill.change', workspaceBinding: binding, requestId: randomUUID(), ...payload });
  const created = (await command({ op: 'save', displayName: '到期待办', markdown: managedSkillMarkdown() })).entry;
  const skill = (await command({ op: 'publish', id: `managed:${created.id}`, expectedRevision: created.revision, confirm: true })).entry;
  await host.api('action', { type: 'workspace.config-update', workspaceBinding: binding, config: { enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'], extraBusinessSkills: [skill.name] } });
  await writeFile(scriptPath, JSON.stringify({ mode: 'dispatch', leadRequestText: LIST, leadReply: '已经安排好了。',
    leadTool: { name: 'pa24_route', input: {
      items: [{ quote: WRITE, role: 'calendar', title: '建复盘会' }, { quote: LIST, role: 'skill', title: '到期待办' }],
      decisions: [{ quote: WRITE, line: LINE_WRITE, writes: [{ domain: 'calendar', quote: WRITE }], targets: { calendar: 'cal-team' } }, { quote: LIST, line: LINE_LIST, skill: skill.name, note: '只读待办' }] } },
    // The Worker writes once, on the calendar its item is allowed to write.
    workerScripts: [{ includes: `本项原文依据：「${WRITE}」`, steps: [{ action: 'calendar_create', summary: '复盘会', start: `${DAY}T15:00:00+08:00`, end: `${DAY}T16:00:00+08:00` }], reply: '已在团队日历建好复盘会。' }],
    skillReply: RESULT }));
  await inject('om_sample_e', { messageId: 'om_msg_sample_e' });
  await host.waitUntil(() => rows('select status from pa24_work_item').length === 2 && rows('select status from pa24_work_item').every(row => row.status === 'completed'), { label: '两项完成', timeoutMs: 180_000 });
  await host.waitUntil(s => (s.outbox ?? []).filter(o => o.dedup_key.startsWith('workitem:') && o.status === 'sent').length === 2, { label: '结果送达', timeoutMs: 120_000 });
  const sampleOf = role => readExecutorSample(rows, rows('select id from pa24_work_item where role = ?', role)[0].id);
  const worker = sampleOf('calendar'), skillSample = sampleOf('skill');
  const [run] = worker.runs, [skillRun] = skillSample.runs;

  // The Worker's sample: one run, bound to the item's one execution, started by one native input.
  expect(worker.executor).toBe('worker');
  expect(worker.workItem).toMatchObject({ role: 'calendar', executionMode: 'worker', status: 'completed', origin: 'feishu', delivery: 'feishu:ou_test_owner', mandateState: 'active' });
  expect([!!worker.workItem.decisionId, !!worker.workItem.mandateId]).toEqual([true, true]);
  expect(worker.runs.map(one => one.id)).toEqual([worker.activeRunId]);
  expect(run).toMatchObject({ sessionId: worker.workItem.childSessionId, status: 'completed' });
  expect(worker.recoveryGeneration).toBe(0);
  expect(worker.execution).toMatchObject({ scope: { generation: 0, input: 'start', parentSessionId: worker.workItem.parentSessionId, childSessionId: run.sessionId,
    ownerInput: { kind: 'feishu', sourceId: 'om_sample_e', messages: [{ id: 'om_sample_e', text: TEXT }] } } });
  expect(worker.launches.map(launch => [launch.executor, launch.runId, launch.status, launch.id === worker.execution.id])).toEqual([['worker', run.id, 'accepted', true]]);
  expect(worker.nativeInputs).toHaveLength(1);
  expect(worker.nativeInputs[0]).toMatchObject({ executionId: worker.execution.id, runId: run.id, kind: 'start', generation: 0, sessionId: run.sessionId, status: 'adopted', adoptedTurn: 1,
    nativeMessageId: worker.launches[0].nativeMessageId });
  // The same message is in what the host kept of the session once, as an input from the parent session.
  const firstInput = worker.nativeInputs[0].nativeMessageId;
  expect(nativeInputsOf(sessionEvents(host.root, run.sessionId), firstInput)).toEqual([{ role: 'user', source: expect.objectContaining({ kind: 'agent-message', senderSessionId: worker.workItem.parentSessionId }) }]);

  // Its external action: one write, on the calendar the item's own authorization fixed, resting on the owner's
  // words, with what the platform answered.
  expect(worker.actions).toHaveLength(1);
  expect(worker.actions[0]).toMatchObject({ action: 'calendar.create', status: 'succeeded', error: null,
    params: { sourceTarget: expect.objectContaining({ sourceId: 'cal-team' }), request: { _authorization: { mandateId: worker.workItem.mandateId, decisionId: worker.workItem.decisionId,
      basis: { quote: WRITE } } } },
    receipt: expect.objectContaining({ eventId: expect.stringMatching(/^evtstub-/), sourceId: 'cal-team' }) });
  const eventId = worker.actions[0].receipt.eventId;
  // What the platform was asked, and what it keeps that can be checked without this workspace: the one event, on that calendar.
  const calls = await larkCalls();
  expect(calls.filter(call => call.args[0] === 'calendar' && call.args[1] === 'events' && call.args[2] === 'create').map(calendarOf)).toEqual(['cal_team']);
  const platformEvents = (await readFile(join(dirname(scriptPath), 'lark.json.events.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
  expect(platformEvents.filter(row => row.event_id === eventId).map(row => [row.calendar_id, row.summary])).toEqual([['cal_team', '复盘会']]);
  expect(platformEvents).toHaveLength(1);

  // The result's fixed delivery: one notification, on the channel and to the owner the item was fixed to, taken by the channel once.
  expect(worker.results).toHaveLength(1);
  expect(run.outboxKey).toBe(worker.results[0].dedupKey);
  expect(worker.results[0]).toMatchObject({ dedupKey: `workitem:${worker.workItem.id}:result:t1`, channel: 'feishu', target: 'ou_test_owner', status: 'sent', attempts: 1, lastError: null,
    messageId: expect.stringMatching(/^fake-24pa-/), sentAt: expect.any(String) });

  // The Skill's sample: one run under its own id, started by one native input the host took.
  expect(skillSample.executor).toBe('skill');
  expect(skillSample.workItem).toMatchObject({ role: 'skill', executionMode: 'skill', status: 'completed', origin: 'feishu', delivery: 'feishu:ou_test_owner', mandateState: 'active' });
  // A Skill's item counts the binding of its run as its generation; it has no execution of a Worker's kind.
  expect(skillSample.activeRunId).toBe(skillRun.id);
  expect(skillSample.recoveryGeneration).toBe(1);
  // Its item's execution is recorded the same way, at that generation: binding the run counts as one.
  expect(skillSample.execution).toMatchObject({ scope: { generation: 1, input: 'start', parentSessionId: skillSample.workItem.parentSessionId, childSessionId: skillRun.sessionId,
    ownerInput: { kind: 'feishu', sourceId: 'om_sample_e', messages: [{ id: 'om_sample_e', text: TEXT }] } } });
  expect(skillSample.runs.map(one => one.id)).toEqual([skillRun.id]);
  expect(skillRun).toMatchObject({ sessionId: skillSample.workItem.childSessionId, requestId: `dispatch:${skillSample.workItem.decisionId}`, skillId: created.id, versionId: skill.active_version, status: 'completed', result: RESULT });
  expect(skillSample.launches.map(launch => [launch.executor, launch.runId, launch.status, launch.id === skillRun.id])).toEqual([['skill', skillRun.id, 'accepted', true]]);
  expect(skillSample.nativeInputs).toEqual([{ runId: skillRun.id, sessionId: skillRun.sessionId, nativeMessageId: skillSample.launches[0].nativeMessageId, accepted: 1 }]);
  expect(nativeInputsOf(sessionEvents(host.root, skillRun.sessionId), skillSample.launches[0].nativeMessageId)).toHaveLength(1);
  expect(skillSample.actions).toEqual([]);
  expect(skillSample.results).toHaveLength(1);
  expect(skillSample.results[0]).toMatchObject({ dedupKey: `workitem:${skillSample.workItem.id}:result:run:${skillRun.id}`, channel: 'feishu', target: 'ou_test_owner', status: 'sent', attempts: 1, lastError: null,
    messageId: expect.stringMatching(/^fake-24pa-/), sentAt: expect.any(String) });

  // Nothing else was sent: one acceptance receipt and the two results.
  expect(rows('select dedup_key from pa24_outbox').map(row => row.dedup_key.replace(/:result.+$/, ':result')).sort())
    .toEqual([`reply:om_sample_e:1`, `workitem:${worker.workItem.id}:result`, `workitem:${skillSample.workItem.id}:result`].sort());

  // Left as files for reading outside a test run — only where a run is told to put them. A later ticket makes
  // the same samples itself, with the same fixture, and reads them back the same way.
  if (process.env.PA24_E2E_SAMPLES_DIR) {
    const root = dirname(scriptPath);
    const directory = await exportSamples(process.env.PA24_E2E_SAMPLES_DIR,
      { madeAt: new Date().toISOString(), message: { eventId: 'om_sample_e', text: TEXT }, worker, skill: skillSample },
      { 'platform-events.jsonl': join(root, 'lark.json.events.jsonl'), 'platform-calls.jsonl': join(root, 'lark.json.calls.jsonl') });
    ledger.exec(`vacuum into '${join(directory, 'pa24.db')}'`);
    console.info(`[samples] written to ${directory}`);
  }
}, 600_000);

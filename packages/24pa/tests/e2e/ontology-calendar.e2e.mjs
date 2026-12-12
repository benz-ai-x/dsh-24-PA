// #393. The host and ledger are real. Hold the model's response between a successful
// query and submission so the same live Worker's authority can change in the meantime.
import { afterEach, expect, it } from 'vitest';
import { DAY, SOURCES, event, routingBoot, textOf, toolAnswers } from '../helpers/routing-e2e.mjs';
import { until } from '../helpers/until.mjs';

const cleanup = [];
const boot = routingBoot(cleanup);
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

const quote = '查一下团队日历，明天下午三点到四点安排项目讨论，提前半小时提醒';
const withdraw = '撤回项目讨论的授权';
const query = { action: 'calendar_query', from: `${DAY}T13:00:00+08:00`, to: `${DAY}T18:00:00+08:00` };
const create = { action: 'calendar_create', summary: '项目讨论', start: `${DAY}T15:00:00+08:00`, end: `${DAY}T16:00:00+08:00`, reminderMinutes: [30] };
const writes = async opened => (await opened.larkCalls()).filter(({ args }) => args.slice(0, 3).join(' ') === 'calendar events create');
const action = (opened, type, input = {}) => opened.host.api('action', { type, workspaceBinding: opened.binding, ...input });

async function pendingWrite(replay = false) {
  const release = Promise.withResolvers();
  let held = false;
  const opened = await boot({ entry: true, text: quote, config: { sources: SOURCES },
    events: [event('prior', 'cal_team', '已有安排', '13:00', '14:00')],
    script: { mode: 'dispatch', leadRequestText: quote, leadReply: '已收到。',
      leadTool: { name: 'pa24_route', input: {
        items: [{ quote, role: 'calendar', title: '项目讨论' }],
        decisions: [{ quote, line: '在团队日历安排项目讨论', targets: { calendar: 'cal-team' }, writes: [{ domain: 'calendar', quote }] }] } },
      leadTools: [{ includes: withdraw, tool: { name: 'pa24_route', input: { revokes: [{ quote: withdraw, workId: '{{workId}}' }] } } }],
      workerScripts: [{ includes: quote, steps: replay ? [query, create, create, { ...create, sourceId: 'cal-team' }] : [query, create], reply: '按回执回答' }] },
    beforeReply: async (body, step) => {
      if (!held && step.tool?.input?.action === 'calendar_create') {
        held = true;
        await release.promise;
        // Two submissions in one model response, then a third after their results.
        if (replay) step.tools = [step.tool, step.tool];
      }
      if (step.text === '按回执回答') {
        const result = body.messages.findLast(m => m.role === 'user').content.findLast(b => b.type === 'tool_result');
        const [answer] = toolAnswers(typeof result?.content === 'string' ? result.content : JSON.stringify(result?.content));
        step.text = answer?.status === 'rejected' ? answer.reason : answer?.verification?.state === 'verified'
          ? `已核对日程 ${answer.eventId}，操作 ${answer.operationId}` : '尚未核实日程。';
      }
    } });
  cleanup.push(release.resolve);
  await opened.inject('om_calendar');
  await until(() => held || undefined, '日程查询后等待模型提交', opened.host);
  const { rows } = opened;
  const [work] = rows('select id, revision, status, mandate_id, decision_id from pa24_work_item');
  expect(work).toMatchObject({ status: 'running', mandate_id: expect.any(String), decision_id: expect.any(String) });
  expect(opened.llm.log.some(request => request.tools.includes('pa24_work') && request.toolResults.some(answer => answer.includes('已有安排')))).toBe(true);
  expect(await writes(opened)).toHaveLength(0);
  const finish = async () => {
    release.resolve();
    return until(() => rows("select * from pa24_outbox where dedup_key like ? and status='sent'", `workitem:${work.id}:result%`)[0],
      '原交办结果送达', opened.host);
  };
  return { opened, work, finish };
}

it('日程查询后，真实运行同轮重复提交再重放只创建一次，三个结果可沿原操作和回执核对', async () => {
  const { opened, work, finish } = await pendingWrite(true);
  const result = await finish();
  const { rows, calendarOf } = opened;
  expect((await writes(opened)).map(calendarOf)).toEqual(['cal_team']);
  const created = (await opened.platformEvents()).filter(e => e.event_id !== 'prior');
  expect(created).toMatchObject([{ calendar_id: 'cal_team', summary: '项目讨论', reminders: [{ minutes: 30 }] }]);
  const eventId = created[0].event_id;
  const operations = rows('select id, action, status, params, receipt from pa24_action_operation where work_item_id=?', work.id);
  expect(operations).toMatchObject([{ action: 'calendar.create', status: 'succeeded' }]);
  const { id, params, receipt } = operations[0];
  expect(JSON.parse(params)).toMatchObject({ mandateId: work.mandate_id, decisionId: work.decision_id, basis: { quote } });
  expect(JSON.parse(receipt)).toMatchObject({ eventId, platformAccepted: true, sourceId: 'cal-team',
    observation: { version: expect.stringMatching(/^[a-f0-9]{64}$/), reminderMinutes: [30] } });
  const answers = opened.llm.log.filter(r => r.tools.includes('pa24_work')).at(-1).toolResults.flatMap(toolAnswers).filter(a => a?.operationId);
  expect(answers.map(a => [a.operationId, a.eventId, a.verification.state])).toEqual(Array(3).fill([id, eventId, 'verified']));
  expect(answers.filter(a => !a.reused)).toHaveLength(1);
  expect(result).toMatchObject({ target: 'ou_test_owner', channel: 'feishu', message_id: expect.any(String) });
  expect(textOf(result)).toContain(`已核对日程 ${eventId}，操作 ${id}`);

  await opened.host.stop({ keepRoot: true });
  const host = await opened.relaunch({});
  await opened.inject('om_calendar');
  const { workspaceBinding } = await host.api('snapshot');
  const { workspaceId } = await host.api('action', { type: 'ontology.catalog', workspaceBinding });
  const read = (kind, key) => host.api('action', { type: 'ontology.read', workspaceBinding, ref: { workspaceId, kind, id: String(key) } });
  const [run] = rows('select id from pa24_worker_run where work_item_id=?', work.id);
  expect((await read('workerRun', run.id)).evidence).toContainEqual(expect.objectContaining({ fact: 'hostInput', value: expect.objectContaining({ nativeMessageId: expect.any(String) }) }));
  expect((await read('operation', id)).evidence).toContainEqual(expect.objectContaining({ fact: 'platformAccepted', value: expect.objectContaining({ eventId }) }));
  expect((await read('delivery', result.id)).evidence).toContainEqual(expect.objectContaining({ fact: 'channelAccepted', value: expect.objectContaining({ messageId: result.message_id }) }));
  expect(['work_item', 'worker_run', 'action_operation'].map(table => opened.count(table))).toEqual([1, 1, 1]);
  expect(await writes(opened)).toHaveLength(1);
  const mandate = JSON.parse(rows('select snapshot from pa24_work_mandate where id=?', work.mandate_id)[0].snapshot);
  console.log('交办与日程回执', JSON.stringify({ model: [...new Set(opened.llm.log.map(record => record.model))],
    trigger: mandate.ownerEvidence.triggerIds[0], decision: mandate.decisionId, mandate: mandate.id,
    role: mandate.execution.role, personaHash: mandate.execution.personaHash, work: work.id, run: run.id, operation: id, eventId, delivery: result.message_id, submissions: answers.length, writes: 1 }));
});

it.each(['撤权', '换绑'])('接单并查询后%s，原日程 Worker 和自报角色的面板都不能创建日程', async change => {
  const { opened, work, finish } = await pendingWrite();
  const { host, rows, ledger } = opened;
  const { workspaceId, actions } = await action(opened, 'ontology.catalog');
  const ref = { workspaceId, kind: 'work', id: work.id, version: work.revision };
  const forge = ref => action(opened, 'ontology.act', { ref, role: 'calendar', action: 'calendar_create', params: create });
  await expect(forge(ref)).rejects.toThrow();
  await expect(forge({ ...ref, workspaceId: 'foreign' })).rejects.toThrow();
  if (change === '撤权') {
    await opened.say('om_revoke_calendar', withdraw);
    await until(() => rows("select id from pa24_work_item where id=? and mandate_state='revoked'", work.id)[0], '原交办撤权', host);
  } else {
    expect(ledger.prepare("update pa24_binding set lark_profile='different' where app_id='cli_test_app' and owner_open_id='ou_test_owner' and status='active'").run().changes).toBe(1);
  }
  const result = await finish();
  expect(await writes(opened)).toHaveLength(0);
  expect(opened.count('action_operation')).toBe(0);
  expect((await opened.platformEvents()).map(e => e.event_id)).toEqual(['prior']);
  const [rejection] = opened.llm.log.flatMap(r => r.toolResults).flatMap(toolAnswers).filter(a => a?.status === 'rejected');
  expect(rejection).toMatchObject({ action: 'calendar_create', businessExecuted: false, reason: expect.any(String) });
  expect(textOf(result)).toContain(rejection.reason);
  expect(actions.map(a => a.name)).toEqual(expect.arrayContaining(['confirmPlan', 'executeCandidate', 'calendar_query', 'calendar_create', 'calendar_update', 'calendar_cancel', 'calendar_reminders']));
});

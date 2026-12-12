// #352: two independent work items in the same isolated workspace. The real worker's write reaches
// the stub calendar once but the CLI loses its answer. The managed Skill's result is real too. We
// change only the original result's delivery receipt, as in superagent-authorization-recovery.
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { DAY, SOURCES, routingBoot } from './routing-e2e.mjs';

export async function manualRecovery(cleanup) {
  const write = '在团队日历上建一个复盘会', list = '把到期待办列出来';
  const fixture = await routingBoot(cleanup)({ entry: true, text: write + '，再' + list, config: { sources: SOURCES }, script: { steps: [] } });
  const { host, binding, rows, scriptPath, ledger } = fixture;
  const command = payload => host.api('action', { type: 'skill.change', workspaceBinding: binding, requestId: randomUUID(), ...payload });
  const markdown = '---\n' + JSON.stringify({ name: 'todo-digest', description: '列出到期待办', metadata: { track: 'agent', tools: ['pa24_run'],
    pa24: { schemaVersion: 1, mode: 'business', parameters: {}, expectedResult: '到期待办清单', completionCriteria: '标注清单来源', actions: ['task_list'] } } }) + '\n---\n\n列出今天到期的待办。';
  const draft = (await command({ op: 'save', displayName: '到期待办', markdown })).entry;
  const skill = (await command({ op: 'publish', id: 'managed:' + draft.id, expectedRevision: draft.revision, confirm: true })).entry;
  await host.api('action', { type: 'workspace.config-update', workspaceBinding: binding, config: { enabledWorkers: ['memo', 'calendar', 'tasks', 'skill'], extraBusinessSkills: [skill.name] } });
  await writeFile(scriptPath, JSON.stringify({ mode: 'dispatch', leadRequestText: list, leadReply: '已经安排好了。',
    leadTool: { name: 'pa24_route', input: {
      items: [{ quote: write, role: 'calendar', title: '建复盘会' }, { quote: list, role: 'skill', title: '到期待办' }],
      decisions: [{ quote: write, line: '建复盘会：' + write, writes: [{ domain: 'calendar', quote: write }], targets: { calendar: 'cal-team' } },
        { quote: list, line: '到期待办：' + list, skill: skill.name }] } },
    workerScripts: [{ includes: '本项原文依据：「' + write + '」', steps: [{ action: 'calendar_create', summary: '复盘会', start: DAY + 'T15:00:00+08:00', end: DAY + 'T16:00:00+08:00' }], reply: '请先核对原记录。' }],
    skillReply: '今天到期的待办有两项，均来自「工作」清单。' }));
  await fixture.larkNext({ loseNext: { command: 'calendar.events.create' } });
  await fixture.inject('om_manual_recovery');
  const operation = () => rows("select id, work_item_id, status, receipt from pa24_action_operation where action = 'calendar.create'")[0];
  const result = () => rows("select * from pa24_outbox where dedup_key like 'workitem:%:result:run:%'")[0];
  await host.waitUntil(() => operation()?.status === 'unknown' && result()?.status === 'sent', { label: '日程回执丢失，Skill 结果发出', timeoutMs: 120_000 });
  const runId = rows('select id from pa24_skill_run')[0].id, outboxId = result().id;
  const setDelivery = (status, messageId = null, acceptance = null) =>
    ledger.prepare('update pa24_outbox set status = ?, message_id = ?, acceptance = ?, sent_at = null, attempts = 3, revision = revision + 1 where id = ?')
      .run(status, messageId, acceptance ? JSON.stringify(acceptance) : null, outboxId);
  setDelivery('failed');
  return { ...fixture, operation, result, setDelivery, runId, workId: operation().work_item_id };
}

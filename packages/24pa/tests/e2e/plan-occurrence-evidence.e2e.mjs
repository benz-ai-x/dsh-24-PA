// Real Schedule, Loader, Skill sessions and SQLite. The calendar CLI, model and Feishu transport are local doubles.
import { afterEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { routingBoot, DAY, SOURCES } from '../helpers/routing-e2e.mjs';
import { managedSkillMarkdown } from '../helpers/superagent-dispatch.mjs';
import { until } from '../helpers/until.mjs';

const cleanup = [], boot = routingBoot(cleanup);
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

it('S48 原生到点只写一次，重启后按原决定和日程回执核对，手工重跑另记请求并复用业务窗口', async () => {
  const create = { action: 'calendar_create', summary: '本周进度核对', start: `${DAY}T15:00:00+08:00`, end: `${DAY}T16:00:00+08:00` };
  const query = { action: 'calendar_query', sourceId: 'cal-team', from: `${DAY}T14:00:00+08:00`, to: `${DAY}T17:00:00+08:00` };
  const opened = await boot({ config: { sources: SOURCES, enabledWorkers: ['calendar', 'tasks', 'skill'] },
    script: { onlySkillRuns: true, steps: [{ tool: { name: 'pa24_work', input: query } }, { tool: { name: 'pa24_work', input: create } },
      { text: '已安排本周进度核对。' }] } });
  let binding = opened.binding;
  const { rows, count } = opened;
  const action = (type, input) => opened.host.api('action', { type, requestId: randomUUID(), workspaceBinding: binding, ...input });
  const inspect = id => opened.host.api('plans.inspect', { id, workspaceBinding: binding });
  const detail = runId => opened.host.api('skills.run', { runId, workspaceBinding: binding });
  const { workspaceId } = await action('ontology.catalog');
  const read = (kind, id) => action('ontology.read', { ref: { kind, id: String(id), workspaceId } });
  const targets = (view, kind) => view.relations.filter(r => r.target.kind === kind).map(r => r.target.id);
  const writes = async () => (await opened.larkCalls()).filter(call => call.args.slice(0, 3).join(' ') === 'calendar events create');
  const markdown = managedSkillMarkdown({ name: 'plan-meeting', tools: ['pa24_work'], actions: ['calendar_query', 'calendar_create'],
    content: '在团队日历查明天下午的日程，有空就安排进度核对，已安排过则不重复写入。' });
  const { entry } = await action('skill.change', { op: 'save', displayName: '进度核对', markdown }), skillId = 'managed:' + entry.id;
  await action('workspace.config-update', { config: { extraBusinessSkills: [entry.name] } });
  await action('skill.change', { op: 'publish', id: skillId, expectedRevision: entry.revision, confirm: true });
  const at = new Date(Date.now() + 8000).toISOString();
  const { plan } = await action('plan.change', { op: 'save', title: '进度核对', skillId, timeZone: 'Asia/Tokyo',
    timing: { type: 'once', at }, selectors: { calendar: { sourceId: 'cal-team' } }, delivery: { channel: 'feishu', overrideQuiet: true } });
  const { fingerprint } = await opened.host.api('plans.preview', { id: plan.id, workspaceBinding: binding });
  expect(count('plan_trigger')).toBe(0); expect(await writes()).toHaveLength(0);
  await action('plan.change', { op: 'enable', id: plan.id, expectedRevision: plan.revision, confirm: true, fingerprint });
  const [first] = await until(() => {
    const saved = rows("select id, status, work_item_id from pa24_skill_run where delivery_status = 'sent'");
    return saved.length ? saved : undefined;
  }, '定时任务完成并取得原投递回执', opened.host);
  const { planEvidence: proof, run, planReads } = await detail(first.id);
  expect(run).toMatchObject({ status: 'completed', mode: 'business', result: '已安排本周进度核对。' });
  expect(proof).toMatchObject({ source: 'schedule', runId: first.id, skillId, workItemId: first.work_item_id, decision: 'accepted',
    triggeredAt: at, windowAt: at, timeZone: 'Asia/Tokyo', status: 'started', missing: [], targetCount: 1, readTargetCount: 2 });
  expect(planReads.sources).toContainEqual({ domain: 'calendar', platform: 'feishu', name: '团队日历' });
  expect((await inspect(plan.id)).triggers.rows[0].evidence).toEqual(proof);
  expect((await writes()).map(opened.calendarOf)).toEqual(['cal_team']);
  const [operation] = rows('select id, status from pa24_action_operation');
  expect(operation.status).toBe('succeeded');
  const [delivery] = rows('select outbox_id from pa24_task_plan_delivery');
  const requests = opened.llm.requests.length;
  await opened.host.stop({ keepRoot: true });
  await opened.relaunch({});
  binding = (await opened.host.api('snapshot')).workspaceBinding;
  const occurrence = await read('occurrence', proof.triggerId), business = await read('skillRun', first.id);
  expect(targets(occurrence, 'work')).toEqual([first.work_item_id]);
  expect(targets(occurrence, 'skillRun')).toEqual([first.id]);
  expect(targets(business, 'occurrence')).toEqual([proof.triggerId]);
  expect([...targets(business, 'operation'), ...targets(await read('work', first.work_item_id), 'operation')]).toContain(operation.id);
  expect(targets(business, 'delivery')).toEqual([String(delivery.outbox_id)]);
  expect(targets(await read('delivery', delivery.outbox_id), 'skillRun')).toEqual([first.id]);
  expect((await read('operation', operation.id)).evidence.some(e => e.fact === 'platformAccepted')).toBe(true);
  expect((await detail(first.id)).planEvidence).toEqual(proof);
  expect(opened.llm.requests.length).toBe(requests);
  expect(['plan_trigger', 'work_item', 'skill_run', 'action_operation', 'task_plan_delivery'].map(table => count(table))).toEqual([1, 1, 1, 1, 1]);
  await writeFile(opened.scriptPath, JSON.stringify({ onlySkillRuns: true, steps: [{ text: '已有日程沿用，不重复写入。' }] }));
  const input = { rerunId: first.id, configuration: 'original', workspaceBinding: binding };
  const preview = await opened.host.api('skills.preview', input);
  const command = { ...input, confirm: true, requestId: randomUUID(), fingerprint: preview.fingerprint };
  const [one, two] = await Promise.all([action('skill.run', command), action('skill.run', command)]);
  expect(one.run.id).toBe(two.run.id);
  await until(() => rows("select id from pa24_skill_run where id=? and delivery_status='sent'", one.run.id)[0], '重跑送达', opened.host);
  const rerun = (await detail(one.run.id)).planEvidence;
  expect(rerun).toMatchObject({ source: 'rerun', decision: 'accepted', workItemId: first.work_item_id, fromRunId: first.id, windowAt: at,
    authorizationHash: proof.authorizationHash, authorizedAt: proof.authorizedAt, messageId: null, missing: [] });
  expect(rerun.triggeredAt).not.toBe(at); expect(rerun.decisionId).not.toBe(proof.decisionId);
  expect(['plan_trigger', 'work_item', 'skill_run', 'action_operation', 'task_plan_delivery'].map(table => count(table))).toEqual([2, 1, 2, 1, 2]);
  expect(await writes()).toHaveLength(1);
  const sources = { ...SOURCES, entries: SOURCES.entries.filter(source => source.id !== 'cal-team') };
  const { configHash } = await opened.host.api('sources', { workspaceBinding: binding });
  const impact = await opened.host.api('workspace.config-impact', { workspaceBinding: binding, config: { sources } });
  await action('workspace.config-update', { config: { sources }, expectedSourcesHash: configHash, expectedImpactVersion: impact.version });
  binding = (await opened.host.api('snapshot')).workspaceBinding;
  const calls = await opened.larkCalls(), modelCalls = opened.llm.requests.length;
  const hidden = await detail(first.id);
  const filter = { kind: 'runs', range: 'all', workId: first.work_item_id, workspaceBinding: binding };
  const archive = await opened.host.api('runs.export', filter);
  const historicalWork = await opened.host.api('work.inspect', { workId: first.work_item_id, workspaceBinding: binding });
  const skillPage = await opened.host.api('skills.runs', { id: skillId, workspaceBinding: binding });
  const search = await opened.host.api('runs', { ...filter, query: '本周进度核对' });
  expect(hidden).toMatchObject({ restricted: true, run: { id: first.id, status: 'completed', result: null }, deliveries: [] });
  expect(hidden.planEvidence.runId).toBe(first.id);
  expect(JSON.stringify([hidden, archive, historicalWork, skillPage])).not.toContain('本周进度核对');
  expect(search.total).toBe(0);
  expect(rows('select result from pa24_skill_run where id = ?', first.id)[0].result).toBe('已安排本周进度核对。');
  expect(await opened.larkCalls()).toEqual(calls);
  expect(opened.llm.requests.length).toBe(modelCalls);
}, 240000);

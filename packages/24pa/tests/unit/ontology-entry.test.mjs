import { afterEach, expect, it } from 'vitest';
import { assertRoutedEntry, checkEntry } from '../../lib/ontology-worker.js';
import { EVENT_E, QUOTE_A, leadTurn, ownerMessage, routingFixture } from '../helpers/routing-runtime.mjs';
import { managedSkill } from '../helpers/superagent-dispatch.mjs';

const cleanup = [];
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); });

async function accepted(mode = 'worker') {
  const f = await routingFixture({ router: true, stubLark: true });
  cleanup.push(() => f.cleanup());
  const skill = mode === 'skill' ? (await managedSkill(f.db, { name: 'calendar-helper', actions: ['calendar_query'] })).entry : null;
  if (skill) await f.rt.updateWorkspaceConfig({ enabledWorkers: ['memo', 'calendar', 'skill'], extraBusinessSkills: [skill.name] });
  // A second occurrence of the same words must never be substituted for the pinned first one.
  await ownerMessage(f, EVENT_E, `  ${QUOTE_A}，再${QUOTE_A}  `);
  const { call } = await leadTurn(f);
  const role = skill ? 'skill' : 'calendar', quote = QUOTE_A, title = '查日程', occurrence = 1;
  const route = await call('pa24_route', { items: [{ quote, occurrence, title, role }],
    decisions: mode === 'compat' ? [] : [{ quote, occurrence, line: title, ...(skill ? { skill: skill.name } : {}) }] });
  const result = mode === 'compat' ? (await call('pa24_delegate', { worker: role, title, instruction: '核对明天的安排' })).value
    : route.value?.results?.[0];
  expect(result, JSON.stringify(route)).toHaveProperty('workId');
  const { workspaceId } = await f.rt.ontologyDesktop({ type: 'ontology.catalog', workspaceBinding: f.rt.workspaceBinding });
  const context = { repos: f.repos, config: f.rt.config, appId: f.appId, workspaceId, entryId: f.access() };
  const item = await context.repos.workItems.get(result.workId);
  const original = await assertRoutedEntry(context, item);
  return { db: f.db, item, context, ...original };
}

it('从 SQLite 复核飞书主人、应用、真实入口、原话与投递，已完成的交办也可按原结果引用', async () => {
  const { db, context, item, trigger, mandate, decision } = await accepted();
  expect(mandate.ownerEvidence.ownerIntentRef).toEqual({ quote: QUOTE_A, start: 0, end: QUOTE_A.length });
  expect(decision.work_item_id).toBe(item.id);
  await db.query("update pa24.work_item set status = 'completed' where id = $1", [item.id]);
  await expect(assertRoutedEntry(context, await context.repos.workItems.get(item.id))).resolves.toEqual({ trigger, mandate, decision });
  for (const patch of [{ workspaceId: 'other' }, { appId: 'other' }, { entryId: 'other' },
    { config: { ...context.config, ownerOpenId: 'other' } }, { config: { ...context.config, larkProfile: 'other' } }]) {
    await expect(checkEntry({ ...context, ...patch }, trigger)).rejects.toThrow('原入口');
  }
  for (const patch of [{ source_identity: 'app/other/owner' }, { origin_message_id: 'other' }, { text: '新的指令' }]) {
    await expect(checkEntry(context, { ...trigger, ...patch })).rejects.toThrow('原入口');
  }
  await db.query("update pa24.binding set status = 'inactive'");
  await expect(assertRoutedEntry(context, item)).rejects.toThrow('原入口');
});

it('同文异位、另一角色、改投、补造决定或撤权均不能沿用原接单', async () => {
  const { db, context, item, trigger, mandate } = await accepted();
  for (const patch of [{ decision_id: null }, { mandate_id: null }, { role: 'memo' }, { origin: 'local' },
    { delivery: 'feishu:other' }, { owner_input: { ...item.owner_input, sourceId: 'other' } }]) {
    await expect(assertRoutedEntry(context, { ...item, ...patch })).rejects.toThrow('原入口');
  }
  const start = trigger.text.lastIndexOf(QUOTE_A);
  const altered = { ...mandate, ownerEvidence: { ...mandate.ownerEvidence,
    ownerIntentRef: { quote: QUOTE_A, start, end: start + QUOTE_A.length } } };
  const save = snapshot => db.query('update pa24.work_mandate set snapshot = $2 where id = $1', [mandate.id, JSON.stringify(snapshot)]);
  await save(altered);
  await expect(assertRoutedEntry(context, item)).rejects.toThrow('原入口');
  await save({ ...mandate, access: undefined });
  await expect(assertRoutedEntry(context, item)).rejects.toThrow('原入口');
  await save(mandate);
  await db.query("update pa24.work_item set mandate_state = 'revoked' where id = $1", [item.id]);
  await expect(assertRoutedEntry(context, item)).rejects.toThrow('原入口');
});

it('兼容委派保留原角色授权，仍复查当前角色是否启用', async () => {
  const { context, item, mandate } = await accepted('compat');
  expect(mandate.access).toBeUndefined();
  const config = { ...context.config, enabledWorkers: ['memo'] };
  await expect(assertRoutedEntry({ ...context, config }, item)).rejects.toThrow('原入口');
});

it('受管业务 Skill 核对真实运行及固定版本，撤销工作区放行或换包均拒绝', async () => {
  const { db, context, item, mandate } = await accepted('skill');
  expect(mandate.execution.kind).toBe('skill');
  const config = { ...context.config, extraBusinessSkills: [] };
  await expect(assertRoutedEntry({ ...context, config }, item)).rejects.toThrow('原入口');
  const run = await context.repos.skillRuns.get(item.active_skill_run_id);
  run.snapshot.package.hash = 'different';
  await db.query('update pa24.skill_run set snapshot = $2 where id = $1', [run.id, JSON.stringify(run.snapshot)]);
  await expect(assertRoutedEntry(context, item)).rejects.toThrow('原入口');
});

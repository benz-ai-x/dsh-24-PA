import { sourceObjectId } from '../../lib/source-config.js';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { assertPlanningAccess } from '../../lib/ontology-planning.js';
import { readLedgerObject } from '../../lib/ontology-records.js';
import { readObject } from '../../lib/ontology.js';
import { SourceRegistry, unknownCapabilities } from '../../lib/source-registry.js';
import { legacyContinuationEvidence } from '../../lib/legacy-work-evidence.js';
import { WorkRouter } from '../../lib/work-router.js';
import { loadLegacyWorkItems, loadSuperagentSamples } from '../helpers/superagent-samples.mjs';
import { LEDGER, admitting, dispatched, roleAcceptance, managedSkill, skillAcceptance } from '../helpers/superagent-dispatch.mjs';

let db, repos, dir, registry;
const { workspaceId, ownerOpenId: owner } = LEDGER;
async function open() {
  db = new SqliteDb(join(dir, 'ledger.db'));
  await db.migrate(LEDGER);
  repos = createRepos(db);
}
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'pa24-objects-')); await open(); });
afterEach(async () => { await db.close(); await rm(dir, { recursive: true, force: true }); });
const legacy = async work => legacyContinuationEvidence(work, { writes: await repos.operations.forWork(work.id),
  deliveryBound: async () => true, sourceBound: async () => true, skillUsable: async () => true });
const read = input => readObject(workspaceId, { workspaceId, ...input }, ref => readLedgerObject({ db, repos, owner, registry, legacy }, ref));
const relation = (view, kind) => view.relations.find(r => r.target.kind === kind)?.target;

it('身份绑定只显示业务标识，伪造工作区或主人 ID 拒绝', async () => {
  await repos.bindings.upsert({ appId: 'cli_a', tenantKey: 't', ownerOpenId: owner, larkProfile: '/not/for/read' });
  const root = await read({ kind: 'workspace', id: workspaceId });
  const person = await read(relation(root, 'owner')), entry = await read(relation(person, 'entry'));
  expect(entry.ref.id).toBe('feishu:cli_a:t');
  expect(JSON.stringify(entry)).not.toContain('/not/for/read');
  for (const kind of ['owner', 'entry', 'workspace']) await expect(read({ kind, id: 'other' })).rejects.toThrow();
});

it('相同原生编号的同名日程按身份隔离，读取不探测，修订、位置、连接、禁用与角色不符均拒绝', async () => {
  const sources = { version: 1, entries: ['a', 'b'].map(id => ({ id, name: id, ownerId: owner, platform: 'feishu', domain: 'calendar',
    resourceKind: 'calendar', resourceId: id, filter: 'all', enabled: true, access: 'read' })), defaults: { calendar: 'a' }, mappings: [] };
  let connection = 'first';
  const probe = vi.fn(async row => ({ state: 'verified', checkedAt: new Date().toISOString(),
    identity: { platform: 'feishu', ownerId: owner, authority: row.id }, resource: { kind: 'calendar', id: row.id },
    capabilities: { ...unknownCapabilities(), read: 'allowed' }, message: 'hidden' }));
  registry = new SourceRegistry({ config: () => ({ sources }), repo: () => repos.sources, gate: (_, run) => run(), connectionHash: () => connection, probe });
  const refs = [];
  for (const sourceId of ['a', 'b']) {
    const target = await registry.bind('calendar', { sourceId }, 'read');
    const startTime = new Date('2026-12-12T01:00Z'), endTime = new Date('2026-12-12T02:00Z');
    await repos.sourceProjection.observe(target, { state: 'complete', query: { from: startTime.toISOString(), to: endTime.toISOString() },
      observedAt: endTime, items: [{ active: true, startTime, endTime, nativeId: 'same', locator: { eventId: 'same', calendarId: target.resource.id },
        roles: { complete: true, values: [] }, capabilities: {}, body: { summary: '同名' } }] });
    refs.push({ kind: 'calendar', id: sourceObjectId(target, 'same') });
  }
  const before = probe.mock.calls.length;
  await db.close(); await open();
  const a = await read(refs[0]), b = await read(refs[1]);
  expect(a.ref.identityKey).not.toBe(b.ref.identityKey);
  expect(a.ref.containerId).toBe('a');
  const source = await read(relation(a, 'source')), identity = await read(relation(source, 'identity'));
  expect(identity.ref.id).toBe(a.ref.identityKey);
  expect(JSON.stringify(source)).not.toContain('hidden');
  for (const diff of [{ version: '2020' }, { identityKey: b.ref.identityKey }, { containerId: 'b' }, { platform: 'wecom' }])
    await expect(read({ ...a.ref, ...diff })).rejects.toThrow();
  sources.entries[0].filter = 'involved';
  await expect(read(a.ref)).rejects.toThrow();
  sources.entries[0].enabled = false;
  await expect(read(source.ref)).rejects.toThrow();
  connection = 'second';
  await expect(read(b.ref)).rejects.toThrow();
  expect(probe).toHaveBeenCalledTimes(before);
});

it('从原事件核对真实分派、去向和授权，不启动新运行', async () => {
  const { ownerMessage } = await loadSuperagentSamples();
  const router = new WorkRouter({ db, repos, verify: admitting() });
  const ids = await dispatched(router, ownerMessage);
  const a = await router.accept(roleAcceptance(ownerMessage, ids, 'A'));
  const trigger = await read({ kind: 'trigger', id: ownerMessage.trigger.id });
  expect(trigger.evidence.some(e => e.fact === 'disposition' && e.value.work === a.workItemId)).toBe(true);
  const decision = await read(relation(trigger, 'decision'));
  const mandate = await read(relation(decision, 'mandate'));
  expect(mandate.ref.id).toBe(a.mandateId);
  expect((await read(relation(mandate, 'work'))).ref.id).toBe(a.workItemId);
  expect((await db.query('select id from pa24.worker_run')).rows).toEqual([]);
});

it('37 版历史对照升级，按原 ID 追到原生输入、操作和渠道接纳，缺主人原话时准确列出', async () => {
  const { sample, readback } = await loadLegacyWorkItems(await loadSuperagentSamples(), { db });
  await db.migrate(sample.ledger);
  for (const original of readback) {
    const work = await read({ kind: 'work', id: original.id });
    expect(work.facts.legacyEvidenceComplete).toBe(!!original.ownerInput);
    if (!original.ownerInput) expect(work.missing.join()).toMatch(/主人原话/);
    const run = await read(relation(work, 'workerRun'));
    expect(run.evidence.find(e => e.fact === 'hostInput').value.nativeMessageId).toBe(original.nativeMessageId);
    const delivery = await read(relation(run, 'delivery'));
    expect(delivery.evidence.find(e => e.fact === 'channelAccepted').value.messageId).toBe(original.result.message_id);
    if (original.operations.length) {
      const op = relation(work, 'operation');
      expect(op.id).toBe(original.operations[0].id);
      registry = new SourceRegistry({});
      registry.list = async () => ({ entries: [] });
      const stored = await repos.operations.get(op.id);
      if (stored.params?.sourceTarget) await expect(read(op)).rejects.toThrow(/来源/);
      else expect((await read(op)).facts.status).toBe('succeeded');
    }
    expect(JSON.stringify([run, work, delivery])).not.toContain(sample.ledger.workspacePath);
  }
});

it('受管任务 Skill 由运行回到固定版本，定时到点按原代次核对，跳过的到点不补造运行', async () => {
  const { ownerMessage } = await loadSuperagentSamples();
  const router = new WorkRouter({ db, repos, verify: admitting() });
  const skill = await managedSkill(db);
  const ids = await dispatched(router, ownerMessage);
  const accepted = await router.accept(skillAcceptance(ownerMessage, ids, 'B', skill));
  const view = await read({ kind: 'work', id: accepted.workItemId });
  const run = await read(relation(view, 'skillRun'));
  const pinned = await read(relation(run, 'skillVersion'));
  expect(pinned.ref.id).toBe(skill.version.id);
  const entry = await read(relation(pinned, 'skill'));
  expect(entry.ref.version).toBe(skill.entry.revision);
  expect(relation(entry, 'skillVersion').id).toBe(pinned.ref.id);
  await expect(read({ ...entry.ref, version: entry.ref.version + 1 })).rejects.toThrow(/版本/);
  await db.query("insert into pa24.digest_plan (id, kind, title, session_id, schedule_spec, schedule_generation) values ('plan-a','daily','复盘','session','{}','g1')");
  await db.query("insert into pa24.plan_trigger (id, plan_id, generation, occurrence, source, status, snapshot) values ('occ-a','plan-a','g1','slot','schedule','skipped','{}')");
  const occurrence = await read({ kind: 'occurrence', id: 'occ-a', version: 'g1' });
  expect(relation(occurrence, 'skillRun')).toBeUndefined();
  expect((await read(relation(occurrence, 'taskPlan'))).facts.generation).toBe('g1');
  await expect(read({ ...occurrence.ref, version: 'g2' })).rejects.toThrow(/版本/);
  expect(JSON.stringify(run)).not.toContain(LEDGER.workspacePath);
});

it('旧日程与待办操作没有原来源时只保留本地状态，不以平台编号补造接纳凭证', async () => {
  registry = new SourceRegistry({});
  registry.list = async () => ({ entries: [] });
  for (const [action, fields] of [
    ['calendar.create', { eventId: 'hidden-event' }], ['wecom_calendar.update', {}],
    ['task.create', { guid: 'hidden-task' }], ['wecom_todo.finish', {}],
    ['reminder.calendar', { eventId: 'hidden-reminder' }], ['legacy.write', { guid: 'hidden-legacy' }],
  ]) {
    const id = 'op-' + action;
    await repos.operations.begin({ id, workItemId: 'legacy', action, params: {} });
    await repos.operations.update(id, { status: 'succeeded', receipt: { platformAccepted: true, ...fields } });
    const result = await read({ kind: 'operation', id });
    expect(result.facts.status).toBe('succeeded');
    expect(result.missing.join()).toContain('来源');
    expect(result.evidence.some(row => row.fact === 'platformAccepted')).toBe(false);
    expect(JSON.stringify(result)).not.toContain('hidden-');
  }
});

it('可见来源须与平台回执中的原目标一致，日历提醒沿原意图内的目标核对', async () => {
  const config = { ownerOpenId: owner, calendarId: 'calendar-A', tasklistId: 'list', calendarChannel: 'feishu', todoChannel: 'feishu' };
  registry = new SourceRegistry({ config: () => config, repo: () => repos.sources, gate: (_, run) => run(), connectionHash: () => 'first',
    probe: async row => ({ state: 'verified', checkedAt: new Date().toISOString(), identity: { platform: 'feishu', ownerId: owner, authority: 'first' },
      resource: { kind: 'calendar', id: row.resourceId }, capabilities: { ...unknownCapabilities(), read: 'allowed' } }) });
  const target = await registry.bind('calendar', {}, 'read');
  const id = 'create', ref = { kind: 'operation', id };
  const receipt = { sourceId: target.sourceId, sourceTarget: target, platformAccepted: true, eventId: 'event-A', calendarId: config.calendarId };
  await repos.operations.begin({ id, workItemId: 'work', action: 'calendar.create', params: { sourceTarget: target } });
  await repos.operations.update(id, { status: 'succeeded', receipt });
  expect((await read(ref)).evidence.find(row => row.fact === 'platformAccepted').value.eventId).toBe('event-A');
  for (const change of [{ sourceTarget: { ...target, resource: { ...target.resource, id: 'calendar-B' } } },
    { sourceId: 'other' }, { calendarId: 'calendar-B' }, { channel: 'wecom' }]) {
    await repos.operations.update(id, { status: 'succeeded', receipt: { ...receipt, ...change } });
    const result = await read(ref);
    expect(result.missing.join()).toContain('不符');
    expect(JSON.stringify(result)).not.toContain('event-A');
  }
  await repos.operations.begin({ id: 'reminder', workItemId: 'work', action: 'reminder.calendar', params: { calendar: { _sourceTarget: target } } });
  await repos.operations.update('reminder', { status: 'succeeded', receipt: { platformAccepted: true, eventId: 'event-A', calendarChannel: 'feishu' } });
  const reminder = { kind: 'operation', id: 'reminder' };
  expect((await read(reminder)).evidence.find(row => row.fact === 'platformAccepted').value.eventId).toBe('event-A');
  config.calendarId = 'calendar-B';
  await expect(read(reminder)).rejects.toThrow(/来源/);
});

it('同一身份的主日历从 A 切到 B，旧操作、缓存位置与冻结计划均不再可读', async () => {
  const sources = { version: 1, entries: [{ id: 'main', name: '主日历', ownerId: owner, platform: 'feishu', domain: 'calendar',
    resourceKind: 'calendar', resourceId: 'primary', filter: 'all', enabled: true, access: 'read' }], defaults: { calendar: 'main' }, mappings: [] };
  let calendarId = 'A';
  const probe = vi.fn(async () => ({ state: 'verified', checkedAt: new Date().toISOString(),
    identity: { platform: 'feishu', ownerId: owner, authority: 'app' }, resource: { kind: 'calendar', id: calendarId },
    capabilities: { ...unknownCapabilities(), read: 'allowed' }, message: '' }));
  registry = new SourceRegistry({ config: () => ({ sources }), repo: () => repos.sources, gate: (_, run) => run(), connectionHash: () => 'fixed', probe });
  const target = await registry.bind('calendar', { sourceId: 'main' }, 'read');
  const eventId = 'event', nativeId = JSON.stringify([calendarId, eventId]);
  const startTime = new Date('2026-12-12T01:00Z'), endTime = new Date('2026-12-12T02:00Z');
  await repos.sourceProjection.observe(target, { state: 'complete', query: { from: startTime.toISOString(), to: endTime.toISOString() },
    observedAt: endTime, items: [{ active: true, startTime, endTime, nativeId, locator: { eventId, calendarId },
      roles: { complete: true, values: [] }, capabilities: {}, body: {} }] });
  const op = { kind: 'operation', id: 'schedule' };
  await repos.operations.begin({ id: op.id, workItemId: 'plan', action: 'calendar.create', params: { sourceTarget: target } });
  await repos.operations.update(op.id, { status: 'succeeded', receipt: { platformAccepted: true, eventId, calendarId, sourceTarget: target } });
  const source = (await read({ kind: 'calendar', id: sourceObjectId(target, nativeId) })).ref;
  const plan = { ref: { workspaceId }, relations: [], evidence: [{ source, value: { ...target, calendarId, eventId } }] };
  expect((await read(op)).evidence.some(entry => entry.fact === 'platformAccepted')).toBe(true);
  await assertPlanningAccess(repos, plan);
  await assertPlanningAccess(repos, plan, registry);
  calendarId = 'B';
  const updated = await registry.bind('calendar', { sourceId: 'main' }, 'read');
  expect(updated).toMatchObject({ registrationRevision: target.registrationRevision, identityKey: target.identityKey, scopeHash: target.scopeHash });
  await expect(read(op)).rejects.toThrow(/来源/);
  await expect(read(source)).rejects.toThrow(/位置/);
  await expect(assertPlanningAccess(repos, plan)).rejects.toThrow(/来源/);
  await expect(assertPlanningAccess(repos, plan, registry)).rejects.toThrow(/来源/);
  expect(probe).toHaveBeenCalledTimes(2);
});

it('改期回执须能对应原日程、时段与来源，不能把其他日程的接纳归给本操作', async () => {
  const config = { ownerOpenId: owner, calendarId: 'A', tasklistId: 'list', calendarChannel: 'feishu', todoChannel: 'feishu' };
  registry = new SourceRegistry({ config: () => config, repo: () => repos.sources, gate: (_, run) => run(), connectionHash: () => 'first',
    probe: async row => ({ state: 'verified', checkedAt: new Date().toISOString(), identity: { platform: 'feishu', ownerId: owner, authority: 'first' },
      resource: { kind: 'calendar', id: row.resourceId }, capabilities: { ...unknownCapabilities(), read: 'allowed' } }) });
  const target = await registry.bind('calendar', {}, 'read');
  const params = { sourceTarget: target, kind: 'update', eventId: 'event-B', calendarId: 'A', channel: 'feishu',
    start: '2026-12-12T01:00:00.000Z', end: '2026-12-12T02:00:00.000Z' };
  const receipt = { ...params, sourceId: target.sourceId, platformAccepted: true };
  const inspect = async (id, change) => {
    await repos.operations.begin({ id, workItemId: 'work', action: 'calendar.update', params: { ...params, ...change } });
    await repos.operations.update(id, { status: 'succeeded', receipt });
    return read({ kind: 'operation', id });
  };
  const request = { eventId: params.eventId, sourceId: target.sourceId, start: '2026-12-12T09:00+08:00', calendarId: 'A' };
  expect((await inspect('match', { request })).evidence.find(row => row.fact === 'platformAccepted').value.eventId).toBe('event-B');
  for (const [index, change] of [{ eventId: 'event-A' }, { eventId: undefined }, { end: params.start },
    { request: { ...request, eventId: 'event-A' } }, { request: { ...request, sourceId: 'other' } },
    { request: { ...request, calendarId: 'B' } }, { request: { ...request, start: params.end } },
    { calendarId: 'B' }, { channel: 'wecom' }, { kind: 'create' }].entries()) {
    const result = await inspect('mismatch-' + index, change);
    expect(result.missing.join()).toContain('不符');
    expect(JSON.stringify(result)).not.toContain('event-B');
  }
});

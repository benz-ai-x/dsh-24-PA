import { describeStorage, postgresTest } from '../helpers/storage-suites.mjs';
import { afterEach, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { SqliteDb } from '../../lib/sqlite.js';
import { PaDatabase } from '../../lib/pg.js';
import { createRepos } from '../../lib/repo.js';
import { workspaceLedgerIdentity } from '../../lib/ledger-identity.js';
import { WorkspaceBackup, assertLiveWorkspace } from '../../lib/backup.js';
import { BackupService } from '../../lib/backup-service.js';
import { backupRecoveryChecks, previewRestore, inspectRecovery } from '../helpers/backup-recovery.mjs';
import { openBackupLedger } from '../../lib/backup-ledger.js';
import { MemoryStore, parseMemoryFile } from '../../lib/memory.js';
import { makeSkillPackage, parseSkillMarkdown } from '../../lib/skill-package.js';
import { taskPlanDraft } from '../../lib/task-plan.js';
import { planResultBusiness } from '../../lib/plan-results.js';
import { weixinIdentity } from '../../lib/repo/weixin.js';
import { startPgCluster } from '../helpers/pg.mjs';
const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fs = { resolve: async path => ({ path }), stat: async ({ path }) => { try { return { version: sha(await readFile(path)) }; } catch (e) { if (e.code === 'ENOENT') return null; throw e; } }, readText: ({ path }) => readFile(path, 'utf8'), writeText: async (target, text, intent) => { const prior = await fs.stat(target); if (intent?.kind === 'replaceIfVersion' && prior?.version !== intent.version) throw Error('STALE'); await writeFile(target.path, text); return { ok: true }; } };
async function fixture(kind = 'sqlite') {
  const root = await mkdtemp(join(tmpdir(), 'pa24-m09-')); cleanup.push(() => rm(root, { recursive: true, force: true }));
  const sources = Object.fromEntries(['workspace', 'stateDirectory', 'sessions', 'storages', 'attachments'].map(name => [name, join(root, name)]));
  for (const path of Object.values(sources)) await mkdir(path);
  await mkdir(join(sources.workspace, '.24pa'));
  await writeFile(join(sources.workspace, 'AGENTS.md'), '# Owner workspace');
  const identity = await workspaceLedgerIdentity(sources.workspace, 'owner');
  let db;
  if (kind === 'postgres') { const cluster = await startPgCluster(); cleanup.push(() => cluster.stop()); db = new PaDatabase(cluster.dsn); }
  else db = new SqliteDb(join(root, 'ledger.db'));
  await db.migrate(identity); cleanup.push(() => db.close());
  const repo = createRepos(db);
  const context = { workspace: sources.workspace, workspaceId: identity.workspaceId, ownerOpenId: 'owner', binding: 'binding-a', host: { fs, get: () => null }, sourceRoots: Object.values(sources), sources, db, repo: repo.backups, credentialReferences: ['PA24_SECRET'], watermarks: () => repo.maintenance.watermarks() };
  const service = new BackupService(() => context, backupRecoveryChecks);
  const create = () => new WorkspaceBackup(sources, db).create(join(root, 'backups'), { credentialReferences: [], watermarks: [] });
  return { root, sources, db, repo, context, service, create };
}
const record = id => ({ id, category: 'fact', topic: id, content: `deleted-secret-body-${id}`, source: 'owner', status: 'unverified', updatedAt: '2026-10-23T00:00:00Z', updatedBy: 'owner', reason: 'owner' });
const opts = revision => ({ expectedRevision: revision, actor: 'owner', reason: 'owner requested' });

describeStorage(`M09 %s durable records and isolated restore`, kind => {
  it('微信结果回退到飞书的记录完整才通过恢复校验；回退指向不对、起点段号不对或原行已回退却没有回退行时拒绝', async () => {
    const f = await fixture(kind), request = () => ({ requestId: randomUUID(), requestHash: randomUUID() });
    const wx = await f.repo.weixin.register(f.context.workspaceId, 'wx-stand-in-bot', 'wx-stand-in-owner');
    const markdown = '---\nname: wx-stand-in-result\ndescription: isolated backup test\nmetadata:\n  track: agent\n  tools: []\n---\nReturn a result.';
    let skill = await f.repo.skills.change({ ...request(), op: 'save', displayName: '微信回退恢复校验', version: {
      package_data: makeSkillPackage([{ path: 'SKILL.md', bytes: Buffer.from(markdown) }]), definition: parseSkillMarkdown(markdown), validation_error: null } });
    skill = await f.repo.skills.change({ ...request(), op: 'publish', id: skill.id, expectedRevision: skill.revision, versionId: skill.draft_version });
    const version = await f.repo.skills.version(skill.active_version), draft = taskPlanDraft({ title: '微信回退恢复校验', skillId: `managed:${skill.id}`,
      timing: { type: 'daily' }, delivery: { channel: 'weixin' } }, 'Asia/Shanghai');
    const authorization = { checkedAt: new Date().toISOString(), targets: [], skill: { id: draft.configuration.skillId, name: skill.name, versionId: version.id,
      packageHash: version.package_data.hash, tools: [], contract: null, resources: [] },
    delivery: { channel: 'weixin', target: wx.owner_id, ...weixinIdentity(wx), identityKey: 'fixture-identity', connectionHash: 'fixture-connection' } };
    const plan = await f.repo.taskPlans.save({ ...request(), title: draft.title, kind: draft.kind, skill: skill.name, sessionId: 'parent',
      scheduleSpec: draft.scheduleSpec, configuration: draft.configuration });
    const run = await f.repo.skillRuns.admit({ request_id: randomUUID(), request_hash: 'new', skill_id: skill.id, version_id: version.id,
      expectedRevision: skill.revision, source_session_id: 'parent', workspace_path: f.sources.workspace, mode: 'template', trial: false, plan_id: plan.id, triggered_at: new Date(),
      snapshot: { name: skill.name, definition: version.definition, package: version.package_data, contract: null, parameters: {}, tools: [], permissionHash: 'fixture',
        plan: { id: plan.id, title: plan.title, generation: 'manual', source: 'manual', triggeredAt: new Date().toISOString(), configuration: draft.configuration, authorization } } });
    await f.repo.skillRuns.transition(run.id, 'completed', '已保存', '微信未送达而由飞书顶上的结果'); await f.repo.planResults.reconcile(planResultBusiness);
    const [notice] = await f.repo.planResults.inspect(run.id), out = notice.deliveries[0].outbox;
    await f.db.query("update pa24.outbox set status = 'limited' where id = $1", [out.id]);
    await f.repo.planResults.redirect({ target: 'feishu-owner' });
    const [stoodIn] = await f.repo.planResults.inspect(run.id), standIn = stoodIn.deliveries.find(row => row.fallback_for_outbox_id).outbox;
    const good = await f.create(), accepted = await inspectRecovery(f.context, good.backupDir, join(f.root, 'valid-stand-in'), false);
    expect(accepted.steps.find(step => step.id === 'ledger'), JSON.stringify(accepted)).toMatchObject({ status: 'passed' });
    // The stand-in names a row that is not its redirected WeChat row.
    await f.db.query('update pa24.task_plan_delivery set fallback_for_outbox_id = $2 where outbox_id = $1', [standIn.id, standIn.id]);
    let broken = await f.create(), rejected = await inspectRecovery(f.context, broken.backupDir, join(f.root, 'bad-stand-in-target'), false);
    expect(rejected.steps.find(step => step.id === 'ledger')).toMatchObject({ status: 'failed' });
    expect(rejected.steps.find(step => step.id === 'ledger').message).toMatch(/微信结果回退关联不符/);
    await f.db.query('update pa24.task_plan_delivery set fallback_for_outbox_id = $2 where outbox_id = $1', [standIn.id, out.id]);
    // A starting segment above the stand-in's own segment would put the note where no row carries it.
    await f.db.query('update pa24.task_plan_delivery set fallback_first_index = 5 where outbox_id = $1', [standIn.id]);
    broken = await f.create(); rejected = await inspectRecovery(f.context, broken.backupDir, join(f.root, 'bad-stand-in-first-index'), false);
    expect(rejected.steps.find(step => step.id === 'ledger').message).toMatch(/微信结果回退关联不符/);
    // A missing starting segment is not the first segment either.
    await f.db.query('update pa24.task_plan_delivery set fallback_first_index = null where outbox_id = $1', [standIn.id]);
    broken = await f.create(); rejected = await inspectRecovery(f.context, broken.backupDir, join(f.root, 'bad-stand-in-no-first-index'), false);
    expect(rejected.steps.find(step => step.id === 'ledger').message).toMatch(/微信结果回退关联不符/);
    await f.db.query('update pa24.task_plan_delivery set fallback_first_index = 0 where outbox_id = $1', [standIn.id]);
    // A redirected WeChat row whose stand-in record is gone would count as delivered without a delivery.
    await f.db.query('delete from pa24.task_plan_delivery where outbox_id = $1', [standIn.id]);
    broken = await f.create(); rejected = await inspectRecovery(f.context, broken.backupDir, join(f.root, 'bad-stand-in-missing'), false);
    expect(rejected.steps.find(step => step.id === 'ledger')).toMatchObject({ status: 'failed' });
    expect(rejected.steps.find(step => step.id === 'ledger').message).toMatch(/微信结果回退记录缺失/);
    expect(rejected.complete).toBe(false); expect(rejected.productionReady).toBe(false);
  });
  it('微信计划关联损坏即使文件哈希正确也拒绝恢复，不把其他运行或格式当作原通知', async () => {
    const f = await fixture(kind), request = () => ({ requestId: randomUUID(), requestHash: randomUUID() });
    const wx = await f.repo.weixin.register(f.context.workspaceId, 'wx-backup-bot', 'wx-backup-owner');
    const markdown = '---\nname: wx-backup-result\ndescription: isolated backup test\nmetadata:\n  track: agent\n  tools: []\n---\nReturn a result.';
    let skill = await f.repo.skills.change({ ...request(), op: 'save', displayName: '微信恢复校验', version: {
      package_data: makeSkillPackage([{ path: 'SKILL.md', bytes: Buffer.from(markdown) }]), definition: parseSkillMarkdown(markdown), validation_error: null } });
    skill = await f.repo.skills.change({ ...request(), op: 'publish', id: skill.id, expectedRevision: skill.revision, versionId: skill.draft_version });
    const version = await f.repo.skills.version(skill.active_version), draft = taskPlanDraft({ title: '微信恢复校验', skillId: `managed:${skill.id}`,
      timing: { type: 'daily' }, delivery: { channel: 'weixin' } }, 'Asia/Shanghai');
    const authorization = { checkedAt: new Date().toISOString(), targets: [], skill: { id: draft.configuration.skillId, name: skill.name, versionId: version.id,
      packageHash: version.package_data.hash, tools: [], contract: null, resources: [] },
    delivery: { channel: 'weixin', target: wx.owner_id, ...weixinIdentity(wx), identityKey: 'fixture-identity', connectionHash: 'fixture-connection' } };
    const plan = await f.repo.taskPlans.save({ ...request(), title: draft.title, kind: draft.kind, skill: skill.name, sessionId: 'parent',
      scheduleSpec: draft.scheduleSpec, configuration: draft.configuration });
    const run = await f.repo.skillRuns.admit({ request_id: randomUUID(), request_hash: 'new', skill_id: skill.id, version_id: version.id,
      expectedRevision: skill.revision, source_session_id: 'parent', workspace_path: f.sources.workspace, mode: 'template', trial: false, plan_id: plan.id, triggered_at: new Date(),
      snapshot: { name: skill.name, definition: version.definition, package: version.package_data, contract: null, parameters: {}, tools: [], permissionHash: 'fixture',
        plan: { id: plan.id, title: plan.title, generation: 'manual', source: 'manual', triggeredAt: new Date().toISOString(), configuration: draft.configuration, authorization } } });
    await f.repo.skillRuns.transition(run.id, 'completed', '已保存', '须保留的原计划结果'); await f.repo.planResults.reconcile(planResultBusiness);
    const [notice] = await f.repo.planResults.inspect(run.id), out = notice.deliveries[0].outbox;
    const good = await f.create(), accepted = await inspectRecovery(f.context, good.backupDir, join(f.root, 'valid-weixin'), false);
    expect(accepted.steps.find(step => step.id === 'ledger'), JSON.stringify(accepted.steps)).toMatchObject({ status: 'passed' });
    // Fault injection into an isolated source ledger, followed by a fresh
    // native backup, proves closure checks independently of file hashes.
    for (const damage of ['run', 'owner', 'component']) {
      if (damage === 'run') await f.db.query('update pa24.outbox set association = $2 where id = $1', [out.id, JSON.stringify({ ...out.association, skillRunId: 'foreign-run' })]);
      if (damage === 'owner') await f.db.query('update pa24.task_plan_notice set destination = $2 where id = $1', [notice.id, JSON.stringify({ ...notice.destination, ownerId: 'foreign-owner' })]);
      if (damage === 'component') await f.db.query("update pa24.task_plan_delivery set component = 'audio' where outbox_id = $1", [out.id]);
      const broken = await f.create(), rejected = await inspectRecovery(f.context, broken.backupDir, join(f.root, 'bad-weixin-' + damage), false);
      expect(rejected.steps.find(step => step.id === 'files')).toMatchObject({ status: 'passed' });
      expect(rejected.steps.find(step => step.id === 'ledger')).toMatchObject({ status: 'failed' });
      expect(rejected.steps.find(step => step.id === 'ledger').message).toMatch(/微信计划.*关联/);
      expect(rejected.complete).toBe(false); expect(rejected.productionReady).toBe(false);
      await f.db.query('update pa24.outbox set association = $2 where id = $1', [out.id, JSON.stringify(out.association)]);
      await f.db.query('update pa24.task_plan_notice set destination = $2 where id = $1', [notice.id, JSON.stringify(notice.destination)]);
      await f.db.query("update pa24.task_plan_delivery set component = 'text' where outbox_id = $1", [out.id]);
    }
    expect((await f.repo.skillRuns.get(run.id)).result).toBe('须保留的原计划结果');
    expect((await f.repo.planResults.inspect(run.id))[0].deliveries[0].outbox).toMatchObject({ status: 'pending', attempts: 0 });
  }, 180000);
  it('separate durable create/verify facts, repeat request has one artifact; interrupt stays unresolved', async () => {
    const f = await fixture(kind);
    const input = { workspaceBinding: 'binding-a', requestId: 'same-create-request', targetDir: join(f.root, 'backups') };
    const first = await f.service.run('create', input, 'local');
    // Existing records fingerprint the absent backupDir as literal undefined.
    expect(first.record.request_hash).toBe(sha(`{"actor":"local","backupDir":undefined,"confirm":false,"operation":"create","previewToken":null,"targetDir":${JSON.stringify(input.targetDir)}}`));
    const repeated = await f.service.run('create', input, 'local');
    expect(first.record.status).toBe('succeeded'); expect(repeated.record.id).toBe(first.record.id); expect(repeated.repeated).toBe(true);
    expect(await readdir(join(f.root, 'backups'))).toHaveLength(1);
    const verify = await f.service.run('verify', { workspaceBinding: 'binding-a', requestId: 'verify-request', backupDir: first.backupDir }, 'local');
    expect(verify.record.id).not.toBe(first.record.id);
    expect(verify.steps.find(step => step.id === 'ledger').status).toBe('passed');
    expect(verify.steps.find(step => step.id === 'sessions').status).toBe('not_checked');
    expect(verify.complete).toBe(false); expect((await f.repo.backups.get(first.record.id, f.context.workspaceId)).status).toBe('succeeded');
    const active = await f.repo.backups.begin({ requestId: 'interrupted-request', requestHash: 'abc', workspaceId: f.context.workspaceId, actor: 'local', operation: 'verify' });
    await f.repo.backups.interrupted(); expect((await f.repo.backups.get(active.row.id, f.context.workspaceId)).status).toBe('interrupted');
    await expect(f.service.list({ workspaceBinding: 'foreign' })).rejects.toThrow('切换');
    expect((await f.service.list({ workspaceBinding: 'binding-a', operation: 'create' })).total).toBe(1);
    await expect(f.service.run('create', { ...input, targetDir: '/different' }, 'local')).rejects.toThrow('标识');
  }, 180_000);
  it('actual native ledger import is readable under restricted role; source bytes unchanged', async () => {
    const f = await fixture(kind);
    await f.db.query("insert into pa24.memo (id,topic,content,source) values ('memo-one','topic','actual durable content','test')");
    const created = await f.create();
    const native = await openBackupLedger(created.backupDir, kind);
    try {
      expect((await native.query('select content from pa24.memo where id=$1', ['memo-one'])).rows[0].content).toBe('actual durable content');
      expect(await native.integrity()).toEqual([]);
      if (kind === 'postgres') expect(native.versions.applicationRole).toContain('restricted');
    } finally { await native.close(); }
    expect((await f.db.query('select count(*) as n from pa24.memo')).rows[0].n).toBeTruthy();
  }, 180_000);
  it('worker controls and budget ownership survive import; foreign owners fail even with valid file hashes', async () => {
    const f = await fixture(kind);
    await f.db.query("insert into pa24.work_item (id,title,role,instruction,origin,parent_session_id,delivery,status) values ('w','work','memo','do it','local','parent','local','waiting_input')");
    await f.db.query("insert into pa24.worker_run (id,work_item_id,session_id,source,status,instruction,snapshot) values ('worker-r','w','child','manual','waiting','do it','{}')");
    await f.db.query("insert into pa24.skill_run_control (run_id,state) values ('worker-r',$1)", [JSON.stringify({ blocks: [{ kind: 'budget', key: 'budget:child' }] })]);
    await f.db.query("insert into pa24.budget_wait (run_id,work_item_id,session_id,reason) values ('worker-r','w','child','limit')");
    const good = await f.create();
    const result = await inspectRecovery(f.context, good.backupDir, join(f.root, 'valid-owner'), false);
    expect(result.steps.find(step => step.id === 'ledger').status).toBe('passed');
    expect(result.steps.find(step => step.id === 'remote-reconciliation').evidence.budget.waiting[0].run_id).toBe('worker-r');
    await f.db.query("update pa24.budget_wait set work_item_id = 'foreign'");
    const broken = await f.create();
    const failed = await inspectRecovery(f.context, broken.backupDir, join(f.root, 'wrong-owner'), false);
    expect(failed.steps.find(step => step.id === 'ledger')).toMatchObject({ status: 'failed' });
    expect(failed.steps.find(step => step.id === 'ledger').message).toContain('交办归属不符');
    expect(failed.steps.find(step => step.id === 'remote-reconciliation').evidence).toBeUndefined();
  }, 180_000);
  it('schema stamps do not certify a ledger with a missing required table or column', async () => {
    const f = await fixture(kind);
    for (const ddl of ['alter table pa24.outbox drop column target', 'drop table pa24.outbox' + (kind === 'postgres' ? ' cascade' : '')]) {
      await f.db.query(ddl);
      const created = await f.create();
      const result = await inspectRecovery(f.context, created.backupDir, join(f.root, randomUUID()), false);
      expect(result.steps.find(step => step.id === 'files').status).toBe('passed');
      expect(result.steps.find(step => step.id === 'ledger')).toMatchObject({ status: 'failed' });
      expect(result.steps.find(step => step.id === 'ledger').message).toContain('outbox');
      expect(result.steps.find(step => step.id === 'remote-reconciliation').evidence).toBeUndefined();
      expect(result.complete).toBe(false);
    }
  }, 180_000);
  it('missing note numbering object or counter row fails restore before claiming compatibility', async () => {
    const f = await fixture(kind);
    const damage = kind === 'sqlite' ? ['delete from pa24.note_seq', 'drop table pa24.note_seq'] : ['drop sequence pa24.note_seq'];
    for (const sql of damage) {
      await f.db.query(sql);
      const created = await f.create();
      const result = await inspectRecovery(f.context, created.backupDir, join(f.root, randomUUID()), false);
      expect(result.steps.find(step => step.id === 'files').status).toBe('passed');
      expect(result.steps.find(step => step.id === 'ledger')).toMatchObject({ status: 'failed' });
      expect(result.steps.find(step => step.id === 'ledger').message).toContain('note_seq');
      expect(result.complete).toBe(false);
    }
  }, 180_000);
  it('actual owner and linked original/Skill content, not rewritten manifest hashes, determine integrity', async () => {
    const f = await fixture(kind);
    await f.db.query("insert into pa24.note (id,title,status,origin) values ('n1','actual note','collecting','feishu')");
    await f.db.query(`insert into pa24.note_page (id,note_id,page_no,message_id,media_type,byte_size,sha256,storage_path,status) values ('page1','n1',1,'om1','image/png',3,$1,$2,'saved')`, [sha('abc'), join(f.sources.workspace, '.24pa/originals/n1/missing.png')]);
    const created = await f.create();
    const result = await inspectRecovery(f.context, created.backupDir, join(f.root, 'verify-missing'), false);
    expect(result.steps.find(step => step.id === 'materials')).toMatchObject({ status: 'failed' });
    expect(result.complete).toBe(false);
    const other = { ...f.context, workspaceId: randomUUID() };
    const wrong = await inspectRecovery(other, created.backupDir, join(f.root, 'verify-other'), false);
    expect(wrong.steps.find(step => step.id === 'ledger').message).toContain('归属');
    expect(wrong.steps.find(step => step.id === 'remote-reconciliation').evidence).toBeUndefined();
  }, 180_000);
});

it('格式 3 备份按原始字节验证并恢复二进制附件，源清单保持原样', async () => {
  const f = await fixture();
  const bytes = Buffer.from([0, 255, 128, 13, 10, 195, 40, 0]);
  await writeFile(join(f.sources.attachments, 'old.bin'), bytes);
  const { backupDir } = await f.create();
  const listing = JSON.parse(await readFile(join(backupDir, 'attachments-manifest.json'), 'utf8'));
  expect(listing.files).toEqual([{ path: 'old.bin', bytes: bytes.length, sha256: sha(bytes) }]);

  // Format 3 used a consistent SQLite snapshot, without the format 4 execution fence.
  const path = join(backupDir, 'backup-manifest.json');
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  manifest.formatVersion = 3;
  const name = 'workspace-manifest.json';
  const workspace = JSON.parse(await readFile(join(backupDir, name), 'utf8'));
  const marker = '.24pa/restore-isolation.json';
  workspace.files = workspace.files.filter(file => file.path !== marker);
  await rm(join(backupDir, 'workspace', marker));
  const index = Buffer.from(JSON.stringify(workspace));
  await writeFile(join(backupDir, name), index);
  Object.assign(manifest.parts.find(part => part.path === name), { sha256: sha(index), bytes: index.length });
  manifest.coverage.find(item => item.id === 'workspace').files = workspace.files.length;
  const source = Buffer.from(JSON.stringify(manifest));
  await writeFile(path, source);

  const target = join(f.root, 'copy');
  const preview = await previewRestore(f.context, backupDir);
  expect(preview.manifestHash).toBe(sha(source));
  const restored = await inspectRecovery(f.context, backupDir, target, true, preview.previewToken);
  expect(restored.steps.find(step => step.id === 'ledger').status).toBe('passed');
  expect(await readFile(join(target, 'attachments', 'old.bin'))).toEqual(bytes);
  await expect(assertLiveWorkspace(join(target, 'workspace'))).rejects.toThrow(/隔离/);
  expect(await readFile(path)).toEqual(source);
});

it('old backup merge retains current changes and purges old derived bodies, without modifying authority or backup', async () => {
  const f = await fixture(); const store = new MemoryStore(f.sources.workspace, { fs });
  await store.put(record('purged'), opts(0)); await store.put(record('kept'), opts(1));
  const created = await f.create(), oldBytes = await readFile(join(created.backupDir, 'workspace/.24pa/memory.json'));
  await store.remove('purged', opts(2)); await store.transition('purged', 'purge', opts(3));
  await store.put({ ...record('kept'), content: 'newest-current-value' }, opts(4));
  const currentBytes = await readFile(join(f.sources.workspace, '.24pa/memory.json'));
  const preview = await previewRestore(f.context, created.backupDir);
  expect(preview).toMatchObject({ protectedIds: ['purged'], conflicts: ['kept'] });
  const result = await inspectRecovery(f.context, created.backupDir, join(f.root, 'restored'), true, preview.previewToken);
  expect(result.steps.find(step => step.id === 'memory').status).toBe('passed');
  const copied = parseMemoryFile(await readFile(join(result.targetDir, 'workspace/.24pa/memory.json'), 'utf8'));
  expect(copied.records).toMatchObject([{ id: 'kept', content: 'newest-current-value' }]); expect(copied.tombstones[0].id).toBe('purged');
  for (const name of await readdir(join(result.targetDir, 'workspace/.24pa/changesets'))) expect(await readFile(join(result.targetDir, 'workspace/.24pa/changesets', name), 'utf8')).not.toContain('deleted-secret-body-purged');
  expect(await readFile(join(f.sources.workspace, '.24pa/memory.json'))).toEqual(currentBytes); expect(await readFile(join(created.backupDir, 'workspace/.24pa/memory.json'))).toEqual(oldBytes);
  await expect(assertLiveWorkspace(join(result.targetDir, 'workspace'))).rejects.toThrow('恢复隔离');
  await expect(assertLiveWorkspace(join(created.backupDir, 'workspace'))).rejects.toThrow('恢复隔离');
  await store.put({ ...record('kept'), content: 'changed again' }, opts(5));
  await expect(inspectRecovery(f.context, created.backupDir, join(f.root, 'stale'), true, preview.previewToken)).rejects.toThrow('预览');
  await expect(readFile(join(f.root, 'stale/backup-manifest.json'))).rejects.toThrow();
});

it('corrupt current JSON and pending audit block restoration; existing or source targets are untouched', async () => {
  const f = await fixture(); const created = await f.create();
  await writeFile(join(f.sources.workspace, '.24pa/memory.json'), '{bad');
  await expect(previewRestore(f.context, created.backupDir)).rejects.toThrow('JSON');
  await rm(join(f.sources.workspace, '.24pa/memory.json'));
  await writeFile(join(f.sources.workspace, '.24pa/memory-audit-pending.json'), '{}');
  await expect(previewRestore(f.context, created.backupDir)).rejects.toThrow('待核对');
  await rm(join(f.sources.workspace, '.24pa/memory-audit-pending.json'));
  await expect(inspectRecovery(f.context, created.backupDir, f.sources.workspace, false)).rejects.toThrow('隔离');
  await mkdir(join(f.root, 'existing')); await writeFile(join(f.root, 'existing/keep'), 'safe');
  await expect(inspectRecovery(f.context, created.backupDir, join(f.root, 'existing'), false)).rejects.toThrow();
  expect(await readFile(join(f.root, 'existing/keep'), 'utf8')).toBe('safe');
});

it.each(['changeset', 'audit', 'changed', 'missing-proof'])('memory integrity rejects %s even without tombstones; source and backup remain untouched', async damage => {
  const f = await fixture(), store = new MemoryStore(f.sources.workspace, { fs });
  await store.put(record('kept'), opts(0));
  const dir = join(f.sources.workspace, '.24pa'), history = join(dir, 'changesets');
  if (damage === 'changeset') await writeFile(join(history, (await readdir(history))[0]), '{broken');
  if (damage === 'audit') await writeFile(join(dir, 'memory-log.jsonl'), '{broken');
  if (damage === 'missing-proof') await rm(join(history, (await readdir(history))[0]));
  if (damage === 'changed') {
    const file = JSON.parse(await readFile(join(dir, 'memory.json'), 'utf8'));
    file.records[0].content = 'manual change with unchanged revision';
    await writeFile(join(dir, 'memory.json'), JSON.stringify(file));
  }
  const before = await readFile(join(dir, 'memory.json')), created = await f.create();
  const result = await inspectRecovery(f.context, created.backupDir, join(f.root, 'corrupt-memory'), false);
  expect(result.steps.find(step => step.id === 'files').status).toBe('passed');
  expect(result.steps.find(step => step.id === 'memory')).toMatchObject({ status: 'failed' });
  expect(result.complete).toBe(false); expect(result.productionReady).toBe(false);
  expect(await readFile(join(dir, 'memory.json'))).toEqual(before);
  expect(await readFile(join(created.backupDir, 'workspace/.24pa/memory.json'))).toEqual(before);
});

postgresTest('PG dump meta-command and server-program escape attempts fail in isolated restricted import', async () => {
  const f = await fixture('postgres'), created = await f.create();
  const file = join(created.backupDir, 'pa24.sql');
  const marker = join(f.root, 'must-not-exist');
  const original = await readFile(file);
  await writeFile(file, Buffer.concat([Buffer.from(`\\! touch ${marker}\n`), original]));
  await expect(openBackupLedger(created.backupDir, 'postgres')).rejects.toThrow('退出码');
  await expect(readFile(marker)).rejects.toThrow();
  await writeFile(file, Buffer.from(`COPY (SELECT 1) TO PROGRAM 'touch ${marker}';\n`));
  await expect(openBackupLedger(created.backupDir, 'postgres')).rejects.toThrow('退出码');
  await expect(readFile(marker)).rejects.toThrow();
}, 180_000);

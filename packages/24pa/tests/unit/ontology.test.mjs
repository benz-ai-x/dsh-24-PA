import { expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { checkLedger, ontologyCatalog, readObject, actOnObject } from '../../lib/ontology.js';
import { LEDGER } from '../helpers/superagent-dispatch.mjs';
import { rewindLedger } from '../helpers/ledger-rewind.mjs';

const { workspaceId, ownerOpenId } = LEDGER;
const ref = { workspaceId, kind: 'plan', id: 'day:Asia/Shanghai:2026-12-12', version: 2 };

it('四组目录的对象带归属，动作声明权限与证据；伪造角色不能选择处理器', async () => {
  const { objects, actions } = ontologyCatalog(workspaceId);
  expect(new Set(objects.map(o => o.kind)).size).toBe(29);
  expect(objects.every(o => o.id && o.authority && o.workspaceId === workspaceId && o.visibility)).toBe(true);
  expect(actions.every(a => a.role && a.authorization && a.input && a.handler && a.proof && a.requires)).toBe(true);
  const scope = { workspaceId, role: 'local-panel', run: vi.fn(async () => 'receipt') };
  const params = { expectedRevision: 2 };
  await expect(actOnObject(scope, 'confirmPlan', ref, { ...params, role: 'calendar' })).rejects.toThrow(/身份/);
  await expect(actOnObject(scope, 'executeCandidate', ref, params)).rejects.toThrow(/身份/);
  scope.role = 'calendar';
  await expect(actOnObject(scope, 'confirmPlan', { ...ref, version: 1 }, params)).rejects.toThrow(/版本/);
  expect(scope.run).not.toHaveBeenCalled();
  await expect(actOnObject(scope, 'confirmPlan', ref, params)).resolves.toBe('receipt');
  expect(scope.run).toHaveBeenCalledWith(ref, params);
});

it('日程动作只接受由当前交办或桌面绑定建立的调用，工作区和版本不能由参数替代', async () => {
  const run = vi.fn(async () => 'ok'), check = vi.fn(async () => {});
  const worker = { workspaceId, role: 'calendar', run, check };
  const work = { workspaceId, kind: 'work', id: 'work-1', version: 1 };
  const params = { action: 'calendar_create' };
  await expect(actOnObject({ ...worker, check: undefined }, params.action, work, params)).rejects.toThrow(/授权/);
  await expect(actOnObject(worker, params.action, { ...work, version: '1' }, params)).rejects.toThrow(/版本/);
  await expect(actOnObject(worker, 'calendar_cancel', work, params)).rejects.toThrow(/授权/);
  check.mockRejectedValueOnce(new Error('已撤权'));
  await expect(actOnObject(worker, params.action, work, params)).rejects.toThrow('撤权');
  const panel = { ...worker, role: 'local-panel' }, origin = { workspaceId, kind: 'workspace', id: workspaceId };
  await expect(actOnObject(panel, 'calendar_verify', { ...origin, id: 'other' }, {})).rejects.toThrow(/工作区/);
  expect(run).not.toHaveBeenCalled();
  for (const name of ['calendar_history', 'calendar_verify']) await expect(actOnObject(panel, name, origin, {})).resolves.toBe('ok');
  expect(check).toHaveBeenCalledTimes(3);
});


it('不忽略多余的限定，不以新版本代答，不返回其他工作区的证据', async () => {
  const resolve = vi.fn(async ref => ({ ref, evidence: [], relations: [], facts: {}, missing: [] }));
  for (const change of [{ workspaceId: 'other' }, { itemId: 'a' }, { kind: '__proto__' }, { kind: 'planItem' }, { version: null }, { owner: 'me' }])
    await expect(readObject(workspaceId, { ...ref, ...change }, resolve)).rejects.toThrow();
  expect(resolve).not.toHaveBeenCalled();
  for (const change of [{ ref: { ...ref, version: 3 } }, { evidence: [{ source: { ...ref, workspaceId: 'other' } }] }])
    await expect(readObject(workspaceId, ref, async r => ({ ...await resolve(r), ...change }))).rejects.toThrow(/不符/);
});

it('38 版副本的索引迁移中途失败回滚；重试、重开不改历史证据，账本与主人同时匹配', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pa24-ontology-')), path = join(dir, 'ledger.db');
  let db = new SqliteDb(path);
  try {
    await db.migrate(LEDGER);
    await rewindLedger(db, 38);
    const old = { content: { acceptedRevision: 3, results: [{ itemId: 'one' }] } };
    await db.query('insert into pa24.work_planning_revision (request_key, record_id, revision, record) values ($1,$2,$3,$4)',
      ['old', 'review:Asia/Shanghai:2026-12-12', 4, JSON.stringify(old)]);
    await db.query('alter table pa24.trigger_disposition rename to held');
    await expect(db.migrate(LEDGER)).rejects.toThrow();
    expect(await db.schemaVersion()).toBe(38);
    const index = () => db.query("select name from sqlite_master where type = 'index' and name = 'planning_acceptance_idx'");
    expect((await index()).rowCount).toBe(0);
    await db.query('alter table held rename to pa24_trigger_disposition');
    await db.migrate(LEDGER);
    await db.close();
    db = new SqliteDb(path);
    expect(await db.migrate(LEDGER)).toBeGreaterThanOrEqual(39);
    expect((await index()).rowCount).toBe(1);
    expect((await db.query('select record from pa24.work_planning_revision')).rows).toEqual([{ record: old }]);
    await checkLedger(db, workspaceId, ownerOpenId);
    await expect(checkLedger(db, 'other', ownerOpenId)).rejects.toThrow(/主人/);
    await expect(checkLedger(db, workspaceId, 'other')).rejects.toThrow(/主人/);
  } finally { await db.close(); await rm(dir, { recursive: true, force: true }); }
});

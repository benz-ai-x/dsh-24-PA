import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { MemoryStore, memoryStatementHash } from '../../lib/memory.js';
import { readMemoryObject } from '../../lib/ontology-memory.js';

const at = '2026-11-03T12:30:00.000Z';
const ref = { workspaceId: 'isolated', kind: 'memory', id: 'original-id' };
const fixture = {
  id: ref.id, category: 'fact', topic: 'private-topic', content: 'password=private-value', status: 'confirmed',
  source: '/Users/private-file', updatedAt: at, updatedBy: 'private-session', reason: 'private-maintenance',
  sourceCheck: { state: 'unavailable', checkedAt: at, evidence: 'private-credentials' },
};
const proof = { kind: 'owner_instruction', text: '请记住 private-value', reference: 'private-reference', by: 'private-session',
  at, statementHash: memoryStatementHash(fixture) };
let root, dir, path, store;
const open = () => new MemoryStore(root, { fs: { resolve: async file => file, readText: file => readFile(file, 'utf8') } });
const load = async (records, revision = 7, schemaVersion = 2) => {
  await mkdir(dir, { recursive: true });
  await writeFile(path, JSON.stringify({ schemaVersion, revision, records }));
};
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-memory-object-'));
  dir = join(root, '.24pa');
  path = join(dir, 'memory.json');
  store = open();
});
afterEach(async () => rm(root, { recursive: true, force: true }));

it('仅按 JSON 原编号和精确文件版本读取实际确认依据，不创建目录、不动待补审计和维护数据', async () => {
  await expect(readMemoryObject(store, ref)).rejects.toThrow('业务可见范围');
  expect(await readdir(root)).toEqual([]);
  const other = Array.from({ length: 110 }, (_, i) => ({ ...fixture, id: 'id-' + i, topic: String(i) }));
  await load([...other, { ...fixture, confirmation: proof, confirmationHistory: [proof], extra: 'private-extra' }]);
  const pending = join(dir, 'memory-audit-pending.json');
  await writeFile(pending, 'private-pending');
  const original = await readFile(path, 'utf8');
  const view = await readMemoryObject(store, ref);
  expect(view.ref).toEqual({ ...ref, version: 7 });
  expect(view.facts).toMatchObject({ category: 'fact', confirmation: 'verified', useAs: 'fact', sourceState: 'unavailable' });
  expect(view.evidence[1]).toMatchObject({ source: view.ref, observedAt: at, fact: 'memoryConfirmation',
    value: { kind: 'owner_instruction', statementHash: proof.statementHash, instructionHash: expect.stringMatching(/^[0-9a-f]{64}$/) } });
  expect(view.missing).toEqual([]);
  expect(JSON.stringify(view)).not.toMatch(/private-|password|Users|confirmationHistory/);
  expect(await readMemoryObject(open(), view.ref)).toEqual(view);
  for (const version of [6, 8, '7']) await expect(readMemoryObject(store, { ...ref, version })).rejects.toThrow('版本');
  expect(await readFile(path, 'utf8')).toEqual(original);
  expect(await readFile(pending, 'utf8')).toBe('private-pending');
  expect((await readdir(dir)).sort()).toEqual(['memory-audit-pending.json', 'memory.json']);
});

it('旧 confirmed、仅笔记获批、修改陈述后保留的旧凭证都只能作为线索', async () => {
  for (const row of [fixture, { ...fixture, source: '手写笔记已获批', status: 'unverified' }, { ...fixture, content: '改写', confirmation: proof }]) {
    await load([row], 7, 1);
    const view = await readMemoryObject(store, ref);
    expect(view.facts.useAs).toBe('clue');
    expect(view.missing.join('')).toContain('确认依据');
    expect(view.evidence).toHaveLength(1);
  }
});

it('同一编号在回收、停用、过期或冲突未解决时不能读取，坏文件不泄漏片段或沿用缓存', async () => {
  await load([{ ...fixture, confirmation: proof }]);
  const previous = await readMemoryObject(store, ref);
  for (const fields of [{ lifecycle: 'recycled' }, { lifecycle: 'inactive' }, { validUntil: '2000-01-01' },
    { conflict: { state: 'unresolved', relatedIds: [], reason: 'private-issue' } }]) {
    await load([{ ...fixture, ...fields }], 8);
    await expect(readMemoryObject(store, previous.ref)).rejects.toThrow('版本');
    await expect(readMemoryObject(store, ref)).rejects.toThrow('业务可见范围');
  }
  await writeFile(path, 'private-password');
  await expect(readMemoryObject(store, ref)).rejects.toThrow(/^无法读取当前记忆 JSON，请在记忆管理中核对文件和版本。$/);
});

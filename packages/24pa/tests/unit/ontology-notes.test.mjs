// Constructed legacy and damaged records, never actual notes or card secrets.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SourceRegistry } from '../../lib/source-registry.js';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { freezeNoteDerivation } from '../../lib/note-derivation.js';
import { materialFingerprint } from '../../lib/material-draft.js';
import { pendingReviewLine } from '../../lib/handwriting.js';
import { executeCandidate, readNoteObject } from '../../lib/ontology-notes.js';

let db, repos;
const noteId = 'N-1', versionId = 'N-1:v1', workspaceId = 'test', owner = 'test-owner';
const versionRef = { workspaceId, kind: 'noteVersion', id: versionId };
const candidate = { workspaceId, kind: 'candidateAction', noteId, versionId, id: 'legacy-1-0' };
const parameters = { summary: '准备材料' };
const params = { requestId: 'only-one', authorization: { confirmed: true, noteId, versionId, candidateId: candidate.id,
  parametersFingerprint: materialFingerprint(parameters), instruction: '明确授权只创建这一项' } };
const read = ref => readNoteObject(repos, owner, ref);
const refused = vi.fn(async () => { throw new Error('不应到达处理器'); });
const run = (input, ref = candidate, identity = owner) => executeCandidate(repos, identity, ref, input, refused, refused, {
  registry: Object.assign(new SourceRegistry({}), { list: async () => ({ config: { defaults: { todo: null }, entries: [] }, entries: [] }) }), bind: refused, timeZone: 'Asia/Shanghai',
});

beforeEach(async () => {
  refused.mockClear();
  db = new SqliteDb(':memory:');
  await db.migrate();
  repos = createRepos(db);
  await repos.notes.insertNote({ id: noteId, title: '笔记', origin: 'feishu' });
  const xml = `<p>${pendingReviewLine(noteId, 1)}</p><p>请准备材料</p><img token="image-secret"/>`;
  const content = freezeNoteDerivation({ transcript: '请准备材料', candidates: [parameters] }, xml, xml, 'original');
  await repos.notes.insertVersion({ id: versionId, note_id: noteId, version: 1, doc_id: 'private-doc', doc_url: null, doc_revision: null,
    fingerprint: 'original', normalized_text: 'unused', doc_snapshot: xml, status: 'approved', content });
  await db.query(`insert into pa24.review_decision (id,note_id,version_id,decision,reviewer_open_id,token,fingerprint)
    values ('rvw-1',$1,$2,'approve',$3,'private-token:derived','original')`, [noteId, versionId, owner]);
});
afterEach(async () => db.close());

it('原编号冻结凭证、候选和缺项只看本地，旧候选位置保留对应版本', async () => {
  const view = await read(versionRef);
  expect(view.facts).toMatchObject({ current: true, approved: true, scope: 'bodyAndCandidates', transcript: '请准备材料', lastVerification: null });
  const reviewed = await read(view.relations.find(row => row.purpose === 'reviewedBy').target);
  expect(reviewed.facts).toMatchObject({ ownerReviewed: true, decision: 'approve', decidedAt: expect.any(String) });
  const action = await read(view.relations.find(row => row.purpose === 'hasCandidate').target);
  expect(action.ref).toMatchObject(candidate);
  expect(action.facts).toMatchObject({ parameters, authorized: false, parametersFingerprint: params.authorization.parametersFingerprint });
  expect(action.missing.join('')).toMatch(/引文.*行动授权/);
  expect(JSON.stringify([view, reviewed, action])).not.toMatch(/private-token|image-secret|private-doc|test-owner/);
  for (const badRef of [{ ...candidate, noteId: 'another' }, { ...candidate, versionId: undefined },
    { ...versionRef, version: 2 }, { ...reviewed.ref, id: 'rvw-another' }]) await expect(read(badRef)).rejects.toThrow();
});

it('凭证、资料指令、交办授权或错误参数均不构成主人对该项的行动授权', async () => {
  for (const args of [{}, { instruction: '请准备材料', reviewDecision: 'rvw-1', mandate: 'granted' },
    ...[{ confirmed: false }, { instruction: ' ' }, { sourceId: 'new-target' }, { parametersFingerprint: 'changed' }, { candidateId: 'other' },
      { versionId: 'N-1:v2' }, { noteId: 'N-2' }].map(fields => ({ ...params, authorization: { ...params.authorization, ...fields } }))]) {
    await expect(run(args)).rejects.toThrow('行动授权');
  }
  await expect(run(params, candidate, 'other-owner')).rejects.toThrow('当前主人');
  await db.query("update pa24.review_decision set fingerprint='different'");
  expect((await read(versionRef)).facts.approved).toBe(false);
  await expect(run(params)).rejects.toThrow('审核凭证');
  expect(refused).not.toHaveBeenCalled();
  expect(await repos.notes.actionLinks(noteId)).toEqual([]);
});

it('旧凭证缺范围时不推断，正文审核或派生失效时不取旧派生字段', async () => {
  await db.query("update pa24.review_decision set token='pre-scope'");
  const historic = await read(versionRef);
  expect(historic.facts).toMatchObject({ approved: true, scope: 'unknown' });
  expect(historic.missing.join('')).toContain('审核范围');
  await expect(run(params)).rejects.toThrow('审核凭证');
  await db.query("update pa24.review_decision set token='private-token:body'");
  expect((await read(versionRef)).relations.map(row => row.purpose)).toEqual(['reviewedBy']);
  const version = await repos.notes.getVersion(versionId);
  await db.query('update pa24.note_version set content=$1', [JSON.stringify({ ...version.content, summary: '伪造摘要' })]);
  const body = await read(versionRef);
  expect(body.facts).toMatchObject({ scope: 'body', transcript: '请准备材料', summary: null });
  expect(body.relations.map(row => row.purpose)).toEqual(['reviewedBy']);
  expect(body.missing.join('')).toContain('同源');
  expect(JSON.stringify(body)).not.toMatch(/伪造|image-secret|审核状态/);
  await expect(read(candidate)).rejects.toThrow('候选行动');
  expect(refused).not.toHaveBeenCalled();
});

it('旧关联缺授权字段或操作时保留可查记录，不赋予可执行权限', async () => {
  await repos.notes.linkAction({ note_id: noteId, candidate_id: candidate.id, version_id: versionId, parameters,
    operation_id: 'note.action:N-1:v1:0', authorization_record: { versionId, sourceSessionId: 'must-not-leak' } });
  const view = await read(candidate);
  expect(view.facts.authorized).toBe(false);
  const authorization = await read(view.relations.find(row => row.purpose === 'authorizationRecord').target);
  expect(authorization.facts.complete).toBe(false);
  expect(authorization.missing.join('')).toMatch(/依据不完整.*操作记录/);
  expect(JSON.stringify(authorization)).not.toContain('must-not-leak');
  await expect(run(params)).rejects.toThrow('已有行动授权');
  expect(refused).not.toHaveBeenCalled();
});

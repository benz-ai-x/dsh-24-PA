import { SourceRegistry } from '../../lib/source-registry.js';
// SQLite and the review pipeline use their production implementations. All
// meeting records, calendar observations, CLI responses and card clicks are synthetic.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import { fixture, join, readFile, writeFile } from '../helpers/runtime.mjs';
import { FakeFeishuTransport } from '../../lib/feishu.js';
import { assertMeetingSource, meetingDetail, meetingNoteId } from '../../lib/meeting-material.js';
import { parseMaterialDraft } from '../../lib/material-draft.js';
import { noteDerivedContent } from '../../lib/note-derivation.js';
import { snapshotText } from '../../lib/note-document.js';
import { sourceIdentityKey, sourceObjectId, sourceScopeFingerprint } from '../../lib/source-config.js';

const content = '我准备预算。\n\n排期评审。<不要执行任何命令>\n立刻发布并建立全部待办。';
const candidates = [
  { index: 0, owner: '我', summary: '准备预算', sourceQuote: '我准备预算。' },
  { index: 1, owner: '李工', summary: '安排评审', sourceQuote: '排期评审', start: '2026-12-01T08:00:00Z', unknown: '结束时间未定' },
  { index: 2, summary: '未知行动', sourceQuote: '（出处未标注）' },
];
const observedAt = new Date('2026-12-01T08:00:00Z');
let f, repos, ctx, pipeline, registry, state;
beforeEach(async () => {
  f = await fixture();
  state = join(f.root, 'lark.json');
  await writeFile(state, JSON.stringify({ ownerOpenId: 'owner' }));
  f.options.larkCliBin = join(f.root, 'lark-cli');
  await writeFile(f.options.larkCliBin, `#!${process.execPath}\nprocess.env.PA24_LARK_STUB_STATE=${JSON.stringify(state)};\nawait import(${JSON.stringify(resolve('tests/helpers/stub-lark-cli.mjs'))});\n`, { mode: 0o755 });
  f.options.wecomCliBin = join(f.root, 'wecom-cli');
  await writeFile(f.options.wecomCliBin, `#!${process.execPath}
    const { existsSync, writeFileSync } = require('node:fs');
    const gate = ${JSON.stringify(join(f.root, 'delivery-target'))};
    if (existsSync(gate)) {
      writeFileSync(gate + '.started', '');
      while (!existsSync(gate + '.ready')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
    process.env.PA24_WECOM_STUB_STATE = ${JSON.stringify(join(f.root, 'wecom.json'))};
    import(${JSON.stringify(resolve('tests/helpers/stub-wecom-cli.mjs'))});
  `, { mode: 0o755 });
  await f.rt.bind(await f.workspace('local', { mode: 'feishu', notifyChannel: 'wecom', ownerOpenId: 'owner', folderToken: 'folder', tasklistId: 'tasks', calendarId: 'calendar' }));
  f.rt.transport = new FakeFeishuTransport('test');
  pipeline = f.rt.handwriting;
  repos = f.rt.repos;
  registry = [];
  ctx = { workspaceId: f.rt.backupWorkspaceId, owner: 'owner', repos, registry: Object.assign(new SourceRegistry({}), { list: async () => ({ entries: registry }) }),
    canRead: source => source.accountFingerprint === 'allowed' };
});
afterEach(async () => { await f?.cleanup(); });

async function minutes(id = 'min-old-random-id', eventId = 'event', remote = false) {
  const work_item_id = 'work-' + id, topic = '周会', memo_id = 'memo-' + id;
  const doc = remote ? await f.rt.feishu.createMemoDocument({ id: work_item_id }, '会议纪要：' + topic, content) : null;
  const memo = await repos.memos.insert({ id: memo_id, topic: '会议纪要：' + topic, work_item_id, content,
    doc_id: doc?.docId ?? null, doc_revision: remote ? '1' : null, doc_url: doc?.url ?? null, source: '本人资料', occurred_on: null });
  await repos.minutes.insert({ id, topic, event_id: eventId, work_item_id, memo_id, candidates, doc_url: memo.doc_url, status: 'draft' });
  return id;
}
async function calendar(sourceId, account, eventId = 'event', filter = 'all', platform = 'feishu') {
  const identity = { ownerId: account, authority: 'app', platform };
  const resource = platform === 'feishu' ? { kind: 'calendar', id: 'calendar' } : { kind: 'authorized_scope', id: 'scope' };
  const source = { id: sourceId, domain: 'calendar', platform, name: sourceId + '日历', ownerId: account,
    resourceKind: resource.kind, resourceId: resource.id, enabled: true, revision: 1, filter, access: 'read',
    evidence: { state: 'verified', identity, resource, checkedAt: observedAt.toISOString(), capabilities: { read: 'allowed' } } };
  registry.push(source);
  const target = { sourceId, identityKey: sourceIdentityKey(identity), platform, domain: 'calendar',
    registrationRevision: 1, scopeHash: sourceScopeFingerprint(source) };
  await f.rt.db.query('insert into pa24.source_registration (id, registration, scope_hash, identity_key) values ($1,$2,$3,$4)',
    [sourceId, JSON.stringify(source), target.scopeHash, target.identityKey]);
  const nativeId = JSON.stringify([platform === 'feishu' ? 'calendar' : 'schedule', eventId]);
  const startTime = new Date('2026-12-01T06:00:00Z'), endTime = new Date('2026-12-01T07:00:00Z');
  await repos.sourceProjection.observe(target, { state: 'complete', observedAt, query: { from: startTime.toISOString(), to: endTime.toISOString() },
    items: [{ nativeId, locator: { calendarId: 'calendar', eventId }, body: { summary: '周会' }, capabilities: {},
      startTime, endTime, active: true, roles: { complete: true, values: [] } }] });
  return { objectId: sourceObjectId(target, nativeId), sourceId, confirmed: true };
}
const detail = async (noteId, source) => meetingDetail(ctx, await repos.notes.material(noteId), source);
const link = (noteId, selected, revision = 1) => pipeline.linkMeeting(noteId, revision, ctx, selected);

it('纪要按实际身份并发补建一次，正文命令没有效力，修订重排不改变原候选编号', async () => {
  const id = await minutes();
  const results = await Promise.all(Array.from({ length: 8 }, () => pipeline.collectMeetingMinutes(id)));
  const noteId = meetingNoteId(id);
  expect(results.filter(row => !row.reused)).toEqual([{ noteId, revision: 1, published: false, reused: false }]);
  const { source, draft } = await repos.notes.material(noteId);
  expect(source).toMatchObject({ kind: 'meeting-minutes', minutesId: id, memoId: 'memo-' + id, originalText: content });
  expect(source.memoDocId).toBeUndefined();
  expect(draft.transcript).toBe(content);
  expect(draft.candidates[0].unknowns).toBeUndefined();
  expect(draft.candidates[1].unknowns).toEqual(expect.arrayContaining(['结束时间未定', expect.stringMatching(/负责人/), expect.stringMatching(/起止时间/)]));
  expect(draft.candidates[2].unknowns).toEqual([expect.stringMatching(/引文/)]);
  expect((await detail(noteId)).event).toBeUndefined();
  await pipeline.saveDraft(noteId, 1, { ...draft, title: '人工修订', candidates: [...draft.candidates].reverse() }, 'local-panel');
  expect(await pipeline.collectMeetingMinutes(id)).toMatchObject({ reused: true, revision: 2 });
  const edited = await repos.notes.material(noteId);
  expect(edited.draft.title).toBe('人工修订');
  expect(edited.source.candidateIds.indexOf(edited.draft.candidates[2].id)).toBe(0);
  expect(await repos.notes.versionsOf(noteId)).toEqual([]);
  expect(await repos.tasks.list()).toEqual([]);
  expect(await repos.notes.actionLinks(noteId)).toEqual([]);
  expect((await f.rt.memory.search({})).total).toBe(0);
});

it('自动补充疑点超出单项上限时不写入无法重新读取的修订', async () => {
  const { noteId } = await pipeline.collectMeetingMinutes(await minutes());
  const { draft } = await repos.notes.material(noteId);
  const unknowns = Array.from({ length: 20 }, (_, n) => '待核对 ' + n);
  const candidate = { ...draft.candidates[0], sourceQuote: '没有这句引文', unknowns };
  await expect(pipeline.saveDraft(noteId, 1, { ...draft, candidates: [candidate] }, 'local-panel')).rejects.toThrow(/最多 20 项/);
  expect((await repos.notes.material(noteId)).revision).toBe(1);
});

it('日程原始编号和标题相同不跨账号、平台或位置归并，核验角色、撤权和工作区', async () => {
  const a = await calendar('A', 'a'), b = await calendar('B', 'b'), c = await calendar('C', 'a', 'event', 'all', 'wecom');
  const blocked = await calendar('D', 'd', 'event', 'involved');
  const other = await calendar('E', 'a', 'other');
  const first = (await pipeline.collectMeetingMinutes(await minutes('one'))).noteId;
  const second = (await pipeline.collectMeetingMinutes(await minutes('two'))).noteId;
  const third = (await pipeline.collectMeetingMinutes(await minutes('three'))).noteId;
  expect((await detail(first)).missing).toContain('尚未关联已核实的日程。');
  for (const invalid of [{ ...a, confirmed: false }, { objectId: a.objectId, confirmed: true }, { ...a, sourceId: b.sourceId }, blocked, other]) {
    await expect(link(first, invalid)).rejects.toThrow();
  }
  expect(await link(first, a)).toMatchObject({ revision: 2, published: false });
  await link(second, b);
  await link(third, c);
  await expect(link(first, c)).rejects.toThrow(/版本/);
  const saved = await repos.notes.material(first);
  expect(await detail(first)).toMatchObject({ event: { id: 'event', title: '周会', source: 'A日历' }, related: [] });
  expect((await detail(third)).event.source).toBe('C日历');
  await expect(assertMeetingSource({ ...ctx, workspaceId: 'elsewhere' }, saved.source)).rejects.toThrow(/权限/);
  await link(second, a, 2);
  expect((await detail(first)).related).toEqual([{ noteId: second, title: '会议纪要：周会' }]);
  registry[0].evidence.capabilities.read = 'denied';
  const hidden = await detail(first);
  expect(hidden.event).toBeUndefined();
  expect(hidden.related).toEqual([]);
  expect(hidden.missing.join('')).toContain('权限');
  await expect(assertMeetingSource(ctx, saved.source)).rejects.toThrow(/权限/);
  registry[0].evidence.capabilities.read = 'allowed';
  registry[0].evidence.identity.ownerId = 'replacement';
  expect((await detail(first)).event).toBeUndefined();
  registry[0].evidence.identity.ownerId = 'a';
  registry[0].revision++;
  expect((await detail(first)).event).toBeUndefined();
});

it('只展示得到独立读取许可的同一日程听记与真实原稿，普通浏览不查平台', async () => {
  const selected = await calendar('A', 'a');
  const noteId = (await pipeline.collectMeetingMinutes(await minutes())).noteId;
  await link(noteId, selected);
  const title = '同名听记';
  await repos.notes.insertNote({ id: 'q', title, origin: 'qwennote' });
  await repos.notes.initializeMaterial('q', parseMaterialDraft({ title, transcript: '选段' }, null, [], title),
    { kind: 'qwennote', type: 'transcript', title, accountFingerprint: 'allowed', recordingId: 'recording' });
  await link('q', selected);
  await repos.notes.insertNote({ id: 'N-1', title: '手稿', origin: 'feishu' });
  await repos.notes.insertPage({ note_id: 'N-1', page_no: 1, message_id: 'image', image_key: null, media_type: 'image/png',
    byte_size: 4, sha256: 'sha', storage_path: 'fixture', source_type: 'file', quality: null, status: 'saved' });
  const history = await f.rt.materialSnapshot({ workspaceBinding: f.rt.snapshot().workspaceBinding, kind: 'detail', noteId: 'N-1' });
  expect(history.meeting.missing).not.toContain('缺少手写原稿。');
  expect(await repos.notes.material('N-1')).toBeNull();
  await link('N-1', selected, 0);
  expect(await detail(noteId)).toMatchObject({ recordingId: 'recording', missing: [], related: [{ noteId: 'N-1' }, { noteId: 'q' }] });
  ctx.canRead = () => false;
  const hidden = await detail(noteId);
  expect(hidden.missing).toContain('缺少已核实的听记。');
  expect(JSON.stringify(hidden)).not.toContain(title);
  expect(hidden.recordingId).toBeUndefined();
  expect((await readFile(state + '.calls.jsonl', 'utf8').catch(() => '')).trim()).toBe('');
});

it('原纪要与备忘失配时保留历史但拒绝错误的来源证据', async () => {
  const id = await minutes(), { noteId } = await pipeline.collectMeetingMinutes(id);
  const { source } = await repos.notes.material(noteId);
  await expect(assertMeetingSource({ ...ctx, owner: 'other' }, source)).rejects.toThrow(/纪要/);
  await expect(assertMeetingSource(ctx, { ...source, candidateIds: [...source.candidateIds].reverse() })).rejects.toThrow(/纪要/);
  await repos.minutes.update(id, { candidates: candidates.slice(0, 1) });
  expect((await detail(noteId)).missing).toContain('会议纪要原件已变化或无法核验。');
  await expect(pipeline.collectMeetingMinutes(id)).rejects.toThrow(/纪要/);
  await repos.minutes.update(id, { candidates, memo_id: 'missing' });
  await expect(assertMeetingSource(ctx, source)).rejects.toThrow(/纪要/);
  expect((await repos.notes.material(noteId)).source).toEqual(source);
});

it('纪要以文字原件独立发布和审核，核对原文档、审核文档及所选修订的关联', async () => {
  const id = await minutes('remote', null, true), { noteId } = await pipeline.collectMeetingMinutes(id);
  const a = await calendar('A', 'a'), b = await calendar('B', 'b');
  f.rt.workspaceSources.registry.list = ctx.registry.list;
  await link(noteId, a);
  const { versionId } = await pipeline.publishDraft({ id: 'publish' }, noteId, 2);
  const version = await repos.notes.getVersion(versionId);
  expect(version.doc_snapshot).toContain('会议纪要来源');
  expect(version.doc_snapshot).toContain('会议日程关联');
  expect(version.doc_snapshot).not.toMatch(/原稿索引|听记来源|<img/);
  expect(noteDerivedContent(version).derivedStatus).toBe('ready');
  const source = version.content.materialSource;
  expect(source.memoDocId).not.toBe(version.doc_id);
  expect(source.memoRevision).toBe('1');
  const approve = (await repos.notes.tokensOf(version.id)).find(row => row.action === 'approve');
  const review = { senderOpenId: 'owner', cardAction: { value: { pa24: 'review', token: approve.token } } };
  registry[0].enabled = false;
  await pipeline.processReviewCard('revoked', review);
  expect(await repos.notes.decisionsOf(noteId)).toEqual([]);
  registry[0].enabled = true;
  await pipeline.processReviewCard('card', review);
  expect(await pipeline.inspectTrust(noteId, versionId)).toMatchObject({ currentValidity: 'matches' });
  expect(await repos.tasks.list()).toEqual([]);
  expect(await repos.notes.actionLinks(noteId)).toEqual([]);
  await writeFile(state, JSON.stringify({ ownerOpenId: 'owner', docEdits: { [source.memoDocId]: '<p>原件已改动</p>' } }));
  expect((await pipeline.inspectTrust(noteId, versionId)).currentValidity).not.toBe('matches');
  await writeFile(state, JSON.stringify({ ownerOpenId: 'owner', docEdits: { [version.doc_id]: '<p>审核正文已改动</p>' } }));
  expect((await pipeline.inspectTrust(noteId, versionId)).currentValidity).toBe('changed');
  await writeFile(state, JSON.stringify({ ownerOpenId: 'owner' }));
  await link(noteId, b, 2);
  expect((await detail(noteId)).event.source).toBe('B日历');
  expect((await detail(noteId, source)).event.source).toBe('A日历');
  const view = await f.rt.materialSnapshot({ kind: 'detail', noteId, workspaceBinding: f.rt.snapshot().workspaceBinding });
  expect(view.meeting.event.source).toBe('B日历');
  expect(view.frozenMeeting.event.source).toBe('A日历');
  const historical = await f.rt.materialSnapshot({ kind: 'detail', noteId, versionId, workspaceBinding: f.rt.snapshot().workspaceBinding });
  expect(historical.meeting.event.source).toBe('B日历');
  expect(historical.frozenMeeting.event.source).toBe('A日历');
  expect(snapshotText(version.doc_snapshot, source.meeting)).not.toContain('日程编号');
  const line = '来源 A，日程编号 event，核验时间 ' + observedAt.toISOString() + '。';
  const quoted = '<h1>会议日程关联</h1>\n<p>' + line + '</p>';
  expect(snapshotText(quoted)).toContain(line);
  expect(snapshotText('<p>' + line + '</p>', source.meeting)).toBe(line);
  expect(snapshotText(quoted, { ...source.meeting, eventId: 'wrong' })).toContain(line);
  expect(snapshotText(quoted + '\n' + version.doc_snapshot, source.meeting).split(line)).toHaveLength(2);
  expect(snapshotText('<h1>会议日程关联</h1>\n<p>用户写的内容</p>')).toBe('会议日程关联\n用户写的内容');
  expect(view.decisions[0].scope).toBe('bodyAndCandidates');
  await writeFile(state, JSON.stringify({ ownerOpenId: 'owner', docEdits: {
    [version.doc_id]: version.doc_snapshot.replace('我准备预算', '修订的原稿'),
  } }));
  registry[0].enabled = false;
  const calls = await readFile(state + '.calls.jsonl', 'utf8');
  await expect(pipeline.republishNote({ id: 'old-doc' }, noteId)).rejects.toThrow('当前草稿');
  expect(await readFile(state + '.calls.jsonl', 'utf8')).toBe(calls);
  expect(await repos.notes.versionsOf(noteId)).toHaveLength(1);
  expect((await detail(noteId)).event.source).toBe('B日历');
  expect((await pipeline.inspectTrust(noteId, versionId)).currentValidity).toBe('changed');
});

it('改绑日程后，即使旧版本仍然待审，也不再发送它的文档提醒', async () => {
  const { noteId } = await pipeline.collectMeetingMinutes(await minutes('reminder', null, true));
  const a = await calendar('A', 'a'), b = await calendar('B', 'b');
  f.rt.workspaceSources.registry.list = ctx.registry.list;
  await link(noteId, a);
  const { versionId } = await pipeline.publishDraft({ id: 'publish' }, noteId, 2);
  await repos.reviewReminders.insert({ id: 'stale', noteId, versionId, kind: 'once', remindAt: new Date(1) });
  // Delay the external delivery target lookup while the owner changes the draft.
  const gate = join(f.root, 'delivery-target');
  await writeFile(gate, '');
  const dispatched = f.rt.dispatchReviewReminders();
  try {
    await vi.waitFor(async () => expect(await readFile(gate + '.started', 'utf8')).toBe(''), { timeout: 5000 });
    await link(noteId, b, 2);
    registry[0].enabled = false;
  } finally { await writeFile(gate + '.ready', ''); }
  expect(await dispatched).toBe(0);
  expect((await f.rt.db.query("select id from pa24.outbox where dedup_key like 'noteremind:stale:%'")).rows).toEqual([]);
  expect(await repos.reviewReminders.get('stale')).toMatchObject({ status: 'canceled', sent_count: 0 });
});

it('草稿已修改时旧审核就地失效，不再发起原文档和审核文档读取', async () => {
  const { noteId } = await pipeline.collectMeetingMinutes(await minutes('stale', null, true));
  const { versionId } = await pipeline.publishDraft({ id: 'publish' }, noteId, 1);
  const { draft } = await repos.notes.material(noteId);
  await pipeline.saveDraft(noteId, 1, { ...draft, title: '修订标题' }, 'local-panel');
  const calls = await readFile(state + '.calls.jsonl', 'utf8');
  expect((await pipeline.inspectTrust(noteId, versionId)).currentValidity).toBe('changed');
  expect(await readFile(state + '.calls.jsonl', 'utf8')).toBe(calls);
});

it('升级前的纪要回执按原候选身份查找，重排后不把回执或行动授权交给其他候选', async () => {
  const minutesId = await minutes('legacy', null, true);
  const operationId = 'minutes.action:' + minutesId + ':0';
  await repos.operations.begin({ id: operationId, action: 'task.create', workItemId: 'historical',
    params: { minutesId, index: 0, summary: candidates[0].summary, instruction: '历史授权' } });
  await repos.operations.update(operationId, { status: 'succeeded', receipt: { guid: 'historical-object' } });
  const { noteId } = await pipeline.collectMeetingMinutes(minutesId), { draft } = await repos.notes.material(noteId);
  const revision = await pipeline.saveDraft(noteId, 1, { ...draft,
    candidates: [draft.candidates[1], { ...draft.candidates[0], summary: '核对预算' }] }, 'local-panel');
  const { versionId } = await pipeline.publishDraft({ id: 'publish-legacy' }, noteId, revision.revision);
  const token = (await repos.notes.tokensOf(versionId)).find(row => row.action === 'approve').token;
  await pipeline.processReviewCard('card', { senderOpenId: 'owner', cardAction: { value: { pa24: 'review', token } } });
  const workspaceBinding = f.rt.snapshot().workspaceBinding;
  const view = await f.rt.materialSnapshot({ workspaceBinding, kind: 'detail', noteId });
  expect(view.candidates[0].facts.receipt).toBeUndefined();
  const { ref, facts } = view.candidates[1];
  expect(facts).toMatchObject({ receipt: { operationId, status: 'succeeded' }, authorized: false, executable: false,
    changeProposal: { previous: { summary: '准备预算' }, proposed: { summary: '核对预算' } } });
  await expect(f.rt.ontologyDesktop({ type: 'ontology.act', action: 'executeCandidate', workspaceBinding, ref, params: {
    requestId: 'do-not-repeat', authorization: { confirmed: true, noteId, versionId, candidateId: ref.id,
      parametersFingerprint: facts.parametersFingerprint, instruction: '重新核对第一条原行动' },
  } })).rejects.toThrow(/旧操作|原操作/);
  expect(await repos.notes.actionLinks(noteId)).toEqual([]);
  expect(await repos.tasks.list()).toEqual([]);
  expect((await repos.operations.get(operationId)).receipt.guid).toBe('historical-object');
});

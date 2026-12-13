// Synthetic records in an isolated SQLite ledger. No platform or account access.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fingerprintOf, noteDocumentXml } from '../../lib/handwriting.js';
import { materialSourceReference, parseMaterialDraft } from '../../lib/material-draft.js';
import { collectMeetingMinutes, selectMeeting } from '../../lib/meeting-material.js';
import { freezeNoteDerivation } from '../../lib/note-derivation.js';
import { canonicalDocument } from '../../lib/note-document.js';
import { discussionMaterial, readQuote, selectQuote } from '../../lib/project-material.js';
import { ProjectConversation } from '../../lib/project-conversation.js';
import { createRepos } from '../../lib/repo.js';
import { sourceObjectId } from '../../lib/repo/source-projection.js';
import { SourceRegistry } from '../../lib/source-registry.js';
import { SqliteDb } from '../../lib/sqlite.js';
import { hash } from '../../lib/util.js';

const transcript = '📌展陈的阿禾说我来交样稿。\n培训的阿禾说我来核预算。';
const owner = 'private-owner', workspaceId = 'workspace', eventId = 'event', calendarId = 'calendar';
const observedAt = new Date('2026-12-10T08:00:00Z');

it('同名讨论人按 UTF-16 原文位置分别引用，不默认选第一人，也不接受错位、空白或截断字符', () => {
  const first = transcript.indexOf('阿禾'), second = transcript.lastIndexOf('阿禾');
  expect(() => selectQuote(transcript, '阿禾')).toThrow('多处');
  expect(() => selectQuote('哈哈哈', '哈哈')).toThrow('多处');
  const a = selectQuote(transcript, '阿禾', first), b = selectQuote(transcript, '阿禾', second);
  expect(a).toEqual({ start: 5, end: 7, hash: hash('阿禾') });
  expect(b.start).toBeGreaterThan(a.end);
  expect(readQuote(transcript, b)).toBe('阿禾');
  expect(readQuote(transcript, selectQuote(transcript, '我来交样稿。'))).toBe('我来交样稿。');
  for (const text of ['', ' ', '\n', '我来交成稿', transcript[0]]) expect(() => selectQuote(transcript, text)).toThrow();
  for (const start of [-1, null, first - 1, first + 0.1, Infinity, '5']) expect(() => selectQuote(transcript, '阿禾', start)).toThrow();
  for (const patch of [{ start: -1 }, { end: a.start }, { end: 7.5 }, { end: 1000 }, { hash: hash('阿何') }])
    expect(() => readQuote(transcript, { ...a, ...patch })).toThrow();
  expect(() => readQuote(transcript.replace('阿禾', '阿何'), a)).toThrow();
  expect(() => readQuote(transcript, { start: 0, end: 1, hash: hash(transcript[0]) })).toThrow();
});

describe('项目讨论只取已核实的当前原件', () => {
  let db, repos, ctx, sources, probe, selected;
  beforeEach(async () => {
    db = new SqliteDb(':memory:');
    await db.migrate({ workspaceId, ownerOpenId: owner });
    repos = createRepos(db);
    sources = { version: 1, entries: ['a', 'b'].map(id => ({ id, name: id + '日历', ownerId: 'private-' + id,
      domain: 'calendar', platform: 'feishu', resourceKind: 'calendar', resourceId: calendarId,
      enabled: true, filter: 'all', access: 'read' })), defaults: { calendar: 'a' }, mappings: [] };
    probe = vi.fn(async row => ({ state: 'verified', checkedAt: observedAt.toISOString(),
      identity: { platform: row.platform, ownerId: row.ownerId, authority: 'private-app' },
      resource: { kind: 'calendar', id: calendarId }, capabilities: { read: 'allowed' } }));
    const registry = new SourceRegistry({ config: () => ({ sources }), repo: () => repos.sources, probe,
      gate: (_, run) => run(), connectionHash: () => 'private-connection' });
    ctx = { workspaceId, owner, repos, registry };
    for (const sourceId of ['a', 'b']) {
      const target = await registry.bind('calendar', { sourceId }, 'read');
      const nativeId = JSON.stringify([calendarId, eventId]);
      const startTime = new Date('2026-12-10T07:00:00Z'), endTime = observedAt;
      await repos.sourceProjection.observe(target, { state: 'complete', observedAt,
        query: { from: startTime.toISOString(), to: endTime.toISOString() },
        items: [{ nativeId, locator: { calendarId, eventId }, body: { summary: '同名周会' }, startTime, endTime,
          active: true, roles: { complete: true, values: [] }, capabilities: {} }] });
      if (sourceId === 'a') selected = { objectId: sourceObjectId(target, nativeId), sourceId, confirmed: true };
    }
    probe.mockClear();
  });
  afterEach(async () => { expect(probe).not.toHaveBeenCalled(); await db.close(); });

  async function minutes() {
    const work_item_id = 'private-work', topic = '星桥', memo_id = 'private-memo';
    await repos.memos.insert({ id: memo_id, topic, work_item_id, content: transcript, doc_id: 'private-doc',
      doc_revision: '1', doc_url: 'private-url', source: '本人资料', occurred_on: null });
    await repos.minutes.insert({ id: 'private-minutes', work_item_id, topic, event_id: eventId, memo_id,
      candidates: [{ index: 0, summary: '交样稿', sourceQuote: '我来交样稿。' }], doc_url: null, status: 'draft' });
    return (await collectMeetingMinutes(repos, owner, 'private-minutes')).noteId;
  }

  // Exercise the real ledger's version, publication marker and approval transaction
  // with a constructed review document. The Loader suite covers the card itself.
  async function approve(noteId, bodyOnly = false) {
    const { notes } = repos, { revision, draft, source } = await notes.material(noteId);
    const meeting = await selectMeeting(ctx, source, selected);
    const material = await notes.saveMaterial(noteId, revision, draft, 'local-panel', { ...source, meeting });
    const materialSource = materialSourceReference(material.source), recognized = { ...draft, materialSource };
    const pages = (await notes.pagesOf(noteId)).map(p => ({ pageNo: p.page_no, sha256: p.sha256, mediaType: p.media_type,
      byteSize: p.byte_size, sourceType: p.source_type }));
    const originals = pages.map(({ pageNo, sha256 }) => ({ pageNo, sha256 })), hashes = pages.map(p => p.sha256);
    const generated = noteDocumentXml(noteId, 1, recognized, pages);
    const xml = generated + '<img token="private-token"/>'.repeat(pages.length) + (bodyOnly ? '<p>另加说明</p>' : '');
    const normalized = canonicalDocument(xml, hashes), fingerprint = fingerprintOf(normalized, hashes);
    const versionId = noteId + ':v1', token = bodyOnly ? 'private-token:body' : 'private-token:derived';
    const content = { ...freezeNoteDerivation(recognized, generated, xml, fingerprint), materialSource,
      materialRevision: material.revision, originals, crops: [], documentResources: { hashes } };
    await notes.insertVersion({ id: versionId, note_id: noteId, version: 1, doc_id: 'private-review', doc_url: null,
      doc_revision: '2', fingerprint, normalized_text: normalized, doc_snapshot: xml, status: 'pending_review', content });
    await notes.markMaterialPublished(noteId, material.revision);
    await notes.insertToken({ note_id: noteId, version_id: versionId, token, owner_open_id: owner,
      action: 'approve', fingerprint, expires_at: new Date(Date.now() + 60000) });
    await db.withTransaction(tx => notes.decideVersion(tx, { decisionId: 'private-decision', noteId, versionId, token, fingerprint,
      reviewerOpenId: owner, noteStatus: 'approved', versionStatus: 'approved', decision: 'approve',
      notifyDedupKey: 'private-notify', notifyTarget: owner, notifyText: '审核完成' }));
    return (context = ctx) => discussionMaterial(context, noteId, versionId);
  }

  it('仅返回同版正文、可见日程和已审候选，换工作区、换主人、删源或重建同名来源均不改读其他账号', async () => {
    const noteId = await minutes(), read = await approve(noteId), result = await read();
    expect(result).toMatchObject({ noteId, version: 1, transcript, title: '星桥', candidates: [{ id: expect.any(String), summary: '交样稿' }],
      event: { title: '同名周会', id: eventId, source: 'a日历', observedAt: observedAt.toISOString() } });
    expect(JSON.stringify(result)).not.toContain('private-');
    expect(await repos.notes.actionLinks(noteId)).toEqual([]);
    expect(await repos.tasks.list()).toEqual([]);
    for (const patch of [{ owner: '' }, { owner: 'other' }, { workspaceId: 'other' }, { canRead: () => false }])
      await expect(read({ ...ctx, ...patch })).rejects.toThrow('无法核实');
    await expect(discussionMaterial(ctx, noteId, 'another:v1')).rejects.toThrow('无法核实');
    sources.entries[0].filter = 'involved';
    await expect(read()).rejects.toThrow('无法核实');
    sources.entries[0].filter = 'all';
    const removed = sources.entries.shift();
    await ctx.registry.synchronize();
    await expect(read()).rejects.toThrow('无法核实');
    sources.entries.unshift(removed);
    await ctx.registry.check(removed.id);
    probe.mockClear();
    await expect(read()).rejects.toThrow('无法核实');
  });

  it('按原会议定位候选，确认限后续本人消息，换工作区或过期预览均不能提交', async () => {
    const noteId = await minutes();
    const { versionId } = await (await approve(noteId))();
    await db.query("insert into pa24.project (id, name, goal) values ('one','星桥','展陈')");
    const service = new ProjectConversation();
    const message = { id: 'ask', text: '关联这次会议' };
    const source = { kind: 'session', sourceId: 'local', authority: 'here', turn: 1, messages: [message] };
    const context = { ...ctx, binding: 'bound', sessionId: 'local', authority: 'here', canRead: async () => true,
      ownerInput: async () => source, withMaterial: (_, run) => run() };
    const lookup = { action: 'project_material', name: '星桥' };
    expect((await service.run(context, lookup)).matches).toEqual([expect.objectContaining({ noteId, title: '星桥' })]);
    for (const patch of [{ kind: 'background' }, { sourceId: 'remote' }, { authority: 'other' }, { messages: [message, message] }])
      await expect(service.run({ ...context, ownerInput: async () => ({ ...source, ...patch }) }, lookup)).rejects.toThrow('本人会话');
    const draft = { action: 'project_preview', projectId: 'one', operation: 'link', expectedRevision: 0, noteId, versionId,
      discussedAt: '2025-12-10T07:30:00Z', participants: [{ text: '阿禾', start: transcript.indexOf('阿禾') }], commitments: [] };
    const preview = await service.run(context, draft);
    const submit = { action: 'project_confirm', projectIntentId: preview.projectIntentId };
    source.messages = [{ id: 'approve', text: preview.confirmationTextEn }];
    await expect(service.run(context, submit)).rejects.toThrow('已变化');
    source.turn++;
    for (const patch of [{ binding: 'different' }, { workspaceId: 'different' }, { owner: 'different' }])
      await expect(service.run({ ...context, ...patch }, submit)).rejects.toThrow('已变化');
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 601000);
    try { await expect(service.run(context, submit)).rejects.toThrow('已变化'); } finally { now.mockRestore(); }
    expect(await repos.projectDiscussions.list('one')).toEqual([]);
    const fresh = await service.run(context, draft);
    source.turn++;
    source.messages = [{ id: 'approve-again', text: fresh.confirmationText }];
    const confirm = { ...submit, projectIntentId: fresh.projectIntentId };
    expect(await service.run(context, confirm)).toMatchObject({ state: 'recorded', revision: 1 });
    expect(await service.run(context, confirm)).toMatchObject({ repeated: true });
    expect(await repos.projectDiscussions.list('one')).toHaveLength(1);
    sources.entries.shift();
    expect((await service.run(context, lookup)).matches).toEqual([]);
  });

  it('只批准正文时仅可引用该段，旧候选不随正文进入项目', async () => {
    const read = await approve(await minutes(), true);
    expect(await read()).toMatchObject({ transcript, candidates: [] });
  });

  it('已批准的整理正文与纪要原件存在冲突时不从新稿猜测原文位置', async () => {
    const noteId = await minutes();
    const { revision, draft } = await repos.notes.material(noteId);
    await repos.notes.saveMaterial(noteId, revision, { ...draft, transcript: transcript.replace('阿禾', '阿何') }, 'local-panel');
    const read = await approve(noteId);
    await expect(read()).rejects.toThrow('无法核实');
  });

  it('纪要原件变更、核验未知及后续新版本均停用原批准', async () => {
    const noteId = await minutes(), read = await approve(noteId), { notes } = repos;
    const memo = await repos.memos.get('private-memo');
    await repos.memos.insert({ ...memo, content: '同名周会，实际内容不同' });
    await expect(read()).rejects.toThrow('无法核实');
    await repos.memos.insert(memo);
    const version = await notes.latestVersion(noteId);
    await notes.updateVersion(version.id, { verify_result: 'unknown' });
    await expect(read()).rejects.toThrow('无法核实');
    await notes.updateVersion(version.id, { verify_result: 'matches', verify_fingerprint: version.fingerprint });
    expect((await read()).transcript).toBe(transcript);
    await notes.insertVersion({ ...version, id: noteId + ':v2', version: 2, status: 'pending_review' });
    await expect(read()).rejects.toThrow('无法核实');
  });

  it('审核后修改稿件即停止引用，原批准凭证保留', async () => {
    const noteId = await minutes(), read = await approve(noteId);
    const { revision, draft } = await repos.notes.material(noteId);
    await repos.notes.saveMaterial(noteId, revision, { ...draft, transcript: '已改稿' }, 'local-panel');
    await expect(read()).rejects.toThrow('无法核实');
    expect(await repos.notes.decisionsOf(noteId)).toHaveLength(1);
  });

  it('指纹、审核范围或派生正文有矛盾时不借用同名资料或旧摘要', async () => {
    const noteId = await minutes(), read = await approve(noteId);
    const version = await repos.notes.latestVersion(noteId);
    await db.query("update pa24.review_decision set token='legacy'");
    await expect(read()).rejects.toThrow('无法核实');
    await db.query("update pa24.review_decision set token='private-token:derived',fingerprint='wrong'");
    await expect(read()).rejects.toThrow('无法核实');
    await db.query('update pa24.review_decision set fingerprint=$1', [version.fingerprint]);
    await db.query('update pa24.note_version set content=$1', [JSON.stringify({ ...version.content, transcript: '另一个人' })]);
    await expect(read()).rejects.toThrow('无法核实');
    await db.query('update pa24.note_version set content=$1,doc_snapshot=$2', [JSON.stringify(version.content), version.doc_snapshot + '<p>更改</p>']);
    await expect(read()).rejects.toThrow('无法核实');
  });

  it.each([{ accountFingerprint: 'other' }, { bodyDigest: hash('新正文') }])('听记逐份核对读取凭证，变更 %o 后不显示留存选段', async change => {
    const toolName = 'mcp__qwennote__get_minutes_transcription', title = '转写', noteId = 'N-Q1234567890abcdefabcd';
    const access = { tools: [{ name: toolName }], configuration: 'private-config' };
    const receipt = { sessionId: 'private-session', callId: 'private-call', toolName, recordingId: 'record',
      readAt: observedAt.toISOString(), state: 'succeeded', configuration: access.configuration,
      accountFingerprint: 'private-account', bodyDigest: hash(transcript) };
    await repos.notes.recordReadEvidence(receipt);
    await repos.notes.insertNote({ id: noteId, origin: 'qwennote', title });
    await repos.notes.initializeMaterial(noteId, parseMaterialDraft({ title, transcript }, null, [], title), {
      ...receipt, title, type: 'transcript', kind: 'qwennote', sourceFingerprint: access.configuration,
      reference: receipt.recordingId, originalText: transcript, digest: hash(transcript) });
    const read = await approve(noteId);
    await expect(read()).rejects.toThrow('无法核实');
    ctx.canRead = source => repos.notes.qwenSourceAllowed(source, access);
    expect((await read()).transcript).toBe(transcript);
    await repos.notes.recordReadEvidence({ ...receipt, callId: 'another', ...change,
      readAt: '2026-12-10T09:00:00.000Z' });
    await expect(read()).rejects.toThrow('无法核实');
  });

  it('手写资料仅使用已保存且指纹一致的原稿页，路径不进入结果', async () => {
    const noteId = 'N-1', title = '手写';
    await repos.notes.insertNote({ id: noteId, title, origin: 'feishu' });
    await repos.notes.insertPage({ note_id: noteId, page_no: 1, message_id: 'private-message', image_key: null,
      media_type: 'image/png', byte_size: 4, sha256: hash('image'), storage_path: 'private-file',
      source_type: 'file', quality: null, status: 'saved' });
    await repos.notes.initializeMaterial(noteId, parseMaterialDraft({ title, transcript }, null, [1], title),
      { kind: 'handwriting', type: 'images', title });
    const read = await approve(noteId);
    expect(JSON.stringify(await read())).not.toContain('private-');
    await db.query("update pa24.note_page set sha256='other'");
    await expect(read()).rejects.toThrow('无法核实');
  });
});

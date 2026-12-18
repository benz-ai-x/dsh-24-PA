import { describeStorage } from '../helpers/storage-suites.mjs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chmod, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fixture, join, readFile, writeFile } from '../helpers/runtime.mjs';
import { FakeFeishuTransport } from '../../lib/feishu.js';
import { sha256Hex } from '../../lib/handwriting.js';
import { freezeNoteDerivation, noteDerivedContent } from '../../lib/note-derivation.js';
import { parseMaterialDraft, materialDiff } from '../../lib/material-draft.js';
import { qwenAccess, qwenReadEvidence, qwenReadObservation } from '../../lib/qwen-read-evidence.js';
import { startPgCluster } from '../helpers/pg.mjs';
import { rewindLedger } from '../helpers/ledger-rewind.mjs';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';

const transcription = 'mcp__qwennote__get_minutes_transcription';
const summary = 'mcp__qwennote__get_minutes_ai_summary';
const parameters = { type: 'object', properties: { minutesId: { type: 'string' } }, required: ['minutesId'] };
const tools = [transcription, summary, 'mcp__qwennote__replace_minutes_text'].map(name => ({ name, parameters }));
const configured = ['mcp__qwennote__*'];
const active = tools.map(tool => tool.name);
const access = qwenAccess(tools, active, configured, 'synthetic-local-profile');
const sourceText = '会议原话：周一准备材料。';
const instruction = '保存 minutes-1 的会议文字为待整理草稿';
const input = { action: 'import_minutes', callId: 'qwen-read-1', title: '项目会议', materialType: 'transcript', sourceText, reference: 'minutes-1', instruction };
const payload = { accountId: 'synthetic-account', minutesId: input.reference, transcription: sourceText, title: input.title };
const observedAt = Date.parse('2026-12-12T08:30:00Z');

function readEvents({ name = transcription, callId = input.callId, args = { minutesId: input.reference },
  text = JSON.stringify(payload), isError = false, time = observedAt } = {}) {
  const step = { turn: 3, step: 1 };
  return [
    { type: 'tool/call', seq: 7, time: time - 1, data: { ...step, callId, name, arguments: JSON.stringify(args) } },
    { type: 'tool/result', seq: 8, sourceEventSeqs: [7], time, data: { ...step, message: { role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId, isError, content: [{ type: 'text', text }] } } },
  ];
}

it('只核实一次同会话、有序、带原始编号和账号的转写或纪要正文', () => {
  const session = events => ({ id: 'local', ownEvents: () => events });
  const evidence = (events, scope = access) => qwenReadEvidence(session(events), input.callId, scope);
  expect(evidence(readEvents())).toMatchObject({ recordingId: 'minutes-1', type: 'transcript', content: sourceText,
    readAt: new Date(observedAt).toISOString(), bodyDigest: sha256Hex(sourceText) });
  const minutes = { accountId: 'synthetic-account', minutesId: 'minutes-1', summary: '项目纪要' };
  expect(evidence(readEvents({ name: summary, text: JSON.stringify(minutes) }))).toMatchObject({ type: 'minutes', content: '项目纪要' });
  for (const name of ['list_my_minutes', 'update_minutes_title', 'get_minutes_basic_info', 'get_minutes_keywords', 'read']) {
    const tool = { name: 'mcp__qwennote__' + name, parameters };
    const scope = qwenAccess([tool], [tool.name], configured, 'profile');
    expect(qwenReadObservation(session(readEvents({ name: tool.name })), input.callId, scope)).toBeNull();
    expect(() => evidence(readEvents({ name: tool.name }), scope)).toThrow('成功');
  }
  const [call, result] = readEvents();
  for (const rows of [[call], [result, call], [call, call, result], [call, result, result],
    [call, { ...result, sourceEventSeqs: [8] }], [call, { ...result, sourceEventSeqs: undefined }],
    [call, { ...result, data: { ...result.data, message: { ...result.data.message, source: { kind: 'tool', callId: 'wrong' } } } }], [call, { ...result, data: { ...result.data, turn: 4 } }],
    readEvents({ args: { id: input.reference } }), readEvents({ args: { minutesId: [input.reference] } }),
    readEvents({ args: { minutesId: 'minutes-11' } }), readEvents({ args: { minutesId: input.reference, anotherId: input.reference } }),
    readEvents({ isError: true }), readEvents({ name: summary }),
    ...['', 'ok', '[]', '(get_minutes_transcription returned no model-visible content)', JSON.stringify(minutes),
      ...[{ minutesId: null }, { accountId: '' }, { minutesId: 'foreign' }, { transcription: ' ' }, { transcription: '[]' }, { error: 'denied' }]
        .map(change => JSON.stringify({ ...payload, ...change }))].map(text => readEvents({ text }))]) {
    expect(() => evidence(rows)).toThrow('成功');
  }
  for (const scope of [qwenAccess([], active, configured, 'profile'), qwenAccess(tools, [], configured, 'profile'),
    qwenAccess(tools, active, [summary], 'profile'), qwenAccess([{ name: transcription, parameters: {} }], active, configured, 'profile')]) {
    expect(() => evidence(readEvents(), scope)).toThrow('成功');
  }
});

it('SQLite 升级保留旧回执，不能推测来源账号、编号或正文', async () => {
  const db = new SqliteDb(':memory:');
  try {
    await db.migrate(); await rewindLedger(db, 39);
    await db.query(`insert into pa24.material_read_evidence (session_id,call_id,tool_name,configuration,state)
      values ('legacy','old-call',$1,'old-config','succeeded')`, [transcription]);
    expect(await db.migrate()).toBeGreaterThanOrEqual(40);
    const notes = createRepos(db).notes;
    expect(await notes.latestReadEvidence(access)).toBeNull();
    expect((await db.query('select * from pa24.material_read_evidence')).rows).toMatchObject([
      { session_id: 'legacy', call_id: 'old-call', state: 'succeeded', recording_id: null, account_fingerprint: null, body_digest: null },
    ]);
  } finally { await db.close(); }
});

describeStorage(`M05 资料草稿、来源、审核及行动 (%s)`, backend => {
  let f, cluster, local, binding, workspace, child, events, ask, proposeSave;
  const bytes = Buffer.from([137,80,78,71,13,10,26,10]);
  beforeEach(async () => {
    f = await fixture();
    if (backend === 'postgres') { cluster = await startPgCluster(); f.options.env.PA24_TEST_DSN = cluster.dsn; }
    const bin = join(f.root, 'lark-cli'), state = join(f.root, 'lark.json');
    await writeFile(state, JSON.stringify({ ownerOpenId: 'owner' }));
    await writeFile(bin, `#!${process.execPath}\nprocess.env.PA24_LARK_STUB_STATE=${JSON.stringify(state)};\nawait import(${JSON.stringify(resolve('tests/helpers/stub-lark-cli.mjs'))});\n`); await chmod(bin, 0o755);
    f.options.larkCliBin = bin;
    workspace = await f.workspace('a', { mode: 'feishu', ownerOpenId: 'owner', folderToken: 'folder', calendarId: 'calendar', tasklistId: 'list', maxWorkers: 5,
      enabledWorkers: ['handwriting','tasks','calendar'], workerModels: { handwriting: { provider: 'test', model: 'vision-test' } }, extraLocalTools: ['mcp__qwennote__*'],
      ...(backend === 'postgres' ? { storage: 'postgres', pgDsnEnv: 'PA24_TEST_DSN' } : {}) });
    proposeSave = true;
    f.rt.interpretRequirement = vi.fn(async (_system, args) => JSON.stringify({ save: proposeSave, quote: JSON.parse(args).message }));
    ask = vi.fn(async ({ questions: [question] }) => ({ answers: [{ id: question.id, selected: [question.intent.approve] }] }));
    const previousGet = f.ctx.get;
    f.ctx.get = name => name === 'attachments' ? { admitPromptContent: async blocks => blocks }
      : name === 'userQuestions' ? { ask } : previousGet(name);
    f.ctx.tools = { getAll: () => tools };
    await f.rt.bind(workspace); f.rt.transport = new FakeFeishuTransport('test');
    local = f.agents.get(await f.rt.openLocalSession()); binding = f.rt.snapshot().workspaceBinding;
    f.rt.toolAuthority.noteExtraToolResolution({ requested: configured, active: sqlite ? active : ['mcp__qwennote__read'], filtered: [] });
    events = []; local.session.ownEvents = () => events;
    const path = join(workspace, '.24pa', 'originals', 'N-1', 'page.png'); await mkdir(resolve(path, '..'), { recursive: true }); await writeFile(path, bytes);
    await f.rt.repos.notes.insertNote({ id: 'N-1', title: '项目纪要', origin: 'feishu' });
    await f.rt.repos.notes.insertPage({ note_id: 'N-1', page_no: 1, message_id: 'image', image_key: 'image', media_type: 'image/png', byte_size: bytes.length, sha256: sha256Hex(bytes), storage_path: path, source_type: 'image', quality: null, status: 'saved' });
    child = { id: (await f.rt.delegate({ worker: 'handwriting', noteId: 'N-1', title: '整理', instruction: '整理原稿并发布审核' }, local)).workId };
  });
  afterEach(async () => { await f?.cleanup(); await cluster?.stop(); cluster = null; });
  const detail = noteId => f.rt.materialSnapshot({ workspaceBinding: binding, kind: 'detail', noteId: noteId || 'N-1' });
  const mutation = (action, args = {}) => f.rt.changeMaterial({ workspaceBinding: binding, action, noteId: 'N-1', requestId: crypto.randomUUID(), instruction: '主人明确核对并同意本次操作', ...args });
  const sqlite = backend === 'sqlite';
  const execute = (candidate, requestId = crypto.randomUUID()) => f.rt.ontologyDesktop({
    type: 'ontology.act', workspaceBinding: binding, action: 'executeCandidate', ref: candidate.ref,
    params: { requestId, authorization: { confirmed: true, noteId: candidate.ref.noteId, versionId: candidate.ref.versionId,
      candidateId: candidate.ref.id, parametersFingerprint: candidate.facts.parametersFingerprint, instruction: '本人仅授权所选一项和显示的办理位置' } },
  });
  const ready = async candidate => {
    if (!candidate.facts.needsTargetCheck) return candidate;
    const { noteId, versionId, id } = candidate.ref;
    await mutation('check_target', { noteId, versionId, candidateId: id });
    return (await detail(noteId)).candidates.find(row => row.ref.id === id);
  };
  const submit = extra => f.rt.workerActions.run({ action: 'note_submit', transcript: '李工完成报告；另行准备资料', summary: '项目纪要', candidates: [{ summary: '准备报告', sourceQuote: '李工完成报告' }, { summary: '准备资料' }], ...extra }, child);
  const decide = async (versionId, action) => {
    const token = (await f.rt.repos.notes.tokensOf(versionId)).find(row => row.action === action).token;
    await f.rt.handwriting.processReviewCard(action + '-' + crypto.randomUUID(), { senderOpenId: 'owner', cardAction: { value: { pa24: 'review', token } } });
  };
  const approve = versionId => decide(versionId, 'approve');
  const calls = async () => (await readFile(join(f.root, 'lark.json.calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);

  it('保存与发布分开、CAS 冲突、重识别不覆盖人工修订，旧按钮无法批准新草稿', async () => {
    const first = await submit(); const before = await detail(); const oldCalls = (await calls()).length;
    expect(noteDerivedContent(await f.rt.repos.notes.getVersion(before.selected.id)).derivedStatus).toBe('ready');
    const edited = { ...before.material.draft, transcript: '主人修正：王工完成报告', candidates: [...before.material.draft.candidates].reverse() };
    const saved = await mutation('save_draft', { expectedRevision: before.material.revision, draft: edited });
    expect(saved).toMatchObject({ saved: true, published: false }); expect((await calls()).length).toBe(oldCalls);
    await expect(mutation('save_draft', { expectedRevision: before.material.revision, draft: edited })).rejects.toThrow('已变化');
    await approve(first.versionId); expect((await f.rt.repos.notes.getVersion(first.versionId)).status).toBe('stale');
    expect(await submit({ transcript: '模型再识别：赵工完成报告' })).toMatchObject({ protectedDraft: true, published: false });
    const current = await detail(); expect(current.material.draft.transcript).toContain('王工'); expect(current.material.recognition.transcript).toContain('赵工');
    expect(current.diff.reordered).toBe(true); expect(current.diff.fields).toContain('transcript'); expect(current.diff.fieldChanges).toContainEqual({ field: 'transcript', before: '李工完成报告；另行准备资料', after: '主人修正：王工完成报告' }); expect(current.versions).toHaveLength(1);
    const next = await mutation('publish_draft', { expectedRevision: saved.revision });
    expect(next.version).toBe(2);
    expect(await mutation('publish_draft', { expectedRevision: saved.revision })).toMatchObject({ versionId: next.versionId, reused: true }); expect((await detail()).selected.content.transcript).toContain('王工');
    expect((await f.rt.repos.notes.getVersion(first.versionId)).status).toBe('superseded');
    await approve(next.versionId); expect((await detail()).selected.status).toBe('approved');
  });

  it('跨版本重排和改文保留候选关系；已成功对象返回变化建议，不重做', async () => {
    const first = await submit(); await approve(first.versionId);
    let view = await detail(); const candidateId = view.selected.content.candidates[0].id;
    const original = sqlite && await ready(view.candidates[0]);
    if (sqlite) {
      await expect(mutation('adopt_actions', { versionId: first.versionId, candidateIds: [candidateId] })).rejects.toThrow('单独确认');
      expect(await f.rt.repos.tasks.list()).toHaveLength(0);
      expect(await execute(original)).toMatchObject({ status: 'succeeded' });
    } else {
      expect(await mutation('adopt_actions', { versionId: first.versionId, candidateIds: [candidateId] })).toMatchObject({ executed: 1, failed: 0 });
    }
    const draft = { ...view.material.draft, candidates: [view.material.draft.candidates[1], { ...view.material.draft.candidates[0], summary: '准备修订报告' }] };
    const saved = await mutation('save_draft', { expectedRevision: view.material.revision, draft });
    const next = await mutation('publish_draft', { expectedRevision: saved.revision }); await approve(next.versionId);
    if (sqlite) {
      const changed = (await detail()).candidates[1];
      expect(changed.ref.id).toBe(candidateId);
      expect(changed.facts).toMatchObject({ executable: false, changeProposal: { previous: { summary: '准备报告' }, proposed: { summary: '准备修订报告' } } });
      await expect(execute(changed)).rejects.toThrow('其他版本');
    } else {
      const result = await mutation('adopt_actions', { versionId: next.versionId, candidateIds: [candidateId] });
      expect(result.results[0]).toMatchObject({ ok: true, reused: true, changeProposal: { proposed: { summary: '准备修订报告' } } });
    }
    expect((await f.rt.repos.tasks.list()).map(t => t.summary)).toEqual(['准备报告']);
    expect((await calls()).filter(row => row.args.includes('create') && row.args.includes('task'))).toHaveLength(1);
    expect((await f.rt.repos.notes.actionLinks('N-1'))[0]).toMatchObject({ version_id: first.versionId, candidate_id: candidateId, authorization_record: { owner: 'owner', versionId: first.versionId } });
    if (sqlite) await expect(execute(original)).rejects.toThrow('审核凭证');
    else await expect(mutation('adopt_actions', { versionId: first.versionId, candidateIds: [candidateId] })).rejects.toThrow(/修改|不一致/);
  });

  it('同版本重发只增加通知意图，重复 requestId 去重，不重复识别/发布；主体变化拒绝旧卡', async () => {
    const first = await submit(), before = (await calls()).filter(row => row.args.includes('+create')).length;
    const requestId = 'same-resend';
    await mutation('resend', { versionId: first.versionId, requestId }); await mutation('resend', { versionId: first.versionId, requestId });
    expect((await calls()).filter(row => row.args.includes('+create'))).toHaveLength(before);
    expect((await f.rt.repos.outbox.recent(20)).filter(o => o.dedup_key.includes(':resend:'))).toHaveLength(1);
    expect(await f.rt.repos.notes.versionsOf('N-1')).toHaveLength(1);
    const oldToken = (await f.rt.repos.notes.tokensOf(first.versionId)).find(t => t.action === 'approve').token;
    f.rt.config.ownerOpenId = 'new-owner';
    await f.rt.handwriting.processReviewCard('wrong-identity', { senderOpenId: 'owner', cardAction: { value: { pa24: 'review', token: oldToken } } });
    expect((await f.rt.repos.notes.getVersion(first.versionId)).status).toBe('pending_review');
  });

  const observe = async (args = {}) => {
    const rows = readEvents(args);
    events.push(...rows);
    f.rt.onSessionEvent(local.session, rows.at(-1));
    await vi.waitFor(async () => {
      const snapshot = await f.rt.minutesSnapshot();
      expect(new Date(snapshot.lastRead?.read_at).getTime()).toBe(args.time ?? observedAt);
    });
  };

  it.runIf(!sqlite)('听记依真实本地工具回执导入，无虚构原稿；明确保存后可走同一冻结审核流程', async () => {
    const call = { type: 'tool/call', data: { callId: 'qwen-read-1', name: 'mcp__qwennote__read', arguments: '{"id":"minutes-1"}' } };
    const result = { type: 'tool/result', data: { message: { toolCallId: 'qwen-read-1', content: [{ type: 'text', text: '会议原话：周一准备材料。' }] } } };
    events.push(call, result); f.rt.onSessionEvent(local.session, result);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(await f.rt.minutesSnapshot()).toMatchObject({ configured: true, mounted: true, lastRead: { state: 'succeeded' } });
    f.rt.toolAuthority.extra = null; expect(await f.rt.minutesSnapshot()).toMatchObject({ configured: true, mounted: null, lastRead: null });
    f.rt.toolAuthority.noteExtraToolResolution({ requested: ['mcp__qwennote__*'], active: ['mcp__qwennote__read'], filtered: [] });
    const input = { action: 'import_minutes', callId: 'qwen-read-1', title: '项目会议', materialType: 'transcript', sourceText: '会议原话：周一准备材料。', reference: 'minutes-1', instruction: '保存这份会议文字为待整理草稿' };
    const imported = await f.rt.notesTool(input, local);
    expect(imported).toMatchObject({ published: false, source: { kind: 'qwennote', type: 'transcript' } });
    expect(await f.rt.notesTool(input, local)).toMatchObject({ reused: true, noteId: imported.noteId });
    await expect(f.rt.notesTool({ ...input, sourceText: '伪造来源' }, local)).rejects.toThrow('不在实际');
    await expect(f.rt.notesTool(input, f.agents.get(f.rt.snapshot().workspace.accessSessionId))).rejects.toThrow('只能由本地');
    const view = await detail(imported.noteId); expect(view.pages).toEqual([]); expect(view.sourceText).toContain('会议原话');
    const published = await mutation('publish_draft', { noteId: imported.noteId, expectedRevision: imported.revision });
    const version = await f.rt.repos.notes.getVersion(published.versionId); expect(version.doc_snapshot).toContain('听记来源'); expect(version.doc_snapshot).not.toContain('原稿索引');
    expect(noteDerivedContent(version).derivedStatus).toBe('ready');
    await approve(published.versionId); expect((await f.rt.repos.notes.getVersion(published.versionId)).status).toBe('approved');
    expect(await f.rt.repos.tasks.list()).toEqual([]); expect((await f.rt.memory.search({})).total).toBe(0);
  });

  it.runIf(sqlite)('已审批单项遇到听记本地替换正文时不能执行，复核后可恢复', async () => {
    events.push({ type: 'turn/start', data: { turn: 3 } },
      { type: 'user/message', data: { id: 'owner-input', source: { kind: 'user' }, content: [{ type: 'text', text: instruction }] } });
    await observe();
    const imported = await f.rt.notesTool(input, local);
    const noteId = imported.noteId;
    const material = (await detail(noteId)).material;
    const saved = await mutation('save_draft', { noteId, expectedRevision: material.revision,
      draft: { ...material.draft, candidates: [{ summary: '准备材料', sourceQuote: '周一准备材料' }] } });
    const published = await mutation('publish_draft', { noteId, expectedRevision: saved.revision });
    await approve(published.versionId);
    const candidate = await ready((await detail(noteId)).candidates[0]);
    expect(candidate.facts.executable).toBe(true);
    const [call, result] = readEvents({ name: 'mcp__qwennote__replace_minutes_text', callId: 'replace-m1',
      args: { minutesId: input.reference, text: '周二准备材料' }, time: observedAt + 10 });
    events.push(call); f.rt.onSessionEvent(local.session, call);
    await vi.waitFor(async () => expect((await f.rt.minutesSnapshot()).lastRead.state).toBe('unverified'));
    await expect(execute(candidate)).rejects.toThrow(/来源|失效/);
    events.push(result); f.rt.onSessionEvent(local.session, result);
    await vi.waitFor(async () => expect((await f.rt.db.query("select read_at from pa24.material_read_evidence where call_id='replace-m1'")).rows[0].read_at.getTime()).toBe(observedAt + 10));
    await expect(execute(candidate)).rejects.toThrow(/来源|失效/);
    await observe({ callId: 'changed-read', text: JSON.stringify({...payload, transcription:'周二准备材料'}), time: observedAt + 20 });
    await expect(execute(candidate)).rejects.toThrow(/来源|失效/);
    expect(await f.rt.repos.tasks.list()).toEqual([]);
    expect(await f.rt.repos.notes.actionLinks(noteId)).toEqual([]);
    await observe({ callId: 'reread', time: observedAt + 30 });
    await execute(candidate);
    expect(await f.rt.repos.notes.actionLinks(noteId)).toHaveLength(1);
  });

  it.runIf(sqlite)('听记依真实本地工具回执导入，无虚构原稿；明确保存后可走同一冻结审核流程', async () => {
    expect(await f.rt.minutesSnapshot()).toMatchObject({ configured: true, mounted: true, lastRead: null });
    events.push({ type: 'turn/start', data: { turn: 3 } },
      { type: 'user/message', data: { id: 'owner-input', source: { kind: 'user' }, content: [{ type: 'text', text: instruction }] } });
    await observe();
    const mounted = await f.rt.minutesSnapshot();
    expect(mounted).toMatchObject({ configured: true, mounted: true, lastRead: { state: 'succeeded', tool_name: transcription } });
    if (backend === 'sqlite') expect(mounted.lastRead.recording_id).toBe(input.reference);
    expect(JSON.stringify(mounted)).not.toMatch(/synthetic-account|qwen-read-1|周一准备材料|session_id|body_digest/);
    f.rt.toolAuthority.extra = null; expect(await f.rt.minutesSnapshot()).toMatchObject({ configured: true, mounted: null, lastRead: null });
    await expect(f.rt.notesTool(input, local)).rejects.toThrow('成功');
    f.rt.toolAuthority.noteExtraToolResolution({ requested: configured, active, filtered: [] });
    for (const invalid of [{ reference: 'minutes' }, { reference: 'minutes-11' }, { reference: undefined }, { instruction: sourceText },
      { materialType: 'minutes' }, { materialType: 'quick-note' }, { sourceText: '伪造来源' }, { sourceText: input.title }]) {
      await expect(f.rt.notesTool({ ...input, ...invalid }, local)).rejects.toThrow(/原始编号|原话|类型|不在实际/);
    }
    expect((await f.rt.materialSnapshot({workspaceBinding: binding})).total).toBe(1);
    const imported = await f.rt.notesTool(input, local);
    expect(imported).toMatchObject({ published: false, source: { kind: 'qwennote', type: 'transcript',
      recordingId: input.reference, readAt: new Date(observedAt).toISOString() } });
    expect(await f.rt.notesTool(input, local)).toMatchObject({ reused: true, noteId: imported.noteId });
    await observe({ callId: 'same-body-reread', time: observedAt + 1 });
    expect(await f.rt.notesTool({ ...input, callId: 'same-body-reread' }, local)).toMatchObject({ reused: true, noteId: imported.noteId });
    await expect(f.rt.notesTool({ ...input, title: '不同预览标题' }, local)).rejects.toThrow('不同的听记预览');
    expect(ask).toHaveBeenCalledOnce();
    expect(f.rt.interpretRequirement).toHaveBeenCalledOnce();
    const remote = f.agents.get(f.rt.snapshot().workspace.accessSessionId);
    await expect(f.rt.notesTool(input, remote)).rejects.toThrow('只能由本地');
    if (backend === 'sqlite') {
      for (const agent of [remote, f.agents.get(child.id)]) for (const action of ['detail','inspect','verify','save_draft','publish_draft']) {
        await expect(f.rt.notesTool({ action, noteId: imported.noteId }, agent)).rejects.toThrow(/本地|工作区/);
      }
    }
    if (sqlite) {
      for (const action of ['list', 'queue']) {
        const listed = await f.rt.notesTool({ action }, remote);
        expect(JSON.stringify(listed)).not.toContain(imported.noteId);
      }
    }
    const view = await detail(imported.noteId); expect(view.pages).toEqual([]); expect(view.sourceText).toContain('会议原话');
    const published = await mutation('publish_draft', { noteId: imported.noteId, expectedRevision: imported.revision });
    const version = await f.rt.repos.notes.getVersion(published.versionId); expect(version.doc_snapshot).toContain('听记来源'); expect(version.doc_snapshot).not.toContain('原稿索引');
    expect(noteDerivedContent(version).derivedStatus).toBe('ready');
    if (sqlite) {
      expect(JSON.stringify(await f.rt.workControls.tool({ action: 'list' }, remote))).not.toContain(published.workId);
      await expect(f.rt.workControls.tool({ action: 'inspect', workId: published.workId }, remote)).rejects.toThrow('事项不存在');
      const { reminderId } = await f.rt.notesTool({ action: 'remind', noteId: imported.noteId, inSeconds: 30 }, local);
      const control = { action: 'remind_control', op: 'cancel', reminderId };
      await expect(f.rt.notesTool(control, remote)).rejects.toThrow('本地');
      await expect(f.rt.notesTool({ ...control, noteId: 'N-1' }, remote)).rejects.toThrow('提醒不存在');
      f.rt.config.extraLocalTools = [];
      await expect(f.rt.notesTool(control, local)).rejects.toThrow('来源');
      await expect(f.rt.workControls.tool({ action: 'inspect', workId: published.workId }, local)).rejects.toThrow('事项不存在');
      expect((await f.rt.repos.reviewReminders.get(reminderId)).status).toBe('pending');
      await approve(published.versionId);
      expect((await f.rt.repos.notes.getVersion(published.versionId)).status).toBe('pending_review');
      expect(await f.rt.repos.notes.decisionsOf(imported.noteId)).toEqual([]);
      f.rt.config.extraLocalTools = configured;
    }
    await approve(published.versionId); expect((await f.rt.repos.notes.getVersion(published.versionId)).status).toBe('approved');
    expect(await f.rt.repos.tasks.list()).toEqual([]); expect((await f.rt.memory.search({})).total).toBe(0);
    if (sqlite) {
      f.rt.config.extraLocalTools = [];
      expect(JSON.stringify(await f.rt.reviewQueue())).not.toContain(imported.noteId);
      await expect(f.rt.ontologyDesktop({ type: 'ontology.read', workspaceBinding: binding,
        ref: { workspaceId: f.rt.backupWorkspaceId, kind: 'noteVersion', id: published.versionId } })).rejects.toThrow('来源');
      f.rt.config.extraLocalTools = configured;
    }
    events.push({ type: 'turn/end', data: { turn: 3 } });
    await expect(f.rt.notesTool(input, local)).rejects.toThrow('同一回合');
  });

  it.runIf(sqlite)('本人只要求查看或拒绝保存时不导入，重读同一选段不复制草稿，同名不同编号不合并', async () => {
    const ownerInput = text => ({ type: 'user/message', data: { id: crypto.randomUUID(), source: { kind: 'user' }, content: [{ type: 'text', text }] } });
    proposeSave = false;
    events.push({ type: 'turn/start', data: { turn: 3 } }, ownerInput('仅查看，不要保存'));
    await observe();
    await expect(f.rt.notesTool({ ...input, instruction: '仅查看，不要保存' }, local)).rejects.toThrow('明确要求');
    await expect(f.rt.notesTool({ ...input, instruction: '保存' }, local)).rejects.toThrow('完整原话');
    expect((await f.rt.materialSnapshot({ workspaceBinding: binding, query: input.title })).matched).toBe(0);
    for (const text of ['保存 minutes-2 的转写，minutes-1 只读', '保存 minutes-11 的转写', '保存 minutes-1 的纪要',
      '他说“保存 minutes-1 的转写”', '别保存 minutes-1 的转写', '请查看他为什么要求保存 minutes-1 的转写',
      'save transcript of minutes-2', '保存 minutes-1 的转写，不要保存']) {
      events.push(ownerInput(text));
      await expect(f.rt.notesTool({ ...input, instruction: text }, local)).rejects.toThrow('明确要求');
    }
    await expect(f.rt.notesTool({ action: 'queue' }, { id: 'old-workspace', session: { header: { cwd: 'elsewhere' } } })).rejects.toThrow('工作区');
    expect((await f.rt.materialSnapshot({ workspaceBinding: binding, query: input.title })).matched).toBe(0);
    expect(ask).not.toHaveBeenCalled();
    proposeSave = true;
    events.push(ownerInput(instruction));
    const first = await f.rt.notesTool(input, local);
    const material = (await detail(first.noteId)).material;
    const saved = await mutation('save_draft', { noteId: first.noteId, expectedRevision: material.revision,
      draft: { ...material.draft, transcript: '主人已核对的修订' } });
    await observe({ callId: 'reread', time: observedAt + 1 });
    expect(await f.rt.notesTool({ ...input, callId: 'reread' }, local)).toMatchObject({ reused: true, noteId: first.noteId });
    expect((await detail(first.noteId)).material).toMatchObject({ revision: saved.revision, draft: { transcript: '主人已核对的修订' } });
    const other = { ...input, reference: 'minutes-2', instruction: '保存 minutes-2 的转写，但不要执行行动', callId: 'another' };
    events.push(ownerInput(other.instruction));
    await observe({ callId: other.callId, time: observedAt + 2, args: { minutesId: other.reference },
      text: JSON.stringify({ ...payload, minutesId: other.reference }) });
    const second = await f.rt.notesTool(other, local);
    expect(second.noteId).not.toBe(first.noteId);
    expect((await detail(second.noteId)).meeting).toMatchObject({ recordingId: other.reference, related: [] });
    expect((await f.rt.materialSnapshot({ workspaceBinding: binding, query: input.title })).matched).toBe(2);
    await f.rt.db.query('delete from pa24.note_material where note_id=$1', [first.noteId]);
    await expect(detail(first.noteId)).rejects.toThrow(/来源/);
    const remaining = await f.rt.materialSnapshot({ workspaceBinding: binding, query: input.title });
    expect(remaining).toMatchObject({ matched: 1, total: 2 });
    expect(remaining.items.map(row => row.id)).toEqual([second.noteId]);
  });

  it.runIf(sqlite)('听记按官方本人选项核对，拒绝、取消、修改权限均不保存', async () => {
    const request = async (number) => {
      events.length = 0;
      events.push({ type: 'turn/start', data: { turn: 3 } },
        { type: 'user/message', data: { id: `owner-input-${number}`, source: { kind: 'user' }, content: [{ type: 'text', text: instruction }] } });
      const callId = `qwen-read-${number}`;
      await observe({ callId, time: observedAt + number });
      return { ...input, callId };
    };
    const refused = await request(1);
    ask.mockImplementationOnce(async ({ agent, questions: [question] }) => {
      expect(agent).toBe(local);
      expect(question).toMatchObject({ intent: { kind: 'approval', reject: '取消' } });
      expect(question.detail).toContain(sourceText);
      expect((await f.rt.materialSnapshot({ workspaceBinding: binding, query: input.title })).matched).toBe(0);
      return { answers: [{ id: question.id, selected: [question.intent.reject] }] };
    });
    await expect(f.rt.notesTool(refused, local)).rejects.toThrow('未确认');
    await expect(f.rt.notesTool(refused, local)).rejects.toThrow('未再次发起确认');
    expect(ask).toHaveBeenCalledOnce();
    const abandoned = await request(2);
    const stop = new AbortController();
    ask.mockImplementationOnce(async ({ questions: [question] }) => {
      stop.abort();
      return { answers: [{ id: question.id, selected: [question.intent.approve] }] };
    });
    await expect(f.rt.notesTool(abandoned, local, stop.signal)).rejects.toThrow();
    await expect(f.rt.notesTool(abandoned, local)).rejects.toThrow('未再次发起确认');
    expect(ask).toHaveBeenCalledTimes(2);
    const revoked = await request(3);
    ask.mockImplementationOnce(async ({ questions: [question] }) => {
      await f.rt.workspacePreferences.update({ extraLocalTools: [] }, binding);
      return { answers: [{ id: question.id, selected: [question.intent.approve] }] };
    });
    await expect(f.rt.notesTool(revoked, local)).rejects.toThrow(/读取|听记/);
    expect(ask).toHaveBeenCalledTimes(3);
    expect((await f.rt.materialSnapshot({ workspaceBinding: binding, query: input.title })).matched).toBe(0);
    expect(f.rt.interpretRequirement.mock.calls.every(([, args]) => !args.includes(sourceText))).toBe(true);
  });

  it.runIf(sqlite)('同一宿主消息等待本人选择期间重复调用，只认领一次，批准后读取同一个草稿', async () => {
    events.push({ type: 'turn/start', data: { turn: 3 } },
      { type: 'user/message', data: { id: 'owner-concurrent', source: { kind: 'user' }, content: [{ type: 'text', text: instruction }] } });
    await observe();
    let confirm;
    ask.mockImplementationOnce(async ({ questions: [question] }) => new Promise(resolve => {
      confirm = () => resolve({ answers: [{ id: question.id, selected: [question.intent.approve] }] });
    }));
    const first = f.rt.notesTool(input, local);
    try {
      await vi.waitFor(() => expect(confirm).toBeTypeOf('function'));
      await expect(f.rt.notesTool(input, local)).rejects.toThrow('未再次发起确认');
    } finally {
      confirm?.();
    }
    const saved = await first;
    expect(await f.rt.notesTool(input, local)).toMatchObject({ noteId: saved.noteId, reused: true });
    expect(ask).toHaveBeenCalledOnce();
    expect(f.rt.interpretRequirement).toHaveBeenCalledOnce();
  });

  it.runIf(backend === 'sqlite')('后续读取逐份核验，撤权、换号、正文变化或失败不得复用旧证据', async () => {
    events.push({ type: 'turn/start', data: { turn: 3 } },
      { type: 'user/message', data: { id: 'owner-input', source: { kind: 'user' }, content: [{ type: 'text', text: instruction }] } });
    await observe();
    const imported = await f.rt.notesTool(input, local);
    const allowed = async () => {
      try { return (await detail(imported.noteId)).sourceText === sourceText; }
      catch (error) { expect(error.message).toMatch(/来源|凭证/); return false; }
    };
    expect(await allowed()).toBe(true);
    f.rt.config.extraLocalTools = [summary];
    expect(await allowed()).toBe(false);
    expect((await f.rt.minutesSnapshot()).lastRead).toBeNull();
    const filtered = await f.rt.materialSnapshot({ workspaceBinding: binding, query: input.title });
    expect(filtered).toMatchObject({ matched: 0, total: 1, items: [] });
    expect(filtered.counts.collected).toBeUndefined();
    f.rt.config.extraLocalTools = configured;
    expect(await f.rt.materialSnapshot({ workspaceBinding: binding, query: input.title })).toMatchObject({ matched: 1, total: 2 });
    await observe({ callId: 'different', time: observedAt + 1, args: { minutesId: 'minutes-2' },
      text: JSON.stringify({ ...payload, minutesId: 'minutes-2' }) });
    expect(await allowed()).toBe(true);
    await observe({ callId: 'changed-owner', time: observedAt + 2, args: { minutesId: 'minutes-2' },
      text: JSON.stringify({ ...payload, accountId: 'another-account', minutesId: 'minutes-2' }) });
    expect(await allowed()).toBe(false);
    await observe({ callId: 'changed-body', time: observedAt + 3, text: JSON.stringify({ ...payload, transcription: '另一版正文' }) });
    expect(await allowed()).toBe(false);
    await observe({ callId: 'restored', time: observedAt + 4 });
    expect(await allowed()).toBe(true);
    await observe({ callId: 'failed', time: observedAt + 5, isError: true });
    expect((await f.rt.minutesSnapshot()).lastRead).toMatchObject({ state: 'failed', recording_id: input.reference });
    expect(await allowed()).toBe(false);
    await observe({ callId: 'missing', time: observedAt + 6, text: '[]' });
    expect((await f.rt.minutesSnapshot()).lastRead).toMatchObject({ state: 'unverified', recording_id: input.reference });
    expect(await allowed()).toBe(false);
    await expect(f.rt.notesTool(input, local)).rejects.toThrow('证据已变化');
    expect(await f.rt.repos.tasks.list()).toEqual([]);
  });

  it('发布回读失败后换请求恢复同一文档；候选执行锁定当前资料，草稿保存不穿过执行边界', async () => {
    await submit(); const view = await detail();
    const saved = await mutation('save_draft', { expectedRevision: view.material.revision, draft: { ...view.material.draft, transcript: '主人确认的新修订' } });
    const insertVersion = f.rt.repos.notes.insertVersion.bind(f.rt.repos.notes); let once = true;
    f.rt.repos.notes.insertVersion = async row => { if (once) { once = false; throw new Error('本地版本提交中断'); } return insertVersion(row); };
    await expect(mutation('publish_draft', { expectedRevision: saved.revision })).rejects.toThrow('本地版本提交中断');
    const creates = (await calls()).filter(row => row.args.includes('docs') && row.args.includes('+create')).length;
    const published = await mutation('publish_draft', { expectedRevision: saved.revision }); await approve(published.versionId);
    expect((await calls()).filter(row => row.args.includes('docs') && row.args.includes('+create'))).toHaveLength(creates);
    let enter, release; const entered = new Promise(resolve => { enter = resolve; }), held = new Promise(resolve => { release = resolve; });
    const taskCreate = f.rt.taskLifecycle.create.bind(f.rt.taskLifecycle); f.rt.taskLifecycle.create = async (...args) => { enter(); await held; return taskCreate(...args); };
    const executing = sqlite ? execute(await ready((await detail()).candidates[0]))
      : mutation('adopt_actions', { versionId: published.versionId, candidateIds: [view.material.draft.candidates[0].id] });
    await Promise.race([entered, executing.then(() => { throw Error('未调用原待办处理器'); })]);
    let savedAgain = false; const saving = mutation('save_draft', { expectedRevision: saved.revision, draft: { ...view.material.draft, transcript: '执行后修订' } }).then(value => { savedAgain = true; return value; });
    await new Promise(resolve => setTimeout(resolve, 30)); expect(savedAgain).toBe(false); release();
    expect(await executing).toMatchObject(sqlite ? { status: 'succeeded' } : { executed: 1, failed: 0 }); await saving;
    expect((await f.rt.repos.workItems.list(undefined, 30)).filter(row => row.id.startsWith('pa24-material-')).every(row => ['failed','completed'].includes(row.status))).toBe(true);
  });

  async function reviseDocument(original) {
    const journal = join(f.root, 'lark.json.docs.jsonl');
    const old = (await readFile(journal, 'utf8')).trim().split('\n').map(JSON.parse).findLast(row => row.id === original.doc_id);
    const content = old.content.replace('李工完成报告', '主人远端手工修订');
    expect(content).not.toBe(old.content);
    await writeFile(journal, JSON.stringify({ ...old, content, revision: old.revision + 1 }) + '\n', { flag: 'a' });
  }

  async function simulateLegacyPublicationParams(status = 'failed') {
    const row = (await f.rt.db.query("select id,params from pa24.action_operation where action='note.publish' and status=$1", [status])).rows[0];
    delete row.params.materialRevision;
    delete row.params.recognitionDigest;
    await f.rt.db.query('update pa24.action_operation set params=$1 where id=$2', [JSON.stringify(row.params), row.id]);
    return row.id;
  }

  const identicalAction = { summary: '准备报告', sourceQuote: '李工完成报告' };
  const repeatIdenticalActions = () => submit({ candidates: [identicalAction, identicalAction] });

  if (sqlite) it.each([
    { label: '正常' },
    { label: '缺少链接', noUrl: true },
    { label: '缺少派生证明', noProof: true, compare: true },
    { label: '文档不符', wrongDocument: true, reject: true },
    { label: '交办不符', wrongWork: true, reject: true },
  ])('早期无草稿的手写版本遇到$label，原识别重放不再发布', async scenario => {
    const first = await repeatIdenticalActions();
    const original = await f.rt.repos.notes.getVersion(first.versionId);
    const { materialRevision, materialSource, originals, title, pageOrder, derivation, derivedStatus, ...legacy } = original.content;
    const content = { ...legacy, candidates: [identicalAction, identicalAction] };
    if (!scenario.noProof)
      Object.assign(content, freezeNoteDerivation(content, original.doc_snapshot, original.doc_snapshot, original.fingerprint));
    await f.rt.repos.notes.updateVersion(first.versionId, { content });
    const operationId = await simulateLegacyPublicationParams('succeeded');
    await f.rt.db.query('delete from pa24.note_material where note_id=$1', ['N-1']);
    if (scenario.wrongDocument) await f.rt.repos.operations.update(operationId, { status: 'succeeded', receipt: { docId: 'other' } });
    if (scenario.wrongWork) await f.rt.db.query("update pa24.action_operation set work_item_id='other' where id=$1", [operationId]);
    if (scenario.noUrl) await f.rt.db.query('update pa24.note_version set doc_url=null where id=$1', [first.versionId]);
    if (!scenario.noProof) await approve(first.versionId);
    for (let attempt = 0; attempt < 2; attempt++) {
      const replay = repeatIdenticalActions();
      if (scenario.compare) expect(await replay).toMatchObject({ protectedDraft: true, published: false });
      else if (scenario.reject) await expect(replay).rejects.toThrow('文档回执');
      else expect(await replay).toMatchObject({ versionId: first.versionId, reused: true, docUrl: original.doc_url });
    }
    const view = await detail();
    expect(view.material.revision).toBe(1);
    expect(view.versions).toHaveLength(1);
    expect(view.material.draft.candidates.map(row => row.id)).toEqual(scenario.compare ? [] : ['legacy-1-0', 'legacy-1-1']);
    expect((await calls()).filter(row => row.args.includes('+create'))).toHaveLength(1);
  });

  if (sqlite) it('当前发布重放遇到另一文档回执时拒绝回填链接', async () => {
    const first = await submit();
    await f.rt.db.query('update pa24.note_version set doc_url=null where id=$1', [first.versionId]);
    const [operation] = (await f.rt.repos.operations.forWork(child.id)).filter(row => row.action === 'note.publish');
    expect(await submit()).toMatchObject({ reused: true, docUrl: first.docUrl });
    await f.rt.repos.operations.update(operation.id, { status: 'succeeded', receipt: { ...operation.receipt, docId: 'different', docUrl: 'https://example.invalid/other' } });
    await expect(submit()).rejects.toThrow('文档回执');
    expect((await calls()).filter(row => row.args.includes('+create'))).toHaveLength(1);
  });

  if (sqlite) it.each(['已发布', '结果未知'])('两项相同行动在同一识别稿重放时保留各自编号，原操作%s', async state => {
    if (state === '已发布') await repeatIdenticalActions();
    else {
      await writeFile(join(f.root, 'lark.json'), JSON.stringify({ ownerOpenId: 'owner', failNext: { command: 'docs.create' } }));
      await expect(repeatIdenticalActions()).rejects.toThrow();
      await f.rt.db.query("update pa24.action_operation set status='unknown' where action='note.publish'");
    }
    const before = (await detail()).material;
    expect(new Set(before.draft.candidates.map(row => row.id)).size).toBe(2);
    if (state === '已发布') expect(await repeatIdenticalActions()).toMatchObject({ reused: true, version: 1 });
    else await expect(repeatIdenticalActions()).rejects.toThrow('未知');
    expect((await detail()).material).toMatchObject({ revision: before.revision, draft: before.draft });
    expect((await calls()).filter(row => row.args.includes('+create'))).toHaveLength(1);
  });

  if (sqlite) it.each([[true, false], [false, false], [false, true]])('同一识别交办重放早期稿件时只留对照，不替换当前修订或复用旧审核，保留候选 %s，升级前 %s', async (keep, historical) => {
    await submit();
    if (historical) await simulateLegacyPublicationParams('succeeded');
    const second = await submit({ transcript: '后来的识别稿', ...(!keep && { candidates: [{ summary: '另一项' }] }) });
    expect(await submit()).toMatchObject({ protectedDraft: true, published: false });
    const current = await detail();
    expect(current.selected).toMatchObject({ id: second.versionId, status: 'pending_review' });
    expect(current.material).toMatchObject({ revision: 2, draft: { transcript: '后来的识别稿' }, recognition: { transcript: '李工完成报告；另行准备资料' } });
    expect(current.candidates[0].facts.current).toBe(true);
    expect((await calls()).filter(row => row.args.includes('+create'))).toHaveLength(2);
  });

  if (sqlite) it('原件不可读时不另发审核卡', async () => {
    const first = await submit();
    await writeFile(join(f.root, 'lark.json.docs.jsonl'), '');
    await expect(mutation('resend', { versionId: first.versionId })).rejects.toThrow('无法核验');
    expect((await f.rt.repos.outbox.recent(20)).filter(row => row.dedup_key.includes(':resend:'))).toHaveLength(0);
  });

  if (sqlite) it('已发布的旧稿件恢复相同文字后，新修订单独送审，只发布一次', async () => {
    const first = await submit();
    await simulateLegacyPublicationParams('succeeded');
    await approve(first.versionId);
    const { material } = await detail();
    const edited = await mutation('save_draft', { expectedRevision: material.revision, draft: { ...material.draft, transcript: '中间稿' } });
    const restored = await mutation('save_draft', { expectedRevision: edited.revision, draft: material.draft });
    const publish = () => mutation('publish_draft', { expectedRevision: restored.revision });
    const result = await publish();
    expect(result).toMatchObject({ version: 2 });
    expect(await publish()).toMatchObject({ versionId: result.versionId, reused: true });
    expect((await detail()).selected).toMatchObject({ id: result.versionId, status: 'pending_review' });
    expect((await calls()).filter(row => row.args.includes('+create'))).toHaveLength(2);
  });

  const oldToken = () => f.rt.db.query("update pa24_review_decision set token='legacy'");
  const previousOwner = async refresh => {
    f.rt.config.ownerOpenId = 'new-owner';
    await expect(refresh()).rejects.toThrow('工作区与主人');
    f.rt.config.ownerOpenId = 'owner';
    await f.rt.db.query("update pa24_review_decision set reviewer_open_id='previous-owner'");
  };
  if (sqlite) it.each([
    { scenario: '正文和候选', expected: /正文和候选已批准.+行动.+授权/ },
    { scenario: '没有候选', input: { candidates: [] }, expected: /正文已批准，本版没有候选行动/ },
    { scenario: '没有候选时退回', action: 'return', input: { candidates: [] }, expected: /正文已退回，本版没有候选行动/ },
    { scenario: '退回', action: 'return', expected: /正文和候选已退回/ },
    { scenario: '仅正文', bodyOnly: true, expected: /仅正文已批准.+候选需重新整理/ },
    { scenario: '仅正文退回', action: 'return', bodyOnly: true, expected: /仅正文已退回/ },
    { scenario: '换绑', alter: previousOwner, expected: /缺少当前主人/ },
    { scenario: '指纹不符', alter: () => f.rt.db.query("update pa24_review_decision set fingerprint='other'"), expected: /缺少当前主人/ },
    { scenario: '旧凭证', alter: oldToken, expected: /审核范围不明/ },
    { scenario: '旧凭证退回', alter: oldToken, action: 'return', expected: /已退回.+审核范围不明/ },
  ])('审核卡入队后发布回执中断，主人已裁决，刷新核对 $scenario', async ({ action = 'approve', bodyOnly, input, alter, expected }) => {
    const refresh = () => f.rt.notesTool({ action: 'republish', noteId: 'N-1' }, local);
    if (bodyOnly) {
      const first = await submit();
      await reviseDocument(await f.rt.repos.notes.getVersion(first.versionId));
    }
    await f.rt.db.query(`create trigger stop_after_card before update of status on pa24_action_operation
      when new.action = 'note.publish' and new.status = 'succeeded' begin select raise(abort, 'AFTER_CARD'); end`);
    try { await expect(bodyOnly ? refresh() : submit(input)).rejects.toThrow('AFTER_CARD'); }
    finally { await f.rt.db.query('drop trigger stop_after_card'); }
    const versionId = bodyOnly ? 'N-1:v2' : 'N-1:v1';
    await decide(versionId, action);
    await alter?.(refresh);
    const result = await refresh();
    expect(result.versionId).toBe(versionId);
    expect(result.message).toMatch(expected);
    expect(result.message).not.toMatch(/待审|等待本人/);
    expect((await refresh()).message).toBe(result.message);
    expect((await f.rt.repos.outbox.recent(10)).filter(row => row.dedup_key.startsWith('notereview:'))).toHaveLength(bodyOnly ? 2 : 1);
    expect((await calls()).filter(row => row.args.includes('+create'))).toHaveLength(1);
  });

  if (sqlite) it.each([
    ...['panel', 'worker', 'refresh'].map(retryVia => ({ label: '先补发审核卡再恢复 ' + retryVia, retryVia, resendFirst: true, matches: true })),
    { label: '旧版本指纹不符', legacyParams: true, retryVia: 'panel', conflict: { fingerprint: 'other' } },
    { label: '首次发布中断后手动刷新', legacyParams: false, retryVia: 'refresh', matches: true },
    { label: '手动刷新文档错配', legacyParams: false, retryVia: 'refresh', conflict: { docId: 'different' } },
    { label: '单独重发审核卡文档错配', legacyParams: false, retryVia: 'resend', conflict: { docId: 'different' } },
    { label: '旧版本原件匹配', legacyParams: true, retryVia: 'panel', matches: true },
    { label: '旧版本回执错配', legacyParams: true, retryVia: 'panel', conflict: { docId: 'different' } },
    { label: '正文修改', legacyParams: true, retryVia: 'panel', edited: true },
    { label: '回读失败', legacyParams: true, retryVia: 'panel', offline: true },
    { label: '识别重试文档错配', legacyParams: false, retryVia: 'worker', conflict: { docId: 'different' } },
    { label: '识别重试版本错配', legacyParams: false, retryVia: 'worker', conflict: { versionId: 'N-1:v9' } },
    { label: '面板重试文档错配', legacyParams: false, retryVia: 'panel', conflict: { docId: 'different' } },
  ])('已保存版本但未发送审核卡，恢复时核对$label', async ({ legacyParams, retryVia, conflict, edited, offline, matches, resendFirst }) => {
    await f.rt.db.query("create trigger stop_after_version before update of published_revision on pa24_note_material begin select raise(abort, 'AFTER_VERSION'); end");
    try { await expect(submit()).rejects.toThrow('AFTER_VERSION'); }
    finally { await f.rt.db.query('drop trigger stop_after_version'); }
    const operationId = legacyParams ? await simulateLegacyPublicationParams()
      : (await f.rt.repos.operations.forWork(child.id)).find(row => row.action === 'note.publish').id;
    const cards = async () => (await f.rt.repos.outbox.recent(10)).filter(row => row.dedup_key.startsWith('notereview:N-1:v1:'));
    expect(await cards()).toHaveLength(0);
    if (resendFirst) {
      await mutation('resend', { versionId: 'N-1:v1' });
      expect(await cards()).toHaveLength(1);
    }
    if (edited) await reviseDocument(await f.rt.repos.notes.getVersion('N-1:v1'));
    if (offline) await writeFile(join(f.root, 'lark.json.docs.jsonl'), '');
    const receipt = { ...(await f.rt.repos.operations.get(operationId)).receipt, ...conflict };
    if (conflict) await f.rt.repos.operations.update(operationId, { status: 'failed', receipt });
    const publish = {
      worker: submit,
      panel: () => mutation('publish_draft', { expectedRevision: 1 }),
      refresh: () => f.rt.notesTool({ action: 'republish', noteId: 'N-1' }, local),
      resend: () => mutation('resend', { versionId: 'N-1:v1' }),
    }[retryVia];
    if (matches) {
      expect(await publish()).toMatchObject({ version: 1 });
      expect(await publish()).toMatchObject(retryVia === 'refresh' ? { result: 'unchanged' } : { version: 1, reused: true });
    } else await expect(publish()).rejects.toThrow(/核对|核验|不存在/);
    if (conflict) expect(await f.rt.repos.operations.get(operationId)).toMatchObject({ status: 'failed', receipt });
    expect(await cards()).toHaveLength(matches ? 1 : 0);
    expect(await f.rt.repos.notes.versionsOf('N-1')).toHaveLength(1);
    expect((await calls()).filter(row => row.args.includes('+media-insert'))).toHaveLength(1);
    expect((await calls()).filter(row => row.args.includes('+create'))).toHaveLength(1);
  });

  if (sqlite) it.each(['建文失败', '入账失败', '结果未知', '升级前入账失败'])('早期手写稿重新识别后%s，旧文档不能覆盖新草稿，发布只能恢复原操作', async fault => {
    const first = await submit();
    const original = await f.rt.repos.notes.getVersion(first.versionId);
    const { materialRevision, ...content } = original.content;
    await f.rt.repos.notes.updateVersion(first.versionId, { content });
    await f.rt.db.query('delete from pa24.note_material where note_id=$1', ['N-1']);
    await approve(first.versionId);
    const draft = { transcript: '重新识别后的草稿' };
    const creates = async () => (await calls()).filter(row => row.args.includes('+create')).length;
    if (fault === '建文失败') {
      await writeFile(join(f.root, 'lark.json'), JSON.stringify({ ownerOpenId: 'owner', failNext: { command: 'docs.create' } }));
      await expect(submit(draft)).rejects.toThrow();
    } else {
      await f.rt.db.query("create trigger interrupt_version before insert on pa24_note_version begin select raise(abort, 'VERSION_SQL_DOWN'); end");
      try { await expect(submit(draft)).rejects.toThrow('VERSION_SQL_DOWN'); }
      finally { await f.rt.db.query('drop trigger interrupt_version'); }
      expect(await creates()).toBe(2);
      if (fault === '升级前入账失败') await simulateLegacyPublicationParams();
      if (fault === '结果未知') await f.rt.db.query("update pa24.action_operation set status='unknown', receipt=null where action='note.publish' and status='failed'");
      expect(await submit(draft)).toMatchObject({ protectedDraft: true, published: false });
    }
    await reviseDocument(original);
    const count = (await calls()).length;
    await expect(f.rt.notesTool({ action: 'republish', noteId: 'N-1' }, local)).rejects.toThrow('不能用旧文档');
    expect(await calls()).toHaveLength(count);
    const current = await detail();
    expect(current.material).toMatchObject({ revision: 2, draft: { transcript: '重新识别后的草稿' } });
    expect(current.versions).toHaveLength(1);
    expect(current.candidates[0].facts.current).toBe(false);
    if (fault === '建文失败') return;
    const recovery = mutation('publish_draft', { expectedRevision: current.material.revision });
    if (fault === '结果未知') await expect(recovery).rejects.toThrow('未知');
    else {
      expect(await recovery).toMatchObject({ version: 2 });
      expect((await detail()).selected.content.transcript).toBe(draft.transcript);
      expect(await mutation('publish_draft', { expectedRevision: current.material.revision })).toMatchObject({ version: 2, reused: true });
    }
    expect(await creates()).toBe(2);
  });

  it('批准凭证绑定当前主人；远端人工修订后的重识别只提供对照', async () => {
    const published = await submit(); await approve(published.versionId); const initial = await detail();
    const selected = sqlite && await ready(initial.candidates[0]);
    f.rt.config.ownerOpenId = 'new-owner';
    if (sqlite) {
      await expect(execute(selected)).rejects.toThrow('主人');
      expect(await f.rt.repos.tasks.list()).toHaveLength(0);
    } else await expect(mutation('adopt_actions', { versionId: published.versionId, candidateIds: [initial.material.draft.candidates[0].id] })).rejects.toThrow('当前主人');
    f.rt.config.ownerOpenId = 'owner';
    const journal = join(f.root, 'lark.json.docs.jsonl'), journalText = await readFile(journal, 'utf8');
    await writeFile(journal, '');
    expect(await submit({ transcript: '回读失败时的新识别' })).toMatchObject({ protectedDraft: true, published: false, verification: { result: 'unknown' } });
    expect((await detail()).versions).toHaveLength(1); expect((await detail()).material.draft.transcript).toBe(initial.material.draft.transcript);
    await writeFile(journal, journalText);
    await reviseDocument(await f.rt.repos.notes.getVersion(initial.selected.id));
    const protectedResult = await submit({ transcript: '模型重新识别但未重新发布人工修订' });
    expect(protectedResult).toMatchObject({ protectedDraft: true, published: false, verification: { result: 'changed' } });
    expect((await detail()).versions).toHaveLength(1); expect((await detail()).material.draft.transcript).toBe(initial.material.draft.transcript);
    expect((await detail()).material.recognition.transcript).toContain('模型重新识别');
    const next = await f.rt.notesTool({ action: 'republish', noteId: 'N-1' }, local);
    expect(await submit({ transcript: '新模型识别' })).toMatchObject({ protectedDraft: true, published: false });
    const current = await detail(); expect(current.selected.id).toBe(next.versionId); expect((await f.rt.repos.notes.getVersion(current.selected.id)).doc_snapshot).toContain('主人远端手工修订');
  });

  it.each(['task','calendar'])('升级前 %s 成功行动首次关联保留原版本、授权和对象；新参数只产生建议', async kind => {
    const candidate = { summary: '准备旧版报告', sourceQuote: '旧原稿行动', ...(kind === 'calendar' ? { start: '2026-11-01T02:00:00Z', end: '2026-11-01T03:00:00Z' } : { due: '2026-11-02' }) };
    const first = await submit({ candidates: [candidate] });
    const original = await f.rt.repos.notes.getVersion(first.versionId);
    // Historical rows have no material record or stable candidate IDs.
    const content = { ...original.content, candidates: [candidate] }; delete content.materialRevision;
    await f.rt.repos.notes.updateVersion(first.versionId, { content: { ...content, ...freezeNoteDerivation(content, original.doc_snapshot, original.doc_snapshot, original.fingerprint) } });
    await f.rt.db.query('delete from pa24.note_material where note_id=$1', ['N-1']);
    await approve(first.versionId);
    const operationId = 'note.action:N-1:v1:0', grant = { noteId: 'N-1', versionId: first.versionId, index: 0, sourceQuote: candidate.sourceQuote };
    const item = await f.rt.repos.workItems.get(child.id);
    if (kind === 'calendar') await f.rt.calendarWrite(item, 'create', { ...candidate, _authorization: { ...grant, instruction: '旧版明确授权' } }, operationId);
    else await f.rt.taskLifecycle.create(item, { ...candidate, _operationId: operationId, _instruction: '旧版明确授权', _authorization: grant });
    const oldOperation = await f.rt.repos.operations.get(operationId), before = await detail();
    if (sqlite) {
      expect(before.candidates[0].facts).toMatchObject({ current: true, approved: true, authorized: false, executable: false, receipt: { operationId, status: 'succeeded' } });
      expect(before.candidates[0].facts.receipt.nativeId).toBeUndefined();
      await expect(execute(before.candidates[0])).rejects.toThrow('旧操作');
      expect(await f.rt.repos.notes.actionLinks('N-1')).toEqual([]);
    } else expect(await mutation('adopt_actions', { versionId: first.versionId, candidateIds: ['legacy-1-0'] })).toMatchObject({ executed: 1, failed: 0, reused: 1 });
    expect((await f.rt.repos.operations.get(operationId)).params).toEqual(oldOperation.params);
    await f.rt.db.query('delete from pa24.note_action_link where note_id=$1', ['N-1']);
    const saved = await mutation('save_draft', { expectedRevision: 0, draft: { ...before.material.draft, transcript: '主人补充说明', candidates: before.material.draft.candidates.map(c => ({ ...c, summary: '建议修订报告' })) } });
    const next = await mutation('publish_draft', { expectedRevision: saved.revision }); await approve(next.versionId);
    const selection = { versionId: next.versionId, candidateIds: ['legacy-1-0'] };
    await f.rt.db.query('update pa24.action_operation set params=$2 where id=$1', [operationId, JSON.stringify({ ...oldOperation.params, noteId: 'another-note' })]);
    if (sqlite) {
      const mismatched = (await detail()).candidates[0];
      expect(mismatched.facts.receipt).toBeUndefined();
      expect(mismatched.facts.executable).toBe(false);
      await expect(execute(mismatched)).rejects.toThrow('旧操作');
    } else expect(await mutation('adopt_actions', selection)).toMatchObject({ executed: 0, failed: 1 });
    expect(await f.rt.repos.notes.actionLinks('N-1')).toEqual([]);
    await f.rt.db.query('update pa24.action_operation set params=$2 where id=$1', [operationId, JSON.stringify(oldOperation.params)]);
    const writesBefore = (await calls()).filter(row => row.args.includes('create')).length;
    if (sqlite) {
      const revised = (await detail()).candidates[0];
      expect(revised.facts).toMatchObject({ authorized: false, executable: false, receipt: { operationId, status: 'succeeded' },
        changeProposal: { previous: { summary: candidate.summary }, proposed: { summary: '建议修订报告' } } });
      await expect(execute(revised)).rejects.toThrow('旧操作');
      expect((await f.rt.repos.operations.get(operationId)).receipt).toEqual(oldOperation.receipt);
    } else expect((await mutation('adopt_actions', selection)).results[0]).toMatchObject({ ok: true, reused: true, receipt: oldOperation.receipt, changeProposal: { previous: { summary: candidate.summary }, proposed: { summary: '建议修订报告' } } });
    expect((await calls()).filter(row => row.args.includes('create'))).toHaveLength(writesBefore);
    if (sqlite) expect(await f.rt.repos.notes.actionLinks('N-1')).toEqual([]);
    else expect((await f.rt.repos.notes.actionLinks('N-1'))[0]).toMatchObject({ version_id: first.versionId, operation_id: operationId, authorization_record: oldOperation.params.request._authorization });
    expect((await f.rt.repos.operations.get(operationId)).params).toEqual(oldOperation.params);
  });

  it('直接资料操作有真实运行档案，重复请求和失败重放不再执行，不能启动 Worker 接续', async () => {
    const first = await submit(), view = await detail(), agents = f.agents.size;
    const input = { expectedRevision: view.material.revision, requestId: 'direct-publish-once' };
    const result = await mutation('publish_draft', input);
    expect(await mutation('publish_draft', input)).toEqual(result);
    const run = await f.rt.workerRuns.inspect({ workspaceBinding: binding, runId: result.runId });
    expect(run).toMatchObject({ run: { status: 'completed', session_id: local.id, snapshot: { executor: 'material-action', modelRequested: false } }, execution: null });
    expect(run.inputs).toEqual([]); expect(run.calls).toHaveLength(1); expect(run.calls[0].status).toBe('succeeded');
    expect((await f.rt.runHistory.list({ workspaceBinding: binding, workId: result.workId, range: 'all' })).rows).toHaveLength(1);
    expect(f.agents.size).toBe(agents);
    for (const action of ['continue', 'stop']) await expect(f.rt.workControls.tool({ action, workId: result.workId }, local)).rejects.toThrow('原资料');
    await expect(f.rt.workControls.change({ workspaceBinding: binding, workId: result.workId, expectedRevision: run.work.revision, requestId: crypto.randomUUID(), op: 'continue', confirm: true, instruction: '继续' })).rejects.toThrow('原资料');
    const adopt = { versionId: result.versionId, candidateIds: [view.material.draft.candidates[0].id], requestId: 'failed-before-approval' };
    const pending = sqlite && (await detail()).candidates[0];
    if (sqlite) await expect(execute(pending, adopt.requestId)).rejects.toThrow('审核凭证');
    await expect(mutation('adopt_actions', adopt)).rejects.toThrow(sqlite ? '单独确认' : '审核');
    await approve(result.versionId);
    await expect(mutation('adopt_actions', adopt)).rejects.toThrow(sqlite ? '单独确认' : '审核');
    if (sqlite) {
      const current = await ready((await detail()).candidates[0]);
      await expect(execute(pending, adopt.requestId)).rejects.toThrow('行动授权');
      expect(await f.rt.repos.tasks.list()).toHaveLength(0);
      expect(await execute(current, 'new-explicit-approved-request')).toMatchObject({ status: 'succeeded' });
    } else {
      expect(await f.rt.repos.tasks.list()).toHaveLength(0);
      expect(await mutation('adopt_actions', { ...adopt, requestId: 'new-explicit-approved-request' })).toMatchObject({ executed: 1, failed: 0 });
    }
    expect(f.agents.size).toBe(agents);
  });

  it('面板显式操作在空白会话被切到其他预设后建立正确入口，不修改原会话也不请求模型', async () => {
    await submit(); const view = await detail(), previous = local.id, prompts = f.prompts.length;
    local.session.header.agentPreset = 'standard';
    const result = await mutation('publish_draft', { expectedRevision: view.material.revision });
    const run = await f.rt.workerRuns.inspect({ workspaceBinding: binding, runId: result.runId });
    expect(run.run.session_id).not.toBe(previous);
    expect(f.agents.get(run.run.session_id).session.header.agentPreset).toBe('pa24');
    expect(f.agents.get(previous).session.header.agentPreset).toBe('standard');
    expect(f.prompts).toHaveLength(prompts); expect(run.inputs).toEqual([]);
  });

  it.runIf(sqlite)('不支持的日程参数及无效日期零写入，保留同一候选修正重审后可办理', async () => {
    const event = { start: '2026-12-20T02:00:00Z', end: '2026-12-20T03:00:00Z' };
    const first = await submit({ candidates: [{ summary: '准备报告', due: '2026-02-30' },
      { summary: '评审', ...event, due: '2026-12-20' }, { summary: '邀请', ...event, assigneeIds: ['another'] }] });
    await approve(first.versionId);
    const before = await detail();
    for (const item of before.candidates) {
      expect(item.facts.executable).toBe(false);
      expect(item.missing.join('')).toMatch(/日期|负责人/);
      await expect(execute(item)).rejects.toThrow(/日期|负责人/);
    }
    expect(before.candidates).toHaveLength(3);
    expect(await f.rt.repos.notes.actionLinks('N-1')).toEqual([]);
    expect((await f.rt.db.query("select id from pa24.action_operation where id like 'note.action:%'")).rows).toEqual([]);
    const { draft, revision } = before.material;
    const fixed = await mutation('save_draft', { expectedRevision: revision, draft: { ...draft,
      candidates: [{ ...draft.candidates[0], due: '2026-02-28' }] } });
    const next = await mutation('publish_draft', { expectedRevision: fixed.revision });
    await approve(next.versionId);
    const current = await ready((await detail()).candidates[0]);
    expect(current.ref.id).toBe(before.candidates[0].ref.id);
    expect(await execute(current)).toMatchObject({ status: 'succeeded' });
    expect((await detail()).actions).toHaveLength(1);
  });

  it('部分失败返回原回执，重启中断保留未知动作且不覆盖历史成功或自动接续', async () => {
    const first = await submit(); await approve(first.versionId); const view = await detail();
    const creations = async () => (await readFile(join(f.root, 'lark.json.tasks.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean);
    if (sqlite) {
      await f.rt.db.query(`create trigger block_second_link before insert on pa24_note_action_link
        when json_extract(new.parameters, '$.summary') = '准备资料'
        begin select raise(abort, 'LINK_STORAGE_DOWN'); end`);
    } else {
      const original = f.rt.taskLifecycle.create.bind(f.rt.taskLifecycle);
      f.rt.taskLifecycle.create = async (item, args) => { if (args.summary === '准备资料') throw new Error('该候选暂时失败'); return original(item, args); };
    }
    const input = { versionId: first.versionId, candidateIds: view.material.draft.candidates.map(c => c.id), requestId: 'partial-once' };
    let replay;
    if (sqlite) {
      await expect(mutation('adopt_actions', input)).rejects.toThrow('单独确认');
      expect(await creations()).toEqual([]);
      const [one, two] = [await ready(view.candidates[0]), await ready(view.candidates[1])];
      const succeeded = await execute(one, 'one');
      await expect(execute(two, 'two')).rejects.toThrow('成功回执');
      await f.rt.db.query('drop trigger block_second_link');
      expect((await detail()).actions).toHaveLength(1);
      expect((await f.rt.db.query("select id from pa24.action_operation where id like 'note.action:%'")).rows).toHaveLength(1);
      const failed = (await f.rt.repos.workItems.list(undefined, 30)).find(row => row.id.startsWith('pa24-material-') && row.status === 'failed');
      expect((await f.rt.runHistory.list({ workspaceBinding: binding, workId: failed.id, range: 'all' })).rows[0].status).toBe('failed');
      replay = async () => {
        expect(await execute(one, 'one')).toMatchObject({ reused: true, operationId: succeeded.operationId, nativeId: succeeded.nativeId });
        await expect(execute(two, 'two')).rejects.toThrow('成功回执');
      };
    } else {
      const result = await mutation('adopt_actions', input); expect(result).toMatchObject({ executed: 1, failed: 1 });
      replay = async () => expect(await mutation('adopt_actions', input)).toEqual(result);
      expect((await f.rt.workerRuns.inspect({ workspaceBinding: binding, runId: result.runId })).run.status).toBe('failed');
    }
    await replay(); expect(await creations()).toHaveLength(1);
    const item = await f.rt.repos.workItems.insert({ id: 'pa24-material-interrupted', title: '中断资料操作', role: 'handwriting', instruction: '{}', origin: 'local', parent_session_id: local.id, delivery: `local:${local.id}`, status: 'running' });
    const run = await f.rt.repos.workerRuns.beginMaterial(item, { path: workspace, id: f.rt.workspace.id }, 'publish_draft');
    const agents = f.agents.size; await f.rt.repos.workerRuns.recoverMaterials(); await f.rt.repos.workerRuns.recoverMaterials();
    const recovered = await f.rt.workerRuns.inspect({ workspaceBinding: binding, runId: run.id });
    expect(recovered).toMatchObject({ run: { status: 'failed' }, work: { status: 'failed' }, execution: null });
    expect(recovered.calls[0].status).toBe('unknown'); expect(recovered.inputs).toEqual([]); expect(f.agents.size).toBe(agents);
    await expect(f.rt.repos.workerRuns.finishMaterial(item.id, '迟到结果', {})).rejects.toThrow('不能覆盖');
    await replay(); expect(await creations()).toHaveLength(1); expect(await f.rt.repos.tasks.list()).toHaveLength(1);
  });

  it('完整计数与分页不受最近记录上限影响；原稿按工作区与摘要校验，不接受旧绑定', async () => {
    for (let i = 2; i <= 54; i++) { await f.rt.repos.notes.insertNote({ id: 'N-' + i, title: '记录' + i, origin: 'feishu' }); await f.rt.repos.notes.updateNote('N-' + i, { status: i % 2 ? 'returned' : 'awaiting_review' }); }
    const page = await f.rt.materialSnapshot({ workspaceBinding: binding, status: 'pending', limit: 20, offset: 40 });
    expect(page).toMatchObject({ matched: 53, total: 54 }); expect(page.items).toHaveLength(13); expect(page.counts.returned + page.counts.awaiting_review).toBe(53); expect((await f.rt.reviewQueue()).count).toBe(53);
    const read = await f.rt.materialSnapshot({ workspaceBinding: binding, kind: 'original', noteId: 'N-1', pageNo: 1 }); expect(read.data).toContain('data:image/png;base64,');
    await writeFile(join(workspace, '.24pa', 'originals', 'N-1', 'page.png'), Buffer.from('changed'));
    await expect(f.rt.materialSnapshot({ workspaceBinding: binding, kind: 'original', noteId: 'N-1', pageNo: 1 })).rejects.toThrow('摘要');
    await expect(f.rt.materialSnapshot({ workspaceBinding: 'other' })).rejects.toThrow('工作区');
  });
});

it('候选标识不可任意冒用，重复行动不含糊合并；正文/页序/疑点/候选差异单独可见', () => {
  const base = parseMaterialDraft({ transcript: '原文', candidates: [{ summary: 'A' }, { summary: 'A' }] }, null, [1,2], '原稿');
  expect(base.candidates[0].id).not.toBe(base.candidates[1].id);
  expect(() => parseMaterialDraft({ ...base, candidates: [{ id: 'foreign', summary: 'A' }] }, base, [1,2], '原稿')).toThrow('关联');
  const next = parseMaterialDraft({ ...base, pageOrder: [2,1], unknowns: ['日期待核对'], candidates: [...base.candidates].reverse() }, base, [1,2], '原稿');
  expect(materialDiff(base, next)).toMatchObject({ reordered: true, fields: ['pageOrder','unknowns'] });
  expect(() => qwenReadEvidence({ id: 'a', ownEvents: () => [{ type: 'tool/call', data: { callId: 'x', name: 'mcp__qwennote__read' } }, { type: 'tool/result', data: { message: { toolCallId: 'x', isError: true, content: [{ type: 'text', text: 'failed' }] } } }] }, 'x', access)).toThrow('成功');
});

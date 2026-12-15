import { describeStorage } from '../helpers/storage-suites.mjs';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDb } from '../../lib/sqlite.js';
import { PaDatabase } from '../../lib/pg.js';
import { createRepos } from '../../lib/repo.js';
import { ExternalOperations } from '../../lib/external-operations.js';
import { HandwritingPipeline } from '../../lib/handwriting-pipeline.js';
import { sha256Hex } from '../../lib/handwriting.js';
import { hash } from '../../lib/util.js';
import { startPgCluster } from '../helpers/pg.mjs';

// Public submit/republish, real ledger and real CLI process. Only Feishu is
// replaced; failures occur after the durable version commit, before completion.
describeStorage(`手写发布恢复 (%s)`, backend => {
  let root, db, cluster, repos, pipeline, item, bin, statePath, failProjection;
  const args = { transcript: '本周交付', summary: '会议摘要' };
  const original = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const recognized = { ...args, suggestions: [], unknowns: [], candidates: [], relativeDates: [] };
  const makePipeline = () => {
    const operations = new ExternalOperations(() => repos.operations);
    return new HandwritingPipeline({
      assertMaterialAccess: async () => {},
      repos: () => repos,
      config: () => ({ mode: 'feishu', larkProfile: 'default', folderToken: 'folder', ownerOpenId: 'owner', workerModels: {} }),
      cli: () => ({ bin, timeoutMs: 5_000, source: 'config' }),
      dbRef: () => db, assertLive: () => {}, skillParams: async () => ({}),
      roleFor: () => 'local-robot', accessSessionId: () => 'access', trackWorkItem: () => {},
      stagedOperationWithId: (...input) => operations.stageWithId(...input),
      performExternal: (...input) => operations.perform(...input), failStaged: (...input) => operations.fail(...input),
      notifyOwner: (dedupKey, text) => repos.outbox.enqueue({ dedupKey, channel: 'feishu', target: 'owner', kind: 'text', content: { text } }),
    });
  };
  const calls = async () => (await readFile(`${statePath}.calls.jsonl`, 'utf8')).trim().split('\n').map(JSON.parse);
  const createCount = async () => (await calls()).filter(row => row.args.includes('+create')).length;
  const attempts = async () => (await db.query("select * from pa24.action_operation where action = 'note.publish'")).rows;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'pa24-publish-recovery-'));
    if (backend === 'postgres') { cluster = await startPgCluster(); db = new PaDatabase(cluster.dsn); }
    else db = new SqliteDb(join(root, 'ledger.db'));
    await db.migrate();
    statePath = join(root, 'lark.json'); bin = join(root, 'lark-cli.mjs');
    const stub = new URL('../helpers/stub-lark-cli.mjs', import.meta.url).href;
    await writeFile(bin, `#!${process.execPath}\nprocess.env.PA24_LARK_STUB_STATE = ${JSON.stringify(statePath)};\nawait import(${JSON.stringify(stub)});\n`);
    await chmod(bin, 0o755);
    const faultDb = {
      kind: db.kind,
      query: (sql, values) => {
        if (failProjection && sql.startsWith('update pa24.note set')) throw new Error('injected post-version storage failure');
        return db.query(sql, values);
      },
      withTransaction: work => db.withTransaction(work),
    };
    repos = createRepos(faultDb);
  });
  afterAll(async () => { await db?.close(); await cluster?.stop(); if (root) await rm(root, { recursive: true, force: true }); });
  beforeEach(async () => {
    failProjection = false;
    for (const table of ['note_action_link', 'note_material', 'material_read_evidence', 'review_decision', 'review_token', 'outbox', 'note_version', 'note_page', 'note', 'action_operation', 'work_item']) await db.query(`delete from pa24.${table}`);
    for (const suffix of ['.docs.jsonl', '.calls.jsonl']) await rm(`${statePath}${suffix}`, { force: true });
    await writeFile(statePath, '{}');
    item = await repos.workItems.insert({ id: 'work', title: '整理笔记', role: 'handwriting', instruction: '整理', origin: 'local', parent_session_id: 'access', delivery: 'owner', status: 'running' });
    await repos.notes.insertNote({ id: 'N-1', title: '会议', origin: 'feishu', workItemId: item.id });
    await repos.notes.insertPage({ note_id: 'N-1', page_no: 1, message_id: 'message', image_key: 'image', media_type: 'image/png', byte_size: 3, sha256: sha256Hex(original), storage_path: join(root, 'original.png'), source_type: 'image', quality: null, status: 'saved' });
    await writeFile(join(root, 'original.png'), original);
    pipeline = makePipeline();
  });

  async function interruptBefore(action) {
    await db.query('create trigger interrupt_publication before insert on pa24_action_operation ' +
      `when new.action = '${action}' begin select raise(abort, 'INTERRUPTED'); end`);
    try { await expect(pipeline.noteSubmit(item, args)).rejects.toThrow('INTERRUPTED'); }
    finally { await db.query('drop trigger interrupt_publication'); }
    return (await attempts())[0];
  }

  if (backend === 'sqlite') it.each(['note.document.create', 'note.document.media'])('在 %s 前中断，重启续用原预留及已取得的回执', async action => {
    const original = await interruptBefore(action);
    expect(!!original.receipt?.docId).toBe(action === 'note.document.media');
    expect(await repos.notes.versionsOf('N-1')).toHaveLength(0);
    pipeline = makePipeline();
    expect(await pipeline.noteSubmit(item, args)).toMatchObject({ versionId: 'N-1:v1' });
    expect((await attempts()).map(row => row.id)).toEqual([original.id]);
    expect(await createCount()).toBe(1);
    expect((await calls()).filter(row => row.args.includes('+media-insert'))).toHaveLength(1);
    expect(await repos.notes.versionsOf('N-1')).toHaveLength(1);
    expect(await repos.outbox.recent(10)).toHaveLength(1);
  });

  if (backend === 'sqlite') it('版本入账前发布回执与建文结果冲突，不能向错误文档插入媒体', async () => {
    const original = await interruptBefore('note.document.media');
    await repos.operations.update(original.id, { status: 'failed', receipt: { ...original.receipt, docId: 'other' } });
    const before = await calls();
    pipeline = makePipeline();
    await expect(pipeline.noteSubmit(item, args)).rejects.toThrow('文档回执');
    expect(await calls()).toEqual(before);
    expect(await repos.notes.versionsOf('N-1')).toHaveLength(0);
    expect(await repos.outbox.recent(10)).toHaveLength(0);
  });

  if (backend === 'sqlite') it.each(['原交办', '新交办', '无草稿修订号'])('冻结版本缺失父发布操作，%s 不得另起同修订发布', async via => {
    await pipeline.noteSubmit(item, args);
    const [first] = await attempts();
    await db.query('delete from pa24.action_operation where id = $1', [first.id]);
    if (via === '无草稿修订号') {
      const { materialRevision, ...content } = (await repos.notes.getVersion('N-1:v1')).content;
      await repos.notes.updateVersion('N-1:v1', { content });
    }
    const panel = await repos.workItems.insert({ ...item, id: 'panel' });
    const before = await repos.outbox.recent(10);
    pipeline = makePipeline();
    const retry = via === '原交办' ? pipeline.noteSubmit(item, args) : pipeline.publishDraft(panel, 'N-1', 1);
    await expect(retry).rejects.toThrow('核对');
    expect(await attempts()).toHaveLength(0);
    expect(await repos.notes.versionsOf('N-1')).toHaveLength(1);
    expect(await repos.outbox.recent(10)).toEqual(before);
    expect(await createCount()).toBe(1);
    expect((await calls()).filter(row => row.args.includes('+media-insert'))).toHaveLength(1);
    if (via === '新交办') {
      const { draft } = await repos.notes.material('N-1');
      await pipeline.saveDraft('N-1', 1, draft, 'local-panel');
      expect(await pipeline.publishDraft(panel, 'N-1', 2)).toMatchObject({ version: 2 });
      expect(await pipeline.publishDraft(panel, 'N-1', 2)).toMatchObject({ version: 2, reused: true });
      expect(await createCount()).toBe(2);
    }
  });

  if (backend === 'sqlite') it.each(['标准键', '旧键', '旧键无版本'])('建文成功尚未冻结且缺失父发布操作，%s 不得另起发布', async mode => {
    const first = await interruptBefore('note.document.media');
    await db.query('delete from pa24.action_operation where id = $1', [first.id]);
    if (mode !== '标准键') await db.query('update pa24.action_operation set id = $1, params = $2 where id = $3',
      ['old-create', JSON.stringify({ noteId: 'N-1', version: mode === '旧键' ? 1 : undefined }), first.id + ':create']);
    const panel = await repos.workItems.insert({ ...item, id: 'panel' });
    const before = await calls();
    pipeline = makePipeline();
    await expect(pipeline.publishDraft(panel, 'N-1', 1)).rejects.toThrow('核对');
    await expect(pipeline.noteSubmit(item, args)).rejects.toThrow('核对');
    expect(await attempts()).toHaveLength(0);
    expect(await repos.notes.versionsOf('N-1')).toHaveLength(0);
    expect(await repos.outbox.recent(10)).toHaveLength(0);
    expect(await calls()).toEqual(before);
  });

  if (backend === 'sqlite') it.each(['标准键', '旧键'])('建文成功但父操作还未保存文档标识，%s 重试不重复建文', async mode => {
    await db.query(`create trigger no_doc_id before update on pa24_action_operation
      when new.action = 'note.publish' and new.status = 'running' begin select raise(abort, 'NO_DOC_ID'); end`);
    try { await expect(pipeline.noteSubmit(item, args)).rejects.toThrow('NO_DOC_ID'); }
    finally { await db.query('drop trigger no_doc_id'); }
    const [first] = await attempts();
    expect(first.receipt?.docId).toBeUndefined();
    expect((await repos.operations.get(first.id + ':create')).status).toBe('succeeded');
    if (mode === '旧键') await db.query('update pa24.action_operation set id = $1 where id = $2', ['old-create', first.id + ':create']);
    pipeline = makePipeline();
    const retry = pipeline.noteSubmit(item, args);
    if (mode === '标准键') expect(await retry).toMatchObject({ version: 1 });
    else {
      await expect(retry).rejects.toThrow('核对');
      expect(await repos.notes.versionsOf('N-1')).toHaveLength(0);
      expect(await repos.outbox.recent(10)).toHaveLength(0);
    }
    expect(await createCount()).toBe(1);
  });

  if (backend === 'sqlite') it.each(['panel', 'worker', 'resend', 'refresh', 'completed'])('版本入账后建文回执冲突，%s 不复用、不补发审核卡', async via => {
    failProjection = via !== 'completed';
    if (failProjection) await expect(pipeline.noteSubmit(item, args)).rejects.toThrow('post-version');
    else await pipeline.noteSubmit(item, args);
    failProjection = false;
    const [operation] = await attempts();
    const created = await repos.operations.get(operation.id + ':create');
    created.receipt.result.data.document.document_id = 'other';
    await repos.operations.update(created.id, { status: 'succeeded', receipt: created.receipt });
    const before = await repos.outbox.recent(10);
    const writes = async () => (await calls()).filter(row => row.args.some(arg => ['+create', '+media-insert', '+update'].includes(arg)));
    const beforeWrites = await writes();
    pipeline = makePipeline();
    const retry = {
      worker: () => pipeline.noteSubmit(item, args),
      resend: () => pipeline.resendReview('N-1', 'N-1:v1', 'resend-1'),
      refresh: () => pipeline.republishNote(item, 'N-1'),
    }[via] ?? (() => pipeline.publishDraft(item, 'N-1', 1));
    await expect(retry()).rejects.toThrow('文档回执');
    expect(await attempts()).toEqual([operation]);
    expect(await repos.notes.versionsOf('N-1')).toHaveLength(1);
    expect(await repos.outbox.recent(10)).toEqual(before);
    expect(await writes()).toEqual(beforeWrites);
  });

  const otherUrl = 'https://example.invalid/doc/other';
  if (backend === 'sqlite') it.each([
    { label: '冻结链接错配', frozen: otherUrl },
    { label: '发布回执缺少链接且冻结链接与建文回执冲突', receipt: null, frozen: otherUrl },
    { label: '旧发布无子操作且冻结链接与发布回执冲突', legacy: true, frozen: otherUrl },
    { label: '冻结链接缺失且发布回执与建文回执冲突', frozen: null, receipt: otherUrl },
    { label: '发布回执的文档修订号错配', revision: 'other' },
    { label: '冻结链接缺失', frozen: null, recover: true },
    { label: '发布回执缺少链接', receipt: null, recover: true },
    { label: '建文回执缺少链接', created: null, recover: true },
    { label: '仅建文回执保留链接', frozen: null, receipt: null, recover: true },
  ])('重建发布时核对版本与两级文档回执，$label', async scenario => {
    failProjection = true;
    await expect(pipeline.noteSubmit(item, args)).rejects.toThrow('post-version');
    failProjection = false;
    const [operation] = await attempts();
    const url = operation.receipt.docUrl;
    if ('frozen' in scenario) await db.query('update pa24.note_version set doc_url = $1 where id = $2', [scenario.frozen, 'N-1:v1']);
    if ('receipt' in scenario || scenario.revision) await repos.operations.update(operation.id, { status: 'failed',
      receipt: { ...operation.receipt, ...('receipt' in scenario && { docUrl: scenario.receipt }), revision: scenario.revision } });
    if ('created' in scenario) {
      const child = await repos.operations.get(operation.id + ':create');
      child.receipt.result.data.document.url = scenario.created;
      await repos.operations.update(child.id, { status: 'succeeded', receipt: child.receipt });
    }
    if (scenario.legacy) {
      await useLegacyKey(operation);
      await db.query('delete from pa24.action_operation where id = $1', [operation.id + ':create']);
    }
    const before = await attempts();
    const versions = await repos.notes.versionsOf('N-1');
    pipeline = makePipeline();
    const retry = pipeline.publishDraft(item, 'N-1', 1);
    if (scenario.recover) {
      expect(await retry).toMatchObject({ version: 1, docUrl: url });
      expect((await attempts())[0].receipt.docUrl).toBe(url);
      const cards = await repos.outbox.recent(10);
      expect(cards).toHaveLength(1);
      expect(JSON.stringify(cards[0].content)).toContain(url);
    } else {
      await expect(retry).rejects.toThrow('文档回执');
      expect(await attempts()).toEqual(before);
      expect(await repos.outbox.recent(10)).toHaveLength(0);
    }
    expect(await repos.notes.versionsOf('N-1')).toEqual(versions);
    expect(await createCount()).toBe(1);
  });

  async function interruptRefresh(version) {
    await pipeline.noteSubmit(item, args);
    for (let next = 2; next <= version; next++) {
      await writeFile(statePath, JSON.stringify({ docEdits: { 'docstub-1': `<p>远端修订 ${next}</p>` } }));
      failProjection = next === version;
      if (failProjection) await expect(pipeline.republishNote(item, 'N-1')).rejects.toThrow('post-version');
      else await pipeline.republishNote(item, 'N-1');
    }
    failProjection = false;
    pipeline = makePipeline();
  }

  if (backend === 'sqlite') it.each(['refresh', 'resend'])('刷新入账后未落最终回执，%s 继续前核对原文档链接', async via => {
    await interruptRefresh(2);
    if (via === 'resend') await db.query('update pa24.note_version set doc_url = null where id = $1', ['N-1:v1']);
    await db.query('update pa24.note_version set doc_url = $1 where id = $2', [otherUrl, 'N-1:v2']);
    const before = await attempts();
    const retry = via === 'refresh' ? pipeline.republishNote(item, 'N-1') : pipeline.resendReview('N-1', 'N-1:v2', 'retry');
    await expect(retry).rejects.toThrow('文档回执');
    expect(await repos.outbox.recent(10)).toHaveLength(1);
    expect(await attempts()).toEqual(before);
    expect(await repos.notes.tokensOf('N-1:v2')).toHaveLength(0);
  });

  if (backend === 'sqlite') it.each(['冲突', '缺失'])('刷新链中间版本没有发布操作，链接%s时仍核对初次建文回执', async mode => {
    await interruptRefresh(3);
    const rows = await attempts();
    const first = rows.find(row => row.params.version === 1);
    const middle = rows.find(row => row.params.version === 2);
    await db.query('delete from pa24.action_operation where id = $1', [middle.id]);
    await repos.operations.update(first.id, { status: first.status, receipt: { ...first.receipt, docUrl: null } });
    await db.query('update pa24.note_version set doc_url = null');
    if (mode === '冲突') await db.query('update pa24.note_version set doc_url = $1 where id = $2', [otherUrl, 'N-1:v3']);
    const retry = pipeline.resendReview('N-1', 'N-1:v3', 'retry');
    if (mode === '冲突') {
      await expect(retry).rejects.toThrow('文档回执');
      expect(await repos.outbox.recent(10)).toHaveLength(2);
    } else {
      await retry;
      const cards = (await repos.outbox.recent(10)).filter(row => row.dedup_key.startsWith('notereview:N-1:v3:'));
      expect(cards).toHaveLength(1);
      expect(JSON.stringify(cards[0].content)).toContain(first.receipt.docUrl);
    }
    expect(await createCount()).toBe(1);
  });

  if (backend === 'sqlite') it('刷新链存在指回当前版本的循环时停止重发', async () => {
    await interruptRefresh(3);
    const middle = await repos.notes.getVersion('N-1:v2');
    await db.query('update pa24.note_version set content = $1 where id = $2',
      [JSON.stringify({ ...middle.content, previousVersion: 3 }), middle.id]);
    await expect(pipeline.resendReview('N-1', 'N-1:v3', 'retry')).rejects.toThrow('文档回执');
    expect(await repos.outbox.recent(10)).toHaveLength(2);
  });

  if (backend === 'sqlite') it.each(['链接冲突', '仅剩建文链接', '无建文记录'])('刷新链缺少首版发布操作，按笔记和版本核对建文回执（%s）', async mode => {
    await interruptRefresh(2);
    const first = (await attempts()).find(row => row.params.version === 1);
    await db.query('delete from pa24.action_operation where id = $1', [first.id]);
    await db.query('update pa24.note_version set doc_url = null where id = $1', ['N-1:v1']);
    if (mode === '无建文记录') {
      await db.query('delete from pa24.action_operation where id = $1', [first.id + ':create']);
    } else {
      await db.query('update pa24.action_operation set id = $1 where id = $2', ['old-create', first.id + ':create']);
      await db.query('update pa24.note_version set doc_url = $1 where id = $2', [mode === '链接冲突' ? otherUrl : null, 'N-1:v2']);
    }
    const retry = pipeline.resendReview('N-1', 'N-1:v2', 'retry');
    if (mode === '链接冲突') {
      await expect(retry).rejects.toThrow('文档回执');
      expect(await repos.outbox.recent(10)).toHaveLength(1);
      expect(await repos.notes.tokensOf('N-1:v2')).toHaveLength(0);
    } else {
      await retry;
      const cards = (await repos.outbox.recent(10)).filter(row => row.dedup_key.startsWith('notereview:N-1:v2:'));
      expect(cards).toHaveLength(1);
      expect(JSON.stringify(cards[0].content)).toContain(first.receipt.docUrl);
    }
  });

  if (backend === 'sqlite') it.each(['url', 'document_id'])('标准建文回执一致，同版本另一条旧建文回执的 %s 冲突时拒绝重发', async field => {
    await pipeline.noteSubmit(item, args);
    const [publication] = await attempts();
    const child = await repos.operations.get(publication.id + ':create');
    const id = 'legacy-document-operation';
    await repos.operations.begin({ id, workItemId: item.id, action: child.action, params: child.params });
    child.receipt.result.data.document[field] = field === 'url' ? otherUrl : 'other';
    await repos.operations.update(id, { status: 'succeeded', receipt: child.receipt });
    await expect(pipeline.resendReview('N-1', 'N-1:v1', 'retry')).rejects.toThrow('文档回执');
    expect(await repos.outbox.recent(10)).toHaveLength(1);
  });

  if (backend === 'sqlite') it('重发请求在审核凭证过期和重启后仍去重，新请求才续发，普通刷新沿用可用卡', async () => {
    const { versionId } = await pipeline.noteSubmit(item, args);
    const resend = requestId => pipeline.resendReview('N-1', versionId, requestId);
    const cards = async () => (await repos.outbox.recent(10)).filter(row => row.dedup_key.startsWith('notereview:N-1:v1:'));
    await resend('request-a');
    await db.query('update pa24.review_token set expires_at = $1', [new Date(Date.now() - 1000)]);
    pipeline = makePipeline();
    await resend('request-a');
    expect(await cards()).toHaveLength(2);
    expect(await repos.notes.tokensOf(versionId)).toHaveLength(2);
    await resend('request-b');
    await pipeline.republishNote(item, 'N-1');
    expect(await cards()).toHaveLength(3);
    expect(await repos.notes.tokensOf(versionId)).toHaveLength(4);
    expect(await createCount()).toBe(1);
  });

  it('版本已入账后失败，重建 pipeline 重试沿用一个文档、一个版本和一个审核卡', async () => {
    failProjection = true;
    await expect(pipeline.noteSubmit(item, args)).rejects.toThrow('post-version');
    expect(await repos.notes.versionsOf('N-1')).toHaveLength(1);
    const frozen = (await repos.notes.getVersion('N-1:v1')).content;
    expect(frozen.derivedStatus).toBe('ready');
    const before = await calls();
    failProjection = false; pipeline = makePipeline();
    expect(await pipeline.noteSubmit(item, args)).toMatchObject({ version: 1, versionId: 'N-1:v1' });
    expect(await pipeline.noteSubmit(item, args)).toMatchObject({ version: 1, reused: true });
    expect((await repos.notes.getVersion('N-1:v1')).content).toEqual(frozen);
    expect(await createCount()).toBe(1); expect((await calls()).filter(row => row.args.includes('+media-insert'))).toHaveLength(before.filter(row => row.args.includes('+media-insert')).length);
    expect(await repos.notes.versionsOf('N-1')).toHaveLength(1);
    expect((await attempts()).map(row => row.status)).toEqual(['succeeded']);
    expect((await repos.outbox.recent(10)).filter(row => row.dedup_key.startsWith('notereview:N-1:v1:'))).toHaveLength(1);
  });

  async function useLegacyKey(first) {
    const { version } = first.params;
    const legacyId = `note.publish:work:${hash(`N-1:v${version}\n${sha256Hex(JSON.stringify(recognized))}`)}`;
    await db.query('update pa24.action_operation set id = $2, params = $3 where id = $1', [first.id, legacyId, JSON.stringify({ noteId: 'N-1', version, republish: false })]);
    return legacyId;
  }

  if (backend === 'sqlite') it('独立旧稿缺少父操作和修订号，仍可按旧键续办已冻结的当前版本', async () => {
    await pipeline.noteSubmit(item, args);
    const [first] = await attempts();
    const { draft } = await repos.notes.material('N-1');
    await pipeline.saveDraft('N-1', 1, draft, 'local-panel');
    failProjection = true;
    await expect(pipeline.publishDraft(item, 'N-1', 2)).rejects.toThrow('post-version');
    await db.query('delete from pa24.action_operation where id = $1', [first.id]);
    const { materialRevision, ...content } = (await repos.notes.getVersion('N-1:v1')).content;
    await repos.notes.updateVersion('N-1:v1', { content });
    const legacyId = await useLegacyKey((await attempts())[0]);
    const panel = await repos.workItems.insert({ ...item, id: 'panel' });
    failProjection = false; pipeline = makePipeline();
    expect(await pipeline.publishDraft(panel, 'N-1', 2)).toMatchObject({ versionId: 'N-1:v2' });
    expect(await pipeline.publishDraft(panel, 'N-1', 2)).toMatchObject({ version: 2, reused: true });
    expect((await attempts()).map(row => [row.id, row.status])).toEqual([[legacyId, 'succeeded']]);
    expect(await createCount()).toBe(2);
    expect((await repos.outbox.recent(10)).filter(row => row.dedup_key.startsWith('notereview:N-1:v2:'))).toHaveLength(1);
  });

  if (backend === 'sqlite') it.each(['note.document.create', 'note.document.media'])('旧操作在 %s 前中断，没有冻结修订时新交办不得另起发布，原识别可续办', async action => {
    const legacyId = await useLegacyKey(await interruptBefore(action));
    const panel = await repos.workItems.insert({ ...item, id: 'panel' });
    pipeline = makePipeline();
    await expect(pipeline.publishDraft(panel, 'N-1', 1)).rejects.toThrow('核对');
    expect((await attempts()).map(row => row.id)).toEqual([legacyId]);
    expect(await repos.notes.versionsOf('N-1')).toHaveLength(0);
    expect(await repos.outbox.recent(10)).toHaveLength(0);
    expect(await pipeline.noteSubmit(item, args)).toMatchObject({ versionId: 'N-1:v1' });
    expect((await attempts()).map(row => row.id)).toEqual([legacyId]);
    expect(await createCount()).toBe(1);
    expect((await calls()).filter(row => row.args.includes('+media-insert'))).toHaveLength(1);
    expect(await repos.outbox.recent(10)).toHaveLength(1);
  });

  if (backend === 'sqlite') it('已完成的旧发布没有草稿修订号，允许人工保存并发布新修订', async () => {
    const result = await pipeline.noteSubmit(item, args);
    await useLegacyKey((await attempts())[0]);
    const { materialRevision, ...content } = (await repos.notes.getVersion(result.versionId)).content;
    await repos.notes.updateVersion(result.versionId, { content });
    const { draft } = await repos.notes.material('N-1');
    await pipeline.saveDraft('N-1', 1, draft, 'local-panel');
    const panel = await repos.workItems.insert({ ...item, id: 'panel' });
    expect(await pipeline.publishDraft(panel, 'N-1', 2)).toMatchObject({ versionId: 'N-1:v2' });
    expect(await createCount()).toBe(2);
  });

  it.each(backend === 'sqlite' ? ['worker', 'panel'] : ['worker'])('升级前含版本号的旧 operation key 在 %s 仍恢复原版本，不建立新的内容 key', async via => {
    failProjection = true;
    await expect(pipeline.noteSubmit(item, args)).rejects.toThrow('post-version');
    const first = (await attempts())[0];
    const legacyId = await useLegacyKey(first);
    failProjection = false; pipeline = makePipeline();
    const retryItem = via === 'worker' ? item : await repos.workItems.insert({ ...item, id: 'other-work' });
    const retry = via === 'worker' ? pipeline.noteSubmit(item, args) : pipeline.publishDraft(retryItem, 'N-1', 1);
    expect(await retry).toMatchObject({ version: 1 });
    expect((await repos.workItems.get(retryItem.id)).result_ref).toMatchObject({ operationId: legacyId, versionId: 'N-1:v1' });
    expect(await createCount()).toBe(1); expect(await repos.notes.versionsOf('N-1')).toHaveLength(1);
    expect((await attempts()).map(row => row.id)).toEqual([legacyId]);
  });

  if (backend === 'sqlite') it.each(['content', 'revision', 'superseded'])('已冻结的发布记录冲突时停止恢复，保留原记录与草稿 %s', async conflict => {
    failProjection = true;
    await expect(pipeline.noteSubmit(item, args)).rejects.toThrow('post-version');
    const [attempt] = await attempts();
    if (conflict === 'content') attempt.params.contentKey = 'wrong';
    if (conflict === 'revision') attempt.params.materialRevision = 2;
    if (conflict === 'superseded') {
      delete attempt.params.materialRevision;
      delete attempt.params.recognitionDigest;
    }
    await db.query('update pa24.action_operation set params = $1 where id = $2', [JSON.stringify(attempt.params), attempt.id]);
    failProjection = false;
    pipeline = makePipeline();
    if (conflict === 'superseded') {
      await writeFile(statePath, JSON.stringify({ docEdits: { 'docstub-1': '<p>远端修订</p>' } }));
      await pipeline.republishNote(item, 'N-1');
    }
    const before = await repos.notes.material('N-1');
    const versions = await repos.notes.versionsOf('N-1');
    await expect(pipeline.publishDraft(item, 'N-1', 1)).rejects.toThrow('核对');
    expect(await repos.notes.material('N-1')).toEqual(before);
    expect(await repos.notes.versionsOf('N-1')).toEqual(versions);
    expect((await repos.operations.get(attempt.id)).status).toBe('failed');
    expect(await createCount()).toBe(1);
  });

  it.each(backend === 'sqlite' ? ['readback', 'version', 'bodyCard'] : ['readback', 'version'])('V01 %s 失败后正文被改，重建发布不能把旧候选与新正文拼接', async fault => {
    let removeFault = async () => {};
    if (fault === 'readback') await writeFile(statePath, JSON.stringify({ documentOverride: { content: '<unsupported/>', revision_id: 1 } }));
    else if (backend === 'sqlite') {
      await db.query("create trigger version_fault before insert on pa24_note_version begin select raise(abort, 'VERSION_SQL_DOWN'); end");
      removeFault = () => db.query('drop trigger version_fault');
    } else {
      await db.query("create function pa24.version_fault() returns trigger language plpgsql as $$ begin raise exception 'VERSION_SQL_DOWN'; end $$");
      await db.query('create trigger version_fault before insert on pa24.note_version for each row execute function pa24.version_fault()');
      removeFault = async () => { await db.query('drop trigger version_fault on pa24.note_version'); await db.query('drop function pa24.version_fault()'); };
    }
    try { await expect(pipeline.noteSubmit(item, { ...args, candidates: [{ summary: '联系王工' }] })).rejects.toThrow(fault === 'readback' ? /不支持|尚无/ : 'VERSION_SQL_DOWN'); }
    finally { await removeFault(); }
    expect(await repos.notes.versionsOf('N-1')).toHaveLength(0);
    const doc = (await readFile(`${statePath}.docs.jsonl`, 'utf8')).trim().split('\n').map(JSON.parse).at(-1);
    await writeFile(`${statePath}.docs.jsonl`, JSON.stringify({ ...doc, content: doc.content.replaceAll('王工', '李工'), revision: doc.revision + 1 }) + '\n', { flag: 'a' });
    await writeFile(statePath, '{}'); pipeline = makePipeline();
    const retry = () => pipeline.noteSubmit(item, { ...args, candidates: [{ summary: '联系王工' }] });
    if (fault === 'bodyCard') {
      failProjection = true;
      await expect(retry()).rejects.toThrow('post-version');
      expect((await repos.notes.getVersion('N-1:v1')).content.derivedStatus).toBe('needs_rebuild');
      failProjection = false; pipeline = makePipeline();
    }
    expect(await retry()).toMatchObject({ version: 1 });
    if (fault === 'bodyCard') {
      expect(await retry()).toMatchObject({ version: 1, reused: true });
      expect((await repos.outbox.recent(10)).filter(row => row.dedup_key.startsWith('notereview:'))).toHaveLength(1);
    }
    const version = await repos.notes.getVersion('N-1:v1');
    expect(version.doc_snapshot).toContain('李工'); expect(version.doc_snapshot).not.toContain('王工');
    expect(version.content).toMatchObject({ candidates: [], summary: '', derivedStatus: 'needs_rebuild' });
    expect(await createCount()).toBe(1);
    expect(JSON.stringify((await repos.outbox.recent(10))[0].content)).toContain('仅批准正文');
  });

  it('重新发布在新版本入账后失败，也完成原候选而不是被 unchanged 提前跳过', async () => {
    const first = await pipeline.noteSubmit(item, args);
    const v1 = await repos.notes.getVersion(first.versionId);
    await writeFile(statePath, JSON.stringify({ docEdits: { [v1.doc_id]: '<p>主人补充内容</p>' } }));
    failProjection = true;
    await expect(pipeline.republishNote(item, 'N-1')).rejects.toThrow('post-version');
    expect(await repos.notes.versionsOf('N-1')).toHaveLength(2);
    failProjection = false; pipeline = makePipeline();
    expect(await pipeline.republishNote(item, 'N-1')).toMatchObject({ version: 2, versionId: 'N-1:v2' });
    expect(await createCount()).toBe(1); expect(await repos.notes.versionsOf('N-1')).toHaveLength(2);
    expect((await attempts()).map(row => row.status)).toEqual(['succeeded', 'succeeded']);
    expect((await repos.outbox.recent(10)).filter(row => row.dedup_key.startsWith('notereview:N-1:v2:'))).toHaveLength(1);
  });

  it.each([false, true])('真实 notesTool 以新事项重试已入账候选，补齐原审核卡（legacy=%s）', async legacy => {
    const first = await pipeline.noteSubmit(item, args);
    const v1 = await repos.notes.getVersion(first.versionId);
    await writeFile(statePath, JSON.stringify({ docEdits: { [v1.doc_id]: '<p>主人补充内容</p>' } }));
    failProjection = true;
    await expect(pipeline.notesTool({ action: 'republish', noteId: 'N-1' }, { id: 'local' })).rejects.toThrow('post-version');
    const published = await repos.notes.getVersion('N-1:v2');
    const failed = (await attempts()).find(row => row.params.version === 2);
    let operationId = failed.id;
    if (legacy) {
      const paramsKey = `republish:${published.doc_id}:${sha256Hex(published.normalized_text)}`;
      operationId = `note.publish:${failed.work_item_id}:${hash(`N-1:v2\n${paramsKey}`)}`;
      await db.query('update pa24.action_operation set id = $2, params = $3 where id = $1', [failed.id, operationId, JSON.stringify({ noteId: 'N-1', version: 2, republish: true })]);
    }
    expect((await repos.outbox.recent(10)).some(row => row.dedup_key.startsWith('notereview:N-1:v2:'))).toBe(false);
    failProjection = false; pipeline = makePipeline();
    expect(await pipeline.notesTool({ action: 'republish', noteId: 'N-1' }, { id: 'local' })).toMatchObject({ version: 2, versionId: 'N-1:v2' });
    const republishItems = (await repos.workItems.list()).filter(row => row.title === '刷新笔记候选 N-1');
    expect(republishItems).toHaveLength(2);
    expect(new Set(republishItems.map(row => row.id)).size).toBe(2);
    const recoveredItem = republishItems.find(row => row.id !== failed.work_item_id);
    expect(recoveredItem.result_ref).toMatchObject({ operationId, versionId: 'N-1:v2' });
    expect((await repos.operations.get(operationId)).status).toBe('succeeded');
    expect(await repos.notes.versionsOf('N-1')).toHaveLength(2); expect(await createCount()).toBe(1);
    expect((await repos.outbox.recent(10)).filter(row => row.dedup_key.startsWith('notereview:N-1:v2:'))).toHaveLength(1);
    expect(await pipeline.notesTool({ action: 'republish', noteId: 'N-1' }, { id: 'local' })).toMatchObject({ result: 'unchanged' });
    expect(await attempts()).toHaveLength(2);
  });

  it('旧尝试迟到补账，不把更新候选降回旧版本或重复生成旧文档', async () => {
    failProjection = true;
    await expect(pipeline.noteSubmit(item, args)).rejects.toThrow('post-version');
    failProjection = false;
    await pipeline.noteSubmit(item, { ...args, transcript: '下周交付' });
    await pipeline.noteSubmit(item, args);
    expect(await createCount()).toBe(2);
    expect((await repos.notes.versionsOf('N-1')).map(row => [row.version, row.status])).toEqual([[1, 'superseded'], [2, 'pending_review']]);
    expect((await repos.outbox.recent(10)).map(row => row.dedup_key)).toEqual([expect.stringMatching(/^notereview:N-1:v2:/)]);
  });
  it('重发只采纳同一读取快照，清空旧派生资料；后续编辑不得混入指纹', async () => {
    await pipeline.noteSubmit(item, { ...args, candidates: [{ summary: '李明周五交付', due: '2026-10-23' }] });
    await writeFile(statePath, JSON.stringify({ docEdits: { 'docstub-1': '<p>改为王明周一交付，删除原候选</p>' } }));
    const read = pipeline.reader.read.bind(pipeline.reader); let count = 0, captured;
    pipeline.reader.read = async id => {
      const result = await read(id);
      if (++count === 1) { captured = result; await writeFile(statePath, JSON.stringify({ docEdits: { 'docstub-1': '<p>随后再次编辑</p>' } })); }
      return result;
    };
    const publication = pipeline.notesTool({ action: 'republish', noteId: 'N-1' }, { id: 'local' });
    if (backend === 'sqlite') {
      await expect(publication).rejects.toThrow('当前内容已变化');
      expect((await repos.outbox.recent(10)).filter(row => row.dedup_key.startsWith('notereview:N-1:v2:'))).toHaveLength(0);
    } else await publication;
    const version = await repos.notes.latestVersion('N-1');
    expect(version.doc_snapshot).toBe(captured.content); expect(version.normalized_text).toBe(captured.normalized);
    expect(version.doc_revision).toBe(captured.revision);
    expect(version.content).toMatchObject({ derivedStatus: 'needs_rebuild', candidates: [], transcript: '', summary: '' });
    expect((await pipeline.inspectTrust('N-1')).contentValidity).toBe('changed');
  });

  it('过期卡可续发同版本，旧 token 无效；批准后重发 v2 状态可再次同步', async () => {
    await pipeline.noteSubmit(item, args);
    const first = (await repos.notes.tokensOf('N-1:v1')).find(row => row.action === 'approve');
    await db.query('update pa24.review_token set expires_at = $1', [new Date(Date.now() - 1000)]);
    await pipeline.notesTool({ action: 'republish', noteId: 'N-1' }, { id: 'local' });
    expect(await repos.notes.versionsOf('N-1')).toHaveLength(1);
    const renewed = (await repos.notes.tokensOf('N-1:v1')).find(row => row.action === 'approve' && row.expires_at > new Date());
    expect(renewed.token).not.toBe(first.token);
    const click = token => pipeline.processReviewCard('click-' + token, { senderOpenId: 'owner', cardAction: { value: { pa24: 'review', token } } });
    await click(first.token); expect((await repos.notes.latestVersion('N-1')).status).toBe('pending_review');
    await click(renewed.token); expect((await repos.notes.latestVersion('N-1')).status).toBe('approved');
    await writeFile(statePath, JSON.stringify({ docEdits: { 'docstub-1': '<p>修订正文</p>' } }));
    await pipeline.notesTool({ action: 'republish', noteId: 'N-1' }, { id: 'local' });
    const second = (await repos.notes.tokensOf('N-1:v2')).find(row => row.action === 'approve');
    await click(second.token);
    const doc = await pipeline.reader.read('docstub-1'); expect(doc.content).toContain('本人已审核 N-1 v2');
    expect((await repos.notes.decisionsOf('N-1')).every(row => row.doc_sync_status === 'synced')).toBe(true);
  });

  it('审核状态段尾追加业务正文使版本失效，同步恢复不能抹去正文', async () => {
    await pipeline.noteSubmit(item, args);
    const token = (await repos.notes.tokensOf('N-1:v1')).find(row => row.action === 'approve').token;
    await writeFile(statePath, JSON.stringify({ failNext: { command: 'docs.update' } }));
    await pipeline.processReviewCard('approve', { senderOpenId: 'owner', cardAction: { value: { pa24: 'review', token } } });
    const before = await pipeline.reader.read('docstub-1');
    const business = '付款账号改为另一账号，金额提高到50000元';
    await writeFile(statePath, JSON.stringify({ documentOverride: { content: before.content.replace('（尚未经人工审核）', '（尚未经人工审核）' + business), revision_id: 99 } }));
    const writes = (await calls()).filter(row => row.args.includes('+update')).length;
    expect((await pipeline.inspectTrust('N-1')).currentValidity).toBe('changed');
    await pipeline.verifyNote('N-1');
    expect((await pipeline.reader.read('docstub-1')).content).toContain(business);
    expect((await calls()).filter(row => row.args.includes('+update'))).toHaveLength(writes);
    expect((await repos.notes.decisionsOf('N-1'))[0].doc_sync_status).toBe('failed');
  });

  it('pending 和 failed 裁决投影恢复，旧版本恢复不得覆盖 v2', async () => {
    await pipeline.noteSubmit(item, args);
    const token = (await repos.notes.tokensOf('N-1:v1')).find(row => row.action === 'return').token;
    await writeFile(statePath, JSON.stringify({ failNext: { command: 'docs.update' } }));
    await pipeline.processReviewCard('return', { senderOpenId: 'owner', cardAction: { value: { pa24: 'review', token } } });
    expect((await repos.notes.decisionsOf('N-1'))[0].doc_sync_status).toBe('failed');
    await db.query("update pa24.review_decision set doc_sync_status = 'pending'");
    expect(await pipeline.verifyNote('N-1')).toMatchObject({ repairedDecisionSync: 1 });
    expect((await pipeline.reader.read('docstub-1')).content).toContain('本人退回 N-1 v1');
    await writeFile(statePath, JSON.stringify({ docEdits: { 'docstub-1': '<p>重写</p>' } }));
    await pipeline.notesTool({ action: 'republish', noteId: 'N-1' }, { id: 'local' });
    await db.query("update pa24.review_decision set doc_sync_status = 'pending'");
    await pipeline.verifyNote('N-1');
    expect((await pipeline.reader.read('docstub-1')).content).toContain('待本人审核 N-1 v2');
    expect((await repos.notes.decisionsOf('N-1'))[0].doc_sync_status).toBe('superseded');
  });

});

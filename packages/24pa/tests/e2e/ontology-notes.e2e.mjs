// Real Loader, local Session and SQLite. The photo and note are synthetic,
// test.inject supplies owner callbacks, and only a stand-in CLI reaches the network boundary.
import { expect, it } from 'vitest';
import { appendFile, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { invalidFeishuIdentities, sdkReceiver } from '../helpers/feishu-sdk.mjs';
import { bootHost } from '../helpers/host.mjs';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { SqliteDb } from '../../lib/sqlite.js';

const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=';
const appId = 'test-app';
const owner = 'ou_synthetic';
async function until(read) {
  for (let i = 0; i < 100; i++) {
    const value = await read();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('手写审核账本未在限定时间内达到预期状态。');
}

it.each([[false, false], [true, false], [true, true]])('手写笔记的人工审核凭证只覆盖冻结版本，只有另行授权的候选行动可以执行（切换试点 %s，旧绑定缺企业 %s）', async (pilot, legacy) => {
  const root = await mkdtemp(join(tmpdir(), 'pa24-ontology-notes-'));
  const workspace = join(root, 'workspace'), bin = join(root, 'bin'), state = join(root, 'lark.json');
  let host, db;
  try {
    await mkdir(workspace);
    await mkdir(bin);
    const config = { ...DEFAULT_CONFIG, storage: 'sqlite', mode: 'feishu', ownerOpenId: owner, folderToken: 'folder',
      tasklistId: 'tasks', calendarId: 'primary', appIdEnv: 'PA24_TEST_APP', appSecretEnv: 'PA24_TEST_SECRET' };
    await writeFile(join(workspace, 'AGENTS.md'), '# 24私助隔离验收\n\n```json\n' + JSON.stringify(config) + '\n```\n');
    await writeFile(state, JSON.stringify({ appId, ownerOpenId: owner }));
    await writeFile(join(bin, 'lark-cli'), `#!${process.execPath}\nawait import(${JSON.stringify(resolve('tests/helpers/stub-lark-cli.mjs'))});\n`);
    await chmod(join(bin, 'lark-cli'), 0o755);
    const env = { PA24_WORKSPACE: workspace, PA24_TRANSPORT: 'fake', PA24_TEST_APP: appId, PA24_TEST_SECRET: 'test-secret',
      PA24_LARK_STUB_STATE: state, PATH: bin + ':' + process.env.PATH };
    host = await bootHost({ env });
    const ready = async () => (await host.waitUntil(s => s.workspace && s.transport?.connected, { label: '隔离资料工作区' })).workspaceBinding;
    let workspaceBinding = await ready();
    db = new SqliteDb(join(workspace, 'data', 'pa24.db'));
    const rows = async (query, values = []) => (await db.query(query, values)).rows;
    const rpc = (type, input = {}) => host.api('action', { type, workspaceBinding, ...input });
    const inject = input => rpc('test.inject', { event: { appId, senderOpenId: owner, chatType: 'p2p', eventId: crypto.randomUUID(), ...input } });
    const read = ref => rpc('ontology.read', { ref });
    const execute = (ref, params) => rpc('ontology.act', { action: 'executeCandidate', ref, params });
    const journal = async name => (await readFile(`${state}.${name}.jsonl`, 'utf8')).trim().split('\n').map(JSON.parse);
    const writes = async () => (await journal('calls')).filter(({ args }) => args.includes('create') && (args.includes('task') || args.includes('calendar'))).length;
    await inject({ tenantKey: legacy ? '' : 'test-tenant', messageId: 'phase2-photo', messageType: 'image', imageKey: 'phase2-image', imageData: image });
    const noteId = await until(async () => (await rows("select note_id from pa24.note_page where status='saved'"))[0]?.note_id);
    const change = (action, args) => rpc('material.change', { action, noteId, requestId: crypto.randomUUID(), instruction: '主人明确保存或发布指定的审核内容', ...args });
    const draft = { transcript: '会后请准备报告', summary: '会议记录', candidates: [
      { summary: '准备报告', sourceQuote: '会后请准备报告' },
      { summary: '核对报告', start: '2030-01-02T02:00:00Z', end: '2030-01-02T03:00:00Z' },
    ] };
    const saved = await change('save_draft', { expectedRevision: 0, draft });
    const { versionId } = await change('publish_draft', { expectedRevision: saved.revision });
    const [{ token }] = await rows("select token from pa24.review_token where version_id=$1 and action='approve'", [versionId]);
    const { workspaceId } = await rpc('ontology.catalog');
    const badPhoto = { messageId: 'old-photo', messageType: 'image', imageKey: 'invalid', imageData: Buffer.from('invalid').toString('base64') };
    const cardAction = { value: { pa24: 'review', token } };
    if (pilot) {
      // Keep the original, non-pilot envelope. An unsupported button lets us
      // inspect its stored identity, then simulate a crash with the real action.
      const tenantKey = legacy ? '' : 'test-tenant';
      await inject({ ...badPhoto, appId: legacy ? '' : appId, tenantKey, eventId: badPhoto.messageId });
      await until(async () => (await rows("select status from pa24.inbox where event_id='old-photo'"))[0]?.status === 'rejected');
      const [page] = await rows("select quality from pa24.note_page where message_id='old-photo' and status='rejected'");
      expect(page.quality).toContain('无法识别');
      await inject({ kind: 'card', eventId: legacy ? 'unbound-click' : '', tenantKey: legacy ? 'foreign' : tenantKey,
        messageId: 'interrupted-review', cardAction: { value: {} } });
      const stored = await until(async () => (await rows("select event_id, payload from pa24.inbox where kind='card' and status='rejected'"))[0]);
      const previous = host.root;
      await host.stop({ keepRoot: true });
      await db.query("update pa24.inbox set status='processing', payload=$1, error=null, processed_at=null where event_id=$2",
        [JSON.stringify({ ...stored.payload, cardAction }), stored.event_id]);
      if (!legacy) {
        // Page and notification were committed before the final inbox update.
        await db.query("update pa24.inbox set status='processing', error=null, processed_at=null where event_id='old-photo'");
      } else {
        // Crash between storing a pre-upgrade callback and processing it.
        const interrupted = async (eventId, kind, status, fields) => {
          const payload = { eventId, kind, senderOpenId: owner, appId: '', tenantKey: '', ...fields };
          await db.query('insert into pa24.inbox (event_id, source, kind, payload, status) values ($1, $2, $3, $4, $5)',
            [eventId, 'feishu', kind, JSON.stringify(payload), status]);
        };
        await interrupted('queued-card', 'card', 'processing', { cardAction, messageId: 'review-card' });
        await interrupted('queued-photo', 'message', 'received', { chatType: 'p2p', messageId: 'queued-photo', messageType: 'image', imageKey: 'queued' });
      }
      env.PA24_ROUTER_WORKSPACES = workspaceId;
      host = await bootHost({ env, root: previous });
      workspaceBinding = await ready();
      const restored = async id => until(async () => (await rows("select status, error from pa24.inbox where event_id=$1 and status in ('rejected','delivered')", [id]))[0]);
      expect(await restored(stored.event_id)).toMatchObject({ status: 'rejected', error: expect.stringContaining(legacy ? '租户' : '不符') });
      if (!legacy) {
        expect(stored.payload.eventId).toBe('');
        expect(await restored('old-photo')).toEqual({ status: 'rejected', error: page.quality });
      }
      expect(await rows("select id from pa24.outbox where dedup_key='noteinfo:old-photo'")).toHaveLength(1);
    }
    const receive = await sdkReceiver(inject);
    const click = (eventId, identity = {}) => receive({
      event_id: eventId, app_id: appId, tenant_key: 'test-tenant', event_type: 'card.action.trigger', ...identity,
    }, { operator: { open_id: owner }, context: { open_message_id: 'review-card' }, action: cardAction });
    if (legacy) {
      const queued = await until(async () => {
        const records = await rows("select status, error from pa24.inbox where event_id in ('queued-card','queued-photo')");
        return records.length === 2 && records.every(row => !['received', 'processing'].includes(row.status)) && records;
      });
      for (const row of queued) expect(row).toMatchObject({ status: 'rejected', error: expect.stringContaining('应用') });
      // The old transport left only an unknown tenant. A click cannot establish its own authority.
      await click('unconfirmed', { tenant_key: 'foreign' });
      expect(await rows("select status from pa24.inbox where event_id='unconfirmed'")).toEqual([{ status: 'rejected' }]);
      expect(await rows('select tenant_key from pa24.binding')).toEqual([{ tenant_key: 'unknown' }]);
      expect(await rows('select id from pa24.review_decision')).toHaveLength(0);
      await inject({ text: '/24pa', tenantKey: 'test-tenant' });
      await inject({ ...badPhoto, eventId: 'photo-retry', tenantKey: 'test-tenant' });
      expect(await rows("select event_id from pa24.inbox where event_id='photo-retry'")).toHaveLength(0);
      expect(await rows("select id from pa24.note_page where message_id='old-photo'")).toHaveLength(1);
    }
    if (pilot) {
      for (const id of [undefined, undefined, '   ']) await click(id);
      expect(await rows("select status from pa24.inbox where kind='card' and error like '%事件号%'")).toEqual([{ status: 'rejected' }]);
      for (const messageType of ['image', 'file']) {
        const id = crypto.randomUUID();
        await inject({ eventId: id, messageType, appId: '', tenantKey: 'test-tenant' });
        expect(await rows('select status from pa24.inbox where event_id=$1', [id])).toEqual([{ status: 'rejected' }]);
      }
      for (const identity of invalidFeishuIdentities) {
        const id = crypto.randomUUID();
        await click(id, identity);
        expect(await rows('select status from pa24.inbox where event_id=$1', [id])).toEqual([{ status: 'rejected' }]);
      }
      expect(await rows('select id from pa24.review_decision')).toHaveLength(0);
    }
    await click('review-click');
    const decision = await until(async () => (await rows("select id from pa24.review_decision where version_id=$1 and doc_sync_status='synced'", [versionId]))[0]);
    await click('review-click');
    expect(await rows("select event_id from pa24.inbox where kind='card' and status <> 'rejected'")).toEqual([{ event_id: 'review-click' }]);
    expect(await rows('select id from pa24.review_decision')).toEqual([{ id: decision.id }]);
    expect(await rows('select id from pa24.trigger_event')).toHaveLength(0);
    const ref = { workspaceId, kind: 'noteVersion', id: versionId };
    const refs = (await read(ref)).relations.filter(row => row.purpose === 'hasCandidate').map(row => row.target);
    for (const target of refs) {
      const pending = await read(target);
      if (pending.facts.needsTargetCheck) await change('check_target', { versionId, candidateId: target.id });
    }
    await expect(change('adopt_actions', { versionId, candidateIds: refs.map(target => target.id) })).rejects.toThrow('单独确认');
    const beforeRead = (await journal('calls')).length;
    const version = await read(ref);
    expect(version.facts).toMatchObject({ approved: true, current: true, scope: 'bodyAndCandidates', transcript: draft.transcript });
    const review = await read(version.relations.find(row => row.purpose === 'reviewedBy').target);
    expect(review.ref.id).toBe(decision.id);
    expect(review.facts).toMatchObject({ decision: 'approve', ownerReviewed: true, decidedAt: expect.any(String) });
    const [task, calendar] = await Promise.all(version.relations.filter(row => row.purpose === 'hasCandidate').map(row => read(row.target)));
    expect(task.facts).toMatchObject({ parameters: { summary: '准备报告' }, authorized: false });
    expect(task.missing.join('')).toContain('行动授权');
    expect(JSON.stringify([version, review, task])).not.toContain(token);
    expect((await journal('calls')).length).toBe(beforeRead);
    const authorize = item => ({ requestId: crypto.randomUUID(), authorization: { confirmed: true, noteId, versionId, candidateId: item.ref.id,
      parametersFingerprint: item.facts.parametersFingerprint, instruction: '主人单独授权按所列参数执行所选候选行动' } });
    const consent = authorize(task);
    await expect(execute(task.ref, {})).rejects.toThrow('行动授权');
    await expect(execute(task.ref, { instruction: draft.transcript, reviewDecision: review.ref })).rejects.toThrow('授权');
    await expect(execute(calendar.ref, consent)).rejects.toThrow('行动授权');
    await expect(execute({ ...task.ref, workspaceId: 'foreign' }, consent)).rejects.toThrow();
    expect(await rows('select operation_id from pa24.note_action_link')).toHaveLength(0);
    expect(await rows("select id from pa24.action_operation where id like 'note.action:%'")).toHaveLength(0);
    expect((await journal('calls')).length).toBe(beforeRead);
    const deniedWrites = await writes();
    expect(deniedWrites).toBe(0);

    expect(task.facts).toMatchObject({ executable: true, target: { platform: 'feishu', resource: 'tasks' } });
    // A primary calendar may resolve to a different actual resource even
    // without changing its displayed alias. The old preview cannot follow it.
    await writeFile(state, JSON.stringify({ appId, ownerOpenId: owner, primaryCalendarId: 'replacement-calendar' }));
    await expect(execute(calendar.ref, authorize(calendar))).rejects.toThrow(/办理位置|来源/);
    await writeFile(state, JSON.stringify({ appId, ownerOpenId: owner }));
    await change('check_target', { versionId, candidateId: calendar.ref.id });
    await expect(execute(task.ref, { ...consent, authorization: { ...consent.authorization,
      parametersFingerprint: calendar.facts.parametersFingerprint } })).rejects.toThrow('行动授权');
    expect(await rows('select operation_id from pa24.note_action_link')).toHaveLength(0);
    expect(await writes()).toBe(0);
    const [success, replay] = await Promise.all([execute(task.ref, consent), execute(task.ref, authorize(task))]);
    expect(replay.operationId).toBe(success.operationId);
    expect(success.nativeId).toBeTruthy();
    expect(success).toMatchObject({ status: 'succeeded', workId: expect.any(String), runId: expect.any(String), operationId: expect.any(String) });
    expect((await execute(task.ref, consent)).operationId).toBe(success.operationId);
    expect(await execute(task.ref, authorize(task))).toMatchObject({ reused: true, operationId: success.operationId });
    const authorized = await read(task.ref);
    const grant = await read(authorized.relations.find(row => row.purpose === 'authorizationRecord').target);
    expect(grant.facts).toMatchObject({ complete: true, parametersFingerprint: task.facts.parametersFingerprint });
    expect(grant.relations.find(row => row.purpose === 'operation').target.id).toBe(success.operationId);
    expect(JSON.stringify([grant, authorized, success])).not.toMatch(/_externalResult|sourceSessionId|主人单独授权|authorization_record/);
    const local = await host.api('materials', { workspaceBinding, kind: 'detail', noteId });
    expect(local.candidates[0].facts.receipt).toMatchObject({ operationId: success.operationId, nativeId: success.nativeId });
    expect(JSON.stringify(local)).not.toContain(token);
    expect(JSON.stringify(local)).not.toMatch(/doc_snapshot|_externalResult|sourceSessionId|主人单独授权|authorization_record|storage_path/);
    const savedOperation = (await rows('select params from pa24.action_operation where id=$1', [success.operationId]))[0];
    const tampered = structuredClone(savedOperation.params);
    tampered.request.summary = '与本人确认不符';
    await rows('update pa24.action_operation set params=$1 where id=$2', [JSON.stringify(tampered), success.operationId]);
    expect((await read(task.ref)).facts.receipt.nativeId).toBeUndefined();
    await expect(execute(task.ref, consent)).rejects.toThrow(/成功回执|原请求状态|没有成功回执/);
    await rows('update pa24.action_operation set params=$1 where id=$2', [JSON.stringify(savedOperation.params), success.operationId]);
    const afterReplay = await writes();
    expect(afterReplay).toBe(1);
    expect((await rows('select id from pa24.task')).length).toBe(1);

    await writeFile(state, JSON.stringify({ appId, ownerOpenId: owner, loseNext: { command: 'calendar.events.create' } }));
    await expect(execute(calendar.ref, authorize(calendar))).rejects.toThrow('结果未知');
    await expect(execute(calendar.ref, authorize(calendar))).rejects.toThrow('结果未知');
    expect((await rows("select id from pa24.action_operation where id like 'note.action:%' and status='unknown'")).length).toBe(1);
    expect(await writes()).toBe(2);

    const hostRoot = host.root;
    await host.stop({ keepRoot: true });
    host = await bootHost({ env, root: hostRoot });
    workspaceBinding = await ready();
    expect((await read(grant.ref)).facts.complete).toBe(true);
    const original = (await journal('docs')).at(-1);
    await writeFile(state + '.docs.jsonl', '');
    await expect(execute(task.ref, consent)).rejects.toThrow('远端内容版本');
    await appendFile(state + '.docs.jsonl', JSON.stringify({ ...original, revision: original.revision + 1,
      content: original.content.replace('会后请准备报告', '内容已修订') }) + '\n');
    await expect(execute(task.ref, consent)).rejects.toThrow('远端内容版本');
    const current = await host.api('materials', { kind: 'detail', workspaceBinding, noteId });
    const edit = await change('save_draft', { expectedRevision: saved.revision, draft: { ...current.material.draft, transcript: '新版本另行核对' } });
    const next = await change('publish_draft', { expectedRevision: edit.revision });
    const replacement = await read({ ...ref, id: next.versionId });
    expect(replacement.facts).toMatchObject({ current: true, approved: false, transcript: '新版本另行核对' });
    const newTask = await read(replacement.relations.find(row => row.target.id === task.ref.id).target);
    expect(newTask.facts.authorized).toBe(false);
    expect((await read(review.ref)).facts).toMatchObject({ current: false, approved: true });
    await expect(read({ ...review.ref, versionId: next.versionId, version: 2 })).rejects.toThrow('凭证');
    await expect(execute(newTask.ref, consent)).rejects.toThrow('行动授权');
    await expect(execute(task.ref, consent)).rejects.toThrow('审核凭证');
    const calendarWritesWithLostReceipt = await writes() - afterReplay;
    expect(calendarWritesWithLostReceipt).toBe(1);
    console.log('手写审核与候选行动（合成材料、隔离飞书）', JSON.stringify({ noteId, versionId, decisionId: decision.id,
      candidateId: task.ref.id, deniedWrites, success, afterReplay, calendarWritesWithLostReceipt, nextVersionId: next.versionId }));
  } finally {
    await db?.close();
    await host?.stop();
    await rm(root, { recursive: true, force: true });
  }
}, 600000);

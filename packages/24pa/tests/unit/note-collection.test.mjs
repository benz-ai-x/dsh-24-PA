import { beforeEach, afterEach, expect, it } from 'vitest';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { InboxLifecycle } from '../../lib/inbox-lifecycle.js';
import { HandwritingPipeline } from '../../lib/handwriting-pipeline.js';

let root, db, repos, pipeline, downloads, failAck, failInbox, bytes;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-collection-'));
  db = new SqliteDb(join(root, 'ledger.db')); await db.migrate(); repos = createRepos(db);
  bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  downloads = 0; failAck = false; failInbox = false;
  const mark = repos.inbox.mark.bind(repos.inbox);
  repos.inbox.mark = async (...args) => { if (failInbox) throw new Error('inbox disk failure'); return mark(...args); };
  const ownerNotification = async (dedupKey, text) => {
    if (failAck) throw new Error('ack disk failure');
    return { dedupKey, channel: 'feishu', target: 'owner', kind: 'text', content: { text } };
  };
  pipeline = new HandwritingPipeline({
    dbRef: () => db, ownerNotification,
    repos: () => repos, config: () => ({ mode: 'feishu' }), workspace: () => ({ statePath: root }),
    transport: () => ({ downloadImage: async () => { downloads++; return bytes; } }),
    notifyOwner: async (...args) => repos.outbox.enqueue(await ownerNotification(...args)),
    usage: { notePagesInput: 0 }, roleFor: () => 'local-robot',
  });
});
afterEach(async () => { await db.close(); await rm(root, { recursive: true, force: true }); });
const event = id => ({ eventId: 'event-' + id, messageId: id, imageKey: 'image-' + id, messageType: 'image' });

it.each(['collected', 'awaiting_review', 'approved', 'returned', 'needs_rereview'])('批次 %s 不因回复旧 ack 重新打开', async status => {
  await pipeline.collectNotePage('inbox', event('original'), null);
  const note = (await repos.notes.listNotes())[0];
  await repos.notes.updateNote(note.id, { status });
  await pipeline.collectNotePage('next', event('additional'), note.id);
  expect(await repos.notes.pagesOf(note.id)).toHaveLength(1);
  expect(downloads).toBe(1); expect((await repos.notes.getNote(note.id)).status).toBe(status);
});

it.each(['ack', 'inbox'])('原稿提交后 %s 失败报告已保存，重试只恢复回执', async fault => {
  // Model a ledger from before atomic receipt writes. Only the page survived.
  await pipeline.collectNotePage('first', event('original'), null);
  await db.query('delete from pa24.outbox');
  failAck = fault === 'ack'; failInbox = fault === 'inbox';
  await expect(pipeline.collectNotePage('first', event('original'), null)).rejects.toThrow(/原稿已保存.*重试只补回执/);
  expect(await repos.notes.listNotes()).toHaveLength(1);
  failAck = false; failInbox = false;
  await Promise.all(Array.from({ length: 6 }, () => pipeline.collectNotePage('retry', event('original'), null)));
  expect(await repos.notes.listNotes()).toHaveLength(1); expect(downloads).toBe(1);
  expect((await repos.outbox.recent(20)).filter(row => row.dedup_key.startsWith('noteack:'))).toHaveLength(1);
});

it.each(['ack', 'inbox'])('缺页已登记后 %s 中断，原消息只补一次缺页回执，新消息仍可补页', async fault => {
  const photo = event('original'), png = bytes;
  bytes = Buffer.from('not an image');
  await repos.inbox.insert({ eventId: photo.eventId, source: 'feishu', kind: 'message', payload: photo });
  const collect = () => pipeline.collectNotePage(photo.eventId, photo, null);
  await collect();
  await db.query('delete from pa24.outbox');
  await db.query("update pa24.inbox set status='processing', error=null, processed_at=null where event_id=$1", [photo.eventId]);
  failAck = fault === 'ack'; failInbox = fault === 'inbox';
  await expect(collect()).rejects.toThrow(/disk failure/);
  const [note] = await repos.notes.listNotes();
  expect(await repos.notes.pagesOf(note.id)).toMatchObject([{ status: 'rejected', message_id: photo.messageId }]);
  failAck = false; failInbox = false; bytes = png;
  await Promise.all([collect(), collect()]);
  expect(downloads).toBe(1);
  expect(await repos.notes.listNotes()).toHaveLength(1);
  expect(await repos.outbox.recent(20)).toMatchObject([{ dedup_key: 'noteinfo:' + photo.eventId, content: {
    text: `笔记 ${note.id} 第 1 页不是可识别的图片（需 JPEG/PNG/WebP 原图或图片文件），已记录为缺页；请重发该页。`,
  } }]);
  expect(await repos.inbox.get(photo.eventId)).toMatchObject({ status: 'rejected', error: '无法识别的图片格式（需 JPEG/PNG/WebP）' });
  await pipeline.collectNotePage('replacement', { ...event('new'), imageKey: photo.imageKey }, note.id);
  expect(downloads).toBe(2);
  expect(await repos.notes.pagesOf(note.id)).toMatchObject([{ status: 'rejected' }, { status: 'saved', message_id: 'new' }]);
});

it.each(['saved', 'rejected', 'duplicate'])('真实收件调度中断，%s 页与通知要么同时提交，要么一起恢复', async outcome => {
  const photo = { ...event('inbound'), senderOpenId: 'owner', appId: 'app', tenantKey: 'tenant' };
  let parent = null;
  if (outcome === 'duplicate') {
    await pipeline.collectNotePage('earlier', event('earlier'), null);
    parent = (await repos.notes.listNotes())[0].id;
  }
  if (outcome === 'rejected') bytes = Buffer.from('bad image');
  const deliver = payload => repos.inbox.insert({ eventId: payload.eventId, source: 'feishu', kind: 'message', payload });
  await deliver(photo);
  const enqueue = repos.outbox.enqueue.bind(repos.outbox);
  let interrupted = false;
  repos.outbox.enqueue = async input => {
    const receipt = await enqueue(input);
    if (outcome !== 'duplicate' && !interrupted) {
      interrupted = true;
      throw new Error('outbox transaction interrupted');
    }
    return receipt;
  };
  failInbox = outcome === 'duplicate';
  await dispatch(parent);
  failInbox = false;
  expect((await repos.inbox.get(photo.eventId)).status).toBe('processing');
  expect(await repos.notes.listNotes()).toHaveLength(parent ? 1 : 0);
  expect(await repos.outbox.recent(20)).toHaveLength(parent ? 1 : 0);
  await InboxLifecycle.recover(repos.inbox, async () => false, async () => {});
  await dispatch(parent);
  expect(await deliver({ ...photo, eventId: 'redelivered' })).toMatchObject({ inserted: false });
  expect((await repos.inbox.get(photo.eventId)).status).toBe(outcome === 'saved' ? 'delivered' : outcome);
  const notes = await repos.notes.listNotes();
  expect(notes).toHaveLength(1);
  expect(await repos.notes.pagesOf(notes[0].id)).toHaveLength(1);
  expect(await repos.outbox.recent(20)).toHaveLength(parent ? 2 : 1);
});

async function dispatch(parent) {
  const lifecycle = new InboxLifecycle({ repo: () => repos.inbox, available: () => true,
    process: async row => {
      const reply = row.payload.parentMessageId;
      const target = reply ? (await repos.messageRoutes.lookup(reply)).note_id : parent;
      return pipeline.collectNotePage(row.event_id, row.payload, target);
    } });
  lifecycle.dispatch();
  await lifecycle.draining;
  await lifecycle.stop();
}

it('新原稿连续两次回滚后，重启只保留一份有账本引用的文件', async () => {
  const photo = event('cover');
  await repos.inbox.insert({ eventId: photo.eventId, source: 'feishu', kind: 'message', payload: photo });
  const originals = join(root, '.24pa', 'originals');
  const originalFiles = async () => (await readdir(originals, { recursive: true }))
    .filter(name => name.endsWith('.png')).map(name => join(originals, name));
  failInbox = true;
  for (let attempt = 0; attempt < 2; attempt++) {
    await dispatch(null);
    expect((await repos.inbox.get(photo.eventId)).status).toBe('processing');
    expect(await repos.notes.listNotes()).toHaveLength(0);
    expect(await originalFiles()).toHaveLength(0);
    await InboxLifecycle.recover(repos.inbox, async () => false, async () => {});
  }
  failInbox = false;
  await dispatch(null);
  const [note] = await repos.notes.listNotes();
  const [page] = await repos.notes.pagesOf(note.id);
  expect(await originalFiles()).toEqual([page.storage_path]);
  expect(note.id).toBe('N-1');
});

it('事务已经提交但确认丢失时，保留有账本引用的原稿', async () => {
  const photo = event('lost-result');
  await repos.inbox.insert({ eventId: photo.eventId, source: 'feishu', kind: 'message', payload: photo });
  const commit = db.withTransaction.bind(db);
  let lost = false;
  db.withTransaction = async work => {
    const result = await commit(work);
    // A nested savepoint can already see the page before the receipt settles.
    if ((await repos.inbox.get(photo.eventId)).status === 'delivered') {
      db.withTransaction = commit;
      lost = true;
      throw new Error('commit acknowledgement lost');
    }
    return result;
  };
  await dispatch(null);
  expect(lost).toBe(true);
  expect((await repos.inbox.get(photo.eventId)).status).toBe('delivered');
  const page = await repos.notes.savedPageForMessage(photo.messageId);
  expect(await readFile(page.storage_path)).toEqual(bytes);
  expect(await repos.outbox.recent(20)).toHaveLength(1);
});

it('同批前一页未完成时，后页不能抢先入账或结束批次，重启后按收件顺序追加', async () => {
  await pipeline.collectNotePage('cover', event('cover'), null);
  const [{ id }] = await repos.notes.listNotes();
  const finish = () => pipeline.notesTool({ action: 'finish', noteId: id }, {});
  for (const suffix of ['b', 'a']) {
    const parentMessageId = 'ack-' + suffix;
    await repos.messageRoutes.record(parentMessageId, { kind: 'note', noteId: id });
    const payload = { ...event(suffix), parentMessageId };
    await repos.inbox.insert({ eventId: payload.eventId, source: 'feishu', kind: 'message', payload });
  }
  const separate = event('unrelated');
  await repos.inbox.insert({ eventId: separate.eventId, source: 'feishu', kind: 'message', payload: separate });
  const download = pipeline.deps.transport().downloadImage;
  pipeline.deps.transport = () => ({ downloadImage: async messageId => Buffer.concat([await download(), Buffer.from(messageId)]) });
  const enqueue = repos.outbox.enqueue.bind(repos.outbox);
  repos.outbox.enqueue = async input => {
    repos.outbox.enqueue = enqueue;
    throw new Error('first receipt failed');
  };
  await dispatch(null);
  expect((await repos.notes.pagesOf(id)).map(p => p.message_id)).toEqual(['cover']);
  expect((await repos.inbox.get(separate.eventId)).status).toBe('delivered');
  expect((await repos.inbox.get(event('a').eventId)).status).toBe('processing');
  await expect(finish()).rejects.toThrow(/待处理|待核对/);
  await InboxLifecycle.recover(repos.inbox, async () => false, async () => {});
  await dispatch(null);
  expect((await repos.notes.pagesOf(id)).map(p => p.message_id)).toEqual(['cover', 'b', 'a']);
  expect(await finish()).toMatchObject({ status: 'collected', pages: 3 });
});

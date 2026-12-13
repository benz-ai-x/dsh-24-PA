import { beforeEach, afterEach, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { HandwritingPipeline } from '../../lib/handwriting-pipeline.js';

let root, db, repos, pipeline, downloads, failAck, failInbox, bytes;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-collection-'));
  db = new SqliteDb(join(root, 'ledger.db')); await db.migrate(); repos = createRepos(db);
  bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  downloads = 0; failAck = false; failInbox = false;
  const mark = repos.inbox.mark.bind(repos.inbox);
  repos.inbox.mark = async (...args) => { if (failInbox) throw new Error('inbox disk failure'); return mark(...args); };
  pipeline = new HandwritingPipeline({
    repos: () => repos, config: () => ({ mode: 'feishu' }), workspace: () => ({ statePath: root }),
    transport: () => ({ downloadImage: async () => { downloads++; return bytes; } }),
    notifyOwner: async (dedupKey, text) => { if (failAck) throw new Error('ack disk failure'); return repos.outbox.enqueue({ dedupKey, channel: 'feishu', target: 'owner', kind: 'text', content: { text } }); },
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
  failAck = fault === 'ack'; failInbox = fault === 'inbox';
  const collect = () => pipeline.collectNotePage(photo.eventId, photo, null);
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

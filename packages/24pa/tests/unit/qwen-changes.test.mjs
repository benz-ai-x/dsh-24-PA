import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SqliteDb } from '../../lib/sqlite.js';
import { createRepos } from '../../lib/repo.js';
import { qwenAccess, qwenReadEvidence, qwenReadObservation } from '../../lib/qwen-read-evidence.js';

const transcript = 'mcp__qwennote__get_minutes_transcription', summary = 'mcp__qwennote__get_minutes_ai_summary';
const replace = 'mcp__qwennote__replace_minutes_text', speaker = 'mcp__qwennote__replace_speaker';
const update = 'mcp__qwennote__update_minutes_summary', title = 'mcp__qwennote__update_minutes_title';
const names = [transcript, summary, replace, speaker, update, title];
const tools = names.map(name => ({ name, parameters: { type: 'object', properties: { minutesId: { type: 'string' } }, required: ['minutesId'] } }));
const access = qwenAccess(tools, names, ['mcp__qwennote__*'], 'local');
let db, notes, clock, root;
async function open() {
  db = new SqliteDb(join(root, 'ledger.db'));
  await db.migrate();
  notes = createRepos(db).notes;
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-listening-'));
  clock = Date.parse('2026-12-13T02:00:00Z');
  await open();
});
afterEach(async () => { await db.close(); await rm(root, { recursive: true, force: true }); });

function operation(name, { minutesId = 'm1', accountId = 'a', text = '会后核对进度', error, args, scope = access } = {}) {
  const time = clock += 10, callId = 'call-' + time, step = { turn: 1, step: 1 };
  const params = args ?? ([transcript, summary].includes(name) ? { minutesId } : { minutesId, text: '替换后的内容' });
  const payload = { accountId, minutesId, [name === summary ? 'summary' : 'transcription']: text };
  const call = { type: 'tool/call', seq: 2, time, data: { ...step, callId, name, arguments: JSON.stringify(params) } };
  const result = { type: 'tool/result', seq: 3, sourceEventSeqs: [2], time: time + 1, data: { ...step, error, message: {
    role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId, isError: !!error, content: [{ type: 'text', text: JSON.stringify(payload) }],
  } } };
  const session = { id: 'local-session', ownEvents: () => [call, result] };
  const observe = pending => qwenReadObservation(pending ? { ...session, ownEvents: () => [call] } : session, callId, scope);
  return { call, result, observe, record: pending => notes.recordReadEvidence(observe(pending)),
    evidence: () => qwenReadEvidence(session, callId, scope) };
}
async function read(name, options) {
  const op = operation(name, options); await op.record();
  const data = op.evidence();
  return { ...data, kind: 'qwennote', sourceFingerprint: data.configuration, reference: data.recordingId,
    digest: data.bodyDigest, originalText: data.content };
}
const allowed = source => notes.qwenSourceAllowed(source, access);

it.each([replace, speaker])('%s 只使该听记的两类正文失效，写回执和其他账号均不能恢复旧正文', async name => {
  const other = await read(transcript, { minutesId: 'm2' }), original = await read(transcript), minutes = await read(summary);
  expect(await allowed(original)).toBe(true);
  expect(operation(title).observe()).toBeNull();
  const edit = operation(name);
  expect(() => edit.evidence()).toThrow('读取回执');
  await edit.record(true);
  expect(await allowed(original)).toBe(false);
  expect(await allowed(minutes)).toBe(false);
  expect(await allowed(other)).toBe(true);
  const overlapping = await read(transcript);
  expect(await allowed(overlapping)).toBe(false);
  edit.result.time = ++clock + 1;
  await edit.record();
  await db.close();
  await open();
  expect(await notes.latestReadEvidence(access)).toMatchObject({ tool_name: transcript, state: 'unverified' });
  expect(await allowed(original)).toBe(false);
  await read(summary);
  expect(await allowed(minutes)).toBe(true);
  expect(await allowed(original)).toBe(false);
  await read(transcript, { accountId: 'b' });
  expect(await allowed(original)).toBe(false);
  const changed = await read(transcript, { text: '新正文' });
  expect(await allowed(changed)).toBe(true);
  expect(await allowed(original)).toBe(false);
  await read(transcript);
  expect(await allowed(original)).toBe(true);
});

it('单改纪要不影响转写。写入内容、跨工具或临时切换配置均不能恢复纪要', async () => {
  const original = await read(transcript), minutes = await read(summary);
  const other = qwenAccess(tools, names, ['mcp__qwennote__*'], 'other-profile');
  await operation(update, { scope: other }).record();
  expect(await notes.latestReadEvidence(other)).toBeNull();
  expect(await notes.latestReadEvidence(access)).toMatchObject({ tool_name: summary, state: 'unverified' });
  expect(await allowed(original)).toBe(true);
  expect(await allowed(minutes)).toBe(false);
  await read(summary, { scope: other });
  expect(await allowed(minutes)).toBe(false);
  await read(summary);
  expect(await allowed(minutes)).toBe(true);
});

it('派发前中止保留原证据，派发后失败、未确认和未知结果须重读，回放旧回执无效', async () => {
  const old = operation(transcript); await old.record();
  const original = await read(transcript);
  const skipped = operation(replace, { error: { name: 'AbortError', code: 'ABORTED_BEFORE_DISPATCH' } });
  await skipped.record(true);
  expect(await allowed(original)).toBe(false);
  await skipped.record();
  expect(await allowed(original)).toBe(true);
  for (const error of [{ code: 'TOOL_OUTCOME_UNKNOWN' }, { code: 'MCP_TOOL_ERROR' }, { code: 'ABORTED_BEFORE_DISPATCH', name: 'Invalid' }]) {
    await operation(replace, { error }).record();
    await old.record();
    expect(await allowed(original)).toBe(false);
    await read(transcript);
    expect(await allowed(original)).toBe(true);
  }
});

it('写调用不能用返回内容选择目标，无法判定编号时保守地要求重读', async () => {
  const original = await read(transcript);
  await operation(replace, { minutesId: 'm2', args: { minutesId: 'm1', text: '新正文' } }).record();
  expect(await allowed(original)).toBe(false);
  await read(transcript);
  await operation(replace, { args: { id: 'm2' } }).record();
  expect(await allowed(original)).toBe(false);
  await read(transcript);
  expect(await allowed(original)).toBe(true);
});

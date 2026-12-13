// Real Loader, local Session and SQLite. The photo and note are synthetic,
// The model follows an explicit script and platform calls go to the CLI fixture.
import { randomUUID } from 'node:crypto';
import { startMockLlm } from '../helpers/mock-llm.mjs';
import { expect, it } from 'vitest';
import { appendFile, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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

it('本人按项目核对已审核讨论、纠正同名人，跨重启保留修订，撤权后不再显示原文', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pa24-project-discussion-'));
  const workspace = join(root, 'workspace'), bin = join(root, 'bin'), state = join(root, 'lark.json');
  let host, db, llm;
  try {
    await mkdir(workspace);
    await mkdir(bin);
    const config = { ...DEFAULT_CONFIG, storage: 'sqlite', mode: 'feishu', ownerOpenId: owner, folderToken: 'folder',
      tasklistId: 'tasks', calendarId: 'project-cal', appIdEnv: 'PA24_TEST_APP', appSecretEnv: 'PA24_TEST_SECRET' };
    await writeFile(join(workspace, 'AGENTS.md'), '# 24私助隔离验收\n\n```json\n' + JSON.stringify(config) + '\n```\n');
    await writeFile(state, JSON.stringify({ appId, ownerOpenId: owner }));
    await writeFile(join(bin, 'lark-cli'), `#!${process.execPath}\nawait import(${JSON.stringify(resolve('tests/helpers/stub-lark-cli.mjs'))});\n`);
    await chmod(join(bin, 'lark-cli'), 0o755);
    const env = { PA24_WORKSPACE: workspace, PA24_TRANSPORT: 'fake', PA24_TEST_APP: appId, PA24_TEST_SECRET: 'test-secret',
      PA24_LARK_STUB_STATE: state, PATH: bin + ':' + process.env.PATH };
    const scriptPath = join(root, 'script.json');
    await writeFile(scriptPath, '{}');
    llm = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json') });
    Object.assign(env, { DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url });
    let workspaceBinding, sessionId;
    const launch = async prior => {
      host = await bootHost({ env, root: prior });
      const snapshot = await host.waitUntil(s => s.workspaceBinding && s.workspace?.localSessionId && s.transport?.connected);
      sessionId = snapshot.workspace.localSessionId;
      workspaceBinding = snapshot.workspaceBinding;
    };
    await launch();
    db = new SqliteDb(join(workspace, 'data', 'pa24.db'));
    const rows = async (query, values = []) => (await db.query(query, values)).rows;
    const rpc = (type, input = {}) => host.api('action', { type, workspaceBinding, ...input });
    const inject = input => rpc('test.inject', { event: { appId, senderOpenId: owner, chatType: 'p2p', eventId: crypto.randomUUID(), ...input } });
    const start = new Date(Date.now() - 3600_000), end = new Date(Date.now() - 60_000);
    await writeFile(state + '.events.jsonl', JSON.stringify({ event_id: 'brief_0', calendar_id: 'project-cal', status: 'active',
      summary: '展陈讨论', start: start.toISOString(), end: end.toISOString(), url: 'https://calendar.example/event' }) + '\n');
    await rpc('calendar.verify', { from: new Date(+start - 1000).toISOString(), to: new Date().toISOString() });
    const [calendar] = await rows("select object_id, source_id from pa24.source_membership where locator->>'eventId'='brief_0' and active=true");
    expect(calendar).toBeTruthy();
    // Two distinct existing projects. Creation and redelivery have their own F03 fixture.
    for (const [id, goal] of [['p-one', '展陈'], ['p-two', '培训']]) {
      await db.query('insert into pa24.project (id, name, goal) values ($1, $2, $3)', [id, '星桥', goal]);
    }
    await inject({ messageId: 'phase2-photo', messageType: 'image', imageKey: 'phase2-image', imageData: image });
    const noteId = await until(async () => (await rows("select note_id from pa24.note_page where status='saved'"))[0]?.note_id);
    const change = (action, args) => rpc('material.change', { action, noteId, requestId: crypto.randomUUID(), instruction: '主人明确保存或发布指定的审核内容', ...args });
    const transcript = '展陈的阿禾说我来交样稿。培训的阿禾说我来核预算。';
    const saved = await change('save_draft', { expectedRevision: 0, draft: { transcript, summary: '星桥会议记录', candidates: [
      { summary: '准备样稿', sourceQuote: '我来交样稿' },
    ] } });
    await change('link_meeting', { expectedRevision: saved.revision, objectId: calendar.object_id, sourceId: calendar.source_id, confirmed: true });
    const detail = await host.api('materials', { workspaceBinding, noteId, kind: 'detail' });
    const { versionId } = await change('publish_draft', { expectedRevision: detail.material.revision });
    const [{ token }] = await rows("select token from pa24.review_token where version_id=$1 and action='approve'", [versionId]);
    await inject({ kind: 'card', cardAction: { value: { pa24: 'review', token } } });
    await until(async () => (await rows("select id from pa24.review_decision where version_id=$1 and doc_sync_status='synced'", [versionId]))[0]);
    async function prompt(text, script) {
      await writeFile(scriptPath, JSON.stringify({ mode: 'dispatch', ...script }));
      await host.remote('session/prompt', { request: { requestId: randomUUID(), sessionId, mode: 'queue', content: [{ type: 'text', text }], clientTimeZone: 'Asia/Shanghai' } });
    }
    const decode = value => value.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    function field(value, name) {
      const found = new RegExp('"' + name + '":"([^"]+)"').exec(value);
      expect(found, value).toBeTruthy();
      return found[1];
    }
    async function ask(text, input, name = 'pa24_workspace') {
      const before = llm.log.length, leadReply = randomUUID();
      await prompt(text, { leadTool: { name, input }, leadReply });
      const result = () => llm.log.slice(before).find(row => row.tools.includes(name) && row.step?.text === leadReply && row.toolResults.length);
      await host.waitUntil(() => result(), { timeoutMs: 30000, label: input.action });
      return decode(result().toolResults.at(-1));
    }
    const calls = () => readFile(state + '.calls.jsonl', 'utf8');
    const before = await calls();
    const matches = await ask('星桥上次和谁讨论过？', { action: 'project_find', name: '星桥' });
    expect(matches).toContain('展陈'); expect(matches).toContain('培训');
    const selected = { projectId: 'p-one', noteId };
    const read = () => ask('看展陈的讨论和待跟进约定', { action: 'project_read', projectId: selected.projectId });
    const revisions = () => ask('查这次讨论的更正记录', { action: 'project_history', ...selected });
    expect(await read()).not.toContain('阿禾');
    const document = await ask('核对这份已审核会议原文', { action: 'project_material', noteId });
    expect(document).toContain(transcript);
    const original = { action: 'project_preview', operation: 'link', ...selected, versionId, expectedRevision: 0,
      discussedAt: start.toISOString(), commitments: [{ text: '我来交样稿' }] };
    const ambiguous = await ask('参与者是阿禾', { ...original, participants: [{ text: '阿禾' }] });
    expect(ambiguous).not.toContain('projectIntentId');
    const preview = await ask('实际讨论时间是' + start.toISOString() + '，展陈的阿禾，交样稿仍需跟进。',
      { ...original, participants: [{ text: '阿禾', start: transcript.indexOf('阿禾') }] });
    const approve = (value, words) => ask(words || field(value, 'confirmationText'),
      { action: 'project_confirm', projectIntentId: field(value, 'projectIntentId') });
    await approve(preview, '好');
    expect(await rows('select * from pa24.project_discussion')).toHaveLength(0);
    expect(await approve(preview)).toContain('recorded');
    const latest = await read();
    expect(latest).toContain('交样稿'); expect(latest).toContain('brief_0');
    expect(latest).not.toContain('核预算');
    expect(await ask('培训的呢？', { action: 'project_read', projectId: 'p-two' })).not.toContain('阿禾');
    const correction = await ask('更正成培训的阿禾，其他不变', { ...original, expectedRevision: 1,
      participants: [{ text: '阿禾', start: transcript.lastIndexOf('阿禾') }] });
    expect(await approve(correction)).toContain('recorded');
    expect(await calls()).toEqual(before);
    const prior = host.root;
    await host.stop({ keepRoot: true });
    await launch(prior);
    const after = await read();
    expect(after).toContain('"start":' + transcript.lastIndexOf('阿禾'));
    expect(after).not.toContain('"start":' + transcript.indexOf('阿禾') + '}');
    const history = await revisions();
    expect(history).toContain('"revision":1'); expect(history).toContain('"revision":2');
    const decisions = await rows('select * from pa24.project_discussion');
    expect(decisions).toHaveLength(2); expect(JSON.stringify(decisions)).not.toContain('阿禾');
    const revoke = await ask('撤销这一次讨论关联', { action: 'project_preview', operation: 'revoke', ...selected, versionId, expectedRevision: 2 });
    expect(await approve(revoke)).toContain('recorded');
    expect(await read()).not.toContain('交样稿');
    const again = await ask('重新关联展陈会议与待跟进约定', { ...original, expectedRevision: 3,
      participants: [{ text: '阿禾', start: transcript.lastIndexOf('阿禾') }] });
    expect(await approve(again)).toContain('recorded');
    expect(await read()).toContain('交样稿');
    const stale = await ask('撤销之前先预览', { action: 'project_preview', operation: 'revoke', ...selected, versionId, expectedRevision: 4 });
    const registered = await host.api('sources');
    const sources = registered.config;
    sources.entries = sources.entries.filter(row => row.domain !== 'calendar');
    sources.defaults.calendar = null;
    await rpc('workspace.config-update', { expectedSourcesHash: registered.configHash, config: { sources } });
    expect(await read()).not.toContain('阿禾');
    expect(await revisions()).not.toContain('交样稿');
    expect(await approve(stale)).not.toContain('recorded');
    expect(await ask('再看原文', { action: 'project_material', noteId })).not.toContain('阿禾');
    expect(await rows('select * from pa24.project_discussion')).toHaveLength(4);
  } finally {
    await db?.close(); await host?.stop(); await llm?.close();
    await rm(root, { recursive: true, force: true });
  }
}, 150000);

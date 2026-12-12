// F11 end-to-end: executing selected actions from an approved note version,
// revision impact suggestions, and trusted note status in retrieval/overview.
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { SqliteDb } from '../../lib/sqlite.js';
import { startPgCluster } from '../helpers/pg.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';
import { bootHost } from '../helpers/host.mjs';
import { waitWorkerInput, changeWorker } from '../helpers/worker-run.mjs';

const here = dirname(fileURLToPath(import.meta.url));

const sqlite = process.env.PA24_E2E_STORAGE === 'sqlite';
let ledger, cluster, llm, host, root, workspace, stubStatePath, scriptPath, bootEnv, hostRoot, localSessionId;

const writeScript = async script => writeFile(scriptPath, JSON.stringify(script, null, 2));
const inject = (event) => host.api('action', { type: 'test.inject', event });
const ownerEvent = (eventId, extra = {}) => ({ eventId, messageId: eventId, senderOpenId: 'ou_test_owner', appId: 'cli_test_app', chatType: 'p2p', ...extra });
const waitWorkItem = async (title, label, timeoutMs = 180_000) =>
  host.waitUntil(s => (s.work ?? []).some(w => w.title === title && w.status === 'completed'), { timeoutMs, label });
const unescapeJsonish = text => text.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
const waitToolResult = async (toolName, substr, label, timeoutMs = 60_000, since = 0) => {
  for (let i = 0; i < timeoutMs / 500; i++) {
    const last = llm.log.slice(since).filter(r => r.tools.includes(toolName) && r.toolResults.length > 0).at(-1);
    if (last && unescapeJsonish(last.toolResults.join('')).includes(substr)) return unescapeJsonish(last.toolResults.join(''));
    await new Promise(r => setTimeout(r, 500));
  }
  const last = llm.log.slice(since).filter(r => r.tools.includes(toolName) && r.toolResults.length > 0).at(-1);
  throw new Error(`等待工具结果（${label}，含 "${substr}"）超时；最后工具结果：${last ? unescapeJsonish(last.toolResults.join('')).slice(0, 500) : '无'}`);
};
const waitOutbox = async (prefix, label, timeoutMs = 60_000) => {
  for (let i = 0; i < timeoutMs / 500; i++) {
    const snap = await host.api('snapshot');
    const row = (snap.outbox ?? []).find(o => o.dedup_key.startsWith(prefix) && o.status === 'sent');
    if (row) return row;
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error(`等待发送（${label}）超时`);
};
const rows = async (sql) => sqlite ? (await ledger.query(sql.replaceAll('::int', ''))).rows : JSON.parse(await cluster.query(`select coalesce(json_agg(t), '[]'::json) as v from (${sql}) t`));
const waitAck = async (eventId, timeoutMs = 30_000) => {
  for (let i = 0; i < timeoutMs / 500; i++) {
    const snap = await host.api('snapshot');
    const row = (snap.outbox ?? []).find(o => o.dedup_key.startsWith('noteack:') && o.dedup_key.endsWith(`:${eventId}`) && o.status === 'sent');
    if (row) return row;
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error(`等待回执（${eventId}）超时`);
};
let CRC_TABLE;
const crc32 = buf => {
  if (!CRC_TABLE) {
    CRC_TABLE = new Int32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC_TABLE[n] = c; }
  }
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
const png = (seed = 0) => {
  const w = 96, h = 96;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = [];
  for (let y = 0; y < h; y++) { raw.push(0); for (let x = 0; x < w; x++) raw.push((seed + x * 7) % 256, (seed + y * 11) % 120, 140); }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from(raw))), chunk('IEND', Buffer.alloc(0))]);
};
const b64 = buf => buf.toString('base64');
const baseConfig = {
  version: 1, mode: 'feishu', larkProfile: 'default', ownerOpenId: 'ou_test_owner',
  folderToken: 'fld_test', tasklistId: 'tl_test', calendarId: 'primary', timeZone: 'Asia/Shanghai',
  appIdEnv: 'PA24_FEISHU_APP_ID', appSecretEnv: 'PA24_FEISHU_APP_SECRET', pgDsnEnv: 'PA24_PG_DSN',
  maxWorkers: 3, enabledWorkers: ['memo', 'tasks', 'calendar', 'reminders', 'handwriting'],
  workerModels: { handwriting: { provider: 'deepseek-official', model: 'deepseek-flash' } },
};
const hwScript = (title, workerAction, noteId) => ({
  mode: 'dispatch',
  delegate: { worker: 'handwriting', title, instruction: title, ...(noteId ? { noteId } : {}) },
  leadReply: '已交给手写整理。',
  workerAction,
  workerReply: '已完成。',
});
const clickCard = (eventId, token) => inject(ownerEvent(eventId, { kind: 'card', cardAction: { value: { pa24: 'review', token } } }));

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-f11-'));
  if (!sqlite) cluster = await startPgCluster();
  scriptPath = join(root, 'llm-script.json');
  llm = await startMockLlm({ scriptPath, logPath: join(root, 'llm-log.json') });
  workspace = join(root, 'workspace');
  await mkdir(workspace, { recursive: true });
  const binDir = join(root, 'bin');
  await mkdir(binDir);
  stubStatePath = join(root, 'lark-stub-state.json');
  await writeFile(stubStatePath, JSON.stringify({ ownerOpenId: 'ou_test_owner' }));
  const stubSource = resolve(here, '../helpers/stub-lark-cli.mjs');
  await writeFile(join(binDir, 'lark-cli'), `#!/bin/sh\nexec ${process.execPath} ${stubSource} "$@"\n`);
  await chmod(join(binDir, 'lark-cli'), 0o755);
  await writeFile(join(workspace, 'AGENTS.md'), `# 24私助工作区\n\n\`\`\`json\n${JSON.stringify(baseConfig, null, 2)}\n\`\`\`\n`);
  bootEnv = {
    PA24_WORKSPACE: workspace, ...(!sqlite && { PA24_PG_DSN: cluster.dsn }),
    PA24_FEISHU_APP_ID: 'cli_test_app', PA24_FEISHU_APP_SECRET: 'test_secret', PA24_TRANSPORT: 'fake',
    DEEPSEEK_BASE_URL: llm.url, DEEPSEEK_API_KEY: 'test-key',
    PA24_LARK_STUB_STATE: stubStatePath, PATH: `${binDir}:${process.env.PATH}`,
  };
  host = await bootHost({ env: bootEnv });
  hostRoot = host.root;
  const snap = await host.waitUntil(
    s => (s.readiness?.items ?? []).find(i => i.id === 'postgres')?.state === 'ok' && !!s.workspace && s.transport?.connected === true,
    { label: '插件就绪' },
  );
  if (sqlite) ledger = new SqliteDb(join(workspace, 'data', 'pa24.db'));
  localSessionId = snap.workspace.localSessionId;
}, 600_000);

afterAll(async () => {
  await host?.stop();
  await ledger?.close();
  await cluster?.stop();
  await rm(root, { recursive: true, force: true }).catch(() => {});
});

describe(`F11 审核笔记的行动与综合查询（真实 Loader + 隔离 ${sqlite ? 'SQLite' : 'PG'}）`, () => {
  it('P34：批准后只执行选定行动，重复幂等；过期审核拒绝', async () => {
    await inject(ownerEvent('evt-a1', { messageType: 'image', imageKey: 'img-a1', imageData: b64(png(61)) }));
    const ack = await waitAck('evt-a1');
    const noteId = ack.dedup_key.slice('noteack:'.length).split(':')[0];
    await writeScript(hwScript(`整理 ${noteId}`, {
      action: 'note_submit', noteId,
      transcript: '行动清单：联系王工；预定会议室；买标签纸。',
      summary: '三项候选行动',
      suggestions: [], unknowns: [], relativeDates: [],
      candidates: [
        { summary: '联系王工确认方案', sourceQuote: '联系王工', due: '2026-10-09' },
        { summary: '预定下周五会议室', sourceQuote: '预定会议室' },
        '买标签纸',
      ],
    }, noteId));
    let before = llm.log.length;
    await inject(ownerEvent('evt-a2', { text: '整理这份笔记', parentMessageId: ack.message_id }));
    await waitWorkItem(`整理 ${noteId}`, '识别完成');
    await waitOutbox(`notereview:${noteId}:v1`, '审核卡');

    // 未批准时执行 → 拒绝（审核≠授权，未审更不可）
    await writeScript(hwScript('未审先执行', { action: 'note_adopt_actions', noteId, versionId: `${noteId}:v1`, indexes: [0], instruction: '本人选择第 0 项' }, noteId));
    before = llm.log.length;
    await inject(ownerEvent('evt-a3', { text: '先执行联系王工那条' }));
    const waiting = sqlite ? null : await waitWorkerInput(host, '未审先执行', '只有本人已审核通过的版本');
    if (sqlite) {
      expect(await waitToolResult('pa24_work', '单独确认', '旧入口拒绝', 60_000, before)).toContain('rejected');
      await waitWorkItem('未审先执行', '原入口明确拒绝后结束');
    }
    expect((await rows('select count(*)::int as n from pa24.task'))[0].n).toBe(0);

    // 批准 v1
    const [approveToken] = (await rows(`select token from pa24.review_token where version_id='${noteId}:v1' and action='approve'`)).map(r => r.token);
    await clickCard('evt-a4', approveToken);
    await waitOutbox(`review:${approveToken.slice(0, 12)}:`, '批准通知', 30_000);

    const workspaceBinding = (await host.api('snapshot')).workspaceBinding;
    const versionId = `${noteId}:v1`;
    const detail = () => host.api('materials', { workspaceBinding, kind: 'detail', noteId, versionId });
    const execute = async index => {
      let candidate = (await detail()).candidates[index];
      if (candidate.facts.needsTargetCheck) {
        await host.api('action', { type: 'material.change', action: 'check_target', workspaceBinding, noteId,
          versionId, candidateId: candidate.ref.id });
        candidate = (await detail()).candidates[index];
      }
      return host.api('action', { type: 'ontology.act', action: 'executeCandidate', workspaceBinding, ref: candidate.ref,
        params: { requestId: crypto.randomUUID(), authorization: { confirmed: true, noteId, versionId, candidateId: candidate.ref.id,
          parametersFingerprint: candidate.facts.parametersFingerprint, instruction: '本人单独确认第' + (index + 1) + '项' } } });
    };
    // 只选两项（0、2）
    const selected = { action: 'note_adopt_actions', noteId, versionId: `${noteId}:v1`, indexes: [0, 2], instruction: '本人选择第 0 和第 2 项执行' };
    if (sqlite) {
      expect((await rows('select count(*)::int as n from pa24.task'))[0].n).toBe(0);
      const afterApproval = llm.log.length;
      await writeScript(hwScript('审批后旧入口', selected, noteId));
      await inject(ownerEvent('evt-a5', { text: 'v1 已审核，现在执行第一条和第三条。' }));
      expect(await waitToolResult('pa24_work', '单独确认', '旧入口不执行', 60_000, afterApproval)).toContain('rejected');
      await waitWorkItem('审批后旧入口', '旧入口未获得执行权限');
      expect((await rows('select count(*)::int as n from pa24.task'))[0].n).toBe(0);
      for (const index of [0, 2]) {
        const result = await execute(index);
        expect(result.status).toBe('succeeded');
        expect(result.nativeId).toContain('tskstub');
      }
    } else {
      await writeScript({ ...hwScript('未审先执行', selected, noteId), workerAfterPreparation: selected });
      before = llm.log.length;
      await changeWorker(host, waiting.work, 'supplement', 'v1 已审核，明确授权执行第一条和第三条。');
      const resumed = await waitWorkItem('未审先执行', '原运行执行两项完成');
      expect(resumed.work.find(work => work.id === waiting.work.id).active_worker_run_id).toBe(waiting.run.id);
      const adopted = await waitToolResult('pa24_work', '"executed":2', '两项回执', 60_000, before);
      expect(adopted).toContain('tskstub'); expect(adopted).toContain('"failed":0');
    }
    expect((await rows(`select count(*)::int as n from pa24.task where summary like '%王工%' or summary like '%标签纸%'`))[0].n).toBe(2);
    expect((await rows(`select count(*)::int as n from pa24.task where summary like '%会议室%'`))[0].n).toBe(0);

    // 重复选择 → 返回已有对象
    if (sqlite) {
      expect(await execute(0)).toMatchObject({ reused: true, status: 'succeeded' });
    } else {
      await writeScript(hwScript('重复执行', { action: 'note_adopt_actions', noteId, versionId: `${noteId}:v1`, indexes: [0], instruction: '本人再次确认' }, noteId));
      before = llm.log.length;
      await inject(ownerEvent('evt-a6', { text: '再执行一次第一条' }));
      await waitWorkItem('重复执行', '重复执行完成');
      await waitToolResult('pa24_work', '"reused":1', '幂等回执', 60_000, before);
    }
    expect((await rows(`select count(*)::int as n from pa24.task where summary like '%王工%'`))[0].n).toBe(1);

    // 过期审核：编辑文档 → 版本 stale → 拒绝执行
    const docId = (await rows(`select doc_id from pa24.note_version where id='${noteId}:v1'`))[0].doc_id;
    await writeFile(stubStatePath, JSON.stringify({ ownerOpenId: 'ou_test_owner', docEdits: { [docId]: '<p>主人补充：方案改为 C 稿</p>' } }));
    if (sqlite) {
      await expect(execute(1)).rejects.toThrow(/远端内容版本|原稿|审核凭证/);
    } else {
      await writeScript(hwScript('核验过期', { action: 'note_adopt_actions', noteId, versionId: `${noteId}:v1`, indexes: [1], instruction: '本人试试第二条' }, noteId));
      before = llm.log.length;
      await inject(ownerEvent('evt-a7', { text: '第二条也执行试试' }));
      const stale = await waitWorkerInput(host, '核验过期', '文档内容与已审核版本不一致');
      await changeWorker(host, stale.work, 'stop');
    }
    expect((await rows(`select count(*)::int as n from pa24.task where summary like '%会议室%'`))[0].n).toBe(0);
  });

  it('P34：修订产生变更建议且不重复打扰；P35：多版本可信检索', async () => {
    const noteId = (await rows(`select id from pa24.note limit 1`))[0].id;
    const docId = (await rows(`select doc_id from pa24.note_version where id='${noteId}:v1'`))[0].doc_id;

    // 重新发布 v2（当前文档已含主人补充） → 变更建议
    await writeScript({ mode: 'dispatch', leadTool: { name: 'pa24_notes', input: { action: 'republish', noteId } }, leadReply: '已重发。' });
    let before = llm.log.length;
    await inject(ownerEvent('evt-b1', { text: `重新发布 ${noteId} 的候选` }));
    await waitToolResult('pa24_notes', 'addedLines', '重发 v2', 60_000, before);
    await waitOutbox(`noteimpact:${noteId}:v2`, '变更建议', 30_000);
    const impact = (await host.api('snapshot')).outbox.find(o => o.dedup_key === `noteimpact:${noteId}:v2` && o.status === 'sent');
    expect(impact.content?.text ?? '').toContain('不会静默删除或覆盖');
    expect(impact.content?.text ?? '').toContain('王工');

    // notes_search：多版本 + 有效性标注
    await writeScript(hwScript('检索笔记', { action: 'notes_search', query: noteId }, noteId));
    before = llm.log.length;
    await inject(ownerEvent('evt-b2', { text: `查一下 ${noteId} 的决定` }));
    await waitWorkItem('检索笔记', '检索完成');
    const search = await waitToolResult('pa24_work', 'currentValidity', '检索回执', 60_000, before);
    expect(search).toContain(`"${noteId}:v1"`);
    expect(search).toContain(`"${noteId}:v2"`);
    expect(search).toContain('needs_rebuild'); // 修订文档没有继承旧派生行动
    expect(search).toContain('changed'); // v1 因文档已改而失效
    expect(search).toContain('不因曾通过而继承');

    // 再次修订（v3）：新的变更建议（逐版本），带差异概述
    await writeFile(stubStatePath, JSON.stringify({ ownerOpenId: 'ou_test_owner', docEdits: { [docId]: '<p>补充：改为 C 稿并抄送李总</p>' } }));
    await writeScript({ mode: 'dispatch', leadTool: { name: 'pa24_notes', input: { action: 'republish', noteId } }, leadReply: '已重发。' });
    before = llm.log.length;
    await inject(ownerEvent('evt-b1b', { text: `再修订一次 ${noteId}` }));
    await waitToolResult('pa24_notes', 'addedLines', '重发 v3', 60_000, before);
    const impact3 = await waitOutbox(`noteimpact:${noteId}:v3`, 'v3 变更建议', 30_000);
    expect(impact3.content?.text ?? '').toContain('差异');
    expect(impact3.content?.text ?? '').toContain('不会静默删除或覆盖');
  });

  it('P35：晨报/概览包含已审核笔记与等待/待审（缺数据明示）', async () => {
    // 批准当前候选 v3（v2 已被 v3 修订取代，旧批准按设计不再当作当前事实）
    const noteId2 = (await rows(`select note_id from pa24.note_version where version=3 limit 1`))[0].note_id;
    const [v3Token] = (await rows(`select token from pa24.review_token where version_id='${noteId2}:v3' and action='approve'`)).map(r => r.token);
    await clickCard('evt-b3', v3Token);
    await waitOutbox(`review:${v3Token.slice(0, 12)}:`, 'v3 批准', 30_000);

    await writeScript({ mode: 'dispatch', delegate: { worker: 'calendar', title: '今日概览', instruction: '概览' }, leadReply: 'ok', workerAction: { action: 'overview_today' }, workerReply: 'ok' });
    let before = llm.log.length;
    await inject(ownerEvent('evt-b4', { text: '看看今天的概览' }));
    await waitWorkItem('今日概览', '概览完成');
    const overview = await waitToolResult('pa24_work', 'reviewedNotes', '概览回执', 60_000, before);
    expect(overview).toContain('摘要/候选尚未重建');
    expect(overview).not.toContain('"version":3'); // 审核原文不使旧派生内容重新可信
    // 全类事项汇总：任务/日历/等待/待审均在，未读取范围明示
    expect(overview).toContain('"calendar"');
    expect(overview).toContain('"tasks"');
    expect(overview).toContain('"waiting"');
    expect(overview).toContain('"reviewQueue"');
    expect(overview).toContain('"missing"');
  });

  it('V01：首次回读已修改正文，真实审核卡只批准正文且不能执行旧候选', async () => {
    await writeFile(stubStatePath, JSON.stringify({ ownerOpenId: 'ou_test_owner', docCreateEdits: [{ from: '王工', to: '李工' }] }));
    await inject(ownerEvent('evt-v01-image', { messageType: 'image', imageKey: 'img-v01', imageData: b64(png(94)) }));
    const ack = await waitAck('evt-v01-image'), noteId = ack.dedup_key.slice('noteack:'.length).split(':')[0];
    await writeScript(hwScript('V01整理', { action: 'note_submit', noteId, transcript: '联系王工', summary: '联系王工', candidates: [{ summary: '联系王工' }] }, noteId));
    await inject(ownerEvent('evt-v01-submit', { text: '整理刚才笔记', parentMessageId: ack.message_id }));
    await waitWorkItem('V01整理', '同源发布完成');
    const card = await waitOutbox(`notereview:${noteId}:v1`, '正文审核卡');
    expect(JSON.stringify(card.content)).toContain('仅批准正文');
    const version = (await rows(`select doc_snapshot, content from pa24.note_version where id='${noteId}:v1'`))[0];
    expect(version.doc_snapshot).toContain('李工'); expect(version.doc_snapshot).not.toContain('王工');
    expect(version.content).toMatchObject({ candidates: [], summary: '', derivedStatus: 'needs_rebuild' });
    let token = (await rows(`select token from pa24.review_token where version_id='${noteId}:v1' and action='approve'`))[0].token;
    const legacy = token.replace(/:(body|derived)$/, '');
    await (ledger ?? cluster).query(`update pa24.review_token set token='${legacy}' where token='${token}'`);
    await clickCard('evt-v01-legacy-review', legacy);
    await waitOutbox(`review:${legacy.slice(0, 12)}:`, '旧按钮范围拒绝');
    expect((await rows(`select status from pa24.note_version where id='${noteId}:v1'`))[0].status).toBe('pending_review');
    token = (await rows(`select token from pa24.review_token where version_id='${noteId}:v1' and action='approve' and token<>'${legacy}' order by expires_at desc`))[0].token;
    await clickCard('evt-v01-review', token);
    const notice = await waitOutbox(`review:${token.slice(0, 12)}:`, '正文批准');
    expect(notice.content.text).toContain('仅批准正文');
    const count = (await rows('select count(*)::int as n from pa24.task'))[0].n;
    await writeScript(hwScript('V01阻断旧行动', { action: 'note_adopt_actions', noteId, versionId: `${noteId}:v1`, indexes: [0], instruction: '执行第0项' }, noteId));
    const prior = llm.log.length;
    await inject(ownerEvent('evt-v01-adopt', { text: '执行第一项' }));
    if (sqlite) {
      expect(await waitToolResult('pa24_work', '单独确认', '正文审批不能执行', 60_000, prior)).toContain('rejected');
      const { workspaceBinding } = await host.api('snapshot');
      expect((await host.api('materials', { kind: 'detail', workspaceBinding, noteId })).candidates).toEqual([]);
    } else {
      const waiting = await waitWorkerInput(host, 'V01阻断旧行动', '缺少同源证明');
      await changeWorker(host, waiting.work, 'stop');
    }
    expect((await rows('select count(*)::int as n from pa24.task'))[0].n).toBe(count);
  });

});

// F01 end-to-end: real dsh Loader and Host, real native sessions and child
// agents, real isolated ledger, real lark-cli subprocess (stubbed Feishu
// side), scripted model. Boundaries replaced per the tickets: model, external
// network, and nothing else.
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startFeishuSuite } from '../helpers/feishu-suite.mjs';

let suite, llm, host, writeScript, inject;

const ownerEvent = (eventId, text) => ({ eventId, senderOpenId: 'ou_test_owner', appId: 'cli_test_app', text });
const waitDb = async (sql, expected, label) => {
  for (let i = 0; i < 120; i++) {
    if ((await suite.cluster.query(sql)).trim() === expected) return;
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error(`等待数据库状态超时（${label}）：${sql}`);
};

beforeAll(async () => {
  suite = await startFeishuSuite('f01', { memoScript: {
    mode: 'dispatch',
    delegate: { worker: 'memo', title: '记录合作方向', instruction: '记录：下周讨论新的合作方向' },
    leadReply: '已安排备忘整理，完成后回报。',
    workerAction: { action: 'memo_save', topic: '合作方向', content: '下周讨论新的合作方向', source: '主人飞书委托' },
    workerReply: '备忘已保存为飞书文档并回读确认。',
  } });
  ({ llm, host, writeScript, inject } = suite);
}, 600_000);

afterAll(() => suite?.close());

describe('F01 工作区助理与随手记（真实 Loader + 隔离账本）', () => {
  it('P01：宿主启动，面板就绪状态区分配置/账本/接入', async () => {
    const snap = await host.waitUntil(
      s => (s.readiness?.items ?? []).find(i => i.id === 'postgres')?.state === 'ok' && !!s.workspace && s.transport?.connected === true,
      { label: '插件就绪' },
    );
    const byId = Object.fromEntries(snap.readiness.items.map(i => [i.id, i]));
    expect(byId.host.state).toBe('ok');
    expect(byId.config.state).toBe('ok');
    expect(byId.workspace.state).toBe('ok');
    expect(snap.transport.connected).toBe(true);
    expect(snap.workspace.config.mode).toBe('feishu');
    expect(snap.workspace.accessSessionId).toMatch(/^pa24-/);
    expect(snap.workspace.localSessionId).toMatch(/^pa24-/);
  });

  it('P02：/24pa 状态回复经持久 Outbox 回执；重复事件、他人与错应用不处理', async () => {
    await inject(ownerEvent('evt-status-1', '/24pa'));
    await host.waitUntil(s => (s.outbox ?? []).some(o => o.dedup_key === 'status:evt-status-1' && o.status === 'sent'), { label: '状态回复发送' });
    const before = await host.api('snapshot');
    expect(before.outbox.find(o => o.dedup_key === 'status:evt-status-1').message_id).toMatch(/^fake-/);

    await inject(ownerEvent('evt-status-1', '/24pa'));
    await new Promise(r => setTimeout(r, 2000));
    const after = await host.api('snapshot');
    expect(after.outbox.filter(o => o.dedup_key === 'status:evt-status-1')).toHaveLength(1);

    await inject({ ...ownerEvent('evt-foreign-1', '/24pa'), senderOpenId: 'ou_someone_else' });
    await inject({ ...ownerEvent('evt-wrongapp-1', '/24pa'), appId: 'cli_other_app' });
    // 错租户：已按 (app, owner) 绑定租户后，其他租户的同主人事件被拒绝
    await inject({ ...ownerEvent('evt-wrongtenant-1', '/24pa'), tenantKey: 'tenant_intruder' });
    await waitDb(
      `select count(*) from pa24.inbox where event_id in ('evt-foreign-1','evt-wrongapp-1','evt-wrongtenant-1') and status='rejected'`,
      '3',
      '未绑定主体/错租户被拒绝',
    );
    const sentToOwner = (await host.api('snapshot')).outbox.filter(o => o.status === 'sent');
    expect(sentToOwner.some(o => o.dedup_key.startsWith('status:evt-foreign-1'))).toBe(false);
  });

  it('P03+P14：飞书委托经 Lead 委派 memo Worker，保存真实文档并回传出处', async () => {
    await inject(ownerEvent('evt-memo-1', '记一下：下周讨论新的合作方向'));
    const snap = await host.waitUntil(
      s => {
        const item = (s.work ?? []).find(w => w.role === 'memo');
        return (
          item &&
          item.status === 'completed' &&
          (s.outbox ?? []).some(o => o.dedup_key.startsWith(`workitem:${item.id}:result`) && o.status === 'sent')
        );
      },
      { timeoutMs: 180_000, label: '备忘事项完成并回传' },
    );
    const item = snap.work.find(w => w.role === 'memo');
    expect(item.origin).toBe('feishu');
    expect(item.parent_session_id).toBe(snap.workspace.accessSessionId);
    expect(item.result).toContain('备忘已保存');

    const docLines = (await readFile(`${suite.stubStatePath}.docs.jsonl`, 'utf8')).split('\n').filter(Boolean);
    expect(docLines).toHaveLength(1);
    expect(JSON.parse(docLines[0]).content).toContain('下周讨论新的合作方向');
    // F22 回归锚：未配置 wikiNodeToken 时 parent-token 沿用 folderToken。
    expect(JSON.parse(docLines[0]).parentToken).toBe('fld_test');

    expect((await suite.cluster.query(`select count(*) from pa24.memo where topic='合作方向'`)).trim()).toBe('1');
    expect((await suite.cluster.query(`select count(*) from pa24.action_operation where status='succeeded'`)).trim()).toBe('1');
    expect(snap.outbox.some(o => o.dedup_key.startsWith('reply:evt-memo-1'))).toBe(true);
    const resultRow = snap.outbox.find(o => o.dedup_key.startsWith(`workitem:${item.id}:result`));
    expect(JSON.stringify(resultRow.content)).toContain('docstub-1');
  });

  it('P03：本地24私助会话发起同一备忘流程，结果回到本地会话且不进飞书', async () => {
    const snapBefore = await host.api('snapshot');
    const feishuSentBefore = snapBefore.outbox.filter(o => o.channel === 'feishu' && o.status === 'sent').length;
    await host.remote('session/prompt', {
      request: {
        requestId: 'local-test-memo-1',
        sessionId: snapBefore.workspace.localSessionId,
        mode: 'queue',
        content: [{ type: 'text', text: '记一下：本地会话发起的备忘（e2e）' }],
        clientTimeZone: 'Asia/Shanghai',
      },
    });
    const snap = await host.waitUntil(
      s => {
        const items = (s.work ?? []).filter(w => w.role === 'memo' && w.origin === 'local');
        const latest = items[0];
        return latest && latest.status === 'completed'
          && (s.outbox ?? []).some(o => o.channel === 'local' && o.dedup_key.startsWith(`workitem:${latest.id}:result`) && o.status === 'sent')
          && llm.log.some(r => r.lastUserText.includes('[事项回传]'));
      },
      { timeoutMs: 180_000, label: '本地备忘事项完成' },
    );
    const localItem = snap.work.find(w => w.origin === 'local' && w.role === 'memo');
    expect(localItem.delivery).toBe(`local:${snap.workspace.localSessionId}`);
    // 本地结果不进飞书 Outbox
    expect(snap.outbox.some(o => o.channel === 'feishu' && o.dedup_key.startsWith(`workitem:${localItem.id}:result`))).toBe(false);
    expect(snap.outbox.filter(o => o.channel === 'feishu' && o.status === 'sent').length).toBe(feishuSentBefore);
    expect(snap.outbox.find(o => o.channel === 'local' && o.dedup_key.startsWith(`workitem:${localItem.id}:result`))).toMatchObject({ target: snap.workspace.localSessionId, status: 'sent' });
    // 事项回传进入本地父会话（模型收到带 [事项回传] 的消息并答复）
    const delivered = llm.log.filter(r => r.lastUserText.includes('[事项回传]')).length;
    expect(delivered).toBeGreaterThan(0);
  });

  it('P14：memo_find 经真实工具执行，找回带出处的备忘', async () => {
    await writeScript({
      mode: 'dispatch',
      delegate: { worker: 'memo', title: '找回合作方向备忘', instruction: '找回合作方向相关备忘并给出出处' },
      leadReply: '已安排查找。',
      workerAction: { action: 'memo_find', query: '合作' },
      workerReply: '已找到 1 条合作方向备忘。',
    });
    await inject(ownerEvent('evt-find-1', '查一下合作方向的备忘'));
    const snap = await host.waitUntil(
      s => {
        const items = (s.work ?? []).filter(w => w.role === 'memo' && w.title === '找回合作方向备忘');
        return items[0] && items[0].status === 'completed';
      },
      { timeoutMs: 180_000, label: '查找事项完成' },
    );
    const workerWithResult = llm.log.filter(r => r.tools.includes('pa24_work') && r.toolResults.length > 0).at(-1);
    expect(workerWithResult).toBeTruthy();
    expect(workerWithResult.toolResults.join('')).toContain('docstub-1');
  });

  it('P41：接入检查只读返回身份与资源；坏配置保留最近有效值，修复后重载生效', async () => {
    const check = await host.api('action', { type: 'connection.check' });
    expect(check.cli.state).toBe('ok');
    expect(check.auth.state).toBe('ok');
    expect(check.auth.matched).toBe(true);
    expect(check.resources.every(r => ['ok', 'missing'].includes(r.state))).toBe(true);

    await writeFile(join(suite.workspace, 'AGENTS.md'), '# broken\n\n```json\n{"version":1,"unknown":2}\n```\n');
    await expect(host.api('action', { type: 'workspace.reload' })).rejects.toThrow();
    const kept = await host.api('snapshot');
    expect(kept.workspace.config.ownerOpenId).toBe('ou_test_owner');
    expect(kept.workspace.configError).toBeTruthy();

    await suite.writeConfig({ timeZone: 'Asia/Tokyo' });
    await host.api('action', { type: 'workspace.reload' });
    const reloaded = await host.api('snapshot');
    expect(reloaded.workspace.config.timeZone).toBe('Asia/Tokyo');
    expect(reloaded.workspace.configError).toBeNull();
  });

  it('P02：提交后重启，工作区/会话/账本从持久状态恢复，重复事件不重投', async () => {
    const before = await host.api('snapshot');
    host = await suite.restart();
    await host.waitUntil(
      s => (s.readiness?.items ?? []).find(i => i.id === 'postgres')?.state === 'ok' && !!s.workspace && s.transport?.connected === true,
      { label: '重启后插件就绪' },
    );
    const after = await host.api('snapshot');
    expect(after.workspace.path).toBe(before.workspace.path);
    expect(after.workspace.accessSessionId).toBe(before.workspace.accessSessionId);
    expect(after.workspace.localSessionId).toBe(before.workspace.localSessionId);

    // 平台重投已入库事件：仅按 event_id 去重，不重复处理或发送。
    await inject(ownerEvent('evt-status-1', '/24pa'));
    await new Promise(r => setTimeout(r, 2500));
    const snap = await host.api('snapshot');
    expect(snap.outbox.filter(o => o.dedup_key === 'status:evt-status-1')).toHaveLength(1);
    // 历史事项与备忘仍从账本可见。
    expect((snap.work ?? []).length).toBeGreaterThan(0);
    // 备忘账本经 SQL 直读断言（memo 检索端点已随 RPC 常量化删除：面板面只保留 client 在用接口）
    expect(Number(await suite.cluster.query(`select count(*) from pa24.memo where topic like '%合作%'`))).toBeGreaterThan(0);
  });

  it('V11：真实 Loader 拒绝其他工作区接纳原 PG 账本，SQLite 独立库不串数据', async () => {
    const before = await host.api('snapshot');
    const other = join(suite.root, 'other-workspace'); await mkdir(other);
    const source = await readFile(join(suite.workspace, 'AGENTS.md'), 'utf8');
    await writeFile(join(other, 'AGENTS.md'), source.replace('ou_test_owner', 'ou_other_owner'));
    if (process.env.PA24_E2E_STORAGE === 'sqlite') {
      await host.api('action', { type: 'workspace.bind', workspaceBinding: before.workspaceBinding, path: other });
      const separate = await host.api('snapshot');
      expect(separate.workspace.config.ownerOpenId).toBe('ou_other_owner');
      expect(separate.work).toEqual([]);
      await host.api('action', { type: 'workspace.bind', workspaceBinding: separate.workspaceBinding, path: suite.workspace });
    } else {
      await expect(host.api('action', { type: 'workspace.bind', workspaceBinding: before.workspaceBinding, path: other })).rejects.toThrow(/账本.*归属/);
    }
    const after = await host.api('snapshot');
    expect(after.workspace.path).toBe(before.workspace.path);
    expect(after.workspace.config.ownerOpenId).toBe('ou_test_owner');
    expect(after.workspace.accessSessionId).toBe(before.workspace.accessSessionId);
    expect(after.workspace.localSessionId).toBe(before.workspace.localSessionId);
    expect(after.work.map(item => item.id)).toEqual(before.work.map(item => item.id));
    expect(Number(await suite.cluster.query(`select count(*) from pa24.memo where topic like '%合作%'`))).toBeGreaterThan(0);
  });
});

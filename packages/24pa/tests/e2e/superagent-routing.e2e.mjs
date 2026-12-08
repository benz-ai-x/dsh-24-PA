// Superagent dispatch core, first phase, on the real Loader, a native Session and a SQLite workspace. Only
// the model and the Feishu platform are controlled: a scripted model and the fake transport. This file is the
// phase's acceptance file; here it covers the isolated message entry and its two tools (#349). The real
// executors, follow-ups and hand-back join it with #350.
import { afterEach, expect, it } from 'vitest';
import { chmod, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const cleanup = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

// The owner's message of the phase's main sample: a schedule query (A) and a to-do list (B).
const OWNER_TEXT = '查一下明天下午的日程，再列出我今天到期的待办';
const QUOTE_A = '查一下明天下午的日程', QUOTE_B = '列出我今天到期的待办';
const LINE_A = '日程查询：查明天下午的日程', LINE_B = '待办清单：列出今天到期的待办';
const textOf = row => (typeof row.content === 'string' ? JSON.parse(row.content) : row.content).text;

/** One booted host on a fresh SQLite workspace in Feishu mode. `entry` is whether the isolated message
 * entry is on; off is the product default. */
async function boot({ entry, script }) {
  const root = await mkdtemp(join(tmpdir(), 'pa24-routing-')); cleanup.push(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, 'workspace'), scriptPath = join(root, 'script.json'), bin = join(root, 'bin'), larkState = join(root, 'lark.json');
  await mkdir(workspace); await mkdir(bin);
  // The Feishu CLI as a stand-in, so the connection check passes; the channel itself is the fake transport.
  await writeFile(larkState, JSON.stringify({ ownerOpenId: 'ou_test_owner' }));
  await writeFile(join(bin, 'lark-cli'), `#!/bin/sh\nexec "${process.execPath}" "${resolve('tests/helpers/stub-lark-cli.mjs')}" "$@"\n`);
  await chmod(join(bin, 'lark-cli'), 0o755);
  await writeFile(join(workspace, 'AGENTS.md'), '# 隔离交办验证\n\n```json\n' + JSON.stringify({
    ...DEFAULT_CONFIG, storage: 'sqlite', mode: 'feishu', ownerOpenId: 'ou_test_owner', folderToken: 'fld_test', tasklistId: 'tl_test', enabledWorkers: ['memo', 'calendar', 'tasks'],
  }) + '\n```\n');
  await writeFile(scriptPath, JSON.stringify(script));
  const llm = await startMockLlm({ scriptPath, logPath: join(root, 'llm.json'), recordSystem: true }); cleanup.push(() => llm.close());
  const host = await bootHost({ env: {
    PA24_WORKSPACE: workspace, PA24_FEISHU_APP_ID: 'cli_test_app', PA24_FEISHU_APP_SECRET: 'test_secret', PA24_TRANSPORT: 'fake',
    DEEPSEEK_BASE_URL: llm.url, DEEPSEEK_API_KEY: 'test-key', PA24_LARK_STUB_STATE: larkState, PATH: `${bin}:${process.env.PATH}`,
    ...(entry ? { PA24_ROUTER_ENTRY: '1' } : {}),
  } });
  const hostRoot = host.root; cleanup.push(async () => { await host.stop(); await rm(hostRoot, { recursive: true, force: true }); });
  await host.waitUntil(s => !!s.workspace?.localSessionId && !!s.workspaceBinding && s.transport?.connected === true, { label: '插件就绪', timeoutMs: 180_000 });
  // A second connection reads the workspace's ledger, as the acceptance counts are ledger facts.
  const sqlite = new DatabaseSync(join(workspace, 'data', 'pa24.db')); cleanup.push(() => sqlite.close());
  const rows = (sql, ...values) => sqlite.prepare(sql).all(...values);
  const count = (table, where = '') => Object.values(rows(`select count(*) as n from pa24_${table} ${where}`)[0])[0];
  const inject = eventId => host.api('action', { type: 'test.inject', event: { eventId, senderOpenId: 'ou_test_owner', appId: 'cli_test_app', text: OWNER_TEXT } });
  return { host, llm, rows, count, inject };
}

it('入口打开：主人的一条消息经评估，Lead 用 pa24_route 接纳两项，主人收到一条合并接纳回执；两份交办各有决定与授权，此刻都还没启动', async () => {
  const { host, llm, rows, count, inject } = await boot({ entry: true, script: { mode: 'dispatch', leadRequestText: QUOTE_B, leadReply: '已经安排好了。',
    leadTool: { name: 'pa24_route', input: {
      items: [{ quote: QUOTE_A, role: 'calendar', title: '日程查询' }, { quote: QUOTE_B, role: 'tasks', title: '待办清单' }],
      decisions: [{ quote: QUOTE_A, line: LINE_A }, { quote: QUOTE_B, line: LINE_B }] } } } });
  await inject('om_route_e');
  const state = await host.waitUntil(s => (s.outbox ?? []).some(o => o.dedup_key === 'reply:om_route_e:1' && o.status === 'sent'), { label: '接纳回执', timeoutMs: 120_000 });

  const work = rows('select id, role, status, decision_id, mandate_id from pa24_work_item order by role');
  expect(work.map(row => [row.role, row.status, !!row.decision_id, !!row.mandate_id])).toEqual([['calendar', 'queued', true, true], ['tasks', 'queued', true, true]]);
  // One message to the owner for this event, and it is the acceptance receipt of both items, not the Lead's output.
  const replies = state.outbox.filter(row => row.dedup_key.startsWith('reply:om_route_e:'));
  expect(replies.map(row => row.dedup_key)).toEqual(['reply:om_route_e:1']);
  expect(textOf(replies[0])).toBe(`已安排 2 项交办：\n1. ${LINE_A}（编号 ${work[0].id}）\n2. ${LINE_B}（编号 ${work[1].id}）`);

  // One event, one evaluation, a decision and a mandate per item, one receipt; nothing is started yet (#350).
  expect(count('trigger_event')).toBe(1);
  expect(rows('select seq, status, reason from pa24_routing_eval')).toEqual([{ seq: 1, status: 'closed', reason: 'answered' }]);
  expect(rows("select role, kind from pa24_routing_decision d join pa24_work_item w on w.id = d.work_item_id order by role")).toEqual([{ role: 'calendar', kind: 'accept' }, { role: 'tasks', kind: 'accept' }]);
  expect(count('work_mandate')).toBe(2);
  expect(count('routing_receipt')).toBe(1);
  expect(count('routing_receipt_member')).toBe(2);
  expect(count('run_launch')).toBe(0);
  expect(count('worker_run')).toBe(0);

  // The Lead's real model request offered the tool and carried the routing instructions.
  const lead = llm.log.filter(request => request.tools.includes('pa24_route'));
  expect(lead.length).toBeGreaterThan(0);
  for (const request of lead) expect(request.system).toContain('## 24私助：分派主人消息（pa24_route）');
}, 600_000);

it('入口关着（产品默认）：主人消息照旧直接交给接入会话并得到答复；Lead 的工具里没有 pa24_route，系统提示里没有路由说明，账本里没有事件和评估', async () => {
  const answer = '今天到期的待办有两项；明天下午没有日程。';
  const { host, llm, rows, count, inject } = await boot({ entry: false, script: { steps: [{ text: answer }] } });
  await inject('om_legacy_e');
  const state = await host.waitUntil(s => (s.outbox ?? []).some(o => o.dedup_key === 'reply:om_legacy_e:1' && o.status === 'sent'), { label: '答复', timeoutMs: 120_000 });
  expect(textOf(state.outbox.find(row => row.dedup_key === 'reply:om_legacy_e:1'))).toBe(answer);

  expect(llm.log.length).toBeGreaterThan(0);
  for (const request of llm.log) {
    expect(request.tools).not.toContain('pa24_route');
    expect(request.system).not.toContain('pa24_route');
  }
  for (const table of ['trigger_event', 'routing_eval', 'routing_decision', 'work_item', 'work_mandate']) expect(count(table), table).toBe(0);
  expect(rows("select event_id, status from pa24_inbox where event_id = 'om_legacy_e'")).toEqual([{ event_id: 'om_legacy_e', status: 'delivered' }]);
}, 600_000);

import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdir, mkdtemp, writeFile, readFile, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';
import { DEFAULT_CONFIG } from '../../lib/config.js';

let root, host, llm, scriptPath, sessionId, workspaceBinding, state;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-ux10-'));
  const workspace = join(root, 'workspace');
  await mkdir(workspace);
  scriptPath = join(root, 'model.json');
  await writeFile(scriptPath, '{}');
  llm = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json') });
  for (const vendor of ['wecom', 'lark']) {
    const bin = join(root, vendor + '-cli');
    await writeFile(bin, '#!/usr/bin/env node\nawait import(' + JSON.stringify(resolve('tests/helpers/stub-' + vendor + '-cli.mjs')) + ');\n');
    await chmod(bin, 0o755);
  }
  state = join(root, 'wecom.json');
  const lark = join(root, 'lark.json');
  await writeFile(lark, JSON.stringify({ ownerOpenId: 'ou_owner', appId: 'cli_test_app' }));
  await writeFile(state, JSON.stringify({ todoUnauthorized: true }));
  await writeFile(join(workspace, 'AGENTS.md'), '# UX10\n\n```json\n' + JSON.stringify({ ...DEFAULT_CONFIG, storage: 'sqlite', mode: 'feishu',
    ownerOpenId: 'ou_owner', tasklistId: 'list', folderToken: 'folder', maxWorkers: 3, enabledWorkers: ['memo'], extraBusinessSkills: [] }) + '\n```\n');
  host = await bootHost({ env: { PA24_WORKSPACE: workspace, PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: 'cli_test_app',
    PA24_FEISHU_APP_SECRET: 'fixture-secret', PA24_LARK_STUB_STATE: lark, PA24_WECOM_STUB_STATE: state, PATH: `${root}:${process.env.PATH}`,
    DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url } });
  const snapshot = await host.waitUntil(s => s.workspaceBinding && s.workspace?.localSessionId && s.transport?.connected);
  sessionId = snapshot.workspace.localSessionId; workspaceBinding = snapshot.workspaceBinding;
}, 600000);
afterAll(async () => { await host?.stop(); await llm?.close(); if (root) await rm(root, { recursive: true, force: true }); });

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
async function setup(text, input, name = 'pa24_workspace') {
  const before = llm.log.length, leadReply = randomUUID();
  await prompt(text, { leadTool: { name, input }, leadReply });
  const result = () => llm.log.slice(before).find(row => row.tools.includes(name) && row.step?.text === leadReply && row.toolResults.length);
  await host.waitUntil(() => result(), { timeoutMs: 30000, label: input.action });
  return decode(result().toolResults.at(-1));
}
async function work(text, workerAction) {
  const title = '晨报设置-' + randomUUID(), before = llm.log.length;
  await prompt(text, { delegate: { worker: 'reminders', title, instruction: '按本次原文办理，返回计划预览与回执。' + (workerAction.setupIntentId ? '准备编号 ' + workerAction.setupIntentId : '') },
    leadReply: '请核对计划。', workerAction, workerReply: '已返回计划回执。' });
  await host.waitUntil(s => s.work.some(row => row.title === title && row.status === 'completed'), { timeoutMs: 30000, label: title });
  const result = llm.log.slice(before).filter(row => row.tools.includes('pa24_work') && row.toolResults.length).at(-1);
  expect(result, JSON.stringify(host.logs()).slice(-3000)).toBeTruthy();
  expect(result.tools).not.toContain('pa24_workspace');
  return decode(result.toolResults.at(-1));
}
const approve = value => setup(field(value, 'confirmationText'), { action: 'setup_confirm', setupIntentId: field(value, 'setupIntentId') });

it('UX10 真实 Loader 的本地会话恢复企微授权，分开确认晨报权限和计划，在同一面板核对', async () => {
  const guide = await setup('先看看企微接入指南。', { action: 'wecom_guide' }, 'pa24_connection');
  expect(guide).toContain('setup_resume');
  const blocked = await setup('连接企业微信，读取我的企微待办。', { action: 'setup_preview', goal: 'wecom', service: 'todo' });
  expect(blocked).toContain('"reason":"unauthorized"');
  expect(blocked).toContain('授权管理');
  await writeFile(state, '{}');
  const preview = await setup('刚刚完成待办授权。', { action: 'setup_resume', setupIntentId: field(blocked, 'setupIntentId') });
  expect(preview).toContain('"access":"read"');
  expect((await host.api('sources', { workspaceBinding })).config.entries).toHaveLength(2);
  const saved = await approve(preview);
  expect(saved).toContain('"state":"configured"');
  const panel = await host.api('sources', { workspaceBinding });
  const todo = panel.config.entries.find(entry => entry.platform === 'wecom');
  expect(todo).toMatchObject({ domain: 'todo', ownerId: 'wou_test_owner', access: 'read' });
  expect(panel.config.defaults.todo).toBe('legacy-todo-feishu');
  const permissions = await setup('每天八点把晨报发到我的企微。', { action: 'setup_preview', goal: 'morning', time: '08:00', channel: 'wecom' });
  expect(permissions).toContain('"enableWorkers"');
  expect(permissions).toContain('daily-planning');
  const ready = await approve(permissions);
  expect(ready).toContain('"state":"ready"');
  expect(ready).toContain(todo.id);
  const setupIntentId = field(ready, 'setupIntentId'), firstAt = field(ready, 'firstAt');
  const plan = await work('继续刚才的晨报设置。', { action: 'digest_enable', kind: 'morning', setupIntentId });
  expect(plan).toContain(firstAt);
  expect(plan).toContain('wou_test_owner');
  expect(plan).toContain('builtin:daily-planning');
  expect(plan).toContain('08:00:00');
  expect((await host.api('plans', { workspaceBinding })).total).toBe(0);
  const instruction = field(plan, 'confirmationText');
  const result = await work(instruction, { action: 'digest_control', op: 'confirm', previewId: field(plan, 'previewId'), instruction });
  expect(result).toContain('"owner_enabled":true');
  const plans = await host.api('plans', { workspaceBinding });
  expect(plans.total).toBe(1);
  const row = plans.rows[0];
  expect(row).toMatchObject({ status: 'active', skill: 'daily-planning', schedule_spec: { daily: { time: '08:00:00', time_zone: 'Asia/Shanghai' } },
    task_config: { delivery: { channel: 'wecom' } } });
  expect(row.schedule_id).toBeTruthy();
  expect(row.nextTimes[0]).toBe(firstAt);
  const again = await setup('核对我的八点晨报。', { action: 'setup_preview', goal: 'morning', time: '08:00' });
  expect(again).toContain('"state":"existing"');
  expect(again).toContain(row.id);
  const calls = (await readFile(state + '.calls.jsonl', 'utf8')).trim().split('\n').map(line => JSON.parse(line).args.slice(0, 2).join(' '));
  expect(new Set(calls.filter(call => call !== '--version'))).toEqual(new Set(['identity whoami', 'todo list']));
}, 180000);

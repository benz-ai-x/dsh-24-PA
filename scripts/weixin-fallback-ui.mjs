// Isolated real-dsh review of a Feishu row standing in for a WeChat plan result, of the owner's choice on an
// undelivered row (#315), and of the enable preview of a plan with a WeChat target (#281). All platform and model
// processes are local stubs; no real WeChat or Feishu account is contacted.
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { bootHost } from '../packages/24pa/tests/helpers/host.mjs';
import { startMockLlm } from '../packages/24pa/tests/helpers/mock-llm.mjs';
import { startWeixinServer } from '../packages/24pa/tests/helpers/weixin-server.mjs';
import { DEFAULT_CONFIG } from '../packages/24pa/lib/config.js';

process.env.PA24_E2E_STORAGE = 'sqlite';
const root = await mkdtemp(join(tmpdir(), 'pa24-fallback-ui-')), workspace = join(root, 'workspace'), bin = join(root, 'lark-cli');
await mkdir(workspace);
const larkState = join(root, 'lark.json'), scriptPath = join(root, 'model.json'), clockPath = join(root, 'clock.json');
await writeFile(larkState, JSON.stringify({ ownerOpenId: 'ou_review_owner', appId: 'cli_review_app' }));
await writeFile(bin, '#!/usr/bin/env node\nawait import(' + JSON.stringify(resolve('packages/24pa/tests/helpers/stub-lark-cli.mjs')) + ');\n'); await chmod(bin, 0o755);
const advanceClock = async offsetMs => { const tmp = clockPath + '.tmp'; await writeFile(tmp, JSON.stringify({ offsetMs })); await rename(tmp, clockPath); };
await advanceClock(0);
await writeFile(join(workspace, 'AGENTS.md'), '# 回退投递界面评审隔离工作区\n\n```json\n' + JSON.stringify({ ...DEFAULT_CONFIG, storage: 'sqlite',
  mode: 'feishu', ownerOpenId: 'ou_review_owner', folderToken: 'review-folder', calendarId: 'calendar', tasklistId: 'tasks', enabledWorkers: ['skill'] }) + '\n```\n');
// `modelReply` holds the model's answer when a run must finish after the test clock has moved.
let modelReply = null;
const llm = await startMockLlm({ scriptPath, logPath: join(root, 'model-requests.json'), recordInputs: true, beforeReply: () => modelReply }); const wx = await startWeixinServer();
const env = { PA24_WORKSPACE: workspace, PA24_TRANSPORT: 'fake', PA24_FEISHU_APP_ID: 'cli_review_app', PA24_FEISHU_APP_SECRET: 'fixture-secret',
  PA24_LARK_STUB_STATE: larkState, PATH: `${root}:${process.env.PATH}`, DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url,
  PA24_TEST_WEIXIN_URL: wx.url, PA24_TEST_CLOCK_FILE: clockPath,
  NODE_OPTIONS: `--import=${resolve('packages/24pa/tests/helpers/weixin-fetch-boundary.mjs')} --import=${resolve('packages/24pa/tests/helpers/clock-boundary.mjs')}` };
const host = await bootHost({ env });
const binding = (await host.waitUntil(row => !!row.workspaceBinding && row.transport?.connected, { label: '回退投递界面评审工作区' })).workspaceBinding;
const action = (type, input) => host.api('action', { type, requestId: randomUUID(), workspaceBinding: binding, ...input });
const state = () => host.api('weixin', { workspaceBinding: binding });
const detail = runId => host.api('skills.run', { runId, workspaceBinding: binding });
async function until(read, check, label, ms = 40000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const value = await read(); if (check(value)) return value; await new Promise(resolve => setTimeout(resolve, 150)); }
  throw new Error('界面评审准备超时：' + label + '\n' + JSON.stringify(await read()).slice(0, 3000));
}
const bindingChange = async op => {
  const preview = await action('weixin.change', { action: 'preview', op });
  await action('weixin.change', { action: 'apply', previewId: preview.previewId, confirm: true });
  if (op === 'activate' || op === 'enable') await until(state, value => value.phase === 'polling', '入口恢复收信');
};
const markdown = '---\n' + JSON.stringify({ name: 'fallback-ui-business', description: '回退投递界面评审', metadata: { track: 'agent', tools: [],
  pa24: { schemaVersion: 1, mode: 'business', parameters: {}, actions: [], expectedResult: '文字结果', completionCriteria: '保存本次结果' } } }) + '\n---\n整理本次文字结果。';
const saved = await action('skill.change', { op: 'save', displayName: '回退投递界面评审', markdown }); const skillId = 'managed:' + saved.entry.id;
await action('workspace.config-update', { config: { extraBusinessSkills: [saved.entry.name] } });
await action('skill.change', { op: 'publish', id: skillId, expectedRevision: saved.entry.revision, confirm: true });
await action('weixin.change', { action: 'login' }); await until(state, row => !!row.candidate, '扫码候选'); await bindingChange('activate');
const seed = wx.input('/24pa');
await until(state, row => row.inbox.some(item => item.payload.nativeId === seed.message_id && item.status === 'delivered') && row.deliveries.some(item => item.status === 'sent'), '首条回复');

// `run` writes what the model answers before each run, so preparing a plan needs no model script.
const plan = async title => {
  let row = (await action('plan.change', { op: 'save', title, skillId, timing: { type: 'daily', time: '09:00:00' }, delivery: { channel: 'weixin', overrideQuiet: true } })).plan;
  const preview = await host.api('plans.preview', { id: row.id, workspaceBinding: binding });
  row = (await action('plan.change', { op: 'enable', id: row.id, expectedRevision: row.revision, confirm: true, fingerprint: preview.fingerprint })).plan;
  return (await action('plan.change', { op: 'pause', id: row.id, expectedRevision: row.revision })).plan;
};
const run = async (row, text) => {
  await writeFile(scriptPath, JSON.stringify({ onlySkillRuns: true, steps: [{ text }] }));
  return (await action('plan.change', { op: 'run', id: row.id, confirm: true, fingerprint: (await host.api('plans.run-preview', { id: row.id, workspaceBinding: binding })).fingerprint })).run;
};
const secrets = join(workspace, '.24pa/weixin/secrets.json');
const withoutContext = async () => {
  const original = await readFile(secrets), credentials = JSON.parse(original);
  for (const value of Object.values(credentials.bindings)) delete value.context;
  await writeFile(secrets + '.fixture', JSON.stringify(credentials)); await rename(secrets + '.fixture', secrets); return original;
};
const restore = async original => { await writeFile(secrets + '.fixture', original); await rename(secrets + '.fixture', secrets); };

// C: WeChat is limited and too little validity is left to stand in: the owner still decides.
const limitedText = '微信受限时保存的业务结果。', limited = await plan('回退走查：受限且临近到期');
const originalSecrets = await withoutContext();
let release; modelReply = new Promise(resolve => { release = resolve; });
const limitedRun = await run(limited, limitedText);
await advanceClock(56 * 60000); release(); modelReply = null;
await until(() => detail(limitedRun.id), value => value.run.delivery_status === 'limited', '受限且临近到期');
await restore(originalSecrets);

// A: WeChat is disabled: Feishu stands in and delivers.
const stoodInText = '微信停用期间保存的业务结果。', stoodIn = await plan('回退走查：微信停用期间的结果');
await bindingChange('disable');
const stoodInRun = await run(stoodIn, stoodInText);
await until(() => detail(stoodInRun.id), value => value.run.delivery_status === 'sent', '微信停用期间的结果经飞书送达');
await bindingChange('enable');

// B: an unknown result the owner verified as not received: nothing stands in until the owner chooses.
const verifiedText = '本人核对为未收到的结果。', verified = await plan('回退走查：结果未知由本人核对');
wx.state.sendMode = 'unknown';
const verifiedRun = await run(verified, verifiedText);
const unknown = await until(() => detail(verifiedRun.id), value => value.run.delivery_status === 'unknown', '未知结果');
const out = unknown.deliveries[0].deliveries[0];
await action('plan.delivery', { op: 'review', runId: verifiedRun.id, outboxId: Number(out.outbox_id), fingerprint: out.fingerprint, confirm: true,
  outcome: 'not_sent', evidence: '本人在隔离微信会话核对该时段，没有收到这条结果。' });
await until(() => detail(verifiedRun.id), value => value.run.delivery_status === 'failed' && value.deliveries[0].deliveries[0].outbox.status === 'failed', '本人核对为未收到');

const [a, b, c] = await Promise.all([stoodInRun, verifiedRun, limitedRun].map(row => detail(row.id)));
console.log(JSON.stringify({ url: host.url, root, workspace, binding, clockOffsetMs: 56 * 60000,
  runs: {
    stoodIn: { id: stoodInRun.id, deliveryStatus: a.run.delivery_status, notice: a.deliveries[0].deliveryStatus, fallback: a.deliveries[0].fallback },
    ownerVerified: { id: verifiedRun.id, deliveryStatus: b.run.delivery_status, notice: b.deliveries[0].deliveryStatus, fallback: b.deliveries[0].fallback },
    limitedShortValidity: { id: limitedRun.id, deliveryStatus: c.run.delivery_status, notice: c.deliveries[0].deliveryStatus, fallback: c.deliveries[0].fallback },
  },
  // The plan whose enable preview is walked: a WeChat target, paused, its entry enabled and polling again.
  plans: { enablePreview: { id: stoodIn.id, title: '回退走查：微信停用期间的结果' } },
  boundary: '真实 dsh + SQLite；微信、飞书与模型均为本地桩，无真实账号调用' }, null, 2));
let stopping = false;
const stop = async () => { if (stopping) return; stopping = true; await host.stop(); await llm.close(); await wx.close(); await rm(root, { recursive: true, force: true }); process.exit(0); };
process.once('SIGINT', () => void stop()); process.once('SIGTERM', () => void stop());

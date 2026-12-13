import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { bootHost } from './host.mjs';
import { startMockLlm } from './mock-llm.mjs';
import { DEFAULT_CONFIG } from '../../lib/config.js';

// The child has accepted the control message and flushed its inbox, but the
// model has not been called. Only the isolated host is interrupted here.
const barrierPlugin = `
import { appendFile } from 'node:fs/promises';
export const name = 'pa24-test-budget-barrier';
export const inject = ['sessions'];
export function apply(ctx) {
  ctx.on('agent/created', async ({ agent }) => {
    await agent.ctx.plugin({ name: 'pa24-budget-barrier-scope', apply(scope) {
      scope.on('agent/pre-step', async ({ messages }, next) => {
        const input = messages.find(message => message.content.some(part => part.text?.startsWith('[24PA budget wake:')));
        if (!input) return next();
        if (!await ctx.sessions.flush(agent.session)) throw new Error('测试断点未持久化');
        await appendFile(process.env.PA24_BUDGET_BARRIER, input.id + '\\n');
        return new Promise(() => {});
      });
    } }).await();
  });
}`;

export async function withRecoveredPlan(callback) {
  if (process.env.PA24_E2E_STORAGE !== 'sqlite') throw new Error('计划预算恢复场景仅使用隔离 SQLite 账本。');
  const root = await mkdtemp(join(tmpdir(), 'pa24-scheduled-budget-'));
  const workspace = join(root, 'workspace'), fixture = join(root, 'barrier'), marker = join(root, 'receipts');
  const clock = join(root, 'clock.json'), scriptPath = join(root, 'model.json');
  let host, llm;
  try {
    await mkdir(workspace); await mkdir(fixture); await writeFile(marker, '');
    await writeFile(clock, JSON.stringify({ offsetMs: 86400000 }));
    await writeFile(join(fixture, 'package.json'), JSON.stringify({ name: 'pa24-test-budget-barrier', version: '0.0.0',
      type: 'module', exports: { '.': './index.mjs' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }));
    await writeFile(join(fixture, 'index.mjs'), barrierPlugin);
    await writeFile(join(fixture, 'cordis.patch.yml'), '- insert:\n    - id: pa24-test-budget-barrier\n      name: pa24-test-budget-barrier\n');
    await writeFile(join(workspace, 'AGENTS.md'), '# 定时任务预算恢复验收\n\n```json\n' + JSON.stringify({ ...DEFAULT_CONFIG, storage: 'sqlite',
      enabledWorkers: ['skill', 'digest'], budget: { ...DEFAULT_CONFIG.budget, maxRequests: 1 } }) + '\n```\n');
    await writeFile(scriptPath, JSON.stringify({ onlySkillRuns: true, steps: [
      { tool: { name: 'pa24_work', input: { action: 'skill_resource', resourcePath: 'SKILL.md' } } }, { text: '不应重复执行' },
    ] }));
    llm = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json'), recordInputs: true });
    const env = { PA24_WORKSPACE: workspace, PA24_TRANSPORT: 'fake', DEEPSEEK_BASE_URL: llm.url, DEEPSEEK_API_KEY: 'fixture',
      PA24_BUDGET_BARRIER: marker, PA24_TEST_CLOCK_FILE: clock, NODE_OPTIONS: '--import=' + resolve('tests/helpers/clock-boundary.mjs') };
    const ready = async () => (await host.waitUntil(s => !!s.workspaceBinding && !!s.workspace?.localSessionId)).workspaceBinding;
    host = await bootHost({ env, extraPlugins: [...(process.env.PA24_E2E_EXTRA_PLUGINS ?? '').split(',').filter(Boolean), fixture] });
    let binding = await ready();
    const action = (type, payload) => host.api('action', { type, workspaceBinding: binding, requestId: randomUUID(), ...payload });
    const until = async (read, done) => {
      const end = Date.now() + 30000;
      while (Date.now() < end) { const value = await read(); if (done(value)) return value; await delay(100); }
      throw new Error('预算续办断点超时：' + JSON.stringify(await read()) + JSON.stringify(host.logs()).slice(-4000));
    };
    const name = 'budget-' + randomUUID();
    const markdown = '---\n' + JSON.stringify({ name, description: '预算恢复', metadata: { track: 'agent', tools: ['pa24_work'],
      pa24: { schemaVersion: 1, mode: 'business', parameters: {}, actions: [], expectedResult: '核对记录', completionCriteria: '取得依据' } } }) + '\n---\n读取当前技能说明。';
    const { entry } = await action('skill.change', { op: 'save', displayName: '定时任务预算恢复', markdown });
    await action('workspace.config-update', { config: { extraBusinessSkills: [entry.name] } });
    const skillId = 'managed:' + entry.id;
    await action('skill.change', { op: 'publish', id: skillId, expectedRevision: entry.revision, confirm: true });
    const { plan } = await action('plan.change', { op: 'save', title: '核对次步预算', skillId,
      timing: { type: 'once', at: new Date(Date.now() + 86400000 + 5000).toISOString() }, delivery: { channel: 'none' } });
    const { fingerprint } = await host.api('plans.preview', { id: plan.id, workspaceBinding: binding });
    await action('plan.change', { op: 'enable', id: plan.id, expectedRevision: plan.revision, confirm: true, fingerprint });
    const inspect = () => host.api('plans.inspect', { id: plan.id, workspaceBinding: binding });
    const fired = await until(inspect, value => value.triggers.rows.some(trigger => trigger.run_id));
    const runId = fired.triggers.rows[0].run_id;
    const detail = () => host.api('skills.run', { runId, workspaceBinding: binding });
    const waiting = await until(detail, value => value.run.status === 'waiting' && value.execution.blocks.some(block => block.kind === 'budget'));
    const permit = { requestId: randomUUID(), runId, workId: waiting.run.work_item_id, sessionId: waiting.run.session_id, scope: 'next-model-request', confirm: true };
    const release = () => action('budget.release', permit);
    const results = await Promise.all([release(), release()]);
    const ids = () => readFile(marker, 'utf8').then(value => value.trim().split('\n').filter(Boolean));
    const [nativeId] = await until(ids, value => value.length > 0);
    const hostRoot = host.root;
    host.child.kill('SIGKILL');
    await host.stop({ keepRoot: true });
    host = await bootHost({ env, root: hostRoot, reuseInstalled: true });
    binding = await ready();
    const recovered = await release();
    return await callback({ host, binding, plan, runId, permit, nativeId, recovered, detail, inspect, llm, ids, waiting, results });
  } finally {
    await host?.stop(); await llm?.close(); await rm(root, { recursive: true, force: true });
  }
}

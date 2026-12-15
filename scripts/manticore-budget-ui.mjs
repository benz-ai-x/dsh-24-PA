// Isolated real Loader fixture. Build before starting; no real account calls.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DEFAULT_CONFIG } from '../packages/24pa/lib/config.js';
import { serveUiSession } from '../packages/24pa/scripts/ui-session.mjs';
import { observeBudgetRun } from './ui-observations.mjs';
import { startMockLlm } from '../packages/24pa/tests/helpers/mock-llm.mjs';

await serveUiSession('pa24-budget-ui', async ({ root, workspace, start, cleanup }) => {
  await writeFile(join(workspace, 'AGENTS.md'), '# Isolated budget UI fixture\n\n```json\n' + JSON.stringify({ ...DEFAULT_CONFIG, storage: 'sqlite', enabledWorkers: ['skill','memo'], budget: { ...DEFAULT_CONFIG.budget, maxRequests: 1 } }) + '\n```\n');
  const scriptPath = join(root, 'script.json'); await writeFile(scriptPath, JSON.stringify({ steps: [{ text: '预算界面验收结果：完整输入保留。' }], onlySkillRuns: true }));
  const llm = cleanup.adopt(await startMockLlm({ scriptPath, logPath: join(root, 'requests.json') }), model => model.close());
  const host = await start({ PA24_TRANSPORT: 'fake', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url });
  const binding = (await host.waitUntil(value => !!value.workspaceBinding && !!value.workspace?.localSessionId)).workspaceBinding;
  const markdown = '---\n' + JSON.stringify({ name: 'budget-ui', description: '隔离验收', metadata: { track: 'agent', tools: [], pa24: { schemaVersion: 1, mode: 'local', parameters: {}, actions: [], expectedResult: '返回结果', completionCriteria: '保留原输入' } } }) + '\n---\n\n返回原输入的结果。';
  const created = await host.api('action', { type: 'skill.change', op: 'save', requestId: randomUUID(), workspaceBinding: binding, displayName: '预算界面验收', markdown });
  const id = 'managed:' + created.entry.id;
  await host.api('action', { type: 'skill.change', op: 'publish', requestId: randomUUID(), workspaceBinding: binding, id, expectedRevision: created.entry.revision, confirm: true });
  const states = [];
  for (const expected of ['completed', 'waiting']) {
    const input = { id, versionId: created.entry.draft_version, parameters: {}, workspaceBinding: binding };
    const preview = await host.api('skills.preview', input);
    const { run } = await host.api('action', { type: 'skill.run', ...input, requestId: randomUUID(), fingerprint: preview.fingerprint, confirm: true });
    states.push(await observeBudgetRun(() => host.api('skills.run', { runId: run.id, workspaceBinding: binding }), expected));
  }
  const budget = await host.api('budget', { workspaceBinding: binding });
  const observed = { states, requests: budget.requests, unknownUsage: budget.unknownUsage, unknownCost: budget.unknownCost, releases: budget.releases.length };
  console.log(JSON.stringify(observed));
  return { url: host.url, root, platform: 'local mock only', ...observed };
});

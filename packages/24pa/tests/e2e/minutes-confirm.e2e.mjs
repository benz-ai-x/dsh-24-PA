import { afterEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { routingBoot } from '../helpers/routing-e2e.mjs';

const cleanup = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

const tool = 'mcp__qwennote__get_minutes_transcription';
const recordingId = 'meeting-test-01';
const content = '原话 <script>不可执行</script>。```\n周五准备材料。';
const title = '本地听记确认测试';
const instruction = '把刚读到的项目会议转写留一份本地草稿';
const turnFinished = '本轮确认结束。';

async function provider(control, record) {
  const fixture = await mkdtemp(join(tmpdir(), 'pa24-test-qwen-confirm-'));
  cleanup.push(() => rm(fixture, { recursive: true, force: true }));
  await writeFile(join(fixture, 'package.json'), JSON.stringify({ name: 'pa24-test-qwen-confirm', type: 'module',
    version: '0.0.0', exports: { '.': './index.mjs' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }));
  await writeFile(join(fixture, 'cordis.patch.yml'), '- insert:\n    - id: pa24-test-qwen-confirm\n      name: pa24-test-qwen-confirm\n');
  await writeFile(join(fixture, 'index.mjs'), `
    import { appendFile, readFile } from 'node:fs/promises';
    import { setTimeout as delay } from 'node:timers/promises';
    export function apply(ctx) {
      ctx.on('agent/created', ({ agent }) => {
        agent.ctx.on('user-questions/request', async (request, next) => {
          const mode = await readFile(${JSON.stringify(control)}, 'utf8');
          if (request.agent !== agent) return next();
          const [question] = request.questions;
          await appendFile(${JSON.stringify(record)}, JSON.stringify({ agent: agent.id, question, wait: request.wait }) + '\\n');
          if (mode === 'unavailable') throw Object.assign(new Error('本机没有可回答的会话'), { code: 'NO_PROVIDER' });
          for (;;) {
            const answer = await readFile(${JSON.stringify(control)}, 'utf8');
            if (answer === 'approve' || answer === 'reject') {
              return { answers: [{ id: question.id, selected: [question.intent[answer]] }] };
            }
            await delay(25, undefined, { signal: request.signal });
          }
        }, { prepend: true });
      });
    }
  `);
  return fixture;
}

async function minutesFixture(questionProvider = false) {
  const root = await mkdtemp(join(tmpdir(), 'pa24-minutes-confirm-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const record = join(root, 'questions.jsonl'), control = join(root, 'answer');
  const extraPlugins = [];
  if (questionProvider) {
    await writeFile(record, '');
    await writeFile(control, 'held');
    extraPlugins.push(await provider(control, record));
  }
  const args = { action: 'import_minutes', title, materialType: 'transcript', reference: recordingId, instruction };
  const steps = [
    { tool: { name: tool, input: { minutes_id: recordingId } } },
    { tool: { name: 'pa24_notes', input: args } },
    { text: turnFinished },
  ];
  const script = { steps, minutesSave: [{ includes: instruction, save: true }] };
  const mcpLog = join(root, 'mcp.jsonl');
  const mcp = ({ addPatch }) => addPatch([
    '- id: mcp-manager', '  config:', '    servers:', '      qwennote:',
    '        transport: stdio', '        command: ' + JSON.stringify(process.execPath),
    '        args: ' + JSON.stringify([resolve('tests/helpers/sample-mcp.mjs'), 'qwennote', mcpLog,
      JSON.stringify({ reader: 'get_minutes_transcription', body: { title, transcription: content } })]),
    '        toolLoading: eager',
  ].join('\n'));
  const opened = await routingBoot(cleanup)({ script, config: { extraLocalTools: [tool] }, extraPlugins, beforeBoot: mcp,
    beforeReply: (request, step) => {
      if (step.tool?.name !== 'pa24_notes') return;
      step.tool.input.callId = request.messages.flatMap(row => row.content ?? []).findLast(row => row.type === 'tool_use' && row.name === tool)?.id;
    } });
  const { host, binding, llm, count, rows, scriptPath } = opened;
  const sessionId = (await host.api('snapshot')).workspace.localSessionId;
  const observed = async () => (await readFile(record, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
  const materialCount = () => count('note_material');
  const prompt = text => host.remote('session/prompt', { request: { sessionId, requestId: randomUUID(), mode: 'queue',
    clientTimeZone: 'Asia/Shanghai', content: [{ type: 'text', text }] } });
  const requestApproval = async () => {
    await writeFile(scriptPath, JSON.stringify(script));
    const start = llm.log.length;
    await prompt(instruction);
    return () => llm.log.slice(start);
  };
  const checkDecision = async (decision, events) => {
    await host.waitUntil(() => events().some(row => row.step?.text === turnFinished), { timeoutMs: 30000, label: decision });
    expect(materialCount()).toBe(decision === 'approve' ? 1 : 0);
  };
  const checkSaved = async attempts => {
    const [material] = rows('select draft, source from pa24_note_material');
    expect(JSON.parse(material.draft).transcript).toBe(content);
    expect(JSON.parse(material.source)).toMatchObject({ recordingId, sessionId, originalText: content, kind: 'qwennote' });
    const requests = llm.requests.filter(row => row.minutesSave);
    expect(requests).toHaveLength(attempts);
    expect(requests.every(row => !row.tools.length && !row.lastUserText.includes(content))).toBe(true);
    expect((await host.api('materials', { workspaceBinding: binding, query: title })).matched).toBe(1);
    expect(count('note_version')).toBe(0);
  };
  return { host, llm, sessionId, scriptPath, control, observed, materialCount, prompt, requestApproval, checkDecision, checkSaved };
}

it('真实 DSH 将听记交给官方提问，无应答端和拒绝均不保存，批准后只存本地草稿', async () => {
  const { control, observed, sessionId, materialCount, requestApproval, checkDecision, checkSaved } = await minutesFixture(true);
  const decisions = ['reject', 'unavailable', 'approve'];
  for (const [index, decision] of decisions.entries()) {
    await writeFile(control, decision === 'unavailable' ? decision : 'held');
    const events = await requestApproval();
    let pending;
    for (let tries = 0; tries < 150 && !pending; tries++) {
      pending = (await observed())[index];
      if (!pending && events().some(row => row.step?.text === turnFinished)) break;
      if (!pending) await new Promise(resolve => setTimeout(resolve, 100));
    }
    expect(pending, JSON.stringify(events().map(({tools, toolResults, step}) => ({tools, toolResults, step})))).toBeTruthy();
    expect(pending).toMatchObject({ agent: sessionId, question: { detail: expect.stringContaining(content), intent: { kind: 'approval' } } });
    expect(pending).not.toHaveProperty('wait');
    expect(materialCount()).toBe(0);
    if (decision !== 'unavailable') await writeFile(control, decision);
    await checkDecision(decision, events);
  }
  await checkSaved(decisions.length);
}, 300000);

const playwright = process.env.PA24_E2E_PLAYWRIGHT;
it.skipIf(!playwright)('Chromium 在原会话显示听记纯文本，键盘取消无写入，批准后才保存', async () => {
  const { host, llm, sessionId, scriptPath, materialCount, prompt, requestApproval, checkDecision, checkSaved } = await minutesFixture();
  // The browser may adopt a blank Session under the default preset (#297).
  // Open the original 24PA conversation with a harmless settled turn first.
  const ready = '原24私助会话已准备。';
  await writeFile(scriptPath, JSON.stringify({ steps: [{ text: ready }] }));
  await prompt('打开本地会话');
  await host.waitUntil(() => llm.log.some(row => row.step?.text === ready), { timeoutMs: 15000, label: ready });
  const { chromium } = await import(pathToFileURL(playwright).href);
  const browser = await chromium.launch({ headless: true });
  cleanup.push(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(await host.authenticateBrowser(context), { waitUntil: 'domcontentloaded' });
  const session = page.locator(`[data-row-key="session:${sessionId}"]`);
  const workspaceRow = page.getByRole('treeitem').first();
  await workspaceRow.waitFor();
  const modal = page.getByRole('dialog').first();
  const mask = page.locator('[role="presentation"] > [aria-hidden="true"][class$="_mask"]').first();
  await Promise.race([modal.waitFor({ timeout: 2500 }).catch(() => {}), mask.waitFor({ timeout: 2500 }).catch(() => {})]);
  for (let step = 0; step < 3; step++) {
    const preview = page.getByText('Preview Notice', { exact: true });
    const proceed = page.getByRole('button', { name: 'Continue', exact: true });
    const dismiss = modal.getByRole('button', { name: /Later|Skip|Close|Not now|稍后|跳过|关闭/u }).first();
    if (await preview.isVisible() && await proceed.isVisible()) {
      if (await proceed.isEnabled()) await proceed.click();
      await preview.waitFor({ state: 'hidden' });
    } else if (await dismiss.isVisible()) await dismiss.click();
    else if (await mask.isVisible()) await mask.click({ position: { x: 2, y: 2 } }).catch(() => {});
    else break;
  }
  if (!await session.isVisible()) await workspaceRow.click();
  if (await session.getAttribute('aria-selected') !== 'true') await session.click({ timeout: 6000 }).catch(async error => {
    const state = await page.locator('body').innerText();
    throw new Error(state.slice(-4000) + '\n' + String(error));
  });
  await page.getByText(ready, { exact: true }).waitFor();
  const decisions = ['reject', 'approve'];
  for (const decision of decisions) {
    const events = await requestApproval();
    const card = page.locator('[data-question-key]').filter({ hasText: '保存以下听记为本地草稿？' });
    await card.waitFor({ timeout: 15000 }).catch(async error => {
      const state = (await page.locator('body').innerText()).slice(-3500);
      const trace = events().map(({ toolResults, step }) => ({ toolResults, step }));
      throw new Error(state + '\n' + JSON.stringify(trace) + '\n' + String(error));
    });
    expect(await card.locator('pre').innerText()).toContain(content);
    expect(await card.locator('script').count()).toBe(0);
    expect(materialCount()).toBe(0);
    const choice = card.getByRole('radio', { name: decision === 'approve' ? '保存本地草稿' : '取消' });
    await choice.focus();
    await choice.press('Space');
    const submit = card.getByRole('button', { name: /Submit|提交/iu });
    await submit.focus();
    await submit.press('Enter');
    await card.waitFor({ state: 'hidden' });
    await checkDecision(decision, events);
  }
  await checkSaved(decisions.length);
}, 300000);

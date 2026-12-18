import { afterEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { routingBoot } from '../helpers/routing-e2e.mjs';

const cleanup = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

const tool = 'mcp__qwennote__get_minutes_transcription';
const recordingId = 'meeting-test-01';
const content = '原话 <script>不可执行</script>。```\n周五准备材料。';
const title = '本地听记确认测试';
const instruction = '把刚读到的项目会议转写留一份本地草稿';

async function provider(control, record) {
  const fixture = await mkdtemp(join(tmpdir(), 'pa24-test-qwen-confirm-'));
  cleanup.push(() => rm(fixture, { recursive: true, force: true }));
  await writeFile(join(fixture, 'package.json'), JSON.stringify({ name: 'pa24-test-qwen-confirm', type: 'module',
    version: '0.0.0', exports: { '.': './index.mjs' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }));
  await writeFile(join(fixture, 'cordis.patch.yml'), '- insert:\n    - id: pa24-test-qwen-confirm\n      name: pa24-test-qwen-confirm\n');
  await writeFile(join(fixture, 'index.mjs'), `
    import { appendFile, readFile } from 'node:fs/promises';
    import { setTimeout as delay } from 'node:timers/promises';
    export const inject = ['tools'];
    export function apply(ctx) {
      ctx.effect(() => ctx.tools.register({
        name: ${JSON.stringify(tool)}, description: '受控听记读取',
        parameters: { type: 'object', properties: { minutesId: { type: 'string' } }, required: ['minutesId'] },
        output: { render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
        execute: async ({ minutesId }) => ({ minutesId, accountId: 'isolated-test-account', transcription: ${JSON.stringify(content)}, title: ${JSON.stringify(title)} }),
      }));
      ctx.on('agent/created', ({ agent }) => {
        agent.ctx.on('user-questions/request', async (request, next) => {
          const mode = await readFile(${JSON.stringify(control)}, 'utf8');
          if (request.agent !== agent || mode === 'browser') return next();
          const [question] = request.questions;
          await appendFile(${JSON.stringify(record)}, JSON.stringify({ agent: agent.id, question, wait: request.wait }) + '\\n');
          if (mode === 'unavailable') return next();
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

it('真实宿主交给官方提问，先显示正文，拒绝和无应答端不写草稿，原会话批准才保存', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pa24-minutes-confirm-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const record = join(root, 'questions.jsonl'), control = join(root, 'answer');
  await writeFile(record, '');
  await writeFile(control, 'held');
  const fixture = await provider(control, record);
  const args = { action: 'import_minutes', title, materialType: 'transcript', reference: recordingId, instruction };
  const steps = [
    { tool: { name: tool, input: { minutesId: recordingId } } },
    { tool: { name: 'pa24_notes', input: args } },
    { text: '本轮确认结束。' },
  ];
  const script = { steps, minutesSave: [{ includes: instruction, save: true }] };
  const opened = await routingBoot(cleanup)({ script, config: { extraLocalTools: [tool] }, extraPlugins: [fixture],
    beforeReply: (request, step) => {
      if (step.tool?.name !== 'pa24_notes') return;
      step.tool.input.callId = request.messages.flatMap(row => row.content ?? []).findLast(row => row.type === 'tool_use' && row.name === tool)?.id;
    } });
  const { host, binding, llm, count, rows, scriptPath } = opened;
  const sessionId = (await host.api('snapshot')).workspace.localSessionId;
  const observed = async () => (await readFile(record, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
  const materialCount = () => count('note_material');
  for (const [index, decision] of ['reject', 'unavailable', 'approve'].entries()) {
    await writeFile(control, decision === 'unavailable' ? decision : 'held');
    await writeFile(scriptPath, JSON.stringify(script));
    const start = llm.log.length;
    await host.remote('session/prompt', { request: { sessionId, requestId: randomUUID(), mode: 'queue',
      clientTimeZone: 'Asia/Shanghai', content: [{ type: 'text', text: instruction }] } });
    let pending;
    for (let tries = 0; tries < 150 && !pending; tries++) {
      pending = (await observed())[index];
      if (!pending && llm.log.slice(start).some(row => row.step?.text === '本轮确认结束。')) break;
      if (!pending) await new Promise(resolve => setTimeout(resolve, 100));
    }
    expect(pending, JSON.stringify(llm.log.slice(start).map(({tools, toolResults, step}) => ({tools, toolResults, step})))).toBeTruthy();
    expect(pending).toMatchObject({ agent: sessionId, question: { detail: expect.stringContaining(content), intent: { kind: 'approval' } } });
    expect(pending).not.toHaveProperty('wait');
    expect(materialCount()).toBe(0);
    if (decision !== 'unavailable') await writeFile(control, decision);
    await host.waitUntil(() => llm.log.slice(start).some(row => row.step?.text === '本轮确认结束。'), { timeoutMs: 30000, label: decision });
    expect(materialCount()).toBe(decision === 'approve' ? 1 : 0);
  }
  const [material] = rows('select draft, source from pa24_note_material');
  expect(JSON.parse(material.draft).transcript).toBe(content);
  expect(JSON.parse(material.source)).toMatchObject({ recordingId, sessionId, originalText: content, kind: 'qwennote' });
  expect(llm.requests.filter(row => row.minutesSave)).toHaveLength(3);
  expect(llm.requests.filter(row => row.minutesSave).every(row => !row.tools.length && !row.lastUserText.includes(content))).toBe(true);
  expect((await host.api('materials', { workspaceBinding: binding, query: title })).matched).toBe(1);
  expect(count('note_version')).toBe(0);
}, 300000);

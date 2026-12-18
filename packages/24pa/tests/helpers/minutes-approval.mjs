import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function minutesApprovalProvider(fixture, control, record) {
  await mkdir(fixture, { recursive: true });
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

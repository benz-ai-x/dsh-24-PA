import { vi } from 'vitest';

export const creation = (summary, selector = '', mapping = '') => ({ intent: 'create_event', summary, selector, mapping });

/** Replace only the host's one-shot model, keeping the routing tool and ledger real. */
export function scriptedCalendarModel(f, answer = creation('项目讨论')) {
  const get = f.ctx.get;
  const stream = vi.fn(async function* (input) {
    if (!input.system.includes('PA24_CALENDAR_INTENT_V1')) return yield* get('llm').stream(input);
    const response = typeof answer === 'function' ? await answer(f, input) : answer;
    yield { type: 'block-end', block: { type: 'text', text: typeof response === 'string' ? response : JSON.stringify(response) } };
    yield { type: 'usage', usage: { inputTokens: 40, outputTokens: 16 } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  });
  f.ctx.get = name => name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'fixture', model: 'one-shot' }) }
    : name === 'llm' ? { stream } : get(name);
  return stream;
}

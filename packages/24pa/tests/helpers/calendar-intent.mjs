import { vi } from 'vitest';
import { modelResponse } from './routing-runtime.mjs';

export const creation = (summary, selector = '', mapping = '') => ({ intent: 'create_event', summary, selector, mapping });

/** Replace only the host's one-shot model, keeping the routing tool and ledger real. */
export function scriptedCalendarModel(f, answer = creation('项目讨论')) {
  const get = f.ctx.get;
  const stream = vi.fn(async function* (input) {
    if (!input.system.includes('PA24_CALENDAR_INTENT_V1')) return yield* get('llm').stream(input);
    const response = typeof answer === 'function' ? await answer(f, input) : answer;
    yield* modelResponse(response);
  });
  f.ctx.get = name => name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'fixture', model: 'one-shot' }) }
    : name === 'llm' ? { stream } : get(name);
  return stream;
}

import { attachWriteFixtures, calendarWriteFixture, readFixture } from './read-intent.mjs';
import { vi } from 'vitest';
import { modelResponse } from './routing-runtime.mjs';

export const creation = (summary, selector = '', mapping = '') => ({ intent: 'create_event', summary, selector, mapping });

/** Replace only the host's one-shot model, keeping the routing tool and ledger real. */
export function scriptedCalendarModel(f, answer = creation('项目讨论')) {
  const get = f.ctx.get;
  const stream = vi.fn(async function* (input) {
    if (!input.system.includes('PA24_READ_INTENT_V1')) return yield* get('llm').stream(input);
    if (typeof answer === 'string' || Array.isArray(answer?.items)) return yield* modelResponse(answer);
    const { message } = JSON.parse(input.messages[0].content[0].text);
    const fixture = readFixture(message);
    const requested = fixture.items.some(row => row.kind !== 'other') ? fixture : { items:[{ kind:'calendar_write', quote:message }] };
    const parts = [];
    for (const item of requested.items) {
      if (item.kind !== 'calendar_write' || item.write?.action && item.write.action !== 'calendar_create') {
        parts.push(item);
        continue;
      }
      const legacy = { ...input, system:'PA24_CALENDAR_INTENT_V1',
        messages:[{ role:'user', content:[{ type:'text', text:JSON.stringify({ message, item:item.quote }) }] }] };
      const reply = typeof answer === 'function' ? await answer(f, legacy) : answer;
      const write = calendarWriteFixture(item.quote, reply);
      const { write:_prior, ...rest } = item;
      parts.push(write ? { ...rest, write } : rest);
    }
    yield* modelResponse(attachWriteFixtures({ items:parts }, row => row.write));
  });
  f.ctx.get = name => name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'fixture', model: 'one-shot' }) }
    : name === 'llm' ? { stream } : get(name);
  return stream;
}

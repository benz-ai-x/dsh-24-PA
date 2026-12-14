import type { PaConfig } from './config.js';
import type { DshContext } from './host.js';
import type { Repos } from './repo.js';
import { budgetHash, budgetUsage, type BudgetUsage } from './model-budget.js';

interface Workspace {
  repos: Pick<Repos, 'modelBudget'>;
  binding: string;
  config: Pick<PaConfig, 'storage' | 'ownerOpenId' | 'budget' | 'timeZone'>;
}
interface Route { provider: string; model: string; reasoningEffort?: string }
type Chunk =
  | { type: 'block-start'; blockType: string }
  | { type: 'text-delta' | 'reasoning-delta' | 'tool-call-delta' }
  | { type: 'block-end'; block: { type: string; text?: string } }
  | { type: 'usage'; usage: BudgetUsage }
  | { type: 'finish'; reason: { kind: string } };
interface Llm {
  stream(options: Route & {
    system: string; messages: { role: 'user'; content: { type: 'text'; text: string }[] }[];
    maxTokens: number; signal: AbortSignal;
  }): AsyncIterable<Chunk>;
}

const messages = {
  changed: '工作区或预算已变化，请重新核对需求。',
  budget: '当前预算不允许调用模型。请检查「模型与预算」或手动办理。',
  cancelled: '已取消本次需求理解。',
  timeout: '理解需求超时。请稍后重试或手动办理。',
  unavailable: '暂时无法通过模型理解需求。请重试或手动办理。',
};
export class RequirementModelError extends Error {
  constructor(readonly code: keyof typeof messages) { super(messages[code]); }
}

// Retain only public numeric counters, even if a provider attaches diagnostics.
function counters(raw: BudgetUsage) {
  const { inputTokens, outputTokens, totalTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens } = raw;
  return budgetUsage({ inputTokens, outputTokens, totalTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens });
}

async function readText(stream: AsyncIterable<Chunk>, signal: AbortSignal, report: (usage: BudgetUsage | null) => void) {
  let text = '', complete = false;
  for await (const chunk of stream) {
    signal.throwIfAborted();
    if (complete) throw new RequirementModelError('unavailable');
    switch (chunk.type) {
      case 'text-delta': case 'reasoning-delta': break; // block-end has the complete block.
      case 'block-start':
        if (!['text', 'reasoning'].includes(chunk.blockType)) throw new RequirementModelError('unavailable');
        break;
      case 'block-end':
        if (chunk.block.type === 'reasoning') break;
        if (chunk.block.type !== 'text' || typeof chunk.block.text !== 'string') throw new RequirementModelError('unavailable');
        text += chunk.block.text;
        if (text.length > 32_768) throw new RequirementModelError('unavailable');
        break;
      case 'usage': report(counters(chunk.usage)); break;
      case 'finish':
        if (chunk.reason.kind !== 'stop') throw new RequirementModelError('unavailable');
        complete = true;
        break;
      default: throw new RequirementModelError('unavailable');
    }
  }
  if (!complete || !text.trim()) throw new RequirementModelError('unavailable');
  return text;
}

/** One isolated host request. No conversation, tools, retries or permission
 * arguments. The caller must validate the returned text as untrusted input. */
export function requirementModel(host: Pick<DshContext, 'get'>, context: () => Workspace | null) {
  return async (system: string, input: string, cancel?: AbortSignal): Promise<string> => {
    const timeout = AbortSignal.timeout(45_000);
    const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout;
    try {
      signal.throwIfAborted();
      const workspace = context();
      if (!workspace?.binding || workspace.config.storage !== 'sqlite') throw new RequirementModelError('changed');
      const { repos: { modelBudget }, config, binding } = workspace;
      const signature = (value: Workspace['config']) => budgetHash([value.ownerOpenId, value.timeZone, value.budget]);
      const expected = signature(config);
      const check = () => {
        signal.throwIfAborted();
        const current = context();
        if (current?.binding !== binding || current.repos.modelBudget !== modelBudget || signature(current.config) !== expected)
          throw new RequirementModelError('changed');
      };
      const route: Route | undefined = host.get('agentDefaultModel')?.currentSelection();
      const llm: Llm | undefined = host.get('llm');
      if (!route?.provider || !route.model || !llm?.stream) throw new RequirementModelError('unavailable');
      const { provider, model, reasoningEffort } = route;
      const reservation = await modelBudget.reserveRequirement(config.budget, config.timeZone, { provider, model });
      if (!reservation) throw new RequirementModelError('budget');
      let dispatched = false, completed = false, usage: BudgetUsage | null = null;
      let abort: (() => void) | undefined;
      let text: string;
      try {
        check();
        dispatched = true;
        const stream = llm.stream({ provider, model, reasoningEffort, system, signal, maxTokens: 4096,
          messages: [{ role: 'user', content: [{ type: 'text', text: input }] }] });
        // A provider that ignores AbortSignal must not hold the workspace lease.
        signal.throwIfAborted();
        const stopped = new Promise<never>((_, reject) => {
          abort = () => reject(signal.reason);
          signal.addEventListener('abort', abort, { once: true });
        });
        text = await Promise.race([readText(stream, signal, value => { usage = value; }), stopped]);
        completed = true;
      } finally {
        if (abort) signal.removeEventListener('abort', abort);
        await modelBudget.settleRequirement(reservation, dispatched ? { usage, completed } : null);
      }
      check();
      return text;
    } catch (error) {
      if (signal.aborted) throw new RequirementModelError(cancel?.aborted ? 'cancelled' : 'timeout');
      if (error instanceof RequirementModelError) throw error;
      throw new RequirementModelError('unavailable');
    }
  };
}

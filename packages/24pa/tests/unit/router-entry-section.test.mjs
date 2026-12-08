import { afterEach, describe, expect, it } from 'vitest';
import { Context } from '@deepseek-ai/cordis';
import { renderPrompt } from '@deepseek-ai/dsh-system-prompt';
import { apply } from '../../lib/tools.js';
import { LEAD_SECTIONS, ROUTER_ENTRY_SECTION } from '../../lib/prompts.js';
import { installToolRuntime, mountAgentScope } from '../helpers/tool-runtime.mjs';

const contexts = [];
afterEach(async () => { for (const ctx of contexts.splice(0)) await ctx.fiber.dispose(); });

async function fixture(entryText) {
  const ctx = new Context(); contexts.push(ctx); await installToolRuntime(ctx);
  const runtime = { skillRuns: { codingTools: async () => null }, businessToolPolicy: () => null, roleForToolMount: () => null,
    configFor: () => ({}), noteExtraToolResolution: () => {}, providerAvailable: () => false, workspaceRulesSection: () => '', routerEntryTools: () => [], routerEntrySection: () => entryText };
  // The production agent plugin beside the real Host prompt registry and scope chain.
  apply({ ...ctx, get: () => runtime, effect: fn => ctx.effect(fn), tools: ctx.tools, systemPrompt: ctx.systemPrompt, on: () => {} });
  const agent = await mountAgentScope(ctx, { id: 'lead', session: { id: 'lead', header: { cwd: '/fixture', agentPreset: 'pa24' }, ownEvents: () => [] } });
  return async () => renderPrompt(await ctx.systemPrompt.assemble({ scope: agent, signal: new AbortController().signal }));
}

const heading = section => section.text.split('\n')[0];

describe('隔离消息入口的路由说明分节', () => {
  it('入口打开时路由说明进入系统提示：紧跟协作规则、排在业务领域之前，正文逐字不变', async () => {
    const rendered = await (await fixture(ROUTER_ENTRY_SECTION.text))();
    expect(rendered).toContain(ROUTER_ENTRY_SECTION.text);
    const at = name => rendered.indexOf(heading(LEAD_SECTIONS.find(section => section.name === name)));
    const router = rendered.indexOf(heading(ROUTER_ENTRY_SECTION));
    expect(at('24pa-coordination')).toBeLessThan(router);
    expect(router).toBeLessThan(at('24pa-business-domains'));
  });
  it('入口关着（产品默认）：渲染结果不含路由说明，pa24_route 在系统提示里无处出现，其余分节照常', async () => {
    const rendered = await (await fixture(''))();
    expect(rendered).not.toContain(heading(ROUTER_ENTRY_SECTION));
    expect(rendered).not.toContain('pa24_route');
    for (const section of LEAD_SECTIONS) expect(rendered).toContain(heading(section));
  });
});

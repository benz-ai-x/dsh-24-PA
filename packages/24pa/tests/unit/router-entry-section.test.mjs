import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Context } from '@deepseek-ai/cordis';
import { renderPrompt } from '@deepseek-ai/dsh-system-prompt';
import { apply } from '../../lib/tools.js';
import { LEAD_SECTIONS, ROUTER_ENTRY_SECTION } from '../../lib/prompts.js';
import { installToolRuntime, mountAgentScope } from '../helpers/tool-runtime.mjs';
import { routingFixture } from '../helpers/routing-runtime.mjs';
import { installBusinessSkill } from '../helpers/superagent-dispatch.mjs';

const contexts = [];
afterEach(async () => { for (const ctx of contexts.splice(0)) await ctx.fiber.dispose(); });

async function fixture(entryText) {
  const ctx = new Context(); contexts.push(ctx); await installToolRuntime(ctx);
  const runtime = { skillRuns: { codingTools: async () => null }, toolAuthority: { businessToolPolicy: () => null, roleForToolMount: () => null,
    configFor: () => ({}), noteExtraToolResolution: () => {}, providerAvailable: () => false, workspaceRulesSection: () => '', routerEntryTools: () => [], routerEntrySection: () => entryText } };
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

// The Lead can only name what it is shown: the list of what may be dispatched to is read from the
// configuration at every request (#350).
describe('路由提示段里的可分派执行方', () => {
  it('按当前配置列出启用中的专业 Worker 和放行的受管业务 Skill（Skill 名、说明、参数）；配置一改就跟着改，Skill 被禁用也不再列出', async () => {
    const f = await routingFixture({ router: true, config: { enabledWorkers: ['memo', 'tasks', 'skill'] } });
    try {
      const allowed = await installBusinessSkill(f.rt, { parameters: { sourceId: { type: 'string', required: true }, limit: { type: 'integer' } } });
      const other = await installBusinessSkill(f.rt, { name: 'weekly-rollup', displayName: '本周汇总' });
      const listed = () => f.rt.toolAuthority.routerEntrySection().slice(ROUTER_ENTRY_SECTION.text.length);
      // The instructions come first and do not change; what follows is read from the configuration at each request.
      expect(listed()).toBe('\n可分派的执行方（按当前配置）：\n- 专业 Worker：memo（备忘整理）、tasks（待办管理）');
      await f.rt.workspacePreferences.update({ extraBusinessSkills: [allowed.entry.name] });
      expect(listed()).toBe([
        '', '可分派的执行方（按当前配置）：',
        '- 专业 Worker：memo（备忘整理）、tasks（待办管理）',
        `- 受管业务 Skill：${allowed.entry.name}（到期待办）——列出到期待办；参数：sourceId（string，必填）、limit（integer）`,
      ].join('\n'));
      // A role switched off, a Skill allowed: the next request shows both.
      await f.rt.workspacePreferences.update({ enabledWorkers: ['tasks', 'skill'], extraBusinessSkills: [allowed.entry.name, other.entry.name] });
      expect(listed()).toContain('- 专业 Worker：tasks（待办管理）\n');
      expect(listed()).toContain(`\n  ${other.entry.name}（本周汇总）——列出到期待办；参数：无`);
      // With the Skill worker switched off no Skill may be dispatched, so none is offered.
      await f.rt.workspacePreferences.update({ enabledWorkers: ['tasks'], extraBusinessSkills: [allowed.entry.name] });
      expect(listed()).toBe('\n可分派的执行方（按当前配置）：\n- 专业 Worker：tasks（待办管理）');
      // A Skill the owner disables leaves what the Lead is shown.
      await f.rt.workspacePreferences.update({ enabledWorkers: ['tasks', 'skill'], extraBusinessSkills: [allowed.entry.name] });
      await f.rt.workspaceSkills.change({ requestId: randomUUID(), workspaceBinding: f.rt.workspaceBinding, op: 'disable', id: `managed:${allowed.entry.id}`, expectedRevision: allowed.entry.revision });
      expect(f.rt.toolAuthority.routerEntrySection()).not.toContain(allowed.entry.name);
    } finally { await f.cleanup(); }
  });

  it('入口关着（产品默认）：没有路由说明，也没有可分派清单', async () => {
    const f = await routingFixture({ router: false, config: { enabledWorkers: ['memo', 'skill'], extraBusinessSkills: ['pa24-x'] } });
    try { expect(f.rt.toolAuthority.routerEntrySection()).toBe(''); } finally { await f.cleanup(); }
  });
});


import type { DshAgent, DshContext, ToolDefinition, ToolRegistry } from './host.js';

// DSH calls this guard before dispatch and emits tools/result with the same
// execution object. A denial string alone is not evidence of non-dispatch.
const deniedMessages = new WeakSet<object>();
export const messageDeniedBeforeDispatch = (call: object) => deniedMessages.has(call);

export interface BusinessToolPolicy {
  allow: readonly string[];
  active: boolean;
  /** An immutable upper bound for a routed Worker, loaded once when the native session mounts. */
  pinnedTools?(): Promise<readonly string[]>;
}

/** Host restrict() exempts registrations on the Agent itself. Keep the
 * model catalog and the final execution guard on the same business policy.
 * Since dsh 0.2.3-alpha.3 the catalog is a root tool registry: the host hands
 * it each scope's registrations and reads the entries a scope sees, while
 * dispatch and logging stay with the host's tools.execute(). The root here
 * wraps the host's native registry and leaves out entries outside the policy. */
export async function mountBusinessToolScope(host: DshContext, agent: DshAgent,
  policy: (agent: DshAgent | undefined) => BusinessToolPolicy | null): Promise<void> {
  const loader = host.get('loader') as { import(name: string, base: string, options: object): Promise<{ NativeToolRegistry: new (label?: string) => ToolRegistry }> } | null;
  if (!agent.ctx || !loader?.import) throw new Error('业务会话缺少宿主工具装配接口。');
  const { NativeToolRegistry } = await loader.import('@deepseek-ai/dsh-tool-registry-native', import.meta.url, {});
  if (typeof NativeToolRegistry !== 'function') throw new Error('业务会话需要宿主的原生工具注册表。');
  const pinned = await policy(agent)?.pinnedTools?.();
  await agent.ctx.plugin({ name: 'pa24-business-tool-scope', inject: ['tools'], apply(scope: DshContext) {
    if (!scope.tools.guard || !scope.tools.setRoot) throw new Error('业务会话需要宿主的工具执行门禁，未开放业务入口。');
    const native = new NativeToolRegistry('pa24-business-tool-scope');
    const allowed = (scopeAgent: DshAgent | undefined, name: string) => {
      const current = policy(scopeAgent);
      return current?.active === true && current.allow.includes(name) && (!pinned || pinned.includes(name));
    };
    const listed = (tool: ToolDefinition) => allowed(agent, tool.name);
    scope.tools.guard(exec => {
      if (allowed(exec.agent, exec.name)) return;
      if (exec.name === 'send_message') deniedMessages.add(exec);
      return '该工具不在当前业务会话授权范围内。';
    });
    scope.tools.setRoot({
      register: tool => native.register(tool),
      include: registry => native.include(registry),
      get: (name, viewer) => {
        const tool = native.get(name, viewer);
        return tool !== undefined && listed(tool) ? tool : undefined;
      },
      getAll: viewer => native.getAll(viewer).filter(listed),
    });
  } }).await();
}

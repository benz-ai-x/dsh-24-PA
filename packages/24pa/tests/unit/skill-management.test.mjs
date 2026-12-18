import { describe, expect, it, vi } from 'vitest';
import { SkillCatalog } from '../../lib/skills.js';
import { SkillManagement } from '../../lib/skill-management.js';
import { registerPanel } from '../../lib/panel.js';
import { WorkspaceExecution } from '../../lib/workspace-execution.js';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseSkillMarkdown } from '../../lib/skill-package.js';

const personal = (name = 'digest-morning') => ({ name, description: '个人说明\n第二行', content: '工作区正文 <script>never()</script>', source: 'project-dsh', provider: 'filesystem', path: '/workspace/.dsh/skills/' + name + '.md', metadata: { track: 'agent', tools: ['pa24_memory'], params: { query: 'A: B' } }, invocation: { modelInvocable: false, userInvocable: true } });
function setup(options = {}) {
  const state = { binding: 'workspace-a', cwd: '/workspace', enabled: false, allowed: [], definition: personal(), ...options };
  const registry = {
    snapshot: vi.fn(async () => ({ skills: [state.definition, { ...personal('user-global'), source: 'user-dsh' }], complete: true })),
    list: vi.fn(async () => [state.definition]),
    get: vi.fn(async () => state.definition),
    ...options.registry,
  };
  const catalog = new SkillCatalog(null, () => state.cwd, () => '本地接入指南');
  const manager = new SkillManagement({ registry: options.noRegistry ? null : registry, builtins: () => catalog.builtinAll(), context: () => state, plans: options.plans ?? (async () => [{ id: 'plan-1', kind: 'morning', skill: 'digest-morning', status: 'active' }]) });
  return { manager, registry, state };
}

describe('Skill 管理读取与导出', () => {
  it('无效名称和非工作区来源不触发宿主目录查询', async () => {
    const { manager, registry } = setup();
    for (const id of ['project-dsh:', 'project-dsh:x--y', 'project-dsh:Legacy', 'user-dsh:valid-skill']) {
      await expect(manager.inspect(id, 'workspace-a')).rejects.toThrow(/来源或名称无效/);
    }
    expect(registry.get).not.toHaveBeenCalled();
  });

  it('采纳核对实际包与已查看定义，原生发现缓存未刷新也不能复制改动后的正文', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pa24-adopt-'));
    try {
      const dir = join(root, '.dsh/skills/example'); await mkdir(dir, { recursive: true });
      const path = join(dir, 'SKILL.md'), text = '---\nname: example\ndescription: 示例\n---\n原始正文';
      await writeFile(path, text);
      const { manager } = setup({ cwd: root, definition: { ...parseSkillMarkdown(text), source: 'project-dsh', provider: 'filesystem', path } });
      const row = (await manager.list('workspace-a')).entries.find(row => row.source === 'project-dsh');
      const detail = await manager.inspect(row.id, 'workspace-a');
      expect((await manager.capture(row.id, detail.fingerprint, 'workspace-a')).files).toHaveLength(1);
      await writeFile(path, text.replace('原始正文', '新的未审查行为'));
      await expect(manager.capture(row.id, detail.fingerprint, 'workspace-a')).rejects.toThrow(/源文件.*不一致/);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('内置原件、同名工作区定义、persona、向导分开；只读取本工作区', async () => {
    const { manager, registry } = setup();
    const result = await manager.list('workspace-a');
    expect(result.discovery).toBe('complete');
    const sameName = result.entries.filter(row => row.name === 'digest-morning');
    expect(sameName.map(row => row.source)).toEqual(['builtin', 'project-dsh']);
    expect(result.entries.some(row => row.name === 'user-global')).toBe(false);
    expect(result.entries.some(row => row.type === 'persona')).toBe(true);
    expect(result.entries.some(row => row.type === 'setup')).toBe(true);
    expect(registry.get).toHaveBeenCalledTimes(1);
    const original = await manager.inspect(sameName[0].id, 'workspace-a');
    const custom = await manager.inspect(sameName[1].id, 'workspace-a');
    expect(original.content).not.toBe(custom.content);
    expect(custom.content).toContain('工作区正文');
    expect(custom.plans).toEqual([{ id: 'plan-1', kind: 'morning', status: 'active' }]);
    expect(custom.restrictions.join(' ')).toContain('尚未列入');
  });

  it('发现失败、正文失败、没有 registry、旧宿主完整性未知分别显示', async () => {
    const failedDiscovery = setup({ registry: { snapshot: async () => { throw Error('扫描中断'); } } });
    const partial = await failedDiscovery.manager.list('workspace-a');
    expect(partial).toMatchObject({ discovery: 'partial', discoveryError: '扫描中断' });
    expect(partial.entries.length).toBeGreaterThan(0);
    const failedBody = setup({ registry: { get: async () => { throw Error('正文不可读'); } } });
    expect((await failedBody.manager.list('workspace-a')).entries.find(row => row.source === 'project-dsh')).toMatchObject({ status: 'error', error: '正文不可读' });
    expect((await setup({ noRegistry: true }).manager.list('workspace-a')).discovery).toBe('unavailable');
    expect((await setup({ registry: { snapshot: undefined } }).manager.list('workspace-a')).discovery).toBe('unknown');
  });

  it('一次完整读取导出原 metadata、正文及 invocation；指纹不是持久版本', async () => {
    const { manager, registry, state } = setup();
    const row = (await manager.list('workspace-a')).entries.find(row => row.source === 'project-dsh');
    registry.get.mockClear();
    const detail = await manager.inspect(row.id, 'workspace-a');
    expect(registry.get).toHaveBeenCalledTimes(1);
    const file = await manager.exportMarkdown(row.id, detail.fingerprint, 'workspace-a');
    expect(registry.get).toHaveBeenCalledTimes(2);
    expect(file.filename).toBe('digest-morning.md');
    const frontmatter = JSON.parse(file.content.split('\n---\n')[0].slice(4));
    expect(frontmatter).toMatchObject({ name: state.definition.name, description: state.definition.description, metadata: state.definition.metadata, 'disable-model-invocation': true, 'user-invocable': true });
    expect(file.content).toContain(state.definition.content);
    expect(file.content).not.toContain('/workspace/');
  });

  it('内容、文件位置或来源变化不导出旧选择；旧工作区不能发起读取', async () => {
    const { manager, state, registry } = setup();
    const row = (await manager.list('workspace-a')).entries.find(row => row.source === 'project-dsh');
    const detail = await manager.inspect(row.id, 'workspace-a');
    state.definition = { ...state.definition, content: 'changed' };
    await expect(manager.exportMarkdown(row.id, detail.fingerprint, 'workspace-a')).rejects.toThrow('已变更');
    state.definition.path = '/workspace/.dsh/skills/new/SKILL.md';
    await expect(manager.inspect(row.id, 'workspace-a')).rejects.toThrow('来源已变更');
    state.definition.source = 'runtime';
    await expect(manager.inspect(row.id, 'workspace-a')).rejects.toThrow('来源已变更');
    registry.get.mockClear(); state.binding = 'workspace-b';
    await expect(manager.list('workspace-a')).rejects.toThrow('工作区已切换');
    await expect(manager.inspect(row.id, 'workspace-a')).rejects.toThrow('工作区已切换');
    expect(registry.get).not.toHaveBeenCalled();
  });

  it('不接收任意路径或其他来源；计划读取失败不冒充没有关联', async () => {
    const { manager } = setup({ plans: async () => { throw Error('账本暂不可读'); } });
    for (const id of ['/etc/passwd', 'project-dsh:../../secret:x', 'user-dsh:private:x']) await expect(manager.inspect(id, 'workspace-a')).rejects.toThrow();
    const detail = await manager.inspect('builtin:worker-persona-memo', 'workspace-a');
    expect(detail).toMatchObject({ plans: null, plansError: '账本暂不可读', type: 'persona' });
    expect(detail.restrictions.join(' ')).toContain('不作为普通任务');
  });

  it('内置与扁平工作区文件均为真实单文件包，清单和正文不泄露服务器路径', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pa24-package-content-flat-'));
    try {
      const path = join(root, '.dsh/skills/example.md'), text = '---\nname: example\ndescription: 单文件示例\n---\n只读正文';
      await mkdir(dirname(path), { recursive: true }); await writeFile(path, text);
      const definition = { ...parseSkillMarkdown(text), source: 'project-dsh', provider: 'filesystem', path };
      const { manager, registry } = setup({ cwd: root, definition });
      const row = (await manager.list('workspace-a')).entries.find(row => row.source === 'project-dsh');
      for (const detail of [await manager.inspect('builtin:digest-morning', 'workspace-a'), await manager.inspect(row.id, 'workspace-a')]) {
        const input = { id: detail.id, fingerprint: detail.fingerprint, workspaceBinding: 'workspace-a' };
        const manifest = await manager.packageContent(input);
        expect(manifest).toMatchObject({ source: detail.source, snapshot: 'current-read', bytes: manifest.bytes, workspaceBinding: 'workspace-a' });
        expect(manifest.files.map(file => file.path)).toEqual(['SKILL.md']);
        expect(manifest.packageHash).toMatch(/^[0-9a-f]{64}$/);
        const file = await manager.packageContent({ ...input, packageHash: manifest.packageHash, path: 'SKILL.md' });
        expect(file).toMatchObject({ path: 'SKILL.md', packageBytes: manifest.bytes, preview: { kind: 'text', truncated: false } });
        expect(file.preview.content).toContain(detail.content.trim());
        expect(JSON.stringify(file)).not.toContain(root); expect(JSON.stringify(file)).not.toContain('resourceBase');
      }
      registry.get.mockClear();
      await expect(manager.packageContent({ id: row.id, fingerprint: 'stale', workspaceBinding: 'workspace-a' })).rejects.toThrow(/变更/);
      expect(registry.get).toHaveBeenCalledTimes(1); registry.get.mockClear();
      await expect(manager.packageContent({ id: row.id, fingerprint: 'stale', workspaceBinding: 'old-workspace' })).rejects.toThrow(/工作区/);
      expect(registry.get).not.toHaveBeenCalled();
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('目录包包含真实资源；资源单独变化使旧清单和文件请求冲突，不回落到新内容', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pa24-package-content-tree-'));
    try {
      const dir = join(root, '.dsh/skills/example'), path = join(dir, 'SKILL.md'), resource = join(dir, 'references/data.txt');
      const text = '---\nname: example\ndescription: 目录示例\n---\n读取静态资料';
      await mkdir(join(dir, 'references'), { recursive: true }); await writeFile(path, text); await writeFile(resource, '资源 A');
      const definition = { ...parseSkillMarkdown(text), source: 'project-dsh', provider: 'filesystem', path };
      const { manager } = setup({ cwd: root, definition });
      const row = (await manager.list('workspace-a')).entries.find(row => row.source === 'project-dsh');
      const detail = await manager.inspect(row.id, 'workspace-a'), input = { id: row.id, fingerprint: detail.fingerprint, workspaceBinding: 'workspace-a' };
      const manifest = await manager.packageContent(input);
      expect(manifest.files.map(file => file.path)).toEqual(['references/data.txt', 'SKILL.md']);
      expect((await manager.packageContent({ ...input, packageHash: manifest.packageHash })).packageHash).toBe(manifest.packageHash);
      expect((await manager.packageContent({ ...input, packageHash: manifest.packageHash, path: 'references/data.txt' })).preview.content).toBe('资源 A');
      await writeFile(resource, '资源 B');
      await expect(manager.packageContent({ ...input, packageHash: manifest.packageHash })).rejects.toThrow(/资源已变化/);
      await expect(manager.packageContent({ ...input, packageHash: manifest.packageHash, path: 'references/data.txt' })).rejects.toThrow(/资源已变化/);
      const current = await manager.packageContent(input);
      expect(current.packageHash).not.toBe(manifest.packageHash);
      expect((await manager.packageContent({ ...input, packageHash: current.packageHash, path: 'references/data.txt' })).preview.content).toBe('资源 B');
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('面板真实路由读取、查看与导出共用工作区只读边界，无业务动作', async () => {
    const { manager } = setup();
    const executions = new WorkspaceExecution();
    let route;
    const runtime = { workspaceSkills: { management: manager }, inspectWorkspace: fn => executions.read(fn), delegate: vi.fn(), digestRunNow: vi.fn(), updateWorkspaceConfig: vi.fn() };
    registerPanel({ effect: fn => fn(), connection: { fetch: { register: value => { route = value; } } } }, runtime, runtime);
    const call = async (endpoint, payload) => (await route.fetch(new Request('http://localhost/api/24pa', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json();
    const catalog = await call('skills.catalog', { workspaceBinding: 'workspace-a' });
    expect(catalog.ok).toBe(true);
    const detail = await call('skills.inspect', { workspaceBinding: 'workspace-a', id: 'builtin:digest-morning' });
    expect(detail.ok).toBe(true);
    const file = await call('skills.export', { workspaceBinding: 'workspace-a', id: detail.value.id, fingerprint: detail.value.fingerprint });
    expect(file.value.content).toContain('digest-morning');
    const input = { workspaceBinding: 'workspace-a', id: detail.value.id, fingerprint: detail.value.fingerprint };
    const manifest = await call('skills.package-content', input);
    expect(manifest.ok).toBe(true); expect(manifest.value.files).toHaveLength(1); expect(manifest.value.files[0].content).toBeUndefined();
    const preview = await call('skills.package-content', { ...input, packageHash: manifest.value.packageHash, path: 'SKILL.md' });
    expect(preview.ok).toBe(true); expect(preview.value.preview.content).toContain('digest-morning');
    expect((await call('skills.package-content', { ...input, workspaceBinding: 'stale-binding' })).ok).toBe(false);
    expect((await call('skills.catalog', {})).ok).toBe(false);
    for (const method of ['delegate', 'digestRunNow', 'updateWorkspaceConfig']) expect(runtime[method]).not.toHaveBeenCalled();
  });
});

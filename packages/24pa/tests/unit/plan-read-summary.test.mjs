import { expect, it, vi } from 'vitest';
import { planReadSummary } from '../../lib/ontology-sources.js';
import { sourceIdentityKey, SourceRegistry } from '../../lib/source-registry.js';
import { sourceScopeFingerprint } from '../../lib/source-config.js';

function fixture() {
  const registry = new SourceRegistry({ connectionHash: () => 'original', probe: vi.fn() });
  const identity = { platform: 'feishu', authority: 'app', ownerId: 'owner' };
  const entry = { id: 'private', name: '个人待办', platform: 'feishu', domain: 'todo', ownerId: 'owner',
    access: 'read', resourceId: 'primary', resourceKind: 'tasklist', enabled: true, revision: 1, evidence: {
      identity, resource: { id: 'private-list', kind: 'tasklist' }, state: 'verified', capabilities: { read: 'allowed' },
    } };
  registry.list = vi.fn(async () => ({ entries: [entry] }));
  const target = { domain: 'todo', sourceId: 'private', platform: 'feishu', resource: entry.evidence.resource,
    connectionHash: 'original', identityKey: sourceIdentityKey(identity), registrationRevision: 1, scopeHash: sourceScopeFingerprint(entry) };
  const run = { read_scope: { version: 1, complete: true, targets: [target] },
    snapshot: { plan: { authorization: { targets: [{ target: { sourceId: 'not-read' } }] } } } };
  return { run, registry, entry, target };
}

it('只列结果记录的读取来源，不拿写入目标补齐，接续和证据缺口分列', async () => {
  const { run, registry } = fixture();
  const sources = [{ name: '个人待办', domain: 'todo', platform: 'feishu' }];
  expect(await planReadSummary(registry, run)).toEqual({ complete: true, inherited: false, sources });
  run.read_scope.complete = false;
  run.snapshot.continuation = { fromRunId: 'previous' };
  expect(await planReadSummary(registry, run)).toEqual({ complete: false, inherited: true, sources });
  expect(registry.list).toHaveBeenCalledTimes(2);
  delete run.read_scope;
  expect(await planReadSummary(registry, run)).toMatchObject({ complete: false, sources: [] });
  expect(registry.list).toHaveBeenCalledTimes(2);
});

it.each([
  ['撤销', ({ entry }) => { entry.evidence.capabilities.read = 'denied'; }],
  ['停用', ({ entry }) => { entry.enabled = false; }],
  ['重新登记', ({ entry }) => { entry.revision++; }],
  ['重新连接', ({ target }) => { target.connectionHash = 'different'; }],
  ['切换身份', ({ entry }) => { entry.evidence.identity.ownerId = 'other'; }],
  ['更换实际资源', ({ entry }) => { entry.evidence.resource = { kind: 'tasklist', id: 'different' }; }],
])('%s后只提示无法核对，不返回原名称和身份', async (_, change) => {
  const sample = fixture();
  change(sample);
  expect(await planReadSummary(sample.registry, sample.run)).toEqual({ complete: false, inherited: false, sources: [] });
});

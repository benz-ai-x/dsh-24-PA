import { sourceScopeFingerprint } from './source-config.js';
import { sourceIdentityKey, type SourceRegistry, type SourceTarget } from './source-registry.js';

// Reuse the registry's local check of connection and credential identity. Calling check()/bind()
// here would turn a historical read into an implicit platform request.
export async function visibleSources(registry: SourceRegistry) {
  const { entries } = await registry.list();
  return entries.flatMap(row => {
    const proof = row.evidence;
    if (!row.enabled || !row.revision || proof?.state !== 'verified' || proof.capabilities.read !== 'allowed' || !proof.identity
      || !proof.resource?.id || proof.resource.kind !== row.resourceKind || proof.resource.id === 'primary'
      || (row.resourceId !== 'primary' && row.resourceId !== proof.resource.id)) return [];
    return [{ ...row, revision: row.revision, resource: proof.resource, identityKey: sourceIdentityKey(proof.identity), checkedAt: proof.checkedAt, scopeHash: sourceScopeFingerprint(row) }];
  });
}

export async function assertSourceRead(registry: SourceRegistry, target: SourceTarget) {
  const sources = await visibleSources(registry);
  if (!sources.some(row => row.id === target.sourceId && row.domain === target.domain && row.platform === target.platform
    && row.identityKey === target.identityKey && row.revision === target.registrationRevision && row.scopeHash === target.scopeHash
    && row.resource.kind === target.resource?.kind && row.resource.id === target.resource.id))
    throw new Error('原来源的连接或读取权限已改变，请核验后再查。');
}

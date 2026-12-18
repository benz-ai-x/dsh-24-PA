import { createHash } from 'node:crypto';
import type { SourceConfiguration, SourceDomain, SourceIdentity, SourcePlatform, SourceRegistration } from '../source-config.js';

// These inputs and their JSON field order define keys already stored in workspace ledgers.
/** Display names, purposes and query filters do not rebind a frozen write
 * target. Memberships retain all roles, so filtering never needs a new cache. */
export function sourceScopeFingerprint(source: SourceRegistration): string {
  return sourceDigest([source.id, source.domain, source.platform, source.ownerId, source.resourceKind, source.resourceId, source.access, source.enabled]);
}

export function sourceConfigurationFingerprint(config: SourceConfiguration): string {
  return sourceDigest(config);
}

function sourceDigest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** Stable ledger identifiers of a platform actor and its original object. */
export function sourceIdentityKey(identity: SourceIdentity): string {
  return sourceDigest([identity.platform, identity.authority, identity.ownerId]);
}

export function sourceObjectId(target: { domain: SourceDomain; platform: SourcePlatform; identityKey: string }, nativeId: string): string {
  return `object:${sourceDigest([target.domain, target.platform, target.identityKey, nativeId])}`;
}

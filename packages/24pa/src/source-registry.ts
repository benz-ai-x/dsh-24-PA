import { effectiveSources, mappedSourceId, selectSource, sourceIdentityKey, sourceScopeFingerprint, SourceError, type LegacySourceConfiguration, type SourceDomain, type SourceIdentity, type SourcePlatform, type SourceRegistration, type SourceSelector } from './source-config.js';
import type { SourceRepo, SourceEvidenceRow, SourceRegistrationRow } from './repo/source.js';
import { assertBusinessSource, businessObservation, capturingBusinessReads, currentBusinessRows, recordBusinessSource, unverifiedBusinessRead } from './business-read-scope.js';
import type { SourceObservation, SourceObservationQuery, SourceProjectionRepo } from './repo/source-projection.js';

export type { SourceIdentity } from './source-config.js';

export type SourceCapability = 'read' | 'create' | 'update' | 'cancel' | 'leave' | 'reminders' | 'series';
export type CapabilityVerdict = 'allowed' | 'attemptable' | 'denied' | 'unknown' | 'adapter_unavailable';
export interface SourceEvidence {
  checkedAt: string;
  state: 'verified' | 'pending' | 'failed';
  identity: SourceIdentity | null;
  /** Exact resolved container or authorized scope, never the alias "primary". */
  resource: { kind: SourceRegistration['resourceKind']; id: string } | null;
  capabilities: Record<SourceCapability, CapabilityVerdict>;
  message: string;
  role?: string;
}
/** The adapter describes what a single read proved. The registry owns the complete durable evidence. */
export type SourceProbeEvidence = Omit<SourceEvidence, 'capabilities'> & {
  capabilities: Partial<SourceEvidence['capabilities']> | 'adapter_unavailable';
};
export interface SourceTarget {
  sourceId: string;
  domain: SourceDomain;
  platform: SourcePlatform;
  identity: SourceIdentity;
  identityKey: string;
  resource: NonNullable<SourceEvidence['resource']>;
  registrationRevision: number;
  scopeHash: string;
  connectionHash: string;
  selectedBy: 'explicit' | 'mapping' | 'default';
  /** Frozen evidence: attemptable permits a requested create, not a verified write permission. */
  permission?: { capability: SourceCapability; verdict: CapabilityVerdict };
  checkedAt: string;
}
export interface SourceRegistryDeps {
  repo(): SourceRepo;
  config(): LegacySourceConfiguration;
  /** A non-secret digest of the active adapter identity/config generation. */
  connectionHash(platform: SourcePlatform): string;
  /** Observed identity changes invalidate cached successes without changing configuration. */
  evidenceCurrent?(evidence: SourceEvidence): boolean;
  /** Return locally classified evidence. Raw connector errors stay at the probe boundary. */
  probe(source: SourceRegistration): Promise<SourceProbeEvidence>;
  gate<T>(key: string, work: () => Promise<T>): Promise<T>;
}
function capabilitiesWithDefault(value: CapabilityVerdict): SourceEvidence['capabilities'] {
  return { read: value, create: value, update: value, cancel: value, leave: value, reminders: value, series: value };
}
export function unknownCapabilities(): SourceEvidence['capabilities'] {
  return capabilitiesWithDefault('unknown');
}

export function failedSourceEvidence(error?: unknown): SourceEvidence {
  const message = error instanceof SourceError ? error.message
    : error instanceof Error && /权限已过期|授权已过期/.test(error.message) ? '权限已过期'
    : '来源检查未通过，请核对应用登录、本人授权和目标后重试。';
  return { state: 'failed', checkedAt: new Date().toISOString(), identity: null, resource: null, capabilities: unknownCapabilities(), message };
}

export class SourceRegistry {
  constructor(private readonly deps: SourceRegistryDeps) {}
  isOriginalConnection(target: SourceTarget): boolean { return this.deps.connectionHash(target.platform) === target.connectionHash; }
  async synchronize(): Promise<void> { await this.deps.repo().synchronize(effectiveSources(this.deps.config())); }

  /** Browsing only reads stored evidence; no implicit CLI or model invocation. */
  async list() {
    const config = effectiveSources(this.deps.config()), repo = this.deps.repo();
    const rows = await repo.list();
    const entries = await Promise.all(config.entries.map(async source => {
      const registration = rows.find(row => row.id === source.id && !row.removed), stored = await repo.evidence(source.id);
      const valid = registration && this.validEvidence(source, registration, stored);
      return { ...source, revision: registration?.revision ?? null, evidence: valid ? stored!.evidence : null,
        previousCheckAt: stored?.checked_at.toISOString() ?? null, status: !source.enabled ? 'disabled' : valid ? stored!.evidence.state : 'pending' };
    }));
    const removed = rows.filter(row => row.removed).map(row => ({
      ...row, created_at: row.created_at.toISOString(), updated_at: row.updated_at.toISOString(),
    }));
    return { config, legacy: this.deps.config().sources == null, entries, removed };
  }
  /** Read only persisted evidence for the current registration and actor. */
  async visible() {
    const { entries } = await this.list();
    return entries.flatMap(row => {
      const proof = row.evidence;
      if (!row.enabled || !row.revision || proof?.state !== 'verified' || proof.capabilities.read !== 'allowed' || !proof.identity
        || !proof.resource?.id || proof.resource.kind !== row.resourceKind || proof.resource.id === 'primary'
        || (row.resourceId !== 'primary' && row.resourceId !== proof.resource.id)) return [];
      return [{ ...row, revision: row.revision, resource: proof.resource, identityKey: sourceIdentityKey(proof.identity), checkedAt: proof.checkedAt, scopeHash: sourceScopeFingerprint(row) }];
    });
  }

  private validEvidence(source: SourceRegistration, row: SourceRegistrationRow, proof: SourceEvidenceRow | null): boolean {
    return !!proof && !row.removed && proof.registration_revision === row.revision && proof.scope_hash === sourceScopeFingerprint(source)
      && proof.connection_hash === this.deps.connectionHash(source.platform)
      && (proof.evidence.state !== 'verified' || this.deps.evidenceCurrent?.(proof.evidence) !== false);
  }

  /** A trial preview can only describe a previously verified read boundary.
   * The adapter still binds and checks again when the owner actually runs it. */
  async storedReadTarget(id: string): Promise<SourceTarget | null> {
    const source = effectiveSources(this.deps.config()).entries.find(s => s.id === id);
    const repo = this.deps.repo(), row = await repo.get(id), stored = await repo.evidence(id);
    if (!source?.enabled || !row || !stored || !this.validEvidence(source, row, stored)) return null;
    const proof = stored.evidence;
    if (proof.state !== 'verified' || proof.capabilities.read !== 'allowed' || !proof.identity || !proof.resource) return null;
    return { sourceId: id, domain: source.domain, platform: source.platform,
      identity: proof.identity, identityKey: sourceIdentityKey(proof.identity), resource: proof.resource,
      registrationRevision: row.revision, scopeHash: row.scope_hash, connectionHash: stored.connection_hash,
      selectedBy: 'explicit', permission: { capability: 'read', verdict: 'allowed' }, checkedAt: proof.checkedAt };
  }

  async check(id: string): Promise<SourceEvidence> {
    return this.deps.gate(`source-check:${id}`, async () => {
      await this.synchronize();
      const source = effectiveSources(this.deps.config()).entries.find(row => row.id === id);
      if (!source || !source.enabled) throw new SourceError('来源未登记或已停用。');
      const repo = this.deps.repo(), row = (await repo.get(id))!, connection = this.deps.connectionHash(source.platform);
      let evidence: SourceEvidence;
      try {
        const { capabilities, ...checked } = await this.deps.probe(source);
        evidence = { ...checked, capabilities: capabilities === 'adapter_unavailable'
          ? capabilitiesWithDefault('adapter_unavailable') : { ...unknownCapabilities(), ...capabilities } };
        if (!Number.isFinite(Date.parse(evidence.checkedAt))) throw new SourceError('来源检查缺少有效核验时间。');
        if (evidence.state === 'verified' && (!evidence.identity?.ownerId || !evidence.identity.authority || evidence.identity.platform !== source.platform
          || (source.ownerId && evidence.identity.ownerId !== source.ownerId) || !evidence.resource?.id || evidence.resource.id === 'primary'
          || evidence.resource.kind !== source.resourceKind || (source.resourceId !== 'primary' && evidence.resource.id !== source.resourceId))) throw new SourceError('实际身份或资源与登记来源不一致，不能沿用该检查结果。');
        if (evidence.state === 'verified' && row.identity_key && evidence.identity && row.identity_key !== sourceIdentityKey(evidence.identity)) throw new SourceError('来源的实际应用、机器人或真人身份已改变，请重新登记并核验，不会沿用旧来源执行。');
      } catch (error) {
        evidence = failedSourceEvidence(error);
      }
      const current = effectiveSources(this.deps.config()).entries.find(item => item.id === id);
      if (connection !== this.deps.connectionHash(source.platform) || !current || sourceScopeFingerprint(current) !== row.scope_hash) throw new SourceError('检查期间来源或接入身份已变更，请重试。');
      await repo.saveEvidence(row, connection, evidence);
      return evidence;
    });
  }

  /** Resolve once at authorization time; the snapshot survives future default changes.
   * Object mutations can require a writable registration while proving only
   * scope readability; the adapter must still check the actual object. */
  async bind(domain: SourceDomain, selector: SourceSelector = {}, capability: SourceCapability = 'create', writable = capability !== 'read', record: 'binding' | 'observation' = 'binding'): Promise<SourceTarget> {
    const { source, reason } = selectSource(effectiveSources(this.deps.config()), domain, selector, writable || capability !== 'read');
    assertBusinessSource(source.id);
    const connection = this.deps.connectionHash(source.platform);
    const proof = await this.check(source.id);
    this.assertCapability(proof, capability, source.name);
    const row = (await this.deps.repo().get(source.id))!;
    const current = effectiveSources(this.deps.config()).entries.find(item => item.id === source.id);
    if (!current || row.removed || row.scope_hash !== sourceScopeFingerprint(source) || sourceScopeFingerprint(current) !== row.scope_hash || connection !== this.deps.connectionHash(source.platform)) throw new SourceError('目标解析期间来源已变更，请重新确认。');
    const target: SourceTarget = { sourceId: source.id, domain, platform: source.platform, identity: proof.identity!, identityKey: sourceIdentityKey(proof.identity!), resource: proof.resource!,
      registrationRevision: row.revision, scopeHash: row.scope_hash, connectionHash: connection, selectedBy: reason, permission: { capability, verdict: proof.capabilities[capability] }, checkedAt: proof.checkedAt };
    if (record === 'binding') recordBusinessSource(target);
    else assertBusinessSource(target.sourceId, target);
    return target;
  }

  /** A retry reuses the first operation's parameters. Keep the name of
   * the target verified for this attempt together with its own reply. */
  attemptName(target: SourceTarget, role: string): string | undefined {
    if (role !== 'skill') return;
    const config = effectiveSources(this.deps.config());
    const source = config.entries.find(row => row.id === target.sourceId);
    if (!source || sourceScopeFingerprint(source) !== target.scopeHash) return;
    if (config.entries.some(row => row.domain === target.domain && row.id !== target.sourceId
      && (row.id === source.name || row.name === source.name))) return;
    return source.name;
  }

  /** Explicit routing conditions cannot silently replace a frozen target. */
  assertSelection(target: SourceTarget, selector: SourceSelector, authorized: SourceSelector = {}, receipt?: { sourceName: unknown }): void {
    const config = effectiveSources(this.deps.config());
    for (const key of ['sourceId', 'company', 'project'] as const) {
      if (selector[key] === undefined || selector[key] === authorized[key]) continue;
      // Check each explicit condition, even if another field already names
      // the fixed source. Conflicting conditions must not disappear silently.
      // A receipt belongs to the original ID and name. A new name or
      // default cannot prove a historical match. For additional conditions,
      // require an unambiguous mapping to the original ID, never a live grant.
      const value = selector[key];
      if (receipt && key === 'sourceId') {
        const name = typeof value === 'string' ? value.trim() : '';
        if (name === target.sourceId || (name && name === receipt.sourceName
          && !config.entries.some(row => row.domain === target.domain && row.id === name))) continue;
        throw new SourceError('原调用的来源与已记录的来源不符。');
      }
      const id = receipt && key !== 'sourceId' ? mappedSourceId(config, target.domain, key, value)
        : selectSource(config, target.domain, { [key]: value }).source.id;
      if (id !== target.sourceId) throw new SourceError('本次动作要求的目标超出计划固定授权，请先明确重配计划。');
    }
  }

  /** Current registration and actual permissions may only narrow an existing authorization. */
  async verify(target: SourceTarget, capability: SourceCapability, writable = capability !== 'read'): Promise<SourceEvidence> {
    assertBusinessSource(target.sourceId, target);
    const source = effectiveSources(this.deps.config()).entries.find(row => row.id === target.sourceId);
    if (!source || !source.enabled || sourceScopeFingerprint(source) !== target.scopeHash) throw new SourceError('原目标的来源、接入身份或授权范围已变更；需明确修复或重配，不能改投新默认。');
    if ((writable || capability !== 'read') && source.access !== 'readwrite') throw new SourceError('原来源已改为只读。');
    const connection = this.deps.connectionHash(target.platform);
    const proof = await this.check(source.id), registration = await this.deps.repo().get(source.id);
    if (!registration || registration.revision !== target.registrationRevision || connection !== this.deps.connectionHash(target.platform)) throw new SourceError('原来源已移除、重新登记或正在切换接入，请核对原目标后重配。');
    this.assertCapability(proof, capability, source.name);
    if (sourceIdentityKey(proof.identity!) !== target.identityKey || proof.resource!.id !== target.resource.id || proof.resource!.kind !== target.resource.kind) throw new SourceError('原目标的实际身份或资源已改变，请核对，不能按新身份执行。');
    recordBusinessSource(target);
    return proof;
  }
  private assertCapability(proof: SourceEvidence, capability: SourceCapability, name: string): void {
    const permitted = proof.capabilities[capability] === 'allowed' || (capability === 'create' && proof.capabilities.create === 'attemptable');
    if (proof.state !== 'verified' || !proof.identity || !proof.resource || !permitted) throw new SourceError(`来源「${name}」的 ${capability} 能力未核验通过：${proof.message}`);
  }
}

type ListedSource = Awaited<ReturnType<SourceRegistry['list']>>['entries'][number];
export type SourceReadDeps = Pick<SourceRegistryDeps, 'config' | 'gate'> & {
  registry: SourceRegistry;
  projection(): SourceProjectionRepo;
  read(target: SourceTarget, query: SourceObservationQuery): Promise<SourceObservation>;
};

/** Bind the saved registration before reading it and keep the cache scoped
 * to that registration. Interactive replies may require this call's own rows. */
export async function readSourceObservation(deps: SourceReadDeps, source: SourceRegistration, stored: ListedSource | undefined,
  query: SourceObservationQuery, { refresh, capture = capturingBusinessReads(), currentOnly = capture, check }: {
    refresh: boolean; capture?: boolean; currentOnly?: boolean; check?(): void;
  }) {
  check?.();
  const scope = { sourceId: source.id, registrationRevision: stored?.revision ?? 0, scopeHash: sourceScopeFingerprint(source) };
  let live: ReturnType<typeof businessObservation>, failure: string | null = null, refreshed = false;
  if (refresh && source.enabled) {
    try {
      await deps.gate(`source-${source.domain}:${source.id}`, async () => {
        const target = await deps.registry.bind(source.domain, { sourceId: source.id }, 'read', false, 'observation');
        check?.();
        if (target.registrationRevision !== scope.registrationRevision || target.scopeHash !== scope.scopeHash) {
          throw new Error(source.domain === 'calendar' ? '查询期间来源已改变，请重新查询。' : '查询期间来源已改变，请重试。');
        }
        const read = await deps.read(target, query);
        await deps.projection().observe(target, read);
        if (capture) {
          live = businessObservation(target, read);
          if (!live) failure = read.reason ?? (source.domain === 'calendar' ? '日程读取失败，未采用旧缓存。' : '待办读取失败，未采用旧缓存。');
        }
      });
      refreshed = true;
    } catch (error) { failure = (error as Error).message; }
  }
  if (source.enabled && (!refreshed || failure)) unverifiedBusinessRead();
  const { observation, items } = await deps.projection().cached(scope, query);
  check?.();
  const current = effectiveSources(deps.config()).entries.find(row => row.id === source.id);
  if (!current || sourceScopeFingerprint(current) !== scope.scopeHash) throw new Error('查询期间来源配置已改变，请重新查询。');
  const rows = currentOnly ? currentBusinessRows(items, live) : undefined;
  let state = !source.enabled ? 'disabled' : failure ? 'failed' : !refreshed && stored?.evidence?.state === 'failed' ? 'failed'
    : !refreshed && stored?.evidence?.state !== 'verified' ? 'unverified' : observation?.state ?? 'unverified';
  if (state === 'complete' && rows?.complete === false) state = 'partial';
  const details = { sourceId:source.id, name:source.name, platform:source.platform,
    checkedAt:observation?.observed_at.toISOString() ?? null, lastCompleteAt:observation?.last_complete_at?.toISOString() ?? null };
  return { state, refreshed, failure, live, observation, visible:rows?.visible ?? items, details };
}

import type { ObjectRef } from './ontology-types.js';
import type { SourceRegistry } from './source-registry.js';
import { type LedgerContext, projection, required } from './ontology-projection.js';
import { sourceIdentityKey } from './source-registry.js';
import { sourceScopeFingerprint } from './source-config.js';
import { sourceObjectId } from './repo/source-projection.js';
import { readExecution } from './ontology-execution.js';

async function identityRecords(ctx: LedgerContext, p: ReturnType<typeof projection>) {
  const { db, repos, owner } = ctx, { ref: { id, kind, workspaceId }, record, link, view } = p;
  if (kind === 'workspace') {
    required(id === workspaceId);
    record({ workspaceId }, null);
    if (owner) link('ownedBy', 'owner', owner, null);
    else view.missing.push('体验工作区未绑定平台主人。');
    return;
  }
  if (kind === 'owner') {
    required(id === owner);
    record({ ownerOpenId: owner }, null);
    link('owns', 'workspace', workspaceId, null);
  }
  const feishu = (await db.query<{ app_id: string; tenant_key: string; status: string; updated_at: Date }>(
    'select app_id, tenant_key, status, updated_at from pa24.binding where owner_open_id = $1', [owner])).rows;
  for (const row of feishu) {
    if (row.tenant_key === 'unknown') continue;
    const key = `feishu:${row.app_id}:${row.tenant_key}`;
    if (kind === 'owner') link('entry', 'entry', key, row.updated_at, row.updated_at.toISOString());
    else if (id === key) record({ channel: 'feishu', status: row.status }, row.updated_at, row.updated_at.toISOString());
  }
  for (const row of await repos.weixin.list()) {
    if (row.workspace_id !== workspaceId || row.state === 'pending') continue;
    const key = 'weixin:' + row.generation;
    if (kind === 'owner') link('entry', 'entry', key, row.updated_at, row.version);
    else if (id === key) record({ channel: 'weixin', state: row.state, enabled: row.enabled }, row.updated_at, row.version);
  }
  if (kind === 'entry') { required(view.evidence.length === 1); link('boundTo', 'owner', owner, null); }
  else if (!view.relations.some(row => row.purpose === 'entry')) view.missing.push('未记录已绑定的渠道入口。');
}

// Reuse the registry's local check of connection and credential identity. Calling check()/bind()
// here would turn a historical read into an implicit platform request.
export async function visibleSources(registry: SourceRegistry) {
  const { entries } = await registry.list();
  return entries.flatMap(row => {
    const proof = row.evidence;
    if (!row.enabled || !row.revision || proof?.state !== 'verified' || proof.capabilities.read !== 'allowed' || !proof.identity) return [];
    return [{ ...row, revision: row.revision, identityKey: sourceIdentityKey(proof.identity), checkedAt: proof.checkedAt, scopeHash: sourceScopeFingerprint(row) }];
  });
}

async function platformRecord(ctx: LedgerContext, p: ReturnType<typeof projection>) {
  const { ref, view, link, record } = p;
  const sources = await visibleSources(ctx.registry);
  if (ref.kind === 'identity') {
    const found = sources.filter(row => row.identityKey === ref.id && (!ref.platform || row.platform === ref.platform));
    const first = required(found[0]);
    ref.platform = first.platform;
    record({ platform: first.platform }, new Date(first.checkedAt));
    for (const row of found) link('registered', 'source', row.id, new Date(row.checkedAt), row.revision);
    return;
  }
  if (ref.kind === 'source') {
    const row = required(sources.find(row => row.id === ref.id));
    record({ name: row.name, domain: row.domain, platform: row.platform, access: row.access, filter: row.filter }, new Date(row.checkedAt), row.revision);
    link('usesIdentity', 'identity', row.identityKey, new Date(row.checkedAt));
    return;
  }
  const matches = (await ctx.repos.sourceProjection.locations(ref.id)).filter(row => {
    const source = sources.find(entry => entry.id === row.source_id);
    if (!source || !row.active || row.domain !== ref.kind || source.domain !== ref.kind || source.platform !== row.platform
      || source.identityKey !== row.identity_key || source.revision !== row.registration_revision || source.scopeHash !== row.scope_hash
      || sourceObjectId(source, row.native_id) !== ref.id || (ref.containerId && ref.containerId !== row.source_id)
      || (ref.platform && row.platform !== ref.platform) || (ref.identityKey && row.identity_key !== ref.identityKey)) return false;
    return source.filter === 'all' || (source.filter === 'involved' ? row.roles.values.some(v => v === 'participant' || v === 'organizer')
      : row.roles.values.includes(source.filter));
  });
  if (matches.length > 1) throw new Error('存在多个可读位置，请指定登记来源。');
  const row = required(matches[0]);
  Object.assign(ref, { platform: row.platform, identityKey: row.identity_key, containerId: row.source_id });
  const facts = ref.kind === 'calendar' ? { eventId: row.locator.eventId, start: row.start_time, end: row.end_time } : { status: row.body.status };
  record({ ...facts, nativeId: row.native_id, cached: true }, row.observed_at, row.observed_at.toISOString());
  link('observedIn', 'source', row.source_id, row.observed_at, row.registration_revision);
  if (Object.values(facts).some(v => v == null)) view.missing.push('原观测缺少部分业务字段。');
}

export async function readLedgerObject(ctx: LedgerContext, ref: ObjectRef) {
  const p = projection(ref);
  switch (ref.kind) {
    case 'workspace': case 'owner': case 'entry': await identityRecords(ctx, p); break;
    case 'identity': case 'source': case 'todo': case 'calendar': await platformRecord(ctx, p); break;
    default: await readExecution(ctx, p);
  }
  return p.view;
}

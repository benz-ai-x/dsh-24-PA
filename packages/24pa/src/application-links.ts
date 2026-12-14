import type { HealthEvidence, HealthRepo } from './repo/health.js';
import type { WecomChannels } from './wecom-channels.js';
import { wecomFailure } from './wecom.js';
import type { SourceRegistry } from './source-registry.js';
import type { ConnectionHealth } from './connection-health.js';
import { mcpServerState } from './local-tool-access.js';
import type { DshContext } from './host.js';
import type { PaConfig } from './config.js';

// Freshness is a presentation policy only. Never treat it as a platform grant.
const DAY = 86_400_000;
function status(state: string, at: string, now: number) {
  if (!at) return state === 'verified' ? 'unchecked' : state;
  const age = now - Date.parse(at);
  return !Number.isFinite(age) || age < -60_000 || age > DAY ? 'stale' : state;
}

export function appEvidence(snapshot: Awaited<ReturnType<ConnectionHealth['snapshot']>>,
  catalog: Awaited<ReturnType<SourceRegistry['list']>>, now = Date.now()) {
  const entries = new Map(snapshot.evidence.map(row => [row.scope, row]));
  const proof = (scope: string) => {
    const row = entries.get(scope);
    if (!row) return { state: 'unchecked', checkedAt: '' };
    const checkedAt = row.checkedAt;
    const obsolete = row.configVersion !== snapshot.configVersion;
    const state = obsolete ? 'stale' : status(row.state, checkedAt, now);
    // Surface actionable classifications only. The raw platform detail may
    // contain account information and one-use authorization links.
    if ((state === 'fault' || state === 'unverified') && row.detail && typeof row.detail === 'object') {
      const detail = row.detail as Record<string, unknown>;
      const reason = detail.result ?? detail.reason;
      if (typeof reason === 'string' && ['expired', 'unauthorized', 'signedOut', 'denied', 'unavailable', 'timeout', 'connectorUnavailable'].includes(reason))
        return { state, checkedAt, reason };
    }
    return { state, checkedAt };
  };
  const signals = ['models', 'feishu', 'feishu.login', 'feishu.tenant', 'feishu.identity', 'feishu.application', 'feishu.resource:folder', 'feishu.resource:wiki',
    'feishu.receive', 'feishu.send', 'wecom.identity', 'wecom.calendar', 'wecom.todo', 'wecom.push'];
  const proofs = Object.fromEntries(signals.map(scope => [scope, proof(scope)]));
  for (const platform of ['wecom', 'feishu']) {
    const blocked = platform === 'wecom' ? snapshot.identity?.changed : snapshot.feishuChanged || proofs['feishu.application']?.state === 'fault';
    if (blocked || ['fault', 'unverified', 'stale'].includes(proofs[platform + '.identity']!.state)) {
      for (const [name, value] of Object.entries(proofs)) {
        if (name !== 'feishu.login' && name.startsWith(platform + '.') && value.state === 'verified') value.state = 'stale';
      }
    }
  }
  const sources = catalog.entries.filter(source => source.enabled).map(source => {
    const { id, domain, name, platform, evidence } = source;
    const checkedAt = evidence?.checkedAt || (source.previousCheckAt ? new Date(source.previousCheckAt).toISOString() : '');
    const identity = proofs[platform + '.identity']!;
    const grant = proof(platform + '.' + domain);
    // A registered source probe verifies its own identity and read scope. A later
    // contradictory failure supersedes it, an older failed general check does not.
    const conflict = platform === 'wecom' ? snapshot.identity?.changed : snapshot.feishuChanged;
    const barriers = [identity, platform === 'wecom' ? grant : proofs['feishu.application']!];
    const stale = conflict || barriers.some(row => ['fault', 'unverified', 'stale'].includes(row.state)
      && !(Date.parse(checkedAt) > Date.parse(row.checkedAt)));
    const state = stale ? 'stale' : !evidence ? checkedAt ? 'stale' : 'unchecked'
      : evidence.state === 'failed' ? 'fault'
      : status(evidence.state === 'verified' && evidence.capabilities.read === 'allowed' ? 'verified' : 'unverified', checkedAt, now);
    // A successful read and a permitted attempt are both weaker than a write
    // grant. Discard prior verdicts when the evidence no longer applies.
    const capability = (action: 'create' | 'update') => source.access === 'read' ? 'denied'
      : state === 'verified' && source.access === 'readwrite' ? evidence?.capabilities[action] ?? 'unknown' : 'unknown';
    const migratedLabel = id === 'legacy-' + domain + '-' + platform &&
      name === (platform === 'feishu' ? '飞书' : '企微') + (domain === 'calendar' ? '原日历来源' : '原待办来源');
    return { id, domain, name, platform, legacy: catalog.legacy || migratedLabel, state, checkedAt, primary: catalog.config.defaults[domain] === id,
      create: capability('create'), update: capability('update') };
  });
  return { proofs, sources, changed: !!snapshot.identity?.changed, feishuChanged: !!snapshot.feishuChanged };
}

export function appTools(ctx: DshContext, config: PaConfig, active: string[] | undefined, lastRead: Record<string, any> | null) {
  const tools = (server: 'qwennote' | 'tencent-docs') => {
    const prefix = 'mcp__' + server + '__';
    const wanted = config.extraLocalTools.filter(name => name.startsWith(prefix));
    const mounted = active?.filter(name => name.startsWith(prefix) && (wanted.includes(prefix + '*') || wanted.includes(name))).length;
    return { configured: wanted.length > 0, mounted: mounted ?? null, server: mcpServerState(ctx, server) };
  };
  const checkedAt = lastRead ? new Date(lastRead.read_at).toISOString() : '';
  return { docs: tools('tencent-docs'), minutes: { ...tools('qwennote'), checkedAt,
    state: lastRead ? status(lastRead.state === 'succeeded' ? 'verified' : 'fault', checkedAt, Date.now()) : 'unchecked' } };
}

type ServiceState = 'verified' | 'unauthorized' | 'expired' | 'unavailable' | 'timeout' | 'fault' | 'changed' | 'connectorUnavailable';

export async function checkWecomService(scope: string, channel: Pick<WecomChannels, 'wecomOwnerUserid' | 'probeService'>,
  repo: HealthRepo, configVersion: string) {
  if (!['wecom.identity', 'wecom.calendar', 'wecom.todo'].includes(scope)) throw new Error('未知的企微服务。');
  const identityFailure = async (error: unknown): Promise<ServiceState> => {
    const failure = wecomFailure(error);
    return failure !== 'connectorUnavailable' && (await repo.identity('wecom'))?.changed ? 'changed' : failure;
  };
  const save = async (name: string, state: ServiceState, identityVerified: boolean) => {
    const row: HealthEvidence = { scope: name, configVersion, checkedAt: new Date().toISOString(),
      state: state === 'verified' ? 'verified' : 'fault', coverage: '本人选择的一项只读检查',
      message: state === 'verified' ? '该项只读核验通过。'
        : state === 'connectorUnavailable' ? '请先安装或修复官方企业微信插件，再重新检查。'
        : '本次未通过，请检查本人授权和应用连接。',
      impact: '仅表示这一项的检查结果，不证明写入或消息送达。', nextSteps: [], detail: { result: state, identityVerified } };
    await repo.save(row);
    return row.checkedAt;
  };
  let state: ServiceState = 'verified', link: string | undefined;
  try { await channel.wecomOwnerUserid(true); }
  catch (error) { state = await identityFailure(error); }
  let identityVerified = state === 'verified';
  let checkedAt = await save('wecom.identity', state, identityVerified);
  if (scope !== 'wecom.identity') {
    if (state === 'verified') {
      try {
        const probe = await channel.probeService(scope === 'wecom.calendar' ? 'calendar' : 'todo');
        if (!probe.ok) {
          state = wecomFailure(probe.error);
          if (state === 'unauthorized' || state === 'expired') link = probe.renewal;
        }
      } catch (error) {
        state = await identityFailure(error);
        identityVerified = false;
        await save('wecom.identity', state, identityVerified);
      }
    }
    checkedAt = await save(scope, state, identityVerified);
  }
  return { scope, state, identityVerified, checkedAt, configVersion, ...(link ? { renewal: link } : {}) };
}

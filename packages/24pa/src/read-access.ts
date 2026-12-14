import type { PaConfig } from './config.js';
import type { appEvidence } from './application-links.js';
import type { SourceDomain, SourcePlatform } from './source-config.js';

type Evidence = ReturnType<typeof appEvidence>;
type Component = { state: string; cli: string };
type Independent = { state: string; checkedAt: string | null; reason: string | null; complete?: boolean };
type Context = {
  config: Pick<PaConfig, 'enabledWorkers' | 'mode'>;
  evidence: Evidence;
  components?: Partial<Record<SourcePlatform, Component>>;
  independent?: Partial<Record<SourceDomain, Independent>>;
};

// Display only. Execution always checks the actual target and current authority.
// A one-off WeCom read never counts as enabling a worker or granting write access.
export function readAccess({ config, evidence, components, independent }: Context) {
  const sources = evidence.sources.map(({ id, platform, domain, name, state, checkedAt, legacy }) =>
    ({ id, platform, domain, name, state, checkedAt, legacy }));
  const decide = (platform: SourcePlatform, domain: SourceDomain, source?: typeof sources[number]) => {
    const role = domain === 'calendar' ? 'calendar' : 'tasks';
    const roleEnabled = config.enabledWorkers.includes(role);
    const identity = evidence.proofs[platform + '.identity']!;
    const accountChanged = platform === 'wecom' ? evidence.changed : evidence.feishuChanged;
    const service = evidence.proofs[platform + '.' + (platform === 'wecom' ? domain : 'application')]!;
    const component = components?.[platform];
    const single = platform === 'wecom' ? independent?.[domain] : undefined;
    const check = () => {
      if (accountChanged) return 'changed';
      if (component && (component.cli === 'missing' || component.cli === 'official' && component.state !== 'loaded')) return 'component';
      const newer = (row: typeof identity) => source?.state !== 'verified' || !(Date.parse(source.checkedAt) > Date.parse(row.checkedAt));
      for (const proof of [identity, service]) {
        if (proof?.state !== 'fault' || !newer(proof)) continue;
        if (proof.reason === 'expired') return 'expired';
        if (proof.reason === 'denied' || proof.reason === 'unauthorized') return 'denied';
        if (proof.reason === 'connectorUnavailable') return 'component';
        return proof === identity ? 'identity' : 'service';
      }
      if (platform === 'wecom' && (!source || config.mode === 'demo')) {
        if (single?.state === 'blocked' || single?.state === 'stale') return 'recheck';
        if (single?.state === 'verified') return single.complete === false ? 'partialRead' : 'oneRead';
        if (single?.state === 'confirmed') return 'confirmed';
      }
      if (!source) return 'unselected';
      if (config.mode === 'demo') return 'demo';
      if (source.state === 'stale') return 'stale';
      if (source.state === 'fault') return 'service';
      if (source.state !== 'verified') return 'unchecked';
      return roleEnabled ? 'ready' : 'role';
    };
    return { platform, domain, role, roleEnabled, mode: config.mode, reason: check(),
      sourceId: source?.id ?? null, name: source?.name ?? null, legacy: !!source?.legacy, sourceState: source?.state ?? 'unselected',
      checkedAt: source?.checkedAt || null, account: identity, service, independent: single ?? null };
  };
  const rows = sources.map(source => decide(source.platform, source.domain, source));
  for (const platform of ['wecom', 'feishu'] as const) {
    for (const domain of ['calendar', 'todo'] as const) {
      if (!sources.some(source => source.platform === platform && source.domain === domain)) rows.push(decide(platform, domain));
    }
  }
  return rows;
}

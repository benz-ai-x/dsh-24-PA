import type { HealthEvidence, HealthRepo } from './repo/health.js';
import type { WecomChannels } from './wecom-channels.js';
import { WecomCliError, wecomTodoListArgs } from './wecom.js';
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
    return { state, checkedAt };
  };
  const signals = ['feishu', 'feishu.identity', 'feishu.application', 'feishu.resource:folder', 'feishu.resource:wiki',
    'feishu.receive', 'feishu.send', 'wecom.identity', 'wecom.calendar', 'wecom.todo', 'wecom.push'];
  const proofs = Object.fromEntries(signals.map(scope => [scope, proof(scope)]));
  for (const platform of ['wecom', 'feishu']) {
    const blocked = platform === 'wecom' ? snapshot.identity?.changed : snapshot.feishuChanged || proofs['feishu.application']?.state === 'fault';
    if (blocked || ['fault', 'unverified', 'stale'].includes(proofs[platform + '.identity']!.state)) {
      for (const [name, value] of Object.entries(proofs)) {
        if (name.startsWith(platform + '.') && value.state === 'verified') value.state = 'stale';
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
    return { id, domain, name, platform, legacy: catalog.legacy, state, checkedAt, primary: catalog.config.defaults[domain] === id };
  });
  return { proofs, sources, changed: !!snapshot.identity?.changed };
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

type ServiceState = 'verified' | 'unauthorized' | 'expired' | 'unavailable' | 'timeout' | 'fault' | 'changed';
function failure(error: unknown): ServiceState {
  if (!(error instanceof WecomCliError)) return 'fault';
  if (error.errcode === 850002) return 'unauthorized';
  if (error.errcode === 850003) return 'expired';
  if (error.errcode === 853006) return 'unavailable';
  return error.outcome === 'unknown' ? 'timeout' : 'fault';
}

// Return only renewal links for the WeCom app, never callback codes, credentials or raw CLI output.
function renewal(error: unknown): string | undefined {
  if (!(error instanceof WecomCliError) || ![850002, 850003].includes(error.errcode ?? 0)) return;
  const link = error.helpMessage?.match(/https:\/\/[^\s<>"'，。；）]+/i)?.[0];
  if (!link) return;
  try {
    const url = new URL(link);
    if (!/(^|\.)work\.weixin\.qq\.com$/i.test(url.hostname) || url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return;
    if (/token|secret|callback|access_key|[?&]code=/i.test(decodeURIComponent(url.href))) return;
    return url.href;
  } catch { return; }
}

export async function checkWecomService(scope: string, channel: Pick<WecomChannels, 'wecomOwnerUserid' | 'wecomRun' | 'verifyServiceActor'>,
  repo: HealthRepo, configVersion: string) {
  if (!['wecom.identity', 'wecom.calendar', 'wecom.todo'].includes(scope)) throw new Error('未知的企微服务。');
  const save = async (name: string, state: ServiceState) => {
    const row: HealthEvidence = { scope: name, configVersion, checkedAt: new Date().toISOString(),
      state: state === 'verified' ? 'verified' : 'fault', coverage: '本人选择的一项只读检查',
      message: state === 'verified' ? '该项只读核验通过。' : '本次未通过，请检查本人授权和应用连接。',
      impact: '仅表示这一项的检查结果，不证明写入或消息送达。', nextSteps: [], detail: { result: state } };
    await repo.save(row);
    return row.checkedAt;
  };
  let state: ServiceState = 'verified', link: string | undefined;
  try { await channel.wecomOwnerUserid(true); }
  catch (error) { state = (await repo.identity('wecom'))?.changed ? 'changed' : failure(error); }
  let checkedAt = await save('wecom.identity', state);
  if (scope !== 'wecom.identity') {
    if (state === 'verified') {
      try {
        const { raw } = await channel.wecomRun(scope === 'wecom.calendar' ? ['calendar', 'schedules', 'list'] : wecomTodoListArgs(1));
        await channel.verifyServiceActor(raw);
      } catch (error) {
        state = (await repo.identity('wecom'))?.changed ? 'changed' : failure(error);
        if (state === 'changed') await save('wecom.identity', state);
        else link = renewal(error);
      }
    }
    checkedAt = await save(scope, state);
  }
  return { scope, state, checkedAt, configVersion, ...(link ? { renewal: link } : {}) };
}

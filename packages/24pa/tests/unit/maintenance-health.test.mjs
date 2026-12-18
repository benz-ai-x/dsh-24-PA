import { describeStorage } from '../helpers/storage-suites.mjs';
import { expect, it, vi } from 'vitest';
import { fixture } from '../helpers/runtime.mjs';
import { startPgCluster } from '../helpers/pg.mjs';

describeStorage('维护健康工具的公开回执 / %s', storage => {
  it('有实际投递、身份和测试记录时仍返回可持久化 JSON，保留时间和只读边界', async () => {
    const cluster = storage === 'postgres' ? await startPgCluster() : null;
    const f = await fixture({ env: cluster ? { PA24_PG_DSN: cluster.dsn } : {} });
    try {
      const workspace = await f.workspace('health', { storage }); await f.rt.bind(workspace);
      const local = f.agents.get(await f.rt.openLocalSession());
      const queued = await f.rt.repos.outbox.enqueue({ dedupKey: 'health-json-notice', channel: 'local', target: local.id, kind: 'text', content: { text: '已有通知' } });
      await f.rt.repos.health.observeIdentity('wecom', { ownerId: 'owner', authority: 'bot:original' });
      await f.rt.repos.health.prepareTest('health-json-test', 'request-hash', 'config-version', { action: 'read-only-evidence' });
      await f.rt.repos.health.saveMonitor('wecom', { notificationKey: 'health-json-notice' });
      const result = await f.rt.maintenance.tool({ action: 'health' }, local);
      expect(result).toEqual(JSON.parse(JSON.stringify(result)));
      expect(result.connectionEvidence.traffic.channels[0].since).toEqual(expect.any(String));
      expect(result.connectionEvidence.identity.accepted_at).toEqual(expect.any(String));
      expect(result.connectionEvidence.tests[0].created_at).toEqual(expect.any(String));
      expect(result.connectionEvidence.monitor.delivery.created_at).toEqual(queued.row.created_at.toISOString());
      expect(result.usage.outboxQueued).toBe(1);
      expect(result.dataFlow.secrets).toContain('凭据值不进入');
      expect(await f.rt.repos.outbox.recent()).toHaveLength(1);
      expect(f.prompts).toHaveLength(0);
    } finally { await f.cleanup(); await cluster?.stop(); }
  });
});

const independentWecomSources = { version: 1, meetingDurationMinutes: null, defaults: { todo: null, calendar: null }, mappings: [], entries: [{
  id: 'wecom-calendar', domain: 'calendar', platform: 'wecom', name: '企微日程', resourceKind: 'authorized_scope',
  resourceId: 'authorized', purpose: 'personal', ownerId: 'owner', filter: 'all', access: 'read', enabled: true,
}] };

it('只启用独立企微来源也在维护报告显示企微检查入口，读取不会留下证据或投递', async () => {
  const f = await fixture();
  try {
    await f.rt.bind(await f.workspace('independent-wecom', { storage: 'sqlite', sources: independentWecomSources }));
    const local = f.agents.get(await f.rt.openLocalSession());
    const before = await f.rt.repos.health.latest();
    const result = await f.rt.maintenance.tool({ action: 'health' }, local);
    expect(result.capabilities).toContainEqual(expect.objectContaining({ id: 'wecom-cli', state: 'info', message: expect.stringContaining('尚无可用接入检查证据') }));
    expect(await f.rt.repos.health.latest()).toEqual(before);
    expect(await f.rt.repos.outbox.recent()).toEqual([]);
  } finally { await f.cleanup(); }
});

it('重启后能力报告复用原企微故障证据，配置变化后标记旧证据且读取无探测和写入', async () => {
  const f = await fixture({ wecomCliBin: '/not-installed/pa24-test-wecom-cli' });
  try {
    const workspace = await f.workspace('independent-wecom-restart', { storage: 'sqlite', mode: 'feishu',
      ownerOpenId: 'owner', sources: independentWecomSources });
    await f.rt.bind(workspace);
    const original = await f.rt.connectionDiagnostics.verifyWecom();
    expect(original.cli.state).toBe('error');
    const saved = (await f.rt.repos.health.latest()).find(row => row.scope === 'wecom');
    expect(saved).toMatchObject({ state: 'fault', checkedAt: expect.any(String) });
    await f.rt.stop();

    const restarted = f.make();
    await restarted.bind(workspace);
    const local = f.agents.get(await restarted.openLocalSession());
    const cli = vi.spyOn(restarted.wecomChannels, 'wecomRun');
    const report = await restarted.maintenance.tool({ action: 'health' }, local);
    expect(report.connectionEvidence.evidence.find(row => row.scope === 'wecom')).toEqual(saved);
    expect(report.capabilities).toContainEqual(expect.objectContaining({ id: 'wecom-cli', state: 'error',
      detail: expect.objectContaining({ state: 'fault', checkedAt: saved.checkedAt, nextSteps: saved.nextSteps }) }));

    await restarted.workspacePreferences.update({ timeZone: 'Etc/UTC' }, restarted.snapshot().workspaceBinding);
    const stale = await restarted.maintenance.tool({ action: 'health' }, local);
    expect(stale.connectionEvidence.evidence.find(row => row.scope === 'wecom')).toMatchObject({ state: 'stale', previousState: 'fault' });
    expect(stale.capabilities).toContainEqual(expect.objectContaining({ id: 'wecom-cli', state: 'warn',
      message: expect.stringContaining('证据已过期'), detail: expect.objectContaining({ state: 'stale', checkedAt: saved.checkedAt }) }));
    expect(cli).not.toHaveBeenCalled();
    expect((await restarted.repos.health.latest()).find(row => row.scope === 'wecom')).toEqual(saved);
    expect(await restarted.repos.outbox.recent()).toEqual([]);
  } finally { await f.cleanup(); }
});

it('体验模式记录读取限制，仍显示实际收到的本地企微 CLI 故障', async () => {
  const f = await fixture({ wecomCliBin: 'missing-wecom-cli' });
  try {
    const workspace = await f.workspace('demo-wecom-cli', { storage: 'sqlite', mode: 'demo', sources: independentWecomSources });
    await f.rt.bind(workspace);
    const local = f.agents.get(await f.rt.openLocalSession());
    const checked = await f.rt.connectionDiagnostics.verifyWecom();
    expect(checked.cli.state).toBe('error');
    const report = await f.rt.maintenance.tool({ action: 'health' }, local);
    expect(report.capabilities).toContainEqual(expect.objectContaining({ id: 'wecom-cli', state: 'warn',
      message: expect.stringContaining(checked.cli.message) }));
    expect(report.connectionEvidence.evidence.find(row => row.scope === 'wecom')).toMatchObject({
      state: 'partial', message: expect.stringContaining('体验模式限制常规业务读取'),
    });
    expect(await f.rt.repos.outbox.recent()).toEqual([]);
  } finally { await f.cleanup(); }
});

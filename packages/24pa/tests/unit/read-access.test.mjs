import { afterEach, expect, it, vi } from 'vitest';
import { action, registerPanel } from '../../lib/panel.js';
import { readAccess } from '../../lib/read-access.js';
import { appEvidence } from '../../lib/application-links.js';
import { fixture } from '../helpers/runtime.mjs';

let f;
afterEach(async () => { await f?.cleanup(); });

it('体验模式下，已选来源和只读授权与工作角色分开，查看各入口不再访问平台', async () => {
  f = await fixture({ wecomCliBin: process.execPath });
  const { rt } = f;
  await rt.bind(await f.workspace('access', { storage: 'sqlite', mode: 'demo', calendarChannel: 'wecom', todoChannel: 'wecom' }));
  await rt.openLocalSession();
  const run = vi.spyOn(rt.wecomChannels, 'wecomRun').mockResolvedValue({
    raw: { extra_identity_context: '授权真人用户身份： 名字：本人 ID：current-user 机器人身份： 名字：私助 ID：bot-a' }, data: {},
  });
  const { workspaceBinding, workspace } = rt.snapshot();
  await action(rt, { type: 'application.check', scope: 'wecom.calendar', workspaceBinding, configVersion: workspace.configVersion }, rt);
  run.mockClear();
  const report = await rt.maintenanceHealth.check({ workspaceBinding, scopes: ['wecom'] });
  expect(report.evidence[0]).toMatchObject({ state: 'partial', message: expect.stringContaining('已选择企微来源') });
  const { access } = await rt.applicationAccess.list(workspaceBinding);
  expect(access.find(row => row.domain === 'calendar' && row.platform === 'wecom')).toMatchObject({
    sourceId: 'legacy-calendar-wecom', roleEnabled: false, reason: 'demo', service: { state: 'verified' } });
  const previous = await rt.repos.health.latest();
  let route;
  registerPanel({ effect: setup => setup(), connection: { fetch: { register: entry => { route = entry; } } } }, rt, rt);
  const response = await route.fetch(new Request('http://localhost/api/24pa', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint: 'health.snapshot', payload: { workspaceBinding } }) }));
  expect(await response.json()).toMatchObject({ ok: true, value: { access } });
  expect(await rt.repos.health.latest()).toEqual(previous);
  expect(run).not.toHaveBeenCalled();
});

it('在原配置上只增加所选角色，预览遇到并发变更时失效', async () => {
  f = await fixture();
  const { rt } = f;
  await rt.bind(await f.workspace('roles', { storage: 'sqlite', mode: 'feishu', ownerOpenId: 'owner',
    folderToken: 'folder', tasklistId: 'list', enabledWorkers: ['memo'] }));
  const { workspaceBinding, workspace } = rt.snapshot();
  const patch = { enabledWorkers: [...workspace.config.enabledWorkers, 'calendar'] };
  const impact = await rt.workspacePreferences.impact(patch, [], workspaceBinding);
  const before = workspace.config;
  const save = () => action(rt, { type: 'workspace.config-update', workspaceBinding, expectedConfigHash: workspace.sourceHash,
    expectedImpactVersion: impact.version, config: patch }, rt);
  expect(rt.snapshot().workspace.config.enabledWorkers).toEqual(['memo']);
  const result = await save();
  expect(result.workspace.config).toEqual({ ...before, ...patch });
  await expect(save()).rejects.toThrow();
});

it('来源核验、角色、组件、到期、拒绝、账号变化和单次读取的范围分别核算', () => {
  const now = Date.now(), checkedAt = new Date(now).toISOString();
  const source = { id: 'a', platform: 'wecom', domain: 'calendar', enabled: true,
    evidence: { state: 'verified', checkedAt, capabilities: { read: 'allowed' } } };
  const options = { config: { mode: 'feishu', enabledWorkers: [] }, evidence: appEvidence({ evidence: [] }, { entries: [source], config: { defaults: {} } }, now) };
  const reason = extra => readAccess({ ...options, ...extra })[0].reason;
  expect(reason()).toBe('role');
  const independent = { calendar: { state:'stale',checkedAt:new Date(now-86400000).toISOString() } };
  expect(reason({ independent })).toBe('role');
  expect(reason({ independent, config:{ mode:'feishu',enabledWorkers:['calendar'] } })).toBe('ready');
  expect(reason({ config: { mode: 'feishu', enabledWorkers: ['calendar'] } })).toBe('ready');
  expect(reason({ components: { wecom: { state: 'pending', cli: 'missing' } } })).toBe('component');
  expect(reason({ config: { mode: 'demo', enabledWorkers: [] }, independent: { calendar: { state: 'verified' } } })).toBe('oneRead');
  const { evidence } = options;
  evidence.proofs['wecom.calendar'] = { state: 'fault', reason: 'expired', checkedAt };
  expect(reason()).toBe('expired');
  evidence.proofs['wecom.calendar'].reason = 'unauthorized';
  expect(reason()).toBe('denied');
  evidence.changed = true;
  expect(reason()).toBe('changed');
});

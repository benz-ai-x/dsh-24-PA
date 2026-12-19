import { expect, it } from 'vitest';
import { PANEL_RPC, registerPanel } from '../../lib/panel.js';

// Keep this inventory independent of the registries under test. Each value
// names the owning method proved by dispatch through the actual panel route.
const endpoints = {
  'skills.catalog': 'workspaceSkills.management.list', 'skills.runs': 'skillRuns.list', 'skills.run': 'skillRuns.inspect',
  plans: 'taskPlans.list', 'plans.summary': 'taskPlans.summary', 'plans.inspect': 'taskPlans.inspect', 'plans.draft': 'taskPlans.draft',
  'plans.preview': 'taskPlans.preview', 'plans.settings-preview': 'taskPlans.settingsPreview',
  'plans.run-preview': 'planEngine.previewRun', 'plans.migration-preview': 'taskPlans.migrationPreview',
  runs: 'runHistory.list', 'runs.summary': 'runHistory.summary', 'runs.export': 'runHistory.export',
  'runs.diagnostics': 'runHistory.diagnostics', 'work.inspect': 'runHistory.work', 'worker.run': 'workerRuns.inspect',
  snapshot: 'runHistory.overview', home: 'sourcePanel.home', applications: 'applicationAccess.list', installation: 'installationStatus.read',
  'application.sample': 'applicationAccess.sample', action: 'ttsProbe', 'feishu.setup': 'feishuSetup.handle',
  memory: 'memorySnapshot', 'memory.history': 'memorySnapshot', health: 'maintenanceHealth.report',
  budget: 'modelBudgets.snapshot', 'health.snapshot': 'maintenanceHealth.snapshot', 'health.test.preview': 'connectionTests.preview',
  'workspace.evidence': 'workspacePreferences.evidence', 'workspace.config-impact': 'workspacePreferences.impact', 'notes.queue': 'reviewQueue',
  materials: 'materialSnapshot', minutes: 'minutesSnapshot', roles: 'listRoles', reminders: 'reminders.list',
  digests: 'digestCatalog.list', 'apps.compose': 'applications.compose', 'apps.preview': 'applications.preview',
  'skills.inspect': 'workspaceSkills.management.inspect', 'skills.export': 'workspaceSkills.management.exportMarkdown',
  'skills.package': 'workspaceSkills.management.downloadPackage', 'skills.package-content': 'workspaceSkills.management.packageContent',
  'skills.version': 'workspaceSkills.packages.inspect', 'skills.preview': 'skillRuns.preview',
  desktop: 'ownerWorkspace.desktop', 'desktop.change': 'ownerWorkspace.desktop', 'project.meetings': 'ownerWorkspace.meeting',
  sources: 'sourcePanel.sources', calendar: 'sourcePanel.calendar', backups: 'maintenance.backups.list',
  'backups.detail': 'maintenance.backups.detail', todos: 'sourcePanel.todos', weixin: 'weixinEntry.panel',
};

const actions = {
  'workspace.bind': 'bind', 'workspace.start': 'startWorkspace', 'workspace.reload': 'workspacePreferences.reload',
  'workspace.config-update': 'workspacePreferences.update', 'workspace.secret-update': 'workspacePreferences.updateSecrets',
  'connection.check': 'connectionDiagnostics.verifyFeishu', 'connection.wecom-check': 'connectionDiagnostics.verifyWecom', 'application.check': 'applicationAccess.verify',
  'health.check': 'maintenanceHealth.check', 'health.test': 'connectionTests.execute', 'health.test.cleanup': 'connectionTests.cleanup',
  'health.identity-accept': 'connectionDiagnostics.acceptWecomIdentity', 'notes.poll': 'pollPendingNotes',
  'ontology.act': 'ontologyDesktop', 'ontology.read': 'ontologyDesktop', 'ontology.catalog': 'ontologyDesktop',
  'material.change': 'changeMaterial', 'notes.remind-poll': 'dispatchReviewReminders', 'digest.supervise': 'digestCommands.supervise',
  'digest.reschedule': 'digestCommands.change', 'digest.set-skill': 'digestCommands.change', 'digest.set-voice': 'digestCommands.change',
  'digest.run-now': 'digestCommands.change', 'tts.probe': 'ttsProbe', 'tts.test': 'ttsTestSend', 'robot.open': 'openLocalSession',
  'role.register': 'registerRole', 'work.list': 'runHistory.workList', 'project.meeting': 'ownerWorkspace.meeting',
  'work.change': 'workControls.change', 'work.recheck': 'workControls.recheck', 'skill.change': 'workspaceSkills.change',
  'app.change': 'applications.change', 'skill.run': 'skillRuns.command', 'budget.release': 'modelBudgets.grant',
  'plan.change': 'taskPlans.submit', 'plan.delivery': 'planResults.change', 'source.check': 'sourceVerification.source',
  'calendar.verify': 'sourceVerification.calendar', 'todos.verify': 'sourceVerification.todos',
  'test.inject': 'transport.inject', 'weixin.change': 'weixinEntry.panel',
};

const preflights = new Set([
  'plans.preview', 'plans.settings-preview', 'plans.run-preview', 'plans.migration-preview',
  'application.sample', 'health.test.preview', 'workspace.config-impact', 'apps.compose', 'apps.preview', 'skills.preview',
]);
const standalone = new Set(['desktop', 'desktop.change', 'action', 'feishu.setup']);

function fixture() {
  const trace = [];
  function stub(path, allowed) {
    return new Proxy(() => {}, {
      get(_value, key) {
        if (key === 'then') return undefined;
        if (allowed && !allowed.includes(key)) throw new Error(`Undeclared panel dependency: ${String(key)}`);
        if (!path && ['closed', 'workspace', 'config'].includes(key)) return null;
        return stub(path ? path + '.' + key : key);
      },
      apply(_value, _scope, args) {
        trace.push({ path, args });
        if (path === 'inspectWorkspace') return args[0]();
        if (path === 'runHistory.projectPanel') return { items: [], deliveries: [] };
        if (path === 'getTransport') return { inject: stub('transport.inject') };
        if (path === 'snapshot') return { workspace: null };
        if (path === 'listRoles') return [];
        if (['repos.workItems.list', 'repos.outbox.recent'].includes(path)) return Promise.resolve([]);
        return Promise.resolve({});
      },
    });
  }
  let route;
  const runtime = stub('', [
    'bind', 'changeMaterial', 'closed', 'config',
    'desktopSessionId', 'dispatchReviewReminders', 'getTransport', 'inspectWorkspace', 'listRoles',
    'materialSnapshot', 'memorySnapshot', 'minutesSnapshot', 'ontologyDesktop', 'openLocalSession',
    'pollPendingNotes', 'registerRole', 'repos', 'reviewQueue',
    'snapshot', 'startWorkspace', 'ttsProbe', 'ttsTestSend', 'weixin',
    'workspace',
  ]);
  const services = stub('', [
    'applicationAccess', 'applications', 'connectionDiagnostics', 'connectionTests', 'digestCatalog',
    'digestCommands', 'feishuSetup', 'installationStatus', 'maintenance', 'maintenanceHealth',
    'modelBudgets', 'ownerWorkspace', 'planEngine', 'planResults', 'reminders',
    'runHistory', 'skillRuns', 'sourcePanel', 'sourceVerification', 'taskPlans',
    'weixinEntry', 'workControls', 'workerRuns', 'workspacePreferences', 'workspaceSkills',
  ]);
  registerPanel({ effect: attach => attach(), connection: { fetch: { register: value => { route = value; } } } }, runtime, services);
  const request = async (endpoint, payload) => {
    trace.length = 0;
    const response = await route.fetch(new Request('http://localhost/api/24pa', { method: 'POST',
      body: JSON.stringify({ endpoint, payload }) }));
    return { result: await response.json(), trace: [...trace] };
  };
  return { request };
}

it('回读原 55 个端点与 42 个动作，经实际 RPC 注册表分发到对应方法', async () => {
  expect(Object.values(PANEL_RPC.endpoints).sort()).toEqual(Object.keys(endpoints).sort());
  expect(Object.values(PANEL_RPC.actions).sort()).toEqual(Object.keys(actions).sort());
  expect(Object.keys(endpoints)).toHaveLength(55);
  expect(Object.keys(actions)).toHaveLength(42);
  const { request } = fixture();
  const basis = { workspaceBinding: 'A', mode: 'inspect', id: 'sample', config: {}, values: {}, definition: {}, event: {} };
  for (const [endpoint, target] of Object.entries(endpoints)) {
    const payload = { ...basis, type: 'tts.probe' };
    const { result, trace } = await request(endpoint, payload);
    expect(result.ok, JSON.stringify({ endpoint, result })).toBe(true);
    expect(trace.map(row => row.path), endpoint).toContain(target);
    expect(trace.filter(row => row.path === 'inspectWorkspace').length > 0, endpoint).toBe(!standalone.has(endpoint));
    if (preflights.has(endpoint)) expect(trace[0].path, endpoint).toBe('inspectWorkspace');
    if (endpoint === 'desktop') expect(trace[0].args[0]).toEqual({ op: 'read', workspaceBinding: 'A' });
  }
  for (const [type, target] of Object.entries(actions)) {
    const { result, trace } = await request('action', { ...basis, type });
    expect(result.ok, JSON.stringify({ type, result })).toBe(true);
    expect(trace.map(row => row.path), type).toContain(target);
    if (['source.check', 'calendar.verify', 'todos.verify'].includes(type)) {
      expect(trace[0].path).toBe(target);
      expect(trace.map(row => row.path)).not.toContain('inspectWorkspace');
    }
  }
  expect((await request('constructor', {})).result).toMatchObject({ ok: false });
  expect((await request('action', { type: 'constructor' })).result).toMatchObject({ ok: false });
});

// Run with a private local copy of each CLI and tarball. No existing profile or workspace is used.
// node scripts/upgrade-rc-ui.mjs <alpha-bin.js> <alpha.tgz> <rc-bin.js> <rc.tgz> <private-output-dir> [--source]
// Use --source for a freshly packed checkout. The five-argument form tests the published RC.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { bootHost } from '../packages/24pa/tests/helpers/host.mjs';
import { startMockLlm } from '../packages/24pa/tests/helpers/mock-llm.mjs';
import { migrationsFor } from '../packages/24pa/lib/db.js';
import { checkUpgradeSchema } from './ui-observations.mjs';
import { openPanelChrome } from './ui-chrome.mjs';

const args = process.argv.slice(2);
const sourceBuild = args.at(-1) === '--source';
if (sourceBuild) args.pop();
if (args.length !== 5) throw new Error('Supply alpha-bin.js alpha.tgz rc-bin.js rc.tgz private-output-dir [--source]');
const [alphaBin, alphaPackage, rcBin, rcPackage, output] = args.map(path => resolve(path));
const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const mode = async file => (await stat(file)).mode & 0o777;
const json = async file => JSON.parse(await readFile(file, 'utf8'));
const report = { head: process.env.PA24_UI_HEAD || null, node: process.version, packages: [],
  target: sourceBuild ? 'source' : '0.3.0-rc.1.2', targetSchema: sourceBuild ? migrationsFor('sqlite').at(-1).version : 42,
  alphaSha256: await sha(alphaPackage), rcSha256: await sha(rcPackage), checks: [], passed: false };
assert.equal(report.alphaSha256, 'fb0e8f572395113647c3555db0b57e824b88432680f57e1cd480da4fef50cc55');
await mkdir(output, { recursive: true, mode: 0o700 });
const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-upgrade-')));
const home = join(root, 'home'), workspace = join(root, 'workspace');
const agents = join(workspace, 'AGENTS.md'), ledger = join(workspace, 'data', 'pa24.db');
const identity = join(workspace, '.24pa/ledger-identity.json'), secrets = join(workspace, '.24pa/secrets.json');
const ownerRule = '本人的工作规则：先核对日历，再做安排。';
const planTitle = '隔离升级验收晨报', legacyInput = '旧版会话保留检查', newInput = '升级后继续本次会话';
const config = {
  version: 1, mode: 'demo', storage: 'sqlite', larkProfile: 'default', ownerOpenId: 'ou_upgrade_fixture',
  folderToken: '', tasklistId: '', calendarId: 'primary', timeZone: 'Asia/Tokyo',
  calendarChannel: 'feishu', todoChannel: 'feishu', notifyChannel: 'feishu',
  appIdEnv: 'PA24_FEISHU_APP_ID', appSecretEnv: 'PA24_FEISHU_APP_SECRET', pgDsnEnv: 'PA24_PG_DSN',
  maxWorkers: 2, enabledWorkers: ['skill', 'memo', 'digest', 'calendar'], workerModels: {},
  extraBusinessSkills: ['daily-planning', 'daily-review'], diagnosticRetentionDays: 27,
};
process.env.PA24_E2E_STORAGE = 'sqlite';
let model, host, ui, port;
async function open(stage) {
  const legacy = stage === 'alpha';
  const bin = legacy ? alphaBin : rcBin, packageSpec = legacy ? alphaPackage : rcPackage;
  const cli = await json(join(dirname(bin), '../package.json'));
  assert.equal(cli.version, legacy ? '0.3.0-alpha.1' : '0.3.0-rc.1');
  host = await bootHost({ root, bin, packageSpec, vendorClis: false, extraPlugins: [], port, reuseInstalled: stage === 'restart',
    env: { PA24_WORKSPACE: legacy ? workspace : '', PA24_TRANSPORT: 'fake',
      PA24_FEISHU_APP_ID: '', PA24_FEISHU_APP_SECRET: '', PA24_VOLC_TTS_KEY: '', PA24_PG_DSN: '',
      DEEPSEEK_BASE_URL: model.url, DEEPSEEK_API_KEY: 'test-key' },
    beforeBoot: async ({ profile }) => {
      const pkg = await json(join(profile, 'node_modules/@benz-ai-x/dsh-24pa/package.json'));
      assert.equal(pkg.engines.dsh, cli.version);
      assert.equal(pkg.version, legacy ? '0.3.0-alpha.1.1' : '0.3.0-rc.1.2');
      report.packages.push({ stage, host: cli.version, plugin: pkg.version });
    } });
  port ??= Number(new URL(host.url).port);
  assert.equal(Number(new URL(host.url).port), port);
  const state = await host.waitUntil(s => !!s.workspace?.localSessionId, { label: '原工作区及本地会话' });
  const health = state.readiness.items.find(item => item.id === 'host');
  assert.equal(health?.state, 'ok');
  assert.ok(health.message.includes('dsh ' + cli.version) && health.message.includes(report.packages.at(-1).plugin));
  assert.equal(state.workspace.path, workspace);
  assert.equal((await json(join(home, '24pa/workspace.json'))).path, workspace);
  if (!legacy) assert.equal(state.setupState, 'ready');
  return state;
}

function checkLedger(planId) {
  const db = new DatabaseSync(ledger, { readOnly: true });
  try {
    assert.equal(db.prepare('pragma quick_check').get().quick_check, 'ok');
    const row = db.prepare('select id, title, owner_enabled from pa24_digest_plan').all();
    assert.equal(row.length, 1);
    assert.equal(row[0].id, planId);
    assert.equal(row[0].title, planTitle);
    assert.equal(row[0].owner_enabled, 0);
    assert.equal(db.prepare('select count(*) as count from pa24_outbox').get().count, 0);
    return db.prepare('select max(version) as version from pa24_schema_migrations').get().version;
  } finally { db.close(); }
}

async function prompt(state, text) {
  const { sessionId } = await host.api('action', { type: 'robot.open', workspaceBinding: state.workspaceBinding });
  assert.equal(sessionId, state.workspace.localSessionId);
  await host.remote('session/prompt', { request: { requestId: randomUUID(), sessionId, mode: 'queue',
    content: [{ type: 'text', text }], clientTimeZone: config.timeZone } });
  const received = () => model.requests.find(request => JSON.stringify(request.inputs).includes(text));
  await host.waitUntil(() => !!received(), { label: '模型替身收到本地会话输入' });
  const sessions = (await host.remote('session/list', { _request: {} })).items;
  assert.equal(sessions.find(s => s.sessionId === sessionId)?.blank, false);
  return received();
}

const hidden = "JSON.parse(localStorage.getItem('pa24.panelCards.hidden'))?.setup";
const click = async selector => {
  const node = 'document.querySelector(' + JSON.stringify(selector) + ')';
  await ui.waitFor(node + '?.getClientRects().length', selector);
  await ui.evaluate(node + '.click()');
};
async function park() {
  await ui.send('Page.navigate', { url: 'about:blank' });
  await ui.waitFor("location.href === 'about:blank'", 'park browser before shutdown');
  await host.stop({ keepRoot: true });
}
try {
  const scriptPath = join(root, 'model.json');
  await writeFile(scriptPath, JSON.stringify({ steps: [{ text: '已保留上一轮对话。' }, { text: '继续原对话。' }] }));
  model = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json'), recordInputs: true });
  await mkdir(workspace, { mode: 0o700 });
  await writeFile(agents, '# 24私助工作区\n\n```json\n' + JSON.stringify(config, null, 2) + '\n```\n\n' + ownerRule + '\n', { mode: 0o600 });
  const old = await open('alpha'), oldBinding = old.workspaceBinding;
  assert.ok(old.workspace.accessSessionId && old.workspace.accessSessionId !== old.workspace.localSessionId);
  const secret = randomUUID();
  await host.api('action', { type: 'workspace.secret-update', workspaceBinding: oldBinding, values: { volcTtsKey: secret } });
  const { plan } = await host.api('action', { type: 'plan.change', op: 'save', title: planTitle, skillId: 'builtin:daily-planning',
    timing: { type: 'daily', time: '08:17:00' }, delivery: { channel: 'none' }, workspaceBinding: oldBinding, requestId: randomUUID() });
  assert.equal(plan.owner_enabled, false);
  const original = await prompt(old, legacyInput);
  assert.ok(original.tools.includes('pa24_delegate'));
  report.checks.push('alpha-profile-owner-local-chat-plan-secret');
  const launch = join(root, 'launch.json');
  await writeFile(launch, JSON.stringify({ url: host.url }), { mode: 0o600 });
  ui = await openPanelChrome([launch, output], 'upgrade-rc-ui.mjs');
  await ui.viewport(1440, 900, 'light');
  report.browser = await ui.version();
  await ui.openPanel();
  await click('#pa24-tab-setup');
  await ui.evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '管理卡片').click()");
  await click('[aria-label="隐藏 参数配置"]');
  await click('.pa24-manage-done');
  await ui.waitFor(hidden + "?.includes('config')", 'legacy hidden card preference');
  await park();
  report.checks.push('alpha-browser-preference');
  report.oldSchema = checkLedger(plan.id);
  checkUpgradeSchema(report.oldSchema, 39);
  const source = await sha(agents), keyStore = await sha(secrets), ledgerIdentity = await sha(identity);
  for (const path of [home, workspace]) {
    await rename(path, path + '-backup');
    await cp(path + '-backup', path, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
  }
  assert.equal(checkLedger(plan.id), report.oldSchema);
  const inode = (await stat(ledger)).ino;
  report.checks.push('offline-restore');
  const next = await open('upgrade');
  async function retained(state, days) {
    const { workspaceBinding, workspace: active } = state;
    assert.notEqual(workspaceBinding, oldBinding);
    assert.equal(active.localSessionId, old.workspace.localSessionId);
    assert.equal(active.accessSessionId, old.workspace.accessSessionId);
    for (const key of ['storage', 'ownerOpenId', 'mode', 'timeZone', 'maxWorkers', 'enabledWorkers', 'extraBusinessSkills']) {
      assert.deepEqual(active.config[key], old.workspace.config[key], key);
    }
    assert.equal(active.config.diagnosticRetentionDays, days);
    assert.deepEqual(state.secrets.volcTtsKey, { set: true, source: 'store' });
    assert.ok(!JSON.stringify(state).includes(secret), 'no secret in snapshot');
    assert.equal(await sha(secrets), keyStore);
    assert.equal(await sha(identity), ledgerIdentity);
    assert.equal((await stat(ledger)).ino, inode);
    assert.equal(await mode(agents), 0o600);
    assert.equal(await mode(secrets), 0o600);
    assert.ok((await readFile(agents, 'utf8')).includes(ownerRule));
    const info = await host.api('plans.inspect', { id: plan.id, workspaceBinding });
    for (const key of ['id', 'title', 'revision', 'status', 'skill', 'schedule_spec', 'owner_enabled', 'task_config', 'task_authorization']) {
      assert.deepEqual(info.plan[key], plan[key], key);
    }
    assert.equal(info.triggers.total, 0);
    assert.equal(state.work.length, 0);
    assert.equal(state.outbox.length, 0);
    report.newSchema = checkLedger(plan.id);
    checkUpgradeSchema(report.newSchema, report.targetSchema);
  }
  await retained(next, 27);
  assert.equal(await sha(agents), source);
  await assert.rejects(host.api('action', { type: 'workspace.config-update', workspaceBinding: oldBinding,
    config: { maxWorkers: 4 } }), /工作区已切换/);
  assert.equal(await sha(agents), source);
  report.checks.push('workspace-session-identity', 'config-ledger-plan-secret-permissions', 'stale-binding-rejected');
  const continued = await prompt(next, newInput);
  assert.ok(JSON.stringify(continued.inputs).includes(legacyInput), 'original turn missing from continuation');
  assert.ok(continued.tools.includes('pa24_delegate'));
  const chatRequests = model.requests.length;
  report.checks.push('chat-history');

  ui.info.url = host.url;
  await ui.openPanel();
  await ui.waitFor("!!document.querySelector('[data-testid=home-overview] [data-testid=quick-open]')", 'existing owner lands on home');
  assert.equal(await ui.evaluate("!!document.querySelector('[data-testid=quick-start]')"), false);
  assert.equal(await ui.evaluate("document.querySelectorAll('[id^=pa24-tab-][role=tab]').length"), 5);
  await ui.shot('rc-home');
  await click('[data-testid=quick-open]');
  await click('[data-testid=quick-home]');
  await click('#pa24-tab-setup');
  const titles = "[...document.querySelectorAll('.pa24-cap-title b')].map(node => node.textContent)";
  await ui.waitFor(titles + ".includes('工作区与配置')", 'existing workspace entry');
  assert.ok(await ui.evaluate(hidden + "?.includes('config')"));
  assert.ok(!await ui.evaluate(titles + ".includes('参数配置')"));
  report.checks.push('home-and-guide', 'original-tabs-hidden-preference');
  await click('[data-testid=settings-hub] #pa24-setting-preferences');
  await ui.waitFor("document.querySelector('#pa24-field-timeZone')?.value === 'Asia/Tokyo'", 'old time zone in daily preferences');
  await click('.pa24-detail-bar button');
  await click('#pa24-tab-home');
  await ui.waitFor("!!document.querySelector('[data-testid=home-apps]') && !!document.querySelector('[data-testid=home-scenarios]')", 'new setup entries');
  report.checks.push('daily-preferences-and-new-entries');
  await ui.openWorkView('定时任务');
  await ui.waitFor("document.querySelector('#pa24-content')?.innerText.includes('" + planTitle + "')", 'existing task in panel');
  await ui.shot('rc-plan');
  assert.equal(model.requests.length, chatRequests);
  report.checks.push('original-plan-screen-no-model-call');

  const patch = { diagnosticRetentionDays: 31 }, workspaceBinding = next.workspaceBinding;
  const impact = await host.api('workspace.config-impact', { workspaceBinding, config: patch, secretKeys: [] });
  await host.api('action', { type: 'workspace.config-update', workspaceBinding, config: patch,
    expectedConfigHash: next.workspace.sourceHash, expectedImpactVersion: impact.version });
  await retained(await host.api('snapshot'), 31);
  await park();
  const reboot = await open('restart');
  assert.notEqual(reboot.workspaceBinding, workspaceBinding);
  await retained(reboot, 31);
  ui.info.url = host.url;
  await ui.openPanel();
  await ui.waitFor("!!document.querySelector('[data-testid=home-overview]')", 'after restart');
  assert.ok(await ui.evaluate(hidden + "?.includes('config')"));
  assert.equal(model.requests.length, chatRequests);
  assert.equal(ui.errors.length, 0);
  assert.equal(await sha(rcPackage), report.rcSha256);
  report.checks.push('one-config-update', 'restart', 'no-browser-errors');
  report.passed = true;
} catch (error) {
  // A failed wait may contain the entire snapshot, private path or a launch URL.
  report.failure = { type: error.name, line: error.stack?.match(/upgrade-rc-ui\.mjs:(\d+)/)?.[1] };
} finally {
  console.log(JSON.stringify(report));
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
  await host?.stop({ keepRoot: true });
  await model?.close();
  await rm(root, { recursive: true, force: true });
  if (ui) await ui.finish(report.passed);
  if (!report.passed) process.exitCode = 1;
}

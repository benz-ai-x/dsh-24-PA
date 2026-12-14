// DSH owns the Loader, Session, schedule, and actual execution. Only the
// language model and external CLI are controlled. No browser timers or real accounts.
import { afterAll, expect, it, vi } from 'vitest';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';
import { DEFAULT_CONFIG } from '../../lib/config.js';

let root, host, llm, env, workspaceBinding;
afterAll(async () => {
  await host?.stop();
  await llm?.close();
  if (root) await rm(root, { recursive: true, force: true });
});
const api = (endpoint, input = {}) => host.api(endpoint, { ...input, workspaceBinding });
const action = input => api('action', { type: 'app.change', requestId: randomUUID(), ...input });
const boot = async (existing = {}) => {
  host = await bootHost({ env, ...existing });
  workspaceBinding = (await host.waitUntil(s => !!s.workspace?.localSessionId)).workspaceBinding;
};
const restart = async () => {
  const home = host.root;
  await host.stop({ keepRoot: true });
  await boot({ root: home, reuseInstalled: true });
};
const trial = async id => {
  const preview = await api('apps.preview', { id, purpose: 'trial' });
  const request = { op: 'trial', id, requestId: randomUUID(), fingerprint: preview.fingerprint, confirm: true };
  const [first, duplicate] = await Promise.all([action(request), action(request)]);
  expect(first.run.id).toBe(duplicate.run.id);
  let detail;
  await vi.waitFor(async () => {
    detail = await api('skills.run', { runId: first.run.id });
    expect(['running', 'pending']).not.toContain(detail.run.status);
  }, { timeout: 20000 });
  expect(detail.run).toMatchObject({ trial: true, mode: 'local', status: 'completed', delivery_status: 'not_requested',
    tools: [], version_id: preview.versionId });
  expect(detail.calls).toHaveLength(0);
  expect(detail.deliveries).toHaveLength(0);
  return detail.run;
};

it('S58–S60 真实晨报与周报，草稿只读试用、发布、启用、页面关闭后原生计划执行及重启追溯', async () => {
  root = await mkdtemp(join(tmpdir(), 'pa24-app-'));
  const workspace = join(root, 'workspace'), bin = join(root, 'bin');
  await mkdir(workspace); await mkdir(bin);
  const cli = join(bin, 'wecom-cli'), state = join(root, 'wecom.json');
  await writeFile(cli, '#!/bin/sh\nexec "' + process.execPath + '" "' + fileURLToPath(new URL('../helpers/stub-wecom-cli.mjs', import.meta.url)) + '" "$@"\n');
  await chmod(cli, 0o755);
  const ownerUserid = 'wou_test_owner';
  await writeFile(state, JSON.stringify({ ownerUserid }));
  const todos = title => writeFile(state + '.todos.jsonl', JSON.stringify({ todo_id: 'todo-test', title, status: 'proceed',
    creator: { userid: ownerUserid }, followers: [{ userid: ownerUserid, user_status: 'accept' }] }) + '\n');
  await todos('首份合成核对表');
  const config = { ...DEFAULT_CONFIG, storage: 'sqlite', mode: 'feishu', ownerOpenId: 'ou_example', folderToken: 'unused', tasklistId: 'unused',
    calendarChannel: 'wecom', todoChannel: 'wecom', enabledWorkers: ['calendar', 'tasks', 'skill'], extraBusinessSkills: [] };
  await writeFile(join(workspace, 'AGENTS.md'), '# 工作区\n\n' + '```json\n' + JSON.stringify(config) + '\n```');
  const scriptPath = join(root, 'steps.json');
  await writeFile(scriptPath, JSON.stringify({ onlySkillRuns: true, steps: [] }));
  llm = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json'), recordInputs: true,
    beforeReply: (body, step) => {
      const input = JSON.stringify(body.messages);
      if (!step.tool) step.text = ['首份合成核对表', '更新后的核对表'].find(title => input.includes(title)) ?? '资料暂不完整';
    } });
  env = { PA24_WORKSPACE: workspace, PA24_WECOM_STUB_STATE: state, PATH: bin + delimiter + process.env.PATH,
    DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url };
  await boot();
  const morning = 'builtin:daily-planning';
  expect((await api('plans')).total).toBe(0);
  const original = await api('apps.compose', { id: morning });
  expect(original).toMatchObject({ id: morning, builtin: true, trialCount: 0 });
  expect(original.markdown).toContain('daily_plan_save');
  const initial = await api('apps.preview', { id: morning, purpose: 'trial' });
  expect(initial.missing).toContainEqual(expect.objectContaining({ code: 'unchecked', name: '企微原日历来源', nameEn: 'WeCom calendar' }));
  const first = await trial(morning);
  expect(first.result).toContain('尚未核对');
  expect(first.result).toContain('未外发');
  expect(first.resultEn).toContain('Read-only trial');
  expect(first.resultEn).toContain('nothing was sent');
  expect(first.resultEn).toContain('Read access to WeCom calendar has not been verified');
  expect(first.resultEn).toContain('资料暂不完整');
  expect(first.resultEn).not.toMatch(/试运行|尚未核对|未外发|原日历来源/);
  const copy = await api('apps.compose', { copyFrom: morning });
  const personal = await action({ op: 'save', draft: copy.draft, schedule: copy.schedule, copyFrom: copy.copyFrom });
  expect(personal.id).toMatch(/^managed:/);
  expect((await api('apps.compose', { id: morning })).fingerprint).toBe(original.fingerprint);
  const text = '每周五下午五点，帮我把这周的日程和待办整理成工作周报，发到飞书';
  expect((await api('apps.compose', { text: '明天提醒我提交周报' })).oneOff).toBe(true);
  const partial = await api('apps.compose', { text: '每周五把日程和待办整理成周报，别发到飞书' });
  expect(partial.schedule).toBeNull();
  const localOnly = await action({ op: 'save', draft: partial.draft, schedule: null });
  const reopened = await api('apps.compose', { id: localOnly.id });
  expect(reopened.draft.scheduleDefaults).toEqual({ repeat: 'weekly', weekdays: [5], channel: 'none' });
  expect(reopened.schedule).toBeNull();
  expect((await api('plans')).total).toBe(0);
  const proposed = await api('apps.compose', { text });
  expect(proposed.schedule).toMatchObject({ time: '17:00', channel: 'feishu', weekdays: [5] });
  for (const mixed of [
    '每周五下午五点，把这周的日程和待办整理成工作周报，通过飞书发送，请把文字版晨报发到企微。',
    '把文字版晨报发到企微。每周五下午五点，把这周的日程和待办整理成工作周报，发到飞书。',
  ]) {
    const weekly = await api('apps.compose', { text: mixed });
    expect(weekly.schedule).toEqual(proposed.schedule);
    expect(weekly.markdown).toEqual(proposed.markdown);
  }
  expect(llm.requirements).toHaveLength(5);
  expect((await api('plans')).total).toBe(0);
  const draft = { ...proposed.draft, sources: ['todo'], steps: '只汇总待办，标注还需跟进的事项。' };
  const save = { op: 'save', requestId: randomUUID(), draft, schedule: proposed.schedule };
  const saved = await action(save), id = saved.id;
  expect((await api('skills.catalog')).entries.find(row => row.id === id)).toMatchObject({ applicationEditor: true, managedStatus: 'draft' });
  expect((await action(save)).id).toBe(id);
  expect(saved.markdown).toContain('task_list');
  expect(saved.markdown).not.toContain('calendar_query');
  expect(saved.markdown).toContain('只可使用勾选的资料「待办」');
  expect(saved.activeVersion).toBeNull();
  await restart();
  expect((await action(save)).id).toBe(id);
  expect((await api('apps.compose', { id })).draft).toEqual(draft);
  await action({ type: 'source.check', sourceId: 'legacy-todo-wecom' });
  const before = await readFile(state + '.calls.jsonl', 'utf8');
  const checked = await api('apps.preview', { id, purpose: 'trial' });
  expect(checked.permissions).toEqual([{ id:'legacy-todo-wecom', domain: 'todo', name: '企微原待办来源', nameEn: 'WeCom task list' }]);
  expect(await readFile(state + '.calls.jsonl', 'utf8')).toBe(before);
  const sample = await trial(id);
  expect(sample.result).toContain('首份合成核对表');
  expect(sample.resultEn).toContain('WeCom task list · 1 task');
  expect(sample.resultEn).toContain('首份合成核对表');
  expect(sample.resultEn).not.toMatch(/试运行|未外发|原待办来源|项待办/);
  expect(sample.parameters.report).not.toHaveProperty('coverageEn');
  await todos('更新后的核对表');
  expect((await trial(id)).result).toContain('更新后的核对表');
  expect((await readFile(state + '.calls.jsonl', 'utf8')).includes('"calendar"')).toBe(false);
  const published = await action({ op: 'publish', id, versionId: saved.versionId, expectedRevision: saved.revision,
    confirm: true, fingerprint: saved.fingerprint });
  expect(published.activeVersion).toBe(saved.versionId);
  expect((await api('plans')).total).toBe(0);
  const schedule = { ...proposed.schedule, channel: 'none', timeZone: 'UTC' };
  const overview = async () => {
    const { counts, active } = await api('skills.runs', { overview: true });
    expect(active.every(row => !('snapshot' in row) && !('result' in row))).toBe(true);
    return counts.find(row => row.skill_id === id);
  };
  expect(await overview()).toBeUndefined();
  expect((await api('skills.catalog')).entries.find(entry => entry.id === id)).toMatchObject({
    applicationEditor: true, unpublished: false, applicationSources: ['todo'],
  });
  const prepare = () => api('apps.preview', { id, purpose: 'enable', schedule });
  const setup = await prepare();
  expect(setup.missing.length).toBeGreaterThan(0);
  expect(setup.grant.extraBusinessSkills).toHaveLength(1);
  const result = await action({ type: 'workspace.config-update', config: setup.grant });
  workspaceBinding = result.workspaceBinding;
  const preview = await prepare();
  expect(preview.missing).toEqual([]);
  expect(preview.authorization.readTargets.map(t => t.domain)).toEqual(['todo']);
  expect(preview.authorization.delivery).toBeNull();
  expect(preview.trialCount).toBe(2);
  const enable = { op: 'enable', id, schedule, requestId: randomUUID(), fingerprint: preview.fingerprint, confirm: true };
  await expect(action({ ...enable, confirm: false })).rejects.toThrow();
  await expect(action({ ...enable, schedule: { ...schedule, time: '01:03' } })).rejects.toThrow();
  const [one, other] = await Promise.all([action(enable), action({ ...enable, requestId: randomUUID() })]);
  expect(one.plan.id).toBe(other.plan.id);
  const existing = await api('plans.preview', {id:one.plan.id,rebind:true});
  expect(existing.sourceLabels).toEqual([{ id:'legacy-todo-wecom',name:'企微原待办来源',nameEn:'WeCom task list' }]);
  expect(existing.sourceLabels).toEqual(preview.sourceLabels);
  expect(one.plan.schedule_id).toBeTruthy();
  expect((await api('plans', { skillId: id })).total).toBe(1);
  expect(await overview()).toMatchObject({ total: 1, enabled: 1, blocked: 0 });
  await restart();
  expect((await api('skills.run', { runId: sample.id })).run).toMatchObject({ result: sample.result, resultEn: sample.resultEn });
  expect((await action(enable)).plan.id).toBe(one.plan.id);
  const nextMinute = new Date(Math.ceil((Date.now() + 15000) / 60000) * 60000);
  const soon = { timeZone: 'UTC', repeat: 'daily', time: nextMinute.toISOString().slice(11,16), channel: 'none' };
  const soonPreview = await api('apps.preview', { id, purpose: 'enable', schedule: soon });
  expect(new Date(soonPreview.firstAt).toISOString()).toBe(nextMinute.toISOString());
  await writeFile(scriptPath, JSON.stringify({ onlySkillRuns: true, steps: [
    { tool: { name: 'pa24_work', input: { action: 'task_list', status: 'all' } } }, { text: '由工具回执填充' },
  ] }));
  const scheduled = await action({ op: 'enable', id, schedule: soon, confirm: true, fingerprint: soonPreview.fingerprint });
  expect(scheduled.plan.id).not.toBe(one.plan.id);
  expect((await api('plans', { skillId: id })).total).toBe(2);
  expect(await overview()).toMatchObject({ total: 2, enabled: 2 });
  // Leave the panel completely idle across the native wake-up.
  await new Promise(resolve => setTimeout(resolve, nextMinute.getTime() - Date.now() + 1500));
  let run;
  await vi.waitFor(async () => {
    const history = await api('runs', { kind: 'runs', skillId: id, planId: scheduled.plan.id, range: 'all' });
    expect(history.rows).toHaveLength(1);
    run = await api('skills.run', { runId: history.rows[0].id });
    expect(run.run.status).toBe('completed');
  }, { timeout: 20000, interval: 600 });
  expect(run.run).toMatchObject({ trigger_kind: 'schedule', plan_id: scheduled.plan.id, version_id: saved.versionId,
    delivery_status: 'not_requested', trial: false });
  expect(run.run.result).toContain('更新后的核对表');
  expect(run.run).not.toHaveProperty('resultEn');
  expect(run.calls).toHaveLength(1);
  const inputs = llm.requests.filter(r => JSON.stringify(r.inputs).includes(run.run.id));
  expect(JSON.stringify(inputs[0].inputs)).toContain('只可使用勾选的资料「待办」');
  expect(JSON.stringify(inputs[0].inputs)).toContain('发送渠道和收件人仅由本人另行确认的任务决定');
  expect(JSON.stringify(inputs[0].inputs)).not.toContain('发到飞书');
  expect((await api('snapshot')).outbox).toEqual([]);
  await restart();
  expect((await api('skills.run', { runId: run.run.id })).run.result).toEqual(run.run.result);
  expect((await api('runs', { kind: 'runs', skillId: id, planId: scheduled.plan.id, range: 'all' })).total).toBe(1);
  // Pausing the future schedule does not erase the run. An old enable
  // receipt must not re-enable the plan the owner deliberately paused.
  const current = (await api('plans.inspect', { id: one.plan.id })).plan;
  const paused = (await action({ type: 'plan.change', op: 'pause', id: current.id, expectedRevision: current.revision })).plan;
  expect((await action(enable)).plan).toMatchObject({ id: current.id, status: 'paused', owner_enabled: false });
  expect((await action({ ...enable, requestId: randomUUID() })).plan).toMatchObject({ id: current.id, status: 'paused', owner_enabled: false });
  expect(await overview()).toMatchObject({ total: 2, enabled: 1 });
  const adjust = { id, purpose: 'enable', schedule: { ...schedule, time: '16:30' }, planId: current.id, expectedRevision: paused.revision };
  const adjustment = await api('apps.preview', adjust);
  expect((await action({ ...adjust, op: 'enable', confirm: true, fingerprint: adjustment.fingerprint })).plan)
    .toMatchObject({ id: current.id, status: 'active', owner_enabled: true });
  expect((await api('plans', { skillId: id })).total).toBe(2);
  const brief = { id: morning, purpose: 'enable', schedule: { ...schedule, time: '08:30' } };
  const grant = (await api('apps.preview', brief)).grant;
  expect(grant.extraBusinessSkills).toContain('daily-planning');
  expect(grant.enabledWorkers).not.toContain('reminders');
  workspaceBinding = (await action({ type: 'workspace.config-update', config: grant })).workspaceBinding;
  const prepared = await api('apps.preview', brief);
  expect(prepared.missing).toEqual([]);
  const morningPlan = await action({ ...brief, op: 'enable', confirm: true, fingerprint: prepared.fingerprint });
  expect(morningPlan.plan).toMatchObject({ status: 'active', skill: 'daily-planning' });
  expect((await api('plans', { skillId: morning })).total).toBe(1);
  expect((await api('snapshot')).outbox).toEqual([]);
  const ready = await api('apps.preview', { id, purpose: 'trial' });
  await writeFile(state, JSON.stringify({ ownerUserid: 'wou_different_owner' }));
  const changed = await action({ id, op: 'trial', confirm: true, fingerprint: ready.fingerprint });
  expect(changed.run.parameters.report.facts).toHaveLength(0);
  expect(JSON.stringify(changed.run.parameters.report)).not.toContain('更新后的核对表');
  expect(JSON.stringify(changed.run.parameters.report.coverage)).toContain('未能核验');
}, 180000);

import { expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';

it.each(['已有工作区', '新建后重启'])('%s的空白会话恢复后，真实 DSH 仅在确认后核验选定听记和腾讯文档', async scenario => {
  const root = await mkdtemp(join(tmpdir(), 'pa24-read-sample-'));
  const workspace = join(root, 'workspace'), log = join(root, 'samples.ndjson');
  const calls = async () => (await readFile(log, 'utf8')).split('\n').filter(Boolean).map(JSON.parse);
  let host, model;
  try {
    await writeFile(log, '');
    const config = { ...DEFAULT_CONFIG, storage: 'sqlite', extraLocalTools: ['mcp__qwennote__get_minutes_ai_summary', 'mcp__tencent-docs__*'] };
    if (scenario === '已有工作区') {
      await mkdir(workspace);
      await writeFile(join(workspace, 'AGENTS.md'), '# 24私助\n\n\x60\x60\x60json\n' + JSON.stringify(config) + '\n\x60\x60\x60\n');
    }
    model = await startMockLlm({ scriptPath: join(root, 'model.json'), logPath: join(root, 'requests.json') });
    const env = { PA24_WORKSPACE: scenario === '已有工作区' ? workspace : '', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: model.url };
    const beforeBoot = ({ addPatch }) => addPatch([
      '- id: mcp-manager', '  config:', '    servers:',
      ...['qwennote', 'tencent-docs'].flatMap(server => [
        '      ' + server + ':', '        transport: stdio', '        command: ' + JSON.stringify(process.execPath),
        '        args: ' + JSON.stringify([resolve('tests/helpers/sample-mcp.mjs'), server, log]),
        '        toolLoading: ' + (server === 'qwennote' ? 'eager' : 'on-demand'),
      ]),
    ].join('\n'));
    host = await bootHost({ root, env, beforeBoot });
    if (scenario === '新建后重启') {
      const { setupToken } = await host.waitUntil(s => s.setupState === 'new');
      const initial = await host.api('action', { type: 'workspace.start', setupToken });
      await host.api('action', { type: 'workspace.config-update', workspaceBinding: initial.workspaceBinding,
        expectedConfigHash: initial.workspace.sourceHash, config: { extraLocalTools: config.extraLocalTools } });
      await host.stop({ keepRoot: true });
      host = await bootHost({ root, env, beforeBoot, reuseInstalled: true });
    }
    const { workspaceBinding, workspace: { localSessionId, configVersion } } = await host.waitUntil(s => s.workspace?.localSessionId);
    const desk = (op, data) => host.api('desktop.change', { workspaceBinding, op, ...data });
    const read = () => host.api('desktop', { workspaceBinding });
    const proposal = await desk('goal_preview', { text:'帮我接入听记和腾讯文档', expectedRevision:0,requestId:'materials' });
    const { state } = await desk('goal_save', { ...proposal, expectedRevision:0,confirm:true });
    const goalId = state.items[0].sourceId;
    const apps = () => host.api('applications', { workspaceBinding });
    const sample = (app, reference, extra = {}) => host.api('application.sample', { app, reference, workspaceBinding, configVersion, ...extra });
    // The DSH browser may reuse the workspace's blank session and reset its
    // preset (#297) even though the panel already holds local SQLite drafts.
    const sessions = async () => (await host.remote('session/list', { _request: {} })).items;
    const original = await sessions();
    const cwd = (await host.api('snapshot')).workspace.path;
    expect(await host.remote('session/create', { request: { sessionId: localSessionId, cwd } })).toMatchObject({ sessionId: localSessionId });
    expect((await host.api('snapshot')).workspace.localSessionId).toBeNull();
    expect((await sessions()).find(s => s.sessionId === localSessionId)).toMatchObject({ blank: true, cwd });
    const recovery = await sample('qwennote', 'meeting-1', { goalId });
    expect(recovery).toMatchObject({ state: 'sessionRecovery', token: expect.any(String) });
    expect((await host.api('snapshot')).workspace.localSessionId).toBeNull();
    expect((await read()).items).toEqual(state.items);
    expect(await calls()).toEqual([]);
    const repair = { restore: true, confirm: true, goalId, token: recovery.token };
    expect(await sample('qwennote', undefined, repair)).toEqual({ state: 'restored' });
    expect((await host.api('snapshot')).workspace.localSessionId).toBe(localSessionId);
    expect((await sessions()).map(row => row.sessionId).sort()).toEqual(original.map(row => row.sessionId).sort());
    expect((await read()).items).toEqual(state.items);
    expect((await sample('qwennote', undefined, repair)).state).toBe('stale');
    expect(await calls()).toEqual([]);
    const preview = await sample('qwennote', 'meeting-1', { goalId });
    expect(preview.state).toBe('preview');
    expect(await calls()).toEqual([]);
    expect((await apps()).minutes.configured).toBe(true);
    expect((await host.remote('session/list', { _request: {} })).items.find(s => s.sessionId === localSessionId)?.blank).toBe(true);
    expect((await read()).goalProofs).toEqual({});
    const confirm = { token: preview.token, confirm: true,goalId };
    expect((await sample('qwennote', 'meeting-1', { ...confirm, goalId:undefined })).state).toBe('stale');
    const first = await sample('qwennote', 'meeting-1', confirm);
    expect(first).toMatchObject({ state: 'read', title: '周会', excerpt: '会议纪要正文' });
    expect((await sample('qwennote', 'meeting-1', confirm)).state).toBe('stale');
    const doc = await sample('docs', 'D123', { goalId });
    expect(doc.state).toBe('preview');
    expect(await calls()).toHaveLength(1);
    expect(await sample('docs', 'D123', { token: doc.token, confirm: true, goalId })).toMatchObject({ state: 'read', title: '周报' });
    const empty = await sample('docs', 'empty');
    expect((await sample('docs', 'empty', { token: empty.token, confirm: true })).state).toBe('empty');
    const links = await apps();
    const evidence = (await read()).goalProofs;
    expect(evidence[goalId]).toMatchObject({ minutes:{state:'read',checkedAt:first.checkedAt},docs:{state:'read'} });
    expect(JSON.stringify(evidence)).not.toMatch(/D123|meeting-1|本周进度|account-private/);
    await host.stop({ keepRoot:true });
    host = await bootHost({root,env,beforeBoot,reuseInstalled:true});
    const restored = await host.waitUntil(s => s.workspace?.localSessionId);
    expect((await host.api('desktop', {workspaceBinding:restored.workspaceBinding})).goalProofs).toEqual(evidence);
    expect(links.samples).toMatchObject({ docs: { state: 'empty' }, qwennote: { state: 'read' } });
    expect(JSON.stringify(links)).not.toMatch(/会议纪要正文|本周进度|account-private/);
    expect(await calls()).toEqual([
      ['qwennote', 'get_minutes_ai_summary', { minutes_id: 'meeting-1' }],
      ['tencent-docs', 'get_content', { file_id: 'D123' }],
      ['tencent-docs', 'get_content', { file_id: 'empty' }],
    ]);
    expect(model.requests).toMatchObject([{ requirement:true, tools:[], toolResults:[] }]);
  } finally {
    await host?.stop({ keepRoot: true });
    await model?.close();
    await rm(root, { recursive: true, force: true });
  }
});

import { expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';

it('本人在真实 DSH 本地会话逐份核验，按需挂载腾讯文档，仅有确认的读取到达服务', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pa24-read-sample-'));
  const workspace = join(root, 'workspace'), log = join(root, 'samples.ndjson');
  const calls = async () => (await readFile(log, 'utf8')).split('\n').filter(Boolean).map(JSON.parse);
  let host, model;
  try {
    await mkdir(workspace);
    await writeFile(log, '');
    const config = { ...DEFAULT_CONFIG, storage: 'sqlite', extraLocalTools: ['mcp__qwennote__get_minutes_ai_summary', 'mcp__tencent-docs__*'] };
    await writeFile(join(workspace, 'AGENTS.md'), '# 24私助\n\n\x60\x60\x60json\n' + JSON.stringify(config) + '\n\x60\x60\x60\n');
    model = await startMockLlm({ scriptPath: join(root, 'model.json'), logPath: join(root, 'requests.json') });
    const env = { PA24_WORKSPACE: workspace, DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: model.url };
    const beforeBoot = ({ addPatch }) => addPatch([
      '- id: mcp-manager', '  config:', '    servers:',
      ...['qwennote', 'tencent-docs'].flatMap(server => [
        '      ' + server + ':', '        transport: stdio', '        command: ' + JSON.stringify(process.execPath),
        '        args: ' + JSON.stringify([resolve('tests/helpers/sample-mcp.mjs'), server, log]),
        '        toolLoading: ' + (server === 'qwennote' ? 'eager' : 'on-demand'),
      ]),
    ].join('\n'));
    host = await bootHost({ root, env, beforeBoot });
    const { workspaceBinding, workspace: { localSessionId, configVersion } } = await host.waitUntil(s => s.workspace?.localSessionId);
    const apps = () => host.api('applications', { workspaceBinding });
    const sample = (app, reference, extra = {}) => host.api('application.sample', { app, reference, workspaceBinding, configVersion, ...extra });
    const preview = await sample('qwennote', 'meeting-1');
    expect(preview.state).toBe('preview');
    expect(await calls()).toEqual([]);
    expect((await apps()).minutes.configured).toBe(true);
    expect((await host.remote('session/list', { _request: {} })).items.find(s => s.sessionId === localSessionId)?.blank).toBe(true);
    const confirm = { token: preview.token, confirm: true };
    const first = await sample('qwennote', 'meeting-1', confirm);
    expect(first).toMatchObject({ state: 'read', title: '周会', excerpt: '会议纪要正文' });
    expect((await sample('qwennote', 'meeting-1', confirm)).state).toBe('stale');
    const doc = await sample('docs', 'D123');
    expect(doc.state).toBe('preview');
    expect(await calls()).toHaveLength(1);
    expect(await sample('docs', 'D123', { token: doc.token, confirm: true })).toMatchObject({ state: 'read', title: '周报' });
    const empty = await sample('docs', 'empty');
    expect((await sample('docs', 'empty', { token: empty.token, confirm: true })).state).toBe('empty');
    const links = await apps();
    expect(links.samples).toMatchObject({ docs: { state: 'empty' }, qwennote: { state: 'read' } });
    expect(JSON.stringify(links)).not.toMatch(/会议纪要正文|本周进度|account-private/);
    expect(await calls()).toEqual([
      ['qwennote', 'get_minutes_ai_summary', { minutes_id: 'meeting-1' }],
      ['tencent-docs', 'get_content', { file_id: 'D123' }],
      ['tencent-docs', 'get_content', { file_id: 'empty' }],
    ]);
    expect(model.requests).toEqual([]);
  } finally {
    await host?.stop({ keepRoot: true });
    await model?.close();
    await rm(root, { recursive: true, force: true });
  }
});

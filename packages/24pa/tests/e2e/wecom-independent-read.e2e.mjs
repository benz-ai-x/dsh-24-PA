import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';
import { DEFAULT_CONFIG } from '../../lib/config.js';
import { localDay } from '../../lib/calendar-time.js';

it('S62 本地会话只查今天的企微日程。飞书字段全空，确认前不读，重启后不重复查', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-439-')));
  const scriptPath = join(root, 'steps.json'), workspace = join(root, 'workspace'), state = join(root, 'wecom.json');
  const day = localDay(new Date(), 'Asia/Shanghai').date;
  await mkdir(workspace);
  await writeFile(scriptPath, '{}');
  await writeFile(state, JSON.stringify({ calendarListResponse: { schedule_list_count: 1, schedule_list: [{
    schedule_id: 's1', subject: '今日产品讨论', begin_time: day + ' 09:30:00', end_time: day + ' 10:00:00',
  }] } }));
  for (const app of ['wecom', 'lark']) {
    const command = app === 'wecom' ? 'await import(' + JSON.stringify(resolve('tests/helpers/stub-wecom-cli.mjs')) + ');'
      : 'require("node:fs").writeFileSync(' + JSON.stringify(join(root, 'unexpected-lark')) + ', "called"); process.exit(1);';
    await writeFile(join(root, app+'-cli'), '#!/usr/bin/env node\n'+command+'\n', { mode: 0o755 });
  }
  const config = { ...DEFAULT_CONFIG, storage:'sqlite', mode:'demo', ownerOpenId:'', tasklistId:'', folderToken:'', enabledWorkers:['memo'] };
  const agents = '# 测试工作区\n\n```json\n'+JSON.stringify(config)+'\n```\n';
  await writeFile(join(workspace,'AGENTS.md'), agents);
  const llm = await startMockLlm({ scriptPath, logPath: join(root,'requests.json') });
  const env = { PA24_WORKSPACE: workspace, PA24_TRANSPORT: 'fake', PA24_WECOM_STUB_STATE: state, PATH: root+':'+process.env.PATH,
    DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url };
  let host;
  const boot = async reuseInstalled => {
    host = await bootHost({ root, env, reuseInstalled });
    return host.waitUntil(s => s.workspaceBinding && s.workspace?.localSessionId);
  };
  const calls = async () => (await readFile(state+'.calls.jsonl','utf8')).trim().split('\n').map(line=>JSON.parse(line).args.join(' '));
  try {
    const s = await boot(false), sessionId = s.workspace.localSessionId;
    const ask = async (text, input) => {
      const before = llm.log.length, leadReply = randomUUID();
      await writeFile(scriptPath, JSON.stringify({ mode:'dispatch', leadTool: { name: 'pa24_workspace', input }, leadReply }));
      await host.remote('session/prompt',{ request:{ requestId: randomUUID(), sessionId, mode:'queue', clientTimeZone:'Asia/Shanghai', content:[{type:'text',text}] } });
      const output = () => llm.log.slice(before).find(row=>row.step?.text===leadReply && row.toolResults.length);
      await host.waitUntil(output,{ timeoutMs:30000, label: input.action });
      return output().toolResults.at(-1).replace(/\\"/g,'"');
    };
    const preview = await ask('只查今天的企微日程，不接飞书', { action: 'desktop_wecom_preview', service: 'calendar' });
    const previewId = /"previewId":"([^"]+)"/.exec(preview)?.[1];
    expect(previewId, preview).toBeTruthy();
    expect((await calls()).filter(a => a.startsWith('calendar'))).toEqual([]);
    const confirm = { action:'desktop_wecom_confirm', previewId };
    expect(await ask('我再看看',confirm)).not.toContain('今日产品讨论');
    expect((await calls()).filter(a => a.startsWith('calendar'))).toEqual([]);
    const read = await ask('确认只读 '+previewId.slice(0,8)+' 组织：示例组织', confirm);
    expect(llm.requirements.map(row => JSON.parse(row.lastUserText))).toMatchObject([
      { entry: 'wecom', text: '只查今天的企微日程，不接飞书' },
    ]);
    expect(read).toContain('今日产品讨论');
    expect(read).toContain('"complete":true');
    expect((await host.api('plans',{ workspaceBinding:s.workspaceBinding })).total).toBe(0);
    await host.stop({ keepRoot:true });
    const after = await boot(true);
    expect((await host.api('desktop',{ workspaceBinding:after.workspaceBinding })).wecomRead.calendar.state).toBe('verified');
    const log = await calls();
    expect(log.filter(a=>a.startsWith('calendar'))).toHaveLength(1);
    expect(log.every(a => /^(--version|identity whoami|calendar schedules list )/.test(a))).toBe(true);
    await expect(readFile(join(root,'unexpected-lark'))).rejects.toMatchObject({code:'ENOENT'});
    expect(await readFile(join(workspace,'AGENTS.md'),'utf8')).toBe(agents);
  } finally {
    await host?.stop(); await llm.close(); await rm(root,{ recursive:true, force:true });
  }
}, 300000);

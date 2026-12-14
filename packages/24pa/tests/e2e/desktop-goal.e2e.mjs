import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';

it('S61 同一本地本人会话先问环境、选择接入、修改晨报、两端交接，重启保留确认结果', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pa24-goal-')));
  const scriptPath = join(root, 'script.json'), marker = join(root, 'calls');
  await writeFile(scriptPath, '{}');
  const model = await startMockLlm({ scriptPath, logPath:join(root,'requests.json') });
  const vendorClis = { larkCliBin: join(root,'lark-cli'), wecomCliBin: join(root,'wecom-cli') };
  for (const path of Object.values(vendorClis)) {
    await writeFile(path, '#!/usr/bin/env node\nrequire("node:fs").appendFileSync(' + JSON.stringify(marker)
      + ',JSON.stringify(process.argv.slice(2))+"\\n");process.exit(1);', { mode:0o755 });
  }
  const env = { PA24_WORKSPACE:'', PA24_TRANSPORT:'fake', DEEPSEEK_API_KEY:'test-key', DEEPSEEK_BASE_URL:model.url };
  let host, workspaceBinding;
  const read = () => host.api('desktop', { workspaceBinding });
  const change = (op, data) => host.api('desktop.change', { workspaceBinding, op, ...data });
  try {
    host = await bootHost({ root, env, vendorClis });
    const fresh = await host.waitUntil(s => s.setupState === 'new');
    workspaceBinding = (await host.api('action',{ type:'workspace.start',setupToken:fresh.setupToken })).workspaceBinding;
    const { localSessionId:sessionId } = (await host.api('snapshot')).workspace;
    const say = async (text, input = { action:'desktop_goal' }) => {
      const before = model.log.length, leadReply = randomUUID();
      await writeFile(scriptPath, JSON.stringify({ mode:'dispatch', leadTool: { name:'pa24_workspace',input }, leadReply }));
      await host.remote('session/prompt',{ request:{ requestId:randomUUID(),sessionId,mode:'queue',clientTimeZone:'Asia/Shanghai',
        content:[{type:'text',text}] } });
      const answer = () => model.log.slice(before).find(row => row.step?.text === leadReply && row.toolResults.length);
      await host.waitUntil(answer, {timeoutMs:30000,label:text});
      return answer().toolResults.at(-1).replace(/\\"/g,'"');
    };
    const environment = await say('现在是不是已经配置好基础环境？', { action:'desktop_list' });
    expect(environment).toContain('"storage":"sqlite"');
    expect(environment).toContain('"components"');
    expect((await read()).goalPreview).toBeUndefined();
    const accounts = await say('飞书和企业微信');
    expect(accounts).toContain('这样安排，可以吗？');
    const preview = (await read()).goalPreview;
    expect(preview.steps.map(row => row.title)).toEqual(['wecom','feishu']);
    expect((await read()).items).toEqual([]);
    await change('goal_cancel', { requestId:preview.requestId, expectedRevision:0 });
    expect((await read()).goalPreview).toBeUndefined();
    expect(await say('不要接入')).toContain('"cancelled":true');
    expect((await read()).goalPreview).toBeUndefined();
    const cases = [
      ['帮我接入飞书和企微', ['wecom','feishu']],
      ['帮我接入飞书、企业微信和个人微信。日程和待办用企业微信，工作日早上八点把晨报发到飞书。',
        ['calendar','todo','feishu','weixin','工作晨报']],
      ['先查企微日程和待办，以后工作日早八点把晨报发到飞书', ['calendar','todo','工作晨报']],
    ];
    for (const [text,titles] of cases) {
      const proposal = await change('goal_preview', { text, requestId:randomUUID(),expectedRevision:0 });
      expect(proposal.steps.map(row => row.title)).toEqual(titles);
      await say('取消', {action:'desktop_goal',previewId:proposal.requestId});
      expect((await read()).goalPreview).toBeUndefined();
      await say(text);
      const current = await read();
      expect(current.goalPreview.steps.map(row => row.title)).toEqual(titles);
      expect(current.goalPreview.text).toBe(text);
      expect(current.revision).toBe(0);
    }
    await say('把工作日八点改为九点');
    const latest = (await read()).goalPreview;
    expect(latest.steps.at(-1)).toMatchObject({ time:'09:00', repeat:'weekdays',target:'feishu' });
    const saved = await change('goal_save',{ ...latest,expectedRevision:0,confirm:true });
    expect(saved.state.items).toEqual(latest.steps);
    expect((await read()).goalPreview).toBeUndefined();
    await say('原来的接入进度怎么样？',{ action:'desktop_list' });
    expect((await read()).revision).toBe(1);
    const account = await change('goal_preview',{ text:'帮我接入飞书和企微',requestId:randomUUID(),expectedRevision:1 });
    await say('确认并准备', {action:'desktop_goal',previewId:account.requestId});
    const confirmed = await read();
    expect(confirmed.items).toEqual([...latest.steps,...account.steps]);
    expect(confirmed.revision).toBe(2);
    expect((await host.api('plans',{ workspaceBinding })).total).toBe(0);
    expect((await host.api('snapshot')).outbox).toEqual([]);
    await host.stop({keepRoot:true});
    host = await bootHost({ root,env,vendorClis,reuseInstalled:true });
    const restored = await host.waitUntil(s => s.workspace?.localSessionId);
    workspaceBinding = restored.workspaceBinding;
    expect(restored.workspace.localSessionId).toBe(sessionId);
    expect((await read()).items).toEqual(confirmed.items);
    const calls = await readFile(marker,'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
    expect(calls.split('\n').filter(Boolean).every(line => line === '["--version"]'),calls).toBe(true);
  } finally {
    await host?.stop({ keepRoot:true });
    await model.close();
    await rm(root, { recursive:true,force:true });
  }
}, 600000);

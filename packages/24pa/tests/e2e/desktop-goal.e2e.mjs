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
    const cancelPanel = async requestId => {
      const result = await change('goal_cancel', { requestId, expectedRevision:0 });
      expect(result).toMatchObject({ cancelled:true, external:false, state:{ items:[], revision:0 } });
      expect(result.state).not.toHaveProperty('goalPreview');
    };
    await cancelPanel(preview.requestId);
    expect((await read()).goalPreview).toBeUndefined();
    expect(await say('不要接入')).toContain('"cancelled":true');
    expect((await read()).goalPreview).toBeUndefined();
    for (const text of [
      '飞书连接正常吗？', '我暂时不准备接入飞书和企微', '每天早上八点，帮我做一份只看日程的晨报，留在工作区。',
      '帮我看看飞书接入了没？', '我不希望接入飞书和企微', '每周五只用飞书查日程和文档做周报',
      'Do not connect meeting notes or Tencent Docs.', 'Did you connect Feishu yet?',
    ]) {
      expect((await change('goal_preview', { text, requestId:randomUUID(), expectedRevision:0 })).steps).toEqual([]);
      expect(await say(text)).toContain('"steps":[]');
      expect(await read()).not.toHaveProperty('goalPreview');
    }
    // The three original requests, the four built-in examples in both
    // languages, then alternate wording and exclusions through both entries.
    const full = ['calendar','todo','feishu','weixin','工作晨报'];
    const materials = ['calendar','todo','feishu','weixin','minutes','docs','voice','工作晨报'];
    const feishu = ['feishu-calendar','feishu-todo','工作晨报'];
    const original = '先查企微日程和待办，以后工作日早八点把晨报发到飞书';
    const cases = [
      ['帮我接入飞书和企微', ['wecom','feishu']],
      ['帮我接入飞书、企业微信和个人微信。日程和待办用企业微信，工作日早上八点把晨报发到飞书。', full],
      ['Connect Feishu, WeCom and WeChat. Use WeCom for my calendar and tasks, and send a morning brief to Feishu at 8 am on weekdays.', full],
      ['只帮我查今天的企微日程，不接飞书。', ['calendar']],
      ['Only check my WeCom calendar today, without Feishu.', ['calendar']],
      ['用飞书查日程和待办，每天早上八点把晨报发到飞书。', feishu],
      ['Check my Feishu calendar and tasks. Send a morning brief to Feishu at 8 am daily.', feishu],
      ['帮我接入飞书、企业微信、个人微信、听记和腾讯文档。日程和待办用企微，每天早上八点把语音晨报发到飞书。', materials],
      ['Connect Feishu, WeCom, WeChat, meeting notes and Tencent Docs. Use WeCom for my calendar and tasks. Send a voice morning brief to Feishu at 8 am daily.', materials],
      ['企业微信、飞书都帮我连上', ['wecom','feishu']],
      ['Link WeCom and Lark', ['wecom','feishu']],
      ['帮我查企微日程和待办，不查待办', ['calendar']],
      ['每天早上八点发晨报，不使用飞书', ['工作晨报'], ['feishu']],
      ['每天早上八点发晨报，不向飞书发送', ['工作晨报'], ['feishu']],
      ['每天早上八点发晨报，不要发到飞书', ['工作晨报'], ['feishu']],
      ['Send my morning brief at 8 am daily, but not to Feishu.', ['工作晨报'], ['feishu']],
      ['帮我接入飞书、企业微信、个人微信、听记和腾讯文档。日程和待办用企微，每天早上八点把语音晨报发到飞书。不授权腾讯文档。',
        ['calendar','todo','feishu','weixin','minutes','voice','工作晨报']],
      ['只帮我查今天的企微日程，不接飞书。不读任何文档。', ['calendar']],
      ['用飞书查日程和待办，每天早上八点把晨报发到飞书。不读取任何文档。', feishu],
      [original + '，不要查看任何文档。', ['calendar','todo','工作晨报']],
      ['帮我接入飞书和企微，不读飞书文档和企微文档。', ['wecom','feishu']],
      [original + '，不要再读企微的任何资料和文档。', ['工作晨报']],
      ['帮我接入飞书、企业微信、个人微信、听记和腾讯文档。日程和待办用企微，每天早上八点把语音晨报发到飞书。不读听记和腾讯文档。',
        ['calendar','todo','feishu','weixin','voice','工作晨报']],
      ['只查企微日程，不读企微文档《待办清单》。', ['calendar']],
      [original, ['calendar','todo','工作晨报']],
    ];
    for (const [text,titles,excludedChannels] of cases) {
      const proposal = await change('goal_preview', { text, requestId:randomUUID(),expectedRevision:0 });
      expect(proposal.steps.map(row => row.title), text).toEqual(titles);
      const cancelled = await say('取消', { action:'desktop_goal', previewId:proposal.requestId });
      expect(cancelled).toContain('"cancelled":true');
      expect(cancelled).not.toContain('"goalPreview":');
      expect(await read()).not.toHaveProperty('goalPreview');
      await say(text);
      const current = await read();
      const details = steps => steps.map(({ kind, title, time, target, repeat, excludedChannels }) =>
        ({ kind, title, time, target, repeat, excludedChannels }));
      expect(current.goalPreview.text).toBe(text);
      expect(details(current.goalPreview.steps), text).toEqual(details(proposal.steps));
      if (excludedChannels) {
        expect(current.goalPreview.steps[0].excludedChannels).toEqual(excludedChannels);
        expect(current.goalPreview.steps[0]).not.toHaveProperty('target');
      }
      expect(current.items).toEqual([]);
      expect(current.revision).toBe(0);
      if (text !== original) await cancelPanel(current.goalPreview.requestId);
    }
    await say('把工作日八点改为九点');
    const latest = (await read()).goalPreview;
    expect(latest.steps.at(-1)).toMatchObject({ time:'09:00', repeat:'weekdays',target:'feishu' });
    expect(JSON.parse(model.requirements.at(-1).lastUserText)).toMatchObject({ previous:original, text:'把工作日八点改为九点' });
    const decisions = model.requirements.length;
    const saved = await change('goal_save',{ ...latest,expectedRevision:0,confirm:true });
    expect(model.requirements).toHaveLength(decisions);
    expect(saved.state.items).toEqual(latest.steps);
    expect((await read()).goalPreview).toBeUndefined();
    await say('原来的接入进度怎么样？',{ action:'desktop_list' });
    expect((await read()).revision).toBe(1);
    const account = await change('goal_preview',{ text:'帮我接入飞书和企微',requestId:randomUUID(),expectedRevision:1 });
    expect(await say('Go ahead with what is shown.', {action:'desktop_goal',previewId:account.requestId})).toContain('Confirm and prepare');
    const awaitingClick = await read();
    expect(awaitingClick.revision).toBe(1);
    expect(awaitingClick.items).toEqual(latest.steps);
    expect(awaitingClick.goalPreview).toEqual(account);
    await expect(change('goal_save',{ ...account, text:'修改后的其他文字', expectedRevision:1, confirm:true })).rejects.toThrow();
    await change('goal_save',{ ...account, expectedRevision:1, confirm:true });
    expect(model.requirements).toHaveLength(decisions+2);
    expect(model.requirements.every(row => !row.tools.length && !row.toolResults.length)).toBe(true);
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
    const budget = await host.api('budget', { workspaceBinding });
    expect(budget.requests).toBe(model.requirements.filter(row => row.at >= budget.period.from && row.at < budget.period.to).length);
    expect(budget.pending).toBe(0);
    expect(budget.tokens).toBeGreaterThan(0);
    expect(budget.records.every(row => !row.run_id && row.record.eventType === 'requirement')).toBe(true);
    expect(JSON.stringify(budget.records)).not.toContain(original);

    // Neither entry can silently fall back to a language parser or to chat.
    const before = model.requests.length;
    const blocked = await host.api('action',{ type:'workspace.config-update', workspaceBinding,
      config:{ budget:{ ...budget.config, maxRequests:0 } } });
    workspaceBinding = blocked.workspaceBinding;
    await expect(change('goal_preview',{ text:original, requestId:randomUUID(), expectedRevision:2 })).rejects.toThrow(/预算/);
    await expect(host.api('apps.compose',{ workspaceBinding, text:'每天上午八点整理工作晨报' })).rejects.toThrow(/预算/);
    expect((await read()).items).toEqual(confirmed.items);
    expect(await read()).not.toHaveProperty('goalPreview');
    expect(model.requests).toHaveLength(before);
    const calls = await readFile(marker,'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
    expect(calls.split('\n').filter(Boolean).every(line => line === '["--version"]'),calls).toBe(true);
  } finally {
    await host?.stop({ keepRoot:true });
    await model.close();
    await rm(root, { recursive:true,force:true });
  }
}, 600000);

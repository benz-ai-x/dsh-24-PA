// Existing and new workspaces with the same two MCP readers as in application-sample.
// Permit just those fixture services. All document requests go through the UI.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DEFAULT_CONFIG } from '../packages/24pa/lib/config.js';
import { bootHost } from '../packages/24pa/tests/helpers/host.mjs';
import { startMockLlm } from '../packages/24pa/tests/helpers/mock-llm.mjs';
import { byId } from './first-use-browser.mjs';

export async function selectedMaterials(ui, controls, report) {
  report.materials = {};
  for (const route of ['existing','restarted']) {
    report.materials[route] = await verifySelection(ui,controls,route);
  }
}

async function verifySelection(ui, controls, route) {
  const root = await realpath(await mkdtemp(join(tmpdir(),'pa24-material-ui-')));
  const log = join(root,'samples.ndjson');
  const calls = async () => (await readFile(log,'utf8')).split('\n').filter(Boolean).map(JSON.parse);
  let model, host;
  try {
    await writeFile(log,'');
    const extraLocalTools = ['mcp__qwennote__get_minutes_ai_summary','mcp__tencent-docs__*'];
    const directory = route === 'existing' ? join(root,'workspace') : '';
    if (directory) {
      await mkdir(directory);
      const config = { ...DEFAULT_CONFIG,storage:'sqlite',extraLocalTools };
      await writeFile(join(directory,'AGENTS.md'),'# 24私助\n\n```json\n' + JSON.stringify(config) + '\n```\n');
    }
    model = await startMockLlm({scriptPath:join(root,'model.json'),logPath:join(root,'requests.json')});
    const env = { PA24_WORKSPACE:directory, PA24_TRANSPORT:'fake', DEEPSEEK_API_KEY:'test-key', DEEPSEEK_BASE_URL:model.url };
    const beforeBoot = ({ addPatch }) => addPatch([
      '- id: mcp-manager','  config:','    servers:',
      ...['qwennote','tencent-docs'].flatMap(server => [
        '      ' + server + ':','        transport: stdio','        command: ' + JSON.stringify(process.execPath),
        '        args: ' + JSON.stringify([resolve('packages/24pa/tests/helpers/sample-mcp.mjs'),server,log]),
        '        toolLoading: ' + (server === 'qwennote' ? 'eager' : 'on-demand'),
      ]),
    ].join('\n'));
    host = await bootHost({root,env,beforeBoot});
    const { send, evaluate, waitFor } = ui;
    const shot = name => ui.shot(route + '-' + name);
    const { activate, press, typeText, visible, wait } = controls;
    ui.info.url = host.url;
    await send('Emulation.setUserAgentOverride',{userAgent:await evaluate('navigator.userAgent'),acceptLanguage:'zh-CN,zh;q=0.9'});
    if (route === 'restarted') {
      await host.waitUntil(s => s.setupState === 'new');
      await ui.openPanel({manual:false});
      for (const id of ['install-open','install-continue','quick-create']) await activate(id);
      await wait('desktop-compose');
      const saved = await host.waitUntil(s => s.workspace?.localSessionId);
      await host.api('action', { type:'workspace.config-update',
        workspaceBinding:saved.workspaceBinding, expectedConfigHash:saved.workspace.sourceHash,config:{ extraLocalTools } });
      // A newly permitted reader is mounted on the next host start.
      await send('Page.navigate',{url:'about:blank'});
      await host.stop({keepRoot:true});
      host = await bootHost({root,env,beforeBoot,reuseInstalled:true});
    }
    const { workspaceBinding,workspace } = await host.waitUntil(s => s.workspace?.localSessionId);
    ui.info.url = host.url;
    await ui.openPanel({manual:false});
    await activate('含语音和资料',"[...document.querySelectorAll('#pa24-content button')].find(b => b.innerText.trim() === '含语音和资料')");
    await press('Enter');
    await wait('goal-preview');
    await activate('goal-commit');
    const current = byId('goal-progress') + '?.querySelector("summary[aria-current=step]")';
    for (const name of ['企微日程','企微待办','飞书','个人微信']) {
      await waitFor(current + '?.innerText.includes(' + JSON.stringify(name) + ')',name);
      // The next step renders before focus returns to it. Start the next
      // keyboard path only once both the saved state and focus have arrived.
      await waitFor('document.activeElement === ' + byId('goal-current'),name + ' focus');
      await activate('goal-later');
    }
    let restored = false;
    for (const [index, app, reference] of [[0,'minutes','meeting-1'],[1,'docs','D123']]) {
      await wait('sample-'+app);
      await typeText('sample-reference',reference);
      await activate('sample-preview');
      await waitFor(visible('sample-confirm') + ' || ' + visible('sample-restore'), 'review selection or restore session',12000);
      if (await evaluate(visible('sample-restore'))) {
        assert.equal(index,0);
        await shot('restore');
        await activate('sample-cancel');
        await activate('sample-preview');
        await activate('sample-restore');
        await wait('sample-preview');
        const snapshot = await host.waitUntil(s => s.workspace?.localSessionId);
        assert.equal(snapshot.workspace.localSessionId,workspace.localSessionId);
        assert.deepEqual(await calls(),[]);
        await activate('sample-preview');
        restored = true;
      }
      await wait('sample-confirm');
      assert.equal((await calls()).length,index);
      await shot('review-'+app);
      await activate('sample-confirm');
    }
    await wait('morning-text');
    assert.equal(await evaluate(byId('goal-progress') + '.querySelector("progress").value'),2);
    await shot('voice');
    await activate('morning-text');
    await activate('goal-brief');
    await wait('studio-channel');
    assert.equal(await evaluate(byId('morning-preview') + '.querySelector("fieldset input[type=checkbox]").checked'),false);
    await shot('text-only');
    const { items, goalProofs } = await host.api('desktop',{workspaceBinding});
    const receipt = goalProofs[items[0].sourceId];
    assert.equal(receipt.minutes.state,'read');
    assert.equal(receipt.docs.state,'read');
    assert.ok(items.find(item => item.title === 'voice').paused);
    assert.deepEqual(await calls(),[
      ['qwennote','get_minutes_ai_summary',{minutes_id:'meeting-1'}],
      ['tencent-docs','get_content',{file_id:'D123'}],
    ]);
    assert.equal((await host.api('plans',{workspaceBinding})).total,0);
    assert.equal(model.requests.length,1);
    assert.equal(model.requirements.length,1);
    await send('Page.navigate',{url:'about:blank'});
    return { steps:items.length, restored, read:['minutes','docs'], voice:'text only', plans:0,
      modelRequests:model.requests.length, requirementRequests:model.requirements.length };
  } catch (error) {
    // Keep the live step in the failure evidence, before the host disconnects.
    await ui.shot(route + '-selection-failure').catch(() => {});
    throw error;
  } finally {
    await host?.stop({keepRoot:true});
    await model?.close();
    await rm(root,{recursive:true,force:true});
  }
}

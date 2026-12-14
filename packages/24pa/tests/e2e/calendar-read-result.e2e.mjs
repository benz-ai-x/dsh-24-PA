import { afterEach, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { sessionEvents } from '../helpers/executor-samples.mjs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { bootHost } from '../helpers/host.mjs';
import { startMockLlm } from '../helpers/mock-llm.mjs';
import { DEFAULT_CONFIG } from '../../lib/config.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
let root, host, llm, db;
afterEach(async () => {
  db?.close();
  await host?.stop();
  await llm?.close();
  if (root) await rm(root, { recursive: true, force: true });
});

it.each(['原本人', '明确未投递后补投', '企微换号'])('日程已读，后续通用发信被实际拦截，重启只核对原父会话回传（%s）', async account => {
  root = await mkdtemp(join(tmpdir(), 'pa24-calendar-read-'));
  const workspace = join(root, 'workspace'), bin = join(root, 'bin');
  await mkdir(workspace); await mkdir(bin);
  const cli = join(bin, 'wecom-cli'), state = join(root, 'wecom.json');
  await writeFile(cli, '#!/bin/sh\nexec "' + process.execPath + '" "' + fileURLToPath(new URL('../helpers/stub-wecom-cli.mjs', import.meta.url)) + '" "$@"\n');
  await chmod(cli, 0o755);
  await writeFile(state, JSON.stringify({ ownerUserid: 'wou_test_owner' }));
  const day = new Date(Date.now() + 86400000).toISOString().slice(0,10);
  const from = day + 'T00:00:00+08:00', to = day + 'T23:59:59+08:00', subject = '冷杉项目讨论';
  await writeFile(state + '.schedules.jsonl', JSON.stringify({ schedule_id: 'schstub-first', subject,
    begin_time: day + ' 11:30:00', end_time: day + ' 12:00:00', attendees: [{ userid: 'wou_test_owner', name: '测试主人' }] }) + '\n');
  const config = { ...DEFAULT_CONFIG, storage: 'sqlite', mode:'feishu', ownerOpenId:'ou_example', folderToken:'unused', tasklistId:'unused',
    calendarChannel: 'wecom', todoChannel: 'wecom', enabledWorkers: ['calendar'] };
  await writeFile(join(workspace, 'AGENTS.md'), '# 工作区\n\n```json\n' + JSON.stringify(config) + '\n```');
  const title = '只查企微日程', scriptPath = join(root, 'script.json');
  await writeFile(scriptPath, JSON.stringify({ mode: 'dispatch', leadRequestText:title,
    delegate: { worker:'calendar', title, instruction: title, completionCriteria: '返回已查到的日程与来源' },
    workerScripts:[{ includes:title, steps:[{action:'calendar_sources'}, {action:'calendar_query', channel:'wecom', from, to},
      { tool:'send_message', input:{ target:'not-the-original-session', message:'拒绝此次发信' } }], reply:'工具无法发信。' }], leadReply:'已收到。' }));
  llm = await startMockLlm({ scriptPath, logPath: join(root, 'requests.json') });
  const env = { PA24_WORKSPACE: workspace, PA24_WECOM_STUB_STATE:state, PATH:bin + delimiter + process.env.PATH,
    DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url };
  host = await bootHost({ env });
  const snap = await host.waitUntil(value => !!value.workspace?.localSessionId);
  const parent = snap.workspace.localSessionId, hostRoot = host.root;
  const checked = await host.api('action', { type: 'source.check', sourceId: 'legacy-calendar-wecom', workspaceBinding: snap.workspaceBinding });
  expect(checked.entries.find(e => e.domain === 'calendar').status).toBe('verified');
  db = new DatabaseSync(join(workspace, 'data', 'pa24.db'));
  db.exec("create trigger halt_before_delivery before insert on pa24_outbox when NEW.dedup_key like 'workitem:%:result:%' begin select raise(abort, 'READ_BEFORE_RETURN'); end");
  const sent = () => sessionEvents(hostRoot, parent).filter(e => e.type === 'user/message' && e.data.source?.rpcId?.startsWith('workitem:'));
  const deliveries = () => db.prepare("select * from pa24_outbox where dedup_key like 'workitem:%:result:%'").all();
  const request = { requestId: randomUUID(), sessionId: parent, mode: 'queue', content: [{ type: 'text', text: title }], clientTimeZone: 'Asia/Shanghai' };
  await host.remote('session/prompt', { request });
  await vi.waitFor(() => expect(host.logs().stderr).toContain('READ_BEFORE_RETURN'), {timeout: 12000});
  await host.stop({keepRoot:true});
  expect(deliveries()).toHaveLength(0);
  expect(sent()).toHaveLength(0);
  const calls = () => db.prepare('select * from pa24_worker_run_call order by rowid').all();
  const [source, query, denied] = calls();
  expect(calls().map(c => [c.tool, c.status])).toEqual([['pa24_work', 'succeeded'], ['pa24_work', 'succeeded'], ['send_message', 'failed']]);
  expect(JSON.parse(source.args).action).toBe('calendar_sources');
  expect(JSON.parse(source.result).value.entries.find(e => e.domain === 'calendar').status).toBe('verified');
  expect(JSON.parse(query.args).action).toBe('calendar_query');
  expect(JSON.parse(query.result).value.events[0].summary).toBe(subject);
  expect(JSON.parse(denied.result)).toMatchObject({ isError: true, dispatch: 'denied' });
  const run = () => db.prepare('select * from pa24_worker_run where id = ?').get(query.run_id);
  const workId = run().work_item_id;
  const windowReads = async () => (await readFile(state + '.calls.jsonl', 'utf8')).trim().split('\n').map(line => JSON.parse(line).args)
    .filter(args => args.includes('--begin-time') && args[args.indexOf('--begin-time') + 1] === day + ' 00:00:00');
  expect(await windowReads()).toHaveLength(1);
  db.exec('drop trigger halt_before_delivery');
  if (account === '企微换号') await writeFile(state, JSON.stringify({ ownerUserid: 'wou_different_owner' }));
  else {
    if (account === '明确未投递后补投') db.exec("create trigger no_dispatch after insert on pa24_outbox when NEW.dedup_key like 'workitem:%:result:%' begin update pa24_outbox set status='failed',last_error='未发出' where id=NEW.id; end");
    db.exec("create trigger halt_after_delivery before update on pa24_outbox when old.status='sending' and new.message_id is not null begin select raise(abort, 'RETURN_BEFORE_RECEIPT'); end");
  }
  host = await bootHost({ env, root: hostRoot, reuseInstalled: true });
  const snapshot = await host.waitUntil(s => s.work.some(w => w.id === workId && w.status === 'completed'));
  const { workspaceBinding } = snapshot;
  expect(snapshot.work).toMatchObject([{ id: workId, active_worker_run_id: query.run_id, progress: expect.stringContaining('日程已读') }]);
  expect(run().result).toContain(subject);
  for (const word of [day, 'Asia/Shanghai', '企微原日历来源', '参与关系未完整核验', '11:30', '12:00']) expect(run().result).toContain(word);
  expect(deliveries()).toMatchObject([{ target: parent, dedup_key: run().outbox_key }]);
  expect(JSON.parse(deliveries()[0].association)).toEqual({ workItemId: workId, workerRunId: query.run_id, calendarCallId: query.id });
  if (account !== '原本人') {
    await vi.waitFor(() => expect(deliveries()).toMatchObject([{ status: 'failed', attempts: 0 }]), { timeout: 8000 });
    expect(deliveries()[0].last_error).toContain(account === '企微换号' ? '未回传' : '未发出');
    const detail = await host.api('worker.run', { runId: query.run_id, workspaceBinding });
    const beforeBrowse = await readFile(state + '.calls.jsonl', 'utf8');
    const views = [snapshot, detail, await host.api('work.inspect', { workId, workspaceBinding })];
    for (const kind of ['runs', 'work']) {
      views.push(await host.api('runs', { kind, range: 'all', workspaceBinding }));
      expect((await host.api('runs', { kind, range: 'all', query: subject, workspaceBinding })).total).toBe(0);
    }
    expect(JSON.stringify(views)).not.toContain(subject);
    expect(await readFile(state + '.calls.jsonl', 'utf8')).toEqual(beforeBrowse);
    const [row] = detail.deliveries;
    const retry = { type: 'plan.delivery', runId: query.run_id, workspaceBinding, requestId: randomUUID(), op: 'retry',
      outboxId: row.id, fingerprint: row.fingerprint, confirm: true };
    await host.api('action', retry);
    await host.api('action', retry);
  }
  if (account === '企微换号') {
    await vi.waitFor(() => expect(deliveries()).toMatchObject([{ status: 'failed', attempts: 0 }]), { timeout: 12000 });
    expect(sent()).toHaveLength(0);
  } else {
    await vi.waitFor(() => expect(sent()).toHaveLength(1), { timeout: 8000 });
    await host.stop({ keepRoot: true });
    expect(deliveries()).toMatchObject([{ status: 'sending', message_id: null, attempts: 1 }]);
    db.exec('drop trigger halt_after_delivery');
    host = await bootHost({ env, root: hostRoot, reuseInstalled: true });
    await host.waitUntil(s => !!s.workspace?.localSessionId);
    await host.remote('session/prompt', { request });
    expect(deliveries()).toMatchObject([{ status: 'sent', message_id: 'local:' + run().outbox_key, attempts: 1 }]);
    expect(sent()).toHaveLength(1);
    expect(sent()[0].data).toMatchObject({ source: { kind: 'user', rpcId: run().outbox_key },
      content: [{ type: 'text', text: JSON.parse(deliveries()[0].content).text }] });
    expect(sent()[0].data.content[0].text).toContain(run().result);
  }
  expect(calls().map(c => c.id)).toEqual([source.id, query.id, denied.id]);
  expect(db.prepare('select id from pa24_worker_run').all()).toEqual([{ id: query.run_id }]);
  expect(await windowReads()).toHaveLength(1);
}, 180000);

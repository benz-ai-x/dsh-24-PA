import { execFile } from 'node:child_process';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteDb } from '../../lib/sqlite.js';
import { LAUNCH_EVIDENCE, SUPERAGENT_SAMPLES, loadLegacyWorkItems, loadSuperagentSamples, replayLaunchBreakpoints } from '../helpers/superagent-samples.mjs';

const execFileAsync = promisify(execFile);

/** A copy of the sample set with one JSON file changed, for checks that the loader refuses what does not hold together. */
async function tamperedSampleSet(name, mutate) {
  const root = await mkdtemp(join(tmpdir(), 'pa24-superagent-samples-'));
  const source = fileURLToPath(SUPERAGENT_SAMPLES);
  for (const file of await readdir(source)) await cp(join(source, file), join(root, file));
  const file = join(root, name);
  const sample = JSON.parse(await readFile(file, 'utf8'));
  mutate(sample);
  await writeFile(file, JSON.stringify(sample));
  return { directory: root, cleanup: () => rm(root, { recursive: true, force: true }) };
}

// The dispositions #347 names for each measured sample of the pinned host
// breakpoint evidence; independent of how the replay derives them.
describe('锁定宿主启动断点回放', () => {
  it('a0、a1 尚未领取提交，允许首次提交；gap 与 b1–b3 待核对；b4 可补记', async () => {
    const { groups } = await replayLaunchBreakpoints();
    expect(Object.fromEntries(groups.map(group => [group.label, group.recovery.disposition]))).toEqual({
      a0: 'first-submit', a1: 'first-submit', gap: 'verify', b1: 'verify', b2: 'verify', b3: 'verify', b4: 'backfill',
    });
  });

  it('实测原件不是固定版本时拒绝回放，不给出处置', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pa24-superagent-samples-'));
    try {
      const altered = join(root, 'altered.jsonl');
      await writeFile(altered, (await readFile(LAUNCH_EVIDENCE.path, 'utf8')).replace('"b4"', '"b4x"'));
      await expect(replayLaunchBreakpoints({ evidencePath: altered })).rejects.toThrow(/固定版本/);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  const byLabel = (groups, label) => groups.find(group => group.label === label);

  it('gap 与 b1–b3 留给插件的依据相同：已领取提交、冷读找不到子会话', async () => {
    const { groups } = await replayLaunchBreakpoints();
    const basis = label => { const { intent, session } = byLabel(groups, label); return { intent, session }; };
    expect(['b1', 'b2', 'b3'].map(basis)).toEqual([basis('gap'), basis('gap'), basis('gap')]);
  });

  it('独立观察者掌握的启动调用与原生接纳次数单列：gap 为 0，b1–b3 各为 1', async () => {
    const { groups } = await replayLaunchBreakpoints();
    expect(Object.fromEntries(groups.map(group => [group.label, group.observer]))).toEqual({
      a0: { startCalls: 0, nativeAcceptances: 0 }, a1: { startCalls: 0, nativeAcceptances: 0 }, gap: { startCalls: 0, nativeAcceptances: 0 },
      b1: { startCalls: 1, nativeAcceptances: 1 }, b2: { startCalls: 1, nativeAcceptances: 1 }, b3: { startCalls: 1, nativeAcceptances: 1 },
      b4: { startCalls: 1, nativeAcceptances: 1 },
    });
  });

  it('正对照：a0、a1 首次提交后各被宿主接纳一次并写下回执；其余样本没有第二次提交', async () => {
    const { groups } = await replayLaunchBreakpoints();
    expect(Object.fromEntries(groups.filter(group => group.afterFirstSubmit).map(group => [group.label, group.afterFirstSubmit]))).toEqual({
      a0: { startCalls: 1, nativeAcceptances: 1, receiptsWritten: 1 }, a1: { startCalls: 1, nativeAcceptances: 1, receiptsWritten: 1 },
    });
  });

  it('b4 补记的是宿主返回的原生消息 ID；该会话已结束的回合数为 0，补记不等于完成', async () => {
    const { groups } = await replayLaunchBreakpoints();
    expect(byLabel(groups, 'b4')).toMatchObject({ recovery: { disposition: 'backfill', nativeMessageId: 'ae77507b-75a9-4ec0-96e7-0b995869668f' }, endedTurns: 0 });
  });
});

// The main sample of #347: one owner message carrying two independent requests.
describe('Superagent 回放样本集', () => {
  it('主样本 E 指出两段独立的主人原话，各自准确落在原文的位置上', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    expect(ownerMessage.intents.map(intent => [intent.item, intent.role, ownerMessage.text.slice(intent.ownerIntentRef.start, intent.ownerIntentRef.end)])).toEqual([
      ['A', 'calendar', '查一下明天下午的日程'], ['B', 'tasks', '列出我今天到期的待办'],
    ]);
  });

  it('分派项引用的原话与原文位置不符时，读取器拒绝整份样本集', async () => {
    const altered = await tamperedSampleSet('owner-message.json', sample => { sample.intents[0].ownerIntentRef.end = 3; });
    try { await expect(loadSuperagentSamples(altered.directory)).rejects.toThrow(/原话/); }
    finally { await altered.cleanup(); }
  });

  it('样本没有标明来自实测还是测试构造时，读取器拒绝', async () => {
    const altered = await tamperedSampleSet('owner-message.json', sample => { delete sample.provenance; });
    try { await expect(loadSuperagentSamples(altered.directory)).rejects.toThrow(/来源/); }
    finally { await altered.cleanup(); }
  });

  it('A、B 各自给出决定、交办、授权、运行和固定投递目标的预期关联', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    const links = intent => [intent.item, intent.expected.decision, intent.expected.workItem.role, intent.expected.workItem.execution,
      intent.expected.mandate, intent.expected.run.executor, intent.expected.deliveryTarget];
    expect(ownerMessage.intents.map(links)).toEqual([
      ['A', 'accept', 'calendar', 'role', 'granted', 'Worker', 'feishu:ou_sample_owner'],
      ['B', 'accept', 'tasks', 'role', 'granted', 'Worker', 'feishu:ou_sample_owner'],
    ]);
  });

  // Contract 4 of the plan: a query asks only for granted sources; a write
  // names the granted calendar; a write outside the grant is refused with a record.
  it('分派项给出可做的动作与获准的对象：A 只读获准日历、写入被拒；B 只列获准清单', async () => {
    const { ownerMessage } = await loadSuperagentSamples();
    expect(ownerMessage.intents.map(intent => [intent.item, intent.expected.actions])).toEqual([
      ['A', [{ action: 'calendar.query', targets: ['cal_sample_personal'], expected: 'allowed' },
        { action: 'calendar.create', targets: ['cal_sample_personal'], expected: 'rejected', reason: '只读交办' }]],
      ['B', [{ action: 'task.list', targets: ['tl_sample_inbox'], expected: 'allowed' }]],
    ]);
  });

  it('另带三类对照：外部引用材料只列为输入、同角色同标题的另一项日程查询、回执逆序到达', async () => {
    const { controls } = (await loadSuperagentSamples()).ownerMessage;
    expect({
      externalMaterial: [controls.externalMaterial.materials.map(material => material.ref), controls.externalMaterial.expected],
      sameRoleSameTitle: controls.sameRoleSameTitle.map(control => [control.role, control.title]),
      reverseReceipts: controls.reverseReceipts.arrivalOrder,
    }).toEqual({
      externalMaterial: [['docx_sample_weekly'], { listedAs: 'input', authorizes: false }],
      sameRoleSameTitle: [['calendar', '日程查询']],
      reverseReceipts: ['B', 'A'],
    });
  });

  // Acceptance 2 of #347: a supplement that names no dispatch item is clarified
  // once; only the owner's explicit choice sends it to one original run.
  it('两组补充「只看三点以后」分别引用原消息 E 与整条合并回执，都没有选中分派项', async () => {
    const { continuation } = await loadSuperagentSamples();
    expect(continuation.groups.slice(0, 2).map(group => [group.id, group.message.text, group.quotes, group.selects])).toEqual([
      ['F-quote-E', '只看三点以后', { message: 'om_sample_event_e' }, null],
      ['F-quote-receipt', '只看三点以后', { receipt: 'om_sample_receipt_e' }, null],
    ]);
  });

  it('未选项的 F 重投只澄清 1 次，A、B 收到 F 均为 0', async () => {
    const { continuation } = await loadSuperagentSamples();
    expect(continuation.groups.slice(0, 2).map(group => [group.id, group.expected.clarify, group.expected.received])).toEqual([
      ['F-quote-E', { times: 1, onRedelivery: 1 }, { A: 0, B: 0 }],
      ['F-quote-receipt', { times: 1, onRedelivery: 1 }, { A: 0, B: 0 }],
    ]);
  });

  it('主人明确选 A 后：澄清的 ID 和原话关联到仍待处理的 F；F 沿 A 的原交办、原运行、消费回合到答复，A 接收、采用各 1 次，B 为 0', async () => {
    const { continuation } = await loadSuperagentSamples();
    const pending = continuation.groups.find(group => group.id === 'F-quote-E');
    const selected = continuation.groups.find(group => group.id === 'F-select-A');
    expect([selected.answers, selected.message, selected.expected]).toEqual(['F-quote-E', { id: 'om_sample_c1', text: '日程那项' }, {
      received: { A: 1, B: 0 }, adopted: { A: 1, B: 0 },
      chain: { supplement: 'F-quote-E', workItem: 'A 的原交办', run: 'A 的原运行，不新开运行', consumedBy: 'A 原运行中采用 F 的那个回合', answer: 'A 的答复，用到「只看三点以后」' },
      newEvaluations: 0, newWorkItems: 0, newMandates: 0,
    }]);
    expect(pending.expected.stillPendingUntil).toBe('om_sample_c1');
  });

  it('引用已结束 A 的结果：重验通过后只在原交办开启 1 条接续运行，不新增评估、交办和授权', async () => {
    const { continuation } = await loadSuperagentSamples();
    const ended = continuation.groups.find(group => group.id === 'F-quote-ended-A');
    expect([ended.quotes, ended.selects, ended.expected]).toEqual([{ result: 'om_sample_result_a' }, 'A', {
      stateOfItem: 'ended', reverify: 'pass', continuationRuns: { A: 1 }, newEvaluations: 0, newWorkItems: 0, newMandates: 0,
    }]);
  });

  it('补充引用了样本集里不存在的消息时，读取器拒绝', async () => {
    const altered = await tamperedSampleSet('continuation.json', sample => { sample.groups[0].quotes.message = 'om_sample_missing'; });
    try { await expect(loadSuperagentSamples(altered.directory)).rejects.toThrow(/引用/); }
    finally { await altered.cleanup(); }
  });

  it.each([
    ['选中的分派项', sample => { sample.groups[2].selects = 'C'; }],
    ['回答的待澄清补充', sample => { sample.groups[2].answers = 'F-missing'; }],
  ])('补充%s不在样本集里时，读取器拒绝', async (_what, mutate) => {
    const altered = await tamperedSampleSet('continuation.json', mutate);
    try { await expect(loadSuperagentSamples(altered.directory)).rejects.toThrow(/样本集里/); }
    finally { await altered.cleanup(); }
  });
});

// The pre-upgrade comparison of #347: two work items written by the ledger as
// it stood at migration 37, installed through the product's own repositories.
describe('旧交办对照样本', () => {
  let db, root;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'pa24-superagent-legacy-')); db = new SqliteDb(join(root, 'pa24.db')); });
  afterEach(async () => { await db?.close(); await rm(root, { recursive: true, force: true }); });
  const installed = async () => loadLegacyWorkItems(await loadSuperagentSamples(), { db });

  it('按迁移 37 装进真实账本后，原 ID、主人原话、投递目标与原生输入都能读回', async () => {
    const { readback } = await installed();
    expect(await db.schemaVersion()).toBe(37);
    expect(readback.map(item => [item.id, item.ownerInput?.messages[0].text ?? null, item.delivery, item.status, item.nativeMessageId])).toEqual([
      ['pa24-work-calendar-legacy-complete', '查一下 12 月 10 日下午的日程', 'feishu:ou_sample_owner', 'completed', 'start-sample-legacy-1'],
      ['pa24-work-memo-legacy-missing', null, 'weixin', 'completed', 'start-sample-legacy-2'],
    ]);
  });

  it('依据完整的一份标出可用于续办的原始记录；缺失的一份列出缺口', async () => {
    const { sample } = await installed();
    expect(sample.items.map(item => [item.id, item.basis, item.usable, item.gaps])).toEqual([
      ['pa24-work-calendar-legacy-complete', 'complete',
        ['work_item.owner_input', 'work_item.origin', 'work_item.delivery', 'worker_run', 'worker_run_input.native_message_id', 'action_operation', 'outbox'], []],
      ['pa24-work-memo-legacy-missing', 'missing', [], ['owner_input 缺失，没有可回查的主人原话', 'delivery_target 的绑定代次 g1 与当前绑定 g2 不符']],
    ]);
  });

  it('完整的一份按旧规则续办原项并回原身份；缺失的一份历史可查但不产生新运行和对外动作', async () => {
    const { sample } = await installed();
    expect(sample.items.map(item => item.expected)).toEqual([
      { historyReadable: true, continueUnder: '旧规则', replyTo: 'feishu:ou_sample_owner' },
      { historyReadable: true, newRuns: 0, externalActions: 0 },
    ]);
  });

  it('依据完整的一份带着原业务操作与平台回执，可沿交办读回；缺失的一份没有业务操作', async () => {
    const { readback } = await installed();
    expect(readback.map(item => item.operations)).toEqual([
      [{ id: 'calendar.create:pa24-work-calendar-legacy-complete:sample', action: 'calendar.create', status: 'succeeded', objectId: 'evt_sample_calendar_1' }],
      [],
    ]);
  });

  it('两份旧交办的历史决定与授权快照都留空，只有主人明确重新分派或迁移才创建新授权', async () => {
    const { sample } = await installed();
    expect(sample.historical).toEqual({ decision: null, mandate: null, newAuthorizationOnlyBy: ['主人明确重新分派', '迁移'] });
  });
});

// Acceptance 4 of #347: one repeatable command prints what the replay actually produced.
describe('回放命令', () => {
  it('node tests/samples/superagent/replay.mjs 逐组打印三种处置、插件可读依据与独立观察者计数', async () => {
    const { stdout } = await execFileAsync(process.execPath, ['tests/samples/superagent/replay.mjs'], { cwd: fileURLToPath(new URL('../..', import.meta.url)) });
    expect(stdout.split('\n').filter(line => /^(a0|a1|gap|b1|b2|b3|b4) \|/.test(line))).toEqual([
      'a0 | 断点 A | 可首次提交 | 未领取提交；冷读未找到子会话 | 独立观察者：启动调用 0，原生接纳 0；首次提交后 1／1，回执已写 1',
      'a1 | 断点 A | 可首次提交 | 未领取提交；冷读未找到子会话 | 独立观察者：启动调用 0，原生接纳 0；首次提交后 1／1，回执已写 1',
      'gap | 对照 | 证据不足待核对（缺 host.session） | 已领取提交；冷读未找到子会话 | 独立观察者：启动调用 0，原生接纳 0；没有再次提交',
      'b1 | 断点 B | 证据不足待核对（缺 host.session） | 已领取提交；冷读未找到子会话 | 独立观察者：启动调用 1，原生接纳 1；没有再次提交',
      'b2 | 断点 B | 证据不足待核对（缺 host.session） | 已领取提交；冷读未找到子会话 | 独立观察者：启动调用 1，原生接纳 1；没有再次提交',
      'b3 | 断点 B | 证据不足待核对（缺 host.session） | 已领取提交；冷读未找到子会话 | 独立观察者：启动调用 1，原生接纳 1；没有再次提交',
      'b4 | 断点 B | 有原生依据可补记（ae77507b-75a9-4ec0-96e7-0b995869668f） | 已领取提交；冷读找到子会话，带执行标识的原生输入 1 条；已结束回合 0 | 独立观察者：启动调用 1，原生接纳 1；没有再次提交',
    ]);
  });
});

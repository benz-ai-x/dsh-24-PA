#!/usr/bin/env node
// Replays the #347 sample set and prints what the replay actually produced:
//   1. the pinned host breakpoint evidence through the launch decision, with the independent observer's counts listed apart;
//   2. the contract samples and their independent expectations;
//   3. the legacy work items installed into a real ledger at their own migration, then read back.
// Run from any directory after `npm run build`:  node tests/samples/superagent/replay.mjs
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqliteDb } from '../../../lib/sqlite.js';
import { LAUNCH_EVIDENCE, loadLegacyWorkItems, loadSuperagentSamples, replayLaunchBreakpoints } from '../../helpers/superagent-samples.mjs';

const DISPOSITION = { 'first-submit': '可首次提交', backfill: '有原生依据可补记', verify: '证据不足待核对' };
// a0/a1 cut before the submit was claimed (breakpoint A), gap right after it (control), b1–b4 after DSH accepted (breakpoint B).
const BREAKPOINT = { a0: '断点 A', a1: '断点 A', gap: '对照', b1: '断点 B', b2: '断点 B', b3: '断点 B', b4: '断点 B' };

/** What the plugin itself can read for one measured cut. */
const basis = group => [
  group.intent.submitClaimed ? '已领取提交' : '未领取提交',
  group.session.found
    ? `冷读找到子会话，带执行标识的原生输入 ${group.session.executionInputs.length} 条；已结束回合 ${group.endedTurns}`
    : '冷读未找到子会话',
].join('；');

const outcome = group => {
  const name = DISPOSITION[group.recovery.disposition];
  if (group.recovery.nativeMessageId) return `${name}（${group.recovery.nativeMessageId}）`;
  return group.recovery.gaps ? `${name}（缺 ${group.recovery.gaps.join('、')}）` : name;
};

/** What only the independent test observer knows; it is never an input to the decision. */
const observer = group => {
  const later = group.afterFirstSubmit;
  return `独立观察者：启动调用 ${group.observer.startCalls}，原生接纳 ${group.observer.nativeAcceptances}；${later
    ? `首次提交后 ${later.startCalls}／${later.nativeAcceptances}，回执已写 ${later.receiptsWritten}`
    : '没有再次提交'}`;
};

const launch = await replayLaunchBreakpoints();
console.log('# Superagent 交办核心回放（#347）');
console.log(`实测原件 ${fileURLToPath(LAUNCH_EVIDENCE.path)}`);
console.log(`SHA-256 ${launch.sha256}  ${launch.records.length} 条`);
for (const group of launch.groups) console.log([group.label, BREAKPOINT[group.label] ?? '未归类', outcome(group), basis(group), observer(group)].join(' | '));

const samples = await loadSuperagentSamples();
const { ownerMessage, continuation } = samples;
console.log(`主样本 ${ownerMessage.sample}（${ownerMessage.provenance.kind}）：E「${ownerMessage.text}」`);
for (const intent of ownerMessage.intents) {
  console.log(`  ${intent.item} | ${intent.role} | 原话「${intent.ownerIntentRef.quote}」 | 预期：${intent.expected.decision} → 交办 ${intent.expected.workItem.role}/${intent.expected.workItem.execution}`
    + ` → 授权 ${intent.expected.mandate} → 运行 ${intent.expected.run.executor} → 投递 ${intent.expected.deliveryTarget}`);
}
console.log(`补充样本 ${continuation.sample}（${continuation.provenance.kind}）：${continuation.groups.map(group => group.id).join('、')}`);

const root = await mkdtemp(join(tmpdir(), 'pa24-superagent-replay-'));
try {
  const db = new SqliteDb(join(root, 'pa24.db'));
  try {
    const { sample, readback } = await loadLegacyWorkItems(samples, { db });
    console.log(`旧库样本 ${sample.sample}（${sample.provenance.kind}，迁移 ${sample.schemaVersion}）`);
    for (const item of sample.items) {
      console.log(`旧交办 ${item.id} | ${item.basis} | 可续办依据 ${item.usable.join('、') || '无'} | 缺口 ${item.gaps.join('、') || '无'}`);
    }
    for (const row of readback) {
      console.log(`读回 ${row.id} | ${row.status} | ${row.delivery} | 原生输入 ${row.nativeMessageId}（第 ${row.adoptedTurn} 回合采用） | 结果投递 ${row.result?.status}`);
    }
  } finally { await db.close(); }
} finally { await rm(root, { recursive: true, force: true }); }

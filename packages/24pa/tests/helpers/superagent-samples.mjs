import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRepos } from '../../lib/repo.js';
import { classifyLaunchRecovery } from '../../lib/launch-recovery.js';
import { rewindLedger } from './ledger-rewind.mjs';

// The host-side measurement of the two launch breakpoints (2026-12-08, dsh 0.2.3-alpha.3), pinned by #347.
export const LAUNCH_EVIDENCE = Object.freeze({
  path: new URL('../../../../docs/research/evidence/2026-12-08-dsh-launch-cold-read.jsonl', import.meta.url),
  sha256: 'cd06bf03534f64524843298dfb65fe965b6e43a275e7acfba098235209cc8413',
});

/** One measured cut: the trial ledger row and the cold read of the child session, as the plugin itself would see them. */
function toRecoveryInput(cold) {
  return {
    intent: { submitClaimed: cold.row.phase === 'submitting' },
    session: { found: cold.childFound, matchesRun: cold.workspaceMatches === true, executionInputs: cold.inputs.map(input => input.id) },
  };
}

/** What only the independent test observer knows: host calls and acceptances, which the plugin cannot read at recovery. */
function observerCounts(records) {
  const count = type => records.filter(record => record.type === type).length;
  return { startCalls: count('start-call'), nativeAcceptances: count('start-returned') };
}

/** Replays each measured cut through the launch decision, from the pinned original only.
 * A sample's records before its first cold read are the cut; later ones are the positive control after the first submit. */
export async function replayLaunchBreakpoints({ evidencePath = LAUNCH_EVIDENCE.path, sha256 = LAUNCH_EVIDENCE.sha256 } = {}) {
  const bytes = await readFile(evidencePath);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== sha256) throw new Error(`实测原件与 #347 固定版本不符：SHA-256 为 ${digest}，应为 ${sha256}。请从固定提交取得原件。`);
  const records = bytes.toString('utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  const groups = [];
  for (const label of new Set(records.map(record => record.label).filter(Boolean))) {
    const own = records.filter(record => record.label === label);
    const cut = own.findIndex(record => record.type === 'cold');
    const later = own.slice(cut + 1);
    const input = toRecoveryInput(own[cut]);
    groups.push({ label, ...input, recovery: classifyLaunchRecovery(input.intent, input.session), endedTurns: own[cut].ended,
      observer: observerCounts(own.slice(0, cut)),
      afterFirstSubmit: later.some(record => record.type === 'start-call')
        ? { ...observerCounts(later), receiptsWritten: later.filter(record => record.type === 'receipt-written').length } : null,
    });
  }
  return { sha256: digest, records, groups };
}

export const SUPERAGENT_SAMPLES = new URL('../samples/superagent/', import.meta.url);

const readJson = (directory, name) => readFile(join(directory instanceof URL ? fileURLToPath(directory) : directory, name), 'utf8').then(JSON.parse);

export async function loadSuperagentSamples(directory = SUPERAGENT_SAMPLES) {
  const samples = { ownerMessage: await readJson(directory, 'owner-message.json'), continuation: await readJson(directory, 'continuation.json'),
    legacyWorkItems: await readJson(directory, 'legacy-work-items.json') };
  validateSuperagentSamples(samples);
  return samples;
}

/** Installs the legacy comparison into a real ledger through the product's own repositories, as that ledger
 * stood at the sample's migration, and leaves it there: the copy is what an upgrade starts from. */
export async function loadLegacyWorkItems(samples, { db }) {
  const sample = samples.legacyWorkItems;
  await db.migrate(sample.ledger);
  await rewindLedger(db, sample.schemaVersion);
  const repos = createRepos(db);
  for (const item of sample.items) await installLegacyItem(repos, sample, item);
  return { sample, readback: await readLegacyWorkItems(sample, { db }) };
}

/** What the product's repositories read back for the legacy comparison — before or after an upgrade. */
export async function readLegacyWorkItems(sample, { db }) {
  const repos = createRepos(db);
  const outbox = await repos.outbox.recent(100);
  const readback = [];
  for (const { id, resultDelivery } of sample.items) {
    const row = await repos.workItems.get(id);
    const run = await repos.workerRuns.current(id);
    const input = (await repos.workerRuns.inputs(run.id)).find(entry => entry.scope.input === 'start');
    const operations = (await db.query('select id, action, status, receipt from pa24.action_operation where work_item_id = $1 order by id', [id])).rows
      .map(operation => ({ id: operation.id, action: operation.action, status: operation.status, objectId: operation.receipt?.eventId ?? null }));
    readback.push({ id: row.id, status: row.status, origin: row.origin, delivery: row.delivery, deliveryTarget: row.delivery_target ?? null,
      ownerInput: row.owner_input ?? null, nativeMessageId: input.native_message_id, adoptedTurn: input.adopted_turn,
      result: outbox.find(entry => entry.dedup_key === resultDelivery.dedupKey) ?? null, operations });
  }
  return readback;
}

/** One old work item walks the same repository calls a finished run left behind at migration 37. */
async function installLegacyItem(repos, sample, item) {
  const { workItem, execution, resultDelivery } = item;
  await repos.workItems.insert({ id: workItem.id, title: workItem.title, role: workItem.role, instruction: workItem.instruction, origin: workItem.origin,
    parent_session_id: workItem.parentSessionId, delivery: workItem.delivery, status: 'queued', owner_input: workItem.ownerInput ?? null,
    delivery_target: workItem.deliveryTarget ?? null });
  await repos.workItems.update(workItem.id, { status: 'running', child_session_id: workItem.id }, 1);
  const executing = await repos.workItems.beginExecution(await repos.workItems.get(workItem.id), sample.ledger.workspacePath, 'start');
  await repos.workerRuns.inputReceipt(executing.execution_id, 'adopted', execution.nativeMessageId, execution.adoptedTurn);
  await repos.workItems.finishWithDelivery(workItem.id, execution.output, false, { dedupKey: resultDelivery.dedupKey, channel: resultDelivery.channel,
    target: resultDelivery.target, kind: 'text', content: { text: execution.output },
    ...(workItem.deliveryTarget ? { deliveryTarget: workItem.deliveryTarget, association: { workItemId: workItem.id } } : {}) });
  const sent = (await repos.outbox.recent(100)).find(entry => entry.dedup_key === resultDelivery.dedupKey);
  await repos.outbox.mark(sent.id, { status: 'sent', messageId: resultDelivery.messageId });
  if (item.operation) {
    await repos.operations.begin({ id: item.operation.id, workItemId: workItem.id, action: item.operation.action, params: item.operation.params });
    await repos.operations.update(item.operation.id, { status: 'succeeded', receipt: item.operation.receipt });
  }
}

/** Each sample file says whether its records were measured or constructed; a measured one names where the original is. */
function assertProvenance(sample) {
  const kind = sample.provenance?.kind;
  if (kind !== 'constructed' && kind !== 'measured') throw new Error(`样本 ${sample.sample ?? '（未命名）'} 没有标明来源（实测或测试构造）。`);
  if (kind === 'measured' && !sample.provenance.source) throw new Error(`实测样本 ${sample.sample} 没有给出原件来源。`);
}

/** Every message a supplement quotes must exist in the sample set. */
function assertQuotedMessages({ ownerMessage, continuation }) {
  const known = new Set([ownerMessage.id, continuation.mergedReceipt.id, ...Object.values(continuation.results),
    ...continuation.groups.map(group => group.message.id)]);
  for (const group of continuation.groups) {
    for (const [kind, id] of Object.entries(group.quotes ?? {})) {
      if (!known.has(id)) throw new Error(`补充 ${group.id} 引用的${kind} ${id} 不在样本集里。`);
    }
  }
}

/** A supplement selects a dispatch item of the base message, or answers an earlier supplement of this set. */
function assertTargets({ ownerMessage, continuation }) {
  const items = new Set(ownerMessage.intents.map(intent => intent.item));
  const groups = new Set(continuation.groups.map(group => group.id));
  for (const group of continuation.groups) {
    if (group.selects != null && !items.has(group.selects)) throw new Error(`补充 ${group.id} 选中的分派项 ${group.selects} 不在样本集里。`);
    if (group.answers !== undefined && !groups.has(group.answers)) throw new Error(`补充 ${group.id} 回答的 ${group.answers} 不在样本集里。`);
  }
}

/** A sample set is usable only when it holds together: every file says where its records come from, every quoted
 * message and selected item resolves, and every dispatch item points at the owner's exact words. */
export function validateSuperagentSamples({ ownerMessage, continuation, legacyWorkItems }) {
  assertProvenance(ownerMessage);
  assertProvenance(continuation);
  assertProvenance(legacyWorkItems);
  assertQuotedMessages({ ownerMessage, continuation });
  assertTargets({ ownerMessage, continuation });
  for (const intent of ownerMessage.intents) {
    const { quote, start, end } = intent.ownerIntentRef;
    if (ownerMessage.text.slice(start, end) !== quote) throw new Error(`样本 ${ownerMessage.sample} 的分派项 ${intent.item} 没有准确指向主人原话。`);
  }
}

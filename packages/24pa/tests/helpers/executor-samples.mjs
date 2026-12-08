// Normal samples for the recovery tickets (#351, #352): what a piece of work leaves behind when it starts,
// runs and delivers its result as it should. Read from the workspace's ledger and from the host's own session
// store, by the ids the tickets have — the work item — and nothing is chosen for the caller: how many runs a
// piece of work has, how many native inputs a run took, are listed, because two where one is due is what a
// recovery has to see. `tests/e2e/superagent-routing.e2e.mjs` makes the samples on the real host and reads them
// back through here; a later ticket makes the same samples with the same fixture (`routing-e2e.mjs`) and reads
// them the same way.
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';

const parse = value => (typeof value === 'string' ? JSON.parse(value) : value);

/** One piece of work's sample. `query(sql, ...values)` reads the workspace's SQLite ledger. */
export function readExecutorSample(query, workItemId) {
  const [item] = query('select * from pa24_work_item where id = ?', workItemId);
  if (!item) return null;
  const launches = query('select * from pa24_run_launch where work_item_id = ? order by created_at', workItemId).map(row => ({
    id: row.id, executor: row.executor, runId: row.run_id, status: row.status, nativeMessageId: row.native_message_id, reason: row.reason,
  }));
  // The result's delivery: the outbox row is the fixed identity — its key, its channel and target, what the
  // channel answered — and the item's own `delivery` is who the result was fixed to when it was accepted.
  const results = query('select * from pa24_outbox where dedup_key like ? order by id', `workitem:${workItemId}:result%`).map(row => ({
    outboxId: row.id, dedupKey: row.dedup_key, channel: row.channel, target: row.target, status: row.status, attempts: row.attempts,
    messageId: row.message_id, acceptance: row.acceptance === null ? null : parse(row.acceptance), sentAt: row.sent_at, lastError: row.last_error,
    bindingGeneration: row.binding_generation, deliveryTarget: row.delivery_target === null ? null : parse(row.delivery_target), clientId: row.client_id,
  }));
  const actions = query('select * from pa24_action_operation where work_item_id = ? order by created_at, id', workItemId).map(row => ({
    id: row.id, action: row.action, status: row.status, attempt: row.attempt, params: parse(row.params), receipt: row.receipt === null ? null : parse(row.receipt), error: row.error,
  }));
  const sample = {
    // The item's recovery generation: how many times the work was bound to an execution. A Skill's item counts
    // the binding of its run; a Worker's stays at 0 until the work is recovered.
    recoveryGeneration: item.recovery_gen,
    // The run the item is on: a Worker's run of the moment, or a Skill's run, which keeps its id across restarts.
    activeRunId: item.execution_mode === 'skill' ? item.active_skill_run_id : item.active_worker_run_id,
    // The execution the item is on, with its generation: a Worker's first turn is bound to it by its id.
    execution: item.execution_id === null ? null : { id: item.execution_id, scope: item.execution_scope === null ? null : parse(item.execution_scope) },
    workItem: {
      id: item.id, title: item.title, role: item.role, executionMode: item.execution_mode, status: item.status, origin: item.origin, revision: item.revision,
      parentSessionId: item.parent_session_id, childSessionId: item.child_session_id, delivery: item.delivery, deliveryTarget: item.delivery_target,
      decisionId: item.decision_id, mandateId: item.mandate_id, mandateState: item.mandate_state, ownerInput: item.owner_input === null ? null : parse(item.owner_input),
    },
    launches, results, actions,
  };
  if (item.execution_mode === 'skill') {
    const runs = query('select * from pa24_skill_run where work_item_id = ? order by created_at', workItemId).map(row => ({
      id: row.id, sessionId: row.session_id, sourceSessionId: row.source_session_id, requestId: row.request_id, skillId: row.skill_id, versionId: row.version_id,
      status: row.status, result: row.result,
    }));
    const inputs = runs.length ? query(`select run_id, session_id, message_id, accepted from pa24_skill_run_input where run_id in (${runs.map(() => '?').join(', ')}) order by created_at`, ...runs.map(run => run.id)) : [];
    // The run keeps its own id across a restart, and its launch claim is kept under that same id.
    return { ...sample, executor: 'skill', runs, nativeInputs: inputs.map(row => ({ runId: row.run_id, sessionId: row.session_id, nativeMessageId: row.message_id, accepted: row.accepted })) };
  }
  const runs = query('select id, session_id, status, outbox_key, created_at from pa24_worker_run where work_item_id = ? order by created_at, rowid', workItemId).map(row => ({
    id: row.id, sessionId: row.session_id, status: row.status, outboxKey: row.outbox_key,
  }));
  const inputs = runs.length ? query(`select execution_id, run_id, scope, status, native_message_id, adopted_turn from pa24_worker_run_input where run_id in (${runs.map(() => '?').join(', ')}) order by created_at, rowid`, ...runs.map(run => run.id)) : [];
  const scopeOf = row => parse(row.scope);
  return {
    ...sample, executor: 'worker',
    runs, nativeInputs: inputs.map(row => ({ executionId: row.execution_id, runId: row.run_id, kind: scopeOf(row).input, generation: scopeOf(row).generation,
      sessionId: scopeOf(row).childSessionId, status: row.status, nativeMessageId: row.native_message_id, adoptedTurn: row.adopted_turn })),
  };
}

/** The events the host kept of one session, as it stores them under the booted host's home. */
export function sessionEvents(hostRoot, sessionId) {
  const store = join(hostRoot, 'home', 'sessions');
  const file = readdirSync(store, { recursive: true }).find(name => name.split(/[/\\]/).at(-2) === sessionId && name.endsWith('.jsonl.zstd'));
  if (!file) throw new Error(`the host kept no session "${sessionId}" under ${store}`);
  return zstdDecompressSync(readFileSync(join(store, file))).toString('utf8').trim().split('\n').map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
}

/** Where a message is in a session as an input the host took: once is what a run's first input should be. */
export function nativeInputsOf(events, nativeMessageId) {
  return events.filter(event => event.type === 'user/message' && event.data?.id === nativeMessageId)
    .map(event => ({ role: event.data.role, source: event.data.source ?? null }));
}

/** The samples as files for reading outside a test run: the manifest, and copies of what the stub platform was
 *  asked and what it keeps. `files` maps a name in the directory to its source. The ledger is not copied as a
 *  file — while the workspace is open its pages may still be in its write-ahead log — but written out by SQLite
 *  itself (`vacuum into`), by the test that holds the connection. */
export async function exportSamples(directory, manifest, files) {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  for (const [name, source] of Object.entries(files)) await copyFile(source, join(directory, name));
  return directory;
}

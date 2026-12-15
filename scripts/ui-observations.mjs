import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

// The release and the source build share a package version but have different SQLite targets.
export function checkUpgradeSchema(actual, target) {
  assert.equal(actual, target, `SQLite migration mismatch: expected ${target}, observed ${actual}`);
}

export async function observeBudgetRun(read, expected, timeoutMs = 20_000) {
  let last = null, timer;
  const deadline = Date.now() + timeoutMs;
  const timeout = () => new Error(`Budget run timed out: expected ${expected}, observed ${JSON.stringify(last)}`);
  const expired = new Promise((_, reject) => { timer = setTimeout(() => reject(timeout()), timeoutMs); });
  try {
    while (Date.now() < deadline) {
      const { run, execution } = await Promise.race([read(), expired]);
      last = { status: run.status, blocks: (execution?.blocks ?? []).map(block => block.kind) };
      if (Date.now() >= deadline) break;
      if (last.status === expected && (expected !== 'waiting' || last.blocks.includes('budget'))) return last;
      await Promise.race([delay(100), expired]);
    }
    throw timeout();
  } finally { clearTimeout(timer); }
}

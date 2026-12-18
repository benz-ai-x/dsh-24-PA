// Historical compatibility fixture, not a user creation entry. It seeds the old
// format through the real lifecycle and real native Schedule in an isolated host.
// New conversational creation is exercised separately by f50-plan-consistency.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { SqliteDb } from '../../lib/sqlite.js';
import { PaDatabase } from '../../lib/pg.js';
import { createRepos } from '../../lib/repo.js';
import { freezePlanTiming } from '../../lib/plan-time.js';
import { planTimingRequest } from '../../lib/schedule-bridge.js';
import { digestWakePrompt } from '../../lib/prompts.js';

export async function seedLegacyPlan(host, dsn, input = {}) {
  const { workspace } = await host.api('snapshot');
  const db = workspace.config.storage === 'sqlite' ? new SqliteDb(join(workspace.path, 'data', 'pa24.db')) : new PaDatabase(dsn);
  try {
    const repos = createRepos(db), kind = input.kind ?? 'morning', zone = input.timeZone ?? workspace.config.timeZone;
    const spec = kind === 'once' ? { at: input.at ?? new Date(Date.now() + (input.afterSeconds ?? 600) * 1000).toISOString(), time_zone: zone }
      : kind === 'weekly' ? { weekly: { time: input.time ?? '09:00:00', time_zone: zone, weekdays: input.weekdays ?? [5] } }
      : { daily: { time: input.time ?? '09:00:00', time_zone: zone } };
    // The host also recovers pending intents on a timer. Let its lifecycle
    // own the actual create and receipt, including when supervision overlaps.
    const id = `dig-fixture-${randomUUID()}`, generation = randomUUID(), timing = freezePlanTiming(spec);
    const title = input.title ?? (kind === 'once' ? '一次性简报' : '旧计划兼容验收');
    const request = { ...planTimingRequest(timing), title: `[24PA] ${title}`.slice(0, 120), prompt: `${digestWakePrompt(id, title)}\n24PA计划操作：${generation}` };
    const inserted = await repos.digests.insertPlan({ id, title, kind, skill: input.skill ?? `digest-${kind === 'once' ? 'morning' : kind}`,
      voice: input.voice === true, session_id: workspace.accessSessionId, schedule_spec: timing, last_window: null,
      status: 'paused', schedule_id: null, lifecycle: { id: generation, operation: 'create', phase: 'pending', request, spec: timing, kind, targetStatus: 'active' } });
    const supervise = () => host.api('action', { type: 'digest.supervise' });
    // A later timer can claim this intent between the sweep and our read.
    // Observe its receipt without starting another operation.
    const readPlan = async () => {
      for (let attempt = 0; attempt < 200; attempt++) {
        const current = await repos.digests.getPlan(id);
        if (!current) throw new Error(`旧计划 ${id} 不存在`);
        const intent = current.lifecycle;
        if (intent?.id !== generation || intent.phase !== 'calling' || intent.error) return current;
        await delay(50);
      }
      throw new Error(`等待旧计划 ${id} 的原生回执超时`);
    };
    await supervise();
    let plan = await readPlan();
    // The first call can join a sweep whose inventory predates this fixture.
    if (plan?.lifecycle?.id === generation && plan.lifecycle.phase === 'pending' && plan.revision === inserted.revision && !plan.lifecycle.error) {
      await supervise();
      plan = await readPlan();
    }
    if (!plan?.schedule_id || plan.status !== 'active' || plan.lifecycle || plan.schedule_generation !== generation) {
      throw new Error(`旧计划 ${id} 未取得本次创建的原生回执：${plan?.lifecycle?.error ?? plan?.status}`);
    }
    return plan;
  } finally { await db.close(); }
}

import { expect, it } from 'vitest';
import { withRecoveredPlan } from '../helpers/plan-budget-wake.mjs';

it.runIf(process.env.PA24_E2E_STORAGE === 'sqlite')('定时任务第二步等待预算，并发放行后在原生接纳处中断，重启核对原许可与原交办', async () => {
  await withRecoveredPlan(async ({ host, binding, runId, permit, nativeId, recovered, detail, inspect, llm, ids, waiting, results }) => {
    expect(waiting.run.trigger_kind).toBe('schedule');
    expect(waiting.calls).toMatchObject([{ tool: 'pa24_work', status: 'returned' }]);
    expect(results.map(result => result.release.id)).toEqual([permit.requestId, permit.requestId]);
    expect(recovered.release).toMatchObject({ id: permit.requestId, native_message_id: nativeId, status: 'ready', record: { wakeFailure: 'accepted' } });
    const checked = await detail();
    expect(checked.run).toMatchObject({ status: 'needs_reconciliation', work_item_id: permit.workId, session_id: permit.sessionId });
    expect(checked.calls).toHaveLength(1);
    expect((await inspect()).triggers.total).toBe(1);
    const budget = await host.api('budget', { workspaceBinding: binding });
    expect(budget.releases).toHaveLength(1);
    expect(budget.requests).toBe(1);
    expect(llm.requests.filter(item => JSON.stringify(item.inputs).includes('[24PA skill run: ' + runId + ']'))).toHaveLength(1);
    expect(await ids()).toEqual([nativeId]);
  });
}, 120000);

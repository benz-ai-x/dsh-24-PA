import { isDeepStrictEqual } from 'node:util';
import { desktopReceiptCheck } from './desktop-receipt.js';
import { planEvidence } from './plan-occurrence-evidence.js';
import { isProjectMeetingWork, projectMeetingReceiptCheck } from './project-meeting-worker.js';
import type { SourceRegistry } from './source-registry.js';
import type { ActionOperationRow, Repos, SkillRunCall, SkillRunRow, WorkItemRow } from './repo.js';
import { planReceiptCheck } from './source-operation-receipt.js';
import { fixedPlanRequest } from './task-plan-access.js';

type Check = (row: ActionOperationRow) => boolean;

// An archived request must still match the original call in its own
// session. The continuation snapshot is covered by the rerun request hash.
async function planRequests(repos: Repos, run: SkillRunRow, archived?: SkillRunCall[]) {
  const grant = run.snapshot.plan?.authorization;
  if (!grant?.skill || !Array.isArray(grant.targets) || run.mode !== 'business' || !run.snapshot.tools?.includes('pa24_work')) return null;
  const proof = await planEvidence(repos, run);
  if (proof.workItemId !== run.work_item_id || proof.decision !== 'accepted' || proof.status !== 'started' || !proof.authorizationHash) return null;
  const requests = [];
  for (const call of await repos.skillRuns.calls(run.id)) {
    if (call.session_id !== run.session_id || call.tool !== 'pa24_work') continue;
    if (archived && !archived.some(previous => previous.run_id === run.id && previous.call_id === call.call_id
      && previous.session_id === call.session_id && previous.tool === call.tool && isDeepStrictEqual(previous.arguments, call.arguments))) continue;
    const action = String(call.arguments.action);
    if (!run.snapshot.contract?.actions?.includes(action)) continue;
    requests.push({ grant, args: call.arguments });
  }
  return requests;
}

async function previousRequests(repos: Repos, run: SkillRunRow) {
  const requests = [];
  for (const entry of run.snapshot.continuation?.runs ?? []) {
    const previous = await repos.skillRuns.get(entry.id);
    if (!previous || previous.id === run.id || previous.work_item_id !== run.work_item_id || previous.plan_id !== run.plan_id
      || previous.source_session_id !== run.source_session_id || previous.workspace_path !== run.workspace_path
      || previous.snapshot.plan?.triggeredAt !== run.snapshot.plan?.triggeredAt) continue;
    const verified = await planRequests(repos, previous, entry.calls);
    if (verified) requests.push(...verified);
  }
  return requests;
}

/** Unsettled writes prevent another run taking over this work. A previously
 * refused write may be reclaimed under the original operation ID. In that
 * case require both the exact original request and a matching current intent. */
async function planScope(repos: Repos, item: WorkItemRow, registry: SourceRegistry): Promise<Check | null> {
  const run = await repos.skillRuns.latestForWork(item.id);
  const skill = run?.snapshot.plan?.authorization?.skill;
  if (!run || !skill || run.work_item_id !== item.id || run.session_id !== item.child_session_id || item.skill !== skill.name) return null;
  const current = await planRequests(repos, run);
  if (!current) return null;
  const previous = await previousRequests(repos, run);
  const history = [...previous, ...current];
  return planReceiptCheck(repos.operations, item.id, {
    current: current.map(call => call.args),
    history: history.map(call => call.args),
    bind(action, sourceName, currentOnly) {
      return (currentOnly ? current : history).map(({ grant, args }) =>
        fixedPlanRequest(grant, action, args, registry, sourceName)).filter(request => request !== null);
    },
  });
}

export async function preconfirmedScope(repos: Repos, item: WorkItemRow, registry: SourceRegistry): Promise<Check | null> {
  if (item.decision_id || item.mandate_id || item.mandate_state || item.delivery_target || item.origin !== 'local'
    || item.delivery !== 'local:' + item.parent_session_id) return null;
  if (isProjectMeetingWork(item.id)) return projectMeetingReceiptCheck(repos, item);
  const desktop = desktopReceiptCheck(item);
  if (desktop !== undefined) return desktop;
  if (item.role === 'skill' && item.execution_mode === 'skill' && item.active_skill_run_id) return planScope(repos, item, registry);
  return null;
}

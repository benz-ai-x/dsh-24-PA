import type { DesktopItem, DesktopScope } from './desktop-journal.js';
import type { HealthRepo } from './repo/health.js';
import { hash } from './util.js';

type Kind = 'minutes' | 'docs' | 'voice';
type Scope = Pick<DesktopScope, 'owner' | 'sessionId' | 'workspaceId'>;
type Proof = { state: string; checkedAt: string };
type GoalProofs = Record<string, Partial<Record<Kind, Proof>>>;

// A credential, the selected document, its contents and the audio never
// enter these receipts. They attest only to the actual, scoped operation.
function proofKey(scope: Scope, sourceId: string, kind: Kind) {
  return 'goal:' + hash(JSON.stringify([scope.workspaceId, scope.owner, scope.sessionId, sourceId, kind]));
}

export function goalStep(items: DesktopItem[], sourceId: unknown, kind: Kind) {
  if (typeof sourceId !== 'string' || !items.some(item => item.kind === 'goal' && item.title === kind
      && !item.paused && item.sourceId === sourceId)) throw new Error('请回到原交办，核对本次选定的步骤。');
  return sourceId;
}

export function saveGoalProof(repo: HealthRepo, scope: Scope, sourceId: string, kind: Kind, version: string, proof: Proof) {
  return repo.saveMonitor(proofKey(scope, sourceId, kind), { version, state: proof.state, checkedAt: proof.checkedAt });
}

export async function goalProofs(repo: HealthRepo, scope: Scope, items: DesktopItem[], versions: { sample: string; voice: string }) {
  const result: GoalProofs = {};
  for (const item of items) {
    const { title: kind, sourceId } = item;
    if (item.kind !== 'goal' || !sourceId || (kind !== 'minutes' && kind !== 'docs' && kind !== 'voice')) continue;
    const proof = await repo.monitor(proofKey(scope, sourceId, kind));
    if (!proof || proof.version !== (kind === 'voice' ? versions.voice : versions.sample)
      || typeof proof.state !== 'string' || !Number.isFinite(Date.parse(proof.checkedAt))) continue;
    (result[sourceId] ??= {})[kind] = { state: proof.state, checkedAt: proof.checkedAt };
  }
  return result;
}

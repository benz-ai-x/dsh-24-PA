/** A reference locates a record. It never conveys permission to read or change it. */
export const objectKinds = [
  'workspace', 'owner', 'entry', 'identity', 'source', 'focus', 'plan', 'acceptedPlan', 'planItem', 'review',
  'todo', 'calendar', 'noteVersion', 'reviewDecision', 'candidateAction', 'actionAuthorization', 'memory',
  'taskPlan', 'occurrence', 'trigger', 'decision', 'mandate', 'work', 'skill', 'skillVersion', 'workerRun', 'skillRun', 'operation', 'delivery',
] as const;
export type ObjectKind = typeof objectKinds[number];
export interface ObjectRef {
  workspaceId: string;
  kind: ObjectKind;
  id: string;
  version?: string | number;
  itemId?: string;
  noteId?: string;
  versionId?: string;
  platform?: string;
  identityKey?: string;
  containerId?: string;
}
export interface EvidenceRef {
  source: ObjectRef;
  fact: string;
  observedAt: string | null;
  value?: Record<string, unknown>;
}
export interface ObjectRelation {
  purpose: string;
  target: ObjectRef;
  evidence: EvidenceRef[];
}
export interface ObjectView {
  ref: ObjectRef;
  facts: Record<string, unknown>;
  relations: ObjectRelation[];
  evidence: EvidenceRef[];
  missing: string[];
}

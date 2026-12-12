import type { PaDb } from './db.js';
import type { Repos, WorkItemRow } from './repo.js';
import type { LegacyEvidence } from './legacy-work-evidence.js';
import type { ObjectKind, ObjectRef, ObjectView } from './ontology-types.js';
import type { SourceRegistry } from './source-registry.js';

export interface LedgerContext {
  db: PaDb;
  repos: Repos;
  owner: string;
  registry: SourceRegistry;
  legacy(item: WorkItemRow): Promise<LegacyEvidence>;
}

export function required<T>(row: T | null | undefined): T {
  if (!row) throw new Error('当前工作区无权读取或找不到指定对象、位置或版本。');
  return row;
}

export function projection(input: ObjectRef) {
  const ref = { ...input }, view: ObjectView = { ref, facts: {}, relations: [], evidence: [], missing: [] };
  function record(facts: ObjectView['facts'], at: Date | null, version?: ObjectRef['version']) {
    if (ref.version !== undefined && version !== ref.version) throw new Error('指定版本与保存的版本不符。');
    if (version !== undefined) ref.version = version;
    view.facts = facts;
    view.evidence.push({ source: ref, fact: 'recorded', observedAt: at?.toISOString() ?? null });
  }
  function link(purpose: string, kind: ObjectKind, id: string | null | undefined, at: Date | null, version?: ObjectRef['version']) {
    if (!id) return;
    const target: ObjectRef = { workspaceId: ref.workspaceId, kind, id, ...(version === undefined ? {} : { version }) };
    view.relations.push({ purpose, target, evidence: [{ source: ref, fact: purpose, observedAt: at?.toISOString() ?? null }] });
  }
  return { ref, view, record, link };
}

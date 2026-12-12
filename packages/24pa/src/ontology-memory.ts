import type { MemoryStore } from './memory.js';
import type { ObjectRef, ObjectView } from './ontology-types.js';

/** Only the current JSON revision is authoritative. Older revisions belong to
 * the maintenance view, where lifecycle and deletion rules are applied. */
export async function readMemoryObject(store: MemoryStore, ref: ObjectRef): Promise<ObjectView> {
  if (ref.kind !== 'memory') throw new Error('请指定结构化记忆。');
  const { revision, record } = await store.readBusinessRecord(ref.id).catch(() => {
    // Native file and JSON errors may contain paths or fragments of memory.
    throw new Error('无法读取当前记忆 JSON，请在记忆管理中核对文件和版本。');
  });
  if (ref.version !== undefined && ref.version !== revision) throw new Error('记忆文件版本不匹配，请重新查询。');
  if (!record) throw new Error('这条记忆不存在或不在当前业务可见范围。');

  const source: ObjectRef = { workspaceId: ref.workspaceId, kind: 'memory', id: ref.id, version: revision };
  const { category, useAs, confirmation, conflict, sourceState, proof } = record;
  const view: ObjectView = {
    ref: source, facts: { category, useAs, confirmation, conflict, sourceState }, relations: [], missing: [],
    evidence: [{ source, fact: 'memoryRecord', observedAt: record.updatedAt }],
  };
  if (proof) {
    view.evidence.push({ source, fact: 'memoryConfirmation', observedAt: proof.at,
      value: { kind: proof.kind, statementHash: proof.statementHash, instructionHash: proof.instructionHash } });
  } else {
    view.missing.push('缺少主人对本条陈述的有效确认依据，仅供参考。');
  }
  return view;
}

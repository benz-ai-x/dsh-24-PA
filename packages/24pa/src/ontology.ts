import { actions, contracts, fields, objectRef, panelSourceActions } from './ontology-actions.js';
import { objectKinds, type ObjectRef, type ObjectView } from './ontology-types.js';
import { readMemoryObject } from './ontology-memory.js';
import { readNoteObject } from './ontology-notes.js';
import { assertPlanningAccess, readPlanningObject } from './ontology-planning.js';
import { readLedgerObject } from './ontology-records.js';
import type { CandidateSources } from './candidate-target.js';
import type { MemoryStore } from './memory.js';
import type { LedgerContext } from './ontology-projection.js';
import type { SourcePanelReads, SourcePanelVerification } from './source-panel.js';

export { actOnObject, checkLedger, fields, objectRef } from './ontology-actions.js';

export function ontologyCatalog(workspaceId: string) {
  return { workspaceId, objects: objectKinds.map(kind => ({
    kind, workspaceId, visibility: '当前绑定的本地管理端', ...contracts[kind],
  })), actions: Object.entries(actions).map(([name, rule]) => ({ name, ...rule })) };
}

export async function readObject(workspaceId: string, input: unknown, resolve: (ref: ObjectRef) => Promise<ObjectView>) {
  const ref = objectRef(workspaceId, input);
  const view = await resolve({ ...ref });
  if (Object.keys(ref).some(key => view.ref[key as keyof ObjectRef] !== ref[key as keyof ObjectRef])
    || view.evidence.some(row => row.source.workspaceId !== workspaceId)
    || view.relations.some(row => row.target.workspaceId !== workspaceId || row.evidence.some(e => e.source.workspaceId !== workspaceId)))
    throw new Error('核对到的对象、版本或证据不符。');
  return view;
}

interface WorkspaceObjectContext extends LedgerContext {
  workspaceId: string;
  memory(): MemoryStore;
  checkMaterial(noteId: string): Promise<unknown>;
  candidates(): CandidateSources;
}

/** One read path for desktop objects and evidence from a verified workspace. */
export function readWorkspaceObject(context: WorkspaceObjectContext, input: unknown): Promise<ObjectView> {
  const { repos, registry, owner, workspaceId } = context;
  return readObject(workspaceId, input, async ref => {
    if (['focus', 'plan', 'acceptedPlan', 'planItem', 'review'].includes(ref.kind)) {
      const view = await readPlanningObject(repos, ref);
      await assertPlanningAccess(repos, view, registry);
      return view;
    }
    if (['noteVersion', 'reviewDecision', 'candidateAction', 'actionAuthorization'].includes(ref.kind)) {
      const version = await repos.notes.getVersion(ref.kind === 'noteVersion' ? ref.id : String(ref.versionId ?? ''));
      if (version) await context.checkMaterial(version.note_id);
      return readNoteObject(repos, owner, ref, context.candidates());
    }
    return ref.kind === 'memory' ? readMemoryObject(context.memory(), ref) : readLedgerObject(context, ref);
  });
}


/** The historical ontology action names share each owning source entry. */
export function panelSourceOperation(input: Record<string, unknown>, binding: string | null,
  read: Pick<SourcePanelReads, 'calendar' | 'todos'>, verify: Pick<SourcePanelVerification, 'calendar' | 'todos'>): Promise<unknown> | undefined {
  if (input.type !== 'ontology.act' || typeof input.action !== 'string' || !Object.hasOwn(panelSourceActions, input.action)) return;
  if (!fields(input.params)) throw new Error('请指定核对范围。');
  const payload = { ...input.params, workspaceBinding: binding }, request = { ref: input.ref };
  switch (input.action) {
    case 'calendar_history': return read.calendar(payload, request);
    case 'todo_history': return read.todos(payload, request);
    case 'calendar_verify': return verify.calendar(payload, request);
    case 'todo_verify': return verify.todos(payload, request);
  }
}

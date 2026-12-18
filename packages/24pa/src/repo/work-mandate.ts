import type { TodoInstruction } from '../todo-instruction.js';
import type { TodoReference } from '../todo-reference.js';
import type { CalendarInstruction } from '../calendar-instruction.js';
import type { CalendarReference } from '../calendar-reference.js';
import type { ObjectRef } from '../ontology-types.js';
import type { PlanRead } from '../plan-calendar-read.js';
import type { PaDb, PaQueryer } from '../db.js';
import type { OwnerIntentRef } from '../work-authorization.js';
import type { TriggerEventRow } from './trigger-event.js';
import type { SourceDomain } from '../source-config.js';
import type { SourceCapability } from '../source-registry.js';

// Historic and current dedicated plan checks start with this instruction.
// It can restrict a read even when the original grant has been lost.
export const PLAN_CHECK_PREFIX = '本项只能调用 pa24_work 的 accepted_item_evidence';

// Match the dedicated grant, not the action list of a full calendar role.
// The completion instruction also identifies old checks whose mandate was lost.
// Apply the same rule to the search predicate *before* counting and paginating.
export function planRead(workId: 'r.id' | 'r.work_item_id') {
  return `exists (select 1 from pa24.work_item checked left join pa24.work_mandate m on m.work_item_id = checked.id
    where checked.id = ${workId} and checked.role = 'calendar' and checked.origin = 'feishu'
      and (instr(checked.completion_criteria, '${PLAN_CHECK_PREFIX}') = 1
        or (m.snapshot->>'access' = 'item' and exists (select 1 from json_each(m.snapshot, '$.capabilities') cap
          where cap.value->>'name' = 'accepted_item_evidence'))))`;
}

/** A Skill pinned to one version. */
export interface SkillRef { id: string; versionId: string; packageHash: string }

/** A registered source a grant is limited to, with what the action does there. The evidence-bound target is
 * fixed when the action runs, as every business action's is; this is what the acceptance fixed it to. */
export interface GrantTarget {
  domain: SourceDomain;
  sourceId: string;
  capability: SourceCapability;
  /** Absent only on historical grants, whose source identity can no longer be established. */
  scopeHash?: string;
  registrationRevision?: number;
  /** Identity proved by the registry when one was already available at acceptance. */
  identityKey?: string;
}

/** What the dispatch code fixed as granted. The check before a business request reads it; nothing widens it later. */
export interface CapabilityGrant {
  kind: 'pa24' | 'mcp' | 'native';
  name: string;
  effect: 'read' | 'write';
  /** Where the grant may act. Absent: wherever the action's own checks allow. */
  targets?: GrantTarget[];
  /** New question scopes are fixed at acceptance. Never call the model to replay a grant. */
  planScope?: PlanRead;
  /** The precise accepted revision and item, for a scoped read of its evidence only. */
  planItem?: ObjectRef;
  /** One acceptance in its original order. A null target list permanently withholds that item. */
  planItems?: { ref: ObjectRef; targets: GrantTarget[] | null }[];
  /** The owner's own words, in their message, that a write rests on. */
  basis?: OwnerIntentRef;
  exactAction?: boolean;
  instruction?: CalendarInstruction;
  reference?: CalendarReference;
  todoInstruction?: TodoInstruction;
  todoReference?: TodoReference;
  [key: string]: unknown;
}

/** Where results go: the entry and receiving identity fixed when the event arrived. */
export interface DeliveryGrant { target: unknown; identityKey: string; generation?: string }

/** The immutable authorization snapshot of one accepted work item: whose words it rests on, who executes
 * under which version, what may be touched, what counts as done and where results go. */
export interface WorkMandate {
  id: string;
  workItemId: string;
  decisionId: string;
  policyVersion: string;
  strength: 'explicit';
  source: { kind: TriggerEventRow['source']; identityKey: string; generation?: string; sessionId: string };
  ownerEvidence: { triggerIds: string[]; ownerIntentRef: OwnerIntentRef; instructionDigest: string; confirmedAt: string };
  execution:
    | { kind: 'skill'; skill: SkillRef & { parameters: Record<string, unknown> }; completionCriteria: string }
    | { kind: 'role'; role: string; personaHash: string; tools: string[]; skill: SkillRef | null; completionCriteria: string };
  capabilities: CapabilityGrant[];
  /** How the capabilities were fixed: `item` — to this one item, by what the owner's words asked (#350).
   * Absent for capabilities as the role definition or the Skill declares them. */
  access?: 'item';
  delivery: DeliveryGrant;
  createdAt: string;
}

export interface WorkMandateRow {
  id: string;
  work_item_id: string;
  decision_id: string;
  policy_version: string;
  snapshot: WorkMandate;
  created_at: Date;
}

export class WorkMandateRepo {
  constructor(private readonly db: PaDb) {}
  async get(id: string, tx: PaQueryer = this.db): Promise<WorkMandateRow | null> {
    return (await tx.query<WorkMandateRow>('select * from pa24.work_mandate where id = $1', [id])).rows[0] ?? null;
  }
  async forWork(workItemId: string, tx: PaQueryer = this.db): Promise<WorkMandateRow | null> {
    return (await tx.query<WorkMandateRow>('select * from pa24.work_mandate where work_item_id = $1', [workItemId])).rows[0] ?? null;
  }
  /** The only write: a mandate is recorded once with the acceptance and never updated. */
  async record(mandate: WorkMandate, tx: PaQueryer): Promise<WorkMandateRow> {
    return (await tx.query<WorkMandateRow>(`insert into pa24.work_mandate (id, work_item_id, decision_id, policy_version, snapshot)
      values ($1,$2,$3,$4,$5) returning *`,
    [mandate.id, mandate.workItemId, mandate.decisionId, mandate.policyVersion, JSON.stringify(mandate)])).rows[0]!;
  }
}

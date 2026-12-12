import type { WorkOwnerInput } from './work-owner-input.js';

export interface WorkFocus { id: string; title: string; outcome: string; until: string | null }
export interface FocusSet { items: WorkFocus[]; confirmation: string; confirmationSource?: WorkOwnerInput }
// These values are captured from the source by the service, never from a tool argument.
export interface PlatformObservation {
  sourceId: string; registrationRevision: number; scopeHash: string; identityKey: string;
  platform: string; nativeId: string; observedAt: string;
}
export type PlanningObservation =
  | (PlatformObservation & { kind: 'calendar'; calendarId?: string; eventId: string; start: string; end: string; operationId?: string; acceptedAt?: string | null })
  | (PlatformObservation & { kind: 'todo'; status: string })
  | { kind: 'work'; observedAt: string; status: string; acceptanceStatus: string; acceptanceRequired: boolean; revision?: number; completionCriteria?: string | null };
export interface PlanningReference {
  kind: 'todo' | 'work' | 'calendar'; id: string;
  /** Absent on earlier records. An unidentified relationship never proves an outcome. */
  purpose?: 'schedules' | 'fulfills' | 'context';
  operationId?: string;
  observation?: PlanningObservation;
}
export interface WorkPlanItem {
  id: string; title: string; outcome: string; reason: string; nextAction: string;
  focusId: string | null; references: PlanningReference[]; estimateMinutes: number | null;
  start: string | null; end: string | null;
}
export interface PlanningWindow { start: string; end: string }
export interface PlanningEvidence {
  observedAt: string; missing: string[]; focusRevision: number;
  capacityMinutes: number | null; capacityBasis: string; estimateMinutes: number; unknownEstimates: number;
}
export interface AcceptedWorkPlan {
  revision: number; confirmedAt: string; confirmation: string; items: WorkPlanItem[];
  confirmationSource?: WorkOwnerInput; resolvedDecisions?: string[];
  evidence: PlanningEvidence;
}
export interface DailyWorkPlan {
  date: string; timeZone: string; items: WorkPlanItem[]; decisions: string[];
  workWindows: PlanningWindow[]; evidence: PlanningEvidence; accepted: AcceptedWorkPlan | null;
}
export type ReviewStatus = 'completed' | 'progress' | 'blocked' | 'changed' | 'unknown';
export interface ReviewResult {
  itemId: string; status: ReviewStatus; detail: string; evidence: 'platform' | 'owner' | 'unknown';
  confirmationSource?: WorkOwnerInput; confirmationMessageId?: string; outcomeEvidence?: PlanningReference[];
}
export interface DailyWorkReview {
  date: string; timeZone: string; acceptedRevision: number; results: ReviewResult[];
  adjustments: string[]; question: string | null; questionRepeated: boolean; observedAt: string; missing: string[];
}
export type PlanningContent = FocusSet | DailyWorkPlan | DailyWorkReview;

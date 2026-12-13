// Split from repo.ts (round-3 review): the Repos facade — the unchanged
// seam every caller already uses (repo.ts is now a barrel re-exporting this).
import { ModelBudgetRepo } from './model-budget.js';
import type { SourceRegistry } from '../source-registry.js';
import { WorkPlanningRepo } from './work-planning.js';
import { WeixinRepo } from './weixin.js';
import type { PaDb } from '../db.js';
import { BackupRepo } from './backup.js';
import { CalendarEventRow, CalendarRepo, CalendarSyncRow } from './calendar.js';
import { DigestOccurrenceRow, DigestPlanRow, DigestRepo, MinutesRepo, MinutesRow } from './digest.js';
import { InboxRepo, InboxRow, InboxStatus, NewInbox } from './inbox.js';
import { MaintenanceRepo } from './maintenance.js';
import { HealthRepo } from './health.js';
import { MemoRepo, MemoRow } from './memo.js';
import { NotePageRow, NoteRepo, NoteRow, NoteStatus, NoteVersionRow, NoteVersionStatus, ReviewDecisionRow, ReviewReminderRepo, ReviewReminderRow, ReviewTokenRow } from './notes.js';
import { NewOutbox, OutboxRepo, OutboxRow, OutboxStatus } from './outbox.js';
import { OutreachRepo, OutreachRow, TaskTemplateInstanceRow, TaskTemplateRepo, TaskTemplateRow, WaitingItemRow, WaitingRepo } from './outreach.js';
import { ReminderOccurrenceRow, ReminderRepo, ReminderRuleRow } from './reminder.js';
import { MessageRouteRepo, MessageRouteRow } from './route.js';
import { BindingRepo, BindingRow, WorkspaceStateRepo, WorkspaceStateRow } from './state.js';
import { SkillRepo } from './skill.js';
import { SkillRunRepo } from './skill-run.js';
import { RunControlRepo } from './run-control.js';
import { TaskPlanRepo } from './task-plan.js';
import { PlanTriggerRepo } from './plan-trigger.js';
import { PlanResultRepo } from './plan-result.js';
import { WorkControlRepo } from './work-control.js';
import { WorkerRunRepo } from './worker-run.js';
import { RunHistoryRepo } from './run-history.js';
import { RunDiagnosticRepo } from './run-diagnostic.js';
import { SourceRepo } from './source.js';
import { SourceProjectionRepo } from './source-projection.js';
import { DataChannel, ProjectRepo, ProjectRow, TaskRepo, TaskRow } from './task.js';
import { ProjectDiscussionRepo } from './project-discussion.js';
import { ProjectMeetingRepo } from './project-meeting.js';
import { ActionOperationRepo, ActionOperationRow, OperationStatus, WorkItemRepo, WorkItemRow, WorkItemStatus } from './work.js';
import { TriggerEventRepo } from './trigger-event.js';
import { RoutingEvalRepo, RoutingItemRepo } from './routing-eval.js';
import { RoutingDecisionRepo } from './routing-decision.js';
import { RoutingReceiptRepo } from './routing-receipt.js';
import { WorkMandateRepo } from './work-mandate.js';
import { TriggerDispositionRepo } from './trigger-disposition.js';
import { ActionRefusalRepo } from './action-refusal.js';
import { WorkInputRepo } from './work-input.js';
import { RunLaunchRepo } from './run-launch.js';

export interface Repos {
  weixin: WeixinRepo;
  workPlanning: WorkPlanningRepo;
  backups: BackupRepo;
  modelBudget: ModelBudgetRepo;
  inbox: InboxRepo;
  workItems: WorkItemRepo;
  operations: ActionOperationRepo;
  outbox: OutboxRepo;
  bindings: BindingRepo;
  workspaceState: WorkspaceStateRepo;
  memos: MemoRepo;
  messageRoutes: MessageRouteRepo;
  tasks: TaskRepo;
  projects: ProjectRepo;
  projectDiscussions: ProjectDiscussionRepo;
  projectMeetings: ProjectMeetingRepo;
  calendar: CalendarRepo;
  reminders: ReminderRepo;
  notes: NoteRepo;
  reviewReminders: ReviewReminderRepo;
  outreach: OutreachRepo;
  taskTemplates: TaskTemplateRepo;
  waiting: WaitingRepo;
  digests: DigestRepo;
  minutes: MinutesRepo;
  maintenance: MaintenanceRepo;
  health: HealthRepo;
  skills: SkillRepo;
  skillRuns: SkillRunRepo;
  runControls: RunControlRepo;
  taskPlans: TaskPlanRepo;
  planTriggers: PlanTriggerRepo;
  planResults: PlanResultRepo;
  runHistory: RunHistoryRepo;
  workerRuns: WorkerRunRepo;
  workControls: WorkControlRepo;
  runDiagnostics: RunDiagnosticRepo;
  sources: SourceRepo;
  sourceProjection: SourceProjectionRepo;
  triggerEvents: TriggerEventRepo;
  routingEvals: RoutingEvalRepo;
  routingItems: RoutingItemRepo;
  routingDecisions: RoutingDecisionRepo;
  routingReceipts: RoutingReceiptRepo;
  workMandates: WorkMandateRepo;
  triggerDispositions: TriggerDispositionRepo;
  /** The business actions work items were refused, each with its reason (#350). */
  actionRefusals: ActionRefusalRepo;
  workInputs: WorkInputRepo;
  runLaunches: RunLaunchRepo;
}

export function createRepos(db: PaDb, registry?: SourceRegistry): Repos {
  return {
    weixin: new WeixinRepo(db),
    workPlanning: new WorkPlanningRepo(db, registry),
    backups: new BackupRepo(db),
    modelBudget: new ModelBudgetRepo(db),
    inbox: new InboxRepo(db),
    workItems: new WorkItemRepo(db),
    operations: new ActionOperationRepo(db),
    outbox: new OutboxRepo(db),
    bindings: new BindingRepo(db),
    workspaceState: new WorkspaceStateRepo(db),
    memos: new MemoRepo(db),
    messageRoutes: new MessageRouteRepo(db),
    tasks: new TaskRepo(db),
    projects: new ProjectRepo(db),
    projectDiscussions: new ProjectDiscussionRepo(db),
    projectMeetings: new ProjectMeetingRepo(db),
    calendar: new CalendarRepo(db),
    reminders: new ReminderRepo(db),
    notes: new NoteRepo(db),
    reviewReminders: new ReviewReminderRepo(db),
    outreach: new OutreachRepo(db),
    taskTemplates: new TaskTemplateRepo(db),
    waiting: new WaitingRepo(db),
    digests: new DigestRepo(db),
    minutes: new MinutesRepo(db),
    maintenance: new MaintenanceRepo(db),
    health: new HealthRepo(db),
    skills: new SkillRepo(db),
    skillRuns: new SkillRunRepo(db),
    runControls: new RunControlRepo(db),
    taskPlans: new TaskPlanRepo(db),
    planTriggers: new PlanTriggerRepo(db),
    planResults: new PlanResultRepo(db),
    runHistory: new RunHistoryRepo(db),
    workerRuns: new WorkerRunRepo(db),
    workControls: new WorkControlRepo(db),
    runDiagnostics: new RunDiagnosticRepo(db),
    sources: new SourceRepo(db),
    sourceProjection: new SourceProjectionRepo(db),
    triggerEvents: new TriggerEventRepo(db),
    routingEvals: new RoutingEvalRepo(db),
    routingItems: new RoutingItemRepo(db),
    routingDecisions: new RoutingDecisionRepo(db),
    routingReceipts: new RoutingReceiptRepo(db),
    workMandates: new WorkMandateRepo(db),
    triggerDispositions: new TriggerDispositionRepo(db),
    actionRefusals: new ActionRefusalRepo(db),
    workInputs: new WorkInputRepo(db),
    runLaunches: new RunLaunchRepo(db),
  };
}
export * from './calendar.js';
export * from './digest.js';
export * from './inbox.js';
export * from './maintenance.js';
export * from './health.js';
export * from './memo.js';
export * from './notes.js';
export * from './outbox.js';
export * from './outreach.js';
export * from './reminder.js';
export * from './route.js';
export * from './state.js';
export * from './task.js';
export * from './project-discussion.js';
export * from './project-meeting.js';
export * from './work.js';
export * from './skill.js';
export * from './skill-run.js';
export * from './task-plan.js';
export * from './source.js';
export * from './source-projection.js';
export * from './trigger-event.js';
export * from './routing-eval.js';
export * from './routing-decision.js';
export * from './routing-receipt.js';
export * from './work-mandate.js';
export * from './trigger-disposition.js';
export * from './work-input.js';
export * from './run-launch.js';
export * from './action-refusal.js';

export * from './backup.js';
export * from './weixin.js';

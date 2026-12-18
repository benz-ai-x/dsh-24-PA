import type { PaConfig } from './config.js';
import type { CliSource } from './cli-source.js';
import type { Repos } from './repo.js';
import type { ExternalOperations } from './external-operations.js';
import type { observeCalendar } from './calendar-observation.js';
import type { saveTaskObservation, taskPlanKey } from './task-lifecycle.js';

/** The CLI a channel module reaches its platform with: where the executable is, how long a call may take, and what supplies it. */
export interface ChannelCli {
  bin: string;
  timeoutMs: number;
  source: CliSource;
}

interface WorkspaceData {
  repos(): Repos;
  config(): PaConfig;
}

export type StagedWrites = Pick<ExternalOperations, 'stageWithId' | 'perform' | 'fail'>;

export interface SharedChannelDeps extends WorkspaceData {
  cli(): ChannelCli;
  observeCalendar: typeof observeCalendar;
  saveTaskObservation: typeof saveTaskObservation;
  taskPlanKey: typeof taskPlanKey;
  isCandidateOperation(id: string): boolean;
  external: StagedWrites & Pick<ExternalOperations, 'stage'>;
  gate<T>(key: string, work: () => Promise<T>): Promise<T>;
  notifySourceChanged(sourceType: 'task' | 'calendar', sourceId: string, currentFingerprint: string | null): Promise<void>;
}

export interface ChannelContextDeps extends WorkspaceData {
  accessSessionId(): string | null;
  workspace(): { statePath: string } | null;
  notifyOwner(dedupKey: string, body: string): Promise<void>;
}

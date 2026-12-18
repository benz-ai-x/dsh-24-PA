import type { SessionEvent } from './host.js';
import { hostContext } from './host-turn.js';
import type { WorkCompletion } from './work-completion.js';

/** Proved absence permits checking whether a new start is safe; unreadable history does not. */
export const neverRan = (evidence: WorkCompletion): boolean => evidence.kind === 'unproven' && evidence.absent === true;

/** What the plugin's own ledger says about one launch intent when a run is recovered. */
export interface LaunchIntent {
  /** RunAdmission persisted the submit claim before calling the host. */
  submitClaimed: boolean;
}

/** A cold read of the host's session store for the original child session. */
export interface HostSessionRead {
  found: boolean;
  /** Workspace, parent session and generation match the original run. */
  matchesRun: boolean;
  /** Native inputs that carry this run's execution marker. */
  executionInputs: string[];
}

export type LaunchDisposition = 'first-submit' | 'backfill' | 'verify';

export interface LaunchRecovery {
  disposition: LaunchDisposition;
  /** Backfill only: the single native input to record as the original receipt. */
  nativeMessageId?: string;
  /** Verify only: the records that are missing or conflicting. */
  gaps?: string[];
  /** The original records this decision read. */
  read: string[];
}

/** Decides what a recovered launch intent may do, from records the plugin itself can read. */
export function classifyLaunchRecovery(intent: LaunchIntent | { directSubmitted: true }, session: HostSessionRead): LaunchRecovery {
  const read = ['directSubmitted' in intent ? 'ledger.waitingLaunchId' : 'ledger.submitClaim'];
  const verify = (gaps: string[]): LaunchRecovery => ({ disposition: 'verify', gaps, read });
  if ('submitClaimed' in intent && !intent.submitClaimed) {
    read.push('host.executionInput');
    return session.executionInputs.length === 0 ? { disposition: 'first-submit', read } : verify(['ledger.submitClaim']);
  }
  read.push('host.session');
  if (!session.found) return verify(['host.session']);
  read.push('host.runIdentity');
  if (!session.matchesRun) return verify(['host.runIdentity']);
  read.push('host.executionInput');
  const [only, ...others] = session.executionInputs;
  if (others.length === 0 && only !== undefined) return { disposition: 'backfill', nativeMessageId: only, read };
  return verify([only === undefined ? 'host.executionInput' : 'host.executionInput.ambiguous']);
}

/** What the host writes into a session as it makes it for a subagent — the session itself, and the preset,
 *  descriptor, model and policies its creation gave it. They say what the session is, not what was done in it.
 *  As dsh-subagent 0.2.3-alpha.3 writes them, read in its source and as its store keeps a start lost at B2
 *  (docs/research/evidence/2026-12-10-dsh-session-resume-and-restart.jsonl). */
const SESSION_SETUP = new Set(['session', 'agent-preset/selected', 'subagent/descriptor', 'model/selection', 'sandbox/mode', 'approval/policy', 'permission/preset']);

/** Whether a run's session shows nothing of the run begun in it (#346). Only what the host wrote as it made the
 *  session, the turns opened in it, the queue its inputs sit in, and the inputs themselves are nothing done: the
 *  run's own — `ownInput` says which those are — and what the host itself puts before a turn. A session with
 *  anything else in it, a step, a model's words, a tool, or a turn brought to an end, may have done something:
 *  work is not started again from it. */
export function sessionUntouched(events: readonly SessionEvent[], ownInput: (message: { source?: { kind?: string } }) => boolean): boolean {
  return events.every(event => SESSION_SETUP.has(event.type) || event.type === 'turn/start' || event.type === 'agent/inbox/spliced'
    || (event.type === 'user/message' && (ownInput(event.data) || hostContext(event.data))));
}

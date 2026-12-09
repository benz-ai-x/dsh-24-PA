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
export function classifyLaunchRecovery(intent: LaunchIntent, session: HostSessionRead): LaunchRecovery {
  const read = ['ledger.submitClaim'];
  const verify = (gaps: string[]): LaunchRecovery => ({ disposition: 'verify', gaps, read });
  if (!intent.submitClaimed) {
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

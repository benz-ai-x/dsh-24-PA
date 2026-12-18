import { inspectRecovery as inspectBackup, previewRestore as previewBackup } from '../../lib/backup-restore.js';
import { backupRecoveryChecks } from '../../lib/backup-recovery-checks.js';

export { sessionReferences } from '../../lib/backup-restore.js';
export { backupRecoveryChecks };

export function previewRestore(context, backupDir) {
  return previewBackup(context, backupDir, backupRecoveryChecks);
}

export function inspectRecovery(context, backupDir, targetDir, mergeMemory, previewToken) {
  return inspectBackup(context, backupDir, targetDir, mergeMemory, backupRecoveryChecks, previewToken);
}

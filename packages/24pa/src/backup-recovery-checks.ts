import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RestoreChecks } from './backup-restore.js';
import { checkDesktopJournal } from './desktop-journal.js';
import { MemoryStore, emptyMemory, memoryHash, parseMemoryFile, planMemoryRestore, type MemoryFile } from './memory.js';
import { confirmedMeeting } from './project-meeting-worker.js';
import { checkMeetingHistory, type MeetingRow } from './repo/project-meeting.js';
import type { WorkItemRow } from './repo/work.js';
import { validateSkillPackage } from './skill-package.js';
import { hash } from './util.js';

async function memoryAt(workspace: string): Promise<{ file: MemoryFile; present: boolean; bytesHash: string }> {
  try { const raw = await readFile(join(workspace, '.24pa/memory.json')); return { file: parseMemoryFile(raw.toString()), present: true, bytesHash: hash(raw) }; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { file: emptyMemory(), present: false, bytesHash: 'absent' }; throw error; }
}

async function currentMemoryEvidence(workspace: string) {
  const memory = await memoryAt(workspace);
  const pending = await readFile(join(workspace, '.24pa/memory-audit-pending.json')).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (pending) throw new Error('当前记忆有待核对提交记录；请先完成记忆审计核对，再准备恢复。');
  if (memory.file.lastMutationId) {
    for (const name of await readdir(join(workspace, '.24pa/changesets')).catch(error => { if (error.code === 'ENOENT') return []; throw error; })) {
      if (!name.endsWith('.json')) continue;
      const cs = JSON.parse(await readFile(join(workspace, '.24pa/changesets', name), 'utf8'));
      if (cs.mutationId === memory.file.lastMutationId && cs.resultingHash !== memoryHash(memory.file)) throw new Error('当前记忆 JSON 与已记录修订不一致；先核对手工变化，不能用恢复覆盖。');
    }
  }
  return memory;
}

async function previewMemory(currentWorkspace: string, backupWorkspace: string) {
  const current = await currentMemoryEvidence(currentWorkspace), backup = await memoryAt(backupWorkspace);
  const plan = planMemoryRestore(current.file, backup.file);
  return { currentHash: current.bytesHash, backupMemoryHash: backup.bytesHash,
    currentRevision: plan.currentRevision, backupRevision: plan.backupRevision, added: plan.added,
    protectedIds: plan.protectedIds, conflicts: plan.conflicts, currentMemoryPresent: current.present };
}

const inspectMemory: RestoreChecks['inspectMemory'] = async ({ workspace, host, merge }) => {
  const store = new MemoryStore(workspace, host);
  const before = await memoryAt(workspace);
  const checked = await store.search({});
  if (checked.auditWarning) throw new Error(checked.auditWarning);
  const integrity = await store.verifyIntegrity();
  let evidence: Record<string, unknown> = { backupRevision: before.file.revision, records: before.file.records.length, tombstones: before.file.tombstones?.length ?? 0, integrity };
  if (merge) {
    const current = await currentMemoryEvidence(merge.currentWorkspace);
    await merge.recheckPreview();
    const plan = planMemoryRestore(current.file, before.file);
    await writeFile(join(workspace, '.24pa/memory.json'), JSON.stringify(plan.file, null, 2) + '\n', { mode: 0o600 });
    const cleaned = await store.search({});
    if (cleaned.auditWarning) throw new Error(cleaned.auditWarning);
    await store.verifyIntegrity();
    // Existing cleanup owns derived history. Reading every protected record
    // proves malformed history didn't silently bypass deletion protection.
    for (const row of plan.file.tombstones ?? []) await store.history(row.id);
    evidence = { ...evidence, currentRevision: plan.currentRevision, candidateRevision: plan.file.revision, added: plan.added, protectedIds: plan.protectedIds, conflicts: plan.conflicts, deletionEvidence: merge.deletionEvidence };
  }
  return evidence;
};

const ledgerErrors: RestoreChecks['ledgerErrors'] = records => {
  const errors: string[] = [], rows = (table: string) => records[table] ?? [];
  const owner = rows('ledger_owner')[0];
  const meetings = rows('project_meeting') as MeetingRow[];
  if (meetings.length) try {
    const work = new Map((rows('work_item') as WorkItemRow[]).map(row => [row.id, row]));
    for (const row of checkMeetingHistory(meetings)) {
      if (!owner?.owner_open_id || row.workspaceId !== owner.workspace_id || row.owner !== owner.owner_open_id) throw new Error();
      if (row.state !== 'confirmed') continue;
      const item = row.workId && work.get(row.workId);
      if (!item || item.origin !== 'local' || item.role !== 'calendar' || item.parent_session_id !== row.sessionId
        || !confirmedMeeting(item, row)) throw new Error();
    }
  } catch { errors.push('项目安排的归属、修订、日历依据或交办不符。'); }
  try { checkDesktopJournal(records); }
  catch { errors.push('桌面交办的归属、修订、撤销历史或受理记录不符。'); }
  return errors;
};

const skillErrors: RestoreChecks['skillErrors'] = records => {
  const failures: string[] = [];
  for (const row of records.skill_version ?? []) try { validateSkillPackage(row.package_data); } catch { failures.push(`Skill 版本包损坏：${row.id}`); }
  for (const row of records.skill_run ?? []) try { validateSkillPackage(row.snapshot.package); } catch { failures.push(`运行冻结 Skill 包损坏：${row.id}`); }
  return failures;
};

/** Apply each domain's existing checks to the isolated copy and its already-read ledger rows. */
export const backupRecoveryChecks: RestoreChecks = { previewMemory, inspectMemory, ledgerErrors, skillErrors };

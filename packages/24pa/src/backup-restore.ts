import { mkdir, readFile, writeFile, readdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { migrationsFor } from './db.js';
import type { DshContext } from './host.js';
import { WorkspaceBackup, safePath, safeRead, within, RESTORE_ISOLATION_FILE } from './backup.js';
import { sha256Hex } from './handwriting.js';
import { parseWorkspaceIdentity } from './ledger-identity.js';
import { MemoryStore, parseMemoryFile, emptyMemory, planMemoryRestore, memoryHash, canonical } from './memory.js';
import type { MemoryFile } from './memory.js';
import { validateSkillPackage } from './skill-package.js';
import { openBackupLedger } from './backup-ledger.js';
import { BackupInspectionRepo } from './repo/backup-inspection.js';
import { checkMeetingHistory, type MeetingRow } from './repo/project-meeting.js';
import { checkDesktopJournal } from './desktop-journal.js';
import { confirmedMeeting } from './project-meeting-worker.js';
import { inspectBackupSessions } from './backup-host.js';
import type { BackupSessionReference, BackupSessionsCheck } from './backup-host.js';
import { UNSETTLED_WORK_STATUSES, type WorkItemRow } from './repo/work.js';

/** `warning` marks a step that passed with something the owner should know (#336). */
export interface RecoveryStep { id: string; status: 'passed' | 'failed' | 'not_checked' | 'required'; message: string; evidence?: unknown; warning?: boolean }
export interface RestoreContext { workspace: string; workspaceId: string; ownerOpenId: string; binding: string; host: DshContext; sourceRoots: string[] }
const digest = (value: unknown) => sha256Hex(Buffer.from(canonical(value)));

async function memoryAt(workspace: string): Promise<{ file: MemoryFile; present: boolean; bytesHash: string }> {
  try { const raw = await readFile(join(workspace, '.24pa/memory.json')); return { file: parseMemoryFile(raw.toString()), present: true, bytesHash: sha256Hex(raw) }; }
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

export async function previewRestore(context: RestoreContext, backupDir: string) {
  const manifestBytes = await safeRead(backupDir, 'backup-manifest.json');
  const manifest = JSON.parse(manifestBytes.toString());
  const backupIdentity = parseWorkspaceIdentity((await safeRead(join(backupDir, 'workspace'), '.24pa/ledger-identity.json')).toString());
  if (backupIdentity !== context.workspaceId || manifest.ledgerWorkspaceId !== context.workspaceId) throw new Error('备份属于其他工作区，不能在当前工作区准备恢复。');
  const current = await currentMemoryEvidence(context.workspace);
  const backup = await memoryAt(join(backupDir, 'workspace'));
  const plan = planMemoryRestore(current.file, backup.file);
  const manifestHash = sha256Hex(manifestBytes);
  const evidence = { manifestHash, currentHash: current.bytesHash, backupMemoryHash: backup.bytesHash, workspaceId: context.workspaceId, binding: context.binding };
  return { backupDir, manifestHash, currentRevision: plan.currentRevision, backupRevision: plan.backupRevision,
    added: plan.added, protectedIds: plan.protectedIds, conflicts: plan.conflicts, currentMemoryPresent: current.present,
    previewToken: digest(evidence),
    message: '只在空的隔离目录生成候选副本；保留当前记忆和删除标记，不覆盖现场。旧运行、外部对象及投递仍须逐项核对，凭据另行恢复。',
    deletionEvidence: current.present ? '删除保护基于当前 JSON 与该备份已有的删除标记。' : '当前记忆文件缺失；只能保护该备份已有删除标记，无法推知备份后丢失的删除证据。' };
}

async function newTarget(context: RestoreContext, backupDir: string, target: string) {
  if (!isAbsolute(target)) throw new Error('恢复演练需要绝对 targetDir。');
  const parent = await realpath(dirname(target));
  const actual = join(parent, target.split(/[\\/]/).filter(Boolean).at(-1)!);
  for (const root of [backupDir, ...context.sourceRoots]) {
    const source = await realpath(root).catch(() => resolve(root));
    if (within(source, actual) || within(actual, source)) throw new Error('隔离恢复目录不能位于现场、备份源或备份产物内，也不能包含这些目录。');
  }
  // An existing directory is never overwritten, even when it appears empty.
  await mkdir(actual, { mode: 0o700 });
  return actual;
}

async function copyVerified(backupDir: string, target: string, manifest: any) {
  // Fence the target before any source bytes arrive, including legacy backups
  // and a failed copy. No partial workspace may become executable.
  await mkdir(join(target, 'workspace', '.24pa'), { recursive: true });
  await writeFile(join(target, 'workspace', RESTORE_ISOLATION_FILE), JSON.stringify({ version: 1, state: 'isolated', backupDir, createdAt: new Date().toISOString(), reason: '恢复演练副本；禁止业务执行。' }), { mode: 0o600, flag: 'wx' });
  for (const part of manifest.parts) {
    const bytes = await safeRead(backupDir, part.path);
    if (sha256Hex(bytes) !== part.sha256 || bytes.length !== part.bytes) throw new Error('预览后备份内容发生变化，请重新校验。');
    if (String(part.id).endsWith('-manifest')) {
      const id = String(part.id).replace(/-manifest$/, '');
      if (!['workspace', 'dsh-state', 'sessions', 'storages', 'attachments'].includes(id)) throw new Error('未知备份集合。');
      const listing = JSON.parse(bytes.toString());
      await mkdir(join(target, id), { recursive: true });
      for (const name of listing.directories) {
        await safePath(join(backupDir, id), name, true);
        await mkdir(join(target, id, name), { recursive: true });
      }
      for (const file of listing.files) {
        const data = await safeRead(join(backupDir, id), file.path);
        if (sha256Hex(data) !== file.sha256 || data.length !== file.bytes) throw new Error('复制期间备份文件发生变化，请重新校验。');
        if (id === 'workspace' && file.path === RESTORE_ISOLATION_FILE) continue;
        await mkdir(dirname(join(target, id, file.path)), { recursive: true });
        await writeFile(join(target, id, file.path), data, { mode: 0o600, flag: 'wx' });
      }
    } else {
      if (!['pa24.db', 'pa24.sql'].includes(part.path)) throw new Error('不支持的账本文件，需核对备份版本。');
      await writeFile(join(target, part.path), bytes, { mode: 0o600, flag: 'wx' });
    }
  }
  await writeFile(join(target, 'backup-manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
}

function closure(records: Record<string, Record<string, any>[]>) {
  const errors: string[] = [];
  const rows = (table: string) => records[table] ?? [];
  const relation = (from: string, column: string, to: string, key = 'id') => {
    const valid = new Set(rows(to).map(row => row[key]));
    for (const row of rows(from)) if (row[column] != null && row[column] !== '' && !valid.has(row[column])) errors.push(`${from}.${column} 引用缺失：${row.id ?? row[column]}`);
  };
  for (const table of ['note_page', 'note_version', 'review_decision', 'note_material', 'note_action_link']) relation(table, 'note_id', 'note');
  relation('review_decision', 'version_id', 'note_version');
  relation('note_action_link', 'version_id', 'note_version');
  relation('note_action_link', 'operation_id', 'action_operation');
  relation('project_discussion', 'project_id', 'project');
  // A deleted source is allowed to stay absent. An extant version cannot
  // silently acquire a discussion from a different note, owner or revision.
  const owner = rows('ledger_owner')[0];
  const versions = new Map(rows('note_version').map(row => [row.id, row]));
  const revisions = new Map<string, number>();
  for (const row of rows('project_discussion').sort((a, b) => a.revision - b.revision)) {
    const key = JSON.stringify([row.project_id, row.note_id]);
    const version = versions.get(row.version_id);
    if (!owner?.owner_open_id || row.workspace_id !== owner.workspace_id || row.owner_open_id !== owner.owner_open_id
      || row.revision !== (revisions.get(key) ?? 0) + 1
      || (version && (version.note_id !== row.note_id || version.fingerprint !== row.fingerprint))) {
      errors.push('项目讨论的工作区、主人、修订或资料版本不符。');
      break;
    }
    revisions.set(key, row.revision);
  }
  relation('project_meeting', 'project_id', 'project');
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
  relation('skill_version', 'skill_id', 'skill_entry');
  relation('skill_entry', 'draft_version', 'skill_version'); relation('skill_entry', 'active_version', 'skill_version');
  relation('skill_run', 'work_item_id', 'work_item'); relation('worker_run', 'work_item_id', 'work_item');
  for (const table of ['skill_run_session', 'skill_run_input', 'skill_run_call', 'skill_run_resume', 'skill_run_native', 'skill_run_review']) relation(table, 'run_id', 'skill_run');
  for (const table of ['worker_run_input', 'worker_run_call']) relation(table, 'run_id', 'worker_run');
  relation('work_change', 'work_item_id', 'work_item');
  relation('work_planning', 'work_item_id', 'work_item');
  relation('work_planning_revision', 'record_id', 'work_planning');
  for (const plan of rows('work_planning')) {
    const saved = rows('work_planning_revision').find(row => row.record_id === plan.id && row.revision === plan.revision);
    if (!saved || JSON.stringify(saved.record?.content) !== JSON.stringify(plan.content)) errors.push(`工作规划当前版本与修订记录不一致：${plan.id}`);
  }
  relation('work_item', 'parent_work_item_id', 'work_item');
  relation('work_item', 'active_skill_run_id', 'skill_run'); relation('work_item', 'active_worker_run_id', 'worker_run');
  for (const table of ['plan_trigger', 'task_plan_run_outcome', 'task_plan_notice', 'task_plan_delivery']) relation(table, 'run_id', 'skill_run');
  for (const table of ['plan_trigger', 'task_plan_block', 'task_plan_run_outcome', 'task_plan_notice', 'task_plan_migration', 'skill_run', 'skill_plan_block']) relation(table, 'plan_id', 'digest_plan');
  relation('task_plan_delivery', 'notice_id', 'task_plan_notice');
  for (const table of ['task_plan_delivery', 'task_plan_delivery_change']) relation(table, 'outbox_id', 'outbox');
  relation('task_plan_delivery', 'fallback_for_outbox_id', 'outbox');
  const runs = new Map([...rows('skill_run'), ...rows('worker_run')].map(row => [row.id, row]));
  relation('weixin_batch', 'generation', 'weixin_binding', 'generation');
  relation('inbox', 'binding_generation', 'weixin_binding', 'generation');
  relation('outbox', 'binding_generation', 'weixin_binding', 'generation');
  relation('remote_message_route', 'generation', 'weixin_binding', 'generation');
  relation('delivery_review', 'outbox_id', 'outbox');
  relation('weixin_input_review', 'event_id', 'inbox', 'event_id');
  const checkWechatTarget = (target: any, id: unknown) => {
    const binding = rows('weixin_binding').find(row => row.generation === target?.generation);
    if (!binding || target.accountId !== binding.account_id || target.ownerId !== binding.owner_id || target.sessionId !== binding.session_id) errors.push(`微信固定目标与绑定不符：${id}`);
  };
  const checkWechatAssociation = (association: any, generation: string, id: unknown) => {
    const input = rows('inbox').find(row => row.event_id === association?.inboxEventId);
    const work = rows('work_item').find(row => row.id === association?.workItemId);
    const planLinked = association?.planId || association?.skillRunId || association?.noticeId;
    if (planLinked) {
      const run = rows('skill_run').find(row => row.id === association.skillRunId);
      const notice = rows('task_plan_notice').find(row => row.id === association.noticeId);
      if (!run || !notice || !association.planId || run.plan_id !== association.planId || run.snapshot?.plan?.id !== association.planId
        || notice.plan_id !== association.planId || notice.run_id !== run.id || notice.destination?.channel !== 'weixin'
        || notice.destination.generation !== generation || !run.snapshot.plan.authorization?.delivery
        || digest(notice.destination) !== digest(run.snapshot.plan.authorization.delivery)) {
        errors.push(`微信计划／运行／通知关联不符：${id}`);
      } else checkWechatTarget(notice.destination, id);
    }
    if (!association || !association.inboxEventId && !association.workItemId && !planLinked ||
      association.inboxEventId && input?.binding_generation !== generation ||
      association.workItemId && work?.delivery_target?.generation !== generation ||
      association.workerRunId && runs.get(association.workerRunId)?.work_item_id !== association.workItemId) errors.push(`微信输入／工作关联不符：${id}`);
  };
  for (const row of rows('work_item').filter(row => row.origin === 'weixin')) checkWechatTarget(row.delivery_target, row.id);
  for (const row of rows('outbox').filter(row => row.channel === 'weixin')) {
    checkWechatTarget(row.delivery_target, row.id);
    if (row.binding_generation !== row.delivery_target?.generation || row.target !== row.delivery_target?.ownerId) errors.push(`微信出站归属不符：${row.id}`);
    checkWechatAssociation(row.association, row.binding_generation, row.id);
    if (row.association?.noticeId && !rows('task_plan_delivery').some(delivery => Number(delivery.outbox_id) === Number(row.id)
      && delivery.notice_id === row.association.noticeId && delivery.run_id === row.association.skillRunId && delivery.component === row.kind)) {
      errors.push(`微信计划投递关联缺失：${row.id}`);
    }
  }
  // #315: a Feishu row standing in for a WeChat result names the redirected WeChat row of its own notice and
  // run, and every redirected WeChat row has exactly that stand-in. Either way round, a gap is a broken backup.
  for (const row of rows('task_plan_delivery').filter(row => row.fallback_for_outbox_id != null)) {
    const original = rows('task_plan_delivery').find(item => Number(item.outbox_id) === Number(row.fallback_for_outbox_id));
    const originalOutbox = rows('outbox').find(item => Number(item.id) === Number(row.fallback_for_outbox_id));
    const standIn = rows('outbox').find(item => Number(item.id) === Number(row.outbox_id));
    // The starting segment says where the note goes: a whole number no higher than the stand-in's own segment.
    // Anything else, a missing value included, reads as none: only this package writes stand-ins, and it always
    // writes the number.
    const first = Number.isInteger(row.fallback_first_index) ? row.fallback_first_index : -1;
    if (!original || original.fallback_for_outbox_id != null || original.notice_id !== row.notice_id || original.run_id !== row.run_id
      || !originalOutbox || originalOutbox.channel !== 'weixin' || originalOutbox.status !== 'redirected' || !standIn || standIn.channel !== 'feishu'
      || first < 0 || first > Number(standIn?.segment_index ?? -1)) {
      errors.push(`微信结果回退关联不符：${row.outbox_id}`);
    }
  }
  for (const row of rows('outbox').filter(row => row.channel === 'weixin' && row.status === 'redirected')) {
    if (!rows('task_plan_delivery').some(item => Number(item.fallback_for_outbox_id) === Number(row.id))) errors.push(`微信结果回退记录缺失：${row.id}`);
  }
  for (const row of rows('remote_message_route')) {
    const binding = rows('weixin_binding').find(binding => binding.generation === row.generation);
    if (row.channel !== 'weixin' || binding?.account_id !== row.account_id) errors.push(`微信消息路由归属不符：${row.message_id}`);
    checkWechatAssociation(row.association, row.generation, row.message_id);
  }
  for (const table of ['skill_run_control', 'run_diagnostic', 'budget_request', 'budget_wait', 'budget_release']) for (const row of rows(table)) {
    const run = runs.get(row.run_id);
    if (!run) { errors.push(`${table}.run_id 引用缺失：${row.run_id}`); continue; }
    if (row.work_item_id && row.work_item_id !== run.work_item_id) errors.push(`${table} 交办归属不符：${row.run_id}`);
    if (row.session_id && row.session_id !== run.session_id && !rows('skill_run_session').some(session => session.run_id === run.id && session.session_id === row.session_id)) errors.push(`${table} 会话归属不符：${row.run_id}`);
  }
  for (const work of rows('work_item')) for (const id of [work.active_skill_run_id, work.active_worker_run_id].filter(Boolean)) {
    if (runs.get(id)?.work_item_id !== work.id) errors.push(`交办当前运行归属不符：${work.id}`);
  }
  for (const decision of rows('review_decision')) {
    const version = rows('note_version').find(row => row.id === decision.version_id);
    if (version && (version.note_id !== decision.note_id || version.fingerprint !== decision.fingerprint)) errors.push(`审核凭证与版本不一致：${decision.id}`);
  }
  for (const entry of rows('skill_entry')) for (const id of [entry.draft_version, entry.active_version].filter(Boolean)) {
    if (rows('skill_version').find(row => row.id === id)?.skill_id !== entry.id) errors.push(`Skill 当前/草稿版本归属错误：${entry.id}`);
  }
  for (const link of rows('note_action_link')) if (rows('note_version').find(row => row.id === link.version_id)?.note_id !== link.note_id) errors.push(`候选行动与待审版本归属不一致：${link.note_id}/${link.candidate_id}`);
  return errors;
}

/** A run in one of these states no longer needs its session to continue (#314). */
const FINISHED_RUNS = ['completed', 'failed', 'stopped', 'timed_out', 'rejected'];
const finished = (row: Record<string, any>) => FINISHED_RUNS.includes(row.status);
/** The sessions a restore still refers to, each marked whether only history refers to it (#314). */
export function sessionReferences(records: Record<string, Record<string, any>[]>, sourceRoot: string) {
  const refs = new Map<string, BackupSessionReference>();
  // A session is history only when every reference to it is history: a finished run, a retired binding or read
  // evidence (#314). Losing it loses what can be looked back on, not a way to continue. One reference that still
  // needs the session keeps it in use.
  const FINISHED = FINISHED_RUNS;
  const settled = (status: unknown) => !UNSETTLED_WORK_STATUSES.includes(status as any);
  const add = (id: unknown, parent?: string | null, history = false) => {
    if (typeof id !== 'string' || !id) return;
    const prior = refs.get(id);
    if (prior?.parent !== undefined && parent !== undefined && prior.parent !== parent) throw new Error(`会话父子记录冲突：${id}`);
    refs.set(id, { ...prior, id, ...(parent !== undefined ? { parent } : {}), cwd: sourceRoot, history: (prior?.history ?? true) && history });
  };
  const nativeSkill = (run: Record<string, any>) => run.mode !== 'template' && (
    ['running', 'waiting', 'needs_reconciliation'].includes(run.status)
    || (records.skill_run_input ?? []).some(row => row.run_id === run.id && row.accepted)
    || (records.skill_run_call ?? []).some(row => row.run_id === run.id)
    || (records.skill_run_native ?? []).some(row => row.run_id === run.id));
  for (const row of records.workspace_state ?? []) { add(row.local_session_id, null); add(row.feishu_session_id, null); }
  for (const row of records.weixin_binding ?? []) if (row.session_ready || row.state === 'active') add(row.session_id, null, row.state === 'retired');
  for (const row of records.work_item ?? []) {
    // A settled item refers to its parent as history only; an unsettled one still needs it.
    add(row.parent_session_id, undefined, settled(row.status));
    if (row.child_session_id && row.status !== 'queued' && !row.active_skill_run_id && !row.active_worker_run_id) add(row.child_session_id, row.parent_session_id, settled(row.status));
  }
  for (const run of records.skill_run ?? []) {
    add(run.source_session_id, undefined, FINISHED.includes(run.status));
    if (nativeSkill(run)) add(run.session_id, run.mode === 'business' ? run.source_session_id : null, FINISHED.includes(run.status));
  }
  for (const row of records.skill_run_session ?? []) {
    const run = records.skill_run?.find(run => run.id === row.run_id);
    if (run && run.mode !== 'template' && (row.session_id !== run.session_id || nativeSkill(run))) add(row.session_id, row.parent_session_id, FINISHED.includes(run.status));
  }
  for (const row of records.worker_run ?? []) if (row.status !== 'rejected') {
    const work = records.work_item?.find(item => item.id === row.work_item_id);
    if (row.snapshot?.executor === 'material-action') add(row.session_id, undefined, FINISHED.includes(row.status));
    else add(row.session_id, work?.parent_session_id, FINISHED.includes(row.status));
  }
  for (const row of records.material_read_evidence ?? []) add(row.session_id, undefined, true);
  for (const row of records.note_material ?? []) add(row.source?.sessionId, undefined, true);
  for (const row of records.project_discussion ?? []) add(row.session_id, null, true);
  // Only a current pending card needs its session for a future confirmation.
  // Admitted work already contributes its own unsettled session references.
  const latestMeeting = new Map<string, number>();
  for (const row of records.project_meeting ?? []) latestMeeting.set(row.meeting_id, Math.max(row.revision, latestMeeting.get(row.meeting_id) ?? 0));
  for (const row of records.project_meeting ?? []) add(row.session_id, null,
    row.state !== 'pending' || row.revision !== latestMeeting.get(row.meeting_id));
  const owner = records.ledger_owner?.[0]?.owner_open_id;
  for (const row of records.desktop_journal ?? []) add(row.session_id, null,
    !row.direction || (owner !== undefined && row.owner_open_id !== owner));
  for (const row of records.desktop_item ?? []) add(row.session_id, null,
    !!(row.plan_id || row.work_id) || (owner !== undefined && row.owner_open_id !== owner));
  return [...refs.values()];
}

/** The sessions step from what the cold read found. A session still in use that is gone fails the step; one only history refers to passes with a warning (#336, the owner's ruling of 2026-12-02): losing it loses what can be looked back on, not a way to continue. */
export function sessionsStep(checked: BackupSessionsCheck): RecoveryStep {
  const missing = checked.missing.inFlight + checked.missing.history;
  const summary = `必要会话缺失 ${missing} 个：在用 ${checked.missing.inFlight}、历史 ${checked.missing.history}`;
  if (checked.failures.length) return { id: 'sessions', status: 'failed', message: [missing ? summary : '', ...checked.failures].filter(Boolean).join('；'), evidence: checked };
  if (!missing) return { id: 'sessions', status: 'passed', message: '原生 Session 冷读、父子归属及必要附件检查通过。', evidence: checked };
  return { id: 'sessions', status: 'passed', warning: true, message: `原生 Session 冷读、父子归属及必要附件检查通过；${summary}：历史会话无法找回，不影响恢复，只影响回看。`, evidence: checked };
}

function reconciliation(records: Record<string, Record<string, any>[]>, storage: 'sqlite' | 'postgres') {
  const targetOf = (params: Record<string, any> | null) => {
    // The operator needs the original registration, not the owner's identity or request body.
    if (storage === 'sqlite' && params?.sourceTarget) {
      const { sourceId, platform, registrationRevision } = params.sourceTarget;
      if (typeof sourceId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(sourceId)
        || !['feishu', 'wecom'].includes(platform) || !Number.isSafeInteger(registrationRevision)) return null;
      return { sourceId, platform, registrationRevision };
    }
    return params?._sourceTarget ?? params?._channel ?? null;
  };
  const choose = (row: Record<string, any>, fields: string[]) => Object.fromEntries(fields.filter(key => row[key] !== undefined).map(key => [key, row[key]]));
  return {
    outbox: (records.outbox ?? []).filter(row => !['sent', 'cancelled', 'expired', 'redirected'].includes(row.status)).map(row => choose(row, ['id', 'dedup_key', 'channel', 'target', 'kind', 'status', 'message_id'])),
    operations: (records.action_operation ?? []).map(row => ({ ...choose(row, ['id', 'work_item_id', 'action', 'status']), target: targetOf(row.params), receiptRecorded: Boolean(row.receipt) })),
    runs: [...records.skill_run ?? [], ...records.worker_run ?? []].filter(row => !finished(row)).map(row => choose(row, ['id', 'work_item_id', 'session_id', 'status'])),
    controls: (records.skill_run_control ?? []).map(row => choose(row, ['run_id', 'revision', 'state'])),
    pendingCalls: [...records.skill_run_call ?? [], ...records.worker_run_call ?? []].filter(row => ['running', 'unknown'].includes(row.status)).map(row => choose(row, ['run_id', 'call_id', 'id', 'session_id', 'tool', 'status'])),
    native: (records.skill_run_native ?? []).map(row => choose(row, ['run_id', 'kind', 'owner_id', 'native_id', 'end_data', 'recovery_data'])),
    budget: { waiting: records.budget_wait ?? [], releases: (records.budget_release ?? []).map(row => choose(row, ['id', 'run_id', 'work_item_id', 'session_id', 'status', 'native_message_id'])) },
    health: { identities: records.health_identity ?? [], tests: (records.health_test ?? []).map(row => choose(row, ['id', 'status', 'plan', 'result', 'cleanup'])) },
    sources: records.source_registration ?? [],
    weixin: { bindings: (records.weixin_binding ?? []).map(row => choose(row, ['generation', 'account_id', 'owner_id', 'session_id', 'state', 'enabled'])),
      inputs: (records.inbox ?? []).filter(row => row.source === 'weixin' && ['received', 'processing', 'admitted'].includes(row.status)).map(row => choose(row, ['event_id', 'binding_generation', 'status', 'request_id', 'target_session', 'error'])),
      message: '微信凭据与回复上下文未恢复；隔离恢复不收信、不发消息，须重新扫码核对原身份。' },
    plans: (records.digest_plan ?? []).filter(row => !['deleted', 'disabled'].includes(row.status)).map(row => choose(row, ['id', 'kind', 'status', 'schedule_id', 'session_id', 'owner_enabled', 'recycled_at'])),
    triggers: (records.plan_trigger ?? []).filter(row => !['completed', 'skipped', 'cancelled'].includes(row.status)).map(row => choose(row, ['id', 'plan_id', 'run_id', 'status', 'occurrence'])),
    remoteObjects: [
      ...(records.task ?? []).map(row => ({ kind: 'todo', ...choose(row, ['id', 'task_guid', 'channel', 'summary', 'source_id']) })),
      ...(records.calendar_event ?? []).map(row => ({ kind: 'calendar', ...choose(row, ['id', 'event_id', 'calendar_id', 'channel', 'source_id']) })),
      ...(records.note_version ?? []).filter(row => row.doc_id).map(row => ({ kind: 'review-document', ...choose(row, ['id', 'note_id', 'doc_id', 'doc_url', 'fingerprint', 'verify_result', 'verified_at']) })),
    ],
  };
}

export async function inspectRecovery(context: RestoreContext, backupDir: string, targetDir: string, mergeMemory: boolean, previewToken?: string) {
  const steps: RecoveryStep[] = [];
  const manifestBytes = await safeRead(backupDir, 'backup-manifest.json');
  const manifestHash = sha256Hex(manifestBytes), manifest = JSON.parse(manifestBytes.toString());
  const fileCheck = await WorkspaceBackup.verify(backupDir);
  steps.push({ id: 'files', status: fileCheck.complete ? 'passed' : 'failed', message: fileCheck.message, evidence: { coverage: fileCheck.coverage, parts: fileCheck.parts } });
  if (!fileCheck.complete) return { backupDir, manifestHash, complete: false, steps, message: '备份校验未通过，尚未导入账本或准备恢复副本。' };
  let preview: Awaited<ReturnType<typeof previewRestore>> | undefined;
  if (mergeMemory) {
    preview = await previewRestore(context, backupDir);
    if (preview.previewToken !== previewToken) throw new Error('恢复预览已经变化或未明确确认；请重新执行 backup_preview。');
  }
  const target = await newTarget(context, backupDir, targetDir);
  await copyVerified(backupDir, target, manifest);
  steps.push({ id: 'isolation', status: 'passed', message: '副本已写入执行隔离标记；检查器不装载 Agent、调度、入站或出站消费者。', evidence: { target, consumersStarted: 0 } });
  const listing = JSON.parse((await safeRead(backupDir, 'workspace-manifest.json')).toString());
  const sourceRoot = listing.root as string;
  const fileAt = async (path: string, expected: string, bytes?: number) => {
    if (typeof path !== 'string' || !isAbsolute(sourceRoot)) throw new Error('缺少资料源路径映射');
    const rel = isAbsolute(path) ? relative(sourceRoot, path) : path;
    const data = await safeRead(join(target, 'workspace'), rel);
    if (sha256Hex(data) !== expected || (bytes !== undefined && bytes !== data.length)) throw new Error('资料字节/摘要不符');
  };
  let ledger: Awaited<ReturnType<typeof openBackupLedger>> | undefined;
  let snapshot: Awaited<ReturnType<BackupInspectionRepo['read']>> | undefined;
  try {
    ledger = await openBackupLedger(target, manifest.storage);
    const errors = await ledger.integrity();
    const inspection = new BackupInspectionRepo(ledger, ledger.kind);
    snapshot = await inspection.read();
    const versions = snapshot.records.schema_migrations?.map(row => Number(row.version)) ?? [];
    const schema = Math.max(0, ...versions);
    const migrations = migrationsFor(ledger.kind);
    const supported = Math.max(...migrations.map(row => row.version));
    if (!schema || schema > supported || schema !== manifest.schemaVersion || migrations.some(row => row.version <= schema && !versions.includes(row.version))) errors.push('账本实际 schema 与清单或当前插件不兼容');
    errors.push(...await inspection.schemaErrors(schema));
    const owners = snapshot.records.ledger_owner ?? [];
    if (owners.length !== 1 || Number(owners[0]?.id) !== 1 || owners[0]?.workspace_id !== context.workspaceId || owners[0]?.workspace_id !== manifest.ledgerWorkspaceId || owners[0]?.owner_open_id !== context.ownerOpenId) errors.push('账本实际归属与当前工作区/主人不符');
    const identity = parseWorkspaceIdentity((await safeRead(join(target, 'workspace'), '.24pa/ledger-identity.json')).toString());
    if (identity !== context.workspaceId) errors.push('副本工作区身份不符');
    errors.push(...closure(snapshot.records));
    steps.push({ id: 'ledger', status: errors.length ? 'failed' : 'passed', message: errors.length ? errors.join('；') : '实际账本已导入并读取，schema、主人、工作区与记录关联通过。', evidence: { schema, versions: ledger.versions, counts: snapshot.counts } });
    if (errors.length) snapshot = undefined; // Wrong-owner content must not leak into lists.
  } catch (error) { steps.push({ id: 'ledger', status: 'failed', message: (error as Error).message }); }
  finally { if (ledger) try { await ledger.close(); } catch { steps.push({ id: 'ledger-stop', status: 'failed', message: '隔离账本关闭未确认，请检查本次隔离进程，现场未切换。' }); } }
  if (snapshot) {
    const failures: string[] = [];
    let originals = 0, crops = 0;
    for (const page of snapshot.records.note_page ?? []) if (page.status === 'saved') try { await fileAt(page.storage_path, page.sha256, Number(page.byte_size)); originals++; } catch { failures.push(`原稿缺失或损坏：${page.id}`); }
    for (const version of snapshot.records.note_version ?? []) {
      if (version.doc_id && (!version.doc_snapshot || !version.normalized_text || !version.fingerprint)) failures.push(`审核快照缺失：${version.id}`);
      for (const crop of version.content?.crops ?? []) try { await fileAt(crop.path, crop.sha256); crops++; } catch { failures.push(`裁片缺失或损坏：${version.id}/${crop.id}`); }
    }
    steps.push({ id: 'materials', status: failures.length ? 'failed' : 'passed', message: failures.length ? failures.join('；') : '实际原稿、裁片和账本审核快照关联通过；未推断远端文档仍有效。', evidence: { originals, crops, versions: snapshot.records.note_version?.length ?? 0 } });
    const skillErrors: string[] = [];
    for (const row of snapshot.records.skill_version ?? []) try { validateSkillPackage(row.package_data); } catch { skillErrors.push(`Skill 版本包损坏：${row.id}`); }
    for (const row of snapshot.records.skill_run ?? []) try { validateSkillPackage(row.snapshot.package); } catch { skillErrors.push(`运行冻结 Skill 包损坏：${row.id}`); }
    steps.push({ id: 'skills', status: skillErrors.length ? 'failed' : 'passed', message: skillErrors.length ? skillErrors.join('；') : '个人 Skill 不可变版本、资源内容和运行包快照逐项核验通过。', evidence: { versions: snapshot.records.skill_version?.length ?? 0, runs: snapshot.records.skill_run?.length ?? 0 } });
    try {
      const sessionsListing = JSON.parse((await safeRead(backupDir, 'sessions-manifest.json')).toString());
      const checked = await inspectBackupSessions(context.host, target, sessionReferences(snapshot.records, sourceRoot), sessionsListing.files.map((row: any) => row.path));
      steps.push(sessionsStep(checked));
    } catch (error) { steps.push({ id: 'sessions', status: 'not_checked', message: (error as Error).message }); }
  }
  try {
    const workspace = join(target, 'workspace');
    const store = new MemoryStore(workspace, context.host);
    const before = await memoryAt(workspace);
    const checked = await store.search({});
    if (checked.auditWarning) throw new Error(checked.auditWarning);
    const integrity = await store.verifyIntegrity();
    let evidence: Record<string, unknown> = { backupRevision: before.file.revision, records: before.file.records.length, tombstones: before.file.tombstones?.length ?? 0, integrity };
    if (mergeMemory) {
      const current = await currentMemoryEvidence(context.workspace);
      const currentPreview = await previewRestore(context, backupDir);
      if (currentPreview.previewToken !== preview!.previewToken) throw new Error('复制期间当前记忆或备份已变化；副本保持隔离，请重新预览。');
      const plan = planMemoryRestore(current.file, before.file);
      await writeFile(join(workspace, '.24pa/memory.json'), JSON.stringify(plan.file, null, 2) + '\n', { mode: 0o600 });
      const cleaned = await store.search({});
      if (cleaned.auditWarning) throw new Error(cleaned.auditWarning);
      await store.verifyIntegrity();
      // Existing cleanup owns derived history. Reading every protected record
      // proves malformed history didn't silently bypass deletion protection.
      for (const row of plan.file.tombstones ?? []) await store.history(row.id);
      evidence = { ...evidence, currentRevision: plan.currentRevision, candidateRevision: plan.file.revision, added: plan.added, protectedIds: plan.protectedIds, conflicts: plan.conflicts, deletionEvidence: preview!.deletionEvidence };
    }
    steps.push({ id: 'memory', status: 'passed', message: mergeMemory ? '候选副本保留当前记忆与删除标记，历史正文清理完成；现场 JSON 未改动。' : '记忆权威 JSON 与派生审计可读取；尚未合并当前记忆。', evidence });
  } catch (error) { steps.push({ id: 'memory', status: 'failed', message: (error as Error).message }); }
  const reconciliationItems = snapshot ? reconciliation(snapshot.records, manifest.storage) : undefined;
  steps.push({ id: 'remote-reconciliation', status: 'required', message: '切换前逐项查询原平台、身份和容器，核对旧运行、待发、已知远端对象与备份后动作。检查器没有发起外部请求或创建/重发对象。', evidence: reconciliationItems });
  steps.push({ id: 'credentials', status: 'required', message: '密钥和授权缓存未恢复；在隔离环境通过专门凭据机制重新配置并验证原身份，不能把环境引用名当授权通过。' });
  steps.push({ id: 'cutover', status: 'required', message: '当前仅完成隔离检查。保留原目录，停止现场 Host 后按指南人工切换；禁止删除隔离标记后直接自动恢复旧计划或 Outbox。' });
  if (sha256Hex(await safeRead(backupDir, 'backup-manifest.json')) !== manifestHash) steps.push({ id: 'source-stability', status: 'failed', message: '检查期间备份清单发生变化，请重新校验。' });
  const complete = !steps.some(step => ['failed', 'not_checked'].includes(step.status));
  const result = { backupDir, targetDir: target, manifestHash, complete, productionReady: false, steps,
    sourceVersion: { format: manifest.formatVersion, schema: manifest.schemaVersion, versions: manifest.versions ?? null },
    capturedAt: { startedAt: manifest.startedAt ?? null, ledgerStartedAt: manifest.ledgerStartedAt ?? null, ledgerFinishedAt: manifest.ledgerFinishedAt ?? null, finishedAt: manifest.createdAt, simultaneous: false },
    message: complete ? '隔离检查通过；这不是现场恢复成功。外部对象/旧待发对账、凭据和人工切换仍未完成。' : '隔离检查未全部通过；请按失败或未检查步骤修复，副本保持禁止执行。' };
  await writeFile(join(target, 'restore-report.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
  return result;
}

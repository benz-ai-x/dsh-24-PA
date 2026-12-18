import { randomUUID } from 'node:crypto';
import { BackupService } from './backup-service.js';
import { backupRecoveryChecks } from './backup-recovery-checks.js';
import type { PaConfig } from './config.js';
import type { PaDb } from './db.js';
import type { DshAgent, DshContext } from './host.js';
import type { InboxLifecycle } from './inbox-lifecycle.js';
import type { PlanLifecycle } from './plan-lifecycle.js';
import type { ReminderRouter } from './reminder-router.js';
import type { Repos } from './repo.js';
import { UNSETTLED_WORK_STATUSES, type WorkItemRow } from './repo/work.js';
import { isoDate } from './util.js';
import type { WorkItemLifecycle } from './work-item-lifecycle.js';

type ArchiveStores = Repos<'workItems' | 'digests' | 'reminders' | 'reviewReminders' | 'health'>;

interface MaintenanceDeps {
  lease<T>(work: () => Promise<T>): Promise<T>;
  local(agent: DshAgent): boolean;
  health(): Promise<unknown>;
  current(): {
    repos: (ArchiveStores & Repos<'backups' | 'maintenance'>) | null;
    binding: string | null; workspaceId: string | null; workspace?: string;
    config: Pick<PaConfig, 'ownerOpenId' | 'pgDsnEnv' | 'appIdEnv' | 'appSecretEnv' | 'tts'> | null;
    db: PaDb | null; host: DshContext;
    options: { stateDirectory: string; backupSessionsRoot?: string; backupStoragesRoot?: string; backupAttachmentsRoot?: string };
  };
  work: Pick<WorkItemLifecycle, 'stopMany'>;
  inbox: Pick<InboxLifecycle, 'cancelTarget'>;
  plans: Pick<PlanLifecycle, 'stop'>;
  reminders: Pick<ReminderRouter, 'cancel'>;
}

// Admission and readback use the whole ledger, not a page of recent activity.
// Only the Host can finally decide whether its Session is safe to archive.
const runningWork = (repos: ArchiveStores) => repos.workItems.list(UNSETTLED_WORK_STATUSES, Number.MAX_SAFE_INTEGER);
const activePlans = async (repos: ArchiveStores) => (await repos.digests.listPlans()).filter(p => p.status === 'active' || p.schedule_id || p.lifecycle);

async function inventory(repos: ArchiveStores) {
  const running = await runningWork(repos), plans = await activePlans(repos);
  const rules = await repos.reminders.rulesForArchive();
  const reviews = await repos.reviewReminders.activeAll(Number.MAX_SAFE_INTEGER);
  const outboxPending = (await repos.health.impacts()).outbox!;
  return { running, plans, rules, reviews, outboxPending };
}

function report({ running, plans, rules, reviews, outboxPending }: Awaited<ReturnType<typeof inventory>>) {
  const nativeSchedules = plans.filter(p => p.schedule_id != null || p.lifecycle != null)
    .map(({ id, kind, status }) => ({ id, kind, status, native: true }));
  const reminderRules = rules.map(rule => ({ id: rule.id, kind: rule.kind, text: rule.text, status: rule.status,
    calendarChannel: rule.record?.channel ?? null, eventId: rule.record?.event_id ?? null,
    nextDueAt: rule.record?.type === 'calendar' ? null : isoDate(rule.next_due_at) }));
  const reviewReminders = reviews.map(r => ({ id: r.id, noteId: r.note_id, kind: r.kind, remindAt: new Date(r.remind_at).toISOString() }));
  const blocking = running.length > 0 || nativeSchedules.length > 0 || outboxPending > 0;
  return {
    runningWork: running.map(({ id, title, role, status }) => ({ id, title, role, status })),
    nativeSchedules, externalPgReminders: { reminderRules, reviewReminders }, outboxPending, blocking,
    message: blocking
      ? '还有运行中事项、原生计划或未确认发送，请先核对。确认停止请用 archive_execute 并设置 confirmStop:true。外部提醒默认保留。'
      : '当前清单没有阻塞项，外部提醒另列。会话能否归档由宿主最终核对。',
  };
}

export class WorkspaceMaintenance {
  constructor(private readonly deps: MaintenanceDeps) {}

  readonly backups = new BackupService(() => {
    const { workspace, workspaceId, binding, config, options, db, repos, host } = this.deps.current();
    if (!workspace || !workspaceId || !binding || !config || !repos || !db) throw new Error('尚未绑定工作区。');
    const sources = { workspace, stateDirectory: options.stateDirectory, sessions: options.backupSessionsRoot,
      storages: options.backupStoragesRoot, attachments: options.backupAttachmentsRoot };
    return { workspace, workspaceId, binding, host, db, sources, ownerOpenId: config.ownerOpenId,
      sourceRoots: Object.values(sources).filter((path): path is string => !!path),
      credentialReferences: [config.pgDsnEnv, config.appIdEnv, config.appSecretEnv, config.tts.volcKeyEnv],
      repo: repos.backups, watermarks: () => repos.maintenance.watermarks() };
  }, backupRecoveryChecks);

  tool(args: Record<string, unknown>, agent: DshAgent): Promise<unknown> {
    return this.deps.lease(async () => {
      const { action } = args;
      if (action === 'health') return this.deps.health();
      const { repos, binding } = this.deps.current();
      if (!repos) throw new Error('业务账本未就绪。');
      if (action === 'archive_check') return report(await inventory(repos));
      if (!this.deps.local(agent)) throw new Error('归档执行、备份与恢复操作只在 dsh 的24私助本地会话进行。');
      if (action === 'archive_execute') return this.prepareArchive(repos, args);
      const input = { ...args, workspaceBinding: args.workspaceBinding ?? binding };
      if (action === 'backup_list') return this.backups.list(input);
      if (action === 'backup_detail') return this.backups.detail(input);
      if (action === 'backup_preview') return this.backups.preview(input);
      if (action === 'backup_restore_check') return this.backups.run('restore_check', input, agent.id);
      if (action === 'backup_create' || action === 'backup_verify') {
        return this.backups.run(action === 'backup_create' ? 'create' : 'verify', { ...input, requestId: args.requestId ?? randomUUID() }, agent.id);
      }
      throw new Error('未知维护操作。');
    });
  }

  private async prepareArchive(repos: ArchiveStores, args: Record<string, unknown>) {
    if (args.confirmStop !== true) return { changed: false, message: '未执行任何变更。归档前的停止需要明确确认（confirmStop:true）。用户取消不产生副作用。' };
    const running = await runningWork(repos);
    const failures: string[] = [];
    let nativeDisposed = 0, rulesStopped = 0;
    await this.deps.work.stopMany(running.map(item => item.id));
    for (const item of running) {
      await this.deps.inbox.cancelTarget(item.child_session_id ?? item.id, '归档前按本人指令停止，补充输入不再续办。');
    }
    for (const plan of await activePlans(repos)) {
      try {
        const { warning } = await this.deps.plans.stop(plan.id, 'paused', plan.revision);
        if (warning) failures.push(`原生计划 ${plan.id} 清理未完成：${warning}`);
        else if (plan.schedule_id) nativeDisposed++;
      } catch (error) { failures.push(`原生计划 ${plan.id} 停止失败：${(error as Error).message}`); }
    }
    if (args.stopRules === true) {
      for (const rule of await repos.reminders.rulesForArchive()) {
        try {
          const owner = { id: rule.work_item_id ?? 'pa24-system-archive' } as WorkItemRow;
          const canceled = await this.deps.reminders.cancel(owner, rule.id, '本人选择归档时停止整条提醒规则') as { status?: string; message?: string };
          if (canceled.status !== 'stopped') throw new Error(canceled.message ?? '原日历提醒停止状态尚待核验。');
          rulesStopped++;
        } catch (error) { failures.push(`提醒 ${rule.id} 停止失败：${(error as Error).message}`); }
      }
      for (const review of await repos.reviewReminders.activeAll(Number.MAX_SAFE_INTEGER)) {
        try {
          if (await repos.reviewReminders.cancelActive(review.id)) rulesStopped++;
        } catch (error) { failures.push(`审核催办 ${review.id} 停止失败：${(error as Error).message}`); }
      }
    }
    const after = report(await inventory(repos));
    return {
      stoppedWork: running.length, nativeDisposed, rulesStopped, failures,
      remaining: { running: after.runningWork.length, native: after.nativeSchedules.length, outboxPending: after.outboxPending, ...after.externalPgReminders },
      message: failures.length
        ? `已执行停止，但 ${failures.length} 项失败（见明细）。未完全清理前不建议归档。`
        : `已停止 ${running.length} 个运行中事项、处置 ${nativeDisposed} 个原生计划${args.stopRules === true ? `、停止 ${rulesStopped} 条外部提醒` : '（外部提醒按你的选择保留）'}。恢复后不会自动重建已删计划。`,
    };
  }
}

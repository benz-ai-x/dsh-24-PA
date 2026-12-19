import { redactDiagnostic } from './diagnostic-redaction.js';
import { CONFIG_FIELDS } from './config.js';
import { Temporal } from '@js-temporal/polyfill';
import type { Repos, WorkItemRow } from './repo.js';
import type { OutboxRow } from './repo/outbox.js';
import type { SkillRuns } from './skill-runs.js';
import type { HistoryFilter, HistoryKind, HistoryManualTrigger, WorkReadBoundary } from './repo/run-history.js';
import { projectWorkspaceWork, workVisibility } from './work-visibility.js';
import { isUnsettled, operationTarget, type OperationReceipts } from './operation-receipts.js';

interface HistoryContext {
  binding: string; timeZone: string; diagnosticRetentionDays?: number;
  repos: Repos<'runHistory' | 'runDiagnostics' | 'workItems' | 'outbox' | 'workMandates' | 'operations' |
    'routingDecisions' | 'workControls' | 'actionRefusals' | 'workerRuns'>;
}

const kinds: HistoryKind[] = ['runs', 'work', 'events', 'legacy'];
const statuses: Record<HistoryKind, string[]> = {
  runs: ['pending', 'running', 'waiting', 'stopping', 'completed', 'failed', 'stopped', 'timed_out', 'needs_reconciliation'],
  work: ['accepted', 'queued', 'running', 'waiting_input', 'completed', 'failed', 'stopped', 'needs_reconciliation'],
  events: ['skipped', 'rejected', 'expired', 'abandoned'], legacy: ['delivering', 'model_done', 'sent', 'unconfirmed'],
};
function diagnosticFrame(line: string): string | null {
  // Parse the complete location, including spaces and eval frames. An
  // unrecognised frame is omitted instead of copying a possibly private path.
  const match = /^\s+at (?:(.*?) \()?(.+):(\d+):(\d+)\)?$/.exec(line);
  if (!match) return null;
  const label = match[1] && /^[\w$.[\] <>]+$/.test(match[1]) ? match[1] : '';
  const filename = match[2]!.split(/[\\/]/).at(-1)!.replace(/[?#].*$/, '');
  if (!/^[\w.-]+$/.test(filename)) return null;
  return `    at ${label ? label + ' (' : ''}[路径]/${filename}:${match[3]}:${match[4]}${label ? ')' : ''}`;
}
function date(value: unknown, timeZone: string): Date {
  if (typeof value !== 'string' || !value.trim()) throw new Error('请填写自定义时间范围。');
  try {
    const instant = /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Temporal.Instant.from(value)
      : Temporal.PlainDateTime.from(value).toZonedDateTime(timeZone, { disambiguation: 'reject' }).toInstant();
    return new Date(Number(instant.epochMilliseconds));
  } catch { throw new Error('时间格式无效或当地时间存在歧义；可填写带时区偏移的 ISO 时间。'); }
}
export function historyFilter(input: Record<string, unknown>, timeZone: string, now = new Date()): HistoryFilter {
  const kind = (input.kind ?? 'runs') as HistoryKind;
  if (!kinds.includes(kind)) throw new Error('运行档案类别无效。');
  const range = input.range ?? '7';
  if (!['7', '30', 'custom', 'all'].includes(String(range))) throw new Error('请选择近 7 天、30 天、自定义或全部历史。');
  const from = range === 'custom' ? date(input.from, timeZone) : range === 'all' ? null : new Date(now.getTime() - Number(range) * 86400000);
  // Rolling windows have no upper bound: database timestamps can carry
  // sub-millisecond precision beyond the browser/server clock's current ms.
  const to = range === 'custom' ? date(input.to, timeZone) : null;
  if (from && to && from > to) throw new Error('开始时间不能晚于结束时间。');
  const text = (key: string, limit = 200) => {
    const value = input[key]; if (value === undefined || value === '') return undefined;
    if (typeof value !== 'string' || value.length > limit) throw new Error(`筛选字段 ${key} 无效。`);
    return value.trim() || undefined;
  };
  const status = text('status'), source = text('source'), deliveryStatus = text('deliveryStatus'), attention = text('attention');
  if (attention && !['waiting', 'unresolved'].includes(attention)) throw new Error('待处理筛选无效。');
  if (attention === 'waiting' && kind !== 'work') throw new Error('待我处理筛选只适用于助理交办。');
  if (attention === 'unresolved' && kind !== 'runs') throw new Error('未解决筛选只适用于执行记录。');
  if (status && !statuses[kind].includes(status)) throw new Error('此类别不支持该执行状态。');
  if (source && !(kind === 'work' ? ['local', 'feishu', 'weixin'] : kind === 'events' ? ['manual', 'schedule', 'continuation'] : ['manual', 'schedule', 'trial', 'rerun', 'continuation']).includes(source)) throw new Error('此类别不支持该来源筛选。');
  if (deliveryStatus && !['not_requested', 'suppressed', 'pending', 'sent', 'partial', 'limited', 'failed', 'unknown', 'expired'].includes(deliveryStatus)) throw new Error('投递状态无效。');
  const unsupported = kind === 'runs' ? [] : kind === 'work' ? ['versionId', 'deliveryStatus'] : kind === 'events' ? ['versionId', 'deliveryStatus'] : ['source', 'workId', 'skillId', 'versionId', 'deliveryStatus'];
  for (const key of unsupported) if (text(key)) throw new Error(`当前档案类别不支持 ${key} 筛选，请清除后重试。`);
  const skillId = text('skillId');
  const offset = Number(input.offset ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('历史页码无效。');
  return { kind, from, to, status, source, deliveryStatus, query: text('query', 500),
    workId: text('workId'), planId: text('planId'), skillId: skillId?.replace(/^managed:/, ''), versionId: text('versionId'),
    ...(attention ? { attention: attention as 'waiting' | 'unresolved' } : {}),
    includeUnresolved: input.includeUnresolved !== false, offset, limit: 20 };
}

/** Exports include only business summaries or an explicit diagnostic allowlist.
 * Package bytes, credentials, raw model requests and full host paths stay out. */
export class RunHistory {
  private cleaned: { binding: string; days: number; at: number } | null = null;
  constructor(private readonly deps: { context(): HistoryContext | null; skills: Pick<SkillRuns, 'inspect'>; receipts?: Pick<OperationReceipts, 'scope'>;
    base?(): Promise<Record<string, unknown>>; secretValues?(): string[]; readBoundary?(): Promise<WorkReadBoundary>;
    isMorningTestDelivery?(trigger: HistoryManualTrigger, skillId: unknown): boolean }) {}
  private context(binding: unknown): HistoryContext {
    const context = this.deps.context();
    if (!context || binding !== context.binding) throw new Error('工作区已切换或未就绪，请刷新运行记录。');
    return context;
  }
  async workProjector(repos: Parameters<typeof workVisibility>[0]) {
    const boundary = await this.deps.readBoundary?.();
    return (work: WorkItemRow) => workVisibility(repos, work, boundary);
  }
  async protection(repos: HistoryContext['repos'], work: WorkItemRow) {
    return workVisibility(repos, work, await this.deps.readBoundary?.());
  }
  async projectPanel(repos: HistoryContext['repos'], work: WorkItemRow[], outbox: OutboxRow[] = []) {
    return projectWorkspaceWork(repos, work, outbox, await this.deps.readBoundary?.());
  }
  async overview(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const context = this.deps.context();
    if (input.workspaceBinding !== undefined && (!context || input.workspaceBinding !== context.binding)) throw new Error('工作区已切换或未就绪，请刷新运行记录。');
    const base = await this.deps.base?.() ?? {};
    if (!context) return { ...base, work: [], outbox: [], configMeta: { fields: CONFIG_FIELDS } };
    const [work, outbox] = await Promise.all([context.repos.workItems.list(undefined, 50), context.repos.outbox.recent(20)]);
    const projection = await this.projectPanel(context.repos, work, outbox);
    return { ...base, work: projection.items, outbox: projection.deliveries, configMeta: { fields: CONFIG_FIELDS } };
  }
  async workList(input: Record<string, unknown>) {
    const context = this.deps.context();
    if (input.workspaceBinding !== undefined && (!context || input.workspaceBinding !== context.binding)) throw new Error('工作区已切换或未就绪，请刷新运行记录。');
    if (!context) return { items: [] };
    const work = await context.repos.workItems.list(undefined, 100);
    return { items: (await this.projectPanel(context.repos, work)).items };
  }
  private async read(context: HistoryContext, filter: HistoryFilter, boundary?: WorkReadBoundary) {
    const { rows, manualTriggers, ...page } = await context.repos.runHistory.list(filter, boundary);
    if (manualTriggers.size) for (const row of rows) {
      const trigger = manualTriggers.get(row.id);
      if (trigger && this.deps.isMorningTestDelivery?.(trigger, trigger.skillId)) {
        row.test_delivery = true;
        row.trigger_id = trigger.id;
      }
    }
    return { ...page, rows };
  }
  async list(input: Record<string, unknown>) {
    const context = this.context(input.workspaceBinding), filter = historyFilter(input, context.timeZone);
    return { ...await this.read(context, filter, await this.deps.readBoundary?.()), filter, timeZone: context.timeZone, workspaceBinding: context.binding };
  }
  async summary(input: Record<string, unknown>) {
    const context = this.context(input.workspaceBinding);
    return { ...await context.repos.runHistory.summary(), workspaceBinding: context.binding };
  }
  async work(input: Record<string, unknown>) {
    const context = this.context(input.workspaceBinding), work = await context.repos.workItems.get(String(input.workId));
    if (!work) throw new Error('助理交办不存在。');
    const boundary = await this.deps.readBoundary?.();
    const runs = await this.read(context, historyFilter({ kind: 'runs', range: 'all', workId: work.id, offset: input.offset }, context.timeZone), boundary);
    const restriction = await workVisibility(context.repos, work, boundary);
    if (restriction && restriction.kind !== 'revoked') return { work: restriction.project(work), runs,
      decisions: [], mandate: null, unsettled: [], changes: [], refusals: [], workspaceBinding: context.binding };
    // With the business actions the item was refused and why (#350): nothing ran, so there is no operation row of
    // them. And every decision made about the item (#352): whether the owner withdrew its authorization is read
    // from here, with the acceptance it withdrew.
    // The original admission is read locally. Opening history never probes the platform.
    const eligible = work.decision_id || await this.deps.receipts?.scope(work);
    const unsettled = eligible ? (await context.repos.operations.forWork(work.id)).filter(isUnsettled)
      .map(row => ({ operationId: row.id, action: row.action, status: row.status, target: operationTarget(row), checked: row.receipt?._check ?? null })) : undefined;
    const [decisions, mandate, changes, refusals] = await Promise.all([
      context.repos.routingDecisions.aboutWork(work.id), context.repos.workMandates.forWork(work.id),
      context.repos.workControls.history(work.id), context.repos.actionRefusals.forWork(work.id),
    ]);
    if (!restriction) return { work, runs, decisions, mandate, unsettled, changes, refusals, workspaceBinding: context.binding };
    return { work: restriction.project(work), runs, changes: [],
      decisions: decisions.map(({ id, kind, reason_code, created_at }) => ({ id, kind, reason_code, created_at, route_note: null })),
      mandate: mandate && { id: mandate.id, work_item_id: mandate.work_item_id, decision_id: mandate.decision_id,
        snapshot: { access: mandate.snapshot?.access, source: { kind: mandate.snapshot?.source?.kind },
          capabilities: Array.isArray(mandate.snapshot?.capabilities)
            ? mandate.snapshot.capabilities.filter(Boolean).map(({ name, kind, effect }) => ({ name, kind, effect })) : [] } },
      unsettled: unsettled?.map(({ operationId, action, status }) => ({ operationId, action, status, target: '原目标需重新核对', checked: null })),
      refusals: refusals.map(({ id, action, code, work_item_id, created_at }) => ({ id, action, code, work_item_id, created_at })),
      workspaceBinding: context.binding };
  }
  private redact(value: unknown): string {
    const secrets = (this.deps.secretValues?.() ?? []).filter(Boolean).sort((a, b) => b.length - a.length);
    // Redact original strings before JSON escaping quotes/newlines. Short
    // configured secrets still count; privacy takes precedence over wording.
    return JSON.stringify(redactDiagnostic(value, secrets), (key, item) => {
      if (/secret|password|credential|access.?token|refresh.?token|api.?key|authorization/i.test(key)) return '[已脱敏]';
      if (typeof item !== 'string') return item;
      for (const secret of secrets) item = item.replaceAll(secret, '[已脱敏]');
      return item.replace(/Bearer\s+[A-Za-z0-9_.~+/=-]+/gi, 'Bearer [已脱敏]');
    }, 2);
  }
  async export(input: Record<string, unknown>) {
    const context = this.context(input.workspaceBinding), filter = historyFilter(input, context.timeZone);
    const all = await this.read(context, { ...filter, offset: 0, limit: 2147483647 }, await this.deps.readBoundary?.());
    return { filename: `24pa-${filter.kind}-${new Date().toISOString().slice(0, 10)}.json`,
      content: this.redact({ kind: filter.kind, filter, timeZone: context.timeZone, observedAt: new Date().toISOString(), total: all.rows.length, rows: all.rows }),
      total: all.rows.length, workspaceBinding: context.binding };
  }
  async diagnostics(input: Record<string, unknown>) {
    const context = this.context(input.workspaceBinding);
    const worker = await context.repos.workerRuns.get(String(input.runId));
    if (worker) {
      const detail = await context.repos.workerRuns.detail(worker.id);
      return { filename: `24pa-diagnostic-${worker.id}.json`, workspaceBinding: context.binding,
        message: '此预览排除请求正文、工具参数、结果、投递对象及工作区路径；确认后可下载。',
        content: this.redact({ runId: worker.id, status: worker.status, createdAt: worker.created_at, updatedAt: worker.updated_at,
          calls: detail.calls.map(call => ({ tool: call.tool, status: call.status })), inputs: detail.inputs.map(row => ({ status: row.status, adopted: row.adopted_turn !== null })),
          executionMs: detail.control?.state.executionMs ?? null, limitMs: detail.control?.state.limitMs ?? null,
          deliveries: detail.deliveries.map(row => ({ channel: row.channel, status: row.status, attempts: row.attempts })) }) };
    }
    const detail = await this.deps.skills.inspect(input);
    const retentionDays = context.diagnosticRetentionDays ?? 90;
    const data = { runId: detail.run.id, status: detail.run.status, deliveryStatus: detail.run.delivery_status, mode: detail.run.mode,
      skillId: detail.run.skill_id, versionId: detail.run.version_id, packageHash: detail.run.packageHash,
      createdAt: detail.run.created_at, updatedAt: detail.run.updated_at,
      execution: detail.execution ? { limitMs: detail.execution.limitMs, executionMs: detail.execution.executionMs,
        queuedMs: detail.execution.queuedMs, waitingMs: detail.execution.waitingMs, remainingMs: detail.execution.remainingMs,
        blockKinds: detail.execution.blocks.map(block => block.kind) } : null,
      attempts: detail.attempts.map(attempt => ({ number: attempt.number, startedAt: attempt.startedAt, endedAt: attempt.endedAt, retry: attempt.retry })),
      calls: detail.calls.map(call => ({ tool: call.tool, status: call.status })),
      native: detail.native.map(row => ({ kind: row.kind, ended: !!row.end_data, recovery: row.recovery_data?.kind ?? null, status: row.end_data?.status ?? null })),
      retentionDays, traces: 'restricted' in detail ? [] : await context.repos.runDiagnostics.list(detail.run.id, retentionDays),
      notices: detail.deliveries.map(notice => ({ kind: notice.kind, status: notice.deliveryStatus,
        components: notice.deliveries.map(delivery => ({ component: delivery.component, status: delivery.outbox.status, attempts: delivery.outbox.attempts })) })) };
    return { filename: `24pa-diagnostic-${detail.run.id}.json`, content: this.redact(data), workspaceBinding: context.binding,
      message: '此预览排除输入、结果正文、工具参数、投递对象、工作区路径及凭据；确认内容后可下载。' };
  }
  async capture(runId: string, phase: string, error: unknown): Promise<void> {
    const context = this.deps.context();
    if (!context) return;
    const frames = error instanceof Error ? (error.stack ?? '').split('\n').map(diagnosticFrame).filter(Boolean).slice(0, 20) : [];
    const name = error instanceof Error && ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'AbortError'].includes(error.name) ? error.name : 'Error';
    await context.repos.runDiagnostics.append(runId, phase, JSON.parse(this.redact({ name, frames })));
  }
  /** Called by the workspace dispatcher, never by a browsing endpoint. */
  async pruneDiagnostics(now = Date.now()): Promise<void> {
    const context = this.deps.context(); if (!context) return;
    const days = context.diagnosticRetentionDays ?? 90;
    if (this.cleaned?.binding === context.binding && this.cleaned.days === days && now - this.cleaned.at < 3600000) return;
    await context.repos.runDiagnostics.prune(days, new Date(now));
    this.cleaned = { binding: context.binding, days, at: now };
  }
}

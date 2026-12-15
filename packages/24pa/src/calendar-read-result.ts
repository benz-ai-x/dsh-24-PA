import type { DshContext, DshSession } from './host.js';
import { leadRequests, readHostSession, requestHistory } from './host-turn.js';
import type { OutboxRow, Repos, WorkItemRow } from './repo.js';
import type { SourceCalendar } from './source-calendar.js';
import type { SourceIdentity, SourceRegistry } from './source-registry.js';
import { jsonFingerprint } from './util.js';
import { workResultDelivery } from './work-completion.js';

type CalendarPage = Awaited<ReturnType<SourceCalendar['query']>>;
export interface CalendarProof { scope: string | null; timeZone: string; page: string }
type CalendarContext = {
  registry: SourceRegistry; owner: string; workspace: string; timeZone: string;
  identity?(platform: SourceIdentity['platform']): Promise<SourceIdentity>;
};

// Hold only a fingerprint of the already verified source authorities. Checking
// identity at delivery must not query the calendar window a second time.
export async function calendarProof(value: unknown, ctx: CalendarContext): Promise<CalendarProof | undefined> {
  const page = value as CalendarPage;
  if (!Array.isArray(page?.events) || !Array.isArray(page.sources) || !page.from || !page.to) return;
  const evidenceOfRead = { page: jsonFingerprint(page), timeZone: ctx.timeZone };
  const { entries } = await ctx.registry.list();
  const checked = new Map<string, SourceIdentity>();
  const sources = [];
  for (const source of page.sources) {
    if (source.state !== 'complete' && source.state !== 'partial') continue;
    const current = entries.find(s => s.id === source.sourceId);
    const evidence = current?.evidence;
    if (!current?.enabled || !current.revision || current.domain !== 'calendar' || current.platform !== source.platform || evidence?.state !== 'verified'
      || evidence.capabilities.read !== 'allowed' || !evidence.identity || !evidence.resource) return { ...evidenceOfRead, scope: null };
    if (ctx.identity) {
      const actual = checked.get(current.platform) ?? await ctx.identity(current.platform);
      checked.set(current.platform, actual);
      if (jsonFingerprint(actual) !== jsonFingerprint(evidence.identity)) return;
    }
    sources.push([current.id, current.revision, evidence.identity, evidence.resource]);
  }
  return { ...evidenceOfRead, scope: jsonFingerprint([ctx.workspace, ctx.owner, sources]) };
}

export function readSummary(page: CalendarPage, zone: string) {
  const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'short', hour12: false });
  const describe = (time: string) => clock.format(new Date(time));
  const visible = new Set(page.sources.filter(s => s.state === 'complete' || s.state === 'partial').map(s => s.sourceId));
  const events = page.events.filter(e => e.locations.some(l => visible.has(l.sourceId)));
  const coverage = page.fresh && page.complete && !page.hasMore && !page.offset && page.total === events.length && events.every(e => !e.stale);
  const roles = { all: '全部可见日程', involved: '本人参与', organizer: '本人组织', participant: '本人参会' };
  return [
    '日程读取结果 · ' + describe(page.from) + ' 至 ' + describe(page.to) + '（' + zone + '）',
    ...page.sources.map(s => s.name + '（' + (s.platform === 'wecom' ? '企微' : '飞书') + '） · ' + roles[s.filter]
      + (s.fresh ? ' · 已核验' : s.state === 'partial' ? ' · 仅部分' : ' · 未核验')
      + (s.checkedAt && visible.has(s.sourceId) ? ' · ' + describe(s.checkedAt) : '') + (s.reason ? ' · ' + s.reason : '')),
    coverage ? events.length ? '查到 ' + events.length + ' 项安排' : '所查范围内没有日程'
      : '范围未查全，不能据此判断其余时间空闲。' + (page.hasMore || page.offset ? '仅展示本页，从第 ' + (page.offset + 1) + ' 项开始。' : ''),
    ...events.map(e => describe(e.start) + ' – ' + describe(e.end) + '  ' + e.summary + (e.stale ? '（完整性未核实）' : '')),
  ].join('\n');
}

// A single adopted, read-only local turn may hand back a qualified result.
// Do not infer the outcome of writes, follow-ups, a cancellation or other calls.
export async function calendarReadCompletion(repos: Repos<'workItems' | 'workerRuns'>, item: WorkItemRow, turnFailed: boolean) {
  const runId = item.active_worker_run_id, scope = item.execution_scope;
  if (turnFailed || !runId || item.origin !== 'local' || item.role !== 'calendar' || !scope || item.mandate_state === 'revoked'
    || item.delivery !== 'local:' + item.parent_session_id || item.parent_session_id !== scope.parentSessionId) return;
  const { calls, inputs } = await repos.workerRuns.evidence(runId);
  if (inputs.length !== 1 || inputs[0]?.execution_id !== item.execution_id || inputs[0]?.status !== 'adopted') return;
  const reads = calls.filter(c => c.tool === 'pa24_work' && c.status === 'succeeded' && (c.args as { action?: string }).action === 'calendar_query');
  if (reads.length !== 1 || !calls.slice(calls.indexOf(reads[0]!) + 1).some(c => c.tool === 'send_message')
    || calls.some(c => c !== reads[0] &&
    !(c.tool === 'pa24_work' && c.status === 'succeeded' && (c.args as { action?: string }).action === 'calendar_sources') &&
    !(c.tool === 'send_message' && c.status === 'failed' && (c.result as { dispatch?: string } | null)?.dispatch === 'denied'))) return;
  const { value, calendarRead } = reads[0]!.result as { value: CalendarPage; calendarRead?: CalendarProof };
  if (!calendarRead || calendarRead.page !== jsonFingerprint(value)) return;
  await repos.workItems.assertKnownEffects(item.id, true);
  return { output: readSummary(value, calendarRead.timeZone), failed: false, calendarRead: { workerRunId: runId, workItemId: item.id, calendarCallId: reads[0]!.id } };
}

export async function mayDeliverCalendar(repos: Repos<'workItems' | 'workerRuns'>, row: OutboxRow, ctx: CalendarContext) {
  const { workerRunId, workItemId, calendarCallId } = row.association ?? {};
  if (!workerRunId || !workItemId || !calendarCallId || row.channel !== 'local') return false;
  const run = await repos.workerRuns.get(workerRunId), item = await repos.workItems.get(workItemId);
  if (!run || !item || run.work_item_id !== item.id || run.outbox_key !== row.dedup_key || run.status !== 'completed' || !run.result
    || item.origin !== 'local' || item.parent_session_id !== row.target || item.delivery !== 'local:' + row.target
    || item.mandate_state === 'revoked' || !await repos.workItems.ownsExecution(item)
    || run.snapshot.workspacePath !== ctx.workspace || run.snapshot.parentSessionId !== row.target
    || run.snapshot.workspaceId !== item.execution_scope?.workspaceId) return false;
  const { calls } = await repos.workerRuns.evidence(run.id);
  const read = calls.find(c => c.id === calendarCallId && c.status === 'succeeded' && c.tool === 'pa24_work'
    && (c.args as { action?: string }).action === 'calendar_query');
  const saved = read?.result as { value: CalendarPage; calendarRead?: CalendarProof } | undefined;
  if (!saved?.calendarRead?.scope || saved.calendarRead.page !== jsonFingerprint(saved.value)) return false;
  const expected = workResultDelivery(item, { failed: false, output: run.result, dedupKey: row.dedup_key });
  if (Array.isArray(expected) || (expected.content as { text: string }).text !== row.content?.text) return false;
  const proof = await calendarProof(saved.value, ctx);
  return !!proof && proof.scope === saved.calendarRead.scope && readSummary(saved.value, saved.calendarRead.timeZone) === run.result;
}

// A recovered prompt requires the original durable queue/message, not a string
// in an assistant reply, an earlier activation, or a matching request ID alone.
export function calendarAccepted(session: DshSession, row: OutboxRow, workspace: string) {
  if (session.id !== row.target || session.header.cwd !== workspace || session.header.parentSession
    || session.header.origin === 'subagent' || session.header.agentPreset !== 'pa24') return false;
  const history = requestHistory(session, row.dedup_key);
  if (history.ids.size !== 1 || history.missingId || leadRequests(session).get(row.dedup_key) === 'canceled') return false;
  return session.ownEvents().some(e => {
    const inputs = e.type === 'user/message' ? [e.data] : e.type === 'agent/inbox/spliced' ? e.data.inserted ?? [] : [];
    return inputs.some((m: any) => history.ids.has(m.id) && m.source?.kind === 'user' && m.source.rpcId === row.dedup_key
      && m.content?.length === 1 && m.content[0].type === 'text' && m.content[0].text === row.content?.text);
  });
}
export async function reconcileCalendarReceipts(ctx: DshContext, repos: Repos<'outbox'>, workspace: string) {
  for (const row of await repos.outbox.interruptedCalendarReads()) {
    const session = await readHostSession(ctx, row.target).catch(() => null);
    if (session && calendarAccepted(session, row, workspace)) await repos.outbox.confirmCalendarReceipt(row);
  }
}

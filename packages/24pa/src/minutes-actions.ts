import type { Repos, WorkItemRow } from './repo.js';
import type { KeyedQueue } from './keyed-queue.js';
import type { HandwritingPipeline } from './handwriting-pipeline.js';
import type { TaskLifecycle } from './task-lifecycle.js';
import { text, hash } from './util.js';

export class MinutesActions {
  constructor(private readonly deps: {
    repos(): Repos<'minutes' | 'memos' | 'operations'>;
    gate: KeyedQueue['run'];
    sqlite(): boolean;
    handwriting: Pick<HandwritingPipeline, 'collectMeetingMinutes'>;
    saveMemo(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown>;
    calendarCreate(item: WorkItemRow, args: Record<string, unknown>, id: string): Promise<unknown>;
    taskCreate: TaskLifecycle['create'];
  }) {}

  /**
   * Post-meeting minutes (P27): the owner's material becomes a Feishu document
   * plus separately stored candidate actions; generating minutes never
   * executes anything.
   */
  async build(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown> {
    const topic = text(args.topic, 200);
    const content = text(args.content, 60000);
    const eventId = args.eventId ? String(args.eventId) : null;
    const candidates = (Array.isArray(args.candidates) ? args.candidates : []).slice(0, 30).map((entry: Record<string, unknown>, index: number) => ({
      index,
      summary: text(entry.summary, 300),
      sourceQuote: entry.sourceQuote ? text(entry.sourceQuote, 300) : '（出处未标注）',
      owner: entry.owner ? text(entry.owner, 100) : null,
      due: entry.due ? String(entry.due) : null,
      start: entry.start ? String(entry.start) : null,
      end: entry.end ? String(entry.end) : null,
      unknown: entry.unknown ? text(entry.unknown, 200) : null,
    }));
    const revisionKey = args.revisionKey ? text(args.revisionKey, 200) : '';
    // Save the minutes document through the memo pipeline (create + readback).
    const saved = (await this.deps.saveMemo(item, { topic: `会议纪要：${topic}`, content, source: `会后纪要（事项 ${item.id}${eventId ? `，会议 ${eventId}` : ''}）` })) as { operationId: string; docUrl?: string | null };
    const memoRow = (await this.deps.repos().memos.get(saved.operationId)) ?? null;
    const generation = { workItemId: item.id, memoId: memoRow?.id ?? saved.operationId, eventId, topic, candidates, revisionKey };
    const id = `min-${hash(JSON.stringify(generation))}`;
    const minutes = await this.deps.gate(`minutes:${id}`, async () => {
      // Legacy versions used random IDs. Preserve their action identities.
      const prior = await this.deps.repos().minutes.get(id) ?? (!revisionKey ? await this.deps.repos().minutes.findGeneration(generation) : null);
      const operationId = `minutes.generate:${id}`;
      await this.deps.repos().operations.begin({ id: operationId, workItemId: item.id, action: 'minutes.generate', params: generation });
      const row = prior ?? await this.deps.repos().minutes.insert({ id, work_item_id: item.id, event_id: eventId, topic,
        memo_id: memoRow?.id ?? null, doc_url: memoRow?.doc_url ?? saved.docUrl ?? null, candidates, status: 'draft' });
      await this.deps.repos().operations.update(operationId, { status: 'succeeded', receipt: { minutesId: row.id } });
      return row;
    });
    // The existing memo instruction already covered storing these minutes.
    // Collect only that document as an unpublished local draft. This does
    // not grant the originating Worker access to any local material.
    const draft = this.deps.sqlite() && memoRow?.doc_id && item.role === 'memo' && !item.skill
      && item.execution_mode !== 'skill' && (item.origin === 'local' || item.origin === 'feishu')
      ? await this.deps.handwriting.collectMeetingMinutes(minutes.id) : null;
    return {
      minutesId: minutes.id,
      ...(draft && { draft }),
      docUrl: minutes.doc_url,
      candidates: minutes.candidates,
      message: `纪要已保存为飞书文档并回读确认；候选行动 ${candidates.length} 项仅列出（带出处），未执行任何行动。需要办理时请在电脑端资料中核对版本并单独确认一项。`,
    };
  }

  /**
   * Execute only the selected, sufficiently-specified candidates (P27; the
   * selection/execution contract the handwriting chain reuses). Idempotent per
   * candidate: repeats return the existing object, unknown outcomes refuse a
   * blind retry.
   */
  async adopt(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown> {
    const minutes = await this.deps.repos().minutes.get(String(args.minutesId ?? ''));
    if (!minutes) throw new Error('纪要不存在；请先用 minutes_build 生成。');
    const instruction = text(args.instruction ?? '', 500);
    if (!instruction) throw new Error('执行候选行动需要本人明确的指令依据（instruction）。');
    const wanted = Array.isArray(args.indexes) ? (args.indexes as number[]).map(Number) : [];
    if (wanted.length === 0) throw new Error('需要提供选择的候选编号（indexes[]）。');
    const results = [];
    for (const index of wanted) {
      const candidate = (minutes.candidates ?? []).find((c: { index: number }) => c.index === index);
      if (!candidate) {
        results.push({ index, ok: false, error: `候选 ${index} 不存在。` });
        continue;
      }
      if (candidate.unknown) {
        results.push({ index, ok: false, error: `候选 ${index} 含未知项（${candidate.unknown}），信息不足不执行；请先补齐。` });
        continue;
      }
      try {
        if (candidate.start && candidate.end) {
          // Minutes-scoped idempotency for calendar candidates too: repeated
          // selections from any session return the existing event (P27).
          const operationId = `minutes.action:${minutes.id}:${index}`;
          const created = (await this.deps.calendarCreate(item, { summary: candidate.summary, start: candidate.start, end: candidate.end, _authorization: { minutesId: minutes.id, index, instruction, sourceQuote: candidate.sourceQuote } }, operationId)) as { eventId?: string; url?: string | null; operationId?: string };
          results.push({ index, ok: true, kind: 'calendar', ...(created as object), minutesId: minutes.id });
        } else {
          // Minutes-scoped idempotency: the stable key is (minutes, index), not
          // the delegating work item, so a repeated selection from any session
          // returns the same task instead of creating a second one (P27).
          const created = await this.deps.taskCreate(item, {
            summary: candidate.summary,
            due: candidate.due ?? undefined,
            _operationId: `minutes.action:${minutes.id}:${index}`,
            _instruction: instruction,
            _authorization: { minutesId: minutes.id, index, sourceQuote: candidate.sourceQuote },
          });
          results.push({ index, ok: true, kind: 'task', ...(created as object) });
        }
      } catch (error) {
        results.push({ index, ok: false, error: (error as Error).message });
      }
    }
    const failed = results.filter(r => !r.ok).length;
    if (failed === 0) await this.deps.repos().minutes.update(minutes.id, { status: 'actions_taken' });
    return {
      minutesId: minutes.id,
      executed: results.length - failed,
      failed,
      results,
      message: failed === 0
        ? `已按你的选择执行 ${results.length} 项（幂等：重复选择同一编号返回已有对象）。`
        : `执行 ${results.length - failed} 项，${failed} 项未执行（见明细：信息不足/失败逐项列出）；纪要生成不等于行动已执行。`,
    };
  }
}

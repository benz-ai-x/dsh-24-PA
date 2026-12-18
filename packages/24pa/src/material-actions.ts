import { isDeepStrictEqual } from 'node:util';
import { candidateCreation, candidateDestination, candidateFingerprint, noteOperationKey, type CandidateSources } from './candidate-target.js';
import { assertMeetingSource, meetingDetail } from './meeting-material.js';
import { executeCandidate, materialCandidates, readNoteObject } from './ontology-notes.js';
import type { ObjectRef } from './ontology-types.js';
import { candidateParameters, materialFingerprint, type MaterialSource } from './material-draft.js';
import { candidateUnknowns, type NoteCandidate } from './handwriting.js';
import { noteDerivedContent } from './note-derivation.js';
import { SourcePreparationError } from './source-config.js';
import type { Repos, WorkItemRow, ActionOperationRow } from './repo.js';
import type { SourceTarget } from './source-registry.js';
import type { KeyedQueue } from './keyed-queue.js';
import { requiredNoteParent, type PaConfig } from './config.js';
import type { HandwritingPipeline } from './handwriting-pipeline.js';
import type { ExternalOperations } from './external-operations.js';
import type { FeishuChannels } from './feishu-channels.js';
import type { TaskLifecycle } from './task-lifecycle.js';
import { text, hash, isoDate } from './util.js';

export const memoAcknowledged = (row: ActionOperationRow) =>
  row.action === 'memo.save_doc' && typeof row.receipt?.docId === 'string';

export class MaterialActions {
  constructor(private readonly deps: {
    repos(): Repos<'operations' | 'notes' | 'memos' | 'workItems' | 'reviewReminders'>;
    config(): PaConfig;
    gate: KeyedQueue['run'];
    operations: Pick<ExternalOperations, 'stageWithId' | 'perform' | 'fail'>;
    feishu: Pick<FeishuChannels, 'createMemoDocument' | 'readMemoDocument'>;
    handwriting: Pick<HandwritingPipeline, 'inspectTrust' | 'withCurrentMaterial' | 'materialDetail' | 'original'>;
    sqlite(): boolean;
    ledger(): Promise<{ workspaceId: string; owner: string; repos: Repos }>;
    canRead(source: MaterialSource): Promise<boolean>;
    candidates(): CandidateSources;
    calendarCreate(item: WorkItemRow, args: Record<string, unknown>, id: string): Promise<unknown>;
    taskCreate: TaskLifecycle['create'];
  }) {}

  async checkAccess(noteId: string, writing = false) {
    const material = await this.deps.repos().notes.material(noteId);
    if (this.deps.sqlite() && noteId) {
      const origin = (await this.deps.repos().notes.getNote(noteId))?.origin;
      if ((origin === 'qwennote' || origin === 'meeting-minutes') && origin !== material?.source?.kind)
        throw new Error('本地原资料缺少来源证明，请先核对。');
    }
    if (material && this.deps.sqlite()) {
      if (!await this.deps.canRead(material.source)) throw new Error('原资料的来源、账号或读取凭证已失效，请在本地重新核对。');
      if (writing) await assertMeetingSource({ ...await this.deps.ledger(), registry: this.deps.candidates().registry }, material.source);
    }
    return material;
  }

  private hiddenMaterials() {
    return this.deps.repos().notes.hiddenMaterials(this.deps.sqlite() ? source => this.deps.canRead(source) : undefined);
  }

  private countForReview(counts: Record<string, number>): number {
    return (counts.awaiting_review ?? 0) + (counts.needs_rereview ?? 0) + (counts.returned ?? 0);
  }

  async reviewQueueCount(): Promise<number> {
    return this.countForReview(await this.deps.repos().notes.materialCounts(await this.hiddenMaterials()));
  }

  async reviewQueue(remote = false) {
    const { notes, reviewReminders } = this.deps.repos();
    const hidden = new Set(await this.hiddenMaterials());
    const queue = (await notes.reviewQueue()).filter(row => !hidden.has(row.id));
    const visible = [];
    for (const note of queue) {
      if (!remote || !await notes.isLocalMaterial(note.id)) visible.push(note);
    }
    const reminders = await reviewReminders.activeAll();
    const items = visible.map(note => ({
      noteId: note.id, noteStatus: note.status, title: note.title, pages: note.pages,
      latestVersion: note.latest ? {
        version: note.latest.version, status: note.latest.status, docUrl: note.latest.doc_url,
        fingerprint: note.latest.fingerprint.slice(0, 12) + '…', verifiedAt: isoDate(note.latest.verified_at), verifyResult: note.latest.verify_result,
      } : null,
      reminders: reminders.filter(row => row.note_id === note.id).map(row => ({
        id: row.id, kind: row.kind, status: row.status, remindAt: new Date(row.remind_at).toISOString(), sent: row.sent_count,
      })),
    }));
    if (remote) return { items, count: items.length };
    const counts = await notes.materialCounts([...hidden]);
    const history = (await notes.versionsWithDecisions(30)).filter(row => !hidden.has(row.note_id)).map(row => {
      const derived = noteDerivedContent(row);
      return {
        noteId: row.note_id, title: row.title ?? row.note_id, version: row.version, status: row.status, decision: row.decision ?? null,
        summary: String(derived.summary ?? ''), derivedStatus: derived.derivedStatus, docUrl: row.doc_url ?? null,
        fingerprint: String(row.fingerprint ?? '').slice(0, 12) + '…',
        decidedAt: isoDate(row.decision_at ?? row.decided_at), verifiedAt: isoDate(row.verified_at),
        verifyResult: row.verify_result ?? null, createdAt: isoDate(row.created_at),
      };
    });
    return { count: this.countForReview(counts), counts, items, history };
  }

  async panelRead(input: Record<string, unknown>, binding: string | null): Promise<unknown> {
    const kind = String(input.kind ?? 'list');
    if (kind === 'detail') {
      const noteId = String(input.noteId ?? ''), versionId = input.versionId ? String(input.versionId) : undefined;
      return this.deps.handwriting.withCurrentMaterial(noteId, async () => {
        const material = await this.checkAccess(noteId);
        const detail = await this.deps.handwriting.materialDetail(noteId, versionId);
        if (!this.deps.sqlite()) return { workspaceBinding: binding, ...detail, legacyActions: true };
        const context = await this.deps.ledger();
        const version = detail.selected && await context.repos.notes.getVersion(detail.selected.id);
        const meetingContext = { ...context, registry: this.deps.candidates().registry, canRead: (source: MaterialSource) => this.deps.canRead(source) };
        const pages = detail.pages.some(page => page.status === 'saved');
        const frozenMeeting = version ? await meetingDetail(meetingContext, material, version.content.materialSource ?? null, pages) : null;
        const meeting = await meetingDetail(meetingContext, material, undefined, pages);
        const candidates = version ? await materialCandidates(context.repos, context.owner,
          { workspaceId: context.workspaceId, kind: 'noteVersion', id: version.id, noteId }, this.deps.candidates()) : [];
        return { workspaceBinding: binding, ...detail, meeting, frozenMeeting, candidates };
      });
    }
    if (kind === 'original') {
      const noteId = String(input.noteId ?? '');
      await this.checkAccess(noteId);
      return { workspaceBinding: binding, ...await this.deps.handwriting.original(noteId, Number(input.pageNo)) as object };
    }
    const limit = Number(input.limit ?? 20), offset = Number(input.offset ?? 0);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) throw new Error('资料分页参数无效。');
    const result = await this.deps.repos().notes.materialList({ query: input.query ? text(input.query, 300) : undefined,
      status: input.status ? String(input.status) : undefined, limit, offset },
      this.deps.sqlite() ? source => this.deps.canRead(source) : undefined);
    return { workspaceBinding: binding, ...result, items: result.items.map(row => ({ id: row.id, title: row.title, status: row.status, origin: row.origin, pages: row.pages,
      updatedAt: row.updated_at, draftRevision: row.material?.revision ?? 0, sourceKind: row.material?.source.kind ?? 'handwriting', materialType: row.material?.source.type ?? 'images',
      latest: row.latest ? { id: row.latest.id, version: row.latest.version, status: row.latest.status, docUrl: row.latest.doc_url, verifiedAt: row.latest.verified_at, verifyResult: row.latest.verify_result } : null })) };
  }

  async execute({ repos, owner }: { repos: Repos; owner: string }, ref: ObjectRef, params: Record<string, unknown>,
    dispatch: (change: Record<string, unknown>, target: SourceTarget) => Promise<unknown>) {
    return this.deps.handwriting.withCurrentMaterial(ref.noteId!, async () => {
      await this.checkAccess(ref.noteId!, true);
      return executeCandidate(repos, owner, ref, params, dispatch, async (noteId, versionId) => {
        if ((await this.deps.handwriting.inspectTrust(noteId, versionId)).currentValidity !== 'matches') {
          throw new Error('原文版本已变更或无法核验。');
        }
      }, this.deps.candidates());
    });
  }

  async checkTarget({ repos, owner, workspaceId }: { repos: Repos; owner: string; workspaceId: string },
    noteId: string, input: Record<string, unknown>) {
    const sources = this.deps.candidates();
    const candidate = await readNoteObject(repos, owner, { workspaceId, kind: 'candidateAction',
      id: String(input.candidateId ?? ''), noteId, versionId: String(input.versionId ?? '') }, sources);
    if (!candidate.facts.needsTargetCheck && !candidate.facts.executable) throw new Error('请先审核当前版本并补齐候选资料。');
    await sources.bind(candidate.facts.parameters as Record<string, unknown>);
    return { checked: true };
  }

  /**
   * memo_save as a staged operation: create (CLI) is recorded the moment the
   * platform returns a document id, so a retry resumes from the read-back
   * instead of creating a second document. Outcome-unknown attempts are never
   * auto-retried; they require reconciliation first.
   */
  async saveMemo(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown> {
    const topic = text(args.topic, 200);
    const content = text(args.content);
    const source = text(args.source ?? `事项 ${item.id}`, 500);
    const operationId = `memo:${item.id}:${hash(`${topic}\n${content}`)}`;
    return this.deps.gate(operationId, async () => {
      let { created, row: operation } = await this.deps.operations.stageWithId(operationId, item, 'memo.save_doc', { topic, contentHash: hash(content) });
      if (!created && this.deps.config().mode === 'feishu' && operation.receipt?.demo === true && !operation.receipt.docId) {
        await this.deps.repos().operations.update(operationId, { status: 'failed', receipt: null });
        ({ created, row: operation } = await this.deps.operations.stageWithId(operationId, item, 'memo.save_doc', { topic, contentHash: hash(content) }));
      }
      if (!created) {
        if (operation.status === 'succeeded') {
          const memo = await this.deps.repos().memos.get(operationId);
          return {
            operationId,
            reused: true,
            message: '此备忘此前已保存，未重复创建文档。',
            docUrl: memo?.doc_url ?? operation.receipt?.docUrl ?? null,
          };
        }
        if (operation.status === 'unknown') {
          throw new Error('上次保存的结果未知（超时或响应丢失）；请先核对配置的目录或知识库是否已生成文档，确认后再继续，不会自动重试。');
        }
      }
      const live = this.deps.config().mode === 'feishu';
      try {
        let external: { docId: string | null; url: string | null; revision: string | null; warnings: string[] } = {
          docId: (operation.receipt?.docId as string | undefined) ?? null,
          url: (operation.receipt?.docUrl as string | undefined) ?? null,
          revision: null,
          warnings: [],
        };
        if (live && !external.docId) {
          requiredNoteParent(this.deps.config());
          external = await this.deps.operations.perform(operationId, () => this.deps.feishu.createMemoDocument(item, topic, content));
        }
        if (external.docId && live) {
          const readback = await this.deps.feishu.readMemoDocument(external.docId);
          external = { ...external, revision: readback.revision };
        }
        const memo = await this.deps.repos().memos.insert({
          id: operationId,
          work_item_id: item.id,
          topic,
          content,
          doc_url: external.url,
          doc_id: external.docId,
          doc_revision: external.revision,
          source,
          occurred_on: new Date().toISOString().slice(0, 10),
        });
        await this.deps.repos().operations.update(operationId, {
          status: 'succeeded',
          receipt: { docId: external.docId, url: external.url, revision: external.revision, warnings: external.warnings, memoId: memo.id, demo: !live },
        });
        await this.deps.repos().workItems.update(item.id, {
          result_ref: { operationId, docUrl: external.url, demo: !live },
        });
        return {
          operationId,
          docUrl: external.url,
          demo: !live,
          message: live && external.docId ? '备忘已保存为飞书文档并回读确认。' : '演示模式：备忘已入业务账本，未创建飞书文档。',
        };
      } catch (error) {
        await this.deps.operations.fail(operationId, error);
        throw error;
      }
    });
  }

  /**
   * Execute selected candidate actions from an approved note version (P34).
   * Content approval and action authorization stay separate records; the
   * version must be approved AND still match the live document.
   */
  adopt(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown> {
    return this.deps.handwriting.withCurrentMaterial(String(args.noteId ?? ''), () => this.deps.gate(`note-actions:${String(args.noteId ?? '')}`, () => this.adoptBound(item, args)));
  }

  async adoptBound(item: WorkItemRow, args: Record<string, unknown>, target?: SourceTarget): Promise<unknown> {
    const noteId = String(args.noteId ?? '');
    const note = await this.deps.repos().notes.getNote(noteId);
    if (!note) throw new Error('笔记不存在。');
    const trust = await this.deps.handwriting.inspectTrust(noteId, String(args.versionId ?? ''));
    const version = trust.version;
    const versionId = version.id;
    const instruction = String(args.instruction ?? '').trim();
    if (!instruction) throw new SourcePreparationError('执行笔记行动需要本人明确的指令依据（instruction）；审核通过不等于行动授权。');
    if (version.status !== 'approved') {
      throw new SourcePreparationError(`只有本人已审核通过的版本才能执行行动（当前 ${version.status}）；请先在飞书审核卡批准具体版本。`);
    }
    const approval = (await this.deps.repos().notes.decisionsOf(noteId)).find(decision => decision.version_id === versionId && decision.decision === 'approve' && decision.fingerprint === version.fingerprint);
    if (!approval || approval.reviewer_open_id !== this.deps.config().ownerOpenId) throw new SourcePreparationError('此版本没有当前主人对确切内容的审核凭证；请重新发布并由当前主人审核。');
    // Re-verify the live document still matches the approved fingerprint:
    // edited or unverifiable content never silently becomes execution params.
    if (trust.currentValidity === 'unknown') throw new SourcePreparationError(`无法核验文档当前内容（${trust.reason}）；暂不执行，请稍后再试。`);
    if (trust.currentValidity !== 'matches') {
      throw new SourcePreparationError('文档内容与已审核版本不一致（已修改）；旧批准不覆盖新内容，请先重新发布候选并审核。');
    }
    const derived = noteDerivedContent(version);
    if (derived.derivedStatus === 'needs_rebuild') throw new SourcePreparationError('当前版本的结构化候选尚未重建或缺少同源证明；请重新整理当前文档并审核新候选，不能执行旧版本行动。');
    const candidates = (Array.isArray(derived.candidates) ? derived.candidates : []) as NoteCandidate[];
    const requestedIds = Array.isArray(args.candidateIds) ? args.candidateIds.map(String) : [];
    const wanted = [...new Set(requestedIds.length ? requestedIds.map(id => candidates.findIndex((candidate, index) => (candidate.id ?? `legacy-${version.version}-${index}`) === id)) : Array.isArray(args.indexes) ? (args.indexes as number[]).map(Number) : [])];
    if (wanted.length === 0) throw new SourcePreparationError('需要提供所选 candidateIds 或 indexes。');
    const links = await this.deps.repos().notes.actionLinks(noteId);
    const results = [];
    for (const index of wanted) {
      let candidate = candidates[index];
      if (!candidate?.summary) {
        results.push({ index, ok: false, error: `候选 ${index} 不存在或无摘要。` });
        continue;
      }
      const candidateId = candidate.id ?? `legacy-${version.version}-${index}`;
      let linked = links.find(link => link.candidate_id === candidateId);
      const operationId = linked?.operation_id ?? noteOperationKey(noteId, version.version, candidateId, index);
      const previous = await this.deps.repos().operations.get(operationId);
      const unknowns = candidateUnknowns(candidate, index, Array.isArray(derived.unknowns) ? derived.unknowns : []);
      const requestedClarification = Array.isArray(args.clarifications) ? args.clarifications.find((entry: any) => entry?.index === index) as Record<string, any> | undefined : undefined;
      // Once an operation is recorded, its intent is immutable even when the
      // remote acknowledgement arrived before a local projection failed. The
      // action gate also prevents two concurrent clarifications from racing.
      if (previous && requestedClarification && !isDeepStrictEqual(requestedClarification, previous.params.clarification)) {
        results.push({ index, ok: false, error: '该候选已按原澄清记录执行意图，不能在重试中改写；请先按原参数恢复并核对已有对象，再明确修改对象或整理新版本。' });
        continue;
      }
      const clarification = previous ? previous.params.clarification as Record<string, any> | undefined : requestedClarification;
      if (unknowns.length) {
        const resolutions = Array.isArray(clarification?.resolutions) ? clarification.resolutions : [];
        if (!clarification?.resolved?.summary || unknowns.some(unknown => !resolutions.some((r: any) => r?.unknown === unknown && typeof r.answer === 'string' && r.answer.trim()))) {
          results.push({ index, ok: false, error: `候选 ${index} 含未澄清疑点：${unknowns.join('、')}；请提供逐项答案及 resolved 行动字段。` });
          continue;
        }
        const resolved = clarification.resolved;
        candidate = { ...candidate, summary: text(resolved.summary, 500),
          due: resolved.due == null ? undefined : text(resolved.due, 100),
          start: resolved.start == null ? undefined : text(resolved.start, 100),
          end: resolved.end == null ? undefined : text(resolved.end, 100) };
        if (!!candidate.start !== !!candidate.end) { results.push({ index, ok: false, error: '澄清后的时间块需要完整开始和结束时间。' }); continue; }
      }
      const parameters = candidateParameters(candidate);
      const destination = target && candidateDestination(target, this.deps.config().timeZone);
      const parametersFingerprint = candidateFingerprint(parameters, destination);
      if (target && previous && (previous.params.parametersFingerprint !== parametersFingerprint
          || !previous.params.sourceTarget || !isDeepStrictEqual(previous.params.destination, destination))) {
        throw new Error('已有操作缺少与该授权一致的原目标，请核对原回执。');
      }
      const fixed = target ? { _sourceTarget: previous?.params.sourceTarget ?? target } : {};
      // Upgraded notes may have an operation but no material relationship yet.
      // Recover the link from its original version and grant, never this version.
      if (!linked && previous) {
        try {
          const original = await this.deps.repos().notes.getVersion(String(previous.params.versionId ?? ''));
          const originalIndex = previous.params.index;
          const originalCandidate = original && noteDerivedContent(original).candidates?.[originalIndex];
          if (!original || original.note_id !== noteId || previous.params.noteId !== noteId || !Number.isInteger(originalIndex)
            || !originalCandidate || (originalCandidate.id ?? `legacy-${original.version}-${originalIndex}`) !== candidateId) {
            throw new Error('原行动缺少一致的资料版本及候选依据；请先核对原回执，不建立新授权。');
          }
          const family = ['calendar.create', 'wecom_calendar.create'].includes(previous.action) ? 'calendar' : 'task';
          const recovered = candidateCreation(previous, family, { _authorization: { noteId, versionId: original.id, index: originalIndex } });
          if (!recovered) throw new Error('原行动记录已变化，请重新核对。');
          linked = await this.deps.repos().notes.linkAction({ note_id: noteId, candidate_id: candidateId, operation_id: operationId, version_id: original.id,
            parameters: candidateParameters(previous.params.request ?? { ...originalCandidate, ...previous.params.clarification?.resolved }),
            authorization_record: (previous.params.request?._authorization ?? recovered.args._authorization) as Record<string, unknown> });
        } catch (error) { results.push({ index, candidateId, ok: false, operationId, error: (error as Error).message }); continue; }
      }
      // Cross-version identity only links the object. It does not carry an
      // old grant onto new text, a new sort order, or different parameters.
      if (linked && linked.version_id !== versionId && previous) {
        if (previous.status === 'succeeded') {
          results.push({ index, candidateId, ok: true, reused: true, operationId, receipt: previous.receipt,
            changeProposal: materialFingerprint(linked.parameters) === materialFingerprint(parameters) ? null : { previous: linked.parameters, proposed: parameters },
            message: '此候选已有成功对象；已保留关联。参数变化仅作为建议，需要另行明确授权修改原对象。' });
        } else results.push({ index, candidateId, ok: false, operationId, error: '旧版本行动尚未明确完成；请先按原授权核对或恢复，不以新版本重建对象。' });
        continue;
      }
      // Recovering the same candidate keeps the original grant and entry.
      // Current content, version and owner are still verified above; new wording
      // is a request to recover its receipt, not a replacement authorization.
      const authorization = previous?.params.request?._authorization ?? { noteId, versionId, candidateId, index, instruction: previous?.params.instruction ?? instruction, owner: this.deps.config().ownerOpenId,
        sourceSessionId: previous?.params.sourceSessionId ?? item.parent_session_id, sourceQuote: candidate.sourceQuote, parametersFingerprint, ...(destination && { destination }), ...(clarification ? { clarification } : {}) };
      try {
        if (!target && !linked) await this.deps.repos().notes.linkAction({ note_id: noteId, candidate_id: candidateId, operation_id: operationId, version_id: versionId, parameters, authorization_record: authorization });
        if (candidate.start && candidate.end) {
          const created = (await this.deps.calendarCreate(item, { ...parameters, ...fixed, timeZone: previous?.params.timeZone, _authorization: authorization }, operationId)) as { eventId?: string; url?: string | null };
          results.push({ index, candidateId, ok: true, kind: 'calendar', sourceQuote: candidate.sourceQuote ?? null, ...(created as object) });
        } else {
          const created = await this.deps.taskCreate(item, {
            ...parameters, ...fixed,
            _operationId: operationId,
            _instruction: previous?.params.instruction ?? instruction,
            _authorization: authorization,
          });
          results.push({ index, candidateId, ok: true, kind: 'task', sourceQuote: candidate.sourceQuote ?? null, dueRaw: candidate.due ?? null, ...(created as object) });
        }
      } catch (error) {
        results.push({ index, ok: false, error: (error as Error).message });
      }
    }
    const failed = results.filter(r => !r.ok).length;
    const reused = results.filter(r => r.ok && 'reused' in r && r.reused).length;
    const proposals = results.filter(r => 'changeProposal' in r && r.changeProposal).length;
    return {
      noteId,
      versionId,
      executed: results.length - failed,
      failed, reused, proposals,
      results,
      message: `已处理 ${results.length - failed} 项：${reused} 项返回已有对象，${proposals} 项仅提出参数变更建议；${failed} 项未执行。变更建议需要另行明确授权修改原对象，详见逐项回执。`,
    };
  }

  /**
   * Trusted note retrieval (P35): every reference is re-verified against the
   * live document before it may count as a confirmed fact; changed/unknown/
   * unreviewed states are labeled, never inherited by repetition.
   */
  async search(args: Record<string, unknown>): Promise<unknown> {
    const query = args.query ? text(args.query, 200) : '';
    const versions = await this.deps.repos().notes.versionsWithDecisions(30);
    const items = [];
    for (const row of versions) {
      if (await this.deps.repos().notes.isLocalMaterial(row.note_id)) continue;
      const content = noteDerivedContent(row);
      const transcript = String(content.transcript ?? '');
      const summary = String(content.summary ?? '');
      if (query && !(`${transcript}${summary}${row.note_id}`.includes(query))) continue;
      let validity: 'matches' | 'changed' | 'unknown' | 'unreviewed' = 'unreviewed';
      let unknownReason: string | null = null;
      try {
        const trust = await this.deps.handwriting.inspectTrust(row.note_id, row.id);
        validity = trust.currentValidity;
        if (validity === 'unknown') unknownReason = trust.reason;
      } catch (error) {
        validity = 'unknown';
        unknownReason = (error as Error).message;
      }
      items.push({
        noteId: row.note_id,
        version: row.version,
        versionId: row.id,
        reviewStatus: row.status,
        reviewedBy: row.reviewer_open_id ?? null,
        reviewedAt: row.decision_at ?? null,
        // matches = 可作为已确认事实引用；其他状态明确不得当作最新事实
        currentValidity: validity,
        ...(unknownReason ? { unknownReason } : {}),
        summary,
        derivedStatus: content.derivedStatus ?? 'ready',
        ...(content.derivedStatus === 'needs_rebuild' ? { missing: '当前版本的摘要/转写/候选尚未重建或缺少同源证明；请查看当前版本文档并重新整理。' } : {}),
        docUrl: row.doc_url,
        candidates: Array.isArray(content.candidates) ? content.candidates : [],
      });
      if (items.length >= 10) break;
    }
    // Tool outputs must be lossless JSON: strip any Date/undefined leakage
    // from raw SQL rows before handing the result to the model.
    const clean = JSON.parse(JSON.stringify({ count: items.length, items }));
    return {
      ...clean,
      message: '引用已按当前文档核验：仅 currentValidity=matches 的已审版本可作为已确认事实；已变更/无法核验/未审核一律明示，不因曾通过而继承。',
    };
  }
}

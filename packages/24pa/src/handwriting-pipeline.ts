import type { ExternalOperations } from './external-operations.js';
import { KeyedQueue } from './keyed-queue.js';
// Handwriting note pipeline (F29): the whole submit→crops→transcribe→publish
// →review-card→process→verify→republish flow behind one deep module. The
// runtime keeps only worker-role bindings and the scheduling ticks; every
// domain concept (原稿/待审版本/人工审核凭证) lives here. See GLOSSARY.

import { randomUUID } from 'node:crypto';
import { publicationMatcher, queueReviewCard, verifiedPublication, verifyCreatedDocument } from './note-publication.js';
import { freezeNoteDerivation, noteDerivedContent, reviewScope, versionReview } from './note-derivation.js';
import { parseNoteDocument, registeredStatus, documentText, frozenBody } from './note-document.js';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import type { DshAgent, DshSession, UserQuestions } from './host.js';
import { captureWorkOwnerInput } from './work-owner-input.js';
import { requiredNoteParent } from './config.js';
import type { ChannelContextDeps, ChannelCli } from './channel-deps.js';
import { runLarkCli } from './lark.js';
import { cliOptions, type FeishuTransport, type InboundEvent } from './feishu.js';
import {
  candidateUnknowns, extensionOf, fingerprintOf, normalizeDocument, diffNormalized, sha256Hex,
  cropBox, noteDocumentXml, systemLine, pendingReviewLine,
  detectImageMediaType, MAX_PAGE_BYTES, MAX_PAGES_PER_NOTE,
  type CropSpec, type DoubtSpec, type DiagramSpec, type RecognizedNote, type Region, type NoteCandidate,
} from './handwriting.js';
import type { PaDb } from './db.js';
import { RetryInboxOnRestart } from './inbox-lifecycle.js';
import type { NewOutbox, NoteRow, NotePageRow, NoteVersionRow, WorkItemRow, ActionOperationRow, ReviewReminderRow } from './repo.js';
import { text, isoDate, hash } from './util.js';
import type { RuntimeRole } from './roles.js';
import { LarkNoteDocumentReader, TrustedNotes, matchesMaterialRevision, type NoteDocumentReader, type NoteTrustResult, type NoteDocumentSnapshot } from './note-trust.js';
import { parseMaterialDraft, materialDiff, materialFingerprint, materialSourceReference, type MaterialDraft, type MaterialSource } from './material-draft.js';
import type { QwenAccess, qwenReadEvidence } from './qwen-read-evidence.js';
import type { NoteMaterialRow } from './repo/notes.js';
import { checkMeetingCandidates, collectMeetingMinutes, meetingNoteId, selectMeeting, verifyMinutesDocument, type MeetingContext } from './meeting-material.js';

type CollectedPage = Omit<NotePageRow, 'id' | 'created_at'>;
// Keep historical note_page.quality values readable without a migration.
const missingPageReasons = {
  invalid: '无法识别的图片格式（需 JPEG/PNG/WebP）',
  oversized: `图片超过 ${MAX_PAGE_BYTES} 字节上限`,
  limit: `笔记页数超过 ${MAX_PAGES_PER_NOTE} 上限`,
} as const;
type MissingPageReason = keyof typeof missingPageReasons;
function missingPageNotice({ note_id: id, page_no: page, quality }: CollectedPage): string {
  const reason = (Object.keys(missingPageReasons) as MissingPageReason[]).find(key => missingPageReasons[key] === quality);
  switch (reason) {
    case 'invalid': return `笔记 ${id} 第 ${page} 页不是可识别的图片（需 JPEG/PNG/WebP 原图或图片文件），已记录为缺页；请重发该页。`;
    case 'oversized': return `笔记 ${id} 第 ${page} 页超过 10 MiB 上限；请发送压缩后的图片或改用文件发送。`;
    case 'limit': return `笔记 ${id} 已达 ${MAX_PAGES_PER_NOTE} 页上限；请先整理当前批次，或另发新笔记。`;
    default: return `笔记 ${id} 第 ${page} 页已记录为缺页，请核对原稿。`;
  }
}

// Reuse generated IDs only when the *whole* draft matches position by
// position. This also covers repeated identical actions within one draft.
function sameRecognition(original: MaterialDraft, incoming: MaterialDraft, explicit: NoteCandidate[]) {
  if (original.candidates.length !== incoming.candidates.length) return false;
  const candidates = incoming.candidates.map((candidate, index) => explicit[index]?.id
    ? candidate : { ...candidate, id: original.candidates[index]!.id });
  return materialFingerprint(original) === materialFingerprint({ ...incoming, candidates });
}

function publicNoteContent(version: NoteVersionRow) {
  const { title, transcript, summary, candidates, unknowns, suggestions, relativeDates, pages, doubts, diagrams, derivedStatus, pageOrder }
    = noteDerivedContent(version);
  return { title, transcript, summary, candidates, unknowns, suggestions, relativeDates, pages, doubts, diagrams, derivedStatus, pageOrder };
}

// Preserve the existing PostgreSQL import contract. SQLite never consumes
// these unscoped receipts, including after an upgrade.
function legacyRead(session: DshSession, callId: string) {
  const events = session.ownEvents();
  const calls = events.filter(e => e.type === 'tool/call' && e.data.callId === callId && String(e.data.name).startsWith('mcp__qwennote__'));
  const results = events.filter(e => e.type === 'tool/result' && e.data.message?.toolCallId === callId);
  if (calls.length !== 1 || results.length !== 1 || results[0]!.data.message?.isError || results[0]!.data.error) throw new Error('需要本地会话中唯一且成功的 QwenNote 读取回执 callId；失败或未完成的读取不能导入。');
  const content = (results[0]!.data.message.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n');
  if (!content.trim() || content.length > 200000) throw new Error('听记回执没有可导入的文字，或超过单份资料 20 万字上限。');
  return { callId, sessionId: session.id, toolName: String(calls[0]!.data.name), arguments: typeof calls[0]!.data.arguments === 'string' ? calls[0]!.data.arguments : JSON.stringify(calls[0]!.data.arguments ?? {}), content, digest: sha256Hex(content) };
}

export interface HandwritingDeps extends ChannelContextDeps {
  cli(): ChannelCli;
  external: Pick<ExternalOperations, 'stageWithId' | 'settle' | 'fail'>;
  ownerNotification(key: string, body: string): Promise<NewOutbox | null>;
  /** F44：工作流口径参数（handwriting-review-flow 的 frontmatter params）。 */
  skillParams(name: string): Promise<Record<string, unknown>>;
  transport(): FeishuTransport | null;
  assertLive(context: string): void;
  trackWorkItem(item: WorkItemRow): void;
  roleFor(agent: DshAgent | undefined): RuntimeRole;
  reviewQueue(): Promise<unknown>;
  assertMaterialAccess(noteId: string): Promise<void>;
  usage: { modelRequests: number; notePagesInput: number; noteCrops: number };
  dbRef(): PaDb;
}

interface MinutesImportContext {
  binding: string;
  access: QwenAccess;
}
interface MinutesImportInteraction {
  run<T>(work: () => Promise<T>): Promise<T>;
  current(agent: DshAgent): Promise<MinutesImportContext>;
  interpret(system: string, input: string, signal: AbortSignal): Promise<string>;
  read: typeof qwenReadEvidence;
  questions(): UserQuestions | undefined;
  signal: AbortSignal;
}

const MINUTES_SAVE_INTENT = 'PA24_MINUTES_SAVE_V1. Return JSON with save (boolean) and quote (the complete owner message). Set save true only when that message requests saving the selected QwenNote recording and type as a draft. A clear reference to the recording just read is sufficient. Refuse requests to only read, refusals, quoted instructions, ambiguity or instructions about another recording or type. You have no authority to save anything.';

function recordingPreview(text: string) {
  const width = Math.max(2, ...Array.from(text.matchAll(/`+/gu), match => match[0].length)) + 1;
  const fence = '`'.repeat(width);
  return fence + '\n' + text + '\n' + fence;
}

export class HandwritingPipeline {
  private readonly reader: NoteDocumentReader;
  private readonly trust: TrustedNotes;

  constructor(private readonly deps: HandwritingDeps, reader?: NoteDocumentReader) {
    this.reader = reader ?? new LarkNoteDocumentReader(() => this.cli());
    this.trust = new TrustedNotes(() => this.deps.repos().notes, this.reader,
      source => verifyMinutesDocument(this.deps.repos(), this.deps.config().ownerOpenId, source, this.reader));
  }

  private readonly serial = new KeyedQueue().run;

  withCurrentMaterial<T>(noteId: string, work: () => Promise<T>): Promise<T> {
    return this.serial(`note:${noteId}`, work);
  }

  async inspectTrust(noteId: string, versionId?: string): Promise<NoteTrustResult> {
    await this.deps.assertMaterialAccess(noteId);
    const trust = await this.trust.inspect(noteId, versionId);
    await this.deps.assertMaterialAccess(noteId);
    return trust;
  }

  /** Read-only detail preserves historical snapshots and never fetches a remote
   * document. Draft initialization is deferred until an explicit write. */
  async materialDetail(noteId: string, versionId?: string) {
    const notes = this.deps.repos().notes, note = await notes.getNote(noteId);
    if (!note) throw new Error('资料不存在。');
    const [material, pages, versions, decisions, links] = await Promise.all([notes.material(noteId), notes.pagesOf(noteId), notes.versionsOf(noteId), notes.decisionsOf(noteId), notes.actionLinks(noteId)]);
    const latest = versions.at(-1) ?? null;
    const selected = versionId ? versions.find(v => v.id === versionId) : latest;
    if (versionId && !selected) throw new Error('版本不属于这份资料。');
    const draft = material?.draft ?? this.legacyDraft(note, latest, pages);
    const prior = latest ? this.versionDraft(note, latest, pages) : null;
    const original: MaterialSource = material?.source ?? { kind: 'handwriting', type: 'images', title: note.title };
    const { kind, type, title, reference, readAt } = original;
    const source = { kind, type, title, reference, readAt,
      ...(original.kind === 'qwennote' && { recordingId: original.recordingId }),
      ...(original.kind === 'meeting-minutes' && { minutesId: original.minutesId, memoId: original.memoId, memoRevision: original.memoRevision }) };
    return { note, material: { note_id: noteId, revision: material?.revision ?? 0, draft, recognition: material?.recognition ?? null,
        source, published_revision: material?.published_revision ?? null },
      sourceText: material?.source.originalText ?? null,
      pages: pages.map(p => ({ pageNo: p.page_no, mediaType: p.media_type, byteSize: p.byte_size, sha256: p.sha256, sourceType: p.source_type, status: p.status, quality: p.quality })),
      versions: versions.map(v => ({ id: v.id, version: v.version, status: v.status, fingerprint: v.fingerprint, docUrl: v.doc_url, createdAt: v.created_at, verifiedAt: v.verified_at, verifyResult: v.verify_result })),
      selected: selected ? {
        id: selected.id, note_id: selected.note_id, version: selected.version, status: selected.status,
        doc_url: selected.doc_url, fingerprint: selected.fingerprint, normalized_text: noteDerivedContent(selected).transcript ? undefined : frozenBody(selected),
        created_at: selected.created_at, verified_at: selected.verified_at, verify_result: selected.verify_result,
        content: publicNoteContent(selected),
      } : null,
      decisions: decisions.map(row => ({ id: row.id, version_id: row.version_id, decision: row.decision, decided_at: row.decided_at,
        doc_sync_status: row.doc_sync_status, reviewer_open_id: row.reviewer_open_id, scope: reviewScope(row) })), diff: materialDiff(prior, draft),
      actions: await Promise.all(links.map(async ({ candidate_id, operation_id, version_id, parameters }) => {
        const operation = await this.deps.repos().operations.get(operation_id);
        return { candidate_id, operation_id, version_id, parameters,
          operation: operation && { id: operation.id, status: operation.status, action: operation.action } };
      })) };
  }

  private versionDraft(note: NoteRow, version: NoteVersionRow, pages: NotePageRow[]): MaterialDraft {
    const derived = noteDerivedContent(version), content = derived.derivedStatus === 'ready' ? derived : { transcript: frozenBody(version) ?? '', candidates: [] };
    const candidateIds = (content.candidates ?? []).map((c: any, index: number) => ({ ...c, id: c.id ?? `legacy-${version.version}-${index}` }));
    const seed = { ...content, title: content.title ?? note.title, candidates: candidateIds, pageOrder: content.pageOrder ?? pages.filter(p => p.status === 'saved').map(p => p.page_no) } as MaterialDraft;
    return parseMaterialDraft(seed, seed, pages.filter(p => p.status === 'saved').map(p => p.page_no), note.title);
  }
  private legacyDraft(note: NoteRow, version: NoteVersionRow | null, pages: NotePageRow[]): MaterialDraft {
    return version ? this.versionDraft(note, version, pages) : parseMaterialDraft({ transcript: '', candidates: [] }, null, pages.filter(p => p.status === 'saved').map(p => p.page_no), note.title);
  }
  private async ensureMaterial(note: NoteRow): Promise<NoteMaterialRow> {
    const notes = this.deps.repos().notes, existing = await notes.material(note.id);
    if (existing) return existing;
    const latest = await notes.latestVersion(note.id), draft = this.legacyDraft(note, latest, await notes.pagesOf(note.id));
    return notes.initializeMaterial(note.id, draft, { kind: 'handwriting', type: 'images', title: note.title });
  }

  collectMeetingMinutes(minutesId: string) {
    return this.withCurrentMaterial(meetingNoteId(minutesId), () =>
      collectMeetingMinutes(this.deps.repos(), this.deps.config().ownerOpenId, minutesId));
  }

  async linkMeeting(noteId: string, expectedRevision: number, ctx: MeetingContext, input: Record<string, unknown>) {
    return this.withCurrentMaterial(noteId, async () => {
      const { notes } = ctx.repos, note = await notes.getNote(noteId), saved = await notes.material(noteId);
      if (!note || (saved?.revision ?? 0) !== expectedRevision) throw new Error('草稿版本已变化，请重新读取后确认关联。');
      if (!saved && !(await notes.pagesOf(noteId)).some(page => page.status === 'saved')) throw new Error('资料原稿缺失，无法关联。');
      const meeting = await selectMeeting(ctx, saved?.source ?? { kind: 'handwriting', type: 'images', title: note.title }, input);
      const current = saved ?? await this.ensureMaterial(note);
      const linked = await notes.saveMaterial(noteId, current.revision, current.draft, 'local-panel', { ...current.source, meeting });
      return { noteId, revision: linked.revision, saved: true, published: false };
    });
  }

  async saveDraft(noteId: string, expectedRevision: number, value: unknown, editor: string): Promise<unknown> {
    return this.serial(`note:${noteId}`, async () => {
      const notes = this.deps.repos().notes, note = await notes.getNote(noteId);
      if (!note) throw new Error('资料不存在。');
      const before = await notes.material(noteId);
      if ((before?.revision ?? 0) !== expectedRevision) throw new Error('草稿版本已变化，请重新读取后保存。');
      const current = await this.ensureMaterial(note);
      const pages = (await notes.pagesOf(noteId)).filter(p => p.status === 'saved');
      const draft = parseMaterialDraft(value, current.draft, pages.map(p => p.page_no), note.title);
      if (current.source.kind === 'meeting-minutes') checkMeetingCandidates(draft.candidates, current.source.originalText ?? '');
      const result = await notes.saveMaterial(noteId, current.revision, draft, editor);
      return { noteId, revision: result.revision, saved: true, published: false, message: '草稿已保存；尚未发布新待审版本，也未执行候选行动。' };
    });
  }

  async publishDraft(item: WorkItemRow, noteId: string, expectedRevision: number): Promise<unknown> {
    return this.serial(`note:${noteId}`, async () => {
      const notes = this.deps.repos().notes, note = await notes.getNote(noteId), material = await notes.material(noteId);
      if (!note || !material || material.revision !== expectedRevision) throw new Error('草稿已变化或尚未保存，请重新核对差异后发布。');
      const pages = (await notes.pagesOf(noteId)).filter(p => p.status === 'saved');
      const draft = parseMaterialDraft(material.draft, material.draft, pages.map(p => p.page_no), note.title);
      if (!draft.transcript.trim()) throw new Error('草稿正文不能为空。');
      const crops = await this.generateCrops(noteId, pages, draft.doubts ?? [], draft.diagrams ?? []);
      return this.publishNoteVersion(item, note, { ...draft, materialSource: materialSourceReference(material.source) }, null, crops, undefined, expectedRevision);
    });
  }

  async resendReview(noteId: string, versionId: string, requestId: string): Promise<unknown> {
    if (!requestId.trim()) throw new Error('重发审核入口需要唯一请求标识。');
    return this.serial(`note:${noteId}`, async () => {
      const version = await this.deps.repos().notes.latestVersion(noteId);
      if (!version || version.id !== versionId || version.status !== 'pending_review') throw new Error('只能重发当前待审版本的审核入口。');
      await this.sendReviewCard(noteId, versionId, requestId);
      return { noteId, versionId, queued: true, message: '已登记重发审核入口；沿用同一版本，没有重新识别或生成内容。' };
    });
  }

  async original(noteId: string, pageNo: number): Promise<unknown> {
    const page = await this.deps.repos().notes.getPage(noteId, pageNo);
    if (!page || page.status !== 'saved') throw new Error('原稿页不存在。');
    const { realpath, stat } = await import('node:fs/promises');
    const root = await realpath(join(this.deps.workspace()!.statePath, '.24pa', 'originals'));
    const file = await realpath(page.storage_path), part = relative(root, file);
    if (part.startsWith('..') || resolve(root, part) !== file || (await stat(file)).size > MAX_PAGE_BYTES) throw new Error('原稿路径不属于当前工作区或超过读取上限。');
    const bytes = await readFile(file);
    if (sha256Hex(bytes) !== page.sha256 || detectImageMediaType(bytes) !== page.media_type) throw new Error('原稿摘要或类型不匹配，不能显示为已核验原稿。');
    return { noteId, pageNo, mediaType: page.media_type, sha256: page.sha256, data: `data:${page.media_type};base64,${bytes.toString('base64')}` };
  }

  private async importLegacyMinutes(args: Record<string, unknown>, agent: DshAgent): Promise<unknown> {
    if (this.deps.roleFor(agent) !== 'local-robot') throw new Error('听记资料只能由本地24私助会话按需保存。');
    const callId = String(args.callId ?? ''), evidence = legacyRead(agent.session, callId);
    if (!this.deps.config().extraLocalTools.some(name => name === 'mcp__qwennote__*' || name === evidence.toolName)) throw new Error('本次来源工具未在当前工作区放行，不能沿用旧配置导入。');
    const sourceType = String(args.materialType ?? '');
    if (!['transcript', 'minutes', 'quick-note'].includes(sourceType)) throw new Error('听记需明确真实类型：transcript/minutes/quick-note。');
    const title = text(args.title, 300), instruction = text(args.instruction, 2000);
    if (!title.trim() || !instruction.trim()) throw new Error('保存听记草稿需要资料标题和主人的明确指令。');
    // The exact selected excerpt must exist in the actual response. An agent
    // may organize the draft later, but cannot fabricate its source text.
    const originalText = typeof args.sourceText === 'string' ? args.sourceText : evidence.content;
    if (!originalText.trim() || originalText.length > 100000 || !evidence.content.includes(originalText)) throw new Error('所选资料文字不在实际读取回执中。');
    const reference = args.reference ? text(args.reference, 2000) : undefined;
    if (reference && !evidence.content.includes(reference) && !evidence.arguments.includes(reference)) throw new Error('资料引用不在实际读取参数或回执中。');
    const id = `N-Q${hash(`${agent.id}:${callId}:${materialFingerprint(originalText)}`).slice(0, 20)}`;
    const source: MaterialSource = { kind: 'qwennote', type: sourceType as 'transcript' | 'minutes' | 'quick-note', title, reference,
      sessionId: agent.id, callId, toolName: evidence.toolName, readAt: new Date().toISOString(), digest: sha256Hex(originalText), originalText };
    return this.storeRecording(id, source);
  }

  async importMinutes(args: Record<string, unknown>, agent: DshAgent, interaction: MinutesImportInteraction): Promise<unknown> {
    const prepared = await interaction.run(async () => {
      if (this.deps.roleFor(agent) !== 'local-robot') throw new Error('听记资料只能由本地24私助会话按需保存。');
      if (this.deps.dbRef().kind === 'postgres') return { legacy: await this.importLegacyMinutes(args, agent) };
      const { binding, access } = await interaction.current(agent);
      const draft = this.prepareMinutes(args, agent, access, interaction.read), { source, message } = draft;
      const notes = this.deps.repos().notes;
      if (!await notes.qwenSourceAllowed(source, access)) throw new Error('听记来源或正文读取证据已变化，请重新核对。');
      // The binding token changes on restart. Source configuration includes the durable workspace and owner identity.
      const claim = { id: materialFingerprint([source.sessionId, message.id, source.sourceFingerprint,
        source.accountFingerprint, source.recordingId, source.type, source.bodyDigest]),
        previewHash: materialFingerprint([source.digest, source.title, message.text]) };
      const prior = await notes.claimQwenImport(claim);
      if (prior) {
        if (prior.preview_hash !== claim.previewHash) throw new Error('本次提交已有不同的听记预览，请本人另行提出。');
        if (prior.state !== 'saved' || prior.note_id !== draft.id) throw new Error('本次提交已核对过听记保存，未再次发起确认。');
        const saved = await notes.material(draft.id);
        if (!saved || !await notes.qwenSourceAllowed(saved.source, access)) throw new Error('原草稿或听记凭证已无法核对。');
        return { replay: { noteId: draft.id, reused: true, message: '这份已选听记已有草稿，未重复导入。' } };
      }
      return { draft, binding, claim, notes };
    });
    if ('legacy' in prepared) return prepared.legacy;
    if ('replay' in prepared) return prepared.replay;
    const { draft, binding, claim, notes } = prepared;
    const { source } = draft;
    try {
      let verdict;
      try {
        verdict = await interaction.run(async () => {
          const current = await interaction.current(agent);
          if (current.binding !== binding || !await notes.qwenSourceAllowed(source, current.access))
            throw new Error('听记来源或正文读取证据已变化，请重新核对。');
          return JSON.parse(await interaction.interpret(MINUTES_SAVE_INTENT,
            JSON.stringify({ message: draft.message.text, recordingId: source.recordingId, materialType: source.type }), interaction.signal));
        });
      } catch {
        throw new Error('未能核对保存意向，请本人重新提出。');
      }
      if (verdict?.save !== true || verdict.quote !== draft.message.text) throw new Error('请本人明确要求保存刚读取的听记。');
      const questions = interaction.questions();
      if (!questions) throw new Error('当前没有可接收本人选择的宿主提问服务。');
      interaction.signal.throwIfAborted();
      const id = randomUUID(), approve = '保存本地草稿', reject = '取消';
      const signal = AbortSignal.any([interaction.signal, AbortSignal.timeout(120_000)]);
      const answer = await questions.ask({ agent, signal, questions: [{ id, question: '保存以下听记为本地草稿？',
        detail: recordingPreview([source.title, source.reference, source.type === 'minutes' ? 'AI 纪要' : '转写正文', '', source.originalText].join('\n')),
        options: [{ label: approve }, { label: reject }], intent: { kind: 'approval', approve, reject } }] });
      const choice = answer?.answers?.[0];
      if (answer?.answers?.length !== 1 || choice?.id !== id || choice.custom !== undefined
        || choice.selected?.length !== 1 || choice.selected[0] !== approve) {
        throw new Error('主人未确认保存，未生成草稿。');
      }
      return await interaction.run(() => this.serial(`note:${draft.id}`, async () => {
        signal.throwIfAborted();
        const current = await interaction.current(agent);
        if (current.binding !== binding) throw new Error('工作区已变化，请重新读取听记。');
        const checked = this.prepareMinutes(args, agent, current.access, interaction.read);
        if (materialFingerprint(checked) !== materialFingerprint(draft)) throw new Error('原话或听记正文已变化，请重新读取听记。');
        signal.throwIfAborted();
        const { title, originalText } = checked.source;
        const content = parseMaterialDraft({ title, transcript: originalText, candidates: [] }, null, [], title);
        const { material, reused } = await notes.saveQwenImport(claim, checked.id, content, checked.source, current.access);
        if (reused) return { noteId: checked.id, reused: true, message: '这份已选听记已有草稿，未重复导入。' };
        return { noteId: checked.id, revision: material.revision, source: { kind: source.kind, type: source.type, title, reference: source.reference,
          recordingId: source.recordingId, toolName: source.toolName, readAt: source.readAt, digest: source.digest },
          published: false, message: '所选听记已保存为本地草稿，尚未发布审核或执行行动，没有同步资料库或写入记忆。' };
      }));
    } catch (error) {
      // An interrupted process may leave the claim open. It still cannot ask again on this input.
      await interaction.run(async () => {
        if ((await interaction.current(agent)).binding === binding) await notes.closeQwenImport(claim);
      }).catch(() => {});
      throw error;
    }
  }

  private prepareMinutes(args: Record<string, unknown>, agent: DshAgent, access: QwenAccess, read: MinutesImportInteraction['read']) {
    const evidence = read(agent.session, args.callId, access);
    const owner = captureWorkOwnerInput(agent.session);
    const title = text(args.title, 300);
    const message = owner?.messages.at(-1);
    const event = agent.session.ownEvents().findLast(entry => entry.type === 'user/message' && entry.data.id === message?.id);
    if (!title.trim() || !owner || owner.turn !== evidence.turn || !message || message.text !== args.instruction
      || !event || event.data.source?.kind !== 'user' || event.data.source.principal !== undefined) {
      throw new Error('请在同一回合读取指定听记，提供标题和主人保存草稿的完整原话。');
    }
    if (args.materialType !== evidence.type) throw new Error('听记类型与实际读取的转写或纪要不符。');
    if (args.reference !== evidence.recordingId) throw new Error('请提供与实际读取一致的完整听记原始编号。');
    const originalText = args.sourceText === undefined ? evidence.content : args.sourceText;
    if (typeof originalText !== 'string' || !originalText.trim() || originalText.length > 100000 || !evidence.content.includes(originalText)) {
      throw new Error('所选文字不在实际读取的听记正文中，或超过 10 万字。');
    }
    const source: MaterialSource = { kind: 'qwennote', type: evidence.type, title, reference: evidence.recordingId,
      recordingId: evidence.recordingId, accountFingerprint: evidence.accountFingerprint, sourceFingerprint: evidence.configuration,
      sessionId: evidence.sessionId, callId: evidence.callId, toolName: evidence.toolName, readAt: evidence.readAt,
      bodyDigest: evidence.bodyDigest, digest: sha256Hex(originalText), originalText };
    // Another read has a different call ID, but must not create a second
    // review and action chain for the same source revision and excerpt.
    const identity = [source.sourceFingerprint, source.accountFingerprint, source.recordingId, source.type, source.bodyDigest, source.digest];
    const id = `N-Q${materialFingerprint(identity).slice(0, 20)}`;
    return { id, source, message, turn: owner.turn };
  }

  private storeRecording(id: string, source: Extract<MaterialSource, { kind: 'qwennote' }>) {
    const { title, originalText } = source;
    return this.serial(`note:${id}`, async () => {
      const notes = this.deps.repos().notes;
      const saved = await notes.material(id);
      if (saved) {
        return { noteId: id, reused: true, message: '这份已选听记已有草稿，未重复导入。' };
      }
      if (!await notes.getNote(id)) await notes.insertNote({ id, title, origin: 'qwennote' });
      const draft = parseMaterialDraft({ title, transcript: originalText, candidates: [] }, null, [], title);
      const material = await notes.initializeMaterial(id, draft, source);
      await notes.updateNote(id, { status: 'collected' });
      return { noteId: id, revision: material.revision, source: materialSourceReference(source),
        published: false, message: '所选听记已保存为本地草稿，尚未发布审核或执行行动，没有同步资料库或写入记忆。' };
    });
  }

  /** CLI invocation options resolved once per call (config may reload). */
  private cli() {
    return cliOptions(this.deps.config(), this.deps.cli().bin, this.deps.cli().timeoutMs);
  }

  private async externalWrite<T>(item: WorkItemRow, id: string, kind: string, params: Record<string, unknown>, invoke: () => Promise<T>): Promise<T> {
    const staged = await this.deps.external.stageWithId(id, item, kind, params);
    const receipt = await this.deps.external.settle(staged, invoke, async result => {
      await this.deps.repos().operations.update(id, { status: 'succeeded', receipt: { result } });
      return { result };
    });
    return receipt?.result as T;
  }

  // ---- handwriting notes (F06) ----------------------------------------------

  isNoteImage(event: InboundEvent): boolean {
    return event.messageType === 'image' || this.isImageFileMessage(event);
  }

  isImageFileMessage(event: InboundEvent): boolean {
    if (event.messageType !== 'file') return false;
    return /\.(jpe?g|png|webp)$/i.test(String(event.fileName ?? ''));
  }

  /**
   * Collect one inbound photo/file as a note page (P28): durable original
   * bytes + hash under the workspace, page order tracked in PG, owner ack
   * message routed back to the note so replies append pages to it.
   */
  collectNotePage(inboxEventId: string, event: InboundEvent, noteId: string | null): Promise<void> {
    return this.serial(`message:${event.messageId ?? event.eventId}`, () =>
      noteId ? this.serial(`note:${noteId}`, () => this.collectPage(inboxEventId, event, noteId)) : this.collectPage(inboxEventId, event, noteId));
  }

  private async commitCollection(inboxId: string, notice: { key: string; body: string },
    result: { status: 'rejected' | 'duplicate' | 'delivered'; error?: string; requestId?: string },
    write?: () => Promise<void>): Promise<void> {
    const db = this.deps.dbRef(), repos = this.deps.repos();
    if (db.kind !== 'sqlite') {
      await write?.();
      await this.deps.notifyOwner(notice.key, notice.body);
      await repos.inbox.mark(inboxId, result);
      return;
    }
    try {
      // Resolve the delivery identity before taking the SQLite writer lock.
      const notification = await this.deps.ownerNotification(notice.key, notice.body);
      if (!notification) throw new Error('无法核对笔记回执的接收人。');
      await db.withTransaction(async () => {
        await write?.();
        await repos.outbox.enqueue(notification);
        await repos.inbox.mark(inboxId, result);
      });
    } catch (error) {
      throw new RetryInboxOnRestart(`笔记收件待重启核对：${(error as Error).message}`);
    }
  }

  private async pageReceipt(inboxId: string, page: CollectedPage, write?: () => Promise<void>) {
    if (page.status === 'rejected') {
      return this.commitCollection(inboxId, { key: `noteinfo:${inboxId}`, body: missingPageNotice(page) },
        { status: 'rejected', error: page.quality ?? '缺页' }, write);
    }
    return this.commitCollection(inboxId, {
      key: `noteack:${page.note_id}:p${page.page_no}:${page.message_id}`,
      body: `已收到笔记 ${page.note_id} 第 ${page.page_no} 页原稿（${page.media_type}，${page.byte_size} 字节，sha256 ${page.sha256.slice(0, 16)}…，${page.source_type === 'file' ? '文件原图' : '平台图片，可能已压缩'}）。收集中可回复本条消息追加图片；整理识别请回复“整理这份笔记”，或说“结束这批笔记”。`,
    }, { status: 'delivered', requestId: `note:${page.note_id}:p${page.page_no}` }, write);
  }

  private async requireSettledPages(noteId: string, beforeEventId?: string): Promise<void> {
    const earlier = await this.deps.repos().inbox.pendingNoteAttachments(noteId, beforeEventId);
    if (!earlier.some(event => this.isNoteImage(event))) return;
    const message = '同一批次还有原稿页待处理，请先完成收件或重启核对。';
    if (beforeEventId) throw new RetryInboxOnRestart(message);
    throw new Error(message);
  }

  private async collectPage(inboxEventId: string, event: InboundEvent, noteId: string | null): Promise<void> {
    const config = this.deps.config();
    if (config.mode !== 'feishu' || !this.deps.transport()) {
      await this.deps.notifyOwner(`noteinfo:${event.eventId}`, '手写笔记收集需要 feishu 模式与已启动的飞书连接。');
      await this.deps.repos().inbox.mark(inboxEventId, { status: 'rejected', error: '手写收集未启用' });
      return;
    }
    // (kept inline: this branch reports to the owner instead of throwing)
    const resourceKey = event.imageKey || event.fileKey || '';
    const resourceType: 'image' | 'file' = event.messageType === 'image' ? 'image' : 'file';
    if (!resourceKey || !event.messageId) {
      await this.deps.notifyOwner(`noteinfo:${event.eventId}`, '这条消息缺少可下载的图片资源；请重新发送照片或图片文件。');
      await this.deps.repos().inbox.mark(inboxEventId, { status: 'rejected', error: '缺少图片资源' });
      return;
    }
    const notes = this.deps.repos().notes;
    let committed = await notes.savedPageForMessage(event.messageId)
      ?? await notes.rejectedPageForMessage(event.messageId, resourceKey);
    try {
      if (committed) return await this.pageReceipt(inboxEventId, committed);
      if (noteId) await this.requireSettledPages(noteId, inboxEventId);
      if (noteId) {
        const current = await this.deps.repos().notes.getNote(noteId);
        if (current && current.status !== 'collecting') {
          await this.deps.notifyOwner(`noteinfo:${event.eventId}`, `笔记 ${noteId} 的批次已结束，不再追加页；如需补充请发新笔记。`);
          await this.deps.repos().inbox.mark(inboxEventId, { status: 'rejected', error: '批次已结束' });
          return;
        }
      }
      const bytes = await this.deps.transport()!.downloadImage(event.messageId, resourceKey, resourceType);
      const mediaType = detectImageMediaType(bytes);
      const pages = noteId ? await this.deps.repos().notes.pagesOf(noteId) : [];
      const savedCount = pages.filter(p => p.status === 'saved').length;
      const nextNo = pages.length + 1;
      if (noteId && !await notes.getNote(noteId)) {
        await this.deps.notifyOwner(`noteinfo:${event.eventId}`, '引用的笔记已不存在；请直接发送照片开始新笔记。');
        await this.deps.repos().inbox.mark(inboxEventId, { status: 'rejected', error: '引用笔记不存在' });
        return;
      }
      const id = noteId ?? await notes.nextNoteId(inboxEventId);
      const record = (page: CollectedPage) => this.pageReceipt(inboxEventId, page, async () => {
        if (!noteId) await notes.insertNote({ id, title: `手写笔记 ${id}`, origin: 'feishu' });
        const saved = await notes.insertPage(page);
        // Only legacy storage commits the page separately from its receipt.
        if (this.deps.dbRef().kind !== 'sqlite') committed = saved.row;
      });
      const origin = { note_id: id, page_no: nextNo, message_id: event.messageId, image_key: resourceKey, source_type: resourceType };
      const rejectPage = (reason: MissingPageReason) => record({ ...origin, media_type: 'unknown', byte_size: 0, sha256: '',
        storage_path: '', status: 'rejected', quality: missingPageReasons[reason] });
      if (!mediaType) return await rejectPage('invalid');
      if (bytes.length > MAX_PAGE_BYTES) return await rejectPage('oversized');
      if (savedCount >= MAX_PAGES_PER_NOTE) return await rejectPage('limit');
      const sha = sha256Hex(bytes);
      const duplicate = pages.find(p => p.status === 'saved' && p.sha256 === sha);
      if (duplicate) {
        return await this.commitCollection(inboxEventId, { key: `noteinfo:${inboxEventId}`,
          body: `这与笔记 ${id} 第 ${duplicate.page_no} 页是同一张原稿（sha256 ${sha.slice(0, 16)}…），未重复保存；如需替换该页请先说明。` },
          { status: 'duplicate', error: '重复页' });
      }
      const dir = join(this.deps.workspace()!.statePath, '.24pa', 'originals', id);
      await mkdir(dir, { recursive: true });
      const storagePath = join(dir, `p${nextNo}-${sha.slice(0, 12)}.${extensionOf(mediaType)}`);
      await writeFile(storagePath, bytes, { mode: 0o600 });
      try {
        await record({ ...origin, media_type: mediaType, byte_size: bytes.length, sha256: sha,
          storage_path: storagePath, quality: null, status: 'saved' });
      } catch (error) {
        if (error instanceof RetryInboxOnRestart) {
          // A lost commit acknowledgement is not proof that the write rolled back.
          // Never remove an original if its ledger state cannot be checked.
          try {
            if (!await notes.getPage(id, nextNo)) await rm(storagePath, { force: true });
          } catch (cleanup) {
            throw new RetryInboxOnRestart(`${error.message}；原稿文件待核对：${(cleanup as Error).message}`);
          }
        }
        throw error;
      }
      this.deps.usage.notePagesInput += 1;
    } catch (error) {
      if (committed) {
        const outcome = committed.status === 'rejected' ? '缺页已登记为' : '原稿已保存为';
        const message = `${outcome} ${committed.note_id} 第 ${committed.page_no} 页，但回执登记未完成：${(error as Error).message}；重试只补回执，不会重复保存。`;
        throw error instanceof RetryInboxOnRestart ? new RetryInboxOnRestart(message) : new Error(message);
      }
      if (error instanceof RetryInboxOnRestart) throw error;
      // No page was committed; report the actual collection failure.
      await this.deps.notifyOwner(
        `noteinfo:${event.eventId}`,
        `原稿收集未完成（${(error as Error).message}）；笔记记录未保存该页，请重新发送这张图片。`,
      );
      await this.deps.repos().inbox.mark(inboxEventId, { status: 'rejected', error: `原稿下载失败：${(error as Error).message}` });
    }
  }

  /** Worker-side structured recognition result → publish the pending version (P29/P30). */
  async noteSubmit(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown> {
    const note = await this.deps.repos().notes.noteByWorkItem(item.id);
    if (!note) throw new Error('本事项未绑定手写笔记；请核对 noteId。');
    return this.serial(`note:${note.id}`, () => this.submitNote(item, args));
  }

  private async submitNote(item: WorkItemRow, args: Record<string, unknown>): Promise<unknown> {
    const notes = this.deps.repos().notes;
    const note = await notes.noteByWorkItem(item.id);
    if (!note) throw new Error('本事项未绑定手写笔记；请核对 noteId。');
    const boundedStringList = (value: unknown, max: number, limit: number): string[] => {
      const list = Array.isArray(value) ? value.map(v => text(v, max)) : [];
      if (list.length > limit) throw new Error(`列表条目超过 ${limit} 条上限。`);
      return list;
    };
    const savedPages = (await notes.pagesOf(note.id)).filter(p => p.status === 'saved');
    if (!savedPages.length) throw new Error('这份笔记还没有已保存的原稿页。');
    const savedPageNos = new Set(savedPages.map(p => p.page_no));
    const region = (value: unknown): Region | undefined => {
      if (!value || typeof value !== 'object') return undefined;
      const r = value as Record<string, unknown>;
      const parsed = { x: Number(r.x), y: Number(r.y), w: Number(r.w), h: Number(r.h) };
      if (Object.values(parsed).some(v => !Number.isFinite(v) || v < 0 || v > 1)) {
        throw new Error('疑点/图示区域必须是 0–1 的归一化坐标（x/y/w/h）。');
      }
      return parsed;
    };
    const pages = (Array.isArray(args.pages) ? args.pages : []).slice(0, MAX_PAGES_PER_NOTE).map((entry: Record<string, unknown>, index: number) => {
      const pageNo = Number(entry.pageNo);
      if (!Number.isInteger(pageNo) || !savedPageNos.has(pageNo)) {
        throw new Error(`逐页转写第 ${index + 1} 项的页号 ${String(entry.pageNo)} 不在已保存页中（已保存：${[...savedPageNos].sort((a, b) => a - b).join(', ')}）；缺页如实留空，不要臆造。`);
      }
      return { pageNo, transcript: text(entry.transcript, 20000) };
    });
    if (new Set(pages.map(p => p.pageNo)).size !== pages.length) throw new Error('逐页转写存在重复页号。');
    for (let i = 1; i < pages.length; i++) {
      if (pages[i]!.pageNo <= pages[i - 1]!.pageNo) throw new Error(`逐页转写必须按页号升序提交（第 ${i + 1} 项 ${pages[i]!.pageNo} ≤ 前项 ${pages[i - 1]!.pageNo}）；段落顺序以页序为准。`);
    }
    if (pages.length > 0 && pages.length !== savedPages.length) {
      throw new Error(`逐页转写需覆盖全部已保存页（已保存 ${savedPages.length} 页，收到 ${pages.length} 页）；缺失页请明确标注无法辨认。`);
    }
    const doubts: DoubtSpec[] = (Array.isArray(args.doubts) ? args.doubts : []).slice(0, 100).map((entry: Record<string, unknown>, index: number) => {
      const pageNo = Number(entry.pageNo);
      if (!savedPageNos.has(pageNo)) throw new Error(`疑点第 ${index + 1} 项引用了未保存的页号 ${String(entry.pageNo)}。`);
      const specifiedRegion = region(entry.region);
      return {
        pageNo,
        kind: String(entry.kind ?? 'unclear'),
        quote: text(entry.quote, 300),
        region: specifiedRegion,
        certainty: (specifiedRegion ? 'reliable' : 'page') as DoubtSpec['certainty'],
        note: entry.note ? text(entry.note, 300) : undefined,
      };
    });
    const diagrams: DiagramSpec[] = (Array.isArray(args.diagrams) ? args.diagrams : []).slice(0, 50).map((entry: Record<string, unknown>) => {
      const pageNo = Number(entry.pageNo);
      if (!savedPageNos.has(pageNo)) throw new Error(`图示引用了未保存的页号 ${String(entry.pageNo)}。`);
      return { pageNo, description: text(entry.description, 1000), region: region(entry.region) };
    });
    // Candidate actions keep their provenance: source quote and the raw date
    // phrase travel with the parsed summary into the version content (P34).
    const noteCandidates = (Array.isArray(args.candidates) ? args.candidates : []).slice(0, 50).map((entry: unknown) => {
      if (typeof entry === 'string') return { summary: text(entry, 500) };
      const record = entry as Record<string, unknown>;
      return {
        ...(record.id ? { id: text(record.id, 100) } : {}),
        summary: text(String(record.summary ?? ''), 500),
        ...(record.sourceQuote ? { sourceQuote: text(record.sourceQuote, 300) } : {}),
        ...(record.due != null && record.due !== '' ? { due: String(record.due) } : {}),
        ...(record.start ? { start: String(record.start) } : {}),
        ...(record.end ? { end: String(record.end) } : {}),
        ...Object.fromEntries(['sourceId', 'company', 'project'].filter(key => record[key] != null && record[key] !== '').map(key => [key, text(record[key], 300)])),
        ...(record.assigneeIds !== undefined ? { assigneeIds: boundedStringList(record.assigneeIds, 300, 50) } : {}),
        ...((Array.isArray(record.unknowns) && record.unknowns.length) || record.unknown ? { unknowns: boundedStringList([...(Array.isArray(record.unknowns) ? record.unknowns : []), ...(record.unknown ? [record.unknown] : [])], 300, 20) } : {}),
      };
    }).filter(c => c.summary);
    const unknowns = boundedStringList(args.unknowns, 500, 50);
    const recognized: RecognizedNote = {
      transcript: text(args.transcript, 20000),
      summary: text(args.summary ?? '（无摘要）', 2000),
      suggestions: boundedStringList(args.suggestions, 500, 50),
      unknowns,
      candidates: noteCandidates.map((candidate, index) => {
        const linked = candidateUnknowns(candidate, index, unknowns);
        return linked.length ? { ...candidate, unknowns: linked } : candidate;
      }),
      relativeDates: (Array.isArray(args.relativeDates) ? args.relativeDates : []).slice(0, 20).map((entry: Record<string, unknown>) => ({
        original: text(entry.original, 200),
        interpretation: text(entry.interpretation, 500),
      })),
      ...(pages.length ? { pages } : {}),
      ...(doubts.length ? { doubts } : {}),
      ...(diagrams.length ? { diagrams } : {}),
    };
    // Regioned doubts/diagrams become durable crops before publishing (P30).
    const crops = await this.generateCrops(note.id, savedPages, doubts, diagrams);
    const existingMaterial = await notes.material(note.id);
    const latest = await notes.latestVersion(note.id);
    const previous = existingMaterial?.draft ?? this.legacyDraft(note, latest, savedPages);
    const incoming = parseMaterialDraft(recognized, previous, savedPages.map(p => p.page_no), note.title);
    const sqlite = this.deps.dbRef().kind === 'sqlite';
    const draft = sqlite && (existingMaterial || latest) && sameRecognition(previous, incoming, noteCandidates) ? previous : incoming;
    const material = existingMaterial ?? await notes.initializeMaterial(note.id, latest ? previous : draft, { kind: 'handwriting', type: 'images', title: note.title }, draft);
    await notes.saveRecognition(note.id, draft);
    const localEdits = existingMaterial && existingMaterial.edited_by !== 'recognition';
    const draftChanged = materialFingerprint(material.draft) !== materialFingerprint(draft);
    const legacyParamsKey = sha256Hex(JSON.stringify(recognized));
    // A late retry of the same Worker is not a request to roll back the draft.
    // Keep the recognition for comparison. An owner can still save and publish
    // it explicitly as a new revision, even if the text is identical.
    if (sqlite && draftChanged && !localEdits) {
      for (const { action, params } of await this.deps.repos().operations.forWork(item.id)) {
        if (action !== 'note.publish' || params.noteId !== note.id || params.republish || params.version === latest?.version) continue;
        const prior = await notes.getVersion(`${note.id}:v${params.version}`);
        // The original content key included generated candidate IDs. Older
        // publications must instead be compared with their frozen derivation.
        if (prior && params.recognitionDigest !== legacyParamsKey && noteDerivedContent(prior).derivedStatus === 'ready'
          && !sameRecognition(this.versionDraft(note, prior, savedPages), draft, noteCandidates)) continue;
        return { noteId: note.id, revision: material.revision, recognized: true, protectedDraft: true, published: false,
          diff: materialDiff(material.draft, draft), message: '先前的发布需要核对。新识别只保留供对照。需要采用时请核对后另存并重新送审。' };
      }
    }
    // A cloud edit may not have been republished locally yet. Check before
    // replacing the draft or superseding its version; unknown is not unchanged.
    const verification = latest && !localEdits ? await this.verifyCurrentNote(note.id, { persist: true }) as { result: string; message: string } : null;
    // The fallback transcript alone cannot establish that a proposed
    // derivation differs from the old publication. Never publish it on replay.
    const missingDerivation = sqlite && latest && noteDerivedContent(latest).derivedStatus !== 'ready';
    const savedBody = missingDerivation && !draftChanged && latest.content?.materialRevision === material.revision;
    if (localEdits || (missingDerivation && !savedBody) || latest?.content?.republishedFromDoc || (verification && verification.result !== 'matches')) {
      return { noteId: note.id, revision: material.revision, recognized: true, protectedDraft: true, published: false,
        ...(verification ? { verification, docUrl: latest?.doc_url } : {}), diff: materialDiff(material.draft, draft),
        message: '新的识别结果已保存供对照；原草稿和已发布版本未被替换。请核对飞书原文与修订后单独发布。' + (verification?.message ?? '') };
    }
    if (sqlite && latest && !draftChanged && (latest.content?.materialRevision == null || savedBody)) {
      // Before drafts existed the operation key used the raw recognition.
      // Match the verified frozen version and document instead of generating
      // a new operation from the newly assigned compatibility IDs.
      const original = (await this.deps.repos().operations.forWork(item.id)).filter(row =>
        row.action === 'note.publish' && row.params.noteId === note.id && row.params.version === latest.version);
      const operation = original[0];
      if (original.length !== 1 || !operation || (operation.params.materialRevision != null && operation.params.materialRevision !== material.revision))
        throw new Error('缺少与原交办及修订一致的文档回执，请先核对原发布。');
      return this.resumePublication(item, operation, latest);
    }
    if (draftChanged) await notes.saveMaterial(note.id, material.revision, draft, 'recognition');
    return this.publishNoteVersion(item, note, draft, null, crops, legacyParamsKey);
  }

  /**
   * Produce zoom crops for regioned doubts/diagrams from the saved originals
   * (P30): normalized regions map through the page's intrinsic size with
   * clamping; each crop keeps its transform record and sha256.
   */
  private async generateCrops(noteId: string, pages: NotePageRow[], doubts: DoubtSpec[], diagrams: DiagramSpec[]): Promise<CropSpec[]> {
    const entries: { kind: 'doubt' | 'diagram'; pageNo: number; region: Region }[] = [];
    for (const doubt of doubts) if (doubt.region) entries.push({ kind: 'doubt', pageNo: doubt.pageNo, region: doubt.region });
    for (const diagram of diagrams) if (diagram.region) entries.push({ kind: 'diagram', pageNo: diagram.pageNo, region: diagram.region });
    if (entries.length === 0) return [];
    let sharp: any;
    try {
      sharp = (await import('sharp')).default;
    } catch (error) {
      throw new Error(`生成疑点裁片需要 sharp（${(error as Error).message}）；请先不带区域提交，区域定位随后补充。`);
    }
    const { mkdir, writeFile } = await import('node:fs/promises');
    const dir = join(this.deps.workspace()!.statePath, '.24pa', 'crops', noteId);
    await mkdir(dir, { recursive: true });
    const crops: CropSpec[] = [];
    for (const [index, entry] of entries.entries()) {
      const page = pages.find(p => p.page_no === entry.pageNo);
      if (!page) continue;
      const meta = await sharp(page.storage_path).metadata();
      if (!meta.width || !meta.height) throw new Error(`无法读取第 ${entry.pageNo} 页原稿尺寸，不能生成裁片。`);
      const { box, certainty } = cropBox(entry.region, meta.width, meta.height);
      const png = await sharp(page.storage_path).extract(box).png().toBuffer();
      const sha = sha256Hex(png);
      const id = `C${index + 1}`;
      const path = join(dir, `p${entry.pageNo}-${id}-${sha.slice(0, 12)}.png`);
      await writeFile(path, png, { mode: 0o600 });
      crops.push({ id, pageNo: entry.pageNo, kind: entry.kind, region: entry.region, certainty, path, sha256: sha });
      this.deps.usage.noteCrops += 1;
      // Feed the real clamp verdict back: an adjusted region is published as
      // 估计, never 可靠 (P30 AC2).
      if (certainty === 'estimated' && entry.kind === 'doubt') {
        const target = doubts.find(d => d.pageNo === entry.pageNo && d.region === entry.region);
        if (target) target.certainty = 'estimated';
      }
    }
    return crops;
  }

  private async checkedPublication(version: NoteVersionRow) {
    const publication = await this.deps.repos().notes.publicationForVersion(version.note_id, version.version);
    const checked = this.deps.dbRef().kind === 'sqlite'
      ? await verifiedPublication(this.deps.repos(), publication, version, version.doc_id ?? undefined) : version;
    return { publication, version: checked };
  }

  private async resumePublication(item: WorkItemRow, operation: ActionOperationRow, frozen: NoteVersionRow | null, readDocumentId?: string) {
    const { params, receipt, status } = operation;
    if (this.deps.dbRef().kind === 'sqlite')
      frozen = await verifiedPublication(this.deps.repos(), operation, frozen, readDocumentId);
    if (status === 'succeeded') {
      return { noteId: params.noteId, version: params.version, versionId: frozen?.id ?? `${params.noteId}:v${params.version}`, reused: true,
        docUrl: frozen?.doc_url ?? receipt?.docUrl ?? null, message: '该版本此前已发布，未重复创建文档。' };
    }
    if (!frozen) throw new Error('原发布缺少冻结版本，请核对文档回执。');
    try { return await this.finishPublication(item, operation, frozen); }
    catch (error) {
      await this.deps.external.fail(operation.id, error);
      throw error;
    }
  }

  /**
   * Publish a pending review version. Stage-resumable: the created document id
   * is persisted on the staged operation before anything else can fail, so a
   * retry resumes from the read-back instead of creating a second document.
   * `republishFromDoc` (P32) skips creation and captures the current document
   * as the next candidate instead.
   */
  private async publishNoteVersion(
    item: WorkItemRow,
    note: NoteRow,
    recognized: RecognizedNote | null,
    republishFromDoc: { docId: string; docUrl: string | null; normalized: string; snapshot: string; revision: string | null; mediaHashes?: string[]; referenceMap?: Record<string, any> } | null,
    crops: CropSpec[] = [],
    legacyParamsKey?: string,
    materialRevision?: number,
  ): Promise<unknown> {
    await this.requireSettledPages(note.id);
    const notes = this.deps.repos().notes;
    const material = await notes.material(note.id);
    if (recognized && material) recognized = { ...recognized, materialSource: materialSourceReference(material.source) };
    const savedPages = (await notes.pagesOf(note.id)).filter(p => p.status === 'saved');
    const order = recognized?.pageOrder ?? material?.draft.pageOrder ?? savedPages.map(p => p.page_no);
    const pages = order.map(no => savedPages.find(p => p.page_no === no)!).filter(Boolean);
    const source = material?.source;
    if (!pages.length && source?.kind !== 'qwennote' && source?.kind !== 'meeting-minutes') throw new Error('这份笔记还没有已保存的原稿页。');
    this.deps.assertLive('资料发布需要 feishu 模式与飞书连接');
    if (source?.kind === 'meeting-minutes') await verifyMinutesDocument(this.deps.repos(), this.deps.config().ownerOpenId, source, this.reader);
    const visionRoute = this.deps.config().workerModels.handwriting;
    const paramsKey = republishFromDoc ? `republish:${republishFromDoc.docId}:${sha256Hex(republishFromDoc.normalized)}` : sha256Hex(JSON.stringify(recognized));
    // The aggregate only coordinates local stages; each remote write owns a
    // separate durable key and result, so partial media insertion is resumable.
    const operation = await notes.beginPublication({
      noteId: note.id,
      workItemId: item.id,
      contentKey: hash(JSON.stringify([note.id, paramsKey, pages.map(p => [p.page_no, p.sha256]), crops.map(c => c.sha256)])),
      legacyParamsKey: legacyParamsKey ?? paramsKey,
      // Candidate IDs may be regenerated if an intervening version removed
      // an action. Preserve the digest before IDs are allocated.
      recognitionDigest: this.deps.dbRef().kind === 'sqlite' ? legacyParamsKey : undefined,
      republish: !!republishFromDoc,
      // A panel retry has a different work ID from the recognizing Worker.
      materialRevision: recognized && this.deps.dbRef().kind === 'sqlite' ? material?.revision : materialRevision,
    }, publicationMatcher);
    const version = Number(operation.params.version);
    const versionId = `${note.id}:v${version}`;
    const existing = await notes.getVersion(versionId);
    if (existing || operation.status === 'succeeded') return this.resumePublication(item, operation, existing, republishFromDoc?.docId);
    try {
      if (operation.status === 'unknown' || (operation.status === 'running' && !operation.receipt?.docId)) {
        throw Object.assign(new Error('先前发布结果未知；请先核对是否已生成待审文档，不会自动重试。'), { outcome: 'unknown' });
      }
      const createdUrl = this.deps.dbRef().kind === 'sqlite'
        ? await verifyCreatedDocument(this.deps.repos(), operation) : operation.receipt?.docUrl;
      const latest = (await notes.versionsOf(note.id)).filter(row => row.version < version).at(-1) ?? null;
      const generatedXml = recognized ? noteDocumentXml(note.id, version, recognized, pages.map(p => ({ pageNo: p.page_no, sha256: p.sha256, mediaType: p.media_type, byteSize: p.byte_size, sourceType: p.source_type }))) : null;
      let docId = (operation.receipt?.docId as string | undefined) ?? republishFromDoc?.docId ?? null;
      let docUrl: string | null = createdUrl ?? republishFromDoc?.docUrl ?? null;
      if (!docId) {
        if (!recognized) throw new Error('发布新版本需要结构化识别结果。');
        // F22：待审文档同样落在知识库节点（wiki 优先、folder 回退）。
        const parentToken = requiredNoteParent(this.deps.config());
        const { data } = await this.externalWrite(item, `${operation.id}:create`, 'note.document.create', { noteId: note.id, version }, () => runLarkCli(this.cli(), [
          'docs', '+create', '--as', 'user', '--doc-format', 'xml', '--parent-token', parentToken, '--content', '-',
        ], generatedXml!));
        const doc = data?.document;
        if (!doc?.document_id || !doc?.url) throw new Error('文档创建未返回标识；请先核对配置的目录或知识库，不要盲目重试。');
        docId = String(doc.document_id);
        docUrl = String(doc.url);
        await this.deps.repos().operations.update(operation.id, { status: 'running', receipt: { docId, docUrl, stage: 'created' } });
      }
      // Original images ride into the doc from the saved originals; a failure
      // here leaves the operation resumable at the read-back stage.
      const insertedMedia = operation.receipt?.mediaInserted === true;
      if (!republishFromDoc && !insertedMedia) {
        const mediaFiles = [...pages.map(p => p.storage_path), ...crops.map(c => c.path)];
        for (const [index, file] of mediaFiles.entries()) {
          await this.externalWrite(item, `${operation.id}:media:${index}`, 'note.document.media', { docId, index, file }, () => runLarkCli(this.cli(), [
            'docs', '+media-insert', '--as', 'user', '--doc', docId, '--type', 'image', '--file', file,
          ]));
        }
        await this.deps.repos().operations.update(operation.id, { status: 'running', receipt: { docId, docUrl, stage: 'media', mediaInserted: true } });
      }
      const readback: NoteDocumentSnapshot = republishFromDoc
        ? { content: republishFromDoc.snapshot, revision: republishFromDoc.revision, normalized: republishFromDoc.normalized, mediaHashes: republishFromDoc.mediaHashes, referenceMap: republishFromDoc.referenceMap }
        : await this.fetchNoteDocument(docId);
      // Resource completeness: every saved page's original and every crop must
      // be present in the read-back before the review link may go out (P29/P30).
      const imageCount = (readback.content.match(/<img\b/g) ?? []).length;
      if (imageCount < pages.length + crops.length) {
        throw new Error(`文档回读不完整：仅见到 ${imageCount} 张图片（应有 ${pages.length} 页原稿 + ${crops.length} 张裁片）；不发送待审链接，请核对文档。`);
      }
      if (readback.mediaHashes) {
        const available = [...readback.mediaHashes];
        for (const sha of [...pages.map(p => p.sha256), ...crops.map(c => c.sha256)]) {
          const index = available.indexOf(sha);
          if (index < 0) throw new Error('文档资源摘要未包含全部原稿/裁片，不能发布完整待审版本。');
          available.splice(index, 1);
        }
      }
      const normalized = readback.normalized ?? normalizeDocument(readback.content);
      const fingerprint = fingerprintOf(normalized, pages.map(p => p.sha256), crops.map(c => c.sha256));
      const snapshot = republishFromDoc?.snapshot ?? readback.content;
      const finalRecognized = { ...freezeNoteDerivation(recognized, generatedXml, snapshot, fingerprint), crops,
        ...(material ? { materialRevision: material.revision, materialSource: { ...material.source, originalText: undefined }, originals: pages.map(p => ({ pageNo: p.page_no, sha256: p.sha256 })) } : {}),
        ...(republishFromDoc ? { republishedFromDoc: true, previousVersion: latest?.version ?? null }
          : { model: visionRoute ? { provider: visionRoute.provider, model: visionRoute.model } : null }) };
      const published = await notes.insertVersion({
        id: versionId,
        note_id: note.id,
        version,
        doc_id: docId,
        doc_url: docUrl,
        doc_revision: readback.revision,
        fingerprint,
        normalized_text: normalized,
        content: { ...finalRecognized, documentResources: { hashes: readback.mediaHashes ?? [], references: readback.referenceMap ?? {} } },
        doc_snapshot: snapshot,
        status: 'pending_review',
      });
      return await this.finishPublication(item, operation, published);
    } catch (error) {
      await this.deps.external.fail(operation.id, error);
      throw error;
    }
  }

  private async publicationMessage(version: NoteVersionRow, current: NoteVersionRow | null) {
    const label = `v${version.version}`;
    if (this.deps.dbRef().kind !== 'sqlite' || (current?.id === version.id && current.status === 'pending_review'))
      return `已生成待审版本 ${label} 并回读确认；等待本人在飞书审核卡上批准或退回。`;
    if (current?.id !== version.id || current.status === 'superseded') return `${label} 为历史版本，请核对当前版本。`;
    if (current.status === 'stale') return `${label} 内容已变化，请核对后重新送审。`;

    // A review can predate the receipt recovery. Never infer its scope from version status alone.
    const decisions = await this.deps.repos().notes.decisionsOf(current.note_id);
    const { ownerReviewed, decision, scope } = versionReview(current, this.deps.config()?.ownerOpenId, decisions);
    if (!ownerReviewed || decision?.decision !== (current.status === 'approved' ? 'approve' : 'return'))
      return `${label} 缺少当前主人对该内容指纹的有效审核凭证，请重新核对。`;
    if (scope === 'unknown') return `${label} ${current.status === 'returned' ? '已退回，' : ''}旧凭证的审核范围不明，请重新核对。`;
    const returned = current.status === 'returned';
    if (scope === 'body') return returned ? `${label} 仅正文已退回，修改后可重新送审。`
      : `${label} 仅正文已批准，摘要与候选需重新整理，旧行动不可执行。`;
    const content = noteDerivedContent(current);
    if (content.derivedStatus === 'ready' && !content.candidates?.length)
      return `${label} 正文已${returned ? '退回' : '批准'}，本版没有候选行动。`;
    if (returned) return `${label} 正文和候选已退回，修改后可重新送审。`;
    if (content.derivedStatus !== 'ready')
      return `${label} 正文和候选已批准，但缺少同源证明，候选需重新整理。`;
    return `${label} 正文和候选已批准。请分别核对各项行动的授权。`;
  }

  private async finishPublication(item: WorkItemRow, operation: ActionOperationRow, published: NoteVersionRow): Promise<unknown> {
    const notes = this.deps.repos().notes;
    const { note_id: noteId, version, id: versionId, doc_id: docId, doc_url: docUrl, fingerprint, normalized_text: normalized } = published;
    const latest = (await notes.versionsOf(noteId)).filter(row => row.version < version).at(-1) ?? null;
    if (published.content?.materialRevision) await notes.markMaterialPublished(noteId, published.content.materialRevision);
    await notes.supersedeOlder(noteId, version);
    // A new candidate supersedes the old version: its nags must stop (P33).
    if (latest) {
      await this.deps.repos().reviewReminders.cancelForVersion(latest.id).catch(error => {
        console.warn(`[pa24] 取消旧版本催办失败（派发时会再核对版本状态）：${(error as Error).message}`);
      });
    }
    const current = await notes.latestVersion(noteId);
    if (current?.id === versionId && current.status === 'pending_review') await notes.updateNote(noteId, { status: 'awaiting_review' });
    await this.deps.repos().workItems.update(item.id, {
      result_ref: { operationId: operation.id, docId, docUrl, noteId, versionId },
    });
    if (current?.id === versionId && current.status === 'pending_review') {
      await this.synchronizeStatus(published, pendingReviewLine(noteId, version));
      await this.sendReviewCard(noteId, versionId);
    }
    // Revision impact (P34): objects created from older versions get a change
    // suggestion — never silent deletion or overwrite; one notice per new version.
    if (latest) {
      const affected = (await this.deps.repos().operations.succeededWithIdPrefix(`note.action:${noteId}:v%`).catch(() => [] as Array<{ id: string; params: any; status: string }>))
        .filter(op => !op.id.startsWith(`note.action:${noteId}:v${version}:`));
      if (affected.length > 0 && this.deps.config()?.ownerOpenId) {
        const diff = diffNormalized(String(latest.normalized_text ?? ''), normalized);
        const diffNote = diff.added.length || diff.removed.length
          ? `主要差异：新增 ${diff.added.length} 行${diff.added.length ? `（如「${diff.added[0]!.slice(0, 40)}」）` : ''}，删除 ${diff.removed.length} 行${diff.removed.length ? `（如「${diff.removed[0]!.slice(0, 40)}」）` : ''}。`
          : '两版本正文无文本差异（可能仅原稿/结构变化）。';
        await this.deps.notifyOwner(
          `noteimpact:${noteId}:v${version}`,
          `笔记 ${noteId} 已发布 v${version} 候选。${diffNote}此前按旧版本创建的 ${affected.length} 个行动对象可能需要调整：${affected.map(op => String(op.params?.summary ?? op.id)).join('、')}。是否修改由你决定，助理不会静默删除或覆盖。`,
        );
      }
    }
    const message = await this.publicationMessage(published, current);
    await this.deps.repos().operations.update(operation.id, {
      status: 'succeeded', receipt: { docId, docUrl, versionId, fingerprint, revision: published.doc_revision },
    });
    return { noteId, version, versionId, docUrl, fingerprint, message };
  }

  private async fetchNoteDocument(docId: string): Promise<NoteDocumentSnapshot> {
    return this.reader.read(docId);
  }

  /** Enqueue the durable review card with opaque, server-verified tokens (P31). */
  private async sendReviewCard(noteId: string, versionId: string, resendId?: string): Promise<void> {
    // A saved version can predate this attempt by a restart or a manual
    // edit. The status block alone does not authenticate the document.
    if (this.deps.dbRef().kind === 'sqlite' || resendId) {
      const trust = await this.inspectTrust(noteId, versionId);
      if (trust.contentValidity !== 'matches' || !trust.current || trust.version.status !== 'pending_review')
        throw new Error('当前内容已变化或无法核验，请先核对资料并发布新版本。');
    } else await this.deps.assertMaterialAccess(noteId);
    const repos = this.deps.repos(), db = this.deps.dbRef();
    const owner = this.deps.config().ownerOpenId;
    const { cardHeader } = await this.deps.skillParams('handwriting-review-flow');
    const enqueue = async () => {
      let version = await repos.notes.getVersion(versionId);
      if (!version) throw new Error('版本不存在，无法发送审核卡。');
      if (db.kind === 'sqlite') {
        const current = await repos.notes.latestVersion(noteId);
        if (version.status !== 'pending_review' || current?.id !== versionId || owner !== this.deps.config().ownerOpenId
          || !matchesMaterialRevision(version, await repos.notes.material(noteId)))
          throw new Error('审核版本、主人或资料已变化，请先核对。');
        version = (await this.checkedPublication(version)).version;
      }
      await queueReviewCard(repos, version, owner, typeof cardHeader === 'string' ? cardHeader : undefined, resendId, db.kind === 'sqlite');
    };
    if (db.kind === 'sqlite') await db.withTransaction(enqueue);
    else await enqueue();
  }

  /**
   * Card click → server-side verification and transactional decision (P31).
   * The button only carries an opaque token; every binding is re-checked here.
   */
  async processReviewCard(inboxEventId: string, event: InboundEvent): Promise<void> {
    const token = await this.deps.repos().notes.getToken(String(event.cardAction?.value?.token ?? ''));
    return this.serial(`note:${token?.note_id ?? 'invalid'}`, () => this.reviewCard(inboxEventId, event));
  }

  private async reviewCard(inboxEventId: string, event: InboundEvent): Promise<void> {
    const value = (event.cardAction?.value ?? {}) as Record<string, unknown>;
    const finish = async (status: 'delivered' | 'rejected' | 'duplicate', error?: string, requestId?: string) => {
      await this.deps.repos().inbox.mark(inboxEventId, { status, error, requestId });
    };
    if (value.pa24 !== 'review' || !value.token) {
      await finish('rejected', '未支持的卡片动作');
      return;
    }
    const token = String(value.token);
    const notes = this.deps.repos().notes;
    const row = await notes.getToken(token);
    const notify = (text: string) => this.deps.notifyOwner(`review:${token.slice(0, 12)}:${inboxEventId}`, text);
    if (!row) {
      await notify('这个审核按钮不属于当前工作区或已失效；请以最新审核卡为准。');
      await finish('rejected', '未知审核令牌');
      return;
    }
    if (row.used_at || row.result) {
      await notify(`该按钮此前已处理：${typeof row.result?.message === 'string' ? row.result.message : '结果见此前通知'}；重复点击不产生新裁决。`);
      await finish('duplicate', '重复卡片动作');
      return;
    }
    if (row.expires_at.getTime() < Date.now()) {
      await notify('这个审核按钮已过期（7 天）；如需审核请要求重新发送审核卡。');
      await finish('rejected', '审核令牌过期');
      return;
    }
    if (!this.deps.config().ownerOpenId || event.senderOpenId !== row.owner_open_id || row.owner_open_id !== this.deps.config().ownerOpenId) {
      await notify('审核按钮只对绑定的主人有效；其他成员的操作已被拒绝。');
      await finish('rejected', '非主人操作');
      return;
    }
    const version = await notes.getVersion(row.version_id);
    if (!version || version.note_id !== row.note_id || version.status !== 'pending_review') {
      await notify(`该版本当前不是待审状态（${version?.status ?? '不存在'}）；请核对最新版本后操作。`);
      await finish('rejected', '版本状态不符');
      return;
    }
    // Re-verify the document matches the fingerprint this button was bound to.
    let trust: NoteTrustResult;
    try {
      trust = await this.inspectTrust(row.note_id, version.id);
      if (trust.contentValidity === 'unknown') throw new Error(trust.reason ?? '核验结果未知');
    } catch (error) {
      await notify(`暂时无法核验文档当前内容（${(error as Error).message}）；本次点击未产生裁决，请稍后再试。`);
      await finish('rejected', '文档核验失败（unknown）');
      return;
    }
    if (!trust.current || trust.contentValidity !== 'matches' || trust.fingerprint !== row.fingerprint) {
      if (trust.current) {
        await notes.updateVersion(version.id, { status: 'stale' });
        await notes.updateNote(row.note_id, { status: 'needs_rereview' });
      }
      await notify('文档内容与待审版本不一致（已修改），本按钮不能批准当前内容；旧批准只覆盖旧快照。可要求重新发布候选版本。');
      await finish('rejected', '内容已变化');
      return;
    }
    const bodyOnly = noteDerivedContent(trust.version).derivedStatus === 'needs_rebuild';
    // The scope suffix is stored inside the opaque token; historical tokens
    // and cards for a different scope cannot approve under a new promise.
    if (!row.token.endsWith(bodyOnly ? ':body' : ':derived')) {
      await this.sendReviewCard(row.note_id, version.id);
      await notify('本按钮的审核范围已失效，未产生裁决；已换发最新审核卡，请按卡片说明核对后操作。');
      await finish('rejected', '审核范围已变化');
      return;
    }
    const decision = row.action === 'approve' ? 'approve' : 'return';
    const approvalScope = bodyOnly ? '仅批准正文；摘要与候选需重新整理，旧行动不可执行。' : '';
    const decisionId = `rvw-${randomUUID().slice(0, 16)}`;
    // Credential, statuses and the owner-notification intent commit together.
    let decided: boolean;
    try {
      decided = await this.deps.dbRef().withTransaction(client =>
        this.deps.repos().notes.decideVersion(client, {
          decisionId,
          noteId: row.note_id,
          versionId: row.version_id,
          versionStatus: decision === 'approve' ? 'approved' : 'returned',
          noteStatus: decision === 'approve' ? 'approved' : 'returned',
          decision,
          reviewerOpenId: event.senderOpenId,
          token,
          fingerprint: row.fingerprint,
          notifyDedupKey: `review:${token.slice(0, 12)}:${inboxEventId}`,
          notifyTarget: this.deps.config().ownerOpenId,
          notifyText: decision === 'approve'
            ? `已批准 ${row.note_id} v${version.version}（覆盖指纹 ${row.fingerprint.slice(0, 12)}…，审核人 ${event.senderOpenId}）。${approvalScope}`
            : `已退回 ${row.note_id} v${version.version}；修改草稿后可要求重新发布候选版本。`,
        }),
      );
    } catch (error) {
      await notify(`本次审核未保存（${(error as Error).message}）；请核对当前版本后重试。`);
      await finish('rejected', '审核事务未完成');
      return;
    }
    if (!decided) {
      await notify('该按钮已被处理或失效，不产生重复裁决。');
      await finish('duplicate', '审核令牌未认领');
      return;
    }
    // Document status refresh runs after the ledger commit; a failure here
    // keeps the credential and reports "saved / syncing" (P32).
    let syncMessage: string;
    if (this.deps.config().mode === 'feishu') {
      await this.repairDecisionSync(row.note_id);
      const decisionRow = (await notes.decisionsOf(row.note_id)).find(saved => saved.id === decisionId);
      syncMessage = decisionRow?.doc_sync_status === 'synced' ? '文档审核状态已同步。'
        : `审核凭证已保存，但文档状态同步失败（${decisionRow?.doc_sync_error ?? '等待恢复'}）；标识同步中，可稍后重试核验。`;
    } else {
      syncMessage = 'demo 模式：凭证已入账本，未同步文档状态。';
    }
    const result = {
      decision,
      noteId: row.note_id,
      version: version.version,
      fingerprint: row.fingerprint,
      message:
        decision === 'approve'
          ? `已批准 ${row.note_id} v${version.version}（覆盖指纹 ${row.fingerprint.slice(0, 12)}…，审核人 ${event.senderOpenId}）。${approvalScope}${syncMessage}`
          : `已退回 ${row.note_id} v${version.version}；修改草稿后可要求重新发布候选版本。${syncMessage}`,
    };
    await notes.markTokenResult(token, result);
    if (syncMessage) {
      // The decision itself was notified transactionally; only the sync status
      // needs a follow-up when it differs from the happy path. Distinct dedup
      // key so it is never swallowed by the decision notification.
      await this.deps.notifyOwner(`reviewsync:${token.slice(0, 12)}:${inboxEventId}`, `笔记 ${row.note_id} v${version.version}：${syncMessage}`);
    }
    await finish('delivered', undefined, `review:${decisionId}`);
  }

  private async synchronizeStatus(version: NoteVersionRow, line: string): Promise<void> {
    const notes = this.deps.repos().notes;
    if ((await notes.latestVersion(version.note_id))?.id !== version.id) return;
    if (!version.doc_id) throw new Error('版本缺少文档。');
    const before = await this.fetchNoteDocument(version.doc_id);
    const block = registeredStatus(parseNoteDocument(before.content));
    if (!block) throw new Error('未找到已登记的审核状态块，需修复文档状态后重试。');
    const oldLine = documentText(block);
    if (!oldLine.includes(` ${version.note_id} v`)) throw new Error('审核状态块不属于本笔记。');
    if (oldLine === line) return;
    if ((await notes.latestVersion(version.note_id))?.id !== version.id) return;
    await runLarkCli(this.cli(), ['docs', '+update', '--as', 'user', '--doc', version.doc_id,
      '--command', 'str_replace', '--pattern', oldLine, '--content', line]);
    const after = await this.fetchNoteDocument(version.doc_id);
    const fresh = registeredStatus(parseNoteDocument(after.content));
    if (!fresh || documentText(fresh) !== line) throw new Error('审核状态更新尚未读回确认。');
  }

  /**
   * Retry document status-block sync for decisions whose refresh failed: the
   * credential is durable, only the projection lags (P32 恢复).
   */
  private async repairDecisionSync(noteId: string): Promise<number> {
    const notes = this.deps.repos().notes;
    const failed = await notes.failedSyncDecisions(noteId);
    let repaired = 0;
    for (const decision of failed) {
      const version = await notes.getVersion(decision.version_id);
      if (!version?.doc_id) continue;
      if ((await notes.latestVersion(noteId))?.id !== version.id) {
        await notes.updateDecisionSync(decision.id, { docSyncStatus: 'superseded', error: '更新版本已接管文档状态，不再回写旧裁决。' });
        continue;
      }
      try {
        const newLine = decision.decision === 'approve'
          ? systemLine(`本人已审核 ${noteId} v${version.version}（${new Date(decision.decided_at).toISOString()}；覆盖指纹 ${decision.fingerprint.slice(0, 12)}…）`)
          : systemLine(`本人退回 ${noteId} v${version.version}（${new Date(decision.decided_at).toISOString()}）；修改后可要求重新发布候选`);
        await this.synchronizeStatus(version, newLine);
        await notes.updateDecisionSync(decision.id, { docSyncStatus: 'synced' });
        repaired += 1;
      } catch (error) {
        await notes.updateDecisionSync(decision.id, { docSyncStatus: 'failed', error: (error as Error).message });
      }
    }
    return repaired;
  }

  /** Bounded verification of a published version against the live document (P32). */
  verifyNote(noteId: string, options: { persist?: boolean } = {}): Promise<unknown> {
    return this.serial(`note:${noteId}`, () => this.verifyCurrentNote(noteId, options));
  }

  private async verifyCurrentNote(noteId: string, options: { persist?: boolean }): Promise<unknown> {
    const notes = this.deps.repos().notes;
    const note = await notes.getNote(noteId);
    if (!note) throw new Error('笔记不存在。');
    const latest = await notes.latestVersion(noteId);
    if (!latest) return { noteId, result: 'none', message: '这份笔记还没有已发布版本。' };
    let outcome: 'matches' | 'changed' | 'unknown';
    let fingerprint: string | null = null;
    let reason: string | null = null;
    let stillCurrent = true;
    try {
      const trust = await this.inspectTrust(noteId, latest.id);
      fingerprint = trust.fingerprint;
      outcome = trust.contentValidity;
      reason = trust.reason;
      stillCurrent = trust.current;
    } catch (error) {
      outcome = 'unknown';
      reason = (error as Error).message;
    }
    if (options.persist !== false) {
      await notes.updateVersion(latest.id, {
        verified_at: new Date(),
        verify_result: outcome,
        verify_fingerprint: fingerprint,
      });
    }
    let repaired = 0;
    if (outcome === 'changed' && stillCurrent) {
      if (latest.status !== 'stale') {
        await notes.updateVersion(latest.id, { status: 'stale' });
        await notes.updateNote(noteId, { status: 'needs_rereview' });
        await this.deps.notifyOwner(
          `notechange:${latest.id}`,
          `笔记 ${noteId} 的文档在发布 v${latest.version} 后被修改；待审/批准状态已标记需重新审核（旧批准仅覆盖旧快照）。可让助理“重新发布候选”。`,
        );
      }
    } else if (outcome === 'matches') {
      repaired = await this.repairDecisionSync(noteId);
    }
    return {
      noteId,
      latestVersion: latest.version,
      latestStatus: latest.status,
      result: outcome,
      ...(fingerprint ? { fingerprint } : {}),
      ...(reason ? { reason } : {}),
      ...(repaired > 0 ? { repairedDecisionSync: repaired } : {}),
      message:
        outcome === 'matches'
          ? `文档与 v${latest.version} 的指纹一致。${repaired > 0 ? `并补同步了 ${repaired} 条文档审核状态。` : ''}`
          : outcome === 'changed'
            ? `文档与 v${latest.version} 不一致（changed）；状态已转为需重新审核。`
            : `本次无法核验文档（${reason}）；不能据此宣称一致或已审。`,
    };
  }

  /** Refresh the candidate: current document content becomes v(n+1) (P32). */
  republishNote(item: WorkItemRow, noteId: string): Promise<unknown> {
    return this.serial(`note:${noteId}`, () => this.refreshCandidate(item, noteId));
  }

  private async refreshCandidate(item: WorkItemRow, noteId: string): Promise<unknown> {
    const notes = this.deps.repos().notes;
    const note = await notes.getNote(noteId);
    if (!note) throw new Error('笔记不存在。');
    const latest = await notes.latestVersion(noteId);
    if (!latest) throw new Error('这份笔记还没有已发布版本，无候选可刷新；请先识别整理。');
    if (this.deps.dbRef().kind === 'sqlite') {
      if (!matchesMaterialRevision(latest, await notes.material(noteId)))
        throw new Error('资料已修改或改绑，不能用旧文档覆盖当前草稿。请核对并发布当前草稿。');
      await this.deps.assertMaterialAccess(noteId);
    }
    const readback = await this.fetchNoteDocument(latest.doc_id!);
    const normalized = readback.normalized ?? normalizeDocument(readback.content);
    const carriedCrops = (Array.isArray(latest.content?.crops) ? latest.content.crops : []) as CropSpec[];
    const { publication, version } = await this.checkedPublication(latest);
    if (normalized === latest.normalized_text) {
      if (publication && publication.status !== 'succeeded') return this.resumePublication(item, publication, version, latest.doc_id!);
      if (latest.status === 'pending_review') await this.sendReviewCard(noteId, latest.id);
      else if (this.deps.dbRef().kind === 'sqlite')
        return { noteId, result: 'unchanged', message: await this.publicationMessage(latest, latest) };
      return { noteId, result: 'unchanged', message: `当前文档与 v${latest.version} 一致；仍待审时已确保可用审核卡，不新建内容版本。` };
    }
    const diff = diffNormalized(latest.normalized_text, normalized);
    const result = (await this.publishNoteVersion(item, note, null, {
      docId: latest.doc_id!,
      docUrl: version.doc_url,
      normalized,
      snapshot: readback.content,
      revision: readback.revision,
      mediaHashes: readback.mediaHashes, referenceMap: readback.referenceMap,
    }, carriedCrops)) as Record<string, unknown>;
    return {
      ...result,
      diff: {
        addedLines: diff.added.length,
        removedLines: diff.removed.length,
        addedSamples: diff.added.slice(0, 5),
        removedSamples: diff.removed.slice(0, 5),
      },
      message: `已以当前文档内容发布 v${result.version} 待审候选（新增 ${diff.added.length} 行、删除 ${diff.removed.length} 行）；在本人批准前不继承旧结论。`,
    };
  }

  /** Lead-facing note inspection/control (pa24_notes). */
  async notesTool(args: Record<string, unknown>, agent: DshAgent): Promise<unknown> {
    const role = this.deps.roleFor(agent);
    if (role !== 'feishu-access' && role !== 'local-robot') throw new Error('笔记查询与核验由24私助会话负责。');
    const notes = this.deps.repos().notes;
    const action = String(args.action ?? 'list');
    const noteId = args.noteId ? String(args.noteId) : '';
    if (action === 'queue') {
      return this.deps.reviewQueue();
    }
    if (action === 'list') {
      const rows = await notes.listNotes(args.status ? String(args.status) : undefined, 20);
      const view = [];
      for (const row of rows) {
        if (role !== 'local-robot' && (row.origin === 'qwennote' || row.origin === 'meeting-minutes')) continue;
        const pages = await notes.pagesOf(row.id);
        const latest = await notes.latestVersion(row.id);
        view.push({
          noteId: row.id,
          title: row.title,
          status: row.status,
          pages: pages.length,
          savedPages: pages.filter(p => p.status === 'saved').length,
          latestVersion: latest ? { version: latest.version, status: latest.status, docUrl: latest.doc_url } : null,
        });
      }
      return { notes: view };
    }
    if (action === 'inspect') {
      if (!noteId) throw new Error('需要 noteId。');
      const note = await notes.getNote(noteId);
      if (!note) throw new Error('笔记不存在。');
      const pages = await notes.pagesOf(noteId);
      const versions = await notes.versionsOf(noteId);
      const decisions = await notes.decisionsOf(noteId);
      return {
        noteId: note.id,
        title: note.title,
        status: note.status,
        pages: pages.map(p => ({ pageNo: p.page_no, mediaType: p.media_type, bytes: p.byte_size, sha256: p.sha256.slice(0, 16) + '…', status: p.status, quality: p.quality })),
        versions: versions.map(v => ({ version: v.version, status: v.status, fingerprint: v.fingerprint.slice(0, 16) + '…', docUrl: v.doc_url, decidedAt: isoDate(v.decided_at) })),
        decisions: decisions.map(d => ({ decision: d.decision, versionId: d.version_id, reviewer: d.reviewer_open_id, decidedAt: isoDate(d.decided_at), docSync: d.doc_sync_status })),
      };
    }
    if (action === 'verify') {
      if (!noteId) throw new Error('需要 noteId。');
      return this.verifyNote(noteId);
    }
    if (action === 'finish') return this.serial(`note:${noteId}`, async () => {
      if (!noteId) throw new Error('需要 noteId。');
      const note = await notes.getNote(noteId);
      if (!note) throw new Error('笔记不存在。');
      if (note.status !== 'collecting') throw new Error(`该笔记不在收集阶段（${note.status}），无需结束批次。`);
      await this.requireSettledPages(noteId);
      const pages = (await notes.pagesOf(noteId)).filter(p => p.status === 'saved');
      if (pages.length === 0) throw new Error('该笔记还没有已保存原稿，不能结束为可整理批次。');
      await notes.updateNote(noteId, { status: 'collected' });
      return { noteId, status: 'collected', pages: pages.length, message: `批次已结束（共 ${pages.length} 页）；现在可以委派 handwriting 整理，之后不再追加页。` };
    });
    if (action === 'remind') {
      if (!noteId) throw new Error('需要 noteId。');
      const latest = await notes.latestVersion(noteId);
      if (!latest || latest.status !== 'pending_review') {
        throw new Error(`笔记 ${noteId} 当前没有待审版本（${latest ? latest.status : '尚无版本'}），提醒绑定待审版本；请先发布候选。`);
      }
      const kind = args.kind === 'daily' ? 'daily' : 'once';
      let remindAt: Date;
      if (args.at) {
        remindAt = new Date(String(args.at));
        if (Number.isNaN(remindAt.getTime())) throw new Error('at 需为可解析的 ISO 时间。');
      } else {
        const seconds = Number(args.inSeconds ?? 0);
        if (!Number.isInteger(seconds) || seconds < 1 || seconds > 365 * 24 * 3600) throw new Error('remind 需要 inSeconds（1 秒–365 天）或绝对时间 at。');
        remindAt = new Date(Date.now() + seconds * 1000);
      }
      const id = `nrm-${randomUUID().slice(0, 12)}`;
      await this.deps.repos().reviewReminders.insert({ id, noteId, versionId: latest.id, kind, remindAt, reason: args.reason ? text(args.reason, 300) : undefined });
      return { reminderId: id, noteId, versionId: latest.id, kind, remindAt: remindAt.toISOString(), message: `已为 ${noteId} v${latest.version} 设置审核提醒（${kind}）；版本完成审核后自动取消。` };
    }
    if (action === 'remind_control') {
      const op = String(args.op ?? '');
      const byId = args.reminderId ? String(args.reminderId) : '';
      let targets: ReviewReminderRow[];
      if (byId) {
        const row = await this.deps.repos().reviewReminders.get(byId);
        if (!row) throw new Error('提醒不存在。');
        targets = [row];
      } else {
        if (!noteId) throw new Error('需要 reminderId 或 noteId。');
        targets = await this.deps.repos().reviewReminders.activeForNote(noteId);
        if (targets.length === 0) throw new Error(`笔记 ${noteId} 没有在途提醒。`);
      }
      const results = [];
      for (const reminder of targets) {
        if (!['pending', 'paused'].includes(reminder.status)) {
          results.push({ id: reminder.id, status: reminder.status, message: '该提醒已结束，操作无效。' });
          continue;
        }
        if (op === 'snooze') {
          const seconds = Number(args.inSeconds ?? 0);
          if (!Number.isInteger(seconds) || seconds < 1 || seconds > 7 * 24 * 3600) throw new Error('snooze 需要 inSeconds（1 秒–7 天）。');
          const next = new Date(Date.now() + seconds * 1000);
          await this.deps.repos().reviewReminders.update(reminder.id, { status: 'pending', remind_at: next });
          results.push({ id: reminder.id, status: 'pending', remindAt: next.toISOString(), message: `已稍后 ${seconds} 秒提醒（仍绑定原版本）。` });
        } else if (op === 'pause') {
          await this.deps.repos().reviewReminders.update(reminder.id, { status: 'paused' });
          results.push({ id: reminder.id, status: 'paused', message: '提醒已暂停；审核状态未变。' });
        } else if (op === 'resume') {
          await this.deps.repos().reviewReminders.update(reminder.id, { status: 'pending' });
          results.push({ id: reminder.id, status: 'pending', message: '提醒已恢复。' });
        } else if (op === 'cancel') {
          await this.deps.repos().reviewReminders.update(reminder.id, { status: 'canceled' });
          results.push({ id: reminder.id, status: 'canceled', message: '提醒已取消；审核状态未变。' });
        } else {
          throw new Error('未知提醒操作（snooze/pause/resume/cancel）。');
        }
      }
      return { results };
    }
    if (action === 'republish') {
      if (!noteId) throw new Error('需要 noteId。');
      // Each invocation has its own work item; the saved candidate owns any
      // unfinished publication that a later invocation needs to complete.
      const id = `pa24-work-notes-${randomUUID()}`;
      const republishItem = await this.deps.repos().workItems.insert({
        id,
        title: `刷新笔记候选 ${noteId}`,
        role: 'handwriting',
        instruction: `刷新 ${noteId} 的待审候选`,
        origin: agent.id === this.deps.accessSessionId() ? 'feishu' : 'local',
        parent_session_id: agent.id,
        child_session_id: id,
        delivery: agent.id === this.deps.accessSessionId() ? `feishu:${this.deps.config().ownerOpenId}` : `local:${agent.id}`,
        status: 'running',
      });
      this.deps.trackWorkItem(republishItem);
      try {
        const result = await this.republishNote(republishItem, noteId);
        await this.deps.repos().workItems.update(id, { status: 'completed', progress: '候选刷新完成' });
        return result;
      } catch (error) {
        await this.deps.repos().workItems.update(id, { status: 'failed', progress: `候选刷新未完成：${(error as Error).message}` });
        throw error;
      }
    }
    throw new Error('未知笔记操作。');
  }
}

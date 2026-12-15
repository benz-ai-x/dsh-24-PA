import { absoluteInstant } from './calendar-time.js';
import { sha256Hex, type NoteCandidate } from './handwriting.js';
import { materialFingerprint, parseMaterialDraft, type MaterialSource } from './material-draft.js';
import { documentText, parseNoteDocument, type DocumentNode } from './note-document.js';
import type { NoteDocumentReader } from './note-trust.js';
import { visibleSources } from './ontology-sources.js';
import type { MinutesRow, NoteMaterialRow, Repos } from './repo.js';
import { sourceObjectId } from './repo/source-projection.js';
import type { SourceRegistry } from './source-registry.js';

export interface MeetingReference {
  workspaceId: string;
  objectId: string;
  sourceId: string;
  platform: string;
  identityKey: string;
  registrationRevision: number;
  scopeHash: string;
  calendarId: string;
  eventId: string;
  observedAt: string;
}

export interface MeetingContext {
  workspaceId: string;
  owner: string;
  repos: Repos<'memos' | 'minutes' | 'notes' | 'sourceProjection'>;
  registry: SourceRegistry;
  canRead?: (source: MaterialSource) => boolean | Promise<boolean>;
}

const present = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const missingMinutes = '会议纪要原件已变化或无法核验。';
const missingEvent = '日程来源或权限已变化，请重新核对。';

export function meetingNoteId(minutesId: string) {
  return 'N-M' + sha256Hex(minutesId).slice(0, 20);
}

async function original(repos: Repos<'memos' | 'minutes'>, minutesId: string) {
  const minutes = await repos.minutes.get(minutesId);
  const memo = minutes?.memo_id && await repos.memos.get(minutes.memo_id);
  if (!minutes || !memo || !minutes.work_item_id || minutes.work_item_id !== memo.work_item_id
    || !memo.content.trim() || !Array.isArray(minutes.candidates)
    || minutes.candidates.some((entry: any, index: number) => entry?.index !== index))
    throw new Error(missingMinutes);
  return { minutes, memo };
}

// Status changes as actions are completed. The original identities, evidence
// and mapping from the historical action number to a stable candidate do not.
function minutesFingerprint(minutes: MinutesRow, candidateIds: string[]) {
  const { id, work_item_id, memo_id, event_id, topic, candidates } = minutes;
  return materialFingerprint({ id, work_item_id, memo_id, event_id, topic, candidates, candidateIds });
}

async function checkOriginal(repos: Repos<'memos' | 'minutes'>, owner: string, source: MaterialSource) {
  if (source.kind !== 'meeting-minutes' || !source.minutesId || !owner || source.ownerOpenId !== owner) throw new Error(missingMinutes);
  const { minutes, memo } = await original(repos, source.minutesId);
  const ids = source.candidateIds;
  if (source.type !== 'minutes' || source.reference !== minutes.id || source.memoId !== memo.id
    || source.memoDocId !== (memo.doc_id ?? undefined) || source.memoRevision !== (memo.doc_revision ?? undefined)
    || source.digest !== sha256Hex(memo.content) || source.originalText !== memo.content
    || !Array.isArray(ids) || ids.length !== minutes.candidates.length || new Set(ids).size !== ids.length
    || !ids.every(present) || source.minutesFingerprint !== minutesFingerprint(minutes, ids))
    throw new Error(missingMinutes);
  return { minutes, memo };
}

export function checkMeetingCandidates(candidates: NoteCandidate[], originalText: string) {
  for (const candidate of candidates) {
    const unknowns = new Set(candidate.unknowns);
    const quote = candidate.sourceQuote;
    if (!present(quote) || /^(?:[（(]?出处未标注[）)]?|待补充|未提供|未知)$/.test(quote.trim()) || !originalText.includes(quote))
      unknowns.add('缺少可核实的纪要原文引文。');
    if (candidate.start || candidate.end) {
      try {
        if (!(absoluteInstant(candidate.start) < absoluteInstant(candidate.end))) throw new Error();
      } catch { unknowns.add('需核对日程起止时间和时区。'); }
      if (candidate.due) unknowns.add('请核对是创建日程还是带截止日期的待办。');
    }
    if (unknowns.size > 20) throw new Error('包括自动标注在内，每项候选行动的疑点最多 20 项。');
    if (unknowns.size) candidate.unknowns = [...unknowns];
  }
}

/** Called under the note lock only after the existing minutes operation has
 * succeeded. An interrupted initialization can resume without replacing edits. */
export async function collectMeetingMinutes(repos: Repos<'memos' | 'minutes' | 'notes'>, owner: string, minutesId: string) {
  const noteId = meetingNoteId(minutesId), { notes } = repos;
  const existing = await notes.getNote(noteId);
  if (existing && existing.origin !== 'meeting-minutes') throw new Error('笔记编号已有其他来源。');
  const saved = await notes.material(noteId);
  if (saved) {
    if (saved.source.kind !== 'meeting-minutes' || saved.source.minutesId !== minutesId) throw new Error(missingMinutes);
    await checkOriginal(repos, owner, saved.source);
    if (existing?.status === 'collecting') await notes.updateNote(noteId, { status: 'collected' });
    return { noteId, revision: saved.revision, reused: true, published: false };
  }

  if (!owner) throw new Error('请先核对当前工作区的主人。');
  const { minutes, memo } = await original(repos, minutesId);
  const title = memo.topic;
  const candidates = minutes.candidates.map((entry: Record<string, unknown>) => {
    const { summary, sourceQuote, start, end, due, unknown, owner: assignee } = entry;
    const unknowns = present(unknown) ? [unknown] : [];
    if (present(assignee) && !['本人', '我', owner].includes(assignee.trim())) unknowns.push('请核对负责人（纪要标注为“' + assignee + '”）。');
    return { summary, sourceQuote, start, end, due, ...(unknowns.length ? { unknowns } : {}) };
  });
  const draft = parseMaterialDraft({ title, transcript: memo.content, candidates }, null, [], title);
  checkMeetingCandidates(draft.candidates, memo.content);
  const candidateIds = draft.candidates.map(row => row.id);
  const source: MaterialSource = { kind: 'meeting-minutes', type: 'minutes', title, ownerOpenId: owner,
    reference: minutesId, minutesId, candidateIds, minutesFingerprint: minutesFingerprint(minutes, candidateIds),
    memoId: memo.id, memoDocId: memo.doc_id ?? undefined, memoRevision: memo.doc_revision ?? undefined,
    readAt: memo.created_at.toISOString(), digest: sha256Hex(memo.content), originalText: memo.content };
  if (!existing) await notes.insertNote({ id: noteId, title, origin: source.kind, workItemId: minutes.work_item_id });
  const material = await notes.initializeMaterial(noteId, draft, source);
  await notes.updateNote(noteId, { status: 'collected' });
  return { noteId, revision: material.revision, reused: false, published: false };
}

// A review document and the saved memo it quotes are two different documents.
// Read the latter only during explicit publication or bounded trust checks.
export async function verifyMinutesDocument(repos: Repos<'memos' | 'minutes'>, owner: string, source: MaterialSource, reader: NoteDocumentReader) {
  const { memo } = await checkOriginal(repos, owner, source);
  if (!memo.doc_id) return; // Local demo: there was never a platform document.
  if (!memo.doc_revision) throw new Error(missingMinutes);
  const snapshot = await reader.read(memo.doc_id);
  const { children } = parseNoteDocument(snapshot.content);
  const blocks = children.filter((child): child is DocumentNode => typeof child !== 'string');
  const lines = memo.content.split('\n');
  if (snapshot.revision !== memo.doc_revision || blocks.length !== lines.length + 4 || children.some(present)
    || blocks[0]?.name !== 'title' || documentText(blocks[0]) !== ('[24PA] ' + memo.topic).replace(/\s+/g, ' ').trim()
    || blocks[1]?.name !== 'p' || documentText(blocks[1]) !== '来源事项：' + memo.work_item_id
    || blocks[2]?.name !== 'p' || !documentText(blocks[2]).startsWith('保存时间：')
    || blocks[3]?.name !== 'h1' || documentText(blocks[3]) !== '内容'
    || lines.some((line, index) => {
      const block = blocks[index + 4]!;
      return block.name !== 'p' || block.children.some(child => typeof child !== 'string' && child.name !== 'br')
        || documentText(block) !== line.replace(/\s+/g, ' ').trim();
    })) throw new Error(missingMinutes);
}

/** Resolve only the owner's chosen location in the authorized local ledger.
 * An event ID in a minutes row, by itself, never selects a source. */
async function calendarEvidence(ctx: MeetingContext, objectId: string, sourceId: string) {
  const source = (await visibleSources(ctx.registry)).find(row => row.domain === 'calendar' && row.id === sourceId);
  if (!source || !ctx.workspaceId || !ctx.owner) throw new Error(missingEvent);
  const matches = (await ctx.repos.sourceProjection.locations(objectId)).filter(row => row.source_id === source.id);
  const row = matches[0];
  if (matches.length !== 1 || !row?.active || row.domain !== 'calendar' || row.platform !== source.platform
    || row.identity_key !== source.identityKey || row.registration_revision !== source.revision || row.scope_hash !== source.scopeHash
    || sourceObjectId(source, row.native_id) !== objectId || row.object_id !== objectId) throw new Error(missingEvent);
  const { eventId, calendarId, organizerCalendarId } = row.locator;
  if (!present(eventId) || !present(calendarId) || (source.resource.kind === 'calendar' && calendarId !== source.resource.id)
    || row.native_id !== JSON.stringify([row.platform === 'wecom' ? 'schedule' : organizerCalendarId || calendarId, eventId]))
    throw new Error(missingEvent);
  const visible = source.filter === 'all' || (source.filter === 'involved'
    ? row.roles.values.some(v => v === 'participant' || v === 'organizer') : row.roles.values.includes(source.filter));
  if (!visible) throw new Error(missingEvent);
  const observedAt = row.observed_at.toISOString();
  const reference: MeetingReference = { workspaceId: ctx.workspaceId, sourceId, objectId, platform: row.platform,
    identityKey: row.identity_key, registrationRevision: row.registration_revision, scopeHash: row.scope_hash,
    eventId, calendarId, observedAt };
  return { reference, event: { id: eventId, title: String(row.body.summary ?? ''), source: source.name, observedAt } };
}

export async function selectMeeting(ctx: MeetingContext, source: MaterialSource, input: Record<string, unknown>) {
  if (input.confirmed !== true || !present(input.objectId) || !present(input.sourceId))
    throw new Error('请明确选择一条已核实的日程及来源并确认关联。');
  const { reference } = await calendarEvidence(ctx, input.objectId, input.sourceId);
  if (source.kind === 'meeting-minutes') {
    const { minutes } = await checkOriginal(ctx.repos, ctx.owner, source);
    if (minutes.event_id && minutes.event_id !== reference.eventId) throw new Error('所选日程与纪要记录的原始编号不符。');
  }
  return reference;
}

async function readMeeting(ctx: MeetingContext, saved: MeetingReference) {
  const { reference, event } = await calendarEvidence(ctx, saved.objectId, saved.sourceId);
  // A newer observation can update the displayed title, never the identity.
  if (materialFingerprint({ ...saved, observedAt: reference.observedAt }) !== materialFingerprint(reference))
    throw new Error(missingEvent);
  return event;
}

export async function assertMeetingSource(ctx: MeetingContext, source: MaterialSource) {
  if (source.kind === 'meeting-minutes') {
    const { minutes } = await checkOriginal(ctx.repos, ctx.owner, source);
    if (source.meeting && minutes.event_id && minutes.event_id !== source.meeting.eventId) throw new Error(missingEvent);
  }
  if (source.meeting) return readMeeting(ctx, source.meeting);
}

interface MeetingDetail {
  event?: { id: string; title: string; source: string; observedAt: string };
  minutesId?: string;
  recordingId?: string;
  missing: string[];
  related: { noteId: string; title: string }[];
}

/** The selected snapshot can have an older meeting binding than the draft. */
export async function meetingDetail(ctx: MeetingContext, material: NoteMaterialRow | null,
  selected: MaterialSource | null = material?.source ?? null, hasSavedPages = false) {
  const result: MeetingDetail = { missing: [], related: [] };
  let handwritten = hasSavedPages;
  const recordings = new Set<string>(), minutes = new Set<string>();
  async function include(row: NoteMaterialRow, source: MaterialSource) {
    if (source.kind === 'qwennote') {
      if (row.source.kind !== 'qwennote' || !source.recordingId || source.recordingId !== row.source.recordingId || source.accountFingerprint !== row.source.accountFingerprint
        || !await ctx.canRead?.(row.source)) return false;
      recordings.add(source.recordingId);
    } else if (source.kind === 'meeting-minutes') {
      const checked = await checkOriginal(ctx.repos, ctx.owner, { ...source, originalText: row.source.originalText });
      if (source.meeting && checked.minutes.event_id && checked.minutes.event_id !== source.meeting.eventId) throw new Error(missingEvent);
      minutes.add(checked.minutes.id);
    } else {
      if (!(await ctx.repos.notes.pagesOf(row.note_id)).some(page => page.status === 'saved')) return false;
      handwritten = true;
    }
    return true;
  }

  if (selected && material) {
    let valid = false;
    try { valid = await include(material, selected); }
    catch { result.missing.push(missingMinutes); }
    if (selected.meeting && valid) {
      try { result.event = await readMeeting(ctx, selected.meeting); }
      catch { result.missing.push(missingEvent); }
      if (result.event) {
        const related = await ctx.repos.notes.meetingMaterials(selected.meeting.objectId);
        for (const row of related) {
          if (row.note_id === material.note_id || !row.source.meeting) continue;
          try {
            await readMeeting(ctx, row.source.meeting);
            if (await include(row, row.source)) result.related.push({ noteId: row.note_id, title: row.draft.title });
          } catch { /* Revoked or unverified material cannot disclose even a title. */ }
        }
      }
    }
  }
  if (!selected?.meeting) result.missing.push('尚未关联已核实的日程。');
  // Several documents can belong to one meeting. Never imply that an
  // arbitrary first match is the source document for another material.
  if (!minutes.size) result.missing.push('缺少会议纪要。');
  else result.minutesId = (selected?.kind === 'meeting-minutes' ? selected.minutesId : undefined) ?? (minutes.size === 1 ? [...minutes][0] : undefined);
  if (!recordings.size) result.missing.push('缺少已核实的听记。');
  else result.recordingId = (selected?.kind === 'qwennote' ? selected.recordingId : undefined) ?? (recordings.size === 1 ? [...recordings][0] : undefined);
  if (!handwritten) result.missing.push('缺少手写原稿。');
  return result;
}

import { fingerprintOf, type CropSpec, type NoteCandidate } from './handwriting.js';
import { materialFingerprint } from './material-draft.js';
import { assertMeetingSource, type MeetingContext } from './meeting-material.js';
import { noteDerivedContent, versionReview } from './note-derivation.js';
import { canonicalDocument, documentText, meetingAttribution, parseNoteDocument, type DocumentNode } from './note-document.js';
import { matchesMaterialRevision } from './note-trust.js';
import type { NotePageRow, NoteVersionRow } from './repo.js';
import type { CheckDiscussionEvidence, DiscussionQuote } from './repo/project-discussion.js';
import { hash } from './util.js';

const unavailable = '无法核实当前会议资料，请核对原件、审核版本和来源权限。';
const invalidQuote = '请核对当前版本中的原文和起始位置。';
const validText = (value: unknown): value is string =>
  typeof value === 'string' && !!value.trim() && !/[\uD800-\uDFFF]/u.test(value);

/** Offsets stay in the original UTF-16 text, including whitespace. */
export function selectQuote(transcript: string, text: string, start?: number): DiscussionQuote {
  if (!validText(text)) throw new Error(invalidQuote);
  if (start === undefined) {
    start = transcript.indexOf(text);
    if (start >= 0 && transcript.indexOf(text, start + 1) >= 0)
      throw new Error('原文中有多处相同文字，请指明具体提及的起始位置。');
  }
  if (!Number.isSafeInteger(start) || start < 0 || !transcript.startsWith(text, start)) throw new Error(invalidQuote);
  return { start, end: start + text.length, hash: hash(text) };
}

export function readQuote(transcript: string, quote: DiscussionQuote): string {
  if (!quote || !Number.isSafeInteger(quote.start) || !Number.isSafeInteger(quote.end)
    || quote.start < 0 || quote.end <= quote.start || quote.end > transcript.length) throw new Error(invalidQuote);
  const text = transcript.slice(quote.start, quote.end);
  if (!validText(text) || hash(text) !== quote.hash) throw new Error(invalidQuote);
  return text;
}

// The repository calls this under the same write transaction as the append.
export const checkDiscussionEvidence: CheckDiscussionEvidence = async (value, notes) => {
  const { noteId, versionId, fingerprint, participants, commitments } = value.selection;
  const latest = await notes.latestVersion(noteId);
  const material = await notes.material(noteId);
  const changed = '资料版本或本人审核依据已变化，请重新核对。';
  if (latest?.id !== versionId || latest.fingerprint !== fingerprint || latest.status !== 'approved'
    || (latest.verify_result != null && (latest.verify_result !== 'matches' || latest.verify_fingerprint !== fingerprint))
    || (await notes.getNote(noteId))?.status !== 'approved'
    || material?.source.meeting?.workspaceId !== value.workspaceId || material.published_revision !== material.revision
    || !matchesMaterialRevision(latest, material)) throw new Error(changed);
  const review = versionReview(latest, value.owner, await notes.decisionsOf(noteId));
  if (!review.approved || review.scope === 'unknown' || !participants.length) throw new Error(changed);
  for (const quote of [...participants, ...commitments]) readQuote(material.draft.transcript, quote);
};

// Use the same normalized XML, originals and crops as publication. No remote
// verification is started by a project read, or implied by this comparison.
function checkSnapshot(version: NoteVersionRow, pages: NotePageRow[]) {
  const { originals, crops, documentResources } = version.content;
  if (!Array.isArray(originals) || originals.length !== pages.length
    || pages.some(page => !originals.some(o => o.pageNo === page.page_no && o.sha256 === page.sha256)))
    throw new Error(unavailable);
  const normalized = canonicalDocument(version.doc_snapshot, documentResources.hashes);
  const fingerprint = fingerprintOf(normalized, originals.map(o => o.sha256), crops.map((crop: CropSpec) => crop.sha256));
  if (normalized !== version.normalized_text || fingerprint !== version.fingerprint
    || (version.verify_result !== null && (version.verify_result !== 'matches' || version.verify_fingerprint !== fingerprint)))
    throw new Error(unavailable);
}

// A body-only approval has no trustworthy derived fields. Accept just the
// original plain paragraph under its unique heading, never the document's
// title, candidate list, system status or other text as a discussion quote.
function reviewedBody(version: NoteVersionRow) {
  const blocks = parseNoteDocument(version.doc_snapshot).children.filter((child): child is DocumentNode => typeof child !== 'string');
  function section(heading: string) {
    const matches = blocks.filter(block => block.name === 'h1' && documentText(block) === heading);
    const paragraph = matches.length === 1 && blocks[blocks.indexOf(matches[0]!) + 1];
    if (!paragraph || paragraph.name !== 'p' || paragraph.children.some(child => typeof child !== 'string')) throw new Error(unavailable);
    return paragraph.children.join('');
  }
  if (section('会议日程关联') !== meetingAttribution(version.content.materialSource.meeting)) throw new Error(unavailable);
  return section('整理正文');
}

/** Called in the bound local owner's session. Re-resolve only this note's
 * own source and original event, never another note from the same meeting. */
export async function discussionMaterial(ctx: MeetingContext, noteId: string, versionId: string) {
  try {
    const { notes } = ctx.repos;
    const material = await notes.material(noteId);
    if (!material?.source.meeting || material.source.meeting.workspaceId !== ctx.workspaceId || !ctx.owner.trim()
      || material.published_revision !== material.revision) throw new Error(unavailable);
    const { source } = material;
    if (source.kind === 'qwennote' && (!ctx.canRead || !validText(source.recordingId) || !validText(source.accountFingerprint)
      || source.reference !== source.recordingId || !source.originalText || source.digest !== hash(source.originalText)))
      throw new Error(unavailable);
    if (ctx.canRead && !await ctx.canRead(source)) throw new Error(unavailable);
    const event = await assertMeetingSource(ctx, source);
    const [note, version, decisions] = await Promise.all([notes.getNote(noteId), notes.latestVersion(noteId), notes.decisionsOf(noteId)]);
    if (!event || note?.status !== 'approved' || note.origin !== (source.kind === 'handwriting' ? 'feishu' : source.kind)
      || !version || version.id !== versionId || version.note_id !== noteId || version.status !== 'approved'
      || !validText(version.doc_id) || !matchesMaterialRevision(version, material)) throw new Error(unavailable);
    const { approved, scope, decision } = versionReview(version, ctx.owner, decisions);
    if (!approved || !decision || scope === 'unknown') throw new Error(unavailable);
    const pages = (await notes.pagesOf(noteId)).filter(page => page.status === 'saved');
    checkSnapshot(version, pages);
    const { title, transcript } = material.draft;
    if (!validText(title) || !validText(transcript) || (source.kind === 'handwriting' ? !pages.length : source.originalText !== transcript))
      throw new Error(unavailable);
    const candidates: { id: string; summary: string }[] = [];
    if (scope === 'body') {
      if (reviewedBody(version) !== transcript) throw new Error(unavailable);
    } else {
      const content = noteDerivedContent(version);
      if (content.derivation?.format !== 2 || content.transcript !== transcript || content.title !== title
        || materialFingerprint(content.candidates) !== materialFingerprint(material.draft.candidates)) throw new Error(unavailable);
      for (const { id, summary } of content.candidates as NoteCandidate[]) {
        if (!validText(id) || !validText(summary) || candidates.some(row => row.id === id)) throw new Error(unavailable);
        candidates.push({ id, summary });
      }
    }
    return { noteId, versionId, version: version.version, fingerprint: version.fingerprint, title,
      reviewedAt: decision.decided_at.toISOString(), event, transcript, candidates };
  } catch {
    // Neither source errors nor parser errors may reveal revoked material.
    throw new Error(unavailable);
  }
}

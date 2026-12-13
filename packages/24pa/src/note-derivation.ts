import type { RecognizedNote } from './handwriting.js';
import type { NoteVersionRow, ReviewDecisionRow } from './repo.js';
import { canonicalDerivationSource } from './note-document.js';
import { createHash } from 'node:crypto';

const fields = ['transcript', 'summary', 'candidates', 'unknowns', 'suggestions', 'relativeDates', 'pages', 'doubts', 'diagrams'];
const digest = (value: string): string => createHash('sha256').update(value).digest('hex');
const stable = (value: any): any => Array.isArray(value) ? value.map(stable)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, stable(item)])) : value;
const contentDigest = (content: Record<string, any>, format = 1): string => digest(JSON.stringify(stable(Object.fromEntries((format === 2 ? [...fields, 'title', 'pageOrder', 'materialSource'] : fields).map(key => [key, content[key] ?? null])))));
const emptyContent = (): Record<string, any> => ({ transcript: '', summary: '', candidates: [], unknowns: [], suggestions: [], relativeDates: [], pages: [], doubts: [], diagrams: [], derivedStatus: 'needs_rebuild' });

/** No old derived field survives an edited source, including doubts and
 * suggestions that could otherwise be mistaken for the owner's new text. */
export function freezeNoteDerivation(recognized: RecognizedNote | null, generatedXml: string | null, actualXml: string, fingerprint: string): Record<string, any> {
  if (recognized && generatedXml && canonicalDerivationSource(generatedXml) === canonicalDerivationSource(actualXml)) {
    return { ...recognized, derivedStatus: 'ready', derivation: { format: 2, fingerprint,
      sourceDigest: digest(canonicalDerivationSource(actualXml)), contentDigest: contentDigest(recognized, 2) } };
  }
  return emptyContent();
}

/** Historical approval alone proves neither derivative provenance nor an
 * unchanged derivative payload. Do not mutate the historical credential. */
export function noteDerivedContent(version: Pick<NoteVersionRow, 'content' | 'fingerprint' | 'doc_snapshot'>): Record<string, any> {
  const content = version.content ?? {}, proof = content.derivation;
  try {
    if (content.derivedStatus === 'ready' && [1, 2].includes(proof?.format) && proof.fingerprint === version.fingerprint
      && proof.sourceDigest === digest(canonicalDerivationSource(version.doc_snapshot ?? ''))
      && proof.contentDigest === contentDigest(content, proof.format)) return content;
  } catch { /* Unsupported historical sources cannot gain new trust. */ }
  return emptyContent();
}

// The opaque card carries the scope actually presented at review. Do not infer
// a broader scope from today's ability to reconstruct derived content.
export function reviewScope(decision: ReviewDecisionRow) {
  if (decision.token?.endsWith(':body')) return 'body';
  if (decision.token?.endsWith(':derived')) return 'bodyAndCandidates';
  return 'unknown';
}

/** Bind the credential to this frozen version, including its owner and exact content. */
export function versionReview(version: NoteVersionRow, owner: string | undefined, decisions: ReviewDecisionRow[]) {
  const recorded = decisions.filter(row => row.note_id === version.note_id && row.version_id === version.id);
  if (recorded.length > 1) throw new Error('该版本有多条审核凭证，请先核对决定。');
  const decision = recorded[0];
  const ownerReviewed = !!decision && !!owner?.trim() && decision.reviewer_open_id === owner && decision.fingerprint === version.fingerprint;
  const approved = ownerReviewed && decision?.decision === 'approve';
  return { decision, ownerReviewed, approved, scope: decision ? reviewScope(decision) : null };
}

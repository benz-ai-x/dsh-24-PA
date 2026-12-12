import { createHash, randomBytes } from 'node:crypto';
import { canonicalDocument } from './note-document.js';

// F06/F07 handwriting pure helpers: note document templates, review
// fingerprints, crop geometry, line diffs and the review card payload. The
// registered system-status marker is excluded from fingerprints so refreshing
// the status block itself never invalidates a review (P32).

export const SYSTEM_BLOCK_PREFIX = '【24PA·系统】';
export const NOTE_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_PAGE_BYTES = 10 * 1024 * 1024;
export const MAX_PAGES_PER_NOTE = 50;
/** Recognition batch budget: pages per delegated recognition (P30 到限暂停/分批). */
export const RECOGNITION_PAGE_LIMIT = 20;
export const REVIEW_TOKEN_TTL_MS = 7 * 24 * 3600 * 1000;

/** Doubt categories with high review impact (P30/P73). */
export const DOUBT_KINDS = ['number', 'name', 'abbr', 'date', 'negation', 'checkbox', 'unclear'] as const;
export type DoubtKind = (typeof DOUBT_KINDS)[number];
export const DOUBT_KIND_LABELS: Record<DoubtKind, string> = {
  number: '数字',
  name: '人名',
  abbr: '英文缩写',
  date: '日期',
  negation: '否定词',
  checkbox: '勾选状态',
  unclear: '无法辨认',
};

/** Normalized region relative to the page original (0–1, top-left origin). */
export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DoubtSpec {
  pageNo: number;
  kind: DoubtKind | string;
  quote: string;
  region?: Region;
  /** reliable = model-provided region; estimated = adjusted/clamped; page = whole-page reference. */
  certainty: 'reliable' | 'estimated' | 'page';
  note?: string;
}

export interface DiagramSpec {
  pageNo: number;
  description: string;
  region?: Region;
}

/** Durable crop derived from a page original (P30): identity, transform, bytes. */
export interface CropSpec {
  id: string;
  pageNo: number;
  kind: 'doubt' | 'diagram';
  region: Region;
  certainty: 'reliable' | 'estimated';
  path: string;
  sha256: string;
}

/** Reminder pacing (P33 限频): once sends immediately; daily keeps a floor
 * interval and stops after the cap without a fresh instruction. */
export const REMINDER_DAILY_MIN_INTERVAL_MS = 6 * 3600 * 1000;
export const REMINDER_DAILY_MAX_SENDS = 3;

export function advanceReminder(kind: 'once' | 'daily', sentCount: number, now: number): { status: 'sent' | 'done' | 'pending'; remindAt: Date | null } {
  if (kind === 'once') return { status: 'sent', remindAt: null };
  if (sentCount >= REMINDER_DAILY_MAX_SENDS) return { status: 'done', remindAt: null };
  return { status: 'pending', remindAt: new Date(now + REMINDER_DAILY_MIN_INTERVAL_MS) };
}

export interface NoteCandidate {
  id?: string;
  summary: string;
  sourceId?: string;
  company?: string;
  project?: string;
  assigneeIds?: string[];
  /** Only doubts attributable to this candidate block its execution. */
  unknowns?: string[];
  /** Verbatim quote from the original note proving the action (P34 出处). */
  sourceQuote?: string;
  /** Raw date phrase as written; parsing happens at adoption time. */
  due?: string;
  /** Optional explicit time block: routes the action to a calendar event (P34). */
  start?: string;
  end?: string;
}

/** Legacy notes kept action doubts at document level. Resolve only explicit
 * references and bounded field classes; unrelated document doubts stay global. */
export function candidateUnknowns(candidate: NoteCandidate, index: number, documentUnknowns: readonly string[]): string[] {
  const content = `${candidate.summary} ${candidate.sourceQuote ?? ''}`;
  const linked = documentUnknowns.filter(unknown => {
    const numbers = [...unknown.matchAll(/候选(?:行动)?\s*#?(\d+)/g)].map(match => Number(match[1]));
    if (numbers.length) return numbers.includes(index);
    if ([candidate.summary, candidate.sourceQuote].some(value => value && value.length >= 4 && unknown.includes(value))) return true;
    if (/人名|联系人|负责人|姓名/.test(unknown) && /联系|通知|邀请|邀约|拜访|致电|询问|回复|发给|发送给|转交|交给|负责人|联系人|或|[/?？]/.test(content)) return true;
    if (/日期|时间|截止|周几|哪天/.test(unknown)) return !!(candidate.due || candidate.start || candidate.end) || /排期|安排|开会|会议|预约|截止|提交|交付/.test(content);
    return false;
  });
  return [...new Set([...(candidate.unknowns ?? []), ...linked])];
}


export interface RecognizedNote {
  title?: string;
  pageOrder?: number[];
  materialSource?: import('./material-draft.js').MaterialSource & { originalText?: never };
  transcript: string;
  summary: string;
  suggestions: string[];
  unknowns: string[];
  candidates: NoteCandidate[];
  relativeDates: { original: string; interpretation: string }[];
  /** F07 per-page transcripts; page numbers must match saved pages exactly. */
  pages?: { pageNo: number; transcript: string }[];
  doubts?: DoubtSpec[];
  diagrams?: DiagramSpec[];
}

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Magic-byte sniffing decides the real media type; extensions are hints only. */
export function detectImageMediaType(bytes: Buffer): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

export function extensionOf(mediaType: string): string {
  switch (mediaType) {
    case 'image/png': return 'png';
    case 'image/jpeg': return 'jpg';
    case 'image/webp': return 'webp';
    default: return 'bin';
  }
}

/**
 * Pixel crop box from a normalized region against the page's intrinsic
 * dimensions, clamped to the raster and to a workable minimum; the returned
 * certainty records whether anything had to be adjusted (P30 坐标变换).
 */
export function cropBox(region: Region, width: number, height: number): { box: { left: number; top: number; width: number; height: number }; certainty: 'reliable' | 'estimated' } {
  const clamp01 = (v: number) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
  const x = clamp01(region.x);
  const y = clamp01(region.y);
  const w = Math.min(1 - x, clamp01(region.w));
  const h = Math.min(1 - y, clamp01(region.h));
  let left = Math.round(x * width);
  let top = Math.round(y * height);
  let cw = Math.max(1, Math.round(w * width));
  let ch = Math.max(1, Math.round(h * height));
  let estimated = x !== region.x || y !== region.y || w !== region.w || h !== region.h;
  // Keep a workable minimum so a tiny/uncertain region still yields a legible crop.
  if (cw < 16) {
    const grown = Math.min(16, width);
    left = Math.max(0, Math.min(left - Math.floor((grown - cw) / 2), width - grown));
    cw = grown;
    estimated = true;
  }
  if (ch < 16) {
    const grown = Math.min(16, height);
    top = Math.max(0, Math.min(top - Math.floor((grown - ch) / 2), height - grown));
    ch = grown;
    estimated = true;
  }
  if (left + cw > width) {
    left = Math.max(0, width - cw);
    estimated = true;
  }
  if (top + ch > height) {
    top = Math.max(0, height - ch);
    estimated = true;
  }
  return { box: { left, top, width: cw, height: ch }, certainty: estimated ? 'estimated' : 'reliable' };
}

const xml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function systemLine(statusText: string): string {
  return `${SYSTEM_BLOCK_PREFIX}审核状态：${statusText}`;
}

export function pendingReviewLine(noteId: string, version: number): string {
  return systemLine(`待本人审核 ${noteId} v${version}（尚未经人工审核）`);
}

export function regionText(region: Region): string {
  return `区域 x${region.x.toFixed(3)} y${region.y.toFixed(3)} w${region.w.toFixed(3)} h${region.h.toFixed(3)}`;
}

/**
 * Heuristic: does a routed model id plausibly name a vision-capable model?
 * Feeds a health WARNING only, never a hard gate — a mis-judged id at worst
 * over-warns, and the message always carries the raw model id for the human
 * to overrule (F24: handwriting was once routed to a text-only model and the
 * "route exists" check alone reported ok).
 */
const VISION_MODEL_HINT = /vision|(^|[^a-z])vl([^a-z]|$)|glm-[\d.]*v|[\d]v(?![a-z])|4o|omni|qvq|gemini/i;

export function looksLikeVisionModel(model: string): boolean {
  return VISION_MODEL_HINT.test(model);
}

/** Build the note document XML (registered template; multi-page since F07). */
export function noteDocumentXml(
  noteId: string,
  version: number,
  recognized: RecognizedNote,
  pageInfos: { pageNo: number; sha256: string; mediaType: string; byteSize: number; sourceType: string }[],
): string {
  const status = pendingReviewLine(noteId, version);
  const lines = (items: string[], tag = 'p') => items.map(item => `<${tag}>${xml(item)}</${tag}>`).join('\n');
  const candidateText = (candidate: NoteCandidate) =>
    `${candidate.summary}${candidate.sourceQuote ? `（原文：${candidate.sourceQuote}）` : ''}${candidate.due ? `（日期原话：${candidate.due}）` : ''}${candidate.start && candidate.end ? `（时间块 ${candidate.start} → ${candidate.end}）` : ''}${candidate.sourceId ? `（来源：${candidate.sourceId}）` : ''}${candidate.company ? `（公司：${candidate.company}）` : ''}${candidate.project ? `（项目：${candidate.project}）` : ''}${candidate.assigneeIds ? `（负责人：${candidate.assigneeIds.join('、')}）` : ''}${candidate.unknowns?.length ? `（本候选疑点：${candidate.unknowns.join('；')}）` : ''}`;
  const pages = recognized.pages?.length
    ? recognized.pages
        .map(p => `<h2>第 ${p.pageNo} 页 转写</h2>\n<p>${xml(p.transcript)}</p>`)
        .join('\n')
    : `<h2>第 ${pageInfos[0]?.pageNo ?? 1} 页 转写</h2>\n<p>${xml(recognized.transcript)}</p>`;
  // Crop ids number regioned entries only (doubts first, then diagrams), the
  // same rule generateCrops uses, so document citations match stored crops.
  let cropNo = 0;
  const nextCropId = () => `C${(cropNo += 1)}`;
  const CERTAINTY_LABELS: Record<DoubtSpec['certainty'], string> = { reliable: '可靠', estimated: '估计', page: '页级' };
  const doubts = (recognized.doubts ?? []).map(doubt => {
    const kind = DOUBT_KIND_LABELS[doubt.kind as DoubtKind] ?? String(doubt.kind);
    const where = doubt.region
      ? `${regionText(doubt.region)}（${CERTAINTY_LABELS[doubt.certainty] ?? doubt.certainty}，裁片 ${nextCropId()}）`
      : `整页引用（${CERTAINTY_LABELS[doubt.certainty] ?? doubt.certainty}）`;
    return `<li>第 ${doubt.pageNo} 页【${kind}】“${xml(doubt.quote)}”${doubt.note ? `；${xml(doubt.note)}` : ''}；${where}</li>`;
  });
  const diagrams = (recognized.diagrams ?? []).map(diagram => {
    const where = diagram.region ? `${regionText(diagram.region)}（裁片 ${nextCropId()}）` : '见该页原图';
    return `<li>第 ${diagram.pageNo} 页 图示：${xml(diagram.description)}；${where}（保留原图，不做矢量重绘）</li>`;
  });
  // F24: optional sections render only when they carry content — a short note
  // no longer fills a page with （无） placeholders. Review-critical anchors
  // (status line, full transcript, 原稿索引, 发布说明) always render.
  const sections: string[] = [`<p>${xml(status)}</p>`];
  sections.push(`<h1>整理摘要</h1>\n<p>${xml(recognized.summary)}</p>`);
  sections.push(`<h1>整理正文</h1>\n<p>${xml(recognized.transcript)}</p>`);
  if (recognized.candidates.length) {
    sections.push(`<h1>候选行动（未授权执行）</h1>\n${recognized.candidates.map(candidate => `<li>${xml(candidateText(candidate))}</li>`).join('\n')}`);
  }
  if (doubts.length || recognized.unknowns.length) {
    const doubtBody = doubts.length ? doubts.join('\n') : lines(recognized.unknowns, 'li');
    const extraUnknowns = recognized.unknowns.length && doubts.length ? `\n<h2>其余未知项</h2>\n${lines(recognized.unknowns, 'li')}` : '';
    sections.push(`<h1>疑点与定位（重点复核：数字/人名/缩写/日期/否定/勾选/不清）</h1>\n${doubtBody}${extraUnknowns}`);
  }
  if (diagrams.length) {
    sections.push(`<h1>图示说明</h1>\n${diagrams.join('\n')}`);
  }
  if (recognized.suggestions.length) {
    sections.push(`<h1>AI 建议（推断，非原文）</h1>\n${lines(recognized.suggestions, 'li')}`);
  }
  if (recognized.relativeDates.length) {
    sections.push(`<h1>相对日期依据</h1>\n${recognized.relativeDates.map(r => `<p>原话：${xml(r.original)}；解释：${xml(r.interpretation)}（以上传日期为准解释，保留原话）</p>`).join('\n')}`);
  }
  // Single-page notes would only duplicate 整理正文 under a per-page header.
  if ((recognized.pages?.length ?? 0) > 1) {
    sections.push(`<h1>逐页转写</h1>\n${pages}`);
  }
  if (recognized.materialSource?.kind === 'meeting-minutes') {
    const source = recognized.materialSource;
    sections.push(`<h1>会议纪要来源</h1>\n<p>${xml(source.title)}，纪要编号 ${xml(source.minutesId ?? '')}，备忘编号 ${xml(source.memoId ?? '')}，${source.memoDocId ? '原文档修订 ' + xml(source.memoRevision ?? '未核实') : '本地备忘'}，来源摘要 ${xml(source.digest ?? '')}。</p>`);
  } else if (recognized.materialSource?.kind === 'qwennote') {
    const source = recognized.materialSource;
    sections.push(`<h1>听记来源</h1>\n<p>${xml(source.title)}；类型 ${xml(source.type)}；引用 ${xml(source.reference ?? '见本地读取记录')}；来源摘要 ${xml(source.digest ?? '')}。本资料为文字听记，没有手写图像原稿。</p>`);
  } else sections.push(`<h1>原稿索引</h1>\n${pageInfos.map(p => `<p>第 ${p.pageNo} 页：${p.mediaType}，${p.byteSize} 字节，sha256 ${p.sha256.slice(0, 16)}…，${p.sourceType === 'file' ? '文件原图' : '平台图片（可能已压缩）'}（原件已保存，识别内容为派生副本）</p>`).join('\n')}`);
  const meeting = recognized.materialSource?.meeting;
  if (meeting) sections.push(`<h1>会议日程关联</h1>\n<p>来源 ${xml(meeting.sourceId)}，日程编号 ${xml(meeting.eventId)}，核验时间 ${xml(meeting.observedAt)}。</p>`);
  sections.push(`<h1>发布说明</h1>\n<p>本候选版本尚未经人工审核；批准/退回请使用24私助发送的审核卡按钮，按钮仅对本版本内容指纹有效。模型自报的置信度不作为概率使用；无法辨认的内容保持未知。</p>`);
  return `<title>${xml(recognized.title ? `[24PA] ${recognized.title} ${noteId} v${version}` : `[24PA] 手写笔记 ${noteId} v${version}`)}</title>\n${sections.join('\n')}`;
}

/**
 * Normalize fetched document XML to fingerprint-safe text: block texts in
 * document order, image blocks as position markers, registered system lines
 * excluded. Provider-issued ids and remote tokens never enter the value, so
 * equivalent content yields the same fingerprint across fetches (P31).
 */
export function normalizeDocument(docXml: string): string {
  return canonicalDocument(docXml);
}

/** Fingerprint covers normalized body text plus original and crop resource hashes (P31/P30). */
export function fingerprintOf(normalizedText: string, pageSha256s: readonly string[], cropSha256s: readonly string[] = []): string {
  return sha256Hex(`${normalizedText}\n#原稿\n${pageSha256s.join('\n')}\n#裁片\n${cropSha256s.join('\n')}`);
}

export interface NoteDiff {
  added: string[];
  removed: string[];
}

export function diffNormalized(oldText: string, newText: string): NoteDiff {
  const count = (lines: string[]) => {
    const map = new Map<string, number>();
    for (const line of lines) map.set(line, (map.get(line) ?? 0) + 1);
    return map;
  };
  const oldMap = count(oldText.split('\n'));
  const newMap = count(newText.split('\n'));
  const added: string[] = [];
  const removed: string[] = [];
  for (const [line, n] of newMap) {
    const delta = n - (oldMap.get(line) ?? 0);
    for (let i = 0; i < delta; i++) added.push(line);
  }
  for (const [line, n] of oldMap) {
    const delta = n - (newMap.get(line) ?? 0);
    for (let i = 0; i < delta; i++) removed.push(line);
  }
  return { added, removed };
}

export function newReviewToken(): string {
  return randomBytes(24).toString('hex');
}

/** Feishu interactive card for a pending review version (P31). */
export function reviewCard(noteId: string, version: number, docUrl: string | null, summary: string, fingerprintStart: string, approveToken: string, returnToken: string, headerTemplate?: string, bodyOnly = false, sourceKind?: string): Record<string, unknown> {
  const label = sourceKind === 'meeting-minutes' ? '会议纪要' : sourceKind === 'qwennote' ? '听记资料' : null;
  const elements: Record<string, unknown>[] = [
    {
      tag: 'div',
      text: {
        tag: 'lark_md',
        content: (label ? `**${label} ${noteId} 待审版本 v${version}**` : headerTemplate && headerTemplate.includes('{noteId}')
            ? headerTemplate.replaceAll('{noteId}', noteId).replaceAll('{version}', String(version))
            : `**手写笔记 ${noteId} 待审版本 v${version}**`) + `\n摘要：${summary || '请查看当前正文'}\n内容指纹：${fingerprintStart}…\n请先打开文档核对完整正文、疑点定位与原稿，再批准这一具体版本；按钮仅对本版本指纹有效。批准内容不会执行候选行动。${bodyOnly ? '\n当前正文的摘要与候选需重新整理；本次仅批准正文，旧行动不可执行。' : ''}`,
      },
    },
  ];
  if (docUrl) {
    elements.push({
      tag: 'action',
      actions: [{ tag: 'button', text: { tag: 'plain_text', content: '打开待审文档' }, type: 'default', url: docUrl, value: { pa24: 'noop' } }],
    });
  }
  elements.push({
    tag: 'action',
    actions: [
      { tag: 'button', text: { tag: 'plain_text', content: `${bodyOnly ? '仅批准正文' : '批准'} v${version}` }, type: 'primary', value: { pa24: 'review', token: approveToken } },
      { tag: 'button', text: { tag: 'plain_text', content: '退回修改' }, type: 'danger', value: { pa24: 'review', token: returnToken } },
    ],
  });
  return {
    config: { wide_screen_mode: true },
    header: { title: { tag: 'plain_text', content: `24私助${label ?? '手写'}审核 ${noteId} v${version}` }, template: 'orange' },
    elements,
  };
}

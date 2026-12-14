import { randomUUID } from 'node:crypto';
import { sha256Hex, type RecognizedNote, type NoteCandidate } from './handwriting.js';
import type { DshSession } from './host.js';

interface Original {
  title: string;
  reference?: string;
  meeting?: import('./meeting-material.js').MeetingReference;
  readAt?: string;
  digest?: string;
  /** The explicitly selected external material, not a library mirror. */
  originalText?: string;
}

interface RecordingSource extends Original {
  kind: 'qwennote';
  type: 'transcript' | 'minutes' | 'quick-note';
  // Historical recordings can lack a verifiable account and object ID.
  recordingId?: string;
  accountFingerprint?: string;
  sourceFingerprint?: string;
  bodyDigest?: string;
  sessionId?: string;
  callId?: string;
  toolName?: string;
}

interface MinutesSource extends Original {
  kind: 'meeting-minutes';
  type: 'minutes';
  minutesId: string;
  minutesFingerprint: string;
  memoId: string;
  memoDocId?: string;
  memoRevision?: string;
  candidateIds: string[];
  ownerOpenId: string;
}

export type MaterialSource = (Original & { kind: 'handwriting'; type: 'images' }) | RecordingSource | MinutesSource;
export interface MaterialDraft extends RecognizedNote {
  title: string;
  pageOrder: number[];
  candidates: (NoteCandidate & { id: string })[];
}
export const materialSourceReference = ({ originalText: _text, ...source }: MaterialSource) => source;

const bounded = (value: unknown, max: number, label: string, allowEmpty = true): string => {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && !value.trim())) throw new Error(`${label}需要${allowEmpty ? '' : '非空'}文本，最多 ${max} 字。`);
  return value;
};
const strings = (value: unknown, max = 50): string[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) throw new Error(`列表最多 ${max} 项。`);
  return value.map(v => bounded(v, 1000, '列表项'));
};
const stable = (value: any): any => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
export const materialFingerprint = (value: unknown): string => sha256Hex(JSON.stringify(stable(value)));
export function candidateParameters(candidate: NoteCandidate): Record<string, unknown> {
  return Object.fromEntries(['summary', 'due', 'start', 'end', 'sourceId', 'company', 'project', 'assigneeIds'].filter(key => (candidate as any)[key] !== undefined).map(key => [key, (candidate as any)[key]]));
}
const candidateMatch = (candidate: NoteCandidate) => materialFingerprint({ ...candidateParameters(candidate), sourceQuote: candidate.sourceQuote ?? '' });

/** ID is a relationship, never an authorization. Ambiguous equal candidates
 * get distinct IDs; an explicitly retained ID must belong to this note. */
export function parseMaterialDraft(value: unknown, previous: MaterialDraft | null, pageNos: number[], title: string): MaterialDraft {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('缺少资料草稿。');
  const raw = value as Record<string, any>;
  const old = previous?.candidates ?? [], used = new Set<string>();
  if (!Array.isArray(raw.candidates ?? []) || (raw.candidates?.length ?? 0) > 50) throw new Error('候选行动最多 50 项。');
  const candidates = (raw.candidates ?? []).map((entry: any) => {
    const c = typeof entry === 'string' ? { summary: entry } : entry;
    if (!c || typeof c !== 'object') throw new Error('候选行动格式无效。');
    const result: NoteCandidate = { summary: bounded(c.summary, 500, '行动摘要', false) };
    for (const key of ['sourceQuote', 'due', 'start', 'end', 'sourceId', 'company', 'project'] as const) {
      if (c[key] != null && c[key] !== '') result[key] = bounded(c[key], key === 'sourceQuote' ? 1000 : 300, key);
    }
    if (c.assigneeIds !== undefined) result.assigneeIds = strings(c.assigneeIds, 50);
    if (c.unknowns !== undefined) result.unknowns = strings(c.unknowns, 20);
    let id: string;
    if (c.id) {
      if (!old.some(row => row.id === c.id) || used.has(c.id)) throw new Error('候选关联标识不存在或重复；新行动不要提供 id。');
      id = c.id;
    } else {
      const matches = old.filter(row => !used.has(row.id) && candidateMatch(row) === candidateMatch(result));
      id = matches.length === 1 ? matches[0]!.id : `a-${randomUUID()}`;
    }
    used.add(id);
    return { ...result, id };
  });
  const pageOrder = raw.pageOrder ?? pageNos;
  if (!Array.isArray(pageOrder) || pageOrder.length !== pageNos.length || new Set(pageOrder).size !== pageOrder.length || pageOrder.some((no: unknown) => !pageNos.includes(Number(no)) || !Number.isInteger(no))) throw new Error('原稿页序必须包含全部已保存页，且不得重复或添加不存在的页。');
  const pages = raw.pages === undefined ? [] : raw.pages;
  if (!Array.isArray(pages) || pages.length > 50 || pages.some((p: any) => !pageNos.includes(p?.pageNo))) throw new Error('逐页转写需引用真实原稿页。');
  if (new Set(pages.map((p: any) => p.pageNo)).size !== pages.length) throw new Error('逐页转写页号重复。');
  const doubts = raw.doubts ?? [], diagrams = raw.diagrams ?? [];
  for (const list of [doubts, diagrams]) {
    if (!Array.isArray(list) || list.length > 100) throw new Error('疑点或图示列表超出范围。');
    for (const item of list) {
      if (!pageNos.includes(item?.pageNo)) throw new Error('疑点或图示必须引用真实原稿页。');
      if (item.region && ['x', 'y', 'w', 'h'].some(key => !Number.isFinite(item.region[key]) || item.region[key] < 0 || item.region[key] > 1)) throw new Error('区域坐标需在 0–1 范围。');
    }
  }
  const relativeDates = raw.relativeDates ?? [];
  if (!Array.isArray(relativeDates) || relativeDates.length > 20) throw new Error('相对日期依据最多 20 项。');
  return { title: bounded(raw.title ?? title, 300, '标题', false), transcript: bounded(raw.transcript ?? '', 100000, '正文'),
    summary: bounded(raw.summary ?? '', 4000, '摘要'), pageOrder: [...pageOrder], candidates,
    suggestions: strings(raw.suggestions), unknowns: strings(raw.unknowns),
    relativeDates: relativeDates.map((r: any) => ({ original: bounded(r.original, 300, '日期原话'), interpretation: bounded(r.interpretation, 1000, '日期解释') })),
    ...(pages.length ? { pages: pages.map((p: any) => ({ pageNo: p.pageNo, transcript: bounded(p.transcript, 20000, '逐页转写') })) } : {}),
    ...(doubts.length ? { doubts: doubts.map((d: any) => ({ pageNo: d.pageNo, kind: bounded(d.kind ?? 'unclear', 50, '疑点类型'), quote: bounded(d.quote ?? '', 500, '疑点原话'), certainty: d.region ? 'estimated' as const : 'page' as const, ...(d.region ? { region: d.region } : {}), ...(d.note ? { note: bounded(d.note, 1000, '疑点说明') } : {}) })) } : {}),
    ...(diagrams.length ? { diagrams: diagrams.map((d: any) => ({ pageNo: d.pageNo, description: bounded(d.description, 2000, '图示说明'), ...(d.region ? { region: d.region } : {}) })) } : {}),
  };
}

export function materialDiff(before: MaterialDraft | null, after: MaterialDraft) {
  const fields = ['title', 'transcript', 'summary', 'pageOrder', 'pages', 'doubts', 'unknowns', 'suggestions', 'relativeDates', 'diagrams'] as const;
  const changes = fields.filter(key => materialFingerprint(before?.[key] ?? null) !== materialFingerprint(after[key] ?? null));
  const old = before?.candidates ?? [];
  return { changed: changes.length > 0 || materialFingerprint(old) !== materialFingerprint(after.candidates), fields: changes,
    fieldChanges: changes.map(key => ({ field: key, before: before?.[key] ?? null, after: after[key] ?? null })),
    candidates: after.candidates.map(row => { const prior = old.find(c => c.id === row.id); return { id: row.id, summary: row.summary, before: prior ?? null, after: row, change: !prior ? 'added' : materialFingerprint(prior) === materialFingerprint(row) ? 'unchanged' : 'changed' }; }),
    removed: old.filter(row => !after.candidates.some(c => c.id === row.id)).map(row => ({ id: row.id, summary: row.summary, before: row })),
    reordered: old.filter(row => after.candidates.some(c => c.id === row.id)).map(c => c.id).join() !== after.candidates.filter(row => old.some(c => c.id === row.id)).map(c => c.id).join(),
  };
}

type QwenType = 'transcript' | 'minutes';
const bodyTools = new Map<string, QwenType>([
  ['mcp__qwennote__get_minutes_transcription', 'transcript'],
  ['mcp__qwennote__get_minutes_ai_summary', 'minutes'],
]);
export const qwenMaterialType = (toolName: string) => bodyTools.get(toolName);
// Editing a transcript (including speaker attribution) can also affect its AI summary.
const transcriptEdits = ['mcp__qwennote__replace_minutes_text', 'mcp__qwennote__replace_speaker'];
const summaryEdits = [...transcriptEdits, 'mcp__qwennote__update_minutes_summary'];
export const qwenEditsFor = (type: QwenType) => type === 'transcript' ? transcriptEdits : summaryEdits;
type MountedTool = { name: string; parameters: Record<string, unknown> };
export interface QwenAccess {
  tools: MountedTool[];
  configuration: string;
}

/** Host registration, the local role's resolved scope and today's configuration
 * must all agree. A schema change cannot reinterpret an older call. */
export function qwenAccess(tools: readonly MountedTool[], active: readonly string[] | undefined,
  allowed: readonly string[], configuration: string): QwenAccess {
  const mounted = tools.filter(({ name }) => name.startsWith('mcp__qwennote__') && active?.includes(name)
    && (allowed.includes(name) || allowed.includes('mcp__qwennote__*')));
  const schemas = mounted.map(({ name, parameters }) => ({ name, parameters })).sort((a, b) => a.name.localeCompare(b.name));
  return { tools: mounted, configuration: materialFingerprint({ configuration, schemas }) };
}

export interface QwenReadObservation {
  sessionId: string;
  callId: string;
  toolName: string;
  configuration: string;
  readAt: string;
  startedAt?: string;
  pendingEdit?: boolean;
  state: 'succeeded' | 'failed' | 'unverified';
  recordingId?: string;
  accountFingerprint?: string;
  bodyDigest?: string;
}

function objectValue(value: unknown): Record<string, any> | null {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return null; }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : null;
}

const nativeId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_.:@-]{1,256}$/.test(id);

export function qwenBody(payload: Record<string, any> | null, key: string, recordingId: string, type: QwenType) {
  const accountKey = key === 'minutesId' ? 'accountId' : 'account_id';
  const field = type === 'transcript' ? 'transcription' : 'summary';
  if (!payload || payload[key] !== recordingId || !nativeId(payload[accountKey])
    || Object.keys(payload).some(k => ![key, accountKey, field, 'title'].includes(k))) return null;
  const content: unknown = payload[field];
  if (typeof content !== 'string'
    || /^(?:null|\[\s*\]|\{\s*\}|\(.*returned no model-visible content\)|\[unsupported MCP content.*\])$/i.test(content.trim())) {
    return null;
  }
  return { text: content, accountId: payload[accountKey] };
}

/** Only the two single-record body readers have a known purpose. For the
 * projected MCP text accept a single self-identifying JSON record. Unknown
 * envelopes, metadata, bare strings and host placeholders stay unverified. */
function inspectQwenRead(session: DshSession, callId: unknown, access: QwenAccess) {
  if (typeof callId !== 'string' || !callId.trim()) return null;
  const events = session.ownEvents();
  const calls = events.filter(e => e.type === 'tool/call' && e.data.callId === callId);
  const results = events.filter(e => e.type === 'tool/result' && e.data.message?.toolCallId === callId);
  const call = calls[0], result = results.at(-1);
  if (!call || typeof call.time !== 'number' || !Number.isFinite(new Date(call.time).getTime())) return null;
  const toolName = call.data.name, type = qwenMaterialType(toolName), edit = summaryEdits.includes(toolName);
  const tools = access.tools.filter(tool => tool.name === toolName);
  if ((!type && !edit) || tools.length !== 1) return null;
  const observation: QwenReadObservation = { sessionId: session.id, callId, toolName, configuration: access.configuration,
    readAt: new Date(call.time).toISOString(), state: 'unverified' };
  const parameters = tools[0]!.parameters, args = objectValue(call.data.arguments);
  const keys = ['minutesId', 'minutes_id'].filter(key => parameters?.type === 'object'
    && objectValue(parameters.properties)?.[key]?.type === 'string' && Array.isArray(parameters.required) && parameters.required.includes(key));
  const key = keys[0];
  // Only the registered argument identifies the target. Never extract an
  // account, a target or proof of reading from the editor's response.
  if (calls.length === 1 && key && keys.length === 1 && args && nativeId(args[key])
    && (edit ? !('minutesId' in args && 'minutes_id' in args) : Object.keys(args).length === 1)) observation.recordingId = args[key];
  if (!result) {
    if (!edit) return null;
    observation.pendingEdit = true;
    return { observation };
  }
  if (typeof result.time !== 'number' || result.time < call.time || !Number.isFinite(new Date(result.time).getTime())) return { observation };
  observation.startedAt = observation.readAt;
  observation.readAt = new Date(result.time).toISOString();
  const seq = (call as { seq?: number }).seq, sources = (result as { sourceEventSeqs?: number[] }).sourceEventSeqs;
  if (calls.length !== 1 || results.length !== 1 || events.indexOf(call) >= events.indexOf(result)
    || call.data.turn !== result.data.turn || call.data.step !== result.data.step
    || !Number.isInteger(call.data.turn) || !Number.isInteger(call.data.step)
    || !Number.isInteger(seq) || sources?.length !== 1 || sources[0] !== seq
    || result.data.message.role !== 'tool' || result.data.message.source?.kind !== 'tool'
    || result.data.message.source.callId !== callId) return { observation };

  if (edit) {
    // A timeout, an MCP error or a repaired unknown outcome does not prove
    // that the server left the body untouched. Only trust a host refusal.
    const error = result.data.error;
    if (result.data.message.isError === true && ((error?.name === 'AbortError' && error.code === 'ABORTED_BEFORE_DISPATCH')
      || (error?.name === 'ApprovalError' && ['APPROVAL_REJECTED', 'APPROVAL_CANCELLED', 'APPROVAL_UNAVAILABLE'].includes(error.code)))) {
      observation.state = 'failed';
    }
    return { observation };
  }
  if (result.data.message.isError || result.data.error) {
    observation.state = 'failed';
    return { observation };
  }
  const blocks = result.data.message.content;
  if (!key || !observation.recordingId || result.data.message.isError !== false || !Array.isArray(blocks) || blocks.length !== 1 || blocks[0]?.type !== 'text'
    || typeof blocks[0].text !== 'string' || blocks[0].text.length > 200000) return { observation };
  const payload = objectValue(blocks[0].text);
  const body = qwenBody(payload, key, observation.recordingId, type!);
  if (!body?.text.trim()) return { observation };
  const { accountId, text: content } = body;
  observation.state = 'succeeded';
  observation.accountFingerprint = materialFingerprint(['qwennote', accountId]);
  observation.bodyDigest = sha256Hex(content);
  return { observation, content, type, turn: call.data.turn };
}

export function qwenReadObservation(session: DshSession, callId: unknown, access: QwenAccess): QwenReadObservation | null {
  return inspectQwenRead(session, callId, access)?.observation ?? null;
}

// Match one direct request and its exact object. Never interpret quoted
// speech, the imported body or a different recording mentioned later as consent.
export function confirmsQwenImport(text: string, recordingId: string | undefined, type: QwenType) {
  if (!recordingId) return false;
  const request = text.trim().replace(/[。！!.]$/u, '');
  const chinese = /^(?:请)?(?:帮我|替我)?(?:保存|导入|留存|存档)\s*(?:听记\s*)?([A-Za-z0-9_.:@-]{1,256})\s*的?\s*(会议文字|转写(?:原文)?|(?:AI\s*)?纪要)(?:(?:保存)?(?:为|到|成)(?:本地|待整理)?草稿)?(?:[，,](?:但)?(?:不要|不)执行行动)?$/iu.exec(request);
  const english = /^(?:please\s+)?(?:save|import)\s+(?:the\s+)?(transcript|minutes)\s+(?:of|for)\s+([A-Za-z0-9_.:@-]{1,256})(?:\s+as\s+(?:a\s+)?(?:local\s+)?draft)?$/iu.exec(request);
  const id = chinese?.[1] ?? english?.[2];
  const kind = chinese?.[2] ?? english?.[1] ?? '';
  return id === recordingId && type === (/(纪要|minutes)$/iu.test(kind) ? 'minutes' : 'transcript');
}

export function qwenReadEvidence(session: DshSession, callId: unknown, access: QwenAccess) {
  const read = inspectQwenRead(session, callId, access);
  if (!read || read.observation.state !== 'succeeded' || !read.content || !read.type) {
    throw new Error('需要本次本地会话中唯一且成功的 QwenNote 转写或纪要读取回执，须能核实来源账号、原始编号和正文。');
  }
  return { ...read.observation, content: read.content, type: read.type, turn: read.turn as number };
}

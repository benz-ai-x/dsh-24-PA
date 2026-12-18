import type { DshSession } from './host.js';
import { hash, jsonFingerprint } from './util.js';

// The mounted QwenNote MCP schema and the native DSH call/result pair
// are the source of this evidence. Draft creation and authorization live with their callers.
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
  return { tools: mounted, configuration: jsonFingerprint({ configuration, schemas }) };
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
  observation.accountFingerprint = jsonFingerprint(['qwennote', accountId]);
  observation.bodyDigest = hash(content);
  return { observation, content, type, turn: call.data.turn };
}

export function qwenReadObservation(session: DshSession, callId: unknown, access: QwenAccess): QwenReadObservation | null {
  return inspectQwenRead(session, callId, access)?.observation ?? null;
}

export function qwenReadEvidence(session: DshSession, callId: unknown, access: QwenAccess) {
  const read = inspectQwenRead(session, callId, access);
  if (!read || read.observation.state !== 'succeeded' || !read.content || !read.type) {
    throw new Error('需要本次本地会话中唯一且成功的 QwenNote 转写或纪要读取回执，须能核实来源账号、原始编号和正文。');
  }
  return { ...read.observation, content: read.content, type: read.type, turn: read.turn as number };
}

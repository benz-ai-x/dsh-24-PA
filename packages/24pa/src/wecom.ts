import { CliUnavailableError } from './cli-source.js';
import { runCliProcess } from './cli-gateway.js';
import { Temporal } from '@js-temporal/polyfill';

// Controlled wecom-cli gateway (F16): fixed argv arrays (never a shell
// string), the CLI's JSON output decides success, and the three observed
// envelope shapes map onto the same outcome vocabulary as lark.ts.
//
// Contract (research: docs/research/F16-企微日程待办实现研究.md, measured on
// @wecom/cli 1.3.4):
// - success: exit 0, stdout JSON. Business fields are mixed with the
//   `security_notice` / `extra_identity_context` prefix fields, which are
//   stripped from `data` (kept in `raw`) so callers never mistake them for
//   business output.
// - business error A ("errcode body"): exit 1, stdout
//   `{errcode, errmsg, help_message?}` — 850002 not authorized, 850003
//   authorization expired, 853006 not available for the corporation. The
//   help_message carries the in-app authorization link and must stay
//   available verbatim for diagnostics.
// - business error B ("error body"): exit 1, stdout
//   `{error: {code, message}}` — platform limits and parameter errors.
// - CLI argument errors exit 1 with usage text on stderr; unknown commands
//   exit 2. Business responses (including errors) arrive on stdout.
// - timeouts settle as outcome "unknown": verify the real object first.

/**
 * What each WeCom service is called, in each language the plugin ships. The server side reads it here; the panel keeps its own
 * copy, since it cannot import this file, and a unit test keeps the two equal.
 */
export const WECOM_SERVICE_NAMES: Readonly<Record<string, { readonly zh: string; readonly en: string }>> = {
  calendar: { zh: '日程', en: 'Calendar' }, todo: { zh: '待办', en: 'Todo' }, push: { zh: '推送', en: 'Push' },
};

export interface WecomCliOptions {
  bin: string;
  timeoutMs: number;
  env?: Record<string, string | undefined>;
  cwd?: string;
}

export class WecomCliError extends Error {
  constructor(
    message: string,
    public readonly outcome: 'failed' | 'unknown' | 'invalid-envelope',
    public readonly errcode?: number,
    public readonly helpMessage?: string,
    public readonly detail?: unknown,
  ) {
    super(message);
    this.name = 'WecomCliError';
  }
}

export function wecomFailure(error: unknown) {
  if (error instanceof CliUnavailableError) return 'connectorUnavailable';
  if (!(error instanceof WecomCliError)) return 'fault';
  if (error.errcode === 850002) return 'unauthorized';
  if (error.errcode === 850003) return 'expired';
  if (error.errcode === 853006) return 'unavailable';
  return error.outcome === 'unknown' ? 'timeout' : 'fault';
}

// Only forward a WeCom authorization page. Never copy the surrounding CLI
// output, OAuth callbacks, nested redirects or arbitrary query fields.
const renewalFields = new Set(['service', 'from', 'forceInnerBrowser', 'aibotid', 'str_aibotid', 'type',
  'ww_vw', 'ww_vh', 'for_native', 'bar_style_type', 'pc_bar_bg', 'hide_more_btn']);
export type WecomService = 'calendar' | 'todo';
const renewalTargets = { calendar: { type: '2', service: 'calendar' }, todo: { type: '5', service: 'tasks' } };
export function wecomRenewal(error: unknown, service: WecomService, authority: string): string | undefined {
  if (!(error instanceof WecomCliError) || !['unauthorized', 'expired'].includes(wecomFailure(error))) return;
  const link = error.helpMessage?.match(/https:\/\/[^\s<>"'，。；（）()]+/i)?.[0];
  if (!link) return;
  try {
    const url = new URL(link);
    if (url.origin !== 'https://work.weixin.qq.com' || url.username || url.password || url.hash) return;
    const expected = renewalTargets[service], params = url.searchParams;
    if (url.pathname === '/ai/aiHelper/authorizationList') {
      if (params.get('type') !== expected.type) return;
    } else if (url.pathname !== '/auth' || params.get('service') !== expected.service) return;
    for (const [key, value] of params) {
      if (!renewalFields.has(key) || params.getAll(key).length !== 1 || !/^[\w,.-]{1,128}$/.test(value)) return;
      if (key === 'type' && value !== expected.type || key === 'service' && value !== expected.service) return;
      // Never guess an equivalence between a numeric ID and a string alias.
      if ((key === 'aibotid' || key === 'str_aibotid') && 'bot:' + value !== authority) return;
    }
    return url.href;
  } catch { return; }
}

export interface WecomCliResult {
  /** Parsed stdout with the identity prefix fields stripped. */
  data: any;
  /** Parsed stdout as returned (prefix fields included). */
  raw: any;
}

// Some service responses contain both identities. A generic security notice
// has neither, in which case a fresh whoami supplies the second observation.
export function wecomActor(raw: unknown) {
  const context = String((raw as any)?.extra_identity_context ?? '').replace(/\s+/g, ' ');
  const person = /授权真人用户身份：\s*名字：(.+?)\s*ID：([A-Za-z0-9_-]+)/.exec(context);
  const bot = /机器人身份：\s*名字：.+?\s*ID：([A-Za-z0-9_-]+)/.exec(context);
  if (!person || !bot) {
    if (/授权真人用户身份：|机器人身份：/.test(context)) throw new Error('企微身份回执不完整，请重新核对账号和机器人。');
    return null;
  }
  return { name: person[1]!.trim(), ownerId: person[2]!, authority: 'bot:' + bot[1]! };
}

const PREFIX_FIELDS = ['security_notice', 'extra_identity_context', 'help_instruction'] as const;

/** Scalar list flags take separate argv tokens in CLI 1.3.4, unlike JSON --items. */
export function wecomTodoListArgs(limit: number, cursor?: string): string[] {
  return ['todo', 'list', '--status-filter', 'proceed', 'finished', '--limit', String(limit), ...(cursor ? ['--cursor', cursor] : [])];
}

function stripPrefixFields(parsed: Record<string, any>): Record<string, any> {
  const data: Record<string, any> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if ((PREFIX_FIELDS as readonly string[]).includes(key)) continue;
    data[key] = value;
  }
  return data;
}

export function runWecomCli(options: WecomCliOptions, args: readonly string[]): Promise<WecomCliResult> {
  // wecom-cli has no --profile and no --json flag: JSON is the default
  // output shape and credentials are machine-global (~/.config/wecom).
  // Process management lives in the shared cli-gateway skeleton (F33); the
  // three observed envelope shapes are judged below.
  return runCliProcess({
    bin: options.bin,
    argv: args,
    timeoutMs: options.timeoutMs,
    env: { ...options.env, NO_COLOR: '1' },
    cwd: options.cwd,
    fail: (kind, cause) => {
      if (kind === 'timeout') return new WecomCliError('企微 CLI 超时；结果未知，请先核对企微中的实际对象，不要盲目重试。', 'unknown');
      if (kind === 'limit') return new WecomCliError('企微 CLI 输出超过读取上限。', 'invalid-envelope');
      if (kind === 'argv') return new WecomCliError('CLI 参数必须是固定字符串数组。', 'invalid-envelope');
      return new WecomCliError(`无法启动企微 CLI（${options.bin}）：${cause?.message ?? ''}`, 'failed', undefined, undefined, cause);
    },
  }).then(({ stdout, stderr, exitCode: code }) => {
    let parsed: any;
    try {
      parsed = JSON.parse(stdout.trim());
    } catch {
      throw new WecomCliError(
        `企微 CLI 未返回 JSON（exit ${code}）；检查安装与授权${stderr ? `：${stderr.trim().slice(0, 200)}` : '。'}`,
        'invalid-envelope',
        undefined,
        undefined,
        { stdout, stderr },
      );
    }
    if (code === 0) {
      return { data: stripPrefixFields(parsed), raw: parsed };
    }
    if (typeof parsed.errcode === 'number') {
      throw new WecomCliError(
        `企微 CLI 失败（errcode ${parsed.errcode}）：${parsed.errmsg ?? '无错误说明'}`,
        'failed',
        parsed.errcode,
        typeof parsed.help_message === 'string' ? parsed.help_message : undefined,
        parsed,
      );
    }
    if (parsed?.error && typeof parsed.error.code !== 'undefined') {
      throw new WecomCliError(
        `企微 CLI 失败（${parsed.error.code}）：${parsed.error.message ?? '无错误说明'}`,
        'failed',
        Number.isSafeInteger(parsed.error.code) ? parsed.error.code : undefined,
        undefined,
        parsed,
      );
    }
    throw new WecomCliError(`企微 CLI 返回不受支持的结果信封（exit ${code}）。`, 'invalid-envelope', undefined, undefined, parsed);
  });
}

// ---- wall-clock helpers -----------------------------------------------------
//
// wecom-cli exchanges local wall-clock strings ("YYYY-MM-DD HH:mm:ss", and
// "YYYY-MM-DD" for date-only values) in the configured workspace timezone,
// while the ledger stores timestamptz. These two functions are the only
// place that conversion happens.

function partsInZone(date: Date, timeZone: string): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) map[part.type] = part.value;
  return map;
}

/** Format an instant as wecom wall-clock text in the workspace timezone. */
export function wecomWallTime(date: Date, timeZone: string): string {
  const p = partsInZone(date, timeZone);
  const hour = p.hour === '24' ? '00' : p.hour;
  return `${p.year}-${p.month}-${p.day} ${hour}:${p.minute}:${p.second ?? '00'}`;
}

/** Parse a wecom wall-clock string (date or datetime) in the workspace timezone. */
export function wecomParseWallTime(value: string, timeZone: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h = '00', mi = '00', s = '00'] = m;
  const asUtc = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
  if (Number.isNaN(asUtc)) return null;
  // Two-pass offset resolution: wall time read as UTC, corrected by the
  // zone's offset at that instant (sufficient for non-DST China timelines;
  // a DST boundary inside one request's window would still converge on the
  // retry pass because the projection refreshes from the next sync).
  const offset1 = tzOffsetMillis(new Date(asUtc), timeZone);
  const offset2 = tzOffsetMillis(new Date(asUtc - offset1), timeZone);
  return new Date(asUtc - offset2);
}

/** A remote wall time has no UTC offset. Preserve a matching known instant;
 * otherwise accept only an unambiguous mapping (DST gaps/folds stay unknown). */
export function wecomObservedWallTime(value: string, timeZone: string, known: Date | null): Date | null {
  if (known && Number.isFinite(known.getTime()) && wecomWallTime(known, timeZone) === value) return known;
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return null;
  try {
    const local = Temporal.PlainDateTime.from(value.replace(' ', 'T'), { overflow: 'reject' });
    return new Date(local.toZonedDateTime(timeZone, { disambiguation: 'reject' }).epochMilliseconds);
  } catch { return null; }
}

function tzOffsetMillis(date: Date, timeZone: string): number {
  const p = partsInZone(date, timeZone);
  const hour = p.hour === '24' ? '00' : p.hour;
  const asUtc = Date.parse(`${p.year}-${p.month}-${p.day}T${hour}:${p.minute}:${p.second ?? '00'}Z`);
  return asUtc - date.getTime();
}

// ---- F23: proactive service-auth renewal alert --------------------------------

export function wecomRenewalGuide(label: string, link?: string) {
  const action = link ? `请在企业微信内[点击这里](${link})授权「${label}」。`
    : `请本人打开企业微信「工作台 → 智能机器人 → 对应机器人 → 授权管理」，授权「${label}」。`;
  return action + `若机器人由他人创建，请联系创建者处理「${label}」，勿转发本人授权链接。完成后重新检查这一项。`;
}

export interface WecomAuthAlertPlan {
  /** Day-scoped outbox dedup key: repeats within the same day collapse. */
  dedupKey: string;
  /** Owner-facing notification text (validated renewal guidance). */
  text: string;
}

/**
 * Pure decision for the wecom auth monitor: returns a renewal alert when any
 * enabled service reports unauthorized/expired (850002/850003 semantics),
 * null when everything is fine. Structural input keeps this free of the
 * runtime's diagnostics types (no import cycle).
 */
export function wecomAuthAlertPlan(
  services: ReadonlyArray<{ id: string; state: string; helpMessage?: string }>,
  dayKey: string,
): WecomAuthAlertPlan | null {
  const renewals = services.filter(s => s.state === 'unauthorized' || s.state === 'expired');
  if (renewals.length === 0) return null;
  const ids = renewals.map(s => s.id).sort().join(',');
  const lines = renewals.map(s => {
    const label = WECOM_SERVICE_NAMES[s.id]?.zh ?? s.id;
    const stateLabel = s.state === 'expired' ? '已过期' : '未授权';
    return `- ${label}：${stateLabel}。${s.helpMessage || wecomRenewalGuide(label)}`;
  });
  return {
    dedupKey: `wecom-auth:${ids}:${dayKey}`,
    text: `请在企业微信内按以下指引逐项授权，完成后再检查一次。\n${lines.join('\n')}`,
  };
}

import { platformMessageKey } from './util.js';
// Controlled lark-cli gateway: fixed argv arrays (never a shell string), the
// official `--json` envelope decides success, and partial results are treated
// as "verify first" instead of success. Process management lives in the
// shared cli-gateway skeleton (F33); only the lark envelope semantics are
// judged here.

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCliProcess } from './cli-gateway.js';

/** DSH's 1.0.100 connector reads the user verification. Older CLI installations
 * report it at the top level. A contradictory or incomplete proof never passes. */
export function verifiedLarkUser(data: any): boolean {
  const user = data?.identities?.user;
  if (!user || data.verified === false || user.verified === false || user.available === false ||
    (user.tokenStatus !== undefined && user.tokenStatus !== 'valid') ||
    ['expired', 'invalid', 'missing', 'not_configured', 'needs_refresh'].includes(user.status)) return false;
  if (user.verified !== undefined) return user.available === true && user.verified === true;
  return data.verified === true && user.tokenStatus === 'valid';
}

export interface LarkCliOptions {
  bin: string;
  profile: string;
  timeoutMs: number;
  env?: Record<string, string | undefined>;
  cwd?: string;
}

export class LarkCliError extends Error {
  constructor(
    message: string,
    public readonly outcome: 'failed' | 'unknown' | 'invalid-envelope',
    public readonly detail?: unknown,
  ) {
    super(message);
    this.name = 'LarkCliError';
  }
}

export interface LarkCliResult {
  data: any;
  raw: any;
}

/** The profile that names none in particular: the CLI's current configuration, which the official Feishu plugin manages. */
export const DEFAULT_LARK_PROFILE = 'default';

export function runLarkCli(options: LarkCliOptions, args: readonly string[], stdinContent?: string): Promise<LarkCliResult> {
  // #307: the official Feishu plugin links the app and signs in against the CLI's current configuration and passes no
  // profile. A named profile still selects its own; the default follows what the plugin page manages.
  const profile = options.profile && options.profile !== DEFAULT_LARK_PROFILE ? ['--profile', options.profile] : [];
  return runCliProcess({
    bin: options.bin,
    argv: [...profile, ...args, '--json'],
    timeoutMs: options.timeoutMs,
    env: {
      ...options.env,
      LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1',
      LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1',
    },
    cwd: options.cwd,
    stdinContent,
    fail: (kind, cause) => {
      if (kind === 'timeout') return new LarkCliError('飞书 CLI 超时；结果未知，请先核对飞书中的实际对象，不要盲目重试。', 'unknown');
      if (kind === 'limit') return new LarkCliError('飞书 CLI 输出超过读取上限。', 'invalid-envelope');
      if (kind === 'argv') return new LarkCliError('CLI 参数必须是固定字符串数组。', 'invalid-envelope');
      return new LarkCliError(`无法启动飞书 CLI（${options.bin}）：${cause?.message ?? ''}`, 'failed', cause);
    },
  }).then(({ stdout, stderr, exitCode: code }) => {
    const source = code === 0 ? stdout : stderr;
    let parsed: any;
    try {
      parsed = JSON.parse(source.trim());
    } catch {
      throw new LarkCliError(`飞书 CLI 未返回 JSON（exit ${code}）；检查安装、profile 与授权。`, 'invalid-envelope', { stdout, stderr });
    }
    if (code !== 0 || parsed.ok === false) {
      throw new LarkCliError(parsed.error?.message || `飞书 CLI 失败（exit ${code}）。`, 'failed', parsed);
    }
    // lark-cli ≥1.0.87 的部分子命令（auth status 等）成功时返回无 ok 信封的裸对象：
    // exit 0 且无 error 字段视为成功，其余形态仍不受支持。
    if (parsed.ok !== true && !(parsed.ok === undefined && parsed.error === undefined)) {
      throw new LarkCliError('飞书 CLI 返回不受支持的结果信封，不能记作成功。', 'invalid-envelope', parsed);
    }
    return { data: parsed.data ?? parsed, raw: parsed };
  });
}

// F19（spec 2.3）：原生语音消息发送。lark-cli --audio 只收 cwd 相对路径的
// opus/ogg 本地文件（自动上传），因此字节先落临时目录、发送后必清理；
// 幂等键与 outbox dedup 语义对齐（≤50 字符、同键 1 小时去重）。
export async function sendLarkAudioMessage(
  options: LarkCliOptions,
  userId: string,
  ogg: Buffer,
  idempotencyKey: string,
  beforeDispatch?: () => Promise<void>,
): Promise<{ messageId: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'pa24-audio-'));
  try {
    const rel = 'digest.ogg';
    await writeFile(join(dir, rel), ogg);
    await beforeDispatch?.();
    const result = await runLarkCli(
      { ...options, cwd: dir },
      ['im', '+messages-send', '--as', 'bot', '--user-id', userId, '--audio', `./${rel}`, '--idempotency-key', platformMessageKey('feishu', 'audio', idempotencyKey, userId)],
    );
    const messageId = result.data?.message_id ?? result.data?.data?.message_id;
    if (typeof messageId !== 'string' || !messageId) {
      throw new LarkCliError('飞书 CLI 未返回语音 message_id。', 'invalid-envelope', result.raw);
    }
    return { messageId };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

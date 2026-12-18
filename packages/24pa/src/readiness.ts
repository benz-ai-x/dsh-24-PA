import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { CLI_SOURCE_LABELS, CliUnavailableError, type CliLocation, type VendorCli } from './cli-source.js';
import type { PaConfig } from './config.js';
import type { PaDb } from './db.js';
import { DEFAULT_LARK_PROFILE } from './lark.js';
import { usesWecomCli } from './source-config.js';

export type ReadinessItem = { id: string; state: 'ok' | 'warn' | 'error' | 'info'; message: string; detail?: unknown };
export interface ReadinessInput {
  startedAt: string | null;
  startupError: { message: string } | null;
  closed: boolean;
  config: PaConfig | null;
  configError: string | null;
  loadedAt: string | null;
  sourceHash: string;
  workspace: { statePath: string } | null;
  db: Pick<PaDb, 'kind' | 'filePath'> | null;
  transport: { name: string } | null;
  transportError: string | null;
  lastReceivedAt: string | null;
  lastSentAt: string | null;
  accessSessionId: string | null;
  localSessionId: string | null;
  connectorVersions(): string[] | null;
  findCli(id: VendorCli): CliLocation | CliUnavailableError;
}

export function readiness(input: ReadinessInput): { startedAt: string | null; items: ReadinessItem[] } {
  const items: ReadinessItem[] = [];
  const config = input.config;
  const versions = resolveVersions();
  // On the official-connector line the readiness says which connector versions are installed (#306).
  const connectors = input.connectorVersions();
  items.push({
    id: 'host',
    state: input.startupError ? 'error' : input.closed ? 'error' : 'ok',
    message: input.startupError
      ? `启动未完成：${input.startupError.message}`
      : input.closed
        ? '插件已停止'
        : `24私助 Host 运行中（Node ${process.version}，dsh ${versions.dsh}，24私助插件 ${versions.plugin}，飞书 SDK ${versions.sdk}${connectors ? `，官方连接器 ${connectors.join('、') || '未安装'}` : ''}）`,
  });
  items.push({
    id: 'config',
    state: config ? 'ok' : 'error',
    message: config
      ? `配置有效：模式=${config.mode === 'feishu' ? '飞书' : '体验'}，profile=${config.larkProfile}${config.larkProfile === DEFAULT_LARK_PROFILE ? '' : '（具名 profile：官方飞书插件页只管理 lark-cli 当前生效的配置，是否同一份需本人核对）'}，加载于 ${input.loadedAt ? new Date(input.loadedAt).toLocaleString('zh-CN', { timeZone: config.timeZone, hour12: false }) : '未知'}`
      : (input.configError ?? '尚未加载配置'),
    detail: config ? { source: join(input.workspace?.statePath ?? '', 'AGENTS.md'), hash: input.sourceHash.slice(0, 16) } : undefined,
  });
  items.push({
    id: 'postgres',
    state: input.db ? 'ok' : 'error',
    message: input.db
      ? input.db.kind === 'sqlite'
        ? `SQLite 业务账本已连接（${basename(input.db.filePath ?? '')}）`
        : 'PostgreSQL 业务账本已连接'
      : (input.configError && input.configError.includes('数据库') ? input.configError : 'PostgreSQL 未连接'),
  });
  items.push({
    id: 'workspace',
    state: input.workspace ? 'ok' : 'error',
    message: input.workspace ? `工作区：${input.workspace.statePath}` : '尚未绑定工作区目录',
  });
  items.push({
    id: 'feishu',
    // Feishu mode without a lark-cli that can run is a channel that was refused, not a soft state.
    state: input.transport ? 'ok' : input.configError && input.config?.mode === 'demo' ? 'info'
      : config?.mode === 'feishu' && input.findCli('lark') instanceof CliUnavailableError ? 'error' : 'warn',
    message: input.transport
      ? `飞书长连接已启动（${input.transport.name}）；收 ${input.lastReceivedAt ?? '无'} / 发 ${input.lastSentAt ?? '无'}`
      : (input.transportError ?? '未启动'),
  });
  const cli = cliReadiness(config, input.findCli);
  if (cli) items.push(cli);
  items.push({
    id: 'sessions',
    state: input.accessSessionId && input.localSessionId ? 'ok' : 'warn',
    message: input.accessSessionId
      ? `飞书接入会话 ${input.accessSessionId}；本地助理会话 ${input.localSessionId ?? '未建立'}`
      : '固定会话尚未建立',
  });
  return { startedAt: input.startedAt, items };
}

/**
 * How each CLI is supplied (#306). A CLI the configuration calls for is an error when nothing supplies it or it
 * cannot run as given. Demo mode calls for no lark-cli: a missing one is then information, not a fault.
 */
function cliReadiness(config: PaConfig | null, findCli: ReadinessInput['findCli']): ReadinessItem | null {
  if (!config) return null;
  const called = { lark: config.mode === 'feishu', wecom: usesWecomCli(config) };
  const lines: string[] = [];
  let state: ReadinessItem['state'] = 'ok';
  for (const cli of ['lark', 'wecom'] as const) {
    const name = `${cli}-cli`, found = findCli(cli);
    // A CLI the configuration calls for, but that cannot run, is an error that says what to do: install, set the row, or drop a refused entry.
    const report = (refused: CliUnavailableError) => {
      if (called[cli]) { state = 'error'; lines.push(refused.message); return; }
      // A wecom-cli the configuration does not call for is no fault: said is what is wrong — and what to do with the row's own entry,
      // where that is what cannot run — not the whole way to supply it.
      if (cli !== 'lark') { lines.push(`${name}：当前配置不会调用它；${refused.headline}`); return; }
      // Demo mode reaches no platform through lark-cli either, but it is the CLI switching to Feishu would need first, so the whole
      // way is said, without a lead-in; as information, not a fault.
      if (state === 'ok') state = 'info';
      lines.push(`${name}：体验模式未启用飞书接入；登记飞书来源或切换到飞书模式前，需处理：${refused.whole}`);
    };
    if (found instanceof CliUnavailableError) { report(found); continue; }
    lines.push(`${name}：${CLI_SOURCE_LABELS[found.source]}（${found.connector ? `${found.connector}，` : ''}${found.path}）`);
  }
  return { id: 'vendor-cli', state, message: lines.join('；') };
}

/** Cached dependency versions surfaced by readiness (P01). */
let cachedVersions: { dsh: string; sdk: string; plugin: string } | null = null;
export function resolveVersions(): { dsh: string; sdk: string; plugin: string } {
  if (cachedVersions) return cachedVersions;
  const require = createRequire(import.meta.url);
  const read = (name: string): string => {
    try {
      return String(require(`${name}/package.json`).version ?? '未知');
    } catch {
      return '未解析';
    }
  };
  cachedVersions = { dsh: read('@deepseek-ai/dsh'), sdk: read('@larksuiteoapi/node-sdk'), plugin: read('..') };
  return cachedVersions;
}

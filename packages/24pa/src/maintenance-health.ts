import { inspectAccess, type AccessDiagnostics } from './feishu.js';
import type { WecomDiagnostics } from './wecom-channels.js';
import { hashConnectionVersion, WECOM_MODE_COVERAGE, type ConnectionHealth, type ConnectionVersionInput, type HealthScope } from './connection-health.js';
import type { HealthEvidence, HealthIdentityRow, HealthRepo, HealthState } from './repo/health.js';
import type { Repos } from './repo/index.js';
import type { PaDb } from './db.js';
import { QWENNOTE_TOOL_PREFIX, type PaConfig } from './config.js';
import { looksLikeVisionModel } from './handwriting.js';
import { localDay } from './calendar-time.js';
import type { SourceCalendar } from './source-calendar.js';
import type { SourceRegistry } from './source-registry.js';
import { usesWecomCli } from './source-config.js';
import { appEvidence } from './application-links.js';
import { readAccess } from './read-access.js';
import { qwennoteChannelState } from './local-tool-access.js';
import { readiness, resolveVersions, type ReadinessInput, type ReadinessItem } from './readiness.js';
import type { InstallationStatus } from './installation.js';
import type { MemoryStore } from './memory.js';
import type { SkillManagement } from './skill-management.js';
import type { TtsReadiness } from './tts.js';
import type { WorkspaceExecution } from './workspace-execution.js';
import type { SecretKey } from './secrets.js';
import type { CliLocation, CliUnavailableError } from './cli-source.js';

type Components = Awaited<ReturnType<InstallationStatus['components']>>;
type LocalEvidence = Omit<HealthEvidence, 'scope' | 'checkedAt' | 'configVersion'>;

interface HealthContext {
  binding: string | null;
  config: PaConfig | null;
  storage: PaDb['kind'] | undefined;
  repos: Pick<Repos, 'health' | 'outbox' | 'maintenance' | 'taskPlans'> | null;
  startedAt: string | null;
  usage: { modelRequests: number; notePagesInput: number; noteCrops: number };
  diagnostics: AccessDiagnostics | null;
  wecomDiagnostics: WecomDiagnostics | null;
  voice: { at: string; result: TtsReadiness } | null;
  extraTools: { active: readonly string[]; filtered: readonly string[] } | null;
}

interface MaintenanceHealthDeps {
  executions: Pick<WorkspaceExecution, 'read' | 'run'>;
  context(): HealthContext;
  readinessInput(): ReadinessInput;
  assertBinding(binding: unknown): void;
  configurationVersion(): string;
  configurationEvidence(): Promise<{ state: string }>;
  checkLedger(): Promise<void>;
  sanitize(value: string): string;
  calendar: Pick<SourceCalendar, 'all'>;
  connection: Pick<ConnectionHealth, 'snapshot' | 'check'>;
  sources: Pick<SourceRegistry, 'list'>;
  installation: Pick<InstallationStatus, 'components'>;
  independentReads(): Promise<Parameters<typeof readAccess>[0]['independent']>;
  memory(): Pick<MemoryStore, 'search'>;
  skills(): Pick<SkillManagement, 'list'>;
}

export class MaintenanceHealth {
  constructor(private readonly deps: MaintenanceHealthDeps) {}

  readiness() { return readiness(this.deps.readinessInput()); }

  async access(config: PaConfig, evidence: ReturnType<typeof appEvidence>, components: Components) {
    return readAccess({ config, evidence, components, independent: await this.deps.independentReads() });
  }

  snapshot(binding?: unknown) {
    return this.deps.executions.read(async () => {
      if (binding !== undefined) this.deps.assertBinding(binding);
      const { binding: current, config, repos, storage } = this.deps.context();
      if (!repos || !config) throw new Error('尚未绑定工作区。');
      const snapshot = await this.deps.connection.snapshot();
      if (storage !== 'sqlite') return snapshot;
      const catalog = await this.deps.sources.list();
      const access = await this.access(config, appEvidence(snapshot, catalog), await this.deps.installation.components());
      this.deps.assertBinding(current);
      if (snapshot.configVersion !== this.deps.configurationVersion()) throw new Error('配置已变化，请重新读取接入判断。');
      return { ...snapshot, access };
    });
  }

  check(input: Record<string, unknown>) {
    return this.deps.executions.run(async () => {
      this.deps.assertBinding(input.workspaceBinding);
      const scopes = input.scopes;
      if (scopes !== undefined && (!Array.isArray(scopes) || !scopes.every(scope => typeof scope === 'string'))) throw new Error('健康检查范围必须为列表。');
      return this.deps.connection.check(scopes);
    });
  }

  /**
   * F24: the handwriting vision route is a config the "route exists" check
   * alone used to bless — a text-only model id must warn loudly instead.
   * Shared by the health report and pa24_connection read so every surface
   * carries the same verdict.
   */
  visionRoute(): { id: string; state: 'ok' | 'warn'; message: string } {
    const route = this.deps.context().config?.workerModels.handwriting;
    if (!route) {
      return { id: 'vision-route', state: 'warn', message: '未配置 workerModels.handwriting：手写识别不可用（其余能力不受影响，固定提醒继续）' };
    }
    if (!looksLikeVisionModel(route.model)) {
      return { id: 'vision-route', state: 'warn', message: `手写视觉路由 ${route.provider}/${route.model} 疑似非视觉（纯文本）模型——手写识别质量将不可用；请在 AGENTS.md workerModels.handwriting 配置视觉模型（如 GLM-4.5V、Qwen-VL 系列）` };
    }
    return { id: 'vision-route', state: 'ok', message: `手写视觉路由 ${route.provider}/${route.model}` };
  }

  /**
   * Capability health and budget report (P39): readiness plus per-capability
   * state, sync freshness, usage counters, and data-flow disclosure. Secrets
   * never appear; a down dependency is an error, never a silent zero.
   */
  report(): Promise<unknown> {
    return this.deps.executions.read(async () => {
      const { config, repos, diagnostics, wecomDiagnostics, voice, extraTools, usage, startedAt } = this.deps.context();
      if (!repos) throw new Error('业务账本未就绪。');
      const ready = this.readiness();
      const connectionEvidence = await this.deps.connection.snapshot();
      const capabilities: ReadinessItem[] = [this.visionRoute()];
      // CLI presence + authorization verdict from the last access inspection
      // (on-demand only; no platform calls happen for this report).
      capabilities.push({ id: 'lark-cli', state: diagnostics ? (diagnostics.auth?.state === 'ok' ? 'ok' : diagnostics.auth?.state === 'error' ? 'error' : 'warn') : 'info', message: diagnostics ? `最近检查：${diagnostics.auth?.message ?? '未见授权结论'}${diagnostics.auth?.state === 'unverified' || diagnostics.auth?.state === 'error' ? '；请本人在宿主「插件」页的「飞书插件」里重新登录后再检查' : ''}` : '尚未执行接入检查（用 pa24_connection check 发起只读检查）' });
      // Inspect the same per-source observations as the calendar card. This
      // report never probes platforms and cannot certify a live query.
      let calendarState: Awaited<ReturnType<SourceCalendar['all']>> | null = null;
      let calendarError = '';
      if (config) {
        try {
          const day = localDay(new Date(), config.timeZone);
          calendarState = await this.deps.calendar.all({ from: day.from.toISOString(), to: day.to.toISOString() }, false);
        } catch (error) {
          calendarError = this.deps.sanitize((error as Error).message);
        }
      }
      capabilities.push({
        id: 'calendar-sync',
        state: calendarError ? 'error' : calendarState?.complete ? 'ok'
          : calendarState?.sources.some(source => ['failed', 'partial'].includes(source.state)) ? 'warn' : 'info',
        message: calendarError
          ? `日历同步状态读取失败：${calendarError}`
          : calendarState?.complete ? '已保存今日各启用日历的完整范围观察；时间见逐来源证据，需要当前状态时请核验日历'
            : calendarState?.message ?? '尚未执行日历投影同步；请在日程卡核验已登记来源',
        detail: calendarState ? { from: calendarState.from, to: calendarState.to, sources: calendarState.sources } : undefined,
      });
      if (config && usesWecomCli(config)) {
        const evidence = connectionEvidence.evidence.find(row => row.scope === 'wecom' && row.checkedAt && row.coverage !== WECOM_MODE_COVERAGE
          && row.state !== 'unchecked' && row.state !== 'no_activity');
        capabilities.push(evidence ? {
          id: 'wecom-cli', state: evidence.state === 'verified' ? 'ok' : evidence.state === 'fault' ? 'error' : 'warn',
          message: evidence.message, detail: { state: evidence.state, checkedAt: evidence.checkedAt, nextSteps: evidence.nextSteps },
        } : {
          id: 'wecom-cli',
          state: wecomDiagnostics ? (wecomDiagnostics.cli.state === 'ok' && wecomDiagnostics.identity.state === 'ok' ? 'ok' : 'warn') : 'info',
          message: wecomDiagnostics
            ? `最近检查：${wecomDiagnostics.cli.state === 'ok' ? 'CLI 可用' : wecomDiagnostics.cli.message}；${wecomDiagnostics.identity.message}`
            : '企微来源或渠道已启用，尚无可用接入检查证据（用 pa24_connection action=wecom_check 发起只读检查）',
        });
      }
      // F19: voice engine readiness mirrors the lark-cli pattern — verdict from
      // the last on-demand tts.probe; no subprocess spawns during health.
      if (config && config.tts.engine !== 'none') {
        capabilities.push({
          id: 'tts',
          state: voice ? (voice.result.ready ? 'ok' : 'warn') : 'info',
          message: voice
            ? `语音引擎 ${config.tts.engine}${voice.result.ready ? ' 就绪' : `：${voice.result.problems.join('；')}`}`
            : `语音引擎 ${config.tts.engine} 已配置（面板「晨报与复盘」里发起只读预检）`,
        });
      }
      // F18: extraLocalTools resolution — configured names that never mounted
      // (missing provider bundle or profile mcp-client entry) surface here
      // instead of failing agent creation.
      if (config && config.extraLocalTools.length > 0) {
        capabilities.push({
          id: 'extra-local-tools',
          state: extraTools ? (extraTools.filtered.length ? 'warn' : 'ok') : 'info',
          message: extraTools
            ? `最近本地会话解析：放行 ${extraTools.active.length} 项${extraTools.filtered.length ? `；未挂载被过滤：${extraTools.filtered.join('、')}` : ''}`
            : '已配置 extraLocalTools 但本地24私助会话尚未创建',
        });
      }
      // F18 WP3: qwennote channel three-state diagnosis (presence inference —
      // mcp-client exposes no status service; no tool is called to diagnose).
      if (config && config.extraLocalTools.some(e => e.startsWith(QWENNOTE_TOOL_PREFIX))) {
        // F18 fix: the mount signal must come from the agent-resolution snapshot
        // (this.ctx's tool view cannot see the mcp-client layer — different
        // scope; verified on a live reproduction). No snapshot yet = unverified.
        const snapshot = extraTools;
        const mounted = (snapshot?.active ?? []).some(n => n.startsWith(QWENNOTE_TOOL_PREFIX));
        if (!snapshot) {
          capabilities.push({ id: 'qwennote-channel', state: 'info', message: '听记通道未验证：本地24私助会话尚未创建（工具挂载以会话解析为准）。' });
        } else {
          const channel = qwennoteChannelState({
            configured: true,
            mounted,
            tokenCache: await qwennoteTokenCache(),
          });
          const nextSteps = mounted ? channel.nextSteps : [...channel.nextSteps, '宿主重启后工具注册可能尚未完成；确认工具已挂载后重新打开本地会话，再验证实际读取。'];
          capabilities.push({ id: 'qwennote-channel', state: channel.state, message: channel.message, detail: { nextSteps } });
        }
      }
      const outboxRows = await repos.outbox.recent(200);
      const traffic = await repos.health.traffic();
      const outboxCount = (states: string[]) => traffic.channels.reduce((sum, row) => sum + (states.includes(row.status) ? Number(row.count) : 0), 0);
      const unknownOps = await repos.maintenance.unknownOperationCount().catch(() => null);
      const latencies = outboxRows.filter(o => o.status === 'sent' && o.sent_at).map(o => new Date(o.sent_at!).getTime() - new Date(o.created_at).getTime()).sort((a, b) => a - b);
      const retryTotals = await repos.maintenance.attemptTotals().catch(() => null);
      const retries = retryTotals ? retryTotals.operations + retryTotals.outbox : null;
      const pct = (p: number) => (latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))] : null);
      // Match the public JSON report: database timestamps must be ISO strings
      // before the host validates and persists the tool result.
      return JSON.parse(JSON.stringify({
        connectionEvidence,
        readiness: ready,
        capabilities,
        usage: {
          since: startedAt,
          modelTurns: usage.modelRequests,
          notePagesInput: usage.notePagesInput,
          noteCrops: usage.noteCrops,
          outboxQueued: outboxCount(['pending', 'sending']),
          outboxUnknown: outboxCount(['unknown']),
          operationsUnknown: unknownOps,
          outboxLatencyMs: { p50: pct(0.5), p95: pct(0.95) },
          ledgerRetries: retries,
          quota: '受管模型的持久用量、限额及一次放行见「模型与预算」；此处仅为本 Host 观测。',
          note: '模型/笔记投入自本 Host 启动累计（重启清零）；发送队列与未知计数覆盖完整账本，各渠道明细另列；延迟仅抽样最近 200 条。ledgerRetries 来自账本，费用口径取决于模型计费。',
        },
        dataFlow: {
          modelInput: '笔记原稿图片与转写文本会作为模型输入发送到所配置的 dsh 模型路由；账本与面板不外发。',
          extraLogs: 'dsh 原生会话日志保存于 $DSH_HOME/sessions；24PA 不额外上传。Host 级日志开关影响同 Host 全部会话。',
          retention: 'PG 账本与工作区文件长期保留；备份按部署者执行的维护动作清理。',
          secrets: '诊断与备份仅含凭据引用名（环境变量名），凭据值不进入任何输出。',
        },
        degraded: {
          modelDown: '模型不可用影响需要模型的步骤；已有结果保存与原生日历提醒按各自机制继续。',
          pgDown: '业务账本不可用时停止接纳/写入相关业务并保留可恢复状态。',
          offlineAlert: '完全离线告警依赖独立服务器监控（声明边界）。',
        },
      }));
    });
  }

  async checkLocal(scope: HealthScope): Promise<LocalEvidence> {
    const { config, repos, binding, voice } = this.deps.context();
    if (!config || !repos) throw new Error('尚未绑定工作区。');
    const result = (state: HealthState, coverage: string, message: string, detail?: unknown) => ({ state, coverage, message,
      impact: '本项只覆盖列明的本地证据；不代表真实账号、模型或设备已验收。', nextSteps: state === 'fault' ? ['在对应卡片修复后重新检查。'] : [], detail });
    if (scope === 'workspace') {
      const evidence = await this.deps.configurationEvidence();
      await this.deps.checkLedger();
      return result(evidence.state === 'applied' ? 'verified' : 'partial', '实际工作区配置源与生效版本、账本连通性、在途影响', evidence.state === 'applied' ? '源文件与生效配置一致，实际账本可读取。' : '源文件尚未生效或不可读取，当前旧配置仍在使用。', evidence);
    }
    if (scope === 'memory') {
      const memory = await this.deps.memory().search({ limit: 1 });
      return result('verified', '当前 JSON 权威文件可解析；不确认记忆内容真实性', '记忆权威文件可读取。', { total: memory.total });
    }
    if (scope === 'materials') return result('unverified', '本地笔记账本和听记工具配置；不读取外部资料或核验手写质量', '材料来源、识别质量及当前听记资料可读性需在资料卡逐项核验。', { qwennoteConfigured: config.extraLocalTools.some(name => name.startsWith(QWENNOTE_TOOL_PREFIX)) });
    if (scope === 'skills') {
      await this.deps.skills().list(binding);
      return result('verified', '本地 Skill 管理目录及版本登记可读取；不运行 Skill', 'Skill 管理目录可读取，具体依赖与运行结果以单项记录为准。');
    }
    if (scope === 'plans') {
      const taskPlans = await repos.taskPlans.summary();
      return result('verified', '旧计划与通用定时任务的配置、启停和阻断账本可读取；不补触发、不执行 Skill',
        '计划账本可读取；每条计划的独立阻断与运行证据请在定时任务卡查看。', { taskPlans });
    }
    if (scope === 'models') return result('unverified', '已生效的模型路由声明，不请求模型', '路由存在不代表模型可用或账单预算已核验。', { workerModels: config.workerModels });
    if (scope === 'voice') return result(config.tts.engine === 'none' ? 'disabled' : voice?.result.ready ? 'verified' : 'unverified', '语音配置与最近显式预检；不合成、不发送', config.tts.engine === 'none' ? '语音未启用。' : '语音状态以当前配置的显式预检和试听回执为准。', voice);
    return result('unverified', '账本存储类型与备份能力说明；不执行备份或恢复演练', '本次只读检查不证明备份完整或恢复成功，请查看备份、校验和演练各自记录。', { storage: config.storage });
  }
}

/** mcp-remote token cache presence for the qwennote channel (F18 WP3):
 *  existence + mtime only — token contents are never read. */
async function qwennoteTokenCache(): Promise<{ exists: boolean; updatedAt: Date | null }> {
  try {
    const { stat, readdir } = await import('node:fs/promises');
    const { homedir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = join(homedir(), '.mcp-auth', 'mcp-remote-v1');
    const info = await stat(dir).catch(() => null);
    if (!info?.isDirectory()) return { exists: false, updatedAt: null };
    // The newest file mtime approximates the last token refresh.
    let latest: Date | null = null;
    for (const name of await readdir(dir)) {
      const file = await stat(join(dir, name)).catch(() => null);
      if (file?.isFile() && (!latest || file.mtime > latest)) latest = file.mtime;
    }
    return { exists: true, updatedAt: latest };
  } catch {
    return { exists: false, updatedAt: null };
  }
}


interface ConnectionDiagnosticsDeps {
  executions: Pick<WorkspaceExecution, 'run'>;
  transition<T>(change: () => Promise<T>): Promise<T>;
  context(): { workspace: { statePath: string } | null; config: PaConfig | null; sourceHash: string };
  repo(): HealthRepo;
  health(): Pick<ConnectionHealth, 'check'>;
  assertBinding(binding: unknown): void;
  versionInput(): ConnectionVersionInput;
  findLark(): CliLocation | CliUnavailableError;
  secret(key: SecretKey): string;
  feishuBindingMatches(appId: string, tenantKey: string): Promise<boolean>;
  wecom(): Promise<WecomDiagnostics>;
  status(): { transport: unknown; wecom: WecomDiagnostics | null };
  visionRoute(): ReturnType<MaintenanceHealth['visionRoute']>;
  changed(): void;
  accepted(row: HealthIdentityRow): void;
}

export class ConnectionDiagnostics {
  private checking: Promise<AccessDiagnostics> | null = null;
  private result: AccessDiagnostics | null = null;

  get diagnostics() { return this.result; }
  forgetFeishu(): void { this.result = null; }

  constructor(private readonly deps: ConnectionDiagnosticsDeps) {}

  version(): string { return hashConnectionVersion(this.deps.versionInput(), resolveVersions()); }

  read() {
    return { ...this.deps.status(), diagnostics: this.result, visionRoute: this.deps.visionRoute() };
  }

  async acceptWecomIdentity(input: Record<string, unknown>): Promise<unknown> {
    return this.deps.transition(async () => {
      this.deps.assertBinding(input.workspaceBinding);
      if (input.confirm !== true || input.configVersion !== this.version()) throw new Error('需核对当前配置与身份后明确确认。');
      const impacts = await this.deps.repo().impacts();
      if (impacts.work || impacts.outbox || impacts.reviews) throw new Error(`仍有交办 ${impacts.work} 项、待发/未知 ${impacts.outbox} 条、待审 ${impacts.reviews} 份，请先核对原归属；未切换机器人绑定。`);
      const identity = input.identity as { ownerId?: unknown; authority?: unknown };
      if (!identity || typeof identity.ownerId !== 'string' || typeof identity.authority !== 'string') throw new Error('缺少核验得到的真人与机器人标识。');
      const row = await this.deps.repo().acceptIdentity('wecom', { ownerId: identity.ownerId, authority: identity.authority });
      this.deps.accepted(row);
      return { identity: row, message: '已确认新的企微绑定；旧来源和计划未迁移，请按原归属逐项重新登记与核验。' };
    });
  }

  async verifyFeishu(): Promise<AccessDiagnostics> {
    return this.deps.executions.run(async () => {
      const result = await this.probeFeishu();
      await this.deps.health().check(['feishu'], { feishu: result });
      return result;
    });
  }

  async probeFeishu(): Promise<AccessDiagnostics> {
    return this.deps.executions.run(async () => {
      if (this.checking) return this.checking;
      const { workspace, config, sourceHash } = this.deps.context();
      if (!workspace || !config) throw new Error('尚未绑定工作区。');
      // The check starts from the lookup's own answer: the same sentence as readiness when the lark-cli cannot run.
      const cli: CliLocation | CliUnavailableError = this.deps.findLark();
      // F36: 报错脱敏覆盖密钥库来源的真实值（env 值 safeError 自行读）。
      const extraSecrets = [this.deps.secret('feishuAppId'), this.deps.secret('feishuAppSecret')].filter(Boolean);
      const run = (this.checking = inspectAccess(config, cli, { path: workspace.statePath, sourceHash }, extraSecrets, this.deps.secret('feishuAppId'),
        this.deps.feishuBindingMatches)
        .then(async result => {
          if (this.deps.context().workspace === workspace) {
            this.result = result;
            this.deps.changed();
            if (typeof result.auth.openId === 'string' && typeof result.auth.appId === 'string') {
              const identity = { ownerId: result.auth.openId, authority: `app:${result.auth.appId}:tenant:${result.auth.tenantKey ?? 'unverified'}` };
              const observed = await this.deps.repo().observeIdentity('feishu', identity);
              // Feishu's expected binding is explicitly held in configuration.
              // A matching configured identity may be accepted; a foreign
              // profile never silently rewrites the configured owner or app.
              if (observed.changed && result.auth.state === 'ok') await this.deps.repo().acceptIdentity('feishu', identity);
            }
          }
          return result;
        })
        .finally(() => {
          this.checking = null;
        }));
      return run;
    });
  }

  verifyWecom(): Promise<WecomDiagnostics> {
    return this.deps.executions.run(async () => {
      const result = await this.deps.wecom();
      await this.deps.health().check(['wecom'], { wecom: result });
      this.deps.changed();
      return result;
    });
  }
}

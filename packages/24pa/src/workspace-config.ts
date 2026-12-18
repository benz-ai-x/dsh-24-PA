import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { lstat, readFile } from 'node:fs/promises';
import type { DshContext } from './host.js';
import { join } from 'node:path';
import { hash } from './util.js';
import { ConfigError, CONFIG_UPDATE_ALLOWED, parseAgentsMd, rawAgentsMdConfig, replaceAgentsMdConfig, validateConfig, type ParsedAgentsMd, type PaConfig } from './config.js';
import { readSecretStore, writeSecretStore, SECRET_KEYS, type SecretKey, type SecretStore } from './secrets.js';
import { configurationImpactKinds } from './config-impact.js';
import { redactDiagnostic } from './diagnostic-redaction.js';
import type { Repos } from './repo.js';
import type { TaskPlanRow } from './repo/task-plan.js';
import { effectiveSources, sourceConfigurationFingerprint, migrateLegacySourceChange } from './source-config.js';

export interface WorkspaceConfiguration extends ParsedAgentsMd { secrets: SecretStore }

/** Read one target workspace before opening any of its resources. */
export async function readWorkspaceConfiguration(path: string): Promise<WorkspaceConfiguration> {
  const [source, secrets] = await Promise.all([readFile(join(path, 'AGENTS.md'), 'utf8'), readSecretStore(path)]);
  return { ...parseAgentsMd(source), secrets };
}

const sourceConflict = () => new ConfigError('配置源文件已被修改，请重新读取并核对差异后保存；当前输入保留，未覆盖其他修改。');

export type ReserveOwner = () => Promise<(() => Promise<void>) | undefined>;

/** The caller owns the serial gate; validation and prose-preserving publication stay together. */
export async function writeWorkspaceConfiguration(
  path: string, patch: Record<string, unknown>, check: (config: PaConfig, secrets: SecretStore) => Promise<void>,
  { fs, expectedConfigHash, expectedSourcesHash, reserveOwner }: {
    fs: DshContext['fs']; expectedSourcesHash?: string; expectedConfigHash?: string; reserveOwner?: ReserveOwner;
  },
): Promise<void> {
  const file = join(path, 'AGENTS.md');
  if (!(await lstat(file)).isFile()) throw new ConfigError('AGENTS.md 必须是工作区内的普通文件。');
  const target = await fs.resolve(file);
  // Capture the host version before reading. Include a potential UTF-8 BOM in
  // both the editor hash and the original prose, as readWorkspaceConfiguration does.
  const version = (await fs.stat(target))?.version;
  if (version == null) throw sourceConflict();
  const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(file));
  if (expectedConfigHash && expectedConfigHash !== hash(source)) throw sourceConflict();
  const current = rawAgentsMdConfig(source);
  const merged = mergeWorkspaceConfiguration(current, patch);
  if (Object.hasOwn(patch, 'sources') && (!expectedSourcesHash || expectedSourcesHash !== sourceConfigurationFingerprint(effectiveSources(validateConfig(current))))) throw new ConfigError('来源配置已变更或缺少编辑基线，请刷新核对后重新保存；草稿未覆盖其他修改。');
  await check(validateConfig(merged), await readSecretStore(path));
  // DSH checks the version under its write lock and publishes a privately
  // staged replacement carrying the original mode, including read-only bits.
  const replacement = replaceAgentsMdConfig(source, merged);
  const release = await reserveOwner?.();
  try {
    await fs.writeText(target, replacement, { kind: 'replaceIfVersion', version },
      undefined, { mode: 'workspace-write', workspaceRoot: path });
  } catch (error) {
    // A rejected write may have published the file and lost its receipt.
    // Release this attempt only if the disk still proves there is no owner.
    if (release) {
      const saved = await readWorkspaceConfiguration(path).catch(() => null);
      if (saved && !saved.config.ownerOpenId) await release();
    }
    if ((error as NodeJS.ErrnoException)?.code === 'FS_STALE_VERSION') throw sourceConflict();
    throw error;
  }
}

/** Use the same merge for read-only impact previews and the eventual publication. */
export function mergeWorkspaceConfiguration(current: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new ConfigError('配置补丁必须是对象。');
  const rejected = Object.keys(patch).filter(key => !CONFIG_UPDATE_ALLOWED.has(key));
  if (rejected.length) throw new ConfigError(`不接受从表单更新的字段：${rejected.join('、')}（storage 切换走迁移流程；version 固定；密钥值走「密钥」组，进工作区密钥库）。`);
  const merged = { ...current, ...patch };
  const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
  // TTS fields are individually editable; retain concurrently changed siblings.
  if (record(patch.preferences)) merged.preferences = { ...(record(current.preferences) ? current.preferences : {}), ...patch.preferences };
  if (record(patch.tts)) merged.tts = { ...(record(current.tts) ? current.tts : {}), ...patch.tts };
  if (record(patch.workerModels)) {
    const routes: Record<string, unknown> = { ...(record(current.workerModels) ? current.workerModels : {}) };
    for (const [role, routePatch] of Object.entries(patch.workerModels)) {
      // Omitted roles/fields are unchanged. null explicitly removes a role;
      // empty strings clear one field and false disables its simple persona.
      if (routePatch === null) { delete routes[role]; continue; }
      if (!record(routePatch)) { routes[role] = routePatch; continue; }
      const route: Record<string, unknown> = { provider: '', model: '', ...(record(routes[role]) ? routes[role] : {}), ...routePatch };
      const empty = route.provider === '' && route.model === '' && (route.simplePersona === undefined || route.simplePersona === false)
        && Object.keys(route).every(key => ['provider', 'model', 'simplePersona'].includes(key));
      if (empty) delete routes[role];
      else routes[role] = route;
    }
    merged.workerModels = routes;
  }
  if (!Object.hasOwn(patch, 'sources')) {
    const migrated = migrateLegacySourceChange(validateConfig(current), validateConfig(merged));
    if (migrated) merged.sources = migrated;
  }
  return merged;
}


export interface SetupWriteGuard {
  binding: string;
  sourcesHash: string;
  sourceHash: string;
  impactVersion: string;
  verifyTarget(): Promise<void>;
  reserveOwner?: ReserveOwner;
}

interface ActivePreferencesDeps {
  context(): { binding: string | null; path: string | undefined; sourceHash: string; loadedAt: string | null;
    config: PaConfig | null; repos: Repos<'health' | 'digests'> | null; secrets: SecretStore };
  fs(): DshContext['fs'];
  transition<T>(change: () => Promise<T>): Promise<T>;
  assertBinding(binding: unknown): void;
  validate(config: PaConfig, secrets: SecretStore): Promise<void>;
  load(): Promise<PaConfig>;
  secret(key: SecretKey): string;
  activateSecrets(next: SecretStore): Promise<void>;
  hasActiveWork(): Promise<boolean>;
  onReloadFailure(message: string, previousHash?: string): void;
  version(): string;
  sanitize(message: string): string;
}

export class WorkspacePreferences {
  private readonly configurationEditKey = randomUUID();

  constructor(private readonly deps: ActivePreferencesDeps) {}

  async reload(): Promise<void> {
    return this.deps.transition(async () => {
      const previousHash = this.deps.context().sourceHash;
      try {
        await this.deps.load();
      } catch (error) {
        this.deps.onReloadFailure(`重载失败（保留当前生效配置）：${(error as Error).message}`, previousHash);
        throw error;
      }
    });
  }

  /**
   * F33/P60: 参数配置表单保存——以磁盘当前 raw 配置为底合并补丁（防快照过期
   * 覆盖），先跑完整校验器再原子写回唯一 ```json 块（工作规则区逐字节不变），
   * 随后走与 reload 相同的装载路径。storage/version 不在表单白名单。
   */
  async update(patch: Record<string, unknown>, expected: string | null | SetupWriteGuard = this.deps.context().binding,
    sourcesHash?: string, sourceHash?: string, impactVersion?: string): Promise<void> {
    if (!this.deps.context().path) throw new Error('尚未绑定工作区。');
    // Existing parameter edits keep their public call signature. Both guided
    // paths require all three checks plus a fresh read under the transition.
    const guard = typeof expected === 'object' && expected ? expected : { binding: expected, sourcesHash, sourceHash, impactVersion, verifyTarget: undefined, reserveOwner: undefined };
    const { sourcesHash: expectedSourcesHash, sourceHash: expectedConfigHash } = guard;
    return this.deps.transition(async () => {
      this.deps.assertBinding(guard.binding);
      await guard.verifyTarget?.();
      const { config } = this.deps.context();
      if (!guard.verifyTarget && config?.storage === 'sqlite' && config.mode === 'demo' && patch.mode === 'feishu'
          && (!(patch.folderToken ?? config.folderToken) || !(patch.tasklistId ?? config.tasklistId))) {
        throw new ConfigError('只接入飞书消息时，请在飞书接入中核对本人账号并确认启用。');
      }
      await this.assertImpact(patch, [], guard.impactVersion);
      await writeWorkspaceConfiguration(this.deps.context().path!, patch, (config, secrets) => this.deps.validate(config, secrets), {
        fs: this.deps.fs(), expectedSourcesHash, expectedConfigHash, reserveOwner: guard.reserveOwner,
      });
      try {
        await this.deps.load();
      } catch (error) {
        this.deps.onReloadFailure(`表单保存后重载失败（文件已写入，保留旧生效配置）：${(error as Error).message}`);
        let savedHash: string | null = null;
        try { savedHash = (await readWorkspaceConfiguration(this.deps.context().path!)).sourceHash; } catch { }
        const evidence = { state: savedHash === this.deps.context().sourceHash ? 'applied' : 'saved_not_applied', savedHash, activeHash: this.deps.context().sourceHash };
        const failure = error instanceof Error ? error : new Error(String(error));
        Object.assign(failure, { code: 'workspace_config_not_applied', evidence });
        throw failure;
      }
    });
  }

  /**
   * 表单密钥更新：非空字符串＝写入密钥库，空串＝清除该位，缺省＝不动。
   * 与 AGENTS.md 完全解耦（密钥值永不进配置块）；feishu 凭据变化时重连通道。
   */
  async updateSecrets(values: Record<string, unknown>, expectedBinding = this.deps.context().binding, expectedImpactVersion?: string): Promise<void> {
    if (!this.deps.context().path) throw new Error('尚未绑定工作区。');
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new ConfigError('密钥补丁必须是对象。');
    const unknown = Object.keys(values).filter(k => !(SECRET_KEYS as readonly string[]).includes(k));
    if (unknown.length) throw new ConfigError(`未知密钥字段：${unknown.join('、')}。`);
    return this.deps.transition(async () => {
      this.deps.assertBinding(expectedBinding);
      await this.assertImpact({}, Object.keys(values), expectedImpactVersion);
      const next: SecretStore = { ...(await readWorkspaceConfiguration(this.deps.context().path!)).secrets };
      for (const key of SECRET_KEYS) {
        if (!(key in values)) continue;
        const value = values[key];
        if (typeof value !== 'string') throw new ConfigError(`密钥 ${key} 必须是字符串。`);
        const trimmed = value.trim();
        if (trimmed) next[key] = trimmed;
        else delete next[key];
      }
      await this.deps.validate(this.deps.context().config!, next);
      await writeSecretStore(this.deps.context().path!, next);
      try {
        await this.deps.activateSecrets(next);
      } catch (error) {
        throw Object.assign(new Error(`密钥已保存但尚未生效，当前连接保持原状：${this.deps.sanitize(redactDiagnostic((error as Error).message, Object.values(next)))}`), {
          code: 'workspace_config_not_applied', evidence: { state: 'saved_not_applied' },
        });
      }
    });
  }

  /** Read-only and local: no platform checks, model calls or secret values in the response. */
  async legacyNotificationPlans() {
    return (await this.deps.context().repos!.digests.listPlans() as TaskPlanRow[])
      .filter(plan => !plan.task_config && !plan.recycled_at && !plan.delete_when_idle && plan.status !== 'stopped')
      .map(plan => ({ id: plan.id, title: plan.title, status: plan.status, voice: plan.voice }));
  }

  async impact(patch: Record<string, unknown>, secretKeys: string[], binding: string) {
    this.deps.assertBinding(binding);
    const { path, config, repos, sourceHash, secrets } = this.deps.context();
    if (!path || !config || !repos) throw new Error('尚未绑定工作区。');
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new ConfigError('配置补丁必须是对象。');
    if (!Array.isArray(secretKeys) || secretKeys.some(key => !(SECRET_KEYS as readonly string[]).includes(key))) throw new ConfigError('未知密钥字段。');
    const current = await readWorkspaceConfiguration(path);
    // Parameter/source saves reload the merged disk config; secret saves only apply
    // the secret store against the active config. Include previously saved differences.
    const next = secretKeys.length ? config : validateConfig(mergeWorkspaceConfiguration({ ...current.config }, patch));
    const pendingSecrets = SECRET_KEYS.filter(key => !isDeepStrictEqual(current.secrets[key], secrets[key]));
    const pendingSavedChanges = pendingSecrets.length > 0 || !secretKeys.length && !isDeepStrictEqual(current.config, config);
    const kinds = configurationImpactKinds(config, { ...next, sources: effectiveSources(next) }, [...new Set([...secretKeys, ...pendingSecrets])]);
    const impacts = kinds.identity ? await repos.health.impacts() : null;
    const activeWork = kinds.identity ? await this.deps.hasActiveWork() : null;
    const legacyDelivery = next.notifyChannel !== config.notifyChannel
      ? await this.legacyNotificationPlans() : [];
    // A per-runtime salt keeps the receipt opaque even when a credential has low entropy.
    // It covers the actual editing inputs and both disk and active versions.
    const version = hash(JSON.stringify([this.configurationEditKey, binding, current.sourceHash, sourceHash,
      current.secrets, secrets, SECRET_KEYS.map(key => this.deps.secret(key)), patch, [...secretKeys].sort(), kinds, impacts, activeWork, legacyDelivery]));
    return { workspaceBinding: binding, version, kinds, impacts, activeWork, legacyDelivery, pendingSavedChanges, storage: config.storage };
  }

  private async assertImpact(patch: Record<string, unknown>, keys: string[], expected?: string): Promise<void> {
    if (!expected) return; // Existing non-panel callers retain their authorization and checks.
    const current = await this.impact(patch, keys, this.deps.context().binding!);
    if (current.version !== expected) throw new ConfigError('配置或变更影响已变化，请核对更新后的说明再保存；当前输入保留，尚未写入。');
  }

  async evidence(binding?: unknown) {
    if (binding !== undefined) this.deps.assertBinding(binding);
    const { path, config, repos, sourceHash, secrets, loadedAt } = this.deps.context();
    if (!path || !config || !repos) throw new Error('尚未绑定工作区。');
    let savedHash: string | null = null, error: string | null = null, secretsApplied = false;
    try {
      const saved = await readWorkspaceConfiguration(path);
      savedHash = saved.sourceHash; secretsApplied = isDeepStrictEqual(saved.secrets, secrets);
    }
    catch (failure) { error = this.deps.sanitize((failure as Error).message); }
    return { path, activeHash: sourceHash, savedHash, loadedAt,
      state: error ? 'source_error' : savedHash === sourceHash && secretsApplied ? 'applied' : 'saved_not_applied', error,
      impacts: await repos.health.impacts(), configVersion: this.deps.version(),
      message: '源文件和生效配置分别标识；更换默认来源不迁移旧对象、计划或待发。身份变更前先核对进行中交办、待审版本与原渠道回执。' };
  }
}

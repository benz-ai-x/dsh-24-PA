import { lstat, readFile } from 'node:fs/promises';
import type { DshContext } from './host.js';
import { join } from 'node:path';
import { hash } from './util.js';
import { ConfigError, CONFIG_UPDATE_ALLOWED, parseAgentsMd, rawAgentsMdConfig, replaceAgentsMdConfig, validateConfig, type ParsedAgentsMd, type PaConfig } from './config.js';
import { readSecretStore, type SecretStore } from './secrets.js';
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

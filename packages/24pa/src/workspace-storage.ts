import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, rmdir, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { assertLiveWorkspace } from './backup.js';
import { template } from './config.js';
import type { PaDb } from './db.js';
import type { DshContext } from './host.js';
import { parseWorkspaceIdentity, workspaceLedgerIdentity } from './ledger-identity.js';
import { PaDatabase, resolveDsn } from './pg.js';
import { createRuntimeJson, replaceRuntimeJson } from './runtime-json.js';
import { secretEnvironment } from './secrets.js';
import { SqliteDb } from './sqlite.js';
import { readWorkspaceConfiguration, type WorkspaceConfiguration } from './workspace-config.js';

/** Resolve and reserve the same workspace on disk before the host
 * switches active agents, background work and transport. */
export class WorkspaceStorage {
  readonly parent: string;
  private readonly record: string;
  constructor(stateDirectory: string, private readonly fs: () => DshContext['fs'], private readonly env: Record<string, string | undefined>) {
    this.record = join(stateDirectory, 'workspace.json');
    this.parent = dirname(resolve(stateDirectory));
  }

  async directory(path: string, initialize: boolean) {
    if (!isAbsolute(path)) throw new Error('工作区必须是服务器上的绝对目录。');
    if (initialize) await mkdir(path, { recursive: true });
    const real = await realpath(path);
    if (!(await stat(real)).isDirectory()) throw new Error('请选择目录。');
    return real;
  }

  async prepareDirectory(path: string, initialize: boolean) {
    await assertLiveWorkspace(path);
    if (initialize && !(await stat(join(path, 'AGENTS.md')).catch(() => null))) await this.createWorkspaceTemplate(path);
  }

  async workspaceId(path: string) {
    return parseWorkspaceIdentity(await readFile(join(path, '.24pa', 'ledger-identity.json'), 'utf8'));
  }

  remember(path: string) { return replaceRuntimeJson(this.record, { path }); }

  async readRoles(path: string): Promise<unknown> {
    const contents = await readFile(join(path, '.24pa', 'roles.json'), 'utf8').catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    return contents === null ? [] : JSON.parse(contents);
  }

  saveRoles(path: string, roles: readonly unknown[]): Promise<void> {
    return replaceRuntimeJson(join(path, '.24pa', 'roles.json'), roles);
  }

  async migrate(db: PaDb, path: string, owner: string) { await db.migrate(await workspaceLedgerIdentity(path, owner)); }

  async readRecord(): Promise<{ path: string; preparing?: string } | null> {
    const file = this.record;
    // A dangling link or an unreadable record is a recovery case, never a fresh start.
    const entry = await lstat(file).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!entry) return null;
    const saved = JSON.parse(await readFile(file, 'utf8'));
    if (typeof saved?.path !== 'string' || !isAbsolute(saved.path)) throw new Error('工作区发现记录无效。');
    if (saved.preparing !== undefined && typeof saved.preparing !== 'string') throw new Error('工作区准备记录无效。');
    return saved;
  }

  private async setupDirectoryId(path: string): Promise<string> {
    const info = await lstat(path, { bigint: true });
    if (!info.isDirectory() || dirname(path) !== this.parent || !/^24pa-workspace-[a-zA-Z0-9]{6}$/.test(basename(path))) {
      throw new Error('无法确认首次创建的文件夹，请核对工作区。');
    }
    return `${info.dev}:${info.ino}:${info.birthtimeNs}`;
  }

  async recover(path: string, preparing?: string): Promise<{ path: string; initialize: false }> {
    if (preparing !== undefined) {
      // Only the same, owner-confirmed directory can resume an interrupted setup.
      // Never recreate a missing directory or put a template over existing data.
      if (await this.setupDirectoryId(path) !== preparing) throw new Error('首次创建的文件夹已变更，请核对工作区。');
      if (!(await readdir(path)).length) await this.createWorkspaceTemplate(path);
    } else {
      if (!isAbsolute(path) || !(await stat(join(path, 'AGENTS.md')).catch(() => null))?.isFile()) {
        throw new Error('找不到原工作区的设置文件，请先恢复原文件夹或选择正确的文件夹。');
      }
      // Normal SQLite open and identity lookup may create missing files. Do not
      // invoke them during recovery unless both pieces of the old ledger exist.
      const { config } = await readWorkspaceConfiguration(path);
      if (config.storage === 'sqlite') {
        const db = await stat(join(path, 'data', 'pa24.db')).catch(() => null);
        const identity = await readFile(join(path, '.24pa', 'ledger-identity.json'), 'utf8').catch(() => '');
        if (!db?.isFile() || db.size === 0 || !identity) throw new Error('找不到原账本或身份记录，请从同一份备份恢复完整的工作区。');
        parseWorkspaceIdentity(identity);
      }
    }
    return { path, initialize: false };
  }

  async createFirst(directory: string, pending: (path: string) => void, retry: () => void): Promise<string> {
    const record = this.record;
    let path: string | undefined;
    let reserved = false;
    try {
      // The state directory is backed up in full. Reserve its new sibling
      // before writing any data, so even an incomplete workspace is findable.
      path = await mkdtemp(join(directory, '24pa-workspace-'));
      pending(path);
      await createRuntimeJson(record, { path, preparing: await this.setupDirectoryId(path) });
      reserved = true;
      await this.createWorkspaceTemplate(path);
      return path;
    } catch (error) {
      // rmdir can only remove our empty directory. Keep all partial data and
      // any other discovery record. Only offer retry after checking the disk.
      if (!path || await rmdir(path).then(() => true, () => false)) {
        if (reserved && (await this.readRecord())?.path === path) await rm(record);
        if (!await this.readRecord()) retry();
      }
      throw error;
    }
  }

  private async createWorkspaceTemplate(path: string): Promise<void> {
    const target = await this.fs().resolve(join(path, 'AGENTS.md'));
    await this.fs().writeText(target, template(), { kind: 'createIfAbsent' }, undefined, { mode: 'workspace-write', workspaceRoot: path });
  }

  async open(workspacePath: string, candidate: WorkspaceConfiguration): Promise<{ db: PaDb; postgresDsn: string | null }> {
    await assertLiveWorkspace(workspacePath);
    const probe = candidate.config;
    // F25: default ledger is a SQLite file in the workspace; PostgreSQL runs
    // only by explicit workspace choice. No silent fallback either way.
    let db: PaDb;
    let postgresDsn: string | null = null;
    if (probe.storage === 'postgres') {
      postgresDsn = resolveDsn(probe.pgDsnEnv, secretEnvironment(probe, this.env, candidate.secrets));
      db = new PaDatabase(postgresDsn);
    } else {
      const dataDir = join(workspacePath, 'data');
      await mkdir(dataDir, { recursive: true });
      db = new SqliteDb(join(dataDir, 'pa24.db'));
    }
    try {
      await db.check();
      await this.migrate(db, workspacePath, probe.ownerOpenId);
    } catch (error) {
      await db.close().catch(() => { });
      throw error;
    }
    return { db, postgresDsn };
  }
}

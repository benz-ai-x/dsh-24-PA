# 宿主会话存储只读源码调研

调研对象：dsh-v0.2.3-alpha.3 @ `841f76d3c519`；调研时间：2026-12-01 20:12 CST

## 1. 存储布局与命名

结论：根目录 `<DSH_HOME>/sessions` 由 `dsh-base` 注入给 `session-persistence-jsonl`，子路径 `<key>/<sessionId>/session.v4.jsonl.zstd` 由 `format.ts` 按会话自身的 `header.cwd` 与 `header.id` 拼接；同一进程内不同 `cwd` 的会话会落到不同的 `<key>` 目录（无 `cwd` 时落到 `_no-cwd`），读取时 `findLog` 会遍历 `sessions/` 下所有 `<key>` 子目录。

### 证据

- 根目录装配：`packages/bundle/base/cordis.patch.yml:142-145`（`packages/bundle/sdk-minimal/cordis.patch.yml:173-175` 相同）将 `dshHomePath('sessions')` 传入 `@deepseek-ai/dsh-session-persistence-jsonl`；`dshHomePath` 在 `packages/util/home-paths/src/index.ts:135-137, 161-163` 按显式参数 > `$DSH_HOME` > `~/.dsh` 解析并拼接 `'sessions'`。
```yaml
    - id: session-persistence-jsonl
      name: '@deepseek-ai/dsh-session-persistence-jsonl'
      config:
        root: !!js dshHomePath('sessions')
```

- 路径拼接与压缩后缀：`packages/session/session-persistence-jsonl/src/format.ts:256-307`（结合 `packages/session/session-format/src/filename.ts:14-17`）拼出 `<root>/<key>/<encodedId>/session.v4.jsonl.zstd`（默认 `compression: 'zstd'`，见 `packages/session/session-persistence-jsonl/src/index.ts:82, 98-101, 377`；`SESSION_FORMAT_VERSION = 4`，见 `packages/session/session-format-catalog/src/generated.ts:17`）。
```ts
export function projectDir(root: string, cwd: string | undefined): string {
  if (cwd === undefined) return join(root, '_no-cwd')
  return join(root, projectKey(cwd))
}
export function sessionDir(root: string, cwd: string | undefined, id: SessionId): string {
  return join(projectDir(root, cwd), encodeSegment(id))
}
```
```ts
// packages/session/session-format/src/filename.ts:14-17
export function sessionFormatLogFilename(version: number): string {
  const generation = sessionFormatVersion(version, 'Session log generation version')
  return generation === 0 ? 'session.jsonl' : `session.v${generation}.jsonl`
}
```

- `<key>` 推导规则：`packages/session/session-persistence-jsonl/src/format.ts:227-247`。连续的 `/`、`\`、`:` 折叠为单个 `-`；ASCII `[A-Za-z0-9._-]`（不含 `~`）保留原字符；其余 UTF-16 码元（含中文、空格、`~`）转义为 `~XXXX`；去掉前导 `-`（空则 `'root'`），截断至 251 字符后外包 `--...--`。因此 `/DSH/24-PA/workspace` 编码为 `--DSH-24-PA-workspace--`。
```ts
    if (ch === '/' || ch === '\\' || ch === ':') {
      if (!separatorRun) readable += '-'
      separatorRun = true
    } else if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) { readable += ch; separatorRun = false }
    else { readable += '~' + code.toString(16).toUpperCase().padStart(4, '0'); separatorRun = false }
  }
  const slug = readable.replace(/^-+/, '') || 'root'
  return `--${slug.slice(0, 251)}--`
```
  注：当前版本 `projectKey()` 对中文字符会做 `~XXXX` 转义并加 `--...--` 包裹；生产同层出现类似 `DSH-WorkSpace-工作区`、`…-录音` 目录，若是原样中文目录名则非 `dsh-v0.2.3-alpha.3` 的 `projectKey()` 所生（推断：或是生产目录实际为转义名在问题描述中转写，或是历史/外部目录）。

- 同进程不同 `cwd` 的分目录落盘与跨目录查找：`packages/session/session-persistence-jsonl/src/index.ts:376, 1386-1388, 1531` 在实例构造时固定 `this.root`，每次落盘和追加都按该会话的 `meta.cwd` 计算目录；读取查找 `findLog(id)`（`packages/session/session-persistence-jsonl/src/index.ts:1691-1706`）会扫描 `this.root` 下全部 `<key>` 子目录（跨目录出现重复 `id` 会抛错）。
```ts
// packages/session/session-persistence-jsonl/src/index.ts:1386-1388
const project = projectDir(this.root, meta.cwd)
const dir = sessionDir(this.root, meta.cwd, meta.id)
const finalPath = logPath(this.root, meta.cwd, meta.id, this.compression)
```
```ts
// packages/session/session-persistence-jsonl/src/index.ts:1693-1699
for (const project of await this.listProjectDirs(signal)) {
  signal?.throwIfAborted()
  await this.rejectLegacyFlatArtifact(project, id, signal)
  const dir = join(project, encodeSegment(id))
  const selected = await this.resolveGenerationInDirectory(dir, signal)
  if (selected !== undefined) matches.push(selected)
}
```

## 2. 子代理子会话落在哪里

结论：默认装配的进程内子代理（`spawn`、`fork`）复用宿主同一 `sessionPersistence` 持久落盘，且 `header.cwd` 继承**父会话的 `header.cwd`**（而非子会话自身工作目录），因此与父会话落在**同一个 `<key>` 目录**下，且无「不持久化/仅内存/完成后清理」配置；只有未默认挂载的外部进程 provider（如 `subagent-dsh-sdk` 配独立 `dshHome`、`subagent-claude-code` 硬编码 `persistSession: false` 等）不会写入宿主 `<DSH_HOME>/sessions/`。

### 证据

- 本地子代理继承父会话 `header.cwd`：`packages/subagent/subagent/src/child-agent.ts:128-147` 构造 `childSessionMeta` 时使用 `parent.session.header.cwd`；`packages/subagent/subagent/src/manager.ts:375, 409-411, 1037` 将子会话自身解析的 `create.cwd` 通过 `workingDirectory.set(child, create.cwd, ...)` 记为事件，不改变 `header.cwd`。
```ts
// packages/subagent/subagent/src/child-agent.ts:134-146
const parentHeader = parent.session.header
return {
  ...parentHeader.cwd !== undefined ? { cwd: parentHeader.cwd } : {},
  parentSession: parentHeader.id,
  isSeeded, origin: 'subagent', delegationDepth: childDepth,
}
```

- 本地子代理必须持久化且无内存/清理分支：
  - `packages/bundle/base/cordis.patch.yml:386-418` 默认挂载 `subagent-spawn-in-process`（`spawn`）与 `subagent-fork-in-process`（`fork`）；`packages/subagent/tool-subagent/src/index.ts:355` 传入 `delivery: 'parent'`。
  - `packages/subagent/subagent/src/manager.ts:356`：`delivery !== 'caller'` 时调用 `this.requirePersistence()` 强制要求挂载 `sessionPersistence`；`delivery === 'caller'` 时若已挂载 `sessionPersistence` 仍会使用。
  - `packages/subagent/subagent/src/manager.ts:1054-1064` 调用 `this.ownerCtx.agents.create(...)` → `packages/core/agent-loop/src/index.ts:693-706` 中只要 `ctx.get('sessionPersistence')` 存在就无条件调用 `persistence.create(session.header, ...)`，不存在跳过持久化的参数。
  - 写入与收尾：`packages/subagent/subagent/src/manager.ts:1027-1037` 在 setup 阶段即追加 `subagent/descriptor`、`model/selection`、delegated policies 和 `workingDirectory` 事件；运行期 `packages/session/session-checkpoint-policy/src/index.ts:64-82` 在 `llm/stream`、`tools/execute`、`agent/pre-step` 前均 `sessions.flush(session)`；自然结束或停止时 `packages/subagent/subagent/src/manager.ts:1190, 1267, 1280, 1349-1358` 调用 `flushFinalState` 与 `activation.handle.dispose()`（→ `agent-loop/src/index.ts:534` 的 `stored?.handle.close()` 刷空缓冲），无删除逻辑。
```ts
// packages/subagent/subagent/src/manager.ts:356
const persistence = spec.delivery === 'caller' ? this.ctx.get('sessionPersistence') : this.requirePersistence()
```
```ts
// packages/core/agent-loop/src/index.ts:696-705
const persistence = this.runtime.ctx.get('sessionPersistence')
if (persistence === undefined) return undefined
const handle = await persistence.create(session.header, { ... })
return { handle, storedCount: stored?.events.length ?? 0 }
```

- 外部进程 subagent provider（默认 `dsh-base`/`dsh-web-app` 均未挂载）：
  - `subagent-dsh-sdk`（`packages/subagent/subagent-dsh-sdk/src/index.ts:43-44, 75, 151-153, 178`）：要求必填绝对路径 `dshHome` 作为隔离的 child harness home，其子进程会话落在 `<config.dshHome>/sessions/...`，不会落在父进程 `<DSH_HOME>/sessions/`；父会话 catalog 仅记录外部条目（`packages/subagent/subagent/src/manager.ts:498`、`packages/subagent/subagent/src/index.ts:21`："External entries are leaves without local Sessions"）。
  - `subagent-claude-code`（`packages/subagent/subagent-claude-code/src/run.ts:327-330`）：对外部 Claude Code 进程硬编码 `persistSession: false`，不写入宿主 `sessionPersistence`。
  - `subagent-acp` / `subagent-codex`（`packages/subagent/subagent-acp/src/run.ts:492`、`packages/subagent/subagent-codex/src/run.ts:320`）：由外部进程自行管理，不写入宿主 `sessionPersistence`。

- 相关配置键与默认值清单：
  - `@deepseek-ai/dsh-subagent`（`packages/subagent/subagent/src/index.ts:199-202`）：`maxDepth`（默认 `1`）、`maxActiveSubagents`（默认 `8`）。无持久化/清理配置键。
  - `@deepseek-ai/dsh-subagent-spawn-in-process`（`packages/subagent/subagent-spawn-in-process/src/index.ts:28-30`）：`providerName`（默认 `'spawn'`）。无持久化/清理配置键。
  - `@deepseek-ai/dsh-subagent-fork-in-process`（`packages/subagent/subagent-fork-in-process/src/index.ts:34-36`）：`providerName`（默认 `'fork'`）。无持久化/清理配置键。
  - `@deepseek-ai/dsh-subagent-dsh-sdk`（`packages/subagent/subagent-dsh-sdk/src/index.ts:70-83`）：`providerName`（`'dsh-sdk'`）、`profile`（`'sdk'`）、`patches`（`[]`）、`dshHome`（**必填，无默认值**）、`provider`（`'deepseek-official'`）、`model`（`'deepseek-v4-flash'`）、`env`（`{}`）、`shutdownTimeoutMs`/`disposeEofGraceMs`/`disposeGraceMs`。
  - `@deepseek-ai/dsh-session-persistence-jsonl`（`packages/session/session-persistence-jsonl/src/index.ts:1926-1930`）：`root`（必填，默认 bundle 设为 `dshHomePath('sessions')`）、`compression`（默认 `'zstd'`）、`listConcurrency`（默认 `3`）。无保留期/清理配置键。

## 3. 删除或移动会话目录/文件的代码路径

结论：在当前宿主源码中，**未找到任何会删除或移动已落盘 JSONL 会话目录或主日志文件的代码路径**；唯一使「已创建会话在磁盘上无文件」的宿主内建机制是 `create()` 的**惰性落盘（lazy materialization）**（未曾写入事件且未显式 `flush()` 前不创建目录与文件）。

### 证据

- **`session/delete` 一类远程接口**：**未找到**。
  - `SessionPersistence` 抽象服务契约（`packages/session/session-persistence/src/index.ts:160-234`）仅定义 `create`、`open`、`flush`、`stat`、`list`，无删除或移动方法。
  - `SessionController`（`packages/api/session-controller/src/index.ts:254-605`）全部 `@Remote` 方法为 `list`、`search`、`create`、`selectModel`、`initializeDefaultModel`、`modelCatalog`、`openWorkspacePath`、`workspacePathApplications`、`rename`、`fork`、`prompt`、`attachment`、`updateQueue`、`cancel`、`page`、`projections` 及只读/控制流接口，无 `delete`/`remove`。

- **工作区移除（`workspace.delete`）**：**不动会话目录/文件**。
  - 入口 `WorkspaceController.delete`（`packages/api/workspace-controller/src/index.ts:129-132`）→ `WorkspaceRegistry.delete` / `deleteKnown`（`packages/workspace/workspace/src/index.ts:327-337, 616-660`），仅删除 KV 存储表 `workspaces` 中的注册记录及显示顺序，显式保留工作目录与全部会话日志。
```ts
// packages/workspace/workspace/src/index.ts:328-331
 * Delete one workspace registration while retaining its directory and every
 * session log.
```

- **归档（`workspace.archiveSession`）**：**不动会话目录/文件**。
  - 入口 `WorkspaceController.archiveSession`（`packages/api/workspace-controller/src/index.ts:159-162`）→ `WorkspaceRegistry.archiveSession`（`packages/workspace/workspace/src/index.ts:390-417`），仅把 `sessionId` 追加进 `archivedSessionIds` 状态数组并移除 pin；若 `stopActivity: true` 则触发 `workspace/session-stop` 停止活跃工作。
  - 归档门禁 `ArchivedSessionGate`（`packages/api/session-controller/src/archived-session-gate.ts:25-34`）与 `installSubagentArchiveAdmission`（`packages/subagent/subagent/src/archive-admission.ts:25-56`）仅在 `agent/pre-step` 返回 `{ kind: 'reject' }` 及取消运行中的子代理，不触碰任何磁盘文件。

- **压缩（compaction）**：**不动/不删/不移动会话目录或文件**。
  - `packages/compaction/compaction-basic/src/region.ts:211-246` 与 `packages/compaction/compaction-basic/src/index.ts:465` 仅通过 `session.append('compaction/start' / ... / 'compaction/end')` 向同一日志追加表面替换记录并调用 `sessions.flush(agent.session)`，原始历史事件与文件保持不变。

- **JSONL 后端内部的 `rm` / `truncate` / 目录迁移**：
  - `packages/session/session-persistence-jsonl/src/index.ts:1426, 1436, 1459` 与 `packages/session/session-persistence-jsonl/src/generation.ts:782, 795, 810, 916, 935, 940` 的 `rm` 仅清理发布/迁移期间创建的 `.tmp` 临时文件；`packages/session/session-persistence-jsonl/src/lease.ts:119-134` 连 `session.lock` 都不删除。
  - `packages/session/session-persistence-jsonl/src/index.ts:1548, 1559-1579` 的 `truncate` 仅在追加回滚或修复尾部撕裂帧时截断末尾不完整字节，不删文件或目录。
  - 旧扁平文件布局（`<key>/<id>.jsonl[.zstd]`）：`packages/session/session-persistence-jsonl/src/index.ts:1805-1807, 1824-1837, 1874-1879` 仅抛错拒绝，不会自动移动或删除文件。

- **启动时孤儿/残留清理**：**未找到**（针对会话存储目录无任何启动清理；`packages/spill/spill-local/src/cleanup.ts` 仅清理工具大输出 spill 临时目录，不触碰 `<DSH_HOME>/sessions`）。

- **保留期（retention / TTL / GC）策略**：**未找到**（JSONL 会话持久化无任何按时间或数量淘汰的逻辑；`packages/schedule/schedule/src/index.ts:234` 的 `deliveryHistoryDays` 仅清理调度投递历史表，`packages/experimental/im/src/sessions.ts:500-510` 仅清理投递意图和重置记录表，均不删会话文件）。

- **附：可选 SQLite 持久化后端（`@deepseek-ai/dsh-session-persistence-sqlite`，默认 bundle 未启用）**：
  - 仅在 `apps/cli/package.json:66` 作为依赖存在，未在 `dsh-base`/`dsh-web-app` 的 `cordis.patch.yml` 中挂载。
  - 即使手动启用该后端：导入历史 JSONL 时仅只读原文件（`packages/session/session-persistence-sqlite/src/migration.ts:10-11, 68-71`），不删不移原 JSONL；新创建的会话会写入 `<root>/.segments/sessions.sqlite`（`packages/session/session-persistence-sqlite/src/persistence.ts:60-64`），仅在 `<root>/<key>/<sessionId>/session.lock` 占锁（`persistence.ts:104`），不生成 `session.v4.jsonl.zstd`；其 `coldAfterDays`（默认 30 天，`session-persistence-sqlite/src/index.ts:26`）与损坏恢复 `rename`（`sqlite.ts:354, 365`）及 `rm`（`sqlite.ts:628`）只作用于 `.segments/` 下自有文件。

- **非删除但会造成「无文件」的惰性落盘机制**：
  - `packages/session/session-persistence-jsonl/src/index.ts:321-323, 440-460` 与 `packages/session/session-persistence-jsonl/src/storage.ts:227-264, 502-513`：`persistence.create(header)` 只在当前进程 `tracker.pending` 登记内存条目，**不创建目录和文件**；直到首次 `append` 落盘（实时事件经 `enqueueLive` 最多缓冲 200ms 后 `drainLive`，`storage.ts:37, 278-285`）或显式 `handle.flush()`（`storage.ts:207-216` 写入 header-only 文件）才落盘。若会话在未落盘前关闭或进程崩溃，`release()` 清除 `pending` 且磁盘无任何痕迹。
  - 例如 `packages/api/session-controller/src/agent.ts:438-453` 通过 `ctx.agents.create` 创建空白会话后不主动 `flush()`，在首次收到消息/事件前磁盘无文件。
```ts
// packages/session/session-persistence-jsonl/src/storage.ts:508-513
release(handle: JsonlSessionHandle, materialized: boolean): void {
  this.openHandles.delete(handle)
  if (handle.access !== 'write') return
  this.writers.delete(handle.id)
  if (!materialized) this.pending.delete(handle.id)
}
```

## 4. `open(id, 'read')` 何时抛 `SessionPersistenceNotFoundError`

结论：仅当本进程内无 `pending` 记录且 `findLog(id)` 在 `<root>` 下所有 `<key>` 目录中均未找到匹配当前压缩模式的规范 generation 文件时（含**目录不存在**、**目录存在但没有主文件**）抛 `SessionPersistenceNotFoundError`；**只有 header 没有事件**会正常成功返回句柄；**文件为空（0 字节）**会抛 `SessionPersistenceCorruptionError`（而非 NotFound）。

### 证据

总入口：`packages/session/session-persistence-jsonl/src/index.ts:479-513` 先查进程内 `this.tracker.pendingOf(id)`（命中则直接返回只读句柄，不查盘）；否则调 `this.requireStoredLog(id, signal)`（`index.ts:650-715`）→ `this.findLog(id, signal)`（`index.ts:1691-1706`）→ `this.resolveGenerationInDirectory(dir, signal)`（`index.ts:1652-1688`）。

```ts
// packages/session/session-persistence-jsonl/src/index.ts:650-655
private async requireStoredLog(id: SessionId, signal?: AbortSignal): Promise<StoredLog> {
  await this.tracker.closeCompletion(id)
  signal?.throwIfAborted()
  const selected = await this.findLog(id, signal)
  if (selected === undefined) throw new SessionPersistenceNotFoundError(id)
```

四种场景逐一对照：

1. **目录不存在**（`<root>` 不存在，或所有 `<key>` 下均无 `<sessionId>` 目录）：
   - **结果：抛 `SessionPersistenceNotFoundError`**（若本进程内存在该 id 的未落盘 `pending` 则不抛错，直接返回读句柄，`index.ts:485-489`）。
   - 依据：`listProjectDirs` 捕获 `ENOENT` 返回 `[]`（`index.ts:1795`）；`resolveGenerationInDirectory` 中 `readdir(dir)` 捕获 `ENOENT` 返回 `undefined`（`index.ts:1659-1662`）；`findLog` 返回 `undefined`（`index.ts:1705`），触发 `index.ts:654`。

2. **目录存在但没有主文件**（空目录，或仅有 `session.lock`、`*.tmp`、非规范命名文件）：
   - **结果：抛 `SessionPersistenceNotFoundError`**（特例：若目录内存在**反向压缩模式**的规范文件名，如配置 `zstd` 却有 `session.v4.jsonl`，则在 `index.ts:1677` 抛普通 `Error` encodingMismatch，不抛 NotFound）。
   - 依据：`resolveGenerationInDirectory`（`index.ts:1665-1679`）仅认 `parseGenerationLogFilename(entry.name, this.compression)`（`format.ts:71-78` → `filename.ts:5, 26-32`，正则 `/^session(?:\.v([1-9][0-9]*))?\.jsonl$/u` + `.zstd`/空后缀）。无匹配项时 `latest === undefined` 返回 `undefined`，进而触发 `index.ts:654`。
```ts
// packages/session/session-persistence-jsonl/src/index.ts:1677-1679
if (opposite.length > 0) throw this.encodingMismatch(opposite[0] as string)
const latest = generations.sort((left, right) => right.version - left.version)[0]
if (latest === undefined) return undefined
```

3. **只有 header 没有事件**（合法的 header-only 文件，例如通过 `handle.flush()` 落盘）：
   - **结果：正常返回可读 `SessionHandle`，不抛错**；调用 `handle.read()` 返回 `{ eventState: 'shared-frozen', events: [] }`。
   - 依据：`findLog` 命中主文件；当前版本 v4 经 `decodeStoredLog`（`index.ts:912-954`）：`zstd` 模式 `readZstdPrefix` 解出首帧 header 后 `events: []` 正常返回（`index.ts:1095-1128`），`none` 模式 `scanLog`（`format.ts:534-540`）解析首行 header 后 `events: []` 正常返回；历史版本 v0–v3 经 `decodeStreamingMigration`（`generation.ts:420-478`）同样正常返回 `events: []`。

4. **文件为空（0 字节，或缺少完整首帧/首行换行符）**：
   - **结果：抛 `SessionPersistenceCorruptionError`**（**不是** `SessionPersistenceNotFoundError`）。
   - 依据：`findLog` 仅按规范文件名匹配，0 字节文件仍会命中（`selected !== undefined`）。随后 `decodeStoredLog` 中：`zstd` 模式 `readZstdPrefix` 判定 `frames.length === 0` 抛 `empty or header-less Zstandard session log`（`index.ts:1088-1090`），`none` 模式 `scanLog` 判定 `headerEnd === -1` 抛 `empty or header-less session log`（`format.ts:535-536`），在 `index.ts:938` 统一包装为 `SessionPersistenceCorruptionError`（历史版本 0 字节文件同理在 `generation.ts:422, 442` → `index.ts:871` 抛 `SessionPersistenceCorruptionError`）。
   - 附注：`stat(id)` / `list()` 读 0 字节文件时，`readFirstLine` / `readFirstZstdLine` 在 EOF 返回 `undefined`（`index.ts:1599, 1626`），因此 `stat(id)` 返回 `undefined`、`list()` 忽略该条目，但 `open(id, 'read')` 仍抛 `SessionPersistenceCorruptionError`。
```ts
// packages/session/session-persistence-jsonl/src/index.ts:1088-1090, 938
const { frames, tornStart } = scanZstdFrames(buffer)
if (frames.length === 0) throw new Error('empty or header-less Zstandard session log')
// catch 内：
throw new SessionPersistenceCorruptionError(`session "${expectedId}": stored log is corrupt: ${String(error)} (raw log: ${path})`, { cause: error })
```

5. **补充（open 之后文件消失）**：若 `open(id, 'read')` 时主文件存在，但在随后调用 `handle.read()` 前文件被外部删除且句柄无 `primed`/进程无 `pending`，`JsonlSessionHandle.read()`（`packages/session/session-persistence-jsonl/src/storage.ts:150-157`）也会抛出 `SessionPersistenceNotFoundError`。

## 5. 升级/迁移会不会动老会话

结论：宿主启动和冷读（`open(id, 'read')`/`stat`/`list`）**完全只读，不会重写、搬移或删除任何旧会话文件**；只有在**写打开（`open(id, 'write')`）**旧版会话（v0–v3）时，才会在**同一会话目录**下通过隔离 Worker 校验并独占 `link()` 新增一个 `session.v4.jsonl.zstd`，旧代文件原样保留；任何迁移失败都会清理临时 `.tmp` 文件并报错拒绝，旧代文件保持原样不动。

### 证据

- **启动时不批量迁移**：`JsonlSessionPersistence` 构造函数（`packages/session/session-persistence-jsonl/src/index.ts:365-388`）仅校验目录可读（`assertUsableRoot()`），无启动迁移扫描逻辑。迁移链为静态编译的 v0→v1→v2→v3→v4 相邻转换（`packages/session/session-format-catalog/src/generated.ts:16-31`、`packages/session/session-format/src/chain.ts:65-71`）。

- **冷读只做内存准备，不写盘**：
  - `open(id, 'read')`（`packages/session/session-persistence-jsonl/src/index.ts:490-512`）调用 `requireStoredLog` → `prepareStoredMigration`（`index.ts:655-684, 762-827`）→ `prepareCatalogFacts`（`packages/session/session-persistence-jsonl/src/catalog-migration.ts:31-92`，只读关联子会话提取 descriptor）→ `prepareJsonlMigration`（`packages/session/session-persistence-jsonl/src/generation.ts:945-999`）。
  - 结果作为 `PreparedStoredLog`（`status: 'prepared'`）缓存在内存并挂到读句柄 `state.primed`（`index.ts:498-504`），不调用 `publish()`，不产生磁盘写入。
```ts
// packages/session/session-persistence-jsonl/src/generation.ts:1001-1006
/**
 * Decode and migrate one historical generation without writing its successor.
 */
export function prepareJsonlMigration(options: PrepareJsonlMigrationOptions): Promise<PreparedJsonlMigration>
```

- **写打开才发布新代文件，同目录共存且不删旧代**：
  - `open(id, 'write')`（`packages/session/session-persistence-jsonl/src/index.ts:519-529`）获取 `session.lock` 后，对 `prepared.status === 'prepared'` 调用 `publishStoredMigration`（`index.ts:830-852`）→ `publishPreparedMigration`（`generation.ts:883-943`）。
  - 流程：强校验源与目标必须在同一会话目录（`generation.ts:648-650`）→ 写同目录临时文件 `session.migration.<token>.jsonl[.zstd].tmp`（`generation.ts:727`）→ 交给隔离 Worker 线程 `verifyCurrentGenerationInWorker` 全量解码校验（`packages/session/session-persistence-jsonl/src/migration-verifier.ts:110-126` → `generation.ts:502-550`）→ 复验源文件及关联子会话未变（`generation.ts:905-909`）→ 独占 `link()`（或 Win32 `publishNewFileWin32`）发布为 `session.v4.jsonl.zstd`（`generation.ts:816-842, 910`）→ 仅删除 `.tmp` 暂存文件（`generation.ts:916, 935`）。旧代文件（如 `session.jsonl.zstd` / `session.v1..v3.jsonl.zstd`）保留原位，此后读取由 `resolveGenerationInDirectory` 自动选最大版本号（`index.ts:1678`）。
```ts
// packages/session/session-persistence-jsonl/src/generation.ts:648-650
if (dirname(sourcePath) !== dirname(currentPath)) {
  throw new Error('source and current JSONL generations must share one Session directory')
}
```

- **迁移失败的处理（不丢弃、不挪目录、保留源只读/原样）**：
  - 内存准备失败（格式边缘策略拒绝、头/体损坏）：不触盘；`generationFailure`（`index.ts:855-875`）对策略拒绝抛 `SessionFormatUnsupportedError`（明示 `source vN artifact remains unchanged`），对损坏抛 `SessionPersistenceCorruptionError`。
  - 发布阶段失败（写暂存、Worker 校验失败、目标冲突）：`publishPreparedMigration` 的 `catch`（`generation.ts:939-942`）仅 `removeTemporary` 删除刚创建的 `.tmp` 文件并抛错，源旧代文件保持不变。
  - 父会话迁移时若某个子会话在 `catalog-migration.ts:57-62, 73-77` 解码或提取 descriptor 失败：只记 `failures` 并在父会话侧注入 `descriptor: null` 占位继续，不删除、不移动该子会话文件。
  - 在 `list()` 中无法读取或不受支持的历史日志会被 `readListedHeader`（`index.ts:1274-1286`）返回 `undefined` 而不出现在列表里，但磁盘文件原封不动，直接 `open(id, 'read')` 会报 `SessionFormatUnsupportedError` 或 `SessionPersistenceCorruptionError`（不会报 NotFound）。
```ts
// packages/session/session-persistence-jsonl/src/index.ts:860-864
if (error instanceof JsonlGenerationUnsupportedMigrationError) {
  return new SessionFormatUnsupportedError(
    `${error.message}; source v${error.fromVersion} artifact remains unchanged (raw log: ${selected.sourcePath})`,
    { kind: 'jsonl', path: selected.sourcePath },
  )
}
```

## 对 46 个缺失会话的解释力

总体结论：宿主 `dsh-v0.2.3-alpha.3` 的 JSONL 存储层是**纯追加、永不主动删除、永不搬移目录**的设计，且默认进程内子代理（`spawn`/`fork`）同样强制持久化并与父会话落在同一 `<key>` 目录。因此，**宿主正常机制不能解释「已经跑过事件的会话文件从整个 `DSH_HOME/sessions/` 消失」**；宿主源码能给出的实质解释集中在「跨 `<key>` 目录落盘」「惰性落盘未物化」「外部 subagent / SQLite 后端分流」几条边界，其余需指向宿主外因素（24PA 插件/演练逻辑或运维环境）。

### 45 个已完成子会话缺失

- **宿主源码明确排除的原因**：
  - 排除「子会话默认仅存内存 / 完成后自动清理」：默认 `spawn`/`fork` 走 `delivery: 'parent'` 时强制 `requirePersistence()`，setup 即追加事件、每步经 `session-checkpoint-policy` flush、结算时再 `flushFinalState` + `handle.close()`，且宿主全链路无任何删除/清理/retention 路径。
  - 排除「归档、压缩、工作区删除、v0→v4 升级迁移删掉或挪走了子会话」。
  - 排除「本地子会话因自身运行 cwd 不同而落到其他 `<key>` 目录」：本地子会话的 `header.cwd` 继承的是**父会话的 `header.cwd`**（`child-agent.ts:137`），不是子会话运行目录。
- **宿主源码可部分解释的边界情形（仍属推断，待生产核实）**：
  1. **推断 1（若父会话 `header.cwd` 并非 `/DSH/24-PA/workspace`）**：如果产生这些子会话的父会话创建时 `cwd` 是 `undefined`（→ `_no-cwd/`）或是旁边的其他工作区目录，则子会话会随父会话落在同层的另一个 `<key>` 目录里，不在 `--DSH-24-PA-workspace--/` 下。该推断**只能解释**「按目录检查 `--DSH-24-PA-workspace--/` 缺失」或「演练只拷贝了该单个 `<key>` 目录」；若对完整 `home/sessions/` 调用 `open(id, 'read')` 仍抛 `SessionPersistenceNotFoundError`，则此条不成立（因为 `findLog` 会扫全部 `<key>` 目录）。
  2. **推断 2（若使用了外部 subagent provider）**：若晨报/提醒/Skill/任务/日历子会话实际走的是 `subagent-dsh-sdk`（独立 `dshHome`）或 `subagent-claude-code`/`acp`/`codex`，则根本不会在宿主 `<DSH_HOME>/sessions/` 产生文件。需核对 24PA 调用的是哪类 provider（若走默认 `spawn`/`fork` 则排除）。
  3. **推断 3（宿主之外的删除、目录切换或备份范围遗漏）**：鉴于 45 个子会话绝大多数「早已完成」（已过惰性落盘期），若确认它们走默认 `spawn`/`fork` 且完整 `home/sessions/`（含所有同层目录及 `_no-cwd/`）下均无文件、也未启用 `session-persistence-sqlite`（即无 `.segments/sessions.sqlite`），则宿主源码**无法解释**文件为何消失，高度指向宿主之外的原因（例如历史 `DSH_HOME` 迁移/重建未带全旧 `sessions/`、外部脚本或人工清理、或 24PA 账本/演练打包逻辑本身的问题；以上均属推断，本次未读 24PA 源码）。

### 1 个在用微信根会话缺失

- **宿主源码明确排除的原因**：宿主没有任何会删除或搬移活跃根会话目录/文件的代码路径（包括归档、压缩、迁移、工作区移除、保留期策略均不会）。
- **宿主源码能解释的两种高概率路径（仍属推断，待生产核实）**：
  1. **推断 1（同进程不同 `cwd` 落在其他 `<key>` 或 `_no-cwd/` 目录）**：宿主同一进程完全支持不同 `cwd` 的会话落在不同 `<key>` 目录（无 `cwd` 时落 `_no-cwd/`）。若微信根会话创建时传入的 `cwd` 不是 `/DSH/24-PA/workspace`（例如进程默认 cwd、另一个工作区路径或未传 `cwd`），那么它会在 `<DSH_HOME>/sessions/` 的**另一个同层目录**中正常落盘并被 `findLog(id)` 正常读写，唯独不在 `--DSH-24-PA-workspace--/` 里。这与「绑定在用却在 `--DSH-24-PA-workspace--/` 缺少」高度吻合（但同样需确认演练是否只备份/检查了 `--DSH-24-PA-workspace--/`，抑或在完整 `sessions/` 上调 `open(id, 'read')` 也报 NotFound）。
  2. **推断 2（惰性落盘：已创建绑定但从未物化）**：若该微信根会话在创建/重置后尚未写入任何已刷盘的事件也未调用 `handle.flush()`，则它只存在于宿主当前进程内存的 `tracker.pending` 中——本进程内 `stat`/`list`/`open(id, 'read')` 都能正常命中，但磁盘上不存在目录和文件；独立恢复演练从磁盘拷贝并 `open(id, 'read')` 时必然抛 `SessionPersistenceNotFoundError`。若该微信根会话已真实收发过消息且跨进程重启仍在用，则此条排除，应优先核查推断 1、是否启用了 `session-persistence-sqlite`（`.segments/sessions.sqlite`），以及 `DSH_HOME` 路径/备份范围是否一致。

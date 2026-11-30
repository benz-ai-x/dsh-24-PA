# dsh 0.2.3-alpha.3 适配核验（插件 0.2.3-alpha.3.1）

2026-12-01。上一适配基线：`dsh 0.2.3-alpha.2` / 插件 `0.2.3-alpha.2.2`，记录见 [alpha.2 适配核验](dsh-0.2.3-alpha.2-适配核验.md)与 [0.2.3-alpha.2.2 发版记录](2026-11-30-release-0.2.3-alpha.2.2.md)。目标为 npm `alpha` 的 `0.2.3-alpha.3`，发布插件版本 `0.2.3-alpha.3.1`；不使用版本豁免。

主人于 2026-12-01 指示：「dsh宿主升级了，本产品和8010都同时升级，升级完成部署8010」。只做 `0.2.3-alpha.3.1`，不出 rc.5 版；24私助的功能不随基线变化；新宿主默认开启的 `apply_patch` 与改名的 `document_*` 工具不加入本地会话的工具清单，处置与 `cordis_inspect` 相同，要不要开放由主人另定。

## 官方来源与范围

- 官方仓库：[alpha.2](https://github.com/deepseek-ai/deepseek-harness/tree/dsh-v0.2.3-alpha.2)＝`4b399c39a6d1479cd84ca591b4d7c88e24d38a96`，[alpha.3](https://github.com/deepseek-ai/deepseek-harness/tree/dsh-v0.2.3-alpha.3)＝`841f76d3c51966375ebed9b25512ebce4ac02079`；两个标签之间 1150 个提交、6033 个文件（`git diff --stat`）。
- npm（2026-12-01 查询）：`@deepseek-ai/dsh` 的 `alpha`＝`0.2.3-alpha.3`（2026-11-28 12:35 UTC 发布），`latest`＝`next`＝`0.2.2-rc.5`。`dsh-feishu`、`dsh-wecom`、`dsh-mcp-client`、`dsh-subagent-codex`、`dsh-subagent-claude-code` 与 `dsh-research-graph` 都有 `0.2.3-alpha.3`。
- 宿主 `engines.node` 为 `^24.22.3 || >=26.13.1`（未变）；Cordis `4.2.0-alpha.2`、Schemastery `3.20.0-alpha.2`，宿主各包声明的 Cordis peer 为 `~4.2.0-alpha.2`。
- 升级指南新增 30 条，都在 `docs/upgrade-guide/v0.2.3-alpha.2/`（目录按「从哪个基线升上来」命名）。与本产品有关的六条：`tool-registry-roots`、`apply-patch-default-on`、`office-tools-renamed-document`、`react-19-client-runtime`、`client-packages-dynamic-plugins`、`bundle-row-package-selection`。Web 插槽的九条只影响用到那些插槽的插件；本产品只用 `main` 与 `sidebar.panellist`，两个插槽键未变。
- `engines.dsh` 与 peer 的校验规则未变（`packages/boot/app-boot/src/plugin-compatibility.ts` 的 diff 为空）：不满足时 profile 跳过该 bundle 并告警，不中止启动。
- 会话持久化默认仍是 JSONL（`packages/bundle/base/cordis.patch.yml:142-143`），升级不迁移会话；`session-persistence-sqlite` 需要显式选择，选了之后不可逆。
- 新增的实验性 IM 插件（`@deepseek-ai/dsh-im`）不随默认 bundle，适配器只有飞书与 QQ，没有微信与企业微信。
- 标准预设（`packages/bundle/web-app/presets/standard.patch.yml`）的 diff 只有三处：`tool-fs` 不再写 `applyPatch: false`（`apply_patch` 随 `edit` 默认开启）；`tool-office` 改为 `tool-document`；没有删除项。
- Web 客户端升到 React 19.3，`ui-slots`／`ui-primitives`／`ui-dockkit` 改为动态插件包；本产品的 `client.js` 不直接依赖它们（见「静态上无需修改的调用」）。

## 确定性适配

| 消费面 | 官方证据 | 24私助影响与处置 |
|---|---|---|
| 版本与依赖 | 上面的版本与范围；`docs/upgrade-guide/v0.2.3-alpha.2/react-19-client-runtime` | 版本 `0.2.3-alpha.3.1`；`engines.dsh` 与两个 dsh peer 精确 `0.2.3-alpha.3`；Cordis `~4.2.0-alpha.2`、Schemastery `~3.20.0-alpha.2`；`dsh-web-app` 开发依赖 `0.2.3-alpha.3`；`react`／`react-dom` 开发依赖 `^19.3.1`（装到 19.3.1）。锁文件在删掉旧锁之后由 `npm install` 重新生成：带着旧锁时 npm 沿用锁里的 alpha.2 传递依赖，与新的 peer 冲突，以 `ERESOLVE` 退出。守卫测试 `tests/unit/preset-sync.test.mjs` 同步三个字符串 |
| 宿主工具面的读取（`schemas()` 被删） | `tool-registry-roots`：「`schemas()` 与 `definitions()` 没有替代方法：`ctx.tools.getAll()` 列出的是根注册表的条目」；`packages/core/tools/src/index.ts:385`（`getAll`） | `src/local-tool-access.ts` 的 `hostGlobalToolNames()` 是 `extraLocalTools` 判断听记、腾讯文档工具是否已挂载的依据；`src/runtime.ts` 有两处读本地会话的工具清单。三处由 `schemas?.()` 改为 `getAll()`（新增 `agentToolNames()`）。不适配不会报错：`schemas?.()` 在新宿主上恒为 undefined，宿主工具面读成空表，`extraLocalTools` 里的工具全部被当成「没挂上」过滤掉。反向验证见下文 |
| 业务会话的工具门禁（`setExecutor()` 被删） | `tool-registry-roots` 迁移第 2 条；`packages/core/tool-registry-native/src/index.ts`（`apply()` 即 `ctx.tools.setRoot(new NativeToolRegistry())`）；`packages/core/tools/src/registry.ts:17`（`ToolRegistry`） | `src/business-tool-scope.ts`：飞书接入、微信接入与 Worker 会话的工具目录过滤，从「包一层原生执行器」改为「包一层原生根注册表」——`register`、`include` 原样交给宿主的原生注册表，`get`、`getAll` 只返回业务授权内的条目；`execute` 不再由插件提供，调度与日志归宿主的 `tools.execute()`；执行前的 `guard` 不变。包名 `@deepseek-ai/dsh-tool-executor-native` 改为 `dsh-tool-registry-native`。`src/host.ts` 的类型同步（`ToolRegistry`、`setRoot`、`getAll`） |
| 单测夹具 | `packages/core/tools/src/pipeline.ts:241-248`、`:302`（终态结果的分支） | `tests/helpers/tool-runtime.mjs` 改挂 `dsh-tool-registry-native`，只保留批次调用一种形态；`local-tool-access.test.mjs` 的假宿主工具面由 `schemas` 改为 `getAll`；`weixin-tool-scope.test.mjs` 里「嵌套调用未授权工具」的断言由 `post-result` 改为 `final-result`——新宿主在 pre-execute、审批、守卫之前就以终态错误结果结算，旧宿主记为派发前拦截；两种形态下工具都没有被执行，`writes` 为 0 的断言不变。`scripts/link-peer.mjs` 的链接目标改名 |
| 标准预设 | 标准预设的 diff | 重新生成（`npm run preset:sync`），差异与上游一致的三处；头注释改为基线 `0.2.3-alpha.3`。本地会话的工具清单（`src/local-tool-access.ts` 的 `STANDARD_CODING_TOOLS`）不变：`apply_patch` 随预设注册，但不进入本地会话。`restrict()` 对白名单里不在线的名字仍然抛错（`packages/core/tools/src/index.ts:288-291`），把它加进白名单，会让在自己的补丁层里关掉该项的实例建不了本地会话。`tests/e2e/f13.e2e.mjs` 增加断言：本地会话不含 `apply_patch`、不含 `document_*`（旧名 `office_*` 的断言保留） |
| 端到端夹具 | 真实宿主实测 | `host-upgrade.e2e.mjs`：旧组合由 `PA24_E2E_LEGACY_DSH_BIN`／`PA24_E2E_LEGACY_PACKAGE` 指定，先产生数据，再由新宿主在同一目录恢复。全量回归里是 rc.3 宿主＋`0.2.2-rc.3.1`；另单跑一次 8010 这次的实际组合（alpha.2 宿主＋`0.2.3-alpha.2.2`），通过。`weixin-source-upgrade.e2e.mjs`：旧包的 `engines.dsh` 钉在旧基线，装不进新宿主，新增可选的 `PA24_E2E_UPGRADE_DSH_BIN` 指定旧包运行所在的宿主；本次用 alpha.2 宿主＋`0.2.3-alpha.2.1`（读取范围迁移之前的最后一版）产生数据，再由 alpha.3 宿主在同一目录恢复 |
| Skill 运行的停止（取消后放回队列） | `da3ba0f245 feat(agent-loop): recover inbox claims before step start (#9145)`；`packages/core/agent-loop/src/agent.ts:397-403`（回合异常结束时 `inbox.returnClaims()`）、`inbox.ts:164-180`（把已认领、未开步骤的一批放回 `next-turn` 队列头）；`packages/api/session-controller/src/commands.ts:562`（`session/cancel` 即 `agent.cancel({ kind: 'user' }, { keepInbox: true })`） | alpha.2 下被取消的回合已取走的输入随回合丢弃，alpha.3 放回队列。24私助以「收件箱队列非空」判定原生会话仍在忙（`src/skill-run-host.ts` 的 `busy()`），于是停止落到「待核对」而不是「已停止」，被取消的输入也留在专用会话里，下次唤醒会再跑一遍。全量回归首轮 `manticore-run-control.e2e.mjs` 3 例稳定失败（原生会话取消本地输入；本地与业务的 SQL 恢复在采用前取消）。处置：`host.stop()` 在取消并等到会话静止之后，撤出队列里属于本次运行、从未被采用的输入——运行自己的请求、恢复唤醒、已提交的补充，以及被取消回合一并放回的宿主上下文（`agent-instructions`、`runtime-context`，24私助本就把它们记为本次运行的输入）。外来输入与为后续回合注入的上下文不动；只对运行的根会话做，子会话里被放回的输入是宿主交办的子任务，24私助不动它。所有权判定从 `canceledInputs()` 抽成 `ownsQueuedInput()` 共用，`hostContext` 由 `skill-run-native.ts` 移到 `host-turn.ts`；`tests/unit/run-control.test.mjs` 新增一例覆盖撤出范围与保留项；该文件在最终候选包上重跑 104/104（`run-control-unit-final.txt`） |

文档同步：根与包的中英文 README（徽章、发布段落、要求行、安装命令、版本表）、初始化指南（升级核对清单的引言、Node 门槛、安装命令、发布通道、版本表、「安装官方连接器」与「安全红线与回退」里的线别写法）、规格 2.21 与整体设计方案、工单索引里的「只在 `0.2.3-alpha` 线实施」、随包 `weixin-setup.md`。

## 静态上无需修改的调用

- **sessionController**：`create`、`prompt`、`rename`、`state` 的 Remote 签名与 alpha.2 逐行一致，`resolveAgent` 不在 diff 中。变化：会话来源的类型多了 `side`；`list`、`search` 不再返回带来源的会话（子代理会话）。24私助靠运行记录里的会话编号找子会话，不靠列表。
- **subagents**：`startActivation`、`drainDescendants`、`sendMessage`、`interrupt` 签名未变；新增的选模型接口本产品不用；首条任务记为父会话中继的形态未变。
- **sessionTitle**、**systemPrompt.section**、**skills.registerProvider**、**subprocess**、**workspaceRegistry**、**connection.fetch**（`/api/24pa` 的注册方式与 owner 门禁）、**mcpManager.register**：所在包的 diff 为空，或只有 package.json 与注释。
- **schedule**：`create`、`history` 等未变；新增 `submit`；停止时 `serialize` 改抛 `SourceError`。
- **fs**：只新增 `writeBytes`。
- **cliAccounts**：本产品只判断服务是否存在；`registerCliPathContext` 的签名变化由官方连接器承担。
- **会话持久化**：`ctx.get('sessionPersistence')` 的 `open`、`stat` 未变。
- **加载规则**：同名包按 bundle 声明的依赖路径加载。24私助的 DSH 包都写在 `peerDependencies`，继续用宿主那份。
- **Web 插件**：`client.js` 只依赖 `window.__ModuleLoader__`、`require('react')`、插槽 `main` 与 `sidebar.panellist`，以及服务 `slots`、`locale`、`uiWorkspace`；这些在 alpha.3 都未变（`ui-slots` 的插槽键 209 → 228，无删除）。按包启用实验性隔离是宿主侧的开关，本产品没有启用。实测见「面板走查」。

## 复现与验证

证据在 [evidence/2026-12-01-dsh-0.2.3-alpha.3/](evidence/2026-12-01-dsh-0.2.3-alpha.3/README.md)。跑过最终一轮全量的提交是 `b73331c`。它之后的提交只有两类：`1c0abcc`、`0c77cf5` 在随包的两份 README 与初始化指南里补了本版唯一一处行为变化的说明（`lib/` 不变，包只差这两份 README，见「发布制品」），`f783b44` 改了一个单测名；其余只改 `docs/research/`（这份记录与证据）。

**环境**（`run-environment.txt`）。被测宿主是官方 `@deepseek-ai/dsh@0.2.3-alpha.3` CLI（npm 包，Node 24.22.3）；后两轮全量用的 tarball（`b73331c` 构建）是那两轮每一次端到端启动的被测包，最终候选包与之只差随包的两份 README；账本 SQLite；官方连接器 `0.2.3-alpha.3`。本机默认的 npm 镜像在 2026-12-01 凌晨很慢，对 sharp 的可选平台包返回错误，端到端夹具的 `dsh plugin add` 在冷存储上下载超时（`exit null`，被夹具的 180 秒上限杀掉）。夹具为此加了 `PA24_E2E_REGISTRY` 与 `PA24_E2E_STORE_DIR`，把 registry 与共享的 pnpm 存储传给宿主的插件安装；没有它们时五个端到端文件在启动处失败，存储预热后同样的文件通过（`single-file-reruns.txt`）。

**构建**（`build.txt`、`build-b73331c.txt`）。`git archive f783b44` 的导出（1244 个文件）与 `git archive b73331c` 的导出（1238 个文件）上 `npm ci`、`npm run build`、`tsc -p tsconfig.json`、`preset:check`、`client.js` 语法检查的退出码都是 0。

**单测首轮**（`unit-first-run.txt`）。`5fe70c5` 上 120 个文件，2018 例通过、8 例失败、1 例既有跳过。失败里 6 例是 `local-tool-access.test.mjs` 的假宿主工具面还在用 `schemas`，改成 `getAll` 后通过；1 例是 `weixin-tool-scope.test.mjs` 的嵌套调用断言（`post-result` 改 `final-result`）；1 例是 #298 的偶发用例。四个文件重跑 72/72。

**全量回归**。三轮，都是干净导出、官方 alpha.3 CLI、以当时的候选包为被测包；第二、三轮用的是 `b73331c` 构建的包（与最终候选只差随包的两份 README）。文中的 `5fe70c5`、`228eee6`、`f4a93ed`、`795e533`、`e47f3ab` 是做这项工作时的中间提交，分支整理成 PR 的提交时被合并进去，不在 PR 的历史里；`e47f3ab` 与 `b73331c` 的 `packages/24pa` 逐文件相同。

- 首轮 `228eee6` 加两处当时未提交的夹具改动（`full-first-run-summary.txt`）：166 个文件 163 过；2283 例里 2275 过、7 失败、1 既有跳过；02:02:14 开始，用时 1617.77 秒。7 例失败里，`manticore-run-control.e2e.mjs` 3 例是上文「Skill 运行的停止」的真问题（`run-control-before-after.txt`）；`weixin.e2e.mjs` 3 例与 `weixin-source-upgrade.e2e.mjs` 1 例是夹具问题——微信夹具用 `toISOString()` 取「今天」，本地 00:00 到 08:00 之间 UTC 的日期已是明天（改成按 `Asia/Shanghai` 取）；跨版本夹具把旧包配成 `0.2.3-alpha.2.2`，而它已经带读取范围（迁移 35），改回 `0.2.3-alpha.2.1`。
- 第二轮 `e47f3ab`（`full-regression-e47f3ab.txt`）：166 个文件 165 过；2285 例里 2283 过、1 失败、1 既有跳过；03:04:24 开始，用时 1540.09 秒。唯一失败是 `worker-run.test.mjs` 里 #298 的偶发用例（`worker-run-reruns.txt`），随后单独重跑三次各 38/38。
- 最终 `b73331c`（`full-regression-summary.txt`）：166 个文件（单元 120、端到端 46）165 过；2285 例里 2283 过、1 失败、1 既有跳过；03:43:35 开始，用时 1764.02 秒；起跑时负载 3.53、Spotlight 工作进程 0 个。唯一失败是 `weixin.e2e.mjs` 的「WX-02/09/11」——联合备份已成功，等恢复演回执超出了用例 40 秒的等待（`weixin-reruns.txt`），随后单独重跑两次各 14/14。第二轮的 46 个端到端文件全部通过，第三轮里其余 45 个通过；`manticore-run-control` 两轮都是 19/19。通过全量的那次构建的 `lib/` 与候选包的 `lib/` 逐文件相同（`lib-manifest.txt`）。

**工具清单对照**（`tool-list.txt`）。演示工作区、SQLite、本地模型桩，取本地会话首个模型请求的工具名：alpha.2＋`0.2.3-alpha.2.2` 与 alpha.3＋全量所用的包（`b73331c` 构建）各 34 个，逐项相同。清单里没有 `apply_patch`、`document_*`／`office_*`、`cordis_inspect`。

**反向验证**（`reverse-verification.txt`）。把 `src/local-tool-access.ts` 的两处探针改回 `schemas?.()` 打一个包，在 alpha.3 上跑 `tencent-docs-tools.e2e.mjs`：4 例里 2 例失败（本地会话的工具清单不含 `mcp__tencent-docs__load_tools`；全应用健康记为 warn），宿主照常启动、不报错；同一提交的包 4 例通过。

**跨版本恢复**。`host-upgrade.e2e.mjs` 在全量里是 rc.3 宿主＋`0.2.2-rc.3.1` 产生数据、alpha.3 恢复；最终候选包上另跑一次 alpha.2 宿主＋`0.2.3-alpha.2.2` 产生数据（8010 这次的实际组合；`host-upgrade-alpha2-pair.txt`），通过。`weixin-source-upgrade.e2e.mjs` 用 alpha.2 宿主＋`0.2.3-alpha.2.1` 产生数据、alpha.3 在同一目录恢复，通过。

**全新实例冒烟与面板走查**（`smoke.json`、`smoke-walkthrough/`）。全新 `DSH_HOME` 按初始化指南阶段 3 的三步（建 profile、放行 protobufjs 构建、装插件）用官方 alpha.3 CLI 装候选 tarball，一次装成；宿主以演示模式在 SQLite 上启动（04:43:32 到 04:44:14），就绪七项里五项 ok，另两项是演示模式未连飞书的 warn 与未装官方连接器的 info，标准错误 0 字节。没有设置 `PA24_TRANSPORT=fake` 的宿主上，计划表单六个视口主题组合都列出微信，键盘 1 次 Tab 到位、键入「微」选中，页面报错 0。

**没有验证的**。真实飞书的收发往返；官方连接器的真实平台走查（#303）；本包在 Linux 上的表现（要等 8010 部署）；升级后生产数据的恢复只在端到端夹具的隔离实例上做过，8010 实际升级前另有备份与恢复演练；初始化指南里坑 A、坑 B（插件构建审批与 pnpm 版本行为）的实测基线不含 alpha.3；回退到旧版本没有做过用例。

## 发布制品

候选 `benz-ai-x-dsh-24pa-0.2.3-alpha.3.1.tgz`（`f783b44` 构建）：163 个文件、756877 字节，SHA-256 `2d6315405b72d56734892eb7f5909c0eed5817fb3b405d425f3b0206ff3b8287`（`tarball.txt`）。两轮全量用的是 `b73331c` 构建的包：756540 字节，SHA-256 `51ca0a98d450263488dba24c1b32e8920c9eaf0fcf358dfe9ceab20c942d7234`（`tarball-b73331c.txt`），与候选只差随包的两份 README（`tarball-diff-against-b73331c.txt`），`lib/` 逐文件相同。与 `0.2.3-alpha.2.2` 的包逐文件比较只有 12 个文件不同（`tarball-diff-against-prev.txt`）：`package.json`、`cordis.patch.yml`、两份 README、`weixin-setup.md`，以及 `lib/` 下 `business-tool-scope`、`host-turn`、`host`、`local-tool-access`、`runtime`、`skill-run-host`、`skill-run-native` 七个文件。`e47f3ab`（`b73331c` 之前的提交，包内容相同）与 `b73331c` 各自从干净导出 `npm ci`、构建、`npm pack`，两个 tarball 逐字节相同。

合并后从合并提交重新构建、打包并核对哈希，再打标签、发布；npm 与 GitHub Release 用同一个制品。发布与 8010 部署的回读记在 [0.2.3-alpha.3.1 发版与部署记录](2026-12-01-release-0.2.3-alpha.3.1.md)里。

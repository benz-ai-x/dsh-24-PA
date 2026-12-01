# 证据：0.2.3-alpha.3.3 发版

2026-12-01，对应 [发版记录](../../2026-12-01-release-0.2.3-alpha.3.3.md)。三个修复各自的验证证据在 [#326](../2026-12-01-issue-326/README.md)、[#298](../2026-12-01-issue-298/README.md)、[#314](../2026-12-01-weixin-session-missing/README.md) 的目录里。本机路径写成 `<tmp>`。

## 发版候选

| 文件 | 内容 |
|---|---|
| `regressions.txt` | 三个修复分支各自全量回归的汇总行（被测提交、候选包哈希、起跑读数、文件数与例数、此前偶发的三个文件的结果） |
| `build.txt` | 发版提交 `35e81a4` 两次独立导出：第一次上 `npm ci`、构建、`tsc`、`preset:check` 的退出码，第二次只记 `npm ci` 的退出码（随后的构建与打包失败时脚本会写一行 `second build failed`，没有这一行）；两个 tarball 的哈希（逐字节相同） |
| `lib-manifest.txt`、`regressed-lib-manifest-7a3ef3e.txt` | 发版包 `lib/`（154 个文件）逐文件 SHA-256，与 `7a3ef3e`（第三轮全量回归的被测提交）那份构建的 `lib/` 清单；两份逐文件相同 |
| `tarball-compare.txt` | 发版包与 `7a3ef3e` 的候选包逐文件比较：只差 `package.json` 的版本号与两份随包 README 的发布段落、安装命令、版本表（逐行差异） |
| `tarball-files.txt` | 163 个文件的清单 |
| `smoke.json` | 冒烟的摘要：三步安装的耗时与装上的版本、就绪各项的状态、计划表单走查的读数 |

## 发布

| 文件 | 内容 |
|---|---|
| `merge.txt` | PR #333 的合并时间与合并提交；合并提交与发版提交在 `packages/24pa` 下没有差异 |
| `build-merge-commit.txt` | 合并提交 `8e66c2a` 两次独立导出上的步骤退出码与两个 tarball 的哈希（逐字节相同） |
| `repack-check.txt` | 合并提交的 tarball 与发版候选逐字节相同，`lib/` 清单相同 |
| `tag.txt` | 推送标签 `v0.2.3-alpha.3.3` 的输出与远端标签指向的提交 |
| `npm-publish.log`、`npm-dist-tag.log` | 发布（`--tag dsh-0.2.3-alpha.3`）与把 `latest` 改指本版的输出 |
| `npm-dist-tags-before.txt`、`dist-tags-after.json` | 发布前后的全部 dist-tag |
| `publish-readback.txt` | 发布后从 npm 与 GitHub 的回读：元数据、下载的包、dist-tag、附件、标签。脚本末尾读 GitHub latest Release 的那一步没有产出（本机 gh 不支持 `isLatest` 字段，报错只打在终端）；末行是随后用 `gh api` 读到的 `v0.2.3-alpha.3.3`，追加进来的，没有记读取时刻 |
| `github-release.log`、`github-release-notes.md` | 建 Release 的输出与说明正文 |

## 部署（`deployment/`，2026-12-01）

面板与账本的检查输出由产生它的脚本先遮蔽一遍（令牌换成 `[cut]`，账号类字段与标识换成 `[id]`）；入库前用 [mask-deployment-evidence.mjs](deployment/mask-deployment-evidence.mjs) 遮掉机器人编号、出口地址、主机名、授权链接里的参数与资源编号，并把会话编号缩成前缀。服务器路径保留，它们不含凭据。

| 文件 | 内容 |
|---|---|
| `preflight.log`、`pf-boot.jsonl`、`pf-boot.stderr`、`pf-add-*.log` | 预检：隔离 profile 里装 alpha.3 的官方连接器与本制品、试启动的就绪状态。`pf-boot.stderr` 去掉了 node 试图解析 `lark-cli` 时打出的二进制行（4 行），其余照原样；里面的路径是改名前的工作目录 |
| `before-checks.log`、`before-snapshot.json`、`before-connection-check.json`、`before-wecom-check.json` | 升级前（23:43:45–23:43:46）生产面板的读数 |
| `upgrade.log` | 停机窗口：停、备份、安装、起各步的退出码与时刻 |
| `backup.log`、`backup-files.txt`、`backup-preflight.json`、`product-backup.json`、`ledger-before.json` | 停机后的备份：文件级备份两份的摘要、产品自带联合备份与恢复演练（旧插件）的结果、账本读数 |
| `install.log`、`add-24pa.log` | 从 registry 安装本版的输出 |
| `verify.log`、`after-readiness.json`、`after-connection-check.json`、`after-wecom-check.json`、`ledger-after.json`、`journal-since-start.log` | 升级后（23:46:09–23:46:14）的读数与到启动行为止的日志 |
| `journal-after-start.log` | 23:50 再读的日志（启动后约 6 分钟） |
| `after-weixin-live.txt` | 微信入口的读数（23:47:59） |
| `post-upgrade.log`、`registry-tarball-check.txt`、`calendar-reader-check.json`、`product-backup-after.err` | 升级后的补充核对：服务器从 registry 下载的包、#326 的读取器在真实账号上的读回、被运行中的服务拒绝的演练脚本 |
| `backup-check-adapted.mjs`、`panel-check.mjs`、`ledger-precheck.mjs`、`mask-deployment-evidence.mjs` | 产生这些输出的脚本（服务器上的路径）。`backup-check-adapted.mjs` 在服务运行时拒绝执行（第 33 行 `Stop Host before backup`）；它第 42 行传给 `WorkspaceBackup.create` 的版本元数据还是 rc.5 时期的值（`dsh` `0.2.1-rc.5`、`package` `0.2.1-rc.5.6`），与当时装着的 alpha.3 宿主、`0.2.3-alpha.3.2` 插件不符——按备份代码（两版 `lib/backup.js` 这一段相同）这组值原样写进备份的 `backup-manifest.json`，清单文件不在留存输出里；脚本本身只打印备份目录与演练结果。它与上一版发版证据里的同一脚本只差备份目录与工作目录两行 |

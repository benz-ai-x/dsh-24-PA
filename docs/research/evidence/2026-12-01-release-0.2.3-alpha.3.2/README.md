# 证据：0.2.3-alpha.3.2 发版与 8010 部署

2026-12-01，对应 [发版记录](../../2026-12-01-release-0.2.3-alpha.3.2.md)。修复本身的验证证据在 [2026-12-01-own-session-preset/](../2026-12-01-own-session-preset/README.md)。本机路径写成 `<home>`、`<tmp>`。

## 发布

| 文件 | 内容 |
|---|---|
| `merge.txt` | PR #328 的合并时间与合并提交；发版候选所在的提交 |
| `build.txt` | 发版提交 `76b34d5` 两次独立导出上 `npm ci`、构建、`tsc`、`preset:check` 的退出码与两个 tarball 的哈希（逐字节相同） |
| `lib-manifest.txt` | 发版包 `lib/`（154 个文件）逐文件 SHA-256 |
| `fix-candidate-tarball.txt`、`fix-candidate-lib-manifest.txt` | #327 最终候选包（提交 `f7901f7`）的哈希与它的 `lib/` 清单；两份清单 `cmp` 的结果写在第一个文件里 |
| `tarball.txt` | 发版包与 #327 候选包逐文件比较：只差 `package.json` 的版本号与两份随包 README 的发布段落、安装命令、版本表（逐行差异） |
| `tarball-files.txt` | 163 个文件的清单 |
| `build-merge-commit.txt` | 合并提交 `9b5b144` 两次独立导出上的同一组步骤与两个 tarball 的哈希（逐字节相同） |
| `repack-check.txt` | 合并提交的 tarball 与发版候选逐字节相同，`lib/` 清单相同；合并提交与 PR 头在 `packages/24pa` 下没有差异 |
| `tag.txt` | 推送标签的输出与远端标签指向的提交 |
| `npm-publish.log`、`npm-dist-tag.log` | 发布（`--tag dsh-0.2.3-alpha.3`）与把 `latest` 改指本版的输出 |
| `npm-dist-tags-before.txt`、`npm-dist-tags-after.json` | 发布前后的全部 dist-tag |
| `github-release.log`、`github-release-notes.md` | 建 Release 的输出与说明正文 |
| `publish-readback.txt` | 发布后从 npm 与 GitHub 的回读：元数据、下载的包、dist-tag、附件、标签；末行是 16:17:43 读到的 GitHub latest Release |

## 部署（`deployment/`）

面板与账本的检查输出由产生它的脚本先遮蔽一遍（令牌换成 `[cut]`，账号类字段与标识换成 `[id]`）；入库前用 [mask-deployment-evidence.mjs](deployment/mask-deployment-evidence.mjs) 遮掉机器人编号、出口地址、主机名、授权链接里的参数与资源编号（两份连接检查里的任务清单编号），并把会话编号缩成前缀。服务器路径保留，它们不含凭据。

| 文件 | 内容 |
|---|---|
| `preflight.log`、`pf-boot.jsonl`、`pf-boot.stderr`、`pf-add-*.log` | 预检：隔离 profile 里装 alpha.3 的官方连接器与本制品（上传的 tarball）、试启动的就绪状态。`pf-boot.stderr` 去掉了原第 2 行（node 试图解析 `lark-cli` 时打出的二进制内容），其余照原样 |
| `before-checks.log`、`before-snapshot.json`、`before-connection-check.json`、`before-wecom-check.json` | 升级前（16:10:41–16:10:42）生产面板的读数；`before-checks.log` 里有 16:10:30 那次三项退出码 1 的记录 |
| `upgrade.log` | 停机窗口：停、备份、安装、启动各步的退出码与时间 |
| `backup.log`、`ledger-before.json`、`product-backup.json`、`product-backup.err`（空：标准错误没有输出）、`backup-preflight.json`、`backup-check-adapted.mjs`、`backup-files.txt` | 文件级备份两份与摘要、停机后 16:13:30 备份时取的账本读数、产品联合备份与隔离恢复演练的报告（会话一步失败，46 个）及它的检查脚本、备份文件与回滚锚点的清单 |
| `install.log`、`add-24pa.log` | 从 registry 安装的退出码、profile 依赖列表、装上的 `lib/runtime.js` 的哈希；pnpm 的原始输出 |
| `verify.log`、`after-readiness.json`、`after-connection-check.json`、`after-wecom-check.json`、`ledger-after.json`、`journal-since-start.log` | 升级后的核验（16:14:22–16:15:53）：等到启动行之后取的读数；`journal-since-start.log` 是核验时取的服务日志，共 14 行，止于 16:15:47 的启动行 |
| `journal-after-start.log` | 16:13:39 起的服务日志（之后取的，共 38 行）：含听记桥（mcp-remote）16:18:14 未授权退出的几行 |
| `registry-tarball-check.txt` | 服务器从 registry 下载发布包，与上传的 tarball 逐字节相同；预检那份全新安装的包在生产 profile 里都在 |
| `sessions-cleanup-show.log`、`sessions-cleanup-apply.log`、`sessions-cleanup.json`、`sessions-archive-set.txt`、`sessions-cleanup.mjs` | 修前留下的 5 个 `session-<uuid>` 的归档：先看、再做、读回归档集；脚本只扫24私助工作区自己的会话库。归档集以 `sessions-archive-set.txt`（直接读 `storages/workspace.json`，6 项）为准，两份日志末尾的 `archived total: 0` 是另一条读回路径的输出，不反映归档集 |

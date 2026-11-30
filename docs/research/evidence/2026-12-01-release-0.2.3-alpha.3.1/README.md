# 证据：0.2.3-alpha.3.1 发版与 8010 部署

2026-12-01，对应 [发版与部署记录](../../2026-12-01-release-0.2.3-alpha.3.1.md)。适配本身的验证证据在 [2026-12-01-dsh-0.2.3-alpha.3/](../2026-12-01-dsh-0.2.3-alpha.3/README.md)。本机路径写成 `<home>`、`<tmp>`。

## 发布

| 文件 | 内容 |
|---|---|
| `merge.txt` | PR #322 的状态、合并时间与合并提交 |
| `build.txt`、`build-second.txt` | 合并提交两次独立导出上 `npm ci`、构建、`tsc`、`preset:check` 的退出码与各自 tarball 的哈希 |
| `repack-check.txt` | 两个 tarball 逐字节相同，且与 PR 里审查过的候选包相同；合并提交与候选提交的 `packages/24pa` 没有差异 |
| `tarball.txt`、`tarball-files.txt` | 制品的大小、SHA-256、SHA-1 与 163 个文件的清单 |
| `tag.txt` | 推送标签的输出与远端标签指向的提交 |
| `npm-publish.log`、`npm-dist-tag.log` | 发布（`--tag dsh-0.2.3-alpha.3`）与把 `latest` 改指本版的输出 |
| `npm-dist-tags-before.txt`、`npm-dist-tags-after.json` | 发布前后的全部 dist-tag |
| `github-release.log`、`github-release-notes.md` | 建 Release 的输出与说明正文 |
| `publish-readback.txt` | 发布后从 npm 与 GitHub 的回读：元数据、下载的包、dist-tag、附件、标签 |

## 部署（`deployment/`）

面板与账本的检查输出由产生它的脚本先遮蔽一遍（令牌换成 `[cut]`，账号类字段与标识换成 `[id]`）；入库前用 [mask-deployment-evidence.mjs](deployment/mask-deployment-evidence.mjs) 遮掉机器人编号、出口地址、主机名、授权链接里的参数与资源编号，并把会话编号缩成前缀。服务器路径保留，它们不含凭据。

| 文件 | 内容 |
|---|---|
| `preflight.log`、`preflight-console.log`、`pf-boot.jsonl`、`managed-cli-check.txt` | 预检：预装新宿主、隔离 profile 的安装与试启动的就绪状态、两个托管 CLI 直接执行的结果 |
| `before-checks.log`、`before-snapshot.json`、`before-connection-check.json`、`before-wecom-check.json`、`ledger-before.json` | 升级前（05:00:18）生产面板与账本的读数 |
| `upgrade.log` | 停机窗口的总日志：停、备份、安装、切换、启动、核验各步的退出码与时间 |
| `backup.log`、`product-backup.json`、`product-backup.err`（空：标准错误没有输出）、`backup-preflight.json`、`backup-files.txt` | 文件级备份两份与摘要、账本升级前读数、产品联合备份与隔离恢复演练的报告（会话一步失败）、备份文件与回滚锚点的清单 |
| `install.log` | 七个包逐个安装的退出码、profile 依赖与 bundle 列表、两个托管 CLI 的版本 |
| `switch.log` | `start.sh` 只改了第 14 行；启动时间 |
| `verify.log`、`out-verify.log`、`after-readiness.json`、`after-connection-check.json`、`after-wecom-check.json`、`ledger-after.json`、`journal-since-start.log` | 升级后的两次核验：第一次没等到启动行，第二次读到全部；`journal-since-start.log` 是第二次核验（05:03:47）取的，止于 05:03:19 |
| `journal-first-22-minutes.log` | 05:00:45 起的服务日志（05:22 查询，共 42 行，最后一条是 05:05:46）：含听记桥（mcp-remote）未授权退出的几行 |
| `registry-tarball-check.txt` | 服务器从 registry 下载发布包，与上传的 tarball 逐字节相同 |

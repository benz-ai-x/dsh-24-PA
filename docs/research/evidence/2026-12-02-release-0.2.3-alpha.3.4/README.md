# 证据：0.2.3-alpha.3.4 发版

2026-12-02，对应 [发版记录](../../2026-12-02-release-0.2.3-alpha.3.4.md)。两个修复各自的验证证据在 [#336](../2026-12-02-issue-336/README.md)、[#338](../2026-12-02-issue-338/README.md) 的目录里。本机路径写成 `<instance>`（冒烟）或不出现。

## 发版候选

| 文件 | 内容 |
|---|---|
| `regressions.txt` | 三项完整回归的汇总（#339 在 `dadeb75` 上、#340 在 `f14eec2` 上、合并后的 `5e67477` 上）：每一轮的命令、起跑时落盘的负载读数、文件数与例数，以及随后在同一份导出、同一个候选包上的定向复验结果 |
| `build.txt` | 发版提交 `418268b` 两次独立导出：第一次上 `npm ci`、构建、`tsc`、`preset:check`、`client.js` 语法检查的退出码，第二次只做 `npm ci`、构建、打包（三项退出码都记了）；两个 tarball 的哈希（逐字节相同） |
| `lib-manifest.txt`、`regressed-lib-manifest-5e67477.txt`、`regressed-build-5e67477.txt` | 发版包 `lib/`（154 个文件）逐文件 SHA-256，与 `5e67477`（合并后那一轮回归的被测提交）那份构建的 `lib/` 清单；两份逐文件相同。`regressed-build-5e67477.txt` 是那份构建的构建记录（导出的提交、各步退出码、tarball 的摘要） |
| `tarball-compare.txt` | 发版包与 `5e67477` 的候选包逐文件比较：只差 `package.json` 的版本号与两份随包 README |
| `tarball-files.txt` | 163 个文件的清单 |
| `smoke.json` | 冒烟的摘要：三步安装的耗时与装上的版本、就绪各项的状态、计划表单走查的读数；会话编号缩成 8 位前缀 |

## 发布

| 文件 | 内容 |
|---|---|
| `merge.txt` | PR #341 的合并时间与合并提交；合并提交与发版提交在 `packages/24pa` 下没有差异 |
| `build-merge-commit.txt` | 合并提交 `0efbca2` 两次独立导出上的步骤退出码与两个 tarball 的哈希（逐字节相同） |
| `repack-check.txt` | 合并提交的 tarball 与发版候选逐字节相同，`lib/` 清单相同 |
| `tag.txt` | 推送标签 `v0.2.3-alpha.3.4` 的输出与远端标签指向的提交 |
| `npm-publish.log`、`npm-dist-tag.log` | 发布（`--tag dsh-0.2.3-alpha.3`）与把 `latest` 改指本版的输出 |
| `npm-dist-tags-before.txt`、`dist-tags-after.json` | 发布前后的全部 dist-tag |
| `publish-readback.txt` | 发布后从 npm 与 GitHub 的回读：元数据、下载的包、dist-tag、附件、标签、latest Release。脚本里比对标签的那一步把每个标签都记成改过（它没有解析发布前的文件，文件写的是「标签: 版本」，脚本按「标签=版本」读）。末尾一行（19:43:54）是事后追加的直接比对两份标签读数的结果；读 GitHub latest Release 的三行（`local tgz sha256` 起）是脚本 19:35:54 自己写进去的 |
| `github-release.log`、`github-release-notes.md` | 建 Release 的输出与说明正文 |

## 部署（`deployment/`，2026-12-02）

面板与账本的检查输出由产生它的脚本先遮蔽一遍（令牌换成 `[cut]`，账号类字段与标识换成 `[id]`）；入库前用 [mask-deployment-evidence.mjs](deployment/mask-deployment-evidence.mjs) 遮掉机器人编号、出口地址、主机名、授权链接里的参数与资源编号，并把会话编号缩成前缀。服务器路径保留，它们不含凭据。

| 文件 | 内容 |
|---|---|
| `facts-pre.txt` | 升级前（18:44:46）只读采集的事实：已装的版本、宿主版本、部署级备份检查里适配脚本要改写的几行、账本读数、盘上的会话数、磁盘 |
| `upload.txt`、`upload-r2.txt` | 两次上传到服务器：19:10 的候选（763645 字节）与候选重建后 19:24 的新包；第二次删掉了旧的隔离预检目录 |
| `preflight.log`、`pf-boot.jsonl`、`pf-boot.stderr`、`pf-add-*.log`、`preflight-first-candidate.txt` | 预检（19:24:07–19:24:14）：隔离 profile 里装 alpha.3 的官方连接器与本制品、试启动的就绪状态。`pf-boot.stderr` 去掉了 node 试图解析 `lark-cli` 时打出的二进制行（1 行），其余照原样。`preflight-first-candidate.txt` 是第一次预检（19:10:42–19:12:21，重建前的候选）留在服务器上的日志，事后（22:52）读回，文件头有一行说明；那次的试启动明细没有留存 |
| `before-checks.log`、`before-snapshot.json`、`before-connection-check.json`、`before-wecom-check.json` | 升级前（19:38:20–19:38:22）生产面板的读数 |
| `dry-adapt.txt` | 进窗口前（19:38:03）对着服务器上的真实文件空跑一次备份检查的适配脚本：四处替换各命中一次、产物语法检查通过 |
| `upgrade.log`、`out-upgrade.log` | 停机窗口：停、备份、安装、新插件演练、起各步的退出码与时刻。`drill-after.sh` 打印演练读数的那一行报了 `SyntaxError`，窗口日志里因此没有装后演练的读数 |
| `backup.log`、`out-backup.log`、`backup-preflight.json`、`backup-files.txt`、`ledger-before.json`、`profile-diff.txt` | 停机后的备份：文件级备份两份的摘要、回退锚点、账本读数；`profile-diff.txt` 是事后（22:21）把备份的四个 profile 文件逐个与当前文件比对的结果，以及 profile 目录里哪些文件在升级后更新过 |
| `adapt-backup-check.mjs`、`backup-check-adapted.mjs`、`backup-check-after.mjs`、`adapt.log`、`adapt-after.log`、`backup-manifest-versions.txt` | 适配部署级备份检查的脚本与它这次的两份产物：除备份目录、工作目录外，还把脚本里写死的 rc.5 版本元数据改成运行时从 profile 读的；两份联合备份清单里实际写下的版本（事后在服务器上读；文件里只有清单自己的 `createdAt`，没有记读取时刻） |
| `product-backup.json` | 升级前、旧插件（`0.2.3-alpha.3.3`）的联合备份与隔离恢复演练：`complete=false`，会话一步失败，在用 0、历史 62 |
| `install.log`、`add-24pa.log`、`installed-vs-tarball.txt` | 从 registry 安装本版的输出；`installed-vs-tarball.txt` 是事后（22:21）在服务器上把装上的包目录与上传的 tarball 逐文件比对的结果 |
| `drill-after.log`、`out-drill-after.log`、`drill-after.sh`、`product-backup-after.json`、`drill-after-reading.txt`、`drill-reports.txt` | 停机窗口里、启动前用刚装的新插件跑的联合备份与隔离恢复演练：`complete=true`，会话一步通过、62 条警告，在用 0、历史 62。`out-drill-after.log` 是这一步的完整输出，末尾是那行打印语句的报错；读数是事后从结果文件里读出来的（`drill-after-reading.txt` 取脚本打印到标准输出的精简结果，`drill-reports.txt` 取备份目录下的完整报告，含会话一步的信息）。`drill-after.sh` 是实际运行的那份，带那个多出来的花括号 |
| `verify.log`、`after-readiness.json`、`after-connection-check.json`、`after-wecom-check.json`、`ledger-after.json`、`journal-since-start.log` | 升级后（19:41:20–19:41:25）的读数；`journal-since-start.log` 是当时取的近 15 分钟日志（16 行：停服前 2 行、停服 4 行、从启动到带令牌的启动行 8 行、之后 2 行） |
| `journal-after-start.log`、`journal-after-start.txt` | 19:44:59 再读的日志（启动后 6 分钟）与行数统计 |
| `post-upgrade.log`、`installed-digests.txt` | 服务器从 registry 下载的包与上传的包比对、已装的版本与 `lib/` 两个文件的摘要、账本 schema |
| `panel-check.mjs`、`ledger-precheck.mjs`、`mask-deployment-evidence.mjs` | 产生这些输出的脚本（服务器上的路径） |

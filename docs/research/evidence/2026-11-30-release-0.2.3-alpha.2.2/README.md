# 0.2.3-alpha.2.2 发版证据

记录时间：2026-11-30。对应[发版记录](../../2026-11-30-release-0.2.3-alpha.2.2.md)。到 `npm-dist-tags-before.txt` 为止的文件来自本机的隔离环境：官方 `@deepseek-ai/dsh@0.2.3-alpha.2` CLI、Node 24.22.3、npm 11.19.1、pnpm 11.25.0，模型与平台均为替身，未触碰任何真实账号，未改动生产。本机的绝对路径改写为 `<scratch>`、`<home>`；宿主的启动地址带一次性令牌，不在这些文件里。`publish-*`、`npm-*`、`github-release-notes.md` 与 `deployment/` 下的文件来自发布与 8010 部署本身，是当时的原始输出；其中面板、账本与日志在入库前做过遮蔽，见各行说明。

| 文件 | 内容 |
|---|---|
| `run-environment.txt` | 各次运行共用的环境变量与被测包 |
| `full-regression-summary.txt` | main `e5b66e0` 干净导出上的全量：装依赖、构建、`preset:check`、语法检查的退出码，vitest 的逐文件结果与汇总 |
| `build.txt` | 发版提交 `5060442` 干净导出上的装依赖、构建、`tsc`、`preset:check` 退出码，工具版本，以及 `lib/` 等与 main 导出构建的比对结果 |
| `lib-manifests.txt` | main 导出与发版提交导出各自构建出的 `lib/` 逐文件 SHA-256，两份清单相同 |
| `repack-check.txt` | 同一提交两次独立导出各打一个 tarball，逐字节相同 |
| `tarball.txt` | 制品文件名、文件数、字节数、SHA-256、sha1、解包大小 |
| `tarball-files.txt` | 制品内的文件清单（`npm-pack.json` 里文件名的可读形式） |
| `tarball-diff-against-main.txt` | 制品解包后与 main 导出的 `packages/24pa` 目录的差异 |
| `npm-pack.json` | 第一次打包 `npm pack --json` 的输出（逐文件大小与哈希、整包的 shasum 与 integrity） |
| `smoke.json` | 全新 alpha.2 实例冒烟：三步安装、宿主就绪、微信快照、计划表单走查的结论 |
| `smoke-step3-plugin-add.log` | 冒烟第 3 步 `dsh plugin … add` 的输出 |
| `smoke-host-stderr.log` | 冒烟宿主的标准错误（本次为 0 字节） |
| `smoke-walkthrough/report.json`、`smoke-walkthrough/form-*.png` | 冒烟走查的读数与七个屏幕的截图 |
| `tarball-e2e.txt` | 以制品为被测包单跑的四个端到端文件的逐例结果；`weixin.e2e.mjs` 七次都在。`== … ==` 小标题、其后的括号说明和以「(cut)」结尾的截断是整理者的批注与处理，其余各行是 vitest 的原始输出 |
| `weixin-reruns-under-load.txt`、`weixin-reruns-quiet.txt`、`load-observations.txt` | 负载读数：第 2 次重跑开始前的一条（15:49），第 5–7 次运行前的各一条；第 1 次与第 3、4 次运行前没有读数。另有整理者在运行之间的两次观察记录 |
| `npm-dist-tags-before.txt` | 发布前 npm 上 dist-tag 的查询结果 |
| `publish-readback.txt` | 发布后的回读：本地哈希、npm 元数据可见的时间与 `dist.shasum`、发布后的 dist-tag、下载比对。17:15:21 的 npm 下载一行是脚本拼错地址的结果，17:15:56 起的三行是改正后的 |
| `npm-publish.log` | `npm publish` 的输出与退出码 |
| `npm-dist-tags-after.json` | 发布后 npm 上 dist-tag 的原始查询结果 |
| `github-release-notes.md` | GitHub Release 的说明正文 |
| `npm-dist-tag.log` | `npm dist-tag add … latest` 的输出 |
| `merge-commit-package-diff.txt` | 合并提交与发版提交在 `packages/24pa` 下没有差异（`git diff --stat` 无输出） |
| `merge-commit-build.txt`、`merge-commit-tarball.txt`、`merge-commit-repack-check.txt` | 从合并提交两次独立导出：构建的退出码与 `lib/` 比对、tarball 的大小与哈希、两个 tarball 逐字节相同。`merge-commit-build.txt` 首行写的 `release commit` 是构建脚本对「被构建的提交」的固定叫法，这里指的是合并提交 `9818032`，文件原样入库 |
| `release-readback.txt` | 23:47 从 GitHub 与 npm 读回的远端事实：PR #320 的合并提交、标签指向、Release 与附件、latest、dist-tag |
| `deployment/backup-files.txt` | 23:46 在服务器上取的：两份实例备份的大小与重新算出的摘要、备份目录清单、回滚锚点、升级前后的宿主版本与 profile 依赖、磁盘、服务状态 |
| `deployment/preflight.log`、`deployment/pf-boot.jsonl`、`deployment/host-npm-install.log` | 8010 部署前的隔离预检：预装新宿主、在独立 `DSH_HOME` 里装官方连接器与制品、短暂启动的就绪读数。`pf-boot.jsonl` 末行「managedClis」里 lark-cli 的 FAILED 是预检脚本用 node 去执行一个原生可执行文件造成的，不是 CLI 的问题；两个 CLI 的直接执行结果在发版记录「8010 部署」里 |
| `deployment/downtime.log`、`deployment/backup.log`、`deployment/backup-preflight.json`、`deployment/install.log` | 停机与启动时间、备份与恢复演练（`backup-preflight.json` 是联合备份前原生读取器的预检结果）、逐个安装的退出码 |
| `deployment/product-backup.json` | 产品自带联合备份的隔离恢复演练报告：会话一步失败，列出 46 个必要会话缺失；六步通过，三步标为 required。会话编号已缩成前 8 位 |
| `deployment/ledger-before.json`、`deployment/ledger-after.json` | 升级前后的账本：完整性、schema 版本、各表状态与行数 |
| `deployment/after-readiness.json`、`deployment/after-connection-check.json`、`deployment/after-wecom-check.json`、`deployment/journal-since-start.log`、`deployment/qwennote-bridge-two-starts.txt` | 升级后的就绪、飞书与企微连接检查、启动以来的日志，以及听记桥在上一次启动与这一次的同样几行日志。经脚本遮蔽再经 `mask-deployment-evidence.mjs`：不含令牌、账号标识、机器人编号、出口地址与主机名 |
| `deployment/add-*.log` | 七个 `dsh plugin … add` 的原始输出 |
| `deployment/preflight.sh`、`deployment/preflight-boot.mjs`、`deployment/install.sh`、`deployment/backup.sh`、`deployment/ledger-precheck.mjs`、`deployment/panel-check.mjs` | 预检、安装、备份与检查用的脚本。两个读写面板的脚本各有一处没遮蔽的出口：`panel-check.mjs` 的遮蔽有已知缺口（`aib…` 只在整串开头才匹配、出错分支不经过遮蔽、把 workspace 一词也遮成 `[id]`），`preflight-boot.mjs` 的失败分支会打印报错原文与标准错误的末段（本次没有触发）；所以入库的面板输出都另经 `mask-deployment-evidence.mjs` 与人工核对 |
| `deployment/mask-deployment-evidence.mjs` | 入库前遮掉生产标识的脚本：机器人编号、出口地址、主机名、授权链接里的 `client_id`／`code_challenge`／`state`、连接检查里的资源编号，会话编号缩成前缀 |
| `deployment/registry-tarball-check.txt` | 从 8010 服务器下载 registry 上的制品，大小与 SHA-256 |
| `deployment/managed-cli-check.txt` | 在 8010 服务器上直接执行官方连接器放进生产 profile 的两个 CLI（文件类型与版本），以及升级前自管的两个副本的版本 |

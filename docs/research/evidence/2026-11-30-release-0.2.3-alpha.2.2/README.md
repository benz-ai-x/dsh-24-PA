# 0.2.3-alpha.2.2 发版证据

记录时间：2026-11-30。对应[发版记录](../../2026-11-30-release-0.2.3-alpha.2.2.md)。全部在本机隔离环境执行：官方 `@deepseek-ai/dsh@0.2.3-alpha.2` CLI、Node 24.22.3、npm 11.19.1、pnpm 11.25.0，模型与平台均为替身，未触碰任何真实账号，未改动生产。本机的绝对路径改写为 `<scratch>`、`<home>`；宿主的启动地址带一次性令牌，不在这些文件里。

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

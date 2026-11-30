# 证据：dsh 0.2.3-alpha.3 适配（插件 0.2.3-alpha.3.1）

2026-12-01，对应 [适配核验记录](../../dsh-0.2.3-alpha.3-适配核验.md)。被审查提交 `e47f3ab`；候选包 `benz-ai-x-dsh-24pa-0.2.3-alpha.3.1.tgz`（SHA-256 `51ca0a98d450263488dba24c1b32e8920c9eaf0fcf358dfe9ceab20c942d7234`）是每一次端到端启动的被测包。本机路径写成 `<home>`、`<tmp>`、`…`。

| 文件 | 内容 |
|---|---|
| `run-environment.txt` | 被测宿主、Node、各环境变量与它们为什么这样设（含镜像与共享 pnpm 存储的说明） |
| `build.txt` | 干净导出上的 `npm ci`、`npm run build`、`tsc`、`preset:check`、`client.js` 语法检查的退出码，与 tarball 的哈希 |
| `tarball.txt`、`tarball-files.txt` | 候选包的大小、SHA-256、SHA-1 与 163 个文件的清单 |
| `tarball-diff-against-prev.txt` | 候选包与 `0.2.3-alpha.2.2` 包逐文件比较：只有 12 个文件不同，其余逐字节相同 |
| `lib-manifest.txt` | 通过全量的那次构建的 `lib/`（154 个文件）与候选包 `lib/` 逐文件 SHA-256：相同 |
| `full-regression-summary.txt` | `e47f3ab` 的全量回归：包装脚本的输出、逐文件结果、vitest 汇总 |
| `worker-run-reruns.txt` | 全量里唯一失败的那一例（#298 的偶发用例）在全量里的断言输出，与之后单独重跑三次的结果 |
| `full-first-run-summary.txt` | 首轮全量（`228eee6`）：7 例失败的逐例结果 |
| `unit-first-run.txt` | 首轮单测（`5fe70c5`）：8 例失败的逐例结果，与修复后四个文件的重跑 |
| `single-file-reruns.txt` | 记录里引用的单文件运行：冷存储时五个文件在启动处失败、预热后的 f06；微信夹具改日期前后；跨版本夹具配错旧包前后；8010 实际组合的 host-upgrade |
| `run-control-before-after.txt` | `manticore-run-control.e2e.mjs` 修复前（3 例失败）、第一次修复后（2 例）、第二次修复后（19/19）与相关单测 |
| `tool-list.txt`、`tool-list.json` | 两基线下本地会话首个模型请求的工具清单：各 34 个，逐项相同 |
| `reverse-verification.txt` | 把两处探针改回 `schemas?.()` 的包在 alpha.3 上 2/4 失败，候选 4/4 |
| `upstream-preset-diff.txt` | 上游标准预设 alpha.2→alpha.3 的 diff，与24私助 `cordis.patch.yml` 的对应变化 |
| `smoke.json`、`smoke-step3-plugin-add.log`、`smoke-host-stderr.log` | 全新实例按初始化指南阶段 3 的三步用官方 alpha.3 CLI 装候选包，宿主以演示模式启动后的就绪状态 |
| `smoke-walkthrough/report.json`、`smoke-walkthrough/*.png` | 无头 Chrome 走查计划表单（六个视口主题组合、键盘走查）的报告与截图 |

## 全量回归里唯一的失败

`tests/unit/worker-run.test.mjs` 的「最终通知更新原调用；明确未执行的取消不冒充未知」一例失败（`worker-run-reruns.txt`）。这是 #298 记录的偶发用例：同一毫秒内写入的两条调用记录次序随机，用例按插入次序断言 `calls[1]`，根因已在 #298 定位，与宿主版本无关；本次首轮单测（`5fe70c5`）里也失败过一次。全量结束后单独重跑该文件三次，各 38/38 通过。

## 负载

全量起跑前 1 分钟负载 3.20、Spotlight 工作进程 0 个（见 `full-regression-summary.txt` 首行）。起跑后没有再记负载读数。

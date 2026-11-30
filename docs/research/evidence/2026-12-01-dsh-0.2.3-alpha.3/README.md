# 证据：dsh 0.2.3-alpha.3 适配（插件 0.2.3-alpha.3.1）

2026-12-01，对应 [适配核验记录](../../dsh-0.2.3-alpha.3-适配核验.md)。跑过最终一轮全量的提交是 `b73331c`，两轮全量用的是它构建的包（SHA-256 `51ca0a98…`，`tarball-b73331c.txt`）；之后的提交只补了随包 README 与指南里的说明（`1c0abcc`、`0c77cf5`）、改了一个单测名（`f783b44`）和 `docs/research/`。候选包 `benz-ai-x-dsh-24pa-0.2.3-alpha.3.1.tgz`（`f783b44` 构建，SHA-256 `2d6315405b72d56734892eb7f5909c0eed5817fb3b405d425f3b0206ff3b8287`）与它只差随包的两份 README（`tarball-diff-against-b73331c.txt`），`lib/` 逐文件相同；冒烟与 8010 实际组合的 `host-upgrade` 用的是候选包。本机路径写成 `<home>`、`<tmp>`、`…`。

| 文件 | 内容 |
|---|---|
| `run-environment.txt` | 被测宿主、Node、各环境变量与它们为什么这样设（含镜像与共享 pnpm 存储的说明） |
| `build.txt`、`build-b73331c.txt` | `f783b44`（候选）与 `b73331c` 各自的干净导出上 `npm ci`、`npm run build`、`tsc`、`preset:check`、`client.js` 语法检查的退出码，与 tarball 的哈希 |
| `tarball.txt`、`tarball-files.txt`、`tarball-b73331c.txt`、`tarball-diff-against-b73331c.txt` | 候选包的大小、SHA-256、SHA-1 与 163 个文件的清单；全量所用包的同样信息；两个包只差随包的两份 README |
| `tarball-diff-against-prev.txt` | 候选包与 `0.2.3-alpha.2.2` 包逐文件比较：只有 12 个文件不同，其余逐字节相同 |
| `lib-manifest.txt` | 通过全量的那次构建的 `lib/`（154 个文件）与候选包 `lib/` 逐文件 SHA-256：相同 |
| `host-upgrade-alpha2-pair.txt` | 最终候选包上的跨版本恢复：alpha.2 宿主＋`0.2.3-alpha.2.2` 产生数据，alpha.3 恢复（8010 这次的实际组合） |
| `run-control-unit-final.txt` | 单测名改成「放回」后，`run-control.test.mjs` 在最终候选包上单独重跑 |
| `full-regression-summary.txt` | `b73331c`（跑过最终一轮全量的提交）的全量回归：包装脚本的输出、逐文件结果、vitest 汇总 |
| `full-regression-e47f3ab.txt` | 同一份包内容在前一个提交 `e47f3ab` 上的全量（`e47f3ab` 之后被整理成 PR 的六个提交，`packages/24pa` 逐文件相同） |
| `weixin-reruns.txt` | `b73331c` 全量里唯一失败的那一例在全量里的断言输出，与之后单独重跑两次的结果 |
| `worker-run-reruns.txt` | `e47f3ab` 全量里唯一失败的那一例（#298 的偶发用例）在全量里的断言输出，与之后单独重跑三次的结果 |
| `full-first-run-summary.txt` | 首轮全量（`228eee6`）：7 例失败的逐例结果 |
| `unit-first-run.txt` | 首轮单测（`5fe70c5`）：8 例失败的逐例结果，与修复后四个文件的重跑 |
| `run-control-before-after.txt` | `manticore-run-control.e2e.mjs` 修复前（3 例失败）、第一次修复后（2 例）、第二次修复后（19/19）与相关单测 |
| `tool-list.txt`、`tool-list.json` | 两基线下本地会话首个模型请求的工具清单：各 34 个，逐项相同 |
| `reverse-verification.txt` | 把两处探针改回 `schemas?.()` 的包在 alpha.3 上 2/4 失败，候选 4/4 |
| `upstream-preset-diff.txt` | 上游标准预设 alpha.2→alpha.3 的 diff，与24私助 `cordis.patch.yml` 的对应变化 |
| `single-file-reruns.txt` | 记录里引用的单文件运行：冷存储时五个文件在启动处失败、预热后的 f06；微信夹具改日期前后；跨版本夹具配错旧包前后；8010 实际组合的 host-upgrade |
| `smoke.json`、`smoke-step3-plugin-add.log`、`smoke-host-stderr.log` | 全新实例按初始化指南阶段 3 的三步用官方 alpha.3 CLI 装候选包，宿主以演示模式启动后的就绪状态 |
| `smoke-walkthrough/report.json`、`smoke-walkthrough/*.png` | 无头 Chrome 走查计划表单（六个视口主题组合、键盘走查）的报告与截图 |

## 两轮全量里各有一条偶发失败

同一份包内容跑了两轮全量，每轮各有一条失败，两条互不相同，都与宿主版本无关，单独重跑都通过。

- **`b73331c`（最终一轮全量）**：`tests/e2e/weixin.e2e.mjs` 的「WX-02/09/11 换绑退休隔离，空微信会话也纳入联合备份与隔离恢复」。联合备份本身已成功（`create` 的记录是 `succeeded`），等 `backup_verify` 的恢复演回执时超出了用例 40 秒的等待（`weixin-reruns.txt`）。随后单独重跑该文件两次，各 14/14。
- **`e47f3ab`（第二轮全量）**：`tests/unit/worker-run.test.mjs` 的「最终通知更新原调用；明确未执行的取消不冒充未知」。这是 #298 记录的偶发用例：同一毫秒内写入的两条调用记录次序随机，用例按插入次序断言 `calls[1]`（`worker-run-reruns.txt`）。随后单独重跑该文件三次，各 38/38。

## 负载

两轮全量起跑时各记了一次负载与 Spotlight 工作进程数，见各自汇总文件的首行；起跑前与起跑后都没有再记。

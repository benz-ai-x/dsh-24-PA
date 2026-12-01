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

## 发布与部署

合并后的复包核对、标签、npm、GitHub Release 与回读，以及 8010 部署的输出，在完成后随回写补到这里。

# 证据：0.2.3-alpha.3.2 发版与 8010 部署

2026-12-01，对应 [发版记录](../../2026-12-01-release-0.2.3-alpha.3.2.md)。修复本身的验证证据在 [2026-12-01-own-session-preset/](../2026-12-01-own-session-preset/README.md)。本机路径写成 `<home>`、`<tmp>`。

## 发布

| 文件 | 内容 |
|---|---|
| `build.txt` | 发版提交 `76b34d5` 两次独立导出上 `npm ci`、构建、`tsc`、`preset:check` 的退出码与两个 tarball 的哈希（逐字节相同） |
| `lib-manifest.txt` | 发版包 `lib/`（154 个文件）逐文件 SHA-256，与 PR #327 的候选相同 |
| `tarball.txt` | 发版包与 #327 候选包逐文件比较：只差 `package.json` 的版本号与两份随包 README 的发布段落、安装命令、版本表 |
| `tarball-files.txt` | 163 个文件的清单 |

合并后从合并提交复包核对、npm 与 GitHub 的回读，以及 8010 部署的输出，发布后另行补入（见发版记录「发布与回读」「8010 部署」）。

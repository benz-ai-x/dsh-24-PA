# 证据：自有会话被网页点名后的预设（#297 修复）

2026-12-01，对应 [修复核验](../../2026-12-01-own-session-preset.md)。被审查提交 `aa2a908`（`bb8288e` 加审查第 1 轮的清偿）；候选包 SHA-256 `94421bcc0265612e63a02db181e0eeb4319520c9297758ed2dc4a081f041a42c`（版本号未动，不是发布制品）。本机路径写成 `<home>`、`<tmp>`。

| 文件 | 内容 |
|---|---|
| `build.txt` | 干净导出上 `npm ci`、`npm run build`、`tsc`、`preset:check` 的退出码与 tarball 哈希 |
| `tarball.txt` | 候选包与已发布 `0.2.3-alpha.3.1` 的包逐文件比较：只差 `lib/runtime.js`；两个候选的哈希 |
| `before.txt` | 新端到端在已发布包（修前）上的结果：一例通过（空白被点名后自愈）、两例失败 |
| `after.txt` | 同一文件修后的结果：三例通过 |
| `unit.txt` | 新单测（7 例）与改过替身的五个既有单测文件；`workspace-activation` 两次失败与修好替身后通过的记录；`transport-activation` 那条「半路按住」用例的更正 |
| `full-regression.txt` | 最终提交 `aa2a908` 的全量回归：包装脚本输出、逐文件结果、vitest 汇总 |
| `full-regression-bb8288e.txt` | 审查第 1 轮之前（`bb8288e`）的全量回归 |
| `first-full-run.txt` | 第一轮全量（`f2d2f0c`，包内容相同）的汇总、失败文件与失败原因 |
| `reruns-after-first-run.txt` | 第一轮里因插件安装超时失败的四个端到端文件单独重跑的结果 |
| `sessions-on-8010.txt` | 8010 会话存储的只读核对（13:39）：24 个目录、5 个 `session-<uuid>` 的大小与时间，编号只留前缀 |

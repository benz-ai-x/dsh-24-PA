`@benz-ai-x/dsh-24pa@0.2.3-alpha.3.1`（dsh `0.2.3-alpha.3` 线）

把24私助适配到 dsh `0.2.3-alpha.3`。24私助的功能没有变化；本版只能在 `0.2.3-alpha.3` 的宿主上装载。

- **宿主工具面**：上游删除了 `schemas()`，改走 `ctx.tools.getAll()`；不适配时宿主工具面会读成空表、`extraLocalTools` 里的工具被当成「没挂上」。
- **业务会话的工具门禁**：上游删除了 `setExecutor()`，改为包一层原生根注册表。
- **Skill 运行的停止**：新宿主把被取消回合已认领的输入放回队列而不是丢弃；停止一个运行时，24私助现在把自己提交的、从未被采用的输入撤出队列，运行才会落到「已停止」，被取消的输入也不会在下次唤醒时再跑一遍。这是本版唯一的行为变化。
- **`apply_patch` 与 `document_*`**：随上游预设注册，但不进入本地会话的工具清单（与 `cordis_inspect` 同一处置）；两基线下本地会话的工具清单逐项相同（34 个）。

安装：`dsh plugin --profile <name> add @benz-ai-x/dsh-24pa@0.2.3-alpha.3.1 --registry=https://registry.npmjs.org`

**从 `0.2.3-alpha.2.x` 升级**：先把宿主升到 `0.2.3-alpha.3`，官方飞书、企业微信连接器与 mcp-client、两个 subagent、研图等配套插件一并升到 `0.2.3-alpha.3`，再装本版。会话不迁移（新宿主的会话持久化默认仍是 JSONL；`session-persistence-sqlite` 要显式选择，选了之后不可逆）。宿主升到 `0.2.3-alpha.3` 后装不回 `0.2.3-alpha.2.2`，要退就得连同宿主一起退到旧的宿主目录与旧的启动脚本，回退没有做过用例。验证记录与未验证事项见[适配核验记录](https://github.com/benz-ai-x/dsh-24-PA/blob/v0.2.3-alpha.3.1/docs/research/dsh-0.2.3-alpha.3-适配核验.md)。

制品：`benz-ai-x-dsh-24pa-0.2.3-alpha.3.1.tgz`（163 个文件）

SHA-256：`2d6315405b72d56734892eb7f5909c0eed5817fb3b405d425f3b0206ff3b8287`

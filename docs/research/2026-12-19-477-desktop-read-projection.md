# #477 桌面概览与交办列表读投影基线

固定基线：`3350b525d70e5b4b4fdacdb9c459ce8f3d1b287c`（PR #480 合并后的 `main`）。目标来自 Issue #477：由现有读取服务拥有桌面概览和交办列表的授权查询、投影与返回形状，保持原 RPC 和深链协议。

## 当前直取点

| 面板路径 | 当前实现 | 问题 |
| --- | --- | --- |
| `snapshot` | `panel.ts` 直接读取 `runtime.repos.workItems.list(undefined, 50)` 与 `outbox.recent(20)`，再调用 `RunHistory.projectPanel` | 面板拼装原交办和 Outbox，授权查询与返回形状分散。 |
| `action work.list` | `panel.ts` 直接读取 `runtime.repos.workItems.list(undefined, 100)`，再调用 `projectPanel` | 同上，且未复用首页的整组读取接口。 |

`RunHistory` 已有工作区绑定校验、可见范围读取、`projectWorkspaceWork` 投影、历史列表、详情和导出。`SourcePanelReads` 继续拥有首页日程、待办、计划等被动读取，主动刷新与平台核验仍由执行入口负责。

## 目标接口

- `RunHistory.overview(input)`：读取当前工作区及原会话基础快照，按原限制获取交办和 Outbox，经既有可见范围投影后返回完整桌面概览，包括 `work`、`outbox` 与 `configMeta`。
- `RunHistory.workList(input)`：按原限制读取交办并经同一投影返回 `{ items }`。
- Runtime 向 `RunHistory` 提供不含仓储直取的基础快照回调：当前工作区、桌面会话与微信快照。读取服务负责组装最终形状。
- 面板将 `snapshot` 和 `work.list` 直接分派到上述方法，不再读取 `runtime.repos`。`inspectWorkspace`、DSH 管理入口鉴权和既有操作入口保留。
- 未绑定工作区时维持空概览与空列表；提供绑定值时必须是当前绑定，切换或旧绑定拒绝。普通读取不触发平台探测或新增业务写入。

## 兼容与权限边界

- 保留原 50 条概览交办、20 条概览 Outbox、100 条交办列表限制及 `projectWorkspaceWork` 的脱敏和撤权投影。
- 保留快照、列表、详情、历史、控制重放、导出和既有深链协议，其他 55 个端点与 42 个动作不改目标。
- 原会话要求、微信改绑、来源失效、旧记录和缺失字段沿用 `workVisibility` 与历史读取服务。
- 分页、总数与导出继续使用仓储在允许范围内的过滤和一致读，不把未授权原文、收件人或诊断带回面板。

## 验收映射

| #477 验收 | 验证方式 |
| --- | --- |
| 概览与列表由读取服务整组提供 | `RunHistory` 定向测试、`panel-inventory` 实际 RPC 分发；面板不再出现 `runtime.repos` 直取。 |
| 快照、列表、详情、历史、重放、导出与权限 | `run-history`、`home-panel`、`panel-rpc`、`weixin` 等相关单测和真实宿主场景。 |
| 工作区切换、改绑、来源失效、原会话与缺失字段 | 既有可见范围和恢复场景，补充旧绑定拒绝与未绑定空结果。 |
| 普通读取零主动探测、零新增业务写入 | 读取接口调用核对、桌面相关 e2e。 |
| 桌面 T20 与深链 | `desktop-walkthrough-ui.mjs` 全量：中英文 22 页、三档电脑尺寸、明暗主题、键盘焦点和既有深链。空／加载／错误与切区迟到响应由 `home-panel` 定向场景核对；非空受限快照与交办列表由真实 Loader 场景核对。 |
| 完整回归与双轴审查 | 完整 SQLite 单测和全量回归，固定基线及最终头进行 Standards／Spec 审查。 |

外部模型与平台使用受控替身，真实平台效果单独列证据边界。

## 实现与初步验证

- `RunHistory.overview` 组装基础快照、原交办、Outbox 和 `configMeta`；`RunHistory.workList` 复用同一授权投影返回 `{ items }`。未绑定返回空结果，旧绑定拒绝。
- Runtime 只提供当前工作区、桌面会话与微信基础快照；面板 `snapshot`、`work.list` 及工作区操作后的快照统一分派到读取服务，不再读取 `runtime.repos`。
- `TaskReads` 已声明新接口，`panel-inventory` 的实际 RPC 目标已更新，其他 55 个端点与 42 个动作保持原协议。
- 严格 TypeScript 构建通过。定向十文件共 303 项通过、19 项按条件跳过；`panel-rpc` 注册惰性分派及两个端点清单文件复验通过。
- Runtime 直接仓内依赖维持 101；全部 281 个生产 JavaScript 模块静态循环为 0。
- 生产 TypeScript 与 client.js 总行数 64,323 → 64,326，净增 3 行，仅作观察。

## 审查发现与补充验证

- `overview` 与 `workList` 在 `context` 为空时也核对请求绑定；只有未提供绑定值的空状态才返回空结果，旧绑定明确拒绝。
- closed 快照统一由 `RunHistory.overview` 返回；工作区操作后的概览读取共用一个函数，保留 `inspectWorkspace` 执行租约，并移除面板不再使用的类型能力。
- `run-history`、`panel-rpc`、`panel-inventory`、`home-panel`、`accepted-plan-history` 五文件共 174 项通过、19 项按条件跳过，覆盖空／加载／错误、切区迟到响应、重放、导出和旧绑定拒绝。
- T20 证明范围限定为 44 页、288 张视口截图及键盘焦点；异常与非空受限投影使用上述定向单测和真实 Loader 证据，不再归因于该脚本本身。
- `superagent-plan-evidence.e2e.mjs` 两项通过：真实 Loader 对照非空 `snapshot` 与 `work.list` 的受限投影，撤权后拒绝读取，历史重放不重复，未授权原文与收件信息不返回。

## 最终回归与双轴复审

- 最终全量命令：`npm run test:sqlite -- --fileParallelism --minWorkers=1 --maxWorkers=2 --testTimeout=900000`。295 个文件通过、4 个按条件跳过；4,855 项通过、595 项按条件跳过，总耗时 1,525.12 秒。`f13` 以 3.45 秒通过，S61 以 37.17 秒通过。
- 最终 T20 报告头为 `e345a330feb59a50cabe93b74f4215dd17f4706c`，中英文各 22 页、288 张视口截图，键盘焦点和既有深链通过；报告及截图位于 `docs/research/evidence/2026-12-19-477-desktop/`。
- Standards 与 Spec 复审均通过，无生产缺陷、范围扩张或剩余验收缺口；结论回写 PR #481。

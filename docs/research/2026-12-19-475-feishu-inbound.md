# #475 飞书入站职责迁移基线

固定基线：`113616081b00495d637f1777ad5935696aca5da9`（PR #478 合并后的 `main`）。目标来自 Issue #475：把飞书入站职责从 `PaRuntime` 收口到同一个飞书入口，沿用现有飞书、路由、授权和回执契约，不扩大试点、渠道或平台权限。

## 迁移前实际调用方

| 入口 | 当前调用 | 职责 |
| --- | --- | --- |
| `FeishuTransport.start` | `PaRuntime.handleInbound(event)` | 校验事件、应用、企业、本人和绑定，先写收件账本再确认，必要时更新绑定并触发分派。 |
| `InboxLifecycle.process` | `PaRuntime.processInbox(row)` | 微信交给 `WeixinEntry`；飞书执行身份复核，再按审核卡、图片、引用、帮助或普通消息分发。 |
| 重启恢复 `recoverInterrupted` | `PaRuntime.turnTookWork(row, db, repos)` | 根据触发事件、分派决定、原会话和工作项判断中断前是否已接纳工作，避免重复交办。 |
| 路由试点 | `RoutingEntry`、`attachReply` | 登记原消息，接续既有交办或交给 Lead 重新评估；授权和原会话仍由现有授权服务复核。 |
| 旧入口 | `submitToSession`、`followUpWorkItem`、手写管线 | 保持原请求编号、原会话、笔记关联和固定投递目标。 |

飞书 SDK 原始事件到 `InboundEvent` 的映射已经位于 `feishu.ts`，属于平台传输适配。本次迁移的是 `runtime.ts` 中接纳后的飞书业务入口，不另写一套事件映射或接续规则。

## 目标职责对照

- 新增 `FeishuEntry`：拥有事件接纳与身份复核、飞书收件分发、原生引用与投递原关联，以及飞书专用的历史恢复判断。
- `FeishuEntry.handleInbound` 对应原 `handleInbound`；`FeishuEntry.receive` 对应原飞书侧 `processInbox`。
- `PaRuntime` 只装配入口，并提供宿主会话提交、执行租约、工作区生命周期、授权和共享分派回调。传输回调与 `InboxLifecycle` 直接调用入口，不保留飞书业务转发实现。
- `WeixinEntry` 继续独立处理微信。共享的引用接续仍经既有 `RoutingEntry`、授权服务和原业务回调，不复制规则。
- 手写资料、审核版本和交办业务继续由 `HandwritingPipeline`、工作项与授权模块负责。

## 兼容边界

- 保留 `InboundEvent` 字段、收件载荷、`dedupScope`、拒绝事件编号和原有 SQLite 事务边界。
- 保留 `feishu:<eventId>`、`followup:<eventId>`、`status:<eventId>`、`route-*` 等请求或去重键，以及原 Outbox 关联。
- 保留绑定首次建立、Profile 刷新限制、试点 Profile 记录和历史旧账复核条件。
- 保留卡片按原请求与审核版本办理、图片追加原笔记、未知引用不升级为新鲜交办、普通消息进入原接入会话的行为。
- 保留执行租约、异步准备、切工作区暂停与冷启动恢复；重投不重复接纳，结果未知时不自动重发。
- 不修改数据库 schema、授权指纹、平台权限或现有 ADR 契约。

## 验收映射

| #475 验收 | 验证方式 |
| --- | --- |
| 首条、引用、审核卡、图片、旧账统一入口 | 入口单测与现有飞书、路由、手写回归；核对迁移后真实调用方。 |
| 错应用、错企业、非本人、过期、撤权拒绝 | SQLite 单元场景与真实 DSH Loader／Session 定向宿主；拒绝路径不调用外部写入。 |
| 重投、回执中断、冷重启不重接纳、不重发 | 原事件重复注入、宿主接纳断点、冷重开和原操作恢复用例。 |
| 无引用、未知引用、旧入口、既有试点 | 飞书路由、日程／待办原生引用和旧入口兼容套件。 |
| 卡片原请求与版本、原会话与投递目标 | 手写审核用例，核对请求编号、审核版本、Outbox 关联和原接入会话。 |
| 异步准备、切区、执行租约 | 现有传输激活、工作区切换、路由恢复用例。 |
| 六层、权限、历史兼容与双轴审查 | 固定基线和最终头复核依赖方向、静态循环、权限边界；外部受控样本与真实平台证据分列。 |

计划先跑入口及相关定向测试，再执行严格 TypeScript 构建、完整 SQLite 单测和 SQLite 全量回归。真实 DSH 使用 `0.3.0-rc.1`，外部模型与平台使用受控替身；真实平台效果不由这些替身体系证明。

## 实现后的真实调用方与架构复测

- `prepareTransport` 的传输回调直接调用 `runtime.feishuEntry.handleInbound`；`InboxLifecycle` 在原有工作区执行租约内按来源分发，飞书调用 `FeishuEntry.receive`，微信仍调用 `WeixinEntry.receive`。
- `recoverInterrupted` 通过 `FeishuEntry.turnTookWork` 判断飞书历史输入是否已接纳工作。`PaRuntime` 不再具有 `handleInbound`、`processInbox`、`feishuRejection`、`feishuOwnerMessage` 或 `turnTookWork` 的飞书业务实现。
- 新增接线契约测试确认传输与收件调用同一个 `FeishuEntry` 实例；既有 `feishu-setup-panel` 的身份、绑定、首条、卡片和图片场景改为直接调用该入口。

按编译后的生产 JavaScript 静态 import/export 去重，排除类型导入：

| 指标 | 固定基线 | 迁移后 | 说明 |
| --- | ---: | ---: | --- |
| Runtime 物理行 | 4,098 | 3,878 | 飞书业务实现迁出。 |
| FeishuEntry 物理行 | — | 286 | 入口与恢复职责。 |
| 生产 TypeScript 与 client.js 总行 | 64,172 | 64,238 | 仅作观察，净增 66 行。 |
| Runtime 直接仓内依赖 | 100（#474 审查记录） | 101 | 新增的一条是 Runtime 装配 FeishuEntry。 |
| 六层之间静态依赖 | 326（#474 审查记录） | 327 | 按既有分类与排除共同装配口径，新增交互入口到基础设施 `util` 的一条边。 |
| 静态循环 | 0 | 0 | 对全部 281 个生产 JavaScript 模块检查。 |

飞书入口的生产值依赖只有 `feishu-setup` 与 `util`：前者属于同一交互入口层，后者为基础设施方向。其余仓储、宿主、业务与分派接口均为类型依赖或 Runtime 装配回调，没有由基础设施反向依赖入口。

## 迁移回归记录

- `npm run build -- --noUnusedLocals --noUnusedParameters`：通过。
- 首轮定向：`feishu-setup-panel`、`routing-followup`、`routing-legacy`、`handwriting`、`transport-activation` 五文件 99 项通过。
- 新增接线契约后复跑 `transport-activation`：15 项通过；定向合计六文件 100 项通过。
- `npm run preset:check`、`node --check client.js`、`node ../../scripts/check-readmes.mjs`、`node scripts/secrets/scan.mjs --paths .`：通过；预设与 DSH `0.3.0-rc.1` 同步，四份 README 的 14 组版本核对通过，敏感信息扫描无发现。
- `git diff --check`：通过。
- 真实 DSH RC1 定向宿主：`feishu-workspace-routing`、`feishu-calendar-reference`、`feishu-todo-reference`、`superagent-routing`、`superagent-authorization-recovery`、`superagent-launch-recovery`、`f06`、`f07`、`feishu-setup` 九文件共 80 项通过、零跳过。使用真实 Loader、Session 与隔离 SQLite，外部模型和平台为受控替身。覆盖原引用、原对象改期、原审核版本、重投、撤权、旧交办、回执中断、冷恢复和旧入口切换。

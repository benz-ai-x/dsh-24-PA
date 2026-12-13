# 24PA 架构重构设计：Skill × MCP × Trigger

> 本文保留整体设计目标。交办核心已在隔离工作区实施，当前行为、测试和限制见[规格 2.26 第 23 节](../24PA-v1-SPEC.md#23-交办核心与重启恢复226)。阶段范围见第 14 节。
>
> 设计于 2026-12-07，2026-12-12 更新第一阶段实施范围及恢复规则。2026-12-13 按规格 2.34 校准定时任务与旧简报的入口。
>
> 范围包括24私助单插件内的分层、任务分派、Skill 执行、MCP 能力授权、时间／事件触发和持久恢复。下文的现状盘点与源码行号保留设计时的基线，术语与规格同步见第 17 节。

## 1. 背景与目标

24PA 已有 Skill 包与版本、定时任务、WorkItem、SkillRun／WorkerRun、原生 Session、业务账本、Outbox 和飞书／微信入口。下一阶段不应继续把能力分别堆入对话、计划和各类 Worker，而应形成一套统一模型：

- **Trigger 决定何时、因什么启动。**
- **Skill 决定做什么、需要什么输入、怎样算完成。**
- **MCP、`pa24_*` 与 dsh 原生工具决定如何执行。**
- **Mandate 决定为什么允许执行以及允许到什么程度。**
- **WorkItem 与 Run 记录实际分派、执行、等待、恢复和结果。**

约束这套模型的是人的注意力，不是模型能力。主人同时跟进的交办有限，不应该为了推进多件事而在会话之间切换、各自记住上下文；会话是系统的实现细节，主人面对的是同一个助理和同一份交办。

本设计优先解决对话消息事件，同时让时间触发、手工运行和未来业务事件复用同一套分派与执行原则。

### 1.1 目标

1. 合理分层，消除「消息直接委派」「计划单独调度」「本地 MCP 单独放行」三套平行逻辑。
2. 参考 `dsh-superagent-prototype` 的任务分派机制，把事件准入、分派决定、交办授权和执行派工分开。
3. 复用 24PA 现有对象和可靠性能力，不复制另一套 Ticket、Executor 或持久化系统。
4. 让时间、对话消息、手工和未来事件都能进入同一执行模型，但保留各自合理的授权路径。
5. 将 MCP 从本地会话的固定白名单，逐步演进为按 WorkItem／Run 精确授权的能力。
6. 全程保留权限收紧、幂等、重启恢复、未知结果核对、人工审核和结果回执。
7. 对主人可感知的改进，本轮推进其中三项；第四项「主动」（系统观察环境、自行发起工作）推迟，见 1.2。
   - **连续**：一件交办从发起、补充、等待到接续始终是同一件，结果回到发起入口，进展在电脑端可查。
   - **高效**：新工作并行推进；主人对既有交办的补充不被新派工挤掉。
   - **持久**：分派证据落库，重启后从已提交的决定恢复，不重复建单、不重复执行。

### 1.2 非目标

本设计不做以下事情：

- 不拆微服务，不新建 Agent runtime、MCP client、cron 算法或通用工作流引擎。
- 不整仓复制 `dsh-superagent-prototype`，不引入其 GitHub PR、Shell 或目录准备策略。
- 不把整个飞书／微信私聊广播给所有 WorkItem。
- 不把每个 Trigger 都交给模型重新评估；时间和预配置规则应走确定性路径。
- 不用裸 MCP 调用替换账本化 `pa24_*` 业务工具。
- 不默认开放群聊、机器人候选、推断工作、通用外部事件订阅或 MCP 写入。
- 不做主动推断与投机执行：系统不观察环境自行发起工作，也不在主人提出之前提前行动。
- 不做全双工异步循环：沿用宿主现有的排队输入、后台作业与 `pa24_run` 等待机制。
- 不做计算、状态与执行环境分离：24私助 继续以单宿主、单插件形态运行。
- 不做模型判断型的 Watchdog 与 Router 分片：运行预算、健康检查与人工核对继续承担监督职责，路由就是现有的入口会话。
- 不要求旧计划、旧 WorkItem 或旧会话先迁移才能继续使用。

## 2. 参考架构研究与采用结论

### 2.1 参考基线

本设计参考 [`deepseek-ai/dsh-superagent-prototype@8c32a9d`](https://github.com/deepseek-ai/dsh-superagent-prototype/tree/8c32a9dc5d72c033816c6a8110b37f40cf94fba4)。该仓库自我声明为研究原型，不是官方成品；本文只借鉴其领域和分派原则。

设计思路来自配套文章《Super-agent 设计探索：迈向更自主的 Agent 系统》（英文题 Exploring Super-agent Design: Towards a More Autonomous Agent System，DeepSeek Harness 团队，2026-10-31 发布于微信公众号）。文章把 Super-agent 拆成五个模块：双层架构、事件驱动、面向人的交互、计算／状态／环境分离、Watchdog；方法是「并没有提出全新的理论，而是将计算机系统中经典的工程思想应用到了 Agent 系统的构建中」。文章只给方向，具体机制以原型实现为准，两者并不完全相同。可读版本：[中文全文转载](http://www.uml.org.cn/ai/202611023.asp?artid=27640)、[英文译本](https://offloop.org/learn/exploring-deepseek-super-agent-design)。

阅读材料：

- [000：少打扰原则](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/docs/000-philosophy.md)
- [001：领域模型](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/docs/001-domain.md)
- [002：准入、Mandate、续办与 handback](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/docs/002-authorization.md)
- [003：Assignment、Executor、并发与恢复](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/docs/003-execution.md)
- [004：提示词](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/docs/004-prompts.md)
- [005：面板](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/docs/005-panel.md)
- [007：Engine、Ports、Effects 与单一 writer](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/docs/007-architecture.md)
- [008：Source 扩展契约](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/docs/008-cookbook.md)

同时核对了实际实现，而非只读说明：

- [`src/core/engine.ts`](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/src/core/engine.ts)：单一事务入口、角色化 Interface。
- [`src/core/intake.ts`](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/src/core/intake.ts)：Trigger 去重、Subscription fan-out、后续消息归属。
- [`src/core/evals.ts`](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/src/core/evals.ts)：Eval 串行、Decision、重复 accept 防护、Policy 版本和 handback。
- [`src/core/model.ts`](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/src/core/model.ts)：领域类型、去向与后续消息的归属。
- [`src/policy.ts`](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/src/policy.ts)：Policy 版本的取材、Mandate 重验、准入与评估时限。
- [`src/executor/dsh.ts`](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/src/executor/dsh.ts)：名额分配（`WorkerSlots`），续办优先。
- [`src/app/tools/main.ts`](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/src/app/tools/main.ts)：`orchestrator_route` 批量分派且逐项独立结算。
- [`src/app/effects.ts`](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/src/app/effects.ts)：持久副作用记录、提交后执行、重试与恢复。
- [`prompts/dispatch.md`](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/prompts/dispatch.md)：路由指令与路由注记限制。

### 2.2 采用的核心原则

1. **新工作与后续工作走两条路径。** 新工作经 Eval／Decision；既有工作的后续输入先归原 Executor，不重复评估。
2. **授权先于执行。** accept 原子创建 WorkItem 和不可变 Mandate，Executor 不能自行扩权。
3. **决定与副作用分开。** 先保存 Decision、Run、Input 或 Outbox，再调用模型、宿主或外部平台。
4. **Policy 有版本。** 未决定的 Eval 随版本失效；已接受工作保留原 Mandate，但恢复和后续动作仍需重验。
5. **每类状态只有一个 writer。** 其他 Module 通过其 Interface 请求变化，不共同拼写同一聚合。
6. **Source 只翻译事件。** 核心分派不理解飞书、微信、Schedule 或未来 MCP 的私有载荷。
7. **少打扰。** 只在接纳、结果可用、需要本人决定或无法完成时通知，不用额外消息解释系统内部噪声；可检验规则见 6.1 的回执规则。
8. **Router 不执行业务工作。** 路由只做交互与分派，不拆解任务、不扩写需求；执行方拿到的是主人的原话。
9. **归属建立后不再过 Router。** 后续消息由代码直接送达原执行方；超出范围时执行方交回，Router 再评估。
10. **上下文当缓存管理。** 近期要用的内联，其余留在外部只留引用与摘要，沿引用逐步召回。
11. **先用最朴素的实现。** 路由就是现有的入口会话；是否需要更轻的路由模型或分片，由实测决定。

## 3. 24PA 现状与差距

### 3.1 可直接复用的基础

| 现有能力 | 代码依据 | 重构中的处理 |
|---|---|---|
| Skill 目录、包、版本和不可变快照 | `packages/24pa/src/skill-runs.ts:124`、`packages/24pa/src/skill-package.ts:296` | 继续作为执行定义与版本证据 |
| 模板轨／agent 轨、业务／本地 Run | `packages/24pa/src/skill-runs.ts:145`、`packages/24pa/src/skill-run-host.ts:139` | 统一归入 RunAdmission，不另建执行器 |
| 原生 Schedule 与时间算法 | `packages/24pa/src/schedule-bridge.ts:10`、`packages/24pa/src/plan-time.ts:23` | 保留，时间 occurrence 转为 TriggerEvent |
| occurrence 与 Run 同事务准入 | `packages/24pa/src/repo/plan-trigger.ts:21` | 抽取为统一 RunAdmission 的持久能力 |
| WorkItem、原生子 Session、恢复与回执 | `packages/24pa/src/repo/work.ts:35`、`packages/24pa/src/work-item-lifecycle.ts:45` | WorkItem 对应 Ticket，Run 对应 Assignment |
| 飞书／微信身份与持久 Inbox | `packages/24pa/src/runtime.ts:2239`、`packages/24pa/src/repo/inbox.ts:36` | 作为 Message Source 的可信输入证据 |
| Outbox 与平台回执 | `packages/24pa/src/outbox-delivery.ts`、`packages/24pa/src/repo/outbox.ts` | 继续承担结果投递，不与执行状态混用 |
| SQLite 与 Repos | `packages/24pa/src/db.ts`、`packages/24pa/src/repo/index.ts:75` | 增量扩展，不重写旧数据 |

### 3.2 需要补齐的结构性缺口

1. **消息分派缺少独立证据。** 当前 `pa24_delegate` 在 `packages/24pa/src/runtime.ts:2725` 直接创建 WorkItem 并调度 Worker；Trigger、Decision 和 Mandate 没有独立、持久的领域档案。不需要办理的消息也没有去向记录，每条消息都成为接入会话的一回合。
2. **时间与消息尚未共享同一授权语义。** 时间计划已有授权快照和触发记录，消息交办则主要依赖 WorkItem 的 instruction、origin 和当前配置。
3. **后续消息缺少 handback。** 当前引用回复直接进入原 WorkItem；如果新请求已超出原范围，缺少「Executor 交回 Router 重新评估」的标准路径。
4. **PaRuntime 承担过多规则。** `packages/24pa/src/runtime.ts` 同时负责组合、路由、业务、权限和恢复，调用方容易获得超出职责的能力。
5. **MCP 仍是本地固定白名单。** `packages/24pa/src/config.ts:122` 固定服务器集合，`packages/24pa/src/local-tool-access.ts:174` 仅向本地角色附加 `extraLocalTools`；后台 Skill 没有按 Mandate 获取 MCP 的统一方式。
6. **通用事件模型尚未形成。** 当前产品说明仍限制通用事件订阅；本设计先引入主人明确私聊消息，不直接开放任意外部订阅。
7. **续办没有专用容量。** 对等待中或已结束的交办补充或继续，要先把交办转回运行中，这一步同样过全局容量检查（`packages/24pa/src/repo/work.ts:193`），与新派工争用同一份名额；缺省并发是 2（`packages/24pa/src/runtime.ts:788`）。名额已满时，Lead 转达的补充拿到「全局执行并发已满」；引用回复的补充被 `inbox` 接纳层记成「宿主接纳待核对，不能自动重发」，主人得不到提示（按代码走读，未实跑复现）。这项缺口与本设计的其他部分没有耦合，可以先单独修复，不必等本设计。
8. **执行方拿到的是 Lead 的转述。** `pa24_delegate` 的 `instruction` 与 `completionCriteria` 由 Lead 撰写；主人原话只对日程、提醒两类角色附入 Worker 提示（`packages/24pa/src/runtime.ts:2896`）。

## 4. 领域对象映射

不引入第二套 Ticket 系统，采用以下唯一映射：

| 参考概念 | 24PA 目标对象 | 职责与差异 |
|---|---|---|
| Source | `TriggerSource Adapter` | 把飞书、微信、Schedule 或未来事件转换为统一 Trigger |
| Trigger | `TriggerEvent` | 不可变事件、稳定 ID、来源证据、路由键与去向 |
| Thread | 回复链：一条消息及其回复 | 用于确定后续消息的归属；每条没有引用的新消息自成一个 Thread，不广播整个私聊。Eval 串行按 routeKey，见 10.2 |
| Subscription | 现有 `MessageRoute` 与显式 attach | 一个回复只对应一个 WorkItem；只有明确引用或分派关联才把后续消息交给原 WorkItem |
| Gate | `AdmissionPolicy.gate` | 确定性判断来源、身份、消息类型和准入强度 |
| Eval | `RoutingEval` | Lead 对一批新 Trigger 的分派评估，绑定 Policy 版本 |
| Decision | `RoutingDecision` | accept／attach／stop／ignore／unavailable 的持久结果 |
| Ticket | 现有 `WorkItem` | 一项有目标、来源、完成标准和历史的交办 |
| Mandate | 新增 `WorkMandate` | accept 授予的不可变授权，恢复前可重验 |
| Assignment | 现有 `SkillRun`／`WorkerRun` | WorkItem 的一次执行；内部自动尝试不另算 Assignment |
| Executor | `SkillRuns`／原生 Worker 执行面 | 按 Run 固定 Skill、输入、资源和权限快照 |
| Channel | 现有结果投递目标与 Outbox Adapter | 结果回发起入口，平台接纳不等于已读 |
| Effects | pending Eval／Run、Inbox、Outbox 等持久记录 | 提交后 launch／deliver／reply，不以内存任务为真相 |

### 4.1 明确不照搬的映射

- **Ticket 不等于 Session，两种执行形态并存。** SkillRun 每次运行有独立的原生执行会话和不可变快照；Worker 型交办（日程、提醒等）一直是一个原生子会话多次运行，每次运行各有冻结的职责说明、提示词和工具清单。RunAdmission 统一准入，不统一会话形态，也不改成“一个 WorkItem 永久一个 Worker Session”。
- **Thread 是回复链，不是整个私聊。** 飞书／微信私聊里可以有多个独立事项；没有显式引用或 attach 的新消息自成一个 Thread，不扇出给所有事项。
- **Correlation 不负责路由。** 相关日程、文档或消息只能补充上下文，不能自行把消息送入某个 WorkItem。
- **Run 不等于外部动作。** 一个 Run 内可以有多个工具动作和自动尝试；外部写入另有操作记录与回执。

## 5. 目标分层与依赖方向

```text
┌────────────────────────────────────────────────────────────┐
│ 交互与 Source Adapter                                      │
│ 电脑端 / 本地会话 / 飞书私聊 / 微信私聊 / dsh Schedule     │
└──────────────────────────┬─────────────────────────────────┘
                           │ TriggerEvent
                           ▼
┌────────────────────────────────────────────────────────────┐
│ Routing Module                                             │
│ Trigger / Gate / Eval / Decision / Policy / Mandate        │
│ Lead 分派、attach、stop、handback、恢复                    │
└──────────────────────────┬─────────────────────────────────┘
                           │ accept + Mandate
                           ▼
┌────────────────────────────────────────────────────────────┐
│ Work Execution Module                                      │
│ WorkItem / SkillRun / WorkerRun / RunAdmission             │
│ Skill 快照、并发、等待、停止、核对、ResultDelivery          │
└──────────────────────────┬─────────────────────────────────┘
                           │ 精确能力调用
                           ▼
┌────────────────────────────────────────────────────────────┐
│ Capability Module                                          │
│ CapabilityAccess                                           │
│ pa24 账本化工具 / MCP Adapter / dsh 原生工具 Adapter        │
└──────────────────────────┬─────────────────────────────────┘
                           ▼
┌────────────────────────────────────────────────────────────┐
│ 平台与持久化                                               │
│ SQLite Repos / Outbox / Secrets / Host Lock                │
│ dsh Session / Subagent / Schedule / MCP Manager / Process  │
└────────────────────────────────────────────────────────────┘
```

依赖方向为：

`Source → Routing → Work Execution → Capability → 宿主与持久化`

面板读取各 Module 的只读投影，不反向改写状态。`PaRuntime` 逐步收窄为组合根，只负责装配、工作区绑定和生命周期，不再成为所有规则的直接拥有者。

**Router 的边界。**

- Router 由现有的三个入口会话承担：飞书接入会话、微信接入会话和本地24私助会话。评估按 routeKey 串行，范围限于单个入口；WorkRouter 的状态是工作区级的，跨入口的并发评估靠 Trigger 去重与全局容量保证幂等。
- 进入路由的只有交办：主人的私聊消息，以及本地会话经 `pa24_delegate` 发出的委派。本地会话用标准工具直接办理的编程与文件工作不是交办，不产生 Trigger、Decision 或 Run，与现状一致。
- 「Router 不执行业务工作」在飞书与微信入口由工具白名单保证；本地入口保留编程能力，靠提示词约束日常事务走协调。本设计不改写这条分工。
- 路由只读候选卡、写有界的决定，可以用比执行方更轻的模型。第一版沿用现有模型：Lead 还负责答复，换轻模型会连带影响答复质量；先量路由回合的耗时与 token 占比，占比高再单独配置。

### 5.1 关键深 Module

| Module | 小 Interface | 隐藏的复杂度与 Locality |
|---|---|---|
| `WorkRouter` | `receive / evaluateDue / decide / attach / handback / stop` | Trigger 去重、Eval 串行与过期、Decision、Mandate、幂等 accept、恢复 |
| `RunAdmission` | `prepare / admit / launch / resume / stop` | 手工、时间、消息、重跑与接续的 Skill 快照、并发、权限复核、原生执行与回执 |
| `CapabilityAccess` | `authorize / verify / mount` | 工具发现、精确授权、挂载复核、动态 MCP 门禁、调用证据 |
| `TriggerSource` | `translate / scope / deliver` | 来源身份、事件 ID、游标、路由键、回复目标；核心不解释私有 meta |
| `WorkItems` | `create / attach / withdraw / inspect` | WorkItem 归属、Mandate 状态、完成标准、验收与历史 |

Source、Lead、Executor、面板只取得各自需要的窄 Interface，例如 `RouterForSource`、`RouterForLead`、`RouterForExecutor`，不直接获得完整 `PaRuntime`。

## 6. 核心任务分派设计

### 6.1 新对话工作：Eval → Decision → Mandate → Run

```text
已验证私聊文字
  → TriggerEvent（先持久、按来源 ID 去重）
  → Gate（来源、身份、消息类型、机器人排除）
  → RoutingEval（Lead，绑定 Policy 版本）
  → RoutingDecision
       ├─ accept：每个接纳项各有 WorkItem + WorkMandate + Worker 待投输入或待启动 SkillRun
       ├─ attach：归入既有 WorkItem，不新建 Mandate
       ├─ stop：撤回交办授权，阻止后续恢复
       ├─ ignore：不建交办；需要答复的由 Lead 直接答复
       └─ unavailable：评估失败或 Policy 变化，可重评
  → 提交后 launch / deliver / reply
```

#### accept

accept 是分派新工作的唯一入口，由 WorkRouter 在一个事务里原子完成：

1. 复核调用归属，按触发事件和分派项识别已接纳的工作。新项再核验 Gate、活动 Eval 与 Policy 版本。
2. 固定执行方（Skill 或专业角色）、参数、完成标准、发起入口和授权范围。
3. 经 WorkItems 的事务内接口创建 WorkItem。
4. 创建不可变 WorkMandate。
5. 为受管业务 Skill 创建待启动运行，或为专业 Worker 保存待投首条输入。Worker 在领取执行名额时才把这条输入绑定到运行。
6. 同一事务保存接纳回执明细。同回合合并投递，重放不增发。

同一 Trigger 可含多项。重复接纳同一分派项时，沿用原 Decision 与 WorkItem。模型在 accept 中不能任意声明工具和资源；CapabilityAccess 只能依据 Skill、角色定义与 Policy 核验授权。

单一 writer 约束的是状态迁移，不禁止在同一事务里经对方模块的事务内接口创建记录。现有 `PlanTriggerRepo.admit` 调用 `runs.admitOn(…, tx)` 就是这个模式。

**路由者不改写需求。** 执行方依据的是主人的原话：

- 首条输入带主人原话全文和 Mandate 摘要：触发消息，以及同一回合里主人说过的话（含澄清问答）。
- Lead 只给有界的路由事实：执行方、参数和一条不超过 30 词的路由注记，不扩写范围，不添加验收标准或实施计划。
- 完成标准来自 Skill 契约或角色默认，不由 Lead 临场撰写。

分两步落地，第一步只做加法：

- **第一步（阶段 1）** 隔离入口把主人原话全文和本项原文依据放在首条输入中，路由注记排在其后。一次评估只处理一条主人消息。选定交办时的澄清随原补充送达，跨回合澄清不拼入首条输入。保留原有 `instruction` 和 `completionCriteria`。
- **第二步（阶段 2）**：`completionCriteria` 不再进入执行方提示，完成标准取 Skill 契约或角色默认。

`pa24_delegate` 在迁移期作为 accept 的兼容 Adapter，参数保留。目标接口 `pa24_route` 参考 `orchestrator_route`，允许一次提交多项决定，但每项独立事务、独立结果，一项拒绝不影响其他项；30 词的路由注记限制在 `pa24_route` 上生效，兼容期 `pa24_delegate` 的 `instruction` 不截断。最终业务规则只保留在 WorkRouter，不在两个工具中各写一份。

#### attach

attach 用于 Lead 已能明确判断消息属于某个既有 WorkItem 的情形：

- 不创建新 WorkItem 或 Mandate。
- 保存 Trigger 与 WorkItem 的关联及分派理由。
- 未结束 Run 接收补充；已结束工作按 Mandate 重验后显式接续新 Run。
- 已被本人停止或 Mandate 已失效的 WorkItem 拒绝 attach。
- 曾被该 WorkItem 交回的 Trigger 不得再 attach 回它。

#### stop

- stop 针对已有 WorkItem，撤回未来执行资格。
- Executor 不得因为文本里出现“停止”就自行宣布主人已停止；必须经过明确准入和 Decision。
- 停止不撤销已完成外部动作，不把未知结果改成失败，也不抹除历史。
- 被停止 WorkItem 不再接收后续输入；新的工作需要重新 accept。

#### ignore 与 unavailable

- `ignore` 表示不建交办、也不停止：普通交谈、无需办理的消息，以及由 Lead 直接答复的提问。保存理由，不产生执行副作用。
- `unavailable` 表示本次评估未形成有效决定，例如模型评估失败、超时或 Policy 已变化；可按原 Trigger 重评。
- 未送达 Lead 的 Eval 不计模型评估时限；已送达后开始计时。暂停处理期间冻结该时限，恢复后顺延。
- 隔离入口的评估时限默认 120 秒。送达后中断、回合失败与到期共用重排次数。未决内容最多自动重排两次，连续三次仍未决则记 `unavailable`，提示主人处理。已接纳项保持原决定。

#### 回执规则

只在四种情形向主人发消息，其余保持安静：

| 回执 | 何时发出 | 限制 |
|---|---|---|
| 答复 | 消息是提问或交谈，不需要办理 | 沿用渠道长度上限 |
| 接纳 | accept 之后，说明将做什么 | 同回合全部由 `pa24_route` 接单时合成一条，最多 100 词 |
| 结果 | 交办完成、失败或停止 | 沿用现有结果投递 |
| 待决 | 需要主人决定、补充或核对 | 带具体问题和依据 |

- 同回合全部由 `pa24_route` 接单时，按工具提交的各项回执文字和编号组合，提交时校验 100 词。含 `pa24_delegate` 接单时保留成员关联，由 Lead 答复，编号与长度只靠提示词约束。结果沿用结果投递目标。
- 「进度不发」先量后定：落地前先清点现有的主动消息，逐类决定保留哪些，不凭推断砍。
- 隔离入口可在评估中断、失败、到期或收到交回时重新评估。耗尽重排次数后由主人处理。第 13 节列出的电脑端主动重评仍为设计目标，浏览不触发评估。

### 6.2 后续消息：原 Executor 优先，handback 后再评估

```text
TriggerEvent
  → 显式 MessageRoute／attach 找到 WorkItem
  → 作为 Input 交给当前 Run／Executor，不做新的 Eval
  → Executor 判断：
       ├─ 属于原 Mandate：继续原工作，或结束后显式接续
       └─ 超出范围／属于其他事项：handback + reason
                                      → 新 RoutingEval
  → WorkItem 结束时仍未被采用的补充 → 退回重新评估
```

后续路径必须满足：

1. **归属优先于新评估。** 有明确原事项关联时，不因为文字像新任务就重复建 WorkItem。
2. **handback 经接口，不是转发。** 执行方通过受管运行上常驻的交回动作（形如 `pa24_run action=handback`，带 Trigger 与一句理由）交回；该动作随运行挂载，不占 Skill 的工具声明。执行方只记录交回理由，不直接指定另一个 WorkItem；Router 重新决定。
3. **同一 Trigger 可追踪去向。** 保存 reached、attached、delivered、read、answered、handback、released、requeued 和 Decision，避免重复交回或重复执行。
4. **交回不回流。** 同一 Trigger 对同一 WorkItem 只交回一次，交回后不得再 attach 回该 WorkItem。
5. **已读与已采用分开。** 原生 Session 接收、进入步骤、形成回复分别是不同证据。
6. **停止后不复活。** 迟到的补充、回执或放行不能恢复已停止 WorkItem。
7. **结束时释放。** WorkItem 结束时，执行方没读、没答复、也没交回的补充退回，按普通消息重新评估；已答复或已交回的不退回。被主人停止的交办不释放。
8. **续办优先。** 主人对既有 WorkItem 的补充、核对和恢复可使用超出并发上限一个的名额，同时最多一件；自动重试和计划触发不享受。名额仍占满时续办排队、排在新启动之前，不被直接拒绝；确要拒绝时明确告知主人，输入记为拒绝，不留成待核对。名额规则不依赖本设计的其他部分，可以先单独修复；排队规则留在阶段 2。

若实现中选择把后续消息同时通知 Lead：执行方拥有该消息期间，Lead 只能停止，不能改派。

### 6.3 时间触发：预授权，不重复模型评估

有任务配置的计划在启用时已确认 Skill、参数、目标、投递和授权。每次到点按原预确认范围直接决定。依据见[规格第 31 节](../24PA-v1-SPEC.md#31-核对每次定时任务的授权和结果234)与[计划入口核对记录](../research/2026-12-13-核对每次定时任务的授权和结果.md#与既有入口的关系)。下图表示这类计划的设计流程。

```text
启用时间规则 → 固定 Mandate
原生 Schedule occurrence
  → TriggerEvent(schedule.occurred)
  → 核验计划代次、Mandate、过期与重叠策略
  → pending Run
```

- 不每次唤醒 Lead 再决定做什么。
- 继续复用 `schedule-bridge.ts`、`plan-lifecycle.ts`、`plan-time.ts` 和 `plan-trigger.ts`。
- occurrence ID 由 plan ID、schedule generation 和发生时间共同确定。
- 同一计划不重叠、停机只考虑有效窗口、主动暂停不补执行等既有规则保持不变。
- 无任务配置的简报沿用原简报入口。到点不补造主人来信，也不增加一次消息分派。
- 计划是否有任务配置由该计划的实际记录决定，不能从晨报、晚间复盘等名称推断。
- 预览和查询历史不改变计划绑定。既有模板计划不自动换绑。

### 6.4 手工、重跑与接续

- 手工运行是主人明确 Decision，直接形成一次性 Mandate。
- 重跑和结束后的接续产生新 Run；未结束运行的等待恢复仍属原 Run。
- 原版本重跑使用原 Skill 快照；当前版本重跑重新预览授权。
- 新 Run 不得换操作标识绕过原未知动作，必须先核对。
- 对既有交办的补充、核对和恢复适用 6.2 的续办名额规则。

## 7. Policy 与 WorkMandate

### 7.1 Policy 内容

Policy 是分派时可见的授权与接受规则集合，至少包含：

- 工作区和主人身份。
- 各 Source 的接入状态、身份代次和允许的消息范围。
- 自动化规则及接受模式。
- 可用于分派的 Skill 与角色：目录、状态，以及各自与授权相关的声明（工具、业务动作、资源）。
- 工具、业务动作、资源和结果投递授权。
- 本地与远程执行差异。

Policy 版本由上述内容的规范化哈希形成。只影响展示而不影响分派的字段不进入版本；并发上限、评估时限等执行参数也不进入。Skill 的具体版本不进 Policy 版本，由 Mandate 钉住；只有声明的工具、动作或资源变化才改变版本，否则每次发版都会作废在途评估。这与现状一致：`skillPermissionHash`（`packages/24pa/src/runtime.ts:872`）只算主人、模式、应用、放行工具、启用角色、放行 Skill 和渠道，从不算 Skill 包版本；今天进这个哈希的配置项就是 Policy 的一部分。

### 7.2 Mandate 内容

`WorkMandate` 是不可变授权快照，建议包含：

```ts
type SkillRef = { id: string; versionId: string; packageHash: string }

interface WorkMandate {
  id: string
  workItemId: string
  decisionId: string
  policyVersion: string
  strength: 'explicit' | 'inferred' // 首阶段仅 explicit
  source: {
    kind: 'feishu' | 'weixin' | 'local' | 'schedule' | 'manual'
    identityKey: string
    generation?: string
    sessionId: string
  }
  ownerEvidence: {
    triggerIds: string[]
    instructionDigest: string
    confirmedAt: string
  }
  execution:
    | { kind: 'skill'; skill: SkillRef & { parameters: Record<string, unknown> }; completionCriteria: string }
    | { kind: 'role'; role: string; personaHash: string; tools: string[]; skill: SkillRef | null; completionCriteria: string }
  capabilities: CapabilityGrant[]
  delivery: DeliveryGrant
  createdAt: string
}
```

- **Skill 型与角色型都记版本。** Skill 型交办钉住 Skill 身份与参数。角色型交办没有可运行的 Skill（现有 `worker_run.snapshot.skill` 为空），版本靠角色的职责说明哈希与工具清单固定；`worker=skill` 的交办同时记录内联的 Skill。
- Mandate 保存 Skill 版本身份，不必重复保存完整包字节；Run 仍保存完整执行快照。Mandate 的当前状态（有效、被本人撤回、重验失败撤销）是独立投影，不回写不可变授权内容。
- **有任务配置的计划沿用启用时的授权。** 从原发生记录核对决定与 `task_authorization`，保留 Skill 身份、固定的业务目标（`targets`）和投递身份。设计中的 `execution`、`capabilities` 与 `delivery` 分别映射这些信息，沿用原投递目标、身份键和连接哈希。旧记录缺少依据时明确标明缺口。
- **主人的指令与引用的材料。** 触发消息里主人的指令是委托依据，记入主人凭据。指令里引用的文档、网页或卡片内容只是输入，不构成授权。行动授权（主人明确同意某个具体行动）仍是逐项动作的前提，Mandate 的能力授权不替代它；对外发信、任务分派、计划变更确认等「须凭主人明确指令」的检查继续有效，核对依据是该交办记录的原始消息。

### 7.3 Policy 变化的影响

| 变化发生时的对象 | 处理 |
|---|---|
| 尚未决定的 Eval | 作废旧 Eval，按新 Policy 重评 |
| 已接纳但未完成的 Run | 保留原 Skill、输入与 Mandate 快照；新动作仍复核当前撤销和收紧。与该交办相关的变化（所用规则变更、发起人不再有权、推断工作不再被接受）作为一条 Input 告知执行方；无关的变化不打扰 |
| 已结束、等待续办的 WorkItem | 恢复前重验 Mandate，失败不得复活 |
| 新 Tool／资源／权限扩大 | 必须重新预览确认，不能随新 Skill 版本自动扩大 |
| 权限缩小、身份替换或 Source 停用 | 阻断新动作；已发生效果继续核对 |
| 展示名称、非权限文案调整 | 不改变执行授权，不制造额外中断 |

## 8. Skill 执行与 RunAdmission

### 8.1 Skill 的职责

Skill 只描述：

- 指令与完成标准。
- 参数及其校验。
- 包内静态资源。
- 模板轨或 agent 轨。
- 所需工具、业务动作和可接受的事件类型。
- 依赖声明。

Skill 不描述或不能自行决定：

- 何时被启用。
- 谁可以触发。
- 实际获得哪些工具与资源。
- 是否绕过人工审核、未知核对或结果投递规则。

声明不等于授权。Skill 文件、压缩包或其中的说明文字都不能自行创建触发规则或扩大权限。

### 8.2 RunAdmission 的统一接口

```ts
interface RunAdmission {
  prepare(input: RunRequest): Promise<PreparedRun>
  admit(input: PreparedRun): Promise<RunAdmissionResult>
  launch(runId: string): Promise<void>
  resume(input: ResumeRequest): Promise<RunAdmissionResult>
  stop(runId: string, reason: string): Promise<void>
}
```

所有入口都通过它：

- 手工运行。
- 时间 occurrence。
- 消息 accept。
- 未来预授权业务事件。
- 重跑和显式接续。

`WorkRouter` 负责为什么允许做，`RunAdmission` 负责如何安全地形成并启动一次 Run。触发层不得直接拼写 SQL Run，也不得绕过 Skill、权限和容量复核。

### 8.3 模型可见面

模型读到的内容与工具一样是契约的一部分：单一来源、受测试守护。

- **路由提示段。** 每次模型请求由当前 Policy 重新生成，放在系统提示最后，内容是可分派的 Skill 与角色、各入口的准入范围。Policy 变化不改写其前的提示文本。
- **候选卡。** 一次评估送达 Lead 的输入包含：本批 Trigger 的来源、时间与正文（超长留读指针）、同 routeKey 下未结束的交办摘要、消息已送达的交办、已有的交回理由。卡片只给路由事实，不含实施建议。
- **一次提交。** 多个候选的决定在一次 `pa24_route` 调用里提交；卡片不足以决定的才先读上下文。Lead 不读详细转录；压缩后先读交办摘要，防止重复建单。
- **执行方首条输入。** 主人原话全文（触发消息与同一回合的澄清问答）、Mandate 摘要（执行方、完成标准、允许的工具与业务目标、发起入口）和路由附注。
- **按需读取。** 形如 `trigger/<id>`、`workitem/<id>`、`run/<id>` 的资源每页带相关对象的 ID，执行方沿引用逐步读取。单页默认不超过 4000 字符、最多 8000，超出留读指针；列表默认 20 条、最多 50 条。读取范围限定在本交办与同一入口的对象，跨入口只暴露获授权的业务摘要和结果（ADR-0001 的 2026-11-08 修订）。
- **提示词来源。** 路由、回执与交回相关的文案进入 `src/prompts.ts`，随快照测试一起修改。

## 9. CapabilityAccess 与 MCP

### 9.1 为什么不是“只有 MCP”

24PA 的执行能力包括三类：

1. `pa24_*` 账本化业务工具：日程、待办、备忘、提醒等，提供稳定操作 ID、权限核验、回执和未知恢复。
2. MCP 工具：由宿主和官方连接器提供的外部能力。
3. dsh 原生工具：本地文件、Shell、委派等，只对获准本地运行开放。

因此需要 `CapabilityAccess` 统一授权语义，而不是把所有能力强行改名为 MCP。

### 9.2 MCP 配置与授权分离

- 宿主／官方连接器负责 MCP server 配置、连接、账号授权和凭据。
- 24PA 不复制服务器命令、URL、Token 或 OAuth 流程。
- 工具目录来自宿主工具面和 MCP manager 状态，不再要求每个新服务器都写入 `EXTRA_MCP_SERVERS`。
- `extraLocalTools` 在迁移期保留为本地旧授权，飞书、微信和业务 Worker 不继承它。

### 9.3 精确 CapabilityGrant

```ts
type CapabilityGrant =
  | {
      kind: 'pa24'
      name: string                 // 业务动作名
      effect: 'read' | 'write'     // 由现有动作分类判定
      targets?: Array<{ target: SourceTarget; capability: SourceCapability }> // 写动作的固定业务目标
      recovery: 'ledger'
    }
  | {
      kind: 'mcp'
      name: string                 // 具体工具名
      effect: 'read'               // 第一阶段只读
      connectionFingerprint: string
      recovery: 'remote-check' | 'manual-only'
    }
  | {
      kind: 'native'
      name: string
      effect: 'read' | 'write'
      recovery: 'manual-only'
    }
```

- 通配符只用于编辑时选择，accept 时展开成具体授权。
- Mandate 固定工具名、效用、资源范围和连接指纹。
- `pa24` 动作的读／写由现有业务动作分类判定（`packages/24pa/src/task-plan-access.ts` 的写动作表与只读清单）；写动作必须带固定的业务目标，沿用计划授权的形状。
- 按[宿主核验](../research/24PA-大版本架构路线调研.md#deepseek-harness-可承接的工作)，DSH `0.2.3-alpha.3` 的工具映射未传递 `annotations.readOnlyHint`。不能从工具名或描述推断只读，仍须验证可信依据和精确清单。
- `connectionFingerprint` 的口径沿用现有来源连接哈希：由接入模式、应用、主人、CLI 路径与传输身份算出（`packages/24pa/src/runtime.ts:429`）；换号或重配后指纹改变，原授权失效。
- 工具、身份或权限扩大必须重新确认；缩小和撤销立即阻断新动作。
- 交办授权不能授出工作区配置、JSON 记忆维护或凭据：交集第一项「当前角色允许」已把它们挡在后台与子任务之外，任何授权都不得越过（ADR-0001 正文与 2026-10-23 修订）。

### 9.4 运行时交集

实际可执行工具面为：

`当前角色允许 ∩ Skill 声明 ∩ Mandate 授权 ∩ 当前宿主挂载 ∩ 当前运行状态`

按需加载的 MCP 工具在执行时再次检查同一精确清单；只看到 loader 不等于获得该 server 的全部工具。

### 9.5 先读后写

- 后台只读 MCP 仍属后续目标，须符合第 14 节阶段 3b 的开放条件。
- 写工具逐项声明 `effect=write`、稳定操作标识和 `recovery` 方式。
- `ledger`：沿用 `pa24_*` 的稳定操作与回执。
- `remote-check`：结果未知时可按对象身份读取远端核对。
- `manual-only`：无法自动核对时进入人工核对，不自动重放。
- `skill_run_call` 只能证明调用意图和已观察回执，不能单独证明 exactly-once。

### 9.6 MCP 状态与事件的区别

24私助 从宿主 MCP 管理器读到的只是各服务器的名称与连接状态，只用于连接健康、授权失效和恢复提示，不是日程、文档或业务对象变化事件。业务事件必须由专门 Source 通过公开订阅、Webhook 或轮询产生。

## 10. 核心数据契约

以下为逻辑契约，字段名用于设计沟通，实施时可沿用既有技术标识。

### 10.1 TriggerEvent

```ts
interface TriggerEvent {
  id: string
  kind: 'message.received' | 'schedule.occurred' | 'manual.requested' | 'domain.changed'
  source: string
  sourceIdentity: string
  occurredAt: string
  receivedAt: string
  workspaceId: string // 账本登记的工作区身份
  routeKey: string
  actor?: { id: string; human: boolean }
  text?: string
  replyTarget?: unknown
  meta: Record<string, unknown>
}
```

稳定 ID 建议：

- 飞书：`feishu:<workspaceId>:<app>:<tenant>:<eventId>`
- 微信：`weixin:<workspaceId>:<bindingGeneration>:<nativeMessageId>`
- 时间：`schedule:<planId>:<generation>:<occurrence>`
- 手工：`manual:<workspaceId>:<requestId>`

`<workspaceId>` 取账本登记的工作区身份（`.24pa/ledger-identity.json`）。不能使用工作区每次激活都会重新生成的绑定令牌，否则重启后同一事件认不出来。

来源私有字段只放 `meta`。主人的指令是委托依据，记入 Mandate 的主人凭据；指令里引用的材料只是输入，不构成授权。凭据、Token 和宿主秘密不得进入 Trigger。

### 10.2 RoutingEval

保存：

- Eval ID、Trigger 批次、routeKey、Lead Session。
- Gate 结果、强度、主 Trigger。
- Policy 版本。
- 状态、投递时间、评估截止时间、暂停开始时间、已到期重排的次数和失败原因。

同一 routeKey 同时最多一个活动 Eval；评估期间到达的新 Trigger 进入下一批。私聊 routeKey 用于串行，不代表整个会话的 Subscription。

### 10.3 RoutingDecision

保存：

- Decision ID、Eval ID／直接 Decision 来源、Policy 版本。
- accept／attach／stop／ignore／unavailable。
- 结构化理由（固定编码）、关联 WorkItem、Mandate 和实际时间。
- 对批量 Trigger 的覆盖范围。

Decision 不可变；后续核对、重评或新决定新增记录，不改写旧决定。

### 10.4 TriggerDisposition

记录 Trigger 的去向：filtered、eval、attached、reached WorkItem、delivered、read、answered、handback、released、requeued、decision。它与 Decision 不同：Decision 说明「决定了什么」，Disposition 说明「事件实际去了哪里」。

### 10.5 既有对象

- `work_item`：补 Decision／Mandate 关联和当前 Mandate 状态。
- `skill_run`／`worker_run`：补 Trigger／Decision 关联，保留原 Run ID 与快照。
- `plan_trigger`：关联 `schedule.occurred` Trigger，保留原去重键。
- `message_route`：继续作为显式回复关联，不升级为全私聊广播。
- `outbox`：继续保存投递意图和回执，不兼任分派 Decision。
- 无任务配置的简报保留原入口与投递策略（见 6.3）。

隔离入口按创建路径区分新旧交办。旧交办核对原委托、身份、目标和运行证据，缺证不续办，不伪造历史决定或授权。新版交办缺 Mandate 视为数据异常。新能力只承诺 SQLite；不做 PostgreSQL 专项开发或验证，不破坏既有 PG 实现与历史数据。

## 11. 事务、副作用与恢复

### 11.1 单一 writer

| 状态 | 唯一 writer |
|---|---|
| Trigger、Eval、Decision、Mandate | WorkRouter |
| WorkItem 授权状态与关联 | WorkItems Module |
| Run、执行控制、工具调用记录 | RunAdmission／SkillRuns |
| Source 游标与来源私有状态 | 对应 Source Adapter |
| Outbox 与平台投递回执 | Outbox Module |
| Skill 包与版本 | SkillManagement |

其他 Module 只读或调用其 Interface，不跨 Module 直接 UPDATE。接纳以分派项为事务单位。Decision、Mandate、WorkItem、Worker 待投输入或待启动 SkillRun 及回执明细经各模块的事务内接口共同提交，沿用 `PlanTriggerRepo.admit` 调用 `runs.admitOn(…, tx)` 的模式。

### 11.2 Command 与 Effect

每个 Command 按以下顺序：

1. 核验输入、归属、版本和权限。
2. 在一个事务中保存 Decision、Mandate、Run、Input 或 Outbox 等意图。
3. 提交事务。
4. 执行模型输入投递、原生 launch、工具调用或消息发送。
5. 用新的事实记录修复执行状态；失败不抹除原意图。

不先调用外部系统再补写“我打算做过”。只有实际存在的 pending Eval／Run、Inbox、Outbox 等效应才抽象调度，不先造通用 Effects 框架。

### 11.3 关键恢复场景

| 场景 | 必须成立的结果 |
|---|---|
| 同一平台事件重推 | 返回原 Trigger 去向，不重新评估或执行 |
| 同一 Trigger 的同一分派项重复 accept | 返回原 WorkItem／Decision，不重复建单 |
| 已接纳，尚未领取提交资格 | 沿 Worker 待投输入或原 SkillRun 首次提交，已占名额时沿用原运行，不再次接纳 |
| 宿主已接纳，本地缺启动回执 | 按原生会话补记唯一输入，能接着办的沿原运行继续。B1、B2 仅专业 Worker 在首次启动接不上且能排除重复执行时可重新启动一次，受管业务 Skill 待核对。见[断点判定表](24PA-大版本重构计划.md#两个启动断点如何判定) |
| Input 已保存、投递失败 | 沿原 Input 重试，不生成新任务 |
| 进程在模型回合中退出 | 核对原生 Session、工具意图和外部回执后恢复，不盲重放 |
| Eval 已提交、未送达 Lead 时重启 | 验证原入口和来源身份，沿原 Eval 恢复，不计评估时限。宿主队列已有该输入时不重投 |
| Eval 送达后 Lead 回合中断、失败或到期 | 合计最多重排两次，已接纳项保留，连续三次仍有未决内容时提示主人处理 |
| 同一 Trigger 被重复交回 | 只记一次；不得 attach 回原 WorkItem |
| Policy 在评估中改变 | 旧 Eval 记 unavailable 并按新版本重评 |
| Policy 在 Run 中改变 | 原 Run 快照保留；撤销与收紧阻止新动作；相关变化作为一条 Input 告知执行方 |
| 已结束 WorkItem 收到补充 | 重验 Mandate 后显式接续；失败不复活 |
| Worker 办完、失败或超时结束 | 只有未读、未答复、未交回的补充退回重评。超时以当次运行的停止原因为准 |
| 主人主动停止 WorkItem | 未读补充不退回。迟到回执只补原记录，不复活交办 |
| 并发名额已满时主人补充既有 WorkItem | 用续办名额继续，不被新派工挤掉 |
| 续办仍被容量拒绝 | 明确告知主人，输入记为拒绝，不留成待核对 |
| 外部写入结果未知 | 保留 unknown，先核对，不以新 Run 或新操作 ID 重写 |

## 12. 对话 Source 的具体接入

### 12.1 飞书

接入点位于现有普通 Lead 委派之前（`packages/24pa/src/runtime.ts:2566` 附近），并保留此前的：

- 应用、租户、主人和私聊校验。
- 持久 Inbox 与 event ID 去重。
- 帮助命令、图片、卡片和手写流程。
- 既有引用回复路由。

只有符合当前准入的新文字消息生成 `message.received` Trigger。机器人自己的出站消息不生成 Trigger。

### 12.2 微信

接入点位于现有提交普通会话之前（`packages/24pa/src/runtime.ts:2339` 附近），并保留：

- 绑定代次、主人、账号、私聊和清洁收件校验。
- 原生消息 ID、游标和重复事件处理。
- 帮助命令、未结输入核对和结果回传规则。

Trigger 身份包含绑定代次；换号或重新绑定不能沿用旧 Mandate 恢复执行。

### 12.3 后续回复

- 有明确 `MessageRoute` 的回复先走原 WorkItem／Run。
- Lead 只有在消息明确指向 WorkItem 时才 attach，不按主题相似度猜测。
- Skill 结果回传时写入原 WorkItem 关联，使后续引用可以继续，而不是变成新 Trigger 再建一份工作。

## 13. 可观察性与电脑端呈现

不增加打扰消息，把证据放在电脑端。页面回答三个问题：现在有没有需要我处理的；系统是否健康；一件事从 Trigger 到交办经历了什么。

| 内容 | 落点 |
|---|---|
| 待本人处理：分派重评、Mandate 重验、等待输入、人工核对、投递处理 | 首页总览，排在最前 |
| 交办详情：Mandate、发起入口、完成标准、全部 Trigger 和 Run | 运行记录卡 |
| Trigger 与 Decision 详情：来源、身份、正文、去向、决定、理由、Policy 版本 | 运行记录卡，从交办详情进入 |
| Run 详情：Skill 版本、输入、工具、等待、恢复、结果和投递 | 运行记录卡 |
| Source 健康：接收范围、游标、最近错误、过滤与丢弃原因 | 飞书／微信接入设置 |

- 一处一个概念；计数等于它链到的列表长度；标签写明在等谁、需要什么，不显示内部状态码。
- 健康状态不占版面，只有可处理的问题才出现。
- 浏览不启动模型、不补执行、不重试、不外部写入。以下是对应的写操作，各自带确认并记录操作人与依据：重新评估、停止、补充、接续、人工核对。

## 14. 渐进实施路线

以下四个阶段是技术设计目标。[大版本重构计划](24PA-大版本重构计划.md)另按交办核心、跨业务本体两阶段安排交付。前者已在隔离工作区实施，覆盖这里的部分阶段 1 和按项授权。正式渠道切换在两项核心联合验收后推进。[功能 PR 归属](24PA-v1-PR交付计划.md#superagent-交办核心隔离工作区规格-226)。

### 阶段 1：Routing Core + 对话分派纵线

**已实施的交办核心。** 隔离入口默认关闭。在隔离工作区启用 `PA24_ROUTER_ENTRY=1` 后，飞书主人文字消息可逐项交办。`pa24_route` 对专业 Worker 和受管业务 Skill 都按项授权，未分类动作、无法固定目标的写入和超出指定来源的查询均拒绝。兼容工具 `pa24_delegate` 共用接单事务，保留按角色授权。Worker 补充可按引用选项并带理由交回，交回后不再并入既有项。受管业务 Skill 的补充与接续在电脑端运行详情办理。

专业 Worker 接着办和有条件的重新启动一次、飞书答复按消息配对也覆盖默认路径。电脑端可查已放弃的启动、核对平台操作并按原目标补投可重试的结果通知。完整分派证据页、正式渠道迁移、后台只读 MCP 分别按各自目标验收。

**原设计范围。** 下列各项保留用于对照后续交付。

- 建立 Trigger、Eval、Decision、Mandate 和对应 Repos。
- 将 `pa24_delegate` 接入 accept 兼容 Adapter，新增 `pa24_route`。
- 打通飞书／微信私聊新工作、显式续办和 handback。
- 执行方首条输入带主人原话全文（6.1 第一步）；路由提示段、候选卡与回执文案进入 `src/prompts.ts`。
- 交回动作随受管运行挂载；提供 8.3 的按需读取页。
- 保存发起入口结果与完整分派证据。

验收重点：同一分派项重复 accept 只建一单；批量决定互不影响；引用不重复评估；handback 重评且不回流；stop 不复活；结果回发起入口；不建交办的消息有答复或去向；`pa24_route` 的接纳回执不超限。

### 阶段 2：统一 RunAdmission

- 从 TaskPlanEngine、SkillRuns、PlanTriggerRepo 收敛统一准入。
- 时间、手工、消息都关联 Trigger／Decision／Mandate。
- 收敛提交后 launch／delivery／reply。
- 收回完成标准（6.1 第二步）：`completionCriteria` 不再进入执行方提示。
- 续办排队规则：名额（含超出上限的续办名额）仍占满时，续办排队且排在新启动之前，不直接拒绝。

验收时保留旧计划的 ID、时间、投递和历史。有任务配置的计划按原预确认直接决定，同一发生窗口重复唤醒最多接纳一次。无任务配置的简报仍走原入口。各提交点重启只恢复一次，既有计划与运行回归通过。

### 阶段 3：CapabilityAccess（分两半）

**3a 收敛授权交集。** 不扩大任何权限，可与阶段 1 并行，不依赖 ADR 修订。

- 收敛 LocalToolAccess、工具挂载和 SkillRunHost 的授权交集。
- 研究留证：宿主 alpha.3 是否向插件暴露 MCP 工具的读写标注、按需加载工具的注册位置与可核对清单，结论保存到 `docs/research/`。

**3b 向后台开放只读 MCP。** 这是权限扩大。ADR-0001 的目标修订已记录（规格 2.26）；顺序是：研究留证，同步 Manticore 定稿与规格，然后开放。

- 现行基线不允许：ADR-0001 的 2026-10-07 修订「飞书接入会话与 Worker 的业务白名单不变」、2026-10-23 修订「业务 Worker 与飞书入口继续受各自业务白名单限制」，以及 Manticore 定稿「后台仅用获准业务工具、只读网页及当前 Skill 包快照内的静态资源」。ADR-0001 已于 2026-12-07 记录目标修订；2026-10-23 的「子任务不得继承……额外 MCP 权限」不在收窄之列，本设计也不让运行的子任务获得 MCP。研究留证与 Manticore 定稿同步完成前，不向后台运行新增 MCP 授权。
- 第一刀范围：任务型计划和主人明确私聊交办、Skill 契约声明过、本人逐项确认的只读 MCP。
- 听记不进第一批：Manticore 定稿明确把它排除在后台之外，录音转写内容也最敏感。
- 以 Mandate 固定精确 MCP 工具授权，完成消息或时间触发只读 MCP 的真实宿主闭环。

验收重点：未授权工具零调用；动态加载不能绕过精确清单；撤销立即生效；只读结果留痕；写工具默认拒绝。

### 阶段 4：更多 Source 与受控写入

- 先接账本已证明的日程／待办／审核／运行变化。
- 再接经公开契约核验的 Webhook、订阅或轮询。
- 逐工具开放具备幂等与核对策略的 MCP 写入。

每种 Source 独立验证稳定 ID、游标、完整性、过期、恢复和防循环；未公开的 MCP 原生业务订阅先研究，不私调宿主实现。

## 15. 总体验收矩阵

本表列出各阶段目标。隔离工作区当前的验收范围和复验命令见[第一阶段验收](24PA-大版本重构计划.md#第一阶段如何验收)。

| 场景 | 预期结果 |
|---|---|
| 新私聊请求 | Trigger、Decision、WorkItem、Mandate、Run 完整关联，结果回发起入口 |
| 同一事件重复接收或重复接纳同一分派项 | 每项只有一个 WorkItem 和一次接纳，重投不增加运行 |
| 批量分派含一项非法决定 | 其他合法项独立结算，非法项有明确拒绝 |
| 不涉及办理的提问或交谈 | 不建交办、不建 Mandate；有答复；无执行副作用 |
| Lead 的转述与主人原话不一致 | 执行方以主人原话全文为准；路由附注不扩范围 |
| Lead 临场撰写完成标准 | 执行方只按 Skill 契约或角色默认对照（阶段 2 起） |
| 引用原事项补充 | 不产生新 Eval／WorkItem，由原 Executor 判断 |
| 补充超出原 Mandate | handback 后重新评估，不擅自扩大原授权 |
| 同一 Trigger 被重复交回 | 只记一次，不得 attach 回原 WorkItem |
| Worker 办完、失败或超时结束 | 未读、未答复、未交回的补充退回原入口重评，主人主动停止不释放 |
| 并发名额已满时主人补充既有交办 | 用续办名额继续，不被新派工挤掉 |
| 主人停止后又有补充 | 不复活，不重新执行 |
| Eval 送达后连续中断、失败或到期 | 最多重排两次，未决内容转待主人处理，已接纳项不重复办理 |
| 重启时 Eval 未送达 Lead | 恢复原评估，不计评估时限，队列已有的输入不重投 |
| Eval 中 Policy 改变 | 旧 Eval 失效并重评 |
| Policy 变化涉及在途交办 | 执行方收到一条说明；无关的交办无感知 |
| 触发消息引用了文档或网页 | 内容只是输入，授权范围不变 |
| Run 中 Skill 新版本发布 | 原 Run 包快照不变，新权限不自动获得 |
| 权限撤销 | 新工具动作被阻断，历史证据保留 |
| 接单后重启 | 尚未领取提交资格的首次提交一次。已领取的按第 11.3 节核对启动，不重复接单 |
| 外部写入结果未知 | 不自动重放，先核对原对象 |
| 有任务配置的计划到点 | 沿原预确认范围直接决定，不重复请求 Lead 评估 |
| 无任务配置的简报到点 | 沿用原简报入口，不补造主人来信或变更绑定 |
| 后台使用只读 MCP | 精确工具可用，其他工具与写工具零调用 |
| 普通页面浏览 | 不触发模型、补执行、外部写入或投递 |

实施时标准命令为 `cd packages/24pa && npm run build && npm run test:unit`，并按阶段运行真实宿主 e2e 和完整 `npm test`。既有 `work-settlement`、`weixin`、`manticore-task-plan`、`manticore-skill-run` 等回归必须保持有效。真实飞书／微信账号验收单独记录，不以替身代替。

另有固定两项测试：模型可见的全部内容（工具、提示段、首条输入、资源页）对工具 schema 校验并限体积，改动即失败；拒绝与交回的理由用固定编码，逐条有对应的电脑端文案。

## 16. 明确不采用

1. **不整仓复制参考实现。** 只采用其领域与分派原则。
2. **不让消息 Source 绕过 Decision 直接执行 Skill。** 时间和手工仅因已有预确认 Mandate 才能直接准入。
3. **不把整个私聊当成一个 Thread。** Thread 是回复链；只接受显式引用／attach，不做多对多扇出。
4. **不把 Ticket 与 Executor Session 永久绑定，也不统一会话形态。** SkillRun 每次运行独立会话；Worker 型交办通常沿原生子会话继续，第 11.3 节「重新启动一次」例外。
5. **不另写 cron、MCP client、Agent runtime 或通用工作流引擎。** 优先复用宿主与现有 Module。
6. **不让 Trigger、Skill 或模型自行授权。** 权限只能来自有效 Decision／Mandate，并在调用时复核。
7. **不默认开放推断消息、机器人消息、群聊或 MCP 写入。** 从明确主人私聊和只读能力开始。
8. **不把 MCP manager 状态当业务事件。** 业务事件需要独立 Source 证据。
9. **不用裸 MCP 替代账本化业务工具。** 核心对象仍需幂等、回执和未知恢复。
10. **不让路由者改写需求。** 执行方以主人原话为准，路由注记不扩范围。
11. **不把设计目标写成已交付能力。** 后续每个阶段独立实施、回归和验收。

## 17. 术语与文档同步

2026-12-07，[ADR-0001](../adr/0001-workspace-session-boundaries.md) 增加分派授权与后台只读 MCP 两段目标修订，同步至[父规格 #1](https://github.com/benz-ai-x/dsh-24-PA/issues/1#issuecomment-7475046634)和仓库规格 2.26。原生编程子任务继续不继承额外 MCP 权限。

2026-12-12，[规格 2.26 第 23 节](../24PA-v1-SPEC.md#23-交办核心与重启恢复226)、故事 171、测试组 S38 和[产品基线](../agents/product.md)登记隔离交办核心。[术语表](../../GLOSSARY.md)补充了分派评估、分派项、交回、接着办、重新启动一次和已放弃。TriggerDisposition（触发去向）、Policy（分派策略）、routeKey（路由键）仍按设计使用。[阶段总票 #346](https://github.com/benz-ai-x/dsh-24-PA/issues/346)跟踪第一阶段。本文原有源码行号对应 `main@6d510d1`。

未覆盖的目标随各阶段登记，包括统一计划准入与后台只读 MCP。带任务配置的计划已凭预授权直接准入，后续同步 v1 规格中由顶层 Lead 唤醒并委派的旧描述。阶段 3b 仍须单独同步 Manticore「本地与后台」约束，运行记录的补充不扩大后台权限。

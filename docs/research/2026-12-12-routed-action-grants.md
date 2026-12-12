# 分派项的业务动作授权核验（#350 遗留 5）

2026-12-12，依据 [规格 2.26 §9.3–9.4](../planning/24PA-Skill-MCP-触发架构重构.md)、[#350](https://github.com/benz-ai-x/dsh-24-PA/issues/350) 和 24私助代码基线 `95d01bf`。沿用 [DSH 0.2.3-alpha.3 接口核验](dsh-0.2.3-alpha.3-适配核验.md) 中的宿主能力。本次只改 `pa24_route` 接纳项的业务动作授权，不新增平台调用、宿主接口或数据库字段。

## 接纳和调用

[`task-plan-access.ts`](../../packages/24pa/src/task-plan-access.ts) 已有 6 个只读动作和 8 个日程、待办写动作。原先 [`itemCapabilities`](../../packages/24pa/src/routing-tools.ts) 将没有来源映射的声明原样保留，导致专业 Worker 可以跨指定来源查询汇总，受管业务 Skill 也能凭声明写备忘。仅改接纳不能覆盖已持久化的授权快照。

| 对处理函数的核验 | 分派项可获授权的条件 |
| --- | --- |
| 日历目录和查询、忙闲、待办详情和列表、备忘查询沿用原只读清单。[`runtime.ts`](../../packages/24pa/src/runtime.ts) 中的等待列表、提醒状态、笔记检索只查询工作区记录 | 保留声明内的读取。日程和待办的来源查询按主人点名的来源收窄 |
| 项目进展、重复待办、提醒列表、简报列表和规划汇总可包含多个来源。[`planningFacts`](../../packages/24pa/src/digest-service.ts)、[`context`](../../packages/24pa/src/work-planning.ts) 与 [每日计划预览](../../packages/24pa/src/daily-planning.ts) 无法保证只返回指定来源 | 只在主人未限定来源时允许这些读取 |
| 日历创建、修改、取消、提醒设置及待办创建、修改、完成、取消均有固定目标映射 | 接纳时必须有主人原话依据及唯一目标。调用时核对动作效用、原消息引用区间、来源域、能力及实际请求目标 |
| 保存备忘、建提醒、采纳计划、保存草稿等会改动记录，当前分派协议没有对应的固定目标 | 与未分类动作一起拒绝。角色或 Skill 声明不会单独授予它们 |

[`authorizeWorkAction`](../../packages/24pa/src/work-authorization.ts) 在执行前重验快照，仅列出当前可用动作。旧项若把只读汇总记作写入，或写入缺少目标或原话，继续保留原快照供核查，拒绝该动作。补充消息重验角色时兼容角色声明保守标为写入、分派项核实为读取的情况，不会因此扩大旧项权限。兼容工具 `pa24_delegate`、直接调用和定时计划保持既有契约。

## 验证和边界

在 Node.js 24.22.3 上通过 `npm run build`。路由工具、按项授权、运行时、接续、提示词、工作路由和工具契约等 8 个单测文件共 225 条通过。[`superagent-routing.e2e.mjs`](../../packages/24pa/tests/e2e/superagent-routing.e2e.mjs) 在真实 DSH 0.2.3-alpha.3 Loader 和 SQLite 上 8 条通过，包含指定日历后拒绝 Worker 的 `plan_today` 和拒绝受管业务 Skill 的 `memo_save`。模型和外部平台使用测试替身，未访问真实账号。

新增业务写入需先定义授权依据与固定目标。若要在限定来源的分派项中提供汇总，相关查询须先支持按来源过滤并验证每个下游读取。

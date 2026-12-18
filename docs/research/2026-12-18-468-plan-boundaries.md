# #468 计划、Skill 与简报的迁移依据

基线为 `b3657bdc`。宿主基线 DSH `0.3.0-rc.1`，源码提交 `bb6cdc38`。关联 [#468](https://github.com/benz-ai-x/dsh-24-PA/issues/468) 与 [PR #472](https://github.com/benz-ai-x/dsh-24-PA/pull/472)。

## 契约与边界

DSH [Schedule 公开入口](https://github.com/deepseek-ai/deepseek-harness/blob/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87/packages/schedule/schedule/src/index.ts#L40-L68) 的操作以目标会话为归属。旧宿主过桥时继续使用键控请求和原归属，现代分支继续传递原生 actor 及修改时间校验。定时器可晚于发起回合结束，调度操作延续已验证的隔离租约方案。

Skill 注册、可选宿主能力、发布包和旧包的验证见 [DSH 官方接口验收](2026-12-18-468-dsh.md)。目录读取只查看仓储和 Skill 元数据。业务写入通过原工作区租约，并在执行前核对绑定或计划授权。调度、目录和执行仍使用原计划编号、版本及授权快照。

## R11 调用方迁移

| 原职责 | 目标 | 调用方与清理 | 保留依据 |
|---|---|---|---|
| Runtime 的简报目录和运行记录拼装 | `DigestPlanCatalog` | 面板 digests 直接读取，清除旧 Runtime 和执行服务中的目录实现 | 工作区绑定、原计划编号、旧版三条记录和新版实际运行 |
| Runtime 的调整、改 Skill、语音、立即运行及监督 | `DigestPlanCommands` 和 `DigestService` | 面板四个旧动作与后台监督均迁移，清除各自 Runtime 业务入口 | 相同 RPC、相同租约、同一宽限期、同一条计划 |
| Runtime 中注册、导入检查、包操作、业务 Skill 目录快照 | `WorkspaceSkills`、`SkillCatalog`、`SkillManagement` 和 `SkillPackages` | 面板、宿主启动、应用刷新和交办入口都通过对应模块，清除原目录业务与变更入口 | 宿主未挂载时降级、来源和权限、快照版本与旧包格式 |
| Runtime 对计划从宿主消息准入与执行快照复核 | `TaskPlanEngine.preStep` 和 `plan-run-access` | 宿主仍经 Runtime 核对微信来源与当前会话，模块核对原生计划内容、执行证据及记录 | 结果未知时复核原定时和原回执，重复触发不重新接纳，暂停不影响已接纳的运行 |
| 临时与常规定时桥接 | `schedule-bridge` | 简报与会前准备复用同一宿主桥，不保留原 Runtime 调度适配 | 会话键、现代方言和老方言的身份兼容 |
| Runtime 对面板计划提交和投递处理的入口 | `TaskPlanService.submit` 和 `PlanResults.change` | 面板直接使用对应服务，移除旧 Runtime 入口 | 切区租约、激活与立即运行互不混淆，失败仅重试原投递 |

## M05 共享计划识别

`listMorningPlans` 是桌面续办、引导和晨报预览共用的只读入口。类型判定继续由原计划时间、历史业务类型和已管理 Skill 确定。回收计划不参与检查，历史固定模板保留原绑定，微信远程范围仍走单独的授权判断。

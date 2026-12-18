# #470 角色、候选回执与受限运行档案

第二批基线为合入第一批后的分支头 `549828471c89ed099def9d66908beb395695f4d5`。此处记录 R09、R13、M04、R14；单项验证的临时提交与第二批最终整体验收分别登记。业务目标见 [#470](https://github.com/benz-ai-x/dsh-24-PA/issues/470)、[交办核心与重启恢复](../24PA-v1-SPEC.md#23-交办核心与重启恢复226) 和 [工作区和会话边界](../adr/0001-workspace-session-boundaries.md)。

## 依据与实现

- 七个内置角色的完成标准和真正的 brief 归角色契约。展示副本可以修改，原角色 ID、persona、brief、排序后的动作列表继续生成同样的 SHA-256 历史指纹。分派范围由交办授权模块收窄。挂载取当前有效角色和原交办工具上限；SQLite 的原生扩展工具与记忆调用在实际派发前再次读取工作区、交办和授权。业务动作沿已有动作级拒绝记录，交回沿原控制路径。真实宿主依据为 DSH `0.3.0-rc.1` 的 [NativeToolRegistry](https://github.com/deepseek-ai/deepseek-harness/blob/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87/packages/core/tool-registry-native/src/index.ts) 与[工具执行事件](https://github.com/deepseek-ai/deepseek-harness/blob/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87/packages/core/tools/src/events.ts)。
- 资料与纪要分别拥有候选选择和版本核对。候选的原渠道、对象、参数与旧回执格式由业务规则解释。原资料采用登记和链接的同一事务；通用执行器仍负责记账、认领、发送及未知结果。命中旧已接纳回执只补记原对象。原回执不足时等待核对。沿用已验证的 [P1 候选渠道恢复契约](2026-10-20-P1候选渠道恢复研究.md) 和[会议资料与单项行动](2026-12-13-会议资料与单项行动.md)。
- SQLite 的受限判定用于列表、搜索与计数、导出、详情、面板工作和出站列表、控制回放。固定目标的登记和已保存资源权限进行被动核对。日程有已核实读取与宿主拒发时，即使没有出站记录也只显示元数据。拒发工具、状态和原短码保留，原参数与投递对象留在业务账本。资料原件凭证缺失时，同一关联运行和搜索也不显示原标题或正文。
- 计划业务提供发生依据和当前可显示的读取摘要。来源缩减后，已保存计划结果在关联交办、执行记录、应用分页和导出中按同一边界处理；模型文本、原参数和投递内容仍可用来核对原账本。历史授权仅用于说明当时状态。当前执行以实时授权、原工作区及原对象为依据。

## 定向验证

| 内容 | 隔离测试及观察 |
| --- | --- |
| R09 角色与权限 | 临时提交 `1a8fb4b23ee9660863f31eb8516ced775698cc9e` 的 prompts 30 通过；work-authorization、routing-revocation、routing-authorization、routing-tools、worker-run 合计 379 通过、30 跳过。修改七组展示文案，角色指纹及完成契约保持相同；实际 brief 变更会改变指纹。 |
| R13 候选与恢复 | 临时提交 `f799d6bf48f6b8d79feb5e559e81610d05f6b719` 的 candidate-recovery、note-publication-recovery、manticore-materials、knowledge-actions、meeting-material、source-write-proof、channel-reliability 共 226 通过、73 跳过。飞书和企微的日程／待办、换默认目标、保存中断、旧格式和批准版本分别检查同一原操作编号、原对象和一次平台写入。 |
| M04／R14 档案 | accepted-plan-history、calendar-read-result、run-history、routing-revocation、routing-receipts、worker-run、skill-run-settlement、plan-occurrence-evidence、plan-read-summary、panel-rpc 共 149 通过、48 跳过。分别覆盖来源移除、撤权后重放、无出站拒发、原听记凭证缺失以及搜索、分页、导出与诊断。读取核对期间的外部模型、写入和投递为零。 |
| 真实 Loader／Session | 临时提交 `86e3aa85c8fc393e671bfec4d76e355663aa5af2` 的制品 SHA-256 为 `0232e3fcfe855b9620acdaa39b0abd1510f6d5a82aca7e27f82b102bdcc0ddf3`。superagent-authorization-recovery、calendar-read-result、plan-occurrence-evidence 共 12 通过。先挂载记忆工具再撤权，原始日程写入恰好一次，后续记忆工具为拒发回执，仍只有同一运行。S48 删除原「团队日历」登记前完成同一原生日程、原发生和重跑核对；删除后，从运行详情、原交办、应用分页和导出均无法读取旧结果，已保存结果仍在 SQLite。回放和查阅产生的新模型与 CLI 请求均为零。 |

在包目录执行 `npm run build -- --noUnusedLocals --noUnusedParameters` 与 `npm run test:sqlite -- tests/unit/<表中用例>.test.mjs`。真实宿主三文件由 `npm run test:sqlite -- tests/e2e/{superagent-authorization-recovery,calendar-read-result,plan-occurrence-evidence}.e2e.mjs --maxWorkers=2 --minWorkers=1` 执行。环境使用 DSH CLI `0.3.0-rc.1`、同版本官方连接器和独立 SQLite。宿主的 Loader、Session、调度、工作业务账本及文件观察均为真实路径，模型、飞书和企微平台使用受控替身。实际平台账号未纳入本轮。

受限类型标识用于中英文工作档案标题与进展。桌面组件、运行档案与采纳计划历史的合计结果为 92 通过、18 跳过。

上述独立变更将 Runtime 从 6,465 减到 6,122 行，跨层静态依赖从 364 减到 351，循环保持 0。生产总行数为 62,463，Runtime 的直接仓内依赖为 143。最终架构目标核对仍依据第二批整体候选，完整面板与工具调用方计入总数。

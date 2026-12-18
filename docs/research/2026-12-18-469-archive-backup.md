# 24私助归档准备、备份与恢复（#469 · R16 / R17）

2026-12-18，基线为 [#468 的 4f40333a](https://github.com/benz-ai-x/dsh-24-PA/commit/4f40333a)。在隔离副本核对 DSH 0.3.0-rc.1、Node.js 26.13.1 与 SQLite。操作边界沿用[备份恢复指南](../Manticore-备份恢复.md)。

## 主机归档契约

DSH 的 [WorkspaceRegistry.archiveSession](https://github.com/deepseek-ai/deepseek-harness/blob/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87/packages/workspace/workspace/src/index.ts#L451-L490) 默认先检查 `workspace/session-activity`，存在活动就拒绝归档。显式 `stopActivity` 时先保存归档状态，再通知提供方停止。原生 [Schedule](https://github.com/deepseek-ai/deepseek-harness/blob/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87/packages/schedule/schedule/src/index.ts#L344-L366) 从持久记录枚举活跃计划，收到停止事件后在[串行队列中删除](https://github.com/deepseek-ai/deepseek-harness/blob/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87/packages/schedule/schedule/src/index.ts#L790-L812)。24私助负责归档前的清点、按确认停止和回读。会话最终能否归档由宿主核对，插件不会代替宿主归档。

## 调用方和保留边界

| 旧版 Runtime 职责 | 迁入位置及调用方 | 保留的契约 |
| --- | --- | --- |
| `maintenanceArchiveCheck`、`maintenanceArchiveExecute` | [工作区维护](../../packages/24pa/src/maintenance.ts) 共用清点，执行后按相同条件回读。[工具](../../packages/24pa/src/tools.ts) 继续提供 `archive_check`、`archive_execute` | 保留原有清单结构。明确 `confirmStop` 才停止，批量停交办时不补位，结清补充输入。原生计划按原版本和回执处置，外部提醒与审核催办还需 `stopRules`，部分失败分项显示 |
| `maintenanceTool` | `pa24_maintenance` 直接进入 `maintenance.tool`，健康读取复用 `maintenanceHealth.report()` | 沿用工作区执行租约、当前角色判断、工具名和动作名。归档执行及备份相关操作仅限当前本地24私助会话，操作者取实际会话 |
| `maintenanceBackupCreate`、`maintenanceBackupVerify`、来源目录与凭据引用组装 | 工作区维护组装备份上下文，交给同一个[备份服务](../../packages/24pa/src/backup-service.ts)。[面板](../../packages/24pa/src/panel.ts) 只查 `backups` 和 `backups.detail` | 创建由本人在本地会话发出指令。保留原请求号、稳定重放和冲突拒绝。校验用临时目录，恢复演练还需预览令牌、明确确认及全新隔离目录 |
| 工作区启用与重启 | [Runtime](../../packages/24pa/src/runtime.ts) 只在绑定生命周期调用 `assertLiveWorkspace` 和新仓储的 `backups.interrupted()` | 在新工作区生效之前排除恢复副本，将缺少完成凭据的记录标成中断，不自动重做 |

原有五个方法及调用已从源码、测试和走查脚本删除。保留 `externalPgReminders` 等外部字段名。投递只统计 `pending`、`sending`、`unknown`，复用健康仓储的[完整账本计数](../../packages/24pa/src/repo/health.ts)。归档不再以最近 200 条投递、50 条审核催办或 10,000 个交办的显示上限判断是否尚有待处理事项。

## 兼容与定向复验

[备份生成与校验](../../packages/24pa/src/backup.ts)、[隔离复制](../../packages/24pa/src/backup-restore.ts)和备份服务直接使用 [hash](../../packages/24pa/src/util.ts)。文件按原始字节计算 SHA-256，预览和请求仍按原 `canonical` 顺序编码。三处均已去掉对手写识别摘要的直接引用。

- 用基线服务创建含全部 256 种字节的格式 4 备份，用新服务重放同一请求，命中同一条记录。前后预览令牌一致，旧令牌能准备新副本，附件逐字节相同。隔离夹具只提供本地文件操作，原生会话显示未检查。
- [恢复测试](../../packages/24pa/tests/unit/backup-recovery.test.mjs) 模拟不带执行隔离标记的格式 3 快照，独立计算清单摘要并核对源清单原样保留、账本通过、二进制附件可恢复，新副本仍拒绝普通绑定。格式 2 SQLite DB/WAL 仍拒绝通过一致性认证。
- [维护测试](../../packages/24pa/tests/unit/maintenance.test.mjs) 在 207 条投递的前 7 条混入不同状态，最近 200 条均为已发送，仍识别 3 条未决项。52 条审核提醒含 50 条待办、1 条暂停、1 条已发送。取消与默认选择都保留提醒，明确选择停止后只取消前 51 条。另核对 Worker 不得冒充本人、缺确认不创建演练记录、切换等待原回执、旧会话与旧面板令牌失效。
- [跟进与历史规则](../../packages/24pa/tests/unit/followup-lifecycle.test.mjs)和[工作区归属](../../packages/24pa/tests/unit/runtime-ownership.test.mjs)直接走迁移后的维护工具，核对外部提醒部分失败、未知发送、停止与续办。既有 [F12](../../packages/24pa/tests/e2e/f12.e2e.mjs) 和 [Manticore 联合备份](../../packages/24pa/tests/e2e/manticore-backup.e2e.mjs) 覆盖真实 Loader 和 Session，其结果按 PR 最终提交单独记录。

首次在隔离副本的 `packages/24pa` 运行以下定向检查。构建通过。SQLite 测试共 8 个文件，100 项通过，45 项跳过，无失败。

```sh
npm run build -- --noUnusedLocals --noUnusedParameters
npm run test:sqlite -- tests/unit/{backup,backup-recovery,backup-session-references,backup-panel,runtime-ownership,followup-lifecycle,maintenance-health,maintenance}.test.mjs
```

### 补验归档期间的发送回执

在 `e3142d38` 上加并发用例，复现暂停计划期间已记为 `sent` 的一次性催办被归档改为 `canceled`。修复后，先停交办和计划，按本人选择处理外部规则，再列出活动催办。[审核催办仓储](../../packages/24pa/src/repo/notes.ts) 在同一条更新语句中按编号和 `pending`、`paused` 状态核对，仅返回实际取消的编号。逐项异常仍单列。

在隔离 SQLite 中分别让一条催办在等待计划暂停时发送、另一条在读完活动清单后发送。两条都保留 `sent`、原发送时间和次数，剩余一条待办改为 `canceled`。归档回读无剩余催办，停止数为 1。重新严格构建通过，以下定向检查共 3 个文件，7 项通过，86 项跳过，无失败。

```sh
npm run test:sqlite -- tests/unit/{maintenance,runtime-ownership,followup-lifecycle}.test.mjs -t '归档|维护写入|备份保存'
```

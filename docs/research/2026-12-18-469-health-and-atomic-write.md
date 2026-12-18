# #469 安装、健康与文件替换

2026-12-18。对照首票实现头 `4f40333a`，使用 DSH `0.3.0-rc.1`（源码 `bb6cdc38`）与隔离 SQLite。R16 保持 Manticore 的维护与健康约定，普通读取显示保存的证据，主动核验和业务执行仍有各自入口。

| 原 Runtime 职责 | 迁移位置 | 调用方与保留行为 |
|---|---|---|
| 安装与组件判定 | `installation.ts` 的 `InstallationStatus` | 安装 RPC 与应用页共用组件识别。继续支持未绑定安装、恢复原目录、拒绝旧工作区、SQLite 在途计数及 Loader 组件状态。 |
| 健康快照和主动检查 | `maintenance-health.ts` 的 `snapshot`、`check`、`checkLocal` | 健康 RPC 和 `ConnectionHealth`。快照在原工作区读租约内取得一次证据，与应用页共用账号接入判断，避免再次加载应用页及无关的计划、资料、消息和例程。保持版本核验和 SQLite/历史 PostgreSQL 回执差异。主动检查沿用范围验证、原工作区租约与串行闸。 |
| 维护报告和视觉路由 | `MaintenanceHealth.report`、`visionRoute` | 面板、维护工具与 `pa24_connection`。保留能力范围、投递全量计数和延时样本、ISO 时间、受管预算入口及旧诊断文案。保留持久证据，日历状态读取已保存观察。诊断模块对本地日历读取故障复用既有脱敏。 |
| 就绪汇总和 CLI 供给说明 | `readiness.ts`；`source-config.ts` 提供复用的企微启用判定 | 首屏快照、维护报告、飞书帮助消息。旧 readiness 项目 ID、版本、默认或具名 profile 和退化状态保持。自身只读供给事实。 |
| 普通 JSON 覆盖与工作区初建 | `runtime-json.ts` | 角色登记和正常工作区记录使用现有 DSH 原子替换。首建继续用同目录独占临时文件和硬链接预留，保留其他创建者的记录。 |

原安装、快照、主动检测、维护报表、就绪与视觉路由方法和内部业务实现已从 Runtime 删除，调用方直接调用目标模块。Runtime 提供宿主、当前归属和业务仓储装配。

M10 只替换 `memory-audit-pending.json` 预写和永久清理中的修订快照、审计日志覆盖。三个调用显式使用 `0600`。DSH 可能重建失败前已消失的父目录，此时用 `0700`。权威 `memory.json` 仍使用 DSH 文件服务的首次创建或按版本替换。意图、权威文件、审计回读及清除旧版本的顺序沿用原实现。

R19 的 `roles.json` 和已提交 `workspace.json` 使用同一已发布替换函数。原子替换的机制为同目录 `wx` 临时文件、重命名、失败清理。Windows 瞬时重命名失败有界重试。独占初建、持久账本、凭据与需要刷盘的写入保持原路径。依赖 `@deepseek-ai/dsh-atomic-write` 纳入发布清单并锁在目标宿主版本。

DSH 依据见 [原子替换](https://github.com/deepseek-ai/deepseek-harness/blob/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87/packages/util/atomic-write/src/index.ts#L65-L96)、[宿主文件条件写入](https://github.com/deepseek-ai/deepseek-harness/blob/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87/packages/fs/fs/src/index.ts#L283-L300)及 [CLI 注册契约](https://github.com/deepseek-ai/deepseek-harness/blob/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87/packages/connector/cli-account/src/index.ts#L53-L66)。

## 定向核对

- 实施前，在只包含 #468 M08/M09/D03 的隔离候选上跑维护、安装、接入、诊断和记忆 9 文件，112 项通过、1 项历史 PostgreSQL 条件跳过。
- 实施后的隔离源码通过 `tsc --noUnusedLocals --noUnusedParameters`。
- 使用真实 DSH Loader、隔离 SQLite、已锁定官方连接器及平台替身，`vitest run tests/e2e/{manticore-health,installation}.e2e.mjs --maxWorkers=2 --minWorkers=1` 共 6 项通过。实际观察到未绑定检查、同实例补装续办、普通刷新无外部动作、主动核验覆盖范围、配置变更及账号身份变化阻断旧操作。
- SQLite 定向单测 12 文件共 142 项通过、4 项原有条件跳过。运行 `vitest run tests/unit/{maintenance-health,installation,read-access,feishu-setup-panel,diagnostic-redaction,vendor-cli-runtime,lark-profile,memory,memory-lifecycle,runtime-json,workspace-start,workspace-activation}.test.mjs --maxWorkers=2 --minWorkers=1`。实施时单独观察了健康快照的读取次数。常规回归核对只读不探测不写证据、并发初建只成功一次、失败替换后没有临时文件、记忆审计在重命名前为 `0600`，以及清理中断后按权威记录恢复。安装失败注入改到实际硬链接边界，验证恢复仍经过正常入口。
- Spec 复查发现，单独登记企微日历且默认渠道均为飞书时，原能力摘要在重启后会把已持久化的企微故障显示成「尚未执行接入检查」。能力摘要现与详细证据使用同一次健康快照，读取有时间的 `wecom` 范围记录。原故障显示错误，旧配置证据显示已过期，缺实际记录时保持未检查。SQLite 回归先走实际只读检查，再停宿主并绑定同账本，核对摘要和保存的故障一致。随后更改时区，核对旧证据与故障记录仍可追溯且不再显示为当前。两次读取均只取得一次快照，没有 CLI 调用、探测、证据写入或待发。严格 TypeScript 编译通过，`vitest run tests/unit/{maintenance-health,read-access}.test.mjs --maxWorkers=2 --minWorkers=1` 共 6 项通过、1 项原有条件跳过。
- 体验模式保存的业务模式说明与 CLI 实际诊断分别展示。单独登记企微日历后显式运行接入检查，真实 CLI 启动失败仍显示该故障。运行模式说明保留在详细证据中，英文的部分状态只说明完整访问尚未确认。

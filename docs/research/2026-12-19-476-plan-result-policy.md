# #476 计划结果通知策略迁移基线

固定基线：`ad445836e7d761a0e8c0a48ab1c367c713c97d52`（PR #479 合并后的 `main`）。目标来自 Issue #476：把 `PlanResultRepo` 中的通知意图交给计划结果业务，保留原事务、去重键、渠道、收件人和恢复语义。

## 当前调用方与职责

| 调用方 | 当前路径 | 必须保留的行为 |
| --- | --- | --- |
| 周期对账 | `PlanResults.reconcile` → `PlanResultRepo.reconcile` → `settlePlan` | 扫描未结算计划，逐计划事务结算，过期处理和投递状态刷新。 |
| 新触发准入 | `TaskPlanEngine` / `openPlanContinuation` → `PlanTriggerRepo.admit` → `settlePlan` | 在新触发前结算连续失败，第三次失败后拒绝新运行，事件与运行同事务。 |
| 投递执行 | `OutboxDelivery` → `PlanResults.prepareSend` → `PlanResultRepo.delivery` | 原计划、通知、媒体、目标、有效期、静默和身份复核。 |
| 回退与补投 | `PlanResults` → `PlanResultRepo.redirect` / `repair` | 原通知、原 Outbox、原收件身份和回执；未知结果不新建第二条投递。 |

当前 `PlanResultRepo.settlePlan` 同时决定完成、变化、仅异常、连续失败暂停、本人停止与受阻，并在 `notice` 内生成通知编号、正文、语音、微信拆段、Outbox 键和有效期。仓储因此同时掌握事务与通知业务。

## 目标接口

- `plan-results.ts` 提供 `planResultBusiness`：根据计划和运行生成 `PlanSettlement` 与 `PlanNoticeIntent`。
- `PlanSettlement` 表达结果结算、成功基准、失败次数、暂停原因及需要通知的类型；不包含 SQL。
- `PlanNoticeIntent` 表达通知编号、状态、原因、固定目标，以及每个文本／语音组件的去重键、正文、分段、关联和有效期。
- `PlanResultRepo` 接收该业务定义，在同一事务内锁定计划和运行、插入结算、更新失败与暂停状态、按原键写入通知和 Outbox，并刷新投递投影。
- `PlanTriggerRepo.admit` 接收同一业务定义并传给结算仓储，避免新触发与周期对账出现两套策略。
- `PlanResultRepo.delivery` 只返回持久事实；`PlanResults` 负责判断旧处理通知是否已失效，执行层继续负责投递前复核、平台回执和受控补投。

仓储不再导入 `spoken-result` 或 `weixin-binding` 来生成业务内容。业务定义是计划结果模块的内部接口；SQLite／PostgreSQL 仓储是同一接口的持久化适配。现有 `PlanResults` 行为测试继续通过业务接口验收，直接调用仓储的测试改为传入同一业务定义。

## 兼容边界

- 保留 `plan-result-<fingerprint>` 通知编号、`:text` / `:audio` / `:segment:<n>` 去重键、回退键和原通知关联。
- 保留完成、按变化通知、仅异常、最终失败、连续三次失败暂停、本人停止、受阻、无收件人与零通知的分支和文案。
- 保留语音正文生成、微信分段编号与顺序、有效期、免打扰、明确未送达后的飞书回退及沿原回执补投。
- 保留结算与通知写入的事务边界、并发重放去重、历史计划重开和迟到回执处理；未知送达不创建第二条投递。
- 不修改数据库 schema、计划版本、收件身份或外部平台权限。

## 验收映射

| #476 验收 | 验证方式 |
| --- | --- |
| 完成、变化、仅异常、失败、暂停、停止、受阻、无收件人 | 现有 `plan-results`、`plan-occurrence-evidence` 等 SQLite 场景；核对计划版本、通知编号、Outbox 键和语音文本。 |
| 结算与通知事务、注入失败、恢复、并发重放 | 增加通知写入失败回滚用例；复用并发结算、历史计划重开及迟到回执场景。 |
| 飞书语音、微信拆段、有效期、静默、回退和补投 | `plan-fallback`、`plan-delivery-guards`、`accepted-plan-delivery`、`weixin-plan-delivery`、`manticore-plan-delivery` 等。 |
| 真实 DSH Loader／Session | 计划结果、微信投递、周期计划及恢复相关 e2e；未知送达只核对原操作。 |
| 依赖方向与双轴审查 | 固定基线与最终头，复算仓储业务依赖、实际调用方和静态循环，完成 Standards／Spec 审查。 |

先跑定向单元与真实宿主测试，再执行完整 SQLite 单测和全量回归。外部模型与平台使用受控替身，真实平台效果单独列证据边界。

## 实现与定向验证

生产与测试内容对应提交 `ca6b54f352432e0fb11e2d836e0a1872f128007c`。命令均在 `packages/24pa` 执行，宿主测试另设置 `DSH_BIN=/Users/pc2026/DSH-Space/deepseek-harness/apps/cli/lib/bin.js`、`PA24_E2E_STORE_DIR=/Users/pc2026/DSH-Space/dsh-24-PA/.pnpm-store`、`PA24_E2E_OFFICIAL_CONNECTORS=0.3.0-rc.1` 与 `npm_config_offline=true`。

- `PlanResults.reconcile` 和 `TaskPlanEngine`／`openPlanContinuation` 两条路径均传入同一个 `planResultBusiness`。仓储不再生成通知正文、语音或微信拆段；`PlanResults` 负责旧处理通知失效判断。
- `npm run build -- --noUnusedLocals --noUnusedParameters`：通过。
- 定向单元命令：`npm run test:sqlite -- tests/unit/plan-results.test.mjs tests/unit/plan-occurrence-evidence.test.mjs tests/unit/plan-fallback.test.mjs tests/unit/plan-delivery-guards.test.mjs tests/unit/accepted-plan-delivery.test.mjs tests/unit/backup-recovery.test.mjs tests/unit/task-plan-service.test.mjs tests/unit/plan-lifecycle.test.mjs tests/unit/plan-read-summary.test.mjs tests/unit/task-plan.test.mjs tests/unit/plan-panel.test.mjs tests/unit/weixin-send-guards.test.mjs --fileParallelism --minWorkers=1 --maxWorkers=2`，12 文件 163 项通过、104 项按条件跳过。
- 新增事务用例在通知写入处注入失败，确认结算、失败计数、通知和 Outbox 全部回滚；恢复后同一运行只结算一次。
- 真实 DSH RC1 定向宿主命令：`npm run test:sqlite -- tests/e2e/manticore-plan-delivery.e2e.mjs tests/e2e/weixin-plan-delivery.e2e.mjs tests/e2e/plan-occurrence-evidence.e2e.mjs tests/e2e/plan-budget-wake.e2e.mjs tests/e2e/f09.e2e.mjs tests/e2e/f16.e2e.mjs tests/e2e/superagent-manual-recovery.e2e.mjs --fileParallelism --minWorkers=1 --maxWorkers=2`，7 文件 42 项通过、零跳过。覆盖语音、微信分段、回退、补投、历史计划、周期触发和未知回执。
- `npm run preset:check`、`node --check client.js`、`node ../../scripts/check-readmes.mjs`、`node scripts/secrets/scan.mjs --paths .`、`git diff --check`：通过。

## 依赖与代码量观察

- `PlanResultRepo` 的生产依赖由 `plan-fallback`、`spoken-result`、`util`、`weixin-binding`、`outbox` 收口为 `plan-fallback`、`util`、`outbox`；通知内容相关依赖现由计划结果业务持有。
- `TaskPlanEngine` 直接调用同一计划结果业务，`PlanTriggerRepo` 仅接收业务接口，编译后不新增通知业务实现。
- Runtime 直接仓内依赖维持 101；全部 281 个生产 JavaScript 模块静态循环为 0。
- 生产 TypeScript 与 client.js 总行数 64,238 → 64,323，净增 85 行，仅作观察。

## 双轴初审与清偿

- Standards 指出通知种类、抑制原因和附加正文形成数据分组。现以 `PlanNoticeDecision` 整体传递，不再拆成位置参数。
- 单元测试新增精确断言：`plan-result-<fingerprint>` 通知编号、`:text` / `:audio` Outbox 键、`Skill 版本` 与运行编号正文，以及语音正文。
- 回滚注入改为包装 `withTransaction` 并在每个事务结束后恢复 mock，SQLite 与 PostgreSQL 共用同一故障路径。`npm run test:postgres -- tests/unit/plan-results.test.mjs --fileParallelism --minWorkers=1 --maxWorkers=1`：22 项全部通过。
- 真实 DSH 场景以 SQLite 原生触发器在通知插入时注入失败，并通过第二次实际运行明确捕获 `NOTICE_WRITE_FAILED`，证明故障进入写入路径。比较故障前后账本基线：结算、通知和 Outbox 均无新增，成功基准未推进；解除触发器并重启后，同一运行只新增一份通知和一次模型请求。`manticore-plan-delivery.e2e.mjs` 三个场景全部通过，定向宿主合计七文件 42 项通过。
- 测试套件增加 `afterEach(() => vi.restoreAllMocks())`，避免失败时外层事务 mock 残留。微信回退场景另精确断言 `:text:segment:0`、`:text:segment:1`、`:text:segment:2` 三个 Outbox 去重键，顺序与回退行为不变。
- 最终全量复验命令：`npm run test:sqlite -- --fileParallelism --minWorkers=1 --maxWorkers=2 --testTimeout=900000`。295 个文件通过、4 个按条件跳过；4,854 项通过、594 项按条件跳过，总耗时 1,550.91 秒。`f13` 以 3.45 秒通过，S61 以 37.05 秒通过。首轮 `f13` 工具结果等待超时为资源敏感型波动，隔离复跑 3.51 秒通过；最终全量已确认。
- Standards 与 Spec 复审均通过：无生产缺陷、范围扩张、代码异味或剩余验收缺口；复审头为 `ca6b54f352432e0fb11e2d836e0a1872f128007c`，结论回写 PR #480。

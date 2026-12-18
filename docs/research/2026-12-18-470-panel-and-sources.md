# #470 面板请求和来源核验边界

以第一批合并后的 `54982847` 为本次受控对照。沿用 DSH `0.3.0-rc.1`、桌面和隔离 SQLite。

## 协议与调用关系

面板仍通过 DSH Connection 的本地授权路由接收请求。55 个端点和 42 个动作保留旧协议值。端点登记区分查询、显式预检和操作。查询登记只接收各业务的读取面。任务中心的 17 个入口分别绑定计划、Skill 和运行的实际服务，4 个主动预检不进入历史及目录查询接口。运行预览、接入样本和新应用理解属于显式交互，可能核验当前授权、准备会话或使用受管模型。保留桌面、配置和接入流程各自获取执行租约的顺序。

| 入口 | 现有业务所有者 | 工作区检查 | 允许的行为 |
|---|---|---|---|
| `home`、`todos`、`sources`、`calendar` | `SourcePanelReads` | 读租约内核对可选绑定，保留旧客户端无绑定入参的读取 | 读存量投影和保存的诊断证据。首页另读待审、计划与运行摘要、当前工作计划。 |
| `todos.verify`、`source.check`、`calendar.verify` | `SourcePanelVerification` | 执行租约内必查明确绑定，再核对注册来源及所需读权限 | 显式读取当前平台事实，记本次核验和更新投影。保持平台写入和接纳路径独立。 |
| `ontology.act` 历史与核验 | 同上，按原四种固定动作转交 | 校验入站绑定及原工作区对象引用 | 兼容 `todo_history`、`calendar_history`、`todo_verify`、`calendar_verify` 的分权与返回形状。 |

原 Runtime 的七条面板业务方法和 `panelSource` 已移除。两个来源服务共享工作区身份约束，各自只能调用所需的存量或主动能力。SQLite 延用原 ontology 校验，历史 PostgreSQL adapter 仍走其原业务路径。认证、归档、备份和原生工具的持久边界沿用第一批。

## 定向核验

- `tsc -p packages/24pa/tsconfig.json --noUnusedLocals --noUnusedParameters` 无报错。
- `tests/unit/panel-inventory.test.mjs` 独立固定旧 55 个端点和 42 个动作的值，逐条从注册后的 HTTP Request 核对到实际业务方法。校验独立租约路径、来源核验从动作入口到原业务、未知路由与动作拒绝。
- `tests/e2e/manticore-health.e2e.mjs` 新增真实 DSH Loader 场景，绑定同一 SQLite 工作区，核对四条存量请求的 CLI 调用零增量。三个主动入口调用受控平台读接口。重启取得新绑定后，七条旧请求全部拒绝。模型及平台仅用受控替身。

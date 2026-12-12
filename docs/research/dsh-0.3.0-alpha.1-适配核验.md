# 24私助 0.3.0-alpha.1.1 与 DSH 0.3.0-alpha.1

2026-12-12，跟踪 [#367](https://github.com/benz-ai-x/dsh-24-PA/issues/367)。本次升级以 [#365 合并提交](https://github.com/benz-ai-x/dsh-24-PA/commit/b7ea817ab65e7504084d928830081a8886c9b2a3) 为起点。宿主按 [dsh-v0.3.0-alpha.1](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-alpha.1) 核对，源码提交为 `741a7ae1a5`。

## 选择版本

| DSH | 24私助 | npm 通道 |
| --- | --- | --- |
| 0.3.0-alpha.1 | 0.3.0-alpha.1.1 | `dsh-0.3.0-alpha.1` |
| 0.2.3-alpha.3 | 0.2.3-alpha.3.4 | `dsh-0.2.3-alpha.3` |

旧包的 `engines.dsh` 精确限定旧宿主。[Profile 加载器](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-alpha.1/packages/boot/app-boot/src/profile.ts) 会检查兼容性。新包对齐宿主、Schedule、Web App 和共享依赖，继续精确匹配宿主。已用的官方连接器、研图、MCP 客户端及两个子代理也应与宿主一起升级。原有 Profile 保留补丁、启用顺序及构建审批。升级前应按[升级与健康检查](../24PA-初始化指南.md#升级与健康检查)完成停机备份和恢复核验。

## 运行契约

- [基础组合](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-alpha.1/packages/bundle/base/cordis.patch.yml) 默认装配 JSONL 持久化和 `dsh-session-data-persisted`。后者向投影服务提供 `sessionData`。隔离工具测试要先装配它，再注册投影、系统提示、工具和原生工具注册表。Web 实例已由宿主负责装配。
- [Web 预设](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-alpha.1/packages/bundle/web-app/presets/standard.patch.yml) 中的标准预设与上一基线相同。24私助预设重新生成后只有版本注释变化。保留单一预设、真实父会话及各入口的权限边界。
- 从上一发布包升级时，SQLite 业务账本首次绑定由 37 升到 39。[迁移 38、39](../../packages/24pa/src/db.ts) 增加分派与授权记录、关联字段和查询索引。宿主会话沿用 JSONL v4。新分派入口默认关闭。若要回退，应先核对升级后的新增业务并一并恢复匹配的宿主、插件、工作区、账本和会话。
- 已在旧宿主运行的交办可能在升级后继续办理。交办恢复仍要核对原运行、授权和外部操作回执。第二阶段新增的对象查询保留工作区归属核验。

## 验证范围

先行兼容包以同一主干代码构建。Node 24.22.3 下，SQLite 范围通过 2,130 项单元测试，另有 548 项跳过。真实宿主通过 307 项端到端测试，包括旧版升级、Worker 启动及恢复、官方连接器共载、原计划投递和跨对象证据。独立桌面浏览器从侧栏打开工作区，五个页签可见，能够进入本地对话。平台写入使用替身。

Linux arm64 实例的原生读取器在新旧宿主下分别检查同一份联合备份，七项隔离检查均通过。JSONL v4 会话无在用或历史缺失，演练未启动业务消费者。SQLite 副本两次执行迁移后均为 39，归属、原有业务行数与完整性检查通过。线上替换前后保持入口会话、工作区、接入模式和原有投递状态。此次没有执行生产回退。

以上为先行兼容性依据。正式候选包的回归、双轴审查、合并提交、制品摘要、发布指针与正式包安装结果另在 [#367](https://github.com/benz-ai-x/dsh-24-PA/issues/367) 逐步登记。外部服务授权、真实收发及手写样本评测需要各自的验收证据。

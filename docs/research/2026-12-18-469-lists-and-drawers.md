# #469 · 工作区列表及抽屉

记忆、备份与 Skill 目录通过各自 RPC 读当前工作区。三处都保留相同查询最近成功数据，刷新中或失败后标明来源，换工作区或查询范围先隐藏旧值。Skill 目录的错配响应继续忽略。记忆和备份保留各自错配提示，备份保留五秒轮询，Skill 保留页码与下载提示复位、详情和文件的独立防迟到验证。

运行详情以关闭按钮为初始焦点，来源设置以标题为初始焦点。统一在插件内部处理键盘边界和回焦。Esc 只由最上层抽屉处理，来源草稿仍须本人决定是否丢弃。参考 DSH 0.3.0-rc.1 的[第三方页面接入约定](https://github.com/deepseek-ai/deepseek-harness/blob/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87/packages/preset/agent-preset/skills/dsh-doc/references/practices.md#L33-L39)和[原生弹层实现](https://github.com/deepseek-ai/deepseek-harness/blob/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87/packages/client/ui-primitives/src/client/useModalLayer.ts#L37-L104)。沿用宿主 React、插槽、主题与语言服务。试做的两处捕获监听缺少弹层归属，多个抽屉同时打开时会同时收到 Esc，正式实现补上相应约束和验证。

## 验收

- 执行 `node --check packages/24pa/client.js`，语法检查通过。
- 在 packages/24pa 运行 `npm run test:sqlite -- tests/unit/{memory-panel,backup-panel,skill-panel,todo-panel,client,client-i18n,run-history,material-panel}.test.mjs`。8 个文件，141 项通过，18 项按存储后端条件跳过。新增备份轮询、Skill 离线缓存和错配及迟到目录、多抽屉 Esc 归属和输入法焦点的定向测试。
- 使用 DSH 0.3.0-rc.1（bb6cdc3826）、Node 26.13.1 和 Chrome 158.0.8127.108，在隔离 SQLite 运行 `node packages/24pa/scripts/desktop-walkthrough-ui.mjs <private-output-directory>`。22 页以中文和英文分别走查，共 44 条页面记录和 288 组画面，页面错误为零。所测 client.js 的 SHA-256 为 `a0a200a9d55a18506fa1b8b94b56fe6de27fa277d260667bb7f61047f4e8a337`。三档桌面视口、明暗主题、SVG、横向溢出、键盘和返回焦点通过。自动授权审查和交办演练为真实宿主，模型和平台使用隔离替身。普通浏览没有模型调用，演练没有外发。
- 同一环境的临时专项驱动通过 60 个画面组合。记忆、备份和 Skill 目录各以中英文注入加载、HTTP 503、离线三种读取故障，共 18 个场景，确认原列表仍显示并在重试后清除故障提示。运行详情与待办来源抽屉各以中英文核对首次聚焦、Tab、Shift+Tab、Esc 与回焦。来源设置用受控确认分别模拟取消和同意丢弃草稿，确认取消后抽屉仍打开，丢弃后回到配置按钮。浏览器页面无未捕获异常。

审查增量增加两条延迟响应复验。备份与记忆列表使用中文发起查询，收到另一个工作区的响应前切换到英文，提示采用当前语言，列表仍保留原工作区的缓存。

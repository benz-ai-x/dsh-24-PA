# #469 · 工作区列表及抽屉

记忆、备份与 Skill 目录通过各自 RPC 读当前工作区。三处都保留相同查询最近成功数据，刷新中或失败后标明来源，换工作区或查询范围先隐藏旧值。Skill 目录的错配响应继续忽略。记忆和备份保留各自错配提示，备份保留五秒轮询，Skill 保留页码与下载提示复位、详情和文件的独立防迟到验证。

运行详情以关闭按钮为初始焦点，来源设置以标题为初始焦点。统一在插件内部处理键盘边界和回焦。Esc 只由最上层抽屉处理，来源草稿仍须本人决定是否丢弃。参考 DSH 0.3.0-rc.1 的[第三方页面接入约定](https://github.com/deepseek-ai/deepseek-harness/blob/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87/packages/preset/agent-preset/skills/dsh-doc/references/practices.md#L33-L39)和[原生弹层实现](https://github.com/deepseek-ai/deepseek-harness/blob/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87/packages/client/ui-primitives/src/client/useModalLayer.ts#L37-L104)。沿用宿主 React、插槽、主题与语言服务。试做的两处捕获监听缺少弹层归属，多个抽屉同时打开时会同时收到 Esc，正式实现补上相应约束和验证。

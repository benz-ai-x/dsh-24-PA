# 24私助 0.3.0-rc.1.1 与 DSH 0.3.0-rc.1

2026-12-12，按主人要求将 PR #390 的统一发布基线调整到 DSH [dsh-v0.3.0-rc.1](https://github.com/deepseek-ai/deepseek-harness/tree/dsh-v0.3.0-rc.1)，提交 bb6cdc38265d7e445b9ae6e18ff025cc918a9b87。上一版本 [0.3.0-alpha.1.1](dsh-0.3.0-alpha.1-适配核验.md) 保留原安装通道。

- 检查发布清单和标签差异。Node.js 要求保持 ^24.22.3 或 >=26.13.1，Cordis 和 Schemastery 的 peer 范围随宿主改为 ~4.2.0、~3.20.0，宿主、Schedule、Web App、持久化服务均固定 0.3.0-rc.1。按 RC 的标准预设重新生成补丁并核对差异。
- [宿主对比](https://github.com/deepseek-ai/deepseek-harness/compare/dsh-v0.3.0-alpha.1...dsh-v0.3.0-rc.1) 已核对核心和会话、连接器及文件接口。核心会话与工具上下文的执行接口未改变。宿主 UI 活动栏、会话面板和插件管理目录有调整，仍使用公开的 slots、uiWorkspace 和 pluginNavigation，按实际版本走查。升级延用 JSONL 会话、SQLite 账本、原工作区绑定与既有权限边界。
- 验收覆盖空实例、真实 Loader 和 Session、旧版升级、连接器共载、桌面客户端。发布时用同一个归档核对 npm 与 GitHub。版本切换不改变运行中的实例。生产升级仍需单独停机、备份与恢复验证。

## 工具响应兼容

在 RC.1 真宿主中将企业微信日历设为企业不可用，平台替身返回 853006 且没有续期说明。旧诊断对象包含值为 undefined 的 helpMessage，宿主拒绝非无损 JSON，模型收不到明确的企业限制。首次回归还发现历史指南恰好包含同一个错误码。现仅在有值时提供可选属性，F16 检查当次请求的最后一个工具回执，同时断言服务名、错误码和无法由助理侧修复的指引。与 workspace-start 一起复验 5 项通过。

`@benz-ai-x/dsh-24pa@0.2.3-alpha.3.2`（dsh `0.2.3-alpha.3` 线）

本版只含一项修复（#297，PR #327）：24私助自有会话被 dsh 网页点名之后的处置。

- dsh 网页加载时会用不带预设的 `session/create` 点名一个空白的工作区会话，把它改成默认预设——24私助自己的飞书接入会话、本地助理会话也会被点到。
- 修前：接入会话有过对话之后，**每条飞书入站多铸一个空白会话**；接入会话被网页收编、又有人在网页里说一句之后，**永久停在默认预设**，之后的飞书入站到达模型时没有24私助的工具与身份，回答照样回飞书、不另建、不通知。
- 修后：使用自有会话前先读它的预设——仍是24私助预设在用就直接复用，不再发 `create`；空白的会话点名一次改回；已有对话而被改成其他预设的，原样保留、另建新会话并通知主人。其余不变。

安装：`dsh plugin --profile <name> add @benz-ai-x/dsh-24pa@0.2.3-alpha.3.2 --registry=https://registry.npmjs.org`

**从 `0.2.3-alpha.3.1` 升级**：只换插件，宿主与官方连接器不用动。修前留下的空白会话不会自动消失（是生产数据，删不删由主人定）；接入会话被网页收编且有过对话后，下一条飞书入站会换到新的接入会话并通知。从更早的线升上来的实例，升级说明见[0.2.3-alpha.3.1 发版记录](https://github.com/benz-ai-x/dsh-24-PA/blob/v0.2.3-alpha.3.1/docs/research/2026-12-01-release-0.2.3-alpha.3.1.md)。验证与未验证事项见[发版记录](https://github.com/benz-ai-x/dsh-24-PA/blob/v0.2.3-alpha.3.2/docs/research/2026-12-01-release-0.2.3-alpha.3.2.md)。

制品：`benz-ai-x-dsh-24pa-0.2.3-alpha.3.2.tgz`（163 个文件）

SHA-256：`a1868723bcb7c6a7fbf2fd0441de3a785785105f3fe1bf2afe47a7dec04245ba`

---
description: "24私助（24PA）是运行在 dsh 上的自托管 AI 私人助理插件，提供飞书／Lark 与微信入口、Agent Skills、定时任务、日程、待办、结构化记忆、手写审核与企微集成。"
kind: "package-bundle"
---

# 24私助（24PA）— 可审核、可追溯的 AI 私人助理

[English](README.md) | **中文** | [npm](https://www.npmjs.com/package/@benz-ai-x/dsh-24pa) | [版本发布](https://github.com/benz-ai-x/dsh-24-PA/releases)

[![npm 版本](https://img.shields.io/npm/v/%40benz-ai-x%2Fdsh-24pa?label=npm)](https://www.npmjs.com/package/@benz-ai-x/dsh-24pa)
[![GitHub 最新发布](https://img.shields.io/github/v/release/benz-ai-x/dsh-24-PA?label=release)](https://github.com/benz-ai-x/dsh-24-PA/releases/latest)
[![Node.js](https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-43853d)](packages/24pa/package.json)
[![dsh 基线](https://img.shields.io/badge/dsh-0.3.0--rc.1-3451b2)](docs/research/dsh-0.3.0-rc.1-适配核验.md)

**把一句话变成有授权、有进度、有结果证据的办理过程。**

`@benz-ai-x/dsh-24pa` 是运行在 [dsh](https://github.com/deepseek-ai/deepseek-harness) 上的自托管插件。本地会话、已绑定的飞书与微信入口，以及电脑端工作区共享同一套工作记录、权限和投递证据。模型负责理解需求，代码核对对象、范围和权限；需要本人确认的操作，确认后才执行。

当前发布为 **0.3.0-rc.1.2**，支持 dsh `0.3.0-rc.1` 和 Node.js `^24.22.3 || >=26.13.1`。

![24私助电脑端首页，展示关键数据、今日日程、优先待办与助理状态](docs/assets/24pa-desktop-overview.png)

*电脑端界面，图中为示例数据。*

## 你能用它做什么

电脑端以四组十六张能力卡片承载管理与维护；首页汇总近期重点、今日安排、待办与运行状态。

| 分组 | 卡片与主要能力 |
| --- | --- |
| 事务与计划 | **Skill 管理**：完整包、不可变版本、试运行与回退；**定时任务**：持久计划、固定时区、启停和触发记录；**日程／待办**：聚合已登记来源，查询、创建与变更原平台对象；**运行记录**：分别核对交办、执行、未执行事件和投递回执。 |
| 知识与资料 | **手写审核**：原稿对照、版本审核和逐项行动授权；**结构化记忆**：保存有来源、确认依据和修订记录的长期信息。 |
| 接入与设置 | **飞书接入**、**企业微信接入**、**QwenNote 听记**、**飞书知识库**、**工作区与配置**、**参数配置**：分别管理身份、授权、资料落点和生效配置。 |
| 运行与维护 | **全应用健康检查**、**模型与预算**、**账本与备份**：查看就绪证据、受管模型用量、备份校验和隔离恢复结果。 |

- `daily-planning` 与 `daily-review` 是两个独立的智能 Skill，共用计划运行时；智能晨报使用 `daily-planning`。采纳工作计划不会自动写入日程。
- 时钟型提醒写入带原生提醒的飞书或企微日程，账本保留备份记录；平台接受、设备送达和本人已读分别核对。
- 首页之外保留 22 个手动页面，可从「查看与调整」进入；24私助自有面板与对话草稿支持中英文。
- 普通浏览只读保存的观察，不主动调用模型、核验平台或创建对象。主动查询、试运行、试送和启用计划各有明确的操作与确认。

各模块交付依据见 [Manticore 交付与验收记录](docs/planning/24PA-Manticore-交付验收.md)。

## 快速开始

### 前置要求

- Node.js `^24.22.3 || >=26.13.1`；默认 SQLite 使用内建 `node:sqlite`，无需独立数据库服务。
- dsh `0.3.0-rc.1`，以及 PATH 上可执行的 pnpm。
- 飞书接入前安装官方插件 `@deepseek-ai/dsh-feishu`；使用企微时再安装 `@deepseek-ai/dsh-wecom`。连接器提供对应 CLI，无需在服务器另装 `lark-cli` 或 `wecom-cli`。
- 从 `0.2.3-alpha.2.1` 及更早版本升级时，先安装官方连接器，并删除插件行中遗留的 `larkCliBin: lark-cli` 或 `wecomCliBin: wecom-cli` 裸名配置。
- 初次本地 demo 不需要飞书凭据或 PostgreSQL。

### 安装当前版本

```sh
npm install -g @deepseek-ai/dsh@0.3.0-rc.1

# 全新自定义名字的 <name>：先按初始化指南阶段 3 的三步（从 web 模板建 profile、批准 protobufjs 构建、再 add）
dsh plugin --profile <name> add --save-exact @benz-ai-x/dsh-24pa@0.3.0-rc.1.2 --registry=https://registry.npmjs.org

# 接通飞书前安装官方飞书插件；它也有一次 pnpm 构建审批，处置见初始化指南阶段 3
dsh plugin --profile <name> add --save-exact @deepseek-ai/dsh-feishu@0.3.0-rc.1 --registry=https://registry.npmjs.org
```

安装与启动使用相同的 `DSH_HOME`。重启原 Profile，打开「24私助工作区」并选择「24私助」预设。全新实例按[初始化指南](docs/24PA-初始化指南.md)准备隔离目录、Profile 和启动脚本，再完成 demo 验收。

首次使用时选择目标并确认专用工作区。例句只填入可编辑草稿，发送后才交给助理。接入飞书时，在官方插件页完成本人登录，再回来核对身份、日历、清单与保存位置；也可以说「帮我接通飞书」，或阅读[飞书接入指南](packages/24pa/feishu-setup.md)。

<details>
<summary><strong>使用旧版 dsh 宿主？</strong>查看推荐版本</summary>

24私助版本号遵循 `<dsh 基线>.<序号>`。请安装与宿主对应的发布线。

| dsh 宿主 | 24私助包版本 |
| --- | --- |
| `0.3.0-rc.1` | `0.3.0-rc.1.2`（当前发布） |
| `0.3.0-alpha.1` | `0.3.0-alpha.1.1` |
| `0.2.3-alpha.3` | `0.2.3-alpha.3.4`（该线停更于此） |
| `0.2.3-alpha.2` | `0.2.3-alpha.2.2`（该线停更于此） |
| `0.2.2-rc.3` | `0.2.2-rc.3.1`（该线停更于此） |
| `0.2.2-rc.1` | `0.2.2-rc.1.8`（该线停更于此） |
| `0.2.1-rc.5` | `0.2.1-rc.5.8`（该线停更于此） |
| `0.2.1-rc.4` | `0.2.1-rc.4.2`（该线停更于此） |
| `0.2.1-rc.3` | `0.2.1-rc.3.2`（该线停更于此） |
| `0.2.1-rc.2` | `0.2.1-rc.2.9`（该线停更于此） |
| `0.2.1-rc.1` | `0.2.1-rc.1.2`（该线停更于此） |
| `0.2.1-alpha.2` – `0.2.1-alpha.5` | `0.2.1-alpha.5.1`（该线停更于此） |
| `0.2.1-alpha.1` | `0.2.1-alpha.1.6` |
| `0.2.0-rc.2` | `0.2.0-rc.2.3`（该线停更于此），另需[初始化指南](docs/24PA-初始化指南.md)中的两个 schedule 伴随件 |

DSH `0.2.2-rc.4`、`0.2.2-rc.5` 和 `0.2.3-alpha.4` 没有对应的24私助发布包。

</details>

## 升级现有实例

升级前停止宿主，联合备份账本、工作区、Profile 与原生会话，并先完成隔离恢复核验。保留原 Profile、工作区、存储声明和运行模式；跨宿主版本时，一并对齐该 Profile 已安装的扩展。

从 `0.3.0-rc.1.1` 升到当前发布 `.2` 时，首次绑定工作区会将 SQLite 从 schema 39 迁移到 42。当前源码还包含迁移 43–46，最新为 **schema 46**；使用源码副本时按源码对应的升级步骤验证。升级保留原分派开关。回退须成套恢复相匹配的代码、账本、工作区和会话，不能只删迁移记录。

完整步骤见[升级与健康检查](docs/24PA-初始化指南.md#升级与健康检查)和[宿主适配核验](docs/research/dsh-0.3.0-rc.1-适配核验.md)。

## 当前架构与权限

| 层次 | 职责 |
| --- | --- |
| 交互入口 | 本地、电脑端、飞书与微信的输入、展示、回执和原消息引用。 |
| 需求理解 | 模型把原话整理为动作、对象、时间、范围和待澄清项。 |
| 交办与授权 | 保存触发事件、分派决定、交办授权、固定目标和原入口。 |
| 业务模块 | 日程、待办、Skill、计划、记忆和资料各自执行业务规则；日程与待办共用动作契约。 |
| 公共执行 | 运行准入、调度、通知、Outbox、恢复与桌面读取投影。 |
| 基础设施与适配 | SQLite、DSH Session／Schedule、平台连接器、密钥和存储适配。 |

- **一个预设，按角色分权。** 本地会话、远程入口、专业 Worker 和受管 Skill 各自只获得获准的工具与范围。
- **模型理解不直接授予权限。** 代码检查原话、对象、来源、授权与当前状态；歧义、撤权或模型不可用时，受影响的操作不执行。
- **审核与行动分别确认。** 笔记、文档、听记和网页都是材料；批准内容不会自动执行候选行动。
- **恢复不盲目重放。** 外部结果未知时先核对原对象；修复本地记录或补投结果不重复已成功的业务写入。
- **本地优先。** 默认账本为工作区 `data/pa24.db`；PostgreSQL 保留既有实现和历史兼容，新增开发与验收面向 SQLite。

`FeishuEntry` 统一飞书入站及原引用接续，`planResultBusiness` 统一计划结算与通知策略，`RunHistory.overview`／`workList` 统一桌面概览与交办列表读取。Runtime 负责装配和生命周期，详细边界见[实现参考](packages/24pa/README.zh.md#理解实现)。

### 分派试点

默认沿用原入口。仅在获准的 SQLite 隔离试点中，以 `PA24_ROUTER_WORKSPACES` 按工作区 ID 启用逐项交办与回执引用；未配置名单时，`PA24_ROUTER_ENTRY=1` 仅用于旧的整进程隔离验收。切换前核对现有工作、固定投递目标和退回路径，见[交办与回执](packages/24pa/README.zh.md#交办与回执)。

## 文档入口

- [初始化指南](docs/24PA-初始化指南.md)：安装、升级、来源配置和运行检查。
- [包级参考](packages/24pa/README.zh.md#使用本包)：环境变量、配置字段、工具与恢复。
- [飞书接入](packages/24pa/feishu-setup.md) · [企微接入](packages/24pa/wecom-setup.md) · [微信接入](packages/24pa/weixin-setup.md)。
- [备份恢复](docs/Manticore-备份恢复.md) · [对象、版本与证据](packages/24pa/README.zh.md#查阅版本和证据)。
- [产品规格](docs/24PA-v1-SPEC.md) · [整体设计](docs/24PA-整体设计方案.md) · [ADR-0001](docs/adr/0001-workspace-session-boundaries.md)。
- [GitHub Issues](https://github.com/benz-ai-x/dsh-24-PA/issues)：问题、缺陷与交付跟踪。

## 已知边界

- 管理界面只面向电脑端；飞书、企微与微信原生 App 保持各自平台行为。
- 回归中的外部模型与平台使用受控替身。真实账号权限、更广的租户／Lark 地区兼容性、设备提醒送达、QwenNote OAuth 与录音卡转写仍须按部署环境验证。
- 手写识别准确率尚未量化，视觉模型路由须显式配置。
- 模型用量、价格与预算估算不等于供应商账单；已发出的模型请求可能继续计费。
- 备份校验和隔离恢复演练不构成生产切换；凭据、外部对象、未决动作、投递、计划与预算须先核对，再另行授权切换。
- Codex／Claude Code 委派、QwenNote 和腾讯文档工具须安装对应通道，并由工作区显式放行。

---

包：[`@benz-ai-x/dsh-24pa`](https://www.npmjs.com/package/@benz-ai-x/dsh-24pa) · 当前发布：[`v0.3.0-rc.1.2`](https://github.com/benz-ai-x/dsh-24-PA/releases/tag/v0.3.0-rc.1.2)

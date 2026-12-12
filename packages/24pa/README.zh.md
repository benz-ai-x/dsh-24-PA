---
description: "24私助（24PA）是运行在 dsh 上的自托管飞书 / Lark AI 私人助理插件，提供 Agent Skills、定时任务、日程、待办、结构化记忆、手写审核与企微集成。"
kind: "package-bundle"
---

# 24私助（24PA）— 飞书 / Lark AI 私人助理

[English](README.md) | **中文** | [GitHub](https://github.com/benz-ai-x/dsh-24-PA) | [版本发布](https://github.com/benz-ai-x/dsh-24-PA/releases)

[![npm 版本](https://img.shields.io/npm/v/%40benz-ai-x%2Fdsh-24pa?label=npm)](https://www.npmjs.com/package/@benz-ai-x/dsh-24pa)
[![GitHub 最新发布](https://img.shields.io/github/v/release/benz-ai-x/dsh-24-PA?label=release)](https://github.com/benz-ai-x/dsh-24-PA/releases/latest)
[![Node.js](https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-43853d)](package.json)
[![dsh 基线](https://img.shields.io/badge/dsh-0.3.0--rc.1-3451b2)](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/research/dsh-0.3.0-rc.1-适配核验.md)

**从“提醒我”到“帮我准备这一周”——把对话变成有条理、可审核、能跟进的行动，同时把控制权留在自己手里。**

`@benz-ai-x/dsh-24pa` 是运行在 [dsh](https://github.com/deepseek-ai/deepseek-harness) 上的自托管 AI 私人助理插件。本地 DSH 会话与飞书机器人围绕同一位主人的工作区协调七类业务 Worker；电脑端首页集中展示关键数据、今日日程、优先待办和助理状态，原四分类十六张能力卡片承接 Agent Skills、定时任务、结构化记忆、手写审核与送达证据。24PA 自有面板及对话草稿均支持中英文切换。

![24私助电脑端首页，展示关键数据、今日日程、优先待办与助理状态](https://raw.githubusercontent.com/benz-ai-x/dsh-24-PA/main/docs/assets/24pa-desktop-overview.png)

**0.3.0-rc.1.1** 支持 DSH `0.3.0-rc.1`。从「快速开始」选择想做的事，确认创建专用空间，然后打开对话。已有用户保留原有工作区，应用连接和专业设置按需打开。

升级前请停机，完成联合备份与隔离恢复演练，再同步升级宿主和已安装的扩展。保留原 Profile、工作区和运行模式。详见[升级与健康检查](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/24PA-初始化指南.md#升级与健康检查)和[适配核验](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/research/dsh-0.3.0-rc.1-适配核验.md)。

本版要求 Node.js `^24.22.3 || >=26.13.1` 和 dsh `0.3.0-rc.1`；旧宿主使用下方版本表对应的既有插件版本。

## 为什么是24私助？

- **不止聊天，更能跟进事情。** 从一句委托到助理交办、Skill 运行、平台对象与可追溯结果，把定时计划和后续跟进串在同一条工作链路里。
- **继续用你熟悉的工具。** 直接承接飞书的日程、待办、文档与通知，以及企微的日程、待办和单向推送，不为了使用助理再迁出一套数据真相。
- **自动化也能看得见、管得住。** 查看 Skill 包与版本、预览权限、分开跟踪执行和投递，并把内容审核与行动授权明确分开。
- **个人助理能力可以持续生长。** 用卡片组织聚焦的能力，共享同一工作区与运行时；新需求可以扩展新场景卡片，而不是再造一个彼此割裂的机器人。

## 先做一件事

- **第一次打开**　选「安排今天」「整理想法」或「设置晨报」。确认专用空间后，可以先打开本地对话。只有点发送，助理才会收到你的话。
- **接入应用**　从首页进入「应用连接」。飞书先在宿主插件页登录，再回来核对本人，按名称选日历、清单和文件夹。创建资源、切换目标和启用机器人分别确认。已有知识库仍优先保存笔记。企微日程和待办可以分别检查与续期。
- **每天使用**　先看今天的安排和待决定事项。点「按目标配置」可继续上次的选择，查看原计划或预览新计划。也可以在本地会话说“帮我连接企业微信”或“我想每天早上八点收到晨报”。核对来源、时间和接收位置再确认。原有管理卡片仍可打开。

## 卡片化个人助理架构

对话协调与电脑端卡片能力面共享主人身份、角色权限、Skill 与计划运行时、工作记录、存储和送达证据。

![24私助架构图：本地与飞书入口、统一工作区与权限边界、十六张能力卡片、共享运行时，以及未来新场景卡片](https://raw.githubusercontent.com/benz-ai-x/dsh-24-PA/main/docs/assets/24pa-architecture.zh.png)

**卡片是产品能力的扩展单元。** 新需求可以增加聚焦的场景卡片，复用同一工作区、权限、计划、运行记录和运维底座。下方十六张实线卡片均已实现；虚线卡片代表产品扩展方向，不表示当前版本已经提供第三方卡片 SDK。

## 已实现的 16 张卡片

以下卡片全部属于当前产品。普通浏览是只读操作，不会悄悄启动模型、创建平台对象或运行任务。

### 事务与计划 · 5 张

| 卡片 | 能帮你做什么 | 已具备的能力 |
| --- | --- | --- |
| **Skill 管理** | 把可复用的经验变成可控的助理能力。 | 新建／导入 Markdown 或 ZIP；编辑、复制；完整包目录树与只读文件预览；不可变版本与关联计划；试运行、运行、禁用、回退、删除和下载。 |
| **定时任务** | 让一次性和周期性工作按持久计划推进。 | 空白、预设或复制计划；Skill 参数、固定时区、授权目标与投递；触发预览；启用、暂停、恢复、立即运行、删除、还原和历史查询。 |
| **日程** | 跨已登记日历查看并办理真实日程。 | 今日安排与下一场；来源筛选、冲突和查询完整性；平台核验；对话创建／变更；原生提醒；原日程入口。 |
| **待办** | 管理原平台业务工作，同时与助理执行保持分流。 | 逾期、今日到期和未完成视图；多来源聚合与五档角色范围；对话创建、完成、延期、修改、取消；原对象入口与关联交办。 |
| **运行记录** | 看清运行了什么、结果是什么、是否真正送达。 | 执行记录、助理交办、未执行事件分视图；筛选与导出；诊断与核对；补投、重跑；交办补充、停止、接续与验收。 |

### 知识与资料 · 2 张

| 卡片 | 能帮你做什么 | 已具备的能力 |
| --- | --- | --- |
| **手写审核** | 把手写材料整理成可审核的内容，再逐项授权后续行动。 | 原稿对照、草稿编辑、版本发布与差异；飞书审核入口；核验与重发；内容批准不会自动执行候选行动。 |
| **结构化记忆** | 让长期事实、偏好与决定有来源、有确认依据。 | 完整正文、来源、确认依据、范围、时效、冲突与修订；查询筛选；本地新建、修改、停用、删除、恢复和撤销；JSON 保持唯一可编辑权威。 |

### 接入与设置 · 6 张

| 卡片 | 能帮你做什么 | 已具备的能力 |
| --- | --- | --- |
| **飞书接入** | 确认主人、应用与所需能力是否真正接通。 | 主人、CLI、应用与 profile 身份证据；收发、审核回调与资源检查；只读诊断、明确触发的测试、清理和配置定位。 |
| **企业微信接入** | 办理授权范围内的企微对象，而不增加另一个收信机器人。 | 日程、待办、单向推送分域证据；身份与授权检查；续期、独立测试和配置定位；不提供收信对话。 |
| **QwenNote 听记** | 把录音、转写与会议纪要作为可追溯的资料来源。 | 仅本地按需读取列表、转写和纪要；接入证据；带来源的整理与候选行动提炼，仍需审核和行动授权。 |
| **飞书知识库** | 选择备忘与手写审核文档的保存落点。 | 落点、节点、权限与关联文档检查；配置、核验和打开；沿资料流程保存，不搬动旧文档，也不静默更换落点。 |
| **工作区与配置** | 让主人的规则、数据和会话始终归属正确的工作区。 | 目录、绑定、配置来源、生效版本与差异；绑定、切换、重载、生效配置查看和参数编辑入口；重载失败保留当前环境。 |
| **参数配置** | 在一个受控入口调整日常行为，不必翻找配置文件。 | 业务参数、来源映射、模型路由、语音和预算；编辑、校验、保存、重置和错误定位；密钥只写不回显，保存与生效分别反馈。 |

### 运行与维护 · 3 张

| 卡片 | 能帮你做什么 | 已具备的能力 |
| --- | --- | --- |
| **全应用健康检查** | 在问题阻断工作之前，找到真正需要处理的环节。 | 模块状态、证据时间与范围、影响和下一步；全量或分项只读检查；区分未启用、未检查、未验证与故障；诊断与修复定位。 |
| **模型与预算** | 看清模型消耗，并在明确限额处暂停新的受管请求。 | 实际模型路由、Token／请求用量与价格依据；日／月限额和预警；核对后单次放行；费用未知不会报成零。 |
| **账本与备份** | 保护恢复所需状态，并证明实际检查过什么。 | SQLite／PostgreSQL 状态；创建备份、查看清单、校验真实副本；隔离恢复检查；排除密钥；恢复演练不等于授权生产切换。 |

各模块归属与验证证据见 [Manticore 交付与验收记录](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/planning/24PA-Manticore-交付验收.md)。

## 快速开始

前置要求：Node.js `^24.22.3 || >=26.13.1`、dsh `0.3.0-rc.1`、PATH 上有 pnpm（`dsh plugin` 调用它，官方 CLI 不内嵌）；默认 SQLite demo 无需独立数据库服务。飞书接入与企微渠道的 CLI 由宿主的官方插件提供（`@deepseek-ai/dsh-feishu`，用到企微时另装 `@deepseek-ai/dsh-wecom`），不再要求服务器上装有 `lark-cli`／`wecom-cli`；从 `0.2.3-alpha.2.1` 及更早版本升级的实例请先装官方插件，24私助插件行若还留着 `larkCliBin: lark-cli` 这样的裸名，删除该项即可改用官方插件提供的 CLI。

<a id="安装-bundle"></a>
### 安装当前版本

```sh
npm install -g @deepseek-ai/dsh@0.3.0-rc.1

# 全新自定义名字的 <name>：先按初始化指南阶段 3 的三步（从 web 模板建 profile、批准 protobufjs 构建、再 add）
dsh plugin --profile <name> add --save-exact @benz-ai-x/dsh-24pa@0.3.0-rc.1.1 --registry=https://registry.npmjs.org

# 接通飞书前安装官方飞书插件；它也有一次 pnpm 构建审批，处置见初始化指南阶段 3
dsh plugin --profile <name> add --save-exact @deepseek-ai/dsh-feishu@0.3.0-rc.1 --registry=https://registry.npmjs.org
```

重启同一个 Profile 并选择「24私助」预设。安装与启动必须使用相同的 `DSH_HOME`。全新实例请按[初始化指南](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/24PA-初始化指南.md)完成隔离目录、启动脚本、pnpm 构建审批、带 token 的面板地址与 demo 验收；随后对本地助理说「帮我接通飞书」，或阅读随包[飞书接入指南](feishu-setup.md)。

删除时使用相同 `DSH_HOME` 执行 `dsh plugin --profile <name> remove @benz-ai-x/dsh-24pa`。下一次 Profile 启动会收回预设与宿主插件，不删除工作区、会话或 PostgreSQL 数据。

<details>
<summary><strong>使用旧版 dsh 宿主？</strong>查看推荐版本</summary>

24私助版本号遵循 `<dsh 基线>.<序号>`；npm dist-tag 按基线分通道。

| dsh 宿主 | 24私助包版本 |
| --- | --- |
| `0.3.0-rc.1` | `0.3.0-rc.1.1`（当前发布） |
| `0.3.0-alpha.1` | `0.3.0-alpha.1.1` |
| `0.2.3-alpha.3` | `0.2.3-alpha.3.4`（该线停更于此） |
| `0.2.3-alpha.2` | `0.2.3-alpha.2.2`（该线停更于此） |
| `0.2.2-rc.3` | `0.2.2-rc.3.1`（该线停更于此） |
| `0.2.2-rc.1` | `0.2.2-rc.1.8`（该线停更于此） |
| `0.2.1-rc.5` | `0.2.1-rc.5.8`（该线停更于此） |
| `0.2.1-rc.4` | `0.2.1-rc.4.2` |
| `0.2.1-rc.3` | `0.2.1-rc.3.2` |
| `0.2.1-rc.2` | `0.2.1-rc.2.9` |
| `0.2.1-rc.1` | `0.2.1-rc.1.2` |
| `0.2.1-alpha.2` – `0.2.1-alpha.5` | `0.2.1-alpha.5.1` |
| `0.2.1-alpha.1` | `0.2.1-alpha.1.6` |
| `0.2.0-rc.2` | `0.2.0-rc.2.3`，另需[初始化指南](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/24PA-初始化指南.md)中的两个 schedule 伴随件 |

DSH `0.2.2-rc.4`、`0.2.2-rc.5` 和 `0.2.3-alpha.4` 没有对应的24私助发布包。

</details>

-----

<a id="使用本包"></a>
## 包级参考

### 配置

密钥保存在服务器环境或工作区私有的 `.24pa/secrets.json` 密钥库，同名环境变量优先；工作区 `AGENTS.md` 以唯一一个机器校验的 JSON 块保存非秘密配置与变量名，重载时重新校验——坏配置绝不替换当前生效版本。

| 变量 | 含义 |
|---|---|
| `PA24_ROUTER_WORKSPACES` | 隔离试点的 SQLite 工作区 ID，来自 .24pa/ledger-identity.json 的 workspaceId。逗号分隔。设置此项后忽略旧进程开关，空值不选任何工作区。 |
| `PA24_ROUTER_ENTRY` | 源码隔离验收用。默认关闭。启动宿主时设为 `1`，在整个宿主进程启用飞书文字分派和相关事件。 |
| `PA24_PG_DSN` | PostgreSQL 连接串；账本使用独立 `pa24` schema |
| `PA24_WORKSPACE` | 首次启动绑定的绝对工作区目录（也可在面板或设置里选择） |
| `PA24_FEISHU_APP_ID` / `PA24_FEISHU_APP_SECRET` | 飞书自建应用凭据（feishu 模式） |

`AGENTS.md` 字段：`mode`（demo/feishu）、`storage`（sqlite/postgres，默认 sqlite——账本默认是工作区 `data/pa24.db`，SQLite 用 Node 内建 `node:sqlite`（本包支持的 Node 范围内均免 flag）；显式 `postgres` 时才需要 `pgDsnEnv` 与外部数据库）、`larkProfile`、`ownerOpenId`、`folderToken`、`wikiNodeToken`（可选——已配置时备忘与手写待审文档建到该飞书知识库节点下，留空回退 folderToken）、`tasklistId`、`calendarId`、`calendarChannel`/`todoChannel`/`notifyChannel`（feishu|wecom，默认 feishu——企微作日程/待办第二操作渠道＋提醒单向推送，永不收信）、`timeZone`、`appIdEnv`/`appSecretEnv`/`pgDsnEnv`、`maxWorkers`、`enabledWorkers`、`workerModels`、`extraBusinessSkills`（kebab-case 放行名单，把工作区业务 skill 释放给模型执行）、`tts`（`engine` none/melo/volcengine、`voice`、`volcKeyEnv`、`meloDir`——语音简报走火山豆包云端或本地 Melo）、`extraLocalTools`（subagent_codex、subagent_claude_code，经 `mcp__qwennote__*` 通配或精确名放行的 QwenNote 听记工具，以及经 `mcp__tencent-docs__*` 通配放行的官方腾讯文档插件工具；点名未挂载工具的条目会被过滤并在健康里提示）。配置飞书接入时，对本地会话说「帮我接通飞书」，或调用 `pa24_connection` 的 `action=guide`；内置 `feishu-setup.md` 是唯一权威。

### 已登记的日程与待办来源

在「参数配置 → 日历与待办来源」登记个人、公司或项目的平台资源，保存名称、身份、用途、可见范围、默认角色、公司／项目映射和读写意图。登记本身不授予平台权限；普通卡片浏览读取保存的观察，点击核验或通过对话查询才读取平台。

工作区 `AGENTS.md` 中同一配置块的 `sources` 是来源权威。旧字段只生成稳定迁移候选，保存来源编辑器后才物化；显式空登记保持为空。移除来源不会删除远端对象或历史，改变全局默认也不会改绑已有操作与计划。

日程查询聚合所有已启用来源，写入按明确来源、公司／项目映射、默认来源选择唯一目标。待办使用同一登记与证据模型，支持 `all`、`responsible`、`following`、`assigned`、`creator` 五档默认角色；本次明确角色只覆盖本次查询。创建、完成、延期、修改与取消都保持原平台对象和来源，平台待办状态与助理交办执行状态分开。

schema 20 为两种账本增加来源登记、访问证据、平台对象、来源观察与成员关系。升级前停止宿主并联合备份账本、工作区身份／配置和原生会话历史；回退恢复整组备份与对应代码，不删除迁移记录，也不让新旧宿主共用账本。

### 暴露工具

外部 CLI 委派行已随包启用但保持休眠：`subagent_codex` 与 `subagent_claude_code` 仅在对应 provider 包（`@deepseek-ai/dsh-subagent-codex` / `-claude-code`）安装进 Profile 后挂载，且工作区须再经 `extraLocalTools` 显式开启——点名了未挂载工具的条目会在 `tools.restrict()` 之前被过滤并进入全应用健康提示，provider 或通道缺失不再导致会话创建失败。QwenNote 听记工具经宿主面过同一道门：在 Profile patch 添加 `serverName: qwennote` 的 `dsh-mcp-client` 条目（stdio＋`mcp-remote` OAuth 桥，锁版本），由本人浏览器完成一次授权，再经 `mcp__qwennote__*` 放行。官方腾讯文档插件的工具按需加载、过同一道门：安装 `@deepseek-ai/dsh-tencent-docs`，在它的插件页连接账号，再经 `mcp__tencent-docs__*` 放行；它的工具经一个加载器载入，所以用通配放行，插件连接之前已经打开的本地会话要新开一个才有加载器。`ralph` 对本地会话可用，遵循其工具契约：仅在本人明确要求时使用。

### 你会得到什么

- 「24私助」预设：标准插件全集（平台 shell、文件、检索、jobs、skill、skill-filesystem、tool-skill、goal、plan-mode、压缩、通用委派、ask-user、todo、web、present、ralph）＋`pa24-agent`；persona 文案已并入助理身份；`tool-schedule` 刻意不并入——时钟型提醒走日历原生日程，账本留备份行。
- 按角色裁剪的工具面：本地会话获得完整标准工具面＋全部 `pa24_*` 工具；飞书接入会话与 Worker 保持业务白名单（同一预设绝不意味着同一权限）。
- 宿主插件：固定飞书接入与本地会话、八个 `pa24_*` 业务工具、默认 SQLite 账本（可选 PostgreSQL）＋Outbox 回执、任务 Skill 运行时、日历原生提醒、语音简报、手写审核，以及事务与计划、知识与资料、接入与设置、运行与维护四分类共十六卡面板。参数配置校验并写回 AGENTS.md 后重载；密钥使用只写的 0600 工作区密钥库，环境变量是可选覆盖；健康、预算与备份各有独立运维卡片。企微接入走随包 `wecom-setup.md`（`pa24_connection action=wecom_guide` / `wecom_check`）。

### 交办与回执

本节对应仓库源码。默认保留原入口。隔离试点在启动 DSH 前设置 `PA24_ROUTER_WORKSPACES`。只选获准的工作区，不能填目录名。旧的 `PA24_ROUTER_ENTRY=1` 仅在未配置名单时用于整台隔离宿主的兼容验证。

在选定工作区，向本人绑定的飞书机器人说“查明天下午的日程，再列出今天到期的待办”。接单时一条回执列出两项。引用日程结果说“只看三点以后”，原日程执行者继续处理。引用合并回执时，按提示回复原编号即可。试点只允许按项交办，旧的角色委派不能用于放宽授权。

**试点中如何改期** 先选定可写日历和默认会议时长，再发“明天下午三点安排项目讨论，提前半小时提醒”。等到创建结果后，引用它说“改到后天下午四点”。24私助会沿用原来的日历、时长和提醒。每次只处理原日程上的一个明确动作。继续变更时请引用最新结果。

- 试点只直接办理能完整识别的单次安排。主题可以用“项目讨论”“产品评审”，也可以用已登记的项目或公司加会议类型，例如“IT项目启动会”。有多个可能的日历时先说“在团队日历上”，主题无法识别时按提示补充。
- “取消这场会议的提醒”只清除本人的提醒。要取消整场会议，须明确说“确认取消这场会议”。重复会议、参会人邀请和有歧义的请求需要另行核实。
- 日期按收到消息时的工作区时区计算。可用今天、明天、后天或完整年月日，创建时先说时间再说主题。缺少时长且没有默认值时，请补充会议时长。
- 来源停用、他人已修改日程或无法核验原回执时，先到原日历核对。平台接受和回读可以分别核对，设备是否实际提醒仍要在设备上确认。

**试点中如何跟进待办**

1. 先说“查一下我的待办”。每一项都会列出来源、负责人、创建人、关注人和截止时间。企微的可见范围可能不完整。本次读取不到的来源只显示范围缺口。标记为详情未核验的条目需重新查询。
2. 引用列表说“把其中飞书那条截止改到明天”。同一平台有多项时，改用“把第2条截止改到明天”。只按引用的那一页选取。
3. 等改期结果送达，再引用这条结果说“把这条待办标记完成”。多人协作先说明范围。企微可加“只完成我的部分”，飞书多人待办的个人份额请到原平台办理。确需完成全项时，加“确认完成整项”。勾选完成和主人验收工作成果分开记录。
4. 本人新建时可说“在研发清单记个待办：提交复盘，明天截止”。一次写一件由本人负责的事。项目名可以带版本或标准号。涉及其他人时，请区分谁提供了材料、谁要办理。例如“我来整理客户提交的需求确认书供本人审核”。材料名称后若还有其他说明，可能需要你先确认负责人。另一份编号材料或其他人的独立动作请分别说明。清单须已登记且可写。未指定时，按已配置的项目或公司映射选择，最后才用默认来源。来源不明确、原件被改动或授权变化时，请先核对，避免重复创建。

**兼容入口与恢复**

1. 用已绑定的飞书本人私聊发送「查一下明天下午的日程，再列出我今天到期的待办」。Lead 可用 `pa24_route` 逐项交给专业 Worker 或受管业务 Skill。同一回合全部由 `pa24_route` 接纳时，系统自动合发一条带编号的回执。若 `pa24_delegate` 也接了单，由 Lead 自行答复，可能不列编号。重复收件沿用原项。写操作需要本项原话和固定目标，来源受限的项目不能跨来源汇总。兼容工具 `pa24_delegate` 按角色授权。
2. 引用多项回执或原消息补充「只看三点以后」，等24私助询问后，引用该问题选定日程。只有选定的 Worker 收到原补充。引用办完的单项结果时，重验通过才在同一交办里接续。受管业务 Skill 的补充请到电脑端运行详情办理。若你主动停止交办，未读的补充不会交回。
3. Lead 取走消息后，评估中断或到期最多自动重排两次。已接纳项保留，仍无决定的部分会提示你处理。两条入口在重启后都先尝试让专业 Worker 沿原会话接着办。只有宿主确认没有原会话，或子会话尚未开始执行且父会话缺少其记录，并且不存在工具调用和平台操作等风险时，才可另开一次运行。原启动显示「已放弃」。受管业务 Skill 不适用这项例外。
4. 打开电脑端「运行记录」里的原交办。平台写入未确认时选择「现在核对」，查看操作编号、目标与核对结果。查实后修复本地记录，静默停止已失效的关联提醒。证据不足仍显示未知，请先核实原平台对象，避免重复写入。
5. 业务已办完而通知未收到时，打开对应运行的投递详情。仅在确认未送达且允许重试时，选择「明确补投此结果」。受管业务 Skill 的原飞书或本地结果仍投给原接收者。已有接纳证据或结果未知时没有该按钮。每次待办列表、日程或忙闲查询都须在所选范围内核验完整，核实后查到零条也算成功。查看来源登记不能代替查询，原查询重试成功后可补投。核对和补投都不会重跑交办。

宿主插件开发者可查阅[事件类型](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/host-events.ts)。仅开关打开时，`pa24/start` 在隔离入口的启动步骤开始前发出，分别携带 `capacity` 与交办编号、`submit` 与启动编号。`pa24/delivery` 覆盖工作区全部出站投递。发起请求时为 `asked`，渠道已接纳且本地已保存接纳依据后才发出 `accepted`，有回执编号时附带 `messageId`。已有回执的补账不会重发事件。缺少事件不能据此判定未送达。监听方收到的是实际出站行，应只读处理，不要改写或记录消息原文。宿主不等待监听方异步返回，监听失败记入日志。

### 查阅版本和证据

这组操作适用于源码版 SQLite 工作区。通过当前工作区的本地管理请求调用。下例的 `host.api` 是仓库真实宿主测试使用的请求封装，`workspaceBinding` 取自当前面板状态。切换工作区后重新读取绑定。接口没有增加独立页面。

```js
const request = (type, data = {}) => host.api('action', { type, workspaceBinding, ...data })
const { workspaceId, objects, actions } = await request('ontology.catalog')
const read = ref => request('ontology.read', { ref })
const plan = await read({ workspaceId, kind: 'acceptedPlan', id: 'day:Asia/Shanghai:2026-12-12' })
const first = plan.relations.find(row => row.purpose === 'contains')
if (first) console.log(await read(first.target))
```

- 把日期、时区替换为工作日的实际值。沿 `relations[].target` 保留原修订与选中项。结果中的 `facts.delivery` 取值为 `scheduled`、`delivered` 或 `unknown`。查看 `evidence` 的出处与时间、`missing` 的证据缺口。平台现况沿用 `calendar.verify`、`todos.verify` 或资料核验。
- 交互式日程 Worker 通过 `daily_plan_confirm` 采纳主人所选的当前建议。提议时在 `items[].references[]` 给出对象 `kind`、`id` 和用途 `purpose`。排期用 `schedules`，成果用 `fulfills`，背景用 `context`。排期如带 `operationId`，须与原日程回执匹配。日终复盘按采纳修订核对成果。
- 用交办证明成果时，交办完成标准需与该项预期成果一致。主人也可在交互式日程会话中单独回复“确认完成「draft」”，将 `draft` 换成该计划项的实际编号。引号内优先匹配编号，也可填写当次采纳项中唯一匹配的完整标题或预期成果。编号里有未配对的引号或换行时，照抄提示中的完整确认句。缺少这句明确确认且没有业务凭证时，交付状态保持未确认。首页和规划上下文只返回规划摘要，原始观测经对象接口核对。
- 在上述隔离入口发「查一下今天采纳的第一项工作，告诉我它只排了时间，还是已经交付」，引用结果追问「你的判断依据是哪一条记录」。分派时 `read: 'today_first_accepted'` 把本项范围固定到原工作日的首个选中项。该 Worker 只能凭原授权用 `accepted_item_evidence` 读取摘要。
- 按 `kind: 'noteVersion'` 与原版本 ID 查阅正文，沿 `reviewedBy` 核对范围，沿 `hasCandidate` 读候选。只有主人明确同意该候选及最终参数，才可从本地管理端调用 `ontology.act`。传入 `action: 'executeCandidate'`、完整候选引用 `ref` 与 `params: { requestId, authorization: { confirmed: true, noteId, versionId, candidateId, parametersFingerprint, instruction } }`。参数指纹取自已展示给主人的候选 `facts.parametersFingerprint`。同一请求保留原编号。结果未知时先核对原操作，避免重复写入。

[隔离用例与回执](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/research/24PA-第二阶段-对象与证据.md)标明外部替身与验证范围。

### 失败与恢复

未安装的外部 CLI provider 使工具缺席而非报错。同一 `$DSH_HOME/24pa` 上的第二个 pa24 宿主会因锁拒绝启动。全新 Profile 没有预先批准 `protobufjs`（飞书 SDK 的传递依赖）的构建：不先在 Profile 的 `pnpm-workspace.yaml` 里写上 `allowBuilds` 下的 `protobufjs: true`，首次安装就以非零码结束；包虽已写入依赖，但要先 remove 再重新 add 才会把插件层登记进 `dsh.profile.bundles`。已验证的完整顺序见[初始化指南](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/24PA-初始化指南.md)。 lark-cli 超时归类为结果未知——先核对飞书实际对象再决定是否重试；绝不盲目重放外部写入。

-----

<a id="理解实现"></a>
## 理解实现

<details>
<summary>实现内幕——点击展开</summary>

本节说明助理如何组织工作、可观察行为来自哪里；消费者契约见[使用本包](#使用本包)。

### 设计概念

- **一个预设，多套权限。** 每个会话组装的都是同一个「24私助」预设；agent 创建时套用的角色白名单决定可见工具，因此继承预设绝不继承维护授权（ADR-0001）。
- **日历是时钟型提醒的权威。** `tool-schedule` 的排除是有意为之：时钟型提醒按 `calendarChannel` 写成带原生提醒的日程，24私助离线也照发；账本保留 delegated 备份行供历史与防重（ADR-0001，2026-10-18 修订）。
- **材料永远不构成授权。** 笔记、文档、子 Agent 回复与抓取的网页内容都只是输入；只有本人的明确指令才授权外部写入。密钥只存于服务器环境或工作区私有密钥库，不进入 AGENTS.md、系统提示或备份。

### 源码地图

| 文件 | 角色 |
|---|---|
| [`cordis.patch.yml`](cordis.patch.yml) | Profile 补丁层：预设行＋宿主插件行 |
| [`src/index.ts`](src/index.ts) | 插件入口：配置模式、runtime 装配、面板 |
| [`src/tools.ts`](src/tools.ts) | 工具注册、`STANDARD_CODING_TOOLS`、`ROLE_TOOLS` |
| [`src/prompts.ts`](src/prompts.ts) | 全部内置提示词与 `PROMPTS_VERSION`、AGENTS.md 模板 |
| [`src/runtime.ts`](src/runtime.ts) | 角色、委派、账本流程、提醒、简报、备份 |
| [`src/feishu.ts`](src/feishu.ts) | SDK 长连接传输、接入诊断、`setupNextSteps` |
| [`feishu-setup.md`](feishu-setup.md) | `pa24_connection guide` 服务的内置接入指南 |

### 运行流程

启动时宿主插件对 `$DSH_HOME/24pa` 取单写锁，打开账本（默认 SQLite 工作区文件，或 PostgreSQL），加载并校验工作区 `AGENTS.md`，经 SessionController 建立固定的飞书接入与本地会话。入站飞书事件先耐久落 inbox 再确认；协调者经 continuable child API 委派 Worker，每个事项记录 origin、父会话与固定投递目标。定时循环带回执地排空 Outbox、触发到期的非 delegated 提醒、核验已发布笔记指纹、经原生 Schedule 服务唤醒简报计划；结果回到实际发起入口。agent 创建时角色白名单裁剪继承的工具目录；`AGENTS.md` 重载只替换工作区规则提示段，失败时不触碰生效配置。

</details>

-----

<a id="延伸阅读"></a>
## 延伸阅读

当包级契约不够时读这些页面。它们从本 bundle 延伸到它实现的产品与它接入的平台。

- [产品规格](../../docs/24PA-v1-SPEC.md)——每个已交付功能背后的故事、场景与测试组。
- [整体设计](../../docs/24PA-整体设计方案.md)——流程、会话拓扑与已确认取舍。
- [ADR-0001](../../docs/adr/0001-workspace-session-boundaries.md)——本预设执行的工作区/会话权限边界。
- [研究记录](../../docs/research/)——分功能的已验证契约，含双基线与接入向导研究。
- [仓库与发布](https://github.com/benz-ai-x/dsh-24-PA)——源码、Release 与交付计划。

-----

<a id="模型体验"></a>
## 模型体验

### 助理请求

#### 模型看到什么

`pa24-agent` 注入四个有序 Lead 段（身份与能力分工、协调流程、业务要点、安全边界与汇报）与并入的 persona 行；工作区规则段（order 910）承载 `AGENTS.md` 散文规则，绑定工作区前为空。Worker 改收四节式 persona（职责/完成标准/边界/输出要求）。

##### 身份行原文（src/prompts.ts）

```markdown
统一提供助理协调、工作区维护和完整编程能力；按本会话实际可用的工具办理（身份与工作目录见系统提示开头）。
```

#### Token 影响

工作区绑定后按角色固定；工作区规则段为条件性（绑定前为空），重载时整体替换而非追加。

#### KV Cache 影响

会话内为稳定重复前缀：`AGENTS.md` 重载会替换规则段并自该请求起使复用失效，`PROMPTS_VERSION` 升版则跨部署使复用失效；本 bundle 不改写更早的前缀。

### 角色裁剪的工具目录

#### 模型看到什么

八个 `pa24_*` 模式（固定 JSON 参数），以及对继承目录的角色裁剪：飞书入口恰见五个业务工具，Worker 恰见 `pa24_work` 与只读 `pa24_memory`，本地会话见完整标准工具面＋全部 `pa24_*` 工具。

#### Token 影响

会话生命周期内按角色固定——放行了腾讯文档的工作区除外，它的工具由模型按需载入、会话中途才加进本地会话；`extraLocalTools` 仅扩展本地 allow 名单，其他 bundle 在宿主面新增的工具（如 `schedule_*`）不经过本 bundle 的名单。

#### KV Cache 影响

只追加：同一会话各请求间目录恒定——腾讯文档按需载入的工具除外，它们在模型加载后才加进来——对话增长不改写前缀；修改工作区 `extraLocalTools`、变更预设组装或升级本包会使复用失效。

间接地，经本 bundle 组装的预设行，每个被插入的标准包各自持有其工具描述与提示词贡献。

## 已知限制与遗留事项

<a id="已知限制与遗留事项"></a>

这些限制说明本助理何时需要特别的运维注意。它们是当前的包约束，不是与飞书的一般性对比，也不是任务清单。

- **仍需按环境完成真实核验**——Manticore 真实账号角色、更广的租户／Lark 地区兼容性、实际设备提醒、QwenNote 真机和供应商账单核对，都需在部署环境验证；见 [Manticore 交付验收](../../docs/planning/24PA-Manticore-交付验收.md)。
- **手写识别质量未量化**——多页转写保真度需 30–50 页真实样本评测后才能作任何准确率表述；视觉路由须在 `workerModels` 配置。
- **dsh 0.2.0-rc.2 宿主不带 schedule 服务**——安装 schedule 伴随件之前，简报与会前准备如实不可用；伴随件在宿主面新增的 `schedule_*` 工具无法被预设裁剪隐藏。
- **外部 CLI 委派默认休眠**——`subagent_codex`/`subagent_claude_code` 须安装对应 provider 包并经 `extraLocalTools` 显式开启后才挂载；未配置时工具缺席而非报错。
- **每个状态目录单写**——同一 `$DSH_HOME/24pa` 上的第二个 pa24 宿主会因锁拒绝启动；每个状态目录只跑一个宿主。
- **管理界面只面向电脑端**——面板按电脑视口设计与验收，不提供手机响应式产品界面；飞书与企微原生 App 保持各自平台行为。

<a id="维护者备注"></a>
### 维护者备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

本备注面向维护者。已交付行为与限制以正文章节和包代码为准；历史测试数量属于对应的 dated 验收记录，不作为本 living 文档的长期状态。

- **宿主验证**——本版仅支持 0.3.0-rc.1。回归用 `DSH_BIN` 选择该运行时；作用域工具验证覆盖宿主内置 Agent Teams 组合，额外测试夹具才使用 `PA24_E2E_EXTRA_PLUGINS`。旧宿主继续使用各自已发布的插件版本。
- **预设补丁为生成物**——`cordis.patch.yml` 由 `scripts/sync-preset.mjs` 对 devDependency 钉住的 `@deepseek-ai/dsh-web-app` 标准预设应用 delta 生成，勿手改；换新 dsh 基线时先改 pin 再跑 `npm run preset:sync`，`npm run preset:check` 与单测守护已提交副本不漂移。
- **本地 harness 相邻性**——dev 类型检查经 `scripts/link-peer.mjs` 从相邻的 `deepseek-harness` checkout 链接 vendored peers；registry 安装不依赖该 checkout。
- **锁文件**——`package-lock.json` 由 `npm --prefix packages/24pa install` 生成：该命令会记录 peer，干净克隆因此不依赖相邻 checkout 也能构建并运行单测；锁文件保持用同一命令生成，跳过 peer 的安装会留下不同的文件。

</details>

## 日常工作方法

在对话中说明近期最重要的1–3个成果，再请24私助安排今天。助理会给出重点、理由、下一步和待取舍事项；确认采纳后，日终复盘会对照同一份安排。首页“今日工作”展示这些记录，按钮生成可检查的对话草稿。明确小事直接办理，关键冲突才讨论。

“今日规划”（`daily-planning`）与“日终复盘”（`daily-review`）是智能 Skill，会调用模型。按需执行或在定时任务中明确启用；需要在参数配置开启 Skill 业务角色、calendar 或 digest 职责，并将所用名称加入业务 Skill 放行范围。既有晨报与复盘模板不会自动换绑。确认每日计划不会自动写日历，时间块仍需明确采纳。

智能工作晨报以「今天怎么安排」开头，串起昨日进展、固定日程、到期事项和至多三项工作建议。打开「定时任务 → 晨报预设」会选择 `daily-planning`，明确使用模型；工作日期留空时采用本次计划触发日期。昨日复盘与原采纳版本一起读取，缺记录或只有更早复盘时说明实际日期。

对话与面板现在管理同一份计划：可查询、改时间、暂停/恢复及切换单计划语音。对话新建、恢复或调整会先展示预览，回复其中的「确认计划 …」才执行；多份同类计划须明确选择，也可明确另建。面板在计划详情的「调整时间与语音」预览并确认。旧计划无需迁移即可继续这些操作，保留原时区、星期、Skill、语音与历史；执行结果和投递状态分别显示。

已有模板晨报不会自动改变。通用计划先暂停，点击「改用智能工作晨报」，预览保存后选择「核验新 Skill 并启用」；确认新的能力与投递目标后，继续沿用原计划名称、时间、时区、渠道与历史。仍在旧简报入口的计划先按原 Skill 完成迁移，再切换。建议保存不等于采纳，也不会自动写入日历或修改待办。

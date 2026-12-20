---
description: "24私助（24PA）是运行在 dsh 上的自托管 AI 私人助理插件，提供飞书／Lark 与微信入口、Agent Skills、定时任务、日程、待办、结构化记忆、手写审核与企微集成。"
kind: "package-bundle"
---

# 24私助（24PA）插件包

[English](README.md) | **中文** | [GitHub](https://github.com/benz-ai-x/dsh-24-PA) | [版本发布](https://github.com/benz-ai-x/dsh-24-PA/releases)

[![npm 版本](https://img.shields.io/npm/v/%40benz-ai-x%2Fdsh-24pa?label=npm)](https://www.npmjs.com/package/@benz-ai-x/dsh-24pa)
[![GitHub 最新发布](https://img.shields.io/github/v/release/benz-ai-x/dsh-24-PA?label=release)](https://github.com/benz-ai-x/dsh-24-PA/releases/latest)
[![Node.js](https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-43853d)](package.json)
[![dsh 基线](https://img.shields.io/badge/dsh-0.3.0--rc.1-3451b2)](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/research/dsh-0.3.0-rc.1-适配核验.md)

`@benz-ai-x/dsh-24pa` 将「24私助」预设、业务工具、持久账本、电脑端工作区和平台适配装入 [dsh](https://github.com/deepseek-ai/deepseek-harness)。模型负责结构化理解，业务代码校验权限、范围与实际对象；需要本人确认的操作，确认后才执行。

当前发布为 **0.3.0-rc.1.2**，支持 dsh `0.3.0-rc.1` 和 Node.js `^24.22.3 || >=26.13.1`。本文前半部分面向安装与使用，后半部分说明恢复、实现和维护。

## 能力与界面

电脑端首页汇总近期重点、今日安排、优先待办和运行状态，四组十六张卡片提供完整管理能力：

| 分组 | 卡片 |
| --- | --- |
| 事务与计划 | Skill 管理、定时任务、日程、待办、运行记录 |
| 知识与资料 | 手写审核、结构化记忆 |
| 接入与设置 | 飞书接入、企业微信接入、QwenNote 听记、飞书知识库、工作区与配置、参数配置 |
| 运行与维护 | 全应用健康检查、模型与预算、账本与备份 |

- Skill 支持完整包目录、不可变版本、试运行、计划关联和回退；计划分别保存时间规则、参数、授权目标和投递选择。
- 日程与待办读取已登记来源，在原平台上创建、修改或取消对象；运行记录分别呈现业务结果和通知回执。
- 笔记内容审核、候选行动授权和记忆确认彼此独立。原生时钟提醒由飞书或企微日程负责，账本保留备份记录。
- 首页之外可从「查看与调整」进入 22 个手动页面。24私助自有面板和对话草稿支持中英文，界面验收只面向电脑端。
- 普通浏览读取已保存的观察；平台核验、模型理解、试运行、试送和计划启用均需明确操作。

## 安装与升级

前置要求：Node.js `^24.22.3 || >=26.13.1`、dsh `0.3.0-rc.1`、PATH 上可执行的 pnpm。默认 SQLite 无需独立数据库服务。飞书和企微 CLI 由宿主官方插件 `@deepseek-ai/dsh-feishu`、`@deepseek-ai/dsh-wecom` 提供；服务器无需另装 `lark-cli`／`wecom-cli`。

从 `0.2.3-alpha.2.1` 及更早版本升级时，先安装官方连接器，并删除24私助插件行中遗留的 `larkCliBin: lark-cli` 或 `wecomCliBin: wecom-cli` 裸名配置。

<a id="安装-bundle"></a>
### 安装当前版本

```sh
npm install -g @deepseek-ai/dsh@0.3.0-rc.1

# 全新自定义名字的 <name>：先按初始化指南阶段 3 的三步（从 web 模板建 profile、批准 protobufjs 构建、再 add）
dsh plugin --profile <name> add --save-exact @benz-ai-x/dsh-24pa@0.3.0-rc.1.2 --registry=https://registry.npmjs.org

# 接通飞书前安装官方飞书插件；它也有一次 pnpm 构建审批，处置见初始化指南阶段 3
dsh plugin --profile <name> add --save-exact @deepseek-ai/dsh-feishu@0.3.0-rc.1 --registry=https://registry.npmjs.org
```

安装与启动使用相同的 `DSH_HOME`，重启原 Profile 后选择「24私助」预设。全新实例按[初始化指南](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/24PA-初始化指南.md)完成隔离目录、Profile、启动脚本和 demo 验收，再对本地助理说「帮我接通飞书」或阅读[飞书接入指南](feishu-setup.md)。

删除时使用相同 `DSH_HOME` 执行 `dsh plugin --profile <name> remove @benz-ai-x/dsh-24pa`，下一次 Profile 启动生效；已有工作区、会话和 PostgreSQL 数据保留。

升级前停机并联合备份账本、工作区、Profile 和原生会话，先核验隔离恢复。保留原工作区、存储声明和运行模式。从 `0.3.0-rc.1.1` 升到当前 `.2` 发布时，SQLite 从 schema 39 迁移到 42；当前源码最新为 schema 46。回退时成套恢复相匹配的代码、账本、工作区与会话。详见[升级与健康检查](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/24PA-初始化指南.md#升级与健康检查)。

<details>
<summary><strong>使用旧版 dsh 宿主？</strong>查看推荐版本</summary>

24私助版本号遵循 `<dsh 基线>.<序号>`；npm dist-tag 按基线分通道。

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
| `0.2.0-rc.2` | `0.2.0-rc.2.3`（该线停更于此），另需[初始化指南](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/24PA-初始化指南.md)中的两个 schedule 伴随件 |

DSH `0.2.2-rc.4`、`0.2.2-rc.5` 和 `0.2.3-alpha.4` 没有对应的24私助发布包。

</details>

<a id="使用本包"></a>
## 使用本包

### 配置与密钥

工作区 `AGENTS.md` 的唯一 JSON 配置块保存非秘密配置及环境变量引用，重载时重新校验；无效输入不会替换生效配置。密钥放在服务器环境或工作区私有 `.24pa/secrets.json`（权限 `0600`），同名环境变量优先，密钥值不进入提示或备份。

| 环境变量 | 用途 |
| --- | --- |
| `PA24_WORKSPACE` | 首次启动绑定的绝对工作区目录，也可在面板或 dsh 设置中选择。 |
| `PA24_ROUTER_WORKSPACES` | 获准试点的 SQLite 工作区 ID，取自 `.24pa/ledger-identity.json` 的 `workspaceId`，逗号分隔；设置后覆盖旧进程开关，空名单不选择工作区。 |
| `PA24_ROUTER_ENTRY` | 默认关闭；仅在未配置工作区名单时，为整台隔离宿主启用旧分派验收路径。 |
| `PA24_PG_DSN` | 既有 PostgreSQL 部署的连接串，账本使用独立 `pa24` schema。 |
| `PA24_FEISHU_APP_ID` / `PA24_FEISHU_APP_SECRET` | 飞书自建应用凭据，适用于 `feishu` 模式。 |

| 配置组 | `AGENTS.md` 字段与说明 |
| --- | --- |
| 基本与存储 | `mode`（`demo`／`feishu`）、`storage`（默认 `sqlite`，账本为工作区 `data/pa24.db`）、`larkProfile`、`ownerOpenId`、`timeZone`、`appIdEnv`／`appSecretEnv`／`pgDsnEnv`。显式选择 `postgres` 时才需要外部数据库。 |
| 来源与渠道 | `folderToken`、`wikiNodeToken`、`tasklistId`、`calendarId`、`calendarChannel`／`todoChannel`／`notifyChannel`（`feishu`／`wecom`），以及权威来源登记表 `sources`。企微用于日程、待办和单向通知，不提供收信。 |
| 执行与模型 | `maxWorkers`、`enabledWorkers`、`workerModels`、`extraBusinessSkills`（允许模型驱动运行使用的工作区业务 Skill）。模型、预算与语音参数在「参数配置」核对并保存。 |
| 语音 | `tts`：`engine`（`none`／`melo`／`volcengine`）、`voice`、`volcKeyEnv`、`meloDir`。 |
| 本地扩展 | `extraLocalTools`：`subagent_codex`、`subagent_claude_code`、`mcp__qwennote__*` 或精确工具名，以及 `mcp__tencent-docs__*`。只扩展本地会话，未挂载项会被过滤并在健康检查中提示。 |

飞书接入以随包 [feishu-setup.md](feishu-setup.md) 为准；企微与微信分别阅读 [wecom-setup.md](wecom-setup.md) 和 [weixin-setup.md](weixin-setup.md)。

### 已登记来源

在「参数配置 → 日历与待办来源」登记个人、公司或项目资源，保存身份、用途、可见范围、默认角色、映射与读写意图。登记本身不授予平台权限；普通浏览读取保存的观察，明确核验或对话查询才访问平台。

日程查询聚合已启用来源，写入按明确来源、映射或默认来源确定唯一目标。待办沿用同一登记与证据模型，来源默认角色支持 `all`、`responsible`、`following`、`assigned`、`creator`；本次明确角色只覆盖本次查询。所有变更绑定原平台对象、来源和授权，平台待办完成状态与助理交办验收分别记录。

`sources` 是来源权威。旧字段只生成稳定迁移候选，保存编辑器后才物化；显式空登记保持为空。修改默认来源不会改绑既有对象或计划，移除来源也不会删除远端对象和历史。

### 预设与工具

- 同一「24私助」预设组合 dsh 标准工具与 `pa24-agent`，实际工具面按入口、父子关系、工作区、角色、Skill 声明和交办授权裁剪。远程入口与 Worker 使用业务白名单，本地维护权限不会随预设继承。
- 八个 `pa24_*` 业务工具覆盖接入、协调、工作、运行、资料和记忆。时钟型提醒使用原生日历，`tool-schedule` 不加入预设。
- Codex／Claude Code 委派须安装对应 provider 并由 `extraLocalTools` 显式开启。QwenNote 与腾讯文档分别经宿主 MCP／官方插件连接后再放行；腾讯文档按需加载，使用通配名，连接前已打开的本地会话需新建。
- `ralph` 仅用于本地会话中的明确请求。Shell、任意文件、听记、配置、密钥与 JSON 记忆维护不向远程业务执行开放。

<a id="交办与回执"></a>
### 交办与回执

默认保留原入口。隔离试点在启动 DSH 前设置 `PA24_ROUTER_WORKSPACES`，只选择已授权的 SQLite 工作区。`PA24_ROUTER_ENTRY=1` 仅在未配置名单时用于整台隔离宿主的兼容验收。

在试点中，一条消息可产生多项交办，每项分别保存原话依据、分派决定、授权、运行和固定投递目标。合并回执列出各项编号；引用单项结果只续办该项，引用合并回执而目标不明时先请本人选择。旧角色委派不能扩大单项授权。

- 日程与待办共用 `sourceWorkActions` 动作契约，区分读取、创建、修改、完成、取消和提醒能力。每次调用按适用范围重新核对来源、角色与授权；修改、完成、取消和提醒等既有对象操作还须核对原对象。
- 模型可识别本人、正文、清单、日程与相对日期；代码按收到消息时的工作区时区解释日期并核对写入同意。需要确认时，本人单独发送预览中的完整确认指令。
- 多项查询只汇总获准且实际可读的来源，覆盖缺口随结果展示。清单登记本身不能证明一次平台查询成功。
- 微信沿用原绑定和消息引用；只有符合条件且明确未送达的计划结果才可回退飞书，未知结果先核对。
- 电脑端「现在核对」只检查原操作和对象；「明确补投此结果」只重投已确认未送达且允许重试的原通知。两者都不重跑业务。

隔离消息入口启用后，`pa24/start` 报告该入口的启动步骤，`pa24/delivery` 覆盖所有工作区 Outbox 投递；入口关闭时两类事件都不发出。缺少事件不能判定未送达；监听方应只读处理出站行，不记录消息原文。类型见 [host-events.ts](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/host-events.ts)。

<a id="查阅版本和证据"></a>
### 查阅版本和证据

本地管理端通过 `ontology.catalog`、`ontology.read` 和 `ontology.act` 查阅对象、关系、证据及获准动作。下面示例使用仓库真实宿主测试的请求封装，并非独立 SDK；`workspaceBinding` 必须取自当前面板状态，切换工作区后重新读取。

```js
const request = (type, data = {}) => host.api('action', { type, workspaceBinding, ...data })
const { workspaceId } = await request('ontology.catalog')
const read = ref => request('ontology.read', { ref })
const plan = await read({ workspaceId, kind: 'acceptedPlan', id: 'day:Asia/Shanghai:2026-12-12' })
const first = plan.relations.find(row => row.purpose === 'contains')
if (first) console.log(await read(first.target))
```

将日期和时区替换为实际值，沿 `relations[].target` 保留原采纳版本和选中项。计划项的 `facts.delivery` 区分 `scheduled`、`produced`、`delivered`、`unknown`；`evidence` 记录来源与时间，`missing` 列出缺口。日程留时、待办完成、形成文档和实际交付分别取证。

- `daily_plan_confirm` 只采纳主人选定的当前建议；引用关系以 `schedules`、`fulfills`、`context` 区分排期、成果和背景。日终复盘沿原采纳版本核对，后续验收不会改写旧复盘。
- 在隔离入口核对重点时，单独提问以固定原工作日、时区、版本和选中项；引用答复追问证据，失去权限的项目保持未知。
- 手写资料沿 `noteVersion`、`reviewedBy`、`hasCandidate` 核对内容版本、审核范围和候选。批准内容后，每个候选仍需核对目标、时区、参数指纹并单独确认，才能以 `ontology.act` 的 `executeCandidate` 执行。
- QwenNote 保存以实际读取的原始编号和正文为依据，需本人明确确认；浏览列表不会自动同步或保存。
- 历史记录缺少关系、用途或来源时按缺口展示。对象接口与隔离用例详见[对象与证据研究](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/research/24PA-第二阶段-对象与证据.md)。

<a id="备份与恢复"></a>
<a id="backup-and-recovery"></a>
### 备份与恢复

`pa24_maintenance` 提供 `backup_create`、`backup_verify`、`backup_preview` 和 `backup_restore_check`。

1. **创建**：将账本、工作区 `AGENTS.md`、`.24pa/`、`.dsh/skills/`、插件状态及宿主会话、存储和附件收集到所有源目录之外的目的地。`.24pa/secrets.json` 及其临时写入文件排除在外；符号链接会使备份失败。宿主持久化路径被覆盖时，在插件行同步配置 `backupSessionsRoot`、`backupStoragesRoot`、`backupAttachmentsRoot`，指向实际目录。
2. **校验**：核对清单覆盖范围、文件哈希、账本归属和关系，并在隔离副本打开账本与原生 Session。缺失能力标为未检查。当前备份格式为 4；格式 3 可读，格式 2 的 SQLite DB／WAL 集合不能证明一致性。
3. **演练**：先预览恢复影响，再用预览令牌和新的隔离目标确认 `backup_restore_check`。隔离标记阻止副本被正常激活，原工作区和源备份保持不变。
4. **切换**：生产恢复需单独授权。先核对凭据、远端对象、未决动作、待发结果、计划和预算，再按[备份恢复指南](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/Manticore-备份恢复.md)人工切换。

SQLite 使用原生在线备份生成独立一致快照；既有 PostgreSQL 使用 `pg_dump` 和隔离恢复环境。各在线文件有各自采集时间，联合备份不承诺跨系统同一事务时点。

工作区 `.24pa/ledger-identity.json` 必须与账本一起备份。新工作区使用独立空账本；路径迁移或恢复后显式绑定目标，并确保同一状态目录只有一个宿主写入。归属不明时先检查隔离副本，不能通过清空归属或补造身份绕过校验。

<a id="plan-and-reminder-recovery"></a>
### 失败与升级恢复

- 外部写入或发送结果未知时，沿原操作编号、目标、对象和回执核对；已有接纳依据时只修复本地记录，避免重复业务动作或通知。
- 专业 Worker 优先沿原运行与原会话接着办。仅首次启动无法继续且能排除已有工具调用和平台操作时，才可在原交办下重新启动一次；受管业务 Skill 保留原运行待核对。
- 同一 `$DSH_HOME/24pa` 同时只允许一个宿主写入。升级前记录实际 CLI、Profile、入口和存储；回退时成套恢复，不能让新旧宿主共用账本。
- 当前 SQLite 最新 schema 为 **46**，其中 43–46 是 SQLite 增量；PostgreSQL 保留既有实现和历史数据兼容，新增开发与验收面向 SQLite。
- 发布版 `.1` 到 `.2` 的 schema 39→42、源码新增迁移和旧版本补充检查统一维护在[初始化指南](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/24PA-初始化指南.md#升级与健康检查)。

<a id="理解实现"></a>
## 理解实现

| 层次 | 主要职责与代表模块 |
| --- | --- |
| 交互入口 | `feishu-entry.ts` 统一飞书接纳、身份复核、收件分发、原引用与恢复判断；`weixin-entry.ts` 处理微信；`panel.ts` 分派桌面 RPC。 |
| 需求理解 | `requirement.ts`、`requirement-model.ts` 等把原话转成结构化动作、对象、范围与澄清项；业务模块保留独立校验。 |
| 交办与授权 | `routing-entry.ts`、`work-router.ts`、`work-authorization.ts` 管理触发、决定、交办、授权及续办。 |
| 业务模块 | `source-actions.ts` 统一日程与待办动作；`plan-results.ts` 的 `planResultBusiness` 统一计划结算和通知策略；其他模块负责 Skill、记忆、资料与工作方法。 |
| 公共执行 | 运行准入、计划调度、Outbox、控制和恢复；`run-history.ts` 的 `RunHistory.overview`／`workList` 统一桌面概览和交办列表读取。 |
| 基础设施与适配 | `sqlite.ts`、`repo/`、DSH Session／Schedule、飞书／企微连接器和密钥存储。 |

Runtime 负责依赖装配、宿主会话与工作区生命周期。飞书传输和 Inbox 直接调用同一个 `FeishuEntry`；计划仓储持久化业务模块给出的结算与通知意图；桌面面板不再直取仓储拼装概览。普通概览与列表读取不触发平台探测或新增业务写入。

### 源码地图

| 文件 | 职责 |
| --- | --- |
| [`cordis.patch.yml`](cordis.patch.yml) | 生成的 Profile 补丁层：预设与宿主插件。 |
| [`src/index.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/index.ts) | 包入口、配置模式与 Runtime 装配。 |
| [`src/runtime.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/runtime.ts) | 宿主、会话、工作区和模块生命周期。 |
| [`src/tools.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/tools.ts) | 工具注册、角色工具面和权限裁剪。 |
| [`src/panel.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/panel.ts) | 桌面端点与动作分派。 |
| [`src/feishu-entry.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/feishu-entry.ts) | 飞书入站、引用接续与入口恢复。 |
| [`src/plan-results.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/plan-results.ts) | 计划结算、通知策略与投递前复核。 |
| [`src/run-history.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/run-history.ts) | 授权的桌面读取投影、历史和导出。 |
| [`src/db.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/db.ts) | 数据库接口与增量迁移清单。 |
| [`src/backup-restore.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/backup-restore.ts) | 备份校验与隔离恢复。 |

进一步阅读：[产品规格](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/24PA-v1-SPEC.md) · [整体设计](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/24PA-整体设计方案.md) · [ADR-0001](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/adr/0001-workspace-session-boundaries.md) · [研究与验收记录](https://github.com/benz-ai-x/dsh-24-PA/tree/main/docs/research/)。

<a id="已知限制与遗留事项"></a>
<a id="known-limitations-and-deferred-work"></a>
## 已知限制与遗留事项

- 管理界面只面向电脑端；原生平台 App 保持各自行为。
- 外部模型与平台的回归使用受控替身。真实账号角色、租户／Lark 地区兼容性、设备提醒、QwenNote OAuth 与硬件、供应商账单须按部署环境核验。
- 手写识别准确率尚未量化，视觉路由须在 `workerModels` 显式配置。
- 企微日程目前使用授权范围和前后 30 天查询窗口；命名日历容器、完整组织者证据、邀请与个人提醒编辑仍有适配缺口，会明确报告。
- 模型与预算统计覆盖受管 Skill 和普通交办，不包含自由对话、外部 CLI 委派、TTS 与升级前请求；估算不等于供应商账单。
- 使用 0.2.0 发布线的宿主须另装版本匹配的 schedule 伴随件才提供计划服务，具体见版本表与初始化指南。
- 备份校验和隔离恢复演练不构成生产恢复成功，切换须独立核验和授权。

### 维护者

在 `packages/24pa` 执行：

```sh
npm ci
npm run build -- --noUnusedLocals --noUnusedParameters
npm run preset:check
node --check client.js
node ../../scripts/check-readmes.mjs
npm run test:sqlite
```

`cordis.patch.yml` 由 `scripts/sync-preset.mjs` 按锁定的 dsh 标准预设生成，请修改来源并运行 `npm run preset:sync`。需要联调相邻 DSH 源码时，先构建该源码，再运行 `PA24_LINK_DSH=1 npm run prepare`；去掉开关后重新 `npm ci` 可恢复锁定依赖。宿主选择、外部替身和完整验收入口见[测试说明](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/tests/README.md)。

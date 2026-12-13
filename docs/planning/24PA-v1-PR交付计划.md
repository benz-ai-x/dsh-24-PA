# 24私助（24PA）v1 PR 交付计划

## 核对每次定时任务的授权和结果（规格 2.34）

对应故事 181、S48。 #400 在 #399 合并并验收后交付。验证晨报模板、智能计划、原时区与原收件人，使用隔离时钟和真实宿主核对到点、授权、预算等待、并发重启和结果补投。

## 逐项核对今日重点与成果（规格 2.33）

对应故事 180、S47。 #399 在 #396、#398 合并且验收通过后交付。用同一工作日中不同完成标准的三项重点核对采纳、排期与成果、跨日引用和日终复盘。区分平台替身、真实宿主与真人验证。

## 会议资料与单项行动确认（规格 2.32）

对应故事 179、S46。 #398 在 #396 合并且验收通过后独立交付。用脱敏资料验证同名和缺失关联、单项确认、旧入口、并发和恢复。桌面按 T20 验收。区分模型与平台替身、审核回调、真实听记和手写识别质量。

## 个人微信交办与原入口回传（规格 2.31）

对应故事 178、S45。 #397 在 #396 合并且验收通过后独立交付。演示绑定本人查询、引用待办改期和原路回传。复验绑定切换、重启重复收件、原投递恢复、周期计划回退和既有升级路径。真实微信试用需按当次授权单独记录。

## 跨来源待办与引用变更（规格 2.30）

对应故事 177、S44。 #396 在 #405 合并与 #395 验收后独立交付。演示同名待办跨平台查询、引用一项调整截止、引用改期回执完成同一项，以及明确清单创建。按 SQLite 副本核对撤权、换绑、部分失败、并发和重启。

## 飞书分派与日程变更（规格 2.29）

第三阶段按 [#391](https://github.com/benz-ai-x/dsh-24-PA/issues/391) 的依赖推进。[#392 的基线审计](../research/2026-12-13-第三阶段本体覆盖审计.md)由 #404 独立交付。第一组功能 PR 负责故事 176、S43。依次交付 #393 共用动作与运行时复核、#394 工作区分派与引用澄清、#395 创建后引用改期和原生日程核验。每票提供隔离验收与未测范围，合并后按票关闭。

#396 待办、#397 微信、#398 资料、#399 规划与复盘已分别交付。剩余 #400 到点交办、#401 人员与项目、#402 桌面流程和 #403 联合验收与退回演练共用一个功能 PR。

按票分别提交、记录验收证据。#400 与 #401 的跨组前置已满足。二者通过组内验收后推进 #402，再推进 #403。授权范围内的开发与演练完成后统一建 PR，集中审查和合并。按票核对验收与关闭条件，真实写入、发布和生产切换另行授权，未验项目保留待验。

## 快速配置与日常使用（2026-12-12）

[PR #390](https://github.com/benz-ai-x/dsh-24-PA/pull/390) 统一交付下列 11 张实施票及 DSH 0.3.0-rc.1 适配。依赖按同一 PR 内的提交与验收记录推进。

[规格 2.28](../24PA-v1-SPEC.md) · [总票 #378](https://github.com/benz-ai-x/dsh-24-PA/issues/378) · [TODO 与逐票依赖](24PA-快速配置与日常使用-TODO.md)。UX01–UX11 各自交付独立可演示的功能或验收结果，沿用既有功能分组，不复用历史编号。

- UX01 / [#379](https://github.com/benz-ai-x/dsh-24-PA/issues/379)　第一次打开即可选目标、创建专用空间并开始本地对话（S40）
- UX02 / [#380](https://github.com/benz-ai-x/dsh-24-PA/issues/380)　集中查看应用能做什么、还缺什么和下一步（S41）
- UX03 / [#381](https://github.com/benz-ai-x/dsh-24-PA/issues/381)　从体验模式完成飞书登录核验与本人确认（S41）
- UX04 / [#382](https://github.com/benz-ai-x/dsh-24-PA/issues/382)　保存参数时保持工作区配置文件的隐私权限（S41）
- UX05 / [#383](https://github.com/benz-ai-x/dsh-24-PA/issues/383)　用名称选择日历、任务清单及文档位置（S41）
- UX06 / [#384](https://github.com/benz-ai-x/dsh-24-PA/issues/384)　将授权到期和连接失败变成可直接处理的下一步（S41）
- UX07 / [#385](https://github.com/benz-ai-x/dsh-24-PA/issues/385)　按需推荐配置并给出第一件可完成的事（S41）
- UX08 / [#386](https://github.com/benz-ai-x/dsh-24-PA/issues/386)　首页只突出今天的事、待决定事项和对话（S42）
- UX09 / [#387](https://github.com/benz-ai-x/dsh-24-PA/issues/387)　分开常用偏好、应用连接和高级管理（S42）
- UX10 / [#388](https://github.com/benz-ai-x/dsh-24-PA/issues/388)　用一句话完成应用接入和晨报配置（S42）
- UX11 / [#389](https://github.com/benz-ai-x/dsh-24-PA/issues/389)　验证普通用户能否独立完成配置并恢复异常（S42）

## 既有记录

分组记录：2026-10-19；协作流程整理：2026-10-24；桌面五卡 UI/UX 同步：2026-10-25；首页与全站中英文同步：2026-11-01。用户已确定“一个 PR 交付一个可以实际使用的功能，可以包含多个 Issue”，已发布的工单按本轮命名与原型反馈同步到 [规格](../24PA-v1-SPEC.md)（当时为 2.15 / Manticore）和 [父规格 #1](https://github.com/benz-ai-x/dsh-24-PA/issues/1) 重新校准；v1 的 44 张工单已全部发布。

本文保存 v1 功能分组、依赖与后续修订记录。领取或推进实施票、规划分支、创建或合并 PR 时，按 [交付流程](../agents/delivery.md) 执行；目标基线与授权范围按 [产品基线](../agents/product.md) 确定。表中旧功能描述保留版本背景，实施时核对已确认的新修订。可丢弃原型及其证据见 [原型验收记录](../prototypes/24PA-原型验收记录.md)，不计入下面 12 个生产功能 PR。

## 校准结果与交付单位

P01–P44 的稳定编号、分组与依赖继续保留，正文和覆盖映射校准到规格 1.2。中文名为24私助，英文名为24PA；统一预设同时承接本地交办和维护，Worker 按实际父会话与入口隔离。只读飞书接入、记忆正文展示、六页导航与 UI/UX 验收分配到原有功能，补齐故事 111–118、场景 S27–S30 和 T20。

共 **44 张工单**：43 张实施票组合成 **12 个功能 PR**，P40 跟踪整体发布验收，不预设独立 PR。P 编号为稳定规划编号，不表示执行顺序；GitHub 编号是实际事项。完整依赖顺序、验收与 118 条故事/30 场景/20 测试组映射见 [工单清单](../history/24PA-v1-工单拆分草案.md)。

工单按「一次独立工作上下文可完成的完整流程」描述粒度；持久化、授权、操作回执与恢复随首个使用它的业务一起交付。功能分组数量仅在实现证据证明需要时调整；分支、依赖和验收规则统一见交付流程。

## 功能分组

“前置 PR”是完整功能合并所需的直接前置，已去除传递边。各 Issue 保留具体技术阻塞，编号不表示全部串行。

| 功能 PR | 包含的工单 | 前置 PR | 合并后可以完成的操作 |
|---|---|---|---|
| F01 工作区助理与随手记 | [P01 / #3](https://github.com/benz-ai-x/dsh-24-PA/issues/3)、[P02 / #4](https://github.com/benz-ai-x/dsh-24-PA/issues/4)、[P03 / #5](https://github.com/benz-ai-x/dsh-24-PA/issues/5)、[P14 / #6](https://github.com/benz-ai-x/dsh-24-PA/issues/6)、[P41 / #7](https://github.com/benz-ai-x/dsh-24-PA/issues/7) | 无 | 选择目录，通过统一24私助预设交办并维护配置；只读查阅飞书接入和按需诊断；飞书或本地发起备忘，Worker 保存真实文档并向原入口返回出处。 |
| F02 并行事项与记忆维护 | [P04 / #8](https://github.com/benz-ai-x/dsh-24-PA/issues/8)、[P05 / #9](https://github.com/benz-ai-x/dsh-24-PA/issues/9)、[P06 / #10](https://github.com/benz-ai-x/dsh-24-PA/issues/10)、[P07 / #11](https://github.com/benz-ai-x/dsh-24-PA/issues/11)、[P42 / #12](https://github.com/benz-ai-x/dsh-24-PA/issues/12)、[P36 / #13](https://github.com/benz-ai-x/dsh-24-PA/issues/13)、[P43 / #14](https://github.com/benz-ai-x/dsh-24-PA/issues/14)、[P44 / #15](https://github.com/benz-ai-x/dsh-24-PA/issues/15) | F01 | 按实际发起会话委派至少五项原生 Worker 工作，查看、继续、停止及恢复；在同一助理会话 CRUD/手工整理 JSON，面板直接展示正文、筛选和修订信息；注册新专业职责。 |
| F03 任务与项目清单 | [P08 / #16](https://github.com/benz-ai-x/dsh-24-PA/issues/16)、[P09 / #17](https://github.com/benz-ai-x/dsh-24-PA/issues/17)、[P17 / #18](https://github.com/benz-ai-x/dsh-24-PA/issues/18) | F02 | 创建、完成、调整任务，拆解项目和个人事务，查看实际进展；多个 Worker 修改同一任务得到一致结果。 |
| F04 日程与会议安排 | [P10 / #19](https://github.com/benz-ai-x/dsh-24-PA/issues/19)、[P11 / #20](https://github.com/benz-ai-x/dsh-24-PA/issues/20)、[P12 / #21](https://github.com/benz-ai-x/dsh-24-PA/issues/21) | F03 | 查询忙闲与关联任务影响、安排本人日程、邀请指定参会人，随后改期或取消并获得真实回执。 |
| F05 个人提醒与免打扰 | [P15 / #22](https://github.com/benz-ai-x/dsh-24-PA/issues/22)、[P18 / #23](https://github.com/benz-ai-x/dsh-24-PA/issues/23)、[P20 / #24](https://github.com/benz-ai-x/dsh-24-PA/issues/24)、[P21 / #25](https://github.com/benz-ai-x/dsh-24-PA/issues/25) | F02 | 在本地24私助会话设置偏好；飞书设置单次或周期提醒，主动收到通知，支持稍后、停止、静默和休假；固定提醒在模型不可用时仍运行。 |
| F06 手写笔记整理与人工审核 | [P28 / #26](https://github.com/benz-ai-x/dsh-24-PA/issues/26)、[P29 / #27](https://github.com/benz-ai-x/dsh-24-PA/issues/27)、[P31 / #28](https://github.com/benz-ai-x/dsh-24-PA/issues/28)、[P32 / #29](https://github.com/benz-ai-x/dsh-24-PA/issues/29) | F02 | 通过飞书 App 拍照提交一页笔记，得到待审文档，批准或退回指定版本；修改后重新审核，文档显示真实审核状态。 |
| F07 多页笔记与集中复核 | [P30 / #30](https://github.com/benz-ai-x/dsh-24-PA/issues/30)、[P33 / #31](https://github.com/benz-ai-x/dsh-24-PA/issues/31) | F05、F06 | 整理多页、小字及图示，按原稿定位疑点，通过待审队列和有节制的提醒完成批量复核；dsh 只读审核页展示版本和真实状态，批准仍通过本人飞书确认。 |
| F08 事项交办与持续跟进 | [P13 / #32](https://github.com/benz-ai-x/dsh-24-PA/issues/32)、[P19 / #33](https://github.com/benz-ai-x/dsh-24-PA/issues/33)、[P22 / #34](https://github.com/benz-ai-x/dsh-24-PA/issues/34)、[P23 / #35](https://github.com/benz-ai-x/dsh-24-PA/issues/35) | F04、F05 | 明确授权交办或发信，持续跟踪等待项和周期事项；任务、会议改期取消会更新提醒，催办默认提醒本人。 |
| F09 每日规划与定期回顾 | [P16 / #36](https://github.com/benz-ai-x/dsh-24-PA/issues/36)、[P24 / #37](https://github.com/benz-ai-x/dsh-24-PA/issues/37)、[P25 / #38](https://github.com/benz-ai-x/dsh-24-PA/issues/38) | F08 | 开启晨报、规划时间块、处理插单、进行晚间及每周回顾；智能周期工作通过原生 Schedule 唤醒顶层 Lead 后委派。 |
| F10 会议资料与纪要行动 | [P26 / #39](https://github.com/benz-ai-x/dsh-24-PA/issues/39)、[P27 / #40](https://github.com/benz-ai-x/dsh-24-PA/issues/40) | F09 | 会前收到有出处的资料包，会后把文字材料整理成纪要，选择行动创建任务或日程。 |
| F11 审核笔记的行动与综合查询 | [P34 / #41](https://github.com/benz-ai-x/dsh-24-PA/issues/41)、[P35 / #42](https://github.com/benz-ai-x/dsh-24-PA/issues/42) | F07、F10 | 从已审核笔记中单独授权执行行动，查询可信历史决定，并在今日概览和晨报中看到等待及待审事项。 |
| F12 运行维护与数据恢复 | [P37 / #43](https://github.com/benz-ai-x/dsh-24-PA/issues/43)、[P38 / #44](https://github.com/benz-ai-x/dsh-24-PA/issues/44)、[P39 / #45](https://github.com/benz-ai-x/dsh-24-PA/issues/45) | F11 | 完善已交付运行页的健康和预算诊断、处理会话归档及计划，完成配置/JSON/PG/会话/原稿/审核快照联合备份恢复；明确发现缺失数据、授权失效和能力降级。 |

F06 是最早可实际使用的手写完整流程：收图、识别、写文档、待审通知、本人批准/退回、修改失效均交付；F02 合并后可与任务/日程/提醒分支并行推进。F07 增加多页增强和集中复核。常规助理和全部手写能力均属于 v1。

## v1 后续功能（规格 1.3 起）

| 功能 PR | 工单 | 前置 PR | 合并后可以完成的操作 |
|---|---|---|---|
| F13 预设并入标准模式能力 | P45（故事 119） | F01–F12 全部合并 | 本地24私助会话在交办与维护之外直接使用标准模式编程工具全集（终端、文件、检索、计划、压缩、todo/web、通用 subagent/workflow 委派、ralph）；飞书入口与 Worker 边界不变；安装 provider 并在 extraLocalTools 开启后获得 codex/claude-code 外部 CLI 委派。 |
| F14 提示词结构化（LangGPT 对标） | [P46 / #62](https://github.com/benz-ai-x/dsh-24-PA/issues/62)（调研见 [研究清单](../research/提示词结构化-LangGPT对标与改进清单.md)） | F01–F12 全部合并 | 内置提示词集中于 `src/prompts.ts` 并带版本；Lead 规则按「身份/协调/业务/安全」分节注入；Worker persona 统一「职责/完成标准/边界/输出要求」四节；工作区 AGENTS.md 自然语言规则注入系统提示（只能收紧不能放宽）；委派与定时唤醒 prompt 模板化并带安全重申；`workerModels` 路由可选 `simplePersona` 简化结构；提示词关键锚点有快照测试守护。 |
| F16 企微日程待办渠道 | P48（故事 122–123，研究见 [F16 研究](../research/F16-企微日程待办实现研究.md)） | F17 合并（设置分区先行，无代码依赖，仅交付顺序） | 工作区配置 `calendarChannel`/`todoChannel`/`notifyChannel` 按域切换到企业微信后：助理经 wecom-cli 查询/创建/取消企微日程、创建/完成企微待办（写操作过 staged 账防重，unknown 提示核对）；提醒与汇报经企微机器人 markdown 单向推送（目标取授权真人）；`pa24_connection` 提供 wecom-setup 指南与授权诊断（未授权/过期/企业不可用 nextSteps）；wecom-cli 状态进入维护健康面板。 |
| F17 设置分区管理工作区 | P49（故事 124） | F01–F12 全部合并 | dsh 设置模态出现「24私助」分区：完成工作区绑定/切换、配置重载、生效配置查看（复用面板既有 RPC 与组件）；顶部可跳转打开24私助面板；侧栏面板入口保持不变。 |
| F24 手写识别质量 | [P56 / #81](https://github.com/benz-ai-x/dsh-24-PA/issues/81)（故事 130，已交付 PR #82，研究见 [F24 研究](../research/F24-手写识别质量实现研究.md)） | F01–F12 全部合并 | vision-route 健康项升级能力判定（疑似纯文本模型显式 warn）；待审文档空段省略、单页不重复分页转写；handwriting persona v2 长度纪律。 |
| F25 默认 SQLite 存储 | [P57 / #84](https://github.com/benz-ai-x/dsh-24-PA/issues/84)（故事 131，研究见 [F25 研究](../research/F25-SQLite默认存储实现研究.md)） | F01–F12 全部合并 | 存储改默认 SQLite（工作区 data/pa24.db、WAL、node:sqlite，宿主 Node 满足包 engines 即可，22.22.1 实证）、可选 PostgreSQL（`storage: "postgres"` 显式声明）；方言适配层（共享迁移清单与业务 SQL，残留 PG 方言即抛错）；备份改 checkpoint 文件拷贝；双后端测试矩阵；随票反向修订 SPEC 三处「不使用 SQLite」条款。 |
| F28 存储缝收口 | [P60 / #100](https://github.com/benz-ai-x/dsh-24-PA/issues/100)（故事 132，已交付 PR #103） | F25 合并 | 纯重构：runtime/reminders 裸 SQL 清零，repo 成为唯一 SQL 作者；PaDb 新增 `backup()`（SQLite=checkpoint+WAL optional 件、PG=pg_dump）；`as SqliteDb` 强转消失；死文案修正。 |
| F29 手写审核管线提取 | [P61 / #101](https://github.com/benz-ai-x/dsh-24-PA/issues/101)（故事 133，已交付 PR #104） | F28 合并 | 纯搬家：手写簇 13 方法（-842 行）→ `src/handwriting-pipeline.ts` HandwritingPipeline（HandwritingDeps 15 项注入，接口 8 方法）；FakeFeishuTransport 归宿 feishu.ts（demo 模式生产传输）。 |
| F30 企微域收拢 | [P62 / #102](https://github.com/benz-ai-x/dsh-24-PA/issues/102)（故事 134，已交付 PR #105） | F29 合并 | 纯搬家：企微簇 14 方法＋authTick（-473 行）→ `src/wecom-channels.ts` WecomChannels（WecomDeps 11 项）；渠道选择语义与角色绑定留 runtime。 |
| F31 深模块 deps 公共子集 | [P63 / #106](https://github.com/benz-ai-x/dsh-24-PA/issues/106)（故事 135，已交付 PR #108） | F30 合并 | 纯接口收敛：`src/channel-deps.ts` SharedChannelDeps 六字段基接口（两实例逐字重复证明）；cli 统一 `{bin, timeoutMs}`；runtime `baseChannelDeps()` 单点接线＋共享测试桩。 |
| F32 周期服务域深化 | [P64 / #107](https://github.com/benz-ai-x/dsh-24-PA/issues/107)（故事 136，已交付 PR #109） | F31 合并 | 纯搬家：周期服务簇 13 方法（~533 行）→ `src/digest-service.ts` DigestService（DigestDeps extends SharedChannelDeps 首个复用者）；**F19 语音投递在此模块内扩展**。 |
| F33 CLI 网关合一 | [P65 / #110](https://github.com/benz-ai-x/dsh-24-PA/issues/110)（故事 137，已交付 PR #111） | 无 | 纯重构：lark/wecom 网关 8 段同构进程管理提取 `src/cli-gateway.ts` runCliProcess 骨架＋fail(kind) 四态错误工厂；信封判定留域薄层；对外签名/错误类零改动，两域测试原地绿证零行为变化。 |
| F18 QwenNote 听记接入 | [P50 / #70](https://github.com/benz-ai-x/dsh-24-PA/issues/70)（故事 125，已交付 PR #95＋#113，#70 已关，研究见 [F18 研究](../research/F18-QwenNote听记MCP接入研究.md)） | F01–F12 全部合并（extraLocalTools/prompts.ts/向导三件套随 F13–F15 已交付） | profile 配置 dsh-mcp-client 条目（stdio＋mcp-remote OAuth 桥，serverName=qwennote）并经 extraLocalTools 放行后：本地24私助会话可查询主人 QwenNote 录音卡的听记（最近列表、转写与纪要读取），引用带来源标注；行动提炼走既有候选行动→审核→行动授权；仅本地会话可用，飞书入口与 Worker 不放行；初始化指南含听记接入节（首次授权本人浏览器完成）与诊断三态。 |
| F19 晨报复盘语音投递 | [P51 / #72](https://github.com/benz-ai-x/dsh-24-PA/issues/72)（故事 126，2.3 修订，研究见 [F19 研究](../research/F19-晨报复盘语音投递实现研究.md)） | F01–F12 全部合并（建议排 F16 之后：同改 outbox 投递分派） | AGENTS.md `tts` 配置块二选一引擎（Melo 本地＝子进程 sherpa-onnx＋ffmpeg、需 `meloDir`；豆包云＝HTTP unidirectional、需 `volcKeyEnv` 环境变量引用＋音色）后：digest 计划开启 voice（per-plan，`digest_control` 可调）到点先送达合成的原生语音消息（bot 身份经 lark-cli --audio），紧跟全文文本兜底；语音正文为口播变体（剥离元数据行）并截断上限；引擎未配置/缺依赖/合成失败降级文本不中断；面板语音设置区（预检/测试语音）；初始化指南补 TTS 前置项（含豆包控制台两坑）。 |
| F23 接入绑定体验 | [P55 / #80](https://github.com/benz-ai-x/dsh-24-PA/issues/80)（故事 129，研究见 [F23 研究](../research/F23-接入绑定体验实现研究.md)） | F01–F12 全部合并（F15/F16 向导已交付） | 新向导「先全量、后集中」：配置开始即交付本人操作全量清单＋提前发起的授权链接，一口气做完一次集中验收（往返 N → ≈2）；本人报完成后 agent 自动循环 check/wecom_check 按 nextSteps 收敛一次汇总；wecom 服务授权失效（850002/850003）经通知渠道主动推送续期链接。面板承载 QR/Secret 输入后置另立项。 |
| F20 设置单入口与企微接入模块 | [P52 / #73](https://github.com/benz-ai-x/dsh-24-PA/issues/73)（故事 124 修订＋127，已交付 PR #74） | F01–F12 全部合并（F16 渠道已交付） | dsh 设置单入口收编工作区配置（故事 124 修订）；面板「企微接入」模块：渠道配置（日程/待办/推送各自 feishu 或 wecom）、CLI 与授权真人身份、服务级授权状态（通过/未授权/已过期/企业不可用）与平台续期指引原文，一键发起只读检查。 |
| F40 产品 skill 化地基＋晨报卡配置面 | P61（故事 142，已交付 PR #142＋rc.2.9） | F01–F12 全部合并 | profile 挂 dsh-skill 三包；内置三任务 skill（模板轨）；`digest_plan.skill`（迁移 v13）；晨报复盘卡时间内联编辑/语音开关/skill 选择/立即运行一次（`digest.reschedule/set-skill/run-now`）。 |
| F41 自定义任务 skill 与计划迁移 | P62（故事 143，已交付 PR #142＋rc.2.9） | F40 合并 | 工作区 `skills/*.md` 自定义 skill 走 agent 轨（planningFacts 输入＋skill 完成标准验收）；会前准备等既有计划迁移；权限只收紧。 |
| F42 Worker persona 迁 skill | P63（故事 144，已交付 PR #143＋rc.2.9） | F40 合并 | 六角色 persona 自内置提示词源迁 runtime 注册的内置 skill（行为等价＋快照随迁；simplePersona 为 skill 变体）。 |
| F43 接入向导 skill 化 | P64（故事 144，已交付 PR #143＋rc.2.9） | F40 合并 | feishu-setup/wecom-setup 成为接入 skill 正文，agent 按其执行一次交付＋自动验收（F15/F23 口径不回退）。 |
| F44 业务工作流 skill 化 | P65（故事 144，已交付 PR #142＋rc.2.9） | F40、F41 合并 | 备忘审核流/手写管线行为参数经 skill 可调；自定义业务 skill 受控放行（权限平台层强制）。 |
| F45 提醒日程化（ADR-0001 修订） | P66（故事 145＋54 修订，已交付 PR #143＋rc.2.9，真机 8010 验收含 wecom 日历路由） | F40 合并 | 时钟型提醒＝skill 按 `calendarChannel` 写飞书/企微带提醒日程→App 原生提醒；账本降级备份；非时钟型归智能 skill；F05 引擎退役；立票首项＝cli 日程提醒字段核验。 |
| F21 面板 UI/UX 走查修复 | [P53 / #75](https://github.com/benz-ai-x/dsh-24-PA/issues/75)（已交付 PR #76） | F01–F12 全部合并 | 面板走查三根因修复（黑屏级联防护、连接状态误显、加载态/空态/错误态补齐）＋149 单测＋逐屏视觉验证。 |
| F34 面板走查修复第二轮 | [P66 / #124](https://github.com/benz-ai-x/dsh-24-PA/issues/124)（故事 138，规格 2.5） | F33 合并 | 表单 JSX 嵌套 bug 归位（保存栏 sticky 全程贴底、存储/TTS 独立分组）＋保存反馈随保存栏＋健康/角标口径单位化＋接入进度行与注意态描边＋管理态 Esc/轻反馈/完成样式＋表单双语 label 与三态文案＋深色对比度校准（layer-2/3 令牌链上 color-mix 提亮）；宿主语言翻转以调查结论＋上游建议交付（#124 评论）。 |
| F35 工作区管理迁回主面板 | [P67 / #126](https://github.com/benz-ai-x/dsh-24-PA/issues/126)（故事 139，故事 124 再修订，规格 2.6） | F34 合并 | 设置模态「24私助」分区撤销（settings.section 注入移除）；主面板「系统维护」新增「工作区与配置」卡（tier 已绑定 ok/未绑定 missing），详情复用 WorkspaceCards（绑定/切换＋生效配置/重载）＋HealthBlock（健康预算），RPC 零新增；空态文案指向同分类。 |
| F36 工作区密钥库 | [P68 / #128](https://github.com/benz-ai-x/dsh-24-PA/issues/128)（故事 140，规格 2.7） | F35 合并 | 表单「密钥」组（四能力位只写不回显＋逐位清除）经 `workspace.secret-update` 写 `.24pa/secrets.json`（0600，不入备份）；env 同名优先、库兜底（空引用名落规范名）；三个引用名开放表单编辑为可选高级项；快照只含 `{set, source}`；feishu/pg/tts 消费点统一 secretEnv 解析，密钥保存即时重建通道；「凭据值不进表单」红线修订为「不进 AGENTS.md/系统提示/备份」。 |
| F37 面板四分类与可视化管理 | [P69 / #130](https://github.com/benz-ai-x/dsh-24-PA/issues/130)（故事 141，规格 2.8） | F36 合并 | 一级导航四分类（事务与计划/知识与资料/接入与设置/运行与维护，旧显隐偏好无损迁移）；新只读端点 reminders/digests；五个管理视图（运行记录时间线/提醒规则与触发/晨报复盘计划/审核历史/备份说明）；TTS 报错指向表单；计划与规则变更仍经对话。 |
| F38 calendar-sync 三态修复 | [P70 / #132](https://github.com/benz-ai-x/dsh-24-PA/issues/132)（规格 2.9） | F37 合并 | 「从未同步」报 info（注明渠道），「读取失败」报 error 带原因（catch 不再吞 null）；ok/warn 口径不变。 |
| F39 健康徽章 info 档配词 | [P71 / #134](https://github.com/benz-ai-x/dsh-24-PA/issues/134)（规格 2.10） | F38 合并 | tts「未预检」、calendar-sync「未运行」（P53 label 通道）；未命中映射的 info 维持「尚未检查」；ok/warn/error 不变。 |
| F46 首页总览与全站中英文 | [P72 / #255](https://github.com/benz-ai-x/dsh-24-PA/issues/255)（故事 156，规格 2.15） | M09 已合并 | 默认首页六项关键指标、今日日程、优先待办与助理状态；统一 `home` 只读组合快照，指标进入精确筛选的原详情；24PA 自有面板、详情和对话草稿全部支持中英文，日期与技术错误随语言处理；真实 dsh 双语言验收与源码审计。 |
| F47 工作方法与日常安排 | 故事 157；[实施计划](24PA-工作方法-实施计划.md)；[PR #257](https://github.com/benz-ai-x/dsh-24-PA/pull/257)，双轴复审通过，真实试用另行验收 | F46 | 确认近期重点、讨论今日安排、采纳后复盘；对话与首页共用持久记录，两个智能 Skill 支持按需及获准定时运行。 |
| F48 智能工作晨报 | 故事 158；[#259](https://github.com/benz-ai-x/dsh-24-PA/issues/259)；[实施计划](24PA-晨报重构-实施计划.md)；[PR #260](https://github.com/benz-ai-x/dsh-24-PA/pull/260) 已于 2026-11-03 合并（`cbf8c57`）；[隔离验收](../research/evidence/2026-11-02-morning-brief/README.md)通过，真实模型质量待试用 | F47 | 承接昨日进展、日程和截止，生成并保存今日建议；既有模板计划明确切换，保留时间、投递与历史。 |

F13 是用户 2026-10-07 确认的设计变更（规格 1.3 / 设计 v0.5 / ADR-0001 修订）：预设携带标准插件全集，权限仍按角色白名单裁剪；tool-schedule 不并入，提醒保持账本单轨。

F15（P47 / #63，故事 121，规格 1.5 / 设计 v0.6）：飞书接入配置向导——feishu-setup.md 随插件分发，pa24_connection 提供 guide 与带 nextSteps 的 check；解决「助理无配置知识导致多轮无法接通」的问题。F14（提示词结构化）由 P46 / #62 交付。

F16/F17 是用户 2026-10-07 确认的设计变更（规格 1.6 / 设计 v0.7）：F16 企业微信定位为日程/待办第二操作渠道＋单向推送出口，不做企微收信，Out of Scope 相应收敛为「第二聊天平台的收信接入」；提醒保持账本单轨（ADR-0001；存储自规格 2.1 起默认 SQLite、可选 PG），仅扩投递出口。F17 纯 UI 小迭代先行交付，两者无代码依赖，交付顺序 F17 → F16 仅为了小 PR 先落地。

F18（P50 / #70，故事 125，规格 1.7 / 设计 v0.8）：用户 2026-10-07 提出的 QwenNote 录音卡听记接入。通道复用 dsh 内建 dsh-mcp-client（不自研 MCP 客户端、不新增包依赖），OAuth 经 mcp-remote stdio 桥（锁版本）；QwenNote MCP 的工具面与 token 形态以真机实测为准（工单第一步），架构不成立时回提案重审。

F19（P51 / #72，故事 126，规格 1.8，2.3 修订）：用户 2026-10-07 提出的晨报复盘语音投递，2026-10-17 裁决 TTS 双引擎（Melo 本地/豆包云二选一，配置层选择，say 适配器废止）。三段链路已真机验证（digest 模板渲染既有、豆包 unidirectional 接口＋Melo sherpa-onnx 合成实测、lark-cli `--audio` bot 身份送达实测）；投递形态扩展，不新增服务；与 F16 同改 outbox 分派，建议串行实施。

F04 使用 F03 的实际任务查询呈现日程变更的关联影响，外部操作底座由 F01 的备忘流程建立。F09 的周回顾读取 F08 等待项；F10 会前准备复用 F09 智能 Schedule。F12 汇总运维能力，各早期功能仍须自行交付基础迁移和恢复说明，不把可靠性拖到最后。管理页和共同视觉规范同样随功能交付：F01 建立统一入口、SVG/主题/键盘基础和只读接入页，F02 交付事项与记忆内容，F07 补齐审核查阅，F12 扩展健康与日志。F12 的 T20 是全量复核，不是届时才开发全部界面。

## 周期服务一致性改进（规格 2.18-draft，2026-11-07）

总事项 [#269](https://github.com/benz-ai-x/dsh-24-PA/issues/269)，完整契约见[一致性规格](24PA-Ontology前置减法-SPEC.md)。范围已由主人确认，仅 F50；主 PR #275 已合并并纳入 `0.2.2-rc.1.3`。F49/F51 撤回，原工单 `#270`、`#272` 已删除，相关编号不重用。 [F50 隔离验收记录](../research/2026-11-08-plan-consistency-implementation.md)保留原验收证据。

| 功能与主事项 | 故事及完整交付结果 | 前置与保留边界 | 验收 |
|---|---|---|---|
| F50 / [#271](https://github.com/benz-ai-x/dsh-24-PA/issues/271) | 160；两端一致创建/查询/改期/暂停恢复/选择语音/查询结果；新晨报默认及确认一致。 | 无语音退役或导航改版前置；旧计划不迁移也能继续常用管理，自愿迁移沿原流程。 | PC-01–10，受影响双后端与真实 Loader/Session；必要小范围 UI 变更按现有电脑端 T20。 |

一个主 PR 独立验收；同一业务计划身份、实际状态和授权须跨入口一致。不得把旧计划清零、批量迁移或执行分支删除作为完成条件；保留语音及现有布局。接口适配只服务本功能，不并入独立代码清理或其他删功能决策。功能 PR 合并且本票验收通过后关闭。原 RED-01–18 留作追溯，当前实施按 PC-01–10。

## 实施与依赖判定

领取、Frontier、组内推进、跨组依赖及 Resolve 统一按 [交付流程：定位与推进](../agents/delivery.md#定位与推进) 和 [依赖与关闭](../agents/delivery.md#依赖与关闭) 判定。

## 每个功能 PR 的合并标准

功能完整性、业务／界面验收、外部证据及 code-review 双轴审查的完成条件见 [交付流程：合并标准](../agents/delivery.md#合并标准)。

## 发布验收 P40

F01–F12 全部合并并通过各自验收后，[P40 / #46](https://github.com/benz-ai-x/dsh-24-PA/issues/46) 汇总真实服务器安装、飞书兼容性、S01–S30、30–50 页手写样本及至少覆盖一次周回顾的试运行结果。检查单一24私助预设、按实际父会话回传、只读接入与记忆展示、UI/UX、工作区配置与 JSON 维护、至少五项真实 Worker、版本审核、固定 profile、存储后端按声明运行（默认 SQLite／可选 PG，规格 2.1）、模型不可用时固定提醒及联合恢复。

该票没有预设独立 PR；验收中的代码缺陷按受影响功能修复。各功能从自身 PR 起交付安装包和说明；全量验收不用于补齐前面缺失的功能。缺少真实凭据、授权或样本时明确未验证，原型边界模型结果不能替代真机验收。

## GitHub 发布与推进

初次发布时，v1 工单已关联父规格 #1 并建立原生阻塞关系，随后按规格 1.2 校准正文。该记录仅说明当时发布状态；当前正文、状态与依赖以 GitHub 回读为准，操作见 [GitHub 事项约定](../agents/issue-tracker.md)。

工单正文写明功能组别并引用交付流程；真实 PR 建立后补链接，领取与关闭按当前依赖和验收证据判定。

## main 第三轮架构修复（2026-10-19）

基线 `8f70020a2f3808c3afb899e88092ee430d222efd` 的28项问题已逐项复核，归并为6个功能PR：A工作区接纳/执行/恢复，B外部业务写入/回传，C原稿/审核/会议资料/候选行动，D周期事项/等待跟进/日历提醒，E周期回顾/日常规划，F记忆整理/撤销。整合顺序为A→B→C→E、B→D，F独立；具体技术前置按各票记录。

用户于2026-10-19授权开工。修复实施后经 2026-10-20 终验收束：父票 #170 及 28 张子票已关闭，遗留问题以 V01–V23 重编（见[终验 TODO](2026-10-20-main终验P1修复TODO.md)），其中五项 P1 已由 [#205](https://github.com/benz-ai-x/dsh-24-PA/issues/205)–[#209](https://github.com/benz-ai-x/dsh-24-PA/issues/209) 修复关闭，18 项 P2 保留待排期。详见[逐项复核](../research/2026-10-19-main第三轮架构逐项复核.md)、[修复计划](2026-10-19-main第三轮架构修复计划.md)和[TODO](2026-10-19-main第三轮架构修复TODO.md)。F45现行约定优先于上方历史F05描述：时钟提醒归日历App，旧账本引擎代码保留但不启用；本轮不得重新扩建旧引擎。

## Manticore（2026-10-20）

用户已审核通过产品定稿并授权五步实施。M01a–M09（[#213](https://github.com/benz-ai-x/dsh-24-PA/issues/213)–[#222](https://github.com/benz-ai-x/dsh-24-PA/issues/222)）已于 2026-10-24 全部开发交付、双轴评审通过并合并，最终整合验收见 [交付验收](24PA-Manticore-交付验收.md)；[#212](https://github.com/benz-ai-x/dsh-24-PA/issues/212) 保留跟踪 P40 真实账号验收与部署，尚未发版。新增故事 146–155，保留既有故事、S01–S30、T01–T20 及工单编号；交付顺序与依赖见 [Manticore 实施计划](24PA-Manticore-实施差距与交付计划.md)，过程记录见 [TODO](24PA-Manticore-TODO.md)。M01a–M09 为新增功能组，不重编号历史 F/P。

#208 原渠道与回执恢复、#209 待审正文与候选同源是现有修复，按实施计划复用，不重做或替代。P40 / #46 继续负责整合真实验收。生产配置与部署不因本轮需求审核自动完成。

## 桌面五卡 UI/UX（规格 2.14，2026-10-25）

用户已批准 #240–#244 五卡原型，五票分别形成一个主交付 PR，不合并为一次性大 PR，也不新编历史 F/P 编号。工单指定的技术基线为 dsh `0.2.1-rc.3`＋24PA `0.2.1-rc.3.1`；原型路径和逐卡规范明细见 [Manticore 补充修订](24PA-Manticore-产品定稿.md)，原型批准不等于实现或验收完成。

| 工单与主交付 | 功能 PR 合并后的用户结果 | 直接协作约束 |
|---|---|---|
| #240 · Skill 管理 | 在桌面目录—详情主从布局中管理既有 Skill；对内置、当前工作区获胜来源及受管当前／历史版本查看完整包目录树、真实文件信息与只读预览，清单和正文属于同一快照，预览无执行副作用 | 独立交付；既有编辑、复制、发布、运行和 ZIP 下载不缩水 |
| #241 · 定时任务 | 查看下一次运行及计划固定时区、计划和状态；用共用分组表单及固定操作条完成预览、保存和放弃草稿，旧简报仍可查 | 与 #244 的 `client.js` 修改串行 |
| #242 · 日程 | 查看当前筛选的下一场、今日时间线、冲突和逐来源查询证据；区分真实空、无匹配、保存观察、部分失败与旧缓存 | `SourceScopePanel`／`SourceQueryState` 先于 #243 落地 |
| #243 · 待办 | 在业务对象优先的列表和来源侧栏查阅待办；通过配置抽屉持久设置五档默认角色及默认写入目标，保存生效后才更新后续草稿；记录与交办仍分流 | 复用 #242 共享来源组件；角色进入真实配置和查询，不只改文案 |
| #244 · 运行记录 | 在执行、交办、未执行三视图中使用对应统计和筛选；分开查看执行与投递，在桌面 Drawer 查阅概览、投递和诊断 | 与 #241 的 `client.js` 修改串行；`run_count` 只计真实执行主记录 |

五票共同执行 T20 的电脑端验收：1280×800、1440×900、1920×1080，明暗主题、键盘、焦点与 reduced-motion；不做手机断点或 390px 验收。原型只提供交互证据，正式合并须按各票验证真实 RPC、配置、双后端账本、快照和外部对象；示例计数、时间、哈希和内存状态切换不作为交付证据。

## 参数配置页信息精简（规格 2.19-draft，2026-11-07）

| 功能 PR | 覆盖 | 前置 | 验收与状态 |
|---|---|---|---|
| F52 / [#273](https://github.com/benz-ai-x/dsh-24-PA/issues/273) | 故事 162；I01–I06 的信息去留、条件展示、引用名与 PG 密钥值维护，相关影响保存前说明/执行时复核 | 复用既有配置/来源/密钥与证据服务；与 #271 无前置依赖 | CI-01–07（2026-11-08 修订），保持故事 132/140 的维护能力；电脑端双语 T20、保存链路 Loader/Session 及受影响双后端；主 PR #274 已合并并纳入 `0.2.2-rc.1.3`。  [F52 隔离验收记录](../research/2026-11-08-config-info-implementation.md)。 |

完整契约见[信息精简规格](24PA-参数配置页信息精简-SPEC.md)。不以折叠全部内容交付，不改数据结构、默认值、授权与计划，不退休语音或重排导航。功能合并且本票验收通过后关闭；F52 已由 PR #274 合并，#273 已关闭；历史范围保持。

## 微信 ClawBot 接入（规格 2.20，2026-11-08 复核）

当前复核（2026-11-09）：首版已随 PR #282 合并，`.1.7` 发布部署及本人帮助/只读结果回传已完成；本轮另修复四处确认/预览/恢复缺陷，两轴复审通过，已随 PR #290 合并、`.1.8` 发布部署；主人随后明确确认编号续办及计划管理已完成真实微信验收，#279 按[确认与回采边界](../research/2026-11-09-weixin-279-owner-acceptance.md)归档关闭；#281 三条实验已获授权，B 仍未验证，正式 F55 未实现。下列带时间的旧状态保留作历史依据。

当前复核（2026-11-28）：F55 的实现放在主功能 [PR #293](https://github.com/benz-ai-x/dsh-24-PA/pull/293)（是否已并入以该 PR 为准，并入后按下文「交付回写」登记），分支已 rebase 到 #311–#313 之后。并入的是实现，不是开放：B 仍未验证，真实实例上页面不列微信选项、服务端也拒绝把微信作为计划的通知目标，只有飞书通道为替身的测试宿主把它读成成立。#281 保持打开；开放、B 的条件与本人真实验收仍是待办，门槛不降。证据见[F55 实施记录](../research/2026-11-09-weixin-f55-implementation.md)与[审查记录](../research/2026-11-09-weixin-f55-review.md)。

当前复核（2026-11-29）：主人定下微信作为主通知渠道（[#315](https://github.com/benz-ai-x/dsh-24-PA/issues/315)）。第一步「回退投递」实现在 #315 的实施 PR（是否已并入以该 PR 为准），落在 F55 的能力开关之内；进入实施前的研究见[回退规则研究](../research/2026-11-29-微信主通知渠道-回退规则研究.md)（PR #316）。第二步待第一步交付后另行修订。

当前复核（2026-11-30）：第一步「回退投递」已随 [PR #317](https://github.com/benz-ai-x/dsh-24-PA/pull/317) 合并（合并提交 `e03340b`）。实验 B 由主人于 2026-11-29 裁定成立（实测只覆盖来信后 10 分钟这一个时点），F55 据此开放（规格 2.23）：能力开关移除，微信成为计划可选的结果目标，开放在同一个 PR 里交付（是否已并入以该 PR 为准）。#281 还剩发版、8010 升级与本人真实验收（WX-21）。

规范见[微信接入规格](24PA-微信ClawBot接入-SPEC.md)。2026-11-08 已获授权提交文档并领取 #279，WX-R01 的 A 已按本人服务器实测条件通过。2026-11-09 F53/F54 已在功能分支实现，完成双库/真实宿主隔离验证、桌面 T20 和代码双轴复审，按授权及初始化流程部署 8010；主人选择稍后扫码，正式插件本人收发/业务验收待完成；主人随后明确要求 `commit push release`，本轮据此经 [PR #282](https://github.com/benz-ai-x/dsh-24-PA/pull/282) 办理合并与 `0.2.2-rc.1.4` 发布，实际结果见[发布记录](https://github.com/benz-ai-x/dsh-24-PA/releases/tag/v0.2.2-rc.1.4)，#279 不因发布而关闭。证据见[首版验收记录](../research/2026-11-09-weixin-first-release-acceptance.md)。F53/F54 保留需求编号，统一为一个首版主 PR，不要求 F53 先合并后才实施 F54。

| 主功能 PR 范围 | 主实施 Issue | 前置 | 完成边界 |
|---|---|---|---|
| WX-R01 + F53 + F54 首版 | [#279](https://github.com/benz-ai-x/dsh-24-PA/issues/279) | 票内基础结论 A 通过；复核最新 main | 协议核验、扫码/远程身份、文字交办/续办、原入口结果、常用计划原文确认及受限结果读取、电脑端维护/核对、双库/恢复/文档一起交付；WX-01–16/20/21 |
| F55 微信周期结果通知 | [#281](https://github.com/benz-ai-x/dsh-24-PA/issues/281) | #279 已合并验收；结论 B 由主人 2026-11-29 裁定成立（实测只覆盖来信后 10 分钟） | 2026-11-30 开放（规格 2.23）；此前为后续条件项；显式授权固定微信目标、文本/原语音选择、结果保存、独立投递与补投；WX-17–19/21，不计首版 |
| 回退投递（#315 第一步） | [#315](https://github.com/benz-ai-x/dsh-24-PA/issues/315) | 回退规则研究已并入；实现已合并（PR #317）；随 F55 于 2026-11-30 开放 | 微信明确没有送达的计划结果经飞书送达并注明；未知、本人核对得出的失败、完整性失败、剩余有效期不足的不回退；电脑端两组投递都可查；WX-17/19 的回退部分 |

2026-11-09 提交范围修订：主人要求先提交当前代码并在审查通过后合并 [PR #283](https://github.com/benz-ai-x/dsh-24-PA/pull/283)。该 PR 仅交付独立通知采证工具及研究记录，正式 F55 仍未实现；#281 保持打开，待前置验收与 B 条件满足后另建主功能 PR，不拆新的实施票、不降低上述门槛。

#277/#278/#280 归并关闭保留历史，不是功能完成；#278 关闭尤其不能视为 A/B 已通过。A 缺账号未验证时可准备隔离探针及离线契约，正式集成仍待基础结论；F55 平台条件不成立时继续后置。实现票按既有交付流程在主 PR 合并且验收通过后关闭。

后续现场状态（2026-11-09 01:41）：本人已扫码，帮助回复已确认可见；文字交办暴露会话工具权限缺口，已授权暂停微信入口并保留绑定。#279 的补充修复及真实复验继续跟踪于[权限修复记录](../research/2026-11-09-weixin-scoped-tool-fix.md)，不将宿主 `task-1` 当作24私助交办完成。

最新状态（2026-11-09 02:21）：`.1.5` 修复已完成双轴审查、合并发布和 8010 备份升级，原微信入口已恢复；参见[发布与升级记录](../research/2026-11-09-release-0.2.2-rc.1.5.md)。正式业务复验仍待本人新来信，#279 保持打开。

真实 Loader/Session、SQLite/隔离 PG、桌面双语 T20 及 Standards/Spec 双轴审查随上述主 PR 完成；微信真实账号与生产部署按具体授权单列。既有飞书/企微/本地入口、来源授权、业务幂等、语音和计划历史属于回归范围。

## Superagent 交办核心（隔离工作区，规格 2.26）

2026-12-08 方案审核通过，2026-12-12 按[规格 2.26 第 23 节](../24PA-v1-SPEC.md#23-交办核心与重启恢复226)更新交付范围。[阶段总票 #346](https://github.com/benz-ai-x/dsh-24-PA/issues/346) 汇总故事 171 和测试组 S38。下列六张实施票的主交付 PR 均为 [#354](https://github.com/benz-ai-x/dsh-24-PA/pull/354)（合并提交 `9a76421`）。[第一阶段方案与验收](24PA-大版本重构计划.md#第一阶段如何验收) · [宿主断点实测原件](../research/evidence/2026-12-08-dsh-launch-cold-read.jsonl)

| 组内实施票 | 直接前置 |
|---|---|
| [#347 固定双委托、引用续办与启动断点样本](https://github.com/benz-ai-x/dsh-24-PA/issues/347) | 无 |
| [#348 SQLite 逐项接单与运行准入](https://github.com/benz-ai-x/dsh-24-PA/issues/348) | #347 |
| [#349 两种路由工具共用接单](https://github.com/benz-ai-x/dsh-24-PA/issues/349) | #348 |
| [#350 两类真实执行者、引用续办与交回](https://github.com/benz-ai-x/dsh-24-PA/issues/350) | #349 |
| [#351 宿主启动恢复](https://github.com/benz-ai-x/dsh-24-PA/issues/351) | #350 |
| [#352 旧交办、撤权与外部结果核对](https://github.com/benz-ai-x/dsh-24-PA/issues/352) | #350 |

#350 在同一功能分支验收通过并留下原交办、运行、原生输入、业务操作及固定投递目标的关联后，#351 和 #352 可并行。#351 检验启动回执，#352 在启动已证实的运行上检验业务及投递回执。两票通过后，#346 用同一交办验证原生输入及消费回合可证、业务写入结果仍未知时的恢复行为。联合恢复断点的宿主回合尚未结束。完整回归与后续定向复验分别登记。第一阶段的模型与外部平台使用替身，真实 Loader、原生会话和可重开的 SQLite 工作区保留各层证据。

| 后续 PR | 关联范围和交付内容 |
|---|---|
| [#355](https://github.com/benz-ai-x/dsh-24-PA/pull/355)（合并提交 `6b2ee39`） | #346、#349、#351、#352。覆盖 #346 遗留清单第 22–24 条和重启裁决。专业 Worker 在默认和隔离路径均可接着办，符合条件时重新启动一次。原启动列作「已放弃」。兼容工具接单和回执一起提交，超时停止与原因一起记录。 |
| [#356](https://github.com/benz-ai-x/dsh-24-PA/pull/356)（合并提交 `cb704ba`） | #346、#349、#350。覆盖 #346 遗留清单第 3、5、9 条。未完成的分派评估按原事件重排，两条路径的飞书答复按消息配对。`pa24_route` 对两类执行者都按项收紧业务动作和目标。 |
| [#357](https://github.com/benz-ai-x/dsh-24-PA/pull/357)（合并提交 `396141a`） | #346、#352。覆盖 #346 遗留清单第 15–17 条及未读补充的真实宿主验收。按原日程、待办写入的凭据核对，电脑端提供「现在核对」及受管业务 Skill 的结果补投。超时退回未读补充，主人主动停止则保留。 |
| [#358](https://github.com/benz-ai-x/dsh-24-PA/pull/358) | 故事 171、S38、规划、术语、使用说明与证据索引同步。 |

隔离入口默认关闭。正式渠道迁移须待第二阶段跨业务本体改造及两项核心联合验收通过。发版、生产部署和真实账号验收另行记录。

### 验收证据

- [总票逐项验收、断点样本和完整回归](https://github.com/benz-ai-x/dsh-24-PA/issues/346#issuecomment-7549022715)、[主交付后的限制与遗留清单](https://github.com/benz-ai-x/dsh-24-PA/issues/346#issuecomment-7560598484)。完整回归对应当时的提交。#355 的 `56f5980` 跑全量宿主回归时有 49 个文件通过、微信文件失败，单独复跑 16/16 通过。后续各批按影响范围复验。各提交结果见对应 PR。
- [重启恢复桌面走查](../research/evidence/2026-12-12-restart-recovery-ui/README.md)、[Lead 中断重排](../research/2026-12-12-lead-evaluation-recovery.md)、[按项授权](../research/2026-12-12-routed-action-grants.md)。
- [原操作回执核对](../research/2026-12-12-source-write-receipts.md)、[核对与补投桌面走查](../research/evidence/2026-12-12-manual-recovery-ui/README.md)。界面走查记录真实宿主、隔离平台和 SQLite 的处理结果。真实平台效果未验证。

## 跨业务对象与证据（隔离工作区，规格 2.27）

[阶段总票 #359](https://github.com/benz-ai-x/dsh-24-PA/issues/359) 汇总故事 172、S39。下列六张实施票的主交付为 [PR #365](https://github.com/benz-ai-x/dsh-24-PA/pull/365)。跨组前置为第一阶段交办核心 #346，基线 `7425fb6` 已包含 #354–#358。工作方法沿用 F47，资料审核与执行沿用 F06、F07、F11 和 M05。[规格第 24 节](../24PA-v1-SPEC.md#24-跨业务对象与证据227) · [第二阶段计划](24PA-大版本重构计划.md#第二阶段跨业务的本体改造) · [研究和验收记录](../research/24PA-第二阶段-对象与证据.md)

| 组内实施票 | 直接前置 | 验收重点 |
|---|---|---|
| [#360 共用对象、关系、证据和动作接口](https://github.com/benz-ai-x/dsh-24-PA/issues/360) | 无 | 绑定的工作区、原对象和版本可核对。历史查阅只读，动作按实际角色和授权交给原处理器。SQLite 升级保留原编号和缺口。 |
| [#361 跨业务对象与原始证据](https://github.com/benz-ai-x/dsh-24-PA/issues/361) | #360 | 身份、来源、平台对象、记忆与交办记录可按权限追溯。分别查到宿主输入、外部操作及渠道回执。 |
| [#362 每日工作计划采纳与日终复盘](https://github.com/benz-ai-x/dsh-24-PA/issues/362) | #360 | 经真实处理器采纳选中项。排期、成果和背景分别取证，拒绝过时版本，复盘始终对应原采纳项。 |
| [#363 手写审核与行动授权](https://github.com/benz-ai-x/dsh-24-PA/issues/363) | #360 | 按版本核对批准内容和范围。缺少单项授权时平台写入为零，取得对应授权后沿原处理器执行并查回执。 |
| [#364 交办核心与本体联合验收](https://github.com/benz-ai-x/dsh-24-PA/issues/364) | #361、#362、#363 | 同一采纳项分别核对排期与交付，引用追问回到原交办。验证重投、重启、撤权和旧交办，保留可复查的编号及记录。 |
| [#366 验收回归修复](https://github.com/benz-ai-x/dsh-24-PA/issues/366) | #360 | 默认入口恢复失败时保留原工作区，统一交办详情的双语协议值。 |

在同一隔离工作区使用真实 DSH Loader、原生会话和升级后的 SQLite 副本。实施与验收区分构造样本、历史记录和外部替身。正式渠道迁移、后台只读 MCP、发布、部署和真实账号验收均不在本组范围。

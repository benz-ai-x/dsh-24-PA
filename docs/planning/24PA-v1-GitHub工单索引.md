# 24私助（24PA） v1 GitHub 工单索引

## 8778 交互与视觉整改（2026-12-14）

[总票 #448](https://github.com/benz-ai-x/dsh-24-PA/issues/448) · [PR #457](https://github.com/benz-ai-x/dsh-24-PA/pull/457) · [规格 2.39 第 36.2 节](../24PA-v1-SPEC.md#362-首次使用与原交办续办) · [交付范围](24PA-v1-PR交付计划.md#8778-交互与视觉整改规格-239) · [原型与整改前对照](../research/2026-12-14-449-原型与整改前对照.md)

[PR #447](https://github.com/benz-ai-x/dsh-24-PA/pull/447) 合并后，首次使用的主按钮仍打开原生对话，部分接入说法没有出现准备范围。以下八票沿用故事 191–199 和 S58–S66，跟踪这些偏差及关联流程。原票与上一轮验收保留供回归核对。

| 工单 | 验收目标 | 故事与场景 | 直接前置 |
| --- | --- | --- | --- |
| [#449](https://github.com/benz-ai-x/dsh-24-PA/issues/449) | 固定可复核的原型与整改前画面，统一视觉、页头和导航 | 191、194 / S58、S61、T20 | 无 |
| [#450](https://github.com/benz-ai-x/dsh-24-PA/issues/450) | 确认空间后直达交办，首屏展示晨报、例句和本地入口 | 191、194 / S58、S61 | #449 |
| [#451](https://github.com/benz-ai-x/dsh-24-PA/issues/451) | 普通对话和面板按[模型提取的需求](../research/2026-12-15-451-结构化需求.md)核对同一份准备范围 | 194–195 / S61–S62 | 无 |
| [#452](https://github.com/benz-ai-x/dsh-24-PA/issues/452) | 一次核对一步，先出可用结果，返回原交办继续 | 194–197 / S61–S64 | #450、#451 |
| [#453](https://github.com/benz-ai-x/dsh-24-PA/issues/453) | 五组参数随时可查，改动回读并保留原草稿和焦点 | 198 / S65 | #449 |
| [#454](https://github.com/benz-ai-x/dsh-24-PA/issues/454) | 试用内置晨报、按分报告的资料和去向创建个人 Skill，另行确认定时和试送 | 191–192、198 / S58–S59、S65 | #450 |
| [#455](https://github.com/benz-ai-x/dsh-24-PA/issues/455) | 同页按应用核对正在运行、定时任务和运行记录 | 193 / S60 | #454 |
| [#456](https://github.com/benz-ai-x/dsh-24-PA/issues/456) | 从主按钮、普通对话到非空任务页逐屏复验 | 199 / S66，回归 S58–S65、T20 | #452、#453、#455 |

## 首次使用与配置优化（2026-12-14）

[总票 #435](https://github.com/benz-ai-x/dsh-24-PA/issues/435) · [规格 2.39 第 36.1 节](../24PA-v1-SPEC.md#361-首次使用与配置优化) · [交付范围](24PA-v1-PR交付计划.md#首次使用与配置优化规格-239-补充)

以下 11 项按原型走查结果独立跟踪。#440 和 #441 为缺陷修复。与 #434 共享 S58，沿用既有应用、计划和回执。

| 工单 | 验收目标 | 故事与场景 |
| --- | --- | --- |
| [#436](https://github.com/benz-ai-x/dsh-24-PA/issues/436) | 安装前核对环境和原工作区，组件已装待加载时接着办 | 194 / S61 |
| [#437](https://github.com/benz-ai-x/dsh-24-PA/issues/437) | 一句话选目标，先给可用结果，跳过或中断后回到原进度 | 194 / S61 |
| [#438](https://github.com/benz-ai-x/dsh-24-PA/issues/438) | 对话、接入页和健康检查给出同一原因，只补当前缺的权限 | 195 / S62 |
| [#439](https://github.com/benz-ai-x/dsh-24-PA/issues/439) | 只用企业微信查今天的日程，无需先配置飞书 | 195 / S62 |
| [#440](https://github.com/benz-ai-x/dsh-24-PA/issues/440) | 修复来源核验时间导致 DSH 无法读取日历来源列表 | 196 / S63 |
| [#441](https://github.com/benz-ai-x/dsh-24-PA/issues/441) | 日程读到后直接返回原交办，回传失败只补回传 | 196 / S63 |
| [#442](https://github.com/benz-ai-x/dsh-24-PA/issues/442) | 分别核验飞书与个人微信的本人身份、资料权限和消息收发 | 197 / S64 |
| [#443](https://github.com/benz-ai-x/dsh-24-PA/issues/443) | 听记和腾讯文档按需接入，用本人选定的一份资料验证读取 | 197 / S64 |
| [#444](https://github.com/benz-ai-x/dsh-24-PA/issues/444) | 五组参数随时可调，保存后看到实际效果并保留原任务目标 | 198 / S65 |
| [#445](https://github.com/benz-ai-x/dsh-24-PA/issues/445) | 先看真实晨报内容和语音效果，再分别确认启用、试送与回执 | 198 / S65 |
| [#446](https://github.com/benz-ai-x/dsh-24-PA/issues/446) | 从决定安装开始验收四条路线，量出拿到首个可信结果的成本 | 199 / S66 |

## Skill 应用与任务运行（2026-12-14）

[规格 2.39 第 36 节](../24PA-v1-SPEC.md#36-从首次使用到-skill-应用与定时运行239) · [父规格 #1](https://github.com/benz-ai-x/dsh-24-PA/issues/1) · [功能票 #434](https://github.com/benz-ai-x/dsh-24-PA/issues/434) · [交付范围](24PA-v1-PR交付计划.md#skill-应用与任务运行规格-239)

原型评审通过，已与 #435 所属实施票一同在 [PR #447](https://github.com/benz-ai-x/dsh-24-PA/pull/447) 合并。#434 覆盖内置工作晨报与首次接入（191 / S58）、一句话开发个人 Skill 与确认定时（192 / S59）、运行管理与回执核对（193 / S60）。沿用 [PR #433](https://github.com/benz-ai-x/dsh-24-PA/pull/433) 已交付的桌面交办入口。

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

2026-10-05 · 规格 1.2 · 44 张工单，12 个功能 PR。

父规格：[Issue #1](https://github.com/benz-ai-x/dsh-24-PA/issues/1)。工单统一标记 `ready-for-agent`，正式开发与生产部署按用户另行授权执行。

| 功能 PR | 功能 | GitHub Issues | 前置功能 PR |
|---|---|---|---|
| F01 | 工作区助理与随手记 | [#3](https://github.com/benz-ai-x/dsh-24-PA/issues/3)、[#4](https://github.com/benz-ai-x/dsh-24-PA/issues/4)、[#5](https://github.com/benz-ai-x/dsh-24-PA/issues/5)、[#6](https://github.com/benz-ai-x/dsh-24-PA/issues/6)、[#7](https://github.com/benz-ai-x/dsh-24-PA/issues/7) | 无 |
| F02 | 并行事项与记忆维护 | [#8](https://github.com/benz-ai-x/dsh-24-PA/issues/8)、[#9](https://github.com/benz-ai-x/dsh-24-PA/issues/9)、[#10](https://github.com/benz-ai-x/dsh-24-PA/issues/10)、[#11](https://github.com/benz-ai-x/dsh-24-PA/issues/11)、[#12](https://github.com/benz-ai-x/dsh-24-PA/issues/12)、[#13](https://github.com/benz-ai-x/dsh-24-PA/issues/13)、[#14](https://github.com/benz-ai-x/dsh-24-PA/issues/14)、[#15](https://github.com/benz-ai-x/dsh-24-PA/issues/15) | F01 |
| F03 | 任务与项目清单 | [#16](https://github.com/benz-ai-x/dsh-24-PA/issues/16)、[#17](https://github.com/benz-ai-x/dsh-24-PA/issues/17)、[#18](https://github.com/benz-ai-x/dsh-24-PA/issues/18) | F02 |
| F04 | 日程与会议安排 | [#19](https://github.com/benz-ai-x/dsh-24-PA/issues/19)、[#20](https://github.com/benz-ai-x/dsh-24-PA/issues/20)、[#21](https://github.com/benz-ai-x/dsh-24-PA/issues/21) | F03 |
| F05 | 个人提醒与免打扰 | [#22](https://github.com/benz-ai-x/dsh-24-PA/issues/22)、[#23](https://github.com/benz-ai-x/dsh-24-PA/issues/23)、[#24](https://github.com/benz-ai-x/dsh-24-PA/issues/24)、[#25](https://github.com/benz-ai-x/dsh-24-PA/issues/25) | F02 |
| F06 | 手写笔记整理与人工审核 | [#26](https://github.com/benz-ai-x/dsh-24-PA/issues/26)、[#27](https://github.com/benz-ai-x/dsh-24-PA/issues/27)、[#28](https://github.com/benz-ai-x/dsh-24-PA/issues/28)、[#29](https://github.com/benz-ai-x/dsh-24-PA/issues/29) | F02 |
| F07 | 多页笔记与集中复核 | [#30](https://github.com/benz-ai-x/dsh-24-PA/issues/30)、[#31](https://github.com/benz-ai-x/dsh-24-PA/issues/31) | F05、F06 |
| F08 | 事项交办与持续跟进 | [#32](https://github.com/benz-ai-x/dsh-24-PA/issues/32)、[#33](https://github.com/benz-ai-x/dsh-24-PA/issues/33)、[#34](https://github.com/benz-ai-x/dsh-24-PA/issues/34)、[#35](https://github.com/benz-ai-x/dsh-24-PA/issues/35) | F04、F05 |
| F09 | 每日规划与定期回顾 | [#36](https://github.com/benz-ai-x/dsh-24-PA/issues/36)、[#37](https://github.com/benz-ai-x/dsh-24-PA/issues/37)、[#38](https://github.com/benz-ai-x/dsh-24-PA/issues/38) | F08 |
| F10 | 会议资料与纪要行动 | [#39](https://github.com/benz-ai-x/dsh-24-PA/issues/39)、[#40](https://github.com/benz-ai-x/dsh-24-PA/issues/40) | F09 |
| F11 | 审核笔记的行动与综合查询 | [#41](https://github.com/benz-ai-x/dsh-24-PA/issues/41)、[#42](https://github.com/benz-ai-x/dsh-24-PA/issues/42) | F07、F10 |
| F12 | 运行维护与数据恢复 | [#43](https://github.com/benz-ai-x/dsh-24-PA/issues/43)、[#44](https://github.com/benz-ai-x/dsh-24-PA/issues/44)、[#45](https://github.com/benz-ai-x/dsh-24-PA/issues/45) | F11 |

整体发布验收：[#46 · 安装发布包并完成 v1 实地验收](https://github.com/benz-ai-x/dsh-24-PA/issues/46)，不预设独立 PR。

v1 后续功能（规格 1.3–2.1）：F13＝[#60](https://github.com/benz-ai-x/dsh-24-PA/issues/60)（P45）、F14＝[#62](https://github.com/benz-ai-x/dsh-24-PA/issues/62)（P46）、F15＝[#63](https://github.com/benz-ai-x/dsh-24-PA/issues/63)（P47）、F16＝[#68](https://github.com/benz-ai-x/dsh-24-PA/issues/68)（P48）、F17＝[#67](https://github.com/benz-ai-x/dsh-24-PA/issues/67)（P49）、F18＝[#70](https://github.com/benz-ai-x/dsh-24-PA/issues/70)（P50）、F19＝[#72](https://github.com/benz-ai-x/dsh-24-PA/issues/72)（P51）、F22＝[#77](https://github.com/benz-ai-x/dsh-24-PA/issues/77)（P54）、F23＝[#80](https://github.com/benz-ai-x/dsh-24-PA/issues/80)（P55）、F24＝[#81](https://github.com/benz-ai-x/dsh-24-PA/issues/81)（P56）、F25＝[#84](https://github.com/benz-ai-x/dsh-24-PA/issues/84)（P57）。F16/F17 为规格 1.6 新增（用户 2026-10-07 确认），F17 先行交付；F18 为规格 1.7 新增（用户 2026-10-07 提出的 QwenNote 录音卡听记接入，研究见 [F18 研究](../research/F18-QwenNote听记MCP接入研究.md)），开发后置；F19 为规格 1.8 新增（用户 2026-10-07 提出的晨报复盘语音投递，链路已真机验证，研究见 [F19 研究](../research/F19-晨报复盘语音投递实现研究.md)），开发后置；F22 为规格 1.9 计划新增（飞书知识库笔记落库，故事 128；版本号被 2.0 先行占用，2026-10-18 由规格 2.12 承接落版并实施，研究见 [F22 研究](../research/F22-飞书知识库笔记落库实现研究.md)），**已实施合并（PR #147，双轴 code-review 清偿；真机 T16 验收后关票）**；F23/F24 为规格 2.0 新增（用户 2026-10-08 真机体验反馈立项：接入绑定体验速效三件、手写路由告警＋文档精简，研究见 [F23 研究](../research/F23-接入绑定体验实现研究.md)/[F24 研究](../research/F24-手写识别质量实现研究.md)），已于 2026-10-08 实施合并（PR #82/#83）；F25 为规格 2.1 新增（用户 2026-10-10 裁决存储改默认 SQLite、可选 PostgreSQL——含三处「不使用 SQLite」条款的反向修订，研究见 [F25 研究](../research/F25-SQLite默认存储实现研究.md)）。规格 2.11（2026-10-18 用户裁决「整个产品都要 skill 化」＋提醒日程化）立项六票：F40＝[#136](https://github.com/benz-ai-x/dsh-24-PA/issues/136)（P61）、F41＝[#137](https://github.com/benz-ai-x/dsh-24-PA/issues/137)（P62）、F42＝[#138](https://github.com/benz-ai-x/dsh-24-PA/issues/138)（P63）、F43＝[#139](https://github.com/benz-ai-x/dsh-24-PA/issues/139)（P64）、F44＝[#140](https://github.com/benz-ai-x/dsh-24-PA/issues/140)（P65）、F45＝[#141](https://github.com/benz-ai-x/dsh-24-PA/issues/141)（P66，提醒日程化＝ADR-0001 修订）；F40 无阻塞先行，F41–F45 均阻塞于 F40 地基，F44 另依赖 F41。**六票已全部交付合并（PR #142/#143，0.2.1-rc.2.9 已发版并部署 8010 真机验收）。**

详情与全量故事/测试/场景映射见 [工单清单](../history/24PA-v1-工单拆分草案.md)，功能分组见 [PR 交付计划](24PA-v1-PR交付计划.md)，依赖推进、关闭条件与合并标准见 [交付流程](../agents/delivery.md)。

## Manticore 增量（规格 2.13，2026-10-20）

跟踪 [#212](https://github.com/benz-ai-x/dsh-24-PA/issues/212)。M01a–M09 共 10 张功能工单（M01 拆目录与完整管理两项）：[#213](https://github.com/benz-ai-x/dsh-24-PA/issues/213)–[#222](https://github.com/benz-ai-x/dsh-24-PA/issues/222)。逐票用户结果、故事／测试组、技术前置和交付顺序见 [Manticore 实施计划](24PA-Manticore-实施差距与交付计划.md#功能交付与依赖)。保留历史工单编号，整合验收沿用 P40 / #46。

## 桌面五卡 UI/UX 增量（规格 2.14，2026-10-25）

用户已批准「事务与计划」五卡原型，以下五票分别形成一个主交付 PR，不合并为一次性大 PR；原型只作交互证据，不代表功能已交付。

| 工单 | 卡片与本轮范围 |
|---|---|
| [#240](https://github.com/benz-ai-x/dsh-24-PA/issues/240) | Skill 管理：桌面主从布局，以及同一真实包快照的完整目录树和只读文件预览 |
| [#241](https://github.com/benz-ai-x/dsh-24-PA/issues/241) | 定时任务：下一次运行与固定时区、计划优先列表、分组表单和固定操作条 |
| [#242](https://github.com/benz-ai-x/dsh-24-PA/issues/242) | 日程：下一场、时间线、多来源证据与查询状态分层；共享来源组件先于 #243 |
| [#243](https://github.com/benz-ai-x/dsh-24-PA/issues/243) | 待办：业务对象列表、来源侧栏与配置抽屉；五档持久默认角色 `all / responsible / following / assigned / creator` |
| [#244](https://github.com/benz-ai-x/dsh-24-PA/issues/244) | 运行记录：执行／交办／未执行三视图、执行与投递分列、桌面详情 Drawer；与 #241 的客户端修改串行 |

五票只按电脑端验收，T20 使用 1280×800、1440×900、1920×1080 视口，不做手机断点或 390px 验收。逐票技术基线、真实数据要求与验收以工单正文及 [Manticore 补充修订](24PA-Manticore-产品定稿.md)为准，交付规则见 [PR 交付计划](24PA-v1-PR交付计划.md)。

## 周期服务一致性增量（规格 2.18-draft，2026-11-07）

总规格 [#269](https://github.com/benz-ai-x/dsh-24-PA/issues/269)，父规格 [#1](https://github.com/benz-ai-x/dsh-24-PA/issues/1)，契约见[一致性规格](24PA-Ontology前置减法-SPEC.md)。主人已确认范围收窄；仅保留以下实施事项；F50 已由 PR #275 合并并纳入 `0.2.2-rc.1.3`，#271/#269 已关闭。 [F50 隔离验收记录](../research/2026-11-08-plan-consistency-implementation.md)保留原验收证据。

| 功能 | 事项 | 故事 | 当前范围 |
|---|---|---|---|
| F50 对话与面板一致管理周期服务 | [#271](https://github.com/benz-ai-x/dsh-24-PA/issues/271) | 160 | 统一常用操作、晨报默认与实际结果；旧计划不强制迁移，保留语音与历史。 |

#269 只保留 #271 子事项，一个主 PR，验收 PC-01–10。原 F49/F51、故事 159/161 及 RED-01–18 已撤回，仅保留编号追溯；工单 `#270`、`#272` 已删除，不保留失效链接，不改为新的功能事项。本轮不重构桌面导航或删减其他功能。

## 参数配置页信息精简增量（规格 2.19-draft，2026-11-07）

父规格 [#1](https://github.com/benz-ai-x/dsh-24-PA/issues/1)，完整契约见[信息精简规格](24PA-参数配置页信息精简-SPEC.md)。

| 功能组 | Issue | 故事 | 范围与状态 |
|---|---|---|---|
| F52 参数配置页信息精简 | [#273](https://github.com/benz-ai-x/dsh-24-PA/issues/273) | 162 | I01–I06；2026-11-08 补齐 PG 密钥值/引用名维护、保存前说明与执行复核、旧故事修订注；CI-01–07；主 PR #274 已合并并纳入 `0.2.2-rc.1.3`，#273 已关闭。  [F52 隔离验收记录](../research/2026-11-08-config-info-implementation.md)。 |

本票与 F50 / #271 独立，无前置依赖；不复用 F51、故事 161 或已删除的 `#272`。保留语音、旧计划、整体导航及配置能力。

## 微信 ClawBot 接入增量（规格 2.20，2026-11-08 复核）

父规格 [#1](https://github.com/benz-ai-x/dsh-24-PA/issues/1)，完整规范见[微信接入规格](24PA-微信ClawBot接入-SPEC.md)。首版一张实施单，后续一张条件事项。2026-11-09 更新：协议 A 已通过，首版已实现并完成隔离验证、桌面 T20 与 8010 部署；本人已确认剩余编号续办与计划管理真实验收完成，见[本人验收确认](../research/2026-11-09-weixin-279-owner-acceptance.md)；早期状态见[首版记录](../research/2026-11-09-weixin-first-release-acceptance.md)。

| 范围 | GitHub Issue | 故事/验收 | 状态与门槛 |
|---|---|---|---|
| 首版 WX-R01 + F53 + F54 | [#279](https://github.com/benz-ai-x/dsh-24-PA/issues/279) | 163–164；WX-01–16/20/21、T21 | 验收完成；A、首版及四处补充修复已合并，`.1.8` 已发布部署；本人确认编号续办及计划管理实际验收通过，见[确认与回采边界](../research/2026-11-09-weixin-279-owner-acceptance.md) |
| 后续 F55 周期结果通知 | [#281](https://github.com/benz-ai-x/dsh-24-PA/issues/281) | 165；WX-17–19/21 | 打开；实现 PR #293 与回退投递 PR #317 已合并；B 由主人 2026-11-29 裁定成立（实测只覆盖第一个时点）；2026-11-30 起开放（规格 2.23），余下发版、8010 升级与本人真实验收（WX-21）；首版 #279 验收已满足，不计首版 |
| 后续 [#315](https://github.com/benz-ai-x/dsh-24-PA/issues/315) 微信作为主通知渠道（第一步：回退投递） | [#315](https://github.com/benz-ai-x/dsh-24-PA/issues/315) | 169；WX-17/19 的回退部分 | 打开；第一步的回退投递已合并（PR #317），开放随 F55（规格 2.23）；第二步待修订 |
| 原总规格、研究、计划管理分票 | #277、#278、#280 | 编号及原正文保留 | 归并关闭（not planned）；范围转入 Spec 与 #279，不是实现完成或 A/B 已通过 |

原生父子关系：#279、#281 直接归 #1；历史 #277 及其已归并子票保留。#281 仅阻塞于 #279，另在正文保留平台能力门槛；#279 不再被已归并 #278 阻塞。没有删需求和验收，研究门槛保留在主实施单内。媒体、微信审核与群聊仍后置。

## 外部连接依赖官方连接器增量（规格 2.21，2026-11-26）

总事项 [#302](https://github.com/benz-ai-x/dsh-24-PA/issues/302)，子票 #303–#310，故事 166–168。契约见规格第 22 节，盘点与六项裁决见[研究记录](../research/2026-11-26-官方连接器依赖-自建对接面盘点与迁移计划.md)。只在 `0.2.3-alpha` 线实施，rc 线（含生产 8010）保持已发布版本；合并不等于发布。下表为 2026-11-26 的状态，其后以 #302 的进度表为准。

| 范围 | GitHub Issue | 故事/验收 | 状态与门槛 |
|---|---|---|---|
| 本人走查：插件页关联与登录、腾讯文档真实读写、上游需求草稿 | [#303](https://github.com/benz-ai-x/dsh-24-PA/issues/303) | 166、168 的真实平台部分 | 打开；须本人用真实账号完成，自动化测试只用替身，不视为真实平台已验收 |
| 业务动作优先级（Lead 规则） | [#304](https://github.com/benz-ai-x/dsh-24-PA/issues/304) | 167 | PR #311；提示词锚点测试＋真实宿主 e2e 断言规则到达本地会话系统提示 |
| CLI 供给与硬依赖 | [#306](https://github.com/benz-ai-x/dsh-24-PA/issues/306) | 166 | PR #311；真实宿主 e2e（`official-connectors`、`cli-source`）与单测 |
| 授权走插件页、`larkProfile` 缺省不带 `--profile` | [#307](https://github.com/benz-ai-x/dsh-24-PA/issues/307) | 166 | PR #311；指南与 nextSteps 锚点测试、面板文案 |
| 腾讯文档工具放行与工具门禁 | [#308](https://github.com/benz-ai-x/dsh-24-PA/issues/308) | 167 | PR #312（#311 合并后 base 改为 main）；替身 MCP 服务器的真实宿主 e2e，真实读写随 #303 |
| 腾讯会议连接器隔离验证 | [#305](https://github.com/benz-ai-x/dsh-24-PA/issues/305) | 167 | PR #312；共载 e2e 不跑连接器安装脚本（它会退出登录），没有真实的 tmeet 运行 |
| 接入状态进宿主插件页 | [#309](https://github.com/benz-ai-x/dsh-24-PA/issues/309) | 168 | PR #312；区块显示已存结果，平台调用只由本人点「检查」发起 |
| CLI 子进程迁宿主子进程服务 | [#310](https://github.com/benz-ai-x/dsh-24-PA/issues/310) | 166 的运行保障 | [PR #313](https://github.com/benz-ai-x/dsh-24-PA/pull/313)（#312 合并后 base 为 main）；真实宿主 e2e（环境清洗、连同后代的终止、语音预检）与 PostgreSQL 变体的备份恢复 e2e |

## 任务分派与交办授权增量（规格 2.26，2026-12-12）

[阶段总票 #346](https://github.com/benz-ai-x/dsh-24-PA/issues/346) 对应故事 171、测试组 S38。第一阶段范围见[规格 2.26 第 23 节](../24PA-v1-SPEC.md#23-交办核心与重启恢复226)。实施票由 [PR #354](https://github.com/benz-ai-x/dsh-24-PA/pull/354) 主交付，依赖与后续 PR 见[功能 PR 归属](24PA-v1-PR交付计划.md#superagent-交办核心隔离工作区规格-226)。

| 工单 | 可核对的范围 |
|---|---|
| [#347](https://github.com/benz-ai-x/dsh-24-PA/issues/347)、[#348](https://github.com/benz-ai-x/dsh-24-PA/issues/348) | 契约样本、按项接纳、SQLite 事务及运行准入 |
| [#349](https://github.com/benz-ai-x/dsh-24-PA/issues/349)、[#350](https://github.com/benz-ai-x/dsh-24-PA/issues/350) | 兼容委派与分派工具、原生执行者、按项授权、补充与交回 |
| [#351](https://github.com/benz-ai-x/dsh-24-PA/issues/351)、[#352](https://github.com/benz-ai-x/dsh-24-PA/issues/352) | 宿主启动和重启恢复、旧交办、撤权、原操作核对和结果补投 |

## 跨业务对象与证据（规格 2.27，2026-12-12）

[总票 #359](https://github.com/benz-ai-x/dsh-24-PA/issues/359) 对应[第 24 节、故事 172、S39](../24PA-v1-SPEC.md#24-跨业务对象与证据227)。交付归入 [PR #365](https://github.com/benz-ai-x/dsh-24-PA/pull/365)，参见[按项验收依据](../research/24PA-第二阶段-对象与证据.md)。

| 工单 | 可核对的范围 |
|---|---|
| [#360](https://github.com/benz-ai-x/dsh-24-PA/issues/360) | 工作区对象目录、动作权限和 SQLite 增量索引 |
| [#361](https://github.com/benz-ai-x/dsh-24-PA/issues/361) | 身份、来源、记忆、交办、运行、操作和渠道接纳 |
| [#362](https://github.com/benz-ai-x/dsh-24-PA/issues/362) | 采纳修订、排期和复盘成果 |
| [#363](https://github.com/benz-ai-x/dsh-24-PA/issues/363) | 版本审核和独立的单项行动授权 |
| [#364](https://github.com/benz-ai-x/dsh-24-PA/issues/364) | 原交办追问、撤权、重启与升级副本联合验收 |
| [#366](https://github.com/benz-ai-x/dsh-24-PA/issues/366) | 目标工作区恢复失败与原交办依据双语协议回归 |

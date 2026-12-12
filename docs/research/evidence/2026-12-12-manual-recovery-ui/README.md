# 在运行记录核对平台操作和补投原结果

2026-12-12，代码 `5413082`，对应 [#352](https://github.com/benz-ai-x/dsh-24-PA/issues/352) 和 [PR #357](https://github.com/benz-ai-x/dsh-24-PA/pull/357)。在电脑端用 Chrome 158、DSH 0.2.3-alpha.3 真实 Loader、独立 SQLite 工作区和隔离飞书入口走查。模型、飞书 CLI 和通知渠道均为测试替身，未使用真实账号。完整读数及原操作、交办和投递键见 [report.json](report.json)。

## 结果

在同一消息中接下「在团队日历上建一个复盘会」和「把到期待办列出来」两项。前一项由专业 Worker 办理，后一项由受管业务 Skill 办理。两项各有一次运行。脚本在隔离工作区设置投递回执状态，核对和补投都从真实页面发起。

- 日程创建成功，平台答复丢失。查看详情没有请求平台核对。用键盘执行「现在核对」，第一次因日历读取受阻保留未知，[英文提示](unresolved.png)与[重新打开后的核对记录](unresolvedAfterRefresh.png)均提供诊断原文。恢复读取后第二次[补记成功](repaired.png)，没有待核对操作，原交办状态不变。两次核对累计创建日程一次。
- 受管业务 Skill 结果投递状态未知、已有平台消息编号、已有接纳依据时，均没有补投按钮。明确未发出的组从键盘选择「明确补投此结果」，[原结果送达](sent.png)。投递编号、键及接收者不变，补投尝试一次。未重跑业务。
- 模拟读取中、HTTP 503、离线时没有核对按钮。三种桌面视口各试明暗主题，两处入口均测试英文。共 14 组界面，10 种状态，页面错误 0。按钮可见且键盘可聚焦，无横向溢出。状态用图标与文字共同显示。

| 视口 | 交办详情 | 执行记录的投递详情 |
|---|---|---|
| 1280×800 | [浅色](work-1280x800-light.png) · [深色](work-1280x800-dark.png) | [浅色](runs-1280x800-light.png) · [深色](runs-1280x800-dark.png) |
| 1440×900 | [浅色](work-1440x900-light.png) · [深色](work-1440x900-dark.png) | [浅色](runs-1440x900-light.png) · [深色](runs-1440x900-dark.png) |
| 1920×1080 | [浅色](work-1920x1080-light.png) · [深色](work-1920x1080-dark.png) | [浅色](runs-1920x1080-light.png) · [深色](runs-1920x1080-dark.png) |
| 1440×900 英文 | [交办](work-english.png) | [投递](runs-english.png) |

## 复验

配置锁定版本的 `DSH_BIN`、Node.js 24 和桌面 Chrome，在仓库根目录执行。使用新的临时输出目录，保留原留证。

```sh
npm --prefix packages/24pa run build
PA24_E2E_STORAGE=sqlite PA24_UI_HEAD="$(git rev-parse HEAD)" node scripts/manual-recovery-ui.mjs "$(mktemp -d)"
```

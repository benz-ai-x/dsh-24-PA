# #315 第二步「系统提醒走微信，发不出去时改投飞书并注明」只读研究笔记

- 日期：2026-11-30。工单：benz-ai-x/dsh-24-PA #315 第二步。
- 基线：工作树 `#318 的工作树`，分支 `codex/weixin-notification-open`，HEAD `490d751`（已核对）。工作树里有两个未跟踪文件 `scripts/weixin-open-ui-drive.mjs`、`scripts/weixin-open-ui.mjs`，没有读。
- 方法：只读。没有改仓库文件，没有运行测试或构建，没有访问网络。下文路径省略前缀 `packages/24pa/`。
- 标注：**【代码事实】**是在上述提交读到的原文或直接可见的控制流；**【推断】**是我的判断，需要实施时复核。
- 行号对应该提交。`runtime.ts` 有 4953 行，只读了与问题相关的片段。

---

## 0. 结论先行

1. **【代码事实】** 面向主人的系统提醒统一出口是 `Runtime.notifyOwner(dedupKey, text)`（`src/runtime.ts:2097`）和它下面的 `ownerNotification(dedupKey, text)`（`src/runtime.ts:2105`）。后者只产出飞书或企微两种行，没有微信分支。
2. **【代码事实】** `ownerNotification` 解析不到目标时返回 `null`，`notifyOwner` 随即静默返回（`runtime.ts:2099`）。如果只是把微信加进这个分支而不管「入口不在线」，系统提醒会无声消失。
3. **【代码事实】** 微信行入队被守卫挡住：必须带固定身份和三类关联之一（`src/repo/outbox.ts:49-51`）。系统提醒没有这三类关联。备份校验有同样的要求（`src/backup-restore.ts:142-157` 的 `checkWechatAssociation`）。
4. **【代码事实】** 第一步的回退机制整体挂在计划特有的表上：以通知编号为事务单位和去重键，读 `task_plan_notice`、`skill_run`、`task_plan_delivery`，写 `task_plan_delivery_change`（`src/repo/plan-result.ts:30-36`、`:155-161`、`:166-248`）。系统提醒的出站行没有这些。
5. **【推断】** 系统提醒走微信时，「发不出去」是常规路径而不是例外：取得微信目标的唯一入口要求入口正在收信且有回复上下文（`src/weixin-access.ts:58-65`），而系统提醒常在主人很久没来信时触发。所以第二步的回退不能是事后的补充，而要在决定渠道的那一刻就有飞书的去处。
6. **【推断】** 最小改动集中在 `ownerNotification` 一处：加微信分支，用 `notificationTarget()` 解析身份、`splitWeixinText` 分段、给行一种新的关联；解析失败时直接产出带注明的飞书行。再放开入队守卫与备份校验。发送前那一层另加一道同步回退兜底。

---

## 1. 哪些路径会向主人发「系统提醒」

先说出口，再逐项列。

### 1.1 出口

- **【代码事实】** `private async notifyOwner(dedupKey: string, text: string): Promise<void>`（`runtime.ts:2097-2102`）：
  ```ts
  const notification = await this.ownerNotification(dedupKey, text);
  if (!notification) return;
  if (dedupKey.startsWith('reminder:') || dedupKey.startsWith('remindsrc:')) await this.repos!.reminders.enqueueLegacyNotification(notification);
  else await this.repos!.outbox.enqueue(notification);
  ```
- **【代码事实】** `private async ownerNotification(dedupKey: string, text: string): Promise<NewOutbox | null>`（`runtime.ts:2105-2126`）。
- **【代码事实】** 两个出口都是 `private`。其他模块经两条依赖注入进来：`baseChannelDeps().notifyOwner`（`runtime.ts:346`，接口在 `src/channel-deps.ts:23`），以及给晨报服务的 `ownerNotification`（`runtime.ts:650`，接口在 `src/digest-service.ts:46`）。健康检查另拿 `notify: (key, body) => this.ownerNotification(key, body)`（`runtime.ts:449`）。

### 1.2 经 `notifyOwner` 的提醒

| # | 提醒 | 触发点 | 去重键 | 文案来源 | 调用链 | 备注 |
|---|---|---|---|---|---|---|
| 1 | 会话重建 | 工作区激活建会话时遇到 `agent-preset/conflict` | `notice:session-rebound:<新会话编号>` | 内联：`旧会话 ${previous} 已选择其他预设，历史保留；24私助已建立新的${飞书接入｜本地助理}会话。` | 准备期：`prepareOwnedSession` 把文案压进 `target.sessionNotices`（`runtime.ts:1824`），激活后循环发出（`runtime.ts:1497-1499`）。运行期：`createOwnedSession` 直接发（`runtime.ts:1849-1853`） | 讲的是飞书或本地会话，与微信入口无关 |
| 2 | 待审提醒 | `reviewReminderTimer` 到点领取到期的笔记待审提醒 | `noteremind:<提醒编号>:<第几次>` | Skill `handwriting-review-flow` 的 `pendingRemindTemplate`（工作区可覆盖），缺省 `DEFAULT_PENDING_REMIND_TEMPLATE`（`runtime.ts:4535-4543`） | `runtime.ts:4539-4544` | 调用方自己施加免打扰：免打扰期内把 `remind_at` 推到结束时刻（`runtime.ts:4528-4531`） |
| 3 | 晨报投递未确认 | 监督发现原生投递超过宽限仍无完成回执，计划被暂停 | `digestunconfirmed:<计划>:<日程>` | 内联：`「${plan.title}」有 N 条原生投递超过宽限仍无对应完成回执，已暂停并标记待核对…`（`src/digest-service.ts:724-726`） | `digest-service.ts:723-726`，以 `config().ownerOpenId` 为前提 | 属于监督提醒，不是计划结果 |
| 4 | 手写笔记流程里的各类通知 | 主人在飞书发照片、点审核按钮、发布候选等 | `noteack:`、`noteinfo:`、`noteimpact:`、`notechange:`、`review:`、`reviewsync:` 等 | 内联，`src/handwriting-pipeline.ts:217-330`、`:650`、`:724`、`:839`、`:928` | 经 `deps.notifyOwner` | **【推断】** 多数是对主人来信的即时回应，不算主动系统提醒；`noteimpact`（`:650`）、`notechange`（`:928-930`）、`reviewsync`（`:839`）更接近系统提醒。归类要主人裁决 |
| 5 | 旧提醒引擎的提醒 | — | `reminder:`、`remindsrc:` | `src/reminders.ts:367`、`:374` | `runtime.ts:1475-1477` 注入 `notify` | **【代码事实】** 引擎在激活时立刻停掉：`this.reminders.stop(); // F45: keep history/control only, never start the retired engine.`（`runtime.ts:1494`）。运行期不会发出 |

### 1.3 直接调 `ownerNotification`、自己入队的提醒

| # | 提醒 | 触发点 | 去重键 | 文案 | 位置 | 备注 |
|---|---|---|---|---|---|---|
| 6 | 关联来源变更 | 被跟进的任务或日程发生变化 | `remindsrc:<规则>:<指纹>`、`srccorr:<规则>:<指纹>` | `提醒「…」已取消：关联的…已变更。如仍需要，请按最新安排重新设置。`；`更正：此前按旧安排发给你的提醒…已经变化；请以最新安排为准，旧提醒不再有效。` | `runtime.ts:3548-3556`（`notifySourceChanged`），经 `reminders.stopForSourceChange` 入队（`src/repo/reminder.ts:145-151`） | 与规则事务同一事务 |
| 7 | 企微接入告警 | 每 6 小时巡检发现问题，每天最多一条 | `health-wecom:<日期>` | `企业微信接入需要处理：\n…\n请在接入卡核验。原交办、待发及计划继续保留原归属。` | `src/connection-health.ts:125-129` | 调用方施加免打扰（`:122-123`）；`notify` 返回 `null` 时记错误（`:127`）；记录 `notificationChannel`（`:129`）。只在企微来源启用或 `notifyChannel === 'wecom'` 时运行（`:109`） |

### 1.4 不随 `notifyChannel`、硬编码飞书的行

这些是对飞书来信的回复，或只属于飞书的能力，列出来是为了说明它们不在第二步范围内。**【推断】**

| # | 去重键前缀 | 位置 | 渠道与接收人 |
|---|---|---|---|
| 8 | `status:`（`/24pa`、`/帮助` 的回复） | `runtime.ts:2476` | 经 `notifyOwner`，但回应的是飞书来信 |
| 9 | `route-unknown:`、`route-missing:`、`route-notstarted:`、`route-stopped:`、`route-rejected:` | `runtime.ts:2493-2495`、`:2542`、`:2547`、`:2553`、`:2566` | 同上 |
| 10 | `reconcile:`（重启前有消息未处理完） | `runtime.ts:1422-1427` | 直接入队，`channel: 'feishu'`，接收人是来信者 `senderOpenId`。微信来源不走这条（`src/inbox-lifecycle.ts:133`） |
| 11 | `reply:`（接入会话每轮的回复） | `runtime.ts:2636-2639` | 直接入队，`channel: 'feishu'` |
| 12 | `notereview:`（审核卡） | `src/handwriting-pipeline.ts:694-699` | `channel: 'feishu'`、`kind: 'card'` |
| 13 | `tts-test:` | `runtime.ts:4374` | `channel: 'feishu'`、`kind: 'audio'` |
| 14 | `weixin-refusal:`（微信首版只收文字） | `src/repo/weixin.ts:108-112` | `channel: 'weixin'`，关联 `{ inboxEventId }`。是对来信的拒绝提示 |

### 1.5 不属于「系统提醒」的出站行

- **【代码事实】** 计划结果 `plan-result-<指纹>`（`src/repo/plan-result.ts:117-145`），第一步范围。
- **【代码事实】** 旧简报 `digest:<occurrence>` 走 `ownerNotification`（`src/digest-service.ts:530`），语音行 `digest:<occurrence>:voice` 硬编码飞书（`src/digest-service.ts:542-547`）。这是计划结果，不是系统提醒。

### 1.6 查过但没有找到的

- **【代码事实】** 预算等待：`runtime.ts`、`src/model-budgets.ts` 里没有任何 `notifyOwner` 调用。运行记录的 `WORK_WAITING` 口径（`src/repo/run-history.ts:47`）只是展示。没有找到经出站表推送的预算等待提醒。
- **【代码事实】** 验收提醒：同上，`grep` 未命中。
- **【代码事实】** 时钟提醒：`src/reminder-router.ts`、`src/schedule-message.ts`、`src/schedule-bridge.ts` 里 `outbox|notify|NewOutbox` 无命中，时钟提醒不产生出站行（与 ADR-0001 的 2026-10-18 修订一致）。
- **【代码事实】** 跟进事项：`src/waiting-followups.ts` 读 `silentUntil`（`:103`），没有 `notifyOwner` 调用（只做了 `grep`，没读全文）。
- **【代码事实】** 微信入口自身的异常或停用提示：**没有**向主人推送的提醒。`runtime.ts` 里 `needs_login|needsLogin|微信接入|微信收信|微信入口` 只命中 `:2314`（读取登录状态）与 `:2345`（核对输入的提示）。入口状态只通过 `WeixinAccess.snapshot()`（`src/weixin-access.ts:66-72`）呈现在电脑端微信卡。`HEALTH_SCOPES` 不含微信（`src/connection-health.ts:12`）。

---

## 2. 渠道怎么决定

### 2.1 `notifyChannel` 的读取与校验

| 位置 | 原文 | 说明 |
|---|---|---|
| 类型 `src/config.ts:55` | `notifyChannel: 'feishu' \| 'wecom';` | 联合类型 |
| 默认 `config.ts:191` | `notifyChannel: 'feishu',` | |
| 校验 `config.ts:260-262` | `for (const key of ['calendarChannel', 'todoChannel', 'notifyChannel'] as const) { const value = input[key] ?? 'feishu'; if (value !== 'feishu' && value !== 'wecom') throw new ConfigError(\`${key} 必须是 feishu 或 wecom。\`); }` | 三个渠道字段共用一段校验 |
| 归一化 `config.ts:352` | `notifyChannel: (input.notifyChannel ?? 'feishu') as PaConfig['notifyChannel'],` | |
| 描述表 `config.ts:432` | `{ name: 'notifyChannel', group: 'channels', label: '通知渠道（notifyChannel）', kind: 'enum', options: [{ value: 'feishu', label: '飞书' }, { value: 'wecom', label: '企微' }], formAllowed: true, default: DEFAULT_CONFIG.notifyChannel },` | `CONFIG_FIELDS` |

- **【代码事实】** 面板表单的下拉是手写的，不从 `CONFIG_FIELDS` 渲染：`client.js:3613`
  `row('notifyChannel', L('推送渠道', 'Push channel'), sel([['feishu', L('飞书', 'Feishu')], ['wecom', L('企微', 'WeCom')]], form.notifyChannel, v => set('notifyChannel', v)), L('智能跟进与汇报的推送出口；时钟提醒使用日历渠道。企微为单向推送，收信仍在飞书。', …))`。
- **【代码事实】** `client.js` 只从 `configMeta.fields` 取 `tts.voice` 和 `extraLocalTools` 的选项（`client.js:3387-3389`）。加微信选项要改 `config.ts:432` 和 `client.js:3613` 两处。
- **【代码事实】** 表单初值 `client.js:3397`，提交 `client.js:3472`。

### 2.2 统一入口的实现

```ts
// runtime.ts:2105-2126
private async ownerNotification(dedupKey: string, text: string): Promise<NewOutbox | null> {
  if (!this.config) return null;
  if (this.config.notifyChannel === 'wecom') {
    // Single-direction owner push; clock timing remains in the calendar app.
    const owner = await this.wecomChannels.wecomOwnerUserid();
    return { dedupKey, channel: 'wecom', target: owner.userid, kind: 'text', content: { text } };
  }
  if (!this.config.ownerOpenId) return null;
  return { dedupKey, channel: 'feishu', target: this.config.ownerOpenId, kind: 'text', content: { text } };
}
```

### 2.3 投递身份怎么取

- **【代码事实】** 飞书：直接读配置里的 `ownerOpenId`（`runtime.ts:2118`、`:2122`）。发送时飞书适配器不再核验身份，直接 `sendText`（`runtime.ts:312-314`）。只有计划结果的行会经 `PlanResults.prepareSend` 调 `access.verifyDelivery`（`src/plan-results.ts:71`）。
- **【代码事实】** 企微：`wecomChannels.wecomOwnerUserid()`（`runtime.ts:2109`）；发送时适配器重新解析并比对，不一致则失败（`runtime.ts:294-295`）。
- **【代码事实】** 微信（目前只有计划结果用）：`TaskPlanAccess.owner('weixin')` → `this.weixin.notificationTarget()`（`runtime.ts:429-435`）。前提是 `mode === 'feishu'`，否则抛 `体验模式不能把飞书、企微或微信的主人设为投递身份。`（`runtime.ts:430`）。
- **【代码事实】** 回退目标：`TaskPlanAccess.fallbackTarget()` 返回 `(await this.deps.owner('feishu')).target`（`src/task-plan-access.ts:62`）；运行时注入的是配置里的 `ownerOpenId`（`runtime.ts:853-854`）。

### 2.4 免打扰、有效期、去重

- **【代码事实】** 免打扰：`ownerNotification` 与 `notifyOwner` 没有闸门。出站层对无计划关联的行也不拦：`PlanResults.prepareSend` 找不到投递记录时，只有带计划关联或 `plan-result-` 前缀才判失败，否则返回 `null`（`src/plan-results.ts:45-47`）。免打扰由少数调用方自己施加：待审提醒（`runtime.ts:4528-4531`）、企微巡检（`connection-health.ts:122-123`）、旧提醒引擎（`src/reminders.ts:350-354`）。
- **【代码事实】** 免打扰读法：`silencePolicy.silentUntil`（`runtime.ts:2051-2061`）读失败时告警并按不静默处理。微信计划行另用 `prepare()` 并在读不出时拒绝发送（`plan-results.ts:73`）。
- **【代码事实】** 有效期：普通出站行没有。只有 `task_plan_delivery.expires_at`（`src/repo/plan-result.ts:139-142`），批量过期也只处理 `task_plan_delivery` 里的行（`:65-68`）。
- **【代码事实】** 去重：`on conflict (dedup_key) do nothing`（`src/repo/outbox.ts:54`），靠调用方给稳定的键。

### 2.5 产生的出站行长什么样

| 字段 | 主人通知（飞书／企微） | 微信计划结果行 | 第一步回退行 |
|---|---|---|---|
| `channel` | `'feishu'` 或 `'wecom'` | `'weixin'` | `'feishu'` |
| `target` | `ownerOpenId`／企微 `userid` | `destination.target`（主人微信编号） | 飞书主人 |
| `kind` | `'text'` | `'text'` | `'text'` |
| `dedup_key` | 调用方给的键 | `${通知编号}:text:segment:${段序号}` | `${通知编号}:text:segment:${段序号}:fallback-feishu` |
| `association` | 无 | `{ planId, skillRunId, noticeId }` | 沿用原行 |
| `delivery_target` | 无 | 固定身份 `{ accountId, ownerId, generation, sessionId }` | 无 |
| `binding_generation` | `null` | `generation`（`repo/outbox.ts:55`） | `null` |
| `client_id` | `null` | `24pa-${randomUUID()}`（`repo/outbox.ts:57`） | `null` |
| `segment_group`／`segment_index` | `null`／`0` | 通知编号／从 0 起 | `${通知编号}:fallback`／等于原段 |
| `component` | 不在出站表，是 `task_plan_delivery` 的列（`'text' \| 'audio'`） | `'text'` | `'text'` |

- **【代码事实】** 主人通知行的来源：`runtime.ts:2110-2116`、`:2119-2125`。微信计划行：`src/repo/plan-result.ts:133-138`。回退行：`src/repo/plan-result.ts:228-232`。

### 2.6 其他读 `notifyChannel` 的地方

- `runtime.ts:618`（`planConversationAuthority` 指纹）、`:825-828`（旧式投递与默认渠道）、`:4260`（健康项）、`:4369`（语音测试拒绝企微）、`:4851`（厂商 CLI）。
- `src/config-impact.ts:21`（改动影响面）、`src/connection-health.ts:83`、`:109`、`src/digest-service.ts:536`、`src/wecom-channels.ts:502`、`src/connection-tests.ts:40`、`:123`、`src/prompts.ts:70`、`:84`。
- `client.js:780`、`:1891`、`:3082`、`:3397`、`:3472`、`:4068`。

---

## 3. 微信通道现在能发什么

### 3.1 入队

- **【代码事实】** `WeixinAccess.enqueue(key, target, association, text)`（`src/weixin-access.ts:217-223`）：先核对绑定属于本工作区且身份一致（`:218-219`），`splitWeixinText(text || '本次处理没有可披露的文字结果，请在电脑端核对。')`（`:220`），再 `enqueueGroup`，每段一行：
  `{ dedupKey: \`${key}:segment:${index}\`, channel: 'weixin', target: target.ownerId, kind: 'text', content: { text: part }, deliveryTarget: target, association, segmentGroup: key, segmentIndex: index }`（`:221-222`）。
- **【代码事实】** 分段上限 4000，`src/weixin-protocol.ts:132-133`：`/** 4000 is the pinned upstream client limit, not a claimed server quota. */ export function splitWeixinText(text: string, limit = 4000): string[]`。
- **【代码事实】** 入队守卫（`src/repo/outbox.ts:49-51`）：
  ```ts
  if (row.channel === 'weixin' && (!row.deliveryTarget || row.target !== row.deliveryTarget.ownerId ||
    !row.association || !(row.association.inboxEventId || row.association.workItemId ||
      row.association.planId && row.association.skillRunId && row.association.noticeId))) throw new Error('微信投递缺少固定身份或显式输入/工作/计划结果关联。');
  ```
- **【代码事实】** 段序：领取时前段没有全部 `sent` 就不领后段（`src/repo/outbox.ts:88-91`）。

### 3.2 取得投递目标

- **【代码事实】** `notificationTarget()`（`src/weixin-access.ts:58-65`）：
  - `:60` `if (!row || !row.enabled || !row.session_ready || this.quiescing || !this.current(ctx) || this.phase !== 'polling') throw new Error('微信未连接到可用的本人绑定，请先在电脑端核对接入。');`
  - `:62` `if (!credentials?.context) throw new Error('微信缺少本人会话的回复上下文，请先发来文字再预览通知目标。');`
  - 返回 `{ channel: 'weixin', target: row.owner_id, ...identity, identityKey, connectionHash }`（`:63-64`）。
- **【代码事实】** 入口状态 `phase` 的取值：`'unbound' | 'stopped' | 'connecting' | 'polling' | 'needs_login' | 'error'`（`:34`）。进入 `needs_login` 的地方：启动时凭据读不到（`:180`）、轮询时凭据读不到（`:194`）、平台报需要重新登录（`:211`）、发送时报凭据失效（`:261-263`）。进入 `error` 的地方：会话或凭据恢复失败（`:181`）、收信出错后退避重连（`:212`）、设置未完全生效（`:166`）。

### 3.3 `beforeSend` 的前置条件

- **【代码事实】** `beforeSend(row)`（`:224-234`）：非微信行返回 `null`；缺 `delivery_target` 或 `row.binding_generation !== target.generation` 返回 `{ status: 'failed', error: '微信投递缺少原身份。' }`；绑定不属于本工作区、不是 `active`、已停用、账号或主人或会话与固定身份不符、正在停止时返回 `pending`，60 秒后重试，文案 `原微信绑定已停止或改变，保留原投递目标。`。
- **【代码事实】** `beforeSend` 不查 `phase` 和回复上下文，这两项在 `send` 里查。

### 3.4 `send(row, check)`

- **【代码事实】** `send(row, beforeDispatch?)`（`:235-266`）的次序：`beforeSend` → 读凭据，缺 `context` 返回 `failed`（`:244`，文案 `原微信会话缺少可用回复上下文；结果已保存，请先在微信发来文字再核对补投。`）→ 再查一遍 `beforeSend`（`:245`）→ `beforeDispatch`（`:246-247`）→ 缺 `client_id` 返回 `failed`（`:248`）→ 组请求（`:249-251`）。网络请求在所有 `await` 之后（`:259`），之前再核一次纪元（`:256`）。
- **【代码事实】** 发送报凭据失效时暂停入口并转 `needs_login`（`:261-263`）。

### 3.5 回执归类

- **【代码事实】** `checkResponse`（`src/weixin-protocol.ts:44-56`）：HTTP 非 2xx 或没有响应体 → `unknown`；返回码不是整数 → `unknown`；非零返回码 → `failed`，`-14` 另带 `needsLogin`。
- **【代码事实】** `weixinSendReceipt`（`:57-66`）：HTTP 成功但既没有 `ret: 0` 也没有平台消息号，或带错误信息 → `unknown`。
- **【代码事实】** 落状态在 `src/outbox-delivery.ts:90-92`：
  ```ts
  const unknown = (error as { outcome?: string })?.outcome !== 'failed';
  const limited = !unknown && row.channel === 'weixin' && (error as { needsLogin?: boolean })?.needsLogin === true;
  await repo.mark(row.id, { status: unknown ? 'unknown' : limited ? 'limited' : row.attempts >= 3 ? 'failed' : 'pending', …
  ```
- **【代码事实】** 平台没有返回可核验回执时抛 `unknown`（`outbox-delivery.ts:87`）。发送前核验的 `hold` 直接落为对应状态并退还这次尝试（`:73-74`、`:89`）。

### 3.6 `PlanResults.prepareSend` 对计划结果的校验

- **【代码事实】** `prepareSend(row)`（`src/plan-results.ts:44-78`）：
  1. `:45-47` 找不到投递记录：带 `planId`／`skillRunId`／`noticeId` 或键以 `plan-result-` 开头 → `failed`（`缺少原计划的固定投递关联，未发送。`），否则 `null`。
  2. `:49` 是回退行 → `prepareStandIn`。
  3. `:50-56` 计划、运行、通知、投递记录互相对得上；通知目标与计划授权一致；`notice.destination.channel === row.channel`、`target === row.target`、`component === row.kind`；语音只在飞书。不符 → `failed`。
  4. `:58-64` 微信目标另核固定身份、`binding_generation`、关联三元组、不含输入或工作关联、`segment_group === notice.id`。不符 → `failed`。
  5. `:65` 有效期（`:81-85`）。
  6. `:69-70` 飞书与企微先问免打扰。
  7. `:71-72` `access.verifyDelivery(notice.destination)`，失败时微信记 `limited`，其它记 `failed`。
  8. `:73` 微信读免打扰，读不出就拒绝。
  9. `:74-77` 重读并比较（`:88-96`），返回收口检查（`:99-106`）。
- **【代码事实】** `verifyDelivery`（`src/task-plan-access.ts:82-87`）重新解析当前身份并与保存的目标比指纹，不一致抛 `原投递身份、主人或接入已改变；请核对原目标，不能改投新默认。`。
- **【代码事实】** `prepareStandIn`（`plan-results.ts:110-135`）对回退行的要求：属于同一计划、运行、通知；原行是微信行、未嵌套回退；`matchesStandIn` 通过；之后按飞书的次序问免打扰，再核飞书主人，再确认原行仍是 `redirected`。

### 3.7 在 `runtime.ts` 里怎样串起来

- **【代码事实】** `runtime.ts:268` `beforeSend: async row => await this.planResults.beforeSend(row) ?? await this.weixin.beforeSend(row),`
- **【代码事实】** `runtime.ts:271` `weixin: { available: () => !this.closed && !!this.workspace, supports: kind => kind === 'text', send: row => this.weixin.send(row, () => this.planResults.prepareSend(row)) },`
- **【代码事实】** 分发器先调 `beforeSend`，有 `hold` 就标记并返回，不再调适配器（`src/outbox-delivery.ts:73-74`）；随后才调 `adapter.send`（`:85`）。
- **【代码事实】** 送达回调：微信行只记 `repos.weixin.sent(binding_generation)`，飞书与企微另记连接证据（`runtime.ts:261-267`）。
- **【代码事实】** 回退的触发在分发器每次被踢之后：`await this.planResults.reconcile();`（`runtime.ts:2278`，位于 `afterTransition` 回调里）。`PlanResults.reconcile` 先 `repo.reconcile()`，再问 `hasRedirectable()`，有才 `repo.redirect({ target })`（`src/plan-results.ts:23-28`）。

---

## 4. 第一步的回退机制依赖什么

### 4.1 逐项依赖

| 部件 | 位置 | 依赖的计划特有对象 | 能否直接复用 |
|---|---|---|---|
| `undelivered(row)` | `src/plan-fallback.ts:18-21` | 只看出站行字段：`channel === 'weixin' && !message_id && !acceptance && (status === 'limited' \|\| (status === 'failed' && attempts >= 3))` | **能**，纯函数 |
| `fallbackText`、`FALLBACK_NOTE`、`FALLBACK_NOTE_FROM` | `plan-fallback.ts:5-6`、`:25-28` | 只看正文与段序号 | **能**，纯函数 |
| `matchesStandIn` | `plan-fallback.ts:31-35` | 只看两条出站行 | **能**，纯函数 |
| `fallbackKey(noticeId, index)`、`fallbackGroup(noticeId)` | `plan-fallback.ts:11-12` | 以**通知编号**为键 | 要换成系统提醒自己的组键 |
| `FALLBACK_MINIMUM_MS`、`FALLBACK_HORIZON_MS` | `plan-fallback.ts:7-8` | 常量 | 能，但系统提醒没有锚点 |
| `standingRows(rows)` | `plan-fallback.ts:41-46` | 输入是 `PlanDeliveryRow[]` | 不能 |
| `REDIRECTABLE` | `src/repo/plan-result.ts:30-36` | `join task_plan_delivery d`、`task_plan_delivery_change`、`delivery_review`、`skill_run`（`d.expires_at` 或运行开始时间） | 不能 |
| `hasRedirectable()` | `:149-153` | 便宜检查只看出站行；随后调 `waiting()` | 前半能 |
| `waiting()` | `:155-161` | `task_plan_delivery`、`task_plan_notice`（`status = 'queued'`） | 不能 |
| `redirect(request)` | `:166-175` | 以通知为单位开事务，随后 `refresh(runId)` 改 `skill_run.delivery_status` | 不能 |
| `standIn(...)` | `:179-248` | 读 `task_plan_notice`、`skill_run`；`:184` 要求 `notice.destination.channel === 'weixin'`；遍历 `task_plan_delivery`；`:195-200` 查本人动作；`:201` 时限；写回退行、投递记录、变更记录；置 `redirected` | 不能整段复用，逻辑要抽出来 |
| `prepareStandIn` | `src/plan-results.ts:110-135` | 经 `planResults.delivery(id)` 取计划、运行、通知；入口 `:45-47` 对没有投递记录的行直接返回 `null` | 不能；无计划关联的回退行走不到这里 |
| 迁移 36 | `src/db.ts:965-970` | 两列加在 `task_plan_delivery` 上：`fallback_for_outbox_id bigint`、`fallback_first_index int`，外加部分索引 | 系统提醒没有这张表的行，两列用不上 |
| `task_plan_delivery_change` | `:235-245` | 以 `outbox_id` 关联，记录 `actor`、`op`（`fallback`／`fallback_blocked`）、`before`、`reason` | **【推断】** 表本身只要求 `outbox_id` 存在，可以写入系统提醒的行；但 `repair()`、`inspect()` 都经 `task_plan_delivery` 找它（`:263-264`、`:279`），页面读不到 |
| 备份关系检查 | `src/backup-restore.ts:104-137`（相关行 `:126`、`:128-130`、`:136`） | `task_plan_delivery`、`task_plan_delivery_change`、`fallback_for_outbox_id` 指向出站行 | 不受影响 |
| 备份关联检查 | `backup-restore.ts:142-157`，调用在 `:165` | `checkWechatAssociation` 要求输入、工作、计划三元组之一 | **要改** |
| 备份回退检查 | `backup-restore.ts:166-169`、`:171-189` | `:166-169` 带 `noticeId` 的微信行必须有投递记录；`:171-186` 回退行必须指向同通知同运行的已回退微信行；`:187-189` 每条已回退的微信行必须有回退行 | **要改**：系统提醒的回退行没有投递记录，`redirected` 的系统提醒行会被 `:187-189` 判为缺失 |
| 已结清集合 | `backup-restore.ts:255` | `!['sent', 'cancelled', 'expired', 'redirected'].includes(row.status)` | 能 |
| 换绑影响面 | `src/repo/weixin.ts:26` | `status not in ('sent', 'expired', 'redirected')` | 能，`redirected` 自然不算未结 |
| 运行记录列表标记 | `src/repo/run-history.ts:55-57`（`STAND_IN_ROWS_SQL`）、`:139-140` | 以 `run_id` 聚合回退行状态 | 不能，系统提醒没有运行 |
| 页面文案 | `client.js:28`、`:43`、`:87`、`:1730`、`:1732`、`:1993-2022`、`:2551` | 状态字典里有 `redirected: '已回退'`；计划面板按通知渲染 | 状态字典能复用；渲染面要另找 |

### 4.2 普通系统提醒的出站行缺什么

**【代码事实】** 一条经 `ownerNotification` 产出的行只有 `dedup_key`、`channel`、`target`、`kind`、`content`。没有 `task_plan_notice`、`skill_run`、`task_plan_delivery`，没有 `noticeId`，没有 `expires_at`，没有运行。

### 4.3 回退难在哪里（【推断】）

1. **键与事务单位**。回退的每一步都以通知编号为键：事务按通知开、去重键按通知编号造、段组按通知编号命名。系统提醒没有通知编号，要另立一个组键（例如去重键本身或它的前缀）。
2. **时限没有锚点**。第一步的时限是投递记录的有效期，没有有效期的四类用「运行开始后二十四小时」。系统提醒两者都没有。而且没有有效期的直接后果是：受限的微信系统提醒行永远不会被批量过期（过期只看 `task_plan_delivery`），会一直留在账上并挡住换绑，直到回退或本人放弃。
3. **发送前校验的入口**。`prepareSend` 对没有投递记录的行在第 45-47 行就返回 `null`，`prepareStandIn` 依赖计划、运行、通知三者齐全。系统提醒的回退行要在这一层另开分支，才能用上 `matchesStandIn`。
4. **备份校验会拒绝**。`checkWechatAssociation` 要求三类关联之一；已回退的微信行必须有回退行，而它找的地方是 `task_plan_delivery`。
5. **「本人已处理」的判据**。第一步同时看 `task_plan_delivery_change` 和 `delivery_review`。系统提醒只有后者：微信卡的核对对任何带 `binding_generation` 的微信行开放（`src/repo/outbox.ts:122-145`），所以判据可以只留 `delivery_review`。
6. **展示面**。第一步的「已送达（微信未能送达，改由飞书送达）」挂在运行记录和计划面板上。系统提醒没有运行，只能在微信卡的投递记录或新的通知列表里看。
7. **触发时机不同**。第一步是「先入微信行，等对账发现受限再回退」。系统提醒若照搬，每一条在入口离线时都会先落一条 `limited`，再等下一次对账才回退，而且 `PlanResults.reconcile` 的入口名、`hasRedirectable()` 的便宜检查都要扩。

### 4.4 候选方案

#### 方案一：只在发送前核验这一层做同步回退

- **做法**。`ownerNotification` 在 `notifyChannel === 'weixin'` 时产出微信行（带固定身份、分段、一种新的关联，例如 `{ ownerNotice: true }`）。在出站层的 `beforeSend` 链上加一个「系统提醒」分支：解析不到可用微信目标（入口不在收信、缺回复上下文、绑定停用）时，不等对账，当场把该行置为 `redirected`，并建带注明的飞书回退行，然后返回一个让分发器不再发送的结果。
- **改动面**。`src/config.ts`（类型、校验、描述表）；`client.js:3613`；`runtime.ts` 的 `ownerNotification`；`src/repo/outbox.ts:49-51` 入队守卫；`src/outbox-delivery.ts:10` 的 `DeliveryHold` 需要能表达「已回退」（现在只有 `pending | limited | failed | expired`），或让 `beforeSend` 自己落库后返回 `expired` 之类的既有值；回退行的发送前校验要在 `prepareSend` 第 45-47 行之后加分支；`backup-restore.ts:126-136`、`:187-189`。
- **迁移**。不需要。回退关系放在出站行已有的 `association` JSON 里（例如回退行带 `{ ownerNotice: true, fallbackFor: <原行编号> }`）。
- **风险**。平台明确拒绝三次和凭据失效（`-14`）发生在发送之后，发送前同步回退覆盖不到，这两种要么留给对账，要么对系统提醒不回退。`DeliveryHeld` 的语义被拉宽，分发器的 `hold` 处理要小心不把「已回退」记成失败。
- **要主人裁决**。(a) 发送后的拒绝要不要也回退；(b) 回退关系放在关联 JSON 里还是给出站表加列；(c) 系统提醒要不要有效期。

#### 方案二：抽出不含计划的回退内核，计划结果与系统提醒各配一个适配器

- **做法**。把 `standIn` 里「选行、定起点段、造回退行、写变更记录、置 `redirected`」抽成只接收一组出站行和一个组键的内核；`undelivered`、`fallbackText`、`matchesStandIn` 已经是纯函数，直接用。计划侧适配器继续提供通知编号、有效期、本人动作两类判据；系统提醒侧适配器提供组键、时限、只有 `delivery_review` 的本人动作判据。`REDIRECTABLE` 与 `waiting()` 拆成两条查询。
- **改动面**。最大。`src/repo/plan-result.ts` 重构；新增系统提醒的投递记录（见下）；`prepareSend` 加分支；备份校验加一组关系检查；展示面另做。
- **迁移**。需要（迁移 37）。要么给系统提醒建一张与 `task_plan_delivery` 同级的投递记录表，要么给出站表加 `expires_at` 一类的列。
- **风险**。第一步刚合并，重构它的仓库层会碰到 `tests/unit/plan-fallback.test.mjs` 的 16 个用例和 `tests/e2e/weixin-plan-delivery.e2e.mjs` 的 16 个用例。两条查询、两个适配器长期并存，规则容易走样。
- **好处**。发送后的拒绝也能按同一条对账路径回退；系统提醒有有效期，受限行会自己过期，不再挡换绑。
- **要主人裁决**。(a) 是否值得为系统提醒建投递记录表；(b) 系统提醒的有效期定多长；(c) 是否接受第一步代码被重构。

#### 方案三：入队时就决定（先探后投）

- **做法**。`ownerNotification` 在 `notifyChannel === 'weixin'` 时先探一次：入口在收信且有回复上下文才产出微信行，否则直接产出带注明的飞书行，不建微信行。
- **改动面**。最小：`runtime.ts` 的 `ownerNotification`、入队守卫（如果仍然可能产出微信行）、备份校验。不需要迁移。
- **风险**。探针与实际发送之间入口可能变化，所以发送前那一层的兜底（方案一）仍然要有。平台拒绝覆盖不到。没有微信原行，就不满足术语表对「回退行」的定义（「它的投递记录指向被顶替的那条微信行」，`GLOSSARY.md:133-134`），也不满足规格「原微信投递保留原接收人与绑定代次，记为已回退」（`docs/planning/24PA-微信ClawBot接入-SPEC.md:93`）。微信行分段、飞书行不分段，两种产出的形状不同。
- **要主人裁决**。(a) 没有发出过微信的提醒算不算「回退投递」，要不要留一条微信留痕行；(b) 注明文案对这种情形是否仍然写「微信未能送达」。

#### 我的比较（【推断】）

- 方案三不能单独成立：它和现行术语与规格对不上，而且兜不住入队后入口变化。
- 方案一是方案三的严格改进：保留微信原行，发送前当场回退，不留 `limited` 等对账。
- 方案二最完整，但改动面和回归面最大。
- 较稳的组合是先做方案一，把内核做成不依赖计划的函数，给方案二留路；发送后的拒绝是否回退，等真实使用里看到比例再定。

---

## 5. 与微信入口自身相关的提醒

### 5.1 现有代码里有哪些

- **【代码事实】** 没有。入口坏（凭据失效、需要重新登录、出错、未绑定、已停止）时，状态只出现在电脑端微信卡（`src/weixin-access.ts:66-72` 的 `snapshot()`，`:73-77` 的 `loginState()`），没有推送给主人的提醒。`HEALTH_SCOPES`（`src/connection-health.ts:12`）里没有微信，所以也没有类似企微的巡检告警。
- **【代码事实】** 研究文档点名的「旧会话已选择其他预设、已建立新会话」（`docs/research/2026-11-29-微信主通知渠道-回退规则研究.md:189`）在代码里是 `runtime.ts:1824`、`:1849-1853`，现在走 `notifyOwner`，也就是跟着 `notifyChannel`。它讲的是飞书或本地会话，与微信入口本身无关。

### 5.2 可借用的判断

- **【代码事实】** 入口是否在收信：`WeixinAccess.phase === 'polling'`，`notificationTarget()` 的第 60 行就是这条判断。`phase` 是私有字段，外部要通过 `snapshot()` 读。
- **【代码事实】** 是否有回复上下文：`notificationTarget()` 第 62 行，文案与第 60 行不同，可以据抛错文案区分两种原因。更干净的做法是给 `WeixinAccess` 加一个返回结构化原因的方法。**【推断】**
- **【代码事实】** 发送前的绑定核验：`beforeSend`（`src/weixin-access.ts:224-234`）。
- **【代码事实】** 按去重键前缀分流已有先例：`notifyOwner` 用 `reminder:`、`remindsrc:` 前缀决定入队路径（`runtime.ts:2100`）。要用前缀标记「不跟随入口走」的提醒，可以沿用这个办法。**【推断】**
- **【代码事实】** 硬编码飞书的先例：`reconcile:` 行（`runtime.ts:1423-1427`）、`reply:` 行（`:2636-2639`）、审核卡（`src/handwriting-pipeline.ts:694-699`）都不经 `ownerNotification`。
- **【代码事实】** 企微巡检的留痕方式可以照搬：按天去重、免打扰、记录 `notificationChannel` 与投递状态（`src/connection-health.ts:120-129`）。

### 5.3 如果以后要加「微信入口需要处理」的提醒

- **【推断】** 它不能走微信。要么一律硬编码飞书（像 `reconcile:` 那样直接入队），要么给 `ownerNotification` 加一个「不跟随入口」的选项。
- 需要主人裁决：哪些提醒算「与微信入口自身相关」。按现有代码，这一类目前是空集；会话重建提醒要不要归进来，取决于它触发时微信入口通常处于什么状态（工作区激活时入口刚 `start()`，多半还在 `connecting`）。**【推断】**

---

## 6. 兼容与验收面

### 6.1 配置校验

- 要改：`src/config.ts:55`（类型）、`:260-262`（校验）、`:352`（归一化）、`:432`（描述表）。
- 既有单测：`tests/unit/config.test.mjs:18`「渠道字段（F16）：缺省视作 feishu，非法值拒绝」。它断言 `dingtalk` 和 `5` 被拒、`wecom` 通过。加微信后非法值仍然要被拒，另补微信通过的用例。

### 6.2 面板表单

- 要改：`client.js:3613`（下拉与说明）。
- 要看：`client.js:3082`（渠道摘要把非企微一律显示为飞书）、`:780`（是否启用企微）、`:1891`（新建定时任务时的默认投递渠道取 `notifyChannel`）、`:4068`（渠道徽标）。
- **【推断】** `client.js:1891` 值得单独裁决：默认通知改成微信后，新建的定时任务会把微信设为默认投递目标。这与「微信作为主通知渠道」一致，但 F55 的开放理由是「为选定计划明确设置」，两者语气不同。
- `client.js:1079` 的巡检说明写着「通知失败留在原渠道，不改投」，是企微巡检的文案，第二步不改它。

### 6.3 AGENTS.md 配置示例

- **【代码事实】** 工作区 `AGENTS.md` 模板里没有 `notifyChannel`（缺省即飞书）。提到它的只有 `packages/24pa/README.md:143`、`README.zh.md:141`（`feishu|wecom`）和 `packages/24pa/wecom-setup.md:39`、`:50`。仓库根 `AGENTS.md` 没有配置示例。
- 要改：两份 README 的一句说明；`packages/24pa/weixin-setup.md` 现在不提通知渠道，是否补一段由实施决定。

### 6.4 初始化指南

- **【代码事实】** `docs/24PA-初始化指南.md` 只在 `:344` 提到通知渠道：「通知渠道为企微（`notifyChannel=wecom`）时暂不支持语音，自动降级文本。」
- 要改：这一句旁边补微信；「升级与健康检查」一节是否要加一条取决于是否需要迁移。

### 6.5 备份与迁移

- 方案一、方案三：不需要迁移。要改 `src/backup-restore.ts:142-157`（放行新关联）和 `:187-189`（已回退的系统提醒行到别处找回退行）。
- 方案二：需要迁移 37，并补一组正反用例。
- 既有单测：`tests/unit/backup-recovery.test.mjs:44`「微信结果回退到飞书的记录完整才通过恢复校验；回退指向不对、起点段号不对或原行已回退却没有回退行时拒绝」、`:91`「微信计划关联损坏即使文件哈希正确也拒绝恢复，不把其他运行或格式当作原通知」。两条都不应受影响。

### 6.6 编译面与语义面

- **【代码事实】** `sourceConnectionHash(platform: 'feishu' | 'wecom')`（`runtime.ts:423`）被 `this.sourceConnectionHash(this.config.notifyChannel)`（`:827`）调用，类型要扩。
- **【代码事实】** `runtime.ts:825-828`：
  ```ts
  legacyDelivery: { channel: this.config.mode === 'demo' ? 'local' : this.config.notifyChannel,
    target: this.config.mode === 'demo' ? this.accessSessionId : this.config.notifyChannel === 'feishu' ? this.config.ownerOpenId : null,
    configurationKey: … },
  deliveryChannel: this.config.notifyChannel === 'wecom' ? 'wecom' as const : this.config.ownerOpenId ? 'feishu' as const : 'none' as const } : null;
  ```
  **【推断】** `notifyChannel` 为微信时，`legacyDelivery` 会得到 `channel: 'weixin'` 而 `target: null`；`deliveryChannel` 会落到 `'feishu'`（只要配了飞书主人）。旧式晨报路径（未升级到通用定时任务的计划）的投递会不对，必须明确这条路径怎么处理。`legacyDelivery` 的消费方在 `src/task-plan-service.ts:157-159`、`:174-177` 和 `src/plan-conversation.ts:107-111`。
- **【代码事实】** 语音：`runtime.ts:4369` 只拒绝企微；`ttsTestSend` 硬编码飞书（`:4374`）；`src/digest-service.ts:536` 的语音降级只认企微。
- **【代码事实】** 提示词：`src/prompts.ts:70`「其他主动消息按 notifyChannel 选择飞书或企微机器人单向推送；企微不做收信。」
- **【代码事实】** `runtime.ts:618` 的 `planConversationAuthority` 指纹含 `notifyChannel`，改它会改变计划管理的授权指纹。**【推断】** 这与 `tests/e2e/weixin-plan-delivery.e2e.mjs:278`「运行中更改默认通知及换绑微信，原计划与在途结果保留原目标」所测的行为一致，属预期。

### 6.7 会受影响的既有单测

| 文件 | 用例标题 | 行 | 影响方式（【推断】） |
|---|---|---|---|
| `tests/unit/config.test.mjs` | 渠道字段（F16）：缺省视作 feishu，非法值拒绝 | 18 | 加微信用例 |
| `tests/unit/digest-reliability.test.mjs` | 没有 TTS 或企微渠道的语音计划降级为全文文本 | 263 | 微信也要降级，要补变体 |
| `tests/unit/digest-reliability.test.mjs` | 主人目标解析失败不宣称完成，重试可交付 | 141 | 目标解析多一种来源 |
| `tests/unit/digest-service.test.mjs` | digestControl：voice on/off 落 plan 行 | 103 | 可能不受影响，要回归 |
| `tests/unit/runtime-identity.test.mjs` | 健康检查前冻结的企微投递在首次检查、重复检查及重启后均保持有效 | 20 | 回归 |
| `tests/unit/channel-reliability.test.mjs` | 企微推送在 CLI 被拒、进程没有启动时按明确未发处理：说出原因、留待重试，不记成结果未知 | 514 | 回归 |
| `tests/unit/prompts.test.mjs` | 渠道语义锚点（F16）：按域选择、企微不做收信、过期续期 | 60 | 提示词改了要跟着改 |
| `tests/unit/connection-health.test.mjs` | 只读企微检查保留独立的平台推送回执 | 66 | 回归 |
| `tests/unit/client.test.mjs`、`tests/unit/client-i18n.test.mjs` | 未读标题；两文件含回退文案 | — | 面板文案改动要回归 |
| `tests/unit/weixin-send-guards.test.mjs` | 入口还在连接、收信尚未恢复时到了投递时点：已授权的微信结果不发送，账本记为投递受限（#315） | 107 | 第一步行为，不应变 |
| `tests/unit/weixin-send-guards.test.mjs` | 微信作为计划的通知目标已经开放：入口在收信且有回复上下文时核验通过，快照不再带能力开关（#281） | 131 | 不应变 |

### 6.8 会受影响的端到端

| 文件 | 用例标题 | 行 | 影响方式（【推断】） |
|---|---|---|---|
| `tests/e2e/weixin-plan-delivery.e2e.mjs` | WX-17 运行中更改默认通知及换绑微信，原计划与在途结果保留原目标，发不出去时经飞书回退 | 278 | 最直接相关：它改的就是默认通知。不应变 |
| 同上 | WX-18/19 停用微信不阻断已授权业务，结果经飞书回退送达，原目标不变、不再占未结投递，也不重跑 | 183 | 不应变 |
| 同上 | WX-18/19 回复上下文缺失时业务照常完成，结果经飞书回退送达并注明；上下文恢复后也不重发 | 414 | 不应变 |
| 同上 | WX-18 免打扰权威暂不可读时保留未发送结果，不把读取失败当作允许推送 | 379 | 不应变 |
| `tests/e2e/f16.e2e.mjs`、`f33.e2e.mjs`、`f52.e2e.mjs`、`manticore-health.e2e.mjs` | 含 `notifyChannel`／`notifyOwner`，未读标题 | — | 要回归 |

### 6.9 第一步的回退测试（回归面）

- `tests/unit/plan-fallback.test.mjs:80-287`，16 个用例，从「微信受限后飞书顶上：原行已回退、回退行带注明并送达，微信不再发送」到「多段结果在没有飞书主人时每段各记一条受阻原因；配好主人后本人选择即整份回退」。
- `tests/unit/plan-results.test.mjs`、`tests/unit/run-history.test.mjs:252`、`:324`、`tests/unit/backup-recovery.test.mjs:44`、`:91`。
- `tests/e2e/weixin-plan-delivery.e2e.mjs` 全部 16 个用例。

---

## 7. 未决问题与需要主人裁决的点

1. **系统提醒的范围**。第 1.2 节的 1、2、3 是明确的系统提醒。手写笔记流程里的 `noteimpact`、`notechange`、`reviewsync` 算不算？`/24pa` 状态回复与 `route-*` 回复是对飞书来信的回应，我按「不跟随」处理，请确认。
2. **哪些提醒不跟随微信入口走**。现有代码里没有微信入口自身的提醒。会话重建提醒发生在工作区激活时，那时微信入口多半还没在收信，按「跟随」处理它几乎必然回退。是把它列为「始终走飞书」，还是让它照常回退？
3. **要不要新增「微信入口需要处理」的提醒**。现在入口坏了主人只会看到电脑端。如果要加，它必须走飞书，并且要先决定走硬编码还是走带选项的 `ownerNotification`。
4. **回退方案**。方案一（发送前同步回退，不迁移）、方案二（抽内核并给系统提醒建投递记录，迁移 37）、方案三（入队时先探后投，不迁移）。我的建议是先做方案一，内核做成不依赖计划的函数。
5. **发送后的拒绝是否回退**。平台明确拒绝三次和凭据失效发生在发送之后，方案一覆盖不到。
6. **系统提醒的有效期**。没有有效期时受限行不会自动过期，会挡换绑。是定一个时长，还是让系统提醒一受限就回退（回退后是终态，不再挡）？
7. **回退关系存在哪里**。出站行已有的关联 JSON，还是给出站表加列（要迁移）。
8. **没有发出过微信的提醒算不算回退投递**。方案三会造出这种情形，与术语表「回退行」的定义对不上。
9. **新建定时任务的默认投递目标**（`client.js:1891`）。默认通知改成微信后，是否让新计划默认选微信。
10. **旧式晨报路径**（`runtime.ts:825-828`）。`notifyChannel` 为微信时它得到的渠道与目标都不对，要明确这条路径怎么处理。
11. **注明文案**。第一步是「微信未能送达，改由飞书送达」。系统提醒的语境下是否沿用。
12. **免打扰**。系统提醒现在由各调用方自己施加。走微信时是在统一入口加一道，还是维持各自施加（`plan-results.ts:73` 对微信计划行是读不出就拒绝发送）。
13. **规格同步**。规格「投递和回执」开头一句「不把全局 `notifyOwner` 默认出口改成微信」（`docs/planning/24PA-微信ClawBot接入-SPEC.md:87`）要改写；「不在本次实施范围」里的「自动接管旧通知」（`:165`）也要改写；ADR-0001 要加修订；术语表「回退投递」的定义目前只说计划结果（`GLOSSARY.md:129-131`），要扩。

---

## 8. 未核对项

- 没有运行任何测试，上面列的用例标题来自源码里的 `it(...)`，没有核实断言细节。
- `src/waiting-followups.ts`、`src/handwriting-pipeline.ts` 只读了与通知调用有关的行，没有通读；手写流程各通知的归类是推断。
- `client.js` 只读了与通知渠道、回退文案有关的行；微信卡如何渲染投递记录、运行记录列表如何显示回退标记，没有读页面代码（后者的查询在 `src/repo/run-history.ts:55-57`、`:139-140`）。
- `pa24.outbox` 的建表语句（`src/db.ts:113` 起）没有读，出站表的完整列清单以 `src/repo/outbox.ts:11-33` 的接口为准。
- `src/repo/weixin.ts` 的 `change()` 在有未结投递时是否拒绝停用、启用、退休，没有读。
- `docs/24PA-初始化指南.md`「升级与健康检查」一节没有通读。
- `tests/e2e/f16.e2e.mjs`、`f33.e2e.mjs`、`f52.e2e.mjs`、`manticore-health.e2e.mjs` 与 `tests/unit/client.test.mjs`、`client-i18n.test.mjs` 只确认含相关关键字，没有读用例标题。

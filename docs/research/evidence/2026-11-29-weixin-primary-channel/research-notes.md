> 只读笔记，由子代理分两轮写于 2026-11-29，阅读对象是 `main` 提交 `25e76c9` 的导出，没有运行任何测试。`S/` 指 `packages/24pa/src/`，`T/` 指 `packages/24pa/tests/`。
>
> 哪些经过独立重读：A、B、C、D、E.1、E.4 以及 G.2、G.5–G.8、G.10 里引用的源码段落由另一轮逐段重读并确认。E.2 的调用点表、F 节的测试清点、G.11 的规格行号取自本笔记，没有逐一重读。
>
> 审查后的补充与更正：「仍未核实」第 11 条（现网晨报走哪条路径）已由 2026-11-29 对 8010 的一次只读快照回答，记在研究文档「实施拆分」与「验证」两节；快照原样留在同目录的 `8010-digest-plans-20261129.json`，取法与保留的字段见研究文档「验证」。第 12 条所列的 `docs/agents/product.md`、`docs/agents/domain.md`、`docs/adr/0001-workspace-session-boundaries.md` 在写研究文档时已读，ADR 的 2026-11-08 修订原句已核对。G.4 引用的规格行号原写 :90，实为 :92，已改。E.2 第 1 行的运行期调用原写 `:1854`，实为 `runtime.ts:1853`，已改。

# #315「微信发不出去时回退飞书」进入实施前的代码研究笔记

> 只读研究范围：`/tmp/pa24-origin-main`（origin/main 导出）。路径前缀 `S/` = `packages/24pa/src/`，`T/` = `packages/24pa/tests/`。行号均为该导出中的行号。
> 状态：已完成（2026-11-29）

## A. 计划结果投递的完整链路

### A.1 结论（数据流）

```
skill_run 进入终态 / waiting / needs_reconciliation
        │
        ▼
PlanResultRepo.reconcile()                      S/repo/plan-result.ts:40
  ├─ settlePlan(planId, tx)  逐计划、单事务       :44 / :55
  │     ├─ 写 pa24.task_plan_run_outcome（只记一次） :72
  │     ├─ 更新 digest_plan（last_success_hash / failure_count / 连续3次失败→paused）:76-90
  │     └─ notice(tx, run, kind, ...)            :66 / :80 / :91 / :92 / :93
  │           ├─ 写 pa24.task_plan_notice（id = `plan-result-<指纹>`，on conflict do nothing）:102
  │           ├─ 拼文本 text                      :108
  │           ├─ components = (result && voice && channel==='feishu') ? ['text','audio'] : ['text']  :110
  │           ├─ 微信：splitWeixinText(text) 分段；其他：audio 用 buildSpokenVariant(body)   :112
  │           ├─ 每段 enqueueOutbox(tx, {...})    → pa24.outbox   :114  （S/repo/outbox.ts:47）
  │           └─ 写 pa24.task_plan_delivery(outbox_id, notice_id, run_id, component, expires_at, override_quiet) :121
  ├─ 过期批处理：见 B                              :47-50
  └─ refresh(runId) → skill_run.delivery_status     :51-52 / :185
        │
        ▼
OutboxDelivery.drain() → deliver() → repo.claim(5)   S/outbox-delivery.ts:48 / :55 / :59
        ▼
deliverRow(repo,row)                               :70
  ├─ beforeSend(row) = PlanResults.beforeSend → prepareSend   S/plan-results.ts:28 / :31
  │     有 hold → repo.mark(hold, releaseAttempt) 并 return   S/outbox-delivery.ts:74
  ├─ adapter = adapters[row.channel]；不支持 kind → failed；不可用 → pending(60s)   :75-83
  ├─ adapter.send(row)  —— 微信：WeixinAccess.send；飞书：runtime 内联适配器 S/runtime.ts:306-323    :85
  │     catch: DeliveryHeld → mark(hold)；outcome!=='failed' → unknown；
  │            微信 needsLogin → limited；attempts>=3 → failed；否则 pending(2s*attempts)   :89-92
  ├─ repo.mark(status:'sending', messageId, acceptance)     :98
  ├─ deps.sent(row, messageId)                              :103
  ├─ 飞书：route(dedup_key, messageId)；微信：routes.recordRemote(...)   :107-110
  └─ repo.mark(status:'sent', messageId, acceptance)        :111
        │
        ▼
deps.updated(row) = PlanResults.updated → refresh(runId) 重算 delivery_status   S/outbox-delivery.ts:64 / S/plan-results.ts:82
```

### A.2 落库点一览

| 表 | 写入位置 | 说明 |
|---|---|---|
| `pa24.task_plan_run_outcome` | S/repo/plan-result.ts:72 | 一次运行只记一次（on conflict do nothing） |
| `pa24.digest_plan` | S/repo/plan-result.ts:78,84,88,89 | 成功哈希、失败计数、连续失败阻断与暂停 |
| `pa24.task_plan_notice` | S/repo/plan-result.ts:102 | 通知意图，含 `destination`（JSON 原样存 `plan.authorization.delivery`） |
| `pa24.outbox` | S/repo/outbox.ts:51-57（`enqueueOutbox`） | 出站行，`status='pending'` |
| `pa24.task_plan_delivery` | S/repo/plan-result.ts:121 | 出站行 ↔ 通知 ↔ 运行 的固定关联 + 有效期 + 免打扰覆盖 |
| `pa24.outbox`（状态） | S/repo/outbox.ts:83（claim）、:99-110（mark） | 状态流转的唯一写口 |
| `pa24.delivery_review` | S/repo/outbox.ts:137 | 微信面板的「已收到 / 补投 / 放弃」记录 |
| `pa24.task_plan_delivery_change` | S/repo/plan-result.ts:172 | 计划面板的「补投 / 核对」记录 |
| `pa24.skill_run.delivery_status` | S/repo/plan-result.ts:188 | 聚合状态 |

### A.3 出站行（`OutboxRow`）字段（S/repo/outbox.ts:10-32）

- `id`、`dedup_key`（唯一，`on conflict (dedup_key) do nothing`，S/repo/outbox.ts:53）
- `channel`: `'feishu' | 'local' | 'wecom' | 'weixin'`
- `target`: 字符串；微信时 = `deliveryTarget.ownerId`（S/repo/outbox.ts:48 强制相等）
- `kind`: `'text' | 'card' | 'audio'`
- `content`: 任意 JSON；计划结果为 `{ text: part }`（S/repo/plan-result.ts:115）
- `status`: `OutboxStatus`（见 B）
- `message_id`、`attempts`、`next_attempt_at`、`last_error`、`created_at`、`sent_at`
- `binding_generation`（微信：= `deliveryTarget.generation`，S/repo/outbox.ts:54）
- `delivery_target`: `WeixinIdentity | null`，即 `{accountId, ownerId, generation, sessionId}`（S/repo/plan-result.ts:117），**只在微信时有值**
- `association`: `DeliveryAssociation` = `{inboxEventId?, workItemId?, workerRunId?, planId?, skillRunId?, noticeId?}`（S/repo/outbox.ts:8）；计划结果只填后三项 `planId/skillRunId/noticeId`
- `client_id`: 微信专用、插入时生成的 `24pa-<uuid>`（S/repo/outbox.ts:56），发送请求体里原样带上（S/weixin-access.ts:258）；缺了直接 failed（S/weixin-access.ts:256）
- `acceptance`: `WeixinAcceptance | null`，微信平台接纳依据
- `segment_group`: 分段组键；计划结果 = `notice.id`（S/repo/plan-result.ts:118）
- `segment_index`: 段序号，默认 0（S/repo/outbox.ts:56）
- `revision`: 乐观版本号，每次 `mark` +1

**微信专属字段的含义**：
- `delivery_target`：固定的收件身份（账号 + 主人 + 绑定代次 + 会话）。`PlanResults.prepareSend` 要求它与 `notice.destination` 同一身份（`sameWeixinIdentity`）、`row.target === destination.ownerId`、`row.binding_generation === destination.generation`（S/plan-results.ts:45-46）。
- `association`：投递所属的业务来源。`enqueueOutbox` 对微信要求 **必须有**，且是「输入(inboxEventId) / 工作(workItemId) / 计划结果(planId+skillRunId+noticeId 三者同时)」三者之一（S/repo/outbox.ts:48-50）。
- `segment_group` / `segment_index`：同一条长消息切成的段；`claim` 保证同组内 **前序段未 `sent` 时后续段不会被领取**（S/repo/outbox.ts:87-90）。发送成功后 `recordRemote` 用 `association` 建远端路由（S/outbox-delivery.ts:108-110）。

## B. 出站行与投递记录的状态集合

### B.1 结论

**出站行 `OutboxStatus`（S/repo/outbox.ts:7）**：`'pending' | 'sending' | 'sent' | 'unknown' | 'limited' | 'failed' | 'expired'`。
**通知意图 `PlanNotice.status`（S/repo/plan-result.ts:13）**：`'not_requested' | 'suppressed' | 'queued'`。
**聚合 `PlanDeliveryStatus`（S/repo/plan-result.ts:10）**：`'not_requested' | 'suppressed' | 'pending' | 'sent' | 'partial' | 'limited' | 'failed' | 'unknown' | 'expired'`，由 `aggregate(notice, rows)`（S/repo/plan-result.ts:23-33）算出，优先级：非 queued → 通知原状态；无行 → failed；全 sent → sent；有 sent → **partial**；有 unknown → unknown；有 limited → limited；有 pending/sending → pending；全 expired → expired；否则 failed。

**注意**：`aggregate` 没有把回退算进去的余地——一条微信行 limited + 一条飞书行 sent 会被算成 `partial`（因为「有 sent」先于「有 limited」判断）。若回退行与原行同属一个 `notice_id`，聚合结果是 `partial` 而不是 `sent`。

### B.2 每个状态在哪里被设置、由什么触发

| 状态 | 设置位置 | 触发条件 |
|---|---|---|
| `pending`（初值） | S/repo/outbox.ts:53 | `enqueueOutbox` 插入时固定写 `'pending'` |
| `sending` | S/repo/outbox.ts:83 | `claim()` 领取时（同时 `attempts+1`、`revision+1`） |
| `sending` | S/outbox-delivery.ts:98 | 平台已返回回执后、写本地路由前 |
| `sent` | S/outbox-delivery.ts:111 | 路由写入完成（或无需路由）后 |
| `pending`（暂缓） | S/outbox-delivery.ts:74 | `beforeSend` 返回 hold（`{status:'pending',...}`）且 `releaseAttempt` → 不计尝试次数 |
| `pending`（传输未连） | S/outbox-delivery.ts:81 | `adapter.available()` 为 false，60 秒后重试 |
| `pending`（重试） | S/outbox-delivery.ts:92 | 发送抛错、`outcome==='failed'`、非微信受限、`attempts<3`，`2s*attempts` 后重试 |
| `pending`（回执已存、路由待补） | S/outbox-delivery.ts:114 | `message_id` 已存但 `route`/`recordRemote` 失败 |
| `pending`（核验未完成） | S/outbox-delivery.ts:15,23 | `beforeSend` 抛异常（非业务 hold），60 秒后重试 |
| `pending`（免打扰） | S/plan-results.ts:57,74,79 | 非微信、或 `override_quiet=false` 的微信行处于免打扰；`retryInMs` = min(免打扰结束, 有效期) |
| `pending`（微信绑定停用/改变） | S/weixin-access.ts:237-240 | `quiescing`、工作区变了、绑定非 active、被停用、账号/主人/会话与 `delivery_target` 不符 → 60 秒后重试，无次数上限。**只对不带计划关联的微信行生效**（计划结果行会先在 `PlanResults.prepareSend` 判 `limited`，见 B.4 更正） |
| `pending`（微信入口正在停止） | S/weixin-access.ts:264 | `sendEpoch` 变化（`pause()` 被调用）→ DeliveryHeld |
| `pending`（重启恢复） | S/repo/outbox.ts:78 | 重启时 `sending`/`unknown` 且已有 `message_id` 或 `acceptance` → 回到 pending 只补路由 |
| `pending`（本人补投） | S/repo/plan-result.ts:176-178；S/repo/outbox.ts:139-142 | 计划面板 `repair(op:'retry')` 或核对为 sent；微信面板 `review(action:'retry'/'received')` |
| `failed` | S/outbox-delivery.ts:77 | 渠道不支持该 kind |
| `failed` | S/outbox-delivery.ts:92 | `outcome==='failed'` 且 `attempts>=3` |
| `failed` | S/plan-results.ts:34,41,49,59,66 | 关联缺失/不符、非微信的 `verifyDelivery` 失败、准备期间关联变化 |
| `failed` | S/weixin-access.ts:235,252,256 | 缺原身份；**缺回复上下文**；缺 `client_id` |
| `failed` | S/repo/plan-result.ts:176 | 核对结论为 `not_sent` |
| `unknown` | S/outbox-delivery.ts:87,90,92 | 平台未返回回执；本地回执保存失败；发送抛错且 `outcome!=='failed'`（默认） |
| `unknown` | S/repo/outbox.ts:77 | 重启时仍在 `sending` 且无任何回执 |
| `limited`（投递受限） | S/plan-results.ts:59 | **微信行**的 `verifyDelivery` 抛错（见 B.4） |
| `limited` | S/outbox-delivery.ts:91-92 | **微信行**发送抛错且 `error.outcome==='failed'` 且 `error.needsLogin===true` |
| `expired` | S/plan-results.ts:51,68 | 通知已过时（`attention` 类且运行已不再 waiting/needs_reconciliation，或已被更新的 attention 通知取代） |
| `expired` | S/plan-results.ts:52,73 | `task_plan_delivery.expires_at <= now`（准备时 / 准备完成时） |
| `expired` | S/repo/plan-result.ts:47-50 | **批量过期**：见 B.3 |
| `expired` | S/repo/outbox.ts:139-142 | 微信面板「放弃」（仅 pending/failed/limited 可放弃） |
| `expired` | S/repo/reminder.ts:163 | 旧提醒引擎停用规则时，相关 pending/failed 行 |

### B.3 「投递有效期」

- 定义：`TaskPlanConfiguration.deliveryTtlMs`（S/task-plan.ts:21）；默认值 **3,600,000 ms = 1 小时**（S/task-plan.ts:117；旧计划迁移同样写 3600000，S/task-plan-migration.ts:38）。
- 起算点：`run.triggered_at ?? run.created_at` + `deliveryTtlMs`，**只对 `kind === 'result'` 生效**；failure / attention / stopped / blocked 类通知 `expires_at = null`（永不过期）（S/repo/plan-result.ts:120）。
- 落库：`pa24.task_plan_delivery.expires_at`（S/repo/plan-result.ts:121）。
- 到期后：
  1. 发送前检查：`prepareSend` 直接返回 `{status:'expired'}`（S/plan-results.ts:52）；准备完成后再次检查（S/plan-results.ts:73）。
  2. **批量置过期**（S/repo/plan-result.ts:47-50），在每次 `reconcile()` 里执行：
     ```sql
     update pa24.outbox set status='expired', revision=revision+1,
       last_error='普通结果超过本次触发的投递有效期，结果仍保留。', next_attempt_at=null
     where status in ('pending','limited','failed') and message_id is null and acceptance is null
       and id in (select outbox_id from pa24.task_plan_delivery where expires_at <= $1)
     ```
     条件：状态是 pending / limited / failed 三者之一、**没有任何平台回执**、且关联的 delivery 已到期。`sending`、`unknown`、`sent` 不动（注释：不抹掉已派发的 unknown 或已记录的回执，S/repo/plan-result.ts:45-46）。
  3. 之后 `refresh` 重算受影响运行的 `delivery_status`（S/repo/plan-result.ts:51-52）——只刷 `pending/partial/limited/failed` 四种。
- `reconcile()` 的触发（第二轮已核实，更正此前「未找到定时调用」的说法）：`kickDispatcher()`（S/runtime.ts:2269-2288）在 `executions.afterTransition` 里依次调用 `planResults.reconcile()`（:2282）。`kickDispatcher()` 有四个入口：定时器 `dispatchTimer = setInterval(() => void this.kickDispatcher(), dispatchTickMs)`（S/runtime.ts:1246；`dispatchTickMs` 默认 400 ms、最小 50，S/index.ts:23）；飞书入站事件之后（S/runtime.ts:2265）；微信 `received` 回调（S/runtime.ts:732）；微信设置 `apply` 之后（S/runtime.ts:2338）。`pollingRuns` 保证同一时刻只有一轮在跑（:2271-2287），关闭或切换导致过渡被拒时本轮不执行（:2275、:2287）。所以批量过期接近实时。出站抽运另由 `outboxTimer` 每 `outboxTickMs`（默认 1000 ms，S/index.ts:24）调用 `kickOutbox()` → `outboxDelivery.drain()`（S/runtime.ts:1247、:4640-4653）。

### B.4 微信「投递受限」(limited) 的产生情形（穷举）

只有两处会写 `limited`：

1. **S/plan-results.ts:59**：`access.verifyDelivery(notice.destination)` 抛错，且 `notice.destination.channel === 'weixin'`。`verifyDelivery`（S/task-plan-access.ts:86-91）重新解析当前渠道的主人身份，与保存的 `delivery` 做指纹比对，不等就抛「原投递身份、主人或接入已改变；请核对原目标，不能改投新默认。」。`owner(channel)` 的接线（第二轮已核实）：S/runtime.ts:435-441 构造 `TaskPlanAccess` 时传入 `owner: async channel => { … }`——非 `feishu` 模式抛「体验模式不能把飞书、企微或微信的主人设为投递身份。」，`channel === 'weixin'` 时返回 `this.weixin.notificationTarget()`；同处传入 `admit`，微信时调 `assertNotificationAdmitted()`，由 `admitDelivery` 在保存计划草稿时触发（S/task-plan-access.ts:40-41；S/task-plan-service.ts:202）。微信目标由 `WeixinAccess.notificationTarget()` 解析，它会因以下原因抛错：开关未放行、无 active 绑定、绑定被停用、会话未就绪、正在静默、工作区变了、phase 非 polling、**缺回复上下文**（S/weixin-access.ts:60,68,70）。
2. **S/outbox-delivery.ts:91-92**：`WeixinAccess.send` 的网络请求抛出 `WeixinProtocolError` 且 `needsLogin === true`（S/weixin-access.ts:269 判断同一条件），同时 `error.outcome === 'failed'`。此时 `send` 还会 `pause()` 并把 phase 置为 `needs_login`（S/weixin-access.ts:270）。

**更正（第二轮对照端到端用例后修正）**：对**计划结果行**，绑定停用、换绑、入口正在连接或宿主正在停止，落库都是 `limited`，不是 `pending`。`runtime` 的发送前链是 `planResults.beforeSend(row) ?? weixin.beforeSend(row)`（S/runtime.ts:275），`PlanResults.prepareSend` 先执行，其 `verifyDelivery` 经 `owner('weixin')` 调到 `WeixinAccess.notificationTarget()`，在上述情形抛错（S/runtime.ts:436-438；S/weixin-access.ts:66-70），于是在 S/plan-results.ts:59 写成 `limited` 且不计尝试次数。依据：T/e2e/weixin-plan-delivery.e2e.mjs:105-125（停用 → `['limited','pending','pending']`）、:162-197（停用 → `delivery_status === 'limited'`）、:249-283（换绑 → `limited`）、:397-401（缺上下文 → `limited, attempts: 0`）；docs/research/2026-11-09-weixin-f55-implementation.md:117 也写明「入口正在连接或宿主正在停止时计划结果记为『投递受限』且不自动重试」。

计划结果行落到 `limited` 的完整情形（除最后一条外都经 S/plan-results.ts:59）：
- 开关未放行（S/weixin-access.ts:60，由 :66 调用）；
- 没有 active 绑定、绑定被停用、`session_ready` 为假（S/weixin-access.ts:68）；
- 入口正在静默、工作区已变、`phase` 不是 `polling`（connecting、needs_login、error、stopped、unbound 都算）（S/weixin-access.ts:68）；
- 缺回复上下文（S/weixin-access.ts:70）；
- 宿主不是 `feishu` 模式（S/runtime.ts:437）；
- 换绑：保存的微信目标与当前绑定指纹不同（S/task-plan-access.ts:89）；
- 平台返回 `-14`（凭据失效，S/weixin-protocol.ts:52）→ 由 S/outbox-delivery.ts:91-92 写 `limited`，同时入口转入 `needs_login`（S/weixin-access.ts:269-271）。

`WeixinAccess.beforeSend` 的 `pending`「原微信绑定已停止或改变，保留原投递目标。」（S/weixin-access.ts:237-240）与 `send` 末尾的「微信入口正在停止，保留原投递。」（:264）主要作用于**不带计划关联的微信行**（例如对微信输入的直接回复 `weixin-help:`，S/runtime.ts:2302），因为只有那类行 `PlanResults.prepareSend` 才返回 null、轮到第二段守卫。缺回复上下文在 `WeixinAccess.send` 里虽写成 `failed`（S/weixin-access.ts:252），计划结果行会先在 S/plan-results.ts:59 落成 `limited`（T/e2e/weixin-plan-delivery.e2e.mjs:400-401 断言 `attempts: 0`、`last_error` 含「上下文」）。

## C. 「不静默改投」在代码里的体现

### C.1 结论

现行代码里没有任何「换渠道重发」的逻辑；「不改投」是由 **三层守卫** 实现的，每层在微信行上都会把"把这条记录发到别处"的企图拦下来：

**第一层：入队时**（决定一行能不能存在）
- S/repo/outbox.ts:48-50：`enqueueOutbox` 对 `channel === 'weixin'` 强制要求 `deliveryTarget` 存在、`target === deliveryTarget.ownerId`、`association` 存在且属于三类之一（`inboxEventId` / `workItemId` / `planId+skillRunId+noticeId` 三者齐全），否则抛「微信投递缺少固定身份或显式输入/工作/计划结果关联。」。
- S/weixin-access.ts:226-227：`WeixinAccess.enqueue` 要求目标代次属于当前工作区且身份与绑定一致，否则抛「微信结果目标不属于原绑定。」。
- S/weixin-access.ts:58-61：`assertNotificationAdmitted()`——注释原话 "The one refusal behind every path that would name WeChat as a plan's target: saving a plan, enabling it, sending to it."；`notificationTarget()` 第一行就调它（:66）。

**第二层：发送前**（决定一行能不能按原样发出）
- S/plan-results.ts:32-34：带计划关联的行必须有 `task_plan_delivery` 记录，否则 `failed`「缺少原计划的固定投递关联，未发送。」。
- S/plan-results.ts:36-41：**`notice.destination.channel !== row.channel || notice.destination.target !== row.target`** → `failed`「投递与原计划、运行、通知或格式的关联不符，未发送。」。**这一条就是会直接拦住"把微信通知下的行改成飞书发"的守卫。** 同时还要求 `delivery.component === row.kind`、`plan.configuration.delivery.channel === notice.destination.channel`、`destination` 与 `plan.authorization.delivery` 指纹相同。
- S/plan-results.ts:44-50：微信行额外要求 `delivery_target` 与 `notice.destination` 同身份、`row.target === ownerId`、`binding_generation === generation`、`association` 三元组 = 计划/运行/通知、**不带** `inboxEventId/workItemId/workerRunId`、`segment_group === notice.id`。
- S/plan-results.ts:58-59 + S/task-plan-access.ts:86-91：`verifyDelivery` 重新解析当前渠道身份并与保存的目标做指纹比对，不等即抛 **「原投递身份、主人或接入已改变；请核对原目标，不能改投新默认。」**——这是规格用语在代码里的直接落点；微信行 → `limited`，其他渠道 → `failed`。
- S/weixin-access.ts:235：缺 `delivery_target` 或 `binding_generation` 不符 → `failed`「微信投递缺少原身份。」。
- S/weixin-access.ts:237-240：绑定停用 / 非 active / 换了账号主人会话 → `pending`「原微信绑定已停止或改变，保留原投递目标。」。
- S/weixin-access.ts:252：缺回复上下文 → `failed`「原微信会话缺少可用回复上下文；结果已保存，请先在微信发来文字再核对补投。」。

**第三层：事后处置**（决定失败后能做什么）
- S/repo/plan-result.ts:167：计划面板只允许对 `failed`/`limited` 且**无任何回执**的行补投；`unknown` 须先核对。:174-175 注释 "Retrying remains a separate explicit action, **with the original recipient and deadline**."
- S/repo/outbox.ts:126,133-136：微信面板 `review` 只作用于原代次的微信行；`received` 只对 `unknown`；`retry` 只对 `unknown/failed/limited`；`abandon` 只对 `pending/failed/limited`；已有 `acceptance` 或 `message_id` 的行不能重发或放弃。
- S/outbox-delivery.ts:26-27：类注释 "A recorded message id is never sent again"；`deliverRow` 开头 `if (!messageId && !acceptance)`（:72）保证有回执的行只补路由不再调用适配器。
- S/task-plan-access.ts:71-77：`verifyForRun` 对微信目标**不**在运行前核验投递身份（注释：WeChat being offline keeps the authorized target and lets the business run, WX-19）。
- S/runtime.ts:841-845：微信入口的计划操作要求 `remoteIdentity` 与当前 active 绑定同身份。
- S/runtime.ts:2303：微信里 `/24pa` 的帮助文案仍写「周期结果的微信通知尚未开放。」。

### C.2 如果要回退到飞书：会触发哪些守卫

假设把同一条结果改由飞书发，按不同做法列出现在会被拦的地方：

**做法甲：修改原出站行（把 channel 改成 feishu 再发）——不可行，至少撞 5 处**
1. S/plan-results.ts:39 `notice.destination.channel !== row.channel` → `failed`。
2. S/plan-results.ts:45 `weixinTarget && (!row.delivery_target || !sameWeixinIdentity(...))` → `failed`。
3. 没有任何代码路径会 `update pa24.outbox set channel=...`；`mark()`（S/repo/outbox.ts:98-111）只改状态类字段；`deliveryFingerprint`（S/repo/plan-result.ts:22）不含 channel/target，面板指纹察觉不到渠道被改。
4. 微信面板按 `binding_generation` 列行（S/repo/outbox.ts:118-120）、按代次校验（:126），改后归属混乱。
5. 备份恢复 S/backup-restore.ts:161-169 只校验 `channel === 'weixin'` 的行，改后的行会脱离这组校验，但 `remote_message_route`、`delivery_review` 仍指向它。

**做法乙：新增一条飞书出站行作为回退（推荐方向），并把它挂到同一 `notice` 下**
会遇到的守卫与需要的记录：
1. **必须同时新增 `pa24.task_plan_delivery` 行**（`outbox_id` = 新行, `notice_id`, `run_id`, `component='text'`, `expires_at` 继承原有效期, `override_quiet` 继承），否则 S/plan-results.ts:32-34 因 `dedup_key` 以 `plan-result-` 开头或带 `association.planId` 而判 `failed`。
2. **S/plan-results.ts:39 的渠道相等检查会拒绝它**（notice.destination.channel = weixin ≠ feishu）。这是必须改的一处：要么让 `prepareSend` 识别"这是某条微信行的回退"并改用另一组校验（原微信行确实处于可回退状态、回退行 target = 当前飞书主人、内容与原段一致、有效期未过），要么让回退行**不进入** `PlanResults.prepareSend`。
3. 若选择"不进入"（回退行 `dedup_key` 不以 `plan-result-` 开头、不带 `association.planId/skillRunId/noticeId`、不建 `task_plan_delivery`），则 S/plan-results.ts:33 返回 null，行直接走普通飞书路径——**代价是**：没有有效期、没有免打扰、`PlanResults.updated` 不会刷新 `delivery_status`（S/plan-results.ts:82-85）、`aggregate` 看不到它、电脑端计划面板的投递列表里不显示它。要满足「电脑端能看到原目标是微信、实际由飞书送达」就得另做展示。
4. **备份恢复校验**（S/backup-restore.ts:103-107,126-136,161-169）：
   - `relation('task_plan_delivery','outbox_id','outbox')`、`relation('task_plan_delivery','notice_id','task_plan_notice')`、`relation('task_plan_delivery','run_id','skill_run')` 对所有 `task_plan_delivery` 行生效 → 回退行引用的 notice / run 必须真实存在（同库内天然满足）。
   - `relation('outbox','binding_generation','weixin_binding','generation')` 对**所有**出站行生效 → 回退行若携带 `binding_generation`，必须指向备份里存在的绑定代次。
   - :161-169 的 `checkWechatTarget` / `checkWechatAssociation` / 「微信计划投递关联缺失」只对 `channel === 'weixin'` 的行执行；飞书回退行**不受**这些检查，因此飞书行上带 `association.planId/skillRunId/noticeId` 不会被备份拒绝（也不会被校验）。
   - :149 对微信行要求 `notice.destination?.channel === 'weixin'`——只要原微信行保留不动，这条不受影响。
   - 备份对账摘要（:235）只列出非 `sent/cancelled/expired` 的出站行字段 `id, dedup_key, channel, target, kind, status, message_id`，不含 `delivery_target/association`——回退行若处于 pending 会出现在对账清单里，但看不出它是回退。
5. **分段顺序守卫**：S/repo/outbox.ts:87-90 `claim` 要求同 `segment_group` 内所有更小 `segment_index` 的行都 `sent`。回退行**不能复用**原 `segment_group`（= notice.id），否则回退第 2 段会被受限的微信第 1 段卡住。需要独立的 `segment_group`（例如 `${notice.id}:feishu`）。
6. **去重键**：`dedup_key` 全局唯一（S/db.ts:116）。回退行键需区别于原 `${notice.id}:text:segment:${i}`。

### C.3 回退记录应当是新出站行还是原行的二次投递——代码事实给出的倾向

- 原行不能改渠道（C.2 甲 1-5）。
- 原行的二次投递入口 `repair(op:'retry')` 明确"原收件人、原截止时间"（S/repo/plan-result.ts:174-178），语义就是"再试一次微信"，不是换渠道。
- `inspect()`（S/repo/plan-result.ts:137-150）按 `notice_id` 聚合 `task_plan_delivery` → 回退行只要挂到同一 notice 下，就会与原微信行一起出现在该通知的 `deliveries` 列表里，电脑端自然能看到"原目标微信 + 实际飞书"两组行——**这是新行方案最大的好处**。
- 但 `aggregate`（S/plan-results.ts:23-33）会把它算成 `partial`（有 sent 即 partial，先于 limited/failed/expired 判断），需要同步调整聚合规则或在回退成功后给原微信行一个终态。

## D. 飞书文本投递与语音行

### D.1 结论

**飞书文本投递现在怎么发**
- 出站行形状（`ownerNotification`，S/runtime.ts:2122-2129）：`{ dedupKey, channel:'feishu', target: config.ownerOpenId, kind:'text', content:{ text } }`——**没有** `delivery_target`、`association`、`segment_group`、`segment_index`、`client_id`，`binding_generation` 为 null。
- 配置依赖：`config.ownerOpenId` 非空（否则 `ownerNotification` 返回 null，**静默不发**，S/runtime.ts:2122）；`config.notifyChannel === 'wecom'` 时改走企微（:2111-2121）；`config` 未就绪返回 null（:2110）。
- 适配器（S/runtime.ts:306-323）：`available: () => !!this.transport`（飞书传输已连接）；`supports: () => true`；`send`：`kind==='audio'` → `resolveTtsEngine(config.tts, secretEnv())` 现场合成 + `sendLarkAudioMessage(..., row.target, ogg, row.dedup_key, beforeSend)`；`kind==='card'` → `transport.sendCard(row.target, row.content, key)`；其余 → `transport.sendText(row.target, String(row.content?.text ?? ''), platformMessageKey(row.channel, row.kind, row.dedup_key, row.target))`。
- `platformMessageKey`（S/util.ts:8）= `'24pa-' + hash(JSON.stringify([channel, kind, businessKey, target])).slice(0,40)`，即平台侧幂等键由 `dedup_key + target` 决定；回退行换了 `dedup_key` 就会得到新的平台键，不会被平台去重掉，也不会与原微信行冲突。
- 发送后：`deps.sent` 记连接证据 `feishu.send`（S/runtime.ts:271-273）；`route()` 只对前缀 `workitem` / `noteack` / `notereview` / `reply` 建本地路由（S/outbox-delivery.ts:118-124），其他键（含 `plan-result-…`、`digest:…`）不建路由。

**晨报语音行有两处来源，分属两条路径**

| 路径 | 语音行产生位置 | 条件 | dedup_key | content |
|---|---|---|---|---|
| 通用定时任务（skill_run 结果） | S/repo/plan-result.ts:110-112,114-123 | `kind==='result' && configuration.delivery.voice && destination.channel==='feishu'` | `` `${notice.id}:audio` `` | `{ text: buildSpokenVariant(body) }` |
| 旧晨报路径（`digest_plan`，未升级为定时任务） | S/digest-service.ts:524-554 `deliverReport` | `plan.voice` 且 `notifyChannel!=='wecom'` 且 `tts.engine!=='none'` | `` `digest:${occurrenceId}:voice` `` | `{ text: buildSpokenVariant(report) }` |

- 旧路径的语音行 `channel` **硬编码 `'feishu'`**（S/digest-service.ts:543），文本行来自 `ownerNotification`（:530），两者一起交给 `digests.completeRun({..., notifications})`（:552），在 S/repo/reminder.ts:150 的事务里 `enqueueOutbox`。
- 旧路径的 `voice` 标志：创建时 `voice: args.voice === true`（S/digest-service.ts:160-161）；之后由 `digestControl({op:'voice'})` 逐计划开关（S/digest-service.ts:226-230），runtime 入口 `digestSetVoice`（S/runtime.ts:690-693）。文案「本计划改为语音版＋全文文本兜底。」（S/digest-service.ts:230）。
- 通用路径的 `voice` 标志：`TaskPlanConfiguration.delivery.voice`（S/task-plan.ts:18）；预设 `taskPlanPreset` 默认 false（:57），由 `delivery.voice === true` 决定（:115）；**保存计划时就拒绝非飞书渠道开语音**：S/task-plan.ts:109 `if (delivery.voice === true && channel !== 'feishu') throw new Error('语音版仅适用于飞书，并同时保留完整文本。')`。
- 已升级为定时任务的旧计划在 `digest-service` 里被识别为 `upgradedPlan`（S/digest-service.ts:28：`task_config` 存在），其投递不经过 `deliverReport`（:713 监督也跳过它们）。

**「每日晨报改走微信后不再发语音」在现有代码里的落点**：通用路径下微信目标本来就**不会**产生语音行（S/repo/plan-result.ts:110 要求 feishu），且 S/task-plan.ts:109 禁止微信计划开 voice；所以第一步若晨报走通用路径，"不发语音"已天然成立，只需确认计划迁移时 `voice` 被置 false 或保存校验放行。**若晨报仍走旧路径**（`deliverReport`），则 `ownerNotification` 只认企微/飞书（S/runtime.ts:2111-2130），根本发不到微信——需要新写旧路径的微信投递，而旧路径没有 skill_run / work_item 可作 `association`，会被 S/repo/outbox.ts:48-50 拒绝（见 E.3）。

**先按微信文本发、失败后改由飞书文本发，能否复用现有飞书文本路径**
- 能。飞书适配器的文本分支只依赖 `row.target` 与 `row.content.text`（S/runtime.ts:321），与计划关联无关；微信行的 `content` 也是 `{ text: part }`（S/repo/plan-result.ts:115），形状一致。
- 需要补的三件事：
  1. `target` 必须是 `config.ownerOpenId`（微信行 `target` 是微信 `ownerId`，不能直接搬）；且要处理 `ownerOpenId` 为空的情形（此时 `ownerNotification` 是静默返回 null，回退不能静默失败）。
  2. 段落：微信按 **4000 字符**切（`splitWeixinText(text)` 默认 limit，S/weixin-protocol.ts:133），飞书一侧**代码里没有任何长度检查或分段**（S/feishu.ts:77-83 直接把 `{ text }` 交给 `im.message.create`；在 `packages/24pa/src` 里没搜到飞书分段函数），现有飞书计划结果也是整段直发（S/repo/plan-result.ts:112）；平台自身的上限未核实。回退时可以按原段一一对应，也可合并。
  3. 文案：规格要求消息开头注明「微信未能送达，改由飞书送达」。微信段的首段前缀加在 `content.text` 头部即可，不影响适配器。
- 回退行进入 `PlanResults.prepareSend` 会被 S/plan-results.ts:39 拒绝（见 C.2 乙 2），这是复用路径上唯一的硬守卫。

## E. 系统提醒（第二步要用）

### E.1 结论

- `notifyOwner(dedupKey, text)`（S/runtime.ts:2101-2106）= `ownerNotification()` 解析目标 → `reminder:` / `remindsrc:` 前缀走 `reminders.enqueueLegacyNotification`，其余走 `outbox.enqueue`。
- `ownerNotification()`（S/runtime.ts:2109-2130）**只会产出企微或飞书两种行**：`notifyChannel==='wecom'` → `{channel:'wecom', target: wecomOwnerUserid}`；否则需要 `ownerOpenId` → `{channel:'feishu', target: ownerOpenId}`；没有 `ownerOpenId` 时返回 null（静默）。`notifyChannel` 类型只有 `'feishu' | 'wecom'`（S/config.ts:55，表单选项也只有这两项 :432）。
- 普通的 `notifyOwner` 通知行在出站层**没有免打扰闸门**：`PlanResults.prepareSend` 对无计划关联的行直接返回 null（S/plan-results.ts:33-34）。免打扰是在调用方施加的（见下表 `noteremind`、`health-wecom`）。

### E.2 所有 `notifyOwner` / `ownerNotification` 调用点

| # | dedupKey 前缀 / 形态 | 位置 | 触发条件 | 这条提醒是关于什么的 | 备注 |
|---|---|---|---|---|---|
| 1 | `notice:session-rebound:<sessionId>` | S/runtime.ts:1828（准备期暂存）、:1853（运行期）、:1502（工作区激活后统一发出） | 接入会话 / 本地会话所选预设冲突，不得不新建会话 | 会话被重建，旧会话历史保留 | 运行期那次在 `catch` 里 |
| 2 | `reminder:<occurrenceId>` | S/reminders.ts:374 → S/runtime.ts:1481 | 旧提醒引擎到期 | 提醒正文「提醒：…」 | **引擎已退役**：S/runtime.ts:1501 注释 "F45: keep history/control only, never start the retired engine."，构造后立即 `stop()` |
| 3 | `remindsrc:<occurrenceId>` | S/reminders.ts:367 | 旧提醒关联的任务/日程已变 | 「提醒未发送：关联的…已变更」 | 同上，退役 |
| 4 | `remindsrc:<ruleId>:<hash>` / `srccorr:<ruleId>:<hash>` | S/runtime.ts:3552、:3558（直接调 `ownerNotification`） | 来源指纹变化时有未发实例 / 已发实例 | 取消提醒 / 更正此前提醒 | 历史路径 |
| 5 | `status:<eventId>` | S/runtime.ts:2480 | 主人在飞书发 `/24pa` 或 `/帮助` | 状态自述（绑定、账本） | 回复发消息的人 |
| 6 | `route-unknown:<eventId>` | S/runtime.ts:2497 | 引用的消息没有可恢复的路由 | 请直接说明事项 | |
| 7 | `route-missing:<inboxEventId>` | S/runtime.ts:2546 | 引用的事项已不存在 | 请直接说明 | |
| 8 | `route-notstarted:<inboxEventId>` | S/runtime.ts:2551 | 事项尚无原生 Worker 会话 | 请重新委派 | |
| 9 | `route-stopped:<inboxEventId>` | S/runtime.ts:2557 | 事项已停止 | 请明确说"继续 …" | |
| 10 | `route-rejected:<inboxEventId>` | S/runtime.ts:2570 | 补充未被接纳 | 带拒绝原因 | `try` 包裹 |
| 11 | `noteremind:<reminderId>:<第n次>` | S/runtime.ts:4543 | 待审提醒：仅 `mode==='feishu' && ownerOpenId`（:4523），版本仍 `pending_review` | 手写笔记待审 | **遵守免打扰**：安静期内把 `remind_at` 推到 `silentUntil`（:4532-4535） |
| 12 | `health-wecom:<日期>` | S/connection-health.ts:125 → `deps.notify` = `ownerNotification`（S/runtime.ts:456） | 企微接入有 fault，每天最多一次 | 企微接入需处理 | **遵守免打扰**（:123-124）；自己调 `outbox().enqueue`（:128）；notice 为空时报「当前通知渠道没有可用主人目标」 |
| 13 | `digestunconfirmed:<planId>:<scheduleId>` | S/digest-service.ts:724 | 旧晨报的原生投递超过宽限仍无完成回执 → 计划暂停 | 晨报可能漏发，已暂停待核对 | 仅 `ownerOpenId` 存在时 |
| 14 | `noteack:<noteId>:p<页>:<messageId>` | S/handwriting-pipeline.ts:217 | 收到手写笔记某页 | 收页回执 | 出站后 `route()` 会建 `note` 路由（S/outbox-delivery.ts:122） |
| 15 | `noteinfo:<eventId>` | S/handwriting-pipeline.ts:225,233,251,261,275,299,330 | 收集需 feishu 模式 / 缺图片 / 批次已结束 / 笔记不存在 / 重复页 / 收集失败 | 手写笔记收集提示 | |
| 16 | `noteimpact:<noteId>:v<版本>` | S/handwriting-pipeline.ts:650 | 发布候选版本影响既有行动对象 | 告知影响，不自动改 | |
| 17 | `review:<token前12>:<inboxEventId>` | S/handwriting-pipeline.ts:724-809 | 审核按钮点击的各种结果 | 审核裁决 | |
| 18 | `reviewsync:<token前12>:<inboxEventId>` | S/handwriting-pipeline.ts:839 | 审核后的同步结果 | 笔记同步 | |
| 19 | `notechange:<latestId>` | S/handwriting-pipeline.ts:928 | 发布候选后文档被改 | 需重新审核 | |
| — | `digest:<occurrenceId>`（及 `:voice`） | S/digest-service.ts:527-550 | 旧晨报路径 | 晨报正文 | 走 `ownerNotification`，由 `digests.completeRun` 入队 |

`workitem:` / `reply:` / `notereview:` 前缀的行不经 `notifyOwner`，各自直接入队（第二轮已定位）：`reply:<inboxId>:<turn>` 在飞书接入会话每轮结束后入队，目标为来信人的 `senderOpenId`（S/runtime.ts:2638-2644）；`workitem:<id>:result:t<turn>` 在交办生命周期里入队（S/work-item-lifecycle.ts:229）；`notereview:<noteId>:v<版本>:…` 是审核卡（S/handwriting-pipeline.ts:695）。S/outbox-delivery.ts:118-124 的 `route()` 用这些前缀建本地路由。它们属于「对来信的回复」，不是主动发出的系统提醒，第二步若要改走微信需另行判断。

### E.3 `reminders.enqueueLegacyNotification` 是什么

S/repo/reminder.ts:168-179：把一条 `reminder:` / `remindsrc:` 通知的入队包进事务，先锁住对应的 `reminder_rule` 与 `reminder_occurrence`，要求规则仍为 `active/completed`、实例仍为 `pending`（`remindsrc:` 则要求 `canceled`），否则抛「提醒已停止或实例已改变，未新增通知。」；通过后才 `enqueueOutbox`。用途：让旧提醒的通知与旧提醒账本绑定，规则停掉后不会再冒出迟到的通知。`stopOn`（:154-166）停规则时会把相关 `pending/failed` 出站行置 `expired`。

### E.4 如果以后要让系统提醒走微信：现有代码会不会拒绝

**会，四处会拒绝或使发送失败：**

1. **入队守卫** S/repo/outbox.ts:48-50：微信行必须带 `association`，且只能是 `inboxEventId` / `workItemId` / `planId+skillRunId+noticeId` 三类之一。系统提醒（如 `health-wecom:`、`noteremind:`、`notice:session-rebound:`）三者皆无 → 抛「微信投递缺少固定身份或显式输入/工作/计划结果关联。」。
2. **目标解析** S/weixin-access.ts:59-73：取得微信投递目标的唯一公开入口 `notificationTarget()` 先过 `assertNotificationAdmitted()`（真实实例上恒为 false，S/runtime.ts:243），再要求 `phase==='polling'`、绑定 active+enabled+session_ready、不在静默，并且 **`credentials.context` 存在**（:70「微信缺少本人会话的回复上下文，请先发来文字再预览通知目标。」）。
3. **发送** S/weixin-access.ts:251-252：`credentials.context` 缺失 → `failed`「原微信会话缺少可用回复上下文…」。请求体里 `context_token: credentials.context`（:259）。回复上下文只从**主人发来的消息**里提取：`weixinEnvelope` 读入站消息的 `context_token`（S/weixin-protocol.ts:129），poll 时把最新一条存进凭据库（S/weixin-access.ts:212-213）。**代码里没有上下文的有效期信息**——"微信机器人能不能主动发消息"在这个实现里等价于"上次保存的 context_token 是否仍被平台接受"，代码无法回答。
4. **备份校验** S/backup-restore.ts:141-158,161-169：`checkWechatAssociation` 要求 association 至少命中三类之一，否则记错「微信输入／工作关联不符」；:170-174 对 `remote_message_route` 同样校验。新增一种"系统提醒"关联类型，需要同步改这里。

另：`WeixinAccess.enqueue(key, target, association, text)`（S/weixin-access.ts:225-231）是现成的"按段入队"封装，但签名强制要 `association`，且它不做分段外的任何关联登记。

## F. 测试覆盖

### F.1 结论

- 覆盖这条链路的测试集中在 4 个文件：`T/unit/plan-results.test.mjs`（仓库 + 守卫 + 投递器）、`T/unit/plan-delivery-guards.test.mjs`（发送前检查的次序）、`T/e2e/weixin-plan-delivery.e2e.mjs`（微信计划结果的真实宿主端到端，15 例）、`T/e2e/manticore-plan-delivery.e2e.mjs`（飞书文本 + 语音，2 例）。
- **现行用例把「不改投」当成了被测行为**：至少 6 个端到端用例的断言直接写着"受限 / 换绑 / 缺上下文之后没有任何消息发出，原行只留在微信行上"。加回退后这些断言会失败，必须逐条改写，不是补充。
- 开关被两个单测直接锁死（`weixin-send-guards.test.mjs:106`、`:121`），放行真实实例必改。
- 两个核心单测的夹具只装了飞书适配器、计划目标是飞书，新用例要补微信目标与双适配器。

### F.2 单测

| 文件 | 覆盖点 |
|---|---|
| `T/unit/plan-results.test.mjs`（165 行，sqlite + postgres 双后端，:12） | 真实仓库 + `PlanResults`（:33-34，`verifyDelivery` 是桩）+ `OutboxDelivery` + 假飞书适配器（:44-45），计划目标为飞书（:26-28）。:50 结算与通知意图耐久、并发不重复；:60 仅变化比较基准；:72 等待/重试/停止不计失败、第三次失败阻断；:84 第三次失败在新触发前结算；:91 免打扰暂缓不耗次数、`overrideQuiet` 覆盖、失败通知遵守免打扰且不过期；:105 文本成功与语音失败分别保存、投递失败不改业务结论；**:116 身份变化不能改投、未知不自动重发、有回执重启只修本地**；:128 过时的待处理通知不迟到；:141 未知先留核对依据、确认未送达不自动补投、明确补投只恢复原 Outbox；:156 凭原消息 ID 核对只补本地 |
| `T/unit/plan-delivery-guards.test.mjs`（132 行，双后端，:13） | 同样夹具，计划带 `voice: true`。:42 `PlanResults.change` 的操作名不能是数组/对象、不能清回执；:52 慢身份核验跨过有效期不调用适配器、不耗次数；**:60 飞书先问免打扰再核验身份**（断言调用次序 `['quiet','quiet']` → `['quiet','identity']`，:60-72）；:74、:83 准备期间运行状态变化不发旧通知；:93、:110 语音准备跨过期限 / 读取暂错；:123 权限阻断与主人暂停 |
| `T/unit/weixin-send-guards.test.mjs`（157 行） | `WeixinAccess.send` 的最终核验：:48 过期不发；:54 凭据文件暂不可读算未发送；:60 最终核验期间停用入口不发；:95 `preference`/`expiry` 两变体；**:106 能力未成立时服务端拒绝微信作通知目标**；**:121 真实 runtime 只在 fake 通道宿主上读成成立**（直接锁死 `weixinNotificationAdmitted`）；:139 运行前核验：飞书企微核投递身份、微信不核 |
| `T/unit/weixin-ledger.test.mjs` | :97 未知首段阻断后段、本人核对后只补账再按原序发后段；:111 无原生号的已接纳回执崩溃恢复后不再发；:32 分段不切断代理对 |
| `T/unit/weixin-plan-boundaries.test.mjs`（62 行） | 旧计划与微信的边界；:31 内置旧计划可明确恢复，**保留原对象和语音** |
| `T/unit/backup-recovery.test.mjs`（240 行） | :44 微信计划关联损坏时即使文件哈希正确也拒绝恢复（对应 S/backup-restore.ts:141-169） |
| `T/unit/backup.test.mjs`、`T/e2e/manticore-backup.e2e.mjs` | 联合备份/校验/隔离恢复的整体完整性（`backup.test.mjs:132` 真实 SQLite 账本恢复；`manticore-backup.e2e.mjs:73` 真实 Loader 的备份、校验、隔离恢复） |
| `T/unit/task-plan-service.test.mjs` | :97 保存与复制先过准入（宿主不放行的渠道连暂停计划都存不进去）；:116、:130 调整时间保留语音；:145 旧执行与音频/全文投递分开、部分送达如实展示；:160 预览后投递身份改变则确认失败；:361 投递主人变化不能自动改投 |
| `T/unit/run-history.test.mjs` | :64 投递状态组合筛选；:76 待我处理与未解决同口径；:107、:128 实际投递失败与待核对分别统计 |
| `T/unit/manticore-panel.test.mjs` | :93 能力未验证时不提供新增微信目标；:102 启用预览显示固定账号/主人/绑定版本；:115 已有语音选择改用微信时须明确选文本；:300 未知投递先填证据、未收到结论不自动补投；:306 微信未知投递可凭本人凭据核对；:318 微信通知受限显示原因和补投入口；:456 投递实际失败与待核对分开呈现 |
| `T/unit/weixin-panel.test.mjs` | :49 未知投递只能核对收到或明确补投；:59 受限计划通知可核对后放弃 |
| `T/unit/digest-reliability.test.mjs`、`T/unit/digest-service.test.mjs` | 旧晨报路径：`digest-reliability.test.mjs:129` 全文入队失败回滚语音与完成状态、:141 主人目标解析失败不宣称完成、:263 无 TTS 或企微渠道时语音降级全文、:318 已升级定时任务不按旧简报表监督；`digest-service.test.mjs:103` `digestControl` 语音开关落行、:47/:74/:88 `buildSpokenVariant` |

### F.3 端到端

| 文件 | 覆盖点 |
|---|---|
| `T/e2e/weixin-plan-delivery.e2e.mjs`（564 行，15 例） | :82 显式确认固定微信目标、触发后发到该绑定；**:105 受限首段不妨碍整份结果到期留存**；:127 分段遇未知时停止后段、重启后只补未发段；**:162 停用微信不阻断业务，恢复后明确补投不重跑或改投**；:198 同身份续期及平台地址变化保留授权；:218 接入页可放弃受限且未发送的结果；**:249 运行中改默认通知及换绑，原计划与在途结果均不改投**；:284 分段与未知记录可联合备份/校验/隔离恢复且不重发；:311 免打扰期间普通结果到期留存、明确预约才覆盖；:348 免打扰权威不可读时保留未发送；**:383 缺回复上下文时业务照常完成，恢复后只补投原结果**；:411 核对操作名必须是明确名称；**:434 平台明确凭据失效时停止重复发送、保留受限**；**:459 `rate-limit`/`http-error`/`network-error`/`rejected` 四变体**（前三者 → `unknown`、`attempts:1`；`rejected` → `failed`、`attempts:3`，:470-473）；:487 通知指向其他运行时补投拒绝（出站关联 / 投递运行两变体）；:532 免打扰期间解除等待并完成后只发最终结果 |
| `T/e2e/manticore-plan-delivery.e2e.mjs`（83 行，2 例） | :57 保存完整结果再投递、重启后相同正文保持静默且不重复通知；:69 文本送达而语音失败显示**部分成功**、公开补投入口不新增 Run 或模型请求 |
| `T/e2e/f50-plan-consistency.e2e.mjs` | :53、:80 旧语音晨报计划在主人消息与面板两侧共同管理、改时/历史/重启/迁移各自保持原对象 |

### F.4 加「回退到飞书」后受影响的现有用例

**(a) 断言与新规则相反，必须改写**

| 用例 | 现行断言 | 冲突点 |
|---|---|---|
| `weixin-plan-delivery.e2e.mjs:105-125` | 停用后状态 `['limited','pending','pending']`，时钟推 61 分钟后 `['expired','expired','expired']`，微信零发送 | 新规则下会出现飞书回退行；"受限 → 到期留存"不再是唯一结局 |
| `:162-197` | 三次运行都 `limited`；`deliveries.every(outbox.channel === 'weixin')`（:180）；`runs?deliveryStatus=limited` 共 3（:185-186）；`attention=unresolved` 共 3（:187-188）；恢复后补投 → `sent`、微信 +1（:191-196） | 同一通知下会混入飞书行（:180 必破）；回退已送达后"未解决"计数与"补投"的含义要重定；补投会造成第二份 |
| `:249-283` | 换绑后 `limited`，首行 `target`/`binding_generation` 仍是原绑定（:278），微信发送数不变（:280） | 会多出飞书回退；原行断言可保留，但"没有发出任何消息"的前提变了 |
| `:383-410` | 缺上下文 → `limited, attempts: 0`；恢复上下文后补投 → 微信 +1 | 缺上下文正是回退的触发条件；补投是否还允许、会不会重复要定义 |
| `:434-458` | 凭据失效 → `limited, attempts: 1`；重新登录后补投 → `sent`，微信累计 +2 | 同上 |
| `:459-486` 的 `rejected` | 三次被明确拒绝 → `failed`（`attempts: 3`） | 若回退规则覆盖 `failed`，会多发一条飞书消息；随后的"本人放弃"（:481-483）前提变了。其余三个变体得 `unknown`，应成为"不回退"的反向用例 |
| `:218-248` | 接入页放弃受限且未发送的结果 | 回退已发出后，"放弃"的对象与文案要调整 |
| `T/unit/weixin-send-guards.test.mjs:106`、`:121` | 能力未成立即拒绝；真实 runtime 只在 fake 通道宿主成立 | 直接锁死开关 |
| `T/unit/manticore-panel.test.mjs:93` | 能力未验证时不提供新增微信目标 | 面板随开关变化 |
| `T/unit/task-plan-service.test.mjs:97` | 宿主不放行的渠道连暂停计划都存不进去 | 开关语义变化时同步 |

**(b) 断言不直接相反，但口径或夹具需要扩展**

| 用例 | 需要处理的事 |
|---|---|
| `T/unit/plan-results.test.mjs:141-155` | 「确认未送达不自动补投」：`review not_sent` 把 `unknown` 改成 `failed`（S/repo/plan-result.ts:176）。若回退把 `failed` 也算"发不出去"，本人刚确认未收到就会被自动改发飞书，与本用例语义相反。需区分"平台明确拒绝的 failed"与"本人核对得出的 failed" |
| `weixin-plan-delivery.e2e.mjs:127-161`、`T/unit/weixin-ledger.test.mjs:97` | 前段 `unknown` 阻断后段。回退规则要定义：前段未知时后面的 `pending` 段不能回退，否则整份结果乱序或重复 |
| `:284-310`、`T/unit/backup-recovery.test.mjs:44` | 备份夹具要加入飞书回退行；校验规则若调整，需正反两例 |
| `:311-347`、`:348-382`、`:532-563` | 免打扰三例：回退行是否遵守免打扰、是否继承 `overrideQuiet`，要补断言 |
| `:487-531` | 通知指向其他运行时拒绝发送：回退行的创建必须过同样的关联校验 |
| `T/e2e/manticore-plan-delivery.e2e.mjs:69` | `partial` 已表示"文本送达、语音失败"；回退后聚合若仍得 `partial`，两种情况在展示上分不开 |
| `T/unit/run-history.test.mjs:64`、`:76`、`:107`、`:128` | 筛选与统计口径（S/repo/run-history.ts:31-37）。原微信行若保持 `limited`，回退送达后运行仍计入"未解决" |
| `T/unit/manticore-panel.test.mjs:300`、`:306`、`:318`、`:456`，`T/unit/weixin-panel.test.mjs:49`、`:59` | 受限/未知的呈现与补投、放弃入口；要加"原目标微信、实际由飞书送达"的呈现 |
| `T/unit/manticore-panel.test.mjs:115` | 「改用微信须明确选文本，保留原渠道不会关闭语音」：与裁决 4 相关，文案或流程可能要调 |

**(c) 不受影响、应原样保留作为守卫的**

- `T/unit/plan-results.test.mjs:116-127`：飞书目标在主人身份变化后 `failed` 且零发送。回退只针对"微信 → 飞书"，这条证明飞书自身身份变化不会触发任何改投。
- `T/unit/plan-delivery-guards.test.mjs:60-73`：飞书先免打扰后身份。
- `T/unit/task-plan-service.test.mjs:361`：投递主人变化不能自动改投。
- `T/unit/weixin-send-guards.test.mjs:139`：运行前核验微信不核。
- `weixin-plan-delivery.e2e.mjs:82`、`:198`、`:411`、`:532`：正常送达与同身份续期。

### F.5 适合新增用例的位置

- **`T/unit/plan-results.test.mjs`**（首选，仓库层）：现有夹具是飞书目标（:26-28）+ `verifyDelivery` 桩（:33-34）+ 仅飞书适配器（:44-45），需把 `authorization.delivery` 换成微信身份（`channel:'weixin'` + `accountId/ownerId/generation/sessionId`）、`OutboxDelivery` 同时装 `weixin` 与 `feishu` 适配器、`access.verifyDelivery` 对微信抛错。建议用例：受限后同一通知下出现飞书回退行且首段带「微信未能送达，改由飞书送达」；`unknown` 不回退；过期后不回退；免打扰与 `overrideQuiet`；回退送达后补投不重复；聚合状态与 `delivery_status`；重启 `recover()` 时回退行处于 `sending`。
- **`T/unit/plan-delivery-guards.test.mjs`**：回退行进入 `prepareSend` 时的次序（免打扰 → 飞书主人核验）、回退行关联不符即拒、在途行的二次读取（S/plan-results.ts:63-67）不被回退记账打断。
- **`T/unit/backup-recovery.test.mjs:44` 旁**：回退关联损坏拒绝恢复；带计划关联的飞书行按设计通过或拒绝。
- **`T/unit/weixin-send-guards.test.mjs:106`、`:121`**：按新开关语义改写。
- **`T/unit/weixin-ledger.test.mjs:97` 旁**：前段未知时后段不回退。
- **`T/e2e/weixin-plan-delivery.e2e.mjs`**：在 :105 / :162 / :249 / :383 / :434 / :459 旁边新增 `it`，复用现有 `bindingChange`、`wx.state.sendMode`、`detail(run.id)`、`action('plan.delivery', …)`、`host.api('runs', …)`。需要飞书发送计数：假传输把每条已发文本记在 `sent` 数组（S/feishu.ts:386-390），夹具是否已暴露未核实。
- **`T/e2e/manticore-plan-delivery.e2e.mjs`、`T/unit/manticore-panel.test.mjs`、`T/unit/run-history.test.mjs`**：电脑端呈现"原目标微信、实际由飞书送达"及筛选计数。

## G. 其他会直接影响回退规则设计的事实与风险

### G.0 最要紧的五条

1. **「发不出去」在库里不是一种状态，而是四种**：`limited`（明确受限、未调平台或平台报凭据失效）、`failed`（平台三次明确拒绝等）、`unknown`（结果不明，规格规定不可自动重发）、长期 `pending`（例如飞书传输未连接时 60 秒重试、无次数上限）。回退规则必须逐个说明是否回退；`unknown` 一旦回退就有两份都送达的风险。
2. **微信行判「受限」先于免打扰**，飞书行则先免打扰后核验身份。回退到飞书后如果不再过一遍免打扰，就会在安静时段把消息推出去。
3. **分段只能"前段已发、后段受限"**，因为后段在前段不是 `sent` 时根本不会被领取。回退"整份"还是"只补剩余段"，决定消息开头那句「微信未能送达」是否属实。
4. **本人核对"未收到"会把 `unknown` 改成 `failed`**。若回退规则覆盖 `failed`，本人刚确认没收到就会被自动改发飞书，与现有「确认未送达不自动补投」相反。
5. **补投入口与回退会互相打架**：回退送达后，计划面板的「补投」或微信面板的「补投」仍会把原微信行重新置为 `pending`，再发一份。

### G.1 分段：前段成功、后段受限

- 领取规则：`claim()` 只领 `pending` 行，且同 `segment_group` 内所有更小 `segment_index` 的行都必须是 `sent`（S/repo/outbox.ts:86-90）。所以后段只有在前段**全部已送达**后才会被尝试；"前段成功、后段受限"是唯一可能的部分送达形态，另一种是"前段受限/失败/未知，后段一直 `pending`"（T/e2e/weixin-plan-delivery.e2e.mjs:118 断言 `['limited','pending','pending']`；:127-161、T/unit/weixin-ledger.test.mjs:97 断言未知首段阻断后段）。
- 普通结果的各段共用同一个 `expires_at`（同一次 `notice()` 调用里按同一公式算，S/repo/plan-result.ts:120），到期时批量 SQL 一次把 `pending/limited/failed` 全置 `expired`（:47-50），所以不会出现"前段过期、后段还活着"。失败／待处理／已停止／被阻断四类通知 `expires_at` 为 null（:120），首段一旦受限，后段会永久挂着——不过这四类正文很短，通常只有一段。
- 对回退的含义：
  - 回退行的 `segment_group` 必须与原组不同，否则回退第 2 段会被受限的微信第 1 段卡住（见 C.2 乙 5）。
  - 前段 `unknown` 时，后面的 `pending` 段不能回退（整份结果会乱序或重复）；回退条件里要把"因前段而等待的 `pending`"与"真正发不出去"分开。
  - 若只补剩余段，开头那句应如实写成"第 n 段起微信未能送达"之类；若整份重发，主人会在微信和飞书各看到一部分相同内容。
  - 不论哪种，现有 `aggregate` 都会算成 `partial`（S/repo/plan-result.ts:27），而 `partial` 在电脑端已用来表示"文本送达、语音失败"（T/e2e/manticore-plan-delivery.e2e.mjs:69）。

### G.2 「发不出去」的状态口径与平台错误分类

| 平台/本地情形 | 落库状态 | 依据 |
|---|---|---|
| HTTP 非 2xx、无响应体、返回码格式异常、无可核验接纳依据 | `unknown`（`attempts:1`） | S/weixin-protocol.ts:45,49,58-60；T/e2e/weixin-plan-delivery.e2e.mjs:470-473（`rate-limit`/`http-error`/`network-error`） |
| 平台返回 `-14`（凭据失效） | `limited`，`attempts:1`，同时入口转 `needs_login` | S/weixin-protocol.ts:52；S/outbox-delivery.ts:91-92；S/weixin-access.ts:269-271；T/e2e…:447-448 |
| 平台其他非零返回码（明确拒绝） | 先 `pending` 重试（2s×attempts），第 3 次 `failed` | S/outbox-delivery.ts:92；T/e2e…:470（`rejected` → `failed, attempts:3`） |
| 发送前核验不通过（停用、换绑、缺上下文、正在连接、开关未放行等，见 B.4） | `limited`，`attempts:0` | S/plan-results.ts:59；S/outbox-delivery.ts:74（`releaseAttempt`）；T/e2e…:400 |
| 本人核对 `unknown` 为"未收到" | `failed` | S/repo/plan-result.ts:176 |
| 飞书传输未连接 | `pending`，60 秒后重试，无次数上限 | S/outbox-delivery.ts:80-82 |

- 回退规则至少要回答：`limited` 应回退（规格已列的四种情形都在这里）；`failed` 是否回退、本人核对得出的 `failed` 是否例外；`unknown` 不回退（S/outbox-delivery.ts:26-27、T/unit/plan-results.test.mjs:116、:141）；`pending` 等多久算发不出去。
- `DeliveryHold.status` 的类型是 `'pending' | 'limited' | 'failed' | 'expired'`（S/outbox-delivery.ts:10），`OutboxStatus` 是七值（S/repo/outbox.ts:7）；`mark()` 把任何 hold 写进同一个 `status` 列（S/repo/outbox.ts:99-110），列上没有 CHECK 约束（S/db.ts:120）。新增一个状态值不需要改表，但所有枚举状态的地方都要跟：`aggregate`（S/repo/plan-result.ts:23-33）、批量过期与刷新清单（:49、:51）、`claim`（S/repo/outbox.ts:86-90）、`recoverInterrupted`（:77-78）、`review`（:133-135）、`repair`（S/repo/plan-result.ts:167-169）、换绑影响面 `impact` 的 `status not in ('sent','expired')`（S/repo/weixin.ts:26）、备份对账清单 `!['sent','cancelled','expired']`（S/backup-restore.ts:235）、运行记录的 `DELIVERY_FAILED/UNKNOWN/LIMITED`（S/repo/run-history.ts:31-37）与筛选白名单（S/run-history.ts:53）。

### G.3 补投入口与回退的关系

- 两个补投入口都只认"明确未发送"的行：计划面板 `repair(op:'retry')`（`failed`/`limited` 且无回执 → `pending`、`attempts:0`，S/repo/plan-result.ts:167,176-178）；微信面板 `review(action:'retry')`（`unknown`/`failed`/`limited`，S/repo/outbox.ts:134,139-142）。注释写明补投"沿用原收件人与原截止时间"（S/repo/plan-result.ts:174-175），端到端也验证恢复后补投走微信（T/e2e/weixin-plan-delivery.e2e.mjs:191-196、:452-455）。
- 回退送达后若原微信行仍是 `failed`/`limited`，这两个入口会把同一份结果再经微信发一次。需要在回退成功时给原行一个不能再补投的终态，或在入口处判断"已有回退送达"。现有状态里只有 `expired` 是"未送达但不再处理"的终态（`review` 的"放弃"就走它，S/repo/outbox.ts:141）。
- 回退若改动原行的 `status`/`last_error`/`revision`，面板手里旧指纹会失效并提示「投递回执已变化，请刷新后处理。」（`deliveryFingerprint` S/repo/plan-result.ts:22；校验 :166；微信面板 :132）。这是现成的并发保护，但页面要重新取数。
- 现有审计只记本人动作：`task_plan_delivery_change`（S/repo/plan-result.ts:172-173，带 `before: row`）与 `delivery_review`（S/repo/outbox.ts:137-138）。没有记录「系统自动回退」的表；出站行上唯一的说明性字段是 `last_error`。电脑端要展示"为何改由飞书"，需要新的记录位置。
- 可用的触发点（事实，不是建议）：
  - `OutboxDelivery.deliver` 在每一行处理完后都会调用 `deps.updated(row)`（S/outbox-delivery.ts:62-66），目前接的是 `PlanResults.updated` → 只重算 `delivery_status`（S/plan-results.ts:82-85）。传入的是领取时的行快照，不是落库后的状态，要再读一次。
  - `PlanResultRepo.reconcile()` 接近实时地跑（B.3），里面的批量过期 SQL（S/repo/plan-result.ts:47-50）是"按状态一次性扫表"的现成先例；回退扫描若放在它后面，要注意与过期批处理的先后（先过期再回退，或反之，结果不同）。
- 在途行的二次读取：`prepareSend` 在异步准备后会重读并比较 `[delivery, notice, run.plan_id, plan]` 的指纹，变了就以「投递准备期间原计划结果关联已变化，未发送。」拒绝（S/plan-results.ts:63-67）。回退记账若去改同一条通知下仍在投递的段的 `task_plan_delivery` 或 `task_plan_notice` 行，会把那些段打成 `failed`。记账应落在新增的行上。

### G.4 重启后未决行的处理

- 绑定工作区后先 `outboxDelivery.recover()`（S/runtime.ts:1344-1346）→ `recoverInterrupted`（S/repo/outbox.ts:76-79）：`sending` 且无回执 → `unknown`（需本人核对，不可回退）；有回执 → `pending`（只补本地路由，不再调平台）。切换工作区期间出站抽运暂停（S/runtime.ts:1326、:1365）。
- `limited`/`failed`/`pending` 原样保留，有效期到下一次 `reconcile()` 才结算。
- 回退行自己也可能在发送中途被打断而成为 `unknown`；计划面板核对 `sent` 时，非微信行必须填平台消息 ID（S/repo/plan-result.ts:171），微信面板的 `review` 只接受微信行（S/repo/outbox.ts:126），回退的飞书行只能在计划面板核对。
- 恢复备份后的风险：恢复出来的未决微信行，只要微信入口没在 `polling`（S/weixin-access.ts:68）或绑定不是 active，就会在下一次抽运时判 `limited`。若回退规则对 `limited` 即时生效，恢复动作本身会触发一串飞书补发；四类非结果通知没有有效期（S/repo/plan-result.ts:120），多久以前的都会被推。规格写有"恢复目标实例在明确核对身份与切换前不启动微信消费/发送…恢复不得盲目重发"（docs/planning/24PA-微信ClawBot接入-SPEC.md:92）。恢复流程具体怎样拦，未核实（见最后一节）。

### G.5 免打扰与回退的先后

- 微信计划行的检查次序（S/plan-results.ts:36-76）：关联 → 过时 → 有效期 → **身份核验（失败即 `limited`）** → 读免打扰（失败即保留不发）→ 重读关联 → 收口再查有效期与免打扰。也就是说微信处于安静时段且发不出去时，行是 `limited` 而不是"免打扰暂缓"，回退会在安静时段被触发。
- 飞书计划行相反：先问免打扰（安静则 `pending`，等到安静结束或有效期，:56-57），再核验身份（:58-59）；T/unit/plan-delivery-guards.test.mjs:60-73 固定了这次序。
- 免打扰读取失败的默认：飞书当"不静默"并告警（S/runtime.ts:2055-2065）；微信把读取失败当作不允许推送（`prepare()` 抛错 → `pending` 60 秒「投递前核验未完成」，S/outbox-delivery.ts:21-24；T/e2e/weixin-plan-delivery.e2e.mjs:348-382）。
- `override_quiet` 只对 `kind === 'result'` 且计划勾选了覆盖才为真（S/repo/plan-result.ts:123）。
- 不挂计划关联的普通通知行没有任何免打扰闸门（E.1）。回退行若为了绕开 S/plan-results.ts:39 而不挂计划关联，就同时丢掉了免打扰和有效期两道闸。

### G.6 有效期与回退时机

- 普通结果自 `triggered_at` 起 1 小时（B.3）。`limited` 行会一直停到本人处理或到期；若回退由扫描触发，必须自己再判 `expires_at`，否则会把即将过期的结果在最后一刻改发出去。
- 回退行的 `expires_at` 应继承原值；若重新计时，等于把有效期延长到最长 2 小时。
- 空正文：`splitWeixinText('')` 得零段，通知下没有任何行，聚合直接 `failed` 且无可补投的行（S/repo/plan-result.ts:25；docs/research/2026-11-09-weixin-f55-implementation.md:117、:137）。`WeixinAccess.enqueue` 对空文本有兜底文案（S/weixin-access.ts:228），`PlanResultRepo.notice` 没有。回退规则对这种通知无从回退。

### G.7 换绑与"未结投递"

- `impact()`（S/repo/weixin.ts:23-29）把某代次下状态不是 `sent`/`expired` 的出站行都算作未结投递；切换到**不同**身份时，只要旧绑定还有未结输入、工作或投递就拒绝（S/weixin-access.ts:160-161「原微信绑定有未结记录，请先处理后再切换。」）。所以"换绑"在现网只发生在：运行在换绑前开始、换绑后才结束（T/e2e/weixin-plan-delivery.e2e.mjs:249-283）；或同身份重新登录（不算换绑）。
- 换绑后旧代次的受限行：微信面板按当前代次校验（S/repo/outbox.ts:126），无法在那里核对或放弃；计划面板补投会再次因身份不符变回 `limited`；普通结果等 1 小时过期，其余四类永久挂着。
- 当前绑定上的 `limited` 行会让"再换一个身份"被拒绝，直到它们变成 `sent`/`expired`；现有出口是微信面板"放弃"（T/e2e…:218-248）。回退成功后若原行仍是 `limited`，它仍会挡住换绑。
- 停用/启用/退休走 `repo.change(…, fingerprint)`（S/weixin-access.ts:153），预览时的指纹含未结投递（:136）。该路径是否同样因未结投递而拒绝，未核实。

### G.8 聚合、筛选与电脑端呈现

- 通知详情 `inspect()`（S/repo/plan-result.ts:137-150）返回每条通知的 `destination`（存在 `task_plan_notice`）和其下每条投递的 `outbox`（含 `channel`、`target`、`status`、`last_error`）。回退行只要挂到同一通知下，"原目标微信（`destination.channel`）、实际飞书（`outbox.channel`）"的数据天然同时出现；但现有列表达不了"这条飞书行是那条微信行的回退、对应第几段"，只能靠键名约定、正文标记或新增记录。
- 运行记录详情把通知映射为 `kind`/`status`（S/run-history.ts:131）；运行列表的"未解决"= `failed`、`unknown`、`limited` 任一（S/repo/run-history.ts:31-37）。原微信行保持 `limited` 时，回退已送达的运行仍算未解决（T/e2e…:187-188 现在就断言受限运行计入未解决 3 条）。
- `refresh()` 在 `reconcile()` 里只重算 `pending/partial/limited/failed` 四种状态的运行（S/repo/plan-result.ts:51）。
- 微信里查计划结果只回 `deliveryStatus` 一个字段（`remotePlanResult`，S/runtime.ts:2421-2426）。

### G.9 两条晨报路径与语音

- 通用定时任务路径下，微信目标从不产生语音行，且保存时就拒绝"微信 + 语音"（S/repo/plan-result.ts:110；S/task-plan.ts:109）。面板已有「已有语音选择改用微信时须明确选文本，保留原渠道不会关闭语音」（T/unit/manticore-panel.test.mjs:115）。裁决 4 在这条路径上基本是现状，需要确认的只是迁移或改选时的提示文案。
- 旧晨报路径（`deliverReport`，S/digest-service.ts:524-554）只会发企微/飞书；语音行渠道硬编码飞书（:543）。要让旧路径的晨报走微信，得新写投递，而它没有 `association` 可用，会被 S/repo/outbox.ts:48-50 拒绝（见 E.4）。先弄清现网晨报计划走哪条路径（取决于数据，代码里两条都在）。

### G.10 回退自身的失败与飞书一侧的事实

- 飞书适配器只在 `transport` 存在时可用（S/runtime.ts:307）；`sendText` 把 `code !== 0` 当明确失败、其余当 `unknown`（S/feishu.ts:77-83）。回退也失败时，同一通知下会有两条失败行。
- `owner()` 要求宿主是 `feishu` 模式才允许把微信设为投递身份（S/runtime.ts:437），所以微信目标的计划所在宿主通常有飞书传输；但 `ownerOpenId` 可以为空，此时 `ownerNotification` 静默返回 null（S/runtime.ts:2122）——回退不能沿用这种静默。
- 飞书文本在代码里没有长度检查或分段（S/feishu.ts:77-83），现有飞书计划结果整段直发（S/repo/plan-result.ts:112）；微信段上限 4000 字符（S/weixin-protocol.ts:133）。按段一一回退不会比现有飞书消息更长。
- 平台幂等键由 `dedup_key + target` 决定（S/util.ts:8），回退行换键即换平台键，不会被去重，也不会与原行冲突。

### G.11 开关、文案与规格原文

- 开关：`weixinNotificationAdmitted` = `fakeTransport`（S/runtime.ts:243），经 `notificationSupported` 注入（S/runtime.ts:727）。微信里 `/24pa` 的帮助文案仍写「周期结果的微信通知尚未开放。」（S/runtime.ts:2303）。
- 会被 #315 改写的规格原文：
  - docs/planning/24PA-微信ClawBot接入-SPEC.md:88「上下文过期/缺失/被拒时保留结果并说明受限，**不静默改投**，不无限等待，也不把尝试算成功。」
  - 同文件 :40（故事 165）「能分清结果已生成、平台已接纳、投递受限和结果未知；发送问题不导致业务重新执行。」
  - docs/24PA-v1-SPEC.md:288（故事 164）「管理入口变化不自动改投结果。」
  - docs/24PA-v1-SPEC.md:559「不借其他账号令牌或静默改投。」
  - docs/24PA-v1-SPEC.md:504「不能因失败改投」——这句在讲业务写入（网关、操作账），不是通知投递，改规格时不要误伤。
- docs/research/2026-11-08-weixin-clawbot-current-code-analysis.md:182 记录：主动消息是否被平台接纳当时未取得保证，"若 token 不可用，保留结果并显示投递受限，不能标成已送达"。#315 的前提「微信机器人能主动发消息」在仓库里没有对应的验证记录。

## 我没有核实的地方

### 本轮已核实并回填到正文

| 原先的疑点 | 结论 | 回填位置 |
|---|---|---|
| `owner(channel)` 的接线 | S/runtime.ts:435-441：`TaskPlanAccess` 构造时传入 `owner`，非 `feishu` 模式直接抛错；`channel === 'weixin'` 时返回 `this.weixin.notificationTarget()`，其余渠道用 `sourceAccess.identity(channel)` 拼出目标。同一处还传入 `admit`，微信时调 `assertNotificationAdmitted()`，由 `admitDelivery` 在保存计划草稿时触发（S/task-plan-access.ts:40-41；S/task-plan-service.ts:202） | B.4 |
| `PlanResultRepo.reconcile()` 是否有定时触发 | **有**。S/runtime.ts:1246 的 `dispatchTimer` 每 `dispatchTickMs`（默认 400 ms）调 `kickDispatcher()`，后者在 `afterTransition` 里调 `planResults.reconcile()`（:2282）；另有三个事件入口（:2265、:732、:2338） | B.3 |
| 飞书文本单条长度上限 | **代码里没有限制，也没有分段**（S/feishu.ts:77-83）。平台自身上限不联网无法确认 | D.1、G.10 |
| `workitem:` / `reply:` / `notereview:` 由谁入队 | 不经 `notifyOwner`，各自直接入队（S/runtime.ts:2638-2644；S/work-item-lifecycle.ts:229；S/handwriting-pipeline.ts:695） | E.2 |

另：B.4 原先把"绑定停用 / 换绑"写成 `pending`，对照端到端用例后确认计划结果行落的是 `limited`，已更正并补全情形清单。

### 仍未核实

1. 飞书平台对单条文本消息的实际长度上限（代码无限制；需联网或真实平台）。
2. 微信机器人主动发送是否被平台接纳、回复上下文（`context_token`）能用多久——代码里没有，仓库文档也写明当时未取得保证（docs/research/2026-11-08-weixin-clawbot-current-code-analysis.md:182）。
3. 发送请求体里 `message_state: 2` 的含义（S/weixin-access.ts:258）。
4. `T/e2e/weixin-plan-delivery.e2e.mjs` 的夹具（:1-81）没读：是否暴露飞书发送计数、`host.api('runs')` 的完整参数；只读了 :105 起的用例正文。
5. 只读了用例标题、没读断言：`T/e2e/manticore-plan-delivery.e2e.mjs`、`T/e2e/f50-plan-consistency.e2e.mjs`、`T/unit/digest-reliability.test.mjs`、`T/unit/digest-service.test.mjs`、`T/unit/weixin-ledger.test.mjs`、`T/unit/weixin-plan-boundaries.test.mjs`、`T/unit/task-plan-service.test.mjs`、`T/unit/run-history.test.mjs`、`T/unit/manticore-panel.test.mjs`、`T/unit/weixin-panel.test.mjs`、`T/unit/backup.test.mjs`、`T/e2e/manticore-backup.e2e.mjs`。
6. 只确认含有相关符号、没读内容：`T/helpers/repo-scenarios.mjs`、`T/helpers/mcp-stand-in.mjs`、`T/e2e/manticore-skill-run.e2e.mjs`、`T/e2e/manticore-task-plan.e2e.mjs`、`T/unit/pg-backup.test.mjs`、`T/unit/backup-panel.test.mjs`、`T/unit/plan-panel.test.mjs`。
7. 电脑端页面代码没读（投递列表怎么渲染、筛选与文案）；只读了仓库层 `inspect()` 与运行记录的查询口径。
8. `WeixinRepo.change()` 对停用 / 启用 / 退休是否因未结投递而拒绝（只看了 `apply()` 的激活分支，S/weixin-access.ts:152-154、:160-161）。
9. 备份恢复流程怎样拦住"恢复后立即抽运微信行"：只读了校验函数（S/backup-restore.ts:103-192）与对账摘要（:235-246），没读恢复执行部分。
10. 旧晨报 `digests.completeRun` 的落库细节（S/digest-service.ts:552 → S/repo/reminder.ts:150，只看到事务内入队处）。
11. 现网晨报计划实际走旧路径还是通用定时任务路径——取决于实例数据，代码里两条都在。
12. `docs/agents/product.md`、`docs/agents/domain.md`、`docs/adr/0001-workspace-session-boundaries.md` 没读（AGENTS.md 要求改规格前先读）。
13. 所有测试均未运行；行号以 `/tmp/pa24-origin-main` 导出为准。

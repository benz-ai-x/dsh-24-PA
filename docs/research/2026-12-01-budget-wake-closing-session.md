# 预算唤醒遇到正在销毁的原生 Worker 会话（#298 第 2 条）

2026-12-01。`tests/e2e/manticore-budget.e2e.mjs`「普通交办预算等待冷恢复保留原执行身份，两次放行分别覆盖两次请求」在全量里偶发失败，#298 记为「本地会话的委派在 60 秒内没有产生事项，未定位」。本次在人工 CPU 负载下复现到了现场，根因是一个产品侧的竞态，不只是用例超时。

## 复现

未修的 `d9034af` 干净构建，`manticore-budget.e2e.mjs` 单独循环：安静时 6 轮里这个用例都通过（第 6 轮败在另一例，见「验证」末条）；8 个 CPU 占位进程（负载 11 左右）20 轮里 2 轮失败（第 5、15 轮），都是这个用例，现象相同：

- 事项已创建，第一次放行成功（`pa24_run progress` 调用 `succeeded`）；
- 第二次放行后运行停在 `waiting`，进度写着「预算续办未接纳，可重试原许可：session "pa24-work-memo-…"：flush on a closed handle」；
- 用例等 `completed` 等不到，25 秒后以 `预算验证超时` 失败；下一条例（原生子任务冷恢复=false）受牵连也失败。

留存输出在[证据目录](evidence/2026-12-01-issue-298/README.md)。

## 根因

`ModelBudgets.history()`（`src/model-budgets.ts`）在发出唤醒前读原会话：活表里有就先 `sessions.flush(live)` 再用，没有才冷读。宿主在原生子代理 Worker 的这一轮结束时销毁它（`packages/subagent/subagent/src/manager.ts` 的 `this.dispose(activation)` → `activation.handle.dispose()`）：写句柄先关，`sessions.get()` 再过一会儿才查不到。唤醒恰好落在这中间时，`flush` 落到已关闭的句柄上，宿主的 JSONL 持久化抛 `SessionHandleClosedError`（`packages/session/session-persistence-jsonl/src/storage.ts:376-377`：`closing` 已开始就拒绝；`packages/session/session-persistence/src/errors.ts:68`：消息 `session "<id>": flush on a closed handle`），`sessions.flush` 把监听器的拒绝原样抛出（`packages/core/session/src/index.ts:1088-1100`）。`poll()` 把它记成「未接纳、可重试」，而带 `record.error` 的放行不会再被轮询拾起（`poll()` 开头 `release.record.error` 即跳过），于是这次放行就停在那里，直到有人重试。

安静时销毁很快完成，唤醒到的时候会话已经离开活表、走冷读，所以平时不出现；负载下销毁慢半拍，窗口就露出来了。

## 修法

`history()` 遇到 `SessionHandleClosedError` 时不立即失败，而是有界等待（每 50 毫秒看一次，默认最多 3 秒；`closingSessionWaitMs` 可调）该会话离开活表，然后照常冷读。依据是原来就有的：每一次唤醒已经结束的那一轮，走的都是「会话不在活表 ⇒ 冷读到的就是完整日志」这条路，本次只是让撞上销毁过程的唤醒也走到同一条路。超过等待上限仍抛原错误，`wakeError` 的处置不变（未接纳、可重试，不无界重试）。

## 验证

- 单测 `tests/unit/model-budget.test.mjs` 新增两例：写句柄已关、离开活表后唤醒照常发出（`model-budget-unit-on-unfixed-build.txt`：修前两种账本都失败，`attempts` 为 0）；迟迟不离开则等待有界，仍记未接纳（修前修后相同）。
- 同一负载下用修复后的工作树重跑该文件：见证据目录。
- 另有一类与负载无关的偶发，本次没有处理：「原生子任务…冷恢复=false」里子任务的 `bash pwd` 调用返回 `failed`（期望 `returned`）。36 次单文件运行里独立出现 3 次——未修构建安静时的第 6 轮（负载 4.4），修复后负载下的第 3、9 轮（负载 13～14）；未修构建负载下的第 5、15 轮里它跟在目标用例之后连带失败。原因没有定位；那条断言现在会把调用的回执一并打出来，下次出现能直接看原因。全量是文件串行，最近几轮全量里没有出现过。

## 边界

- 「先 flush 再读」的写法在 `readWeixinSession`、`skill-run-host`、`work-completion`、`runtime` 里还有几处。它们读的是24私助自己持有句柄的会话或主会话，不是宿主每轮销毁的子会话，没有观察到同样的问题；本次只改了预算唤醒这一处。
- 第 3 条（`weixin.e2e.mjs` 的 `backup_verify` 回执超 40 秒）没有复现：单独跑 212 毫秒，CPU 负载下 4 轮都过。当次全量日志里，`backup_verify` 那次只到了 1 个模型请求、账本里没有这次操作的接纳记录，卡点在工具调用进入插件处理器之前，原因未定位。本次把演练两步的等待预算对齐到用例自身的时限（用例 300 秒，演练各 100 秒），并让超时输出带已等待秒数；`waitUntil` 的超时输出带宿主输出末尾。下一次出现就能直接定位。

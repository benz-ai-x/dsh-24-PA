# 既有偶发用例：证据（#298）

对应 [#298](https://github.com/benz-ai-x/dsh-24-PA/issues/298) 的三条：`worker-run` 同毫秒排序、预算委派不产生事项、恢复演练回执超 40 秒。被审查的提交见 PR 正文；第 2 条的根因与修法见[研究记录](../../2026-12-01-budget-wake-closing-session.md)。

环境都是官方 `dsh 0.2.3-alpha.3` CLI、Node 24.22.3、SQLite。循环输出保留原样；「负载」一行是每轮开始时 `uptime` 的读数。

## 第 1 条：同一毫秒的调用次序

- `worker-run-unit-loop.txt`：`tests/unit/worker-run.test.mjs` 循环。未修的 `d9034af` 30 次里失败 1 次（`worker-run-unit-loop-before-failure.log` 是那一次的输出：`expected 'unknown' to be 'failed'`）；修后的工作树 40 次全过（`after-fix-rowid` 一行标的 `commit=d9034af` 是循环脚本读到的 HEAD，实际是含未提交修复的工作树，也就是后来的 `0110f9f`）。
- `new-tests-on-unfixed-build.txt`：新加的确定性用例（把两条调用的 `created_at` 改成相同、`id` 改成与记录次序相反）在未修构建上必败（读回 `['aa-second', 'zz-first']`）。同文件另两段属于 #326、#314。

## 第 2 条：预算委派在 60 秒内没有产生事项

- `budget-loop-unfixed-quiet.txt`：未修构建，`manticore-budget.e2e.mjs` 安静时 6 轮里目标用例都通过；第 6 轮败在「原生子任务…冷恢复=false」（负载 4.4），见「边界」。
- `budget-loop-unfixed-load.txt`：未修构建，8 个 CPU 占位进程（负载 11 左右）20 轮里 2 轮失败（第 5、15 轮），都是「普通交办预算等待冷恢复保留原执行身份」。`budget-loop-unfixed-load-run-5.log` 是第 5 轮的输出：事项已建、第一次放行成功，第二次放行后运行停在 `waiting`，进度写着「预算续办未接纳，可重试原许可：session "pa24-work-memo-…"：flush on a closed handle」。这与票面写的「没有产生事项」不是同一个现象；票面的现象在本次循环里没有出现。
- `model-budget-unit-on-unfixed-build.txt`、`model-budget-unit-on-fix-branch.txt`：新加的两例唤醒单测在未修构建与修复分支上的输出——「等它离开后照常发出」在未修构建上两种账本都失败（`attempts` 为 0），修复后通过；「迟迟不离开」修前修后相同。文件头记了命令。
- `budget-loop-fixed-load.txt`：修复后的工作树，同样 8 个占位进程。跑完 10 轮后停止——负载升到 18，第 11 轮的宿主启动迟迟不出，再跑量的是极端饥饿。10 轮里目标用例 10/10；8 轮全过，2 轮（第 3、9 轮）败在「原生子任务…冷恢复=false」：子任务的 `bash pwd` 调用返回 `failed`（`budget-loop-fixed-load-run-3.log`）。第 3 轮跑的同时，同一台机器上还在跑备份单测（会起 PG 集群），负载被推高，这一轮不计入对修法的判断。

## 第 3 条：恢复演练回执超 40 秒

- `weixin-backup-timing-standalone.txt`：`weixin.e2e.mjs` 单独跑，给维护调用加了计时。`backup_verify` 212 毫秒、`backup_restore_check` 214 毫秒、`backup_create` 580 毫秒，整例 2.1 秒。
- `weixin-loaded-reruns.txt`：8 个占位进程下 4 轮全过，`backup_verify` 211～267 毫秒。
- `backup-verify-stall-in-full-run.txt`：当次全量日志（`b73331c` 那轮）里失败块的要点。提示发出后只到了 1 个模型请求，账本里只有 `create` 的记录、没有 `verify` 的接纳记录——卡点在工具调用进入插件处理器之前，不是演练慢。原因没有定位。

## 边界

- 第 3 条只把演练两步的等待预算对齐到用例自身的时限（用例 300 秒，演练各 100 秒），并让超时输出带已等待秒数与宿主输出末尾；根因仍待下一次出现时定位。
- 「原生子任务…冷恢复=false」里子任务的 `bash pwd` 调用返回 `failed`，与负载无关：36 次单文件运行里独立出现 3 次（安静时 1 次、负载下 2 次），另有 2 次跟在目标用例之后连带失败。原因没有定位，没有处理；那条断言现在会打出调用的回执。全量是文件串行，最近几轮全量里没有出现过。
- 以上循环都是单文件；全量回归的结果见 PR 正文。

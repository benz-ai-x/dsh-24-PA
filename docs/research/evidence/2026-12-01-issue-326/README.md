# 企微日程空窗口：证据（#326）

对应 [#326](https://github.com/benz-ai-x/dsh-24-PA/issues/326)：企微日程同步在窗口内 0 条日程时把 CLI 省略 `schedule_list` 判成「无法解析」。被审查的提交见 PR 正文。

## 怎么来的

1. **真实 CLI 的返回形状**：在本机已授权的账号上直接调用 `wecom-cli calendar schedules list`，只打印键名与计数，不打印日程内容。空窗口（2026-11-29、2026-12-01）只有 `extra_identity_context`、`schedule_list_count: 0`、`security_notice` 三个键，没有 `schedule_list`；非空窗口（2026-11-25，3 条）才有数组。与票面一致。
2. **修前失败**：把修后的单测文件拷进未修的 `d9034af` 干净构建（`lib/` 是 `d9034af` 的原样构建）里跑，新加的空窗口用例失败（`expected 'failed' to be 'complete'`），「缺少数组但没有零计数仍判为无法解析」那条在修前就通过。
3. **修后**：同一文件 9/9；端到端的 wecom-cli 替身在零条时同样省略数组（原来恒给空数组，所以端到端测不出这个形状），全量回归见 PR 正文。

## 文件

- `wecom-cli-empty-window.txt`：真实 CLI 的键名与计数（2026-12-01 21:12 CST）。
- `new-tests-on-unfixed-build.txt`：三份新单测在未修构建上的输出；本票只看 `manticore-calendar-reader.test.mjs` 那一段，另两段属于 #298、#314。

## 边界

- 修复效果在真实账号上没有验证：空日程日的来源观察不再 `failed`、健康面 `calendar-sync` 不再因空列表置 warn，要等发版部署后在 8010 上看。隔离环境只有替身。
- `wecom calendar schedules get`（按编号核验单条）没有返回时的形状没有实测；读取器对它只做 `filter`，不受本次改动影响。

# 运行记录里「已放弃」的界面走查：证据（#346）

对应 [PR #355](https://github.com/benz-ai-x/dsh-24-PA/pull/355)（总票 #346）：原会话接不上而重新启动一次时，被放弃的那次启动在运行记录的「未执行事件」里显示为「已放弃」，可按它筛选；说明文字与 24 小时未执行的计数把它算作不计执行。走查对象是 `95d01bf` 的产品代码和本次补充的驱动脚本（基线 `main@9a76421`）。

## 怎么来的

隔离的真实宿主：官方 `@deepseek-ai/dsh@0.2.3-alpha.3` CLI、真实 Loader、SQLite 账本；模型、飞书、企微都是本地替身，不连任何真实账号。

- 账本上的两条，经产品自己的仓库层写下（不是手写 SQL）：`整理晨会纪要` 的一次启动被放弃——`worker_run.status = rejected`、`stop_reason = abandoned`，原因就是重启时写的那一句；`汇总本周待办` 的一次启动被宿主拒绝——`rejected`、`stop_reason` 为空。
- 复现（仓库根目录；先构建，跑的时候别再构建；`DSH_HOME`、`DSH_BIN` 指向官方 alpha.3）：

  ```
  node scripts/run-history-ui.mjs > /tmp/host.json        # 起隔离宿主，等它打印出 boundary
  PA24_UI_HEAD=$(git rev-parse --short HEAD) node scripts/run-history-ui-drive.mjs /tmp/host.json /tmp/walkthrough
  ```

  `host.json` 里有这个本地面板的带令牌地址，用完删掉，别放进留证。
- `report.json` 是驱动脚本的原始输出：每一屏的读数（视图是否选中、状态筛选的全部选项、每行的标题／原因／状态与色调、两条说明文字、页脚、横向溢出读数、页面背景色）、键盘走查（两次 Tab 是否到达筛选、每敲一下「已」之后的选项与列表）、空态的读数、页面报错清单；`head` 是被走查的提交，`browser` 是 Chrome 自报的版本。
- 截图（除 english-events.png 外为中文界面，Chrome 无头模式）：
  - `1440x900-light-events.png`、`1440x900-dark-events.png`、`1280x800-light-events.png`、`1920x1080-light-events.png`、`1280x800-dark-events.png`、`1920x1080-dark-events.png`。截图滚动到第二行，未执行事件的完整读数见 report.json——「24 小时未执行 2」与说明「跳过、过期、拒绝和放弃不计执行」，状态筛选「全部状态」，两行分别是「已拒绝」与「已放弃」。
  - `keyboard-1440x900-light-after.png`：键盘选到「已放弃」之后——筛选框带焦点环，列表只剩「整理晨会纪要」，状态「已放弃」，原因全文，页脚「匹配记录 1」。
  - `empty-1440x900-light.png`：选到「已跳过」（账上没有）——「当前筛选没有记录」。

## 读到什么

- 状态筛选的选项依次是 全部状态、已跳过、已拒绝、已过期、已放弃（`abandoned`）。
- 被放弃的那次：状态徽标「已放弃」，中性色；原因「宿主里没有留下这次运行的原会话。这次启动已放弃，未执行任何动作；已另行启动。」被拒绝的那次：「已拒绝」，琥珀色。
- 说明文字：「跳过、过期、拒绝和放弃不计执行」。
- 键盘：从搜索框两次 Tab 到状态筛选；每敲一下「已」依次到 已跳过 → 已拒绝 → 已过期 → 已放弃；选到「已放弃」后列表只剩被放弃的那一行，页脚「匹配记录 1」。
- 空态：选到「已跳过」时列表显示「当前筛选没有记录」，有「清除筛选」按钮。
- 三个视口、明暗两套里都没有横向溢出；页面报错 0。

## 边界

- 中文走查后将浏览器语言切到英文并重新打开同一工作区。见 `english-events.png` 及 `report.json` 的 english 段，筛选与徽标显示 Abandoned，拒绝显示 Rejected。原记录的标题和原因保持原文。
- 用浏览器端注入模拟 runs 列表加载中、HTTP 503 和离线断网。states 段分别记录加载提示和两种含上次结果可能过时提示的错误。
- 方向键与空格在无头 Chrome（macOS）里打不开下拉框的原生菜单，键盘选项是用输入首字走的；真浏览器里用方向键选选项没有验证。
- 放上账本的两条是经仓库层写的，不是真跑出来的重启。真跑出来的重启读数在 `../2026-12-10-dsh-session-resume-and-restart.jsonl`。
- `scripts/ui-chrome.mjs` 这次改为经协议模拟浏览器语言：浏览器的 `--lang=zh-CN` 在 Chrome 158 的无头页面上不再生效，面板入口按中文名找不到。

# 微信接入会话缺失：证据（#314）

对应 [#314](https://github.com/benz-ai-x/dsh-24-PA/issues/314)，结论与修法见[研究记录](../../2026-12-01-weixin-session-missing.md)。走查、单测与端到端的对象都是修复分支的 `4abf70b`（`904cf60` 修复，`07143c9`、`1c0098a`、`c46aefb`、`4abf70b` 是审查后的补齐）；全量回归见 PR #332 正文。

## 怎么来的

1. **生产只读核对**（8010，2026-12-01 20:13–20:28 东八区）。脚本经 `base64 | ssh … | node --input-type=module -` 投递、不落服务器；只读账本（`node:sqlite` 只读打开）、目录与 journal；只输出聚合计数、日期与截断的编号，不读凭据。
   - `production-store-vs-ledger.txt`：会话存储目录对照账本引用。65 个引用里 46 个缺失，按账本表分列，并按创建日分「在盘／缺失」。
   - `production-weixin-bindings.txt`：三个微信绑定的状态、时间与是否在盘（编号截到 21 个字符）。
   - `production-upgrade-1114.txt`：`home` 下各目录的创建时间、11-14 当天的服务日志（主机名已遮蔽）、盘上其他会话存储、部署目录与备份目录的清单。
   - `production-old-sessions.txt`：`/root/.dsh/sessions` 与 10-26 联合备份里的会话目录按名称前缀计数。
2. **宿主源码调研**（`dsh 0.2.3-alpha.3`，`841f76d3c519`）：`host-session-storage.md`，由只读子代理完成，每条带 `路径:行号`；本机路径已改成仓库名。
3. **测试**：`unit-tests.txt` 是 `4abf70b` 上 8 个单测文件的输出（命令记在文件头）；`weixin-e2e-wx22.txt` 是 `weixin.e2e.mjs` 在 `4abf70b` 上的输出（命令、宿主与负载读数记在文件头）；`weixin-entry-recovery-on-unfixed-build.txt` 是 `weixin-entry-recovery.test.mjs`（修复分支上的最终版本）在未修的 `d9034af` 干净构建上的输出（10 例全部失败）。
4. **电脑端走查**：`scripts/weixin-rebuild-ui.mjs` 起一个隔离的真实宿主（官方 alpha.3 CLI、SQLite；微信、飞书、模型都是本地替身），扫码绑定后停宿主、删除接入会话目录、再启动；`scripts/weixin-rebuild-ui-drive.mjs` 用无头 Chrome 走三个视口 × 明暗主题下的缺失态与重建预览，再用键盘走完预览 → 勾选 → 确认，最后走三个视口 × 明暗主题下的重建后状态。复现（仓库根目录，`DSH_HOME`、`DSH_BIN` 指向隔离环境）：

   ```sh
   node scripts/weixin-rebuild-ui.mjs > /tmp/host.json &      # 等它输出带 "boundary" 的一行
   PA24_UI_HEAD=$(git rev-parse --short HEAD) node scripts/weixin-rebuild-ui-drive.mjs /tmp/host.json /tmp/walkthrough
   ```

## 文件

- `walkthrough/report.json`：驱动脚本的原始输出——每屏的状态、提示、按钮、预览全文、溢出读数与背景色；键盘走查每一步的按键次数、是否到达、焦点环，勾选后的读数；页面报错清单；`head` 为 `4abf70b`。
- `walkthrough/missing-1440x900-light.png`、`missing-1280x800-dark.png`：会话文件缺失时的微信卡。
- `walkthrough/preview-1280x800-dark.png`、`preview-1920x1080-light.png`：重建预览（「确认应用」在勾选前禁用）。
- `walkthrough/keyboard-1440x900-light-after.png`：键盘确认之后。
- `walkthrough/rebuilt-1440x900-light.png`、`rebuilt-1920x1080-dark.png`：重新打开后的重建后状态（重建时间一行，重建按钮不再出现）。

其余截图以 `report.json` 的读数为准，没有入库。`overflow.wide` 只报告不计入判定。

## 边界

- 走查只做了中文界面（Chrome `--lang=zh-CN`），英文界面只有面板单测（`weixin-panel` 按错误类别核对英文句子）。
- 走查只覆盖「会话缺失且凭据完好」这一种状态；其余四类报错和「凭据不可用时的预览句子」只有单测。
- 生产上的数字是 2026-12-01 20:13–20:28 的读数，之后实例继续在写入。
- 11-14 当天旧会话目录被谁清掉，这些读数回答不了；再往前的 journal 已不在。
- 真实微信账号上的重建没有验证；恢复演练分类的输出在真实备份上没有跑（当前版本的演练结果仍是修前的那份 46）。

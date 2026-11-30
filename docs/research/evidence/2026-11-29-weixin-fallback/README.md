# 回退投递的电脑端走查证据

对应 [#315](https://github.com/benz-ai-x/dsh-24-PA/issues/315) 第一步（规格 2.22、故事 169、测试组 S35 里的电脑端 T20），以及 [#281](https://github.com/benz-ai-x/dsh-24-PA/issues/281) 开放后启用预览里的说明（规格 2.23）。走查对象是 `walkthrough.json` 的 `head` 所记的提交；本目录的文件在其后的提交入库，代码没有差异。

## 怎么来的

1. `scripts/weixin-fallback-ui.mjs` 起一个隔离的真实宿主（官方 `@deepseek-ai/dsh@0.2.3-alpha.2` CLI、Node 24.22.3、SQLite），微信、飞书与模型都是本地替身，不联系任何真实账号。它备好三份微信目标的计划运行：
   - **微信停用期间的结果**：原行已回退，飞书回退行已送达。
   - **结果未知由本人核对**：本人核对为未收到，投递失败，等待本人选择补投或改由飞书送达。
   - **受限且临近到期**：剩余有效期不足五分钟，不回退，留给本人处理（没有进这次走查，见「边界」）。
2. `scripts/weixin-fallback-ui-drive.mjs` 经 `scripts/ui-chrome.mjs` 用无头 Chrome（中文界面）打开面板 →「24私助工作区」，走三个状态：运行记录 → 运行抽屉的「投递」分区（已回退且回退行已送达；结果未知由本人核对），以及定时任务里该计划的「核验并启用」预览（带微信目标的计划，2026-11-30 起加走）。在 1280×800、1440×900、1920×1080 × 明暗主题下逐屏读取页面文字、按钮、横向溢出与背景色，并截图；最后只用 Tab 与回车完成一次「改由飞书送达」。

复现（仓库根目录；`DSH_HOME`、`DSH_BIN` 指向隔离环境）：

```sh
node scripts/weixin-fallback-ui.mjs > /tmp/host.json &      # 等它输出带 "boundary" 的一行
PA24_UI_HEAD=$(git rev-parse --short HEAD) node scripts/weixin-fallback-ui-drive.mjs /tmp/host.json /tmp/walkthrough
```

## 文件

驱动脚本每种视口与主题各写三张截图（`<视口>-<主题>-stoodIn.png`、`<视口>-<主题>-ownerVerified.png`、`<视口>-<主题>-enablePreview.png`）和键盘前后两张（`keyboard-1440x900-light-before.png`、`keyboard-1440x900-light-after.png`）。走查任何一步抛错都会关掉浏览器并以 1 退出。判定为 1 的情形：页面报错；横向溢出（页面或所读分区，含键盘回车后的那一屏）；键盘走查没有到达「改由飞书送达」或回车后没有出现回退行；走过的启用预览没有写明「相隔一天以上没有来信时的主动发送，还没有在真实微信上验证过」。入库时改用下面的名字，只留四张代表图。

- `walkthrough.json`：驱动脚本的原始输出（每屏的文字、按钮、状态提示、溢出、背景色；键盘走查的读数——含到达「改由飞书送达」时那个控件的文字、标签与焦点环，以及回车后的状态提示；启用预览的全文与 `stated`；页面报错清单），`head` 由驱动脚本从 `PA24_UI_HEAD` 写入；人工在前面加了 `what`、`how` 与宿主输出里的 `boundary` 一句（`host`）三项说明。`overflow.wide` 会把被滚动容器裁掉的元素也数进去，只作参考，不参与判定。
- `1440x900-light-stood-in.png`：已回退、回退行已送达的投递分区（浅色，1440×900）。
- `1280x800-dark-owner-verified.png`：待本人选择的投递分区（深色，1280×800）。
- `1440x900-light-keyboard-after.png`：键盘回车之后的投递分区。
- `1440x900-light-enable-preview.png`：带微信目标的计划的启用预览（浅色，1440×900）。

其余截图以 `walkthrough.json` 的读数为准。

## 查询计划

运行记录列表读回退行的查询（`src/repo/run-history.ts` 的 `STAND_IN_ROWS_SQL`）在 SQLite 上的查询计划，以及带 `group by` 的旧写法（第 3 轮所审的 `5b30883` 上还是它）的查询计划，连同实测环境与复现办法，记在 `query-plan.txt`：现行写法走迁移 36 的部分索引，旧写法走运行索引、要读整张计划投递表。现行写法另有一条回归测试钉住（`tests/unit/run-history.test.mjs`）。PostgreSQL 16 上空表走顺序扫描（输出也在同一文件里），没有在大表上验证；PostgreSQL 不在本 PR 的开发范围。

## 读到什么（启用预览）

六个组合里，「核验并启用」的预览都列出固定投递给主人（weixin）、微信账号、接收主人与绑定版本，并写明：发送前仍须核验账号可用性与平台条件；微信明确发不出去时同一份结果改由飞书送达并在正文开头注明；主人相隔一天以上没有来信时的主动发送，还没有在真实微信上验证过。页面报错 0，横向溢出 0。

## 边界

- 真实 dsh 宿主与真实面板代码只证明面板这一层。平台是替身，不证明真实微信或真实飞书上的发送与展示。
- 「未配置飞书主人而没有回退」的受阻状态没有进走查，由面板单测覆盖（`tests/unit/manticore-panel.test.mjs`）。「受限且临近到期」在走查脚本里备好，但走查时已过有效期，没有截图；该情形由单测与端到端覆盖。

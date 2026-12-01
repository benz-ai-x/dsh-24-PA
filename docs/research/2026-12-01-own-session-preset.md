# 自有会话被网页点名后的预设：修复核验（#297）

2026-12-01。主人指示「#297 还有什么没做的？现在做」。基线：dsh `0.2.3-alpha.3`，24私助 `0.2.3-alpha.3.1` 之上的一处修复（版本号未动，发不发版另定）。工单 [#297](https://github.com/benz-ai-x/dsh-24-PA/issues/297)；决策依据 [ADR-0001](../adr/0001-workspace-session-boundaries.md)（2026-12-01 修订）。

## 现象

dsh 网页加载时，前端会对工作区里一个空白会话发不带预设的 `session/create`，宿主据此把这个会话改成默认预设。被点到的可能是24私助自己的飞书接入会话或本地助理会话。之后：

1. 空白的接入会话被改写——下一条飞书入站前 `establishSessions()` 点名它，宿主把它改回24私助预设。这一种能自愈。
2. 接入会话有过对话之后，每条飞书入站多铸一个空白会话（`session-<uuid>`）：24私助对已开始的会话点名 `create`，宿主不复用它而是另铸一个，24私助又丢掉了返回的编号。
3. 接入会话被网页收编、又有人在网页里说了一句之后，它停在默认预设；之后的飞书入站到达模型时没有24私助的工具与身份，回答照样回飞书，不另建会话、不通知。

## 宿主契约（`0.2.3-alpha.3`，与 rc.3、alpha.2 相同）

`packages/api/session-controller/src/commands.ts` 的 `create()` 把请求交给 `agent.ts` 的 `createSession()` → `claim(named, request)`：

- 点名的会话不存在：按这个名字、按请求的预设新建。
- 存在且空白（`isBlank`：没有任何回合开始）：复用它，并把预设切成请求的预设（`reuseLive`；不在内存里的走 `agents.resume`）。这就是「空白会话被点名就改写」的来源。
- 存在但已开始：**不复用**——`createMinted()` 另铸一个新编号的空白会话并返回它，被点名的会话原样不动。
- `agent-preset/conflict` 只在宿主没有预设名册时抛（`assertPresetApplicable`）；真实部署里有名册，所以24私助原来「冲突→另建并通知」的分支是死代码。

## 在 alpha.3 上的复现

已发布的 `0.2.3-alpha.3.1`（npm 包，与 8010 所装相同），官方 `0.2.3-alpha.3` CLI，隔离实例，替身飞书与模型：`tests/e2e/owned-session-preset.e2e.mjs` 三例里两例失败、一例通过（证据 `evidence/2026-12-01-own-session-preset/before.txt`）：

| 场景 | 修前 | 修后 |
|---|---|---|
| 空白接入会话被网页点名 → 飞书入站 | 通过：原地改回，仍只有接入、本地两个会话 | 通过 |
| 接入会话有过对话 → 再来两条飞书入站 | 失败：会话从 2 个变成 3 个（多铸的空白会话） | 通过：仍是 2 个 |
| 接入会话被网页点名、有人在网页里说一句 → 飞书入站 | 失败：入站到达模型时没有 `pa24_delegate` | 通过：入站由新建的接入会话承接，旧会话原样保留，主人收到「旧会话 … 已选择其他预设，历史保留；24私助已建立新的飞书接入会话」 |

网页的请求在测试里用 `cwd` 代替 `workspaceId` 重放：宿主两者都接受，对空白会话的复用规则相同。

## 修法

`src/runtime.ts`：

- `ownedSessionPlan(kind, id)`：先 `resolveAgent` 读预设，返回三种处置。预设仍是24私助→`reuse`；会话不存在→`claim`；预设是别的：已有对话（`turn/start`）→`replace`，空白→`claim`。只有宿主自己的「不存在」（`{ error }`）算不存在，读取本身出错就让它出错。
- `settleOwnedSession(kind, current, plan, workspace, adopt)`：`reuse` 时不发 `create`；`claim` 时按原名点名一次；`replace` 时用新编号另建并 `adopt`。宿主返回的编号与点名不同时（检查与复用之间开始对话了、预设被锁）按返回的编号收编，不留下空会话。没有预设名册的宿主抛 `agent-preset/conflict` 时仍走 `replace`。
- `createOwnedSession`（运行中，每条入站前）与 `prepareOwnedSession`（激活工作区时）都走这两步；运行中替换时写入工作区状态并 `notifyOwner`，激活时替换则进 `sessionNotices`。`openLocalSession` 的既有规则不变（预设不对就另建、不通知），只共用编号与预设读取。
- 假宿主：`tests/unit/transport-activation.test.mjs` 里替身 `resolveAgent` 返回的 Agent 现在带 `header.agentPreset`、不存在的会话返回 `{ error }`（宿主契约），两条「入站半路按住」的用例改为按住对接入会话的第一次读取（原来按住 `create`——修后入站路径不再调它）；`tests/unit/workspace-activation.test.mjs`、`tests/unit/meeting-source.test.mjs` 的替身同样补齐，后者与 `workspace-activation` 的 `create` 替身返回创建的编号。新单测 `tests/unit/owned-session-preset.test.mjs` 的假宿主按上面的宿主契约建模（已开始的会话被点名就另铸），7 例覆盖：在用时不再 `create`、不铸会话；接入会话已开始且被改预设→另建、记录、通知、下一条入站走新会话；空白的接入会话、空白的本地会话被改预设→点名一次改回、不另建不通知；本地会话已开始且被改预设→不动它、另建并通知；宿主交回另一个编号→按交回的收编；没有预设名册的宿主报 `agent-preset/conflict`→仍另建并通知。

## 口径

ADR-0001 原有的一句「若原会话被用户改成其他 preset，保留历史并建立正确的新入口，不重写旧会话身份」按下面的口径执行，已记为该 ADR 的 2026-12-01 修订：

- 空白的会话（接入或本地）原地改回：其中没有主人的任何对话，不管预设是谁改的。这是修前就有的行为，保留。
- 已有对话而被改成其他预设的：原样保留，另建新会话，入站与激活路径上另建时通知主人。面板「打开」触发的另建不通知，与修前相同。

除两个缺陷本身，没有别的行为变化。

## 没有做的与边界

- **8010 上修前留下的会话没有清理**。2026-12-01 10:10 只读核对：会话存储里共 24 个会话目录，其中 `session-<uuid>` 的 5 个（11-17、11-26 两个、11-30 17:19、12-01 05:01），对应各次服务启动时铸出的那一个。前四个里 11-30 那个占 484K，不是空白——可能是网页的默认会话被人用过，不能当空白删；其余四个 8–20K。这是生产数据，删不删、删哪些由主人定。
- **微信接入会话**由 `WeixinSessions.ensure` 经宿主的 `agents.create`／`resume` 装配，并断言会话的工作区、预设与归属；预设不符时报「微信会话的工作区、预设或父子归属不符，未启用」停用，不会无工具运行。网页能否点到空白的微信会话、点到后要不要照接入会话的口径处理，没有测、没有改。
- **被替换的接入会话上在途事项**的回传目标仍是原会话（「历史保留」的既有语义）；新入站走新会话。
- **上游**：不带预设的新会话收编列了别的预设的空白会话，是可以向上游提的一条；是否提交归 #303 第 2 项（主人裁决）。

## 验证

被审查提交 `aa2a908`（`bb8288e`：`src/runtime.ts`、ADR、四个新旧单测文件、一个新端到端文件；`8340213`：记录与证据；`aa2a908`：审查第 1 轮的清偿）。证据在 [evidence/2026-12-01-own-session-preset/](evidence/2026-12-01-own-session-preset/README.md)。

- **构建**（`build.txt`）：`git archive aa2a908` 的干净导出上 `npm ci`、`npm run build`、`tsc`、`preset:check` 退出码都是 0。候选包 163 个文件、757620 字节，SHA-256 `94421bcc0265612e63a02db181e0eeb4319520c9297758ed2dc4a081f041a42c`，与已发布的 `0.2.3-alpha.3.1` 只差 `lib/runtime.js`（`tarball.txt`）。
- **全量回归**（`full-regression.txt`）：官方 `0.2.3-alpha.3` CLI，候选包为每个端到端启动的被测包；168 个文件（单元 121、端到端 47）全部通过，2295 例里 2294 过、1 既有跳过、0 失败；13:45:47 开始，用时 1574.88 秒；起跑时负载 4.78、Spotlight 工作进程 0 个。新端到端 3 例、新单测 7 例都在其中。
- **上一轮**（`full-regression-bb8288e.txt`）：`bb8288e` 上同样 168 个文件全部通过（2291 过、1 跳过，1570.13 秒）。
- **第一轮全量**（`first-full-run.txt`，提交 `f2d2f0c`，包内容与 `bb8288e` 相同）：163 过、5 失败，用时 2 小时 23 分。四个端到端文件（`f01`、`f12`、`f05`、`manticore-memory`）是启动时插件安装超出夹具 180 秒上限（`dsh plugin add 失败（exit null）`），机器安静后单独重跑各 8/8、3/3、7/7、4/4 通过（`reruns-after-first-run.txt`）；两个单测用例是 `workspace-activation` 里替身 `create` 对没按住的请求不返回编号（`unit.txt`），已改替身。
- **修前修后**（`before.txt`、`after.txt`）：新端到端在已发布包上一例通过、两例失败；修后三例通过。
- **8010 的会话存储**（`sessions-on-8010.txt`）：只读核对，见「没有做的与边界」。

# 24私助回归测试

在 `packages/24pa` 中使用包声明的 Node.js 版本，运行 `npm ci --ignore-scripts`、`npm run build`。宿主测试还需要对应版本的 dsh 和 pnpm。把 `DSH_BIN` 指向 dsh 的 CLI JavaScript 入口，默认使用同级仓库中的 `deepseek-harness/apps/cli/lib/bin.js`。

| 范围 | 命令 |
| --- | --- |
| SQLite 日常单元和宿主回归，无需 PostgreSQL 程序 | `npm run test:sqlite` |
| 只运行 SQLite 日常单元 | `npm run test:sqlite -- tests/unit` |
| SQLite 历史账本接纳、迁移回滚和恢复 | `npm run test:sqlite -- tests/unit/ledger-ownership.test.mjs tests/unit/sqlite.test.mjs tests/e2e/f12.e2e.mjs` |
| PostgreSQL 兼容回归，保留共用单元场景并在支持双后端的宿主套件使用 PostgreSQL | `npm run test:postgres` |
| PostgreSQL 历史账本与备份恢复 | `npm run test:postgres -- tests/unit/ledger-ownership.test.mjs tests/unit/repo.test.mjs tests/unit/pg-backup.test.mjs tests/e2e/f12.e2e.mjs` |

两条入口分别显式设置 `PA24_E2E_STORAGE=sqlite` 和 `PA24_E2E_STORAGE=postgres`。原有 `npm test`、`npm run test:unit` 未选择后端时仍运行双后端单元测试。运行 PostgreSQL 时将 `PA24_PG_BIN` 指向包含 `initdb`、`pg_ctl` 和 `psql` 的目录，并将该目录及 `pg_dump` 加入 `PATH`。

## 核对覆盖

在任一命令的 `--` 后添加 `--reporter=default --reporter=json --outputFile=结果文件路径`。JSON 中的 `testResults[].assertionResults[]` 按文件列出用例名及实际状态，含跳过项。可先用 `PA24_E2E_STORAGE=sqlite npx vitest list --json` 查看选中的用例，该清单不含跳过项。将 `sqlite` 换成 `postgres` 可比对兼容集合。

SQLite 日常回归保留 PostgreSQL 专项用例的跳过记录。跨版本恢复另需为 `host-upgrade.e2e.mjs` 设置 `PA24_E2E_LEGACY_DSH_BIN` 和 `PA24_E2E_LEGACY_PACKAGE`，为 `weixin-source-upgrade.e2e.mjs` 设置 `PA24_E2E_UPGRADE_FROM`。官方连接器场景依赖 `PA24_E2E_OFFICIAL_CONNECTORS`，本机语音预检依赖 python3 与 ffmpeg。缺少条件的场景按报告记录为跳过。

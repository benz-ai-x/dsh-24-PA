---
description: "24PA (24私助) is a self-hosted AI personal-assistant dsh plugin with Feishu/Lark and WeChat entries, agent skills, schedules, calendars, todos, memory, handwriting review, and WeCom integrations."
kind: "package-bundle"
---

# 24PA (24私助) plugin package

**English** | [中文](README.zh.md) | [GitHub](https://github.com/benz-ai-x/dsh-24-PA) | [Releases](https://github.com/benz-ai-x/dsh-24-PA/releases)

[![npm version](https://img.shields.io/npm/v/%40benz-ai-x%2Fdsh-24pa?label=npm)](https://www.npmjs.com/package/@benz-ai-x/dsh-24pa)
[![GitHub release](https://img.shields.io/github/v/release/benz-ai-x/dsh-24-PA?label=release)](https://github.com/benz-ai-x/dsh-24-PA/releases/latest)
[![Node.js](https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-43853d)](package.json)
[![dsh baseline](https://img.shields.io/badge/dsh-0.3.0--rc.1-3451b2)](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/research/dsh-0.3.0-rc.1-适配核验.md)

`@benz-ai-x/dsh-24pa` adds the「24私助」preset, business tools, a durable ledger, a desktop workspace, and platform adapters to [dsh](https://github.com/deepseek-ai/deepseek-harness). Models provide structured understanding; business code verifies permissions, scope, and actual objects. Actions that need the owner's confirmation wait for it.

The current release is **0.3.0-rc.1.2**, supporting dsh `0.3.0-rc.1` and Node.js `^24.22.3 || >=26.13.1`. The first half of this document covers installation and use; the second half covers recovery, implementation, and maintenance.

## Capabilities and interface

The desktop home summarizes near-term priorities, today's schedule, important todos, and run status. Sixteen cards in four groups provide the management surface:

| Group | Cards |
| --- | --- |
| Work & plans | Skill management, Scheduled tasks, Calendar, Todos, Run history |
| Knowledge & materials | Handwriting review, Structured memory |
| Connections & setup | Feishu connection, WeCom connection, QwenNote minutes, Feishu Wiki, Workspace & config, Parameters |
| Operations & maintenance | Full-app health checks, Models & budgets, Ledger & backups |

- Skills have complete package trees, immutable versions, trials, linked plans, and rollback. Plans separately store timing, parameters, authorized targets, and delivery choices.
- Calendars and todos read registered sources and create, update, or cancel original platform objects. Run history separates business results from notification receipts.
- Note-content approval, candidate-action authorization, and memory confirmation are independent. Native Feishu or WeCom calendar events own clock reminders; the ledger keeps backup records.
- Twenty-two manual pages remain available through **View & adjust**. 24PA-owned panels and chat drafts support Chinese and English; interface acceptance targets desktop computers.
- Ordinary browsing reads saved observations. Platform verification, model interpretation, trials, sample deliveries, and schedule activation each require an explicit action.

## Installation and upgrades

Requirements: Node.js `^24.22.3 || >=26.13.1`, dsh `0.3.0-rc.1`, and pnpm on PATH. The default SQLite ledger needs no database service. Feishu and WeCom CLIs come from the official host plugins `@deepseek-ai/dsh-feishu` and `@deepseek-ai/dsh-wecom`; do not install `lark-cli` or `wecom-cli` separately on the server.

When upgrading from `0.2.3-alpha.2.1` or earlier, install the official connectors first and remove legacy bare settings such as `larkCliBin: lark-cli` or `wecomCliBin: wecom-cli` from the 24PA plugin row.

<a id="installing-the-bundle"></a>
### Install the current release

```sh
npm install -g @deepseek-ai/dsh@0.3.0-rc.1

# A new profile with a custom <name>: do the three steps of stage 3 in the initialization guide first (create the profile from the web template, approve the protobufjs build, then add)
dsh plugin --profile <name> add --save-exact @benz-ai-x/dsh-24pa@0.3.0-rc.1.2 --registry=https://registry.npmjs.org

# The official Feishu plugin, needed before Feishu is connected; it also has a pnpm build approval (stage 3 of the initialization guide)
dsh plugin --profile <name> add --save-exact @deepseek-ai/dsh-feishu@0.3.0-rc.1 --registry=https://registry.npmjs.org
```

Use the same `DSH_HOME` for installation and startup, restart the same Profile, and choose the「24私助」preset. For a new instance, follow the [initialization guide](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/24PA-初始化指南.md) to prepare the isolated directory, Profile, launch script, and demo verification. Then tell the local assistant「帮我接通飞书」or use the bundled [Feishu setup guide](feishu-setup.md).

To remove the bundle, run `dsh plugin --profile <name> remove @benz-ai-x/dsh-24pa` with the same `DSH_HOME`. Removal takes effect on the next Profile start; existing workspaces, sessions, and PostgreSQL data remain.

Stop the host before upgrading and take a joint backup of the ledger, workspace, Profile, and native sessions. Verify an isolated restore first. Keep the original workspace, storage declaration, and operating mode. Upgrading from `0.3.0-rc.1.1` to the current `.2` release migrates SQLite from schema 39 to 42; the current source's latest schema is 46. Roll back the matching code, ledger, workspace, and sessions together. See [upgrades and health checks](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/24PA-初始化指南.md#升级与健康检查).

<details>
<summary><strong>Using an older dsh host?</strong> Recommended version pins</summary>

24PA versions follow `<dsh baseline>.<serial>`; npm dist-tags track baselines.

| dsh host | 24PA package |
| --- | --- |
| `0.3.0-rc.1` | `0.3.0-rc.1.2` (current release) |
| `0.3.0-alpha.1` | `0.3.0-alpha.1.1` |
| `0.2.3-alpha.3` | `0.2.3-alpha.3.4` (line frozen here) |
| `0.2.3-alpha.2` | `0.2.3-alpha.2.2` (line frozen here) |
| `0.2.2-rc.3` | `0.2.2-rc.3.1` (line frozen here) |
| `0.2.2-rc.1` | `0.2.2-rc.1.8` (line frozen here) |
| `0.2.1-rc.5` | `0.2.1-rc.5.8` (line frozen here) |
| `0.2.1-rc.4` | `0.2.1-rc.4.2` (line frozen here) |
| `0.2.1-rc.3` | `0.2.1-rc.3.2` (line frozen here) |
| `0.2.1-rc.2` | `0.2.1-rc.2.9` (line frozen here) |
| `0.2.1-rc.1` | `0.2.1-rc.1.2` (line frozen here) |
| `0.2.1-alpha.2` – `0.2.1-alpha.5` | `0.2.1-alpha.5.1` (line frozen here) |
| `0.2.1-alpha.1` | `0.2.1-alpha.1.6` |
| `0.2.0-rc.2` | `0.2.0-rc.2.3` (line frozen here), plus the two schedule companions described in the [initialization guide](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/24PA-初始化指南.md) |

DSH `0.2.2-rc.4`, `0.2.2-rc.5` and `0.2.3-alpha.4` have no matching 24PA release.

</details>

<a id="use-this-package"></a>
## Use this package

### Configuration and secrets

The single JSON block in the workspace `AGENTS.md` stores non-secret configuration and environment-variable references, revalidated on reload. Invalid input never replaces the effective configuration. Secrets live in the server environment or the workspace's private `.24pa/secrets.json` store (mode `0600`); environment values take precedence. Secret values do not enter prompts or backups.

| Environment variable | Purpose |
| --- | --- |
| `PA24_WORKSPACE` | Absolute workspace directory bound on first start, or select one in the panel or dsh settings. |
| `PA24_ROUTER_WORKSPACES` | Comma-separated SQLite workspace IDs for an authorized pilot, from `workspaceId` in `.24pa/ledger-identity.json`. When set, this overrides the old process switch; an empty list selects no workspace. |
| `PA24_ROUTER_ENTRY` | Off by default. Without the workspace list, enables the legacy routing test path for an entire isolated host. |
| `PA24_PG_DSN` | Connection string for an existing PostgreSQL deployment; the ledger uses an isolated `pa24` schema. |
| `PA24_FEISHU_APP_ID` / `PA24_FEISHU_APP_SECRET` | Feishu custom-app credentials for `feishu` mode. |

| Configuration group | `AGENTS.md` fields and behavior |
| --- | --- |
| Basics and storage | `mode` (`demo` / `feishu`), `storage` (default `sqlite`, using `data/pa24.db` in the workspace), `larkProfile`, `ownerOpenId`, `timeZone`, `appIdEnv` / `appSecretEnv` / `pgDsnEnv`. An external database is needed only for an explicit `postgres` selection. |
| Sources and channels | `folderToken`, `wikiNodeToken`, `tasklistId`, `calendarId`, `calendarChannel` / `todoChannel` / `notifyChannel` (`feishu` / `wecom`), and the authoritative `sources` registry. WeCom handles calendars, todos, and one-way notifications, with no inbound chat. |
| Execution and models | `maxWorkers`, `enabledWorkers`, `workerModels`, and `extraBusinessSkills` (workspace business Skills allowed in model-driven runs). Review and save model, budget, and voice parameters in **Parameters**. |
| Voice | `tts`: `engine` (`none` / `melo` / `volcengine`), `voice`, `volcKeyEnv`, and `meloDir`. |
| Local extensions | `extraLocalTools`: `subagent_codex`, `subagent_claude_code`, `mcp__qwennote__*` or precise tool names, and `mcp__tencent-docs__*`. These extend local sessions only; unmounted entries are filtered and reported in health checks. |

Use the bundled [feishu-setup.md](feishu-setup.md) for Feishu access, and [wecom-setup.md](wecom-setup.md) and [weixin-setup.md](weixin-setup.md) for the other channels.

### Registered sources

Under **Parameters → Calendar & todo sources**, register personal, company, or project resources with identity, purpose, visible scope, default role, mappings, and read/write intent. Registration does not grant platform permissions. Ordinary browsing reads saved observations; explicit verification or conversational queries access the platform.

Calendar queries aggregate enabled sources. Writes resolve one explicit, mapped, or default source. Todos use the same registry and evidence model, with default roles `all`, `responsible`, `following`, `assigned`, and `creator`; an explicit role applies only to that query. Changes stay bound to the original platform object, source, and authorization. Platform todo completion and assistant work-item acceptance remain separate.

The `sources` object is authoritative. Legacy fields produce stable migration candidates only until the source editor is saved; an explicitly empty registry stays empty. Changing defaults does not rebind existing objects or plans, and removing a source does not delete remote objects or history.

### Preset and tools

- The same「24私助」preset combines standard dsh tools with `pa24-agent`. Entry, parent/child relationship, workspace, role, Skill declaration, and work mandate restrict the actual tool surface. Remote entries and Workers use business allowlists; inheriting the preset does not grant local maintenance access.
- Eight `pa24_*` business tools cover connections, coordination, work, runs, materials, and memory. Native calendars own clock reminders; `tool-schedule` is excluded from the preset.
- Codex/Claude Code delegation requires its provider and explicit `extraLocalTools` opt-in. QwenNote and Tencent Docs connect through the host's MCP/official plugin before being admitted. Tencent Docs loads on demand and needs its wildcard; start a new local session if it was connected after the session opened.
- `ralph` is available only on explicit request in local sessions. Shell, arbitrary files, minutes, configuration, secrets, and JSON memory maintenance are unavailable to remote business execution.

<a id="delegation-and-receipts"></a>
### Delegation and receipts

The original entry remains the default. For an isolated pilot, set `PA24_ROUTER_WORKSPACES` before starting DSH and select only authorized SQLite workspaces. Use `PA24_ROUTER_ENTRY=1` only for the older whole-host compatibility test when the list is absent.

In the pilot, one message can create multiple work items. Each retains its source words, routing decision, mandate, runs, and fixed delivery target. A combined receipt lists the item IDs. Quoting one result continues that item; quoting a combined receipt without a clear target prompts the owner to choose. Legacy role delegation cannot expand an item's authorization.

- Calendars and todos share the `sourceWorkActions` contract, distinguishing reads, creation, updates, completion, cancellation, and reminder capabilities. Every call rechecks the applicable source, role, and authorization; operations on existing objects also reverify the original object.
- Models can identify the owner, text, task list, calendar, and relative dates. Code interprets dates at receipt in the workspace time zone and verifies write consent. When confirmation is needed, the owner sends the complete instruction shown in the preview as a separate message.
- Multi-source queries aggregate only authorized, readable sources and report coverage gaps. Listing registrations cannot prove that a platform query succeeded.
- WeChat keeps its original binding and message references. Only eligible plan results with confirmed non-delivery can fall back to Feishu; unknown outcomes require reconciliation.
- **Check now** on the desktop inspects the original operation and object. **Retry this delivery** resends only the original eligible notification after confirmed non-delivery. Neither reruns the business action.

When the isolated message entry is enabled, `pa24/start` reports its launch steps and `pa24/delivery` covers all workspace Outbox deliveries. With the entry disabled, neither event is emitted. A missing event does not prove non-delivery. Listeners should treat outbox rows as read-only and keep message content out of logs. See [host-events.ts](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/host-events.ts) for the types.

<a id="checking-revisions-and-evidence"></a>
### Checking revisions and evidence

The local management interface uses `ontology.catalog`, `ontology.read`, and `ontology.act` for objects, relations, evidence, and authorized actions. This example uses the repository's real-host test helper and is not a standalone SDK. Read `workspaceBinding` from the current panel state again after changing workspaces.

```js
const request = (type, data = {}) => host.api('action', { type, workspaceBinding, ...data })
const { workspaceId } = await request('ontology.catalog')
const read = ref => request('ontology.read', { ref })
const plan = await read({ workspaceId, kind: 'acceptedPlan', id: 'day:Asia/Shanghai:2026-12-12' })
const first = plan.relations.find(row => row.purpose === 'contains')
if (first) console.log(await read(first.target))
```

Use the actual day and time zone, and follow `relations[].target` to preserve the original revision and selection. A plan item's `facts.delivery` distinguishes `scheduled`, `produced`, `delivered`, and `unknown`; `evidence` records sources and observation times, while `missing` lists gaps. Calendar time, a ticked task, a document revision, and actual delivery each require their own evidence.

- `daily_plan_confirm` adopts only the owner's selection in the current proposal. Relation purposes `schedules`, `fulfills`, and `context` distinguish time reservations, outcomes, and background. Evening reviews check the original adopted revision; later acceptance does not rewrite an old review.
- In the isolated entry, send a separate priorities question to pin the original workday, time zone, revision, and selected items. Quote the answer to request evidence. Items whose access has been revoked remain unknown.
- For handwriting, follow `noteVersion`, `reviewedBy`, and `hasCandidate` to inspect the content revision, review scope, and candidates. After content approval, each candidate still needs its destination, time zone, parameter fingerprint, and individual confirmation before `ontology.act` can call `executeCandidate`.
- Saving QwenNote material requires an actual read of the identified recording and explicit owner confirmation. Browsing a list does not synchronize or save recordings.
- Historical records with missing relations, purposes, or sources show those gaps. See the [objects and evidence study](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/research/24PA-第二阶段-对象与证据.md) for the interface and isolated scenarios.

<a id="backup-and-recovery"></a>
### Backup and recovery

`pa24_maintenance` provides `backup_create`, `backup_verify`, `backup_preview`, and `backup_restore_check`.

1. **Create**: collect the ledger, workspace `AGENTS.md`, `.24pa/`, `.dsh/skills/`, plugin state, and host sessions, storages, and attachments into a destination outside every source directory. `.24pa/secrets.json` and its atomic-write temporary file are excluded. Symbolic links fail the backup. If host persistence paths are overridden, configure `backupSessionsRoot`, `backupStoragesRoot`, and `backupAttachmentsRoot` in the plugin row to point to the actual directories.
2. **Verify**: check manifest coverage, file hashes, ledger ownership and relationships, then open isolated copies of the ledger and native Session provider. Missing capabilities are reported as unchecked. The current backup format is 4; format 3 remains readable, while format-2 SQLite DB/WAL collections cannot prove snapshot consistency.
3. **Drill**: preview the effects, then confirm `backup_restore_check` with its preview token and a new isolated target. An isolation marker prevents normal activation; the source workspace and backup remain unchanged.
4. **Cut over**: production recovery requires separate authorization. Reconcile credentials, remote objects, pending actions, waiting deliveries, plans, and budgets, then follow the [recovery guide](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/Manticore-备份恢复.md) for a manual cutover.

SQLite uses its native online backup operation for a self-contained consistent snapshot; existing PostgreSQL deployments use `pg_dump` and an isolated restore environment. Online files have their own capture times, so a joint backup does not promise one cross-system transaction timestamp.

Keep `.24pa/ledger-identity.json` with its ledger. Each new workspace needs its own empty ledger. After a move or restore, explicitly bind the destination and run only one writer per state directory. If ownership is unclear, inspect an isolated copy rather than clearing ownership or inventing identity records.

<a id="plan-and-reminder-recovery"></a>
### Failure and upgrade recovery

- Reconcile unknown external writes or deliveries through the original operation ID, target, object, and receipt. Existing acceptance evidence permits local repair without repeating the business action or notice.
- A professional Worker first tries to resume its original run and session. It can start once more under the same work item only when its first launch cannot continue and prior tool calls and platform operations are ruled out. A managed business Skill retains its original run for reconciliation.
- Only one host may write to a `$DSH_HOME/24pa` state directory at a time. Record the actual CLI, Profile, entry, and storage before upgrading. Roll back as a matched set and keep old and new hosts from sharing a ledger.
- The current SQLite schema is **46**, including SQLite-only increments 43–46. Existing PostgreSQL implementations and historical data compatibility remain; new development and acceptance target SQLite.
- The initialization guide maintains the release `.1` → `.2` migration from schema 39 to 42, additional source migrations, and older-version checks in one [upgrade section](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/24PA-初始化指南.md#升级与健康检查).

<a id="understand-the-implementation"></a>
## Understand the implementation

| Layer | Responsibility and representative modules |
| --- | --- |
| Interaction entries | `feishu-entry.ts` owns Feishu admission, identity checks, inbox dispatch, original references, and recovery decisions; `weixin-entry.ts` handles WeChat; `panel.ts` dispatches desktop RPC. |
| Requirement understanding | `requirement.ts`, `requirement-model.ts`, and related modules turn requests into structured actions, objects, scope, and clarification needs; business modules independently validate the result. |
| Delegation & authorization | `routing-entry.ts`, `work-router.ts`, and `work-authorization.ts` manage triggers, decisions, work items, mandates, and continuation. |
| Business modules | `source-actions.ts` defines shared calendar/todo actions; `planResultBusiness` in `plan-results.ts` owns plan settlement and notice policy; other modules own Skills, memory, materials, and work methods. |
| Shared execution | Run admission, plan scheduling, Outbox, controls, and recovery. `RunHistory.overview` / `workList` in `run-history.ts` own desktop overview and work-list reads. |
| Infrastructure & adapters | `sqlite.ts`, `repo/`, DSH Sessions and Schedules, Feishu/WeCom connectors, and secret storage. |

Runtime assembles dependencies and manages host sessions and workspace lifecycles. Feishu transport and the inbox call the same `FeishuEntry`; plan repositories persist the settlement and notice intent produced by the business module; the desktop panel no longer assembles its overview through direct repository reads. Ordinary overview and list reads do not probe platforms or add business writes.

### Source map

| File | Role |
| --- | --- |
| [`cordis.patch.yml`](cordis.patch.yml) | Generated Profile patch for the preset and host plugin. |
| [`src/index.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/index.ts) | Package entry, configuration schema, and Runtime assembly. |
| [`src/runtime.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/runtime.ts) | Host, session, workspace, and module lifecycles. |
| [`src/tools.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/tools.ts) | Tool registration, role surfaces, and permission restrictions. |
| [`src/panel.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/panel.ts) | Desktop endpoint and action dispatch. |
| [`src/feishu-entry.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/feishu-entry.ts) | Feishu inbound handling, reference continuation, and entry recovery. |
| [`src/plan-results.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/plan-results.ts) | Plan settlement, notice policy, and pre-delivery checks. |
| [`src/run-history.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/run-history.ts) | Authorized desktop read projections, history, and export. |
| [`src/db.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/db.ts) | Database interface and incremental migration list. |
| [`src/backup-restore.ts`](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/src/backup-restore.ts) | Backup verification and isolated restore checks. |

Further reading: [product specification](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/24PA-v1-SPEC.md) · [overall design](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/24PA-整体设计方案.md) · [ADR-0001](https://github.com/benz-ai-x/dsh-24-PA/blob/main/docs/adr/0001-workspace-session-boundaries.md) · [research and acceptance records](https://github.com/benz-ai-x/dsh-24-PA/tree/main/docs/research/).

<a id="known-limitations-and-deferred-work"></a>
## Known limitations and deferred work

- The management interface is desktop-only. Native platform apps retain their own behavior.
- Regression tests use controlled substitutes for external models and platforms. Real account roles, tenant/Lark-region compatibility, device reminders, QwenNote OAuth and hardware, and vendor bills require environment-specific verification.
- Handwriting recognition accuracy is not yet quantified; configure the visual route explicitly in `workerModels`.
- WeCom calendar reads currently use the authorized scope and a ±30-day window. Named calendar containers, complete organizer evidence, invitations, and personal-reminder editing remain adapter gaps and are reported explicitly.
- Model and budget reporting covers managed Skills and ordinary work items, excluding free chat, external CLI delegation, TTS, and pre-upgrade requests. Estimates are not vendor bills.
- Hosts on the 0.2.0 release line need the matching schedule companions for plan service, as shown in the version table and initialization guide.
- Backup verification and an isolated restore drill do not establish production recovery; a cutover needs independent reconciliation and authorization.

### Maintainers

From `packages/24pa`, run:

```sh
npm ci
npm run build -- --noUnusedLocals --noUnusedParameters
npm run preset:check
node --check client.js
node ../../scripts/check-readmes.mjs
npm run test:sqlite
```

`cordis.patch.yml` is generated by `scripts/sync-preset.mjs` from the pinned dsh standard preset. Change the source and run `npm run preset:sync`. To link an adjacent DSH source checkout, build it first and run `PA24_LINK_DSH=1 npm run prepare`; run `npm ci` without the flag to restore locked dependencies. See the [testing guide](https://github.com/benz-ai-x/dsh-24-PA/blob/main/packages/24pa/tests/README.md) for host selection, controlled substitutes, and full acceptance commands.

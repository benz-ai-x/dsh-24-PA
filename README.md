---
description: "24PA (24私助) is a self-hosted AI personal assistant for Feishu/Lark, built as a dsh plugin: agent skills, schedules, calendars, todos, memory, handwriting review, and WeCom integrations."
kind: "package-bundle"
---

# 24PA (24私助) — AI Personal Assistant for Feishu / Lark

**English** | [中文](README.zh.md) | [npm](https://www.npmjs.com/package/@benz-ai-x/dsh-24pa) | [Releases](https://github.com/benz-ai-x/dsh-24-PA/releases)

[![npm version](https://img.shields.io/npm/v/%40benz-ai-x%2Fdsh-24pa?label=npm)](https://www.npmjs.com/package/@benz-ai-x/dsh-24pa)
[![GitHub release](https://img.shields.io/github/v/release/benz-ai-x/dsh-24-PA?label=release)](https://github.com/benz-ai-x/dsh-24-PA/releases/latest)
[![Node.js](https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-43853d)](packages/24pa/package.json)
[![dsh baseline](https://img.shields.io/badge/dsh-0.2.3--alpha.3-3451b2)](docs/research/dsh-0.2.3-alpha.3-适配核验.md)

**From “remind me” to “prepare my week” — turn conversations into organized, reviewable action without giving up control.**

`@benz-ai-x/dsh-24pa` is a self-hosted AI personal-assistant plugin for [dsh](https://github.com/deepseek-ai/deepseek-harness). Local DSH sessions and a Feishu bot coordinate seven business workers in one owner-bound workspace; the desktop workspace adds sixteen capability cards for agent skills, scheduled tasks, calendars, todos, structured memory, handwriting review, and delivery evidence.

![24PA English desktop home showing key metrics, near-term focus, and an adopted daily plan](docs/assets/24pa-desktop-overview.en.jpg)

*English desktop interface with sample data.*

`0.2.3-alpha.3.4` changes two things. A restore drill (the backup check and the restore check) no longer fails when a session that only history refers to is missing — finished runs, a retired binding or read evidence (#336): the session step passes with a warning that says how many are missing; a session still in use that is missing keeps the step failing. When the persisted file of the WeChat access session is gone, an accepted input that has not been settled can be closed on the desktop after the owner's check, and the session can then be rebuilt (#338): closing needed the session file and rebuilding needed no unsettled input, so neither could go first. Only a missing session file is let through; a read that fails for any other reason still refuses to close. There is no schema change. The previous release, `0.2.3-alpha.3.3`, fixed three issues. The WeCom calendar sync no longer records a day without schedules as unparseable (#326), because `wecom-cli 1.3.4` omits `schedule_list` when the window is empty and the reader now reads that shape as an empty window, while any other missing array still fails. When the persisted file of the WeChat access session is missing, the entry says which session it is and what to do next, and offers a way back that keeps the binding (#314): the WeChat card states the reason by kind, and "Session rebuild" — previewed and confirmed by the owner — creates a blank session under the same binding and credentials, with no new sign-in; the earlier history of that session is gone and the card says so. A budget release that meets a Worker session the host is disposing of now waits for it to leave instead of staying "not accepted" until someone retries (#298). The ledger moved to schema 37 with one added nullable column, so back the instance up as before any upgrade. Earlier on the alpha.3 line, `0.2.3-alpha.3.2` fixed how 24PA settles its own sessions after the dsh web page names a blank one (#297), and `0.2.3-alpha.3.1` moved the host baseline to dsh `0.2.3-alpha.3` and made the four changes that follow the host ([baseline verification](docs/research/dsh-0.2.3-alpha.3-适配核验.md)); upgrade dsh to `0.2.3-alpha.3` first: older hosts cannot load this release. `0.2.3-alpha.2.2`, earlier still, made WeChat an optional delivery target for scheduled plans and moved Feishu access and the WeCom channel onto the host's official plugins; instances upgrading all the way from `0.2.3-alpha.2.1` or earlier install the official Feishu plugin first, and the remaining upgrade checks are in the [initialization guide](docs/24PA-初始化指南.md#升级与健康检查). See the [baseline verification](docs/research/dsh-0.2.3-alpha.3-适配核验.md).

This version requires Node.js `^24.22.3 || >=26.13.1` and dsh `0.2.3-alpha.3`. Older hosts must use their matching plugin version in the table below.

## Why 24PA?

- **More than a chatbot.** Move from a request to a work item, a Skill run, a platform object, and a traceable result — with schedules and follow-through built in.
- **Keep the tools you already use.** Work with original Feishu calendars, todos, documents, and notifications, plus WeCom calendars, todos, and one-way notifications — without forcing another source of truth.
- **Automation you can actually govern.** Inspect Skill packages and versions, preview permissions, separate execution from delivery, and keep human approval distinct from action authorization.
- **A personal-assistant surface that can grow.** Cards organize focused capabilities on one shared workspace and runtime, so new scenarios can be added without creating another disconnected bot.

## Card-based assistant architecture

The bundle combines one assistant preset with a host plugin. Conversational coordination and the desktop card surface share the same owner identity, role boundaries, Skill and schedule runtime, work records, storage, and delivery evidence.

![Architecture of 24PA showing local and Feishu entries, one workspace and permission boundary, sixteen capability cards, a shared runtime, and future scenario cards](docs/assets/24pa-architecture.png)

**Cards are the product's extension unit.** A new personal-assistant scenario can add a focused card while reusing the same workspace, permissions, plans, run history, and operational foundation. The sixteen solid cards below are implemented today; the dashed card is an extension direction, not a claim that this release already exposes a third-party card SDK.

## Sixteen implemented cards

Every card below is part of the current product. Ordinary browsing is read-only and does not silently start a model, create a platform object, or run a task.

### Work & plans — 5 cards

| Card | What it helps you do | Included capabilities |
| --- | --- | --- |
| **Skill management** | Turn reusable know-how into controlled assistant capabilities. | Create/import Markdown or ZIP; edit and copy; complete package tree and read-only file preview; immutable versions; linked plans; test, run, disable, roll back, delete, and download. |
| **Scheduled tasks** | Put one-off and recurring work on a persistent timeline. | Blank, preset, or copied plans; Skill parameters, fixed time zone, approved targets and delivery; occurrence preview; enable, pause, resume, run now, delete, restore, and history. |
| **Calendar** | Understand and manage schedules across registered calendars. | Today and next-event views; source filters, conflicts and query completeness; platform verification; conversation-based create/change; native reminders; original-event links. |
| **Todos** | Manage real platform work without confusing it with assistant execution. | Overdue, today and open views; multi-source aggregation; five role scopes; conversation-based create, complete, postpone, edit and cancel; original-object links and related work items. |
| **Run history** | See what ran, what resulted, and what was actually delivered. | Separate executions, work items and unexecuted events; filters and export; diagnostics and reconciliation; retry delivery or rerun; supplement, stop, continue and accept work items. |

### Knowledge & materials — 2 cards

| Card | What it helps you do | Included capabilities |
| --- | --- | --- |
| **Handwriting review** | Turn handwritten material into reviewable content and explicitly authorized next actions. | Source comparison, draft editing, version publishing and diffs; Feishu review entry; verification and resend; candidate actions remain separate from content approval. |
| **Structured memory** | Keep long-term facts, preferences and decisions traceable. | Full text, sources, confirmation evidence, scope, validity, conflicts and revisions; query/filter; local create, edit, deactivate, delete, restore and undo; JSON remains the editable authority. |

### Connections & setup — 6 cards

| Card | What it helps you do | Included capabilities |
| --- | --- | --- |
| **Feishu connection** | Know whether the owner, app and required capabilities are really connected. | Owner, CLI, app and profile identity evidence; send/receive, review callback and resource checks; read-only diagnostics, explicitly triggered tests, cleanup and configuration links. |
| **WeCom connection** | Operate selected WeCom resources without adding another inbound bot. | Separate calendar, todo and one-way push evidence; identity and authorization checks; renewal, independent tests and configuration links; no inbound chat. |
| **QwenNote minutes** | Use recordings and meeting notes as traceable source material. | Local-only, on-demand list/transcript/minutes reading; connection evidence; source-backed summaries and candidate actions that still require review and authorization. |
| **Feishu Wiki** | Choose where memos and handwriting-review documents belong. | Destination, node, permission and related-document checks; configure, verify and open; save through material workflows without moving old documents or silently changing destinations. |
| **Workspace & config** | Keep each owner's rules, data and sessions attached to the right workspace. | Directory and binding status, configuration source, effective version and differences; bind, switch, reload, inspect effective config and enter parameter editing; failed reloads keep the current environment. |
| **Parameters** | Change everyday behavior through one controlled configuration surface. | Business parameters, source mappings, model routes, voice and budget settings; edit, validate, save, reset and locate errors; write-only secrets and separate saved/effective feedback. |

### Operations & maintenance — 3 cards

| Card | What it helps you do | Included capabilities |
| --- | --- | --- |
| **Full-app health checks** | Find what needs attention before it blocks work. | Module status, evidence time and scope, impact and next steps; full or per-module read-only checks; distinguish disabled, unchecked, unverified and failed states; diagnostics and repair links. |
| **Models & budgets** | Understand model consumption and stop new managed requests at explicit limits. | Actual model routes, token/request usage and pricing evidence; daily/monthly limits and warning thresholds; one-run permit after review; unknown cost is never reported as zero. |
| **Ledger & backups** | Protect the state needed for recovery and prove what was checked. | SQLite/PostgreSQL status; create backups, inspect manifests and verify real copies; isolated restore checks; secrets excluded; restore drills remain separate from authorized production cutover. |

See the [Manticore delivery and acceptance record](docs/planning/24PA-Manticore-交付验收.md) for module ownership and verification evidence.

## Inside the workspace

| Skill package management | Auditable run history |
| --- | --- |
| ![English Skill management showing a package directory and read-only file preview](docs/assets/24pa-skill-management.en.jpg) | ![English run history separating execution status from delivery status](docs/assets/24pa-run-history.en.jpg) |

## Quick start

### Requirements

- Node.js `^24.22.3 || >=26.13.1` (the default SQLite ledger uses built-in `node:sqlite`).
- dsh `0.2.3-alpha.3` for the current release line.
- pnpm on PATH: `dsh plugin` runs the pnpm it finds there and does not embed one.
- The CLIs behind Feishu access and the WeCom channel come from the host's official plugins. Before connecting Feishu, install the Feishu plugin (`@deepseek-ai/dsh-feishu`) on the host's Plugins page, and add the WeCom plugin (`@deepseek-ai/dsh-wecom`) when WeCom is used; 24PA no longer asks for `lark-cli` or `wecom-cli` to be installed on the server. Instances upgrading from `0.2.3-alpha.2.1` or earlier install the official plugin first; a bare name still in the 24PA plugin row, such as `larkCliBin: lark-cli`, is refused — remove it to use the CLI the official plugin provides.
- No Feishu credentials are needed for the initial demo. PostgreSQL is optional.

### Install the current release

```sh
npm install -g @deepseek-ai/dsh@0.2.3-alpha.3

# A new profile with a custom <name>: do the three steps of stage 3 in the initialization guide first (create the profile from the web template, approve the protobufjs build, then add)
dsh plugin --profile <name> add @benz-ai-x/dsh-24pa@0.2.3-alpha.3.4 --registry=https://registry.npmjs.org

# The official Feishu plugin, needed before Feishu is connected; it also has a pnpm build approval (stage 3 of the initialization guide)
dsh plugin --profile <name> add @deepseek-ai/dsh-feishu --registry=https://registry.npmjs.org
```

Restart the same Profile, open the 24PA workspace, and choose the「24私助」preset. Installation and startup must use the same `DSH_HOME`; the official npm registry is recommended because some mirrors lag behind.

**Setting up a new instance?** Follow the [step-by-step initialization guide](docs/24PA-初始化指南.md) for the isolated instance directory, workspace, launch script, expected pnpm build approval, token URL, and demo verification. After the demo works, tell the local assistant「帮我接通飞书」or use the bundled [Feishu setup guide](packages/24pa/feishu-setup.md).

<details>
<summary><strong>Using an older dsh host?</strong> Recommended version pins</summary>

24PA versions follow `<dsh baseline>.<serial>`. Use the release line matching your host instead of installing the newest package everywhere.

| dsh host | 24PA package |
| --- | --- |
| `0.2.3-alpha.3` | `0.2.3-alpha.3.4` (current release) |
| `0.2.3-alpha.2` | `0.2.3-alpha.2.2` (line frozen here) |
| `0.2.2-rc.3` | `0.2.2-rc.3.1` (line frozen here) |
| `0.2.2-rc.1` | `0.2.2-rc.1.8` (line frozen here) |
| `0.2.1-rc.5` | `0.2.1-rc.5.8` (line frozen here) |
| `0.2.1-rc.4` | `0.2.1-rc.4.2` |
| `0.2.1-rc.3` | `0.2.1-rc.3.2` |
| `0.2.1-rc.2` | `0.2.1-rc.2.9` |
| `0.2.1-rc.1` | `0.2.1-rc.1.2` |
| `0.2.1-alpha.2` – `0.2.1-alpha.5` | `0.2.1-alpha.5.1` |
| `0.2.1-alpha.1` | `0.2.1-alpha.1.6` |
| `0.2.0-rc.2` | `0.2.0-rc.2.3`, plus the two schedule companions described in the [initialization guide](docs/24PA-初始化指南.md) |

`0.2.2-rc.4` and `0.2.2-rc.5` have no matching 24PA version.

</details>

## Handling several requests in one message

The new entry is available for isolated testing in this checkout. Start the host with `PA24_ROUTER_ENTRY=1` to route verified Feishu text messages from the owner through it. The existing entry remains the default.

Try “Check tomorrow afternoon’s calendar and list my tasks due today.” When `pa24_route` accepts both items in the same turn, 24PA sends one receipt with two IDs, followed by separate results. If the compatibility tool also accepts an item, the Lead writes the reply. Reply to the combined receipt with “Only after 3 pm”. 24PA asks which item you mean before forwarding the original follow-up to the selected Worker.

On both paths, 24PA tries to resume a professional Worker in its original session after a restart. It can start the work once more only when the session cannot continue and the evidence rules out prior execution. If the outcome is unclear, open the original item in the desktop run history. See [delegation and receipts](packages/24pa/README.md#delegation-and-receipts) for the verification and delivery controls.

### Checking a commitment or note approval

In the isolated workspace above, adopt today's plan and ask “Was the first item I accepted today just scheduled, or has it been delivered?” Quote the result and ask “Which record supports that?” 24PA checks the original accepted revision. A one-hour calendar event proves the time was reserved. Delivery needs evidence from the review against the expected outcome.

Approving a handwritten note leaves each proposed action pending separate consent. The [desktop plugin interface](packages/24pa/README.md#checking-revisions-and-evidence) shows the approved revision, review scope and individual authorizations. These features apply to the SQLite source checkout.

## Architecture and safeguards

- **One preset, role-specific permissions.** Local sessions can use the standard coding toolset; Feishu entry sessions and business workers receive business-only allowlists. Managed Skill runs use their saved package and permission snapshots.
- **Local-first ledger.** SQLite is the zero-service default at `data/pa24.db` in the workspace; explicitly configured PostgreSQL is also supported. Durable inbox/outbox records preserve origin and delivery targets.
- **No blind replay of external writes.** An unknown platform result is reconciled against the original object before any retry. A successful action is not repeated merely to repair a local record or delivery.
- **Secrets stay out of prompts and backups.** Use server environment values or the write-only workspace secret store (`.24pa/secrets.json`, mode `0600`); environment values take precedence. `AGENTS.md` stores rules and non-secret configuration.
- **Review is not execution.** Approving a handwriting version does not execute its candidate actions. Notes, documents, minutes, web content, and subagent replies are material, not authorization.
- **Calendar-native clock reminders.** Feishu or WeCom owns the native alert; the ledger keeps backup and reconciliation records. Actual device delivery still depends on the platform and verified account configuration.

Read the [package reference](packages/24pa/README.md) for configuration fields, storage ownership, failure recovery, permission details, and the source map.

## Documentation

- [Initialization guide](docs/24PA-初始化指南.md) — new instance, demo verification, optional PostgreSQL, voice, and QwenNote setup.
- [Feishu setup](packages/24pa/feishu-setup.md) and [WeCom setup](packages/24pa/wecom-setup.md) — authoritative connection workflows.
- [Manticore backup and recovery](docs/Manticore-备份恢复.md) — verification, isolated restore drills, and manual cutover boundaries.
- [Product specification](docs/24PA-v1-SPEC.md) and [overall design](docs/24PA-整体设计方案.md) — behavior, flows, and trade-offs.
- [ADR-0001](docs/adr/0001-workspace-session-boundaries.md) — workspace, session, and permission boundaries.
- [GitHub Issues](https://github.com/benz-ai-x/dsh-24-PA/issues) — questions, bug reports, and delivery tracking.

## Known boundaries

- The desktop management UI is not a mobile-responsive product. Native Feishu and WeCom apps retain their own platform behavior.
- Real-account permissions, broader tenant/Lark-region compatibility, actual device reminder delivery, QwenNote OAuth and recording-card transcripts, and source verification require environment-specific verification.
- Model usage, prices, and budget estimates are not vendor bills. Reconcile actual provider usage and billing differences; budgets do not promise an exact invoice cap.
- Handwriting recognition accuracy is not yet quantified; the visual model route must be configured explicitly.
- Backup verification and an isolated restore check do not prove production recovery. Credentials, remote objects, pending actions, deliveries, plans, and budgets must be reconciled before a separately authorized cutover.
- External Codex/Claude Code delegation, QwenNote tools and the official Tencent Docs plugin's tools require their providers and explicit workspace opt-in; they are not silently enabled.

## FAQ

### Does 24PA require PostgreSQL?

No. SQLite is the default and needs no separate database service. PostgreSQL remains an explicit option for existing or preferred deployments.

### Can I customize routines without changing plugin code?

Yes. Use built-in or workspace Skills and scheduled tasks. Markdown files under `.dsh/skills/` are hot-reloaded; managed packages add versioning, review, execution, and rollback controls.

### Do clock reminders need the model or 24PA host to stay online?

They are written to the native calendar with an alert, so the model is not the reminder engine. Platform acceptance, device delivery, and read status are different facts; 24PA does not claim one proves another.

---

Package: [`@benz-ai-x/dsh-24pa`](https://www.npmjs.com/package/@benz-ai-x/dsh-24pa) · Current release: [`v0.2.3-alpha.3.4`](docs/research/2026-12-02-release-0.2.3-alpha.3.4.md)

## Everyday work methods

Confirm 1–3 near-term outcomes in chat, then ask 24PA to plan your day. Proposals explain priorities, next actions, and tradeoffs. An adopted plan remains available for the evening review; Home shows the same records and provides reviewable chat drafts. Clear small requests proceed directly; consequential tradeoffs prompt a discussion.

The `daily-planning` and `daily-review` agent Skills use the model. Run them on demand or explicitly enable a schedule. In workspace settings, enable the Skill worker and calendar or digest role, and add the selected names to the business Skill allowlist. Existing digest templates are retained. Adopting a daily plan does not create calendar events; time blocks require separate explicit adoption.

The intelligent morning brief starts with how to organize today, connecting prior progress, calendar commitments, deadlines and up to three proposed outcomes. **Scheduled tasks → Morning preset** selects `daily-planning` and states that it uses the model. Leave the work date blank to use the scheduled occurrence date. Yesterday's review is paired with its original adopted plan revision; missing records or older reviews keep their actual dates.

Chat and the panel manage the same plan: view it, change timing, pause/resume, or change per-plan voice. Chat previews creation, resumption and settings changes; reply with the displayed “Confirm plan …” text to apply them. Select the intended plan when several match, or explicitly request another plan. In the panel, use **Adjust timing and voice**, preview, and confirm. Legacy plans support these operations without migration, retaining their time zone, weekdays, skill, voice and history. Execution and delivery have separate statuses.

Existing template plans remain unchanged. Pause a managed plan, choose **Use intelligent morning brief**, preview and save, then **Verify new skill and enable**. Confirm the updated capabilities and delivery target while retaining the same plan, timing, time zone, channel and history. Legacy digest plans first use their original skill for migration, then follow the same switch. Saving a proposal does not adopt it or change external calendar events or tasks.

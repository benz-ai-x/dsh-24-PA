---
description: "24PA (24私助) is a self-hosted AI personal assistant for Feishu/Lark, built as a dsh plugin: agent skills, schedules, calendars, todos, memory, handwriting review, and WeCom integrations."
kind: "package-bundle"
---

# 24PA (24私助) — AI Personal Assistant for Feishu / Lark

**English** | [中文](README.zh.md) | [npm](https://www.npmjs.com/package/@benz-ai-x/dsh-24pa) | [Releases](https://github.com/benz-ai-x/dsh-24-PA/releases)

[![npm version](https://img.shields.io/npm/v/%40benz-ai-x%2Fdsh-24pa?label=npm)](https://www.npmjs.com/package/@benz-ai-x/dsh-24pa)
[![GitHub release](https://img.shields.io/github/v/release/benz-ai-x/dsh-24-PA?label=release)](https://github.com/benz-ai-x/dsh-24-PA/releases/latest)
[![Node.js](https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-43853d)](packages/24pa/package.json)
[![dsh baseline](https://img.shields.io/badge/dsh-0.3.0--rc.1-3451b2)](docs/research/dsh-0.3.0-rc.1-适配核验.md)

**From “remind me” to “prepare my week” — turn conversations into organized, reviewable action without giving up control.**

`@benz-ai-x/dsh-24pa` is a self-hosted AI personal-assistant plugin for [dsh](https://github.com/deepseek-ai/deepseek-harness). Local DSH sessions and a Feishu bot coordinate seven business workers in one owner-bound workspace; the desktop workspace adds sixteen capability cards for agent skills, scheduled tasks, calendars, todos, structured memory, handwriting review, and delivery evidence.

![24PA English desktop home showing key metrics, near-term focus, and an adopted daily plan](docs/assets/24pa-desktop-overview.en.jpg)

*English desktop interface with sample data.*

**0.3.0-rc.1.2** supports DSH `0.3.0-rc.1`. Pick a goal in Quick start, confirm your dedicated folder, then open a chat. Existing users keep their workspace and can open app connections or advanced settings as needed.

Before upgrading, stop the instance, back up the ledger and workspace together, and verify an isolated restore. On DSH `0.3.0-rc.1`, update 24PA and keep compatible extensions in place. If changing the host version, align all extensions with the target host. The first startup migrates SQLite from schema 39 to 42 and preserves the current routing configuration. Keep the original profile, workspace and operating mode. See the [upgrade guide](docs/24PA-初始化指南.md#升级与健康检查) and [compatibility checks](docs/research/dsh-0.3.0-rc.1-适配核验.md).

This version requires Node.js `^24.22.3 || >=26.13.1` and dsh `0.3.0-rc.1`. Older hosts must use their matching plugin version in the table below.

## Delegate from the desktop workspace in a source build

Submitting a request or describing a new app sends your words and any necessary revision context to the default DSH model. This counts toward your workspace budget. Review the accounts, data sources, timing and destination for each report. Confirm and prepare saves local steps and drafts only. If the model or budget is unavailable, keep your input for a retry or use View and adjust to continue manually.

In a desktop SQLite workspace, try “Check today's WeCom calendar without Feishu.” Verify your WeCom account, organization and bot. Confirm a single read to see the scope and results in the original request. You can defer other steps and resume them from Request progress.

Open **Apps** to try the built-in morning brief or enter “Every Friday at 5 pm, summarize this week's calendar and tasks in a weekly report and send it to me on Feishu.” Review the personal skill's inputs, steps and output before saving. Trials use the model and keep results in the workspace. Scheduling starts off. Once you confirm a schedule, use **Tasks and runs** to filter by app and inspect runs and receipts. Sending the first sample briefing requires separate confirmation.

Open **24PA Workspace** in the DSH sidebar. Confirm a dedicated folder on first use. Try “Schedule a product discussion tomorrow from 14:00 to 14:30 and an editorial meeting from 16:00 to 16:30. Add a todo to prepare the outline.” Samples fill an editable draft. Enter submits it and Shift + Enter adds a line.

- Ask to move a meeting by half an hour, compare the original and proposed times, and choose the second option. Undo locally or open **View & adjust** to redo. Review the effects before reversing a batch.
- **My agenda** distinguishes local drafts from platform results. Check connections for missing components, identity checks and permissions. Sign in through the official connector and confirm the intended destination before syncing. Enabling a brief has a separate confirmation.
- **Auto review** shows the current DSH session mode and tool receipts. Check accepted changes against the original object. Local undo cannot recall a delivered message.
- These features apply to a source build. Back up the ledger, workspace and host sessions together before the first startup migrates SQLite to schema 45. The published release has its own upgrade steps below.

## Why 24PA?

- **More than a chatbot.** Move from a request to a work item, a Skill run, a platform object, and a traceable result — with schedules and follow-through built in.
- **Keep the tools you already use.** Work with original Feishu calendars, todos, documents, and notifications, plus WeCom calendars, todos, and one-way notifications — without forcing another source of truth.
- **Automation you can actually govern.** Inspect Skill packages and versions, preview permissions, separate execution from delivery, and keep human approval distinct from action authorization.
- **A personal-assistant surface that can grow.** Cards organize focused capabilities on one shared workspace and runtime, so new scenarios can be added without creating another disconnected bot.

## Start with one task

- **First visit** · Choose a goal, confirm the dedicated folder and open local chat. Opening chat leaves the example unsent.
- **App connections** · Sign in through the host's Feishu plugin, verify the owner and choose a calendar, task list and folder by name. Confirm creation, changes to the destination and activation separately. An existing wiki still takes priority for notes. Check and renew WeCom calendar and task access independently.
- **Daily use** · Start with today's schedule and pending decisions. Use Set up by goal to resume a choice, review an existing schedule or preview a new one. In local chat, ask to connect WeCom or receive an 8 am brief. Check sources, time and delivery before confirming. The original management cards remain available.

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
- dsh `0.3.0-rc.1` for the current release line.
- pnpm on PATH: `dsh plugin` runs the pnpm it finds there and does not embed one.
- The CLIs behind Feishu access and the WeCom channel come from the host's official plugins. Before connecting Feishu, install the Feishu plugin (`@deepseek-ai/dsh-feishu`) on the host's Plugins page, and add the WeCom plugin (`@deepseek-ai/dsh-wecom`) when WeCom is used; 24PA no longer asks for `lark-cli` or `wecom-cli` to be installed on the server. Instances upgrading from `0.2.3-alpha.2.1` or earlier install the official plugin first; a bare name still in the 24PA plugin row, such as `larkCliBin: lark-cli`, is refused — remove it to use the CLI the official plugin provides.
- No Feishu credentials are needed for the initial demo. PostgreSQL is optional.

### Install the current release

```sh
npm install -g @deepseek-ai/dsh@0.3.0-rc.1

# A new profile with a custom <name>: do the three steps of stage 3 in the initialization guide first (create the profile from the web template, approve the protobufjs build, then add)
dsh plugin --profile <name> add --save-exact @benz-ai-x/dsh-24pa@0.3.0-rc.1.2 --registry=https://registry.npmjs.org

# The official Feishu plugin, needed before Feishu is connected; it also has a pnpm build approval (stage 3 of the initialization guide)
dsh plugin --profile <name> add --save-exact @deepseek-ai/dsh-feishu@0.3.0-rc.1 --registry=https://registry.npmjs.org
```

Restart the same Profile, open the 24PA workspace, and choose the「24私助」preset. Installation and startup must use the same `DSH_HOME`; the official npm registry is recommended because some mirrors lag behind.

**Setting up a new instance?** Follow the [step-by-step initialization guide](docs/24PA-初始化指南.md) for the isolated instance directory, workspace, launch script, expected pnpm build approval, token URL, and demo verification. After the demo works, tell the local assistant「帮我接通飞书」or use the bundled [Feishu setup guide](packages/24pa/feishu-setup.md).

<details>
<summary><strong>Using an older dsh host?</strong> Recommended version pins</summary>

24PA versions follow `<dsh baseline>.<serial>`. Use the release line matching your host instead of installing the newest package everywhere.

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
| `0.2.0-rc.2` | `0.2.0-rc.2.3` (line frozen here), plus the two schedule companions described in the [initialization guide](docs/24PA-初始化指南.md) |

DSH `0.2.2-rc.4`, `0.2.2-rc.5` and `0.2.3-alpha.4` have no matching 24PA release.

</details>

## Handling several requests in one message

The original entry remains the default. In an authorized SQLite pilot, set `PA24_ROUTER_WORKSPACES` to the workspace IDs to enable follow-ups by receipt number. Without a list, `PA24_ROUTER_ENTRY=1` retains its previous host-wide behavior for isolated tests. Production routing remains unchanged.

Try “Check tomorrow afternoon’s calendar and list my tasks due today.” When `pa24_route` accepts both items in the same turn, 24PA sends one receipt with two IDs, followed by separate results. If the compatibility tool also accepts an item, the Lead writes the reply. Reply to the combined receipt with “Only after 3 pm”. 24PA asks which item you mean before forwarding the original follow-up to the selected Worker.

On both paths, 24PA tries to resume a professional Worker in its original session after a restart. It can start the work once more only when the session cannot continue and the evidence rules out prior execution. If the outcome is unclear, open the original item in the desktop run history. See [delegation and receipts](packages/24pa/README.md#delegation-and-receipts) for the verification and delivery controls.

### Checking a commitment or note approval

In the isolated workspace above, adopt today's plan and ask the owner's Feishu entry “Have I completed my top three priorities today?” 24PA checks the one to three items you selected. Quote the result and ask “Which record supports that?” The reply uses the original selection even after midnight or a revision. To check only the first item, ask “Was the first item I accepted today just scheduled, or has it been delivered?”

A calendar event shows time reserved. A ticked task shows task status. Look for the document revision, submission and acceptance for each outcome. The reply explains any missing evidence. Moving work to tomorrow still requires your confirmation.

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

Package: [`@benz-ai-x/dsh-24pa`](https://www.npmjs.com/package/@benz-ai-x/dsh-24pa) · Current release: [`v0.3.0-rc.1.2`](https://github.com/benz-ai-x/dsh-24-PA/releases/tag/v0.3.0-rc.1.2)

## Everyday work methods

Confirm 1–3 near-term outcomes in chat, then ask 24PA to plan your day. Proposals explain priorities, next actions, and tradeoffs. An adopted plan remains available for the evening review; Home shows the same records and provides reviewable chat drafts. Clear small requests proceed directly; consequential tradeoffs prompt a discussion.

The `daily-planning` and `daily-review` agent Skills use the model. Run them on demand or explicitly enable a schedule. In workspace settings, enable the Skill worker and calendar or digest role, and add the selected names to the business Skill allowlist. Existing digest templates are retained. Adopting a daily plan does not create calendar events; time blocks require separate explicit adoption.

In your desktop chat, ask “Who joined the last discussion about the exhibition project, and what needs follow-up?” Choose the project by its goal and identify people by the passage in the reviewed meeting notes. Link the notes to a calendar event first. Check the discussion time, names and commitments, then send the confirmation shown in the preview as a separate message. Corrections and removals also need confirmation. Check progress against the original notes and tasks.

Try “Schedule a project discussion tomorrow afternoon and list unfinished items from the last meeting.” Pick the project and specify start and end times. If scheduling is disabled, enable Calendar under Enabled workers in Settings. Check the calendar and time, then confirm in Project discussions on Home or send the confirmation shown in the original chat. Both show the same request. Change time, Preview cancellation and Ask for evidence give you a draft to send. Withdrawing a preview preserves the existing event. No invitations or new tasks are sent automatically.

On the desktop, select a task under **Scheduled tasks** and expand **Scheduled and manual requests** to see the original time zone, decision and confirmed scope. Open **View this run and delivery** to check the result, sources and notification. Missing historical evidence is marked. Retrying delivery uses the existing result. Requesting a rerun creates a new run. If the host has accepted a budget release but the permit is still unused, check the original run before taking further action.

The intelligent morning brief starts with how to organize today, connecting prior progress, calendar commitments, deadlines and up to three proposed outcomes. **Scheduled tasks → Morning preset** selects `daily-planning` and states that it uses the model. Leave the work date blank to use the scheduled occurrence date. Yesterday's review is paired with its original adopted plan revision; missing records or older reviews keep their actual dates.

Chat and the panel manage the same plan: view it, change timing, pause/resume, or change per-plan voice. Chat previews creation, resumption and settings changes; reply with the displayed “Confirm plan …” text to apply them. Select the intended plan when several match, or explicitly request another plan. In the panel, use **Adjust timing and voice**, preview, and confirm. Legacy plans support these operations without migration, retaining their time zone, weekdays, skill, voice and history. Execution and delivery have separate statuses.

Existing template plans remain unchanged. Pause a managed plan, choose **Use intelligent morning brief**, preview and save, then **Verify new skill and enable**. Confirm the updated capabilities and delivery target while retaining the same plan, timing, time zone, channel and history. Legacy digest plans first use their original skill for migration, then follow the same switch. Saving a proposal does not adopt it or change external calendar events or tasks.

---
description: "24PA (24私助) is a self-hosted AI personal-assistant dsh plugin with Feishu/Lark and WeChat entries, agent skills, schedules, calendars, todos, memory, handwriting review, and WeCom integrations."
kind: "package-bundle"
---

# 24PA (24私助) — an AI personal assistant with reviewable actions

**English** | [中文](README.zh.md) | [npm](https://www.npmjs.com/package/@benz-ai-x/dsh-24pa) | [Releases](https://github.com/benz-ai-x/dsh-24-PA/releases)

[![npm version](https://img.shields.io/npm/v/%40benz-ai-x%2Fdsh-24pa?label=npm)](https://www.npmjs.com/package/@benz-ai-x/dsh-24pa)
[![GitHub release](https://img.shields.io/github/v/release/benz-ai-x/dsh-24-PA?label=release)](https://github.com/benz-ai-x/dsh-24-PA/releases/latest)
[![Node.js](https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-43853d)](packages/24pa/package.json)
[![dsh baseline](https://img.shields.io/badge/dsh-0.3.0--rc.1-3451b2)](docs/research/dsh-0.3.0-rc.1-适配核验.md)

**Turn a request into authorized work with visible progress and traceable results.**

`@benz-ai-x/dsh-24pa` is a self-hosted plugin for [dsh](https://github.com/deepseek-ai/deepseek-harness). Local sessions, bound Feishu and WeChat entries, and the desktop workspace share work records, permissions, and delivery evidence. Models interpret requests; code verifies objects, scope, and permissions. Actions that need the owner's confirmation wait for it.

The current release is **0.3.0-rc.1.2**, supporting dsh `0.3.0-rc.1` and Node.js `^24.22.3 || >=26.13.1`.

![24PA English desktop home showing key metrics, today's calendar, priority todos, and assistant status](docs/assets/24pa-desktop-overview.en.jpg)

*Desktop interface with sample data.*

## What you can do

Sixteen capability cards in four groups cover management and maintenance. Home brings near-term priorities, today's schedule, todos, and run status together.

| Group | Cards and capabilities |
| --- | --- |
| Work & plans | **Skill management**: complete packages, immutable versions, trials, and rollback; **Scheduled tasks**: durable plans, fixed time zones, activation controls, and occurrences; **Calendar / Todos**: aggregate registered sources and query or change original platform objects; **Run history**: inspect work items, executions, unexecuted events, and delivery receipts separately. |
| Knowledge & materials | **Handwriting review**: compare sources, approve versions, and authorize individual actions; **Structured memory**: retain long-term information with sources, confirmation evidence, and revision history. |
| Connections & setup | **Feishu connection**, **WeCom connection**, **QwenNote minutes**, **Feishu Wiki**, **Workspace & config**, and **Parameters**: manage identity, authorization, destinations, and effective configuration. |
| Operations & maintenance | **Full-app health checks**, **Models & budgets**, and **Ledger & backups**: inspect readiness evidence, managed model usage, backup verification, and isolated restore results. |

- `daily-planning` and `daily-review` are separate intelligent Skills sharing the schedule runtime; the intelligent morning brief uses `daily-planning`. Adopting a work plan does not automatically create calendar events.
- Clock reminders are calendar events with native Feishu or WeCom alerts, with backup records in the ledger. Platform acceptance, device delivery, and the owner reading a message are separate facts.
- Twenty-two manual pages remain available through **View & adjust**. 24PA-owned panels and chat drafts support Chinese and English.
- Ordinary browsing reads saved observations without calling a model, probing platforms, or creating objects. Active queries, trials, sample deliveries, and schedule activation have distinct actions and confirmations.

See the [Manticore delivery and acceptance record](docs/planning/24PA-Manticore-交付验收.md) for module ownership and evidence.

## Quick start

### Requirements

- Node.js `^24.22.3 || >=26.13.1`; the default SQLite ledger uses built-in `node:sqlite` and needs no database service.
- dsh `0.3.0-rc.1` and pnpm on PATH.
- Install the official `@deepseek-ai/dsh-feishu` plugin before connecting Feishu, and `@deepseek-ai/dsh-wecom` when using WeCom. These connectors provide their respective CLIs; do not install `lark-cli` or `wecom-cli` separately on the server.
- When upgrading from `0.2.3-alpha.2.1` or earlier, install the official connectors first and remove legacy bare settings such as `larkCliBin: lark-cli` or `wecomCliBin: wecom-cli` from the 24PA plugin row.
- The initial local demo needs neither Feishu credentials nor PostgreSQL.

### Install the current release

```sh
npm install -g @deepseek-ai/dsh@0.3.0-rc.1

# A new profile with a custom <name>: do the three steps of stage 3 in the initialization guide first (create the profile from the web template, approve the protobufjs build, then add)
dsh plugin --profile <name> add --save-exact @benz-ai-x/dsh-24pa@0.3.0-rc.1.2 --registry=https://registry.npmjs.org

# The official Feishu plugin, needed before Feishu is connected; it also has a pnpm build approval (stage 3 of the initialization guide)
dsh plugin --profile <name> add --save-exact @deepseek-ai/dsh-feishu@0.3.0-rc.1 --registry=https://registry.npmjs.org
```

Use the same `DSH_HOME` for installation and startup. Restart the same Profile, open **24PA Workspace**, and choose the「24私助」preset. For a new instance, prepare the isolated directory, Profile, and launch script with the [initialization guide](docs/24PA-初始化指南.md), then verify the demo.

On first use, choose a goal and confirm the dedicated workspace. Examples fill an editable draft and are sent only when you submit them. To connect Feishu, sign in through the official plugin, then verify the owner, calendar, task list, and destination in 24PA. You can also tell the local assistant「帮我接通飞书」or follow the bundled [Feishu setup guide](packages/24pa/feishu-setup.md).

<details>
<summary><strong>Using an older dsh host?</strong> Recommended version pins</summary>

24PA versions follow `<dsh baseline>.<serial>`. Install the release line matching your host.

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

## Upgrade an existing instance

Stop the host and take a joint backup of the ledger, workspace, Profile, and native sessions. Verify an isolated restore before upgrading. Keep the original Profile, workspace, storage declaration, and operating mode; when changing host versions, align every installed extension in that Profile.

Upgrading from `0.3.0-rc.1.1` to the current `.2` release migrates SQLite from schema 39 to 42 when the workspace is first bound. The current source also contains migrations 43–46, with **schema 46** as its latest version; validate a source checkout against the corresponding source upgrade steps. Upgrades preserve the routing configuration. Roll back the matching code, ledger, workspace, and sessions as one set rather than deleting migration records.

Follow the [upgrade and health-check guide](docs/24PA-初始化指南.md#升级与健康检查) and [host compatibility checks](docs/research/dsh-0.3.0-rc.1-适配核验.md).

## Current architecture and permissions

| Layer | Responsibility |
| --- | --- |
| Interaction entries | Input, presentation, receipts, and original-message references for local, desktop, Feishu, and WeChat surfaces. |
| Requirement understanding | Models turn the owner's words into actions, objects, timing, scope, and clarification needs. |
| Delegation & authorization | Trigger events, routing decisions, work mandates, fixed targets, and originating entries. |
| Business modules | Domain rules for calendars, todos, Skills, plans, memory, and materials; calendars and todos share an action contract. |
| Shared execution | Run admission, scheduling, notices, Outbox delivery, recovery, and desktop read projections. |
| Infrastructure & adapters | SQLite, DSH Sessions and Schedules, platform connectors, secrets, and storage adapters. |

- **One preset, role-specific permissions.** Local sessions, remote entries, professional Workers, and managed Skills each receive only their permitted tools and scope.
- **Model output does not grant permission.** Code checks the original words, objects, sources, authorization, and current state. Ambiguity, revoked access, or an unavailable model stops the affected action.
- **Content review is separate from action approval.** Notes, documents, minutes, and web pages are material; approving content does not execute its candidate actions.
- **Recovery does not blindly replay writes.** Reconcile an unknown result against the original object. Repairing local records or retrying delivery does not repeat a successful business action.
- **Local-first storage.** The default ledger is `data/pa24.db` in the workspace. Existing PostgreSQL implementations and historical compatibility remain; new development and acceptance target SQLite.

`FeishuEntry` owns Feishu inbound handling and original-reference continuation, `planResultBusiness` owns plan settlement and notice policy, and `RunHistory.overview` / `workList` own desktop overview and work-list reads. Runtime assembles these modules and manages their lifecycle; see the [implementation reference](packages/24pa/README.md#understand-the-implementation).

### Routing pilot

The original entry remains the default. In an authorized isolated SQLite pilot, `PA24_ROUTER_WORKSPACES` enables item-level delegation and receipt references for selected workspace IDs. Without that list, `PA24_ROUTER_ENTRY=1` retains the older whole-process behavior for isolated tests only. Before switching, review existing work, fixed delivery targets, and the rollback path in [delegation and receipts](packages/24pa/README.md#delegation-and-receipts).

## Documentation

- [Initialization guide](docs/24PA-初始化指南.md): installation, upgrades, source configuration, and health checks.
- [Package reference](packages/24pa/README.md#use-this-package): environment variables, configuration fields, tools, and recovery.
- [Feishu setup](packages/24pa/feishu-setup.md) · [WeCom setup](packages/24pa/wecom-setup.md) · [WeChat setup](packages/24pa/weixin-setup.md).
- [Backup and recovery](docs/Manticore-备份恢复.md) · [Objects, revisions, and evidence](packages/24pa/README.md#checking-revisions-and-evidence).
- [Product specification](docs/24PA-v1-SPEC.md) · [Overall design](docs/24PA-整体设计方案.md) · [ADR-0001](docs/adr/0001-workspace-session-boundaries.md).
- [GitHub Issues](https://github.com/benz-ai-x/dsh-24-PA/issues): questions, bug reports, and delivery tracking.

## Known boundaries

- The management interface is desktop-only. Native Feishu, WeCom, and WeChat apps retain their own platform behavior.
- Regression tests use controlled substitutes for external models and platforms. Real-account permissions, broader tenant/Lark-region compatibility, device reminder delivery, QwenNote OAuth, and recording-card transcripts require environment-specific verification.
- Handwriting recognition accuracy is not yet quantified; configure the visual model route explicitly.
- Model usage, prices, and budget estimates are not vendor bills. Requests already dispatched may continue to accrue charges.
- Backup verification and an isolated restore drill do not authorize a production cutover. Reconcile credentials, remote objects, pending actions, deliveries, plans, and budgets before a separately authorized switch.
- Codex/Claude Code delegation, QwenNote, and Tencent Docs tools require their providers and explicit workspace opt-in.

---

Package: [`@benz-ai-x/dsh-24pa`](https://www.npmjs.com/package/@benz-ai-x/dsh-24pa) · Current release: [`v0.3.0-rc.1.2`](https://github.com/benz-ai-x/dsh-24-PA/releases/tag/v0.3.0-rc.1.2)

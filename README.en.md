<p align="center">
  <img src="docs/public/logo.png" alt="Daily Hot API Logo" width="128" />
</p>

<h1 align="center">Daily Hot API</h1>

<p align="center">
  <a href="./README.md">简体中文</a> | <strong>English</strong>
</p>

<p align="center">
  A NestJS-based trending hot-list aggregator and AI briefing service: aggregate real-time hot lists from <strong>70 platforms</strong> with historical persistence, a built-in visual admin console, customizable brief workflows, AI smart monitoring, X (Twitter) posts monitoring, multi-channel notifications, plus a ready-to-use CLI and Agent Skill.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@ttkit/daily-hot-api"><img alt="npm version" src="https://img.shields.io/npm/v/@ttkit/daily-hot-api?style=flat-square&color=2563eb&label=npm" /></a>
  <a href="https://www.npmjs.com/package/@ttkit/daily-hot-api"><img alt="npm total downloads" src="https://img.shields.io/npm/dt/@ttkit/daily-hot-api?style=flat-square&color=2563eb&label=downloads" /></a>
  <a href="https://github.com/HelTi/daily-hot-api/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/HelTi/daily-hot-api/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="https://hub.docker.com/r/ttkit/daily-hot-api"><img alt="Docker" src="https://img.shields.io/docker/v/ttkit/daily-hot-api?sort=semver&style=flat-square&logo=docker&logoColor=white&label=docker&color=0db7ed" /></a>
  <img alt="Node 24+" src="https://img.shields.io/badge/node-%3E%3D24-339933?style=flat-square&logo=nodedotjs&logoColor=white" />
  <a href="LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/license-MIT-263146?style=flat-square" /></a>
  <a href="https://skills.sh/HelTi/daily-hot-api"><img alt="skills.sh" src="https://skills.sh/b/HelTi/daily-hot-api" /></a>
</p>

<p align="center">
  <a href="https://helti.github.io/daily-hot-api/">Docs (ZH)</a> ·
  <a href="./docs/guide/getting-started.md">Getting Started (ZH)</a> ·
  <a href="./docs/reference/api.md">API Reference (ZH)</a> ·
  <a href="./docs/guide/admin-console.md">Admin Console (ZH)</a> ·
  <a href="./docs/guide/brief-workflow.md">Workflows (ZH)</a> ·
  <a href="./docs/guide/monitors.md">Smart Monitoring (ZH)</a> ·
  <a href="./docs/guide/cli.md">CLI (ZH)</a> ·
  <a href="./docs/guide/agent-skill.md">Agent Skill (ZH)</a>
</p>

<br />

<table>
  <tr>
    <td width="50%"><img src="docs/public/images/admin/hot-live.png" alt="Live Hot Lists & AI Explanation" /></td>
    <td width="50%"><img src="docs/public/images/workflows/workflow-canvas.png" alt="Custom Brief Workflow Canvas" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Live Hot Lists: quick switching across 60+ platforms, keyword filtering, and AI explanations</sub></td>
    <td align="center"><sub>Custom Brief Workflows: visual canvas with 7 node types, validation, and live test runs</sub></td>
  </tr>
</table>

---

## Table of Contents

- [Features](#features)
- [Quick Start](#quick-start)
- [Admin Console](#admin-console)
- [Custom Brief Workflows](#custom-brief-workflows)
- [Smart Monitoring](#smart-monitoring)
- [X Posts Monitoring](#x-posts-monitoring)
- [API Overview](#api-overview)
- [Supported Sources](#supported-sources)
- [Environment Variables & Tech Stack](#environment-variables--tech-stack)
- [Disclaimer](#disclaimer)
- [Acknowledgements](#acknowledgements)
- [License](#license)
- [Star History](#star-history)

---

## Features

- 🔥 **Multi-Source Hot Lists & History**: Aggregate real-time hot lists from 70 platforms across general, tech, finance, entertainment, and international categories. Includes Redis caching (with in-memory fallback), MongoDB historical persistence and URL deduplication, full-text/filtered search, scheduled backups, and RSS feeds.
- 🤖 **AI Briefings Suite**: Covers AI daily industry briefs (with A-share mapping), multi-category general news briefs (finance / general / tech / sports), customizable visual brief workflows delivering public `/feeds` reader pages and versioned JSON APIs, plus single-item AI explanations (optional search enrichment with 6-hour caching).
- 🚨 **AI Smart Monitoring & Web-Enriched Alerts**: Watch newly ingested X posts and hot lists with zero-cost prefiltering and batched AI semantic matching. Matched hits automatically fetch optional web-search background context, support per-rule batched email digests, overnight quiet hours, read-only historical dry-runs, and zero-restart online toggling in the Admin Console (no `.env` edits required).
- 🛠️ **Admin Console & Multi-Channel Notifications**: Land on the Dashboard overview for service health, pending issues, daily outputs, and collection telemetry. Manage live hot lists, historical queries with manual fetch, 31 runtime-overridable settings across 7 tabs, visual task scheduling, and 5 notification channels (Email/SMTP, Feishu, DingTalk, Telegram, and custom Webhook).
- 📡 **X Posts Monitoring & Personal Custom Tasks**: Incrementally archive public X accounts' posts and quoted snapshots with a shared daily request quota guardrail. Personal custom tasks combine private context, dual-source A-share quotes (Eastmoney primary + Tencent Finance fallback) with PnL tables, multi-day deduplication memory, and previous-report continuity across parallel notification channels.
- 🖥️ **CLI, Agent Skill & Self-Hosting**: Shipped as a globally installable npm CLI (`@ttkit/daily-hot-api`), a built-in Agent Skill for Claude Code / Codex / Cursor, and ready-to-run Docker / PM2 self-hosting setups.

---

## Quick Start

Choose the startup method that best fits your use case:

### 1. Run from Source (Local)

Requirements: Node.js >= 24; Redis is optional (falls back to in-memory cache when unavailable); MongoDB is used for historical storage and the Admin Console.

```bash
git clone https://github.com/HelTi/daily-hot-api.git
cd daily-hot-api
corepack enable pnpm
pnpm install --frozen-lockfile
cp .env.example .env

# Development mode
pnpm run dev

# Admin frontend dev server (in a separate terminal, open http://127.0.0.1:5173/admin/)
pnpm run dev:admin

# Production build & start
pnpm run build
pnpm run start:prod
```

For PM2 deployment, run `sh deploy-pm2.sh` (see the [PM2 Deployment Guide (ZH)](./docs/operations/pm2.md)).

### 2. CLI Tool

Published on npm as **`@ttkit/daily-hot-api`**; the binary command remains **`daily-hot-api`**:

```bash
npm install -g @ttkit/daily-hot-api

daily-hot-api                    # Start in foreground using .env in current directory
daily-hot-api -p 6699            # Start in foreground on a custom port
daily-hot-api start -d           # Start in background (daemon mode)
daily-hot-api status             # Check running status
daily-hot-api logs -f            # Tail background logs
daily-hot-api stop               # Stop the service
```

To run without global installation: `npx @ttkit/daily-hot-api --help`. From a local build, use `node bin/daily-hot-api.js --help`.

Runtime state and background logs are stored in `~/.daily-hot-api` (override via `DAILY_HOT_API_HOME` or `--home`). Port resolution order: `--port` > `PORT` > `6689`. See the [CLI Documentation (ZH)](./docs/guide/cli.md) for all commands and exit codes.

### 3. Agent Skill

The repository includes a skill conforming to the [Agent Skills](https://agentskills.io/specification) specification at `skills/daily-hot-api`. Once installed, Claude Code, Codex, Cursor, Copilot, OpenCode, OpenClaw, and other compatible agents can directly query 60+ hot lists, history, and read-only AI daily briefs:

```bash
# Install globally (available across all projects)
npx skills add HelTi/daily-hot-api --skill daily-hot-api -g

# Or install specifically for Claude Code
npx skills add HelTi/daily-hot-api --skill daily-hot-api -g -a claude-code -y
```

Example prompts:

- "What's trending on Weibo, Zhihu, and Bilibili today? Top 10 from each."
- "Summarize today's tech hot lists with source links."
- "Read today's AI daily brief."

The skill automatically connects to or spawns an isolated local instance (zero-config, no API keys required; state stored in `~/.daily-hot-api-skill`). Historical queries and AI briefs require setting `DAILY_HOT_API_BASE_URL` to a self-hosted instance with MongoDB / AI keys. Requires Node.js >= 22.20 (24 recommended). See the [Agent Skill Guide (ZH)](./docs/guide/agent-skill.md) and [Maintainer Notes (ZH)](./docs/development/agent-skill.md).

### 4. Docker Deployment

The image runs with `NODE_ENV=production` built in, so **`MONGODB_URI` is required** at startup:

```bash
# Pull image (either registry)
docker pull ttkit/daily-hot-api:latest
docker pull ghcr.io/helti/daily-hot-api:latest

# Run single container (replace <mongo-host>; on Docker Desktop use host.docker.internal)
docker run --restart always -p 6689:6689 -d \
  -e MONGODB_URI=mongodb://<mongo-host>:27017/daily-hot-api \
  ttkit/daily-hot-api:latest
```

Run the full stack (App + Redis + MongoDB):

```bash
docker network create hot-api-net
docker run -d --name redis --network hot-api-net redis:7-alpine
docker run -d --name mongodb --network hot-api-net mongo:7.0
docker run -d --name daily-hot-api \
  --network hot-api-net \
  -p 6689:6689 \
  -e REDIS_HOST=redis \
  -e REDIS_PORT=6379 \
  -e MONGODB_URI=mongodb://mongodb:27017/daily-hot-api \
  ttkit/daily-hot-api:latest
```

You can also build locally with `docker build -t daily-hot-api .` or run `make deploy`. See the [Docker Deployment Guide (ZH)](./docs/operations/docker.md).

---

## Admin Console

Accessible at `/admin/`. After signing in, you land on the **Dashboard** overview and can update runtime settings, audit changes, configure task schedules and notification policies, inspect run history, and trigger jobs manually **without editing `.env` or restarting the process**. Disabled by default (`ADMIN_MODE=off`); requires MongoDB.

<table>
  <tr>
    <td width="50%"><img src="docs/public/images/admin/dashboard.png" alt="Dashboard Overview" /></td>
    <td width="50%"><img src="docs/public/images/admin/hot-history.png" alt="Hot History" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Dashboard: service health, pending items, daily output, and collection telemetry</sub></td>
    <td align="center"><sub>Hot History: search by source, keyword, and date with manual fetch</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/public/images/admin/settings-notifications.png" alt="Notification Channels" /></td>
    <td width="50%"><img src="docs/public/images/admin/tasks-custom.png" alt="Custom Scheduled Tasks" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Notifications: 5 channel cards with per-channel live connectivity tests</sub></td>
    <td align="center"><sub>Custom Tasks: private context, dual-source quotes, dedup memory, and multi-channel reports</sub></td>
  </tr>
</table>

<details>
<summary>View more Admin Console screenshots</summary>

<table>
  <tr>
    <td width="33%"><img src="docs/public/images/admin/settings.png" alt="Runtime Settings" /></td>
    <td width="33%"><img src="docs/public/images/admin/tasks.png" alt="Scheduled Tasks" /></td>
    <td width="33%"><img src="docs/public/images/admin/tasks-schedule.png" alt="Schedule & Notification Editor" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Runtime Settings: 31 keys across 7 independent tabs</sub></td>
    <td align="center"><sub>Scheduled Tasks: automation, schedules, and notification status</sub></td>
    <td align="center"><sub>Schedule & Notification Editor: cadence + target channels</sub></td>
  </tr>
</table>

</details>

| Module | Route / Entry | Capabilities |
| --- | --- | --- |
| **Dashboard** | `/admin/#/dashboard` | Health banner, actionable pending items with drill-downs, 4 KPI cards, daily content board, last 14 scheduler heartbeats, 24h / 7d ingestion telemetry, runtime status, and external quota guardrails. Read-only with automatic polling. |
| **Live Hot Lists** | `/admin/#/hot-live` | Switch across 60+ platforms, pin favorites, toggle subcategories, force-refresh, filter by keyword, and trigger single-item AI explanations (optional search evidence, 6h cache) when `OPENAI_API_KEY` is configured. |
| **Hot History** | `/admin/#/hot-history` | Search saved hot items by source, keyword, and date with sorting and pagination. Includes a one-click manual fetch sharing execution logs and locks with scheduled jobs. |
| **Runtime Settings** | Settings → Runtime | 31 keys grouped into 7 tabs (Hot Lists & Cache / Daily Brief / News Brief / Shared AI Model / X Posts / Smart Monitoring / Notifications). Save per tab independently with "inherit startup / override" modes, write-only secrets, optimistic concurrency checks, per-channel tests, and SSRF protection. |
| **Deployment & Audit** | Settings → Deployment / Audit Log | Configure MongoDB / Redis connection overrides written to `deployment-settings.json` (connection test, secret masking, `.bak` backup, takes effect on restart). Audit log tracks version, timestamp, actor, and keys with one-click reset to inherit. |
| **Tasks & Custom Tasks** | Scheduled Tasks | Three tabs: System Tasks, Custom Tasks, and Run History. Configure minute/hour/day/week/month schedules and success/failure/manual notification policies. Custom tasks generate private AI reports combining personal context, dual-source A-share quotes (Eastmoney + Tencent), multi-day deduplication, and prior-report memory. |
| **Smart Monitoring** | `/admin/#/monitors` | Always visible in sidebar with **one-click online enable/disable** (no `.env` edits or restart required). Dual-source (X posts + hot lists) AI condition matching, on-demand web search context, per-rule batched emails, overnight quiet hours, and read-only historical dry-runs. |
| **Brief Workflows** | Brief Workflows | Visible when `WORKFLOWS_ENABLED=true` and `ADMIN_MODE=manage`. Provides feed listing, 7-node visual canvas, instant validation, live test runs, run inspection, and unpublish/archive lifecycle controls. |

> **Security & Degradation**: Admin credentials are loaded strictly from `.env` (hashed with scrypt). Session digests are persisted in MongoDB with Origin + CSRF checks, login rate limiting, and HttpOnly cookies. When `ADMIN_MODE=off`, all admin routes return 404 without touching the database. If enabled without a reachable MongoDB, startup logs and the UI clearly report `503`.

Quick setup (requires MongoDB):

```bash
# .env
ADMIN_MODE=manage
ADMIN_USERNAME=admin
ADMIN_PASSWORD=<random password, at least 16 characters>
ADMIN_ORIGIN=http://127.0.0.1:6689
# Generate with: openssl rand -base64 48 | tr '+/' '-_' | tr -d '='
ADMIN_SESSION_SECRET=<generated secret>
```

Open `http://127.0.0.1:6689/admin/` after startup. See the [Admin Console Guide (ZH)](./docs/guide/admin-console.md) for full details.

---

## Custom Brief Workflows

Turn "discover hot topics → verify sources → extract with AI → publish structured briefs" into configurable pipelines managed in the Admin Console. Each feed delivers both a human-friendly reader page (`/feeds/{slug}`) and a versioned read-only JSON API.

Unlike the fixed-template daily and news briefs, workflows are **per-feed custom pipelines**: a single instance can run multiple feeds, each with its own sources, filters, AI prompt, output schema, schedule, and public URL. Published issues are immutable and retractable. Disabled by default; requires `WORKFLOWS_ENABLED=true`, `ADMIN_MODE=read|manage`, and MongoDB.

<table>
  <tr>
    <td width="50%"><img src="docs/public/images/workflows/workflows-list.png" alt="Brief Workflows List" /></td>
    <td width="50%"><img src="docs/public/images/workflows/workflow-canvas.png" alt="Workflow Canvas Editor" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Feed List: publish status, schedules, latest runs, and attention items</sub></td>
    <td align="center"><sub>Canvas Editor: drag-and-drop 7 node types with live validation and inspector</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/public/images/workflows/workflow-run.png" alt="Workflow Run Details" /></td>
    <td width="50%"><img src="docs/public/images/workflows/workflow-reader.png" alt="Public Reader Page" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Run Details: time window, node funnel, evidence, and resource usage</sub></td>
    <td align="center"><sub>Public Reader: /feeds/{slug} paired with a versioned JSON API</sub></td>
  </tr>
</table>

```mermaid
flowchart LR
  A["Ingest<br/>Search / Official / Hot / History"] --> B["Filter Evidence<br/>Dedup · Window · Priority"]
  B --> C["AI Extract<br/>Schema Fields + Citation Check"]
  C --> D["Project Rows<br/>Sort · Limit · Group"]
  D --> E["Output Contract<br/>JSON Schema + Reader Mapping"]
  E --> F["Public Delivery<br/>/feeds/{slug} · /api/feeds/*"]
```

### Built-in Templates

| Template | Best For | Required Keys / Config |
| --- | --- | --- |
| **Hot-List AI Digest** (Recommended) | Filtering 60+ built-in hot lists + AI summarization out of the box | AI model key; no search key needed |
| **Search Signal Tracker** | Actively discovering domain updates via web search | AI model + search key |
| **Official Notice Verifier** | Searching and verifying dates/URLs against allow-listed official sites | AI model + search key + `WORKFLOWS_OFFICIAL_SOURCES` |
| **Pure Multi-Source Aggregator** | Zero-LLM merging of hot lists & history snapshots (API-only by default) | None (reader page optional) |

### Go Live in 3 Steps & Public Endpoints

```bash
# .env minimal config (Admin Console also requires the ADMIN_* variables above)
WORKFLOWS_ENABLED=true
ADMIN_MODE=manage
MONGODB_URI=mongodb://127.0.0.1:27017/daily-hot-api
```

1. **Create a feed**: Pick a template in Admin Console → Brief Workflows, and set its title, public `slug`, and scope.
2. **Compose & test**: Configure the 7 node types (web search, official page verify, live hot list, hot history snapshot, evidence filter, AI extraction, row projection) → validate → **Save Executable Version** → **Live Test Run** (bypasses the 30-min search cache by default).
3. **Publish & schedule**: Select the initial issue as `reader_and_api` or `api_only`, and set an hourly/daily/weekly/monthly schedule. The `workflow-dispatch` system job checks every minute with two-phase reservation and crash recovery.

Public endpoints (all return `Cache-Control: no-store`; `/api/feeds/*` honors `ALLOWED_DOMAIN` CORS; **no built-in auth**, rate-limit at your reverse proxy — see [Gateway Guide (ZH)](./docs/operations/gateway.md)):

```text
GET /feeds                              Public directory (reader_and_api feeds)
GET /feeds/{slug}                       Reader page (?issue= pins a specific issue)
GET /api/feeds/{slug}/v1/schema         Public JSON Schema
GET /api/feeds/{slug}/v1/latest         Latest issue payload (sets X-Feed-Issue / As-Of / Release / Coverage / Observed-Through headers)
GET /api/feeds/{slug}/v1/status         Content / coverage / freshness status and window metadata
```

- **Cost & Security**: Enforces both per-feed daily quotas (search / official fetch / LLM) and per-run budgets. Official page fetching uses an SSRF-safe client plus `WORKFLOWS_OFFICIAL_SOURCES` allow-list (blocking private networks, IP literals, credentials, and query strings). AI outputs must cite evidence IDs and pass schema validation before publishing.
- **Lifecycle & Observability**: Issues can be retracted; feeds can be paused, unpublished, or archived (previously public feeds cannot be hard-deleted and slugs are never reused). Every run records funnel metrics, evidence, usage, and latency, synced to the task audit log.

See the [Workflow Guide (ZH)](./docs/guide/brief-workflow.md), [Architecture (ZH)](./docs/development/brief-workflow-architecture.md), [Implementation & Acceptance (ZH)](./docs/development/brief-workflow-implementation.md), and [API Reference (ZH)](./docs/reference/api.md#自定义简报-feed-公开只读).

---

## Smart Monitoring

An event-driven dual-source monitoring engine watching both **X posts** and **hot lists / breaking news**: define conditions in natural language (e.g., substantive SpaceX updates from Elon Musk, breaking macro policy moves, or major AI model releases), and newly ingested items automatically go through prefiltering, batched AI evaluation, on-demand web background enrichment, and per-rule batched email alerts.

<table>
  <tr>
    <td width="50%"><img src="docs/public/images/admin/monitors-rules.png" alt="Smart Monitoring Rules List" /></td>
    <td width="50%"><img src="docs/public/images/admin/monitors-hits.png" alt="Smart Monitoring Hits & Dispatches" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Rules: 3 built-in templates, toggles, and daily funnel stats</sub></td>
    <td align="center"><sub>Hits & Dispatches: web citations, email preview, feedback, and manual resend</sub></td>
  </tr>
</table>

```mermaid
flowchart LR
  A["Newly Ingested<br/>X Posts · Hot Lists"] --> B["Stage 0<br/>In-Memory Prefilter"]
  B --> C["Stage 1<br/>Batched AI Match"]
  C --> D["Stage 2<br/>Web Search Context"]
  D --> E["Stage 3<br/>Batch · Quiet Hours"]
  E --> F["Email & Multi-Channel Alerts"]
```

### Built-in Templates

| Template | Best For | Default Sources |
| --- | --- | --- |
| **X Person Topic Tracker** | Tracking substantive updates from selected X accounts (including quoted posts) | X Posts (with quote context) |
| **Finance Breaking Moves** | Detecting central bank, policy, tariff, or market-moving flashes | CLS / Jin10 / WallstreetCN |
| **Tech / AI Major Releases** | Following major model launches, trending open-source repos, and pricing changes | 36Kr / Hacker News / GitHub |

- **Zero-Restart Online Toggle**: No `.env` changes or restarts required. Open **Smart Monitoring** (`/admin/#/monitors`) in the Admin Console sidebar and click **Enable Now**, or toggle `MONITORS_ENABLED` under **Settings → Runtime → Smart Monitoring**. Reuses existing `OPENAI_*` / `AI_MODEL`, `TAVILY_*` / `DEEPSEEK_SEARCH_*`, and notification channel keys.
- **Cost & Noise Guardrails**: Initial X account backfills never trigger alerts; up to 10 candidates are batched per LLM call (zero search spend for non-matches); 15-minute search cache with graceful fallback; global and per-rule daily quotas.
- **Batched Emails & Quiet Hours**: Per-rule batching (default 15 min or 10 hits) with an AI overview header; supports overnight quiet hours (e.g., `23:00–07:30`) that defer non-urgent alerts into a morning digest (optional high-urgency bypass).
- **Read-Only Dry-Run & Feedback**: Test conditions directly against real archived `x_posts` / `hotitems` with live HTML email preview (no writes, no emails sent). Mark hits as accurate/false-positive and resend individual hits or batches on demand.

See the [Smart Monitoring Guide (ZH)](./docs/guide/monitors.md) and [Module Design (ZH)](./docs/development/monitors.md).

---

## X Posts Monitoring

Browse recent posts from monitored public X accounts. Admins manage the watchlist and sync intervals in the Admin Console; a scheduled task incrementally fetches posts into MongoDB so visitors only read the local archive without spending provider quota. Disabled by default (`X_POSTS_ENABLED=false`); requires a [SocialData](https://socialdata.tools) API key.

![X Posts Archive](docs/public/images/admin/x-posts-archive.png)

- **Public Read API & Page**: `/x-posts` reader page along with `GET /api/x-posts/accounts` and `GET /api/x-posts/accounts/:username/posts` (paginated by post timestamp).
- **Incremental Sync**: Independent sync interval per account (default 30 min), idempotent upserts by post ID including quoted-post snapshots, protected by a global task lock.
- **Account Management**: Under `ADMIN_MODE=manage`, preview, add, pause, or delete monitored accounts (deleting stops syncing and removes from public views while preserving archived posts and allowing re-adding). Renames, protected accounts, or handle conflicts pause automatically for review.
- **Cost Control**: All provider calls share a MongoDB daily request quota (default 600 requests, resetting at midnight `Asia/Shanghai`) with live usage and cost estimates in the Admin Console.

Related variables: `X_POSTS_ENABLED`, `SOCIALDATA_API_KEY`, `SOCIALDATA_TIMEOUT_MS`, `X_POSTS_DAILY_REQUEST_LIMIT` (all runtime-overridable in Admin Console). See [X Posts Design (ZH)](./docs/development/x-posts-design.md).

---

## API Overview

| Module | Endpoint Examples | Description |
| --- | --- | --- |
| **Live Hot Lists** | `GET /hot-lists/all`<br>`GET /hot-lists/{sourceName}?type=1&noCache=false` | List all available sources or fetch a platform's hot list (optional `noCache`, `type`) |
| **Hot History** | `GET /api/history/search?source=zhihu&keyword=AI&page=1&limit=10` | Search archived hot items by source, keyword, date range, and pagination |
| **Scheduler** | `GET /api/scheduler/status`<br>`POST /api/scheduler/trigger` | Inspect fetch scheduler status or trigger a manual fetch |
| **AI Daily Brief** | `GET /api/briefs/latest`<br>`GET /api/briefs/:date`<br>`GET /api/briefs/statistics/stocks`<br>`POST /api/briefs/generate` | Industry & A-share analysis briefs; pass `includeDebug=true` for raw inputs and search evidence |
| **News Brief** | `GET /api/news-briefs/categories`<br>`GET /api/news-briefs/digest`<br>`GET /api/news-briefs/latest?category=tech` | Unified news items across finance / general / tech / sports categories and digest view |
| **Custom Brief Feed** | `GET /feeds` · `GET /feeds/{slug}`<br>`GET /api/feeds/{slug}/v1/{schema,latest,status}` | Public reader pages and versioned read-only JSON API for workflows |
| **X Posts** | `GET /x-posts`<br>`GET /api/x-posts/accounts`<br>`GET /api/x-posts/accounts/:username/posts` | Public monitored account directory and paginated post archive |
| **Health** | `GET /health`<br>`GET /ready` | Liveness and readiness probes |

```bash
# List all available sources
curl http://localhost:6689/hot-lists/all

# Fetch top 10 Zhihu hot items
curl 'http://localhost:6689/hot-lists/zhihu?limit=10'

# Read the latest AI daily brief
curl http://localhost:6689/api/briefs/latest
```

See the full [API Reference (ZH)](./docs/reference/api.md) for all endpoints, parameters, and response schemas.

---

## Supported Sources

**70 built-in data sources** are auto-discovered and registered on startup (`GET /hot-lists/all` is the live source of truth):

<details>
<summary>View all 70 supported sources</summary>

| Icon | Name | Type | Source ID |
|:----:|------|------|-----------|
| <img src="https://www.google.com/s2/favicons?domain=36kr.com&sz=32" width="20" height="20" alt="" /> | 36Kr (36氪) | Hot List | `36kr` |
| <img src="https://www.google.com/s2/favicons?domain=51cto.com&sz=32" width="20" height="20" alt="" /> | 51CTO | Hot List | `51cto` |
| <img src="https://www.google.com/s2/favicons?domain=52pojie.cn&sz=32" width="20" height="20" alt="" /> | 52pojie (吾爱破解) | Hot List | `52pojie` |
| <img src="https://www.google.com/s2/favicons?domain=acfun.cn&sz=32" width="20" height="20" alt="" /> | AcFun | Ranking | `acfun` |
| <img src="https://www.google.com/s2/favicons?domain=apps.apple.com&sz=32" width="20" height="20" alt="" /> | App Store | Charts | `app-store` |
| <img src="https://www.google.com/s2/favicons?domain=baidu.com&sz=32" width="20" height="20" alt="" /> | Baidu (百度) | Hot List | `baidu` |
| <img src="https://www.google.com/s2/favicons?domain=bilibili.com&sz=32" width="20" height="20" alt="" /> | Bilibili (哔哩哔哩) | Hot List | `bilibili` |
| <img src="https://www.google.com/s2/favicons?domain=caixin.com&sz=32" width="20" height="20" alt="" /> | Caixin (财新网) | Ranking | `caixin` |
| <img src="https://www.google.com/s2/favicons?domain=cls.cn&sz=32" width="20" height="20" alt="" /> | CLS (财联社) | Headlines | `cls` |
| <img src="https://www.google.com/s2/favicons?domain=coolapk.com&sz=32" width="20" height="20" alt="" /> | Coolapk (酷安) | Hot List | `coolapk` |
| <img src="https://www.google.com/s2/favicons?domain=csdn.net&sz=32" width="20" height="20" alt="" /> | CSDN | Ranking | `csdn` |
| <img src="https://www.google.com/s2/favicons?domain=dgtle.com&sz=32" width="20" height="20" alt="" /> | DGtle (数字尾巴) | Popular Articles | `dgtle` |
| <img src="https://www.google.com/s2/favicons?domain=douyin.com&sz=32" width="20" height="20" alt="" /> | Douyin (抖音) | Hot List | `douyin` |
| <img src="https://www.google.com/s2/favicons?domain=douban.com&sz=32" width="20" height="20" alt="" /> | Douban Groups (豆瓣讨论) | Discussions | `douban-group` |
| <img src="https://www.google.com/s2/favicons?domain=douban.com&sz=32" width="20" height="20" alt="" /> | Douban Movies (豆瓣电影) | New Releases | `douban-movie` |
| <img src="https://www.google.com/s2/favicons?domain=eastmoney.com&sz=32" width="20" height="20" alt="" /> | Eastmoney (东方财富) | Trending | `eastmoney` |
| <img src="https://www.google.com/s2/favicons?domain=eastmoney.com&sz=32" width="20" height="20" alt="" /> | Eastmoney Hot Stocks (东方财富热股排行) | Finance | `eastmoney-stock` |
| <img src="https://www.google.com/s2/favicons?domain=geekpark.net&sz=32" width="20" height="20" alt="" /> | GeekPark (极客公园) | Popular Articles | `geekpark` |
| <img src="https://www.google.com/s2/favicons?domain=gelonghui.com&sz=32" width="20" height="20" alt="" /> | Gelonghui (格隆汇) | Finance | `gelonghui` |
| <img src="https://www.google.com/s2/favicons?domain=github.com&sz=32" width="20" height="20" alt="" /> | GitHub | Trending | `github` |
| <img src="https://www.google.com/s2/favicons?domain=trends.google.com&sz=32" width="20" height="20" alt="" /> | Google Trends | Trends | `google-trends` |
| <img src="https://www.google.com/s2/favicons?domain=guokr.com&sz=32" width="20" height="20" alt="" /> | Guokr (果壳) | Popular Articles | `guokr` |
| <img src="https://www.google.com/s2/favicons?domain=news.ycombinator.com&sz=32" width="20" height="20" alt="" /> | Hacker News | Popular | `hackernews` |
| <img src="https://www.google.com/s2/favicons?domain=hellogithub.com&sz=32" width="20" height="20" alt="" /> | HelloGitHub | Trending Repos | `hellogithub` |
| <img src="https://www.google.com/s2/favicons?domain=baike.baidu.com&sz=32" width="20" height="20" alt="" /> | Today in History (历史上的今天) | History | `history` |
| <img src="https://www.google.com/s2/favicons?domain=miyoushe.com&sz=32" width="20" height="20" alt="" /> | Honkai Impact 3rd (崩坏3) | Updates | `honkai` |
| <img src="https://www.google.com/s2/favicons?domain=hostloc.com&sz=32" width="20" height="20" alt="" /> | HostLoc (全球主机交流论坛) | Latest Posts | `hostloc` |
| <img src="https://www.google.com/s2/favicons?domain=huggingface.co&sz=32" width="20" height="20" alt="" /> | Hugging Face | Trending Models | `huggingface` |
| <img src="https://www.google.com/s2/favicons?domain=hupu.com&sz=32" width="20" height="20" alt="" /> | Hupu (虎扑) | Forum Hot Posts | `hupu` |
| <img src="https://www.google.com/s2/favicons?domain=huxiu.com&sz=32" width="20" height="20" alt="" /> | Huxiu (虎嗅) | 24h | `huxiu` |
| <img src="https://www.google.com/s2/favicons?domain=ifanr.com&sz=32" width="20" height="20" alt="" /> | ifanr (爱范儿) | Express | `ifanr` |
| <img src="https://www.google.com/s2/favicons?domain=ithome.com&sz=32" width="20" height="20" alt="" /> | ITHome (IT之家) | Hot List | `ithome` |
| <img src="https://www.google.com/s2/favicons?domain=ithome.com&sz=32" width="20" height="20" alt="" /> | ITHome Free Games (IT之家「喜加一」) | Updates | `ithome-xijiayi` |
| <img src="https://www.google.com/s2/favicons?domain=jd.com&sz=32" width="20" height="20" alt="" /> | JD.com (京东) | Best Sellers | `jd` |
| <img src="https://www.google.com/s2/favicons?domain=jianshu.com&sz=32" width="20" height="20" alt="" /> | Jianshu (简书) | Featured | `jianshu` |
| <img src="https://www.google.com/s2/favicons?domain=jin10.com&sz=32" width="20" height="20" alt="" /> | Jin10 (金十数据) | Recommended | `jin10` |
| <img src="https://www.google.com/s2/favicons?domain=juejin.cn&sz=32" width="20" height="20" alt="" /> | Juejin (掘金) | Hot List | `juejin` |
| <img src="https://www.google.com/s2/favicons?domain=kuaishou.com&sz=32" width="20" height="20" alt="" /> | Kuaishou (快手) | Hot List | `kuaishou` |
| <img src="https://www.google.com/s2/favicons?domain=linux.do&sz=32" width="20" height="20" alt="" /> | Linux.do | Popular Articles | `linuxdo` |
| <img src="https://www.google.com/s2/favicons?domain=lol.qq.com&sz=32" width="20" height="20" alt="" /> | League of Legends (英雄联盟) | Patch Notes | `lol` |
| <img src="https://www.google.com/s2/favicons?domain=maoyan.com&sz=32" width="20" height="20" alt="" /> | Maoyan (猫眼电影) | Box Office | `maoyan` |
| <img src="https://www.google.com/s2/favicons?domain=miyoushe.com&sz=32" width="20" height="20" alt="" /> | Miyoushe (米游社) | Updates | `miyoushe` |
| <img src="https://www.google.com/s2/favicons?domain=music.163.com&sz=32" width="20" height="20" alt="" /> | NetEase Cloud Music (网易云音乐) | Hot Songs | `netease-music` |
| <img src="https://www.google.com/s2/favicons?domain=163.com&sz=32" width="20" height="20" alt="" /> | NetEase News (网易新闻) | Hot News | `netease-news` |
| <img src="https://www.google.com/s2/favicons?domain=ngabbs.com&sz=32" width="20" height="20" alt="" /> | NGA | Forum Hot Posts | `ngabbs` |
| <img src="https://www.google.com/s2/favicons?domain=nodeseek.com&sz=32" width="20" height="20" alt="" /> | NodeSeek | Latest | `nodeseek` |
| <img src="https://www.google.com/s2/favicons?domain=nytimes.com&sz=32" width="20" height="20" alt="" /> | The New York Times (纽约时报) | News | `nytimes` |
| <img src="https://www.google.com/s2/favicons?domain=producthunt.com&sz=32" width="20" height="20" alt="" /> | Product Hunt | Feed | `producthunt` |
| <img src="https://www.google.com/s2/favicons?domain=y.qq.com&sz=32" width="20" height="20" alt="" /> | QQ Music (QQ 音乐) | Hot Songs | `qq-music` |
| <img src="https://www.google.com/s2/favicons?domain=qq.com&sz=32" width="20" height="20" alt="" /> | Tencent News (腾讯新闻) | Hot News | `qq-news` |
| <img src="https://www.google.com/s2/favicons?domain=sina.cn&sz=32" width="20" height="20" alt="" /> | Sina (新浪网) | Hot List | `sina` |
| <img src="https://www.google.com/s2/favicons?domain=sina.cn&sz=32" width="20" height="20" alt="" /> | Sina News (新浪新闻) | Ranking | `sina-news` |
| <img src="https://www.google.com/s2/favicons?domain=smzdm.com&sz=32" width="20" height="20" alt="" /> | SMZDM (什么值得买) | Hot Deals | `smzdm` |
| <img src="https://www.google.com/s2/favicons?domain=sspai.com&sz=32" width="20" height="20" alt="" /> | sspai (少数派) | Hot List | `sspai` |
| <img src="https://www.google.com/s2/favicons?domain=miyoushe.com&sz=32" width="20" height="20" alt="" /> | Honkai: Star Rail (崩坏：星穹铁道) | Updates | `starrail` |
| <img src="https://www.google.com/s2/favicons?domain=taobao.com&sz=32" width="20" height="20" alt="" /> | Taobao (淘宝) | Featured Picks | `taobao` |
| <img src="https://www.google.com/s2/favicons?domain=thepaper.cn&sz=32" width="20" height="20" alt="" /> | The Paper (澎湃新闻) | Hot List | `thepaper` |
| <img src="https://www.google.com/s2/favicons?domain=tieba.baidu.com&sz=32" width="20" height="20" alt="" /> | Baidu Tieba (百度贴吧) | Hot Topics | `tieba` |
| <img src="https://www.google.com/s2/favicons?domain=10jqka.com.cn&sz=32" width="20" height="20" alt="" /> | 10jqka (同花顺财经) | Finance | `tonghuashun` |
| <img src="https://www.google.com/s2/favicons?domain=toutiao.com&sz=32" width="20" height="20" alt="" /> | Toutiao (今日头条) | Hot List | `toutiao` |
| <img src="https://www.google.com/s2/favicons?domain=v2ex.com&sz=32" width="20" height="20" alt="" /> | V2EX | Topics | `v2ex` |
| <img src="https://www.google.com/s2/favicons?domain=wallstreetcn.com&sz=32" width="20" height="20" alt="" /> | WallstreetCN (华尔街见闻) | Popular Articles | `wallstreet` |
| <img src="https://www.google.com/s2/favicons?domain=nmc.cn&sz=32" width="20" height="20" alt="" /> | NMC China (中央气象台) | Weather Alerts | `weatheralarm` |
| <img src="https://www.google.com/s2/favicons?domain=weibo.com&sz=32" width="20" height="20" alt="" /> | Weibo (微博) | Hot Search | `weibo` |
| <img src="https://www.google.com/s2/favicons?domain=weread.qq.com&sz=32" width="20" height="20" alt="" /> | WeRead (微信读书) | Rankings | `weread` |
| <img src="https://www.google.com/s2/favicons?domain=eet-china.com&sz=32" width="20" height="20" alt="" /> | Xinyu (芯语) | Latest | `xinyu` |
| <img src="https://www.google.com/s2/favicons?domain=yicai.com&sz=32" width="20" height="20" alt="" /> | Yicai (第一财经) | Headlines | `yicai` |
| <img src="https://www.google.com/s2/favicons?domain=yystv.cn&sz=32" width="20" height="20" alt="" /> | YYSTV (游研社) | All Articles | `yystv` |
| <img src="https://www.google.com/s2/favicons?domain=zhihu.com&sz=32" width="20" height="20" alt="" /> | Zhihu (知乎) | Hot List | `zhihu` |
| <img src="https://www.google.com/s2/favicons?domain=daily.zhihu.com&sz=32" width="20" height="20" alt="" /> | Zhihu Daily (知乎日报) | Recommended | `zhihu-daily` |

</details>

> Notes: `linuxdo` falls back to a community mirror when the official weekly feed is unreachable. `producthunt` parses the official Atom feed (items omit `hot`). For source-specific parameters, see the [Hot Lists Guide (ZH)](./docs/guide/hot-lists.md#获取指定来源).

---

## Environment Variables & Tech Stack

### Core Environment Variables

| Variable | Description | Default |
| --- | --- | --- |
| `PORT` | Server port | `6689` |
| `REDIS_HOST` | Redis host | `localhost` |
| `REDIS_PORT` | Redis port | `6379` |
| `REDIS_PASSWORD` | Redis password | `` |
| `CACHE_TTL` | Cache expiration (seconds) | `3600` |
| `MONGODB_URI` | MongoDB connection string; required when `NODE_ENV=production` (enabled in Docker image & PM2) | `` |
| `SCHEDULER_AUTO_START` | Auto-start scheduled hot-list fetching | `false` |
| `SCHEDULER_CRON_EXPRESSION` | Cron expression for scheduled fetching | `0 */12 * * *` |

For the full list (briefings, AI models, search providers, Admin Console, workflows, X posts, notifications), see [`.env.example`](./.env.example) and the [Environment Variables Reference (ZH)](./docs/reference/environment-variables.md).

### Tech Stack

- **Backend**: Node.js >= 24 · NestJS 11 · TypeScript
- **Admin Console**: React + Vite (`apps/admin-web/`, bundled into `dist/admin-web/`)
- **Storage & Cache**: MongoDB (Mongoose) · Redis (optional, falls back to in-memory cache)
- **AI & Search**: OpenAI-compatible SDK · Tavily / DeepSeek Search API

### Adding a New Hot-List Source

Sources are auto-discovered via NestJS `DiscoveryModule`: create a class in `src/host-lists/sources/` implementing `HotListSource` with the `@HotSource` decorator, then register it in `hot-lists.module.ts` (see [Add Hot Source (ZH)](./docs/development/add-hot-source.md)):

```typescript
@Injectable()
@HotSource({
  name: 'sourceName',
  title: 'Example Hot List',
  type: 'Hot List',
  link: 'https://example.com',
})
export class ExampleSource implements HotListSource {
  async getList(options: GetListOptions = {}, noCache?: boolean): Promise<HotListGetListResponse[]> {
    // Fetch and normalize hot-list items
  }
}
```

### Documentation Index (ZH)

| Topic | Links |
| --- | --- |
| Getting Started & Config | [Getting Started](./docs/guide/getting-started.md) · [Configuration](./docs/guide/configuration.md) · [Environment Variables](./docs/reference/environment-variables.md) |
| API & Briefings | [API Reference](./docs/reference/api.md) · [AI Daily Brief](./docs/guide/daily-brief.md) · [News Brief](./docs/guide/news-brief.md) |
| History & Scheduling | [Hot History](./docs/guide/history.md) · [Scheduler](./docs/guide/scheduler.md) · [Smart Monitoring](./docs/guide/monitors.md) |
| Architecture & Dev | [Architecture](./docs/development/architecture.md) · [Admin Console Design](./docs/development/admin-console-design.md) · [Smart Monitoring Module](./docs/development/monitors.md) · [Notifications](./docs/development/notifications.md) · [Custom Tasks](./docs/development/custom-tasks.md) |
| Operations | [Docker Deployment](./docs/operations/docker.md) · [PM2 Deployment](./docs/operations/pm2.md) · [Troubleshooting](./docs/operations/troubleshooting.md) |

---

## Disclaimer

- The APIs provided by this project are intended solely for technical research and development testing. Information retrieved via this API is for reference only and comes with no warranties regarding accuracy, reliability, legality, or completeness. The project is not liable for any direct or indirect losses resulting from its use, and reserves the right to modify endpoints, protocols, parameters, or discontinue features at any time.
- This project has no affiliation or partnership with any upstream content provider. All data originates from public channels; users assume full legal responsibility for how they use the retrieved information.
- While reasonable effort is made to filter and organize data, please independently verify critical information before relying on it.
- The project reserves the right to modify, suspend, or restrict access to the API without liability for any resulting loss.

## Acknowledgements

Selected data sources were inspired by https://github.com/imsyy/DailyHotApi.

## License

[MIT](./LICENSE)

---

## Star History

<a href="https://www.star-history.com/#HelTi/daily-hot-api&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=HelTi/daily-hot-api&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=HelTi/daily-hot-api&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=HelTi/daily-hot-api&type=Date" width="100%" />
  </picture>
</a>

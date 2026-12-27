# AGENTS.md

This file gives Codex and other coding agents project-specific guidance for `daily-hot-api`.

## Project Overview

`daily-hot-api` is a NestJS API service for aggregating hot lists from many sources, saving historical hot items to MongoDB, scheduling background fetches, and generating AI-powered daily briefs.

Core stack:

- Node.js >= 24（CI、Dockerfile、.nvmrc 一致；根 package.json 固定 pnpm 版本，workspace 共用 pnpm-lock.yaml，npm >= 11 负责打包和发布）
- NestJS 11
- TypeScript
- MongoDB with Mongoose
- Redis cache
- OpenAI SDK-compatible AI endpoint
- Tavily Search API for brief search enrichment

## Important Directories

```text
bin/
  daily-hot-api.js        npm bin shim (requires dist/cli/index.js)
apps/admin-web/           Private React + Vite workspace, bundled into dist/admin-web/
  src/pages/dashboard/    管理后台总览（Dashboard）
  src/pages/hot-live/     实时热点与 AI 解读
  src/pages/hot-history/  热点历史查询与手动抓取
  src/pages/settings/     运行时配置与消息通知渠道设置
  src/pages/tasks/        定时任务调度、推送策略与自定义任务
  src/pages/monitors/     智能监控（规则列表 / 五段式编辑器 / 命中与推送记录 / 全局设置与在线启停）
  src/pages/workflows/    自定义简报工作流管理页（列表 / 画布 / 详情 / 运行详情）
views/
  home.hbs                服务首页模板
  x-posts.hbs             X 帖子访客页
  feeds-directory.hbs     自定义简报公开目录（/feeds）
  feeds-detail.hbs        自定义简报阅读页（/feeds/:slug 与 ?issue=）
  feeds-error.hbs         简报不可读时的通用 404 页
src/
  app.module.ts
  config/                 App configuration and validation
  cache/                  Redis-backed cache service
  database/               Mongoose schemas and repositories
    schemas/workflow*.schema.ts        6 个工作流集合（自定义简报）
    repositories/workflow*.repository.ts
    schemas/monitor-*.schema.ts        6 个智能监控集合（autoCreate/autoIndex 关闭，按需建索引）
    repositories/monitor-*.repository.ts
  host-lists/             Hot list sources and source registry
  history/                Historical hot item query APIs
  scheduler/              Scheduled hot data fetch tasks
  daily-brief/            AI daily brief module
  news-brief/             Generic multi-category news brief module
  workflows/              自定义简报工作流：定义 / 执行 / 调度 / 公开 Feed
  monitor-events/         零依赖事件桥（解耦热榜/X 抓取与智能监控）
  monitors/               智能监控引擎（预筛 / 批量 AI 判定 / 联网背景 / 合并邮件与静音时段 / 试跑）
  custom-tasks/           自定义定时任务（私人 AI 每日报告、近几天防重复与邮件推送）
  admin/                  Admin console（含 admin/dashboard/ 总览只读 BFF、admin/monitors/、admin/workflows/、admin/custom-tasks/ 管理 API）
  cli/                    npm CLI: start/stop/status/restart/logs
  http/                   Shared HTTP client for source fetching
  token/                  Token/signature helpers for selected sources
  notifications/          可扩展消息通知模块（支持邮箱/飞书/钉钉/Telegram/Webhook 失败告警与多渠道报告推送）
  deployment-settings/    Startup-layer Mongo/Redis connection overrides (deployment-settings.json)

docs/
  *.md                    Feature notes and maintenance context for future AI agents
  daily-brief.md          Daily brief backend/API documentation
  daily-brief-frontend.md Daily brief frontend display guidance
```

## Common Commands

```bash
corepack enable pnpm
pnpm install --frozen-lockfile
pnpm run build
pnpm exec eslint "src/**/*.ts"
pnpm run format
pnpm run start:prod
pnpm run dev
pnpm run test:admin
pnpm run docs:build
```

Notes:

- `pnpm run lint` checks the server, tests and React workspace. Use `pnpm exec eslint "src/**/*.ts"` for a server-only check.
- `pnpm run format` formats all `src/**/*.ts` and `test/**/*.ts`.
- `pnpm run test:admin` 跑 `apps/admin-web` 的纯前端 Jest 用例（工作流画布辅助函数、排期 revision 等），不依赖 MongoDB，CI 与发布前都跑。
- `pnpm run test:e2e` 中 `test/workflows.e2e-spec.ts` 与 `test/x-posts.e2e-spec.ts` 需要真实 MongoDB；本地跑要显式给 `WORKFLOWS_TEST_MONGO_URI` / `X_POSTS_TEST_MONGO_URI`（都指向 6.0 测试实例），CI 由 job 级 env 指向 mongo:6.0 service。缺变量时相关用例整组 skip，不要以为“通过”了。
- 发布前除构建与测试外还要 `pnpm run docs:build`（VitePress 死链/语法校验）和 `npm pack --dry-run`（体积与 `files` 白名单）。
- If a dev/prod server is already using the configured port, run temporary verification with a different port, for example:

```bash
PORT=6699 BRIEF_ENABLED=false pnpm run start:prod
```

CLI（先 `pnpm run build`，再用 `node bin/daily-hot-api.js` 等价于全局命令）：

```bash
node bin/daily-hot-api.js --help
node bin/daily-hot-api.js status
DAILY_HOT_API_HOME=/tmp/dha-home node bin/daily-hot-api.js start -d --port 6699 --config .env
DAILY_HOT_API_HOME=/tmp/dha-home node bin/daily-hot-api.js stop
```

## CLI（npm 包）

`package.json` 已配置为可发布的 CLI 包：npm 包名 `@ttkit/daily-hot-api`（scoped），bin 命令名 `daily-hot-api`，`files` 白名单（`bin/ dist/ views/ .env.example`）、`main: dist/main.js`、`publishConfig.access: public`、`publishConfig.registry: https://registry.npmjs.org/`、`prepublishOnly` 构建，并移除了 `private`。**当前仓库版本为 `0.12.0`（发版中），npm 最新发布版本为 `0.11.0`**（新增智能监控模块、管理后台在线一键启停与 7 组 31 项运行时配置，以及文档首页交互式改版与实景截图）；Agent Skill 的 `CLI_PIN` / `cli-version` 暂时保持 `0.7.0`，等 `0.12.0` 在 npmjs 上确认可安装后再统一升级。下次 CLI 发版后仍须先确认新版本可从 npmjs 安装，再更新 pin（见下文「`CLI_PIN` 的升级时机」）。非 scoped 的 `daily-hot-api` 与 npm 上已有的 `dailyhotapi` 太相似而无法注册，不要改回；npm 若把首版/新版本放入 staged 队列，需要维护者在 npmjs.com 的 Staged Packages 页面用 2FA 审批。发布推荐 Trusted Publishing：`.github/workflows/publish.yml` 通过 GitHub Actions OIDC 发布（npm 包设置里的 Trusted Publisher 填写 `HelTi` / `daily-hot-api` / `publish.yml`，Allowed actions 勾选 `npm publish`），本地 token 发布仍可用。CLI 文档在 `docs/guide/cli.md`。

代码结构：

```text
bin/daily-hot-api.js       npm bin shim，require dist/cli/index.js 并调用 main()
src/cli/index.ts           命令分发 + main() 错误处理
src/cli/args.ts            参数解析、命令/选项兼容性校验
src/cli/help.ts            全局与各命令帮助文本
src/cli/paths.ts           包根目录、bin 路径、状态目录、配置文件解析
src/cli/env.ts             .env 合并（不覆盖已有环境变量）、端口解析
src/cli/run-state.ts       运行状态文件、PID/命令行校验、端口探测
src/cli/health.ts          /health 就绪探测
src/cli/log-file.ts        日志尾部读取与增量读取
src/cli/commands/          start / stop / status / restart / logs
```

行为约定：

- `daily-hot-api`（无参数）等价 `start`，在前台就地复用 `bootstrap()` 启动 Nest 应用；`start -d` 通过 `bin/daily-hot-api.js` 派生 detached 子进程，父进程轮询状态文件与 `/health`（最多 60 秒）后退出。
- `stop/status/restart` 依赖状态目录（默认 `~/.daily-hot-api`，`DAILY_HOT_API_HOME` / `--home` 可覆盖）中的 `daily-hot-api.json`；`logs` 只读 `<home>/logs/daily-hot-api.log`，不依赖状态文件。
- PID 通过 `ps` 校验是否仍是 daily-hot-api 进程，避免 PID 复用误杀。校验只匹配状态文件记录的 `entry` 与包内 `bin/dist` 入口路径（`processLooksLikeService(pid, { entry })`），**不要**把裸包名加回 markers：仓库目录、状态目录、日志路径里都含 `daily-hot-api`，任何在这些路径上工作的进程都会被误判。PS 不可用（Windows、受限沙箱）时退化为「存活即信任」。PID 存活但确认不属于本服务时，`stop` 会保留状态文件并提示用 `--force`，`status` 也保留状态文件；只有进程已退出或状态文件损坏时才自动清理。
- `restart` 在旧实例停止失败时直接中止，不会继续启动新进程。
- 后台日志写入 `<home>/logs/daily-hot-api.log`；前台模式标准输出到终端，不写日志文件。日志超过 10 MB 时在下一次 `start -d` 打开日志前轮转为 `.log.1` ~ `.log.3`（后台进程继承 fd，运行期间换不了文件）；`logs --clear` 原地清空。
- 配置优先级：`--config` > `DAILY_HOT_API_ENV_FILE` > `<cwd>/.env` > `<home>/.env`；端口优先级：`--port` > `PORT` > 6689；监听地址优先级：`--host` > `HOST` > 0.0.0.0。**例外：`ADMIN_MODE` 只认 CLI 选定的配置文件**（缺省或留空即 `off`），父进程导出的同名变量不会生效——避免运维 shell 里的 `ADMIN_MODE=manage` 泄漏进 Agent Skill 的最小实例；直接 `node dist/main` 启动时仍按正常优先级。绑定到具体地址时，端口检查和 `/health` 探测都要用 `probeHost()` 换算出的地址，否则会假阴性。
- 不要使用 `--env-file`：Node.js 24 会抢先解析该参数（即使位于脚本路径之后），文件不存在时直接以退出码 9 失败。帮助和文档统一使用 `--config`，args 解析器保留 `--env-file` 作为兼容别名。
- `/health` 判定不只看状态码：`checkHealth` 会校验响应体形状（`status` + `checks`），避免端口被其他服务占用时误判健康。
- `src/main.ts` 导出 `bootstrap()` 与 `resolveViewsDir()`，仅在 `require.main === module` 时自动启动，供 CLI 复用；`app.listen(port, host)` 的 host 来自 `HOST`；模板目录优先从包根目录 `views/` 解析，兼容全局安装后在任意 cwd 运行，`cwd/views` 作为兜底。
- 退出码：`0` 成功、`1` 运行错误、`2` 用法错误、`3` status 未运行。
- 发布前：`pnpm run build`、`pnpm run pack:check`，确认 tarball 不含 `.env`、docs 缓存或测试文件；`prepublishOnly` 会自动构建。CLI 单元测试在 `src/cli/*.spec.ts`，真实生命周期冒烟测试在 `test/cli/lifecycle-smoke.mjs`（`pnpm run test:cli`，用临时状态目录和空闲端口，CI 会跑）。

## Agent Skill（skills/daily-hot-api）

仓库内维护一个公开的 Agent Skill，供 Claude Code、Codex、Cursor、Copilot、OpenCode、OpenClaw 等宿主通过 `npx skills add HelTi/daily-hot-api` 安装。它包装已发布的 CLI，不修改 `src/` 业务代码。

结构：

```text
skills/daily-hot-api/
  SKILL.md                 # 只允许官方 6 个 frontmatter 字段；<500 行
  scripts/daily-hot.mjs    # 唯一入口：doctor/ensure/status/sources/hot/history/brief/stop
  scripts/lib/             # cli/http/service/errors，仅 Node 内置模块
  references/              # api/sources/history/daily-brief/remote-deploy/troubleshooting
test/skill/*.test.mjs      # node:test，mock HTTP，不依赖外网
evals/daily-hot-api/       # 触发评测集 + run-trigger-eval.mjs（catalog/claude/codex）
.github/workflows/skill-ci.yml
```

约定：

- skill 声明最低兼容 CLI 版本（`scripts/lib/cli.mjs` 的 `CLI_PIN` + `SKILL.md` metadata）：本地 CLI >= 该版本时复用，否则 npx 使用该精确版本，禁止 `@latest`；CLI 发版后 1 周内评估更新 pin、`compatibility`、references，并跑测试。
- 启动标记 `.started-by-skill` 的生命周期是正确性要点：在 CLI 确认进程已起来之后、健康检查之前写入；只有 CLI `stop` 返回 0 才删除。健康检查失败或 `stop` 失败都必须保留标记，否则实例再也停不掉。
- 实例探测先用标记里的 `baseUrl` 打 `/health`（命中就不 spawn CLI），`detectCli()` 结果在进程内缓存；`ensure` 发现旧的 skill 实例不健康时会先 stop 再起新的。
- `runCommand` 默认在 `os.tmpdir()` 里执行 CLI，**不要**改成继承 cwd：npx 发现 cwd 所在项目能提供同名 bin（package.json 声明了 `daily-hot-api`，或有 `node_modules/.bin/daily-hot-api`）时会无视 `@<version>` 直接跑那个命令，`CLI_PIN` 被静默绕过。在本仓库里跑 skill 就会命中这个坑。
- 自动启动的实例写 `HOST=127.0.0.1`，只绑定回环地址（`HOST` 由 CLI 0.1.3 引入，`CLI_PIN` 已固定 0.7.0）。
- **`CLI_PIN` 的升级时机**：只有在 `npm view @ttkit/daily-hot-api version --registry=https://registry.npmjs.org/` 确认新版本真正可安装之后才改（npm 会把新版本放进 staged 队列，要维护者用 2FA 审批；审批后镜像还可能滞后几十分钟）。提前改会让 skill 去 npx 一个不存在的版本，所有用户直接失败。要改的位置和发布后清单见 `docs/guide/cli.md` 的「发布后：同步 Agent Skill 的 CLI 固定版本」。
- `--param` 的 key 允许字母开头的字母/数字/`_`/`-`（含驼峰，如 `pageSize`，服务端 DTO 有这个字段）；所有用法校验都要在 `ensureService()` 之前完成，别让用法错误先等一次 npx 下载。
- 只读原则：skill 不调用 `POST /api/briefs/generate`、`DELETE`、`scheduler/*` 写接口；`stop` 只停自己启动的实例。
- 自动启动的隔离实例使用最小配置（不开简报、不连 Mongo，状态目录 `~/.daily-hot-api-skill`），不读取用户 cwd `.env`。
- 退出码与 CLI 不同：skill 用 `0/2/3/4/5`（5=未运行，CLI 的 3=未运行），改脚本时同步 `references/api.md` 与 `SKILL.md`。
- frontmatter 只写 `name/description/license/compatibility/metadata`（不要加自定义顶层字段）；`name` 必须与目录名一致。
- 修改 API 行为、热榜来源或 CLI 选项时，同步更新 `references/`、`docs/guide/agent-skill.md`、`docs/development/agent-skill.md` 和相关测试。
- `description` 不要写死来源数量（加来源就会失真，而改 description 必须重跑触发评测），用「60+」。
- 修改 `description` 后必须重跑触发评测：`node evals/daily-hot-api/run-trigger-eval.mjs --dry-run`（CI）；发布前用 catalog + 至少一个真实宿主各跑一次并达到阈值。
- 新增/删除热榜来源要同步 `skills/daily-hot-api/references/sources.md`，skill CI 会对比来源注册表与该文档，不一致直接失败。
- 验证：`pnpm run test:skill`（等价 `node --test test/skill/*.test.mjs`）、`node evals/daily-hot-api/run-trigger-eval.mjs --dry-run`、`agentskills validate skills/daily-hot-api`、`npx -y skills@1.7.4 add . --list`。

## Configuration

Defaults and validation rules live only in `src/config/validation.schema.ts`. `src/config/configuration.ts` just parses `process.env` through that schema, so it needs no edit when adding a variable.

When adding a new environment variable, update:

- `src/config/validation.schema.ts`
- `.env.example`
- `docs/reference/environment-variables.md`

`PORT` 和 `HOST` 还要同步 CLI 侧：`src/cli/paths.ts` 的默认值常量、`src/cli/env.ts` 的解析函数、`src/cli/help.ts` 和 `docs/guide/cli.md`。

Daily brief code must not call `ConfigService` directly. Read settings through `DailyBriefConfigService` (`src/daily-brief/daily-brief.config.ts`), which uses `getOrThrow` so defaults live only in `validation.schema.ts`. When adding a daily brief variable, add a typed getter there too.

Daily brief variables:

```bash
BRIEF_ENABLED=true
BRIEF_CRON_EXPRESSION=0 12 * * *
BRIEF_TIMEZONE=Asia/Shanghai
BRIEF_SOURCES=cls,yicai,wallstreet,jin10,tonghuashun,eastmoney,gelonghui
BRIEF_LOOKBACK_HOURS=24
BRIEF_TOP_ITEMS_PER_SOURCE=10
BRIEF_MAX_TOPICS=12
BRIEF_GENERATING_TIMEOUT_MINUTES=30
BRIEF_SOURCE_CONCURRENCY=3
BRIEF_SEARCH_CONCURRENCY=3

OPENAI_API_KEY=skxxx
OPENAI_API_BASE_URL=https://api.deepseek.com
AI_MODEL=deepseek-v4-flash
AI_TIMEOUT_MS=120000
AI_MAX_RETRIES=2

TAVILY_API_KEY=tvly-dev-xxx
TAVILY_MAX_RESULTS=5
TAVILY_TIMEOUT_MS=10000
```

Do not print real API keys from `.env` in final responses or logs.

自定义简报工作流变量（默认关闭）：

```bash
WORKFLOWS_ENABLED=false
# 允许 official.read 节点访问的官网策略映射：策略名 -> HTTPS URL 前缀数组
WORKFLOWS_OFFICIAL_SOURCES={}
```

- `WORKFLOWS_ENABLED` 默认 `false`。工作流真正生效还要求 `ADMIN_MODE=read|manage`（`off` 时跳过调度、索引与公开入口，启动日志会 warn）。
- `WORKFLOWS_OFFICIAL_SOURCES` 是 JSON 对象：键为策略名（字母/数字开头，允许 `_`、`-`，≤ 64 字符），值为非空 HTTPS URL 前缀数组。前缀必须 HTTPS、默认端口 443、禁止 IP 字面量 / `localhost` / 凭据 / query / hash，保存为 `origin + pathname` 并去重；JSON 或任一 URL 不合法会让**启动失败**，不会带半截配置运行。示例：

```dotenv
WORKFLOWS_OFFICIAL_SOURCES={"tool-official":["https://releases.example.org/notes/"],"gov-notice":["https://www.example.gov.cn/notice/"]}
```

工作流直接复用 `OPENAI_*` / `AI_*` / `TAVILY_*` / `DEEPSEEK_SEARCH_*` 与 Mongo、`ADMIN_MODE`，没有单独的模型或搜索密钥变量。修改这些变量都需要重启（运行时配置白名单不含 `WORKFLOWS_*`）。

## Daily Brief Module

The daily brief feature lives in `src/daily-brief`.

Key files:

```text
src/daily-brief/daily-brief.module.ts
src/daily-brief/daily-brief.controller.ts
src/daily-brief/daily-brief.service.ts
src/daily-brief/daily-brief.scheduler.ts
src/daily-brief/daily-brief.config.ts
src/daily-brief/utils/brief-date.ts
src/daily-brief/utils/concurrency.ts
src/daily-brief/clients/ai-analysis.client.ts
src/daily-brief/clients/tavily-search.client.ts
src/daily-brief/interfaces/daily-brief.interface.ts
src/daily-brief/dto/generate-brief.dto.ts
src/database/schemas/daily-brief.schema.ts
src/database/repositories/daily-brief.repository.ts
```

Behavior:

- Reads configured sources from `BRIEF_SOURCES`.
- Refreshes configured hot list sources through `FetchHotDataTask`, so a source disabled in `source_configs` is skipped and only logged as a warning. `BRIEF_SOURCES` alone does not enable a source.
- Saves fetched hot items to the existing history repository. Saved items are first-seen snapshots: `$setOnInsert` only, so `hot` / `title` / `timestamp` never change after the first write.
- Analyzes only the first `BRIEF_TOP_ITEMS_PER_SOURCE` items per source. Current default is 10.
- Uses Tavily to enrich up to `BRIEF_MAX_TOPICS` candidate topics, at most `BRIEF_SEARCH_CONCURRENCY` at a time. `PROMPT_BUDGET` in `src/daily-brief/clients/ai-analysis.client.ts` caps what reaches the model (60 items, 12 evidence blocks); `BRIEF_MAX_TOPICS` is validated against that cap, so raising it past 12 fails at startup instead of being truncated silently.
- Uses the OpenAI SDK with `OPENAI_API_BASE_URL` and `AI_MODEL`.
- All external calls are bounded: `TAVILY_TIMEOUT_MS` per search, `AI_TIMEOUT_MS` / `AI_MAX_RETRIES` per analysis.
- Rejects an analysis without a summary or without topics, so an empty AI response is recorded as `failed` rather than `success`.
- Parses AI content defensively before giving up: strips Markdown fences, repairs a premature root-object close (`{"summary":..,"highlights":[..]},"topics":[..]}`), and extracts the first complete JSON value. When parsing or validation still fails (invalid JSON, empty content, missing summary/topics), it re-requests the model up to 3 attempts (`ANALYSIS_PARSE_ATTEMPTS` in `src/daily-brief/clients/ai-analysis.client.ts`). This content-level retry is separate from `AI_MAX_RETRIES`, which only covers SDK HTTP retries.
- A brief stuck in `generating` for longer than `BRIEF_GENERATING_TIMEOUT_MINUTES` is treated as stale and may be regenerated without `force`.
- `claimGeneration` also resets a retried `failed` brief to `generating` and `$unset`s its old `error`, so `GET /api/briefs/:date` does not report `failed` plus a stale error for the whole retry. It never touches a `success` record: a forced regeneration must keep serving the old content and `markFailed`'s `previousSuccess` branch depends on it. `src/news-brief` does the same thing per category.
- History reads pass `BRIEF_TOP_ITEMS_PER_SOURCE` as `getDataByTimeRange`'s optional `limit`. Without it the lookback window loads every stored document for that source just to keep the first N; `{ source: 1, timestamp: -1 }` already covers the sort.
- `GET /api/briefs/config` reports `enabled` from the scheduler's live state, so it reflects `scheduler/start` and `scheduler/stop`.
- Saves generated briefs to MongoDB.
- Stores `rawInputItems` and `searchEvidence` for backend debugging, but does not return them by default.

Public brief APIs default to frontend-safe responses. Use `includeDebug=true` only for backend debugging:

```bash
GET /api/briefs/latest?includeDebug=true
GET /api/briefs/2026-07-05?period=daily&includeDebug=true
```

## Daily Brief API Summary

```text
POST   /api/briefs/generate
GET    /api/briefs/config
GET    /api/briefs/latest
GET    /api/briefs/:date
GET    /api/briefs
DELETE /api/briefs/:date
DELETE /api/briefs/history

GET    /api/briefs/scheduler/status
POST   /api/briefs/scheduler/start
POST   /api/briefs/scheduler/stop
POST   /api/briefs/scheduler/reconfigure
```

No endpoint has built-in authentication. `POST /api/briefs/generate` (spends AI and Tavily quota), both `DELETE` routes, and the `scheduler/*` routes are expected to be restricted at the reverse proxy / gateway layer. Do not add auth to these without asking the maintainer first.

Examples:

```bash
curl http://localhost:6689/api/briefs/config

curl -X POST http://localhost:6689/api/briefs/generate \
  -H 'Content-Type: application/json' \
  -d '{"sources":["cls"],"period":"manual-test","force":true}'

curl http://localhost:6689/api/briefs/latest

curl -X DELETE 'http://localhost:6689/api/briefs/history?olderThan=1m'
```

## News Brief Module

The generic news brief feature lives in `src/news-brief` and is intentionally separate from `src/daily-brief`: its own `/api/news-briefs` namespace, its own `newsbriefs` collection, its own `NEWS_BRIEF_*` config, and a unified item contract (title / summary / content / source) shared by every category. `src/daily-brief` behavior and the `/api/briefs` responses must not change.

Key files:

```text
src/news-brief/news-brief.module.ts
src/news-brief/news-brief.controller.ts
src/news-brief/news-brief.service.ts
src/news-brief/news-brief.scheduler.ts
src/news-brief/news-brief.config.ts
src/news-brief/categories/news-category.registry.ts
src/news-brief/clients/news-brief-ai.client.ts
src/news-brief/clients/news-brief-search.service.ts
src/news-brief/interfaces/news-brief.interface.ts
src/news-brief/dto/generate-news-brief.dto.ts
src/news-brief/dto/news-brief-date-param.dto.ts
src/news-brief/dto/list-news-briefs-query.dto.ts
src/database/schemas/news-brief.schema.ts
src/database/repositories/news-brief.repository.ts
```

Behavior:

- Categories are code-defined in `categories/news-category.registry.ts`: `finance`（财经）, `general`（综合新闻）, `tech`（科技）, `sports`（体育）. There is no `auto` category. `NEWS_BRIEF_CATEGORIES` only selects and orders them; an unknown code fails at startup. `NewsBriefScheduler.onModuleInit` validates every registered profile (not just the enabled ones) against the live `HotListsService` registry, so a typo in a disabled profile's sources still fails fast. It has to stay in `onModuleInit`: source discovery is not done at construction time.
- The finance category only summarizes news; it does not map stocks or industry chains. `/api/briefs` remains the only feature producing A-share analysis.
- Reads settings through `NewsBriefConfigService` (same `getOrThrow` pattern as `DailyBriefConfigService`); defaults live only in `src/config/validation.schema.ts`.
- Refreshes the category's hot list sources through `FetchHotDataTask` and reads history through `HotItemRepository.getDataByTimeRange`. A source disabled in `source_configs` only logs a warning and does not block other sources.
- One `generate()` call refreshes each source at most once. Categories share sources (`weibo` / `baidu` / `zhihu` / `toutiao` / `sina-news` are in both `general` and `sports`) and the refresh is `noCache=true`, so the in-flight promise is cached per source in a per-run `GenerationRun`. Do not drop that memo: it turns into duplicate upstream requests plus duplicate history writes.
- History reads pass `NEWS_BRIEF_TOP_ITEMS_PER_SOURCE` as `getDataByTimeRange`'s optional `limit`. Without it a 24h window loads every stored document for that source just to keep the first N; `{ source: 1, timestamp: -1 }` already covers the sort.
- Merges fresh and historical candidates by `{source, url}`, de-dupes, interleaves sources, then truncates to `NEWS_BRIEF_MAX_CANDIDATES`. The interleave bound is the longest per-source bucket, **not** `NEWS_BRIEF_TOP_ITEMS_PER_SOURCE`: fresh and history each contribute up to N items per source, so bounding by N throws away half the candidates before `NEWS_BRIEF_MAX_CANDIDATES` is reached (worst with a `sources` override or when most sources fail).
- `NewsBriefAiClient` builds a category-agnostic prompt, requests JSON, validates with zod, backfills `source` from `sourceRef` (the model never sees URLs), and drops invalid items. Zero valid items is recorded as `failed`, never written as an empty `success`.
- Status machine matches the daily brief: atomic claim + `generationId` + heartbeat + unique index `{ briefDate, period, category }`. A forced regeneration failure keeps the previous `success` content.
- `claimGeneration` also resets a retried `failed` record to `generating` and `$unset`s its old `error`, so `/digest` and `/:date` do not report `failed` plus a stale error for the whole retry. It never touches a `success` record: a forced regeneration must keep serving the old content and `markFailed`'s retained branch depends on it.
- `generate()` always returns one `results[]` entry per category: each `generateForCategory` call is wrapped in a `.catch` that turns an unexpected throw (a Mongo hiccup around the claim, before any `markFailed` is possible) into that category's `failed` result instead of a 500 that discards the other categories' work.
- `POST /api/news-briefs/generate` is disabled by default (`NEWS_BRIEF_MANUAL_GENERATE_ENABLED=false`, responds 403). Only ops should enable it temporarily; frontends must only call the read-only GET routes.
- Search enrichment (P1, default off): `isSearchActive(profile)` gates it on three conditions — `NEWS_BRIEF_SEARCH_ENABLED=true`, the category profile's `search === true`, and `NewsBriefSearchService.isConfigured()`. It is configuration-only on purpose, so the prompt shape does not drift with per-query results. When active, `buildSearchEvidence` enriches up to `NEWS_BRIEF_SEARCH_MAX_QUERIES` de-duplicated candidates, at most `NEWS_BRIEF_SEARCH_CONCURRENCY` at a time. The query is `title + desc` truncated to `NEWS_BRIEF_SEARCH_QUERY_MAX_CHARS` (≤ 2000); providers come from `NEWS_BRIEF_SEARCH_PROVIDERS`; a failed query degrades to empty evidence without blocking generation; successful queries are cached 1 hour (`news-brief:search:v1:*`). Only an active gate raises the prompt content target from 300 to 600 chars — with the switch on but no provider key, or a category that opts out, it stays 300 so the model does not pad 600 chars out of a title and a one-line desc.
- Search reuses `TavilySearchClient` / `DeepseekSearchClient` from `src/daily-brief/clients/`. `DailyBriefModule` now exports those two clients (export-only change, no behavior change) and `NewsBriefModule` imports `DailyBriefModule` plus `CacheModule`. Search keys are the existing `TAVILY_*` / `DEEPSEEK_SEARCH_*` variables; there are no new key variables.
- `GET /api/news-briefs/digest` aggregates up to one brief per category with N `findOne` reads. Its `status` is a read-layer state: `success | generating | failed | missing`, where `missing` means no document for that date (the DB enum stays three-valued) and `brief` is `null`.
- `GET /api/news-briefs` is a paginated summary list (`page`, `limit`, `category`, `status`, `period`) backed by `NewsBriefRepository.list()`, which uses an aggregation pipeline (`$match` / `$sort` / `$skip` / `$limit` / `$project` with `$size`). It returns no `items` / `highlights`; keep the pipeline MongoDB 6.0 compatible and covered by `src/database/repositories/mongo-compatibility.spec.ts` (the spec explicitly instantiates `NewsBriefRepository`).
- `DELETE /api/news-briefs/:date?category=&period=` and `DELETE /api/news-briefs/history?olderThan=|beforeDate=&category=` are destructive and have no auth. `category` is required for date deletes; `olderThan` and `beforeDate` are mutually exclusive. Document safe `deletedCount: 0` no-op checks and never expose them to the frontend.
- Default responses hide `rawInputItems` and `searchEvidence`; `includeDebug=true` is backend debugging only. A lookup with no data returns `200` with an empty body. Frontend integration guide: `docs/development/news-brief-frontend.md`.

News brief variables:

```bash
NEWS_BRIEF_ENABLED=false
NEWS_BRIEF_CRON_EXPRESSION=30 8 * * *
NEWS_BRIEF_TIMEZONE=Asia/Shanghai
NEWS_BRIEF_CATEGORIES=finance,general,tech,sports
NEWS_BRIEF_LOOKBACK_HOURS=24
NEWS_BRIEF_TOP_ITEMS_PER_SOURCE=8
NEWS_BRIEF_MAX_CANDIDATES=40
NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY=8
NEWS_BRIEF_SOURCE_CONCURRENCY=3
NEWS_BRIEF_CATEGORY_CONCURRENCY=1
NEWS_BRIEF_GENERATING_TIMEOUT_MINUTES=30
NEWS_BRIEF_MANUAL_GENERATE_ENABLED=false

NEWS_BRIEF_SEARCH_ENABLED=false
NEWS_BRIEF_SEARCH_MAX_QUERIES=6
NEWS_BRIEF_SEARCH_CONCURRENCY=3
NEWS_BRIEF_SEARCH_QUERY_MAX_CHARS=2000
NEWS_BRIEF_SEARCH_PROVIDERS=tavily,deepseek
```

AI model settings are shared with the daily brief (`OPENAI_API_KEY`, `OPENAI_API_BASE_URL`, `AI_MODEL`, `AI_TIMEOUT_MS`, `AI_MAX_RETRIES`); search keys are the existing `TAVILY_API_KEY` / `DEEPSEEK_SEARCH_API_KEY` etc. No new key variables.

## News Brief API Summary

```text
POST   /api/news-briefs/generate            # disabled by default, 403
GET    /api/news-briefs/config
GET    /api/news-briefs/categories
GET    /api/news-briefs/digest?categories=&date=&period=
GET    /api/news-briefs/latest?category=&period=&includeDebug=
GET    /api/news-briefs?page=&limit=&category=&status=&period=
GET    /api/news-briefs/:date?category=&period=&includeDebug=
DELETE /api/news-briefs/:date?category=&period=
DELETE /api/news-briefs/history?olderThan=|beforeDate=&category=

GET    /api/news-briefs/scheduler/status
POST   /api/news-briefs/scheduler/start
POST   /api/news-briefs/scheduler/stop
POST   /api/news-briefs/scheduler/reconfigure
```

`GET /api/news-briefs/latest` requires `category`; `period` defaults to `daily`. The digest `missing` status is read-layer only (no DB record for that date). There is no built-in authentication: the write routes (`POST /generate`, both `DELETE` routes, `scheduler/*`) must be restricted at the reverse proxy / gateway layer, and `POST /generate` stays disabled unless ops explicitly turn it on. Do not add auth to these without asking the maintainer first.

Examples:

```bash
curl http://localhost:6689/api/news-briefs/config
curl http://localhost:6689/api/news-briefs/categories
curl 'http://localhost:6689/api/news-briefs/digest?categories=finance,tech'
curl 'http://localhost:6689/api/news-briefs?page=1&limit=20&period=daily'
curl 'http://localhost:6689/api/news-briefs/latest?category=tech'
curl 'http://localhost:6689/api/news-briefs/2026-11-08?category=tech'

# destructive routes: safe no-op checks first (expect deletedCount: 0)
curl -X DELETE 'http://localhost:6689/api/news-briefs/1900-01-01?category=tech&period=manual-test'
curl -X DELETE 'http://localhost:6689/api/news-briefs/history?beforeDate=1900-01-01'
```

Verification after `pnpm run build`:

```bash
PORT=6699 BRIEF_ENABLED=false NEWS_BRIEF_ENABLED=false pnpm run start:prod
curl http://localhost:6699/api/news-briefs/config
curl http://localhost:6699/api/news-briefs/categories
curl http://localhost:6699/api/news-briefs/scheduler/status
curl 'http://localhost:6699/api/news-briefs/digest?categories=finance,tech'
curl 'http://localhost:6699/api/news-briefs?page=1&limit=20'
curl 'http://localhost:6699/api/news-briefs/latest?category=tech'     # 200, empty body
curl -X POST http://localhost:6699/api/news-briefs/generate           # 403 while disabled
```

## Workflows Module（自定义简报工作流）

0.5.0 新增，独立于两类简报：自己的模块、6 个集合、公开路由 `/feeds` + `/api/feeds/*`、系统任务键 `workflow-dispatch`。设计见 `docs/development/brief-workflow-architecture.md` / `brief-workflow-implementation.md`，用户指南 `docs/guide/brief-workflow.md`。

关键文件：`src/workflows/`（`workflows.module.ts`、`workflows.config.ts`、纯类型 `workflow.types.ts`、`definition/` 节点与编译器、`connectors/` 搜索/官网 SSRF/热榜/历史、`execution/` 执行器/窗口/额度账本、`persistence/`、`workflow-dispatch.scheduler.ts`、`feeds.controller.ts`、`feed-reader.controller.ts`、`feed-no-store.interceptor.ts`、`feed-presentation.ts`、`feeds-public.service.ts`）；`src/admin/workflows/`（管理 API）；6 个 `src/database/schemas/workflow*.schema.ts` + 对应 repository；`views/feeds-{directory,detail,error}.hbs`；`apps/admin-web/src/pages/workflows/`（列表/画布/运行详情）；`test/workflows.e2e-spec.ts`。

门控：`active = WORKFLOWS_ENABLED && ADMIN_MODE !== 'off'` 才注册 `workflow-dispatch`、按需建索引、挂载 `/feeds` 与 `/api/feeds/*`；`WORKFLOWS_ENABLED=true` 且 `ADMIN_MODE=off` 只打 warn 并全部跳过；`manageEnabled = WORKFLOWS_ENABLED && ADMIN_MODE === 'manage'` 才开放 `/api/admin/workflows/*`、后台菜单与会话 `workflowsEnabled`。公开入口未启用时统一 `404`。

数据库与索引：`workflows` / `workflow_versions` / `workflow_results` / `workflow_evidence` / `workflow_previews` / `workflow_quota_usage` 全部 `autoCreate: false`、`autoIndex: false`，只有工作流 active 时由 `WorkflowPersistenceService.ensureAllIndexes()`（`WorkflowRunnerService.ensureIndexesReady()` 触发，失败下轮重试）建集合与索引；`workflow_evidence`/`workflow_previews`/`workflow_quota_usage` 分别有 30/7/14 天 TTL。启用时还会在既有 `hotitems` 上按需创建 `{ source: 1, createdAt: -1, _id: -1 }`（名 `workflow_source_createdAt_desc`，供 `getFirstSeenByTimeRange`；大表建索引可能耗时且需 `createIndex` 权限，失败只影响历史查询）。不要把这些索引改回 schema 自动创建。

调度与审计：`workflow-dispatch`（`WORKFLOW_DISPATCH_TASK_KEY`，展示名「自定义简报调度」，`staleAfterMinutes=5`，默认每分钟）先原子预留 `pendingSlot`（固定版本/窗口/批次）再按幂等键 `cron/<ISO>` 入队，成功后才推进 `nextRunAt`；崩溃先恢复预留，停机超 24 小时只补最近一档；单栏目另有 `workflow_results` 的 `workflowId + running` 唯一部分索引 + 租约/心跳。栏目终态补写 `task_runs` 审计行：`taskKey = workflow/<workflowId>`、`_id = runId`、只写终态（严禁 `running`）、`summary` 带 `workflowName`/`runKind`/`attemptSeq`；`AdminTaskRun.taskKey` 支持 `` `workflow/${string}` ``。任务中心只在 manageEnabled 时显示与允许触发该任务。

额度账本：`workflow_quota_usage` 按 `{ workflowId, dateUtc }` 唯一、UTC 日分桶，`reserve`/`release` 以回执键幂等；搜索/原文/模型三类分别受执行版本 `limits` 与栏目 `dailyLimits`（默认 20/40/10）双重限制，平台硬上限 6/12/3 次、40 条证据、180 秒；编译、试跑、正式执行、重试共用日账本，耗尽以 `budget_exhausted` 结束并进入「需要处理」。

公开 Feed 契约：`GET /api/feeds/:slug/v:major/{schema,latest,status}` 与 `GET /feeds`、`GET /feeds/:slug[?issue=]`；`latest` 无期次 `204`、未公开/非法 `404`、存储失败 `503`；全部响应 `Cache-Control: no-store`，`latest` 200 带 `X-Feed-Issue`/`As-Of`/`Release`/`Coverage`/`Observed-Through`（`/api/feeds/*` 经 `Access-Control-Expose-Headers` 暴露；`/api/admin/*` 仍不发 CORS 头）。`reader_and_api` 同时有阅读页与 API，`api_only` 只有 API。公开面无内建鉴权、只读，限流交给网关。

强制约束：曾公开栏目只能下架/归档，不能物理删除（0.5.0 P1 已移除 force 删除与 `?force=true`），slug 永不复用；跨主版变更只能存候选版本并在上线向导切换，旧版 `frozen` 且 `status.migratedTo` 指向新地址；契约结构变更必须升主版（`contract-consistency.ts` 编译期拦截同主版不兼容修订）。

验证：`pnpm exec jest --runInBand src/workflows`；`WORKFLOWS_TEST_MONGO_URI=mongodb://127.0.0.1:27017 pnpm run test:e2e --runInBand`（缺变量整组 skip）；`pnpm run test:admin`；构建后 `curl -i :6699/api/feeds/<slug>/v1/{schema,latest,status}` 与 `/feeds`，关闭时应 404。

## Admin Console / Runtime Settings

管理后台（`/admin/`）与运行时配置覆盖。设计稿：`docs/development/admin-console-design.md`；总览页设计：`docs/development/admin-dashboard-design.md`；操作文档：`docs/development/admin-console.md`。

代码结构：

```text
src/runtime-settings/
  settings.registry.ts            可编辑键白名单、范围、启动值转换、校验、表单行组装
  runtime-settings.service.ts     只读快照、版本、15 秒轮询、就绪/不兼容状态
  runtime-settings.bootstrap.ts   在来源发现完成后初始化（AppModule provider）
  runtime-settings.module.ts      只依赖 DatabaseModule，禁止反向依赖业务模块
src/deployment-settings/
  deployment-settings.registry.ts 启动层连接配置白名单、校验、脱敏、Mongo 默认地址
  deployment-settings.store.ts    deployment-settings.json 原子读写（0600、.bak 备份）、路径解析
  deployment-settings.bootstrap.ts bootstrap() 创建 Nest 前把覆盖写入 process.env
src/admin/
  contracts.ts                    服务端与前端共用的纯类型（不得引入运行时依赖）
  admin-http.ts                   分路径 CORS、/admin 静态资源与跳转
  admin-exception.filter.ts       管理 API 统一错误体 {code,message,fieldErrors?,currentRevision?}
  auth/                           凭据文件加载、scrypt、会话、限流、Origin/CSRF Guard、Cookie
  settings/                       GET/PATCH /settings 与 GET /settings/history
  tasks/                          GET /api/admin/tasks、GET /api/admin/tasks/runs、
                                  PATCH /api/admin/tasks/:taskKey/schedule、
                                  POST /api/admin/tasks/:taskKey/run（202 + 进程内异步执行）
  dto/task.dto.ts                 执行记录查询参数与执行计划保存、预览请求体
  deployment-settings/            GET/PATCH /api/admin/deployment-settings、POST .../test；连接测试与重启提示
  dashboard/                      总览只读 BFF：GET /api/admin/dashboard 与 /dashboard/ingestion（15s/30s 缓存、分区降级）
  workflows/                      自定义简报工作流管理 API（controller + service），见「Workflows Module」
src/task-runs/
  task.registry.ts                可管理任务的注册表（键、展示名、staleAfterMinutes）；键不可改名
  task-runs.service.ts            执行记录：抢占（先 reclaimStale 再 insert running）、收尾、分页查询
  task-runs.module.ts             只依赖 DatabaseModule，供调度器与 AdminModule 导入
src/task-schedules/
  task-schedules.service.ts       统一注册 CronJob，加载和保存每个任务的自动开关、Cron、时区与版本
  task-schedule-plan.ts           校验并编译结构化执行计划，识别可在选择器中表示的旧 Cron
  cron-next-run.ts                nextRunAt 计算（显式传时区；从 src/admin/tasks 迁入）
  task-schedules.module.ts        只依赖 DatabaseModule，各调度器与 AdminModule 共用单例
src/database/schemas/task-schedule.schema.ts
                                  task_schedules：按任务键保存调度计划，无 TTL
src/database/repositories/task-schedule.repository.ts
                                  按配置版本原子写入，首次写入处理 _id 唯一冲突
src/database/schemas/task-run.schema.ts
                                  task_runs：唯一 running 部分索引、TTL 30 天、任务/状态过滤
src/database/repositories/task-run.repository.ts
                                  insertRunning / finish / list / findLatestByTaskKeys / reclaimStale
apps/admin-web/                   私有 React 19 + antd 6 工作区（自写 hash 路由，无 react-router；
                                  页面：登录 / 总览（Dashboard）/ 热点历史 / 运行时配置 / 部署配置 /
                                  变更记录 / 定时任务（系统任务 / 自定义任务 / 执行记录）/
                                  简报工作流（工作流列表、画布编辑、运行详情；仅 workflowsEnabled 时挂菜单与路由））
```

三种 `ADMIN_MODE`：`off`（默认，完全用启动配置、不读库不轮询、管理入口 404）、`read`（读取并应用覆盖，但不开放后台）、`manage`（额外开放登录页与 `/api/admin`）。`read`/`manage` 依赖 MongoDB（会话、覆盖、执行记录）；没有数据库的 npm 用户应保持 `off`，此时启动日志会提示、前端 503 文案也会说明需要 MongoDB。

关键不变量：

- **快照是每次请求的配置来源**。业务代码不要在构造函数里缓存可编辑配置；读取走 `RuntimeSettingsService.get()`（缓存/HTTP）或 `requireSnapshot()`（请求入口，未就绪返回 503）。Cron 回调在 `isReady()` 为 false 时跳过本轮。
- 可编辑键只有 `settings.registry.ts` 里的 31 个：`CACHE_TTL`、`REQUEST_TIMEOUT`、`RSS_MODE`、`NOT_ALLOWED_REFRESH_SOURCE`、`BRIEF_SOURCES`、`BRIEF_TOP_ITEMS_PER_SOURCE`、`BRIEF_MAX_TOPICS`、`NEWS_BRIEF_CATEGORIES`、`NEWS_BRIEF_TOP_ITEMS_PER_SOURCE`、`NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY`、`AI_MODEL`、`OPENAI_API_BASE_URL`、`OPENAI_API_KEY`、`AI_MAX_RETRIES`、`X_POSTS_ENABLED`、`SOCIALDATA_API_KEY`、`SOCIALDATA_TIMEOUT_MS`、`X_POSTS_DAILY_REQUEST_LIMIT`、`MONITORS_ENABLED`、`EMAIL_SMTP_HOST`、`EMAIL_USER`、`EMAIL_PASS`、`EMAIL_TO`、`FEISHU_WEBHOOK_URL`、`FEISHU_WEBHOOK_SECRET`、`DINGTALK_WEBHOOK_URL`、`DINGTALK_WEBHOOK_SECRET`、`TELEGRAM_BOT_TOKEN`、`TELEGRAM_CHAT_ID`、`WEBHOOK_URL`、`WEBHOOK_SECRET`。其中 `OPENAI_API_KEY`、`SOCIALDATA_API_KEY`、`EMAIL_PASS` 以及飞书/钉钉/Telegram/Webhook 的密钥与地址均为可在线修改的密钥字段，且**只写不读**：设置接口只返回 `secret` / `configured` / `baselineConfigured`，真实值不下发浏览器；MongoDB 覆盖项保留原文供业务读取。`OPENAI_API_BASE_URL` 是唯一可在线修改的供应商地址：在线修改须与启动地址同协议、主机和端口；留空只允许同源的 SDK 默认地址。模型调用前再次校验，并拒绝自动重定向。其余供应商密钥（`TAVILY_API_KEY`、`DEEPSEEK_SEARCH_API_KEY`）、Mongo/Redis、调度 Cron、`IGNORE_SAVE_SOURCES`、`NEWS_BRIEF_MANUAL_GENERATE_ENABLED`、来源 enabled/interval 都**不在**白名单内。
- 覆盖集按「键是否存在」判断：`false`、`0`、`[]`、与启动值相同的显式值都算覆盖；`reset` 才删除键。覆盖集没变化时不写库也不递增版本；恢复最后一个键仍保留文档并递增版本。
- **连接配置不能进运行时白名单**：`MONGODB_URI`、`REDIS_*` 是启动层配置，运行时配置存在 MongoDB 里会产生自举问题。它们只保存在 `.env` 同目录（直接用 `node dist/main` 时是 cwd）的 `deployment-settings.json`，由 `bootstrap()` 在导入 `AppModule` 前写入 `process.env`（部署文件优先于 `.env` / 进程环境变量）。管理后台「部署配置」页（`/admin/#/deployment`）只编辑该文件，**重启进程后生效**；不能把这些键加进 `settings.registry.ts`。
- **部署配置安全**：文件必须 `0600`，覆盖写前备份 `.bak`；MongoDB 在 API 中只展示协议、主机列表和库名，Redis 密码只显示是否已配置；试连和恢复继承基于应用文件覆盖前的启动值，生产环境须有可用的启动 MongoDB 连接串才能移除覆盖；写接口要求会话 + Origin + CSRF；文件损坏/结构版本不兼容时启动 fail fast，不能带半截配置启动。`deployment-settings.json` 已在 `.gitignore`，Docker/PM2 部署需挂载持久化；写错 Mongo 地址会导致下次启动失败，恢复方式是改回 `.bak` 或删除文件回退 `.env`。
- 部署配置保存按文件路径串行执行读版本、备份和原子替换。同进程的版本冲突返回 `409 revision_conflict`，共享挂载文件由单个管理进程写入。Redis 密码绑定目标的地址和端口。更换 Redis 目标时，保存和试连要求为新目标明确提供密码或选择无密码。启动密码仅供启动目标使用。试连会让服务端访问候选地址，应限制在可信网络。
- 版本语义：文档缺失 = 版本 0；首次修改 `insertOne` 写版本 1；此后先校验主库的完整覆盖集，再用 `findOneAndUpdate({schemaVersion, revision: baseRevision})` 原子替换并追加审计。版本冲突返回 `409` + `currentRevision`，不兼容的主库文档返回 503。
- 配置读取失败**不清空**已有快照（断连时业务继续用最后一份）；首次成功前依赖快照的请求 503。主库恢复后重新发布读到的版本，文档缺失时恢复为版本 0 的启动值。在新快照发布前开始的读取无法覆盖它，恢复前发起的写入若延迟确认则重新读取主库。
- 每日/新闻简报在**生成入口捕获一次参数快照**（含模型地址）并显式传进候选抽取、模型调用与落库（新闻简报放进已有 `GenerationRun`），运行中途保存配置不影响本轮，记录里的模型与实际请求一致。
- 凭据只从部署者选定的 `.env` 文件读取（`bootstrap({ envFile })`，CLI 传 `--config`）。启动失败只列字段名、不回显值。会话 Cookie `dha_admin_session`（HttpOnly、SameSite=Strict、Path=/api/admin，HTTPS 时 Secure），会话摘要存 Mongo，凭据版本标签用 HMAC 绑定账号+密码+会话密钥，换密码/换密钥后旧会话立即失效。
- 写请求（含登录、退出）Origin 必须与 `ADMIN_ORIGIN` 完全一致，带请求体时必须是 JSON；登录后额外校验 `X-CSRF-Token`。登录限流 10 次/15 分钟/IP。
- CORS 按路径分派：公开 API 用 `ALLOWED_DOMAIN`，`/api/admin` 不下发任何 CORS 头（仅同源）。`/admin` 静态资源只在 `manage` 模式挂载。
- **定时任务执行记录与并发锁**：各调度器的 Cron 与后台手动触发都走 `TaskRunsService.startRun()` → 执行 → `finishRun()`，记录写进 `task_runs`。`taskKey + status='running'` 的唯一部分索引提供全集群锁。抢不到时 Cron 记 warn 跳过本轮，手动触发返回 `409`（`code: "task_running"`）。读取任务概览或下次触发前按注册表的 `staleAfterMinutes` 回收遗留的 running 记录，热榜为 15 分钟，两类简报各 30 分钟，X 帖子为 5 分钟。`finishRun` 只更新仍为 running 的记录。Mongo 不可用时 Cron 跳过本轮。执行记录按 `startedAt` 保留 30 天。
- **自定义定时任务（`src/custom-tasks/` + `src/admin/custom-tasks/`）**：在「定时任务」页以「系统任务 / 自定义任务（`?tab=custom`）/ 执行记录」三标签页落地，使用 `custom_tasks` 与 `custom_task_runs`（均为 `autoCreate: false, autoIndex: false`，运行记录带 `startedAt` 30 天 TTL 与 `{ taskId: 1 }` 唯一 running 部分索引）。`CustomTasksDispatcherService` 在 `ADMIN_MODE=read|manage` 下通过内部 60s 定时器扫描到期任务（`ADMIN_MODE=off` 完全空转）；支持 A 股持仓双源行情（东方财富主 + 腾讯备）与盈亏表、近 N 天已推标题防重复、`ai.includePreviousSummary` 参考上期报告摘要连续跟踪，以及 `email`/`feishu`/`dingtalk`/`telegram`/`webhook` 多渠道并行推送，并将终态通过 `recordCustomTaskTerminalAudit()` 补写为 `custom-task/<id>` 审计行（`cron` 失败自动向全部已配置通知渠道告警）。详情见 `docs/development/custom-tasks.md`。
- **智能监控（`src/monitor-events/` + `src/monitors/` + `src/admin/monitors/`）**：侧边栏常驻入口 `/monitors`，`MONITORS_ENABLED` 已加入 `settings.registry.ts` 运行时配置白名单（`.env` 仅作可选启动基线，默认 `false`），支持在管理后台「智能监控」页面或「运行时配置 → 智能监控」在线一键热启停（无需重启）。`active = enabledFlag && ADMIN_MODE !== 'off'`、`manageEnabled = enabledFlag && ADMIN_MODE === 'manage'`（会话返回 `monitorsEnabled: true`）。`SchedulerModule` / `XPostsModule` 仅依赖零外部依赖的 `MonitorEventsModule`（`@Optional()` 注入 `MonitorIngestBus`，监听器的 `isActive()` 随动态开关即时生效），通过 `HotItemRepository.saveHotItemsDetailed` / `XPostRepository.insertNewDetailed` 精确提取新插入条目（X 账号首次同步回填不触发）。使用 6 个 `autoCreate: false, autoIndex: false` 集合（`monitor_rules` / `monitor_settings` / `monitor_candidates` / `monitor_hits` / `monitor_dispatches` / `monitor_quota_usage`），复用 `OPENAI_*` / `AI_*`、`TavilySearchClient` / `DeepseekSearchClient` 与 `NotificationsService`（`monitor_alert` 事件）；支持双源规则、两级漏斗（粗筛 + 批量 AI）、命中后联网补充背景、按规则合并推送、跨零点静音时段与夜间汇总以及历史数据试跑。详情见 `docs/development/monitors.md`。
- **调度配置**由任务中心保存到 `task_schedules`，通用运行时配置的白名单独立维护。版本 0 继承启动配置。任务中心通过时间选择器提交结构化计划，由服务端生成 Cron 并按进程时区执行。只切换开关时继承已有的 Cron 和时区。本实例立即重建或停用 CronJob。`read` / `manage` 实例启动加载后每 15 秒同步，首次加载失败时暂停自动调度。`off` 只应用启动值。旧运维启停接口作用于当前进程，下一次后台保存或重启会应用持久化计划。**单个任务的坏配置必须与其它任务隔离**：已保存计划不兼容时保留该任务上一份已生效的计划（首次加载退回启动默认值），启动默认值不可用只影响该任务；CronJob 创建失败标记重试，下一轮同步继续尝试；读取失败/任务错误日志按原因去重，避免 15 秒轮询刷屏。
- **执行记录没有历史回填**。任务概览从实际 CronJob 读取 `nextRunAt`（停用时为 `null`），记录列表可按 `trigger=cron|manual` 筛选。热榜启动默认开关为 `SCHEDULER_AUTO_START=false`。
- **手动触发语义**：`POST /api/admin/tasks/:taskKey/run` 要求 Origin + CSRF，立即返回 `202 + {runId, taskKey, status:"running"}`，随后在进程内异步执行，前端轮询执行记录；不要把它当成同步接口。**不 force**：每日/新闻简报已有成功记录时复用或跳过已有成功板块；没有取消/中断入口。未知任务 `404`，任务存储不可用 `503`。停用自动调度后仍可手动触发，已经开始的任务继续执行。
- **任务中心门控**：`workflow-dispatch` 只在工作流 `manageEnabled`（`WORKFLOWS_ENABLED=true && ADMIN_MODE=manage`）时出现在 `GET /api/admin/tasks` 和手动触发白名单里；`AdminTasksService` 用 `@Optional()` 注入 `WorkflowDispatchScheduler`，未启用时该任务既不可见也不可触发。前台前端据此显示第五个任务，不要写死任务数量。
- **总览 Dashboard 是只读 BFF**：`GET /api/admin/dashboard` 与 `GET /api/admin/dashboard/ingestion` 只聚合既有集合与进程状态、不写库；进程内 15 秒 / 按 range 30 秒缓存，`refresh=1` 绕过；`Promise.allSettled` 分区降级，Redis ping 1.5 秒超时；关闭 `WORKFLOWS_ENABLED` / `X_POSTS_ENABLED` 时不得查询对应集合；响应禁止下发密钥或原始连接串。热点历史页的「手动抓取」复用 `POST /api/admin/tasks/hot-data-fetch/run`，与任务中心共用执行锁和 `task_runs` 记录。详见 `docs/development/admin-console.md` 的 1.11 / 1.12 节。

### 工作流管理 API（`/api/admin/workflows/*`）鉴权矩阵

实现位于 `src/admin/workflows/`；全部路由只在前端 `session.workflowsEnabled === true`（即 `manageEnabled`）时可达，错误体与任务中心一致（`src/admin/admin-exception.filter.ts`）。Guard 顺序两类：

- **只读**（`AdminModeGuard` → `AdminSessionGuard`）：`GET /capabilities`、`GET /`（列表，支持 `includeArchived` / `sourceDependency`）、`GET /:id`、`GET /:id/versions`、`GET /:id/previews/:previewId`、`GET /:id/previews/:previewId/nodes/:nodeId`、`GET /:id/runs`、`GET /:id/runs/:runId`。
- **写**（`AdminModeGuard` → `AdminOriginGuard` → `AdminSessionGuard` → `AdminCsrfGuard`）：`POST /`、`POST /schedule-preview`、`PATCH /:id/settings`、`PATCH /:id/draft`、`PATCH /:id/editor-draft`、`PATCH /:id/editor-layout`、`POST /:id/editor-draft/reset`、`POST /:id/validate`、`POST /:id/compile`、`POST /:id/previews`（202）、`POST /:id/publish`、`POST /:id/rollback`、`PATCH /:id/visibility`、`PATCH /:id/schedule`、`PATCH /:id/lifecycle`（archive/restore）、`POST /:id/runs`（202）、`POST /:id/runs/:runId/retry`（202）、`POST /:id/runs/:runId/withdraw`、`POST /:id/runs/:runId/confirm-correction`，以及 `DELETE /:id?baseRevision=`（删除未上线草稿；曾公开栏目返回 `409 workflow_already_published`）。

要点：写请求必须 Origin 与 `ADMIN_ORIGIN` 完全一致、带请求体时 `Content-Type: application/json`、登录后带 `X-CSRF-Token`；公开 Feed 与这里两套门控，不得混用。业务写 `baseRevision = editRevision`，布局写 `baseEditorRevision` / `baseLayoutRevision`，**排期写也用 `editRevision`**（0.5.0 修复：`scheduleRevision` 只标识调度游标）。`previews` / `runs` / `retry` 都接受 `Idempotency-Key`，202 后前端轮询 `GET /:id/runs/:runId`。未知栏目或跨栏目资源 `404`；版本冲突 `409 revision_conflict`（带 `currentRevision`）、草稿冲突 `409 workflow_draft_hash_mismatch` / `workflow_editor_draft_pending`；契约问题 `422 workflow_*`；存储不可用 `503`。

环境变量：

```bash
ADMIN_MODE=off              # off | read | manage
ADMIN_USERNAME=             # manage 必填，1–64 字符，仅从 .env 文件读取
ADMIN_PASSWORD=             # manage 必填，16–128 字符，仅从 .env 文件读取
ADMIN_ORIGIN=               # manage 必填，完整 Origin（非回环地址必须 https），如 https://ops.example.com
ADMIN_SESSION_SECRET=       # manage 必填，≥32 随机字节的 Base64URL（43 字符起）
```

部署配置（启动层，重启生效）API：`GET/PATCH /api/admin/deployment-settings`、`POST /api/admin/deployment-settings/test`，实现位于 `src/admin/deployment-settings/` 与 `src/deployment-settings/`。

验证（构建后，建议用独立 Mongo 库与端口）：

```bash
ADMIN_MODE=manage pnpm run start:prod   # 需要 .env 里配好四个 ADMIN_ 值
curl -i http://localhost:6689/api/admin/settings            # 401
curl -i http://localhost:6689/admin/                        # 200 index.html
curl -i http://localhost:6689/ready                         # checks.runtimeSettings
# off 模式：/admin/ 与 /api/admin/* 都应是 404，/health 仍是 200

# 定时任务中心（manage 模式，先登录拿 Cookie/CSRF；写法见 docs/development/admin-console.md）
curl -i http://localhost:6689/api/admin/tasks                           # 未登录 401
curl -i -b "$COOKIE" http://localhost:6689/api/admin/tasks/runs?taskKey=daily-brief
curl -i -b "$COOKIE" -X POST -H "Origin: $ORIGIN" -H "X-CSRF-Token: $CSRF" \
  http://localhost:6689/api/admin/tasks/no-such-task/run                # 404，不会触发任务
# 409 验证用 hot-data-fetch 连点两次（只抓热榜、不消耗 AI）；不要用简报任务连点
```

## Hot List Sources

Hot list sources live in `src/host-lists/sources`.

New sources should:

- Be an injectable provider.
- Use the `@HotSource` decorator.
- Implement `HotListSource`.
- Return data matching `HotListGetListResponse`.
- Be added to `HOT_LIST_SOURCES` in `src/host-lists/sources/index.ts`.

Source metadata is discovered by `HotListsService` using Nest `DiscoveryService`.

## Database Conventions

Schemas live in `src/database/schemas`.

Repositories live in `src/database/repositories`.

When adding a schema or repository:

1. Add the schema with `SchemaFactory.createForClass`.
2. Register it in `src/database/database.module.ts` via `MongooseModule.forFeature`.
3. Add and export the repository from `DatabaseModule`.

Daily brief collection has a unique index on `{ briefDate: 1, period: 1 }`. News brief collection has a unique index on `{ briefDate: 1, period: 1, category: 1 }`.

Workflow collections（6 个，全部 `autoCreate: false` / `autoIndex: false`，启用工作流时按需建索引，规则见「Workflows Module」）：

| 集合 | 用途 | TTL / 关键索引 |
| --- | --- | --- |
| `workflows` | 栏目、草稿、编辑器草稿与布局、公开周期批次、`pendingSlot` 预留 | `slug` 唯一；`scheduleEnabled + archivedAt + nextRunAt`；公开可见性组合索引 |
| `workflow_versions` | 不可变执行版本（spec、契约、阅读映射、版本链） | `{ workflowId, releaseNo }` 唯一；来源/节点依赖索引 |
| `workflow_results` | 正式运行、期次、试跑晋升、重试与审计补写标记 | `{ workflowId, occurrenceKey }` 唯一；`{ workflowId }` + `state: "running"` 唯一部分索引（单栏目执行锁）；公开期次查询组合索引 |
| `workflow_evidence` | 证据快照（≤ 1 MiB） | `expiresAt` TTL 30 天 |
| `workflow_previews` | 私有试跑结果与定义快照 | `{ workflowId, requestKey }` 唯一；`expiresAt` TTL 7 天 |
| `workflow_quota_usage` | 按 UTC 日的栏目额度账本 | `{ workflowId, dateUtc }` 唯一；`expiresAt` TTL 14 天 |

另：启用工作流时会在既有 `hotitems` 上按需创建 `{ source: 1, createdAt: -1, _id: -1 }`（`workflow_source_createdAt_desc`），见「Workflows Module」。

Aggregation pipelines must stay MongoDB 6.0 compatible: the server and local development both run 6.0, and `docker-compose.yml` pins `mongo:6.0`. `src/database/repositories/mongo-compatibility.spec.ts` extracts every operator the pipelines emit, fails on anything introduced after 6.0, and also fails on any operator missing from its whitelist, so a new operator has to be confirmed as 6.0-available before it lands. Run it after touching any pipeline.

## Scheduler Notes

Scheduler modules:

- `src/scheduler`: hot data fetching. MongoDB backup is an external operation documented in `docs/operations/volumes.md`.
- `src/daily-brief/daily-brief.scheduler.ts`: AI daily brief generation.
- `src/news-brief/news-brief.scheduler.ts`: generic news brief generation.
- `src/x-posts/x-posts.scheduler.ts`: X account polling. It defaults to scanning due accounts every minute and applies each account's sync interval.
- `src/workflows/workflow-dispatch.scheduler.ts`: 自定义简报工作流的系统调度器，任务键 `workflow-dispatch`，默认每分钟扫描到期栏目并两阶段预留下发（仅工作流 active 时注册）。它只负责扫描与入队，真正的执行由 `WorkflowRunnerService` 的进程内工作池消费；每个栏目的终态另外补写 `workflow/<id>` 审计行到 `task_runs`。详见「Workflows Module」。

All register with `TaskSchedulesService`, which manages their jobs in `SchedulerRegistry`. Each cron entry records runs through
`TaskRunsService` (`src/task-runs/`) — see the Admin Console section for the lock/stale rules;
do not add a second, per-scheduler run-history implementation.

Avoid adding another `ScheduleModule.forRoot()` unless necessary. If refactoring scheduler modules, ensure cron registration still works at app startup.

## X Posts Module

- Design and API contract are in `docs/development/x-posts-design.md`. `X_POSTS_ENABLED` defaults to false. Admin account management uses `ADMIN_MODE=manage`.
- `X_POSTS_ENABLED` / `SOCIALDATA_API_KEY` / `SOCIALDATA_TIMEOUT_MS` / `X_POSTS_DAILY_REQUEST_LIMIT` 可被运行时配置覆盖。`XPostsConfigService` 通过 `RuntimeSettingsService.getCurrentOverrides()` 读取覆盖，默认使用启动值。自动扫描同时要求任务计划已启用、运行时配置已就绪、模块开启且密钥非空。任务中心可修改按服务器时间执行的扫描计划，各账号仍使用自己的同步间隔。
- Visitors use `/x-posts` or `GET /api/x-posts/accounts/:username/posts` to read stored posts from public watch accounts. Admin preview and synchronization use the SocialData Bearer key and share a MongoDB request quota.
- 监控账号支持软删除（`DELETE /api/admin/x-posts/accounts/:id?baseRevision=`，要求会话 + Origin + CSRF）：只更新 `x_post_accounts.removedAt`，同时关闭同步与公开、清空本轮执行/分页状态，保留账号资料、历史帖子和 `lastSeenTweetId`；监控名单默认 `scope=monitored` 排除已移出账号，访客接口 404，后台「帖子浏览」用 `scope=all` 仍可查存档。重新添加同一 X 用户 ID 时清除 `removedAt`、递增版本并从原水位继续同步。所有账号查询（`claim`/`dueIds`/`compareUpdate`/`hasDue`）都必须带 `removedAt: null`，否则旧扫描会继续写入已移出账号。
- Bind accounts to the X user ID and verify authors before storage. Persist the page checkpoint after idempotent post writes. Advance `lastSeenTweetId` only after completing the incremental search. Cron and manual runs share the `x-posts-sync` task lock with a 5-minute stale threshold.
- The X e2e suite uses a fixture SocialData client and an isolated database. Run it with `X_POSTS_TEST_MONGO_URI` pointing to a test MongoDB instance.

## Frontend Documentation

Use these docs when working on or discussing frontend integration:

- `docs/guide/daily-brief.md`
- `docs/development/daily-brief-frontend.md`

Frontend should not request `includeDebug=true` in normal user flows.

## Feature Documentation

When adding a new feature, update or create documentation under `docs/` in the same change. The documentation should make future AI maintenance and extension easier by recording:

- What the feature does and the user-facing/API behavior.
- Key files, modules, services, schemas, and repositories involved.
- Configuration or environment variables, including defaults.
- Data flow, scheduler behavior, external APIs, or persistence details when relevant.
- Verification steps, curl examples, and safe no-op checks for destructive routes.

If the feature changes an existing documented area, update the existing doc instead of creating a duplicate. If no suitable doc exists, create a focused `docs/<feature-name>.md`.

## Verification Checklist

For source changes:

```bash
pnpm run build
pnpm exec eslint "src/**/*.ts"
```

For daily brief route verification, after building:

```bash
PORT=6699 BRIEF_ENABLED=false pnpm run start:prod
curl http://localhost:6699/api/briefs/config
curl http://localhost:6699/api/briefs/latest
```

For CLI / npm packaging changes:

```bash
pnpm run build
pnpm exec eslint "src/**/*.ts"
pnpm test
pnpm run test:cli
node bin/daily-hot-api.js --help
pnpm run pack:check
pnpm run test:package
```

For 自定义简报工作流 / docs / 发版工程 changes:

```bash
# 1) e2e 必须显式给测试库；没有变量时用例整组 skip
WORKFLOWS_TEST_MONGO_URI=mongodb://127.0.0.1:27017 X_POSTS_TEST_MONGO_URI=mongodb://127.0.0.1:27017 \
  pnpm run test:e2e --runInBand

# 2) admin-web 纯前端 Jest
pnpm run test:admin

# 3) 文档构建（死链、VitePress sidebar/链接）
pnpm run docs:build

# 4) npm 打包（体积、files 白名单、views/feeds-*.hbs 与工作流分包 chunk）
pnpm run pack:check
pnpm run test:package
```

`.github/workflows/ci.yml` 与 `publish.yml` 都必须提供 `WORKFLOWS_TEST_MONGO_URI` / `X_POSTS_TEST_MONGO_URI`（job 级 env 指向 mongo:6.0 service），发布 workflow 在 build 后跑 `test:e2e --runInBand`、`test:admin`、`test:package` 再 `npm publish`；不要把这几道门禁删掉。

For manual CLI lifecycle checks, use an isolated state directory and port so the developer's own instance is not touched:

```bash
DAILY_HOT_API_HOME=/tmp/dha-home node bin/daily-hot-api.js start -d --port 6791 --config .env
curl http://127.0.0.1:6791/health
DAILY_HOT_API_HOME=/tmp/dha-home node bin/daily-hot-api.js status
DAILY_HOT_API_HOME=/tmp/dha-home node bin/daily-hot-api.js stop
```

For destructive daily brief cleanup routes, prefer safe no-op checks first:

```bash
curl -X DELETE 'http://localhost:6699/api/briefs/1900-01-01?period=manual-test'
curl -X DELETE 'http://localhost:6699/api/briefs/history?beforeDate=1900-01-01'
```

Expected result should include `deletedCount: 0`.

## 依赖版本约束（改 package.json 前先看）

在 workspace 里执行 `pnpm add` / 改依赖声明时，pnpm 会重解析整份 `pnpm-lock.yaml`，把 `^` 范围内的依赖升到最新（本项目实测一次 `pnpm add` 会带上几十个包的小版本升级）。因此：

- 改依赖后必须跑 `pnpm run build`、`pnpm test`、`pnpm run test:e2e`、`pnpm run test:cli`、`pnpm run lint`、`pnpm run docs:build`、`npm pack --dry-run`，不要只看前端构建。
- prettier 升级后格式规则可能变化，跑一次 `pnpm exec eslint --fix "src/**/*.ts" "test/**/*.ts"`（只改格式）。
- `cron` 必须与 `@nestjs/schedule` 依赖的 cron 版本**完全一致**（当前两边都是 `4.4.0`，根包精确锁定）。不一致会装两份 `cron`，`CronJob` 类型来自不同包，`nest build` 报 TS2345。
- `@nestjs-modules/ioredis` 固定 `2.0.2`：2.3.x 会引入 ESM-only 的 `@nestjs/terminus`，Jest（CJS + ts-jest）解析 `export` 失败。要升级需先给 Jest 配 `transformIgnorePatterns` 或等上游改 CJS。
- `apps/admin-web` 使用 antd 6 + `@ant-design/icons`（React 19 兼容）。前端只允许 `import type` 引用 `src/admin/contracts.ts`；不要引入 react-router（hash 路由是自写的 `src/router.tsx`）。

## Editing Guidelines

- Keep changes scoped to the requested module.
- Use the existing NestJS module/service/controller/repository pattern.
- Update docs when changing API behavior or adding features.
- Update `.env.example` when adding or changing environment variables.
- Avoid returning large debug fields to frontend-facing APIs by default.
- Preserve user changes in a dirty worktree; do not revert unrelated edits.
- Keep npm publish metadata in sync when touching `package.json`: `bin`, `files`, `main`, `version`, and `publishConfig`. `files` must keep `views/` for the CLI to render `/` when installed globally.
- When changing CLI behavior or options, update `docs/guide/cli.md`, the help text in `src/cli/help.ts`, and the CLI section in this file together.

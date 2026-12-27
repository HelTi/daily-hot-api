# AGENTS.md

`daily-hot-api` 是基于 NestJS 11 的热榜聚合、历史归档、定时调度与 AI 简报服务，并提供管理后台（`apps/admin-web`）、可全局安装的 CLI（`@ttkit/daily-hot-api`）和公开 Agent Skill（`skills/daily-hot-api`）。

核心技术栈：Node.js `>= 24`（`pnpm` workspace + `npm >= 11` 打包发布）、NestJS 11、TypeScript、MongoDB 6.0（Mongoose）、Redis、OpenAI 兼容接口、Tavily/DeepSeek 搜索、React 19 + antd 6。

## 全局红线

1. **配置单一事实来源**：默认值与校验规则只写在 `src/config/validation.schema.ts`（`configuration.ts` 仅透传解析）。新增或修改环境变量时同步 `.env.example` 与 `docs/reference/environment-variables.md`；**禁止**在日志或回复中打印 `.env` 里的真实密钥。
2. **数据库与 MongoDB 6.0 兼容**：新增 schema/repository 须使用 `SchemaFactory.createForClass`，在 `src/database/database.module.ts` 注册并导出。聚合管道必须兼容 **MongoDB 6.0**（本地与 `docker-compose.yml` 均固定 `mongo:6.0`），改动管道后必跑 `src/database/repositories/mongo-compatibility.spec.ts`（白名单拦截未知算子）。可选特性集合（工作流、智能监控、自定义任务）保持 `autoCreate: false, autoIndex: false`，按需建索引。
3. **依赖版本约束（改 `package.json` 前必看）**：workspace 内执行 `pnpm add` 会重解析整份 `pnpm-lock.yaml` 并升级大批 `^` 依赖——改依赖后必须跑全套构建、测试、lint、docs 与 `pack:check`。`cron` 必须与 `@nestjs/schedule` 依赖版本**完全一致**（当前锁定 `4.4.0`，否则出现两份 `CronJob` 类型报 TS2345）；`@nestjs-modules/ioredis` 固定 `2.0.2`（2.3.x 引入 ESM-only `@nestjs/terminus` 会导致 Jest CJS 失败）。
4. **调度与执行锁统一**：所有周期任务统一通过 `TaskSchedulesService` 注册并经 `TaskRunsService` 记录执行与全集群锁，**不要**新增 `ScheduleModule.forRoot()` 或自建第二套执行历史实现。
5. **安全与接口边界**：公开简报与 Feed 接口（`/api/briefs/*`、`/api/news-briefs/*`、`/api/feeds/*`）无内置鉴权，写/删/调度路由由反向代理/网关限制，**未经维护者同意不要添加应用层鉴权**；`/api/admin` 严禁下发任何 CORS 头；前端正常用户流不得请求 `includeDebug=true`。
6. **热榜来源与文档联动**：新增热榜源须为 `@HotSource` + `HotListSource` injectable provider，加入 `src/host-lists/sources/index.ts` 的 `HOT_LIST_SOURCES`，并同步 `skills/daily-hot-api/references/sources.md`（Skill CI 强校验）。功能变更须同步更新 `docs/{guide,development,reference,operations}/` 对应文档，不要新建重复文档。
7. **通用编辑规范**：改动保持在请求模块内，遵循现有 NestJS module/service/controller/repository 模式；保留脏工作区中的无关用户改动；修改 `package.json` 时保持 `bin` / `files`（必须含 `views/`）/ `main` / `version` / `publishConfig` 同步。

## 常用命令与验证矩阵

```bash
corepack enable pnpm && pnpm install --frozen-lockfile
pnpm run build                  # 含 server + admin-web + copy-admin
pnpm exec eslint "src/**/*.ts"  # 仅服务端；全仓库用 pnpm run lint
pnpm run format                 # prettier src/ & test/
pnpm test                       # 服务端 Jest 单元测试
pnpm run test:guardrails        # 极速架构护栏（1-2s：模块边界/Mongo 6.0/配置与来源同步/AGENTS.md 守卫）
pnpm run test:admin             # admin-web 纯前端 Jest（不依赖 MongoDB）
pnpm run test:skill             # Agent Skill node:test（mock HTTP）
pnpm run test:cli               # CLI 真实生命周期冒烟（隔离目录与端口）
pnpm run docs:build             # VitePress 构建与死链校验
pnpm run pack:check             # npm pack --dry-run（核对体积与 files 白名单）
pnpm run test:package           # tarball 冒烟测试
```

- **e2e 注意（防假通过）**：`test/workflows.e2e-spec.ts` 与 `test/x-posts.e2e-spec.ts` 需要真实 MongoDB 6.0，必须显式传 `WORKFLOWS_TEST_MONGO_URI` / `X_POSTS_TEST_MONGO_URI`（缺变量时相关用例整组 skip）。`.github/workflows/ci.yml` 与 `publish.yml` 均配置了这两项门禁（`publish.yml` 还跑 `test:admin`、`test:package`），**不要删除**。
- **临时验证端口**：若默认端口被占用，用 `PORT=6699 BRIEF_ENABLED=false pnpm run start:prod`；破坏性 `DELETE` 路由先用 `1900-01-01` 做空操作验证（期望 `deletedCount: 0`）。
- **按改动范围最小验证**：服务端代码跑 `build` + `eslint`；CLI/打包加跑 `test` + `test:cli` + `pack:check` + `test:package`；工作流/发版加跑 `test:e2e --runInBand` + `test:admin` + `docs:build` + `pack:check` + `test:package`。

## 模块规则索引（改动前先读对应约束）

| 路径 / 模块 | 职责简述 | 硬约束（改动前必读） | 详细文档（按需） |
| --- | --- | --- | --- |
| `src/host-lists/` | 热榜来源、发现注册与抓榜 | 上文红线第 6 条 | `docs/development/add-hot-source.md` |
| `src/cli/`、`bin/` | npm CLI 与打包发布 | `src/cli/AGENTS.md` | `docs/guide/cli.md` |
| `skills/daily-hot-api/` | 公开 Agent Skill（只读） | `skills/AGENTS.md`（勿放子包内） | `docs/development/agent-skill.md` |
| `src/daily-brief/` | A 股 AI 每日简报（`/api/briefs`） | `src/daily-brief/AGENTS.md` | `docs/guide/daily-brief.md`、`docs/development/daily-brief-frontend.md` |
| `src/news-brief/` | 多分类新闻简报（`/api/news-briefs`） | `src/news-brief/AGENTS.md` | `docs/guide/news-brief.md`、`docs/development/news-brief-design.md` |
| `src/workflows/`、`views/feeds-*.hbs` | 自定义简报工作流与公开 Feed | `src/workflows/AGENTS.md` | `docs/development/brief-workflow-architecture.md`、`docs/guide/brief-workflow.md` |
| `src/admin/`、`src/runtime-settings/`、`src/deployment-settings/`、`src/task-runs/`、`src/task-schedules/` | 后台 API、运行时/部署配置、任务锁与调度计划 | `src/admin/AGENTS.md` | `docs/development/admin-console.md`、`docs/development/admin-dashboard-design.md` |
| `apps/admin-web/` | React 19 + antd 6 管理后台前端 | `apps/admin-web/AGENTS.md` | `docs/development/admin-console-design.md` |
| `src/x-posts/`、`views/x-posts.hbs` | X 帖子同步与访客页 | `src/x-posts/AGENTS.md` | `docs/development/x-posts-design.md` |
| `src/monitors/`、`src/monitor-events/` | 智能监控引擎与事件桥 | `MONITORS_ENABLED` 支持运行时热启停；抓取方仅依赖零外部依赖的 `MonitorEventsModule`；6 个集合 `autoCreate/autoIndex: false` | `docs/development/monitors.md` |
| `src/custom-tasks/` | 自定义定时任务与多渠道推送 | `ADMIN_MODE=off` 完全空转；2 个集合 `autoCreate/autoIndex: false`；终态补写 `custom-task/<id>` 审计行 | `docs/development/custom-tasks.md` |
| `src/notifications/` | 邮箱/飞书/钉钉/Telegram/Webhook 通知 | 按需读详档 | `docs/development/notifications.md` |

## `AGENTS.md` 维护守则

- 根 `AGENTS.md` 保持在 **≤ 12 KB / ~220 行**，避免被 Coding Agent 截断。
- 只记录代码里看不出的**跨模块红线、踩坑与验证提醒**；不要抄写 `.env` 全量清单、完整路由表/curl、文件树或当前版本号等瞬时状态。
- 新增模块级约束写入对应子目录 `AGENTS.md`（每份 ≤ 4.5 KB），或精简的 `docs/development/<module>.md`；**严禁**将维护者 `AGENTS.md` 放进 `skills/daily-hot-api/`。

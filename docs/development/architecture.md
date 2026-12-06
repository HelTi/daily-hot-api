# 系统架构

Daily Hot API 是一个 NestJS 单体服务，按业务能力拆分模块。HTTP 控制器只负责参数接收和响应，抓取、缓存、持久化、调度及 AI 生成分别由对应服务处理。

## 请求与数据流

```text
客户端
  │
  ├─ /hot-lists/* ──────> HotListsController
  │                         └─ HotListsService
  │                              └─ HotListSource providers
  │                                   └─ HttpClientService ──> 外部站点
  │                                            │
  │                                            └─ CacheService ──> Redis / 内存
  │
  ├─ /api/history/* ─────> HistoryService ─────> HotItemRepository ──> MongoDB
  │
  ├─ /api/scheduler/* ───> SchedulerService ───> 热榜抓取 + 历史持久化
  │
  ├─ /api/briefs/* ──────> DailyBriefService
  │                          ├─ 热榜与历史数据
  │                          ├─ BriefSearchService ──> TavilySearchClient / DeepseekSearchClient
  │                          ├─ AiAnalysisClient
  │                          └─ DailyBriefRepository ──> MongoDB
  │
  └─ /api/news-briefs/* ─> NewsBriefService（含 digest / 分页列表 / DELETE）
                             ├─ 热榜与历史数据
                             ├─ NewsBriefAiClient（通用新闻 prompt + 校验）
                             ├─ NewsBriefSearchService（P1 搜索增强，复用 daily-brief 的
                             │   TavilySearchClient / DeepseekSearchClient，二者由
                             │   DailyBriefModule exports 导出）
                             └─ NewsBriefRepository ──> MongoDB（分页聚合需保持 6.0 兼容）

  /feeds、/api/feeds/* ──> FeedReaderController / FeedsController
                             └─ FeedsPublicService ──> Workflow / WorkflowVersion / WorkflowResult
                                  （只读投影；Cache-Control: no-store）

  /api/admin/workflows/* ─> AdminWorkflowsController ──> AdminWorkflowsService
                             └─ WorkflowPersistenceService / WorkflowRunnerService（202 + 轮询）
```

## 核心模块

| 模块 | 目录 | 职责 |
| --- | --- | --- |
| `AppConfigModule` | `src/config` | 加载、转换和验证环境变量 |
| `CacheModule` | `src/cache` | Redis 缓存与进程内存降级 |
| `HttpClientModule` | `src/http` | 封装来源请求、超时与缓存 |
| `HotListsModule` | `src/host-lists` | 数据源注册、发现与统一热榜 API |
| `DatabaseModule` | `src/database` | Mongoose Schema 和 Repository |
| `HistoryModule` | `src/history` | 历史热点搜索、统计与范围查询 |
| `SchedulerModule` | `src/scheduler` | 定时抓取、手动触发和来源配置 |
| `DailyBriefModule` | `src/daily-brief` | 搜索增强、AI 分析、简报存储和调度 |
| `NewsBriefModule` | `src/news-brief` | 多板块通用新闻简报、板块注册表、生成与调度、digest/分页/DELETE、P1 搜索增强（imports `DailyBriefModule` 复用搜索 client） |
| `XPostsModule` | `src/x-posts` | X 监控账号、SocialData 增量同步、公开帖子读取和请求用量 |
| `WorkflowsModule` | `src/workflows` | 自定义简报工作流：定义/版本/执行/调度、公开阅读页与版本化 Feed API；默认关闭，`WORKFLOWS_ENABLED && ADMIN_MODE !== 'off'` 时生效 |
| `TokenModule` | `src/token` | 个别来源需要的签名和 Token 逻辑 |

## 热榜源发现

每个数据源同时满足三项条件：

1. 使用 `@Injectable()` 注册为 Nest Provider。
2. 使用 `@HotSource()` 声明名称、标题、类型和站点信息。
3. 实现 `HotListSource.getList()`。

`HotListsService` 在 `onModuleInit` 中通过 `DiscoveryService` 遍历 Provider，读取 `HOT_SOURCE_METADATA` 并注册到内存 Map。控制器随后可通过来源 ID 查找实现。

新增来源的完整步骤见[添加热榜源](/development/add-hot-source)。

## 持久化模型

MongoDB 持久化以下业务数据。

- `HotItem`：历史热点，使用 `source + url` 识别同来源内容。
- `SourceConfig`：来源启用状态、抓取间隔和最后抓取时间。
- `DailyBrief`：财经简报状态、结构化分析、Markdown、原始输入和搜索证据。
- `NewsBrief`：通用新闻简报，按 `briefDate + period + category` 保存板块简报、条目、原始输入和调试字段。
- `XPostAccount`、`XPost`、`XPostUsageDay` 保存监控配置、帖子快照与每天的请求计数。 [X 帖子模块](/development/x-posts-design)
- 自定义简报工作流的 6 个集合：`workflows`（栏目/草稿/公开批次/预留槽位）、`workflow_versions`（不可变执行版本）、`workflow_results`（正式运行与期次）、`workflow_evidence`（证据快照，TTL 30 天）、`workflow_previews`（私有试跑，TTL 7 天）、`workflow_quota_usage`（UTC 日额度账本，TTL 14 天）。它们全部设置 `autoCreate: false` / `autoIndex: false`，**只有工作流启用时**才由 `WorkflowPersistenceService.ensureAllIndexes()` 按需建集合与索引（同模块还会在 `hotitems` 上按需建 `{ source: 1, createdAt: -1, _id: -1 }`）。[自定义简报工作流](/guide/brief-workflow)

Schema 在 `src/database/schemas`，数据访问集中在 `src/database/repositories`。新 Schema 必须在 `DatabaseModule` 中通过 `MongooseModule.forFeature()` 注册，并导出对应 Repository。

## 调度器

项目在以下模块注册独立的定时任务。

- `src/scheduler`：抓取热点并保存历史数据。
- `src/daily-brief/daily-brief.scheduler.ts`：生成 AI 每日简报（财经分析）。
- `src/news-brief/news-brief.scheduler.ts`：按板块生成通用新闻简报。
- `src/x-posts/x-posts.scheduler.ts`：默认每分钟扫描到期的 X 账号，按账号间隔调度增量抓取。
- `src/workflows/workflow-dispatch.scheduler.ts`：启用自定义简报工作流后注册 `workflow-dispatch`，默认每分钟扫描到期栏目，两阶段预留并投递执行；单栏目终态补写 `workflow/<id>` 审计记录。

默认的四个调度器加工作流 `workflow-dispatch` 都通过 `TaskSchedulesService`（`src/task-schedules/`）注册到 `SchedulerRegistry`：自动执行开关与执行计划保存在 `task_schedules`，可在管理后台「定时任务」页修改，`.env` 只提供版本 0 的启动默认值。每次 Cron 与手动触发都通过 `TaskRunsService` 写入执行记录。`ScheduleModule.forRoot()` 在应用中初始化一次。

## 外部依赖降级

- Redis 采用延迟连接；不可用时部分缓存使用进程内存。
- MongoDB 连接失败会记录警告，进程尽量继续运行，但历史、调度持久化和简报功能不可用。
- 单个热点来源失败不会让来源注册表整体失败，统一响应可能包含空 `data` 和错误 `message`。
- 搜索平台按 `BRIEF_SEARCH_PROVIDERS` 顺序调用。某个平台未配置、请求失败或无有效结果时，尝试下一个；全部失败时简报仍可生成，但没有搜索证据。模型配置缺失会导致简报生成失败，不影响实时热榜接口。

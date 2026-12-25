# 管理后台与运行时配置

> 用户向的使用说明（页面、三种模式、Docker / 网关配置、常见问题）见[管理后台使用指南](/guide/admin-console)。本文档面向维护者，记录设计取舍、数据模型、接口与验证步骤。

本页面向**维护者与排障人员**：说明管理后台在代码里到底做了什么、怎么开发、怎么部署、怎么验证和回退。设计取舍与历史方案见[管理后台与运行时配置设计](./admin-console-design.md)；本文只描述当前实现。

管理后台允许管理员在浏览器里修改一小部分运行时配置。配置不直接改 `.env`，也不改业务代码：后台把「覆盖项」写进 MongoDB，每个实例维护一份**只读快照**，业务请求从快照取值。实例重启后覆盖仍然生效。

登录后默认落在总览（`/admin/#/dashboard`），侧栏提供实时热点（`/admin/#/hot-live`）、热点历史（`/admin/#/hot-history`）、运行时配置（`/admin/#/settings`）、变更记录（`/admin/#/history`）、定时任务（`/admin/#/tasks`）与部署配置（`/admin/#/deployment`）；X 帖子入口常驻（模块关闭时页面显示启用说明），简报工作流入口在工作流可用（`WORKFLOWS_ENABLED=true` 且 `ADMIN_MODE=manage`）时出现。

## 1. 功能与用户可见行为

### 1.1 三种部署模式

`ADMIN_MODE` 只影响「是否读覆盖」和「是否开放管理入口」，不影响业务代码本身。

| 值 | 业务配置来源 | 管理入口 | 典型用途 |
| --- | --- | --- | --- |
| `off`（默认） | 只使用**启动配置**，不读库、不轮询 | `/admin`、`/admin/`、`/api/admin/*` 全部 404 | 现有部署、无 Mongo 的 CLI / Agent Skill 场景 |
| `read` | 读取并应用 Mongo 中的覆盖项，与 `manage` 完全相同 | 同 `off`，返回 404 | 无需管理密码的业务副本，或临时关闭管理入口但保留覆盖 |
| `manage` | 读取并应用覆盖项 | 开放登录页和 `/api/admin`，必须配置管理员凭据、Origin 和会话密钥 | 唯一可以修改配置的部署 |

`off`/`read` 与 `manage` 都只认启动时读到的 `ADMIN_MODE`，运行期没有切换接口，改模式必须改 `.env` 并重启。用 CLI 启动时，`ADMIN_MODE` **只从 CLI 选定的配置文件读取**（`--config` / `DAILY_HOT_API_ENV_FILE` / `<cwd>/.env` / `<home>/.env` 的解析结果），文件缺省或留空即 `off`，父进程导出的同名环境变量不会生效——这样 Agent Skill 的隔离实例不会继承运维 shell 里的 `ADMIN_MODE=manage`。直接 `node dist/main` 启动时仍按正常配置优先级。

> **没有安装 MongoDB 时保持 `ADMIN_MODE=off`。** 管理后台的登录会话、配置覆盖和执行记录都存储在 MongoDB；`read`/`manage` 但数据库不可用时，管理接口会返回 `503`，`read` 下连依赖快照的热榜请求也会 `503`。只用 `npm install` 拉热榜 API、没有数据库的用户不需要后台：`off` 模式下 `/admin` 与 `/api/admin/*` 全部 404，也不会读库。

### 1.2 继承、覆盖与恢复继承

后台每个字段会同时展示三个值：

- **启动配置**（`baselineValue`）：进程启动时由环境变量 / `.env` / Schema 默认值解析出的值。后台统一叫「启动配置」，不区分来自文件还是默认值。
- **当前生效值**（`effectiveValue`）：覆盖项存在时取覆盖值，否则取启动值。
- **来源**（`source`）：`baseline`（继承启动配置）或 `override`（被后台覆盖）。

判断是否覆盖只看**键是否存在**，不看值：

- 显式保存 `false`、`0`、允许的空列表、甚至与启动值**完全相同**的值，都会记为覆盖（这样页面能区分「明确固定成这个值」和「跟随启动配置」）。
- `null`、空字符串、缺省都不表示删除；删除意图只能用「恢复继承」（`reset`）表达。
- 恢复继承后取的是**当前进程的启动值**，不是覆盖前的历史值。例如 `.env` 里 `CACHE_TTL` 从 1800 改成 1200 并重启，恢复继承后生效值就是 1200。
- 修改 `.env` 后必须重启才会更新启动值；已覆盖的键继续使用后台值。

设置页按 `SETTING_GROUPS` 分成「热榜与缓存 / 每日简报 / 新闻简报 / 共用模型 / X 帖子 / 消息通知」六个标签页，每个标签页独立保存：保存只提交本页字段的 `set/reset`，成功后只清理本页草稿，其他标签页未保存的草稿保留。标签页徽标和页面顶部标签展示未保存数量；当前标签页记录在 hash 查询串 `#/settings?tab=<group>`，刷新或从其他页面返回时保持原分组。右上角「重新加载」会丢弃全部草稿并重新读取服务器值，有草稿时先二次确认。

### 1.3 生效时机

保存成功表示「接收写入的实例」已经把新快照装进内存并返回；其他健康实例通常在一个轮询周期（15 秒）+ 一次查询内更新。业务侧的具体时机：

- **缓存 TTL**（`CACHE_TTL`）：只影响之后使用默认 TTL 的缓存写入；来源或调用方显式传入的 TTL 优先；已写入的缓存按各自到期时间过期。
- **HTTP 超时**（`REQUEST_TIMEOUT`）：只影响之后的、未显式指定超时的上游请求（GET 与 POST 都适用）。
- **热榜默认值**（`RSS_MODE`、`NOT_ALLOWED_REFRESH_SOURCE`）：下一次热榜请求生效；请求里显式指定 `rss` 的仍以请求为准。
- **两类简报**（来源、条数、板块、模型、接口地址、重试）：下一次生成任务生效。每次生成在**入口捕获一次只读参数快照**并显式传递，因此生成中途保存不会改变正在跑的这次；本次写库记录的模型名与实际请求一致。
- **X 帖子**（`X_POSTS_ENABLED`、`SOCIALDATA_API_KEY`、`SOCIALDATA_TIMEOUT_MS`、`X_POSTS_DAILY_REQUEST_LIMIT`）在下一次访客请求、SocialData 调用或同步扫描生效。扫描每轮读取模块开关和密钥，扫描时间和启停由「定时任务」管理。关闭模块后保留已存帖子与监控账号。
- **消息通知**（邮箱 / 飞书 / 钉钉 / Telegram / 自定义 Webhook 共 12 项配置）在下一次系统定时任务成功/失败通知、自定义定时任务推送或管理后台点击对应测试按钮时生效。每个系统定时任务可在「定时任务 → 系统任务 → 调度与消息推送」独立配置是否开启成功/失败推送、指定渠道以及是否包含手动触发。所有密钥与 Webhook 地址均支持在线覆盖且**只写不读**，错误响应与日志均做脱敏并内置 SSRF 防护。详情见[消息通知模块](./notifications.md)。
- 首次读取主库成功之前，依赖快照的业务入口返回 `503`（不会在「未知配置」下开始抓取或生成），Cron 任务跳过本次执行；`/health` 仍保持进程存活探测，发布验收看 `/ready`。

### 1.4 版本冲突

配置文档只有一个 `revision`。两个管理员（或两个标签页）同时编辑时，后提交的一方拿旧的 `baseRevision` 写库会得到 `409 revision_conflict`，响应里带 `currentRevision`。正确做法是重新读取配置、核对差异后再提交，**不要自动重放**旧草稿。设置页收到 `409` 后会自动拉取最新值、保留草稿并在字段行内并列显示服务器值与草稿，管理员核对后手动再次保存（此时使用最新 revision）。

### 1.5 登录与退出

- 入口：`/admin/#/login`；页面静态资源只在 `manage` 模式挂载。
- 登录成功后下发会话 Cookie（`dha_admin_session`），绝对有效期 8 小时；页面刷新时用 `GET /api/admin/auth/session` 恢复登录态并重新取 CSRF 令牌。
- 退出：`POST /api/admin/auth/logout` 先删数据库会话再清浏览器 Cookie，成功返回 `204`。
- 会话与凭据绑定：换管理员账号、密码或 `ADMIN_SESSION_SECRET` 后重启，旧会话立即失效。
- 登录失败统一返回 401；同一来源地址 15 分钟内最多 10 次尝试，超出返回 `429` 和 `Retry-After`。

### 1.6 变更记录

后台「变更记录」页读取 `GET /api/admin/settings/history`：按版本倒序，每条包含 `revision`、`at`、`actor`、`setKeys`、`resetKeys`。记录只保留**键名和操作**，不含设置值、密码、Cookie 或请求体。每个配置文档只保留最近 100 条。

### 1.7 定时任务中心

左侧菜单「定时任务」（`/admin/#/tasks`）分为 **系统任务 / 自定义任务 / 执行记录** 三个标签页，既可调整系统内建任务的执行频率、日期、时间和自动执行开关、手动触发并查看执行记录，也可在「自定义任务」（`/admin/#/tasks?tab=custom`）创建和调度带私有上下文、站内热榜、联网搜索与近几天去重记忆的私人 AI 邮件报告任务。细节见[定时任务中心](#_7-定时任务中心)与[自定义定时任务模块](./custom-tasks.md)。

### 1.8 自定义简报工作流

仅在 `WORKFLOWS_ENABLED=true` 且 `ADMIN_MODE=manage` 时可用。会话返回 `workflowsEnabled` 后前端才注入左侧「简报工作流」菜单与 `#/workflows*` 路由；任务中心同时出现第五个系统任务「自定义简报调度」（`workflow-dispatch`）。`WORKFLOWS_ENABLED=true` 但 `ADMIN_MODE=off` 时整个模块跳过（启动日志告警），公开入口与后台入口都不存在。

- **栏目列表**（`/admin/#/workflows`）：按「需要处理 / 一般提醒」分级展示；支持显示已归档栏目、按来源依赖反查引用某来源的栏目；每行展示对外期次、最近运行与下次计划时间。
- **画布工作台**（`/admin/#/workflows/:id`）：节点库、连线、属性面板、校验面板与读者预览；支持保存草稿（自动保存待修复草稿）、实时试跑 / 快照回放、保存执行版本、一键上线（首期 + 交付方式 + 排期）、调度配置、撤回期次、下架与归档。拖动布局只更新 `layoutRevision`，不递增业务 `editRevision`。
- **运行详情**（`/admin/#/workflows/:id/runs/:runId`）：展示窗口、节点步骤、证据、用量与耗时，提供重试原期、撤回单期与更正确认。
- **鉴权**：只读接口要求 `AdminModeGuard + AdminSessionGuard`；所有写接口在此基础上再要求 `AdminOriginGuard + AdminCsrfGuard`。排期保存的 `baseRevision` 必须是 `editRevision`（0.5.0 修复了误用 `scheduleRevision`）。曾公开栏目只能下架/归档，不能物理删除，slug 永不复用。
- 面向使用者的流程与常见问题见[自定义简报工作流](/guide/brief-workflow)；接口与数据模型见[技术架构](/development/brief-workflow-architecture)与[实施与验收](/development/brief-workflow-implementation)。

### 1.9 X 名人帖子

后台侧栏提供「X 帖子」入口。设置 `X_POSTS_ENABLED=true` 并重启后即可使用，模块关闭时页面显示启用说明。界面截图与用户操作见[管理后台使用指南](/guide/admin-console#x-帖子)。

- **帖子浏览**（`/admin/#/x-posts`）展示全部账号的存档时间线，包括已移出监控的账号。支持按账号搜索存档，也可搜索正文、筛选原创、引用和媒体、加载更早帖子。引用帖会直接展开被引用帖的作者、正文和媒体预览，早于引用快照上线的存档显示引用链接。点击作者可打开账号详情，返回时保留列表筛选。
- **账号详情**（`/admin/#/x-posts/accounts/:id`）展示单账号存档、归档数量、同步时间和公开状态。可放大媒体预览、复制原帖链接、立即同步或重新校验。手动同步完成后，页面显示新增数或失败原因并刷新存档。
- **监控配置**（`/admin/#/x-posts/config`）展示今日用量、已知费用估算及可按账号、状态和可见性筛选的名单。配置 `SOCIALDATA_API_KEY` 后，可在「添加账号」中试查，确认资料后设置同步间隔与公开状态。启用的账号会进入下一次到期扫描。

浏览和筛选只读取 MongoDB。暂停同步会保留帖子，关闭公开会从访客页移除账号。清空 Key 并重启可暂停整个采集。 [接口与同步行为](/development/x-posts-design)

在监控账号行的「更多操作」菜单中选择「删除监控账号」并确认，即可停止同步并从监控名单和访客页移除该账号。已保存的帖子可在「帖子浏览 → 账号存档」中查看，同一账号也可重新添加。

### 1.10 部署配置（重启生效）

连接级参数（`MONGODB_URI`、`REDIS_HOST`、`REDIS_PORT`、`REDIS_PASSWORD`）**不能**放进 MongoDB 运行时配置：运行时配置存在 MongoDB 里，改 Mongo 连接串会出现「读配置要先连库、连库要先读配置」的自举问题；已经建立的连接也不会因为快照变化自动切换。因此它们单独放在启动层文件，管理后台只负责编辑：

- CLI 使用选定 `.env` 同目录的 `deployment-settings.json`。直接运行 `node dist/main` 时读取工作目录下的同名文件。`bootstrap()` 在导入 Nest 应用模块、触发环境校验前写入启动覆盖，因此生产模式可以单独通过部署文件提供 `MONGODB_URI`。
- 侧栏「部署配置」（`/admin/#/deployment`）区分当前进程生效值、文件覆盖值和可继承的启动值。恢复继承会移除对应的文件覆盖。试连和 `requiresRestart` 使用应用文件覆盖前捕获的启动值计算重启后的配置。生产环境需要有效的启动 `MONGODB_URI` 才能恢复继承。
- 保存前可试连 MongoDB 和 Redis。MongoDB 连接串使用驱动的 URI 解析器校验结构。预览和试连成功消息仅展示协议、主机列表和库名，失败消息按错误类型生成。
- **安全**：文件权限 `0600`；覆盖写前把旧文件备份为 `deployment-settings.json.bak`；Mongo 连接串与 Redis 密码在 API 响应里只返回脱敏预览和「已配置」，真实值不下发浏览器；写请求要求会话 + Origin + CSRF。
- **风险与恢复**：Mongo 地址写错会导致下次启动失败、管理后台也打不开。恢复方式：把 `.bak` 改回 `deployment-settings.json`，或删除该文件回退到 `.env`。Docker / PM2 部署需要把该文件（或其目录）挂载/持久化，否则重建后配置丢失；部署文件存在时，compose 里的 `MONGODB_URI` / `REDIS_*` 环境变量会被覆盖。
- **启动校验**：部署文件损坏、结构版本不兼容或值非法时启动直接失败（fail fast），不会带着半截连接配置启动。
- 同一进程按文件路径串行执行读版本、备份和原子替换。两个保存请求使用同一 `baseRevision` 时，后处理的请求收到 `409 revision_conflict`。同一挂载文件由单个管理进程负责写入。
- Redis 启动密码绑定到启动配置的地址和端口，文件中的密码绑定到文件的目标。更换目标并需要替换已有密码时，请同时提交新目标的密码，或选择「无密码」（`set.REDIS_PASSWORD: ""`）。恢复启动密码时须同时使用启动目标。历史文件若只覆盖目标，换地址后的 Redis 会以无密码连接，管理员可在页面补上专用密码。
- **测试连接等于让服务端访问候选地址**：这是管理员显式操作的试连能力（Mongo ping / Redis PING），也意味着后台会话可让进程连接任意主机；与其他管理写接口一样必须限制在可信网络并通过网关保护。

### 1.11 热点历史

页面位于 `apps/admin-web/src/pages/hot-history/`（`HotHistoryPage.tsx`、`HotHistoryHeader.tsx`、`hotHistoryTime.ts`），入口为 `/admin/#/hot-history`。查询通过管理端只读接口 `GET /api/admin/hot-history/search`（受 `AdminModeGuard` + `AdminSessionGuard` 保护，底层复用 `HistoryService`），界面字段与查询参数一一对应：

| 界面 | 查询参数 | 说明 |
| --- | --- | --- |
| 关键词 | `keyword` | 匹配标题或描述，最长 100 字符 |
| 来源 | `source` | 来源名；来源下拉读取 `GET /api/admin/hot-history/sources`，中文名取自 `GET /api/admin/hot-lists/sources` 的 `sources[].title`，未收录时显示原始 `source` |
| 起止日期 | `startDate` / `endDate` | ISO 时间；选择器按**浏览器时区**把日期展开为当天 `startOf('day')` / `endOf('day')` 后再转 ISO，服务端按时刻过滤，不做时区换算 |
| 分页 | `page` / `limit` | 默认每页 20，可切换 20 / 50 / 100；服务端返回 `{ data, total }` |
| 排序 | `sortBy` / `sortOrder` | `sortBy` 取 `timestamp` 或 `title`，`sortOrder` 取 `asc` / `desc`，默认热点时间倒序 |

热点时间列优先使用 `timestamp`（毫秒）；`timestamp` 缺失或非法时回退展示 `createdAt`（入库时间）并加「入库时间」标注，两者都不可用时显示 `—`（今日头条早期记录可能把话题 ID 写进 `timestamp`，所以不能直接当作时间）。所有接口均收口在 `/api/admin/*` 下，仅反代 `/admin/` 与 `/api/admin/` 的网关无需额外放行公开历史接口。

手动抓取复用 `POST /api/admin/tasks/hot-data-fetch/run`，使用后台会话、Origin 和 CSRF 校验，并与定时任务共用 `task_runs` 的并发锁及执行记录。接口返回 `202` 只表示已抢占执行权；已有抓取在跑时返回 `409`（`code: "task_running"`），页面按「正在执行」继续跟踪。拿到 `202`（或 `409`）后每 **3 秒**轮询 `GET /api/admin/tasks`，观察 `hot-data-fetch` 的 `lastRun.status`，从 `running` 变为终态后自动重新读取当前查询与来源列表，并展示成功/失败来源数。验证时可在已停用自动调度的环境中触发一次，核对状态、执行摘要以及结果自动刷新。

登录后直接访问 `/admin/#/hot-history?source=<source>` 会以该来源预填筛选（`routes.tsx` 读取 `source` 查询参数传给 `HotHistoryPage.initialSource`）；总览页的采集 Top / 滞后来源可一步下钻到对应来源。

### 1.12 总览（Dashboard）

页面位于 `apps/admin-web/src/pages/dashboard/`（`DashboardPage.tsx`、`dashboardHelpers.ts`，以及 `components/` 下的 `HeartbeatStrip.tsx`、`IngestionPulseChart.tsx`、`HairlineMeter.tsx`、`Sparkline.tsx`），入口为 `/admin/#/dashboard`，同时是 `manage` 模式登录后的默认落地页与未知 hash 路由的兜底重定向。总览页按 L0 态势顶栏（`overallStatus` / `headline` / 数据新鲜度；存在待处理项时可点击状态胶囊跳转）、L2 四张 KPI 卡（`kpi`）、L3 内容产出 / 任务心跳 / 采集脉搏 / 基础设施与额度布局；**待处理事项（`attention`）已拆分为独立页面** `/admin/#/attention`（`apps/admin-web/src/pages/attention/AttentionPage.tsx`、`attentionHelpers.ts`），入口位于顶部导航栏右侧的铃铛角标（`routes.tsx`）。所有数据由服务端一次聚合返回，并通过 `DashboardSnapshotProvider`（`apps/admin-web/src/hooks/useDashboardSnapshot.tsx`）在登录态内共享同一份快照与轮询定时器，避免重复请求。

后端实现在 `src/admin/dashboard/`（`admin-dashboard.controller.ts`、`admin-dashboard.service.ts`、`admin-dashboard.service.spec.ts`），由 `AdminModule` 注册。两个**只读**接口：

| 方法与路径 | 查询参数 | 语义与缓存 |
| --- | --- | --- |
| `GET /api/admin/dashboard` | `refresh=1`（也接受 `true`） | 完整总览快照，含默认 `24h` 采集遥测。进程内缓存 **15 秒** + in-flight 合并；`refresh=1` 绕过读缓存重新聚合，并把刷新意图透传给子缓存（热榜汇总与 24h 遥测） |
| `GET /api/admin/dashboard/ingestion?range=24h\|7d` | `range` 缺省 `24h`，仅接受 `24h` / `7d`；`refresh=1` | 单独返回指定窗口的采集遥测：24h 为 24 个时间桶、7d 为 7 个日桶，附 Top 来源与滞后来源。按 `range` 分别缓存 **30 秒**（进程内 + in-flight 合并）；非法 `range` 返回 `400`（`code: "invalid_request"`） |

鉴权与传输沿用管理后台只读链：`AdminModeGuard` → `AdminSessionGuard`（登录会话 Cookie），响应由 `AdminNoStoreInterceptor` 统一设置 `Cache-Control: no-store`，`/api/admin` 不下发任何 CORS 头。响应不包含真实密钥或原始 Mongo/Redis 连接串：`system.providers` 只返回模型名与各供应商是否已配置的布尔值，Mongo 目标只给脱敏预览，Redis 只给连通性、缓存模式与默认 TTL。

聚合与降级：`buildDashboard()` 用 `Promise.allSettled` 并行执行任务域、热榜与来源域、24h 采集遥测、内容域、系统域、工作流额度域和近期动态域。任一子域抛错只把对应区块标为 `degraded`（`content` / `tasks` / `ingestion` 带 `status` 与 `error`），其余区块照常返回，前端按区块局部降级而不是整页报错。Redis 的 `ping` 由 `Promise.race` 包一层 **1.5 秒**超时，Redis 断连重连阶段挂起时按 `redis.connected=false` / `mode=memory-fallback` 降级返回，不拖慢整页。

各数据域来源与模块门控：

- **热榜与来源**：`HotItemRepository.getRecentIngestionSummary()`（近 24h 入库量、前 24h 对照、7 日 Sparkline、`estimatedDocumentCount()` 总量，30 秒缓存）与 `getIngestionTelemetry(range)`（24h / 7d 时间桶与按来源 Top 8）；来源启用数与滞后数来自 `SourceConfigRepository.findAll()` + `HotListsService` 来源元数据。滞后判定为「最近一次抓取距今超过 `max(2 × interval, 120)` 分钟」或「近 24h 零入库」，列表最多 20 个。
- **定时任务**：`AdminTasksService.getTasks()` 提供实时状态与调度，`TaskRunRepository.findRecentByTaskKeys()` 每任务取最近 **14** 条心跳，`summarizeWindow()` 汇总近 24h 成功率与 running 数。
- **今日内容**：`DailyBriefRepository` / `NewsBriefRepository` 按当日 `briefDate` 与已启用板块点查，沿用公开投影（不含 `rawInputItems` / `searchEvidence`）。
- **工作流**：仅 `workflowsEnabled`（`WORKFLOWS_ENABLED=true` 且 `ADMIN_MODE=manage`）时读取未归档栏目摘要与 UTC 日额度分桶；关闭时**完全不查询** 6 个 `autoCreate: false` 工作流集合。
- **X 帖子**：仅 `xPostsEnabled`（`X_POSTS_ENABLED` 及运行时覆盖）时调用 `XPostsService.getDashboardSummary()`，账号统计走 `XPostAccountRepository.getDashboardStats()`，所有监控账号统计带 `removedAt: null`，已移出账号不计入。
- **系统与基础设施**：`RuntimeSettingsService` 的快照状态 / 版本 / 覆盖数、`AdminDeploymentSettingsService` 的 `requiresRestart` 与脱敏 Mongo 目标、`CacheService.ping()`（1.5 秒超时）、进程 uptime / 内存 / Node 版本与服务器时区。
- **近期动态**：`RuntimeSettingsRepository.findHistory()` 的配置变更 + `TaskRunsService` 中 `trigger=manual` 的手动触发记录，合并后按时间倒序取最多 **5** 条。

前端交互：首次进入拉取 `GET /api/admin/dashboard`；切换采集窗口（`24h` ↔ `7d`）只请求轻量接口 `/ingestion`，不重刷整页。自适应静默轮询：有任务 `running` 时每 **10 秒**、全部空闲时每 **60 秒**；`document.visibilitychange` 切到后台立即暂停，切回且距上次更新超过 15 秒时补拉一次；静默刷新失败保留页面上已有数据，只在新鲜度旁提示。下钻全部走 hash 路由：任务心跳 → `/tasks?taskKey=<key>`、采集 Top / 滞后来源 → `/hot-history?source=<source>`，其余处置入口由后端下发的 `attention[].actionRoute` 决定。

维护要点：

- **不要在关闭工作流时查询工作流集合**：Dashboard 对 `WorkflowRepository` / `WorkflowQuotaUsageRepository` 的访问必须被 `workflowsEnabled` 门控（`@Optional()` 注入 + 显式判断），否则会在 6 个 `autoCreate: false` 集合上触发隐式建集合 / 建索引。
- **不要在响应里返回密钥或原始连接串**：新增字段只能是布尔 `configured`、脱敏预览或进程状态；`admin-dashboard.service.spec.ts` 有专门的「不泄露密钥」用例，改聚合逻辑时同步维护。
- **新增聚合操作符要过 MongoDB 6.0 兼容检查**：`hotitems` 的聚合管道（`$facet` / `$group` / `$floor` / `$divide` / `$subtract` 等）会被 `src/database/repositories/mongo-compatibility.spec.ts` 提取并与白名单比对，引入 6.0 之后的操作符或漏登记都会让该 spec 失败。

本期总览没有新增集合、索引或环境变量：数据全部来自既有集合与进程状态，缓存只在进程内。截图见 `docs/public/images/admin/dashboard.png`。

### 1.13 实时热点

页面位于 `apps/admin-web/src/pages/hot-live/`（`HotLivePage.tsx`、`HotLiveInterpretDrawer.tsx`、`hotLiveHelpers.ts`），入口为 `/admin/#/hot-live`，**仅在 `ADMIN_MODE=manage` 且管理员登录后可见**，不对外提供访客视图。

后端实现位于 `src/admin/hot-lists/`（`admin-hot-lists.controller.ts`、`admin-hot-lists.service.ts`、`admin-hot-lists.service.spec.ts`）与 `src/admin/dto/hot-list.dto.ts`，由 `AdminModule` 注册：

| 接口 | 鉴权链 | 说明 |
| --- | --- | --- |
| `GET /api/admin/hot-lists/sources` | `AdminModeGuard` → `AdminSessionGuard` | 返回所有已注册热榜平台完整元数据（含 `refreshBlocked` 标记）及 AI 解读可用性（仅模型名与布尔可用状态，不泄露密钥或 `OPENAI_API_BASE_URL`） |
| `GET /api/admin/hot-lists/:source` | `AdminModeGuard` → `AdminSessionGuard` | 直接调用 `HotListsService.getHotList()` 获取指定平台实时榜单，始终输出 JSON（不受 `RSS_MODE` 影响）；若来源在 `NOT_ALLOWED_REFRESH_SOURCE` 中则忽略 `noCache=true`；过滤空 `params` 分组、保留真实子分类选项 |
| `POST /api/admin/hot-lists/interpret` | `AdminModeGuard` → `AdminOriginGuard` → `AdminSessionGuard` → `AdminCsrfGuard` | 单条热点 AI 解读（可选通过 `TavilySearchClient` / `DeepseekSearchClient` 补充参考资料，搜索失败静默降级；支持 6 小时缓存与进程内并发去重，`forceRefresh=true` 绕过缓存；严格沿用 `resolveOpenAiBaseUrl` 同源校验与 `fetchOpenAi` 禁止重定向） |

前端交互与约定：

- 平台切换：支持常用/收藏平台快速切换与「全部平台」搜索下拉；收藏平台及详览/精简视图偏好保存在浏览器 `localStorage`，切平台同步更新 `#/hot-live?source=<name>`，并支持一键跳转 `/hot-history?source=<name>`。
- 榜单筛选与安全：支持来源子分类切换、榜单内关键词搜索与原始排名保留；所有外部链接与缩略图经过 `http(s)` 协议清洗，图片设置 `referrerPolicy="no-referrer"` 且加载失败自动隐藏；AI 解读抽屉的参考资料仅取真实搜索结果。

## 2. 可以在后台修改的 30 个键

写入白名单的唯一事实来源是 `src/runtime-settings/settings.registry.ts` 的 `SETTING_DEFINITIONS`。后台、DTO、校验、前端选项都从它生成；新增字段 = 在 `EditableSettings` 加键 + 在 `SETTING_DEFINITIONS` 加一项。当前共 30 个键，分六组（顺序即设置页标签页顺序；分组说明由注册表的 `SETTING_GROUPS` 提供）：

| 分组 | 键 | 类型与范围 | 生效时机 / 备注 |
| --- | --- | --- | --- |
| 热榜与缓存 | `CACHE_TTL` | 整数，1–604800，单位秒 | 下一次使用默认 TTL 的缓存写入；显式传入的 TTL 优先 |
| 热榜与缓存 | `REQUEST_TIMEOUT` | 整数，1000–120000，单位毫秒 | 下一次使用默认超时的上游 HTTP 请求，GET 与 POST 都适用 |
| 热榜与缓存 | `RSS_MODE` | 布尔值 | 下一次热榜请求；请求显式指定 `rss` 的行为不变 |
| 热榜与缓存 | `NOT_ALLOWED_REFRESH_SOURCE` | 已注册来源列表，可为空 | 下一次热榜请求判定是否允许 `noCache`；空列表表示不限制任何来源 |
| 每日简报 | `BRIEF_SOURCES` | 有序、非空的已注册来源列表，禁止重复 | 下一次每日简报；单次生成显式指定的来源优先，抓取时仍检查逐来源开关 |
| 每日简报 | `BRIEF_TOP_ITEMS_PER_SOURCE` | 整数，1–20，单位条 | 下一次每日简报的候选抽取与历史查询 |
| 每日简报 | `BRIEF_MAX_TOPICS` | 整数，1–12，单位个 | 下一次每日简报的搜索增强与提示词主题上限（上限与提示词预算对齐） |
| 新闻简报 | `NEWS_BRIEF_CATEGORIES` | 板块注册表中的有序非空列表，禁止重复 | 下一次板块列表、digest 与生成任务；按日期或 latest 查询历史时仍可指定任何已注册板块 |
| 新闻简报 | `NEWS_BRIEF_TOP_ITEMS_PER_SOURCE` | 整数，1–20，单位条 | 下一次新闻简报的候选抽取与历史查询 |
| 新闻简报 | `NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY` | 整数，3–10，单位条 | 下一次新闻简报，与板块自身的条数上限共同生效（取较小值） |
| 共用模型 | `AI_MODEL` | 去除首尾空白后 1–128 字符 | 两类简报的下一次生成；请求发往当前的模型接口地址 |
| 共用模型 | `OPENAI_API_BASE_URL` | 与启动地址同协议、主机和端口的 http/https URL（≤2048 字符，禁止内嵌用户信息） | 可调整接口路径。仅当 SDK 默认地址同源时才允许留空 |
| 共用模型 | `OPENAI_API_KEY` | 去除首尾空白后 1–512 字符；**只写不读** | 下一次模型请求（每日简报、新闻简报、实时热点 AI 解读与简报工作流）；响应只返回是否已配置 |
| 共用模型 | `AI_MAX_RETRIES` | 整数，0–5，单位次 | 两类简报的下一次生成；`0` 表示关闭 SDK 的 HTTP 重试，内容解析重试另有规则 |
| X 帖子 | `X_POSTS_ENABLED` | 布尔值 | 下一次访客请求与下一次同步扫描；关闭后访客页和接口返回 404，自动扫描跳过（扫描计划仍保留） |
| X 帖子 | `SOCIALDATA_API_KEY` | 去除首尾空白后 1–512 字符；**只写不读** | 下一次 SocialData 请求（资料校验、试查、同步与手动同步）；响应只返回是否已配置 |
| X 帖子 | `SOCIALDATA_TIMEOUT_MS` | 整数，1000–30000，单位毫秒 | 下一次 SocialData 请求；与本批同步剩余时间取较小值 |
| X 帖子 | `X_POSTS_DAILY_REQUEST_LIMIT` | 整数，1–100000，单位次 | 下一次付费请求的额度判断；按上海时区自然日零点重置 |
| 消息通知 | `EMAIL_SMTP_HOST` | SMTP 主机名或 `主机:端口`（≤255 字符，可留空） | 下一次定时任务失败告警或测试邮件；默认 465 端口 SSL/TLS，非 465 走 STARTTLS |
| 消息通知 | `EMAIL_USER` | 合法邮箱地址（≤254 字符，可留空） | 下一次定时任务失败告警或测试邮件；仅用于 SMTP 登录认证与发件人 |
| 消息通知 | `EMAIL_PASS` | 去除首尾空白后 1–512 字符；**只写不读** | 下一次定时任务失败告警或测试邮件；响应只返回是否已配置 |
| 消息通知 | `EMAIL_TO` | 单个或逗号分隔的合法邮箱地址（≤512 字符、最多 20 个，可留空） | 下一次定时任务失败告警或测试邮件；指定接收邮件的管理员邮箱 |
| 消息通知 | `FEISHU_WEBHOOK_URL` | 飞书 HTTPS Webhook 地址；**只写不读**（禁止私网/回环 IP） | 下一次定时任务通知、自定义任务或测试飞书 |
| 消息通知 | `FEISHU_WEBHOOK_SECRET` | 飞书可选签名密钥；**只写不读** | 下一次飞书推送 |
| 消息通知 | `DINGTALK_WEBHOOK_URL` | 钉钉 HTTPS Webhook 地址；**只写不读**（禁止私网/回环 IP） | 下一次定时任务通知、自定义任务或测试钉钉 |
| 消息通知 | `DINGTALK_WEBHOOK_SECRET` | 钉钉可选加签密钥；**只写不读** | 下一次钉钉推送 |
| 消息通知 | `TELEGRAM_BOT_TOKEN` | Telegram Bot Token（`<数字>:<密钥>`）；**只写不读** | 下一次定时任务通知、自定义任务或测试 Telegram |
| 消息通知 | `TELEGRAM_CHAT_ID` | Telegram 接收数字 ID 或 `@频道名` | 下一次 Telegram 推送 |
| 消息通知 | `WEBHOOK_URL` | 通用 HTTPS Webhook 地址；**只写不读**（禁止私网/回环 IP） | 下一次定时任务通知、自定义任务或测试 Webhook |
| 消息通知 | `WEBHOOK_SECRET` | 通用 Webhook 可选 HMAC-SHA256 签名密钥；**只写不读** | 下一次 Webhook 推送 |

几点约定：

- 列表型字段的可选值在运行时生成：来源来自来源发现（`HotListsService.getAllSourcesWithMetadata()`），板块来自代码内的 `NEWS_CATEGORY_PROFILES`。提交未知选项会被拒绝。
- 校验会 trim 字符串、去掉列表项首尾空白，但**不会**去重或排序：重复项是错误，顺序由管理员决定。
- 启动值**不**按后台表单范围重新校验。旧部署可能配置了超出表单范围的值（例如历史遗留的 `CACHE_TTL`），后台仍能展示并允许「恢复继承」。
- `OPENAI_API_KEY` 与启动模型地址同源绑定。后台对地址的写入和模型调用都会校验协议、主机和端口，模型客户端拒绝自动重定向。升级前保存的异源覆盖会使模型调用失败，可在后台恢复继承或提交同源地址。更换同源密钥可在「共用模型」在线更新；更换模型服务商主机时，仍在启动配置更新地址和对应密钥后重启。
- `OPENAI_API_KEY`、`SOCIALDATA_API_KEY` 与 `EMAIL_PASS` 按**只写不读**处理：`GET/PATCH /api/admin/settings` 只返回 `secret`、`configured`、`baselineConfigured`，`baselineValue` / `effectiveValue` 固定为空串；覆盖项原文只存在 `runtime_settings` 里供业务读取，页面保存后只显示「已配置」，不能回显。恢复继承即回到 `.env` 中的密钥。
- 其余供应商密钥、连接参数、调度 Cron、`IGNORE_SAVE_SOURCES`、`NEWS_BRIEF_MANUAL_GENERATE_ENABLED` 和来源 enabled/interval 不在白名单内，见[第 12 节已知限制](#_12-已知限制-首版)。

## 3. 关键文件与数据流

### 3.1 关键文件

| 位置 | 作用 |
| --- | --- |
| `src/runtime-settings/settings.registry.ts` | 可编辑键注册表：类型、范围、分组与分组说明、选项来源、生效说明、启动值转换、覆盖值校验、字段与分组视图组装；密钥字段只输出「是否已配置」，不返回原文 |
| `src/runtime-settings/runtime-settings.service.ts` | 每进程只读快照：初始化、15 秒轮询、启动值与覆盖合并、`/ready` 所需的就绪状态 |
| `src/runtime-settings/runtime-settings.bootstrap.ts` | 在应用 `onApplicationBootstrap` 阶段（来源发现完成后）调用 `initialize()` |
| `src/database/schemas/runtime-settings.schema.ts` | `runtime_settings` 单文档 Schema（`_id="global"`，`bufferCommands: false`） |
| `src/database/repositories/runtime-settings.repository.ts` | 首写 `insertOne`（版本 1）、按版本 `findOneAndUpdate` 替换覆盖集、追加审计、读历史 |
| `src/admin/auth/admin-credentials.ts` | 从选定 `.env` 文件加载凭据、scrypt 哈希、凭据版本标签、Origin / 会话密钥校验 |
| `src/admin/auth/admin-credentials.service.ts` | 注入式封装：只读 username / origin、校验密码 |
| `src/admin/auth/admin-session.service.ts` | 登录计数、会话签发/校验/撤销、CSRF 令牌派生 |
| `src/admin/auth/admin.guards.ts` | 模式闸门、Origin 校验、会话校验、CSRF 校验四个 Guard |
| `src/admin/auth/admin-cookie.ts` | `dha_admin_session` Cookie 的读、写、清除 |
| `src/admin/auth/admin-auth.controller.ts` | `POST /api/admin/auth/login`、`GET /api/admin/auth/session`、`POST /api/admin/auth/logout` |
| `src/admin/settings/admin-settings.controller.ts` | `GET/PATCH /api/admin/settings`、`GET /api/admin/settings/history` |
| `src/admin/settings/admin-settings.service.ts` | 整批校验、版本比对、原子写入、安装快照 |
| `src/admin/dto/admin.dto.ts` | 管理 API 请求 DTO（全局 `ValidationPipe` 已开启 whitelist + forbidNonWhitelisted） |
| `src/admin/contracts.ts` | 纯类型 API 契约，前端用 `import type` 引用（不得引入运行时依赖） |
| `src/admin/admin-http.ts` | 分路径 CORS、`/admin/` 静态资源挂载、`/admin` → `/admin/` 跳转 |
| `src/admin/admin-exception.filter.ts` | 管理 API 统一错误体与 `Cache-Control: no-store` |
| `src/database/schemas/admin-session.schema.ts`、`admin-login-window.schema.ts` | 会话与登录计数集合，含 TTL 索引 |
| `src/config/validation.schema.ts` | `ADMIN_MODE` 枚举；`ADMIN_ORIGIN` / `ADMIN_SESSION_SECRET` 的启动校验；凭据 Schema |
| `src/main.ts` | `bootstrap({ envFile })`：监听前加载凭据、装 CORS、挂静态资源 |
| `src/cli/commands/start.ts` | 把 CLI 实际选中的配置文件传给 `bootstrap({ envFile })`（前后台进程一致） |
| `src/task-runs/task.registry.ts` | 定时任务键、展示名、说明及 `staleAfterMinutes`（任务键不可改名） |
| `src/task-runs/task-runs.service.ts`、`src/task-runs/task-runs.module.ts` | 任务执行记录：抢占（含 stale 回收）、收尾、分页列表；模块只依赖 `DatabaseModule` |
| `src/database/schemas/task-run.schema.ts`、`src/database/repositories/task-run.repository.ts` | `task_runs` 集合：唯一 running 部分索引、TTL 30 天、分页与过滤 |
| `src/task-schedules/`、`src/database/repositories/task-schedule.repository.ts` | 调度计划：结构化计划编译/校验、`task_schedules` 按版本读写、统一注册 CronJob，`read`/`manage` 实例 15 秒轮询同步 |
| `src/admin/tasks/`、`src/admin/dto/task.dto.ts` | 任务中心 API：概览、调度配置、执行记录分页、手动触发与异步执行 |
| `src/admin/workflows/`（`admin-workflows.controller.ts` / `admin-workflows.service.ts`） | 自定义简报工作流管理 API：栏目草稿、编辑草稿/布局、校验、编译、试跑、版本、上线、排期、运行、重试、撤回与伸缩；只在 `WORKFLOWS_ENABLED && ADMIN_MODE === 'manage'` 时可达 |
| `src/admin/dashboard/admin-dashboard.controller.ts`、`admin-dashboard.service.ts` | 总览只读 BFF：`GET /api/admin/dashboard` 与 `/dashboard/ingestion`；15 秒 / 30 秒进程内缓存与 in-flight 合并、`Promise.allSettled` 分区降级、Redis ping 1.5 秒超时、模块门控与安全脱敏 |
| `src/admin/hot-lists/`、`src/admin/dto/hot-list.dto.ts` | 实时热点管理接口：`GET /sources`、`GET /:source`（始终 JSON、尊重禁止刷新列表）与 `POST /interpret`（单条 AI 解读 + 6 小时缓存 + 可选搜索增强） |
| `src/admin/dashboard/admin-dashboard.service.spec.ts` | 总览 Jest 单测：缓存与 refresh、分区降级、模块门控（不查禁用集合）、密钥不泄露、24h/7d 遥测、工作流额度、近期动态 |
| `src/database/repositories/hot-item.repository.ts`、`task-run.repository.ts`、`workflow-quota-usage.repository.ts`、`x-post-account.repository.ts` | 总览的只读查询入口：`getRecentIngestionSummary` / `getIngestionTelemetry`、`findRecentByTaskKeys` / `summarizeWindow`、按 UTC 日读额度、账号统计（`removedAt: null`） |
| `src/deployment-settings/` | 启动层部署配置：注册表/校验/脱敏、`deployment-settings.json` 原子读写（0600、`.bak` 备份）、`bootstrap()` 加载 |
| `src/admin/deployment-settings/` | `GET/PATCH /api/admin/deployment-settings`、`POST .../test`；连接测试在 `deployment-connection.tester.ts` |
| `apps/admin-web/` | 私有 React + Vite 工作区，构建产物复制到 `dist/admin-web/` |
| `apps/admin-web/src/pages/dashboard/` | 总览页：L0–L3 布局、纯 SVG 微可视化组件（`HeartbeatStrip` / `IngestionPulseChart` / `HairlineMeter` / `Sparkline`）、10 秒 / 60 秒自适应轮询与页签可见性暂停、`/hot-history?source=` 与 `/tasks?taskKey=` 下钻 |
| `apps/admin-web/src/pages/hot-live/` | 实时热点页：平台快速切换与全部平台选择、收藏置顶、刷新、子分类参数、关键词过滤、详览/精简视图、单条热点 AI 解读抽屉 |
| `src/admin/hot-history/` | `GET /api/admin/hot-history/search`、`GET /api/admin/hot-history/sources`；复用 `HistoryService` 的管理端只读收口 |
| `apps/admin-web/src/pages/hot-history/`、`apps/admin-web/src/api/hotHistory.ts` | 热点历史检索页：筛选 / 分页 / 排序、`timestamp` 无效回退 `createdAt`、手动抓取 3 秒轮询与 `?source=` 深链；历史查询客户端（`/api/admin/hot-history/*`、`/api/admin/hot-lists/sources` 中文名） |

### 3.2 数据流

```text
浏览器（/admin/#/login、#/settings、#/history、#/tasks；同源 fetch /api/admin）
   │  Cookie: dha_admin_session；写请求带 Origin + X-CSRF-Token
   ▼
AdminModeGuard（非 manage 直接 404）
   → AdminOriginGuard（写请求 Origin / JSON）
   → AdminSessionGuard（回查 admin_sessions）
   → AdminCsrfGuard（HMAC 校验）
   │
   ├─ AdminAuthController ──> AdminSessionService ──> admin_sessions / admin_login_windows
   ├─ AdminSettingsController ──> AdminSettingsService
   │                                 │ 整批校验 → 比对 baseRevision → 计算新覆盖集
                                     ▼
                              RuntimeSettingsRepository
                                     │ 单文档原子写：revision+1 / overrides / changes(-100)
                                     ▼
                              MongoDB runtime_settings（_id="global"）
                                     │ 写库成功后 installCommitted
                                     ▼
                              RuntimeSettingsService（每进程一份只读快照）
                                     │ 15s 轮询版本；连接恢复时主动刷新
              ┌──────────────────────┼────────────────────────────┬──────────────────────┐
              ▼                      ▼                            ▼                      ▼
      CacheService.set()     HttpService / 热榜控制器     每日/新闻简报配置服务     热榜/简报调度器入口
      （默认 TTL）           （默认超时、RSS、强刷限制）  （生成参数快照）         （未就绪则跳过本次）

   └─ AdminTasksController ──> AdminTasksService ──> TaskRunsService ──> task_runs
                                    │ 手动触发：抢占 running 后立即 202，进程内异步执行
                                    └─> 调度器 / 简报 Service 的执行入口
```

各调度器在 Cron 入口调用 `TaskRunsService.startRun()`（trigger=cron），执行完调用 `finishRun()`。抢不到锁时跳过本轮。详见[第 7 节](#_7-定时任务中心)。

要点：

- 业务代码**只读快照**，永远不直接查 `runtime_settings`；请求路径上没有数据库往返。
- 读设置（`GET /api/admin/settings`）会先向主库刷新一次版本，避免返回过期 `revision` 让用户白填；读操作不写文档。
- 主库读取结果可应用恢复后的较早版本。文档不存在时恢复到版本 0 的启动配置。读取过程中已有新快照发布时，服务保留该快照。恢复完成前发起的写入若稍后才返回确认，服务会重新读取主库。
- 存储暂时不可用时**不会清空已有快照**——已初始化的业务继续用最后一份验证通过的配置，恢复连接后主动刷新。
- 总览是**只读 BFF 聚合**，不写任何集合：`GET /api/admin/dashboard` 在进程内缓存 15 秒（in-flight 合并）、`/dashboard/ingestion` 按 `range` 缓存 30 秒，`refresh=1` 绕过读缓存；各子域用 `Promise.allSettled` 隔离，单个子域失败只把对应区块标为 `degraded`，Redis 不可达时按 `memory-fallback` 降级，不影响其它接口。

## 4. 数据模型、索引与版本语义

管理后台自身的三个集合都在 `DatabaseModule` 注册（任务执行记录集合 `task_runs` 与调度计划集合 `task_schedules` 见[第 7.6 节](#_7-6-集合与索引)）。Mongoose 默认 `autoIndex`，首次连接时会创建索引；如果生产库账号没有建索引权限，需要手工核对（见第 9 节）。**例外是自定义简报工作流的 6 个集合**：它们全部 `autoCreate: false` / `autoIndex: false`，只有 `WORKFLOWS_ENABLED=true && ADMIN_MODE !== 'off'` 时由 `WorkflowPersistenceService.ensureAllIndexes()` 按需创建（同时在 `hotitems` 上按需建 `workflow_source_createdAt_desc`），所以工作流关闭时后台不会触发这些集合的隐式建集合/建索引；详见[自定义简报工作流](/guide/brief-workflow)。

| 集合 | 文档结构 | 索引 |
| --- | --- | --- |
| `runtime_settings` | 单文档 `_id="global"`：`schemaVersion: 1`、递增 `revision`、`overrides`（Mixed，只含被覆盖的键）、`changes`（最近 100 条变更记录）、`updatedAt` | 主键即可，无额外索引 |
| `admin_sessions` | `_id` = 随机会话标识的 SHA-256 十六进制摘要；`credentialLabel`（凭据版本标签）、`createdAt`、`expiresAt`；存库不保存原始 Cookie | `{ expiresAt: 1 }`，`expireAfterSeconds: 0` |
| `admin_login_windows` | `_id` = `sha256(来源地址):固定时间窗起点`；`count`、`expiresAt` | `{ expiresAt: 1 }`，`expireAfterSeconds: 0` |

TTL 索引只负责**后台清理**，是否过期由应用按 `expiresAt` 判断（MongoDB 清理线程约每 60 秒才扫一次，不能依赖它的删除时机）。

### 4.1 版本语义

- 文档缺失 = 版本 0 = 覆盖集为空 = 完全继承启动配置；读设置不会创建文档。
- 首次修改用 `insertOne` 创建版本 1 的文档；并发首写只有一个能成功，另一个的重复主键错误映射为 `409`。
- 覆盖集**没有变化**（`set`/`reset` 计算后与当前覆盖集等价）时不写库、不递增版本，返回当前版本。
- 恢复继承最后一个键时**仍然递增版本**并保留文档，避免仍开着旧页面的客户端重新命中「版本 0」。
- `revision` 是整份文档（覆盖集）的版本，不是单键版本；`changes` 里每条记录的是该次提交的 `setKeys` / `resetKeys`。
- 更新前校验主库文档的结构与完整覆盖集。更新用 `findOneAndUpdate({ _id: "global", schemaVersion: 1, revision: baseRevision }, ...)` 一次写入覆盖集、递增版本并追加最近 100 条审计。版本冲突返回 `409`，存量文档结构或覆盖值不兼容返回 `503`。
- 校验失败（未知键、`set` 与 `reset` 重叠、`reset` 重复、类型或范围非法、选项不存在）整批拒绝返回 `400`，不会写一半。
- 文档 `schemaVersion` 不等于 1 时，实例把状态标记为 `incompatible`：业务返回 503、后台设置接口也返回 503，**不覆盖原始文档**（方便回退程序版本）。

### 4.2 登录计数窗口

`admin_login_windows` 的 `_id` 把「来源地址摘要 + 固定 15 分钟窗口起点」拼在一起，用 `$inc` 原子累加。窗口按 Unix 时间对齐（`floor(now / 15min)`），不是滑动窗口；`Retry-After` 为距窗口结束的秒数。窗口过期后额外保留 60 秒再交给 TTL 清理，避免边界上被删掉导致同一窗口重新从 0 计数。

## 5. 启动与凭据约定

### 5.1 环境变量

| 变量 | 默认值 | 规则 |
| --- | --- | --- |
| `ADMIN_MODE` | `off` | 枚举 `off` / `read` / `manage`，只在启动时读取 |
| `ADMIN_USERNAME` | 空 | `manage` 必填，1–64 字符，大小写敏感，**只从选定的 `.env` 文件读取** |
| `ADMIN_PASSWORD` | 空 | `manage` 必填，16–128 字符，按原文校验，**只从选定的 `.env` 文件读取** |
| `ADMIN_ORIGIN` | 空 | `manage` 必填，浏览器访问后台的完整 Origin（协议 + 主机 + 端口），不能带路径/查询/片段/用户信息；必须 HTTPS，回环地址（`127.0.0.1`、`::1`、`localhost`）允许 HTTP；校验后规范化为 `URL.origin` |
| `ADMIN_SESSION_SECRET` | 空 | `manage` 必填，至少 32 个随机字节的**规范 Base64URL** 编码（43 字符起，不能带 `=` 填充或 `+` `/`）；同一部署的所有管理实例必须一致 |

生成会话密钥（不要把结果提交到 Git，也不要在文档、Issue 或日志里粘贴真实值）：

```bash
openssl rand -base64 48 | tr '+/' '-_' | tr -d '='
```

`off` / `read` 下除 `ADMIN_MODE` 外的四项可以全部留空。注意 `ADMIN_ORIGIN`、`ADMIN_SESSION_SECRET` 走正常配置加载顺序（进程环境变量优先于 `.env`），只有 `ADMIN_USERNAME` / `ADMIN_PASSWORD` 是文件专属。

### 5.2 凭据只从选定的 `.env` 文件读取

CLI 的 `applyEnvFile()` 不会覆盖已存在的进程变量，所以单看 `ConfigService` 无法证明账号密码来自哪个文件。实现上：

- `src/main.ts` 的 `bootstrap({ envFile })` 在**开始监听之前**，用 `dotenv.parse` 直接读该文件的原文，取 `ADMIN_USERNAME` / `ADMIN_PASSWORD`，再用 `adminCredentialsSchema`（`1–64` / `16–128` 字符）校验。
- CLI 的前台和 `-d` 派生后台进程都传**实际选中的配置文件路径**（`--config` > `DAILY_HOT_API_ENV_FILE` > `<cwd>/.env` > `<home>/.env`）。直接用 `node dist/main.js` 启动时没有 CLI 上下文，回退到**工作目录的 `.env`**（`<cwd>/.env`）。
- 缺文件、缺字段或值非法时启动失败，错误只列字段名，不回显值。`manage` 模式不会因为进程环境里有同名变量就启动成功。
- 更换账号/密码后需要重启所有管理实例；轮换期间先从网关摘除仍使用旧凭据的节点。

### 5.3 密码、会话与 CSRF

- **密码**：启动时用 16 字节随机盐 + Node 异步 `scrypt`（keylen 64）建立内存校验值；每次登录都用同一盐重新推导并 `timingSafeEqual` 比较等长结果。明文密码不保留。账号比较同样是常量时间，即使账号不匹配也会跑一次 scrypt，避免通过响应时间区分「账号不存在」和「密码错误」。
- **会话**：登录成功签发 32 字节随机会话标识（Base64URL），Mongo 只存 SHA-256 摘要。Cookie 名 `dha_admin_session`，属性 `HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=28800`，省略 `Domain`；`ADMIN_ORIGIN` 是 `https://` 时额外加 `Secure`。每次请求都回查数据库并检查 `expiresAt > now`。
- **凭据版本标签**：`HMAC-SHA256(sessionSecret, JSON ['dha:admin-credential:v1', username, password])` 存在会话记录里。换账号、密码或会话密钥后，旧会话的标签对不上，重启后的实例立即拒绝。
- **CSRF**：令牌 = `HMAC-SHA256(sessionSecret, JSON ['dha:admin-csrf:v1', sessionId])`，写请求放在 `X-CSRF-Token` 头。令牌只存在页面内存，不写 Cookie / localStorage；刷新页面用 `GET /auth/session` 重新获取。
- **Origin 校验**：所有非 `GET`/`HEAD`/`OPTIONS` 的管理请求（含登录、退出、PATCH）必须带与 `ADMIN_ORIGIN` 完全一致的 `Origin`，缺失或为 `null` 一律 403；带请求体时 `Content-Type` 必须是 `application/json`，否则 415。
- **登录限流**：按连接对端地址计（Express `request.ip`，应用未配置 `trust proxy`），在验证密码**之前**计数，15 分钟窗口最多 10 次；超出返回 429 + `Retry-After`。经过反向代理时，对端地址是代理地址，这一窗口对所有客户端共享（见第 12 节）。

### 5.4 入口的存在性、CORS 与缓存头

- `/admin` 与 `/api/admin` 只在 `manage` 存在：`AdminModeGuard` 对非 `manage` 直接抛 404，静态资源也只在 `manage` 挂载；`off`/`read` 不暴露「这里有后台」。
- `/admin` 会 302 到 `/admin/`；只有 `/admin/` 前缀提供静态文件。入口 `index.html` 响应 `Cache-Control: no-store`，`/assets/` 下带内容哈希的资源长期缓存，其余 `no-cache`。前端路由走 `#/...`，刷新时服务端只需要提供入口 HTML。
- CORS 按路径分派：`/api/admin` 及其子路径**一个 `Access-Control-*` 头都不下发**（OPTIONS 预检返回 204 空响应，跨域必然被浏览器拒绝）；公开 API 继续沿用 `ALLOWED_DOMAIN`。
- 管理 API 的成功和失败响应都带 `Cache-Control: no-store`。

### 5.5 应用生命周期

1. 应用启动、来源发现完成后，`RuntimeSettingsBootstrap.onApplicationBootstrap` 调用 `RuntimeSettingsService.initialize(sources)`（不能提前到构造函数：那时来源表还是空的）。
2. `off`：直接发布版本 0 的启动值快照，不建任何定时器，不读 Mongo。
3. `read` / `manage`：注册 Mongo `connected` 事件，先同步刷新一次，然后每 15 秒比对版本；定时器 `unref()`，不阻止进程退出。
4. 首次成功前 `isReady() === false`：业务入口 503、Cron 跳过、`/ready` 返回 503。`/health` 不受影响，CLI 存活探测照常。
5. 读取失败只更新状态（`unavailable` / `incompatible`）和日志，不清空最后一份有效快照；连接恢复时主动刷新。
6. `onModuleDestroy` 清理定时器与连接事件监听。

## 6. 接口速查

| 方法与路径 | 认证 | 成功结果 |
| --- | --- | --- |
| `POST /api/admin/auth/login` | Origin + JSON | `200`，设置 Cookie，返回 `{ username, expiresAt, csrfToken }` |
| `GET /api/admin/auth/session` | 会话 Cookie | `200`，返回同一会话信息，用于刷新页面恢复登录态 |
| `POST /api/admin/auth/logout` | Cookie + Origin + CSRF | `204`，删除会话并清 Cookie |
| `GET /api/admin/settings` | Cookie | `200`，`{ revision, fields, groups }`；每行含 `key/group/label/type/min/max/format/options/baselineValue/effectiveValue/source/appliesOn`；密钥字段另含 `secret/configured/baselineConfigured`，且两个 value 字段恒为空串 |
| `PATCH /api/admin/settings` | Cookie + Origin + CSRF | `200`，返回同结构的已提交配置；请求体 `{ baseRevision, set?, reset? }` |
| `GET /api/admin/settings/history?limit=20` | Cookie | `200`，`{ items: [{ revision, at, actor, setKeys, resetKeys }] }`，`limit` 1–100，默认 20 |
| `GET /api/admin/deployment-settings` | Cookie | `200`，`{ file, revision, updatedAt, updatedBy, requiresRestart, fields }`。各字段带 `baselinePreview`，敏感字段另带 `baselineConfigured` |
| `PATCH /api/admin/deployment-settings` | Cookie + Origin + CSRF | `200`，写入启动层 `deployment-settings.json`（**重启后生效**）；请求体 `{ baseRevision, set?, reset? }`，冲突 `409 revision_conflict` |
| `POST /api/admin/deployment-settings/test` | Cookie + Origin + CSRF | `200`，`{ mongodb: { ok, message }, redis: { ok, message } }`；只试连不写文件 |
| `GET /api/admin/tasks` | Cookie | `200` 与 `{ serverTimezone, tasks }`，任务包含实时启用状态、执行计划和最近执行 |
| `POST /api/admin/tasks/schedule/preview` | Cookie + Origin + CSRF | `200`，按服务器时间计算计划的下次执行时间 |
| `PATCH /api/admin/tasks/:taskKey/schedule` | Cookie + Origin + CSRF | `200`，保存自动执行开关和执行计划，返回新版本 |
| `GET /api/admin/tasks/runs?page=1&limit=20&taskKey=&status=` | Cookie | `200`，分页 `{ items, total, page, limit }`；`limit` 1–100 |
| `POST /api/admin/tasks/:taskKey/run` | Cookie + Origin + CSRF | `202`，`{ runId, taskKey, status: "running" }`；`404` 未知任务；`409` 已有执行中（`task_running`） |
| `GET /api/admin/custom-tasks/capabilities` | Cookie | `200`，自定义任务内置模板、热榜源选项、AI/搜索/邮件配置状态、服务器时区与数量上限 |
| `GET /api/admin/custom-tasks` / `GET .../:id` | Cookie | `200`，查询自定义任务列表或详情（含 `running` 状态与 `revision`） |
| `POST /api/admin/custom-tasks` / `PATCH .../:id` / `DELETE .../:id` | Cookie + Origin + CSRF | 创建（`201`）、乐观锁更新（`200`，冲突 `409 revision_conflict`）或删除任务及其运行记录（`204`） |
| `POST /api/admin/custom-tasks/:id/run` / `.../preview` | Cookie + Origin + CSRF | `202`，手动正式执行（发送邮件并记入执行记录）或试运行预览（不发邮件）；已有运行返回 `409 task_running` |
| `POST /api/admin/custom-tasks/quotes/preview` | Cookie + Origin + CSRF | `200`，根据提交的 A 股持仓列表实时试拉行情（东方财富主 + 腾讯备）并计算盈亏摘要 |
| `GET /api/admin/custom-tasks/:id/runs` / `.../runs/:runId` | Cookie | `200`，分页查询自定义任务运行历史或单次详情（规划搜索词、去重标题、证据、Markdown 与投递状态） |
| `GET /api/admin/dashboard?refresh=1` | Cookie | `200`，总览快照 `{ generatedAt, serverTimezone, overallStatus, headline, attention, kpi, content, tasks, ingestion, system, quotas, recentActivity }`；进程内缓存 15 秒，`refresh=1`（或 `true`）绕过读缓存 |
| `GET /api/admin/dashboard/ingestion?range=24h\|7d` | Cookie | `200`，`{ range, generatedAt, status, buckets, topSources, staleSources }`；24h 24 桶 / 7d 7 桶，按 range 缓存 30 秒；非法 `range` 返回 `400 invalid_request` |
| `POST /api/admin/notifications/test-email` | Cookie + Origin + CSRF | `200`，`{ ok, recipient, message }`；向 `EMAIL_TO` 发送测试邮件（兼容旧入口） |
| `POST /api/admin/notifications/test` | Cookie + Origin + CSRF | `200`，`{ channelId, ok, target, message }`；测试 `email` / `feishu` / `dingtalk` / `telegram` / `webhook` 任意渠道连通性 |

错误体统一为 `{ code, message, fieldErrors?, currentRevision?, retryAfterSeconds? }`：

| HTTP | `code` | 何时出现 | 客户端处理 |
| --- | --- | --- | --- |
| `400` | `invalid_request` | 参数或字段校验失败（整批拒绝） | 按 `fieldErrors` 定位，保留草稿 |
| `401` | `unauthenticated` | 未登录、凭据错误、会话失效 | 回登录页 |
| `403` | `forbidden` | Origin 不匹配或 CSRF 校验失败 | 停止写入，重新加载会话 |
| `404` | `not_found` | 实例不是 `manage` 模式、未知任务键，或路径不存在 | 检查部署模式、任务键与入口 |
| `409` | `revision_conflict` / `task_running` | 配置版本冲突，或该任务已有执行中的记录 | 配置冲突：用 `currentRevision` 重新拉取后重提；任务冲突：等本次结束后再触发 |
| `415` | `unsupported_media_type` | 带请求体但 `Content-Type` 不是 JSON | 修正请求格式 |
| `429` | `rate_limited` | 登录尝试超过 10 次/15 分钟 | 按 `Retry-After` 等待 |
| `503` | `unavailable` | 管理存储不可用、配置文档结构不兼容（禁止写入），或任务执行记录存储不可用 | 保留草稿 / 稍后重试，恢复后重读 |

所有接口路径都以 `/api/admin` 为前缀；`/api/admin` 只允许同源访问。

## 7. 定时任务中心

左侧菜单「定时任务」对应 `/admin/#/tasks`，包含 **系统任务**、**自定义任务**（`?tab=custom`）与 **执行记录**（`?tab=runs`）三个标签页。管理员可调整系统自动执行计划、创建/试跑私人 AI 自定义定时任务、查看执行记录或手动触发任务。

### 7.1 页面与用户可见行为

- **系统任务**是默认标签页。表格每行显示一个内建任务的实时启用状态、执行计划、下次自动执行时间和最近执行状态。停用任务的下次执行时间显示为「—」。
- **自定义任务**位于独立标签页（`/admin/#/tasks?tab=custom`），支持基于内置模板（科技每日精选、持仓盘后复盘、主题联网追踪）或空白创建私人任务，配置触发周期（小时/日/周/月，禁用分钟级）、个人私有上下文、站内热榜与联网搜索（固定词或 AI 动态规划），并支持「自动把近 3 天已推过标题喂给 AI 避免重复」、试运行预览（不发邮件）、手动触发推送以及查看近 30 天运行详情。详细架构见[自定义定时任务模块](./custom-tasks.md)。
- **执行计划**在任务行的齿轮按钮中。按分钟或小时选择间隔，或按日、周、月选择日期与时间。每周可选择多个执行日，每月选 29–31 日时跳过没有该日的月份。表单会显示按服务器时间计算的下次执行。关闭「自动执行」后，已开始的任务继续完成，手动触发仍可用。
- **执行记录**位于独立标签页（`/admin/#/tasks?tab=runs`），可按任务、状态和触发方式筛选（也会展示自定义任务以 `custom-task/<id>` 写入的终态审计行）。记录按开始时间倒序，默认每页 20 条，可切换为 10 或 50 条。点击「详情」可查看开始与结束时间、执行摘要和错误。切换标签保留当前筛选和页码。X 帖子页面的执行记录入口会直接打开该标签并筛选 X 帖子同步。
- **手动触发**位于任务行，确认后提交 `POST /api/admin/tasks/:taskKey/run`。拿到 `202` 后页面显示执行中，并在有任务执行或正在提交时每 5 秒轮询概览和执行记录，全部结束后自动停止。已有执行中时，`409` 显示「任务正在执行中，请等待本次结束」。

「自动调度」区分启用、停用和未就绪。「执行中」来自 MongoDB 的 `running` 记录。`nextRunAt` 取自正在运行的 Cron 计划，页面按服务器时区显示对应时刻与执行记录。

#### 调度配置如何生效

- MongoDB 的 `task_schedules` 按任务键保存开关、Cron、时区和版本。无记录时使用启动配置，`scheduleRevision` 为 `0`。热榜默认用进程时区，两类简报默认用各自的 `.env` 设置，X 帖子默认每分钟扫描一次。
- 服务端校验选择的频率、时间与版本，再生成 Cron。新计划按服务进程时区执行。旧计划保留原有 Cron 和时区，单独切换开关时沿用原计划。旧计划的时区不同或时间选择器无法表示时，可通过「重新选择执行时间」改用新计划；旧计划时区与服务器不同时，编辑器会用警示框同时展示两个时区下的下次执行时间，避免管理员误以为只是换了选择器。
- 本实例立即应用保存的计划，其他 `read` / `manage` 实例会在下一次 15 秒轮询时加载，服务重启后会读回保存值。`ADMIN_MODE=off` 只使用启动配置。第一次读取调度配置失败时暂缓自动调度，短暂断连时保留已加载的计划。单条计划不兼容只跳过该任务（保留它上一份已生效的计划），不会影响其他任务；创建 CronJob 失败会在下一轮轮询重试。
- 旧运维接口的 `start` / `stop` 只切换当前进程。`reconfigure` 按当前计划重建 Cron。后续从后台保存或重启加载会重新应用持久化计划。
- 简报日期继续使用 `BRIEF_TIMEZONE` 和 `NEWS_BRIEF_TIMEZONE`。X 帖子自动同步还需启用模块并配置 SocialData 密钥，每个账号的采集间隔仍由其监控配置决定。

#### 为什么可能「只有手动记录、没有自动记录」

执行记录**不做历史回填**：本功能上线前的 Cron 执行没有落库，无法补记。上线后是否会出现自动记录，取决于两件事：

1. **任务是否启用自动调度**。后台保存的开关优先于 `SCHEDULER_AUTO_START`、`BRIEF_ENABLED` 和 `NEWS_BRIEF_ENABLED` 的启动默认值。
2. **是否已经到达下一次执行时间**。在任务概览的「下次自动执行」列查看计划时间。

要验证自动执行记录，可在隔离实例把热榜抓取临时设为每 2 分钟，等一轮后打开「执行记录」并按自动执行筛选。

### 7.2 任务注册表

任务登记在 `src/task-runs/task.registry.ts` 的 `SCHEDULED_TASKS`。任务键会写进 `task_runs.taskKey`，**不要改名**（历史记录依赖它）；新增任务 = 注册表加一项 + `AdminTasksService.dispatch()` 加执行分支 + 对应调度器用 `TaskRunsService` 记录 Cron 执行。

| 任务键 | 展示名 | 做什么 | `staleAfterMinutes` |
| --- | --- | --- | --- |
| `hot-data-fetch` | 热榜抓取 | 刷新全部启用来源并写入历史库；「全部启用来源」与 `/api/scheduler/trigger` 的语义一致 | 15 |
| `daily-brief` | 每日简报 | 抓取配置的来源并调用 AI 生成当日简报；当天已有 `success` 时直接复用 | 30（与 `BRIEF_GENERATING_TIMEOUT_MINUTES` 默认值一致） |
| `news-brief` | 新闻简报 | 按启用的新闻板块逐板块生成；每个板块已有 `success` 时跳过 | 30（与 `NEWS_BRIEF_GENERATING_TIMEOUT_MINUTES` 默认值一致） |
| `x-posts-sync` | X 帖子同步 | 启用 X 模块且配置 SocialData 后，按 Cron 扫描到期账号，有账号到期时记录批次 | 5 |
| `workflow-dispatch` | 自定义简报调度 | 仅工作流启用（`WORKFLOWS_ENABLED=true` 且 `ADMIN_MODE` 为 `read` / `manage`）时注册；默认每分钟扫描到期栏目，两阶段预留并投递执行 | 5 |

**工作流审计行**：除上面的批次记录外，每个正式运行终态还会幂等补写一条 `taskKey = workflow/<栏目 ID>`、`_id = runId` 的审计记录，展示名优先取 `summary.workflowName`（栏目名）。审计行**只写终态**（`success` / `failed`，严禁 `running`），`summary` 含 `workflowId / workflowName / releaseId / contractMajor / runKind / outcome / asOf / validItemCount / coverage`，`attemptSeq` 记在记录上用于防止旧尝试覆盖新尝试；超过 30 天保留期的记录不再回填。这些行会出现在执行记录列表里，但列表的 `taskKey` 过滤只接受注册表中登记的任务键，不能按 `workflow/<id>` 过滤；要追溯单个栏目需打开记录详情或按时间范围查看。

Cron 在调度入口写入 `trigger: "cron"` 和 `actor: "scheduler"`。后台手动触发写入 `trigger: "manual"` 和 `actor: "admin"`。两者共用执行记录与并发锁。

### 7.3 状态、并发锁与超时回收

执行记录只有三个状态：`running`（正在执行，持有锁）、`success`（任务分支正常结束）、`failed`（抛异常、全部来源/板块失败，或进程中断后被回收）。

并发控制依赖 `task_runs` 上的唯一**部分索引**：`{ taskKey: 1 }` + `partialFilterExpression: { status: "running" }`。效果是**同一任务在全集群内同时最多一条 running 记录**，Cron 与手动触发抢同一把锁：

- Cron 抢不到锁：记一条 warn 后跳过本轮，不排队；
- 手动触发抢不到锁：返回 `409`（`code: "task_running"`）。

进程崩溃或容器被 kill 会留下卡在 `running` 的记录。打开任务页或下一次触发前，`TaskRunsService` 会把超过 `staleAfterMinutes` 的记录标为 `failed`，开始一次新运行时再抢占执行权。热榜阈值为 15 分钟，两类简报各为 30 分钟，X 帖子与 `workflow-dispatch` 为 5 分钟。

- 回收只在该任务被触发时发生，所以回收前的手动触发仍返回 `409`、Cron 继续跳过；
- 回收不补 `durationMs`，记录只有开始时间和回收时间；
- 收尾写入带 `status: "running"` 条件：迟到的回调不会把已回收的记录改回 `success`，只会记一条 warn；
- 执行记录写入失败（Mongo 不可用）时，Cron 会**跳过本轮**而不是在没有记录的情况下执行任务；手动触发返回 `503`。

### 7.4 执行记录、分页与筛选

- `GET /api/admin/tasks/runs` 服务端分页：`page` 默认 1，`limit` 默认 20、上限 100；`taskKey` 与 `status` 是可选过滤，取值白名单校验，未知值返回 `400`。
- 按 `startedAt` 倒序；`total` 是带过滤条件的总数，页面据此分页。
- 一条记录包含 `id`（`randomUUID()`，也是触发接口返回的 `runId`）、`taskKey`/`taskLabel`、`trigger`、`status`、`startedAt`、`finishedAt`、`durationMs`、`actor`、`summary`、`error`。
- `summary` 用 Mixed 原样保存，各任务字段不同：
  - `hot-data-fetch`：`{ sourceCount, succeeded, failed, failedSources: [{ source, error }] }`，失败来源最多列 10 个；
  - `daily-brief`：`{ briefDate, period, status, model }`，只写有值的字段；
  - `news-brief`：`{ briefDate, period, succeeded, failed, categories: [{ category, status, error? }] }`；
  - `x-posts-sync`：`{ accounts, success, continued, failed, deferred, skipped, received, inserted, stopReason? }`；
  - `workflow-dispatch`：`{ recoveredPending, reserved, enqueued, skippedDowntimeSlots, errors }`（一次扫描的批次摘要；`enqueued + recoveredPending = 0` 且 `errors > 0` 时整批记 `failed`）；
  - `workflow/<id>`（审计行）：`{ workflowId, workflowName, releaseId, contractMajor, runKind, outcome, asOf, validItemCount, coverage }`，失败时另有 `error`；`taskLabel` 取 `workflowName`。
- 记录只保留 30 天：`{ startedAt: 1 }` 上的 TTL 索引在开始 30 天后删除文档，后台看不到更早的历史。

### 7.5 手动触发语义

`POST /api/admin/tasks/:taskKey/run`：

- 必须 `manage` 模式、有效会话，并带 `Origin` 与 `X-CSRF-Token`；
- 成功返回 `202 Accepted` 和 `{ runId, taskKey, status: "running" }`，**只表示已抢占执行权，不表示执行成功**；
- 真正的执行在服务进程内异步进行，结果写进执行记录，前端轮询记录看结果；
- **不会 `force`**：每日简报当天已有 `success` 时按现有逻辑直接复用（不重复消耗 AI 额度）；新闻简报逐板块跳过已有 `success` 的板块；热榜抓取按「全部启用来源」刷新（不受来源 `interval` 限制，但仍遵守来源启用状态与 `IGNORE_SAVE_SOURCES` 等既有规则）；
- 未知任务键返回 `404`；已有执行中返回 `409`（`code: "task_running"`）；执行记录存储不可用返回 `503`；
- 没有取消/中断接口：手动触发后只能等它结束；进程中断留下的 running 由读任务页或下次触发时的 stale 回收处理。

排障提示：新闻简报的板块如果**全部**因为「已有成功记录」而跳过，本次执行记为 `success`（`summary.succeeded` 为 0，`summary.categories` 里是 `status: "skipped"`）；只有**每个板块都 failed** 时才会把执行记为 `failed` +「所有板块生成失败」。

### 7.6 集合与索引

`task_runs` 集合（`src/database/schemas/task-run.schema.ts`）：

| 字段 | 说明 |
| --- | --- |
| `_id` | `randomUUID()`，同时是触发接口返回的 `runId` |
| `taskKey` | 注册表中的任务键 |
| `trigger` | `cron` / `manual` |
| `status` | `running` / `success` / `failed` |
| `startedAt` / `finishedAt` / `durationMs` | 起止时间与耗时（被回收的记录没有 `durationMs`） |
| `actor` | `scheduler`（Cron）或 `admin`（手动触发） |
| `summary` | 各任务自己的结构化摘要（Mixed） |
| `error` | 失败原因 |

索引：

| 索引 | 用途 |
| --- | --- |
| `{ taskKey: 1, startedAt: -1 }` | 按任务看最近执行 |
| `{ startedAt: -1 }` | 全局按时间倒序分页 |
| `{ status: 1 }` | 按状态筛选 |
| `{ startedAt: 1 }`，`expireAfterSeconds: 30 天` | 只保留最近 30 天 |
| `{ taskKey: 1 }`，`unique`，`partialFilterExpression: { status: "running" }` | 同一任务同时只有一次执行（Cron 与手动共用） |

启动后可以核对索引（Mongoose 默认自动创建，生产库账号需要建索引权限）：

```bash
mongosh 'mongodb://127.0.0.1:27017/daily-hot-api' --eval 'db.task_runs.getIndexes()'
```

`task_schedules` 集合（`src/database/schemas/task-schedule.schema.ts`）：

| 字段 | 说明 |
| --- | --- |
| `_id` | 任务键（与注册表一致，不可改名） |
| `enabled` | 自动执行开关 |
| `cronExpression` | 服务端编译出的 Cron 表达式 |
| `timezone` | `null` 表示按调度进程时区执行；继承旧计划时保留原时区 |
| `notifications` | 可选通知策略 `{ onSuccess, onFailure, channels, includeManual }`；缺省兼容为 `{ onSuccess: false, onFailure: true, channels: [], includeManual: false }` |
| `revision` | 配置版本，从 1 开始递增；无文档时读版本 0 的启动值 |
| `createdAt` / `updatedAt` | Mongoose 时间戳 |

无额外索引，也没有 TTL（计划要长期保留）。按版本原子写入：首次 `upsert` 写版本 1，此后 `findOneAndUpdate({ _id, revision: baseRevision })`，`_id` 唯一冲突也按版本冲突处理（`409 revision_conflict`）。

### 7.7 关键文件与数据流

| 位置 | 作用 |
| --- | --- |
| `src/task-runs/task.registry.ts` | 任务注册表，包含任务键白名单、展示名、说明及 `staleAfterMinutes` |
| `src/task-runs/task-runs.service.ts` | 执行记录读写：抢占（先回收 stale 再写 running）、收尾、分页列表、最近记录 |
| `src/task-runs/task-runs.module.ts` | 依赖 `DatabaseModule`、`NotificationsModule` 与 `TaskSchedulesModule`，由调度器与 `AdminModule` 导入 |
| `src/database/schemas/task-run.schema.ts`、`src/database/repositories/task-run.repository.ts` | `task_runs` Schema、索引与查询（`insertRunning` / `finish` / `list` / `reclaimStale`） |
| `src/task-schedules/`、`src/database/repositories/task-schedule.repository.ts` | 校验和加载调度计划，按版本保存到 `task_schedules`，统一管理各任务 CronJob（默认四个 + 工作流启用后的 `workflow-dispatch`） |
| `src/admin/tasks/admin-tasks.controller.ts`、`admin-tasks.service.ts`、`src/admin/dto/task.dto.ts` | 任务中心 API，包含概览、调度配置、分页记录和手动触发 |
| `src/scheduler/scheduler.service.ts`、`src/daily-brief/daily-brief.scheduler.ts`、`src/news-brief/news-brief.scheduler.ts` | Cron 入口用 `TaskRunsService` 记录执行；抢不到锁就跳过本轮 |
| `apps/admin-web` 的定时任务页面 | 任务概览与执行记录标签页、服务端分页表格、手动触发与轮询 |

数据流：

```text
Cron tick（各调度器）
   │ TaskRunsService.startRun(taskKey, trigger='cron')   ← 先 reclaimStale，再 insert running
   ▼
task_runs（running） ──> 执行任务 ──> finishRun(success/failed, summary/error)
                                        │
浏览器 /admin/#/tasks ──> GET /api/admin/tasks（概览）   │
                       ──> GET /api/admin/tasks/runs ──┘
                       ──> POST /api/admin/tasks/:taskKey/run
                                │ 202 + runId，进程内异步 dispatch()
                                └─> 复用调度器 / 简报 Service 的既有入口
```

### 7.8 API 与 curl 验证

| 方法与路径 | 认证 | 结果 |
| --- | --- | --- |
| `GET /api/admin/tasks` | 会话 Cookie | `200` 与 `{ serverTimezone, tasks, notificationChannels? }`。任务含 `enabled`（实际可自动运行）、`scheduleEnabled`（配置开关）、`scheduleRevision`、`schedulePlan`、`cronExpression`、`timezone`、`nextRunAt`、`notifications` 和 `lastRun`；`notificationChannels` 返回 5 个渠道的配置就绪布尔值 |
| `GET /api/admin/tasks/runs?page=&limit=&taskKey=&status=&trigger=` | 会话 Cookie | `200`，`{ items, total, page, limit }`；`limit` 1–100，默认 20；`trigger` 为 `cron`/`manual` |
| `POST /api/admin/tasks/schedule/preview` | Cookie + Origin + CSRF | 请求 `{ plan }`，返回 `200` 与 `{ nextRunAt }`（ISO 时间）。预览不保存计划 |
| `PATCH /api/admin/tasks/:taskKey/schedule` | Cookie + Origin + CSRF | 请求 `{ baseRevision, enabled, plan?, notifications? }`。省略 `plan` 时仅保存开关或通知策略；省略 `notifications` 时沿用现有通知策略。成功返回 `200` 与 `{ revision, enabled, cronExpression, timezone, notifications }`，字段错误返回 `400`，版本冲突返回 `409 revision_conflict` 和 `currentRevision` |
| `POST /api/admin/tasks/:taskKey/run` | Cookie + Origin + CSRF | `202`，`{ runId, taskKey, status: "running" }`；`404` 未知任务；`409` 已有执行中（`task_running`）；`503` 存储不可用 |

`plan` 以 `frequency` 区分类型。`minutes` 需 `interval`，`hours` 需 `interval` 和 `minute`，`daily` 需 `time`，`weekly` 需 `daysOfWeek` 和 `time`，`monthly` 需 `dayOfMonth` 和 `time`。`time` 使用 `HH:mm`，星期范围是 `0`（周日）至 `6`（周六）。每个分钟间隔须整除一小时，每个小时间隔须整除一天。旧 Cron 无法准确表示时，概览返回 `schedulePlan: null`。

以下 curl 检查不会触发任务。登录与 `$COOKIE` / `$CSRF` / `$ORIGIN` / `$BASE` 见[第 10.2 节](#_10-2-登录并取-csrf)。

```bash
# 任务概览：实时启用状态 + 最近一次执行
curl -sS -b "$COOKIE" "$BASE/api/admin/tasks"

# 分页 + 过滤：只看每日简报的成功记录
curl -sS -b "$COOKIE" "$BASE/api/admin/tasks/runs?page=1&limit=10&taskKey=daily-brief&status=success"

# 只看自动执行（Cron）记录
curl -sS -b "$COOKIE" "$BASE/api/admin/tasks/runs?trigger=cron&limit=10"

# 400：查询参数不在白名单（不会触发任务）
curl -i -sS -b "$COOKIE" "$BASE/api/admin/tasks/runs?status=running-forever"

# 404：未知任务键（不会触发任务）
curl -i -sS -b "$COOKIE" -X POST \
  -H "Origin: $ORIGIN" -H "X-CSRF-Token: $CSRF" \
  "$BASE/api/admin/tasks/no-such-task/run"

# 404：未知任务调度配置的无写入检查
curl -i -sS -b "$COOKIE" -X PATCH \
  -H "Origin: $ORIGIN" -H "X-CSRF-Token: $CSRF" \
  -H 'Content-Type: application/json' \
  -d '{"baseRevision":0,"enabled":false,"plan":{"frequency":"daily","time":"12:00"}}' \
  "$BASE/api/admin/tasks/no-such-task/schedule"
```

观察 `409` 需要一个任务确实正在执行。推荐在**本地或隔离实例**上用 `hot-data-fetch` 练习（只抓热榜、不消耗 AI）：第一次触发返回 `202`，在它仍是 `running` 时立刻再触发一次得到 `409`；如果任务已经瞬间结束，则第二次也会 `202`，说明当时没有并发冲突。不要用 `daily-brief` / `news-brief` 连点验证，它们可能真的调用 AI：

```bash
# 第一次触发：202 + runId
curl -i -sS -b "$COOKIE" -X POST \
  -H "Origin: $ORIGIN" -H "X-CSRF-Token: $CSRF" \
  "$BASE/api/admin/tasks/hot-data-fetch/run"

# 立刻再触发一次：任务仍在 running 时返回 409 task_running
curl -i -sS -b "$COOKIE" -X POST \
  -H "Origin: $ORIGIN" -H "X-CSRF-Token: $CSRF" \
  "$BASE/api/admin/tasks/hot-data-fetch/run"

# 轮询本次执行结果（runId 来自触发响应，也可按 taskKey 看最近几条）
curl -sS -b "$COOKIE" "$BASE/api/admin/tasks/runs?taskKey=hot-data-fetch&limit=5"
```

在隔离实例中调整热榜抓取的执行计划，保存后核对 `scheduleRevision` 递增且 `nextRunAt` 与预览一致。停用后核对 `nextRunAt: null`，再重启实例确认已保存的设置。手动触发后可在执行记录中查看 `running` 到 `success` 或 `failed` 的变化。

## 8. 本地开发

前端是 `apps/admin-web` 里的私有 React + Vite 应用，构建时复制到服务端 `dist/admin-web/`。开发时两个进程分开跑：

```bash
corepack enable pnpm
pnpm install --frozen-lockfile
cp .env.example .env
```

在根目录 `.env` 里启用管理模式（本地允许回环 HTTP）：

```dotenv
ADMIN_MODE=manage
ADMIN_USERNAME=admin
ADMIN_PASSWORD=<至少 16 个字符的本地开发密码>
ADMIN_ORIGIN=http://127.0.0.1:5173
# 生成方式：openssl rand -base64 48 | tr '+/' '-_' | tr -d '='
ADMIN_SESSION_SECRET=<生成结果>
```

两个终端：

```bash
# 终端 1：NestJS，默认 6689
pnpm run dev

# 终端 2：Vite 开发服务器，127.0.0.1:5173，base=/admin/
pnpm run dev:admin
```

浏览器打开 `http://127.0.0.1:5173/admin/#/login`。Vite 配置（`apps/admin-web/vite.config.ts`）固定了 `host: 127.0.0.1`、`port: 5173`、`strictPort: true`，并把 `/api/admin` 代理到 `http://127.0.0.1:6689`，代理会保留浏览器发来的 `Origin`，因此：

- `ADMIN_ORIGIN` 必须与**地址栏**一致：`http://127.0.0.1:5173`。
- 不要混用 `localhost` 和 `127.0.0.1`（Origin 字符串逐字符比较，`http://localhost:5173` 与配置对不上会 403）。
- 调试生产构建形态时：`pnpm run build`（会构建前端并复制到 `dist/admin-web/`），然后 `ADMIN_ORIGIN=http://127.0.0.1:6689 pnpm run start:prod`，访问 `http://127.0.0.1:6689/admin/`。
- **端口与 Origin 必须配对**：`ADMIN_ORIGIN` 是逐字符比较的，写到哪个地址就要用哪个地址打开页面。Vite 代理目标默认 `http://127.0.0.1:6689`，Nest 换端口时用 `ADMIN_API_TARGET=http://127.0.0.1:<port> pnpm run dev:admin`；不启 Vite、直接访问 Nest 时把 `ADMIN_ORIGIN` 改成 Nest 的地址（如 `http://localhost:6688`）。改 `.env` 后必须重启服务。
- **`pnpm run dev` 与静态资源的坑**：`nest-cli.json` 开了 `deleteOutDir`，`pnpm run dev`（`nest start --watch`）启动时会清空整个 `dist/`，包括 `pnpm run build` 复制进去的 `dist/admin-web/`。因此服务端按优先级挂载多个候选目录：`dist/admin-web`（发布形态）→ `apps/admin-web/dist`（工作区构建产物，`nest` 不会清）→ 相对 cwd 的两个兜底。只要执行过一次 `pnpm run build` 或 `pnpm run build:admin`，`pnpm run dev` 下访问 `http://127.0.0.1:<PORT>/admin/` 仍然可用；两者都没有时会打警告但**不阻断启动**，构建前端后刷新即可，无需重启。`pnpm run dev:admin`（Vite 5173）有自己的 HMR，不受影响。

### 8.1 前端实现（apps/admin-web）

前端是 React 19 + **Ant Design 6** 的单页应用，运行依赖只有 `react`、`react-dom`、`antd`、`@ant-design/icons`。整体是正式后台形态：左侧固定 Sider 菜单（总览、配置（运行时配置 / 部署配置）、变更记录、定时任务、热点历史、X 帖子；`workflowsEnabled` 时追加简报工作流）+ 右侧 Header/Content。

- **布局与组件**：`src/routes.tsx` 用 antd `Layout`（Sider 宽 220、可折叠、窄屏自动收起；底部只有 GitHub 仓库入口（登录用户与退出在 Header 右上角的下拉菜单里））+ Header（折叠按钮、面包屑、用户下拉退出）+ Content（最大宽度 1200 居中）；页面使用 `Card` / `Table` / `Form` / `InputNumber` / `Switch` / `Select` / `Radio` / `Tag` / `Popconfirm` / `Alert` / `Skeleton` / `Result`。`src/main.tsx` 全局包 `ConfigProvider`（`zh_CN` 语言包 + 主题 token）与 antd `App`，站内反馈统一用 `App.useApp()` 的 `message` / `modal`（不使用静态方法）。
- **路由**：`src/router.tsx` 里自写的极简 hash 路由——用 `useSyncExternalStore` 订阅 `hashchange`，导出 `useRoute()` / `navigate()` / `Link`，**没有引入 react-router**。服务端只为 `/admin/` 提供静态入口、不做 history 回退，所以页面切换全部走 hash。URL 形态与设计稿一致：`/admin/#/login`、`/admin/#/dashboard`（登录后默认落地页）、`/admin/#/settings`、`/admin/#/deployment`、`/admin/#/history`、`/admin/#/tasks`、`/admin/#/hot-history`（支持 `?source=` 预填筛选）、`/admin/#/x-posts*`；工作流启用后另有 `/admin/#/workflows`、`/admin/#/workflows/new`、`/admin/#/workflows/:id`、`/admin/#/workflows/:id/runs/:runId`。
- **交互**：设置页按模块分标签页、每页独立保存（只提交本页字段，切换标签页保留其他页草稿，标签页徽标与页面顶部展示未保存数量，当前标签页写入 `?tab=` 查询串）、每页可单独「放弃本页修改」、页面级「重新加载」二次确认后丢弃全部草稿；「显式继承 / 自定义」切换（自定义值等于启动值也能区分）、有序列表的上下移动与搜索添加、密钥字段用密码输入框且只展示「已配置 / 未配置」、`409` 时自动刷新并保留草稿、行内并列展示服务器值与本地草稿、离开页面用 antd `Modal.confirm` 提示、登录页刷新恢复会话、历史页按版本倒序展示并可逐项恢复继承；部署配置页展示当前进程连接值、启动层文件覆盖、文件路径与 revision，支持 Mongo/Redis 试连、脱敏密码/连接串、保存前二次确认并提示「重启后生效」。定时任务页通过标签切换任务概览和执行记录，手动触发和轮询见[第 7 节](#_7-定时任务中心)。
- **契约**：通过 `apps/admin-web/tsconfig.json` 的路径别名 `@contracts` 引用 `src/admin/contracts.ts`，**只能 `import type`**；`contracts.ts` 不允许引入任何运行时依赖（否则服务端依赖会被打进浏览器包）。请求客户端在 `apps/admin-web/src/api/admin.ts`，统一处理同源 Cookie、内存中的 CSRF 令牌和错误映射。
- **产物与分包**：antd 等基础依赖打入主 chunk（约 1.17 MB，gzip ≈ 377 KB），工作流页面按路由懒加载拆成独立 chunk（含 `WorkflowsPage-*.js`、`WorkflowCanvas-*.js` 与 `@xyflow/react`），非工作流路由首屏体积不因此增长；`pnpm run test:package` 会断言这些 chunk 在 npm tarball 内。CSS 约 3.4 KB。
- 设计稿 `admin-console-design.md` 是实施前草案，其中「前端声明 react-router / 使用 React Router HashRouter」等描述与最终实现不同；前端实现以本节为准。

### 8.2 其他约定

- `pnpm run lint` 同时检查服务端、测试和前端；只查前端可以用 `pnpm --filter @ttkit/admin-web run lint`，只查服务端用 `pnpm exec eslint "src/**/*.ts"`。
- 管理 API 的类型契约、字段范围改动都在 `settings.registry.ts` 和 `contracts.ts`，前端不需要重复实现校验。

## 9. 部署要点

### 9.1 通用

- 生产建议先以默认 `off` 部署新包，确认 `/health` 正常后再在管理实例改用 `manage`。
- `ADMIN_SESSION_SECRET` 在同一部署的所有管理实例之间必须一致，否则某个实例签发的会话在另一个实例上无效。
- 会话、登录计数与覆盖集都在 MongoDB；`manage`/`read` 的实例必须能连上 Mongo，否则 `/ready` 及依赖快照的业务入口返回 503。
- 首次启用后核对 TTL 索引（Mongoose 默认自动创建，生产库账号需要有建索引权限）：

```bash
mongosh 'mongodb://127.0.0.1:27017/daily-hot-api' --eval \
  'db.admin_sessions.getIndexes(); db.admin_login_windows.getIndexes()'
```

- `ADMIN_ORIGIN` 填**浏览器地址栏**里的 Origin：经 TLS 网关访问 `https://ops.example.com/admin/` 时填 `https://ops.example.com`，不要填 `http://127.0.0.1:6689`。
- 应用没有内置的多管理员体系：一套部署只有一个账号，变更记录的操作主体固定为 `admin`。

### 9.2 Docker

镜像内应用以非 root 用户 `nestjs`（uid 1001）运行，工作目录是 `/app`。`manage` 模式启动时凭据加载器会读 `/app/.env`，而 `.dockerignore` 把 `.env` 排除在镜像之外，因此**必须在 Compose 里只读挂载宿主的 `.env`**：

```yaml
services:
  app:
    # ... 其余配置不变
    volumes:
      - ./.env:/app/.env:ro
```

注意：

- 挂载是只读的（`:ro`），应用不会也没必要写这个文件；宿主上的 `.env` 也继续供 Compose 做变量替换。
- 容器用户必须能读到宿主文件。若 `.env` 是 `600`：`chmod 644 .env`（或把文件所有者/组调整为容器可读）。验证：

```bash
docker compose exec app id
docker compose exec app node -e "require('node:fs').readFileSync('/app/.env')" && echo /app/.env 可读
```

- `ADMIN_MODE`、`ADMIN_ORIGIN`、`ADMIN_SESSION_SECRET` 可以写在挂载的 `.env` 里，也可以走 Compose `environment`；但 `ADMIN_USERNAME` / `ADMIN_PASSWORD` **只有挂载文件里的值有效**。
- 端口与入口：Compose 默认只把 `127.0.0.1:6689` 发布到宿主，后台应经同源的 TLS 网关访问（见 9.4），`ADMIN_ORIGIN` 用网关域名。
- 验收：

```bash
curl -i http://127.0.0.1:6689/ready
curl -i http://127.0.0.1:6689/api/admin/settings   # 未登录应为 401，而不是 404
```

直接启动镜像之外的场景（`docker run`）同理：把含凭据的 `.env` 挂载到 `/app/.env:ro`，并保证容器用户可读。

### 9.3 PM2

`manage` 模式需要的凭据文件由 CLI 的 `--config` 决定，因此推荐让 PM2 通过 CLI 启动服务，而不是直接跑 `dist/main.js`：

```js
// ecosystem.config.cjs（示意）
module.exports = {
  apps: [{
    name: 'daily-hot-api',
    script: 'bin/daily-hot-api.js',
    args: 'start --config /etc/daily-hot-api/prod.env',
    cwd: '/opt/daily-hot-api',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '1G',
    env: { NODE_ENV: 'production' },
  }],
};
```

- `--config` 同时决定**业务配置**和**管理员凭据来源**；前台进程直接启动、后台由 CLI 派生 `-d` 都一样。
- 如果坚持 `script: 'dist/main.js'`，要显式设置 `cwd` 指向含 `.env` 的目录：没有 CLI 上下文时凭据加载器回退到 `<cwd>/.env`，PM2 在开机自启/不同目录启动时 `cwd` 可能不是仓库目录。
- 改 `.env` 或凭据后 `pm2 restart daily-hot-api --update-env`；多管理实例要全部重启。
- `ADMIN_ORIGIN` 填对外地址（如 `https://ops.example.com`），端口仍由 `.env` 的 `PORT` 决定，PM2 不再覆盖端口。
- 需要多个实例时，各实例共享 Mongo、相同的启动基线和相同的 `ADMIN_SESSION_SECRET`；但调度器是进程内实现，仍按现有约定只在指定实例启用调度。管理后台保存成功只保证接收写入的实例立即生效，其他实例 15 秒内更新。

### 9.4 TLS 网关

后台只支持同源访问：页面在 `/admin/`，接口在 `/api/admin/`，Cookie 的 `Path=/api/admin`。网关需要把这两个前缀一起反代到同一个实例，并保持浏览器地址与 `ADMIN_ORIGIN` 完全一致。示例见[网关与端口](../operations/gateway.md#管理后台入口-仅-manage-模式)。

不要给 `/api/admin` 配 `Access-Control-Allow-Origin`：应用有意让管理接口只允许同源。同时继续用网关限制现有的生成、删除与调度写接口。

## 10. 验证步骤与 curl 示例

下面的示例以「实例监听 `127.0.0.1:6689`、`ADMIN_MODE=manage`、`ADMIN_ORIGIN=http://127.0.0.1:6689`」为例；本地前后端分离开发时把 `ORIGIN` 换成 `http://127.0.0.1:5173`。**不要**把真实密码或会话密钥写进脚本或提交记录。

```bash
BASE=http://127.0.0.1:6689
ORIGIN=http://127.0.0.1:6689
COOKIE=/tmp/dha-admin.cookies
```

### 10.1 未登录与模式闸门

```bash
# 未登录：401（不是 404，说明实例处于 manage 模式）
curl -i -sS "$BASE/api/admin/settings"

# off / read 模式：/admin 与 /api/admin 都是 404
curl -i -sS "$BASE/admin/"
curl -i -sS "$BASE/api/admin/settings"
```

### 10.2 登录并取 CSRF

```bash
curl -sS -c "$COOKIE" \
  -H "Content-Type: application/json" \
  -H "Origin: $ORIGIN" \
  -d '{"username":"admin","password":"<ADMIN_PASSWORD>"}' \
  "$BASE/api/admin/auth/login" | tee /tmp/dha-login.json

CSRF=$(node -e "process.stdout.write(JSON.parse(require('node:fs').readFileSync('/tmp/dha-login.json','utf8')).csrfToken)")
```

缺少或写错 `Origin` 会得到 `403`；带请求体但没用 JSON 会得到 `415`。

### 10.3 读配置

```bash
curl -sS -b "$COOKIE" "$BASE/api/admin/settings" \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const r=JSON.parse(s);console.log('revision',r.revision);for(const f of r.fields)console.log(f.key, f.source, JSON.stringify(f.effectiveValue))})"
```

记下 `revision`。下面的 `REV` 都指提交时的最新版本：

```bash
REV=$(curl -sS -b "$COOKIE" "$BASE/api/admin/settings" \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(String(JSON.parse(s).revision)))")
```

### 10.4 安全的 no-op 提交

空 `set` 且不 `reset` 时，整批计算出的覆盖集与当前一致，不会写库、不会递增版本，返回当前版本。适合先确认会话、Origin、CSRF 三层链路是通的：

```bash
curl -sS -b "$COOKIE" -X PATCH \
  -H "Origin: $ORIGIN" \
  -H "Content-Type: application/json" \
  -H "X-CSRF-Token: $CSRF" \
  -d "{\"baseRevision\":$REV,\"set\":{}}" \
  "$BASE/api/admin/settings" > /dev/null && echo "no-op PATCH ok（revision 仍为 $REV）"
```

### 10.5 修改一项并核对

```bash
curl -sS -b "$COOKIE" -X PATCH \
  -H "Origin: $ORIGIN" \
  -H "Content-Type: application/json" \
  -H "X-CSRF-Token: $CSRF" \
  -d "{\"baseRevision\":$REV,\"set\":{\"CACHE_TTL\":900}}" \
  "$BASE/api/admin/settings" | tee /tmp/dha-patched.json

node -e "const r=require('/tmp/dha-patched.json');const f=r.fields.find(x=>x.key==='CACHE_TTL');console.log('revision',r.revision,'source',f.source,'effective',f.effectiveValue)"
```

预期 `revision` 加 1、`source` 为 `override`、`effectiveValue` 为 `900`。之后再执行 10.4 的 no-op 提交，用新的 `REV` 可以确认「覆盖集没变就不递增」。

### 10.6 版本冲突（409）

在一次真实修改之后（版本不为 0），故意用旧版本号提交：

```bash
curl -i -sS -b "$COOKIE" -X PATCH \
  -H "Origin: $ORIGIN" \
  -H "Content-Type: application/json" \
  -H "X-CSRF-Token: $CSRF" \
  -d '{"baseRevision":0,"set":{}}' \
  "$BASE/api/admin/settings"
```

响应应为 `409`，body 里 `code: "revision_conflict"` 并带 `currentRevision`。

### 10.7 恢复继承

```bash
REV=$(curl -sS -b "$COOKIE" "$BASE/api/admin/settings" \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(String(JSON.parse(s).revision)))")

curl -sS -b "$COOKIE" -X PATCH \
  -H "Origin: $ORIGIN" \
  -H "Content-Type: application/json" \
  -H "X-CSRF-Token: $CSRF" \
  -d "{\"baseRevision\":$REV,\"reset\":[\"CACHE_TTL\"]}" \
  "$BASE/api/admin/settings" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const r=JSON.parse(s);const f=r.fields.find(x=>x.key==='CACHE_TTL');console.log('revision',r.revision,'source',f.source,'baseline',f.baselineValue)})"
```

预期 `revision` 再加 1（恢复继承仍递增）、`source` 回到 `baseline`、生效值等于启动配置。

### 10.8 变更记录与退出

```bash
curl -sS -b "$COOKIE" "$BASE/api/admin/settings/history?limit=20"

curl -i -sS -b "$COOKIE" -X POST \
  -H "Origin: $ORIGIN" -H "X-CSRF-Token: $CSRF" \
  "$BASE/api/admin/auth/logout"          # 204

curl -i -sS "$BASE/api/admin/settings"   # 不带 Cookie：401
```

### 10.9 重启与就绪

```bash
curl -i -sS "$BASE/ready"                # 200 {"status":"ready","checks":{...}}
# 重启服务后再读一次配置：覆盖项应仍在；凭据没变时 8 小时内的会话 Cookie 仍有效
curl -sS -b "$COOKIE" "$BASE/api/admin/settings" > /dev/null && echo "覆盖与会话仍在"
```

切回 `ADMIN_MODE=read` 并重启后，再执行 10.1 的 404 检查，同时确认业务接口仍按覆盖值运行；切回 `off` 并重启后，业务接口回到启动配置。

### 10.10 总览（Dashboard）

```bash
# 未登录：401（说明 manage 模式生效）；响应同时带 Cache-Control: no-store、无 Access-Control-* 头
curl -i -sS "$BASE/api/admin/dashboard"

# 登录后：200，核对整体状态与各区块
curl -sS -b "$COOKIE" "$BASE/api/admin/dashboard" \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const r=JSON.parse(s);console.log('overallStatus',r.overallStatus,'attention',r.attention.length);console.log('kpi',Object.keys(r.kpi).join(','));console.log('tasks',r.tasks.status,r.tasks.items.length);console.log('ingestion',r.ingestion.range,r.ingestion.buckets.length,r.ingestion.status);console.log('system',r.system.mongodb.connected,r.system.redis.mode,r.system.runtimeSettings.state);console.log('content',r.content.status,'daily',r.content.dailyBrief.status,'news',r.content.newsBrief.categories.length)})"

# 400：range 只支持 24h / 7d（需要登录；未登录会先得到 401）
curl -i -sS -b "$COOKIE" "$BASE/api/admin/dashboard/ingestion?range=30d"

# 采集遥测：24h 应是 24 个桶，7d 应是 7 个日桶
curl -sS -b "$COOKIE" "$BASE/api/admin/dashboard/ingestion?range=24h" \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const r=JSON.parse(s);console.log('buckets',r.buckets.length,'top',r.topSources.length,'stale',r.staleSources.length)})"
curl -sS -b "$COOKIE" "$BASE/api/admin/dashboard/ingestion?range=7d" \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const r=JSON.parse(s);console.log('range',r.range,'buckets',r.buckets.length)})"

# 强刷：refresh=1 绕过 15 秒读缓存，generatedAt 应更新
curl -sS -b "$COOKIE" "$BASE/api/admin/dashboard?refresh=1" \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const r=JSON.parse(s);console.log('generatedAt',r.generatedAt,'overallStatus',r.overallStatus)})"
```

检查点：`overallStatus` 为 `healthy` / `warning` / `blocking`；`attention` 有阻塞或提醒时按级别排序、健康时为空数组；`content` 子域成功时 `status: "ok"`，当日简报未生成只是 `content.dailyBrief.status: "missing"`，不算整页降级；关闭 `WORKFLOWS_ENABLED` / `X_POSTS_ENABLED` 时 `content.workflows` 与 `quotas.xPosts` 不出现。在 `ADMIN_MODE=off` 的实例上重复上述检查应为 `404`。

## 11. 回退方案

- **撤回单项改动**：在后台点「恢复继承」提交（走同一 PATCH 接口，参与并发检查和审计）；也可以用新版本提交旧值。
- **只关闭管理入口**：`ADMIN_MODE=read` 并重启。覆盖继续生效，`/admin` 与 `/api/admin` 返回 404，不再需要管理员凭据。
- **紧急恢复全部启动值**：`ADMIN_MODE=off` 并重启。完全跳过覆盖读取，Mongo 不可用时也能启动并服务（依赖 Mongo 的历史与简报功能仍会降级）；适合配置存储故障或程序回退时先恢复服务。
- **保留数据库记录**：切换 `read` / `off` 不会删除 `runtime_settings`，覆盖记录和变更历史都在。重新启动 `manage` 后仍是原来的版本与覆盖集。
- **程序版本回退**：如果旧版本不认识已存的 `schemaVersion`，先用 `off` 运行（不读配置文档、不覆盖原始数据），恢复到兼容版本后再启用 `read` / `manage`。
- 不要直接删 `runtime_settings` 文档来「重置」：那等于清空所有覆盖与变更记录，版本回到 0。需要清空时优先逐项恢复继承。

## 12. 已知限制（首版）

- **表单范围**：后台只序列化第 2 节列出的 17 个键。以下配置不能在线修改，仍需改 `.env` 并重启：
  - 除 `SOCIALDATA_API_KEY`（密钥）与 `OPENAI_API_BASE_URL`（地址）以外的供应商配置：`OPENAI_API_KEY`、`TAVILY_API_KEY`、`DEEPSEEK_SEARCH_API_KEY`、搜索服务地址及各自的超时、结果数等；
  - 部署参数：`PORT`、`HOST`、`ALLOWED_DOMAIN`、`ADMIN_*`；`MONGODB_URI` 与 `REDIS_*` 不在运行时配置里，改由启动层「部署配置」管理（重启生效，见 1.10）；
  - 调度：自动执行开关与执行计划由[定时任务中心](#_7-定时任务中心)保存到 `task_schedules`，不在运行时配置表里；`.env` 中的 `SCHEDULER_AUTO_START`、`SCHEDULER_CRON_EXPRESSION`、`BRIEF_ENABLED`、`BRIEF_CRON_EXPRESSION`、`BRIEF_TIMEZONE`、`NEWS_BRIEF_*` 等只提供版本 0 的启动默认值。没有「恢复启动默认值」入口，删除 `task_schedules` 中对应任务的文档即可（需运维操作数据库）；
  - 采集策略：`IGNORE_SAVE_SOURCES`、`NEWS_BRIEF_MANUAL_GENERATE_ENABLED`；
  - 来源自身的 `enabled`、`interval`、`lastFetchAt`：已有独立存储和接口，不进入后台表单。
- **单账号**：只有一套管理员账号密码，没有多用户/角色；变更记录 `actor` 固定为 `admin`。
- **审计粒度**：只记录键名和 set/reset，不记录设置值、请求体、Cookie 或密码。
- **登录限流按连接对端地址**：应用没有配置 Express `trust proxy`。经过反向代理时，对端地址是代理地址，10 次/15 分钟的窗口对所有客户端共享；多管理员同时登录或用错密码的客户端会一起被限流。必要时在网关层再做登录限流，并保持网关到实例的访问受限。
- **会话不可续期**：绝对 8 小时，没有滑动续期；也没有在界面上主动踢出其他会话的入口（换凭据/密钥并重启可全部失效）。
- **模式不可热切换**：`ADMIN_MODE` 只在启动时读取，切换必须重启。
- **多实例最终一致**：保存成功只代表接收写入的实例已生效，其他实例最多约 15 秒 + 查询耗时后更新；没有分布式推送。
- **调度计划由定时任务页管理**。通用「运行时配置」仍有 17 个可编辑键。旧运维接口可在单个进程上临时启停调度，访问控制由网关负责。
- **手动触发不可 force、不可取消**：`POST /api/admin/tasks/:taskKey/run` 没有 `force` 参数，简报已有成功记录时会复用/跳过板块；也没有取消或中断执行中任务的接口，只能等它结束，进程中断留下的 running 在打开任务页或下次触发时按 `staleAfterMinutes` 回收。
- **执行记录绑定业务执行**：Cron 与手动触发都要先写 `running` 记录；Mongo 不可用导致记录写不进去时，Cron 会跳过本轮（不会在没有记录的情况下执行任务），手动触发返回 `503`。
- **执行记录只保留 30 天**：TTL 索引按 `startedAt` 删除，后台分页看不到更早的历史；分页 `limit` 上限 100。
- **任务键不可改名**：`taskKey` 是历史记录的外键，改名会让旧记录失去对应任务；新增任务需要改注册表、`AdminTasksService.dispatch()`、`TaskSchedulesService.register()` 调用点和执行记录调用点（缺注册会让 `GET /api/admin/tasks` 500）。
- **新闻简报全板块跳过**：板块全部因「已有成功记录」而跳过时记为 `success`（看 `summary.categories` 的 `status: "skipped"`）；只有全部板块都 `failed` 才记为失败。
- **存储不可用时的读行为**：已有快照的实例 `GET /settings` 可能返回最后一次成功同步的版本（可能不是最新），保存和历史接口返回 503；首次读取成功前所有依赖快照的业务入口返回 503。
- **未配置数据库时的提示**：`ADMIN_MODE=read|manage` 且 `MONGODB_URI` 为空时，启动日志会明确提示「需要 MongoDB，仅需热榜 API 请设置 ADMIN_MODE=off」；配置了但连不上时，运行时配置服务在首次读取失败的错误日志里带同样的提示，前端 503 文案也会提到需要 MongoDB。
- **前端路由**：纯 hash 路由（`/admin/#/login`、`#/settings`、`#/deployment`、`#/history`、`#/tasks`），不提供 history 回退的深链接；入口 HTML 每次回源校验。
- **静态资源缺失**：`manage` 模式下如果 `dist/admin-web/` 不存在（例如只跑了 `build:server`），启动日志会报「管理后台静态资源缺失」，页面 404，但 `/api/admin` 仍可用。跑一次 `pnpm run build` 即可。
- **密码格式**：按原文校验，不做强度校验以外的规则；长度 16–128 字符，部署时自行使用足够随机的密码。

# Admin Console、配置与任务调度约定

覆盖 `src/admin/`、`src/runtime-settings/`、`src/deployment-settings/`、`src/task-runs/`、`src/task-schedules/`。详档：`docs/development/admin-console.md`、`docs/development/admin-console-design.md`、`docs/development/admin-dashboard-design.md`。

## 边界与模式

- `RuntimeSettingsModule`/`TaskSchedulesModule` 只依赖 `DatabaseModule`，`TaskRunsModule` 仅依赖 `DatabaseModule`/`TaskSchedulesModule`/`NotificationsModule`，**均严禁反向依赖业务模块**。
- `src/admin/contracts.ts` 仅含前后端纯类型，**禁引入运行时依赖**。
- `ADMIN_MODE`：`off`（默认，不读库、管理入口 `404`）、`read`（读覆盖不开后台）、`manage`（开 `/admin/` 与 `/api/admin/*`）；`read`/`manage` 依赖 MongoDB。

## 运行时配置（`src/runtime-settings/`）

- **快照唯一来源**：业务禁在构造函数缓存可编辑配置，统一读 `RuntimeSettingsService.get()`/`requireSnapshot()`（未就绪 `503`），Cron 在 `isReady() === false` 时跳过。读失败**不清空**快照；发布前的旧读取不可覆盖新快照。
- **白名单**：唯一事实来源 `src/runtime-settings/settings.registry.ts`（不重复枚举）。密钥**只写不读**（仅返 `secret`/`configured`/`baselineConfigured`）。`OPENAI_API_BASE_URL` 在线改须与启动地址同源（留空仅限同源 SDK 默认地址），调用前复核并禁重定向。搜索密钥（`TAVILY_*`/`DEEPSEEK_SEARCH_*`）、Mongo/Redis、Cron、`IGNORE_SAVE_SOURCES`、`NEWS_BRIEF_MANUAL_GENERATE_ENABLED`、来源开关/间隔不在白名单。
- **版本**：按「键是否存在」判定覆盖（`false`/`0`/`[]`/同启动值均算，`reset` 才删键），无变化不写库不升版本。缺失 = `0`；并发按 `{ schemaVersion, revision }` 原子写，冲突 `409 currentRevision`，不兼容主库 `503`。

## 部署配置（`src/deployment-settings/`）

- `MONGODB_URI`/`REDIS_*` 属启动层，**禁进运行时白名单**（自举问题）。仅存 `.env` 同目录 `deployment-settings.json`（`0600`、写前 `.bak`、串行原子替换，重启生效），由 `bootstrap()` 在创建 Nest 前写入 `process.env`；损坏或不兼容须启动 fail-fast。
- API 脱敏（Mongo 仅露协议/主机/库名；Redis 密码绑目标地址+端口，换目标须显式给密码或选无密码）；试连与恢复继承基于覆盖前启动值；写须会话 + Origin + CSRF；文件已在 `.gitignore`。

## 鉴权与 CORS

- 凭据仅从选定 `.env` 读取（失败只列字段名）。Cookie `dha_admin_session`（`HttpOnly`/`SameSite=Strict`/`Path=/api/admin`/HTTPS `Secure`），摘要存 Mongo，HMAC 绑定账号+密码+密钥，改密/换密钥旧会话即失效。
- 写请求（含登录/退出）须精确匹配 `ADMIN_ORIGIN`、有体必 JSON；登录后校验 `X-CSRF-Token`。登录限流 10 次/15m/IP。
- 公开 API 用 `ALLOWED_DOMAIN`，**`/api/admin` 严禁下发 CORS 头**；`/admin` 静态资源仅 `manage` 挂载。

## 任务锁与调度计划（`src/task-runs/` + `src/task-schedules/`）

- `task.registry.ts` 键不可改名。`task_runs` 上 `taskKey + status='running'` 唯一部分索引作集群锁：Cron 抢不到 warn 跳过，手动 `409 task_running`。读取/触发前按 `staleAfterMinutes` 回收 stale（热榜 15m、两简报 30m、X/工作流调度 5m）。`finishRun` 仅更新 `running` 记录；TTL 30d，无历史回填。
- `task_schedules` 独立于运行时白名单，版本 0 继承启动值，15s 同步。**单任务坏配置须隔离**（留上份生效计划，首载退回启动默认值），日志按原因去重。旧启停仅作用于当前进程。
- `POST /api/admin/tasks/:taskKey/run` 返 `202` 异步、**不 force**、无取消；`workflow-dispatch` 仅工作流 `manageEnabled` 时可见可触发。

## 总览 BFF 与验证提醒

- `/api/admin/dashboard` 与 `/dashboard/ingestion` 为只读 BFF（15s/30s 缓存、`refresh=1` 绕过、`Promise.allSettled` 降级、Redis ping 1.5s 超时）；关闭 `WORKFLOWS_ENABLED`/`X_POSTS_ENABLED` 时禁查对应集合。热点历史手动抓取复用 `hot-data-fetch/run`。
- 验 `409` 用 `hot-data-fetch` 连点（勿用简报）；`ADMIN_MODE=off` 时 `/admin/` 与 `/api/admin/*` 均应 `404`。

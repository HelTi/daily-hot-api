# 管理后台与运行时配置设计

**实施前设计稿 · 2026-11-29**。本页约定首版的配置范围、登录方式、接口和交付步骤。下文的管理页面、接口和 `ADMIN_*` 变量均为拟新增能力。

管理前端采用 **React + TypeScript + Vite**，在 pnpm workspace 中单独开发和构建，静态文件随现有 Nest 服务的 npm 包和 Docker 镜像交付。首阶段保留根目录作为服务端包，把前端放入 `apps/admin-web/`。管理员在 `/admin/` 登录，通过同源接口修改业务配置。MongoDB 只保存明确设置的覆盖项。每个实例把覆盖项与启动配置合并，管理员账号和密码由部署者在服务端 `.env` 配置。

以缓存为例，若 `.env` 中 `CACHE_TTL=1800`，首次打开后台会显示「继承启动配置 · 1800 秒」。保存 900 后，后续使用默认时长的新缓存写入采用 900 秒。选择「恢复继承」并保存后，后续写入重新采用 1800 秒。已有缓存按各自的到期时间过期。

## 1. 架构与代码组织

```text
浏览器 /admin/  ── 同源 Cookie ──> /api/admin
                                     ├─ AdminAuthService ──> 登录限流、会话
                                     └─ AdminSettingsController
                                              │ 校验、带版本提交
                                              ▼
启动配置 ───> RuntimeSettingsService <──> RuntimeSettingsRepository ──> MongoDB
                     │ 每个进程一份只读快照
                     ├─ 热榜控制器 / HTTP 客户端 / 缓存
                     └─ 每日简报 / 新闻简报各自的配置服务
```

| 位置 | 实施内容 |
| --- | --- |
| `src/config/validation.schema.ts` | 继续持有环境变量默认值与启动校验。增加管理模式、凭据、外部 Origin 和会话密钥的校验定义 |
| `src/runtime-settings/` | 新增 `runtime-settings.module.ts`、`settings.registry.ts`、`runtime-settings.service.ts`。负责可编辑字段、启动值转换、覆盖合并、版本控制和快照发布 |
| `src/database/schemas/`、`src/database/repositories/` | 增加配置、会话、登录计数的 Schema 和 Repository，在 `DatabaseModule` 注册并导出 Repository |
| `src/admin/auth/` | 凭据文件加载、登录与退出控制器、会话服务、默认鉴权 Guard、写请求来源校验 |
| `src/admin/settings/`、`src/admin/contracts.ts` | 配置及历史控制器、请求 DTO、纯 TypeScript 响应类型。前端可用 `import type` 引用契约 |
| `src/app.module.ts`、`src/main.ts`、`src/cli/commands/start.ts` | 组装模块，传递 CLI 选中的配置文件，注册静态资源和分路径 CORS 策略。在来源发现完成后初始化运行时配置 |
| `apps/admin-web/` | 私有 React 工作区包，自有 `package.json`、Vite 配置、tsconfig、开发与构建命令。其 `dist/` 在发布时复制到服务端包的 `dist/admin-web/` |

`RuntimeSettingsModule` 只依赖启动配置和 `DatabaseModule`。缓存、HTTP、热榜、两类简报及管理模块按需导入它。在应用层的 `onApplicationBootstrap` 中，把 `HotListsService.getAllSourcesWithMetadata()` 的结果传给配置服务，用于校验和展示来源。这样底层配置模块无需导入会间接依赖缓存的 `HotListsModule`。新闻板块的候选值沿用 `NEWS_CATEGORY_PROFILES`，全部板块的来源校验仍由现有 `NewsBriefScheduler.onModuleInit` 完成。

## 2. 哪些设置可以在线改

下表是首版完整的写入白名单。范围约束用于后台提交。已有部署按原 Zod 规则解析 `.env`，表单单独展示继承值，即使旧环境值超出新的表单范围，也可以恢复继承。

| 配置键 | 后台输入与校验 | 生效时机 |
| --- | --- | --- |
| `CACHE_TTL` | 整数，1–604800 秒 | 下一次使用默认 TTL 的缓存写入。来源或调用方显式传入的 TTL 优先 |
| `REQUEST_TIMEOUT` | 整数，1000–120000 毫秒 | 下一次使用默认超时的上游 HTTP 请求，覆盖 GET 和 POST |
| `RSS_MODE` | 布尔值 | 下一次热榜请求。现有显式请求 RSS 的行为继续适用 |
| `NOT_ALLOWED_REFRESH_SOURCE` | 已注册来源的无重复列表，可为空 | 下一次热榜请求判定是否允许 `noCache` |
| `BRIEF_SOURCES` | 有序、非空的已注册来源列表，禁止重复 | 下一次每日简报。单次生成显式指定的来源优先，抓取时仍检查 `SourceConfigRepository` 中的逐来源开关 |
| `BRIEF_TOP_ITEMS_PER_SOURCE` | 整数，1–20 条 | 下一次每日简报的候选抽取和历史查询 |
| `BRIEF_MAX_TOPICS` | 整数，1–12 个，复用提示词预算上限 | 下一次每日简报的搜索增强 |
| `NEWS_BRIEF_CATEGORIES` | 板块注册表中的有序非空列表，禁止重复 | 下一次板块列表、digest 和生成任务使用新选择。按日期或 latest 查询历史简报时，仍可指定任何已注册板块 |
| `NEWS_BRIEF_TOP_ITEMS_PER_SOURCE` | 整数，1–20 条 | 下一次新闻简报的候选抽取和历史查询 |
| `NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY` | 整数，3–10 条 | 下一次新闻简报，与板块自身的条数上限共同生效 |
| `AI_MODEL` | 去除首尾空白后 1–128 字符的模型标识 | 两类简报的下一次生成。模型由部署时选定的供应商提供 |
| `AI_MAX_RETRIES` | 整数，0–5 次，0 表示关闭 SDK 的 HTTP 重试 | 两类简报的下一次生成。财经简报的内容解析重试另有现行规则 |

> 实施后的扩展：X 帖子模块的四项配置（`X_POSTS_ENABLED`、`SOCIALDATA_API_KEY`、`SOCIALDATA_TIMEOUT_MS`、`X_POSTS_DAILY_REQUEST_LIMIT`）和共用模型接口地址 `OPENAI_API_BASE_URL` 后来也加入白名单，共 17 个键、五个分组。`SOCIALDATA_API_KEY` 是唯一可在线编辑的供应商密钥，按只写不读处理（响应只返回 `secret/configured/baselineConfigured`）；`OPENAI_API_BASE_URL` 是唯一可在线编辑的供应商地址（http/https、禁止内嵌凭据、允许留空）。当前行为以 [管理后台与运行时配置](./admin-console.md) 为准。

**部署层负责的配置**包括监听地址和端口、`MONGODB_URI`、`REDIS_*`、`ALLOWED_DOMAIN`、管理员凭据与供应商密钥。后台接口只序列化白名单字段。部署者用启动配置绑定 `OPENAI_API_KEY` 的发送目标。后台只能保存与启动模型地址同协议、主机和端口的覆盖，模型请求再次校验实际目标。

**后续扩展：部署配置页（启动层，重启生效）**。MongoDB 与 Redis 连接参数不能进运行时配置：运行时覆盖存在 MongoDB 里，改 Mongo 连接串无法自举；已建立的连接也不会随快照热切换。实施时新增独立「部署配置」页（`/admin/#/deployment`），把 `MONGODB_URI`、`REDIS_HOST`、`REDIS_PORT`、`REDIS_PASSWORD` 写入 `.env` 同目录的 `deployment-settings.json`（首次启动/重启时由 `bootstrap()` 在创建 Nest 应用前合入 `process.env`，优先于 `.env`）。保存只写文件并返回 `requiresRestart`，连接参数重启后生效；保存前可分别试连 Mongo/Redis；文件 `0600`、覆盖写前备份 `.bak`、Mongo 连接串与 Redis 密码在 API 中脱敏，损坏或非法时启动 fail fast。Docker/PM2 需挂载持久化该文件；写错 Mongo 地址会导致下次启动失败，改回 `.bak` 或删除文件回退 `.env`。

**调度和采集策略**继续按现有分工维护。三类调度器的启用、Cron 和时区属于部署设置，已有启停接口控制进程内状态。`IGNORE_SAVE_SOURCES` 同时被调度器和抓取任务在构造时缓存。`NEWS_BRIEF_MANUAL_GENERATE_ENABLED` 属于运维权限开关。来源各自的 `enabled`、`interval`、`lastFetchAt` 已有独立的存储和接口。以上字段均不进入首版表单。网关继续限制现有生成、删除和调度写接口，新增管理员会话只授权 `/api/admin`。 [网关与端口](/operations/gateway)

> 0.4.0 起调度计划改由「定时任务」页管理并持久化到 `task_schedules`（见 [7. 定时任务中心](/development/admin-console#_7-定时任务中心)）；本段「调度属于部署设置」的描述只适用于 0.4.0 之前。

## 3. 配置继承、存储与生效

### 3.1 逐字段继承

1. 通过现有 `ConfigService.getOrThrow()` 获取经 Zod 转换的启动值。对于业务配置，部署注入的进程变量优先于所选 `.env`，缺省值来自 `validation.schema.ts`。后台统一显示「启动配置」，避免把 Schema 默认值误标成来自某个文件。 [环境配置](/guide/configuration) · [CLI 配置文件选择](/guide/cli)
2. `settings.registry.ts` 为每个可编辑键定义类型、分组、单位、可选值来源、提交约束和生效说明。沿用现有业务规则，复用已有上下限。环境中的逗号列表在边界转换为数组，HTTP 和数据库统一使用类型化的 JSON 值。
3. 用键是否存在判断是否覆盖。显式设置为 `false`、`0`、允许的 `[]` 或与继承值相同，均算「后台设置」。`reset` 删除该键。禁止用 `null`、空输入或真假值推断删除意图。
4. 修改 `.env` 后重启才会更新启动值。已覆盖的键继续采用后台值，恢复继承时取**当前进程启动值**。后台保存只写 MongoDB，各进程从只读快照获取结果。

### 3.2 持久化与并发提交

沿用项目现有 MongoDB 6.0 单节点 Compose 部署。显式指定以下集合名，`_id` 使用字符串。

| 集合 | 字段及索引 |
| --- | --- |
| `runtime_settings` | 单文档 `_id="global"`，含 `schemaVersion: 1`、递增 `revision`、部分字段对象 `overrides`、`updatedAt`、最近 100 条 `changes`。每条记录含版本、时间、操作主体及设置或恢复的键名 |
| `admin_sessions` | `_id` 为随机会话标识的 SHA-256 摘要，保存凭据版本标签、创建时间、`expiresAt`。在 `expiresAt` 上建立 `expireAfterSeconds: 0` 单字段 TTL 索引 |
| `admin_login_windows` | `_id` 由来源地址摘要和固定时间窗组成，保存计数和 `expiresAt`，按同样规则建立 TTL 索引 |

配置文档缺失代表版本 0、覆盖集为空。读设置时不写文档。管理员提交一组变更时执行以下步骤。

1. 从主库读取当前文档，检查客户端的 `baseRevision`。对整批 `set` 和 `reset` 验证键、类型和选项。只接受注册表中的精确键名，拒绝未知键、重复恢复、两组重叠及非法值。以当前覆盖集计算新覆盖集和完整候选快照。任何一项错误都终止整批操作。
2. 首次修改写入版本 1，同时首写产生的重复主键错误映射为 `409`。更新前校验主库文档的完整覆盖集。此后用 `findOneAndUpdate({_id: "global", schemaVersion: 1, revision: baseRevision}, …)` 替换覆盖集、递增版本并追加最近 100 条记录。版本冲突返回 `409`，主库文档结构或覆盖值不兼容时返回 `503`。 [MongoDB 单文档原子写入](https://www.mongodb.com/docs/manual/core/write-operations-atomicity/)
3. 覆盖集确实没有变化则返回当前版本。恢复最后一个键仍保留文档和新版本，避免旧页面重新命中版本 0。记录中的操作主体使用单管理员角色标识，配置历史只保留键名和操作，不含凭据、Cookie 或请求体。
4. 数据库确认写入后，提交实例安装新快照，再向浏览器返回结果。安装只接受首次加载或较新版本，以免慢轮询覆盖刚保存的结果。若进程在两步之间退出，重启后从库加载已提交版本。若响应丢失，客户端重新读取版本和目标字段，再决定是否需要重试。

### 3.3 应用生命周期与故障策略

拟用一个 `ADMIN_MODE` 部署开关明确选择实例的行为。

| 值 | 业务配置 | 管理入口 |
| --- | --- | --- |
| `off`（默认） | 完全使用启动配置，跳过覆盖读取及轮询。适合现有部署、无 Mongo 的本地 CLI 和 Agent Skill | 页面、静态资源及管理 API 均返回 404 |
| `manage` | 读取并应用持久化覆盖 | 提供登录页和受保护 API，必须配置管理员凭据 |
| `read` | 读取同一套覆盖。适合无需管理员密码的业务副本 | 同 `off` |

启用读取的实例在热榜来源发现完成后读取 `global` 文档。先检查 Mongoose 连接状态，为配置查询关闭离线命令缓冲，并设置 5 秒读取时限。查询成功且文档不存在时发布版本 0。连接失败、文档结构不兼容或覆盖值校验失败时记录错误类别和版本，保留原始文档。首次成功前，依赖快照的请求返回 `503`，Cron 回调跳过本次执行。把检查放在调用入口、创建生成记录和触发上游请求之前。`/health` 继续履行 CLI 存活探测职责，发布验收另检查配置是否就绪。

进程保留最近一次验证通过的只读快照。健康时每 15 秒检查一次版本，变更后加载并验证整份覆盖。一次只执行一个刷新，连接恢复时主动刷新，关停时清理定时器。热榜请求直接读内存快照。暂时断连时，已初始化的业务继续用最后快照。后台验证会话或提交配置需要访问主库，存储不可用时返回 `503`。发现不兼容的配置文档时，设置接口也返回 `503`，防止旧版本程序覆盖新字段。日志记录最近成功同步时间、版本及失败类别。

多实例共享 Mongo，各节点对可编辑字段使用相同的启动基线。保存成功表示接收写入的实例已生效，其余健康实例通常在一个轮询周期加查询耗时内更新。现有定时任务按进程注册，多个业务副本部署时，使用原有启动开关只在指定实例启用调度。

### 3.4 业务代码接入点

| 现有入口 | 必要改动 |
| --- | --- |
| `src/cache/cache.service.ts` | 将构造时保存的 `DEFAULT_TTL` 改为 `set()` 缺省 TTL 时读取快照。Redis 使用秒，内存缓存继续转换为毫秒 |
| `src/http/http.service.ts`、`src/host-lists/hot-lists.controller.ts` | GET、POST 取有效默认超时，保留单次请求选项。热榜控制器在请求入口读取 RSS 和强刷限制，并在已有的上游异常处理之前检查快照就绪状态 |
| `src/daily-brief/daily-brief.config.ts`、`src/news-brief/news-brief.config.ts` | 两类简报继续通过各自的配置服务读取设置。为每次生成提供只读参数快照。只读配置接口返回原有公开字段，调度启用状态仍取调度器实况 |
| `DailyBriefService.generateBrief()`、`NewsBriefService.generate()` 及各自的 AI client | 在选择来源或板块、认领生成记录之前捕获快照。显式传给候选抽取、模型调用和结果落库，新闻简报把它放入已有 `GenerationRun`。同一次运行的各板块、重试、记录的模型名与实际请求一致 |
| 三个调度器及 `SchedulerService.triggerFetch()` | 只读模式和管理模式都在任务入口检查首次快照就绪。Cron 注册、手工启停及来源启用状态使用现有服务。复用已注册的 `ScheduleModule.forRoot()` |

## 4. 管理员登录和访问控制

### 4.1 启动契约

| 新变量 | 默认值 | 规则 |
| --- | --- | --- |
| `ADMIN_MODE` | `off` | 枚举 `off / read / manage`。CLI 选定配置文件后，前台和派生的后台进程都从该文件取此键，缺省即取 `off` |
| `ADMIN_USERNAME` | 无 | `manage` 时从选定的服务端 `.env` 读取，1–64 字符，大小写敏感 |
| `ADMIN_PASSWORD` | 无 | 同一文件中设置，16–128 字符，按原文校验。示例文件留空 |
| `ADMIN_ORIGIN` | 无 | `manage` 必填，填写浏览器访问后台的完整 Origin，如 `https://ops.example.com`。生产使用 HTTPS，本地开发允许回环 HTTP |
| `ADMIN_SESSION_SECRET` | 无 | `manage` 必填，使用至少 32 个随机字节的 Base64URL 编码。同一部署的管理实例共享，用于会话绑定和 CSRF 校验 |

拟加入 `.env.example` 的片段如下。部署者在实际 `.env` 中填好四个值后，将模式设为 `manage`。

```dotenv
ADMIN_MODE=off
ADMIN_USERNAME=
ADMIN_PASSWORD=
ADMIN_ORIGIN=
ADMIN_SESSION_SECRET=
```

账号和密码严格取自文件。CLI 已有的 `applyEnvFile()` 会保留同名进程变量，单靠 `ConfigService` 无法证明凭据来自哪个文件。实现时让前台和后台 CLI 把已解析的 `target.envFile` 传给 `bootstrap({ envFile })`，直接启动 Nest 时使用工作目录的 `.env`。管理模式在监听前用 `dotenv.parse` 从该文件提取两个凭据字段，通过同一份凭据 Schema 验证。缺文件、缺字段或值非法时启动失败，错误只列字段名。业务配置继续沿用现有加载顺序。

管理员在部署端更换文件中的账号或密码并重启所有管理实例。会话绑定标签使用会话密钥对带用途标识、可无歧义编码的账号及密码做 HMAC。每次验证会话都与当前标签比较，更换账号、密码或会话密钥后，旧会话在重启的实例上立即失效。轮换期间先从网关摘除仍使用旧凭据的节点。

### 4.2 登录、会话和写请求

1. 登录提交 JSON。应用按可信来源 IP 和 15 分钟时间窗在 Mongo 原子计数，每窗最多 10 次尝试，超额返回 `429` 和 `Retry-After`。默认使用对端地址，经过反代时仅信任部署明确配置且会覆盖转发头的代理。登录失败统一返回 `401`。
2. 启动时用随机盐和 Node 异步 `scrypt` 建立内存校验值。每次登录走同一密码校验流程，用 `timingSafeEqual` 比较等长结果。数据库只承担会话和限流存储。 [Node.js Crypto](https://nodejs.org/docs/latest-v24.x/api/crypto.html)
3. 登录成功签发新的 32 字节随机会话标识，Mongo 只存摘要。Cookie 使用 `dha_admin_session`、`HttpOnly`、`SameSite=Strict`、`Path=/api/admin`，省略 `Domain`，HTTPS 设置 `Secure`。绝对有效期 8 小时。Guard 每次检查数据库记录、凭据版本和 `expiresAt > now`。退出先删除记录，再按相同 Cookie 属性清除浏览器 Cookie。TTL 索引用于后台清理，过期判定由应用完成。 [OWASP 会话管理](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) · [MongoDB TTL 删除时机](https://www.mongodb.com/docs/manual/core/index-ttl/)
4. 在 `src/main.ts` 使用一个按路径分派的 CORS 策略，同时覆盖普通请求和 OPTIONS 预检。`/api/admin` 及其子路径仅同源使用，公开 API 仍读取 `ALLOWED_DOMAIN`。所有管理写请求（含登录、退出）的 Origin 必须与 `ADMIN_ORIGIN` 的协议、主机和端口完全匹配，缺失或为 `null` 时拒绝。带请求体时要求 JSON。登录后，写请求额外校验 `X-CSRF-Token`，该令牌由服务端用会话密钥及独立用途标识绑定当前随机会话，可从会话查询重新获取。 [OWASP CSRF 防护](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
5. 管理命名空间先检查部署模式，再默认执行会话 Guard，登录端点仅豁免「已有会话」这一项。管理 API 响应使用 `Cache-Control: no-store`。调整现有取 `originalUrl` 的访问日志，管理请求只记录方法、去掉查询串的路径和结果码。审计采用前述键名白名单。

## 5. API 契约

以下路径均以 `/api/admin` 为前缀。启用管理模式后，未登录只能访问登录动作和页面静态文件。

| 方法与路径 | 输入 | 成功结果 |
| --- | --- | --- |
| `POST /auth/login` | `{username, password}` | `200`，设置 Cookie，返回 `{username, expiresAt, csrfToken}` |
| `GET /auth/session` | 会话 Cookie | `200`，返回同一会话信息，供页面刷新恢复登录态 |
| `POST /auth/logout` | Cookie、Origin、CSRF | `204`，撤销会话 |
| `GET /settings` | Cookie | `200`，返回主库版本和字段列表，每行含有效值、启动值、来源、编辑约束与生效时机 |
| `PATCH /settings` | Cookie、Origin、CSRF、`{baseRevision, set, reset}` | `200`，返回同结构的已提交配置 |
| `GET /settings/history?limit=20` | Cookie，`limit` 为 1–100 | `200`，按版本倒序返回 `{items: [...]}`，每项含 `revision, at, actor, setKeys, resetKeys` |

下面是 `GET /settings` 响应中的一个字段。列表、多选项还包含按注册表生成的 `options`，每项为 `{value, label}`。

```json
{
  "revision": 7,
  "fields": [{
    "key": "CACHE_TTL", "group": "hot", "label": "默认缓存时长",
    "type": "integer", "unit": "秒", "min": 1, "max": 604800,
    "baselineValue": 1800, "effectiveValue": 900, "source": "override",
    "appliesOn": "下一次使用默认时长的缓存写入"
  }]
}
```

密钥类字段（目前只有 `SOCIALDATA_API_KEY`）在注册表里标 `secret: true`：响应只带 `configured` / `baselineConfigured`，`baselineValue` / `effectiveValue` 固定为空串，真实值不下发浏览器；前端用密码输入框编辑，展示「已配置 / 未配置」。

下面的提交把 RSS 默认值设为关闭，同时让缓存时长恢复继承。响应中的 `CACHE_TTL` 将标记为 `source: "baseline"`。省略的键保留原来的覆盖状态。

```json
{
  "baseRevision": 7,
  "set": { "RSS_MODE": false },
  "reset": ["CACHE_TTL"]
}
```

错误体使用 `{code, message, fieldErrors?, currentRevision?}`。DTO 与字段注册表明确拒绝未知属性，禁止把客户端对象直接拼接为 Mongo 更新表达式。

| HTTP | 客户端处理 |
| --- | --- |
| `400` 参数或字段校验失败 | 按 `fieldErrors` 定位错误，保留草稿 |
| `401` 凭据错误或会话失效 | 登录页显示统一提示，受保护页面清除登录态 |
| `403` Origin 或 CSRF 校验失败 | 停止写入，提示重新加载会话 |
| `404` 管理入口关闭或路径不存在 | 提示检查部署入口 |
| `409` 版本冲突 | 用 `currentRevision` 提示有其他修改，重新拉取并展示差异，保留用户改过的字段供核对 |
| `415` 请求体格式错误，`429` 登录限流 | 分别提示客户端格式错误或可再次尝试的时间 |
| `503` 管理存储或配置不可用 | 保留编辑草稿，恢复连接后重新读取，再提交 |

## 6. 管理前端

后台包含登录、配置和变更记录三张客户端页面，后两张要求有效会话。Nest 提供 API 与静态托管，React 负责页面与表单，Vite 负责本地开发和静态构建。前端包直接声明 `react`、`react-dom`、`react-router`，开发依赖包括 Vite、`@vitejs/plugin-react`、TypeScript 和 React 类型包。VitePress 继续负责文档站，两者各有构建入口。 [React 官方的 Vite 构建指南](https://react.dev/learn/build-a-react-app-from-scratch#vite)

用 Context 和 `useSession` 管理会话，用 `useReducer` 维护设置页的原始版本、草稿与冲突状态。三页共用一个同源 `fetch` 客户端。前端 tsconfig 给服务端的纯类型文件 `src/admin/contracts.ts` 配一个类型别名，业务组件只通过 `import type` 引用。这样只需维护一份 API 契约，服务端 npm 包也无需依赖前端工作区包。

```text
apps/admin-web/
  package.json                @ttkit/admin-web，private 为 true
  index.html
  vite.config.ts
  tsconfig.json
  src/
    main.tsx                  挂载 React、会话 Provider 和 HashRouter
    routes.tsx                登录、设置、变更记录
    api/admin.ts              类型化请求、凭据、CSRF 和错误映射
    hooks/useSession.ts
    hooks/useSettingsDraft.ts
    pages/LoginPage.tsx
    pages/settings/SettingsPage.tsx
    pages/settings/SettingsGroupPanel.tsx
    pages/HistoryPage.tsx
    components/SettingField.tsx
```

- **路由**通过 React Router 的 `HashRouter` 提供 `/admin/#/login`、`/admin/#/settings`、`/admin/#/history`；后续扩展增加 `/admin/#/deployment`（部署配置）。Vite 的 `base` 设为 `/admin/`。刷新时服务端只需提供 `/admin/` 的入口 HTML，缺失资源和未知 API 正常返回 404。 [React Router 的 HashRouter](https://reactrouter.com/api/declarative-routers/HashRouter) · [Vite 的 base 选项](https://vite.dev/config/shared-options.html#base)
- **登录页**调用 `GET /auth/session` 恢复状态，成功后进入设置页。请求客户端统一从 `/api/admin/` 组装同源地址并使用 `credentials: 'same-origin'`。Cookie 由浏览器管理，CSRF 令牌只留在内存中。密码输入提交后清空。
- **设置页**按热榜、每日简报、新闻简报、共用模型和 X 帖子分成五个标签页，标签页顺序取自注册表的 `SETTING_GROUPS`，每个标签页展示分组说明。每行展示当前值、来源、启动值和生效时机。用户显式选择「自定义」或「继承」，即便自定义值正好等于启动值也能区分。多选控件支持查找来源，要求排序的字段可上下移动。密钥字段（`secret: true`）用密码输入框编辑，仅展示「已配置 / 未配置」，不回显原文。当前标签页写入 `?tab=` 查询串，刷新后保持。
- **保存交互**维护服务器快照、基础版本和本地修改，并按标签页分别保存：保存只提交当前页的 `set/reset`，成功后只清理本页草稿，其他标签页未保存的草稿保留；标签页徽标与页面顶部展示未保存数量，每页可单独放弃，页面级「重新加载」二次确认后丢弃全部草稿。出现 `409` 时自动刷新服务器值、保留草稿并并列显示当前服务器值与自己的编辑，用户核对后再提交。离开页面时提醒未保存修改。
- **历史页**按时间、版本和字段展示「设置」或「恢复继承」。恢复某项经由同一设置接口提交，可参与并发检查和审计。

## 7. pnpm workspace 迁移评估

本次 workspace 迁移采用下表的首期方案。仓库已提供 React 开发入口、集成构建和实际安装包回归。登录、配置读写及 Nest 的管理端路由属于后续功能阶段。开发命令见[本地开发](/development/local-development)。

### 7.1 目录选择与工作量

| 方案 | 可以独立管理什么 | 估算 |
| --- | --- | --- |
| 在设计阶段选用 React | 管理界面的组件、路由及状态。仓库尚无需要移植的后台页面 | 既有页面迁移为 0 |
| **推荐首期**。根包保留服务端，新增私有 `apps/admin-web` | 前后端各自声明依赖、开发、构建和测试。npm 从原目录打包，Skill 从原目录分发 | **2–3 人日**，中等改动，主要在构建和发布验证 |
| 一次把服务端也搬至 `apps/server` | 私有根包只做编排，两个应用采用对称目录，`apps/server` 成为唯一 npm 发布包 | **总计 4–6 人日**，中等偏大，包含上一行的基础工作 |

估算按一名熟悉项目的工程师、现有 CI 可用计算，包含最小前端入口和发布回归，不含登录、配置持久化、业务页面开发或 npm 审批等待。推荐方案大致分配为半天到一天迁锁和梳理依赖、半天到一天调整构建及部署、约一天验证安装包与 Skill。当前 `src/` 有 196 个受版本控制的文件，完整搬迁可整目录进行，新增工时主要来自仓库路径、资产和发布目录的联调。

建议先以独立 PR 建立 workspace 和发布回归。后续功能 PR 使用该结构实现后台。等到服务端需要独立目录级 CI、独立团队维护，或出现第二个服务端应用时，再迁至 `apps/server`。只需要分别安装依赖、启动和测试前后端时，首期结构就能满足需求。

```text
package.json                 @ttkit/daily-hot-api，根工作区成员、唯一 npm 发布包
pnpm-workspace.yaml          packages 只列 apps/admin-web，根包自动加入
pnpm-lock.yaml               两个工作区成员共用的锁文件
src/  bin/  views/           Nest 服务、CLI 与模板
apps/admin-web/              @ttkit/admin-web，私有 React 应用
skills/daily-hot-api/        通过 GitHub 仓库安装的 Agent Skill
test/skill/  evals/          Skill 测试与触发评测
```

pnpm 自动将根包纳入 workspace，因而可以同时保留根包的对外身份和子包各自的开发命令。 [pnpm 工作区目录规则](https://pnpm.io/settings#packages)

### 7.2 仓库中实际要改的地方

| 部位 | 首期改动 | 全量迁至 `apps/server` 的额外改动 |
| --- | --- | --- |
| 依赖与锁文件 | 固定根 `packageManager` 的 pnpm 精确版本。先声明 workspace，再从现有 npm 11 的 `package-lock.json` 执行 `pnpm import`，比对解析差异并做干净安装。移除 `.gitignore` 对 `pnpm-lock.yaml` 的忽略，补充子包构建目录的忽略规则。所有使用旧锁的流程切换后删除旧锁，同步更新 `AGENTS.md` 和源码部署文档 | 根包设 `private: true`。版本号、`bin/main/files/publishConfig`、运行依赖和服务端脚本随公开包移入子目录 |
| 直接依赖 | 迁移前三个调度器直接导入 `cron`，HTTP 层直接导入 `axios`，根包都未显式声明。补入服务端运行依赖，初次迁移对齐旧锁中的实际版本，尤其要与 `@nestjs/schedule` 使用的 CronJob 类型兼容。两处 Express 请求/响应仅用作类型，可以用 `import type` 和已声明的 `@types/express` | Nest、Jest、e2e、路径别名及 ESLint 的根目录随包调整 |
| 构建与 CI | 更新 `ci.yml`、`docs.yml`、`publish.yml` 的安装步骤，使用固定 pnpm 和 `pnpm install --frozen-lockfile`。调整 CI 缓存键、文档工作流监听的锁文件、前后端 TypeScript 和 lint 范围。Vite 在前端包内构建 | 发布工作目录和包版本检查指向 `apps/server`。将 README、LICENSE、`.env.example` 和 `views/` 纳入子包交付 |
| Docker 与 PM2 | `Dockerfile` 两处 `npm ci` 和 `deploy-pm2.sh` 都依赖旧锁。构建层先复制工作区文件、锁及两个 manifest，再安装和编译。生产层从同一锁安装服务端生产依赖，随镜像复制完整本地虚拟存储和符号链接目标。分别验证 Alpine 的 amd64、arm64 镜像 | 更新 Docker 复制来源、PM2 的 `cwd/script`、凭据文件挂载及探活路径。包内仍以 `dist/main.js` 启动 |
| CLI 与 Skill | 复用现有源码检查。给 CLI 生命周期测试增加可传入安装后 bin 和工作目录的入口，覆盖实际安装包 | `test/cli/lifecycle-smoke.mjs` 通过仓库根找 `bin/`。`skill-ci.yml` 写死了 `src/host-lists/sources`。调整这两个检查的服务端路径，核对 `getPackageRoot()`、`resolveViewsDir()` 从实际安装目录解析 |

锁导入可能重新解析部分传递依赖，需在空安装目录验证构建、原生依赖的安装脚本和全部测试。把依赖升级放到单独的改动中，首次比对更容易定位差异。 [pnpm 锁文件导入](https://pnpm.io/cli/import) · [pnpm 冻结安装](https://pnpm.io/cli/install)

### 7.3 npm 与 Skill 的发布约定

| 交付物 | 用户入口 | 源码仓库的发布动作 |
| --- | --- | --- |
| npm CLI | `npm i -g @ttkit/daily-hot-api`、`npx @ttkit/daily-hot-api@<版本>`、命令 `daily-hot-api` | 唯一公开包保留同名、同 bin、`main: dist/main.js` 和 `files` 白名单。React 构建文件放入 `dist/admin-web/`。公开包运行依赖只引用可从 registry 安装的包，安装和启动都无需消费者安装 pnpm |
| Agent Skill | `npx skills add HelTi/daily-hot-api --skill daily-hot-api` | 安装器在 GitHub 仓库的 `skills/daily-hot-api/SKILL.md` 发现 Skill，脚本只依赖 Node 内置模块。`skill-vX.Y.Z` 独立发版。继续优先用兼容的本地 CLI，否则在临时工作目录用 npx 获取 `CLI_PIN` 指定的版本 |

保留 `.github/workflows/publish.yml`、`HelTi/daily-hot-api` 的仓库身份、`id-token: write` 和现有触发条件（发布以 `v` 开头的 GitHub Release，或手动运行）。工作流先显式构建、测试，再从唯一发布目录运行 `npm pack --json --pack-destination <临时目录>`。验收后在该工作流内对**同一个压缩包**执行 `npm publish <tgz绝对路径> --access public`，继续使用 npm Trusted Publishing。当前 `prepublishOnly` 可保留给从目录手工发布的维护者，发布既有压缩包依赖前述显式构建步骤。 [npm 压缩包发布](https://docs.npmjs.com/cli/v11/commands/npm-publish/) · [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)

发布清单检查 npm 包内的 `package.json`，确保运行依赖和入口都能在仓库外解析。前端设为 `private: true`，构建阶段通过 pnpm 过滤命令调用它，公开包的依赖清单中不引用前端包或私有 `workspace:*`。迁移当时仓库 Skill 最低 CLI 版本为 `0.1.5`，工具链迁移本身无需调高；管理后台随 `0.2.0` 发布；X 帖子随 `0.3.0` 发布；当前 `CLI_PIN` 已到 `0.7.0`。以后确需提升最低版本时，先用 `npm view @ttkit/daily-hot-api version --registry=https://registry.npmjs.org/` 确认新版本已可安装，再同步 `CLI_PIN` 和 Skill 元数据。 [CLI 发布与固定版本](/guide/cli) · [Skill 版本管理](/development/agent-skill)

### 7.4 发布回归与回退

1. **比较实包。** 对迁移前和候选提交各执行完整构建及 `npm pack`。比对包名、bin、main、模板、示例配置和文件清单。允许新增管理端静态资源。检查真实 `.env`、前端源码、Skill、测试和本地依赖目录均未混入包。
2. **模拟 npm 用户。** 在仅配有 Node 24 和 npm 的干净环境，用 npm 将候选 `.tgz` 全局安装到临时 prefix。从另一个工作目录运行 `daily-hot-api --help` 和启动、状态、重启、停止生命周期。使用临时状态目录、端口和配置文件，验证 `/` 和 `/health`。迁移 PR 检查静态文件已进入包，后台功能 PR 再验证管理模式下的 `/admin/` 和一个哈希资源可通过 HTTP 访问。
3. **模拟 Skill 用户。** 沿用 Skill CI 的 Node 22.20 和 24 矩阵，运行 `node --test test/skill/*.test.mjs`、触发集 `--dry-run`、`agentskills validate skills/daily-hot-api`、`npx -y skills@1.7.4 add . --list`。另在 Node 24 将 `DAILY_HOT_API_CLI` 指向上一步安装的候选 bin，走一遍隔离实例的 `ensure → sources → stop`。现有 Skill 会继承父进程环境，并用 `--config` 传入自己的最小配置。功能 PR 增加一个父进程设有 `ADMIN_MODE=manage` 的用例，确认新 CLI 按第 4.1 节从该文件取缺省值 `off`，旧 Skill 也能启动。另保留固定版本 npx 回退的测试。
4. **按阶段放行。** 迁移 PR 先跑上述回归和容器、文档构建，再合入后台功能 PR。若迁移失败，回退该 PR 即恢复原 npm 锁和安装流程。已发布版本如需修复则发布新的补丁版本，Skill 可继续使用已验证的固定版本。

首期迁移在 Node 24 上将实际构建的 npm 包与迁移前的 `0.1.5` 基线对照。原有 492 个路径全部保留，新包的 494 个路径中只增加了 `dist/admin-web/index.html` 和一个带哈希的 JS 文件。用 npm 在独立临时目录安装候选包后，CLI 生命周期、首页、健康检查和 Skill 的 `ensure → sources → stop` 均通过。可用 `pnpm run build`、`pnpm run test:package` 复验。

## 8. 构建、部署与回退

1. **开发**在仓库根用 `pnpm run dev` 启动 Nest，用 `pnpm --filter @ttkit/admin-web run dev` 单独启动 Vite。将 `/api/admin` 代理到 Nest，保留浏览器的 Origin。固定开发端口，例如 `http://127.0.0.1:5173`，本地 `ADMIN_ORIGIN` 与之匹配。前端的环境文件目录限定为 `apps/admin-web/`。
2. **编译**根 `build` 依次运行 `build:server`（原 `nest build`）、`pnpm --filter @ttkit/admin-web run build` 和跨平台 Node 复制步骤。子包的 `build` 运行 `tsc --noEmit && vite build`，先产出自己的 `dist/`。复制步骤把该目录完整放入服务端 `dist/admin-web/`，须在 Nest 清理 `dist/` 后执行。在根 `tsconfig.json` 和 `tsconfig.build.json` 都排除 `apps/admin-web/`，并为前端 `.tsx` 设置单独的 lint 范围。
3. **交付**Nest 用包根目录定位 `dist/admin-web/`，`/admin` 重定向到 `/admin/`，仅该前缀提供后台静态文件。入口 HTML 要求重新验证，带内容哈希的资源可长期缓存。npm 的 `files` 白名单覆盖整个 `dist/`，两个应用的依赖清单分别维护，已安装的 CLI 可直接提供页面和 API。
4. **部署**在服务端 `.env` 配置模式、账号、密码、Origin 和会话密钥。Compose 默认使用宿主 `.env` 做变量替换，容器内的凭据加载器需要文件本身，给应用服务增加只读挂载 `./.env:/app/.env:ro`，并使容器的非 root 用户可读。PM2 明确指定工作目录，CLI 用已有的 `--config` 选择文件。TLS 网关同源代理 `/admin/` 和 `/api/admin/`，保留既有运维路由的限制。部署值由运维注入，安装包和镜像只携带示例文件或静态产物。
5. **升级与回退**先以默认 `off` 部署新包，再在管理实例启用 `manage`。创建并核对会话和限流集合的 TTL 索引。要撤回单项改动，使用「恢复继承」或以新版本提交旧值。仅撤下管理入口可切换 `read` 并重启。紧急恢复全部启动值可切换 `off` 并重启。两种操作都保留数据库中的覆盖记录。若回退程序不能识别已存 `schemaVersion`，先用 `off` 运行，恢复兼容版本后再启用读取。

## 9. 后台功能实施顺序与验收

| 交付顺序 | 产出 | 验收标准 |
| --- | --- | --- |
| 1. 配置内核 | 注册表、启动基线、Mongo Repository、快照、模式开关 | 空库继承，`false/0/[]` 可覆盖，与基线相同的显式值可固定，恢复最后一项后版本仍递增。MongoDB 6.0 上并发首写和更新均只成功一次 |
| 2. 消费端 | 缓存和 HTTP、热榜、两类简报的配置接入 | 修改 TTL 后只影响新写入，显式 TTL 和 timeout 优先。模拟生成中途保存，当前任务及数据库记录使用旧模型和条数，下一任务使用新值。使用模拟上游即可验证 |
| 3. 管理 API | 文件凭据、限流、会话、CSRF、配置读写及历史 | 无 Cookie 的直连请求返回 401。错误来源与错误 CSRF 返回 403。过期、退出、轮换密码后的会话失效。未列入白名单的键返回 400，整批无写入。配置响应、日志和产物通过测试凭据泄漏检查 |
| 4. 页面和打包 | 三个页面、Vite 开发代理、构建脚本、Nest 静态入口 | 浏览器从登录到设置、刷新、恢复继承、退出可走通。两个标签页同时编辑得到可处理的 409。覆盖设置重启后仍生效，CLI 从包外目录启动和 Docker 非 root 运行均能打开页面 |

**贯穿验收的场景**

- 用临时 `.env` 设 `CACHE_TTL=1800`。在后台保存 900、重启、将文件值改为 1200 并再次重启。此时应同时看到「当前 900、继承 1200」。恢复继承后，用新的缓存键验证 TTL 约为 1200 秒。
- 把两个测试进程指向同一临时 Mongo 库，一个为 `manage`，一个为 `read`。验证保存、轮询、写冲突、断线前最后一次有效快照及数据库恢复。另测冷启动无法读库时没有任务在未知配置下开始，`off` 下无 Mongo 的原有 CLI/Skill 场景照常启动。
- 分别测试缺少凭据文件、文件缺密码、进程中存在与文件不同的同名变量。只允许文件中的身份登录。验证管理 API 的跨域策略与现有公开读取接口各自生效，关闭模式下静态资源也返回 404。
- workspace 迁移后，在功能 PR 中运行 `pnpm run build`、前后端 ESLint、Jest、e2e、`pnpm run test:cli`、`pnpm run test:skill`、`pnpm run pack:check` 和 `pnpm run docs:build`。补充 MongoDB 6.0 集成用例、前端类型检查与浏览器流程测试。实际交付的 npm 压缩包和 Skill 按第 7.4 节验收。

实施时同步更新 `.env.example`、环境变量参考、CLI、网关及部署指南，并增加面向管理员的操作说明。 [环境变量参考](/reference/environment-variables) · [Docker 部署](/operations/docker) · [PM2 部署](/operations/pm2)

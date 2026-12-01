# X 名人帖子模块设计

**首版设计与实现 · 2026-11-30**

用户可以输入 X 用户名，按时间查看账号最近的公开帖子。管理员可以试查任意公开账号，将其加入监控，并设置同步频率和公开状态。已启用的账号默认每 30 分钟从 SocialData 增量同步，帖子落入 MongoDB。访客的查询读取本地数据，页面会显示最近一次同步时间。

## 1. 账号查询与管理

| 入口                                     | 用户操作                                                                   | 页面反馈                                                                                   |
| ---------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 访客页 `/x-posts`                        | 从公开监控名单选账号，或输入用户名。支持 `OpenAI`、`@OpenAI` 和 X 主页链接 | 显示最近帖子、发帖时间、同步状态和原帖链接。未纳入公开名单的账号显示「此账号尚未公开监控」 |
| 帖子浏览 `/admin/#/x-posts`              | 阅读跨账号的存档时间线，按正文、帖子类型和媒体筛选，搜索账号存档           | 最新优先，支持加载更早帖子。点击作者进入详情                                               |
| 账号详情 `/admin/#/x-posts/accounts/:id` | 查单账号存档、展开长帖、预览媒体、跳转或复制原帖链接                       | 展示归档数量、同步状态、最近成功和计划下次同步。返回保留来源列表的筛选和页码               |
| 监控配置 `/admin/#/x-posts/config`       | 试查和添加账号，按名字、同步状态和可见性筛选名单，编辑、手动同步和删除监控账号 | 添加前预览资料和最近帖子。配置页显示今日用量，立即同步结束后展示新增数、续页状态或失败原因 |
| 定时任务中心                             | 运行一批到期账号，查看执行记录                                             | 展示收到的帖子数、新增数、失败账号数及停止原因。单账号手动同步也使用同一执行记录           |

新增账号默认**启用同步且公开**，可在保存前调整。抓取间隔可设为 15–1440 分钟，默认 30 分钟。修改间隔会按上次成功时间重算下次常规同步时间，已到期的账号进入下一次扫描。暂停保留帖子和进度，公开开关决定访客能否继续查看。「暂停同步并取消公开」会同时关闭两个设置，管理员可以重新启用。恢复同步会把下次抓取时间设为当前时间，从原进度继续。

在监控配置的「更多操作」中选择「删除监控账号」并确认后，账号停止同步，同时从监控名单和访客页移除。管理员可以在「帖子浏览 → 账号存档」中搜索该账号并查看已有帖子。账号详情显示「已移出监控」和移出时间。需要恢复监控时，从「添加账号」重新试查并保存配置。

输入按大小写不敏感的用户名匹配。主页链接只提取 `x.com` 或 `twitter.com` 单段路径中的用户名。统一验证用户名为 1–15 位 ASCII 字母、数字或下划线，账号实际显示名和用户名以供应商返回为准。

最近帖子包括原创与引用帖。采集过滤回复和纯转推，保留正文、图片或视频预览、跳转原帖的入口，并在抓取时把被引用帖的作者、正文和媒体预览一并存档。后台在引用帖下方直接展示引用内容；供应商没有返回被引用帖详情时回退为引用链接。按发布时间倒序展示，纯图片帖也能显示。媒体加载失败时保留正文和原帖链接。

## 2. 模块与数据

```text
访客页 /x-posts ───────────────┐
公开 API /api/x-posts ────────┴─> XPostsService ───────> MongoDB
管理后台 /api/admin/x-posts ─────> 账号管理 / 试查       账号、帖子、请求计数
                                           │               ▲
定时任务 / 管理后台手动同步 ─────> XPostsScheduler ────────┘
                                           │
                                 SocialDataClient ──────> SocialData API
```

| 位置                                                 | 设计                                                                                                                                                                                      |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/x-posts/`                                       | `XPostsModule` 组织公开读取、账号服务和同步。`XPostsConfigService` 读取 Zod 校验后的启动配置，`SocialDataClient` 负责请求、解析和供应商错误映射。模块供 `AppModule` 和 `AdminModule` 使用 |
| `src/database/`                                      | 通过 `SchemaFactory` 定义账号、帖子、请求计数，在 `DatabaseModule` 注册 Schema 和导出 Repository。索引与写入兼容 MongoDB 6.0 单节点                                                       |
| `src/admin/x-posts/`、`src/admin/contracts.ts`       | 新增账号管理 API 和前后端纯类型契约，复用后台会话、Origin、CSRF、统一错误体和 `no-store`                                                                                                  |
| `apps/admin-web/src/`、`views/x-posts.hbs`           | 管理页接入现有 React、antd 与 hash 路由。访客读页沿用 Nest 和 Handlebars，表单和分页通过 GET 查询                                                                                         |
| `src/task-runs/task.registry.ts`、`src/admin/tasks/` | 注册 `x-posts-sync`，接入任务概览、手动执行分支、任务类型和筛选项。Cron 与手动共用 `TaskRunsService`                                                                                      |

账号设置与抓取进度直接存入 MongoDB。后台保存后，下次调度按库中值选取到期账号。X 帖子由模块独立存储和展示。 [管理后台设计](/development/admin-console-design) · [现有调度架构](/development/architecture#调度器)

### MongoDB 集合

| 集合                | 主要字段                                                                                                                                                                                                                                                                                                                                                         | 索引                                                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `x_post_accounts`   | `_id` 为稳定的 X 用户 ID 字符串。存 `username`、`usernameKey`、`displayName`、`avatarUrl`、`enabled`、`visible`、`intervalMinutes`、`availability`、`revision`、修改时间与操作者。同步状态保存 `nextSyncAt`、`lastAttemptAt`、`lastSuccessAt`、`lastProfileCheckedAt`、`lastSeenTweetId`、`pendingScan`、`activeRunId`、`consecutiveFailures` 与 `lastErrorCode` | `_id` 唯一。对 `visible=true` 建立 `usernameKey` 唯一部分索引。按 `enabled + availability + nextSyncAt` 查询到期账号 |
| `x_posts`           | `_id` 为推文 ID 字符串。存 `xUserId`、`publishedAt`、`fetchedAt`、`text`、`type`、`url`、`quoteUrl`、`quote`、`media`。`quote` 为被抓取时的被引用帖快照，含 `tweetId`、`url`、`author`、`text`、`media` | `_id` 唯一。按 `{ xUserId: 1, publishedAt: -1, _id: -1 }` 分页和查找旧帖                                             |
| `x_post_usage_days` | `_id` 为上海时区日期。存已预占的请求次数、上游实际返回的推文数、成功资料查询数、空搜索次数及供应商冷却时间                                                                                                                                                                                                                                                       | `_id` 唯一。按 `expiresAt` 建立 TTL，保留最近 30 天                                                                  |

帖子的时间存 UTC，接口返回 ISO 8601。帖子按 ID 幂等写入，已保存的内容为抓取时的快照。每个账号保留最新 200 条，按发布时间和 ID 确定顺序。清理在同步后分批进行，临时失败可在下次同步继续。

删除监控账号只更新 `x_post_accounts`。`removedAt` 记录移出时间，同时关闭同步和公开、清空本轮执行与分页状态、重置 `consecutiveFailures` 与 `lastErrorCode`，并保留账号资料、历史帖子和最后确认的 `lastSeenTweetId`。缺少 `removedAt` 的旧记录仍按正常监控账号处理。再次添加同一 X 用户 ID 时，清除移出标记、更新配置并递增版本，启用后从最后确认的水位继续同步。
删除不取消已在途的 SocialData 请求，也不删除帖子：请求可能已经计费，极端窗口内可能补写少量帖子；由于账号已移出、版本已递增，后续进度写入会被过滤条件拒绝，本轮执行收口为 `skipped`。

## 3. SocialData 接入与同步

### 账号身份与供应商调用

新增账号时调用 `GET /twitter/user/{username}`，确认返回的 `screen_name` 与输入匹配，再绑定 `id_str`。试查先解析资料，再调用一页搜索，共最多两次供应商调用。试查结果只用于后台当前展示，加入监控时服务端自行校验账号并安排首次同步。重复添加同一 ID 返回 `409 x_account_exists`，后台引导管理员修改已有配置。 [SocialData 用户资料接口](https://docs.socialdata.tools/reference/get-user-profile/)

日常抓取调用 `GET /twitter/search`，设置 `type=Latest`。查询由服务端从校验后的用户名构造，形式为 `from:OpenAI -filter:replies since_id:<已确认的推文 ID>`。响应有下一页时，用返回的 `next_cursor` 填充同一查询的 `cursor` 参数。入库前核对 `tweet.user.id_str` 与账号绑定 ID，优先取 `full_text`，对纯转推再做一次过滤。推文和账号 ID 全程使用字符串，比较推文 ID 用 `BigInt`。引用帖的 `quoted_status` 是嵌套的完整推文对象，按与主帖相同的规则提取正文、作者资料和媒体预览后作为快照写入；`quoted_status` 缺失时只保存 `quoted_status_id_str` 形式的引用链接。 [SocialData 搜索接口](https://docs.socialdata.tools/reference/get-search-results/)

账号资料超过 24 小时未验证时，在下一次同步开始前按用户 ID 校验。确认改名时更新用户名和主页链接，保留最后确认的水位，按新用户名重建分页查询。发现返回作者不符、账号转为受保护、找不到账号或用户名发生公开冲突时，将 `availability` 从 `public` 设为 `review_required`，暂停抓取并从访客页隐去。后台可按同一 X 用户 ID 重新校验，恢复后按原设置继续。搜索返回空列表时按正常空结果处理。响应缺少有效 `tweets` 数组时按供应商错误处理。

请求固定发往 `api.socialdata.tools`，使用服务端 Bearer Key。客户端基于现有 `@nestjs/axios`，每次调用显式设定超时、响应大小上限和取消信号，禁止重定向，失败重试由调度器控制。日志和响应只携带脱敏的错误分类。前端将推文正文作为纯文本渲染，外链和媒体仅使用已校验的 HTTPS 地址。

### 调度、分页与恢复

1. 扫描默认每分钟执行一次。管理员可在「定时任务」选择按服务器时间执行的扫描计划或停用自动扫描。每轮检查运行时配置、模块开关和供应商凭据，再依据 `enabled=true`、`availability=public` 且 `nextSyncAt <= now` 选出到期账号，优先处理等待最久的账号。账号自身的频率由 `intervalMinutes` 控制，扫描计划决定服务何时检查这些账号是否到期。
2. 有到期账号时，使用 `TaskRunsService.startRun()` 获取 `x-posts-sync` 的 MongoDB 全局执行权，再读取到期账号。手动同步指定一个启用账号，可提前执行。任务中心手动触发仍处理到期账号。Cron 和手动共用同一锁，冲突时 Cron 跳过，手动返回 `409 task_running`。每批最多选取 10 个账号，并发 2，执行总时限 90 秒。超时或停止时取消在途 HTTP，未处理账号保持原到期时间。陈旧执行记录按 5 分钟回收。
3. 首次抓取只读最新一页，最多保留 20 条符合条件的帖子，并以该页已验证的最高推文 ID 建立水位。空页记录成功时间，后续仍以首屏查询建立水位。
4. 增量抓取以已确认的 `lastSeenTweetId` 为下界。每个账号每批最多读 3 页，每页先对合法帖子执行幂等写入，再保存 `pendingScan`，包含本次查询、续页游标、已读最大和最小 ID。最高 ID 计入已经核对作者但因内容类型过滤的帖子，避免每轮重复查到同一条转推。
5. 有未读页时让账号在下一次扫描继续，使用原查询和游标。游标失效时从已读最小 ID 用 `max_id` 重建查询，保留原 `since_id`，重叠结果由唯一 ID 去重。游标反复无进展时记录分页错误并退避。整段增量完成后，才提交新的水位与成功时间，清掉分页状态。下次常规同步时间为本次完成时间加上账号间隔。供应商超时、预算不足或写库失败时保留已确认的水位和最近一次持久化的页进度。 [SocialData 分页与检索限制](https://docs.socialdata.tools/reference/get-search-results/#retrieving-large-datasets)
6. 管理员更新配置用 `baseRevision` 做原子比较。采集领取账号时写入本次 `activeRunId`。每页请求与进度提交前检查批次截止时间，提交状态时用账号版本、启用状态和运行 ID 做原子条件。这样过期任务和旧配置的结果会被跳过。中途停机若已存帖子而页进度尚未提交，下次可以重放该页。数据库按 ID 去重，重放请求按新的调用计数。

任务中心保留最近 30 天的执行记录。有部分账号失败时，摘要给出成功、失败、等待继续分页和延期的账号数。整批无法执行或处理的账号全部失败时记 `failed`。单账号失败原因和下次重试时间展示在监控名单。同步覆盖受 SocialData 的搜索索引影响，延迟收录且落在已提交 ID 之前的帖可能漏收。 [SocialData 搜索覆盖说明](https://docs.socialdata.tools/reference/get-search-results/#known-limitations)

## 4. 费用与故障处理

SocialData 搜索每返回一条推文收 0.0002 美元，重复或被过滤的返回项也计入。账号资料接口按请求收 0.0002 美元。空搜索另受每分钟 3 次的免费额度约束，超额空请求按 0.0002 美元/次计。若 10 个账号每 30 分钟各查一页，基础调用量约为 480 次搜索/天。假设每天合计返回 500 条，30 天的推文搜索费用约 3 美元，资料查询和超额空请求另计。 [SocialData 定价](https://docs.socialdata.tools/getting-started/pricing/)

- 所有供应商调用在发出前，按当日 MongoDB 文档原子预占一次额度。定时、试查、资料校验和手动同步共用计数，增量条件为已用次数小于上限且供应商冷却已结束。超时等结果不明确的请求保留预占计数。后台显示今日请求用量、供应商返回量与已知费用估算，实际扣款以 SocialData 账单为准。
- 每日请求额度默认 600 次，北京时间零点重置。到期扫描在额度用完时暂停。运行中耗尽时保存分页进度，并把当前账号延期至下一额度窗口。后台付费操作返回 `429 x_request_budget_exhausted`。请求数限制用于控制调用量，费用还取决于每页返回条数。
- 供应商返回 `429` 时，按 `Retry-After` 进入跨实例共享冷却，缺省等待 60 秒。余额不足 `402`、认证或权限错误 `401/403` 也停止本批其余付费请求，进入 1 小时冷却并提示检查余额或密钥。冷却跨日时仍以截止时间为准。网络错误、超时或 `5xx` 按账号退避，首次等 5 分钟，随后倍增，最长 60 分钟。已存帖子继续可读。 [SocialData 错误说明](https://docs.socialdata.tools/getting-started/errors/)
- 试查与首抓限制为单页。常规按账号增量抓取。账号规模扩大后，可根据实际搜索量和同步延迟评估 AIHOT 的 `OR` 合并搜索，同组账号仍需分别记录作者与抓取进度。 [AIHOT 分组实现](https://github.com/KKKKhazix/AIHOT/blob/85e00a858333fc8f6ff4cbcbe7a96f1f1b3484d4/packages/backend/src/sources/x.ts#L365-L423)

### 部署配置

| 环境变量                      | 默认值  | 行为                                                                                                            |
| ----------------------------- | ------- | --------------------------------------------------------------------------------------------------------------- |
| `X_POSTS_ENABLED`             | `false` | 开启 X 访客页、接口和同步。关闭时后台菜单显示启用说明，访客页及接口返回 404                                     |
| `SOCIALDATA_API_KEY`          | 空      | 启用供应商请求的服务端凭据。空值时保留已存数据的读取和账号配置，付费入口提示「未配置 SocialData」且调度不发请求 |
| `SOCIALDATA_TIMEOUT_MS`       | `15000` | 单次请求超时，范围 1000–30000 毫秒，同时受本批剩余时间约束                                                      |
| `X_POSTS_DAILY_REQUEST_LIMIT` | `600`   | 同一部署的每日请求上限，支持调整为正整数                                                                        |

以上四项也是运行时配置的一组键（管理后台「运行时配置 → X 帖子」），后台覆盖优先于启动值，保存后本实例立即生效、其他实例约 15 秒内更新；未覆盖或 `ADMIN_MODE=off` 时继续读启动配置。`SOCIALDATA_API_KEY` 按只写不读处理：设置接口只返回 `secret/configured/baselineConfigured`，页面不展示原文。后台配置沿用 `ADMIN_MODE=manage`，自动同步按模块开关、凭据和账号状态启用。MongoDB 不可用时 X 模块 API 返回 `503`，调度跳过付费采集。开始采集或新增账号前确认任务锁和业务唯一索引就绪。部署者仍可在环境中提供 Key 作为启动值；大陆部署时，从实际运行进程所在网络验证到 `api.socialdata.tools:443` 的 HTTPS。无 Key 探测收到 `401` 表示线路可达。 [大陆节点探测](https://globalping.io/?measurement=21i24NmicXWicvJVC00021Zuf)

## 5. API 契约

### 访客读取

| 方法与路径                                  | 行为                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------ |
| `GET /x-posts?username=OpenAI`              | 用户名输入、监控名单与最近帖子，支持同页分页。直接调用服务端查询         |
| `GET /api/x-posts/accounts`                 | 按用户名顺序列出对外公开且身份已校验的账号，返回 `{ items, nextCursor }` |
| `GET /api/x-posts/accounts/:username/posts` | 按用户名读本地最近帖子，返回账号、同步状态、列表和分页游标               |

两个 JSON 接口都使用 `limit` 和 `cursor`，每页默认 20 条、最多 50 条。帖子游标绑定账号和上一条帖子的 `publishedAt + tweetId`，服务端校验格式并按同一排序继续查。合法公开账号暂无已存帖子时返回 `200` 和 `items: []`。查不到公开账号返回 `404`。无效输入与游标返回 `400`。公开接口沿用 `ALLOWED_DOMAIN` 的 CORS 策略。

```json
{
  "account": {
    "username": "example",
    "displayName": "示例账号",
    "avatarUrl": null
  },
  "sync": {
    "status": "ready",
    "lastSuccessAt": "2026-11-30T01:00:00.000Z"
  },
  "items": [
    {
      "tweetId": "2127203455595446272",
      "type": "original",
      "text": "一条公开帖子",
      "publishedAt": "2026-11-30T00:50:00.000Z",
      "url": "https://x.com/example/status/2127203455595446272",
      "quoteUrl": null,
      "quote": null,
      "media": []
    }
  ],
  "nextCursor": null
}
```

`sync.status` 优先判断暂停并返回 `paused`，再按最近错误或距上次成功超过两倍间隔返回 `delayed`。其余账号按是否已有成功时间返回 `ready` 或 `pending`。帖子类型为 `original` 或 `quote`，`media` 每项包含 `kind` 和 HTTPS `previewUrl`。引用帖的 `quote` 为抓取时存档的被引用帖快照，包含 `tweetId`、`url`、`author`（`username`、`displayName`、`avatarUrl`，供应商未返回作者时为 null）、`text` 与 `media`。功能上线前存档的引用帖，以及被引用帖已删除或供应商只返回 ID 的引用帖，`quote` 为 `null`，此时只能通过 `quoteUrl` 跳转。公开响应只投影前端展示所需字段。

### 管理后台

以下路径前缀为 `/api/admin/x-posts`。读请求需要管理员会话，试查和写请求还需同源 Origin 与 `X-CSRF-Token`。

| 方法与路径                      | 输入与结果                                                                                                |
| ------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `GET /accounts`                 | 分页名单、账号设置、同步状态和今日用量。支持 `q`、`state`、`visibility` 筛选。`scope=all` 包含已移出的账号 |
| `GET /accounts/:id`             | 读取账号配置、归档数、资料校验时间和今日用量，包含未公开或已移出监控的账号                                 |
| `GET /accounts/:id/posts`       | 读取指定账号已存帖子，支持正文、类型、媒体筛选和游标分页                                                  |
| `GET /posts`                    | 读取跨账号存档时间线，每条包含 `author` 供链接到账号详情                                                  |
| `POST /preview`                 | `{ username }`，返回账号、一页公开帖子及已监控账号 ID `monitoredAccountId`                                |
| `POST /accounts`                | `{ username, intervalMinutes?, enabled?, visible? }`，成功返回 201 和账号配置                             |
| `PATCH /accounts/:id`           | `{ baseRevision, intervalMinutes?, enabled?, visible? }`，返回更新后的配置。版本冲突返回 `409` 与当前版本 |
| `DELETE /accounts/:id?baseRevision=...` | 删除监控设置并保留已归档帖子。成功或已移出返回 `204`（空响应体），缺少或非法 `baseRevision` 返回 `400`，当前配置版本冲突返回 `409`，账号不存在返回 `404`，MongoDB 不可用返回 `503 x_storage_unavailable` |
| `POST /accounts/:id/sync`       | 立即同步一个启用且身份可用的账号，返回 `202 { runId, taskKey, status: "running" }`                        |
| `POST /accounts/:id/revalidate` | 按绑定 ID 核对账号资料，处理改名或恢复公开状态。若账号状态仍需校验，保留原有进度并返回原因                |

后台名单的 `q` 按显示名或用户名做字面匹配。`state` 接受 `enabled`、`paused`、`review_required`，`visibility` 接受 `public`、`hidden`。`scope` 默认为 `monitored`。两个帖子列表支持 `q` 正文字面匹配、`type=original|quote` 与 `media=with`，均在分页前过滤。分账号与跨账号列表各自使用自己的游标范围。后台浏览接口仅读取 MongoDB，并保留对隐藏、待校验和已移出监控的账号的访问。已移出账号的 `removedAt` 为 ISO 8601 时间，监控中的账号返回 `null`。

删除监控账号要求传入当前 `baseRevision`，只访问 MongoDB。移出后，账号版本与执行状态的校验会阻止旧同步任务继续提交进度。

手动同步使用已确认水位和待续游标。执行结果通过 `GET /api/admin/tasks/runs?taskKey=x-posts-sync` 查看。账号 ID 重复、公开用户名冲突和账号当前不可同步均返回 `409` 与对应错误码。受保护账号的新增或试查返回 `422`。未配置供应商或供应商处于余额、权限冷却时，付费入口返回带原因的 `503`。请求额度耗尽或触发供应商限流时返回 `429` 和重试时间。

## 6. 验收

端到端测试使用 MongoDB 6.0 和模拟 SocialData，覆盖后台登录与 CSRF、试查、首抓、分页续读、游标失效、改名、隐藏账号、后台归档的组合筛选、删除监控账号时保留历史和重新添加、按日额度与任务锁。测试为每次运行创建独立数据库，并在结束时清理。将 `X_POSTS_TEST_MONGO_URI` 指向测试实例后运行。

```bash
X_POSTS_TEST_MONGO_URI='mongodb://127.0.0.1:27017' pnpm run test:e2e --runInBand
```

在测试实例上用确认不存在的账号 ID 验证删除接口，预期返回 `404`。

```bash
curl -i -X DELETE -b "$COOKIE" -H "Origin: $ORIGIN" \
  -H "X-CSRF-Token: $CSRF" \
  "$ORIGIN/api/admin/x-posts/accounts/99999999999999999999?baseRevision=1"
```

部署验收可用少量公开账号，按默认 30 分钟间隔核对首抓、两轮增量、请求用量和同步时间。暂停付费请求时可移除 SocialData Key 并重启，MongoDB 已存帖仍可读取。

验收时在导入了模拟账号 `example` 的实例发起以下请求，依次应得到账号目录、帖子列表和未公开账号的 `404`。

```bash
curl -i http://127.0.0.1:6699/api/x-posts/accounts
curl -i 'http://127.0.0.1:6699/api/x-posts/accounts/example/posts?limit=20'
curl -i http://127.0.0.1:6699/api/x-posts/accounts/notmonitored/posts
```

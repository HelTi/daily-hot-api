# API 接口参考

默认服务地址为 `http://localhost:6689`。项目没有统一的 `/api` 全局前缀：实时热榜使用 `/hot-lists`，历史、调度和简报接口使用 `/api/*`。

## 健康检查

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/` | 服务首页 |
| `GET` | `/health` | 进程、内存和 Redis 健康状态 |
| `GET` | `/ready` | MongoDB 已连接时返回 200，否则返回 503 |

```bash
curl http://localhost:6689/health
curl http://localhost:6689/ready
```

Redis 不可用时可能返回 `status: "degraded"`。

## 实时热榜

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/hot-lists/all` | 获取所有已注册来源 |
| `GET` | `/hot-lists/:source` | 获取指定来源热榜 |

通用查询参数：

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `limit` | number | 否 | 限制返回条数 |
| `noCache` | boolean | 否 | 是否尝试绕过缓存 |
| `rss` | boolean | 否 | 是否返回 RSS XML |
| `type` | string | 否 | 部分来源支持的榜单类别 |

```bash
curl 'http://localhost:6689/hot-lists/zhihu?limit=10&noCache=false'
```

详细说明见[获取热榜](/guide/hot-lists)。

## 历史热点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/history/search` | 搜索和分页查询历史热点 |
| `GET` | `/api/history/sources` | 获取已保存的数据源列表 |
| `GET` | `/api/history/stats` | 获取热点数据统计 |
| `GET` | `/api/history/configs` | 获取来源抓取配置 |
| `GET` | `/api/history/latest` | 获取最新历史热点 |
| `GET` | `/api/history/range/:source/:startTime/:endTime` | 按 Unix 毫秒时间戳范围查询 |

`GET /api/history/search` 查询参数：

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `source` | string | 全部 | 来源 ID |
| `keyword` | string | 无 | 标题和描述的字面量关键词，最多 100 字符 |
| `startDate` | date | 无 | 开始日期，ISO 日期字符串 |
| `endDate` | date | 无 | 结束日期，ISO 日期字符串 |
| `page` | number | `1` | 页码，最小为 1 |
| `limit` | number | `20` | 每页条数，范围 1–100 |
| `sortBy` | string | `timestamp` | `timestamp`、`title` 或 `createdAt` |
| `sortOrder` | string | `desc` | `asc` 或 `desc` |

```bash
curl 'http://localhost:6689/api/history/search?source=zhihu&keyword=AI&page=1&limit=10'
```

详细说明见[历史热点](/guide/history)。

`GET /api/history/latest` 的 `limit` 默认 50，范围 1–100；`/api/history/stats` 在进程内缓存最多 30 秒。

## 热点抓取调度器

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/scheduler/status` | 获取运行状态 |
| `GET` | `/api/scheduler/runs/:runId` | 查询手动抓取进度和结果，进程内保留最多一小时 |
| `GET` | `/api/scheduler/ignored-sources` | 获取不保存的来源 |
| `GET` | `/api/scheduler/configs` | 获取全部来源配置 |
| `POST` | `/api/scheduler/start` | 启动调度器 |
| `POST` | `/api/scheduler/stop` | 停止调度器 |
| `POST` | `/api/scheduler/trigger` | 立即抓取全部或指定来源 |
| `POST` | `/api/scheduler/reconfigure` | 根据当前配置重新注册 Cron |
| `PUT` | `/api/scheduler/config/:source` | 更新来源的启用状态或抓取间隔 |

立即抓取单个来源：

```bash
curl -X POST http://localhost:6689/api/scheduler/trigger \
  -H 'Content-Type: application/json' \
  -d '{"source":"zhihu"}'
```

此请求返回 `202`，响应中的 `runId` 可用于查询任务结果。

更新来源配置：

```bash
curl -X PUT http://localhost:6689/api/scheduler/config/zhihu \
  -H 'Content-Type: application/json' \
  -d '{"enabled":true,"interval":30}'
```

## AI 每日简报

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/briefs/generate` | 手动生成简报 |
| `GET` | `/api/briefs/config` | 获取非敏感简报配置 |
| `GET` | `/api/briefs/latest` | 获取最新成功简报 |
| `GET` | `/api/briefs` | 分页查询简报 |
| `GET` | `/api/briefs/statistics/stocks` | 获取历史股票出现次数排名 |
| `GET` | `/api/briefs/:date` | 获取指定日期简报 |
| `DELETE` | `/api/briefs/:date` | 删除指定日期简报 |
| `DELETE` | `/api/briefs/history` | 按日期或保留周期批量清理 |
| `GET` | `/api/briefs/scheduler/status` | 获取简报调度状态 |
| `POST` | `/api/briefs/scheduler/start` | 启动简报调度器 |
| `POST` | `/api/briefs/scheduler/stop` | 停止简报调度器 |
| `POST` | `/api/briefs/scheduler/reconfigure` | 重新注册简报 Cron |

生成测试简报：

```bash
curl -X POST http://localhost:6689/api/briefs/generate \
  -H 'Content-Type: application/json' \
  -d '{"sources":["cls"],"period":"manual-test","force":true}'
```

::: warning 调试字段
`includeDebug=true` 会返回体积较大的 `rawInputItems` 和 `searchEvidence`，只应在后端排查时使用，常规前端请求不要携带。
:::

::: danger 删除接口
`DELETE` 路由会直接删除 MongoDB 记录。执行前先通过查询接口确认日期和 `period`，并优先用 `1900-01-01` 做 `deletedCount: 0` 的安全检查。
:::

每日简报的请求参数、响应字段和清理规则见[AI 每日简报](/guide/daily-brief)。

## 新闻简报

通用新闻简报与 AI 每日简报是两套独立能力：新闻简报按板块（财经、综合新闻、科技、体育）输出统一的「标题 / 简介 / 内容 / 来源」条目，不做产业链或股票关联；数据写入独立的 `newsbriefs` 集合。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/news-briefs/generate` | 手动生成（默认禁用，`NEWS_BRIEF_MANUAL_GENERATE_ENABLED=false` 时返回 403） |
| `GET` | `/api/news-briefs/config` | 获取非敏感配置、搜索增强开关和调度实时状态 |
| `GET` | `/api/news-briefs/categories` | 获取板块目录（前端筛选用） |
| `GET` | `/api/news-briefs/digest` | 一次获取多个板块同一天的简报（首页聚合） |
| `GET` | `/api/news-briefs/latest` | 获取指定板块最新成功简报，`category` 必填 |
| `GET` | `/api/news-briefs` | 分页查询简报摘要列表，不返回 `items` |
| `GET` | `/api/news-briefs/:date` | 获取指定日期、指定板块的简报 |
| `DELETE` | `/api/news-briefs/:date` | 删除指定日期/板块简报，`category` 必填 |
| `DELETE` | `/api/news-briefs/history` | 按保留周期或截止日期批量清理 |
| `GET` | `/api/news-briefs/scheduler/status` | 获取新闻简报调度状态 |
| `POST` | `/api/news-briefs/scheduler/start` | 启动新闻简报调度器 |
| `POST` | `/api/news-briefs/scheduler/stop` | 停止新闻简报调度器 |
| `POST` | `/api/news-briefs/scheduler/reconfigure` | 重新注册新闻简报 Cron |

::: warning 手动生成接口默认关闭
`POST /api/news-briefs/generate` 会消耗 AI 调用费用，默认被 `NEWS_BRIEF_MANUAL_GENERATE_ENABLED=false` 禁用并返回 403。即使临时打开，也只应由运维在后台触发；前端只允许调用只读 `GET` 接口。写接口需要由反向代理 / 网关限制来源，见[通用新闻简报](/guide/news-brief)。
:::

::: danger 删除接口
两个 `DELETE` 路由没有内建鉴权，删除后无法恢复。执行前先做安全 no-op 检查，确认日期、板块和 `period` 后再删除，并确保网关层限制来源。
:::

查询示例：

```bash
curl http://localhost:6689/api/news-briefs/config
curl http://localhost:6689/api/news-briefs/categories
curl 'http://localhost:6689/api/news-briefs/digest?categories=finance,tech'
curl 'http://localhost:6689/api/news-briefs/latest?category=tech'
curl 'http://localhost:6689/api/news-briefs?page=1&limit=20&category=tech'
curl 'http://localhost:6689/api/news-briefs/2026-11-08?category=tech'
```

说明：

- `digest` 的 `categories` 省略时返回全部启用板块，未知或未启用的 code 返回 400。响应里的 `status` 是读取层状态：`missing` 表示该日期该板块没有记录（数据库状态仍只有 `generating` / `success` / `failed` 三种），此时 `brief` 为 `null`。
- 分页列表参数：`page`（≥1，默认 1）、`limit`（1–100，默认 20）、`category`、`status`、`period`（默认 `daily`）。列表不返回 `items`，需要条目内容时按日期查询单份简报。
- `latest` 与 `:date` 都支持 `period`（默认 `daily`）和 `includeDebug=true`；默认响应不包含 `rawInputItems` 和 `searchEvidence`。没有简报时 `latest` / `:date` 返回 200 空响应体。
- 搜索增强默认关闭（`NEWS_BRIEF_SEARCH_ENABLED=false`）；开启后为候选新闻补充搜索证据，`searchProvidersUsed` 返回实际命中的平台。

安全删除示例：

```bash
# 安全 no-op 检查：期望 deletedCount: 0
curl -X DELETE 'http://localhost:6689/api/news-briefs/1900-01-01?category=tech&period=manual-test'
curl -X DELETE 'http://localhost:6689/api/news-briefs/history?beforeDate=1900-01-01'

# 确认范围后再执行（不可恢复）
curl -X DELETE 'http://localhost:6689/api/news-briefs/2026-11-08?category=tech'
curl -X DELETE 'http://localhost:6689/api/news-briefs/history?olderThan=1y&category=tech'
```

响应结构与字段说明见[数据结构](/reference/data-structures)；前端聚合、分页和状态处理见[新闻简报前端接入](/development/news-brief-frontend)；功能与配置说明见[通用新闻简报](/guide/news-brief)。

## 自定义简报 Feed（公开只读）

自定义简报工作流由运营在管理后台编排，按栏目自己的计划生成结构化简报，并通过公开只读 Feed 交付。只有在 `WORKFLOWS_ENABLED=true` **且** `ADMIN_MODE=read|manage` 时这些地址才存在；`ADMIN_MODE=off` 或功能关闭时统一返回 `404`（不暴露入口）。公开面没有任何写接口，所有写操作都在 `/api/admin/workflows/*`（会话 + Origin + CSRF）。

### 读取接口

`{slug}` 是栏目 slug（2–48 位小写字母、数字与连字符，`new` / `api` / `admin` 等保留词不可用），`{major}` 是契约主版本号（正整数，从 `1` 开始）。两者非法时在查库前直接返回 `404`。

| 方法 | 路径 | 说明 | 成功响应 |
| --- | --- | --- | --- |
| `GET` | `/api/feeds/{slug}/v{major}/schema` | 该主版本的公开 JSON 契约（JSON Schema） | `200` + JSON Schema 对象 |
| `GET` | `/api/feeds/{slug}/v{major}/latest` | 最近一期可读正文（原始 JSON，可能是对象或数组） | `200` + 正文；无期次时 `204` 空响应 |
| `GET` | `/api/feeds/{slug}/v{major}/status` | 内容、覆盖与更新三轴状态和窗口信息 | `200` + 状态对象（见下表） |
| `GET` | `/feeds` | 公开栏目目录页（HTML） | `200` + 目录 HTML |
| `GET` | `/feeds/{slug}` | 栏目阅读页（HTML），展示当前主版最新一期与最近十个可读期次 | `200` + 阅读页 HTML |
| `GET` | `/feeds/{slug}?issue={issueId}` | 固定期次分享页（HTML），按该期自己的版本渲染 | `200`；期次不可读时 `404` 错误页 |

`/feeds` 只列出 `deliveryMode=reader_and_api`、当前公开且未归档的栏目；`api_only` 栏目只有上表的版本化数据接口，阅读页统一 `404`。已撤回期次、已下架栏目和错误归属的固定链接都返回 `404`。

### 状态码与 `latest` 语义

| 状态码 | 何时出现 | 响应体 |
| --- | --- | --- |
| `200` | 栏目公开可读且存在符合当前公开批次的可读期次 | `latest` 返回该期正文；`schema` / `status` 返回对应对象 |
| `204` | 栏目已公开但尚无任何可读期次（例如首期还没生成） | 空响应体，无 `X-Feed-*` 头 |
| `404` | slug / major / issueId 非法；栏目未公开、已归档、无公开周期或该主版本没有发行批次；模块未启用或 `ADMIN_MODE=off`；阅读页对应栏目不是 `reader_and_api` | 普通 404 |
| `503` | 功能已启用但 MongoDB 读取失败 | `{ "message": "简报存储暂不可用，请稍后重试" }` |

不建议用 `204` 判断“栏目是否存在”：栏目不存在同样是 `404`。`204` 只表示“地址合法且栏目公开，但当前没有可读期次”，此时调用方应继续轮询。

### 响应头

`schema` / `latest` / `status` 的响应（含 `204` / `404` / `503`）都带 `Cache-Control: no-store`，防止浏览器或 CDN 缓存已撤回的期次。`latest` 命中 `200` 时额外返回：

| 响应头 | 含义 |
| --- | --- |
| `X-Feed-Issue` | 期次 ID（公开 `issueId`），与 `status.issueId` 一致，可作为 `?issue=` 参数 |
| `X-Feed-As-Of` | 该期的时间窗口截止（UTC ISO 8601） |
| `X-Feed-Release` | 生成该期的执行版本 ID；同一主版本内修订后可据此追溯 |
| `X-Feed-Coverage` | 覆盖状态 `complete` / `partial`；仅在该期有覆盖信息时返回 |
| `X-Feed-Observed-Through` | 实时采样实际观测到的截止时间；仅使用 `sampling=live` 的节点返回 |

`/api/feeds/*` 的跨域响应头沿用 `ALLOWED_DOMAIN`，并通过 `Access-Control-Expose-Headers` 暴露以上五个 `X-Feed-*` 头，浏览器端 `fetch` 可以直接读取期次元数据。`/feeds` 页面是服务端渲染的 HTML，不参与 CORS。`/api/admin/workflows/*` 仍然只允许同源。

### `status` 对象

```jsonc
{
  "slug": "demo-daily-digest",
  "major": 1,
  "issueId": "0c6f2b6e-8a4f-4a57-9a5e-2f4a7f8f1c11",
  "windowStart": "2026-12-05T00:30:00.000Z",
  "asOf": "2026-12-06T00:30:00.000Z",
  "issuedAt": "2026-12-06T00:31:12.000Z",
  "observedThrough": null,
  "lastCheckedFor": "2026-12-06T00:30:00.000Z",
  "lastCheckedAt": "2026-12-06T00:31:12.000Z",
  "checkOutcome": "edition",
  "contentState": "items",
  "coverage": "complete",
  "partialReasons": [],
  "checkedSources": ["weibo", "zhihu"],
  "updateState": "current",
  "expectedFor": "2026-12-06T00:30:00.000Z",
  "nextExpectedAt": "2026-12-07T00:30:00.000Z",
  "timezone": "Asia/Shanghai",
  "migratedTo": null
}
```

| 字段 | 含义 |
| --- | --- |
| `slug` / `major` | 栏目 slug 与请求的契约主版本 |
| `issueId` | 当前可读期次 ID；无期次时为 `null` |
| `windowStart` / `asOf` | 该期取数窗口的左开右闭边界：`(windowStart, asOf]`；无期次时为 `null` |
| `issuedAt` | 该期实际出刊（写库）时间 |
| `observedThrough` | 实时采样的实际观测截止；未使用实时采样时为 `null` |
| `lastCheckedFor` | 最近一次成功检查所覆盖的计划档期 |
| `lastCheckedAt` | 最近一次检查实际完成时间 |
| `checkOutcome` | 最近一次检查结果：`edition`（出了新期）或 `no_change`（按策略沿用上一期）；无记录时 `null` |
| `contentState` | 内容状态：`items` 有合格条目、`empty` 合法空刊、`none` 还没有可读期次 |
| `coverage` | 覆盖状态：`complete` / `partial`，未知为 `null` |
| `partialReasons` | 部分覆盖原因码：`missing_published_at` / `optional_source_unavailable` / `candidate_budget_truncated`（只输出脱敏枚举，不暴露内部来源细节） |
| `checkedSources` | 本期实际检查过的来源展示名 |
| `updateState` | 更新状态：`current` 已跟上当前档期、`updating` 当前档期执行中（10 分钟宽限期）、`delayed` 已超过宽限期仍未出刊或最近检查失败、`paused` 计划已暂停、`frozen` 该主版本已停止更新（已切主版或批次关闭） |
| `expectedFor` | 本批次当前应交付的真实计划档位；`null` 表示没有待交付档位 |
| `nextExpectedAt` | 下一次计划触发时间；计划暂停或冻结时为 `null` |
| `timezone` | 栏目时区（状态判定与展示都使用它） |
| `migratedTo` | 冻结后新主版本的 `latest` 地址；无需迁移时为 `null` |

字段之间是组合关系：`contentState` 回答“现在读到的是什么”，`updateState` 回答“是否已兑现更新承诺”，`coverage` 回答“材料是否完整”。合法空刊（`contentState=empty`）不是错误；只有 `none` 才表示完全没有可读期次。`latest` 返回 `204` 时 `status.issueId=null` 且 `contentState=none`。

### 鉴权与限流

公开 Feed **没有内建鉴权**：登录、API Key、签名都不支持，任何能访问服务的人都可以读取已公开内容。请只发布可以公开的数据，并注意：

- 建议在反向代理 / 网关层对 `/api/feeds/*`、`/feeds/*` 做访问限流（例如按 IP 限制 QPS 与来源），公开路径不需要也不应该允许写方法。
- 撤销公开通过“撤回期次 / 下架栏目 / 归档栏目”完成，不通过鉴权完成。撤回后 `latest` 与固定链接都会立即失效，但已缓存到第三方的数据无法回收。
- 管理端写接口 `/api/admin/workflows/*` 与公开读接口是两套门控：写接口要求会话 + Origin + CSRF，且只在 `ADMIN_MODE=manage` 下存在。

### curl 示例

以下 `demo-daily-digest` 为虚构 slug，请替换成管理后台「交付地址」里显示的真实栏目。

```bash
# 公开 JSON 契约（JSON Schema）
curl -i http://localhost:6689/api/feeds/demo-daily-digest/v1/schema

# 最近一期正文，同时观察 X-Feed-* 响应头
curl -i http://localhost:6689/api/feeds/demo-daily-digest/v1/latest

# 三轴状态：内容 / 覆盖 / 更新
curl -i http://localhost:6689/api/feeds/demo-daily-digest/v1/status

# 最近一期正文（只取响应体）
curl -s http://localhost:6689/api/feeds/demo-daily-digest/v1/latest | jq .

# 浏览器阅读页与固定期次分享页
curl -i http://localhost:6689/feeds
curl -i http://localhost:6689/feeds/demo-daily-digest
curl -i 'http://localhost:6689/feeds/demo-daily-digest?issue=<issueId>'

# 未启用时的门禁检查（期望 404）
curl -i http://localhost:6689/api/feeds/demo-daily-digest/v1/latest
```

启用步骤、管理后台操作和常见问题见[自定义简报工作流](/guide/brief-workflow)。

## X 名人帖子

开启 `X_POSTS_ENABLED=true` 后，访客可以通过 `/x-posts` 输入用户名或主页链接，也可调用以下只读接口。两种方式都读取 MongoDB 已保存的公开监控账号和帖子。

| 方法与路径 | 响应 |
| --- | --- |
| `GET /api/x-posts/accounts` | 公开监控账号目录 `{ items, nextCursor }` |
| `GET /api/x-posts/accounts/:username/posts` | 单账号帖子 `{ account, sync, items, nextCursor }` |

两路接口均接受 `limit`（1–50，默认 20）和 `cursor`。下一页传回上一次返回的 `nextCursor`。帖子按发布时间倒序，时间为 UTC ISO 8601，推文 ID 为字符串。账号存在而暂无帖子时返回 `200` 与空数组，未公开的账号返回 `404`。启用模块后数据库不可用时返回 `503`。

```bash
curl 'http://localhost:6689/api/x-posts/accounts?limit=20'
curl 'http://localhost:6689/api/x-posts/accounts/OpenAI/posts?limit=20'
```

管理员可在 `/admin/#/x-posts` 浏览归档，在 `/admin/#/x-posts/config` 试查公开账号并配置监控。管理接口及请求和响应示例见 [X 帖子模块](/development/x-posts-design#_5-api-契约)。

## 校验与错误

服务启用了全局请求校验：

- 查询参数会根据 DTO 做类型转换。
- 未声明字段通常会被移除或拒绝。
- `forbidNonWhitelisted` 已启用，DTO 不接受的请求体字段会得到 `400 Bad Request`。
- 不存在的热榜来源返回 `404 Not Found`。
- 单个上游热榜抓取失败时，实时热榜接口可能返回 `200`、空数组和 `message`，调用方应检查响应内容。

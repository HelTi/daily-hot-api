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

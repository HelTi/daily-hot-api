# 环境变量参考

以下配置来自项目的 `.env.example`、配置加载器和校验 Schema。表中的示例值以仓库自带 `.env.example` 为准。

## 服务与 HTTP

| 变量 | 示例值 | 说明 |
| --- | --- | --- |
| `PORT` | `6689` | HTTP 服务监听端口 |
| `HOST` | `0.0.0.0` | HTTP 服务监听地址。默认监听所有网卡；只给本机或反向代理使用时设 `127.0.0.1`。CLI 的 `--host` 优先级高于本变量 |
| `ALLOWED_DOMAIN` | `*` | CORS 允许的 Origin |
| `REQUEST_TIMEOUT` | `6000` | 上游 HTTP 请求超时，单位毫秒 |
| `RSS_MODE` | `false` | 是否让热榜接口默认返回 RSS |

## 管理后台

管理后台与运行时覆盖默认关闭，相关变量只在需要在线修改配置时使用。三种模式：`off`（默认，完全不启用）、`read`（读取同一套覆盖但不开放页面与接口）、`manage`（开放登录页与后台 API）。开启后可在「运行时配置」中覆盖 31 个业务键（热榜、两类简报、共用模型、X 帖子、智能监控、消息通知）；覆盖优先于本表的启动值。详见[管理后台与运行时配置](../development/admin-console.md)。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `ADMIN_MODE` | `off` | `off` / `read` / `manage`。`off` 只使用启动配置，不读库；`read` 读取并应用覆盖，但 `/admin` 与 `/api/admin` 返回 404；`manage` 额外开放登录页和后台 API。只在启动时读取，切换必须重启。用 CLI 启动时以 `--config` 选定的文件为准（缺省 `off`），父进程同名变量不生效；直接 `node dist/main` 仍按正常优先级。会话、覆盖与执行记录都在 MongoDB，**没有数据库时保持 `off`** |
| `ADMIN_USERNAME` | 空 | 管理员账号，`manage` 时必填，1–64 字符，大小写敏感。**只从服务端 `.env` 文件读取**，进程环境变量里的同名值不生效 |
| `ADMIN_PASSWORD` | 空 | 管理员密码，`manage` 时必填，16–128 字符，按原文校验。同样**只从服务端 `.env` 文件读取**，进程环境变量里的同名值不生效 |
| `ADMIN_ORIGIN` | 空 | `manage` 时必填。浏览器访问后台的完整 Origin（协议 + 主机 + 端口），必须与地址栏一致，例如 `https://ops.example.com`；不能带路径、查询串、片段或用户信息。必须使用 HTTPS，回环地址（`127.0.0.1`、`::1`、`localhost`）允许 HTTP。本地前后端分离开发填 `http://127.0.0.1:5173` |
| `ADMIN_SESSION_SECRET` | 空 | `manage` 时必填。至少 32 个随机字节的 Base64URL 编码（43 字符起，不能带 `=` 填充或 `+` `/`）。同一部署的所有管理实例必须一致，用于会话绑定和 CSRF 校验；轮换后旧会话全部失效 |

生成会话密钥：

```bash
openssl rand -base64 48 | tr '+/' '-_' | tr -d '='
```

`off` / `read` 下这四个值可以留空。管理员账号密码是 `manage` 模式唯一的「文件专属」配置：CLI 用 `--config` 选定配置文件后，服务端只从该文件读取 `ADMIN_USERNAME` / `ADMIN_PASSWORD`；直接 `node dist/main.js` 启动时读取工作目录的 `.env`。`ADMIN_ORIGIN` 与 `ADMIN_SESSION_SECRET` 仍走正常配置加载顺序（进程环境变量优先于 `.env`）。

## 缓存与数据库

| 变量 | 示例值 | 说明 |
| --- | --- | --- |
| `REDIS_HOST` | `127.0.0.1` | Redis 主机。可在管理后台「部署配置」覆盖（写入 `deployment-settings.json`，重启后生效） |
| `REDIS_PORT` | `6379` | Redis 端口。可在管理后台「部署配置」覆盖（重启后生效） |
| `REDIS_PASSWORD` | 空 | Redis 密码，绑定到同一配置层的 `REDIS_HOST` 和 `REDIS_PORT`。可在管理后台「部署配置」覆盖或显式选择无密码，重启后生效 |
| `CACHE_TTL` | `3600` | 热榜缓存时间，单位秒 |
| `MONGODB_URI` | `mongodb://localhost:27017/daily-hot-api` | MongoDB 连接字符串。`NODE_ENV=production` 时必填，缺失会启动失败；Docker 镜像和 `ecosystem.config.cjs` 都设置了 `NODE_ENV=production`。可在管理后台「部署配置」覆盖（写入 `deployment-settings.json`，**重启后生效**；写错会导致下次启动失败，旧文件备份为 `.bak`） |

Redis 使用延迟连接，连接失败时不会阻止进程启动。历史热点和每日简报依赖 MongoDB 持久化。

## 热榜抓取与调度

| 变量 | 示例值 | 说明 |
| --- | --- | --- |
| `NOT_ALLOWED_REFRESH_SOURCE` | `github,bilibili` | 禁止客户端使用 `noCache=true` 强刷的来源 |
| `IGNORE_SAVE_SOURCES` | `v2ex,...` | 不写入历史数据库的来源，逗号分隔 |
| `SCHEDULER_AUTO_START` | `false` | 热榜调度的启动默认开关（后台保存过执行计划时以计划为准） |
| `SCHEDULER_CRON_EXPRESSION` | `0 */12 * * *` | 热榜抓取的启动默认 Cron（首次启动或未保存计划时使用） |

热榜、两类简报与 X 帖子的调度可在「定时任务」保存。`read` / `manage` 实例优先使用已保存的计划，新计划按服务进程时区执行。未保存时使用启动默认值。简报日期继续按各自的 `BRIEF_TIMEZONE` 或 `NEWS_BRIEF_TIMEZONE` 计算。 [定时任务管理](/development/admin-console#_7-定时任务中心)

## 消息通知

以下十二个变量可在管理后台「运行时配置 → 消息通知」中覆盖。系统定时任务可在「定时任务 → 系统任务」按任务独立配置执行成功 / 失败推送、指定渠道及是否包含手动触发（默认仅自动调度失败告警并推送全部已配置渠道）；自定义定时任务可按任务勾选一个或多个已配置渠道。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `EMAIL_SMTP_HOST` | 空 | SMTP 服务器地址，支持 `host`（默认 465 端口 SSL/TLS）或 `host:port`（如 `smtp.gmail.com:587`，非 465 端口走 STARTTLS） |
| `EMAIL_USER` | 空 | 发件邮箱账号，仅用于 SMTP 登录认证与发件人地址 |
| `EMAIL_PASS` | 空 | 邮箱密码或 SMTP 授权码（QQ / 163 等邮箱需填授权码）。后台覆盖时**只写不读**，页面只显示是否已配置 |
| `EMAIL_TO` | 空 | 管理员收件邮箱，指定接收告警与测试邮件的地址；支持单个邮箱或英文逗号分隔的多个邮箱（最多 20 个） |
| `FEISHU_WEBHOOK_URL` | 空 | 飞书自定义机器人 Webhook 地址（仅允许 `https://`，禁止私网/回环 IP；**只写不读**） |
| `FEISHU_WEBHOOK_SECRET` | 空 | 飞书机器人可选签名校验密钥（**只写不读**） |
| `DINGTALK_WEBHOOK_URL` | 空 | 钉钉自定义机器人 Webhook 地址（仅允许 `https://`，禁止私网/回环 IP；**只写不读**） |
| `DINGTALK_WEBHOOK_SECRET` | 空 | 钉钉机器人可选加签密钥（如 `SEC...`，**只写不读**） |
| `TELEGRAM_BOT_TOKEN` | 空 | Telegram Bot Token（格式 `<数字>:<密钥>`；**只写不读**） |
| `TELEGRAM_CHAT_ID` | 空 | 接收消息的 Telegram 会话数字 ID 或 `@频道名` |
| `WEBHOOK_URL` | 空 | 通用自定义 Webhook HTTPS 接口地址（禁止私网/回环 IP；**只写不读**） |
| `WEBHOOK_SECRET` | 空 | 通用 Webhook 可选签名密钥（开启后附带 `X-Webhook-Timestamp` 与 `X-Webhook-Signature` HMAC-SHA256 请求头；**只写不读**） |

## X 名人帖子

以下四个变量可在管理后台「运行时配置 → X 帖子」中覆盖。同步扫描每轮读取最新配置。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `X_POSTS_ENABLED` | `false` | 启用 X 帖子访客页和接口。自动调度已启用且配置 Key 时，按 Cron 扫描到期账号，默认每分钟一次。关闭时后台菜单显示启用说明 |
| `SOCIALDATA_API_KEY` | 空 | 后端调用 SocialData 的凭据。留空时可查看 MongoDB 已存帖子和调整已有监控配置。后台覆盖时**只写不读**，页面只显示是否已配置 |
| `SOCIALDATA_TIMEOUT_MS` | `15000` | 单次供应商请求的超时，单位毫秒，取值 1000–30000 |
| `X_POSTS_DAILY_REQUEST_LIMIT` | `600` | 共用 MongoDB 的实例每日可发出的请求次数上限，正整数，北京时间零点重置 |

后台配置账号需要 `ADMIN_MODE=manage`，账号间隔默认 30 分钟，可按账号调整。详见 [X 帖子模块](/development/x-posts-design)。

## 每日简报

| 变量 | 示例值 | 说明 |
| --- | --- | --- |
| `BRIEF_ENABLED` | `false` | 简报调度的启动默认开关（后台保存过执行计划时以计划为准） |
| `BRIEF_CRON_EXPRESSION` | `0 12 * * *` | 简报生成的启动默认 Cron（首次启动或未保存计划时使用） |
| `BRIEF_TIMEZONE` | `Asia/Shanghai` | 简报日期时区；未保存执行计划时也作为 Cron 时区 |
| `BRIEF_SOURCES` | `cls,yicai,...` | 参与简报的热榜来源，需在 `source_configs` 中处于启用状态 |
| `BRIEF_LOOKBACK_HOURS` | `24` | 历史热点回看窗口，单位小时 |
| `BRIEF_TOP_ITEMS_PER_SOURCE` | `10` | 每个来源最多参与分析的条目数 |
| `BRIEF_MAX_TOPICS` | `12` | 最多搜索增强的候选主题数，取值 1–12，上限由提示词预算决定 |
| `BRIEF_STOCK_RANKING_CACHE_TTL` | `43200` | 股票历史排名缓存秒数 |
| `BRIEF_GENERATING_TIMEOUT_MINUTES` | `30` | 生成尝试的过期阈值，单位分钟 |
| `BRIEF_SOURCE_CONCURRENCY` | `3` | 简报刷新源的最大并发数 |
| `BRIEF_SEARCH_CONCURRENCY` | `3` | 搜索增强的最大并发数 |
| `BRIEF_SEARCH_PROVIDERS` | `tavily,deepseek` | 搜索平台优先级，逗号分隔；可选 `tavily`、`deepseek`，留空关闭搜索增强 |

## 通用新闻简报

新增的通用新闻简报使用独立前缀 `NEWS_BRIEF_*`，与上面的 `BRIEF_*` 互不影响。AI 模型复用 `OPENAI_*` / `AI_*`，不新增密钥变量。

| 变量 | 示例值 | 说明 |
| --- | --- | --- |
| `NEWS_BRIEF_ENABLED` | `false` | 新闻简报调度的启动默认开关（后台保存过执行计划时以计划为准） |
| `NEWS_BRIEF_CRON_EXPRESSION` | `30 8 * * *` | 新闻简报生成的启动默认 Cron（首次启动或未保存计划时使用） |
| `NEWS_BRIEF_TIMEZONE` | `Asia/Shanghai` | 简报日期时区；未保存执行计划时也作为 Cron 时区 |
| `NEWS_BRIEF_CATEGORIES` | `finance,general,tech,sports` | 启用的板块及顺序，可选 `finance`、`general`、`tech`、`sports`；未知板块会导致启动失败 |
| `NEWS_BRIEF_LOOKBACK_HOURS` | `24` | 历史热点回看窗口，单位小时 |
| `NEWS_BRIEF_TOP_ITEMS_PER_SOURCE` | `8` | 每个来源最多纳入的候选条数 |
| `NEWS_BRIEF_MAX_CANDIDATES` | `40` | 送入模型的候选条目上限，取值 10–40 |
| `NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY` | `8` | 每份简报的输出条数上限，取值 3–10；实际生效值为 min(板块 profile `maxItems`, 该值, 10) |
| `NEWS_BRIEF_SOURCE_CONCURRENCY` | `3` | 板块内抓取热榜源的最大并发数 |
| `NEWS_BRIEF_CATEGORY_CONCURRENCY` | `1` | 板块之间的生成并发数，默认串行 |
| `NEWS_BRIEF_GENERATING_TIMEOUT_MINUTES` | `30` | 生成尝试的过期阈值，单位分钟 |
| `NEWS_BRIEF_MANUAL_GENERATE_ENABLED` | `false` | 是否允许手动调用 `POST /api/news-briefs/generate`；为 `false` 时该接口返回 403 |

搜索增强默认关闭。以下变量只在 `NEWS_BRIEF_SEARCH_ENABLED=true` 时生效，搜索平台密钥复用上面的 `TAVILY_API_KEY`、`DEEPSEEK_SEARCH_API_KEY` 等现有变量：

| 变量 | 示例值 | 说明 |
| --- | --- | --- |
| `NEWS_BRIEF_SEARCH_ENABLED` | `false` | 搜索增强总开关；开启后为候选新闻补充搜索证据 |
| `NEWS_BRIEF_SEARCH_MAX_QUERIES` | `6` | 每个板块最多搜索的候选条数，取值 1–8 |
| `NEWS_BRIEF_SEARCH_CONCURRENCY` | `3` | 同时进行的搜索数量，最小 1 |
| `NEWS_BRIEF_SEARCH_QUERY_MAX_CHARS` | `2000` | 单条搜索词最大字符数，取值 100–2000 |
| `NEWS_BRIEF_SEARCH_PROVIDERS` | `tavily,deepseek` | 搜索平台优先级，逗号分隔；可选 `tavily`、`deepseek`，留空关闭搜索增强 |

> 搜索词上限 2000 字由本项目截断；DeepSeek Search 接口自身只接受 128 个 Unicode 字符，超长 query 在 DeepSeek 平台内部还会再截断，Tavily 不受此限制。

## AI 与搜索服务

| 变量 | 示例值 | 说明 |
| --- | --- | --- |
| `OPENAI_API_KEY` | `skxxx` | OpenAI SDK 兼容服务的密钥。后台覆盖时**只写不读**，页面只显示是否已配置 |
| `OPENAI_API_BASE_URL` | `https://api.deepseek.com` | OpenAI 兼容 API Base URL。启动值绑定 `OPENAI_API_KEY` 的协议、主机和端口，留空使用 SDK 默认地址。可在「运行时配置 → 共用模型」提交同源覆盖 |
| `AI_MODEL` | `deepseek-v4-flash` | 简报生成模型名 |
| `TAVILY_API_KEY` | `tvly-dev-xxx` | Tavily Search API Key |
| `TAVILY_MAX_RESULTS` | `5` | 每个搜索请求最多结果数 |
| `AI_TIMEOUT_MS` | `120000` | 单次 AI 请求超时，单位毫秒 |
| `AI_MAX_RETRIES` | `2` | AI 客户端重试次数 |
| `TAVILY_TIMEOUT_MS` | `10000` | 单次 Tavily 请求超时，单位毫秒 |
| `DEEPSEEK_SEARCH_API_KEY` | 空 | DeepSeek Search API Key；可使用与 DeepSeek 模型相同的 Key，需单独配置 |
| `DEEPSEEK_SEARCH_MAX_RESULTS` | `5` | 单次 DeepSeek 搜索结果数，取值 1–50 |
| `DEEPSEEK_SEARCH_TIMEOUT_MS` | `10000` | 单次 DeepSeek 搜索超时，单位毫秒 |

::: danger 密钥安全
不要提交真实 API Key，也不要在日志、Issue、构建产物或前端代码中暴露密钥。GitHub Pages 只托管静态文档，不应注入任何服务端密钥。
:::

## CLI 专用变量

以下变量只由 `daily-hot-api` 命令行工具读取，不参与应用配置校验：

| 变量 | 示例值 | 说明 |
| --- | --- | --- |
| `DAILY_HOT_API_HOME` | `~/.daily-hot-api` | CLI 状态目录，保存运行状态和后台日志 |
| `DAILY_HOT_API_ENV_FILE` | `/etc/daily-hot-api/prod.env` | 显式指定 CLI 加载的 `.env` 文件，等价于 `--config` |

`PORT` 同时被 CLI 和服务读取：CLI 用它在启动前检查端口占用，服务用它监听。CLI 默认读取当前工作目录的 `.env`，因此从哪个目录执行 `daily-hot-api` 会影响加载的配置。详见[命令行工具](/guide/cli)。

## 自定义简报工作流

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `WORKFLOWS_ENABLED` | `false` | 是否启用自定义简报工作流模块（需配合 `ADMIN_MODE=read\|manage` 与 MongoDB；`ADMIN_MODE=off` 时自动跳过） |
| `WORKFLOWS_OFFICIAL_SOURCES` | `{}` | 官网来源白名单基线策略映射（JSON 对象，如 `{"tool-official":["https://releases.example.org/notes/"]}`；仅允许 HTTPS 默认 443 端口且禁止 IP 字面量与凭据；也可在管理后台在线新增与覆盖） |

`WORKFLOWS_OFFICIAL_SOURCES` 的每个 URL 前缀还必须不含 `localhost`、用户名密码、query 与 hash；策略名需字母/数字开头（可含 `_`、`-`，≤ 64 字符），值必须是非空数组。JSON 或任一 URL 不合法会在**启动时**失败而不是运行中静默跳过。环境变量修改后需重启进程；若在管理后台「简报工作流 → 官网白名单」配置策略，会存入 MongoDB 并与 `.env` 基线合并（同名以管理后台为准）。启用流程见[自定义简报工作流](/guide/brief-workflow#启用前置)。

## 智能监控

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `MONITORS_ENABLED` | `false` | 可选启动基线：是否默认启用智能监控模块。可在管理后台「智能监控」或「运行时配置 → 智能监控」**在线一键启停**（无需修改 `.env` 或重启服务，后台覆盖优先；仍需 `ADMIN_MODE=read\|manage` 与 MongoDB）。复用现有 `OPENAI_*` / `AI_*`、`TAVILY_*` / `DEEPSEEK_SEARCH_*` 与通知渠道变量 |

## 修改配置

默认值和校验规则只定义在 `src/config/validation.schema.ts`。`configuration.ts` 从这张 Schema 读取运行时配置。新增环境变量时同步修改：

1. `src/config/validation.schema.ts`
2. `.env.example`
3. 本页对应配置表

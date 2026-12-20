# daily-hot-api

一个基于 NestJS 的每日热榜聚合与 AI 简报 API 服务：聚合 60+ 平台热榜并定时持久化，支持历史热点查询、RSS 订阅、X（Twitter）帖子监控，以及可视化编排的自定义简报工作流；内置管理后台与 CLI，可用 Docker / PM2 自托管。

📖 [在线文档](https://helti.github.io/daily-hot-api/) · [快速开始](./docs/guide/getting-started.md) · [API 参考](./docs/reference/api.md) · [管理后台](./docs/guide/admin-console.md) · [开发指南](./docs/development/architecture.md)

[![skills.sh](https://skills.sh/b/HelTi/daily-hot-api)](https://skills.sh/HelTi/daily-hot-api)


## 功能特性

- 🔥 支持多平台热榜数据聚合（知乎、bilibili、百度、豆瓣、稀土掘金等）
- 🚀 基于 Redis 的高效缓存机制
- 📊 历史热点数据存储和查询功能
- ⏰ 定时自动抓取热点数据，历史数据定时备份
- 🔍 支持全文搜索和高级查询
- 🎯 基于 URL 的数据去重机制
- 🤖 AI分析数据生成深度简报
- 📰 通用新闻简报：按财经、综合新闻、科技、体育板块生成统一结构的新闻条目（标题、简介、内容、来源），支持多板块聚合、历史分页查询和可选搜索增强（默认关闭）
- 📡 X 帖子监控：按 X 用户名浏览公开账号最近帖子，管理员后台维护监控名单与同步频率，增量同步、幂等存档帖子与引用帖快照并共享每日请求额度（默认关闭，需要 SocialData Key）
- 🧭 自定义简报工作流（0.5.0 新增）：用内置模板与可视化画布编排「取数 → 筛选 → AI 提炼 → 投影」，按栏目自己的计划生成结构化简报，交付公开阅读页 `/feeds` 与版本化 JSON API `/api/feeds/{slug}/v{major}/{schema,latest,status}`；默认关闭，需要 MongoDB 与 `ADMIN_MODE=read|manage`
- 🖥️ 支持 npm 全局安装的 CLI，一条命令启动/停止热点服务
- 🛠️ 可选管理后台（`/admin/`，0.7.0 新增总览与热点历史页）：登录后默认进入「总览」，集中查看服务健康、待处理事项、今日内容产出与热榜采集遥测；按 6 个模块标签页在线调整 30 个配置项（含热榜与缓存、两类简报、共用模型接口地址与 `OPENAI_API_KEY`、X 帖子开关与 SocialData Key、5 大消息通知渠道，密钥只写不读）并独立保存、查看变更记录、在任务中心设置自动执行计划与成功/失败消息推送、查看执行记录并手动触发（需要 MongoDB，默认关闭）
- ⚡ 实时热点与 AI 解读（0.8.0 新增）：在管理后台 `/admin/#/hot-live` 浏览 60+ 平台实时热榜，支持常用/收藏平台快速切换、子分类切换、强刷与关键词筛选；配置 `OPENAI_API_KEY` 后支持单条热点 AI 解读（可选附带真实搜索参考资料，6 小时缓存）
- 🔔 多渠道消息通知（0.8.0 新增）：内置邮箱（SMTP）、飞书、钉钉、Telegram、自定义 Webhook 五大渠道（SSRF 防护 + 密钥只写不读与脱敏），按平台卡片分类配置与逐渠道在线测试；系统定时任务支持按任务独立配置执行成功 / 失败推送、指定渠道及手动触发推送
- 🤖 自定义定时任务（0.8.0 新增，私人 AI 每日报告）：在「定时任务 → 自定义任务」四段式配置私有上下文、A 股持仓双源行情（东方财富主源 + 腾讯财经备源）与盈亏表、站内热榜与联网搜索，支持近几天去重记忆、上期报告摘要连续跟踪与多渠道并行推送（仅后台可见、不对外公开）
- 🕘 热点历史查询页（0.7.0 新增）：在管理后台按来源、关键词与热点日期检索已保存热榜，点标题打开原文，并可手动抓取一次热榜、查看来源成功与失败数（`ADMIN_MODE=manage`，需要 MongoDB）
- 🧠 提供 Agent Skill，Claude Code、Codex、Cursor 等 agent 可直接查询热榜/历史/简报

## 管理后台（0.2.0 新增，0.3.0 增强，0.4.0 支持可视化调度，0.5.0 新增简报工作流入口，0.7.0 新增总览与热点历史页，0.8.0 新增实时热点、多渠道通知与自定义任务）

登录后默认进入「总览」（`/admin/#/dashboard`），先看服务健康态势、待处理事项与今日产出，再在**不修改 `.env`、不重启进程**的情况下调整运行时配置、查看变更记录，以及设置定时任务的自动执行计划、查看执行记录并手动触发。默认关闭（`ADMIN_MODE=off`），需要 MongoDB。

<table>
  <tr>
    <td width="50%"><img src="docs/public/images/admin/dashboard.png" alt="总览 Dashboard" /></td>
    <td width="50%"><img src="docs/public/images/admin/hot-live.png" alt="实时热点与 AI 解读" /></td>
  </tr>
  <tr>
    <td align="center">总览：健康态势、待处理事项、今日产出与采集遥测</td>
    <td align="center">实时热点：60+ 平台快速切换、筛选与 AI 解读</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/public/images/admin/hot-history.png" alt="热点历史" /></td>
    <td width="50%"><img src="docs/public/images/admin/settings.png" alt="运行时配置" /></td>
  </tr>
  <tr>
    <td align="center">热点历史：按来源 / 关键词 / 日期检索并手动抓取</td>
    <td align="center">运行时配置：6 大分组 30 个配置项独立保存</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/public/images/admin/settings-notifications.png" alt="消息通知配置" /></td>
    <td width="50%"><img src="docs/public/images/admin/tasks.png" alt="定时任务" /></td>
  </tr>
  <tr>
    <td align="center">消息通知：5 大渠道平台卡片分类与逐渠道测试</td>
    <td align="center">定时任务：自动调度、执行计划、消息推送与最近执行</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/public/images/admin/tasks-schedule.png" alt="调度与消息推送编辑器" /></td>
    <td width="50%"><img src="docs/public/images/admin/tasks-custom.png" alt="自定义定时任务" /></td>
  </tr>
  <tr>
    <td align="center">调度与消息推送：执行计划 + 成功/失败/手动推送与渠道</td>
    <td align="center">自定义任务：私有上下文、双源行情、去重记忆与多渠道报告</td>
  </tr>
</table>

- **总览 Dashboard**（`/admin/#/dashboard`）：登录后默认页。顶部是服务健康态势与待处理事项，异常条目可一键下钻；4 张 KPI 卡（近 24h 热榜入库量、热榜来源活跃度、今日内容产出、24h 调度执行健康度）可跳到热点历史或定时任务。下方依次为今日内容产出板（每日简报、新闻简报板块、自定义简报工作流、X 帖子归档）、定时任务最近 14 次执行心跳、热榜采集遥测（24h / 7d 入库脉搏、Top 写入源、滞后与异常源）、基础设施与运行时态势、外部额度与成本护栏（X / SocialData 与工作流 UTC 日额度）、近期后台动态。只读聚合，不触发任务、不消耗 AI 额度；空闲 60 秒、有任务运行时 10 秒自动刷新，切到后台标签页暂停，右上角可手动刷新；X 帖子或工作流关闭时对应卡片不渲染。
- **运行时配置**：30 个配置键分六组标签页展示（热榜与缓存 / 每日简报 / 新闻简报 / 共用模型 / X 帖子 / 消息通知），每组独立保存、只提交本组修改，切换标签页保留其他组草稿；支持「继承启动配置 / 后台覆盖」两种模式，保存即写入 MongoDB，按各键的生效时机被业务读取；X 帖子开关与 SocialData Key 保存即生效、无需重启；共用模型支持在线切换同源接口地址与更新 `OPENAI_API_KEY`；消息通知按邮箱（SMTP）、飞书、钉钉、Telegram、自定义 Webhook 五大平台卡片分类展示并支持逐渠道在线测试（密钥与 Webhook 地址均只写不读并内置 SSRF 防护）；版本冲突会自动刷新并保留草稿，不会覆盖他人修改。
- **部署配置**：管理 MongoDB / Redis 连接参数，保存到启动配置文件旁的 `deployment-settings.json`，**重启后生效**；保存前可测试连接，密码与连接串脱敏，旧文件自动备份为 `.bak`。
- **变更记录**：记录每次保存的版本、时间、操作人与键名，可一键恢复继承；审计不记录具体值和密码。
- **定时任务**：分为「系统任务 / 自定义任务 / 执行记录」三个标签页。系统任务默认四个（热榜抓取、每日简报、新闻简报、X 帖子扫描），启用自定义简报工作流后新增第五个「自定义简报调度」（`workflow-dispatch`）；每个任务可从齿轮按钮设置自动执行计划（分钟 / 小时 / 每天 / 每周 / 每月）以及**消息推送策略**（成功 / 失败 / 手动触发开关与指定渠道，默认仅失败告警并推送全部已配置渠道），列表新增「消息推送」列直观展示。保存即在本实例生效、其他实例 15 秒内同步。自定义任务支持创建带私有上下文、A 股持仓双源行情（东方财富主源 + 腾讯财经备源）、热榜与联网搜索、近几天去重与上期摘要连续跟踪的私人 AI 报告任务，并并行推送至选定渠道。执行记录服务端分页，支持按任务 / 状态 / 触发方式过滤；可手动触发（`202` + 轮询，全集群唯一执行锁）。
- **实时热点**（`/admin/#/hot-live`）：登录后浏览 60+ 平台最新热榜，支持常用/收藏平台快速切换、子分类下拉、强刷、榜单内关键词搜索与详览/精简视图切换；配置 `OPENAI_API_KEY` 后可点击「AI 解读」生成结构化背景与影响分析（6 小时缓存，可选附带真实搜索参考资料）。
- **热点历史**（`/admin/#/hot-history`）：按来源、关键词与热点日期查询已保存热榜，点表头按标题或热点时间排序，每页 20 / 50 / 100 条，点标题打开原文并显示热度；热点时间无效时改为显示入库时间。「手动抓取」对全部已启用且参与历史保存的来源提交一次抓取，展示执行状态与来源成功 / 失败数，完成后自动刷新；抓取走管理后台任务接口，与定时任务共用执行记录和并发锁，自动调度停用后仍可手动抓取。
- **简报工作流**（0.5.0，需 `WORKFLOWS_ENABLED=true`）：`WORKFLOWS_ENABLED=true` 且 `ADMIN_MODE=manage` 时左侧新增「简报工作流」菜单。工作流列表按「需要处理 / 一般提醒」分级展示并支持按来源反查栏目；画布页用节点库 + 连线 + 属性面板编辑定义，支持撤销重做、自动排版、即时校验与实时试跑（实时试跑默认绕过 30 分钟搜索缓存并用新结果刷新缓存）；运行详情展示窗口、步骤、证据、用量与延迟，并提供重试原期、撤回单期、下架与归档操作。
- **安全**：管理员凭据只从 `.env` 文件读取（scrypt 哈希）、会话摘要存 MongoDB、Origin + CSRF 校验、登录限流、HttpOnly Cookie。
- **无数据库可用**：`off` 模式下管理入口全部 404、不读库；误开 `read` / `manage` 但 Mongo 不可用时，启动日志和前端 503 文案都会给出提示。

快速体验（需要 MongoDB）：

```bash
# .env
ADMIN_MODE=manage
ADMIN_USERNAME=admin
ADMIN_PASSWORD=<至少 16 个字符的随机密码>
ADMIN_ORIGIN=http://127.0.0.1:6689
# 生成：openssl rand -base64 48 | tr '+/' '-_' | tr -d '='
ADMIN_SESSION_SECRET=<生成结果>
```

启动后访问 `http://127.0.0.1:6689/admin/`。完整说明（三种模式、Docker / 网关配置、故障排查）见[管理后台使用指南](./docs/guide/admin-console.md)。

## 自定义简报工作流（0.5.0 新增）

把「找热点 → 核验来源 → AI 提炼 → 生成结构化简报」做成一条可在后台编排、按计划自动执行的流水线，并把结果同时交付给人和程序：公开阅读页 `/feeds/{slug}` 与版本化的只读 JSON API。

和固定模板的每日简报、新闻简报不同，工作流是**按栏目自定义**的多源流水线：一个实例可以同时运行多个栏目，每个栏目有自己的取数节点、筛选口径、AI 提示词、输出契约、排期和公开地址；已发布的期次不可变、可撤回，读者看到的始终是当前线上版本生成的内容。默认关闭，三个条件缺一不可：`WORKFLOWS_ENABLED=true`、`ADMIN_MODE=read|manage`、可用的 MongoDB。

<table>
  <tr>
    <td width="50%"><img src="docs/public/images/workflows/workflows-list.png" alt="简报工作流列表" /></td>
    <td width="50%"><img src="docs/public/images/workflows/workflow-canvas.png" alt="工作流画布编排" /></td>
  </tr>
  <tr>
    <td align="center">栏目列表：上线状态、自动排期、最近运行与待处理项</td>
    <td align="center">画布编排：7 类节点拖拽连线，即时校验与属性面板</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/public/images/workflows/workflow-run.png" alt="运行详情" /></td>
    <td width="50%"><img src="docs/public/images/workflows/workflow-reader.png" alt="公开阅读页" /></td>
  </tr>
  <tr>
    <td align="center">运行详情：统计窗口、节点漏斗、证据与资源用量</td>
    <td align="center">公开阅读页：`/feeds/{slug}`，同源也有版本化 JSON API</td>
  </tr>
</table>

### 适合这些场景

- **团队晨报 / 选题会**：把多个平台热榜合并去重，由 AI 提炼成可直接引用的中文要点，每天早上自动出刊。
- **行业雷达 / 线索追踪**：围绕关键词主动搜索，持续沉淀为可订阅的动态列表，适合跟进工具发布、政策变化与竞品动态。
- **官方发布核验**：只信任已授权的官网域名，核验发布时间与原文链接后再入库，避免只看搜索摘要造成的误传。
- **数据归档 / 下游消费**：零模型消耗地把多源榜单聚合为固定结构的 JSON，供站点、机器人或 BI 直接消费。

### 内置模板

| 模板 | 适合场景 | 需要的 Key / 配置 |
| --- | --- | --- |
| **热榜 AI 精选简报**（推荐） | 站内 60+ 热榜筛选 + AI 提炼，开箱即用 | 模型 Key；无需外部搜索 |
| **搜索线索追踪** | 用搜索服务主动发现领域动态 | 模型 + 搜索 Key |
| **官方公告核验追踪** | 搜索后回源已授权官网，核验发布时间与原文链接 | 模型 + 搜索 Key + `WORKFLOWS_OFFICIAL_SOURCES` |
| **多源热榜纯数据聚合** | 零模型消耗合并指定热榜与历史库，默认只有 API | 无（可选开启阅读页） |

### 工作流长什么样

一条工作流就是一张有向图，编译成不可变执行版本后才会运行：

1. **取数**：7 类节点（网页搜索、官网原文核验、站内热榜、历史热榜快照、证据筛选、AI 提炼、行投影）可任意组合；
2. **筛选**：证据按链接去重、按时间窗口过滤，并按来源优先级保留；
3. **提炼**：AI 从证据里按字段抽取（标题、要点、发布时间、原文链接等），保留引用、拒绝无出处内容；
4. **投影**：排序 / 截断 / 分组后写入固定输出契约（JSON Schema + 阅读卡片映射）；
5. **交付**：`reader_and_api` 同时开放阅读页与 API，`api_only` 只提供版本化 API。

```mermaid
flowchart LR
  A["取数<br/>搜索 / 官网 / 热榜 / 历史"] --> B["证据筛选<br/>去重 · 窗口 · 优先级"]
  B --> C["AI 提炼<br/>字段抽取 + 引用校验"]
  C --> D["行投影<br/>排序 · 截断 · 分组"]
  D --> E["输出契约<br/>JSON Schema + 阅读映射"]
  E --> F["公开交付<br/>/feeds/{slug} · /api/feeds/*"]
```

### 三步上线

```bash
# .env：最小启用配置（管理后台还需要上一节的 4 个 ADMIN_* 变量）
WORKFLOWS_ENABLED=true
ADMIN_MODE=manage
MONGODB_URI=mongodb://127.0.0.1:27017/daily-hot-api
```

1. 进入后台「简报工作流」→ **新建栏目**：选择模板并填写栏目名、公开 slug 与定位；
2. 在画布调整节点参数（来源、时间窗口、去重与排序、AI 提示词、阅读卡片映射）→ 校验 → **保存执行版本** → **实时试跑**确认输出（默认绕过 30 分钟搜索缓存，来源诊断标注命中供应商）；
3. **选择首期并上线**（阅读页 + API 或仅 API），再设置按小时 / 天 / 周 / 月的自动排期。之后由系统任务 `workflow-dispatch` 每分钟扫描、到点出刊；两阶段预留与崩溃恢复避免重复出刊，停机超过 24 小时时只补最近一个到期档。

### 公开交付

```text
GET /feeds                              公开目录（reader_and_api 栏目）
GET /feeds/{slug}                       阅读页，?issue= 可固定到某一期
GET /api/feeds/{slug}/v1/schema         公开 JSON Schema
GET /api/feeds/{slug}/v1/latest         最近一期正文
GET /api/feeds/{slug}/v1/status         内容 / 覆盖 / 更新三轴状态与窗口信息
```

`latest` 命中时返回 200，并按可用情况带 `X-Feed-Issue`、`As-Of`、`Release`、`Coverage`、`Observed-Through` 响应头；无期次返回 204，未公开或非法地址返回 404，存储异常返回 503。全部响应带 `Cache-Control: no-store`，`/api/feeds/*` 沿用 `ALLOWED_DOMAIN` CORS 并通过 `Access-Control-Expose-Headers` 暴露上述头。公开面只读、**无内建鉴权**，请在反向代理 / 网关层限流（见[网关说明](./docs/operations/gateway.md)）。

```bash
curl -i http://127.0.0.1:6689/api/feeds/my-daily-digest/v1/latest
curl -i http://127.0.0.1:6689/api/feeds/my-daily-digest/v1/status
```

### 运营与安全

- **成本可控**：栏目日额度（搜索 / 原文 / 模型分项）与单次运行预算双重限制，试跑、正式执行与重试共用同一份账本；额度耗尽时栏目进入「需要处理」，不会静默降级。
- **来源可信**：官网抓取走 SSRF 客户端 + `WORKFLOWS_OFFICIAL_SOURCES` 白名单，禁止内网 / IP 字面量 / 凭据 / 查询串；AI 输出必须带引用编号，契约校验不通过不会上线。
- **生命周期**：期次可撤回，栏目可暂停排期、下架或归档；曾公开过的栏目只能下架 / 归档、不能物理删除，slug 永不复用，跨主版本变更通过候选版本由上线向导切换。
- **默认安全**：工作流未启用时 `/feeds` 与 `/api/feeds/*` 一律 404，不暴露入口；管理接口沿用后台的会话 + Origin + CSRF 鉴权。
- **可观测**：每次运行记录窗口、节点漏斗、证据、用量与延迟；终态另补写任务中心审计行，可按栏目回看历史期次。

最小启用配置与完整后台操作步骤见[自定义简报工作流指南](./docs/guide/brief-workflow.md)；架构与数据模型见[技术架构](./docs/development/brief-workflow-architecture.md)、[实施与验收](./docs/development/brief-workflow-implementation.md)；接口字段见 [API 参考](./docs/reference/api.md#自定义简报-feed-公开只读)。

## X 帖子监控（0.3.0 新增，0.4.0 支持删除监控账号）

按 X 用户名浏览公开账号最近的帖子。管理员在后台维护监控名单和同步频率；帖子由定时任务增量拉取并存入 MongoDB，访客只读本地存档，不消耗供应商额度。默认关闭（`X_POSTS_ENABLED=false`），采集需要 [SocialData](https://socialdata.tools) API Key。

![X 帖子浏览](docs/public/images/admin/x-posts-archive.png)

- **访客读取**：`/x-posts` 页面与 `GET /api/x-posts/accounts/:username/posts`，支持按帖子时间分页。
- **同步策略**：每个账号独立间隔（默认 30 分钟），增量翻页、按帖子 ID 幂等写入，引用帖内容一并存档；定时与后台手动同步共用全局任务锁。
- **账号管理**：`ADMIN_MODE=manage` 时在后台「X 帖子」页试查、添加账号，设置同步间隔与是否公开；账号绑定 X 用户 ID 并校验作者，改名、受保护或用户名冲突时自动暂停并转人工复核。可从「更多操作」删除监控账号：停止同步并从监控名单和访客页移除，已存档帖子保留，同一账号可重新添加。
- **费用控制**：所有供应商调用共享 MongoDB 中的每日请求额度（默认 600 次，北京时间零点重置），后台展示今日用量与费用估算；额度用尽、供应商限流或余额不足时会暂停采集并保留已存数据。

相关配置：`X_POSTS_ENABLED`、`SOCIALDATA_API_KEY`、`SOCIALDATA_TIMEOUT_MS`、`X_POSTS_DAILY_REQUEST_LIMIT`（均支持管理后台运行时覆盖）。完整数据模型、同步与费用细节见[X 帖子模块设计](./docs/development/x-posts-design.md)。

## 支持的站点

<details>
<summary>查看全部站点</summary>

| 图标 | 站点名称 | 数据源 ID |
|:----:|----------|-----------|
| <img src="https://www.google.com/s2/favicons?domain=zhihu.com&sz=32" width="20" height="20" /> | 知乎 | `zhihu` |
| <img src="https://www.google.com/s2/favicons?domain=daily.zhihu.com&sz=32" width="20" height="20" /> | 知乎日报 | `zhihu-daily` |
| <img src="https://www.google.com/s2/favicons?domain=baidu.com&sz=32" width="20" height="20" /> | 百度 | `baidu` |
| <img src="https://www.google.com/s2/favicons?domain=bilibili.com&sz=32" width="20" height="20" /> | 哔哩哔哩 | `bilibili` |
| <img src="https://www.google.com/s2/favicons?domain=github.com&sz=32" width="20" height="20" /> | GitHub | `github` |
| <img src="https://www.google.com/s2/favicons?domain=juejin.cn&sz=32" width="20" height="20" /> | 掘金 | `juejin` |
| <img src="https://www.google.com/s2/favicons?domain=36kr.com&sz=32" width="20" height="20" /> | 36氪 | `36kr` |
| <img src="https://www.google.com/s2/favicons?domain=51cto.com&sz=32" width="20" height="20" /> | 51CTO | `51cto` |
| <img src="https://www.google.com/s2/favicons?domain=52pojie.cn&sz=32" width="20" height="20" /> | 吾爱破解 | `52pojie` |
| <img src="https://www.google.com/s2/favicons?domain=acfun.cn&sz=32" width="20" height="20" /> | AcFun | `acfun` |
| <img src="https://www.google.com/s2/favicons?domain=caixin.com&sz=32" width="20" height="20" /> | 财新网 | `caixin` |
| <img src="https://www.google.com/s2/favicons?domain=cls.cn&sz=32" width="20" height="20" /> | 财联社 | `cls` |
| <img src="https://www.google.com/s2/favicons?domain=coolapk.com&sz=32" width="20" height="20" /> | 酷安 | `coolapk` |
| <img src="https://www.google.com/s2/favicons?domain=csdn.net&sz=32" width="20" height="20" /> | CSDN | `csdn` |
| <img src="https://www.google.com/s2/favicons?domain=dgtle.com&sz=32" width="20" height="20" /> | 数字尾巴 | `dgtle` |
| <img src="https://www.google.com/s2/favicons?domain=douban.com&sz=32" width="20" height="20" /> | 豆瓣讨论 | `douban-group` |
| <img src="https://www.google.com/s2/favicons?domain=douban.com&sz=32" width="20" height="20" /> | 豆瓣电影 | `douban-movie` |
| <img src="https://www.google.com/s2/favicons?domain=douyin.com&sz=32" width="20" height="20" /> | 抖音 | `douyin` |
| <img src="https://www.google.com/s2/favicons?domain=geekpark.net&sz=32" width="20" height="20" /> | 极客公园 | `geekpark` |
| <img src="https://www.google.com/s2/favicons?domain=guokr.com&sz=32" width="20" height="20" /> | 果壳 | `guokr` |
| <img src="https://www.google.com/s2/favicons?domain=news.ycombinator.com&sz=32" width="20" height="20" /> | Hacker News | `hackernews` |
| <img src="https://www.google.com/s2/favicons?domain=hellogithub.com&sz=32" width="20" height="20" /> | HelloGitHub | `hellogithub` |
| <img src="https://www.google.com/s2/favicons?domain=baike.baidu.com&sz=32" width="20" height="20" /> | 历史上的今天 | `history` |
| <img src="https://www.google.com/s2/favicons?domain=miyoushe.com&sz=32" width="20" height="20" /> | 崩坏3 | `honkai` |
| <img src="https://www.google.com/s2/favicons?domain=hostloc.com&sz=32" width="20" height="20" /> | 全球主机交流论坛 | `hostloc` |
| <img src="https://www.google.com/s2/favicons?domain=hupu.com&sz=32" width="20" height="20" /> | 虎扑 | `hupu` |
| <img src="https://www.google.com/s2/favicons?domain=huxiu.com&sz=32" width="20" height="20" /> | 虎嗅 | `huxiu` |
| <img src="https://www.google.com/s2/favicons?domain=ifanr.com&sz=32" width="20" height="20" /> | 爱范儿 | `ifanr` |
| <img src="https://www.google.com/s2/favicons?domain=ithome.com&sz=32" width="20" height="20" /> | IT之家 | `ithome` |
| <img src="https://www.google.com/s2/favicons?domain=ithome.com&sz=32" width="20" height="20" /> | IT之家「喜加一」 | `ithome-xijiayi` |
| <img src="https://www.google.com/s2/favicons?domain=jianshu.com&sz=32" width="20" height="20" /> | 简书 | `jianshu` |
| <img src="https://www.google.com/s2/favicons?domain=jin10.com&sz=32" width="20" height="20" /> | 金十数据 | `jin10` |
| <img src="https://www.google.com/s2/favicons?domain=kuaishou.com&sz=32" width="20" height="20" /> | 快手 | `kuaishou` |
| <img src="https://www.google.com/s2/favicons?domain=linux.do&sz=32" width="20" height="20" /> | Linux.do | `linuxdo` |
| <img src="https://www.google.com/s2/favicons?domain=lol.qq.com&sz=32" width="20" height="20" /> | 英雄联盟 | `lol` |
| <img src="https://www.google.com/s2/favicons?domain=miyoushe.com&sz=32" width="20" height="20" /> | 米游社 | `miyoushe` |
| <img src="https://www.google.com/s2/favicons?domain=163.com&sz=32" width="20" height="20" /> | 网易新闻 | `netease-news` |
| <img src="https://www.google.com/s2/favicons?domain=ngabbs.com&sz=32" width="20" height="20" /> | NGA | `ngabbs` |
| <img src="https://www.google.com/s2/favicons?domain=nodeseek.com&sz=32" width="20" height="20" /> | NodeSeek | `nodeseek` |
| <img src="https://www.google.com/s2/favicons?domain=nytimes.com&sz=32" width="20" height="20" /> | 纽约时报 | `nytimes` |
| <img src="https://www.google.com/s2/favicons?domain=producthunt.com&sz=32" width="20" height="20" /> | Product Hunt | `producthunt` |
| <img src="https://www.google.com/s2/favicons?domain=qq.com&sz=32" width="20" height="20" /> | 腾讯新闻 | `qq-news` |
| <img src="https://www.google.com/s2/favicons?domain=sina.cn&sz=32" width="20" height="20" /> | 新浪网 | `sina` |
| <img src="https://www.google.com/s2/favicons?domain=sina.cn&sz=32" width="20" height="20" /> | 新浪新闻 | `sina-news` |
| <img src="https://www.google.com/s2/favicons?domain=smzdm.com&sz=32" width="20" height="20" /> | 什么值得买 | `smzdm` |
| <img src="https://www.google.com/s2/favicons?domain=sspai.com&sz=32" width="20" height="20" /> | 少数派 | `sspai` |
| <img src="https://www.google.com/s2/favicons?domain=miyoushe.com&sz=32" width="20" height="20" /> | 崩坏：星穹铁道 | `starrail` |
| <img src="https://www.google.com/s2/favicons?domain=thepaper.cn&sz=32" width="20" height="20" /> | 澎湃新闻 | `thepaper` |
| <img src="https://www.google.com/s2/favicons?domain=tieba.baidu.com&sz=32" width="20" height="20" /> | 百度贴吧 | `tieba` |
| <img src="https://www.google.com/s2/favicons?domain=toutiao.com&sz=32" width="20" height="20" /> | 今日头条 | `toutiao` |
| <img src="https://www.google.com/s2/favicons?domain=v2ex.com&sz=32" width="20" height="20" /> | V2EX | `v2ex` |
| <img src="https://www.google.com/s2/favicons?domain=wallstreetcn.com&sz=32" width="20" height="20" /> | 华尔街见闻 | `wallstreet` |
| <img src="https://www.google.com/s2/favicons?domain=nmc.cn&sz=32" width="20" height="20" /> | 中央气象台 | `weatheralarm` |
| <img src="https://www.google.com/s2/favicons?domain=weibo.com&sz=32" width="20" height="20" /> | 微博 | `weibo` |
| <img src="https://www.google.com/s2/favicons?domain=weread.qq.com&sz=32" width="20" height="20" /> | 微信读书 | `weread` |
| <img src="https://www.google.com/s2/favicons?domain=yicai.com&sz=32" width="20" height="20" /> | 第一财经 | `yicai` |
| <img src="https://www.google.com/s2/favicons?domain=yystv.cn&sz=32" width="20" height="20" /> | 游研社 | `yystv` |
| <img src="https://www.google.com/s2/favicons?domain=10jqka.com.cn&sz=32" width="20" height="20" /> | 同花顺财经 | `tonghuashun` |
| <img src="https://www.google.com/s2/favicons?domain=gelonghui.com&sz=32" width="20" height="20" /> | 格隆汇 | `gelonghui` |

</details>



## 技术栈
- **框架**: NestJS
- **缓存**: Redis (可选)
- **数据库**: MongoDB (可选)
- **语言**: TypeScript

## 本地运行
安装 node 版本 >= 24，推荐安装 redis 和 MongoDB，redis 用于查询缓存，如果没有redis 将使用内存缓存，MongoDB用于保存历史数据，可选。
```bash
# clone项目
git clone https://github.com/HelTi/daily-hot-api.git
cd daily-hot-api
# 启用 package.json 固定的 pnpm，安装前后端依赖
corepack enable pnpm
pnpm install --frozen-lockfile

# 环境配置
# 复制并修改环境配置文件
$ cp .env.example .env
```

### 运行项目
 
```bash
# 开发模式
$ pnpm run dev

# 管理前端开发入口（另开终端，访问 http://127.0.0.1:5173/admin/）
$ pnpm run dev:admin

# 生产模式
$ pnpm run build
$ pnpm run start:prod
```

## 命令行工具（CLI）

已发布到 npm：**包名 `@ttkit/daily-hot-api`**，安装后终端命令仍为 **`daily-hot-api`**。全局安装后可以在任意目录启动/停止服务：

```bash
npm install -g @ttkit/daily-hot-api

daily-hot-api                    # 前台启动，读取当前目录的 .env
daily-hot-api -p 6699            # 指定端口前台启动
daily-hot-api start -d           # 后台启动
daily-hot-api status             # 查看状态
daily-hot-api logs -f            # 跟踪后台日志
daily-hot-api stop               # 停止服务
```

从源码调试时，也可以构建后直接使用等价入口：

```bash
pnpm run build
node bin/daily-hot-api.js --help
node bin/daily-hot-api.js start -d --config .env
```

不想全局安装时可以直接用 npx：`npx @ttkit/daily-hot-api --help`。

CLI 会把运行状态和后台日志写入 `~/.daily-hot-api`（可用 `DAILY_HOT_API_HOME` 或 `--home` 修改），端口默认取 `.env` 的 `PORT`，否则 6689。完整命令、退出码和故障排查见[命令行工具文档](https://helti.github.io/daily-hot-api/guide/cli)。

## Agent Skill（给 AI Agent 用）

仓库内置了符合 [Agent Skills](https://agentskills.io/specification) 规范的 skill：`skills/daily-hot-api`。安装后，Claude Code、Codex、Cursor、Copilot、OpenCode、OpenClaw 等 agent 可以直接获取 60+ 平台热榜、历史热点和只读的 AI 每日简报。

```bash
# 安装到用户级（所有项目可用）
npx skills add HelTi/daily-hot-api --skill daily-hot-api -g

# 或只装到 Claude Code
npx skills add HelTi/daily-hot-api --skill daily-hot-api -g -a claude-code -y
```

然后直接用自然语言提问，例如：

- “今天微博、知乎、B 站都有什么热点？各取前 10 条。”
- “汇总今天科技圈热榜，带来源链接。”
- “读一下今天的 AI 每日简报。”

skill 会自动连接或启动一个本地隔离实例（零配置、无需 API Key）；历史热点与 AI 简报需要连接已配置 MongoDB / AI Key 的自建实例（`DAILY_HOT_API_BASE_URL`）。状态目录默认为 `~/.daily-hot-api-skill`，`stop` 只停止 skill 自己启动的实例。

环境要求：Node.js >= 22.20（推荐 24）、可访问 npm 与热榜来源站点。详见[Agent Skill 使用文档](https://helti.github.io/daily-hot-api/guide/agent-skill)和[维护说明](./docs/development/agent-skill.md)。

## API 接口

### 获取热榜列表

```
GET /hot-lists/{sourceName}?type=1&noCache=false
```

支持的数据源：
- `zhihu` - 知乎热榜

查询参数：
- `noCache`: 是否跳过缓存（可选）

热点类型：
- `type`: 具体的热点类型（可选）

示例：/hot-lists/juejin?type=1

### 查看所有接口

```
GET /hot-lists/all
```

## 历史数据功能

### 历史数据查询

```
GET /api/history/search?source=zhihu&keyword=AI&page=1&limit=10
```

也可以在管理后台「热点历史」页按来源、关键词与热点日期可视化查询，并手动抓取一次热榜，见[管理后台使用指南](./docs/guide/admin-console.md#热点历史)。

### 定时任务管理

```
GET /api/scheduler/status
POST /api/scheduler/trigger
```

详细说明请参考：[历史热点](./docs/guide/history.md)、[定时任务](./docs/guide/scheduler.md)

## 开发指南

### 添加新的热榜数据源
数据源使用 DiscoveryModule 实现动态注册服务功能。

1. 在 `src/host-lists/sources/` 目录下创建新的数据源文件
2. 实现 `HotListSource` 接口
3. 使用 `@HotSource` 装饰器注册数据源

示例：

```typescript
@Injectable()
@HotSource({
  name: 'sourceName',
  title: '示例热榜',
  type: '热榜',
  link: 'https://example.com',
})
export class ExampleSource implements HotListSource {
  async getList( options: GetListOptions = {},noCache?: boolean,): Promise<HotListGetListResponse[]> {
    // 实现获取数据的逻辑
  }
}
```
然后在 **hot-lists.module.ts** 中引入该源。

## 部署

### 本地部署
推荐使用 pm2 部署，脚本命令：
```sh
sh deploy-pm2.sh
```

### Docker 部署

```bash
# 构建镜像
$ docker build -t daily-hot-api .

# 运行容器（镜像内置 NODE_ENV=production，必须传入 MONGODB_URI）
$ docker run -p 6689:6689 \
  -e MONGODB_URI=mongodb://<mongo-host>:27017/daily-hot-api \
  daily-hot-api
```

把 `<mongo-host>` 换成实际地址；Docker Desktop 上访问宿主机的 MongoDB 可用 `host.docker.internal`，MongoDB 跑在另一个容器里时见下面的「启用完整服务」。

或者使用 make 命令：

```bash
$ make deploy
```

docker镜像部署：
```bash
# 拉取镜像
docker pull ttkit/daily-hot-api:latest
# 或者使用github的镜像源拉取镜像
docker pull ghcr.io/helti/daily-hot-api:latest
# 运行（MONGODB_URI 必填，指向你自己的 MongoDB）
docker run --restart always -p 6689:6689 -d \
  -e MONGODB_URI=mongodb://<mongo-host>:27017/daily-hot-api \
  ttkit/daily-hot-api:latest
```

启用完整服务：
```bash
# 1. 创建网络
docker network create hot-api-net

# 2. 启动 Redis
docker run -d --name redis --network hot-api-net redis:7-alpine

# 3. 启动 MongoDB
docker run -d --name mongodb --network hot-api-net mongo:7.0

# 4. 启动应用，传入环境变量指向上面的服务
docker run -d --name daily-hot-api \
  --network hot-api-net \
  -p 6689:6689 \
  -e REDIS_HOST=redis \
  -e REDIS_PORT=6379 \
  -e MONGODB_URI=mongodb://mongodb:27017/daily-hot-api \
  ttkit/daily-hot-api:latest
```


### 环境变量

| 变量名 | 描述 | 默认值 |
|--------|------|--------|
| `PORT` | 服务端口 | `6689` |
| `REDIS_HOST` | Redis 主机 | `localhost` |
| `REDIS_PORT` | Redis 端口 | `6379` |
| `REDIS_PASSWORD` | Redis 密码 | `` |
| `CACHE_TTL` | 缓存过期时间（秒） | `3600` |
| `MONGODB_URI` | MongoDB 连接字符串，`NODE_ENV=production` 时必填（镜像与 pm2 配置均已设置该值），缺失会启动失败 | `` |
| `SCHEDULER_AUTO_START` | 是否自动启动定时抓取任务 | `false` |
| `SCHEDULER_CRON_EXPRESSION` | 定时抓取任务 Cron 表达式 | `0 */12 * * *` |

更多配置查看 .env.example

### TODO：失效接口改造

完成改造并通过接口验收的数据源已勾选。

| 状态 | 图标 | 站点名称 | 数据源 ID |
|:----:|:----:|----------|-----------|
| [x] | <img src="https://www.google.com/s2/favicons?domain=nodeseek.com&sz=32" width="20" height="20" /> | NodeSeek | `nodeseek` |
| [x] | <img src="https://www.google.com/s2/favicons?domain=nytimes.com&sz=32" width="20" height="20" /> | 纽约时报 | `nytimes` |
| [x] | <img src="https://www.google.com/s2/favicons?domain=linux.do&sz=32" width="20" height="20" /> | Linux.do | `linuxdo` |
| [x] | <img src="https://www.google.com/s2/favicons?domain=producthunt.com&sz=32" width="20" height="20" /> | Product Hunt | `producthunt` |

Linux.do 的官方周榜请求失败时可返回社区镜像的热门话题。Product Hunt 提供官方 Atom 订阅，条目省略 `hot`。详见[来源说明](docs/guide/hot-lists.md#获取指定来源)。

## 📢 免责声明

- 本项目提供的 `API` 仅供开发者进行技术研究和开发测试使用。使用该 `API` 获取的信息仅供参考，不代表本项目对信息的准确性、可靠性、合法性、完整性作出任何承诺或保证。本项目不对任何因使用该 `API` 获取信息而导致的任何直接或间接损失负责。本项目保留随时更改 `API` 接口地址、接口协议、接口参数及其他相关内容的权利。本项目对使用者使用 `API` 的行为不承担任何直接或间接的法律责任
- 本项目并未与相关信息提供方建立任何关联或合作关系，获取的信息均来自公开渠道，如因使用该 `API` 获取信息而产生的任何法律责任，由使用者自行承担
- 本项目对使用 `API` 获取的信息进行了最大限度的筛选和整理，但不保证信息的准确性和完整性。使用 `API` 获取信息时，请务必自行核实信息的真实性和可靠性，谨慎处理相关事项
- 本项目保留对 `API` 的随时更改、停用、限制使用等措施的权利。任何因使用本 `API` 产生的损失，本项目不负担任何赔偿和责任

## 😘 鸣谢
部分数据源来自 https://github.com/imsyy/DailyHotApi 。

## 许可证

MIT

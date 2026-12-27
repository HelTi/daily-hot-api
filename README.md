<p align="center">
  <img src="docs/public/logo.png" alt="Daily Hot API Logo" width="128" />
</p>

<h1 align="center">Daily Hot API</h1>

<p align="center">
  <strong>简体中文</strong> | <a href="./README.en.md">English</a>
</p>

<p align="center">
  一个基于 NestJS 的每日热榜聚合与 AI 简报服务：聚合 <strong>70 个平台</strong>实时热榜并持久化历史数据，内置可视化管理后台、自定义简报工作流、AI 智能监控、X 帖子监控、多渠道消息通知，以及开箱即用的 CLI 与 Agent Skill。
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@ttkit/daily-hot-api"><img alt="npm version" src="https://img.shields.io/npm/v/@ttkit/daily-hot-api?style=flat-square&color=2563eb&label=npm" /></a>
  <a href="https://www.npmjs.com/package/@ttkit/daily-hot-api"><img alt="npm total downloads" src="https://img.shields.io/npm/dt/@ttkit/daily-hot-api?style=flat-square&color=2563eb&label=downloads" /></a>
  <a href="https://github.com/HelTi/daily-hot-api/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/HelTi/daily-hot-api/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="https://hub.docker.com/r/ttkit/daily-hot-api"><img alt="Docker" src="https://img.shields.io/docker/v/ttkit/daily-hot-api?sort=semver&style=flat-square&logo=docker&logoColor=white&label=docker&color=0db7ed" /></a>
  <img alt="Node 24+" src="https://img.shields.io/badge/node-%3E%3D24-339933?style=flat-square&logo=nodedotjs&logoColor=white" />
  <a href="LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/license-MIT-263146?style=flat-square" /></a>
  <a href="https://skills.sh/HelTi/daily-hot-api"><img alt="skills.sh" src="https://skills.sh/b/HelTi/daily-hot-api" /></a>
</p>

<p align="center">
  <a href="https://helti.github.io/daily-hot-api/">在线文档</a> ·
  <a href="./docs/guide/getting-started.md">快速开始</a> ·
  <a href="./docs/reference/api.md">API 参考</a> ·
  <a href="./docs/guide/admin-console.md">管理后台</a> ·
  <a href="./docs/guide/brief-workflow.md">自定义工作流</a> ·
  <a href="./docs/guide/monitors.md">智能监控</a> ·
  <a href="./docs/guide/cli.md">CLI 文档</a> ·
  <a href="./docs/guide/agent-skill.md">Agent Skill</a>
</p>

<br />

<table>
  <tr>
    <td width="50%"><img src="docs/public/images/admin/hot-live.png" alt="实时热点与 AI 解读" /></td>
    <td width="50%"><img src="docs/public/images/workflows/workflow-canvas.png" alt="自定义简报工作流画布" /></td>
  </tr>
  <tr>
    <td align="center"><sub>实时热点：60+ 平台快速切换、关键词筛选与 AI 解读</sub></td>
    <td align="center"><sub>自定义简报工作流：7 类节点可视化编排、校验与实时试跑</sub></td>
  </tr>
</table>

---

## 目录

- [核心能力](#核心能力)
- [快速开始](#快速开始)
- [管理后台](#管理后台)
- [自定义简报工作流](#自定义简报工作流)
- [智能监控](#智能监控)
- [X 帖子监控](#x-帖子监控)
- [API 速览](#api-速览)
- [支持的数据源](#支持的数据源)
- [环境变量与技术栈](#环境变量与技术栈)
- [免责声明](#免责声明)
- [鸣谢](#鸣谢)
- [许可证](#许可证)
- [Star History](#star-history)

---

## 核心能力

- 🔥 **多源实时热榜与历史归档**：统一聚合 70 个平台（综合、科技、财经、娱乐、国际）实时热榜；支持 Redis 缓存（不可用时降级内存）、MongoDB 历史持久化与 URL 去重、全文/条件检索、定时备份与 RSS 订阅。
- 🤖 **AI 智能简报矩阵**：覆盖面向产业与 A 股关联的 AI 每日简报、按财经/综合新闻/科技/体育板块组织的通用新闻简报、可自定义编排并交付 `/feeds` 与版本化 JSON API 的简报工作流，以及单条热点 AI 解读（可选搜索增强，6 小时缓存）。
- 🚨 **AI 智能监控与联网预警**：统一监听 X 帖子与热榜/快讯新入库内容，经零成本内存粗筛与 AI 批量语义判定，命中后按需联网补充背景；支持按规则合并邮件推送、跨零点静音时段与夜间汇总、历史数据只读试跑预览，以及管理后台在线一键启停（无需修改 `.env` 或重启）。
- 🛠️ **可视化管理后台与多渠道通知**：登录后进入总览 Dashboard 掌握健康态势、今日产出与采集遥测；内置实时热点、热点历史与手动抓取、7 大分组 31 个运行时热更新配置、可视化调度器，以及邮箱（SMTP）、飞书、钉钉、Telegram、自定义 Webhook 五大通知渠道。
- 📡 **X 帖子监控与私人自定义任务**：按用户名增量存档 X 公开账号帖子与引用帖，内置日请求额度护栏；自定义定时任务支持四段式配置私有上下文、A 股持仓双源行情（东方财富主源 + 腾讯财经备源）与盈亏表、近几天去重记忆与上期摘要连续跟踪，并行推送至选定渠道。
- 🖥️ **开箱即用的多形态接入**：提供已发布 npm 的全局 CLI（`@ttkit/daily-hot-api`）、内置 Agent Skill（支持 Claude Code / Codex / Cursor 等），以及 Docker / PM2 自托管部署方案。

---

## 快速开始

根据使用场景选择一种启动方式即可：

### 1. 源码本地运行

环境要求：Node.js >= 24；Redis 可选（无 Redis 时降级为内存缓存），MongoDB 用于历史数据与管理后台。

```bash
git clone https://github.com/HelTi/daily-hot-api.git
cd daily-hot-api
corepack enable pnpm
pnpm install --frozen-lockfile
cp .env.example .env

# 开发模式
pnpm run dev

# 管理前端开发入口（另开终端，访问 http://127.0.0.1:5173/admin/）
pnpm run dev:admin

# 生产模式
pnpm run build
pnpm run start:prod
```

使用 PM2 部署可运行 `sh deploy-pm2.sh`（详见[PM2 部署文档](./docs/operations/pm2.md)）。

### 2. 命令行工具（CLI）

已发布到 npm：**包名 `@ttkit/daily-hot-api`**，全局安装后终端命令仍为 **`daily-hot-api`**：

```bash
npm install -g @ttkit/daily-hot-api

daily-hot-api                    # 前台启动，读取当前目录的 .env
daily-hot-api -p 6699            # 指定端口前台启动
daily-hot-api start -d           # 后台启动
daily-hot-api status             # 查看运行状态
daily-hot-api logs -f            # 跟踪后台日志
daily-hot-api stop               # 停止服务
```

免全局安装可直接用 npx：`npx @ttkit/daily-hot-api --help`。从源码调试时，构建后可使用 `node bin/daily-hot-api.js --help`。

CLI 默认将运行状态与后台日志写入 `~/.daily-hot-api`（可用 `DAILY_HOT_API_HOME` 或 `--home` 覆盖），端口优先取 `--port`、`PORT` 或 `6689`。完整命令与退出码见[命令行工具文档](./docs/guide/cli.md)。

### 3. Agent Skill

仓库内置了符合 [Agent Skills](https://agentskills.io/specification) 规范的 skill：`skills/daily-hot-api`。安装后，Claude Code、Codex、Cursor、Copilot、OpenCode、OpenClaw 等 agent 可直接获取 60+ 平台热榜、历史热点和只读 AI 每日简报：

```bash
# 安装到用户级（所有项目可用）
npx skills add HelTi/daily-hot-api --skill daily-hot-api -g

# 或只安装到 Claude Code
npx skills add HelTi/daily-hot-api --skill daily-hot-api -g -a claude-code -y
```

安装后可直接提问，例如：

- “今天微博、知乎、B 站都有什么热点？各取前 10 条。”
- “汇总今天科技圈热榜，带来源链接。”
- “读一下今天的 AI 每日简报。”

skill 会自动连接或启动一个本地隔离实例（零配置、无需 API Key，状态目录 `~/.daily-hot-api-skill`）；历史热点与 AI 简报需通过 `DAILY_HOT_API_BASE_URL` 指向已配置 MongoDB / AI Key 的自建实例。环境要求：Node.js >= 22.20（推荐 24）。详见[Agent Skill 使用文档](./docs/guide/agent-skill.md)和[维护说明](./docs/development/agent-skill.md)。

### 4. Docker 部署

镜像内置 `NODE_ENV=production`，启动时**必须传入 `MONGODB_URI`**：

```bash
# 拉取镜像（二选一）
docker pull ttkit/daily-hot-api:latest
docker pull ghcr.io/helti/daily-hot-api:latest

# 单容器运行（把 <mongo-host> 换成实际地址；Docker Desktop 宿主机可用 host.docker.internal）
docker run --restart always -p 6689:6689 -d \
  -e MONGODB_URI=mongodb://<mongo-host>:27017/daily-hot-api \
  ttkit/daily-hot-api:latest
```

启动完整服务（应用 + Redis + MongoDB）：

```bash
docker network create hot-api-net
docker run -d --name redis --network hot-api-net redis:7-alpine
docker run -d --name mongodb --network hot-api-net mongo:7.0
docker run -d --name daily-hot-api \
  --network hot-api-net \
  -p 6689:6689 \
  -e REDIS_HOST=redis \
  -e REDIS_PORT=6379 \
  -e MONGODB_URI=mongodb://mongodb:27017/daily-hot-api \
  ttkit/daily-hot-api:latest
```

也可本地构建 `docker build -t daily-hot-api .` 或使用 `make deploy`。更多编排说明见[Docker 部署文档](./docs/operations/docker.md)。

---

## 管理后台

访问路径为 `/admin/`。登录后默认进入「总览」，可在**不修改 `.env`、不重启进程**的情况下在线调整运行时配置、查看变更记录、设置自动执行计划与消息推送、查看执行记录并手动触发任务。默认关闭（`ADMIN_MODE=off`），需要 MongoDB。

<table>
  <tr>
    <td width="50%"><img src="docs/public/images/admin/dashboard.png" alt="总览 Dashboard" /></td>
    <td width="50%"><img src="docs/public/images/admin/hot-history.png" alt="热点历史" /></td>
  </tr>
  <tr>
    <td align="center"><sub>总览：健康态势、待处理事项、今日产出与采集遥测</sub></td>
    <td align="center"><sub>热点历史：按来源 / 关键词 / 日期检索并手动抓取</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/public/images/admin/settings-notifications.png" alt="消息通知配置" /></td>
    <td width="50%"><img src="docs/public/images/admin/tasks-custom.png" alt="自定义定时任务" /></td>
  </tr>
  <tr>
    <td align="center"><sub>消息通知：5 大渠道平台卡片分类与逐渠道测试</sub></td>
    <td align="center"><sub>自定义任务：私有上下文、双源行情、去重记忆与多渠道报告</sub></td>
  </tr>
</table>

<details>
<summary>查看更多管理后台截图</summary>

<table>
  <tr>
    <td width="33%"><img src="docs/public/images/admin/settings.png" alt="运行时配置" /></td>
    <td width="33%"><img src="docs/public/images/admin/tasks.png" alt="定时任务" /></td>
    <td width="33%"><img src="docs/public/images/admin/tasks-schedule.png" alt="调度与消息推送编辑器" /></td>
  </tr>
  <tr>
    <td align="center"><sub>运行时配置：7 大分组 31 个配置项独立保存</sub></td>
    <td align="center"><sub>定时任务：自动调度、执行计划与推送状态</sub></td>
    <td align="center"><sub>调度与推送编辑器：周期 + 通知渠道选择</sub></td>
  </tr>
</table>

</details>

| 模块 | 路径 / 入口 | 主要能力 |
| --- | --- | --- |
| **总览 Dashboard** | `/admin/#/dashboard` | 服务健康态势、待处理事项一键下钻、4 张 KPI 卡、今日内容产出板、近 14 次调度心跳、24h / 7d 采集遥测、基础设施态势与外部额度护栏；只读聚合，自动轮询刷新 |
| **实时热点** | `/admin/#/hot-live` | 60+ 平台热榜切换、常用/收藏平台、子分类下拉、强刷与关键词筛选；配置 `OPENAI_API_KEY` 后支持单条热点 AI 解读（可选附带搜索证据，6 小时缓存） |
| **热点历史** | `/admin/#/hot-history` | 按来源、关键词与日期检索已存热榜，支持排序与分页，点标题打开原文；可提交一次「手动抓取」并与定时任务共用执行记录和并发锁 |
| **运行时配置** | 配置 → 运行时配置 | 31 个配置项分 7 组（热榜与缓存 / 每日简报 / 新闻简报 / 共用模型 / X 帖子 / 智能监控 / 消息通知）独立保存，支持「继承启动配置 / 后台覆盖」、密钥只写不读与乐观锁冲突保护；5 大通知渠道支持逐渠道在线测试并内置 SSRF 防护 |
| **部署配置与变更记录** | 配置 → 部署配置 / 变更记录 | 管理 MongoDB / Redis 连接参数并写入 `deployment-settings.json`（测试连接、脱敏、备份 `.bak`，重启生效）；变更记录审计每次保存的版本、时间、操作人与键名，可一键恢复继承 |
| **定时任务与自定义任务** | 定时任务 | 「系统任务 / 自定义任务 / 执行记录」三标签页；系统任务支持分钟/小时/天/周/月执行计划与成功/失败/手动消息推送；自定义任务支持私有上下文、A 股持仓双源行情（东方财富主源 + 腾讯财经备源）、近几天去重与上期摘要连续跟踪 |
| **智能监控** | `/admin/#/monitors` | 侧栏常驻入口，**支持后台在线一键启停**（无需配置 `.env` 或重启）；双源（X 帖子 + 热榜/快讯）AI 条件监控、命中后联网补充背景、按规则合并推送、跨零点静音时段与历史数据只读试跑 |
| **简报工作流** | 简报工作流 | 需 `WORKFLOWS_ENABLED=true` 且 `ADMIN_MODE=manage`；提供栏目列表、7 类节点画布编排、即时校验、实时试跑、运行详情与下架/归档操作 |

> **安全与降级**：管理员凭据仅从 `.env` 读取（scrypt 哈希），会话摘要存 MongoDB，内置 Origin + CSRF 校验、登录限流与 HttpOnly Cookie。`ADMIN_MODE=off` 时管理入口一律 404 且不读库；误开但 MongoDB 不可用时，启动日志与前端 503 文案均会提示。

快速启用（需要 MongoDB）：

```bash
# .env
ADMIN_MODE=manage
ADMIN_USERNAME=admin
ADMIN_PASSWORD=<至少 16 个字符的随机密码>
ADMIN_ORIGIN=http://127.0.0.1:6689
# 生成：openssl rand -base64 48 | tr '+/' '-_' | tr -d '='
ADMIN_SESSION_SECRET=<生成结果>
```

启动后访问 `http://127.0.0.1:6689/admin/`。完整说明见[管理后台使用指南](./docs/guide/admin-console.md)。

---

## 自定义简报工作流

把「找热点 → 核验来源 → AI 提炼 → 生成结构化简报」做成一条可在后台编排、按计划自动执行的流水线，同时交付给人和程序：公开阅读页 `/feeds/{slug}` 与版本化只读 JSON API。

与固定模板的每日简报、新闻简报不同，工作流是**按栏目自定义**的多源流水线：同一实例可并行运行多个栏目，各自拥有取数节点、筛选口径、AI 提示词、输出契约、排期和公开地址；已发布期次不可变且可撤回。默认关闭，需同时满足 `WORKFLOWS_ENABLED=true`、`ADMIN_MODE=read|manage` 与可用 MongoDB。

<table>
  <tr>
    <td width="50%"><img src="docs/public/images/workflows/workflows-list.png" alt="简报工作流列表" /></td>
    <td width="50%"><img src="docs/public/images/workflows/workflow-canvas.png" alt="工作流画布编排" /></td>
  </tr>
  <tr>
    <td align="center"><sub>栏目列表：上线状态、自动排期、最近运行与待处理项</sub></td>
    <td align="center"><sub>画布编排：7 类节点拖拽连线，即时校验与属性面板</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/public/images/workflows/workflow-run.png" alt="运行详情" /></td>
    <td width="50%"><img src="docs/public/images/workflows/workflow-reader.png" alt="公开阅读页" /></td>
  </tr>
  <tr>
    <td align="center"><sub>运行详情：统计窗口、节点漏斗、证据与资源用量</sub></td>
    <td align="center"><sub>公开阅读页：/feeds/{slug}，同源提供版本化 JSON API</sub></td>
  </tr>
</table>

```mermaid
flowchart LR
  A["取数<br/>搜索 / 官网 / 热榜 / 历史"] --> B["证据筛选<br/>去重 · 窗口 · 优先级"]
  B --> C["AI 提炼<br/>字段抽取 + 引用校验"]
  C --> D["行投影<br/>排序 · 截断 · 分组"]
  D --> E["输出契约<br/>JSON Schema + 阅读映射"]
  E --> F["公开交付<br/>/feeds/{slug} · /api/feeds/*"]
```

### 内置模板

| 模板 | 适合场景 | 需要的 Key / 配置 |
| --- | --- | --- |
| **热榜 AI 精选简报**（推荐） | 站内 60+ 热榜筛选 + AI 提炼，开箱即用 | 模型 Key；无需外部搜索 |
| **搜索线索追踪** | 用搜索服务主动发现领域动态 | 模型 + 搜索 Key |
| **官方公告核验追踪** | 搜索后回源已授权官网，核验发布时间与原文链接 | 模型 + 搜索 Key + `WORKFLOWS_OFFICIAL_SOURCES` |
| **多源热榜纯数据聚合** | 零模型消耗合并指定热榜与历史库，默认仅 API | 无（可选开启阅读页） |

### 三步上线与公开交付

```bash
# .env 最小启用配置（后台登录仍需上一节的 ADMIN_* 变量）
WORKFLOWS_ENABLED=true
ADMIN_MODE=manage
MONGODB_URI=mongodb://127.0.0.1:27017/daily-hot-api
```

1. **新建栏目**：在后台「简报工作流」选择模板，填写栏目名、公开 `slug` 与定位；
2. **编排试跑**：在画布配置 7 类节点（网页搜索、官网原文核验、站内热榜、历史热榜快照、证据筛选、AI 提炼、行投影）→ 校验 → **保存执行版本** → **实时试跑**确认输出（默认绕过 30 分钟搜索缓存）；
3. **上线排期**：选择首期并设为 `reader_and_api`（阅读页 + API）或 `api_only`，配置小时/天/周/月排期。系统任务 `workflow-dispatch` 每分钟扫描，支持两阶段预留与崩溃恢复。

公开交付端点（全部响应带 `Cache-Control: no-store`，`/api/feeds/*` 沿用 `ALLOWED_DOMAIN` CORS，**无内建鉴权**，请在网关层限流，见[网关说明](./docs/operations/gateway.md)）：

```text
GET /feeds                              公开目录（reader_and_api 栏目）
GET /feeds/{slug}                       阅读页，?issue= 可固定到某一期
GET /api/feeds/{slug}/v1/schema         公开 JSON Schema
GET /api/feeds/{slug}/v1/latest         最近一期正文（返回 X-Feed-Issue / As-Of / Release / Coverage / Observed-Through 头）
GET /api/feeds/{slug}/v1/status         内容 / 覆盖 / 更新三轴状态与窗口信息
```

- **成本与安全**：栏目日额度（搜索 / 原文 / 模型分项）与单次预算双重限制；官网抓取走 SSRF 客户端 + `WORKFLOWS_OFFICIAL_SOURCES` 白名单，禁止内网、IP 字面量、凭据与查询串；AI 输出必须带引用编号，契约校验不通过不会上线。
- **生命周期与可观测**：期次可撤回，栏目可暂停、下架或归档（曾公开过的栏目不可物理删除，`slug` 永不复用）；每次运行记录节点漏斗、证据、用量与延迟并同步任务中心审计行。

详见[自定义简报工作流指南](./docs/guide/brief-workflow.md)、[技术架构](./docs/development/brief-workflow-architecture.md)、[实施与验收](./docs/development/brief-workflow-implementation.md)及[API 参考](./docs/reference/api.md#自定义简报-feed-公开只读)。

---

## 智能监控

事件驱动的「X 帖子 + 热榜/快讯」双源统一监控引擎：用自然语言定义监控条件（例如追踪马斯克的 SpaceX 实质性动态、突发宏观政策异动或重磅 AI 开源发布），系统对**真正新入库**的内容自动完成粗筛、AI 批量判定、联网背景补充与按规则合并邮件推送。

<table>
  <tr>
    <td width="50%"><img src="docs/public/images/admin/monitors-rules.png" alt="智能监控规则列表" /></td>
    <td width="50%"><img src="docs/public/images/admin/monitors-hits.png" alt="智能监控命中与推送记录" /></td>
  </tr>
  <tr>
    <td align="center"><sub>监控规则：3 套内置模板、开关状态与今日漏斗统计</sub></td>
    <td align="center"><sub>命中与推送：联网背景引用、邮件预览、反馈标记与手动重发</sub></td>
  </tr>
</table>

```mermaid
flowchart LR
  A["新入库内容<br/>X 帖子 · 热榜/快讯"] --> B["Stage 0<br/>内存粗筛"]
  B --> C["Stage 1<br/>AI 批量判定"]
  C --> D["Stage 2<br/>命中联网补背景"]
  D --> E["Stage 3<br/>按规则合并 · 静音顺延"]
  E --> F["邮件等多渠道推送"]
```

### 内置模板

| 模板 | 适用场景 | 默认数据源 |
| --- | --- | --- |
| **X 人物专题追踪** | 追踪指定 X 账号（如马斯克）的原创与引用帖实质进展 | X 帖子（含引用原文） |
| **财经快讯突发异动** | 捕捉央行利率、宏观政策、关税变动与重大突发事件 | 财联社 / 金十 / 华尔街见闻 |
| **科技 / AI 重大发布** | 追踪前沿大模型发布、重磅开源项目与重要定价变化 | 36氪 / Hacker News / GitHub |

- **在线一键启停**：无需修改 `.env` 或重启服务，登录管理后台进入左侧 **「智能监控」**（`/admin/#/monitors`）点击「立即启用智能监控」，或在「配置 → 运行时配置 → 智能监控」切换 `MONITORS_ENABLED`（直接复用现有 `OPENAI_*` / `AI_MODEL`、`TAVILY_*` / `DEEPSEEK_SEARCH_*` 与通知渠道，零新增密钥）。
- **成本与噪声护栏**：X 账号首次同步回填不触发；单次 AI 调用最多打包 10 条候选（未命中零搜索开销）；搜索结果缓存 15 分钟且失败自动降级；支持全局 + 单规则两级日配额上限。
- **合并邮件与静音时段**：按规则各自合并（默认 15 分钟或满 10 条提前发）并在顶部生成「本批动态总览」；支持跨零点静音时段（如 `23:00–07:30`），静音期间照常分析入库并顺延为晨间监控汇总（可选高紧急度突破静音）。
- **只读试跑与闭环反馈**：编辑器内置 **「历史数据试跑」**（使用库内真实 X 帖子与热榜预览粗筛、AI、联网背景与 HTML 邮件，不落库不发信）；命中列表支持准确/误报反馈与单条/整批手动重发。

详见[智能监控使用指南](./docs/guide/monitors.md)与[智能监控模块设计](./docs/development/monitors.md)。

---

## X 帖子监控

按 X 用户名浏览公开账号最近的帖子。管理员在后台维护监控名单和同步频率；帖子由定时任务增量拉取并存入 MongoDB，访客只读本地存档，不消耗供应商额度。默认关闭（`X_POSTS_ENABLED=false`），采集需要 [SocialData](https://socialdata.tools) API Key。

![X 帖子浏览](docs/public/images/admin/x-posts-archive.png)

- **访客读取**：`/x-posts` 页面与 `GET /api/x-posts/accounts`、`GET /api/x-posts/accounts/:username/posts`，支持按帖子时间分页。
- **增量同步**：每个账号独立间隔（默认 30 分钟），按帖子 ID 幂等写入并存档引用帖快照；定时与手动同步共用全局任务锁。
- **账号管理**：`ADMIN_MODE=manage` 时可在后台试查、添加、停用或删除监控账号（删除后停止同步并从名单与访客页移除，已存帖子保留且支持重新添加）；改名、受保护或冲突时自动暂停待人工复核。
- **费用控制**：所有供应商调用共享 MongoDB 日请求额度（默认 600 次，北京时间零点重置），后台展示今日用量与费用估算。

相关变量：`X_POSTS_ENABLED`、`SOCIALDATA_API_KEY`、`SOCIALDATA_TIMEOUT_MS`、`X_POSTS_DAILY_REQUEST_LIMIT`（均支持后台运行时覆盖）。详见[X 帖子模块设计](./docs/development/x-posts-design.md)。

---

## API 速览

| 模块 | 接口示例 | 说明 |
| --- | --- | --- |
| **实时热榜** | `GET /hot-lists/all`<br>`GET /hot-lists/{sourceName}?type=1&noCache=false` | 查看全部可用数据源，或获取指定平台热榜（可选 `noCache`、`type`） |
| **历史热点** | `GET /api/history/search?source=zhihu&keyword=AI&page=1&limit=10` | 按来源、关键词、日期范围分页检索已存热点 |
| **抓取调度** | `GET /api/scheduler/status`<br>`POST /api/scheduler/trigger` | 查看抓取调度状态，或手动触发一次抓取任务 |
| **AI 每日简报** | `GET /api/briefs/latest`<br>`GET /api/briefs/:date`<br>`GET /api/briefs/statistics/stocks`<br>`POST /api/briefs/generate` | 产业与 A 股关联分析简报；`includeDebug=true` 返回原始输入与搜索证据 |
| **通用新闻简报** | `GET /api/news-briefs/categories`<br>`GET /api/news-briefs/digest`<br>`GET /api/news-briefs/latest?category=tech` | 多板块（财经 / 综合 / 科技 / 体育）统一结构新闻条目与聚合读取 |
| **自定义简报 Feed** | `GET /feeds` · `GET /feeds/{slug}`<br>`GET /api/feeds/{slug}/v1/{schema,latest,status}` | 工作流公开阅读页与版本化只读 JSON API |
| **X 帖子监控** | `GET /x-posts`<br>`GET /api/x-posts/accounts`<br>`GET /api/x-posts/accounts/:username/posts` | 公开监控账号目录与已归档帖子分页查询 |
| **健康检查** | `GET /health`<br>`GET /ready` | 存活与就绪状态探测 |

```bash
# 获取全部可用来源
curl http://localhost:6689/hot-lists/all

# 获取知乎热榜前 10 条
curl 'http://localhost:6689/hot-lists/zhihu?limit=10'

# 获取最新 AI 每日简报
curl http://localhost:6689/api/briefs/latest
```

完整接口定义、请求参数与响应结构见[API 参考文档](./docs/reference/api.md)。

---

## 支持的数据源

当前已内置并自动注册 **70 个数据源**（以 `GET /hot-lists/all` 实时返回为准）：

<details>
<summary>查看全部 70 个支持平台</summary>

| 图标 | 站点名称 | 类型 | 数据源 ID |
|:----:|----------|------|-----------|
| <img src="https://www.google.com/s2/favicons?domain=36kr.com&sz=32" width="20" height="20" alt="" /> | 36氪 | 热榜 | `36kr` |
| <img src="https://www.google.com/s2/favicons?domain=51cto.com&sz=32" width="20" height="20" alt="" /> | 51CTO | 热榜 | `51cto` |
| <img src="https://www.google.com/s2/favicons?domain=52pojie.cn&sz=32" width="20" height="20" alt="" /> | 吾爱破解 | 热榜 | `52pojie` |
| <img src="https://www.google.com/s2/favicons?domain=acfun.cn&sz=32" width="20" height="20" alt="" /> | AcFun | 排行榜 | `acfun` |
| <img src="https://www.google.com/s2/favicons?domain=apps.apple.com&sz=32" width="20" height="20" alt="" /> | App Store | 排行榜 | `app-store` |
| <img src="https://www.google.com/s2/favicons?domain=baidu.com&sz=32" width="20" height="20" alt="" /> | 百度 | 热榜 | `baidu` |
| <img src="https://www.google.com/s2/favicons?domain=bilibili.com&sz=32" width="20" height="20" alt="" /> | 哔哩哔哩 | 热榜 | `bilibili` |
| <img src="https://www.google.com/s2/favicons?domain=caixin.com&sz=32" width="20" height="20" alt="" /> | 财新网 | 排行榜 | `caixin` |
| <img src="https://www.google.com/s2/favicons?domain=cls.cn&sz=32" width="20" height="20" alt="" /> | 财联社 | 头条 | `cls` |
| <img src="https://www.google.com/s2/favicons?domain=coolapk.com&sz=32" width="20" height="20" alt="" /> | 酷安 | 热榜 | `coolapk` |
| <img src="https://www.google.com/s2/favicons?domain=csdn.net&sz=32" width="20" height="20" alt="" /> | CSDN | 排行榜 | `csdn` |
| <img src="https://www.google.com/s2/favicons?domain=dgtle.com&sz=32" width="20" height="20" alt="" /> | 数字尾巴 | 热门文章 | `dgtle` |
| <img src="https://www.google.com/s2/favicons?domain=douyin.com&sz=32" width="20" height="20" alt="" /> | 抖音 | 热榜 | `douyin` |
| <img src="https://www.google.com/s2/favicons?domain=douban.com&sz=32" width="20" height="20" alt="" /> | 豆瓣讨论 | 讨论精选 | `douban-group` |
| <img src="https://www.google.com/s2/favicons?domain=douban.com&sz=32" width="20" height="20" alt="" /> | 豆瓣电影 | 新片榜 | `douban-movie` |
| <img src="https://www.google.com/s2/favicons?domain=eastmoney.com&sz=32" width="20" height="20" alt="" /> | 东方财富 | 热点 | `eastmoney` |
| <img src="https://www.google.com/s2/favicons?domain=eastmoney.com&sz=32" width="20" height="20" alt="" /> | 东方财富热股排行 | 财经 | `eastmoney-stock` |
| <img src="https://www.google.com/s2/favicons?domain=geekpark.net&sz=32" width="20" height="20" alt="" /> | 极客公园 | 热门文章 | `geekpark` |
| <img src="https://www.google.com/s2/favicons?domain=gelonghui.com&sz=32" width="20" height="20" alt="" /> | 格隆汇 | 财经 | `gelonghui` |
| <img src="https://www.google.com/s2/favicons?domain=github.com&sz=32" width="20" height="20" alt="" /> | GitHub | 趋势 | `github` |
| <img src="https://www.google.com/s2/favicons?domain=trends.google.com&sz=32" width="20" height="20" alt="" /> | Google Trends | 热搜趋势 | `google-trends` |
| <img src="https://www.google.com/s2/favicons?domain=guokr.com&sz=32" width="20" height="20" alt="" /> | 果壳 | 热门文章 | `guokr` |
| <img src="https://www.google.com/s2/favicons?domain=news.ycombinator.com&sz=32" width="20" height="20" alt="" /> | Hacker News | Popular | `hackernews` |
| <img src="https://www.google.com/s2/favicons?domain=hellogithub.com&sz=32" width="20" height="20" alt="" /> | HelloGitHub | 热门仓库 | `hellogithub` |
| <img src="https://www.google.com/s2/favicons?domain=baike.baidu.com&sz=32" width="20" height="20" alt="" /> | 历史上的今天 | 历史 | `history` |
| <img src="https://www.google.com/s2/favicons?domain=miyoushe.com&sz=32" width="20" height="20" alt="" /> | 崩坏3 | 最新动态 | `honkai` |
| <img src="https://www.google.com/s2/favicons?domain=hostloc.com&sz=32" width="20" height="20" alt="" /> | 全球主机交流论坛 | 最新动态 | `hostloc` |
| <img src="https://www.google.com/s2/favicons?domain=huggingface.co&sz=32" width="20" height="20" alt="" /> | Hugging Face | Trending Models | `huggingface` |
| <img src="https://www.google.com/s2/favicons?domain=hupu.com&sz=32" width="20" height="20" alt="" /> | 虎扑 | 步行街热帖 | `hupu` |
| <img src="https://www.google.com/s2/favicons?domain=huxiu.com&sz=32" width="20" height="20" alt="" /> | 虎嗅 | 24小时 | `huxiu` |
| <img src="https://www.google.com/s2/favicons?domain=ifanr.com&sz=32" width="20" height="20" alt="" /> | 爱范儿 | 快讯 | `ifanr` |
| <img src="https://www.google.com/s2/favicons?domain=ithome.com&sz=32" width="20" height="20" alt="" /> | IT之家 | 热榜 | `ithome` |
| <img src="https://www.google.com/s2/favicons?domain=ithome.com&sz=32" width="20" height="20" alt="" /> | IT之家「喜加一」 | 最新动态 | `ithome-xijiayi` |
| <img src="https://www.google.com/s2/favicons?domain=jd.com&sz=32" width="20" height="20" alt="" /> | 京东 | 热销总榜 | `jd` |
| <img src="https://www.google.com/s2/favicons?domain=jianshu.com&sz=32" width="20" height="20" alt="" /> | 简书 | 热门推荐 | `jianshu` |
| <img src="https://www.google.com/s2/favicons?domain=jin10.com&sz=32" width="20" height="20" alt="" /> | 金十数据 | 推荐榜 | `jin10` |
| <img src="https://www.google.com/s2/favicons?domain=juejin.cn&sz=32" width="20" height="20" alt="" /> | 掘金 | 热榜 | `juejin` |
| <img src="https://www.google.com/s2/favicons?domain=kuaishou.com&sz=32" width="20" height="20" alt="" /> | 快手 | 热榜 | `kuaishou` |
| <img src="https://www.google.com/s2/favicons?domain=linux.do&sz=32" width="20" height="20" alt="" /> | Linux.do | 热门文章 | `linuxdo` |
| <img src="https://www.google.com/s2/favicons?domain=lol.qq.com&sz=32" width="20" height="20" alt="" /> | 英雄联盟 | 更新公告 | `lol` |
| <img src="https://www.google.com/s2/favicons?domain=maoyan.com&sz=32" width="20" height="20" alt="" /> | 猫眼电影 | 实时票房榜 | `maoyan` |
| <img src="https://www.google.com/s2/favicons?domain=miyoushe.com&sz=32" width="20" height="20" alt="" /> | 米游社 | 最新动态 | `miyoushe` |
| <img src="https://www.google.com/s2/favicons?domain=music.163.com&sz=32" width="20" height="20" alt="" /> | 网易云音乐 | 热歌榜 | `netease-music` |
| <img src="https://www.google.com/s2/favicons?domain=163.com&sz=32" width="20" height="20" alt="" /> | 网易新闻 | 热点榜 | `netease-news` |
| <img src="https://www.google.com/s2/favicons?domain=ngabbs.com&sz=32" width="20" height="20" alt="" /> | NGA | 论坛热帖 | `ngabbs` |
| <img src="https://www.google.com/s2/favicons?domain=nodeseek.com&sz=32" width="20" height="20" alt="" /> | NodeSeek | 最新 | `nodeseek` |
| <img src="https://www.google.com/s2/favicons?domain=nytimes.com&sz=32" width="20" height="20" alt="" /> | 纽约时报 | 新闻 | `nytimes` |
| <img src="https://www.google.com/s2/favicons?domain=producthunt.com&sz=32" width="20" height="20" alt="" /> | Product Hunt | Feed | `producthunt` |
| <img src="https://www.google.com/s2/favicons?domain=y.qq.com&sz=32" width="20" height="20" alt="" /> | QQ 音乐 | 热歌榜 | `qq-music` |
| <img src="https://www.google.com/s2/favicons?domain=qq.com&sz=32" width="20" height="20" alt="" /> | 腾讯新闻 | 热点榜 | `qq-news` |
| <img src="https://www.google.com/s2/favicons?domain=sina.cn&sz=32" width="20" height="20" alt="" /> | 新浪网 | 热榜 | `sina` |
| <img src="https://www.google.com/s2/favicons?domain=sina.cn&sz=32" width="20" height="20" alt="" /> | 新浪新闻 | 榜单 | `sina-news` |
| <img src="https://www.google.com/s2/favicons?domain=smzdm.com&sz=32" width="20" height="20" alt="" /> | 什么值得买 | 热门榜 | `smzdm` |
| <img src="https://www.google.com/s2/favicons?domain=sspai.com&sz=32" width="20" height="20" alt="" /> | 少数派 | 热榜 | `sspai` |
| <img src="https://www.google.com/s2/favicons?domain=miyoushe.com&sz=32" width="20" height="20" alt="" /> | 崩坏：星穹铁道 | 最新动态 | `starrail` |
| <img src="https://www.google.com/s2/favicons?domain=taobao.com&sz=32" width="20" height="20" alt="" /> | 淘宝 | 首页好货 | `taobao` |
| <img src="https://www.google.com/s2/favicons?domain=thepaper.cn&sz=32" width="20" height="20" alt="" /> | 澎湃新闻 | 热榜 | `thepaper` |
| <img src="https://www.google.com/s2/favicons?domain=tieba.baidu.com&sz=32" width="20" height="20" alt="" /> | 百度贴吧 | 热议榜 | `tieba` |
| <img src="https://www.google.com/s2/favicons?domain=10jqka.com.cn&sz=32" width="20" height="20" alt="" /> | 同花顺财经 | 财经 | `tonghuashun` |
| <img src="https://www.google.com/s2/favicons?domain=toutiao.com&sz=32" width="20" height="20" alt="" /> | 今日头条 | 热榜 | `toutiao` |
| <img src="https://www.google.com/s2/favicons?domain=v2ex.com&sz=32" width="20" height="20" alt="" /> | V2EX | 主题榜 | `v2ex` |
| <img src="https://www.google.com/s2/favicons?domain=wallstreetcn.com&sz=32" width="20" height="20" alt="" /> | 华尔街见闻 | 热门文章 | `wallstreet` |
| <img src="https://www.google.com/s2/favicons?domain=nmc.cn&sz=32" width="20" height="20" alt="" /> | 中央气象台 | 气象预警 | `weatheralarm` |
| <img src="https://www.google.com/s2/favicons?domain=weibo.com&sz=32" width="20" height="20" alt="" /> | 微博 | 热搜榜 | `weibo` |
| <img src="https://www.google.com/s2/favicons?domain=weread.qq.com&sz=32" width="20" height="20" alt="" /> | 微信读书 | 排行榜 | `weread` |
| <img src="https://www.google.com/s2/favicons?domain=eet-china.com&sz=32" width="20" height="20" alt="" /> | 芯语 | 最新 | `xinyu` |
| <img src="https://www.google.com/s2/favicons?domain=yicai.com&sz=32" width="20" height="20" alt="" /> | 第一财经 | 头条 | `yicai` |
| <img src="https://www.google.com/s2/favicons?domain=yystv.cn&sz=32" width="20" height="20" alt="" /> | 游研社 | 全部文章 | `yystv` |
| <img src="https://www.google.com/s2/favicons?domain=zhihu.com&sz=32" width="20" height="20" alt="" /> | 知乎 | 热榜 | `zhihu` |
| <img src="https://www.google.com/s2/favicons?domain=daily.zhihu.com&sz=32" width="20" height="20" alt="" /> | 知乎日报 | 推荐榜 | `zhihu-daily` |

</details>

> 备注：`linuxdo` 在官方周榜失败时回退至社区镜像热门话题；`producthunt` 基于官方 Atom 订阅（条目省略 `hot`）。专属查询参数详见[来源说明](./docs/guide/hot-lists.md#获取指定来源)。

---

## 环境变量与技术栈

### 核心环境变量

| 变量名 | 描述 | 默认值 |
| --- | --- | --- |
| `PORT` | 服务端口 | `6689` |
| `REDIS_HOST` | Redis 主机 | `localhost` |
| `REDIS_PORT` | Redis 端口 | `6379` |
| `REDIS_PASSWORD` | Redis 密码 | `` |
| `CACHE_TTL` | 缓存过期时间（秒） | `3600` |
| `MONGODB_URI` | MongoDB 连接串，`NODE_ENV=production` 时必填（镜像与 PM2 均默认启用），缺失会启动失败 | `` |
| `SCHEDULER_AUTO_START` | 是否自动启动定时抓取任务 | `false` |
| `SCHEDULER_CRON_EXPRESSION` | 定时抓取任务 Cron 表达式 | `0 */12 * * *` |

完整变量（简报、模型、搜索、管理后台、工作流、X 帖子、通知等）见 [`.env.example`](./.env.example) 与[环境变量参考](./docs/reference/environment-variables.md)。

### 技术栈

- **服务端**：Node.js >= 24 · NestJS 11 · TypeScript
- **管理后台**：React + Vite（`apps/admin-web/`，随主包打包到 `dist/admin-web/`）
- **存储与缓存**：MongoDB (Mongoose) · Redis（可选，缺失时自动降级内存缓存）
- **AI 与检索**：OpenAI 兼容 SDK · Tavily / DeepSeek Search API

### 添加新的热榜数据源

数据源基于 NestJS `DiscoveryModule` 动态注册：在 `src/host-lists/sources/` 下新建实现 `HotListSource` 并加上 `@HotSource` 装饰器的类，再于 `hot-lists.module.ts` 引入即可（完整步骤见[添加热榜源](./docs/development/add-hot-source.md)）：

```typescript
@Injectable()
@HotSource({
  name: 'sourceName',
  title: '示例热榜',
  type: '热榜',
  link: 'https://example.com',
})
export class ExampleSource implements HotListSource {
  async getList(options: GetListOptions = {}, noCache?: boolean): Promise<HotListGetListResponse[]> {
    // 实现获取数据的逻辑
  }
}
```

### 文档导航

| 主题 | 文档链接 |
| --- | --- |
| 快速开始与配置 | [快速开始](./docs/guide/getting-started.md) · [环境配置](./docs/guide/configuration.md) · [环境变量参考](./docs/reference/environment-variables.md) |
| API 与简报 | [API 参考](./docs/reference/api.md) · [AI 每日简报](./docs/guide/daily-brief.md) · [通用新闻简报](./docs/guide/news-brief.md) |
| 历史与调度 | [历史热点](./docs/guide/history.md) · [定时任务](./docs/guide/scheduler.md) · [智能监控](./docs/guide/monitors.md) |
| 架构与开发 | [系统架构](./docs/development/architecture.md) · [管理后台设计](./docs/development/admin-console-design.md) · [智能监控模块](./docs/development/monitors.md) · [消息通知模块](./docs/development/notifications.md) · [自定义定时任务](./docs/development/custom-tasks.md) |
| 部署与运维 | [Docker 部署](./docs/operations/docker.md) · [PM2 部署](./docs/operations/pm2.md) · [故障排查](./docs/operations/troubleshooting.md) |

---

## 免责声明

- 本项目提供的 `API` 仅供开发者进行技术研究和开发测试使用。使用该 `API` 获取的信息仅供参考，不代表本项目对信息的准确性、可靠性、合法性、完整性作出任何承诺或保证。本项目不对任何因使用该 `API` 获取信息而导致的任何直接或间接损失负责。本项目保留随时更改 `API` 接口地址、接口协议、接口参数及其他相关内容的权利。本项目对使用者使用 `API` 的行为不承担任何直接或间接的法律责任
- 本项目并未与相关信息提供方建立任何关联或合作关系，获取的信息均来自公开渠道，如因使用该 `API` 获取信息而产生的任何法律责任，由使用者自行承担
- 本项目对使用 `API` 获取的信息进行了最大限度的筛选和整理，但不保证信息的准确性和完整性。使用 `API` 获取信息时，请务必自行核实信息的真实性和可靠性，谨慎处理相关事项
- 本项目保留对 `API` 的随时更改、停用、限制使用等措施的权利。任何因使用本 `API` 产生的损失，本项目不负担任何赔偿和责任

## 鸣谢

部分数据源来自 https://github.com/imsyy/DailyHotApi 。

## 许可证

[MIT](./LICENSE)

---

## Star History

<a href="https://www.star-history.com/#HelTi/daily-hot-api&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=HelTi/daily-hot-api&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=HelTi/daily-hot-api&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=HelTi/daily-hot-api&type=Date" width="100%" />
  </picture>
</a>

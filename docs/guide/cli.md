# 命令行工具（CLI）

npm 包 `@ttkit/daily-hot-api` 提供一个命令名为 `daily-hot-api` 的 CLI，可以在任意目录启动热点聚合服务，并用命令停止、重启、查看状态和日志。适合本机开发、单机部署和快速验证；生产部署仍推荐 [PM2](/operations/pm2) 或 [Docker](/operations/docker)（注意调度器是进程内实现，多实例部署需先解决调度与锁问题）。

## 环境要求

- Node.js 24 或更高版本（CLI 直接复用已构建的 `dist` 产物）
- 服务依赖的 MongoDB / Redis 配置，见[环境变量参考](/reference/environment-variables)

## 安装

包已发布到 npm：**包名 `@ttkit/daily-hot-api`，命令名 `daily-hot-api`**。

```bash
# 全局安装（推荐，之后可直接运行 daily-hot-api）
npm install -g @ttkit/daily-hot-api

# 检查安装
daily-hot-api --version
daily-hot-api --help
```

不想全局安装时可以用 `npx`：

```bash
npx @ttkit/daily-hot-api --help
```

::: tip
`npx` 每次可能重新解析并临时安装包，长期使用建议 `npm install -g`。安装后命令名是 `daily-hot-api`（不是包名）。
:::

## 准备配置

CLI 会按下面的顺序读取 `.env` 配置文件，先找到哪个就用哪个：

1. `--config <路径>`（推荐）
2. 环境变量 `DAILY_HOT_API_ENV_FILE`
3. 当前工作目录的 `.env`
4. 状态目录下的 `.env`（默认 `~/.daily-hot-api/.env`）

最常见的用法是在一个空目录里准备配置，然后从该目录启动：

```bash
mkdir -p ~/daily-hot-api-run && cd ~/daily-hot-api-run
cp "$(npm root -g)/@ttkit/daily-hot-api/.env.example" .env
# 按需修改 .env 中的 MONGODB_URI、REDIS_HOST、PORT 等
```

也可以把任意路径的配置文件传给 CLI：

```bash
daily-hot-api --config /etc/daily-hot-api/prod.env
```

端口优先级：`--port` > 配置文件/环境变量 `PORT` > `6689`。
监听地址优先级：`--host` > 配置文件/环境变量 `HOST` > `0.0.0.0`。

::: tip 只给本机用就绑定回环地址
默认 `0.0.0.0` 会监听所有网卡，局域网内任何机器都能访问。本机开发或只通过反向代理暴露时，建议设 `HOST=127.0.0.1`（或 `--host 127.0.0.1`）。
:::

::: warning 不要使用 `--env-file`
`--env-file` 是 Node.js 自身的命令行参数。Node 会抢先解析它，文件不存在时直接以退出码 9 失败，CLI 来不及给出友好提示。请统一使用 `--config`。
:::

### 管理模式：`--config` 同时决定管理员凭据来源

`ADMIN_MODE` 本身也**只从 CLI 实际选中的配置文件读取**（文件缺省或留空即 `off`，父进程导出的同名变量不生效）；`ADMIN_MODE=manage` 时，管理员账号和密码**只从 CLI 实际选中的配置文件里读取**（即上面 1–4 的解析结果，由服务端 `bootstrap({ envFile })` 直接解析该文件），进程环境变量里的 `ADMIN_USERNAME` / `ADMIN_PASSWORD` 不生效。因此用 systemd、PM2 或容器包装 CLI 时，要把 `--config`（或 `DAILY_HOT_API_ENV_FILE`）显式指向含凭据的那份文件：

```bash
daily-hot-api start -d --config /etc/daily-hot-api/prod.env
```

- 没传 `--config` 时，CLI 会按顺序回退到 `DAILY_HOT_API_ENV_FILE`、当前工作目录 `.env`、状态目录 `.env`，**实际选中的那份文件**就是凭据来源。
- `restart` 默认沿用上次记录的配置文件；换文件请显式传 `--config`。
- 直接 `node dist/main.js` 启动（不走 CLI）时没有 CLI 上下文，凭据加载器回退到工作目录的 `.env`。
- `ADMIN_MODE=read` 只读取后台覆盖、不开放管理入口，不需要管理员凭据；`off`/`read` 下 `ADMIN_ORIGIN`、`ADMIN_SESSION_SECRET` 也可以留空。
- 修改账号、密码或会话密钥后要重启所有管理实例。配置文件缺失或字段非法时，`manage` 会在监听端口前启动失败（错误只列字段名）。

完整的后台开发、部署、验证与回退说明见[管理后台与运行时配置](../development/admin-console.md)。

## 启动服务

### 前台启动

在控制台直接运行 `daily-hot-api`（等价于 `daily-hot-api start`），日志输出到当前终端，`Ctrl+C` 停止：

```bash
# 使用当前目录的 .env，端口默认 6689
daily-hot-api

# 指定端口和配置文件
daily-hot-api -p 6699 --config ./prod.env

# 只监听回环地址
daily-hot-api -p 6699 --host 127.0.0.1
```

### 后台启动

加 `-d` / `--daemon`，命令会在确认端口监听且 `/health` 可访问后返回，服务继续在后台运行：

```bash
daily-hot-api start -d
daily-hot-api start -d --port 6699 --config ./prod.env
daily-hot-api start -d --host 127.0.0.1
```

成功后输出后台进程 PID、日志文件位置和停止命令：

```text
[daily-hot-api] 热点服务已在后台启动: http://127.0.0.1:6699（监听 0.0.0.0）
  PID: 51234
  日志: /Users/you/.daily-hot-api/logs/daily-hot-api.log
```

后台启动最多等待 60 秒就绪；如果进程提前退出或超时，命令会打印日志尾部并以非 0 退出码结束，便于直接定位配置问题。

## 查看状态

```bash
daily-hot-api status
```

```text
[daily-hot-api] 热点服务运行中
  PID: 51234
  监听: 0.0.0.0:6699
  地址: http://127.0.0.1:6699
  模式: 后台 (daemon)
  启动时间: 2026-10-31T04:10:00.305Z（已运行 2 分钟）
  健康检查: ok
  配置文件: /Users/you/daily-hot-api-run/.env
  运行目录: /Users/you/daily-hot-api-run
  日志文件: /Users/you/.daily-hot-api/logs/daily-hot-api.log
```

脚本里可以加 `--json` 获取结构化输出：

```bash
daily-hot-api status --json
```

服务未运行时 `status` 以退出码 `3` 结束，方便在脚本里做判断。

## 停止服务

前台、后台启动的服务都可以从任意终端停止：

```bash
daily-hot-api stop
```

停止流程：读取状态目录里记录的 PID → 发送 `SIGTERM` 等待优雅退出（默认 10 秒）→ 超时后发送 `SIGKILL`。服务本来就没有运行时命令仍然返回 0（幂等），适合放进部署脚本。

```bash
# 自定义等待时间
daily-hot-api stop --timeout 20

# 跳过校验，立即 SIGKILL
daily-hot-api stop --force

# JSON 输出，方便脚本消费
daily-hot-api stop --json
```

停止前 CLI 会尽量用 `ps` 校验 PID 是否仍属于 `daily-hot-api`，避免系统复用 PID 后误杀其他进程。校验只认状态文件里记录的启动入口和本包的 `bin` / `dist` 入口路径，不会因为命令行里出现 `daily-hot-api` 字样（仓库目录、状态目录、日志路径都含这个名字）就误判。如果 PID 存活但无法确认属于本服务，CLI 会跳过停止并保留状态文件，此时可执行 `daily-hot-api stop --force` 强制终止并清理状态。在无法读取进程信息的环境（例如受限沙箱、部分 Windows 环境）会退化为按状态文件记录的 PID 执行。

## 重启服务

```bash
# 沿用上一次的端口、配置文件和运行模式
daily-hot-api restart

# 强制重启为后台模式
daily-hot-api restart -d

# 强制重启为前台模式（命令会占住当前终端）
daily-hot-api restart --foreground

# 同时换端口/监听地址/配置文件
daily-hot-api restart -d --port 6699 --host 127.0.0.1 --config ./prod.env
```

服务未在运行时，`restart` 等价于 `start`。旧实例停止失败时（例如 PID 无法确认），`restart` 会直接中止并保留旧实例，不会继续启动新进程。

## 查看日志

后台模式的标准输出和错误都写入状态目录下的日志文件：

```bash
# 最后 50 行
daily-hot-api logs

# 最后 200 行
daily-hot-api logs -n 200

# 持续跟踪新增内容，Ctrl+C 退出
daily-hot-api logs -f

# 清空日志文件（不能与 -f 同用）
daily-hot-api logs --clear
```

前台模式的日志直接打印在启动终端，不会写入日志文件。

### 日志轮转

后台进程直接继承日志文件的 fd，运行期间无法安全地切换文件，因此轮转发生在**每次 `start -d` 打开日志之前**：当前日志超过 10 MB 时顺移为 `daily-hot-api.log.1`，最多保留 3 份（`.1` ~ `.3`），更旧的删除。长时间运行想立刻回收空间用 `logs --clear`（原地清空，不影响后台进程继续写入）。

## 状态目录

CLI 把运行状态和后台日志保存在状态目录，默认 `~/.daily-hot-api`：

```text
~/.daily-hot-api/
  daily-hot-api.json       # PID、端口、监听地址、模式、启动时间等运行状态
  logs/
    daily-hot-api.log      # 后台模式日志
    daily-hot-api.log.1    # 轮转后的历史日志（最多 .1 ~ .3）
```

可以用 `DAILY_HOT_API_HOME` 环境变量或 `--home` 指定其他目录。需要同时运行多个实例时，用不同的 `--home` 和端口隔离：

```bash
daily-hot-api start -d -p 6699 --home ~/.daily-hot-api-6699
daily-hot-api start -d -p 6698 --home ~/.daily-hot-api-6698
daily-hot-api --home ~/.daily-hot-api-6699 status
```

## 命令与选项

| 命令 | 说明 |
| --- | --- |
| `daily-hot-api` / `daily-hot-api start` | 在前台启动服务 |
| `daily-hot-api start -d` | 在后台启动服务 |
| `daily-hot-api stop` | 停止服务 |
| `daily-hot-api status` | 查看服务状态；未运行退出码 3 |
| `daily-hot-api restart` | 重启服务 |
| `daily-hot-api logs [-f]` | 查看/跟踪后台日志 |
| `daily-hot-api logs --clear` | 清空后台日志文件 |
| `daily-hot-api help [命令]` | 查看帮助 |
| `daily-hot-api --version` | 查看版本 |

| 选项 | 适用命令 | 说明 |
| --- | --- | --- |
| `-p, --port <端口>` | start / restart | 覆盖监听端口 |
| `--host <地址>` | start / restart | 覆盖监听地址，默认 `0.0.0.0` |
| `-d, --daemon` | start / restart | 后台运行 |
| `--foreground` | restart | 重启为前台模式 |
| `--config <路径>` | start / restart | 指定 `.env` 配置文件 |
| `--home <目录>` | start / stop / status / restart / logs | 指定状态目录 |
| `--timeout <秒>` | stop / restart | 等待进程退出的超时，默认 10 |
| `--force` | stop / restart | 跳过 PID 校验并立即 SIGKILL |
| `--json` | status / stop | JSON 输出 |
| `-n, --lines <行数>` | logs | 显示最后 N 行，默认 50 |
| `-f, --follow` | logs | 持续跟踪日志 |
| `--clear` | logs | 清空日志文件（不能与 `-f` 同用） |
| `-h, --help` | 全部 | 查看帮助 |
| `-v, --version` | 全部 | 查看版本 |

## CLI 相关环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `6689` | 服务端口；CLI 和服务都会读取，用于启动前端口检查和实际监听 |
| `HOST` | `0.0.0.0` | 监听地址；CLI 和服务都会读取，端口检查与健康检查也按它选择探测地址 |
| `DAILY_HOT_API_HOME` | `~/.daily-hot-api` | 运行状态和日志目录 |
| `DAILY_HOT_API_ENV_FILE` | 空 | 显式指定 `.env` 文件，等价于 `--config` |

服务本身的环境变量（Redis、MongoDB、简报、AI 等）见[环境变量参考](/reference/environment-variables)。

## 退出码

| 退出码 | 含义 |
| --- | --- |
| `0` | 成功；`stop` 时服务本来未运行也算成功 |
| `1` | 运行错误：配置错误、启动失败、停止失败等 |
| `2` | 参数或用法错误 |
| `3` | `status` 专用：服务未在运行 |

前台模式被 `SIGTERM`（`kill` 默认）或 `SIGINT`（`Ctrl+C`）中断时，进程会按 shell 惯例以 `143` 或 `130` 退出——这是 Nest 执行完优雅关闭钩子后重新抛出信号的行为，状态文件会正常清理。`kill -9` 不会执行清理，但下次 `status`/`start`/`stop` 会自动识别并清理过期状态文件。脚本里判断服务是否在运行请使用 `status` 的退出码，不要把 130/143 当成启动失败。

## 与 PM2 / Docker 的关系

CLI 管理的是自己启动的进程（通过状态目录里的 PID），不会接管 PM2 或 Docker 里的实例：

- 用 PM2 部署时继续使用 `pm2 start ecosystem.config.cjs`，不要再用 `daily-hot-api start` 启动同一端口。
- Docker 部署使用容器自身的重启策略和 `docker stop`。
- CLI 的 `stop` 找不到状态文件时会提示「未在运行」，不会误杀其他部署方式启动的服务。

## 发布到 npm（维护者）

当前发版目标为 `0.12.2`（智能监控拆分二级菜单、重构规则编辑器并新增「一句话 AI 帮我填规则草稿」，优化管理后台顶栏在线文档入口与侧栏系统配置导航；npm 最新发布为 `0.12.1`，Agent Skill 的 `CLI_PIN` / `cli-version` 暂时保持 `0.7.0`，待新版本在 npmjs 确认可安装后再升级）。发布新版本前先确认版本号，并合并到 `main`：

```bash
npm version patch --no-git-tag-version  # 次版本或主版本改用 minor 或 major
```

最近几个版本的变更：

- `0.12.2`：优化**智能监控菜单层级与规则创建体验**，新增**「一句话 AI 帮我填规则草稿」**，并调整**管理后台全局导航**——智能监控从单页 Tabs 拆分为左侧边栏可折叠二级菜单（`/monitors/rules`、`/monitors/hits`、`/monitors/settings`，规则编辑页迁移至 `/monitors/rules/:id`，旧 `/monitors` 及 `?tab=` 自动重定向兼容）；重构监控规则编辑器（场景模板卡 + 核心 3 步 + 4 组默认折叠高级设置 + 右侧粘性实时人话预览与体检侧栏 + 右侧历史数据试跑大抽屉），补充常用热榜组合预设、AI 触发条件范例芯片、未配置渠道禁选提示与校验错误自动展开折叠面板；新增管理端写接口 `POST /api/admin/monitors/ai-assist`（四重守卫保护、未启用返回 `404`、异常脱敏），在 `MonitorsAiClient` 中实现基于实例真实能力白名单的 `normalizeAiRuleDraft` 归一化与兜底（剔除虚构热榜源、无 X 账号回退热榜、未配置渠道回退已配置渠道并提示），前端配套 `RuleAiAssistModal` 预览确认弹窗与新建页顶部快捷入口条；管理后台顶栏右侧新增「在线文档」图标入口（`FileTextOutlined`，新标签跳转 `https://helti.github.io/daily-hot-api/`），左侧「配置」更名为「系统配置」、收纳「变更记录」并固定移至侧边栏最末尾。无新增环境变量与数据库集合；npm 包约 1.7 MB（1088 个文件）。
- `0.12.1`：修复**自定义定时任务持仓当日盈亏计算**与**成本价小数精度**，优化**报告详情弹窗与模板隔离**并补齐**工程自动化护栏**——`buildPortfolioSnapshot` 结合 `portfolio.recentTrades` 中的当日买入/卖出流水折算当日预估盈亏（覆盖加仓、新建仓、部分卖出、同日做 T 与当日清仓，含脏数据防负数保护，并在表格底部提示「已结合今日调仓折算当日盈亏（不含佣金税费）」），`custom-tasks.runner.ts` 与 `quotes/preview` 同步补拉当日清仓标的行情；全链路限制持仓成本价 `costPrice` 最多保留 3 位小数（`CustomTaskFormDrawer` / `PortfolioTradeModal` 输入截断与不强制补零、`portfolioTradeHelpers` 改为 `round3`、AI 导入与 `custom-tasks.validation.ts` 严格校验、Markdown 表格使用 `formatCostPrice` 最多展示 3 位小数）；报告详情改为独立弹窗展示并支持上下条切换；隔离非持仓模板的持仓与个人上下文区块并适配通用任务 AI 指令风格；拆分嵌套 `AGENTS.md` 索引并新增架构与 ESLint 自动化护栏。无新增环境变量与数据库集合；npm 包约 1.7 MB（1086 个文件）。
- `0.12.0`：新增**智能监控（Monitors）模块**、支持**管理后台在线一键启停**，并完成**文档首页交互式改版与文档完善**——新增 `src/monitor-events/`、`src/monitors/`、`src/admin/monitors/` 与前端 `apps/admin-web/src/pages/monitors/`，统一监听 X 帖子与热榜/快讯真正新入库条目（X 账号首次回填不触发），采用 Stage 0 零成本内存粗筛 + Stage 1 批量 AI 判定（最多 10 条/次，X 引用帖自动拼接原文）+ Stage 2 命中后按需联网补充背景（Tavily / DeepSeek + 15 分钟缓存、失败降级）+ Stage 3 按规则短窗合并推送与跨零点静音时段夜间汇总（可选高紧急度突破静音）；内置 3 套模板、全局与单规则两级日配额、只读「历史数据试跑」与 HTML 邮件预览、命中准确/误报反馈及单条/整批手动重发（重发失败不覆盖已送达状态）；总开关 `MONITORS_ENABLED` 纳入运行时配置白名单（支持后台在线一键启停，无需配置 `.env` 或重启），运行时配置扩至 7 组 31 项并复用现有 AI、搜索与通知渠道密钥（新增 `monitor_alert` 通知事件），新增 6 个 MongoDB 集合（`monitor_rules`、`monitor_settings`、`monitor_candidates`、`monitor_hits`、`monitor_dispatches`、`monitor_quota_usage`，均 `autoCreate: false, autoIndex: false`、按需建索引并带 TTL 自动清理）；文档侧升级 VitePress 首页为交互式产品展示页（3D 控制台、截图画廊与放大灯箱、生态切换区、70 平台滚动墙与一键部署弹窗），新增用户指南 `docs/guide/monitors.md` 与 3 张 `1440×900` 实景截图，补齐中英文 README 智能监控章节、`douyin` 来源（对齐 70 源）与 npm 累计总下载量徽章。npm 包约 1.64 MB（1086 个文件）。
- `0.11.0`：新增 **6 个热门数据源**（已自动发现注册总数扩至 70 个）并收口管理后台热点历史查询接口——新增 `google-trends`（Google Trends 每日搜索趋势，支持 `geo` 国家/地区代码，并同步扩展公共与管理端 `HotListQueryDto` / `AdminHotListQueryDto` 的 `geo` 白名单）、`app-store`（App Store 免费榜/付费榜/畅销榜，支持 `type` 与 `geo`，主接口 iTunes RSS 并在免费/付费榜失败时回退 Apple Marketing Tools RSS）、`huggingface`（Trending Models / Trending Spaces / Daily Papers）、`maoyan`（猫眼专业版实时综合票房与分账票房，主接口 `dashboard-ajax/movie` 失败时回退 `getBoxList`）、`netease-music`（网易云音乐热歌/飙升/新歌/原创榜，主接口失败时回退 `discover/toplist` 页面数据）、`qq-music`（QQ 音乐巅峰榜热歌/飙升/新歌/流行指数榜，主接口 `musicu.fcg` 失败时回退 v8 接口）；管理后台热点历史查询接口收口到 `/api/admin/hot-history`，避免仅反代管理路径时出现 404。同步更新 Agent Skill 来源清单、使用指南与数据源维护文档；无新增环境变量与数据库集合；npm 包约 1.6 MB。
- `0.10.0`：自定义定时任务 **A 股持仓投研全面增强**、管理后台**顶栏待处理事项铃铛入口与系统任务推送策略优化**、以及 **X 帖子同步失败告警去重**——自定义任务（`src/custom-tasks` + 「定时任务 → 自定义任务」）优化持股持仓表格与行情试拉回填、新增局部 AI 辅助填充弹窗、报告正文 Markdown 渲染，并新增大盘指数基准对照、上市公司公告直采、组合净值曲线、调仓记账流水与观察位预警，放宽单任务搜索次数上限并精简列表操作列；管理后台将「待处理事项」从总览页拆分为独立页面 `/admin/#/attention`，入口移至顶部导航栏右侧铃铛角标（与总览页共享 `DashboardSnapshotProvider` 快照与轮询，总览顶栏状态胶囊支持直达），并将系统任务表「消息推送」列升级为中性触发语境文案「推送策略」（如「失败时告警」「成功/失败均推送 · 含手动」），避免与相邻「最近执行」列的红/绿状态标签混淆；定时任务修复 X 帖子同步连续失败时仅发送一次告警并补充具体失败原因。无新增环境变量；npm 包约 1.6 MB。
- `0.9.0`：自定义简报工作流升级**多层嵌套对象字段、树形可视化编辑器、JSON 样例一键导入、节点级 AI 修饰与搜索预算防呆**——`ai.extract` 提取字段声明原生支持 `type: "object"` 与递归 `properties`（最多 4 层嵌套），`rows.select`、输出投影 `output.shape`、静态契约校验与 AI 提取解析全链路支持点分路径（如 `row.shanghai_composite.latest`），平台上限放宽至 128 字段 / 8 层嵌套以适配多指数等复合指标 API；画布 `AI 结构化提取` 节点、`简报输出终点` 与「表单」视图升级为递归树形字段编辑器（支持在对象内部直接增删子字段、一键同步嵌套结构到输出终点且不再降级为纯 JSON、统一非法字段名内联报错提示），并新增**从 JSON 样例导入**自动推导字段树；新增节点级 AI 修饰接口 `POST /api/admin/workflows/:id/assist-node`（聚焦 `ai.extract` 与 `web.search`），支持一句话生成或增量优化嵌套字段树、AI 提取说明（可选勾选）、搜索关键词与时效范围，先预览确认再应用且自动经过节点参数严格校验与额度护栏；补全搜索预算防呆：修改或 AI 生成搜索词超预算时自动抬高 `limits.searchCalls`，编译期与前端即时校验拦截 `web.search` 关键词数超过单次预算，执行器失败诊断明确区分「栏目当日配额」与「单次运行上限」。无新增环境变量；npm 包约 1.6 MB。
- `0.8.0`：管理后台新增**实时热点与 AI 解读**、**多渠道消息通知**、**自定义定时任务（私人 AI 每日报告）**与**定时任务消息推送**，并优化简报工作流实时试跑——实时热点页（`/admin/#/hot-live`）支持 60+ 平台快速切换、常用/收藏平台、子分类切换、强刷、关键词筛选以及单条热点 AI 解读（6 小时缓存，可选附带真实搜索参考资料）；消息通知模块（`src/notifications`）支持邮箱（SMTP）、飞书、钉钉、Telegram、自定义 Webhook 五大渠道，后台按平台卡片分类配置与逐渠道在线测试，密钥与 Webhook 地址只写不读并内置 SSRF 防护；共用模型运行时配置支持在线设置 `OPENAI_API_KEY`，运行时配置扩展至 6 组 30 项；定时任务接入消息推送，`task_schedules` 与调度编辑器支持按任务独立配置执行成功 / 失败 / 手动触发推送与指定渠道（默认仅失败告警并推送全部已配置渠道），系统任务表新增「消息推送」列；「定时任务 → 自定义任务」支持私有上下文、A 股持仓双源行情（东方财富主源 + 腾讯财经备源）与盈亏表、站内热榜与联网搜索、近几天去重记忆、上期报告摘要连续跟踪与多渠道并行推送（仅后台可见、不对外公开）；简报工作流实时试跑默认绕过 30 分钟搜索缓存并用新结果刷新缓存，补充搜索源与缓存诊断信息。无新增环境变量；npm 包约 1.5 MB。
- `0.7.0`：管理后台新增**总览（Dashboard）**与**热点历史**页——登录后默认进入总览，由服务端只读 BFF 一次聚合服务健康态势、待处理事项、4 张 KPI（近 24h 入库 / 来源活跃度 / 今日产出 / 24h 调度成功率）、今日内容产出板、各任务最近 14 次执行心跳、24h/7d 采集遥测与 Top / 滞后来源、基础设施与运行时状态、X / SocialData 与工作流 UTC 额度护栏及近期后台动态；前端空闲 60 秒、有任务运行时 10 秒自适应静默轮询，切到后台标签页暂停，异常项可一键下钻。热点历史页支持按来源 / 关键词 / 日期检索已保存热榜，按标题或热点时间排序、20/50/100 分页、打开原文，`timestamp` 无效时回退显示入库时间；可从页面「手动抓取」一次热榜，与任务中心共用 `hot-data-fetch` 执行锁和 `task_runs` 记录（自动调度停用也可用）。新增只读接口 `GET /api/admin/dashboard`（进程内 15 秒缓存，`refresh=1` 强刷）与 `GET /api/admin/dashboard/ingestion?range=24h|7d`（按 range 30 秒缓存），沿用管理后台只读鉴权、`Cache-Control: no-store` 与密钥脱敏；各数据域用 `Promise.allSettled` 分区降级，Redis 不可达时按内存缓存状态降级。无新增环境变量、集合与索引；工作流 / X 帖子关闭时对应区块不查询也不渲染；npm 包约 1.4 MB。
- `0.6.0`：自定义简报工作流的**字段提取、单对象输出与试跑体验**升级——`ai.extract` 的字段定义从固定类型升级为可配置对象：每个字段可单独设置 `type`（`string`/`number`/`integer`/`boolean`）、`description`（提取口径与单位，最多 400 字）、`nullable`（材料未提及时允许 `null`，默认必填）与 `enum`（最多 32 项，仅 string/number/integer，校验取值类型并去重），旧的纯字符串写法继续兼容；服务端严格按声明的类型 / 枚举 / 可空约束校验模型输出，不再把字符串强转数字。新增 `output.shape.first` **单对象平铺输出**：`GET /api/feeds/{slug}/v{major}/latest` 直接返回顶层 JSON 对象（如 `{"NasdaqIndex":19850.25}`），不包外层 `items` 数组，单对象 + 非可空字段要求空结果沿用上期；配套新增内置模板「搜索指标提取（单对象 JSON API）」（`search-metric-object`，`api_only` + `retain_previous`）。**时间锚定**：正式执行与快照回放都会把本次基准时间 `asOf` 与统计窗口（`windowStart ~ asOf`，按栏目时区）注入 AI 提取提示词；`web.search` 查询词支持 `{{today}}` / `{{yesterday}}` / `{{year}}` / `{{month}}` / `{{windowStart}}` 日期变量，并新增 `timeRange`（`auto` 跟随窗口 / `day` / `week` / `month` / `year` / `none`，对 Tavily 生效）。管理后台新增：逐字段枚举编辑与「字段未与下游对齐」提醒（一键同步到输出终点或单对象平铺输出）、试跑 24 小时内**用本次快照免重搜重跑**、**字段级来源溯源**（`E1`/`E2` 标签直达原文）、本次与上次的**字段差异对比**，以及新建草稿的**3 步上线引导**。无新增环境变量；npm 包约 1.3 MB。
- `0.5.1`：优化**简报工作流画布交互与官网白名单配置**——桌面端画布节点库改为纯拖拽添加（窄屏抽屉与列表视图保留「+」按钮），放大端口热区与吸附半径，拖线时高亮可接入节点、支持松手直接连到卡片本体及「追加下游」连接画布已有节点，并补齐节点必填参数的中文校验提示；新增官网白名单策略后台独立管理页（`/admin/#/workflows/official-sources`）与编辑器内抽屉快捷入口（MongoDB `workflow_official_sources` 与 `.env` `WORKFLOWS_OFFICIAL_SOURCES` 合并、15 秒同步、保存即时生效，保持同套防 SSRF 校验）。同时优化 GitHub Actions 工作流触发策略，Docker 多架构镜像改为随 `v*` 正式 Release 构建发布。
- `0.5.0`：新增**自定义简报工作流**——管理后台用内置模板与可视化画布编排「取数 → 筛选 → AI 提炼 → 投影」，按栏目自己的计划生成结构化简报，并交付公开阅读页 `/feeds` 与版本化只读 API `/api/feeds/{slug}/v{major}/{schema,latest,status}`（`X-Feed-*` 期次头、`Cache-Control: no-store`、CORS 暴露头）。默认关闭，需 `WORKFLOWS_ENABLED=true` + `ADMIN_MODE=read|manage` + MongoDB；新增 `WORKFLOWS_OFFICIAL_SOURCES` 官网白名单、6 个集合与 `workflow-dispatch` 系统任务、栏目日额度账本，曾公开栏目只能下架/归档且 slug 永不复用。同批发布前修复：热榜窗口采样在抓取晚于窗口截止时不再产出空刊（`sampling=window` 按 `asOf` 归一观测时间）；官网抓取适配 Node 24 `autoSelectFamily` 的 `{ all: true }` lookup 回调，修复 `ERR_INVALID_IP_ADDRESS`；管理端排期保存改用 `editRevision` 作为 `baseRevision`（不再必现 409）；「上一档」窗口按计划频率定位真实档期，修复 `expectedFor` 与耗时；新增编译期契约交叉校验（shape ↔ JSON Schema ↔ `ai.extract` ↔ readerView），拒绝同主版不兼容修订。`views/` 新增 3 个阅读页模板；npm 包约 1.2 MiB。
- `0.4.0`：定时任务中心支持在线设置自动执行计划——按分钟、小时、每天、每周或每月选择执行时间，服务端编译并校验 Cron，保存到新集合 `task_schedules`（按任务键的版本化配置，无 TTL），本实例立即重建 Cron、其他 `read`/`manage` 实例 15 秒内同步，支持停用自动执行；四个调度器（热榜抓取、每日简报、新闻简报、X 帖子扫描）统一由 `TaskSchedulesService` 注册，任务页改为「任务概览 / 执行记录」标签页，新增 `PATCH /api/admin/tasks/:taskKey/schedule` 与 `POST /api/admin/tasks/schedule/preview`。未保存过计划的实例继续使用 `.env` 启动默认值；已保存的旧计划保留原 Cron 与时区，在后台重新选择执行时间后改为按服务器时区执行。X 监控账号支持删除：`DELETE /api/admin/x-posts/accounts/:id`（软删除，`removedAt`，停止同步并从访客页移除，已存档帖子保留，可重新添加）；后台帖子浏览可按账号存档搜索已移出账号。无新增环境变量；npm 包约 850 kB。
- `0.3.0`：新增 X 帖子监控——管理员在后台维护监控名单，按账号间隔增量同步并把帖子与引用帖快照幂等存档，访客通过 `/x-posts` 与 `/api/x-posts/*` 读取本地存档；新增 `X_POSTS_ENABLED` / `SOCIALDATA_API_KEY` / `SOCIALDATA_TIMEOUT_MS` / `X_POSTS_DAILY_REQUEST_LIMIT` 环境变量，所有供应商调用共享每日请求额度并在后台展示用量。管理后台同步增强：运行时配置按模块分组（17 个键）并支持 X 帖子、模型接口地址在线配置，新增部署连接配置（`deployment-settings.json`，重启后生效）。npm 包包含管理后台前端资源，约 800 kB。
- `0.2.0`：新增可选管理后台 `/admin/`——运行时配置覆盖（12 个键）、变更记录、定时任务中心（分页执行记录、手动触发、下次自动执行时间）；新增 `ADMIN_MODE` / `ADMIN_USERNAME` / `ADMIN_PASSWORD` / `ADMIN_ORIGIN` / `ADMIN_SESSION_SECRET` 环境变量与 `task_runs` 执行记录（TTL 30 天）。管理后台依赖 MongoDB，没有数据库时保持 `ADMIN_MODE=off`；npm 包因前端静态资源增大到约 675 kB。
- `0.1.5`：每日简报的 AI 响应出现坏 JSON（例如 `highlights` 之后提前闭合根对象）时自动修复并重试，最多请求 3 次，避免当天简报因单次坏响应直接失败。
- `0.1.4`：新增通用新闻简报（`/api/news-briefs`，财经/综合/科技/体育四个板块，独立 collection 与调度器）。
- `0.1.3`：新增 `HOST` / `--host` 监听地址、`logs --clear` 与后台日志轮转，收紧 `stop` 的 PID 校验（只认状态文件记录的入口与包内 `bin`/`dist` 路径），`/health` 判定增加响应体形状校验，`restart` 在旧实例停止失败时中止。

### 推荐：Trusted Publishing（OIDC，不需要 token）

仓库提供 `.github/workflows/publish.yml`，通过 GitHub Actions OIDC 发布，npm 会自动生成 provenance，不需要保存 `NPM_TOKEN`。

在包的设置页 [Trusted Publisher](https://www.npmjs.com/package/@ttkit/daily-hot-api/access) 按下面填写：

| 字段 | 值 |
| --- | --- |
| Publisher | GitHub Actions |
| Label | 可留空，或填 `release` |
| Organization or user | `HelTi` |
| Repository | `daily-hot-api` |
| Workflow filename | `publish.yml` |
| Environment name | 留空 |
| Allowed actions | 勾选 **`npm publish`**（`npm stage publish` 默认允许） |

保存后，发布新版本有两种方式：

1. 在 GitHub 创建 Release（发布 tag，例如 `v0.1.3`），触发 `Publish to npm` workflow；
2. 在 GitHub Actions 页面手动运行 `Publish to npm`（`workflow_dispatch`）。

workflow 用 `pnpm install --frozen-lockfile` 安装工作区依赖，构建并运行单元测试。`pnpm run test:package` 会用 npm 实际安装候选压缩包，验证 CLI 生命周期及 Skill 的启动、列出来源、停止。验证成功后，工作流通过 OIDC 执行 `npm publish <已验证的压缩包> --access public`。发布前请确认 `main` 上 `package.json` 的版本已更新，且与 Release tag 对应。

### 备选：本地 token 发布

1. 本地验证：先 `pnpm run build`，再 `pnpm run pack:check`（`pack:check` 只打包现有 `dist`，不会自动构建），确认 tarball 只包含 `bin/`、`dist/`、`views/`、`.env.example` 和自动附带的 `package.json` / `README.md` / `LICENSE`，不包含 `.env`、`docs/.vitepress` 缓存或测试文件。
2. 登录并发布：

```bash
npm login
npm publish --access public
```

`prepublishOnly` 会自动执行 `pnpm run build`；`publishConfig.access` 为 `public`，`publishConfig.registry` 指向 `https://registry.npmjs.org/`，因此即使本机 registry 配置为镜像（例如 npmmirror），`npm publish` 也会发布到 npmjs。配置 Trusted Publisher 后仍然可以用 token 手动发布。

::: tip 为什么用 @ttkit scope
非 scoped 的 `daily-hot-api` 与 npm 上已有的 `dailyhotapi` 太相似，npm 不允许注册；因此使用 `@ttkit/daily-hot-api`，而终端命令保持 `daily-hot-api`。如果 npm 将新版本放入 staged 队列，需要维护者在 npmjs.com 的 **Staged Packages** 页面用 2FA 审批后版本才会真正可安装。
:::

发布后验证：

```bash
npx -y @ttkit/daily-hot-api@latest --version
```

### 发布后：同步 Agent Skill 的 CLI 固定版本

skill 用 `CLI_PIN` 固定 npx 使用的精确版本，**确认新版本在 npm 上真正可安装之后**再升级，否则 skill 会去 npx 一个还不存在的版本：

```bash
npm view @ttkit/daily-hot-api version --registry=https://registry.npmjs.org/
```

必须指定 `--registry`：本机可能配了镜像，而刚发布的版本在镜像上会滞后。两个常见的「还不能升」的状态：

- 直连 npmjs 仍是旧版本 → 还在 **Staged Packages** 队列里，去 npmjs.com 用 2FA 审批，或 `npm stage list` / `npm stage approve <stage-id>`（都要加 `--registry`）。
- 直连 npmjs 已是新版本，但默认 registry 还是旧的 → 镜像未同步，通常几十分钟内自动跟上。这期间 pin 可以先升（源码以 npmjs 为准），只是镜像用户要稍后才装得到。

然后更新这几处（保持一致）：

| 位置 | 内容 |
| --- | --- |
| `skills/daily-hot-api/scripts/lib/cli.mjs` | `CLI_PIN` |
| `skills/daily-hot-api/SKILL.md` | `metadata.cli-version` |
| `skills/daily-hot-api/references/troubleshooting.md` | `npx --yes @ttkit/daily-hot-api@<版本>`、`npm i -g` 示例 |
| `docs/development/agent-skill.md` | CLI 固定版本说明 |

如果上一个版本在文档里留了「某个特性要 CLI >= X 才生效」这类过渡说明，pin 升上去之后一并删掉（`SKILL.md`、`references/api.md`、`docs/guide/agent-skill.md`、`AGENTS.md`）。

最后跑一遍 `pnpm run test:skill` 和 `node evals/daily-hot-api/run-trigger-eval.mjs --dry-run`。

## 故障排查

| 现象 | 排查方式 |
| --- | --- |
| `端口 X 已被其他进程占用` | 换 `--port`，或先执行 `daily-hot-api stop` / 找到占用进程 |
| 启动失败并提示配置校验失败 | 检查 `.env` 或 `--config` 文件；`NODE_ENV=production` 时必须设置 `MONGODB_URI` |
| 管理后台启动失败，提示无法读取凭据文件或凭据无效 | `manage` 模式只从 `--config`（或回退选中的那份）`.env` 读取 `ADMIN_USERNAME` / `ADMIN_PASSWORD`；检查路径是否正确、进程用户是否可读、字段长度是否满足 1–64 / 16–128 |
| 管理 API `/api/admin/*` 返回 404 | 当前实例的 `ADMIN_MODE` 不是 `manage`（`off` / `read` 不挂载管理入口），改 `.env` 并重启 |
| 登录或保存返回 403 | `ADMIN_ORIGIN` 与浏览器地址栏不一致，或写请求缺少 `Origin` / `X-CSRF-Token` |
| 登录返回 429 | 同一来源地址在 15 分钟窗口内尝试超过 10 次，按 `Retry-After` 等待 |
| `/ready` 返回 503 | MongoDB 不可用或运行时配置首次读取失败；`/health` 仍可能正常，属预期分工 |
| 后台启动 60 秒后超时 | 先 `daily-hot-api logs -n 100` 查看配置校验 / bootstrap / 端口错误；MongoDB、Redis 故障通常只导致接口降级，不会阻止就绪 |
| `status` 返回 3 | 服务未运行，或使用了不同的 `--home` 状态目录 |
| 停止后 PID 仍存在 | 加 `--force`；或手动 `kill -9 <pid>` 后删除 `<home>/daily-hot-api.json` |
| 前台模式看不到日志文件 | 前台日志输出到终端属于预期行为；需要日志文件请用 `start -d` |

## Windows 说明

- `stop` 在 Windows 上通过 Node 的 `process.kill` 实现，`SIGTERM` 会被映射为强制终止，服务可能来不及执行优雅关闭流程。状态文件会在下次 `status`/`start` 时检测到过期 PID 并自动清理。
- Windows 没有 `ps` 命令，PID 校验会退化为「只检查进程是否存在」，`status` 同样无法区分 PID 复用。如果状态文件已过期且 PID 恰好被系统复用，`status` 可能误报运行中，`stop` 也可能向无关进程发送信号。操作前建议核对 `<home>/daily-hot-api.json` 里的 PID、端口与任务管理器/`tasklist` 中的实际进程是否一致，或用 `--home` 隔离状态目录。

# 自定义定时任务模块

自定义定时任务模块（`src/custom-tasks/` + `src/admin/custom-tasks/`）面向管理后台的**私人定时 AI 助手**场景（例如：每日精选科技资讯并自动去重、每日收盘后结合个人持股仓位联网分析并发送邮件报告）。任务在后台按四段式表单配置，执行产出的 Markdown 报告通过安全 HTML 邮件推送至管理员，并在 MongoDB 保存近 30 天执行档案。

## 1. 与简报工作流（Workflows）的定位差异

| 维度 | 自定义定时任务（`custom-tasks`） | 简报工作流（`workflows`） |
| --- | --- | --- |
| 目标用户 | 管理者本人私人助手（仅后台可见，不对外公开） | 面向访客的公开/RSS 多节点简报栏目 |
| 编排形态 | 四段式配置表单：触发排期 → 输入上下文 → AI 指令与去重记忆 → 邮件推送 | 节点画布（来源/筛选/合并/搜索/AI/输出）与草稿/上线/期次版本模型 |
| 入口位置 | 管理后台「定时任务 → 自定义任务」标签页（`/admin/#/tasks?tab=custom`） | 独立左侧菜单「简报工作流」（需 `WORKFLOWS_ENABLED=true`） |
| 启用条件 | `ADMIN_MODE=read\|manage` 自动启用调度器（后台管理需 `manage`）；`ADMIN_MODE=off` 完全跳过 | 需额外开启 `WORKFLOWS_ENABLED=true` |
| 历史与去重 | 自动提取近 `N` 天（默认 3 天）已投递报告标题去重，并可选注入上期报告摘要实现连续跟踪 | 期次归档与结构化校验，不作跨期私人记忆提示词注入 |

## 2. 核心设计：四段式任务模型与去重记忆

每条自定义任务存储在 MongoDB `custom_tasks` 集合，包含四个核心区块：

1. **基础与调度（`name` / `enabled` / `schedule`）**
   - `schedule.plan` 复用任务中心的结构化计划选择器，支持按小时（`hours`）、每天（`daily`）、每周（`weekly`）、每月（`monthly`），由服务端编译为标准 Cron 表达式并计算 `nextRunAt`。
   - **禁止分钟级高频（`minutes`）**：防止误配引发 AI / 搜索 API 账单失控。
   - **防断档追赶风暴**：`CustomTasksDispatcherService` 每 60 秒轮询到期的启用任务，原子抢占并推进 `nextRunAt` 时，始终基于**当前时间之后**的下一个合法槽位（`now + 1000ms`），即使服务停机多日重启也只补跑最新一轮，不会连续积压补跑。
2. **输入源（`inputs`，至少启用或填写一项）**
   - **个人私有上下文（`privateContext`）**：纯文本输入，最多 `8000` 字（如个人持仓观察点、投资策略约束），仅在任务内部使用并发送给配置的 AI 模型，不对外公开展示。
   - **A 股持仓与自动行情（`portfolio`，可选）**：支持录入最多 `25` 个沪/深/北 A 股及场内 ETF/LOF 标的（`code`、`exchange`、`shares`、`costPrice`、`weightPercent`、`note`；`costPrice` 最多保留 `3` 位小数）及可选现金及货基余额（`cashBalance`）。执行前由后端代码通过**东方财富（主）+ 腾讯财经（备）**双源自动拉取收盘/最新价、涨跌幅，并精确计算持仓市值、实际仓位占比、当日预估盈亏（自动结合 `recentTrades` 中的当日买入/卖出记录折算开盘底仓与日内成交价差，不含券商佣金与税费）与累计盈亏，拼装成确定性的 Markdown 行情盈亏表置于报告顶部并喂给 AI 做归因与风险分析；单个标的行情不可用时降级标记为 `行情暂缺`，不阻塞任务执行且严禁模型编造股价。支持后台「试拉行情」接口即时预览（`5` 分钟 Redis 缓存，`quotes/preview` 显式绕过缓存）。
   - **站内热榜（`hotSources`）**：开关 + 最多 `10` 个已知热榜源 + 每源 Top `1–20` 条 + 支持 `live`（实时抓取，失败自动降级读取历史快照）或 `history`（仅读取近 `1–72` 小时历史快照）。
   - **联网搜索（`webSearch`）**：开关 + 搜索供应商（`tavily` / `deepseek`，至少选 1 个）+ 时间范围（`day` / `week` / `month` / `none`）+ `maxQueries`（`1–6`）。支持两种模式：
     - `static`（固定关键词）：最多 `6` 条关键词，支持时间占位符 `{{today}}`、`{{yesterday}}`、`{{year}}`、`{{month}}`（按任务时区解析）。
     - `ai_planned`（AI 动态规划）：运行前先调用一次模型，结合任务指令、私有上下文、候选提示词与近几天已推送标题，动态规划 `maxQueries` 条当日搜索词后再并发检索。
   - 同查询同一供应商的结果会缓存到 Redis `30` 分钟（`custom-tasks:search:v1:*`），同一查询跨轮重试不重复扣费。
3. **AI 分析指令、近几天去重与上期连续记忆（`ai`）**
   - 支持自定义分析与排版指令（`prompt`，最多 `4000` 字）以及可选模型覆盖（`model`，留空时使用运行时配置 `AI_MODEL`）。
   - 开启 `avoidRecentDuplicates`（默认开启，回溯窗口 `recentHistoryDays` 为 `1–7` 天，默认 `3` 天）时：
     - 执行前从 `custom_task_runs` 查询该任务近 `N` 天内**已实际送达**（`trigger` 为 `cron` 或 `manual`，排除 `preview`；`status === 'success'`；非 skip）记录的 `reportTitle` 与 `reportTopics`，去重后最多取 `20` 条作为 `recentExcludedTitles`。
     - 该清单同时注入「AI 动态搜索词规划」与「AI 报告生成」系统提示词，引导模型避开近期已推荐过的重复主题（除非出现实质性重大新进展），并将本次剔除列表持久化在 `custom_task_runs.recentExcludedTitles` 以便后台运行详情回溯。
   - 开启 `includePreviousSummary`（默认仅在「持仓盘后复盘」与「每日追踪」模板中启用）时：
     - 每次成功生成报告会同步沉淀一段 120–260 字的 `reportSummary` 存档；下一次执行前通过 `findLatestDeliveredSummary()` 读取最近一次正式投递成功（非 `preview`、非空跳过）的摘要作为 `previousRunSummary`，同时注入搜索规划与报告生成提示词，帮助 AI 对比相较上期的新增变化、进展兑现或风险演变。
4. **多渠道投递与空内容策略（`delivery`）**
   - 支持按任务多选投递渠道：`email`（邮箱）、`feishu`（飞书）、`dingtalk`（钉钉）、`telegram`（Telegram）与 `webhook`（自定义 Webhook），支持模板占位符 `{{today}}`、`{{yesterday}}`、`{{year}}`、`{{month}}`、`{{title}}`、`{{taskName}}`。当包含 `email` 时支持填写可选独立收件人 `emailTo`（留空回退全局 `EMAIL_TO`）。
   - 推送时通过 `NotificationsService.sendCustomReportToChannels()` 并行分发至所有选中渠道并记录逐渠道投递状态；若任一已选渠道发送失败则标记本次运行为 `failed` 并在后台详情展示具体错误。
   - 空输入策略 `onEmpty`：`skip` 时在完全没有私有上下文、持仓快照、热榜条目与搜索结果的情况下直接记为 `success` 并为各选中渠道标记 `skipped: true`，不调用生成模型也不发空消息；`send` 时照常生成。
   - 邮件渲染由 `custom-tasks.markdown.ts` 执行：先做 HTML 实体转义再渲染标题、列表、引用、表格、代码块和链接，仅允许 `http://` / `https://` 链接，防止上游网页内容注入 XSS。

## 3. 调度、并发锁与执行审计

- **内部扫描调度器**：`CustomTasksDispatcherService` 在 `ADMIN_MODE=read|manage` 下通过进程内 `60` 秒 `setInterval`（`.unref()`）运行，未以可见系统任务行注册到 `SCHEDULED_TASKS`，避免管理员误把扫描器本身改为每日一次导致自定义任务全天失灵。在 `ADMIN_MODE=off` 下完全不启动定时器，也不触发任何 MongoDB 读写。
- **单任务并发锁**：`custom_task_runs` 上建有 `{ taskId: 1 }`（`partialFilterExpression: { status: 'running' }`）唯一部分索引。同一自定义任务在同一时刻全集群最多存在一条 `running` 记录，卡死超过 `10` 分钟的运行会在查询或下次触发前被自动回收为 `failed`。
- **单次运行总超时**：每次执行受 `180` 秒 `AbortController` 截止时间约束。
- **审计回填与失败告警**：除运行详情写在 `custom_task_runs` 外，所有 `cron` 与 `manual`（非 `preview`）终态会通过 `TaskRunsService.recordCustomTaskTerminalAudit()` 写入系统 `task_runs` 集合（`taskKey = custom-task/<taskId>`）。当 `trigger === 'cron'` 且执行或邮件投递失败时，自动触发 `NotificationsService.notifyTaskFailure()` 发送管理员告警邮件；`manual` 与 `preview` 失败不发送告警邮件。

## 4. 关键文件

| 文件 | 职责 |
| --- | --- |
| `src/custom-tasks/custom-tasks.types.ts` | 纯类型契约（无运行时依赖，由 `src/admin/contracts.ts` 向前端重导出） |
| `src/custom-tasks/custom-tasks.validation.ts` | Zod 校验（限制总数 `30`、禁用分钟级频率、时区/热榜源/收件人校验与下次执行计算） |
| `src/custom-tasks/custom-tasks.templates.ts` | 3 套内置模板（`tech-daily-read`、`portfolio-daily-review`、`topic-daily-tracker`） |
| `src/custom-tasks/custom-tasks.markdown.ts` | XSS 安全的 Markdown → 邮件 HTML 渲染器 |
| `src/custom-tasks/custom-tasks.ai.client.ts` | AI 搜索词规划、报告生成、JSON 修复与防重复提示词组装（复用 `fetchOpenAi`） |
| `src/custom-tasks/quotes/` | A 股代码规范化（沪/深/北）、可插拔行情接口、东方财富主源 + 腾讯财经备源（GBK 解码）、5 分钟缓存及组合盈亏 Markdown 表格计算 |
| `src/custom-tasks/custom-tasks.runner.ts` | 抓取 A 股持仓行情/热榜/联网搜索/Redis 缓存/去重历史查询/生成报告/邮件投递全流程执行器 |
| `src/custom-tasks/custom-tasks.dispatcher.ts` | 60s 内部扫描调度器与分布式槽位抢占（`ADMIN_MODE=off` 完全空转） |
| `src/database/schemas/custom-task.schema.ts` | `custom_tasks` Schema（`autoCreate: false, autoIndex: false`） |
| `src/database/schemas/custom-task-run.schema.ts` | `custom_task_runs` Schema（running 唯一部分索引 + `startedAt` 30 天 TTL） |
| `src/database/repositories/custom-task*.repository.ts` | 原子槽位抢占、乐观锁 revision 更新与近 `N` 天已投递主题查询 |
| `src/admin/custom-tasks/admin-custom-tasks.{controller,service}.ts` | `/api/admin/custom-tasks/*` 管理接口与触发/预览编排 |
| `src/notifications/` | `sendCustomReportEmail()` 报告邮件发送及收件人覆盖支持 |
| `apps/admin-web/src/pages/tasks/CustomTasksPanel.tsx` | 管理后台「自定义任务」标签页、新建/编辑抽屉与运行详情/预览抽屉 |

## 5. 管理接口（`/api/admin/custom-tasks/*`）

接口位于 `src/admin/custom-tasks/admin-custom-tasks.controller.ts`，全部受 `AdminModeGuard` 保护（仅 `ADMIN_MODE=manage` 可访问）：

| 方法与路径 | 鉴权 | 说明 |
| --- | --- | --- |
| `GET /api/admin/custom-tasks/capabilities` | Cookie | 返回内置模板、全部已知热榜来源、AI/搜索/邮件配置状态、服务器时区及上限（`30`） |
| `GET /api/admin/custom-tasks` | Cookie | 列出全部自定义任务及实时 `running` 状态 |
| `GET /api/admin/custom-tasks/:id` | Cookie | 获取单个任务详情（先回收超时 running 状态） |
| `POST /api/admin/custom-tasks` | Cookie + Origin + CSRF | 创建自定义任务（上限 `30` 条） |
| `PATCH /api/admin/custom-tasks/:id` | Cookie + Origin + CSRF | 乐观锁更新任务（校验 `baseRevision`，冲突返回 `409 revision_conflict`） |
| `DELETE /api/admin/custom-tasks/:id` | Cookie + Origin + CSRF | 删除任务并清理关联的 `custom_task_runs` 历史记录 |
| `POST /api/admin/custom-tasks/quotes/preview` | Cookie + Origin + CSRF | 试拉 A 股持仓实时行情并计算盈亏摘要与 Markdown 表格（绕过行情缓存，`200`） |
| `POST /api/admin/custom-tasks/:id/run` | Cookie + Origin + CSRF | 手动正式执行（`202`，写入历史并发送邮件；已在运行返回 `409 task_running`） |
| `POST /api/admin/custom-tasks/:id/preview` | Cookie + Origin + CSRF | 试运行预览（`202`，不发邮件、不污染近几天去重记忆、不写 `task_runs`） |
| `GET /api/admin/custom-tasks/:id/runs?page=1&limit=20` | Cookie | 分页查询运行摘要列表 |
| `GET /api/admin/custom-tasks/:id/runs/:runId` | Cookie | 获取运行详情（含规划搜索词、已排除历史标题、参考证据、Markdown 正文与投递结果） |

## 6. 数据库集合与索引（MongoDB 6.0）

两个新集合均声明 `autoCreate: false, autoIndex: false`，在 `CustomTasksDispatcherService` / `AdminCustomTasksService` 首次执行时按需调用 `ensureIndexes()`，确保 `ADMIN_MODE=off` 启动零数据库副作用：

- **`custom_tasks`**：索引 `{ enabled: 1, 'schedule.nextRunAt': 1 }`，用于快速扫描到期任务。
- **`custom_task_runs`**：
  - `{ taskId: 1 }`（唯一部分索引，`partialFilterExpression: { status: 'running' }`）：单任务并发锁。
  - `{ taskId: 1, startedAt: -1 }`：按任务倒序查询运行记录与近 `N` 天已投递主题。
  - `{ startedAt: 1 }`（`expireAfterSeconds: 2592000`）：30 天 TTL 自动过期清理。

## 7. 验证命令

```bash
pnpm run build
pnpm run lint
pnpm test
pnpm run test:admin
pnpm run docs:build
pnpm run pack:check
```

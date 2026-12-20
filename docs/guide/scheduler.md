# 定时任务

项目默认有四个可独立控制的定时任务：热点抓取、AI 每日简报、通用新闻简报和 X 帖子扫描。启用自定义简报工作流（`WORKFLOWS_ENABLED=true` 且 `ADMIN_MODE=read|manage`）后，还会自动注册第五个系统任务 `workflow-dispatch`（展示名「自定义简报调度」），按各个性化简报栏目自己的计划扫描并投递执行，见[自定义简报工作流](/guide/brief-workflow)。

每个任务的自动执行开关、执行计划与**消息推送策略**可以在管理后台「定时任务 → 系统任务」页可视化设置（需要 `ADMIN_MODE=read|manage` 和 MongoDB），保存到 `task_schedules` 后立即在本实例生效，其他实例 15 秒内同步。推送策略支持按任务独立开关「执行成功时推送」、「执行失败时推送」（默认开启，10 分钟内相同错误仅告警一次）、「手动触发时也推送」及指定推送渠道（留空则推全部已配置渠道），详情见[消息通知模块](/development/notifications)。私人 AI 报告任务可在「定时任务 → 自定义任务」标签页创建，见[自定义定时任务](/development/custom-tasks)。本文档的 `.env` 配置只提供**版本 0 的启动默认值**：某个任务从未在后台保存过计划时使用 `.env`；保存过之后，`.env` 中对应的开关与 Cron 不再生效，需在后台修改（或由运维删除 `task_schedules` 中该任务的文档恢复默认值）。[定时任务中心](/development/admin-console#_7-定时任务中心)

## 热点抓取调度器

配置：

```dotenv
SCHEDULER_AUTO_START=false
SCHEDULER_CRON_EXPRESSION=0 */12 * * *
IGNORE_SAVE_SOURCES=v2ex,github
```

`SCHEDULER_AUTO_START` 是热榜抓取调度的启动默认开关（从未在后台保存计划时生效）。运行期间可以通过 API 控制：

```bash
# 查看状态
curl http://localhost:6689/api/scheduler/status

# 启动
curl -X POST http://localhost:6689/api/scheduler/start

# 停止
curl -X POST http://localhost:6689/api/scheduler/stop

# 重新加载 Cron 配置
curl -X POST http://localhost:6689/api/scheduler/reconfigure
```

手动触发全部来源：

```bash
curl -X POST http://localhost:6689/api/scheduler/trigger
```

手动触发单个来源：

```bash
curl -X POST http://localhost:6689/api/scheduler/trigger \
  -H 'Content-Type: application/json' \
  -d '{"source":"zhihu"}'
```

手动触发立即返回 `202` 和 `runId`。用 `GET /api/scheduler/runs/:runId` 查询 `running`、`completed` 或 `failed`，完成后可看到各来源的成功状态、数量和错误；接口不会返回抓取的完整条目。记录只保存在接收请求的进程内，最多保留一小时，重启后消失。多实例部署时应通过同一实例查询任务状态。

```bash
curl http://localhost:6689/api/scheduler/runs/<runId>
```

管理后台「热点历史」页的「手动抓取」与「定时任务」页的手动触发走任务中心接口（`POST /api/admin/tasks/hot-data-fetch/run`），共用 `hot-data-fetch` 的 running 唯一锁与 `task_runs` 执行记录；已有抓取在执行时再次提交返回 `409 task_running`，即使自动调度停用也可以手动抓取。操作说明见[管理后台 · 热点历史](/guide/admin-console#热点历史)。

## 来源级配置

来源配置保存在 MongoDB，包括是否启用、抓取间隔和最后抓取时间。

```bash
curl http://localhost:6689/api/scheduler/configs
```

修改知乎的配置：

```bash
curl -X PUT http://localhost:6689/api/scheduler/config/zhihu \
  -H 'Content-Type: application/json' \
  -d '{"enabled":true,"interval":30}'
```

`interval` 单位是分钟，允许 1–10080。每次全局 Cron 触发时，调度器只抓取距上次成功刷新已达到来源间隔的源。修改间隔后在下一次 Cron 自动生效；手动触发不受间隔限制。`reconfigure` 只重新注册当前进程中的 Cron，不会重新读取 `.env`。

查看不会写入历史数据库的来源：

```bash
curl http://localhost:6689/api/scheduler/ignored-sources
```

## 每日简报调度器

配置：

```dotenv
BRIEF_ENABLED=false
BRIEF_CRON_EXPRESSION=0 12 * * *
BRIEF_TIMEZONE=Asia/Shanghai
```

运行时控制：

```bash
curl http://localhost:6689/api/briefs/scheduler/status
curl -X POST http://localhost:6689/api/briefs/scheduler/start
curl -X POST http://localhost:6689/api/briefs/scheduler/stop
curl -X POST http://localhost:6689/api/briefs/scheduler/reconfigure
```

简报调度会调用外部热榜、配置的搜索平台和模型服务。开发环境建议保持 `BRIEF_ENABLED=false`，需要时使用手动生成接口。

## 通用新闻简报调度器

配置：

```dotenv
NEWS_BRIEF_ENABLED=false
NEWS_BRIEF_CRON_EXPRESSION=30 8 * * *
NEWS_BRIEF_TIMEZONE=Asia/Shanghai
NEWS_BRIEF_CATEGORIES=finance,general,tech,sports
```

运行时控制：

```bash
curl http://localhost:6689/api/news-briefs/scheduler/status
curl -X POST http://localhost:6689/api/news-briefs/scheduler/start
curl -X POST http://localhost:6689/api/news-briefs/scheduler/stop
curl -X POST http://localhost:6689/api/news-briefs/scheduler/reconfigure
```

新闻简报调度按 `NEWS_BRIEF_CATEGORIES` 的顺序逐个板块生成；默认 `NEWS_BRIEF_CATEGORY_CONCURRENCY=1` 串行执行，避免同时向模型发起多次付费请求。开发环境建议保持 `NEWS_BRIEF_ENABLED=false`。手动生成接口由 `NEWS_BRIEF_MANUAL_GENERATE_ENABLED` 单独控制，默认关闭并返回 403。

与每日简报调度一样，`NEWS_BRIEF_ENABLED` 只提供启动默认开关（未保存计划时生效）；后台保存计划后以计划为准，运维接口的启停只作用于当前进程。

## 自定义简报调度（workflow-dispatch）

启用自定义简报工作流后，系统会自动注册 `workflow-dispatch` 任务：默认每分钟扫描一次到期栏目，按栏目自己的计划（按小时 / 天 / 周 / 月，栏目时区）预留档位并投递执行。它只在 `WORKFLOWS_ENABLED=true` 且 `ADMIN_MODE=read|manage` 时存在；`ADMIN_MODE=off` 时整个模块跳过，任务也不会出现在任务中心。

任务中心里可以像其它任务一样查看它的执行记录、修改扫描频率或手动触发；单个栏目的正式运行另有一条 `workflow/<id>` 审计记录，详情见[自定义简报工作流](/guide/brief-workflow#常见问题)与[管理后台](/development/admin-console)。

## 状态与持久性

- **后台保存的计划**是 `read` / `manage` 实例的配置来源：启动时加载，之后每 15 秒比对版本；`off` 模式只使用 `.env` 启动值。
- `.env` 中的 `SCHEDULER_AUTO_START`、`BRIEF_ENABLED`、`NEWS_BRIEF_ENABLED` 等只在对应任务没有保存计划（版本 0）时决定是否自动执行；重启不会覆盖已保存的计划。
- 运维接口（`/api/scheduler/*`、`/api/briefs/scheduler/*`、`/api/news-briefs/scheduler/*`）的启停只改变当前 Node.js 进程的运行状态，不写库；下一次后台保存或重启会按持久化计划重建。
- 修改 `.env` 后需要重启才会被读取；`reconfigure` 只按当前计划重建 Cron，不会重新读取 `.env`。
- 多实例部署时每个进程都会加载同一份计划。计划按**进程时区**解释，部署时必须统一所有实例的 `TZ`（否则同一 Cron 会在不同绝对时刻各触发一次）；执行记录的唯一 running 锁只能避免同一时刻的并发。若要逐实例停用，只能使用运维接口的当前进程启停，重启后会恢复计划。
- 维护期间可在后台停用自动执行（手动触发仍可用），或临时停止当前进程的调度，操作结束后恢复。

调度器的代码结构与注册机制见[调度器实现](/development/scheduler)。

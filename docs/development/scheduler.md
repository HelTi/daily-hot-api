# 动态定时任务配置说明

## 概述

默认四个定时任务（热榜抓取、每日简报、新闻简报、X 帖子扫描）统一由 `src/task-schedules/` 的 `TaskSchedulesService` 注册和管理；启用自定义简报工作流（`WORKFLOWS_ENABLED=true` 且 `ADMIN_MODE=read|manage`）后会再注册第五个系统任务 `workflow-dispatch`（`src/workflows/workflow-dispatch.scheduler.ts`）。自动执行开关与执行计划保存在 MongoDB 的 `task_schedules` 集合，可在管理后台「定时任务」页可视化设置；`.env` 中的 Cron 与开关只作为**版本 0 的启动默认值**。底层仍是 `cron` 包的 `CronJob` + `SchedulerRegistry`，动态注册机制参考 [NestJS 官方文档](https://docs.nestjs.com/techniques/task-scheduling#dynamic-cron-jobs)。

热榜定时抓取、手动触发与每日简报刷新共用 `FetchHotDataTask`，进程内最多同时抓取 5 个来源；同一来源的并发请求合并。全局 Cron 每次运行时还会检查来源配置中的 `lastFetchAt + interval`，未到期的来源跳过。应用不执行 MongoDB 备份，运维方式见[数据卷与备份](/operations/volumes)。

手动触发会创建进程内 `runId` 并返回 HTTP 202；后台使用同一抓取队列执行，`GET /api/scheduler/runs/:runId` 提供摘要结果。优雅停机时先移除 Cron，再等待在途抓取最多 30 秒。

## 环境变量配置

在 `.env` 文件中添加以下配置：

```bash
# 定时任务开关
SCHEDULER_AUTO_START=false

# 定时任务执行时间（cron 表达式）
SCHEDULER_CRON_EXPRESSION=0 */12 * * *
```

## 配置说明

### SCHEDULER_AUTO_START
- **类型**: boolean
- **仓库示例值**: `false`
- **说明**: 控制是否在应用启动时自动启动定时任务
- **可选值**: 
  - `true`: 自动启动定时任务
  - `false`: 不自动启动，需要手动启动

### SCHEDULER_CRON_EXPRESSION
- **类型**: string
- **默认值**: `0 */12 * * *` (每12小时执行一次)
- **说明**: 标准的 cron 表达式，定义定时任务的执行频率

## 支持的 Cron 表达式格式

### 小时级别
```bash
# 每12小时执行一次
SCHEDULER_CRON_EXPRESSION=0 */12 * * *

# 每6小时执行一次
SCHEDULER_CRON_EXPRESSION=0 */6 * * *

# 每4小时执行一次
SCHEDULER_CRON_EXPRESSION=0 */4 * * *

# 每2小时执行一次
SCHEDULER_CRON_EXPRESSION=0 */2 * * *

# 每1小时执行一次
SCHEDULER_CRON_EXPRESSION=0 */1 * * *
```

### 分钟级别
```bash
# 每30分钟执行一次
SCHEDULER_CRON_EXPRESSION=*/30 * * * *

# 每15分钟执行一次
SCHEDULER_CRON_EXPRESSION=*/15 * * * *

# 每10分钟执行一次
SCHEDULER_CRON_EXPRESSION=*/10 * * * *

# 每5分钟执行一次
SCHEDULER_CRON_EXPRESSION=*/5 * * * *
```

### 特定时间
```bash
# 每天午夜执行一次
SCHEDULER_CRON_EXPRESSION=0 0 * * *

# 每天上午8点执行一次
SCHEDULER_CRON_EXPRESSION=0 8 * * *

# 每天下午2点执行一次
SCHEDULER_CRON_EXPRESSION=0 14 * * *
```

## 使用示例

### 开发环境配置
```bash
# .env
SCHEDULER_AUTO_START=false
SCHEDULER_CRON_EXPRESSION=*/5 * * * *
```

### 生产环境配置
```bash
# .env
SCHEDULER_AUTO_START=true
SCHEDULER_CRON_EXPRESSION=0 */6 * * *
```

### 测试环境配置
```bash
# .env
SCHEDULER_AUTO_START=true
SCHEDULER_CRON_EXPRESSION=0 */2 * * *
```

## API 接口

### 查看定时任务状态
```bash
curl http://localhost:6689/api/scheduler/status
```

响应示例：
```json
{
  "isRunning": false,
  "schedulerEnabled": true,
  "cronJobs": 1,
  "ignoreSources": ["v2ex", "github"],
  "cronExpression": "0 */12 * * *",
  "cronJobExists": true
}
```

### 手动启动定时任务
```bash
curl -X POST http://localhost:6689/api/scheduler/start
```

### 手动停止定时任务
```bash
curl -X POST http://localhost:6689/api/scheduler/stop
```

### 重新配置定时任务
```bash
curl -X POST http://localhost:6689/api/scheduler/reconfigure
```

### 手动触发数据抓取
```bash
# 抓取所有数据源
curl -X POST http://localhost:6689/api/scheduler/trigger

# 抓取特定数据源
curl -X POST http://localhost:6689/api/scheduler/trigger \
  -H "Content-Type: application/json" \
  -d '{"source": "zhihu"}'
```

## 技术实现

### 核心组件

1. **TaskSchedulesService**（`src/task-schedules/task-schedules.service.ts`）：统一注册各任务（默认四个 + 工作流启用后的 `workflow-dispatch`）的 CronJob，维护每个任务的开关/表达式/时区与版本；`read` / `manage` 模式启动时读库并在之后每 15 秒比对版本，`off` 只应用启动值。`workflow-dispatch` 的注册条件与两阶段调度细节见[自定义简报工作流](/development/brief-workflow-architecture)。
2. **SchedulerRegistry**: NestJS 提供的定时任务注册表，用于管理动态定时任务。
3. **CronJob**: 来自 `cron` 包的定时任务类；`TaskSchedulesService` 创建它，并在重建时先 `deleteCronJob`（会 `stop()`）再注册，避免重复触发。
4. **ConfigService**: 只在各调度器的 `onModuleInit` 里读一次启动配置，作为版本 0 的 baseline 传给 `TaskSchedulesService.register()`。

### 实现原理

1. 各调度器在 `onModuleInit` 调 `TaskSchedulesService.register({ key, jobName, baseline, run, available? })`，**任务键不可改名**。
2. `TaskSchedulesService.onApplicationBootstrap` 加载 `task_schedules`：无文档 → 用 baseline；有文档 → 按存库的开关、Cron、时区重建。首次加载失败时 `ready=false`，不注册任何 Cron（自动调度暂停），后续轮询成功后自动补上。
3. 保存计划时校验输入、编译 Cron、按 `revision` 原子写入，成功后立即 `stop` 旧任务并按新计划注册 CronJob。其他实例在下一轮 15 秒轮询时做同样的重建。
4. 后台任务中心通过 `TaskSchedulesService` 读取 `nextRunAt`（来自真实 CronJob）、状态与版本，并写入计划；旧运维接口的 `start/stop/reconfigure` 只作用于当前进程。

### 代码示例

```typescript
// 调度器：注册任务与启动默认值
this.taskSchedules.register({
  key: 'daily-brief',
  jobName: 'daily-brief-generate',
  baseline: {
    enabled: this.config.enabled,
    cronExpression: this.config.cronExpression,
    timezone: this.config.timezone,
  },
  run: () => this.handleCron(),
});

// TaskSchedulesService 内部：按当前计划重建 CronJob
const job = new CronJob(expression, () => this.run(), null, false, timezone);
this.registry.addCronJob(jobName, job);
job.start();
```

## 注意事项

1. **Cron 表达式**: 结构化计划（分钟/小时/每天/每周/每月）由服务端编译；继承旧计划时保留原 Cron 与时区，无法用选择器表示的计划显示为「自定义计划」。
2. **生效时机**: 后台保存的计划立即在本实例生效、其他实例 15 秒内同步；`.env` 只在任务没有保存计划时作为启动默认值，修改后需重启。
3. **日志监控**: 定时任务的执行情况会在日志中记录。
4. **错误处理**: 单个任务的配置不可用时只影响它自己，其他任务照常应用——启动默认值里的 Cron 无效时记录错误日志且该任务不注册；已保存计划不兼容时保留该任务上一份已生效的计划（首次加载没有上一份则退回启动默认值），修复 `task_schedules` 后下一轮同步自动恢复。创建 CronJob 失败（例如同名任务被占用）会记录错误并在下一轮 15 秒同步重试，不会静默停用；读取失败按原因去重打日志，避免断连时刷屏。
5. **资源管理**: `TaskSchedulesService.onModuleDestroy` 会停止并移除全部 CronJob。

## 日志示例

### 启动时的日志
```
[SchedulerService] Scheduler auto-start: enabled
[SchedulerService] Dynamic cron job setup with expression: 0 */12 * * *
```

### 执行时的日志
```
[SchedulerService] handleCron
[SchedulerService] Scheduling fetch for source: zhihu
[SchedulerService] Scheduling fetch for source: weibo
```

### 停止时的日志
```
[SchedulerService] Stopped cron job: hot-data-fetch
[SchedulerService] Scheduler disabled
```

## 参考文档

- [NestJS Task Scheduling](https://docs.nestjs.com/techniques/task-scheduling#dynamic-cron-jobs)
- [Cron Expression Format](https://crontab.guru/)

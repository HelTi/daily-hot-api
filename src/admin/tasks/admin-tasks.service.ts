import {
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { TaskRunRecord } from '../../database/repositories/task-run.repository';
import { DailyBriefScheduler } from '../../daily-brief/daily-brief.scheduler';
import { DailyBriefService } from '../../daily-brief/daily-brief.service';
import { NewsBriefScheduler } from '../../news-brief/news-brief.scheduler';
import { NewsBriefService } from '../../news-brief/news-brief.service';
import { SchedulerService } from '../../scheduler/scheduler.service';
import { TaskRunsService } from '../../task-runs/task-runs.service';
import {
  SCHEDULED_TASKS,
  ScheduledTaskKey,
  X_POSTS_TASK_KEY,
  isScheduledTaskKey,
} from '../../task-runs/task.registry';
import { XPostsScheduler } from '../../x-posts/x-posts.scheduler';
import { computeNextRunAt } from './cron-next-run';
import type {
  AdminTaskRun,
  AdminTaskRunStatus,
  AdminTaskRunsResponse,
  AdminTaskSummary,
  AdminTasksResponse,
  AdminTaskTriggerResponse,
} from '../contracts';

/** 单次执行的结果；由各任务分支提供，交给 TaskRunsService 落库。 */
interface DispatchOutcome {
  status: 'success' | 'failed';
  summary?: Record<string, unknown>;
  error?: string;
}

/**
 * 管理后台的定时任务中心。
 *
 * 只做三件事：汇总实时调度状态、查询执行记录、在后台执行「手动触发」。
 * 手动触发会先写一条 running 记录并立刻返回 202，随后在进程内异步执行，
 * 前端通过轮询执行记录看到结果；这样与 Cron 共用同一套记录与并发锁，
 * 也不会让一次几分钟的抓取卡住 HTTP 请求。
 */
@Injectable()
export class AdminTasksService {
  private readonly logger = new Logger(AdminTasksService.name);

  constructor(
    private readonly taskRuns: TaskRunsService,
    private readonly schedulerService: SchedulerService,
    private readonly dailyBriefScheduler: DailyBriefScheduler,
    private readonly newsBriefScheduler: NewsBriefScheduler,
    private readonly dailyBriefService: DailyBriefService,
    private readonly newsBriefService: NewsBriefService,
    private readonly xPostsScheduler: XPostsScheduler,
  ) {}

  async getTasks(): Promise<AdminTasksResponse> {
    const tasks = SCHEDULED_TASKS.filter(
      (task) => task.key !== X_POSTS_TASK_KEY || this.xPostsScheduler.enabled,
    );
    const latest = await this.withStorage(async () => {
      // 先把超时的 running 回收掉：否则崩溃留下的记录会同时显示「执行中」并
      // 禁用「手动触发」，只能等下一次 Cron 才能解除（热榜默认 12 小时一次）。
      await Promise.all(
        tasks.map((task) => this.taskRuns.reclaimStaleRuns(task.key)),
      );
      return this.taskRuns.findLatestByTaskKeys(tasks.map((task) => task.key));
    });

    return {
      tasks: tasks.map((task) => {
        const lastRun = latest.get(task.key) ?? null;
        return this.toTaskSummary(task.key, lastRun);
      }),
    };
  }

  async listRuns(query: {
    page?: number;
    limit?: number;
    taskKey?: ScheduledTaskKey;
    status?: AdminTaskRunStatus;
    trigger?: 'cron' | 'manual';
  }): Promise<AdminTaskRunsResponse> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const result = await this.withStorage(() =>
      this.taskRuns.listRuns({
        page,
        limit,
        ...(query.taskKey ? { taskKey: query.taskKey } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.trigger ? { trigger: query.trigger } : {}),
      }),
    );

    return {
      items: result.items.map(toAdminTaskRun),
      total: result.total,
      page,
      limit,
    };
  }

  /**
   * 手动触发一次任务。
   *
   * 并发保护来自数据库唯一索引：同一任务已有 running 记录时返回 409，而不是
   * 默默排队；Cron 与手动触发因此不会互相踩踏。
   */
  async trigger(
    taskKey: string,
    actor: string,
  ): Promise<AdminTaskTriggerResponse> {
    if (!isScheduledTaskKey(taskKey)) {
      throw new NotFoundException({
        code: 'not_found',
        message: `未知的定时任务: ${taskKey}`,
      });
    }
    if (taskKey === X_POSTS_TASK_KEY) await this.xPostsScheduler.prepareRun();

    let run: TaskRunRecord | null;
    try {
      run = await this.taskRuns.startRun({
        taskKey,
        trigger: 'manual',
        actor,
      });
    } catch (error) {
      throw this.storageUnavailable(error);
    }

    if (!run) {
      throw new ConflictException({
        code: 'task_running',
        message: '该任务正在执行中，请等待本次执行结束后再触发',
      });
    }

    // 不 await：HTTP 先返回 202，执行结果写进执行记录，由前端轮询。
    void this.executeRun(run, taskKey);
    return { runId: run.id, taskKey, status: 'running' };
  }

  /**
   * 执行一次已抢占的任务（对外可见是为了让单元测试直接驱动，不依赖定时器）。
   */
  async executeRun(
    run: TaskRunRecord,
    taskKey: ScheduledTaskKey,
  ): Promise<void> {
    try {
      const outcome = await this.dispatch(taskKey, run);
      await this.taskRuns.finishRun(run, outcome);
      this.logger.log(
        `手动触发 ${taskKey} 完成：${outcome.status}` +
          (outcome.error ? `（${outcome.error}）` : ''),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`手动触发 ${taskKey} 失败：${message}`);
      await this.taskRuns.finishRun(run, { status: 'failed', error: message });
    }
  }

  private dispatch(
    taskKey: ScheduledTaskKey,
    run: TaskRunRecord,
  ): Promise<DispatchOutcome> {
    switch (taskKey) {
      case 'hot-data-fetch':
        return this.dispatchHotFetch();
      case 'daily-brief':
        return this.dispatchDailyBrief();
      case 'news-brief':
        return this.dispatchNewsBrief();
      case X_POSTS_TASK_KEY:
        return this.xPostsScheduler.execute(run);
      default:
        throw new NotFoundException({
          code: 'not_found',
          message: `未知的定时任务: ${String(taskKey)}`,
        });
    }
  }

  private async dispatchHotFetch(): Promise<DispatchOutcome> {
    const { sources, results } = await this.schedulerService.runManualFetch();
    const summary = this.schedulerService.summarizeFetch(sources, results);
    const succeeded = Number(summary.succeeded ?? 0);

    if (sources.length > 0 && succeeded === 0) {
      return {
        status: 'failed',
        summary,
        error: '所有来源抓取失败',
      };
    }
    return { status: 'success', summary };
  }

  private async dispatchDailyBrief(): Promise<DispatchOutcome> {
    const brief = await this.dailyBriefService.generateBrief();
    const summary: Record<string, unknown> = {};
    if (brief && typeof brief === 'object') {
      for (const key of ['briefDate', 'period', 'status', 'model'] as const) {
        const value = (brief as Record<string, unknown>)[key];
        if (value !== undefined) summary[key] = value;
      }
    }
    return { status: 'success', summary };
  }

  private async dispatchNewsBrief(): Promise<DispatchOutcome> {
    const result = await this.newsBriefService.generate();
    const succeeded = result.results.filter(
      (item) => item.status === 'success',
    ).length;
    const failed = result.results.filter(
      (item) => item.status === 'failed',
    ).length;
    const summary = {
      briefDate: result.briefDate,
      period: result.period,
      succeeded,
      failed,
      categories: result.results.map((item) => ({
        category: item.category,
        status: item.status,
        ...(item.status === 'failed' && item.error
          ? { error: item.error }
          : {}),
      })),
    };

    // 全部 skipped（当天各板块都已有成功记录）不算失败；只有每个板块都 failed
    // 才把这次执行记为失败。
    if (result.results.length > 0 && failed === result.results.length) {
      return { status: 'failed', summary, error: '所有板块生成失败' };
    }
    return { status: 'success', summary };
  }

  private toTaskSummary(
    key: ScheduledTaskKey,
    lastRun: TaskRunRecord | null,
  ): AdminTaskSummary {
    const definition = SCHEDULED_TASKS.find((task) => task.key === key);
    const live = this.liveState(key);

    return {
      key,
      label: definition?.label ?? key,
      description: definition?.description ?? '',
      enabled: live.enabled,
      running: lastRun?.status === 'running',
      cronExpression: live.cronExpression,
      timezone: live.timezone,
      nextRunAt: live.nextRunAt,
      lastRun: lastRun ? toAdminTaskRun(lastRun) : null,
    };
  }

  /** 调度器运行期状态：启停可以随时变，只能读服务实例。 */
  private liveState(key: ScheduledTaskKey): {
    enabled: boolean;
    cronExpression: string | null;
    timezone: string | null;
    nextRunAt: string | null;
  } {
    switch (key) {
      case 'hot-data-fetch': {
        const status = this.schedulerService.getStatus();
        return {
          enabled: status.schedulerEnabled,
          cronExpression: status.cronExpression ?? null,
          // 热榜调度器使用进程时区，没有独立 timezone 配置。
          timezone: null,
          nextRunAt: status.schedulerEnabled
            ? computeNextRunAt(status.cronExpression, null)
            : null,
        };
      }
      case 'daily-brief': {
        const status = this.dailyBriefScheduler.getStatus();
        return {
          enabled: status.enabled,
          cronExpression: status.cronExpression ?? null,
          timezone: status.timezone ?? null,
          nextRunAt: status.enabled
            ? computeNextRunAt(status.cronExpression, status.timezone)
            : null,
        };
      }
      case 'news-brief': {
        const status = this.newsBriefScheduler.getStatus();
        return {
          enabled: status.enabled,
          cronExpression: status.cronExpression ?? null,
          timezone: status.timezone ?? null,
          nextRunAt: status.enabled
            ? computeNextRunAt(status.cronExpression, status.timezone)
            : null,
        };
      }
      case X_POSTS_TASK_KEY:
        return this.xPostsScheduler.getStatus();
      default: {
        throw new NotFoundException({
          code: 'not_found',
          message: `未知的定时任务: ${String(key)}`,
        });
      }
    }
  }

  private async withStorage<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw this.storageUnavailable(error);
    }
  }

  private storageUnavailable(error: unknown): ServiceUnavailableException {
    const reason = error instanceof Error ? error.message : String(error);
    this.logger.error(`任务执行记录存储不可用: ${reason}`);
    return new ServiceUnavailableException({
      code: 'unavailable',
      message: '任务存储暂不可用，请稍后重试',
    });
  }
}

function toAdminTaskRun(run: TaskRunRecord): AdminTaskRun {
  const definition = SCHEDULED_TASKS.find((task) => task.key === run.taskKey);
  return {
    id: run.id,
    taskKey: run.taskKey as AdminTaskRun['taskKey'],
    taskLabel: definition?.label ?? run.taskKey,
    trigger: run.trigger,
    status: run.status,
    startedAt: run.startedAt.toISOString(),
    ...(run.finishedAt ? { finishedAt: run.finishedAt.toISOString() } : {}),
    ...(run.durationMs !== undefined ? { durationMs: run.durationMs } : {}),
    ...(run.actor ? { actor: run.actor } : {}),
    ...(run.summary ? { summary: run.summary } : {}),
    ...(run.error ? { error: run.error } : {}),
  };
}

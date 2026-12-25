import { Injectable, Logger, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  TaskRunConflictError,
  TaskRunRecord,
  TaskRunRepository,
  TaskRunStatus,
  UpsertTerminalAuditInput,
} from '../database/repositories/task-run.repository';
import { NotificationsService } from '../notifications/notifications.service';
import { cloneDefaultTaskNotifications } from '../task-schedules/task-schedule-notifications';
import { TaskSchedulesService } from '../task-schedules/task-schedules.service';
import {
  ScheduledTaskKey,
  getScheduledTaskDefinition,
  isScheduledTaskKey,
} from './task.registry';

const TASK_RUN_RETENTION_MS = 30 * 24 * 60 * 60_000;

export interface StartTaskRunOptions {
  taskKey: ScheduledTaskKey;
  trigger: 'cron' | 'manual';
  /** `scheduler` 或 `admin`。 */
  actor: string;
}

export interface FinishTaskRunOptions {
  status: 'success' | 'failed';
  summary?: Record<string, unknown>;
  error?: string;
}

/**
 * 定时任务执行记录的读写。
 *
 * 调度器和管理后台共用同一份实现，
 * 保证「Cron 执行」与「手动触发」在记录口径、并发锁和超时回收上完全一致。
 */
@Injectable()
export class TaskRunsService {
  private readonly logger = new Logger(TaskRunsService.name);

  constructor(
    private readonly repository: TaskRunRepository,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly taskSchedules?: TaskSchedulesService,
  ) {}

  ensureIndexes(): Promise<void> {
    return this.repository.ensureIndexes();
  }

  /**
   * 抢占一次执行权。
   *
   * 1. 先回收超过 `staleAfterMinutes` 仍停在 running 的记录（进程崩溃留下的锁）；
   * 2. 再插入新记录；唯一部分索引保证同一任务同时只有一次执行。
   *
   * 已被占用时返回 null（Cron 跳过本轮、手动触发返回 409），其他存储错误上抛。
   */
  async startRun(options: StartTaskRunOptions): Promise<TaskRunRecord | null> {
    const definition = getScheduledTaskDefinition(options.taskKey);
    const now = new Date();
    const staleBefore = new Date(
      now.getTime() - definition.staleAfterMinutes * 60_000,
    );

    const reclaimed = await this.repository.reclaimStale(
      options.taskKey,
      staleBefore,
      now,
    );
    if (reclaimed > 0) {
      this.logger.warn(
        `回收 ${reclaimed} 条超时的 ${definition.label} 执行记录（进程中断或超时）`,
      );
    }

    try {
      return await this.repository.insertRunning({
        id: randomUUID(),
        taskKey: options.taskKey,
        trigger: options.trigger,
        actor: options.actor,
        startedAt: now,
      });
    } catch (error) {
      if (error instanceof TaskRunConflictError) return null;
      throw error;
    }
  }

  /**
   * 结束一次执行。
   *
   * 记录写入失败只记日志、不向上抛：任务本身已经跑完，不能因为审计写入失败
   * 让调用方以为业务失败。
   */
  async finishRun(
    run: TaskRunRecord,
    options: FinishTaskRunOptions,
  ): Promise<void> {
    const now = new Date();
    const durationMs = Math.max(0, now.getTime() - run.startedAt.getTime());
    let canNotify = true;
    try {
      const updated = await this.repository.finish(run.id, {
        status: options.status,
        finishedAt: now,
        durationMs,
        ...(options.summary !== undefined ? { summary: options.summary } : {}),
        ...(options.error !== undefined ? { error: options.error } : {}),
      });
      if (!updated) {
        canNotify = false;
        this.logger.warn(
          `执行记录 ${run.id}（${run.taskKey}）已不在 running 状态，跳过收尾写入`,
        );
      }
    } catch (error) {
      this.logger.error(
        `写入任务执行结果失败（${run.taskKey}/${run.id}）: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    if (canNotify && this.notifications) {
      const policy =
        this.taskSchedules && isScheduledTaskKey(run.taskKey)
          ? this.taskSchedules.getNotificationSettings(run.taskKey)
          : cloneDefaultTaskNotifications();
      const triggerAllowed = run.trigger === 'cron' || policy.includeManual;
      if (triggerAllowed) {
        const definition = isScheduledTaskKey(run.taskKey)
          ? getScheduledTaskDefinition(run.taskKey)
          : undefined;
        const taskLabel = definition?.label ?? run.taskKey;
        const channelsPatch =
          policy.channels.length > 0 ? { channels: policy.channels } : {};
        if (options.status === 'failed' && policy.onFailure) {
          const skipDuplicateFailure =
            definition?.notifyFailureOnceUntilRecovery
              ? await this.shouldSkipConsecutiveFailureNotification(
                  run,
                  policy.includeManual,
                )
              : false;
          if (!skipDuplicateFailure) {
            void this.notifications
              .notifyTaskFailure({
                taskKey: run.taskKey,
                taskLabel,
                runId: run.id,
                trigger: run.trigger,
                startedAt: run.startedAt,
                finishedAt: now,
                durationMs,
                error: options.error,
                summary: options.summary,
                ...channelsPatch,
              })
              .catch(() => undefined);
          }
        } else if (options.status === 'success' && policy.onSuccess) {
          void this.notifications
            .notifyTaskSuccess({
              taskKey: run.taskKey,
              taskLabel,
              runId: run.id,
              trigger: run.trigger,
              startedAt: run.startedAt,
              finishedAt: now,
              durationMs,
              summary: options.summary,
              ...channelsPatch,
            })
            .catch(() => undefined);
        }
      }
    }
  }

  private async shouldSkipConsecutiveFailureNotification(
    run: TaskRunRecord,
    includeManualFailures: boolean,
  ): Promise<boolean> {
    try {
      const previous = await this.repository.findPreviousTerminal(
        run.taskKey,
        run.id,
        { includeManualFailures },
      );
      if (previous?.status === 'failed') {
        this.logger.debug(
          `定时任务 ${run.taskKey} 处于连续失败状态，跳过重复失败告警（${run.id}）`,
        );
        return true;
      }
    } catch (error) {
      this.logger.warn(
        `查询定时任务 ${run.taskKey} 上次执行状态失败，照常触发失败告警：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    return false;
  }

  /**
   * 主动回收某个任务的陈旧 running 记录。
   *
   * 任务卡片读取时调用：进程崩溃留下的 running 既会显示「执行中」，又会挡住
   * 管理员的「手动触发」按钮，等到下一次 Cron 才恢复（热榜默认 12 小时一次）。
   * 读时回收让状态在 15/30 分钟内自动恢复，也避免死锁。
   */
  async reclaimStaleRuns(taskKey: ScheduledTaskKey): Promise<number> {
    const definition = getScheduledTaskDefinition(taskKey);
    const now = new Date();
    const staleBefore = new Date(
      now.getTime() - definition.staleAfterMinutes * 60_000,
    );
    return this.repository.reclaimStale(taskKey, staleBefore, now);
  }

  listRuns(input: {
    page: number;
    limit: number;
    taskKey?: string;
    status?: TaskRunStatus;
    trigger?: 'cron' | 'manual';
  }): Promise<{ items: TaskRunRecord[]; total: number }> {
    return this.repository.list(input);
  }

  findLatestByTaskKeys(
    taskKeys: readonly string[],
  ): Promise<Map<string, TaskRunRecord>> {
    return this.repository.findLatestByTaskKeys(taskKeys);
  }

  findRecentByTaskKeys(
    taskKeys: readonly string[],
    limitPerTask: number,
  ): Promise<Map<string, TaskRunRecord[]>> {
    return this.repository.findRecentByTaskKeys(taskKeys, limitPerTask);
  }

  summarizeWindow(
    since: Date,
    taskKeys: readonly string[],
  ): Promise<{
    successCount: number;
    failedCount: number;
    runningCount: number;
    lastFailureAt: Date | null;
  }> {
    return this.repository.summarizeWindow(since, taskKeys);
  }

  findRunning(taskKey: string): Promise<TaskRunRecord | null> {
    return this.repository.findRunning(taskKey);
  }

  /**
   * 幂等写入或补写单栏目工作流的终态审计记录（`workflow/<id>`）。
   * 超出 30 天保留期的陈旧记录不再回填，返回 `'expired'`。
   */
  async recordWorkflowTerminalAudit(
    input: UpsertTerminalAuditInput,
    now: Date = new Date(),
  ): Promise<'written' | 'stale_skipped' | 'expired'> {
    if (now.getTime() - input.startedAt.getTime() >= TASK_RUN_RETENTION_MS) {
      return 'expired';
    }
    const written = await this.repository.upsertTerminalAudit(input);
    if (
      written &&
      input.trigger === 'cron' &&
      input.status === 'failed' &&
      this.notifications
    ) {
      const taskLabel =
        typeof input.summary?.workflowName === 'string' &&
        input.summary.workflowName.trim() !== ''
          ? input.summary.workflowName.trim()
          : input.taskKey;
      void this.notifications
        .notifyTaskFailure({
          taskKey: input.taskKey,
          taskLabel,
          runId: input.id,
          trigger: input.trigger,
          startedAt: input.startedAt,
          finishedAt: input.finishedAt,
          durationMs: input.durationMs,
          error: input.error,
          summary: input.summary,
        })
        .catch(() => undefined);
    }
    return written ? 'written' : 'stale_skipped';
  }

  /**
   * 幂等写入自定义定时任务的终态审计记录（`custom-task/<id>`）。
   * 当为 `cron` 自动调度失败且首次写入时，复用统一告警通道通知管理员。
   */
  async recordCustomTaskTerminalAudit(
    input: UpsertTerminalAuditInput,
    now: Date = new Date(),
  ): Promise<'written' | 'stale_skipped' | 'expired'> {
    if (now.getTime() - input.startedAt.getTime() >= TASK_RUN_RETENTION_MS) {
      return 'expired';
    }
    const written = await this.repository.upsertTerminalAudit(input);
    if (
      written &&
      input.trigger === 'cron' &&
      input.status === 'failed' &&
      this.notifications
    ) {
      const taskLabel =
        typeof input.summary?.customTaskName === 'string' &&
        input.summary.customTaskName.trim() !== ''
          ? input.summary.customTaskName.trim()
          : input.taskKey;
      void this.notifications
        .notifyTaskFailure({
          taskKey: input.taskKey,
          taskLabel,
          runId: input.id,
          trigger: input.trigger,
          startedAt: input.startedAt,
          finishedAt: input.finishedAt,
          durationMs: input.durationMs,
          error: input.error,
          summary: input.summary,
        })
        .catch(() => undefined);
    }
    return written ? 'written' : 'stale_skipped';
  }
}

import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mapWithConcurrency } from '../daily-brief/utils/concurrency';
import {
  CustomTaskRunConflictError,
  CustomTaskRunRepository,
} from '../database/repositories/custom-task-run.repository';
import { CustomTaskRepository } from '../database/repositories/custom-task.repository';
import type { CustomTask } from '../database/schemas/custom-task.schema';
import { RuntimeSettingsService } from '../runtime-settings/runtime-settings.service';
import { TaskRunsService } from '../task-runs/task-runs.service';
import { computeNextRunAt } from '../task-schedules/cron-next-run';
import { CustomTasksRunnerService } from './custom-tasks.runner';

const DISPATCH_INTERVAL_MS = 60_000;
const DUE_BATCH_LIMIT = 10;
const RUN_CONCURRENCY = 2;
const STALE_RUN_MINUTES = 10;

@Injectable()
export class CustomTasksDispatcherService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(CustomTasksDispatcherService.name);
  private timer: NodeJS.Timeout | null = null;
  private indexesReady = false;
  private ticking = false;
  private destroyed = false;

  constructor(
    private readonly runtimeSettings: RuntimeSettingsService,
    private readonly customTaskRepo: CustomTaskRepository,
    private readonly customTaskRunRepo: CustomTaskRunRepository,
    private readonly taskRuns: TaskRunsService,
    private readonly runner: CustomTasksRunnerService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.runtimeSettings.adminMode === 'off') {
      return;
    }
    this.timer = setInterval(() => {
      void this.tick();
    }, DISPATCH_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    this.destroyed = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async ensureIndexesReady(): Promise<boolean> {
    if (this.indexesReady) return true;
    try {
      await Promise.all([
        this.customTaskRepo.ensureIndexes(),
        this.customTaskRunRepo.ensureIndexes(),
        this.taskRuns.ensureIndexes(),
      ]);
      this.indexesReady = true;
      return true;
    } catch (error) {
      this.logger.warn(
        `初始化自定义任务索引失败，将在下一轮重试：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    }
  }

  async tick(now: Date = new Date()): Promise<number> {
    if (
      this.destroyed ||
      this.ticking ||
      this.runtimeSettings.adminMode === 'off' ||
      !this.runtimeSettings.isReady()
    ) {
      return 0;
    }

    this.ticking = true;
    try {
      const ready = await this.ensureIndexesReady();
      if (!ready) return 0;

      const dueTasks = await this.customTaskRepo.findDueTasks(
        now,
        DUE_BATCH_LIMIT,
      );
      if (dueTasks.length === 0) return 0;

      const claimedTasks: CustomTask[] = [];
      for (const task of dueTasks) {
        const expectedNextRunAt = task.schedule.nextRunAt;
        if (!expectedNextRunAt) continue;

        const nextIso = computeNextRunAt(
          task.schedule.cronExpression,
          task.schedule.timezone || 'Asia/Shanghai',
          new Date(now.getTime() + 1000),
        );
        const nextRunAt = nextIso ? new Date(nextIso) : null;
        const claimed = await this.customTaskRepo.claimDueSlot(
          task._id,
          expectedNextRunAt,
          nextRunAt,
        );
        if (claimed) {
          claimedTasks.push(claimed);
        }
      }

      if (claimedTasks.length === 0) return 0;

      await mapWithConcurrency(claimedTasks, RUN_CONCURRENCY, async (task) => {
        await this.dispatchClaimedTask(task, now);
      });

      return claimedTasks.length;
    } catch (error) {
      this.logger.warn(
        `自定义任务调度扫描异常：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return 0;
    } finally {
      this.ticking = false;
    }
  }

  private async dispatchClaimedTask(
    task: CustomTask,
    now: Date,
  ): Promise<void> {
    const staleBefore = new Date(now.getTime() - STALE_RUN_MINUTES * 60_000);
    await this.customTaskRunRepo.reclaimStale(task._id, staleBefore, now);

    try {
      const run = await this.customTaskRunRepo.insertRunning({
        id: randomUUID(),
        taskId: task._id,
        taskName: task.name,
        trigger: 'cron',
        sendDelivery: true,
        startedAt: now,
      });
      await this.runner.executeRun(task, run, { sendDelivery: true });
    } catch (error) {
      if (error instanceof CustomTaskRunConflictError) {
        this.logger.warn(`自定义任务 ${task.name} 仍在执行中，跳过本轮调度`);
        return;
      }
      this.logger.error(
        `调度执行自定义任务 ${task.name} 失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}

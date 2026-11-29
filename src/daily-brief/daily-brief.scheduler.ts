import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { DailyBriefService } from './daily-brief.service';
import { DailyBriefConfigService } from './daily-brief.config';
import { TaskRunsService } from '../task-runs/task-runs.service';
import { TaskRunRecord } from '../database/repositories/task-run.repository';

@Injectable()
export class DailyBriefScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DailyBriefScheduler.name);
  private readonly cronJobName = 'daily-brief-generate';
  private isRunning = false;
  private enabled = false;

  constructor(
    private readonly config: DailyBriefConfigService,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly dailyBriefService: DailyBriefService,
    private readonly taskRuns: TaskRunsService,
  ) {
    this.enabled = this.config.enabled;
  }

  onModuleInit() {
    this.setupCronJob();
  }

  onModuleDestroy() {
    this.stopCronJob();
  }

  /**
   * 调度器是否启用的唯一事实来源。
   * `start()` / `stop()` 只改内存状态，直接读 `BRIEF_ENABLED` 会与真实状态不一致。
   */
  isEnabled() {
    return this.enabled;
  }

  getStatus() {
    return {
      isRunning: this.isRunning,
      enabled: this.enabled,
      cronExpression: this.config.cronExpression,
      timezone: this.config.timezone,
      cronJobExists: this.schedulerRegistry.doesExist('cron', this.cronJobName),
    };
  }

  start() {
    this.enabled = true;
    this.setupCronJob();
  }

  stop() {
    this.enabled = false;
    this.stopCronJob();
  }

  reconfigure() {
    // 只重建当前进程的 Cron，不覆盖运行期的 start/stop 状态。
    this.setupCronJob();
  }

  private setupCronJob() {
    try {
      this.stopCronJob();

      if (!this.enabled) {
        this.logger.log('Daily brief scheduler is disabled');
        return;
      }

      const cronExpression = this.config.cronExpression;
      const timezone = this.config.timezone;
      const job = new CronJob(
        cronExpression,
        () => {
          void this.handleCron();
        },
        null,
        false,
        timezone,
      );

      this.schedulerRegistry.addCronJob(this.cronJobName, job);
      job.start();
      this.logger.log(
        `Daily brief cron job setup with expression: ${cronExpression}`,
      );
    } catch (error) {
      this.logger.error('Failed to setup daily brief cron job:', error);
    }
  }

  private stopCronJob() {
    try {
      if (this.schedulerRegistry.doesExist('cron', this.cronJobName)) {
        this.schedulerRegistry.deleteCronJob(this.cronJobName);
        this.logger.log(`Stopped cron job: ${this.cronJobName}`);
      }
    } catch (error) {
      this.logger.error('Failed to stop daily brief cron job:', error);
    }
  }

  private async handleCron() {
    if (!this.enabled || this.isRunning) {
      return;
    }
    if (!this.config.isRuntimeReady()) {
      // 首次快照成功读取之前不启动任务：在未知配置下开跑会写坏历史与缓存。
      this.logger.warn('运行时配置未就绪，跳过本次每日简报生成');
      return;
    }

    let run: TaskRunRecord | null;
    try {
      run = await this.taskRuns.startRun({
        taskKey: 'daily-brief',
        trigger: 'cron',
        actor: 'scheduler',
      });
    } catch (error) {
      this.logger.error(
        `记录每日简报任务失败: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return;
    }
    if (!run) {
      this.logger.warn('已有每日简报任务在执行，跳过本轮调度');
      return;
    }

    this.isRunning = true;
    try {
      const brief = await this.dailyBriefService.generateBrief();
      await this.taskRuns.finishRun(run, {
        status: 'success',
        summary: summarizeBrief(brief),
      });
    } catch (error) {
      this.logger.error('Daily brief generation failed:', error);
      await this.taskRuns.finishRun(run, {
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      this.isRunning = false;
    }
  }
}

/** 只挑对排障有用的公开字段，避免把整份简报写进执行摘要。 */
function summarizeBrief(brief: unknown): Record<string, unknown> {
  const summary: Record<string, unknown> = {};
  if (!brief || typeof brief !== 'object') return summary;
  for (const key of ['briefDate', 'period', 'status', 'model'] as const) {
    const value = (brief as Record<string, unknown>)[key];
    if (value !== undefined) summary[key] = value;
  }
  return summary;
}

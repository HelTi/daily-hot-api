import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DailyBriefService } from './daily-brief.service';
import { DailyBriefConfigService } from './daily-brief.config';
import { TaskRunsService } from '../task-runs/task-runs.service';
import { TaskRunRecord } from '../database/repositories/task-run.repository';
import { TaskSchedulesService } from '../task-schedules/task-schedules.service';

@Injectable()
export class DailyBriefScheduler implements OnModuleInit {
  private readonly logger = new Logger(DailyBriefScheduler.name);
  private readonly taskKey = 'daily-brief';
  private isRunning = false;

  constructor(
    private readonly config: DailyBriefConfigService,
    private readonly dailyBriefService: DailyBriefService,
    private readonly taskRuns: TaskRunsService,
    private readonly taskSchedules: TaskSchedulesService,
  ) {}

  onModuleInit() {
    this.taskSchedules.register({
      key: this.taskKey,
      jobName: 'daily-brief-generate',
      baseline: {
        enabled: this.config.enabled,
        cronExpression: this.config.cronExpression,
        timezone: this.config.timezone,
      },
      run: () => this.handleCron(),
    });
  }

  isEnabled() {
    return this.taskSchedules.getStatus(this.taskKey).active;
  }

  getStatus() {
    const schedule = this.taskSchedules.getStatus(this.taskKey);
    return {
      isRunning: this.isRunning,
      enabled: schedule.active,
      cronExpression: schedule.cronExpression,
      timezone: schedule.timezone,
      cronJobExists: schedule.cronJobExists,
    };
  }

  start() {
    this.taskSchedules.setEnabled(this.taskKey, true);
  }

  stop() {
    this.taskSchedules.setEnabled(this.taskKey, false);
  }

  reconfigure() {
    this.taskSchedules.reconfigure(this.taskKey);
  }

  private async handleCron() {
    if (!this.taskSchedules.isEnabled(this.taskKey) || this.isRunning) {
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
        taskKey: this.taskKey,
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

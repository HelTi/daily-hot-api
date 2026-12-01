import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { HotListsService } from '../host-lists/hot-lists.service';
import { NewsBriefConfigService } from './news-brief.config';
import { NewsBriefService } from './news-brief.service';
import { NewsCategoryProfile } from './interfaces/news-brief.interface';
import { PROMPT_BUDGET } from './clients/news-brief-ai.client';
import { TaskRunsService } from '../task-runs/task-runs.service';
import { TaskRunRecord } from '../database/repositories/task-run.repository';
import { TaskSchedulesService } from '../task-schedules/task-schedules.service';

@Injectable()
export class NewsBriefScheduler implements OnModuleInit {
  private readonly logger = new Logger(NewsBriefScheduler.name);
  private readonly taskKey = 'news-brief';
  private isRunning = false;

  constructor(
    private readonly config: NewsBriefConfigService,
    private readonly newsBriefService: NewsBriefService,
    private readonly hotListsService: HotListsService,
    private readonly taskRuns: TaskRunsService,
    private readonly taskSchedules: TaskSchedulesService,
  ) {}

  onModuleInit() {
    // 必须在 onModuleInit 里校验：HotListsService 通过 DiscoveryService 在
    // 自己的 onModuleInit 才完成来源注册，构造函数阶段 getAllSources() 还是空。
    // 校验全部已注册板块（不只是启用的）：registry 是仓库内的静态代码，写错
    // 来源 code 必须立刻暴露，而不是等到有人改 NEWS_BRIEF_CATEGORIES 才炸。
    this.validateCategoryProfiles(this.config.knownCategories);
    this.taskSchedules.register({
      key: this.taskKey,
      jobName: 'news-brief-generate',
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
      categories: this.config.categoryCodes,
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
      this.logger.warn('运行时配置未就绪，跳过本次新闻简报生成');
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
        `记录新闻简报任务失败: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return;
    }
    if (!run) {
      this.logger.warn('已有新闻简报任务在执行，跳过本轮调度');
      return;
    }

    this.isRunning = true;
    try {
      const result = await this.newsBriefService.generate();
      const succeeded = result.results.filter(
        (item) => item.status === 'success',
      ).length;
      const failed = result.results.filter(
        (item) => item.status === 'failed',
      ).length;
      this.logger.log(
        `News brief run for ${result.briefDate}/${result.period}: ${succeeded} succeeded, ${failed} failed`,
      );
      await this.taskRuns.finishRun(run, {
        // 全部 skipped（已有成功记录）不算失败；只有每个板块都失败才算失败。
        status:
          result.results.length > 0 && failed === result.results.length
            ? 'failed'
            : 'success',
        ...(result.results.length > 0 && failed === result.results.length
          ? { error: '所有板块生成失败' }
          : {}),
        summary: {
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
        },
      });
    } catch (error) {
      this.logger.error('News brief generation failed:', error);
      await this.taskRuns.finishRun(run, {
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      this.isRunning = false;
    }
  }

  private validateCategoryProfiles(profiles: NewsCategoryProfile[]) {
    const registeredSources = new Set(this.hotListsService.getAllSources());
    const missingSources: string[] = [];
    const oversized: string[] = [];

    for (const profile of profiles) {
      for (const source of profile.sources) {
        if (!registeredSources.has(source)) {
          missingSources.push(`${profile.code}:${source}`);
        }
      }
      if (profile.maxItems > PROMPT_BUDGET.maxOutputItems) {
        oversized.push(`${profile.code}:${profile.maxItems}`);
      }
    }

    if (missingSources.length > 0) {
      throw new Error(
        `Unknown hot list source(s) in news category registry: ${missingSources.join(
          ', ',
        )}`,
      );
    }
    if (oversized.length > 0) {
      throw new Error(
        `News category maxItems exceeds PROMPT_BUDGET.maxOutputItems (${PROMPT_BUDGET.maxOutputItems}): ${oversized.join(
          ', ',
        )}`,
      );
    }
  }
}

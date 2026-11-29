import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { HotListsService } from '../host-lists/hot-lists.service';
import { SourceConfigRepository } from '../database/repositories/source-config.repository';
import { FetchHotDataTask, FetchResult } from './tasks/fetch-hot-data.task';
import { CronJob } from 'cron';
import { randomUUID } from 'crypto';
import { RuntimeSettingsService } from '../runtime-settings/runtime-settings.service';
import { TaskRunsService } from '../task-runs/task-runs.service';
import { TaskRunRecord } from '../database/repositories/task-run.repository';

type FetchRun = {
  runId: string;
  status: 'running' | 'completed' | 'failed';
  sourceCount: number;
  startedAt: string;
  completedAt?: string;
  results?: Array<Omit<FetchResult, 'items'>>;
  error?: string;
};

@Injectable()
export class SchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SchedulerService.name);
  private isRunning = false;
  private schedulerEnabled = false;
  private readonly cronJobName = 'hot-data-fetch';

  private readonly ignoreSources: string[] = [];
  private readonly runs = new Map<string, FetchRun>();

  constructor(
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly configService: ConfigService,
    private readonly runtimeSettings: RuntimeSettingsService,
    private readonly hotListsService: HotListsService,
    private readonly sourceConfigRepository: SourceConfigRepository,
    private readonly fetchHotDataTask: FetchHotDataTask,
    private readonly taskRuns: TaskRunsService,
  ) {
    this.loadIgnoreSources();
    this.loadSchedulerConfig();
  }

  async onModuleInit() {
    await this.initializeSourceConfigs();
    this.setupDynamicCronJob();
  }

  onModuleDestroy() {
    this.stopDynamicCronJob();
  }

  // 加载忽略的数据源配置
  private loadIgnoreSources() {
    const ignoreSaveConfig = this.configService.get<string>(
      'IGNORE_SAVE_SOURCES',
    );
    if (ignoreSaveConfig) {
      this.ignoreSources.push(
        ...ignoreSaveConfig.split(',').map((s) => s.trim()),
      );
      this.logger.log(
        `Ignoring sources for saving: ${this.ignoreSources.join(', ')}`,
      );
    }
  }

  // 加载定时任务配置
  private loadSchedulerConfig() {
    const autoStart = this.configService.get<boolean>(
      'SCHEDULER_AUTO_START',
      true,
    );
    this.schedulerEnabled = autoStart;
    this.logger.log(
      `Scheduler auto-start: ${autoStart ? 'enabled' : 'disabled'}`,
    );
  }

  // 设置动态定时任务
  private setupDynamicCronJob() {
    try {
      // 先停止现有的定时任务
      this.stopDynamicCronJob();

      // 从配置中获取 cron 表达式
      const cronExpression = this.configService.get<string>(
        'SCHEDULER_CRON_EXPRESSION',
        '0 */12 * * *',
      );
      this.logger.log(`cronExpression: ${cronExpression}`);

      if (this.schedulerEnabled) {
        // 创建新的 CronJob
        const job = new CronJob(cronExpression, () => {
          void this.handleCron();
        });

        // 添加到 SchedulerRegistry
        this.schedulerRegistry.addCronJob(this.cronJobName, job);
        job.start();

        this.logger.log(
          `Dynamic cron job setup with expression: ${cronExpression}`,
        );
      } else {
        this.logger.log('Scheduler is disabled, not starting cron job');
      }
    } catch (error) {
      this.logger.error('Failed to setup dynamic cron job:', error);
    }
  }

  // 停止动态定时任务
  private stopDynamicCronJob() {
    try {
      if (this.schedulerRegistry.doesExist('cron', this.cronJobName)) {
        this.schedulerRegistry.deleteCronJob(this.cronJobName);
        this.logger.log(`Stopped cron job: ${this.cronJobName}`);
      }
    } catch (error) {
      this.logger.error('Failed to stop cron job:', error);
    }
  }

  // 检查数据源是否应该被忽略
  private shouldIgnoreSource(source: string): boolean {
    return this.ignoreSources.includes(source);
  }

  // 初始化数据源配置
  private async initializeSourceConfigs() {
    try {
      const sources = this.hotListsService.getAllSources();
      await this.sourceConfigRepository.initializeConfigs(sources);
      this.logger.log(`Initialized ${sources.length} source configurations`);
    } catch (error) {
      this.logger.error('Failed to initialize source configs:', error);
    }
  }

  // 主定时任务处理函数
  async handleCron() {
    // Cron 回调没有 HTTP 响应可承载 503，快照未就绪时只跳过本轮并留下原因；
    // 下一轮调度（或连接恢复后的轮询）拿到快照即可继续，不打断定时任务本身。
    if (!this.runtimeSettings.isReady()) {
      this.logger.warn('运行时配置未就绪，跳过本次热榜抓取');
      return;
    }

    // 检查定时任务是否启用
    this.logger.log('handleCron');
    if (!this.schedulerEnabled) {
      return;
    }

    if (this.isRunning) {
      this.logger.debug('Previous task still running, skipping...');
      return;
    }

    let run: TaskRunRecord | null;
    try {
      run = await this.taskRuns.startRun({
        taskKey: 'hot-data-fetch',
        trigger: 'cron',
        actor: 'scheduler',
      });
    } catch (error) {
      // 执行记录写不进去也不能让 Cron 崩掉；下一轮再试。
      this.logger.error(
        `记录热榜抓取任务失败: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return;
    }
    if (!run) {
      this.logger.warn('已有热榜抓取任务在执行，跳过本轮调度');
      return;
    }

    this.isRunning = true;
    try {
      const { sources, results } = await this.processScheduledTasks();
      await this.taskRuns.finishRun(run, {
        status: 'success',
        summary: this.summarizeFetch(sources, results),
      });
    } catch (error) {
      this.logger.error('Error in scheduled task:', error);
      await this.taskRuns.finishRun(run, {
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      this.isRunning = false;
    }
  }

  // 处理定时任务
  private async processScheduledTasks(): Promise<{
    sources: string[];
    results: FetchResult[];
  }> {
    // 启动时 MongoDB 不可用可能导致初次配置初始化失败；每次调度重试一次。
    await this.initializeSourceConfigs();
    const enabledConfigs = await this.sourceConfigRepository.findEnabled();
    const now = Date.now();
    const sources = enabledConfigs
      .filter((config) => {
        if (this.shouldIgnoreSource(config.source)) return false;
        const interval =
          Number.isFinite(config.interval) && config.interval > 0
            ? config.interval
            : 30;
        return (
          !config.lastFetchAt ||
          config.lastFetchAt.getTime() + interval * 60_000 <= now
        );
      })
      .map((config) => config.source);
    const results =
      sources.length > 0
        ? await this.fetchHotDataTask.executeBatch(sources)
        : [];
    return { sources, results };
  }

  /**
   * 手动触发的来源解析。
   *
   * 不传来源时取「全部启用来源」，与 `/api/scheduler/trigger` 的既有语义一致；
   * Cron 走的是另一套「按 interval 到期」的筛选（见 processScheduledTasks）。
   */
  private async resolveManualSources(source?: string): Promise<string[]> {
    if (source) {
      if (this.shouldIgnoreSource(source)) {
        throw new BadRequestException(`Source '${source}' is ignored`);
      }
      if (!this.hotListsService.getAllSources().includes(source)) {
        throw new NotFoundException(`Source '${source}' not found`);
      }
      return [source];
    }

    await this.initializeSourceConfigs();
    const enabledConfigs = await this.sourceConfigRepository.findEnabled();
    return enabledConfigs
      .map((config) => config.source)
      .filter((name) => !this.shouldIgnoreSource(name));
  }

  /**
   * 管理后台「手动触发」入口：等待整批抓取结束再返回，方便记录耗时与结果。
   *
   * 与 `triggerFetch` 的区别是后者为旧的 202 接口保留「立即返回 + 后台跑」
   * 的语义；任务中心需要真实完成时间与成功/失败摘要。
   */
  async runManualFetch(): Promise<{
    sources: string[];
    results: FetchResult[];
  }> {
    this.runtimeSettings.requireSnapshot();
    const sources = await this.resolveManualSources();
    const results =
      sources.length > 0
        ? await this.fetchHotDataTask.executeBatch(sources)
        : [];
    return { sources, results };
  }

  /** 热榜抓取结果摘要（执行记录用）。 */
  summarizeFetch(
    sources: string[],
    results: FetchResult[],
  ): Record<string, unknown> {
    const failed = results.filter((result) => !result.success);
    return {
      sourceCount: sources.length,
      succeeded: results.length - failed.length,
      failed: failed.length,
      failedSources: failed.slice(0, 10).map((result) => ({
        source: result.sourceName,
        error: result.error ?? 'Source refresh failed',
      })),
    };
  }

  // 手动触发数据抓取
  async triggerFetch(source?: string): Promise<FetchRun> {
    // HTTP 请求路径：快照未就绪应返回 503，且必须早于来源校验，
    // 否则会在未知配置下先给出误导性的 400/404。
    this.runtimeSettings.requireSnapshot();
    const sources = await this.resolveManualSources(source);

    this.pruneRuns(true);
    const run: FetchRun = {
      runId: randomUUID(),
      status: 'running',
      sourceCount: sources.length,
      startedAt: new Date().toISOString(),
    };
    this.runs.set(run.runId, run);
    void this.fetchHotDataTask.executeBatch(sources).then(
      (results) => {
        run.status = 'completed';
        run.completedAt = new Date().toISOString();
        run.results = results.map(({ items, ...summary }) => {
          void items;
          return {
            ...summary,
            error: summary.success ? undefined : 'Source refresh failed',
          };
        });
      },
      () => {
        run.status = 'failed';
        run.completedAt = new Date().toISOString();
        run.error = 'Batch fetch failed';
      },
    );
    return run;
  }

  getRun(runId: string): FetchRun {
    this.pruneRuns();
    const run = this.runs.get(runId);
    if (!run) throw new NotFoundException(`Fetch run '${runId}' not found`);
    return run;
  }

  private pruneRuns(ensureCapacity = false): void {
    const cutoff = Date.now() - 60 * 60_000;
    for (const [id, run] of this.runs) {
      if (run.status !== 'running' && Date.parse(run.startedAt) < cutoff) {
        this.runs.delete(id);
      }
    }
    while (ensureCapacity && this.runs.size >= 100) {
      const oldest = [...this.runs].find(
        ([, run]) => run.status !== 'running',
      )?.[0];
      if (!oldest) {
        throw new ServiceUnavailableException('Too many active fetch runs');
      }
      this.runs.delete(oldest);
    }
  }

  // 获取任务状态
  getStatus() {
    return {
      isRunning: this.isRunning,
      schedulerEnabled: this.schedulerEnabled,
      cronJobs: this.schedulerRegistry.getCronJobs().size,
      ignoreSources: this.ignoreSources,
      cronExpression: this.configService.get<string>(
        'SCHEDULER_CRON_EXPRESSION',
      ),
      cronJobExists: this.schedulerRegistry.doesExist('cron', this.cronJobName),
    };
  }

  // 启动定时任务
  start() {
    this.schedulerEnabled = true;
    this.setupDynamicCronJob();
    this.logger.log('Scheduler enabled');
  }

  // 停止定时任务
  stop() {
    this.schedulerEnabled = false;
    this.stopDynamicCronJob();
    this.logger.log('Scheduler disabled');
  }

  // 重新配置定时任务
  reconfigureCron() {
    this.setupDynamicCronJob();
    this.logger.log('Cron job reconfigured');
  }
}

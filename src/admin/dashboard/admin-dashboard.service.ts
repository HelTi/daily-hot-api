import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection, ConnectionStates } from 'mongoose';
import { CacheService } from '../../cache/cache.service';
import { DailyBriefConfigService } from '../../daily-brief/daily-brief.config';
import { formatBriefDate } from '../../daily-brief/utils/brief-date';
import { DailyBriefRepository } from '../../database/repositories/daily-brief.repository';
import {
  HotItemRepository,
  type RecentIngestionSummary,
} from '../../database/repositories/hot-item.repository';
import { NewsBriefRepository } from '../../database/repositories/news-brief.repository';
import { RuntimeSettingsRepository } from '../../database/repositories/runtime-settings.repository';
import { SourceConfigRepository } from '../../database/repositories/source-config.repository';
import type { TaskRunRecord } from '../../database/repositories/task-run.repository';
import {
  WorkflowQuotaUsageRepository,
  workflowQuotaUtcWindow,
} from '../../database/repositories/workflow-quota-usage.repository';
import { WorkflowRepository } from '../../database/repositories/workflow.repository';
import { HotListsService } from '../../host-lists/hot-lists.service';
import { listNewsCategoryProfiles } from '../../news-brief/categories/news-category.registry';
import type { NewsCategoryProfile } from '../../news-brief/interfaces/news-brief.interface';
import { NewsBriefConfigService } from '../../news-brief/news-brief.config';
import { RuntimeSettingsService } from '../../runtime-settings/runtime-settings.service';
import { SCHEDULED_TASKS } from '../../task-runs/task.registry';
import { TaskRunsService } from '../../task-runs/task-runs.service';
import { TaskSchedulesService } from '../../task-schedules/task-schedules.service';
import { WorkflowsConfigService } from '../../workflows/workflows.config';
import { XPostsConfigService } from '../../x-posts/x-posts.config';
import { XPostsService } from '../../x-posts/x-posts.service';
import type {
  AdminDashboardResponse,
  AdminTaskKey,
  AdminTaskSummary,
  AdminWorkflowSummary,
  DashboardActivityItem,
  DashboardAttentionItem,
  DashboardDailyBriefSnapshot,
  DashboardIngestionBucket,
  DashboardIngestionRange,
  DashboardIngestionResponse,
  DashboardIngestionStaleSource,
  DashboardIngestionTopSource,
  DashboardKpiSummary,
  DashboardNewsBriefCategorySnapshot,
  DashboardOverallStatus,
  DashboardQuotasSnapshot,
  DashboardSectionStatus,
  DashboardSystemHealth,
  DashboardTaskPulseItem,
  DashboardTaskPulseRun,
  DashboardWorkflowItemSnapshot,
  DashboardXPostsSummarySnapshot,
} from '../contracts';
import { AdminDeploymentSettingsService } from '../deployment-settings/admin-deployment-settings.service';
import { AdminTasksService } from '../tasks/admin-tasks.service';
import { AdminWorkflowsService } from '../workflows/admin-workflows.service';

const DASHBOARD_CACHE_MS = 15_000;
const INGESTION_CACHE_MS = 30_000;
const REDIS_PING_TIMEOUT_MS = 1_500;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const HEARTBEAT_RUN_LIMIT = 14;
const WORKFLOW_PREVIEW_LIMIT = 5;
const TOP_SOURCES_LIMIT = 8;
const STALE_SOURCES_LIMIT = 20;
const RECENT_ACTIVITY_LIMIT = 5;
const ATTENTION_Rank = { blocking: 0, warning: 1 } as const;

@Injectable()
export class AdminDashboardService {
  private readonly logger = new Logger(AdminDashboardService.name);
  private cache?: { value: AdminDashboardResponse; expiresAt: number };
  private inFlight?: Promise<AdminDashboardResponse>;
  private ingestionCache = new Map<
    DashboardIngestionRange,
    { value: DashboardIngestionResponse; expiresAt: number }
  >();
  private ingestionInFlight = new Map<
    DashboardIngestionRange,
    Promise<DashboardIngestionResponse>
  >();

  constructor(
    private readonly configService: ConfigService,
    private readonly cacheService: CacheService,
    private readonly runtimeSettings: RuntimeSettingsService,
    private readonly runtimeSettingsRepository: RuntimeSettingsRepository,
    private readonly hotListsService: HotListsService,
    private readonly hotItemRepository: HotItemRepository,
    private readonly sourceConfigRepository: SourceConfigRepository,
    private readonly dailyBriefRepository: DailyBriefRepository,
    private readonly newsBriefRepository: NewsBriefRepository,
    private readonly taskRunsService: TaskRunsService,
    private readonly taskSchedules: TaskSchedulesService,
    private readonly adminTasksService: AdminTasksService,
    private readonly adminDeploymentSettings: AdminDeploymentSettingsService,
    private readonly dailyBriefConfig: DailyBriefConfigService,
    private readonly newsBriefConfig: NewsBriefConfigService,
    private readonly xPostsConfig: XPostsConfigService,
    private readonly xPostsService: XPostsService,
    @InjectConnection() private readonly mongoConnection: Connection,
    @Optional() private readonly workflowsConfig?: WorkflowsConfigService,
    @Optional() private readonly adminWorkflows?: AdminWorkflowsService,
    @Optional() private readonly workflowRepository?: WorkflowRepository,
    @Optional()
    private readonly workflowQuotaUsageRepository?: WorkflowQuotaUsageRepository,
  ) {}

  async getDashboard(options?: {
    refresh?: boolean;
  }): Promise<AdminDashboardResponse> {
    const refresh = options?.refresh === true;
    if (!refresh && this.cache && this.cache.expiresAt > Date.now()) {
      return this.cache.value;
    }
    if (!refresh && this.inFlight) {
      return this.inFlight;
    }

    const pending = this.buildDashboard(refresh);
    this.inFlight = pending;
    try {
      const result = await pending;
      this.cache = {
        value: result,
        expiresAt: Date.now() + DASHBOARD_CACHE_MS,
      };
      return result;
    } finally {
      if (this.inFlight === pending) {
        this.inFlight = undefined;
      }
    }
  }

  async getIngestion(
    range: DashboardIngestionRange,
    options?: { refresh?: boolean },
  ): Promise<DashboardIngestionResponse> {
    const refresh = options?.refresh === true;
    if (!refresh) {
      const cached = this.ingestionCache.get(range);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.value;
      }
      const pending = this.ingestionInFlight.get(range);
      if (pending) return pending;
    }

    const pending = this.buildIngestion(range, refresh);
    this.ingestionInFlight.set(range, pending);
    try {
      const result = await pending;
      this.ingestionCache.set(range, {
        value: result,
        expiresAt: Date.now() + INGESTION_CACHE_MS,
      });
      return result;
    } finally {
      if (this.ingestionInFlight.get(range) === pending) {
        this.ingestionInFlight.delete(range);
      }
    }
  }

  private async buildIngestion(
    range: DashboardIngestionRange,
    bypassCache: boolean,
  ): Promise<DashboardIngestionResponse> {
    const now = new Date();
    const serverTimezone = this.taskSchedules.serverTimezone;
    try {
      const [telemetry, configs, recent24h] = await Promise.all([
        this.hotItemRepository.getIngestionTelemetry(range, now, {
          bypassCache,
        }),
        this.sourceConfigRepository.findAll(),
        range === '7d'
          ? this.hotItemRepository.getRecentIngestionSummary(now, {
              bypassCache,
            })
          : Promise.resolve(null),
      ]);

      const titleMap = new Map(
        this.hotListsService
          .getAllSourcesWithMetadata()
          .map((item) => [item.name, item.title]),
      );
      const configBySource = new Map(configs.map((cfg) => [cfg.source, cfg]));

      const buckets: DashboardIngestionBucket[] = telemetry.bucketCounts.map(
        (count, index) => {
          const startAtMs = telemetry.startMs + index * telemetry.bucketMs;
          const endAtMs = startAtMs + telemetry.bucketMs;
          return {
            startAt: new Date(startAtMs).toISOString(),
            endAt: new Date(endAtMs).toISOString(),
            label: formatBucketLabel(startAtMs, range, serverTimezone),
            count,
          };
        },
      );

      const topSources: DashboardIngestionTopSource[] = telemetry.sourceCounts
        .slice(0, TOP_SOURCES_LIMIT)
        .map((row) => {
          const cfg = configBySource.get(row.source);
          return {
            source: row.source,
            title: titleMap.get(row.source) ?? row.source,
            count: row.count,
            lastFetchAt: toIso(cfg?.lastFetchAt),
          };
        });

      const count24hBySource = new Map<string, number>();
      if (range === '24h') {
        for (const row of telemetry.sourceCounts) {
          count24hBySource.set(row.source, row.count);
        }
      }
      const active24hSet = recent24h
        ? new Set(recent24h.activeSources24h)
        : new Set(count24hBySource.keys());

      const registered = this.hotListsService.getAllSources();
      const sourceNames =
        registered.length > 0 ? registered : configs.map((cfg) => cfg.source);
      const nowMs = now.getTime();
      const staleSources: DashboardIngestionStaleSource[] = [];

      for (const name of sourceNames) {
        const cfg = configBySource.get(name);
        if (cfg && cfg.enabled === false) continue;

        const intervalMinutes =
          cfg && Number.isFinite(cfg.interval) && cfg.interval > 0
            ? cfg.interval
            : 30;
        const staleThresholdMs = Math.max(2 * intervalMinutes, 120) * 60_000;
        const lastFetchMs = cfg?.lastFetchAt
          ? new Date(cfg.lastFetchAt).getTime()
          : Number.NaN;
        const overdue =
          !Number.isFinite(lastFetchMs) ||
          nowMs - lastFetchMs > staleThresholdMs;
        const count24h =
          count24hBySource.get(name) ?? (active24hSet.has(name) ? 1 : 0);
        const empty24h = !active24hSet.has(name);

        if (overdue || empty24h) {
          staleSources.push({
            source: name,
            title: titleMap.get(name) ?? name,
            intervalMinutes,
            lastFetchAt: toIso(cfg?.lastFetchAt),
            count24h:
              range === '24h' ? (count24hBySource.get(name) ?? 0) : count24h,
            reason: overdue ? 'overdue' : 'empty_24h',
          });
        }
      }

      staleSources.sort((a, b) => {
        if (a.reason !== b.reason) {
          return a.reason === 'overdue' ? -1 : 1;
        }
        const aTime = a.lastFetchAt ? Date.parse(a.lastFetchAt) : 0;
        const bTime = b.lastFetchAt ? Date.parse(b.lastFetchAt) : 0;
        return aTime - bTime;
      });

      return {
        range,
        generatedAt: now.toISOString(),
        status: 'ok',
        buckets,
        topSources,
        staleSources: staleSources.slice(0, STALE_SOURCES_LIMIT),
      };
    } catch (error) {
      const msg = errorMessage(error);
      this.logger.warn(`Dashboard 采集遥测降级（${range}）：${msg}`);
      return {
        range,
        generatedAt: now.toISOString(),
        status: 'degraded',
        error: msg,
        buckets: [],
        topSources: [],
        staleSources: [],
      };
    }
  }

  private async buildDashboard(
    bypassSubCaches: boolean,
  ): Promise<AdminDashboardResponse> {
    const now = new Date();
    const serverTimezone = this.taskSchedules.serverTimezone;

    const [
      tasksResult,
      ingestionSummaryResult,
      ingestionTelemetryResult,
      contentResult,
      systemResult,
      workflowQuotasResult,
      recentActivityResult,
    ] = await Promise.allSettled([
      this.loadTasksDomain(now),
      this.loadHotAndSourcesDomain(now, bypassSubCaches),
      this.getIngestion('24h', { refresh: bypassSubCaches }),
      this.loadContentDomain(now),
      this.loadSystemDomain(),
      this.loadWorkflowQuotasDomain(now),
      this.loadRecentActivityDomain(),
    ]);

    const tasksSection =
      tasksResult.status === 'fulfilled'
        ? tasksResult.value
        : {
            status: 'degraded' as DashboardSectionStatus,
            error: errorMessage(tasksResult.reason),
            summaries: [] as AdminTaskSummary[],
            items: [] as DashboardTaskPulseItem[],
            reliability24h: {
              successCount: 0,
              totalCount: 0,
              successRate: null,
              runningCount: 0,
              lastFailureAt: null,
            },
          };

    const ingestionSummary =
      ingestionSummaryResult.status === 'fulfilled'
        ? ingestionSummaryResult.value
        : {
            summary: {
              count24h: 0,
              previousCount24h: 0,
              activeSources24h: [],
              sparkline7d: Array<number>(7).fill(0),
              totalCount: 0,
            } satisfies RecentIngestionSummary,
            enabledCount: 0,
            disabledCount: 0,
            active24h: 0,
            staleCount: 0,
          };

    const ingestion: DashboardIngestionResponse =
      ingestionTelemetryResult.status === 'fulfilled'
        ? ingestionTelemetryResult.value
        : {
            range: '24h',
            generatedAt: now.toISOString(),
            status: 'degraded',
            error: errorMessage(ingestionTelemetryResult.reason),
            buckets: [],
            topSources: [],
            staleSources: [],
          };

    const content =
      contentResult.status === 'fulfilled'
        ? contentResult.value
        : {
            status: 'degraded' as DashboardSectionStatus,
            error: errorMessage(contentResult.reason),
            dailyBrief: {
              date: formatBriefDate(now, this.dailyBriefConfig.timezone),
              status: 'missing' as const,
              topicCount: 0,
              summaryPreview: null,
              model: null,
              updatedAt: null,
              error: null,
            },
            newsBrief: {
              date: formatBriefDate(now, this.newsBriefConfig.timezone),
              categories: [] as DashboardNewsBriefCategorySnapshot[],
            },
          };

    const system: DashboardSystemHealth =
      systemResult.status === 'fulfilled'
        ? systemResult.value
        : this.fallbackSystemHealth(serverTimezone);

    const workflowQuotas =
      workflowQuotasResult.status === 'fulfilled'
        ? workflowQuotasResult.value
        : undefined;

    const recentActivity: DashboardActivityItem[] =
      recentActivityResult.status === 'fulfilled'
        ? recentActivityResult.value
        : [];

    if (tasksResult.status === 'rejected') {
      this.logger.warn(
        `Dashboard 任务域降级：${errorMessage(tasksResult.reason)}`,
      );
    }
    if (ingestionSummaryResult.status === 'rejected') {
      this.logger.warn(
        `Dashboard 热榜域降级：${errorMessage(ingestionSummaryResult.reason)}`,
      );
    }
    if (contentResult.status === 'rejected') {
      this.logger.warn(
        `Dashboard 内容域降级：${errorMessage(contentResult.reason)}`,
      );
    }
    if (systemResult.status === 'rejected') {
      this.logger.warn(
        `Dashboard 系统域降级：${errorMessage(systemResult.reason)}`,
      );
    }
    if (workflowQuotasResult.status === 'rejected') {
      this.logger.warn(
        `Dashboard 工作流额度域降级：${errorMessage(workflowQuotasResult.reason)}`,
      );
    }
    if (recentActivityResult.status === 'rejected') {
      this.logger.warn(
        `Dashboard 近期动态域降级：${errorMessage(recentActivityResult.reason)}`,
      );
    }

    const hotTask = tasksSection.summaries.find(
      (task) => task.key === 'hot-data-fetch',
    );
    const hotLastRun = hotTask?.lastRun ?? null;

    const kpi: DashboardKpiSummary = {
      hotItems24h: {
        count: ingestionSummary.summary.count24h,
        previousCount: ingestionSummary.summary.previousCount24h,
        deltaPercent: computeDeltaPercent(
          ingestionSummary.summary.count24h,
          ingestionSummary.summary.previousCount24h,
        ),
        totalCount: ingestionSummary.summary.totalCount,
        sparkline7d: ingestionSummary.summary.sparkline7d,
      },
      sourcesHealth: {
        active24h: ingestionSummary.active24h,
        enabledCount: ingestionSummary.enabledCount,
        disabledCount: ingestionSummary.disabledCount,
        staleCount: ingestionSummary.staleCount,
        lastFetchAt: hotLastRun?.finishedAt ?? hotLastRun?.startedAt ?? null,
        lastFetchDurationMs: hotLastRun?.durationMs ?? null,
      },
      contentToday: computeContentTodayKpi(
        now,
        tasksSection.summaries,
        content,
      ),
      taskReliability24h: tasksSection.reliability24h,
    };

    const attention = buildAttentionItems({
      now,
      tasks: tasksSection.summaries,
      content,
      system,
      sourcesHealth: kpi.sourcesHealth,
    });

    const overallStatus = resolveOverallStatus(attention);
    const headline = buildHeadline(
      overallStatus,
      attention,
      tasksSection.summaries,
    );

    const quotas: DashboardQuotasSnapshot = {
      ...(content.xPosts ? { xPosts: content.xPosts } : {}),
      ...(workflowQuotas ? { workflows: workflowQuotas } : {}),
    };

    return {
      generatedAt: now.toISOString(),
      serverTimezone,
      overallStatus,
      headline,
      attention,
      kpi,
      content: {
        status: content.status,
        ...(content.error ? { error: content.error } : {}),
        dailyBrief: content.dailyBrief,
        newsBrief: content.newsBrief,
        ...(content.workflows ? { workflows: content.workflows } : {}),
        ...(content.xPosts ? { xPosts: content.xPosts } : {}),
      },
      tasks: {
        status: tasksSection.status,
        ...(tasksSection.error ? { error: tasksSection.error } : {}),
        items: tasksSection.items,
      },
      ingestion,
      system,
      quotas,
      recentActivity,
    };
  }

  private async loadTasksDomain(now: Date): Promise<{
    status: DashboardSectionStatus;
    error?: string;
    summaries: AdminTaskSummary[];
    items: DashboardTaskPulseItem[];
    reliability24h: DashboardKpiSummary['taskReliability24h'];
  }> {
    const overview = await this.adminTasksService.getTasks();
    const visibleKeys = overview.tasks.map((task) => task.key);
    const since24h = new Date(now.getTime() - DAY_MS);

    const [recentMap, windowSummary] = await Promise.all([
      this.taskRunsService.findRecentByTaskKeys(
        visibleKeys,
        HEARTBEAT_RUN_LIMIT,
      ),
      this.taskRunsService.summarizeWindow(since24h, visibleKeys),
    ]);

    const items: DashboardTaskPulseItem[] = overview.tasks.map((task) => {
      const runs = recentMap.get(task.key) ?? [];
      return {
        key: task.key,
        label: task.label,
        enabled: task.enabled,
        scheduleEnabled: task.scheduleEnabled,
        running: task.running,
        cronExpression: task.cronExpression,
        schedulePlan: task.schedulePlan,
        nextRunAt: task.nextRunAt,
        recentRuns: runs.map((run) => toPulseRun(task.key, run)),
      };
    });

    const finishedTotal =
      windowSummary.successCount + windowSummary.failedCount;
    const successRate =
      finishedTotal > 0
        ? Math.round((windowSummary.successCount / finishedTotal) * 1000) / 10
        : null;

    return {
      status: 'ok',
      summaries: overview.tasks,
      items,
      reliability24h: {
        successCount: windowSummary.successCount,
        totalCount: finishedTotal,
        successRate,
        runningCount: windowSummary.runningCount,
        lastFailureAt: windowSummary.lastFailureAt
          ? windowSummary.lastFailureAt.toISOString()
          : null,
      },
    };
  }

  private async loadHotAndSourcesDomain(
    now: Date,
    bypassCache: boolean,
  ): Promise<{
    summary: RecentIngestionSummary;
    enabledCount: number;
    disabledCount: number;
    active24h: number;
    staleCount: number;
  }> {
    const [summary, configs] = await Promise.all([
      this.hotItemRepository.getRecentIngestionSummary(now, { bypassCache }),
      this.sourceConfigRepository.findAll(),
    ]);

    const registeredSources = this.hotListsService.getAllSources();
    const configBySource = new Map(configs.map((cfg) => [cfg.source, cfg]));
    const activeSet = new Set(summary.activeSources24h);
    const nowMs = now.getTime();

    const sourceNames =
      registeredSources.length > 0
        ? registeredSources
        : configs.map((cfg) => cfg.source);

    let enabledCount = 0;
    let disabledCount = 0;
    let active24h = 0;
    let staleCount = 0;

    for (const name of sourceNames) {
      const cfg = configBySource.get(name);
      const enabled = cfg ? cfg.enabled !== false : true;
      if (!enabled) {
        disabledCount += 1;
        continue;
      }
      enabledCount += 1;
      if (activeSet.has(name)) {
        active24h += 1;
      }
      const intervalMinutes =
        cfg && Number.isFinite(cfg.interval) && cfg.interval > 0
          ? cfg.interval
          : 30;
      const staleThresholdMs = Math.max(2 * intervalMinutes, 120) * 60_000;
      const lastFetchMs = cfg?.lastFetchAt
        ? new Date(cfg.lastFetchAt).getTime()
        : Number.NaN;
      if (
        !Number.isFinite(lastFetchMs) ||
        nowMs - lastFetchMs > staleThresholdMs
      ) {
        staleCount += 1;
      }
    }

    return {
      summary,
      enabledCount,
      disabledCount,
      active24h,
      staleCount,
    };
  }

  private async loadContentDomain(now: Date): Promise<{
    status: DashboardSectionStatus;
    error?: string;
    dailyBrief: DashboardDailyBriefSnapshot;
    newsBrief: {
      date: string;
      categories: DashboardNewsBriefCategorySnapshot[];
    };
    workflows?: AdminDashboardResponse['content']['workflows'];
    xPosts?: DashboardXPostsSummarySnapshot;
  }> {
    const dailyBriefDate = formatBriefDate(now, this.dailyBriefConfig.timezone);
    const newsBriefDate = formatBriefDate(now, this.newsBriefConfig.timezone);
    const newsCategories = this.safeNewsCategories();

    const workflowsEnabled =
      this.workflowsConfig?.manageEnabled === true &&
      this.adminWorkflows !== undefined;
    const xPostsEnabled = this.xPostsConfig.enabled === true;

    const [dailyDoc, newsDocs, workflowsRes, xPostsRes] = await Promise.all([
      this.dailyBriefRepository.findByDate(dailyBriefDate, 'daily'),
      Promise.all(
        newsCategories.map((cat) =>
          this.newsBriefRepository.findByDate(newsBriefDate, 'daily', cat.code),
        ),
      ),
      workflowsEnabled
        ? this.adminWorkflows.listWorkflows({ includeArchived: false })
        : Promise.resolve(undefined),
      xPostsEnabled
        ? this.xPostsService.getDashboardSummary()
        : Promise.resolve(undefined),
    ]);

    const dailyBrief = toDailyBriefSnapshot(dailyBriefDate, dailyDoc);
    const categories = newsCategories.map((profile, idx) =>
      toNewsBriefCategorySnapshot(profile, newsDocs[idx] ?? null),
    );

    const workflows = workflowsRes
      ? buildWorkflowsSection(workflowsRes.items)
      : undefined;

    return {
      status: 'ok',
      dailyBrief,
      newsBrief: {
        date: newsBriefDate,
        categories,
      },
      ...(workflows ? { workflows } : {}),
      ...(xPostsRes ? { xPosts: xPostsRes } : {}),
    };
  }

  private async loadSystemDomain(): Promise<DashboardSystemHealth> {
    const [redisConnected, deploymentResult] = await Promise.all([
      pingRedisBounded(this.cacheService, REDIS_PING_TIMEOUT_MS),
      this.adminDeploymentSettings.get().catch(() => null),
    ]);

    const runtimeStatus = this.runtimeSettings.getStatus();
    const overrideCount = Object.keys(
      this.runtimeSettings.getCurrentOverrides(),
    ).length;
    const ready = this.runtimeSettings.isReady();
    const baseline = this.runtimeSettings.getBaseline();

    const defaultCacheTtlSeconds = ready
      ? this.runtimeSettings.get('CACHE_TTL')
      : baseline.CACHE_TTL;
    const aiModel = ready
      ? this.runtimeSettings.get('AI_MODEL')
      : baseline.AI_MODEL;
    const openaiApiKey =
      (ready
        ? this.runtimeSettings.get('OPENAI_API_KEY')
        : baseline.OPENAI_API_KEY) ??
      this.configService.get<string>('OPENAI_API_KEY');

    const mongoTarget =
      deploymentResult?.fields.find((field) => field.key === 'MONGODB_URI')
        ?.currentPreview || '—';

    const mem = process.memoryUsage();

    return {
      uptimeSeconds: Math.floor(process.uptime()),
      nodeVersion: process.version,
      serverTimezone: this.taskSchedules.serverTimezone,
      memory: {
        heapUsedBytes: mem.heapUsed,
        heapTotalBytes: mem.heapTotal,
      },
      mongodb: {
        connected:
          this.mongoConnection.readyState === ConnectionStates.connected,
        targetPreview: mongoTarget,
      },
      redis: {
        connected: redisConnected,
        mode: redisConnected ? 'redis' : 'memory-fallback',
        defaultCacheTtlSeconds: Number.isFinite(defaultCacheTtlSeconds)
          ? defaultCacheTtlSeconds
          : null,
      },
      runtimeSettings: {
        state: runtimeStatus.state,
        revision: runtimeStatus.revision,
        overrideCount,
        lastSuccessAt: runtimeStatus.lastSuccessAt,
        requiresRestart: deploymentResult?.requiresRestart ?? false,
      },
      providers: {
        aiModel: aiModel || '未配置',
        openaiConfigured: Boolean(openaiApiKey?.trim()),
        tavilyConfigured: this.dailyBriefConfig.tavilyConfigured,
        deepseekSearchConfigured:
          this.dailyBriefConfig.deepseekSearchConfigured,
        socialDataConfigured: Boolean(this.xPostsConfig.apiKey?.trim()),
      },
    };
  }

  private fallbackSystemHealth(serverTimezone: string): DashboardSystemHealth {
    const runtimeStatus = this.runtimeSettings.getStatus();
    const baseline = this.runtimeSettings.getBaseline();
    const mem = process.memoryUsage();
    const fallbackOpenAiKey =
      this.runtimeSettings.getCurrentOverrides().OPENAI_API_KEY ??
      baseline.OPENAI_API_KEY ??
      this.configService.get<string>('OPENAI_API_KEY');
    return {
      uptimeSeconds: Math.floor(process.uptime()),
      nodeVersion: process.version,
      serverTimezone,
      memory: {
        heapUsedBytes: mem.heapUsed,
        heapTotalBytes: mem.heapTotal,
      },
      mongodb: {
        connected:
          this.mongoConnection.readyState === ConnectionStates.connected,
        targetPreview: '—',
      },
      redis: {
        connected: false,
        mode: 'memory-fallback',
        defaultCacheTtlSeconds: baseline.CACHE_TTL,
      },
      runtimeSettings: {
        state: runtimeStatus.state,
        revision: runtimeStatus.revision,
        overrideCount: Object.keys(this.runtimeSettings.getCurrentOverrides())
          .length,
        lastSuccessAt: runtimeStatus.lastSuccessAt,
        requiresRestart: false,
      },
      providers: {
        aiModel: baseline.AI_MODEL || '未配置',
        openaiConfigured: Boolean(fallbackOpenAiKey?.trim()),
        tavilyConfigured: this.dailyBriefConfig.tavilyConfigured,
        deepseekSearchConfigured:
          this.dailyBriefConfig.deepseekSearchConfigured,
        socialDataConfigured: Boolean(this.xPostsConfig.apiKey?.trim()),
      },
    };
  }

  private async loadWorkflowQuotasDomain(
    now: Date,
  ): Promise<DashboardQuotasSnapshot['workflows'] | undefined> {
    if (
      this.workflowsConfig?.manageEnabled !== true ||
      !this.workflowRepository ||
      !this.workflowQuotaUsageRepository
    ) {
      return undefined;
    }

    const workflows = await this.workflowRepository.listAdmin({
      includeArchived: false,
    });
    const { dateUtc, resetsAt } = workflowQuotaUtcWindow(now);
    const usages =
      await this.workflowQuotaUsageRepository.findByWorkflowIdsAndDate(
        workflows.map((wf) => wf._id),
        now,
      );
    const usageByWorkflowId = new Map(usages.map((u) => [u.workflowId, u]));

    let searchUsed = 0;
    let searchLimit = 0;
    let articleReadUsed = 0;
    let articleReadLimit = 0;
    let modelUsed = 0;
    let modelLimit = 0;

    const tightCandidates: Array<{
      id: string;
      name: string;
      highestKind: 'search' | 'articleRead' | 'model';
      used: number;
      limit: number;
      ratio: number;
    }> = [];

    for (const wf of workflows) {
      const limits = wf.dailyLimits ?? {
        searchCalls: 20,
        articleReads: 40,
        modelCalls: 10,
      };
      const usage = usageByWorkflowId.get(wf._id);
      const sUsed = usage?.searchUsed ?? 0;
      const aUsed = usage?.articleReadUsed ?? 0;
      const mUsed = usage?.modelUsed ?? 0;

      searchUsed += sUsed;
      searchLimit += limits.searchCalls;
      articleReadUsed += aUsed;
      articleReadLimit += limits.articleReads;
      modelUsed += mUsed;
      modelLimit += limits.modelCalls;

      const checks: Array<{
        kind: 'search' | 'articleRead' | 'model';
        used: number;
        limit: number;
      }> = [
        { kind: 'search', used: sUsed, limit: limits.searchCalls },
        { kind: 'articleRead', used: aUsed, limit: limits.articleReads },
        { kind: 'model', used: mUsed, limit: limits.modelCalls },
      ];

      let best: {
        kind: 'search' | 'articleRead' | 'model';
        used: number;
        limit: number;
        ratio: number;
      } | null = null;
      for (const c of checks) {
        if (c.limit <= 0) continue;
        const ratio = c.used / c.limit;
        if (!best || ratio > best.ratio) {
          best = { ...c, ratio };
        }
      }
      if (best && best.ratio >= 0.7) {
        tightCandidates.push({
          id: wf._id,
          name: wf.name,
          highestKind: best.kind,
          used: best.used,
          limit: best.limit,
          ratio: best.ratio,
        });
      }
    }

    tightCandidates.sort((a, b) => b.ratio - a.ratio);

    return {
      dateUtc,
      resetsAt: resetsAt.toISOString(),
      totals: {
        searchUsed,
        searchLimit,
        articleReadUsed,
        articleReadLimit,
        modelUsed,
        modelLimit,
      },
      tightWorkflows: tightCandidates
        .slice(0, 2)
        .map(({ id, name, highestKind, used, limit }) => ({
          id,
          name,
          highestKind,
          used,
          limit,
        })),
    };
  }

  private async loadRecentActivityDomain(): Promise<DashboardActivityItem[]> {
    const [historyChanges, manualRuns] = await Promise.all([
      this.runtimeSettingsRepository.findHistory(RECENT_ACTIVITY_LIMIT),
      this.taskRunsService.listRuns({
        page: 1,
        limit: RECENT_ACTIVITY_LIMIT,
        trigger: 'manual',
      }),
    ]);

    const items: DashboardActivityItem[] = [];

    for (const change of historyChanges) {
      const at = toIso(change.at);
      if (!at) continue;
      const setKeys = change.setKeys ?? [];
      const resetKeys = change.resetKeys ?? [];
      const actions: string[] = [];
      if (setKeys.length > 0) actions.push(`修改 ${setKeys.join('、')}`);
      if (resetKeys.length > 0) actions.push(`恢复 ${resetKeys.join('、')}`);

      items.push({
        id: `setting:${change.revision}:${at}`,
        kind: 'setting_change',
        at,
        actor: change.actor || 'admin',
        title: `运行时配置 v${change.revision}`,
        detail: actions.join('；') || '更新配置覆盖',
        route: '/history',
      });
    }

    for (const run of manualRuns.items) {
      const at = run.startedAt.toISOString();
      const summaryPreview = formatTaskRunSummaryPreview(
        run.taskKey as AdminTaskKey,
        run.summary,
      );
      const taskRoute = run.taskKey.startsWith('workflow/')
        ? `/workflows/${encodeURIComponent(run.taskKey.slice('workflow/'.length))}`
        : `/tasks?taskKey=${encodeURIComponent(run.taskKey)}`;
      const label =
        run.taskKey.startsWith('workflow/') &&
        typeof run.summary?.workflowName === 'string' &&
        run.summary.workflowName.trim() !== ''
          ? run.summary.workflowName
          : resolveTaskLabel(run.taskKey);

      items.push({
        id: `manual:${run.id}`,
        kind: 'manual_task_run',
        at,
        actor: run.actor || 'admin',
        title: `手动触发 ${label}`,
        detail: run.error
          ? truncateText(run.error, 80)
          : (summaryPreview ??
            (run.status === 'running' ? '正在执行…' : '执行完成')),
        status: run.status,
        route: taskRoute,
      });
    }

    items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    return items.slice(0, RECENT_ACTIVITY_LIMIT);
  }

  private safeNewsCategories(): NewsCategoryProfile[] {
    try {
      return this.newsBriefConfig.categories;
    } catch {
      return listNewsCategoryProfiles();
    }
  }
}

async function pingRedisBounded(
  cacheService: CacheService,
  timeoutMs: number,
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeoutPromise = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
      timer.unref?.();
    });
    return await Promise.race([
      cacheService.ping().catch(() => false),
      timeoutPromise,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function computeDeltaPercent(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function toDailyBriefSnapshot(
  date: string,
  doc: Awaited<ReturnType<DailyBriefRepository['findByDate']>>,
): DashboardDailyBriefSnapshot {
  if (!doc) {
    return {
      date,
      status: 'missing',
      topicCount: 0,
      summaryPreview: null,
      model: null,
      updatedAt: null,
      error: null,
    };
  }
  const analysis =
    doc.analysis && typeof doc.analysis === 'object' ? doc.analysis : undefined;
  const rawSummary =
    analysis && typeof analysis.summary === 'string'
      ? analysis.summary.trim()
      : '';
  const topics =
    analysis && Array.isArray(analysis.topics) ? analysis.topics : [];

  return {
    date,
    status: doc.status,
    topicCount: topics.length,
    summaryPreview: rawSummary ? truncateText(rawSummary, 120) : null,
    model: doc.model ?? null,
    updatedAt: toIso(doc.updatedAt),
    error: doc.error ?? null,
  };
}

function toNewsBriefCategorySnapshot(
  profile: NewsCategoryProfile,
  doc: Awaited<ReturnType<NewsBriefRepository['findByDate']>>,
): DashboardNewsBriefCategorySnapshot {
  if (!doc) {
    return {
      category: profile.code,
      label: profile.name,
      status: 'missing',
      itemCount: 0,
      title: null,
      updatedAt: null,
      error: null,
    };
  }
  return {
    category: profile.code,
    label: profile.name,
    status: doc.status,
    itemCount: Array.isArray(doc.items) ? doc.items.length : 0,
    title: doc.title?.trim() || null,
    updatedAt: toIso(doc.updatedAt),
    error: doc.error ?? null,
  };
}

function buildWorkflowsSection(
  summaries: AdminWorkflowSummary[],
): NonNullable<AdminDashboardResponse['content']['workflows']> {
  const rank: Record<AdminWorkflowSummary['attentionLevel'], number> = {
    blocking: 0,
    notice: 1,
    none: 2,
  };
  const sorted = [...summaries].sort((a, b) => {
    const levelDiff = rank[a.attentionLevel] - rank[b.attentionLevel];
    if (levelDiff !== 0) return levelDiff;
    const timeA = Date.parse(a.latestRunAt ?? a.updatedAt ?? '') || 0;
    const timeB = Date.parse(b.latestRunAt ?? b.updatedAt ?? '') || 0;
    return timeB - timeA;
  });

  const items: DashboardWorkflowItemSnapshot[] = sorted
    .slice(0, WORKFLOW_PREVIEW_LIMIT)
    .map((wf) => ({
      id: wf.id,
      slug: wf.slug,
      name: wf.name,
      activeMajor: wf.activeMajor,
      deliveryMode: wf.deliveryMode,
      attentionLevel: wf.attentionLevel,
      attentionReason: wf.attentionReason,
      latestRunState: wf.latestRunState,
      latestIssueAsOf: wf.latestIssueAsOf,
      latestRunAt: wf.latestRunAt,
      timezone: wf.timezone,
      visible: wf.visible,
      scheduleEnabled: wf.scheduleEnabled,
    }));

  return {
    totalCount: summaries.length,
    publishedCount: summaries.filter(
      (wf) => wf.visible && wf.activeReleaseId !== null,
    ).length,
    blockingCount: summaries.filter((wf) => wf.attentionLevel === 'blocking')
      .length,
    items,
  };
}

function computeContentTodayKpi(
  now: Date,
  tasks: AdminTaskSummary[],
  content: {
    dailyBrief: DashboardDailyBriefSnapshot;
    newsBrief: { categories: DashboardNewsBriefCategorySnapshot[] };
    workflows?: AdminDashboardResponse['content']['workflows'];
  },
): DashboardKpiSummary['contentToday'] {
  const taskByKey = new Map(tasks.map((task) => [task.key, task]));
  let delivered = 0;
  let expected = 0;
  const parts: string[] = [];

  const dailyTaskEnabled = taskByKey.get('daily-brief')?.enabled === true;
  if (dailyTaskEnabled || content.dailyBrief.status !== 'missing') {
    expected += 1;
    const ok = content.dailyBrief.status === 'success';
    if (ok) delivered += 1;
    parts.push(`财经 ${ok ? '1/1' : '0/1'}`);
  } else {
    parts.push('财经未调度');
  }

  const newsTaskEnabled = taskByKey.get('news-brief')?.enabled === true;
  const cats = content.newsBrief.categories;
  const anyNewsDoc = cats.some((c) => c.status !== 'missing');
  if (cats.length > 0 && (newsTaskEnabled || anyNewsDoc)) {
    const newsOk = cats.filter((c) => c.status === 'success').length;
    expected += cats.length;
    delivered += newsOk;
    parts.push(`新闻 ${newsOk}/${cats.length}`);
  } else if (cats.length > 0) {
    parts.push('新闻未调度');
  }

  if (content.workflows) {
    const scheduled = content.workflows.items.filter(
      (wf) => wf.visible && wf.scheduleEnabled,
    );
    if (scheduled.length > 0) {
      let wfDelivered = 0;
      for (const wf of scheduled) {
        const refIso = wf.latestIssueAsOf ?? wf.latestRunAt;
        const sameDay =
          refIso !== null &&
          formatBriefDate(now, wf.timezone) ===
            formatBriefDate(new Date(refIso), wf.timezone);
        if (
          sameDay &&
          (wf.latestRunState === 'published' ||
            wf.latestRunState === 'empty' ||
            wf.latestRunState === 'no_change')
        ) {
          wfDelivered += 1;
        }
      }
      expected += scheduled.length;
      delivered += wfDelivered;
      parts.push(`工作流 ${wfDelivered}/${scheduled.length}`);
    }
  }

  return {
    delivered,
    expected,
    breakdown: parts.join(' · ') || '暂无已启用产线',
  };
}

function buildAttentionItems(input: {
  now: Date;
  tasks: AdminTaskSummary[];
  content: {
    workflows?: AdminDashboardResponse['content']['workflows'];
    xPosts?: DashboardXPostsSummarySnapshot;
  };
  system: DashboardSystemHealth;
  sourcesHealth: DashboardKpiSummary['sourcesHealth'];
}): DashboardAttentionItem[] {
  const items: DashboardAttentionItem[] = [];

  for (const task of input.tasks) {
    if (task.enabled && task.lastRun?.status === 'failed') {
      items.push({
        id: `task-failed:${task.key}`,
        level: 'blocking',
        category: 'task',
        title: `${task.label}最近一次执行失败`,
        detail: task.lastRun.error
          ? truncateText(task.lastRun.error, 110)
          : '请前往定时任务查看执行日志与错误详情',
        occurredAt: task.lastRun.finishedAt ?? task.lastRun.startedAt,
        actionLabel: '查看记录',
        actionRoute: `/tasks?taskKey=${task.key}`,
      });
    }
  }

  if (input.content.workflows && input.content.workflows.blockingCount > 0) {
    const blockingNames = input.content.workflows.items
      .filter((item) => item.attentionLevel === 'blocking')
      .slice(0, 2)
      .map((item) => item.name)
      .join('、');
    items.push({
      id: 'workflows-blocking',
      level: 'blocking',
      category: 'workflow',
      title: `${input.content.workflows.blockingCount} 个简报工作流栏目处于阻塞状态`,
      detail: blockingNames
        ? `涉及栏目：${blockingNames}`
        : '请前往简报工作流查看阻塞原因',
      actionLabel: '前往处理',
      actionRoute: '/workflows',
    });
  }

  const xPosts = input.content.xPosts;
  if (
    xPosts?.blockedUntil &&
    Date.parse(xPosts.blockedUntil) > input.now.getTime()
  ) {
    items.push({
      id: 'x-posts-blocked',
      level: 'blocking',
      category: 'x-posts',
      title: 'X 帖子抓取已触发供应商限流或阻断',
      detail: xPosts.blockCode
        ? `错误码 ${xPosts.blockCode}，预计 ${xPosts.blockedUntil} 后恢复`
        : `预计 ${xPosts.blockedUntil} 后恢复`,
      occurredAt: xPosts.blockedUntil,
      actionLabel: '查看配置',
      actionRoute: '/x-posts/config',
    });
  }

  if (input.system.runtimeSettings.requiresRestart) {
    items.push({
      id: 'deployment-restart',
      level: 'warning',
      category: 'deployment',
      title: '部署配置已保存新覆盖，重启进程后生效',
      detail: 'MongoDB 或 Redis 启动层参数已修改，当前进程仍使用旧连接配置',
      actionLabel: '查看部署配置',
      actionRoute: '/deployment',
    });
  }

  if (!input.system.redis.connected) {
    items.push({
      id: 'redis-fallback',
      level: 'warning',
      category: 'infra',
      title: 'Redis 暂不可达，已自动降级为内存缓存',
      detail: '热榜接口仍可响应，但多实例间不共享缓存，请检查 Redis 连接状态',
      actionLabel: '检查连接',
      actionRoute: '/deployment',
    });
  }

  if (input.system.runtimeSettings.state !== 'ready') {
    items.push({
      id: 'runtime-not-ready',
      level: 'warning',
      category: 'infra',
      title: `运行时配置状态异常（${input.system.runtimeSettings.state}）`,
      detail: '业务请求可能无法读取最新覆盖配置，请检查 MongoDB 主库连接',
      actionLabel: '查看配置',
      actionRoute: '/settings',
    });
  }

  if (xPosts && xPosts.reviewRequiredAccounts > 0) {
    items.push({
      id: 'x-posts-review',
      level: 'warning',
      category: 'x-posts',
      title: `${xPosts.reviewRequiredAccounts} 个 X 监控账号需要人工复核`,
      detail: '账号可能已改名、私密或无法访问，已暂停自动同步',
      actionLabel: '处理账号',
      actionRoute: '/x-posts/config',
    });
  }

  if (
    xPosts &&
    xPosts.requestLimit > 0 &&
    xPosts.requests / xPosts.requestLimit >= 0.9
  ) {
    items.push({
      id: 'x-posts-quota-high',
      level: 'warning',
      category: 'x-posts',
      title: `X 帖子日请求额度即将耗尽（${xPosts.requests} / ${xPosts.requestLimit}）`,
      detail: '达到上限后本周期将暂停新增抓取，等待上海时间次日重置',
      actionLabel: '查看额度',
      actionRoute: '/x-posts/config',
    });
  }

  const noticeWorkflows =
    input.content.workflows?.items.filter(
      (item) => item.attentionLevel === 'notice',
    ) ?? [];
  if (noticeWorkflows.length > 0) {
    items.push({
      id: 'workflows-notice',
      level: 'warning',
      category: 'workflow',
      title: `${noticeWorkflows.length} 个简报工作流存在待留意提示`,
      detail:
        noticeWorkflows[0]?.attentionReason ??
        `涉及栏目：${noticeWorkflows[0]?.name ?? ''}`,
      actionLabel: '查看工作流',
      actionRoute: '/workflows',
    });
  }

  const { enabledCount, staleCount } = input.sourcesHealth;
  if (
    enabledCount > 0 &&
    staleCount >= Math.max(3, Math.ceil(enabledCount * 0.25))
  ) {
    items.push({
      id: 'sources-stale',
      level: 'warning',
      category: 'sources',
      title: `${staleCount} 个已启用热榜源超过 2 倍周期未刷新`,
      detail: '请检查「热榜抓取」调度开关或上游数据源连通性',
      actionLabel: '查看任务',
      actionRoute: '/tasks?taskKey=hot-data-fetch',
    });
  }

  return items.sort(
    (a, b) => ATTENTION_Rank[a.level] - ATTENTION_Rank[b.level],
  );
}

function resolveOverallStatus(
  attention: DashboardAttentionItem[],
): DashboardOverallStatus {
  if (attention.some((item) => item.level === 'blocking')) return 'blocking';
  if (attention.length > 0) return 'warning';
  return 'healthy';
}

function buildHeadline(
  overallStatus: DashboardOverallStatus,
  attention: DashboardAttentionItem[],
  tasks: AdminTaskSummary[],
): string {
  const enabledTasks = tasks.filter((task) => task.enabled).length;
  if (overallStatus === 'healthy') {
    return `系统运行平稳 · 全部 ${enabledTasks} 项已启用调度正常，核心服务在线`;
  }
  const blockingCount = attention.filter(
    (item) => item.level === 'blocking',
  ).length;
  const warningCount = attention.length - blockingCount;
  if (blockingCount > 0) {
    return `发现 ${blockingCount} 项阻塞需处理${warningCount > 0 ? `，另有 ${warningCount} 项提醒` : ''} · ${attention[0].title}`;
  }
  return `运行基本正常，有 ${warningCount} 项提醒待关注 · ${attention[0].title}`;
}

function toPulseRun(
  taskKey: AdminTaskKey,
  run: TaskRunRecord,
): DashboardTaskPulseRun {
  return {
    id: run.id,
    status: run.status,
    trigger: run.trigger,
    startedAt: run.startedAt.toISOString(),
    ...(run.durationMs !== undefined ? { durationMs: run.durationMs } : {}),
    ...(run.error ? { error: truncateText(run.error, 120) } : {}),
    ...(formatTaskRunSummaryPreview(taskKey, run.summary)
      ? { summaryPreview: formatTaskRunSummaryPreview(taskKey, run.summary) }
      : {}),
  };
}

function formatTaskRunSummaryPreview(
  taskKey: AdminTaskKey,
  summary?: Record<string, unknown>,
): string | undefined {
  if (!summary || typeof summary !== 'object') return undefined;
  const parts: string[] = [];

  if (taskKey === 'hot-data-fetch') {
    if (typeof summary.totalSources === 'number') {
      parts.push(`来源 ${summary.totalSources}`);
    }
    if (typeof summary.successCount === 'number') {
      parts.push(`成功 ${summary.successCount}`);
    }
    if (typeof summary.failedCount === 'number' && summary.failedCount > 0) {
      parts.push(`失败 ${summary.failedCount}`);
    }
    if (typeof summary.savedCount === 'number') {
      parts.push(`入库 ${summary.savedCount}`);
    }
  } else if (taskKey === 'daily-brief') {
    if (typeof summary.briefDate === 'string') parts.push(summary.briefDate);
    if (typeof summary.status === 'string') parts.push(summary.status);
    if (typeof summary.model === 'string') parts.push(summary.model);
  } else if (taskKey === 'news-brief') {
    if (typeof summary.briefDate === 'string') parts.push(summary.briefDate);
    if (typeof summary.succeeded === 'number') {
      parts.push(`成功 ${summary.succeeded}`);
    }
    if (typeof summary.failed === 'number' && summary.failed > 0) {
      parts.push(`失败 ${summary.failed}`);
    }
  } else {
    for (const [k, v] of Object.entries(summary).slice(0, 3)) {
      if (
        typeof v === 'string' ||
        typeof v === 'number' ||
        typeof v === 'boolean'
      ) {
        parts.push(`${k}: ${String(v)}`);
      }
    }
  }

  const text = parts.join(' · ').trim();
  return text ? truncateText(text, 80) : undefined;
}

function resolveTaskLabel(taskKey: string): string {
  const def = SCHEDULED_TASKS.find((item) => item.key === taskKey);
  return def?.label ?? taskKey;
}

function formatBucketLabel(
  startAtMs: number,
  range: DashboardIngestionRange,
  timeZone: string,
): string {
  const date = new Date(startAtMs);
  try {
    if (range === '24h') {
      return new Intl.DateTimeFormat('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone,
      }).format(date);
    }
    return new Intl.DateTimeFormat('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      timeZone,
    }).format(date);
  } catch {
    return range === '24h'
      ? date.toISOString().slice(11, 16)
      : date.toISOString().slice(5, 10);
  }
}

function truncateText(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1)}…`;
}

function toIso(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === 'string') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  return null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return typeof error === 'string' ? error : '数据加载失败';
}

import { ConnectionStates } from 'mongoose';
import type { TaskRunRecord } from '../../database/repositories/task-run.repository';
import type { AdminTaskSummary, AdminWorkflowSummary } from '../contracts';
import { AdminDashboardService } from './admin-dashboard.service';

function makeTaskSummary(
  overrides: Partial<AdminTaskSummary> = {},
): AdminTaskSummary {
  return {
    key: 'hot-data-fetch',
    label: '热榜抓取',
    description: 'desc',
    enabled: true,
    scheduleEnabled: true,
    scheduleRevision: 1,
    running: false,
    cronExpression: '0 */30 * * * *',
    timezone: 'Asia/Shanghai',
    schedulePlan: { frequency: 'minutes', interval: 30 },
    nextRunAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    notifications: {
      onSuccess: false,
      onFailure: true,
      channels: [],
      includeManual: false,
    },
    lastRun: null,
    ...overrides,
  };
}

function makeTaskRun(overrides: Partial<TaskRunRecord> = {}): TaskRunRecord {
  return {
    id: 'run-1',
    taskKey: 'hot-data-fetch',
    trigger: 'cron',
    status: 'success',
    startedAt: new Date(Date.now() - 10 * 60_000),
    finishedAt: new Date(Date.now() - 9 * 60_000),
    durationMs: 42_000,
    actor: 'scheduler',
    summary: { totalSources: 2, successCount: 2, savedCount: 60 },
    ...overrides,
  };
}

function makeWorkflowSummary(
  overrides: Partial<AdminWorkflowSummary> = {},
): AdminWorkflowSummary {
  return {
    id: 'wf-1',
    slug: 'ai-weekly',
    name: 'AI 工具周报',
    purpose: 'purpose',
    maintenanceNote: '',
    editRevision: 1,
    scheduleRevision: 1,
    draftHash: 'h1',
    latestReleaseId: 'rel-1',
    activeReleaseId: 'rel-1',
    everPublished: true,
    archivedAt: null,
    scheduleEnabled: true,
    schedulePlan: { frequency: 'daily', time: '08:30' },
    cronExpression: '0 30 8 * * *',
    timezone: 'Asia/Shanghai',
    nextRunAt: new Date(Date.now() + 3600_000).toISOString(),
    visible: true,
    deliveryMode: 'reader_and_api',
    activeMajor: 1,
    attentionLevel: 'none',
    attentionReason: null,
    latestIssueId: 'iss-1',
    latestIssueAsOf: new Date().toISOString(),
    latestRunState: 'published',
    latestRunAt: new Date().toISOString(),
    updatedBy: 'admin',
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function createHarness(opts?: {
  workflowsEnabled?: boolean;
  xPostsEnabled?: boolean;
  redisPing?: () => Promise<boolean>;
  requiresRestart?: boolean;
  tasks?: AdminTaskSummary[];
  workflowItems?: AdminWorkflowSummary[];
  hotStatsError?: Error;
  xBlockedUntil?: string | null;
  sourceConfigs?: Array<{
    source: string;
    enabled: boolean;
    interval: number;
    lastFetchAt: Date | null;
  }>;
  recentActivityError?: Error;
}) {
  const now = new Date();
  const tasks = opts?.tasks ?? [
    makeTaskSummary({
      key: 'hot-data-fetch',
      label: '热榜抓取',
      lastRun: {
        id: 'run-hot',
        taskKey: 'hot-data-fetch',
        taskLabel: '热榜抓取',
        trigger: 'cron',
        status: 'success',
        startedAt: new Date(now.getTime() - 5 * 60_000).toISOString(),
        finishedAt: new Date(now.getTime() - 4 * 60_000).toISOString(),
        durationMs: 32_000,
      },
    }),
    makeTaskSummary({ key: 'daily-brief', label: '每日简报' }),
    makeTaskSummary({ key: 'news-brief', label: '新闻简报' }),
  ];

  const recentRunsMap = new Map<string, TaskRunRecord[]>([
    [
      'hot-data-fetch',
      [
        makeTaskRun({
          id: 'r-old',
          startedAt: new Date(now.getTime() - 60 * 60_000),
          status: 'failed',
          error: 'timeout',
        }),
        makeTaskRun({
          id: 'r-new',
          startedAt: new Date(now.getTime() - 5 * 60_000),
          status: 'success',
        }),
      ],
    ],
  ]);

  const hotItemRepository = {
    getRecentIngestionSummary: opts?.hotStatsError
      ? jest.fn().mockRejectedValue(opts.hotStatsError)
      : jest.fn().mockResolvedValue({
          count24h: 3482,
          previousCount24h: 3000,
          activeSources24h: ['weibo', 'zhihu'],
          sparkline7d: [100, 200, 300, 400, 500, 600, 700],
          totalCount: 142_800,
        }),
    getIngestionTelemetry: opts?.hotStatsError
      ? jest.fn().mockRejectedValue(opts.hotStatsError)
      : jest.fn().mockImplementation((range: '24h' | '7d') =>
          Promise.resolve({
            startMs:
              now.getTime() -
              (range === '24h' ? 24 * 3600_000 : 7 * 86_400_000),
            bucketMs: range === '24h' ? 3600_000 : 86_400_000,
            bucketCount: range === '24h' ? 24 : 7,
            bucketCounts: Array<number>(range === '24h' ? 24 : 7).fill(10),
            sourceCounts: [
              { source: 'weibo', count: 200 },
              { source: 'zhihu', count: 100 },
            ],
          }),
        ),
  };

  const sourceConfigRepository = {
    findAll: jest.fn().mockResolvedValue(
      opts?.sourceConfigs ?? [
        { source: 'weibo', enabled: true, interval: 30, lastFetchAt: now },
        { source: 'zhihu', enabled: true, interval: 30, lastFetchAt: now },
        { source: 'tieba', enabled: false, interval: 30, lastFetchAt: now },
      ],
    ),
  };

  const hotListsService = {
    getAllSources: jest.fn().mockReturnValue(['weibo', 'zhihu', 'tieba']),
    getAllSourcesWithMetadata: jest.fn().mockReturnValue([
      { name: 'weibo', title: '微博热搜' },
      { name: 'zhihu', title: '知乎热榜' },
      { name: 'tieba', title: '贴吧热议' },
    ]),
  };

  const dailyBriefRepository = {
    findByDate: jest.fn().mockResolvedValue({
      briefDate: '2026-12-09',
      status: 'success',
      model: 'deepseek-v4-flash',
      analysis: {
        summary: '今日市场保持结构性震荡，算力与半导体活跃。',
        topics: [{ title: 't1' }, { title: 't2' }],
      },
      updatedAt: now,
    }),
  };

  const newsBriefRepository = {
    findByDate: jest.fn().mockResolvedValue({
      briefDate: '2026-12-09',
      status: 'success',
      title: '今日新闻摘要',
      items: [{ id: '1' }, { id: '2' }],
      updatedAt: now,
    }),
  };

  const taskRunsService = {
    findRecentByTaskKeys: jest.fn().mockResolvedValue(recentRunsMap),
    summarizeWindow: jest.fn().mockResolvedValue({
      successCount: 47,
      failedCount: 1,
      runningCount: 0,
      lastFailureAt: new Date(now.getTime() - 3600_000),
    }),
    listRuns: opts?.recentActivityError
      ? jest.fn().mockRejectedValue(opts.recentActivityError)
      : jest.fn().mockResolvedValue({
          items: [
            makeTaskRun({
              id: 'manual-1',
              taskKey: 'hot-data-fetch',
              trigger: 'manual',
              actor: 'admin',
              startedAt: new Date(now.getTime() - 2 * 60_000),
            }),
          ],
          total: 1,
        }),
  };

  const runtimeSettingsRepository = {
    findHistory: opts?.recentActivityError
      ? jest.fn().mockRejectedValue(opts.recentActivityError)
      : jest.fn().mockResolvedValue([
          {
            revision: 7,
            at: new Date(now.getTime() - 5 * 60_000),
            actor: 'admin',
            setKeys: ['AI_MODEL'],
            resetKeys: [],
          },
        ]),
  };

  const taskSchedules = {
    serverTimezone: 'Asia/Shanghai',
  };

  const adminTasksService = {
    getTasks: jest.fn().mockResolvedValue({
      serverTimezone: 'Asia/Shanghai',
      tasks,
    }),
  };

  const adminDeploymentSettings = {
    get: jest.fn().mockResolvedValue({
      file: '/tmp/deployment-settings.json',
      revision: 1,
      updatedAt: now.toISOString(),
      updatedBy: 'admin',
      requiresRestart: opts?.requiresRestart ?? false,
      fields: [
        {
          key: 'MONGODB_URI',
          currentPreview: 'mongodb://127.0.0.1:27017/daily-hot',
        },
      ],
    }),
  };

  const configService = {
    get: jest.fn((key: string) => {
      if (key === 'OPENAI_API_KEY') return 'sk-SECRET-OPENAI-KEY-12345';
      return undefined;
    }),
  };

  const cacheService = {
    ping: opts?.redisPing ?? jest.fn().mockResolvedValue(true),
  };

  const runtimeSettings = {
    getStatus: jest.fn().mockReturnValue({
      mode: 'manage',
      state: 'ready',
      revision: 7,
      lastSuccessAt: now.toISOString(),
      lastError: null,
    }),
    getCurrentOverrides: jest
      .fn()
      .mockReturnValue({ AI_MODEL: 'deepseek-v4-flash', CACHE_TTL: 900 }),
    isReady: jest.fn().mockReturnValue(true),
    getBaseline: jest.fn().mockReturnValue({
      CACHE_TTL: 1800,
      AI_MODEL: 'gpt-4o-mini',
      OPENAI_API_KEY: 'sk-SECRET-OPENAI-KEY-12345',
    }),
    get: jest.fn((key: string) => {
      if (key === 'CACHE_TTL') return 900;
      if (key === 'AI_MODEL') return 'deepseek-v4-flash';
      if (key === 'OPENAI_API_KEY') return 'sk-SECRET-OPENAI-KEY-12345';
      return undefined;
    }),
  };

  const dailyBriefConfig = {
    timezone: 'Asia/Shanghai',
    tavilyConfigured: true,
    deepseekSearchConfigured: false,
  };

  const newsBriefConfig = {
    timezone: 'Asia/Shanghai',
    categories: [
      { code: 'finance', name: '财经' },
      { code: 'tech', name: '科技' },
    ],
  };

  const xPostsConfig = {
    enabled: opts?.xPostsEnabled ?? false,
    apiKey: 'sd-SECRET-SOCIALDATA-KEY-99999',
  };

  const xPostsService = {
    getDashboardSummary: jest.fn().mockResolvedValue({
      providerConfigured: true,
      monitoredAccounts: 10,
      publicAccounts: 8,
      reviewRequiredAccounts: 1,
      todayReturnedPosts: 42,
      requests: 19,
      requestLimit: 200,
      estimatedUsd: 0.05,
      resetsAt: new Date(now.getTime() + 3600_000).toISOString(),
      blockedUntil: opts?.xBlockedUntil ?? null,
      blockCode: opts?.xBlockedUntil ? 'x_rate_limited' : null,
      lastSyncAt: now.toISOString(),
    }),
  };

  const workflowsConfig = {
    manageEnabled: opts?.workflowsEnabled ?? false,
  };

  const adminWorkflows = {
    listWorkflows: jest.fn().mockResolvedValue({
      items: opts?.workflowItems ?? [makeWorkflowSummary()],
    }),
  };

  const workflowRepository = {
    listAdmin: jest.fn().mockResolvedValue([
      {
        _id: 'wf-1',
        name: 'AI 工具周报',
        dailyLimits: { searchCalls: 20, articleReads: 40, modelCalls: 10 },
      },
      {
        _id: 'wf-2',
        name: '政策速递',
        dailyLimits: { searchCalls: 10, articleReads: 20, modelCalls: 10 },
      },
    ]),
  };

  const workflowQuotaUsageRepository = {
    findByWorkflowIdsAndDate: jest.fn().mockResolvedValue([
      {
        workflowId: 'wf-1',
        searchUsed: 16,
        articleReadUsed: 10,
        modelUsed: 4,
      },
      {
        workflowId: 'wf-2',
        searchUsed: 2,
        articleReadUsed: 5,
        modelUsed: 9,
      },
    ]),
  };

  const mongoConnection = {
    readyState: ConnectionStates.connected,
  };

  const service = new AdminDashboardService(
    configService as never,
    cacheService as never,
    runtimeSettings as never,
    runtimeSettingsRepository as never,
    hotListsService as never,
    hotItemRepository as never,
    sourceConfigRepository as never,
    dailyBriefRepository as never,
    newsBriefRepository as never,
    taskRunsService as never,
    taskSchedules as never,
    adminTasksService as never,
    adminDeploymentSettings as never,
    dailyBriefConfig as never,
    newsBriefConfig as never,
    xPostsConfig as never,
    xPostsService as never,
    mongoConnection as never,
    workflowsConfig as never,
    adminWorkflows as never,
    workflowRepository as never,
    workflowQuotaUsageRepository as never,
  );

  return {
    service,
    hotItemRepository,
    adminWorkflows,
    xPostsService,
    workflowRepository,
    workflowQuotaUsageRepository,
  };
}

describe('AdminDashboardService', () => {
  it('returns healthy overview, ordered pulse runs, and caches for 15s unless refresh=true', async () => {
    const { service, hotItemRepository } = createHarness();

    const first = await service.getDashboard();
    expect(first.overallStatus).toBe('healthy');
    expect(first.attention).toEqual([]);
    expect(first.kpi.hotItems24h.count).toBe(3482);
    expect(first.kpi.sourcesHealth.active24h).toBe(2);
    expect(first.kpi.sourcesHealth.enabledCount).toBe(2);
    expect(first.kpi.sourcesHealth.disabledCount).toBe(1);
    expect(first.kpi.contentToday).toEqual({
      delivered: 3,
      expected: 3,
      breakdown: '财经 1/1 · 新闻 2/2',
    });
    expect(first.tasks.items[0].recentRuns.map((r) => r.id)).toEqual([
      'r-old',
      'r-new',
    ]);
    expect(first.system.redis.connected).toBe(true);
    expect(first.system.runtimeSettings.overrideCount).toBe(2);

    // 15 秒短缓存命中，不重复查库
    const second = await service.getDashboard();
    expect(second).toBe(first);
    expect(hotItemRepository.getRecentIngestionSummary).toHaveBeenCalledTimes(
      1,
    );

    // refresh=true 穿透缓存
    await service.getDashboard({ refresh: true });
    expect(hotItemRepository.getRecentIngestionSummary).toHaveBeenCalledTimes(
      2,
    );
    expect(
      hotItemRepository.getRecentIngestionSummary,
    ).toHaveBeenLastCalledWith(expect.any(Date), { bypassCache: true });
  });

  it('orders blocking attention items ahead of warnings and handles Redis timeout fallback', async () => {
    const { service } = createHarness({
      workflowsEnabled: true,
      requiresRestart: true,
      tasks: [
        makeTaskSummary({
          key: 'daily-brief',
          label: '每日简报',
          enabled: true,
          lastRun: {
            id: 'run-fail',
            taskKey: 'daily-brief',
            taskLabel: '每日简报',
            trigger: 'cron',
            status: 'failed',
            startedAt: new Date().toISOString(),
            error: 'AI returned empty topics',
          },
        }),
      ],
      workflowItems: [
        makeWorkflowSummary({
          id: 'wf-bad',
          name: '政策速递',
          attentionLevel: 'blocking',
          attentionReason: '额度耗尽',
        }),
      ],
      // 模拟 Redis ping 卡死超时
      redisPing: () => new Promise<boolean>(() => undefined),
    });

    const result = await service.getDashboard();
    expect(result.overallStatus).toBe('blocking');
    expect(result.system.redis.connected).toBe(false);
    expect(result.system.redis.mode).toBe('memory-fallback');

    const levels = result.attention.map((item) => item.level);
    const firstWarningIndex = levels.indexOf('warning');
    expect(firstWarningIndex).toBeGreaterThan(0);
    expect(levels.slice(firstWarningIndex).every((l) => l === 'warning')).toBe(
      true,
    );
    expect(
      result.attention.some((a) => a.id === 'task-failed:daily-brief'),
    ).toBe(true);
    expect(result.attention.some((a) => a.id === 'workflows-blocking')).toBe(
      true,
    );
    expect(result.attention.some((a) => a.id === 'deployment-restart')).toBe(
      true,
    );
    expect(result.attention.some((a) => a.id === 'redis-fallback')).toBe(true);
  });

  it('degrades gracefully when one domain fails without breaking other sections', async () => {
    const { service } = createHarness({
      hotStatsError: new Error('mongo stats timeout'),
    });

    const result = await service.getDashboard();
    expect(result.kpi.hotItems24h.count).toBe(0);
    expect(result.content.status).toBe('ok');
    expect(result.tasks.status).toBe('ok');
    expect(result.system.mongodb.connected).toBe(true);
  });

  it('respects module gates and never queries disabled workflows or x-posts', async () => {
    const {
      service,
      adminWorkflows,
      xPostsService,
      workflowRepository,
      workflowQuotaUsageRepository,
    } = createHarness({
      workflowsEnabled: false,
      xPostsEnabled: false,
    });

    const result = await service.getDashboard();
    expect(adminWorkflows.listWorkflows).not.toHaveBeenCalled();
    expect(workflowRepository.listAdmin).not.toHaveBeenCalled();
    expect(
      workflowQuotaUsageRepository.findByWorkflowIdsAndDate,
    ).not.toHaveBeenCalled();
    expect(xPostsService.getDashboardSummary).not.toHaveBeenCalled();
    expect(result.content.workflows).toBeUndefined();
    expect(result.content.xPosts).toBeUndefined();
    expect(result.quotas.workflows).toBeUndefined();
    expect(result.quotas.xPosts).toBeUndefined();
  });

  it('never leaks raw provider secrets in response JSON', async () => {
    const { service } = createHarness({
      workflowsEnabled: true,
      xPostsEnabled: true,
    });

    const result = await service.getDashboard();
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('sk-SECRET-OPENAI-KEY-12345');
    expect(serialized).not.toContain('sd-SECRET-SOCIALDATA-KEY-99999');
    expect(result.system.providers.openaiConfigured).toBe(true);
    expect(result.system.providers.socialDataConfigured).toBe(true);
  });

  it('builds ingestion telemetry for 24h and 7d, classifies stale sources, and honors cache bypass', async () => {
    const now = Date.now();
    const { service, hotItemRepository } = createHarness({
      sourceConfigs: [
        {
          source: 'weibo',
          enabled: true,
          interval: 30,
          lastFetchAt: new Date(now - 10 * 60_000),
        },
        {
          source: 'zhihu',
          enabled: true,
          interval: 30,
          // 超过 max(2 * 30, 120) = 120 分钟未刷新 -> overdue
          lastFetchAt: new Date(now - 180 * 60_000),
        },
        { source: 'tieba', enabled: false, interval: 30, lastFetchAt: null },
      ],
    });

    const res24 = await service.getIngestion('24h');
    expect(res24.status).toBe('ok');
    expect(res24.buckets).toHaveLength(24);
    expect(res24.topSources[0]).toMatchObject({
      source: 'weibo',
      title: '微博热搜',
      count: 200,
    });
    expect(res24.staleSources).toEqual([
      expect.objectContaining({
        source: 'zhihu',
        title: '知乎热榜',
        reason: 'overdue',
      }),
    ]);

    // 缓存命中
    expect(await service.getIngestion('24h')).toBe(res24);
    expect(hotItemRepository.getIngestionTelemetry).toHaveBeenCalledTimes(1);

    // 7d 独立查询
    const res7d = await service.getIngestion('7d', { refresh: true });
    expect(res7d.buckets).toHaveLength(7);
    expect(hotItemRepository.getIngestionTelemetry).toHaveBeenLastCalledWith(
      '7d',
      expect.any(Date),
      { bypassCache: true },
    );
  });

  it('aggregates workflow UTC quotas, tight workflows, and merges recent activities in descending order', async () => {
    const { service } = createHarness({
      workflowsEnabled: true,
      xPostsEnabled: true,
    });

    const result = await service.getDashboard();
    expect(result.quotas.workflows?.totals).toEqual({
      searchUsed: 18,
      searchLimit: 30,
      articleReadUsed: 15,
      articleReadLimit: 60,
      modelUsed: 13,
      modelLimit: 20,
    });
    expect(result.quotas.workflows?.tightWorkflows).toEqual([
      {
        id: 'wf-2',
        name: '政策速递',
        highestKind: 'model',
        used: 9,
        limit: 10,
      },
      {
        id: 'wf-1',
        name: 'AI 工具周报',
        highestKind: 'search',
        used: 16,
        limit: 20,
      },
    ]);

    expect(result.recentActivity).toHaveLength(2);
    expect(result.recentActivity[0].kind).toBe('manual_task_run');
    expect(result.recentActivity[0].title).toBe('手动触发 热榜抓取');
    expect(result.recentActivity[1].kind).toBe('setting_change');
    expect(result.recentActivity[1].route).toBe('/history');
  });

  it('keeps dashboard ok when recent activity query fails', async () => {
    const { service } = createHarness({
      recentActivityError: new Error('history unavailable'),
    });

    const result = await service.getDashboard();
    expect(result.recentActivity).toEqual([]);
    expect(result.overallStatus).toBe('healthy');
  });
});

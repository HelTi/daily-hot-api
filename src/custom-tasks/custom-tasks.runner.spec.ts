import type { CustomTaskRun } from '../database/schemas/custom-task-run.schema';
import type { CustomTask } from '../database/schemas/custom-task.schema';
import { CustomTasksRunnerService } from './custom-tasks.runner';

describe('CustomTasksRunnerService', () => {
  const buildTask = (overrides: Partial<CustomTask> = {}): CustomTask => ({
    _id: 'task-1',
    name: '每日科技精读',
    description: 'desc',
    enabled: true,
    revision: 1,
    schedule: {
      plan: { frequency: 'daily', time: '08:30' },
      cronExpression: '30 8 * * *',
      timezone: 'Asia/Shanghai',
      nextRunAt: new Date('2026-12-17T00:30:00.000Z'),
    },
    inputs: {
      privateContext: '',
      hotSources: {
        enabled: true,
        sources: ['36kr'],
        topPerSource: 5,
        mode: 'live',
        lookbackHours: 24,
      },
      webSearch: {
        enabled: true,
        mode: 'ai_planned',
        queries: ['fallback query'],
        maxQueries: 2,
        timeRange: 'day',
        providers: ['tavily'],
      },
    },
    ai: {
      prompt: '挑一篇最重要的科技新闻',
      model: '',
      avoidRecentDuplicates: true,
      recentHistoryDays: 3,
    },
    delivery: {
      channels: ['email'],
      emailSubject: '【科技精读】{{today}} - {{title}}',
      emailTo: 'vip@example.com',
      onEmpty: 'skip',
    },
    lastRunAt: null,
    lastRunStatus: null,
    lastRunId: null,
    lastReportTitle: null,
    ...overrides,
  });

  const buildRun = (
    trigger: 'cron' | 'manual' | 'preview' = 'cron',
  ): CustomTaskRun => ({
    _id: 'run-1',
    taskId: 'task-1',
    taskName: '每日科技精读',
    trigger,
    status: 'running',
    sendDelivery: trigger !== 'preview',
    plannedQueries: [],
    recentExcludedTitles: [],
    evidenceCount: 0,
    evidenceBriefs: [],
    reportTopics: [],
    deliveryResults: [],
    usage: { searchCalls: 0, modelCalls: 0 },
    startedAt: new Date('2026-12-16T00:30:00.000Z'),
  });

  it('runs full pipeline with 3-day deduplication, AI search planning, email delivery, and audit', async () => {
    const hotListsService = {
      getSourceTitle: jest.fn(() => '36氪'),
      getHotList: jest.fn().mockResolvedValue({
        title: '36氪',
        data: [
          {
            id: '1',
            title: '新突破',
            desc: '摘要',
            url: 'https://36kr.com/p/1',
          },
        ],
      }),
    };
    const tavilyClient = {
      isConfigured: () => true,
      search: jest.fn().mockResolvedValue([
        {
          title: '补充报道',
          url: 'https://news.example.com/1',
          content: '详细背景',
        },
      ]),
    };
    const aiClient = {
      planSearchQueries: jest.fn().mockResolvedValue({
        queries: ['新突破 深度细节'],
        modelCalls: 1,
        promptTokens: 50,
        completionTokens: 20,
      }),
      generateReport: jest.fn().mockResolvedValue({
        title: 'AI 新突破深度解读',
        topics: ['AI 新突破深度解读'],
        markdown: '## 解读\n内容',
        usedModel: 'deepseek-v4-flash',
        modelCalls: 1,
        promptTokens: 120,
        completionTokens: 80,
      }),
    };
    const customTaskRepo = { updateLastRun: jest.fn() };
    const customTaskRunRepo = {
      findRecentDeliveredTopics: jest
        .fn()
        .mockResolvedValue(['昨天推过的旧新闻']),
      findLatestDeliveredSummary: jest.fn().mockResolvedValue({
        runId: 'run-prev',
        date: '2026-12-15',
        title: '昨日科技综述',
        summary: '重点提及 AI 芯片算力竞争升级。',
      }),
      finish: jest.fn(),
    };
    const notifications = {
      sendCustomReportToChannels: jest.fn().mockResolvedValue([
        { channelId: 'email', ok: true, recipient: 'vip@example.com' },
        {
          channelId: 'feishu',
          ok: true,
          recipient: 'https://open.feishu.cn/…',
        },
      ]),
    };
    const taskRuns = {
      recordCustomTaskTerminalAudit: jest.fn(),
    };

    const runner = new CustomTasksRunnerService(
      hotListsService as never,
      { getDataByTimeRange: jest.fn() } as never,
      tavilyClient as never,
      { isConfigured: () => false } as never,
      aiClient as never,
      customTaskRepo as never,
      customTaskRunRepo as never,
      notifications as never,
      taskRuns as never,
    );

    const task = buildTask({
      ai: {
        prompt: '挑一篇最重要的科技新闻',
        model: '',
        avoidRecentDuplicates: true,
        recentHistoryDays: 3,
        includePreviousSummary: true,
      },
      delivery: {
        channels: ['email', 'feishu'],
        emailSubject: '【科技精读】{{today}} - {{title}}',
        emailTo: 'vip@example.com',
        onEmpty: 'skip',
      },
    });
    await runner.executeRun(task, buildRun('cron'), {
      sendDelivery: true,
    });

    expect(customTaskRunRepo.findRecentDeliveredTopics).toHaveBeenCalledWith(
      'task-1',
      expect.any(Date),
      20,
    );
    expect(customTaskRunRepo.findLatestDeliveredSummary).toHaveBeenCalledWith(
      'task-1',
    );
    expect(aiClient.generateReport).toHaveBeenCalledWith(
      expect.objectContaining({
        recentExcludedTitles: ['昨天推过的旧新闻'],
        recentHistoryDays: 3,
        previousSummary: expect.objectContaining({
          runId: 'run-prev',
          summary: '重点提及 AI 芯片算力竞争升级。',
        }),
      }),
    );
    expect(notifications.sendCustomReportToChannels).toHaveBeenCalledWith(
      expect.objectContaining({
        channels: ['email', 'feishu'],
        subject: expect.stringContaining('AI 新突破深度解读'),
        emailTo: 'vip@example.com',
        text: '## 解读\n内容',
      }),
    );
    expect(customTaskRunRepo.finish).toHaveBeenCalledWith(
      'run-1',
      expect.objectContaining({
        status: 'success',
        reportTitle: 'AI 新突破深度解读',
        recentExcludedTitles: ['昨天推过的旧新闻'],
        previousSummaryUsed: true,
        plannedQueries: ['新突破 深度细节'],
      }),
    );
    expect(customTaskRepo.updateLastRun).toHaveBeenCalledTimes(1);
    expect(taskRuns.recordCustomTaskTerminalAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        taskKey: 'custom-task/task-1',
        status: 'success',
      }),
    );
  });

  it('skips email and task audit during preview runs, and marks failed when email fails', async () => {
    const aiClient = {
      planSearchQueries: jest.fn(),
      generateReport: jest.fn().mockResolvedValue({
        title: '报告',
        topics: ['报告'],
        markdown: '正文',
        usedModel: 'model',
        modelCalls: 1,
        promptTokens: 10,
        completionTokens: 10,
      }),
    };
    const customTaskRepo = { updateLastRun: jest.fn() };
    const customTaskRunRepo = {
      findRecentDeliveredTopics: jest.fn().mockResolvedValue([]),
      findLatestDeliveredSummary: jest.fn().mockResolvedValue(null),
      finish: jest.fn(),
    };
    const notifications = {
      sendCustomReportToChannels: jest.fn().mockResolvedValue([
        {
          channelId: 'email',
          ok: false,
          error: 'SMTP auth failed',
        },
      ]),
    };
    const taskRuns = { recordCustomTaskTerminalAudit: jest.fn() };

    const runner = new CustomTasksRunnerService(
      { getSourceTitle: () => '36kr', getHotList: jest.fn() } as never,
      { getDataByTimeRange: jest.fn() } as never,
      { isConfigured: () => false } as never,
      { isConfigured: () => false } as never,
      aiClient as never,
      customTaskRepo as never,
      customTaskRunRepo as never,
      notifications as never,
      taskRuns as never,
    );

    const task = buildTask({
      inputs: {
        privateContext: '持仓：茅台 30%',
        hotSources: {
          enabled: false,
          sources: [],
          topPerSource: 5,
          mode: 'live',
          lookbackHours: 24,
        },
        webSearch: {
          enabled: false,
          mode: 'static',
          queries: [],
          maxQueries: 1,
          timeRange: 'day',
          providers: ['tavily'],
        },
      },
    });

    await runner.executeRun(task, buildRun('preview'), { sendDelivery: false });
    expect(notifications.sendCustomReportToChannels).not.toHaveBeenCalled();
    expect(customTaskRepo.updateLastRun).not.toHaveBeenCalled();
    expect(taskRuns.recordCustomTaskTerminalAudit).not.toHaveBeenCalled();

    await runner.executeRun(task, buildRun('cron'), { sendDelivery: true });
    expect(customTaskRunRepo.finish).toHaveBeenLastCalledWith(
      'run-1',
      expect.objectContaining({
        status: 'failed',
        error: 'email: SMTP auth failed',
        reportMarkdown: '正文',
      }),
    );
    expect(taskRuns.recordCustomTaskTerminalAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failed',
        error: 'email: SMTP auth failed',
      }),
    );
  });

  it('fetches A-share quotes, prepends deterministic PnL table, and saves portfolioSnapshot', async () => {
    const aiClient = {
      planSearchQueries: jest.fn().mockResolvedValue({
        queries: ['贵州茅台 公告'],
        modelCalls: 1,
        promptTokens: 30,
        completionTokens: 15,
      }),
      generateReport: jest.fn().mockResolvedValue({
        title: '今日持仓复盘',
        topics: ['贵州茅台'],
        markdown: '### 持仓动态\n茅台基本面平稳。',
        usedModel: 'deepseek-v4-flash',
        modelCalls: 1,
        promptTokens: 100,
        completionTokens: 60,
      }),
    };
    const quoteService = {
      fetchQuotes: jest.fn().mockResolvedValue({
        quotes: new Map([
          [
            'SH600519',
            {
              symbol: 'SH600519',
              exchange: 'SH',
              code: '600519',
              name: '贵州茅台',
              price: 1520,
              prevClose: 1500,
              change: 20,
              changePercent: 1.33,
              provider: 'eastmoney',
            },
          ],
        ]),
        providersUsed: ['eastmoney'],
        missingSymbols: [],
      }),
    };
    const customTaskRunRepo = {
      findRecentDeliveredTopics: jest.fn().mockResolvedValue([]),
      finish: jest.fn(),
    };
    const runner = new CustomTasksRunnerService(
      { getSourceTitle: () => '36kr', getHotList: jest.fn() } as never,
      { getDataByTimeRange: jest.fn() } as never,
      { isConfigured: () => false } as never,
      { isConfigured: () => false } as never,
      aiClient as never,
      { updateLastRun: jest.fn() } as never,
      customTaskRunRepo as never,
      { sendCustomReportEmail: jest.fn() } as never,
      { recordCustomTaskTerminalAudit: jest.fn() } as never,
      undefined,
      quoteService as never,
    );

    const task = buildTask({
      inputs: {
        privateContext: '',
        hotSources: {
          enabled: false,
          sources: [],
          topPerSource: 5,
          mode: 'live',
          lookbackHours: 24,
        },
        webSearch: {
          enabled: false,
          mode: 'static',
          queries: [],
          maxQueries: 2,
          timeRange: 'day',
          providers: ['tavily'],
        },
        portfolio: {
          enabled: true,
          cashBalance: 10000,
          holdings: [
            { code: '600519', exchange: 'SH', shares: 100, costPrice: 1400 },
          ],
        },
      },
      ai: {
        prompt: '复盘持仓',
        model: '',
        avoidRecentDuplicates: false,
        recentHistoryDays: 3,
      },
    });

    await runner.executeRun(task, buildRun('preview'), { sendDelivery: false });

    expect(quoteService.fetchQuotes).toHaveBeenCalledWith([
      { exchange: 'SH', code: '600519', symbol: 'SH600519' },
      { exchange: 'SH', code: '000001', symbol: 'SH000001' },
      { exchange: 'SZ', code: '399001', symbol: 'SZ399001' },
      { exchange: 'SZ', code: '399006', symbol: 'SZ399006' },
      { exchange: 'SH', code: '000688', symbol: 'SH000688' },
      { exchange: 'SH', code: '000300', symbol: 'SH000300' },
    ]);
    expect(aiClient.generateReport).toHaveBeenCalledWith(
      expect.objectContaining({
        portfolioMarkdown: expect.stringContaining('| 贵州茅台 | SH600519 |'),
      }),
    );
    expect(customTaskRunRepo.finish).toHaveBeenCalledWith(
      'run-1',
      expect.objectContaining({
        status: 'success',
        reportMarkdown: expect.stringMatching(
          /^## 今日持仓行情与盈亏概览[\s\S]*### 持仓动态/,
        ),
        portfolioSnapshot: expect.objectContaining({
          totalMarketValue: 152000,
          totalAssetValue: 162000,
          totalDayPnl: 2000,
          totalPnl: 12000,
        }),
      }),
    );
  });

  it('skips cron portfolio run on non-trading day when skipNonTradingDays is enabled', async () => {
    const aiClient = {
      planSearchQueries: jest.fn(),
      generateReport: jest.fn(),
    };
    const quoteService = {
      fetchQuotes: jest.fn().mockResolvedValue({
        quotes: new Map([
          [
            'SH000001',
            {
              symbol: 'SH000001',
              exchange: 'SH',
              code: '000001',
              name: '上证指数',
              price: 3400,
              quoteTime: '2026-12-15 15:00:00',
              provider: 'tencent',
            },
          ],
        ]),
        providersUsed: ['tencent'],
        missingSymbols: [],
      }),
    };
    const customTaskRunRepo = {
      findRecentDeliveredTopics: jest.fn().mockResolvedValue([]),
      finish: jest.fn(),
    };
    const notifications = { sendCustomReportToChannels: jest.fn() };
    const runner = new CustomTasksRunnerService(
      { getSourceTitle: () => '36kr', getHotList: jest.fn() } as never,
      { getDataByTimeRange: jest.fn() } as never,
      { isConfigured: () => false } as never,
      { isConfigured: () => false } as never,
      aiClient as never,
      { updateLastRun: jest.fn() } as never,
      customTaskRunRepo as never,
      notifications as never,
      { recordCustomTaskTerminalAudit: jest.fn() } as never,
      undefined,
      quoteService as never,
    );

    const task = buildTask({
      inputs: {
        privateContext: '',
        hotSources: {
          enabled: false,
          sources: [],
          topPerSource: 5,
          mode: 'live',
          lookbackHours: 24,
        },
        webSearch: {
          enabled: false,
          mode: 'static',
          queries: [],
          maxQueries: 2,
          timeRange: 'day',
          providers: ['tavily'],
        },
        portfolio: {
          enabled: true,
          skipNonTradingDays: true,
          holdings: [{ code: '600519', exchange: 'SH', shares: 100 }],
        },
      },
      ai: {
        prompt: '复盘',
        model: '',
        avoidRecentDuplicates: false,
        recentHistoryDays: 3,
      },
    });

    await runner.executeRun(task, buildRun('cron'), { sendDelivery: true });
    expect(aiClient.generateReport).not.toHaveBeenCalled();
    expect(notifications.sendCustomReportToChannels).not.toHaveBeenCalled();
    expect(customTaskRunRepo.finish).toHaveBeenCalledWith(
      'run-1',
      expect.objectContaining({
        status: 'success',
        reportTitle: expect.stringContaining('非交易日已跳过'),
      }),
    );
  });
});

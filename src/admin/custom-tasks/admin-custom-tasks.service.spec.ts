import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { CUSTOM_TASK_TEMPLATES } from '../../custom-tasks/custom-tasks.templates';
import { AdminCustomTasksService } from './admin-custom-tasks.service';

describe('AdminCustomTasksService', () => {
  const buildService = (overrides?: {
    countAll?: jest.Mock;
    create?: jest.Mock;
    updateWithRevision?: jest.Mock;
    findById?: jest.Mock;
    insertRunning?: jest.Mock;
    aiConfigured?: boolean;
    emailInspect?: { ok: true } | { ok: false; message: string };
    fetchQuotes?: jest.Mock;
    parsePortfolioText?: jest.Mock;
    suggestPortfolioContextAndNotes?: jest.Mock;
    craftAnalysisPrompt?: jest.Mock;
    parseTradeText?: jest.Mock;
    listPortfolioHistory?: jest.Mock;
    channelStatuses?: Record<string, boolean>;
    inspectChannel?: jest.Mock;
  }) => {
    const customTaskRepo = {
      countAll: overrides?.countAll ?? jest.fn().mockResolvedValue(0),
      findAll: jest.fn().mockResolvedValue([]),
      findById: overrides?.findById ?? jest.fn().mockResolvedValue(null),
      create:
        overrides?.create ??
        jest.fn((doc: Record<string, unknown>) =>
          Promise.resolve({
            ...doc,
            revision: 1,
            lastRunAt: null,
            lastRunStatus: null,
            lastRunId: null,
            lastReportTitle: null,
          }),
        ),
      updateWithRevision: overrides?.updateWithRevision ?? jest.fn(),
      deleteById: jest.fn().mockResolvedValue(true),
    };
    const customTaskRunRepo = {
      reclaimStale: jest.fn().mockResolvedValue(0),
      findRunningTaskIds: jest.fn().mockResolvedValue(new Set()),
      insertRunning:
        overrides?.insertRunning ??
        jest.fn((doc: Record<string, unknown>) =>
          Promise.resolve({ ...doc, _id: doc.id }),
        ),
      deleteByTaskId: jest.fn().mockResolvedValue(undefined),
      listPortfolioHistory:
        overrides?.listPortfolioHistory ?? jest.fn().mockResolvedValue([]),
    };
    const service = new AdminCustomTasksService(
      customTaskRepo as never,
      customTaskRunRepo as never,
      { ensureIndexesReady: jest.fn().mockResolvedValue(true) } as never,
      { executeRun: jest.fn().mockResolvedValue(undefined) } as never,
      {
        isConfigured: () => overrides?.aiConfigured ?? true,
        parsePortfolioText: overrides?.parsePortfolioText ?? jest.fn(),
        suggestPortfolioContextAndNotes:
          overrides?.suggestPortfolioContextAndNotes ?? jest.fn(),
        craftAnalysisPrompt: overrides?.craftAnalysisPrompt ?? jest.fn(),
        parseTradeText: overrides?.parseTradeText ?? jest.fn(),
      } as never,
      {
        getAllSources: () => ['36kr', 'ithome', 'hackernews', 'cls'],
        getAllSourcesDetail: () => [
          { name: '36kr', title: '36氪', type: '热榜' },
        ],
      } as never,
      { tavilyConfigured: true, deepseekSearchConfigured: false } as never,
      {
        isConfigured: () => overrides?.emailInspect?.ok ?? true,
        inspectConfig: () => overrides?.emailInspect ?? { ok: true },
      } as never,
      {
        isReady: () => true,
        get: () => 'deepseek-v4-flash',
        getBaseline: () => ({ AI_MODEL: 'deepseek-v4-flash' }),
      } as never,
      { serverTimezone: 'Asia/Shanghai' } as never,
      {
        fetchQuotes:
          overrides?.fetchQuotes ??
          jest.fn().mockResolvedValue({
            quotes: new Map(),
            providersUsed: [],
            missingSymbols: [],
          }),
      } as never,
      overrides?.channelStatuses || overrides?.inspectChannel
        ? ({
            getChannelStatuses: () =>
              overrides?.channelStatuses ?? {
                email: true,
                feishu: true,
                dingtalk: false,
                telegram: false,
                webhook: false,
              },
            inspectChannel:
              overrides?.inspectChannel ??
              jest.fn().mockReturnValue({ ok: true, target: 'ok', config: {} }),
          } as never)
        : undefined,
    );
    return { service, customTaskRepo, customTaskRunRepo };
  };

  it('creates valid custom tasks and surfaces revision conflicts on update', async () => {
    const updateWithRevision = jest.fn().mockResolvedValue({
      ok: false,
      reason: 'revision_conflict',
      currentRevision: 3,
    });
    const { service } = buildService({ updateWithRevision });

    const created = await service.createTask(CUSTOM_TASK_TEMPLATES[0].payload);
    expect(created.name).toBe('每日科技精读');
    expect(created.revision).toBe(1);

    await expect(
      service.updateTask('ct-1', {
        ...CUSTOM_TASK_TEMPLATES[0].payload,
        baseRevision: 1,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('validates AI/Email readiness before triggering run vs preview', async () => {
    const task = {
      _id: 'ct-1',
      name: '每日科技精读',
      delivery: { channels: ['email'], emailTo: '' },
    };

    const noAi = buildService({
      findById: jest.fn().mockResolvedValue(task),
      aiConfigured: false,
    });
    await expect(
      noAi.service.triggerRun('ct-1', { sendDelivery: false }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // 试跑预览不校验邮箱；正式执行校验邮箱
    const noEmail = buildService({
      findById: jest.fn().mockResolvedValue(task),
      aiConfigured: true,
      emailInspect: { ok: false, message: '未配置邮箱通知参数' },
    });
    await expect(
      noEmail.service.triggerRun('ct-1', { sendDelivery: false }),
    ).resolves.toMatchObject({ status: 'running', sendDelivery: false });
    await expect(
      noEmail.service.triggerRun('ct-1', { sendDelivery: true }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const missing = buildService();
    await expect(missing.service.getTask('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('validates and builds live portfolio quote previews', async () => {
    const fetchQuotes = jest.fn().mockResolvedValue({
      quotes: new Map([
        [
          'SH600519',
          {
            symbol: 'SH600519',
            exchange: 'SH',
            code: '600519',
            name: '贵州茅台',
            price: 1500,
            prevClose: 1480,
            change: 20,
            changePercent: 1.35,
            provider: 'eastmoney',
          },
        ],
      ]),
      providersUsed: ['eastmoney'],
      missingSymbols: [],
    });
    const { service } = buildService({ fetchQuotes });

    await expect(
      service.previewPortfolioQuotes({ holdings: [] }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const preview = await service.previewPortfolioQuotes({
      cashBalance: 20000,
      holdings: [{ code: '600519', shares: 100, costPrice: 1400 }],
    });

    expect(fetchQuotes).toHaveBeenCalledWith(
      [
        { exchange: 'SH', code: '600519', symbol: 'SH600519' },
        { exchange: 'SH', code: '000001', symbol: 'SH000001' },
        { exchange: 'SZ', code: '399001', symbol: 'SZ399001' },
        { exchange: 'SZ', code: '399006', symbol: 'SZ399006' },
        { exchange: 'SH', code: '000688', symbol: 'SH000688' },
        { exchange: 'SH', code: '000300', symbol: 'SH000300' },
      ],
      { noCache: true },
    );
    expect(preview.totalMarketValue).toBe(150000);
    expect(preview.totalAssetValue).toBe(170000);
    expect(preview.holdings[0].name).toBe('贵州茅台');
  });

  it('exposes multi-channel capabilities and validates selected channels on run', async () => {
    const task = {
      _id: 'ct-multi',
      name: '多渠道推送任务',
      delivery: { channels: ['feishu', 'telegram'], emailTo: '' },
    };
    const inspectChannel = jest.fn((ch: string) =>
      ch === 'feishu'
        ? { ok: true, target: 'https://open.feishu.cn/…', config: {} }
        : { ok: false, message: '未配置 TELEGRAM_BOT_TOKEN' },
    );

    const { service } = buildService({
      findById: jest.fn().mockResolvedValue(task),
      channelStatuses: {
        email: false,
        feishu: true,
        dingtalk: false,
        telegram: false,
        webhook: true,
      },
      inspectChannel,
    });

    expect(service.getCapabilities().providers.channels).toEqual({
      email: false,
      feishu: true,
      dingtalk: false,
      telegram: false,
      webhook: true,
    });

    await expect(
      service.triggerRun('ct-multi', { sendDelivery: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(inspectChannel).toHaveBeenCalledWith('feishu', undefined);
    expect(inspectChannel).toHaveBeenCalledWith('telegram', undefined);
  });

  it('verifies AI-parsed portfolio holdings against live quotes and flags mismatches', async () => {
    const parsePortfolioText = jest.fn().mockResolvedValue({
      cashBalance: 50000,
      items: [
        {
          code: '688018',
          parsedName: '乐鑫科技',
          shares: 1000,
          costPrice: 165.31,
        },
        { code: '600519', parsedName: '安集科技', shares: 100 },
        { code: '510300', parsedName: '沪深300ETF', shares: 5000 },
        { code: 'NVDA', parsedName: '英伟达' },
      ],
      warnings: ['示例提示'],
      usedModel: 'deepseek-v4-flash',
    });
    const fetchQuotes = jest.fn().mockResolvedValue({
      quotes: new Map([
        [
          'SH688018',
          {
            symbol: 'SH688018',
            exchange: 'SH',
            code: '688018',
            name: '乐鑫科技',
            price: 170.5,
            provider: 'eastmoney',
          },
        ],
        [
          'SH600519',
          {
            symbol: 'SH600519',
            exchange: 'SH',
            code: '600519',
            name: '贵州茅台',
            price: 1500,
            provider: 'eastmoney',
          },
        ],
      ]),
      providersUsed: ['eastmoney'],
      missingSymbols: ['SH510300'],
    });

    const noAi = buildService({ aiConfigured: false });
    await expect(
      noAi.service.assistForm({
        scope: 'portfolio',
        rawText: '乐鑫科技1000股',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const { service } = buildService({ parsePortfolioText, fetchQuotes });
    const res = await service.assistForm({
      scope: 'portfolio',
      rawText: '现金5万，乐鑫科技1000股',
    });

    expect(res.scope).toBe('portfolio');
    if (res.scope === 'portfolio') {
      expect(res.cashBalance).toBe(50000);
      expect(res.items.map((i) => i.status)).toEqual([
        'verified',
        'name_mismatch',
        'quote_missing',
        'invalid_code',
      ]);
      expect(res.items[0].verifiedName).toBe('乐鑫科技');
      expect(res.items[1].warning).toContain('贵州茅台');
      expect(res.warnings).toEqual(['示例提示']);
    }
  });

  it('orchestrates context/note suggestions and prompt crafting in assistForm', async () => {
    const fetchQuotes = jest.fn().mockResolvedValue({
      quotes: new Map([
        [
          'SH688018',
          {
            symbol: 'SH688018',
            exchange: 'SH',
            code: '688018',
            name: '乐鑫科技',
            price: 170,
            provider: 'eastmoney',
          },
        ],
      ]),
      providersUsed: ['eastmoney'],
      missingSymbols: [],
    });
    const suggestPortfolioContextAndNotes = jest.fn().mockResolvedValue({
      privateContext: '聚焦 AIoT 与半导体景气度',
      holdingNotes: [
        {
          symbol: 'SH688018',
          code: '688018',
          note: '关注芯片毛利率与新品放量',
        },
      ],
      usedModel: 'deepseek-v4-flash',
    });
    const craftAnalysisPrompt = jest.fn().mockResolvedValue({
      prompt: '请按极简 300 字输出复盘',
      summary: '已切换为极简风格',
      usedModel: 'deepseek-v4-flash',
    });

    const { service } = buildService({
      fetchQuotes,
      suggestPortfolioContextAndNotes,
      craftAnalysisPrompt,
    });

    const ctxRes = await service.assistForm({
      scope: 'context',
      taskName: '每日持股仓位复盘',
      portfolio: { holdings: [{ code: '688018', shares: 1000 }] },
    });
    expect(ctxRes).toEqual({
      scope: 'context',
      privateContext: '聚焦 AIoT 与半导体景气度',
      holdingNotes: [
        {
          symbol: 'SH688018',
          code: '688018',
          name: '乐鑫科技',
          note: '关注芯片毛利率与新品放量',
        },
      ],
      usedModel: 'deepseek-v4-flash',
    });

    const promptRes = await service.assistForm({
      scope: 'prompt',
      style: 'concise',
      hasPortfolio: true,
      holdingNames: ['乐鑫科技'],
      hasHotSources: true,
      hasWebSearch: true,
      includePreviousSummary: false,
    });
    expect(promptRes).toEqual({
      scope: 'prompt',
      prompt: '请按极简 300 字输出复盘',
      summary: '已切换为极简风格',
      usedModel: 'deepseek-v4-flash',
    });
  });

  it('returns portfolio history and verifies AI-parsed trades', async () => {
    const listPortfolioHistory = jest.fn().mockResolvedValue([
      {
        date: '2026-12-25',
        runId: 'r1',
        trigger: 'cron',
        fetchedAt: '2026-12-25T08:30:00.000Z',
        totalAssetValue: 200000,
      },
    ]);
    const parseTradeText = jest.fn().mockResolvedValue({
      trades: [
        {
          action: 'sell',
          code: '688018',
          name: '乐鑫科技',
          shares: 200,
          price: 158,
          date: '2026-12-25',
        },
      ],
      warnings: [],
      usedModel: 'deepseek-v4-flash',
    });
    const fetchQuotes = jest.fn().mockResolvedValue({
      quotes: new Map([
        [
          'SH688018',
          {
            symbol: 'SH688018',
            exchange: 'SH',
            code: '688018',
            name: '乐鑫科技',
            price: 157.8,
            provider: 'eastmoney',
          },
        ],
      ]),
      providersUsed: ['eastmoney'],
      missingSymbols: [],
    });

    const { service } = buildService({
      findById: jest.fn().mockResolvedValue({
        _id: 'ct-1',
        schedule: { timezone: 'Asia/Shanghai' },
      }),
      listPortfolioHistory,
      parseTradeText,
      fetchQuotes,
    });

    const history = await service.getPortfolioHistory('ct-1');
    expect(history.points).toHaveLength(1);
    expect(history.points[0].totalAssetValue).toBe(200000);

    const tradeRes = await service.assistForm({
      scope: 'trade',
      rawText: '今天158卖了200股乐鑫科技',
      portfolio: { holdings: [{ code: '688018', shares: 1000 }] },
    });
    expect(tradeRes.scope).toBe('trade');
    if (tradeRes.scope === 'trade') {
      expect(tradeRes.trades[0]).toMatchObject({
        action: 'sell',
        symbol: 'SH688018',
        verifiedName: '乐鑫科技',
        shares: 200,
        price: 158,
      });
    }
  });
});

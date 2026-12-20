import { BadRequestException, Logger } from '@nestjs/common';
import { DailyBriefService } from './daily-brief.service';

describe('DailyBriefService stock ranking', () => {
  const getStockRanking = jest.fn();
  const cacheGet = jest.fn();
  const cacheSet = jest.fn();
  const cacheDelByPattern = jest.fn();
  let service: DailyBriefService;

  beforeEach(() => {
    getStockRanking.mockReset();
    cacheGet.mockReset().mockResolvedValue(null);
    cacheSet.mockReset().mockResolvedValue(undefined);
    cacheDelByPattern.mockReset().mockResolvedValue(undefined);
    service = new DailyBriefService(
      { stockRankingCacheTtl: 43200 } as never,
      { getStockRanking } as never,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
      {
        get: cacheGet,
        set: cacheSet,
        delByPattern: cacheDelByPattern,
      } as never,
    );
  });

  it('adds sequential ranks and applies the default limit', async () => {
    getStockRanking.mockResolvedValue({
      totalBriefs: 3,
      uniqueStocks: 2,
      totalAppearances: 5,
      rankings: [
        {
          company: '股票甲',
          code: '000001',
          appearanceCount: 3,
          briefCount: 2,
          firstAppearedDate: '2026-07-01',
          lastAppearedDate: '2026-07-03',
        },
        {
          company: '股票乙',
          code: '000002',
          appearanceCount: 2,
          briefCount: 2,
          firstAppearedDate: '2026-07-02',
          lastAppearedDate: '2026-07-03',
        },
      ],
    });

    const result = await service.getStockRanking({ period: 'daily' });

    expect(getStockRanking).toHaveBeenCalledWith({
      period: 'daily',
      limit: 50,
    });
    expect(result.filters).toEqual({
      period: 'daily',
      startDate: null,
      endDate: null,
      limit: 50,
    });
    expect(result.summary).toEqual({
      briefCount: 3,
      uniqueStockCount: 2,
      totalAppearances: 5,
    });
    expect(result.rankings.map((item) => item.rank)).toEqual([1, 2]);
    expect(cacheSet).toHaveBeenCalledWith(
      expect.stringContaining('daily-brief:statistics:stocks:'),
      expect.objectContaining({ data: result }),
      43200,
    );
  });

  it('returns a cached response without querying MongoDB', async () => {
    const cachedResponse = {
      filters: {
        period: 'daily',
        startDate: null,
        endDate: null,
        limit: 20,
      },
      summary: {
        briefCount: 1,
        uniqueStockCount: 1,
        totalAppearances: 1,
      },
      rankings: [],
    };
    cacheGet.mockResolvedValue({
      data: cachedResponse,
      updateTime: '2026-07-19T00:00:00.000Z',
    });

    await expect(
      service.getStockRanking({ period: 'daily', limit: 20 }),
    ).resolves.toEqual(cachedResponse);
    expect(getStockRanking).not.toHaveBeenCalled();
    expect(cacheSet).not.toHaveBeenCalled();
  });

  it('rejects a reversed date range before querying MongoDB', async () => {
    await expect(
      service.getStockRanking({
        startDate: '2026-07-18',
        endDate: '2026-07-01',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(getStockRanking).not.toHaveBeenCalled();
  });
});

describe('DailyBriefService generateBrief', () => {
  const findByDate = jest.fn();
  const claimGeneration = jest.fn();
  const heartbeatGeneration = jest.fn();
  const markSuccess = jest.fn();
  const markFailed = jest.fn();
  const saveHotItems = jest.fn();
  const getDataByTimeRange = jest.fn();
  const getHotList = jest.fn();
  const analyzeDailyBrief = jest.fn();
  const search = jest.fn();
  const cacheDelByPattern = jest.fn();
  const cacheGet = jest.fn();
  const cacheSet = jest.fn();
  let config: Record<string, unknown>;
  let runtimeParams: {
    sources: string[];
    topItemsPerSource: number;
    maxTopics: number;
    aiModel: string;
    openaiBaseUrl: string;
    openaiApiKey: string;
    aiMaxRetries: number;
  };
  let service: DailyBriefService;

  const buildItems = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, index) => ({
      title: `${prefix}-标题-${index}`,
      desc: `${prefix}-描述-${index}`,
      hot: 100 - index,
      url: `https://example.com/${prefix}/${index}`,
      mobileUrl: `https://m.example.com/${prefix}/${index}`,
      timestamp: 1700000000000 - index * 1000,
    }));

  beforeEach(() => {
    // 一次生成会在入口捕获这份只读快照，以下字段都从它读取。
    runtimeParams = {
      // 默认有 3 个源，用来验证条目上限按请求的源数而不是配置算
      sources: ['cls', 'eastmoney', 'gelonghui'],
      topItemsPerSource: 2,
      maxTopics: 12,
      aiModel: 'snapshot-model',
      openaiBaseUrl: 'https://api.openai.com/snapshot/v1',
      openaiApiKey: 'sk-snapshot',
      aiMaxRetries: 1,
    };
    config = {
      timezone: 'Asia/Shanghai',
      lookbackHours: 24,
      sourceConcurrency: 3,
      searchConcurrency: 3,
      searchProviders: ['tavily', 'deepseek'],
      generatingTimeoutMinutes: 30,
      captureRuntimeParams: () => ({
        ...runtimeParams,
        sources: [...runtimeParams.sources],
      }),
      isRuntimeReady: () => true,
    };
    findByDate.mockReset().mockResolvedValue(null);
    claimGeneration.mockReset().mockResolvedValue(true);
    heartbeatGeneration.mockReset().mockResolvedValue(undefined);
    markSuccess
      .mockReset()
      .mockImplementation((briefDate: string) =>
        Promise.resolve({ briefDate, status: 'success' }),
      );
    markFailed.mockReset().mockResolvedValue(undefined);
    saveHotItems.mockReset().mockResolvedValue(0);
    getDataByTimeRange.mockReset().mockResolvedValue([]);
    getHotList.mockReset().mockResolvedValue({ success: false, items: [] });
    analyzeDailyBrief.mockReset().mockResolvedValue({
      summary: '结论',
      highlights: [],
      topics: [],
      risks: [],
      followUpSignals: [],
      markdown: '# 每日简报',
    });
    search.mockReset().mockResolvedValue({ provider: null, results: [] });
    cacheDelByPattern.mockReset().mockResolvedValue(undefined);
    cacheGet.mockReset().mockResolvedValue(null);
    cacheSet.mockReset().mockResolvedValue(undefined);

    service = new DailyBriefService(
      config as never,
      {
        findByDate,
        claimGeneration,
        heartbeatGeneration,
        markSuccess,
        markFailed,
      } as never,
      { saveHotItems, getDataByTimeRange } as never,
      { execute: getHotList } as never,
      { analyzeDailyBrief } as never,
      { search } as never,
      {
        get: cacheGet,
        set: cacheSet,
        delByPattern: cacheDelByPattern,
      } as never,
    );
  });

  it('caps input items by the requested source count, not the configured one', async () => {
    // 配置里默认有 3 个源，这里只请求 1 个：上限应为 1 * 2 = 2
    getHotList.mockResolvedValue({
      success: true,
      items: buildItems('fetched', 5),
    });
    getDataByTimeRange.mockResolvedValue(buildItems('history', 5));

    await service.generateBrief({ sources: ['cls'], force: true });

    expect(analyzeDailyBrief).toHaveBeenCalledTimes(1);
    const { items, sources } = analyzeDailyBrief.mock.calls[0][0] as {
      items: unknown[];
      sources: string[];
    };
    expect(sources).toEqual(['cls']);
    expect(items).toHaveLength(2);
    // 模型与重试次数来自入口捕获的运行时快照，不是 getModel()
    expect(analyzeDailyBrief.mock.calls[0][1]).toEqual({
      model: 'snapshot-model',
      baseUrl: 'https://api.openai.com/snapshot/v1',
      apiKey: 'sk-snapshot',
      maxRetries: 1,
    });
  });

  it('pushes the per-source limit down to the history query', async () => {
    // 不下推 limit 的话，回看窗口会把该来源窗口内的全部文档读进内存再丢掉
    getHotList.mockResolvedValue({ success: true, items: buildItems('f', 1) });
    getDataByTimeRange.mockResolvedValue(buildItems('history', 1));

    await service.generateBrief({ sources: ['cls'], force: true });

    expect(getDataByTimeRange).toHaveBeenCalledTimes(1);
    const [source, , , limit] = getDataByTimeRange.mock.calls[0] as [
      string,
      number,
      number,
      number,
    ];
    expect(source).toBe('cls');
    // config.topItemsPerSource = 2
    expect(limit).toBe(2);
  });

  it('logs why a configured source contributed no fresh items', async () => {
    // 被调度器禁用时简报只剩历史条目，不能静默退化。
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    getHotList.mockResolvedValue({
      success: false,
      error: "Source 'cls' is disabled",
      items: [],
    });
    getDataByTimeRange.mockResolvedValue(buildItems('history', 1));

    await service.generateBrief({ sources: ['cls'], force: true });

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(
        "Brief source cls contributed no fresh items: Source 'cls' is disabled",
      ),
    );
    warn.mockRestore();
  });

  it('interleaves sources and searches a shared title only once', async () => {
    getHotList.mockImplementation((source: string) =>
      Promise.resolve({
        success: true,
        items:
          source === 'cls'
            ? buildItems('cls', 4)
            : [
                {
                  ...buildItems('eastmoney', 1)[0],
                  title: 'cls-标题-0',
                },
              ],
      }),
    );

    await service.generateBrief({ sources: ['cls', 'eastmoney'], force: true });

    const items = analyzeDailyBrief.mock.calls[0][0].items as Array<{
      source: string;
    }>;
    expect(items.map((item) => item.source)).toEqual([
      'cls',
      'eastmoney',
      'cls',
    ]);
    expect(search).toHaveBeenCalledTimes(2);
  });

  it('records the actual search provider and caches its results', async () => {
    getHotList.mockResolvedValue({
      success: true,
      items: buildItems('fetched', 1),
    });
    search.mockResolvedValue({
      provider: 'deepseek',
      results: [{ title: '证据', url: 'https://example.com/evidence' }],
    });

    await service.generateBrief({ sources: ['cls'], force: true });

    expect(markSuccess).toHaveBeenCalledWith(
      expect.any(String),
      'daily',
      expect.any(String),
      expect.objectContaining({
        tavilyUsed: false,
        model: 'snapshot-model',
        searchProvidersUsed: ['deepseek'],
        searchEvidence: [expect.objectContaining({ provider: 'deepseek' })],
      }),
    );
    expect(cacheSet).toHaveBeenCalledWith(
      expect.stringContaining('daily-brief:search:v2:'),
      expect.objectContaining({
        data: expect.objectContaining({ provider: 'deepseek' }),
      }),
      3600,
    );
  });

  it('rejects a concurrent request while a fresh generation is in flight', async () => {
    findByDate.mockResolvedValue({
      status: 'generating',
      updatedAt: new Date(),
    });
    claimGeneration.mockResolvedValue(false);

    await expect(service.generateBrief({})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(analyzeDailyBrief).not.toHaveBeenCalled();
  });

  it('regenerates when a generating brief is older than the staleness timeout', async () => {
    findByDate.mockResolvedValue({
      status: 'generating',
      updatedAt: new Date(Date.now() - 31 * 60000),
    });
    getHotList.mockResolvedValue({
      success: true,
      items: buildItems('fetched', 2),
    });

    await expect(service.generateBrief({})).resolves.toEqual({
      briefDate: expect.any(String),
      status: 'success',
    });
    expect(claimGeneration).toHaveBeenCalledTimes(1);
    expect(analyzeDailyBrief).toHaveBeenCalledTimes(1);
  });

  it('treats a generating brief with no updatedAt as stale', async () => {
    findByDate.mockResolvedValue({ status: 'generating' });
    getHotList.mockResolvedValue({
      success: true,
      items: buildItems('fetched', 2),
    });

    await service.generateBrief({});

    expect(analyzeDailyBrief).toHaveBeenCalledTimes(1);
  });

  it('honours a custom staleness timeout', async () => {
    config.generatingTimeoutMinutes = 120;
    findByDate.mockResolvedValue({
      status: 'generating',
      updatedAt: new Date(Date.now() - 31 * 60000),
    });
    claimGeneration.mockResolvedValue(false);

    await expect(service.generateBrief({})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(claimGeneration.mock.calls[0][0].staleBefore).toEqual(
      expect.any(Date),
    );
  });

  it('keeps the captured model and address when runtime settings change during generation', async () => {
    // 配置对象上残留的旧值不能被读：同一次生成里认领、请求与落库必须同一个模型。
    config.model = 'stale-config-model';
    runtimeParams.aiModel = 'snapshot-model';
    runtimeParams.aiMaxRetries = 0;
    getHotList.mockResolvedValue({
      success: true,
      items: buildItems('fetched', 2),
    });

    const generation = service.generateBrief({ force: true });
    runtimeParams.openaiBaseUrl = 'https://api.openai.com/updated/v1';
    await generation;

    expect(claimGeneration.mock.calls[0][0]).toMatchObject({
      model: 'snapshot-model',
    });
    expect(analyzeDailyBrief.mock.calls[0][1]).toEqual({
      model: 'snapshot-model',
      baseUrl: 'https://api.openai.com/snapshot/v1',
      apiKey: 'sk-snapshot',
      maxRetries: 0,
    });
    expect(markSuccess).toHaveBeenCalledWith(
      expect.any(String),
      'daily',
      expect.any(String),
      expect.objectContaining({ model: 'snapshot-model' }),
    );
  });

  it('marks the brief failed when analysis throws', async () => {
    getHotList.mockResolvedValue({
      success: true,
      items: buildItems('fetched', 2),
    });
    analyzeDailyBrief.mockRejectedValue(new Error('AI exploded'));

    await expect(service.generateBrief({ force: true })).rejects.toThrow(
      'AI exploded',
    );
    expect(markFailed).toHaveBeenCalledWith(
      expect.any(String),
      'daily',
      expect.any(String),
      'AI exploded',
    );
  });
});

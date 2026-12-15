import { DailyBriefConfigService } from './daily-brief.config';

describe('DailyBriefConfigService', () => {
  // 只有不可在线修改的键走 ConfigService.getOrThrow。
  const defaultValues: Record<string, unknown> = {
    BRIEF_ENABLED: false,
    BRIEF_CRON_EXPRESSION: '0 12 * * *',
    BRIEF_TIMEZONE: 'Asia/Shanghai',
    BRIEF_LOOKBACK_HOURS: 24,
    BRIEF_STOCK_RANKING_CACHE_TTL: 43200,
    BRIEF_GENERATING_TIMEOUT_MINUTES: 30,
    BRIEF_SOURCE_CONCURRENCY: 3,
    BRIEF_SEARCH_CONCURRENCY: 3,
    BRIEF_SEARCH_PROVIDERS: 'tavily, deepseek',
    AI_TIMEOUT_MS: 120000,
    TAVILY_API_KEY: '',
    TAVILY_MAX_RESULTS: 5,
    TAVILY_TIMEOUT_MS: 10000,
    DEEPSEEK_SEARCH_API_KEY: '',
    DEEPSEEK_SEARCH_MAX_RESULTS: 5,
    DEEPSEEK_SEARCH_TIMEOUT_MS: 10000,
  };
  let values: Record<string, unknown>;

  // 可在线修改的键由运行时快照提供，类型已是数组 / 数字 / 字符串。
  let runtimeValues: Record<string, unknown>;

  const getOrThrow = jest.fn((key: string) => {
    if (!(key in values)) {
      throw new TypeError(`Configuration key "${key}" does not exist`);
    }
    return values[key];
  });
  const runtimeGet = jest.fn((key: string) => {
    if (!(key in runtimeValues)) {
      throw new TypeError(`Runtime setting "${key}" is not available`);
    }
    return runtimeValues[key];
  });
  const isRuntimeReady = jest.fn(() => true);
  const runtimeSettings = {
    get: runtimeGet,
    resolveOpenAiBaseUrl: jest.fn(() => 'https://api.openai.com/v1'),
    isReady: isRuntimeReady,
  };

  const buildConfig = () =>
    new DailyBriefConfigService(
      { getOrThrow } as never,
      runtimeSettings as never,
    );

  beforeEach(() => {
    values = { ...defaultValues };
    runtimeValues = {
      BRIEF_SOURCES: ['cls', 'eastmoney', 'gelonghui'],
      BRIEF_TOP_ITEMS_PER_SOURCE: 10,
      BRIEF_MAX_TOPICS: 12,
      AI_MODEL: 'deepseek-v4-flash',
      OPENAI_API_BASE_URL: 'https://api.openai.com/v1',
      OPENAI_API_KEY: 'sk-test',
      AI_MAX_RETRIES: 0,
    };
    getOrThrow.mockClear();
    runtimeGet.mockClear();
    isRuntimeReady.mockReset().mockReturnValue(true);
  });

  it('exposes every non-editable daily brief setting through getOrThrow', () => {
    const config = buildConfig();

    expect(config.enabled).toBe(false);
    expect(config.cronExpression).toBe('0 12 * * *');
    expect(config.timezone).toBe('Asia/Shanghai');
    expect(config.lookbackHours).toBe(24);
    expect(config.stockRankingCacheTtl).toBe(43200);
    expect(config.generatingTimeoutMinutes).toBe(30);
    expect(config.sourceConcurrency).toBe(3);
    expect(config.searchConcurrency).toBe(3);
    expect(config.searchProviders).toEqual(['tavily', 'deepseek']);
    expect(config.aiTimeoutMs).toBe(120000);
    expect(config.tavilyMaxResults).toBe(5);
    expect(config.tavilyTimeoutMs).toBe(10000);
    expect(config.deepseekSearchMaxResults).toBe(5);
    expect(config.deepseekSearchTimeoutMs).toBe(10000);

    // 可编辑键不能再从启动配置读：否则「继承启动值」与覆盖值会混在一起。
    const requestedKeys = getOrThrow.mock.calls.map(([key]) => key);
    expect(requestedKeys).not.toEqual(
      expect.arrayContaining([
        'BRIEF_SOURCES',
        'BRIEF_TOP_ITEMS_PER_SOURCE',
        'BRIEF_MAX_TOPICS',
        'AI_MODEL',
        'OPENAI_API_KEY',
        'AI_MAX_RETRIES',
      ]),
    );
  });

  it('reads the editable settings from the runtime snapshot', () => {
    const config = buildConfig();

    expect(config.sources).toEqual(['cls', 'eastmoney', 'gelonghui']);
    expect(config.topItemsPerSource).toBe(10);
    expect(config.maxTopics).toBe(12);
    expect(config.aiModel).toBe('deepseek-v4-flash');
    expect(config.openaiApiKey).toBe('sk-test');
    expect(config.aiMaxRetries).toBe(0);
    expect(runtimeGet.mock.calls.map(([key]) => key)).toEqual([
      'BRIEF_SOURCES',
      'BRIEF_TOP_ITEMS_PER_SOURCE',
      'BRIEF_MAX_TOPICS',
      'AI_MODEL',
      'OPENAI_API_KEY',
      'AI_MAX_RETRIES',
    ]);
  });

  it('follows the runtime snapshot instead of the startup values', () => {
    runtimeValues.BRIEF_SOURCES = ['jin10', 'yicai'];
    runtimeValues.BRIEF_TOP_ITEMS_PER_SOURCE = 7;
    runtimeValues.BRIEF_MAX_TOPICS = 9;
    runtimeValues.AI_MODEL = 'runtime-model';
    runtimeValues.AI_MAX_RETRIES = 3;
    const config = buildConfig();

    expect(config.sources).toEqual(['jin10', 'yicai']);
    expect(config.topItemsPerSource).toBe(7);
    expect(config.maxTopics).toBe(9);
    expect(config.aiModel).toBe('runtime-model');
    expect(config.aiMaxRetries).toBe(3);
  });

  it('keeps 0 for AI_MAX_RETRIES instead of falling back to a default', () => {
    runtimeValues.AI_MAX_RETRIES = 0;
    const config = buildConfig();

    expect(config.aiMaxRetries).toBe(0);
  });

  it('captures all seven runtime parameters in one call', () => {
    runtimeValues.BRIEF_SOURCES = ['cls', 'jin10'];
    runtimeValues.BRIEF_TOP_ITEMS_PER_SOURCE = 4;
    runtimeValues.BRIEF_MAX_TOPICS = 6;
    runtimeValues.AI_MODEL = 'snapshot-model';
    runtimeValues.OPENAI_API_KEY = 'sk-snapshot';
    runtimeValues.AI_MAX_RETRIES = 1;
    const config = buildConfig();

    expect(config.captureRuntimeParams()).toEqual({
      sources: ['cls', 'jin10'],
      topItemsPerSource: 4,
      maxTopics: 6,
      aiModel: 'snapshot-model',
      openaiBaseUrl: 'https://api.openai.com/v1',
      openaiApiKey: 'sk-snapshot',
      aiMaxRetries: 1,
    });
    // 一次拿齐，避免生成过程中多次读快照拿到不同版本。
    expect(runtimeGet).toHaveBeenCalledTimes(7);
  });

  it('reports runtime readiness', () => {
    const config = buildConfig();

    expect(config.isRuntimeReady()).toBe(true);
    isRuntimeReady.mockReturnValue(false);
    expect(config.isRuntimeReady()).toBe(false);
  });

  it('uses the validated model endpoint from runtime settings', () => {
    const config = buildConfig();
    expect(config.resolveOpenAiBaseUrl('')).toBe('https://api.openai.com/v1');
    expect(runtimeSettings.resolveOpenAiBaseUrl).toHaveBeenCalledWith('');
  });

  it('reports whether Tavily is configured', () => {
    const config = buildConfig();
    expect(config.tavilyConfigured).toBe(false);

    values.TAVILY_API_KEY = 'tvly-test';
    expect(config.tavilyConfigured).toBe(true);
  });

  it('reports whether DeepSeek search is configured', () => {
    const config = buildConfig();
    expect(config.deepseekSearchConfigured).toBe(false);

    values.DEEPSEEK_SEARCH_API_KEY = 'sk-test';
    expect(config.deepseekSearchConfigured).toBe(true);
  });

  it('throws when a key is missing from configuration.ts', () => {
    delete values.BRIEF_TIMEZONE;
    const config = buildConfig();
    expect(() => config.timezone).toThrow(/does not exist/);
  });
});

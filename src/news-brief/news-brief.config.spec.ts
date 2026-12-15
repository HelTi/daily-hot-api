import { NewsBriefConfigService } from './news-brief.config';
import { NEWS_CATEGORY_PROFILES } from './categories/news-category.registry';

describe('NewsBriefConfigService', () => {
  // 只有不可在线修改的键走 ConfigService.getOrThrow。
  const defaultValues: Record<string, unknown> = {
    NEWS_BRIEF_ENABLED: false,
    NEWS_BRIEF_CRON_EXPRESSION: '30 8 * * *',
    NEWS_BRIEF_TIMEZONE: 'Asia/Shanghai',
    NEWS_BRIEF_LOOKBACK_HOURS: 24,
    NEWS_BRIEF_MAX_CANDIDATES: 40,
    NEWS_BRIEF_SOURCE_CONCURRENCY: 3,
    NEWS_BRIEF_CATEGORY_CONCURRENCY: 1,
    NEWS_BRIEF_GENERATING_TIMEOUT_MINUTES: 30,
    NEWS_BRIEF_MANUAL_GENERATE_ENABLED: false,
    NEWS_BRIEF_SEARCH_ENABLED: false,
    NEWS_BRIEF_SEARCH_MAX_QUERIES: 6,
    NEWS_BRIEF_SEARCH_CONCURRENCY: 3,
    NEWS_BRIEF_SEARCH_QUERY_MAX_CHARS: 2000,
    NEWS_BRIEF_SEARCH_PROVIDERS: 'tavily, deepseek',
    AI_TIMEOUT_MS: 120000,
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
    new NewsBriefConfigService(
      { getOrThrow } as never,
      runtimeSettings as never,
    );

  beforeEach(() => {
    values = { ...defaultValues };
    runtimeValues = {
      NEWS_BRIEF_CATEGORIES: ['finance', 'general', 'tech'],
      NEWS_BRIEF_TOP_ITEMS_PER_SOURCE: 8,
      NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY: 8,
      AI_MODEL: 'deepseek-v4-flash',
      OPENAI_API_BASE_URL: 'https://api.openai.com/v1',
      OPENAI_API_KEY: 'sk-test',
      AI_MAX_RETRIES: 2,
    };
    getOrThrow.mockClear();
    runtimeGet.mockClear();
    isRuntimeReady.mockReset().mockReturnValue(true);
  });

  it('exposes every non-editable news brief setting through getOrThrow', () => {
    const config = buildConfig();

    expect(config.enabled).toBe(false);
    expect(config.cronExpression).toBe('30 8 * * *');
    expect(config.timezone).toBe('Asia/Shanghai');
    expect(config.lookbackHours).toBe(24);
    expect(config.maxCandidates).toBe(40);
    expect(config.sourceConcurrency).toBe(3);
    expect(config.categoryConcurrency).toBe(1);
    expect(config.generatingTimeoutMinutes).toBe(30);
    expect(config.manualGenerateEnabled).toBe(false);
    expect(config.searchEnabled).toBe(false);
    expect(config.searchMaxQueries).toBe(6);
    expect(config.searchConcurrency).toBe(3);
    expect(config.searchQueryMaxChars).toBe(2000);
    expect(config.searchProviders).toEqual(['tavily', 'deepseek']);
    expect(config.aiTimeoutMs).toBe(120000);
    expect(config.openaiApiKey).toBe('sk-test');

    const requestedKeys = getOrThrow.mock.calls.map(([key]) => key);
    expect(requestedKeys).toEqual(
      expect.arrayContaining([
        'NEWS_BRIEF_ENABLED',
        'NEWS_BRIEF_CRON_EXPRESSION',
        'NEWS_BRIEF_TIMEZONE',
        'NEWS_BRIEF_LOOKBACK_HOURS',
        'NEWS_BRIEF_MAX_CANDIDATES',
        'NEWS_BRIEF_SOURCE_CONCURRENCY',
        'NEWS_BRIEF_CATEGORY_CONCURRENCY',
        'NEWS_BRIEF_GENERATING_TIMEOUT_MINUTES',
        'NEWS_BRIEF_MANUAL_GENERATE_ENABLED',
        'NEWS_BRIEF_SEARCH_ENABLED',
        'NEWS_BRIEF_SEARCH_MAX_QUERIES',
        'NEWS_BRIEF_SEARCH_CONCURRENCY',
        'NEWS_BRIEF_SEARCH_QUERY_MAX_CHARS',
        'NEWS_BRIEF_SEARCH_PROVIDERS',
        'AI_TIMEOUT_MS',
      ]),
    );
    // 可编辑键不能再从启动配置读。
    expect(requestedKeys).not.toEqual(
      expect.arrayContaining([
        'NEWS_BRIEF_CATEGORIES',
        'NEWS_BRIEF_TOP_ITEMS_PER_SOURCE',
        'NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY',
        'AI_MODEL',
        'OPENAI_API_KEY',
        'AI_MAX_RETRIES',
      ]),
    );
  });

  it('reads the editable settings from the runtime snapshot', () => {
    const config = buildConfig();

    expect(config.categoryCodes).toEqual(['finance', 'general', 'tech']);
    expect(config.topItemsPerSource).toBe(8);
    expect(config.maxItemsPerCategory).toBe(8);
    expect(config.aiModel).toBe('deepseek-v4-flash');
    expect(config.openaiApiKey).toBe('sk-test');
    expect(config.aiMaxRetries).toBe(2);
    expect(runtimeGet.mock.calls.map(([key]) => key)).toEqual([
      'NEWS_BRIEF_CATEGORIES',
      'NEWS_BRIEF_TOP_ITEMS_PER_SOURCE',
      'NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY',
      'AI_MODEL',
      'OPENAI_API_KEY',
      'AI_MAX_RETRIES',
    ]);
  });

  it('follows the runtime snapshot instead of the startup values', () => {
    runtimeValues.NEWS_BRIEF_CATEGORIES = ['tech'];
    runtimeValues.NEWS_BRIEF_TOP_ITEMS_PER_SOURCE = 5;
    runtimeValues.NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY = 4;
    runtimeValues.AI_MODEL = 'runtime-model';
    runtimeValues.AI_MAX_RETRIES = 0;
    const config = buildConfig();

    expect(config.categoryCodes).toEqual(['tech']);
    expect(config.topItemsPerSource).toBe(5);
    expect(config.maxItemsPerCategory).toBe(4);
    expect(config.aiModel).toBe('runtime-model');
    expect(config.aiMaxRetries).toBe(0);
  });

  it('resolves categories in runtime order and drops duplicates', () => {
    runtimeValues.NEWS_BRIEF_CATEGORIES = ['sports', 'tech', 'sports'];
    const config = buildConfig();

    expect(config.categories.map((profile) => profile.code)).toEqual([
      'sports',
      'tech',
    ]);
  });

  it('throws when the runtime snapshot contains an unknown category', () => {
    runtimeValues.NEWS_BRIEF_CATEGORIES = ['finance', 'auto'];
    const config = buildConfig();

    expect(() => config.categories).toThrow(/Unknown news brief category/);
  });

  it('keeps manual generation disabled by default', () => {
    // 产品要求前端不能触发生成接口：默认必须是 false，只能由运维显式开启
    const config = buildConfig();
    expect(config.manualGenerateEnabled).toBe(false);

    values.NEWS_BRIEF_MANUAL_GENERATE_ENABLED = true;
    expect(config.manualGenerateEnabled).toBe(true);
  });

  it('uses the validated model endpoint from runtime settings', () => {
    const config = buildConfig();
    expect(config.resolveOpenAiBaseUrl('')).toBe('https://api.openai.com/v1');
    expect(runtimeSettings.resolveOpenAiBaseUrl).toHaveBeenCalledWith('');
  });

  it('lists every registered category, including disabled ones', () => {
    runtimeValues.NEWS_BRIEF_CATEGORIES = ['finance'];
    const config = buildConfig();

    expect(config.knownCategories).toEqual(NEWS_CATEGORY_PROFILES);
    expect(config.knownCategories.map((profile) => profile.code)).toEqual([
      'finance',
      'general',
      'tech',
      'sports',
    ]);
  });

  it('exposes frontend-safe category summaries without prompt internals', () => {
    runtimeValues.NEWS_BRIEF_CATEGORIES = ['finance'];
    const config = buildConfig();

    const summaries = config.categorySummaries;

    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toEqual({
      code: 'finance',
      name: '财经',
      description: '货币政策、市场与公司事件、产业经济、宏观数据',
      sources: NEWS_CATEGORY_PROFILES[0].sources,
      maxItems: 8,
    });
    expect(summaries[0]).not.toHaveProperty('focus');
    expect(summaries[0]).not.toHaveProperty('search');
    expect(config.toCategorySummary(NEWS_CATEGORY_PROFILES[1])).toEqual(
      expect.objectContaining({ code: 'general' }),
    );
  });

  it('parses the ordered search provider list', () => {
    const config = buildConfig();
    expect(config.searchProviders).toEqual(['tavily', 'deepseek']);

    values.NEWS_BRIEF_SEARCH_PROVIDERS = '';
    expect(config.searchProviders).toEqual([]);
  });

  it('reports search enhancement state from configuration', () => {
    const config = buildConfig();
    expect(config.searchEnabled).toBe(false);

    values.NEWS_BRIEF_SEARCH_ENABLED = true;
    expect(config.searchEnabled).toBe(true);
  });

  it('captures all seven runtime parameters in one call', () => {
    runtimeValues.NEWS_BRIEF_CATEGORIES = ['tech', 'sports'];
    runtimeValues.NEWS_BRIEF_TOP_ITEMS_PER_SOURCE = 4;
    runtimeValues.NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY = 6;
    runtimeValues.AI_MODEL = 'snapshot-model';
    runtimeValues.OPENAI_API_KEY = 'sk-snapshot';
    runtimeValues.AI_MAX_RETRIES = 1;
    const config = buildConfig();

    expect(config.captureRuntimeParams()).toEqual({
      categories: ['tech', 'sports'],
      topItemsPerSource: 4,
      maxItemsPerCategory: 6,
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

  it('throws when a key is missing from configuration.ts', () => {
    delete values.NEWS_BRIEF_TIMEZONE;
    const config = buildConfig();
    expect(() => config.timezone).toThrow(/does not exist/);
  });
});

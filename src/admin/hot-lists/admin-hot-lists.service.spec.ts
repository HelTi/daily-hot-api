import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type OpenAI from 'openai';
import type { CacheService } from '../../cache/cache.service';
import type { DeepseekSearchClient } from '../../daily-brief/clients/deepseek-search.client';
import type { TavilySearchClient } from '../../daily-brief/clients/tavily-search.client';
import type { DailyBriefConfigService } from '../../daily-brief/daily-brief.config';
import type { HotListsService } from '../../host-lists/hot-lists.service';
import type { RuntimeSettingsService } from '../../runtime-settings/runtime-settings.service';
import { AdminHotListsService } from './admin-hot-lists.service';

interface HarnessOptions {
  blockedSources?: string[];
  openaiApiKey?: string;
  aiModel?: string;
  openaiBaseUrl?: string;
  searchProviders?: Array<'tavily' | 'deepseek'>;
  tavilyConfigured?: boolean;
  tavilySearch?: () => Promise<
    Array<{ title: string; url: string; content: string; score?: number }>
  >;
  deepseekConfigured?: boolean;
  cachedValue?: unknown;
  hotListResult?: Partial<{
    name: string;
    title: string;
    type: string;
    description: string;
    link: string;
    total: number;
    data: Array<{
      id: string | number;
      title: string;
      desc?: string;
      cover?: string;
      author?: string;
      hot?: number | string;
      timestamp?: number;
      url: string;
      mobileUrl: string;
    }>;
    fromCache: boolean;
    updateTime: string;
    message: string;
    params: Record<string, { name: string; type: Record<string, string> }>;
  }>;
  aiCompletions?: Array<string | null>;
}

function createHarness(opts: HarnessOptions = {}) {
  const registeredSources = [
    {
      name: 'zhihu',
      title: '知乎',
      type: '热榜',
      link: 'https://www.zhihu.com/hot',
      description: '知乎热榜',
    },
    {
      name: 'bilibili',
      title: '哔哩哔哩',
      type: '热榜',
      link: 'https://www.bilibili.com/v/popular/rank/all',
    },
  ];

  const getHotListMock = jest.fn().mockResolvedValue({
    name: 'zhihu',
    title: '知乎',
    type: '热榜',
    link: 'https://www.zhihu.com/hot',
    total: 1,
    data: [
      {
        id: '101',
        title: '测试热点标题',
        desc: '测试描述',
        cover: 'https://example.com/a.jpg',
        hot: 19950000,
        timestamp: 1700000000000,
        url: 'https://www.zhihu.com/question/101',
        mobileUrl: 'https://www.zhihu.com/question/101',
      },
    ],
    fromCache: true,
    updateTime: '2026-12-14T12:00:00.000Z',
    ...(opts.hotListResult ?? {}),
  });

  const hotListsService = {
    getAllSources: jest.fn(() => registeredSources.map((s) => s.name)),
    getAllSourcesDetail: jest.fn(() => registeredSources),
    getSourceTitle: jest.fn(
      (name: string) =>
        registeredSources.find((s) => s.name === name)?.title ?? name,
    ),
    getHotList: getHotListMock,
  } as unknown as HotListsService;

  const runtimeSettings = {
    requireSnapshot: jest.fn(() => ({
      revision: 1,
      values: {
        NOT_ALLOWED_REFRESH_SOURCE: opts.blockedSources ?? ['bilibili'],
        AI_MODEL: opts.aiModel ?? 'deepseek-v4-flash',
        OPENAI_API_BASE_URL:
          opts.openaiBaseUrl ?? 'https://api.deepseek.com/v1',
        AI_MAX_RETRIES: 2,
      },
    })),
  } as unknown as RuntimeSettingsService;

  const dailyBriefConfig = {
    openaiApiKey: opts.openaiApiKey ?? 'sk-secret-key-should-never-leak',
    aiTimeoutMs: 30_000,
    searchProviders: opts.searchProviders ?? ['tavily', 'deepseek'],
    resolveOpenAiBaseUrl: jest.fn(
      (value: string) => value || 'https://api.deepseek.com/v1',
    ),
  } as unknown as DailyBriefConfigService;

  const cacheGetMock = jest.fn().mockResolvedValue(opts.cachedValue ?? null);
  const cacheSetMock = jest.fn().mockResolvedValue(undefined);
  const cacheService = {
    get: cacheGetMock,
    set: cacheSetMock,
  } as unknown as CacheService;

  const tavily = {
    name: 'tavily',
    isConfigured: jest.fn(() => opts.tavilyConfigured ?? false),
    search: jest.fn(
      opts.tavilySearch ??
        (() =>
          Promise.resolve([
            {
              title: '权威报道',
              url: 'https://news.example.com/1',
              content: '详细背景事实',
            },
            {
              title: '非法协议链接',
              url: 'javascript:alert(1)',
              content: '应被过滤',
            },
          ])),
    ),
  } as unknown as TavilySearchClient;

  const deepseek = {
    name: 'deepseek',
    isConfigured: jest.fn(() => opts.deepseekConfigured ?? false),
    search: jest.fn().mockResolvedValue([]),
  } as unknown as DeepseekSearchClient;

  const completionQueue = [
    ...(opts.aiCompletions ?? [
      JSON.stringify({
        summary: '事件核心一句话总结。',
        background: '相关背景说明。',
        keyPoints: ['要点一', '要点二'],
        impact: '影响分析。',
        tags: ['社会', '热点'],
        references: [
          { title: '模型编造链接', url: 'https://fake.example.com' },
        ],
      }),
    ]),
  ];

  const createChatCompletionMock = jest.fn(() =>
    Promise.resolve({
      choices: [
        {
          message: {
            content: completionQueue.shift() ?? null,
          },
        },
      ],
    }),
  );

  class TestableAdminHotListsService extends AdminHotListsService {
    protected override createOpenAiClient(): OpenAI {
      return {
        chat: {
          completions: {
            create: createChatCompletionMock,
          },
        },
      } as unknown as OpenAI;
    }
  }

  const service = new TestableAdminHotListsService(
    hotListsService,
    runtimeSettings,
    dailyBriefConfig,
    cacheService,
    tavily,
    deepseek,
  );

  return {
    service,
    getHotListMock,
    cacheGetMock,
    cacheSetMock,
    tavily,
    createChatCompletionMock,
  };
}

describe('AdminHotListsService', () => {
  describe('getSources', () => {
    it('返回平台列表、refreshBlocked 与 AI 可用性且不泄露密钥或接口地址', () => {
      const { service } = createHarness({
        blockedSources: ['bilibili'],
        tavilyConfigured: true,
        openaiBaseUrl: 'https://api.deepseek.com/secret-path',
      });

      const res = service.getSources();

      expect(res.sources).toEqual([
        expect.objectContaining({
          name: 'zhihu',
          title: '知乎',
          refreshBlocked: false,
        }),
        expect.objectContaining({
          name: 'bilibili',
          title: '哔哩哔哩',
          refreshBlocked: true,
        }),
      ]);
      expect(res.aiInterpret).toEqual({
        available: true,
        model: 'deepseek-v4-flash',
        searchAvailable: true,
      });

      const serialized = JSON.stringify(res);
      expect(serialized).not.toContain('sk-secret-key-should-never-leak');
      expect(serialized).not.toContain('secret-path');
    });
  });

  describe('getHotList', () => {
    it('未知来源抛出 404 NotFoundException', async () => {
      const { service } = createHarness();
      await expect(service.getHotList('unknown', {})).rejects.toThrow(
        NotFoundException,
      );
    });

    it('剥离空的 params 组并规范化 updateTime', async () => {
      const { service } = createHarness({
        hotListResult: {
          params: {
            type: { name: '热搜类别', type: {} },
          },
          updateTime: '0' as unknown as string,
        },
      });

      const res = await service.getHotList('zhihu', { noCache: true });

      expect(res.params).toBeUndefined();
      expect(res.refreshBlocked).toBe(false);
      expect(new Date(res.updateTime).toISOString()).toBe(res.updateTime);
    });

    it('保留非空 params 组并在禁止刷新来源时降级 noCache 为 false', async () => {
      const { service, getHotListMock } = createHarness({
        blockedSources: ['bilibili'],
        hotListResult: {
          name: 'bilibili',
          title: '哔哩哔哩',
          params: {
            type: {
              name: '排行榜分区',
              type: { '0': '全站', '188': '科技' },
            },
          },
        },
      });

      const res = await service.getHotList('bilibili', {
        noCache: true,
        type: '188',
        limit: '1',
      });

      expect(getHotListMock).toHaveBeenCalledWith(
        'bilibili',
        { limit: 1, type: '188' },
        false,
      );
      expect(res.refreshBlocked).toBe(true);
      expect(res.params).toEqual({
        type: {
          name: '排行榜分区',
          options: { '0': '全站', '188': '科技' },
        },
      });
    });
  });

  describe('interpretItem', () => {
    it('未配置 OPENAI_API_KEY 时抛出 503', async () => {
      const { service } = createHarness({ openaiApiKey: '' });
      await expect(
        service.interpretItem({ source: 'zhihu', title: '测试标题' }),
      ).rejects.toThrow(ServiceUnavailableException);
    });

    it('不支持的来源抛出 400 BadRequestException', async () => {
      const { service } = createHarness();
      await expect(
        service.interpretItem({ source: 'not-exists', title: '测试标题' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('命中缓存时直接返回且不调用模型', async () => {
      const { service, createChatCompletionMock } = createHarness({
        cachedValue: {
          updateTime: '2026-12-14T12:00:00.000Z',
          data: {
            source: 'zhihu',
            sourceTitle: '知乎',
            title: '测试标题',
            summary: '缓存摘要',
            background: '缓存背景',
            keyPoints: ['缓存要点'],
            impact: '缓存影响',
            tags: ['缓存'],
            references: [],
            model: 'deepseek-v4-flash',
            searchProvider: null,
            generatedAt: '2026-12-14T12:00:00.000Z',
          },
        },
      });

      const res = await service.interpretItem({
        source: 'zhihu',
        title: '测试标题',
      });

      expect(res.fromCache).toBe(true);
      expect(res.summary).toBe('缓存摘要');
      expect(createChatCompletionMock).not.toHaveBeenCalled();
    });

    it('forceRefresh=true 跳过缓存并过滤非真实搜索链接', async () => {
      const { service, cacheGetMock, cacheSetMock, createChatCompletionMock } =
        createHarness({
          tavilyConfigured: true,
          cachedValue: {
            updateTime: '2026-12-14T12:00:00.000Z',
            data: { summary: '旧缓存' },
          },
        });

      const res = await service.interpretItem({
        source: 'zhihu',
        title: '测试标题',
        forceRefresh: true,
      });

      expect(cacheGetMock).not.toHaveBeenCalled();
      expect(createChatCompletionMock).toHaveBeenCalledTimes(1);
      expect(res.fromCache).toBe(false);
      expect(res.searchProvider).toBe('tavily');
      expect(res.references).toEqual([
        { title: '权威报道', url: 'https://news.example.com/1' },
      ]);
      expect(cacheSetMock).toHaveBeenCalledTimes(1);
    });

    it('搜索增强失败时静默降级并在模型返回 markdown 围栏时正确解析与重试', async () => {
      const { service, createChatCompletionMock } = createHarness({
        tavilyConfigured: true,
        tavilySearch: () => Promise.reject(new Error('network timeout')),
        aiCompletions: [
          'not valid json',
          '```json\n{"summary":"重试后的摘要","background":"背景","keyPoints":["点1"],"impact":"影响","tags":["标签"]}\n```',
        ],
      });

      const res = await service.interpretItem({
        source: 'zhihu',
        title: '测试标题',
      });

      expect(createChatCompletionMock).toHaveBeenCalledTimes(2);
      expect(res.searchProvider).toBeNull();
      expect(res.references).toEqual([]);
      expect(res.summary).toBe('重试后的摘要');
    });
  });
});

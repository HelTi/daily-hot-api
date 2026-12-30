import {
  formatItemForPrompt,
  MonitorsAiClient,
  normalizeAiRuleDraft,
  parseMonitorJsonObject,
  type MonitorAiAssistCapabilities,
} from './monitors.ai.client';
import { monitorRuleConfigSchema } from './monitors.validation';
import { MONITOR_RULE_TEMPLATES } from './monitors.templates';
import type { MonitorsConfigService } from './monitors.config';
import type { MonitorItemSnapshot } from './monitors.types';

class FakeMonitorsAiClient extends MonitorsAiClient {
  constructor(
    config: MonitorsConfigService,
    private readonly responses: string[],
  ) {
    super(config);
  }

  protected override createClient() {
    let idx = 0;
    const create = jest.fn(() => {
      const content = this.responses[idx] ?? '{}';
      idx += 1;
      return Promise.resolve({ choices: [{ message: { content } }] });
    });
    return {
      model: 'test-model',
      client: { chat: { completions: { create } } } as never,
    };
  }
}

describe('monitors.ai.client', () => {
  const fakeConfig = {
    getAiModel: () => 'test-model',
  } as unknown as MonitorsConfigService;

  const sampleItem: MonitorItemSnapshot = {
    sourceType: 'x_post',
    itemId: '1',
    sourceKey: 'elonmusk',
    sourceLabel: 'Elon Musk (@elonmusk)',
    xAccountId: '44196397',
    xPostType: 'quote',
    title: 'Big news',
    text: 'Exciting milestone!',
    url: 'https://x.com/elonmusk/status/1',
    publishedAt: '2026-12-27T07:00:00Z',
    quote: {
      authorUsername: 'SpaceX',
      authorDisplayName: 'SpaceX',
      text: 'Starship booster caught on the first try.',
      url: 'https://x.com/SpaceX/status/2',
    },
  };

  it('parses fenced JSON defensively', () => {
    expect(parseMonitorJsonObject('```json\n{"ok":true}\n```')).toEqual({
      ok: true,
    });
  });

  it('includes quote context in prompt formatting', () => {
    const prompt = formatItemForPrompt(sampleItem, true);
    expect(prompt).toContain('引用帖 @SpaceX');
    expect(prompt).toContain('Starship booster caught');
  });

  it('evaluates batch and filters citation indexes strictly to provided results', async () => {
    const client = new FakeMonitorsAiClient(fakeConfig, [
      JSON.stringify({
        results: [
          {
            index: 0,
            matched: true,
            confidence: 'high',
            urgency: 'high',
            headline: '星舰助推器回收成功',
            summaryZh: 'SpaceX 首次成功回收星舰助推器。',
            reason: '直接涉及星舰重大突破。',
            searchQuery: 'SpaceX Starship booster catch',
          },
        ],
      }),
      JSON.stringify({
        headline: '星舰首次实现助推器筷子夹回收',
        summaryZh: 'SpaceX 宣布完成里程碑回收。',
        contextBullets: ['背景要点 1', '背景要点 2'],
        impactNote: '大幅降低发射成本。',
        citationIndexes: [0, 99],
      }),
    ]);

    const rule = MONITOR_RULE_TEMPLATES[0].config;
    const evalRes = await client.evaluateBatch({ rule, items: [sampleItem] });
    expect(evalRes.usedModel).toBe('test-model');
    expect(evalRes.evaluations[0].matched).toBe(true);

    const enriched = await client.enrichHitWithContext({
      rule,
      item: sampleItem,
      evaluation: evalRes.evaluations[0],
      searchResults: [
        {
          title: '官方通报',
          url: 'https://www.spacex.com/news',
          snippet: 'First catch success',
          provider: 'tavily',
        },
      ],
    });
    expect(enriched.citations).toHaveLength(1);
    expect(enriched.citations[0].url).toBe('https://www.spacex.com/news');
  });

  it('normalizes AI rule draft against real capabilities and falls back safely', () => {
    const caps: MonitorAiAssistCapabilities = {
      hotSources: [
        { name: 'cls', title: '财联社', type: '热榜' },
        { name: 'jin10', title: '金十数据', type: '热榜' },
      ],
      xAccounts: [],
      channels: {
        email: true,
        feishu: false,
        dingtalk: false,
        telegram: false,
        webhook: false,
      },
      searchProviders: { tavily: false, deepseek: false },
    };

    const res = normalizeAiRuleDraft({
      prompt: '盯财联社和虚构源，有央行降息就发飞书',
      capabilities: caps,
      raw: {
        name: '宏观央行异动',
        description: '盯降息与降准',
        rationale: '已选用财联社快讯源并设置粗筛词。',
        sources: {
          xPosts: { enabled: true, scope: 'all', accountIds: [] },
          hotItems: { enabled: true, sources: ['cls', 'fake-source'] },
        },
        filter: {
          includeKeywords: ['央行', '降息', '央行'],
          excludeKeywords: ['广告'],
          maxAgeMinutes: 99999,
        },
        ai: {
          condition: '当快讯涉及央行降息、降准时触发；忽略广告与复盘。',
          minConfidence: 'high',
          webSearch: {
            enabled: true,
            providers: ['tavily'],
            maxResults: 99,
            focusPrompt: '补充预期差',
          },
        },
        delivery: {
          mode: 'batch',
          batchWindowMinutes: 1,
          batchMaxItems: 50,
          channels: ['feishu'],
          quietHoursMode: 'global',
          quietAction: 'defer_digest',
          bypassHighUrgency: true,
          dailyEvalLimit: 180,
          dailyPushLimit: 20,
        },
      },
    });

    expect(res.config.sources.hotItems).toEqual({
      enabled: true,
      sources: ['cls'],
    });
    expect(res.config.sources.xPosts.enabled).toBe(false);
    expect(res.config.filter.includeKeywords).toEqual(['央行', '降息']);
    expect(res.config.filter.maxAgeMinutes).toBe(10080);
    expect(res.config.ai.webSearch.maxResults).toBe(10);
    expect(res.config.delivery.batchWindowMinutes).toBe(5);
    expect(res.config.delivery.batchMaxItems).toBe(30);
    expect(res.config.delivery.channels).toEqual(['email']);
    expect(res.warnings.length).toBeGreaterThanOrEqual(3);
    expect(monitorRuleConfigSchema.safeParse(res.config).success).toBe(true);

    const emptyFallback = normalizeAiRuleDraft({
      prompt: '帮我关注科技新闻',
      capabilities: caps,
      raw: {},
    });
    expect(emptyFallback.config.sources.hotItems.enabled).toBe(true);
    expect(emptyFallback.config.sources.hotItems.sources).toEqual([
      'cls',
      'jin10',
    ]);
    expect(
      monitorRuleConfigSchema.safeParse(emptyFallback.config).success,
    ).toBe(true);
  });

  it('generates rule draft via LLM client and returns usedModel', async () => {
    const client = new FakeMonitorsAiClient(fakeConfig, [
      JSON.stringify({
        name: 'AI 大模型发布',
        description: '追踪主流模型与开源发布',
        rationale: '已选择 36氪 并设置模型相关粗筛词。',
        sources: {
          xPosts: { enabled: false, scope: 'all', accountIds: [] },
          hotItems: { enabled: true, sources: ['36kr'] },
        },
        filter: {
          includeKeywords: ['AI', '模型'],
          excludeKeywords: ['教程'],
          maxAgeMinutes: 360,
        },
        ai: {
          condition: '当涉及重磅 AI 模型发布时触发；忽略入门教程。',
          minConfidence: 'medium',
          webSearch: {
            enabled: true,
            providers: ['tavily'],
            maxResults: 5,
            focusPrompt: '补充定价对比',
          },
        },
        delivery: {
          mode: 'batch',
          batchWindowMinutes: 15,
          batchMaxItems: 10,
          channels: ['email'],
          quietHoursMode: 'global',
          quietAction: 'defer_digest',
          bypassHighUrgency: false,
          dailyEvalLimit: 150,
          dailyPushLimit: 20,
        },
      }),
    ]);

    const res = await client.generateRuleDraft({
      prompt: '帮我盯 36氪 上的重磅 AI 模型发布',
      capabilities: {
        hotSources: [{ name: '36kr', title: '36氪', type: '热榜' }],
        xAccounts: [],
        channels: {
          email: true,
          feishu: false,
          dingtalk: false,
          telegram: false,
          webhook: false,
        },
        searchProviders: { tavily: true, deepseek: false },
      },
    });
    expect(res.usedModel).toBe('test-model');
    expect(res.config.name).toBe('AI 大模型发布');
    expect(res.config.sources.hotItems.sources).toEqual(['36kr']);
    expect(res.warnings).toEqual([]);
  });
});

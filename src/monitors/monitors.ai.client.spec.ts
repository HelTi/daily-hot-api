import {
  formatItemForPrompt,
  MonitorsAiClient,
  parseMonitorJsonObject,
} from './monitors.ai.client';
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
});

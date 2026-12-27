import { renderMonitorEmail, type MonitorEmailEntry } from './monitors.email';

describe('monitors.email', () => {
  const baseEntry: MonitorEmailEntry = {
    item: {
      sourceType: 'x_post',
      itemId: '1',
      sourceKey: 'elonmusk',
      sourceLabel: 'Elon Musk (@elonmusk)',
      title: 'Launch <script>alert(1)</script>',
      text: 'Starship launch tonight <img src=x onerror=alert(1)>',
      url: 'javascript:alert(1)',
      publishedAt: '2026-12-27T07:00:00Z',
      quote: {
        authorUsername: 'SpaceX',
        authorDisplayName: 'SpaceX',
        text: 'Watch live',
        url: 'https://x.com/SpaceX/status/2',
      },
    },
    evaluation: {
      matched: true,
      confidence: 'high',
      urgency: 'high',
      headline: '星舰今晚发射 <b>test</b>',
      summaryZh: '马斯克转发确认今晚进行星舰发射。',
      reason: '明确涉及 SpaceX 星舰发射计划。',
      searchQuery: 'SpaceX Starship launch',
      usedModel: 'test-model',
    },
    webSearch: {
      status: 'ok',
      query: 'SpaceX Starship launch',
      provider: 'tavily',
      contextBullets: ['官方已确认窗口期'],
      impactNote: '关注后续入轨结果',
      citations: [
        {
          title: '官方公告',
          url: 'https://www.spacex.com/launches/',
          snippet: 'Launch update',
          provider: 'tavily',
        },
        {
          title: '恶意链接',
          url: 'javascript:void(0)',
          snippet: 'bad',
          provider: 'tavily',
        },
      ],
    },
  };

  it('escapes HTML and strips unsafe URLs in single alert email', () => {
    const rendered = renderMonitorEmail({
      ruleName: 'SpaceX 监控',
      kind: 'immediate',
      entries: [baseEntry],
    });
    expect(rendered.subject).toContain('[监控] SpaceX 监控');
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).not.toContain('<img src=x');
    expect(rendered.html).not.toContain('javascript:');
    expect(rendered.html).toContain('https://www.spacex.com/launches/');
    expect(rendered.html).toContain('引用 @SpaceX');
    expect(rendered.text).toContain(
      '官方公告: https://www.spacex.com/launches/',
    );
  });

  it('renders overnight digest header and batch overview summary', () => {
    const rendered = renderMonitorEmail({
      ruleName: 'SpaceX 监控',
      kind: 'quiet_digest',
      entries: [baseEntry, baseEntry],
      overviewSummary: '夜间共发布两条与星舰发射直接相关的动态。',
    });
    expect(rendered.subject).toBe(
      '[夜间监控汇总] SpaceX 监控（新增 2 条命中）',
    );
    expect(rendered.html).toContain('本批动态总览');
    expect(rendered.html).toContain('夜间共发布两条与星舰发射直接相关的动态。');
  });
});

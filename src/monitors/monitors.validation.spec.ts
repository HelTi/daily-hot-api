import {
  buildHotItemKey,
  computeQuietHoursEnd,
  isInQuietHours,
  matchesPrefilter,
  monitorAiAssistPayloadSchema,
  monitorRuleConfigSchema,
} from './monitors.validation';
import { MONITOR_RULE_TEMPLATES } from './monitors.templates';
import type { MonitorItemSnapshot } from './monitors.types';

describe('monitors.validation', () => {
  it('validates all built-in templates cleanly', () => {
    for (const tpl of MONITOR_RULE_TEMPLATES) {
      const parsed = monitorRuleConfigSchema.safeParse(tpl.config);
      expect(parsed.success).toBe(true);
    }
  });

  it('rejects a rule with both xPosts and hotItems disabled', () => {
    const base = structuredClone(MONITOR_RULE_TEMPLATES[0].config);
    base.sources.xPosts.enabled = false;
    base.sources.hotItems.enabled = false;
    const parsed = monitorRuleConfigSchema.safeParse(base);
    expect(parsed.success).toBe(false);
  });

  it('builds deterministic fixed-length SHA-256 key for hot items', () => {
    const a = buildHotItemKey('cls', 'https://example.com/' + 'a'.repeat(1500));
    const b = buildHotItemKey('cls', 'https://example.com/' + 'a'.repeat(1500));
    const c = buildHotItemKey(
      'jin10',
      'https://example.com/' + 'a'.repeat(1500),
    );
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toHaveLength(64);
  });

  it('matches keywords inside X quote context when enabled', () => {
    const rule = structuredClone(MONITOR_RULE_TEMPLATES[0].config);
    rule.filter.includeKeywords = ['Starship'];
    rule.filter.maxAgeMinutes = 120;

    const now = new Date('2026-12-27T08:00:00Z');
    const item: MonitorItemSnapshot = {
      sourceType: 'x_post',
      itemId: '100',
      sourceKey: 'elonmusk',
      sourceLabel: 'Elon Musk (@elonmusk)',
      xAccountId: '44196397',
      xPostType: 'quote',
      title: 'Awesome!',
      text: 'Awesome!',
      url: 'https://x.com/elonmusk/status/100',
      publishedAt: '2026-12-27T07:30:00Z',
      quote: {
        authorUsername: 'SpaceX',
        authorDisplayName: 'SpaceX',
        text: 'Starship Flight 12 launch window opens tonight.',
        url: 'https://x.com/SpaceX/status/99',
      },
    };

    expect(matchesPrefilter(rule, item, now).passed).toBe(true);

    rule.sources.xPosts.includeQuoteContext = false;
    expect(matchesPrefilter(rule, item, now).passed).toBe(false);
  });

  it('filters out stale items and excluded keywords', () => {
    const rule = structuredClone(MONITOR_RULE_TEMPLATES[1].config);
    rule.filter.maxAgeMinutes = 60;
    const now = new Date('2026-12-27T08:00:00Z');

    const stale: MonitorItemSnapshot = {
      sourceType: 'hot_item',
      itemId: '1',
      sourceKey: 'cls',
      sourceLabel: '财联社',
      title: '央行宣布降准',
      text: '央行宣布降准 0.5 个百分点',
      url: 'https://example.com/1',
      publishedAt: '2026-12-27T06:00:00Z',
    };
    expect(matchesPrefilter(rule, stale, now).passed).toBe(false);

    const excluded: MonitorItemSnapshot = {
      ...stale,
      title: '央行降准直播回放',
      text: '央行降准直播回放',
      publishedAt: '2026-12-27T07:45:00Z',
    };
    expect(matchesPrefilter(rule, excluded, now).passed).toBe(false);
  });

  it('handles overnight quiet hours correctly in Asia/Shanghai', () => {
    const quiet = {
      enabled: true,
      start: '23:00',
      end: '07:30',
      timezone: 'Asia/Shanghai',
    };
    // 2026-12-27 15:30 UTC == 2026-12-27 23:30 Asia/Shanghai
    const lateNight = new Date('2026-12-27T15:30:00Z');
    expect(isInQuietHours(quiet, lateNight)).toBe(true);
    // 结束时刻应为 2026-12-28 07:30 Asia/Shanghai == 2026-12-27 23:30 UTC
    expect(computeQuietHoursEnd(quiet, lateNight).toISOString()).toBe(
      '2026-12-27T23:30:00.000Z',
    );

    // 2026-12-27 22:00 UTC == 2026-12-28 06:00 Asia/Shanghai
    const earlyMorning = new Date('2026-12-27T22:00:00Z');
    expect(isInQuietHours(quiet, earlyMorning)).toBe(true);
    expect(computeQuietHoursEnd(quiet, earlyMorning).toISOString()).toBe(
      '2026-12-27T23:30:00.000Z',
    );

    // 2026-12-27 04:00 UTC == 2026-12-27 12:00 Asia/Shanghai
    const noon = new Date('2026-12-27T04:00:00Z');
    expect(isInQuietHours(quiet, noon)).toBe(false);
  });

  it('validates ai-assist prompt payload boundaries', () => {
    expect(
      monitorAiAssistPayloadSchema.safeParse({ prompt: '短' }).success,
    ).toBe(false);
    expect(
      monitorAiAssistPayloadSchema.safeParse({ prompt: 'a'.repeat(1001) })
        .success,
    ).toBe(false);
    const ok = monitorAiAssistPayloadSchema.safeParse({
      prompt: '  盯财联社降准降息消息  ',
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.prompt).toBe('盯财联社降准降息消息');
    }
  });
});

import {
  computeQuotaPercent,
  createDefaultMonitorRuleConfig,
  formatQuietHoursSummary,
  formatSourcesSummary,
  hasUnfilteredHotItemsRisk,
  splitKeywordInput,
  validateMonitorRuleDraft,
} from '../src/pages/monitors/monitorHelpers';
import { monitorRouteMatch } from '../src/pages/monitors/navigation';

describe('monitors admin-web helpers', () => {
  it('detects unfiltered hot items cost risk accurately', () => {
    const config = createDefaultMonitorRuleConfig();
    expect(hasUnfilteredHotItemsRisk(config)).toBe(false);

    config.sources.hotItems.enabled = true;
    config.sources.hotItems.sources = ['cls'];
    expect(hasUnfilteredHotItemsRisk(config)).toBe(true);

    config.filter.includeKeywords = ['央行'];
    expect(hasUnfilteredHotItemsRisk(config)).toBe(false);
  });

  it('formats source tags and quiet hours summary', () => {
    const config = createDefaultMonitorRuleConfig();
    config.sources.hotItems.enabled = true;
    config.sources.hotItems.sources = ['cls', 'jin10'];
    const tags = formatSourcesSummary(
      config.sources,
      new Map([['cls', '财联社']]),
    );
    expect(tags).toEqual(['X: 全部监控账号', '热榜: 财联社、jin10']);
    expect(formatQuietHoursSummary(config.delivery)).toBe('跟随全局静音');
    expect(computeQuotaPercent(50, 100)).toBe(50);
    expect(computeQuotaPercent(150, 100)).toBe(100);
    expect(splitKeywordInput('SpaceX, Starship\nSpaceX，星舰')).toEqual([
      'SpaceX',
      'Starship',
      '星舰',
    ]);
  });

  it('matches monitor routes properly', () => {
    expect(monitorRouteMatch('/monitors')).toEqual({ view: 'list' });
    expect(monitorRouteMatch('/monitors/new')).toEqual({ view: 'new' });
    expect(monitorRouteMatch('/monitors/abc-123')).toEqual({
      view: 'edit',
      id: 'abc-123',
    });
    expect(monitorRouteMatch('/dashboard')).toBeNull();
  });

  it('validates monitor rule draft fields accurately', () => {
    const invalid = createDefaultMonitorRuleConfig();
    invalid.sources.xPosts.enabled = false;
    invalid.sources.hotItems.enabled = false;
    invalid.delivery.emailTo = 'not-an-email';
    invalid.delivery.quietHoursMode = 'custom';
    invalid.delivery.customQuietHours = {
      enabled: true,
      start: '23:00',
      end: '23:00',
      timezone: 'Asia/Shanghai',
    };
    const errors = validateMonitorRuleDraft(invalid);
    expect(errors.name).toBeDefined();
    expect(errors.sources).toBeDefined();
    expect(errors['ai.condition']).toBeDefined();
    expect(errors['delivery.emailTo']).toBeDefined();
    expect(errors['delivery.customQuietHours.end']).toBeDefined();

    const valid = createDefaultMonitorRuleConfig();
    valid.name = '合法规则';
    valid.ai.condition = '涉及重大发布时触发';
    expect(validateMonitorRuleDraft(valid)).toEqual({});
  });
});

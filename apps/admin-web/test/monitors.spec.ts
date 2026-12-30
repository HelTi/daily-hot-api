import type { AdminMonitorCapabilitiesResponse } from '@contracts';
import {
  buildMonitorChecklist,
  buildMonitorRuleNarrative,
  computeQuotaPercent,
  createDefaultMonitorRuleConfig,
  evaluateMonitorTemplateReadiness,
  formatMaxAgeLabel,
  formatQuietHoursSummary,
  formatSourcesSummary,
  hasUnfilteredHotItemsRisk,
  MONITOR_CONDITION_SNIPPETS,
  MONITOR_HOT_SOURCE_PRESETS,
  MONITOR_MAX_AGE_PRESETS,
  splitKeywordInput,
  summarizeAdvancedSections,
  validateMonitorRuleDraft,
} from '../src/pages/monitors/monitorHelpers';
import {
  monitorEditPath,
  monitorMenuSelectedKey,
  monitorRouteMatch,
  MONITORS_HITS_PATH,
  MONITORS_RULES_PATH,
  MONITORS_SETTINGS_PATH,
  resolveLegacyMonitorsPath,
} from '../src/pages/monitors/navigation';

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
    expect(monitorRouteMatch('/monitors')).toEqual({ view: 'rules' });
    expect(monitorRouteMatch('/monitors/rules')).toEqual({ view: 'rules' });
    expect(monitorRouteMatch('/monitors/rules/new')).toEqual({ view: 'new' });
    expect(monitorRouteMatch('/monitors/new')).toEqual({ view: 'new' });
    expect(monitorRouteMatch('/monitors/rules/abc-123')).toEqual({
      view: 'edit',
      id: 'abc-123',
    });
    expect(monitorRouteMatch('/monitors/abc-123')).toEqual({
      view: 'edit',
      id: 'abc-123',
    });
    expect(monitorRouteMatch('/monitors/hits')).toEqual({ view: 'hits' });
    expect(monitorRouteMatch('/monitors/settings')).toEqual({
      view: 'settings',
    });
    expect(monitorRouteMatch('/monitors/rules/a/b')).toBeNull();
    expect(monitorRouteMatch('/dashboard')).toBeNull();
    expect(monitorEditPath('abc/123')).toBe('/monitors/rules/abc%2F123');
    expect(monitorMenuSelectedKey('/monitors/rules/new')).toBe(
      MONITORS_RULES_PATH,
    );
    expect(monitorMenuSelectedKey('/monitors/rules/abc-123')).toBe(
      MONITORS_RULES_PATH,
    );
    expect(monitorMenuSelectedKey('/monitors/hits')).toBe(MONITORS_HITS_PATH);
    expect(monitorMenuSelectedKey('/monitors/settings')).toBe(
      MONITORS_SETTINGS_PATH,
    );
    expect(resolveLegacyMonitorsPath('/monitors')).toBe(MONITORS_RULES_PATH);
    expect(resolveLegacyMonitorsPath('/monitors?tab=rules')).toBe(
      MONITORS_RULES_PATH,
    );
    expect(resolveLegacyMonitorsPath('/monitors?tab=hits')).toBe(
      MONITORS_HITS_PATH,
    );
    expect(resolveLegacyMonitorsPath('/monitors?tab=settings')).toBe(
      MONITORS_SETTINGS_PATH,
    );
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

  it('formats max age labels and exposes non-empty presets', () => {
    expect(formatMaxAgeLabel(60)).toBe('1 小时内');
    expect(formatMaxAgeLabel(360)).toBe('6 小时内');
    expect(formatMaxAgeLabel(1440)).toBe('24 小时内');
    expect(formatMaxAgeLabel(90)).toBe('90 分钟内');
    expect(MONITOR_HOT_SOURCE_PRESETS.length).toBeGreaterThanOrEqual(3);
    expect(MONITOR_CONDITION_SNIPPETS.length).toBeGreaterThanOrEqual(4);
    expect(MONITOR_MAX_AGE_PRESETS.map((p) => p.minutes)).toEqual([
      60, 180, 360, 1440,
    ]);
  });

  it('evaluates template readiness from capabilities', () => {
    const config = createDefaultMonitorRuleConfig();
    const tpl = {
      key: 'x-test',
      name: 'X 测试',
      description: '测试模板',
      config,
    };
    const baseCaps: AdminMonitorCapabilitiesResponse = {
      aiConfigured: true,
      aiModel: 'gpt-4o-mini',
      searchProviders: { tavily: true, deepseek: false },
      channels: {
        email: true,
        feishu: false,
        dingtalk: false,
        telegram: false,
        webhook: false,
      },
      hotSources: [{ name: 'cls', title: '财联社', type: '快讯' }],
      xAccounts: [
        { id: '1', username: 'elonmusk', displayName: 'Elon', enabled: true },
      ],
      templates: [],
      defaultSettings: {
        quietHours: {
          enabled: true,
          start: '23:00',
          end: '07:30',
          timezone: 'Asia/Shanghai',
        },
        dailyEvalLimit: 300,
        dailySearchLimit: 60,
        dailyPushLimit: 50,
      },
    };

    expect(evaluateMonitorTemplateReadiness(tpl, null).badgeText).toBe(
      '加载中',
    );
    expect(evaluateMonitorTemplateReadiness(tpl, baseCaps)).toMatchObject({
      ready: true,
      badgeText: '开箱即用',
    });
    expect(
      evaluateMonitorTemplateReadiness(tpl, {
        ...baseCaps,
        aiConfigured: false,
      }),
    ).toMatchObject({
      ready: false,
      badgeText: '需配置 AI 密钥',
    });
    expect(
      evaluateMonitorTemplateReadiness(tpl, { ...baseCaps, xAccounts: [] }),
    ).toMatchObject({
      ready: false,
      badgeText: '需先添加 X 账号',
    });
  });

  it('builds narrative, checklist, and advanced summaries', () => {
    const config = createDefaultMonitorRuleConfig();
    config.sources.xPosts.enabled = false;
    config.sources.hotItems.enabled = true;
    config.sources.hotItems.sources = ['cls'];
    config.filter.includeKeywords = ['降息'];
    config.filter.excludeKeywords = ['广告'];
    config.ai.condition = '涉及央行降息或降准时触发';
    config.name = '宏观异动';

    const caps: AdminMonitorCapabilitiesResponse = {
      aiConfigured: true,
      aiModel: 'gpt-4o-mini',
      searchProviders: { tavily: true, deepseek: false },
      channels: {
        email: true,
        feishu: false,
        dingtalk: false,
        telegram: false,
        webhook: false,
      },
      hotSources: [{ name: 'cls', title: '财联社', type: '快讯' }],
      xAccounts: [],
      templates: [],
      defaultSettings: {
        quietHours: {
          enabled: true,
          start: '23:00',
          end: '07:30',
          timezone: 'Asia/Shanghai',
        },
        dailyEvalLimit: 300,
        dailySearchLimit: 60,
        dailyPushLimit: 50,
      },
    };

    const narrative = buildMonitorRuleNarrative(
      config,
      new Map([['cls', '财联社']]),
    );
    expect(narrative.sourceReady).toBe(true);
    expect(narrative.sourceText).toContain('财联社');
    expect(narrative.filterText).toContain('含 1 个关键词');
    expect(narrative.aiReady).toBe(true);
    expect(narrative.deliveryText).toContain('邮箱');

    const checklist = buildMonitorChecklist(config, caps);
    expect(checklist.every((item) => item.status === 'done')).toBe(true);

    const summaries = summarizeAdvancedSections(config);
    expect(summaries.filter).toContain('排除 1 词');
    expect(summaries.filter).toContain('6 小时内');
    expect(summaries.webSearch).toContain('tavily → deepseek');
    expect(summaries.delivery).toContain('合并 15 分钟 / 10 条');
    expect(summaries.quota).toContain('100 条');

    config.delivery.mode = 'record_only';
    config.delivery.channels = ['feishu'];
    const obsChecklist = buildMonitorChecklist(config, caps);
    expect(obsChecklist.find((i) => i.key === 'delivery')?.status).toBe('done');
  });
});

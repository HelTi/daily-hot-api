import type {
  AdminMonitorCapabilitiesResponse,
  MonitorDeliveryMode,
  MonitorDeliveryStatus,
  MonitorDispatchKind,
  MonitorDispatchStatus,
  MonitorNotificationChannel,
  MonitorRawConfidence,
  MonitorRuleConfig,
  MonitorRuleTemplate,
  MonitorUrgency,
} from '@contracts';

export const MONITOR_CONFIDENCE_LABELS: Record<
  MonitorRawConfidence,
  { label: string; color: string }
> = {
  high: { label: '高置信度', color: 'success' },
  medium: { label: '中置信度', color: 'warning' },
  low: { label: '低置信度', color: 'default' },
};

export const MONITOR_URGENCY_LABELS: Record<
  MonitorUrgency,
  { label: string; color: string }
> = {
  high: { label: '紧急', color: 'error' },
  normal: { label: '普通', color: 'default' },
};

const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

function isValidEmailList(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  const parts = trimmed
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  return (
    parts.length > 0 &&
    parts.every((addr) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr))
  );
}

/** 前端规则表单校验，返回与后端 fieldErrors 同构的字段路径 -> 错误文案映射。 */
export function validateMonitorRuleDraft(
  config: MonitorRuleConfig,
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!config.name.trim()) {
    errors.name = '请输入规则名称';
  } else if (config.name.trim().length > 80) {
    errors.name = '规则名称不能超过 80 个字符';
  }

  if (!config.sources.xPosts.enabled && !config.sources.hotItems.enabled) {
    errors.sources = '至少启用「X 帖子」或「热榜/快讯」其中一种监控来源';
  }
  if (
    config.sources.xPosts.enabled &&
    config.sources.xPosts.scope === 'selected' &&
    config.sources.xPosts.accountIds.length === 0
  ) {
    errors['sources.xPosts.accountIds'] =
      '指定账号模式下请至少选择 1 个已监控的 X 账号';
  }
  if (
    config.sources.hotItems.enabled &&
    config.sources.hotItems.sources.length === 0
  ) {
    errors['sources.hotItems.sources'] =
      '启用热榜/快讯监控时请至少选择 1 个来源';
  }

  if (config.ai.condition.trim().length < 4) {
    errors['ai.condition'] = 'AI 触发条件至少填写 4 个字符';
  } else if (config.ai.condition.trim().length > 2000) {
    errors['ai.condition'] = 'AI 触发条件不能超过 2000 个字符';
  }

  if (config.delivery.channels.length === 0) {
    errors['delivery.channels'] = '请至少选择一个推送渠道';
  }

  if (!isValidEmailList(config.delivery.emailTo)) {
    errors['delivery.emailTo'] =
      '覆盖收件邮箱格式不合法（多个邮箱用英文逗号分隔）';
  }

  if (
    config.delivery.quietHoursMode === 'custom' &&
    config.delivery.customQuietHours.enabled
  ) {
    const { start, end } = config.delivery.customQuietHours;
    if (!HHMM_REGEX.test(start.trim())) {
      errors['delivery.customQuietHours.start'] = '开始时间格式必须为 HH:mm';
    }
    if (!HHMM_REGEX.test(end.trim())) {
      errors['delivery.customQuietHours.end'] = '结束时间格式必须为 HH:mm';
    }
    if (
      HHMM_REGEX.test(start.trim()) &&
      HHMM_REGEX.test(end.trim()) &&
      start.trim() === end.trim()
    ) {
      errors['delivery.customQuietHours.end'] = '静音开始与结束时间不能相同';
    }
  }

  return errors;
}

export const MONITOR_CHANNEL_LABELS: Record<
  MonitorNotificationChannel,
  string
> = {
  email: '邮箱',
  feishu: '飞书',
  dingtalk: '钉钉',
  telegram: 'Telegram',
  webhook: 'Webhook',
};

export const MONITOR_DELIVERY_MODE_LABELS: Record<MonitorDeliveryMode, string> =
  {
    batch: '按规则合并推送',
    immediate: '即时推送',
    record_only: '仅记录不推送',
  };

export const MONITOR_DELIVERY_STATUS_META: Record<
  MonitorDeliveryStatus,
  { label: string; color: string }
> = {
  queued_batch: { label: '待合并发送', color: 'processing' },
  deferred_quiet: { label: '静音暂缓', color: 'purple' },
  sent: { label: '已发送', color: 'success' },
  failed: { label: '发送失败', color: 'error' },
  record_only: { label: '仅记录', color: 'default' },
};

export const MONITOR_DISPATCH_STATUS_META: Record<
  MonitorDispatchStatus,
  { label: string; color: string }
> = {
  collecting: { label: '收集中 / 待发', color: 'processing' },
  sending: { label: '发送中', color: 'warning' },
  sent: { label: '已发送', color: 'success' },
  failed: { label: '发送失败', color: 'error' },
};

export const MONITOR_DISPATCH_KIND_LABELS: Record<MonitorDispatchKind, string> =
  {
    immediate: '即时推送',
    batch: '合并汇总',
    quiet_digest: '夜间汇总',
    manual_resend: '手动重推',
  };

/**
 * 判断规则是否存在「勾选热榜源且未填写包含关键词」的高成本风险。
 * 允许用户保存，但前端须明确提示将靠批量打包与每日评估上限兜底。
 */
export function hasUnfilteredHotItemsRisk(
  config: Pick<MonitorRuleConfig, 'sources' | 'filter'>,
): boolean {
  return (
    config.sources.hotItems.enabled &&
    config.sources.hotItems.sources.length > 0 &&
    config.filter.includeKeywords.length === 0
  );
}

export function formatQuietHoursSummary(
  delivery: Pick<MonitorRuleConfig, 'delivery'>['delivery'],
): string {
  if (delivery.quietHoursMode === 'off') return '全天不静音';
  if (delivery.quietHoursMode === 'global') return '跟随全局静音';
  if (!delivery.customQuietHours.enabled) return '自定义（未启用）';
  return `静音 ${delivery.customQuietHours.start}–${delivery.customQuietHours.end}`;
}

export function formatSourcesSummary(
  sources: MonitorRuleConfig['sources'],
  hotTitleMap?: Map<string, string>,
  xAccountLabelMap?: Map<string, string>,
): string[] {
  const tags: string[] = [];
  if (sources.xPosts.enabled) {
    if (sources.xPosts.scope === 'all') {
      tags.push('X: 全部监控账号');
    } else if (sources.xPosts.accountIds.length > 0) {
      const names = sources.xPosts.accountIds
        .slice(0, 2)
        .map((id) => xAccountLabelMap?.get(id) ?? id);
      const suffix =
        sources.xPosts.accountIds.length > 2
          ? ` 等 ${sources.xPosts.accountIds.length} 个`
          : '';
      tags.push(`X: ${names.join('、')}${suffix}`);
    }
  }
  if (sources.hotItems.enabled && sources.hotItems.sources.length > 0) {
    const names = sources.hotItems.sources
      .slice(0, 3)
      .map((name) => hotTitleMap?.get(name) ?? name);
    const suffix =
      sources.hotItems.sources.length > 3
        ? ` 等 ${sources.hotItems.sources.length} 个`
        : '';
    tags.push(`热榜: ${names.join('、')}${suffix}`);
  }
  return tags;
}

export function computeQuotaPercent(used: number, limit: number): number {
  if (limit <= 0) return 0;
  return Math.min(100, Math.round((used / limit) * 100));
}

export function splitKeywordInput(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[\n,，]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

export function createDefaultMonitorRuleConfig(): MonitorRuleConfig {
  return {
    name: '',
    description: '',
    enabled: true,
    sources: {
      xPosts: {
        enabled: true,
        scope: 'all',
        accountIds: [],
        postType: 'all',
        includeQuoteContext: true,
      },
      hotItems: {
        enabled: false,
        sources: [],
      },
    },
    filter: {
      includeKeywords: [],
      excludeKeywords: [],
      maxAgeMinutes: 360,
    },
    ai: {
      condition: '',
      minConfidence: 'high',
      webSearch: {
        enabled: true,
        providers: ['tavily', 'deepseek'],
        maxResults: 5,
        focusPrompt: '',
      },
    },
    delivery: {
      mode: 'batch',
      batchWindowMinutes: 15,
      batchMaxItems: 10,
      channels: ['email'],
      emailTo: '',
      quietHoursMode: 'global',
      customQuietHours: {
        enabled: true,
        start: '23:00',
        end: '07:30',
        timezone: 'Asia/Shanghai',
      },
      quietAction: 'defer_digest',
      bypassHighUrgency: false,
      dailyEvalLimit: 100,
      dailyPushLimit: 20,
    },
  };
}

export interface MonitorHotSourcePreset {
  key: string;
  label: string;
  description: string;
  sources: readonly string[];
}

export const MONITOR_HOT_SOURCE_PRESETS: readonly MonitorHotSourcePreset[] = [
  {
    key: 'finance',
    label: '财经快讯',
    description: '财联社、金十、华尔街见闻等',
    sources: ['cls', 'jin10', 'wallstreet', 'gelonghui', 'eastmoney'],
  },
  {
    key: 'tech-ai',
    label: '科技 / AI',
    description: '36氪、HN、GitHub、HuggingFace 等',
    sources: ['36kr', 'hackernews', 'github', 'huggingface', 'ithome'],
  },
  {
    key: 'social-hot',
    label: '全网热搜',
    description: '微博、知乎、百度、头条',
    sources: ['weibo', 'zhihu', 'baidu', 'toutiao'],
  },
];

export interface MonitorConditionSnippet {
  key: string;
  label: string;
  text: string;
}

export const MONITOR_CONDITION_SNIPPETS: readonly MonitorConditionSnippet[] = [
  {
    key: 'policy-macro',
    label: '政策与宏观突发',
    text: '当内容涉及重大宏观政策发布、央行/美联储利率调整、关税贸易变动或足以影响市场预期的突发消息时触发；忽略常规数据预告、事后复盘点评或广告内容。',
  },
  {
    key: 'product-release',
    label: '产品发布与定价变化',
    text: '当涉及重磅新模型/新产品发布、重要开源项目、API 能力升级或定价调整时触发；忽略入门教程、周报合集或营销软文。',
  },
  {
    key: 'entity-progress',
    label: '人物 / 公司重大动态',
    text: '当内容涉及目标人物或公司的实质性进展（如产品里程碑、融资上市、合作并购或关键人事变动）时触发；忽略玩梗吐槽、表情回复或日常寒暄。',
  },
  {
    key: 'risk-alert',
    label: '风险与负面舆情预警',
    text: '当内容涉及重大安全事故、监管处罚、业绩暴雷、产品召回或核心服务长时间宕机等风险信号时触发；忽略未经证实的猜测或旧闻翻炒。',
  },
];

export const MONITOR_MAX_AGE_PRESETS: readonly {
  label: string;
  minutes: number;
}[] = [
  { label: '1 小时', minutes: 60 },
  { label: '3 小时', minutes: 180 },
  { label: '6 小时 · 推荐', minutes: 360 },
  { label: '24 小时', minutes: 1440 },
];

export function formatMaxAgeLabel(minutes: number): string {
  if (minutes > 0 && minutes % 60 === 0) {
    return `${minutes / 60} 小时内`;
  }
  return `${minutes} 分钟内`;
}

export interface MonitorTemplateReadiness {
  ready: boolean;
  badgeText: string;
  badgeColor: string;
  hint?: string;
}

export function evaluateMonitorTemplateReadiness(
  template: MonitorRuleTemplate,
  capabilities: AdminMonitorCapabilitiesResponse | null,
): MonitorTemplateReadiness {
  if (!capabilities) {
    return { ready: true, badgeText: '加载中', badgeColor: 'default' };
  }
  if (!capabilities.aiConfigured) {
    return {
      ready: false,
      badgeText: '需配置 AI 密钥',
      badgeColor: 'warning',
      hint: '尚未配置 OPENAI_API_KEY，套用后可先编辑保存，配置密钥后即可执行判定。',
    };
  }
  if (
    template.config.sources.xPosts.enabled &&
    capabilities.xAccounts.length === 0
  ) {
    return {
      ready: false,
      badgeText: '需先添加 X 账号',
      badgeColor: 'warning',
      hint: '当前还没有监控中的 X 账号，可前往「X 帖子 → 监控配置」添加或改用热榜来源。',
    };
  }
  return {
    ready: true,
    badgeText: '开箱即用',
    badgeColor: 'success',
  };
}

export interface MonitorRuleNarrative {
  sourceText: string;
  sourceReady: boolean;
  filterText: string;
  aiText: string;
  aiReady: boolean;
  searchText: string;
  deliveryText: string;
}

export function buildMonitorRuleNarrative(
  config: MonitorRuleConfig,
  hotTitleMap?: Map<string, string>,
  xAccountLabelMap?: Map<string, string>,
): MonitorRuleNarrative {
  const sourceTags = formatSourcesSummary(
    config.sources,
    hotTitleMap,
    xAccountLabelMap,
  );
  const sourceReady =
    (config.sources.xPosts.enabled &&
      (config.sources.xPosts.scope === 'all' ||
        config.sources.xPosts.accountIds.length > 0)) ||
    (config.sources.hotItems.enabled &&
      config.sources.hotItems.sources.length > 0);

  const sourceText = sourceReady
    ? `监听 ${sourceTags.join(' + ')} 的新内容`
    : '尚未选择有效的监控来源';

  const filterParts: string[] = [];
  if (config.filter.includeKeywords.length > 0) {
    filterParts.push(`含 ${config.filter.includeKeywords.length} 个关键词`);
  } else if (
    config.sources.hotItems.enabled &&
    config.sources.hotItems.sources.length > 0
  ) {
    filterParts.push('热榜全量进入 AI（建议补关键词省成本）');
  } else {
    filterParts.push('不限包含词');
  }
  if (config.filter.excludeKeywords.length > 0) {
    filterParts.push(`排除 ${config.filter.excludeKeywords.length} 词`);
  }
  filterParts.push(formatMaxAgeLabel(config.filter.maxAgeMinutes));
  const filterText = filterParts.join(' · ');

  const aiReady = config.ai.condition.trim().length >= 4;
  const strictnessText =
    config.ai.minConfidence === 'high'
      ? '严格模式（少误报）'
      : '宽松模式（防漏报）';
  const aiText = aiReady
    ? `AI 精判（${strictnessText}）`
    : '尚未填写 AI 触发条件（至少 4 个字符）';

  const searchText = config.ai.webSearch.enabled
    ? `命中后自动联网补充背景（最多 ${config.ai.webSearch.maxResults} 条）`
    : '仅发送 AI 摘要，不执行联网搜索';

  let deliveryText: string;
  if (config.delivery.mode === 'record_only') {
    deliveryText = '仅记录命中结果，不发送通知（适合观察期）';
  } else {
    const channelNames =
      config.delivery.channels.length > 0
        ? config.delivery.channels
            .map((ch) => MONITOR_CHANNEL_LABELS[ch])
            .join('、')
        : '未选渠道';
    const modeText =
      config.delivery.mode === 'batch'
        ? `每 ${config.delivery.batchWindowMinutes} 分钟合并或满 ${config.delivery.batchMaxItems} 条发送`
        : '命中后即时单条发送';
    const quietText = formatQuietHoursSummary(config.delivery);
    deliveryText = `${modeText}至 ${channelNames}（${quietText}）`;
  }

  return {
    sourceText,
    sourceReady,
    filterText,
    aiText,
    aiReady,
    searchText,
    deliveryText,
  };
}

export interface MonitorChecklistItem {
  key: string;
  label: string;
  status: 'done' | 'missing' | 'warning';
  detail: string;
  sectionId: string;
}

export function buildMonitorChecklist(
  config: MonitorRuleConfig,
  capabilities: AdminMonitorCapabilitiesResponse | null,
): MonitorChecklistItem[] {
  const items: MonitorChecklistItem[] = [];

  if (capabilities && !capabilities.aiConfigured) {
    items.push({
      key: 'ai-key',
      label: 'AI 模型密钥',
      status: 'warning',
      detail: '未配置 OPENAI_API_KEY，后台暂无法执行判定',
      sectionId: 'monitor-step-condition',
    });
  }

  const hasValidSource =
    (config.sources.xPosts.enabled &&
      (config.sources.xPosts.scope === 'all' ||
        config.sources.xPosts.accountIds.length > 0)) ||
    (config.sources.hotItems.enabled &&
      config.sources.hotItems.sources.length > 0);
  const sourcePartial =
    (config.sources.xPosts.enabled &&
      config.sources.xPosts.scope === 'selected' &&
      config.sources.xPosts.accountIds.length === 0) ||
    (config.sources.hotItems.enabled &&
      config.sources.hotItems.sources.length === 0);

  items.push({
    key: 'sources',
    label: '监控来源',
    status: hasValidSource && !sourcePartial ? 'done' : 'missing',
    detail:
      hasValidSource && !sourcePartial
        ? '已选定有效来源'
        : sourcePartial
          ? '请补全指定账号或热榜来源'
          : '至少启用一个来源',
    sectionId: 'monitor-step-sources',
  });

  const conditionLen = config.ai.condition.trim().length;
  items.push({
    key: 'condition',
    label: 'AI 触发条件',
    status: conditionLen >= 4 ? 'done' : 'missing',
    detail: conditionLen >= 4 ? `已填写 ${conditionLen} 字` : '至少填写 4 个字',
    sectionId: 'monitor-step-condition',
  });

  const hasUnconfiguredSelectedChannel =
    capabilities !== null &&
    config.delivery.mode !== 'record_only' &&
    config.delivery.channels.some((ch) => !capabilities.channels[ch]);
  items.push({
    key: 'delivery',
    label: '通知方式',
    status:
      config.delivery.mode === 'record_only'
        ? 'done'
        : config.delivery.channels.length === 0
          ? 'missing'
          : hasUnconfiguredSelectedChannel
            ? 'warning'
            : 'done',
    detail:
      config.delivery.mode === 'record_only'
        ? '仅记录观察'
        : config.delivery.channels.length === 0
          ? '请选择至少一个渠道'
          : hasUnconfiguredSelectedChannel
            ? '所选渠道中有未配置项'
            : `已选 ${config.delivery.channels.length} 个可用渠道`,
    sectionId: 'monitor-step-delivery',
  });

  const hasName = config.name.trim().length > 0;
  items.push({
    key: 'name',
    label: '规则名称',
    status: hasName ? 'done' : 'missing',
    detail: hasName ? config.name.trim() : '保存前请为规则命名',
    sectionId: 'monitor-field-name',
  });

  return items;
}

const POST_TYPE_LABELS: Record<
  MonitorRuleConfig['sources']['xPosts']['postType'],
  string
> = {
  all: '原创 + 引用帖',
  original: '仅原创',
  quote: '仅引用帖',
};

export function summarizeXPostFilter(
  xPosts: MonitorRuleConfig['sources']['xPosts'],
): string {
  const parts = [POST_TYPE_LABELS[xPosts.postType]];
  if (xPosts.includeQuoteContext) parts.push('拼接引用原文');
  return parts.join(' · ');
}

export interface MonitorAdvancedSummaries {
  filter: string;
  webSearch: string;
  delivery: string;
  quota: string;
}

export function summarizeAdvancedSections(
  config: MonitorRuleConfig,
): MonitorAdvancedSummaries {
  const filterParts = [
    config.filter.excludeKeywords.length > 0
      ? `排除 ${config.filter.excludeKeywords.length} 词`
      : '无排除词',
    formatMaxAgeLabel(config.filter.maxAgeMinutes),
  ];
  if (config.sources.xPosts.enabled) {
    filterParts.push(summarizeXPostFilter(config.sources.xPosts));
  }

  const webSearch = config.ai.webSearch.enabled
    ? `${config.ai.webSearch.providers.join(' → ')} · 最多 ${config.ai.webSearch.maxResults} 条${config.ai.webSearch.focusPrompt.trim() ? ' · 已填关注点' : ''}`
    : '已关闭联网补充';

  const deliveryParts: string[] = [];
  if (config.delivery.mode === 'batch') {
    deliveryParts.push(
      `合并 ${config.delivery.batchWindowMinutes} 分钟 / ${config.delivery.batchMaxItems} 条`,
    );
  }
  deliveryParts.push(formatQuietHoursSummary(config.delivery));
  if (config.delivery.emailTo.trim()) deliveryParts.push('自定义邮箱');
  if (
    config.delivery.quietHoursMode !== 'off' &&
    config.delivery.bypassHighUrgency
  ) {
    deliveryParts.push('紧急突破静音');
  }

  const quota = `每日最多评估 ${config.delivery.dailyEvalLimit} 条 · 推送 ${config.delivery.dailyPushLimit} 批`;

  return {
    filter: filterParts.join(' · '),
    webSearch,
    delivery: deliveryParts.join(' · '),
    quota,
  };
}

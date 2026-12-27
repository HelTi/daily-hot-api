import type {
  MonitorDeliveryMode,
  MonitorDeliveryStatus,
  MonitorDispatchKind,
  MonitorDispatchStatus,
  MonitorNotificationChannel,
  MonitorRawConfidence,
  MonitorRuleConfig,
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

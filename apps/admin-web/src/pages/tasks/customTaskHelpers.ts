import type {
  AShareQuoteProviderName,
  CustomTaskDeliveryChannel,
  CustomTaskPayload,
  CustomTaskPortfolioInput,
  CustomTaskSchedulePlan,
  CustomTaskSummary,
} from '@contracts';
import type { ScheduleFrequency } from './TaskSchedulePicker';

export const MAX_PORTFOLIO_HOLDINGS = 25;

export const DELIVERY_CHANNEL_OPTIONS: ReadonlyArray<{
  value: CustomTaskDeliveryChannel;
  label: string;
}> = [
  { value: 'email', label: '邮箱' },
  { value: 'feishu', label: '飞书' },
  { value: 'dingtalk', label: '钉钉' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'webhook', label: 'Webhook' },
];

export const DELIVERY_CHANNEL_LABELS: Record<
  CustomTaskDeliveryChannel,
  string
> = {
  email: '邮箱',
  feishu: '飞书',
  dingtalk: '钉钉',
  telegram: 'Telegram',
  webhook: 'Webhook',
};

export const QUOTE_PROVIDER_LABELS: Record<AShareQuoteProviderName, string> = {
  eastmoney: '东方财富',
  tencent: '腾讯财经',
};

const A_SHARE_CODE_PATTERN =
  /^(?:(?:SH|SZ|BJ)[._-]?)?\d{6}$|^\d{6}[._-]?(?:SH|SZ|BJ)$|^[01]\.\d{6}$/i;

export const CUSTOM_TASK_FREQUENCIES: ScheduleFrequency[] = [
  'hours',
  'daily',
  'weekly',
  'monthly',
];

export const COMMON_TIMEZONES = [
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Tokyo',
  'Asia/Singapore',
  'UTC',
  'America/New_York',
  'Europe/London',
];

export function createEmptyCustomTaskPayload(): CustomTaskPayload {
  return {
    name: '',
    description: '',
    enabled: true,
    schedule: {
      plan: { frequency: 'daily', time: '08:30' },
      timezone: 'Asia/Shanghai',
    },
    inputs: {
      privateContext: '',
      hotSources: {
        enabled: true,
        sources: ['36kr'],
        topPerSource: 8,
        mode: 'live',
        lookbackHours: 24,
      },
      webSearch: {
        enabled: false,
        mode: 'ai_planned',
        queries: [],
        maxQueries: 3,
        timeRange: 'day',
        providers: ['tavily', 'deepseek'],
      },
      portfolio: {
        enabled: false,
        holdings: [],
      },
    },
    ai: {
      prompt: '',
      model: '',
      avoidRecentDuplicates: true,
      recentHistoryDays: 3,
      includePreviousSummary: false,
    },
    delivery: {
      channels: ['email'],
      emailSubject: '【自定义简报】{{today}} - {{title}}',
      emailTo: '',
      onEmpty: 'skip',
    },
  };
}

export function payloadFromSummary(task: CustomTaskSummary): CustomTaskPayload {
  return {
    name: task.name,
    description: task.description,
    enabled: task.enabled,
    schedule: {
      plan: task.schedule.plan,
      timezone: task.schedule.timezone,
    },
    inputs: {
      privateContext: task.inputs.privateContext,
      hotSources: {
        ...task.inputs.hotSources,
        sources: [...task.inputs.hotSources.sources],
      },
      webSearch: {
        ...task.inputs.webSearch,
        queries: [...task.inputs.webSearch.queries],
        providers: [...task.inputs.webSearch.providers],
      },
      portfolio: normalizePortfolioInput(task.inputs.portfolio),
    },
    ai: {
      ...task.ai,
      includePreviousSummary: task.ai.includePreviousSummary ?? false,
    },
    delivery: {
      ...task.delivery,
      channels: [...task.delivery.channels],
    },
  };
}

export function switchCustomTaskFrequency(
  current: CustomTaskSchedulePlan,
  frequency: ScheduleFrequency,
): CustomTaskSchedulePlan {
  const time = 'time' in current ? current.time : '08:30';
  switch (frequency) {
    case 'hours':
      return { frequency: 'hours', interval: 4, minute: 0 };
    case 'daily':
      return { frequency: 'daily', time };
    case 'weekly':
      return { frequency: 'weekly', daysOfWeek: [1, 2, 3, 4, 5], time };
    case 'monthly':
      return { frequency: 'monthly', dayOfMonth: 1, time };
    default:
      return { frequency: 'daily', time };
  }
}

export function normalizePortfolioInput(
  raw?: CustomTaskPortfolioInput,
): CustomTaskPortfolioInput {
  if (!raw) {
    return { enabled: false, holdings: [] };
  }
  return {
    enabled: Boolean(raw.enabled),
    ...(raw.cashBalance !== undefined ? { cashBalance: raw.cashBalance } : {}),
    holdings: (raw.holdings ?? []).map((item) => ({ ...item })),
  };
}

export function isValidAShareCodeDraft(raw: string): boolean {
  return A_SHARE_CODE_PATTERN.test(raw.trim());
}

export function formatCurrencyYuan(
  value: number | undefined,
  signed = false,
): string {
  if (value === undefined) return '—';
  const sign = signed && value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}¥${Math.abs(value).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatSignedPercent(value: number | undefined): string {
  if (value === undefined) return '—';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

export function parseQueriesText(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function formatQueriesText(queries: string[]): string {
  return queries.join('\n');
}

export function validateCustomTaskDraft(
  payload: CustomTaskPayload,
): string | null {
  if (!payload.name.trim()) return '请填写任务名称';
  if (payload.name.trim().length > 64) return '任务名称最多 64 字';
  if (
    payload.schedule.plan.frequency === 'weekly' &&
    payload.schedule.plan.daysOfWeek.length === 0
  ) {
    return '按周执行时请至少选择一天';
  }
  const portfolioEnabled = Boolean(payload.inputs.portfolio?.enabled);
  const holdings = payload.inputs.portfolio?.holdings ?? [];
  if (
    !payload.inputs.privateContext.trim() &&
    !payload.inputs.hotSources.enabled &&
    !payload.inputs.webSearch.enabled &&
    !portfolioEnabled
  ) {
    return '请至少开启热榜、联网搜索、A 股持仓行情或填写个人上下文中的一项输入';
  }
  if (portfolioEnabled) {
    if (holdings.length === 0) {
      return '开启 A 股持仓行情时请至少添加 1 个持仓标的';
    }
    if (holdings.length > MAX_PORTFOLIO_HOLDINGS) {
      return `最多配置 ${MAX_PORTFOLIO_HOLDINGS} 个持仓标的`;
    }
    for (let i = 0; i < holdings.length; i += 1) {
      if (!isValidAShareCodeDraft(holdings[i].code)) {
        return `第 ${i + 1} 行持仓代码「${holdings[i].code || '空'}」不是合法的 6 位 A 股代码`;
      }
      if (holdings[i].costPrice !== undefined && holdings[i].costPrice! <= 0) {
        return `第 ${i + 1} 行持仓成本价须大于 0`;
      }
    }
  }
  if (
    payload.inputs.hotSources.enabled &&
    payload.inputs.hotSources.sources.length === 0
  ) {
    return '开启热榜输入时请至少选择 1 个来源';
  }
  if (
    payload.inputs.webSearch.enabled &&
    payload.inputs.webSearch.mode === 'static' &&
    payload.inputs.webSearch.queries.length === 0
  ) {
    return '固定关键词搜索模式下请至少填写 1 条搜索词';
  }
  if (
    payload.inputs.webSearch.enabled &&
    payload.inputs.webSearch.providers.length === 0
  ) {
    return '开启联网搜索时请至少选择 1 个搜索供应商';
  }
  if (!payload.ai.prompt.trim()) return '请填写 AI 分析指令';
  if (payload.delivery.channels.length === 0) return '请至少选择一种推送渠道';
  if (!payload.delivery.emailSubject.trim()) return '请填写推送标题模板';
  return null;
}

export function isSafeHttpUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}
